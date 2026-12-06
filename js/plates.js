// Plates come from data/plates.json. Add a plate there and it shows up on
// the home grid and gets its own page (plate.html?p=<id>).
(function () {
  var grid = document.querySelector('.plate-grid');
  var page = document.querySelector('.plate-page');
  if (!grid && !page) return;

  function esc(s) {
    return String(s || '').replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function media(p, cls) {
    var src = (cls === 'tile' && p.tile) || p.image;
    if (src) return '<img class="' + cls + '" src="' + esc(src) + '" alt="' + esc(p.title + ', ' + p.name) + '" loading="lazy">';
    return '<span class="' + cls + ' placeholder">' + esc(p.title) + '</span>';
  }

  fetch('data/plates.json')
    .then(function (r) { return r.json(); })
    .then(function (plates) {
      if (grid) buildGrid(plates);
      if (page) buildPage(plates);
    });

  function buildGrid(plates) {
    grid.innerHTML = plates.map(function (p, i) {
      return '<li><a href="plate.html?p=' + encodeURIComponent(p.id) + '" style="--i:' + i + '" aria-label="' + esc(p.title + ': ' + p.name) + '">' +
        media(p, 'tile') + '<span class="plate-cap">' + esc(p.title + ' · ' + p.name) + '</span></a></li>';
    }).join('');
  }

  function buildPage(plates) {
    var id = new URLSearchParams(location.search).get('p') || plates[0].id;
    var i = Math.max(0, plates.findIndex(function (p) { return p.id === id; }));
    var p = plates[i];
    var next = plates[(i + 1) % plates.length];

    document.title = p.title + ' · ' + p.name + ' | Maria Carmerita Gaddi';
    page.querySelector('.plate-title').textContent = p.title;
    page.querySelector('.plate-year').textContent = p.year;
    var box = page.querySelector('.plate-media');
    var alt = esc(p.title + ', ' + p.name);
    function show(src) {
      box.innerHTML = '<a href="' + esc(src) + '" target="_blank" rel="noopener"><img class="plate-img" src="' + esc(src) + '" alt="' + alt + '"></a>';
    }
    if (p.image) show(p.image);
    else box.innerHTML = media(p, 'plate-img');

    // plates with several sheets/photos get a row of thumbnails
    var pages = page.querySelector('.plate-pages');
    var list = p.images || [];
    if (pages && list.length > 1) {
      pages.innerHTML = list.map(function (src, n) {
        return '<li><button type="button" data-src="' + esc(src) + '" aria-label="Page ' + (n + 1) + '"' +
          (n === 0 ? ' aria-current="true"' : '') + '><img src="' + esc(src) + '" alt="" loading="lazy"></button></li>';
      }).join('');
      pages.hidden = false;
      pages.addEventListener('click', function (e) {
        var b = e.target.closest('button');
        if (!b) return;
        show(b.dataset.src);
        pages.querySelectorAll('button').forEach(function (x) { x.removeAttribute('aria-current'); });
        b.setAttribute('aria-current', 'true');
      });
    }

    var meta = [p.name, p.class, p.software].filter(Boolean).map(esc).join('<br>');
    page.querySelector('.plate-meta').innerHTML = meta;
    page.querySelector('.plate-desc').textContent = p.description || '';

    var link = page.querySelector('.plate-next');
    link.href = 'plate.html?p=' + encodeURIComponent(next.id);
    link.querySelector('span').textContent = next.title;

    // let the scramble effect pick up the new title
    var t = page.querySelector('.plate-title');
    delete t.dataset.text;
    t.dispatchEvent(new Event('mouseenter'));
  }
})();
