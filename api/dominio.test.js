// node --test api/dominio.test.js   (regras do domínio próprio: api/dominio.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { PAGES, dominioNode, rotaDoDominio, siteSemCardapio } from './dominio.js';

const D = 'restaurantemineirao.com.br';
const rota = (url, op = {}) => rotaDoDominio(new URL(url), op);
const node = { subdominios: true };

test('host fora do domínio serve tudo (pages.dev, sslip.io, localhost)', () => {
  assert.equal(rota(PAGES + '/admin/'), null);
  assert.equal(rota('https://mineirao.2-31-55-9.sslip.io/cardapio/', node), null);
  assert.equal(rota('http://localhost:8788/', node), null);
  assert.equal(rota('https://xrestaurantemineirao.com.br/', node), null);
});

test('domínio principal: só o site enquanto o cardápio não for liberado', () => {
  assert.deepEqual(rota(`https://${D}/`), { soSite: true });
  assert.deepEqual(rota(`https://${D}/assets/site.js`), { soSite: true });
  assert.deepEqual(rota(`https://${D}/cardapio/?origem=ig`), { redirecionar: `https://${D}/`, status: 302 });
  assert.deepEqual(rota(`https://${D}/admin/`, node), { redirecionar: `https://painel.${D}/admin/`, status: 302 });
  assert.deepEqual(rota(`https://${D}/admin/`), { redirecionar: `https://${D}/`, status: 302 });
  assert.match(rota(`https://${D}/robots.txt`).texto, /Sitemap: https:\/\/restaurantemineirao\.com\.br\/sitemap\.xml/);
  assert.equal(rota(`https://${D}/sitemap.xml`).tipo, 'application/xml; charset=utf-8');
  assert.deepEqual(rota(`https://${D}/cardapio/`, { ...node, liberado: true }), { livre: true });
});

test('www e subdomínio desconhecido: 301 para o domínio, mantendo caminho e query', () => {
  assert.deepEqual(rota(`https://www.${D}/?origem=gmn`, node), { redirecionar: `https://${D}/?origem=gmn`, status: 301 });
  assert.deepEqual(rota(`https://loja.${D}/x`, node), { redirecionar: `https://${D}/x`, status: 301 });
});

test('Cloudflare (sem subdomínios): painel. e cardapio. caem no domínio, como antes', () => {
  assert.deepEqual(rota(`https://painel.${D}/`), { redirecionar: `https://${D}/`, status: 301 });
  assert.deepEqual(rota(`https://cardapio.${D}/`, { liberado: true }), { redirecionar: `https://${D}/`, status: 301 });
});

test('painel.: a raiz abre o painel; API e arquivos passam', () => {
  assert.deepEqual(rota(`https://painel.${D}/`, node), { redirecionar: '/admin/', status: 302 });
  assert.deepEqual(rota(`https://painel.${D}/api/admin/pedidos`, node), { livre: true });
  assert.deepEqual(rota(`https://painel.${D}/cardapio/`, node), { livre: true });
});

test('cardapio.: vai para o site até liberar; depois a raiz abre o cardápio com a origem e a mesa', () => {
  assert.deepEqual(rota(`https://cardapio.${D}/?origem=qr&mesa=3`, node), { redirecionar: `https://${D}/`, status: 302 });
  // o acompanhamento do pedido (link do WhatsApp) já funciona antes de liberar; o cardápio não
  assert.deepEqual(rota(`https://cardapio.${D}/pedido/?c=MN-0001&k=x`, node), { livre: true });
  assert.deepEqual(rota(`https://cardapio.${D}/api/pedidos/MN-0001?k=x`, node), { livre: true });
  assert.deepEqual(rota(`https://cardapio.${D}/cardapio/`, node), { redirecionar: `https://${D}/`, status: 302 });
  assert.deepEqual(rota(`https://cardapio.${D}/api/cardapio`, node), { redirecionar: `https://${D}/`, status: 302 });
  const lib = { ...node, liberado: true };
  assert.deepEqual(rota(`https://cardapio.${D}/?origem=qr&mesa=3`, lib), { redirecionar: '/cardapio/?origem=qr&mesa=3', status: 302 });
  assert.deepEqual(rota(`https://cardapio.${D}/pedido/?c=MN-0001&k=x`, lib), { livre: true });
});

