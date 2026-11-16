// Telas da IA no painel, num navegador de verdade (Playwright), contra o ensaio de pé (MANTER=1 bash testes/n8n/roda.sh).
// Confere: nenhuma exceção ou erro de console, nada de rolagem lateral em 375 px, e o Testar IA respondendo pelo n8n.
// Roda dentro da imagem mcr.microsoft.com/playwright, na rede do ensaio:
//   docker run --rm --network mn-ia-ensaio -v <pasta com node_modules/playwright>:/pw -v $PWD/testes/n8n:/t:ro -v <saida>:/out \
//     -e NODE_PATH=/pw/node_modules mcr.microsoft.com/playwright:v1.64.1-noble node /t/telas.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://mineirao-web:8788';
const OUT = process.env.OUT || '/out';
const erros = [];
let n = 0;
const browser = await chromium.launch();

async function pagina(largura) {
  const ctx = await browser.newContext({ viewport: { width: largura, height: largura < 500 ? 780 : 900 }, deviceScaleFactor: 1, isMobile: largura < 500, hasTouch: largura < 500, locale: 'pt-BR' });
  const pg = await ctx.newPage();
  pg.on('pageerror', (e) => erros.push(`pageerror ${largura}: ${e.message}`));
  pg.on('console', (m) => { if (m.type() === 'error' && !/401|favicon|fonts\.g/.test(m.text())) erros.push(`console ${largura}: ${m.text()}`); });
  return pg;
}
async function entrar(pg, email, senha) {
  await pg.goto(BASE + '/admin/', { waitUntil: 'domcontentloaded' });
  await pg.fill('input[name=email]', email); await pg.fill('input[name=senha]', senha);
  await pg.click('#login button');
  await pg.waitForSelector('#nav a', { timeout: 15000 });
}
async function print(pg, nome, largura) {
  await pg.waitForTimeout(600);
  const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
  if (sw > largura + 1) erros.push(`rolagem lateral em ${nome} (${largura}px): ${sw}`);
  await pg.screenshot({ path: `${OUT}/${String(++n).padStart(2, '0')}-${nome}-${largura}.png`, fullPage: true });
}
const ir = async (pg, hash) => { await pg.evaluate((h) => { location.hash = h; }, hash); await pg.waitForTimeout(900); };

