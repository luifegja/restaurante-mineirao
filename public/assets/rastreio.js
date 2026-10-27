/* Rastreio de origem do Mineirão (site + cardápio).
   - Lê ?origem= (ou utm_source) da URL e guarda primeiro e último toque no navegador.
   - Todo link .js-zap vira wa.me com a mensagem + etiqueta da origem, ex.: "... [IG]".
     Assim o restaurante sabe, no próprio WhatsApp, de onde veio cada pedido.
   - Cliques com [data-ev] e eventos do cardápio vão para window.dataLayer (pronto para GTM/GA4/Meta).
   Links de cada canal:
     bio do Instagram  → /cardapio/?origem=ig
     QR na sacola iFood → /cardapio/?origem=ifood
     Google Meu Negócio → /cardapio/?origem=gmn
     QR na mesa/balcão  → /cardapio/?origem=qr
     TikTok             → /cardapio/?origem=tiktok */
(function () {
  var ZAP = '5513981919888';
  var TAGS = { ifood: 'IF', ig: 'IG', instagram: 'IG', gmn: 'GMN', google: 'GADS', qr: 'QR', mesa: 'QR', site: 'SITE', tiktok: 'TT', zap: 'ZAP', indicacao: 'IND', direto: 'DIR' };
  var ls = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
             set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  var q = new URLSearchParams(location.search);
  var url = (q.get('origem') || q.get('utm_source') || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (url) { ls.set('mn_origem', url); if (!ls.get('mn_origem_1')) ls.set('mn_origem_1', url); }
  var origem = url || ls.get('mn_origem') || (document.referrer && document.referrer.indexOf(location.host) < 0 ? 'site' : 'direto');
  var tag = TAGS[origem] || origem.toUpperCase().slice(0, 6);

  window.dataLayer = window.dataLayer || [];
  function ev(nome, dados) {
    var d = { event: nome, origem: origem, origem_primeira: ls.get('mn_origem_1') || origem };
    for (var k in dados || {}) d[k] = dados[k];
    window.dataLayer.push(d);
  }
  function zap(msg) { return 'https://wa.me/' + ZAP + '?text=' + encodeURIComponent(msg + '\n\n[' + tag + ']'); }

  window.MN = { origem: origem, tag: tag, zap: zap, ev: ev, ls: ls };

  document.querySelectorAll('.js-zap').forEach(function (a) {
    a.href = zap(a.getAttribute('data-msg') || 'Olá!');
    a.target = '_blank'; a.rel = 'noopener';
  });
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-ev]');
    if (el) ev('clique', { rotulo: el.getAttribute('data-ev'), whatsapp: el.classList.contains('js-zap') });
  });
  ev('page_view_mn', { pagina: location.pathname });
})();
