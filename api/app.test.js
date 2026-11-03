// node --test api/   (SQLite em memória pelo mesmo adaptador; sem rede)
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { criarApp } from './app.js';
import { sqlite } from './db.js';
import { situacao, PADRAO } from './config.js';
import { normalizarTel } from './util.js';

const ENV = { ADMIN_KEY: 'chave', API_TOKEN: 'tok' };
const db = sqlite(new DatabaseSync(':memory:'));
const app = criarApp(() => db);
let cookie = '';

const req = (path, init = {}) => app.request('http://x' + path, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers || {}) } }, ENV);
const json = async (path, init) => { const r = await req(path, init); return { status: r.status, body: await r.json(), r }; };
const post = (path, body, headers) => json(path, { method: 'POST', body: JSON.stringify(body), headers });

before(async () => {
  const r = await post('/api/setup', { email: 'dona@x.com', senha: 'segredo1', nome: 'Dona' }, { 'x-key': 'chave' });
  assert.equal(r.status, 200);
  // abre a loja o dia inteiro para os testes não dependerem da hora
  await db.run('INSERT INTO config (chave, valor) VALUES (?, ?)', ['horarios', JSON.stringify({ 0: [['00:00', '23:59']], 1: [['00:00', '23:59']], 2: [['00:00', '23:59']], 3: [['00:00', '23:59']], 4: [['00:00', '23:59']], 5: [['00:00', '23:59']], 6: [['00:00', '23:59']] })]);
});

test('setup sem chave é negado', async () => {
  assert.equal((await post('/api/setup', {}, { 'x-key': 'errada' })).status, 403);
});

test('cardápio público vem com categorias, bairros e situação', async () => {
  const { status, body } = await json('/api/cardapio');
  assert.equal(status, 200);
  assert.ok(body.categorias.length >= 5);
  assert.ok(body.bairros.length > 0);
  assert.equal(body.loja.situacao.aberto, true);
  const suco = body.categorias.flatMap((c) => c.produtos).find((p) => p.nome === 'Suco natural');
  assert.equal(suco.variacoes.length, 2);
  assert.equal(suco.grupos[0].opcoes.length, 3);
});

test('telefone normaliza', () => {
  assert.equal(normalizarTel('(13) 99177-1664'), '5513991771664');
  assert.equal(normalizarTel('+55 13 99177 1664'), '5513991771664');
  assert.equal(normalizarTel('1234'), null);
});

test('situação respeita pausa e horário', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  cfg.loja.pausado = true;
  assert.equal(situacao(cfg).aberto, false);
  cfg.loja.pausado = false;
  cfg.horarios = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  assert.equal(situacao(cfg).aberto, false);
});

async function produto(nome) {
  const { body } = await json('/api/cardapio');
  return body.categorias.flatMap((c) => c.produtos).find((p) => p.nome === nome);
}

test('pedido: preço vem do servidor, taxa do bairro, cupom de primeiro pedido e clube', async () => {
  const card = await json('/api/cardapio');
  const mm = await produto('Marmita M');
  const suco = await produto('Suco natural');
  const bairro = card.body.bairros.find((b) => b.taxa > 0);
  const base = { nome: 'Ana Teste', telefone: '13 99999-0001', modo: 'entrega', bairro_id: bairro.id, endereco: 'Rua A, 10', pagamento: 'Dinheiro', troco_para: '100', origem: 'ig',
    itens: [{ produto_id: mm.id, qtd: 2 }, { produto_id: suco.id, variacao_id: suco.variacoes[1].id, opcoes: [suco.grupos[0].opcoes[0].id], qtd: 1 }], cupom: 'trembao' };
  const r = await post('/api/pedidos', base);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.codigo, 'MN-0001');
  assert.equal(r.body.total, 2 * 30 + 10 + bairro.taxa);
  assert.match(r.body.brinde, /Doce de leite/);
  assert.equal(r.body.whatsapp, 'indisponivel');
  assert.match(r.body.mensagem, /MN-0001/);
  assert.equal(r.body.carimbos, 1);

  // segundo pedido do mesmo telefone não pode usar o cupom de primeiro pedido
  const r2 = await post('/api/pedidos', base);
  assert.equal(r2.status, 400);
  assert.equal(r2.body.campo, 'cupom');

  // sem cupom passa; suco sem sabor falha
  const r3 = await post('/api/pedidos', { ...base, cupom: '', itens: [{ produto_id: suco.id, variacao_id: suco.variacoes[0].id, qtd: 1 }] });
  assert.equal(r3.status, 400);
  assert.match(r3.body.erro, /Sabor/i);

  const r4 = await post('/api/pedidos', { ...base, cupom: '', modo: 'retirada', troco_para: '' });
  assert.equal(r4.status, 200);
  assert.equal(r4.body.total, 70);
  assert.equal(r4.body.carimbos, 2);

  const acompanhar = await json(r4.body.acompanhar.replace('/pedido/?c=', '/api/pedidos/').replace('&t=', '?t='));
  assert.equal(acompanhar.status, 200);
  assert.equal(acompanhar.body.status, 'novo');
  assert.equal(acompanhar.body.itens.length, 2);
  assert.equal((await json('/api/pedidos/MN-0002?t=5513999990002')).status, 404);
});

