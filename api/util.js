// Utilitários sem dependência de host (rodam em Workers e em Node).

export const uid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);
export const agora = () => new Date().toISOString();

const FUSO = 'America/Sao_Paulo';
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

/** Dia (YYYY-MM-DD), hora, minuto e dia da semana (0=dom) no fuso de São Paulo. */
export function diaHora(d = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const dia = `${p.year}-${p.month}-${p.day}`;
  return { dia, hora: Number(p.hour) % 24, minuto: Number(p.minute), semana: new Date(dia + 'T12:00:00Z').getUTCDay() };
}

/** Soma dias a um YYYY-MM-DD. */
export function somarDias(dia, n) {
  const d = new Date(dia + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Telefone brasileiro normalizado para 55DDDNNNNNNNN(N); null se inválido. */
export function normalizarTel(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if (d.length === 12 || d.length === 13) return d.startsWith('55') ? d : null;
  return null;
}

export function telBonito(t) {
  const m = String(t || '').match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : t || '';
}

export const brl = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const arred = (v) => Math.round(Number(v || 0) * 100) / 100;

export const STATUS = ['novo', 'confirmado', 'preparando', 'saiu_entrega', 'pronto_retirada', 'entregue', 'cancelado'];
export const STATUS_NOME = {
  novo: 'Novo', confirmado: 'Confirmado', preparando: 'Em preparo', saiu_entrega: 'Saiu para entrega',
  pronto_retirada: 'Pronto para retirar', entregue: 'Concluído', cancelado: 'Cancelado',
};
export const ABERTOS = ['novo', 'confirmado', 'preparando', 'saiu_entrega', 'pronto_retirada'];

/* --- senha (PBKDF2-SHA256 via WebCrypto) --- */
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derivar(senha, sal, iter) {
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iter }, chave, 256);
}
export async function hashSenha(senha) {
  const sal = crypto.getRandomValues(new Uint8Array(16));
  const iter = 100000;
  return `pbkdf2$${iter}$${b64(sal)}$${b64(await derivar(senha, sal, iter))}`;
}
export async function conferirSenha(senha, hash) {
  const [, iter, sal, esperado] = String(hash).split('$');
  if (!iter || !sal || !esperado) return false;
  const h = b64(await derivar(senha, unb64(sal), Number(iter)));
  if (h.length !== esperado.length) return false;
  let dif = 0;
  for (let i = 0; i < h.length; i++) dif |= h.charCodeAt(i) ^ esperado.charCodeAt(i);
  return dif === 0;
}
export function tokenAleatorio(n = 32) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* --- CSV --- */
export function csv(linhas, colunas) {
  const esc = (v) => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + [colunas.join(';'), ...linhas.map((l) => colunas.map((c) => esc(l[c])).join(';'))].join('\r\n');
}

/** Preenche {chaves} de um template. */
export function template(txt, dados) {
  return String(txt || '').replace(/\{(\w+)\}/g, (_, k) => (dados[k] ?? ''));
}
