// node --test api/ia.test.js   (atendente de IA do WhatsApp: núcleo, guardas, proxy, rotas do n8n e do painel)
// Sem rede: Evolution, OpenAI e n8n são um fetch de mentira. TESTE_PG=1 roda em Postgres embutido (PGlite).
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { criarApp } from './app.js';
import { sqlite } from './db.js';
import { normalizarEvolution, origemDe, decidir, espera } from './ia/nucleo.js';
import { validarTurno, lerSaida } from './ia/guardas.js';
import { montarPrompt, permissoes } from './ia/prompt.js';
import { prepararCorpo, custo } from './ia/modelo.js';
import { PADRAO, lerConfig } from './config.js';
import { normalizarTel, variantesTel } from './util.js';
import { tokenCliente, lerTokenCliente } from './cliente-link.js';

const ENV = { ADMIN_KEY: 'chave', API_TOKEN: 'tok', EVOLUTION_URL: 'http://evo:8080', EVOLUTION_KEY: 'k-inst', EVOLUTION_INSTANCE: 'mineirao', WHATSAPP_AUTOMATICO: '0', OPENAI_API_KEY: 'sk-teste', IA_WEBHOOK_TOKEN: 'segredo-webhook', N8N_URL: 'http://n8n:5678' };
const db = process.env.TESTE_PG ? await (await import('./pglite.js')).pgliteDb() : sqlite(new DatabaseSync(':memory:'));
const app = criarApp(() => db);
let cookie = '';
let ip = 50;

const req = (path, init = {}, env = ENV) => { ip += 1; return app.request('http://x' + path, { ...init, headers: { 'content-type': 'application/json', cookie, 'cf-connecting-ip': '10.1.0.' + (ip % 250), ...(init.headers || {}) } }, env); };
const json = async (path, init, env) => { const r = await req(path, init, env); const t = await r.text(); let body; try { body = JSON.parse(t); } catch { body = t; } return { status: r.status, body }; };
const BEARER = { authorization: 'Bearer tok' };
const v1 = (path, body, env) => json('/api/v1' + path, { method: 'POST', body: JSON.stringify(body), headers: BEARER }, env);
const v1get = (path, env) => json('/api/v1' + path, { headers: BEARER }, env);
const adm = (path, method = 'GET', body) => json('/api/admin' + path, { method, body: body ? JSON.stringify(body) : undefined });

/* ---------- fetch de mentira: Evolution, OpenAI e n8n ---------- */
const fetchReal = globalThis.fetch;
let chamadas = [];
let roteiro = {};
function fetchFalso(url, init = {}) {
  const u = String(url);
  let corpo = init.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch {} }
  chamadas.push({ url: u, metodo: init.method || 'GET', corpo, headers: init.headers || {} });
  const resp = (obj, status = 200) => Promise.resolve(new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } }));
  if (u.includes('/message/sendText/')) return resp(roteiro.envio ? roteiro.envio(corpo) : { key: { id: 'EVO' + chamadas.length, fromMe: true } }, 201);
  if (u.includes('/instance/connectionState/')) return resp({ instance: { state: roteiro.estado || 'open' } });
  if (u.includes('/chat/getBase64FromMediaMessage/')) return resp({ base64: 'T2dnUw==', mimetype: 'audio/ogg; codecs=opus' });
  if (u.endsWith('/audio/transcriptions')) return resp({ text: 'quero uma marmita grande' });
  if (u.endsWith('/chat/completions')) return roteiro.llm ? roteiro.llm(corpo) : resp({ id: 'c1', model: corpo.model, choices: [{ message: { content: '{"acao":"responder","mensagens":["oi"]}' } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
  if (u.includes('/webhook/mineirao-teste/')) return resp({ ok: true }, roteiro.n8n || 200);
  return Promise.resolve(new Response('nao mapeado: ' + u, { status: 599 }));
}
afterEach(() => { globalThis.fetch = fetchReal; chamadas = []; roteiro = {}; });
const simular = () => { globalThis.fetch = fetchFalso; };

/* ---------- payloads da Evolution ---------- */
let seq = 0;
const upsert = (tel, msg, { fromMe = false, id, nome = 'Cliente Teste', jid } = {}) => ({
  event: 'messages.upsert', instance: 'mineirao', apikey: 'TOKEN-DA-INSTANCIA',
  data: { key: { remoteJid: jid || `${tel}@s.whatsapp.net`, fromMe, id: id || 'MSG' + (++seq) }, pushName: nome, message: typeof msg === 'string' ? { conversation: msg } : msg, messageTimestamp: 1 },
});
const entrada = (corpo, env) => v1('/ia/entrada', corpo, env);
const ligarIa = (extra = {}) => db.run("DELETE FROM config WHERE chave = 'ia'").then(() => db.run('INSERT INTO config (chave, valor) VALUES (?, ?)', ['ia', JSON.stringify({ ligada: true, modo_teste: false, ...extra })]));
const desligarIa = () => db.run("DELETE FROM config WHERE chave = 'ia'");
const conversaDe = (tel) => db.get("SELECT * FROM ia_conversas WHERE canal = 'whatsapp' AND telefone = ?", [tel]);
const msgsDe = async (tel) => db.all('SELECT * FROM ia_mensagens WHERE conversa_id = ? ORDER BY criado_em', [(await conversaDe(tel)).id]);
const envelhecer = (conversaId, segundos) => db.run('UPDATE ia_mensagens SET criado_em = ? WHERE conversa_id = ?', [new Date(Date.now() - segundos * 1000).toISOString(), conversaId]);

before(async () => {
  const r = await json('/api/setup', { method: 'POST', body: JSON.stringify({ email: 'dona@ia.com', senha: 'segredo1', nome: 'Dona' }), headers: { 'x-key': 'chave' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const abrir = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [['00:00', '23:59']]]));
  await db.run('INSERT INTO config (chave, valor) VALUES (?, ?)', ['horarios', JSON.stringify(abrir)]);
  const l = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'dona@ia.com', senha: 'segredo1' }) });
  cookie = (l.headers.get('set-cookie') || '').split(';')[0];
});

/* ================= unidades ================= */

test('normalização da Evolution: texto, áudio, foto, localização, grupo, status, reação e LID com o número ao lado', () => {
  const [t] = normalizarEvolution(upsert('5513991110000', 'oi'));
  assert.equal(t.telefone, '5513991110000'); assert.equal(t.tipo, 'texto'); assert.equal(t.texto, 'oi'); assert.equal(t.de_mim, false);
  const [a] = normalizarEvolution(upsert('5513991110000', { audioMessage: { seconds: 7, mimetype: 'audio/ogg' } }));
  assert.equal(a.tipo, 'audio'); assert.equal(a.midia.segundos, 7); assert.equal(a.midia.chave.id, a.externo_id);
  const [f] = normalizarEvolution(upsert('5513991110000', { imageMessage: { caption: 'olha', mimetype: 'image/jpeg' } }));
  assert.equal(f.tipo, 'imagem'); assert.equal(f.texto, 'olha');
  const [loc] = normalizarEvolution(upsert('5513991110000', { locationMessage: { degreesLatitude: -23.9, degreesLongitude: -46.2, address: 'Rua Bolívia' } }));
  assert.match(loc.texto, /localização: Rua Bolívia/);
  assert.equal(normalizarEvolution(upsert('120363@g.us', 'oi', { jid: '120363@g.us' }))[0].ignorar, 'grupo');
  assert.equal(normalizarEvolution(upsert('x', 'oi', { jid: 'status@broadcast' }))[0].ignorar, 'status_ou_canal');
  assert.equal(normalizarEvolution(upsert('5513991110000', { reactionMessage: { text: '👍' } }))[0].ignorar, 'reacao');
  const lid = upsert('x', 'oi', { jid: '12345678901234@lid' });
  lid.data.key.senderPn = '5513991112222@s.whatsapp.net';
  assert.equal(normalizarEvolution(lid)[0].telefone, '5513991112222');
  assert.equal(normalizarEvolution({ ...upsert('5513991110000', 'oi'), instance: 'outra' }, { EVOLUTION_INSTANCE: 'mineirao' })[0].ignorar, 'outra_instancia');
  assert.equal(normalizarEvolution({ event: 'connection.update', data: {} })[0].ignorar, 'evento_connection.update');
  const eph = normalizarEvolution(upsert('5513991110000', { ephemeralMessage: { message: { extendedTextMessage: { text: 'sumindo' } } } }))[0];
  assert.equal(eph.texto, 'sumindo');
});

test('origem: etiqueta do site/cardápio no fim da mensagem e anúncio (CTWA)', () => {
  assert.deepEqual(origemDe('Olá! Vim pelo site 🙂\n\n[SITE]', null), { origem: 'site', texto: 'Olá! Vim pelo site 🙂' });
  assert.equal(origemDe('oi [IG]', null).origem, 'ig');
  assert.equal(origemDe('oi [XPTO]', null).origem, null);
  assert.equal(origemDe('oi', { externalAdReply: { sourceType: 'ad', title: 'Marmitex R$ 25' } }).origem, 'anuncio');
});

test('guardas: preço barrado com cardápio demonstrativo, link só o permitido, travessão, teto de bolhas, silêncio e erro', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  const perm = { precos: false, linkCardapio: null, site: 'https://restaurantemineirao.com.br' };
  let v = validarTurno({ acao: 'responder', mensagens: ['O marmitex P sai por R$ 25,90 — e o G por 32 reais.', 'Veja em https://evil.com/x e https://restaurantemineirao.com.br'] }, { cfg, perm });
  assert.equal(v.acao, 'enviar');
  assert.ok(!/R\$|reais|—|evil/.test(v.mensagens.join(' ')), v.mensagens.join(' | '));
  assert.match(v.mensagens[0], /valor a confirmar/);
  assert.match(v.mensagens[1], /https:\/\/restaurantemineirao\.com\.br/);
  assert.ok(v.avisos.includes('preco_removido') && v.avisos.includes('link_removido') && v.avisos.includes('travessao'));
  // com preço liberado o valor passa; "15 min" e "2 marmitex" nunca são preço
  v = validarTurno({ acao: 'responder', mensagens: ['R$ 25,90 e chega em 15 min, 2 marmitex'] }, { cfg, perm: { ...perm, precos: true } });
  assert.equal(v.mensagens[0], 'R$ 25,90 e chega em 15 min, 2 marmitex');
  v = validarTurno({ acao: 'responder', mensagens: ['a', 'b', 'c', 'd', 'e'] }, { cfg, perm });
  assert.equal(v.mensagens.length, 3); assert.equal(v.mensagens[2], 'c\n\nd\n\ne');
  assert.equal(validarTurno({ acao: 'aguardar', mensagens: [] }, { cfg, perm, lote: ['obrigado!'] }).acao, 'silencio');
  assert.equal(validarTurno({ acao: 'aguardar', mensagens: [] }, { cfg, perm, lote: ['tem feijoada?'] }).motivo, 'ia_ficou_em_silencio');
  const h = validarTurno({ acao: 'chamar_humano', mensagens: [], motivo: 'reclamacao', resumo: 'Marmita fria' }, { cfg, perm });
  assert.equal(h.acao, 'humano'); assert.equal(h.motivo, 'reclamacao'); assert.equal(h.mensagens[0], cfg.ia.msg_humano);
  assert.equal(validarTurno({ acao: 'chamar_humano', motivo: 'xpto' }, { cfg, perm }).motivo, 'outro');
  assert.equal(validarTurno(null, { cfg, perm }).motivo, 'ia_resposta_ilegivel');
  assert.equal(validarTurno({ acao: 'dançar' }, { cfg, perm }).motivo, 'ia_acao_invalida');
  assert.equal(validarTurno(null, { cfg, perm, erro: '429 limite_diario' }).motivo, 'limite_de_gasto');
  assert.deepEqual(lerSaida('```json\n{"acao":"responder","mensagens":["x"]}\n```'), { acao: 'responder', mensagens: ['x'] });
  assert.deepEqual(lerSaida({ output: '{"acao":"aguardar","mensagens":[]}' }), { acao: 'aguardar', mensagens: [] });
  assert.equal(lerSaida('texto solto sem json').solto, true);
});

