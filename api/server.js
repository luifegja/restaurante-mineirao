// Entrada Node para o servidor do cliente (migração): o mesmo app, com Postgres.
//   DATABASE_URL=postgres://... ADMIN_KEY=... API_TOKEN=... EVOLUTION_URL=... CONFIAR_PROXY=1 node api/server.js
// Sem DATABASE_URL, usa um SQLite local (api/local.db) para testes.
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { criarApp } from './app.js';
import { instalar } from './schema.js';
import { pg, sqlite } from './db.js';

let adaptador;
if (process.env.DATABASE_URL) {
  const postgres = (await import('postgres')).default;
  adaptador = pg(postgres(process.env.DATABASE_URL));
} else {
  const { DatabaseSync } = await import('node:sqlite');
  adaptador = sqlite(new DatabaseSync(new URL('./local.db', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')));
}
await instalar(adaptador);

// app raiz: a API (basePath /api) e os arquivos estáticos de public/ (site, cardápio, painel)
const root = new Hono();
root.route('/', criarApp(() => adaptador));
root.use('/*', serveStatic({ root: './public' }));
root.use('/*', serveStatic({ root: './public', rewriteRequestPath: (p) => p.replace(/\/?$/, '/index.html') }));

const port = Number(process.env.PORT) || 8788;
// process.env faz o papel do env do Cloudflare (ADMIN_KEY, API_TOKEN, EVOLUTION_*, WEBHOOK_URL...)
serve({ fetch: (req) => root.fetch(req, process.env), port });
console.log('Mineirão API em http://localhost:' + port);
