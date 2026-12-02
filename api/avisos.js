// Avisos da equipe num grupo do WhatsApp (17/11/2026, pedido do Luiz; decisão do Vítor: grupo pelo número do
// restaurante, ciente do risco). Mesmo desenho do WF-26 do imobtrack (docs/decisoes/2026-11-11-avisos-da-equipe-por-
// whatsapp.md lá): aviso para pessoas uma a uma pelo número de atendimento foi o gatilho do banimento da Garcia, por
// isso aqui é só GRUPO, poucos tipos, repetição em 30 min vira um aviso só, teto por hora e aviso velho (3 h) é
// descartado: a fila parada nunca despeja nada no grupo. O grupo é ignorado pela entrada da IA (nucleo.js: @g.us).
// Quem produz só ENFILEIRA (nunca derruba quem chamou); quem envia é despachar(), na hora e no vigia de 1 minuto.
import { Hono } from 'hono';
import { lerConfig, gravarConfig, PADRAO } from './config.js';
import { configEvolution } from './whatsapp.js';
import { ErroPedido, agora, brl, normalizarTel, telBonito, texto, uid, STATUS_NOME } from './util.js';

const VELHO_MS = 3 * 3600e3;
const JANELA_MS = 30 * 60e3;
export const TIPOS_AVISO = {
  atendente: 'Cliente pede atendente (a IA chamou a equipe)',
  alteracao: 'Cliente pediu alteração de pedido',
  comprovante: 'Chegou comprovante de Pix (conferir e aceitar)',
  parado: 'Pedido novo sem aceitar há alguns minutos',
  ia_falha: 'A IA parou (sem crédito, teto do dia, erro)',
  novo_pedido: 'Cada pedido novo',
  cancelado: 'Pedido cancelado',
};
// motivos de chamarHumano que são falha da IA, não decisão do atendimento (o mesmo TECNICO do painel)
const TECNICOS = new Set(['falha_tecnica', 'ia_indisponivel', 'ia_sem_chave', 'limite_de_gasto', 'ia_resposta_ilegivel', 'ia_acao_invalida', 'ia_sem_resposta']);
const MOTIVOS = { pediu_pessoa: 'pediu para falar com alguém', reclamacao: 'reclamação', problema_pedido: 'problema com pedido', alteracao_pedido: 'quer mudar o pedido',
  cancelamento: 'cancelamento', pagamento: 'pagamento', comprovante: 'mandou comprovante', encomenda: 'encomenda grande ou evento', reserva: 'reserva', alergia: 'alergia ou restrição',
  pedido: 'quer fechar o pedido por aqui', preco: 'quer saber o preço', outro: 'outro assunto', ia_ficou_em_silencio: 'a IA não soube responder' };
const motivoTxt = (m) => MOTIVOS[m] || String(m || '').replace(/_/g, ' ');
const quem = (nome, tel) => [nome, tel && !String(tel).startsWith('lid:') ? telBonito(tel) : null].filter(Boolean).join(' · ');

/** Põe um aviso na fila. `chave` repetida (mesmo assunto na mesma janela) não entra de novo. Nunca lança. */
export async function enfileirar(db, tipo, chave, txt) {
  try {
    const cfg = (await lerConfig(db)).avisos;
    if (!cfg.ativo || !cfg.grupo_jid || cfg.tipos?.[tipo] === false) return false;
    if (chave && (await db.get('SELECT 1 AS x FROM avisos WHERE chave = ?', [chave]))) return false;
    await db.run('INSERT INTO avisos (id, tipo, chave, texto, estado, tentativas, criado_em) VALUES (?, ?, ?, ?, ?, 0, ?)', [uid(), tipo, chave, texto(txt, 1500), 'pendente', agora()]);
    return true;
  } catch (e) {
    if (!/unique|duplicate|constraint/i.test(String(e))) console.error('[avisos] fila', e?.message || e);
    return false;
  }
}
const janela = (d = Date.now()) => Math.floor(d / JANELA_MS);

