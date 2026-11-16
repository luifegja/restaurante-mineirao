// Evolution e OpenAI de mentira para o ensaio dos workflows (testes/n8n/roda.sh). Sem dependência: node mock.mjs
// - OpenAI: /v1/chat/completions (agente com ferramentas, roteiro pelas palavras do cliente) e /v1/audio/transcriptions
// - Evolution: /message/sendText, /instance/connectionState, /chat/getBase64FromMediaMessage
// - /_registro: o que foi chamado (para o e2e conferir); /_limpar zera
import http from 'node:http';

const reg = { envios: [], llm: [], outros: [] };
let n = 0;
const ECO = process.env.ECO_WEBHOOK || ''; // se definido, devolve o "eco" de cada envio (fromMe) para o n8n, como o WhatsApp faz

function corpoDe(req) { return new Promise((ok) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { ok(JSON.parse(d)); } catch { ok(d); } }); }); }
const json = (res, obj, st = 200) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

function ultimaDoCliente(msgs) {
  const user = [...msgs].reverse().find((m) => m.role === 'user' || m.role === 'human');
  const txt = typeof user?.content === 'string' ? user.content : Array.isArray(user?.content) ? user.content.map((c) => c.text || '').join(' ') : '';
  const i = txt.lastIndexOf('Mensagens novas do cliente');
  return (i >= 0 ? txt.slice(i) : txt).toLowerCase();
}

function respostaLLM(b) {
  const msgs = b.messages || [];
  const final = (obj) => ({ role: 'assistant', content: JSON.stringify(obj) });
  // visão
  if (msgs.some((m) => Array.isArray(m.content) && m.content.some((c) => c.type === 'image_url'))) return { role: 'assistant', content: 'Comprovante de pagamento: Pix de R$ 30,00 para Mineirão.' };
  const cliente = ultimaDoCliente(msgs);
  const usouFerramenta = msgs.some((m) => m.role === 'tool');
  const tools = (b.tools || []).map((t) => t.function?.name);
  if (cliente.includes('erro500')) return null;
  if (cliente.includes('feijoada') && !usouFerramenta && tools.includes('consultar_cardapio')) {
    return { role: 'assistant', content: null, tool_calls: [{ id: 'call_' + (++n), type: 'function', function: { name: 'consultar_cardapio', arguments: JSON.stringify({ busca: 'feijoada' }) } }] };
  }
  if (cliente.includes('meu pedido') && !usouFerramenta && tools.includes('consultar_pedidos')) {
    return { role: 'assistant', content: null, tool_calls: [{ id: 'call_' + (++n), type: 'function', function: { name: 'consultar_pedidos', arguments: JSON.stringify({ codigo: '' }) } }] };
  }
  if (cliente.includes('feijoada')) return final({ acao: 'responder', mensagens: ['Tem feijoada sim! Sai por R$ 39,90 — quer que eu chame a equipe pra fechar?'] });
  if (cliente.includes('atendente') || cliente.includes('pessoa')) return final({ acao: 'chamar_humano', mensagens: ['Já chamo alguém da equipe!'], motivo: 'pediu_pessoa', resumo: 'Cliente quer falar com uma pessoa.' });
  if (cliente.includes('obrigad')) return final({ acao: 'aguardar', mensagens: [] });
  if (cliente.includes('meu pedido')) return final({ acao: 'responder', mensagens: ['Seu pedido está sendo preparado.'] });
  const eco = cliente.split('\n').filter((l) => l.includes('cliente:')).map((l) => l.split('cliente:')[1].trim()).join(' / ');
  return final({ acao: 'responder', mensagens: ['Oi! Recebi: ' + eco.slice(0, 200), 'Posso ajudar em mais alguma coisa?'] });
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const b = req.method === 'POST' ? await corpoDe(req) : null;
  if (url.pathname === '/_registro') return json(res, reg);
  if (url.pathname === '/_limpar') { reg.envios = []; reg.llm = []; reg.outros = []; return json(res, { ok: true }); }
  if (url.pathname.startsWith('/message/sendText/')) {
    const id = 'MOCK' + Date.now() + (++n);
    reg.envios.push({ instancia: url.pathname.split('/').pop(), apikey: req.headers.apikey, ...b, id, em: new Date().toISOString() });
    if (ECO) setTimeout(() => fetch(ECO, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'messages.upsert', instance: 'mineirao', apikey: 'x', data: { key: { remoteJid: `${b.number}@s.whatsapp.net`, fromMe: true, id }, message: { conversation: b.text } } }) }).catch(() => {}), 150);
    return json(res, { key: { remoteJid: `${b.number}@s.whatsapp.net`, fromMe: true, id }, status: 'PENDING' }, 201);
  }
  if (url.pathname.startsWith('/instance/connectionState/')) return json(res, { instance: { instanceName: 'mineirao', state: 'open' } });
  if (url.pathname.startsWith('/chat/getBase64FromMediaMessage/')) { reg.outros.push({ midia: b }); return json(res, { base64: 'T2dnUw==', mimetype: 'audio/ogg; codecs=opus' }); }
  if (url.pathname === '/v1/audio/transcriptions') { reg.outros.push({ transcricao: true, auth: req.headers.authorization }); return json(res, { text: 'quero uma marmita grande, tem feijoada?' }); }
  if (url.pathname === '/v1/chat/completions') {
    reg.llm.push({ model: b.model, tools: (b.tools || []).map((t) => t.function?.name), temperature: b.temperature, max_tokens: b.max_tokens, max_completion_tokens: b.max_completion_tokens, response_format: b.response_format, auth: req.headers.authorization, n_msgs: (b.messages || []).length });
    const m = respostaLLM(b);
    if (!m) return json(res, { error: { message: 'falha simulada', type: 'server_error' } }, 500);
    return json(res, { id: 'chatcmpl-' + (++n), object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: b.model,
      choices: [{ index: 0, message: m, finish_reason: m.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 } });
  }
  reg.outros.push({ nao_mapeado: req.method + ' ' + url.pathname });
  json(res, { erro: 'não mapeado' }, 404);
}).listen(9000, () => console.log('mock ouvindo na 9000'));
