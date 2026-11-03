/* Painel do Mineirão: SPA vanilla com hash-router. Fala com ../api/admin/* (cookie de sessão). */
(() => {
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v) => Number(v || 0).toLocaleString('pt-BR');
const tel = (t) => { const m = String(t || '').match(/^55(\d{2})(\d{4,5})(\d{4})$/); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : t || ''; };
const hora = (iso) => iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '';
const dataBr = (d) => d ? d.slice(0, 10).split('-').reverse().join('/') : '';
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const somar = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ST = { novo: 'Novo', confirmado: 'Confirmado', preparando: 'Em preparo', saiu_entrega: 'Saiu p/ entrega', pronto_retirada: 'Pronto p/ retirar', entregue: 'Concluído', cancelado: 'Cancelado' };
const ORIG = { ifood: ['if', 'iFood'], ig: ['ig', 'Instagram'], instagram: ['ig', 'Instagram'], gmn: ['gmn', 'Google'], google: ['gmn', 'Google Ads'], qr: ['qr', 'QR'], mesa: ['qr', 'Mesa'], site: ['site', 'Site'], tiktok: ['tt', 'TikTok'], direto: ['', 'Direto'] };
const PROX = { novo: ['confirmado', 'Confirmar'], confirmado: ['preparando', 'Em preparo'], preparando: ['saiu_entrega', 'Saiu / pronto'], saiu_entrega: ['entregue', 'Concluir'], pronto_retirada: ['entregue', 'Concluir'] };

const S = { eu: null, rota: 'pedidos', pedidos: [], vistos: new Set(), aba: 'novo', timer: null, cat: null, cfg: null, graficos: [] };

async function api(path, opts = {}) {
  const r = await fetch('../api' + path, { credentials: 'same-origin', headers: { 'content-type': 'application/json', ...(opts.headers || {}) }, ...opts, body: opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Blob) ? JSON.stringify(opts.body) : opts.body });
  if (r.status === 401) { S.eu = null; telaLogin(); throw new Error('Faça login'); }
  const ct = r.headers.get('content-type') || '';
  const j = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error(j.erro || 'Erro ' + r.status);
  return j;
}
function toast(t, ruim) { const e = $('#toast'); e.textContent = t; e.style.background = ruim ? 'var(--brasa)' : 'var(--ferro)'; e.classList.add('on'); clearTimeout(e.t); e.t = setTimeout(() => e.classList.remove('on'), 2600); }
function modal(html) { $('#mod').innerHTML = '<div class="puxa"></div>' + html; $('#mod').classList.add('on'); $('#ov').classList.add('on'); document.body.style.overflow = 'hidden'; $$('.x', $('#mod')).forEach((b) => b.onclick = fecharModal); }
function fecharModal() { $('#mod').classList.remove('on'); $('#ov').classList.remove('on'); document.body.style.overflow = ''; }
$('#ov').onclick = fecharModal;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharModal(); });
const dono = () => S.eu?.papel === 'dono';
const campo = (f) => Object.fromEntries(new FormData(f).entries());

/* ---------- som de pedido novo ---------- */
let audio;
document.addEventListener('pointerdown', () => { if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {} } }, { once: true });
function bip() {
  try { navigator.vibrate?.([200, 100, 200]); } catch {}
  if (!audio) return;
  [0, .18, .36].forEach((t, i) => { const o = audio.createOscillator(), g = audio.createGain(); o.type = 'sine'; o.frequency.value = i === 1 ? 880 : 660; g.gain.value = .25; o.connect(g).connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .15); });
}

/* ---------- login / sessão ---------- */
async function iniciar() {
  try { S.eu = await api('/auth/eu'); } catch { return; }
  $('#quem').textContent = `${S.eu.nome} · ${S.eu.papel === 'dono' ? 'dona' : 'equipe'}`;
  $('#sair').hidden = false; $('#nav').hidden = false; $('#loja-st').hidden = false;
  $('#sair').onclick = async () => { await api('/auth/logout', { method: 'POST' }); location.reload(); };
  $('#loja-st').onclick = pausarLoja;
  situacaoLoja();
  montarNav(); rotear();
}
function telaLogin() {
  clearInterval(S.timer);
  $('#nav').hidden = true; $('#sair').hidden = true; $('#loja-st').hidden = true; $('#quem').textContent = '';
  $('#app').innerHTML = `<div class="login"><div class="br" data-brasao></div><h2>Entrar no painel</h2><form class="f" id="login"><label>E-mail<input name="email" type="email" autocomplete="username" required></label><label>Senha<input name="senha" type="password" autocomplete="current-password" required></label><p class="msg ruim" id="login-erro"></p><button class="b p w">Entrar</button></form></div>`;
  $('.login .br').innerHTML = $('.topo .br').innerHTML.replace(/bOuro0/g, 'bOuroL');
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/auth/login', { method: 'POST', body: campo(e.target) }); location.hash = '#/pedidos'; iniciar(); }
    catch (err) { $('#login-erro').textContent = err.message; }
  };
}
async function situacaoLoja() {
  try {
    const s = await api('/admin/situacao');
    const b = $('#loja-st'); b.classList.toggle('off', !s.aberto); b.querySelector('span').textContent = s.pausado ? 'Pausado' : s.aberto ? 'Aberto' : 'Fechado';
    S.sit = s;
  } catch {}
}
function pausarLoja() {
  const s = S.sit || {};
  modal(`<h2>${s.pausado ? 'Retomar pedidos' : 'Pausar pedidos'}<button class="x">×</button></h2><p style="font-size:.9rem;opacity:.8">${s.pausado ? 'A loja volta a receber pedidos na hora.' : 'O cardápio continua no ar, mas ninguém consegue fechar pedido até você retomar.'}</p>
    <form class="f" id="pausa" style="margin-top:12px">${s.pausado ? '' : '<label>Motivo (aparece pro cliente)<input name="motivo" placeholder="Ex.: cozinha lotada, voltamos às 13h"></label>'}<button class="b ${s.pausado ? 'v' : 'p'} w">${s.pausado ? 'Retomar agora' : 'Pausar agora'}</button></form>`);
  $('#pausa').onsubmit = async (e) => { e.preventDefault(); await api('/admin/pausa', { method: 'PUT', body: { pausado: !s.pausado, motivo: campo(e.target).motivo || '' } }); fecharModal(); situacaoLoja(); toast(s.pausado ? 'Pedidos retomados' : 'Pedidos pausados'); };
}

/* ---------- navegação ---------- */
const ROTAS = [['pedidos', '🧾', 'Pedidos'], ['produtos', '🍲', 'Cardápio'], ['clientes', '👥', 'Clientes', 1], ['relatorios', '📈', 'Relatórios', 1], ['mais', '☰', 'Mais']];
const MAIS = [['historico', '🗂️', 'Histórico de pedidos'], ['cupons', '🎟️', 'Cupons', 1], ['config', '⚙️', 'Configurações', 1], ['equipe', '🧑‍🍳', 'Equipe', 1], ['integracoes', '🔌', 'Integrações', 1], ['qr', '▦', 'QR codes', 1], ['backup', '💾', 'Backup (exportar tudo)', 1]];
function montarNav() {
  $('#nav').innerHTML = ROTAS.filter((r) => !r[3] || dono()).map(([r, i, n]) => `<a href="#/${r}" data-r="${r}"><b>${i}</b>${n}<span class="cnt" hidden></span></a>`).join('');
}
window.addEventListener('hashchange', rotear);
function rotear() {
  if (!S.eu) return;
  const r = (location.hash.replace(/^#\/?/, '') || 'pedidos').split('/');
  S.rota = r[0];
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.r === S.rota || (S.rota !== 'pedidos' && a.dataset.r === 'mais' && MAIS.some((m) => m[0] === S.rota))));
  clearInterval(S.timer); S.graficos.forEach((g) => g.destroy()); S.graficos = [];
  const v = VIEWS[S.rota] || VIEWS.pedidos;
  if (v.dono && !dono()) { location.hash = '#/pedidos'; return; }
  $('#app').innerHTML = '<p class="vazio">Carregando…</p>';
  v.fn(r.slice(1)).catch((e) => { $('#app').innerHTML = `<p class="vazio">${esc(e.message)}</p>`; });
  window.scrollTo(0, 0);
}
const VIEWS = {};