test('pedido rejeita troco menor que o total, mesa sem número e loja pausada', async () => {
  const mm = await produto('Marmita M');
  const base = { nome: 'Bia', telefone: '13999990003', modo: 'retirada', pagamento: 'Dinheiro', troco_para: '10', itens: [{ produto_id: mm.id, qtd: 1 }] };
  assert.equal((await post('/api/pedidos', base)).body.campo, 'troco_para');
  assert.equal((await post('/api/pedidos', { ...base, troco_para: '', modo: 'mesa' })).body.campo, 'mesa');
  await db.run('INSERT INTO config (chave, valor) VALUES (?, ?)', ['loja', JSON.stringify({ pausado: true })]);
  assert.equal((await post('/api/pedidos', { ...base, troco_para: '' })).body.campo, 'horario');
  await db.run('DELETE FROM config WHERE chave = ?', ['loja']);
});

test('admin exige login; login grava cookie', async () => {
  assert.equal((await json('/api/admin/pedidos')).status, 401);
  const ruim = await post('/api/auth/login', { email: 'dona@x.com', senha: 'errada' });
  assert.equal(ruim.status, 401);
  const ok = await post('/api/auth/login', { email: 'dona@x.com', senha: 'segredo1' });
  assert.equal(ok.status, 200);
  cookie = ok.r.headers.get('set-cookie').split(';')[0];
  const eu = await json('/api/auth/eu');
  assert.equal(eu.body.papel, 'dono');
});

test('painel: lista do dia, avança status, cancela e devolve carimbo', async () => {
  const lista = await json('/api/admin/pedidos');
  assert.equal(lista.body.pedidos.length, 2);
  const p = lista.body.pedidos.find((x) => x.codigo === 'MN-0002');
  assert.equal(p.itens.length, 2);
  const r = await json(`/api/admin/pedidos/${p.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'confirmado' }) });
  assert.equal(r.body.status, 'confirmado');
  assert.ok(r.body.aceito_em);
  // retirada: "saiu_entrega" vira "pronto_retirada"
  const r2 = await json(`/api/admin/pedidos/${p.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'saiu_entrega' }) });
  assert.equal(r2.body.status, 'pronto_retirada');
  const antes = await db.get('SELECT carimbos, pedidos FROM clientes WHERE telefone = ?', ['5513999990001']);
  const c = await post(`/api/admin/pedidos/${p.id}/cancelar`, { motivo: 'teste' });
  assert.equal(c.status, 200);
  const depois = await db.get('SELECT carimbos, pedidos FROM clientes WHERE telefone = ?', ['5513999990001']);
  assert.equal(depois.carimbos, antes.carimbos - 1);
  assert.equal(depois.pedidos, antes.pedidos - 1);
  const det = await json(`/api/admin/pedidos/${p.id}`);
  assert.equal(det.body.status, 'cancelado');
  assert.ok(det.body.eventos.some((e) => e.tipo === 'cancelado'));
});

test('produtos: cria com variações e opcionais, esgota, apaga', async () => {
  const cat = (await json('/api/admin/catalogo')).body.categorias[0];
  const novo = await post('/api/admin/produtos', { categoria_id: cat.id, nome: 'Pão de queijo', preco: 8, variacoes: [{ nome: '6 un', preco: 8 }, { nome: '12 un', preco: 14 }],
    grupos: [{ nome: 'Recheio', minimo: 0, maximo: 1, opcoes: [{ nome: 'Requeijão', preco_extra: 2 }] }] });
  assert.equal(novo.status, 200, JSON.stringify(novo.body));
  let p = await produto('Pão de queijo');
  assert.equal(p.variacoes.length, 2);
  assert.equal(p.grupos[0].opcoes[0].preco_extra, 2);
  await json(`/api/admin/produtos/${p.id}/esgotado`, { method: 'PATCH', body: JSON.stringify({ esgotado: true }) });
  p = await produto('Pão de queijo');
  assert.equal(p.esgotado, 1);
  const pedido = await post('/api/pedidos', { nome: 'Cá', telefone: '13999990004', modo: 'retirada', pagamento: 'Pix', itens: [{ produto_id: p.id, variacao_id: p.variacoes[0].id, qtd: 1 }] });
  assert.match(pedido.body.erro, /esgotou/);
  await json(`/api/admin/produtos/${p.id}`, { method: 'DELETE' });
  assert.equal(await produto('Pão de queijo'), undefined);
  assert.equal(await db.get('SELECT COUNT(*) AS n FROM opcoes o JOIN grupos_opcoes g ON g.id = o.grupo_id WHERE g.produto_id = ?', [p.id]).then((x) => x.n), 0);
});

