// node --test api/app.test.js   (SQLite em memória pelo mesmo adaptador; sem rede)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { criarApp } from './app.js';
import { sqlite } from './db.js';
import { situacao, PADRAO, lerConfig } from './config.js';
import { MOTIVOS_CANCELAMENTO, csv, dinheiro, normalizarTel, tipoCancelamento } from './util.js';
import { instalar } from './schema.js';
import { readFileSync } from 'node:fs';
import { ipDe } from './limites.js';
import { cupomTexto } from './notificar.js';
import { distanciaKm, taxaPorDistancia, faixasTexto } from './entrega.js';

const ENV = { ADMIN_KEY: 'chave', API_TOKEN: 'tok' };
// TESTE_PG=1 roda tudo em Postgres embutido (PGlite) pelo adaptador pg(), o mesmo da VPS
const db = process.env.TESTE_PG ? await (await import('./pglite.js')).pgliteDb() : sqlite(new DatabaseSync(':memory:'));
const app = criarApp(() => db);
let cookie = '';
let ip = 1;
const teste = (nome, fn) => test(nome, () => { ip += 1; return fn(); });

const req = (path, init = {}) => app.request('http://x' + path, { ...init, headers: { 'content-type': 'application/json', cookie, 'cf-connecting-ip': '10.0.0.' + ip, ...(init.headers || {}) } }, ENV);
const json = async (path, init) => { const r = await req(path, init); return { status: r.status, body: await r.json(), r }; };
const post = (path, body, headers) => json(path, { method: 'POST', body: JSON.stringify(body), headers });
const patch = (path, body) => json(path, { method: 'PATCH', body: JSON.stringify(body) });
const put = (path, body) => json(path, { method: 'PUT', body: JSON.stringify(body) });
const abrirSempre = { 0: [['00:00', '23:59']], 1: [['00:00', '23:59']], 2: [['00:00', '23:59']], 3: [['00:00', '23:59']], 4: [['00:00', '23:59']], 5: [['00:00', '23:59']], 6: [['00:00', '23:59']] };

before(async () => {
  const r = await post('/api/setup', { email: 'dona@x.com', senha: 'segredo1', nome: 'Dona' }, { 'x-key': 'chave' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await db.run('INSERT INTO config (chave, valor) VALUES (?, ?)', ['horarios', JSON.stringify(abrirSempre)]);
  // setup de novo é idempotente (migrations) e não recria a dona
  const r2 = await post('/api/setup', { email: 'outro@x.com', senha: 'x' }, { 'x-key': 'chave' });
  assert.equal(r2.status, 200);
  assert.equal(await db.get('SELECT COUNT(*) AS n FROM usuarios').then((x) => x.n), 1);
});

teste('setup sem chave é negado; corpo que não é JSON é recusado', async () => {
  assert.equal((await post('/api/setup', {}, { 'x-key': 'errada' })).status, 403);
  const r = await req('/api/pedidos', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
});

teste('cardápio público: categorias, bairros, situação, cupom em destaque, sem integrações', async () => {
  const { status, body, r } = await json('/api/cardapio');
  assert.equal(status, 200);
  assert.match(r.headers.get('cache-control'), /s-maxage=30/);
  assert.ok(body.categorias.length >= 5);
  assert.ok(body.bairros.length > 0);
  assert.equal(body.loja.situacao.aberto, true);
  assert.equal(body.cupom_destaque.codigo, 'TREMBAO');
  assert.equal(body.whatsapp_automatico, false);
  assert.equal(body.integracoes, undefined);
  assert.equal(body.loja.pausa_motivo, undefined);
  const suco = body.categorias.flatMap((c) => c.produtos).find((p) => p.nome === 'Suco natural');
  assert.equal(suco.variacoes.length, 2);
  assert.equal(suco.grupos[0].opcoes.length, 3);
});

teste('utilitários: telefone, dinheiro pt-BR, csv sem fórmula', () => {
  assert.equal(normalizarTel('(13) 99177-1664'), '5513991771664');
  assert.equal(normalizarTel('+55 13 99177 1664'), '5513991771664');
  assert.equal(normalizarTel('1234'), null);
  assert.equal(dinheiro('12,50'), 12.5);
  assert.equal(dinheiro('R$ 1.234,56'), 1234.56);
  assert.equal(dinheiro('12.5'), 12.5);
  assert.equal(dinheiro('abc'), null);
  assert.match(csv([{ a: '=HYPERLINK("x")' }], ['a']), /'=HYPERLINK/);
});

teste('situação: pausa com prazo, horário que vira a meia-noite', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  cfg.loja.pausado = true;
  assert.equal(situacao(cfg).aberto, false);
  cfg.loja.pausa_ate = new Date(Date.now() - 1000).toISOString();
  cfg.horarios = abrirSempre;
  assert.equal(situacao(cfg).aberto, true, 'pausa vencida libera');
  cfg.loja.pausado = false;
  cfg.horarios = { 0: [['18:00', '02:00']], 1: [['18:00', '02:00']], 2: [['18:00', '02:00']], 3: [['18:00', '02:00']], 4: [['18:00', '02:00']], 5: [['18:00', '02:00']], 6: [['18:00', '02:00']] };
  const as20 = new Date(); as20.setUTCHours(23, 0, 0, 0); // 20h em SP
  assert.equal(situacao(cfg, as20).aberto, true);
  const as1 = new Date(); as1.setUTCHours(4, 0, 0, 0); // 1h em SP
  assert.equal(situacao(cfg, as1).aberto, true);
  const as12 = new Date(); as12.setUTCHours(15, 0, 0, 0); // 12h em SP
  assert.equal(situacao(cfg, as12).aberto, false);
});

async function produto(nome) {
  const { body } = await json('/api/cardapio');
  return body.categorias.flatMap((c) => c.produtos).find((p) => p.nome === nome);
}
let link1 = '';

teste('pedido: preço do servidor, taxa, cupom de 1º pedido, clube, idempotência, token de acompanhamento', async () => {
  const card = await json('/api/cardapio');
  const mm = await produto('Marmita M');
  const suco = await produto('Suco natural');
  const bairro = card.body.bairros.find((b) => b.taxa > 0);
  const base = { nome: 'Ana Teste', telefone: '13 99999-0001', modo: 'entrega', bairro_id: bairro.id, endereco: 'Rua A, 10', complemento: 'ap 2', pagamento: 'Dinheiro', troco_para: '100', origem: 'ig',
    itens: [{ produto_id: mm.id, qtd: 2 }, { produto_id: suco.id, variacao_id: suco.variacoes[1].id, opcoes: [suco.grupos[0].opcoes[0].id], qtd: 1 }], cupom: 'trembao', idem: 'abc-1' };
  const r = await post('/api/pedidos', base);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.codigo, 'MN-0001');
  assert.equal(r.body.total, 2 * 30 + 10 + bairro.taxa);
  assert.match(r.body.brinde, /Doce de leite/);
  assert.equal(r.body.whatsapp, 'indisponivel');
  assert.match(r.body.mensagem, /MN-0001/);
  assert.equal(r.body.carimbos, 1);
  assert.match(r.body.acompanhar, /^\/pedido\/\?c=MN-0001&k=[0-9a-f]{12}$/);
  link1 = r.body.acompanhar;

  // mesma chave de idempotência devolve o mesmo pedido sem criar outro
  const rep = await post('/api/pedidos', base);
  assert.equal(rep.body.codigo, 'MN-0001');
  assert.equal(rep.body.repetido, true);

  // segundo pedido do mesmo telefone não pode usar o cupom de primeiro pedido
  const r2 = await post('/api/pedidos', { ...base, idem: 'abc-2' });
  assert.equal(r2.status, 400);
  assert.equal(r2.body.campo, 'cupom');

  // suco sem sabor falha; troco com texto falha
  const r3 = await post('/api/pedidos', { ...base, cupom: '', idem: 'abc-3', itens: [{ produto_id: suco.id, variacao_id: suco.variacoes[0].id, qtd: 1 }] });
  assert.match(r3.body.erro, /Sabor/i);
  const r3b = await post('/api/pedidos', { ...base, cupom: '', idem: 'abc-3b', troco_para: 'cem reais' });
  assert.equal(r3b.body.campo, 'troco_para');

  const r4 = await post('/api/pedidos', { ...base, cupom: '', modo: 'retirada', troco_para: '', idem: 'abc-4' });
  assert.equal(r4.status, 200);
  assert.equal(r4.body.total, 70);
  assert.equal(r4.body.carimbos, 2);

  // acompanhamento só com o token certo; não expõe telefone de quem mudou
  const ac = await json(r4.body.acompanhar.replace('/pedido/?c=', '/api/pedidos/').replace('&k=', '?k='));
  assert.equal(ac.status, 200);
  assert.equal(ac.body.status, 'novo');
  assert.equal(ac.body.itens.length, 2);
  assert.equal(ac.body.usuario_id, undefined);
  assert.equal((await json('/api/pedidos/MN-0002?k=errado')).status, 404);
  assert.equal((await json('/api/pedidos/MN-0002')).status, 404);
});

teste('pedido: mesa só com QR assinado; categoria oculta não vende; rate limit por IP', async () => {
  const mm = await produto('Marmita M');
  const base = { nome: 'Bia', telefone: '13999990003', modo: 'mesa', mesa: '4', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }] };
  assert.equal((await post('/api/pedidos', base)).body.campo, 'mesa');
  cookie = (await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' })).r.headers.get('set-cookie').split(';')[0];
  const mesas = await json('/api/admin/mesas?n=5');
  const k = new URL(mesas.body.mesas[3].url).searchParams.get('k');
  cookie = '';
  const ok = await post('/api/pedidos', { ...base, k, telefone: '' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.whatsapp, 'indisponivel');

  // categoria oculta
  cookie = (await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' })).r.headers.get('set-cookie').split(';')[0];
  const cat = (await json('/api/admin/catalogo')).body.categorias.find((c) => c.nome === 'Bebidas');
  await put('/api/admin/categorias/' + cat.id, { nome: cat.nome, ativo: false });
  cookie = '';
  const agua = cat.produtos.find((p) => p.nome === 'Água mineral');
  const esc = await post('/api/pedidos', { nome: 'Cá', telefone: '13999990004', modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: agua.id, opcoes: [agua.grupos[0].opcoes[0].id], qtd: 1 }] });
  assert.equal(esc.status, 400);
  cookie = (await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' })).r.headers.get('set-cookie').split(';')[0];
  await put('/api/admin/categorias/' + cat.id, { nome: cat.nome, ativo: true });
  cookie = '';

  // rate limit: 16º pedido do mesmo IP em 10 min é barrado
  ip = 99;
  let ultimo;
  for (let i = 0; i < 16; i++) ultimo = await post('/api/pedidos', { nome: 'Spam', telefone: '1399999' + String(100 + i), modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }] });
  assert.equal(ultimo.status, 429);
  ip = 50;
});