/* ---------- pedidos ---------- */
function cardPedido(p, hist, plano) {
  const min = Math.round((Date.now() - Date.parse(p.criado_em)) / 60000);
  const o = ORIG[p.origem] || ['', (p.origem || '').toUpperCase()];
  const prox = PROX[p.status];
  return `<div class="card ${p.status === 'novo' && !plano ? 'novo' : ''}" ${plano ? 'style="box-shadow:none;padding:0"' : `data-id="${p.id}"`}>
    <div class="cab"><span class="cod">${esc(p.codigo)}</span>${o[1] ? `<span class="tag ${o[0]}">${o[1]}</span>` : ''}<span class="tag ${p.status === 'cancelado' ? 'cancel' : p.status === 'entregue' ? 'ok' : 'st'}">${ST[p.status]}</span>
      <span class="tempo ${!hist && min > 25 && !['entregue', 'cancelado'].includes(p.status) ? 'lento' : ''}">${hist ? dataBr(p.dia) + ' ' + hora(p.criado_em) : min < 60 ? min + ' min' : Math.floor(min / 60) + 'h' + String(min % 60).padStart(2, '0')}</span></div>
    <div class="quem">${esc(p.nome)} <span class="sub">${tel(p.cliente_tel)}</span></div>
    <div class="sub">${p.modo === 'entrega' ? '🛵 ' + esc(p.bairro || '') + ' · ' + esc(p.endereco || '') : p.modo === 'mesa' ? '🪑 Mesa ' + esc(p.mesa) : '🏃 Retirada'}</div>
    <ul>${p.itens.map((i) => `<li>${i.qtd}x ${esc(i.nome)}${i.variacao ? ' · ' + esc(i.variacao) : ''}${opcoesTxt(i)}</li>`).join('')}${p.brinde ? `<li>🎁 ${esc(p.brinde)}</li>` : ''}${p.obs ? `<li><small>Obs.: ${esc(p.obs)}</small></li>` : ''}</ul>
    <div class="pe"><span class="tot">${brl(p.total)}</span><span class="sub">${esc(p.pagamento)}${p.troco_para ? ' · troco p/ ' + brl(p.troco_para) : ''}</span><span class="wa ${p.whatsapp_status === 'erro' ? 'erro' : ''}" title="Confirmação no WhatsApp">${{ enviado: '✅ zap', erro: '⚠️ zap falhou', indisponivel: '📵 zap manual', pendente: '⏳ zap', pulado: '' }[p.whatsapp_status] ?? ''}</span>
      ${prox && !hist ? `<button class="b s ${p.status === 'novo' ? 'p' : 'v'}" data-st="${prox[0]}">${prox[1]}</button>` : ''}</div></div>`;
}
function opcoesTxt(i) { try { const o = JSON.parse(i.opcoes || '[]'); return o.length ? `<small>${esc(o.map((x) => x.nome).join(', '))}</small>` : ''; } catch { return ''; } }

VIEWS.pedidos = { fn: async () => {
  $('#app').innerHTML = `<h2>Pedidos de hoje <span class="acoes"><button class="b s" id="atualizar">↻ Atualizar</button></span></h2><div class="abas" id="abas"></div><div class="cards" id="cards"></div>`;
  $('#atualizar').onclick = () => carregarPedidos(true);
  $('#abas').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.aba = b.dataset.aba; desenharPedidos(); } };
  $('#cards').onclick = acaoCard;
  await carregarPedidos(true);
  S.timer = setInterval(() => carregarPedidos(), 8000);
} };
async function carregarPedidos(primeira) {
  const r = await api('/admin/pedidos');
  const novos = r.pedidos.filter((p) => p.status === 'novo' && !S.vistos.has(p.id));
  if (S.vistos.size && novos.length) { bip(); toast(`🔔 ${novos.length} pedido${novos.length > 1 ? 's' : ''} novo${novos.length > 1 ? 's' : ''}!`); }
  r.pedidos.forEach((p) => S.vistos.add(p.id));
  S.pedidos = r.pedidos;
  const n = r.pedidos.filter((p) => p.status === 'novo').length;
  document.title = (n ? `(${n}) ` : '') + 'Painel · Mineirão';
  const cnt = $('#nav a[data-r="pedidos"] .cnt'); if (cnt) { cnt.hidden = !n; cnt.textContent = n; }
  if (S.rota === 'pedidos') desenharPedidos();
}
function desenharPedidos() {
  const grupos = [['novo', 'Novos', ['novo']], ['preparo', 'Em preparo', ['confirmado', 'preparando']], ['saiu', 'Saiu / pronto', ['saiu_entrega', 'pronto_retirada']], ['fim', 'Concluídos', ['entregue']], ['cancel', 'Cancelados', ['cancelado']]];
  const g = grupos.find((x) => x[0] === S.aba) || grupos[0];
  $('#abas').innerHTML = grupos.map(([k, n, sts]) => { const c = S.pedidos.filter((p) => sts.includes(p.status)).length; return `<button data-aba="${k}" class="${k === g[0] ? 'on' : ''}">${n}<span class="n">${c}</span></button>`; }).join('');
  const lista = S.pedidos.filter((p) => g[2].includes(p.status));
  $('#cards').innerHTML = lista.length ? lista.map((p) => cardPedido(p)).join('') : `<p class="vazio">Nada em "${g[1]}" por enquanto.</p>`;
}
async function acaoCard(e) {
  const b = e.target.closest('[data-st]'); const c = e.target.closest('.card'); if (!c) return;
  if (b) { e.stopPropagation(); b.disabled = true; try { await api('/admin/pedidos/' + c.dataset.id, { method: 'PATCH', body: { status: b.dataset.st } }); toast('Pedido ' + ST[b.dataset.st].toLowerCase()); await carregarPedidos(); } catch (err) { toast(err.message, true); b.disabled = false; } return; }
  abrirPedido(c.dataset.id);
}
async function abrirPedido(id) {
  const p = await api('/admin/pedidos/' + id);
  const prox = PROX[p.status];
  const aberto = !['entregue', 'cancelado'].includes(p.status);
  modal(`<h2>${esc(p.codigo)} <span class="tag st">${ST[p.status]}</span><button class="x">×</button></h2>
    ${cardPedido(p, true, true)}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0">
      ${aberto && prox ? `<button class="b ${p.status === 'novo' ? 'p' : 'v'}" data-st="${prox[0]}">${prox[1]}</button>` : ''}
      ${aberto && p.status === 'preparando' ? `<button class="b v" data-st="${p.modo === 'entrega' ? 'saiu_entrega' : 'pronto_retirada'}">${p.modo === 'entrega' ? 'Saiu p/ entrega' : 'Pronto p/ retirar'}</button>` : ''}
      <a class="b zap" target="_blank" rel="noopener" href="https://wa.me/${p.cliente_tel}?text=${encodeURIComponent('Olá, ' + p.nome.split(' ')[0] + '! Sobre o seu pedido ' + p.codigo + ': ')}">WhatsApp</a>
      <a class="b" target="_blank" href="imprimir.html?id=${p.id}">🖨️ Imprimir${p.impresso ? ' (de novo)' : ''}</a>
      <button class="b" id="reenviar">Reenviar confirmação</button>
      ${aberto ? '<button class="b" id="cancelar" style="color:var(--brasa)">Cancelar pedido</button>' : ''}
    </div>
    <p class="msg" id="pm"></p>
    <form class="f" id="obsf"><label>Observação interna<textarea name="obs_interna" rows="2">${esc(p.obs_interna || '')}</textarea></label>${dono() && aberto ? `<label>Taxa de entrega (ajuste)<input name="taxa" type="number" step="0.5" value="${p.taxa}"></label>` : ''}<button class="b s">Salvar</button></form>
    <h3>Cliente</h3><div class="row"><div class="tx"><b>${esc(p.cliente?.nome || p.nome)} · ${tel(p.cliente_tel)}</b><small>${p.cliente?.pedidos || 0} pedidos · ${brl(p.cliente?.total_gasto)} · ${p.cliente?.carimbos || 0} carimbos${p.cliente?.obs_interna ? ' · ' + esc(p.cliente.obs_interna) : ''}</small></div></div>
    <h3>Linha do tempo</h3><ul class="tl">${p.eventos.map((e) => { let d = {}; try { d = JSON.parse(e.dados || '{}'); } catch {} return `<li><span>${hora(e.criado_em)}</span>${e.tipo === 'criado' ? 'Pedido feito pelo cardápio' : e.tipo === 'whatsapp' ? `WhatsApp ${d.tipo}: ${d.status}` : e.tipo === 'cancelado' ? `Cancelado por ${esc(d.por)}${d.motivo ? ': ' + esc(d.motivo) : ''}` : `${ST[d.para] || d.para} por ${esc(d.por)}`}</li>`; }).join('')}</ul>`);
  $$('[data-st]', $('#mod')).forEach((b) => b.onclick = async () => { try { await api('/admin/pedidos/' + p.id, { method: 'PATCH', body: { status: b.dataset.st } }); fecharModal(); toast('Pedido ' + ST[b.dataset.st].toLowerCase()); carregarPedidos(); } catch (e) { toast(e.message, true); } });
  $('#reenviar').onclick = async () => { const r = await api('/admin/pedidos/' + p.id + '/reenviar', { method: 'POST' }); $('#pm').textContent = r.whatsapp === 'enviado' ? 'Confirmação reenviada ✅' : r.whatsapp === 'indisponivel' ? 'Envio automático desligado. Mande pelo WhatsApp: copiado!' : 'Falhou o envio (' + r.whatsapp + ')'; if (r.whatsapp === 'indisponivel') navigator.clipboard?.writeText(r.mensagem); };
  const cb = $('#cancelar'); if (cb) cb.onclick = () => { const m = prompt('Motivo do cancelamento (vai pro cliente):'); if (m === null) return; api('/admin/pedidos/' + p.id + '/cancelar', { method: 'POST', body: { motivo: m } }).then(() => { fecharModal(); toast('Pedido cancelado'); carregarPedidos(); }).catch((e) => toast(e.message, true)); };
  $('#obsf').onsubmit = async (e) => { e.preventDefault(); await api('/admin/pedidos/' + p.id, { method: 'PATCH', body: campo(e.target) }); toast('Salvo'); carregarPedidos(); };
}

