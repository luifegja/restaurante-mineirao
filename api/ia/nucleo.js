// Núcleo da atendente de IA do WhatsApp: estado das conversas e das mensagens, a regra de quem responde.
// O n8n orquestra (webhook, espera, modelo, envio); quem DECIDE é este arquivo, pela API (/api/v1/ia/*).
// Mapa e porquês: docs/IA.md. Mesmo desenho do imobtrack/advotrack (trava por conversa, espera do cliente
// terminar de digitar, lote reivindicado, humano pausa a IA, conferência antes de enviar), sem Chatwoot:
// a equipe responde pelo celular, e o que o celular manda chega aqui como `fromMe` não enviado pela IA.
import { ABERTOS, agora, normalizarTel, texto as cortar, uid, variantesTel } from '../util.js';
import { situacao } from '../config.js';
import { avisoChamada, avisoComprovante } from '../avisos.js';

export const TRAVA_VENCE_MS = 10 * 60 * 1000;   // trava esquecida (execução morta) vence em 10 min
const ECO_MS = 3 * 60 * 1000;                    // eco do que a IA mandou, reconhecido pelo texto, por até 3 min
const PRESA_MS = 90 * 1000;                      // mensagem pendente sem ninguém cuidando há 90 s: o disparo se perdeu
const FOLLOWUP_VELHO_MS = 3 * 3600e3;            // link mandado há mais de 3 h não puxa mais conversa
// Envio em massa da equipe (o cardápio do dia que vai todo dia aos clientes fixos, por lista de transmissão): o mesmo
// texto, de pelo menos 30 caracteres, em mais de uma conversa em até 3 h. Não é a equipe assumindo a conversa, então não
// pausa a IA (18/11/2026: cada envio calava a IA por 6 h com cada cliente da lista).
const DIFUSAO_MS = 3 * 3600e3;
const DIFUSAO_MIN_CHARS = 30;
// Comando de teste (como o #excluir@ do imobtrack): só telefone da lista de teste. Apaga a conversa e recomeça do zero.
export const RESET_TESTE = /#excluir@/i;
export const MSG_RESET_INICIO = '🧹 *Tudo apagado*';
export const msgReset = (linkEsquecer) => `${MSG_RESET_INICIO}: conversa, pedidos e cadastro deste número.`
  + (linkEsquecer ? `\n\nPara apagar também o que ficou guardado no seu celular (nome, endereço, carrinho), abra: ${linkEsquecer}` : '')
  + '\n\nPode recomeçar o teste do zero.';

/** Etiquetas de origem que o site e o cardápio põem no fim da mensagem do wa.me (public/assets/rastreio.js). */
const TAGS = { IF: 'ifood', IG: 'ig', GMN: 'gmn', GADS: 'google', QR: 'qr', SITE: 'site', TT: 'tiktok', ZAP: 'zap', IND: 'indicacao', DIR: 'direto' };

export async function evento(db, tipo, { conversa_id = null, nivel = 'info', dados = null } = {}) {
  await db.run('INSERT INTO ia_eventos (id, conversa_id, tipo, nivel, dados, criado_em) VALUES (?, ?, ?, ?, ?, ?)',
    [uid(), conversa_id, tipo, nivel, dados ? JSON.stringify(dados).slice(0, 4000) : null, agora()]);
}

/* ---------------- Evolution → mensagem normalizada ---------------- */

function desembrulhar(m) {
  let x = m && typeof m === 'object' ? m : {};
  for (let i = 0; i < 5; i++) {
    const w = x.ephemeralMessage?.message || x.viewOnceMessage?.message || x.viewOnceMessageV2?.message
      || x.viewOnceMessageV2Extension?.message || x.documentWithCaptionMessage?.message;
    if (!w) break;
    x = w;
  }
  return x;
}

const digitos = (j) => String(j || '').split('@')[0].split(':')[0].replace(/\D/g, '');

/** Telefone de quem fala: o JID com @s.whatsapp.net; com LID (@lid), o número vem nos campos "Pn"/"Alt". */
export function telefoneDe(data) {
  const k = data?.key || {};
  const cands = [k.remoteJid, k.remoteJidAlt, k.senderPn, data?.remoteJidAlt, k.participantPn, data?.senderPn];
  const pn = cands.find((j) => typeof j === 'string' && j.endsWith('@s.whatsapp.net'));
  if (pn) { const d = digitos(pn); return normalizarTel(d) || (d.length >= 8 && d.length <= 15 ? d : null); }
  const lid = cands.find((j) => typeof j === 'string' && j.endsWith('@lid'));
  return lid ? 'lid:' + digitos(lid) : null;
}

