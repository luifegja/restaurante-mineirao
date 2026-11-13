// Regras do domínio próprio (restaurantemineirao.com.br). Fonte única: usadas pelo middleware do
// Cloudflare (functions/_middleware.js) e pelo servidor Node do prod-2 (api/server.js).
//
// O público (domínio e cardapio.) só vê o site, o cardápio e o acompanhamento do pedido. As páginas internas
// (painel, apresentação, contrato, checklist, social-media, design-system) ficam no painel. (13/11/2026: com o
// cardápio liberado, o domínio servia tudo, como o pages.dev, e a proposta e o contrato abriam para qualquer um).
//
// Bloqueado (CARDAPIO_LIBERADO vazio ou 0): o domínio mostra só o site institucional, as outras páginas voltam
// para a home e os botões "ver cardápio" viram WhatsApp (siteSemCardapio). Liberado (CARDAPIO_LIBERADO=1, desde
// 13/11/2026): o domínio também abre /cardapio/ e /pedido/.
//
// Subdomínios (só no Node, opção `subdominios`):
//   painel.<domínio>    "/" abre o painel (/admin/); o resto funciona como no pages.dev (é onde a equipe e a
//                       agência trabalham: checklist, social-media, apresentação...)
//   cardapio.<domínio>  "/" abre o cardápio (/cardapio/, mantendo ?origem= e &mesa=); só cardápio e pedido.
//                       Bloqueado, manda para o site (menos /pedido/, o acompanhamento que vai no WhatsApp)
//   www e qualquer outro  301 para o domínio sem www
//
// Se mudar textos do public/index.html, conferir as listas MSG e TEXTOS abaixo.

export const DOMINIO = 'restaurantemineirao.com.br';
export const PAGES = 'https://restaurante-mineirao.pages.dev';
const LIVRES = [/^\/$/, /^\/index\.html$/, /^\/assets\//, /^\/robots\.txt$/, /^\/sitemap\.xml$/, /^\/favicon\.ico$/];
// o que o público vê além do site quando o cardápio está liberado: o cardápio, o acompanhamento e a API deles
const DO_CARDAPIO = [/^\/cardapio(\/|$)/, /^\/pedido(\/|$)/, /^\/api\//];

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
  ['Pelo cardápio próprio o pedido chega direto no nosso WhatsApp', 'Pedindo direto no nosso WhatsApp, sem app no meio'],
  [',"menu":"' + PAGES + '/cardapio/"', ''],
  // sem o cardápio, quem chega digitando o endereço vira [SITE] e não [DIR]; ?origem= continua valendo
  ['<script src="assets/rastreio.js">', `<script>try{localStorage.getItem('mn_origem')||localStorage.setItem('mn_origem','site')}catch(e){}</script>\n<script src="assets/rastreio.js">`],
];

/** HTML do site sem o cardápio: links "cardapio/" viram WhatsApp e o pages.dev vira o domínio próprio. */
export function siteSemCardapio(html, dominio = DOMINIO) {
  html = html.replace(/<a ([^>]*?)href="cardapio\/[^"]*"([^>]*)>([\s\S]*?)<\/a>/g, (_, antes, depois, rotulo) => {
    let attrs = antes + depois;
    const ev = (attrs.match(/data-ev="([^"]+)"/) || [, 'rodape'])[1];
    const [novo, msg] = MSG[ev] || MSG.rodape;
    attrs = /class="/.test(attrs) ? attrs.replace(/class="/, 'class="js-zap ') : 'class="js-zap" ' + attrs;
    return `<a ${attrs.trim()} href="https://wa.me/5513981919888" data-msg="${msg}">${novo || rotulo}</a>`;
  });
  for (const [de, para] of TEXTOS) html = html.split(de).join(para);
  return html.split(PAGES).join('https://' + dominio);
}

const robotsTxt = (d) => `User-agent: *\nAllow: /\nSitemap: https://${d}/sitemap.xml\n`;
const sitemapXml = (d) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://${d}/</loc><changefreq>monthly</changefreq><priority>1.0</priority></url>\n</urlset>\n`;