VIEWS.historico = { fn: async () => {
  const hoje = hojeSP();
  $('#app').innerHTML = `<h2>Histórico de pedidos</h2><form class="periodo" id="hf"><input type="date" name="de" value="${somar(hoje, -6)}"><input type="date" name="ate" value="${hoje}"><select name="status"><option value="">Todos</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><input name="q" placeholder="Nome, telefone ou código"><button class="b s m">Buscar</button></form><div class="cards" id="cards"></div>`;
  const buscar = async () => { const q = new URLSearchParams(campo($('#hf'))); const r = await api('/admin/pedidos?' + q); $('#cards').innerHTML = r.pedidos.length ? r.pedidos.map((p) => cardPedido(p, true)).join('') : '<p class="vazio">Nenhum pedido nesse filtro.</p>'; };
  $('#hf').onsubmit = (e) => { e.preventDefault(); buscar(); };
  $('#cards').onclick = (e) => { const c = e.target.closest('.card'); if (c) abrirPedido(c.dataset.id); };
  buscar();
} };

/* ---------- cardápio ---------- */
VIEWS.produtos = { fn: async () => {
  const d = await api('/admin/catalogo'); S.cat = d;
  const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  $('#app').innerHTML = `<h2>Cardápio ${dono() ? '<span class="acoes"><button class="b s" id="nova-cat">+ Categoria</button><button class="b s p" id="novo-prod">+ Produto</button></span>' : ''}</h2>
    ${dono() ? `<div class="catbox"><div class="cab"><b>Prato do dia</b></div><form class="f" id="pdd"><div class="l2">${DIAS.map((n, i) => `<label>${n}<input name="${i}" value="${esc(d.prato_do_dia[i] || '')}" placeholder="Ex.: Frango com quiabo"></label>`).join('')}</div><button class="b s m" style="justify-self:start">Salvar prato do dia</button></form></div>` : ''}
    <div id="cats"></div>`;
  desenharCat();
  if (dono()) {
    $('#nova-cat').onclick = () => formCategoria();
    $('#novo-prod').onclick = () => formProduto();
    $('#pdd').onsubmit = async (e) => { e.preventDefault(); await api('/admin/config', { method: 'PUT', body: { prato_do_dia: campo(e.target) } }); toast('Prato do dia salvo'); };
  }
} };
function desenharCat() {
  const cats = S.cat.categorias;
  $('#cats').innerHTML = cats.map((c, ci) => `<div class="catbox ${c.ativo ? '' : 'off'}"><div class="cab"><b>${esc(c.nome)}${c.ativo ? '' : ' <span class="tag">oculta</span>'}</b>
      ${dono() ? `<button class="ico" data-mv="${ci}:-1" title="Subir">⬆️</button><button class="ico" data-mv="${ci}:1" title="Descer">⬇️</button><button class="ico" data-ecat="${c.id}" title="Editar">✏️</button>` : ''}</div>
    <div class="lista">${c.produtos.map((p) => `<div class="row ${p.ativo ? '' : 'off'}" data-p="${p.id}">${p.foto_url ? `<img src="${esc(p.foto_url)}" alt="">` : '<span class="emo">🍽️</span>'}
      <div class="tx"><b>${esc(p.nome)}${p.destaque ? ' ⭐' : ''}${p.ativo ? '' : ' <span class="tag">oculto</span>'}</b><small>${p.variacoes.length ? p.variacoes.map((v) => v.nome + ' ' + brl(v.preco)).join(' · ') : brl(p.preco_promo > 0 ? p.preco_promo : p.preco) + (p.preco_promo > 0 ? ' (de ' + brl(p.preco) + ')' : '')}${p.grupos.length ? ' · ' + p.grupos.length + ' grupo(s) de opções' : ''}</small></div>
      <label class="sw brasa" title="Esgotou hoje"><input type="checkbox" data-esg="${p.id}" ${p.esgotado ? 'checked' : ''}><span>${p.esgotado ? 'Esgotado' : 'Tem'}</span></label>
      ${dono() ? `<button class="ico" data-eprod="${p.id}" title="Editar">✏️</button>` : ''}</div>`).join('') || '<p class="vazio" style="padding:10px">Sem produtos.</p>'}</div></div>`).join('');
  $('#cats').onchange = async (e) => { const i = e.target.closest('[data-esg]'); if (!i) return; await api(`/admin/produtos/${i.dataset.esg}/esgotado`, { method: 'PATCH', body: { esgotado: i.checked } }); i.nextElementSibling.textContent = i.checked ? 'Esgotado' : 'Tem'; toast(i.checked ? 'Marcado como esgotado' : 'Voltou pro cardápio'); };
  $('#cats').onclick = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.eprod) formProduto(b.dataset.eprod);
    if (b.dataset.ecat) formCategoria(b.dataset.ecat);
    if (b.dataset.mv) { const [i, d] = b.dataset.mv.split(':').map(Number); const j = i + d; if (j < 0 || j >= S.cat.categorias.length) return; const a = S.cat.categorias; [a[i], a[j]] = [a[j], a[i]]; await api('/admin/ordem', { method: 'PUT', body: { categorias: a.map((c) => c.id) } }); desenharCat(); }
  };
}
function formCategoria(id) {
  const c = id ? S.cat.categorias.find((x) => x.id === id) : { nome: '', descricao: '', ativo: 1 };
  modal(`<h2>${id ? 'Editar' : 'Nova'} categoria<button class="x">×</button></h2><form class="f" id="fc"><label>Nome<input name="nome" value="${esc(c.nome)}" required></label><label>Descrição<input name="descricao" value="${esc(c.descricao || '')}"></label><label class="chk"><input type="checkbox" name="ativo" ${c.ativo ? 'checked' : ''}>Visível no cardápio</label>
    <div style="display:flex;gap:8px"><button class="b p">Salvar</button>${id ? '<button type="button" class="b" id="del" style="color:var(--brasa)">Apagar</button>' : ''}</div></form>`);
  $('#fc').onsubmit = async (e) => { e.preventDefault(); const b = campo(e.target); b.ativo = !!b.ativo; try { await api(id ? '/admin/categorias/' + id : '/admin/categorias', { method: id ? 'PUT' : 'POST', body: b }); fecharModal(); toast('Categoria salva'); rotear(); } catch (err) { toast(err.message, true); } };
  const del = $('#del'); if (del) del.onclick = async () => { if (!confirm('Apagar a categoria?')) return; try { await api('/admin/categorias/' + id, { method: 'DELETE' }); fecharModal(); rotear(); } catch (err) { toast(err.message, true); } };
}
function formProduto(id) {
  const p = id ? S.cat.categorias.flatMap((c) => c.produtos).find((x) => x.id === id) : { nome: '', descricao: '', preco: '', preco_promo: '', foto_url: '', tag: '', ativo: 1, destaque: 0, categoria_id: S.cat.categorias[0]?.id, variacoes: [], grupos: [] };
  const linVar = (v = {}) => `<div class="lin"><input name="v_nome" placeholder="Ex.: P, M, G" value="${esc(v.nome || '')}"><input name="v_preco" type="number" step="0.01" placeholder="R$" value="${v.preco ?? ''}"><button type="button" class="rm">×</button></div>`;
  const linOp = (o = {}) => `<div class="lin"><input name="o_nome" placeholder="Opção" value="${esc(o.nome || '')}"><input name="o_preco" type="number" step="0.01" placeholder="+R$" value="${o.preco_extra || ''}"><button type="button" class="rm">×</button></div>`;
  const grupo = (g = { opcoes: [] }) => `<div class="bloco grupo"><div class="lin" style="grid-template-columns:1fr 60px 60px 36px"><input name="g_nome" placeholder="Nome do grupo (ex.: Escolha a mistura)" value="${esc(g.nome || '')}"><input name="g_min" type="number" min="0" placeholder="mín" value="${g.minimo ?? 0}" title="Mínimo"><input name="g_max" type="number" min="1" placeholder="máx" value="${g.maximo ?? 1}" title="Máximo"><button type="button" class="rm rmg">×</button></div><div class="ops">${g.opcoes.map(linOp).join('')}</div><button type="button" class="b s add addop">+ opção</button></div>`;
  modal(`<h2>${id ? 'Editar' : 'Novo'} produto<button class="x">×</button></h2><form class="f" id="fp">
    <label>Nome<input name="nome" value="${esc(p.nome)}" required></label>
    <label>Descrição<textarea name="descricao" rows="2">${esc(p.descricao || '')}</textarea></label>
    <div class="l3"><label>Preço<input name="preco" type="number" step="0.01" value="${p.preco}" required></label><label>Promoção<input name="preco_promo" type="number" step="0.01" value="${p.preco_promo || ''}" placeholder="opcional"></label><label>Etiqueta<input name="tag" value="${esc(p.tag || '')}" placeholder="Mais pedida"></label></div>
    <label>Categoria<select name="categoria_id">${S.cat.categorias.map((c) => `<option value="${c.id}" ${c.id === p.categoria_id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
    <label>Foto <small style="font-weight:400">(a foto é reduzida no celular antes de subir)</small><input type="file" accept="image/*" id="foto"><input type="hidden" name="foto_url" value="${esc(p.foto_url || '')}"></label>
    <div id="prev">${p.foto_url ? `<img src="${esc(p.foto_url)}" style="width:120px;height:120px;object-fit:cover;border-radius:12px">` : ''}</div>
    <div class="l2"><label class="chk"><input type="checkbox" name="ativo" ${p.ativo ? 'checked' : ''}>Visível</label><label class="chk"><input type="checkbox" name="destaque" ${p.destaque ? 'checked' : ''}>Destaque ⭐</label></div>
    <h3>Tamanhos / variações <small style="font-weight:400;letter-spacing:0;text-transform:none">(se tiver, o preço vem daqui)</small></h3><div class="bloco" id="vars">${p.variacoes.map(linVar).join('')}<button type="button" class="b s add" id="addvar">+ tamanho</button></div>
    <h3>Grupos de opções <small style="font-weight:400;letter-spacing:0;text-transform:none">(sabor, ponto da carne, adicionais)</small></h3><div id="grupos">${p.grupos.map(grupo).join('')}</div><button type="button" class="b s" id="addgrupo">+ grupo de opções</button>
    <p class="msg ruim" id="fpe"></p>
    <div style="display:flex;gap:8px;margin-top:8px"><button class="b p">Salvar produto</button>${id ? '<button type="button" class="b" id="del" style="color:var(--brasa)">Apagar</button>' : ''}</div></form>`);
  const f = $('#fp');
  $('#addvar').onclick = () => $('#addvar').insertAdjacentHTML('beforebegin', linVar());
  $('#addgrupo').onclick = () => $('#grupos').insertAdjacentHTML('beforeend', grupo());
  f.onclick = (e) => { if (e.target.classList.contains('rmg')) e.target.closest('.grupo').remove(); else if (e.target.classList.contains('rm')) e.target.closest('.lin').remove(); else if (e.target.classList.contains('addop')) e.target.previousElementSibling.insertAdjacentHTML('beforeend', linOp()); };
  $('#foto').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    $('#fpe').textContent = 'Enviando foto…';
    try { const blob = await reduzir(file); const r = await api('/admin/fotos', { method: 'POST', headers: { 'content-type': 'image/webp' }, body: blob }); f.foto_url.value = r.url; $('#prev').innerHTML = `<img src="${r.url}" style="width:120px;height:120px;object-fit:cover;border-radius:12px">`; $('#fpe').textContent = ''; }
    catch (err) { $('#fpe').textContent = err.message; }
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const b = campo(f); b.ativo = !!b.ativo; b.destaque = !!b.destaque;
    b.variacoes = $$('#vars .lin').map((l) => ({ nome: l.querySelector('[name=v_nome]').value, preco: l.querySelector('[name=v_preco]').value }));
    b.grupos = $$('#grupos .grupo').map((g) => ({ nome: g.querySelector('[name=g_nome]').value, minimo: g.querySelector('[name=g_min]').value, maximo: g.querySelector('[name=g_max]').value, opcoes: $$('.ops .lin', g).map((l) => ({ nome: l.querySelector('[name=o_nome]').value, preco_extra: l.querySelector('[name=o_preco]').value })) }));
    try { await api(id ? '/admin/produtos/' + id : '/admin/produtos', { method: id ? 'PUT' : 'POST', body: b }); fecharModal(); toast('Produto salvo'); rotear(); } catch (err) { $('#fpe').textContent = err.message; }
  };
  const del = $('#del'); if (del) del.onclick = async () => { if (!confirm('Apagar o produto? Os pedidos antigos continuam com o nome.')) return; await api('/admin/produtos/' + id, { method: 'DELETE' }); fecharModal(); rotear(); };
}
function reduzir(file) {
  return new Promise((res, rej) => {
    const img = new Image(); img.onload = () => {
      const max = 800, s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => b ? res(b) : rej(new Error('Não deu pra converter a foto')), 'image/webp', .82);
      URL.revokeObjectURL(img.src);
    }; img.onerror = () => rej(new Error('Arquivo de imagem inválido')); img.src = URL.createObjectURL(file);
  });
}

/* ---------- cupons ---------- */
VIEWS.cupons = { dono: 1, fn: async () => {
  const lista = await api('/admin/cupons');
  $('#app').innerHTML = `<h2>Cupons <span class="acoes"><button class="b s p" id="novo">+ Cupom</button></span></h2><div class="lista">${lista.map((c) => `<div class="row ${c.ativo ? '' : 'off'}" data-id="${c.id}"><div class="tx"><b>${esc(c.codigo)} · ${c.tipo === 'percentual' ? c.valor + '% off' : c.tipo === 'valor' ? brl(c.valor) + ' off' : '🎁 ' + esc(c.brinde_texto || 'brinde')}</b><small>${c.usos} uso(s)${c.limite_usos ? ' de ' + c.limite_usos : ''}${c.minimo ? ' · mínimo ' + brl(c.minimo) : ''}${c.so_primeiro_pedido ? ' · só 1º pedido' : ''}${c.validade ? ' · até ' + dataBr(c.validade) : ''}${c.origem_restrita ? ' · só ' + c.origem_restrita : ''}</small></div><button class="ico" data-e="${c.id}">✏️</button></div>`).join('') || '<p class="vazio">Nenhum cupom.</p>'}</div>`;
  const form = (c = { tipo: 'brinde', ativo: 1 }) => {
    modal(`<h2>${c.id ? 'Editar' : 'Novo'} cupom<button class="x">×</button></h2><form class="f" id="fc"><div class="l2"><label>Código<input name="codigo" value="${esc(c.codigo || '')}" required style="text-transform:uppercase"></label><label>Tipo<select name="tipo">${['brinde', 'percentual', 'valor'].map((t) => `<option value="${t}" ${c.tipo === t ? 'selected' : ''}>${{ brinde: 'Brinde', percentual: '% de desconto', valor: 'R$ de desconto' }[t]}</option>`).join('')}</select></label></div>
      <div class="l2"><label>Valor (% ou R$)<input name="valor" type="number" step="0.01" value="${c.valor || ''}"></label><label>Pedido mínimo (R$)<input name="minimo" type="number" step="0.01" value="${c.minimo || ''}"></label></div>
      <label>Texto do brinde<input name="brinde_texto" value="${esc(c.brinde_texto || '')}" placeholder="Ex.: Doce de leite de cortesia"></label>
      <div class="l3"><label>Validade<input name="validade" type="date" value="${c.validade || ''}"></label><label>Limite de usos<input name="limite_usos" type="number" value="${c.limite_usos || ''}"></label><label>Só do canal<select name="origem_restrita"><option value="">qualquer</option>${['ig', 'ifood', 'gmn', 'qr', 'site', 'tiktok'].map((o) => `<option ${c.origem_restrita === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label></div>
      <div class="l2"><label class="chk"><input type="checkbox" name="so_primeiro_pedido" ${c.so_primeiro_pedido ? 'checked' : ''}>Só no 1º pedido</label><label class="chk"><input type="checkbox" name="ativo" ${c.ativo ? 'checked' : ''}>Ativo</label></div>
      <div style="display:flex;gap:8px"><button class="b p">Salvar</button>${c.id ? '<button type="button" class="b" id="del" style="color:var(--brasa)">Apagar</button>' : ''}</div></form>`);
    $('#fc').onsubmit = async (e) => { e.preventDefault(); const b = campo(e.target); b.so_primeiro_pedido = !!b.so_primeiro_pedido; b.ativo = !!b.ativo; try { await api(c.id ? '/admin/cupons/' + c.id : '/admin/cupons', { method: c.id ? 'PUT' : 'POST', body: b }); fecharModal(); rotear(); } catch (err) { toast(err.message, true); } };
    const del = $('#del'); if (del) del.onclick = async () => { if (confirm('Apagar o cupom?')) { await api('/admin/cupons/' + c.id, { method: 'DELETE' }); fecharModal(); rotear(); } };
  };
  $('#novo').onclick = () => form();
  $('#app').onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) form(lista.find((c) => c.id === b.dataset.e)); };
} };

