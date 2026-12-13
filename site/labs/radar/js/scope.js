/* ============================================================================
 * 雷达哨兵 · 防空探测实验室 2D —— PPI 显示器渲染
 * scope.js：把 sim 的世界画成一枚示波管。
 *
 * 画布分层（由远到近）：
 *   管面底色 → 距离圈与方位刻度 → 波束与余辉 → 回波（目标/噪声/IFF）
 *   → 航迹符号与数据块 → 游标读数 → 角标。
 *
 * 语言：只有磷光绿（检测到的）、琥珀（操作员标的）、青（友）、红（敌/虚警）。
 * 光都走叠加混合，所以亮处会自然“过曝”，暗处仍是黑的。
 * ========================================================================== */
(function (root) {
  'use strict';

  function pad3n(n) { return ('00' + n).slice(-3); }

  var D2R = Math.PI / 180;

  /* 画布里的字号也要跟着 --fs 走：整机缩放之外，用户调大字号时管面标注不能还是小字 */
  var SCALE = 1;
  function readUiScale() {
    try { return parseFloat(getComputedStyle(root).getPropertyValue('--fs')) || 1; } catch (e) { return 1; }
  }
  var MONO = 'ui-monospace, "SF Mono", Consolas, monospace';
  var SANS = '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif';

  var C = {
    ring:      'rgba(176, 238, 136, 0.26)',
    ringHot:   'rgba(202, 255, 165, 0.55)',
    tick:      'rgba(176, 230, 136, 0.44)',
    tickHot:   'rgba(226, 255, 192, 0.82)',
    label:     'rgba(184, 232, 146, 0.74)',
    labelHot:  'rgba(240, 255, 212, 0.95)',
    blip:      '#d8ffb2',
    noise:     'rgba(186, 240, 150, 0.70)',
    iff:       '#8fd8e8',
    track:     '#ffc46a',
    trackDim:  'rgba(255, 196, 106, 0.45)',
    foe:       '#ff6f52',
    friend:    '#84d5e4',
    unknown:   '#f0d79a',
    beam:      'rgba(200, 255, 158, 0.92)',
    stamp:     'rgba(166, 208, 132, 0.32)',
    replay:    '#ff7d5e'
  };

  /* ---------------------------------------------------------------- 工具 */

  function glowSprite(color) {
    var c = document.createElement('canvas');
    c.width = c.height = 64;
    var g = c.getContext('2d');
    var rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    rg.addColorStop(0, color);
    rg.addColorStop(0.22, color);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, 64, 64);
    return c;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function Scope(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(root.devicePixelRatio || 1, 2);
    this.sp = {
      green: glowSprite('rgba(140,255,190,0.85)'),
      amber: glowSprite('rgba(255,200,130,0.8)'),
      cyan:  glowSprite('rgba(140,210,240,0.8)'),
      red:   glowSprite('rgba(255,130,105,0.8)')
    };
    this.resize();
    this.bindResize();
  }

  Scope.prototype.bindResize = function () {
    var self = this, raf = 0;
    var onResize = function () {
      if (raf) return;
      raf = setTimeout(function () { raf = 0; self.resize(); }, 80);
    };
    if (root.ResizeObserver) {
      new ResizeObserver(function () { onResize(); }).observe(this.canvas.parentNode || this.canvas);
    }
    /* 窗口拉伸只改 --k 不改布局：位图不用重建，但设备像素比（换显示器/改缩放）要重取 */
    root.addEventListener('resize', onResize);
  };

  Scope.prototype.resize = function () {
    /* 量**布局尺寸**，不能量 getBoundingClientRect：
       整机会被 .cabinet 的 transform:scale(--k) 缩放，rect 拿到的是缩放后的尺寸。
       若拿它建画布坐标，鼠标换算走的是另一套空间，两边一不一致就整体错位
       （越往右下偏得越多）。布局尺寸与 --k 无关，位图按 dpr 建一次，
       显示时的缩放任交给合成器。 */
    var w = Math.max(1, Math.round(this.canvas.offsetWidth || this.canvas.clientWidth || 0));
    var h = Math.max(1, Math.round(this.canvas.offsetHeight || this.canvas.clientHeight || 0));
    if (!w || !h) {
      var r = this.canvas.getBoundingClientRect();
      w = Math.max(1, Math.round(r.width));
      h = Math.max(1, Math.round(r.height));
    }
    if (!w || !h) return;
    this.dpr = Math.min(root.devicePixelRatio || 1, 2);
    this.w = w; this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.cx = w / 2;
    this.cy = h / 2;
    var pad = Math.min(26, Math.max(16, Math.min(w, h) * 0.055));
    this.R = Math.min(w, h) / 2 - pad;
    this.pad = pad;
  };

  Scope.prototype.setRange = function (km) { this.rangeKm = km; };

  /* 极坐标 → 画布像素 */
  Scope.prototype.project = function (az, rKm) {
    var rr = this.R * (rKm / this.rangeKm);
    var a = az * D2R;
    return { x: this.cx + Math.sin(a) * rr, y: this.cy - Math.cos(a) * rr, rr: rr };
  };

  /* ---------------------------------------------------------------- 主绘制 */

  Scope.prototype.draw = function (sim, opts) {
    SCALE = readUiScale();
    opts = opts || {};
    var frozen = opts.frozen || null;      /* 回放快照（null = 实时） */
    var view = frozen || sim;
    var sweepIdx = frozen ? frozen.k : sim.sweepIdx;
    var beamAz = frozen ? frozen.beamAz : sim.beamAz;
    var thrView = (frozen && frozen.thr != null) ? frozen.thr : sim.threshold;
    var hover = opts.hover || null;
    var hit = opts.hit || null;
    var ctx = this.ctx;

    if (!this.rangeKm) this.rangeKm = sim.rangeKm || 40;

    ctx.clearRect(0, 0, this.w, this.h);
    this.drawTube();
    this.drawGrid();
    this.drawZones(sim);
    this.drawEngageRings(sim);

    if (sim.running || frozen) {
      this.drawSweep(beamAz, frozen ? 0.55 : 1);
    } else {
      this.drawSweep(beamAz, 0.18);
    }

    this.drawBlips(view, sweepIdx, thrView);
    this.drawTracks(view, frozen);
    this.drawEngage(sim, opts, view, frozen);
    this.drawSam(sim, view, frozen, opts);
    /* 注：管面是圆的，四角的读数会被 CSS 圆裁掉；实时/圈数/门限/量程
       交给管外的 mask-tag、计数窗和底部胶片标签，不在圆内重复。 */
    this.drawCursor(hover, hit, sweepIdx, sim);
  };

  /* 管面：中心微亮、边缘压暗（旧式绿色磷光玻璃） */
  Scope.prototype.drawTube = function () {
    var ctx = this.ctx, cx = this.cx, cy = this.cy, R = this.R;
    var g = ctx.createRadialGradient(cx, cy, R * 0.06, cx, cy, R * 1.02);
    g.addColorStop(0, '#0a130a');
    g.addColorStop(0.55, '#060d06');
    g.addColorStop(1, '#030703');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, this.w, this.h);
  };

  /* 距离圈 + 方位刻度 + 标号 */
  Scope.prototype.drawGrid = function () {
    var ctx = this.ctx, cx = this.cx, cy = this.cy, R = this.R;

    /* 圈 */
    ctx.save();
    for (var k = 1; k <= 4; k++) {
      var rr = R * k / 4;
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.strokeStyle = (k === 4) ? C.ringHot : C.ring;
      ctx.lineWidth = (k === 4) ? 1.1 : 1;
      ctx.stroke();
    }

    /* 十字准线（很淡） */
    ctx.strokeStyle = 'rgba(150,235,170,0.075)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
    ctx.stroke();
    ctx.restore();

    /* 方位刻度 */
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (var a = 0; a < 360; a += 2) {
      var major = a % 30 === 0;
      var mid = a % 10 === 0;
      var len = major ? 9 : (mid ? 5 : 3);
      var p1 = this.project(a, this.rangeKm);
      var rr = p1.rr;
      var sx = cx + Math.sin(a * D2R), sy = cy - Math.cos(a * D2R);
      if (rr < 8) continue;
      ctx.beginPath();
      ctx.moveTo(cx + sx * rr, cy + sy * rr);
      ctx.lineTo(cx + sx * (rr - len), cy + sy * (rr - len));
      ctx.strokeStyle = major ? C.tickHot : C.tick;
      ctx.lineWidth = major ? 1.1 : 0.8;
      ctx.stroke();
    }

    /* 方位数字，每 30° */
    ctx.font = (8.5 * SCALE).toFixed(1) + 'px ' + MONO;
    for (var d = 0; d < 360; d += 30) {
      var lab = pad2(d);
      var lp = this.project(d, this.rangeKm);
      var lx = cx + (lp.rr + 13) * Math.sin(d * D2R);
      var ly = cy - (lp.rr + 13) * Math.cos(d * D2R);
      var north = d === 0;
      ctx.fillStyle = north ? C.labelHot : C.label;
      ctx.fillText(north ? 'N' : lab, lx, ly);
      if (north) {
        ctx.beginPath();
        ctx.moveTo(cx, cy - R - 21);
        ctx.lineTo(cx - 3.4, cy - R - 26);
        ctx.lineTo(cx + 3.4, cy - R - 26);
        ctx.closePath();
        ctx.fillStyle = 'rgba(205,250,225,0.55)';
        ctx.fill();
      }
    }

    /* 距离标号，沿 132° 方位 */
    ctx.font = (8 * SCALE).toFixed(1) + 'px ' + MONO;
    ctx.textAlign = 'left';
    for (var rk = 1; rk <= 4; rk++) {
      var rr2 = R * rk / 4;
      var ang = 132 * D2R;
      var x2 = cx + Math.sin(ang) * rr2;
      var y2 = cy - Math.cos(ang) * rr2;
      ctx.fillStyle = 'rgba(164, 220, 190, 0.52)';
      ctx.fillText(String(Math.round(this.rangeKm * rk / 4)), x2 + 4, y2 + 8);
    }
    ctx.restore();

    /* 站点 */
    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(180,255,215,0.7)';
    ctx.fill();
  };

  /* 波束与余辉 */
  /* 杂波带 / 盲区：底图上的固定障碍，回波压在上面 */
  Scope.prototype.drawZones = function (sim) {
    var lv = (sim && sim.level) || {};
    var zones = lv.clutterZones || [];
    var masks = lv.masks || [];
    var blindKm = lv.blindKm || 0;
    if (!zones.length && !masks.length && !blindKm) return;
    var ctx = this.ctx, self = this;
    var MONO_F = MONO, SANS_F = SANS;

    function sector(a0, a1, r0, r1) {
      var step = 1.5, a, p, first = true;
      ctx.beginPath();
      for (a = a0; a <= a1 + 0.01; a += step) {
        p = self.project(a, r1);
        if (first) { ctx.moveTo(p.x, p.y); first = false; } else ctx.lineTo(p.x, p.y);
      }
      for (a = a1; a >= a0 - 0.01; a -= step) {
        p = self.project(a, Math.max(0.4, r0));
        ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
    }

    function hatch(alpha) {
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = 'rgba(150,225,160,' + alpha + ')';
      ctx.lineWidth = 1;
      for (var y = -self.h; y < self.h * 2; y += 9 * SCALE) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(self.w, y + self.w * 0.55);
        ctx.stroke();
      }
      ctx.restore();
    }

    /* 屏上小字：先垫一块暗底，压在斜线 hatch 上也读得清 */
    function tag(text, x, y, alpha, size) {
      ctx.font = (size * SCALE).toFixed(1) + 'px ' + SANS_F;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var tw = ctx.measureText(text).width;
      var padX = 5 * SCALE, padY = 3 * SCALE;
      ctx.fillStyle = 'rgba(5,11,6,.78)';
      ctx.fillRect(x - tw / 2 - padX, y - size * SCALE / 2 - padY, tw + padX * 2, size * SCALE + padY * 2);
      ctx.fillStyle = 'rgba(186,244,196,' + alpha + ')';
      ctx.fillText(text, x, y);
    }

    zones.forEach(function (z) {
      sector(z.az0, z.az1, z.r0, z.r1);
      ctx.fillStyle = 'rgba(126,200,134,.07)';
      ctx.fill();
      hatch('.10');
      sector(z.az0, z.az1, z.r0, z.r1);
      ctx.strokeStyle = 'rgba(150,225,160,.26)';
      ctx.setLineDash([3 * SCALE, 4 * SCALE]);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      var p = self.project((z.az0 + z.az1) / 2, z.r1);
      tag('杂波带', p.x, p.y, .82, 8.5);
    });

    masks.forEach(function (m) {
      sector(m.az0, m.az1, blindKm || 0.6, self.rangeKm);
      ctx.fillStyle = 'rgba(0,0,0,.34)';
      ctx.fill();
      hatch('.13');
      sector(m.az0, m.az1, blindKm || 0.6, self.rangeKm);
      ctx.strokeStyle = 'rgba(150,230,165,.3)';
      ctx.lineWidth = 1;
      ctx.stroke();
      var p = self.project((m.az0 + m.az1) / 2, self.rangeKm * 0.58);
      tag('盲区', p.x, p.y, .8, 9);
    });

    if (blindKm > 0) {
      ctx.beginPath();
      ctx.arc(self.cx, self.cy, Math.max(5, self.R * blindKm / self.rangeKm), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(150,230,165,.34)';
      ctx.setLineDash([2 * SCALE, 4 * SCALE]);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  };

  Scope.prototype.drawSweep = function (beamAz, intensity) {
    var ctx = this.ctx, cx = this.cx, cy = this.cy, R = this.R;
    var N = 32, step = 1.5;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (var i = N; i >= 1; i--) {
      var a1 = beamAz - step * (i - 1);
      var a2 = a1 - step;
      var t = 1 - (i - 1) / N;
      var alpha = (0.135 * t * t + 0.006) * intensity;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, (a2 - 90) * D2R, (a1 - 90) * D2R);
      ctx.closePath();
      ctx.fillStyle = 'rgba(120,240,175,' + alpha.toFixed(4) + ')';
      ctx.fill();
    }

    /* 波束前沿：三层叠出光晕 */
    if (intensity > 0.4) {
      var tx = cx + Math.sin(beamAz * D2R) * R;
      var ty = cy - Math.cos(beamAz * D2R) * R;
      var layers = [[2.4, 'rgba(120,240,175,0.05)'], [1.1, 'rgba(150,255,205,0.13)'], [0.55, 'rgba(210,255,230,0.55)']];
      for (var l = 0; l < layers.length; l++) {
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = layers[l][1];
        ctx.lineWidth = layers[l][0];
        ctx.stroke();
      }
      /* 前沿上的一点亮，收在 9px 内，避免糊成白斑 */
      ctx.globalAlpha = 0.32 * intensity;
      ctx.drawImage(this.sp.green, tx - 4.5, ty - 4.5, 9, 9);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  };

  /* 回波：目标方块 / 噪声点 / IFF 环。
     thr = 当前（或回放快照里的）检测门限 —— 低于门限的回波屏上根本不该出现：
     目标一旦沉到门限以下立刻消失；噪声点按“高出多少”决定亮暗与大小，
     所以拧旋钮时屏面是当场变密/变稀，而不是过几圈才换一批。 */
  Scope.prototype.drawBlips = function (view, sweepIdx, thr) {
    var ctx = this.ctx, self = this;
    var blips = view.blips || [];
    var noThr = (thr == null);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    blips.forEach(function (b) {
      var age = sweepIdx - b.born;
      if (age < 0) return;
      var margin = (b.snr != null && !noThr) ? b.snr - thr : 0.8;
      if (margin < 0) return;                    /* 门限以下：屏上没有这个点 */

      /* 实时回波带 az/r，快照里只有 x/y —— 统一按坐标算 */
      var rr = (b.r != null) ? b.r : Math.sqrt(b.x * b.x + b.y * b.y);
      var aa = (b.az != null) ? b.az : azOfXY(b.x, b.y);
      var p = self.project(aa, rr);

      if (b.kind === 'noise') {
        if (age > 2) return;
        /* 贴着门限的雪花也看得见（只是暗）；余量越大越亮越粗 */
        var la = Math.min(1, 0.55 + margin * 0.12);
        var sz = 2.4 + Math.min(1, margin / 4) * 1.6;
        ctx.globalAlpha = (age === 0 ? 1 : (age === 1 ? 0.7 : 0.38)) * la;
        ctx.fillStyle = C.noise;
        ctx.fillRect(p.x - sz / 2, p.y - sz / 2, sz, sz);
        return;
      }

      /* 目标回波：贴着门限的目标忽明忽暗，余量大的稳稳发亮 */
      var decay = [1, 0.52, 0.26, 0.1][Math.min(age, 3)];
      var ta = Math.min(1, 0.4 + margin * 0.15);
      ctx.globalAlpha = decay * ta;
      var gr = 8.5 + 2.5 * decay;
      ctx.drawImage(self.sp.green, p.x - gr, p.y - gr, gr * 2, gr * 2);
      ctx.fillStyle = C.blip;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
      ctx.fill();

      /* IFF 应答 */
      if (b.iff) {
        ctx.globalAlpha = decay * ta * 0.85;
        ctx.strokeStyle = C.iff;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5.4, 0, Math.PI * 2);
        ctx.stroke();
      }
    });

    ctx.restore();
  };

  /* 航迹：符号 + 速度矢量 + 数据块 */
  Scope.prototype.drawTracks = function (view, frozen) {
    var ctx = this.ctx, self = this;
    var tracks = view.tracks || [];
    var dim = frozen ? 0.82 : 1;

    tracks.forEach(function (tr) {
      var rng = Math.sqrt(tr.x * tr.x + tr.y * tr.y);
      var brg = azOfXY(tr.x, tr.y);
      var p = self.project(brg, rng);
      var color = tr.cls === 'foe' ? C.foe : (tr.cls === 'friend' ? C.friend : C.unknown);
      var lost = tr.state === 'lost';
      var bad = tr.state === 'false';
      var killed = tr.state === 'killed';

      /* 打掉的航迹整条撤下：屏上不留红叉、也不写"击落"——战果由指挥仪的射效灯板报 */
      if (killed) return;

      ctx.save();
      ctx.globalAlpha = (bad ? 0.45 : (lost ? 0.6 : 0.95)) * dim;

      /* 速度矢量：沿 vx/vy 方向拉 7 KM */
      var vlen = Math.sqrt((tr.vx || 0) * (tr.vx || 0) + (tr.vy || 0) * (tr.vy || 0));
      if (!bad && !killed && vlen > 0.0001) {
        var vp = self.project(azOfXY(tr.x + tr.vx / vlen * 7, tr.y + tr.vy / vlen * 7),
          Math.sqrt((tr.x + tr.vx / vlen * 7) * (tr.x + tr.vx / vlen * 7) +
                    (tr.y + tr.vy / vlen * 7) * (tr.y + tr.vy / vlen * 7)));
        ctx.strokeStyle = color;
        ctx.globalAlpha *= 0.5;
        ctx.lineWidth = 0.9;
        ctx.setLineDash([2.5, 2.5]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(vp.x, vp.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = (bad ? 0.45 : (lost ? 0.6 : 0.95)) * dim;
      }

      /* 符号 */
      var s = 5.2, hh = s + 2.6;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.4;

      if (bad) {
        ctx.beginPath();
        ctx.moveTo(p.x - s + 1, p.y - s + 1); ctx.lineTo(p.x + s - 1, p.y + s - 1);
        ctx.moveTo(p.x + s - 1, p.y - s + 1); ctx.lineTo(p.x - s + 1, p.y + s - 1);
        ctx.stroke();
        ctx.font = (7.5 * SCALE).toFixed(1) + 'px ' + MONO;
        ctx.fillStyle = C.foe;
        ctx.globalAlpha *= 0.8;
        ctx.textAlign = 'left';
        ctx.fillText('虚警', p.x + s + 4, p.y - 2);
      } else if (tr.cls === 'friend') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, s - 1.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
        ctx.fill();
      } else {
        if (lost) ctx.setLineDash([2, 2]);
        /* 锁定框：细方框 + 四角加粗；敌机加实心核心 */
        var h = s + 2.6, arm = 3.6;
        ctx.lineWidth = 0.9;
        ctx.strokeRect(p.x - h, p.y - h, h * 2, h * 2);
        ctx.lineWidth = 1.7;
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (d) {
          var x0 = p.x + d[0] * h, y0 = p.y + d[1] * h;
          ctx.beginPath();
          ctx.moveTo(x0, y0 - d[1] * arm);
          ctx.lineTo(x0, y0);
          ctx.lineTo(x0 - d[0] * arm, y0);
          ctx.stroke();
        });
        if (tr.cls === 'foe') {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
        if (lost) {
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(p.x - h - 4, p.y - h - 4);
          ctx.lineTo(p.x - h - 1.5, p.y - h - 1.5);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }

      /* 数据块 */
      var lines = [
        tr.id + (lost ? ' · LOST' : ''),
        pad2(Math.round(brg) % 360) + '\u00b0 ' + rng.toFixed(1)
      ];
      var right = p.x < self.cx;
      self.drawTag(p.x + (right ? 18 : -18), p.y - 17, lines, !right, color, dim,
        p.x + (right ? hh + 1 : -hh - 1), p.y - hh - 1);

      ctx.restore();
    });
  };

  /* 数据块：深底细框 + 两行等宽字 */
  Scope.prototype.drawTag = function (x, y, lines, alignRight, color, alpha, sx, sy) {
    var ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = (alpha == null ? 1 : alpha) * 0.92;
    ctx.font = (8.5 * SCALE).toFixed(1) + 'px ' + MONO;
    var padX = 4, lh = 10.5, wMax = 0;
    lines.forEach(function (l) { wMax = Math.max(wMax, ctx.measureText(l).width); });
    var bw = wMax + padX * 2, bh = lines.length * lh + 3;
    var bx = alignRight ? x - bw : x;
    var by = y - bh / 2;

    /* 引线 */
    ctx.strokeStyle = 'rgba(150,200,180,0.28)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    if (sx != null) {
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + (alignRight ? -6 : 6), sy);
      ctx.lineTo(alignRight ? x : x, by + bh / 2);
    } else {
      ctx.moveTo(x, by + bh / 2);
      ctx.lineTo(x + (alignRight ? 6 : -6), by + bh / 2);
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(4,10,9,0.72)';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = 'rgba(150,200,180,0.16)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);

    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    lines.forEach(function (l, i) {
      ctx.globalAlpha = (alpha == null ? 1 : alpha) * (i === 0 ? 0.95 : 0.7);
      ctx.fillText(l, bx + padX, by + lh * (i + 0.5) + 1);
    });
    ctx.restore();
  };

  /* 游标：悬停回波时给一个起批托架；空白处给极坐标读数 */
  /* 光标：永远画在鼠标那一点上；命中回波时把回波圈起来，再用细虚线连过去 */
  /* ------------------------------------------------------------ 高炮交火层 */
  /* 有 weapon 的关卡才画炮火界/近界两圈；其余关卡画面一个字都不多。 */
  Scope.prototype.drawEngageRings = function (sim) {
    var w = (sim.level || {}).weapon;
    if (!w) return;
    var ctx = this.ctx, self = this;
    ctx.save();

    /* 近界：红细线 —— 目标压到这里，炮位就危险了 */
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.R * w.nearKm / this.rangeKm, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,110,85,0.48)';
    ctx.lineWidth = 1;
    ctx.stroke();

    /* 炮火界：琥珀虚线 —— 只有界内才交给指挥仪解算 */
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.R * w.rangeKm / this.rangeKm, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,196,106,0.5)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.setLineDash([]);

    function label(km, text, color) {
      var rr = self.R * km / self.rangeKm;
      var a = 138 * D2R;
      var x = self.cx + Math.sin(a) * rr, y = self.cy - Math.cos(a) * rr;
      ctx.font = (8.5 * SCALE).toFixed(1) + 'px ' + SANS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var tw = ctx.measureText(text).width;
      ctx.fillStyle = 'rgba(3,8,7,0.82)';
      ctx.fillRect(x - tw / 2 - 3, y - 6.5, tw + 6, 13);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    }
    label(w.rangeKm, '炮火界 ' + w.rangeKm + ' 公里', 'rgba(255,200,120,0.92)');
    label(w.nearKm, '近界 ' + w.nearKm, 'rgba(255,130,100,0.92)');
    ctx.restore();
  };

  /* 选中航迹的提前量箭头、瞄准点、飞行中的弹丸、爆炸。
     指挥仪不替你算提前量：箭头只画"目标在弹丸飞行时间里会走多远"。 */
  Scope.prototype.drawEngage = function (sim, opts, view, frozen) {
    var w = (sim.level || {}).weapon;
    if (!w) return;
    var ctx = this.ctx, self = this;
    var sel = opts.sel || null;
    var aim = opts.aim || null;
    var tracks = view.tracks || [];

    function px(x, y) { return self.project(azOfXY(x, y), Math.sqrt(x * x + y * y)); }
    function blastPx() { return Math.max(4, self.R * w.blastKm / self.rangeKm); }

    var tr = null;
    tracks.forEach(function (t) { if (t.id === sel) tr = t; });
    if (tr && tr.state === 'live') {
      var vx = tr.vx || 0, vy = tr.vy || 0;
      var spd = Math.sqrt(vx * vx + vy * vy);
      if (spd > 0.001) {
        var lp = sim.leadOf(tr);
        var p0 = px(lp.nowX, lp.nowY);
        var p1 = px(lp.x, lp.y);
        ctx.save();
        /* 行程线 */
        ctx.strokeStyle = 'rgba(255,196,106,0.85)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([5, 3]);
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.stroke();
        ctx.setLineDash([]);
        /* 箭头 */
        var ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p1.x - Math.cos(ang - 0.42) * 8, p1.y - Math.sin(ang - 0.42) * 8);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p1.x - Math.cos(ang + 0.42) * 8, p1.y - Math.sin(ang + 0.42) * 8);
        ctx.stroke();
        /* 提前点 + 爆炸半径 */
        ctx.strokeStyle = 'rgba(255,214,150,0.95)';
        ctx.beginPath();
        ctx.moveTo(p1.x - 5, p1.y); ctx.lineTo(p1.x + 5, p1.y);
        ctx.moveTo(p1.x, p1.y - 5); ctx.lineTo(p1.x, p1.y + 5);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p1.x, p1.y, blastPx(), 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,196,106,0.45)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([2, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = (8 * SCALE).toFixed(1) + 'px ' + SANS;
        ctx.fillStyle = 'rgba(255,214,150,0.88)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('提前点', p1.x + 8, p1.y - 9);
        ctx.restore();
      }
    }

    if (aim) {
      var ap = px(aim.x, aim.y);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,150,120,0.95)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(ap.x - 9, ap.y); ctx.lineTo(ap.x - 3, ap.y);
      ctx.moveTo(ap.x + 3, ap.y); ctx.lineTo(ap.x + 9, ap.y);
      ctx.moveTo(ap.x, ap.y - 9); ctx.lineTo(ap.x, ap.y - 3);
      ctx.moveTo(ap.x, ap.y + 3); ctx.lineTo(ap.x, ap.y + 9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ap.x, ap.y, blastPx(), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,150,120,0.5)';
      ctx.lineWidth = 0.9;
      ctx.setLineDash([2, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    /* 弹丸与炸点一律不上屏：屏是"看"的，打没打中由指挥仪的射效灯板说。 */
  };

  /* --------------------------------------------------------------------------
   * 导弹那一路：制导扇区、锁定框、交会点。
   *
   * 和炮战一样，弹体不上屏 —— 屏上只该有"天线照着哪儿"、"咬着谁"、
   * "还有几秒见分晓"这三件事。结果仍然交给射效灯板。
   * ------------------------------------------------------------------------ */
  Scope.prototype.drawSam = function (sim, view, frozen, opts) {
    var w = frozen ? (view.w || null) : sim.weapon;
    if (!w || w.kind !== 'sam') return;
    var ctx = this.ctx, self = this;
    var nowT = frozen ? view.t : sim.t;
    var st = frozen ? ((view.w && view.w.sam) || null) : {
      lockId: sim.lock ? sim.lock.id : null,
      az: sim.lock ? sim.lock.az : null,
      err: sim.lock ? sim.lock.err : null,
      lost: sim.samStats ? sim.samStats.lostT : 0,
      hold: sim.samStats ? sim.samStats.hold : 0
    };
    var bwDeg = w.beamWidth || 4;
    var bw = bwDeg * D2R;
    var locked = st && st.lockId != null && st.az != null;
    var held = locked && st.err != null && Math.abs(st.err) <= bwDeg;

    /* --- 制导扇区：天线指着的那一片天空 ---------------------------------- */
    if (locked) {
      var a0 = st.az * D2R - Math.PI / 2 - bw;
      var a1 = st.az * D2R - Math.PI / 2 + bw;
      var r0 = this.R * Math.min(1, (w.nearKm || 0) / this.rangeKm);
      var r1 = this.R;
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, r1, a0, a1);
      ctx.arc(this.cx, this.cy, r0, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = held ? 'rgba(255,196,106,0.14)' : 'rgba(255,120,96,0.12)';
      ctx.fill();
      ctx.strokeStyle = held ? 'rgba(255,200,120,0.70)' : 'rgba(255,120,96,0.60)';
      ctx.lineWidth = 1;
      ctx.stroke();

      /* 天线轴线：从中心一直拉到屏边 */
      var ax = this.cx + Math.sin(st.az * D2R) * r1;
      var ay = this.cy - Math.cos(st.az * D2R) * r1;
      ctx.beginPath();
      ctx.moveTo(this.cx, this.cy);
      ctx.lineTo(ax, ay);
      ctx.strokeStyle = held ? 'rgba(255,214,150,0.5)' : 'rgba(255,120,96,0.42)';
      ctx.setLineDash([3, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      /* 扇区外沿标注：照射方位 + 偏差 */
      var lab = '照射 ' + pad3n(Math.round(st.az) % 360) + '°  ' +
        (st.err == null ? '——' : (st.err > 0 ? '+' : '') + st.err.toFixed(1) + '°');
      ctx.font = (8.5 * SCALE).toFixed(1) + 'px ' + SANS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var lx = this.cx + Math.sin(st.az * D2R) * (r1 - 14);
      var ly = this.cy - Math.cos(st.az * D2R) * (r1 - 14);
      var tw2 = ctx.measureText(lab).width;
      ctx.fillStyle = 'rgba(3,8,7,0.85)';
      ctx.fillRect(lx - tw2 / 2 - 4, ly - 7, tw2 + 8, 14);
      ctx.fillStyle = held ? 'rgba(255,214,150,0.95)' : 'rgba(255,140,110,0.95)';
      ctx.fillText(lab, lx, ly);
      ctx.restore();
    }

    /* --- 锁定框：四角括住那条被咬住的航迹 -------------------------------- */
    var tr = null;
    (view.tracks || []).forEach(function (t) { if (st && t.id === st.lockId) tr = t; });
    if (tr && tr.x != null) {
      var p = this.project(azOfXY(tr.x, tr.y), Math.sqrt(tr.x * tr.x + tr.y * tr.y));
      var s = 9 * SCALE;
      ctx.save();
      ctx.strokeStyle = held ? 'rgba(255,222,160,0.95)' : 'rgba(255,130,100,0.9)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (c) {
        ctx.moveTo(p.x + c[0] * s, p.y + c[1] * (s - 4));
        ctx.lineTo(p.x + c[0] * s, p.y + c[1] * s);
        ctx.lineTo(p.x + c[0] * (s - 4), p.y + c[1] * s);
      });
      ctx.stroke();
      if (!held && st.lost > 0) {
        ctx.font = (8 * SCALE).toFixed(1) + 'px ' + SANS;
        ctx.fillStyle = 'rgba(255,130,100,0.95)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('丢照 ' + st.lost.toFixed(1) + 's', p.x + s + 3, p.y - s + 2);
      }
      ctx.restore();
    }

    /* --- 交会点：弹在飞，屏上只有"预计在哪儿、还剩几秒" ------------------ */
    (w.shots || []).forEach(function (s) {
      var left = s.t0 + s.tf - nowT;
      if (left <= 0 || s.aimX == null) return;
      var q = self.project(azOfXY(s.aimX, s.aimY), Math.sqrt(s.aimX * s.aimX + s.aimY * s.aimY));
      var r = Math.max(4, self.R * w.blastKm / self.rangeKm);
      var good = held;
      ctx.save();
      ctx.strokeStyle = good ? 'rgba(255,214,150,0.85)' : 'rgba(255,130,100,0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(q.x - 5, q.y); ctx.lineTo(q.x + 5, q.y);
      ctx.moveTo(q.x, q.y - 5); ctx.lineTo(q.x, q.y + 5);
      ctx.stroke();
      var txt = 'M' + (s.id || '').replace(/^M/, '') + ' · ' + Math.ceil(left) + 's';
      ctx.font = (8 * SCALE).toFixed(1) + 'px ' + MONO;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var tw = ctx.measureText(txt).width;
      /* 标签压在十字下方：航迹数据块在上偏右，这样两块不会打架 */
      var lx = q.x, ly = q.y + r + 9;
      ctx.fillStyle = 'rgba(3,8,7,0.82)';
      ctx.fillRect(lx - tw / 2 - 3, ly - 6, tw + 6, 12);
      ctx.fillStyle = good ? 'rgba(255,214,150,0.92)' : 'rgba(255,140,110,0.92)';
      ctx.fillText(txt, lx, ly);
      ctx.restore();
    });
  };

  Scope.prototype.drawCursor = function (hover, hit, sweepIdx, sim) {
    if (!hover) return;
    var ctx = this.ctx;
    var mx = hover.x, my = hover.y;
    if (mx < -2 || my < -2 || mx > this.w + 2 || my > this.h + 2) return;

    ctx.save();

    /* 十字 + 细环 */
    ctx.strokeStyle = hit ? 'rgba(196,255,214,0.92)' : 'rgba(150,220,190,0.50)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(mx - 7, my); ctx.lineTo(mx - 2, my);
    ctx.moveTo(mx + 2, my); ctx.lineTo(mx + 7, my);
    ctx.moveTo(mx, my - 7); ctx.lineTo(mx, my - 2);
    ctx.moveTo(mx, my + 2); ctx.lineTo(mx, my + 7);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(mx, my, 8.5, 0, Math.PI * 2);
    ctx.strokeStyle = hit ? 'rgba(196,255,214,0.45)' : 'rgba(150,220,190,0.20)';
    ctx.stroke();

    var dx = mx - this.cx, dy = my - this.cy;
    var rr = Math.sqrt(dx * dx + dy * dy);

    /* 光标的极坐标读数：压在回波上也照报，方便对着屏幕报点 */
    if (rr <= this.R + 1) {
      var brg = (Math.atan2(dx, -dy) / D2R + 360) % 360;
      var kmv = rr / this.R * this.rangeKm;
      var txt = pad3n(Math.round(brg) % 360) + '° · ' + kmv.toFixed(1) + ' 公里';
      ctx.font = (9 * SCALE).toFixed(1) + 'px ' + SANS;
      var w = ctx.measureText(txt).width;
      var bx2 = mx + 13, by2 = my + 12;
      if (this.w - bx2 < w + 16) bx2 = mx - w - 22;
      if (by2 + 16 > this.h - 4) by2 = my - 38;
      ctx.fillStyle = 'rgba(4,10,9,0.78)';
      ctx.fillRect(bx2, by2, w + 11, 16);
      ctx.strokeStyle = 'rgba(150,200,180,0.18)';
      ctx.strokeRect(bx2 + 0.5, by2 + 0.5, w + 10, 15);
      ctx.fillStyle = 'rgba(175,225,200,0.72)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, bx2 + 5, by2 + 8.5);
    }

    if (hit) {
      var p = this.project(hit.az, hit.r);
      ctx.strokeStyle = 'rgba(196,255,214,0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6.5, 0, Math.PI * 2);
      ctx.stroke();

      if (Math.abs(p.x - mx) > 1.2 || Math.abs(p.y - my) > 1.2) {
        ctx.strokeStyle = 'rgba(196,255,214,0.26)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(mx, my);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      var cmd = hit.iff ? '起批 · 友军' : '起批';
      ctx.font = (10 * SCALE).toFixed(1) + 'px ' + SANS;
      var tw = ctx.measureText(cmd).width;
      var bx = mx + 14, by = my - 22;
      if (bx + tw + 14 > this.w) bx = mx - tw - 28;
      if (by < 6) by = my + 34;
      ctx.fillStyle = 'rgba(6,14,11,0.88)';
      ctx.fillRect(bx, by, tw + 12, 17);
      ctx.strokeStyle = 'rgba(160,255,205,0.45)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(bx + 0.5, by + 0.5, tw + 11, 16);
      ctx.fillStyle = 'rgba(205,255,230,0.95)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(cmd, bx + 6, by + 9);
      ctx.restore();
      return;
    }
  };

  Scope.prototype.drawStamps = function (sim, sweepIdx, frozen, pulse) {
    /* 管面是圆的：四角坐标落在裁切外，读数得沿着圆内缘摆。
       上排两枚贴顶弧，下排两枚贴底弧，都不碰 132° 那条距离标号线。 */
    var ctx = this.ctx, cx = this.cx, cy = this.cy, R = this.R;
    var topY = cy - R * 0.86, botY = cy + R * 0.80;
    var topX = R * 0.42, botX = R * 0.48;
    ctx.save();
    ctx.font = (9 * SCALE).toFixed(1) + 'px ' + SANS;
    ctx.textBaseline = 'middle';

    /* 左上：实时 / 回放 */
    var live = !frozen;
    ctx.textAlign = 'left';
    ctx.fillStyle = live ? 'rgba(125,242,174,0.72)' : C.replay;
    ctx.beginPath();
    ctx.arc(cx - topX - R * 0.10, topY, 2.6, 0, Math.PI * 2);
    ctx.globalAlpha = live ? (0.5 + 0.5 * pulse) : 1;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillText(live ? '实时' : '回放', cx - topX - R * 0.06, topY);

    /* 右上：扫次 */
    ctx.textAlign = 'right';
    ctx.fillStyle = C.stamp;
    ctx.fillText('第 ' + ('00' + (sweepIdx % 1000)).slice(-3) + ' 圈', cx + topX, topY);

    /* 左下：门限（回放时读那一圈存的档） */
    var thr = (frozen && frozen.thr != null) ? frozen.thr : sim.threshold;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.stamp;
    ctx.fillText('门限 ' + thr.toFixed(1) + ' dB', cx - botX, botY);

    /* 右下：量程 */
    ctx.textAlign = 'right';
    ctx.fillText('量程 ' + this.rangeKm + ' 公里', cx + botX, botY);
    ctx.restore();
  };

  /* 方位角（度） */
  function azOfXY(x, y) {
    var a = Math.atan2(x, y) / D2R;
    return (a + 360) % 360;
  }

  /* ---------------------------------------------------- 胶片缩略图（静态） */

  Scope.thumb = function (canvas, snap, rangeKm) {
    var ctx = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    var cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 3;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#040908';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(150,255,195,0.46)';
    ctx.lineWidth = 1.2;
    for (var i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * i / 3, 0, Math.PI * 2);
      ctx.stroke();
    }

    /* 扫过的扇面：从 12 点方向到当前波束，淡淡铺一层 */
    var ba0 = ((snap.beamAz + 360) % 360) * D2R;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + ba0);
    ctx.closePath();
    ctx.fillStyle = 'rgba(120,240,170,0.15)';
    ctx.fill();

    (snap.blips || []).forEach(function (b) {
      var rr0 = (b.r != null) ? b.r : Math.sqrt(b.x * b.x + b.y * b.y);
      var aa = (b.az != null) ? b.az : (Math.atan2(b.x, b.y) * 180 / Math.PI + 360) % 360;
      var rr = R * rr0 / rangeKm;
      var a = aa * D2R;
      var x = cx + Math.sin(a) * rr, y = cy - Math.cos(a) * rr;
      if (b.kind === 'noise') {
        ctx.fillStyle = 'rgba(160,230,190,0.58)';
        ctx.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
      } else {
        ctx.fillStyle = b.iff ? '#8fdcf6' : '#c6ffdd';
        ctx.fillRect(x - 2.6, y - 2.6, 5.2, 5.2);
      }
    });

    (snap.tracks || []).forEach(function (tr) {
      var r = Math.sqrt(tr.x * tr.x + tr.y * tr.y);
      var a = Math.atan2(tr.x, tr.y);
      var x = cx + Math.sin(a) * R * r / rangeKm;
      var y = cy - Math.cos(a) * R * r / rangeKm;
      ctx.strokeStyle = tr.cls === 'foe' ? C.foe : (tr.cls === 'friend' ? C.friend : C.track);
      ctx.lineWidth = 0.9;
      if (tr.cls === 'friend') {
        ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.stroke();
      } else {
        ctx.strokeRect(x - 1.8, y - 1.8, 3.6, 3.6);
      }
    });

    /* 波束位置的一小道 */
    var ba = snap.beamAz * D2R;
    ctx.strokeStyle = 'rgba(170,255,215,0.62)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(ba) * R, cy - Math.cos(ba) * R);
    ctx.stroke();

    /* 四向刻度：让缩略图一眼能认出是显示器而不是圆环 */
    ctx.strokeStyle = 'rgba(170,255,210,0.30)';
    ctx.lineWidth = 1;
    [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(function (d) {
      ctx.beginPath();
      ctx.moveTo(cx + d[0] * R, cy + d[1] * R);
      ctx.lineTo(cx + d[0] * (R + 3.5), cy + d[1] * (R + 3.5));
      ctx.stroke();
    });
  };

  root.RADAR_SCOPE = Scope;
})(window);