teste('pedido: loja pausada por prazo e já expirada', async () => {
  const mm = await produto('Marmita M');
  const base = { nome: 'Bia', telefone: '13999990005', modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }] };
  await db.run('INSERT INTO config (chave, valor) VALUES (?, ?)', ['loja', JSON.stringify({ pausado: true, pausa_ate: new Date(Date.now() + 60000).toISOString() })]);
  assert.equal((await post('/api/pedidos', base)).body.campo, 'horario');
  await db.run('UPDATE config SET valor = ? WHERE chave = ?', [JSON.stringify({ pausado: true, pausa_ate: new Date(Date.now() - 60000).toISOString() }), 'loja']);
  assert.equal((await post('/api/pedidos', { ...base, idem: 'pz' })).status, 200);
  await db.run('DELETE FROM config WHERE chave = ?', ['loja']);
});

teste('login: senha errada, limite por e-mail, cookie', async () => {
  cookie = '';
  assert.equal((await json('/api/admin/pedidos')).status, 401);
  assert.equal((await post('/api/auth/login', { email: 'dona@x.com', senha: 'errada' })).status, 401);
  assert.equal((await post('/api/auth/login', { email: 'ninguem@x.com', senha: 'errada' })).status, 401);
  ip = 77;
  let r;
  for (let i = 0; i < 11; i++) r = await post('/api/auth/login', { email: 'alvo@x.com', senha: 'x' });
  assert.equal(r.status, 429);
  ip = 78;
  const ok = await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' });
  assert.equal(ok.status, 200);
  cookie = ok.r.headers.get('set-cookie').split(';')[0];
  assert.equal((await json('/api/auth/eu')).body.papel, 'dono');
});

teste('painel: aceitar vai para em preparo com previsão, transições, 409 em corrida, desfazer, cancelar devolve clube e cupom', async () => {
  const lista = await json('/api/admin/pedidos');
  const p = lista.body.pedidos.find((x) => x.codigo === 'MN-0001');
  assert.equal(p.itens.length, 2);
  assert.equal((await patch(`/api/admin/pedidos/${p.id}`, { status: 'entregue' })).status, 409, 'não pula etapas');
  const r = await patch(`/api/admin/pedidos/${p.id}`, { status: 'preparando', previsao_min: 35 });
  assert.equal(r.body.status, 'preparando');
  assert.equal(r.body.previsao_min, 35);
  assert.ok(r.body.aceito_em);
  // corrida: alguém mudou no banco; o PATCH com status antigo falha
  await db.run("UPDATE pedidos SET status = 'saiu_entrega' WHERE id = ?", [p.id]);
  const corrida = await patch(`/api/admin/pedidos/${p.id}`, { status: 'entregue' });
  assert.equal(corrida.status, 200, 'estado relido a cada PATCH');
  // desfazer o "entregue"
  const des = await post(`/api/admin/pedidos/${p.id}/desfazer`, {});
  assert.equal(des.body.status, 'saiu_entrega');
  // cancelar devolve carimbo e uso do cupom; desfazer o cancelamento reaplica
  const antes = await db.get('SELECT carimbos, pedidos FROM clientes WHERE telefone = ?', ['5513999990001']);
  const usosAntes = (await db.get("SELECT usos FROM cupons WHERE codigo = 'TREMBAO'")).usos;
  assert.equal((await post(`/api/admin/pedidos/${p.id}/cancelar`, { motivo: 'teste' })).status, 200);
  const depois = await db.get('SELECT carimbos, pedidos FROM clientes WHERE telefone = ?', ['5513999990001']);
  assert.equal(depois.carimbos, antes.carimbos - 1);
  assert.equal(depois.pedidos, antes.pedidos - 1);
  assert.equal((await db.get("SELECT usos FROM cupons WHERE codigo = 'TREMBAO'")).usos, usosAntes - 1);
  assert.equal((await post(`/api/admin/pedidos/${p.id}/cancelar`, { motivo: 'de novo' })).status, 409, 'cancelar duas vezes não desconta duas vezes');
  const volta = await post(`/api/admin/pedidos/${p.id}/desfazer`, {});
  assert.equal(volta.body.status, 'saiu_entrega');
  const final = await db.get('SELECT carimbos, pedidos FROM clientes WHERE telefone = ?', ['5513999990001']);
  assert.equal(final.carimbos, antes.carimbos);
  assert.equal(final.pedidos, antes.pedidos);
  // retirada: "saiu_entrega" vira "pronto_retirada"
  const p2 = lista.body.pedidos.find((x) => x.codigo === 'MN-0002');
  await patch(`/api/admin/pedidos/${p2.id}`, { status: 'preparando' });
  const r2 = await patch(`/api/admin/pedidos/${p2.id}`, { status: 'saiu_entrega' });
  assert.equal(r2.body.status, 'pronto_retirada');
  const det = await json(`/api/admin/pedidos/${p2.id}`);
  assert.ok(det.body.eventos.some((e) => e.tipo === 'status'));
  assert.match(det.body.acompanhar, /\/pedido\/\?c=MN-0002&k=/);
  const cupom = await json(`/api/admin/pedidos/${p2.id}/cupom?via=cozinha`);
  assert.match(cupom.body.texto, /2X MARMITA M/);
});

