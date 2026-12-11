/* =============================================================================
 * robot-lab-2d / js/modfx.js
 * =============================================================================
 * 配件的「动态效果」与「仪器台」。
 *
 * 设计目标（v2.0.0）：
 *   学生每换一件配件，应该同时看到两件事发生变化 ——
 *     1) 地图上，机器人身上/周围出现了某种持续运动的图形（世界侧动态效果）
 *     2) 右栏仪器台上，那块小屏幕换成了这件配件自己的仪表（面板侧动态效果）
 *
 * 把两者放在同一张表里，是为了让"一件配件 = 一个可观察的现象"成立：
 * 表里每一条都同时给出 world()（怎么在地图上动）和 instr()（仪表怎么画）。
 *
 * 命名约定：本文件里
 *   r  = RL.App.robot（位置/朝向/轮速/电量）
 *   o  = RL.App.obs  （传感器快照，见 sensors.js 的 _out）
 *   cam= RL.Cam2D    （px(m) 米→像素，sx/sz 世界→屏幕）
 *   t  = 秒（动画时钟，来自 performance.now()，不受暂停影响，这样仪表
 *        在机器人停住时仍然是"活的"—— 冷战仪表盘该有的样子）
 *
 * 依赖：core.js（配色工具）、percept.js（不需要，但为了 obsDist 的顺序，
 *       modfx.js 必须排在 sensors.js 之后、main.js 之前）。
 * 不依赖 DOM：面板绘制只吃 (ctx, w, h)，方便单测。
 * ========================================================================== */
