// Regras do pedido: validação no servidor (preços, disponibilidade, horário, bairro, cupom, clube)
// e gravação. Independente de host.
import { agora, arred, diaHora, normalizarTel, uid } from './util.js';
import { situacao } from './config.js';

export class ErroPedido extends Error { constructor(msg, campo) { super(msg); this.campo = campo; } }

/** Carrega o cardápio inteiro (produtos com variações e opções) indexado por id. */
export async function carregarCatalogo(db, { incluirInativos = false } = {}) {
  const w = incluirInativos ? '' : ' WHERE ativo = 1';
  const [categorias, produtos, variacoes, grupos, opcoes] = await Promise.all([
    db.all(`SELECT * FROM categorias${w} ORDER BY ordem, nome`),
    db.all(`SELECT * FROM produtos${w} ORDER BY ordem, nome`),
    db.all('SELECT * FROM variacoes ORDER BY ordem'),
    db.all('SELECT * FROM grupos_opcoes ORDER BY ordem'),
    db.all('SELECT * FROM opcoes ORDER BY ordem'),
  ]);
  const porProduto = (lista) => lista.reduce((m, x) => ((m[x.produto_id] ||= []).push(x), m), {});
  const opPorGrupo = opcoes.reduce((m, o) => ((m[o.grupo_id] ||= []).push(o), m), {});
  const vars = porProduto(variacoes), grs = porProduto(grupos);
  for (const p of produtos) {
    p.variacoes = vars[p.id] || [];
    p.grupos = (grs[p.id] || []).map((g) => ({ ...g, opcoes: opPorGrupo[g.id] || [] }));
  }
  const catIds = new Set(categorias.map((c) => c.id));
  for (const c of categorias) c.produtos = produtos.filter((p) => p.categoria_id === c.id);
  return { categorias, produtos: produtos.filter((p) => catIds.has(p.categoria_id)), porId: Object.fromEntries(produtos.map((p) => [p.id, p])) };
}

export async function validarCupom(db, cfg, { codigo, telefone, subtotal, origem }) {
  const cod = String(codigo || '').trim().toUpperCase();
  if (!cod) return null;
  const c = await db.get('SELECT * FROM cupons WHERE codigo = ?', [cod]);
  if (!c || !c.ativo) throw new ErroPedido('Cupom não encontrado.', 'cupom');
  const hoje = diaHora().dia;
  if (c.validade && c.validade < hoje) throw new ErroPedido('Esse cupom venceu.', 'cupom');
  if (c.limite_usos && c.usos >= c.limite_usos) throw new ErroPedido('Esse cupom esgotou.', 'cupom');
  if (subtotal < c.minimo) throw new ErroPedido(`Esse cupom vale a partir de R$ ${c.minimo.toFixed(2).replace('.', ',')}.`, 'cupom');
  if (c.origem_restrita && c.origem_restrita !== (origem || '')) throw new ErroPedido('Esse cupom é de outro canal.', 'cupom');
  if (c.so_primeiro_pedido) {
    const tel = normalizarTel(telefone);
    if (!tel) throw new ErroPedido('Informe o telefone para usar o cupom.', 'telefone');
    const cli = await db.get('SELECT pedidos FROM clientes WHERE telefone = ?', [tel]);
    if (cli && cli.pedidos > 0) throw new ErroPedido('Esse cupom é só para o primeiro pedido.', 'cupom');
  }
  const desconto = c.tipo === 'percentual' ? arred(subtotal * c.valor / 100) : c.tipo === 'valor' ? Math.min(arred(c.valor), subtotal) : 0;
  return { codigo: cod, tipo: c.tipo, desconto, brinde: c.tipo === 'brinde' ? c.brinde_texto : null,
    msg: c.tipo === 'brinde' ? `Cupom aplicado: ${c.brinde_texto} 🎁` : `Cupom aplicado: desconto de R$ ${desconto.toFixed(2).replace('.', ',')}` };
}

