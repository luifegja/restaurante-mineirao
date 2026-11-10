// Configuração da loja: padrões no código, só o que a dona mudar fica na tabela config (JSON por chave).
import { diaHora } from './util.js';

export const PADRAO = {
  loja: {
    nome: 'Mineirão Restaurante',
    telefone: '5513981919888',
    endereco: 'Rua Bolívia, 833 · Enseada, Guarujá',
    pix: '',
    url_cardapio: '',               // base dos QR codes (vazio = origem atual)
    tempo_entrega: 50,
    tempo_retirada: 25,
    pedido_minimo: 0,
    pausado: false,
    pausa_motivo: '',
    pausa_ate: '',                  // ISO; vazio = até retomar
    pagamentos: ['Pix', 'Cartão', 'Dinheiro'],
    modos: ['entrega', 'retirada', 'mesa'],
    aviso: '',
    demonstrativo: true,
    entregadores: [],
    imprimir_ao_aceitar: false,
  },
  // dia da semana 0=domingo; cada turno [abre, fecha]; fecha <= abre significa que vira a meia-noite
  horarios: { 0: [], 1: [['11:00', '15:30']], 2: [['11:00', '15:30']], 3: [['11:00', '15:30']], 4: [['11:00', '15:30']], 5: [['11:00', '15:30']], 6: [['11:00', '15:30']] },
  prato_do_dia: { 0: '', 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' },
  mensagens: {
    recebido: 'Olá, {nome}! Recebemos seu pedido *{codigo}* no {loja}. Já já a cozinha confirma por aqui 😋\nAcompanhe: {link}',
    confirmacao: '{nome}, seu pedido *{codigo}* foi aceito e já está no fogão! 🔥\n\n{itens}\n\n*Total: {total}*\n{modo}\nPagamento: {pagamento}\n\nPrevisão: {tempo} min. Qualquer coisa é só responder aqui!',
    saiu_entrega: '{nome}, seu pedido {codigo} saiu para entrega! 🛵 Chega em instantes.',
    pronto_retirada: '{nome}, seu pedido {codigo} está pronto pra retirar no balcão! 🏃',
    servido: '{nome}, seu pedido {codigo} está indo pra sua mesa! 🍽️',
    cancelado: '{nome}, infelizmente precisamos cancelar o pedido {codigo}. Motivo: {motivo}. Pode chamar a gente aqui que resolvemos.',
    enviar: { recebido: true, confirmacao: true, saiu_entrega: true, pronto_retirada: true, servido: false, cancelado: true },
  },
  clube: { ativo: true, meta: 10, premio: 'Marmitex M por nossa conta', texto: 'A cada 10 pedidos diretos, o 11º marmitex é por nossa conta. A contagem é pelo seu telefone.' },
};

export async function lerConfig(db) {
  const linhas = await db.all('SELECT chave, valor FROM config');
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  for (const l of linhas) {
    if (!(l.chave in PADRAO)) continue; // outras chaves da tabela (ex.: "checklist") não são configuração da loja
    try { cfg[l.chave] = mesclar(cfg[l.chave], JSON.parse(l.valor)); } catch {}
  }
  return cfg;
}

export function validarConfig(parcial) {
  const erros = [];
  if (parcial.horarios) {
    for (const d of Object.keys(parcial.horarios)) {
      if (!/^[0-6]$/.test(d) || !Array.isArray(parcial.horarios[d])) { erros.push('horários: dia inválido'); continue; }
      for (const t of parcial.horarios[d]) {
        if (!Array.isArray(t) || t.length !== 2 || !t.every((h) => /^\d{2}:\d{2}$/.test(h))) erros.push('horários: use HH:MM');
      }
    }
  }
  if (parcial.loja) {
    const L = parcial.loja;
    for (const k of ['tempo_entrega', 'tempo_retirada', 'pedido_minimo']) if (L[k] != null && !(Number.isFinite(Number(L[k])) && Number(L[k]) >= 0)) erros.push(`loja.${k} inválido`);
    if (L.pagamentos && (!Array.isArray(L.pagamentos) || !L.pagamentos.length)) erros.push('escolha ao menos uma forma de pagamento');
    if (L.modos && (!Array.isArray(L.modos) || !L.modos.some((m) => ['entrega', 'retirada'].includes(m)))) erros.push('escolha entrega ou retirada');
  }
  if (parcial.clube && parcial.clube.meta != null && !(Number(parcial.clube.meta) >= 2 && Number(parcial.clube.meta) <= 50)) erros.push('meta do clube entre 2 e 50');
  return erros;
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

const min = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const hh = (t) => String(t).replace(':00', 'h').replace(':', 'h');

/** Pausa ativa? (pausa com prazo expira sozinha) */
export function pausada(cfg, d = new Date()) {
  if (!cfg.loja.pausado) return false;
  if (cfg.loja.pausa_ate && Date.parse(cfg.loja.pausa_ate) <= d.getTime()) return false;
  return true;
}

/** Situação da loja agora: aberta?, texto para o cliente. Turno que vira a meia-noite (fecha <= abre) é aceito. */
export function situacao(cfg, d = new Date()) {
  if (pausada(cfg, d)) {
    const ate = cfg.loja.pausa_ate ? ' · volta às ' + new Date(cfg.loja.pausa_ate).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':', 'h') : '';
    return { aberto: false, pausado: true, texto: (cfg.loja.pausa_motivo || 'Pedidos pausados no momento') + ate };
  }
  const { hora, minuto, semana } = diaHora(d);
  const m = hora * 60 + minuto;
  const turnos = (dia) => (cfg.horarios[dia] || []).map(([a, f]) => ({ a: min(a), f: min(f) <= min(a) ? min(f) + 1440 : min(f), txt: f }));
  for (const t of turnos(semana)) if (m >= t.a && m < t.f) return { aberto: true, texto: `Aberto agora · até ${hh(t.txt)}` };
  for (const t of turnos((semana + 6) % 7)) if (t.f > 1440 && m + 1440 < t.f) return { aberto: true, texto: `Aberto agora · até ${hh(t.txt)}` };
  const prox = turnos(semana).find((t) => m < t.a);
  if (prox) return { aberto: false, texto: `Fechado agora · abre hoje às ${hh((cfg.horarios[semana].find(([a]) => min(a) === prox.a) || [])[0])}` };
  for (let i = 1; i <= 7; i++) {
    const t = cfg.horarios[(semana + i) % 7] || [];
    if (t.length) return { aberto: false, texto: `Fechado agora · abre ${i === 1 ? 'amanhã' : DIAS[(semana + i) % 7]} às ${hh(t[0][0])}` };
  }
  return { aberto: false, texto: 'Fechado no momento.' };
}

export function horariosTexto(cfg) {
  const t = (turnos) => turnos.map(([a, f]) => `${hh(a)}–${hh(f)}`).join(' e ');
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
