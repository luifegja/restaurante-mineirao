// Checklist de implantação (/checklist/): leitura aberta, gravação só com a chave (secret ADMIN_KEY).
// Mesmo modelo do painel de gestão do Elite Top Team.
const json = { 'content-type': 'application/json', 'cache-control': 'no-store' };

export async function onRequestGet({ env }) {
  return new Response((await env.KV.get('tasks')) || 'null', { headers: json });
}

export async function onRequestPut({ request, env }) {
  if (!env.ADMIN_KEY || request.headers.get('x-key') !== env.ADMIN_KEY)
    return new Response('forbidden', { status: 403 });
  const body = await request.text();
  if (body.length > 200000) return new Response('too large', { status: 413 });
  try { JSON.parse(body); } catch { return new Response('bad json', { status: 400 }); }
  await env.KV.put('tasks', body);
  return new Response('ok');
}
