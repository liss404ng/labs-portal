/* ============================================================================
 * sim-core.js —— 内核骨架（纯函数，可 require 进 Node 跑）
 *
 * 三样东西：
 *   ① 固定步长循环（变步长会让两台机器跑出不同结果）
 *   ② 可复现随机（教学场景必须「同种子同结果」）
 *   ③ 常用几何 / 拓扑（连通分量是网络类题材的核心）
 *
 * 这里没有一句 DOM、canvas、Date.now()。
 * ========================================================================== */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SIMCORE = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /* ------------------------------------------------------------ 数学 */
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smoothstep(t) { t = clamp01(t); return t * t * (3 - 2 * t); }
  function dist(ax, az, bx, bz) { return Math.hypot(ax - bx, az - bz); }
  function len(x, z) { return Math.hypot(x, z); }
  function norm(x, z) {
    var l = Math.hypot(x, z);
    return l > 1e-9 ? { x: x / l, z: z / l } : { x: 0, z: 0 };
  }
  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }
  function angDiff(a, b) { return wrapAngle(a - b); }
  function fmt(v, n) {
    if (!isFinite(v)) return '—';
    return Number(v).toFixed(n == null ? 1 : n)
      .replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  }

  /* 到点减速：dist < 3 归零，速度按 arriveR 线性收敛 */
  function seekVel(x, z, gx, gz, vMax, arriveR) {
    var dx = gx - x, dz = gz - z;
    var d = Math.hypot(dx, dz);
    if (d < 3 || d < 1e-6) return { x: 0, z: 0 };
    var sp = vMax * clamp01(d / (arriveR || 15));
    return { x: dx / d * sp, z: dz / d * sp };
  }

  /* ------------------------------------------------------------ 随机 */
  function Rng(seed) {
    var s = (seed >>> 0) || 1;
    function next() {
      s |= 0; s = (s + 0x6D2B79F5) | 0;
      var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return {
      seed: seed,
      next: next,
      range: function (a, b) { return a + (b - a) * next(); },
      int: function (a, b) { return Math.floor(a + (b - a + 1) * next()); },
      chance: function (p) { return next() < p; },
      gauss: function (sd) {
        var u = 1 - next(), v = next();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.2831853 * v) * (sd || 1);
      },
      pick: function (arr) { return arr[Math.floor(next() * arr.length)]; }
    };
  }

  /* 派生新种子（蒙特卡洛每轮独立） */
  function deriveSeed(base, i) { return (base + i * 7919) >>> 0; }

  /* ------------------------------------------------------------ 拓扑 */
  /**
   * 连通分量。最大分量（≥2 个点）视为"在网"，其余算失联。
   * 不以任何一个点（比如领队）为根 —— 领队被孤立时它会自认连通。
   */
  function linkComponents(pts, linkR, flags) {
    var n = pts.length, adj = [], i, j;
    for (i = 0; i < n; i++) adj.push([]);
    for (i = 0; i < n; i++) {
      if (flags && flags[i]) continue;
      for (j = i + 1; j < n; j++) {
        if (flags && flags[j]) continue;
        var dx = pts[i].x - pts[j].x, dz = pts[i].z - pts[j].z;
        if (dx * dx + dz * dz <= linkR * linkR) { adj[i].push(j); adj[j].push(i); }
      }
    }
    var comp = new Array(n), comps = [], seen = new Array(n);
    for (i = 0; i < n; i++) {
      if (seen[i] || (flags && flags[i])) continue;
      var stack = [i], cur = [];
      seen[i] = 1;
      while (stack.length) {
        var k = stack.pop(); cur.push(k); comp[k] = comps.length;
        for (var q = 0; q < adj[k].length; q++) {
          var m = adj[k][q];
          if (!seen[m]) { seen[m] = 1; stack.push(m); }
        }
      }
      comps.push(cur);
    }
    var best = 0;
    for (i = 1; i < comps.length; i++) if (comps[i].length > comps[best].length) best = i;
    var inNet = new Array(n), lost = 0;
    for (i = 0; i < n; i++) {
      inNet[i] = comps.length > 0 && comp[i] === best && comps[best].length >= 2;
      if (!inNet[i]) lost++;
    }
    return {
      comp: comp, comps: comps, inNet: inNet, lost: lost,
      linkPct: n ? (comps.length ? comps[best].length / n : 0) : 0
    };
  }

  /* ------------------------------------------------------------ 队形槽位 */
  /* s = 间距（米），ux/uz = 行进方向，lx/lz = 左侧方向；末尾形心归零 */
  function formSlots(shape, n, s, heading) {
    var a = heading || 0;
    var ux = Math.cos(a), uz = Math.sin(a);
    var lx = -uz, lz = ux;
    var out = [], i, d, side, t, p;

    function rhombus(t2, r) {
      /* 沿菱形周长 (r,0)(0,r)(-r,0)(0,-r) 插值 */
      var pts = [[r, 0], [0, r], [-r, 0], [0, -r]];
      var u = t2 * 4, k = Math.floor(u) % 4, f = u - Math.floor(u);
      var A = pts[k], B = pts[(k + 1) % 4];
      return { x: A[0] + (B[0] - A[0]) * f, z: A[1] + (B[1] - A[1]) * f };
    }

    for (i = 0; i < n; i++) {
      if (shape === 'line') {
        d = i - (n - 1) / 2;
        out.push({ x: lx * d * s, z: lz * d * s });
      } else if (shape === 'column') {
        d = i - (n - 1) / 2;
        out.push({ x: -ux * d * s, z: -uz * d * s });
      } else if (shape === 'wedge') {
        d = Math.ceil(i / 2);
        side = (i % 2 === 0) ? -1 : 1;
        out.push({ x: -ux * d * s * 0.8 + lx * side * d * s * 0.7,
                   z: -uz * d * s * 0.8 + lz * side * d * s * 0.7 });
      } else if (shape === 'diamond') {
        t = (i + 0.5) / n; p = rhombus(t, s * 1.4);
        out.push({ x: p.x, z: p.z });
      } else if (shape === 'ring') {
        t = (i / n) * Math.PI * 2 - Math.PI / 2;
        d = Math.max(s, s * n / (Math.PI * 2));
        out.push({ x: Math.cos(t) * d, z: Math.sin(t) * d });
      } else if (shape === 'wall') {
        d = Math.floor(i / 2) - (Math.ceil(n / 2) - 1) / 2;
        side = (i % 2 === 0) ? 0 : 1;
        out.push({ x: lx * d * s * 1.2 - ux * side * s * 0.8,
                   z: lz * d * s * 1.2 - uz * side * s * 0.8 });
      } else {
        d = i - (n - 1) / 2;
        out.push({ x: lx * d * s, z: lz * d * s });
      }
    }

    /* 形心归零：锚点 = 队形中心（楔形/墙原本整体偏后） */
    var mx = 0, mz = 0;
    out.forEach(function (o) { mx += o.x; mz += o.z; });
    mx /= n || 1; mz /= n || 1;
    out.forEach(function (o) { o.x -= mx; o.z -= mz; });
    return out;
  }

  /* 贪心分配：每架挑最近的未占槽 */
  function assignSlots(units, slots, anchor) {
    var taken = new Array(slots.length), out = [];
    units.forEach(function (d) {
      var best = -1, bq = Infinity;
      for (var i = 0; i < slots.length; i++) {
        if (taken[i]) continue;
        var dx = anchor.x + slots[i].x - d.x;
        var dz = anchor.z + slots[i].z - d.z;
        var q = dx * dx + dz * dz;
        if (q < bq) { bq = q; best = i; }
      }
      if (best >= 0) {
        taken[best] = 1;
        out.push({ x: anchor.x + slots[best].x, z: anchor.z + slots[best].z });
      } else {
        out.push({ x: anchor.x, z: anchor.z });
      }
    });
    return out;
  }

  /* ------------------------------------------------------------ 固定步长循环 */
  /**
   * loop = SIMCORE.makeLoop({ dt: 1/120, maxSub: 8 });
   * function frame(ts){
   *   loop.tick(ts, { running: app.running, scale: app.timeScale },
   *             function (d) { app.physics(d); });
   *   app.draw();
   *   requestAnimationFrame(frame);
   * }
   */
  function makeLoop(opts) {
    opts = opts || {};
    var DT = opts.dt || 1 / 120;
    var MAX = opts.maxSub || 8;
    var last = 0, acc = 0, started = false;

    return {
      dt: DT,
      tick: function (ts, state, stepFn) {
        /* 用 started 而不是 last 判首次：ts 可能是 0，拿 0 当哨兵会让第二帧 dt 也算成 0 */
        var dt = started ? (ts - last) / 1000 : 0;
        last = ts;
        started = true;
        if (dt > 0.1) dt = 0.1;                 /* 切标签页回来会有巨大的 dt */
        if (!state || !state.running) { acc = 0; return 0; }
        acc += dt * (state.scale || 1);
        var n = 0;
        while (acc >= DT && n < MAX) { stepFn(DT); acc -= DT; n++; }
        if (n >= MAX) acc = 0;                  /* 追不上就丢掉，不要累积 */
        return n;
      },
      reset: function () { last = 0; acc = 0; started = false; }
    };
  }

  /* ------------------------------------------------------------ 采样缓冲 */
  function makeSeries(cap) {
    cap = cap || 600;
    var arr = [];
    return {
      list: arr,
      push: function (o) {
        arr.push(o);
        if (arr.length > cap) arr.shift();
        return o;
      },
      clear: function () { arr.length = 0; },
      last: function () { return arr[arr.length - 1] || null; },
      max: function (k) {
        var m = -Infinity;
        for (var i = 0; i < arr.length; i++) if (arr[i][k] > m) m = arr[i][k];
        return arr.length ? m : 0;
      },
      min: function (k) {
        var m = Infinity;
        for (var i = 0; i < arr.length; i++) if (arr[i][k] < m) m = arr[i][k];
        return arr.length ? m : 0;
      }
    };
  }

  return {
    clamp: clamp, clamp01: clamp01, lerp: lerp, smoothstep: smoothstep,
    dist: dist, len: len, norm: norm, wrapAngle: wrapAngle, angDiff: angDiff, fmt: fmt,
    seekVel: seekVel,
    Rng: Rng, deriveSeed: deriveSeed,
    linkComponents: linkComponents,
    formSlots: formSlots, assignSlots: assignSlots,
    makeLoop: makeLoop, makeSeries: makeSeries
  };
});
