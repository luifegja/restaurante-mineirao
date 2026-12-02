// Rotas da atendente de IA.
//   /api/v1/ia/*   para o n8n (Bearer API_TOKEN): cada passo do ciclo de uma resposta (docs/IA.md, "Caminho de uma mensagem")
//   /api/v1/llm/*  proxy OpenAI-compatível (credencial mineirao-llm do n8n)
//   /api/admin/ia/* painel: conversas e pausa (dona e equipe); ajustes, teste, uso e eventos (só a dona)
import { Hono } from 'hono';
import { lerConfig, gravarConfig, validarIa, pixAntecipado, MODELOS_IA, PADRAO } from '../config.js';
import { carregarCatalogo, resetarEsgotados } from '../pedidos.js';
import { linkAcompanhar } from '../notificar.js';
import { configEvolution, estadoWhatsapp } from '../whatsapp.js';
import { STATUS_NOME, agora, diaHora, diasTexto, normalizarTel, somarDias, texto, uid, vendeNoDia, ErroPedido } from '../util.js';
import {
  chamarHumano, concluir, conferirPausa, decidir, devolverLote, espera, evento, followupsDevidos, inserirMensagem, lerConversa, lerEstado,
  msgReset, obterConversa, pausar, pedirAlteracao, preEnvio, registrarComprovante, registrarEntrada, registrarErroN8n, reivindicar, soltar, travar, vigia,
} from './nucleo.js';
import { montarPrompt, permissoes, PEDIDO_ACEITO } from './prompt.js';
import { tokenCliente } from '../cliente-link.js';
import { despachar, verificarParados } from '../avisos.js';
import { validarTurno } from './guardas.js';
import { baixarDaEvolution, gastoHoje, lerMidia, proxyChat } from './modelo.js';

const db = (c) => c.get('db');
const env = (c) => c.env || {};
const corpo = async (c) => { const b = await c.req.json().catch(() => null); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; };
const exec = (b) => texto(b.execucao, 40);
const depois = (c, fn) => { const p = fn().catch((e) => console.error(e)); try { c.executionCtx.waitUntil(p); } catch {} return p; };
const segredoCliente = (e) => e.MESA_SECRET || e.ADMIN_KEY || 'dev'; // o mesmo do QR da mesa e de /api/cliente/link
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function conversaDoCorpo(c, b) {
  const conv = await lerConversa(db(c), b.conversa_id);
  if (!conv) throw new ErroPedido('Conversa não encontrada.', 'conversa_id', 404);
  return conv;
}

/** Envia um texto pela Evolution (chave da instância, sem prévia de link). Devolve { ok, id, status }. */
export async function enviarTextoEvolution(e, conv, txt, delay = 1200) {
  const url = String(e.EVOLUTION_URL || '').replace(/\/+$/, '');
  if (!url || !e.EVOLUTION_KEY || !e.EVOLUTION_INSTANCE) return { ok: false, status: 0, erro: 'Evolution não configurada' };
  const numero = String(conv.telefone).startsWith('lid:') ? conv.jid : conv.telefone;
  try {
    const r = await fetch(`${url}/message/sendText/${encodeURIComponent(e.EVOLUTION_INSTANCE)}`, {
      method: 'POST', headers: { apikey: e.EVOLUTION_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ number: numero, text: txt, linkPreview: false, delay: Math.max(0, Math.min(5000, Math.round(delay))) }), signal: AbortSignal.timeout(25000),
    });
    const j = await r.json().catch(() => null);
    return { ok: r.ok, id: j?.key?.id ? String(j.key.id).slice(0, 120) : null, status: r.status };
  } catch (err) { return { ok: false, status: 0, erro: String(err?.name || err).slice(0, 80) }; }
}

/** Follow-ups devidos (nucleo.js followupsDevidos): marca ANTES de enviar (dois vigias juntos não mandam duas vezes) e
 * grava a mensagem como da IA antes da Evolution (o eco não pode parecer a equipe). Devolve quantos saíram. */
async function enviarFollowups(d, e) {
  const cfg = await lerConfig(d);
  let n = 0;
  for (const conv of await followupsDevidos(d, cfg)) {
    const marcou = await d.run('UPDATE ia_conversas SET followup_em = ? WHERE id = ? AND trava IS NULL AND (followup_em IS NULL OR followup_em < link_em)', [agora(), conv.id]);
    if (!marcou) continue;
    const txt = String(cfg.ia.followup_texto).trim();
    const id = await inserirMensagem(d, conv, { autor: 'ia', texto: txt, estado: 'enviando' });
    const r = await enviarTextoEvolution(e, conv, txt, 1500);
    try { await d.run('UPDATE ia_mensagens SET estado = ?, externo_id = COALESCE(externo_id, ?) WHERE id = ?', [r.ok ? 'enviada' : 'falhou', r.id, id]); }
    catch { await d.run('UPDATE ia_mensagens SET estado = ? WHERE id = ?', [r.ok ? 'enviada' : 'falhou', id]); }
    await evento(d, r.ok ? 'ia.followup' : 'ia.envio_falhou', { conversa_id: conv.id, nivel: r.ok ? 'info' : 'erro', dados: { minutos: cfg.ia.followup_min, status: r.ok ? undefined : r.status } });
    if (r.ok) n++;
  }
  return n;
}

/** Valores que a IA pode escrever mesmo com o cardápio demonstrativo: total, subtotal e taxa dos pedidos deste número
 * que a equipe já aceitou (os mesmos da confirmação automática), nos últimos 3 dias. */
/**
 * Foto que chega com a conversa na equipe (ou pausada): a IA não responde, mas se o cliente tem pedido Pix esperando,
 * a foto é lida para ver se é comprovante (02/12/2026, MN-0033: os R$ 10 da entrega chegaram e ninguém viu). Só lê
 * com a IA ligada e um pedido Pix "novo" do número nas últimas 24 h, para não gastar com toda foto.
 */
async function comprovanteComEquipe(d, e, cfg, conversaId, mensagemId) {
  if (!cfg.ia.ligada || cfg.ia.ler_imagem === false) return null;
  const conv = await lerConversa(d, conversaId);
  const tel = conv?.canal === 'whatsapp' ? normalizarTel(conv.telefone) : null;
  if (!tel) return null;
  const desde = new Date(Date.now() - 864e5).toISOString();
  if (!(await d.get("SELECT 1 AS x FROM pedidos WHERE cliente_tel = ? AND pagamento = 'Pix' AND status = 'novo' AND criado_em >= ? LIMIT 1", [tel, desde]))) return null;
  const m = await d.get('SELECT * FROM ia_mensagens WHERE id = ?', [mensagemId]);
  if (!m || m.texto_ia != null) return null;
  const r = await lerMidia(d, e, cfg, m);
  if (!r.ok || !/^\s*comprovante de pagamento/i.test(r.texto_ia || '')) return null;
  const codigo = await registrarComprovante(d, conv, r.texto_ia, { titular: cfg.loja.pix_titular });
  if (codigo) { await evento(d, 'ia.comprovante', { conversa_id: conv.id, dados: { pedido: codigo, com_equipe: true } }); await despachar(d, e); }
  return codigo;
}

