// Relatórios calculados em JS sobre os pedidos do período (volume pequeno, SQL portável).
import { arred, somarDias } from './util.js';
import { itensDe } from './pedidos.js';

const TAG = { ifood: 'iFood', ig: 'Instagram', instagram: 'Instagram', gmn: 'Google', google: 'Google Ads', qr: 'QR Code', mesa: 'QR Code', site: 'Site', tiktok: 'TikTok', zap: 'WhatsApp', indicacao: 'Indicação', direto: 'Direto' };

export async function relatorio(db, de, ate) {
  const dias = Math.max(1, Math.round((Date.parse(ate) - Date.parse(de)) / 864e5) + 1);
  const atual = await periodo(db, de, ate);
  const anterior = await periodo(db, somarDias(de, -dias), somarDias(de, -1), true);
  return { de, ate, dias, ...atual, anterior };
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

  const grupo = (lista, chave, rotulo = (k) => k) => {
    const m = {};
    for (const p of lista) { const k = rotulo(chave(p)); m[k] ||= { nome: k, pedidos: 0, faturamento: 0 }; m[k].pedidos++; m[k].faturamento = arred(m[k].faturamento + p.total); }
    return Object.values(m).sort((a, b) => b.pedidos - a.pedidos);
  };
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
  const tels = new Set(validos.map((p) => p.cliente_tel));
  const clientes = tels.size ? await db.all(`SELECT telefone, primeiro_pedido_em FROM clientes WHERE telefone IN (${[...tels].map(() => '?').join(',')})`, [...tels]) : [];
  const novos = clientes.filter((c) => c.primeiro_pedido_em && c.primeiro_pedido_em.slice(0, 10) >= de && c.primeiro_pedido_em.slice(0, 10) <= ate).length;

  return {
    totais, por_dia: porDia, por_hora: porHora,
    por_origem: grupo(validos, (p) => p.origem || 'direto', (k) => TAG[k] || k.toUpperCase()),
    por_modo: grupo(validos, (p) => p.modo, (k) => ({ entrega: 'Entrega', retirada: 'Retirada', mesa: 'Mesa' }[k] || k)),
    por_pagamento: grupo(validos, (p) => p.pagamento),
    por_bairro: grupo(validos.filter((p) => p.bairro), (p) => p.bairro),
    produtos: Object.values(prod).sort((a, b) => b.qtd - a.qtd).slice(0, 15),
    cupons: grupo(validos.filter((p) => p.cupom), (p) => p.cupom),
    clientes: { total: tels.size, novos, recorrentes: tels.size - novos },
    cancelamentos: pedidos.filter((p) => p.status === 'cancelado').map((p) => ({ codigo: p.codigo, dia: p.dia, motivo: p.cancelado_motivo, total: p.total })),
  };
}