test('prompt: sem preço e sem link com o cardápio bloqueado; no ar, link com origem=zap (preço só depois de validar)', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  const conv = { canal: 'whatsapp', telefone: '5513991110000', nome: 'Ana', origem: 'ig' };
  const catalogo = { categorias: [{ nome: 'Marmitex', ativo: 1, produtos: [{ nome: 'Marmitex', ativo: 1, preco: 25, variacoes: [{ nome: 'P', preco: 22 }, { nome: 'G', preco: 30 }], esgotado: 1 }] }] };
  let p = montarPrompt({ cfg, conv, catalogo, bairros: [{ nome: 'Enseada', taxa: 5 }], lote: [{ autor: 'cliente', tipo: 'texto', texto: 'oi', criado_em: new Date().toISOString() }] });
  assert.match(p.system, /Preços \(IMPORTANTE\)/); assert.doesNotMatch(p.system, /R\$/);
  assert.match(p.system, /Marmitex \(P, G\) \[ESGOTADO HOJE\]/); assert.match(p.system, /Chegou pelo Instagram/);
  assert.match(p.system, /Não mande links/); assert.match(p.entrada, /Mensagens novas do cliente/);
  // cardápio no ar e ainda demonstrativo (16/11, ideia do Luiz): manda o link, mas valor nenhum no chat
  cfg.loja.url_cardapio = 'https://cardapio.restaurantemineirao.com.br/cardapio/';
  const lib = { DOMINIO: 'restaurantemineirao.com.br', CARDAPIO_LIBERADO: '1' };
  const pd = permissoes(cfg, lib);
  assert.equal(pd.precos, false); assert.equal(pd.linkCardapio, 'https://cardapio.restaurantemineirao.com.br/cardapio/?origem=zap');
  p = montarPrompt({ cfg, env: lib, conv, catalogo, bairros: [{ nome: 'Enseada', taxa: 5 }] });
  assert.match(p.system, /Como pedir \(o seu objetivo principal\)/); assert.match(p.system, /\?origem=zap/);
  assert.doesNotMatch(p.system, /R\$/); assert.match(p.system, /mande o link do cardápio \(os valores estão lá\)/);
  assert.match(p.system, /A equipe confirma o pedido e o total/);
  assert.match(montarPrompt({ cfg, env: { ...lib, EVOLUTION_URL: 'http://e', EVOLUTION_KEY: 'k', EVOLUTION_INSTANCE: 'i' }, conv, catalogo }).system, /recebe aqui no WhatsApp a confirmação com o valor total/);
  assert.equal(validarTurno({ acao: 'responder', mensagens: ['Pede por aqui: ' + pd.linkCardapio + ' (R$ 22,00)'] }, { cfg, perm: pd }).mensagens[0], 'Pede por aqui: ' + pd.linkCardapio + ' (valor a confirmar)');
  // falou do cardápio sem o link: o link vai junto (numa mensagem só dele); já mandado há pouco, não repete
  const sem = validarTurno({ acao: 'responder', mensagens: ['Oi! Pode fazer seu pedido pelo nosso cardápio online 😊'] }, { cfg, perm: pd });
  assert.deepEqual(sem.mensagens, ['Oi! Pode fazer seu pedido pelo nosso cardápio online 😊', pd.linkCardapio]); assert.ok(sem.avisos.includes('link_acrescentado'));
  assert.equal(validarTurno({ acao: 'responder', mensagens: ['É pelo cardápio, como te mandei.'] }, { cfg, perm: pd, linkRecente: true }).mensagens.length, 1);
  assert.equal(validarTurno({ acao: 'responder', mensagens: ['Entregamos na Enseada, sim!'] }, { cfg, perm: pd }).mensagens.length, 1);
  assert.equal(validarTurno({ acao: 'responder', mensagens: ['a', 'b', 'veja o cardápio'] }, { cfg, perm: pd }).mensagens[2], 'veja o cardápio\n' + pd.linkCardapio);
  // prometeu consultar a equipe numa resposta comum: vira chamar a equipe, com o que o cliente escreveu no resumo
  const prom = validarTurno({ acao: 'responder', mensagens: ['Entregamos no Jardim Las Palmas, sim!', 'Sobre vale-refeição, vou confirmar com a equipe pra não te passar informação errada.'] }, { cfg, perm: pd, lote: ['aceita vale refeição?'] });
  assert.equal(prom.acao, 'humano'); assert.equal(prom.motivo, 'outro'); assert.equal(prom.mensagens.length, 2);
  assert.match(prom.resumo, /aceita vale refeição/); assert.ok(prom.avisos.includes('promessa_virou_chamada'));
  assert.equal(validarTurno({ acao: 'responder', mensagens: ['Vou ver aqui no cardápio pra você.'] }, { cfg, perm: pd, linkRecente: true }).acao, 'enviar');
  assert.equal(validarTurno({ acao: 'responder', mensagens: ['A equipe confirma o total quando aceitar o pedido.'] }, { cfg, perm: pd, linkRecente: true }).acao, 'enviar');
  cfg.loja.demonstrativo = false;
  assert.equal(permissoes(cfg, { DOMINIO: 'restaurantemineirao.com.br', CARDAPIO_LIBERADO: '0' }).linkCardapio, null);
  const perm = permissoes(cfg, { DOMINIO: 'restaurantemineirao.com.br', CARDAPIO_LIBERADO: '1' });
  assert.equal(perm.linkCardapio, 'https://cardapio.restaurantemineirao.com.br/cardapio/?origem=zap');
  p = montarPrompt({ cfg, env: { DOMINIO: 'restaurantemineirao.com.br', CARDAPIO_LIBERADO: '1' }, conv, catalogo, bairros: [{ nome: 'Enseada', taxa: 5 }] });
  assert.match(p.system, /P R\$ 22,00/); assert.match(p.system, /Enseada \(R\$ 5,00\)/); assert.match(p.system, /\?origem=zap/);
});

test('proxy: modelo de raciocínio sem temperature e com max_completion_tokens; clássico ao contrário; custo nunca zero', () => {
  const r = prepararCorpo({ model: 'x', temperature: 0.3, max_tokens: 900, stream: true, stream_options: {} }, 'gpt-6-sol', 'low');
  assert.equal(r.temperature, undefined); assert.equal(r.max_completion_tokens, 900); assert.equal(r.max_tokens, undefined);
  assert.equal(r.reasoning_effort, 'low'); assert.equal(r.stream, false); assert.equal(r.stream_options, undefined);
  const c = prepararCorpo({ temperature: 0.3, max_completion_tokens: 300 }, 'gpt-4o-mini', 'low');
  assert.equal(c.temperature, 0.3); assert.equal(c.max_tokens, 300); assert.equal(c.reasoning_effort, undefined);
  assert.equal(custo('gpt-6-sol', 1e6, 1e6), 12);
  assert.ok(custo('modelo-desconhecido', 1e6, 0) > 0);
});

/* ================= entrada: quem responde ================= */

test('entrada: IA desligada só registra; modo de teste só atende a lista; ligada responde; repetida é ignorada', async () => {
  await desligarIa();
  const tel = '5513991230001';
  let r = await entrada(upsert(tel, 'Olá! Vim pelo site 🙂\n\n[SITE]'));
  assert.equal(r.status, 200); assert.deepEqual(r.body.processar, []); assert.equal(r.body.itens[0].motivo, 'desligada');
  let conv = await conversaDe(tel);
  assert.equal(conv.origem, 'site'); assert.equal(conv.nome, 'Cliente Teste');
  assert.equal((await msgsDe(tel))[0].texto, 'Olá! Vim pelo site 🙂');
  assert.equal((await msgsDe(tel))[0].estado, 'ignorada');
  assert.equal(JSON.stringify(r.body).includes('TOKEN-DA-INSTANCIA'), false);

  await ligarIa({ modo_teste: true, telefones_teste: ['5513999990000'] });
  r = await entrada(upsert(tel, 'oi de novo'));
  assert.equal(r.body.itens[0].motivo, 'fora_do_teste');
  await ligarIa({ modo_teste: true, telefones_teste: [tel] });
  const corpo = upsert(tel, 'tem feijoada hoje?');
  r = await entrada(corpo);
  assert.deepEqual(r.body.processar, [conv.id]);
  r = await entrada(corpo);
  assert.equal(r.body.itens[0].motivo, 'repetida');
  assert.equal((await entrada(upsert('5513', 'oi'))).body.itens[0].motivo, 'sem_telefone');
  assert.equal((await json('/api/v1/ia/entrada', { method: 'POST', body: '{}' })).status, 401);
});

test('humano: resposta pelo celular pausa a IA; eco da IA (pelo id ou pelo texto) não pausa; pausa vence sozinha', async () => {
  await ligarIa();
  simular();
  const tel = '5513991230002';
  await entrada(upsert(tel, 'oi'));
  const conv = await conversaDe(tel);
  // a IA manda uma bolha (ciclo de verdade: trava, enviar)
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'e1' });
  roteiro.envio = () => ({ key: { id: 'IAOUT1' } });
  let r = await v1('/ia/enviar', { conversa_id: conv.id, execucao: 'e1', texto: 'Oi! Tem feijoada sim 😋' });
  assert.equal(r.body.ok, true);
  const envio = chamadas.find((c) => c.url.includes('/message/sendText/'));
  assert.equal(envio.corpo.linkPreview, false); assert.equal(envio.corpo.number, tel); assert.equal(envio.headers.apikey, 'k-inst');
  // eco pelo id
  r = await entrada(upsert(tel, 'Oi! Tem feijoada sim 😋', { fromMe: true, id: 'IAOUT1' }));
  assert.equal(r.body.itens[0].motivo, 'eco');
  // eco pelo texto (webhook antes da resposta do envio): mensagem da IA ainda sem id
  await db.run("INSERT INTO ia_mensagens (id, conversa_id, autor, tipo, texto, estado, criado_em) VALUES ('m-eco', ?, 'ia', 'texto', 'Chega em 40 min', 'enviando', ?)", [conv.id, new Date().toISOString()]);
  r = await entrada(upsert(tel, 'Chega em 40 min', { fromMe: true, id: 'IAOUT2' }));
  assert.equal(r.body.itens[0].motivo, 'eco');
  assert.equal((await db.get("SELECT externo_id FROM ia_mensagens WHERE id = 'm-eco'")).externo_id, 'IAOUT2');
  assert.equal((await conversaDe(tel)).estado, 'ativa');
  // equipe respondeu pelo celular
  r = await entrada(upsert(tel, 'Aqui é a Leticia, já te atendo', { fromMe: true }));
  assert.equal(r.body.itens[0].acao, 'pausou');
  let c2 = await conversaDe(tel);
  assert.equal(c2.estado, 'pausada'); assert.equal(c2.pausa_motivo, 'equipe'); assert.ok(c2.pausada_ate > new Date().toISOString());
  assert.equal((await msgsDe(tel)).at(-1).autor, 'equipe');
  r = await entrada(upsert(tel, 'blz'));
  assert.equal(r.body.itens[0].motivo, 'pausada');
  // pausa vencida: volta para a IA na próxima mensagem
  await db.run('UPDATE ia_conversas SET pausada_ate = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), conv.id]);
  r = await entrada(upsert(tel, 'e agora?'));
  assert.deepEqual(r.body.processar, [conv.id]);
  assert.equal((await conversaDe(tel)).estado, 'ativa');
  await v1('/ia/concluir', { conversa_id: conv.id, execucao: 'e1' });
});

test('aviso de pedido (envio automático) fica na conversa como sistema e o eco dele não pausa a IA', async () => {
  await ligarIa();
  simular();
  const tel = '5513991230003';
  roteiro.envio = () => ({ key: { id: 'AVISO1' } });
  const { notificar } = await import('./notificar.js');
  const cfg = await lerConfig(db);
  const pedido = { id: 'p-aviso', codigo: 'MN-0999', token: 't', nome: 'Rui', cliente_tel: tel, modo: 'retirada', total: 30, taxa: 0, desconto: 0, pagamento: 'Pix', status: 'preparando', criado_em: new Date().toISOString() };
  const st = await notificar({ ...ENV, WHATSAPP_AUTOMATICO: '1' }, db, cfg, pedido, [{ qtd: 1, nome: 'Marmita', total: 30 }], 'confirmacao', {});
  assert.equal(st, 'enviado');
  const m = (await msgsDe(tel)).at(-1);
  assert.equal(m.autor, 'sistema'); assert.equal(m.externo_id, 'AVISO1'); assert.equal(m.estado, 'enviada');
  const r = await entrada(upsert(tel, m.texto, { fromMe: true, id: 'AVISO1' }));
  assert.equal(r.body.itens[0].motivo, 'eco');
  assert.equal((await conversaDe(tel)).estado, 'ativa');
});

/* ================= o ciclo do n8n 10, passo a passo ================= */

