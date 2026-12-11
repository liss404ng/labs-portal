/* ============================================================================
 * 雷达哨兵 · 防空探测实验室 2D —— 工具与存取
 * core.js：DOM 查询、数值格式、本地存取。不认识任何业务对象。
 * ========================================================================== */
(function (root) {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  function lerp(a, b, t) { return a + (b - a) * t; }

  /* 可复现随机数（mulberry32）：同一关卡同一颗种子，噪声图样可复现 */
  function mkRNG(seed) {
    var s = seed >>> 0;
    return function () {
      s |= 0; s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var store = {
    get: function (key) {
      try { return root.localStorage.getItem(key); } catch (err) { return null; }
    },
    set: function (key, val) {
      try { root.localStorage.setItem(key, val); } catch (err) { /* 隐私模式 */ }
    }
  };

  /* 进度存档：门户首页的成绩章读的就是这份（key 约定 lab.progress.<id>） */
  var PROG_KEY = 'lab.progress.radar';

  function loadProgress() {
    try {
      var raw = store.get(PROG_KEY);
      var p = raw ? JSON.parse(raw) : null;
      if (!p || typeof p !== 'object') return { done: {}, total: 0, best: {} };
      return { done: p.done || {}, total: p.total || 0, best: p.best || {} };
    } catch (err) { return { done: {}, total: 0, best: {} }; }
  }

  function saveLevelDone(levelId, total, stats) {
    var p = loadProgress();
    p.done[levelId] = true;
    p.total = total;
    p.best[levelId] = stats || p.best[levelId] || null;
    store.set(PROG_KEY, JSON.stringify(p));
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  root.RADAR_CORE = {
    $: $, esc: esc, clamp: clamp, lerp: lerp, mkRNG: mkRNG,
    store: store, loadProgress: loadProgress, saveLevelDone: saveLevelDone,
    pad2: pad2
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