/** Conteúdo da mensagem: tipo, texto e o que der para guardar da mídia (nunca o binário). */
export function conteudoDe(message) {
  const m = desembrulhar(message);
  const ctx = (o) => o?.contextInfo || null;
  if (typeof m.conversation === 'string') return { tipo: 'texto', texto: m.conversation };
  if (m.extendedTextMessage) return { tipo: 'texto', texto: m.extendedTextMessage.text || '', ctx: ctx(m.extendedTextMessage) };
  if (m.imageMessage) return { tipo: 'imagem', texto: m.imageMessage.caption || '', midia: { mimetype: m.imageMessage.mimetype || null }, ctx: ctx(m.imageMessage) };
  if (m.audioMessage) return { tipo: 'audio', texto: '', midia: { mimetype: m.audioMessage.mimetype || null, segundos: Number(m.audioMessage.seconds) || null } };
  if (m.videoMessage) return { tipo: 'video', texto: m.videoMessage.caption || '', midia: { segundos: Number(m.videoMessage.seconds) || null }, texto_ia: '[vídeo: não consigo assistir vídeos]' };
  if (m.documentMessage) return { tipo: 'documento', texto: m.documentMessage.caption || '', midia: { arquivo: m.documentMessage.fileName || null, mimetype: m.documentMessage.mimetype || null }, texto_ia: `[documento ${m.documentMessage.fileName || ''}: não consigo abrir documentos]` };
  if (m.stickerMessage) return { tipo: 'figurinha', texto: '', texto_ia: '[figurinha]' };
  const loc = m.locationMessage || m.liveLocationMessage;
  if (loc) {
    const nome = [loc.name, loc.address].filter(Boolean).join(' · ');
    return { tipo: 'localizacao', texto: `[localização${nome ? ': ' + nome : ''} (${loc.degreesLatitude}, ${loc.degreesLongitude})]` };
  }
  if (m.contactMessage) {
    const waid = (String(m.contactMessage.vcard || '').match(/waid=(\d+)/) || [])[1];
    return { tipo: 'contato', texto: `[contato: ${m.contactMessage.displayName || ''}${waid ? ' ' + waid : ''}]` };
  }
  if (m.contactsArrayMessage) return { tipo: 'contato', texto: `[${(m.contactsArrayMessage.contacts || []).length} contatos]` };
  const escolha = m.buttonsResponseMessage?.selectedDisplayText || m.listResponseMessage?.title || m.templateButtonReplyMessage?.selectedDisplayText;
  if (escolha) return { tipo: 'texto', texto: escolha };
  if (m.reactionMessage) return { ignorar: 'reacao' };
  if (m.protocolMessage || m.senderKeyDistributionMessage || m.messageContextInfo && Object.keys(m).length === 1) return { ignorar: 'protocolo' };
  if (m.editedMessage || m.pollUpdateMessage) return { ignorar: 'edicao_ou_enquete' };
  return { tipo: 'outro', texto: '', texto_ia: '[mensagem de um tipo que não consigo ler]' };
}

/** Origem pela etiqueta "[IG]" no fim da mensagem (site/cardápio) ou pelo anúncio que levou à conversa (CTWA). */
export function origemDe(textoMsg, ctx) {
  const m = String(textoMsg || '').match(/\[([A-Z]{2,6})\]\s*$/);
  if (m && TAGS[m[1]]) return { origem: TAGS[m[1]], texto: textoMsg.slice(0, m.index).trim() };
  const ad = ctx?.externalAdReply;
  if (ad && (ad.sourceType === 'ad' || ad.sourceId || ad.sourceUrl)) return { origem: 'anuncio', anuncio: cortar(ad.title || ad.body || ad.sourceId, 120), texto: textoMsg };
  return { origem: null, texto: textoMsg };
}

/**
 * Corpo do webhook MESSAGES_UPSERT da Evolution 2.x → lista de mensagens normalizadas ({ignorar} quando não é conosco).
 * O corpo traz a `apikey` da instância: nada dele é guardado inteiro, nem devolvido.
 */
