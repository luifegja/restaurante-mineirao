// Link do cardápio com o cliente já identificado (16/11/2026): a IA manda o cardápio com ?c=<token>, e o cardápio abre
// com WhatsApp, nome e endereço preenchidos, em qualquer aparelho. O token é o telefone + validade, assinado com o
// segredo do servidor (o mesmo do QR da mesa): sem a assinatura ninguém consulta o cadastro de outro número.
import { hmac, normalizarTel } from './util.js';

export const VALIDADE_S = 48 * 3600;
const assinar = async (segredo, tel, exp) => (await hmac(segredo, `cliente:${tel}:${exp}`)).slice(0, 20);

export async function tokenCliente(segredo, telefone, agoraMs = Date.now()) {
  const tel = normalizarTel(telefone);
  if (!tel || !segredo) return null;
  const exp = Math.floor(agoraMs / 1000) + VALIDADE_S;
  return `${tel}.${exp}.${await assinar(segredo, tel, exp)}`;
}

/** Devolve o telefone do token, ou null (formato errado, vencido ou assinatura que não confere). */
export async function lerTokenCliente(segredo, token, agoraMs = Date.now()) {
  const m = String(token || '').match(/^(\d{12,13})\.(\d{9,11})\.([0-9a-f]{20})$/);
  if (!m || !segredo || Number(m[2]) * 1000 < agoraMs) return null;
  const esperado = await assinar(segredo, m[1], m[2]);
  let dif = 0;
  for (let i = 0; i < esperado.length; i++) dif |= esperado.charCodeAt(i) ^ m[3].charCodeAt(i);
  return dif === 0 ? m[1] : null;
}