teste('clube: resgate no 11º pedido e reversão no cancelamento', async () => {
  const mm = await produto('Marmita M');
  await db.run('UPDATE clientes SET carimbos = 10 WHERE telefone = ?', ['5513999990001']);
  cookie = '';
  const r = await post('/api/pedidos', { nome: 'Ana Teste', telefone: '13999990001', modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }], idem: 'clube-1' });
  assert.match(r.body.brinde || JSON.stringify(r.body), /Clube Trem Bão/);
  assert.equal(r.body.carimbos, 0);
  const cli = await db.get('SELECT carimbos, resgates FROM clientes WHERE telefone = ?', ['5513999990001']);
  assert.equal(cli.resgates, 1);
  cookie = (await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' })).r.headers.get('set-cookie').split(';')[0];
  const ped = await db.get('SELECT id FROM pedidos WHERE codigo = ?', [r.body.codigo]);
  await post(`/api/admin/pedidos/${ped.id}/cancelar`, { motivo: 'teste' });
  const cli2 = await db.get('SELECT carimbos, resgates FROM clientes WHERE telefone = ?', ['5513999990001']);
  assert.equal(cli2.carimbos, 10, 'cancelar o resgate devolve os carimbos');
  assert.equal(cli2.resgates, 0);
});

teste('pedido manual do balcão e fechamento do dia', async () => {
  const mm = await produto('Marmita M');
  const r = await post('/api/admin/pedidos', { nome: 'Cliente do balcão', modo: 'retirada', pagamento: 'Dinheiro', troco_para: '50', origem: 'balcao', itens: [{ produto_id: mm.id, qtd: 1 }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = await db.get('SELECT * FROM pedidos WHERE id = ?', [r.body.id]);
  assert.equal(p.status, 'preparando');
  assert.equal(p.cliente_tel, '');
  assert.equal(p.origem, 'balcao');
  const f = await json('/api/admin/fechamento');
  assert.ok(f.body.pedidos >= 3);
  assert.ok(f.body.por_pagamento.find((x) => x.nome === 'Dinheiro'));
  assert.ok(f.body.dinheiro.troco >= 20);
});

teste('produtos: upsert mantém ids, esgotado não se perde ao editar, esgotado volta no dia seguinte, reajuste', async () => {
  const cat = (await json('/api/admin/catalogo')).body.categorias[0];
  const novo = await post('/api/admin/produtos', { categoria_id: cat.id, nome: 'Pão de queijo', preco: '8,50', variacoes: [{ nome: '6 un', preco: '8,50' }, { nome: '12 un', preco: 14 }],
    grupos: [{ nome: 'Recheio', minimo: 0, maximo: 1, opcoes: [{ nome: 'Requeijão', preco_extra: '2,00' }] }] });
  assert.equal(novo.status, 200, JSON.stringify(novo.body));
  let p = await produto('Pão de queijo');
  assert.equal(p.preco, 8.5);
  assert.equal(p.variacoes[0].preco, 8.5);
  const vid = p.variacoes[0].id, oid = p.grupos[0].opcoes[0].id;
  await patch(`/api/admin/produtos/${p.id}/esgotado`, { esgotado: true });
  await put(`/api/admin/produtos/${p.id}`, { categoria_id: cat.id, nome: 'Pão de queijo', preco: 9, variacoes: p.variacoes, grupos: p.grupos });
  p = await produto('Pão de queijo');
  assert.equal(p.esgotado, 1, 'editar não volta o esgotado');
  assert.equal(p.variacoes[0].id, vid, 'id da variação mantido');
  assert.equal(p.grupos[0].opcoes[0].id, oid, 'id da opção mantido');
  await db.run("UPDATE produtos SET esgotado_em = '2000-01-01' WHERE id = ?", [p.id]);
  p = await produto('Pão de queijo');
  assert.equal(p.esgotado, 0, 'esgotado de dias anteriores volta sozinho');
  const semPreco = await put(`/api/admin/produtos/${p.id}`, { categoria_id: cat.id, nome: 'Pão de queijo', preco: 9, variacoes: [{ nome: 'G', preco: '' }] });
  assert.equal(semPreco.status, 400);
  const re = await post('/api/admin/produtos/reajuste', { categoria_id: cat.id, percentual: 10 });
  assert.equal(re.status, 200);
  p = await produto('Pão de queijo');
  assert.equal(p.preco, 9.9);
  await json(`/api/admin/produtos/${p.id}`, { method: 'DELETE' });
  assert.equal(await produto('Pão de queijo'), undefined);
});

teste('config validada, cupons, bairros com ativo, clientes, relatório, equipe, último dono, exportação com fotos', async () => {
  const ruim = await put('/api/admin/config', { horarios: { 1: [['11:00']] } });
  assert.equal(ruim.status, 400);
  const cfg = await put('/api/admin/config', { loja: { tempo_entrega: 40 }, prato_do_dia: { 1: 'Frango com quiabo' } });
  assert.equal(cfg.body.loja.tempo_entrega, 40);

  assert.equal((await post('/api/admin/cupons', { codigo: 'mil', tipo: 'percentual', valor: 150 })).status, 400);
  const cupom = await post('/api/admin/cupons', { codigo: 'dez', tipo: 'percentual', valor: 10, minimo: 50 });
  assert.equal(cupom.status, 200);
  const val = await post('/api/cupom/validar', { codigo: 'DEZ', subtotal: 60 });
  assert.equal(val.body.desconto, 6);
  assert.equal((await post('/api/cupom/validar', { codigo: 'DEZ', subtotal: 40 })).status, 400);

  const bairros = await json('/api/admin/bairros');
  const id0 = bairros.body[0].id;
  await put('/api/admin/bairros', [...bairros.body.map((b, i) => (i === 0 ? { ...b, ativo: false } : b)), { nome: 'Novo Bairro', taxa: '7,90' }]);
  const b2 = await json('/api/admin/bairros');
  assert.equal(b2.body.length, bairros.body.length + 1);
  assert.equal(b2.body.find((b) => b.id === id0).ativo, 0);
  assert.equal(b2.body.find((b) => b.nome === 'Novo Bairro').taxa, 7.9);

  const clientes = await json('/api/admin/clientes?q=ana');
  assert.ok(clientes.body.some((c) => c.telefone === '5513999990001'));
  const ficha = await json('/api/admin/clientes/5513999990001');
  assert.ok(ficha.body.pedidos.length >= 2);
  const csvR = await req('/api/admin/clientes.csv');
  assert.match(await csvR.text(), /Ana Teste/);
  assert.equal(csvR.headers.get('cache-control'), 'no-store');

  assert.equal((await json('/api/admin/relatorios?de=2020-01-01&ate=2026-01-01')).status, 400, 'período longo demais');
  const rel = await json('/api/admin/relatorios');
  assert.equal(rel.status, 200);
  assert.ok(rel.body.totais.pedidos >= 2);
  assert.ok(rel.body.por_origem.find((o) => o.nome === 'Instagram'));

  const eq = await post('/api/admin/usuarios', { nome: 'Caixa', email: 'caixa@x.com', senha: '123456', papel: 'equipe' });
  assert.equal(eq.status, 200);
  const eu = (await json('/api/auth/eu')).body;
  assert.equal((await patch('/api/admin/usuarios/' + eu.id, { papel: 'equipe' })).status, 400, 'última dona não se rebaixa');

  await req('/api/admin/fotos', { method: 'POST', headers: { 'content-type': 'image/webp' }, body: new Uint8Array(200).fill(1) });
  const exp = await json('/api/admin/exportar');
  assert.equal(exp.body.usuarios[0].senha_hash, undefined);
  assert.equal(exp.body.fotos.length, 1);
  assert.equal(typeof exp.body.fotos[0].bytes, 'string');
  const foto = await req('/api/fotos/' + exp.body.fotos[0].id);
  assert.equal(foto.headers.get('content-type'), 'image/webp');
  assert.equal((await foto.arrayBuffer()).byteLength, 200);
});

teste('equipe não acessa o que é só do dono', async () => {
  const salvo = cookie;
  const ok = await post('/api/auth/login', { email: 'caixa@x.com', senha: '123456' });
  cookie = ok.r.headers.get('set-cookie').split(';')[0];
  assert.equal((await json('/api/admin/pedidos')).status, 200);
  assert.equal((await json('/api/admin/relatorios')).status, 403);
  assert.equal((await json('/api/admin/config')).status, 403);
  cookie = salvo;
});

teste('v1 exige token e muda status com previsão', async () => {
  cookie = '';
  assert.equal((await json('/api/v1/cardapio')).status, 401);
  const h = { authorization: 'Bearer tok' };
  const card = await json('/api/v1/cardapio', { headers: h });
  assert.equal(card.status, 200);
  const ped = await json('/api/v1/pedidos/MN-0002', { headers: h });
  assert.equal(ped.body.itens.length, 2);
  const st = await post('/api/v1/pedidos/MN-0002/status', { status: 'entregue', por: 'IA' }, h);
  assert.equal(st.status, 200);
  assert.equal((await json('/api/v1/pedidos/MN-0002', { headers: h })).body.status, 'entregue');
  const cli = await json('/api/v1/clientes/13999990001', { headers: h });
  assert.equal(cli.body.nome, 'Ana Teste');
  const txt = cupomTexto(PADRAO, { codigo: 'MN-0009', nome: 'X', cliente_tel: '', modo: 'retirada', criado_em: new Date().toISOString(), subtotal: 10, total: 10, taxa: 0, desconto: 0, pagamento: 'Pix' }, [{ qtd: 1, nome: 'Marmita', total: 10, opcoes: '[]' }], { colunas: 32 });
  assert.ok(txt.split('\n').every((l) => l.length <= 32));
});

teste('backup: o que o painel exporta volta inteiro num banco novo (fotos, pedidos, contador)', async () => {
  const { importar } = await import('./importar.js');
  cookie = (await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' })).r.headers.get('set-cookie').split(';')[0];
  const exp = (await json('/api/admin/exportar')).body;
  const destino = process.env.TESTE_PG ? await (await import('./pglite.js')).pgliteDb() : sqlite(new DatabaseSync(':memory:'));
  await assert.rejects(() => importar(destino, { erro: 'Faça login' }), /não parece uma exportação/);
  const r = await importar(destino, exp, { donoEmail: 'dona@x.com', donoSenha: 'nova-senha' });
  assert.equal(r.contagem.pedidos, exp.pedidos.length);
  assert.equal(r.contagem.fotos, exp.fotos.length);
  const app2 = criarApp(() => destino);
  const foto = await app2.request('http://x/api/fotos/' + exp.fotos[0].id, {}, ENV);
  assert.equal((await foto.arrayBuffer()).byteLength, 200, 'foto volta com os mesmos bytes');
  const ped = exp.pedidos[0];
  const ac = await app2.request(`http://x/api/pedidos/${ped.codigo}?k=${ped.token}`, {}, ENV);
  assert.equal(ac.status, 200, 'link de acompanhamento antigo continua valendo');
  const login = await app2.request('http://x/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'dona@x.com', senha: 'nova-senha' }) }, ENV);
  assert.equal(login.status, 200);
  const novo = await app2.request('http://x/api/admin/pedidos', { method: 'POST', headers: { 'content-type': 'application/json', cookie: login.headers.get('set-cookie').split(';')[0] },
    body: JSON.stringify({ nome: 'Pós-migração', modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: exp.produtos.find((p) => p.nome === 'Marmita M').id, qtd: 1 }] }) }, ENV);
  const numMax = Math.max(...exp.pedidos.map((p) => p.numero));
  assert.equal((await novo.json()).numero, numMax + 1, 'numeração continua de onde parou');
  await assert.rejects(() => importar(destino, exp), /não está vazio/);
});

teste('checklist de implantação (VPS): leitura aberta, gravação só com a ADMIN_KEY, fora da configuração da loja', async () => {
  assert.equal(await (await req('/api/tasks')).text(), 'null');
  assert.equal((await req('/api/tasks', { method: 'PUT', body: '{"a":1}' })).status, 403);
  assert.equal((await req('/api/tasks', { method: 'PUT', body: '{"a":1}', headers: { 'x-key': 'errada' } })).status, 403);
  assert.equal((await req('/api/tasks', { method: 'PUT', body: '{a', headers: { 'x-key': 'chave' } })).status, 400);
  const lista = { tarefas: [{ id: 1, feito: true }, { id: 2, feito: false }] };
  assert.equal((await req('/api/tasks', { method: 'PUT', body: JSON.stringify(lista), headers: { 'x-key': 'chave' } })).status, 200);
  assert.equal((await req('/api/tasks', { method: 'PUT', body: JSON.stringify(lista), headers: { 'x-key': 'chave' } })).status, 200, 'gravar de novo substitui');
  const r = await req('/api/tasks');
  assert.deepEqual(await r.json(), lista);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await lerConfig(db)).checklist, undefined);
  assert.equal((await json('/api/cardapio')).status, 200);
});

teste('rate limit: só confia no X-Forwarded-For com CONFIAR_PROXY ligado ("0" desliga)', () => {
  const ctx = (CONFIAR_PROXY) => ({ env: { CONFIAR_PROXY }, req: { header: (n) => ({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'x-real-ip': '10.0.0.1' })[n] } });
  assert.equal(ipDe(ctx('1')), '203.0.113.9');
  assert.equal(ipDe(ctx('0')), '10.0.0.1');
  assert.equal(ipDe(ctx(undefined)), '10.0.0.1');
});

teste('tela WhatsApp: conectar o número não liga o envio automático, e com a sessão aberta nunca pede QR', async () => {
  const { integracoes } = await import('./notificar.js');
  const EVO = { ...ENV, EVOLUTION_URL: 'http://evo:8080/', EVOLUTION_KEY: 'chave-da-instancia', EVOLUTION_INSTANCE: 'mineirao', WHATSAPP_AUTOMATICO: '0' };
  assert.equal(integracoes(EVO).evolution, false, 'WHATSAPP_AUTOMATICO=0 desliga o envio');
  assert.equal(integracoes({ ...EVO, WHATSAPP_AUTOMATICO: undefined }).evolution, true, 'sem a variável, como sempre foi');
  const login = await app.request('http://x/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'dona@x.com', senha: 'segredo1' }) }, ENV);
  const ck = login.headers.get('set-cookie').split(';')[0];
  const zap = (path, env, body) => app.request('http://x/api/admin/whatsapp' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json', cookie: ck }, body: JSON.stringify(body) } : { headers: { cookie: ck } }, env).then(async (r) => ({ status: r.status, body: await r.json() }));

  assert.deepEqual((await zap('', ENV)).body, { configurado: false, estado: 'close' });

  const original = globalThis.fetch;
  let estado = 'close'; const chamadas = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url); chamadas.push(u.replace('http://evo:8080', ''));
    assert.equal(init.headers.apikey, 'chave-da-instancia');
    const json = (o) => new Response(JSON.stringify(o), { status: 200 });
    if (u.includes('/instance/connectionState/mineirao')) return json({ instance: { instanceName: 'mineirao', state: estado } });
    if (u.includes('/instance/connect/mineirao')) { estado = 'connecting'; return json({ pairingCode: null, code: '2@abc', base64: 'iVBORw0KGgo=', count: 1 }); }
    if (u.includes('/instance/fetchInstances')) return json([{ name: 'mineirao', ownerJid: '5513981919888@s.whatsapp.net', profileName: 'Mineirão', token: 'NAO-PODE-SAIR' }]);
    return new Response('{}', { status: 404 });
  };
  try {
    const q = await zap('/conectar', EVO, { continuar: false });
    assert.equal(q.body.estado, 'connecting');
    assert.equal(q.body.qr, 'data:image/png;base64,iVBORw0KGgo=');
    assert.deepEqual(chamadas, ['/instance/connectionState/mineirao', '/instance/connect/mineirao'], 'estado real ANTES do QR');

    estado = 'close'; chamadas.length = 0; // reinício 515 logo depois da leitura: acompanhar não pede QR novo
    assert.equal((await zap('/conectar', EVO, { continuar: true })).body.qr, null);
    assert.ok(!chamadas.some((u) => u.includes('/instance/connect/')));

    estado = 'open'; chamadas.length = 0;
    const ab = await zap('/conectar', EVO, { continuar: false });
    assert.equal(ab.body.estado, 'open');
    assert.equal(ab.body.numero, '5513981919888');
    assert.equal(ab.body.perfil, 'Mineirão');
    assert.ok(!chamadas.some((u) => u.includes('/instance/connect/')), 'sessão aberta: NUNCA pede QR (derrubaria a sessão)');
    assert.ok(!JSON.stringify(ab.body).includes('NAO-PODE-SAIR'), 'token da instância não sai para o navegador');
    assert.equal((await zap('', EVO)).body.estado, 'open');

    globalThis.fetch = async () => new Response('erro com dados', { status: 500 });
    const e = await zap('', EVO);
    assert.equal(e.status, 502);
    assert.ok(!e.body.erro.includes('dados'));
  } finally { globalThis.fetch = original; }
});

/* ---------- entrega por distância (api/entrega.js; decisão de 16/11/2026: até 5 km R$ 10, acima R$ 15) ---------- */

teste('entrega: distância, faixas, raio máximo e o texto das faixas', () => {
  const E = { faixas: [{ ate_km: 5, taxa: 10 }], taxa_acima: 15, raio_max_km: 0 };
  assert.equal(taxaPorDistancia(E, 4.9).taxa, 10); assert.equal(taxaPorDistancia(E, 5).taxa, 10); assert.equal(taxaPorDistancia(E, 5.1).taxa, 15);
  assert.equal(taxaPorDistancia({ ...E, raio_max_km: 8 }, 9).fora, true);
  const km = distanciaKm({ lat: -23.9818, lng: -46.2322 }, { lat: -23.99, lng: -46.24 });
  assert.ok(km > 1 && km < 2.5, String(km));
  assert.equal(faixasTexto(E, (v) => 'R$ ' + v), 'até 5 km R$ 10 · acima de 5 km R$ 15');
  assert.equal(PADRAO.entrega.por_distancia, true); assert.deepEqual(PADRAO.entrega.faixas, [{ ate_km: 5, taxa: 10 }]); assert.equal(PADRAO.entrega.taxa_acima, 15);
});

teste('entrega pelo CEP: taxa pelo servidor, cache, outra cidade, pedido mínimo só na entrega, bairro a confirmar no aceite', async () => {
  process.env.NOMINATIM_ESPERA_MS = '0';
  cookie = (await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' })).r.headers.get('set-cookie').split(';')[0];
  const CEPS = {
    11441080: { logradouro: 'Rua Bolívia', bairro: 'Enseada', localidade: 'Guarujá', uf: 'SP', ponto: [-23.99, -46.24] },
    11440001: { logradouro: 'Rua Longe', bairro: 'Perequê', localidade: 'Guarujá', uf: 'SP', ponto: [-24.03, -46.28] },
    11010000: { logradouro: 'Rua XV', bairro: 'Centro', localidade: 'Santos', uf: 'SP', ponto: [-23.93, -46.33] },
  };
  const original = globalThis.fetch;
  let externas = 0;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const resp = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    const m = u.match(/viacep\.com\.br\/ws\/(\d{8})\/json/);
    if (m) { externas++; return resp(CEPS[m[1]] || { erro: true }); }
    if (u.includes('nominatim.openstreetmap.org')) {
      externas++;
      const c = Object.values(CEPS).find((x) => x.logradouro === new URL(u).searchParams.get('street'));
      return resp(c ? [{ lat: String(c.ponto[0]), lon: String(c.ponto[1]) }] : []);
    }
    return resp({}, 599);
  };
  const lojaAntes = await db.get("SELECT valor FROM config WHERE chave = 'loja'");
  const gravarLoja = async (extra) => {
    await db.run("DELETE FROM config WHERE chave = 'loja'");
    await db.run("INSERT INTO config (chave, valor) VALUES ('loja', ?)", [JSON.stringify({ ...(lojaAntes ? JSON.parse(lojaAntes.valor) : {}), ...extra })]);
  };
  try {
    let r = await json('/api/entrega/cep/11441-080');
    assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.equal(r.body.bairro, 'Enseada'); assert.equal(r.body.taxa, 10); assert.equal(r.body.nivel, 'rua');
    const antes = externas;
    r = await json('/api/entrega/cep/11441080');
    assert.equal(r.body.taxa, 10); assert.equal(externas, antes, 'a segunda consulta do mesmo CEP sai do cache');
    r = await json('/api/entrega/cep/11440001');
    assert.equal(r.body.taxa, 15); assert.ok(r.body.km > 5, String(r.body.km));
    r = await json('/api/entrega/cep/11010000');
    assert.equal(r.body.fora_da_area, true); assert.match(r.body.motivo_fora, /Guarujá/);
    r = await json('/api/entrega/cep/99999999');
    assert.equal(r.body.ok, false); assert.match(r.body.erro, /Não achei esse CEP/);
    const card = await json('/api/cardapio');
    assert.equal(card.body.entrega.por_distancia, true); assert.match(card.body.entrega.faixas, /até 5 km R\$ 10,00 · acima de 5 km R\$ 15,00/);

    // pedido pelo CEP: a taxa vem do servidor (a do navegador é ignorada)
    const mm = await produto('Marmita M');
    const base = { nome: 'Cep Teste', telefone: '13 99999-0101', modo: 'entrega', cep: '11440-001', endereco: 'Rua Longe, 50', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }] };
    r = await post('/api/pedidos', { ...base, taxa: 0 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let p = await db.get('SELECT * FROM pedidos WHERE codigo = ?', [r.body.codigo]);
    assert.equal(Number(p.taxa), 15); assert.equal(p.cep, '11440001'); assert.ok(Number(p.distancia_km) > 5); assert.equal(p.bairro, 'Perequê');
    assert.equal(Number(p.total), Number(p.subtotal) + 15);
    assert.equal((await db.get('SELECT cep FROM clientes WHERE telefone = ?', ['5513999990101'])).cep, '11440001', 'o CEP fica no cadastro');
    // CEP de outra cidade não entra
    r = await post('/api/pedidos', { ...base, cep: '11010-000', telefone: '13 99999-0102' });
    assert.equal(r.status, 400); assert.equal(r.body.campo, 'cep');

    // pedido mínimo vale na entrega, não na retirada
    await gravarLoja({ pedido_minimo: 100 });
    r = await post('/api/pedidos', { ...base, telefone: '13 99999-0104' });
    assert.equal(r.status, 400); assert.match(r.body.erro, /Pedido mínimo/);
    r = await post('/api/pedidos', { nome: 'Retira', telefone: '13 99999-0105', modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await gravarLoja({});

    // "meu bairro não está aqui": entra com a taxa a confirmar; a equipe define a taxa ao aceitar
    r = await post('/api/pedidos', { ...base, cep: '', bairro_id: 'outro', bairro_outro: 'Jardim Primavera', telefone: '13 99999-0103' });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.taxa_pendente, 1);
    p = await db.get('SELECT * FROM pedidos WHERE codigo = ?', [r.body.codigo]);
    assert.equal(Number(p.taxa_pendente), 1); assert.equal(Number(p.taxa), 0); assert.equal(Number(p.total), Number(p.subtotal)); assert.equal(p.bairro, 'Jardim Primavera');
    let a = await patch('/api/admin/pedidos/' + p.id, { status: 'preparando', previsao_min: 40 });
    assert.equal(a.status, 400); assert.equal(a.body.campo, 'taxa');
    a = await patch('/api/admin/pedidos/' + p.id, { status: 'preparando', previsao_min: 40, taxa: '12,00' });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    p = await db.get('SELECT * FROM pedidos WHERE id = ?', [p.id]);
    assert.equal(Number(p.taxa), 12); assert.equal(Number(p.total), Number(p.subtotal) + 12); assert.equal(Number(p.taxa_pendente), 0); assert.equal(p.status, 'preparando');

    // mapa recusando (429) na primeira: tenta de novo e acha; fora do ar: taxa do bairro da lista que casa com o do CEP
    CEPS[11454020] = { logradouro: 'Rua Limeira', bairro: 'Vila Áurea (Vicente de Carvalho)', localidade: 'Guarujá', uf: 'SP', ponto: [-23.9436, -46.2813] };
    CEPS[11454021] = { logradouro: 'Rua Sem Mapa', bairro: 'Vila Áurea (Vicente de Carvalho)', localidade: 'Guarujá', uf: 'SP', ponto: null };
    let recusas = 1;
    const fetchAntes = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('nominatim') && recusas-- > 0) return new Response('devagar', { status: 429 });
      if (u.includes('nominatim') && new URL(u).searchParams.get('street') === 'Rua Sem Mapa') return new Response('fora', { status: 503 });
      if (u.includes('nominatim') && (new URL(u).searchParams.get('q') || '').startsWith('Vila Áurea')) return new Response('fora', { status: 503 });
      return fetchAntes(url, init);
    };
    r = await json('/api/entrega/cep/11454020');
    assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.equal(r.body.nivel, 'rua'); assert.equal(r.body.taxa, 15);
    const vila = await db.get("SELECT taxa FROM bairros WHERE nome = 'Vila Áurea'");
    r = await json('/api/entrega/cep/11454021');
    assert.equal(r.body.ok, true, JSON.stringify(r.body)); assert.equal(r.body.nivel, 'lista'); assert.equal(r.body.km, null); assert.equal(r.body.taxa, Number(vila.taxa));
    globalThis.fetch = fetchAntes;

    // configuração: faixa inválida é recusada; faixas novas valem na hora
    assert.equal((await put('/api/admin/config', { entrega: { faixas: [{ ate_km: -1, taxa: 10 }] } })).status, 400);
    assert.equal((await put('/api/admin/config', { entrega: { faixas: [{ ate_km: 1, taxa: 7 }], taxa_acima: 20 } })).status, 200);
    r = await json('/api/entrega/cep/11441080');
    assert.equal(r.body.taxa, 20, 'o mesmo CEP (1,6 km) agora passa da faixa de 1 km');
    assert.equal((await put('/api/admin/config', { entrega: { faixas: [{ ate_km: 5, taxa: 10 }], taxa_acima: 15 } })).status, 200);
  } finally {
    globalThis.fetch = original;
    await db.run("DELETE FROM config WHERE chave = 'loja'");
    if (lojaAntes) await db.run("INSERT INTO config (chave, valor) VALUES ('loja', ?)", [lojaAntes.valor]);
  }
});