/** Calcula os itens do pedido a partir do catálogo (preço sempre do servidor). */
export function calcularItens(cat, itens) {
  if (!Array.isArray(itens) || !itens.length) throw new ErroPedido('Seu pedido está vazio.', 'itens');
  const saida = [];
  for (const it of itens) {
    const p = cat.porId[it.produto_id];
    if (!p || !p.ativo) throw new ErroPedido('Um item do pedido não está mais no cardápio.', 'itens');
    if (p.esgotado) throw new ErroPedido(`${p.nome} esgotou hoje. Tire do pedido pra continuar.`, 'itens');
    const qtd = Math.max(1, Math.min(50, Number(it.qtd) || 1));
    let preco = p.preco_promo != null && p.preco_promo > 0 ? p.preco_promo : p.preco;
    let variacao = null;
    if (p.variacoes.length) {
      const v = p.variacoes.find((x) => x.id === it.variacao_id);
      if (!v) throw new ErroPedido(`Escolha o tamanho de ${p.nome}.`, 'itens');
      preco = v.preco; variacao = v.nome;
    }
    const escolhidas = [];
    for (const g of p.grupos) {
      const ids = (it.opcoes || []).filter((id) => g.opcoes.some((o) => o.id === id));
      if (ids.length < g.minimo) throw new ErroPedido(`${p.nome}: escolha ${g.nome.toLowerCase()}.`, 'itens');
      if (ids.length > g.maximo) throw new ErroPedido(`${p.nome}: no máximo ${g.maximo} em ${g.nome.toLowerCase()}.`, 'itens');
      for (const id of ids) {
        const o = g.opcoes.find((x) => x.id === id);
        if (o.esgotado) throw new ErroPedido(`${o.nome} esgotou hoje.`, 'itens');
        escolhidas.push({ nome: o.nome, preco_extra: o.preco_extra });
        preco += o.preco_extra;
      }
    }
    preco = arred(preco);
    saida.push({ produto_id: p.id, nome: p.nome, variacao, opcoes: escolhidas, qtd, preco_unit: preco, total: arred(preco * qtd) });
  }
  return saida;
}

