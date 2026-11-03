// Configuração da loja: padrões no código, só o que a dona mudar fica na tabela config (JSON por chave).
import { diaHora } from './util.js';

export const PADRAO = {
  loja: {
    nome: 'Mineirão Restaurante',
    telefone: '5513981919888',
    endereco: 'Rua Bolívia, 833 · Enseada, Guarujá',
    pix: '',
    tempo_entrega: 50,
    tempo_retirada: 25,
    pedido_minimo: 0,
    pausado: false,
    pausa_motivo: '',
    pagamentos: ['Pix', 'Cartão', 'Dinheiro'],
    modos: ['entrega', 'retirada', 'mesa'],
    aviso: '',
    demonstrativo: true,
  },
  // dia da semana 0=domingo; cada turno [abre, fecha]
  horarios: { 0: [], 1: [['11:00', '15:30']], 2: [['11:00', '15:30']], 3: [['11:00', '15:30']], 4: [['11:00', '15:30']], 5: [['11:00', '15:30']], 6: [['11:00', '15:30']] },
  prato_do_dia: { 0: '', 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' },
  mensagens: {
    confirmacao: 'Olá, {nome}! Recebemos seu pedido *{codigo}* no {loja} 😋\n\n{itens}\n\n*Total: {total}*\n{modo}\nPagamento: {pagamento}\n\nPrevisão: {tempo} min. Qualquer coisa é só responder aqui!',
    saiu_entrega: '{nome}, seu pedido {codigo} saiu para entrega! 🛵 Chega em instantes.',
    pronto_retirada: '{nome}, seu pedido {codigo} está pronto pra retirar no balcão! 🏃',
    cancelado: '{nome}, infelizmente precisamos cancelar o pedido {codigo}. Motivo: {motivo}. Pode chamar a gente aqui que resolvemos.',
    enviar: { confirmacao: true, saiu_entrega: true, pronto_retirada: true, cancelado: true },
  },
  clube: { ativo: true, meta: 10, premio: 'Marmitex M por nossa conta', texto: 'A cada 10 pedidos diretos, o 11º marmitex é por nossa conta. A contagem é pelo seu telefone.' },
};

export async function lerConfig(db) {
  const linhas = await db.all('SELECT chave, valor FROM config');
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  for (const l of linhas) {
    try { cfg[l.chave] = mesclar(cfg[l.chave], JSON.parse(l.valor)); } catch {}
  }
  return cfg;
}

export async function gravarConfig(db, parcial) {
  const atual = await lerConfig(db);
  const ops = [];
  for (const chave of Object.keys(PADRAO)) {
    if (!(chave in parcial)) continue;
    const novo = mesclar(atual[chave], parcial[chave]);
    ops.push(['DELETE FROM config WHERE chave = ?', [chave]]);
    ops.push(['INSERT INTO config (chave, valor) VALUES (?, ?)', [chave, JSON.stringify(novo)]]);
  }
  await db.batch(ops);
  return lerConfig(db);
}

function mesclar(base, extra) {
  if (Array.isArray(base) || Array.isArray(extra) || typeof base !== 'object' || base === null) return extra ?? base;
  const r = { ...base };
  for (const k in extra || {}) r[k] = mesclar(base[k], extra[k]);
  return r;
}

const min = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** Situação da loja agora: aberta?, texto para o cliente, próximo horário. */
export function situacao(cfg, d = new Date()) {
  if (cfg.loja.pausado) return { aberto: false, texto: cfg.loja.pausa_motivo || 'Pedidos pausados no momento. Volte em instantes.' };
  const { hora, minuto, semana } = diaHora(d);
  const m = hora * 60 + minuto;
  const turnos = cfg.horarios[semana] || [];
  for (const [a, f] of turnos) {
    if (m >= min(a) && m < min(f)) return { aberto: true, texto: `Aberto agora · até ${f.replace(':00', 'h').replace(':', 'h')}` };
  }
  const prox = turnos.find(([a]) => m < min(a));
  if (prox) return { aberto: false, texto: `Fechado agora · abre hoje às ${prox[0].replace(':00', 'h').replace(':', 'h')}` };
  for (let i = 1; i <= 7; i++) {
    const t = cfg.horarios[(semana + i) % 7] || [];
    if (t.length) return { aberto: false, texto: `Fechado agora · abre ${i === 1 ? 'amanhã' : DIAS[(semana + i) % 7]} às ${t[0][0].replace(':00', 'h').replace(':', 'h')}` };
  }
  return { aberto: false, texto: 'Fechado no momento.' };
}

export function horariosTexto(cfg) {
  const t = (turnos) => turnos.map(([a, f]) => `${a.replace(':00', 'h').replace(':', 'h')}–${f.replace(':00', 'h').replace(':', 'h')}`).join(' e ');
  const grupos = [];
  for (let d = 0; d < 7; d++) {
    const txt = cfg.horarios[d]?.length ? t(cfg.horarios[d]) : 'fechado';
    const ult = grupos[grupos.length - 1];
    if (ult && ult.txt === txt && ult.ate === d - 1) ult.ate = d;
    else grupos.push({ de: d, ate: d, txt });
  }
  const nome = (d) => DIAS[d].slice(0, 3).replace(/^./, (c) => c.toUpperCase()) + '.';
  return grupos.filter((g) => g.txt !== 'fechado').map((g) => `${g.de === g.ate ? nome(g.de) : nome(g.de) + ' a ' + nome(g.ate)} ${g.txt}`).join(' · ');
}
