// API do sistema de cardápio do Mineirão (Hono: roda no Cloudflare Pages e em Node).
// Pública: cardápio, cupom, pedido, acompanhamento. Admin: cookie + papéis. v1: token para a IA e o n8n.
import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { d1 } from './db.js';
import { TABELAS, instalar } from './schema.js';
import { seed } from './seed.js';
import { PADRAO, lerConfig, gravarConfig, situacao, horariosTexto, validarConfig, pausada, pixAntecipado } from './config.js';
import { exigir, exigirToken, login, logout, usuarioDaSessao } from './auth.js';
import { ErroPedido, abertosDe, calcularItens, carregarCatalogo, criarPedido, itensDe, resetarEsgotados, validarCupom } from './pedidos.js';
import { cupomTexto, integracoes, linkAcompanhar, mensagemCliente, mensagemParaCopiar, montarMensagem, notificar, whatsappAutomatico } from './notificar.js';
import { fechamento, relatorio } from './relatorios.js';
import { ipDe, limitar } from './limites.js';
import { rotasWhatsapp } from './whatsapp.js';
import { resumoIa, rotasIaAdmin, rotasIaV1, rotasLlm } from './ia/rotas.js';
import { devolverAposAceite } from './ia/nucleo.js';
import { avisoCancelado, avisoPedidoNovo, despachar, rotasAvisos } from './avisos.js';
import { ABERTOS, FECHADOS, MOTIVOS_CANCELAMENTO, STATUS, STATUS_NOME, TRANSICOES, agora, arred, csv, diaHora, dinheiro, hashSenha, hmac, normalizarTel, prontoDe, diasParaBanco, tipoCancelamento, segredoConfere, somarDias, telBonito, texto, tokenAleatorio, uid } from './util.js';
import { lerTokenCliente } from './cliente-link.js';
import { cotarEntrega, faixasTexto, normalizarCep } from './entrega.js';