async function valoresConfirmados(d, conv, cfg) {
  const tel = conv.canal === 'whatsapp' ? normalizarTel(conv.telefone) : null;
  if (!tel) return [];
  const desde = new Date(Date.now() - 3 * 864e5).toISOString();
  const lista = await d.all(`SELECT total, subtotal, taxa FROM pedidos WHERE cliente_tel = ? AND criado_em >= ? AND status IN (${PEDIDO_ACEITO.map(() => '?').join(', ')})`, [tel, desde, ...PEDIDO_ACEITO]);
  // Pix antecipado: o total do pedido "novo" é o valor do Pix que o cliente precisa saber (já veio no "recebido")
  const novos = await d.all("SELECT total, taxa_pendente, pagamento, modo FROM pedidos WHERE cliente_tel = ? AND criado_em >= ? AND status = 'novo'", [tel, desde]);
  const pix = novos.filter((p) => pixAntecipado(cfg, p) && !p.taxa_pendente).map((p) => p.total);
  return [...new Set([...lista.flatMap((p) => [p.total, p.subtotal, p.taxa]), ...pix].map(Number).filter((v) => v > 0))];
}

/* =============================== n8n =============================== */
export function rotasIaV1() {
  const r = new Hono();

  r.post('/entrada', async (c) => {
    const b = await c.req.json().catch(() => null);
    const cfg = await lerConfig(db(c));
    const out = await registrarEntrada(db(c), env(c), cfg, b);
    for (const it of out.itens.filter((i) => i.acao === 'registrada' && i.tipo === 'imagem' && ['aguardando_equipe', 'pausada'].includes(i.motivo))) {
      depois(c, () => comprovanteComEquipe(db(c), env(c), cfg, it.conversa_id, it.mensagem_id));
    }
    // #excluir@ de telefone de teste: a conversa já foi apagada; avisa o testador (o eco é reconhecido pelo texto)
    const resets = out.itens.filter((i) => i.acao === 'reset');
    const link = resets.length ? permissoes(cfg, env(c)).linkCardapio : null;
    for (const it of resets) {
      const conv = await lerConversa(db(c), it.conversa_id);
      const r2 = conv ? await enviarTextoEvolution(env(c), conv, msgReset(link ? link.split('?')[0] + '?esquecer=1' : null), 800) : { ok: false };
      if (!r2.ok) await evento(db(c), 'ia.envio_falhou', { conversa_id: it.conversa_id, nivel: 'erro', dados: { status: r2.status, erro: 'confirmação do #excluir@' } });
    }
    return c.json({ processar: out.processar, itens: out.itens.map(({ acao, motivo, conversa_id }) => ({ acao, motivo, conversa_id })) });
  });

  r.post('/travar', async (c) => {
    const b = await corpo(c); const conv = await conversaDoCorpo(c, b);
    return c.json({ conseguiu: await travar(db(c), conv.id, exec(b)) });
  });

  r.post('/espera', async (c) => {
    const b = await corpo(c); const conv = await conversaDoCorpo(c, b);
    if (conv.trava !== exec(b)) return c.json({ esperar: 0, pendentes: 0, motivo: 'trava_perdida' });
    return c.json(await espera(db(c), await lerConfig(db(c)), conv, Number(b.iteracao) || 0));
  });

  r.post('/lote', async (c) => {
    const b = await corpo(c); const conv = await conversaDoCorpo(c, b);
    if (conv.trava !== exec(b)) return c.json({ mensagens: 0, midias: [], motivo: 'trava_perdida' });
    const l = await reivindicar(db(c), conv, exec(b));
    if (!l.mensagens) await soltar(db(c), conv.id, exec(b));
    return c.json(l);
  });

  r.post('/midia', async (c) => {
    const b = await corpo(c);
    const m = await db(c).get('SELECT * FROM ia_mensagens WHERE id = ?', [texto(b.mensagem_id, 40)]);
    if (!m) return c.json({ ok: false, motivo: 'mensagem_nao_encontrada' });
    if (m.texto_ia != null) return c.json({ ok: true, texto_ia: m.texto_ia });
    const r2 = await lerMidia(db(c), env(c), await lerConfig(db(c)), m);
    if (!r2.ok) await evento(db(c), 'ia.midia_falhou', { conversa_id: m.conversa_id, nivel: 'aviso', dados: { tipo: m.tipo, motivo: r2.motivo } });
    // comprovante de Pix: marca o pedido em andamento (selo no painel, aviso no grupo da equipe)
    if (r2.ok && m.autor === 'cliente' && /^\s*comprovante de pagamento/i.test(r2.texto_ia || '')) {
      const conv = await db(c).get('SELECT * FROM ia_conversas WHERE id = ?', [m.conversa_id]);
      const codigo = conv ? await registrarComprovante(db(c), conv, r2.texto_ia, { titular: (await lerConfig(db(c))).loja.pix_titular }) : null;
      if (codigo) { await evento(db(c), 'ia.comprovante', { conversa_id: m.conversa_id, dados: { pedido: codigo } }); depois(c, () => despachar(db(c), env(c))); }
    }
    return c.json(r2);
  });

  r.post('/contexto', async (c) => {
    const b = await corpo(c); let conv = await conversaDoCorpo(c, b); const e = exec(b);
    if (conv.trava !== e) return c.json({ ok: false, motivo: 'trava_perdida' });
    const cfg = await lerConfig(db(c));
    conv = await conferirPausa(db(c), conv);
    const dec = decidir(cfg, conv);
    if (!dec.processar) { await concluir(db(c), conv, e, 'ignorada'); return c.json({ ok: false, motivo: dec.motivo }); }
    const lote = await db(c).all("SELECT * FROM ia_mensagens WHERE conversa_id = ? AND lote = ? AND estado = 'lote' ORDER BY criado_em", [conv.id, e]);
    if (!lote.length) { await concluir(db(c), conv, e); return c.json({ ok: false, motivo: 'lote_vazio' }); }
    const ids = new Set(lote.map((m) => m.id));
    const historico = (await db(c).all('SELECT * FROM ia_mensagens WHERE conversa_id = ? ORDER BY criado_em DESC LIMIT 40', [conv.id])).filter((m) => !ids.has(m.id)).slice(0, 30).reverse();
    const tel = conv.canal === 'whatsapp' ? normalizarTel(conv.telefone) : null;
    const cliente = tel ? await db(c).get('SELECT pedidos, carimbos, ultimo_pedido_em FROM clientes WHERE telefone = ?', [tel]) : null;
    const pedidos = tel ? await db(c).all('SELECT codigo, status, criado_em, total, taxa, modo, alteracao, pagamento, taxa_pendente, comprovante_em FROM pedidos WHERE cliente_tel = ? ORDER BY criado_em DESC LIMIT 3', [tel]) : [];
    await resetarEsgotados(db(c));
    const catalogo = await carregarCatalogo(db(c));
    const bairros = await db(c).all('SELECT nome, taxa FROM bairros WHERE ativo = 1 ORDER BY ordem, nome');
    const p = montarPrompt({ cfg, env: env(c), conv, cliente, pedidos, catalogo, bairros, historico, lote });
    return c.json({ ok: true, system: p.system, entrada: p.entrada, modelo: `mineirao:atendente:${conv.id}`, max_tokens: 900, ritmo: conv.canal === 'teste' ? 0.2 : 1, canal: conv.canal });
  });

  r.post('/turno', async (c) => {
    const b = await corpo(c); const conv = await conversaDoCorpo(c, b); const e = exec(b);
    if (conv.trava !== e) return c.json({ acao: 'abortar', mensagens: [], motivo: 'trava_perdida' });
    const cfg = await lerConfig(db(c));
    const lote = await db(c).all("SELECT texto, texto_ia FROM ia_mensagens WHERE conversa_id = ? AND lote = ? AND estado = 'lote'", [conv.id, e]);
    const perm = { ...permissoes(cfg, env(c)), valores: await valoresConfirmados(db(c), conv, cfg) };
    const desde = new Date(Date.now() - 30 * 60e3).toISOString();
    const linkRecente = perm.linkCardapio ? Boolean(await db(c).get("SELECT 1 AS x FROM ia_mensagens WHERE conversa_id = ? AND autor = 'ia' AND criado_em >= ? AND texto LIKE ? LIMIT 1", [conv.id, desde, '%' + perm.linkCardapio.split('?')[0] + '%'])) : false;
    const v = validarTurno(b.saida, { cfg, perm, lote: lote.map((m) => `${m.texto || ''} ${m.texto_ia || ''}`), erro: b.erro || null, linkRecente });
    if (v.acao === 'humano') {
      if (conv.canal === 'whatsapp') {
        // alteração de pedido: o pedido em andamento ganha a faixa na cozinha (nucleo.js pedirAlteracao)
        if (v.motivo === 'alteracao_pedido') v.pedido = await pedirAlteracao(db(c), conv, { codigo: v.pedido, resumo: v.resumo });
        await chamarHumano(db(c), conv, { motivo: v.motivo, resumo: v.resumo, pedido: v.pedido });
        depois(c, () => despachar(db(c), env(c))); // aviso no grupo da equipe sai na hora (o vigia repete)
      } else await evento(db(c), 'ia.chamou_humano', { conversa_id: conv.id, dados: { motivo: v.motivo, resumo: v.resumo, pedido: v.pedido || undefined, teste: true } });
    }
    const ferramentas = Array.isArray(b.ferramentas) ? b.ferramentas.slice(0, 10).map((f) => ({ nome: texto(f?.nome, 40), entrada: texto(typeof f?.entrada === 'string' ? f.entrada : JSON.stringify(f?.entrada ?? ''), 200) })) : [];
    await evento(db(c), 'ia.respondeu', { conversa_id: conv.id, nivel: b.erro ? 'erro' : v.avisos.length ? 'aviso' : 'info', dados: { acao: v.acao, motivo: v.motivo, pedido: v.pedido || undefined, avisos: v.avisos, ferramentas, erro: b.erro ? texto(b.erro, 300) : undefined } });
    return c.json({ acao: v.acao, mensagens: v.mensagens, motivo: v.motivo });
  });

  r.post('/pre-envio', async (c) => {
    const b = await corpo(c); const conv = await conversaDoCorpo(c, b);
    if (conv.estado === 'humano' && conv.trava === exec(b)) return c.json({ acao: 'enviar' }); // o aviso de "vou chamar alguém" sai mesmo com mensagem nova
    return c.json(await preEnvio(db(c), await lerConfig(db(c)), conv, exec(b)));
  });

  r.post('/devolver', async (c) => {
    const b = await corpo(c); const conv = await conversaDoCorpo(c, b);
    if (conv.trava !== exec(b)) return c.json({ ok: false, motivo: 'trava_perdida' });
    await devolverLote(db(c), conv, exec(b));
    await evento(db(c), 'ia.reprocessou', { conversa_id: conv.id, dados: { motivo: 'mensagem nova antes do envio' } });
    return c.json({ ok: true });
  });

  r.post('/enviar', async (c) => {
    const b = await corpo(c); let conv = await conversaDoCorpo(c, b);
    if (conv.trava !== exec(b)) return c.json({ ok: false, motivo: 'trava_perdida' });
    let txt = texto(b.texto, 1000);
    if (!txt) return c.json({ ok: false, motivo: 'vazio' });
    const cfg = await lerConfig(db(c));
    const link = permissoes(cfg, env(c)).linkCardapio;
    if (conv.canal === 'whatsapp') {
      conv = await conferirPausa(db(c), conv);
      if (conv.estado === 'pausada') return c.json({ ok: false, motivo: 'pausada' });
      if (!cfg.ia.ligada) return c.json({ ok: false, motivo: 'desligada' });
      // o cardápio abre com o WhatsApp e o cadastro deste número preenchidos (api/cliente-link.js; 48 h)
      const tok = link && txt.includes(link) ? await tokenCliente(segredoCliente(env(c)), conv.telefone) : null;
      if (tok) txt = txt.split(link).join(link + '&c=' + tok);
    }
    // grava ANTES de enviar: o eco do webhook pode chegar antes da resposta da Evolution (nucleo.js, registrarUma)
    const id = await inserirMensagem(db(c), conv, { autor: 'ia', texto: txt, estado: conv.canal === 'whatsapp' ? 'enviando' : 'enviada' });
    if (conv.canal !== 'whatsapp') return c.json({ ok: true, id });
    // o link do cardápio saiu: marca para o follow-up (nucleo.js followupsDevidos)
    if (link && txt.includes(link.split('?')[0])) await db(c).run('UPDATE ia_conversas SET link_em = ? WHERE id = ?', [agora(), conv.id]);
    const r2 = await enviarTextoEvolution(env(c), conv, txt, Number(b.digitando_ms) || 1200);
    try { await db(c).run('UPDATE ia_mensagens SET estado = ?, externo_id = COALESCE(externo_id, ?) WHERE id = ?', [r2.ok ? 'enviada' : 'falhou', r2.id, id]); }
    catch { await db(c).run('UPDATE ia_mensagens SET estado = ? WHERE id = ?', [r2.ok ? 'enviada' : 'falhou', id]); }
    if (!r2.ok) await evento(db(c), 'ia.envio_falhou', { conversa_id: conv.id, nivel: 'erro', dados: { status: r2.status, erro: r2.erro } });
    return c.json({ ok: r2.ok, id, motivo: r2.ok ? null : 'evolution_' + r2.status });
  });

  r.post('/concluir', async (c) => {
    const b = await corpo(c); const conv = await conversaDoCorpo(c, b);
    if (conv.trava !== exec(b)) return c.json({ pendentes: 0, motivo: 'trava_perdida' });
    return c.json(await concluir(db(c), conv, exec(b), b.estado === 'ignorada' ? 'ignorada' : 'respondida'));
  });

  r.post('/erro', async (c) => {
    const b = await corpo(c);
    return c.json(await registrarErroN8n(db(c), { execucao: texto(b.execucao, 40), workflow: b.workflow, no: b.no, mensagem: b.mensagem }));
  });

  r.post('/vigia', async (c) => {
    const res = await vigia(db(c), () => estadoWhatsapp(env(c)));
    let followups = 0, avisos = 0;
    try { followups = await enviarFollowups(db(c), env(c)); } catch (e) { console.error('[ia] follow-up', e?.message || e); }
    // avisos da equipe: pedido parado sem aceitar e a fila do grupo (api/avisos.js)
    try { await verificarParados(db(c)); avisos = (await despachar(db(c), env(c))).enviados; } catch (e) { console.error('[avisos] vigia', e?.message || e); }
    return c.json({ ...res, followups, avisos });
  });

  /* ferramentas do agente (n8n 03, HTTP Request Tool): só leitura, e só o que é desta conversa */
  r.get('/ferramentas/cardapio', async (c) => {
    const cfg = await lerConfig(db(c)); const perm = permissoes(cfg, env(c));
    await resetarEsgotados(db(c));
    const cat = await carregarCatalogo(db(c));
    const busca = semAcento(texto(c.req.query('busca'), 80)).replace(/[^a-z0-9 ]/g, ' ').trim();
    const palavras = busca.split(/\s+/).filter((p) => p.length > 2);
    const itens = cat.categorias.flatMap((ct) => (ct.produtos || []).map((p) => ({ ct, p })));
    const alvo = ({ ct, p }) => semAcento([p.nome, p.descricao, ct.nome, p.tag, ...p.variacoes.map((v) => v.nome), ...p.grupos.flatMap((g) => [g.nome, ...g.opcoes.map((o) => o.nome)])].join(' '));
    let achados = palavras.length ? itens.filter((x) => palavras.every((w) => alvo(x).includes(w))) : itens;
    if (palavras.length && !achados.length) achados = itens.filter((x) => palavras.some((w) => alvo(x).includes(w)));
    const semana = diaHora().semana;
    const ficha = ({ ct, p }) => ({
      nome: p.nome, categoria: ct.nome, descricao: p.descricao || null, esgotado_hoje: Boolean(p.esgotado),
      dias_de_venda: p.dias ? diasTexto(p.dias) : undefined, sai_hoje: p.dias ? vendeNoDia(p, semana) : undefined,
      preco: perm.precos && !p.variacoes.length ? (p.preco_promo ?? p.preco) : undefined,
      tamanhos: p.variacoes.length ? p.variacoes.map((v) => ({ nome: v.nome, preco: perm.precos ? v.preco : undefined })) : undefined,
      escolhas: p.grupos.length ? p.grupos.map((g) => ({ grupo: g.nome, minimo: g.minimo, maximo: g.maximo, opcoes: g.opcoes.map((o) => o.nome + (o.esgotado ? ' (esgotado)' : '') + (perm.precos && o.preco_extra ? ` (+R$ ${Number(o.preco_extra).toFixed(2).replace('.', ',')})` : '')) })) : undefined,
    });
    const resumo = !palavras.length && achados.length > 25;
    return c.json({
      precos_liberados: perm.precos,
      aviso: perm.precos ? null : 'Preços ainda não confirmados pelo restaurante: NÃO informe valores ao cliente.',
      total: achados.length,
      itens: resumo ? undefined : achados.slice(0, 25).map(ficha),
      categorias: resumo ? cat.categorias.map((ct) => ({ nome: ct.nome, itens: (ct.produtos || []).map((p) => p.nome + (p.esgotado ? ' (esgotado hoje)' : '')) })) : undefined,
    });
  });

  r.get('/ferramentas/pedidos', async (c) => {
    const conv = await lerConversa(db(c), c.req.query('conversa_id'));
    if (!conv) return c.json({ ok: false, nota: 'conversa não encontrada' });
    const cfg = await lerConfig(db(c)); const perm = permissoes(cfg, env(c));
    const codigo = (texto(c.req.query('codigo'), 20).toUpperCase().match(/MN-?\d{1,6}/) || [])[0]?.replace(/^MN-?/, 'MN-') || null;
    const tel = conv.canal === 'whatsapp' ? normalizarTel(conv.telefone) : null;
    let lista = [];
    if (tel) lista = await db(c).all('SELECT * FROM pedidos WHERE cliente_tel = ? ORDER BY criado_em DESC LIMIT 5', [tel]);
    else if (conv.canal === 'teste' && codigo) lista = await db(c).all('SELECT * FROM pedidos WHERE codigo = ?', [codigo]);
    if (codigo) lista = lista.filter((p) => p.codigo === codigo);
    if (!lista.length) return c.json({ ok: true, pedidos: [], nota: codigo ? `Não achei o pedido ${codigo} neste número.` : 'Nenhum pedido deste número no sistema.' });
    const itens = await db(c).all(`SELECT pedido_id, qtd, nome, variacao, obs FROM pedido_itens WHERE pedido_id IN (${lista.map(() => '?').join(',')})`, lista.map((p) => p.id));
    return c.json({ ok: true, pedidos: lista.map((p) => ({
      codigo: p.codigo, status: STATUS_NOME[p.status] || p.status, modo: p.modo,
      feito_em: new Date(p.criado_em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }),
      previsao_min: p.previsao_min || undefined, pagamento: p.pagamento,
      // pedido que a equipe já aceitou tem o total confirmado por gente: pode ser dito mesmo com o cardápio demonstrativo
      total: perm.precos || PEDIDO_ACEITO.includes(p.status) ? p.total : undefined,
      taxa_entrega: (perm.precos || PEDIDO_ACEITO.includes(p.status)) && p.modo === 'entrega' ? p.taxa : undefined,
      itens: itens.filter((i) => i.pedido_id === p.id).map((i) => `${i.qtd}x ${i.nome}${i.variacao ? ' ' + i.variacao : ''}${i.obs ? ` (obs.: ${i.obs})` : ''}`),
      // para conferir com o cliente uma troca de endereço (o pedido é deste número)
      endereco: p.modo === 'entrega' ? [p.endereco, p.complemento, p.bairro].filter(Boolean).join(', ') : undefined,
      alteracao_pedida: p.alteracao ? 'sim, esperando a equipe' : undefined,
      pix: pixAntecipado(cfg, p) && p.status === 'novo' ? (p.comprovante_em ? 'comprovante recebido, a equipe está conferindo' : 'aguardando o Pix e o comprovante') : undefined,
      total_a_pagar: pixAntecipado(cfg, p) && p.status === 'novo' && !p.taxa_pendente ? p.total : undefined,
      acompanhar: perm.linkCardapio ? linkAcompanhar(cfg, p) : undefined,
    })) });
  });

  return r;
}

