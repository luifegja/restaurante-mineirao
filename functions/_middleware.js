// Domínio próprio (restaurantemineirao.com.br): por enquanto só o site institucional.
// O cardápio online e as páginas internas (proposta, contrato, checklist...) continuam
// apenas no restaurante-mineirao.pages.dev. Quando o cardápio for validado, é só tirar
// '/cardapio/' do bloqueio e apagar a troca de links em siteSemCardapio().
const DOMINIO = 'restaurantemineirao.com.br';
const PAGES = 'https://restaurante-mineirao.pages.dev';
const LIVRES = [/^\/$/, /^\/index\.html$/, /^\/assets\//, /^\/robots\.txt$/, /^\/sitemap\.xml$/, /^\/favicon\.ico$/];

const MSG = {
  nav_cardapio: ['Pedir <span>no WhatsApp</span>', 'Olá! Vim pelo site e queria fazer um pedido 😋'],
  hero_cardapio: ['Ver o cardápio do dia', 'Olá! Vim pelo site. Qual o cardápio de hoje? 😋'],
  oferta_churrasco: [null, 'Olá! Vim pelo site e queria pedir churrasco 🔥'],
  oferta_marmitex: ['Pedir marmitex', 'Olá! Vim pelo site e queria pedir marmitex 🍱'],
  final_cardapio: ['Pedir no WhatsApp', 'Olá! Vim pelo site e queria fazer um pedido 😋'],
  pratos_cardapio: ['Pedir no WhatsApp', 'Olá! Vim pelo site e queria saber o cardápio de hoje 😋'],
  rodape: ['WhatsApp', 'Olá! Vim pelo site 🙂'],
};

const TEXTOS = [
  ['Pede direto no Zap ou pelo cardápio e fala com quem cozinha.', 'Pede direto no Zap e fala com quem cozinha.'],
  ['Confirme no cardápio ou no WhatsApp.', 'Confirme no WhatsApp.'],
  ['Pelo cardápio próprio o pedido chega direto no nosso WhatsApp', 'Pedindo direto no nosso WhatsApp, sem app no meio,'],
  [',"menu":"' + PAGES + '/cardapio/"', ''],
  // sem o cardápio, quem chega digitando o endereço vira [SITE] e não [DIR]; ?origem= continua valendo
  ['<script src="assets/rastreio.js">', `<script>try{localStorage.getItem('mn_origem')||localStorage.setItem('mn_origem','site')}catch(e){}</script>\n<script src="assets/rastreio.js">`],
];

function siteSemCardapio(html) {
  html = html.replace(/<a ([^>]*?)href="cardapio\/[^"]*"([^>]*)>([\s\S]*?)<\/a>/g, (_, antes, depois, rotulo) => {
    let attrs = antes + depois;
    const ev = (attrs.match(/data-ev="([^"]+)"/) || [, 'rodape'])[1];
    const [novo, msg] = MSG[ev] || MSG.rodape;
    attrs = /class="/.test(attrs) ? attrs.replace(/class="/, 'class="js-zap ') : 'class="js-zap" ' + attrs;
    return `<a ${attrs.trim()} href="https://wa.me/5513981919888" data-msg="${msg}">${novo || rotulo}</a>`;
  });
  for (const [de, para] of TEXTOS) html = html.split(de).join(para);
  return html.split(PAGES).join('https://' + DOMINIO);
}

export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (!url.hostname.endsWith(DOMINIO)) return next();

  if (url.hostname !== DOMINIO) {
    url.hostname = DOMINIO;
    return Response.redirect(url.toString(), 301);
  }
  if (!LIVRES.some((r) => r.test(url.pathname))) return Response.redirect('https://' + DOMINIO + '/', 302);

  if (url.pathname === '/robots.txt')
    return new Response(`User-agent: *\nAllow: /\nSitemap: https://${DOMINIO}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (url.pathname === '/sitemap.xml')
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://${DOMINIO}/</loc><changefreq>monthly</changefreq><priority>1.0</priority></url>\n</urlset>\n`,
      { headers: { 'content-type': 'application/xml; charset=utf-8' } });

  const res = await next();
  if (!(res.headers.get('content-type') || '').includes('text/html')) return res;
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  headers.delete('etag');
  return new Response(siteSemCardapio(await res.text()), { status: res.status, headers });
}