test('config, cupons, bairros, clientes, relatório, equipe, exportação', async () => {
  const cfg = await json('/api/admin/config', { method: 'PUT', body: JSON.stringify({ loja: { tempo_entrega: 40 }, prato_do_dia: { 1: 'Frango com quiabo' } }) });
  assert.equal(cfg.body.loja.tempo_entrega, 40);
  assert.equal(cfg.body.loja.nome, 'Mineirão Restaurante');

  const cupom = await post('/api/admin/cupons', { codigo: 'dez', tipo: 'percentual', valor: 10, minimo: 50 });
  assert.equal(cupom.status, 200);
  const val = await post('/api/cupom/validar', { codigo: 'DEZ', subtotal: 60 });
  assert.equal(val.body.desconto, 6);
  assert.equal((await post('/api/cupom/validar', { codigo: 'DEZ', subtotal: 40 })).status, 400);

  const bairros = await json('/api/admin/bairros');
  await json('/api/admin/bairros', { method: 'PUT', body: JSON.stringify([...bairros.body, { nome: 'Novo Bairro', taxa: 12 }]) });
  assert.equal((await json('/api/admin/bairros')).body.length, bairros.body.length + 1);

  const clientes = await json('/api/admin/clientes');
  assert.ok(clientes.body.some((c) => c.telefone === '5513999990001'));
  const ficha = await json('/api/admin/clientes/5513999990001');
  assert.equal(ficha.body.pedidos_lista, undefined);
  assert.ok(ficha.body.pedidos.length >= 2);
  const csvR = await req('/api/admin/clientes.csv');
  assert.match(await csvR.text(), /Ana Teste/);

  const rel = await json('/api/admin/relatorios');
  assert.equal(rel.status, 200);
  assert.equal(rel.body.totais.pedidos, 1);
  assert.equal(rel.body.totais.cancelados, 1);
  assert.ok(rel.body.por_origem.find((o) => o.nome === 'Instagram'));
  assert.ok(rel.body.produtos.find((p) => p.nome === 'Marmita M'));

  const eq = await post('/api/admin/usuarios', { nome: 'Caixa', email: 'caixa@x.com', senha: '123456', papel: 'equipe' });
  assert.equal(eq.status, 200);
  const exp = await json('/api/admin/exportar');
  assert.equal(exp.body.usuarios[0].senha_hash, undefined);
  assert.ok(exp.body.pedidos.length >= 2);
});

test('equipe não acessa o que é só do dono', async () => {
  const salvo = cookie;
  const ok = await post('/api/auth/login', { email: 'caixa@x.com', senha: '123456' });
  cookie = ok.r.headers.get('set-cookie').split(';')[0];
  assert.equal((await json('/api/admin/pedidos')).status, 200);
  assert.equal((await json('/api/admin/relatorios')).status, 403);
  assert.equal((await json('/api/admin/config')).status, 403);
  cookie = salvo;
});

test('v1 exige token e muda status', async () => {
  cookie = '';
  assert.equal((await json('/api/v1/cardapio')).status, 401);
  const h = { authorization: 'Bearer tok' };
  const card = await json('/api/v1/cardapio', { headers: h });
  assert.equal(card.status, 200);
  const ped = await json('/api/v1/pedidos/MN-0001', { headers: h });
  assert.equal(ped.body.itens.length, 2);
  const st = await post('/api/v1/pedidos/MN-0001/status', { status: 'confirmado', por: 'IA' }, h);
  assert.equal(st.status, 200);
  assert.equal((await json('/api/v1/pedidos/MN-0001', { headers: h })).body.status, 'confirmado');
  const cli = await json('/api/v1/clientes/13999990001', { headers: h });
  assert.equal(cli.body.nome, 'Ana Teste');
});