export function normalizarEvolution(corpo, env = {}) {
  if (!corpo || typeof corpo !== 'object') return [{ ignorar: 'corpo_invalido' }];
  const ev = String(corpo.event || '').toLowerCase().replace(/_/g, '.');
  if (ev && ev !== 'messages.upsert') return [{ ignorar: 'evento_' + ev }];
  if (env.EVOLUTION_INSTANCE && corpo.instance && corpo.instance !== env.EVOLUTION_INSTANCE) return [{ ignorar: 'outra_instancia' }];
  const lista = Array.isArray(corpo.data) ? corpo.data : Array.isArray(corpo.data?.messages) ? corpo.data.messages : [corpo.data];
  return lista.map((data) => {
    const k = data?.key;
    if (!k || typeof k.remoteJid !== 'string') return { ignorar: 'sem_chave' };
    const jid = k.remoteJid;
    if (jid.endsWith('@g.us')) return { ignorar: 'grupo' };
    if (jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return { ignorar: 'status_ou_canal' };
    const telefone = telefoneDe(data);
    if (!telefone) return { ignorar: 'sem_telefone' };
    const c = conteudoDe(data.message);
    if (c.ignorar) return { ignorar: c.ignorar };
    return {
      externo_id: cortar(k.id, 120) || null, de_mim: k.fromMe === true, jid: cortar(jid, 80), telefone,
      nome: cortar(data.pushName, 80) || null, tipo: c.tipo, texto: cortar(c.texto, 4000), texto_ia: c.texto_ia || null,
      midia: c.midia ? { ...c.midia, chave: { id: k.id, remoteJid: jid, fromMe: k.fromMe === true } } : null, ctx: c.ctx || null,
    };
  });
}

/* ---------------- conversas ---------------- */

export async function obterConversa(db, canal, telefone, { jid = null, nome = null } = {}) {
  let c = await db.get('SELECT * FROM ia_conversas WHERE canal = ? AND telefone = ?', [canal, telefone]);
  if (!c && canal === 'whatsapp') {
    // conversa gravada antes de 16/11 sem o nono dígito: passa para o número com o 9 (normalizarTel)
    const antigo = variantesTel(telefone).find((t) => t !== telefone);
    if (antigo && (await db.get('SELECT id FROM ia_conversas WHERE canal = ? AND telefone = ?', [canal, antigo]))) {
      await db.run('UPDATE ia_conversas SET telefone = ? WHERE canal = ? AND telefone = ?', [telefone, canal, antigo]).catch(() => {});
      c = await db.get('SELECT * FROM ia_conversas WHERE canal = ? AND telefone = ?', [canal, telefone]);
    }
  }
  if (!c) {
    const t = agora();
    try {
      await db.run('INSERT INTO ia_conversas (id, canal, telefone, jid, nome, estado, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)', [uid(), canal, telefone, jid, nome, 'ativa', t]);
    } catch (e) { if (!/unique|duplicate|constraint/i.test(String(e))) throw e; } // corrida: outra mensagem criou junto
    c = await db.get('SELECT * FROM ia_conversas WHERE canal = ? AND telefone = ?', [canal, telefone]);
  }
  if ((jid && jid !== c.jid) || (nome && nome !== c.nome)) {
    await db.run('UPDATE ia_conversas SET jid = COALESCE(?, jid), nome = COALESCE(?, nome) WHERE id = ?', [jid, nome, c.id]);
    c = { ...c, jid: jid || c.jid, nome: nome || c.nome };
  }
  return c;
}

export const lerConversa = (db, id) => db.get('SELECT * FROM ia_conversas WHERE id = ?', [String(id || '').slice(0, 40)]);

const previaDe = (autor, tipo, txt) => cortar((autor === 'cliente' ? '' : autor === 'ia' ? 'IA: ' : autor === 'equipe' ? 'Equipe: ' : 'Sistema: ')
  + (txt || ({ audio: '🎤 áudio', imagem: '📷 foto', video: '🎬 vídeo', documento: '📄 documento', figurinha: 'figurinha' }[tipo] || '')), 140);

export async function inserirMensagem(db, conv, { externo_id = null, autor, tipo = 'texto', texto: txt = '', texto_ia = null, midia = null, estado = 'ok', lote = null, por = null }) {
  const id = uid(), t = agora();
  const col = { cliente: 'ultima_cliente_em', ia: 'ultima_ia_em', equipe: 'ultima_equipe_em' }[autor];
  await db.batch([
    ['INSERT INTO ia_mensagens (id, conversa_id, externo_id, autor, tipo, texto, texto_ia, midia, estado, lote, criado_em, por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, conv.id, externo_id, autor, tipo, txt, texto_ia, midia ? JSON.stringify(midia) : null, estado, lote, t, por]],
    [`UPDATE ia_conversas SET ultima_em = ?, previa = ?${col ? `, ${col} = ?` : ''} WHERE id = ?`, col ? [t, previaDe(autor, tipo, txt), t, conv.id] : [t, previaDe(autor, tipo, txt), conv.id]],
  ]);
  return id;
}

export const telefonesTeste = (cfg) => (cfg.ia.telefones_teste || []).map((t) => normalizarTel(t) || String(t).replace(/\D/g, '')).filter(Boolean);

/** Pausa com prazo vencido volta para a IA (na hora em que alguém olha; o vigia faz o mesmo a cada minuto). */
export async function conferirPausa(db, conv) {
  if (conv.estado === 'pausada' && conv.pausada_ate && Date.parse(conv.pausada_ate) <= Date.now()) {
    const n = await db.run("UPDATE ia_conversas SET estado = 'ativa', pausa_motivo = NULL, pausada_ate = NULL WHERE id = ? AND estado = 'pausada'", [conv.id]);
    if (n) await evento(db, 'ia.retomada', { conversa_id: conv.id, dados: { motivo: 'a pausa venceu' } });
    return { ...conv, estado: 'ativa', pausa_motivo: null, pausada_ate: null };
  }
  return conv;
}

/** A IA pode responder esta conversa agora? (canal de teste do painel: sempre) */
export function decidir(cfg, conv, d = new Date()) {
  if (conv.canal === 'teste') return { processar: true };
  if (!cfg.ia.ligada) return { processar: false, motivo: 'desligada' };
  if (cfg.ia.modo_teste && !telefonesTeste(cfg).includes(conv.telefone)) return { processar: false, motivo: 'fora_do_teste' };
  if (conv.estado === 'humano') return { processar: false, motivo: 'aguardando_equipe' };
  if (conv.estado === 'pausada' && (!conv.pausada_ate || Date.parse(conv.pausada_ate) > d.getTime())) return { processar: false, motivo: 'pausada' };
  if (!cfg.ia.fora_do_horario && !situacao(cfg, d).aberto) return { processar: false, motivo: 'fora_do_horario' };
  return { processar: true };
}

/** Pausa a IA numa conversa. `horas` 0/null = até alguém devolver no painel. */
export async function pausar(db, conv, motivo, horas, { evento: ev = true, por = null } = {}) {
  const ate = horas > 0 ? new Date(Date.now() + horas * 3600e3).toISOString() : null;
  const indefinida = conv.estado === 'pausada' && !conv.pausada_ate;
  if (indefinida && motivo === 'equipe') return false; // pausa "até retomar" não vira pausa com prazo
  await db.run("UPDATE ia_conversas SET estado = 'pausada', pausa_motivo = ?, pausada_ate = ? WHERE id = ?", [motivo, ate, conv.id]);
  // o que estava esperando resposta da IA fica com quem assumiu
  await db.run("UPDATE ia_mensagens SET estado = 'ignorada' WHERE conversa_id = ? AND autor = 'cliente' AND estado = 'pendente'", [conv.id]);
  const mudou = conv.estado !== 'pausada' || conv.pausa_motivo !== motivo;
  if (ev && mudou) await evento(db, 'ia.pausada', { conversa_id: conv.id, dados: { motivo, ate, por, antes: conv.estado } });
  return mudou;
}

/** Aviso automático de pedido (api/notificar.js) entra na conversa como 'sistema' antes de ir pela Evolution. */
export async function registrarAvisoSistema(db, telefone, txt) {
  if (!db?.get || !telefone) return null; // envio de teste da tela Integrações usa um banco de mentira
  try {
    const conv = await obterConversa(db, 'whatsapp', telefone);
    return await inserirMensagem(db, conv, { autor: 'sistema', texto: String(txt || '').slice(0, 4000), estado: 'enviando' });
  } catch (e) { console.error('[ia] aviso de pedido fora da conversa', e?.message || e); return null; }
}

export async function marcarAvisoSistema(db, id, ok, externoId) {
  if (!id || !db?.run) return;
  try { await db.run('UPDATE ia_mensagens SET estado = ?, externo_id = COALESCE(externo_id, ?) WHERE id = ?', [ok ? 'enviada' : 'falhou', externoId ? String(externoId).slice(0, 120) : null, id]); }
  catch { await db.run('UPDATE ia_mensagens SET estado = ? WHERE id = ?', [ok ? 'enviada' : 'falhou', id]).catch(() => {}); }
}

/* ---------------- entrada (webhook da Evolution, via n8n 01) ---------------- */

export async function registrarEntrada(db, env, cfg, corpo) {
  const lista = normalizarEvolution(corpo, env);
  const out = { processar: [], itens: [] };
  for (const m of lista) {
    const r = await registrarUma(db, cfg, m);
    out.itens.push(r);
    if (r.acao === 'processar' && !out.processar.includes(r.conversa_id)) out.processar.push(r.conversa_id);
  }
  if (out.itens.some((i) => i.conversa_id)) await marcarEstado(db, { entrada_em: agora() });
  return out;
}

/**
 * O texto que a equipe acabou de mandar pelo celular já foi para outra conversa há pouco? Então é envio em massa.
 * O primeiro destinatário foi pausado antes de dar para saber: a pausa que esse texto causou é desfeita aqui (só se a
 * conversa estava com a IA antes e ninguém escreveu depois).
 */
export async function tratarDifusao(db, conv, texto, msgId) {
  const t = String(texto || '').trim();
  if (t.length < DIFUSAO_MIN_CHARS) return false;
  const desde = new Date(Date.now() - DIFUSAO_MS).toISOString();
  const outras = await db.all("SELECT conversa_id, MAX(criado_em) AS em FROM ia_mensagens WHERE autor = 'equipe' AND texto = ? AND conversa_id <> ? AND criado_em >= ? GROUP BY conversa_id",
    [texto, conv.id, desde]);
  if (!outras.length) return false;
  for (const o of outras) {
    const c = await db.get("SELECT id, estado, pausa_motivo FROM ia_conversas WHERE id = ?", [o.conversa_id]);
    if (!c || c.estado !== 'pausada' || c.pausa_motivo !== 'equipe') continue;
    const depois = await db.get("SELECT id FROM ia_mensagens WHERE conversa_id = ? AND autor IN ('cliente', 'equipe') AND criado_em > ? LIMIT 1", [c.id, o.em]);
    if (depois) continue; // a conversa andou depois do envio: quem cuida dela é a equipe
    const ev = await db.get("SELECT dados FROM ia_eventos WHERE conversa_id = ? AND tipo = 'ia.pausada' AND criado_em >= ? ORDER BY criado_em DESC LIMIT 1", [c.id, o.em]);
    let antes = null; try { antes = JSON.parse(ev?.dados || 'null')?.antes; } catch { /* evento antigo */ }
    if (antes !== 'ativa') continue; // a pausa não nasceu desse envio
    const n = await db.run("UPDATE ia_conversas SET estado = 'ativa', pausa_motivo = NULL, pausada_ate = NULL WHERE id = ? AND estado = 'pausada'", [c.id]);
    if (n) await evento(db, 'ia.retomada', { conversa_id: c.id, dados: { motivo: 'envio em massa da equipe' } });
  }
  await evento(db, 'ia.difusao', { conversa_id: conv.id, dados: { mensagem: msgId, conversas: outras.length + 1 } });
  return true;
}

async function registrarUma(db, cfg, m) {
  if (m.ignorar) return { acao: 'ignorar', motivo: m.ignorar };
  if (m.externo_id && (await db.get('SELECT id FROM ia_mensagens WHERE externo_id = ?', [m.externo_id]))) return { acao: 'ignorar', motivo: m.de_mim ? 'eco' : 'repetida' };
  let conv = await obterConversa(db, 'whatsapp', m.telefone, { jid: m.jid, nome: m.de_mim ? null : m.nome });

  if (m.de_mim) {
    // eco da confirmação do #excluir@ (ela não fica gravada: a conversa recomeça vazia)
    if (String(m.texto || '').startsWith(MSG_RESET_INICIO)) return { acao: 'ignorar', motivo: 'eco', conversa_id: conv.id };
    // Eco do que a IA, o aviso de pedido ou a equipe pelo painel mandou: o envio grava ANTES de chamar a Evolution,
    // sem o id; se o webhook chegar antes da resposta do envio, o texto igual nos últimos 3 min prova que a mensagem é
    // nossa. (A equipe pelo celular chega sempre com o id do webhook: nunca tem externo_id vazio.)
    const desde = new Date(Date.now() - ECO_MS).toISOString();
    const eco = await db.get("SELECT id FROM ia_mensagens WHERE conversa_id = ? AND autor IN ('ia', 'sistema', 'equipe') AND externo_id IS NULL AND texto = ? AND criado_em >= ? ORDER BY criado_em DESC LIMIT 1",
      [conv.id, m.texto, desde]);
    if (eco && m.texto) {
      await db.run('UPDATE ia_mensagens SET externo_id = ? WHERE id = ?', [m.externo_id, eco.id]).catch(() => {});
      return { acao: 'ignorar', motivo: 'eco', conversa_id: conv.id };
    }
    // Alguém da equipe respondeu pelo celular: a mensagem fica no histórico e a IA cala nessa conversa.
    // Envio em massa (o mesmo texto em várias conversas, como o cardápio do dia) fica no histórico e não pausa:
    // se o cliente responder, a IA atende já sabendo o que foi mandado.
    const msgId = await inserirMensagem(db, conv, { externo_id: m.externo_id, autor: 'equipe', tipo: m.tipo, texto: m.texto, texto_ia: m.texto_ia, midia: m.midia });
    if (await tratarDifusao(db, conv, m.texto, msgId)) return { acao: 'registrada', motivo: 'equipe_difusao', conversa_id: conv.id };
    const mudou = await pausar(db, conv, 'equipe', Number(cfg.ia.pausa_equipe_h) || 0);
    return { acao: mudou ? 'pausou' : 'registrada', motivo: 'equipe', conversa_id: conv.id };
  }

  if (RESET_TESTE.test(m.texto || '')) {
    if (!telefonesTeste(cfg).includes(conv.telefone)) {
      await inserirMensagem(db, conv, { externo_id: m.externo_id, autor: 'cliente', tipo: m.tipo, texto: m.texto, estado: 'ignorada' });
      await evento(db, 'ia.reset_negado', { conversa_id: conv.id, nivel: 'aviso', dados: { motivo: 'telefone fora da lista de teste' } });
      return { acao: 'registrada', motivo: 'reset_negado', conversa_id: conv.id };
    }
    await resetarTeste(db, conv);
    return { acao: 'reset', motivo: 'reset', conversa_id: conv.id };
  }

  conv = await conferirPausa(db, conv);
  let txt = m.texto;
  if (!conv.origem && conv.ultima_cliente_em == null) {
    const o = origemDe(txt, m.ctx);
    txt = o.texto;
    if (o.origem) {
      await db.run('UPDATE ia_conversas SET origem = ? WHERE id = ? AND origem IS NULL', [o.anuncio ? 'anuncio:' + o.anuncio : o.origem, conv.id]);
      conv.origem = o.origem;
    }
  } else txt = origemDe(txt, null).texto; // etiqueta repetida não vai para a IA
  const dec = decidir(cfg, conv);
  const msgId = await inserirMensagem(db, conv, { externo_id: m.externo_id, autor: 'cliente', tipo: m.tipo, texto: txt, texto_ia: m.texto_ia, midia: m.midia, estado: dec.processar ? 'pendente' : 'ignorada' });
  return dec.processar ? { acao: 'processar', conversa_id: conv.id } : { acao: 'registrada', motivo: dec.motivo, conversa_id: conv.id, mensagem_id: msgId, tipo: m.tipo };
}

/**
 * #excluir@ de telefone de teste: apaga TUDO deste número para recomeçar o teste do zero (16/11/2026, pedido do Vítor):
 * a conversa (mensagens, eventos, pausa, fila, trava, link; duplicatas antigas sem o nono dígito somem), os pedidos
 * (itens e histórico; o uso de cupom volta) e o cadastro (dados e carimbos do Clube). Só para a lista de teste.
 */
export async function resetarTeste(db, conv) {
  const tels = variantesTel(conv.telefone);
  const em = (lista) => lista.map(() => '?').join(', ');
  const convs = tels.length ? await db.all(`SELECT id FROM ia_conversas WHERE canal = 'whatsapp' AND telefone IN (${em(tels)})`, tels) : [];
  const ids = [...new Set([conv.id, ...convs.map((x) => x.id)])];
  const pedidos = tels.length ? await db.all(`SELECT id, cupom FROM pedidos WHERE cliente_tel IN (${em(tels)})`, tels) : [];
  const ops = [];
  for (const id of ids) {
    ops.push(['DELETE FROM ia_mensagens WHERE conversa_id = ?', [id]], ['DELETE FROM ia_eventos WHERE conversa_id = ?', [id]]);
    if (id !== conv.id) ops.push(['DELETE FROM ia_conversas WHERE id = ?', [id]]);
  }
  for (const p of pedidos) {
    ops.push(['DELETE FROM pedido_itens WHERE pedido_id = ?', [p.id]], ['DELETE FROM eventos WHERE pedido_id = ?', [p.id]], ['DELETE FROM pedidos WHERE id = ?', [p.id]]);
    if (p.cupom) ops.push(['UPDATE cupons SET usos = usos - 1 WHERE codigo = ? AND usos > 0', [p.cupom]]);
  }
  if (tels.length) ops.push([`DELETE FROM clientes WHERE telefone IN (${em(tels)})`, tels]);
  ops.push(["UPDATE ia_conversas SET estado = 'ativa', origem = NULL, pausa_motivo = NULL, pausada_ate = NULL, humano_motivo = NULL, humano_resumo = NULL, humano_em = NULL, trava = NULL, trava_em = NULL, ciclo_em = NULL, ultima_em = NULL, ultima_cliente_em = NULL, ultima_ia_em = NULL, ultima_equipe_em = NULL, previa = NULL, link_em = NULL, followup_em = NULL WHERE id = ?", [conv.id]]);
  await db.batch(ops);
  await evento(db, 'ia.reset_teste', { conversa_id: conv.id, nivel: 'aviso', dados: { motivo: '#excluir@', pedidos: pedidos.length, conversas: ids.length } });
  return { pedidos: pedidos.length, conversas: ids.length };
}

/**
 * Follow-up (ideia do Luiz, 16/11/2026): a IA mandou o link do cardápio, a conversa ficou `followup_min` em silêncio e
 * aquele número não fez pedido → UMA mensagem. Só com a loja aberta, a conversa com a IA (não pausada, não na fila, sem
 * trava), o número liberado (modo de teste) e uma vez por link. Devolve as conversas; quem envia é a rota do vigia.
 */
export async function followupsDevidos(db, cfg, d = new Date()) {
  const ia = cfg.ia;
  if (!ia.ligada || !ia.followup || !String(ia.followup_texto || '').trim() || !situacao(cfg, d).aberto) return [];
  const minutos = Math.max(5, Number(ia.followup_min) || 20);
  const limite = new Date(d.getTime() - minutos * 60e3).toISOString();
  const velho = new Date(d.getTime() - FOLLOWUP_VELHO_MS).toISOString();
  const cands = await db.all(`SELECT * FROM ia_conversas WHERE canal = 'whatsapp' AND estado = 'ativa' AND trava IS NULL
    AND link_em IS NOT NULL AND link_em <= ? AND link_em >= ? AND (followup_em IS NULL OR followup_em < link_em)
    AND (ultima_em IS NULL OR ultima_em <= ?) ORDER BY link_em LIMIT 10`, [limite, velho, limite]);
  const devidos = [];
  for (const c of cands) {
    if (String(c.telefone).startsWith('lid:')) continue; // sem o telefone de verdade não dá para conferir o pedido
    if (!decidir(cfg, c, d).processar) continue;
    if (await db.get('SELECT 1 AS x FROM pedidos WHERE cliente_tel = ? AND criado_em >= ? LIMIT 1', [c.telefone, c.link_em])) continue;
    devidos.push(c);
  }
  return devidos;
}

/* ---------------- ciclo do n8n 10: trava → espera → lote → contexto → (agente) → turno → envio → fim ---------------- */

export async function travar(db, conversaId, execucao) {
  const t = agora(), vencida = new Date(Date.now() - TRAVA_VENCE_MS).toISOString();
  const n = await db.run('UPDATE ia_conversas SET trava = ?, trava_em = ?, ciclo_em = ? WHERE id = ? AND (trava IS NULL OR trava = ? OR trava_em < ?)',
    [execucao, t, t, conversaId, execucao, vencida]);
  return n > 0;
}

export async function soltar(db, conversaId, execucao) {
  return (await db.run('UPDATE ia_conversas SET trava = NULL, trava_em = NULL WHERE id = ? AND trava = ?', [conversaId, execucao])) > 0;
}

/** Espera o cliente terminar de digitar: janela desde a última mensagem, teto desde o início do ciclo. */
export async function espera(db, cfg, conv, iteracao = 0, d = Date.now()) {
  const r = await db.get("SELECT COUNT(*) AS n, MIN(criado_em) AS primeira, MAX(criado_em) AS ultima FROM ia_mensagens WHERE conversa_id = ? AND autor = 'cliente' AND estado = 'pendente'", [conv.id]);
  const n = Number(r?.n || 0);
  if (!n) return { esperar: 0, pendentes: 0 };
  const teste = conv.canal === 'teste';
  const janela = teste ? 3 : Number(cfg.ia.janela_s) || 12;
  const teto = teste ? 8 : Number(cfg.ia.teto_s) || 40;
  const inicio = Math.max(Date.parse(r.primeira), conv.ciclo_em ? Date.parse(conv.ciclo_em) : 0);
  const desdeUltima = (d - Date.parse(r.ultima)) / 1000, desdeInicio = (d - inicio) / 1000;
  if (desdeUltima >= janela || desdeInicio >= teto || iteracao >= 12) return { esperar: 0, pendentes: n };
  return { esperar: Math.max(1, Math.ceil(Math.min(janela - desdeUltima, teto - desdeInicio))), pendentes: n };
}

export async function reivindicar(db, conv, execucao) {
  await db.run("UPDATE ia_mensagens SET estado = 'lote', lote = ? WHERE conversa_id = ? AND autor = 'cliente' AND estado = 'pendente'", [execucao, conv.id]);
  const msgs = await db.all("SELECT id, tipo, texto_ia FROM ia_mensagens WHERE conversa_id = ? AND lote = ? AND estado = 'lote' ORDER BY criado_em", [conv.id, execucao]);
  return { mensagens: msgs.length, midias: msgs.filter((x) => ['audio', 'imagem'].includes(x.tipo) && x.texto_ia == null).map((x) => x.id) };
}

/** Lote volta a pendente (novas mensagens chegaram antes do envio): o próximo ciclo responde tudo junto. */
export async function devolverLote(db, conv, execucao) {
  await db.run("UPDATE ia_mensagens SET estado = 'pendente', lote = NULL WHERE conversa_id = ? AND lote = ? AND estado = 'lote'", [conv.id, execucao]);
  await db.run('UPDATE ia_conversas SET ciclo_em = ? WHERE id = ? AND trava = ?', [agora(), conv.id, execucao]);
}

const pendentesDe = async (db, conv) => Number((await db.get("SELECT COUNT(*) AS n FROM ia_mensagens WHERE conversa_id = ? AND autor = 'cliente' AND estado = 'pendente'", [conv.id]))?.n || 0);

/** Conferência antes de mandar a resposta (cancel-before-send do imobtrack). */
export async function preEnvio(db, cfg, conv, execucao) {
  if (conv.trava !== execucao) return { acao: 'abortar', motivo: 'trava_perdida' };
  conv = await conferirPausa(db, conv);
  const dec = decidir(cfg, conv);
  if (!dec.processar && conv.estado !== 'humano') {
    await concluir(db, conv, execucao, 'ignorada'); // a resposta pronta não sai; a trava solta aqui mesmo
    return { acao: 'abortar', motivo: dec.motivo };
  }
  const novas = await pendentesDe(db, conv);
  return novas ? { acao: 'reprocessar', novas } : { acao: 'enviar' };
}

export async function concluir(db, conv, execucao, estadoLote = 'respondida') {
  await db.run('UPDATE ia_mensagens SET estado = ? WHERE conversa_id = ? AND lote = ? AND estado = ?', [estadoLote, conv.id, execucao, 'lote']);
  await soltar(db, conv.id, execucao);
  return { pendentes: await pendentesDe(db, conv) };
}

/** Erro numa execução do n8n (workflow ERR): solta a trava dela e passa a conversa para a equipe. */
export async function registrarErroN8n(db, { execucao, workflow, no, mensagem }) {
  const conv = execucao ? await db.get('SELECT * FROM ia_conversas WHERE trava = ?', [String(execucao)]) : null;
  if (conv) {
    await db.run("UPDATE ia_mensagens SET estado = 'erro' WHERE conversa_id = ? AND lote = ? AND estado = 'lote'", [conv.id, String(execucao)]);
    await soltar(db, conv.id, String(execucao));
    if (conv.canal === 'whatsapp') await chamarHumano(db, conv, { motivo: 'falha_tecnica', resumo: 'A IA travou ao responder esta conversa. Leia e responda pelo celular.' });
  }
  await evento(db, 'n8n.erro', { conversa_id: conv?.id || null, nivel: 'erro', dados: { workflow: cortar(workflow, 80), execucao: cortar(execucao, 40), no: cortar(no, 80), mensagem: cortar(mensagem, 500) } });
  return { ok: true, conversa_id: conv?.id || null };
}

/** A IA pediu (ou precisou de) gente: a conversa entra na fila "pedem atendente" do painel, com alerta. */
export async function chamarHumano(db, conv, { motivo, resumo, pedido = null }) {
  const t = agora();
  await db.run("UPDATE ia_conversas SET estado = 'humano', humano_motivo = ?, humano_resumo = ?, humano_em = ?, pausa_motivo = NULL, pausada_ate = NULL WHERE id = ?",
    [cortar(motivo, 60) || 'motivo_nao_informado', cortar(resumo, 600) || null, t, conv.id]);
  await evento(db, 'ia.chamou_humano', { conversa_id: conv.id, nivel: 'aviso', dados: { motivo, resumo: cortar(resumo, 300), pedido: pedido || undefined } });
  await avisoChamada(db, conv, { motivo, resumo, pedido }); // grupo da equipe no WhatsApp, se ligado (só enfileira)
}

/**
 * A IA chamou a equipe por alteração de pedido (17/11/2026, cenários do Luiz: endereço errado, item a mais no meio do
 * preparo): o pedido em andamento deste número ganha a faixa "cliente pediu alteração" no quadro e na cozinha, até a
 * equipe marcar "feita". Qual pedido: o do código, entre os em andamento deste número; sem código (ou código que não
 * bate), só se houver UM em andamento. Devolve o código marcado ou null (aí fica só a fila de Conversas).
 */
export async function pedirAlteracao(db, conv, { codigo = null, resumo = '' } = {}) {
  const tel = conv.canal === 'whatsapp' ? normalizarTel(conv.telefone) : null;
  if (!tel) return null;
  const abertos = await db.all(`SELECT id, codigo, status FROM pedidos WHERE cliente_tel = ? AND status IN (${ABERTOS.map(() => '?').join(', ')}) ORDER BY criado_em DESC LIMIT 10`, [tel, ...ABERTOS]);
  const p = (codigo && abertos.find((x) => x.codigo === codigo)) || (abertos.length === 1 ? abertos[0] : null);
  if (!p) return null;
  const t = agora(), txt = cortar(resumo, 600) || 'O cliente pediu uma alteração pelo WhatsApp: veja a conversa.';
  await db.batch([
    // pedido de alteração que chega com outro ainda aberto: soma os dois (a cozinha vê tudo)
    ["UPDATE pedidos SET alteracao = CASE WHEN alteracao IS NULL OR alteracao = '' THEN ? ELSE alteracao || ' / ' || ? END, alteracao_em = ? WHERE id = ?", [txt, txt, t, p.id]],
    ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, 'alteracao_pedida', JSON.stringify({ resumo: txt, por: 'cliente, pelo WhatsApp', conversa_id: conv.id }), t]],
  ]);
  return p.codigo;
}

