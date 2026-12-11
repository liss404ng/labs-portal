/* ============================================================================
 * 课件翻页引擎 · deck-engine.js
 *
 * 复制到 js/deck.js 直接用，零改动。要求 HTML 满足：
 *   · 幻灯片是 <section class="slide" data-tag="第 1 讲 · 讲名">
 *   · 入场元素加 class="anim"
 *   · <div class="progress"><i id="bar"></i></div>
 *   · <div class="lesson-tag" id="lesson-tag"></div>
 *   · <div class="hud"><button id="prev">…</button><span id="pagenum"></span><button id="next">…</button></div>
 *
 * 关键契约：翻页时 dispatch 一个 'slide' 事件，互动组件据此知道本页进入视野：
 *   document.addEventListener('slide', e => { ... e.detail.el ... });
 *
 * 键盘：→ ↓ Space PageDown Enter 下页 / ← ↑ PageUp Backspace 上页
 *       Home 首页 / End 末页 / F 全屏 / G 首页
 * 深链：#12 直达第 12 页（file:// 下 replaceState 可能被拒，已 try/catch）
 * ========================================================================== */
(function (root) {
  'use strict';

  var slides = [];
  var idx = 0;
  var bar = null, pagenum = null, tag = null;

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function clampIdx(i) {
    if (i < 0) return 0;
    if (i > slides.length - 1) return slides.length - 1;
    return i;
  }

  function show(i, silent) {
    if (!slides.length) return;
    idx = clampIdx(i);

    for (var k = 0; k < slides.length; k++) {
      var s = slides[k];
      var on = k === idx;
      s.classList.toggle('active', on);
      if (on) {
        var anims = s.querySelectorAll('.anim');
        for (var a = 0; a < anims.length; a++) {
          anims[a].style.transitionDelay = (a * 45) + 'ms';
        }
      }
    }

    if (bar) bar.style.width = ((idx + 1) / slides.length * 100) + '%';
    if (pagenum) pagenum.textContent = pad(idx + 1) + ' / ' + pad(slides.length);
    if (tag) tag.textContent = slides[idx].getAttribute('data-tag') || '';

    if (!silent) {
      try { history.replaceState(null, '', '#' + (idx + 1)); } catch (e) { /* file:// 下可能被拒 */ }
    }

    // 通知互动组件：本页进入视野
    var ev;
    try {
      ev = new CustomEvent('slide', { detail: { index: idx, el: slides[idx] } });
    } catch (e) {
      ev = document.createEvent('CustomEvent');
      ev.initCustomEvent('slide', false, false, { index: idx, el: slides[idx] });
    }
    document.dispatchEvent(ev);
  }

  function next() { show(idx + 1); }
  function prev() { show(idx - 1); }

  function fullscreen() {
    var d = document;
    if (d.fullscreenElement) {
      if (d.exitFullscreen) d.exitFullscreen();
    } else if (d.documentElement.requestFullscreen) {
      d.documentElement.requestFullscreen();
    }
  }

  function gotoHash() {
    var n = parseInt((location.hash || '').replace('#', ''), 10);
    return (!isNaN(n) && n >= 1) ? n - 1 : 0;
  }

  function onKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;

    // 输入控件里不抢键 —— 否则学生一按空格调滑杆就翻页
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;

    var k = e.key, c = e.keyCode;

    if (k === 'ArrowRight' || k === 'ArrowDown' || k === ' ' || k === 'PageDown' || k === 'Enter' ||
        c === 39 || c === 40 || c === 32 || c === 34 || c === 13) {
      e.preventDefault(); next(); return;
    }
    if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace' ||
        c === 37 || c === 38 || c === 33 || c === 8) {
      e.preventDefault(); prev(); return;
    }
    if (k === 'Home') { e.preventDefault(); show(0); return; }
    if (k === 'End') { e.preventDefault(); show(slides.length - 1); return; }
    if (k === 'f' || k === 'F') { e.preventDefault(); fullscreen(); return; }
    if (k === 'g' || k === 'G') { e.preventDefault(); show(0); return; }
  }

  function init() {
    slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
    bar = document.getElementById('bar');
    pagenum = document.getElementById('pagenum');
    tag = document.getElementById('lesson-tag');

    document.body.classList.add('js');   // 配合 CSS 做无 JS 兜底

    var prevBtn = document.getElementById('prev');
    var nextBtn = document.getElementById('next');
    if (prevBtn) prevBtn.addEventListener('click', prev);
    if (nextBtn) nextBtn.addEventListener('click', next);

    document.addEventListener('keydown', onKey);

    window.addEventListener('hashchange', function () {
      var n = gotoHash();
      if (n !== idx) show(n, true);
    });

    show(gotoHash(), true);
  }

  root.DECK = { init: init, show: show, next: next, prev: prev, count: function () { return slides.length; } };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof window !== 'undefined' ? window : globalThis);