teste('alteração de pedido: equipe muda o endereço (taxa do servidor) e acrescenta item; aceito recebe "alterado"; faixa sai ao marcar feita', async () => {
  cookie = (await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' })).r.headers.get('set-cookie').split(';')[0];
  const card = await json('/api/cardapio');
  const pagos = card.body.bairros.filter((b) => b.taxa > 0);
  const b1 = pagos[0], b2 = pagos.find((b) => b.taxa !== b1.taxa);
  const mm = await produto('Marmita M');
  const suco = await produto('Suco natural');
  const r = await post('/api/pedidos', { nome: 'Bia Altera', telefone: '13 99999-0777', modo: 'entrega', bairro_id: b1.id, endereco: 'Rua Errada, 1', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }], idem: 'alt-1' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = (await db.get('SELECT id FROM pedidos WHERE codigo = ?', [r.body.codigo])).id;
  const salvo = cookie;
  cookie = (await post('/api/auth/login', { email: 'caixa@x.com', senha: '123456' })).r.headers.get('set-cookie').split(';')[0]; // a equipe faz tudo

  // manter a taxa (só corrigiu o número); bairro da lista refaz a taxa e o total; endereço curto é recusado
  let e = await put(`/api/admin/pedidos/${id}/endereco`, { endereco: 'Rua Certa, 100', complemento: 'casa 2', taxa_por: 'manter' });
  assert.equal(e.status, 200, JSON.stringify(e.body));
  assert.equal(e.body.endereco, 'Rua Certa, 100'); assert.equal(e.body.complemento, 'casa 2'); assert.equal(Number(e.body.taxa), b1.taxa);
  e = await put(`/api/admin/pedidos/${id}/endereco`, { endereco: 'Rua Certa, 100', taxa_por: 'bairro', bairro_id: b2.id });
  assert.equal(Number(e.body.taxa), b2.taxa); assert.equal(e.body.bairro, b2.nome); assert.equal(Number(e.body.total), Number(e.body.subtotal) + b2.taxa);
  assert.equal((await put(`/api/admin/pedidos/${id}/endereco`, { endereco: 'x' })).status, 400);
  assert.equal((await db.get("SELECT endereco FROM clientes WHERE telefone = '5513999990777'")).endereco, 'Rua Certa, 100', 'o próximo pedido já vem certo');

  // acrescentar: preço do servidor, item marcado para a cozinha, total somado
  const a = await post(`/api/admin/pedidos/${id}/itens`, { itens: [{ produto_id: suco.id, variacao_id: suco.variacoes[0].id, opcoes: [suco.grupos[0].opcoes[0].id], qtd: 2 }] });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  let det = await json(`/api/admin/pedidos/${id}`);
  const novo = det.body.itens.find((i) => i.adicionado_em);
  assert.equal(det.body.itens.length, 2); assert.equal(novo.qtd, 2);
  assert.equal(Number(det.body.total), Number(det.body.subtotal) + b2.taxa); assert.equal(Number(a.body.total), Number(det.body.total));
  assert.ok(det.body.eventos.some((x) => x.tipo === 'acrescentado'));
  assert.match((await json(`/api/admin/pedidos/${id}/cupom?via=cozinha`)).body.texto, /ACRESCENTADO/);
  assert.equal((await post(`/api/admin/pedidos/${id}/itens`, { itens: [{ produto_id: 'nao-existe', qtd: 1 }] })).status, 400);
  let avisos = await db.all("SELECT dados FROM eventos WHERE pedido_id = ? AND tipo = 'whatsapp'", [id]);
  assert.equal(avisos.length, 0, 'pedido "novo": a confirmação ao aceitar já leva o pedido alterado');

  // depois de aceito: o cliente recebe "alterado" com a mudança e o total novo
  assert.equal((await patch(`/api/admin/pedidos/${id}`, { status: 'preparando', previsao_min: 30 })).status, 200);
  assert.equal((await post(`/api/admin/pedidos/${id}/itens`, { itens: [{ produto_id: mm.id, qtd: 1 }] })).status, 200);
  await new Promise((ok) => setTimeout(ok, 50));
  avisos = (await db.all("SELECT dados FROM eventos WHERE pedido_id = ? AND tipo = 'whatsapp'", [id])).map((x) => JSON.parse(x.dados));
  const alterado = avisos.find((d) => d.tipo === 'alterado');
  assert.ok(alterado, JSON.stringify(avisos)); assert.match(alterado.texto, /alterado/); assert.match(alterado.texto, /Acrescentado: 1x Marmita M/);

  // saiu para entrega: item a mais vira pedido novo, mas o endereço ainda muda
  assert.equal((await patch(`/api/admin/pedidos/${id}`, { status: 'saiu_entrega' })).status, 200);
  const nao = await post(`/api/admin/pedidos/${id}/itens`, { itens: [{ produto_id: mm.id, qtd: 1 }] });
  assert.equal(nao.status, 409); assert.match(nao.body.erro, /pedido novo/);
  assert.equal((await put(`/api/admin/pedidos/${id}/endereco`, { endereco: 'Rua Certa, 101', taxa_por: 'manter' })).status, 200);

  // faixa "cliente pediu alteração": aparece no quadro, não no acompanhamento público, e sai ao marcar feita
  await db.run('UPDATE pedidos SET alteracao = ?, alteracao_em = ? WHERE id = ?', ['trocar o endereço', new Date().toISOString(), id]);
  assert.equal((await json('/api/admin/pedidos')).body.pedidos.find((x) => x.id === id).alteracao, 'trocar o endereço');
  const pub = await json(r.body.acompanhar.replace('/pedido/?c=', '/api/pedidos/').replace('&k=', '?k='));
  assert.equal(pub.status, 200); assert.equal(pub.body.alteracao, undefined);
  assert.equal((await post(`/api/admin/pedidos/${id}/alteracao/feita`, {})).status, 200);
  det = await json(`/api/admin/pedidos/${id}`);
  assert.equal(det.body.alteracao, null); assert.ok(det.body.eventos.some((x) => x.tipo === 'alteracao_feita'));
  cookie = salvo;
});

teste('foto de IA: o selo "imagem ilustrativa" vai ao cardápio, e só existe com foto', async () => {
  // segue com a sessão da dona do teste anterior (o login tem limite por e-mail)
  const mm = await produto('Marmita M');
  const base = { nome: mm.nome, preco: mm.preco, categoria_id: mm.categoria_id, ativo: true };
  assert.equal((await put('/api/admin/produtos/' + mm.id, { ...base, foto_url: '/api/fotos/x', foto_ilustrativa: true })).status, 200);
  let p = (await json('/api/cardapio')).body.categorias.flatMap((c) => c.produtos).find((x) => x.id === mm.id);
  assert.equal(p.foto_ilustrativa, 1);
  await put('/api/admin/produtos/' + mm.id, { ...base, foto_url: '', foto_ilustrativa: true });
  p = (await json('/api/cardapio')).body.categorias.flatMap((c) => c.produtos).find((x) => x.id === mm.id);
  assert.equal(p.foto_ilustrativa, 0, 'sem foto não há selo');
});

teste('quadro do dia: pedido de ontem cancelado ou concluído hoje aparece (não some de "Cancelados")', async () => {
  const ontem = new Date(Date.now() - 864e5).toISOString();
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora, finalizado_em) VALUES ('ontem1', 9941, 'MN-9941', 'cancelado', 'retirada', '', 'Luiz', 0, 30, 30, 'Pix', ?, '2000-01-01', 12, ?)", [ontem, new Date().toISOString()]);
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora, finalizado_em) VALUES ('ontem2', 9942, 'MN-9942', 'cancelado', 'retirada', '', 'Velho', 0, 30, 30, 'Pix', ?, '2000-01-01', 12, ?)", [ontem, '2000-01-01T15:00:00.000Z']);
  const codigos = (await json('/api/admin/pedidos')).body.pedidos.map((p) => p.codigo);
  assert.ok(codigos.includes('MN-9941'), 'cancelado hoje aparece');
  assert.ok(!codigos.includes('MN-9942'), 'fechado em outro dia não');
  await db.run("DELETE FROM pedidos WHERE id IN ('ontem1', 'ontem2')");
});

