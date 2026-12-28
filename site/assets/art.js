/* ============================================================================
 * 互动实验室 · 线框物品图
 * Death Stranding 式装备扫描：等轴测线框 + 尺寸刻度 + 小字标注。
 * 全部用字符串拼 SVG，不依赖任何库；每张 420 宽，高度按场景给。
 * ========================================================================== */

(function (root) {
  'use strict';

  var C30 = 0.8660254;
  var S30 = 0.5;
  var OX = 210;
  var OY = 160;
  var SC = 1;

  /* ------------------------------------------------------------ 投影与小工具 */

  function proj(x, y, z) {
    return [OX + (x - y) * C30 * SC, OY + (x + y) * S30 * SC - z * SC];
  }

  function P(x, y, z) {
    return proj(x, y, z);
  }

  function r1(n) {
    return Math.round(n * 10) / 10;
  }

  function line3(a, b, cls) {
    var A = proj(a[0], a[1], a[2]);
    var B = proj(b[0], b[1], b[2]);
    return '<line class="' + (cls || 's') + '" x1="' + r1(A[0]) + '" y1="' + r1(A[1]) +
      '" x2="' + r1(B[0]) + '" y2="' + r1(B[1]) + '"/>';
  }

  function poly3(pts, z, cls, closed) {
    var d = '';
    for (var i = 0; i < pts.length; i++) {
      var p = proj(pts[i][0], pts[i][1], z);
      d += (i ? 'L' : 'M') + r1(p[0]) + ' ' + r1(p[1]);
    }
    if (closed) d += 'Z';
    return '<path class="' + (cls || 's') + '" d="' + d + '"/>';
  }

  function ring3(cx, cy, z, rx, ry, cls) {
    var d = '';
    var i;
    for (i = 0; i <= 48; i++) {
      var t = (i / 48) * Math.PI * 2;
      var p = proj(cx + Math.cos(t) * rx, cy + Math.sin(t) * ry, z);
      d += (i ? 'L' : 'M') + r1(p[0]) + ' ' + r1(p[1]);
    }
    return '<path class="' + (cls || 's') + '" d="' + d + 'Z"/>';
  }

  function wheel3(cx, cy, cz, r, cls) {
    var d = '';
    var i;
    for (i = 0; i <= 32; i++) {
      var t = (i / 32) * Math.PI * 2;
      var p = proj(cx + Math.cos(t) * r, cy, cz + Math.sin(t) * r);
      d += (i ? 'L' : 'M') + r1(p[0]) + ' ' + r1(p[1]);
    }
    return '<path class="' + (cls || 's') + '" d="' + d + 'Z"/>';
  }

  /* 让一个圆环绕自身转（世界坐标）：相位变化后再投影，透视才和静态线框一致 */
  function projAt(ox, oy, sc, x, y, z) {
    return [ox + (x - y) * 0.866 * sc, oy + (x + y) * 0.5 * sc - z * sc];
  }

  function ringD(ox, oy, sc, cx, cy, z, rx, ry, phase, segs) {
    var d = '';
    for (var i = 0; i <= segs; i++) {
      var t = phase + (i / segs) * Math.PI * 2;
      var p = projAt(ox, oy, sc, cx + Math.cos(t) * rx, cy + Math.sin(t) * ry, z);
      d += (i ? 'L' : 'M') + r1(p[0]) + ' ' + r1(p[1]);
    }
    return d + 'Z';
  }

  function animRing(cx, cy, z, rx, ry, cls, speed, phase0) {
    var ph = phase0 || 0;
    return '<path class="' + cls + '" data-anim="ring"' +
      ' data-ox="' + OX + '" data-oy="' + OY + '" data-sc="' + SC + '"' +
      ' data-cx="' + cx + '" data-cy="' + cy + '" data-cz="' + z + '"' +
      ' data-rx="' + rx + '" data-ry="' + ry + '"' +
      ' data-speed="' + speed + '" data-phase="' + ph + '"' +
      ' d="' + ringD(OX, OY, SC, cx, cy, z, rx, ry, ph, 64) + '"/>';
  }

  function box3(cx, cy, z, w, d, h, cls) {
    var x0 = cx - w / 2;
    var x1 = cx + w / 2;
    var y0 = cy - d / 2;
    var y1 = cy + d / 2;
    var z1 = z + h;
    var V = [
      [x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]
    ];
    var E = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
    var out = '';
    for (var i = 0; i < E.length; i++) out += line3(V[E[i][0]], V[E[i][1]], cls);
    return out;
  }

  function text(x, y, str, cls, anchor) {
    return '<text class="' + (cls || 't') + '" x="' + x + '" y="' + y + '"' +
      (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + str + '</text>';
  }

  function sd(x1, y1, x2, y2) {
    return '<path class="d" d="M' + r1(x1) + ' ' + r1(y1) + 'L' + r1(x2) + ' ' + r1(y2) + '"/>';
  }

  function ticks(x, y1, y2, step) {
    var out = '';
    for (var y = y1; y <= y2; y += step) {
      out += '<line class="tick" x1="' + x + '" y1="' + y + '" x2="' + (x + 4) + '" y2="' + y + '"/>';
    }
    return out;
  }

  function wrap(h, inner) {
    return '<svg class="iso" viewBox="0 0 420 ' + h + '" xmlns="http://www.w3.org/2000/svg" ' +
      'role="img" aria-hidden="true" shape-rendering="geometricPrecision">' + inner + '</svg>';
  }

  /* ------------------------------------------------------------ 场景一：航母 */

  function jet(cx, cy, z) {
    var pts = [[cx + 13, cy], [cx - 5, cy + 9], [cx - 10, cy + 9], [cx - 6, cy], [cx - 10, cy - 9], [cx - 5, cy - 9]];
    return poly3(pts, z, 's2', true) + line3([cx + 13, cy, z], [cx - 9, cy, z], 's');
  }

  /* 起飞/降落共用的小飞机标记：屏幕空间图标，位置由世界坐标逐帧投影 */
  function jetMark(mode, offset, x, y, z) {
    var p = proj(x, y, z);
    return '<g class="jet-mk ' + mode + '" data-anim="jet" data-mode="' + mode + '"' +
      ' data-t0="' + offset + '" data-dur="10"' +
      ' transform="translate(' + r1(p[0]) + ' ' + r1(p[1]) + ') rotate(30)' +
      '" style="opacity:0">' +
      '<line class="jm-trail" x1="-14" y1="0" x2="-46" y2="0"/>' +
      '<path class="jm-glyph" d="M18 0L-8 9.5L-5 0L-8 -9.5Z"/>' +
      '</g>';
  }

  function carrier() {
    OX = 210;
    OY = 150;
    SC = 1.2;
    var z = 4;
    var out = '';

    out += ticks(26, 108, 200, 9);

    var deck = [[-100, -30], [66, -30], [90, -14], [90, 14], [66, 30], [-100, 30]];

    /* 甲板：上表面 + 薄边 */
    out += poly3(deck, z, 's2', true);
    out += poly3(deck, z, 'plate', true);
    out += poly3(deck, z - 6, 's', true);
    for (var i = 0; i < deck.length; i++) {
      out += line3([deck[i][0], deck[i][1], z], [deck[i][0], deck[i][1], z - 6], 's');
    }

    /* 中线、弹射轨道、偏流板 */
    out += line3([-96, 0, z + 0.3], [84, 0, z + 0.3], 'd');
    out += line3([64, -7, z + 0.3], [90, 0, z + 0.3], 'c');
    out += line3([64, 7, z + 0.3], [90, 0, z + 0.3], 'c');
    out += line3([62, -16, z + 0.3], [88, -9, z + 0.3], 'd');
    out += line3([62, 16, z + 0.3], [88, 9, z + 0.3], 'd');

    /* 三道拦阻索 */
    out += line3([-92, -26, z + 0.3], [-92, 26, z + 0.3], 'd');
    out += line3([-84, -26, z + 0.3], [-84, 26, z + 0.3], 'd');
    out += line3([-76, -26, z + 0.3], [-76, 26, z + 0.3], 'd');

    /* 两部升降机 */
    out += poly3([[-96, -30], [-64, -30], [-64, -20], [-96, -20]], z + 0.2, 'd', true);
    out += poly3([[30, 20], [56, 20], [56, 30], [30, 30]], z + 0.2, 'd', true);

    /* 舰岛（右舷中部）与桅杆 */
    out += box3(-8, 21, z, 28, 8, 18, 's2');
    out += box3(-8, 21, z + 18, 15, 6, 7, 's');
    out += line3([-8, 21, z + 25], [-8, 21, z + 36], 's');
    out += line3([-8, 21, z + 36], [0, 21, z + 36], 's');
    out += ring3(0, 21, z + 36, 3, 3, 'c');

    /* 四架舰载机：让出中线，给起降动线留出通道 */
    out += jet(-72, -18, z + 0.6);
    out += jet(-48, 18, z + 0.6);
    out += jet(-24, -18, z + 0.6);
    out += jet(2, 18, z + 0.6);

    /* 起降动线：弹射起飞（中线） + 舰艉进场、拦阻降落 */
    out += jetMark('launch', 0, -92, 0, z + 1.2);
    out += jetMark('land', 5, -112, 0, 14);

    /* 舰艉助降灯：缓慢呼吸 */
    var lampA = proj(-100, -30, z + 1.4);
    var lampB = proj(-100, 30, z + 1.4);
    out += '<circle class="blink" cx="' + r1(lampA[0]) + '" cy="' + r1(lampA[1]) + '" r="1.9"/>';
    out += '<circle class="blink" cx="' + r1(lampB[0]) + '" cy="' + r1(lampB[1]) + '" r="1.9" style="animation-delay:-1.6s"/>';

    /* 甲板边缘与舰艏编号 */
    out += line3([-98, -29, z + 0.4], [64, -29, z + 0.4], 's');
    out += line3([-98, 29, z + 0.4], [64, 29, z + 0.4], 's');
    out += text(286, 176, '08', 't3', 'end');

    out += text(14, 22, 'CV-08 / FLIGHT DECK');
    out += text(14, 34, 'ANGLE 13° · 4 × F-02', 't3');
    out += text(406, 22, 'CAT 1-2', 't2', 'end');
    out += text(406, 34, 'WIRE 1-3', 't', 'end');
    out += text(14, 208, 'MASS 24 t / DECK 216 U', 't3');
    out += text(406, 208, 'SYS 01', 't2', 'end');

    return wrap(216, out);
  }

  /* ------------------------------------------------------------ 场景二：机器人 */

  function robot() {
    OX = 210;
    OY = 142;
    SC = 1.15;
    var z0 = 9;
    var out = '';

    out += animRing(0, 0, 0, 58, 58, 'ring', 0.36, 0);
    out += box3(0, 0, z0, 84, 52, 18, 's2');

    [[-30, -30], [30, -30], [-30, 30], [30, 30]].forEach(function (w) {
      out += wheel3(w[0], w[1], z0, 8, 's2');
      out += wheel3(w[0], w[1], z0, 3, 's');
    });

    out += line3([-30, -26, z0], [-30, -30, z0], 's');
    out += line3([30, -26, z0], [30, -30, z0], 's');
    out += line3([-30, 26, z0], [-30, 30, z0], 's');
    out += line3([30, 26, z0], [30, 30, z0], 's');

    out += box3(-10, -18, 27, 6, 6, 26, 's2');
    out += ring3(-10, -18, 53, 7, 7, 's2');
    out += ring3(-10, -18, 55, 7, 7, 's');
    out += line3([-10, -18, 55], [-4, -18, 64], 's');
    out += line3([-4, -18, 64], [4, -18, 64], 's');

    out += box3(44, -6, 20, 6, 24, 10, 's2');
    out += ring3(50, 0, 21, 3, 3, 'c');
    var sensor = proj(50, 0, 21);
    out += '<circle class="blink" cx="' + r1(sensor[0]) + '" cy="' + r1(sensor[1]) + '" r="1.9"/>';
    out += line3([52, 0, 21], [82, -30, 1], 'd');
    out += line3([52, 0, 21], [88, 0, 1], 'd');
    out += line3([52, 0, 21], [82, 30, 1], 'd');

    out += text(14, 22, 'RS-01 / FIELD ROVER');
    out += text(14, 34, '4 WD · DIFF LOCK', 't3');
    out += text(406, 22, 'LIDAR 270°', 't2', 'end');
    out += text(406, 34, 'RANGE 40 m', 't', 'end');
    out += text(14, 208, 'MASS 42 kg / W 84', 't3');
    out += text(406, 208, 'SYS 02', 't2', 'end');

    return wrap(216, out);
  }

  /* ------------------------------------------------------------ 场景三：蜂群 */

  function swarm() {
    OX = 210;
    OY = 142;
    SC = 1.15;
    var z = 12;
    var out = '';

    out += animRing(0, 0, 0, 56, 56, 'ring', 0.3, 1.0);
    out += box3(0, 0, z, 30, 20, 9, 's2');

    [[-34, -26], [34, -26], [-34, 26], [34, 26]].forEach(function (h, i) {
      out += line3([0, 0, z + 5], [h[0], h[1], z + 5], 's2');
      out += line3([-2, -1, z + 5], [h[0], h[1], z + 5], 's');
      out += animRing(h[0], h[1], z + 6, 13, 13, 'rotor', i % 2 ? 5.2 : -5.2, i * 1.1);
      out += ring3(h[0], h[1], z + 6, 3, 3, 's');
      out += line3([h[0], h[1], z + 5], [h[0], h[1], z + 8], 's');
    });

    out += box3(0, 8, 4, 10, 8, 6, 'c');
    out += line3([0, 0, z + 9], [0, 0, z + 21], 's');
    out += ring3(0, 0, z + 21, 2, 2, 'c');
    var beacon = proj(0, 0, z + 22);
    out += '<circle class="blink" cx="' + r1(beacon[0]) + '" cy="' + r1(beacon[1]) + '" r="1.8"/>';
    out += line3([34, -26, z + 6], [52, -42, 2], 'd');
    out += line3([34, 26, z + 6], [54, 44, 2], 'd');

    out += text(14, 22, 'SW-01 / QUAD LINK');
    out += text(14, 34, '2.4 GHZ · MESH', 't3');
    out += text(406, 22, 'ROTOR Ø 260', 't2', 'end');
    out += text(406, 34, 'LINK 2.4G', 't', 'end');
    out += text(14, 208, 'M 1.2 kg / RANGE 12 km', 't3');
    out += text(406, 208, 'SYS 03', 't2', 'end');

    return wrap(216, out);
  }

  /* ------------------------------------------------------------ 索引容器（首屏） */

  function container() {
    OX = 210;
    OY = 196;
    SC = 1;
    var out = '';

    out += ticks(34, 96, 196, 10);
    out += sd(38, 96, 44, 96) + sd(38, 206, 44, 206);

    out += animRing(0, 0, 0, 82, 82, 'ring', 0.28, 2.0);
    out += line3([-112, 0, 0], [112, 0, 0], 'd');
    out += line3([0, -112, 0], [0, 112, 0], 'd');

    out += box3(0, 0, 0, 150, 86, 56, 's2');

    for (var x = -64; x <= 64; x += 19) {
      out += line3([x, 43, 3], [x, 43, 53], 's');
    }
    for (var y = -34; y <= 34; y += 17) {
      out += line3([75, y, 3], [75, y, 53], 's');
    }

    out += poly3([[-64, -36], [64, -36], [64, 36], [-64, 36]], 56.5, 'd', true);
    out += poly3([[-75, -43], [75, -43], [75, 43], [-75, 43]], 56, 'plate', true);
    out += line3([-75, 0, 56], [75, 0, 56], 'd');
    out += line3([0, -43, 56], [0, 43, 56], 'd');
    out += poly3([[-52, -14], [-20, -14], [-20, 10], [-52, 10]], 56, 'tick', true);
    var cap = proj(0, 0, 56.6);
    out += '<circle class="blink amber" cx="' + r1(cap[0]) + '" cy="' + r1(cap[1]) + '" r="1.7"/>';
    out += line3([-6, 43, 56], [-6, 43, 48], 's');
    out += line3([6, 43, 56], [6, 43, 48], 's');
    out += line3([-6, 43, 50], [6, 43, 50], 's');
    out += line3([-75, 0, 56], [-75, 0, 63], 's');
    out += line3([75, 0, 56], [75, 0, 63], 's');
    out += poly3([[-64, 43], [-20, 43], [-20, 6], [-64, 6]], 0.4, 'd', true);
    out += line3([-64, 43, 0], [-64, 43, 56], 's');
    out += line3([-20, 43, 0], [-20, 43, 56], 's');
    out += line3([-42, 43, 0], [-42, 43, 56], 'd');
    out += line3([-75, 0, 0], [-75, 0, 56], 's');
    out += line3([75, 0, 0], [75, 0, 56], 's');

    out += text(14, 26, 'CARGO / INDEX CONTAINER');
    out += text(14, 38, 'CLASS 00 · STATIC', 't3');
    out += text(406, 26, 'REF. 00', 't2', 'end');
    out += text(406, 38, 'SCAN 01', 't', 'end');
    out += text(14, 264, 'CAP 03 / LOAD 30 / LOCAL', 't3');
    out += text(406, 264, 'H 56 U', 't2', 'end');

    return wrap(272, out);
  }

  /* ------------------------------------------------------------ 微动效
   * 圆环：相位在世界坐标里推进，再逐帧投影成 path——虚实线间距与旋转节奏
   * 都跟静态等轴测线框一致，避免“在屏幕里转一个椭圆”的穿帮。
   * 航母：飞机的位置同样在世界坐标里算，再投影成屏幕标记；10 秒一轮，
   * 前段弹射起飞，后段拦阻降落。 */

  var rafId = 0;
  var CYCLE = 10;

  function jetAt(mode, u) {
    var s, e;
    if (mode === 'launch') {
      if (u < 0.3) return [-92, 0, 5.4, u / 0.3];
      if (u < 0.8) return [-92, 0, 5.4, 1];
      if (u < 2.6) {
        s = (u - 0.8) / 1.8;
        e = s * s;
        return [-92 + 176 * e, 0, 5.4, 1];
      }
      if (u < 4.0) {
        s = (u - 2.6) / 1.4;
        return [84 + 46 * s, 0, 5.4 + 34 * s, 1];
      }
      if (u < 4.6) return [130, 0, 39.4, 1 - (u - 4.0) / 0.6];
      return null;
    }
    if (u < 0.4) return [-112, 0, 14, (u / 0.4) * 0.9];
    if (u < 2.4) {
      s = (u - 0.4) / 2.0;
      e = s * s * (3 - 2 * s);
      return [-112 + 28 * e, 0, 14 - 8.3 * e, 1];
    }
    if (u < 3.4) {
      s = (u - 2.4) / 1.0;
      e = 1 - Math.pow(1 - s, 2);
      return [-84 + 60 * e, 0, 5.7, 1];
    }
    if (u < 4.0) return [-24, 0, 5.7, 1 - (u - 3.4) / 0.6];
    return null;
  }

  function startAnim(root) {
    if (!root || typeof window === 'undefined' || !window.requestAnimationFrame) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (rafId) return;

    var nodes = root.querySelectorAll('[data-anim="ring"]');
    var jets = root.querySelectorAll('[data-anim="jet"]');
    if (!nodes.length && !jets.length) return;

    var rings = [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      rings.push({
        el: el,
        ox: parseFloat(el.getAttribute('data-ox')),
        oy: parseFloat(el.getAttribute('data-oy')),
        sc: parseFloat(el.getAttribute('data-sc')),
        cx: parseFloat(el.getAttribute('data-cx')),
        cy: parseFloat(el.getAttribute('data-cy')),
        cz: parseFloat(el.getAttribute('data-cz')),
        rx: parseFloat(el.getAttribute('data-rx')),
        ry: parseFloat(el.getAttribute('data-ry')),
        speed: parseFloat(el.getAttribute('data-speed')),
        phase: parseFloat(el.getAttribute('data-phase'))
      });
    }

    var planes = [];
    for (var j = 0; j < jets.length; j++) {
      var jg = jets[j];
      planes.push({
        el: jg,
        mode: jg.getAttribute('data-mode'),
        t0: parseFloat(jg.getAttribute('data-t0')) || 0
      });
    }

    function apply(t) {
      var k, it, pos;
      for (k = 0; k < rings.length; k++) {
        it = rings[k];
        it.el.setAttribute('d', ringD(it.ox, it.oy, it.sc, it.cx, it.cy, it.cz,
          it.rx, it.ry, it.phase + it.speed * t, 64));
      }
      for (k = 0; k < planes.length; k++) {
        it = planes[k];
        var u = ((t - it.t0) % CYCLE + CYCLE) % CYCLE;
        pos = jetAt(it.mode, u);
        if (!pos) {
          it.el.style.opacity = 0;
          continue;
        }
        var p = projAt(210, 150, 1.2, pos[0], pos[1], pos[2]);
        var scale = 1 + pos[2] * 0.004;
        it.el.setAttribute('transform', 'translate(' + r1(p[0]) + ' ' + r1(p[1]) + ') rotate(30) scale(' + r1(scale * 100) / 100 + ')');
        it.el.style.opacity = pos[3];
      }
    }

    var frozen = /[?&]t=([\d.]+)/.exec(window.location.search);
    if (frozen) {
      apply(parseFloat(frozen[1]));
      return;
    }

    var last = 0;
    var start = 0;
    function frame(now) {
      if (!start) start = now;
      var t = (now - start) / 1000;
      var dt = last ? Math.min(t - last, 0.05) : 0.016;
      last = t;
      apply(t);
      rafId = window.requestAnimationFrame(frame);
    }
    rafId = window.requestAnimationFrame(frame);
  }

  /* ------------------------------------------------------------ 场景四：雷达哨兵 */

  /* 屏面上的航迹符号：方框 + 十字（世界坐标画，跟圆环同一投影） */
  function scopeMark(x, y, z) {
    var s = 5;
    var out = '';
    out += poly3([[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]], z, 's2', true);
    out += line3([x - s - 3, y, z], [x + s + 3, y, z], 's2');
    out += line3([x, y - s - 3, z], [x, y + s + 3, z], 's2');
    return out;
  }

  /* IFF 双菱形 */
  function iffMark(x, y, z) {
    return poly3([[x, y - 5], [x + 5, y], [x, y + 5], [x - 5, y]], z, 'd', true) +
      poly3([[x, y - 8], [x + 8, y], [x, y + 8], [x - 8, y]], z, 'd', true);
  }

  function radar() {
    OX = 206;
    OY = 158;
    SC = 1.17;
    var out = '';
    var i, a;

    out += ticks(24, 96, 190, 9);

    /* 机柜：三层方箱叠起来，正面开仪表盘和读数窗 */
    out += box3(0, 0, 0, 156, 124, 12, 's');
    out += box3(0, 0, 12, 146, 114, 20, 's2');
    out += box3(0, 0, 32, 134, 102, 8, 's2');

    /* 正面面板（平面 y = +D/2，用 x-z 两点画矩形） */
    function rectYZ(x0, x1, y, z0, z1, cls) {
      return line3([x0, y, z0], [x1, y, z0], cls) +
        line3([x1, y, z0], [x1, y, z1], cls) +
        line3([x1, y, z1], [x0, y, z1], cls) +
        line3([x0, y, z1], [x0, y, z0], cls);
    }
    var fy = 57;
    out += rectYZ(-58, 4, fy, 15, 30, 's');
    out += line3([-58, fy, 24], [4, fy, 24], 'd');
    out += rectYZ(14, 52, fy, 15, 30, 's');
    out += line3([18, fy, 20], [48, fy, 20], 'd');
    out += line3([18, fy, 25], [40, fy, 25], 'd');
    /* 两个旋钮（x-z 平面上的圆） */
    out += wheel3(-44, fy, 13, 7, 's2');
    out += wheel3(-20, fy, 13, 7, 's2');
    out += line3([-44, fy, 13], [-44, fy, 19], 's');
    out += line3([-20, fy, 13], [-23, fy, 18], 's');

    /* 顶部 PPI 圆屏 */
    var zs = 40;
    out += ring3(0, 0, zs, 60, 60, 's2');
    out += ring3(0, 0, zs, 40, 40, 'd');
    out += ring3(0, 0, zs, 20, 20, 'd');
    out += line3([-60, 0, zs], [60, 0, zs], 'd');
    out += line3([0, -60, zs], [0, 60, zs], 'd');
    for (i = 0; i < 16; i++) {
      a = i * Math.PI / 8;
      var t0 = i % 4 ? 60 : 54;
      out += line3([Math.cos(a) * t0, Math.sin(a) * t0, zs],
        [Math.cos(a) * 63, Math.sin(a) * 63, zs], 'tick');
    }

    /* 波束扇形（扫掠时这道扇形跟着转） */
    var wd = '';
    for (i = 0; i <= 12; i++) {
      a = 0.32 + (1.18 - 0.32) * (i / 12);
      var wp = proj(Math.cos(a) * 60, Math.sin(a) * 60, zs);
      wd += (i ? 'L' : 'M') + r1(wp[0]) + ' ' + r1(wp[1]);
    }
    var wc = proj(0, 0, zs);
    wd += 'L' + r1(wc[0]) + ' ' + r1(wc[1]) + 'Z';
    out += '<path class="d" d="' + wd + '"/>';
    out += line3([0, 0, zs], [Math.cos(0.32) * 60, Math.sin(0.32) * 60, zs], 'c');
    out += line3([0, 0, zs], [Math.cos(0.9) * 60, Math.sin(0.9) * 60, zs], 'd');

    /* 屏上回波：两条航迹十字、一个闪烁目标、一个 IFF 双菱形 */
    out += scopeMark(-30, 18, zs);
    out += scopeMark(30, -6, zs);
    var blip = proj(14, 42, zs);
    out += '<rect class="blink amber" x="' + r1(blip[0] - 2) + '" y="' + r1(blip[1] - 2) +
      '" width="4" height="4"/>';
    out += iffMark(-22, -42, zs);

    /* 后侧桅杆 + 旋转天线，缆线接到机柜 */
    var mx = 84, my = -66, mz = 54;
    out += line3([mx, my, 0], [mx, my, mz], 's2');
    out += line3([mx - 8, my, 0], [mx, my, 10], 's');
    out += line3([mx + 8, my, 0], [mx, my, 10], 's');
    out += animRing(mx, my, mz, 20, 20, 'ring', 0.34, 1.1);
    out += line3([mx - 20, my, mz], [mx + 20, my, mz], 's');
    out += line3([mx, my - 6, mz], [mx, my + 6, mz], 's2');
    var c1 = proj(52, 46, 0);
    var c2 = proj(mx - 22, my + 8, 0);
    out += sd(c1[0], c1[1] + 8, c2[0], c2[1]);

    out += text(12, 24, 'PPI SCOPE / 12 IN');
    out += text(12, 36, 'CLASS 04 · STATIC', 't3');
    out += text(408, 24, 'REF. 04', 't2', 'end');
    out += text(408, 36, 'RNG 40 KM', 't', 'end');
    out += text(12, 226, 'THR 8.0 DB / GATE AUTO', 't3');
    out += text(408, 226, 'SCAN 13 RPM', 't2', 'end');

    return wrap(230, out);
  }

  /* ------------------------------------------------------------ 场景五：SLG测试 */

  function blackRelay() {
    OX = 210;
    OY = 150;
    SC = 1;
    var out = '';
    var i;

    out += ticks(24, 96, 190, 9);

    /* 野战指挥终端：底座 + 顶面战术图 */
    out += box3(0, 0, 0, 150, 90, 12, 's');
    out += box3(0, 0, 12, 138, 78, 4, 's2');
    out += poly3([[-64, -36], [64, -36], [64, 36], [-64, 36]], 16.2, 'plate', true);

    /* 30×18 城市核心的等距网格 */
    for (i = -64; i <= 64; i += 16) out += line3([i, -36, 16.4], [i, 36, 16.4], 'd');
    for (i = -36; i <= 36; i += 12) out += line3([-64, i, 16.4], [64, i, 16.4], 'd');

    /* 推进路线与城市节点 */
    out += line3([-48, -24, 16.6], [-16, -12, 16.6], 'c');
    out += line3([-16, -12, 16.6], [16, 12, 16.6], 'c');
    out += line3([16, 12, 16.6], [48, 24, 16.6], 'c');
    out += ring3(16, 12, 16.8, 8, 8, 'c');

    /* 四支协约小队（青）与灰烬阵线（琥珀） */
    var pips = [
      [-48, -24, 'c'], [-32, -12, 'c'], [-16, -12, 'c'], [0, 0, 'c'],
      [16, 12, 'a'], [32, 24, 'a'], [48, 24, 'a']
    ];
    for (i = 0; i < pips.length; i++) {
      var p = proj(pips[i][0], pips[i][1], 17);
      out += '<rect class="blink' + (pips[i][2] === 'a' ? ' amber' : '') +
        '" x="' + r1(p[0] - 2) + '" y="' + r1(p[1] - 2) + '" width="4" height="4"/>';
    }

    /* 正面接口与状态灯 */
    var fy = 45;
    out += line3([-60, fy, 2], [60, fy, 2], 's');
    out += line3([-60, fy, 9], [60, fy, 9], 's');
    for (i = -48; i <= 48; i += 16) out += line3([i, fy, 4], [i, fy, 8], 'd');
    for (i = -40; i <= 40; i += 20) {
      var lp = proj(i, fy, 6);
      out += '<rect class="blink' + (i === 0 ? ' amber' : '') +
        '" x="' + r1(lp[0] - 1.5) + '" y="' + r1(lp[1] - 1.5) + '" width="3" height="3"/>';
    }

    /* 后方中继桅杆与信号环 */
    var mx = 80, my = -55, mz = 78;
    out += box3(mx, my, 0, 18, 18, 8, 's2');
    out += line3([mx, my, 8], [mx, my, mz], 's2');
    out += line3([mx - 8, my, 60], [mx + 8, my, 60], 's');
    out += line3([mx, my - 8, 60], [mx, my + 8, 60], 's');
    out += ring3(mx, my, mz, 14, 14, 'c');
    out += ring3(mx, my, mz, 26, 26, 'd');
    out += ring3(mx, my, mz, 38, 38, 'd');
    out += line3([60, 30, 4], [mx - 8, my + 8, 8], 'd');

    out += text(12, 24, 'TACTICAL NET / RELAY 05');
    out += text(12, 36, 'CLASS 05 · FIELD', 't3');
    out += text(408, 24, 'REF. 05', 't2', 'end');
    out += text(408, 36, 'LINK 07', 't', 'end');
    out += text(12, 226, 'GRID 30 × 18 / 4 SQUADS', 't3');
    out += text(408, 226, 'SIGNAL 98%', 't2', 'end');

    return wrap(230, out);
  }

  root.LAB_ANIM = { start: startAnim };

  root.LAB_ART = {
    carrier: carrier,
    robot: robot,
    swarm: swarm,
    container: container,
    radar: radar,
    blackRelay: blackRelay
  };
})(typeof window !== 'undefined' ? window : this);