export function criarApp(obterDb = (env) => d1(env.DB)) {
  const app = new Hono().basePath('/api');

  app.use('*', async (c, next) => {
    c.set('db', obterDb(c.env || {}));
    // corpo só em JSON (fotos são a exceção); junto com o cookie SameSite=Lax, fecha o CSRF por formulário
    const m = c.req.method;
    if (['POST', 'PUT', 'PATCH'].includes(m) && !c.req.path.endsWith('/admin/fotos')) {
      const ct = c.req.header('content-type') || '';
      if (c.req.header('content-length') !== '0' && ct && !ct.includes('application/json')) return c.json({ erro: 'Envie JSON' }, 415);
    }
    await next();
    if (!c.res.headers.has('cache-control')) c.res.headers.set('cache-control', 'no-store');
  });
  app.use('*', csrf());
  app.onError((e, c) => {
    if (e instanceof ErroPedido) return c.json({ erro: e.message, campo: e.campo }, e.status || 400);
    console.error(e);
    return c.json({ erro: 'Deu ruim aqui do nosso lado. Tenta de novo.' }, 500);
  });
  app.notFound((c) => c.json({ erro: 'Rota não encontrada' }, 404));

  const db = (c) => c.get('db');
  const corpo = async (c) => { const b = await c.req.json().catch(() => null); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; };
  const corpoLista = async (c) => { const b = await c.req.json().catch(() => null); return Array.isArray(b) ? b : null; };
  const rodarDepois = (c, fn) => { const p = fn().catch((e) => console.error(e)); try { c.executionCtx.waitUntil(p); } catch {} return p; };
  const auditar = (c, acao, entidade, id, dados) => db(c).run('INSERT INTO auditoria (id, usuario_id, acao, entidade, entidade_id, dados, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [uid(), c.get('usuario')?.id || null, acao, entidade, id || null, dados ? JSON.stringify(dados).slice(0, 4000) : null, agora()]);
  const segredoMesa = (c) => c.env?.MESA_SECRET || c.env?.ADMIN_KEY || 'dev';
  const assinaturaMesa = async (c, mesa) => (await hmac(segredoMesa(c), 'mesa:' + mesa)).slice(0, 10);
  const baseUrl = (c) => new URL(c.req.url).origin;
  const bytesDe = (b) => (b instanceof ArrayBuffer ? new Uint8Array(b) : Array.isArray(b) ? new Uint8Array(b) : b);

  /* ---------- instalação (schema + migrations + seed), protegida pela SETUP_KEY/ADMIN_KEY ---------- */
  // saúde: para Docker, proxy e monitoramento
  app.get('/saude', async (c) => {
    try { await db(c).get('SELECT 1 AS ok'); return c.json({ ok: true, banco: 'ok', hora: agora() }); }
    catch { return c.json({ ok: false, banco: 'erro' }, 503); }
  });

  app.post('/setup', async (c) => {
    if (!(await segredoConfere(c.req.header('x-key'), c.env?.SETUP_KEY || c.env?.ADMIN_KEY))) return c.json({ erro: 'forbidden' }, 403);
    await instalar(db(c));
    const n = await seed(db(c), await corpo(c));
    return c.json({ ok: true, inseridos: n });
  });

  /* ---------- checklist de implantação (/checklist/): leitura aberta, gravação com a ADMIN_KEY ---------- */
  // No Cloudflare quem responde é functions/api/tasks.js (KV; rota exata tem prioridade sobre esta).
  // No Node (prod-2) o mesmo JSON fica na tabela config, chave "checklist", e vai junto no backup.
  app.get('/tasks', async (c) => {
    const l = await db(c).get('SELECT valor FROM config WHERE chave = ?', ['checklist']);
    return c.body(l?.valor || 'null', 200, { 'content-type': 'application/json' });
  });
  app.put('/tasks', async (c) => {
    if (!(await segredoConfere(c.req.header('x-key'), c.env?.ADMIN_KEY))) return c.text('forbidden', 403);
    const texto = await c.req.text();
    if (texto.length > 200000) return c.text('too large', 413);
    try { JSON.parse(texto); } catch { return c.text('bad json', 400); }
    await db(c).batch([['DELETE FROM config WHERE chave = ?', ['checklist']], ['INSERT INTO config (chave, valor) VALUES (?, ?)', ['checklist', texto]]]);
    return c.text('ok');
  });

  /* ---------- público ---------- */
  async function cardapioPublico(c, tudo = false) {
    const cfg = await lerConfig(db(c));
    await resetarEsgotados(db(c));
    const cat = await carregarCatalogo(db(c), { incluirInativos: tudo });
    const bairros = await db(c).all('SELECT id, nome, taxa FROM bairros WHERE ativo = 1 ORDER BY ordem, nome');
    const destaque = await db(c).get("SELECT codigo, brinde_texto, tipo, valor FROM cupons WHERE ativo = 1 AND so_primeiro_pedido = 1 AND (validade IS NULL OR validade >= ?) AND (limite_usos IS NULL OR usos < limite_usos) ORDER BY codigo LIMIT 1", [diaHora().dia]);
    const { semana } = diaHora();
    const { pausado: _p, pausa_motivo: _m, pausa_ate: _a, entregadores: _e, imprimir_ao_aceitar: _i, ...loja } = cfg.loja;
    return {
      loja: { ...loja, situacao: situacao(cfg), horarios: horariosTexto(cfg), prato_do_dia: cfg.prato_do_dia[semana] || '',
        taxa_minima: cfg.entrega.por_distancia ? Math.min(...cfg.entrega.faixas.map((f) => Number(f.taxa) || 0), Number(cfg.entrega.taxa_acima) || 0) : bairros.length ? Math.min(...bairros.map((b) => b.taxa)) : 0 },
      // entrega por distância (api/entrega.js): o cardápio pede o CEP; a lista de bairros fica para quem não sabe
      entrega: { por_distancia: Boolean(cfg.entrega.por_distancia), faixas: faixasTexto(cfg.entrega, (v) => 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',')) },
      clube: cfg.clube, bairros, cupom_destaque: destaque || null,
      categorias: cat.categorias.map((ct) => ({ id: ct.id, nome: ct.nome, descricao: ct.descricao, ativo: ct.ativo, produtos: ct.produtos })),
      whatsapp_automatico: whatsappAutomatico(c.env),
    };
  }
  app.get('/cardapio', async (c) => {
    const dados = await cardapioPublico(c);
    return c.json(dados, 200, { 'cache-control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=120' });
  });

  app.post('/cupom/validar', async (c) => {
    await limitar(db(c), 'cupom:' + ipDe(c), 30, 600);
    const b = await corpo(c);
    const cfg = await lerConfig(db(c));
    const r = await validarCupom(db(c), cfg, { codigo: b.codigo, telefone: b.telefone, subtotal: Number(b.subtotal) || 0, origem: b.origem });
    return c.json(r || { erro: 'Informe o cupom.' }, r ? 200 : 400);
  });

  // entrega pelo CEP (api/entrega.js): rua, bairro, distância e taxa. O pedido refaz a conta no servidor.
  app.get('/entrega/cep/:cep', async (c) => {
    await limitar(db(c), 'cep:' + ipDe(c), 40, 600);
    const cfg = await lerConfig(db(c));
    if (!cfg.entrega.por_distancia) return c.json({ ok: false, erro: 'Entrega por bairro: escolha na lista.' });
    return c.json(await cotarEntrega(db(c), cfg, c.req.param('cep')), 200, { 'cache-control': 'no-store' });
  });

  // link da IA (?c=…): o cadastro deste número para preencher o cardápio (api/cliente-link.js)
  app.get('/cliente/link', async (c) => {
    await limitar(db(c), 'clilink:' + ipDe(c), 30, 600);
    const tel = await lerTokenCliente(segredoMesa(c), c.req.query('c'));
    const semCache = { 'cache-control': 'no-store' };
    if (!tel) return c.json({ ok: false }, 200, semCache);
    const cli = await db(c).get('SELECT nome, bairro, endereco, complemento, referencia, cep FROM clientes WHERE telefone = ?', [tel]);
    const conv = cli?.nome ? null : await db(c).get("SELECT nome FROM ia_conversas WHERE canal = 'whatsapp' AND telefone = ?", [tel]);
    return c.json({ ok: true, telefone: tel, nome: cli?.nome || conv?.nome || null, bairro: cli?.bairro || null, endereco: cli?.endereco || null,
      complemento: cli?.complemento || null, referencia: cli?.referencia || null, cep: cli?.cep || null }, 200, semCache);
  });

  app.get('/clube/:tel', async (c) => {
    await limitar(db(c), 'clube:' + ipDe(c), 15, 600);
    const tel = normalizarTel(c.req.param('tel'));
    const cfg = await lerConfig(db(c));
    const cli = tel && (await db(c).get('SELECT carimbos FROM clientes WHERE telefone = ?', [tel]));
    return c.json({ meta: cfg.clube.meta, premio: cfg.clube.premio, carimbos: cli?.carimbos || 0 });
  });

  app.post('/pedidos', async (c) => {
    await limitar(db(c), 'pedido:' + ipDe(c), 15, 600, 'Muitos pedidos seguidos desse aparelho. Espere alguns minutos ou chame no WhatsApp.');
    const b = await corpo(c);
    const cfg = await lerConfig(db(c));
    const tel = normalizarTel(b.telefone);
    if (tel && (await abertosDe(db(c), tel)) >= 3) throw new ErroPedido('Você já tem 3 pedidos em andamento. Fale com a gente no WhatsApp.', 'telefone', 429);
    const mesaOk = b.modo === 'mesa' && b.mesa && typeof b.k === 'string' && b.k === (await assinaturaMesa(c, texto(b.mesa, 10)));
    const { pedido, itens, carimbos, repetido } = await criarPedido(db(c), cfg, b, { mesaOk, semTelefone: mesaOk });
    const automatico = whatsappAutomatico(c.env);
    if (!repetido) {
      if (automatico && pedido.cliente_tel) rodarDepois(c, () => notificar(c.env, db(c), cfg, pedido, itens, 'recebido', { base: baseUrl(c) }));
      else await db(c).run("UPDATE pedidos SET whatsapp_status = ? WHERE id = ?", [pedido.cliente_tel ? 'indisponivel' : 'pulado', pedido.id]);
      if (await avisoPedidoNovo(db(c), pedido, itens)) rodarDepois(c, () => despachar(db(c), c.env));
    }
    return c.json({ codigo: pedido.codigo, numero: pedido.numero, total: pedido.total, brinde: pedido.brinde, repetido, taxa_pendente: pedido.taxa_pendente ? 1 : 0,
      tempo: pedido.previsao_min || (pedido.modo === 'entrega' ? cfg.loja.tempo_entrega : cfg.loja.tempo_retirada),
      whatsapp: automatico && pedido.cliente_tel ? 'enviando' : 'indisponivel', mensagem: mensagemCliente(cfg, pedido, itens), carimbos, meta: cfg.clube.meta,
      pix: pedido.pagamento === 'Pix' ? cfg.loja.pix : '', pix_antecipado: pixAntecipado(cfg, pedido) ? 1 : 0, acompanhar: `/pedido/?c=${pedido.codigo}&k=${pedido.token}` });
  });

  app.get('/pedidos/:codigo', async (c) => {
    await limitar(db(c), 'acomp:' + ipDe(c), 120, 600);
    const p = await db(c).get('SELECT * FROM pedidos WHERE codigo = ?', [c.req.param('codigo').toUpperCase().slice(0, 12)]);
    const k = texto(c.req.query('k'), 20);
    if (!p || !k || !p.token || k !== p.token) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const eventos = (await db(c).all("SELECT tipo, dados, criado_em FROM eventos WHERE pedido_id = ? AND tipo IN ('criado','status','cancelado') ORDER BY criado_em", [p.id]))
      .map((e) => { let d = {}; try { d = JSON.parse(e.dados || '{}'); } catch {} return { tipo: e.tipo, criado_em: e.criado_em, de: d.de, para: d.para }; });
    const { id, usuario_id, obs_interna, impresso, idem, token, entregador, carimbo_delta, alteracao, alteracao_em, cancelado_por, cancelado_tipo, cancelado_etapa, comprovante, ...publico } = p;
    return c.json({ ...publico, status_nome: STATUS_NOME[p.status], itens, eventos, pix: p.pagamento === 'Pix' ? cfg.loja.pix : '', pix_antecipado: pixAntecipado(cfg, p) ? 1 : 0,
      loja: { nome: cfg.loja.nome, telefone: cfg.loja.telefone, tempo: p.previsao_min || (p.modo === 'entrega' ? cfg.loja.tempo_entrega : cfg.loja.tempo_retirada) } });
  });

  app.get('/fotos/:id', async (c) => {
    const f = await db(c).get('SELECT mime, bytes FROM fotos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!f) return c.text('não encontrada', 404);
    return new Response(bytesDe(f.bytes), { headers: { 'content-type': f.mime, 'cache-control': 'public, max-age=31536000, immutable' } });
  });

  /* ---------- auth ---------- */
  app.post('/auth/login', login);
  app.post('/auth/logout', logout);
  app.get('/auth/eu', async (c) => { const u = await usuarioDaSessao(c); return u ? c.json({ id: u.id, nome: u.nome, email: u.email, papel: u.papel }) : c.json({ erro: 'Faça login' }, 401); });

  /* ---------- mudança de status (painel, v1) ---------- */
  async function mudarStatus(c, p, novo, extra = {}) {
    if (!STATUS.includes(novo)) throw new ErroPedido('Status inválido.', 'status');
    if (['saiu_entrega', 'pronto_retirada', 'servido'].includes(novo)) novo = prontoDe(p.modo);
    if (!TRANSICOES[p.status]?.includes(novo)) throw new ErroPedido(`Esse pedido está "${STATUS_NOME[p.status]}" e não pode ir para "${STATUS_NOME[novo]}".`, 'status', 409);
    const t = agora();
    const usuario = c.get('usuario');
    const sets = ['status = ?', 'usuario_id = ?'], vals = [novo, usuario.id];
    if (['confirmado', 'preparando'].includes(novo) && !p.aceito_em) { sets.push('aceito_em = ?'); vals.push(t); }
    let taxaDefinida = null;
    if (novo === 'preparando' && p.taxa_pendente) {
      // "meu bairro não está aqui": a equipe define a taxa ao aceitar, e a confirmação já sai com o total certo
      taxaDefinida = dinheiro(extra.taxa);
      if (taxaDefinida == null || taxaDefinida < 0 || taxaDefinida > 300) throw new ErroPedido(`Defina a taxa de entrega para ${p.bairro || 'o bairro do cliente'} antes de aceitar.`, 'taxa');
      p.taxa = arred(taxaDefinida); p.total = arred(Number(p.subtotal) - Number(p.desconto || 0) + p.taxa); p.taxa_pendente = 0;
      sets.push('taxa = ?', 'total = ?', 'taxa_pendente = 0'); vals.push(p.taxa, p.total);
    }
    if (novo === 'preparando' && extra.previsao_min != null) { const pm = Math.max(5, Math.min(180, Math.round(Number(extra.previsao_min)) || 0)); if (pm) { sets.push('previsao_min = ?'); vals.push(pm); p.previsao_min = pm; } }
    if (['saiu_entrega', 'pronto_retirada', 'servido'].includes(novo) && !p.pronto_em) { sets.push('pronto_em = ?'); vals.push(t); }
    if (FECHADOS.includes(novo)) { sets.push('finalizado_em = ?'); vals.push(t); }
    let motivo = texto(extra.motivo, 200) || null, tipo = null;
    if (novo === 'cancelado') {
      // categoria para o relatório; sem detalhe escrito, o cliente lê o nome da categoria
      tipo = tipoCancelamento(texto(extra.tipo, 30), motivo);
      if (!motivo && tipo !== 'nao_informado') motivo = MOTIVOS_CANCELAMENTO[tipo];
      sets.push('cancelado_motivo = ?', 'cancelado_tipo = ?', 'cancelado_por = ?', 'cancelado_etapa = ?'); vals.push(motivo, tipo, usuario.nome || null, p.status);
    }
    vals.push(p.id, p.status);
    const ok = await db(c).run(`UPDATE pedidos SET ${sets.join(', ')} WHERE id = ? AND status = ?`, vals);
    if (!ok) throw new ErroPedido('Esse pedido acabou de ser alterado por outra pessoa. Atualize a tela.', 'status', 409);
    const ops = [['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)',
      [uid(), p.id, novo === 'cancelado' ? 'cancelado' : 'status', JSON.stringify({ de: p.status, para: novo, por: usuario.nome, motivo, tipo: tipo || undefined, previsao_min: p.previsao_min || undefined, taxa_definida: taxaDefinida ?? undefined }), t]]];
    if (taxaDefinida && p.cliente_tel) ops.push(['UPDATE clientes SET total_gasto = total_gasto + ? WHERE telefone = ?', [p.taxa, p.cliente_tel]]);
    if (novo === 'cancelado') ops.push(...ajustesCancelamento(p, -1));
    await db(c).batch(ops);
    const depois = { ...p, status: novo, cancelado_motivo: motivo || p.cancelado_motivo, ...(tipo ? { cancelado_tipo: tipo, cancelado_por: usuario.nome || null, cancelado_etapa: p.status } : {}) };
    if (novo === 'cancelado' && (await avisoCancelado(db(c), p, { por: usuario.nome, motivo }))) rodarDepois(c, () => despachar(db(c), c.env));
    // aceitou: a conversa que foi para a equipe por causa do pagamento volta para a IA (a confirmação responde o cliente)
    if (novo === 'preparando' && p.cliente_tel) await devolverAposAceite(db(c), p.cliente_tel, p.codigo);
    if (['preparando', 'saiu_entrega', 'pronto_retirada', 'servido', 'cancelado'].includes(novo) && p.cliente_tel) {
      const cfg = await lerConfig(db(c));
      const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
      rodarDepois(c, () => notificar(c.env, db(c), cfg, depois, itens, novo === 'preparando' ? 'confirmacao' : novo, { motivo, base: baseUrl(c) }));
    }
    return depois;
  }
  /** sentido -1 = cancelar (desfaz o pedido no cliente/cupom); +1 = reverter o cancelamento. */
  function ajustesCancelamento(p, sentido) {
    const ops = [];
    const d = p.carimbo_delta || 0;
    if (p.cliente_tel) ops.push([sentido < 0
      ? 'UPDATE clientes SET pedidos = CASE WHEN pedidos > 0 THEN pedidos - 1 ELSE 0 END, total_gasto = total_gasto - ?, carimbos = CASE WHEN carimbos - ? < 0 THEN 0 ELSE carimbos - ? END, resgates = CASE WHEN ? < 0 AND resgates > 0 THEN resgates - 1 ELSE resgates END WHERE telefone = ?'
      : 'UPDATE clientes SET pedidos = pedidos + 1, total_gasto = total_gasto + ?, carimbos = CASE WHEN carimbos + ? < 0 THEN 0 ELSE carimbos + ? END, resgates = CASE WHEN ? < 0 THEN resgates + 1 ELSE resgates END WHERE telefone = ?',
      [p.total, d, d, d, p.cliente_tel]]);
    if (p.cupom) ops.push([sentido < 0 ? 'UPDATE cupons SET usos = usos - 1 WHERE codigo = ? AND usos > 0' : 'UPDATE cupons SET usos = usos + 1 WHERE codigo = ?', [p.cupom]]);
    return ops;
  }

  /* ---------- admin: pedidos (dono e equipe) ---------- */
  const adm = new Hono();
  adm.use('*', exigir());

  adm.get('/pedidos', async (c) => {
    const q = c.req.query();
    const hoje = diaHora().dia;
    const where = [], vals = [];
    if (q.status && STATUS.includes(q.status)) { where.push('status = ?'); vals.push(q.status); }
    if (q.de) { where.push('dia >= ?'); vals.push(texto(q.de, 10)); }
    if (q.ate) { where.push('dia <= ?'); vals.push(texto(q.ate, 10)); }
    if (q.q) { const s = `%${texto(q.q, 40).toLowerCase()}%`; where.push('(LOWER(nome) LIKE ? OR cliente_tel LIKE ? OR LOWER(codigo) LIKE ?)'); vals.push(s, s, s); }
    // quadro do dia: feitos hoje, em andamento e os FECHADOS hoje (17/11: o MN-0007, feito ontem e cancelado hoje,
    // sumia de "Cancelados"). Brasil sem horário de verão: meia-noite de São Paulo é 03:00 UTC.
    if (!q.de && !q.ate && !q.q && !q.status) { where.push(`(dia = ? OR status IN (${ABERTOS.map(() => '?').join(',')}) OR finalizado_em >= ?)`); vals.push(hoje, ...ABERTOS, new Date(hoje + 'T00:00:00-03:00').toISOString()); }
    // histórico (com filtro): até 1000; o painel avisa quando bate no limite (24/11/2026, "ver os pedidos anteriores")
    const filtrado = Boolean(q.de || q.ate || q.q || q.status), limite = filtrado ? 1000 : 300;
    const lista = await db(c).all(`SELECT * FROM pedidos ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY criado_em DESC LIMIT ${limite}`, vals);
    const itens = await itensDe(db(c), lista.map((p) => p.id));
    const cfg = await lerConfig(db(c));
    // ia: fila de "pedem atendente" e estado do WhatsApp, no mesmo polling de 8 s (sem requisição a mais)
    return c.json({ agora: agora(), hoje, tempos: { entrega: cfg.loja.tempo_entrega, retirada: cfg.loja.tempo_retirada }, pedidos: lista.map((p) => ({ ...p, itens: itens[p.id] || [] })), limitado: lista.length === limite, ia: await resumoIa(db(c)) });
  });

  adm.get('/pedidos/:id', async (c) => {
    const id = texto(c.req.param('id'), 40);
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ? OR codigo = ?', [id, id.toUpperCase()]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const eventos = await db(c).all('SELECT * FROM eventos WHERE pedido_id = ? ORDER BY criado_em', [p.id]);
    const cliente = p.cliente_tel ? await db(c).get('SELECT * FROM clientes WHERE telefone = ?', [p.cliente_tel]) : null;
    const cfg = await lerConfig(db(c));
    // a conversa do WhatsApp deste cliente (botão "Conversa" no pedido: ver o que ele pediu para mudar e responder)
    const conv = p.cliente_tel ? await db(c).get("SELECT id FROM ia_conversas WHERE canal = 'whatsapp' AND telefone = ?", [p.cliente_tel]) : null;
    return c.json({ ...p, itens, eventos, cliente, conversa_id: conv?.id || null, acompanhar: linkAcompanhar(cfg, p, baseUrl(c)) });
  });

  // pedido manual (balcão, telefone, WhatsApp): já nasce "em preparo", ignora horário e limites
  adm.post('/pedidos', async (c) => {
    const b = await corpo(c);
    const cfg = await lerConfig(db(c));
    const u = c.get('usuario');
    const origem = ['balcao', 'telefone', 'whatsapp', 'ifood'].includes(b.origem) ? b.origem : 'balcao';
    const { pedido, itens } = await criarPedido(db(c), cfg, { ...b, origem, origem_primeira: origem, idem: null },
      { ignorarHorario: true, statusInicial: 'preparando', usuarioId: u.id, usuarioNome: u.nome, semTelefone: true, previsaoMin: b.previsao_min ? Number(b.previsao_min) : null });
    await auditar(c, 'criou', 'pedido', pedido.id, { origem, total: pedido.total });
    if (whatsappAutomatico(c.env) && pedido.cliente_tel) rodarDepois(c, () => notificar(c.env, db(c), cfg, pedido, itens, 'confirmacao', { base: baseUrl(c) }));
    else await db(c).run('UPDATE pedidos SET whatsapp_status = ? WHERE id = ?', ['pulado', pedido.id]);
    return c.json({ id: pedido.id, codigo: pedido.codigo, numero: pedido.numero, total: pedido.total });
  });

  adm.patch('/pedidos/:id', async (c) => {
    const b = await corpo(c);
    let p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    if (b.status && b.status !== p.status) p = await mudarStatus(c, p, b.status, b);
    const sets = [], vals = [];
    if (b.obs_interna !== undefined) { sets.push('obs_interna = ?'); vals.push(texto(b.obs_interna, 500) || null); }
    if (b.impresso !== undefined) { sets.push('impresso = ?'); vals.push(b.impresso ? 1 : 0); }
    if (b.entregador !== undefined) { sets.push('entregador = ?'); vals.push(texto(b.entregador, 40) || null); }
    if (b.previsao_min !== undefined && !b.status && ABERTOS.includes(p.status)) { sets.push('previsao_min = ?'); vals.push(Math.max(5, Math.min(180, Math.round(Number(b.previsao_min)) || 0)) || null); }
    if (b.taxa !== undefined && !b.status && c.get('usuario').papel === 'dono' && ABERTOS.includes(p.status)) {
      const taxa = dinheiro(b.taxa);
      if (taxa == null || taxa < 0) throw new ErroPedido('Taxa inválida.', 'taxa');
      const total = arred(p.subtotal - p.desconto + taxa);
      sets.push('taxa = ?', 'total = ?'); vals.push(taxa, total);
      if (p.cliente_tel) await db(c).run('UPDATE clientes SET total_gasto = total_gasto + ? WHERE telefone = ?', [arred(total - p.total), p.cliente_tel]);
      await auditar(c, 'taxa', 'pedido', p.id, { de: p.taxa, para: taxa });
    }
    if (sets.length) { vals.push(p.id); await db(c).run(`UPDATE pedidos SET ${sets.join(', ')} WHERE id = ?`, vals); }
    return c.json(await db(c).get('SELECT * FROM pedidos WHERE id = ?', [p.id]));
  });

  adm.post('/pedidos/:id/cancelar', async (c) => {
    const b = await corpo(c);
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    await mudarStatus(c, p, 'cancelado', { motivo: b.motivo, tipo: b.tipo });
    return c.json({ ok: true });
  });

  // desfaz a última mudança de status (até 10 min): "Desfazer" do painel
  adm.post('/pedidos/:id/desfazer', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    // a mudança que levou ao status atual (duas mudanças no mesmo milissegundo empatam no criado_em)
    const recentes = await db(c).all("SELECT * FROM eventos WHERE pedido_id = ? AND tipo IN ('status','cancelado') ORDER BY criado_em DESC LIMIT 10", [p.id]);
    let ev = null, d = {};
    for (const e of recentes) { let x = {}; try { x = JSON.parse(e.dados || '{}'); } catch {} if (x.para === p.status && x.de) { ev = e; d = x; break; } }
    if (!ev || d.para !== p.status || !d.de || Date.now() - Date.parse(ev.criado_em) > 10 * 60000) throw new ErroPedido('Não dá mais para desfazer essa mudança.', 'status', 409);
    const t = agora();
    const sets = ['status = ?'], vals = [d.de];
    if (p.status === 'cancelado') { sets.push('cancelado_motivo = NULL', 'cancelado_tipo = NULL', 'cancelado_por = NULL', 'cancelado_etapa = NULL', 'finalizado_em = NULL'); }
    if (p.status === 'entregue') sets.push('finalizado_em = NULL');
    vals.push(p.id, p.status);
    const ok = await db(c).run(`UPDATE pedidos SET ${sets.join(', ')} WHERE id = ? AND status = ?`, vals);
    if (!ok) throw new ErroPedido('Esse pedido acabou de mudar. Atualize a tela.', 'status', 409);
    const ops = [['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, 'status', JSON.stringify({ de: p.status, para: d.de, por: c.get('usuario').nome, desfez: true }), t]]];
    if (p.status === 'cancelado') ops.push(...ajustesCancelamento(p, +1));
    await db(c).batch(ops);
    return c.json({ status: d.de });
  });

  // editar itens do pedido (dono): qtd nova por item; qtd 0 remove. Recalcula subtotal/total e o gasto do cliente.
  adm.put('/pedidos/:id/itens', async (c) => {
    if (c.get('usuario').papel !== 'dono') return c.json({ erro: 'Só a dona pode editar itens' }, 403);
    const b = await corpo(c);
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    if (!ABERTOS.includes(p.status)) throw new ErroPedido('Pedido fechado não pode ser editado.', 'status', 409);
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const novos = Array.isArray(b.itens) ? b.itens : [];
    const ops = [];
    let subtotal = 0;
    for (const i of itens) {
      const n = novos.find((x) => x.id === i.id);
      const qtd = n ? Math.max(0, Math.min(50, Math.floor(Number(n.qtd)) || 0)) : i.qtd;
      if (qtd === 0) ops.push(['DELETE FROM pedido_itens WHERE id = ?', [i.id]]);
      else { const total = arred(i.preco_unit * qtd); subtotal += total; if (qtd !== i.qtd) ops.push(['UPDATE pedido_itens SET qtd = ?, total = ? WHERE id = ?', [qtd, total, i.id]]); }
    }
    if (subtotal <= 0) throw new ErroPedido('O pedido precisa ter pelo menos um item. Para zerar, cancele.', 'itens');
    const desconto = Math.min(p.desconto, subtotal);
    const total = arred(subtotal - desconto + p.taxa);
    ops.push(['UPDATE pedidos SET subtotal = ?, desconto = ?, total = ? WHERE id = ?', [arred(subtotal), desconto, total, p.id]]);
    ops.push(['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, 'editado', JSON.stringify({ por: c.get('usuario').nome, de: p.total, para: total }), agora()]]);
    if (p.cliente_tel) ops.push(['UPDATE clientes SET total_gasto = total_gasto + ? WHERE telefone = ?', [arred(total - p.total), p.cliente_tel]]);
    await db(c).batch(ops);
    await auditar(c, 'editou itens', 'pedido', p.id, { de: p.total, para: total });
    return c.json({ subtotal: arred(subtotal), desconto, total });
  });

  /* ----- alteração de pedido (17/11/2026, cenários do Luiz: endereço errado, item a mais no meio do preparo) -----
     Dona e equipe: a cozinha resolve na hora. A taxa nova é sempre do servidor (CEP ou bairro da lista); "manter"
     não mexe nela. Quem já recebeu a confirmação com o total recebe "pedido alterado" com o total novo. */
  const aceito = (p) => ABERTOS.includes(p.status) && p.status !== 'novo';
  const avisarAlteracao = async (c, id, mudanca) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [id]);
    if (!p?.cliente_tel || !aceito(p)) return; // "novo": a confirmação ao aceitar já sai com o pedido alterado
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    rodarDepois(c, () => notificar(c.env, db(c), cfg, p, itens, 'alterado', { mudanca, base: baseUrl(c) }));
  };

  adm.put('/pedidos/:id/endereco', async (c) => {
    const b = await corpo(c);
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    if (p.modo !== 'entrega') throw new ErroPedido('Só pedido de entrega tem endereço.', 'modo', 409);
    if (!ABERTOS.includes(p.status)) throw new ErroPedido('Pedido fechado não pode ser alterado.', 'status', 409);
    const endereco = texto(b.endereco, 200);
    if (endereco.length < 5) throw new ErroPedido('Coloca o endereço com número.', 'endereco');
    const complemento = texto(b.complemento, 80) || null, referencia = texto(b.referencia, 120) || null;
    let { taxa, bairro, cep, distancia_km: km, taxa_pendente: pendente } = p;
    const por = ['cep', 'bairro'].includes(b.taxa_por) ? b.taxa_por : 'manter';
    if (por === 'cep') {
      const n = normalizarCep(b.cep);
      if (!n) throw new ErroPedido('CEP inválido.', 'cep');
      const q = await cotarEntrega(db(c), await lerConfig(db(c)), n);
      if (!q.ok) throw new ErroPedido(q.erro, 'cep');
      if (q.fora_da_area) throw new ErroPedido(q.motivo_fora || 'Esse endereço fica fora da área de entrega.', 'cep');
      taxa = q.taxa; bairro = q.bairro || bairro; cep = n; km = q.km; pendente = 0;
    } else if (por === 'bairro') {
      const bb = b.bairro_id && (await db(c).get('SELECT * FROM bairros WHERE id = ? AND ativo = 1', [texto(b.bairro_id, 40)]));
      if (!bb) throw new ErroPedido('Escolha o bairro da lista.', 'bairro_id');
      taxa = bb.taxa; bairro = bb.nome; km = null; pendente = 0; cep = normalizarCep(b.cep) || null;
    } else {
      if (texto(b.bairro, 60)) bairro = texto(b.bairro, 60);
      if (b.cep !== undefined) cep = normalizarCep(b.cep) || cep;
    }
    taxa = arred(Number(taxa) || 0);
    const total = arred(p.subtotal - (p.desconto || 0) + taxa);
    const ok = await db(c).run('UPDATE pedidos SET endereco = ?, complemento = ?, referencia = ?, bairro = ?, cep = ?, distancia_km = ?, taxa = ?, taxa_pendente = ?, total = ? WHERE id = ? AND status = ?',
      [endereco, complemento, referencia, bairro, cep, km, taxa, pendente ? 1 : 0, total, p.id, p.status]);
    if (!ok) throw new ErroPedido('Esse pedido acabou de mudar. Atualize a tela.', 'status', 409);
    const de = [p.endereco, p.complemento, p.bairro].filter(Boolean).join(', '), para = [endereco, complemento, bairro].filter(Boolean).join(', ');
    const ops = [['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, 'endereco', JSON.stringify({ por: c.get('usuario').nome, de, para, taxa_de: p.taxa, taxa_para: taxa }), agora()]]];
    // o endereço certo vale para o próximo pedido também
    if (p.cliente_tel) ops.push(['UPDATE clientes SET endereco = ?, complemento = ?, referencia = ?, bairro = COALESCE(?, bairro), cep = COALESCE(?, cep), total_gasto = total_gasto + ? WHERE telefone = ?',
      [endereco, complemento, referencia, bairro, cep, arred(total - p.total), p.cliente_tel]]);
    await db(c).batch(ops);
    await auditar(c, 'mudou o endereço', 'pedido', p.id, { de, para, taxa_de: p.taxa, taxa_para: taxa });
    await avisarAlteracao(c, p.id, `Endereço novo: ${para}`);
    return c.json(await db(c).get('SELECT * FROM pedidos WHERE id = ?', [p.id]));
  });

  // acrescentar itens a um pedido em andamento (preço do servidor, como no cardápio); a cozinha vê "acrescentado"
  adm.post('/pedidos/:id/itens', async (c) => {
    const b = await corpo(c);
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    if (p.status === 'saiu_entrega') throw new ErroPedido('Esse pedido já saiu para entrega: o que faltou vai num pedido novo.', 'status', 409);
    if (!ABERTOS.includes(p.status)) throw new ErroPedido('Pedido fechado não pode ser alterado.', 'status', 409);
    await resetarEsgotados(db(c));
    const novos = calcularItens(await carregarCatalogo(db(c)), b.itens);
    const soma = arred(novos.reduce((s, i) => s + i.total, 0));
    const t = agora();
    // soma no banco (duas pessoas acrescentando juntas não perdem nada) e só se o pedido seguir aberto e na estrada certa
    const ok = await db(c).run(`UPDATE pedidos SET subtotal = subtotal + ?, total = total + ?, impresso = 0 WHERE id = ? AND status IN (${ABERTOS.filter((s) => s !== 'saiu_entrega').map(() => '?').join(', ')})`,
      [soma, soma, p.id, ...ABERTOS.filter((s) => s !== 'saiu_entrega')]);
    if (!ok) throw new ErroPedido('Esse pedido acabou de mudar. Atualize a tela.', 'status', 409);
    const nomes = novos.map((i) => `${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}`);
    const ops = novos.map((i) => ['INSERT INTO pedido_itens (id, pedido_id, produto_id, nome, variacao, opcoes, obs, qtd, preco_unit, total, adicionado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [uid(), p.id, i.produto_id, i.nome, i.variacao, JSON.stringify(i.opcoes), i.obs, i.qtd, i.preco_unit, i.total, t]]);
    ops.push(['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, 'acrescentado', JSON.stringify({ por: c.get('usuario').nome, itens: nomes, de: p.total, para: arred(p.total + soma) }), t]]);
    if (p.cliente_tel) ops.push(['UPDATE clientes SET total_gasto = total_gasto + ? WHERE telefone = ?', [soma, p.cliente_tel]]);
    await db(c).batch(ops);
    await auditar(c, 'acrescentou itens', 'pedido', p.id, { itens: nomes, soma });
    await avisarAlteracao(c, p.id, `Acrescentado: ${nomes.join(', ')}`);
    const depois = await db(c).get('SELECT subtotal, total FROM pedidos WHERE id = ?', [p.id]);
    return c.json({ ok: true, acrescentado: soma, subtotal: depois.subtotal, total: depois.total });
  });

  // a equipe resolveu o que o cliente pediu para mudar: a faixa sai do quadro e da cozinha
  adm.post('/pedidos/:id/alteracao/feita', async (c) => {
    const p = await db(c).get('SELECT id, alteracao FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    if (!p.alteracao) return c.json({ ok: true });
    await db(c).batch([
      ['UPDATE pedidos SET alteracao = NULL, alteracao_em = NULL WHERE id = ?', [p.id]],
      ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), p.id, 'alteracao_feita', JSON.stringify({ por: c.get('usuario').nome, resumo: p.alteracao }), agora()]],
    ]);
    await auditar(c, 'resolveu a alteração', 'pedido', p.id, { resumo: p.alteracao });
    return c.json({ ok: true });
  });

  adm.post('/pedidos/:id/reenviar', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    if (!p.cliente_tel) return c.json({ erro: 'Pedido sem telefone.' }, 400);
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const tipo = p.status === 'novo' ? 'recebido' : ['saiu_entrega', 'pronto_retirada', 'servido', 'cancelado'].includes(p.status) ? p.status : 'confirmacao';
    const status = await notificar(c.env, db(c), cfg, p, itens, tipo, { motivo: p.cancelado_motivo, base: baseUrl(c) });
    return c.json({ whatsapp: status, mensagem: mensagemParaCopiar(cfg, p, itens, tipo, { motivo: p.cancelado_motivo, base: baseUrl(c) }) });
  });

  adm.get('/pedidos/:id/mensagem', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const tipo = p.status === 'novo' ? 'recebido' : ['saiu_entrega', 'pronto_retirada', 'servido', 'cancelado'].includes(p.status) ? p.status : 'confirmacao';
    return c.json({ mensagem: mensagemParaCopiar(cfg, p, itens, tipo, { motivo: p.cancelado_motivo, base: baseUrl(c) }) });
  });

  // cupom em texto puro (impressora térmica / compartilhar): ?via=cozinha|cliente&colunas=32|48
  adm.get('/pedidos/:id/cupom', async (c) => {
    const p = await db(c).get('SELECT * FROM pedidos WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const cfg = await lerConfig(db(c));
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const colunas = c.req.query('colunas') === '48' ? 48 : 32;
    return c.json({ texto: cupomTexto(cfg, p, itens, { colunas, cozinha: c.req.query('via') === 'cozinha' }), pedido: { ...p, itens }, loja: cfg.loja });
  });

  /* ---------- admin: catálogo (leitura e "esgotou" para todos; edição só dono) ---------- */
  adm.get('/catalogo', async (c) => {
    await resetarEsgotados(db(c));
    const cat = await carregarCatalogo(db(c), { incluirInativos: true });
    const cfg = await lerConfig(db(c));
    return c.json({ categorias: cat.categorias, prato_do_dia: cfg.prato_do_dia });
  });
  adm.patch('/produtos/:id/esgotado', async (c) => {
    const b = await corpo(c); const id = texto(c.req.param('id'), 40);
    await db(c).run('UPDATE produtos SET esgotado = ?, esgotado_em = ? WHERE id = ?', [b.esgotado ? 1 : 0, b.esgotado ? diaHora().dia : null, id]);
    await auditar(c, b.esgotado ? 'esgotou' : 'voltou', 'produto', id);
    return c.json({ ok: true });
  });
  adm.patch('/opcoes/:id/esgotado', async (c) => {
    const b = await corpo(c); const id = texto(c.req.param('id'), 40);
    await db(c).run('UPDATE opcoes SET esgotado = ?, esgotado_em = ? WHERE id = ?', [b.esgotado ? 1 : 0, b.esgotado ? diaHora().dia : null, id]);
    await auditar(c, b.esgotado ? 'esgotou' : 'voltou', 'opcao', id);
    return c.json({ ok: true });
  });
  adm.put('/pausa', async (c) => {
    const b = await corpo(c);
    const minutos = Math.min(720, Math.max(0, Number(b.minutos) || 0));
    await gravarConfig(db(c), { loja: { pausado: Boolean(b.pausado), pausa_motivo: texto(b.motivo, 120), pausa_ate: b.pausado && minutos ? new Date(Date.now() + minutos * 60000).toISOString() : '' } });
    await auditar(c, b.pausado ? 'pausou' : 'retomou', 'loja', null, { motivo: b.motivo, minutos });
    return c.json({ ok: true });
  });
  adm.get('/situacao', async (c) => {
    const cfg = await lerConfig(db(c));
    const n = await db(c).get("SELECT COUNT(*) AS n FROM pedidos WHERE status = 'novo'");
    return c.json({ ...situacao(cfg), pausado: pausada(cfg), pausa_motivo: cfg.loja.pausa_motivo, pausa_ate: cfg.loja.pausa_ate, novos: Number(n?.n || 0), agora: agora(), integracoes: integracoes(c.env), imprimir_ao_aceitar: cfg.loja.imprimir_ao_aceitar, pix_antecipado: Boolean(cfg.loja.pix_antecipado && String(cfg.loja.pix || '').trim()) });
  });

  /* ---------- admin: só dono ---------- */
  const dono = new Hono();
  dono.use('*', exigir('dono'));

  dono.post('/categorias', async (c) => {
    const b = await corpo(c);
    const id = uid();
    const n = await db(c).get('SELECT COUNT(*) AS n FROM categorias');
    await db(c).run('INSERT INTO categorias (id, nome, descricao, ordem, ativo) VALUES (?, ?, ?, ?, ?)', [id, texto(b.nome, 60) || 'Nova categoria', texto(b.descricao, 200) || null, Number(n.n), b.ativo === false ? 0 : 1]);
    await auditar(c, 'criou', 'categoria', id, b);
    return c.json({ id });
  });
  dono.put('/categorias/:id', async (c) => {
    const b = await corpo(c); const id = texto(c.req.param('id'), 40);
    await db(c).run('UPDATE categorias SET nome = ?, descricao = ?, ativo = ? WHERE id = ?', [texto(b.nome, 60), texto(b.descricao, 200) || null, b.ativo === false ? 0 : 1, id]);
    await auditar(c, 'editou', 'categoria', id, b);
    return c.json({ ok: true });
  });
  dono.delete('/categorias/:id', async (c) => {
    const id = texto(c.req.param('id'), 40);
    const n = await db(c).get('SELECT COUNT(*) AS n FROM produtos WHERE categoria_id = ?', [id]);
    if (Number(n.n)) return c.json({ erro: 'Tire os produtos da categoria antes de apagar.' }, 400);
    await db(c).run('DELETE FROM categorias WHERE id = ?', [id]);
    await auditar(c, 'apagou', 'categoria', id);
    return c.json({ ok: true });
  });

  async function gravarProduto(c, id, b) {
    const preco = dinheiro(b.preco);
    if (preco == null || preco < 0) throw new ErroPedido('Preço inválido.', 'preco');
    const promo = b.preco_promo ? dinheiro(b.preco_promo) : null;
    if (b.preco_promo && (promo == null || promo <= 0)) throw new ErroPedido('Promoção inválida.', 'preco_promo');
    const nome = texto(b.nome, 80);
    if (!nome) throw new ErroPedido('Nome do produto é obrigatório.', 'nome');
    if (!b.categoria_id || !(await db(c).get('SELECT id FROM categorias WHERE id = ?', [b.categoria_id]))) throw new ErroPedido('Escolha a categoria.', 'categoria_id');
    const existente = await db(c).get('SELECT * FROM produtos WHERE id = ?', [id]);
    const esgotado = b.esgotado === undefined ? (existente?.esgotado || 0) : (b.esgotado ? 1 : 0);
    const foto = texto(b.foto_url, 300) || null;
    const dias = b.dias === undefined ? (existente?.dias ?? null) : diasParaBanco(b.dias);
    const campos = [nome, texto(b.descricao, 300) || null, preco, promo, foto, texto(b.tag, 24) || null, b.ativo === false ? 0 : 1, esgotado, b.destaque ? 1 : 0, b.categoria_id, foto && b.foto_ilustrativa ? 1 : 0, dias];
    const ops = [];
    if (existente) ops.push(['UPDATE produtos SET nome = ?, descricao = ?, preco = ?, preco_promo = ?, foto_url = ?, tag = ?, ativo = ?, esgotado = ?, destaque = ?, categoria_id = ?, foto_ilustrativa = ?, dias = ? WHERE id = ?', [...campos, id]]);
    else {
      const n = await db(c).get('SELECT COUNT(*) AS n FROM produtos WHERE categoria_id = ?', [b.categoria_id]);
      ops.push(['INSERT INTO produtos (nome, descricao, preco, preco_promo, foto_url, tag, ativo, esgotado, destaque, categoria_id, foto_ilustrativa, dias, id, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [...campos, id, Number(n.n)]]);
    }
    // variações e opções: mantém ids (um cliente com o cardápio aberto continua válido), apaga só o que sumiu
    const vars = (Array.isArray(b.variacoes) ? b.variacoes : []).filter((v) => texto(v.nome, 40)).map((v, i) => ({ id: texto(v.id, 40) || uid(), nome: texto(v.nome, 40), preco: dinheiro(v.preco), ordem: i }));
    for (const v of vars) if (v.preco == null || v.preco <= 0) throw new ErroPedido(`Tamanho "${v.nome}" precisa de preço.`, 'variacoes');
    const varsAntigas = (await db(c).all('SELECT id FROM variacoes WHERE produto_id = ?', [id])).map((x) => x.id);
    ops.push(...varsAntigas.filter((vid) => !vars.some((v) => v.id === vid)).map((vid) => ['DELETE FROM variacoes WHERE id = ?', [vid]]));
    for (const v of vars) ops.push(varsAntigas.includes(v.id)
      ? ['UPDATE variacoes SET nome = ?, preco = ?, ordem = ? WHERE id = ?', [v.nome, v.preco, v.ordem, v.id]]
      : ['INSERT INTO variacoes (id, produto_id, nome, preco, ordem) VALUES (?, ?, ?, ?, ?)', [v.id, id, v.nome, v.preco, v.ordem]]);
    const grupos = (Array.isArray(b.grupos) ? b.grupos : []).filter((g) => texto(g.nome, 60)).map((g, gi) => ({
      id: texto(g.id, 40) || uid(), nome: texto(g.nome, 60), minimo: Math.max(0, Math.floor(Number(g.minimo)) || 0), maximo: Math.max(1, Math.floor(Number(g.maximo)) || 1), ordem: gi,
      opcoes: (Array.isArray(g.opcoes) ? g.opcoes : []).filter((o) => texto(o.nome, 60)).map((o, oi) => ({ id: texto(o.id, 40) || uid(), nome: texto(o.nome, 60), preco_extra: dinheiro(o.preco_extra) || 0, ordem: oi })),
    }));
    const gruposAntigos = await db(c).all('SELECT id FROM grupos_opcoes WHERE produto_id = ?', [id]);
    const opAntigas = gruposAntigos.length ? await db(c).all(`SELECT id, grupo_id FROM opcoes WHERE grupo_id IN (${gruposAntigos.map(() => '?').join(',')})`, gruposAntigos.map((g) => g.id)) : [];
    for (const g of gruposAntigos) if (!grupos.some((x) => x.id === g.id)) ops.push(['DELETE FROM opcoes WHERE grupo_id = ?', [g.id]], ['DELETE FROM grupos_opcoes WHERE id = ?', [g.id]]);
    for (const g of grupos) {
      ops.push(gruposAntigos.some((x) => x.id === g.id)
        ? ['UPDATE grupos_opcoes SET nome = ?, minimo = ?, maximo = ?, ordem = ? WHERE id = ?', [g.nome, g.minimo, g.maximo, g.ordem, g.id]]
        : ['INSERT INTO grupos_opcoes (id, produto_id, nome, minimo, maximo, ordem) VALUES (?, ?, ?, ?, ?, ?)', [g.id, id, g.nome, g.minimo, g.maximo, g.ordem]]);
      const antigasDoGrupo = opAntigas.filter((o) => o.grupo_id === g.id).map((o) => o.id);
      ops.push(...antigasDoGrupo.filter((oid) => !g.opcoes.some((o) => o.id === oid)).map((oid) => ['DELETE FROM opcoes WHERE id = ?', [oid]]));
      for (const o of g.opcoes) ops.push(antigasDoGrupo.includes(o.id)
        ? ['UPDATE opcoes SET nome = ?, preco_extra = ?, ordem = ? WHERE id = ?', [o.nome, o.preco_extra, o.ordem, o.id]]
        : ['INSERT INTO opcoes (id, grupo_id, nome, preco_extra, esgotado, ordem) VALUES (?, ?, ?, ?, 0, ?)', [o.id, g.id, o.nome, o.preco_extra, o.ordem]]);
    }
    await db(c).batch(ops);
  }
  dono.post('/produtos', async (c) => { const id = uid(); const b = await corpo(c); await gravarProduto(c, id, b); await auditar(c, 'criou', 'produto', id, { nome: b.nome, preco: b.preco }); return c.json({ id }); });
  dono.post('/produtos/reajuste', async (c) => {
    const b = await corpo(c);
    const pct = Number(b.percentual);
    if (!Number.isFinite(pct) || pct < -90 || pct > 300) throw new ErroPedido('Percentual entre -90 e 300.', 'percentual');
    const f = 1 + pct / 100;
    const w = b.categoria_id ? ' WHERE categoria_id = ?' : '';
    const p = b.categoria_id ? [b.categoria_id] : [];
    await db(c).batch([
      [`UPDATE produtos SET preco = ROUND(CAST(preco * ? AS NUMERIC), 2), preco_promo = CASE WHEN preco_promo IS NULL THEN NULL ELSE ROUND(CAST(preco_promo * ? AS NUMERIC), 2) END${w}`, [f, f, ...p]],
      [`UPDATE variacoes SET preco = ROUND(CAST(preco * ? AS NUMERIC), 2) WHERE produto_id IN (SELECT id FROM produtos${w})`, [f, ...p]],
    ]);
    await auditar(c, 'reajustou', 'produtos', b.categoria_id || 'todos', { percentual: pct });
    return c.json({ ok: true });
  });
  dono.put('/produtos/:id', async (c) => { const b = await corpo(c); const id = texto(c.req.param('id'), 40); await gravarProduto(c, id, b); await auditar(c, 'editou', 'produto', id, { nome: b.nome, preco: b.preco }); return c.json({ ok: true }); });
  dono.delete('/produtos/:id', async (c) => {
    const id = texto(c.req.param('id'), 40);
    const grupos = await db(c).all('SELECT id FROM grupos_opcoes WHERE produto_id = ?', [id]);
    await db(c).batch([...grupos.map((g) => ['DELETE FROM opcoes WHERE grupo_id = ?', [g.id]]), ['DELETE FROM grupos_opcoes WHERE produto_id = ?', [id]],
      ['DELETE FROM variacoes WHERE produto_id = ?', [id]], ['DELETE FROM produtos WHERE id = ?', [id]]]);
    await auditar(c, 'apagou', 'produto', id);
    return c.json({ ok: true });
  });
  dono.put('/ordem', async (c) => {
    const b = await corpo(c);
    const ops = [];
    (Array.isArray(b.categorias) ? b.categorias : []).forEach((id, i) => ops.push(['UPDATE categorias SET ordem = ? WHERE id = ?', [i, texto(id, 40)]]));
    (Array.isArray(b.produtos) ? b.produtos : []).forEach((id, i) => ops.push(['UPDATE produtos SET ordem = ? WHERE id = ?', [i, texto(id, 40)]]));
    await db(c).batch(ops);
    return c.json({ ok: true });
  });
  dono.post('/fotos', async (c) => {
    const mime = (c.req.header('content-type') || '').split(';')[0].trim();
    if (!/^image\/(webp|jpeg|png)$/.test(mime)) return c.json({ erro: 'Envie webp, jpeg ou png.' }, 400);
    const bytes = await c.req.arrayBuffer();
    if (bytes.byteLength > 900000) return c.json({ erro: 'Foto grande demais (máx. 900 KB).' }, 413);
    if (bytes.byteLength < 100) return c.json({ erro: 'Foto vazia.' }, 400);
    const id = uid();
    await db(c).run('INSERT INTO fotos (id, mime, bytes, criado_em) VALUES (?, ?, ?, ?)', [id, mime, new Uint8Array(bytes), agora()]);
    return c.json({ id, url: `/api/fotos/${id}` });
  });

  dono.get('/config', async (c) => c.json({ ...(await lerConfig(db(c))), padrao: PADRAO }));
  dono.put('/config', async (c) => {
    const b = await corpo(c);
    delete b.ia; // a IA só muda pela tela dela (PUT /api/admin/ia/config: versão + auditoria)
    delete b.avisos; // os avisos da equipe também (PUT /api/admin/avisos, com validação do grupo)
    const erros = validarConfig(b);
    if (erros.length) throw new ErroPedido(erros.join('; '), 'config');
    const cfg = await gravarConfig(db(c), b);
    await auditar(c, 'editou', 'config', null, Object.keys(b));
    return c.json(cfg);
  });

  dono.get('/bairros', async (c) => c.json(await db(c).all('SELECT * FROM bairros ORDER BY ordem, nome')));
  dono.put('/bairros', async (c) => {
    const lista = await corpoLista(c);
    if (!lista) return c.json({ erro: 'Envie a lista.' }, 400);
    const limpos = lista.filter((b) => texto(b.nome, 60)).map((b, i) => ({ id: texto(b.id, 40) || uid(), nome: texto(b.nome, 60), taxa: dinheiro(b.taxa) ?? 0, ativo: b.ativo === false ? 0 : 1, ordem: i }));
    const antigos = (await db(c).all('SELECT id FROM bairros')).map((x) => x.id);
    const ops = antigos.filter((id) => !limpos.some((b) => b.id === id)).map((id) => ['DELETE FROM bairros WHERE id = ?', [id]]);
    for (const b of limpos) ops.push(antigos.includes(b.id)
      ? ['UPDATE bairros SET nome = ?, taxa = ?, ativo = ?, ordem = ? WHERE id = ?', [b.nome, b.taxa, b.ativo, b.ordem, b.id]]
      : ['INSERT INTO bairros (id, nome, taxa, ativo, ordem) VALUES (?, ?, ?, ?, ?)', [b.id, b.nome, b.taxa, b.ativo, b.ordem]]);
    await db(c).batch(ops);
    await auditar(c, 'editou', 'bairros', null, limpos.length);
    return c.json({ ok: true });
  });

  dono.get('/cupons', async (c) => c.json(await db(c).all('SELECT * FROM cupons ORDER BY ativo DESC, codigo')));
  const cupomCampos = (b) => {
    const tipo = ['percentual', 'valor', 'brinde'].includes(b.tipo) ? b.tipo : 'brinde';
    let valor = dinheiro(b.valor) || 0;
    if (tipo === 'percentual' && (valor <= 0 || valor > 100)) throw new ErroPedido('Percentual entre 1 e 100.', 'valor');
    if (tipo === 'valor' && valor <= 0) throw new ErroPedido('Informe o valor do desconto.', 'valor');
    if (tipo === 'brinde' && !texto(b.brinde_texto, 80)) throw new ErroPedido('Descreva o brinde.', 'brinde_texto');
    return [texto(b.codigo, 20).toUpperCase().replace(/[^A-Z0-9]/g, ''), tipo, valor, texto(b.brinde_texto, 80) || null, dinheiro(b.minimo) || 0, b.so_primeiro_pedido ? 1 : 0,
      texto(b.origem_restrita, 20) || null, /^\d{4}-\d{2}-\d{2}$/.test(b.validade || '') ? b.validade : null, b.limite_usos ? Math.max(1, Math.floor(Number(b.limite_usos))) : null, b.ativo === false ? 0 : 1];
  };
  dono.post('/cupons', async (c) => {
    const b = await corpo(c); const v = cupomCampos(b);
    if (!v[0]) return c.json({ erro: 'Código do cupom é obrigatório.' }, 400);
    if (await db(c).get('SELECT id FROM cupons WHERE codigo = ?', [v[0]])) return c.json({ erro: 'Já existe um cupom com esse código.' }, 400);
    const id = uid();
    await db(c).run('INSERT INTO cupons (codigo, tipo, valor, brinde_texto, minimo, so_primeiro_pedido, origem_restrita, validade, limite_usos, ativo, id, usos) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)', [...v, id]);
    await auditar(c, 'criou', 'cupom', id, b);
    return c.json({ id, codigo: v[0] });
  });
  dono.put('/cupons/:id', async (c) => {
    const b = await corpo(c); const v = cupomCampos(b); const id = texto(c.req.param('id'), 40);
    if (!v[0]) return c.json({ erro: 'Código do cupom é obrigatório.' }, 400);
    await db(c).run('UPDATE cupons SET codigo = ?, tipo = ?, valor = ?, brinde_texto = ?, minimo = ?, so_primeiro_pedido = ?, origem_restrita = ?, validade = ?, limite_usos = ?, ativo = ? WHERE id = ?', [...v, id]);
    await auditar(c, 'editou', 'cupom', id, b);
    return c.json({ ok: true });
  });
  dono.delete('/cupons/:id', async (c) => { const id = texto(c.req.param('id'), 40); await db(c).run('DELETE FROM cupons WHERE id = ?', [id]); await auditar(c, 'apagou', 'cupom', id); return c.json({ ok: true }); });

  dono.get('/clientes', async (c) => {
    const q = texto(c.req.query('q'), 40).toLowerCase();
    const s = q ? `%${q}%` : null;
    const lista = await db(c).all(`SELECT * FROM clientes ${s ? 'WHERE LOWER(nome) LIKE ? OR telefone LIKE ?' : ''} ORDER BY ultimo_pedido_em DESC LIMIT 500`, s ? [s, s] : []);
    return c.json(lista.map((x) => ({ ...x, telefone_bonito: telBonito(x.telefone) })));
  });
  dono.get('/clientes.csv', async (c) => {
    const lista = await db(c).all('SELECT * FROM clientes ORDER BY ultimo_pedido_em DESC');
    const txt = csv(lista.map((x) => ({ ...x, telefone_bonito: telBonito(x.telefone), opt_in: x.opt_in_transmissao ? 'sim' : 'não' })),
      ['nome', 'telefone', 'telefone_bonito', 'bairro', 'pedidos', 'total_gasto', 'carimbos', 'primeiro_pedido_em', 'ultimo_pedido_em', 'origem_primeira', 'opt_in']);
    return new Response(txt, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="clientes-mineirao.csv"', 'cache-control': 'no-store' } });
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
    if (!tel) return c.json({ erro: 'Telefone inválido' }, 400);
    const b = await corpo(c);
    const sets = [], vals = [];
    if (b.obs_interna !== undefined) { sets.push('obs_interna = ?'); vals.push(texto(b.obs_interna, 500) || null); }
    if (b.opt_in_transmissao !== undefined) { sets.push('opt_in_transmissao = ?'); vals.push(b.opt_in_transmissao ? 1 : 0); }
    if (b.carimbos !== undefined) { sets.push('carimbos = ?'); vals.push(Math.max(0, Math.floor(Number(b.carimbos)) || 0)); }
    if (b.nome) { sets.push('nome = ?'); vals.push(texto(b.nome, 80)); }
    if (sets.length) { vals.push(tel); await db(c).run(`UPDATE clientes SET ${sets.join(', ')} WHERE telefone = ?`, vals); }
    await auditar(c, 'editou', 'cliente', tel, Object.keys(b));
    return c.json({ ok: true });
  });

  const periodoDe = (c) => { const hoje = diaHora().dia; return [texto(c.req.query('de'), 10) || somarDias(hoje, -29), texto(c.req.query('ate'), 10) || hoje]; };
  dono.get('/relatorios', async (c) => { const [de, ate] = periodoDe(c); return c.json(await relatorio(db(c), de, ate)); });
  dono.get('/relatorios.csv', async (c) => {
    const [de, ate] = periodoDe(c);
    const { periodoValido } = await import('./relatorios.js'); periodoValido(de, ate);
    const pedidos = await db(c).all('SELECT * FROM pedidos WHERE dia >= ? AND dia <= ? ORDER BY criado_em', [de, ate]);
    const itens = await itensDe(db(c), pedidos.map((p) => p.id));
    const linhas = pedidos.map((p) => ({ ...p, cancelado_tipo: p.status === 'cancelado' ? MOTIVOS_CANCELAMENTO[p.cancelado_tipo] || '' : '', cancelado_etapa: STATUS_NOME[p.cancelado_etapa] || '', telefone: telBonito(p.cliente_tel), itens: (itens[p.id] || []).map((i) => `${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}`).join(' | ') }));
    const txt = csv(linhas, ['codigo', 'dia', 'hora', 'status', 'modo', 'nome', 'telefone', 'bairro', 'itens', 'subtotal', 'desconto', 'taxa', 'total', 'pagamento', 'cupom', 'origem', 'entregador', 'cancelado_tipo', 'cancelado_motivo', 'cancelado_por', 'cancelado_etapa']);
    return new Response(txt, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="pedidos-${de}-a-${ate}.csv"`, 'cache-control': 'no-store' } });
  });
  dono.get('/fechamento', async (c) => c.json(await fechamento(db(c), texto(c.req.query('dia'), 10) || diaHora().dia)));

  dono.get('/usuarios', async (c) => c.json(await db(c).all('SELECT id, nome, email, papel, ativo, criado_em FROM usuarios ORDER BY criado_em')));
  dono.post('/usuarios', async (c) => {
    const b = await corpo(c);
    const email = texto(b.email, 120).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ erro: 'E-mail inválido.' }, 400);
    if (String(b.senha || '').length < 6) return c.json({ erro: 'Senha com pelo menos 6 caracteres.' }, 400);
    if (await db(c).get('SELECT id FROM usuarios WHERE email = ?', [email])) return c.json({ erro: 'Já existe usuário com esse e-mail.' }, 400);
    const id = uid();
    await db(c).run('INSERT INTO usuarios (id, nome, email, senha_hash, papel, ativo, criado_em) VALUES (?, ?, ?, ?, ?, 1, ?)', [id, texto(b.nome, 60) || email, email, await hashSenha(String(b.senha)), b.papel === 'dono' ? 'dono' : 'equipe', agora()]);
    await auditar(c, 'criou', 'usuario', id, { email, papel: b.papel });
    return c.json({ id });
  });
  dono.patch('/usuarios/:id', async (c) => {
    const b = await corpo(c); const id = texto(c.req.param('id'), 40);
    const alvo = await db(c).get('SELECT * FROM usuarios WHERE id = ?', [id]);
    if (!alvo) return c.json({ erro: 'Usuário não encontrado' }, 404);
    const sets = [], vals = [];
    const perdeDono = alvo.papel === 'dono' && alvo.ativo && ((b.papel && b.papel !== 'dono') || b.ativo === false);
    if (perdeDono) {
      const n = await db(c).get("SELECT COUNT(*) AS n FROM usuarios WHERE papel = 'dono' AND ativo = 1 AND id <> ?", [id]);
      if (!Number(n.n)) return c.json({ erro: 'Precisa ficar pelo menos uma dona ativa.' }, 400);
    }
    if (b.nome) { sets.push('nome = ?'); vals.push(texto(b.nome, 60)); }
    if (b.papel) { sets.push('papel = ?'); vals.push(b.papel === 'dono' ? 'dono' : 'equipe'); }
    if (b.ativo !== undefined) { if (id === c.get('usuario').id && !b.ativo) return c.json({ erro: 'Você não pode se desativar.' }, 400); sets.push('ativo = ?'); vals.push(b.ativo ? 1 : 0); }
    if (b.senha) { if (String(b.senha).length < 6) return c.json({ erro: 'Senha com pelo menos 6 caracteres.' }, 400); sets.push('senha_hash = ?'); vals.push(await hashSenha(String(b.senha))); }
    if (sets.length) { vals.push(id); await db(c).run(`UPDATE usuarios SET ${sets.join(', ')} WHERE id = ?`, vals); }
    if (b.senha || b.ativo === false) await db(c).run('DELETE FROM sessoes WHERE usuario_id = ?', [id]);
    await auditar(c, 'editou', 'usuario', id, { campos: Object.keys(b) });
    return c.json({ ok: true });
  });

  // conexão do número do restaurante na Evolution (tela WhatsApp): api/whatsapp.js
  dono.route('/whatsapp', rotasWhatsapp());
  dono.route('/avisos', rotasAvisos({ auditar }));

  dono.get('/integracoes', async (c) => {
    let host = null; try { host = c.env?.EVOLUTION_URL ? new URL(c.env.EVOLUTION_URL).host : null; } catch {}
    return c.json({ ...integracoes(c.env), evolution_host: host, webhook: Boolean(c.env?.WEBHOOK_URL), webhook_assinado: Boolean(c.env?.WEBHOOK_SECRET) });
  });
  dono.post('/integracoes/teste', async (c) => {
    const b = await corpo(c);
    const tel = normalizarTel(b.telefone);
    if (!tel) return c.json({ erro: 'Telefone inválido' }, 400);
    const cfg = await lerConfig(db(c));
    const falso = { id: 'teste', codigo: 'MN-TESTE', token: 'teste', nome: 'Teste', cliente_tel: tel, modo: 'retirada', total: 30, taxa: 0, desconto: 0, pagamento: 'Pix', status: 'preparando', criado_em: agora() };
    const itens = [{ qtd: 1, nome: 'Marmita M', total: 30 }];
    if (!whatsappAutomatico(c.env)) return c.json({ whatsapp: 'indisponivel', mensagem: montarMensagem(cfg, falso, itens, 'confirmacao', { base: baseUrl(c) }) });
    const status = await notificar(c.env, { batch: async () => {} }, cfg, falso, itens, 'confirmacao', { base: baseUrl(c) });
    return c.json({ whatsapp: status });
  });
  // links assinados das mesas para os QR codes
  dono.get('/mesas', async (c) => {
    const n = Math.min(80, Math.max(0, Math.floor(Number(c.req.query('n'))) || 0));
    const cfg = await lerConfig(db(c));
    const base = (cfg.loja.url_cardapio || baseUrl(c) + '/cardapio/').replace(/\/?$/, '/');
    const mesas = [];
    for (let i = 1; i <= n; i++) mesas.push({ mesa: String(i), url: `${base}?origem=mesa&mesa=${i}&k=${await assinaturaMesa(c, String(i))}` });
    return c.json({ base, mesas });
  });
  dono.get('/auditoria', async (c) => {
    const lista = await db(c).all('SELECT a.*, u.nome AS usuario FROM auditoria a LEFT JOIN usuarios u ON u.id = a.usuario_id ORDER BY a.criado_em DESC LIMIT 200');
    return c.json(lista);
  });
  dono.get('/exportar', async (c) => {
    const out = { exportado_em: agora(), versao: 2 };
    for (const t of TABELAS) out[t] = await db(c).all(`SELECT * FROM ${t}`);
    out.usuarios = out.usuarios.map(({ senha_hash, ...u }) => u);
    out.fotos = out.fotos.map((f) => ({ ...f, bytes: base64(bytesDe(f.bytes)) }));
    return new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="mineirao-${diaHora().dia}.json"`, 'cache-control': 'no-store' } });
  });

  // atendente de IA do WhatsApp (api/ia/): conversas e pausa para todos; ajustes, teste, uso e eventos só a dona
  adm.route('/ia', rotasIaAdmin({ auditar }));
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
    const p = await db(c).get('SELECT * FROM pedidos WHERE codigo = ?', [texto(c.req.param('codigo'), 12).toUpperCase()]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    const itens = (await itensDe(db(c), [p.id]))[p.id] || [];
    const eventos = await db(c).all('SELECT tipo, dados, criado_em FROM eventos WHERE pedido_id = ? ORDER BY criado_em', [p.id]);
    const cfg = await lerConfig(db(c));
    return c.json({ ...p, status_nome: STATUS_NOME[p.status], itens, eventos, acompanhar: linkAcompanhar(cfg, p, baseUrl(c)) });
  });
  v1.post('/pedidos/:codigo/status', async (c) => {
    const b = await corpo(c);
    const p = await db(c).get('SELECT * FROM pedidos WHERE codigo = ?', [texto(c.req.param('codigo'), 12).toUpperCase()]);
    if (!p) return c.json({ erro: 'Pedido não encontrado' }, 404);
    c.set('usuario', { id: 'api', nome: texto(b.por, 40) || 'Integração', papel: 'equipe' });
    await mudarStatus(c, p, String(b.status || ''), { motivo: b.motivo, tipo: b.tipo, previsao_min: b.previsao_min, taxa: b.taxa });
    return c.json({ ok: true });
  });
  v1.get('/clientes/:tel', async (c) => {
    const tel = normalizarTel(c.req.param('tel'));
    const cli = tel && (await db(c).get('SELECT * FROM clientes WHERE telefone = ?', [tel]));
    if (!cli) return c.json({ erro: 'Cliente não encontrado' }, 404);
    const { obs_interna, ...publico } = cli;
    return c.json(publico);
  });
  // IA do WhatsApp: cada passo do ciclo do n8n (api/ia/rotas.js) e o proxy de LLM (credencial mineirao-llm)
  v1.route('/ia', rotasIaV1());
  v1.route('/llm', rotasLlm());
  app.route('/v1', v1);

  return app;
}

function base64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
  return btoa(s);
}

export const app = criarApp();