test('ciclo: trava única, espera o cliente terminar, lote, contexto, turno com guardas, conferência e envio', async () => {
  await ligarIa();
  simular();
  const tel = '5513991230004';
  await entrada(upsert(tel, 'oi, quanto custa o marmitex?'));
  await entrada(upsert(tel, 'e entrega na Enseada?'));
  const conv = await conversaDe(tel);
  assert.equal((await v1('/ia/travar', { conversa_id: conv.id, execucao: 'x1' })).body.conseguiu, true);
  assert.equal((await v1('/ia/travar', { conversa_id: conv.id, execucao: 'x2' })).body.conseguiu, false);
  let e = await v1('/ia/espera', { conversa_id: conv.id, execucao: 'x1', iteracao: 0 });
  assert.ok(e.body.esperar >= 1 && e.body.esperar <= 12, JSON.stringify(e.body));
  assert.equal((await v1('/ia/espera', { conversa_id: conv.id, execucao: 'x2' })).body.motivo, 'trava_perdida');
  await envelhecer(conv.id, 20);
  e = await v1('/ia/espera', { conversa_id: conv.id, execucao: 'x1', iteracao: 1 });
  assert.deepEqual(e.body, { esperar: 0, pendentes: 2 });
  const l = await v1('/ia/lote', { conversa_id: conv.id, execucao: 'x1' });
  assert.equal(l.body.mensagens, 2); assert.deepEqual(l.body.midias, []);
  const ctx = await v1('/ia/contexto', { conversa_id: conv.id, execucao: 'x1' });
  assert.equal(ctx.body.ok, true);
  assert.equal(ctx.body.modelo, `mineirao:atendente:${conv.id}`);
  assert.match(ctx.body.entrada, /quanto custa o marmitex\?/); assert.match(ctx.body.entrada, /entrega na Enseada/);
  assert.match(ctx.body.system, /Preços \(IMPORTANTE\)/);
  const t = await v1('/ia/turno', { conversa_id: conv.id, execucao: 'x1', saida: { output: '{"acao":"responder","mensagens":["O marmitex sai a R$ 25 — entregamos na Enseada sim!"]}' }, ferramentas: [{ nome: 'consultar_cardapio', entrada: { busca: 'marmitex' } }] });
  assert.equal(t.body.acao, 'enviar');
  assert.equal(t.body.mensagens[0], 'O marmitex sai a valor a confirmar, entregamos na Enseada sim!');
  assert.deepEqual((await v1('/ia/pre-envio', { conversa_id: conv.id, execucao: 'x1' })).body, { acao: 'enviar' });
  const env = await v1('/ia/enviar', { conversa_id: conv.id, execucao: 'x1', texto: t.body.mensagens[0] });
  assert.equal(env.body.ok, true);
  assert.deepEqual((await v1('/ia/concluir', { conversa_id: conv.id, execucao: 'x1' })).body, { pendentes: 0 });
  const msgs = await msgsDe(tel);
  assert.deepEqual(msgs.map((m) => [m.autor, m.estado]), [['cliente', 'respondida'], ['cliente', 'respondida'], ['ia', 'enviada']]);
  assert.equal((await conversaDe(tel)).trava, null);
  const ev = await db.get("SELECT dados FROM ia_eventos WHERE conversa_id = ? AND tipo = 'ia.respondeu'", [conv.id]);
  assert.match(ev.dados, /preco_removido/); assert.match(ev.dados, /consultar_cardapio/);
});

test('ciclo: mensagem nova antes do envio reprocessa tudo junto; humano chamado ainda manda o aviso', async () => {
  await ligarIa();
  simular();
  const tel = '5513991230005';
  await entrada(upsert(tel, 'quero pedir'));
  const conv = await conversaDe(tel);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'r1' });
  await v1('/ia/lote', { conversa_id: conv.id, execucao: 'r1' });
  await entrada(upsert(tel, 'uma marmita G'));
  assert.deepEqual((await v1('/ia/pre-envio', { conversa_id: conv.id, execucao: 'r1' })).body, { acao: 'reprocessar', novas: 1 });
  await v1('/ia/devolver', { conversa_id: conv.id, execucao: 'r1' });
  assert.equal((await v1('/ia/lote', { conversa_id: conv.id, execucao: 'r1' })).body.mensagens, 2);
  // a IA decide chamar a equipe com o resumo do pedido
  const t = await v1('/ia/turno', { conversa_id: conv.id, execucao: 'r1', saida: '{"acao":"chamar_humano","mensagens":["Já chamo a equipe pra fechar!"],"motivo":"pedido","resumo":"Quer 1 marmita G para entrega."}' });
  assert.equal(t.body.acao, 'humano');
  let c = await conversaDe(tel);
  assert.equal(c.estado, 'humano'); assert.equal(c.humano_motivo, 'pedido'); assert.equal(c.humano_resumo, 'Quer 1 marmita G para entrega.');
  await entrada(upsert(tel, 'oi?'));
  assert.deepEqual((await v1('/ia/pre-envio', { conversa_id: conv.id, execucao: 'r1' })).body, { acao: 'enviar' });
  assert.equal((await v1('/ia/enviar', { conversa_id: conv.id, execucao: 'r1', texto: t.body.mensagens[0] })).body.ok, true);
  await v1('/ia/concluir', { conversa_id: conv.id, execucao: 'r1' });
  // a fila aparece no polling do painel
  const pol = await adm('/pedidos');
  assert.ok(pol.body.ia.humano.some((x) => x.id === conv.id && x.humano_motivo === 'pedido'));
  // equipe devolve à IA pelo painel
  const ret = await adm(`/ia/conversas/${conv.id}/retomar`, 'POST', {});
  assert.equal(ret.body.estado, 'ativa');
  c = await conversaDe(tel);
  assert.equal(c.estado, 'ativa');
});

test('humano: envio em massa da equipe (cardápio do dia aos clientes fixos) não pausa; mensagem pessoal pausa', async () => {
  await ligarIa();
  simular();
  const CARDAPIO = 'OUTRAS OPÇÕES DO DIA: Frango à Milanesa, Sobrecoxa assada, Carne de panela. Marmitex G R$ 40, M R$ 30';
  const [a, b, c, d] = ['5513991230051', '5513991230052', '5513991230053', '5513991230054'];
  // c estava conversando com a equipe antes do envio: continua com a equipe
  await entrada(upsert(c, 'oi, tem feijoada?'));
  await entrada(upsert(c, 'Tem sim! Já separo pra você', { fromMe: true }));
  assert.equal((await conversaDe(c)).estado, 'pausada');
  // o primeiro destinatário ainda parece mensagem pessoal: pausa...
  let r = await entrada(upsert(a, CARDAPIO, { fromMe: true }));
  assert.equal(r.body.itens[0].acao, 'pausou');
  // ...e o mesmo texto chegando à segunda conversa mostra que é envio em massa: nenhuma das duas fica pausada
  r = await entrada(upsert(b, CARDAPIO, { fromMe: true }));
  assert.equal(r.body.itens[0].motivo, 'equipe_difusao');
  assert.equal((await conversaDe(a)).estado, 'ativa'); assert.equal((await conversaDe(b)).estado, 'ativa');
  r = await entrada(upsert(c, CARDAPIO, { fromMe: true }));
  assert.equal(r.body.itens[0].motivo, 'equipe_difusao');
  assert.equal((await conversaDe(c)).estado, 'pausada', 'a conversa que já estava com a equipe continua com ela');
  assert.equal((await msgsDe(b)).at(-1).autor, 'equipe', 'o envio fica no histórico');
  // o cliente responde ao cardápio: a IA atende
  r = await entrada(upsert(b, 'quero uma M de milanesa'));
  assert.deepEqual(r.body.processar, [(await conversaDe(b)).id]);
  // mensagem curta repetida ("Bom dia!") não é envio em massa: segue pausando
  await entrada(upsert(c, 'Bom dia!', { fromMe: true }));
  r = await entrada(upsert(d, 'Bom dia!', { fromMe: true }));
  assert.equal(r.body.itens[0].acao, 'pausou');
});

test('prompt: prato do dia da semana inteira a partir de hoje, com hoje e amanhã marcados e sem os "N/A"', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  cfg.prato_do_dia = { 0: 'N/A', 1: 'N/A', 2: 'Feijão tropeiro', 3: 'Feijoada', 4: 'Carne moída com quiabo', 5: 'Frango à parmegiana', 6: 'Feijoada' };
  const conv = { canal: 'whatsapp', telefone: '5513991110000', nome: 'Ana' };
  const agora = new Date('2026-11-18T16:00:00-03:00'); // quarta
  const { system } = montarPrompt({ cfg, conv, agora });
  assert.match(system, /- quarta-feira \(hoje\): Feijoada/);
  assert.match(system, /- quinta-feira \(amanhã\): Carne moída com quiabo/);
  assert.match(system, /- terça-feira: Feijão tropeiro/);
  assert.doesNotMatch(system, /N\/A/); assert.doesNotMatch(system, /domingo:|segunda-feira:/);
  assert.ok(system.indexOf('quarta-feira (hoje)') < system.indexOf('terça-feira: Feijão'), 'começa por hoje');
  cfg.prato_do_dia = { 0: '', 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' };
  assert.doesNotMatch(montarPrompt({ cfg, conv, agora }).system, /Prato do dia/);
});

test('ciclo: contexto recusa conversa pausada e solta a trava; envio para se a equipe assumir no meio', async () => {
  await ligarIa();
  simular();
  const tel = '5513991230006';
  await entrada(upsert(tel, 'oi'));
  const conv = await conversaDe(tel);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'p1' });
  await v1('/ia/lote', { conversa_id: conv.id, execucao: 'p1' });
  await entrada(upsert(tel, 'Deixa que eu respondo', { fromMe: true }));
  // a conferência antes do envio também recusa e solta a trava
  assert.deepEqual((await v1('/ia/pre-envio', { conversa_id: conv.id, execucao: 'p1' })).body, { acao: 'abortar', motivo: 'pausada' });
  assert.equal((await conversaDe(tel)).trava, null);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'p1' });
  let r = await v1('/ia/contexto', { conversa_id: conv.id, execucao: 'p1' });
  assert.deepEqual(r.body, { ok: false, motivo: 'pausada' });
  assert.equal((await conversaDe(tel)).trava, null);
  // enviar com a conversa pausada não manda nada
  await db.run('UPDATE ia_conversas SET trava = ? WHERE id = ?', ['p2', conv.id]);
  r = await v1('/ia/enviar', { conversa_id: conv.id, execucao: 'p2', texto: 'oi' });
  assert.deepEqual(r.body, { ok: false, motivo: 'pausada' });
  assert.equal(chamadas.filter((c) => c.url.includes('sendText')).length, 0);
  await db.run('UPDATE ia_conversas SET trava = NULL WHERE id = ?', [conv.id]);
});

test('mídia: áudio baixado da Evolution e transcrito; leitura desligada vira aviso; uso registrado', async () => {
  await ligarIa();
  simular();
  const tel = '5513991230007';
  await entrada(upsert(tel, { audioMessage: { seconds: 12, mimetype: 'audio/ogg' } }));
  const conv = await conversaDe(tel);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'a1' });
  const l = await v1('/ia/lote', { conversa_id: conv.id, execucao: 'a1' });
  assert.equal(l.body.midias.length, 1);
  const m = await v1('/ia/midia', { mensagem_id: l.body.midias[0] });
  assert.deepEqual(m.body, { ok: true, texto_ia: 'quero uma marmita grande' });
  const base = chamadas.find((c) => c.url.includes('getBase64FromMediaMessage'));
  assert.equal(base.corpo.message.key.id, (await msgsDe(tel))[0].externo_id);
  const uso = await db.get("SELECT * FROM ia_uso WHERE conversa_id = ? AND tipo = 'audio'", [conv.id]);
  assert.equal(Number(uso.segundos), 12); assert.ok(Number(uso.custo) > 0);
  const ctx = await v1('/ia/contexto', { conversa_id: conv.id, execucao: 'a1' });
  assert.match(ctx.body.entrada, /\[áudio, transcrito\] quero uma marmita grande/);
  await v1('/ia/concluir', { conversa_id: conv.id, execucao: 'a1' });
  await ligarIa({ ler_imagem: false });
  await entrada(upsert(tel, { imageMessage: { mimetype: 'image/jpeg' } }));
  const foto = (await msgsDe(tel)).at(-1);
  assert.match((await v1('/ia/midia', { mensagem_id: foto.id })).body.texto_ia, /não vê fotos/);
});

test('erro no n8n: solta a trava, guarda o erro e passa a conversa para a equipe', async () => {
  await ligarIa();
  const tel = '5513991230008';
  await entrada(upsert(tel, 'oi'));
  const conv = await conversaDe(tel);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: '777' });
  await v1('/ia/lote', { conversa_id: conv.id, execucao: '777' });
  const r = await v1('/ia/erro', { execucao: '777', workflow: 'mineirao - 10 - pipeline IA', no: 'Contexto', mensagem: 'boom' });
  assert.equal(r.body.conversa_id, conv.id);
  const c = await conversaDe(tel);
  assert.equal(c.trava, null); assert.equal(c.estado, 'humano'); assert.equal(c.humano_motivo, 'falha_tecnica');
  assert.equal((await msgsDe(tel))[0].estado, 'erro');
  assert.ok(await db.get("SELECT id FROM ia_eventos WHERE tipo = 'n8n.erro' AND nivel = 'erro' AND conversa_id = ?", [conv.id]));
  assert.equal((await v1('/ia/erro', { execucao: 'sem-trava', mensagem: 'x' })).body.conversa_id, null);
});