test('cardápio liberado: o público vê site, cardápio e pedido; as páginas internas só no painel.', () => {
  const lib = { ...node, liberado: true };
  for (const c of ['/', '/index.html', '/assets/site.js', '/cardapio/?origem=site', '/cardapio', '/pedido/?c=MN-0001&k=x', '/api/cardapio', '/api/pedidos', '/favicon.ico'])
    assert.deepEqual(rota(`https://${D}${c}`, lib), { livre: true }, c);
  for (const c of ['/apresentacao/', '/contrato/', '/checklist/', '/checklist/fotos/', '/social-media/', '/design-system/', '/qualquer-coisa'])
    assert.deepEqual(rota(`https://${D}${c}`, lib), { redirecionar: `https://${D}/`, status: 302 }, c);
  assert.deepEqual(rota(`https://${D}/admin/`, lib), { redirecionar: `https://painel.${D}/admin/`, status: 302 });
  // cardapio.: só o cardápio e o que ele usa
  for (const c of ['/cardapio/', '/pedido/?c=MN-0001&k=x', '/api/cupom/validar', '/api/clube/x', '/assets/ds.css'])
    assert.deepEqual(rota(`https://cardapio.${D}${c}`, lib), { livre: true }, c);
  for (const c of ['/apresentacao/', '/contrato/', '/checklist/', '/admin/', '/social-media/', '/index.html'])
    assert.deepEqual(rota(`https://cardapio.${D}${c}`, lib), { redirecionar: `https://${D}/`, status: 302 }, c);
  // painel.: é onde a equipe e a agência trabalham
  for (const c of ['/admin/', '/checklist/', '/social-media/', '/apresentacao/', '/cardapio/'])
    assert.deepEqual(rota(`https://painel.${D}${c}`, lib), { livre: true }, c);
});

test('siteSemCardapio no index.html de verdade: links do cardápio viram WhatsApp, pages.dev vira o domínio', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('href="cardapio/'), 'o site deveria ter links para o cardápio');
  const novo = siteSemCardapio(html, D);
  assert.ok(!novo.includes('href="cardapio/'));
  assert.ok(!novo.includes(PAGES));
  assert.ok(!novo.includes('"menu":'));
  assert.match(novo, /class="js-zap[^"]*"[^>]*href="https:\/\/wa\.me\/5513981919888" data-msg="Olá! Vim pelo site/);
  assert.match(novo, /localStorage\.setItem\('mn_origem','site'\)/);
});

test('Node: a página trocada sai inteira, sem o tamanho e o etag do arquivo original', async () => {
  // o servidor estático manda content-length e etag do arquivo; o HTML trocado é maior (bug de 10/11:
  // o Hono recopiava o content-length velho e o navegador cortava a página antes dos scripts do fim)
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const app = new Hono();
  app.use('*', dominioNode({ dominio: D }));
  app.get('*', (c) => c.body(html, 200, { 'content-type': 'text/html; charset=utf-8', 'content-length': String(Buffer.byteLength(html)), etag: '"arquivo"' }));
  const r = await app.request(`http://${D}/`);
  const corpo = await r.text();
  const tamanho = r.headers.get('content-length');
  assert.ok(tamanho === null || Number(tamanho) === Buffer.byteLength(corpo), `content-length ${tamanho} ≠ corpo ${Buffer.byteLength(corpo)}`);
  assert.equal(r.headers.get('etag'), null);
  assert.ok(Buffer.byteLength(corpo) > Buffer.byteLength(html), 'o HTML trocado é maior que o original');
  assert.match(corpo, /<script src="assets\/site\.js[^"]*" defer><\/script>[\s\S]*<\/html>\s*$/);
  assert.equal((await app.request(`http://${D}/cardapio/`)).status, 302);
  assert.equal((await app.request(`http://painel.${D}/`)).headers.get('location'), '/admin/');
  assert.equal((await app.request('http://mineirao.2-31-55-9.sslip.io/')).headers.get('etag'), '"arquivo"', 'fora do domínio nada muda');
});