/* ---------- clientes ---------- */
VIEWS.clientes = { dono: 1, fn: async () => {
  $('#app').innerHTML = `<h2>Clientes <span class="acoes"><a class="b s" href="../api/admin/clientes.csv">⬇ CSV (lista de transmissão)</a></span></h2><form class="periodo" id="cf"><input name="q" placeholder="Nome ou telefone" style="flex:1"><button class="b s m">Buscar</button></form><div class="lista" id="lc"></div>`;
  const buscar = async () => { const l = await api('/admin/clientes?q=' + encodeURIComponent($('#cf').q.value)); $('#lc').innerHTML = l.length ? l.map((c) => `<div class="row" data-t="${c.telefone}"><div class="tx"><b>${esc(c.nome || '(sem nome)')} · ${c.telefone_bonito}</b><small>${c.pedidos} pedido(s) · ${brl(c.total_gasto)} · ${c.carimbos} carimbo(s) · último ${dataBr(c.ultimo_pedido_em)}${c.origem_primeira ? ' · veio do ' + (ORIG[c.origem_primeira]?.[1] || c.origem_primeira) : ''}${c.opt_in_transmissao ? '' : ' · ✖ sem transmissão'}</small></div></div>`).join('') : '<p class="vazio">Nenhum cliente ainda.</p>'; };
  $('#cf').onsubmit = (e) => { e.preventDefault(); buscar(); };
  $('#lc').onclick = async (e) => {
    const r = e.target.closest('[data-t]'); if (!r) return;
    const c = await api('/admin/clientes/' + r.dataset.t);
    modal(`<h2>${esc(c.nome || c.telefone_bonito)}<button class="x">×</button></h2><div class="kpis"><div class="kpi"><small>Pedidos</small><b>${c.pedidos}</b></div><div class="kpi"><small>Gasto</small><b>${brl(c.total_gasto)}</b></div><div class="kpi"><small>Carimbos</small><b>${c.carimbos}</b></div><div class="kpi"><small>Resgates</small><b>${c.resgates}</b></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0"><a class="b zap" target="_blank" rel="noopener" href="https://wa.me/${c.telefone}">WhatsApp</a></div>
      <form class="f" id="cfm"><label>Nome<input name="nome" value="${esc(c.nome || '')}"></label><label>Observação interna<textarea name="obs_interna" rows="2">${esc(c.obs_interna || '')}</textarea></label><div class="l2"><label>Carimbos (ajuste)<input name="carimbos" type="number" min="0" value="${c.carimbos}"></label><label class="chk"><input type="checkbox" name="opt_in_transmissao" ${c.opt_in_transmissao ? 'checked' : ''}>Recebe lista de transmissão</label></div><button class="b p" style="justify-self:start">Salvar</button></form>
      <h3>Pedidos</h3><div class="cards">${c.pedidos.map((p) => cardPedido(p, true)).join('')}</div>`);
    $('#cfm').onsubmit = async (e) => { e.preventDefault(); const b = campo(e.target); b.opt_in_transmissao = !!b.opt_in_transmissao; await api('/admin/clientes/' + c.telefone, { method: 'PATCH', body: b }); toast('Cliente salvo'); buscar(); };
    $$('.card', $('#mod')).forEach((el) => el.onclick = () => abrirPedido(el.dataset.id));
  };
  buscar();
} };