(function (global) {
  'use strict';

  var RL = global.RL;
  if (!RL) { throw new Error('[modfx.js] 必须先加载 core.js'); }
  var U = RL.util;

  /* ---------------------------------------------------------------------
   * 0. 调色：一律低对比的"荧光屏"色。没有纯白、没有纯黑。
   * ------------------------------------------------------------------ */
  var T = {
    ink: '#9daa97',   // 正文墨色（暗磷光）
    green: '#8fa389', // 主色：绿磷光
    amber: '#a2916a', // 警示：琥珀
    red: '#9a7168',   // 危险：暗红
    dim: '#6c7a68',   // 弱化
    line: 'rgba(157,170,151,0.22)',
    faint: 'rgba(157,170,151,0.10)'
  };

  /** #rrggbb + alpha → rgba() 字符串 */
  function rgba(hex, a) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function num(v) { return (typeof v === 'number' && isFinite(v)) ? v : null; }

  /* ---------------------------------------------------------------------
   * 1. 世界坐标小工具
   * ------------------------------------------------------------------ */

  /** 机器人自身坐标系里的一点（relA 弧度，d 米）→ 屏幕像素 */
  function P(cam, r, relA, d) {
    var a = r.yaw + relA;
    return {
      x: cam.sx(r.x + Math.cos(a) * d),
      y: cam.sz(r.z + Math.sin(a) * d)
    };
  }

  function line(ctx, a, b) {
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }

  function dot(ctx, p, rad) {
    ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, Math.PI * 2); ctx.fill();
  }

  /** 屏幕上以机器人中心为圆心的弧（用作脉冲环） */
  function arcPulse(ctx, cam, r, relA, halfA, d, alpha, width) {
    var c = { x: cam.sx(r.x), y: cam.sz(r.z) };
    var rad = cam.px(d);
    ctx.beginPath();
    ctx.arc(c.x, c.y, rad, -(r.yaw + relA + halfA), -(r.yaw + relA - halfA), false);
    ctx.lineWidth = width || Math.max(1, cam.px(0.02));
    ctx.strokeStyle = rgba(T.green, alpha);
    ctx.stroke();
  }

  /** 角度归一化到 (-PI, PI] */
  function wrapPi(a) {
    a = a % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  /** 扫描扇形（拖尾）：以相对机器人 relA 为中心的扇形，中心亮、边缘透明 */
  function beamWedge(ctx, cam, r, relA, half, d, alpha, tone) {
    var c = { x: cam.sx(r.x), y: cam.sz(r.z) };
    var rad = Math.max(2, cam.px(d));
    var g = ctx.createRadialGradient(c.x, c.y, cam.px(0.12), c.x, c.y, rad);
    g.addColorStop(0, rgba(tone || T.green, alpha));
    g.addColorStop(1, rgba(tone || T.green, 0));
    ctx.beginPath();
    ctx.moveTo(c.x, c.y);
    ctx.arc(c.x, c.y, rad, -(r.yaw + relA + half), -(r.yaw + relA - half), false);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
  }

  /** 命中闪光：扩散环 + 亮点 + 一条很淡的连线，glow 0~1 */
  function hitFlash(ctx, cam, r, relA, d, glow, tone, dotR) {
    if (!(glow > 0.02)) return;
    var col = tone || T.green;
    var p = P(cam, r, relA, d);
    var c = { x: cam.sx(r.x), y: cam.sz(r.z) };
    ctx.beginPath();
    ctx.moveTo(c.x, c.y); ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = rgba(col, 0.28 * glow);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(2, cam.px(0.05 + 0.45 * (1 - glow))), 0, Math.PI * 2);
    ctx.strokeStyle = rgba(col, 0.78 * glow);
    ctx.lineWidth = Math.max(1, cam.px(0.02));
    ctx.stroke();
    ctx.fillStyle = rgba(col, 0.30 + 0.65 * glow);
    dot(ctx, p, Math.max(1.7, (dotR || cam.px(0.035)) * (0.6 + 1.05 * glow)));
  }

  /** 波前标记：沿射线 frac(0=原点,1=命中点) 处的一个亮点 */
  function wavefront(ctx, cam, r, relA, d, frac, alpha, tone) {
    var p = P(cam, r, relA, d * frac);
    ctx.fillStyle = rgba(tone || T.green, alpha);
    dot(ctx, p, Math.max(1.2, cam.px(0.032)));
    ctx.strokeStyle = rgba(tone || T.green, alpha * 0.45);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(2, cam.px(0.075)), 0, Math.PI * 2);
    ctx.stroke();
  }

  /* ---------------------------------------------------------------------
   * 2. 面板小工具（画在仪器台的 296×88 小屏里）
   * ------------------------------------------------------------------ */

  function clipBox(ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#1a211a';
    ctx.fillRect(0, 0, w, h);
    // 屏幕内框 + 极淡的横向扫描线
    ctx.strokeStyle = rgba(T.ink, 0.14);
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (var y = 2; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  }

  function label(ctx, x, y, str, tone, align, size) {
    ctx.font = (size || 12) + 'px ui-monospace, Consolas, monospace';
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = tone || T.dim;
    ctx.fillText(str, x, y);
    ctx.textAlign = 'left';
  }

  /** 横条：frac 0~1 */
  function bar(ctx, x, y, w, h, frac, tone) {
    ctx.fillStyle = rgba(T.ink, 0.10);
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = rgba(tone || T.green, 0.72);
    ctx.fillRect(x, y, Math.max(0, Math.min(1, frac)) * w, h);
    ctx.strokeStyle = rgba(T.ink, 0.22);
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }

  /** 圆弧表：0~1 的指针表 */
  function gauge(ctx, cx, cy, rad, frac, tone, txt) {
    var a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    ctx.beginPath(); ctx.arc(cx, cy, rad, a0, a1); ctx.strokeStyle = rgba(T.ink, 0.18); ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, rad, a0, a0 + (a1 - a0) * U.clamp(frac, 0, 1)); ctx.strokeStyle = rgba(tone || T.green, 0.85); ctx.lineWidth = 2; ctx.stroke();
    for (var i = 0; i <= 4; i++) {
      var a = a0 + (a1 - a0) * i / 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (rad - 3), cy + Math.sin(a) * (rad - 3));
      ctx.lineTo(cx + Math.cos(a) * (rad + 1), cy + Math.sin(a) * (rad + 1));
      ctx.strokeStyle = rgba(T.ink, 0.22); ctx.lineWidth = 1; ctx.stroke();
    }
    if (txt) label(ctx, cx, cy + rad + 10, txt, tone || T.ink, 'center', 11);
  }

  /** 极坐标柱状图（环阵 / 雷达） */
  function polar(ctx, cx, cy, rad, dists, maxD, tone) {
    var n = dists.length;
    ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(T.ink, 0.16); ctx.lineWidth = 1; ctx.stroke();
    ctx.beginPath(); ctx.arc(cx, cy, rad * 0.5, 0, Math.PI * 2);
    ctx.strokeStyle = rgba(T.ink, 0.09); ctx.stroke();
    if (!n) return;
    for (var i = 0; i < n; i++) {
      // 屏幕坐标：右 = +X（机器人正前方朝右），下 = +Z
      var a = (i / n) * Math.PI * 2;
      var d = num(dists[i]);
      // 距离越近 → 柱子越长（贴脸最危险，视觉上最突出）
      var f = U.clamp(1 - (d === null ? maxD : d) / maxD, 0.06, 1);
      var r0 = rad * 0.12, r1 = rad * (0.12 + 0.88 * f);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.strokeStyle = rgba(tone || T.green, 0.60);
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  /** 一段文字 + 数值的固定格式（右对齐数值，等宽不跳） */
  function kv(ctx, x, y, k, v, tone) {
    label(ctx, x, y, k, T.dim, 'left', 12);
    label(ctx, x + 82, y, v, tone || T.ink, 'left', 12);
  }

  /* ---------------------------------------------------------------------
   * 3. 配件表
   * ---------------------------------------------------------------------
   * 每一条：
   *   label  顶栏短名
   *   tone   主色
   *   world(ctx, cam, r, o, t)   画在地图上（世界侧动态效果）
   *   read(o, r)                 一行读数（仪器台底部）
   *   instr(ctx, w, h, t, o, r)  画面板
   * ------------------------------------------------------------------ */
  var SPEC = {};

  /* ---------- 空置 ---------- */
  SPEC.none = {
    label: '空置', tone: T.dim,
    world: function () { },
    read: function () { return '扩展位留空'; },
    instr: function (ctx, w, h, t) {
      var a = 0.20 + 0.12 * Math.sin(t * 1.6);
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = rgba(T.ink, a);
      ctx.strokeRect(10.5, 14.5, w - 21, h - 28);
      ctx.setLineDash([]);
      label(ctx, w / 2, h / 2, '— 空置 —', rgba(T.dim, 0.9), 'center', 11);
    }
  };

  /* ---------- 超声波（前部三向） ---------- */
  SPEC.ultrasonic = {
    label: '超声波', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      var f = num(o.front); if (f === null) return;
      var half = Math.PI / 4;
      var c = { x: cam.sx(r.x), y: cam.sz(r.z) };
      // 一个 ping 的周期：发射 40% → 命中停顿 14% → 回波 34% → 收到 12%
      var CYC = 1.15;
      var p = (t % CYC) / CYC;
      var OUT = 0.40, HOLD = 0.14, BACK = 0.34;
      var hitP = P(cam, r, 0, f);

      // ① 发射：三道波前从机器人往外扩（0.9 秒一圈的老效果，但改成和 ping 同周期）
      if (p < OUT) {
        for (var k = 0; k < 3; k++) {
          var q = p / OUT - k * 0.17;
          if (q <= 0) continue;
          q = Math.min(1, q);
          arcPulse(ctx, cam, r, 0, half, f * q, 0.85 * (1 - q) + 0.14,
            Math.max(1.6, cam.px(0.032)));
        }
      }
      // ② 命中：障碍上闪一道弧 + 一条亮横线（声呐"看到"的是一个面，不是一个点）
      if (p >= OUT * 0.9 && p < OUT + HOLD + BACK * 0.45) {
        var g = 1 - Math.abs(p - (OUT + HOLD * 0.4)) / (HOLD + BACK * 0.45);
        g = U.clamp(g, 0, 1);
        arcPulse(ctx, cam, r, 0, half, f, 0.85 * g, Math.max(1.6, cam.px(0.042)));
        ctx.beginPath();
        ctx.moveTo(hitP.x - cam.px(0.17), hitP.y);
        ctx.lineTo(hitP.x + cam.px(0.17), hitP.y);
        ctx.strokeStyle = rgba(T.green, 0.85 * g);
        ctx.lineWidth = Math.max(1.6, cam.px(0.038));
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hitP.x, hitP.y, Math.max(2, cam.px(0.05 + 0.30 * (1 - g))), 0, Math.PI * 2);
        ctx.strokeStyle = rgba(T.green, 0.55 * g);
        ctx.lineWidth = Math.max(1, cam.px(0.02));
        ctx.stroke();
      }
      // ③ 回波：从障碍一路缩回机器人的波前 —— 测距真正在等的就是它
      var e0 = OUT + HOLD;
      if (p >= e0 && p < e0 + BACK) {
        var u = (p - e0) / BACK;
        arcPulse(ctx, cam, r, 0, half, f * (1 - u), 0.92 * (1 - u) + 0.14,
          Math.max(1.6, cam.px(0.04)));
        wavefront(ctx, cam, r, 0, f, 1 - u, 0.95, T.green);
      }
      // ④ 收到：机器人身上一圈小闪
      if (p >= e0 + BACK) {
        var w = (p - (e0 + BACK)) / Math.max(0.02, 1 - e0 - BACK);
        ctx.beginPath();
        ctx.arc(c.x, c.y, cam.px(0.20 + 0.34 * w), 0, Math.PI * 2);
        ctx.strokeStyle = rgba(T.green, 0.7 * (1 - w));
        ctx.lineWidth = Math.max(1.4, cam.px(0.03));
        ctx.stroke();
      }
      // ⑤ 常驻：命中横线（低亮度），任何时刻都看得出"前面有东西"
      ctx.beginPath();
      ctx.moveTo(hitP.x - cam.px(0.15), hitP.y);
      ctx.lineTo(hitP.x + cam.px(0.15), hitP.y);
      ctx.strokeStyle = rgba(T.green, 0.28);
      ctx.lineWidth = Math.max(1.2, cam.px(0.024));
      ctx.stroke();
    },
    read: function (o) { var f = num(o.front); return f === null ? '未装' : '前 ' + U.fmt(f, 2) + ' m'; },
    instr: function (ctx, w, h, t, o) {
      var rng = (RL.CONFIG.sensor && RL.CONFIG.sensor.range) || 4;
      kv(ctx, 10, 16, '前', (num(o.front) === null ? '--' : U.fmt(o.front, 2) + ' m'), T.green);
      kv(ctx, 10, 32, '左前', (num(o.left) === null ? '--' : U.fmt(o.left, 2) + ' m'));
      kv(ctx, 10, 48, '右前', (num(o.right) === null ? '--' : U.fmt(o.right, 2) + ' m'));
      bar(ctx, 10, 62, w - 20, 10, num(o.front) === null ? 0 : 1 - o.front / rng, T.green);
      // 右侧小表：把前向距离画成指针
      gauge(ctx, w - 52, h / 2, 24, num(o.front) === null ? 0 : 1 - o.front / rng, T.green);
    }
  };

  /* ---------- 红外接近 ---------- */
  SPEC.ir = {
    label: '红外', tone: T.amber,
    world: function (ctx, cam, r, o) {
      var l = num(o.irL), rr = num(o.irR);
      var pL = P(cam, r, -0.32, (l === null ? 0.32 : l));
      var pR = P(cam, r, 0.32, (rr === null ? 0.32 : rr));
      ctx.lineWidth = Math.max(1, cam.px(0.014));
      ctx.strokeStyle = rgba(T.amber, l === null ? 0.16 : 0.62); line(ctx, { x: cam.sx(r.x), y: cam.sz(r.z) }, pL);
      ctx.strokeStyle = rgba(T.amber, rr === null ? 0.16 : 0.62); line(ctx, { x: cam.sx(r.x), y: cam.sz(r.z) }, pR);
      if (l !== null) { ctx.fillStyle = rgba(T.amber, 0.85); dot(ctx, pL, Math.max(1.6, cam.px(0.035))); }
      if (rr !== null) { ctx.fillStyle = rgba(T.amber, 0.85); dot(ctx, pR, Math.max(1.6, cam.px(0.035))); }
    },
    read: function (o) {
      var l = num(o.irL), r = num(o.irR);
      if (l === null && r === null) return '前方开阔（> 0.32 m）';
      return 'L ' + (l === null ? '>' : U.fmt(l, 2)) + ' / R ' + (r === null ? '>' : U.fmt(r, 2)) + ' m';
    },
    instr: function (ctx, w, h, t, o) {
      var range = (RL.CONFIG.sensor && RL.CONFIG.sensor.irRange) || 0.32;
      var l = num(o.irL), rr = num(o.irR);
      // 两个接近开关 LED
      [[l, 'L', 40], [rr, 'R', 84]].forEach(function (it) {
        var on = it[0] !== null;
        ctx.beginPath(); ctx.arc(it[2], 26, 9, 0, Math.PI * 2);
        ctx.fillStyle = on ? rgba(T.amber, 0.80) : rgba(T.ink, 0.10);
        ctx.fill();
        ctx.strokeStyle = rgba(T.ink, 0.28); ctx.lineWidth = 1; ctx.stroke();
        label(ctx, it[2], 46, it[1], on ? T.amber : T.dim, 'center', 12);
      });
      // 阈值刻线 + 当前读数
      bar(ctx, 10, 62, w - 20, 10, l === null ? 0 : U.clamp(1 - l / range, 0, 1), T.amber);
      label(ctx, 10, 56, '阈值 ' + U.fmt(range, 2) + ' m · ' + (l === null && rr === null ? '无回波' : '贴近'), T.dim, 'left', 11);
    }
  };

  /* ---------- 激光雷达（360° 顶装） ---------- */
  SPEC.lidar = {
    label: '激光雷达', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      if (!o.lidar || !o.lidar.length) return;
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      var maxR = 5.5;
      var swRel = wrapPi((t * 2.4) % (Math.PI * 2));
      var i, b, a, p;

      // ① 全部束：极淡的静态线（像老雷达屏上的余辉）
      for (i = 0; i < o.lidar.length; i += 2) {
        b = o.lidar[i]; if (!b || !isFinite(b.d)) continue;
        a = r.yaw + b.a;
        p = { x: cx + Math.cos(a) * cam.px(b.d), y: cy + Math.sin(a) * cam.px(b.d) };
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = rgba(T.green, 0.075); ctx.lineWidth = 1; ctx.stroke();
      }
      // ② 扫描扇形拖尾：刚扫过的 0.7 弧度
      beamWedge(ctx, cam, r, swRel, 0.70, maxR, 0.20);
      beamWedge(ctx, cam, r, swRel, 0.26, maxR, 0.16);
      // ③ 扫描线本体
      var tip = P(cam, r, swRel, maxR);
      var grad = ctx.createLinearGradient(cx, cy, tip.x, tip.y);
      grad.addColorStop(0, rgba(T.green, 0.98));
      grad.addColorStop(1, rgba(T.green, 0));
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(tip.x, tip.y);
      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(1.8, cam.px(0.045));
      ctx.stroke();
      // ④ 命中点：扫描线刚扫过时闪一下，拖尾 0.55 弧度内线性衰减
      for (i = 0; i < o.lidar.length; i++) {
        b = o.lidar[i]; if (!b || !isFinite(b.d)) continue;
        if (b.d >= maxR - 0.02) continue;            // 这一束没打到东西
        var dq = wrapPi(swRel - b.a);
        if (dq < 0 || dq > 0.55) continue;
        hitFlash(ctx, cam, r, b.a, b.d, 1 - dq / 0.55, T.green, cam.px(0.03));
      }
    },
    read: function (o) {
      if (!o.lidar || !o.lidar.length) return '未装';
      var m = 99;
      for (var i = 0; i < o.lidar.length; i++) if (isFinite(o.lidar[i].d) && o.lidar[i].d < m) m = o.lidar[i].d;
      return o.lidar.length + ' 束 · 最近 ' + U.fmt(m, 2) + ' m';
    },
    instr: function (ctx, w, h, t, o) {
      var cx = w - 56, cy = h / 2, rad = Math.min(h / 2 - 8, 34);
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(T.ink, 0.20); ctx.lineWidth = 1; ctx.stroke();
      ctx.beginPath(); ctx.arc(cx, cy, rad * 0.55, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(T.ink, 0.10); ctx.stroke();
      if (o.lidar && o.lidar.length) {
        var maxR = 5.5;
        ctx.fillStyle = rgba(T.green, 0.55);
        for (var i = 0; i < o.lidar.length; i += 1) {
          var b = o.lidar[i]; if (!b || !isFinite(b.d)) continue;
          var f = U.clamp(b.d / maxR, 0.04, 1);
          var a = -(b.a);   // 绘图时角度取负：canvas 的 y 向下
          ctx.fillRect(cx + Math.cos(a) * rad * f - 0.7, cy + Math.sin(a) * rad * f - 0.7, 1.6, 1.6);
        }
        var sw = -(t * 2.6) % (Math.PI * 2);
        ctx.beginPath(); ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(sw) * rad, cy + Math.sin(sw) * rad);
        ctx.strokeStyle = rgba(T.green, 0.75); ctx.lineWidth = 1.6; ctx.stroke();
      }
      label(ctx, 10, 16, '360° 扫描', T.dim, 'left', 11);
      label(ctx, 10, 34, '量程 5.5 m', T.ink, 'left', 12);
      label(ctx, 10, 52, '束数 ' + (o.lidar ? o.lidar.length : 0), T.ink, 'left', 12);
    }
  };

  /* ---------- 机械碰撞开关 ---------- */
  SPEC.bumper = {
    label: '碰撞开关', tone: T.red,
    world: function (ctx, cam, r, o, t) {
      var hit = !!o.bumper;
      var p = P(cam, r, 0, 0.22);
      var q = P(cam, r, 0, 0.30 + (hit ? 0.02 * Math.sin(t * 50) : 0));
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
      ctx.strokeStyle = rgba(hit ? T.red : T.dim, hit ? 0.95 : 0.35);
      ctx.lineWidth = Math.max(1.6, cam.px(0.045)); ctx.stroke();
      if (hit) {
        for (var i = 0; i < 6; i++) {
          var a = r.yaw + (Math.random() - 0.5) * 1.6;
          var d0 = 0.22, d1 = 0.26 + Math.random() * 0.22;
          line(ctx, P(cam, r, a - r.yaw, d0), P(cam, r, a - r.yaw, d1));
          ctx.strokeStyle = rgba(T.red, 0.8); ctx.lineWidth = 1;
        }
      }
    },
    read: function (o, r) { return (o.bumper ? '触点闭合' : '触点断开') + ' · 累计 ' + (r ? r.collisionCount : 0); },
    instr: function (ctx, w, h, t, o, r) {
      var hit = !!o.bumper;
      var pulse = hit ? (0.55 + 0.45 * Math.sin(t * 24)) : 0.16;
      ctx.beginPath(); ctx.arc(44, h / 2, 20, 0, Math.PI * 2);
      ctx.fillStyle = rgba(T.red, pulse); ctx.fill();
      ctx.strokeStyle = rgba(T.ink, 0.30); ctx.lineWidth = 1; ctx.stroke();
      label(ctx, 44, h / 2, hit ? '闭合' : '断开', hit ? T.ink : T.dim, 'center', 12);
      kv(ctx, 84, 22, '累计碰撞', String(r ? r.collisionCount : 0), hit ? T.red : T.ink);
      kv(ctx, 84, 40, '触点状态', hit ? 'ON' : 'OFF', hit ? T.red : T.dim);
      label(ctx, 84, 60, '只有真撞上才给信号', T.dim, 'left', 11);
    }
  };

  /* ---------- 激光测距仪（极窄视野 / 极远量程） ---------- */
  SPEC.laserRange = {
    label: '激光测距', tone: T.green,
    world: function (ctx, cam, r, o) {
      if (!o.laser || !o.laser.length) return;
      var M = RL.MODULES.laserRange.params;
      for (var i = 0; i < o.laser.length; i++) {
        var b = o.laser[i]; if (!b || !isFinite(b.d)) continue;
        var hit = b.d < M.range - 0.01;
        var p = P(cam, r, b.a, b.d);
        ctx.beginPath();
        ctx.moveTo(cam.sx(r.x), cam.sz(r.z));
        ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = rgba(T.green, hit ? 0.55 : 0.16);
        ctx.lineWidth = i === 1 ? Math.max(1.2, cam.px(0.012)) : 1;
        ctx.stroke();
        if (hit) {
          var pulse = 0.55 + 0.45 * Math.sin(t * 7 - i * 0.8);
          hitFlash(ctx, cam, r, b.a, b.d, U.clamp(pulse, 0.15, 1), T.green, cam.px(0.028));
        }
      }
      // 视野边界（两条虚线，说明"它只看得见这么窄一条"）
      var M2 = M;
      [-M2.fov, M2.fov].forEach(function (a) {
        var q = P(cam, r, a, Math.min(3.2, M2.range));
        ctx.setLineDash([4, 5]);
        ctx.strokeStyle = rgba(T.ink, 0.14); ctx.lineWidth = 1;
        line(ctx, { x: cam.sx(r.x), y: cam.sz(r.z) }, q);
        ctx.setLineDash([]);
      });
    },
    read: function (o) {
      if (!o.laser || !o.laser.length) return '未装';
      var b = o.laser[Math.floor(o.laser.length / 2)];
      return (b && isFinite(b.d) ? U.fmt(b.d, 2) : '--') + ' m（量程 20）';
    },
    instr: function (ctx, w, h, t, o) {
      var M = RL.MODULES.laserRange.params;
      var n = o.laser ? o.laser.length : 0;
      for (var i = 0; i < Math.min(3, n); i++) {
        var d = o.laser[i].d;
        kv(ctx, 10, 16 + i * 15, '-' + (i - 1) + '°', (isFinite(d) ? U.fmt(d, 2) : '--') + ' m',
          isFinite(d) && d < M.range ? T.green : T.dim);
      }
      // 20 m 量程：把 0~20 m 压成一条刻度尺
      var y = h - 20;
      ctx.beginPath(); ctx.moveTo(10, y); ctx.lineTo(w - 10, y);
      ctx.strokeStyle = rgba(T.ink, 0.24); ctx.lineWidth = 1; ctx.stroke();
      for (var m = 0; m <= 20; m += 5) {
        var x = 10 + (w - 20) * m / 20;
        ctx.beginPath(); ctx.moveTo(x, y - 3); ctx.lineTo(x, y + 3);
        ctx.strokeStyle = rgba(T.ink, 0.24); ctx.stroke();
        label(ctx, x, y + 9, String(m), T.dim, 'center', 8);
      }
      var d0 = (o.laser && o.laser[1] && isFinite(o.laser[1].d)) ? o.laser[1].d : 0;
      ctx.fillStyle = rgba(T.green, 0.85);
      ctx.fillRect(10 + (w - 20) * U.clamp(d0 / 20, 0, 1) - 1, y - 6, 3, 12);
      label(ctx, 10, 62, '视野 ±1.7° · 偏一点就测不到', T.dim, 'left', 11);
    }
  };

  /* ---------- 云台声呐（摆头扫描） ---------- */
  SPEC.servoSonar = {
    label: '云台声呐', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      var M = RL.MODULES.servoSonar.params;
      var ang = (o.servo && isFinite(o.servo.ang)) ? o.servo.ang : 0;
      var d = (o.servo && isFinite(o.servo.d)) ? o.servo.d : M.range;
      // 扫过的拖尾
      for (var k = 0; k < 8; k++) {
        var a = ang - Math.sign(Math.cos(t)) * k * 0.05;
        var al = 0.30 * (1 - k / 8);
        line(ctx, { x: cam.sx(r.x), y: cam.sz(r.z) }, P(cam, r, a, Math.min(d, M.range)));
        ctx.strokeStyle = rgba(T.green, al); ctx.lineWidth = 1;
      }
      var p = P(cam, r, ang, Math.min(d, M.range));
      ctx.strokeStyle = rgba(T.green, 0.78); ctx.lineWidth = Math.max(1.4, cam.px(0.026));
      line(ctx, { x: cam.sx(r.x), y: cam.sz(r.z) }, p);
      // 回波：亮点在两米的路程上来回跑
      if (d < M.range - 0.02) {
        var ec = Math.abs(((t * 2.2) % 2) - 1);
        wavefront(ctx, cam, r, ang, Math.min(d, M.range), ec, 0.85, T.green);
        hitFlash(ctx, cam, r, ang, Math.min(d, M.range), 0.9 - 0.5 * ec, T.green, cam.px(0.032));
      }
      ctx.fillStyle = rgba(T.green, 0.9); dot(ctx, p, Math.max(1.5, cam.px(0.04)));
    },
    read: function (o) {
      if (!o.servo) return '未装';
      return U.fmt(U.deg(o.servo.ang), 0) + '° · ' + U.fmt(o.servo.d, 2) + ' m';
    },
    instr: function (ctx, w, h, t, o) {
      var M = RL.MODULES.servoSonar.params;
      var ang = (o.servo && isFinite(o.servo.ang)) ? o.servo.ang : 0;
      var d = (o.servo && isFinite(o.servo.d)) ? o.servo.d : M.range;
      var cx = w - 60, cy = h / 2, rad = Math.min(h / 2 - 10, 30);
      // 扇形扫描区
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, rad, -M.sweep, M.sweep, false);
      ctx.closePath();
      ctx.fillStyle = rgba(T.green, 0.10); ctx.fill();
      ctx.strokeStyle = rgba(T.ink, 0.20); ctx.lineWidth = 1; ctx.stroke();
      // 指针
      var a = ang;
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
      ctx.strokeStyle = rgba(T.green, 0.9); ctx.lineWidth = 2; ctx.stroke();
      // 回波点
      var f = U.clamp(d / M.range, 0.05, 1);
      ctx.fillStyle = rgba(T.green, 0.9);
      dot(ctx, { x: cx + Math.cos(a) * rad * f, y: cy + Math.sin(a) * rad * f }, 2.4);
      kv(ctx, 10, 20, '朝向', U.fmt(U.deg(ang), 0) + '°');
      kv(ctx, 10, 40, '回波', U.fmt(d, 2) + ' m');
      label(ctx, 10, 60, '一周 ' + U.fmt(1 / M.rate, 2) + ' s', T.dim, 'left', 11);
    }
  };

  /* ---------- 顶视雷达（5.5 m 环扫） ---------- */
  SPEC.lidarTop = {
    label: '顶视雷达', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      if (!o.lidar || !o.lidar.length) return;
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      var maxR = 5.5;
      var sweep = (t * 3.0) % (Math.PI * 2);
      var swRel = wrapPi(sweep);
      for (var i = 0; i < o.lidar.length; i++) {
        var b = o.lidar[i]; if (!b || !isFinite(b.d)) continue;
        var a = r.yaw + b.a;
        var p = { x: cx + Math.cos(a) * cam.px(b.d), y: cy + Math.sin(a) * cam.px(b.d) };
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = rgba(T.green, 0.10); ctx.lineWidth = 1; ctx.stroke();
        // 扫过时命中点闪一下
        if (b.d < maxR - 0.02) {
          var dq = wrapPi(swRel - b.a);
          if (dq >= 0 && dq <= 0.5) hitFlash(ctx, cam, r, b.a, b.d, 1 - dq / 0.5, T.green, cam.px(0.028));
        }
      }
      beamWedge(ctx, cam, r, swRel, 0.55, maxR, 0.16);
      // 转塔 + 环形扫描带
      ctx.beginPath(); ctx.arc(cx, cy, cam.px(0.16), 0, Math.PI * 2);
      ctx.strokeStyle = rgba(T.green, 0.55); ctx.lineWidth = Math.max(1, cam.px(0.02)); ctx.stroke();
      for (var k = 0; k < 3; k++) {
        var rr2 = cam.px(1.2 + k * 1.6);
        ctx.beginPath();
        ctx.arc(cx, cy, rr2, -(sweep + r.yaw) - 0.5, -(sweep + r.yaw) + 0.05, false);
        ctx.strokeStyle = rgba(T.green, 0.30 - k * 0.07);
        ctx.lineWidth = Math.max(1, cam.px(0.025)); ctx.stroke();
      }
    },
    read: function (o) {
      if (!o.lidar || !o.lidar.length) return '未装';
      return '环扫 ' + o.lidar.length + ' 束';
    },
    instr: function (ctx, w, h, t, o) {
      var cx = w - 56, cy = h / 2, rad = Math.min(h / 2 - 8, 32);
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(T.ink, 0.22); ctx.lineWidth = 1; ctx.stroke();
      if (o.lidar && o.lidar.length) {
        var sw = -(t * 3.0) % (Math.PI * 2);
        for (var k = 0; k < 4; k++) {
          ctx.beginPath(); ctx.arc(cx, cy, rad * (0.35 + k * 0.2), sw - 0.55 + k * 0.08, sw + 0.05);
          ctx.strokeStyle = rgba(T.green, 0.30 - k * 0.05); ctx.lineWidth = 2; ctx.stroke();
        }
      }
      label(ctx, 10, 18, '车顶环扫', T.dim, 'left', 11);
      label(ctx, 10, 36, '量程 5.5 m', T.ink, 'left', 12);
      label(ctx, 10, 54, '水平切面 0.55 m', T.ink, 'left', 12);
    }
  };

  /* ---------- 超声波环阵（八向 / 短量程） ---------- */
  SPEC.sonarRing = {
    label: '环阵', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      if (!o.ring || !o.ring.length) return;
      var RC = 0.85;                                  // 每向 ping 周期
      for (var i = 0; i < o.ring.length; i++) {
        var b = o.ring[i]; if (!b || !isFinite(b.d)) continue;
        var ph = (((t / RC) + i / o.ring.length) % 1);
        var dh = Math.min(b.d, 2.6);
        var q = P(cam, r, b.a, dh);
        // 出发波前
        if (ph < 0.5) {
          var u = ph / 0.5;
          var p = P(cam, r, b.a, dh * u);
          ctx.beginPath(); ctx.moveTo(cam.sx(r.x), cam.sz(r.z)); ctx.lineTo(p.x, p.y);
          ctx.strokeStyle = rgba(T.green, 0.40 * (1 - u));
          ctx.lineWidth = Math.max(1, cam.px(0.02)); ctx.stroke();
        } else {
          // 命中闪光（只在真打到东西时）
          if (b.d < 2.55) hitFlash(ctx, cam, r, b.a, dh, 1 - (ph - 0.5) / 0.5, T.green, cam.px(0.022));
        }
        ctx.fillStyle = rgba(T.green, 0.42); dot(ctx, q, Math.max(1.1, cam.px(0.024)));
      }
    },
    read: function (o) {
      if (!o.ring || !o.ring.length) return '未装';
      var m = 99;
      for (var i = 0; i < o.ring.length; i++) if (isFinite(o.ring[i].d) && o.ring[i].d < m) m = o.ring[i].d;
      return o.ring.length + ' 向 · 最近 ' + U.fmt(m, 2) + ' m';
    },
    instr: function (ctx, w, h, t, o) {
      var cx = w - 56, cy = h / 2, rad = Math.min(h / 2 - 8, 31);
      var dists = [];
      if (o.ring) for (var i = 0; i < o.ring.length; i++) dists.push(o.ring[i].d);
      polar(ctx, cx, cy, rad, dists, 2.6, T.green);
      label(ctx, 10, 18, '8 向环阵', T.dim, 'left', 11);
      label(ctx, 10, 36, '量程 2.6 m', T.ink, 'left', 12);
      label(ctx, 10, 52, '装高 0.15 m', T.ink, 'left', 12);
      label(ctx, 10, 68, '噪声大、会漏检', T.dim, 'left', 11);
    }
  };

  /* ---------- IMU（姿态） ---------- */
  SPEC.imu = {
    label: 'IMU', tone: T.amber,
    world: function (ctx, cam, r, o, t) {
      var yaw = (o.imu && isFinite(o.imu.yaw)) ? o.imu.yaw : r.yaw;
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      var len = cam.px(0.55);
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(yaw) * len, cy - Math.sin(yaw) * len);
      ctx.lineTo(cx + Math.cos(yaw) * len, cy + Math.sin(yaw) * len);
      ctx.strokeStyle = rgba(T.amber, 0.30); ctx.lineWidth = 1; ctx.stroke();
      // 车身十字（表示它测到的是"车身姿态"而不是位置）
      var q = cam.px(0.24);
      ctx.beginPath();
      ctx.moveTo(cx - q, cy); ctx.lineTo(cx + q, cy);
      ctx.moveTo(cx, cy - q); ctx.lineTo(cx, cy + q);
      ctx.strokeStyle = rgba(T.amber, 0.45); ctx.lineWidth = 1; ctx.stroke();
    },
    read: function (o, r) {
      if (!o.imu) return '未装';
      return '航向 ' + U.fmt(U.deg(o.imu.yaw), 1) + '° · ω ' + U.fmt(o.imu.gz, 2) + ' rad/s';
    },
    instr: function (ctx, w, h, t, o, r) {
      var yaw = (o.imu && isFinite(o.imu.yaw)) ? o.imu.yaw : (r ? r.yaw : 0);
      var cx = 46, cy = h / 2, rad = 24;
      ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(T.ink, 0.24); ctx.lineWidth = 1; ctx.stroke();
      // 罗盘指针
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(yaw) * (rad - 4), cy + Math.sin(yaw) * (rad - 4));
      ctx.strokeStyle = rgba(T.amber, 0.9); ctx.lineWidth = 2; ctx.stroke();
      label(ctx, cx, cy + rad + 8, U.fmt(U.deg(yaw), 0) + '°', T.amber, 'center', 11);
      var gz = (o.imu && isFinite(o.imu.gz)) ? o.imu.gz : 0;
      kv(ctx, 88, 22, '航向', U.fmt(U.deg(yaw), 1) + '°', T.amber);
      kv(ctx, 88, 40, '角速度', U.fmt(gz, 2));
      bar(ctx, 88, 54, w - 98, 8, U.clamp(Math.abs(gz) / 2.6, 0, 1), T.amber);
    }
  };

  /* ---------- 大电池 ---------- */
  SPEC.batteryHot = {
    label: '大电池', tone: T.green,
    world: function (ctx, cam, r) {
      var b = U.clamp(r.battery, 0, 100) / 100;
      var p = P(cam, r, Math.PI, 0.20);
      ctx.beginPath(); ctx.arc(p.x, p.y, cam.px(0.10), 0, Math.PI * 2);
      ctx.strokeStyle = rgba(T.green, 0.20 + 0.5 * b); ctx.lineWidth = 2; ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, cam.px(0.10), -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * b, false);
      ctx.strokeStyle = rgba(b < 0.2 ? T.red : T.green, 0.85); ctx.lineWidth = 2; ctx.stroke();
    },
    read: function (o, r) { return r ? U.fmt(r.battery, 0) + '% · ' + U.fmt(r.batteryDrain || 0, 2) + ' %/s' : '--'; },
    instr: function (ctx, w, h, t, o, r) {
      var b = r ? U.clamp(r.battery, 0, 100) : 0;
      // 电池格
      ctx.strokeStyle = rgba(T.ink, 0.30); ctx.lineWidth = 1;
      ctx.strokeRect(10.5, 22.5, 120, 30);
      ctx.fillRect(131, 31, 3, 12);
      var cells = 6, on = Math.ceil(b / 100 * cells);
      for (var i = 0; i < cells; i++) {
        if (i < on) {
          ctx.fillStyle = rgba(b < 20 ? T.red : T.green, 0.65);
          ctx.fillRect(14 + i * 19, 26, 16, 23);
        }
      }
      kv(ctx, 148, 26, '电量', U.fmt(b, 0) + ' %', b < 20 ? T.red : T.green);
      kv(ctx, 148, 44, '放电', U.fmt(r ? (r.batteryDrain || 0) : 0, 2) + ' %/s');
      label(ctx, 10, 66, '电池越重，加速度越低', T.dim, 'left', 11);
    }
  };

  /* ---------- 高位毫米波 ---------- */
  SPEC.radarHigh = {
    label: '毫米波', tone: T.amber,
    world: function (ctx, cam, r, o, t) {
      if (!o.radar || !o.radar.length) return;
      var M = RL.MODULES.radarHigh.params;
      for (var i = 0; i < o.radar.length; i++) {
        var b = o.radar[i]; if (!b || !isFinite(b.d)) continue;
        var hit = b.d < M.range - 0.01;
        var p = P(cam, r, b.a, b.d);
        ctx.setLineDash([7, 6]);
        ctx.beginPath(); ctx.moveTo(cam.sx(r.x), cam.sz(r.z)); ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = rgba(T.amber, hit ? 0.42 : 0.14);
        ctx.lineWidth = Math.max(1.2, cam.px(0.024)); ctx.stroke();
        ctx.setLineDash([]);
        if (hit) { ctx.fillStyle = rgba(T.amber, 0.8); dot(ctx, p, Math.max(1.4, cam.px(0.03))); }
      }
      // 门槛提示：装高 0.55，看不见 0.44 以下的东西
      var q = P(cam, r, 0, 0.9);
      ctx.setLineDash([2, 4]);
      ctx.beginPath(); ctx.moveTo(cam.sx(r.x), cam.sz(r.z)); ctx.lineTo(q.x, q.y);
      ctx.strokeStyle = rgba(T.ink, 0.16); ctx.lineWidth = 1; ctx.stroke();
      ctx.setLineDash([]);
    },
    read: function (o) {
      if (!o.radar || !o.radar.length) return '未装';
      var m = 99;
      for (var i = 0; i < o.radar.length; i++) if (isFinite(o.radar[i].d) && o.radar[i].d < m) m = o.radar[i].d;
      return '5 束 · 最近 ' + U.fmt(m, 2) + ' m';
    },
    instr: function (ctx, w, h, t, o) {
      var M = RL.MODULES.radarHigh.params;
      var n = o.radar ? o.radar.length : 0;
      for (var i = 0; i < n; i++) {
        var d = o.radar[i].d;
        kv(ctx, 10, 16 + i * 13, '束' + (i + 1), (isFinite(d) ? U.fmt(d, 2) : '--') + ' m',
          isFinite(d) && d < M.range ? T.amber : T.dim);
      }
      label(ctx, 10, h - 16, '装高 0.55 m → 看不见 0.44 m 以下', T.dim, 'left', 11);
      // 高度剖面条：地面到 0.8 m
      var x0 = w - 34, y0 = 14, hh = h - 30;
      ctx.strokeStyle = rgba(T.ink, 0.24); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + hh); ctx.stroke();
      var band = (1 - 0.44 / 0.8) * hh;
      ctx.fillStyle = rgba(T.ink, 0.07);
      ctx.fillRect(x0 + 2, y0 + band, 16, hh - band);
      ctx.fillStyle = rgba(T.amber, 0.8);
      ctx.fillRect(x0 + 2, y0 + (1 - 0.55 / 0.8) * hh - 1, 16, 2);
    }
  };

  /* ---------- UWB 室内定位 ---------- */
  SPEC.uwb = {
    label: 'UWB', tone: T.amber,
    world: function (ctx, cam, r, o, t) {
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      if (!o.pose) {
        // 丢帧：画一个空心的问号框
        ctx.strokeStyle = rgba(T.amber, 0.35); ctx.lineWidth = 1;
        ctx.strokeRect(cx - 4.5, cy - 4.5, 9, 9);
        return;
      }
      var ex = cam.sx(o.pose.x), ey = cam.sz(o.pose.z);
      var err = Math.hypot(o.pose.x - r.x, o.pose.z - r.z);
      // 误差圆（脉动）
      var pr = cam.px(Math.max(0.10, err * 2)) * (1 + 0.08 * Math.sin(t * 3));
      ctx.beginPath(); ctx.arc(ex, ey, pr, 0, Math.PI * 2);
      ctx.strokeStyle = rgba(T.amber, 0.35); ctx.lineWidth = 1; ctx.stroke();
      // 估计点 + 真实点 + 连线
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(cx, cy);
      ctx.strokeStyle = rgba(T.amber, 0.5); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = rgba(T.amber, 0.9);
      ctx.fillRect(ex - 3, ey - 3, 6, 6);
      ctx.strokeStyle = rgba(T.ink, 0.5);
      ctx.strokeRect(cx - 3.5, cy - 3.5, 7, 7);
    },
    read: function (o, r) {
      if (!o.pose) return '丢帧（无信号）';
      var e = Math.hypot(o.pose.x - r.x, o.pose.z - r.z);
      return '误差 ' + U.fmt(e, 3) + ' m';
    },
    instr: function (ctx, w, h, t, o, r) {
      if (!o.pose) {
        label(ctx, w / 2, h / 2, '无信号 · 丢帧', rgba(T.dim, 0.95), 'center', 11);
        return;
      }
      var e = Math.hypot(o.pose.x - (r ? r.x : 0), o.pose.z - (r ? r.z : 0));
      kv(ctx, 10, 20, 'X', U.fmt(o.pose.x, 2) + ' m', T.amber);
      kv(ctx, 10, 38, 'Z', U.fmt(o.pose.z, 2) + ' m', T.amber);
      kv(ctx, 10, 56, '误差', U.fmt(e, 3) + ' m', e > 0.08 ? T.red : T.green);
      // 误差条形（0~20 cm）
      bar(ctx, 120, 52, w - 130, 9, U.clamp(e / 0.20, 0, 1), e > 0.08 ? T.red : T.green);
      label(ctx, 120, 22, '绝对定位，不累积误差', T.dim, 'left', 11);
      label(ctx, 120, 38, 'σ ≈ 4 cm', T.dim, 'left', 11);
    }
  };

  /* ---------- 差速轮组 ---------- */
  SPEC.diff = {
    label: '差速', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      var b = cam.px(0.30 / 2);       // 轮距的一半
      var fwd = { x: Math.cos(r.yaw), y: Math.sin(r.yaw) };
      var side = { x: -fwd.y, y: fwd.x };
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      [[-1, r.vl], [1, r.vr]].forEach(function (it) {
        var px = cx + side.x * b * it[0], py = cy + side.y * b * it[0];
        var sp = Math.abs(it[1] || 0) / Math.max(0.01, (r.params ? r.params.maxSpeed : 0.62));
        for (var k = 0; k < 3; k++) {
          var ph = ((t * 4 + k / 3 + it[0] * 0.3) % 1);
          ctx.beginPath();
          ctx.arc(px, py, cam.px(0.05) * (0.4 + 0.6 * ph), 0, Math.PI * 2);
          ctx.strokeStyle = rgba(T.green, 0.28 * (1 - ph)); ctx.lineWidth = 1; ctx.stroke();
        }
        ctx.fillStyle = rgba(T.green, 0.32 + 0.4 * sp);
        dot(ctx, { x: px, y: py }, Math.max(1.6, cam.px(0.03)));
      });
    },
    read: function (o, r) { return r ? 'L ' + U.fmt(r.vl, 2) + ' / R ' + U.fmt(r.vr, 2) + ' m/s' : '--'; },
    instr: function (ctx, w, h, t, o, r) {
      var vl = r ? r.vl : 0, vr = r ? r.vr : 0;
      var mx = r && r.params ? (r.params.maxSpeed || 0.62) : 0.62;
      kv(ctx, 10, 18, '左轮', U.fmt(vl, 2) + ' m/s', Math.abs(vl) > 0.01 ? T.green : T.dim);
      bar(ctx, 10, 26, w - 20, 9, Math.abs(vl) / mx, T.green);
      kv(ctx, 10, 46, '右轮', U.fmt(vr, 2) + ' m/s', Math.abs(vr) > 0.01 ? T.green : T.dim);
      bar(ctx, 10, 54, w - 20, 9, Math.abs(vr) / mx, T.green);
      label(ctx, 10, 72, '两边转速不同 → 车就转弯', T.ink, 'left', 11);
    }
  };

  /* ---------- 麦克纳姆轮组 ---------- */
  SPEC.omni = {
    label: '麦克纳姆', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      for (var i = 0; i < 4; i++) {
        var a = Math.PI / 4 + i * Math.PI / 2 + r.yaw;
        var px = cx + Math.cos(a) * cam.px(0.20);
        var py = cy + Math.sin(a) * cam.px(0.20);
        var spin = (t * 6 + i) % (Math.PI * 2);
        ctx.beginPath();
        ctx.moveTo(px - Math.cos(spin) * cam.px(0.045), py - Math.sin(spin) * cam.px(0.045));
        ctx.lineTo(px + Math.cos(spin) * cam.px(0.045), py + Math.sin(spin) * cam.px(0.045));
        ctx.strokeStyle = rgba(T.green, 0.42); ctx.lineWidth = 1; ctx.stroke();
      }
      // 合成速度矢量
      var sp = Math.hypot(r.v, 0);
      if (sp > 0.02) {
        var p = P(cam, r, 0, Math.min(0.9, sp * 1.2));
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(p.x, p.y);
        ctx.strokeStyle = rgba(T.green, 0.55); ctx.lineWidth = 2; ctx.stroke();
      }
    },
    read: function (o, r) { return '可全向平移 · v ' + (r ? U.fmt(r.v, 2) : '--') + ' m/s'; },
    instr: function (ctx, w, h, t, o, r) {
      var cx = 52, cy = h / 2;
      // 四个轮子 + 矢量
      for (var i = 0; i < 4; i++) {
        var a = Math.PI / 4 + i * Math.PI / 2;
        var px = cx + Math.cos(a) * 22, py = cy + Math.sin(a) * 22;
        ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(T.green, 0.6); ctx.lineWidth = 1.4; ctx.stroke();
      }
      var vv = r ? r.v : 0;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.min(28, vv * 40), cy);
      ctx.strokeStyle = rgba(T.amber, 0.8); ctx.lineWidth = 2; ctx.stroke();
      kv(ctx, 96, 22, '平移速度', U.fmt(vv, 2) + ' m/s');
      kv(ctx, 96, 40, '转向', (r ? U.fmt(r.w, 2) : '--') + ' rad/s');
      label(ctx, 96, 60, '不转身也能横着走', T.dim, 'left', 11);
    }
  };

  /* ---------- 大轮 ---------- */
  SPEC.bigwheel = {
    label: '大轮', tone: T.amber,
    world: function (ctx, cam, r, o, t) {
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      [[-1], [1]].forEach(function (it) {
        var p = P(cam, r, 0, 0.06);
        var off = Math.max(1.4, cam.px(0.042));
        var px = cx, py = cy + off * it[0];
        ctx.beginPath(); ctx.arc(px, py, Math.max(2, cam.px(0.075)), 0, Math.PI * 2);
        ctx.strokeStyle = rgba(T.amber, 0.45); ctx.lineWidth = Math.max(1.4, cam.px(0.02)); ctx.stroke();
        var spin = (t * 5) % (Math.PI * 2);
        ctx.beginPath();
        ctx.moveTo(px + Math.cos(spin) * cam.px(0.06), py + Math.sin(spin) * cam.px(0.06));
        ctx.lineTo(px - Math.cos(spin) * cam.px(0.06), py - Math.sin(spin) * cam.px(0.06));
        ctx.strokeStyle = rgba(T.amber, 0.7); ctx.lineWidth = 1; ctx.stroke();
      });
    },
    read: function (o, r) { return r ? '上限 ' + U.fmt(r.params.maxSpeed, 2) + ' m/s · 打滑 ' + U.fmt(r.params.slip, 3) : '--'; },
    instr: function (ctx, w, h, t, o, r) {
      var mx = r && r.params ? r.params.maxSpeed : 0.62;
      var slip = r && r.params ? r.params.slip : 0.02;
      kv(ctx, 10, 18, '最高速', U.fmt(mx, 2) + ' m/s', T.amber);
      bar(ctx, 10, 26, w - 20, 9, mx / 0.8, T.amber);
      kv(ctx, 10, 46, '打滑', U.fmt(slip, 3));
      bar(ctx, 10, 54, w - 20, 9, slip / 0.05, T.red);
      label(ctx, 10, 74, '轮子大 → 跑得快，但打滑更多', T.dim, 'left', 11);
    }
  };

  /* ---------- 履带 ---------- */
  SPEC.tracked = {
    label: '履带', tone: T.amber,
    world: function (ctx, cam, r, o, t) {
      var b = cam.px(0.17);
      var fwd = { x: Math.cos(r.yaw), y: Math.sin(r.yaw) };
      var side = { x: -fwd.y, y: fwd.x };
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      [-1, 1].forEach(function (s) {
        var x0 = cx + side.x * b * s - fwd.x * cam.px(0.16);
        var y0 = cy + side.y * b * s - fwd.y * cam.px(0.16);
        var x1 = cx + side.x * b * s + fwd.x * cam.px(0.16);
        var y1 = cy + side.y * b * s + fwd.y * cam.px(0.16);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
        ctx.strokeStyle = rgba(T.amber, 0.55);
        ctx.lineWidth = Math.max(2, cam.px(0.05)); ctx.lineCap = 'butt'; ctx.stroke();
        // 齿纹滚动
        var n = 5;
        for (var k = 0; k < n; k++) {
          var ph = ((t * 3 + k / n) % 1);
          var px = x0 + (x1 - x0) * ph, py = y0 + (y1 - y0) * ph;
          ctx.beginPath(); ctx.moveTo(px - side.x * cam.px(0.02), py - side.y * cam.px(0.02));
          ctx.lineTo(px + side.x * cam.px(0.02), py + side.y * cam.px(0.02));
          ctx.strokeStyle = rgba('#151a17', 0.85); ctx.lineWidth = 1; ctx.stroke();
        }
      });
      ctx.lineCap = 'butt';
    },
    read: function (o, r) { return r ? '上限 ' + U.fmt(r.params.maxSpeed, 2) + ' m/s · 打滑 ' + U.fmt(r.params.slip, 3) : '--'; },
    instr: function (ctx, w, h, t, o, r) {
      var mx = r && r.params ? r.params.maxSpeed : 0.45;
      var slip = r && r.params ? r.params.slip : 0.008;
      kv(ctx, 10, 18, '最高速', U.fmt(mx, 2) + ' m/s', T.amber);
      kv(ctx, 10, 36, '打滑', U.fmt(slip, 3), T.green);
      bar(ctx, 10, 46, w - 20, 8, mx / 0.8, T.amber);
      kv(ctx, 10, 66, '抓地', '好', T.green);
      // 履带滚动示意
      var x0 = w - 78, y = h / 2;
      ctx.strokeStyle = rgba(T.amber, 0.5); ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(x0, y - 12); ctx.lineTo(x0, y + 12); ctx.stroke();
      for (var k = 0; k < 4; k++) {
        var ph = ((t * 2 + k / 4) % 1);
        ctx.fillStyle = rgba(T.amber, 0.7 * (1 - Math.abs(ph - 0.5)));
        ctx.fillRect(x0 + 8, y - 12 + ph * 24, 16, 2);
      }
    }
  };

  /* ---------- 四驱越野（v2.3）----------
   * 教学点：越野能力强 = 在坏地面掉速少，但沉、耗电高。 */
  SPEC.fourWheel = {
    label: '四驱', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      var b = cam.px(0.19);
      var fwd = { x: Math.cos(r.yaw), y: Math.sin(r.yaw) };
      var side = { x: -fwd.y, y: fwd.x };
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      var mx = r && r.params ? r.params.maxSpeed : 0.66;
      var sp = Math.min(1, Math.abs(r.v) / Math.max(0.05, mx));
      [-1, 1].forEach(function (sx) {
        [-1, 1].forEach(function (sz) {
          var px = cx + side.x * b * sz + fwd.x * cam.px(0.13) * sx;
          var py = cy + side.y * b * sz + fwd.y * cam.px(0.13) * sx;
          for (var k = 0; k < 3; k++) {
            var ph = ((t * 2.2 + k / 3 + sz * 0.25) % 1);
            ctx.beginPath();
            ctx.arc(px, py, cam.px(0.018) + ph * cam.px(0.05), 0, Math.PI * 2);
            ctx.strokeStyle = rgba(T.green, 0.30 * (1 - ph) * (0.25 + 0.75 * sp));
            ctx.lineWidth = 1; ctx.stroke();
          }
          ctx.fillStyle = rgba(T.green, 0.30 + 0.42 * sp);
          dot(ctx, { x: px, y: py }, Math.max(1.4, cam.px(0.024)));
        });
      });
    },
    read: function (o, r) {
      if (!r) return '--';
      return '四驱 · 上限 ' + U.fmt(r.params.maxSpeed, 2) + ' m/s';
    },
    instr: function (ctx, w, h, t, o, r) {
      var mx = r && r.params ? r.params.maxSpeed : 0.66;
      var rg = r && r.params ? r.params.rough : 0.8;
      var dr = r && r.params ? r.params.drain : 1.15;
      kv(ctx, 10, 18, '最高速', U.fmt(mx, 2) + ' m/s', T.green);
      bar(ctx, 10, 26, w - 20, 8, mx / 0.95, T.green);
      kv(ctx, 10, 46, '越野能力', Math.round(rg * 100) + '%', T.green);
      bar(ctx, 10, 54, w - 20, 8, rg, T.green);
      label(ctx, 10, 72, '烂地上几乎不掉速 · 耗电 ×' + U.fmt(dr, 2), T.dim, 'left', 11);
    }
  };

  /* ---------- 阿克曼转向（v2.3）----------
   * 教学点：汽车式转向 —— 停着打方向盘车不会动，必须"边走边拐"。 */
  SPEC.ackermann = {
    label: '阿克曼', tone: T.amber,
    world: function (ctx, cam, r, o, t) {
      var st = U.clamp(r.w * 0.20, -0.55, 0.55);
      var base = cam.px(0.30);
      var fwd = { x: Math.cos(r.yaw), y: Math.sin(r.yaw) };
      var side = { x: -fwd.y, y: fwd.x };
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      /* 前轮方向线 + 一段虚线弧，表示"这把方向盘打下去会走多大的圆" */
      var ax = cx + fwd.x * cam.px(0.16), ay = cy + fwd.y * cam.px(0.16);
      var dx = Math.cos(r.yaw + st), dy = Math.sin(r.yaw + st);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + dx * cam.px(0.34), ay + dy * cam.px(0.34));
      ctx.strokeStyle = rgba(T.amber, 0.72);
      ctx.lineWidth = Math.max(1.2, cam.px(0.018));
      ctx.stroke();
      if (Math.abs(st) > 0.04) {
        var rad = base / Math.tan(Math.abs(st));
        var scx = cx + side.x * rad * (st > 0 ? 1 : -1);
        var scy = cy + side.y * rad * (st > 0 ? 1 : -1);
        ctx.beginPath();
        ctx.arc(scx, scy, rad, 0, Math.PI * 2);
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = rgba(T.amber, 0.16);
        ctx.lineWidth = 1; ctx.stroke();
        ctx.setLineDash([]);
      }
      /* 后轮实心点 */
      ctx.fillStyle = rgba(T.amber, 0.45);
      [-1, 1].forEach(function (sz) {
        dot(ctx, { x: cx - fwd.x * cam.px(0.15) + side.x * cam.px(0.16) * sz,
                   y: cy - fwd.y * cam.px(0.15) + side.y * cam.px(0.16) * sz },
            Math.max(1.4, cam.px(0.022)));
      });
    },
    read: function (o, r) {
      if (!r) return '--';
      var st = U.clamp(r.w * 0.20, -0.55, 0.55);
      var deg = st * 180 / Math.PI;
      return '前轮 ' + (deg >= 0 ? '+' : '') + U.fmt(deg, 0) + '° · 不能原地转';
    },
    instr: function (ctx, w, h, t, o, r) {
      var st = r ? U.clamp(r.w * 0.20, -0.55, 0.55) : 0;
      var deg = st * 180 / Math.PI;
      kv(ctx, 10, 18, '前轮转角', (deg >= 0 ? '+' : '') + U.fmt(deg, 0) + '°', Math.abs(deg) > 2 ? T.amber : T.dim);
      /* 方向盘刻度：中间一条竖线，指针跟着偏 */
      var gx = w - 46, gy = h / 2 + 2, gr = Math.min(24, h / 2 - 14);
      ctx.strokeStyle = rgba(T.amber, 0.35); ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(gx, gy, gr, -Math.PI * 0.75, Math.PI * 0.75); ctx.stroke();
      var ang = -Math.PI / 2 + st * 1.6;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + Math.cos(ang) * gr * 0.92, gy + Math.sin(ang) * gr * 0.92);
      ctx.strokeStyle = rgba(T.amber, 0.95); ctx.lineWidth = 2; ctx.stroke();
      kv(ctx, 10, 42, '前进速度', r ? U.fmt(r.v, 2) + ' m/s' : '--', T.green);
      label(ctx, 10, 64, '停着打方向车不动', T.dim, 'left', 11);
      label(ctx, 10, 78, '要先走起来才能拐弯', T.dim, 'left', 11);
    }
  };

  /* ---------- 竞速窄胎（v2.3）----------
   * 教学点：最快、最省电，但接触面小 —— 湿滑地面上打滑最凶。 */
  SPEC.slick = {
    label: '竞速', tone: T.green,
    world: function (ctx, cam, r, o, t) {
      var sp = Math.min(1, Math.abs(r.v) / Math.max(0.05, (r.params ? r.params.maxSpeed : 0.95)));
      if (sp < 0.05) return;
      var fwd = { x: Math.cos(r.yaw), y: Math.sin(r.yaw) };
      var side = { x: -fwd.y, y: fwd.x };
      var cx = cam.sx(r.x), cy = cam.sz(r.z);
      /* 速度线：越快越长 */
      ctx.strokeStyle = rgba(T.green, 0.10 + 0.28 * sp);
      ctx.lineWidth = Math.max(1, cam.px(0.012));
      for (var i = 0; i < 5; i++) {
        var off = ((i - 2) / 2) * cam.px(0.13);
        var len = cam.px(0.20) * sp * (0.6 + 0.6 * ((i * 7) % 5) / 5);
        var ph = ((t * 5 + i * 0.37) % 1);
        var back = cam.px(0.14) + ph * len;
        ctx.beginPath();
        ctx.moveTo(cx - fwd.x * back + side.x * off, cy - fwd.y * back + side.y * off);
        ctx.lineTo(cx - fwd.x * (back + cam.px(0.09)) + side.x * off, cy - fwd.y * (back + cam.px(0.09)) + side.y * off);
        ctx.stroke();
      }
    },
    read: function (o, r) {
      if (!r) return '--';
      return '窄胎 · 上限 ' + U.fmt(r.params.maxSpeed, 2) + ' m/s';
    },
    instr: function (ctx, w, h, t, o, r) {
      var mx = r && r.params ? r.params.maxSpeed : 0.95;
      var sl = r && r.params ? r.params.slip : 0.05;
      kv(ctx, 10, 18, '最高速', U.fmt(mx, 2) + ' m/s', T.green);
      bar(ctx, 10, 26, w - 20, 8, mx / 0.95, T.green);
      kv(ctx, 10, 46, '打滑', U.fmt(sl, 3), T.amber);
      bar(ctx, 10, 54, w - 20, 8, Math.min(1, sl / 0.12), T.amber);
      label(ctx, 10, 72, '最快最省电 · 湿地最容易漂', T.dim, 'left', 11);
    }
  };

  /* ---------------------------------------------------------------------
   * 4. 对外接口
   * ------------------------------------------------------------------ */
  var ModFX = RL.ModFX = {
    TONE: T,
    SPEC: SPEC,

    /** 配件 id → 定义（未知 id 退回 none，保证永远不会崩） */
    of: function (id) {
      return SPEC[id] || SPEC.none;
    },

    /** 某个槽位当前装的是哪件配件 */
    idOfSlot: function (robot, slot) {
      if (!robot || !robot.modules) return 'none';
      return robot.modules[slot] || 'none';
    },

    /** 地图上画某槽位配件的动态效果 */
    drawWorld: function (ctx, cam, slot, t, st) {
      var id = ModFX.idOfSlot(st.robot, slot);
      var def = ModFX.of(id);
      if (!def.world) return;
      ctx.save();
      try { def.world(ctx, cam, st.robot, st.obs || {}, t, st); } catch (e) { /* 单件出错不能拖垮整帧 */ }
      ctx.restore();
    },

    /** 面板里画某槽位配件的仪表 */
    drawInstr: function (ctx, w, h, slot, t, st) {
      var id = ModFX.idOfSlot(st.robot, slot);
      var def = ModFX.of(id);
      clipBox(ctx, w, h);
      /* 抬头：槽位 + 配件名。
       * 各配件的 instr() 是按"整块屏"排版的（y 从 16 起），抬头会压住第一行，
       * 所以统一把仪表内容整体下移 HEAD 像素，并把可用高度减掉同样多。 */
      var HEAD = 20;
      label(ctx, 8, HEAD - 9, (slot === 'front' ? '前部' : slot === 'top' ? '顶部' : '驱动') + ' · ' + def.label,
        rgba(def.tone || T.ink, 0.92), 'left', 12);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, HEAD, w, h - HEAD); ctx.clip();
      ctx.translate(0, HEAD);
      try { if (def.instr) def.instr(ctx, w, h - HEAD, t, st.obs || {}, st.robot, st); } catch (e) { /* 同上 */ }
      ctx.restore();
    },

    /** 某槽位的一行读数 */
    readOf: function (slot, st) {
      var id = ModFX.idOfSlot(st.robot, slot);
      var def = ModFX.of(id);
      try { return def.read ? def.read(st.obs || {}, st.robot) : ''; } catch (e) { return ''; }
    },

    /** 全部配件的 id 列表（验收脚本用它确认"每件都有动态效果"） */
    ids: function () {
      var out = [], k;
      for (k in SPEC) if (Object.prototype.hasOwnProperty.call(SPEC, k)) out.push(k);
      return out;
    },

    /** 自检：每件配件都必须同时有 world 与 instr */
    audit: function () {
      var bad = [];
      var all = (RL.MODULES ? Object.keys(RL.MODULES) : []);
      for (var i = 0; i < all.length; i++) {
        var id = all[i], d = SPEC[id];
        if (!d) { bad.push(id + ':缺定义'); continue; }
        if (typeof d.world !== 'function') bad.push(id + ':缺world');
        if (typeof d.instr !== 'function') bad.push(id + ':缺instr');
        if (typeof d.read !== 'function') bad.push(id + ':缺read');
      }
      return bad;
    }
  };

  RL.log && RL.log('[modfx] ' + ModFX.ids().length + ' 件配件的动态效果已注册');

})(typeof window !== 'undefined' ? window : this);
