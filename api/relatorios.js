// Relatórios e fechamento do dia, calculados em JS sobre os pedidos do período (volume pequeno, SQL portável).
import { ErroPedido, MOTIVOS_CANCELAMENTO, STATUS_NOME, arred, diaValido, somarDias, tipoCancelamento } from './util.js';
import { itensDe } from './pedidos.js';

const TAG = { ifood: 'iFood', ig: 'Instagram', instagram: 'Instagram', gmn: 'Google', google: 'Google Ads', qr: 'QR Code', 'qr-balcao': 'QR balcão', 'qr-cartao': 'QR cartão', mesa: 'Mesa', site: 'Site', tiktok: 'TikTok', zap: 'WhatsApp', indicacao: 'Indicação', direto: 'Direto', balcao: 'Balcão', telefone: 'Telefone', whatsapp: 'WhatsApp' };
export const MODO = { entrega: 'Entrega', retirada: 'Retirada', mesa: 'Mesa' };

export function periodoValido(de, ate) {
  if (!diaValido(de) || !diaValido(ate) || ate < de) throw new ErroPedido('Período inválido.', 'periodo');
  const dias = Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 864e5) + 1;
  if (dias > 366) throw new ErroPedido('Período de no máximo um ano.', 'periodo');
  return dias;
}

export async function relatorio(db, de, ate) {
  const dias = periodoValido(de, ate);
  const atual = await periodo(db, de, ate);
  const anterior = await periodo(db, somarDias(de, -dias), somarDias(de, -1), true);
  return { de, ate, dias, ...atual, anterior };
}

const grupo = (lista, chave, rotulo = (k) => k) => {
  const m = {};
  for (const p of lista) { const k = rotulo(chave(p)); m[k] ||= { nome: k, pedidos: 0, faturamento: 0 }; m[k].pedidos++; m[k].faturamento = arred(m[k].faturamento + p.total); }
  return Object.values(m).sort((a, b) => b.pedidos - a.pedidos);
};

/** Cancelados com motivo, quem, etapa e minutos entre o pedido e o cancelamento; resumo por motivo, etapa e pessoa. */
function cancelamentos(pedidos) {
  const lista = pedidos.filter((p) => p.status === 'cancelado').map((p) => {
    const tipo = p.cancelado_tipo || tipoCancelamento(null, p.cancelado_motivo);
    const min = p.finalizado_em ? Math.max(0, Math.round((Date.parse(p.finalizado_em) - Date.parse(p.criado_em)) / 60000)) : null;
    return { codigo: p.codigo, dia: p.dia, nome: p.nome, origem: p.origem, modo: MODO[p.modo] || p.modo, total: p.total,
      tipo, tipo_nome: MOTIVOS_CANCELAMENTO[tipo], motivo: p.cancelado_motivo, por: p.cancelado_por || '',
      etapa: p.cancelado_etapa || '', etapa_nome: STATUS_NOME[p.cancelado_etapa] || '', minutos: min };
  });
  const resumo = (chave) => {
    const m = {};
    for (const x of lista) { const k = chave(x) || '—'; m[k] ||= { nome: k, pedidos: 0, valor: 0 }; m[k].pedidos++; m[k].valor = arred(m[k].valor + x.total); }
    return Object.values(m).sort((a, b) => b.pedidos - a.pedidos || b.valor - a.valor);
  };
  return {
    lista, valor: arred(lista.reduce((s, x) => s + x.total, 0)),
    por_motivo: resumo((x) => x.tipo_nome), por_etapa: resumo((x) => x.etapa_nome || 'Não registrado'), por_quem: resumo((x) => x.por || 'Não registrado'),
  };
}

