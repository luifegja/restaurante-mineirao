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
const ORIG = { ifood: ['if', 'iFood'], ig: ['ig', 'Instagram'], instagram: ['ig', 'Instagram'], gmn: ['gmn', 'Google'], google: ['gmn', 'Google Ads'], qr: ['qr', 'QR'], 'qr-balcao': ['qr', 'QR balcão'], 'qr-cartao': ['qr', 'QR cartão'], mesa: ['qr', 'Mesa'], site: ['site', 'Site'], tiktok: ['tt', 'TikTok'], balcao: ['balcao', 'Balcão'], telefone: ['balcao', 'Telefone'], whatsapp: ['balcao', 'WhatsApp'], zap: ['balcao', 'WhatsApp (IA)'], direto: ['', 'Direto'] };
const MODO = { entrega: ['🛵', 'Entrega'], retirada: ['🏃', 'Retirada'], mesa: ['🪑', 'Mesa'] };
const prontoDe = (modo) => (modo === 'entrega' ? 'saiu_entrega' : modo === 'mesa' ? 'servido' : 'pronto_retirada');
const prontoNome = (modo) => (modo === 'entrega' ? 'Saiu p/ entrega' : modo === 'mesa' ? 'Servido' : 'Pronto p/ retirar');
const ABERTOS = ['novo', 'confirmado', 'preparando', 'saiu_entrega', 'pronto_retirada', 'servido'];
const ls = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const S = { eu: null, rota: 'pedidos', pedidos: [], tempos: { entrega: 50, retirada: 25 }, desvio: 0, carregado: false, vistos: new Set(), timer: null, falhas: 0, cat: null, sit: null, graficos: [], navTok: 0, hashQuadro: '', wake: null, aba: 'andamento', ia: null, iaVistos: null, iaNav: null, aoPoll: null };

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
  m.onclick = null; // cada folha põe o seu (itens, acrescentar); o da folha anterior não vale aqui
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
const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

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
  const fila = S.ia?.humano?.length || 0;
  if (S.eu && fila && S.rota !== 'conversas') h += `<div class="novos" id="bn-humano">🙋 ${fila} cliente${fila > 1 ? 's' : ''} no WhatsApp pede${fila > 1 ? 'm' : ''} atendente · toque para ver</div>`;
  if (S.eu && S.ia?.ligada && S.ia.whatsapp && S.ia.whatsapp !== 'open') h += `<div class="off" id="bn-zap">📵 WhatsApp desconectado${S.ia.whatsapp_desde ? ' desde ' + hora(S.ia.whatsapp_desde) : ''} · a IA não recebe mensagens</div>`;
  b.innerHTML = h;
  const bh = $('#bn-humano'); if (bh) bh.onclick = () => { location.hash = '#/conversas'; };
  const bz = $('#bn-zap'); if (bz) bz.onclick = () => { location.hash = dono() ? '#/whatsapp' : '#/conversas'; };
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
  // o selo do Pix antecipado depende daqui: o quadro pode ter sido desenhado antes de a situação chegar
  const mudouPix = Boolean(S.sit?.pix_antecipado) !== Boolean(s.pix_antecipado);
  S.sit = s;
  if (mudouPix && S.carregado) { S.hashQuadro = ''; if (S.rota === 'pedidos') desenharQuadro(); }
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
const MAIS = [['fechamento', '💰', 'Fechar o dia', 'totais do dia por pagamento e entregador', 1], ['cozinha', '👨‍🍳', 'Modo cozinha', 'só o que está em preparo, letra grande'], ['historico', '🗂️', 'Pedidos de outros dias', 'ontem, semana, mês; buscar por nome ou telefone'], ['clientes', '👥', 'Clientes', 'ficha, carimbos e lista de transmissão', 1], ['cupons', '🎟️', 'Cupons', '', 1], ['config', '⚙️', 'Configurações', 'horários, taxas, mensagens, clube', 1], ['equipe', '🧑‍🍳', 'Equipe', '', 1], ['alertas', '🔔', 'Som e alertas', 'testar o som, manter a tela ligada'], ['qr', '▦', 'QR codes', 'mesas, balcão, sacola', 1], ['conversas', '💬', 'Conversas do WhatsApp', 'quem a IA atendeu e quem pede atendente'], ['ia', '🤖', 'Atendente de IA', 'ligar, ajustar, testar, gasto', 1], ['avisos', '📣', 'Avisos no WhatsApp', 'grupo da equipe: quem pede atendente, pedido parado', 1], ['whatsapp', '📱', 'Conectar WhatsApp', 'ler o QR code com o celular do restaurante', 1], ['integracoes', '🔌', 'Integrações', 'WhatsApp automático e API', 1], ['auditoria', '📜', 'Quem fez o quê', '', 1], ['backup', '💾', 'Backup', 'exportar tudo', 1]];
function montarNav() {
  // "Conversas" vai para o menu de baixo quando a IA está ligada (antes disso fica em Mais)
  const rotas = S.ia?.ligada ? [...ROTAS.slice(0, -1), ['conversas', '💬', 'Conversas'], ROTAS.at(-1)] : ROTAS;
  $('#nav').innerHTML = rotas.filter((r) => !r[3] || dono()).map(([r, i, n]) => `<a href="#/${r}" data-r="${r}"><b>${i}</b>${n}<span class="cnt" hidden></span></a>`).join('');
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.r === S.rota || (a.dataset.r === 'mais' && MAIS.some((m) => m[0] === S.rota))));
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
  $('#app').onclick = null; $('#app').onchange = null; $('#app').onsubmit = null; S.aoPoll = null;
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
  atualizarIa(r.ia);
  const fila = S.ia?.humano?.length || 0;
  document.title = (n + fila ? `(${n + fila}) ` : '') + 'Painel · Mineirão';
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
// Pix antecipado (01/12/2026): pedido Pix de entrega/retirada só é aceito depois do comprovante (o mesmo pixAntecipado da API)
const esperaPix = (p) => Boolean(S.sit?.pix_antecipado && p.pagamento === 'Pix' && p.modo !== 'mesa' && p.status === 'novo');
const seloPix = (p) => !esperaPix(p) ? '' : p.comprovante_em
  ? `<div class="pix ok">💠 <b>Comprovante do Pix chegou</b> <small>${esc(ha(p.comprovante_em))}</small>${p.comprovante ? `<span>${esc(p.comprovante)}</span>` : ''}<span>Confira no banco e aceite.</span></div>`
  : `<div class="pix">⏳ <b>Aguardando o Pix</b> <small>o cliente manda o comprovante no WhatsApp</small></div>`;
