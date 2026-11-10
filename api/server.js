// Entrada Node (VPS): o mesmo app do Cloudflare, com Postgres e os arquivos de public/.
//   cp .env.example .env   # e preencha
//   npm start              # = node api/server.js
// Sem DATABASE_URL, usa um SQLite local (api/local.db), bom para desenvolver e testar.
import { existsSync, readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { criarApp } from './app.js';
import { instalar } from './schema.js';
import { pg, sqlite } from './db.js';
import { integracoes } from './notificar.js';

const RAIZ = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
if (existsSync(RAIZ + '.env')) process.loadEnvFile(RAIZ + '.env');

let adaptador, banco;
if (process.env.DATABASE_URL) {
  const postgres = (await import('postgres')).default;
  adaptador = pg(postgres(process.env.DATABASE_URL, { max: Number(process.env.PG_POOL) || 10 }));
  banco = 'postgres';
} else {
  const { DatabaseSync } = await import('node:sqlite');
  adaptador = sqlite(new DatabaseSync(RAIZ + 'api/local.db'));
  banco = 'sqlite (api/local.db)';
}
await instalar(adaptador);

const root = new Hono();

// Os mesmos cabeçalhos do Cloudflare Pages: lê public/_headers (fonte única) e aplica por caminho.
const regras = lerHeaders(RAIZ + 'public/_headers');
root.use('*', async (c, next) => {
  await next();
  const caminho = new URL(c.req.url).pathname;
  for (const r of regras) {
    if (!r.re.test(caminho)) continue;
    for (const nome of r.tira) c.res.headers.delete(nome);
    for (const [nome, valor] of r.poe) if (!(nome === 'cache-control' && caminho.startsWith('/api/'))) c.res.headers.set(nome, valor);
  }
});

// API (basePath /api) e arquivos estáticos (site, cardápio, painel, acompanhamento)
root.route('/', criarApp(() => adaptador));
root.use('/*', serveStatic({ root: RAIZ + 'public' }));
root.use('/*', serveStatic({ root: RAIZ + 'public', rewriteRequestPath: (p) => p.replace(/\/?$/, '/index.html') }));
root.notFound((c) => c.text('Página não encontrada', 404));

const port = Number(process.env.PORT) || 8788;
// process.env faz o papel do env do Cloudflare (ADMIN_KEY, API_TOKEN, EVOLUTION_*, WEBHOOK_URL...)
serve({ fetch: (req) => root.fetch(req, process.env), port, hostname: process.env.HOST || '0.0.0.0' });
const i = integracoes(process.env);
console.log(`Mineirão no ar em http://localhost:${port} · banco: ${banco} · WhatsApp automático: ${i.evolution ? 'sim' : 'não'} · webhook: ${i.webhook ? 'sim' : 'não'} · API v1: ${i.api_token ? 'sim' : 'não'}`);

/** Interpreta o formato _headers do Cloudflare Pages: bloco "caminho" + linhas "Nome: valor" ou "! Nome". */
function lerHeaders(arquivo) {
  if (!existsSync(arquivo)) return [];
  const out = [];
  let atual = null;
  for (const linha of readFileSync(arquivo, 'utf8').split(/\r?\n/)) {
    if (!linha.trim() || linha.trim().startsWith('#')) continue;
    if (!/^\s/.test(linha)) {
      const pad = '^' + linha.trim().replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$';
      atual = { re: new RegExp(pad), poe: [], tira: [] };
      out.push(atual);
    } else if (atual) {
      const t = linha.trim();
      if (t.startsWith('!')) atual.tira.push(t.slice(1).trim().toLowerCase());
      else { const i = t.indexOf(':'); if (i > 0) atual.poe.push([t.slice(0, i).trim().toLowerCase(), t.slice(i + 1).trim()]); }
    }
  }
  return out;
}