/** Valores em reais de um texto ("R$ 45,00", "R$1.234,5") em centavos. */
export function valoresEmCentavos(t) {
  return [...String(t || '').matchAll(/R\$\s?(\d{1,3}(?:\.?\d{3})*(?:,\d{1,2})?)/g)].map((m) => Math.round(Number(m[1].replace(/\./g, '').replace(',', '.')) * 100));
}

/**
 * Pix antecipado (01/12/2026): o cliente mandou foto de comprovante (modelo.js descreve começando por "Comprovante de
 * pagamento:"). O pedido Pix em andamento deste número ganha o comprovante (selo no painel, aviso no grupo); quem
 * confere e aceita é a equipe. Qual pedido: entre os Pix abertos das últimas 24 h, o "novo" sem comprovante cujo total
 * aparece no comprovante; senão o "novo" sem comprovante mais recente; senão o mais recente. Devolve o código ou null.
 */
/** O nome aparece no texto? (sem acento e sem caixa; basta o primeiro e o último nome do titular) */
export function nomeAparece(nome, texto) {
  const n = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ');
  const partes = n(nome).split(/\s+/).filter((p) => p.length > 1);
  if (!partes.length) return null;
  const t = ' ' + n(texto).replace(/\s+/g, ' ') + ' ';
  return [partes[0], partes[partes.length - 1]].every((p) => t.includes(' ' + p + ' '));
}