function cardPedido(p, { hist = false, plano = false, cozinha = false } = {}) {
  const o = ORIG[p.origem] || ['', (p.origem || '').toUpperCase()];
  const ac = !hist && !plano && acaoDe(p);
  const mod = MODO[p.modo] || ['', p.modo];
  return `<div class="card ${p.status === 'novo' && !plano ? 'novo' : ''}${p.alteracao && !plano ? ' com-alt' : ''}" ${plano ? 'style="box-shadow:none;cursor:default"' : `data-id="${p.id}"`}>
    <div class="faixa ${p.modo}"><span>${mod[0]} ${p.modo === 'mesa' ? 'Mesa ' + esc(p.mesa) : mod[1]}${p.modo === 'entrega' && p.bairro ? ' · ' + esc(p.bairro) : ''}${p.modo === 'entrega' && p.distancia_km ? ' · ' + String(p.distancia_km).replace('.', ',') + ' km' : ''}${p.taxa_pendente ? ' · <b>taxa a confirmar</b>' : ''}</span><span class="cod">${esc(p.codigo)}</span></div>
    <div class="corpo">
    <div class="cab">${seloTempo(p)}${o[1] ? `<span class="tag ${o[0]}">${esc(o[1])}</span>` : ''}<span class="tag ${p.status === 'cancelado' ? 'cancel' : p.status === 'entregue' ? 'ok' : 'st'}">${ST[p.status]}</span>${hist ? `<span class="sub" style="margin-left:auto">${dataBr(p.dia)} ${hora(p.criado_em)}</span>` : ''}</div>
    ${cozinha ? '' : `<div class="quem">${esc(p.nome)} <span class="sub">${tel(p.cliente_tel)}</span></div>`}
    ${p.modo === 'entrega' && !cozinha ? `<div class="sub">${esc(p.endereco || '')}${p.complemento ? ', ' + esc(p.complemento) : ''}${p.referencia ? ' · ' + esc(p.referencia) : ''}${p.cep ? ' · CEP ' + esc(String(p.cep).replace(/^(\d{5})(\d{3})$/, '$1-$2')) : ''} · <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.endereco, p.bairro, 'Guarujá - SP'].filter(Boolean).join(', '))}" target="_blank" rel="noopener" onclick="event.stopPropagation()">mapa</a></div>` : ''}
    ${infoCancel(p)}
    ${p.alteracao ? `<div class="alt">✏️ <b>Cliente pediu alteração</b> <small>${esc(ha(p.alteracao_em))}</small><span>${esc(p.alteracao)}</span></div>` : ''}
    ${cozinha || hist || plano ? '' : seloPix(p)}
    <ul>${p.itens.map((i) => `<li${i.adicionado_em ? ' class="acresc"' : ''}>${i.adicionado_em ? `<b class="tag-acresc">➕ ${hora(i.adicionado_em)}</b> ` : ''}${i.qtd}x ${esc(i.nome)}${i.variacao ? ' · ' + esc(i.variacao) : ''}${opcoesTxt(i)}${i.obs ? `<small class="obs-item">📝 ${esc(i.obs)}</small>` : ''}</li>`).join('')}</ul>
    ${p.brinde ? `<div class="brinde">🎁 ${esc(p.brinde)}</div>` : ''}
    ${p.obs ? `<div class="obs">📝 ${esc(p.obs)}</div>` : ''}
    ${cozinha ? '' : `<div class="pe"><span class="tot">${brl(p.total)}</span><span class="sub">${esc(p.pagamento)}${p.troco_para ? ' · troco p/ ' + brl(p.troco_para) : ''}</span>${p.entregador ? `<span class="tag">🛵 ${esc(p.entregador)}</span>` : ''}<span class="wa ${p.whatsapp_status === 'erro' ? 'erro' : ''}" style="margin-left:auto">${{ enviado: '✅ zap', erro: '⚠️ zap falhou', indisponivel: '📵 zap manual', pendente: '⏳ zap', pulado: '' }[p.whatsapp_status] ?? ''}</span></div>`}
    ${ac ? `<div class="acao"><button type="button" class="b g ${ac[2]}" data-st="${ac[0]}">${ac[1]}</button></div>` : ''}
    </div></div>`;
}
function opcoesTxt(i) { try { const o = JSON.parse(i.opcoes || '[]'); return o.length ? `<small>${esc(o.map((x) => x.nome).join(', '))}</small>` : ''; } catch { return ''; } }

/* ---------- quadro de pedidos ---------- */
VIEWS.pedidos = { fn: async (_, tok) => {
  $('#app').innerHTML = `<h2>Pedidos <span class="acoes"><a class="b s" href="#/historico" title="Pedidos de outros dias">📅 Outros dias</a><a class="b s" href="#/novo">➕ Novo</a><button class="b s" id="atualizar">↻</button></span></h2>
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
  const hash = S.pedidos.map((p) => p.id + p.status + p.previsao_min + p.entregador + p.whatsapp_status + (p.alteracao || '') + (p.comprovante_em || '') + p.itens.length + p.total + (p.endereco || '')).join('|') + '#' + g[0] + q;
  $('#abas').innerHTML = grupos.map(([k, n, sts]) => `<button type="button" data-aba="${k}" class="${k === g[0] ? 'on' : ''}">${n}<span class="n">${S.pedidos.filter((p) => sts.includes(p.status)).length}</span></button>`).join('') + '<button type="button" id="b-busca" class="' + (q ? 'on' : '') + '">🔎</button>';
  $('#b-busca').onclick = (e) => { e.stopPropagation(); const b = $('#busca-ped'); b.hidden = !b.hidden; if (!b.hidden) $('#q-ped').focus(); };
  if (hash === S.hashQuadro) { $$('.tempo', $('#quadro')).forEach((el) => { const id = el.closest('.card')?.dataset.id; const p = S.pedidos.find((x) => x.id === id); if (p) el.outerHTML = seloTempo(p); }); return; }
  S.hashQuadro = hash;
  const lista = S.pedidos.filter((p) => g[2].includes(p.status) && filtra(p));
  if (g[0] !== 'andamento') { $('#quadro').className = 'quadro'; $('#quadro').innerHTML = `<div class="cards">${lista.length ? lista.map((p) => cardPedido(p, { hist: true })).join('') : `<p class="vazio">Nada em "${g[1]}" hoje.</p>`}</div><p class="vazio"><a href="${linkHist(somar(hojeSP(), -6), hojeSP(), g[0] === 'cancel' ? 'cancelado' : g[0] === 'fim' ? 'entregue' : '')}">📅 Ver ${g[1].toLowerCase()} de outros dias</a></p>`; return; }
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
  const pend = p.modo === 'entrega' && p.taxa_pendente;
  const avisoPix = !esperaPix(p) ? '' : p.comprovante_em
    ? `<p class="nota">💠 O comprovante do Pix chegou ${esc(ha(p.comprovante_em))}${p.comprovante ? `: ${esc(p.comprovante)}` : ''}. Confira no banco se o valor de <b>${brl(p.total)}</b> caiu antes de aceitar.</p>`
    : `<p class="nota" style="color:var(--brasa-2)">⚠️ <b>O comprovante do Pix ainda não chegou</b> pelo WhatsApp. O pedido só vai pra cozinha depois do pagamento: aceite só se o Pix de <b>${brl(p.total)}</b> já caiu.</p>`;
  modal(`Aceitar ${esc(p.codigo)}`, `${avisoPix}${pend ? `<form class="f" onsubmit="return false"><label>Taxa de entrega para <b>${esc(p.bairro || 'o bairro do cliente')}</b> (R$)<input id="taxa-pend" inputmode="decimal" placeholder="Ex.: 10,00"></label><p class="nota">O cliente escolheu "meu bairro não está aqui". A confirmação já sai com o total com essa taxa.</p></form>` : ''}<p style="font-size:.95rem;opacity:.85">Em quanto tempo fica pronto${p.modo === 'entrega' ? ' e chega' : ''}? O cliente recebe a confirmação com essa previsão.</p>
    <div class="opcoes-rapidas" style="margin-top:10px">${[padrao, padrao + 10, padrao + 20, padrao + 40].map((m, i) => `<button type="button" class="b ${i ? '' : 'p'}" data-prev="${m}">${m} min${i ? '' : ' (padrão)'}</button>`).join('')}</div>`);
  $$('[data-prev]').forEach((b) => b.onclick = () => {
    const extra = { previsao_min: +b.dataset.prev };
    if (pend) { const t = parseBRL($('#taxa-pend').value); if (t == null || t < 0) { toast('Coloque a taxa de entrega antes de aceitar'); $('#taxa-pend').focus(); return; } extra.taxa = t; }
    modSujo = false; mudarStatus(p, 'preparando', b, extra);
  });
}
// mesmos códigos de api/util.js MOTIVOS_CANCELAMENTO (o teste confere); 'nao_informado' só aparece nos antigos
const MOTIVOS_CANCEL = { acabou_item: 'Acabou um item', fora_area: 'Fora da área de entrega', cliente_desistiu: 'Cliente pediu pra cancelar', sem_contato: 'Não conseguimos contato', pagamento: 'Problema no pagamento', cozinha: 'Cozinha lotada ou fechando', repetido: 'Pedido repetido', teste: 'Pedido de teste / engano', outro: 'Outro motivo', nao_informado: 'Sem motivo informado' };
function folhaCancelar(p) {
  const motivos = Object.entries(MOTIVOS_CANCEL).filter(([k]) => k !== 'nao_informado');
  modal(`Cancelar ${esc(p.codigo)}`, `<p style="font-size:.95rem;opacity:.85">Escolha o motivo: ele vai para o relatório e o cliente recebe no WhatsApp (quando o envio automático estiver ligado).</p>
    <form class="f" id="fcancel" style="margin-top:10px"><div class="motivos-cancel">${motivos.map(([k, n]) => `<label class="motivo-op"><input type="radio" name="tipo" value="${k}"><span>${esc(n)}</span></label>`).join('')}</div>
    <label>Detalhe <small id="det-obrig">(opcional, o cliente lê)</small><input name="motivo" maxlength="200" placeholder="Ex.: acabou a bisteca; não atendeu 3 ligações"></label>
    <button class="b perigo w">Cancelar pedido</button><p class="msg" id="cancel-msg"></p></form>`);
  const f = $('#fcancel');
  f.onchange = () => { const outro = f.tipo.value === 'outro'; $('#det-obrig').textContent = outro ? '(obrigatório em "Outro motivo")' : '(opcional, o cliente lê)'; $('#cancel-msg').textContent = ''; };
  f.onsubmit = (e) => {
    e.preventDefault();
    const tipo = f.tipo.value, motivo = f.motivo.value.trim();
    if (!tipo) { $('#cancel-msg').textContent = 'Escolha um motivo.'; return; }
    if (tipo === 'outro' && !motivo) { $('#cancel-msg').textContent = 'Escreva o motivo.'; f.motivo.focus(); return; }
    acao(async () => { modSujo = false; await api('/admin/pedidos/' + p.id + '/cancelar', { method: 'POST', body: { tipo, motivo } }); fecharModal(false, true); toast(`${p.codigo} cancelado`, { botao: { rotulo: 'Desfazer', fn: () => acao(async () => { await api('/admin/pedidos/' + p.id + '/desfazer', { method: 'POST', body: {} }); toast('Cancelamento desfeito'); pollPedidos(); }) } }); pollPedidos(); });
  };
}
/** "Por que foi cancelado" no cartão e no detalhe do pedido. */
function infoCancel(p) {
  if (p.status !== 'cancelado') return '';
  const nome = MOTIVOS_CANCEL[p.cancelado_tipo] || '';
  const det = p.cancelado_motivo && p.cancelado_motivo !== nome ? p.cancelado_motivo : '';
  const quem = [p.cancelado_por && 'por ' + esc(p.cancelado_por), p.finalizado_em && 'às ' + hora(p.finalizado_em), p.cancelado_etapa && 'estava ' + esc((ST[p.cancelado_etapa] || p.cancelado_etapa).toLowerCase())].filter(Boolean).join(' · ');
  return `<div class="cancelinfo">❌ <b>${esc(nome || det || 'Sem motivo informado')}</b>${nome && det ? `<span>${esc(det)}</span>` : ''}${quem ? `<small>${quem}</small>` : ''}</div>`;
}
async function abrirPedido(id) {
  const p = await acao(() => api('/admin/pedidos/' + id)); if (!p) return;
  const ac = acaoDe(p), aberto = ABERTOS.includes(p.status);
  const entregadores = S.cfgEntregadores || [];
  modal(esc(p.codigo), `${cardPedido(p, { plano: true })}
    ${p.alteracao ? '<button class="b v w" id="alt-feita" style="margin-top:8px">✓ Alteração feita (tirar a faixa)</button>' : ''}
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0">
      <a class="b zap" target="_blank" rel="noopener" href="https://wa.me/${p.cliente_tel}?text=${encodeURIComponent('Olá, ' + p.nome.split(' ')[0] + '! Sobre o seu pedido ' + p.codigo + ': ')}" ${p.cliente_tel ? '' : 'hidden'}>WhatsApp</a>
      <button class="b" id="imprimir">🖨️ Imprimir</button><button class="b" id="compartilhar">📤 Enviar cupom</button>
      ${p.cliente_tel ? '<button class="b" id="reenviar">Reenviar aviso</button>' : ''}
      ${aberto && p.status !== 'saiu_entrega' ? '<button class="b" id="acrescentar">➕ Acrescentar item</button>' : ''}
      ${aberto && p.modo === 'entrega' ? '<button class="b" id="mudar-end">📍 Mudar endereço</button>' : ''}
      ${aberto && dono() ? '<button class="b" id="editar">✏️ Itens</button>' : ''}
      ${p.conversa_id ? '<button class="b" id="ver-conv">💬 Conversa</button>' : ''}
    </div>

    <p class="msg" id="pm"></p>
    <form class="f" id="obsf">${aberto && entregadores.length && p.modo === 'entrega' ? `<label>Entregador<select name="entregador"><option value="">—</option>${entregadores.map((e) => `<option ${p.entregador === e ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select></label>` : ''}
      <label>Observação interna<textarea name="obs_interna" rows="2">${esc(p.obs_interna || '')}</textarea></label>${dono() && aberto ? `<label>Taxa de entrega (ajuste)<input name="taxa" inputmode="decimal" value="${moeda(p.taxa)}"></label>` : ''}<button class="b s">Salvar</button></form>
    ${p.cliente ? `<h3>Cliente</h3><div class="row"><div class="tx"><b>${esc(p.cliente.nome || p.nome)} · ${tel(p.cliente_tel)}</b><small>${p.cliente.pedidos} pedidos · ${brl(p.cliente.total_gasto)} · ${p.cliente.carimbos} carimbos</small>${p.cliente.obs_interna ? `<small style="color:var(--brasa)">📌 ${esc(p.cliente.obs_interna)}</small>` : ''}</div></div>` : ''}
    <h3>Linha do tempo</h3><ul class="tl">${p.eventos.map((e) => { let d = {}; try { d = JSON.parse(e.dados || '{}'); } catch {} return `<li><span>${hora(e.criado_em)}</span>${e.tipo === 'criado' ? 'Pedido feito ' + (d.por ? 'por ' + esc(d.por) : 'pelo cardápio') : e.tipo === 'whatsapp' ? `WhatsApp (${esc(d.tipo)}): ${esc(d.status)}` : e.tipo === 'cancelado' ? `Cancelado por ${esc(d.por)}${d.motivo ? ': ' + esc(d.motivo) : ''}` : e.tipo === 'editado' ? `Itens editados por ${esc(d.por)} (${brl(d.de)} → ${brl(d.para)})` : e.tipo === 'alteracao_pedida' ? `✏️ Cliente pediu alteração pelo WhatsApp: ${esc(d.resumo)}` : e.tipo === 'alteracao_feita' ? `Alteração feita, marcada por ${esc(d.por)}` : e.tipo === 'comprovante' ? `💠 Comprovante de Pix pelo WhatsApp: ${esc(d.resumo)}${d.confere === false ? ' <b>(o valor não bate com o total)</b>' : ''}${d.titular === false ? ' <b>(o titular da chave não aparece)</b>' : ''}` : e.tipo === 'endereco' ? `Endereço mudado por ${esc(d.por)}: ${esc(d.para)}${d.taxa_de !== d.taxa_para ? ` (entrega ${brl(d.taxa_de)} → ${brl(d.taxa_para)})` : ''}` : e.tipo === 'acrescentado' ? `Acrescentado por ${esc(d.por)}: ${esc((d.itens || []).join(', '))} (${brl(d.de)} → ${brl(d.para)})` : `${esc(ST[d.para] || d.para)} por ${esc(d.por)}${d.desfez ? ' (desfez)' : ''}${d.previsao_min ? ' · ' + d.previsao_min + ' min' : ''}`}</li>`; }).join('')}</ul>`,
    aberto ? `${ac ? `<button class="b g ${ac[2]}" data-st="${ac[0]}">${ac[1]}</button>` : ''}<button class="b perigo" id="cancelar">Cancelar pedido</button>` : '', { tag: ` <span class="tag ${p.status === 'cancelado' ? 'cancel' : 'st'}">${ST[p.status]}</span>` });
  $$('[data-st]', $('#mod')).forEach((b) => b.onclick = () => mudarStatus(p, b.dataset.st, b));
  $('#imprimir').onclick = () => imprimirPedido(p.id);
  $('#compartilhar').onclick = () => compartilharCupom(p.id);
  const rv = $('#reenviar'); if (rv) rv.onclick = () => acao(async () => { const r = await api('/admin/pedidos/' + p.id + '/reenviar', { method: 'POST', body: {} }); if (r.whatsapp === 'enviado') $('#pm').textContent = 'Aviso reenviado ✅'; else { $('#pm').textContent = 'Envio automático desligado: abrindo o WhatsApp com a mensagem.'; window.open(`https://wa.me/${p.cliente_tel}?text=${encodeURIComponent(r.mensagem)}`, '_blank', 'noopener'); } });
  const ed = $('#editar'); if (ed) ed.onclick = () => editarItens(p);
  const ac2 = $('#acrescentar'); if (ac2) ac2.onclick = () => acrescentarItens(p);
  const me = $('#mudar-end'); if (me) me.onclick = () => mudarEndereco(p);
  const vc = $('#ver-conv'); if (vc) vc.onclick = () => abrirConversa(p.conversa_id);
  const af = $('#alt-feita'); if (af) af.onclick = () => acao(async () => { await api('/admin/pedidos/' + p.id + '/alteracao/feita', { method: 'POST', body: {} }); toast('Alteração marcada como feita'); fecharModal(false, true); pollPedidos(); });
  const cb = $('#cancelar'); if (cb) cb.onclick = () => folhaCancelar(p);
  $('#obsf').onsubmit = (e) => { e.preventDefault(); acao(async () => { const b = campo(e.target); if (b.taxa !== undefined) { const t = parseBRL(b.taxa); if (t == null) throw new Error('Taxa inválida'); b.taxa = t; } await api('/admin/pedidos/' + p.id, { method: 'PATCH', body: b }); modSujo = false; toast('Salvo'); pollPedidos(); }); };
}
function editarItens(p) {
  modal(`Itens de ${esc(p.codigo)}`, `<div class="lista">${p.itens.map((i) => `<div class="row" data-item="${i.id}"><div class="tx"><b>${esc(i.nome)}${i.variacao ? ' · ' + esc(i.variacao) : ''}</b><small>${brl(i.preco_unit)} cada</small></div><div style="display:flex;align-items:center;gap:4px"><button type="button" class="ico" data-d="-1">−</button><b data-q>${i.qtd}</b><button type="button" class="ico" data-d="1">+</button></div></div>`).join('')}</div><p class="msg">Zerar a quantidade tira o item. Para remover tudo, cancele o pedido.</p>`,
    '<button class="b p g" id="salvar-itens">Salvar itens</button>');
  $('#mod').onclick = (e) => { const b = e.target.closest('[data-d]'); if (!b) return; const q = b.parentElement.querySelector('[data-q]'); q.textContent = Math.max(0, Math.min(50, +q.textContent + +b.dataset.d)); modSujo = true; };
  $('#salvar-itens').onclick = () => acao(async () => { const itens = $$('[data-item]').map((r) => ({ id: r.dataset.item, qtd: +r.querySelector('[data-q]').textContent })); const t = await api('/admin/pedidos/' + p.id + '/itens', { method: 'PUT', body: { itens } }); modSujo = false; fecharModal(false, true); toast(`Itens salvos · total ${brl(t.total)}`); pollPedidos(); });
}

/* ---------- alteração de pedido (17/11/2026): endereço novo e item a mais, pela equipe ---------- */
const avisoAlterado = (p) => (p.status === 'novo' ? 'O cliente recebe o pedido já alterado na confirmação, quando você aceitar.' : 'O cliente recebe no WhatsApp o pedido alterado com o total novo (com o envio automático ligado).');
async function mudarEndereco(p) {
  const cfg = await acao(() => api('/cardapio')); if (!cfg) return;
  const porKm = cfg.entrega?.por_distancia;
  modal(`Endereço de ${esc(p.codigo)}`, `<form class="f" id="endf">
      <label>Rua e número<input name="endereco" value="${esc(p.endereco || '')}" required></label>
      <div class="l2"><label>Complemento<input name="complemento" value="${esc(p.complemento || '')}"></label><label>Referência<input name="referencia" value="${esc(p.referencia || '')}"></label></div>
      <h3>Taxa de entrega (hoje ${brl(p.taxa)}${p.bairro ? ' · ' + esc(p.bairro) : ''})</h3>
      <label class="chk"><input type="radio" name="taxa_por" value="manter" checked>Manter a taxa (mesmo bairro, só corrigiu o número ou o complemento)</label>
      ${porKm ? `<label class="chk"><input type="radio" name="taxa_por" value="cep">Recalcular pelo CEP</label><label id="end-cep" hidden>CEP<input name="cep" inputmode="numeric" placeholder="11440-000" value="${esc(p.cep || '')}"></label>` : ''}
      <label class="chk"><input type="radio" name="taxa_por" value="bairro">Bairro da lista</label>
      <label id="end-bairro" hidden>Bairro<select name="bairro_id"><option value="">—</option>${(cfg.bairros || []).map((b) => `<option value="${esc(b.id)}">${esc(b.nome)} · ${brl(b.taxa)}</option>`).join('')}</select></label>
      <p class="nota">${avisoAlterado(p)}</p><p class="msg ruim" id="end-erro"></p></form>`, '<button class="b p g" id="end-salvar">Salvar endereço</button>');
  const f = $('#endf');
  f.onchange = () => { const v = f.taxa_por.value; if ($('#end-cep')) $('#end-cep').hidden = v !== 'cep'; $('#end-bairro').hidden = v !== 'bairro'; modSujo = true; };
  $('#end-salvar').onclick = () => acao(async () => {
    const b = campo(f);
    try { const r = await api('/admin/pedidos/' + p.id + '/endereco', { method: 'PUT', body: b }); modSujo = false; fecharModal(false, true); toast(`Endereço salvo${r.taxa !== p.taxa ? ' · entrega ' + brl(r.taxa) + ' · total ' + brl(r.total) : ''}`); pollPedidos(); }
    catch (e) { $('#end-erro').textContent = e.message; }
  });
}
async function acrescentarItens(p) {
  const cat = await acao(() => api('/admin/catalogo')); if (!cat) return;
  const prods = cat.categorias.filter((c) => c.ativo).flatMap((c) => c.produtos.filter((x) => x.ativo && !x.esgotado));
  const linhas = [];
  const precoBase = (x) => (x.preco_promo > 0 ? x.preco_promo : x.preco);
  modal(`Acrescentar em ${esc(p.codigo)}`, `<div id="ac-linhas" class="lista"></div>
    <div class="busca" style="margin-top:10px"><input id="ac-q" placeholder="Buscar produto" autocomplete="off"></div><div class="lista" id="ac-lista" style="max-height:42vh;overflow:auto"></div>
    <p class="nota">${avisoAlterado(p)} Na cozinha, o que entrar agora aparece marcado com ➕.</p>`, '<button class="b p g" id="ac-salvar" disabled>Acrescentar</button>');
  const desenhar = () => {
    const tot = linhas.reduce((s, l) => s + l.preco * l.qtd, 0);
    $('#ac-linhas').innerHTML = linhas.length ? '<h3>Vai entrar</h3>' + linhas.map((l, i) => `<div class="row"><div class="tx"><b>${esc(l.nome)}</b><small>${brl(l.preco)} cada</small></div><button type="button" class="ico" data-i="${i}" data-d="-1">−</button><b>${l.qtd}</b><button type="button" class="ico" data-i="${i}" data-d="1">+</button></div>`).join('') : '';
    $('#ac-salvar').disabled = !linhas.length; $('#ac-salvar').textContent = linhas.length ? `Acrescentar · +${brl(tot)}` : 'Acrescentar';
  };
  const lista = () => { const q = ($('#ac-q').value || '').toLowerCase(); $('#ac-lista').innerHTML = prods.filter((x) => !q || x.nome.toLowerCase().includes(q)).slice(0, q ? 40 : 15).map((x) => `<div class="row clk" data-p="${x.id}"><div class="tx"><b>${esc(x.nome)}</b><small>${x.variacoes.length ? x.variacoes.map((v) => v.nome + ' ' + brl(v.preco)).join(' · ') : brl(precoBase(x))}</small></div><span class="ico">＋</span></div><div class="ac-op f" data-op="${x.id}" hidden></div>`).join('') || '<p class="vazio">Nada com esse nome.</p>'; };
  const opcoes = (x, el) => {
    el.innerHTML = `${x.variacoes.length ? `<label>Tamanho<select name="variacao">${x.variacoes.map((v) => `<option value="${v.id}" data-p="${v.preco}">${esc(v.nome)} · ${brl(v.preco)}</option>`).join('')}</select></label>` : ''}
      ${x.grupos.map((g) => `<div><b style="font-size:.85rem">${esc(g.nome)}${g.minimo ? ' (obrigatório)' : ''}</b>${g.opcoes.filter((o) => !o.esgotado).map((o) => `<label class="chk"><input type="${g.maximo > 1 ? 'checkbox' : 'radio'}" name="g-${g.id}" value="${o.id}" data-p="${o.preco_extra}">${esc(o.nome)}${o.preco_extra ? ' +' + brl(o.preco_extra) : ''}</label>`).join('')}</div>`).join('')}
      <button type="button" class="b s v" data-add="${x.id}">Pôr no pedido</button>`;
    el.hidden = false;
  };
  $('#ac-q').oninput = lista;
  $('#mod').onclick = (e) => {
    const d = e.target.closest('[data-d]');
    if (d) { const l = linhas[+d.dataset.i]; l.qtd = Math.max(0, Math.min(50, l.qtd + +d.dataset.d)); if (!l.qtd) linhas.splice(+d.dataset.i, 1); return desenhar(); }
    const add = e.target.closest('[data-add]');
    if (add) {
      const x = prods.find((y) => y.id === add.dataset.add), el = add.closest('.ac-op');
      for (const g of x.grupos) if (el.querySelectorAll(`[name="g-${g.id}"]:checked`).length < g.minimo) return toast('Escolha ' + g.nome, { ruim: true });
      const v = el.querySelector('[name="variacao"]')?.selectedOptions[0]; const ops = $$('input:checked', el);
      linhas.push({ produto_id: x.id, variacao_id: v?.value || null, opcoes: ops.map((o) => o.value), qtd: 1, preco: (v ? +v.dataset.p : precoBase(x)) + ops.reduce((s, o) => s + +o.dataset.p, 0), nome: x.nome + (v ? ' ' + v.textContent.split(' ·')[0] : '') + (ops.length ? ' (' + ops.map((o) => o.parentElement.textContent.trim().split(' +')[0]).join(', ') + ')' : '') });
      el.hidden = true; modSujo = true; return desenhar();
    }
    const r = e.target.closest('[data-p]');
    if (r && r.classList.contains('row')) {
      const x = prods.find((y) => y.id === r.dataset.p); if (!x) return;
      if (!x.variacoes.length && !x.grupos.length) { const l = linhas.find((y) => y.produto_id === x.id && !y.variacao_id && !y.opcoes.length); if (l) l.qtd++; else linhas.push({ produto_id: x.id, nome: x.nome, qtd: 1, preco: precoBase(x), opcoes: [] }); modSujo = true; return desenhar(); }
      const el = $(`[data-op="${x.id}"]`); if (el.hidden) opcoes(x, el); else el.hidden = true;
    }
  };
  $('#ac-salvar').onclick = () => acao(async () => {
    const r = await api('/admin/pedidos/' + p.id + '/itens', { method: 'POST', body: { itens: linhas.map((l) => ({ produto_id: l.produto_id, variacao_id: l.variacao_id || undefined, opcoes: l.opcoes, qtd: l.qtd })) } });
    modSujo = false; fecharModal(false, true); toast(`Acrescentado · total ${brl(r.total)}`); pollPedidos();
  });
  lista(); desenhar();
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

/* ---------- histórico (pedidos de outros dias) ---------- */
// #/historico/<de>/<ate>/<status>: o relatório e o fechamento abrem aqui já filtrado (24/11/2026, pedido do Luiz)
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diaSemana = (d) => SEMANA[new Date(d + 'T12:00:00Z').getUTCDay()];
const linkHist = (de, ate, status = '') => `#/historico/${de}/${ate}${status ? '/' + status : ''}`;
VIEWS.historico = { fn: async (args, tok) => {
  const hoje = hojeSP(), ontem = somar(hoje, -1), mes1 = hoje.slice(0, 8) + '01', mesAnt = somar(mes1, -1);
  const dia = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x : '';
  const de0 = dia(args[0]) || somar(hoje, -6), ate0 = dia(args[1]) || (args[0] && dia(args[0])) || hoje, st0 = ST[args[2]] ? args[2] : '';
  const pre = [['Hoje', hoje, hoje], ['Ontem', ontem, ontem], ['7 dias', somar(hoje, -6), hoje], ['30 dias', somar(hoje, -29), hoje], ['Este mês', mes1, hoje], ['Mês passado', mesAnt.slice(0, 8) + '01', mesAnt]];
  $('#app').innerHTML = `<h2>Pedidos de outros dias <span class="acoes">${dono() ? '<button class="b s" id="hcsv">⬇ CSV</button>' : ''}<a class="b s" href="#/pedidos">Hoje</a></span></h2>
    <form class="periodo" id="hf">${pre.map((x) => `<button type="button" class="b s" data-de="${x[1]}" data-ate="${x[2]}">${x[0]}</button>`).join('')}
      <input type="date" name="de" value="${de0}" aria-label="De"><input type="date" name="ate" value="${ate0}" aria-label="Até">
      <select name="status" aria-label="Situação"><option value="">Todos</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}" ${k === st0 ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <input name="q" placeholder="Nome, telefone ou código" style="flex:1;min-width:160px"><button class="b s m">Buscar</button></form>
    <div id="hres"></div><div id="cards"></div>`;
  const f = $('#hf');
  const buscar = () => acao(async () => {
    if (f.ate.value < f.de.value) f.ate.value = f.de.value;
    const q = new URLSearchParams(Object.entries(campo(f)).filter(([, v]) => v));
    const r = await api('/admin/pedidos?' + q); if (!vivo(tok)) return;
    history.replaceState(null, '', linkHist(f.de.value, f.ate.value, f.status.value));
    $$('[data-de]', f).forEach((b) => b.classList.toggle('m', b.dataset.de === f.de.value && b.dataset.ate === f.ate.value));
    const ps = r.pedidos, val = ps.filter((p) => p.status !== 'cancelado'), canc = ps.length - val.length;
    const fat = val.reduce((t, p) => t + Number(p.total), 0);
    $('#hres').innerHTML = ps.length ? `<div class="kpis"><div class="kpi"><small>Pedidos</small><b>${val.length}</b><span>${dataBr(f.de.value)}${f.ate.value !== f.de.value ? ' a ' + dataBr(f.ate.value) : ''}</span></div><div class="kpi"><small>Faturamento</small><b>${brl(fat)}</b><span>ticket ${brl(val.length ? fat / val.length : 0)}</span></div><div class="kpi"><small>Cancelados</small><b>${canc}</b>${canc ? `<span>${brl(ps.filter((p) => p.status === 'cancelado').reduce((t, p) => t + Number(p.total), 0))}</span>` : ''}</div></div>${r.limitado ? '<p class="msg">Mostrando só os 1.000 mais recentes: diminua o período para ver todos.</p>' : ''}` : '';
    if (!ps.length) { $('#cards').innerHTML = '<p class="vazio">Nenhum pedido nesse filtro.</p>'; return; }
    const dias = {};
    for (const p of ps) (dias[p.dia] ||= []).push(p);
    $('#cards').innerHTML = Object.entries(dias).map(([d, lista]) => {
      const v = lista.filter((p) => p.status !== 'cancelado'), c = lista.length - v.length;
      return `<section class="hist-dia"><h3>${diaSemana(d)}, ${dataBr(d)}<span class="sub">${v.length} pedido${v.length === 1 ? '' : 's'} · ${brl(v.reduce((t, p) => t + Number(p.total), 0))}${c ? ` · ${c} cancelado${c === 1 ? '' : 's'}` : ''}</span></h3><div class="cards">${lista.map((p) => cardPedido(p, { hist: true })).join('')}</div></section>`;
    }).join('');
  });
  f.onsubmit = (e) => { e.preventDefault(); buscar(); };
  f.onclick = (e) => { const b = e.target.closest('[data-de]'); if (b) { f.de.value = b.dataset.de; f.ate.value = b.dataset.ate; buscar(); } };
  f.status.onchange = buscar;
  const hc = $('#hcsv'); if (hc) hc.onclick = () => baixar(`/admin/relatorios.csv?de=${f.de.value}&ate=${f.ate.value}`, `pedidos-${f.de.value}-a-${f.ate.value}.csv`);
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
      <div class="tx"><b>${esc(p.nome)}${p.destaque ? ' ⭐' : ''}${p.ativo ? '' : ' <span class="tag">oculto</span>'}${p.dias ? ` <span class="tag">só ${p.dias.map((d) => DIAS_CURTOS[d].toLowerCase()).join(', ')}</span>` : ''}</b><small>${p.variacoes.length ? p.variacoes.map((v) => v.nome + ' ' + brl(v.preco)).join(' · ') : brl(p.preco_promo > 0 ? p.preco_promo : p.preco) + (p.preco_promo > 0 ? ' (de ' + brl(p.preco) + ')' : '')}${nOpEsg ? ` · <span style="color:var(--brasa)">${nOpEsg} opção(ões) esgotada(s)</span>` : ''}</small></div>
      ${S.ordenando && dono() ? `<button class="ico" data-mvp="${c.id}:${pi}:-1" aria-label="Subir">⬆️</button><button class="ico" data-mvp="${c.id}:${pi}:1" aria-label="Descer">⬇️</button>` : `<label class="sw brasa" title="Esgotou hoje"><input type="checkbox" data-esg="${p.id}" ${p.esgotado ? 'checked' : ''} aria-label="${esc(p.nome)} esgotado"><span>${p.esgotado ? 'Esgotado' : 'Tem'}</span></label>`}</div>`; }).join('') || '<p class="vazio" style="padding:10px">Sem produtos.</p>'}</div></div>`).join('') || '<p class="vazio">Nada encontrado.</p>';
  $('#cats').onchange = (e) => { const i = e.target.closest('[data-esg]'); if (!i) return; const span = i.nextElementSibling; span.textContent = i.checked ? 'Esgotado' : 'Tem'; acao(async () => { await api(`/admin/produtos/${i.dataset.esg}/esgotado`, { method: 'PATCH', body: { esgotado: i.checked } }); const p = S.cat.categorias.flatMap((c) => c.produtos).find((x) => x.id === i.dataset.esg); if (p) p.esgotado = i.checked ? 1 : 0; toast(i.checked ? 'Marcado como esgotado (volta amanhã)' : 'Voltou pro cardápio'); }, () => { i.checked = !i.checked; span.textContent = i.checked ? 'Esgotado' : 'Tem'; }); };
  $('#cats').onclick = (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.ecat) return formCategoria(b.dataset.ecat);
    if (b?.dataset.mv) { const [i, d] = b.dataset.mv.split(':').map(Number); const a = S.cat.categorias; const j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; desenharCat(); return acao(() => api('/admin/ordem', { method: 'PUT', body: { categorias: a.map((c) => c.id) } })); }
    if (b?.dataset.mvp) { const [cid, i, d] = b.dataset.mvp.split(':'); const c = S.cat.categorias.find((x) => x.id === cid); const a = c.produtos; const j = +i + +d; if (j < 0 || j >= a.length) return; [a[+i], a[j]] = [a[j], a[+i]]; desenharCat(); return acao(() => api('/admin/ordem', { method: 'PUT', body: { produtos: a.map((p) => p.id) } })); }
    if (b) return;
    if (e.target.closest('label.sw')) return; // a chave "esgotou hoje" não abre o produto (o onclick inline era barrado pelo CSP)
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
  const grupo = (g = { opcoes: [] }) => `<div class="bloco grupo" data-gid="${esc(g.id || '')}"><div class="lin" style="grid-template-columns:minmax(0,1fr) 64px 64px 44px;align-items:end"><label>Nome do grupo<input name="g_nome" placeholder="Ex.: Escolha a mistura" value="${esc(g.nome || '')}"></label><label title="Quantas o cliente é obrigado a escolher. 0 = pode pedir sem (aparece a opção &quot;Sem&quot;)">Mín.<input name="g_min" inputmode="numeric" value="${g.minimo ?? 0}"></label><label title="Quantas o cliente pode escolher no máximo">Máx.<input name="g_max" inputmode="numeric" value="${g.maximo ?? 1}"></label><button type="button" class="rm rmg" aria-label="Tirar grupo">×</button></div><div class="ops">${g.opcoes.map(linOp).join('')}</div><button type="button" class="b s add addop">+ opção</button></div>`;
  modal(`${id && !copia ? 'Editar' : 'Novo'} produto`, `<form class="f" id="fp">
    <label>Nome<input name="nome" value="${esc(p.nome)}" required></label>
    <label>Descrição<textarea name="descricao" rows="2">${esc(p.descricao || '')}</textarea></label>
    <div class="l3"><label>Preço<input name="preco" inputmode="decimal" value="${moeda(p.preco)}" required placeholder="12,50"></label><label>Promoção<input name="preco_promo" inputmode="decimal" value="${p.preco_promo ? moeda(p.preco_promo) : ''}" placeholder="opcional"></label><label>Etiqueta<input name="tag" value="${esc(p.tag || '')}" placeholder="Mais pedida"></label></div>
    <label>Categoria<select name="categoria_id">${S.cat.categorias.map((c) => `<option value="${c.id}" ${c.id === p.categoria_id ? 'selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
    <label>Foto <small style="font-weight:400">(reduzida no aparelho antes de subir)</small><input type="file" accept="image/*" id="foto"><input type="hidden" name="foto_url" value="${esc(p.foto_url || '')}"></label>
    <div id="prev" style="display:flex;gap:8px;align-items:center">${p.foto_url ? `<img src="${esc(p.foto_url)}" style="width:96px;height:96px;object-fit:cover;border-radius:12px"><button type="button" class="b s" id="rmfoto">Remover foto</button>` : ''}</div>
    <div class="l2"><label class="chk"><input type="checkbox" name="ativo" ${p.ativo ? 'checked' : ''}>Visível</label><label class="chk"><input type="checkbox" name="destaque" ${p.destaque ? 'checked' : ''}>Destaque ⭐</label></div>
    <label class="chk"><input type="checkbox" name="foto_ilustrativa" ${p.foto_ilustrativa ? 'checked' : ''}>Foto feita por IA: mostrar "imagem ilustrativa" no cardápio (obrigatório para foto que não é do prato de verdade)</label>
    <fieldset class="dias-venda"><legend>Dias à venda <small>(desmarque os dias em que não sai; ex.: kit feijoada só quarta e sábado)</small></legend><div class="dias-chk">${DIAS_CURTOS.map((d, i) => `<label class="chk"><input type="checkbox" data-dia="${i}" ${!p.dias || p.dias.includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</div></fieldset>
    <h3>Tamanhos / variações <small style="font-weight:400;letter-spacing:0;text-transform:none">(se tiver, o preço vem daqui)</small></h3><div class="bloco" id="vars">${p.variacoes.map(linVar).join('')}<button type="button" class="b s add" id="addvar">+ tamanho</button></div>
    <h3>Grupos de opções <small style="font-weight:400;letter-spacing:0;text-transform:none">(sabor, ponto da carne, adicionais)</small></h3><p class="dica" style="margin:0 0 .5em;font-size:.82rem;opacity:.8"><b>Mín.</b> 1 = o cliente é obrigado a escolher (com 0 aparece a opção "Sem", já marcada). <b>Máx.</b> = quantas ele pode marcar (2 na marmita de duas misturas).</p><div id="grupos">${p.grupos.map(grupo).join('')}</div><button type="button" class="b s" id="addgrupo">+ grupo de opções</button>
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
    const b = campo(f); b.ativo = !!b.ativo; b.destaque = !!b.destaque; b.foto_ilustrativa = !!b.foto_ilustrativa;
    b.dias = $$('[data-dia]', f).filter((i) => i.checked).map((i) => +i.dataset.dia);
    if (!b.dias.length) { $('#fpe').textContent = 'Marque pelo menos um dia à venda (ou deixe o produto oculto).'; return; }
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
/** Relatório: por que os pedidos foram cancelados (motivo, etapa, quem) e a lista com o detalhe. */
function secaoCancel(r) {
  const c = r.cancel, n = r.cancelamentos.length;
  if (!n) return '<div class="graf"><h3>Cancelamentos</h3><p class="vazio" style="padding:8px">Nenhum cancelamento no período.</p></div>';
  const pct = (x) => Math.round(x.pedidos / n * 100);
  const barras = (lista) => `<table class="cancel-res">${lista.map((x) => `<tr><td>${esc(x.nome)}<div class="barra"><i style="width:${pct(x)}%"></i></div></td><td class="n">${x.pedidos} <small>(${pct(x)}%)</small></td><td class="n">${brl(x.valor)}</td></tr>`).join('')}</table>`;
  const tempo = (m) => m == null ? '' : m < 60 ? m + ' min' : Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0');
  return `<div class="graf" id="cancelamentos"><h3>Cancelamentos · ${n} pedidos · ${brl(c.valor)} <a class="sub" href="${linkHist(r.de, r.ate, 'cancelado')}">ver os pedidos</a></h3>
    <div class="g2"><div><h4>Por motivo</h4>${barras(c.por_motivo)}</div><div><h4>Em que etapa estava</h4>${barras(c.por_etapa)}<h4>Quem cancelou</h4>${barras(c.por_quem)}</div></div>
    <h4>Pedido por pedido</h4><div class="rolar"><table><tr><th>Pedido</th><th>Motivo</th><th>Etapa</th><th>Quem</th><th class="n">Depois de</th><th class="n">Total</th></tr>${r.cancelamentos.slice().reverse().map((x) => `<tr><td>${esc(x.codigo)}<br><small>${dataBr(x.dia)} · ${esc(x.nome || '')}</small></td><td><b>${esc(x.tipo_nome)}</b>${x.motivo && x.motivo !== x.tipo_nome ? '<br><small>' + esc(x.motivo) + '</small>' : ''}</td><td>${esc(x.etapa_nome || '—')}</td><td>${esc(x.por || '—')}</td><td class="n">${tempo(x.minutos)}</td><td class="n">${brl(x.total)}</td></tr>`).join('')}</table></div></div>`;
}
VIEWS.relatorios = { dono: 1, fn: async (_, tok) => {
  const hoje = hojeSP();
  const pre = [['Hoje', hoje, hoje], ['7 dias', somar(hoje, -6), hoje], ['30 dias', somar(hoje, -29), hoje], ['Este mês', hoje.slice(0, 8) + '01', hoje], ['Mês passado', somar(hoje.slice(0, 8) + '01', -1).slice(0, 8) + '01', somar(hoje.slice(0, 8) + '01', -1)]];
  $('#app').innerHTML = `<h2>Relatórios <span class="acoes"><a class="b s" id="verpedidos" href="#/historico">🗂️ Ver os pedidos</a><button class="b s" id="csv">⬇ CSV</button></span></h2><form class="periodo" id="pf">${pre.map((p) => `<button type="button" class="b s" data-de="${p[1]}" data-ate="${p[2]}">${p[0]}</button>`).join('')}<input type="date" name="de" value="${somar(hoje, -29)}"><input type="date" name="ate" value="${hoje}"><button class="b s m">Ver</button></form><div id="rel"></div>`;
  const ver = () => acao(async () => {
    const de = $('#pf').de.value, ate = $('#pf').ate.value;
    $('#csv').onclick = () => baixar(`/admin/relatorios.csv?de=${de}&ate=${ate}`, `pedidos-${de}-a-${ate}.csv`);
    $('#verpedidos').href = linkHist(de, ate);
    const [r] = await Promise.all([api(`/admin/relatorios?de=${de}&ate=${ate}`), carregarChart()]);
    if (!vivo(tok)) return;
    const d = (a, b, fmt = num) => { if (!b) return ''; const v = Math.round((a - b) / b * 100); return `<span class="${v >= 0 ? 'up' : 'dn'}">${v >= 0 ? '▲' : '▼'} ${Math.abs(v)}% <small style="opacity:.7">vs ${fmt(b)}</small></span>`; };
    const tab = (lista) => lista.length ? `<table><tr><th></th><th class="n">Pedidos</th><th class="n">Faturamento</th></tr>${lista.map((x) => `<tr><td>${esc(x.nome)}</td><td class="n">${x.pedidos}</td><td class="n">${brl(x.faturamento)}</td></tr>`).join('')}</table>` : '<p class="vazio" style="padding:8px">Sem dados.</p>';
    $('#rel').innerHTML = `<div class="kpis"><div class="kpi"><small>Pedidos</small><b>${r.totais.pedidos}</b>${d(r.totais.pedidos, r.anterior.pedidos)}</div><div class="kpi"><small>Faturamento</small><b>${brl(r.totais.faturamento)}</b>${d(r.totais.faturamento, r.anterior.faturamento, brl)}</div><div class="kpi"><small>Ticket médio</small><b>${brl(r.totais.ticket)}</b>${d(r.totais.ticket, r.anterior.ticket, brl)}</div><div class="kpi"><small>Cancelados</small><b>${r.totais.cancelados}</b><span>${r.totais.pedidos + r.totais.cancelados ? Math.round(r.totais.cancelados / (r.totais.pedidos + r.totais.cancelados) * 100) : 0}% dos pedidos${r.cancel.valor ? ' · ' + brl(r.cancel.valor) + ' perdidos' : ''}</span></div></div>
      <div class="kpis" style="margin-top:10px"><div class="kpi"><small>Clientes</small><b>${r.clientes.total}</b><span>${r.clientes.novos} novos · ${r.clientes.recorrentes} voltaram</span></div><div class="kpi"><small>Taxas de entrega</small><b>${brl(r.totais.taxas)}</b></div><div class="kpi"><small>Descontos</small><b>${brl(r.totais.descontos)}</b></div><div class="kpi"><small>Período anterior</small><b>${r.anterior.pedidos}</b><span>${brl(r.anterior.faturamento)}</span></div></div>
      <div class="graf"><h3>Pedidos por dia <small class="sub">toque num dia para ver os pedidos</small></h3><canvas id="g-dia" height="110"></canvas></div>
      <div class="g2"><div class="graf"><h3>Horário de pico</h3><canvas id="g-hora" height="160"></canvas></div><div class="graf"><h3>De onde vêm os pedidos</h3><canvas id="g-orig" height="160"></canvas></div></div>
      <div class="g2"><div class="graf"><h3>Mais vendidos</h3><canvas id="g-prod" height="${Math.max(160, r.produtos.length * 22)}"></canvas></div><div class="graf"><h3>Por canal</h3>${tab(r.por_origem)}<h3>Entrega × retirada × mesa</h3>${tab(r.por_modo)}</div></div>
      <div class="g2"><div class="graf"><h3>Pagamento</h3>${tab(r.por_pagamento)}<h3>Bairros</h3>${tab(r.por_bairro)}${r.por_entregador.length ? '<h3>Entregadores</h3>' + tab(r.por_entregador) : ''}</div><div class="graf"><h3>Cupons</h3>${tab(r.cupons)}</div></div>
      ${secaoCancel(r)}`;
    if (!window.Chart) { $$('canvas').forEach((c) => c.replaceWith(Object.assign(document.createElement('p'), { className: 'vazio', textContent: 'Gráfico indisponível sem internet.' }))); return; }
    Chart.defaults.font.family = 'Work Sans, system-ui, sans-serif'; Chart.defaults.color = '#3E2718';
    const mk = (id, cfg) => S.graficos.push(new Chart($('#' + id), cfg));
    mk('g-dia', { type: 'bar', data: { labels: r.por_dia.map((x) => dataBr(x.dia).slice(0, 5)), datasets: [{ label: 'Pedidos', data: r.por_dia.map((x) => x.pedidos), backgroundColor: '#C62B3A', borderRadius: 6 }, { label: 'Faturamento (R$)', data: r.por_dia.map((x) => x.faturamento), type: 'line', borderColor: '#D4A43A', backgroundColor: '#D4A43A', yAxisID: 'y2', tension: .3 }] }, options: { responsive: true, interaction: { mode: 'index', intersect: false }, onClick: (_, el) => { const x = el[0] && r.por_dia[el[0].index]; if (x) location.hash = linkHist(x.dia, x.dia); }, onHover: (e, el) => { e.native.target.style.cursor = el.length ? 'pointer' : ''; }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } }, y2: { position: 'right', beginAtZero: true, grid: { display: false } } } } });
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
  $('#app').innerHTML = `<h2>Fechar o dia <span class="acoes"><input type="date" id="fdia" value="${hoje}" class="b s" style="font-size:16px"><a class="b s" id="fver" href="#/historico">🗂️ Pedidos do dia</a><button class="b s" id="fimp">🖨️</button><button class="b s" id="fshare">📤</button></span></h2><div id="fech"></div>`;
  const ver = () => acao(async () => {
    const f = await api('/admin/fechamento?dia=' + $('#fdia').value); if (!vivo(tok)) return;
    $('#fver').href = linkHist(f.dia, f.dia);
    const tab = (lista, cols) => lista.length ? `<table><tr>${cols.map((c) => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr>${lista.map((x) => `<tr>${cols.map((c) => `<td class="${c[2] || ''}">${c[1](x)}</td>`).join('')}</tr>`).join('')}</table>` : '<p class="vazio" style="padding:8px">Nada.</p>';
    $('#fech').innerHTML = `<div class="kpis"><div class="kpi"><small>Pedidos</small><b>${f.pedidos}</b><span>${f.abertos ? f.abertos + ' ainda em aberto' : 'todos concluídos'}</span></div><div class="kpi"><small>Faturamento</small><b>${brl(f.faturamento)}</b><span>ticket ${brl(f.ticket)}</span></div><div class="kpi"><small>Dinheiro</small><b>${brl(f.dinheiro.total)}</b><span>${f.dinheiro.pedidos} pedidos · troco dado ${brl(f.dinheiro.troco)}</span></div><div class="kpi"><small>Cancelados</small><b>${f.cancelados}</b></div></div>
      <div class="g2"><div class="graf"><h3>Por pagamento</h3>${tab(f.por_pagamento, [['', (x) => esc(x.nome)], ['Pedidos', (x) => x.pedidos, 'n'], ['Total', (x) => brl(x.faturamento), 'n']])}<h3>Por modo</h3>${tab(f.por_modo, [['', (x) => esc(x.nome)], ['Pedidos', (x) => x.pedidos, 'n'], ['Total', (x) => brl(x.faturamento), 'n']])}</div>
      <div class="graf"><h3>Entregadores</h3>${tab(f.entregadores, [['', (x) => esc(x.nome)], ['Entregas', (x) => x.entregas, 'n'], ['Taxas', (x) => brl(x.taxas), 'n'], ['Dinheiro', (x) => brl(x.dinheiro), 'n']])}<h3>Canais</h3>${tab(f.por_origem, [['', (x) => esc(x.nome)], ['Pedidos', (x) => x.pedidos, 'n'], ['Total', (x) => brl(x.faturamento), 'n']])}</div></div>
      <div class="graf"><h3>Outros</h3><table><tr><td>Taxas de entrega</td><td class="n">${brl(f.taxas)}</td></tr><tr><td>Descontos (cupons)</td><td class="n">${brl(f.descontos)}</td></tr><tr><td>Clube: resgates</td><td class="n">${f.clube.resgates}</td></tr><tr><td>Brindes</td><td class="n">${f.clube.brindes}</td></tr></table>
      ${f.cancelamentos.length ? '<h3>Cancelados por motivo</h3>' + tab(f.cancel.por_motivo, [['', (x) => esc(x.nome)], ['Pedidos', (x) => x.pedidos, 'n'], ['Valor', (x) => brl(x.valor), 'n']]) + '<h3>Cancelados</h3>' + tab(f.cancelamentos, [['', (x) => esc(x.codigo)], ['Motivo', (x) => `<b>${esc(x.tipo_nome)}</b>${x.motivo && x.motivo !== x.tipo_nome ? '<br><small>' + esc(x.motivo) + '</small>' : ''}`], ['Quem', (x) => esc(x.por || '—')], ['Total', (x) => brl(x.total), 'n']]) : ''}</div>`;
    const txt = () => [`FECHAMENTO ${dataBr(f.dia)}`, `Pedidos: ${f.pedidos} (${f.cancelados} cancelados${f.cancel.por_motivo.length ? ': ' + f.cancel.por_motivo.map((x) => `${x.nome} ${x.pedidos}`).join(', ') : ''})`, `Faturamento: ${brl(f.faturamento)} · ticket ${brl(f.ticket)}`, '', 'POR PAGAMENTO', ...f.por_pagamento.map((x) => `${x.nome}: ${x.pedidos} · ${brl(x.faturamento)}`), `Dinheiro em caixa: ${brl(f.dinheiro.total)} (troco dado ${brl(f.dinheiro.troco)})`, '', 'ENTREGADORES', ...f.entregadores.map((x) => `${x.nome}: ${x.entregas} entregas · taxas ${brl(x.taxas)} · dinheiro ${brl(x.dinheiro)}`), '', `Taxas: ${brl(f.taxas)} · Descontos: ${brl(f.descontos)} · Resgates do clube: ${f.clube.resgates}`].join('\n');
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
      <label>Endereço<input name="endereco" value="${esc(c.loja.endereco)}"></label><label>Chave Pix (o cliente vê ao escolher Pix)<input name="pix" value="${esc(c.loja.pix || '')}"></label><label>Nome de quem recebe o Pix (como sai no comprovante; a IA confere)<input name="pix_titular" value="${esc(c.loja.pix_titular || '')}" placeholder="Ex.: Fulano de Tal"></label>
      <label>Aviso no topo do cardápio<input name="aviso" value="${esc(c.loja.aviso || '')}" placeholder="Ex.: Hoje sem entrega na Tortuga"></label>
      <div class="l3"><label>Tempo entrega (min)<input name="tempo_entrega" inputmode="numeric" value="${c.loja.tempo_entrega}"></label><label>Tempo retirada (min)<input name="tempo_retirada" inputmode="numeric" value="${c.loja.tempo_retirada}"></label><label>Pedido mínimo (R$)<input name="pedido_minimo" inputmode="decimal" value="${moeda(c.loja.pedido_minimo)}"></label></div>
      <label>Entregadores (um por linha)<textarea name="entregadores" rows="2" placeholder="João\nMaria">${esc((c.loja.entregadores || []).join('\n'))}</textarea></label>
      <label class="chk"><input type="checkbox" name="imprimir_ao_aceitar" ${c.loja.imprimir_ao_aceitar ? 'checked' : ''}>Imprimir automaticamente ao aceitar</label>
      <label class="chk"><input type="checkbox" name="demonstrativo" ${c.loja.demonstrativo ? 'checked' : ''}>Mostrar faixa "cardápio demonstrativo" (tirar quando os preços estiverem validados)</label>`)}
    ${sec('horarios', 'Horários', `<div class="hor">${DIAS.map((n, i) => { const ts = c.horarios[i] || []; return `<div class="dia" data-dia="${i}"><b>${n}</b><div><div class="turnos">${ts.map(turno).join('')}</div>${ts.length ? '' : '<small style="opacity:.7">Fechado</small>'}<button type="button" class="b s addt" style="margin-top:6px">+ turno</button></div></div>`; }).join('')}</div><small style="opacity:.75">Sem turno = fechado. Turno que passa da meia-noite (ex.: 18:00–01:00) funciona.</small>`, 'quando a loja recebe pedidos')}
    ${sec('pag', 'Pagamento e modos', `<div>${PAG.map((p) => `<label class="chk" style="display:inline-flex;margin-right:14px"><input type="checkbox" name="pag" value="${p}" ${c.loja.pagamentos.includes(p) ? 'checked' : ''}>${p}</label>`).join('')}</div>
      <div>${[['entrega', 'Entrega'], ['retirada', 'Retirada'], ['mesa', 'Mesa (QR)']].map(([k, n]) => `<label class="chk" style="display:inline-flex;margin-right:14px"><input type="checkbox" name="modo" value="${k}" ${c.loja.modos.includes(k) ? 'checked' : ''}>${n}</label>`).join('')}</div>
      <label class="chk"><input type="checkbox" name="pix_antecipado" ${c.loja.pix_antecipado ? 'checked' : ''}>Pix antecipado: pedido de entrega ou retirada pago por Pix só vai pra cozinha depois do comprovante</label>
      <p class="nota">Ligado: o cliente recebe no WhatsApp o total e a chave Pix (a da seção Loja${c.loja.pix ? '' : ', <b>que ainda está vazia</b>'}), manda o comprovante, o pedido ganha o selo "Comprovante do Pix chegou" e a equipe aceita depois de conferir no banco. Pedido de mesa paga no salão.</p>`)}
    ${(() => { const E = c.entrega, fx = [...E.faixas, {}, {}, {}].slice(0, 3); return sec('entrega', 'Taxa de entrega por distância', `<label class="chk"><input type="checkbox" name="por_distancia" ${E.por_distancia ? 'checked' : ''}>Calcular a taxa pela distância: o cliente coloca o CEP no cardápio</label>
      <p class="nota">Faixas em ordem: até tantos km, tal taxa. Depois da última faixa vale a taxa de cima. Quem não sabe o CEP escolhe o bairro na lista (seção Bairros) ou "meu bairro não está aqui", e aí a taxa é definida ao aceitar.</p>
      ${fx.map((f, i) => `<div class="l2"><label>Até (km)<input name="fx_km_${i}" inputmode="decimal" value="${f.ate_km != null ? String(f.ate_km).replace('.', ',') : ''}"></label><label>Taxa (R$)<input name="fx_taxa_${i}" inputmode="decimal" value="${f.taxa != null ? moeda(f.taxa) : ''}"></label></div>`).join('')}
      <div class="l3"><label>Acima da última faixa (R$)<input name="taxa_acima" inputmode="decimal" value="${moeda(E.taxa_acima)}"></label><label>Distância máxima (km; 0 = sem limite)<input name="raio_max_km" inputmode="decimal" value="${String(E.raio_max_km).replace('.', ',')}"></label><label>Cidades atendidas<input name="cidades" value="${esc((E.cidades || []).join(', '))}"></label></div>
      <div class="l2"><label>Restaurante: latitude<input name="lat" inputmode="decimal" value="${E.origem.lat}"></label><label>Longitude<input name="lng" inputmode="decimal" value="${E.origem.lng}"></label></div>
      <p class="nota"><a href="https://www.google.com/maps?q=${E.origem.lat},${E.origem.lng}" target="_blank" rel="noopener">Conferir o ponto no mapa</a>. Se não estiver em cima do restaurante: no Google Maps, toque e segure no restaurante e copie os dois números que aparecem (latitude, longitude).</p>
      <div class="l2"><label>Testar um CEP<input name="cep_teste" inputmode="numeric" placeholder="11441-080"></label><button type="button" class="b s" id="testar-cep" style="align-self:end">Calcular</button></div><p class="msg" id="cep-teste-msg"></p>`, 'pelo CEP'); })()}
    ${sec('bairros', 'Bairros (para quem não sabe o CEP)', `<div class="bloco" id="bairros">${bairros.map((b) => `<div class="lin" data-bid="${b.id}" style="grid-template-columns:minmax(0,1fr) 80px 56px 44px"><input name="b_nome" value="${esc(b.nome)}"><input name="b_taxa" inputmode="decimal" value="${moeda(b.taxa)}"><label class="sw"><input type="checkbox" name="b_ativo" ${b.ativo ? 'checked' : ''} aria-label="ativo"></label><button type="button" class="rm" aria-label="Tirar">×</button></div>`).join('')}<button type="button" class="b s add" id="addb">+ bairro</button></div>`, 'desligue um bairro sem apagar')}
    ${sec('msgs', 'Mensagens no WhatsApp', `<small style="opacity:.75">Pode usar: {nome} {codigo} {itens} {total} {modo} {pagamento} {tempo} {loja} {motivo} {link}</small>
      ${[['recebido', 'Pedido recebido (no ato, sem dados do pedido)'], ['confirmacao', 'Confirmação ao aceitar'], ['saiu_entrega', 'Saiu para entrega'], ['pronto_retirada', 'Pronto para retirar'], ['servido', 'Servido na mesa'], ['cancelado', 'Cancelado'], ['alterado', 'Pedido alterado (endereço ou item a mais, depois de aceito)']].map(([k, n]) => `<div><div style="display:flex;justify-content:space-between;align-items:center;font-size:.82rem;font-weight:600">${n}<label class="sw"><input type="checkbox" name="env.${k}" ${c.mensagens.enviar[k] !== false ? 'checked' : ''}>enviar</label></div><textarea name="msg.${k}" rows="3" aria-label="${n}">${esc(c.mensagens[k])}</textarea></div>`).join('')}
      <div><div style="font-size:.82rem;font-weight:600">Pedido recebido com Pix antecipado (no lugar do "Pedido recebido", que liga e desliga os dois)</div><textarea name="msg.recebido_pix" rows="4" aria-label="Pedido recebido com Pix antecipado">${esc(c.mensagens.recebido_pix || '')}</textarea><small style="opacity:.75">{pix} vira o valor e o pedido do comprovante; a chave Pix vai logo depois, numa mensagem só dela (fácil de copiar).</small></div>`, 'só valem com o envio automático ligado')}
    ${sec('clube', 'Clube Trem Bão', `<label class="chk"><input type="checkbox" name="ativo" ${c.clube.ativo ? 'checked' : ''}>Ativo</label><div class="l2"><label>Pedidos para ganhar<input name="meta" inputmode="numeric" value="${c.clube.meta}"></label><label>Prêmio<input name="premio" value="${esc(c.clube.premio)}"></label></div><label>Texto no cardápio<input name="texto" value="${esc(c.clube.texto)}"></label>`)}
    ${sec('qr', 'Link do cardápio nos QR codes', `<label>URL base (deixe vazio para usar este endereço)<input name="url_cardapio" value="${esc(c.loja.url_cardapio || '')}" placeholder="https://restaurantemineirao.com.br/cardapio/"></label><small style="opacity:.75">Mude antes de imprimir os QR das mesas: depois de plastificado não dá para trocar.</small>`)}`;
  $('#app').onclick = (e) => {
    if (e.target.classList.contains('addt')) { const dia = e.target.closest('.dia'); dia.querySelector('.turnos').insertAdjacentHTML('beforeend', turno()); dia.querySelector('small')?.remove(); }
    else if (e.target.classList.contains('rm')) e.target.closest('.turno, .lin')?.remove();
    else if (e.target.id === 'testar-cep') {
      // usa a configuração SALVA (salve antes de testar uma mudança)
      const m = $('#cep-teste-msg'), d = String(e.target.closest('form').elements.cep_teste.value).replace(/\D/g, '');
      m.className = 'msg'; m.textContent = 'Calculando…';
      api('/entrega/cep/' + d).then((j) => {
        m.className = j.ok && !j.fora_da_area ? 'msg bom' : 'msg ruim';
        m.textContent = !j.ok ? j.erro : j.fora_da_area ? j.motivo_fora : `${[j.rua, j.bairro, j.cidade].filter(Boolean).join(' · ')} ${j.km != null ? ' · ~' + String(j.km).replace('.', ',') + ' km' : ''} · taxa ${j.taxa ? 'R$ ' + moeda(j.taxa) : 'grátis'}${j.nivel === 'bairro' ? ' (ponto do bairro, não da rua)' : j.nivel === 'lista' ? ' (mapa fora do ar: taxa do bairro da lista)' : ''}`;
      }).catch((err) => { m.className = 'msg ruim'; m.textContent = err?.message || 'Não deu para consultar agora'; });
    }
    else if (e.target.id === 'addb') e.target.insertAdjacentHTML('beforebegin', '<div class="lin" style="grid-template-columns:minmax(0,1fr) 80px 56px 44px"><input name="b_nome" placeholder="Bairro"><input name="b_taxa" inputmode="decimal" placeholder="R$"><label class="sw"><input type="checkbox" name="b_ativo" checked aria-label="ativo"></label><button type="button" class="rm" aria-label="Tirar">×</button></div>');
  };
  $('#app').onsubmit = (e) => {
    e.preventDefault();
    const f = e.target, id = f.dataset.sec, msg = f.querySelector('.msg'), v = (n) => f.elements[n]?.value;
    acao(async () => {
      let body = {};
      if (id === 'loja') body = { loja: { nome: v('nome'), telefone: v('telefone').replace(/\D/g, ''), endereco: v('endereco'), pix: v('pix'), pix_titular: v('pix_titular'), aviso: v('aviso'), tempo_entrega: +v('tempo_entrega'), tempo_retirada: +v('tempo_retirada'), pedido_minimo: parseBRL(v('pedido_minimo')) || 0, entregadores: v('entregadores').split('\n').map((s) => s.trim()).filter(Boolean), imprimir_ao_aceitar: f.elements.imprimir_ao_aceitar.checked, demonstrativo: f.elements.demonstrativo.checked } };
      if (id === 'horarios') { const horarios = {}; $$('.dia', f).forEach((d) => { horarios[d.dataset.dia] = $$('.turno', d).map((t) => [t.querySelector('[name=abre]').value, t.querySelector('[name=fecha]').value]).filter((t) => t[0] && t[1]); }); body = { horarios }; }
      if (id === 'pag') body = { loja: { pagamentos: $$('[name=pag]:checked', f).map((x) => x.value), modos: $$('[name=modo]:checked', f).map((x) => x.value), pix_antecipado: f.elements.pix_antecipado.checked } };
      if (id === 'bairros') { await api('/admin/bairros', { method: 'PUT', body: $$('#bairros .lin').map((l) => ({ id: l.dataset.bid || '', nome: l.querySelector('[name=b_nome]').value, taxa: parseBRL(l.querySelector('[name=b_taxa]').value) || 0, ativo: l.querySelector('[name=b_ativo]').checked })) }); msg.className = 'msg bom'; msg.textContent = 'Bairros salvos ✅'; return; }
      if (id === 'msgs') body = { mensagens: { ...Object.fromEntries(['recebido', 'recebido_pix', 'confirmacao', 'saiu_entrega', 'pronto_retirada', 'servido', 'cancelado', 'alterado'].map((k) => [k, v('msg.' + k)])), enviar: Object.fromEntries(['recebido', 'confirmacao', 'saiu_entrega', 'pronto_retirada', 'servido', 'cancelado', 'alterado'].map((k) => [k, f.elements['env.' + k].checked])) } };
      if (id === 'clube') body = { clube: { ativo: f.elements.ativo.checked, meta: +v('meta'), premio: v('premio'), texto: v('texto') } };
      if (id === 'qr') body = { loja: { url_cardapio: v('url_cardapio').trim() } };
      if (id === 'entrega') {
        const faixas = [0, 1, 2].map((i) => ({ ate_km: parseBRL(v('fx_km_' + i)), taxa: parseBRL(v('fx_taxa_' + i)) })).filter((x) => x.ate_km > 0 && x.taxa != null);
        body = { entrega: { por_distancia: f.elements.por_distancia.checked, faixas, taxa_acima: parseBRL(v('taxa_acima')) ?? 0, raio_max_km: parseBRL(v('raio_max_km')) ?? 0,
          cidades: v('cidades').split(',').map((x) => x.trim()).filter(Boolean), origem: { lat: Number(String(v('lat')).replace(',', '.')), lng: Number(String(v('lng')).replace(',', '.')) } } };
      }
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

/* ---------- Avisos da equipe no WhatsApp (só a dona; api/avisos.js) ---------- */
VIEWS.avisos = { dono: 1, fn: async (_, tok) => {
  const r = await api('/admin/avisos'); if (!vivo(tok)) return;
  const a = r.avisos;
  const EST = { pendente: '⏳ na fila', enviando: '📤 enviando', enviado: '✅ enviado', falhou: '⚠️ não saiu', descartado: '🗑️ descartado (velho)' };
  $('#app').innerHTML = `<h2>📣 Avisos da equipe no WhatsApp</h2>
    <div class="aviso-ia">Os avisos saem pelo <b>número do restaurante</b> para <b>um grupo</b> da equipe, nunca para pessoas uma a uma (mandar para pessoas pelo número de atendimento já fez outro cliente nosso ter o número banido). Repetição em 30 min vira um aviso só e há um teto por hora.</div>
    ${r.whatsapp ? '' : '<div class="aviso-ia ruim">O WhatsApp do restaurante não está ligado no servidor: os avisos não têm por onde sair.</div>'}
    <div class="estado-ia ${a.ativo ? 'on' : 'off'}"><b>${a.ativo ? '🟢 Ligados' : '⚪ Desligados'}</b><p>${a.grupo_jid ? `Grupo: <b>${esc(a.grupo_nome || a.grupo_jid)}</b>` : 'Nenhum grupo escolhido ainda.'}</p>
      <div class="acoes-form">${a.ativo ? '<button class="b" id="av-off">Desligar</button>' : `<button class="b p" id="av-on" ${a.grupo_jid ? '' : 'disabled'}>Ligar os avisos</button>`}${a.grupo_jid ? '<button class="b" id="av-teste">🧪 Mandar um teste</button>' : ''}</div></div>
    <div class="graf"><h3>Grupo</h3><p class="nota">Crie um grupo novo com a equipe pelo número do restaurante, ou escolha um em que ele já está.</p>
      <div class="acoes-form"><button class="b" id="av-escolher">Escolher grupo</button><button class="b" id="av-criar">Criar grupo</button>${a.grupo_jid ? '<button class="b" id="av-convite">🔗 Link de convite</button>' : ''}</div><div id="av-grupos" class="lista" style="margin-top:8px"></div></div>
    <form class="graf f" id="av-f"><h3>O que avisar</h3>
      ${Object.entries(r.tipos).map(([k, n]) => `<label class="chk"><input type="checkbox" name="t.${k}" ${a.tipos[k] !== false ? 'checked' : ''}>${esc(n)}</label>`).join('')}
      <div class="l2"><label>Pedido parado: avisar depois de (min)<input name="parado_min" inputmode="numeric" value="${a.parado_min}"></label><label>Teto de avisos por hora<input name="teto_hora" inputmode="numeric" value="${a.teto_hora}"></label></div>
      <button class="b s">Salvar</button></form>
    <div class="graf"><h3>Últimos avisos</h3><div class="lista">${r.ultimos.map((x) => `<div class="row"><div class="tx"><b>${esc(EST[x.estado] || x.estado)} · ${esc(quando(x.criado_em))}</b><small style="white-space:pre-wrap">${esc(x.texto.replace(/\n*\{painel\}\S*/g, ''))}${x.erro ? ` <span class="ruim">(${esc(x.erro)})</span>` : ''}</small></div></div>`).join('') || '<p class="vazio">Nenhum aviso ainda.</p>'}</div></div>`;
  const salvar = async (body, msg) => { await api('/admin/avisos', { method: 'PUT', body }); toast(msg); VIEWS.avisos.fn(_, tok); };
  const on = $('#av-on'); if (on) on.onclick = () => armar(on, 'Confirmar: ligar os avisos no grupo?', () => acao(() => salvar({ ativo: true }, 'Avisos ligados')));
  const off = $('#av-off'); if (off) off.onclick = () => acao(() => salvar({ ativo: false }, 'Avisos desligados'));
  const te = $('#av-teste'); if (te) te.onclick = () => acao(async () => { te.disabled = true; await api('/admin/avisos/teste', { method: 'POST', body: {} }); toast('Teste enviado: confira no grupo'); te.disabled = false; });
  $('#av-escolher').onclick = () => acao(async () => {
    $('#av-grupos').innerHTML = '<div class="skel"></div>';
    const gs = await api('/admin/avisos/grupos');
    $('#av-grupos').innerHTML = gs.map((g) => `<button class="row clk" data-jid="${esc(g.jid)}" data-nome="${esc(g.nome)}"><span class="emo">👥</span><div class="tx"><b>${esc(g.nome)}</b><small>${g.membros ? g.membros + ' pessoas' : ''}</small></div>${g.jid === a.grupo_jid ? '<span class="tag ok">escolhido</span>' : ''}</button>`).join('') || '<p class="vazio">O número não está em nenhum grupo. Use "Criar grupo".</p>';
    $$('#av-grupos [data-jid]').forEach((b) => b.onclick = () => acao(() => salvar({ grupo_jid: b.dataset.jid, grupo_nome: b.dataset.nome }, 'Grupo escolhido')));
  }).catch(() => { $('#av-grupos').innerHTML = ''; });
  $('#av-criar').onclick = () => {
    modal('Criar grupo de avisos', `<form class="f" id="av-novo"><label>Nome do grupo<input name="nome" value="Avisos Mineirão"></label>
      <label>Telefones da equipe (um por linha)<textarea name="telefones" rows="5" placeholder="(13) 99999-9999">${esc((r.testes || []).map(tel).join('\n'))}</textarea></label>
      <p class="nota">O grupo nasce pelo número do restaurante, com essas pessoas. Quem não puder ser adicionado (privacidade do WhatsApp) aparece no fim, com o link de convite.</p></form>`, '<button class="b p g" id="av-criar-ok">Criar grupo</button>');
    $('#av-criar-ok').onclick = () => acao(async () => {
      const f = campo($('#av-novo')); const g = await api('/admin/avisos/grupo', { method: 'POST', body: f }); modSujo = false;
      if (g.fora?.length) mostrarConvite(g.convite, `Grupo criado, mas ${g.fora.length === 1 ? 'esta pessoa não entrou' : 'estas pessoas não entraram'}: <b>${g.fora.map(esc).join(', ')}</b>. O WhatsApp delas só deixa contatos adicionarem em grupo. Mande este link de convite para elas pelo seu celular:`);
      else { fecharModal(false, true); toast('Grupo criado com todo mundo'); }
      VIEWS.avisos.fn(_, tok);
    });
  };
  const cv = $('#av-convite'); if (cv) cv.onclick = () => acao(async () => { const r2 = await api('/admin/avisos/convite'); mostrarConvite(r2.convite, 'Quem não está no grupo entra por este link. Mande pelo seu celular (não pelo número do restaurante):'); });
  function mostrarConvite(link, texto) {
    modal('Link de convite do grupo', `<p style="font-size:.95rem">${texto}</p>${link ? `<p style="margin:12px 0;word-break:break-all"><b>${esc(link)}</b></p>` : '<p class="ruim">Não consegui o link agora. Tente "🔗 Link de convite" de novo.</p>'}`, link ? '<button class="b p g" id="av-copiar">Copiar o link</button>' : '');
    const cp = $('#av-copiar'); if (cp) cp.onclick = () => navigator.clipboard.writeText(link).then(() => toast('Link copiado'), () => toast('Segure o link para copiar'));
  }
  $('#av-f').onsubmit = (e) => { e.preventDefault(); const f = e.target; acao(() => salvar({ tipos: Object.fromEntries(Object.keys(r.tipos).map((k) => [k, f.elements['t.' + k].checked])), parado_min: +f.parado_min.value, teto_hora: +f.teto_hora.value }, 'Salvo')); };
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

/* ---------- atendente de IA do WhatsApp (api/ia/, docs/IA.md) ----------
   Conversas: dona e equipe veem quem a IA atendeu, quem pede atendente (fila com som), assumem e devolvem.
   Atendente de IA (só a dona): ligar/desligar e modo de teste, ajustes com versões, Testar IA, uso e custo, eventos. */
const MOTIVO_IA = {
  pediu_pessoa: 'pediu para falar com alguém', reclamacao: 'reclamação', problema_pedido: 'problema com pedido', cancelamento: 'cancelamento ou troca',
  pagamento: 'pagamento', comprovante: 'mandou comprovante', encomenda: 'encomenda grande ou evento', reserva: 'reserva', alergia: 'alergia ou restrição',
  alteracao_pedido: 'quer mudar o pedido', pedido: 'pedido para fechar', preco: 'quer saber o preço', outro: 'outro assunto', motivo_nao_informado: 'sem motivo informado',
  falha_tecnica: 'falha técnica', ia_indisponivel: 'a IA não conseguiu responder', ia_sem_chave: 'IA sem chave', limite_de_gasto: 'teto de gasto do dia',
  ia_resposta_ilegivel: 'resposta da IA ilegível', ia_acao_invalida: 'resposta da IA inválida', ia_ficou_em_silencio: 'a IA não soube responder', ia_sem_resposta: 'a IA não escreveu resposta',
};
const TECNICO = new Set(['falha_tecnica', 'ia_indisponivel', 'ia_sem_chave', 'limite_de_gasto', 'ia_resposta_ilegivel', 'ia_acao_invalida', 'ia_ficou_em_silencio', 'ia_sem_resposta']);
const motivoTxt = (m) => MOTIVO_IA[m] || String(m || '').replace(/_/g, ' ');
const ESTADO_IA = { ativa: ['🤖', 'Com a IA', 'ia'], pausada: ['✋', 'Com a equipe', 'equipe'], humano: ['🙋', 'Pede atendente', 'humano'] };
const chipEstado = (c) => { const [i, n, k] = ESTADO_IA[c.estado] || ['•', c.estado, '']; return `<span class="chip ${k}">${i} ${n}</span>`; };
const diaBr = (iso) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
const quando = (iso) => (iso ? (diaBr(iso) === diaBr(Date.now() + S.desvio) ? '' : diaBr(iso) + ' ') + hora(iso) : '');
function ha(iso) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() + S.desvio - Date.parse(iso)) / 1000);
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return 'em ' + diaBr(iso);
}
const nomeConv = (c) => c.nome || (String(c.telefone).startsWith('lid:') ? 'Contato do WhatsApp' : tel(c.telefone));
const usd = (v) => 'US$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: Number(v) < 1 ? 3 : 2 });
/** Confirmação em dois toques (sem caixa de diálogo): o botão vira "Confirmar…?" por 4 s. */
function armar(botao, rotulo, fn) {
  if (botao.dataset.armado) { delete botao.dataset.armado; botao.innerHTML = botao.dataset.orig; fn(); return; }
  botao.dataset.orig = botao.innerHTML; botao.dataset.armado = '1'; botao.innerHTML = esc(rotulo);
  setTimeout(() => { if (botao.dataset.armado) { delete botao.dataset.armado; botao.innerHTML = botao.dataset.orig; } }, 4000);
}

/** Chamado a cada polling (junto com os pedidos): fila de "pede atendente" com som, menu e contadores. */
function atualizarIa(ia) {
  if (!ia) return;
  const antes = S.ia;
  S.ia = ia;
  const fila = ia.humano || [];
  if (S.iaVistos) {
    const novos = fila.filter((c) => !S.iaVistos.has(c.id));
    if (novos.length) {
      tocarAlerta();
      toast(`🙋 ${novos.map(nomeConv).join(', ')} quer${novos.length > 1 ? 'em' : ''} falar com alguém`, S.rota === 'conversas' ? {} : { botao: { rotulo: 'Ver', fn: () => { location.hash = '#/conversas'; } }, ms: 8000 });
    }
  }
  S.iaVistos = new Set(fila.map((c) => c.id));
  if (!antes || antes.ligada !== ia.ligada) montarNav();
  const cnt = $('#nav a[data-r="conversas"] .cnt'); if (cnt) { cnt.hidden = !fila.length; cnt.textContent = fila.length; }
  if (S.aoPoll) S.aoPoll();
}

function rotuloEvento(e) {
  const d = e.dados || {};
  const por = d.por ? ` (${d.por})` : '';
  switch (e.tipo) {
    case 'ia.respondeu': {
      if (d.erro) return 'A IA não conseguiu responder: ' + d.erro;
      if (d.acao === 'silencio') return 'Leu e não precisou responder';
      if (d.acao === 'humano') return 'Passou para a equipe: ' + motivoTxt(d.motivo);
      const f = (d.ferramentas || []).map((x) => ({ consultar_cardapio: 'o cardápio', consultar_pedidos: 'os pedidos' }[x.nome] || x.nome));
      const av = (d.avisos || []).map((a) => ({ preco_removido: 'preço barrado', link_removido: 'link barrado', link_acrescentado: 'link do cardápio acrescentado', silencio_em_comentario: 'ficou em silêncio num comentário do cliente', promessa_virou_chamada: 'prometeu e o sistema chamou a equipe', travessao: 'travessão tirado', bolhas_juntadas: 'mensagens juntadas', resposta_fora_do_json: 'resposta fora do formato' }[a] || a));
      return 'Respondeu' + (f.length ? ' (consultou ' + [...new Set(f)].join(' e ') + ')' : '') + (av.length ? ' · ' + av.join(', ') : '');
    }
    case 'ia.chamou_humano': return 'Chamou a equipe: ' + motivoTxt(d.motivo) + (d.teste ? ' (teste)' : '');
    case 'ia.pausada': return 'IA pausada: ' + (d.motivo === 'equipe' ? 'alguém respondeu pelo celular' : d.motivo === 'painel' ? 'pausada no painel' + por : d.motivo);
    case 'ia.retomada': return 'IA voltou: ' + (d.motivo || '') + por;
    case 'n8n.erro': return `Erro no n8n · ${d.workflow || '?'} › ${d.no || '?'}: ${d.mensagem || ''}`;
    case 'whatsapp.desconectado': return 'WhatsApp desconectado';
    case 'whatsapp.conectado': return 'WhatsApp conectado';
    case 'ia.ligada': return 'IA ligada para todos' + por;
    case 'ia.ligada_em_teste': return 'IA ligada em modo de teste' + por;
    case 'ia.desligada': return 'IA desligada' + por;
    case 'ia.midia_falhou': return `Não consegui abrir ${d.tipo === 'audio' ? 'um áudio' : 'uma foto'}: ${d.motivo || ''}`;
    case 'ia.envio_falhou': return `Mensagem da IA não saiu (Evolution ${d.status || '?'})`;
    case 'ia.trava_vencida': return 'Uma resposta travou e o vigia soltou';
    case 'ia.reprocessou': return 'O cliente mandou mais mensagens antes do envio: a IA refez a resposta';
    case 'ia.teste_sem_n8n': return 'Testar IA sem o n8n: ' + (d.erro || '');
    case 'ia.followup': return `Follow-up: o cliente não pediu ${d.minutos || '?'} min depois do link do cardápio`;
    case 'ia.reset_teste': return 'Conversa apagada pelo #excluir@ (telefone de teste)';
    case 'ia.reset_negado': return '#excluir@ de um número fora da lista de teste: nada apagado';
    case 'equipe.respondeu_painel': return `${d.por || 'A equipe'} respondeu pelo painel`;
    default: return e.tipo;
  }
}

// mídias abertas na conversa (sobrevivem ao redesenho do chat a cada mensagem nova)
const midiaAberta = new Set();
const midiaHtml = (m) => {
  if (!m.tem_midia) return '';
  const src = '../api/admin/ia/mensagens/' + encodeURIComponent(m.id) + '/midia';
  if (midiaAberta.has(m.id)) return m.tipo === 'audio' ? `<audio controls preload="none" src="${src}" class="midia"></audio>` : `<a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="Foto que o cliente mandou" class="midia" loading="lazy"></a>`;
  return `<button type="button" class="b s midia-btn" data-midia="${esc(m.id)}">${m.tipo === 'audio' ? '▶️ Ouvir' : '🖼️ Ver foto'}</button>`;
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-midia]'); if (!b) return;
  e.stopPropagation(); midiaAberta.add(b.dataset.midia);
  const tipo = b.textContent.includes('Ouvir') ? 'audio' : 'imagem';
  b.outerHTML = midiaHtml({ id: b.dataset.midia, tipo, tem_midia: true });
  if (tipo === 'audio') document.querySelector(`audio[src*="${CSS.escape(encodeURIComponent(b.dataset.midia))}"]`)?.play().catch(() => {});
});
function bolha(m) {
  const cls = { cliente: 'cli', ia: 'ia', equipe: 'eq', sistema: 'sis' }[m.autor] || 'sis';
  const quem = { ia: '🤖 IA', equipe: '🧑‍🍳 ' + (m.por ? esc(m.por) + ' · painel' : 'Equipe'), sistema: '⚙️ Aviso automático' }[m.autor] || '';
  let corpo = esc(m.texto || '');
  if (m.tipo === 'audio') corpo = '🎤 Áudio' + (m.texto_ia ? `<i>Transcrição: ${esc(m.texto_ia)}</i>` : '<i>ainda não ouvido pela IA</i>') + midiaHtml(m);
  else if (m.tipo === 'imagem') corpo = '📷 Foto' + (corpo ? ': ' + corpo : '') + (m.texto_ia ? `<i>A IA viu: ${esc(m.texto_ia)}</i>` : '') + midiaHtml(m);
  else if (!corpo && m.texto_ia) corpo = `<i>${esc(m.texto_ia)}</i>`;
  const st = m.estado === 'falhou' ? ' · <b class="ruim">não saiu</b>' : m.estado === 'erro' ? ' · <b class="ruim">a IA travou aqui</b>' : m.estado === 'enviando' ? ' · enviando…' : '';
  return `<div class="bolha ${cls}">${quem ? `<small class="quem">${quem}</small>` : ''}<div>${corpo.replace(/\n/g, '<br>')}</div><small class="h">${quando(m.criado_em)}${st}</small></div>`;
}
const rolarChat = (el) => { if (el) el.scrollTop = el.scrollHeight; };

/* ---------- Conversas (dona e equipe) ---------- */
const linhaConversa = (c) => `<button class="row clk conv ${esc(c.estado)}" data-c="${esc(c.id)}"><span class="emo">${(ESTADO_IA[c.estado] || ['•'])[0]}</span><div class="tx"><b>${esc(nomeConv(c))}${c.nome && !String(c.telefone).startsWith('lid:') ? ` <small class="tel">${esc(tel(c.telefone))}</small>` : ''}</b><small>${c.estado === 'humano' ? `<span class="ruim forte">${esc(motivoTxt(c.humano_motivo))}</span> · esperando ${esc(ha(c.humano_em).replace(/^há /, ''))}` : esc(c.previa || '')}</small></div><span class="quando">${esc(ha(c.ultima_em))}</span></button>`;

VIEWS.conversas = { fn: async (args, tok) => {
  let filtro = ['humano', 'ia', 'pausadas', 'todas'].includes(args[0]) ? args[0] : (S.ia?.humano?.length ? 'humano' : 'todas');
  let q = '';
  const aviso = () => (!S.ia ? '' : !S.ia.ligada ? `<div class="aviso-ia">A atendente de IA está <b>desligada</b>: o que chega fica registrado aqui e a equipe responde pelo celular, como sempre.${dono() ? ' <a href="#/ia">Ver</a>' : ''}</div>`
    : S.ia.modo_teste ? `<div class="aviso-ia">🧪 Modo de teste: a IA só responde os telefones de teste.${dono() ? ' <a href="#/ia">Ver</a>' : ''}</div>` : '');
  $('#app').innerHTML = `<h2>Conversas no WhatsApp</h2><div id="cv-aviso">${aviso()}</div><div class="abas" id="cv-abas"></div>
    <div class="busca"><input id="cv-q" type="search" placeholder="Buscar nome ou telefone" autocomplete="off"></div><div class="lista" id="convs"><div class="skel"></div></div>
    <p class="nota" style="margin-top:12px">🤖 A IA atende · ✋ alguém da equipe assumiu (a IA fica quieta) · 🙋 a IA chamou a equipe. Quem responde pelo celular assume a conversa na hora.</p>`;
  async function atualizar() {
    let r; try { r = await api(`/admin/ia/conversas?filtro=${filtro}&q=${encodeURIComponent(q)}`); } catch { return; }
    if (!vivo(tok)) return;
    const n = r.contagem || {};
    const abas = [['humano', '🙋 Pedem atendente', n.humano || 0], ['ia', '🤖 Com a IA', n.ativa || 0], ['pausadas', '✋ Com a equipe', n.pausada || 0], ['todas', 'Todas', Object.values(n).reduce((a, b) => a + b, 0)]];
    $('#cv-abas').innerHTML = abas.map(([k, rot, c]) => `<button data-f="${k}" class="${k === filtro ? 'on' : ''}">${rot}<span class="n">${c}</span></button>`).join('');
    $('#cv-aviso').innerHTML = aviso();
    $('#convs').innerHTML = r.conversas.map(linhaConversa).join('') || `<p class="vazio">${filtro === 'humano' ? 'Ninguém esperando atendente. ✅' : q ? 'Nada encontrado.' : 'Nenhuma conversa aqui ainda.'}</p>`;
  }
  $('#app').onclick = (e) => {
    const f = e.target.closest('[data-f]'); if (f) { filtro = f.dataset.f; history.replaceState(null, '', '#/conversas/' + filtro); atualizar(); return; }
    const c = e.target.closest('[data-c]'); if (c) abrirConversa(c.dataset.c, atualizar);
  };
  let tb; $('#cv-q').oninput = (e) => { clearTimeout(tb); tb = setTimeout(() => { q = e.target.value.trim(); atualizar(); }, 300); };
  S.aoPoll = () => { if (!modAberto) atualizar(); };
  await atualizar();
} };

const PAUSAS = [[0.25, '15 min'], [0.5, '30 min'], [1, '1 h'], [2, '2 h'], [6, '6 h'], [0, 'Até eu devolver']];
const pausaTxt = (h) => (!Number(h) ? 'até alguém devolver' : h < 1 ? Math.round(h * 60) + ' min' : h + ' h');
let convTimer = null;
async function abrirConversa(id, depois) {
  clearInterval(convTimer);
  const r = await acao(() => api('/admin/ia/conversas/' + id)); if (!r) return;
  const c = r.conversa;
  const banner = c.estado === 'humano'
    ? `<div class="banner-ia humano"><b>🙋 Pede atendente</b> · ${esc(motivoTxt(c.humano_motivo))} · ${esc(ha(c.humano_em))}${TECNICO.has(c.humano_motivo) ? '<br><small>Foi falha técnica, não decisão do atendimento: leia a conversa e continue de onde parou.</small>' : ''}${c.humano_resumo ? `<p>${esc(c.humano_resumo)}</p>` : ''}<small>Responda aqui embaixo ou pelo celular do restaurante: a conversa fica com a equipe. Para a IA voltar a atender, toque em "Devolver à IA".</small></div>`
    : c.estado === 'pausada'
      ? `<div class="banner-ia equipe"><b>✋ Com a equipe</b> · ${c.pausa_motivo === 'equipe' ? 'a equipe respondeu' : 'pausada aqui no painel'}${c.pausada_ate ? ` · a IA volta ${diaBr(c.pausada_ate) === diaBr(Date.now() + S.desvio) ? 'às' : 'em ' + diaBr(c.pausada_ate) + ' às'} ${hora(c.pausada_ate)}, já sabendo o que foi conversado` : ' · até alguém devolver para a IA'}</div>`
      : `<div class="banner-ia ia"><b>🤖 Com a IA</b>${S.ia && !S.ia.ligada ? ' · a IA está desligada agora: ninguém responde sozinho' : ''}</div>`;
  const peds = r.pedidos?.length ? `<h3>Pedidos deste número</h3><div class="lista">${r.pedidos.map((p) => `<div class="row"><div class="tx"><b>${esc(p.codigo)} · ${esc(ST[p.status] || p.status)}</b><small>${esc(quando(p.criado_em))}${dono() ? ' · ' + brl(p.total) : ''}</small></div></div>`).join('')}</div>` : '';
  const evs = r.eventos?.length ? `<details class="evs"><summary>O que a IA fez (${r.eventos.length})</summary><ul class="tl">${r.eventos.map((e) => `<li><span>${esc(quando(e.criado_em))}</span>${esc(rotuloEvento({ ...e, dados: (() => { try { return JSON.parse(e.dados || 'null'); } catch { return null; } })() }))}</li>`).join('')}</ul></details>` : '';
  const responder = r.pode_enviar
    ? `<form class="responder" id="cv-resp"><textarea name="texto" rows="2" maxlength="2000" placeholder="Responder ao cliente pelo WhatsApp do restaurante" aria-label="Mensagem ao cliente"></textarea><button class="b p" id="cv-enviar">Enviar</button></form>
       <p class="nota" style="margin-top:4px">Sai pelo número do restaurante, com o seu nome aqui no painel. ${c.estado === 'pausada' && !c.pausada_ate ? 'A IA segue parada até alguém devolver.' : `A IA para por ${pausaTxt(r.pausa_equipe_h)} e depois volta sabendo o que vocês conversaram.`}</p>`
    : '<p class="nota">Para responder, use o celular do restaurante (o envio pelo painel precisa do WhatsApp ligado no servidor).</p>';
  const wa = String(c.telefone).startsWith('lid:') ? '' : `<a class="b zap" href="https://wa.me/${esc(c.telefone)}" target="_blank" rel="noopener">Abrir no WhatsApp</a>`;
  const pe = (c.estado === 'ativa' ? '<button class="b" id="cv-pausar">✋ Assumir (a IA para)</button>' : '<button class="b v" id="cv-devolver">🤖 Devolver à IA</button>') + wa;
  modal(esc(nomeConv(c)), `${banner}<div class="chat" id="cv-chat">${r.mensagens.map(bolha).join('') || '<p class="vazio">Sem mensagens.</p>'}</div>${responder}${peds}${evs}`, pe, { tag: ' ' + chipEstado(c) });
  rolarChat($('#cv-chat'));
  const fim = () => { clearInterval(convTimer); fecharModal(false, true); pollPedidos(); if (depois) depois(); };
  // chat ao vivo: com a folha aberta, a cada 5 s busca mensagens novas (sem mexer no que está sendo digitado)
  let ultima = r.mensagens.map((m) => m.id + m.estado).join();
  convTimer = setInterval(async () => {
    if (!modAberto || !$('#cv-chat')) return clearInterval(convTimer);
    if (document.hidden) return;
    const n = await api('/admin/ia/conversas/' + id).catch(() => null);
    const ch = $('#cv-chat');
    if (!n || !ch) return;
    const assinatura = n.mensagens.map((m) => m.id + m.estado).join();
    if (assinatura === ultima) return;
    ultima = assinatura;
    const noFim = ch.scrollHeight - ch.scrollTop - ch.clientHeight < 40;
    ch.innerHTML = n.mensagens.map(bolha).join('');
    if (noFim) rolarChat(ch);
  }, 5000);
  const f = $('#cv-resp');
  if (f) {
    f.texto.oninput = () => { modSujo = Boolean(f.texto.value.trim()); };
    f.texto.onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); f.requestSubmit(); } };
    f.onsubmit = (e) => {
      e.preventDefault();
      const texto = f.texto.value.trim(); if (!texto) return;
      const b = $('#cv-enviar'); b.disabled = true;
      acao(async () => { await api(`/admin/ia/conversas/${c.id}/enviar`, { method: 'POST', body: { texto } }); modSujo = false; toast('Mensagem enviada'); await abrirConversa(id, depois); if (depois) depois(); }, () => { b.disabled = false; });
    };
  }
  const pz = $('#cv-pausar');
  if (pz) pz.onclick = () => {
    $('#mod .pe-m').innerHTML = '<div class="opcoes-rapidas" style="width:100%">' + PAUSAS.map(([h, n]) => `<button class="b" data-h="${h}">${h ? 'Por ' + n : n}</button>`).join('') + '</div>';
    $$('#mod [data-h]').forEach((b) => b.onclick = () => acao(async () => { await api(`/admin/ia/conversas/${c.id}/pausar`, { method: 'POST', body: { horas: +b.dataset.h } }); toast('A conversa ficou com a equipe'); fim(); }));
  };
  const dv = $('#cv-devolver');
  if (dv) dv.onclick = () => armar(dv, 'Confirmar: a IA volta a responder?', () => acao(async () => { await api(`/admin/ia/conversas/${c.id}/retomar`, { method: 'POST', body: {} }); toast('A IA voltou a atender esta conversa'); fim(); }));
}

/* ---------- Atendente de IA (só a dona) ---------- */
VIEWS.ia = { dono: 1, fn: async (args, tok) => {
  const aba = ['ajustes', 'testar', 'melhorar', 'uso', 'eventos'].includes(args[0]) ? args[0] : 'geral';
  const abas = [['geral', 'Visão geral'], ['ajustes', 'Ajustes'], ['testar', 'Testar'], ['melhorar', 'Para melhorar'], ['uso', 'Uso e custo'], ['eventos', 'Eventos']];
  $('#app').innerHTML = `<h2>🤖 Atendente de IA</h2><div class="abas" id="ia-abas">${abas.map(([k, n]) => `<button data-aba="${k}" class="${k === aba ? 'on' : ''}">${n}</button>`).join('')}</div><div id="ia-corpo"><div class="skel"></div></div>`;
  $$('#ia-abas [data-aba]').forEach((b) => b.onclick = () => { location.hash = '#/ia' + (b.dataset.aba === 'geral' ? '' : '/' + b.dataset.aba); });
  await ({ geral: iaGeral, ajustes: iaAjustes, testar: iaTestar, melhorar: iaMelhorar, uso: iaUso, eventos: iaEventos })[aba](tok);
} };

async function iaGeral(tok) {
  const s = await api('/admin/ia/status'); if (!vivo(tok)) return;
  const ia = s.ia, est = s.estado || {};
  const recente = (iso, min) => Boolean(iso) && Date.now() + S.desvio - Date.parse(iso) < min * 60000;
  const itens = [
    [s.chave_ia, 'Chave da IA no servidor', s.chave_ia ? 'configurada' : 'falta a OPENAI_API_KEY no .env do servidor (a agência põe)'],
    [s.n8n_configurado, 'Fluxos importados no n8n', s.n8n_configurado ? 'token dos webhooks configurado' : 'falta rodar deploy/prod-2/ia-n8n.sh'],
    [recente(est.n8n_em, 3), 'n8n funcionando', est.n8n_em ? 'último sinal ' + ha(est.n8n_em) : 'sem sinal: os fluxos ainda estão desligados no n8n'],
    [est.whatsapp === 'open', 'WhatsApp conectado', est.whatsapp ? ({ open: 'conectado', close: 'desconectado', connecting: 'conectando' }[est.whatsapp] || est.whatsapp) + (est.whatsapp_desde ? ' desde ' + quando(est.whatsapp_desde) : '') : 'o vigia do n8n ainda não conferiu'],
    [Boolean(est.entrada_em), 'Mensagens chegando do WhatsApp', est.entrada_em ? 'última ' + ha(est.entrada_em) : 'nenhuma ainda: falta ligar o webhook da Evolution (deploy/prod-2/ia-webhook.sh)'],
  ];
  const st = !ia.ligada ? ['off', '⚪ Desligada', 'Ninguém recebe resposta da IA. O que chega fica registrado em Conversas e a equipe responde pelo celular.']
    : ia.modo_teste ? ['teste', '🧪 Ligada em modo de teste', `Só responde ${ia.telefones_teste.length} telefone${ia.telefones_teste.length === 1 ? '' : 's'} de teste. Os outros clientes continuam só com a equipe.`]
      : ['on', '🟢 Ligada para todos', 'A IA responde todos os clientes no WhatsApp do restaurante.'];
  const botoes = !ia.ligada ? '<button class="b o" data-ligar="teste">🧪 Ligar em modo de teste</button><button class="b p" data-ligar="todos">Ligar para todos</button>'
    : ia.modo_teste ? '<button class="b p" data-ligar="todos">Ligar para todos</button><button class="b" data-ligar="off">Desligar</button>'
      : '<button class="b o" data-ligar="teste">Voltar ao modo de teste</button><button class="b perigo" data-ligar="off">Desligar</button>';
  const h = s.hoje;
  $('#ia-corpo').innerHTML = `<div class="estado-ia ${st[0]}"><b>${st[1]}</b><p>${st[2]}</p><div class="acoes-form">${botoes}</div></div>
    <div class="kpis"><div class="kpi"><small>Conversas hoje</small><b>${num(h.conversas)}</b><span>no WhatsApp</span></div><div class="kpi"><small>Respostas da IA</small><b>${num(h.respostas)}</b><span>hoje</span></div>
      <a class="kpi" href="#/conversas/humano" style="text-decoration:none;color:inherit"><small>Chamou a equipe</small><b>${num(h.humano)}</b><span>${s.fila ? `<span class="dn">${s.fila} esperando agora →</span>` : 'hoje'}</span></a>
      <a class="kpi" href="#/ia/uso" style="text-decoration:none;color:inherit"><small>Gasto hoje</small><b>${usd(h.gasto)}</b><span>teto ${usd(ia.limite_dia_usd)}/dia</span></a></div>
    ${h.erros ? `<a class="aviso-ia ruim" href="#/ia/eventos" style="display:block;margin-top:10px">⚠️ ${h.erros} erro${h.erros > 1 ? 's' : ''} nas últimas 24 h · ver eventos</a>` : ''}
    <div class="graf"><h3>Pronto para ligar?</h3><ul class="checklist">${itens.map(([ok, t, d]) => `<li class="${ok ? 'ok' : 'falta'}"><span>${ok ? '✅' : '⚠️'}</span><div><b>${t}</b><small>${esc(d)}</small></div></li>`).join('')}</ul>
      <p class="nota">${s.precos_liberados ? '💲 Preços liberados: a IA informa os valores do cardápio.' : '💲 Cardápio demonstrativo: a IA <b>não fala preço</b> (o sistema barra) e chama a equipe quando o cliente pergunta. Tire a faixa "demonstrativo" em Configurações quando os preços estiverem validados.'}<br>
      ${s.link_cardapio ? '🔗 A IA manda o link do cardápio: ' + esc(s.link_cardapio) : '🔗 Sem link do cardápio enquanto ele não é liberado: a IA ajuda a montar o pedido e chama a equipe para fechar.'}</p></div>
    <div class="graf"><h3>Telefones de teste</h3><p class="nota">No modo de teste, a IA só responde estes números. Use o seu celular e o de quem for testar (nunca o número do restaurante).</p>
      <div class="lista" id="tels">${ia.telefones_teste.map((t) => `<div class="row"><span class="emo">📱</span><div class="tx"><b>${esc(tel(t))}</b></div><button class="ico" data-rm="${esc(t)}" aria-label="Tirar ${esc(tel(t))}">🗑️</button></div>`).join('') || '<p class="vazio">Nenhum. Com o modo de teste ligado, a IA não responde ninguém.</p>'}</div>
      <form class="periodo" id="tel-f" style="margin-top:8px"><input name="t" type="tel" inputmode="tel" placeholder="(13) 99999-9999" aria-label="Telefone de teste"><button class="b s m">Adicionar</button></form></div>
    <div class="graf"><h3>Como funciona</h3><ol class="zap-passos"><li>O cliente manda mensagem no WhatsApp do restaurante. A IA espera ele terminar de digitar e responde em mensagens curtas.</li>
      <li>Ela sabe o cardápio, o que esgotou, o horário, os bairros de entrega e o status dos pedidos. O que não sabe, ela não inventa.</li>
      <li>Quando precisa de gente (reclamação, comprovante, pedido para fechar, pediu atendente), ela avisa o cliente e o painel <b>toca</b> com a conversa na fila.</li>
      <li>Se alguém da equipe responde pelo celular, a IA fica quieta naquela conversa por ${pausaTxt(ia.pausa_equipe_h)}.</li></ol></div>`;
  const salvar = async (parcial, msg) => { await api('/admin/ia/config', { method: 'PUT', body: parcial }); toast(msg); await pollPedidos(); if (vivo(tok)) iaGeral(tok); };
  $$('#ia-corpo [data-ligar]').forEach((b) => b.onclick = () => {
    const modo = b.dataset.ligar;
    const falta = itens.slice(0, 3).filter(([ok]) => !ok).length;
    const rot = modo === 'off' ? 'Confirmar: desligar a IA?' : modo === 'todos' ? `Confirmar: a IA responde TODOS os clientes?${falta ? ' (há pendências)' : ''}` : `Confirmar: ligar só para os telefones de teste?${falta ? ' (há pendências)' : ''}`;
    armar(b, rot, () => acao(() => salvar(modo === 'off' ? { ligada: false } : { ligada: true, modo_teste: modo === 'teste' }, modo === 'off' ? 'IA desligada' : modo === 'todos' ? 'IA ligada para todos 🟢' : 'IA ligada em modo de teste 🧪')));
  });
  $('#tel-f').onsubmit = (e) => {
    e.preventDefault();
    const t = e.target.t.value.replace(/\D/g, '');
    if (t.length < 10) { toast('Telefone com DDD, por favor', { ruim: true }); return; }
    acao(() => salvar({ telefones_teste: [...ia.telefones_teste, t] }, 'Telefone de teste adicionado'));
  };
  $$('#tels [data-rm]').forEach((b) => b.onclick = () => armar(b, '✔', () => acao(() => salvar({ telefones_teste: ia.telefones_teste.filter((x) => x !== b.dataset.rm) }, 'Telefone tirado'))));
}

async function verPrompt(conversaId) {
  const p = await acao(() => api('/admin/ia/prompt' + (conversaId ? '?conversa_id=' + encodeURIComponent(conversaId) : ''))); if (!p) return;
  modal('O que a IA recebe', `<p class="nota">É exatamente o texto que vai para o modelo a cada resposta, montado agora com os ajustes, o cardápio e a loja. Cerca de ${num(Math.round(p.caracteres / 4))} tokens.</p>
    <h3>Instruções</h3><pre class="prompt">${esc(p.system)}</pre><h3>Conversa</h3><pre class="prompt">${esc(p.entrada)}</pre>`);
}

async function iaAjustes(tok) {
  const { ia, modelos } = await api('/admin/ia/config'); if (!vivo(tok)) return;
  const chk = (n, rot) => `<label class="chk"><input type="checkbox" name="${n}" ${ia[n] ? 'checked' : ''}>${rot}</label>`;
  const sel = (n, ops) => `<select name="${n}">${ops.map(([v, r]) => `<option value="${v}" ${String(ia[n]) === String(v) ? 'selected' : ''}>${r}</option>`).join('')}</select>`;
  $('#ia-corpo').innerHTML = `<form class="f" id="ia-f">
    <div class="graf"><h3>Personalidade</h3>
      <label>Nome da atendente (opcional)<input name="nome" value="${esc(ia.nome)}" maxlength="40" placeholder="Vazio = &quot;a atendente do Mineirão&quot;"></label>
      <label>Jeito de falar<textarea name="tom" rows="3" maxlength="1500">${esc(ia.tom)}</textarea></label>
      <label>Mensagem ao chamar a equipe<input name="msg_humano" value="${esc(ia.msg_humano)}" maxlength="300"></label>
      ${chk('dizer_que_e_ia', 'Se perguntarem, diz que é a assistente virtual do restaurante')}</div>
    <div class="graf"><h3>Regras da casa</h3><p class="nota">Uma por linha. Valem acima das regras gerais. Ex.: "Feijoada só na quarta e no sábado." "Encomenda só com 1 dia de antecedência."</p>
      <textarea name="regras" rows="6" maxlength="6000" aria-label="Regras da casa">${esc(ia.regras)}</textarea></div>
    <div class="graf"><h3>O que a IA sabe (perguntas frequentes)</h3><p class="nota">Escreva como você responderia no balcão: o que vem em cada marmita, se tem opção vegetariana, estacionamento, se aceita vale-refeição… Horário, endereço, bairros, cardápio, esgotados e pagamento a IA já lê do sistema.</p>
      <textarea name="conhecimento" rows="10" maxlength="20000" aria-label="Base de conhecimento">${esc(ia.conhecimento)}</textarea></div>
    <div class="graf"><h3>O que a IA faz</h3>${chk('ler_audio', 'Ouve áudios (transcreve e responde)')}${chk('ler_imagem', 'Vê fotos (ex.: comprovante de Pix vira aviso para a equipe)')}${chk('fora_do_horario', 'Responde fora do horário (dizendo quando abre)')}
      <div class="l2"><label>Mensagens por resposta${sel('max_bolhas', [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']])}</label><label>Quando a equipe responde, a IA fica quieta por${sel('pausa_equipe_h', [[0.25, '15 minutos'], [0.5, '30 minutos'], [1, '1 hora'], [2, '2 horas'], [6, '6 horas'], [12, '12 horas'], [24, '24 horas'], [0, 'até alguém devolver']])}</label></div></div>
    <div class="graf"><h3>Follow-up do cardápio</h3><p class="nota">A IA mandou o link do cardápio e o cliente sumiu sem pedir: ela manda <b>uma</b> mensagem depois do tempo escolhido. Só com a loja aberta, com a conversa com a IA (não com a equipe) e uma vez por link.</p>
      ${chk('followup', 'Mandar o follow-up')}
      <div class="l2"><label>Depois de${sel('followup_min', [[10, '10 minutos'], [15, '15 minutos'], [20, '20 minutos'], [30, '30 minutos'], [45, '45 minutos'], [60, '1 hora']])}</label><label>Mensagem<input name="followup_texto" value="${esc(ia.followup_texto)}" maxlength="300"></label></div></div>
    <details class="graf"><summary style="cursor:pointer;min-height:44px;display:flex;align-items:center"><b>Avançado</b>&nbsp;<small style="opacity:.7">modelo, esperas, teto de gasto</small></summary>
      <div class="l2" style="margin-top:8px"><label>Modelo<input name="modelo" value="${esc(ia.modelo)}" list="modelos-ia" autocomplete="off"></label><label>Esforço (modelos de raciocínio)${sel('esforco', [['none', 'nenhum (mais rápido)'], ['low', 'baixo'], ['medium', 'médio'], ['high', 'alto (mais lento)']])}</label></div>
      <datalist id="modelos-ia">${Object.entries(modelos).map(([k, v]) => `<option value="${esc(k)}">${esc(v.nota)} · US$ ${v.entrada} / ${v.saida} por milhão</option>`).join('')}</datalist>
      <div class="l2"><label>Modelo para fotos<input name="modelo_imagem" value="${esc(ia.modelo_imagem)}" list="modelos-ia" autocomplete="off"></label><label>Modelo para áudios<input name="modelo_audio" value="${esc(ia.modelo_audio)}"></label></div>
      <div class="l3"><label>Espera o cliente terminar (s)<input name="janela_s" inputmode="numeric" value="${ia.janela_s}"></label><label>Espera no máximo (s)<input name="teto_s" inputmode="numeric" value="${ia.teto_s}"></label><label>Teto de gasto por dia (US$)<input name="limite_dia_usd" inputmode="decimal" value="${String(ia.limite_dia_usd).replace('.', ',')}"></label></div>
      <p class="nota">Passou do teto do dia, a IA para e chama a equipe em cada conversa até a meia-noite.</p></details>
    <label>Nota desta versão (opcional)<input name="_nota" maxlength="120" placeholder="Ex.: feijoada só no sábado"></label>
    <div class="acoes-form"><button class="b p">Salvar ajustes</button><button type="button" class="b" id="ia-ver">Ver o que a IA recebe</button><button type="button" class="b" id="ia-versoes">Versões anteriores</button></div>
    <p class="msg" id="ia-msg"></p></form>`;
  const f = $('#ia-f');
  f.addEventListener('input', () => { $('#ia-msg').textContent = 'Alterações não salvas'; $('#ia-msg').className = 'msg'; });
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = (n) => f.elements[n].value;
    const corpo = { nome: v('nome').trim(), tom: v('tom'), msg_humano: v('msg_humano'), regras: v('regras'), conhecimento: v('conhecimento'),
      dizer_que_e_ia: f.elements.dizer_que_e_ia.checked, ler_audio: f.elements.ler_audio.checked, ler_imagem: f.elements.ler_imagem.checked, fora_do_horario: f.elements.fora_do_horario.checked, followup: f.elements.followup.checked, followup_min: +v('followup_min'), followup_texto: v('followup_texto').trim(),
      max_bolhas: +v('max_bolhas'), pausa_equipe_h: +v('pausa_equipe_h'), modelo: v('modelo').trim(), esforco: v('esforco'), modelo_imagem: v('modelo_imagem').trim(), modelo_audio: v('modelo_audio').trim(),
      janela_s: +v('janela_s'), teto_s: +v('teto_s'), limite_dia_usd: parseBRL(v('limite_dia_usd')) ?? 0, _nota: v('_nota').trim() };
    acao(async () => {
      const r = await api('/admin/ia/config', { method: 'PUT', body: corpo });
      $('#ia-msg').className = 'msg bom'; $('#ia-msg').textContent = r.mudou.length ? 'Salvo ✅ · a IA já responde com estes ajustes (versão guardada)' : 'Nada mudou';
      f.elements._nota.value = '';
    }, () => { $('#ia-msg').className = 'msg ruim'; });
  };
  $('#ia-ver').onclick = () => verPrompt();
  $('#ia-versoes').onclick = async () => {
    const l = await acao(() => api('/admin/ia/versoes')); if (!l) return;
    modal('Versões anteriores', `<p class="nota">Cada "Salvar" guarda uma versão. Restaurar volta os textos e os ajustes daquela versão (ligar/desligar e os telefones de teste não mudam).</p>
      <div class="lista">${l.map((x, i) => `<div class="row"><div class="tx"><b>${esc(quando(x.criado_em))} · ${esc(x.usuario || '')}</b><small>${esc(x.nota || '')}</small></div>${i ? `<button class="b s" data-v="${esc(x.id)}">Restaurar</button>` : '<span class="chip ia">em uso</span>'}</div>`).join('') || '<p class="vazio">Nenhuma versão ainda.</p>'}</div>`);
    $$('#mod [data-v]').forEach((b) => b.onclick = () => armar(b, 'Confirmar?', () => acao(async () => { await api(`/admin/ia/versoes/${b.dataset.v}/restaurar`, { method: 'POST', body: {} }); fecharModal(false, true); toast('Versão restaurada'); iaAjustes(S.navTok); })));
  };
}

async function iaTestar(tok) {
  $('#ia-corpo').innerHTML = `<div class="graf teste-ia"><p class="nota">Converse como se fosse um cliente. Passa pelo mesmo caminho do WhatsApp de verdade (n8n, IA e as regras do sistema), mas <b>nada sai pelo WhatsApp</b>. Gasta IA como uma conversa normal e responde mesmo com a IA desligada.</p>
    <div class="chat" id="t-chat"><div class="skel"></div></div><p class="msg" id="t-st" aria-live="polite"></p>
    <form class="t-envio" id="t-f"><input name="texto" autocomplete="off" placeholder="Escreva como cliente…" maxlength="1000" aria-label="Mensagem de teste"><button class="b p">Enviar</button></form>
    <div class="acoes-form"><button type="button" class="b s" id="t-nova">Nova conversa</button><button type="button" class="b s" id="t-prompt">Ver o que a IA recebe</button></div></div>`;
  let esperandoDesde = 0, ate = 0, nMsgs = -1, timer = null, conversaId = null;
  async function carregar() {
    clearTimeout(timer);
    if (!vivo(tok)) return;
    let r; try { r = await api('/admin/ia/teste'); } catch (e) { $('#t-st').textContent = e.message; return; }
    if (!vivo(tok)) return;
    conversaId = r.conversa.id;
    if (r.mensagens.length !== nMsgs) { nMsgs = r.mensagens.length; ate = Date.now() + 6000; $('#t-chat').innerHTML = r.mensagens.map(bolha).join('') || '<p class="vazio">Mande uma mensagem para começar. Ex.: "oi, tem feijoada hoje?"</p>'; rolarChat($('#t-chat')); }
    const ult = r.mensagens[r.mensagens.length - 1];
    const pensando = esperandoDesde && (!ult || ult.autor === 'cliente');
    const ev = (r.eventos || []).find((e) => e.tipo === 'ia.respondeu' || e.tipo === 'ia.teste_sem_n8n' || e.tipo === 'n8n.erro');
    if (pensando && Date.now() - esperandoDesde > 90000) { esperandoDesde = 0; $('#t-st').innerHTML = '<span class="ruim">A IA está demorando mais que o normal. Veja a aba Eventos.</span>'; return; }
    $('#t-st').innerHTML = pensando ? '<span class="digitando">IA lendo e escrevendo<i>.</i><i>.</i><i>.</i></span>' : ev ? '<small>Última resposta: ' + esc(rotuloEvento(ev)) + '</small>' : '';
    if (!pensando) esperandoDesde = 0;
    if (pensando || Date.now() < ate) timer = setTimeout(carregar, 1200);
  }
  $('#t-f').onsubmit = (e) => {
    e.preventDefault();
    const inp = e.target.texto, texto = inp.value.trim(); if (!texto) return;
    inp.value = '';
    acao(async () => {
      const r = await api('/admin/ia/teste', { method: 'POST', body: { texto } });
      if (!r.n8n) { $('#t-st').innerHTML = `<span class="ruim">${esc(r.erro || 'O n8n não respondeu.')}</span>`; await carregar(); return; }
      esperandoDesde = Date.now(); await carregar();
    });
  };
  $('#t-nova').onclick = (e) => armar(e.currentTarget, 'Confirmar: apagar a conversa de teste?', () => acao(async () => { await api('/admin/ia/teste', { method: 'DELETE' }); nMsgs = -1; esperandoDesde = 0; $('#t-st').textContent = ''; await carregar(); }));
  $('#t-prompt').onclick = () => verPrompt(conversaId);
  await carregar();
}

async function iaUso(tok, dias = 30) {
  const u = await api('/admin/ia/uso?dias=' + dias); if (!vivo(tok)) return;
  const tot = u.por_dia.reduce((a, d) => ({ chamadas: a.chamadas + d.chamadas, custo: a.custo + d.custo, entrada: a.entrada + d.entrada, saida: a.saida + d.saida }), { chamadas: 0, custo: 0, entrada: 0, saida: 0 });
  const resp = Object.fromEntries(u.respostas.map((x) => [x.dia, x.n]));
  const TIPO = { atendente: 'Respostas (atendente)', audio: 'Áudios transcritos', imagem: 'Fotos lidas', teste: 'Testar IA', conserto: 'Conserto de formato' };
  $('#ia-corpo').innerHTML = `<div class="periodo">${[7, 30, 90].map((d) => `<button class="b s ${d === dias ? 'm' : ''}" data-d="${d}">${d} dias</button>`).join('')}</div>
    <div class="kpis"><div class="kpi"><small>Gasto no período</small><b>${usd(tot.custo)}</b><span>estimado pelo uso</span></div><div class="kpi"><small>Gasto hoje</small><b>${usd(u.gasto_hoje)}</b><span>teto ${usd(u.limite_dia_usd)}</span></div>
      <div class="kpi"><small>Chamadas ao modelo</small><b>${num(tot.chamadas)}</b><span>${num(Math.round(tot.entrada / 1000))} mil tokens lidos</span></div><div class="kpi"><small>Média por dia</small><b>${usd(tot.custo / dias)}</b><span>≈ ${usd(tot.custo / dias * 30)} por mês</span></div></div>
    <div class="g2"><div class="graf"><h3>Por tipo</h3><table>${u.por_tipo.map((t) => `<tr><td>${esc(TIPO[t.tipo] || t.tipo)}</td><td class="n">${num(t.chamadas)}</td><td class="n">${usd(t.custo)}</td></tr>`).join('') || '<tr><td>Nada ainda.</td></tr>'}</table></div>
      <div class="graf"><h3>Por modelo</h3><table>${u.por_modelo.map((m) => `<tr><td>${esc(m.modelo)}</td><td class="n">${num(m.chamadas)}</td><td class="n">${usd(m.custo)}</td></tr>`).join('') || '<tr><td>Nada ainda.</td></tr>'}</table></div></div>
    <div class="graf"><h3>Por dia</h3><table><tr><th>Dia</th><th class="n">Respostas</th><th class="n">Chamadas</th><th class="n">Gasto</th></tr>${u.por_dia.slice().reverse().map((d) => `<tr><td>${esc(d.dia.split('-').reverse().slice(0, 2).join('/'))}</td><td class="n">${num(resp[d.dia] || 0)}</td><td class="n">${num(d.chamadas)}</td><td class="n">${usd(d.custo)}</td></tr>`).join('') || '<tr><td colspan="4">Nada ainda.</td></tr>'}</table>
      <p class="nota">O gasto é uma estimativa pelos tokens que a OpenAI informa em cada resposta; a cobrança de verdade é a da fatura da OpenAI.</p></div>`;
  $$('#ia-corpo [data-d]').forEach((b) => b.onclick = () => iaUso(tok, +b.dataset.d));
}

// Para melhorar (01/12/2026, pedido do Luiz): por que a IA chamou a equipe e quem conversou e não pediu. É o material
// do ajuste contínuo: vira texto para o grupo (Copiar resumo) e cada linha abre a conversa.
async function iaMelhorar(tok, dias = 7) {
  const m = await api('/admin/ia/melhorar?dias=' + dias); if (!vivo(tok)) return;
  const totalCh = m.chamadas.reduce((a, g) => a + g.n, 0);
  const quandoTxt = (iso) => `${dataBr(new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString())} ${hora(iso)}`;
  const quemTxt = (x) => x.nome || (String(x.telefone).startsWith('lid:') ? 'número oculto' : tel(x.telefone));
  $('#ia-corpo').innerHTML = `<div class="periodo">${[7, 14, 30].map((d) => `<button class="b s ${d === dias ? 'm' : ''}" data-d="${d}">${d} dias</button>`).join('')}<button class="b s" id="mel-copiar" style="margin-left:auto">📋 Copiar resumo</button></div>
    <div class="kpis"><div class="kpi"><small>Conversas</small><b>${num(m.conversas)}</b><span>com mensagem de cliente</span></div><div class="kpi"><small>Chamou a equipe</small><b>${num(totalCh)}</b><span>vezes no período</span></div>
      <div class="kpi"><small>Conversou e não pediu</small><b>${num(m.sem_pedido.length)}${m.sem_pedido.length >= 60 ? '+' : ''}</b><span>possível desistência</span></div></div>
    <div class="graf"><h3>Por que a IA chamou a equipe</h3><p class="nota">Cada motivo é uma chance de ensinar a IA: o que se repete vira resposta em Ajustes → "O que a IA sabe" (ou regra), e ela passa a resolver sozinha.</p>
      ${m.chamadas.map((g) => `<details class="mel"><summary><b>${esc(motivoTxt(g.motivo))}</b>${TECNICO.has(g.motivo) ? ' <small>(falha técnica)</small>' : ''} <span class="n">${g.n}</span></summary>
        <div class="lista">${g.itens.map((x) => `<div class="row clk" data-c="${esc(x.conversa_id)}"><div class="tx"><b>${esc(quemTxt(x))}${x.pedido ? ' · ' + esc(x.pedido) : ''}</b><small>${esc(x.resumo || 'sem resumo')}</small></div><span class="quando">${esc(quandoTxt(x.quando))}</span></div>`).join('')}</div></details>`).join('') || '<p class="vazio">A IA não chamou a equipe no período.</p>'}</div>
    <div class="graf"><h3>Conversou e não pediu</h3><p class="nota">Clientes que escreveram no período e não têm pedido no sistema pelo mesmo número (quem pediu por telefone ou no balcão aparece aqui também). As últimas mensagens mostram a dúvida ou o motivo.</p>
      <div class="lista">${m.sem_pedido.map((x) => `<div class="row clk" data-c="${esc(x.conversa_id)}"><div class="tx"><b>${esc(quemTxt(x))}</b>${x.recebeu_link ? ' <span class="tag">recebeu o link</span>' : ''}${x.chamou_equipe ? ` <span class="tag">chamou a equipe: ${esc(motivoTxt(x.chamou_equipe))}</span>` : ''}<small>${x.mensagens.map(esc).join(' / ')}</small></div><span class="quando">${esc(quandoTxt(x.quando))}</span></div>`).join('') || '<p class="vazio">Ninguém no período.</p>'}</div></div>`;
  $$('#ia-corpo [data-d]').forEach((b) => b.onclick = () => iaMelhorar(tok, +b.dataset.d));
  $$('#ia-corpo [data-c]').forEach((r) => r.onclick = () => abrirConversa(r.dataset.c));
  const txt = () => [`*IA do WhatsApp: para melhorar* (últimos ${dias} dias)`, `${m.conversas} conversas · chamou a equipe ${totalCh}x · ${m.sem_pedido.length} conversaram e não pediram`, '',
    '*Por que chamou a equipe*', ...m.chamadas.map((g) => `• ${motivoTxt(g.motivo)}: ${g.n}${g.itens.slice(0, 3).map((x) => x.resumo ? `\n   - ${x.resumo}` : '').join('')}`), '',
    '*Conversou e não pediu (últimas mensagens)*', ...m.sem_pedido.slice(0, 15).map((x) => `• ${x.mensagens.slice(-2).join(' / ')}`)].join('\n');
  $('#mel-copiar').onclick = () => navigator.clipboard?.writeText(txt()).then(() => toast('Resumo copiado: cole no grupo'), () => modal('Resumo', `<pre style="white-space:pre-wrap;font-size:.85rem">${esc(txt())}</pre>`));
}

async function iaEventos(tok, nivel = '') {
  const l = await api('/admin/ia/eventos' + (nivel ? '?nivel=' + nivel : '')); if (!vivo(tok)) return;
  $('#ia-corpo').innerHTML = `<div class="abas">${[['', 'Todos'], ['aviso', 'Avisos'], ['erro', 'Erros']].map(([k, n]) => `<button data-n="${k}" class="${k === nivel ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="lista">${l.map((e) => `<div class="row ev ${esc(e.nivel)}"${e.conversa_id && e.canal === 'whatsapp' ? ` data-c="${esc(e.conversa_id)}" style="cursor:pointer"` : ''}><span class="emo">${e.nivel === 'erro' ? '⛔' : e.nivel === 'aviso' ? '⚠️' : 'ℹ️'}</span><div class="tx"><b>${esc(rotuloEvento(e))}</b><small>${esc(quando(e.criado_em))}${e.nome || e.telefone ? ' · ' + esc(e.canal === 'teste' ? 'Testar IA' : nomeConv(e)) : ''}</small></div></div>`).join('') || '<p class="vazio">Nada por aqui. ✅</p>'}</div>`;
  $$('#ia-corpo [data-n]').forEach((b) => b.onclick = () => iaEventos(tok, b.dataset.n));
  $$('#ia-corpo [data-c]').forEach((r) => r.onclick = () => abrirConversa(r.dataset.c));
}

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