test('vigia: pausa vencida volta, trava esquecida solta, mensagem parada volta ao n8n, queda do WhatsApp só na 2ª leitura', async () => {
  await ligarIa();
  simular();
  const t1 = '5513991230009', t2 = '5513991230010', t3 = '5513991230011';
  await entrada(upsert(t1, 'oi')); await entrada(upsert(t2, 'oi')); await entrada(upsert(t3, 'oi'));
  const [c1, c2, c3] = [await conversaDe(t1), await conversaDe(t2), await conversaDe(t3)];
  await db.run("UPDATE ia_conversas SET estado = 'pausada', pausada_ate = ? WHERE id = ?", [new Date(Date.now() - 5000).toISOString(), c1.id]);
  await db.run('UPDATE ia_conversas SET trava = ?, trava_em = ? WHERE id = ?', ['velha', new Date(Date.now() - 11 * 60000).toISOString(), c2.id]);
  await envelhecer(c3.id, 200);
  roteiro.estado = 'open';
  let r = await v1('/ia/vigia', {});
  assert.ok(r.body.presas.includes(c3.id)); assert.ok(r.body.retomadas >= 1); assert.ok(r.body.travas_soltas >= 1);
  assert.equal((await conversaDe(t1)).estado, 'ativa'); assert.equal((await conversaDe(t2)).trava, null);
  assert.equal(r.body.whatsapp, 'open');
  roteiro.estado = 'close';
  assert.equal((await v1('/ia/vigia', {})).body.whatsapp, 'open'); // 1ª leitura de queda: ainda não
  roteiro.estado = 'close';
  assert.equal((await v1('/ia/vigia', {})).body.whatsapp, 'close');
  assert.ok(await db.get("SELECT id FROM ia_eventos WHERE tipo = 'whatsapp.desconectado'"));
  assert.equal((await adm('/pedidos')).body.ia.whatsapp, 'close');
  roteiro.estado = 'open';
  assert.equal((await v1('/ia/vigia', {})).body.whatsapp, 'open');
  // limpa para os próximos testes
  await db.run("UPDATE ia_mensagens SET estado = 'ignorada' WHERE estado = 'pendente'");
});

/* ================= proxy de LLM e ferramentas ================= */

