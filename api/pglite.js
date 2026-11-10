// Postgres embutido (PGlite, WASM) com a mesma interface do pacote "postgres" que o adaptador pg() usa.
// Só para testes: `npm run test:pg` roda a bateria inteira em Postgres de verdade, sem servidor.
import { PGlite } from '@electric-sql/pglite';
import { pg } from './db.js';

function tag(cliente) {
  const unsafe = async (sql, params = []) => {
    const r = await cliente.query(sql, params);
    const rows = r.rows || [];
    rows.count = r.affectedRows ?? rows.length;
    return rows;
  };
  return { unsafe, begin: (fn) => cliente.transaction((tx) => fn(tag(tx))) };
}

export async function pgliteDb() {
  const banco = new PGlite();
  await banco.waitReady;
  return pg(tag(banco));
}
