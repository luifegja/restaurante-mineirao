// Importa a exportação do painel (Mais → Backup, ou GET /api/admin/exportar) num banco vazio.
//   DATABASE_URL=postgres://... DONO_EMAIL=dona@x.com DONO_SENHA=segredo node api/importar.js mineirao-2026-11-03.json
// Sem DATABASE_URL, importa no SQLite local api/local.db (para testar).
// Os usuários vêm sem senha: DONO_EMAIL/DONO_SENHA define a senha da dona; os demais redefinem na tela Equipe.
import { readFileSync } from 'node:fs';
import { TABELAS, instalar } from './schema.js';
import { pg, sqlite } from './db.js';
import { hashSenha } from './util.js';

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
await instalar(db);
if (await db.get('SELECT id FROM categorias LIMIT 1')) { console.error('o banco de destino não está vazio'); process.exit(1); }

const senhaDono = process.env.DONO_SENHA ? await hashSenha(process.env.DONO_SENHA) : null;
for (const t of TABELAS) {
  let linhas = dados[t] || [];
  if (!linhas.length) continue;
  if (t === 'contador') { for (const l of linhas) await db.run('UPDATE contador SET n = ? WHERE chave = ?', [l.n, l.chave]); console.log(t, linhas.length); continue; }
  if (t === 'usuarios') linhas = linhas.map((u) => ({ ...u, senha_hash: senhaDono && u.email === (process.env.DONO_EMAIL || '').toLowerCase() ? senhaDono : 'sem-senha' }));
  if (t === 'fotos') linhas = linhas.map((f) => ({ ...f, bytes: Uint8Array.from(Buffer.from(f.bytes, 'base64')) }));
  const cols = Object.keys(linhas[0]);
  for (let i = 0; i < linhas.length; i += 200) {
    await db.batch(linhas.slice(i, i + 200).map((l) => [`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => l[c] ?? null)]));
  }
  console.log(t, linhas.length);
}
if (!senhaDono) console.log('AVISO: defina DONO_EMAIL e DONO_SENHA para a dona conseguir entrar.');
console.log('importado');
process.exit(0);