// ---------- dona, celular ----------
let pg = await pagina(375);
await entrar(pg, 'dona@ensaio.com', 'segredo-ensaio');
// começa sempre com a IA desligada (o ensaio termina desligado, mas uma rodada anterior das telas pode ter ligado)
await pg.evaluate(() => fetch('../api/admin/ia/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ligada: false }) }));
await ir(pg, '#/ia'); await pg.waitForSelector('.estado-ia.off');
await print(pg, 'ia-visao-geral-desligada', 375);
// liga em modo de teste pelo botão (dois toques)
await pg.click('[data-ligar="teste"]'); await pg.click('[data-ligar="teste"]');
await pg.waitForSelector('.estado-ia.teste', { timeout: 10000 });
await print(pg, 'ia-visao-geral-modo-teste', 375);
const navTemConversas = await pg.$('#nav a[data-r="conversas"]');
if (!navTemConversas) erros.push('com a IA ligada, "Conversas" deveria aparecer no menu de baixo');
await ir(pg, '#/ia/ajustes'); await pg.waitForSelector('#ia-f');
await pg.fill('textarea[name=regras]', 'Feijoada só na quarta e no sábado.');
await pg.click('#ia-f button.b.p'); await pg.waitForSelector('#ia-msg.bom', { timeout: 10000 });
await print(pg, 'ia-ajustes', 375);
await pg.click('#ia-ver'); await pg.waitForSelector('pre.prompt');
const prompt = await pg.textContent('pre.prompt');
if (!prompt.includes('Feijoada só na quarta e no sábado.')) erros.push('a prévia do prompt não mostrou a regra salva');
await print(pg, 'ia-previa-do-prompt', 375);
await pg.keyboard.press('Escape');
await pg.waitForTimeout(400);
await pg.click('#ia-versoes'); await pg.waitForSelector('#mod .lista');
await print(pg, 'ia-versoes', 375);
await pg.keyboard.press('Escape');
await ir(pg, '#/ia/testar'); await pg.waitForSelector('#t-f');
await pg.click('#t-nova'); await pg.click('#t-nova'); await pg.waitForTimeout(1200); // conversa de teste do zero
await pg.fill('#t-f input', 'oi, tem feijoada hoje?'); await pg.click('#t-f button');
await pg.waitForFunction(() => document.querySelectorAll('#t-chat .bolha.ia').length >= 1, null, { timeout: 40000 }).catch(() => erros.push('Testar IA: a resposta não apareceu'));
await pg.waitForTimeout(2500);
const resp = await pg.$$eval('#t-chat .bolha.ia', (b) => b.map((x) => x.textContent));
if (resp.some((t) => /R\$/.test(t))) erros.push('Testar IA mostrou preço: ' + resp.join(' | '));
await print(pg, 'ia-testar', 375);
await ir(pg, '#/ia/uso'); await pg.waitForSelector('#ia-corpo .kpis');
await print(pg, 'ia-uso', 375);
await ir(pg, '#/ia/eventos'); await pg.waitForSelector('#ia-corpo .lista');
await print(pg, 'ia-eventos', 375);
await ir(pg, '#/conversas'); await pg.waitForSelector('#convs .row, #convs .vazio', { timeout: 10000 });
await print(pg, 'conversas-fila', 375);
await ir(pg, '#/conversas/todas'); await pg.waitForTimeout(800);
await print(pg, 'conversas-todas', 375);
const primeira = await pg.$('#convs [data-c]');
if (primeira) { await primeira.click(); await pg.waitForSelector('#cv-chat'); await print(pg, 'conversa-aberta', 375); await pg.keyboard.press('Escape'); }
// a fila do polling: faixa "pede atendente" fora da tela de conversas
await ir(pg, '#/produtos'); await pg.waitForTimeout(9000);
if (!(await pg.$('#bn-humano'))) erros.push('faixa "pede atendente" não apareceu fora de Conversas');
await print(pg, 'faixa-pede-atendente', 375);

// ---------- dona, computador ----------
pg = await pagina(1280);
await entrar(pg, 'dona@ensaio.com', 'segredo-ensaio');
await ir(pg, '#/ia'); await pg.waitForSelector('.estado-ia'); await print(pg, 'ia-visao-geral', 1280);
await ir(pg, '#/conversas/todas'); await pg.waitForSelector('#convs [data-c]');
await (await pg.$('#convs .row.conv.humano, #convs [data-c]')).click(); await pg.waitForSelector('#cv-chat'); await print(pg, 'conversa-aberta', 1280);

// ---------- equipe: vê conversas, não vê a configuração ----------
pg = await pagina(375);
await entrar(pg, 'caixa@ensaio.com', 'segredo-caixa');
await ir(pg, '#/ia'); await pg.waitForTimeout(800);
if (!(await pg.evaluate(() => location.hash.startsWith('#/pedidos')))) erros.push('equipe conseguiu abrir a tela da IA');
await ir(pg, '#/conversas/todas'); await pg.waitForSelector('#convs [data-c]');
await print(pg, 'equipe-conversas', 375);
await (await pg.$('#convs .row.conv.ativa, #convs [data-c]')).click(); await pg.waitForSelector('#cv-chat');
const assumir = await pg.$('#cv-pausar');
if (assumir) { await assumir.click(); await pg.click('#mod [data-h="2"]'); await pg.waitForTimeout(1200); }
await print(pg, 'equipe-assumiu', 375);

await browser.close();
console.log(erros.length ? 'PROBLEMAS:\n- ' + erros.join('\n- ') : `telas ok (${n} prints em ${OUT})`);
process.exit(erros.length ? 1 : 0);
