// Importa a exportação do painel (GET /api/admin/exportar) num Postgres vazio.
//   DATABASE_URL=postgres://... node api/importar.js mineirao-2026-11-03.json
// Sem DATABASE_URL, importa no SQLite local api/local.db (para testar).
import { readFileSync } from 'node:fs';
import { SCHEMA, TABELAS } from './schema.js';
import { pg, sqlite } from './db.js';

const arquivo = process.argv[2];
if (!arquivo) { console.error('uso: node api/importar.js exportacao.json'); process.exit(1); }
const dados = JSON.parse(readFileSync(arquivo, 'utf8'));

let db;
if (process.env.DATABASE_URL) {
  const postgres = (await import('postgres')).default;
  db = pg(postgres(process.env.DATABASE_URL));
} else {
  const { DatabaseSync } = await import('node:sqlite');
  db = sqlite(new DatabaseSync(new URL('./local.db', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')));
}
await db.exec(SCHEMA);

for (const t of TABELAS) {
  const linhas = dados[t] || [];
  if (!linhas.length) continue;
  if (t === 'usuarios') for (const u of linhas) u.senha_hash ||= 'pbkdf2$1$x$x'; // sem senha: redefinir na tela Equipe
  const cols = Object.keys(linhas[0]);
  const ops = linhas.map((l) => [`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => l[c] ?? null)]);
  await db.batch(ops);
  console.log(t, linhas.length);
}
console.log('importado');
process.exit(0);
