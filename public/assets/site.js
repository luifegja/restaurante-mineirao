/* Mineirão · animações e interações do site (GSAP + ScrollTrigger, CSS 3D).
   Princípios:
   - Sem JS ou com prefers-reduced-motion, o HTML já é a versão completa e estática.
   - Só transform/opacity; vídeos e anel param fora da tela.
   - Fotos vêm de assets/fotos/site/<slot>-600|1200.webp (pecas/fotos_site.py): trocar foto não mexe aqui. */
(function () {
  var html = document.documentElement;
  var RM = html.classList.contains('rm');
  var FINO = matchMedia('(pointer: fine)').matches;
  var LARGO = function () { return innerWidth > 960; };
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };

  /* ---------- placeholders: cor dominante + borrado enquanto a foto carrega ---------- */
  fetch('assets/fotos/site/slots.json').then(function (r) { return r.json(); }).then(function (m) {
    $$('img[src*="fotos/site/"]').forEach(function (img) {
      var slot = (img.getAttribute('src').match(/site\/(.+)-\d+\.webp/) || [])[1];
      var d = m[slot]; if (!d || img.complete) return;
      img.style.background = d.cor + ' url(' + d.lqip + ') center/cover';
      img.addEventListener('load', function () { img.style.background = ''; }, { once: true });
    });
  }).catch(function () {});

  /* ---------- vídeos: carregam perto da tela, tocam só visíveis ---------- */
  var vids = $$('video[data-auto]');
  if (!RM && 'IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        var v = e.target;
        if (e.isIntersecting) {
          if (!v.src) { v.src = v.dataset.src; }
          var p = v.play(); if (p && p.catch) p.catch(function () {});
        } else { v.pause(); }
      });
    }, { rootMargin: '200px 0px' });
    vids.forEach(function (v) { io.observe(v); });
  }

  /* ---------- lightbox ---------- */
  var luz = $('.luz');
  function abreLuz(img) {
    var s = img.currentSrc || img.src;
    $('img', luz).src = s.replace('-600.webp', '-1200.webp');
    $('img', luz).alt = img.alt; $('p', luz).textContent = img.alt;
    luz.classList.add('on');
  }
  luz.addEventListener('click', function () { luz.classList.remove('on'); });
  addEventListener('keydown', function (e) { if (e.key === 'Escape') luz.classList.remove('on'); });

  /* ---------- anel 3D da galeria (sem GSAP: funciona mesmo se o CDN falhar) ---------- */
  var anel = $('.anel'), rot = $('.anel-rot', anel), figs = $$('figure', rot);
  figs.forEach(function (f) { f.addEventListener('click', function () { if (!arrastou) abreLuz($('img', f)); }); });
  var arrastou = false;
  if (!RM) {
    anel.classList.add('anel-on');
    var n = figs.length, passo = 360 / n, ang = 0, vel = -0.06, alvo = null, raio = 0, visivel = false, arr = null;
    var mede = function () {
      var cw = innerWidth < 600 ? 150 : innerWidth < 960 ? 190 : 230;
      anel.style.setProperty('--cw', cw + 'px');
      raio = Math.round((cw / 2 + 14) / Math.tan(Math.PI / n));
    };
    mede(); addEventListener('resize', mede);
    var desenha = function () {
      rot.style.transform = 'rotateX(-9deg) translateZ(' + (-raio) + 'px) rotateY(' + ang + 'deg)';
      figs.forEach(function (f, i) {
        var a = i * passo, c = Math.cos((a + ang) * Math.PI / 180);
        f.style.transform = 'rotateY(' + a + 'deg) translateZ(' + raio + 'px)';
        f.style.opacity = (0.22 + 0.78 * (c + 1) / 2).toFixed(3);
        f.style.filter = 'brightness(' + (0.55 + 0.45 * (c + 1) / 2).toFixed(3) + ')';
      });
    };
    var loop = function () {
      if (!visivel) return;
      if (alvo !== null) { var d = alvo - ang; ang += d * 0.12; if (Math.abs(d) < 0.05) { ang = alvo; alvo = null; } }
      else if (!arr) { ang += vel; vel += (-0.06 - vel) * 0.02; }
      desenha(); requestAnimationFrame(loop);
    };
    new IntersectionObserver(function (es) { visivel = es[0].isIntersecting; if (visivel) requestAnimationFrame(loop); }).observe(anel);
    anel.addEventListener('pointerdown', function (e) { arr = { x: e.clientX, a: ang, t: e.timeStamp, ult: e.clientX }; arrastou = false; alvo = null; });
    addEventListener('pointermove', function (e) {
      if (!arr) return; var dx = e.clientX - arr.x; if (Math.abs(dx) > 6) arrastou = true;
      vel = (e.clientX - arr.ult) * 0.25; arr.ult = e.clientX; ang = arr.a + dx * 0.3;
    });
    addEventListener('pointerup', function () { arr = null; setTimeout(function () { arrastou = false; }, 50); });
    anel.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); alvo = Math.round(ang / passo) * passo + (e.key === 'ArrowLeft' ? passo : -passo); }
      if (e.key === 'Enter') { var i = ((Math.round(-ang / passo) % n) + n) % n; abreLuz($('img', figs[i])); }
    });
    desenha();
  }

  /* ---------- coverflow dos pratos: giro 3D pela distância do centro ---------- */
  var trilho = $('.trilho-p'), pratos = $$('.prato', trilho);
  function coverflow() {
    var cx = innerWidth / 2;
    pratos.forEach(function (p) {
      var r = p.getBoundingClientRect(), d = (r.left + r.width / 2 - cx) / (r.width * 1.2);
      d = Math.max(-2.2, Math.min(2.2, d));
      p.style.transform = 'rotateY(' + (-d * 22).toFixed(2) + 'deg) translateZ(' + (-Math.abs(d) * 120).toFixed(1) + 'px) scale(' + (1 - Math.abs(d) * 0.06).toFixed(3) + ')';
      p.style.zIndex = String(10 - Math.round(Math.abs(d) * 3));
    });
  }
  if (!RM) { trilho.addEventListener('scroll', coverflow, { passive: true }); addEventListener('resize', coverflow); coverflow(); }
  $$('.pratos .setas button').forEach(function (b) {
    b.addEventListener('click', function () { andaPrato(+b.dataset.dir); });
  });
  trilho.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { e.preventDefault(); andaPrato(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); andaPrato(-1); }
  });
  var andaPrato = function (dir) { trilho.scrollBy({ left: dir * (pratos[0].offsetWidth + 28), behavior: RM ? 'auto' : 'smooth' }); };

  /* ---------- pilha de comentários ---------- */
  var coment = $('.coment'), cards = $$('blockquote', coment);
  function arrumaPilha() {
    cards.forEach(function (c, i) {
      c.style.transform = 'translateY(' + (i * 14) + 'px) translateZ(' + (-i * 40) + 'px) rotate(' + (i ? (i % 2 ? 2.5 : -2) : 0) + 'deg)';
      c.style.zIndex = String(10 - i); c.style.opacity = i > 2 ? '0' : String(1 - i * 0.12);
      c.classList.toggle('atras', i > 0);
      c.style.transition = RM ? 'none' : 'transform .6s cubic-bezier(.2,.8,.2,1), opacity .6s';
    });
  }
  if (!RM) {
    coment.classList.add('pilha-on'); arrumaPilha();
    var proxima = function () { cards.push(cards.shift()); arrumaPilha(); };
    coment.addEventListener('click', function () { proxima(); clearInterval(tPilha); });
    var tPilha = setInterval(function () { if (coment.getBoundingClientRect().top < innerHeight && !document.hidden) proxima(); }, 4200);
  }

  /* ---------- nav some ao descer, volta ao subir + progresso ---------- */
  var nav = $('.nav'), prog = $('.progresso'), yAnt = 0;
  addEventListener('scroll', function () {
    var y = scrollY, h = document.documentElement.scrollHeight - innerHeight;
    prog.style.transform = 'scaleX(' + (h > 0 ? y / h : 0) + ')';
    if (!RM) nav.classList.toggle('some', y > yAnt && y > 400);
    yAnt = y;
  }, { passive: true });

  /* ---------- daqui pra baixo: GSAP (se o CDN falhar, o resto acima continua) ---------- */
  function comGsap(fn, t) {
    if (window.gsap && window.ScrollTrigger) return fn();
    if ((t || 0) > 40) { html.classList.remove('intro-on'); html.classList.add('sem-gsap'); return; }
    setTimeout(function () { comGsap(fn, (t || 0) + 1); }, 100);
  }

  comGsap(function () {
    var g = window.gsap, ST = window.ScrollTrigger;
    g.registerPlugin(ST);

    // contadores (rodam também com movimento reduzido? não: lá o número já está escrito)
    function conta(el) {
      var fim = parseFloat(el.dataset.conta), dec = +(el.dataset.dec || 0), mais = el.hasAttribute('data-mais'), o = { v: 0 };
      g.to(o, { v: fim, duration: 1.6, ease: 'power2.out', scrollTrigger: { trigger: el, start: 'top 90%', once: true },
        onUpdate: function () { el.textContent = o.v.toFixed(dec).replace('.', ',') + (mais ? '+' : ''); } });
    }
    if (RM) { html.classList.remove('intro-on'); return; }
    $$('[data-conta]').forEach(conta);

    /* intro: brasão entra, brilho dourado, cortina sobe */
    var intro = $('.intro');
    if (html.classList.contains('intro-on')) {
      try { sessionStorage.setItem('mn_intro', '1'); } catch (e) {}
      var br = $('.br', intro), ouro = $('.br .ouro', intro);
      var tl = g.timeline({ onComplete: function () { html.classList.remove('intro-on'); heroEntra(); } });
      tl.from(br, { scale: 0.6, opacity: 0, filter: 'blur(14px)', duration: 0.8, ease: 'power3.out' })
        .fromTo(ouro, { filter: 'brightness(1)' }, { filter: 'brightness(1.8)', duration: 0.25, yoyo: true, repeat: 1 }, '-=0.15')
        .to(intro, { yPercent: -100, duration: 0.7, ease: 'power4.inOut' }, '+=0.1');
      var pula = function () { tl.progress(1); };
      addEventListener('wheel', pula, { once: true, passive: true });
      addEventListener('touchstart', pula, { once: true, passive: true });
      intro.addEventListener('click', pula);
    } else { heroEntra(); }

    /* hero: título palavra por palavra, mão escrevendo, fotos chegando em profundidade */
    function heroEntra() {
      var h1 = $('.hero h1');
      if (!h1.dataset.split) {
        h1.dataset.split = 1;
        (function quebra(no) {
          Array.prototype.slice.call(no.childNodes).forEach(function (c) {
            if (c.nodeType === 3) {
              var frag = document.createDocumentFragment();
              c.textContent.split(/(\s+)/).forEach(function (p) {
                if (!p) return;
                if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(p)); return; }
                var s = document.createElement('span'); s.className = 'w'; s.textContent = p; frag.appendChild(s);
              });
              no.replaceChild(frag, c);
            } else if (c.nodeType === 1) quebra(c);
          });
        })(h1);
      }
      g.set('.hero .wrap>div:first-child>*, .colagem', { opacity: 1 });
      g.set('.hero h1 .hl', { backgroundSize: '0% 100%' });
      var t = g.timeline({ defaults: { ease: 'power3.out' } });
      t.from('.hero .eyebrow', { y: 20, opacity: 0, duration: 0.5 })
        .from('.hero h1 .w', { yPercent: 110, rotateX: -60, opacity: 0, duration: 0.7, stagger: 0.06, transformOrigin: '50% 100%' }, '-=0.2')
        .to('.hero h1 .hl', { backgroundSize: '100% 100%', duration: 0.6, ease: 'power2.inOut' }, '-=0.2')
        .fromTo('.hero .mao', { clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)', duration: 0.8, ease: 'power2.inOut' }, '-=0.3')
        .from('.hero .lead, .hero .ctas .btn', { y: 24, opacity: 0, duration: 0.5, stagger: 0.08 }, '-=0.4')
        .from('.colagem figure', { z: -400, rotateY: 25, opacity: 0, duration: 1, stagger: 0.12 }, 0.2)
        .from('.colagem .selo', { scale: 0, rotate: -120, duration: 0.7, ease: 'back.out(2)' }, '-=0.5');
    }

    /* hero 3D: o conjunto inclina com o mouse/giroscópio e abre em leque no scroll */
    var palco = $('.palco');
    var rx = g.quickTo(palco, 'rotationX', { duration: 0.8, ease: 'power3' });
    var ry = g.quickTo(palco, 'rotationY', { duration: 0.8, ease: 'power3' });
    if (FINO) {
      $('.hero').addEventListener('pointermove', function (e) {
        var r = palco.getBoundingClientRect();
        ry(((e.clientX - r.left) / r.width - 0.5) * 18);
        rx(-((e.clientY - r.top) / r.height - 0.5) * 14);
      });
      $('.hero').addEventListener('pointerleave', function () { rx(0); ry(0); });
    } else if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission !== 'function') {
      addEventListener('deviceorientation', function (e) {
        if (e.gamma == null) return;
        ry(Math.max(-12, Math.min(12, e.gamma / 3))); rx(Math.max(-10, Math.min(10, (e.beta - 45) / 4)));
      });
    }
    g.timeline({ scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: 0.6 } })
      .to('.colagem .f1', { x: -40, y: 60, rotate: -9, z: -120 }, 0)
      .to('.colagem .f2', { x: 60, y: -30, rotate: 10, z: 160 }, 0)
      .to('.colagem .f3', { x: 30, y: 90, rotate: -6, z: 260 }, 0)
      .to('.colagem .selo', { y: -60, rotate: 20 }, 0)
      .to('.vapor', { opacity: 0 }, 0);

    /* pratos: no desktop a rolagem vertical vira horizontal (pin); no celular, swipe */
    var mm = g.matchMedia();
    mm.add('(min-width: 961px)', function () {
      var sec = $('.pratos'); sec.classList.add('pin-on');
      var dist = function () { return trilho.scrollWidth - innerWidth; };
      var tw = g.to(trilho, { x: function () { return -dist(); }, ease: 'none',
        scrollTrigger: { trigger: sec, start: 'top top', end: function () { return '+=' + dist(); }, pin: true, scrub: 0.8, invalidateOnRefresh: true, onUpdate: coverflow } });
      var setas = $$('.pratos .setas button');
      var ir = function (dir) {
        var st = tw.scrollTrigger, um = (pratos[0].offsetWidth + 28) / dist() * (st.end - st.start);
        scrollTo({ top: Math.min(st.end, Math.max(st.start, scrollY + dir * um)), behavior: 'smooth' });
      };
      andaPrato = ir;
      return function () { sec.classList.remove('pin-on'); g.set(trilho, { x: 0 }); andaPrato = function (dir) { trilho.scrollBy({ left: dir * (pratos[0].offsetWidth + 28), behavior: 'smooth' }); }; };
    });
    g.from('.prato', { y: 80, opacity: 0, rotateX: 25, duration: 0.9, stagger: 0.06, ease: 'power3.out',
      scrollTrigger: { trigger: '.pratos', start: 'top 75%', once: true }, onComplete: coverflow });

    /* revelação suave dos títulos e blocos */
    $$('section .eyebrow, section h2, section .lead, .nota-preco').forEach(function (el) {
      if (el.closest('.hero')) return;
      g.from(el, { y: 36, opacity: 0, duration: 0.8, ease: 'power3.out', scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
    });

    /* ofertas: entram girando em Y; preços carimbam */
    g.from('.oferta', { rotateY: -35, z: -200, opacity: 0, duration: 1, stagger: 0.15, ease: 'power3.out', transformOrigin: '0% 50%',
      scrollTrigger: { trigger: '.ofertas', start: 'top 80%', once: true } });
    g.from('.oferta li b', { scale: 2.2, opacity: 0, rotate: -12, duration: 0.5, stagger: 0.07, ease: 'back.out(3)',
      scrollTrigger: { trigger: '.ofertas', start: 'top 60%', once: true } });
    if (FINO) $$('.oferta').forEach(function (c) {
      var tx = g.quickTo(c, 'rotationX', { duration: 0.5 }), ty = g.quickTo(c, 'rotationY', { duration: 0.5 });
      c.addEventListener('pointermove', function (e) {
        var r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
        ty((x - 0.5) * 14); tx(-(y - 0.5) * 12);
        c.style.setProperty('--gx', x * 100 + '%'); c.style.setProperty('--gy', y * 100 + '%');
      });
      c.addEventListener('pointerleave', function () { tx(0); ty(0); });
    });

    /* história: cortina diagonal + parallax interno */
    g.fromTo('.historia figure', { clipPath: 'polygon(0 0, 0 0, 0 100%, 0 100%)' },
      { clipPath: 'polygon(0 0, 100% 0, 100% 100%, 0 100%)', duration: 1.2, ease: 'power3.inOut', scrollTrigger: { trigger: '.historia', start: 'top 75%', once: true } });
    g.to('.historia figure img', { yPercent: -10, ease: 'none', scrollTrigger: { trigger: '.historia', start: 'top bottom', end: 'bottom top', scrub: true } });
    g.from('.numeros div', { y: 40, opacity: 0, rotateX: -40, duration: 0.7, stagger: 0.1, scrollTrigger: { trigger: '.numeros', start: 'top 90%', once: true } });

    /* galeria: o anel entra subindo */
    g.from('.anel', { y: 120, opacity: 0, rotateX: 30, duration: 1.2, ease: 'power3.out', scrollTrigger: { trigger: '.anel', start: 'top 85%', once: true } });

    /* avaliações: estrelas acendem em sequência */
    g.from('.estrelas i', { scale: 0, rotate: -180, opacity: 0, duration: 0.5, stagger: 0.12, ease: 'back.out(3)', scrollTrigger: { trigger: '.estrelas', start: 'top 85%', once: true } });

    /* como chegar: itens em sequência, pino quica */
    g.from('.info > div', { x: -40, opacity: 0, duration: 0.6, stagger: 0.1, scrollTrigger: { trigger: '.info', start: 'top 80%', once: true } });
    g.from('.info > div:first-of-type svg', { y: -40, duration: 0.9, ease: 'bounce.out', scrollTrigger: { trigger: '.info', start: 'top 80%', once: true } });
    g.fromTo('.mapa', { clipPath: 'circle(0% at 50% 50%)' }, { clipPath: 'circle(75% at 50% 50%)', duration: 1.2, ease: 'power3.inOut', scrollTrigger: { trigger: '.mapa', start: 'top 85%', once: true } });

    /* CTA final: brasão gira como moeda */
    g.fromTo('.final .moeda', { rotateY: -540, scale: 0.4, opacity: 0 }, { rotateY: 0, scale: 1, opacity: 1, duration: 1.6, ease: 'power3.out', scrollTrigger: { trigger: '.final', start: 'top 75%', once: true } });

    /* botões magnéticos (só mouse) */
    if (FINO) $$('.ctas .btn, .nav .btn').forEach(function (b) {
      var bx = g.quickTo(b, 'x', { duration: 0.4 }), by = g.quickTo(b, 'y', { duration: 0.4 });
      b.addEventListener('pointermove', function (e) { var r = b.getBoundingClientRect(); bx((e.clientX - r.left - r.width / 2) * 0.25); by((e.clientY - r.top - r.height / 2) * 0.35); });
      b.addEventListener('pointerleave', function () { bx(0); by(0); });
    });

    addEventListener('load', function () { ST.refresh(); });
  });
})();