export function rotasLlm() {
  const r = new Hono();
  r.post('/chat/completions', async (c) => proxyChat(db(c), env(c), await lerConfig(db(c)), await c.req.json().catch(() => ({}))));
  r.post('/*', (c) => c.json({ error: { message: 'só chat/completions passa por aqui', type: 'nao_suportado' } }, 404));
  return r;
}

/* =============================== painel =============================== */

/** Resumo para o polling do painel (a cada 8 s, junto com os pedidos): fila de "pedem atendente" e WhatsApp. */
export async function resumoIa(dbx) {
  const fila = await dbx.all("SELECT id, nome, telefone, humano_motivo, humano_em FROM ia_conversas WHERE canal = 'whatsapp' AND estado = 'humano' ORDER BY humano_em LIMIT 30");
  const est = await lerEstado(dbx);
  const cfg = await lerConfig(dbx);
  return { humano: fila, whatsapp: est.whatsapp || null, whatsapp_desde: est.whatsapp_desde || null, ligada: cfg.ia.ligada, modo_teste: cfg.ia.modo_teste };
}

const conversaPublica = (x) => ({
  id: x.id, canal: x.canal, telefone: x.telefone, nome: x.nome, origem: x.origem, estado: x.estado, pausa_motivo: x.pausa_motivo, pausada_ate: x.pausada_ate,
  humano_motivo: x.humano_motivo, humano_resumo: x.humano_resumo, humano_em: x.humano_em, ultima_em: x.ultima_em, ultima_cliente_em: x.ultima_cliente_em,
  ultima_ia_em: x.ultima_ia_em, ultima_equipe_em: x.ultima_equipe_em, previa: x.previa, ocupada: Boolean(x.trava), criado_em: x.criado_em,
});