test('proxy de LLM: troca o modelo pelo da tela, registra o gasto da conversa, recusa sem chave, sem prefixo e acima do teto', async () => {
  await ligarIa({ modelo: 'gpt-6-sol', limite_dia_usd: 1 });
  simular();
  const tel = '5513991230012';
  await entrada(upsert(tel, 'oi'));
  const conv = await conversaDe(tel);
  const corpo = { model: `mineirao:atendente:${conv.id}`, messages: [{ role: 'user', content: 'oi' }], temperature: 0.4, max_tokens: 500 };
  let r = await v1('/llm/chat/completions', corpo);
  assert.equal(r.status, 200);
  const enviado = chamadas.find((c) => c.url.endsWith('/chat/completions'));
  assert.equal(enviado.corpo.model, 'gpt-6-sol'); assert.equal(enviado.corpo.temperature, undefined); assert.equal(enviado.corpo.max_completion_tokens, 500);
  assert.equal(enviado.headers.authorization, 'Bearer sk-teste');
  const uso = await db.get("SELECT * FROM ia_uso WHERE conversa_id = ? AND tipo = 'atendente'", [conv.id]);
  assert.equal(Number(uso.entrada), 1000); assert.equal(Number(uso.saida), 100); assert.equal(Number(uso.custo), 0.003);
  assert.equal((await v1('/llm/chat/completions', { ...corpo, model: 'gpt-4o' })).status, 400);
  assert.equal((await v1('/llm/chat/completions', corpo, { ...ENV, OPENAI_API_KEY: '' })).status, 424);
  // recusa por nome do teto de tokens: tenta de novo uma vez
  let n = 0;
  roteiro.llm = (b) => (++n === 1 ? new Response(JSON.stringify({ error: { message: "Unsupported parameter: 'max_completion_tokens'. Use 'max_tokens' instead." } }), { status: 400 }) : new Response(JSON.stringify({ model: 'gpt-6-sol', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 }));
  assert.equal((await v1('/llm/chat/completions', corpo)).status, 200);
  assert.equal(n, 2);
  // ferramentas + esforço (gpt-6-sol no /chat/completions, 16/11): repete com 'none' e, dali em diante, já manda 'none'
  const comFerramentas = { ...corpo, tools: [{ type: 'function', function: { name: 'consultar_cardapio', parameters: { type: 'object', properties: {} } } }] };
  const esforcos = [];
  roteiro.llm = (b) => {
    esforcos.push(b.reasoning_effort);
    return b.reasoning_effort === 'none'
      ? new Response(JSON.stringify({ model: 'gpt-6-sol', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
      : new Response(JSON.stringify({ error: { message: "Function tools with reasoning_effort are not supported for gpt-6-sol in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'." } }), { status: 400 });
  };
  assert.equal((await v1('/llm/chat/completions', comFerramentas)).status, 200);
  assert.deepEqual(esforcos, ['low', 'none']);
  assert.equal((await v1('/llm/chat/completions', comFerramentas)).status, 200);
  assert.deepEqual(esforcos, ['low', 'none', 'none'], 'a segunda chamada já vai com none, sem recusa');
  roteiro.llm = (b) => { esforcos.push(b.reasoning_effort); return new Response(JSON.stringify({ model: 'gpt-6-sol', choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 }); };
  assert.equal((await v1('/llm/chat/completions', corpo)).status, 200);
  assert.equal(esforcos.at(-1), 'low', 'sem ferramentas, o esforço da tela continua valendo');
  await db.run('INSERT INTO ia_uso (id, tipo, modelo, custo, dia, criado_em) VALUES (?, ?, ?, ?, ?, ?)', ['caro', 'atendente', 'gpt-6-sol', 5, (await import('./util.js')).diaHora().dia, new Date().toISOString()]);
  r = await v1('/llm/chat/completions', corpo);
  assert.equal(r.status, 429); assert.equal(r.body.error.code, 'limite_diario');
  await db.run("DELETE FROM ia_uso WHERE id = 'caro'");
});

test('#excluir@: telefone de teste apaga a conversa, tira a pausa e recebe a confirmação; fora da lista nada é apagado', async () => {
  const tel = '5513991230031', outro = '5513991230032';
  await ligarIa({ modo_teste: true, telefones_teste: [tel] });
  simular();
  await entrada(upsert(tel, 'oi'));
  await entrada(upsert(tel, 'Fala, tudo bem?', { fromMe: true })); // a equipe respondeu pelo celular: pausa
  let conv = await conversaDe(tel);
  assert.equal(conv.estado, 'pausada');
  const r = await entrada(upsert(tel, '#excluir@'));
  assert.deepEqual(r.body.processar, []); assert.equal(r.body.itens[0].acao, 'reset');
  conv = await conversaDe(tel);
  assert.equal(conv.estado, 'ativa'); assert.equal(conv.pausada_ate, null); assert.equal(conv.ultima_em, null);
  assert.equal((await msgsDe(tel)).length, 0);
  const aviso = chamadas.find((x) => x.url.includes('/message/sendText/'));
  assert.match(aviso.corpo.text, /Tudo apagado/); assert.equal(aviso.corpo.number, tel);
  // o eco da confirmação não vira "a equipe respondeu"
  await entrada(upsert(tel, aviso.corpo.text, { fromMe: true }));
  assert.equal((await conversaDe(tel)).estado, 'ativa'); assert.equal((await msgsDe(tel)).length, 0);
  // e a próxima mensagem já vai para a IA
  assert.deepEqual((await entrada(upsert(tel, 'oi de novo'))).body.processar, [conv.id]);
  // número fora da lista de teste: o comando fica registrado e nada é apagado
  await entrada(upsert(outro, 'oi'));
  const r3 = await entrada(upsert(outro, '#excluir@'));
  assert.equal(r3.body.itens[0].motivo, 'reset_negado');
  assert.equal((await msgsDe(outro)).length, 2);
});

test('follow-up: link do cardápio, silêncio de X min e nenhum pedido → UMA mensagem; com pedido, desligado ou com a equipe, nada', async () => {
  const tel = '5513991230033', comPedido = '5513991230034', pausado = '5513991230035';
  await ligarIa({ followup: true, followup_min: 20 });
  simular();
  const ha = (min) => new Date(Date.now() - min * 60e3).toISOString();
  for (const t of [tel, comPedido, pausado]) {
    await entrada(upsert(t, 'quero fazer um pedido'));
    const c = await conversaDe(t);
    await db.run("UPDATE ia_mensagens SET estado = 'respondida' WHERE conversa_id = ?", [c.id]);
    await db.run('UPDATE ia_conversas SET link_em = ?, ultima_em = ? WHERE id = ?', [ha(25), ha(25), c.id]);
  }
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('pf1', 9901, 'MN-9901', 'novo', 'entrega', ?, 'Cliente', 30, 30, 'Pix', ?, '2026-11-16', 12)", [comPedido, ha(10)]);
  await db.run("UPDATE ia_conversas SET estado = 'pausada', pausa_motivo = 'equipe', pausada_ate = ? WHERE telefone = ?", [new Date(Date.now() + 3600e3).toISOString(), pausado]);
  // 20 min ainda não passaram para uma conversa que acabou de falar
  const recente = '5513991230036';
  await entrada(upsert(recente, 'quero pedir'));
  await db.run('UPDATE ia_conversas SET link_em = ? WHERE telefone = ?', [ha(25), recente]);

  let r = await v1('/ia/vigia', {});
  assert.equal(r.status, 200); assert.equal(r.body.followups, 1);
  const enviados = chamadas.filter((x) => x.url.includes('/message/sendText/'));
  assert.equal(enviados.length, 1); assert.equal(enviados[0].corpo.number, tel); assert.match(enviados[0].corpo.text, /Conseguiu fazer seu pedido/);
  const ultima = (await msgsDe(tel)).at(-1);
  assert.equal(ultima.autor, 'ia'); assert.equal(ultima.estado, 'enviada');
  assert.equal((await db.get("SELECT COUNT(*) AS n FROM ia_eventos WHERE tipo = 'ia.followup' AND conversa_id = ?", [(await conversaDe(tel)).id])).n * 1, 1);
  // uma vez por link
  r = await v1('/ia/vigia', {}); assert.equal(r.body.followups, 0);
  // o eco do follow-up não pausa a IA
  assert.ok(ultima.externo_id, 'o id da Evolution fica gravado');
  await entrada(upsert(tel, enviados[0].corpo.text, { fromMe: true, id: ultima.externo_id }));
  assert.equal((await conversaDe(tel)).estado, 'ativa');
  // desligado na tela: nada
  await db.run('UPDATE ia_conversas SET link_em = ?, ultima_em = ?, followup_em = NULL WHERE telefone = ?', [ha(30), ha(30), tel]);
  await ligarIa({ followup: false });
  assert.equal((await v1('/ia/vigia', {})).body.followups, 0);
  await db.run("DELETE FROM pedidos WHERE id = 'pf1'");
});

test('ajustes: follow-up valida o tempo e o tamanho do texto', async () => {
  let r = await adm('/ia/config', 'PUT', { followup: true, followup_min: 2 });
  assert.equal(r.status, 400); assert.match(r.body.erro, /follow-up/);
  r = await adm('/ia/config', 'PUT', { followup: 1, followup_min: '30', followup_texto: 'Deu certo o pedido?' });
  assert.equal(r.status, 200); assert.equal(r.body.ia.followup, true); assert.equal(r.body.ia.followup_min, 30);
  await desligarIa();
});

test('telefone: celular sempre com o nono dígito (WhatsApp antigo manda sem), fixo como está', () => {
  assert.equal(normalizarTel('554998222592'), '5549998222592');
  assert.equal(normalizarTel('4998222592'), '5549998222592');
  assert.equal(normalizarTel('(49) 99822-2592'), '5549998222592');
  assert.equal(normalizarTel('5549998222592'), '5549998222592');
  assert.equal(normalizarTel('551333334444'), '551333334444');
  assert.deepEqual(variantesTel('554998222592'), ['5549998222592', '554998222592']);
  assert.deepEqual(variantesTel('551333334444'), ['551333334444']);
});

test('nono dígito: WhatsApp sem o 9 e pedido com o 9 são a mesma conversa; aviso, eco e total do pedido aceito chegam à IA', async () => {
  await ligarIa();
  simular();
  const semNove = '554998220001', comNove = '5549998220001';
  await entrada(upsert(semNove, 'quero pedir'));
  const conv = await conversaDe(comNove);
  assert.ok(conv, 'a conversa fica gravada com o 9');
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('pn1', 9902, 'MN-9902', 'preparando', 'entrega', ?, 'Vitor', 8, 25, 33, 'Dinheiro', ?, '2026-11-16', 14)", [comNove, new Date().toISOString()]);
  const { registrarAvisoSistema } = await import('./ia/nucleo.js');
  const texto = 'vitor, seu pedido *MN-9902* foi aceito! Total: R$ 33,00';
  const aviso = await registrarAvisoSistema(db, comNove, texto);
  assert.equal((await db.get('SELECT conversa_id FROM ia_mensagens WHERE id = ?', [aviso])).conversa_id, conv.id, 'o aviso entra na mesma conversa');
  // o eco do aviso chega pelo JID sem o 9 e não vira "a equipe respondeu"
  const r = await entrada(upsert(semNove, texto, { fromMe: true }));
  assert.equal(r.body.itens[0].motivo, 'eco'); assert.equal((await conversaDe(comNove)).estado, 'ativa');
  // a ferramenta acha o pedido e devolve o total do pedido aceito, mesmo com o cardápio demonstrativo
  const f = await v1get('/ia/ferramentas/pedidos?conversa_id=' + conv.id);
  assert.equal(f.body.pedidos[0].codigo, 'MN-9902'); assert.equal(f.body.pedidos[0].total, 33); assert.equal(f.body.pedidos[0].taxa_entrega, 8);
  await db.run("DELETE FROM pedidos WHERE id = 'pn1'");
});

test('silêncio: natural só na confirmação pura; diante de comentário vira aviso nos Eventos', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  const perm = { precos: false, linkCardapio: null, site: null };
  let v = validarTurno({ acao: 'aguardar', mensagens: [] }, { cfg, perm, lote: ['obrigado! 👍'] });
  assert.equal(v.acao, 'silencio'); assert.deepEqual(v.avisos, []);
  v = validarTurno({ acao: 'aguardar', mensagens: [] }, { cfg, perm, lote: ['beleza, to com fome'] });
  assert.equal(v.acao, 'silencio'); assert.ok(v.avisos.includes('silencio_em_comentario'));
  const p = montarPrompt({ cfg, conv: { canal: 'whatsapp', telefone: '5513991110000' } });
  assert.match(p.system, /beleza, tô com fome/);
});

test('guarda: valor de pedido já aceito passa; o resto continua "a confirmar"', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  const perm = { precos: false, linkCardapio: null, site: null, valores: [33, 8] };
  const v = validarTurno({ acao: 'responder', mensagens: ['O total ficou R$ 33,00, com entrega de R$ 8,00. A marmita G sai R$ 40,00.'] }, { cfg, perm });
  assert.equal(v.mensagens[0], 'O total ficou R$ 33,00, com entrega de R$ 8,00. A marmita G sai valor a confirmar.');
  assert.ok(v.avisos.includes('preco_removido'));
});

test('#excluir@ apaga também pedidos, cadastro e a conversa antiga sem o 9', async () => {
  const comNove = '5549998220002', semNove = '554998220002';
  await ligarIa({ modo_teste: true, telefones_teste: [semNove] });
  simular();
  const t = new Date().toISOString();
  await db.run("INSERT INTO ia_conversas (id, canal, telefone, estado, criado_em) VALUES ('velha1', 'whatsapp', ?, 'ativa', ?)", [semNove, t]);
  await db.run("INSERT INTO ia_mensagens (id, conversa_id, autor, tipo, texto, estado, criado_em) VALUES ('mv1', 'velha1', 'cliente', 'texto', 'oi antigo', 'ok', ?)", [t]);
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('pr1', 9903, 'MN-9903', 'entregue', 'retirada', ?, 'Vitor', 25, 25, 'Pix', ?, '2026-11-16', 14)", [comNove, t]);
  await db.run("INSERT INTO eventos (id, pedido_id, tipo, dados, criado_em) VALUES ('ev-pr1', 'pr1', 'status', '{}', ?)", [t]);
  await db.run("INSERT INTO clientes (telefone, nome, pedidos, carimbos) VALUES (?, 'Vitor', 1, 1)", [comNove]);
  // a próxima mensagem (sem o 9) acha a conversa antiga e passa ela para o número com o 9
  await entrada(upsert(semNove, 'oi'));
  assert.equal((await db.get("SELECT telefone FROM ia_conversas WHERE id = 'velha1'")).telefone, comNove);
  const r = await entrada(upsert(semNove, '#excluir@'));
  assert.equal(r.body.itens[0].acao, 'reset');
  assert.ok(!(await db.get("SELECT id FROM pedidos WHERE id = 'pr1'")), 'pedido apagado');
  assert.ok(!(await db.get("SELECT id FROM eventos WHERE id = 'ev-pr1'")), 'histórico do pedido apagado');
  assert.ok(!(await db.get('SELECT telefone FROM clientes WHERE telefone = ?', [comNove])), 'cadastro apagado');
  assert.equal((await msgsDe(comNove)).length, 0);
  assert.match(chamadas.filter((x) => x.url.includes('/message/sendText/')).at(-1).corpo.text, /Tudo apagado\*: conversa, pedidos e cadastro/);
});

test('link do cliente: token assinado preenche o cardápio; vencido ou adulterado não; a IA manda o link com o token', async () => {
  const tel = '5549998220003';
  const tok = await tokenCliente('chave', tel);
  assert.equal(await lerTokenCliente('chave', tok), tel);
  assert.equal(await lerTokenCliente('outra', tok), null);
  assert.equal(await lerTokenCliente('chave', tok.slice(0, -1) + (tok.endsWith('0') ? '1' : '0')), null);
  assert.equal(await lerTokenCliente('chave', await tokenCliente('chave', tel, Date.now() - 49 * 3600e3)), null);
  await db.run("INSERT INTO clientes (telefone, nome, bairro, endereco, complemento, pedidos) VALUES (?, 'Vitor', 'Enseada', 'Rua Bolívia, 900', 'apto 2', 1)", [tel]);
  let r = await json('/api/cliente/link?c=' + encodeURIComponent(tok));
  assert.equal(r.body.ok, true); assert.equal(r.body.telefone, tel); assert.equal(r.body.nome, 'Vitor');
  assert.equal(r.body.endereco, 'Rua Bolívia, 900'); assert.equal(r.body.bairro, 'Enseada');
  assert.equal((await json('/api/cliente/link?c=qualquer')).body.ok, false);
  // o envio da IA troca o link do cardápio pelo link com o token deste número
  await adm('/config', 'PUT', { loja: { url_cardapio: 'https://cardapio.restaurantemineirao.com.br/cardapio/' } });
  await ligarIa();
  simular();
  await entrada(upsert(tel, 'quero pedir'));
  const conv = await conversaDe(tel);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'lk1' });
  const link = 'https://cardapio.restaurantemineirao.com.br/cardapio/?origem=zap';
  r = await v1('/ia/enviar', { conversa_id: conv.id, execucao: 'lk1', texto: link });
  assert.equal(r.body.ok, true);
  const enviado = chamadas.filter((x) => x.url.includes('/message/sendText/')).at(-1).corpo.text;
  assert.ok(enviado.startsWith(link + '&c=' + tel + '.'), enviado);
  assert.equal(await lerTokenCliente('chave', new URL(enviado).searchParams.get('c')), tel);
  assert.equal((await msgsDe(tel)).at(-1).texto, enviado, 'o texto gravado é o enviado (o eco é reconhecido)');
  assert.ok((await conversaDe(tel)).link_em, 'o follow-up sabe que o link saiu');
  await db.run("DELETE FROM config WHERE chave = 'loja'");
  await db.run('DELETE FROM clientes WHERE telefone = ?', [tel]);
});

test('ferramentas: cardápio sem preço enquanto demonstrativo e com preço depois; pedidos só deste número', async () => {
  await ligarIa();
  const tel = '5513991230013';
  await entrada(upsert(tel, 'oi'));
  const conv = await conversaDe(tel);
  let r = await v1get(`/ia/ferramentas/cardapio?conversa_id=${conv.id}&busca=suco`);
  assert.equal(r.body.precos_liberados, false); assert.match(r.body.aviso, /NÃO informe valores/);
  const suco = r.body.itens.find((i) => i.nome === 'Suco natural');
  assert.ok(suco); assert.equal(suco.tamanhos[0].preco, undefined);
  assert.ok(r.body.categorias || r.body.itens);
  await db.run("INSERT INTO config (chave, valor) VALUES ('loja', ?)", [JSON.stringify({ demonstrativo: false })]);
  r = await v1get(`/ia/ferramentas/cardapio?conversa_id=${conv.id}&busca=suco`);
  assert.equal(r.body.precos_liberados, true); assert.ok(r.body.itens[0].tamanhos[0].preco > 0);
  await db.run("DELETE FROM config WHERE chave = 'loja'");
  // pedido de outro número não aparece, nem pelo código
  const agoraIso = new Date().toISOString();
  await db.run("INSERT INTO pedidos (id, numero, codigo, token, status, modo, cliente_tel, nome, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('pa', 901, 'MN-0901', 'tk', 'preparando', 'retirada', ?, 'Eu', 30, 30, 'Pix', ?, '2026-11-12', 12)", [tel, agoraIso]);
  await db.run("INSERT INTO pedidos (id, numero, codigo, token, status, modo, cliente_tel, nome, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('pb', 902, 'MN-0902', 'tk', 'novo', 'retirada', '5511900000000', 'Outro', 30, 30, 'Pix', ?, '2026-11-12', 12)", [agoraIso]);
  r = await v1get(`/ia/ferramentas/pedidos?conversa_id=${conv.id}`);
  assert.deepEqual(r.body.pedidos.map((p) => p.codigo), ['MN-0901']); assert.equal(r.body.pedidos[0].status, 'Em preparo');
  // aceito pela equipe: o total foi confirmado por gente e aparece mesmo com o cardápio demonstrativo (16/11); ainda "novo", não
  assert.equal(r.body.pedidos[0].total, 30);
  await db.run("UPDATE pedidos SET status = 'novo' WHERE id = 'pa'");
  assert.equal((await v1get(`/ia/ferramentas/pedidos?conversa_id=${conv.id}`)).body.pedidos[0].total, undefined);
  r = await v1get(`/ia/ferramentas/pedidos?conversa_id=${conv.id}&codigo=mn-0902`);
  assert.deepEqual(r.body.pedidos, []); assert.match(r.body.nota, /MN-0902/);
});

/* ================= painel ================= */

test('painel: equipe vê conversas e pausa, mas não mexe na configuração; dona ajusta com versão e restaura', async () => {
  await adm('/usuarios', 'POST', { nome: 'Caixa', email: 'caixa@ia.com', senha: 'segredo2', papel: 'equipe' });
  const donaCookie = cookie;
  const l = await req('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'caixa@ia.com', senha: 'segredo2' }) });
  cookie = (l.headers.get('set-cookie') || '').split(';')[0];
  try {
    const lista = await adm('/ia/conversas?filtro=todas');
    assert.equal(lista.status, 200); assert.ok(lista.body.conversas.length > 0);
    assert.ok(lista.body.conversas.every((c) => c.canal === 'whatsapp'));
    const alvo = lista.body.conversas[0];
    const det = await adm('/ia/conversas/' + alvo.id);
    assert.ok(Array.isArray(det.body.mensagens));
    const p = await adm(`/ia/conversas/${alvo.id}/pausar`, 'POST', { horas: 2 });
    assert.equal(p.body.estado, 'pausada');
    assert.equal((await adm('/ia/config')).status, 403);
    assert.equal((await adm('/ia/config', 'PUT', { ligada: true })).status, 403);
    assert.equal((await adm('/ia/teste', 'POST', { texto: 'oi' })).status, 403);
  } finally { cookie = donaCookie; }

  await desligarIa();
  let r = await adm('/ia/config', 'PUT', { janela_s: 50, teto_s: 20 });
  assert.equal(r.status, 400); assert.match(r.body.erro, /espera máxima/);
  r = await adm('/ia/config', 'PUT', { nome: 'Rosa', regras: 'Feijoada só no sábado.', telefones_teste: ['(13) 99999-0000', 'lixo'], ligada: true, _nota: 'primeira versão' });
  assert.equal(r.status, 200); assert.equal(r.body.ia.nome, 'Rosa'); assert.deepEqual(r.body.ia.telefones_teste, ['5513999990000']);
  assert.ok(await db.get("SELECT id FROM ia_eventos WHERE tipo = 'ia.ligada_em_teste'"));
  r = await adm('/ia/config', 'PUT', { nome: 'Dita', ligada: false });
  const versoes = (await adm('/ia/versoes')).body;
  assert.ok(versoes.length >= 2);
  const primeira = versoes.find((v) => v.nota === 'primeira versão');
  r = await adm(`/ia/versoes/${primeira.id}/restaurar`, 'POST', {});
  assert.equal(r.body.ia.nome, 'Rosa'); assert.equal(r.body.ia.ligada, false); // a chave geral não volta com a versão
  // o PUT genérico de configuração não mexe na IA
  await adm('/config', 'PUT', { ia: { ligada: true } });
  assert.equal((await lerConfig(db)).ia.ligada, false);
  const st = await adm('/ia/status');
  assert.equal(st.body.chave_ia, true); assert.equal(st.body.n8n_configurado, true); assert.equal(st.body.ia.nome, 'Rosa');
  const pr = await adm('/ia/prompt');
  assert.match(pr.body.system, /Você é Rosa, a atendente/); assert.match(pr.body.system, /Feijoada só no sábado/);
  const u = await adm('/ia/uso?dias=7');
  assert.equal(u.status, 200); assert.ok(u.body.por_tipo.some((x) => x.tipo === 'atendente'));
  const ev = await adm('/ia/eventos?nivel=erro');
  assert.ok(ev.body.every((x) => x.nivel === 'erro'));
});

test('Testar IA: grava na conversa de teste e chama o n8n; sem fluxos ativos avisa; limpar recomeça', async () => {
  simular();
  let r = await adm('/ia/teste', 'POST', { texto: 'tem feijoada?' });
  assert.deepEqual(r.body, { ok: true, n8n: true, erro: null });
  const chamada = chamadas.find((c) => c.url.includes('/webhook/mineirao-teste/'));
  assert.equal(chamada.url, 'http://n8n:5678/webhook/mineirao-teste/segredo-webhook');
  const conv = await db.get("SELECT * FROM ia_conversas WHERE canal = 'teste'");
  assert.equal(chamada.corpo.conversa_id, conv.id);
  roteiro.n8n = 404;
  r = await adm('/ia/teste', 'POST', { texto: 'oi?' });
  assert.equal(r.body.n8n, false); assert.match(r.body.erro, /desligados/);
  // o canal de teste responde mesmo com a IA desligada, e o envio não chama a Evolution
  await desligarIa();
  assert.equal(decidir(await lerConfig(db), conv).processar, true);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 't1' });
  assert.equal((await espera(db, await lerConfig(db), { ...conv, ciclo_em: null }, 0, Date.now() + 60000)).esperar, 0);
  await v1('/ia/lote', { conversa_id: conv.id, execucao: 't1' });
  const ctx = await v1('/ia/contexto', { conversa_id: conv.id, execucao: 't1' });
  assert.equal(ctx.body.ritmo, 0.2); assert.match(ctx.body.system, /conversa de TESTE/);
  chamadas = [];
  assert.equal((await v1('/ia/enviar', { conversa_id: conv.id, execucao: 't1', texto: 'Tem sim!' })).body.ok, true);
  assert.equal(chamadas.length, 0);
  await v1('/ia/concluir', { conversa_id: conv.id, execucao: 't1' });
  const g = await adm('/ia/teste');
  assert.deepEqual(g.body.mensagens.map((m) => m.autor), ['cliente', 'cliente', 'ia']);
  await adm('/ia/teste', 'DELETE');
  assert.equal((await adm('/ia/teste')).body.mensagens.length, 0);
  const sem = await json('/api/admin/ia/teste', { method: 'POST', body: JSON.stringify({ texto: 'x' }) }, { ...ENV, IA_WEBHOOK_TOKEN: '' });
  assert.match(sem.body.erro, /IA_WEBHOOK_TOKEN/);
});

