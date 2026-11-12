/* Painel do Mineirão: SPA vanilla com hash-router. Fala com ../api/admin/* (cookie de sessão).
   Pensado para o celular da dona no balcão: polling global com alerta sonoro, cartões grandes,
   ação principal no polegar, desfazer, impressão no próprio app. */
(() => {
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (v) => Number(v || 0).toLocaleString('pt-BR');
const tel = (t) => { const m = String(t || '').match(/^55(\d{2})(\d{4,5})(\d{4})$/); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : t || ''; };
const hora = (iso) => iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '';
const dataBr = (d) => d ? d.slice(0, 10).split('-').reverse().join('/') : '';
const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const somar = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const parseBRL = (v) => { if (v == null || v === '') return null; let s = String(v).replace(/[^\d,.-]/g, ''); if (!/\d/.test(s)) return null; if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, ''); const n = Number(s); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };
const moeda = (v) => (v == null || v === '' ? '' : Number(v).toFixed(2).replace('.', ','));
const ST = { novo: 'Novo', confirmado: 'Aceito', preparando: 'Em preparo', saiu_entrega: 'Saiu p/ entrega', pronto_retirada: 'Pronto p/ retirar', servido: 'Servido', entregue: 'Concluído', cancelado: 'Cancelado' };
const ORIG = { ifood: ['if', 'iFood'], ig: ['ig', 'Instagram'], instagram: ['ig', 'Instagram'], gmn: ['gmn', 'Google'], google: ['gmn', 'Google Ads'], qr: ['qr', 'QR'], 'qr-balcao': ['qr', 'QR balcão'], 'qr-cartao': ['qr', 'QR cartão'], mesa: ['qr', 'Mesa'], site: ['site', 'Site'], tiktok: ['tt', 'TikTok'], balcao: ['balcao', 'Balcão'], telefone: ['balcao', 'Telefone'], whatsapp: ['balcao', 'WhatsApp'], direto: ['', 'Direto'] };
const MODO = { entrega: ['🛵', 'Entrega'], retirada: ['🏃', 'Retirada'], mesa: ['🪑', 'Mesa'] };
const prontoDe = (modo) => (modo === 'entrega' ? 'saiu_entrega' : modo === 'mesa' ? 'servido' : 'pronto_retirada');
const prontoNome = (modo) => (modo === 'entrega' ? 'Saiu p/ entrega' : modo === 'mesa' ? 'Servido' : 'Pronto p/ retirar');
const ABERTOS = ['novo', 'confirmado', 'preparando', 'saiu_entrega', 'pronto_retirada', 'servido'];
const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const S = { eu: null, rota: 'pedidos', pedidos: [], tempos: { entrega: 50, retirada: 25 }, desvio: 0, carregado: false, vistos: new Set(), timer: null, falhas: 0, cat: null, sit: null, graficos: [], navTok: 0, hashQuadro: '', wake: null, aba: 'andamento' };

/* ---------- API ---------- */
async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch('../api' + path, { credentials: 'same-origin', headers: { 'content-type': opts.ct || 'application/json', ...(opts.headers || {}) }, method: opts.method || 'GET', body: opts.body && typeof opts.body !== 'string' && !(opts.body instanceof Blob) ? JSON.stringify(opts.body) : opts.body });
  } catch { throw new Error('Sem internet. Confere a conexão.'); }
  if (r.status === 401 && path !== '/auth/login') { S.eu = null; telaLogin(); throw new Error('Sessão expirada, entre de novo'); }
  const ct = r.headers.get('content-type') || '';
  const j = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) { const e = new Error(j.erro || 'Erro ' + r.status); e.campo = j.campo; e.status = r.status; throw e; }
  return j;
}
/** Roda uma ação com toast de erro e reversão opcional. */
async function acao(fn, reverter) { try { return await fn(); } catch (e) { toast(e.message, { ruim: true }); if (reverter) try { reverter(); } catch {} return undefined; } }

let toastT;
function toast(t, { ruim = false, botao = null, ms } = {}) {
  const e = $('#toast'); e.innerHTML = esc(t) + (botao ? `<button type="button">${esc(botao.rotulo)}</button>` : '');
  e.style.background = ruim ? 'var(--brasa)' : 'var(--ferro)'; e.classList.add('on'); clearTimeout(toastT);
  if (botao) e.querySelector('button').onclick = () => { e.classList.remove('on'); botao.fn(); };
  toastT = setTimeout(() => e.classList.remove('on'), ms || (ruim ? 5000 : botao ? 6000 : 2600));
}

/* ---------- modal (folha inferior) com histórico ---------- */
let modAberto = false, modSujo = false, focoAntes = null;
function modal(titulo, corpo, pe = '', { tag = '' } = {}) {
  const m = $('#mod');
  m.innerHTML = `<div class="topo-m"><div class="puxa"></div><h2 id="mod-t">${titulo}${tag}<button type="button" class="x" aria-label="Fechar">×</button></h2></div><div class="corpo-m">${corpo}</div>${pe ? `<div class="pe-m">${pe}</div>` : ''}`;
  m.scrollTop = 0; modSujo = false;
  if (!modAberto) { focoAntes = document.activeElement; history.pushState({ mod: 1 }, ''); document.body.classList.add('travado'); }
  modAberto = true;
  m.classList.add('on'); $('#ov').classList.add('on');
  $$('#app, .topo, .nav, .banners').forEach((el) => el.setAttribute('inert', ''));
  m.querySelector('.x').onclick = () => fecharModal();
  m.addEventListener('input', () => { modSujo = true; }, { once: true });
  setTimeout(() => (m.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), .x') || m).focus({ preventScroll: true }), 50);
}
function fecharModal(viaHistorico, forcar) {
  if (!modAberto) return;
  if (modSujo && !forcar && !confirm('Descartar as alterações?')) { if (viaHistorico) history.pushState({ mod: 1 }, ''); return; }
  modAberto = false; modSujo = false;
  $('#mod').classList.remove('on'); $('#ov').classList.remove('on');
  $$('[inert]').forEach((el) => el.removeAttribute('inert'));
  document.body.classList.remove('travado');
  if (!viaHistorico && history.state?.mod) history.back();
  focoAntes?.focus?.({ preventScroll: true });
}
window.addEventListener('popstate', () => { if (modAberto) fecharModal(true); });
$('#ov').onclick = () => fecharModal();
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modAberto) fecharModal(); });
let y0 = null;
document.addEventListener('touchstart', (e) => { const t = e.target.closest('.mod .topo-m'); y0 = t ? e.touches[0].clientY : null; }, { passive: true });
document.addEventListener('touchend', (e) => { if (y0 != null && e.changedTouches[0].clientY - y0 > 70) fecharModal(); y0 = null; }, { passive: true });
const dono = () => S.eu?.papel === 'dono';
const campo = (f) => Object.fromEntries(new FormData(f).entries());

/* ---------- alerta sonoro que não depende de sorte ---------- */
let audio = null, alerta = null;
function wavBip() {
  const sr = 22050, dur = 1.2, n = sr * dur, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) { const t = i / sr; const seg = Math.floor(t / .3); const f = seg % 2 ? 1046 : 784; const env = seg < 3 ? Math.min(1, (t % .3) * 40) * Math.min(1, (.3 - t % .3) * 10) : 0; v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * f * t) * env * 12000, true); }
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function prepararSom() {
  if (alerta) return;
  alerta = new Audio(wavBip()); alerta.loop = true; alerta.preload = 'auto';
  try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
}
async function destravarSom() {
  prepararSom();
  try { if (audio && audio.state !== 'running') await audio.resume(); } catch {}
  try { alerta.muted = true; await alerta.play(); alerta.pause(); alerta.currentTime = 0; alerta.muted = false; S.somOk = true; } catch { S.somOk = false; }
  banners();
}
document.addEventListener('pointerdown', () => { if (!S.somOk) destravarSom(); pararAlerta(); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (S.somOk) destravarSom(); pollPedidos(); aplicarWake(); } });
function tocarAlerta() {
  prepararSom();
  try { navigator.vibrate?.([300, 150, 300, 150, 300]); } catch {}
  if (ls.get('mn_som', true)) alerta.play().then(() => { S.somOk = true; }).catch(() => { S.somOk = false; banners(); });
  clearTimeout(tocarAlerta.t); tocarAlerta.t = setTimeout(pararAlerta, 60000);
}
function pararAlerta() { if (alerta && !alerta.paused) { alerta.pause(); alerta.currentTime = 0; } }
async function aplicarWake() {
  if (!ls.get('mn_wake', false) || !('wakeLock' in navigator) || document.hidden) return;
  try { S.wake = await navigator.wakeLock.request('screen'); } catch {}
}

/* ---------- banners ---------- */
function banners() {
  const b = $('#banners'); const novos = S.pedidos.filter((p) => p.status === 'novo').length;
  let h = '';
  if (S.eu && S.somOk === false) h += '<div class="som" id="bn-som">🔇 Toque aqui para ativar o som dos pedidos</div>';
  if (S.eu && S.falhas >= 2) h += '<div class="off">📵 Sem conexão · tentando de novo…</div>';
  if (S.eu && novos && S.rota !== 'pedidos' && S.rota !== 'cozinha') h += `<div class="novos" id="bn-novos">🔔 ${novos} pedido${novos > 1 ? 's' : ''} novo${novos > 1 ? 's' : ''} · toque para ver</div>`;
  b.innerHTML = h;
  const bs = $('#bn-som'); if (bs) bs.onclick = destravarSom;
  const bnv = $('#bn-novos'); if (bnv) bnv.onclick = () => { location.hash = '#/pedidos'; };
}