export async function registrarComprovante(db, conv, descricao, { titular = '' } = {}) {
  const tel = conv.canal === 'whatsapp' ? normalizarTel(conv.telefone) : null;
  if (!tel || !/^\s*comprovante de pagamento/i.test(String(descricao || ''))) return null;
  const desde = new Date(Date.now() - 864e5).toISOString();
  const abertos = await db.all(`SELECT id, codigo, status, total, nome, cliente_tel, comprovante_em FROM pedidos WHERE cliente_tel = ? AND pagamento = 'Pix' AND criado_em >= ? AND status IN (${ABERTOS.map(() => '?').join(', ')}) ORDER BY criado_em DESC LIMIT 10`, [tel, desde, ...ABERTOS]);
  if (!abertos.length) return null;
  const valores = valoresEmCentavos(descricao);
  const esperando = abertos.filter((p) => p.status === 'novo' && !p.comprovante_em);
  const p = esperando.find((x) => valores.includes(Math.round(Number(x.total) * 100))) || esperando[0] || abertos[0];
  const t = agora(), txt = cortar(String(descricao).replace(/^\s*comprovante de pagamento:?\s*/i, ''), 600) || 'comprovante recebido';
  // 02/12/2026 (MN-0033): a cliente pagou R$ 60 e depois os R$ 10 da entrega. Cada comprovante vale pelo primeiro valor;
  // o pedido confere quando um deles é o total ou quando a soma de todos dá o total.
  const total = Math.round(Number(p.total) * 100);
  const anteriores = (await db.all("SELECT dados FROM eventos WHERE pedido_id = ? AND tipo = 'comprovante'", [p.id]))
    .map((e) => { try { const d = JSON.parse(e.dados || '{}'); return d.valor ?? valoresEmCentavos(d.resumo)[0] ?? 0; } catch { return 0; } });
  const valor = valores[0] ?? null;
  const soma = anteriores.reduce((a, v) => a + (Number(v) || 0), 0) + (valor || 0);
  const confere = valores.length ? (valores.includes(total) || soma === total) : null;
  const titularOk = String(titular || '').trim() ? nomeAparece(titular, descricao) : null;
  const juntos = p.comprovante_em ? cortar(`${(await db.get('SELECT comprovante FROM pedidos WHERE id = ?', [p.id]))?.comprovante || ''} / ${txt}`, 1200) : txt;
  await db.batch([
    ['UPDATE pedidos SET comprovante = ?, comprovante_em = ? WHERE id = ?', [juntos, t, p.id]],
    ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, 'comprovante', JSON.stringify({ resumo: txt, valor, soma: anteriores.length ? soma : undefined, confere, titular: titularOk, conversa_id: conv.id }), t]],
  ]);
  await avisoComprovante(db, p, { confere, titular: titularOk });
  return p.codigo;
}