/** A IA chamou a equipe (nucleo.js chamarHumano). */
export function avisoChamada(db, conv, { motivo, resumo, pedido = null }) {
  if (conv.canal !== 'whatsapp') return Promise.resolve(false);
  if (TECNICOS.has(motivo)) {
    return enfileirar(db, 'ia_falha', `ia_falha:${motivo}:${janela()}`, `⚠️ *A IA parou de responder* (${motivoTxt(motivo)}).\nAs conversas estão indo para a fila "Pedem atendente" do painel. Última: ${quem(conv.nome, conv.telefone)}`);
  }
  if (motivo === 'alteracao_pedido') {
    return enfileirar(db, 'alteracao', `alteracao:${conv.id}:${janela()}`, `✏️ *Alteração de pedido*${pedido ? ' ' + pedido : ''}\n${quem(conv.nome, conv.telefone)}\n${resumo || 'Veja a conversa no painel.'}\n\n{painel}#/pedidos`);
  }
  return enfileirar(db, 'atendente', `atendente:${conv.id}:${janela()}`, `🙋 *Cliente pede atendente*: ${motivoTxt(motivo)}\n${quem(conv.nome, conv.telefone)}${resumo ? '\n' + resumo : ''}\n\n{painel}#/conversas/humano`);
}

/** Comprovante de Pix chegou pelo WhatsApp (ia/nucleo.js registrarComprovante): a equipe confere e aceita. */
export function avisoComprovante(db, p, { confere = null, titular = null } = {}) {
  const nota = (confere === false ? '\n⚠️ O valor do comprovante não bate com o total: confira antes de aceitar.' : '')
    + (titular === false ? '\n⚠️ O nome do titular da chave não aparece no comprovante: confira antes de aceitar.' : '');
  return enfileirar(db, 'comprovante', 'comprovante:' + p.id + ':' + janela(), `💠 *Comprovante de Pix* ${p.codigo} · ${brl(p.total)}\n${quem(p.nome, p.cliente_tel)}${nota}\nConfira no banco e aceite o pedido.\n\n{painel}#/pedidos`);
}

export function avisoPedidoNovo(db, p, itens = []) {
  const lugar = p.modo === 'entrega' ? `🛵 ${p.bairro || 'entrega'}` : p.modo === 'mesa' ? `🪑 mesa ${p.mesa}` : '🏃 retirada';
  return enfileirar(db, 'novo_pedido', 'novo:' + p.id, `🛎️ *Pedido novo* ${p.codigo} · ${lugar} · ${brl(p.total)}\n${quem(p.nome, p.cliente_tel)}\n${itens.map((i) => `${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}`).join(', ')}`);
}

export function avisoCancelado(db, p, { por, motivo }) {
  return enfileirar(db, 'cancelado', 'cancelado:' + p.id, `❌ *Pedido cancelado* ${p.codigo} (${brl(p.total)})${por ? ' por ' + por : ''}${motivo ? '\nMotivo: ' + motivo : ''}`);
}

/** Pedido "novo" esperando o Aceitar há mais de parado_min (vigia, a cada minuto): um aviso por pedido. */
export async function verificarParados(db, d = Date.now()) {
  const cfg = (await lerConfig(db)).avisos;
  if (!cfg.ativo || !cfg.grupo_jid || cfg.tipos?.parado === false) return 0;
  const min = Math.max(3, Number(cfg.parado_min) || 10);
  const limite = new Date(d - min * 60e3).toISOString(), velho = new Date(d - VELHO_MS).toISOString();
  const lista = await db.all("SELECT * FROM pedidos WHERE status = 'novo' AND criado_em <= ? AND criado_em >= ? ORDER BY criado_em LIMIT 10", [limite, velho]);
  let n = 0;
  for (const p of lista) {
    const espera = Math.round((d - Date.parse(p.criado_em)) / 60e3);
    if (await enfileirar(db, 'parado', 'parado:' + p.id, `⏰ *Pedido sem aceitar há ${espera} min*: ${p.codigo} · ${brl(p.total)}\n${quem(p.nome, p.cliente_tel)}\n\n{painel}#/pedidos`)) n++;
  }
  return n;
}