/* ---------- relatórios ---------- */
VIEWS.relatorios = { dono: 1, fn: async () => {
  const hoje = hojeSP();
  const pre = [['Hoje', hoje, hoje], ['7 dias', somar(hoje, -6), hoje], ['30 dias', somar(hoje, -29), hoje], ['Este mês', hoje.slice(0, 8) + '01', hoje], ['Mês passado', somar(hoje.slice(0, 8) + '01', -1).slice(0, 8) + '01', somar(hoje.slice(0, 8) + '01', -1)]];
  $('#app').innerHTML = `<h2>Relatórios <span class="acoes"><a class="b s" id="csv" href="#">⬇ CSV dos pedidos</a></span></h2><form class="periodo" id="pf">${pre.map((p, i) => `<button type="button" class="b s" data-de="${p[1]}" data-ate="${p[2]}">${p[0]}</button>`).join('')}<input type="date" name="de" value="${somar(hoje, -29)}"><input type="date" name="ate" value="${hoje}"><button class="b s m">Ver</button></form><div id="rel"></div>`;
  const ver = async () => {
    const de = $('#pf').de.value, ate = $('#pf').ate.value;
    $('#csv').href = `../api/admin/relatorios.csv?de=${de}&ate=${ate}`;
    const r = await api(`/admin/relatorios?de=${de}&ate=${ate}`);
    const d = (a, b, fmt = num) => { if (!b) return ''; const v = Math.round((a - b) / b * 100); return `<span class="${v >= 0 ? 'up' : 'dn'}">${v >= 0 ? '▲' : '▼'} ${Math.abs(v)}% <small style="opacity:.6">vs ${fmt(b)}</small></span>`; };
    const tab = (lista, col = 'pedidos') => lista.length ? `<table><tr><th></th><th class="n">Pedidos</th><th class="n">Faturamento</th></tr>${lista.map((x) => `<tr><td>${esc(x.nome)}</td><td class="n">${x.pedidos}</td><td class="n">${brl(x.faturamento)}</td></tr>`).join('')}</table>` : '<p class="vazio" style="padding:8px">Sem dados.</p>';
    $('#rel').innerHTML = `<div class="kpis"><div class="kpi"><small>Pedidos</small><b>${r.totais.pedidos}</b>${d(r.totais.pedidos, r.anterior.pedidos)}</div><div class="kpi"><small>Faturamento</small><b>${brl(r.totais.faturamento)}</b>${d(r.totais.faturamento, r.anterior.faturamento, brl)}</div><div class="kpi"><small>Ticket médio</small><b>${brl(r.totais.ticket)}</b>${d(r.totais.ticket, r.anterior.ticket, brl)}</div><div class="kpi"><small>Cancelados</small><b>${r.totais.cancelados}</b><span>${r.totais.pedidos + r.totais.cancelados ? Math.round(r.totais.cancelados / (r.totais.pedidos + r.totais.cancelados) * 100) : 0}% dos pedidos</span></div></div>
      <div class="kpis" style="margin-top:10px"><div class="kpi"><small>Clientes</small><b>${r.clientes.total}</b><span>${r.clientes.novos} novos · ${r.clientes.recorrentes} voltaram</span></div><div class="kpi"><small>Taxas de entrega</small><b>${brl(r.totais.taxas)}</b></div><div class="kpi"><small>Descontos</small><b>${brl(r.totais.descontos)}</b></div><div class="kpi"><small>Período anterior</small><b>${r.anterior.pedidos}</b><span>${brl(r.anterior.faturamento)}</span></div></div>
      <div class="graf"><h3>Pedidos por dia</h3><canvas id="g-dia" height="110"></canvas></div>
      <div class="g2"><div class="graf"><h3>Horário de pico</h3><canvas id="g-hora" height="160"></canvas></div><div class="graf"><h3>De onde vêm os pedidos</h3><canvas id="g-orig" height="160"></canvas></div></div>
      <div class="g2"><div class="graf"><h3>Mais vendidos</h3><canvas id="g-prod" height="${Math.max(160, r.produtos.length * 22)}"></canvas></div><div class="graf"><h3>Por canal</h3>${tab(r.por_origem)}<h3>Entrega × retirada</h3>${tab(r.por_modo)}</div></div>
      <div class="g2"><div class="graf"><h3>Pagamento</h3>${tab(r.por_pagamento)}<h3>Bairros</h3>${tab(r.por_bairro)}</div><div class="graf"><h3>Cupons</h3>${tab(r.cupons)}<h3>Cancelamentos</h3>${r.cancelamentos.length ? `<table>${r.cancelamentos.map((c) => `<tr><td>${esc(c.codigo)}<br><small>${dataBr(c.dia)}</small></td><td>${esc(c.motivo || '')}</td><td class="n">${brl(c.total)}</td></tr>`).join('')}</table>` : '<p class="vazio" style="padding:8px">Nenhum.</p>'}</div></div>`;
    if (!window.Chart) return;
    Chart.defaults.font.family = 'Work Sans, system-ui, sans-serif'; Chart.defaults.color = '#3E2718';
    const mk = (id, cfg) => S.graficos.push(new Chart($('#' + id), cfg));
    mk('g-dia', { type: 'bar', data: { labels: r.por_dia.map((x) => dataBr(x.dia).slice(0, 5)), datasets: [{ label: 'Pedidos', data: r.por_dia.map((x) => x.pedidos), backgroundColor: '#C62B3A', borderRadius: 6 }, { label: 'Faturamento (R$)', data: r.por_dia.map((x) => x.faturamento), type: 'line', borderColor: '#D4A43A', backgroundColor: '#D4A43A', yAxisID: 'y2', tension: .3 }] }, options: { responsive: true, scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, y2: { position: 'right', beginAtZero: true, grid: { display: false } } } } });
    mk('g-hora', { type: 'bar', data: { labels: r.por_hora.map((x) => x.hora + 'h'), datasets: [{ label: 'Pedidos', data: r.por_hora.map((x) => x.pedidos), backgroundColor: '#12332A', borderRadius: 6 }] }, options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    mk('g-orig', { type: 'doughnut', data: { labels: r.por_origem.map((x) => x.nome), datasets: [{ data: r.por_origem.map((x) => x.pedidos), backgroundColor: ['#C62B3A', '#D4A43A', '#12332A', '#23713A', '#8A5A35', '#F5C542', '#3E2718'] }] }, options: { plugins: { legend: { position: 'right' } } } });
    mk('g-prod', { type: 'bar', data: { labels: r.produtos.map((x) => x.nome), datasets: [{ label: 'Unidades', data: r.produtos.map((x) => x.qtd), backgroundColor: '#D4A43A', borderRadius: 6 }] }, options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { precision: 0 } } } } });
  };
  $('#pf').onsubmit = (e) => { e.preventDefault(); ver(); };
  $('#pf').onclick = (e) => { const b = e.target.closest('[data-de]'); if (b) { $('#pf').de.value = b.dataset.de; $('#pf').ate.value = b.dataset.ate; ver(); } };
  ver();
} };

