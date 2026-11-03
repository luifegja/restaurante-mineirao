// Gera api/schema.pg.sql (para o psql do servidor): npm run schema
import { writeFileSync } from 'node:fs';
import { SCHEMA } from './schema.js';

writeFileSync(new URL('./schema.pg.sql', import.meta.url), SCHEMA.replace(/\bBLOB\b/g, 'BYTEA').trim() + '\n');
console.log('api/schema.pg.sql gerado');