/**
 * A equipe aceitou o pedido (02/12/2026, MN-0031): a conversa que a IA tinha passado à equipe por causa do pagamento
 * volta para a IA. A confirmação do pedido já responde o "deu certo?"; sem isso o cliente ficava sem resposta até
 * alguém tocar em "Devolver à IA". Só motivos de pagamento: outro assunto continua com a equipe.
 */
export async function devolverAposAceite(db, telefone, codigo) {
  const tels = variantesTel(normalizarTel(telefone) || '');
  if (!tels.length) return 0;
  const convs = await db.all(`SELECT id, humano_motivo FROM ia_conversas WHERE canal = 'whatsapp' AND estado = 'humano' AND humano_motivo IN ('comprovante', 'pagamento') AND telefone IN (${tels.map(() => '?').join(', ')})`, tels);
  let n = 0;
  for (const c of convs) {
    const ok = await db.run("UPDATE ia_conversas SET estado = 'ativa', humano_motivo = NULL, humano_resumo = NULL, humano_em = NULL WHERE id = ? AND estado = 'humano'", [c.id]);
    if (ok) { n += 1; await evento(db, 'ia.retomada', { conversa_id: c.id, dados: { motivo: 'pedido aceito pela equipe', pedido: codigo, de: c.humano_motivo } }); }
  }
  return n;
}