test('alteração de pedido: a IA chama a equipe e o pedido em andamento ganha a faixa; código de outro número não marca nada', async () => {
  await ligarIa();
  simular();
  const tel = '5513991230777';
  const agoraIso = new Date().toISOString();
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, endereco, bairro, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('alt1', 9911, 'MN-9911', 'preparando', 'entrega', ?, 'Bia', 'Rua Errada, 1', 'Enseada', 0, 30, 30, 'Pix', ?, '2026-11-17', 12)", [tel, agoraIso]);
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('alt2', 9912, 'MN-9912', 'novo', 'retirada', '5513000000000', 'Outro', 0, 30, 30, 'Pix', ?, '2026-11-17', 12)", [agoraIso]);
  await entrada(upsert(tel, 'errei o endereço, é Rua Certa 100'));
  const conv = await conversaDe(tel);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'a1' });
  await envelhecer(conv.id, 20);
  await v1('/ia/lote', { conversa_id: conv.id, execucao: 'a1' });
  const ctx = await v1('/ia/contexto', { conversa_id: conv.id, execucao: 'a1' });
  assert.match(ctx.body.system, /Mudança em pedido já feito/); assert.match(ctx.body.system, /"alteracao_pedido"/);
  // a ferramenta mostra o endereço atual para conferir
  const f = await v1get('/ia/ferramentas/pedidos?conversa_id=' + conv.id);
  assert.match(f.body.pedidos[0].endereco, /Rua Errada/);
  const t = await v1('/ia/turno', { conversa_id: conv.id, execucao: 'a1', saida: { output: '{"acao":"chamar_humano","mensagens":["Passei para a cozinha, já te confirmam por aqui!"],"motivo":"alteração","resumo":"MN-9911 (em preparo): trocar o endereço para Rua Certa, 100","pedido":"mn 9911"}' } });
  assert.equal(t.body.acao, 'humano');
  await v1('/ia/concluir', { conversa_id: conv.id, execucao: 'a1' });
  const c2 = await conversaDe(tel);
  assert.equal(c2.estado, 'humano'); assert.equal(c2.humano_motivo, 'alteracao_pedido');
  const p = await db.get("SELECT alteracao, alteracao_em FROM pedidos WHERE id = 'alt1'");
  assert.match(p.alteracao, /Rua Certa, 100/); assert.ok(p.alteracao_em);
  assert.ok(await db.get("SELECT 1 AS x FROM eventos WHERE pedido_id = 'alt1' AND tipo = 'alteracao_pedida'"));
  // o próximo contexto avisa a IA que a alteração já foi pedida
  await db.run("UPDATE ia_conversas SET estado = 'ativa' WHERE id = ?", [conv.id]);
  await entrada(upsert(tel, 'e aí, deu certo?'));
  await envelhecer(conv.id, 20);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'a2' });
  await v1('/ia/lote', { conversa_id: conv.id, execucao: 'a2' });
  assert.match((await v1('/ia/contexto', { conversa_id: conv.id, execucao: 'a2' })).body.system, /alteração já pedida/);
  // código de pedido de outro número não marca (nem com um só em andamento deste número: o código não bate e cai nele)
  const { pedirAlteracao } = await import('./ia/nucleo.js');
  assert.equal(await pedirAlteracao(db, { canal: 'whatsapp', telefone: tel, id: conv.id }, { codigo: 'MN-9912', resumo: 'x' }), 'MN-9911');
  assert.equal(await pedirAlteracao(db, { canal: 'whatsapp', telefone: '5513000000001', id: 'z' }, { codigo: 'MN-9912', resumo: 'x' }), null);
  assert.equal((await db.get("SELECT alteracao FROM pedidos WHERE id = 'alt2'")).alteracao, null);
  await db.run("DELETE FROM pedidos WHERE id IN ('alt1', 'alt2')");
});

test('guarda: código do pedido lido do campo ou do resumo', async () => {
  const { codigoPedido } = await import('./ia/guardas.js');
  assert.equal(codigoPedido('mn 123'), 'MN-0123'); assert.equal(codigoPedido('#MN0045 ok'), 'MN-0045'); assert.equal(codigoPedido('sem código'), null);
  const v = validarTurno({ acao: 'chamar_humano', mensagens: ['já chamo'], motivo: 'alteracao_pedido', resumo: 'MN-0007: acrescentar 1 suco' }, { cfg: PADRAO, perm: { precos: false } });
  assert.equal(v.motivo, 'alteracao_pedido'); assert.equal(v.pedido, 'MN-0007');
});