teste('dias de venda (Kit Feijoada só qua e sáb) e observação por item ("sem macarrão") no pedido, na mensagem e na comanda', async () => {
  const { diaHora, diasTexto } = await import('./util.js');
  const hoje = diaHora().semana, outros = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== hoje);
  await put('/api/admin/config', { horarios: abrirSempre });
  const mm = await produto('Marmita M');
  const base = { nome: mm.nome, preco: mm.preco, categoria_id: mm.categoria_id, ativo: true };
  const doCardapio = async () => (await json('/api/cardapio')).body.categorias.flatMap((c) => c.produtos).find((x) => x.id === mm.id);
  // fora do dia: o cardápio mostra os dias e o pedido do cliente é recusado
  assert.equal((await put('/api/admin/produtos/' + mm.id, { ...base, dias: outros })).status, 200);
  assert.deepEqual((await doCardapio()).dias, outros);
  const pedido = { nome: 'Lu Teste', telefone: '13999990077', modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1, obs: '  sem   macarrão ' }] };
  let r = await post('/api/pedidos', pedido);
  assert.equal(r.status, 400); assert.match(r.body.erro, /só sai às/); assert.equal(r.body.campo, 'itens');
  // editar sem mandar os dias não apaga os dias; os sete dias = todo dia (null)
  await put('/api/admin/produtos/' + mm.id, { ...base });
  assert.deepEqual((await doCardapio()).dias, outros);
  await put('/api/admin/produtos/' + mm.id, { ...base, dias: [0, 1, 2, 3, 4, 5, 6] });
  assert.equal((await doCardapio()).dias, null);
  // no dia: passa, e a observação do item vai para o banco, a mensagem e a comanda da cozinha
  await put('/api/admin/produtos/' + mm.id, { ...base, dias: [hoje] });
  r = await post('/api/pedidos', pedido);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const item = await db.get('SELECT i.* FROM pedido_itens i JOIN pedidos p ON p.id = i.pedido_id WHERE p.codigo = ?', [r.body.codigo]);
  assert.equal(item.obs, 'sem macarrão');
  assert.match(r.body.mensagem, /Marmita M \(obs\.: sem macarrão\)/);
  const p = await db.get('SELECT * FROM pedidos WHERE codigo = ?', [r.body.codigo]);
  const cfg = await lerConfig(db);
  assert.match(cupomTexto(cfg, p, [item], { cozinha: true }), /OBS: SEM MACARRÃO/);
  assert.equal(diasTexto([3, 6]), 'às quartas e sábados'); assert.equal(diasTexto(null), 'todos os dias');
  await put('/api/admin/produtos/' + mm.id, { ...base, dias: [] });
  assert.equal((await doCardapio()).dias, null, 'sem dia marcado = todo dia');
});

