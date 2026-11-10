// Roda a mesma bateria de api/app.test.js em Postgres embutido (PGlite), pelo adaptador pg() da VPS.
process.env.TESTE_PG = '1';
await import('./app.test.js');