test('responder pelo painel: sai pela Evolution com o nome de quem escreveu, pausa a IA, o eco não duplica e a IA lê depois', async () => {
  await ligarIa({ pausa_equipe_h: 0.5 });
  simular();
  roteiro.envio = () => ({ key: { id: 'PAINEL' + Date.now(), fromMe: true } }); // id único (o externo_id é UNIQUE)
  const tel = '5513991230888';
  await entrada(upsert(tel, 'quero falar com alguém'));
  const conv = await conversaDe(tel);
  await db.run("UPDATE ia_conversas SET estado = 'humano', humano_motivo = 'pediu_pessoa' WHERE id = ?", [conv.id]);
  const r = await adm(`/ia/conversas/${conv.id}/enviar`, 'POST', { texto: 'Oi! Aqui é a Dona, pode falar 😊' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const envio = chamadas.find((x) => x.url.includes('/message/sendText/'));
  assert.equal(envio.corpo.number, tel); assert.equal(envio.corpo.text, 'Oi! Aqui é a Dona, pode falar 😊');
  let c = await conversaDe(tel);
  assert.equal(c.estado, 'pausada', 'saiu da fila: alguém respondeu');
  const min = (Date.parse(c.pausada_ate) - Date.now()) / 60000;
  assert.ok(min > 25 && min <= 30, 'pausa dos Ajustes (30 min): ' + min);
  let msgs = await msgsDe(tel);
  const minha = msgs.find((m) => m.autor === 'equipe');
  assert.equal(minha.por, 'Dona'); assert.equal(minha.estado, 'enviada'); assert.ok(minha.externo_id);
  // eco pelo id da Evolution e eco pelo texto (webhook antes da resposta do envio) não viram outra mensagem
  assert.equal((await entrada(upsert(tel, 'Oi! Aqui é a Dona, pode falar 😊', { fromMe: true, id: minha.externo_id }))).body.itens[0].motivo, 'eco');
  await db.run('UPDATE ia_mensagens SET externo_id = NULL WHERE id = ?', [minha.id]);
  assert.equal((await entrada(upsert(tel, 'Oi! Aqui é a Dona, pode falar 😊', { fromMe: true }))).body.itens[0].motivo, 'eco');
  assert.equal((await msgsDe(tel)).filter((m) => m.autor === 'equipe').length, 1);
  // a tela mostra quem escreveu e se dá para enviar
  const tela = await adm(`/ia/conversas/${conv.id}`);
  assert.equal(tela.body.pode_enviar, true); assert.equal(tela.body.mensagens.find((m) => m.autor === 'equipe').por, 'Dona');
  // a pausa vence: a IA volta e lê o que a equipe falou
  await db.run('UPDATE ia_conversas SET pausada_ate = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), conv.id]);
  await entrada(upsert(tel, 'e o horário de domingo?'));
  await envelhecer(conv.id, 20);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'p1' });
  await v1('/ia/lote', { conversa_id: conv.id, execucao: 'p1' });
  const ctx = await v1('/ia/contexto', { conversa_id: conv.id, execucao: 'p1' });
  assert.equal(ctx.body.ok, true, JSON.stringify(ctx.body));
  assert.match(ctx.body.entrada, /Equipe do restaurante: Oi! Aqui é a Dona/);
  await v1('/ia/concluir', { conversa_id: conv.id, execucao: 'p1' });
  // vazio e sem Evolution no servidor: recusa
  assert.equal((await adm(`/ia/conversas/${conv.id}/enviar`, 'POST', { texto: '  ' })).status, 400);
  const semEvo = await json(`/api/admin/ia/conversas/${conv.id}/enviar`, { method: 'POST', body: JSON.stringify({ texto: 'oi' }) }, { ...ENV, EVOLUTION_URL: '' });
  assert.equal(semEvo.status, 409);
  // pausa curta é aceita nos Ajustes
  assert.equal((await adm('/ia/config', 'PUT', { ia: { pausa_equipe_h: 0.25 } })).status, 200);
});

test('avisos da equipe: só grupo, criado pelo número; chamada, alteração e pedido parado viram aviso; repetição, teto e velho seguram', async () => {
  const { despachar, verificarParados, enfileirar } = await import('./avisos.js');
  const ENVD = { ...ENV, DOMINIO: 'restaurantemineirao.com.br' };
  await db.run('DELETE FROM avisos');
  simular();
  const base = globalThis.fetch;
  let grupoCriado = null;
  globalThis.fetch = (url, init = {}) => {
    const u = String(url);
    if (u.includes('/group/fetchAllGroups/')) { chamadas.push({ url: u }); return Promise.resolve(new Response(JSON.stringify([{ id: '120363001@g.us', subject: 'Cozinha', size: 4 }, { id: '5513@s.whatsapp.net' }]), { status: 200 })); }
    if (u.includes('/group/create/')) { grupoCriado = JSON.parse(init.body); return Promise.resolve(new Response(JSON.stringify({ id: '120363999@g.us', subject: grupoCriado.subject }), { status: 201 })); }
    // conta antiga sem o nono dígito (17/11: o (49) 99822-2592 é 554998222592 no WhatsApp); o outro barra convite
    if (u.includes('/chat/whatsappNumbers/')) return Promise.resolve(new Response(JSON.stringify(JSON.parse(init.body).numbers.map((n) => ({ number: n, exists: true, jid: (n === '5513991112222' ? '551391112222' : n) + '@s.whatsapp.net' }))), { status: 200 }));
    if (u.includes('/group/findGroupInfos/')) return Promise.resolve(new Response(JSON.stringify({ id: '120363999@g.us', participants: [{ id: '1@lid', phoneNumber: '551391112222@s.whatsapp.net' }, { id: '2@lid', phoneNumber: '5513981919888@s.whatsapp.net' }] }), { status: 200 }));
    if (u.includes('/group/inviteCode/')) return Promise.resolve(new Response(JSON.stringify({ inviteUrl: 'https://chat.whatsapp.com/ABC', inviteCode: 'ABC' }), { status: 200 }));
    return base(url, init);
  };
  // desligado e sem grupo: nada entra na fila; não liga sem grupo
  assert.equal(await enfileirar(db, 'atendente', 'x:1', 'oi'), false);
  assert.equal((await adm('/avisos', 'PUT', { ativo: true })).status, 400);
  assert.equal((await adm('/avisos', 'PUT', { grupo_jid: '5513999990000@s.whatsapp.net' })).status, 400, 'pessoa não é grupo');
  // escolher um grupo existente (só @g.us aparece) ou criar um com a equipe
  const gs = await json('/api/admin/avisos/grupos', {}, ENVD);
  assert.deepEqual(gs.body.map((g) => g.jid), ['120363001@g.us']);
  const cg = await json('/api/admin/avisos/grupo', { method: 'POST', body: JSON.stringify({ nome: 'Avisos Mineirão', telefones: '(13) 99111-2222\n13 98888-7777\nlixo' }) }, ENVD);
  assert.equal(cg.status, 200, JSON.stringify(cg.body)); assert.equal(cg.body.grupo_jid, '120363999@g.us');
  assert.deepEqual(grupoCriado.participants, ['551391112222', '5513988887777'], 'o número como o WhatsApp conhece');
  assert.deepEqual(cg.body.fora, ['(13) 98888-7777']); assert.equal(cg.body.convite, 'https://chat.whatsapp.com/ABC');
  assert.equal((await json('/api/admin/avisos/convite', {}, ENVD)).body.convite, 'https://chat.whatsapp.com/ABC');
  assert.equal((await adm('/avisos', 'PUT', { ativo: true, tipos: { novo_pedido: false } })).status, 200);

  // a IA chama a equipe: um aviso, com o link do painel; a mesma conversa de novo em 30 min não repete
  await ligarIa();
  const tel = '5513991239999';
  await entrada(upsert(tel, 'quero falar com o gerente', { nome: 'Carla' }));
  const conv = await conversaDe(tel);
  const turno = async (ex, saida) => { await v1('/ia/travar', { conversa_id: conv.id, execucao: ex }); await envelhecer(conv.id, 20); await v1('/ia/lote', { conversa_id: conv.id, execucao: ex }); await v1('/ia/turno', { conversa_id: conv.id, execucao: ex, saida }, ENVD); await v1('/ia/concluir', { conversa_id: conv.id, execucao: ex }); };
  await turno('v1', '{"acao":"chamar_humano","mensagens":["Já chamo!"],"motivo":"pediu_pessoa","resumo":"Carla quer falar com o gerente"}');
  await new Promise((ok) => setTimeout(ok, 30));
  let grupo = chamadas.filter((x) => x.url.includes('/message/sendText/') && x.corpo?.number === '120363999@g.us');
  assert.equal(grupo.length, 1, JSON.stringify(chamadas.map((x) => x.url)));
  assert.match(grupo[0].corpo.text, /Cliente pede atendente/); assert.match(grupo[0].corpo.text, /Carla/); assert.match(grupo[0].corpo.text, /https:\/\/painel\.restaurantemineirao\.com\.br\/#\/conversas\/humano/);
  await db.run("UPDATE ia_conversas SET estado = 'ativa' WHERE id = ?", [conv.id]);
  await entrada(upsert(tel, 'oi de novo'));
  await turno('v2', '{"acao":"chamar_humano","mensagens":["Já chamo!"],"motivo":"pediu_pessoa","resumo":"de novo"}');
  assert.equal(Number((await db.get("SELECT COUNT(*) AS n FROM avisos WHERE tipo = 'atendente'")).n), 1, 'repetição em 30 min vira um aviso só');

  // pedido novo parado além do tempo: um aviso por pedido, mesmo com o vigia rodando de novo
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('par1', 9931, 'MN-9931', 'novo', 'retirada', '5513000000031', 'Zé', 0, 30, 30, 'Pix', ?, '2026-11-17', 12)", [new Date(Date.now() - 15 * 60e3).toISOString()]);
  assert.equal(await verificarParados(db), 1); assert.equal(await verificarParados(db), 0);
  const v = await v1('/ia/vigia', {}, ENVD);
  assert.equal(v.body.avisos, 1);
  assert.match(chamadas.filter((x) => x.corpo?.number === '120363999@g.us').at(-1).corpo.text, /sem aceitar há 15 min.*MN-9931/s);

  // teto por hora: acima dele espera; velho (3 h) é descartado sem sair
  await adm('/avisos', 'PUT', { teto_hora: 2 });
  await enfileirar(db, 'atendente', 'teto:1', 'um'); await enfileirar(db, 'atendente', 'teto:2', 'dois');
  assert.equal((await despachar(db, ENVD)).teto, true);
  await db.run("INSERT INTO avisos (id, tipo, chave, texto, estado, tentativas, criado_em) VALUES ('velho', 'atendente', 'velho:1', 'antigo', 'pendente', 0, ?)", [new Date(Date.now() - 4 * 3600e3).toISOString()]);
  await despachar(db, ENVD);
  assert.equal((await db.get("SELECT estado FROM avisos WHERE id = 'velho'")).estado, 'descartado');
  // pedido novo não avisa com o tipo desligado; teste sai na hora
  assert.equal(await enfileirar(db, 'novo_pedido', 'novo:x', 'x'), false);
  assert.equal((await json('/api/admin/avisos/teste', { method: 'POST', body: '{}' }, ENVD)).status, 200);
  // a tela mostra os últimos; a equipe não mexe
  assert.ok((await adm('/avisos')).body.ultimos.length >= 2);
  // a configuração geral não liga avisos por fora da tela
  await json('/api/admin/config', { method: 'PUT', body: JSON.stringify({ avisos: { grupo_jid: 'x' } }) });
  assert.equal((await lerConfig(db)).avisos.grupo_jid, '120363999@g.us');
  await db.run("DELETE FROM config WHERE chave = 'avisos'"); await db.run("DELETE FROM pedidos WHERE id = 'par1'");
});

test('prompt: produto com dias de venda aparece com os dias, e "NÃO SAI HOJE" fora deles', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO));
  const conv = { canal: 'whatsapp', telefone: '5513991110000', nome: 'Ana' };
  const catalogo = { categorias: [{ nome: 'Feijoada', ativo: 1, produtos: [{ nome: 'Kit Feijoada M', ativo: 1, preco: 90, variacoes: [], dias: [3, 6] }] }] };
  const quarta = new Date('2026-11-18T12:00:00-03:00'), quinta = new Date('2026-11-19T12:00:00-03:00');
  assert.match(montarPrompt({ cfg, conv, catalogo, agora: quarta }).system, /Kit Feijoada M \[só às quartas e sábados\]/);
  assert.match(montarPrompt({ cfg, conv, catalogo, agora: quinta }).system, /Kit Feijoada M \[só às quartas e sábados; NÃO SAI HOJE\]/);
});