/* ---------- login / sessão ---------- */
async function iniciar() {
  try { S.eu = await api('/auth/eu'); } catch { return; }
  $('#quem').textContent = `${S.eu.nome} · ${S.eu.papel === 'dono' ? 'dona' : 'equipe'}`;
  $('#nav').hidden = false; $('#loja-st').hidden = false;
  $('#loja-st').onclick = pausarLoja;
  prepararSom(); aplicarWake();
  montarNav(); rotear();
  await pollPedidos(true);
  clearInterval(S.timer); S.timer = setInterval(() => pollPedidos(), 8000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
function telaLogin() {
  clearInterval(S.timer); S.timer = null;
  if (modAberto) fecharModal(false, true);
  $('#nav').hidden = true; $('#loja-st').hidden = true; $('#quem').textContent = ''; $('#banners').innerHTML = '';
  $('#app').innerHTML = `<div class="login"><div class="br" data-brasao></div><h2>Entrar no painel</h2><form class="f" id="login"><label>E-mail<input name="email" type="email" autocomplete="username" required inputmode="email"></label><label>Senha<input name="senha" type="password" autocomplete="current-password" required></label><p class="msg ruim" id="login-erro"></p><button class="b p w g">Entrar</button></form></div>`;
  $('.login .br').innerHTML = $('.topo .br').innerHTML.replace(/bOuro0/g, 'bOuroL');
  $('#login').onsubmit = async (e) => {
    e.preventDefault();
    const b = e.target.querySelector('button'); b.disabled = true;
    try { await api('/auth/login', { method: 'POST', body: campo(e.target) }); if (!location.hash || location.hash === '#/') location.hash = '#/pedidos'; iniciar(); }
    catch (err) { $('#login-erro').textContent = err.message; b.disabled = false; }
  };
}

/* ---------- situação da loja e pausa ---------- */
function pintarSituacao(s) {
  S.sit = s;
  const b = $('#loja-st'); b.classList.toggle('off', !s.aberto); b.classList.toggle('pausa', !!s.pausado);
  const ate = s.pausa_ate ? ' até ' + hora(s.pausa_ate) : '';
  b.querySelector('span').textContent = s.pausado ? 'Pausado' + ate : s.aberto ? 'Aberto' : 'Fechado';
}
function pausarLoja() {
  const s = S.sit || {};
  if (s.pausado) {
    modal('Retomar pedidos', '<p style="font-size:.95rem">A loja volta a receber pedidos na hora.</p>', '<button class="b v g" id="retomar">Retomar agora</button>');
    $('#retomar').onclick = () => acao(async () => { await api('/admin/pausa', { method: 'PUT', body: { pausado: false } }); fecharModal(); pollPedidos(); toast('Pedidos retomados'); });
    return;
  }
  modal('Pausar pedidos', `<p style="font-size:.95rem;opacity:.85">O cardápio continua no ar, mas ninguém consegue fechar pedido até retomar.</p>
    <h3>Por quanto tempo?</h3><div class="opcoes-rapidas">${[15, 30, 60].map((m) => `<button type="button" class="b" data-min="${m}">${m} min</button>`).join('')}<button type="button" class="b" data-min="0">Até eu voltar</button></div>
    <form class="f" id="pausa" style="margin-top:12px"><label>Motivo (aparece pro cliente)<input name="motivo" placeholder="Ex.: cozinha lotada, voltamos já"></label></form>`);
  $$('[data-min]').forEach((b) => b.onclick = () => acao(async () => { await api('/admin/pausa', { method: 'PUT', body: { pausado: true, minutos: +b.dataset.min, motivo: $('#pausa').motivo.value } }); fecharModal(false, true); pollPedidos(); toast('Pedidos pausados'); }));
}

/* ---------- navegação ---------- */
const ROTAS = [['pedidos', '🧾', 'Pedidos'], ['produtos', '🍲', 'Cardápio'], ['novo', '➕', 'Novo pedido'], ['relatorios', '📈', 'Relatórios', 1], ['mais', '☰', 'Mais']];
const MAIS = [['fechamento', '💰', 'Fechar o dia', 'totais do dia por pagamento e entregador', 1], ['cozinha', '👨‍🍳', 'Modo cozinha', 'só o que está em preparo, letra grande'], ['historico', '🗂️', 'Histórico de pedidos', 'buscar por data, nome ou telefone'], ['clientes', '👥', 'Clientes', 'ficha, carimbos e lista de transmissão', 1], ['cupons', '🎟️', 'Cupons', '', 1], ['config', '⚙️', 'Configurações', 'horários, taxas, mensagens, clube', 1], ['equipe', '🧑‍🍳', 'Equipe', '', 1], ['alertas', '🔔', 'Som e alertas', 'testar o som, manter a tela ligada'], ['qr', '▦', 'QR codes', 'mesas, balcão, sacola', 1], ['whatsapp', '📱', 'Conectar WhatsApp', 'ler o QR code com o celular do restaurante', 1], ['integracoes', '🔌', 'Integrações', 'WhatsApp automático e API', 1], ['auditoria', '📜', 'Quem fez o quê', '', 1], ['backup', '💾', 'Backup', 'exportar tudo', 1]];
function montarNav() {
  $('#nav').innerHTML = ROTAS.filter((r) => !r[3] || dono()).map(([r, i, n]) => `<a href="#/${r}" data-r="${r}"><b>${i}</b>${n}<span class="cnt" hidden></span></a>`).join('');
}
window.addEventListener('hashchange', rotear);
const VIEWS = {};
function rotear() {
  if (!S.eu) return;
  if (modAberto) fecharModal(true, true);
  const r = (location.hash.replace(/^#\/?/, '') || 'pedidos').split('/');
  S.rota = r[0];
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.r === S.rota || (a.dataset.r === 'mais' && MAIS.some((m) => m[0] === S.rota))));
  S.graficos.forEach((g) => g.destroy()); S.graficos = [];
  $('#app').onclick = null; $('#app').onchange = null; $('#app').onsubmit = null;
  const v = VIEWS[S.rota] || VIEWS.pedidos;
  if (v.dono && !dono()) { location.hash = '#/pedidos'; return; }
  const tok = ++S.navTok;
  $('#app').innerHTML = '<div class="cards"><div class="skel"></div><div class="skel"></div></div>';
  v.fn(r.slice(1), tok).catch((e) => { if (tok === S.navTok) $('#app').innerHTML = `<p class="vazio">${esc(e.message)}</p>`; });
  banners();
  window.scrollTo(0, 0);
}
const vivo = (tok) => tok === S.navTok;

/* ---------- polling global de pedidos ---------- */
async function pollPedidos(primeira) {
  if (!S.eu || (document.hidden && !primeira)) return;
  let r;
  try { r = await api('/admin/pedidos'); S.falhas = 0; } catch (e) { if (e.message.includes('Sessão')) return; S.falhas++; banners(); return; }
  S.desvio = Date.parse(r.agora) - Date.now();
  S.tempos = r.tempos;
  const novos = r.pedidos.filter((p) => p.status === 'novo' && !S.vistos.has(p.id));
  if (S.carregado && novos.length) { tocarAlerta(); toast(`🔔 ${novos.length} pedido${novos.length > 1 ? 's' : ''} novo${novos.length > 1 ? 's' : ''}: ${novos.map((p) => p.codigo).join(', ')}`, S.rota === 'pedidos' ? {} : { botao: { rotulo: 'Ver', fn: () => { location.hash = '#/pedidos'; } }, ms: 8000 }); }
  r.pedidos.forEach((p) => S.vistos.add(p.id));
  S.pedidos = r.pedidos; S.carregado = true;
  const n = r.pedidos.filter((p) => p.status === 'novo').length;
  document.title = (n ? `(${n}) ` : '') + 'Painel · Mineirão';
  const cnt = $('#nav a[data-r="pedidos"] .cnt'); if (cnt) { cnt.hidden = !n; cnt.textContent = n; }
  banners();
  acao(async () => pintarSituacao(await api('/admin/situacao')));
  if (S.rota === 'pedidos') desenharQuadro();
  if (S.rota === 'cozinha') desenharCozinha();
}

/* ---------- cartão do pedido ---------- */
function minutosDesde(iso) { return Math.max(0, Math.round((Date.now() + S.desvio - Date.parse(iso)) / 60000)); }
function seloTempo(p) {
  if (['entregue', 'cancelado'].includes(p.status)) return '';
  const min = minutosDesde(p.criado_em);
  const prazo = p.previsao_min || (p.modo === 'entrega' ? S.tempos.entrega : S.tempos.retirada);
  const cor = p.status === 'novo' ? (min >= 5 ? 'vermelho' : min >= 2 ? 'amarelo' : '') : min >= prazo ? 'vermelho' : min >= prazo * .7 ? 'amarelo' : '';
  const txt = min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
  return `<span class="tempo ${cor}" title="desde o pedido">⏱ ${txt}${p.previsao_min && p.status !== 'novo' ? ` / ${p.previsao_min}` : ''}</span>`;
}
function acaoDe(p) {
  if (p.status === 'novo' || p.status === 'confirmado') return ['preparando', 'Aceitar', 'p'];
  if (p.status === 'preparando') return [prontoDe(p.modo), prontoNome(p.modo), 'v'];
  if (['saiu_entrega', 'pronto_retirada', 'servido'].includes(p.status)) return ['entregue', 'Concluir', 'm'];
  return null;
}
function cardPedido(p, { hist = false, plano = false, cozinha = false } = {}) {
  const o = ORIG[p.origem] || ['', (p.origem || '').toUpperCase()];
  const ac = !hist && !plano && acaoDe(p);
  const mod = MODO[p.modo] || ['', p.modo];
  return `<div class="card ${p.status === 'novo' && !plano ? 'novo' : ''}" ${plano ? 'style="box-shadow:none;cursor:default"' : `data-id="${p.id}"`}>
    <div class="faixa ${p.modo}"><span>${mod[0]} ${p.modo === 'mesa' ? 'Mesa ' + esc(p.mesa) : mod[1]}${p.modo === 'entrega' && p.bairro ? ' · ' + esc(p.bairro) : ''}</span><span class="cod">${esc(p.codigo)}</span></div>
    <div class="corpo">
    <div class="cab">${seloTempo(p)}${o[1] ? `<span class="tag ${o[0]}">${esc(o[1])}</span>` : ''}<span class="tag ${p.status === 'cancelado' ? 'cancel' : p.status === 'entregue' ? 'ok' : 'st'}">${ST[p.status]}</span>${hist ? `<span class="sub" style="margin-left:auto">${dataBr(p.dia)} ${hora(p.criado_em)}</span>` : ''}</div>
    ${cozinha ? '' : `<div class="quem">${esc(p.nome)} <span class="sub">${tel(p.cliente_tel)}</span></div>`}
    ${p.modo === 'entrega' && !cozinha ? `<div class="sub">${esc(p.endereco || '')}${p.complemento ? ', ' + esc(p.complemento) : ''}${p.referencia ? ' · ' + esc(p.referencia) : ''}</div>` : ''}
    <ul>${p.itens.map((i) => `<li>${i.qtd}x ${esc(i.nome)}${i.variacao ? ' · ' + esc(i.variacao) : ''}${opcoesTxt(i)}</li>`).join('')}</ul>
    ${p.brinde ? `<div class="brinde">🎁 ${esc(p.brinde)}</div>` : ''}
    ${p.obs ? `<div class="obs">📝 ${esc(p.obs)}</div>` : ''}
    ${cozinha ? '' : `<div class="pe"><span class="tot">${brl(p.total)}</span><span class="sub">${esc(p.pagamento)}${p.troco_para ? ' · troco p/ ' + brl(p.troco_para) : ''}</span>${p.entregador ? `<span class="tag">🛵 ${esc(p.entregador)}</span>` : ''}<span class="wa ${p.whatsapp_status === 'erro' ? 'erro' : ''}" style="margin-left:auto">${{ enviado: '✅ zap', erro: '⚠️ zap falhou', indisponivel: '📵 zap manual', pendente: '⏳ zap', pulado: '' }[p.whatsapp_status] ?? ''}</span></div>`}
    ${ac ? `<div class="acao"><button type="button" class="b g ${ac[2]}" data-st="${ac[0]}">${ac[1]}</button></div>` : ''}
    </div></div>`;
}
function opcoesTxt(i) { try { const o = JSON.parse(i.opcoes || '[]'); return o.length ? `<small>${esc(o.map((x) => x.nome).join(', '))}</small>` : ''; } catch { return ''; } }

/* ---------- quadro de pedidos ---------- */
VIEWS.pedidos = { fn: async (_, tok) => {
  $('#app').innerHTML = `<h2>Pedidos <span class="acoes"><a class="b s" href="#/novo">➕ Novo</a><button class="b s" id="atualizar">↻</button></span></h2>
    <div class="abas" id="abas"></div><div class="busca" id="busca-ped" hidden><input id="q-ped" placeholder="Nome, telefone ou código" autocomplete="off"></div><div id="quadro" class="quadro"></div>`;
  $('#atualizar').onclick = () => pollPedidos();
  $('#abas').onclick = (e) => { const b = e.target.closest('button'); if (b) { S.aba = b.dataset.aba; S.hashQuadro = ''; desenharQuadro(); } };
  $('#quadro').onclick = acaoCard;
  $('#q-ped').oninput = () => { S.hashQuadro = ''; desenharQuadro(); };
  if (S.carregado) desenharQuadro(); else await pollPedidos(true);
} };
function desenharQuadro() {
  if (S.rota !== 'pedidos' || !$('#quadro')) return;
  const q = ($('#q-ped')?.value || '').toLowerCase().trim();
  const filtra = (p) => !q || `${p.nome} ${p.cliente_tel} ${p.codigo}`.toLowerCase().includes(q);
  const grupos = [['andamento', 'Em andamento', ABERTOS], ['fim', 'Concluídos', ['entregue']], ['cancel', 'Cancelados', ['cancelado']]];
  const g = grupos.find((x) => x[0] === S.aba) || grupos[0];
  const hash = S.pedidos.map((p) => p.id + p.status + p.previsao_min + p.entregador + p.whatsapp_status).join('|') + '#' + g[0] + q;
  $('#abas').innerHTML = grupos.map(([k, n, sts]) => `<button type="button" data-aba="${k}" class="${k === g[0] ? 'on' : ''}">${n}<span class="n">${S.pedidos.filter((p) => sts.includes(p.status)).length}</span></button>`).join('') + '<button type="button" id="b-busca" class="' + (q ? 'on' : '') + '">🔎</button>';
  $('#b-busca').onclick = (e) => { e.stopPropagation(); const b = $('#busca-ped'); b.hidden = !b.hidden; if (!b.hidden) $('#q-ped').focus(); };
  if (hash === S.hashQuadro) { $$('.tempo', $('#quadro')).forEach((el) => { const id = el.closest('.card')?.dataset.id; const p = S.pedidos.find((x) => x.id === id); if (p) el.outerHTML = seloTempo(p); }); return; }
  S.hashQuadro = hash;
  const lista = S.pedidos.filter((p) => g[2].includes(p.status) && filtra(p));
  if (g[0] !== 'andamento') { $('#quadro').className = 'quadro'; $('#quadro').innerHTML = `<div class="cards">${lista.length ? lista.map((p) => cardPedido(p, { hist: true })).join('') : `<p class="vazio">Nada em "${g[1]}" hoje.</p>`}</div>`; return; }
  const secoes = [['novos', 'Novos', ['novo', 'confirmado']], ['preparo', 'Em preparo', ['preparando']], ['prontos', 'Prontos · a caminho', ['saiu_entrega', 'pronto_retirada', 'servido']]];
  $('#quadro').className = 'quadro kanban';
  $('#quadro').innerHTML = secoes.map(([k, n, sts]) => { const ps = lista.filter((p) => sts.includes(p.status)).sort((a, b) => a.criado_em.localeCompare(b.criado_em)); return `<section class="secao ${k}"><h3>${n}<span class="n">${ps.length}</span></h3><div class="cards">${ps.length ? ps.map((p) => cardPedido(p)).join('') : '<p class="vazio" style="padding:14px">Nada aqui agora.</p>'}</div></section>`; }).join('');
}
let travaAcao = 0;
async function acaoCard(e) {
  const b = e.target.closest('[data-st]'); const c = e.target.closest('.card[data-id]'); if (!c) return;
  if (b) { e.stopPropagation(); if (Date.now() < travaAcao) return; travaAcao = Date.now() + 600; const p = S.pedidos.find((x) => x.id === c.dataset.id); await mudarStatus(p, b.dataset.st, b); return; }
  abrirPedido(c.dataset.id);
}
async function mudarStatus(p, novo, btn, extra = {}) {
  if (!p) return;
  if (novo === 'preparando' && !extra.previsao_min && !extra.semPrevisao) return folhaPrevisao(p);
  if (btn) btn.disabled = true;
  const r = await acao(() => api('/admin/pedidos/' + p.id, { method: 'PATCH', body: { status: novo, ...extra } }), () => { if (btn) btn.disabled = false; });
  if (!r) return;
  if (modAberto) fecharModal(false, true);
  toast(`${p.codigo} · ${ST[r.status] || ST[novo]}`, { botao: { rotulo: 'Desfazer', fn: () => acao(async () => { const d = await api('/admin/pedidos/' + p.id + '/desfazer', { method: 'POST', body: {} }); toast(`${p.codigo} voltou para ${ST[d.status]}`); pollPedidos(); }) } });
  if (novo === 'preparando' && S.sit?.imprimir_ao_aceitar) imprimirPedido(p.id, { auto: true });
  pollPedidos();
}
function folhaPrevisao(p) {
  const padrao = p.modo === 'entrega' ? S.tempos.entrega : S.tempos.retirada;
  modal(`Aceitar ${esc(p.codigo)}`, `<p style="font-size:.95rem;opacity:.85">Em quanto tempo fica pronto${p.modo === 'entrega' ? ' e chega' : ''}? O cliente recebe a confirmação com essa previsão.</p>
    <div class="opcoes-rapidas" style="margin-top:10px">${[padrao, padrao + 10, padrao + 20, padrao + 40].map((m, i) => `<button type="button" class="b ${i ? '' : 'p'}" data-prev="${m}">${m} min${i ? '' : ' (padrão)'}</button>`).join('')}</div>`);
  $$('[data-prev]').forEach((b) => b.onclick = () => { modSujo = false; mudarStatus(p, 'preparando', b, { previsao_min: +b.dataset.prev }); });
}
function folhaCancelar(p) {
  const motivos = ['Acabou um item', 'Fora da área de entrega', 'Cliente pediu pra cancelar', 'Não conseguimos contato', 'Pedido de teste / engano'];
  modal(`Cancelar ${esc(p.codigo)}`, `<p style="font-size:.95rem;opacity:.85">O cliente recebe o motivo no WhatsApp (quando o envio automático estiver ligado).</p>
    <div class="lista" style="margin-top:10px">${motivos.map((m) => `<button type="button" class="b" data-motivo="${esc(m)}" style="justify-content:flex-start">${esc(m)}</button>`).join('')}</div>
    <form class="f" id="fcancel" style="margin-top:10px"><label>Outro motivo<input name="motivo" placeholder="Escreva aqui"></label><button class="b perigo w">Cancelar com esse motivo</button></form>`);
  const cancelar = (motivo) => acao(async () => { modSujo = false; await api('/admin/pedidos/' + p.id + '/cancelar', { method: 'POST', body: { motivo } }); fecharModal(false, true); toast(`${p.codigo} cancelado`, { botao: { rotulo: 'Desfazer', fn: () => acao(async () => { await api('/admin/pedidos/' + p.id + '/desfazer', { method: 'POST', body: {} }); toast('Cancelamento desfeito'); pollPedidos(); }) } }); pollPedidos(); });
  $$('[data-motivo]').forEach((b) => b.onclick = () => cancelar(b.dataset.motivo));
  $('#fcancel').onsubmit = (e) => { e.preventDefault(); cancelar(e.target.motivo.value.trim() || 'sem motivo informado'); };
}
async function abrirPedido(id) {
  const p = await acao(() => api('/admin/pedidos/' + id)); if (!p) return;
  const ac = acaoDe(p), aberto = ABERTOS.includes(p.status);
  const entregadores = S.cfgEntregadores || [];
  modal(esc(p.codigo), `${cardPedido(p, { plano: true })}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0">
      <a class="b zap" target="_blank" rel="noopener" href="https://wa.me/${p.cliente_tel}?text=${encodeURIComponent('Olá, ' + p.nome.split(' ')[0] + '! Sobre o seu pedido ' + p.codigo + ': ')}" ${p.cliente_tel ? '' : 'hidden'}>WhatsApp</a>
      <button class="b" id="imprimir">🖨️ Imprimir</button><button class="b" id="compartilhar">📤 Enviar cupom</button>
      ${p.cliente_tel ? '<button class="b" id="reenviar">Reenviar aviso</button>' : ''}
      ${aberto && dono() ? '<button class="b" id="editar">✏️ Itens</button>' : ''}
    </div>
    <p class="msg" id="pm"></p>
    <form class="f" id="obsf">${aberto && entregadores.length && p.modo === 'entrega' ? `<label>Entregador<select name="entregador"><option value="">—</option>${entregadores.map((e) => `<option ${p.entregador === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select></label>` : ''}
      <label>Observação interna<textarea name="obs_interna" rows="2">${esc(p.obs_interna || '')}</textarea></label>${dono() && aberto ? `<label>Taxa de entrega (ajuste)<input name="taxa" inputmode="decimal" value="${moeda(p.taxa)}"></label>` : ''}<button class="b s">Salvar</button></form>
    ${p.cliente ? `<h3>Cliente</h3><div class="row"><div class="tx"><b>${esc(p.cliente.nome || p.nome)} · ${tel(p.cliente_tel)}</b><small>${p.cliente.pedidos} pedidos · ${brl(p.cliente.total_gasto)} · ${p.cliente.carimbos} carimbos</small>${p.cliente.obs_interna ? `<small style="color:var(--brasa)">📌 ${esc(p.cliente.obs_interna)}</small>` : ''}</div></div>` : ''}
    <h3>Linha do tempo</h3><ul class="tl">${p.eventos.map((e) => { let d = {}; try { d = JSON.parse(e.dados || '{}'); } catch {} return `<li><span>${hora(e.criado_em)}</span>${e.tipo === 'criado' ? 'Pedido feito ' + (d.por ? 'por ' + esc(d.por) : 'pelo cardápio') : e.tipo === 'whatsapp' ? `WhatsApp (${esc(d.tipo)}): ${esc(d.status)}` : e.tipo === 'cancelado' ? `Cancelado por ${esc(d.por)}${d.motivo ? ': ' + esc(d.motivo) : ''}` : e.tipo === 'editado' ? `Itens editados por ${esc(d.por)} (${brl(d.de)} → ${brl(d.para)})` : `${esc(ST[d.para] || d.para)} por ${esc(d.por)}${d.desfez ? ' (desfez)' : ''}${d.previsao_min ? ' · ' + d.previsao_min + ' min' : ''}`}</li>`; }).join('')}</ul>`,
    aberto ? `${ac ? `<button class="b g ${ac[2]}" data-st="${ac[0]}">${ac[1]}</button>` : ''}<button class="b perigo" id="cancelar">Cancelar pedido</button>` : '', { tag: ` <span class="tag ${p.status === 'cancelado' ? 'cancel' : 'st'}">${ST[p.status]}</span>` });
  $$('[data-st]', $('#mod')).forEach((b) => b.onclick = () => mudarStatus(p, b.dataset.st, b));
  $('#imprimir').onclick = () => imprimirPedido(p.id);
  $('#compartilhar').onclick = () => compartilharCupom(p.id);
  const rv = $('#reenviar'); if (rv) rv.onclick = () => acao(async () => { const r = await api('/admin/pedidos/' + p.id + '/reenviar', { method: 'POST', body: {} }); if (r.whatsapp === 'enviado') $('#pm').textContent = 'Aviso reenviado ✅'; else { $('#pm').textContent = 'Envio automático desligado: abrindo o WhatsApp com a mensagem.'; window.open(`https://wa.me/${p.cliente_tel}?text=${encodeURIComponent(r.mensagem)}`, '_blank', 'noopener'); } });
  const ed = $('#editar'); if (ed) ed.onclick = () => editarItens(p);
  const cb = $('#cancelar'); if (cb) cb.onclick = () => folhaCancelar(p);
  $('#obsf').onsubmit = (e) => { e.preventDefault(); acao(async () => { const b = campo(e.target); if (b.taxa !== undefined) { const t = parseBRL(b.taxa); if (t == null) throw new Error('Taxa inválida'); b.taxa = t; } await api('/admin/pedidos/' + p.id, { method: 'PATCH', body: b }); modSujo = false; toast('Salvo'); pollPedidos(); }); };
}
function editarItens(p) {
  modal(`Itens de ${esc(p.codigo)}`, `<div class="lista">${p.itens.map((i) => `<div class="row" data-item="${i.id}"><div class="tx"><b>${esc(i.nome)}${i.variacao ? ' · ' + esc(i.variacao) : ''}</b><small>${brl(i.preco_unit)} cada</small></div><div style="display:flex;align-items:center;gap:4px"><button type="button" class="ico" data-d="-1">−</button><b data-q>${i.qtd}</b><button type="button" class="ico" data-d="1">+</button></div></div>`).join('')}</div><p class="msg">Zerar a quantidade tira o item. Para remover tudo, cancele o pedido.</p>`,
    '<button class="b p g" id="salvar-itens">Salvar itens</button>');
  $('#mod').onclick = (e) => { const b = e.target.closest('[data-d]'); if (!b) return; const q = b.parentElement.querySelector('[data-q]'); q.textContent = Math.max(0, Math.min(50, +q.textContent + +b.dataset.d)); modSujo = true; };
  $('#salvar-itens').onclick = () => acao(async () => { const itens = $$('[data-item]').map((r) => ({ id: r.dataset.item, qtd: +r.querySelector('[data-q]').textContent })); const t = await api('/admin/pedidos/' + p.id + '/itens', { method: 'PUT', body: { itens } }); modSujo = false; fecharModal(false, true); toast(`Itens salvos · total ${brl(t.total)}`); pollPedidos(); });
}

/* ---------- impressão no próprio app e cupom por compartilhar ---------- */
async function imprimirPedido(id, { auto = false } = {}) {
  const r = await acao(() => api('/admin/pedidos/' + id + '/cupom?via=' + (ls.get('mn_via', 'cliente')) + '&colunas=' + (ls.get('mn_papel', '80') === '58' ? '32' : '48')));
  if (!r) return;
  const area = $('#print-area'); area.className = ls.get('mn_papel', '80') === '58' ? 'mm58' : ''; area.textContent = r.texto;
  const depois = () => { api('/admin/pedidos/' + id, { method: 'PATCH', body: { impresso: true } }).catch(() => {}); window.removeEventListener('afterprint', depois); };
  window.addEventListener('afterprint', depois);
  setTimeout(() => window.print(), auto ? 300 : 50);
}
async function compartilharCupom(id) {
  const r = await acao(() => api('/admin/pedidos/' + id + '/cupom?via=' + ls.get('mn_via', 'cliente') + '&colunas=' + (ls.get('mn_papel', '80') === '58' ? '32' : '48')));
  if (!r) return;
  if (navigator.share) { try { await navigator.share({ title: 'Pedido ' + r.pedido.codigo, text: r.texto }); return; } catch {} }
  try { await navigator.clipboard.writeText(r.texto); toast('Cupom copiado: cole no app da impressora'); } catch { modal('Cupom', `<pre style="white-space:pre-wrap;font-family:monospace;font-size:.8rem">${esc(r.texto)}</pre>`); }
}

/* ---------- histórico ---------- */
VIEWS.historico = { fn: async (_, tok) => {
  const hoje = hojeSP();
  $('#app').innerHTML = `<h2>Histórico de pedidos</h2><form class="periodo" id="hf"><input type="date" name="de" value="${somar(hoje, -6)}"><input type="date" name="ate" value="${hoje}"><select name="status"><option value="">Todos</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select><input name="q" placeholder="Nome, telefone ou código" style="flex:1"><button class="b s m">Buscar</button></form><div class="cards" id="cards"></div>`;
  const buscar = () => acao(async () => { const q = new URLSearchParams(campo($('#hf'))); const r = await api('/admin/pedidos?' + q); if (!vivo(tok)) return; $('#cards').innerHTML = r.pedidos.length ? r.pedidos.map((p) => cardPedido(p, { hist: true })).join('') : '<p class="vazio">Nenhum pedido nesse filtro.</p>'; });
  $('#hf').onsubmit = (e) => { e.preventDefault(); buscar(); };
  $('#cards').onclick = (e) => { const c = e.target.closest('.card[data-id]'); if (c) abrirPedido(c.dataset.id); };
  buscar();
} };

/* ---------- modo cozinha ---------- */
VIEWS.cozinha = { fn: async () => { $('#app').innerHTML = '<h2>Cozinha <span class="acoes"><a class="b s" href="#/pedidos">Voltar</a></span></h2><div id="coz" class="cozinha cards"></div>'; $('#coz').onclick = acaoCard; if (S.carregado) desenharCozinha(); else await pollPedidos(true); } };
function desenharCozinha() {
  if (S.rota !== 'cozinha' || !$('#coz')) return;
  const ps = S.pedidos.filter((p) => ['novo', 'confirmado', 'preparando'].includes(p.status)).sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  $('#coz').innerHTML = ps.length ? ps.map((p) => cardPedido(p, { cozinha: true })).join('') : '<p class="vazio">Nada no fogão. 🍃</p>';
}

/* ---------- novo pedido (balcão / telefone) ---------- */
VIEWS.novo = { fn: async (_, tok) => {
  const [cat, cfg] = await Promise.all([api('/admin/catalogo'), api('/cardapio')]);
  if (!vivo(tok)) return;
  const prods = cat.categorias.filter((c) => c.ativo).flatMap((c) => c.produtos.filter((p) => p.ativo && !p.esgotado));
  const linhas = [];
  $('#app').innerHTML = `<h2>Novo pedido <span class="sub" style="font-size:.8rem;opacity:.7">balcão, telefone ou WhatsApp</span></h2>
    <div class="busca"><input id="np-q" placeholder="Buscar produto" autocomplete="off"></div><div class="lista" id="np-lista" style="max-height:40vh;overflow:auto"></div>
    <h3>Pedido</h3><div id="np-linhas" class="lista"><p class="vazio">Toque num produto pra adicionar.</p></div>
    <form class="f" id="np" style="margin-top:12px"><div class="l2"><label>Nome<input name="nome" required placeholder="Cliente"></label><label>WhatsApp (opcional)<input name="telefone" type="tel" inputmode="tel" placeholder="(13) 9…"></label></div>
      <div class="l3"><label>Modo<select name="modo"><option value="retirada">Retirada</option><option value="entrega">Entrega</option><option value="mesa">Mesa</option></select></label><label>Origem<select name="origem"><option value="balcao">Balcão</option><option value="telefone">Telefone</option><option value="whatsapp">WhatsApp</option><option value="ifood">iFood</option></select></label><label>Pagamento<select name="pagamento">${cfg.loja.pagamentos.map((p) => `<option>${esc(p)}</option>`).join('')}</select></label></div>
      <div id="np-entrega" hidden><label>Bairro<select name="bairro_id"><option value="">—</option>${cfg.bairros.map((b) => `<option value="${b.id}">${esc(b.nome)} · ${brl(b.taxa)}</option>`).join('')}</select></label><label>Endereço<input name="endereco" placeholder="Rua, número"></label></div>
      <label id="np-mesa" hidden>Mesa<input name="mesa" inputmode="numeric"></label>
      <div class="l2"><label>Troco pra (se dinheiro)<input name="troco_para" inputmode="decimal"></label><label>Previsão (min)<input name="previsao_min" inputmode="numeric" value="${cfg.loja.tempo_retirada}"></label></div>
      <label>Observação<input name="obs"></label>
      <p class="msg ruim" id="np-erro"></p><button class="b p g" id="np-enviar" disabled>Lançar pedido · R$ 0,00</button></form>`;
  const form = $('#np');
  const lista = () => { const q = ($('#np-q').value || '').toLowerCase(); $('#np-lista').innerHTML = prods.filter((p) => !q || p.nome.toLowerCase().includes(q)).slice(0, q ? 40 : 12).map((p) => `<div class="row clk" data-p="${p.id}"><div class="tx"><b>${esc(p.nome)}</b><small>${p.variacoes.length ? p.variacoes.map((v) => v.nome + ' ' + brl(v.preco)).join(' · ') : brl(p.preco_promo > 0 ? p.preco_promo : p.preco)}</small></div><span class="ico">＋</span></div>`).join(''); };
  const total = () => linhas.reduce((s, l) => s + l.preco * l.qtd, 0);
  const desenhar = () => { $('#np-linhas').innerHTML = linhas.length ? linhas.map((l, i) => `<div class="row"><div class="tx"><b>${esc(l.nome)}</b><small>${brl(l.preco)} cada</small></div><button type="button" class="ico" data-i="${i}" data-d="-1">−</button><b>${l.qtd}</b><button type="button" class="ico" data-i="${i}" data-d="1">+</button></div>`).join('') : '<p class="vazio">Toque num produto pra adicionar.</p>'; $('#np-enviar').disabled = !linhas.length; $('#np-enviar').textContent = `Lançar pedido · ${brl(total())}`; };
  const escolher = (p) => {
    if (!p.variacoes.length && !p.grupos.length) { const l = linhas.find((x) => x.produto_id === p.id && !x.variacao_id && !x.opcoes.length); if (l) l.qtd++; else linhas.push({ produto_id: p.id, nome: p.nome, qtd: 1, preco: p.preco_promo > 0 ? p.preco_promo : p.preco, opcoes: [] }); return desenhar(); }
    modal(esc(p.nome), `<form class="f" id="np-op">${p.variacoes.length ? `<label>Tamanho<select name="variacao">${p.variacoes.map((v) => `<option value="${v.id}" data-p="${v.preco}">${esc(v.nome)} · ${brl(v.preco)}</option>`).join('')}</select></label>` : ''}
      ${p.grupos.map((g) => `<div><h3>${esc(g.nome)} ${g.minimo ? '(obrigatório)' : ''}</h3>${g.opcoes.filter((o) => !o.esgotado).map((o) => `<label class="chk"><input type="${g.maximo > 1 ? 'checkbox' : 'radio'}" name="g-${g.id}" value="${o.id}" data-p="${o.preco_extra}">${esc(o.nome)}${o.preco_extra ? ' +' + brl(o.preco_extra) : ''}</label>`).join('')}</div>`).join('')}</form>`, '<button class="b p g" id="np-add">Adicionar</button>');
    $('#np-add').onclick = () => { const f = $('#np-op'); for (const g of p.grupos) if (f.querySelectorAll(`[name="g-${g.id}"]:checked`).length < g.minimo) return toast('Escolha ' + g.nome, { ruim: true }); const v = f.variacao?.selectedOptions[0]; const ops = $$('input:checked', f); const preco = (v ? +v.dataset.p : (p.preco_promo > 0 ? p.preco_promo : p.preco)) + ops.reduce((s, o) => s + +o.dataset.p, 0); linhas.push({ produto_id: p.id, variacao_id: v?.value || null, opcoes: ops.map((o) => o.value), nome: p.nome + (v ? ' ' + v.textContent.split(' ·')[0] : '') + (ops.length ? ' (' + ops.map((o) => o.parentElement.textContent.trim().split(' +')[0]).join(', ') + ')' : ''), qtd: 1, preco }); modSujo = false; fecharModal(false, true); desenhar(); };
  };
  $('#np-q').oninput = lista;
  $('#np-lista').onclick = (e) => { const r = e.target.closest('[data-p]'); if (r) escolher(prods.find((p) => p.id === r.dataset.p)); };
  $('#np-linhas').onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; const l = linhas[+b.dataset.i]; l.qtd += +b.dataset.d; if (l.qtd <= 0) linhas.splice(+b.dataset.i, 1); desenhar(); };
  form.onchange = () => { $('#np-entrega').hidden = form.modo.value !== 'entrega'; $('#np-mesa').hidden = form.modo.value !== 'mesa'; };
  form.onsubmit = (e) => { e.preventDefault(); acao(async () => { const b = campo(form); b.itens = linhas.map((l) => ({ produto_id: l.produto_id, variacao_id: l.variacao_id, opcoes: l.opcoes, qtd: l.qtd })); const r = await api('/admin/pedidos', { method: 'POST', body: b }); toast(`Pedido ${r.codigo} lançado · ${brl(r.total)}`); location.hash = '#/pedidos'; pollPedidos(); }, () => {}); };
  lista(); desenhar();
} };

/* ---------- cardápio ---------- */
VIEWS.produtos = { fn: async (_, tok) => {
  const d = await api('/admin/catalogo'); if (!vivo(tok)) return; S.cat = d;
  const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  $('#app').innerHTML = `<h2>Cardápio ${dono() ? '<span class="acoes"><button class="b s" id="nova-cat">+ Categoria</button><button class="b s p" id="novo-prod">+ Produto</button></span>' : ''}</h2>
    <div class="busca"><input id="q-prod" placeholder="Buscar produto" autocomplete="off"><button type="button" class="b s" id="so-esg">Esgotados</button>${dono() ? '<button type="button" class="b s" id="ordenar">↕</button>' : ''}</div>
    ${dono() ? `<details class="catbox"><summary style="cursor:pointer;font:400 1.15rem var(--f-display)">Prato do dia</summary><form class="f" id="pdd" style="margin-top:10px"><div class="l2">${DIAS.map((n, i) => `<label>${n}<input name="${i}" value="${esc(d.prato_do_dia[i] || '')}" placeholder="Ex.: Frango com quiabo"></label>`).join('')}</div><button class="b s m" style="justify-self:start">Salvar prato do dia</button></form></details>` : ''}
    <div id="cats"></div>`;
  S.filtroEsg = false; S.ordenando = false;
  desenharCat();
  $('#q-prod').oninput = desenharCat;
  $('#so-esg').onclick = () => { S.filtroEsg = !S.filtroEsg; $('#so-esg').classList.toggle('p', S.filtroEsg); desenharCat(); };
  const ord = $('#ordenar'); if (ord) ord.onclick = () => { S.ordenando = !S.ordenando; ord.classList.toggle('p', S.ordenando); desenharCat(); };
  if (dono()) {
    $('#nova-cat').onclick = () => formCategoria();
    $('#novo-prod').onclick = () => formProduto();
    $('#pdd').onsubmit = (e) => { e.preventDefault(); acao(async () => { await api('/admin/config', { method: 'PUT', body: { prato_do_dia: campo(e.target) } }); toast('Prato do dia salvo'); }); };
  }
} };
function desenharCat() {
  const q = ($('#q-prod')?.value || '').toLowerCase().trim();
  const cats = S.cat.categorias.map((c) => ({ ...c, produtos: c.produtos.filter((p) => (!q || p.nome.toLowerCase().includes(q)) && (!S.filtroEsg || p.esgotado || p.grupos.some((g) => g.opcoes.some((o) => o.esgotado)))) })).filter((c) => c.produtos.length || (!q && !S.filtroEsg));
  $('#cats').innerHTML = cats.map((c, ci) => `<div class="catbox ${c.ativo ? '' : 'off'}"><div class="cab"><b>${esc(c.nome)}${c.ativo ? '' : ' <span class="tag">oculta</span>'}</b>
      ${dono() && S.ordenando ? `<button class="ico" data-mv="${ci}:-1" aria-label="Subir categoria">⬆️</button><button class="ico" data-mv="${ci}:1" aria-label="Descer categoria">⬇️</button>` : ''}${dono() ? `<button class="ico" data-ecat="${c.id}" aria-label="Editar categoria">✏️</button>` : ''}</div>
    <div class="lista">${c.produtos.map((p, pi) => { const nOpEsg = p.grupos.reduce((s, g) => s + g.opcoes.filter((o) => o.esgotado).length, 0); return `<div class="row ${p.ativo ? '' : 'off'} ${dono() || p.grupos.length ? 'clk' : ''}" data-p="${p.id}">${p.foto_url ? `<img src="${esc(p.foto_url)}" alt="">` : '<span class="emo">🍽️</span>'}
      <div class="tx"><b>${esc(p.nome)}${p.destaque ? ' ⭐' : ''}${p.ativo ? '' : ' <span class="tag">oculto</span>'}</b><small>${p.variacoes.length ? p.variacoes.map((v) => v.nome + ' ' + brl(v.preco)).join(' · ') : brl(p.preco_promo > 0 ? p.preco_promo : p.preco) + (p.preco_promo > 0 ? ' (de ' + brl(p.preco) + ')' : '')}${nOpEsg ? ` · <span style="color:var(--brasa)">${nOpEsg} opção(ões) esgotada(s)</span>` : ''}</small></div>
      ${S.ordenando && dono() ? `<button class="ico" data-mvp="${c.id}:${pi}:-1" aria-label="Subir">⬆️</button><button class="ico" data-mvp="${c.id}:${pi}:1" aria-label="Descer">⬇️</button>` : `<label class="sw brasa" title="Esgotou hoje" onclick="event.stopPropagation()"><input type="checkbox" data-esg="${p.id}" ${p.esgotado ? 'checked' : ''} aria-label="${esc(p.nome)} esgotado"><span>${p.esgotado ? 'Esgotado' : 'Tem'}</span></label>`}</div>`; }).join('') || '<p class="vazio" style="padding:10px">Sem produtos.</p>'}</div></div>`).join('') || '<p class="vazio">Nada encontrado.</p>';
  $('#cats').onchange = (e) => { const i = e.target.closest('[data-esg]'); if (!i) return; const span = i.nextElementSibling; span.textContent = i.checked ? 'Esgotado' : 'Tem'; acao(async () => { await api(`/admin/produtos/${i.dataset.esg}/esgotado`, { method: 'PATCH', body: { esgotado: i.checked } }); const p = S.cat.categorias.flatMap((c) => c.produtos).find((x) => x.id === i.dataset.esg); if (p) p.esgotado = i.checked ? 1 : 0; toast(i.checked ? 'Marcado como esgotado (volta amanhã)' : 'Voltou pro cardápio'); }, () => { i.checked = !i.checked; span.textContent = i.checked ? 'Esgotado' : 'Tem'; }); };
  $('#cats').onclick = (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.ecat) return formCategoria(b.dataset.ecat);
    if (b?.dataset.mv) { const [i, d] = b.dataset.mv.split(':').map(Number); const a = S.cat.categorias; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; desenharCat(); return acao(() => api('/admin/ordem', { method: 'PUT', body: { categorias: a.map((c) => c.id) } })); }
    if (b?.dataset.mvp) { const [cid, i, d] = b.dataset.mvp.split(':'); const c = S.cat.categorias.find((x) => x.id === cid); const a = c.produtos; const j = +i + +d; if (j < 0 || j >= a.length) return; [a[+i], a[j]] = [a[j], a[+i]]; desenharCat(); return acao(() => api('/admin/ordem', { method: 'PUT', body: { produtos: a.map((p) => p.id) } })); }
    if (b) return;
    const row = e.target.closest('[data-p]'); if (!row) return;
    const p = S.cat.categorias.flatMap((c) => c.produtos).find((x) => x.id === row.dataset.p);
    if (dono()) formProduto(p.id); else if (p.grupos.length) opcoesEsgotadas(p);
  };
}
function opcoesEsgotadas(p) {
  modal(esc(p.nome), `<p class="msg">Marque o que acabou hoje. Volta sozinho amanhã.</p>${p.grupos.map((g) => `<h3>${esc(g.nome)}</h3><div class="lista">${g.opcoes.map((o) => `<label class="row"><div class="tx"><b>${esc(o.nome)}</b></div><label class="sw brasa"><input type="checkbox" data-oesg="${o.id}" ${o.esgotado ? 'checked' : ''}><span>${o.esgotado ? 'Esgotado' : 'Tem'}</span></label></label>`).join('')}</div>`).join('')}`);
  $('#mod').onchange = (e) => { const i = e.target.closest('[data-oesg]'); if (!i) return; modSujo = false; i.nextElementSibling.textContent = i.checked ? 'Esgotado' : 'Tem'; acao(async () => { await api(`/admin/opcoes/${i.dataset.oesg}/esgotado`, { method: 'PATCH', body: { esgotado: i.checked } }); const o = p.grupos.flatMap((g) => g.opcoes).find((x) => x.id === i.dataset.oesg); if (o) o.esgotado = i.checked ? 1 : 0; desenharCat(); }, () => { i.checked = !i.checked; }); };
}
function formCategoria(id) {
  const c = id ? S.cat.categorias.find((x) => x.id === id) : { nome: '', descricao: '', ativo: 1 };
  modal(`${id ? 'Editar' : 'Nova'} categoria`, `<form class="f" id="fc"><label>Nome<input name="nome" value="${esc(c.nome)}" required></label><label>Descrição<input name="descricao" value="${esc(c.descricao || '')}"></label><label class="chk"><input type="checkbox" name="ativo" ${c.ativo ? 'checked' : ''}>Visível no cardápio</label></form>`,
    `<button class="b p" form="fc">Salvar</button>${id ? '<button type="button" class="b perigo" id="del">Apagar</button>' : ''}`);
  $('#fc').onsubmit = (e) => { e.preventDefault(); acao(async () => { const b = campo(e.target); b.ativo = !!b.ativo; await api(id ? '/admin/categorias/' + id : '/admin/categorias', { method: id ? 'PUT' : 'POST', body: b }); modSujo = false; fecharModal(false, true); toast('Categoria salva'); rotear(); }); };
  const del = $('#del'); if (del) del.onclick = () => { if (!confirm('Apagar a categoria?')) return; acao(async () => { await api('/admin/categorias/' + id, { method: 'DELETE' }); modSujo = false; fecharModal(false, true); rotear(); }); };
}
function formProduto(id, copia) {
  const base = id ? S.cat.categorias.flatMap((c) => c.produtos).find((x) => x.id === id) : null;
  const p = copia ? { ...copia, nome: copia.nome + ' (cópia)', variacoes: copia.variacoes.map((v) => ({ ...v, id: '' })), grupos: copia.grupos.map((g) => ({ ...g, id: '', opcoes: g.opcoes.map((o) => ({ ...o, id: '' })) })) } : base || { nome: '', descricao: '', preco: '', preco_promo: '', foto_url: '', tag: '', ativo: 1, destaque: 0, categoria_id: S.cat.categorias[0]?.id, variacoes: [], grupos: [] };
  const linVar = (v = {}) => `<div class="lin" data-vid="${esc(v.id || '')}"><input name="v_nome" placeholder="Ex.: P, M, G" value="${esc(v.nome || '')}"><input name="v_preco" inputmode="decimal" placeholder="R$" value="${moeda(v.preco)}"><button type="button" class="rm" aria-label="Tirar">×</button></div>`;
  const linOp = (o = {}) => `<div class="lin" data-oid="${esc(o.id || '')}"><input name="o_nome" placeholder="Opção" value="${esc(o.nome || '')}"><input name="o_preco" inputmode="decimal" placeholder="+R$" value="${o.preco_extra ? moeda(o.preco_extra) : ''}"><button type="button" class="rm" aria-label="Tirar">×</button></div>`;
  const grupo = (g = { opcoes: [] }) => `<div class="bloco grupo" data-gid="${esc(g.id || '')}"><div class="lin" style="grid-template-columns:minmax(0,1fr) 64px 64px 44px"><input name="g_nome" placeholder="Nome do grupo (ex.: Escolha a mistura)" value="${esc(g.nome || '')}"><input name="g_min" inputmode="numeric" placeholder="mín" value="${g.minimo ?? 0}" aria-label="Mínimo"><input name="g_max" inputmode="numeric" placeholder="máx" value="${g.maximo ?? 1}" aria-label="Máximo"><button type="button" class="rm rmg" aria-label="Tirar grupo">×</button></div><div class="ops">${g.opcoes.map(linOp).join('')}</div><button type="button" class="b s add addop">+ opção</button></div>`;
  modal(`${id && !copia ? 'Editar' : 'Novo'} produto`, `<form class="f" id="fp">
    <label>Nome<input name="nome" value="${esc(p.nome)}" required></label>
    <label>Descrição<textarea name="descricao" rows="2">${esc(p.descricao || '')}</textarea></label>
    <div class="l3"><label>Preço<input name="preco" inputmode="decimal" value="${moeda(p.preco)}" required placeholder="12,50"></label><label>Promoção<input name="preco_promo" inputmode="decimal" value="${p.preco_promo ? moeda(p.preco_promo) : ''}" placeholder="opcional"></label><label>Etiqueta<input name="tag" value="${esc(p.tag || '')}" placeholder="Mais pedida"></label></div>
    <label>Categoria<select name="categoria_id">${S.cat.categorias.map((c) => `<option value="${c.id}" ${c.id === p.categoria_id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
    <label>Foto <small style="font-weight:400">(reduzida no aparelho antes de subir)</small><input type="file" accept="image/*" id="foto"><input type="hidden" name="foto_url" value="${esc(p.foto_url || '')}"></label>
    <div id="prev" style="display:flex;gap:8px;align-items:center">${p.foto_url ? `<img src="${esc(p.foto_url)}" style="width:96px;height:96px;object-fit:cover;border-radius:12px"><button type="button" class="b s" id="rmfoto">Remover foto</button>` : ''}</div>
    <div class="l2"><label class="chk"><input type="checkbox" name="ativo" ${p.ativo ? 'checked' : ''}>Visível</label><label class="chk"><input type="checkbox" name="destaque" ${p.destaque ? 'checked' : ''}>Destaque ⭐</label></div>
    <h3>Tamanhos / variações <small style="font-weight:400;letter-spacing:0;text-transform:none">(se tiver, o preço vem daqui)</small></h3><div class="bloco" id="vars">${p.variacoes.map(linVar).join('')}<button type="button" class="b s add" id="addvar">+ tamanho</button></div>
    <h3>Grupos de opções <small style="font-weight:400;letter-spacing:0;text-transform:none">(sabor, ponto da carne, adicionais)</small></h3><div id="grupos">${p.grupos.map(grupo).join('')}</div><button type="button" class="b s" id="addgrupo">+ grupo de opções</button>
    <p class="msg ruim" id="fpe"></p></form>`,
    `<button class="b p" form="fp">Salvar produto</button>${id && !copia ? '<button type="button" class="b" id="dup">Duplicar</button><button type="button" class="b perigo" id="del">Apagar</button>' : ''}`);
  const f = $('#fp');
  $('#addvar').onclick = () => $('#addvar').insertAdjacentHTML('beforebegin', linVar());
  $('#addgrupo').onclick = () => $('#grupos').insertAdjacentHTML('beforeend', grupo());
  f.onclick = (e) => { if (e.target.classList.contains('rmg')) e.target.closest('.grupo').remove(); else if (e.target.classList.contains('rm')) e.target.closest('.lin').remove(); else if (e.target.classList.contains('addop')) e.target.previousElementSibling.insertAdjacentHTML('beforeend', linOp()); else if (e.target.id === 'rmfoto') { f.foto_url.value = ''; $('#prev').innerHTML = ''; } };
  $('#foto').onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    $('#fpe').textContent = 'Enviando foto…';
    try { const blob = await reduzir(file); const r = await api('/admin/fotos', { method: 'POST', ct: blob.type, body: blob }); f.foto_url.value = r.url; $('#prev').innerHTML = `<img src="${r.url}" style="width:96px;height:96px;object-fit:cover;border-radius:12px"><button type="button" class="b s" id="rmfoto">Remover foto</button>`; $('#fpe').textContent = ''; }
    catch (err) { $('#fpe').textContent = err.message; }
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const b = campo(f); b.ativo = !!b.ativo; b.destaque = !!b.destaque;
    b.preco = parseBRL(b.preco); b.preco_promo = b.preco_promo ? parseBRL(b.preco_promo) : '';
    if (b.preco == null) { $('#fpe').textContent = 'Preço inválido. Ex.: 12,50'; return; }
    b.variacoes = $$('#vars .lin').map((l) => ({ id: l.dataset.vid, nome: l.querySelector('[name=v_nome]').value, preco: parseBRL(l.querySelector('[name=v_preco]').value) }));
    b.grupos = $$('#grupos .grupo').map((g) => ({ id: g.dataset.gid, nome: g.querySelector('[name=g_nome]').value, minimo: g.querySelector('[name=g_min]').value, maximo: g.querySelector('[name=g_max]').value, opcoes: $$('.ops .lin', g).map((l) => ({ id: l.dataset.oid, nome: l.querySelector('[name=o_nome]').value, preco_extra: parseBRL(l.querySelector('[name=o_preco]').value) || 0 })) }));
    acao(async () => { await api(id && !copia ? '/admin/produtos/' + id : '/admin/produtos', { method: id && !copia ? 'PUT' : 'POST', body: b }); modSujo = false; fecharModal(false, true); toast('Produto salvo'); rotear(); });
  };
  const del = $('#del'); if (del) del.onclick = () => { if (!confirm('Apagar o produto? Os pedidos antigos continuam com o nome.')) return; acao(async () => { await api('/admin/produtos/' + id, { method: 'DELETE' }); modSujo = false; fecharModal(false, true); rotear(); }); };
  const dup = $('#dup'); if (dup) dup.onclick = () => { modSujo = false; formProduto(null, base); };
}
function reduzir(file) {
  return new Promise((res, rej) => {
    const img = new Image(); img.onload = () => {
      const max = 800, s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      c.toBlob((b) => { if (b && b.type === 'image/webp') return res(b); c.toBlob((j) => j ? res(j) : rej(new Error('Não deu pra converter a foto')), 'image/jpeg', .8); }, 'image/webp', .82);
    }; img.onerror = () => rej(new Error('Formato de foto não suportado (tente JPG ou PNG)')); img.src = URL.createObjectURL(file);
  });
}

/* ---------- cupons ---------- */
VIEWS.cupons = { dono: 1, fn: async (_, tok) => {
  const lista = await api('/admin/cupons'); if (!vivo(tok)) return;
  $('#app').innerHTML = `<h2>Cupons <span class="acoes"><button class="b s p" id="novo">+ Cupom</button></span></h2><div class="lista">${lista.map((c) => `<div class="row clk ${c.ativo ? '' : 'off'}" data-e="${c.id}"><div class="tx"><b>${esc(c.codigo)} · ${c.tipo === 'percentual' ? esc(c.valor) + '% off' : c.tipo === 'valor' ? brl(c.valor) + ' off' : '🎁 ' + esc(c.brinde_texto || 'brinde')}</b><small>${c.usos} uso(s)${c.limite_usos ? ' de ' + esc(c.limite_usos) : ''}${c.minimo ? ' · mínimo ' + brl(c.minimo) : ''}${c.so_primeiro_pedido ? ' · só 1º pedido' : ''}${c.validade ? ' · até ' + dataBr(c.validade) : ''}${c.origem_restrita ? ' · só ' + esc(c.origem_restrita) : ''}</small></div><span class="ico">✏️</span></div>`).join('') || '<p class="vazio">Nenhum cupom.</p>'}</div>`;
  const form = (c = { tipo: 'brinde', ativo: 1 }) => {
    modal(`${c.id ? 'Editar' : 'Novo'} cupom`, `<form class="f" id="fc"><div class="l2"><label>Código<input name="codigo" value="${esc(c.codigo || '')}" required style="text-transform:uppercase" autocapitalize="characters"></label><label>Tipo<select name="tipo">${['brinde', 'percentual', 'valor'].map((t) => `<option value="${t}" ${c.tipo === t ? 'selected' : ''}>${{ brinde: 'Brinde', percentual: '% de desconto', valor: 'R$ de desconto' }[t]}</option>`).join('')}</select></label></div>
      <div class="l2"><label>Valor (% ou R$)<input name="valor" inputmode="decimal" value="${c.valor ? moeda(c.valor) : ''}"></label><label>Pedido mínimo (R$)<input name="minimo" inputmode="decimal" value="${c.minimo ? moeda(c.minimo) : ''}"></label></div>
      <label>Texto do brinde<input name="brinde_texto" value="${esc(c.brinde_texto || '')}" placeholder="Ex.: Doce de leite de cortesia"></label>
      <div class="l3"><label>Validade<input name="validade" type="date" value="${c.validade || ''}"></label><label>Limite de usos<input name="limite_usos" inputmode="numeric" value="${c.limite_usos || ''}"></label><label>Só do canal<select name="origem_restrita"><option value="">qualquer</option>${['ig', 'ifood', 'gmn', 'qr', 'site', 'tiktok'].map((o) => `<option ${c.origem_restrita === o ? 'selected' : ''}>${o}</option>`).join('')}</select></label></div>
      <div class="l2"><label class="chk"><input type="checkbox" name="so_primeiro_pedido" ${c.so_primeiro_pedido ? 'checked' : ''}>Só no 1º pedido</label><label class="chk"><input type="checkbox" name="ativo" ${c.ativo ? 'checked' : ''}>Ativo</label></div></form>`,
      `<button class="b p" form="fc">Salvar</button>${c.id ? '<button type="button" class="b perigo" id="del">Apagar</button>' : ''}`);
    $('#fc').onsubmit = (e) => { e.preventDefault(); acao(async () => { const b = campo(e.target); b.so_primeiro_pedido = !!b.so_primeiro_pedido; b.ativo = !!b.ativo; b.valor = parseBRL(b.valor); b.minimo = parseBRL(b.minimo); await api(c.id ? '/admin/cupons/' + c.id : '/admin/cupons', { method: c.id ? 'PUT' : 'POST', body: b }); modSujo = false; fecharModal(false, true); rotear(); }); };
    const del = $('#del'); if (del) del.onclick = () => { if (confirm('Apagar o cupom?')) acao(async () => { await api('/admin/cupons/' + c.id, { method: 'DELETE' }); modSujo = false; fecharModal(false, true); rotear(); }); };
  };
  $('#novo').onclick = () => form();
  $('#app').onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) form(lista.find((c) => c.id === b.dataset.e)); };
} };

/* ---------- clientes ---------- */
VIEWS.clientes = { dono: 1, fn: async (_, tok) => {
  $('#app').innerHTML = `<h2>Clientes <span class="acoes"><button class="b s" id="csv">⬇ CSV (transmissão)</button></span></h2><form class="busca" id="cf"><input name="q" placeholder="Nome ou telefone"><button class="b s m">Buscar</button></form><div class="lista" id="lc"></div>`;
  $('#csv').onclick = () => baixar('/admin/clientes.csv', 'clientes-mineirao.csv');
  const buscar = () => acao(async () => { const l = await api('/admin/clientes?q=' + encodeURIComponent($('#cf').q.value)); if (!vivo(tok)) return; $('#lc').innerHTML = l.length ? l.map((c) => `<div class="row clk" data-t="${c.telefone}"><div class="tx"><b>${esc(c.nome || '(sem nome)')} · ${esc(c.telefone_bonito)}</b><small>${c.pedidos} pedido(s) · ${brl(c.total_gasto)} · ${c.carimbos} carimbo(s) · último ${dataBr(c.ultimo_pedido_em)}${c.origem_primeira ? ' · veio do ' + esc(ORIG[c.origem_primeira]?.[1] || c.origem_primeira) : ''}${c.opt_in_transmissao ? '' : ' · ✖ sem transmissão'}</small>${c.obs_interna ? `<small style="color:var(--brasa)">📌 ${esc(c.obs_interna)}</small>` : ''}</div></div>`).join('') : '<p class="vazio">Nenhum cliente ainda.</p>'; });
  $('#cf').onsubmit = (e) => { e.preventDefault(); buscar(); };
  $('#lc').onclick = async (e) => {
    const r = e.target.closest('[data-t]'); if (!r) return;
    const c = await acao(() => api('/admin/clientes/' + r.dataset.t)); if (!c) return;
    modal(esc(c.nome || c.telefone_bonito), `<div class="kpis"><div class="kpi"><small>Pedidos</small><b>${c.pedidos}</b></div><div class="kpi"><small>Gasto</small><b>${brl(c.total_gasto)}</b></div><div class="kpi"><small>Carimbos</small><b>${c.carimbos}</b></div><div class="kpi"><small>Resgates</small><b>${c.resgates}</b></div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0"><a class="b zap" target="_blank" rel="noopener" href="https://wa.me/${c.telefone}">WhatsApp</a></div>
      <form class="f" id="cfm"><label>Nome<input name="nome" value="${esc(c.nome || '')}"></label><label>Observação interna (aparece no pedido)<textarea name="obs_interna" rows="2" placeholder="Ex.: portão azul, sempre sem cebola">${esc(c.obs_interna || '')}</textarea></label><div class="l2"><label>Carimbos (ajuste)<input name="carimbos" inputmode="numeric" value="${c.carimbos}"></label><label class="chk"><input type="checkbox" name="opt_in_transmissao" ${c.opt_in_transmissao ? 'checked' : ''}>Recebe lista de transmissão</label></div><button class="b p" style="justify-self:start">Salvar</button></form>
      <h3>Pedidos</h3><div class="cards">${c.pedidos.map((p) => cardPedido(p, { hist: true })).join('')}</div>`);
    $('#cfm').onsubmit = (e) => { e.preventDefault(); acao(async () => { const b = campo(e.target); b.opt_in_transmissao = !!b.opt_in_transmissao; await api('/admin/clientes/' + c.telefone, { method: 'PATCH', body: b }); modSujo = false; toast('Cliente salvo'); buscar(); }); };
    $$('.card[data-id]', $('#mod')).forEach((el) => el.onclick = () => abrirPedido(el.dataset.id));
  };
  buscar();
} };
async function baixar(path, nome) {
  await acao(async () => {
    const r = await fetch('../api' + path, { credentials: 'same-origin' }); if (!r.ok) throw new Error('Não deu pra baixar');
    const blob = await r.blob(); const file = new File([blob], nome, { type: blob.type });
    if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: nome }); return; } catch {} }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
}

/* ---------- relatórios ---------- */
async function carregarChart() { if (window.Chart) return; await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); }).catch(() => {}); }
VIEWS.relatorios = { dono: 1, fn: async (_, tok) => {
  const hoje = hojeSP();
  const pre = [['Hoje', hoje, hoje], ['7 dias', somar(hoje, -6), hoje], ['30 dias', somar(hoje, -29), hoje], ['Este mês', hoje.slice(0, 8) + '01', hoje], ['Mês passado', somar(hoje.slice(0, 8) + '01', -1).slice(0, 8) + '01', somar(hoje.slice(0, 8) + '01', -1)]];
  $('#app').innerHTML = `<h2>Relatórios <span class="acoes"><button class="b s" id="csv">⬇ CSV</button></span></h2><form class="periodo" id="pf">${pre.map((p) => `<button type="button" class="b s" data-de="${p[1]}" data-ate="${p[2]}">${p[0]}</button>`).join('')}<input type="date" name="de" value="${somar(hoje, -29)}"><input type="date" name="ate" value="${hoje}"><button class="b s m">Ver</button></form><div id="rel"></div>`;
  const ver = () => acao(async () => {
    const de = $('#pf').de.value, ate = $('#pf').ate.value;
    $('#csv').onclick = () => baixar(`/admin/relatorios.csv?de=${de}&ate=${ate}`, `pedidos-${de}-a-${ate}.csv`);
    const [r] = await Promise.all([api(`/admin/relatorios?de=${de}&ate=${ate}`), carregarChart()]);
    if (!vivo(tok)) return;
    const d = (a, b, fmt = num) => { if (!b) return ''; const v = Math.round((a - b) / b * 100); return `<span class="${v >= 0 ? 'up' : 'dn'}">${v >= 0 ? '▲' : '▼'} ${Math.abs(v)}% <small style="opacity:.7">vs ${fmt(b)}</small></span>`; };
    const tab = (lista) => lista.length ? `<table><tr><th></th><th class="n">Pedidos</th><th class="n">Faturamento</th></tr>${lista.map((x) => `<tr><td>${esc(x.nome)}</td><td class="n">${x.pedidos}</td><td class="n">${brl(x.faturamento)}</td></tr>`).join('')}</table>` : '<p class="vazio" style="padding:8px">Sem dados.</p>';
    $('#rel').innerHTML = `<div class="kpis"><div class="kpi"><small>Pedidos</small><b>${r.totais.pedidos}</b>${d(r.totais.pedidos, r.anterior.pedidos)}</div><div class="kpi"><small>Faturamento</small><b>${brl(r.totais.faturamento)}</b>${d(r.totais.faturamento, r.anterior.faturamento, brl)}</div><div class="kpi"><small>Ticket médio</small><b>${brl(r.totais.ticket)}</b>${d(r.totais.ticket, r.anterior.ticket, brl)}</div><div class="kpi"><small>Cancelados</small><b>${r.totais.cancelados}</b><span>${r.totais.pedidos + r.totais.cancelados ? Math.round(r.totais.cancelados / (r.totais.pedidos + r.totais.cancelados) * 100) : 0}% dos pedidos</span></div></div>
      <div class="kpis" style="margin-top:10px"><div class="kpi"><small>Clientes</small><b>${r.clientes.total}</b><span>${r.clientes.novos} novos · ${r.clientes.recorrentes} voltaram</span></div><div class="kpi"><small>Taxas de entrega</small><b>${brl(r.totais.taxas)}</b></div><div class="kpi"><small>Descontos</small><b>${brl(r.totais.descontos)}</b></div><div class="kpi"><small>Período anterior</small><b>${r.anterior.pedidos}</b><span>${brl(r.anterior.faturamento)}</span></div></div>
      <div class="graf"><h3>Pedidos por dia</h3><canvas id="g-dia" height="110"></canvas></div>
      <div class="g2"><div class="graf"><h3>Horário de pico</h3><canvas id="g-hora" height="160"></canvas></div><div class="graf"><h3>De onde vêm os pedidos</h3><canvas id="g-orig" height="160"></canvas></div></div>
      <div class="g2"><div class="graf"><h3>Mais vendidos</h3><canvas id="g-prod" height="${Math.max(160, r.produtos.length * 22)}"></canvas></div><div class="graf"><h3>Por canal</h3>${tab(r.por_origem)}<h3>Entrega × retirada × mesa</h3>${tab(r.por_modo)}</div></div>
      <div class="g2"><div class="graf"><h3>Pagamento</h3>${tab(r.por_pagamento)}<h3>Bairros</h3>${tab(r.por_bairro)}${r.por_entregador.length ? '<h3>Entregadores</h3>' + tab(r.por_entregador) : ''}</div><div class="graf"><h3>Cupons</h3>${tab(r.cupons)}<h3>Cancelamentos</h3>${r.cancelamentos.length ? `<table>${r.cancelamentos.map((c) => `<tr><td>${esc(c.codigo)}<br><small>${dataBr(c.dia)}</small></td><td>${esc(c.motivo || '')}</td><td class="n">${brl(c.total)}</td></tr>`).join('')}</table>` : '<p class="vazio" style="padding:8px">Nenhum.</p>'}</div></div>`;
    if (!window.Chart) { $$('canvas').forEach((c) => c.replaceWith(Object.assign(document.createElement('p'), { className: 'vazio', textContent: 'Gráfico indisponível sem internet.' }))); return; }
    Chart.defaults.font.family = 'Work Sans, system-ui, sans-serif'; Chart.defaults.color = '#3E2718';
    const mk = (id, cfg) => S.graficos.push(new Chart($('#' + id), cfg));
    mk('g-dia', { type: 'bar', data: { labels: r.por_dia.map((x) => dataBr(x.dia).slice(0, 5)), datasets: [{ label: 'Pedidos', data: r.por_dia.map((x) => x.pedidos), backgroundColor: '#C62B3A', borderRadius: 6 }, { label: 'Faturamento (R$)', data: r.por_dia.map((x) => x.faturamento), type: 'line', borderColor: '#D4A43A', backgroundColor: '#D4A43A', yAxisID: 'y2', tension: .3 }] }, options: { responsive: true, scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, y2: { position: 'right', beginAtZero: true, grid: { display: false } } } } });
    mk('g-hora', { type: 'bar', data: { labels: r.por_hora.map((x) => x.hora + 'h'), datasets: [{ label: 'Pedidos', data: r.por_hora.map((x) => x.pedidos), backgroundColor: '#12332A', borderRadius: 6 }] }, options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    mk('g-orig', { type: 'doughnut', data: { labels: r.por_origem.map((x) => x.nome), datasets: [{ data: r.por_origem.map((x) => x.pedidos), backgroundColor: ['#C62B3A', '#D4A43A', '#12332A', '#23713A', '#8A5A35', '#F5C542', '#3E2718'] }] }, options: { plugins: { legend: { position: 'right' } } } });
    mk('g-prod', { type: 'bar', data: { labels: r.produtos.map((x) => x.nome), datasets: [{ label: 'Unidades', data: r.produtos.map((x) => x.qtd), backgroundColor: '#D4A43A', borderRadius: 6 }] }, options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { precision: 0 } } } } });
  });
  $('#pf').onsubmit = (e) => { e.preventDefault(); ver(); };
  $('#pf').onclick = (e) => { const b = e.target.closest('[data-de]'); if (b) { $('#pf').de.value = b.dataset.de; $('#pf').ate.value = b.dataset.ate; ver(); } };
  ver();
} };

/* ---------- fechamento do dia ---------- */
VIEWS.fechamento = { dono: 1, fn: async (_, tok) => {
  const hoje = hojeSP();
  $('#app').innerHTML = `<h2>Fechar o dia <span class="acoes"><input type="date" id="fdia" value="${hoje}" class="b s" style="font-size:16px"><button class="b s" id="fimp">🖨️</button><button class="b s" id="fshare">📤</button></span></h2><div id="fech"></div>`;
  const ver = () => acao(async () => {
    const f = await api('/admin/fechamento?dia=' + $('#fdia').value); if (!vivo(tok)) return;
    const tab = (lista, cols) => lista.length ? `<table><tr>${cols.map((c) => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr>${lista.map((x) => `<tr>${cols.map((c) => `<td class="${c[2] || ''}">${c[1](x)}</td>`).join('')}</tr>`).join('')}</table>` : '<p class="vazio" style="padding:8px">Nada.</p>';
    $('#fech').innerHTML = `<div class="kpis"><div class="kpi"><small>Pedidos</small><b>${f.pedidos}</b><span>${f.abertos ? f.abertos + ' ainda em aberto' : 'todos concluídos'}</span></div><div class="kpi"><small>Faturamento</small><b>${brl(f.faturamento)}</b><span>ticket ${brl(f.ticket)}</span></div><div class="kpi"><small>Dinheiro</small><b>${brl(f.dinheiro.total)}</b><span>${f.dinheiro.pedidos} pedidos · troco dado ${brl(f.dinheiro.troco)}</span></div><div class="kpi"><small>Cancelados</small><b>${f.cancelados}</b></div></div>
      <div class="g2"><div class="graf"><h3>Por pagamento</h3>${tab(f.por_pagamento, [['', (x) => esc(x.nome)], ['Pedidos', (x) => x.pedidos, 'n'], ['Total', (x) => brl(x.faturamento), 'n']])}<h3>Por modo</h3>${tab(f.por_modo, [['', (x) => esc(x.nome)], ['Pedidos', (x) => x.pedidos, 'n'], ['Total', (x) => brl(x.faturamento), 'n']])}</div>
      <div class="graf"><h3>Entregadores</h3>${tab(f.entregadores, [['', (x) => esc(x.nome)], ['Entregas', (x) => x.entregas, 'n'], ['Taxas', (x) => brl(x.taxas), 'n'], ['Dinheiro', (x) => brl(x.dinheiro), 'n']])}<h3>Canais</h3>${tab(f.por_origem, [['', (x) => esc(x.nome)], ['Pedidos', (x) => x.pedidos, 'n'], ['Total', (x) => brl(x.faturamento), 'n']])}</div></div>
      <div class="graf"><h3>Outros</h3><table><tr><td>Taxas de entrega</td><td class="n">${brl(f.taxas)}</td></tr><tr><td>Descontos (cupons)</td><td class="n">${brl(f.descontos)}</td></tr><tr><td>Clube: resgates</td><td class="n">${f.clube.resgates}</td></tr><tr><td>Brindes</td><td class="n">${f.clube.brindes}</td></tr></table>
      ${f.cancelamentos.length ? '<h3>Cancelados</h3>' + tab(f.cancelamentos, [['', (x) => esc(x.codigo)], ['Motivo', (x) => esc(x.motivo || '')], ['Total', (x) => brl(x.total), 'n']]) : ''}</div>`;
    const txt = () => [`FECHAMENTO ${dataBr(f.dia)}`, `Pedidos: ${f.pedidos} (${f.cancelados} cancelados)`, `Faturamento: ${brl(f.faturamento)} · ticket ${brl(f.ticket)}`, '', 'POR PAGAMENTO', ...f.por_pagamento.map((x) => `${x.nome}: ${x.pedidos} · ${brl(x.faturamento)}`), `Dinheiro em caixa: ${brl(f.dinheiro.total)} (troco dado ${brl(f.dinheiro.troco)})`, '', 'ENTREGADORES', ...f.entregadores.map((x) => `${x.nome}: ${x.entregas} entregas · taxas ${brl(x.taxas)} · dinheiro ${brl(x.dinheiro)}`), '', `Taxas: ${brl(f.taxas)} · Descontos: ${brl(f.descontos)} · Resgates do clube: ${f.clube.resgates}`].join('\n');
    $('#fimp').onclick = () => { const a = $('#print-area'); a.className = ''; a.textContent = txt(); setTimeout(() => window.print(), 50); };
    $('#fshare').onclick = async () => { if (navigator.share) { try { await navigator.share({ title: 'Fechamento', text: txt() }); return; } catch {} } navigator.clipboard?.writeText(txt()).then(() => toast('Fechamento copiado')); };
  });
  $('#fdia').onchange = ver; ver();
} };

/* ---------- configurações (por seção) ---------- */
VIEWS.config = { dono: 1, fn: async (_, tok) => {
  const [c, bairros] = await Promise.all([api('/admin/config'), api('/admin/bairros')]); if (!vivo(tok)) return;
  S.cfgEntregadores = c.loja.entregadores || [];
  const DIAS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  const PAG = ['Pix', 'Cartão', 'Dinheiro', 'Vale-refeição'];
  const sec = (id, titulo, corpo, dica = '') => `<details class="catbox" id="sec-${id}" ${id === 'loja' ? 'open' : ''}><summary style="cursor:pointer;font:400 1.15rem var(--f-display);min-height:44px;display:flex;align-items:center">${titulo}${dica ? `<small style="font:600 .72rem var(--f-texto);opacity:.7;margin-left:8px">${dica}</small>` : ''}</summary><form class="f" data-sec="${id}" style="margin-top:10px">${corpo}<button class="b m" style="justify-self:start">Salvar ${titulo.toLowerCase()}</button><p class="msg"></p></form></details>`;
  const turno = (t = ['', '']) => `<div class="turno"><input type="time" name="abre" value="${t[0]}"><span>–</span><input type="time" name="fecha" value="${t[1]}"><button type="button" class="rm" aria-label="Tirar turno">×</button></div>`;
  $('#app').innerHTML = `<h2>Configurações</h2>
    ${sec('loja', 'Loja', `<div class="l2"><label>Nome<input name="nome" value="${esc(c.loja.nome)}"></label><label>WhatsApp (só números)<input name="telefone" inputmode="numeric" value="${esc(c.loja.telefone)}"></label></div>
      <label>Endereço<input name="endereco" value="${esc(c.loja.endereco)}"></label><label>Chave Pix (o cliente vê ao escolher Pix)<input name="pix" value="${esc(c.loja.pix || '')}"></label>
      <label>Aviso no topo do cardápio<input name="aviso" value="${esc(c.loja.aviso || '')}" placeholder="Ex.: Hoje sem entrega na Tortuga"></label>
      <div class="l3"><label>Tempo entrega (min)<input name="tempo_entrega" inputmode="numeric" value="${c.loja.tempo_entrega}"></label><label>Tempo retirada (min)<input name="tempo_retirada" inputmode="numeric" value="${c.loja.tempo_retirada}"></label><label>Pedido mínimo (R$)<input name="pedido_minimo" inputmode="decimal" value="${moeda(c.loja.pedido_minimo)}"></label></div>
      <label>Entregadores (um por linha)<textarea name="entregadores" rows="2" placeholder="João\nMaria">${esc((c.loja.entregadores || []).join('\n'))}</textarea></label>
      <label class="chk"><input type="checkbox" name="imprimir_ao_aceitar" ${c.loja.imprimir_ao_aceitar ? 'checked' : ''}>Imprimir automaticamente ao aceitar</label>
      <label class="chk"><input type="checkbox" name="demonstrativo" ${c.loja.demonstrativo ? 'checked' : ''}>Mostrar faixa "cardápio demonstrativo" (tirar quando os preços estiverem validados)</label>`)}
    ${sec('horarios', 'Horários', `<div class="hor">${DIAS.map((n, i) => { const ts = c.horarios[i] || []; return `<div class="dia" data-dia="${i}"><b>${n}</b><div><div class="turnos">${ts.map(turno).join('')}</div>${ts.length ? '' : '<small style="opacity:.7">Fechado</small>'}<button type="button" class="b s addt" style="margin-top:6px">+ turno</button></div></div>`; }).join('')}</div><small style="opacity:.75">Sem turno = fechado. Turno que passa da meia-noite (ex.: 18:00–01:00) funciona.</small>`, 'quando a loja recebe pedidos')}
    ${sec('pag', 'Pagamento e modos', `<div>${PAG.map((p) => `<label class="chk" style="display:inline-flex;margin-right:14px"><input type="checkbox" name="pag" value="${p}" ${c.loja.pagamentos.includes(p) ? 'checked' : ''}>${p}</label>`).join('')}</div>
      <div>${[['entrega', 'Entrega'], ['retirada', 'Retirada'], ['mesa', 'Mesa (QR)']].map(([k, n]) => `<label class="chk" style="display:inline-flex;margin-right:14px"><input type="checkbox" name="modo" value="${k}" ${c.loja.modos.includes(k) ? 'checked' : ''}>${n}</label>`).join('')}</div>`)}
    ${sec('bairros', 'Bairros e taxa de entrega', `<div class="bloco" id="bairros">${bairros.map((b) => `<div class="lin" data-bid="${b.id}" style="grid-template-columns:minmax(0,1fr) 80px 56px 44px"><input name="b_nome" value="${esc(b.nome)}"><input name="b_taxa" inputmode="decimal" value="${moeda(b.taxa)}"><label class="sw"><input type="checkbox" name="b_ativo" ${b.ativo ? 'checked' : ''} aria-label="ativo"></label><button type="button" class="rm" aria-label="Tirar">×</button></div>`).join('')}<button type="button" class="b s add" id="addb">+ bairro</button></div>`, 'desligue um bairro sem apagar')}
    ${sec('msgs', 'Mensagens no WhatsApp', `<small style="opacity:.75">Pode usar: {nome} {codigo} {itens} {total} {modo} {pagamento} {tempo} {loja} {motivo} {link}</small>
      ${[['recebido', 'Pedido recebido (no ato, sem dados do pedido)'], ['confirmacao', 'Confirmação ao aceitar'], ['saiu_entrega', 'Saiu para entrega'], ['pronto_retirada', 'Pronto para retirar'], ['servido', 'Servido na mesa'], ['cancelado', 'Cancelado']].map(([k, n]) => `<div><div style="display:flex;justify-content:space-between;align-items:center;font-size:.82rem;font-weight:600">${n}<label class="sw"><input type="checkbox" name="env.${k}" ${c.mensagens.enviar[k] !== false ? 'checked' : ''}>enviar</label></div><textarea name="msg.${k}" rows="3" aria-label="${n}">${esc(c.mensagens[k])}</textarea></div>`).join('')}`, 'só valem com o envio automático ligado')}
    ${sec('clube', 'Clube Trem Bão', `<label class="chk"><input type="checkbox" name="ativo" ${c.clube.ativo ? 'checked' : ''}>Ativo</label><div class="l2"><label>Pedidos para ganhar<input name="meta" inputmode="numeric" value="${c.clube.meta}"></label><label>Prêmio<input name="premio" value="${esc(c.clube.premio)}"></label></div><label>Texto no cardápio<input name="texto" value="${esc(c.clube.texto)}"></label>`)}
    ${sec('qr', 'Link do cardápio nos QR codes', `<label>URL base (deixe vazio para usar este endereço)<input name="url_cardapio" value="${esc(c.loja.url_cardapio || '')}" placeholder="https://restaurantemineirao.com.br/cardapio/"></label><small style="opacity:.75">Mude antes de imprimir os QR das mesas: depois de plastificado não dá para trocar.</small>`)}`;
  $('#app').onclick = (e) => {
    if (e.target.classList.contains('addt')) { const dia = e.target.closest('.dia'); dia.querySelector('.turnos').insertAdjacentHTML('beforeend', turno()); dia.querySelector('small')?.remove(); }
    else if (e.target.classList.contains('rm')) e.target.closest('.turno, .lin')?.remove();
    else if (e.target.id === 'addb') e.target.insertAdjacentHTML('beforebegin', '<div class="lin" style="grid-template-columns:minmax(0,1fr) 80px 56px 44px"><input name="b_nome" placeholder="Bairro"><input name="b_taxa" inputmode="decimal" placeholder="R$"><label class="sw"><input type="checkbox" name="b_ativo" checked aria-label="ativo"></label><button type="button" class="rm" aria-label="Tirar">×</button></div>');
  };
  $('#app').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target, id = f.dataset.sec, msg = f.querySelector('.msg'), v = (n) => f.elements[n]?.value;
    acao(async () => {
      let body = {};
      if (id === 'loja') body = { loja: { nome: v('nome'), telefone: v('telefone').replace(/\D/g, ''), endereco: v('endereco'), pix: v('pix'), aviso: v('aviso'), tempo_entrega: +v('tempo_entrega'), tempo_retirada: +v('tempo_retirada'), pedido_minimo: parseBRL(v('pedido_minimo')) || 0, entregadores: v('entregadores').split('\n').map((s) => s.trim()).filter(Boolean), imprimir_ao_aceitar: f.elements.imprimir_ao_aceitar.checked, demonstrativo: f.elements.demonstrativo.checked } };
      if (id === 'horarios') { const horarios = {}; $$('.dia', f).forEach((d) => { horarios[d.dataset.dia] = $$('.turno', d).map((t) => [t.querySelector('[name=abre]').value, t.querySelector('[name=fecha]').value]).filter((t) => t[0] && t[1]); }); body = { horarios }; }
      if (id === 'pag') body = { loja: { pagamentos: $$('[name=pag]:checked', f).map((x) => x.value), modos: $$('[name=modo]:checked', f).map((x) => x.value) } };
      if (id === 'bairros') { await api('/admin/bairros', { method: 'PUT', body: $$('#bairros .lin').map((l) => ({ id: l.dataset.bid || '', nome: l.querySelector('[name=b_nome]').value, taxa: parseBRL(l.querySelector('[name=b_taxa]').value) || 0, ativo: l.querySelector('[name=b_ativo]').checked })) }); msg.className = 'msg bom'; msg.textContent = 'Bairros salvos ✅'; return; }
      if (id === 'msgs') body = { mensagens: { ...Object.fromEntries(['recebido', 'confirmacao', 'saiu_entrega', 'pronto_retirada', 'servido', 'cancelado'].map((k) => [k, v('msg.' + k)])), enviar: Object.fromEntries(['recebido', 'confirmacao', 'saiu_entrega', 'pronto_retirada', 'servido', 'cancelado'].map((k) => [k, f.elements['env.' + k].checked])) } };
      if (id === 'clube') body = { clube: { ativo: f.elements.ativo.checked, meta: +v('meta'), premio: v('premio'), texto: v('texto') } };
      if (id === 'qr') body = { loja: { url_cardapio: v('url_cardapio').trim() } };
      const cfg = await api('/admin/config', { method: 'PUT', body });
      S.cfgEntregadores = cfg.loja.entregadores || [];
      msg.className = 'msg bom'; msg.textContent = 'Salvo ✅'; pollPedidos();
    }, () => { msg.className = 'msg ruim'; });
  };
} };

/* ---------- equipe ---------- */
VIEWS.equipe = { dono: 1, fn: async (_, tok) => {
  const lista = await api('/admin/usuarios'); if (!vivo(tok)) return;
  $('#app').innerHTML = `<h2>Equipe <span class="acoes"><button class="b s p" id="novo">+ Pessoa</button></span></h2><div class="lista">${lista.map((u) => `<div class="row clk ${u.ativo ? '' : 'off'}" data-e="${u.id}"><div class="tx"><b>${esc(u.nome)} · ${u.papel === 'dono' ? 'dona' : 'equipe'}</b><small>${esc(u.email)}${u.ativo ? '' : ' · desativado'}</small></div><span class="ico">✏️</span></div>`).join('')}</div>
    <p style="font-size:.85rem;opacity:.75;margin-top:12px">"Dona" vê tudo. "Equipe" opera os pedidos, lança pedido no balcão e marca produto esgotado.</p>`;
  const form = (u = { papel: 'equipe', ativo: 1 }) => {
    modal(`${u.id ? 'Editar' : 'Nova'} pessoa`, `<form class="f" id="fu"><label>Nome<input name="nome" value="${esc(u.nome || '')}" required></label>${u.id ? '' : '<label>E-mail<input name="email" type="email" inputmode="email" required></label>'}<label>${u.id ? 'Nova senha (deixe vazio pra manter)' : 'Senha'}<input name="senha" type="text" ${u.id ? '' : 'required'} minlength="6" autocomplete="off"></label><label>Papel<select name="papel"><option value="equipe" ${u.papel === 'equipe' ? 'selected' : ''}>Equipe</option><option value="dono" ${u.papel === 'dono' ? 'selected' : ''}>Dona</option></select></label>${u.id ? `<label class="chk"><input type="checkbox" name="ativo" ${u.ativo ? 'checked' : ''}>Ativo</label>` : ''}</form>`, '<button class="b p" form="fu">Salvar</button>');
    $('#fu').onsubmit = (e) => { e.preventDefault(); acao(async () => { const b = campo(e.target); if (u.id) { b.ativo = !!b.ativo; if (!b.senha) delete b.senha; } await api(u.id ? '/admin/usuarios/' + u.id : '/admin/usuarios', { method: u.id ? 'PATCH' : 'POST', body: b }); modSujo = false; fecharModal(false, true); rotear(); }); };
  };
  $('#novo').onclick = () => form();
  $('#app').onclick = (e) => { const b = e.target.closest('[data-e]'); if (b) form(lista.find((u) => u.id === b.dataset.e)); };
} };

/* ---------- som e alertas ---------- */
VIEWS.alertas = { fn: async () => {
  $('#app').innerHTML = `<h2>Som e alertas</h2><div class="lista">
    <label class="row"><div class="tx"><b>Tocar som quando chegar pedido</b><small>Toca em loop até você tocar na tela</small></div><label class="sw"><input type="checkbox" id="a-som" ${ls.get('mn_som', true) ? 'checked' : ''}></label></label>
    <label class="row"><div class="tx"><b>Manter a tela ligada</b><small>${'wakeLock' in navigator ? 'Enquanto o painel estiver aberto' : 'Este navegador não permite; deixe o celular no carregador e aumente o tempo de tela nas configurações'}</small></div><label class="sw"><input type="checkbox" id="a-wake" ${ls.get('mn_wake', false) ? 'checked' : ''} ${'wakeLock' in navigator ? '' : 'disabled'}></label></label>
    <div class="row"><div class="tx"><b>Impressora</b><small>Largura do papel e via padrão</small></div><select id="a-papel" class="b s"><option value="80" ${ls.get('mn_papel', '80') === '80' ? 'selected' : ''}>80 mm</option><option value="58" ${ls.get('mn_papel', '80') === '58' ? 'selected' : ''}>58 mm</option></select><select id="a-via" class="b s"><option value="cliente" ${ls.get('mn_via', 'cliente') === 'cliente' ? 'selected' : ''}>Via cliente</option><option value="cozinha" ${ls.get('mn_via', 'cliente') === 'cozinha' ? 'selected' : ''}>Via cozinha</option></select></div>
    <button class="b g o" id="a-teste">🔔 Testar o som</button>
    <p style="font-size:.85rem;opacity:.8">Dica: instale o painel na tela inicial (menu do navegador → "Adicionar à tela de início") e deixe o celular carregando no balcão. No iPhone, o som só toca com o painel aberto.</p></div>`;
  $('#a-som').onchange = (e) => ls.set('mn_som', e.target.checked);
  $('#a-wake').onchange = (e) => { ls.set('mn_wake', e.target.checked); if (e.target.checked) aplicarWake(); else { S.wake?.release?.(); S.wake = null; } };
  $('#a-papel').onchange = (e) => ls.set('mn_papel', e.target.value);
  $('#a-via').onchange = (e) => ls.set('mn_via', e.target.value);
  $('#a-teste').onclick = async () => { await destravarSom(); tocarAlerta(); toast('Tocando… toque em qualquer lugar pra parar'); };
} };

/* ---------- integrações ---------- */
/* Conectar o WhatsApp do restaurante (Evolution no servidor; regras em api/whatsapp.js). Sem desconectar
   daqui: trocar de número é com a agência. O QR para sozinho em 2 min sem leitura (cada QR conta no WhatsApp). */
VIEWS.whatsapp = { dono: 1, fn: async (_, tok) => {
  const LIMITE = 120000;
  let inicio = 0, timer = null;
  const parar = () => { if (timer) { clearTimeout(timer); timer = null; } };
  const passos = `<ol class="zap-passos"><li>Pegue o <b>celular do restaurante</b> e abra o WhatsApp.</li>
      <li><b>Android:</b> toque nos <b>⋮</b> (três pontinhos, em cima) → <b>Aparelhos conectados</b>.<br><b>iPhone:</b> toque em <b>Configurações</b> (embaixo) → <b>Aparelhos conectados</b>.</li>
      <li>Toque em <b>Conectar um aparelho</b> e aponte a câmera para o QR code que vai aparecer aqui.</li></ol>`;
  const tel = (n) => (n ? '+' + String(n).replace(/^(\d{2})(\d{2})(\d{4,5})(\d{4})$/, '$1 ($2) $3-$4') : '');
  function desenhar(r, extra = '') {
    if (!vivo(tok)) { parar(); return; }
    let h = '<h2>WhatsApp do restaurante</h2>';
    if (!r.configurado) h += '<div class="graf"><p>⏳ A conexão ainda não foi preparada no servidor. Fale com a agência.</p></div>';
    else if (r.estado === 'open') h += `<div class="graf"><p style="font-size:1.15rem">✅ <b>Conectado</b>${r.numero ? ' · ' + esc(tel(r.numero)) : ''}${r.perfil ? ' · ' + esc(r.perfil) : ''}</p><p style="font-size:.9rem;opacity:.8">Pronto, não precisa fazer mais nada. O celular continua funcionando normal. Se trocar o número ou reinstalar o WhatsApp, fale com a agência.</p></div>`;
    else if (r.estado === 'erro') h += `<div class="graf"><p>⚠️ ${esc(r.erro || 'Não consegui conferir agora.')}</p><button class="b s m" id="zap-de-novo">Tentar de novo</button></div>`;
    else if (r.qr) h += `<div class="graf">${passos}<div style="text-align:center;margin:14px 0"><img src="${esc(r.qr)}" alt="QR code para conectar o WhatsApp" style="width:280px;max-width:100%;background:#fff;padding:10px;border-radius:12px"></div><p style="font-size:.9rem;text-align:center;opacity:.8">Aguardando a leitura… O código muda sozinho a cada ~40 segundos.</p></div>`;
    else if (inicio) h += `<div class="graf"><p>⏳ Conectando… se você já leu o QR, aguarde alguns segundos.</p></div>`;
    else h += `<div class="graf"><p>⚪ <b>Desconectado.</b> Conecte o número do restaurante para a atendente de IA poder responder.</p>${passos}${extra}<button class="b m" id="zap-qr" style="margin-top:10px">Gerar QR code</button></div>`;
    $('#app').innerHTML = h;
    const b = $('#zap-qr') || $('#zap-de-novo'); if (b) b.onclick = () => comecar();
  }
  async function passo() {
    timer = null;
    if (!vivo(tok)) return;
    if (Date.now() - inicio > LIMITE) { inicio = 0; desenhar({ configurado: true, estado: 'close' }, '<p class="msg">O QR code expirou sem leitura. Gere outro quando estiver com o celular em mãos.</p>'); return; }
    let r; try { r = await api('/admin/whatsapp/conectar', { method: 'POST', body: { continuar: true } }); } catch (e) { r = { configurado: true, estado: 'erro', erro: e.message }; }
    if (r.estado === 'open') { inicio = 0; desenhar(r); toast('WhatsApp conectado ✅'); return; }
    if (r.estado === 'erro') { inicio = 0; desenhar(r); return; }
    desenhar(r); timer = setTimeout(passo, 3000);
  }
  async function comecar() {
    parar(); inicio = Date.now();
    desenhar({ configurado: true, estado: 'connecting' });
    let r; try { r = await api('/admin/whatsapp/conectar', { method: 'POST', body: { continuar: false } }); } catch (e) { r = { configurado: true, estado: 'erro', erro: e.message }; }
    if (r.estado === 'open' || r.estado === 'erro' || !r.configurado) { inicio = 0; desenhar(r); return; }
    desenhar(r); timer = setTimeout(passo, 3000);
  }
  let r; try { r = await api('/admin/whatsapp'); } catch (e) { r = { configurado: true, estado: 'erro', erro: e.message }; }
  desenhar(r);
} };

VIEWS.integracoes = { dono: 1, fn: async (_, tok) => {
  const i = await api('/admin/integracoes'); if (!vivo(tok)) return;
  $('#app').innerHTML = `<h2>Integrações</h2><div class="kpis"><div class="kpi"><small>WhatsApp automático</small><b>${i.evolution ? '✅' : '⏳'}</b><span>${i.evolution ? 'ligado (' + esc(i.evolution_host) + ')' : 'ainda não ligado'}</span></div><div class="kpi"><small>Automações (n8n)</small><b>${i.webhook ? '✅' : '⏳'}</b><span>${i.webhook ? (i.webhook_assinado ? 'ligado e assinado' : 'ligado') : 'não configurado'}</span></div><a class="kpi" href="#/whatsapp" style="text-decoration:none"><small>Número do WhatsApp</small><b>📱</b><span>conectar / ver status →</span></a><div class="kpi"><small>Atendente de IA</small><b>${i.api_token ? '✅' : '⏳'}</b><span>${i.api_token ? 'chave da API configurada' : 'sem chave'}</span></div></div>
    <div class="graf"><h3>Como funciona hoje</h3><p style="font-size:.9rem">${i.evolution || i.webhook ? 'As confirmações vão sozinhas pelo WhatsApp do restaurante quando você aceita o pedido.' : 'Enquanto o WhatsApp automático não está ligado, o cliente recebe o botão "Confirmar no WhatsApp" com a mensagem pronta, e o pedido aparece aqui como "zap manual". Para ligar, fale com a agência: é configuração no servidor, sem mexer no painel.'}</p>
      <form class="periodo" id="tf" style="margin-top:10px"><input name="telefone" type="tel" inputmode="tel" placeholder="Telefone pra teste de envio"><button class="b s m">Testar envio</button></form><p class="msg" id="tm"></p></div>`;
  $('#tf').onsubmit = (e) => { e.preventDefault(); acao(async () => { const r = await api('/admin/integracoes/teste', { method: 'POST', body: campo(e.target) }); $('#tm').textContent = r.whatsapp === 'enviado' ? 'Mensagem de teste enviada ✅' : r.whatsapp === 'indisponivel' ? 'Envio automático desligado. A mensagem seria: ' + r.mensagem.slice(0, 90) + '…' : 'Falhou: ' + r.whatsapp; }); };
} };

/* ---------- QR codes ---------- */
async function carregarQR() { if (window.QRCode) return; await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); }).catch(() => {}); }
VIEWS.qr = { dono: 1, fn: async (_, tok) => {
  await carregarQR();
  $('#app').innerHTML = `<h2>QR codes <span class="acoes"><button class="b s" id="imp">🖨️ Imprimir</button></span></h2><form class="periodo" id="qf"><label>Mesas: <input name="mesas" inputmode="numeric" value="12" style="width:70px"></label><label class="chk" style="display:inline-flex;gap:6px"><input type="checkbox" name="extras" checked> balcão, sacola iFood, cartão, bio, Google</label><button class="b s m">Gerar</button></form><p class="msg" id="qbase"></p><div class="qrgrid" id="qrs"></div>`;
  const gerar = () => acao(async () => {
    const n = +$('#qf').mesas.value || 0, extras = $('#qf').extras.checked;
    const r = await api('/admin/mesas?n=' + n); if (!vivo(tok)) return;
    const base = r.base;
    $('#qbase').textContent = 'Os QR apontam para ' + base + (base.includes('pages.dev') ? ' · troque pela URL do domínio em Configurações → Link do cardápio antes de imprimir as mesas.' : '');
    const lista = [...r.mesas.map((m) => [`Mesa ${m.mesa}`, m.url]), ...(extras ? [['Balcão', `${base}?origem=qr-balcao`], ['Sacola iFood', `${base}?origem=ifood`], ['Cartão / panfleto', `${base}?origem=qr-cartao`], ['Instagram (bio)', `${base}?origem=ig`], ['Google', `${base}?origem=gmn`]] : [])];
    $('#qrs').innerHTML = lista.map(([nome, u], i) => `<div class="q"><div id="q${i}"></div>${esc(nome)}<br><small style="font-weight:400;opacity:.6;word-break:break-all">${esc(u.replace(/^https?:\/\//, '').slice(0, 60))}</small></div>`).join('');
    if (!window.QRCode) return toast('Sem internet para gerar os QR', { ruim: true });
    lista.forEach((x, i) => new QRCode($('#q' + i), { text: x[1], width: 150, height: 150, colorDark: '#12332A', correctLevel: QRCode.CorrectLevel.M }));
  });
  $('#qf').onsubmit = (e) => { e.preventDefault(); gerar(); };
  $('#imp').onclick = () => { const a = $('#print-area'); a.className = 'qr'; a.innerHTML = `<div class="qrgrid">${$('#qrs').innerHTML}</div>`; setTimeout(() => window.print(), 100); };
  gerar();
} };

VIEWS.auditoria = { dono: 1, fn: async (_, tok) => {
  const l = await api('/admin/auditoria'); if (!vivo(tok)) return;
  $('#app').innerHTML = `<h2>Quem fez o quê</h2><div class="graf"><table>${l.map((a) => `<tr><td><small>${dataBr(a.criado_em)} ${hora(a.criado_em)}</small></td><td>${esc(a.usuario || 'sistema')}</td><td>${esc(a.acao)} ${esc(a.entidade)}${a.entidade_id ? ' <small>' + esc(String(a.entidade_id).slice(0, 8)) + '</small>' : ''}</td></tr>`).join('') || '<tr><td>Nada ainda.</td></tr>'}</table></div>`;
} };
VIEWS.backup = { dono: 1, fn: async () => {
  $('#app').innerHTML = `<h2>Backup</h2><div class="graf"><p style="font-size:.92rem">Baixa um arquivo com tudo: cardápio, fotos, clientes, pedidos, cupons e configurações. É também o pacote usado na migração para o servidor próprio.</p><button class="b p" style="margin-top:12px" id="exp">⬇ Exportar tudo</button></div>`;
  $('#exp').onclick = () => baixar('/admin/exportar', 'mineirao-' + hojeSP() + '.json');
} };
VIEWS.mais = { fn: async () => {
  $('#app').innerHTML = `<h2>Mais</h2><div class="lista">${MAIS.filter((m) => !m[4] || dono()).map(([r, i, n, d]) => `<a class="row" href="#/${r}"><span class="emo">${i}</span><div class="tx"><b>${n}</b>${d ? `<small>${d}</small>` : ''}</div></a>`).join('')}
    <a class="row" href="../cardapio/" target="_blank" rel="noopener"><span class="emo">🔗</span><div class="tx"><b>Abrir o cardápio</b><small>como o cliente vê</small></div></a>
    <button class="row clk" id="sair" style="border:0;text-align:left;width:100%"><span class="emo">🚪</span><div class="tx"><b>Sair</b><small>${esc(S.eu.email)}</small></div></button></div>`;
  $('#sair').onclick = () => { if (confirm('Sair do painel?')) acao(async () => { await api('/auth/logout', { method: 'POST', body: {} }); location.hash = ''; location.reload(); }); };
} };

// atalhos no desktop
document.addEventListener('keydown', (e) => {
  if (!S.eu || e.target.matches('input,textarea,select') || modAberto) return;
  if (e.key === '/') { e.preventDefault(); $('#q-ped') ? ($('#busca-ped').hidden = false, $('#q-ped').focus()) : null; }
  if (e.key.toLowerCase() === 'a' && S.rota === 'pedidos') { const p = S.pedidos.filter((x) => x.status === 'novo').sort((a, b) => a.criado_em.localeCompare(b.criado_em))[0]; if (p) mudarStatus(p, 'preparando'); }
});

// arranque
if (location.hash === '') location.hash = '#/pedidos';
api('/auth/eu').then(() => iniciar()).catch(() => telaLogin());
})();