/** Endereço do painel nos avisos: painel.<DOMINIO>, senão nada (o texto fica sem o link). */
const painelDe = (env) => (env?.DOMINIO ? `https://painel.${String(env.DOMINIO).replace(/^www\./, '')}/` : '');

async function enviarGrupo(env, jid, txt) {
  const evo = configEvolution(env);
  if (!evo) return { ok: false, erro: 'Evolution não configurada' };
  try {
    const r = await fetch(`${evo.url}/message/sendText/${encodeURIComponent(evo.inst)}`, {
      method: 'POST', headers: { apikey: evo.key, 'content-type': 'application/json' },
      body: JSON.stringify({ number: jid, text: txt, linkPreview: false }), signal: AbortSignal.timeout(15000),
    });
    return { ok: r.ok, erro: r.ok ? null : 'Evolution ' + r.status };
  } catch (e) { return { ok: false, erro: String(e?.name || e).slice(0, 80) }; }
}

/**
 * Manda o que está na fila: velho (3 h) é descartado; acima do teto da última hora espera. Reivindica cada aviso antes
 * de enviar (o vigia e o envio na hora nunca mandam o mesmo duas vezes). Sem nova tentativa no HTTP: a próxima é do
 * vigia, até 3 vezes.
 */
export async function despachar(db, env) {
  const cfg = (await lerConfig(db)).avisos;
  const t = Date.now();
  await db.run("UPDATE avisos SET estado = 'descartado', erro = 'velho demais' WHERE estado = 'pendente' AND criado_em < ?", [new Date(t - VELHO_MS).toISOString()]);
  // reivindicado e nunca terminado (processo morreu no meio): volta para a fila depois de 5 min
  await db.run("UPDATE avisos SET estado = 'pendente' WHERE estado = 'enviando' AND enviado_em < ?", [new Date(t - 5 * 60e3).toISOString()]);
  if (!cfg.ativo || !cfg.grupo_jid || !configEvolution(env)) return { enviados: 0 };
  const hora = Number((await db.get("SELECT COUNT(*) AS n FROM avisos WHERE estado = 'enviado' AND enviado_em >= ?", [new Date(t - 3600e3).toISOString()]))?.n || 0);
  const vagas = Math.max(0, (Number(cfg.teto_hora) || 20) - hora);
  if (!vagas) return { enviados: 0, teto: true };
  const fila = await db.all("SELECT * FROM avisos WHERE estado = 'pendente' ORDER BY criado_em LIMIT ?", [Math.min(vagas, 10)]);
  let enviados = 0;
  for (const a of fila) {
    if (!(await db.run("UPDATE avisos SET estado = 'enviando', enviado_em = ? WHERE id = ? AND estado = 'pendente'", [agora(), a.id]))) continue;
    const r = await enviarGrupo(env, cfg.grupo_jid, a.texto.replace(/\n*\{painel\}\S*/g, (m) => (painelDe(env) ? m.replace('{painel}', painelDe(env)) : '')).trim());
    const tent = Number(a.tentativas || 0) + 1;
    await db.run('UPDATE avisos SET estado = ?, tentativas = ?, erro = ?, enviado_em = ? WHERE id = ?',
      [r.ok ? 'enviado' : tent >= 3 ? 'falhou' : 'pendente', tent, r.ok ? null : texto(r.erro, 200), agora(), a.id]);
    if (r.ok) enviados++;
  }
  return { enviados };
}

/* ---------------- painel (só a dona): Configurações → Avisos da equipe no WhatsApp ---------------- */

export function validarAvisos(a) {
  const erros = [];
  if (a.grupo_jid != null && a.grupo_jid !== '' && !/^[\d-]{6,40}@g\.us$/.test(String(a.grupo_jid))) erros.push('grupo inválido (escolha da lista)');
  if (a.parado_min != null && !(Number(a.parado_min) >= 3 && Number(a.parado_min) <= 60)) erros.push('pedido parado: entre 3 e 60 min');
  if (a.teto_hora != null && !(Number(a.teto_hora) >= 1 && Number(a.teto_hora) <= 60)) erros.push('teto por hora: entre 1 e 60');
  if (a.ativo && !a.grupo_jid) erros.push('escolha ou crie o grupo antes de ligar');
  return erros;
}