/* ---------- configurações ---------- */
VIEWS.config = { dono: 1, fn: async () => {
  const c = await api('/admin/config'); S.cfg = c;
  const bairros = await api('/admin/bairros');
  const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const PAG = ['Pix', 'Cartão', 'Dinheiro', 'Vale-refeição'];
  $('#app').innerHTML = `<h2>Configurações</h2><form class="f" id="cf">
    <div class="catbox"><div class="cab"><b>Loja</b></div><div class="f"><div class="l2"><label>Nome<input name="loja.nome" value="${esc(c.loja.nome)}"></label><label>WhatsApp (só números)<input name="loja.telefone" value="${esc(c.loja.telefone)}"></label></div>
      <label>Endereço<input name="loja.endereco" value="${esc(c.loja.endereco)}"></label><label>Chave Pix (aparece pro cliente quando escolhe Pix)<input name="loja.pix" value="${esc(c.loja.pix || '')}"></label>
      <label>Aviso no topo do cardápio<input name="loja.aviso" value="${esc(c.loja.aviso || '')}" placeholder="Ex.: Hoje sem entrega na Tortuga"></label>
      <div class="l3"><label>Tempo entrega (min)<input name="loja.tempo_entrega" type="number" value="${c.loja.tempo_entrega}"></label><label>Tempo retirada (min)<input name="loja.tempo_retirada" type="number" value="${c.loja.tempo_retirada}"></label><label>Pedido mínimo (R$)<input name="loja.pedido_minimo" type="number" step="0.01" value="${c.loja.pedido_minimo}"></label></div>
      <label class="chk"><input type="checkbox" name="loja.demonstrativo" ${c.loja.demonstrativo ? 'checked' : ''}>Mostrar faixa "cardápio demonstrativo" (tirar quando os preços forem validados)</label></div></div>
    <div class="catbox"><div class="cab"><b>Horários</b></div><div class="horarios">${DIAS.map((n, i) => { const t = c.horarios[i] || []; return `<div class="dia"><b>${n}</b><input type="time" name="h.${i}.0.0" value="${t[0]?.[0] || ''}"><input type="time" name="h.${i}.0.1" value="${t[0]?.[1] || ''}"><input type="time" name="h.${i}.1.0" value="${t[1]?.[0] || ''}" title="2º turno"><input type="time" name="h.${i}.1.1" value="${t[1]?.[1] || ''}"></div>`; }).join('')}<small style="opacity:.7">Deixe em branco o dia fechado. O 2º par é para quem abre de novo à noite.</small></div></div>
    <div class="catbox"><div class="cab"><b>Pagamento e modos</b></div><div class="f"><div>${PAG.map((p) => `<label class="chk" style="display:inline-flex;margin-right:14px"><input type="checkbox" name="pag" value="${p}" ${c.loja.pagamentos.includes(p) ? 'checked' : ''}>${p}</label>`).join('')}</div>
      <div>${[['entrega', 'Entrega'], ['retirada', 'Retirada'], ['mesa', 'Mesa (QR)']].map(([k, n]) => `<label class="chk" style="display:inline-flex;margin-right:14px"><input type="checkbox" name="modo" value="${k}" ${c.loja.modos.includes(k) ? 'checked' : ''}>${n}</label>`).join('')}</div></div></div>
    <div class="catbox"><div class="cab"><b>Bairros e taxa de entrega</b></div><div class="bloco" id="bairros">${bairros.map((b) => `<div class="lin"><input name="b_nome" value="${esc(b.nome)}"><input name="b_taxa" type="number" step="0.5" value="${b.taxa}"><button type="button" class="rm">×</button></div>`).join('')}<button type="button" class="b s add" id="addb">+ bairro</button></div></div>
    <div class="catbox"><div class="cab"><b>Mensagens no WhatsApp</b></div><div class="f"><small style="opacity:.7">Pode usar: {nome} {codigo} {itens} {total} {modo} {pagamento} {tempo} {loja} {motivo}</small>
      ${[['confirmacao', 'Confirmação do pedido'], ['saiu_entrega', 'Saiu para entrega'], ['pronto_retirada', 'Pronto para retirar'], ['cancelado', 'Cancelado']].map(([k, n]) => `<label><span style="display:flex;justify-content:space-between">${n}<label class="sw"><input type="checkbox" name="env.${k}" ${c.mensagens.enviar[k] !== false ? 'checked' : ''}>enviar</label></span><textarea name="msg.${k}" rows="3">${esc(c.mensagens[k])}</textarea></label>`).join('')}</div></div>
    <div class="catbox"><div class="cab"><b>Clube Trem Bão</b></div><div class="f"><label class="chk"><input type="checkbox" name="clube.ativo" ${c.clube.ativo ? 'checked' : ''}>Ativo</label><div class="l2"><label>Pedidos para ganhar<input name="clube.meta" type="number" min="2" value="${c.clube.meta}"></label><label>Prêmio<input name="clube.premio" value="${esc(c.clube.premio)}"></label></div><label>Texto no cardápio<input name="clube.texto" value="${esc(c.clube.texto)}"></label></div></div>
    <button class="b p" style="justify-self:start">Salvar configurações</button><p class="msg" id="cm"></p></form>`;
  $('#addb').onclick = () => $('#addb').insertAdjacentHTML('beforebegin', '<div class="lin"><input name="b_nome" placeholder="Bairro"><input name="b_taxa" type="number" step="0.5" placeholder="R$"><button type="button" class="rm">×</button></div>');
  $('#bairros').onclick = (e) => { if (e.target.classList.contains('rm')) e.target.closest('.lin').remove(); };
  $('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, v = (n) => f.elements[n]?.value;
    const horarios = {};
    for (let i = 0; i < 7; i++) { horarios[i] = [0, 1].map((t) => [v(`h.${i}.${t}.0`), v(`h.${i}.${t}.1`)]).filter((t) => t[0] && t[1]); }
    const body = {
      loja: { nome: v('loja.nome'), telefone: v('loja.telefone').replace(/\D/g, ''), endereco: v('loja.endereco'), pix: v('loja.pix'), aviso: v('loja.aviso'), tempo_entrega: +v('loja.tempo_entrega'), tempo_retirada: +v('loja.tempo_retirada'), pedido_minimo: +v('loja.pedido_minimo'), demonstrativo: f.elements['loja.demonstrativo'].checked,
        pagamentos: $$('[name=pag]:checked', f).map((x) => x.value), modos: $$('[name=modo]:checked', f).map((x) => x.value) },
      horarios,
      mensagens: { confirmacao: v('msg.confirmacao'), saiu_entrega: v('msg.saiu_entrega'), pronto_retirada: v('msg.pronto_retirada'), cancelado: v('msg.cancelado'), enviar: Object.fromEntries(['confirmacao', 'saiu_entrega', 'pronto_retirada', 'cancelado'].map((k) => [k, f.elements['env.' + k].checked])) },
      clube: { ativo: f.elements['clube.ativo'].checked, meta: +v('clube.meta'), premio: v('clube.premio'), texto: v('clube.texto') },
    };
    try {
      await api('/admin/config', { method: 'PUT', body });
      await api('/admin/bairros', { method: 'PUT', body: $$('#bairros .lin').map((l) => ({ nome: l.querySelector('[name=b_nome]').value, taxa: l.querySelector('[name=b_taxa]').value })) });
      $('#cm').className = 'msg bom'; $('#cm').textContent = 'Configurações salvas ✅'; situacaoLoja();
    } catch (err) { $('#cm').className = 'msg ruim'; $('#cm').textContent = err.message; }
  };
} };

