/* ============================================================================
 * 互动实验室 · 索引页脚本
 *
 * 只做四件事：渲染卡片、报时、记住上次打开的实验室、给 1/2/3 加键盘直达。
 * 卡片是真正的 <a target="_blank">，所以中键、右键、键盘回车都能正常打开。
 * ========================================================================== */

(function () {
  'use strict';

  var LABS = window.LABS || [];
  var ART = window.LAB_ART || {};
  var STORE_KEY = 'labs-portal:last';

  var grid = document.getElementById('lab-grid');
  var clockEl = document.getElementById('clock');
  var modeEl = document.getElementById('mode');

  /* ------------------------------------------------------------ 小工具 */

  var store = {
    get: function (key) {
      try { return window.localStorage.getItem(key); } catch (err) { return null; }
    },
    set: function (key, value) {
      try { window.localStorage.setItem(key, value); } catch (err) { /* 隐私模式 */ }
    }
  };

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function pad(n) {
    return String(n).length < 2 ? '0' + n : String(n);
  }

  /* ------------------------------------------------------------ 成绩章
   * 各实验室用 key 约定 lab.progress.<id> 写入 {done:{关卡:true}, total:N}。
   * 没写进度（或格式不认识）的实验室不显示，不报错。 */
  function progressOf(lab) {
    try {
      var raw = store.get('lab.progress.' + lab.id);
      if (!raw) return null;
      var p = JSON.parse(raw);
      if (!p || typeof p !== 'object' || !p.done || !p.total) return null;
      var n = 0;
      for (var k in p.done) { if (p.done[k]) n++; }
      return { done: n, total: p.total };
    } catch (err) { return null; }
  }

  /* ------------------------------------------------------------ 卡片 */

  function cardHTML(lab, index) {
    var entry = ART[lab.art];
    var art = typeof entry === 'function' ? entry() : (entry || '');
    var tags = (lab.tags || []).map(function (tag) {
      return '<li>' + esc(tag) + '</li>';
    }).join('');

    var prog = progressOf(lab);
    var progSpan = '';
    if (prog && prog.total > 0) {
      progSpan = '<span class="card-prog' + (prog.done >= prog.total ? ' full' : '') +
        '" title="本地进度">通关 ' + prog.done + '/' + prog.total + '</span>';
    }

    return [
      '<a class="card" href="' + esc(lab.href) + '" target="_blank" rel="noopener"',
      '   data-id="' + esc(lab.id) + '"',
      '   style="--i:' + index + ';--accent:' + esc(lab.accent) + '"',
      '   aria-label="' + esc(lab.title) + '，在新标签页打开">',

      '  <div class="card-top">',
      '    <span class="card-no">' + esc(lab.no) + '</span>',
      '    <span class="card-kind">' + esc(lab.kind) + '</span>',
      '    <span class="card-stamp">' + esc(lab.stamp) + '</span>',
      '  </div>',
      (progSpan ? '  <div class="card-prog-row">' + progSpan + '</div>' : ''),

      '  <div class="card-art" aria-hidden="true">' + art + '</div>',

      '  <div class="card-body">',
      '    <h2>' + esc(lab.title) + '</h2>',
      '    <p class="card-en">' + esc(lab.en) + '</p>',
      '    <p class="card-line">' + esc(lab.line) + '</p>',
      '    <p class="card-desc">' + esc(lab.desc) + '</p>',
      '    <ul class="tags">' + tags + '</ul>',
      '  </div>',

      '  <div class="card-foot">',
      '    <span class="meta">',
      '      <span>' + esc(lab.levels) + ' 关</span>',
      '      <span>' + esc(lab.time) + '</span>',
      '      <span>' + esc(lab.difficulty) + '</span>',
      '    </span>',
      '    <span class="open">打开 <span aria-hidden="true">↗</span></span>',
      '  </div>',
      '</a>'
    ].join('\n');
  }

  function render() {
    if (!grid) return;

    if (!LABS.length) {
      grid.innerHTML = '<p class="card-empty">清单是空的：检查 <code>data/labs.js</code> 是否加载成功。</p>';
      return;
    }

    grid.innerHTML = LABS.map(cardHTML).join('\n');

    // 点卡片时记一笔，回来可以「继续上次」。
    LABS.forEach(function (lab) {
      var card = grid.querySelector('.card[data-id="' + lab.id + '"]');
      if (card) {
        card.addEventListener('click', function () {
          store.set(STORE_KEY, lab.id);
        });
      }
    });
  }

  /* ------------------------------------------------------------ 数字与报时 */

  function updateCounts() {
    var total = LABS.length;
    var levels = LABS.reduce(function (sum, lab) { return sum + (Number(lab.levels) || 0); }, 0);

    setText('sheet-count', pad(total));
    setText('hero-count', pad(total));
    setText('sum-labs', pad(total));
    setText('sum-levels', String(levels));
    setText('rule-count', total + ' ITEMS');
  }

  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function startClock() {
    if (!clockEl) return;
    var tick = function () {
      var now = new Date();
      clockEl.textContent = pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
    };
    tick();
    window.setInterval(tick, 1000);
  }

  function updateMode() {
    if (!modeEl) return;
    var proto = window.location.protocol;
    var host = window.location.hostname;
    var hint = document.getElementById('file-hint');

    if (proto === 'file:') {
      modeEl.textContent = '源码直开';
      modeEl.title = '直接打开的本地文件：卡片链接需要 dist/ 构建产物';
      document.documentElement.classList.add('is-file');
      if (hint) hint.hidden = false;
    } else if (/^(localhost|127\.|\[::1\])/.test(host)) {
      modeEl.textContent = '本地预览';
      modeEl.title = window.location.origin;
    } else {
      modeEl.textContent = '线上访问';
      modeEl.title = window.location.origin;
    }
  }

  /* ------------------------------------------------------------ 继续上次 */

  function updateResume() {
    var resume = document.getElementById('resume');
    var titleEl = document.getElementById('resume-title');
    if (!resume || !titleEl) return;

    var lastId = store.get(STORE_KEY);
    var lastLab = LABS.filter(function (lab) { return lab.id === lastId; })[0];

    // 只在回到索引页、且确实有记录时出现；清掉记录它就不该再冒出来。
    if (!lastLab) {
      resume.hidden = true;
      return;
    }

    titleEl.textContent = lastLab.no + ' ' + lastLab.title;
    resume.href = lastLab.href;
    resume.hidden = false;
  }

  /* ------------------------------------------------------------ 键盘 1/2/3 */

  function bindShortcuts() {
    document.addEventListener('keydown', function (event) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key < '1' || event.key > '9') return;

      var index = Number(event.key) - 1;
      if (index >= LABS.length) return;

      var lab = LABS[index];
      var card = grid && grid.querySelector('.card[data-id="' + lab.id + '"]');
      if (!card) return;

      event.preventDefault();
      store.set(STORE_KEY, lab.id);
      // 键盘事件本身算用户激活，新标签页不会被当成弹窗拦掉。
      window.open(lab.href, '_blank', 'noopener');
    });
  }

  /* ------------------------------------------------------------ 首屏容器图 */

  function renderHeroArt() {
    var host = document.getElementById('hero-art');
    if (!host) return;
    var entry = ART.container;
    var art = typeof entry === 'function' ? entry() : (entry || '');
    if (art) host.innerHTML = art;
  }

  /* ------------------------------------------------------------ 启动 */

  render();
  renderHeroArt();
  if (window.LAB_ANIM) window.LAB_ANIM.start(document);
  updateCounts();
  startClock();
  updateMode();
  updateResume();
  bindShortcuts();
})();