/* ============================================================================
 * canvas-kit.js —— 2D 画布工具箱
 *
 * 世界坐标（米）↔ 屏幕坐标（像素）的唯一一组变换函数，加上网格、图框、
 * 标题栏、比例尺、剖面线、实体符号。
 *
 * 用法：
 *   var cam = CANVAS.makeCam(cv, { minX:-240, maxX:240, minZ:-150, maxZ:150 });
 *   cam.fit();
 *   CANVAS.grid(ctx, cam, w, h);
 *   CANVAS.frame(ctx, w, h, { code:'SWARM-01', sub:'SCALE 1:200 · REV B' });
 * ========================================================================== */
(function (root) {
  'use strict';

  var MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function fmt(v, n) {
    if (!isFinite(v)) return '—';
    var s = Number(v).toFixed(n == null ? 1 : n);
    return s.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  }

  /* ------------------------------------------------------------ 相机 */
  function makeCam(cv, field, opts) {
    opts = opts || {};
    var PPM_MIN = opts.ppmMin == null ? 0.4 : opts.ppmMin;
    var PPM_MAX = opts.ppmMax == null ? 12 : opts.ppmMax;
    var PAD = opts.pad == null ? 1.12 : opts.pad;

    var cam = {
      cx: (field.minX + field.maxX) / 2,
      cz: (field.minZ + field.maxZ) / 2,
      ppm: 1.5,
      field: field,

      /* 米 → 像素（画布局部坐标） */
      sx: function (x) { return (x - cam.cx) * cam.ppm + cv.clientWidth / 2; },
      sz: function (z) { return (z - cam.cz) * cam.ppm + cv.clientHeight / 2; },
      /* 像素 → 米 */
      wx: function (px) { return (px - cv.clientWidth / 2) / cam.ppm + cam.cx; },
      wz: function (py) { return (py - cv.clientHeight / 2) / cam.ppm + cam.cz; },

      /* 等比居中，留 PAD 边距 */
      fit: function () {
        var w = cv.clientWidth, h = cv.clientHeight;
        if (!w || !h) return cam;
        var bw = field.maxX - field.minX, bh = field.maxZ - field.minZ;
        cam.ppm = clamp(Math.min(w / (bw * PAD), h / (bh * PAD)), PPM_MIN, PPM_MAX);
        cam.cx = (field.minX + field.maxX) / 2;
        cam.cz = (field.minZ + field.maxZ) / 2;
        return cam;
      },

      /* 以画布局部像素 (px,py) 为锚点缩放 */
      zoomAt: function (px, py, k) {
        var wx0 = cam.wx(px), wz0 = cam.wz(py);
        cam.ppm = clamp(cam.ppm * k, PPM_MIN, PPM_MAX);
        cam.cx += wx0 - cam.wx(px);
        cam.cz += wz0 - cam.wz(py);
        return cam;
      },

      /* 平移（像素位移） */
      panBy: function (dpx, dpy) {
        cam.cx -= dpx / cam.ppm;
        cam.cz -= dpy / cam.ppm;
        return cam;
      },

      inField: function (x, z, m) {
        m = m || 0;
        return x >= field.minX + m && x <= field.maxX - m &&
               z >= field.minZ + m && z <= field.maxZ - m;
      }
    };
    return cam.fit();
  }

  /* ------------------------------------------------------------ 画布尺寸 */
  function resize(cv, ctx, cam) {
    var dpr = Math.min(root.devicePixelRatio || 1, 2);
    var w = cv.clientWidth, h = cv.clientHeight;
    cv.width = Math.max(1, Math.round(w * dpr));
    cv.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (cam) cam.fit();
    return { w: w, h: h, dpr: dpr };
  }

  /* ------------------------------------------------------------ 文字 */
  var FS = 1.34;   /* 全局字号倍数 */

  function txt(ctx, s, x, y, o) {
    o = o || {};
    ctx.font = ((o.size || 10) * FS) + 'px ' + MONO;
    ctx.fillStyle = o.color || 'rgba(18,18,14,.52)';
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.base || 'alphabetic';
    ctx.fillText(s, x, y);
  }

  /* ------------------------------------------------------------ 基本图元 */
  function line(ctx, x1, y1, x2, y2, col, w, dash) {
    ctx.save();
    ctx.strokeStyle = col; ctx.lineWidth = w == null ? 1 : w;
    ctx.setLineDash(dash || []);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.restore();
  }

  function box(ctx, x, y, w, h, col, lw) {
    ctx.save();
    ctx.strokeStyle = col; ctx.lineWidth = lw == null ? 1 : lw;
    ctx.strokeRect(Math.round(x) + .5, Math.round(y) + .5, Math.round(w), Math.round(h));
    ctx.restore();
  }

  function circle(ctx, x, y, r, col, w, dash) {
    ctx.save();
    ctx.strokeStyle = col; ctx.lineWidth = w == null ? 1 : w;
    ctx.setLineDash(dash || []);
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.5, r), 0, 6.2832); ctx.stroke();
    ctx.restore();
  }

  function disc(ctx, x, y, r, col) {
    ctx.save();
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.4, r), 0, 6.2832); ctx.fill();
    ctx.restore();
  }

  function cross(ctx, x, y, r, col, w) {
    r = r || 7;
    line(ctx, x - r, y, x - r * .34, y, col, w || 1.2);
    line(ctx, x + r * .34, y, x + r, y, col, w || 1.2);
    line(ctx, x, y - r, x, y - r * .34, col, w || 1.2);
    line(ctx, x, y + r * .34, x, y + r, col, w || 1.2);
  }

  /* 45° 剖面线，必须 clip 到圆内 */
  function hatch(ctx, cx, cy, r, col, step) {
    step = step || 9;
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, 6.2832); ctx.clip();
    ctx.strokeStyle = col; ctx.lineWidth = 1;
    for (var d = -r * 2; d <= r * 2; d += step) {
      ctx.beginPath();
      ctx.moveTo(cx + d, cy - r);
      ctx.lineTo(cx + d + r * 2, cy + r);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------ 网格 */
  function grid(ctx, cam, w, h, opts) {
    opts = opts || {};
    var minor = opts.minor || 50, major = opts.major || 100;
    var f = cam.field;
    var x, p;

    if (opts.level !== 'major') {
      ctx.save();
      ctx.strokeStyle = 'rgba(18,18,14,.045)';
      ctx.lineWidth = 1;
      for (x = Math.ceil(f.minX / minor) * minor; x <= f.maxX; x += minor) {
        p = Math.round(cam.sx(x)) + .5;
        ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
      }
      for (x = Math.ceil(f.minZ / minor) * minor; x <= f.maxZ; x += minor) {
        p = Math.round(cam.sz(x)) + .5;
        ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = 'rgba(18,18,14,.10)';
    ctx.lineWidth = 1;
    for (x = Math.ceil(f.minX / major) * major; x <= f.maxX; x += major) {
      p = Math.round(cam.sx(x)) + .5;
      ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, h); ctx.stroke();
    }
    for (x = Math.ceil(f.minZ / major) * major; x <= f.maxZ; x += major) {
      p = Math.round(cam.sz(x)) + .5;
      ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(w, p); ctx.stroke();
    }
    ctx.restore();

    /* 坐标标注 */
    if (opts.labels !== false) {
      for (x = Math.ceil(f.minX / major) * major; x <= f.maxX; x += major) {
        txt(ctx, String(x), cam.sx(x) + 3, h - 6, { size: 9, color: 'rgba(18,18,14,.34)' });
      }
      for (x = Math.ceil(f.minZ / major) * major; x <= f.maxZ; x += major) {
        txt(ctx, String(x), 5, cam.sz(x) - 3, { size: 9, color: 'rgba(18,18,14,.34)' });
      }
    }
  }

  /* ------------------------------------------------------------ 场地边界 */
  function field(ctx, cam, col, w) {
    var f = cam.field;
    box(ctx, cam.sx(f.minX), cam.sz(f.minZ),
        (f.maxX - f.minX) * cam.ppm, (f.maxZ - f.minZ) * cam.ppm,
        col || 'rgba(18,18,14,.34)', w == null ? 1.5 : w);
  }

  /* ------------------------------------------------------------ 图框 + 标题栏 + 比例尺 */
  function frame(ctx, w, h, o) {
    o = o || {};
    /* 内缩 6px 的细图框 */
    box(ctx, 6, 6, w - 13, h - 13, 'rgba(18,18,14,.34)', 1);

    /* 右下角标题栏 */
    var bw = o.barW || 300, bh = 26;
    var bx = w - bw - 14, by = h - bh - 14;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.045)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.restore();
    box(ctx, bx, by, bw, bh, 'rgba(18,18,14,.34)', 1);
    txt(ctx, o.code || 'LAB-01 · 2D TACTICAL SIM', bx + 6, by + 11,
        { size: 9, color: 'rgba(18,18,14,.52)' });
    txt(ctx, o.sub || 'SCALE 1:200 · REV B', bx + 6, by + 21,
        { size: 9, color: 'rgba(18,18,14,.34)' });

    /* 左下角比例尺 */
    if (o.cam) {
      var L = 100 * o.cam.ppm, x0 = 14, y0 = h - 34;
      ctx.save();
      ctx.strokeStyle = 'rgba(18,18,14,.52)'; ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, y0); ctx.lineTo(x0 + L, y0);
      ctx.moveTo(x0, y0 - 4); ctx.lineTo(x0, y0 + 4);
      ctx.moveTo(x0 + L, y0 - 4); ctx.lineTo(x0 + L, y0 + 4);
      ctx.stroke();
      ctx.restore();
      txt(ctx, '100 m', x0 + L / 2 - 12, y0 - 7, { size: 9, color: 'rgba(18,18,14,.52)' });
    }
  }

  /* ------------------------------------------------------------ 实体符号 */
  /**
   * 轮廓区分优先于颜色区分：
   *   tri   → 三角，尖端朝航向
   *   dia   → 空心菱形 + 内点
   *   circ  → 圆 + 前向扇面刻线
   *   sq    → 方块
   *   hex   → 六边形
   */
  function symbol(ctx, px, pz, r, shape, hd, col, filled, paper) {
    var a = hd || 0, i, ang;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.3;
    ctx.fillStyle = filled === false ? (paper || '#dededb') : col;

    if (shape === 'tri') {
      var tip = r * 1.55;
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(a) * tip, pz + Math.sin(a) * tip);
      ctx.lineTo(px + Math.cos(a + 2.45) * r, pz + Math.sin(a + 2.45) * r);
      ctx.lineTo(px + Math.cos(a - 2.45) * r, pz + Math.sin(a - 2.45) * r);
      ctx.closePath(); ctx.fill(); ctx.stroke();
    } else if (shape === 'dia') {
      var k = r * 1.3;
      ctx.beginPath();
      ctx.moveTo(px, pz - k); ctx.lineTo(px + k, pz);
      ctx.lineTo(px, pz + k); ctx.lineTo(px - k, pz);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(px, pz, Math.max(1.1, r * .3), 0, 6.2832); ctx.fill();
    } else if (shape === 'sq') {
      var s = r * .92;
      ctx.beginPath();
      ctx.rect(px - s, pz - s, s * 2, s * 2);
      ctx.fill(); ctx.stroke();
    } else if (shape === 'hex') {
      ctx.beginPath();
      for (i = 0; i < 6; i++) {
        ang = a + i * Math.PI / 3;
        i ? ctx.lineTo(px + Math.cos(ang) * r * 1.2, pz + Math.sin(ang) * r * 1.2)
          : ctx.moveTo(px + Math.cos(ang) * r * 1.2, pz + Math.sin(ang) * r * 1.2);
      }
      ctx.closePath(); ctx.fill(); ctx.stroke();
    } else {
      /* circ + 前向扇面两条刻线 */
      ctx.beginPath(); ctx.arc(px, pz, r, 0, 6.2832); ctx.fill(); ctx.stroke();
      var a0 = a - 1.22, a1 = a + 1.22;
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(a0) * r, pz + Math.sin(a0) * r);
      ctx.lineTo(px + Math.cos(a0) * (r + 3.6), pz + Math.sin(a0) * (r + 3.6));
      ctx.moveTo(px + Math.cos(a1) * r, pz + Math.sin(a1) * r);
      ctx.lineTo(px + Math.cos(a1) * (r + 3.6), pz + Math.sin(a1) * (r + 3.6));
      ctx.stroke();
    }
    ctx.restore();
  }

  /* 半径要有上下限，否则缩到最小是个点、放到最大盖住场地 */
  function unitRadius(ppm) { return clamp(ppm * 1.7, 4.6, 7.5); }

  /* ------------------------------------------------------------ 状态装饰 */
  function stateRings(ctx, px, pz, rPx, flags) {
    flags = flags || {};
    if (flags.lost) circle(ctx, px, pz, rPx + 4, '#7b2a20', 1, [2, 2]);
    if (flags.jammed) circle(ctx, px, pz, rPx + 8, '#77560e', 1, [1, 3]);
    if (flags.solo) circle(ctx, px, pz, rPx + 6, '#a8872f', 1.2, [2, 2]);
    if (flags.selected) circle(ctx, px, pz, rPx + 5, '#131310', 1.4, []);
  }

  /* ------------------------------------------------------------ 静态缓存 */
  function makeCache(cv) {
    return {
      canvas: null,
      build: function (drawFn, dpr) {
        var w = cv.clientWidth, h = cv.clientHeight;
        if (!w || !h) return null;
        var c = document.createElement('canvas');
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        var g = c.getContext('2d');
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.lineCap = 'round'; g.lineJoin = 'round';
        drawFn(g, w, h);
        this.canvas = c;
        return c;
      },
      blit: function (ctx, w, h) {
        if (this.canvas) ctx.drawImage(this.canvas, 0, 0, w, h);
      }
    };
  }

  root.CANVAS = {
    MONO: MONO,
    FS: FS,
    clamp: clamp, clamp01: clamp01, fmt: fmt,
    makeCam: makeCam,
    resize: resize,
    txt: txt, line: line, box: box, circle: circle, disc: disc, cross: cross, hatch: hatch,
    grid: grid, field: field, frame: frame,
    symbol: symbol, unitRadius: unitRadius, stateRings: stateRings,
    makeCache: makeCache
  };
})(typeof window !== 'undefined' ? window : globalThis);