/* ---------- equipe ---------- */
VIEWS.equipe = { dono: 1, fn: async () => {
  const lista = await api('/admin/usuarios');
  $('#app').innerHTML = `<h2>Equipe <span class="acoes"><button class="b s p" id="novo">+ Pessoa</button></span></h2><div class="lista">${lista.map((u) => `<div class="row ${u.ativo ? '' : 'off'}"><div class="tx"><b>${esc(u.nome)} · ${u.papel === 'dono' ? 'dona' : 'equipe'}</b><small>${esc(u.email)}${u.ativo ? '' : ' · desativado'}</small></div><button class="ico" data-e="${u.id}">✏️</button></div>`).join('')}</div>
    <p style="font-size:.82rem;opacity:.7;margin-top:12px">"Dona" vê tudo. "Equipe" só opera os pedidos e marca produto esgotado.</p>`;
  const form = (u = { papel: 'equipe', ativo: 1 }) => {
    modal(`<h2>${u.id ? 'Editar' : 'Nova'} pessoa<button class="x">×</button></h2><form class="f" id="fu"><label>Nome<input name="nome" value="${esc(u.nome || '')}" required></label>${u.id ? '' : '<label>E-mail<input name="email" type="email" required></label>'}<label>${u.id ? 'Nova senha (deixe vazio pra manter)' : 'Senha'}<input name="senha" type="text" ${u.id ? '' : 'required'} minlength="6" autocomplete="off"></label><label>Papel<select name="papel"><option value="equipe" ${u.papel === 'equipe' ? 'selected' : ''}>Equipe</option><option value="dono" ${u.papel === 'dono' ? 'selected' : ''}>Dona</option></select></label>${u.id ? `<label class="chk"><input type="checkbox" name="ativo" ${u.ativo ? 'checked' : ''}>Ativo</label>` : ''}<button class="b p">Salvar</button></form>`);
    $('#fu').onsubmit = async (e) => { e.preventDefault(); const b = campo(e.target); if (u.id) { b.ativo = !!b.ativo; if (!b.senha) delete b.senha; } try { await api(u.id ? '/admin/usuarios/' + u.id : '/admin/usuarios', { method: u.id ? 'PATCH' : 'POST', body: b }); fecharModal(); rotear(); } catch (err) { toast(err.message, true); } };
  };
  $('#novo').onclick = () => form();
  $('#app').onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) form(lista.find((u) => u.id === b.dataset.e)); };
} };