async function evolution(env, caminho, init) {
  const evo = configEvolution(env);
  if (!evo) throw new ErroPedido('O WhatsApp do restaurante não está ligado no servidor.', 'whatsapp', 409);
  const r = await fetch(evo.url + caminho.replace('{i}', encodeURIComponent(evo.inst)), { ...init, headers: { apikey: evo.key, 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!r) throw new ErroPedido('A Evolution não respondeu. Tente de novo.', 'whatsapp', 502);
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new ErroPedido(`A Evolution recusou (${r.status}). O número está conectado?`, 'whatsapp', 502);
  return j;
}

/** Telefone (com o 9) → número como o WhatsApp conhece (sem o 9 nas contas antigas); sem WhatsApp fica de fora. */
async function numerosReais(env, tels) {
  const j = await evolution(env, '/chat/whatsappNumbers/{i}', { method: 'POST', body: JSON.stringify({ numbers: tels }) }).catch(() => null);
  if (!Array.isArray(j)) return Object.fromEntries(tels.map((t) => [t, t])); // sem a consulta, tenta como está
  const out = {};
  for (const t of tels) {
    const x = j.find((y) => String(y?.number || '').replace(/\D/g, '') === t) || j[tels.indexOf(t)];
    if (x?.exists && typeof x.jid === 'string') out[t] = x.jid.split('@')[0];
  }
  return out;
}

/** Quem foi pedido e não está no grupo (devolve os números como pedidos). */
async function foraDoGrupo(env, jid, numeros) {
  const g = await evolution(env, `/group/findGroupInfos/{i}?groupJid=${encodeURIComponent(jid)}`, { method: 'GET' }).catch(() => null);
  if (!g || !Array.isArray(g.participants)) return [];
  const dentro = new Set(g.participants.flatMap((p) => [p.phoneNumber, p.jid, p.id]).filter(Boolean).map((x) => String(x).split('@')[0]));
  return numeros.filter((n) => !dentro.has(n));
}

async function convite(env, jid) {
  const j = await evolution(env, `/group/inviteCode/{i}?groupJid=${encodeURIComponent(jid)}`, { method: 'GET' }).catch(() => null);
  return typeof j?.inviteUrl === 'string' ? j.inviteUrl : j?.inviteCode ? 'https://chat.whatsapp.com/' + j.inviteCode : null;
}

export function rotasAvisos({ auditar }) {
  const r = new Hono();
  const db = (c) => c.get('db');
  const corpo = async (c) => { const b = await c.req.json().catch(() => null); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; };

  r.get('/', async (c) => {
    const cfg = await lerConfig(db(c));
    const ultimos = await db(c).all('SELECT tipo, texto, estado, erro, criado_em, enviado_em FROM avisos ORDER BY criado_em DESC LIMIT 20');
    return c.json({ avisos: cfg.avisos, padrao: PADRAO.avisos, tipos: TIPOS_AVISO, ultimos, whatsapp: Boolean(configEvolution(c.env)), testes: cfg.ia.telefones_teste || [] });
  });

  r.put('/', async (c) => {
    const b = await corpo(c);
    const atual = (await lerConfig(db(c))).avisos;
    const novo = {};
    if (b.ativo !== undefined) novo.ativo = Boolean(b.ativo);
    if (b.grupo_jid !== undefined) { novo.grupo_jid = texto(b.grupo_jid, 60); novo.grupo_nome = texto(b.grupo_nome, 80); }
    if (b.tipos && typeof b.tipos === 'object') novo.tipos = Object.fromEntries(Object.keys(TIPOS_AVISO).map((k) => [k, b.tipos[k] !== undefined ? Boolean(b.tipos[k]) : atual.tipos[k] !== false]));
    if (b.parado_min !== undefined) novo.parado_min = Math.round(Number(b.parado_min));
    if (b.teto_hora !== undefined) novo.teto_hora = Math.round(Number(b.teto_hora));
    const erros = validarAvisos({ ...atual, ...novo });
    if (erros.length) throw new ErroPedido(erros.join('; '), 'avisos');
    const cfg = await gravarConfig(db(c), { avisos: novo });
    await auditar(c, 'editou', 'avisos', null, Object.keys(novo));
    return c.json(cfg.avisos);
  });

  // grupos em que o número do restaurante está (para escolher um que já existe)
  r.get('/grupos', async (c) => {
    const j = await evolution(c.env, '/group/fetchAllGroups/{i}?getParticipants=false', { method: 'GET' });
    const lista = (Array.isArray(j) ? j : []).filter((g) => typeof g?.id === 'string' && g.id.endsWith('@g.us'))
      .map((g) => ({ jid: g.id, nome: texto(g.subject, 80) || 'Grupo sem nome', membros: Number(g.size) || null }));
    return c.json(lista.sort((a, b) => a.nome.localeCompare(b.nome)));
  });

  // cria o grupo pelo número do restaurante com a equipe que vai receber os avisos. Antes, pergunta ao WhatsApp o
  // número REAL de cada um (conta antiga não tem o nono dígito: 17/11, o (49) 99822-2592 é 554998222592 lá e ficou
  // de fora). Quem não entra (privacidade "quem pode me adicionar em grupos") volta na resposta, com o link de convite.
  r.post('/grupo', async (c) => {
    const b = await corpo(c);
    const nome = texto(b.nome, 60) || 'Avisos Mineirão';
    const tels = [...new Set((Array.isArray(b.telefones) ? b.telefones : String(b.telefones || '').split(/[\n,;]+/)).map((t) => normalizarTel(t)).filter(Boolean))].slice(0, 20);
    if (!tels.length) throw new ErroPedido('Coloque pelo menos um telefone da equipe.', 'telefones');
    const reais = await numerosReais(c.env, tels);
    const comZap = tels.filter((t) => reais[t]);
    if (!comZap.length) throw new ErroPedido('Nenhum desses telefones tem WhatsApp.', 'telefones');
    const j = await evolution(c.env, '/group/create/{i}', { method: 'POST', body: JSON.stringify({ subject: nome, description: 'Avisos automáticos do sistema do Mineirão (pedidos e atendimento). Só a equipe.', participants: comZap.map((t) => reais[t]) }) });
    const jid = j?.id || j?.groupJid || j?.gid || j?.groupMetadata?.id;
    if (typeof jid !== 'string' || !jid.endsWith('@g.us')) throw new ErroPedido('O grupo foi pedido, mas a Evolution não devolveu o endereço dele. Use "Escolher grupo".', 'whatsapp', 502);
    const cfg = await gravarConfig(db(c), { avisos: { grupo_jid: jid, grupo_nome: nome } });
    const fora = [...tels.filter((t) => !reais[t]), ...(await foraDoGrupo(c.env, jid, comZap.map((t) => reais[t])))];
    await auditar(c, 'criou o grupo de avisos', 'avisos', null, { nome, pedidos: tels.length, fora: fora.length });
    return c.json({ ...cfg.avisos, fora: fora.map((t) => telBonito(t)), convite: fora.length ? await convite(c.env, jid) : null });
  });

  // link de convite do grupo escolhido (para quem não pôde ser adicionado)
  r.get('/convite', async (c) => {
    const cfg = (await lerConfig(db(c))).avisos;
    if (!cfg.grupo_jid) throw new ErroPedido('Escolha ou crie o grupo primeiro.', 'grupo_jid');
    return c.json({ convite: await convite(c.env, cfg.grupo_jid) });
  });

  // aviso de teste: sai na hora, mesmo com os avisos desligados (só precisa do grupo)
  r.post('/teste', async (c) => {
    const cfg = (await lerConfig(db(c))).avisos;
    if (!cfg.grupo_jid) throw new ErroPedido('Escolha ou crie o grupo primeiro.', 'grupo_jid');
    const res = await enviarGrupo(c.env, cfg.grupo_jid, `🧪 *Teste dos avisos* do sistema do Mineirão, enviado por ${c.get('usuario').nome}. Se chegou aqui, está funcionando.`);
    if (!res.ok) throw new ErroPedido('Não saiu: ' + res.erro, 'whatsapp', 502);
    return c.json({ ok: true });
  });

  return r;
}
