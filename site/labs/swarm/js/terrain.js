/* ============================================================================
 * 无人机蜂群 2D · 互动版 · 地形生成
 * SWARM-01 SIM · terrain.js
 *
 * 这一份是从实验室本体 app/data/terrain.js 移植过来的（只读参考，不改原文件）。
 * 移植时做了三件事：
 *   1. 去掉对 SW.* 的依赖，改成独立的 root.TERRAIN，随机数自带 mulberry32；
 *   2. 场地尺寸从 SWD.FIELD 取（现在是 600 × 520），骨架仍写在 480 × 300 的
 *      「设计坐标系」里，再由 scaleLayout 整体映射 —— 改场地不用改字面量；
 *   3. 场景 → 地貌的绑定表放在本文件（原表在 app/data/world.js 的 TERRAIN_OF）。
 *
 * 产出的是纯数据，不含任何绘制代码；绘制在 terrain2d.js。
 * ========================================================================== */
(function (root) {
  'use strict';

  var SWD = root.SWD || {};
  var FIELD = SWD.FIELD || { minX: -300, maxX: 300, minZ: -260, maxZ: 260 };

  /* ------------------------------------------------------------------ 随机 */
  /* mulberry32：同种子同序列，保证「同一张地图」每次打开都一样 */
  function Rng(seed) {
    var s = (seed >>> 0) || 1;
    function next() {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return {
      next: next,
      range: function (a, b) { return a + next() * (b - a); },
      int: function (a, b) { return Math.floor(a + next() * (b - a + 1)); },
      chance: function (p) { return next() < p; },
      pick: function (arr) { return arr[Math.floor(next() * arr.length)]; }
    };
  }

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

  /* -------------------------------------------------- 设计坐标系 + 整体映射 */
  /* 骨架是在 480 × 300 的坐标系里手写的（-240..240 / -150..150）。
   * buildTerrain 会把骨架整体映射到实际 FIELD，所以改场地尺寸时
   * 只需要改 SWD.FIELD，底图自动铺满 —— 不用逐个改字面量。
   * 只映射位置，不改尺寸：房子还是真实大小，只是疏密变了。 */
  var DESIGN = { minX: -240, maxX: 240, minZ: -150, maxZ: 150 };

  function field() { return FIELD; }

  function scaleLayout(base) {
    var b = field();
    var kx = (b.maxX - b.minX) / (DESIGN.maxX - DESIGN.minX);
    var kz = (b.maxZ - b.minZ) / (DESIGN.maxZ - DESIGN.minZ);
    var ox = (b.minX + b.maxX) / 2 - (DESIGN.minX + DESIGN.maxX) / 2 * kx;
    var oz = (b.minZ + b.maxZ) / 2 - (DESIGN.minZ + DESIGN.maxZ) / 2 * kz;
    function P(p) { if (p) { p.x = p.x * kx + ox; p.z = p.z * kz + oz; } }
    function A(arr) { for (var i = 0; i < (arr || []).length; i++) P(arr[i]); }
    for (var i = 0; i < base.roads.length; i++) A(base.roads[i].pts);
    if (base.river) A(base.river.pts);
    if (base.water) A(base.water.pts);
    A(base.piers); A(base.woods); A(base.buildings);
    A(base.yards); A(base.tanks); A(base.labels);
    return base;
  }

  /* ------------------------------------------------------------------ 几何 */
  function rect(x, z, w, d) { return { x: x, z: z, w: w, d: d }; }

  function overlap(a, b, pad) {
    pad = pad || 0;
    return Math.abs(a.x - b.x) < (a.w + b.w) / 2 + pad &&
           Math.abs(a.z - b.z) < (a.d + b.d) / 2 + pad;
  }

  function segBox(ax, az, bx, bz, w) {
    return rect((ax + bx) / 2, (az + bz) / 2,
      Math.abs(bx - ax) + w, Math.abs(bz - az) + w);
  }

  function polyBox(pts, w) {
    var minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (var i = 0; i < pts.length; i++) {
      minX = Math.min(minX, pts[i].x); maxX = Math.max(maxX, pts[i].x);
      minZ = Math.min(minZ, pts[i].z); maxZ = Math.max(maxZ, pts[i].z);
    }
    return rect((minX + maxX) / 2, (minZ + maxZ) / 2,
      maxX - minX + w, maxZ - minZ + w);
  }

  /* 折线上离 (x,z) 最近的点 */
  function nearestOnRoads(roads, x, z) {
    var best = null, bd = 1e9;
    for (var i = 0; i < roads.length; i++) {
      var pts = roads[i].pts;
      for (var j = 0; j < pts.length - 1; j++) {
        var ax = pts[j].x, az = pts[j].z;
        var bx = pts[j + 1].x, bz = pts[j + 1].z;
        var dx = bx - ax, dz = bz - az;
        var L = dx * dx + dz * dz;
        var t = L > 1e-9 ? ((x - ax) * dx + (z - az) * dz) / L : 0;
        t = clamp01(t);
        var qx = ax + dx * t, qz = az + dz * t;
        var d = Math.sqrt((x - qx) * (x - qx) + (z - qz) * (z - qz));
        if (d < bd) { bd = d; best = { x: qx, z: qz, d: d }; }
      }
    }
    return best;
  }

  /* -------------------------------------------------------------- 地貌种类 */
  var KINDS = {
    rural:      { name: '乡村', seed: 1101 },
    industrial: { name: '厂区', seed: 2202 },
    coastal:    { name: '海岸', seed: 3303 },
    open:       { name: '旷野', seed: 4404 }
  };

  /* ------------------------------------------------------ 场景阵地（跟着目标长） */
  function siteForTarget(t, rng) {
    var w = t.w || 12, d = t.d || 8;
    var s;
    if (t.kind === 'post') {
      /* 围墙大院：主楼 + 副楼 + 门卫 */
      var cw = w + 22, cd = d + 20;
      s = {
        type: 'compound', x: t.x, z: t.z, w: cw, d: cd,
        buildings: [
          { x: t.x - 3, z: t.z - 2, w: w, d: d, rot: 0, kind: 'main' },
          { x: t.x + cw / 2 - 9, z: t.z + cd / 2 - 8, w: 9, d: 7, rot: 0, kind: 'aux' },
          { x: t.x - cw / 2 + 7, z: t.z + cd / 2 - 7, w: 6, d: 5, rot: 0, kind: 'guard' }
        ],
        gate: { x: t.x, z: t.z + cd / 2 }
      };
    } else if (t.kind === 'depot') {
      /* 储罐区：6 个罐 + 防火堤 */
      var tw = w + 16, td = d + 14;
      var tanks = [];
      var cols = 3, rows = 2, i;
      for (i = 0; i < cols * rows; i++) {
        var cx = i % cols, cz = Math.floor(i / cols);
        tanks.push({
          x: t.x - tw / 2 + 12 + cx * ((tw - 24) / (cols - 1)),
          z: t.z - td / 2 + 11 + cz * ((td - 22) / (rows - 1)),
          /* 罐半径：按实际罐区尺寸算，并夹住下限。
             原来写的是 (td - 26) / 2，当目标很小时（油料库 d=12 → td=22）会算出负数，
             负数半径传给 canvas 的 arc() 会抛 RangeError，把整帧绘制打断 —— 表现就是卡死。 */
          r: Math.max(1.8, Math.min(7.5, (Math.min(tw, td) - 12) / 4))
        });
      }
      s = { type: 'tankfarm', x: t.x, z: t.z, w: tw, d: td, tanks: tanks };
    } else if (t.kind === 'radar') {
      /* 雷达站：圆形塔基 + 天线杆 + 机房 */
      s = {
        type: 'radar', x: t.x, z: t.z, r: Math.max(w, d) / 2 + 7,
        mast: { x: t.x, z: t.z },
        hut: { x: t.x + 9, z: t.z + 7, w: 7, d: 5, rot: 0 }
      };
    } else {
      /* 车辆：停车位 */
      s = { type: 'shed', x: t.x, z: t.z, w: w + 4, d: d + 4, hut: null };
    }
    s.hidden = true;      /* 目标阵地：发现后才画 */
    s.targetId = t.id;
    s.label = t.name;
    return s;
  }

  function siteForDef(d, rng) {
    var s;
    if (d.kind === 'sam') {
      /* 掩体土垒 + 发射箱 */
      s = {
        type: 'revetment', x: d.x, z: d.z, r: 13,
        box: { x: d.x, z: d.z, w: 9, d: 6, rot: rng.range(-0.4, 0.4) },
        berm: 4
      };
    } else if (d.kind === 'jam') {
      /* 天线杆 + 三根拉线 + 机房 */
      s = {
        type: 'mast', x: d.x, z: d.z, r: 10,
        mast: { x: d.x, z: d.z },
        hut: { x: d.x + 7, z: d.z + 5, w: 5, d: 4, rot: 0 },
        guys: 3
      };
    } else {
      /* 拦截蜂群巢：一簇小圆 */
      var cells = [], n = Math.max(4, Math.min(9, d.n || 6)), i;
      for (i = 0; i < n; i++) {
        var a = (i / n) * Math.PI * 2;
        var rr = 5 + (i % 2) * 4;
        cells.push({ x: d.x + Math.cos(a) * rr, z: d.z + Math.sin(a) * rr, r: 2.6 });
      }
      s = { type: 'hive', x: d.x, z: d.z, r: 14, cells: cells };
    }
    s.hidden = false;     /* 防御阵地常显 */
    s.defId = d.id;
    s.label = d.name;
    return s;
  }

  /* -------------------------------------------------- 四种地貌的骨架（手写） */
  function layoutRural() {
    var b = DESIGN;
    return {
      roads: [
        { cls: 'main', w: 9, pts: [{ x: b.minX, z: -30 }, { x: b.maxX, z: -34 }] },
        { cls: 'local', w: 6, pts: [{ x: 70, z: b.minZ }, { x: 66, z: b.maxZ }] },
        /* 这条土路通到东南角的独立农舍：路要有去处，否则画面上就是一根
           斜插在地里的棍子。 */
        { cls: 'track', w: 4, pts: [{ x: 70, z: -30 }, { x: 120, z: 30 }, { x: 165, z: 92 }] }
      ],
      river: {
        w: 16,
        pts: [{ x: b.minX, z: 122 }, { x: -120, z: 106 }, { x: -20, z: 118 },
              { x: 80, z: 100 }, { x: 180, z: 112 }, { x: b.maxX, z: 96 }]
      },
      woods: [
        { x: -150, z: -104, r: 46, n: 34 },
        { x: 152, z: -112, r: 38, n: 26 },
        { x: -58, z: 62, r: 30, n: 18 }
      ],
      buildings: [
        { x: 88, z: -52, w: 13, d: 9, rot: 0, kind: 'house' },
        { x: 101, z: -44, w: 11, d: 8, rot: 0, kind: 'house' },
        { x: 84, z: -40, w: 10, d: 8, rot: Math.PI / 2, kind: 'house' },
        { x: 105, z: -58, w: 12, d: 9, rot: 0, kind: 'house' },
        { x: 92, z: -66, w: 10, d: 7, rot: 0, kind: 'house' },
        { x: 113, z: -50, w: 9, d: 8, rot: 0, kind: 'house' },
        /* 土路尽头的农舍：一栋主屋 + 一个谷仓 */
        { x: 172, z: 100, w: 14, d: 10, rot: 0, kind: 'house' },
        { x: 186, z: 108, w: 18, d: 11, rot: 0, kind: 'warehouse' }
      ],
      yards: [{ x: 179, z: 104, w: 34, d: 26, rot: 0 }],
      tanks: [], water: null,
      labels: [
        { x: 96, z: -76, text: '村庄', size: 10 },
        { x: -170, z: 96, text: '河', size: 10 },
        { x: -150, z: -104, text: '树林', size: 9 },
        { x: -60, z: -128, text: '农田', size: 9 },
        { x: 179, z: 122, text: '农场', size: 9 }
      ]
    };
  }

  function layoutIndustrial() {
    var b = DESIGN;
    return {
      roads: [
        { cls: 'main', w: 11, pts: [{ x: b.minX, z: 12 }, { x: b.maxX, z: 8 }] },
        { cls: 'local', w: 7, pts: [{ x: -46, z: b.minZ }, { x: -42, z: b.maxZ }] },
        { cls: 'local', w: 6, pts: [{ x: 60, z: 10 }, { x: 60, z: -120 }] }
      ],
      river: null,
      woods: [
        { x: -170, z: -110, r: 40, n: 26 },
        { x: 20, z: -128, r: 30, n: 16 }
      ],
      buildings: [
        { x: 118, z: -22, w: 54, d: 30, rot: 0, kind: 'factory' },
        { x: 186, z: -20, w: 40, d: 26, rot: 0, kind: 'factory' },
        { x: 120, z: 34, w: 46, d: 22, rot: 0, kind: 'warehouse' },
        { x: 184, z: 36, w: 34, d: 20, rot: 0, kind: 'warehouse' },
        { x: -110, z: 62, w: 16, d: 11, rot: 0, kind: 'house' },
        { x: -128, z: 48, w: 13, d: 10, rot: 0, kind: 'house' }
      ],
      yards: [
        { x: 152, z: 0, w: 132, d: 104, rot: 0 },
        { x: 150, z: -104, w: 96, d: 52, rot: 0 }
      ],
      tanks: [], water: null,
      labels: [
        { x: 152, z: -132, text: '厂区', size: 10 },
        { x: -110, z: 78, text: '宿舍', size: 9 },
        { x: -170, z: -110, text: '树林', size: 9 }
      ]
    };
  }

  function layoutCoastal() {
    var b = DESIGN;
    return {
      roads: [
        { cls: 'main', w: 10, pts: [{ x: b.minX, z: -46 }, { x: 40, z: -50 }, { x: 120, z: -30 }] },
        { cls: 'local', w: 6, pts: [{ x: 120, z: -30 }, { x: 150, z: 20 }, { x: 168, z: 54 }] },
        { cls: 'local', w: 6, pts: [{ x: -60, z: -48 }, { x: -56, z: 40 }] }
      ],
      river: null,
      water: {
        pts: [{ x: 60, z: b.maxZ }, { x: b.maxX, z: b.maxZ }, { x: b.maxX, z: 30 },
              { x: 210, z: 44 }, { x: 176, z: 62 }, { x: 150, z: 78 },
              { x: 120, z: 96 }, { x: 96, z: 118 }, { x: 74, z: 140 }]
      },
      piers: [
        { x: 168, z: 74, w: 6, d: 34, rot: 0 },
        { x: 196, z: 62, w: 6, d: 30, rot: 0 }
      ],
      woods: [
        { x: -150, z: 90, r: 42, n: 28 },
        { x: 10, z: -120, r: 34, n: 20 }
      ],
      buildings: [
        { x: 132, z: 40, w: 30, d: 18, rot: 0, kind: 'warehouse' },
        { x: 132, z: 66, w: 22, d: 14, rot: 0, kind: 'warehouse' },
        { x: -40, z: 30, w: 14, d: 10, rot: 0, kind: 'house' },
        { x: -26, z: 44, w: 12, d: 9, rot: 0, kind: 'house' },
        { x: -52, z: 52, w: 15, d: 10, rot: 0, kind: 'house' },
        { x: -34, z: 62, w: 11, d: 9, rot: 0, kind: 'house' },
        { x: -70, z: -20, w: 26, d: 16, rot: 0, kind: 'factory' }
      ],
      yards: [], tanks: [],
      labels: [
        { x: 150, z: 96, text: '港区', size: 10 },
        { x: -40, z: 80, text: '渔村', size: 9 },
        { x: 214, z: 122, text: '海', size: 11 },
        { x: -150, z: 90, text: '树林', size: 9 }
      ]
    };
  }

  function layoutOpen() {
    var b = DESIGN;
    return {
      roads: [
        { cls: 'track', w: 5, pts: [{ x: b.minX, z: 60 }, { x: -40, z: 20 },
                                     { x: 80, z: -40 }, { x: b.maxX, z: -70 }] }
      ],
      river: null,
      woods: [
        { x: -120, z: -90, r: 44, n: 30 },
        { x: 140, z: 80, r: 36, n: 22 },
        { x: 30, z: 110, r: 28, n: 16 }
      ],
      buildings: [], yards: [], tanks: [], water: null,
      labels: [
        { x: -120, z: -90, text: '树林', size: 9 },
        { x: 140, z: 80, text: '树林', size: 9 }
      ]
    };
  }

  var LAYOUTS = {
    rural: layoutRural,
    industrial: layoutIndustrial,
    coastal: layoutCoastal,
    open: layoutOpen
  };

  /* ------------------------------------------------- 农田：切不规则地块，避开障碍 */
  function genFields(rng, region, obstacles, out) {
    var z = region.minZ;
    var guard = 0;
    while (z < region.maxZ - 14 && guard++ < 40) {
      var rowH = rng.range(20, 36);
      if (z + rowH > region.maxZ) rowH = region.maxZ - z;
      var x = region.minX;
      var guard2 = 0;
      while (x < region.maxX - 14 && guard2++ < 40) {
        var w = rng.range(24, 48);
        if (x + w > region.maxX) w = region.maxX - x;
        var r = rect(x + w / 2, z + rowH / 2, w - 2.5, rowH - 2.5);
        var ok = true;
        for (var i = 0; i < obstacles.length; i++) {
          if (overlap(r, obstacles[i], 5)) { ok = false; break; }
        }
        if (ok) {
          r.crop = rng.int(0, 3);
          r.rot = 0;
          out.push(r);
        }
        x += w;
      }
      z += rowH;
    }
  }

  /* ------------------------------------------------------------------ 构建 */
  function build(kind, seed, sc) {
    var k = KINDS[kind] ? kind : 'open';
    var rng = Rng(seed || KINDS[k].seed);
    var base = scaleLayout((LAYOUTS[k] || layoutOpen)(rng));
    var b = field();
    var i, j;

    /* 抖动：同种地貌的不同场景不完全一样 */
    for (i = 0; i < base.roads.length; i++) {
      var rd = base.roads[i];
      for (j = 1; j < rd.pts.length - 1; j++) {
        rd.pts[j].x += rng.range(-6, 6);
        rd.pts[j].z += rng.range(-6, 6);
      }
    }
    for (i = 0; i < base.woods.length; i++) {
      base.woods[i].x += rng.range(-8, 8);
      base.woods[i].z += rng.range(-8, 8);
    }

    /* 场景阵地。
     * 注意 targetId / defId 要跟 simapp.js 里生成的 id 对上（T1..Tn / D1..Dn）：
     * 场景数据里的目标本身没有 id，只有序号。对不上的话「未发现的目标不画」
     * 这条规则会静默失效 —— 阵地永远画出来，学生开局就看见了指挥所在哪。 */
    var sites = [];
    var sc2 = sc || {};
    var ts = sc2.targets || [], ds = sc2.defenses || [];
    for (i = 0; i < ts.length; i++) {
      var st = siteForTarget(ts[i], rng);
      st.targetId = 'T' + (i + 1);
      sites.push(st);
    }
    for (i = 0; i < ds.length; i++) {
      var sd = siteForDef(ds[i], rng);
      sd.defId = 'D' + (i + 1);
      sites.push(sd);
    }

    /* 进场路：每个阵地接一条到最近主路。
     * 同样从阵地外沿起步，别让路穿进围墙/掩体里。 */
    var roads = base.roads.slice();
    var home = (SWD.CONFIG && SWD.CONFIG.home) || { x: -250, z: 0 };
    for (i = 0; i < sites.length; i++) {
      var s = sites[i];
      var nr = nearestOnRoads(base.roads, s.x, s.z);
      if (nr && nr.d > 12) {
        var sr = Math.max(s.r || 0, (s.w || 0) / 2, (s.d || 0) / 2) + 5;
        var sdx = nr.x - s.x, sdz = nr.z - s.z;
        var slen = Math.sqrt(sdx * sdx + sdz * sdz) || 1;
        roads.push({
          cls: 'service', w: 4.5,
          pts: [{ x: s.x + sdx / slen * sr, z: s.z + sdz / slen * sr },
                { x: nr.x, z: nr.z }]
        });
      }
    }
    /* HOME 也接一条进场路。
     * 起点要退到 HOME 圆圈外沿（r + 6），否则这条路会从停机坪正中穿过去，
     * 画面上看起来像「基地被一条路劈成两半」。 */
    var nh = nearestOnRoads(base.roads, home.x, home.z);
    if (nh && nh.d > 12) {
      var hr = (home.r || 25) + 6;
      var hdx = nh.x - home.x, hdz = nh.z - home.z;
      var hlen = Math.sqrt(hdx * hdx + hdz * hdz) || 1;
      roads.push({ cls: 'service', w: 5,
        pts: [{ x: home.x + hdx / hlen * hr, z: home.z + hdz / hlen * hr },
              { x: nh.x, z: nh.z }] });
    }

    /* 障碍盒（农田/树避让） */
    var obstacles = [];
    for (i = 0; i < roads.length; i++) {
      var r2 = roads[i];
      for (j = 0; j < r2.pts.length - 1; j++) {
        obstacles.push(segBox(r2.pts[j].x, r2.pts[j].z,
          r2.pts[j + 1].x, r2.pts[j + 1].z, r2.w + 6));
      }
    }
    if (base.river) obstacles.push(polyBox(base.river.pts, base.river.w + 10));
    if (base.water) obstacles.push(polyBox(base.water.pts, 16));
    for (i = 0; i < base.yards.length; i++) obstacles.push(base.yards[i]);
    for (i = 0; i < base.buildings.length; i++) obstacles.push(base.buildings[i]);
    for (i = 0; i < base.woods.length; i++) {
      obstacles.push(rect(base.woods[i].x, base.woods[i].z,
        base.woods[i].r * 2, base.woods[i].r * 2));
    }
    for (i = 0; i < sites.length; i++) {
      obstacles.push(rect(sites[i].x, sites[i].z,
        (sites[i].w || sites[i].r * 2) + 12,
        (sites[i].d || sites[i].r * 2) + 12));
    }

    /* 农田：北带 + 中带 + 南带。
     * 中带原本留空（那里是道路、建筑和阵地），但场地放大到 600 × 520 之后
     * 中带空出 180 m，整张图中间会秃一块。所以中带也铺，靠 obstacles
     * 自动避开道路、建筑、树林和阵地 —— 真实地形本来就是连片农田。 */
    var kz = (b.maxZ - b.minZ) / (DESIGN.maxZ - DESIGN.minZ);
    var fields = [];
    genFields(rng, { minX: b.minX + 6, maxX: b.maxX - 6,
                     minZ: b.minZ + 6, maxZ: -58 * kz }, obstacles, fields);
    genFields(rng, { minX: b.minX + 6, maxX: b.maxX - 6,
                     minZ: -58 * kz, maxZ: 46 * kz }, obstacles, fields);
    genFields(rng, { minX: b.minX + 6, maxX: b.maxX - 6,
                     minZ: 46 * kz, maxZ: b.maxZ - 6 }, obstacles, fields);

    /* 树 */
    var trees = [];
    for (i = 0; i < base.woods.length; i++) {
      var wd = base.woods[i];
      for (j = 0; j < wd.n; j++) {
        var ang = rng.range(0, Math.PI * 2);
        var rr = Math.sqrt(rng.next()) * wd.r;
        trees.push({
          x: wd.x + Math.cos(ang) * rr,
          z: wd.z + Math.sin(ang) * rr,
          r: rng.range(2.2, 4.4)
        });
      }
    }

    return {
      kind: k,
      name: KINDS[k].name,
      seed: seed || KINDS[k].seed,
      roads: roads,
      river: base.river,
      water: base.water,
      piers: base.piers || [],
      woods: base.woods,
      trees: trees,
      fields: fields,
      yards: base.yards,
      buildings: base.buildings,
      tanks: base.tanks,
      sites: sites,
      labels: base.labels
    };
  }

  /* ------------------------------------------------- 场景 → 地貌（带缓存） */
  /* 原表在 app/data/world.js 的 TERRAIN_OF（s01–s06 逐字照搬）。
   * s07–s11 是互动版自己加的五关：s07 信号中继用海岸（干扰机扎在港区边缘），
   * s11 自由战场用乡村（开阔、好摆东西）。 */
  var OF = {
    s01: { kind: 'rural', seed: 1101 },
    s02: { kind: 'rural', seed: 1102 },
    s03: { kind: 'industrial', seed: 2203 },
    s04: { kind: 'industrial', seed: 2204 },
    s05: { kind: 'coastal', seed: 3305 },
    s06: { kind: 'open', seed: 4406 },
    s07: { kind: 'coastal', seed: 3308 },
    /* v1.1.0 新增两关：s08 诱饵战术在工业区（罐架给诱饵掩护）、s09 先拔眼在开阔地（雷达无遮蔽，才谈得上「拔眼」） */
    s08: { kind: 'industrial', seed: 2209 },
    s09: { kind: 'open', seed: 4410 },
    /* v1.2.0：s10 超视距打击放在海岸带 —— 想让导弹机有地方「站在远处打」，
       滩涂与浅滩的散射把近处地貌压平，200 m 的 standoff 圈才看得清楚。 */
    s10: { kind: 'coastal', seed: 3311 },
    /* 沙盘压轴：前十个机制都摸过，再自己画战场。 */
    s11: { kind: 'rural', seed: 1107 }
  };

  var CACHE = {};

  function forScenario(sc) {
    if (!sc) return null;
    var of = OF[sc.id] || { kind: 'open', seed: 4404 };
    var key = sc.id + ':' + of.kind + ':' + of.seed;
    if (!CACHE[key]) CACHE[key] = build(of.kind, of.seed, sc);
    return CACHE[key];
  }

  function clearCache() { CACHE = {}; }

  root.TERRAIN = {
    Rng: Rng,
    KINDS: KINDS,
    OF: OF,
    DESIGN: DESIGN,
    build: build,
    forScenario: forScenario,
    clearCache: clearCache
  };
})(typeof window !== 'undefined' ? window : globalThis);