/* ---------- integrações ---------- */
VIEWS.integracoes = { dono: 1, fn: async () => {
  const i = await api('/admin/integracoes');
  const base = location.origin;
  $('#app').innerHTML = `<h2>Integrações</h2><div class="kpis"><div class="kpi"><small>Evolution (WhatsApp)</small><b>${i.evolution ? '✅' : '⏳'}</b><span>${i.evolution ? 'enviando confirmações' : 'aguardando o servidor'}</span></div><div class="kpi"><small>Webhook (n8n)</small><b>${i.webhook ? '✅' : '⏳'}</b><span>${i.webhook ? esc(i.webhook_url) : 'não configurado'}</span></div><div class="kpi"><small>Token da API (IA)</small><b>${i.api_token ? '✅' : '⏳'}</b><span>${i.api_token ? 'configurado' : 'não configurado'}</span></div></div>
    <div class="graf"><h3>Como ligar</h3><div class="doc"><p>Os segredos ficam no Cloudflare (ou no .env do servidor), nunca no painel. Para configurar, a agência roda:</p>
      <p><code>npx wrangler@4 pages secret put EVOLUTION_URL</code> · <code>EVOLUTION_KEY</code> · <code>EVOLUTION_INSTANCE</code> · <code>WEBHOOK_URL</code> · <code>API_TOKEN</code> (sugestão: <code>${i.token_sugestao}</code>)</p>
      <p style="margin-top:8px">Sem Evolution nem webhook, o cliente recebe o botão "Confirmar no WhatsApp" com a mensagem pronta, e o pedido fica marcado como "zap manual".</p></div>
      <form class="periodo" id="tf" style="margin-top:10px"><input name="telefone" placeholder="Telefone pra teste de envio"><button class="b s m">Testar envio</button></form><p class="msg" id="tm"></p></div>
    <div class="graf"><h3>API para a atendente de IA e o n8n</h3><div class="doc"><p>Cabeçalho: <code>Authorization: Bearer &lt;API_TOKEN&gt;</code></p><table>
      <tr><td><code>GET ${base}/api/v1/loja</code></td><td>horário, aberto/fechado, prato do dia, clube</td></tr>
      <tr><td><code>GET ${base}/api/v1/cardapio</code></td><td>cardápio completo com esgotados</td></tr>
      <tr><td><code>GET ${base}/api/v1/pedidos?tel=5513…</code></td><td>últimos pedidos do cliente (sem tel: pedidos em aberto)</td></tr>
      <tr><td><code>GET ${base}/api/v1/pedidos/MN-0123</code></td><td>pedido com itens e linha do tempo</td></tr>
      <tr><td><code>POST ${base}/api/v1/pedidos/MN-0123/status</code></td><td><code>{"status":"confirmado","por":"IA"}</code></td></tr>
      <tr><td><code>GET ${base}/api/v1/clientes/5513…</code></td><td>ficha do cliente (pedidos, carimbos)</td></tr></table>
      <p style="margin-top:8px">Webhook: a cada pedido novo e mudança de status, um <code>POST</code> JSON com <code>{evento, pedido, mensagem}</code> na URL configurada.</p>
      <p style="margin-top:8px">Links por canal: <code>${base}/cardapio/?origem=ig</code> (bio), <code>?origem=ifood</code> (sacola), <code>?origem=gmn</code> (Google), <code>?origem=qr&amp;mesa=3</code> (mesa), <code>?origem=tiktok</code>.</p></div></div>`;
  $('#tf').onsubmit = async (e) => { e.preventDefault(); try { const r = await api('/admin/integracoes/teste', { method: 'POST', body: campo(e.target) }); $('#tm').textContent = r.whatsapp === 'enviado' ? 'Mensagem de teste enviada ✅' : r.whatsapp === 'indisponivel' ? 'Nada configurado ainda. A mensagem seria: ' + r.mensagem.slice(0, 80) + '…' : 'Falhou: ' + r.whatsapp; } catch (err) { $('#tm').textContent = err.message; } };
} };

/* ---------- QR codes ---------- */
VIEWS.qr = { dono: 1, fn: async () => {
  const base = location.origin + '/cardapio/';
  $('#app').innerHTML = `<h2>QR codes <span class="acoes"><button class="b s" onclick="print()">🖨️ Imprimir</button></span></h2><form class="periodo" id="qf"><label>Mesas: <input name="mesas" type="number" min="0" max="60" value="12" style="width:70px"></label><label class="chk" style="display:inline-flex;gap:6px"><input type="checkbox" name="extras" checked> balcão, sacola iFood e cartão</label><button class="b s m">Gerar</button></form><div class="qrgrid" id="qrs"></div>`;
  const gerar = () => {
    const n = +$('#qf').mesas.value, extras = $('#qf').extras.checked;
    const lista = [...Array.from({ length: n }, (_, i) => [`Mesa ${i + 1}`, `${base}?origem=qr&mesa=${i + 1}`]), ...(extras ? [['Balcão', `${base}?origem=qr`], ['Sacola iFood', `${base}?origem=ifood`], ['Cartão / panfleto', `${base}?origem=qr`], ['Instagram (bio)', `${base}?origem=ig`], ['Google', `${base}?origem=gmn`]] : [])];
    $('#qrs').innerHTML = lista.map(([n, u], i) => `<div class="q"><div id="q${i}"></div>${n}<br><small style="font-weight:400;opacity:.6;word-break:break-all">${u.replace(location.origin, '')}</small></div>`).join('');
    if (!window.QRCode) { toast('Biblioteca de QR ainda carregando, tente de novo', true); return; }
    lista.forEach((x, i) => new QRCode($('#q' + i), { text: x[1], width: 150, height: 150, colorDark: '#12332A', correctLevel: QRCode.CorrectLevel.M }));
  };
  $('#qf').onsubmit = (e) => { e.preventDefault(); gerar(); };
  gerar();
} };

VIEWS.backup = { dono: 1, fn: async () => {
  $('#app').innerHTML = `<h2>Backup</h2><div class="graf"><p style="font-size:.9rem">Baixa um arquivo JSON com tudo: cardápio, clientes, pedidos, cupons e configurações. É também o pacote usado na migração para o servidor próprio.</p><a class="b p" style="margin-top:12px" href="../api/admin/exportar">⬇ Exportar tudo</a></div>`;
} };

VIEWS.mais = { fn: async () => {
  $('#app').innerHTML = `<h2>Mais</h2><div class="lista">${MAIS.filter((m) => !m[3] || dono()).map(([r, i, n]) => `<a class="row" href="#/${r}" style="text-decoration:none;color:inherit"><span class="emo">${i}</span><div class="tx"><b>${n}</b></div></a>`).join('')}
    <a class="row" href="../cardapio/" target="_blank" style="text-decoration:none;color:inherit"><span class="emo">🔗</span><div class="tx"><b>Abrir o cardápio</b><small>como o cliente vê</small></div></a></div>`;
} };

// arranque
if (location.hash === '') location.hash = '#/pedidos';
api('/auth/eu').then(() => iniciar()).catch(() => telaLogin());
})();
