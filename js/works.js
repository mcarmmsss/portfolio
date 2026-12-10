// Gallery sections (Other Interior Design Works, 3D Works, Other Works).
// Each section reads data/<data-works>.json. Leave "image" empty to show a grey placeholder.
// "image" is the tile. Add "images" for a set of pictures and "video" for a YouTube embed.
(function () {
  var sections = document.querySelectorAll('[data-works]');
  var view = document.querySelector('.work-view');
  if (!sections.length || !view) return;

  var lists = {};
  var items = [];
  var current = 0;

  function esc(s) {
    return String(s || '').replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function line(w) {
    return [w.title, w.type, w.year, w.software].filter(Boolean).join(' | ');
  }

  function media(w, cls) {
    if (w.image) return '<img class="' + cls + '" src="' + esc(w.image) + '" alt="' + esc(w.title) + '" loading="lazy">';
    return '<span class="' + cls + ' work-placeholder">' + esc(w.title) + '</span>';
  }

  function card(w, i) {
    var rest = [w.type, w.year, w.software].filter(Boolean).join(' | ');
    return '<li><button type="button" class="work" data-i="' + i + '" aria-label="' + esc(line(w)) + '">' +
      media(w, 'work-media') + '<span class="work-line"><span>' + esc(w.title) + '</span>' +
      (rest ? '<span class="work-rest"> | ' + esc(rest) + '</span>' : '') + '</span></button></li>';
  }

  sections.forEach(function (sec) {
    var name = sec.dataset.works;
    var grid = sec.querySelector('.mosaic, .strip');
    var caption = sec.querySelector('.strip-caption');

    fetch('data/' + name + '.json')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        lists[name] = data.items || [];
        grid.innerHTML = lists[name].map(card).join('');
        if (caption) caption.textContent = data.intro || '';
        if (grid.classList.contains('mosaic') && lists[name].length > 5) addViewAll(grid, lists[name].length);
        if (grid.classList.contains('strip')) addCounter(sec, grid, lists[name].length);
      });

    sec.addEventListener('click', function (e) {
      var b = e.target.closest('.work');
      if (b) open(lists[name], +b.dataset.i);
    });

    // strip arrows: one card at a time
    sec.querySelectorAll('.strip-arrow').forEach(function (a) {
      a.addEventListener('click', function () {
        var c = grid.querySelector('li');
        var step = c ? c.getBoundingClientRect().width : 300;
        grid.scrollBy({ left: a.classList.contains('next') ? step : -step, behavior: 'smooth' });
      });
    });
  });

  // phones show the first few tiles, then a link for the rest
  function addViewAll(grid, n) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'view-all';
    b.textContent = 'View all ' + n;
    b.addEventListener('click', function () {
      var open = grid.classList.toggle('show-all');
      b.textContent = open ? 'Show less' : 'View all ' + n;
      if (!open) grid.scrollIntoView({ block: 'start' });
    });
    grid.after(b);
  }

  // "1 / 6" under the strip so it's clear it swipes
  function addCounter(sec, grid, n) {
    var c = document.createElement('p');
    c.className = 'strip-count';
    sec.querySelector('.strip-wrap').after(c);
    function update() {
      var li = grid.querySelector('li');
      var w = li ? li.getBoundingClientRect().width : 1;
      var i = Math.min(n, Math.round(grid.scrollLeft / w) + 1);
      c.textContent = i + ' / ' + n;
    }
    grid.addEventListener('scroll', update, { passive: true });
    update();
  }

  // ---- detail view ----
  // a work can have "images": [...] (a set from one project) and/or "video"
  // (a YouTube embed link). They show as a row of thumbnails under the picture.
  var pages = view.querySelector('.work-pages');

  function sheets(w) {
    var list = (w.images && w.images.length ? w.images : (w.image ? [w.image] : [])).map(function (src) { return { src: src }; });
    if (w.video) list.unshift({ video: w.video, src: w.image });
    return list;
  }

  function showSheet(w, s) {
    var box = view.querySelector('.work-big');
    if (s && s.video) {
      box.innerHTML = '<iframe class="work-big-media" src="' + esc(s.video) + '" title="' + esc(w.title) + '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe>';
    } else if (s) {
      box.innerHTML = '<img class="work-big-media" src="' + esc(s.src) + '" alt="' + esc(w.title) + '">';
    } else {
      box.innerHTML = media(w, 'work-big-media');
    }
  }

  function fill() {
    var w = items[current];
    view.querySelector('.work-title').textContent = w.title;
    view.querySelector('.work-year').textContent = w.year;
    view.querySelector('.work-meta').textContent = [w.type, w.software].filter(Boolean).join(' | ');
    view.querySelector('.work-desc').textContent = w.description || '';
    var list = sheets(w);
    showSheet(w, list[0]);
    if (!pages) return;
    pages.hidden = list.length < 2;
    pages.innerHTML = list.length < 2 ? '' : list.map(function (s, n) {
      return '<li><button type="button" data-n="' + n + '" aria-label="' + (s.video ? 'Video' : 'Image ' + (n + 1)) + '"' +
        (n === 0 ? ' aria-current="true"' : '') + (s.video ? ' class="is-video"' : '') + '>' +
        (s.src ? '<img src="' + esc(s.src) + '" alt="" loading="lazy">' : '') + '</button></li>';
    }).join('');
  }

  if (pages) pages.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    showSheet(items[current], sheets(items[current])[+b.dataset.n]);
    pages.querySelectorAll('button').forEach(function (x) { x.removeAttribute('aria-current'); });
    b.setAttribute('aria-current', 'true');
  });

  function open(list, i) {
    items = list;
    current = i;
    fill();
    if (view.showModal) view.showModal(); else view.setAttribute('open', '');
    document.body.classList.add('viewing');
    history.pushState({ view: 1 }, '');
    pushed = true;
  }

  // the phone's back button closes the viewer instead of leaving the page
  var pushed = false;
  addEventListener('popstate', function () {
    pushed = false;
    if (view.open) close();
  });

  function done() {
    document.body.classList.remove('viewing');
    if (pushed) { pushed = false; history.back(); }
  }

  function close() {
    view.querySelector('.work-big').innerHTML = '';
    if (view.close) view.close(); else view.removeAttribute('open');
    done();
  }

  function step(d) {
    current = (current + d + items.length) % items.length;
    fill();
  }

  view.addEventListener('close', done); // Esc key
  view.querySelector('.work-close').addEventListener('click', close);
  view.querySelector('.view-arrow.prev').addEventListener('click', function () { step(-1); });
  view.querySelector('.view-arrow.next').addEventListener('click', function () { step(1); });
  // click on the dimmed backdrop closes it
  view.addEventListener('click', function (e) { if (e.target === view) close(); });
  // swipe left/right on the picture
  var sx = null, sy = 0;
  var big = view.querySelector('.work-big');
  big.addEventListener('touchstart', function (e) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  big.addEventListener('touchend', function (e) {
    if (sx === null) return;
    var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    sx = null;
  });
  view.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
})();
