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

/*
 * Dias de venda de um produto (18/11/2026: Kit Feijoada só às quartas e sábados). No banco, "3,6" (0 = domingo);
 * vazio ou os sete dias = todo dia (null).
 */
const PLURAL_DIA = ['domingos', 'segundas', 'terças', 'quartas', 'quintas', 'sextas', 'sábados'];
export function diasDe(v) {
  const lista = Array.isArray(v) ? v : String(v ?? '').split(',');
  const d = [...new Set(lista.map((x) => String(x).trim()).filter((x) => /^[0-6]$/.test(x)).map(Number))].sort((a, b) => a - b);
  return d.length && d.length < 7 ? d : null;
}
export const diasParaBanco = (v) => diasDe(v)?.join(',') || null;
/** "às quartas e sábados" */
export function diasTexto(dias) {
  const d = diasDe(dias);
  if (!d) return 'todos os dias';
  const n = d.map((x) => PLURAL_DIA[x]);
  return 'às ' + (n.length > 1 ? n.slice(0, -1).join(', ') + ' e ' + n.at(-1) : n[0]);
}
export const vendeNoDia = (p, semana) => { const d = diasDe(p?.dias); return !d || d.includes(semana); };

/** Soma dias a um YYYY-MM-DD. */
export function somarDias(dia, n) {
  const d = new Date(dia + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const diaValido = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s + 'T12:00:00Z'));

/** Telefone brasileiro normalizado para 55DDDNNNNNNNN(N); null se inválido. */
/** Telefone com DDI 55 e, no celular, SEMPRE com o nono dígito. Conta antiga do WhatsApp chega sem o 9 (o JID vem
 * 55 + DDD + 8 dígitos) e o cliente digita com o 9: sem isto a mesma pessoa virava duas, e a IA não achava o pedido
 * nem os avisos dele (teste de 16/11/2026). Fixo começa com 2 a 5 e fica como está. */