teste('cancelamento: motivo em categoria, quem e etapa; relatório agrupa; antigos classificados; painel com a mesma lista', async () => {
  const mm = await produto('Marmita M');
  const novo = async (nome) => (await post('/api/admin/pedidos', { nome, modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: mm.id, qtd: 1 }] })).body.id;
  // categoria escolhida + detalhe: o detalhe é o que o cliente lê
  const a = await novo('Cancel A');
  assert.equal((await post(`/api/admin/pedidos/${a}/cancelar`, { tipo: 'acabou_item', motivo: 'acabou a bisteca' })).status, 200);
  let p = await db.get('SELECT * FROM pedidos WHERE id = ?', [a]);
  assert.equal(p.cancelado_tipo, 'acabou_item'); assert.equal(p.cancelado_motivo, 'acabou a bisteca');
  assert.equal(p.cancelado_por, 'Dona'); assert.equal(p.cancelado_etapa, 'preparando');
  // só a categoria: o texto vira o nome dela; desfazer limpa tudo
  const b = await novo('Cancel B');
  await post(`/api/admin/pedidos/${b}/cancelar`, { tipo: 'sem_contato' });
  p = await db.get('SELECT * FROM pedidos WHERE id = ?', [b]);
  assert.equal(p.cancelado_motivo, 'Não conseguimos contato');
  await post(`/api/admin/pedidos/${b}/desfazer`, {});
  p = await db.get('SELECT * FROM pedidos WHERE id = ?', [b]);
  assert.equal(p.cancelado_tipo, null); assert.equal(p.cancelado_por, null); assert.equal(p.cancelado_motivo, null);
  // sem categoria (integração antiga): classifica pelo texto; nada = "sem motivo informado"
  await post(`/api/admin/pedidos/${b}/cancelar`, { motivo: 'cliente desistiu, demorou' });
  assert.equal((await db.get('SELECT cancelado_tipo FROM pedidos WHERE id = ?', [b])).cancelado_tipo, 'cliente_desistiu');
  const c = await novo('Cancel C');
  await post(`/api/admin/pedidos/${c}/cancelar`, { tipo: 'inventado' });
  assert.equal((await db.get('SELECT cancelado_tipo FROM pedidos WHERE id = ?', [c])).cancelado_tipo, 'nao_informado');
  // a página pública de acompanhamento não mostra quem cancelou
  p = await db.get('SELECT codigo, token FROM pedidos WHERE id = ?', [a]);
  const pub = await json(`/api/pedidos/${p.codigo}?k=${p.token}`);
  assert.equal(pub.body.cancelado_por, undefined);
  // cancelado de antes da migration: preenchido pelo evento no próximo boot
  await db.run("UPDATE pedidos SET cancelado_tipo = NULL, cancelado_por = NULL, cancelado_etapa = NULL, cancelado_motivo = 'Pedido de teste / engano' WHERE id = ?", [c]);
  await db.run("UPDATE eventos SET dados = ? WHERE pedido_id = ? AND tipo = 'cancelado'", [JSON.stringify({ de: 'novo', para: 'cancelado', por: 'Luiz', motivo: 'Pedido de teste / engano' }), c]);
  await instalar(db);
  p = await db.get('SELECT * FROM pedidos WHERE id = ?', [c]);
  assert.equal(p.cancelado_tipo, 'teste'); assert.equal(p.cancelado_por, 'Luiz'); assert.equal(p.cancelado_etapa, 'novo');
  // relatório e fechamento: por motivo, etapa e quem, com o valor
  const rel = (await json('/api/admin/relatorios')).body;
  const acabou = rel.cancel.por_motivo.find((x) => x.nome === 'Acabou um item');
  assert.ok(acabou && acabou.pedidos >= 1 && acabou.valor > 0);
  assert.ok(rel.cancel.por_etapa.find((x) => x.nome === 'Em preparo'));
  assert.ok(rel.cancel.por_quem.find((x) => x.nome === 'Luiz'));
  const codA = (await db.get('SELECT codigo FROM pedidos WHERE id = ?', [a])).codigo;
  const linha = rel.cancelamentos.find((x) => x.codigo === codA);
  assert.equal(linha.tipo_nome, 'Acabou um item'); assert.equal(linha.motivo, 'acabou a bisteca'); assert.equal(typeof linha.minutos, 'number');
  assert.ok(rel.cancel.valor > 0);
  const f = (await json('/api/admin/fechamento')).body;
  assert.ok(f.cancel.por_motivo.find((x) => x.nome === 'Acabou um item'));
  const txt = await (await req('/api/admin/relatorios.csv')).text();
  assert.match(txt.split('\r\n')[0], /cancelado_tipo;cancelado_motivo;cancelado_por;cancelado_etapa/);
  assert.match(txt, /Acabou um item;acabou a bisteca;Dona;Em preparo/);
  // classificador dos textos antigos
  assert.equal(tipoCancelamento(null, 'sem motivo informado'), 'nao_informado');
  assert.equal(tipoCancelamento(null, 'Fora da área de entrega'), 'fora_area');
  assert.equal(tipoCancelamento(null, 'pix não caiu'), 'pagamento');
  assert.equal(tipoCancelamento(null, 'qualquer coisa'), 'outro');
  // o painel tem a mesma lista de motivos da API
  const js = readFileSync(new URL('../public/admin/admin.js', import.meta.url), 'utf8');
  const doPainel = JSON.parse(js.match(/const MOTIVOS_CANCEL = (\{.*?\});/)[1].replace(/(\w+):/g, '"$1":').replace(/'/g, '"'));
  assert.deepEqual(doPainel, MOTIVOS_CANCELAMENTO);
});

