// Regras do pedido: validação no servidor (preços, disponibilidade, horário, bairro, cupom, clube)
// e gravação atômica. Independente de host.
import { ErroPedido, agora, arred, diaHora, diasDe, diasTexto, dinheiro, normalizarTel, texto, tokenAleatorio, uid, vendeNoDia, ABERTOS } from './util.js';
import { situacao } from './config.js';
import { cotarEntrega, normalizarCep } from './entrega.js';

export { ErroPedido };

/** Volta ao cardápio o que foi marcado "esgotou hoje" em dias anteriores. */
export async function resetarEsgotados(db) {
  const hoje = diaHora().dia;
  await db.batch([
    ['UPDATE produtos SET esgotado = 0, esgotado_em = NULL WHERE esgotado = 1 AND esgotado_em IS NOT NULL AND esgotado_em < ?', [hoje]],
    ['UPDATE opcoes SET esgotado = 0, esgotado_em = NULL WHERE esgotado = 1 AND esgotado_em IS NOT NULL AND esgotado_em < ?', [hoje]],
  ]);
}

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
    p.dias = diasDe(p.dias);
    p.variacoes = vars[p.id] || [];
    p.grupos = (grs[p.id] || []).map((g) => ({ ...g, opcoes: opPorGrupo[g.id] || [] }));
  }
  const catIds = new Set(categorias.map((c) => c.id));
  const visiveis = produtos.filter((p) => catIds.has(p.categoria_id));
  for (const c of categorias) c.produtos = produtos.filter((p) => p.categoria_id === c.id);
  return { categorias, produtos: visiveis, porId: Object.fromEntries(visiveis.map((p) => [p.id, p])) };
}

export async function validarCupom(db, cfg, { codigo, telefone, subtotal, origem }) {
  const cod = texto(codigo, 20).toUpperCase();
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
  const pct = Math.min(100, Math.max(0, c.valor));
  const desconto = c.tipo === 'percentual' ? arred(subtotal * pct / 100) : c.tipo === 'valor' ? Math.min(arred(c.valor), subtotal) : 0;
  return { codigo: cod, tipo: c.tipo, valor: c.valor, minimo: c.minimo, desconto, brinde: c.tipo === 'brinde' ? c.brinde_texto : null,
    msg: c.tipo === 'brinde' ? `Cupom aplicado: ${c.brinde_texto} 🎁` : `Cupom aplicado: desconto de R$ ${desconto.toFixed(2).replace('.', ',')}` };
}

