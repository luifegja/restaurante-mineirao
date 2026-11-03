// Sessões por cookie (token aleatório guardado na tabela sessoes) e papéis dono | equipe.
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { agora, conferirSenha, tokenAleatorio } from './util.js';

const COOKIE = 'mn_sess';
const DIAS = 30;

export async function usuarioDaSessao(c) {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const db = c.get('db');
  const u = await db.get(
    'SELECT u.id, u.nome, u.email, u.papel, u.ativo, s.expira_em FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token = ?', [token]);
  if (!u || !u.ativo || u.expira_em < agora()) return null;
  return u;
}

/** Middleware: exige login; com papel 'dono', exige dono. */
export const exigir = (papel) => async (c, next) => {
  const u = c.get('usuario') || (await usuarioDaSessao(c));
  if (!u) return c.json({ erro: 'Faça login' }, 401);
  if (papel === 'dono' && u.papel !== 'dono') return c.json({ erro: 'Só a dona pode fazer isso' }, 403);
  c.set('usuario', u);
  await next();
};

export async function login(c) {
  const db = c.get('db');
  const { email, senha } = await c.req.json().catch(() => ({}));
  const ip = c.req.header('cf-connecting-ip') || 'local';
  const kv = c.env?.KV;
  const chave = 'login:' + ip;
  if (kv) {
    const n = Number((await kv.get(chave)) || 0);
    if (n >= 10) return c.json({ erro: 'Muitas tentativas. Espere 15 minutos.' }, 429);
  }
  const u = email && (await db.get('SELECT * FROM usuarios WHERE email = ? AND ativo = 1', [String(email).trim().toLowerCase()]));
  if (!u || !(await conferirSenha(String(senha || ''), u.senha_hash))) {
    if (kv) await kv.put(chave, String(Number((await kv.get(chave)) || 0) + 1), { expirationTtl: 900 });
    return c.json({ erro: 'E-mail ou senha incorretos' }, 401);
  }
  const token = tokenAleatorio();
  const expira = new Date(Date.now() + DIAS * 864e5).toISOString();
  await db.batch([
    ['DELETE FROM sessoes WHERE expira_em < ?', [agora()]],
    ['INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (?, ?, ?)', [token, u.id, expira]],
  ]);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: DIAS * 86400, secure: new URL(c.req.url).protocol === 'https:' });
  return c.json({ id: u.id, nome: u.nome, email: u.email, papel: u.papel });
}

export async function logout(c) {
  const token = getCookie(c, COOKIE);
  if (token) await c.get('db').run('DELETE FROM sessoes WHERE token = ?', [token]);
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
}

/** Token fixo para integrações (IA, n8n): Authorization: Bearer <API_TOKEN>. */
export const exigirToken = async (c, next) => {
  const esperado = c.env?.API_TOKEN;
  const dado = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!esperado || !dado || dado !== esperado) return c.json({ erro: 'Token inválido' }, 401);
  await next();
};
