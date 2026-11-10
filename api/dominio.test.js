// node --test api/dominio.test.js   (regras do domínio próprio: api/dominio.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGES, rotaDoDominio, siteSemCardapio } from './dominio.js';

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
  assert.deepEqual(rota(`https://${D}/admin/`, node), { redirecionar: `https://${D}/`, status: 302 });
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
  const lib = { ...node, liberado: true };
  assert.deepEqual(rota(`https://cardapio.${D}/?origem=qr&mesa=3`, lib), { redirecionar: '/cardapio/?origem=qr&mesa=3', status: 302 });
  assert.deepEqual(rota(`https://cardapio.${D}/pedido/?c=MN-0001&k=x`, lib), { livre: true });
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
