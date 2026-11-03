// Entrada Node para o servidor do cliente (migração): o mesmo app, com Postgres.
//   DATABASE_URL=postgres://... ADMIN_KEY=... API_TOKEN=... EVOLUTION_URL=... node api/server.js
// Sem DATABASE_URL, usa um SQLite local (api/local.db) para testes.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { criarApp } from './app.js';
import { pg, sqlite } from './db.js';

let adaptador;
if (process.env.DATABASE_URL) {
  const postgres = (await import('postgres')).default;
  adaptador = pg(postgres(process.env.DATABASE_URL));
} else {
  const { DatabaseSync } = await import('node:sqlite');
  adaptador = sqlite(new DatabaseSync(new URL('./local.db', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')));
}

const app = criarApp(() => adaptador);
// Variáveis de ambiente fazem o papel do env do Cloudflare
app.use('*', async (c, next) => { c.env = process.env; await next(); });
app.use('/*', serveStatic({ root: './public' }));

const port = Number(process.env.PORT) || 8788;
serve({ fetch: app.fetch, port });
console.log('Mineirão API em http://localhost:' + port);