/** Calcula os itens do pedido a partir do catálogo (preço sempre do servidor). */
/** `semana` (0 = domingo): confere os dias de venda do produto; sem ela (equipe acrescentando item), vale qualquer dia. */
export function calcularItens(cat, itens, { semana = null } = {}) {
  if (!Array.isArray(itens) || !itens.length) throw new ErroPedido('Seu pedido está vazio.', 'itens');
  if (itens.length > 50) throw new ErroPedido('Pedido grande demais. Divida em dois.', 'itens');
  const saida = [];
  for (const it of itens) {
    if (!it || typeof it !== 'object') throw new ErroPedido('Item inválido.', 'itens');
    const p = cat.porId[it.produto_id];
    if (!p || !p.ativo) throw new ErroPedido('Um item do pedido não está mais no cardápio.', 'itens');
    if (p.esgotado) throw new ErroPedido(`${p.nome} esgotou hoje. Tire do pedido pra continuar.`, 'itens');
    if (semana != null && !vendeNoDia(p, semana)) throw new ErroPedido(`${p.nome} só sai ${diasTexto(p.dias)}. Tire do pedido pra continuar.`, 'itens');
    const qtd = Math.max(1, Math.min(50, Math.floor(Number(it.qtd)) || 1));
    let preco = p.preco_promo != null && p.preco_promo > 0 ? p.preco_promo : p.preco;
    let variacao = null;
    if (p.variacoes.length) {
      const v = p.variacoes.find((x) => x.id === it.variacao_id);
      if (!v) throw new ErroPedido(`Escolha o tamanho de ${p.nome}.`, 'itens');
      preco = v.preco; variacao = v.nome;
    }
    const escolhidas = [];
    const pedidas = Array.isArray(it.opcoes) ? it.opcoes.map(String) : [];
    for (const g of p.grupos) {
      const ids = pedidas.filter((id) => g.opcoes.some((o) => o.id === id));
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
    // observação do item ("sem macarrão"), escrita pelo cliente na folha do produto
    const obs = texto(it.obs, 140).replace(/\s+/g, ' ') || null;
    saida.push({ produto_id: p.id, nome: p.nome, variacao, opcoes: escolhidas, obs, qtd, preco_unit: preco, total: arred(preco * qtd) });
  }
  return saida;
}

/**
 * Valida e grava o pedido. opts: ignorarHorario, statusInicial, usuarioId, semTelefone (mesa assinada ou balcão),
 * mesaOk (assinatura do QR conferida). Devolve {pedido, itens, carimbos, repetido}.
 */
export async function criarPedido(db, cfg, body, opts = {}) {
  const idem = texto(body.idem, 40) || null;
  if (idem) {
    const antigo = await db.get('SELECT * FROM pedidos WHERE idem = ?', [idem]);
    if (antigo) return { pedido: antigo, itens: (await itensDe(db, [antigo.id]))[antigo.id] || [], carimbos: null, repetido: true };
  }
  if (!opts.ignorarHorario) {
    const sit = situacao(cfg);
    if (!sit.aberto) throw new ErroPedido(sit.texto, 'horario');
  }
  const nome = texto(body.nome, 80);
  if (nome.length < 2) throw new ErroPedido('Coloca seu nome.', 'nome');
  const modo = String(body.modo || '');
  if (!cfg.loja.modos.includes(modo) && !opts.ignorarHorario) throw new ErroPedido('Escolha entrega, retirada ou mesa.', 'modo');
  if (!['entrega', 'retirada', 'mesa'].includes(modo)) throw new ErroPedido('Escolha entrega, retirada ou mesa.', 'modo');
  if (modo === 'mesa' && !opts.mesaOk && !opts.ignorarHorario) throw new ErroPedido('Pedido na mesa só pelo QR code da mesa.', 'mesa');
  const tel = normalizarTel(body.telefone);
  if (!tel && !(opts.semTelefone && (modo === 'mesa' || opts.ignorarHorario))) throw new ErroPedido('Coloca um WhatsApp válido com DDD.', 'telefone');
  if (body.telefone && !tel) throw new ErroPedido('Coloca um WhatsApp válido com DDD.', 'telefone');
  const pagamento = String(body.pagamento || '');
  if (!cfg.loja.pagamentos.includes(pagamento) && !(opts.ignorarHorario && pagamento)) throw new ErroPedido('Escolha a forma de pagamento.', 'pagamento');

  const cat = await carregarCatalogo(db);
  const itens = calcularItens(cat, body.itens, { semana: opts.ignorarHorario ? null : diaHora().semana });
  const subtotal = arred(itens.reduce((s, i) => s + i.total, 0));
  if (modo === 'entrega' && subtotal < (cfg.loja.pedido_minimo || 0) && !opts.ignorarHorario) throw new ErroPedido(`Pedido mínimo de R$ ${Number(cfg.loja.pedido_minimo).toFixed(2).replace('.', ',')}.`, 'itens');

  let taxa = 0, bairro = null, endereco = null, mesa = null, complemento = null, referencia = null, cep = null, distancia = null, taxaPendente = 0;
  if (modo === 'entrega') {
    const cepInformado = normalizarCep(body.cep);
    if (cepInformado && cfg.entrega.por_distancia && !body.bairro_id) {
      // taxa pela distância (api/entrega.js): o servidor refaz a conta, nunca confia na taxa que veio do navegador
      const q = await cotarEntrega(db, cfg, cepInformado);
      if (!q.ok) throw new ErroPedido(q.erro, 'cep');
      if (q.fora_da_area) throw new ErroPedido(q.motivo_fora || 'Esse endereço fica fora da nossa área de entrega.', 'cep');
      taxa = q.taxa; bairro = q.bairro || null; cep = cepInformado; distancia = q.km;
    } else if (body.bairro_id === 'outro') {
      // "meu bairro não está aqui": o pedido entra com a taxa a confirmar, e a equipe define a taxa ao aceitar
      bairro = texto(body.bairro_outro, 60);
      if (bairro.length < 2) throw new ErroPedido('Qual é o seu bairro?', 'bairro_outro');
      taxaPendente = 1; cep = cepInformado;
    } else {
      const b = body.bairro_id && (await db.get('SELECT * FROM bairros WHERE id = ? AND ativo = 1', [body.bairro_id]));
      if (!b) throw new ErroPedido('Escolha o bairro da entrega.', 'bairro');
      taxa = arred(body.taxa != null && opts.ignorarHorario ? dinheiro(body.taxa) ?? b.taxa : b.taxa); bairro = b.nome; cep = cepInformado;
    }
    endereco = texto(body.endereco, 200);
    if (endereco.length < 5) throw new ErroPedido('Coloca o endereço com número.', 'endereco');
    complemento = texto(body.complemento, 80) || null;
    referencia = texto(body.referencia, 120) || null;
  } else if (modo === 'mesa') {
    mesa = texto(body.mesa, 10);
    if (!mesa) throw new ErroPedido('Qual é a mesa?', 'mesa');
  }

  const cliente = tel ? (await db.get('SELECT * FROM clientes WHERE telefone = ?', [tel])) || null : null;
  const cupom = await validarCupom(db, cfg, { codigo: body.cupom, telefone: tel, subtotal, origem: body.origem });
  const desconto = cupom?.desconto || 0;
  let brinde = cupom?.brinde || null;

  // Clube Trem Bão: no pedido em que o cliente já tem a meta de carimbos, o prêmio vai junto e zera.
  let carimbos = cliente?.carimbos || 0, resgates = cliente?.resgates || 0, delta = 0;
  if (cfg.clube.ativo && tel) {
    if (carimbos >= cfg.clube.meta) { brinde = [brinde, `Clube Trem Bão: ${cfg.clube.premio}`].filter(Boolean).join(' + '); delta = -carimbos; carimbos = 0; resgates++; }
    else { carimbos++; delta = 1; }
  }

  const total = arred(subtotal - desconto + taxa);
  let troco = null;
  if (pagamento === 'Dinheiro' && body.troco_para != null && String(body.troco_para).trim() !== '') {
    troco = dinheiro(body.troco_para);
    if (troco == null) throw new ErroPedido('Troco: coloca só o valor, ex.: 100.', 'troco_para');
    if (troco < total) throw new ErroPedido('O troco precisa ser maior que o total.', 'troco_para');
  }

  // cupom com limite: incrementa antes, de forma atômica; se o pedido falhar, devolve
  if (cupom) {
    const ok = await db.run('UPDATE cupons SET usos = usos + 1 WHERE codigo = ? AND (limite_usos IS NULL OR usos < limite_usos)', [cupom.codigo]);
    if (!ok) throw new ErroPedido('Esse cupom esgotou.', 'cupom');
  }
  try {
    const n = await db.get("UPDATE contador SET n = n + 1 WHERE chave = 'pedido' RETURNING n");
    const numero = n?.n;
    if (!numero) throw new Error('contador ausente');
    const { dia, hora } = diaHora();
    const criado = agora();
    const status = opts.statusInicial || 'novo';
    const pedido = {
      id: uid(), numero, codigo: 'MN-' + String(numero).padStart(4, '0'), token: tokenAleatorio(6), idem, status, modo, mesa, cliente_tel: tel || '', nome,
      endereco, complemento, referencia, bairro, taxa, subtotal, desconto, total, pagamento, troco_para: troco, obs: texto(body.obs, 300) || null,
      cupom: cupom?.codigo || null, brinde, carimbo_delta: delta, origem: limpar(body.origem), origem_primeira: limpar(body.origem_primeira) || limpar(body.origem),
      criado_em: criado, dia, hora, aceito_em: status === 'preparando' ? criado : null, previsao_min: opts.previsaoMin || null, usuario_id: opts.usuarioId || null, whatsapp_status: 'pendente',
      cep, distancia_km: distancia, taxa_pendente: taxaPendente,
    };
    const ops = [
      [`INSERT INTO pedidos (id, numero, codigo, token, idem, status, modo, mesa, cliente_tel, nome, endereco, complemento, referencia, bairro, taxa, subtotal, desconto, total, pagamento, troco_para, obs, cupom, brinde, carimbo_delta, origem, origem_primeira, criado_em, dia, hora, aceito_em, previsao_min, usuario_id, whatsapp_status, cep, distancia_km, taxa_pendente)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [pedido.id, numero, pedido.codigo, pedido.token, idem, status, modo, mesa, pedido.cliente_tel, nome, endereco, complemento, referencia, bairro, taxa, subtotal, desconto, total, pagamento, troco, pedido.obs, pedido.cupom, brinde, delta, pedido.origem, pedido.origem_primeira, criado, dia, hora, pedido.aceito_em, pedido.previsao_min, pedido.usuario_id, 'pendente', cep, distancia, taxaPendente]],
      ...itens.map((i) => ['INSERT INTO pedido_itens (id, pedido_id, produto_id, nome, variacao, opcoes, obs, qtd, preco_unit, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [uid(), pedido.id, i.produto_id, i.nome, i.variacao, JSON.stringify(i.opcoes), i.obs, i.qtd, i.preco_unit, i.total]]),
      ['INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), pedido.id, 'criado', JSON.stringify({ origem: pedido.origem, por: opts.usuarioNome || null }), criado]],
    ];
    if (tel && cliente) {
      ops.push(['UPDATE clientes SET nome = ?, bairro = COALESCE(?, bairro), endereco = COALESCE(?, endereco), complemento = COALESCE(?, complemento), referencia = COALESCE(?, referencia), cep = COALESCE(?, cep), pedidos = pedidos + 1, total_gasto = total_gasto + ?, carimbos = ?, resgates = ?, ultimo_pedido_em = ? WHERE telefone = ?',
        [nome, bairro, endereco, complemento, referencia, cep, total, carimbos, resgates, criado, tel]]);
    } else if (tel) {
      ops.push(['INSERT INTO clientes (telefone, nome, bairro, endereco, complemento, referencia, cep, pedidos, total_gasto, carimbos, resgates, primeiro_pedido_em, ultimo_pedido_em, origem_primeira) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)',
        [tel, nome, bairro, endereco, complemento, referencia, cep, total, carimbos, resgates, criado, criado, pedido.origem_primeira]]);
    }
    await db.batch(ops);
    return { pedido, itens: itens.map((i) => ({ ...i, opcoes: JSON.stringify(i.opcoes) })), carimbos: tel ? carimbos : null, repetido: false };
  } catch (e) {
    if (cupom) await db.run('UPDATE cupons SET usos = usos - 1 WHERE codigo = ? AND usos > 0', [cupom.codigo]).catch(() => {});
    throw e;
  }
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

/** Quantos pedidos em aberto esse telefone já tem (limite anti-abuso). */
export async function abertosDe(db, tel) {
  if (!tel) return 0;
  const r = await db.get(`SELECT COUNT(*) AS n FROM pedidos WHERE cliente_tel = ? AND status IN (${ABERTOS.map(() => '?').join(',')})`, [tel, ...ABERTOS]);
  return Number(r?.n || 0);
}
