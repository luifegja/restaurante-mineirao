// Importa a exportação do painel (Mais → Backup, ou GET /api/admin/exportar) num banco vazio.
//   DATABASE_URL=postgres://... DONO_EMAIL=dona@x.com DONO_SENHA=segredo npm run importar -- mineirao-2026-11-10.json
// Sem DATABASE_URL, importa no SQLite local api/local.db (para testar). Lê o .env da raiz, se existir.
// Os usuários vêm sem senha: DONO_EMAIL/DONO_SENHA define a senha da dona; os demais redefinem na tela Equipe.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TABELAS, instalar } from './schema.js';
import { pg, sqlite } from './db.js';
import { hashSenha } from './util.js';

/** Importa `dados` (o JSON da exportação) em `db`. Recusa banco que já tem cardápio. */
export async function importar(db, dados, { donoEmail = '', donoSenha = '', log = () => {} } = {}) {
  // arquivo errado (ex.: o {"erro":"Faça login"} de uma exportação sem sessão) não pode "importar" nada em silêncio
  if (!Array.isArray(dados?.categorias) || !dados.categorias.length || !Array.isArray(dados?.produtos))
    throw new Error('o arquivo não parece uma exportação do painel (não tem cardápio)');
  await instalar(db);
  if (await db.get('SELECT id FROM categorias LIMIT 1')) throw new Error('o banco de destino não está vazio (já tem cardápio)');
  const senhaDono = donoSenha ? await hashSenha(donoSenha) : null;
  const contagem = {};
  for (const t of TABELAS) {
    let linhas = dados[t] || [];
    if (!linhas.length) continue;
    if (t === 'contador') { for (const l of linhas) await db.run('UPDATE contador SET n = ? WHERE chave = ?', [l.n, l.chave]); contagem[t] = linhas.length; continue; }
    if (t === 'usuarios') linhas = linhas.map((u) => ({ ...u, senha_hash: senhaDono && u.email === donoEmail.toLowerCase() ? senhaDono : 'sem-senha' }));
    if (t === 'fotos') linhas = linhas.map((f) => ({ ...f, bytes: Uint8Array.from(atob(f.bytes), (ch) => ch.charCodeAt(0)) }));
    const cols = Object.keys(linhas[0]).filter((c) => /^[a-z_]+$/.test(c));
    for (let i = 0; i < linhas.length; i += 200) {
      await db.batch(linhas.slice(i, i + 200).map((l) => [`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, cols.map((c) => l[c] ?? null)]));
    }
    contagem[t] = linhas.length;
    log(t, linhas.length);
  }
  return { contagem, donoComSenha: Boolean(senhaDono) };
}

// uso pela linha de comando
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const raiz = fileURLToPath(new URL('..', import.meta.url));
  if (existsSync(raiz + '.env')) process.loadEnvFile(raiz + '.env');
  const arquivo = process.argv[2];
  if (!arquivo) { console.error('uso: npm run importar -- exportacao.json'); process.exit(1); }
  const dados = JSON.parse(readFileSync(arquivo, 'utf8'));
  let db;
  if (process.env.DATABASE_URL) {
    const postgres = (await import('postgres')).default;
    db = pg(postgres(process.env.DATABASE_URL));
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    db = sqlite(new DatabaseSync(raiz + 'api/local.db'));
  }
  try {
    const r = await importar(db, dados, { donoEmail: process.env.DONO_EMAIL || '', donoSenha: process.env.DONO_SENHA || '', log: console.log });
    if (!r.donoComSenha) console.log('AVISO: defina DONO_EMAIL e DONO_SENHA para a dona conseguir entrar.');
    console.log('importado');
    process.exit(0);
  } catch (e) { console.error('ERRO:', e.message); process.exit(1); }
}
