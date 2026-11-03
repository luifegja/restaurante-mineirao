// Entrada da API no Cloudflare Pages: tudo em /api/* vai para o app Hono (api/app.js).
// functions/api/tasks.js (checklist) continua separado e tem prioridade por ser rota exata.
import { handle } from 'hono/cloudflare-pages';
import { app } from '../../api/app.js';

export const onRequest = handle(app);