/** Valida e grava o pedido. Devolve {pedido, itens, cliente}. */
export async function criarPedido(db, cfg, body) {
  const sit = situacao(cfg);
  if (!sit.aberto) throw new ErroPedido(sit.texto, 'horario');

  const nome = String(body.nome || '').trim().slice(0, 80);
  if (nome.length < 2) throw new ErroPedido('Coloca seu nome.', 'nome');
  const tel = normalizarTel(body.telefone);
  if (!tel) throw new ErroPedido('Coloca um WhatsApp válido com DDD.', 'telefone');
  const modo = String(body.modo || '');
  if (!cfg.loja.modos.includes(modo)) throw new ErroPedido('Escolha entrega, retirada ou mesa.', 'modo');
  const pagamento = String(body.pagamento || '');
  if (!cfg.loja.pagamentos.includes(pagamento)) throw new ErroPedido('Escolha a forma de pagamento.', 'pagamento');

  const cat = await carregarCatalogo(db);
  const itens = calcularItens(cat, body.itens);
  const subtotal = arred(itens.reduce((s, i) => s + i.total, 0));
  if (subtotal < (cfg.loja.pedido_minimo || 0)) throw new ErroPedido(`Pedido mínimo de R$ ${cfg.loja.pedido_minimo.toFixed(2).replace('.', ',')}.`, 'itens');

  let taxa = 0, bairro = null, endereco = null, mesa = null;
  if (modo === 'entrega') {
    const b = body.bairro_id && (await db.get('SELECT * FROM bairros WHERE id = ? AND ativo = 1', [body.bairro_id]));
    if (!b) throw new ErroPedido('Escolha o bairro da entrega.', 'bairro');
    taxa = arred(b.taxa); bairro = b.nome;
    endereco = String(body.endereco || '').trim().slice(0, 200);
    if (endereco.length < 5) throw new ErroPedido('Coloca o endereço com número.', 'endereco');
  } else if (modo === 'mesa') {
    mesa = String(body.mesa || '').trim().slice(0, 10);
    if (!mesa) throw new ErroPedido('Qual é a mesa?', 'mesa');
  }

  const cliente = (await db.get('SELECT * FROM clientes WHERE telefone = ?', [tel])) || null;
  const cupom = await validarCupom(db, cfg, { codigo: body.cupom, telefone: tel, subtotal, origem: body.origem });
  let desconto = cupom?.desconto || 0;
  let brinde = cupom?.brinde || null;

  // Clube Trem Bão: no pedido em que o cliente já tem a meta de carimbos, o prêmio vai junto e zera.
  let carimbos = cliente?.carimbos || 0, resgates = cliente?.resgates || 0;
  if (cfg.clube.ativo) {
    if (carimbos >= cfg.clube.meta) { brinde = [brinde, `Clube Trem Bão: ${cfg.clube.premio}`].filter(Boolean).join(' + '); carimbos = 0; resgates++; }
    else carimbos++;
  }

  const total = arred(subtotal - desconto + taxa);
  const troco = pagamento === 'Dinheiro' && body.troco_para ? arred(String(body.troco_para).replace(',', '.')) : null;
  if (troco != null && troco < total) throw new ErroPedido('O troco precisa ser maior que o total.', 'troco_para');

  const ultimo = await db.get('SELECT MAX(numero) AS n FROM pedidos');
  const numero = (ultimo?.n || 0) + 1;
  const { dia, hora } = diaHora();
  const criado = agora();
  const pedido = {
    id: uid(), numero, codigo: 'MN-' + String(numero).padStart(4, '0'), status: 'novo', modo, mesa, cliente_tel: tel, nome,
    endereco, bairro, taxa, subtotal, desconto, total, pagamento, troco_para: troco, obs: String(body.obs || '').trim().slice(0, 300) || null,
    cupom: cupom?.codigo || null, brinde, origem: limpar(body.origem), origem_primeira: limpar(body.origem_primeira) || limpar(body.origem),
    criado_em: criado, dia, hora, whatsapp_status: 'pendente',
  };
  const ops = [
    [`INSERT INTO pedidos (id, numero, codigo, status, modo, mesa, cliente_tel, nome, endereco, bairro, taxa, subtotal, desconto, total, pagamento, troco_para, obs, cupom, brinde, origem, origem_primeira, criado_em, dia, hora, whatsapp_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [pedido.id, numero, pedido.codigo, 'novo', modo, mesa, tel, nome, endereco, bairro, taxa, subtotal, desconto, total, pagamento, troco, pedido.obs, pedido.cupom, brinde, pedido.origem, pedido.origem_primeira, criado, dia, hora, 'pendente']],
    ...itens.map((i) => ['INSERT INTO pedido_itens (id, pedido_id, produto_id, nome, variacao, opcoes, qtd, preco_unit, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [uid(), pedido.id, i.produto_id, i.nome, i.variacao, JSON.stringify(i.opcoes), i.qtd, i.preco_unit, i.total]]),
    ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), pedido.id, 'criado', JSON.stringify({ origem: pedido.origem }), criado]],
  ];
  if (cliente) {
    ops.push(['UPDATE clientes SET nome = ?, bairro = COALESCE(?, bairro), endereco = COALESCE(?, endereco), pedidos = pedidos + 1, total_gasto = total_gasto + ?, carimbos = ?, resgates = ?, ultimo_pedido_em = ? WHERE telefone = ?',
      [nome, bairro, endereco, total, carimbos, resgates, criado, tel]]);
  } else {
    ops.push(['INSERT INTO clientes (telefone, nome, bairro, endereco, pedidos, total_gasto, carimbos, resgates, primeiro_pedido_em, ultimo_pedido_em, origem_primeira) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)',
      [tel, nome, bairro, endereco, total, carimbos, resgates, criado, criado, pedido.origem_primeira]]);
  }
  if (cupom) ops.push(['UPDATE cupons SET usos = usos + 1 WHERE codigo = ?', [cupom.codigo]]);
  await db.batch(ops);
  return { pedido, itens: itens.map((i) => ({ ...i, opcoes: JSON.stringify(i.opcoes) })), novoCliente: !cliente, carimbos };
}

const limpar = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 20) || null;

export async function itensDe(db, pedidoIds) {
  if (!pedidoIds.length) return {};
  const out = {};
  for (let i = 0; i < pedidoIds.length; i += 90) {
    const fatia = pedidoIds.slice(i, i + 90);
    const linhas = await db.all(`SELECT * FROM pedido_itens WHERE pedido_id IN (${fatia.map(() => '?').join(',')})`, fatia);
    for (const l of linhas) (out[l.pedido_id] ||= []).push(l);
  }
  return out;
}