export function normalizarTel(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = d.replace(/^0+/, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  if ((d.length !== 12 && d.length !== 13) || !d.startsWith('55')) return null;
  if (d.length === 12 && /^55\d{2}[6-9]/.test(d)) d = d.slice(0, 4) + '9' + d.slice(4);
  return d;
}

/** As formas em que o mesmo celular pode estar gravado em dado antigo (com e sem o nono dígito). */
export function variantesTel(t) {
  const c = normalizarTel(t);
  if (!c) return [];
  return /^55\d{2}9[6-9]\d{7}$/.test(c) ? [c, c.slice(0, 4) + c.slice(5)] : [c];
}

export function telBonito(t) {
  const m = String(t || '').match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : t || '';
}

export const brl = (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const arred = (v) => Math.round(Number(v || 0) * 100) / 100;

/** "12,50", "R$ 1.234,56", "12.5" -> número; null se não for número. */
export function dinheiro(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? arred(v) : null;
  let s = String(v).replace(/[^\d,.-]/g, '');
  if (!/\d/.test(s)) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? arred(n) : null;
}

export const STATUS = ['novo', 'confirmado', 'preparando', 'saiu_entrega', 'pronto_retirada', 'servido', 'entregue', 'cancelado'];
export const STATUS_NOME = {
  novo: 'Novo', confirmado: 'Aceito', preparando: 'Em preparo', saiu_entrega: 'Saiu para entrega',
  pronto_retirada: 'Pronto para retirar', servido: 'Servido', entregue: 'Concluído', cancelado: 'Cancelado',
};
export const ABERTOS = ['novo', 'confirmado', 'preparando', 'saiu_entrega', 'pronto_retirada', 'servido'];
export const FECHADOS = ['entregue', 'cancelado'];
/** Transições permitidas por status atual (o "pronto" depende do modo; ver prontoDe). */
export const TRANSICOES = {
  novo: ['confirmado', 'preparando', 'cancelado'],
  confirmado: ['preparando', 'cancelado'],
  preparando: ['saiu_entrega', 'pronto_retirada', 'servido', 'cancelado'],
  saiu_entrega: ['entregue', 'cancelado'],
  pronto_retirada: ['entregue', 'cancelado'],
  servido: ['entregue', 'cancelado'],
  entregue: [],
  cancelado: [],
};
/**
 * Motivos de cancelamento (24/11/2026, pedido do Luiz: "vários cancelados e não sei por quê").
 * O código vai em pedidos.cancelado_tipo e agrupa o relatório; o texto livre (cancelado_motivo) é o detalhe
 * e o que o cliente lê. A ordem é a dos botões do painel; o painel tem a mesma lista (o teste confere).
 */
export const MOTIVOS_CANCELAMENTO = {
  acabou_item: 'Acabou um item',
  fora_area: 'Fora da área de entrega',
  cliente_desistiu: 'Cliente pediu pra cancelar',
  sem_contato: 'Não conseguimos contato',
  pagamento: 'Problema no pagamento',
  cozinha: 'Cozinha lotada ou fechando',
  repetido: 'Pedido repetido',
  teste: 'Pedido de teste / engano',
  outro: 'Outro motivo',
  nao_informado: 'Sem motivo informado',
};
/** Código do motivo a partir do que veio (código válido ou o texto antigo dos botões); serve também para os cancelados de antes. */
export function tipoCancelamento(tipo, motivo) {
  if (tipo && MOTIVOS_CANCELAMENTO[tipo]) return tipo;
  const m = String(motivo || '').trim().toLowerCase();
  if (!m || m === 'sem motivo informado') return 'nao_informado';
  for (const [k, nome] of Object.entries(MOTIVOS_CANCELAMENTO)) if (m === nome.toLowerCase()) return k;
  if (/\btest|engano|errad/.test(m)) return 'teste';
  if (/repetid|duplicad|duas vezes|em dobro/.test(m)) return 'repetido';
  if (/acabou|esgot|faltou|sem estoque|não tem mais|nao tem mais/.test(m)) return 'acabou_item';
  if (/fora d[ae] área|fora d[ae] area|não entrega|nao entrega|longe/.test(m)) return 'fora_area';
  if (/desist|cliente (pediu|cancelou|quis)|não quer|nao quer|mudou de ideia/.test(m)) return 'cliente_desistiu';
  if (/contato|não atend|nao atend|não respond|nao respond/.test(m)) return 'sem_contato';
  if (/pix|pagamento|pagou|cartão|cartao|comprovante/.test(m)) return 'pagamento';
  if (/lotad|cozinha|fechand|fechou|demor/.test(m)) return 'cozinha';
  return 'outro';
}
export const prontoDe = (modo) =>(modo === 'entrega' ? 'saiu_entrega' : modo === 'mesa' ? 'servido' : 'pronto_retirada');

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
/** Hash usado quando o e-mail não existe, para o tempo de resposta não revelar contas. */
export const HASH_FALSO = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
export async function conferirSenha(senha, hash) {
  try {
    const [, iter, sal, esperado] = String(hash).split('$');
    if (!iter || !sal || !esperado) return false;
    const h = b64(await derivar(senha, unb64(sal), Number(iter)));
    return iguais(h, esperado);
  } catch { return false; }
}
/** Liga/desliga vindo do .env: só "1", "true", "sim", "yes" e "on" ligam. "0" e vazio desligam. */
export const ligado = (v) => ['1', 'true', 'sim', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
/** Comparação em tempo constante de strings do mesmo tamanho. */
export function iguais(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return dif === 0;
}
export function tokenAleatorio(n = 32) {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function sha256(s) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)))), (b) => b.toString(16).padStart(2, '0')).join('');
}
/** Compara segredos sem vazar o tamanho pelo tempo (hash dos dois lados). */
export async function segredoConfere(dado, esperado) {
  if (!dado || !esperado) return false;
  return iguais(await sha256(dado), await sha256(esperado));
}
export async function hmac(segredo, msg) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(segredo)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(String(msg)))), (b) => b.toString(16).padStart(2, '0')).join('');
}

/* --- CSV (com proteção contra fórmulas no Excel) --- */
export function csv(linhas, colunas) {
  const esc = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '﻿' + [colunas.join(';'), ...linhas.map((l) => colunas.map((c) => esc(l[c])).join(';'))].join('\r\n');
}

/** Preenche {chaves} de um template. */
export function template(txt, dados) {
  return String(txt || '').replace(/\{(\w+)\}/g, (_, k) => (dados[k] ?? ''));
}
export const texto = (v, max) => String(v ?? '').trim().slice(0, max);

/** Erro de validação/regra com status HTTP (400 por padrão; 409 conflito; 429 limite). */
export class ErroPedido extends Error {
  constructor(msg, campo, status = 400) { super(msg); this.campo = campo; this.status = status; }
}