async function periodo(db, de, ate, soTotais = false) {
  const pedidos = await db.all('SELECT * FROM pedidos WHERE dia >= ? AND dia <= ? ORDER BY criado_em', [de, ate]);
  const validos = pedidos.filter((p) => p.status !== 'cancelado');
  const fat = arred(validos.reduce((s, p) => s + p.total, 0));
  const totais = {
    pedidos: validos.length, cancelados: pedidos.length - validos.length, faturamento: fat,
    ticket: validos.length ? arred(fat / validos.length) : 0, taxas: arred(validos.reduce((s, p) => s + p.taxa, 0)),
    descontos: arred(validos.reduce((s, p) => s + p.desconto, 0)),
  };
  if (soTotais) return totais;

  const porDia = [];
  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    const do_dia = validos.filter((p) => p.dia === d);
    porDia.push({ dia: d, pedidos: do_dia.length, faturamento: arred(do_dia.reduce((s, p) => s + p.total, 0)) });
  }
  const porHora = Array.from({ length: 24 }, (_, h) => ({ hora: h, pedidos: validos.filter((p) => p.hora === h).length })).filter((x) => x.hora >= 8 && x.hora <= 23);

  const itens = await itensDe(db, validos.map((p) => p.id));
  const prod = {};
  for (const lista of Object.values(itens)) for (const i of lista) {
    const k = i.nome + (i.variacao ? ' ' + i.variacao : '');
    prod[k] ||= { nome: k, qtd: 0, receita: 0 }; prod[k].qtd += i.qtd; prod[k].receita = arred(prod[k].receita + i.total);
  }
  const tels = new Set(validos.map((p) => p.cliente_tel).filter(Boolean));
  const clientes = tels.size ? await db.all(`SELECT telefone, primeiro_pedido_em FROM clientes WHERE telefone IN (${[...tels].map(() => '?').join(',')})`, [...tels]) : [];
  const novos = clientes.filter((c) => c.primeiro_pedido_em && c.primeiro_pedido_em.slice(0, 10) >= de && c.primeiro_pedido_em.slice(0, 10) <= ate).length;

  return {
    totais, por_dia: porDia, por_hora: porHora,
    por_origem: grupo(validos, (p) => p.origem || 'direto', (k) => TAG[k] || k.toUpperCase()),
    por_modo: grupo(validos, (p) => p.modo, (k) => MODO[k] || k),
    por_pagamento: grupo(validos, (p) => p.pagamento),
    por_bairro: grupo(validos.filter((p) => p.bairro), (p) => p.bairro),
    por_entregador: grupo(validos.filter((p) => p.entregador), (p) => p.entregador),
    produtos: Object.values(prod).sort((a, b) => b.qtd - a.qtd).slice(0, 15),
    cupons: grupo(validos.filter((p) => p.cupom), (p) => p.cupom),
    clientes: { total: tels.size, novos, recorrentes: tels.size - novos },
    ...(() => { const c = cancelamentos(pedidos); return { cancelamentos: c.lista, cancel: { valor: c.valor, por_motivo: c.por_motivo, por_etapa: c.por_etapa, por_quem: c.por_quem } }; })(),
  };
}

/** Fechamento do dia: o que entrou em cada forma de pagamento, dinheiro e troco, entregas por entregador. */
export async function fechamento(db, dia) {
  periodoValido(dia, dia);
  const pedidos = await db.all('SELECT * FROM pedidos WHERE dia = ? ORDER BY criado_em', [dia]);
  const validos = pedidos.filter((p) => p.status !== 'cancelado');
  const abertos = validos.filter((p) => !['entregue'].includes(p.status));
  const fat = arred(validos.reduce((s, p) => s + p.total, 0));
  const dinheiro = validos.filter((p) => p.pagamento === 'Dinheiro');
  const entregadores = {};
  for (const p of validos.filter((p) => p.modo === 'entrega')) {
    const k = p.entregador || 'Sem entregador';
    entregadores[k] ||= { nome: k, entregas: 0, taxas: 0, dinheiro: 0 };
    entregadores[k].entregas++; entregadores[k].taxas = arred(entregadores[k].taxas + p.taxa);
    if (p.pagamento === 'Dinheiro') entregadores[k].dinheiro = arred(entregadores[k].dinheiro + p.total);
  }
  return {
    dia, pedidos: validos.length, cancelados: pedidos.length - validos.length, abertos: abertos.length, faturamento: fat,
    ticket: validos.length ? arred(fat / validos.length) : 0,
    por_pagamento: grupo(validos, (p) => p.pagamento),
    por_modo: grupo(validos, (p) => p.modo, (k) => MODO[k] || k),
    por_origem: grupo(validos, (p) => p.origem || 'direto', (k) => TAG[k] || k.toUpperCase()),
    dinheiro: { pedidos: dinheiro.length, total: arred(dinheiro.reduce((s, p) => s + p.total, 0)), troco: arred(dinheiro.reduce((s, p) => s + (p.troco_para ? p.troco_para - p.total : 0), 0)) },
    taxas: arred(validos.reduce((s, p) => s + p.taxa, 0)), descontos: arred(validos.reduce((s, p) => s + p.desconto, 0)),
    entregadores: Object.values(entregadores),
    clube: { resgates: validos.filter((p) => p.carimbo_delta < 0).length, brindes: validos.filter((p) => p.brinde).length },
    ...(() => { const c = cancelamentos(pedidos); return { cancelamentos: c.lista, cancel: { valor: c.valor, por_motivo: c.por_motivo } }; })(),
  };
}
