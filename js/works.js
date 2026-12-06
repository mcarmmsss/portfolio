// Gallery sections (Other Interior Design Works, 3D Works, Other Works).
// Each section reads data/<data-works>.json. Leave "image" empty to show a grey placeholder.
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
    return [w.title, w.type, w.year, w.software].filter(Boolean).join(' · ');
  }

  function media(w, cls) {
    if (w.image) return '<img class="' + cls + '" src="' + esc(w.image) + '" alt="' + esc(w.title) + '" loading="lazy">';
    return '<span class="' + cls + ' work-placeholder">' + esc(w.title) + '</span>';
  }

  function card(w, i) {
    return '<li><button type="button" class="work" data-i="' + i + '" aria-label="' + esc(line(w)) + '">' +
      media(w, 'work-media') + '<span class="work-line">' + esc(line(w)) + '</span></button></li>';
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

  // ---- detail view ----
  function fill() {
    var w = items[current];
    view.querySelector('.work-title').textContent = w.title;
    view.querySelector('.work-year').textContent = w.year;
    view.querySelector('.work-meta').textContent = [w.type, w.software].filter(Boolean).join(' · ');
    view.querySelector('.work-desc').textContent = w.description || '';
    view.querySelector('.work-big').innerHTML = media(w, 'work-big-media');
  }

  function open(list, i) {
    items = list;
    current = i;
    fill();
    if (view.showModal) view.showModal(); else view.setAttribute('open', '');
    document.body.classList.add('viewing');
  }

  function close() {
    if (view.close) view.close(); else view.removeAttribute('open');
  }

  function step(d) {
    current = (current + d + items.length) % items.length;
    fill();
  }

  view.addEventListener('close', function () { document.body.classList.remove('viewing'); });
  view.querySelector('.work-close').addEventListener('click', close);
  view.querySelector('.view-arrow.prev').addEventListener('click', function () { step(-1); });
  view.querySelector('.view-arrow.next').addEventListener('click', function () { step(1); });
  // click on the dimmed backdrop closes it
  view.addEventListener('click', function (e) { if (e.target === view) close(); });
  view.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
})();