// 01/12/2026 (Lucas e Kris; fluxo do Luiz): só Pix, antecipado. "recebido" com total e chave; comprovante marca o pedido.
test('pix antecipado: recebido com total e chave separada; comprovante marca o pedido; prompt e ferramenta sabem', async () => {
  const { montarMensagem, chavePixSeparada, mensagemParaCopiar, notificar } = await import('./notificar.js');
  const { pixAntecipado } = await import('./config.js');
  await db.run("DELETE FROM config WHERE chave = 'loja'");
  await db.run("INSERT INTO config (chave, valor) VALUES ('loja', ?)", [JSON.stringify({ pix: 'pix@mineirao.com', pix_antecipado: true, pagamentos: ['Pix'], demonstrativo: true })]);
  const cfg = await lerConfig(db);
  const base = { codigo: 'MN-7701', token: 't', nome: 'Bia Souza', total: 45, taxa: 10, subtotal: 35, pagamento: 'Pix', modo: 'entrega', endereco: 'Rua A, 1', bairro: 'Enseada', cliente_tel: '5513991237701' };
  const itens = [{ qtd: 1, nome: 'Marmitex', variacao: 'G', total: 35 }];
  const txt = montarMensagem(cfg, base, itens, 'recebido');
  assert.match(txt, /Recebemos seu pedido \*MN-7701\*/); assert.match(txt, /Pix de \*R\$\s45,00\*/); assert.match(txt, /comprovante/);
  assert.doesNotMatch(txt, /pix@mineirao\.com/); // a chave vai sozinha, na mensagem seguinte
  assert.equal(chavePixSeparada(cfg, base, 'recebido'), 'pix@mineirao.com');
  assert.match(mensagemParaCopiar(cfg, base, itens, 'recebido'), /Chave Pix: pix@mineirao\.com$/);
  assert.match(montarMensagem(cfg, { ...base, taxa_pendente: 1 }, itens, 'recebido'), /taxa de entrega do seu endereço/);
  // mesa paga no salão; cartão (forma antiga) e sem chave não entram no fluxo
  assert.equal(pixAntecipado(cfg, { ...base, modo: 'mesa' }), false);
  assert.equal(pixAntecipado(cfg, { ...base, pagamento: 'Cartão' }), false);
  assert.equal(pixAntecipado({ ...cfg, loja: { ...cfg.loja, pix: ' ' } }, base), false);
  assert.doesNotMatch(montarMensagem(cfg, { ...base, modo: 'mesa' }, itens, 'recebido'), /Pix de/);
  assert.equal(chavePixSeparada(cfg, base, 'confirmacao'), null);

  // envio pela Evolution: o recebido e depois a chave sozinha, as duas na conversa como aviso do sistema
  simular();
  const agoraIso = new Date().toISOString();
  await db.run("INSERT INTO pedidos (id, numero, codigo, token, status, modo, cliente_tel, nome, endereco, bairro, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('pix1', 7701, 'MN-7701', 't', 'novo', 'entrega', ?, 'Bia Souza', 'Rua A, 1', 'Enseada', 10, 35, 45, 'Pix', ?, '2026-12-01', 12)", [base.cliente_tel, agoraIso]);
  const st = await notificar({ ...ENV, WHATSAPP_AUTOMATICO: '1' }, db, cfg, { ...base, id: 'pix1' }, itens, 'recebido');
  assert.equal(st, 'enviado');
  const envios = chamadas.filter((c) => c.url.includes('/message/sendText/'));
  assert.equal(envios.length, 2); assert.match(envios[0].corpo.text, /Pix de/); assert.equal(envios[1].corpo.text, 'pix@mineirao.com');
  assert.deepEqual((await msgsDe(base.cliente_tel)).map((m) => m.autor), ['sistema', 'sistema']);

  // comprovante: a foto descrita como comprovante marca o pedido "novo" Pix deste número
  await ligarIa();
  roteiro.llm = (corpo) => Promise.resolve(new Response(JSON.stringify({ model: corpo.model, choices: [{ message: { content: 'Comprovante de pagamento: Pix de R$ 45,00 em 01/12/2026 12:10, de Bia Souza para Mineirão.' } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { 'content-type': 'application/json' } }));
  await entrada(upsert(base.cliente_tel, { imageMessage: { mimetype: 'image/jpeg' } }));
  const foto = (await msgsDe(base.cliente_tel)).at(-1);
  assert.match((await v1('/ia/midia', { mensagem_id: foto.id })).body.texto_ia, /^Comprovante de pagamento/);
  const p = await db.get("SELECT comprovante, comprovante_em FROM pedidos WHERE id = 'pix1'");
  assert.ok(p.comprovante_em); assert.match(p.comprovante, /R\$ 45,00/);
  const ev = await db.get("SELECT dados FROM eventos WHERE pedido_id = 'pix1' AND tipo = 'comprovante'");
  assert.equal(JSON.parse(ev.dados).confere, true);

  // o prompt e a ferramenta sabem do Pix e do comprovante; o painel recebe a chave do fluxo
  const conv = await conversaDe(base.cliente_tel);
  await v1('/ia/travar', { conversa_id: conv.id, execucao: 'p1' });
  await envelhecer(conv.id, 20);
  await v1('/ia/lote', { conversa_id: conv.id, execucao: 'p1' });
  const ctx = await v1('/ia/contexto', { conversa_id: conv.id, execucao: 'p1' });
  assert.match(ctx.body.system, /# Pagamento por Pix \(antecipado\)/); assert.match(ctx.body.system, /Chave Pix do restaurante: pix@mineirao\.com/);
  assert.match(ctx.body.system, /só Pix por enquanto/); assert.match(ctx.body.system, /comprovante do Pix recebido/);
  const f = await v1get('/ia/ferramentas/pedidos?conversa_id=' + conv.id);
  assert.match(f.body.pedidos[0].pix, /comprovante recebido/); assert.equal(f.body.pedidos[0].total_a_pagar, 45);
  // com o cardápio demonstrativo, o total do pedido Pix "novo" pode ser dito (é o valor do Pix); outro valor não
  const t = await v1('/ia/turno', { conversa_id: conv.id, execucao: 'p1', saida: { output: '{"acao":"responder","mensagens":["O Pix é de R$ 45,00, e a marmita P custa R$ 25,00."]}' } });
  assert.match(t.body.mensagens[0], /R\$ 45,00/); assert.doesNotMatch(t.body.mensagens[0], /R\$ 25,00/);
  await v1('/ia/concluir', { conversa_id: conv.id, execucao: 'p1' });

  // comprovante de quem não tem pedido Pix aberto não marca nada
  const { registrarComprovante } = await import('./ia/nucleo.js');
  assert.equal(await registrarComprovante(db, { canal: 'whatsapp', telefone: '5513000000002', id: 'z' }, 'Comprovante de pagamento: R$ 10,00'), null);
  assert.equal(await registrarComprovante(db, conv, 'Foto de uma marmita'), null);
  // sem o Pix antecipado, o prompt não fala do fluxo
  await db.run("DELETE FROM config WHERE chave = 'loja'");
  assert.doesNotMatch(montarPrompt({ cfg: await lerConfig(db), conv: { canal: 'whatsapp', telefone: '5513991110000' } }).system, /Pix \(antecipado\)/);
  await db.run("DELETE FROM pedidos WHERE id = 'pix1'");
});

test('prompt: almoçar no salão não é marmita', () => {
  const cfg = JSON.parse(JSON.stringify(PADRAO)); cfg.loja.url_cardapio = 'https://cardapio.exemplo.com/cardapio/';
  const s = montarPrompt({ cfg, env: {}, conv: { canal: 'whatsapp', telefone: '5513991110000' } }).system;
  assert.match(s, /Almoçar no restaurante \(comer no salão, self-service/);
});

test('painel: Para melhorar lista por que a IA chamou a equipe e quem conversou e não pediu', async () => {
  await ligarIa();
  const { chamarHumano } = await import('./ia/nucleo.js');
  const telA = '5513991238801', telB = '5513991238802';
  await entrada(upsert(telA, 'quanto é pra almoçar aí no salão?'));
  await entrada(upsert(telB, 'vocês abrem domingo?'));
  const a = await conversaDe(telA);
  await chamarHumano(db, a, { motivo: 'preco', resumo: 'Quer saber o preço do self-service no salão.' });
  // B pediu: sai da lista de quem não pediu
  await db.run("INSERT INTO pedidos (id, numero, codigo, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('mel1', 8801, 'MN-8801', 'novo', 'retirada', ?, 'B', 0, 30, 30, 'Pix', ?, '2026-12-01', 12)", [telB, new Date().toISOString()]);
  const r = await adm('/ia/melhorar?dias=7');
  assert.equal(r.status, 200);
  const preco = r.body.chamadas.find((g) => g.motivo === 'preco');
  assert.ok(preco && preco.itens.some((x) => /self-service/.test(x.resumo)));
  assert.ok(r.body.sem_pedido.some((x) => x.conversa_id === a.id && x.mensagens.some((t) => /almoçar/.test(t)) && x.chamou_equipe === 'preco'));
  assert.ok(!r.body.sem_pedido.some((x) => x.telefone === telB));
  await db.run("DELETE FROM pedidos WHERE id = 'mel1'");
});

// 02/12/2026 (MN-0031): a leitura da foto trocou pagador e recebedor; a IA chamou a equipe e o cliente ficou sem resposta
test('comprovante: titular da chave conferido em qualquer posição; aceitar devolve à IA a conversa do pagamento', async () => {
  const { registrarComprovante, nomeAparece } = await import('./ia/nucleo.js');
  assert.equal(nomeAparece('Krishnamurti de Abreu', '- Quem pagou: KRISHNAMURTI DE ABREU\n- Quem recebeu: Bruno'), true);
  assert.equal(nomeAparece('Krishnamurti de Abreu', 'Destino: Fulano de Tal'), false);
  assert.equal(nomeAparece('', 'x'), null);
  await db.run("DELETE FROM config WHERE chave = 'loja'");
  await db.run("INSERT INTO config (chave, valor) VALUES ('loja', ?)", [JSON.stringify({ pix: 'pix@mineirao.com', pix_titular: 'Krishnamurti de Abreu', pix_antecipado: true, pagamentos: ['Pix'] })]);
  const cfg = await lerConfig(db);
  const s = montarPrompt({ cfg, conv: { canal: 'whatsapp', telefone: '5513991110000' } }).system;
  assert.match(s, /titular da chave, como aparece no comprovante\): Krishnamurti de Abreu/); assert.match(s, /troca quem pagou e quem recebeu/);
  const sem = montarPrompt({ cfg: { ...cfg, loja: { ...cfg.loja, pix_titular: '' } }, conv: { canal: 'whatsapp', telefone: '5513991110000' } }).system;
  assert.match(sem, /Não julgue pelos nomes/);

  const tel = '5513991239901';
  await db.run("INSERT INTO pedidos (id, numero, codigo, token, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('cp1', 9901, 'MN-9901', 't', 'novo', 'retirada', ?, 'Bruno', 0, 70, 70, 'Pix', ?, '2026-12-02', 11)", [tel, new Date().toISOString()]);
  await entrada(upsert(tel, 'oi'));
  const conv = await conversaDe(tel);
  await registrarComprovante(db, conv, 'Comprovante de pagamento: R$ 70,00. Destino: Fulano de Tal', { titular: cfg.loja.pix_titular });
  assert.equal(JSON.parse((await db.get("SELECT dados FROM eventos WHERE pedido_id = 'cp1' AND tipo = 'comprovante'")).dados).titular, false);

  // a IA chamou a equipe pelo comprovante; a equipe aceita: a conversa volta para a IA
  await db.run("UPDATE ia_conversas SET estado = 'humano', humano_motivo = 'comprovante', humano_em = ? WHERE id = ?", [new Date().toISOString(), conv.id]);
  const r = await adm('/pedidos/cp1', 'PATCH', { status: 'preparando', previsao_min: 30 });
  assert.equal(r.status, 200);
  const c2 = await conversaDe(tel);
  assert.equal(c2.estado, 'ativa'); assert.equal(c2.humano_motivo, null);
  assert.ok(await db.get("SELECT 1 AS x FROM ia_eventos WHERE conversa_id = ? AND tipo = 'ia.retomada' AND dados LIKE '%pedido aceito%'", [conv.id]));
  // outro motivo (reclamação) continua com a equipe
  await db.run("UPDATE ia_conversas SET estado = 'humano', humano_motivo = 'reclamacao' WHERE id = ?", [conv.id]);
  const { devolverAposAceite } = await import('./ia/nucleo.js');
  assert.equal(await devolverAposAceite(db, tel, 'MN-9901'), 0);
  assert.equal((await conversaDe(tel)).estado, 'humano');
  await db.run("DELETE FROM config WHERE chave = 'loja'");
  await db.run("DELETE FROM pedidos WHERE id = 'cp1'");
});

// 02/12/2026 (MN-0033): os R$ 10 da entrega chegaram em foto com a conversa na equipe e ninguém viu
test('comprovante com a conversa na equipe é lido e soma com o anterior; painel baixa a foto e o áudio', async () => {
  await ligarIa();
  simular();
  const tel = '5513991239902';
  await db.run("INSERT INTO pedidos (id, numero, codigo, token, status, modo, cliente_tel, nome, taxa, subtotal, total, pagamento, criado_em, dia, hora) VALUES ('cp2', 9902, 'MN-9902', 't', 'novo', 'entrega', ?, 'Mônica', 10, 60, 70, 'Pix', ?, '2026-12-02', 12)", [tel, new Date().toISOString()]);
  await entrada(upsert(tel, 'oi'));
  const conv = await conversaDe(tel);
  const { registrarComprovante } = await import('./ia/nucleo.js');
  await registrarComprovante(db, conv, 'Comprovante de pagamento: Valor: R$ 60,00. Recebedor: Krishnamurti Abreu');
  assert.equal(JSON.parse((await db.get("SELECT dados FROM eventos WHERE pedido_id = 'cp2' AND tipo = 'comprovante'")).dados).confere, false);
  await db.run("UPDATE ia_conversas SET estado = 'humano', humano_motivo = 'comprovante' WHERE id = ?", [conv.id]);
  roteiro.llm = (corpo) => Promise.resolve(new Response(JSON.stringify({ model: corpo.model, choices: [{ message: { content: 'Comprovante de pagamento: R$ 10,00 em 02/12/2026 12:12. Recebedor: Krishnamurti Abreu. Pagador: Monica S Cardoso Oliveira.' } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }), { status: 200, headers: { 'content-type': 'application/json' } }));
  const r = await entrada(upsert(tel, { imageMessage: { mimetype: 'image/jpeg' } }));
  assert.equal(r.body.itens[0].motivo, 'aguardando_equipe');
  let p;
  for (let i = 0; i < 100 && !(p = await db.get("SELECT comprovante FROM pedidos WHERE id = 'cp2' AND comprovante LIKE '%10,00%'")); i++) await new Promise((ok) => setTimeout(ok, 20));
  assert.ok(p, 'o comprovante dos R$ 10 marcou o pedido'); assert.match(p.comprovante, /60,00.*\/.*10,00/s);
  const ult = (await db.all("SELECT dados FROM eventos WHERE pedido_id = 'cp2' AND tipo = 'comprovante' ORDER BY criado_em")).map((e) => JSON.parse(e.dados)).at(-1);
  assert.equal(ult.confere, true); assert.equal(ult.soma, 7000);
  assert.equal((await conversaDe(tel)).estado, 'humano'); // a IA não respondeu: a conversa segue com a equipe
  assert.ok(!(await msgsDe(tel)).some((m) => m.autor === 'ia'));

  // sem pedido Pix esperando, foto com a conversa na equipe não é lida (não gasta)
  await db.run("UPDATE pedidos SET status = 'preparando' WHERE id = 'cp2'");
  await entrada(upsert(tel, { imageMessage: { mimetype: 'image/jpeg' } }));
  await new Promise((ok) => setTimeout(ok, 100));
  assert.equal((await msgsDe(tel)).at(-1).texto_ia, null);

  // painel: a conversa diz que há mídia e a rota devolve o arquivo
  const cv = await adm('/ia/conversas/' + conv.id);
  const foto = cv.body.mensagens.filter((m) => m.tipo === 'imagem').at(-1);
  assert.equal(foto.tem_midia, true); assert.equal(foto.midia, undefined);
  const arq = await req('/api/admin/ia/mensagens/' + foto.id + '/midia');
  assert.equal(arq.status, 200); assert.match(arq.headers.get('content-type'), /^audio\/ogg|^image\//);
  assert.equal((await arq.arrayBuffer()).byteLength, 4);
  assert.equal((await req('/api/admin/ia/mensagens/naoexiste/midia')).status, 404);
  await db.run("DELETE FROM pedidos WHERE id = 'cp2'");
});