/**
 * Decide, pelo host e pelo caminho, o que fazer com uma requisição. Devolve:
 *   null                         host fora do domínio (pages.dev, sslip.io, localhost): serve tudo
 *   { livre: true }              serve normalmente
 *   { redirecionar, status }     redireciona (endereço absoluto ou relativo ao host)
 *   { texto, tipo }              resposta pronta (robots.txt e sitemap.xml do domínio)
 *   { soSite: true }             serve normalmente e passa o HTML por siteSemCardapio
 */
export function rotaDoDominio(url, { dominio = DOMINIO, liberado = false, subdominios = false } = {}) {
  const host = url.hostname;
  if (host !== dominio && !host.endsWith('.' + dominio)) return null;
  const raiz = 'https://' + dominio;
  const caminho = url.pathname;
  const doCardapio = DO_CARDAPIO.some((r) => r.test(caminho));

  if (host !== dominio) {
    const sub = host.slice(0, -dominio.length - 1);
    if (subdominios && sub === 'painel') return caminho === '/' ? { redirecionar: '/admin/' + url.search, status: 302 } : { livre: true };
    if (subdominios && sub === 'cardapio') {
      if (!liberado) {
        // o acompanhamento do pedido (link que vai no WhatsApp) funciona aqui mesmo antes de o cardápio ser liberado
        if (/^\/(pedido\/|api\/pedidos\/|assets\/)/.test(caminho)) return { livre: true };
        return { redirecionar: raiz + '/', status: 302 };
      }
      if (caminho === '/') return { redirecionar: '/cardapio/' + url.search, status: 302 };
      return doCardapio || /^\/assets\//.test(caminho) || caminho === '/favicon.ico' ? { livre: true } : { redirecionar: raiz + '/', status: 302 };
    }
    return { redirecionar: raiz + caminho + url.search, status: 301 };
  }

  if (caminho === '/robots.txt') return { texto: robotsTxt(dominio), tipo: 'text/plain; charset=utf-8' };
  if (caminho === '/sitemap.xml') return { texto: sitemapXml(dominio), tipo: 'application/xml; charset=utf-8' };
  if (liberado && doCardapio) return { livre: true };
  // quem digitar /admin no domínio cai no painel. (no Cloudflare, sem subdomínios, volta para a home)
  if (subdominios && /^\/admin(\/|$)/.test(caminho)) return { redirecionar: `https://painel.${dominio}/admin/`, status: 302 };
  if (!LIVRES.some((r) => r.test(caminho))) return { redirecionar: raiz + '/', status: 302 };
  return liberado ? { livre: true } : { soSite: true };
}

/** Middleware Hono do servidor Node (api/server.js): estas regras, com os subdomínios. */
export function dominioNode({ dominio = DOMINIO, liberado = false } = {}) {
  return async (c, next) => {
    const rota = rotaDoDominio(new URL(c.req.url), { dominio, liberado, subdominios: true });
    if (!rota || rota.livre) return next();
    if (rota.redirecionar) return c.redirect(rota.redirecionar, rota.status);
    if (rota.texto) return c.body(rota.texto, 200, { 'content-type': rota.tipo });
    await next();
    const tipo = c.res.headers.get('content-type') || '';
    if (!tipo.includes('text/html')) return;
    const { status } = c.res;
    const html = siteSemCardapio(await c.res.text(), dominio);
    c.res = new Response(html, { status, headers: { 'content-type': tipo } });
    // Ao trocar c.res, o Hono copia os cabeçalhos da resposta anterior, inclusive o tamanho e o etag do
    // arquivo original. O HTML trocado é maior: com o tamanho velho o navegador cortava a página no meio,
    // sem os scripts do fim (achado em 10/11, antes da virada do DNS). Por isso apagar DEPOIS de atribuir.
    c.res.headers.delete('content-length');
    c.res.headers.delete('etag');
  };
}
