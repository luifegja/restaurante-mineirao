// Modelo de IA: proxy OpenAI-compatível para o n8n, leitura de áudio e foto, registro de uso e teto de gasto.
// Mesmo desenho do proxy do imobtrack (web/lib/llm): o n8n nunca vê a chave da OpenAI (a credencial
// `mineirao-llm` tem só o API_TOKEN e aponta para cá); aqui o nome do modelo vem da tela "Atendimento IA",
// o gasto real (usage da OpenAI) vai para ia_uso, e o teto diário é conferido ANTES de cada chamada.
import { agora, diaHora, uid } from '../util.js';
import { MODELOS_IA } from '../config.js';

const TIMEOUT = 60000;
// Clássicos aceitam temperature e max_tokens; o resto (raciocínio) quer max_completion_tokens e reasoning_effort.
const CLASSICOS = ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-5.2'];
export const ehRaciocinio = (m) => !CLASSICOS.includes(String(m || '').replace(/-\d{4}-\d{2}-\d{2}$/, ''));
const POR_MINUTO = { 'whisper-1': 0.006, 'gpt-4o-transcribe': 0.006, 'gpt-4o-mini-transcribe': 0.003 };
// Modelo fora da tabela não vale zero (lição do imobtrack, ALTO 6): cobra o mais caro.
const MAIS_CARO = Object.values(MODELOS_IA).reduce((a, b) => (b.saida > a.saida ? b : a));

export function custo(modelo, entrada, saida) {
  const p = MODELOS_IA[String(modelo).replace(/-\d{4}-\d{2}-\d{2}$/, '')] || MAIS_CARO;
  return Math.round(((entrada * p.entrada + saida * p.saida) / 1e6) * 1e6) / 1e6;
}

