// walker 风格交互：主题切换 / 移动端抽屉 / 导航高亮
(function () {
  var root = document.documentElement;
  var mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function applyTheme(t) {
    root.setAttribute('data-theme', t);
    try { localStorage.setItem('theme', t); } catch (e) {}
  }
  function systemTheme() { return mql && mql.matches ? 'dark' : 'light'; }

  var stored = null;
  try { stored = localStorage.getItem('theme'); } catch (e) {}
  if (stored === 'light' || stored === 'dark') {
    applyTheme(stored);
  } else {
    root.setAttribute('data-theme', systemTheme());
    if (mql) mql.addEventListener('change', function (e) {
      // 未手动选择时，跟随系统变化
      try { if (!localStorage.getItem('theme')) root.setAttribute('data-theme', e.matches ? 'dark' : 'light'); } catch (err) {}
    });
  }

  document.querySelectorAll('.theme-toggle').forEach(function (btn) {
    btn.addEventListener('click', function () {
      applyTheme(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    });
  });

  // 移动端抽屉
  var sidebar = document.getElementById('sidebar');
  var mask = document.getElementById('mask');
  var menuBtn = document.getElementById('menu-btn');
  var closeBtn = document.getElementById('menu-close');

  function openMenu() {
    if (!sidebar) return;
    sidebar.classList.add('open');
    if (mask) mask.classList.add('open');
    document.body.classList.add('menu-open');
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
  }
  function closeMenu() {
    if (!sidebar) return;
    sidebar.classList.remove('open');
    if (mask) mask.classList.remove('open');
    document.body.classList.remove('menu-open');
    if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
  }
  if (menuBtn) menuBtn.addEventListener('click', openMenu);
  if (mask) mask.addEventListener('click', closeMenu);
  if (closeBtn) closeBtn.addEventListener('click', closeMenu);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(); });
  document.querySelectorAll('.side-nav a').forEach(function (a) {
    a.addEventListener('click', closeMenu);
  });

  // 当前页高亮
  var file = location.pathname.split('/').pop() || 'index.html';
  var inPosts = /\/posts\//.test(location.pathname);
  document.querySelectorAll('.side-nav a[data-nav]').forEach(function (a) {
    var nav = a.getAttribute('data-nav');
    var active = false;
    if (nav === 'home' && (file === 'index.html' || file === '' || inPosts)) active = true;
    if (nav === 'archive' && file === 'archive.html') active = true;
    if (nav === 'tags' && file === 'tags.html') active = true;
    if (nav === 'links' && file === 'links.html') active = true;
    if (nav === 'about' && file === 'about.html') active = true;
    if (active) a.classList.add('active');
  });

  // ---------- 站内搜索（命令面板式）----------
  (function initSearch() {
    var overlay = document.getElementById('search-overlay');
    if (!overlay) return;
    var input = document.getElementById('search-input');
    var resultsEl = document.getElementById('search-results');
    var triggers = document.querySelectorAll('.search-open');
    var base = /\/posts\//.test(location.pathname) ? '../' : '';
    var data = null, loading = false, active = -1, lastFocus = null;

    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function openSearch() {
      lastFocus = document.activeElement;
      overlay.hidden = false;
      document.body.classList.add('search-open');
      input.value = '';
      render('');
      setTimeout(function () { input.focus(); }, 20);
      if (!data && !loading) loadData();
    }
    function closeSearch() {
      overlay.hidden = true;
      document.body.classList.remove('search-open');
      if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
      lastFocus = null;
    }
    function loadData() {
      loading = true;
      fetch(base + 'search.json')
        .then(function (r) { return r.json(); })
        .then(function (d) { data = Array.isArray(d) ? d : []; loading = false; render(input.value); })
        .catch(function () { data = []; loading = false; render(input.value); });
    }
    function score(item, q) {
      var s = 0;
      if (item.title.toLowerCase().indexOf(q) !== -1) s += 100;
      if ((item.excerpt || '').toLowerCase().indexOf(q) !== -1) s += 30;
      if ((item.tags || []).join(' ').toLowerCase().indexOf(q) !== -1) s += 20;
      if ((item.text || '').toLowerCase().indexOf(q) !== -1) s += 5;
      return s;
    }
    function render(qRaw) {
      var q = (qRaw || '').trim().toLowerCase();
      active = -1;
      input.removeAttribute('aria-activedescendant');
      if (!data) { resultsEl.innerHTML = '<div class="search-hint">正在载入…</div>'; return; }
      var list;
      if (!q) {
        list = data.slice(0, 8).map(function (it) { return it; });
      } else {
        list = data.map(function (it) { return { it: it, s: score(it, q) }; })
          .filter(function (x) { return x.s > 0; })
          .sort(function (a, b) { return b.s - a.s; })
          .map(function (x) { return x.it; });
      }
      if (!list.length) {
        resultsEl.innerHTML = '<div class="search-hint">没有找到相关文章</div>';
        return;
      }
      resultsEl.innerHTML = list.map(function (it, i) {
        var tags = (it.tags || []).map(function (t) { return '#' + t; }).join(' ');
        return '<a class="search-result" role="option" id="search-opt-' + i + '" aria-selected="false" href="' + esc(it.url) + '">'
          + '<div class="search-result-title">' + esc(it.title) + '</div>'
          + '<div class="search-result-meta">' + esc(it.date) + (tags ? ' · ' + esc(tags) : '') + '</div>'
          + '<div class="search-result-excerpt">' + esc(it.excerpt || '') + '</div>'
          + '</a>';
      }).join('');
      resultsEl.querySelectorAll('.search-result').forEach(function (a, i) {
        a.addEventListener('mouseenter', function () { setActive(i); });
      });
    }
    function setActive(i) {
      var items = resultsEl.querySelectorAll('.search-result');
      items.forEach(function (a, j) {
        a.classList.toggle('is-active', j === i);
        a.setAttribute('aria-selected', j === i ? 'true' : 'false');
      });
      active = i;
      if (items[i]) {
        input.setAttribute('aria-activedescendant', items[i].id);
        items[i].scrollIntoView({ block: 'nearest' });
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }
    input.addEventListener('input', function () { render(input.value); });
    overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) closeSearch(); });
    overlay.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var items = overlay.querySelectorAll('a[href], button, input');
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    });
    triggers.forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); openSearch(); }); });
    input.addEventListener('keydown', function (e) {
      var items = resultsEl.querySelectorAll('.search-result');
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(active + 1, items.length - 1)); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        var t = items[active] || items[0];
        if (t) location.href = t.getAttribute('href');
      }
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !overlay.hidden) { closeSearch(); return; }
      var k = (e.key || '').toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'k') {
        e.preventDefault();
        if (overlay.hidden) openSearch(); else closeSearch();
        return;
      }
      if (k === '/' && overlay.hidden) {
        var el = document.activeElement || {};
        var tag = (el.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && !el.isContentEditable) { e.preventDefault(); openSearch(); }
      }
    });
  })();
})();
