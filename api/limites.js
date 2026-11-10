// Rate limit portável (D1 e Postgres): contador atômico por chave e janela, na tabela limites.
import { ErroPedido, ligado } from './util.js';

/** Incrementa e devolve o contador da chave na janela atual. */
export async function contar(db, chave, janelaSeg) {
  const janela = Math.floor(Date.now() / 1000 / janelaSeg);
  const k = `${chave}:${janela}`;
  await db.run('INSERT INTO limites (chave, n, janela) VALUES (?, 1, ?) ON CONFLICT (chave) DO UPDATE SET n = limites.n + 1', [k, janela]);
  const r = await db.get('SELECT n FROM limites WHERE chave = ?', [k]);
  if (Math.random() < 0.02) await db.run('DELETE FROM limites WHERE janela < ?', [janela - 2]).catch(() => {});
  return r?.n || 1;
}

/** Lança 429 se a chave passar de `max` na janela. */
export async function limitar(db, chave, max, janelaSeg, msg = 'Muitas tentativas. Espere um pouco e tente de novo.') {
  const n = await contar(db, chave, janelaSeg);
  if (n > max) throw new ErroPedido(msg, 'limite', 429);
}

/** IP do cliente (Cloudflare ou proxy confiável no Node). */
export function ipDe(c) {
  const h = c.req.header('cf-connecting-ip') || (ligado(c.env?.CONFIAR_PROXY) ? (c.req.header('x-forwarded-for') || '').split(',')[0].trim() : '') || c.req.header('x-real-ip');
  return (h || 'local').slice(0, 45);
}