teste('histórico: pedidos de outros dias por período e situação; o quadro do dia não traz os antigos', async () => {
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora, finalizado_em) VALUES ('hist1', 9951, 'MN-9951', 'entregue', 'retirada', '', 'Semana Passada', 0, 40, 40, 'Pix', '2026-10-05T15:00:00.000Z', '2026-10-05', 12, '2026-10-05T16:00:00.000Z')");
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora, finalizado_em, cancelado_tipo) VALUES ('hist2', 9952, 'MN-9952', 'cancelado', 'retirada', '', 'Cancelou Antes', 0, 30, 30, 'Pix', '2026-10-06T15:00:00.000Z', '2026-10-06', 12, '2026-10-06T15:10:00.000Z', 'teste')");
  const dia = (await json('/api/admin/pedidos')).body;
  assert.ok(!dia.pedidos.some((p) => p.codigo === 'MN-9951'), 'o quadro do dia não mostra pedido antigo fechado');
  const per = (await json('/api/admin/pedidos?de=2026-10-05&ate=2026-10-06')).body;
  assert.deepEqual(per.pedidos.map((p) => p.codigo).sort(), ['MN-9951', 'MN-9952']);
  assert.equal(per.limitado, false);
  assert.ok(per.pedidos[0].itens, 'vem com os itens');
  const canc = (await json('/api/admin/pedidos?de=2026-10-01&ate=2026-10-31&status=cancelado')).body;
  assert.deepEqual(canc.pedidos.map((p) => p.codigo), ['MN-9952']);
  const busca = (await json('/api/admin/pedidos?de=2026-10-01&ate=2026-10-31&q=semana')).body;
  assert.deepEqual(busca.pedidos.map((p) => p.codigo), ['MN-9951']);
});
