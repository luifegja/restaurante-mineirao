// API do sistema de cardápio do Mineirão (Hono: roda no Cloudflare Pages e em Node).
// Pública: cardápio, cupom, pedido, acompanhamento. Admin: cookie + papéis. v1: token para a IA e o n8n.
import { Hono } from 'hono';
import { d1 } from './db.js';
import { SCHEMA, TABELAS } from './schema.js';
import { seed } from './seed.js';
import { PADRAO, lerConfig, gravarConfig, situacao, horariosTexto } from './config.js';
import { exigir, exigirToken, login, logout, usuarioDaSessao } from './auth.js';
import { ErroPedido, carregarCatalogo, criarPedido, itensDe, validarCupom } from './pedidos.js';
import { integracoes, mensagemCliente, montarMensagem, notificar } from './notificar.js';
import { relatorio } from './relatorios.js';
import { ABERTOS, STATUS, STATUS_NOME, agora, arred, csv, diaHora, hashSenha, normalizarTel, somarDias, telBonito, tokenAleatorio, uid } from './util.js';

export function criarApp(obterDb = (env) => d1(env.DB)) {
  const app = new Hono().basePath('/api');

  app.use('*', async (c, next) => {
    c.set('db', obterDb(c.env || {}));
    c.header('cache-control', 'no-store');
    await next();
  });
  app.onError((e, c) => {
    if (e instanceof ErroPedido) return c.json({ erro: e.message, campo: e.campo }, 400);
    console.error(e);
    return c.json({ erro: 'Deu ruim aqui do nosso lado. Tenta de novo.' }, 500);
  });
  app.notFound((c) => c.json({ erro: 'Rota não encontrada' }, 404));

  const db = (c) => c.get('db');
  const corpo = (c) => c.req.json().catch(() => ({}));
  const rodarDepois = (c, fn) => { const p = fn().catch((e) => console.error(e)); try { c.executionCtx.waitUntil(p); } catch {} return p; };
  const auditar = (c, acao, entidade, id, dados) => db(c).run('INSERT INTO auditoria (id, usuario_id, acao, entidade, entidade_id, dados, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [uid(), c.get('usuario')?.id || null, acao, entidade, id || null, dados ? JSON.stringify(dados).slice(0, 4000) : null, agora()]);

  /* ---------- instalação (schema + seed), protegida pela ADMIN_KEY do checklist ---------- */
  app.post('/setup', async (c) => {
    if (!c.env?.ADMIN_KEY || c.req.header('x-key') !== c.env.ADMIN_KEY) return c.json({ erro: 'forbidden' }, 403);
    await db(c).exec(SCHEMA);
    const n = await seed(db(c), await corpo(c));
    return c.json({ ok: true, inseridos: n });
  });

  /* ---------- público ---------- */
  async function cardapioPublico(c, tudo = false) {
    const cfg = await lerConfig(db(c));
    const cat = await carregarCatalogo(db(c), { incluirInativos: tudo });
    const bairros = await db(c).all('SELECT id, nome, taxa FROM bairros WHERE ativo = 1 ORDER BY ordem, nome');
    const { semana } = diaHora();
    return {
      loja: { ...cfg.loja, situacao: situacao(cfg), horarios: horariosTexto(cfg), prato_do_dia: cfg.prato_do_dia[semana] || '' },
      clube: cfg.clube, bairros,
      categorias: cat.categorias.map((ct) => ({ id: ct.id, nome: ct.nome, descricao: ct.descricao, ativo: ct.ativo,
        produtos: ct.produtos.map((p) => ({ ...p, variacoes: p.variacoes, grupos: p.grupos })) })),
      integracoes: integracoes(c.env),
    };
  }
  app.get('/cardapio', async (c) => c.json(await cardapioPublico(c)));

  app.post('/cupom/validar', async (c) => {
    const b = await corpo(c);
    const cfg = await lerConfig(db(c));
    const r = await validarCupom(db(c), cfg, { codigo: b.codigo, telefone: b.telefone, subtotal: Number(b.subtotal) || 0, origem: b.origem });
    return c.json(r || { erro: 'Informe o cupom.' }, r ? 200 : 400);
  });

  app.get('/clube/:tel', async (c) => {
    const tel = normalizarTel(c.req.param('tel'));
    const cfg = await lerConfig(db(c));
    const cli = tel && (await db(c).get('SELECT carimbos, pedidos, resgates FROM clientes WHERE telefone = ?', [tel]));
    return c.json({ meta: cfg.clube.meta, premio: cfg.clube.premio, carimbos: cli?.carimbos || 0, pedidos: cli?.pedidos || 0, resgates: cli?.resgates || 0 });
  });

  app.post('/pedidos', async (c) => {
    const b = await corpo(c);
    const cfg = await lerConfig(db(c));
    const { pedido, itens, carimbos } = await criarPedido(db(c), cfg, b);
    const texto = mensagemCliente(cfg, pedido, itens);
    const integ = integracoes(c.env);
    const envio = integ.evolution || integ.webhook ? rodarDepois(c, () => notificar(c.env, db(c), cfg, pedido, itens, 'confirmacao')) : null;
    let whatsapp = 'indisponivel';
    if (envio) whatsapp = (await envio) || 'erro';
    else await db(c).run("UPDATE pedidos SET whatsapp_status = 'indisponivel' WHERE id = ?", [pedido.id]);
    return c.json({ codigo: pedido.codigo, numero: pedido.numero, total: pedido.total, brinde: pedido.brinde,
      tempo: pedido.modo === 'entrega' ? cfg.loja.tempo_entrega : cfg.loja.tempo_retirada, whatsapp, mensagem: texto, carimbos, meta: cfg.clube.meta,
      acompanhar: `/pedido/?c=${pedido.codigo}&t=${pedido.cliente_tel}` });
  });

  app.get('/pedidos/:codigo', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE codigo = ?', [c.req.param('codigo').toUpperCase()]);
    const tel = normalizarTel(c.req.query('t'));
    if (!p || !tel || p.cliente_tel !== tel) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const eventos = await db(c).all("SELECT tipo, dados, criado_em FROM eventos WHERE pedido_id = ? AND tipo IN ('criado','status','cancelado') ORDER BY criado_em", [p.id]);
    const { id, usuario_id, obs_interna, impresso, ...publico } = p;
    return c.json({ ...publico, status_nome: STATUS_NOME[p.status], itens, eventos, loja: { nome: cfg.loja.nome, telefone: cfg.loja.telefone, tempo: p.modo === 'entrega' ? cfg.loja.tempo_entrega : cfg.loja.tempo_retirada } });
  });

  app.get('/fotos/:id', async (c) => {
    const f = await db(c).get('SELECT mime, bytes FROM fotos WHERE id = ?', [c.req.param('id')]);
    if (!f) return c.text('não encontrada', 404);
    return new Response(f.bytes, { headers: { 'content-type': f.mime, 'cache-control': 'public, max-age=31536000, immutable' } });
  });

  /* ---------- auth ---------- */
  app.post('/auth/login', login);
  app.post('/auth/logout', logout);
  app.get('/auth/eu', async (c) => { const u = await usuarioDaSessao(c); return u ? c.json({ id: u.id, nome: u.nome, email: u.email, papel: u.papel }) : c.json({ erro: 'Faça login' }, 401); });

  /* ---------- admin: pedidos (dono e equipe) ---------- */
  const adm = new Hono();
  adm.use('*', exigir());

  async function mudarStatus(c, p, novo, extra = {}) {
    if (!STATUS.includes(novo)) throw new ErroPedido('Status inválido.');
    if (p.status === 'cancelado' || p.status === 'entregue') throw new ErroPedido('Esse pedido já foi fechado.');
    if (novo === 'saiu_entrega' && p.modo !== 'entrega') novo = 'pronto_retirada';
    if (novo === 'pronto_retirada' && p.modo === 'entrega') novo = 'saiu_entrega';
    const t = agora();
    const sets = ['status = ?'], vals = [novo];
    if (novo === 'confirmado' && !p.aceito_em) { sets.push('aceito_em = ?'); vals.push(t); }
    if ((novo === 'saiu_entrega' || novo === 'pronto_retirada') && !p.pronto_em) { sets.push('pronto_em = ?'); vals.push(t); }
    if (novo === 'entregue' || novo === 'cancelado') { sets.push('finalizado_em = ?'); vals.push(t); }
    if (novo === 'cancelado') { sets.push('cancelado_motivo = ?'); vals.push(extra.motivo || null); }
    sets.push('usuario_id = ?'); vals.push(c.get('usuario').id);
    vals.push(p.id);
    await db(c).batch([
      [`UPDATE pedidos SET ${sets.join(', ')} WHERE id = ?`, vals],
      ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, novo === 'cancelado' ? 'cancelado' : 'status', JSON.stringify({ de: p.status, para: novo, por: c.get('usuario').nome, motivo: extra.motivo }), t]],
    ]);
    if (novo === 'cancelado') await db(c).batch([
      ['UPDATE clientes SET pedidos = pedidos - 1, total_gasto = total_gasto - ?, carimbos = CASE WHEN carimbos > 0 THEN carimbos - 1 ELSE 0 END WHERE telefone = ? AND pedidos > 0', [p.total, p.cliente_tel]],
    ]);
    if (['saiu_entrega', 'pronto_retirada', 'cancelado'].includes(novo)) {
      const cfg = await lerConfig(db(c));
      const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
      rodarDepois(c, () => notificar(c.env, db(c), cfg, { ...p, status: novo }, itens, novo, extra));
    }
    return { ...p, status: novo };
  }

  adm.get('/pedidos', async (c) => {
    const q = c.req.query();
    const hoje = diaHora().dia;
    const where = [], vals = [];
    if (q.status) { where.push('status = ?'); vals.push(q.status); }
    if (q.de) { where.push('dia >= ?'); vals.push(q.de); }
    if (q.ate) { where.push('dia <= ?'); vals.push(q.ate); }
    if (q.q) { const s = `%${q.q}%`; where.push('(nome LIKE ? OR cliente_tel LIKE ? OR codigo LIKE ?)'); vals.push(s, s, s.toUpperCase()); }
    if (!q.de && !q.ate && !q.q && !q.status) { where.push(`(dia = ? OR status IN (${ABERTOS.map(() => '?').join(',')}))`); vals.push(hoje, ...ABERTOS); }
    const lista = await db(c).all(`SELECT * FROM pedidos ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY criado_em DESC LIMIT 300`, vals);
    const itens = await itensDe(db(c), lista.map((p) => p.id));
    return c.json({ agora: agora(), hoje, pedidos: lista.map((p) => ({ ...p, itens: itens[p.id] || [] })) });
  });

  adm.get('/pedidos/:id', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ? OR codigo = ?', [c.req.param('id'), c.req.param('id').toUpperCase()]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const eventos = await db(c).all('SELECT * FROM eventos WHERE pedido_id = ? ORDER BY criado_em', [p.id]);
    const cliente = await db(c).get('SELECT * FROM clientes WHERE telefone = ?', [p.cliente_tel]);
    return c.json({ ...p, itens, eventos, cliente });
  });

  adm.patch('/pedidos/:id', async (c) => {
    const b = await corpo(c);
    let p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [c.req.param('id')]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    if (b.status && b.status !== p.status) p = await mudarStatus(c, p, b.status, b);
    const sets = [], vals = [];
    if (b.obs_interna !== undefined) { sets.push('obs_interna = ?'); vals.push(String(b.obs_interna).slice(0, 500) || null); }
    if (b.impresso !== undefined) { sets.push('impresso = ?'); vals.push(b.impresso ? 1 : 0); }
    if (b.taxa !== undefined && c.get('usuario').papel === 'dono') {
      const taxa = arred(b.taxa); sets.push('taxa = ?', 'total = ?'); vals.push(taxa, arred(p.subtotal - p.desconto + taxa));
    }
    if (sets.length) { vals.push(p.id); await db(c).run(`UPDATE pedidos SET ${sets.join(', ')} WHERE id = ?`, vals); }
    return c.json(await db(c).get('SELECT * FROM pedidos WHERE id = ?', [p.id]));
  });

  adm.post('/pedidos/:id/cancelar', async (c) => {
    const b = await corpo(c);
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [c.req.param('id')]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    await mudarStatus(c, p, 'cancelado', { motivo: String(b.motivo || '').slice(0, 200) });
    return c.json({ ok: true });
  });

  adm.post('/pedidos/:id/reenviar', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [c.req.param('id')]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const tipo = p.status === 'saiu_entrega' || p.status === 'pronto_retirada' ? p.status : 'confirmacao';
    const status = await notificar(c.env, db(c), cfg, p, itens, tipo);
    return c.json({ whatsapp: status, mensagem: montarMensagem(cfg, p, itens, tipo) });
  });

  adm.get('/pedidos/:id/mensagem', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [c.req.param('id')]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const tipo = ['saiu_entrega', 'pronto_retirada', 'cancelado'].includes(p.status) ? p.status : 'confirmacao';
    return c.json({ mensagem: montarMensagem(cfg, p, itens, tipo, { motivo: p.cancelado_motivo }) });
  });

  /* ---------- admin: catálogo (leitura e "esgotou" para todos; edição só dono) ---------- */
  adm.get('/catalogo', async (c) => {
    const cat = await carregarCatalogo(db(c), { incluirInativos: true });
    const cfg = await lerConfig(db(c));
    return c.json({ categorias: cat.categorias, prato_do_dia: cfg.prato_do_dia });
  });
  adm.patch('/produtos/:id/esgotado', async (c) => {
    const b = await corpo(c);
    await db(c).run('UPDATE produtos SET esgotado = ? WHERE id = ?', [b.esgotado ? 1 : 0, c.req.param('id')]);
    await auditar(c, b.esgotado ? 'esgotou' : 'voltou', 'produto', c.req.param('id'));
    return c.json({ ok: true });
  });
  adm.patch('/opcoes/:id/esgotado', async (c) => {
    const b = await corpo(c);
    await db(c).run('UPDATE opcoes SET esgotado = ? WHERE id = ?', [b.esgotado ? 1 : 0, c.req.param('id')]);
    return c.json({ ok: true });
  });
  adm.put('/pausa', async (c) => {
    const b = await corpo(c);
    await gravarConfig(db(c), { loja: { pausado: Boolean(b.pausado), pausa_motivo: String(b.motivo || '').slice(0, 120) } });
    await auditar(c, b.pausado ? 'pausou' : 'retomou', 'loja', null, { motivo: b.motivo });
    return c.json({ ok: true });
  });
  adm.get('/situacao', async (c) => {
    const cfg = await lerConfig(db(c));
    return c.json({ ...situacao(cfg), pausado: cfg.loja.pausado, pausa_motivo: cfg.loja.pausa_motivo, integracoes: integracoes(c.env) });
  });

  /* ---------- admin: só dono ---------- */
  const dono = new Hono();
  dono.use('*', exigir('dono'));

  dono.post('/categorias', async (c) => {
    const b = await corpo(c);
    const id = uid();
    const n = await db(c).get('SELECT COUNT(*) AS n FROM categorias');
    await db(c).run('INSERT INTO categorias (id, nome, descricao, ordem, ativo) VALUES (?, ?, ?, ?, ?)', [id, String(b.nome || 'Nova categoria').slice(0, 60), b.descricao || null, n.n, b.ativo === false ? 0 : 1]);
    await auditar(c, 'criou', 'categoria', id, b);
    return c.json({ id });
  });
  dono.put('/categorias/:id', async (c) => {
    const b = await corpo(c);
    await db(c).run('UPDATE categorias SET nome = ?, descricao = ?, ativo = ? WHERE id = ?', [String(b.nome || '').slice(0, 60), b.descricao || null, b.ativo === false ? 0 : 1, c.req.param('id')]);
    await auditar(c, 'editou', 'categoria', c.req.param('id'), b);
    return c.json({ ok: true });
  });
  dono.delete('/categorias/:id', async (c) => {
    const id = c.req.param('id');
    const n = await db(c).get('SELECT COUNT(*) AS n FROM produtos WHERE categoria_id = ?', [id]);
    if (n.n) return c.json({ erro: 'Tire os produtos da categoria antes de apagar.' }, 400);
    await db(c).run('DELETE FROM categorias WHERE id = ?', [id]);
    await auditar(c, 'apagou', 'categoria', id);
    return c.json({ ok: true });
  });

  async function gravarProduto(c, id, b) {
    const campos = [String(b.nome || '').trim().slice(0, 80), b.descricao ? String(b.descricao).slice(0, 300) : null, arred(b.preco), b.preco_promo ? arred(b.preco_promo) : null,
      b.foto_url || null, b.tag ? String(b.tag).slice(0, 24) : null, b.ativo === false ? 0 : 1, b.esgotado ? 1 : 0, b.destaque ? 1 : 0, b.categoria_id];
    if (!campos[0]) throw new ErroPedido('Nome do produto é obrigatório.', 'nome');
    if (!b.categoria_id) throw new ErroPedido('Escolha a categoria.', 'categoria_id');
    const ops = [];
    if (await db(c).get('SELECT id FROM produtos WHERE id = ?', [id])) {
      ops.push(['UPDATE produtos SET nome = ?, descricao = ?, preco = ?, preco_promo = ?, foto_url = ?, tag = ?, ativo = ?, esgotado = ?, destaque = ?, categoria_id = ? WHERE id = ?', [...campos, id]]);
    } else {
      const n = await db(c).get('SELECT COUNT(*) AS n FROM produtos WHERE categoria_id = ?', [b.categoria_id]);
      ops.push(['INSERT INTO produtos (nome, descricao, preco, preco_promo, foto_url, tag, ativo, esgotado, destaque, categoria_id, id, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [...campos, id, n.n]]);
    }
    ops.push(['DELETE FROM variacoes WHERE produto_id = ?', [id]]);
    (b.variacoes || []).filter((v) => v.nome).forEach((v, i) => ops.push(['INSERT INTO variacoes (id, produto_id, nome, preco, ordem) VALUES (?, ?, ?, ?, ?)', [v.id || uid(), id, String(v.nome).slice(0, 40), arred(v.preco), i]]));
    const grupos = await db(c).all('SELECT id FROM grupos_opcoes WHERE produto_id = ?', [id]);
    for (const g of grupos) ops.push(['DELETE FROM opcoes WHERE grupo_id = ?', [g.id]]);
    ops.push(['DELETE FROM grupos_opcoes WHERE produto_id = ?', [id]]);
    (b.grupos || []).filter((g) => g.nome).forEach((g, gi) => {
      const gid = g.id || uid();
      ops.push(['INSERT INTO grupos_opcoes (id, produto_id, nome, minimo, maximo, ordem) VALUES (?, ?, ?, ?, ?, ?)', [gid, id, String(g.nome).slice(0, 60), Math.max(0, Number(g.minimo) || 0), Math.max(1, Number(g.maximo) || 1), gi]]);
      (g.opcoes || []).filter((o) => o.nome).forEach((o, oi) => ops.push(['INSERT INTO opcoes (id, grupo_id, nome, preco_extra, esgotado, ordem) VALUES (?, ?, ?, ?, ?, ?)', [o.id || uid(), gid, String(o.nome).slice(0, 60), arred(o.preco_extra), o.esgotado ? 1 : 0, oi]]));
    });
    await db(c).batch(ops);
  }
  dono.post('/produtos', async (c) => { const id = uid(); const b = await corpo(c); await gravarProduto(c, id, b); await auditar(c, 'criou', 'produto', id, b); return c.json({ id }); });
  dono.put('/produtos/:id', async (c) => { const b = await corpo(c); await gravarProduto(c, c.req.param('id'), b); await auditar(c, 'editou', 'produto', c.req.param('id'), b); return c.json({ ok: true }); });
  dono.delete('/produtos/:id', async (c) => {
    const id = c.req.param('id');
    const grupos = await db(c).all('SELECT id FROM grupos_opcoes WHERE produto_id = ?', [id]);
    await db(c).batch([...grupos.map((g) => ['DELETE FROM opcoes WHERE grupo_id = ?', [g.id]]), ['DELETE FROM grupos_opcoes WHERE produto_id = ?', [id]],
      ['DELETE FROM variacoes WHERE produto_id = ?', [id]], ['DELETE FROM produtos WHERE id = ?', [id]]]);
    await auditar(c, 'apagou', 'produto', id);
    return c.json({ ok: true });
  });
  dono.put('/ordem', async (c) => {
    const b = await corpo(c);
    const ops = [];
    (b.categorias || []).forEach((id, i) => ops.push(['UPDATE categorias SET ordem = ? WHERE id = ?', [i, id]]));
    (b.produtos || []).forEach((id, i) => ops.push(['UPDATE produtos SET ordem = ? WHERE id = ?', [i, id]]));
    await db(c).batch(ops);
    return c.json({ ok: true });
  });
  dono.post('/fotos', async (c) => {
    const mime = c.req.header('content-type') || 'image/webp';
    if (!/^image\/(webp|jpeg|png)$/.test(mime)) return c.json({ erro: 'Envie webp, jpeg ou png.' }, 400);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > 600000) return c.json({ erro: 'Foto grande demais (máx. 600 KB).' }, 413);
    const id = uid();
    await db(c).run('INSERT INTO fotos (id, mime, bytes, criado_em) VALUES (?, ?, ?, ?)', [id, mime, bytes, agora()]);
    return c.json({ id, url: `/api/fotos/${id}` });
  });

  dono.get('/config', async (c) => c.json({ ...(await lerConfig(db(c))), padrao: PADRAO }));
  dono.put('/config', async (c) => {
    const b = await corpo(c);
    const cfg = await gravarConfig(db(c), b);
    await auditar(c, 'editou', 'config', null, Object.keys(b));
    return c.json(cfg);
  });

  dono.get('/bairros', async (c) => c.json(await db(c).all('SELECT * FROM bairros ORDER BY ordem, nome')));
  dono.put('/bairros', async (c) => {
    const lista = await corpo(c);
    if (!Array.isArray(lista)) return c.json({ erro: 'Envie a lista.' }, 400);
    const ops = [['DELETE FROM bairros', []]];
    lista.filter((b) => b.nome).forEach((b, i) => ops.push(['INSERT INTO bairros (id, nome, taxa, ativo, ordem) VALUES (?, ?, ?, ?, ?)', [b.id || uid(), String(b.nome).slice(0, 60), arred(b.taxa), b.ativo === false ? 0 : 1, i]]));
    await db(c).batch(ops);
    await auditar(c, 'editou', 'bairros', null, lista.length);
    return c.json({ ok: true });
  });

  dono.get('/cupons', async (c) => c.json(await db(c).all('SELECT * FROM cupons ORDER BY ativo DESC, codigo')));
  const cupomCampos = (b) => [String(b.codigo || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20), ['percentual', 'valor', 'brinde'].includes(b.tipo) ? b.tipo : 'brinde', arred(b.valor),
    b.brinde_texto || null, arred(b.minimo), b.so_primeiro_pedido ? 1 : 0, b.origem_restrita || null, b.validade || null, b.limite_usos ? Number(b.limite_usos) : null, b.ativo === false ? 0 : 1];
  dono.post('/cupons', async (c) => {
    const b = await corpo(c); const v = cupomCampos(b);
    if (!v[0]) return c.json({ erro: 'Código do cupom é obrigatório.' }, 400);
    if (await db(c).get('SELECT id FROM cupons WHERE codigo = ?', [v[0]])) return c.json({ erro: 'Já existe um cupom com esse código.' }, 400);
    const id = uid();
    await db(c).run('INSERT INTO cupons (codigo, tipo, valor, brinde_texto, minimo, so_primeiro_pedido, origem_restrita, validade, limite_usos, ativo, id, usos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)', [...v, id]);
    await auditar(c, 'criou', 'cupom', id, b);
    return c.json({ id });
  });
  dono.put('/cupons/:id', async (c) => {
    const b = await corpo(c); const v = cupomCampos(b);
    await db(c).run('UPDATE cupons SET codigo = ?, tipo = ?, valor = ?, brinde_texto = ?, minimo = ?, so_primeiro_pedido = ?, origem_restrita = ?, validade = ?, limite_usos = ?, ativo = ? WHERE id = ?', [...v, c.req.param('id')]);
    await auditar(c, 'editou', 'cupom', c.req.param('id'), b);
    return c.json({ ok: true });
  });
  dono.delete('/cupons/:id', async (c) => { await db(c).run('DELETE FROM cupons WHERE id = ?', [c.req.param('id')]); return c.json({ ok: true }); });

  dono.get('/clientes', async (c) => {
    const q = c.req.query('q');
    const s = q ? `%${q}%` : null;
    const lista = await db(c).all(`SELECT * FROM clientes ${s ? 'WHERE nome LIKE ? OR telefone LIKE ?' : ''} ORDER BY ultimo_pedido_em DESC LIMIT 500`, s ? [s, s] : []);
    return c.json(lista.map((x) => ({ ...x, telefone_bonito: telBonito(x.telefone) })));
  });
  dono.get('/clientes.csv', async (c) => {
    const lista = await db(c).all('SELECT * FROM clientes ORDER BY ultimo_pedido_em DESC');
    const txt = csv(lista.map((x) => ({ ...x, telefone_bonito: telBonito(x.telefone), opt_in: x.opt_in_transmissao ? 'sim' : 'não' })),
      ['nome', 'telefone', 'telefone_bonito', 'bairro', 'pedidos', 'total_gasto', 'carimbos', 'primeiro_pedido_em', 'ultimo_pedido_em', 'origem_primeira', 'opt_in']);
    return new Response(txt, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="clientes-mineirao.csv"' } });
  });
  dono.get('/clientes/:tel', async (c) => {
    const tel = normalizarTel(c.req.param('tel'));
    const cli = tel && (await db(c).get('SELECT * FROM clientes WHERE telefone = ?', [tel]));
    if (!cli) return c.json({ erro: 'Cliente não encontrado' }, 404);
    const pedidos = await db(c).all('SELECT * FROM pedidos WHERE cliente_tel = ? ORDER BY criado_em DESC LIMIT 50', [tel]);
    const itens = await itensDe(db(c), pedidos.map((p) => p.id));
    return c.json({ ...cli, telefone_bonito: telBonito(tel), pedidos: pedidos.map((p) => ({ ...p, itens: itens[p.id] || [] })) });
  });
  dono.patch('/clientes/:tel', async (c) => {
    const tel = normalizarTel(c.req.param('tel'));
    const b = await corpo(c);
    const sets = [], vals = [];
    if (b.obs_interna !== undefined) { sets.push('obs_interna = ?'); vals.push(String(b.obs_interna).slice(0, 500) || null); }
    if (b.opt_in_transmissao !== undefined) { sets.push('opt_in_transmissao = ?'); vals.push(b.opt_in_transmissao ? 1 : 0); }
    if (b.carimbos !== undefined) { sets.push('carimbos = ?'); vals.push(Math.max(0, Number(b.carimbos) || 0)); }
    if (b.nome) { sets.push('nome = ?'); vals.push(String(b.nome).slice(0, 80)); }
    if (sets.length) { vals.push(tel); await db(c).run(`UPDATE clientes SET ${sets.join(', ')} WHERE telefone = ?`, vals); }
    await auditar(c, 'editou', 'cliente', tel, b);
    return c.json({ ok: true });
  });

  dono.get('/relatorios', async (c) => {
    const hoje = diaHora().dia;
    const de = c.req.query('de') || somarDias(hoje, -29), ate = c.req.query('ate') || hoje;
    return c.json(await relatorio(db(c), de, ate));
  });
  dono.get('/relatorios.csv', async (c) => {
    const hoje = diaHora().dia;
    const de = c.req.query('de') || somarDias(hoje, -29), ate = c.req.query('ate') || hoje;
    const pedidos = await db(c).all('SELECT * FROM pedidos WHERE dia >= ? AND dia <= ? ORDER BY criado_em', [de, ate]);
    const itens = await itensDe(db(c), pedidos.map((p) => p.id));
    const linhas = pedidos.map((p) => ({ ...p, telefone: telBonito(p.cliente_tel), itens: (itens[p.id] || []).map((i) => `${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}`).join(' | ') }));
    const txt = csv(linhas, ['codigo', 'dia', 'hora', 'status', 'modo', 'nome', 'telefone', 'bairro', 'itens', 'subtotal', 'desconto', 'taxa', 'total', 'pagamento', 'cupom', 'origem', 'cancelado_motivo']);
    return new Response(txt, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="pedidos-${de}-a-${ate}.csv"` } });
  });

  dono.get('/usuarios', async (c) => c.json(await db(c).all('SELECT id, nome, email, papel, ativo, criado_em FROM usuarios ORDER BY criado_em')));
  dono.post('/usuarios', async (c) => {
    const b = await corpo(c);
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ erro: 'E-mail inválido.' }, 400);
    if (String(b.senha || '').length < 6) return c.json({ erro: 'Senha com pelo menos 6 caracteres.' }, 400);
    if (await db(c).get('SELECT id FROM usuarios WHERE email = ?', [email])) return c.json({ erro: 'Já existe usuário com esse e-mail.' }, 400);
    const id = uid();
    await db(c).run('INSERT INTO usuarios (id, nome, email, senha_hash, papel, ativo, criado_em) VALUES (?, ?, ?, ?, ?, 1, ?)', [id, String(b.nome || email).slice(0, 60), email, await hashSenha(b.senha), b.papel === 'dono' ? 'dono' : 'equipe', agora()]);
    await auditar(c, 'criou', 'usuario', id, { email, papel: b.papel });
    return c.json({ id });
  });
  dono.patch('/usuarios/:id', async (c) => {
    const b = await corpo(c); const id = c.req.param('id');
    const sets = [], vals = [];
    if (b.nome) { sets.push('nome = ?'); vals.push(String(b.nome).slice(0, 60)); }
    if (b.papel) { sets.push('papel = ?'); vals.push(b.papel === 'dono' ? 'dono' : 'equipe'); }
    if (b.ativo !== undefined) { if (id === c.get('usuario').id && !b.ativo) return c.json({ erro: 'Você não pode se desativar.' }, 400); sets.push('ativo = ?'); vals.push(b.ativo ? 1 : 0); }
    if (b.senha) { if (String(b.senha).length < 6) return c.json({ erro: 'Senha com pelo menos 6 caracteres.' }, 400); sets.push('senha_hash = ?'); vals.push(await hashSenha(b.senha)); }
    if (sets.length) { vals.push(id); await db(c).run(`UPDATE usuarios SET ${sets.join(', ')} WHERE id = ?`, vals); }
    if (b.senha || b.ativo === false) await db(c).run('DELETE FROM sessoes WHERE usuario_id = ?', [id]);
    await auditar(c, 'editou', 'usuario', id, { campos: Object.keys(b) });
    return c.json({ ok: true });
  });

  dono.get('/integracoes', async (c) => c.json({ ...integracoes(c.env), evolution_url: c.env?.EVOLUTION_URL ? c.env.EVOLUTION_URL.replace(/\/\/([^/]+)/, '//$1') : null, webhook_url: c.env?.WEBHOOK_URL || null, token_sugestao: tokenAleatorio(24) }));
  dono.post('/integracoes/teste', async (c) => {
    const b = await corpo(c);
    const tel = normalizarTel(b.telefone);
    if (!tel) return c.json({ erro: 'Telefone inválido' }, 400);
    const cfg = await lerConfig(db(c));
    const falso = { id: 'teste', codigo: 'MN-TESTE', nome: 'Teste', cliente_tel: tel, modo: 'retirada', total: 30, taxa: 0, desconto: 0, pagamento: 'Pix', status: 'novo' };
    const itens = [{ qtd: 1, nome: 'Marmita M', total: 30 }];
    const integ = integracoes(c.env);
    if (!integ.evolution && !integ.webhook) return c.json({ whatsapp: 'indisponivel', mensagem: montarMensagem(cfg, falso, itens, 'confirmacao') });
    const status = await notificar(c.env, { batch: async () => {} }, cfg, falso, itens, 'confirmacao');
    return c.json({ whatsapp: status });
  });
  dono.get('/auditoria', async (c) => {
    const lista = await db(c).all('SELECT a.*, u.nome AS usuario FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id ORDER BY a.criado_em DESC LIMIT 200');
    return c.json(lista);
  });
  dono.get('/exportar', async (c) => {
    const out = { exportado_em: agora(), versao: 1 };
    for (const t of TABELAS) out[t] = await db(c).all(`SELECT * FROM ${t}`);
    out.usuarios = out.usuarios.map(({ senha_hash, ...u }) => u);
    return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="mineirao-${diaHora().dia}.json"` } });
  });

  adm.route('/', dono);
  app.route('/admin', adm);

  /* ---------- v1: integrações (IA do WhatsApp, n8n) ---------- */
  const v1 = new Hono();
  v1.use('*', exigirToken);
  v1.get('/loja', async (c) => { const cfg = await lerConfig(db(c)); return c.json({ ...cfg.loja, situacao: situacao(cfg), horarios: horariosTexto(cfg), prato_do_dia: cfg.prato_do_dia[diaHora().semana] || '', clube: cfg.clube }); });
  v1.get('/cardapio', async (c) => c.json(await cardapioPublico(c, true)));
  v1.get('/pedidos', async (c) => {
    const tel = normalizarTel(c.req.query('tel'));
    const lista = tel ? await db(c).all('SELECT * FROM pedidos WHERE cliente_tel = ? ORDER BY criado_em DESC LIMIT 10', [tel])
      : await db(c).all(`SELECT * FROM pedidos WHERE status IN (${ABERTOS.map(() => '?').join(',')}) ORDER BY criado_em DESC LIMIT 100`, ABERTOS);
    const itens = await itensDe(db(c), lista.map((p) => p.id));
    return c.json(lista.map((p) => ({ ...p, status_nome: STATUS_NOME[p.status], itens: itens[p.id] || [] })));
  });
  v1.get('/pedidos/:codigo', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE codigo = ?', [c.req.param('codigo').toUpperCase()]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const eventos = await db(c).all('SELECT tipo, dados, criado_em FROM eventos WHERE pedido_id = ? ORDER BY criado_em', [p.id]);
    return c.json({ ...p, status_nome: STATUS_NOME[p.status], itens, eventos });
  });
  v1.post('/pedidos/:codigo/status', async (c) => {
    const b = await corpo(c);
    const p = await db(c).get('SELECT * FROM pedidos WHERE codigo = ?', [c.req.param('codigo').toUpperCase()]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    c.set('usuario', { id: 'api', nome: b.por || 'Integração', papel: 'equipe' });
    await mudarStatus(c, p, b.status, { motivo: b.motivo });
    return c.json({ ok: true });
  });
  v1.get('/clientes/:tel', async (c) => {
    const tel = normalizarTel(c.req.param('tel'));
    const cli = tel && (await db(c).get('SELECT * FROM clientes WHERE telefone = ?', [tel]));
    if (!cli) return c.json({ erro: 'Cliente não encontrado' }, 404);
    const { obs_interna, ...publico } = cli;
    return c.json(publico);
  });
  app.route('/v1', v1);

  return app;
}

export const app = criarApp();
