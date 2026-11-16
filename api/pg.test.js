// Roda as mesmas baterias de api/app.test.js e api/ia.test.js em Postgres embutido (PGlite), pelo adaptador pg() da VPS.
process.env.TESTE_PG = '1';
await import('./app.test.js');
await import('./ia.test.js');
