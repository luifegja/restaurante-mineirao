// Adaptador de banco: all/get/run/batch/exec com placeholders "?".
// Agora: d1() com o D1 do Cloudflare (SQLite). Na migração: pg() com o Postgres do servidor
// (converte ? -> $n e BLOB -> BYTEA). sqlite() em memória serve para os testes (node:sqlite).

export function d1(binding) {
  return {
    all: async (sql, p = []) => (await binding.prepare(sql).bind(...p).all()).results,
    get: async (sql, p = []) => (await binding.prepare(sql).bind(...p).first()) ?? null,
    run: async (sql, p = []) => (await binding.prepare(sql).bind(...p).run()).meta.changes ?? 0,
    batch: async (lista) => {
      if (lista.length) await binding.batch(lista.map(([sql, p = []]) => binding.prepare(sql).bind(...p)));
    },
    exec: async (sql) => { for (const s of dividir(sql)) await binding.prepare(s).run(); },
  };
}

export function sqlite(database) {
  const prep = (sql) => database.prepare(sql);
  return {
    all: async (sql, p = []) => prep(sql).all(...p),
    get: async (sql, p = []) => prep(sql).get(...p) ?? null,
    run: async (sql, p = []) => Number(prep(sql).run(...p).changes),
    batch: async (lista) => { for (const [sql, p = []] of lista) prep(sql).run(...p); },
    exec: async (sql) => database.exec(sql),
  };
}

export function pg(sqlTag) {
  // sqlTag = postgres(process.env.DATABASE_URL), do pacote "postgres"
  const q = (sql, p = []) => { let n = 0; return sqlTag.unsafe(sql.replace(/\?/g, () => '$' + (++n)), p); };
  return {
    all: async (sql, p) => Array.from(await q(sql, p)),
    get: async (sql, p) => (await q(sql, p))[0] ?? null,
    run: async (sql, p) => (await q(sql, p)).count ?? 0,
    batch: async (lista) => { await sqlTag.begin(async () => { for (const [sql, p] of lista) await q(sql, p); }); },
    exec: async (sql) => { for (const s of dividir(sql)) await sqlTag.unsafe(s.replace(/\bBLOB\b/g, 'BYTEA')); },
  };
}

function dividir(sql) {
  return sql.replace(/--[^\n]*/g, '').split(';').map((s) => s.trim()).filter(Boolean);
}
