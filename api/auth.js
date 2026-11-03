// Sessões por cookie (token aleatório guardado na tabela sessoes) e papéis dono | equipe.
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { agora, conferirSenha, HASH_FALSO, segredoConfere, tokenAleatorio } from './util.js';
import { ipDe, limitar } from './limites.js';

const COOKIE = 'mn_sess';
const DIAS = 30;

const seguro = (c) => !/^https?:\/\/(localhost|127\.0\.0\.1)/.test(c.req.url);
const expiraEm = () => new Date(Date.now() + DIAS * 864e5).toISOString();

export async function usuarioDaSessao(c) {
  const token = getCookie(c, COOKIE);
  if (!token) return null;
  const db = c.get('db');
  const u = await db.get(
    'SELECT u.id, u.nome, u.email, u.papel, u.ativo, s.expira_em FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token = ?', [token]);
  if (!u || !u.ativo || u.expira_em < agora()) return null;
  // renova a sessão quando faltar menos de 7 dias
  if (Date.parse(u.expira_em) - Date.now() < 7 * 864e5) {
    await db.run('UPDATE sessoes SET expira_em = ? WHERE token = ?', [expiraEm(), token]);
    setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: DIAS * 86400, secure: seguro(c) });
  }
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
  const { email, senha } = await c.req.json().catch(() => ({})) || {};
  const mail = String(email || '').trim().toLowerCase().slice(0, 120);
  await limitar(db, 'login:ip:' + ipDe(c), 10, 900, 'Muitas tentativas. Espere 15 minutos.');
  if (mail) await limitar(db, 'login:email:' + mail, 10, 900, 'Muitas tentativas. Espere 15 minutos.');
  const u = mail && (await db.get('SELECT * FROM usuarios WHERE email = ?', [mail]));
  const ok = await conferirSenha(String(senha || ''), u ? u.senha_hash : HASH_FALSO);
  if (!u || !u.ativo || !ok) return c.json({ erro: 'E-mail ou senha incorretos' }, 401);
  const token = tokenAleatorio();
  await db.batch([
    ['DELETE FROM sessoes WHERE expira_em < ?', [agora()]],
    ['INSERT INTO sessoes (token, usuario_id, expira_em) VALUES (?, ?, ?)', [token, u.id, expiraEm()]],
  ]);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: DIAS * 86400, secure: seguro(c) });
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
  const dado = (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await segredoConfere(dado, c.env?.API_TOKEN))) return c.json({ erro: 'Token inválido' }, 401);
  await next();
};
