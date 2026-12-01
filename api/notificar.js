// Mensagens ao cliente: Evolution API (WhatsApp) e/ou webhook (n8n, assinado). Sem nenhum dos dois
// configurado, o pedido fica 'indisponivel' e o cardápio oferece o botão wa.me com a mensagem pronta.
// No ato do pedido vai só o "recebido" (sem texto livre do cliente); a confirmação completa vai ao aceitar.
import { agora, brl, hmac, template, uid, STATUS_NOME } from './util.js';
import { pixAntecipado } from './config.js';
import { registrarAvisoSistema, marcarAvisoSistema } from './ia/nucleo.js';

const TIMEOUT = 5000;

/** Link de acompanhamento. Prefere o endereço público do cardápio (url_cardapio) ao da requisição: aceito no
 * painel, o link saía com o endereço do painel. O subdomínio cardapio. serve /pedido/ mesmo antes de o cardápio
 * ser liberado (api/dominio.js). */
export function linkAcompanhar(cfg, pedido, base = '') {
  let publico = '';
  try { publico = cfg.loja.url_cardapio ? new URL(cfg.loja.url_cardapio).origin : ''; } catch {}
  return `${publico || base || ''}/pedido/?c=${pedido.codigo}&k=${pedido.token || ''}`;
}

/** Pix antecipado: o "recebido" vira "recebido_pix" (total + instrução; a chave vai em seguida, numa mensagem só dela). */
export const tipoEfetivo = (cfg, pedido, tipo) => (tipo === 'recebido' && pixAntecipado(cfg, pedido) && cfg.mensagens.recebido_pix ? 'recebido_pix' : tipo);

/** Instrução do Pix com o valor. Taxa a confirmar ("meu bairro não está aqui"): o valor sai depois, pela equipe. */
export function instrucaoPix(pedido) {
  return pedido.taxa_pendente
    ? 'A taxa de entrega do seu endereço a gente confirma aqui em instantes. Aí é só fazer o Pix do total para a chave abaixo e mandar o comprovante nesta conversa 🙏'
    : `💠 *Pagamento por Pix:* faça o Pix de *${brl(pedido.total)}* para a chave abaixo e mande o comprovante aqui nesta conversa. O pedido vai pra cozinha assim que a gente conferir 🙏`;
}

export function montarMensagem(cfg, pedido, itens, tipoPedido, extra = {}) {
  const tipo = tipoEfetivo(cfg, pedido, tipoPedido);
  const dados = {
    nome: (pedido.nome || '').split(' ')[0],
    codigo: pedido.codigo,
    loja: cfg.loja.nome,
    link: linkAcompanhar(cfg, pedido, extra.base),
    itens: itens.map((i) => `• ${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}${opcoesTxt(i)} (${brl(i.total)})`).join('\n')
      + (pedido.brinde ? `\n🎁 ${pedido.brinde}` : ''),
    total: brl(pedido.total) + (pedido.taxa ? ` (entrega ${brl(pedido.taxa)})` : '') + (pedido.desconto ? ` · desconto ${brl(pedido.desconto)}` : ''),
    modo: pedido.modo === 'entrega' ? `Entrega: ${pedido.endereco}${pedido.complemento ? ', ' + pedido.complemento : ''}${pedido.bairro ? ' · ' + pedido.bairro : ''}`
      : pedido.modo === 'mesa' ? `Mesa ${pedido.mesa}` : 'Retirada no balcão',
    pagamento: pedido.pagamento + (pedido.troco_para ? ` (troco para ${brl(pedido.troco_para)})` : ''),
    tempo: pedido.previsao_min || (pedido.modo === 'entrega' ? cfg.loja.tempo_entrega : cfg.loja.tempo_retirada),
    status: STATUS_NOME[pedido.status] || pedido.status,
    motivo: extra.motivo || 'imprevisto na cozinha',
    mudanca: extra.mudanca || '',
    pix: tipo === 'recebido_pix' ? instrucaoPix(pedido) : '',
  };
  return template(cfg.mensagens[tipo], dados);
}

/** A chave Pix sozinha (fácil de copiar), mandada logo depois do "recebido_pix"; null nos outros casos. */
export const chavePixSeparada = (cfg, pedido, tipo) => (tipoEfetivo(cfg, pedido, tipo) === 'recebido_pix' ? String(cfg.loja.pix).trim() : null);

/** Texto para a equipe copiar e mandar à mão (painel): a mensagem e, no Pix antecipado, a chave no fim. */
export function mensagemParaCopiar(cfg, pedido, itens, tipo, extra = {}) {
  const chave = chavePixSeparada(cfg, pedido, tipo);
  return montarMensagem(cfg, pedido, itens, tipo, extra) + (chave ? `\n\nChave Pix: ${chave}` : '');
}