async function dispararTeste(e, conversaId) {
  if (!e.IA_WEBHOOK_TOKEN) return { ok: false, erro: 'Falta o IA_WEBHOOK_TOKEN no .env do servidor (rode deploy/prod-2/ia-n8n.sh).' };
  const url = `${String(e.N8N_URL || 'http://infra-n8n:5678').replace(/\/+$/, '')}/webhook/mineirao-teste/${e.IA_WEBHOOK_TOKEN}`;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversa_id: conversaId }), signal: AbortSignal.timeout(8000) });
    if (r.status === 404) return { ok: false, erro: 'Os fluxos da IA estão desligados no n8n (o endereço de teste não existe). Ative-os primeiro.' };
    return r.ok ? { ok: true } : { ok: false, erro: `O n8n respondeu ${r.status}.` };
  } catch { return { ok: false, erro: 'O n8n não respondeu.' }; }
}

export function rotasIaAdmin({ auditar }) {
  const r = new Hono();
  const soDona = async (c, next) => (c.get('usuario')?.papel === 'dono' ? next() : c.json({ erro: 'Só a dona pode fazer isso' }, 403));

  /* conversas: dona e equipe */
  r.get('/conversas', async (c) => {
    const f = c.req.query('filtro') || 'todas';
    const where = ["canal = 'whatsapp'"], vals = [];
    if (f === 'humano') where.push("estado = 'humano'");
    else if (f === 'pausadas') where.push("estado = 'pausada'");
    else if (f === 'ia') where.push("estado = 'ativa'");
    const q = texto(c.req.query('q'), 40);
    if (q) { where.push('(LOWER(nome) LIKE ? OR telefone LIKE ?)'); const s = `%${q.toLowerCase()}%`; vals.push(s, `%${q.replace(/\D/g, '') || q}%`); }
    const lista = await db(c).all(`SELECT * FROM ia_conversas WHERE ${where.join(' AND ')} ORDER BY ultima_em DESC LIMIT 200`, vals);
    const cont = await db(c).all("SELECT estado, COUNT(*) AS n FROM ia_conversas WHERE canal = 'whatsapp' GROUP BY estado");
    return c.json({ conversas: lista.map(conversaPublica), contagem: Object.fromEntries(cont.map((x) => [x.estado, Number(x.n)])) });
  });

  // Ver a foto / ouvir o áudio no painel (02/12/2026): baixa da Evolution na hora; nada fica guardado no servidor
  r.get('/mensagens/:id/midia', async (c) => {
    const m = await db(c).get('SELECT m.tipo, m.midia, c.canal FROM ia_mensagens m JOIN ia_conversas c ON c.id = m.conversa_id WHERE m.id = ?', [texto(c.req.param('id'), 40)]);
    let chave = null; try { chave = JSON.parse(m?.midia || '{}').chave; } catch {}
    if (!m || m.canal !== 'whatsapp' || !['imagem', 'audio'].includes(m.tipo) || !chave?.id) return c.json({ erro: 'Mídia não encontrada' }, 404);
    try {
      const arq = await baixarDaEvolution(env(c), chave);
      const tipo = String(arq.mimetype || (m.tipo === 'audio' ? 'audio/ogg' : 'image/jpeg')).split(';')[0];
      return new Response(Uint8Array.from(atob(arq.base64), (ch) => ch.charCodeAt(0)), { headers: { 'content-type': tipo, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff' } });
    } catch { return c.json({ erro: 'O WhatsApp não devolveu essa mídia agora (pode ter expirado).' }, 502); }
  });

  r.get('/conversas/:id', async (c) => {
    const conv = await lerConversa(db(c), c.req.param('id'));
    if (!conv || conv.canal !== 'whatsapp') return c.json({ erro: 'Conversa não encontrada' }, 404);
    const msgs = (await db(c).all('SELECT id, autor, tipo, texto, texto_ia, estado, criado_em, por, midia FROM ia_mensagens WHERE conversa_id = ? ORDER BY criado_em DESC LIMIT 300', [conv.id])).reverse()
      .map(({ midia, ...m }) => ({ ...m, tem_midia: ['imagem', 'audio'].includes(m.tipo) && /"chave"/.test(midia || '') }));
    const eventos = await db(c).all('SELECT tipo, nivel, dados, criado_em FROM ia_eventos WHERE conversa_id = ? ORDER BY criado_em DESC LIMIT 30', [conv.id]);
    const tel = normalizarTel(conv.telefone);
    const pedidos = tel ? await db(c).all('SELECT id, codigo, status, total, taxa, modo, alteracao, pagamento, taxa_pendente, comprovante_em, criado_em FROM pedidos WHERE cliente_tel = ? ORDER BY criado_em DESC LIMIT 5', [tel]) : [];
    return c.json({ conversa: conversaPublica(conv), mensagens: msgs, eventos, pedidos, pode_enviar: Boolean(configEvolution(env(c))), pausa_equipe_h: Number((await lerConfig(db(c))).ia.pausa_equipe_h) || 0 });
  });

  // Responder pelo painel (17/11/2026, pedido do Luiz): sai pelo WhatsApp do restaurante com o nome de quem escreveu e
  // vale como "a equipe respondeu": a IA para pelo tempo dos Ajustes (pausa "até devolver" continua até devolver).
  // A IA lê essas mensagens como "Equipe do restaurante" quando volta a atender. Grava ANTES de enviar (eco).
  r.post('/conversas/:id/enviar', async (c) => {
    const conv = await lerConversa(db(c), c.req.param('id'));
    if (!conv || conv.canal !== 'whatsapp') return c.json({ erro: 'Conversa não encontrada' }, 404);
    const txt = String((await corpo(c)).texto ?? '').replace(/\r/g, '').trim().slice(0, 2000);
    if (!txt) return c.json({ erro: 'Escreva a mensagem.' }, 400);
    if (!configEvolution(env(c))) return c.json({ erro: 'O WhatsApp do restaurante não está ligado no servidor: responda pelo celular.' }, 409);
    const u = c.get('usuario'), cfg = await lerConfig(db(c));
    await pausar(db(c), conv, 'equipe', Number(cfg.ia.pausa_equipe_h) || 0, { por: u.nome });
    const id = await inserirMensagem(db(c), conv, { autor: 'equipe', texto: txt, estado: 'enviando', por: texto(u.nome, 60) });
    const r2 = await enviarTextoEvolution(env(c), conv, txt, 600);
    try { await db(c).run('UPDATE ia_mensagens SET estado = ?, externo_id = COALESCE(externo_id, ?) WHERE id = ?', [r2.ok ? 'enviada' : 'falhou', r2.id, id]); }
    catch { await db(c).run('UPDATE ia_mensagens SET estado = ? WHERE id = ?', [r2.ok ? 'enviada' : 'falhou', id]); }
    await evento(db(c), r2.ok ? 'equipe.respondeu_painel' : 'ia.envio_falhou', { conversa_id: conv.id, nivel: r2.ok ? 'info' : 'erro', dados: { por: u.nome, status: r2.ok ? undefined : r2.status } });
    if (!r2.ok) return c.json({ erro: 'A mensagem não saiu pelo WhatsApp (o número está conectado?). Tente de novo ou responda pelo celular.', id }, 502);
    return c.json({ ok: true, id, conversa: conversaPublica(await lerConversa(db(c), conv.id)) });
  });

  r.post('/conversas/:id/pausar', async (c) => {
    const conv = await lerConversa(db(c), c.req.param('id'));
    if (!conv || conv.canal !== 'whatsapp') return c.json({ erro: 'Conversa não encontrada' }, 404);
    const b = await corpo(c);
    const horas = Math.max(0, Math.min(72, Number(b.horas) || 0));
    await pausar(db(c), conv, 'painel', horas, { por: c.get('usuario').nome });
    await auditar(c, 'pausou a IA', 'conversa', conv.id, { horas });
    return c.json(conversaPublica(await lerConversa(db(c), conv.id)));
  });

  r.post('/conversas/:id/retomar', async (c) => {
    const conv = await lerConversa(db(c), c.req.param('id'));
    if (!conv || conv.canal !== 'whatsapp') return c.json({ erro: 'Conversa não encontrada' }, 404);
    await db(c).run("UPDATE ia_conversas SET estado = 'ativa', pausa_motivo = NULL, pausada_ate = NULL WHERE id = ?", [conv.id]);
    await evento(db(c), 'ia.retomada', { conversa_id: conv.id, dados: { motivo: 'devolvida pela equipe no painel', por: c.get('usuario').nome, de: conv.estado } });
    await auditar(c, 'devolveu à IA', 'conversa', conv.id, { de: conv.estado });
    return c.json(conversaPublica(await lerConversa(db(c), conv.id)));
  });

  /* daqui para baixo: só a dona */
  r.use('/status', soDona); r.use('/config', soDona); r.use('/versoes/*', soDona); r.use('/versoes', soDona);
  r.use('/uso', soDona); r.use('/melhorar', soDona); r.use('/eventos', soDona); r.use('/prompt', soDona); r.use('/teste', soDona);

  r.get('/status', async (c) => {
    const cfg = await lerConfig(db(c)); const e = env(c); const est = await lerEstado(db(c));
    const hoje = diaHora().dia; const inicio = hoje + 'T03:00:00.000Z';
    const n = async (sql, p) => Number((await db(c).get(sql, p))?.n || 0);
    return c.json({
      ia: cfg.ia, estado: est, agora: agora(),
      chave_ia: Boolean(e.OPENAI_API_KEY), n8n_configurado: Boolean(e.IA_WEBHOOK_TOKEN), evolution: Boolean(e.EVOLUTION_URL && e.EVOLUTION_KEY && e.EVOLUTION_INSTANCE),
      precos_liberados: permissoes(cfg, e).precos, link_cardapio: permissoes(cfg, e).linkCardapio,
      hoje: {
        conversas: await n("SELECT COUNT(DISTINCT m.conversa_id) AS n FROM ia_mensagens m JOIN ia_conversas c ON c.id = m.conversa_id WHERE c.canal = 'whatsapp' AND m.autor = 'cliente' AND m.criado_em >= ?", [inicio]),
        respostas: await n("SELECT COUNT(*) AS n FROM ia_mensagens m JOIN ia_conversas c ON c.id = m.conversa_id WHERE c.canal = 'whatsapp' AND m.autor = 'ia' AND m.criado_em >= ?", [inicio]),
        humano: await n("SELECT COUNT(*) AS n FROM ia_eventos WHERE tipo = 'ia.chamou_humano' AND criado_em >= ?", [inicio]),
        erros: await n("SELECT COUNT(*) AS n FROM ia_eventos WHERE nivel = 'erro' AND criado_em >= ?", [new Date(Date.now() - 864e5).toISOString()]),
        gasto: await gastoHoje(db(c)),
      },
      fila: (await resumoIa(db(c))).humano.length,
    });
  });

  r.get('/config', async (c) => c.json({ ia: (await lerConfig(db(c))).ia, padrao: PADRAO.ia, modelos: MODELOS_IA }));

  r.put('/config', async (c) => {
    const b = await corpo(c);
    const nota = texto(b._nota, 120) || null; delete b._nota;
    const permitidas = Object.keys(PADRAO.ia);
    const parcial = Object.fromEntries(Object.entries(b).filter(([k]) => permitidas.includes(k)));
    if (parcial.telefones_teste) parcial.telefones_teste = [...new Set(parcial.telefones_teste.map((t) => normalizarTel(t)).filter(Boolean))];
    for (const k of ['ligada', 'modo_teste', 'dizer_que_e_ia', 'ler_audio', 'ler_imagem', 'fora_do_horario', 'followup']) if (k in parcial) parcial[k] = Boolean(parcial[k]);
    for (const k of ['max_bolhas', 'janela_s', 'teto_s', 'pausa_equipe_h', 'limite_dia_usd', 'followup_min']) if (k in parcial) parcial[k] = Number(parcial[k]);
    const atual = (await lerConfig(db(c))).ia;
    const erros = validarIa({ ...atual, ...parcial });
    if (erros.length) return c.json({ erro: erros.join('; ') }, 400);
    const cfg = await gravarConfig(db(c), { ia: parcial });
    const mudou = Object.keys(parcial).filter((k) => JSON.stringify(parcial[k]) !== JSON.stringify(atual[k]));
    if (mudou.length) {
      await db(c).run('INSERT INTO ia_versoes (id, config, usuario, nota, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), JSON.stringify(cfg.ia), c.get('usuario').nome, nota || 'mudou: ' + mudou.join(', '), agora()]);
      await auditar(c, 'ajustou a IA', 'ia', null, { campos: mudou });
      if (mudou.includes('ligada') || mudou.includes('modo_teste')) {
        await evento(db(c), cfg.ia.ligada ? (cfg.ia.modo_teste ? 'ia.ligada_em_teste' : 'ia.ligada') : 'ia.desligada', { nivel: 'aviso', dados: { por: c.get('usuario').nome } });
      }
    }
    return c.json({ ia: cfg.ia, mudou });
  });

  r.get('/versoes', async (c) => c.json(await db(c).all('SELECT id, usuario, nota, criado_em FROM ia_versoes ORDER BY criado_em DESC LIMIT 50')));

  r.post('/versoes/:id/restaurar', async (c) => {
    const v = await db(c).get('SELECT * FROM ia_versoes WHERE id = ?', [texto(c.req.param('id'), 40)]);
    if (!v) return c.json({ erro: 'Versão não encontrada' }, 404);
    const antiga = JSON.parse(v.config);
    // ligar/desligar e modo de teste não voltam com a versão: são a chave geral, decisão do momento
    const { ligada, modo_teste, telefones_teste, ...resto } = antiga;
    const cfg = await gravarConfig(db(c), { ia: resto });
    await db(c).run('INSERT INTO ia_versoes (id, config, usuario, nota, criado_em) VALUES (?, ?, ?, ?, ?)', [uid(), JSON.stringify(cfg.ia), c.get('usuario').nome, `restaurou a versão de ${new Date(v.criado_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`, agora()]);
    await auditar(c, 'restaurou versão da IA', 'ia', v.id);
    return c.json({ ia: cfg.ia });
  });

  r.get('/uso', async (c) => {
    const dias = Math.max(1, Math.min(90, Number(c.req.query('dias')) || 30));
    const de = somarDias(diaHora().dia, -(dias - 1));
    const porDia = await db(c).all('SELECT dia, COUNT(*) AS chamadas, SUM(entrada) AS entrada, SUM(saida) AS saida, SUM(custo) AS custo FROM ia_uso WHERE dia >= ? GROUP BY dia ORDER BY dia', [de]);
    const porTipo = await db(c).all('SELECT tipo, COUNT(*) AS chamadas, SUM(custo) AS custo FROM ia_uso WHERE dia >= ? GROUP BY tipo ORDER BY tipo', [de]);
    const porModelo = await db(c).all('SELECT modelo, COUNT(*) AS chamadas, SUM(entrada) AS entrada, SUM(saida) AS saida, SUM(custo) AS custo FROM ia_uso WHERE dia >= ? GROUP BY modelo ORDER BY modelo', [de]);
    const respostas = await db(c).all("SELECT SUBSTR(m.criado_em, 1, 10) AS dia, COUNT(*) AS n FROM ia_mensagens m JOIN ia_conversas c ON c.id = m.conversa_id WHERE c.canal = 'whatsapp' AND m.autor = 'ia' AND m.criado_em >= ? GROUP BY SUBSTR(m.criado_em, 1, 10)", [de + 'T00:00:00.000Z']);
    const num = (l) => l.map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'dia' || k === 'tipo' || k === 'modelo' ? v : Number(v || 0)])));
    const cfg = await lerConfig(db(c));
    return c.json({ de, dias, por_dia: num(porDia), por_tipo: num(porTipo), por_modelo: num(porModelo), respostas: num(respostas), gasto_hoje: await gastoHoje(db(c)), limite_dia_usd: cfg.ia.limite_dia_usd });
  });

  // "Para melhorar" (01/12/2026, pedido do Luiz: "pegar as últimas dúvidas e motivos de desistência... listar os motivos da
  // IA chamar o humano", trabalho contínuo): por que a IA chamou a equipe (com o resumo de cada vez) e quem conversou no
  // período e não pediu (possível desistência), com as últimas mensagens do cliente.
  r.get('/melhorar', async (c) => {
    const dias = Math.max(1, Math.min(60, Number(c.req.query('dias')) || 7));
    const de = new Date(somarDias(diaHora().dia, -(dias - 1)) + 'T00:00:00-03:00').toISOString();
    const evs = await db(c).all("SELECT e.dados, e.criado_em, e.conversa_id, c.nome, c.telefone FROM ia_eventos e JOIN ia_conversas c ON c.id = e.conversa_id WHERE e.tipo = 'ia.chamou_humano' AND c.canal = 'whatsapp' AND e.criado_em >= ? ORDER BY e.criado_em DESC LIMIT 500", [de]);
    const grupos = {};
    for (const e of evs) {
      let d = {}; try { d = JSON.parse(e.dados || '{}'); } catch {}
      if (d.teste) continue;
      const g = (grupos[d.motivo || 'motivo_nao_informado'] ||= { motivo: d.motivo || 'motivo_nao_informado', n: 0, itens: [] });
      g.n += 1;
      if (g.itens.length < 20) g.itens.push({ quando: e.criado_em, conversa_id: e.conversa_id, nome: e.nome, telefone: e.telefone, resumo: d.resumo || null, pedido: d.pedido || null });
    }
    const convs = await db(c).all("SELECT id, nome, telefone, estado, humano_motivo, link_em FROM ia_conversas WHERE canal = 'whatsapp' AND ultima_cliente_em >= ? ORDER BY ultima_cliente_em DESC LIMIT 300", [de]);
    const semPedido = [];
    for (const cv of convs) {
      const tel = normalizarTel(cv.telefone);
      if (tel && (await db(c).get('SELECT 1 AS x FROM pedidos WHERE cliente_tel = ? AND criado_em >= ? LIMIT 1', [tel, de]))) continue;
      const msgs = (await db(c).all("SELECT texto, texto_ia, criado_em FROM ia_mensagens WHERE conversa_id = ? AND autor = 'cliente' AND criado_em >= ? ORDER BY criado_em DESC LIMIT 4", [cv.id, de])).reverse();
      const textos = msgs.map((m) => String(m.texto || m.texto_ia || '').trim()).filter(Boolean);
      if (!textos.length) continue;
      semPedido.push({ conversa_id: cv.id, nome: cv.nome, telefone: cv.telefone, quando: msgs.at(-1).criado_em, recebeu_link: Boolean(cv.link_em), chamou_equipe: cv.estado === 'humano' ? cv.humano_motivo : null, mensagens: textos.map((t) => t.slice(0, 200)) });
      if (semPedido.length >= 60) break;
    }
    return c.json({ de, dias, conversas: convs.length, chamadas: Object.values(grupos).sort((a, b) => b.n - a.n), sem_pedido: semPedido });
  });

  r.get('/eventos', async (c) => {
    const where = [], vals = [];
    const nivel = c.req.query('nivel');
    if (['info', 'aviso', 'erro'].includes(nivel)) { where.push('e.nivel = ?'); vals.push(nivel); }
    const tipo = texto(c.req.query('tipo'), 40);
    if (tipo) { where.push('e.tipo LIKE ?'); vals.push(tipo + '%'); }
    const lista = await db(c).all(`SELECT e.*, c.nome, c.telefone, c.canal FROM ia_eventos e LEFT JOIN ia_conversas c ON c.id = e.conversa_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY e.criado_em DESC LIMIT 200`, vals);
    return c.json(lista.map((x) => ({ ...x, dados: (() => { try { return JSON.parse(x.dados || 'null'); } catch { return null; } })() })));
  });

  /* Testar IA: conversa de teste por pessoa (canal 'teste'); passa pelo n8n inteiro, mas nada sai pelo WhatsApp */
  const conversaTeste = (c) => obterConversa(db(c), 'teste', 'teste:' + c.get('usuario').id, { nome: c.get('usuario').nome });
  r.get('/teste', async (c) => {
    const conv = await conversaTeste(c);
    const msgs = await db(c).all('SELECT id, autor, tipo, texto, estado, criado_em FROM ia_mensagens WHERE conversa_id = ? ORDER BY criado_em LIMIT 300', [conv.id]);
    const eventos = await db(c).all("SELECT tipo, nivel, dados, criado_em FROM ia_eventos WHERE conversa_id = ? ORDER BY criado_em DESC LIMIT 20", [conv.id]);
    return c.json({ conversa: conversaPublica(conv), mensagens: msgs, eventos: eventos.map((x) => ({ ...x, dados: (() => { try { return JSON.parse(x.dados || 'null'); } catch { return null; } })() })) });
  });
  r.post('/teste', async (c) => {
    const b = await corpo(c);
    const txt = texto(b.texto, 1000);
    if (!txt) return c.json({ erro: 'Escreva a mensagem.' }, 400);
    const conv = await conversaTeste(c);
    if (b.nome !== undefined) await db(c).run('UPDATE ia_conversas SET nome = ? WHERE id = ?', [texto(b.nome, 60) || null, conv.id]);
    await inserirMensagem(db(c), conv, { autor: 'cliente', texto: txt, estado: 'pendente' });
    const d = await dispararTeste(env(c), conv.id);
    if (!d.ok) await evento(db(c), 'ia.teste_sem_n8n', { conversa_id: conv.id, nivel: 'aviso', dados: { erro: d.erro } });
    return c.json({ ok: true, n8n: d.ok, erro: d.erro || null });
  });
  r.delete('/teste', async (c) => {
    const conv = await conversaTeste(c);
    await db(c).batch([
      ['DELETE FROM ia_mensagens WHERE conversa_id = ?', [conv.id]],
      ['DELETE FROM ia_eventos WHERE conversa_id = ?', [conv.id]],
      ["UPDATE ia_conversas SET estado = 'ativa', trava = NULL, trava_em = NULL, humano_motivo = NULL, humano_resumo = NULL, humano_em = NULL, previa = NULL, ultima_em = NULL, ultima_cliente_em = NULL, ultima_ia_em = NULL WHERE id = ?", [conv.id]],
    ]);
    return c.json({ ok: true });
  });

  /* Ver o que a IA recebe: o prompt montado com a configuração de agora (conversa de teste, ou uma de verdade) */
  r.get('/prompt', async (c) => {
    const cfg = await lerConfig(db(c));
    const id = c.req.query('conversa_id');
    const conv = (id && (await lerConversa(db(c), id))) || (await conversaTeste(c));
    const historico = (await db(c).all('SELECT * FROM ia_mensagens WHERE conversa_id = ? ORDER BY criado_em DESC LIMIT 30', [conv.id])).reverse();
    await resetarEsgotados(db(c));
    const catalogo = await carregarCatalogo(db(c));
    const bairros = await db(c).all('SELECT nome, taxa FROM bairros WHERE ativo = 1 ORDER BY ordem, nome');
    const lote = historico.length ? [] : [{ autor: 'cliente', tipo: 'texto', texto: 'Oi, vocês entregam na Enseada?', criado_em: agora() }];
    const p = montarPrompt({ cfg, env: env(c), conv, catalogo, bairros, historico, lote });
    return c.json({ system: p.system, entrada: p.entrada, caracteres: p.system.length + p.entrada.length, permissoes: p.permissoes });
  });

  return r;
}
