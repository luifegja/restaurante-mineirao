// Domínio próprio (restaurantemineirao.com.br) no Cloudflare: por enquanto só o site institucional.
// O cardápio online e as páginas internas (proposta, contrato, checklist...) continuam
// apenas no restaurante-mineirao.pages.dev. As regras e os textos trocados ficam em api/dominio.js,
// os mesmos que o servidor Node do prod-2 usa.
import { rotaDoDominio, siteSemCardapio } from '../api/dominio.js';

export async function onRequest({ request, next }) {
  const rota = rotaDoDominio(new URL(request.url));
  if (!rota || rota.livre) return next();
  if (rota.redirecionar) return Response.redirect(new URL(rota.redirecionar, request.url).toString(), rota.status);
  if (rota.texto) return new Response(rota.texto, { headers: { 'content-type': rota.tipo } });

  const res = await next();
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(siteSemCardapio(await res.text()), { status: res.status, headers });
}
