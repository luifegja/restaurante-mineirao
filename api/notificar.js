// Mensagens ao cliente: Evolution API (WhatsApp) e/ou webhook (n8n). Sem nenhum dos dois
// configurado, o pedido fica 'indisponivel' e o cardápio oferece o botão wa.me com a mensagem pronta.
import { agora, brl, template, uid, STATUS_NOME } from './util.js';

export function montarMensagem(cfg, pedido, itens, tipo, extra = {}) {
  const dados = {
    nome: (pedido.nome || '').split(' ')[0],
    codigo: pedido.codigo,
    loja: cfg.loja.nome,
    itens: itens.map((i) => `• ${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}${opcoesTxt(i)} (${brl(i.total)})`).join('\n')
      + (pedido.brinde ? `\n🎁 ${pedido.brinde}` : ''),
    total: brl(pedido.total) + (pedido.taxa ? ` (entrega ${brl(pedido.taxa)})` : '') + (pedido.desconto ? ` · desconto ${brl(pedido.desconto)}` : ''),
    modo: pedido.modo === 'entrega' ? `Entrega: ${pedido.endereco}${pedido.bairro ? ' · ' + pedido.bairro : ''}`
      : pedido.modo === 'mesa' ? `Mesa ${pedido.mesa}` : 'Retirada no balcão',
    pagamento: pedido.pagamento + (pedido.troco_para ? ` (troco para ${brl(pedido.troco_para)})` : ''),
    tempo: pedido.modo === 'entrega' ? cfg.loja.tempo_entrega : cfg.loja.tempo_retirada,
    status: STATUS_NOME[pedido.status] || pedido.status,
    motivo: extra.motivo || '',
  };
  return template(cfg.mensagens[tipo], dados);
}

/** Mensagem que o cliente manda ao restaurante (reserva quando o envio automático não está ligado). */
export function mensagemCliente(cfg, pedido, itens) {
  const linhas = itens.map((i) => `• ${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}${opcoesTxt(i)} (${brl(i.total)})`);
  return [`Olá, ${cfg.loja.nome.split(' ')[0]}! Fiz o pedido *${pedido.codigo}* pelo cardápio 😋`, '', ...linhas, pedido.brinde ? `🎁 ${pedido.brinde}` : '', '',
    `*Total: ${brl(pedido.total)}*`, `Nome: ${pedido.nome}`,
    pedido.modo === 'entrega' ? `Entrega: ${pedido.endereco}${pedido.bairro ? ' · ' + pedido.bairro : ''}` : pedido.modo === 'mesa' ? `Mesa ${pedido.mesa}` : 'Retirada no balcão',
    `Pagamento: ${pedido.pagamento}${pedido.troco_para ? ' (troco pra ' + brl(pedido.troco_para) + ')' : ''}`, pedido.obs ? `Obs.: ${pedido.obs}` : '']
    .filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

function opcoesTxt(i) {
  try { const o = JSON.parse(i.opcoes || '[]'); return o.length ? ' (' + o.map((x) => x.nome).join(', ') + ')' : ''; } catch { return ''; }
}

/** Envia (ou registra que não dá) e devolve o whatsapp_status resultante. */
export async function notificar(env, db, cfg, pedido, itens, tipo, extra = {}) {
  if (cfg.mensagens.enviar?.[tipo] === false) return 'pulado';
  const texto = montarMensagem(cfg, pedido, itens, tipo, extra);
  let status = 'indisponivel';
  const log = [];

  if (env?.EVOLUTION_URL && env.EVOLUTION_KEY && env.EVOLUTION_INSTANCE) {
    try {
      const r = await fetch(`${env.EVOLUTION_URL.replace(/\/$/, '')}/message/sendText/${env.EVOLUTION_INSTANCE}`, {
        method: 'POST', headers: { 'content-type': 'application/json', apikey: env.EVOLUTION_KEY },
        body: JSON.stringify({ number: pedido.cliente_tel, text: texto }),
      });
      status = r.ok ? 'enviado' : 'erro';
      log.push({ canal: 'evolution', http: r.status });
    } catch (e) { status = 'erro'; log.push({ canal: 'evolution', erro: String(e) }); }
  }
  if (env?.WEBHOOK_URL) {
    try {
      const r = await fetch(env.WEBHOOK_URL, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ evento: tipo, pedido: { ...pedido, itens }, mensagem: texto, loja: cfg.loja.nome }),
      });
      log.push({ canal: 'webhook', http: r.status });
      if (status === 'indisponivel') status = r.ok ? 'enviado' : 'erro';
    } catch (e) { log.push({ canal: 'webhook', erro: String(e) }); if (status === 'indisponivel') status = 'erro'; }
  }
  await db.batch([
    ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)',
      [uid(), pedido.id, 'whatsapp', JSON.stringify({ tipo, status, log, texto }), agora()]],
    ['UPDATE pedidos SET whatsapp_status = ? WHERE id = ?', [status, pedido.id]],
  ]);
  return status;
}

export function integracoes(env) {
  return {
    evolution: Boolean(env?.EVOLUTION_URL && env.EVOLUTION_KEY && env.EVOLUTION_INSTANCE),
    webhook: Boolean(env?.WEBHOOK_URL),
    api_token: Boolean(env?.API_TOKEN),
  };
}