export async function registrarUso(db, { conversa_id = null, tipo, modelo, entrada = 0, saida = 0, segundos = 0, valor = null }) {
  const c = valor ?? (segundos ? (segundos / 60) * (POR_MINUTO[modelo] ?? 0.006) : custo(modelo, entrada, saida));
  await db.run('INSERT INTO ia_uso (id, conversa_id, tipo, modelo, entrada, saida, segundos, custo, dia, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [uid(), conversa_id, tipo, String(modelo).slice(0, 60), Math.round(entrada) || 0, Math.round(saida) || 0, Number(segundos) || 0, Math.round(c * 1e6) / 1e6, diaHora().dia, agora()]);
}

export async function gastoHoje(db) {
  return Number((await db.get('SELECT SUM(custo) AS s FROM ia_uso WHERE dia = ?', [diaHora().dia]))?.s || 0);
}

const base = (env) => String(env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
const erroOpenAI = (codigo, mensagem, status) => new Response(JSON.stringify({ error: { message: mensagem, type: codigo, code: codigo } }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// Modelos que recusam ferramentas com esforço de raciocínio no /chat/completions (o gpt-6-sol, 16/11/2026: "Function
// tools with reasoning_effort are not supported ... set reasoning_effort to 'none'"). Aprendido na primeira recusa:
// dali em diante, chamada com ferramentas vai direto com 'none' (sem pagar uma recusa por resposta).
const SEM_ESFORCO_COM_FERRAMENTAS = new Set();
const temFerramentas = (b) => Array.isArray(b.tools) && b.tools.length > 0;

/** Ajusta o corpo para o modelo: raciocínio sem temperature e com max_completion_tokens; sem streaming. */
export function prepararCorpo(corpo, modelo, esforco) {
  const b = { ...corpo, model: modelo, stream: false };
  delete b.stream_options;
  if (ehRaciocinio(modelo)) {
    delete b.temperature; delete b.top_p; delete b.presence_penalty; delete b.frequency_penalty;
    if (b.max_tokens != null && b.max_completion_tokens == null) b.max_completion_tokens = b.max_tokens;
    delete b.max_tokens;
    if (esforco && b.reasoning_effort == null) b.reasoning_effort = esforco;
    if (temFerramentas(b) && SEM_ESFORCO_COM_FERRAMENTAS.has(modelo) && b.reasoning_effort != null) b.reasoning_effort = 'none';
  } else if (b.max_completion_tokens != null && b.max_tokens == null) { b.max_tokens = b.max_completion_tokens; delete b.max_completion_tokens; }
  return b;
}

/** Parâmetro recusado pela OpenAI ("Unsupported parameter: 'max_tokens' ... Use 'max_completion_tokens'"): adapta e
 * tenta uma vez mais. A mensagem cita os dois nomes; vale o primeiro, o recusado. */
export function trocarTeto(b, texto) {
  const recusado = (String(texto).match(/Unsupported (?:parameter|value):\s*'([a-z_]+)'/i) || String(texto).match(/'([a-z_]+)' is not supported/i) || [])[1];
  if (recusado === 'max_completion_tokens' && b.max_completion_tokens != null) { b.max_tokens = b.max_completion_tokens; delete b.max_completion_tokens; return true; }
  if (recusado === 'max_tokens' && b.max_tokens != null) { b.max_completion_tokens = b.max_tokens; delete b.max_tokens; return true; }
  if (['reasoning_effort', 'temperature', 'top_p'].includes(recusado) && b[recusado] != null) { delete b[recusado]; return true; }
  // ferramentas + esforço recusados juntos: a própria OpenAI manda usar 'none'
  if (/tools with reasoning_effort/i.test(String(texto)) && temFerramentas(b) && b.reasoning_effort != null && b.reasoning_effort !== 'none') {
    b.reasoning_effort = 'none';
    if (b.model) SEM_ESFORCO_COM_FERRAMENTAS.add(b.model);
    return true;
  }
  return false;
}

/**
 * POST /api/v1/llm/chat/completions. `model` do n8n: "mineirao:<tipo>:<conversa_id>" (tipo = atendente | conserto).
 * O modelo de verdade vem da configuração; o gasto vai para ia_uso na conversa certa.
 */
export async function proxyChat(db, env, cfg, corpo) {
  if (!env.OPENAI_API_KEY) return erroOpenAI('ia_sem_chave', 'a chave da OpenAI não está no .env do servidor (OPENAI_API_KEY)', 424);
  const partes = String(corpo?.model || '').split(':');
  if (partes[0] !== 'mineirao' || !partes[1]) return erroOpenAI('modelo_invalido', 'model precisa ser "mineirao:<tipo>:<conversa>"', 400);
  const tipoPedido = partes[1], conversaId = partes.slice(2).join(':') || null;
  const limite = Number(cfg.ia.limite_dia_usd) || 0;
  if (limite > 0) {
    const gasto = await gastoHoje(db);
    if (gasto >= limite) return erroOpenAI('limite_diario', `teto de gasto da IA de hoje atingido (US$ ${gasto.toFixed(2)} de ${limite})`, 429);
  }
  const conv = conversaId ? await db.get('SELECT canal FROM ia_conversas WHERE id = ?', [conversaId]) : null;
  const tipo = conv?.canal === 'teste' ? 'teste' : tipoPedido;
  const modelo = cfg.ia.modelo || 'gpt-6-sol';
  const b = prepararCorpo(corpo, modelo, cfg.ia.esforco);
  const chamar = () => fetch(base(env) + '/chat/completions', {
    method: 'POST', headers: { authorization: 'Bearer ' + env.OPENAI_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify(b), signal: AbortSignal.timeout(TIMEOUT),
  });
  let r, txt;
  try { r = await chamar(); txt = await r.text(); } catch (e) { return erroOpenAI('upstream', 'não foi possível falar com a OpenAI (' + (e?.name || 'erro') + ')', 502); }
  if (r.status === 400 && trocarTeto(b, txt)) {
    try { r = await chamar(); txt = await r.text(); } catch (e) { return erroOpenAI('upstream', 'não foi possível falar com a OpenAI (' + (e?.name || 'erro') + ')', 502); }
  }
  if (r.ok) {
    let j = null; try { j = JSON.parse(txt); } catch {}
    const u = j?.usage || {};
    await registrarUso(db, { conversa_id: conversaId, tipo, modelo: j?.model || modelo, entrada: Number(u.prompt_tokens ?? u.input_tokens ?? 0), saida: Number(u.completion_tokens ?? u.output_tokens ?? 0) });
  } else {
    console.warn('[ia-llm] a OpenAI respondeu', r.status);
  }
  return new Response(txt, { status: r.status, headers: { 'content-type': r.headers.get('content-type') || 'application/json', 'cache-control': 'no-store' } });
}

/* ---------------- mídia do cliente: áudio e foto ---------------- */

const VISAO = 'Você descreve, em português e em no máximo 3 frases, uma imagem que um cliente mandou no WhatsApp de um restaurante. '
  + 'Se for comprovante de pagamento (Pix, transferência, boleto), comece com "Comprovante de pagamento:" e transcreva valor, data e hora e cada nome com o rótulo exatamente como está impresso '
  + '(ex.: "Origem: Fulano", "Destino: Beltrano", "Pagador", "Recebedor", "Favorecido", "De", "Para"). Não deduza quem pagou e quem recebeu: copie o rótulo. '
  + 'Se for comida, diga o que parece ser. Se tiver texto (cardápio, print de conversa, endereço, pedido), transcreva o essencial. Não invente o que não dá para ver.';

export async function baixarDaEvolution(env, chave) {
  const url = String(env.EVOLUTION_URL || '').replace(/\/+$/, '');
  if (!url || !env.EVOLUTION_KEY || !env.EVOLUTION_INSTANCE) throw new Error('Evolution não configurada');
  const r = await fetch(`${url}/chat/getBase64FromMediaMessage/${encodeURIComponent(env.EVOLUTION_INSTANCE)}`, {
    method: 'POST', headers: { apikey: env.EVOLUTION_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ message: { key: chave }, convertToMp4: false }), signal: AbortSignal.timeout(30000),
  });
  if (!r.ok) throw new Error('a Evolution respondeu ' + r.status);
  const j = await r.json();
  if (!j?.base64) throw new Error('a Evolution não devolveu a mídia');
  return { base64: String(j.base64).replace(/^data:[^,]+,/, ''), mimetype: j.mimetype || null };
}

async function transcrever(env, cfg, base64, mimetype) {
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  const form = new FormData();
  const tipo = String(mimetype || 'audio/ogg').split(';')[0];
  form.append('file', new Blob([bytes], { type: tipo }), 'audio.' + (tipo.split('/')[1] || 'ogg').replace('mpeg', 'mp3'));
  form.append('model', cfg.ia.modelo_audio || 'whisper-1');
  form.append('language', 'pt');
  const r = await fetch(base(env) + '/audio/transcriptions', { method: 'POST', headers: { authorization: 'Bearer ' + env.OPENAI_API_KEY }, body: form, signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) throw new Error('transcrição: a OpenAI respondeu ' + r.status);
  return String((await r.json())?.text || '').trim();
}

async function descrever(env, cfg, base64, mimetype) {
  const modelo = cfg.ia.modelo_imagem || 'gpt-4o-mini';
  const corpo = prepararCorpo({
    messages: [{ role: 'system', content: VISAO }, { role: 'user', content: [{ type: 'text', text: 'Descreva a imagem.' }, { type: 'image_url', image_url: { url: `data:${mimetype || 'image/jpeg'};base64,${base64}`, detail: 'low' } }] }],
    max_tokens: 300,
  }, modelo, 'low');
  const r = await fetch(base(env) + '/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + env.OPENAI_API_KEY, 'content-type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(TIMEOUT) });
  if (!r.ok) throw new Error('imagem: a OpenAI respondeu ' + r.status);
  const j = await r.json();
  return { texto: String(j?.choices?.[0]?.message?.content || '').trim(), modelo: j?.model || modelo, entrada: Number(j?.usage?.prompt_tokens || 0), saida: Number(j?.usage?.completion_tokens || 0) };
}

/**
 * Lê uma mídia do lote (n8n 10 → POST /api/v1/ia/midia): baixa da Evolution, transcreve/descreve e grava texto_ia.
 * Falha não derruba o turno: texto_ia diz o que houve e a IA pede para o cliente escrever.
 */
export async function lerMidia(db, env, cfg, msg) {
  const midia = (() => { try { return JSON.parse(msg.midia || '{}'); } catch { return {}; } })();
  const ligado = msg.tipo === 'audio' ? cfg.ia.ler_audio !== false : cfg.ia.ler_imagem !== false;
  const gravar = (t) => db.run('UPDATE ia_mensagens SET texto_ia = ? WHERE id = ?', [String(t).slice(0, 3000), msg.id]);
  if (!ligado) { const t = msg.tipo === 'audio' ? '[áudio: a atendente não ouve áudios; peça para escrever]' : '[foto: a atendente não vê fotos; peça para descrever]'; await gravar(t); return { ok: true, texto_ia: t }; }
  if (!env.OPENAI_API_KEY) { const t = `[${msg.tipo === 'audio' ? 'áudio' : 'foto'} que não consegui abrir agora]`; await gravar(t); return { ok: false, motivo: 'ia_sem_chave', texto_ia: t }; }
  try {
    if (!midia.chave?.id) throw new Error('mensagem sem a chave da mídia');
    const arq = await baixarDaEvolution(env, midia.chave);
    let t;
    if (msg.tipo === 'audio') {
      t = await transcrever(env, cfg, arq.base64, arq.mimetype || midia.mimetype);
      await registrarUso(db, { conversa_id: msg.conversa_id, tipo: 'audio', modelo: cfg.ia.modelo_audio || 'whisper-1', segundos: Number(midia.segundos) || 30 });
      t = t || '[áudio sem fala]';
    } else {
      const d = await descrever(env, cfg, arq.base64, arq.mimetype || midia.mimetype);
      await registrarUso(db, { conversa_id: msg.conversa_id, tipo: 'imagem', modelo: d.modelo, entrada: d.entrada, saida: d.saida });
      t = d.texto || '[foto sem descrição]';
    }
    await gravar(t);
    return { ok: true, texto_ia: t };
  } catch (e) {
    const t = `[${msg.tipo === 'audio' ? 'áudio' : 'foto'} que não consegui abrir: peça para o cliente escrever]`;
    await gravar(t);
    return { ok: false, motivo: String(e?.message || e).slice(0, 200), texto_ia: t };
  }
}
