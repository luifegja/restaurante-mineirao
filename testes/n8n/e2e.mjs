// Cenários do ensaio (testes/n8n/roda.sh): mensagem de WhatsApp de mentira → n8n de verdade → API de verdade →
// Evolution/OpenAI de mentira. Cada cenário confere o que saiu (envios no simulador) e o estado gravado na API.
const { API, N8N, MOCK, TOK_WH, ADMIN_KEY } = process.env;
let cookie = '';
let falhas = 0;
const t0 = Date.now();
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s]`, ...a);

async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const t = await r.text(); try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
}
const registro = () => fetch(MOCK + '/_registro').then((r) => r.json());
let seq = 0;
async function zap(tel, msg, { fromMe = false, nome = 'Cliente Ensaio' } = {}) {
  const corpo = { event: 'messages.upsert', instance: 'mineirao', apikey: 'TOKEN-DA-INSTANCIA',
    data: { key: { remoteJid: `${tel}@s.whatsapp.net`, fromMe, id: 'E2E' + Date.now() + (++seq) }, pushName: nome, message: typeof msg === 'string' ? { conversation: msg } : msg } };
  const r = await fetch(`${N8N}/webhook/mineirao-whatsapp/${TOK_WH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error('webhook do n8n respondeu ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
const enviosPara = async (tel) => (await registro()).envios.filter((e) => e.number === tel);
async function esperar(desc, fn, ms = 45000) {
  const fim = Date.now() + ms;
  while (Date.now() < fim) { const v = await fn(); if (v) return v; await dorme(700); }
  throw new Error('tempo esgotado esperando: ' + desc);
}
async function conversa(tel) {
  const l = await api('/admin/ia/conversas?filtro=todas&q=' + tel);
  const c = (l.body.conversas || []).find((x) => x.telefone === tel);
  return c ? (await api('/admin/ia/conversas/' + c.id)).body : null;
}
function confere(cond, msg) { if (!cond) throw new Error(msg); }
async function cenario(nome, fn) {
  const t = Date.now();
  try { await fn(); log('✅', nome, `(${((Date.now() - t) / 1000).toFixed(1)}s)`); }
  catch (e) { falhas++; log('❌', nome, '→', e.message); }
}

const TEL = (n) => '55139900000' + String(n).padStart(2, '0');

// ---------------- preparo ----------------
for (let i = 0; i < 60; i++) { try { if ((await fetch(API + '/saude')).ok) break; } catch {} await dorme(1000); }
// o n8n abre o /healthz antes de montar as rotas dos webhooks: espera o de teste responder (corpo vazio = nada acontece)
let pronto = false;
for (let i = 0; i < 90 && !pronto; i++) { try { pronto = (await fetch(`${N8N}/webhook/mineirao-teste/${TOK_WH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).ok; } catch {} if (!pronto) await dorme(1000); }
confere(pronto, 'os webhooks do n8n não subiram');
log('webhooks do n8n prontos');
let r = await api('/setup', { method: 'POST', body: { email: 'dona@ensaio.com', senha: 'segredo-ensaio', nome: 'Dona Ensaio' }, headers: { 'x-key': ADMIN_KEY } });
confere(r.status === 200, 'setup: ' + JSON.stringify(r.body));
r = await api('/auth/login', { method: 'POST', body: { email: 'dona@ensaio.com', senha: 'segredo-ensaio' } });
confere(r.status === 200, 'login');
const sempre = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [['00:00', '23:59']]]));
await api('/admin/config', { method: 'PUT', body: { horarios: sempre } });
const testes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(TEL);
r = await api('/admin/ia/config', { method: 'PUT', body: { ligada: true, modo_teste: true, telefones_teste: testes, janela_s: 3, teto_s: 8 } });
confere(r.status === 200, 'config da IA: ' + JSON.stringify(r.body));
log('preparo ok: IA ligada em modo de teste com', testes.length, 'telefones; espera 3 s');

// ---------------- cenários ----------------
await cenario('resposta simples: 2 mensagens, sem prévia de link, chave da instância; o eco do WhatsApp não pausa a IA', async () => {
  const tel = TEL(1);
  await zap(tel, 'oi, tudo bem?');
  const env = await esperar('2 envios', async () => { const e = await enviosPara(tel); return e.length >= 2 && e; });
  confere(env[0].text === 'Oi! Recebi: oi, tudo bem?', 'texto: ' + env[0].text);
  confere(env[0].linkPreview === false && env[0].apikey === 'chave-da-instancia-falsa' && env[0].instancia === 'mineirao', 'envio sem linkPreview false / chave');
  await dorme(2500); // o eco (fromMe) volta do simulador pelo n8n
  const c = await conversa(tel);
  confere(c.conversa.estado === 'ativa', 'conversa deveria seguir ativa depois do eco, está ' + c.conversa.estado);
  const ia = c.mensagens.filter((m) => m.autor === 'ia');
  confere(ia.length === 2 && ia.every((m) => m.estado === 'enviada'), 'mensagens da IA: ' + JSON.stringify(ia.map((m) => m.estado)));
  confere(!c.mensagens.some((m) => m.autor === 'equipe'), 'eco virou mensagem da equipe');
});

await cenario('rajada: 3 mensagens seguidas viram UMA resposta com as três', async () => {
  const tel = TEL(2);
  await zap(tel, 'quero'); await dorme(400); await zap(tel, 'uma marmita'); await dorme(400); await zap(tel, 'pra viagem');
  const env = await esperar('resposta', async () => { const e = await enviosPara(tel); return e.length >= 2 && e; });
  await dorme(4000);
  const todos = await enviosPara(tel);
  confere(todos.length === 2, 'esperava 1 turno (2 mensagens), saíram ' + todos.length);
  confere(/quero \/ uma marmita \/ pra viagem/.test(env[0].text), 'a resposta não juntou as três: ' + env[0].text);
});

await cenario('ferramenta + guarda de preço: consultou o cardápio e o valor não saiu (cardápio demonstrativo)', async () => {
  const tel = TEL(3);
  await zap(tel, 'tem feijoada hoje?');
  const env = await esperar('resposta', async () => { const e = await enviosPara(tel); return e.length >= 1 && e; });
  confere(!/R\$|reais|—/.test(env[0].text), 'preço ou travessão saiu: ' + env[0].text);
  confere(/valor a confirmar/.test(env[0].text), 'sem o "valor a confirmar": ' + env[0].text);
  const reg = await registro();
  const llm = reg.llm.filter((x) => x.tools.includes('consultar_cardapio'));
  confere(llm.length >= 2, 'o agente não fez a volta da ferramenta (' + llm.length + ' chamadas)');
  confere(llm.every((x) => x.model === 'gpt-6-sol' && x.temperature === undefined && x.max_completion_tokens > 0 && x.auth === 'Bearer sk-ensaio'), 'proxy: ' + JSON.stringify(llm[0]));
  const ev = (await api('/admin/ia/eventos?tipo=ia.respondeu')).body.find((e) => e.telefone === tel);
  confere(ev && ev.dados.ferramentas.some((f) => f.nome === 'consultar_cardapio') && ev.dados.avisos.includes('preco_removido'), 'evento: ' + JSON.stringify(ev?.dados));
  const uso = (await api('/admin/ia/uso?dias=1')).body;
  confere(uso.por_tipo.some((x) => x.tipo === 'atendente' && x.chamadas >= 2 && x.custo > 0), 'uso: ' + JSON.stringify(uso.por_tipo));
});

await cenario('chamar humano: avisa o cliente, entra na fila do painel e a IA não responde mais', async () => {
  const tel = TEL(4);
  await zap(tel, 'quero falar com uma pessoa');
  const env = await esperar('aviso', async () => { const e = await enviosPara(tel); return e.length >= 1 && e; });
  confere(env[0].text === 'Já chamo alguém da equipe!', 'aviso: ' + env[0].text);
  const c = await conversa(tel);
  confere(c.conversa.estado === 'humano' && c.conversa.humano_motivo === 'pediu_pessoa', 'estado: ' + c.conversa.estado + '/' + c.conversa.humano_motivo);
  const pol = await api('/admin/pedidos');
  confere(pol.body.ia.humano.some((x) => x.telefone === tel), 'não apareceu na fila do polling');
  await zap(tel, 'oi?');
  await dorme(6000);
  confere((await enviosPara(tel)).length === 1, 'a IA respondeu depois de chamar a equipe');
});

await cenario('equipe responde pelo celular: a IA pausa e não atropela', async () => {
  const tel = TEL(5);
  await zap(tel, 'Aqui é a Leticia do Mineirão, já te atendo!', { fromMe: true });
  await dorme(800);
  await zap(tel, 'beleza, quero uma marmita');
  await dorme(7000);
  confere((await enviosPara(tel)).length === 0, 'a IA respondeu por cima da equipe');
  const c = await conversa(tel);
  confere(c.conversa.estado === 'pausada' && c.conversa.pausa_motivo === 'equipe', 'estado: ' + c.conversa.estado);
  confere(c.mensagens.some((m) => m.autor === 'equipe'), 'mensagem da equipe não ficou no histórico');
});

await cenario('envio em massa da equipe (cardápio do dia): não pausa, e o cliente que responde é atendido pela IA', async () => {
  const [a, b] = [TEL(9), TEL(10)];
  const CARDAPIO = 'OUTRAS OPÇÕES DO DIA: Frango à Milanesa, Sobrecoxa assada, Carne de panela. Marmitex G e M';
  await zap(a, CARDAPIO, { fromMe: true });
  await zap(b, CARDAPIO, { fromMe: true });
  await dorme(800);
  for (const t of [a, b]) { const c = await conversa(t); confere(c.conversa.estado === 'ativa', `estado de ${t}: ${c.conversa.estado}`); }
  await zap(b, 'quero uma marmita de milanesa');
  await esperar('resposta da IA', async () => { const e = await enviosPara(b); return e.length >= 1 && e; }, 30000);
});

await cenario('silêncio: "obrigado" não pede resposta', async () => {
  const tel = TEL(1);
  const antes = (await enviosPara(tel)).length;
  await zap(tel, 'obrigado!');
  await dorme(7000);
  confere((await enviosPara(tel)).length === antes, 'respondeu um obrigado');
  const ev = (await api('/admin/ia/eventos?tipo=ia.respondeu')).body.find((e) => e.telefone === tel && e.dados.acao === 'silencio');
  confere(ev, 'sem o evento de silêncio');
});

await cenario('modelo fora do ar: o cliente recebe o aviso e a conversa vai para a equipe', async () => {
  const tel = TEL(6);
  await zap(tel, 'erro500');
  const env = await esperar('aviso', async () => { const e = await enviosPara(tel); return e.length >= 1 && e; }, 60000);
  confere(/equipe/.test(env[0].text), 'aviso: ' + env[0].text);
  const c = await conversa(tel);
  confere(c.conversa.estado === 'humano' && c.conversa.humano_motivo === 'ia_indisponivel', 'estado: ' + c.conversa.estado + '/' + c.conversa.humano_motivo);
});

await cenario('áudio: baixado da Evolution, transcrito, e a resposta usa o que foi dito', async () => {
  const tel = TEL(7);
  await zap(tel, { audioMessage: { seconds: 9, mimetype: 'audio/ogg; codecs=opus', ptt: true } });
  const env = await esperar('resposta', async () => { const e = await enviosPara(tel); return e.length >= 1 && e; });
  confere(/feijoada/i.test(env[0].text), 'a resposta não veio da transcrição: ' + env[0].text);
  const c = await conversa(tel);
  confere(/marmita grande/.test(c.mensagens[0].texto_ia || ''), 'texto_ia: ' + c.mensagens[0].texto_ia);
  const reg = await registro();
  confere(reg.outros.some((x) => x.transcricao && x.auth === 'Bearer sk-ensaio'), 'transcrição não passou pela chave do servidor');
});

await cenario('Testar IA: passa pelo n8n inteiro e nada sai pelo WhatsApp', async () => {
  const antes = (await registro()).envios.length;
  const p = await api('/admin/ia/teste', { method: 'POST', body: { texto: 'oi, é um teste' } });
  confere(p.body.n8n === true, 'disparo: ' + JSON.stringify(p.body));
  const g = await esperar('resposta no teste', async () => { const x = (await api('/admin/ia/teste')).body; return x.mensagens.filter((m) => m.autor === 'ia').length >= 2 && x; }, 30000);
  confere(/Recebi: oi, é um teste/.test(g.mensagens.find((m) => m.autor === 'ia').texto), 'texto do teste');
  confere((await registro()).envios.length === antes, 'o teste mandou mensagem pelo WhatsApp');
});

await cenario('modo de teste: número fora da lista não recebe resposta', async () => {
  const tel = TEL(99);
  await zap(tel, 'oi');
  await dorme(6000);
  confere((await enviosPara(tel)).length === 0, 'respondeu fora da lista');
  const c = await conversa(tel);
  confere(c && c.mensagens[0].estado === 'ignorada', 'mensagem deveria ficar registrada e ignorada');
});

await cenario('vigia: o n8n dá sinal a cada minuto e o WhatsApp aparece conectado', async () => {
  await esperar('batimento do vigia', async () => { const s = (await api('/admin/ia/status')).body; return s.estado?.n8n_em && s.estado?.whatsapp === 'open' && s; }, 75000);
});

await cenario('chave geral desligada: ninguém recebe resposta', async () => {
  await api('/admin/ia/config', { method: 'PUT', body: { ligada: false } });
  const tel = TEL(8);
  await zap(tel, 'oi');
  await dorme(6000);
  confere((await enviosPara(tel)).length === 0, 'respondeu com a IA desligada');
});

await cenario('nenhum erro de workflow (n8n.erro) no ensaio todo', async () => {
  const erros = (await api('/admin/ia/eventos?tipo=n8n.erro')).body;
  confere(erros.length === 0, erros.map((e) => `${e.dados?.workflow} › ${e.dados?.no}: ${e.dados?.mensagem}`).join(' | '));
});

log(falhas ? `${falhas} cenário(s) falharam` : 'todos os cenários passaram');
process.exit(falhas ? 1 : 0);
