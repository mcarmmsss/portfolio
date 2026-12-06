(function () {
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var phone = window.matchMedia('(max-width: 900px)');
  var body = document.body;
  var header = document.querySelector('.site-header');

  // header: back + menu icons appear after leaving the cover
  // (inner pages keep them on all the time)
  if (!body.classList.contains('light')) {
    var onScroll = function () {
      header.classList.toggle('scrolled', window.scrollY > window.innerHeight * 0.6);
    };
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  var back = document.querySelector('.back-btn');
  if (back) back.addEventListener('click', function () {
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  });

  // menu: on phones it opens the full menu, on desktop it hides/shows the links
  var menuBtn = document.querySelector('.menu-btn');
  function closeMenu() {
    body.classList.remove('nav-open');
    menuBtn.setAttribute('aria-expanded', 'false');
  }
  if (menuBtn) {
    menuBtn.addEventListener('click', function () {
      if (phone.matches) {
        var open = body.classList.toggle('nav-open');
        menuBtn.setAttribute('aria-expanded', open);
      } else {
        var hidden = body.classList.toggle('nav-hidden');
        menuBtn.setAttribute('aria-expanded', !hidden);
      }
    });
    document.querySelectorAll('.nav-list a').forEach(function (a) {
      a.addEventListener('click', closeMenu);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeMenu();
    });
    phone.addEventListener('change', closeMenu);
  }

  // font scramble: each word shuffles through its own letters
  function scramble(el, duration) {
    if (reduce || el._busy) return;
    var target = el.dataset.text || (el.dataset.text = el.textContent);
    // letters of the word each character belongs to
    var pools = [];
    target.split(/(\s+)/).forEach(function (w) {
      for (var j = 0; j < w.length; j++) pools.push(w);
    });
    var start = performance.now();
    el._busy = true;
    (function frame(now) {
      var p = Math.min(1, (now - start) / duration);
      var out = '';
      for (var i = 0; i < target.length; i++) {
        var c = target[i];
        var settle = (i / target.length) * 0.7 + 0.3;
        var w = pools[i];
        out += (/\s/.test(c) || p >= settle) ? c : w[(Math.random() * w.length) | 0];
      }
      el.textContent = out;
      if (p < 1) requestAnimationFrame(frame);
      else { el.textContent = target; el._busy = false; }
    })(start);
  }

  document.querySelectorAll('[data-scramble]').forEach(function (el) {
    el.addEventListener('mouseenter', function () { scramble(el, 550); });
    el.addEventListener('focus', function () { scramble(el, 550); });
    if (el.hasAttribute('data-scramble-load')) {
      (document.fonts ? document.fonts.ready : Promise.resolve()).then(function () { scramble(el, 1300); });
    }
  });

  // headings scramble once when they scroll into view
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { scramble(en.target, 900); io.unobserve(en.target); }
      });
    }, { threshold: 0.6 });
    document.querySelectorAll('h2[data-scramble]').forEach(function (h) { io.observe(h); });

    // underline the menu link for the section on screen
    var links = {};
    document.querySelectorAll('.nav-list a[href^="#"]').forEach(function (a) { links[a.getAttribute('href').slice(1)] = a; });
    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        for (var k in links) links[k].removeAttribute('aria-current');
        if (links[en.target.id]) links[en.target.id].setAttribute('aria-current', 'true');
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    document.querySelectorAll('main > section[id]').forEach(function (s) { spy.observe(s); });
  }
})();