/* ---------------- estado de operação (vigia, batimento do n8n, WhatsApp) ---------------- */

export async function lerEstado(db) {
  const l = await db.get('SELECT valor FROM config WHERE chave = ?', ['ia_estado']);
  try { return l ? JSON.parse(l.valor) : {}; } catch { return {}; }
}

export async function marcarEstado(db, parcial) {
  const novo = { ...(await lerEstado(db)), ...parcial };
  await db.batch([['DELETE FROM config WHERE chave = ?', ['ia_estado']], ['INSERT INTO config (chave, valor) VALUES (?, ?)', ['ia_estado', JSON.stringify(novo)]]]);
  return novo;
}

/**
 * Cron de 1 minuto (n8n 13): pausas vencidas voltam, travas esquecidas soltam, conversas com mensagem parada
 * sem ninguém cuidando voltam para o n8n, e o estado do WhatsApp é espelhado (queda só depois de 2 leituras).
 * `lerWhatsapp` devolve 'open' | 'connecting' | 'close' | null (null = não deu para ler; nada muda).
 */
export async function vigia(db, lerWhatsapp) {
  const t = agora(), dt = Date.now();
  const vencidas = await db.all("SELECT * FROM ia_conversas WHERE estado = 'pausada' AND pausada_ate IS NOT NULL AND pausada_ate <= ?", [t]);
  for (const c of vencidas) await conferirPausa(db, c);
  const vencida = new Date(dt - TRAVA_VENCE_MS).toISOString();
  const presasTrava = await db.all('SELECT id, trava FROM ia_conversas WHERE trava IS NOT NULL AND trava_em < ?', [vencida]);
  for (const c of presasTrava) {
    await db.run("UPDATE ia_mensagens SET estado = 'erro' WHERE conversa_id = ? AND lote = ? AND estado = 'lote'", [c.id, c.trava]);
    await soltar(db, c.id, c.trava);
    await evento(db, 'ia.trava_vencida', { conversa_id: c.id, nivel: 'aviso', dados: { execucao: c.trava } });
  }
  const limite = new Date(dt - PRESA_MS).toISOString();
  const presas = (await db.all("SELECT DISTINCT m.conversa_id AS id FROM ia_mensagens m JOIN ia_conversas c ON c.id = m.conversa_id WHERE m.autor = 'cliente' AND m.estado = 'pendente' AND m.criado_em < ? AND c.trava IS NULL",
    [limite])).map((x) => x.id).slice(0, 10);

  const antes = await lerEstado(db);
  const parcial = { n8n_em: t };
  const leitura = lerWhatsapp ? await lerWhatsapp().catch(() => null) : null;
  if (leitura) {
    parcial.whatsapp_leitura = leitura;
    // conectado vale na hora; queda só com duas leituras seguidas (a reconexão normal do Baileys não vira alarme)
    const confirmado = leitura === 'open' || antes.whatsapp_leitura === leitura ? leitura : antes.whatsapp;
    if (confirmado && confirmado !== antes.whatsapp) {
      parcial.whatsapp = confirmado; parcial.whatsapp_desde = t;
      if (antes.whatsapp || confirmado !== 'open') {
        await evento(db, confirmado === 'open' ? 'whatsapp.conectado' : 'whatsapp.desconectado', { nivel: confirmado === 'open' ? 'info' : 'erro', dados: { estado: confirmado } });
      }
    }
  }
  const estado = await marcarEstado(db, parcial);
  return { presas, retomadas: vencidas.length, travas_soltas: presasTrava.length, whatsapp: estado.whatsapp || null };
}