/** Mensagem que o cliente manda ao restaurante (reserva quando o envio automático não está ligado). */
export function mensagemCliente(cfg, pedido, itens) {
  const linhas = itens.map((i) => `• ${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}${opcoesTxt(i)} (${brl(i.total)})`);
  return [`Olá, ${cfg.loja.nome.split(' ')[0]}! Fiz o pedido *${pedido.codigo}* pelo cardápio 😋`, '', ...linhas, pedido.brinde ? `🎁 ${pedido.brinde}` : '', '',
    `*Total: ${brl(pedido.total)}*`, `Nome: ${pedido.nome}`,
    pedido.modo === 'entrega' ? `Entrega: ${pedido.endereco}${pedido.complemento ? ', ' + pedido.complemento : ''}${pedido.bairro ? ' · ' + pedido.bairro : ''}` : pedido.modo === 'mesa' ? `Mesa ${pedido.mesa}` : 'Retirada no balcão',
    `Pagamento: ${pedido.pagamento}${pedido.troco_para ? ' (troco pra ' + brl(pedido.troco_para) + ')' : ''}${pixAntecipado(cfg, pedido) ? ' (já mando o comprovante aqui)' : ''}`, pedido.obs ? `Obs.: ${pedido.obs}` : '']
    .filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

/** Texto puro para impressora térmica / compartilhar (largura em colunas). */
export function cupomTexto(cfg, pedido, itens, { colunas = 32, cozinha = false } = {}) {
  const L = [], sep = '-'.repeat(colunas);
  const centro = (s) => s.padStart(Math.floor((colunas + s.length) / 2)).padEnd(colunas);
  const linha = (a, b) => { const r = String(b); const esq = String(a).slice(0, colunas - r.length - 1); return esq.padEnd(colunas - r.length) + r; };
  L.push(centro(cfg.loja.nome.toUpperCase()), centro(cfg.loja.endereco.slice(0, colunas)), sep);
  L.push(`PEDIDO ${pedido.codigo}`, `${new Date(pedido.criado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · ${(pedido.origem || 'direto').toUpperCase()}`, sep);
  L.push(pedido.nome, pedido.cliente_tel ? telTxt(pedido.cliente_tel) : '', pedido.modo === 'entrega' ? 'ENTREGA' : pedido.modo === 'mesa' ? `MESA ${pedido.mesa}` : 'RETIRADA');
  if (pedido.modo === 'entrega') L.push(...quebrar(`${pedido.endereco}${pedido.complemento ? ', ' + pedido.complemento : ''}`, colunas), pedido.bairro || '', pedido.referencia ? `Ref.: ${pedido.referencia}` : '');
  L.push(sep);
  for (const i of itens) {
    const nome = `${i.adicionado_em ? '+ ' : ''}${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}${i.adicionado_em && cozinha ? ' (ACRESCENTADO)' : ''}`;
    L.push(cozinha ? nome.toUpperCase() : linha(nome, brl(i.total)));
    const op = opcoesTxt(i, { obs: false }).replace(/^ \(|\)$/g, '');
    if (op) L.push(...quebrar('  ' + op, colunas));
    if (i.obs) L.push(...quebrar('  OBS: ' + (cozinha ? i.obs.toUpperCase() : i.obs), colunas));
  }
  if (pedido.brinde) L.push(`* ${pedido.brinde}`);
  L.push(sep);
  if (!cozinha) {
    L.push(linha('Subtotal', brl(pedido.subtotal)));
    if (pedido.desconto) L.push(linha(`Desconto${pedido.cupom ? ' (' + pedido.cupom + ')' : ''}`, '-' + brl(pedido.desconto)));
    if (pedido.taxa) L.push(linha('Entrega', brl(pedido.taxa)));
    L.push(linha('TOTAL', brl(pedido.total)), sep);
    L.push(`${pedido.pagamento}${pedido.troco_para ? ' · troco p/ ' + brl(pedido.troco_para) + ' (levar ' + brl(pedido.troco_para - pedido.total) + ')' : ''}`);
  }
  if (pedido.obs) L.push(sep, ...quebrar('OBS: ' + pedido.obs, colunas));
  L.push(sep, centro(cozinha ? `PREVISAO ${pedido.previsao_min || '-'} MIN` : 'Obrigado! Volte sempre.'), '', '');
  return L.filter((l) => l !== '').join('\n');
}
const telTxt = (t) => { const m = String(t).match(/^55(\d{2})(\d{4,5})(\d{4})$/); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : t; };
function quebrar(s, n) { const out = []; let t = String(s || ''); while (t.length > n) { let i = t.lastIndexOf(' ', n); if (i < n / 2) i = n; out.push(t.slice(0, i)); t = t.slice(i).trim(); } if (t) out.push(t); return out; }

/** " (Frango à Milanesa; obs.: sem macarrão)": opções escolhidas e, com `obs`, a observação do item. */
function opcoesTxt(i, { obs = true } = {}) {
  let o = [];
  try { o = (typeof i.opcoes === 'string' ? JSON.parse(i.opcoes || '[]') : (i.opcoes || [])).map((x) => x.nome); } catch { /* opções ilegíveis */ }
  const partes = [o.join(', '), obs && i.obs ? 'obs.: ' + i.obs : ''].filter(Boolean);
  return partes.length ? ' (' + partes.join('; ') + ')' : '';
}

/** Envia (ou registra que não dá) e devolve o whatsapp_status resultante. */
export async function notificar(env, db, cfg, pedido, itens, tipo, extra = {}) {
  if (!pedido.cliente_tel) return 'pulado';
  if (cfg.mensagens.enviar?.[tipo] === false) {
    await db.batch([['UPDATE pedidos SET whatsapp_status = ? WHERE id = ? AND whatsapp_status = ?', ['pulado', pedido.id, 'pendente']]]);
    return 'pulado';
  }
  const texto = montarMensagem(cfg, pedido, itens, tipo, extra);
  let status = 'indisponivel';
  const log = [];

  if (envioEvolution(env)) {
    // fica na conversa da IA ANTES de sair: o eco do WhatsApp (fromMe) não pode parecer "a equipe respondeu"
    const aviso = await registrarAvisoSistema(db, pedido.cliente_tel, texto);
    try {
      const r = await fetch(`${env.EVOLUTION_URL.replace(/\/$/, '')}/message/sendText/${env.EVOLUTION_INSTANCE}`, {
        method: 'POST', headers: { 'content-type': 'application/json', apikey: env.EVOLUTION_KEY },
        body: JSON.stringify({ number: pedido.cliente_tel, text: texto, linkPreview: false }), signal: AbortSignal.timeout(TIMEOUT),
      });
      status = r.ok ? 'enviado' : 'erro';
      log.push({ canal: 'evolution', http: r.status });
      await marcarAvisoSistema(db, aviso, r.ok, r.ok ? (await r.json().catch(() => null))?.key?.id : null);
    } catch (e) { status = 'erro'; log.push({ canal: 'evolution', erro: String(e).slice(0, 200) }); await marcarAvisoSistema(db, aviso, false, null); }
    const chave = status === 'enviado' ? chavePixSeparada(cfg, pedido, tipo) : null;
    if (chave) {
      const aviso2 = await registrarAvisoSistema(db, pedido.cliente_tel, chave);
      try {
        const r = await fetch(`${env.EVOLUTION_URL.replace(/\/$/, '')}/message/sendText/${env.EVOLUTION_INSTANCE}`, {
          method: 'POST', headers: { 'content-type': 'application/json', apikey: env.EVOLUTION_KEY },
          body: JSON.stringify({ number: pedido.cliente_tel, text: chave, linkPreview: false }), signal: AbortSignal.timeout(TIMEOUT),
        });
        log.push({ canal: 'evolution', parte: 'chave_pix', http: r.status });
        await marcarAvisoSistema(db, aviso2, r.ok, r.ok ? (await r.json().catch(() => null))?.key?.id : null);
      } catch (e) { log.push({ canal: 'evolution', parte: 'chave_pix', erro: String(e).slice(0, 200) }); await marcarAvisoSistema(db, aviso2, false, null); }
    }
  }
  if (env?.WEBHOOK_URL) {
    try {
      const corpo = JSON.stringify({ evento: tipo, pedido: { ...pedido, itens }, mensagem: texto, chave_pix: chavePixSeparada(cfg, pedido, tipo) || undefined, loja: cfg.loja.nome });
      const headers = { 'content-type': 'application/json' };
      if (env.WEBHOOK_SECRET) headers['x-mineirao-assinatura'] = 'sha256=' + (await hmac(env.WEBHOOK_SECRET, corpo));
      const r = await fetch(env.WEBHOOK_URL, { method: 'POST', headers, body: corpo, signal: AbortSignal.timeout(TIMEOUT) });
      log.push({ canal: 'webhook', http: r.status });
      if (status === 'indisponivel') status = r.ok ? 'enviado' : 'erro';
    } catch (e) { log.push({ canal: 'webhook', erro: String(e).slice(0, 200) }); if (status === 'indisponivel') status = 'erro'; }
  }
  await db.batch([
    ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)',
      [uid(), pedido.id, 'whatsapp', JSON.stringify({ tipo, status, log, texto }), agora()]],
    ['UPDATE pedidos SET whatsapp_status = ? WHERE id = ?', [status, pedido.id]],
  ]);
  return status;
}

/** Envio automático pela Evolution: as três variáveis E WHATSAPP_AUTOMATICO diferente de 0 (ausente = ligado, como
 * sempre foi). No prod-2 fica 0 até a dona liberar: conectar o número na tela WhatsApp (api/whatsapp.js) usa as
 * mesmas variáveis e não pode, por si só, sair mandando mensagem a cliente. */
export function envioEvolution(env) {
  if (!(env?.EVOLUTION_URL && env.EVOLUTION_KEY && env.EVOLUTION_INSTANCE)) return false;
  return !['0', 'false', 'nao', 'não', 'off'].includes(String(env.WHATSAPP_AUTOMATICO ?? '').trim().toLowerCase());
}

export function integracoes(env) {
  return {
    evolution: envioEvolution(env),
    webhook: Boolean(env?.WEBHOOK_URL),
    api_token: Boolean(env?.API_TOKEN),
  };
}
export const whatsappAutomatico = (env) => { const i = integracoes(env); return i.evolution || i.webhook; };
