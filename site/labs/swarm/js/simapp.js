/* ============================================================================
 * 无人机蜂群 2D · 互动版主程序
 * SWARM-01 COURSE · simapp.js
 *
 * 这是「能上手跑」的那一版：把课件里讲过的每一层都做成可操作的——
 *   编队条（队形 / 间距 / 权重）→ 左栏任务简报 → 画布 → 右栏遥测与报警
 *
 * 物理与判据全部对齐实验室源码：
 *   boids 四力合成顺序   app/js/swarm.js  _vDes()
 *   网状链路连通分量     app/js/swarm.js  _updateLinks()
 *   干扰 / 防空 / 配弹   app/js/defense.js + mission.js
 *   报警规则             app/js/metrics.js:21-49
 *   判据                 app/data/world.js  SW.evalGoal
 *
 * 常量一律从 SWD.CONFIG 取，不写死第二份。
 * ========================================================================== */
(function (root) {
  'use strict';

  var SWD = root.SWD || {};
  var SIM = root.SIM || {};
  var TERRAIN = root.TERRAIN || {};
  var TERRAIN2D = root.TERRAIN2D || {};
  var C = SWD.CONFIG || {};
  var FIELD = SWD.FIELD || { minX: -300, maxX: 300, minZ: -260, maxZ: 260 };
  var doc = root.document;

  /* ------------------------------------------------------------------ 工具 */
  function $(id) { return doc.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function clamp01(v) { return clamp(v, 0, 1); }
  function dist(ax, az, bx, bz) { var dx = bx - ax, dz = bz - az; return Math.sqrt(dx * dx + dz * dz); }
  function len(x, z) { return Math.sqrt(x * x + z * z); }
  function norm(x, z) { var l = len(x, z); return l > 1e-9 ? { x: x / l, z: z / l } : { x: 0, z: 0 }; }
  function fmt(v, n) { return (Math.round(v * Math.pow(10, n || 0)) / Math.pow(10, n || 0)).toFixed(n || 0); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function nowMs() { return Date.now(); }

  function mk(tag, cls, txt) {
    var e = doc.createElement(tag);
    if (cls) e.setAttribute('class', cls);
    if (txt != null) e.textContent = txt;
    return e;
  }
  function clear(e) { if (e) e.textContent = ''; }

  /* --------------------------------------------------------------- 色板 */
  var COL = {
    ink: '#131310', ink2: '#2c2c26', ink3: '#6a6a62',
    good: '#2b5735', warn: '#77560e', bad: '#7b2a20', safety: '#a8872f',
    l1: 'rgba(18,18,14,.20)', l2: 'rgba(18,18,14,.34)', l3: 'rgba(18,18,14,.52)',
    fill: 'rgba(0,0,0,.045)', paper: '#dededb', panel: '#d8d8d5'
  };
  var MONO = 'ui-monospace,"Cascadia Mono",Consolas,monospace';

  /* 右栏是一块荧光屏，不是纸 —— 它有自己的取色，别跟画布的 COL 混用。
     画布上要「深墨线画在白纸上」，右栏要「琥珀磷光描在暗玻璃上」，
     两种介质如果共用一个色板，必然有一边糊掉。 */
  var CRT = {
    bg: '#0c0a06',
    grid: 'rgba(217,154,52,.16)',
    dim: '#8a6222',
    amber: '#d99a34',
    amberHi: '#ffc266',
    lime: '#b8c95a',
    red: '#d1553c'
  };

  /* ------------------------------------------------------------ 画布助手 */
  function line(ctx, x1, y1, x2, y2, color, w, dash) {
    ctx.beginPath();
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = color;
    ctx.lineWidth = w || 1;
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  /* 叉：失控标记、残骸标记都用它。
     这个帮手以前根本不存在 —— 残骸层一进循环就抛 ReferenceError，
     整帧后面的飞机、编号全都不画，看上去像「飞机凭空消失」。 */
  function cross(ctx, x, y, r, color, w) {
    line(ctx, x - r, y - r, x + r, y + r, color, w || 1.2);
    line(ctx, x + r, y - r, x - r, y + r, color, w || 1.2);
  }

  function circle(ctx, x, y, r, color, w, dash) {
    /* 用 !(r > 0) 而不是 r <= 0：半径是 NaN 时也要拦住。
       canvas 的 arc() 收到负数半径会抛 RangeError、收到 NaN 会抛 TypeError，
       异常一旦从 draw() 冒出去，rAF 就不再排队 —— 表现就是「整个程序卡死」。 */
    if (!(r > 0)) return;
    ctx.beginPath();
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = color;
    ctx.lineWidth = w || 1;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function disc(ctx, x, y, r, color) {
    if (!(r > 0)) return;
    ctx.beginPath();
    ctx.fillStyle = color;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  function rect(ctx, x, y, w, h, color, lw) {
    ctx.setLineDash([]);
    ctx.strokeStyle = color;
    ctx.lineWidth = lw || 1;
    ctx.strokeRect(x, y, w, h);
  }
  function text(ctx, s, x, y, o) {
    o = o || {};
    ctx.font = (o.size || 10) + 'px ' + MONO;
    ctx.fillStyle = o.color || COL.ink3;
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.base || 'alphabetic';
    ctx.fillText(s, x, y);
  }
  /**
   * 战术符号：三种机型用**不同轮廓**，不靠颜色也能分辨（色盲友好 / 黑白打印友好）。
   *   R 侦察型 = 圆 + 前向侦察扇两条刻线（140° 视场）
   *   A 攻击型 = 三角，尖端朝航向（一次性战斗部，指向即意图）
   *   D 诱饵型 = 空心菱形 + 内点（假目标，轮廓本身就是「诱饵」）
   * filled=false 时画成空心（失联机用）。
   */
  function droneIcon(ctx, px, pz, r, type, hd, col, filled) {
    var a = hd || 0;
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = filled ? col : COL.paper;
    ctx.lineWidth = 1.3;
    if (type === 'A') {
      var tip = r * 1.55;
      ctx.beginPath();
      ctx.moveTo(px + Math.cos(a) * tip, pz + Math.sin(a) * tip);
      ctx.lineTo(px + Math.cos(a + 2.45) * r, pz + Math.sin(a + 2.45) * r);
      ctx.lineTo(px + Math.cos(a - 2.45) * r, pz + Math.sin(a - 2.45) * r);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (type === 'D') {
      var k = r * 1.3;
      ctx.beginPath();
      ctx.moveTo(px, pz - k);
      ctx.lineTo(px + k, pz);
      ctx.lineTo(px, pz + k);
      ctx.lineTo(px - k, pz);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      disc(ctx, px, pz, Math.max(1.1, r * 0.3), col);
    } else if (type === 'L') {
      /* 中继型 = 正六边形 + 两侧转发弧（像信号在扩散）。
         六边形是为了在极小尺寸下也能和圆（侦察）、三角（攻击）、菱形（诱饵）分开。 */
      var kk = r * 1.34;
      ctx.beginPath();
      for (var q = 0; q < 6; q++) {
        var qa = -Math.PI / 2 + q * Math.PI / 3;
        var qx = px + Math.cos(qa) * kk, qz = pz + Math.sin(qa) * kk;
        if (q === 0) ctx.moveTo(qx, qz); else ctx.lineTo(qx, qz);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      var rr0 = kk + 3.2;
      ctx.beginPath();
      ctx.arc(px, pz, rr0, -0.75, 0.75);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px, pz, rr0, Math.PI - 0.75, Math.PI + 0.75);
      ctx.stroke();
    } else if (type === 'M') {
      /* 导弹型 = 实心正方形 + 顶上一道发射架横杠。
         正方形是为了和圆（侦察）、三角（攻击）、菱形（诱饵）、六边形（中继）分开；
         横杠就是挂架 —— 一眼看出这类机子是「背弹的」，不是自己撞上去的。 */
      var kk2 = r * 1.12;
      ctx.beginPath();
      ctx.rect(px - kk2, pz - kk2, kk2 * 2, kk2 * 2);
      ctx.fill();
      ctx.stroke();
      line(ctx, px - kk2 - 2.6, pz - kk2 - 2.4, px + kk2 + 2.6, pz - kk2 - 2.4, col, 1.5);
      line(ctx, px - 2, pz - kk2 - 2.4, px + 2, pz - kk2 - 2.4, COL.paper, 1.2);
    } else {
      ctx.beginPath();
      ctx.arc(px, pz, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      /* 前向侦察扇：两条刻线，一眼看出它「朝哪看」 */
      var a0 = a - 1.22, a1 = a + 1.22;
      line(ctx, px + Math.cos(a0) * r, pz + Math.sin(a0) * r,
        px + Math.cos(a0) * (r + 3.6), pz + Math.sin(a0) * (r + 3.6), col, 1);
      line(ctx, px + Math.cos(a1) * r, pz + Math.sin(a1) * r,
        px + Math.cos(a1) * (r + 3.6), pz + Math.sin(a1) * (r + 3.6), col, 1);
    }
    ctx.restore();
  }

  /* 圆内 45° 剖面线（艺术风格规范 §6：HOME 必须 clip 到圆内） */
  function hatch(ctx, cx, cy, r, color, step) {
    step = step || 7;
    var s = Math.SQRT1_2;
    for (var p = -r + step * 0.5; p < r; p += step) {
      var half = Math.sqrt(Math.max(0, r * r - p * p));
      if (half < 0.5) continue;
      var nx = -s, nz = s;
      line(ctx,
        cx + nx * p - s * half, cy + nz * p - s * half,
        cx + nx * p + s * half, cy + nz * p + s * half,
        color, 1);
    }
  }

  /* ================================================================ 状态 */
  var App = {
    sc: null,
    terrain: null,
    drones: [],
    targets: [],
    defenses: [],
    waypoints: [],
    home: { x: (C.home && C.home.x) || -250, z: (C.home && C.home.z) || 0, r: (C.home && C.home.r) || 25 },
    t: 0,
    running: false,
    paused: true,
    timeScale: 1,
    quality: 'auto',
    fps: 0,
    form: 'wedge',
    spacing: (C.form && C.form.spacing) || 12,
    weights: {
      wSep: (C.boids && C.boids.wSep) || 1.6,
      wAli: (C.boids && C.boids.wAli) || 0.9,
      wCoh: (C.boids && C.boids.wCoh) || 0.5,
      wForm: (C.boids && C.boids.wForm) || 1.4
    },
    rng: null,
    seed: 20241122,
    mission: { steps: [], pc: 0, status: 'idle', phase: 'idle', t: 0, err: null, target: null, lastLog: '' },
    alarms: [],
    alarmHold: {},
    log: [],
    series: [],
    sampleT: 0,
    losses: 0,
    /* 阵亡飞机的落点。飞机本体（App.drones）留着不删 —— 删了就没法解释「刚才那架去哪了」；
       这里只记「在哪儿掉的、怎么掉的」，专门给绘制用。 */
    wrecks: [],
    kills: 0,
    found: 0,
    lossBy: { R: 0, A: 0, D: 0, L: 0 },
    killOrder: [],
    arrivedFinal: 0,
    missiles: [],
    standoffShots: 0,
    msSeq: 0,
    /* 一次性特效（发射烟、命中圈、未命中叉）。只记「在哪儿、多久之前」——
       单色制图里能做的特效只有圈和刻线，不需要粒子系统。 */
    fx: [],
    interceptors: [],
    cam: { cx: 0, cz: 0, ppm: 1.2 },
    sel: [],
    drag: null,
    hover: null,
    cmds: [],
    cmdSeq: 0,
    attacks: [],
    atkSeq: 0,
    /* 对抗计分：只有 s11 自由战场会把它填成对象，其余场景是 null。
     * 做成 null 而不是全零对象，是为了让「这一关有没有对手」只有一种判据 ——
     * if (App.duel) 就够了，不用再回头查场景 id。 */
    duel: null,
    goal: { pass: false, checks: [] }
  };

  /* ------------------------------------------------------------ 场景装载 */
  function scenarioById(id) {
    var list = SWD.SCENARIOS || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return list[0] || null;
  }

  function parseSpawn(str) {
    /* '4 × R + 6 × A + 4 × D + 2 × L' → {R:4, A:6, D:4, L:2} */
    var out = { R: 0, A: 0, D: 0, L: 0 };
    (String(str || '').match(/(\d+)\s*×\s*([RADLM])/g) || []).forEach(function (m) {
      var mm = /(\d+)\s*×\s*([RADLM])/.exec(m);
      if (mm) out[mm[2]] = Number(mm[1]);
    });
    return out;
  }

  /* 目标 / 防御 / 拦截机：从 App.sc 生成。抽成函数是因为布局编辑器改完
   * 布局后要用同一条路径重建，两处写法一旦漂移就会出现「拖完目标，阵地还在老地方」。*/
  function buildTargetsDefs() {
    var sc = App.sc;
    App.interceptors = [];
    /* 目标 */
    App.targets = (sc.targets || []).map(function (t, i) {
      var kind = t.kind || 'post';
      var spec = (SWD.TARGET_KINDS && SWD.TARGET_KINDS[kind]) || { name: kind, hp: 1, w: 10, d: 8 };
      return {
        id: 'T' + (i + 1),
        kind: kind,
        name: spec.name || kind,
        x: t.x, z: t.z,
        hp: spec.hp || 1,
        hpMax: spec.hp || 1,
        w: spec.w || 10,
        d: spec.d || 8,
        speed: spec.speed || 0,
        path: t.path || null,
        pathI: 0,
        destroyed: false,
        found: false
      };
    });

    /* 防御 */
    App.defenses = (sc.defenses || []).map(function (d, i) {
      var kind = d.kind || 'sam';
      var spec = (SWD.DEF_KINDS && SWD.DEF_KINDS[kind]) || { name: kind, r: 4 };
      var o = {
        id: 'D' + (i + 1),
        kind: kind,
        name: spec.name || kind,
        x: d.x, z: d.z,
        r: spec.r || 4,
        cd: 0, ammo: 0, inFlight: 0,
        n: d.n || 0
      };
      if (kind === 'sam') o.ammo = (C.sam && C.sam.ammo) || 12;
      return o;
    });

    /* 拦截蜂群 */
    App.defenses.forEach(function (d) {
      if (d.kind !== 'swarm') return;
      for (var i = 0; i < (d.n || 8); i++) {
        var a = (i / (d.n || 8)) * Math.PI * 2;
        App.interceptors.push({
          x: d.x + Math.cos(a) * 10,
          z: d.z + Math.sin(a) * 10,
          vx: 0, vz: 0,
          alive: true,
          hive: d
        });
      }
    });

  }

  /* 造一架无人机。抽成函数是因为布局编辑器要能「在任意点放一架」，
     而开局布阵也要用同一套字段 —— 两处各写一遍，迟早会漏字段
     （漏 ctrlLost 就会「被干扰了但照样听指令」）。 */
  function makeDrone(type, seq, x, z) {
    return {
      id: type + pad2(seq),
      type: type,
      x: x,
      z: z,
      vx: 0, vz: 0,
      hd: 0,
      state: 'standby',
      linkOn: true,
      lostT: 0,
      jamT: 0,
      jammed: false,
      ctrlLost: false,
      ctrlT: 0,
      battery: 100,
      slot: { x: 0, z: 0 },
      hold: { x: x, z: z },
      goal: { x: x, z: z },
      targetId: null,
      alive: true,
      solo: false,
      motorScale: 1,
      sensorScale: 1,
      gpsNoise: 0
    };
  }

  /* 点数：进攻方与防守方各一个池子（data.js 的 COST + s11.duel.atkBudget / defBudget）。
     无人机记在进攻账上、阵地记在防守账上，目标不占点数 —— 目标是「要守的东西」，
     给目标标价只会逼学生少放目标，而少放目标等于少一个被打的靶子，方向反了。 */
  function costOf(key) {
    var cost = (SWD && SWD.COST) || { R: 4, A: 10, D: 6, L: 12, sam: 20, jam: 14, swarm: 16 };
    return cost[key] || 0;
  }
  function layoutCost() {
    var atk = 0, def = 0;
    App.drones.forEach(function (d) { atk += costOf(d.type); });
    App.defenses.forEach(function (u) { def += costOf(u.kind); });
    return { atk: atk, def: def, all: atk + def };
  }

  /* 两个池子的上限：s11 走 duel；没有 duel 的编辑场景退回 BUDGET（两边同额，行为等同旧版） */
  function pools() {
    var d = duelCfg();
    var fallback = (SWD && SWD.BUDGET) || 140;
    return { atk: (d && d.atkBudget) || fallback, def: (d && d.defBudget) || fallback };
  }

  /* 编辑器的机型调色板：{ R: {name, short, cost, note}, ... }
     默认值给全，是为了即使 data.js 没导出 DRONE_KINDS 也能用（不至于点不开）。 */
  function dronePalette() {
    var out = {};
    var list = (SWD && SWD.DRONE_KINDS) || [];
    for (var i = 0; i < list.length; i++) out[list[i].type] = list[i];
    ['R', 'A', 'D', 'L', 'M'].forEach(function (t) {
      if (out[t]) return;
      out[t] = {
        type: t,
        name: (C.drone && C.drone[t] && C.drone[t].name) || t,
        short: t,
        cost: ((SWD.COST || {})[t]) || 0,
        note: ''
      };
    });
    return out;
  }

  function loadScenario(id) {
    var sc = scenarioById(id);
    if (!sc) return;
    App.sc = sc;

    /* 自由战场：先把「保存过的布局」灌回 sc，再建地形 ——
       地形里的阵地是从 sc.targets / sc.defenses 生成的，顺序反了就会
       出现「目标在 A、围墙在 B」的错位。 */
    var savedLay = null;
    if (sc.editable) {
      if (!sc._orig) {
        sc._orig = {
          targets: (sc.targets || []).map(function (t) { return { kind: t.kind, x: t.x, z: t.z }; }),
          defenses: (sc.defenses || []).map(function (d) { return { kind: d.kind, x: d.x, z: d.z, n: d.n || 0 }; })
        };
      }
      savedLay = readSavedLayout();
      var useT = (savedLay && savedLay.targets) || sc._orig.targets;
      var useD = (savedLay && savedLay.defenses) || sc._orig.defenses;
      sc.targets = useT.map(function (t) { return { kind: t.kind, x: t.x, z: t.z }; });
      sc.defenses = useD.map(function (d) { return { kind: d.kind, x: d.x, z: d.z, n: d.n || 0 }; });
    }
    App.editSel = null;
    App.arm = null;
    /* 可编辑场景默认进编辑；其余场景没有编辑可言，一律按试玩处理。
       同一个场景内重载（按 R 重置、切模式时内部重载）保留用户选的状态；
       换了场景就回到默认 —— 否则在 s07 切了试玩，回头再进 s01 会莫名其妙不能点。 */
    if (sc.editable) { if (App.modeSc !== sc.id) App.mode = 'edit'; } else { App.mode = 'play'; }
    App.modeSc = sc.id;

    /* 地形：按场景 id 取（同 id 同种子 = 同一张地图），生成一次后缓存 */
    App.terrain = TERRAIN.forScenario ? TERRAIN.forScenario(sc) : null;
    App.seed = 20241122;
    App.rng = SIM.Rng(App.seed);
    App.t = 0;
    App.losses = 0;
    App.kills = 0;
    App.found = 0;
    App.wrecks = [];
    /* 按机型分开记的战损 + 目标被摧毁的先后顺序。
       s08 判「攻击机还剩几架」要前者，s09 判「先拔雷达」要后者；
       两个都按「一局」清账，和 losses / kills 同一时机重置。 */
    App.lossBy = { R: 0, A: 0, D: 0, L: 0 };
    App.killOrder = [];
    /* 对抗计分：换场景就清账，同场景重载（R 重置、切编辑/试玩）也清 ——
       分数属于「一局」，不属于场景；留着上一局的数字会让人以为重置没生效。 */
    App.duel = sc.duel ? {
      t: 0, atk: 0, def: 0, holdT: 0, kills: 0, jamKills: 0,
      over: false, winner: '', why: '', events: []
    } : null;
    App.arrivedFinal = 0;
    App.minLink = 1;
    App.series = [];
    App.sampleT = 0;
    App.missiles = [];
    App.standoffShots = 0;
    App.msSeq = 0;
    App.fx = [];
    App.interceptors = [];
    App.alarms = [];
    App.alarmHold = {};
    App.log = [];
    App.sel = [];
    App.cmds = [];
    App.cmdSeq = 0;
    /* 置 null 而不是 ''：空列表的签名也是 ''，若两者相等 renderXxx 会提前 return，
       空态就永远回不来（domtest 抓到的）。 */
    cmdSig = null;
    soloSig = null;
    App.attacks = [];
    App.atkSeq = 0;
    atkSig = null;
    App.hover = null;
    App.drag = null;
    App.form = 'wedge';
    App.spacing = (C.form && C.form.spacing) || 12;
    App.weights = {
      wSep: (C.boids && C.boids.wSep) || 1.6,
      wAli: (C.boids && C.boids.wAli) || 0.9,
      wCoh: (C.boids && C.boids.wCoh) || 0.5,
      wForm: (C.boids && C.boids.wForm) || 1.4
    };

    /* 无人机：编辑态用布局里摆好的机型表（没有就按 spawn 布阵）；
       试玩态也一样 —— 你在编辑里摆的机子，试玩时就是这些机子起飞。 */
    var sp = parseSpawn(sc.spawn);
    App.drones = [];
    var order = ['R', 'A', 'D', 'L', 'M'];
    if (sc.editable && savedLay && savedLay.drones && savedLay.drones.length) {
      var seq = {};
      savedLay.drones.forEach(function (dd) {
        if (order.indexOf(dd.type) < 0) return;
        seq[dd.type] = (seq[dd.type] || 0) + 1;
        App.drones.push(makeDrone(dd.type, seq[dd.type], dd.x, dd.z));
      });
    } else {
      var total = 0;
      order.forEach(function (k) { total += sp[k] || 0; });
      var idx = 0;
      order.forEach(function (type) {
        var n = sp[type] || 0;
        for (var i = 0; i < n; i++) {
          var a = (idx / Math.max(1, total)) * Math.PI * 2;
          var rr = 18 + (idx % 4) * 7;
          App.drones.push(makeDrone(type, i + 1,
            App.home.x + Math.cos(a) * rr, App.home.z + Math.sin(a) * rr));
          idx++;
        }
      });
    }
    App.drones.forEach(function (d) { d.hold.x = d.x; d.hold.z = d.z; });

    buildTargetsDefs();

    /* 试玩态：布局是你自己摆的，目标当然算已知 —— 点它就能下达打击。
       编辑态保持 found:false，这时反正不跑，画面上只显示外框轮廓。 */
    if (sc.editable && App.mode === 'play') {
      App.targets.forEach(function (t) { t.found = true; });
      App.found = App.targets.length;
    }

    /* 航点 */
    App.waypoints = (sc.waypoints || []).map(function (w, i) {
      return { id: 'W' + (i + 1), x: w[0], z: w[1], reached: false };
    });

    /* 任务程序 */
    var demo = (SWD.DEMO && SWD.DEMO[sc.id]) || (SWD.DEMO_EXTRA && SWD.DEMO_EXTRA[sc.id]) || [];
    App.mission = {
      steps: demo.slice(),
      pc: 0,
      status: demo.length ? 'idle' : 'idle',
      phase: 'idle',
      t: 0,
      err: null,
      target: null,
      lastLog: ''
    };

    App.cam = { cx: 0, cz: 0, ppm: 1.2 };
    fitView();
    App.running = false;
    App.paused = true;
    /* 顶栏下拉要跟着走：深链 #s03 进来时下拉还停在 s01 会让人以为没切过去 */
    var selSc = $('sel-scenario');
    if (selSc && selSc.value !== sc.id) selSc.value = sc.id;
    syncTopbar();
    renderTask();
    renderWeights();
    renderModbar();
    renderAlarms();
    renderLog();
    renderRuns();
    renderCmds();
    renderAttacks();
    renderSolo();
    renderLayout();
    renderOpHint();
    renderScore();
    logLine('场景 ' + sc.id.toUpperCase() + ' · ' + sc.name + ' 已装载', '');
  }

  /* ------------------------------------------------------------ 视角 */
  function fitView() {
    var cv = $('scene');
    if (!cv) return;
    var w = cv.clientWidth || 900, h = cv.clientHeight || 500;
    var bw = FIELD.maxX - FIELD.minX, bh = FIELD.maxZ - FIELD.minZ;
    var pad = 0.06;
    var ppm = Math.min(w / (bw * (1 + pad * 2)), h / (bh * (1 + pad * 2)));
    App.cam.ppm = clamp(ppm, 0.4, 12);
    App.cam.cx = (FIELD.minX + FIELD.maxX) / 2;
    App.cam.cz = (FIELD.minZ + FIELD.maxZ) / 2;
  }

  function sx(x) { var cv = $('scene'); return (x - App.cam.cx) * App.cam.ppm + (cv ? cv.clientWidth : 900) / 2; }
  function sz(z) { var cv = $('scene'); return (z - App.cam.cz) * App.cam.ppm + (cv ? cv.clientHeight : 500) / 2; }
  function wx(px) { var cv = $('scene'); return (px - (cv ? cv.clientWidth : 900) / 2) / App.cam.ppm + App.cam.cx; }
  function wz(py) { var cv = $('scene'); return (py - (cv ? cv.clientHeight : 500) / 2) / App.cam.ppm + App.cam.cz; }

  /* 指针坐标 → 画布局部坐标。
     sx()/sz() 用的是画布内局部坐标，而 e.clientX/clientY 是视口坐标；
     画布被左右栏夹在中间，左上角不在 (0,0)，不换算就会「鼠标和落点差一截」。 */
  function localPt(e) {
    var cv = $('scene');
    if (!cv) return { x: e.clientX || 0, y: e.clientY || 0 };
    var r = cv.getBoundingClientRect ? cv.getBoundingClientRect() : null;
    if (!r) return { x: e.clientX || 0, y: e.clientY || 0 };
    return { x: (e.clientX || 0) - r.left, y: (e.clientY || 0) - r.top };
  }

  /* ============================================================ 物理步进 */
  function aliveDrones() { return App.drones.filter(function (d) { return d.alive; }); }

  function anchorOf(base) {
    if (!base.length) return { x: App.home.x, z: App.home.z };
    var mx = 0, mz = 0;
    base.forEach(function (d) { mx += d.x; mz += d.z; });
    return { x: mx / base.length, z: mz / base.length };
  }

  function leaderOf(base) {
    var i;
    for (i = 0; i < base.length; i++) if (base[i].type === 'R' && base[i].linkOn) return base[i];
    for (i = 0; i < base.length; i++) if (base[i].linkOn) return base[i];
    return base[0] || null;
  }

  function assignSlots(base, anchor, heading) {
    var slots = SIM.formSlots(App.form, base.length, App.spacing, heading);
    var used = [];
    base.forEach(function (d) {
      var best = -1, bd = 1e9;
      for (var i = 0; i < slots.length; i++) {
        if (used[i]) continue;
        var dd = dist(d.x, d.z, anchor.x + slots[i].x, anchor.z + slots[i].z);
        if (dd < bd) { bd = dd; best = i; }
      }
      if (best < 0) best = 0;
      used[best] = 1;
      d.slot.x = anchor.x + slots[best].x;
      d.slot.z = anchor.z + slots[best].z;
    });
  }

  /* 单机控制：让某一架脱离编队，自己飞自己的 */
  function setSolo(d, on) {
    if (!d) return;
    d.solo = !!on;
    if (on) {
      /* 脱离瞬间把当前位置记成悬停点，撤销时原地归队 */
      d.hold.x = d.x; d.hold.z = d.z;
      logLine(d.id + ' 脱离编队 · 单机控制', 'warn');
    } else {
      d.hold.x = d.x; d.hold.z = d.z;
      d.state = 'standby';
      d.goal = { x: d.x, z: d.z };
      logLine(d.id + ' 归队', 'good');
    }
    renderSolo();
  }

  function soloDrones() {
    return aliveDrones().filter(function (d) { return d.solo; });
  }

  /* S 键：把选中的机在「脱离编队 / 归队」之间切换 */
  function toggleSoloSel() {
    var list = App.sel.filter(function (d) { return d.alive; });
    if (!list.length) { toast('先选中一架飞机'); return; }
    var anyIn = list.some(function (d) { return !d.solo; });
    list.forEach(function (d) { setSolo(d, anyIn); });
    logLine((anyIn ? '脱离编队' : '归队') + ' · ' + list.length + ' 架', anyIn ? 'warn' : 'good');
  }

  /* 右栏「单机控制」面板：列出脱离编队的机，可单独下指令 */
  var soloSig = '';
  function renderSolo() {
    var host = $('solo-list');
    var empty = $('solo-empty');
    if (!host) return;
    var list = soloDrones();
    var sig = list.map(function (d) {
      return d.id + ':' + d.state + ':' + fmt(d.battery, 0) + ':' + (d.linkOn ? 1 : 0);
    }).join('|');
    if (sig === soloSig) return;
    soloSig = sig;
    host.textContent = '';
    list.forEach(function (d) {
      var row = mk('li', 'solo-row');
      row.appendChild(mk('b', 'solo-id', d.id));
      row.appendChild(mk('span', 'solo-st', d.state === 'move' ? '机动中' : (d.state === 'attack' ? '攻击中' : '悬停')));
      row.appendChild(mk('span', 'solo-bat', fmt(d.battery, 0) + '%'));
      var b1 = mk('button', 'btn btn-mini', '悬停');
      b1.setAttribute('data-solo-hold', d.id);
      b1.addEventListener('click', function () {
        d.state = 'standby';
        d.hold.x = d.x; d.hold.z = d.z;
        d.goal = { x: d.x, z: d.z };
        logLine(d.id + ' 原地悬停', '');
        renderSolo();
      });
      var b2 = mk('button', 'btn btn-mini', '归队');
      b2.setAttribute('data-solo-back', d.id);
      b2.addEventListener('click', function () { setSolo(d, false); });
      row.appendChild(b1);
      row.appendChild(b2);
      host.appendChild(row);
    });
    if (empty) {
      if (list.length) empty.setAttribute('hidden', '');
      else empty.removeAttribute('hidden');
    }
  }

  /* ==================================================== 布局编辑（s11 自由战场）
   * 只在 sc.editable 的场景里开启。设计的核心是「约束下的设计」：
   * 你可以随便摆，但校验器会当场告诉你哪一条踩线了（E101–E108 / W101–W102），
   * 判据要求错误为 0 —— 自由不等于没有规矩。
   * 约束里最要紧的是点数：五种机型（R/A/D/L/M）和三种防御共用一个池子，
   * 于是「多带一架攻击机」和「多放一台 SAM」变成同一道取舍 —— 这才叫可玩。 */
  var LAYOUT_KEY = 'sim.layout.s11';

  function isEditable() { return !!(App.sc && App.sc.editable); }

  /* 编辑 / 试玩两种状态。
   * 编辑：画布点击归编辑器（选中、拖动、落点），物理不跑；
   * 试玩：编辑器让位，点击回到「选机 / 打目标 / 落指令点」；而且布局是你自己画的，
   *       目标一律视为已知，点它就能打 —— 否则要等侦察机扫到，学生只会觉得「放了打不到」。*/
  function isEditing() { return isEditable() && App.mode !== 'play'; }

  function setEditMode(m) {
    if (!isEditable()) return false;
    m = (m === 'play') ? 'play' : 'edit';
    if (App.mode === m) return true;
    App.mode = m;
    App.modeSc = App.sc ? App.sc.id : 's11';   /* 同一个场景重载时要保住这个选择 */
    App.arm = null;
    App.editSel = null;
    /* 重新装载一次：试玩要从干净的初始状态开始（指令点、打击指令、时间都归零）。
       loadScenario 会保留 App.mode，所以装载完还是刚才选的那个状态。 */
    loadScenario(App.sc ? App.sc.id : 's11');
    toast(m === 'play' ? '进入试玩 · 目标全部已知' : '回到编辑');
    logLine(m === 'play' ? '进入试玩模式' : '回到编辑模式', m === 'play' ? 'good' : '');
    return true;
  }

  function siteOf(kind, obj) {
    if (!App.terrain || !App.terrain.sites) return null;
    var arr = App.terrain.sites;
    for (var i = 0; i < arr.length; i++) {
      if (kind === 'target' && arr[i].targetId === obj.id) return arr[i];
      if (kind === 'def' && arr[i].defId === obj.id) return arr[i];
    }
    return null;
  }

  /* 拖动时只平移阵地本体（重建整张地形要几毫秒，跟着手指跑会卡），
     松手后再 rebuildTerrain() 把大门、进场路这些都重新算一遍。 */
  function moveSite(kind, obj, dx, dz) {
    var s = siteOf(kind, obj);
    if (s) { s.x += dx; s.z += dz; }
    /* 无人机没有「阵地」，它自己就是位置。hold/goal 也要跟着挪，
       否则拖动完它下一秒又自己飞回原地。 */
    if (kind === 'drone') {
      obj.hold.x = obj.x; obj.hold.z = obj.z;
      obj.goal = { x: obj.x, z: obj.z };
    }
    if (kind === 'def' && obj.kind === 'swarm') {
      App.interceptors.forEach(function (it) {
        if (it.hive === obj) { it.x += dx; it.z += dz; }
      });
    }
  }

  /* 地形里的阵地是从 App.sc.targets / sc.defenses 生成的，所以每次重建前
     必须先把编辑器改过的 App.targets / App.defenses 写回场景对象，
     否则会出现「目标挪了、围墙还站在原地」。 */
  function syncSceneLayout() {
    if (!App.sc) return;
    App.sc.targets = App.targets.map(function (t) { return { kind: t.kind, x: t.x, z: t.z }; });
    App.sc.defenses = App.defenses.map(function (d) { return { kind: d.kind, x: d.x, z: d.z, n: d.n || 0 }; });
  }

  function rebuildTerrain() {
    if (!TERRAIN.forScenario) return;
    syncSceneLayout();
    if (TERRAIN.clearCache) TERRAIN.clearCache();
    App.terrain = TERRAIN.forScenario(App.sc);
  }

  function editHit(px, py) {
    var best = null, bd = 20;
    /* 无人机优先：它最容易被别人的阵地框盖住，而且「点一下选中自己放的那架」是
       编辑里最常做的动作。命中半径按屏幕像素算，缩放后手感一致。 */
    App.drones.forEach(function (d) {
      if (!d.alive) return;
      var dd = dist(px, py, sx(d.x), sz(d.z)) - 14;
      if (dd < bd) { bd = dd; best = { kind: 'drone', obj: d }; }
    });
    App.targets.forEach(function (t) {
      var s = siteOf('target', t);
      var r = s ? Math.max(s.w || 0, s.d || 0) * 0.5 * App.cam.ppm : 12;
      var dd = dist(px, py, sx(t.x), sz(t.z)) - Math.min(r, 26);
      if (dd < bd) { bd = dd; best = { kind: 'target', obj: t }; }
    });
    App.defenses.forEach(function (d) {
      var dd = dist(px, py, sx(d.x), sz(d.z)) - 12;
      if (dd < bd) { bd = dd; best = { kind: 'def', obj: d }; }
    });
    return best;
  }

  function editSelObj() {
    if (!App.editSel) return null;
    var list = App.editSel.kind === 'target' ? App.targets
      : (App.editSel.kind === 'drone' ? App.drones : App.defenses);
    for (var i = 0; i < list.length; i++) if (list[i].id === App.editSel.id) return list[i];
    return null;
  }

  function selectEdit(kind, obj) {
    App.editSel = obj ? { kind: kind, id: obj.id } : null;
    App.arm = null;
    renderLayout();
  }

  /* 校验：与实验室 world.js 的 validateScenario 同一套码。
   * E = 错误（判据要求 0 个），W = 警告（可以带着跑）。 */
  function validateLayout() {
    var out = [];
    var F = FIELD, m = 8;
    function inField(x, z) {
      return x >= F.minX + m && x <= F.maxX - m && z >= F.minZ + m && z <= F.maxZ - m;
    }
    if (App.drones.length > 48) out.push({ code: 'E101', level: 'err', msg: '蜂群超过 48 架' });
    if (App.drones.length < 1) out.push({ code: 'E102', level: 'err', msg: '至少要有一架无人机' });

    App.targets.forEach(function (t) {
      if (!inField(t.x, t.z)) out.push({ code: 'E103', level: 'err', msg: t.name + ' ' + t.id + ' 越出场地' });
    });
    for (var i = 0; i < App.targets.length; i++) {
      for (var j = i + 1; j < App.targets.length; j++) {
        var a = App.targets[i], b = App.targets[j];
        var need = (Math.max(a.w, a.d) + Math.max(b.w, b.d)) / 2;
        if (dist(a.x, a.z, b.x, b.z) < need) {
          out.push({ code: 'E104', level: 'err', msg: a.name + ' 与 ' + b.name + ' 重叠' });
        }
      }
    }
    App.defenses.forEach(function (d) {
      if (!inField(d.x, d.z)) out.push({ code: 'E105', level: 'err', msg: d.name + ' ' + d.id + ' 越出场地' });
    });
    App.waypoints.forEach(function (w) {
      if (!inField(w.x, w.z)) out.push({ code: 'E106', level: 'err', msg: '航点 ' + w.id + ' 越出场地' });
    });
    for (var p = 0; p < App.defenses.length; p++) {
      for (var q = p + 1; q < App.defenses.length; q++) {
        var x = App.defenses[p], y = App.defenses[q];
        if (dist(x.x, x.z, y.x, y.z) < 10) {
          out.push({ code: 'W101', level: 'warn', msg: x.name + ' 与 ' + y.name + ' 靠太近（< 10 m）' });
        }
      }
    }
    if (!App.targets.length) out.push({ code: 'W102', level: 'warn', msg: '没有目标，打不起来' });
    /* 点数：这条是互动版自己的规矩（实验室本体没有点数概念）。
       超了不是「警告」是「错误」—— 预算就是硬边界，不然约束等于没有。
       两本账分开报：混成一条的话，学生看不出是「飞机买多了」还是「阵地摆多了」。 */
    var used = layoutCost(), cap = pools();
    if (used.atk > cap.atk) {
      out.push({ code: 'E107', level: 'err', msg: '进攻点数 ' + used.atk + ' / ' + cap.atk + '，超 ' + (used.atk - cap.atk) + ' 点' });
    }
    if (used.def > cap.def) {
      out.push({ code: 'E108', level: 'err', msg: '防守点数 ' + used.def + ' / ' + cap.def + '，超 ' + (used.def - cap.def) + ' 点' });
    }
    return out;
  }

  function layoutErrors() {
    return validateLayout().filter(function (e) { return e.level === 'err'; });
  }

  /* 放一架无人机。和 addSite 一样受点数约束，但不碰地形 ——
     飞机不在地形里，它是活动单位。 */
  function addDrone(type, x, z) {
    if (!isEditable()) return null;
    var cost = costOf(type);
    var used = layoutCost().atk, cap = pools().atk;
    if (used + cost > cap) {
      toast('进攻点数不够（' + used + ' / ' + cap + '，这架要 ' + cost + ' 点）');
      logLine('E107 进攻点数不足 · 还差 ' + (used + cost - cap) + ' 点', 'warn');
      return null;
    }
    var m = 14;
    x = clamp(x, FIELD.minX + m, FIELD.maxX - m);
    z = clamp(z, FIELD.minZ + m, FIELD.maxZ - m);
    /* 编号沿用该机型已有的最大号 +1，删掉中间某架也不会撞号 */
    var seq = 0;
    App.drones.forEach(function (d) {
      if (d.type !== type) return;
      var n = Number(String(d.id).slice(1)) || 0;
      if (n > seq) seq = n;
    });
    var o = makeDrone(type, seq + 1, x, z);
    App.drones.push(o);
    App.editSel = { kind: 'drone', id: o.id };
    renderLayout();
    logLine('加 ' + (C.drone[type] ? C.drone[type].name : type) + ' · ' + o.id +
      ' @ (' + fmt(o.x, 0) + ', ' + fmt(o.z, 0) + ')', 'good');
    return o;
  }

  function addSite(kind, type, x, z) {
    if (!isEditable()) return null;
    if (kind === 'drone') return addDrone(type, x, z);
    var m = 14;
    x = clamp(x, FIELD.minX + m, FIELD.maxX - m);
    z = clamp(z, FIELD.minZ + m, FIELD.maxZ - m);
    var cost = costOf(type);
    if (kind === 'def') {
      var used = layoutCost().def, cap = pools().def;
      if (used + cost > cap) {
        toast('防守点数不够（' + used + ' / ' + cap + '，这台要 ' + cost + ' 点）');
        logLine('E108 防守点数不足 · 还差 ' + (used + cost - cap) + ' 点', 'warn');
        return null;
      }
    }
    var o = null;
    if (kind === 'target') {
      var spec = (SWD.TARGET_KINDS && SWD.TARGET_KINDS[type]) || { name: type, hp: 1, w: 10, d: 8 };
      o = {
        id: 'T' + (App.targets.length + 1), kind: type, name: spec.name || type,
        x: x, z: z, hp: spec.hp || 1, hpMax: spec.hp || 1,
        w: spec.w || 10, d: spec.d || 8, speed: spec.speed || 0,
        path: null, pathI: 0, destroyed: false, found: true
      };
      App.targets.push(o);
    } else {
      var ds = (SWD.DEF_KINDS && SWD.DEF_KINDS[type]) || { name: type, r: 4 };
      o = { id: 'D' + (App.defenses.length + 1), kind: type, name: ds.name || type, x: x, z: z, r: ds.r || 4, cd: 0, ammo: 0, inFlight: 0, n: 0 };
      if (type === 'sam') o.ammo = (C.sam && C.sam.ammo) || 12;
      if (type === 'swarm') {
        o.n = 8;
        for (var i = 0; i < o.n; i++) {
          var a = (i / o.n) * Math.PI * 2;
          App.interceptors.push({ x: x + Math.cos(a) * 10, z: z + Math.sin(a) * 10, vx: 0, vz: 0, alive: true, hive: o });
        }
      }
      App.defenses.push(o);
    }
    rebuildTerrain();
    App.editSel = { kind: kind, id: o.id };
    renderLayout();
    logLine('加 ' + o.name + ' · ' + o.id + ' @ (' + fmt(o.x, 0) + ', ' + fmt(o.z, 0) + ')', 'good');
    return o;
  }

  function removeSel() {
    var o = editSelObj();
    if (!o || !isEditable()) { toast('先在地图上点一个目标、防御或无人机'); return false; }
    var kind = App.editSel.kind;
    if (kind === 'target') {
      App.targets = App.targets.filter(function (t) { return t !== o; });
      App.attacks = App.attacks.filter(function (a) { return a.targetId !== o.id; });
    } else if (kind === 'drone') {
      /* 只从「起飞序列」里拿掉。已经飞出去的战损不在这里处理 —— 编辑态本来不跑物理。 */
      App.drones = App.drones.filter(function (d) { return d !== o; });
      App.sel = App.sel.filter(function (d) { return d !== o; });
    } else {
      App.defenses = App.defenses.filter(function (d) { return d !== o; });
      App.interceptors = App.interceptors.filter(function (it) { return it.hive !== o; });
    }
    App.editSel = null;
    if (kind !== 'drone') rebuildTerrain();
    renderLayout();
    renderAttacks();
    renderSelect();
    logLine('删除 ' + (o.name || o.id) + ' · ' + o.id, 'bad');
    return true;
  }

  function serializeLayout() {
    return {
      targets: App.targets.map(function (t) { return { kind: t.kind, x: Math.round(t.x), z: Math.round(t.z) }; }),
      defenses: App.defenses.map(function (d) { return { kind: d.kind, x: Math.round(d.x), z: Math.round(d.z), n: d.n || 0 }; }),
      drones: App.drones.filter(function (d) { return d.alive; })
        .map(function (d) { return { type: d.type, x: Math.round(d.x), z: Math.round(d.z) }; })
    };
  }

  function saveLayout() {
    try {
      root.localStorage.setItem(LAYOUT_KEY, JSON.stringify(serializeLayout()));
      toast('布局已保存');
      logLine('保存布局 · ' + App.targets.length + ' 目标 / ' + App.defenses.length + ' 防御', 'good');
    } catch (e) {
      toast('这个浏览器不让存（file:// 常见），先自己截图记下来');
    }
  }

  function readSavedLayout() {
    try {
      var raw = root.localStorage.getItem(LAYOUT_KEY);
      /* v1.3.0 关卡重排：沙盘从 08 挪到 11，存档 key 跟着从 sim.layout.s08 变成 s11。
         学生机器上可能还躺着旧 key 里的布局 —— 读不到新 key 时回退读一次旧的，
         读到就顺手续写进新 key，免得「我明明存过，一打开又变回出厂布局」。 */
      if (!raw) {
        var oldRaw = root.localStorage.getItem('sim.layout.s08');
        if (oldRaw) {
          root.localStorage.setItem(LAYOUT_KEY, oldRaw);
          raw = oldRaw;
          logLine('布局存档已从旧编号 (s08) 迁移到 s11', 'good');
        }
      }
      if (!raw) return null;
      var p = JSON.parse(raw);
      if (!p || !p.targets || !p.defenses) return null;
      return p;
    } catch (e) { return null; }
  }

  function applyLayout(data) {
    if (!data || !isEditable()) return false;
    App.sc.targets = (data.targets || []).map(function (t) { return { kind: t.kind, x: t.x, z: t.z }; });
    App.sc.defenses = (data.defenses || []).map(function (d) { return { kind: d.kind, x: d.x, z: d.z, n: d.n || 0 }; });
    buildTargetsDefs();
    /* 机型表：布局里有就用布局的（这才是「我自己编的编成」），没有就保留当前布阵 */
    if (data.drones && data.drones.length) {
      var seq = {};
      App.drones = [];
      data.drones.forEach(function (dd) {
        if (['R', 'A', 'D', 'L', 'M'].indexOf(dd.type) < 0) return;
        seq[dd.type] = (seq[dd.type] || 0) + 1;
        App.drones.push(makeDrone(dd.type, seq[dd.type], dd.x, dd.z));
      });
    }
    rebuildTerrain();
    App.editSel = null;
    renderLayout();
    renderSelect();
    return true;
  }

  function resetLayout() {
    if (!isEditable()) return;
    try { root.localStorage.removeItem(LAYOUT_KEY); } catch (e) { /* 没存过就算了 */ }
    var sc = App.sc;
    if (sc._orig) {
      sc.targets = sc._orig.targets.map(function (t) { return { kind: t.kind, x: t.x, z: t.z }; });
      sc.defenses = sc._orig.defenses.map(function (d) { return { kind: d.kind, x: d.x, z: d.z, n: d.n || 0 }; });
    }
    App.mode = 'edit';
    loadScenario(sc.id);
    toast('已还原默认布局 · 回到编辑');
  }

  function renderLayout() {
    var panel = $('panel-layout');
    if (!panel) return;
    if (!isEditable()) { panel.setAttribute('hidden', ''); return; }
    panel.removeAttribute('hidden');
    panel.classList.toggle('playing', App.mode === 'play');
    panel.classList.toggle('editing', App.mode !== 'play');
    var mb = $('lay-mode');
    if (mb) {
      Array.prototype.forEach.call(mb.querySelectorAll('button[data-mode]'), function (b) {
        b.classList.toggle('on', b.getAttribute('data-mode') === App.mode);
      });
    }
    var pn = $('lay-play-note');
    if (pn) { if (App.mode === 'play') pn.removeAttribute('hidden'); else pn.setAttribute('hidden', ''); }

    /* 调色板：每次重建，状态简单（十几个按钮，不值得做增量） */
    [['lay-drones', 'drone', dronePalette()],
      ['lay-targets', 'target', SWD.TARGET_KINDS],
      ['lay-defs', 'def', SWD.DEF_KINDS]].forEach(function (g) {
      var host = $(g[0]);
      if (!host) return;
      host.textContent = '';
      var kinds = g[2] || {};
      Object.keys(kinds).forEach(function (k) {
        var meta = kinds[k] || {};
        var label = meta.short || meta.name || k;
        if (g[1] === 'drone') label = meta.short + ' · ' + meta.cost;
        else {
          var c = ((SWD.COST || {})[k]) || 0;
          label = (meta.name || k) + ' · ' + c;
        }
        var b = mk('button', 'btn btn-sm', label);
        b.setAttribute('data-lay', g[1] + ':' + k);
        b.title = meta.note || '';
        if (App.arm && App.arm.kind === g[1] && App.arm.type === k) b.classList.add('on');
        b.addEventListener('click', function () {
          if (App.arm && App.arm.kind === g[1] && App.arm.type === k) App.arm = null;
          else App.arm = { kind: g[1], type: k };
          renderLayout();
        });
        host.appendChild(b);
      });
    });

    /* 点数条：两本账分开记 —— 进攻那本满了不影响防守那本，这正是「各记各的」 */
    var bud = $('lay-budget');
    if (bud) {
      var used = layoutCost(), cap = pools();
      [['lay-budget-atk', used.atk, cap.atk], ['lay-budget-def', used.def, cap.def]].forEach(function (row) {
        var el = $(row[0]);
        if (!el) return;
        var rest = row[2] - row[1];
        var v = el.querySelector('.lb-v');
        if (v) {
          v.textContent = row[1] + ' / ' + row[2] +
            (rest < 0 ? '（超 ' + (-rest) + '）' : '（余 ' + rest + '）');
        }
        el.classList.toggle('over', rest < 0);
        el.classList.toggle('full', rest === 0);
      });
    }

    var del = $('btn-lay-del');
    if (del) del.disabled = !App.editSel;

    var list = $('lay-problems');
    var empty = $('lay-empty');
    if (list) {
      var probs = validateLayout();
      list.textContent = '';
      if (!probs.length) {
        var ok = mk('li', 'lay-problem ok', '布局合法 · 错误 0 / 警告 0');
        list.appendChild(ok);
      } else {
        probs.forEach(function (p) {
          var li = mk('li', 'lay-problem' + (p.level === 'err' ? ' err' : ''));
          li.appendChild(mk('span', 'lay-code', p.code));
          li.appendChild(mk('span', 'lay-msg', p.msg));
          list.appendChild(li);
        });
      }
      if (empty) {
        if (App.arm) {
          var armName = App.arm.kind === 'target' ? '目标'
            : (App.arm.kind === 'drone' ? '无人机' : '防御');
          empty.removeAttribute('hidden');
          empty.textContent = '已选中「' + armName + ' · ' + App.arm.type + '」—— 点地图落一个，Esc 取消。';
        } else {
          empty.removeAttribute('hidden');
          empty.textContent = '点上面一个按钮，再点地图就落一个（无人机记进攻点数、防御记防守点数、目标不占点数）；' +
            '拖动地图上的东西可移动，Delete 删除选中。';
        }
      }
    }
  }

  function stepDrones(dt) {
    var B = C.boids || {}, F = C.form || {};
    /* 单机（solo）不参与编队：不算锚点、不占槽位、不受 boids 拉扯，
       否则它刚飞出去就会被队形力拽回来 —— 这就是「没法单独控制一台」的根因。 */
    var base = aliveDrones().filter(function (d) { return d.linkOn && !d.solo; });
    var anchor = anchorOf(base);
    var leader = leaderOf(base);
    var heading = 0;

    if (leader) {
      var g = leader.goal;
      var dir = norm(g.x - anchor.x, g.z - anchor.z);
      if (dir.x || dir.z) heading = Math.atan2(dir.z, dir.x);
    }
    assignSlots(base, anchor, heading);

    var W = App.weights;
    var formErrSum = 0, formErrN = 0;

    App.drones.forEach(function (d) {
      if (!d.alive) return;

      var spec = (C.drone && C.drone[d.type]) || C.drone.R;
      var vMax = spec.vMax * d.motorScale;
      var aMax = spec.aMax;
      var vx = 0, vz = 0;

      /* 0) 被干扰压住的机子：失控 = 什么都不响应。
         指令层、boids、编队槽位全部不生效，只剩惯性和 GPS 抖动 ——
         它会按最后的方向飘出去，飘到干扰圈外才恢复。飘不出就等着记账。 */
      if (d.ctrlLost) {
        var nz = d.gpsNoise || 0;
        d.vx = d.vx * 0.999 + App.rng.range(-1, 1) * nz * 0.05;
        d.vz = d.vz * 0.999 + App.rng.range(-1, 1) * nz * 0.05;
        var spc = len(d.vx, d.vz);
        var cap = vMax * 0.55;
        if (spc > cap) { d.vx = d.vx / spc * cap; d.vz = d.vz / spc * cap; }
        d.x = clamp(d.x + d.vx * dt, FIELD.minX + 4, FIELD.maxX - 4);
        d.z = clamp(d.z + d.vz * dt, FIELD.minZ + 4, FIELD.maxZ - 4);
        if (len(d.vx, d.vz) > 0.8) d.hd = Math.atan2(d.vz, d.vx);
        var dr0 = (spec.drain || 0.2) + (spec.drainV || 0) * len(d.vx, d.vz);
        d.battery = Math.max(0, d.battery - dr0 * dt);
        return;
      }

      /* 1) 指令层 */
      if (d.state === 'attack' && d.targetId) {
        var tg = targetById(d.targetId);
        if (tg && !tg.destroyed) {
          if (d.type === 'M') {
            /* 导弹型不上前：它要停在 standoff 圈上，远了压上去、近了往回退。
               这条「站着打」就是它和攻击型的全部区别 —— 冲上去它就只是架普通攻击机。 */
            var so = (C.missile && C.missile.standoff) || 200;
            var mdx = d.x - tg.x, mdz = d.z - tg.z;
            var mds = Math.sqrt(mdx * mdx + mdz * mdz) || 1;
            var spx = tg.x + mdx / mds * so, spz = tg.z + mdz / mds * so;
            /* 站在圈上时别抖：距离差 20 m 以内就当站好了 */
            if (Math.abs(mds - so) > 20) {
              var cmM = SIM.seekVel(d.x, d.z, spx, spz, vMax, 5);
              vx += cmM.x; vz += cmM.z;
            }
          } else {
            var cmd = SIM.seekVel(d.x, d.z, tg.x, tg.z, vMax * ((C.attack && C.attack.boost) || 1.2), 4);
            vx += cmd.x; vz += cmd.z;
          }
        }
      } else if (d.state === 'move' || d.state === 'rtb') {
        var cm2 = SIM.seekVel(d.x, d.z, d.goal.x, d.goal.z, vMax, 15);
        vx += cm2.x; vz += cm2.z;
        if (W.wForm > 0 && d.linkOn) {
          var off = norm(d.slot.x - anchor.x, d.slot.z - anchor.z);
          var od = dist(anchor.x, anchor.z, d.slot.x, d.slot.z);
          vx += off.x * od * 0.12; vz += off.z * od * 0.12;
        }
      } else {
        var cm3 = SIM.seekVel(d.x, d.z, d.hold.x, d.hold.z, vMax * 0.6, 4);
        vx += cm3.x; vz += cm3.z;
      }

      /* 2) boids 三力（只对在网、且没脱离编队的机生效） */
      if (d.linkOn && !d.solo) {
        var sepX = 0, sepZ = 0, aliX = 0, aliZ = 0, cohX = 0, cohZ = 0;
        var sepN = 0, aliN = 0, cohN = 0;
        base.forEach(function (o) {
          if (o === d) return;
          var dd = dist(d.x, d.z, o.x, o.z);
          if (dd > (B.neighborR || 30)) return;
          cohX += o.x; cohZ += o.z; cohN++;
          if (dd < (B.sepR || 8) && dd > 1e-6) {
            sepX += (d.x - o.x) / dd; sepZ += (d.z - o.z) / dd; sepN++;
          }
          if (dd > 1e-6) { aliX += o.vx; aliZ += o.vz; aliN++; }
        });
        if (sepN) { vx += sepX / sepN * vMax * W.wSep * 0.9; vz += sepZ / sepN * vMax * W.wSep * 0.9; }
        if (aliN) { vx += aliX / aliN * W.wAli * 0.5; vz += aliZ / aliN * W.wAli * 0.5; }
        if (cohN) {
          var ck = clamp01(dist(d.x, d.z, cohX / cohN, cohZ / cohN) / (B.neighborR || 30)) * W.wCoh * 0.5;
          var cd = norm(cohX / cohN - d.x, cohZ / cohN - d.z);
          vx += cd.x * vMax * ck; vz += cd.z * vMax * ck;
        }
        /* 3) 编队槽位 */
        var fs = SIM.seekVel(d.x, d.z, d.slot.x, d.slot.z, vMax * W.wForm * 0.55, 8);
        vx += fs.x; vz += fs.z;
      }

      /* 4) 限幅 + 一阶惯性 */
      var sp = len(vx, vz);
      if (sp > vMax) { vx = vx / sp * vMax; vz = vz / sp * vMax; }
      var ax = vx - d.vx, az = vz - d.vz;
      var al = len(ax, az), aLim = aMax * dt;
      if (al > aLim) { ax = ax / al * aLim; az = az / al * aLim; }
      d.vx += ax; d.vz += az;
      d.x += d.vx * dt;
      d.z += d.vz * dt;
      /* 航向：机体符号要跟着转（三角尖端 = 攻击机指向） */
      if (len(d.vx, d.vz) > 0.8) d.hd = Math.atan2(d.vz, d.vx);

      /* 电量 */
      var drain = (spec.drain || 0.2) + (spec.drainV || 0) * len(d.vx, d.vz);
      d.battery = Math.max(0, d.battery - drain * dt);

      /* 队形误差（只算在网、且在编队的机） */
      if (d.linkOn && !d.solo) {
        formErrSum += dist(d.x, d.z, d.slot.x, d.slot.z);
        formErrN++;
      }
    });

    App.formErr = formErrN ? formErrSum / formErrN : 0;

    /* 相撞 */
    var rr = 2 * ((C.drone && C.drone.R && C.drone.R.r) || 0.6);
    var al2 = aliveDrones();
    for (var i = 0; i < al2.length; i++) {
      for (var j = i + 1; j < al2.length; j++) {
        if (dist(al2[i].x, al2[i].z, al2[j].x, al2[j].z) < rr) App.collisions = (App.collisions || 0) + 1;
      }
    }
  }

  function targetById(id) {
    for (var i = 0; i < App.targets.length; i++) if (App.targets[i].id === id) return App.targets[i];
    return null;
  }

  /* ---------------------------------------------------------- 链路 / 干扰 */
  function stepLinks(dt) {
    var al = aliveDrones();
    var pts = al.map(function (d) { return { x: d.x, z: d.z }; });
    /* 中继机不进 jammed 表 —— 它自己免疫干扰；另外「被中继覆盖住的机子」
       也不算断链，它们是借着中继机把话传出去的（ctrlLost 才是真的断了）。
       中继机要是也被压住，「用中继对抗干扰」这条战术就不成立。 */
    var jammed = al.map(function (d) { return !!d.ctrlLost; });
    var linkR = (C.comms && C.comms.linkR) || 80;
    /* 每架机自己的「转发半径」：中继机 170 m，其余机等于普通链路半径。
       一条链路只要有一头是中继机，就按更长的那个半径算 —— 这就是「接力」。*/
    var radii = al.map(function (d) {
      var rr = relaySpec(d.type).relayR;
      return Math.max(linkR, rr || 0);
    });
    var res = SIM.linkComponents(pts, linkR * (App.linkScale || 1), jammed, { radii: radii });

    al.forEach(function (d, i) {
      var on = res.inNet[i];
      if (on) {
        d.lostT = 0;
        if (!d.linkOn) {
          d.linkOn = true;
          logLine(d.id + ' 归队 · 自动继承任务', 'good');
        }
      } else {
        d.linkOn = false;
        d.lostT += dt;
        /* 攻击机是「单程弹」：一旦进入起爆航路就不返航。
           不放这条豁免，打远处的目标（比如 s11 里自己摆到 200 m 外的指挥所）
           会先失联、10 s 后自动掉头回家 —— 表现出来就是「摆了目标却打不着」。*/
        var committed = (d.state === 'attack');
        if (d.lostT >= ((C.comms && C.comms.lostHold) || 10) && d.state !== 'rtb' && !committed) {
          d.state = 'rtb';
          d.goal = { x: App.home.x, z: App.home.z };
          d.targetId = null;
          logLine(d.id + ' 失联 ' + fmt(d.lostT, 0) + 's · 自动返航', 'warn');
        }
      }
    });

    App.linkPct = res.linkPct;
    App.lostCount = res.lost.length;
    /* 全程最低链路完整率：s07 信号中继的判据靠它（只看「现在」会漏掉中途被剪断的那一下） */
    if (App.minLink == null || res.linkPct < App.minLink) App.minLink = res.linkPct;
  }

  /* 机型参数里跟链路有关的两个数：转发半径、是否免疫干扰。
     中继型是课件侧新增的第四种机型，只有 CONFIG.drone.L 里写了这两个字段，
     其余机型取到 { 0, false } —— 所以这段对老机型是零影响的。 */
  function relaySpec(type) {
    var spec = (C.drone && C.drone[type]) || {};
    return { relayR: spec.relayR || 0, immune: !!spec.immuneJam };
  }

  /* ---------------------------------------------------------- 雷达制导 */
  /* s09「先拔眼」的机制开关：雷达站自己不发射，它只给每一台防空单元提供制导。
     所以雷达活着 → SAM 的交战圈 ×1.3、命中 +0.12；雷达一炸立刻回落。
     为什么用乘法写在函数里、而不是把数字写进 data.js：
     同一个 SAM 在 s05 和 s09 里必须长得一样，区别只能是「场上有没有那台雷达」。 */
  function radarAlive() {
    return App.targets.some(function (t) { return t.kind === 'radar' && !t.destroyed; });
  }
  function samEngageR(u) {
    var base = (C.sam && C.sam.engageR) || 110;
    return (u && u.kind === 'sam' && radarAlive()) ? base * 1.3 : base;
  }
  /* 跟踪圈也得跟着放大：否则制导状态下交战圈（143）会画到跟踪圈（135）外面，
     看起来像「开火圈比看得见的圈还大」—— 那不是教学点，那是画错了。 */
  function samRadarR(u) {
    var base = (C.sam && C.sam.radarR) || 135;
    return (u && u.kind === 'sam' && radarAlive()) ? base * 1.3 : base;
  }
  function samPk(u) {
    var base = (C.sam && C.sam.pk) || 0.8;
    return (u && u.kind === 'sam' && radarAlive()) ? Math.min(0.98, base + 0.12) : base;
  }
  /* 战损按机型记账：s08 的判据要看「攻击机还剩几架」，
     光有总数说不出「损失的是诱饵还是攻击机」。 */
  function noteLoss(type) {
    if (!App.lossBy) App.lossBy = { R: 0, A: 0, D: 0, L: 0 };
    if (type && App.lossBy[type] != null) App.lossBy[type]++;
  }

  /* 一架机子退出战场。干扰致死、被防空打掉、拦截机撞掉都走这里，
     保证 losses 只加一次、日志只写一条。
     reason 只喂对抗计分（'sam' / 'swarm' / 'jam'），不改变任何物理结果 ——
     同一个死法在 s01 和第 s11 里应该长得一模一样。 */
  function killDrone(d, msg, reason) {
    if (!d || !d.alive) return;
    /* 落点先记下来：飞机从 aliveDrones() 里消失之后，画面上唯一的证据就是这个标记。
       没有它，被干扰 8 秒判死的那架看起来就是「凭空不见了」。 */
    App.wrecks.push({ id: d.id, type: d.type, x: d.x, z: d.z, t: App.t, cause: reason || 'crash' });
    if (App.wrecks.length > 80) App.wrecks.shift();
    d.alive = false;
    d.linkOn = false;
    d.ctrlLost = false;
    App.losses++;
    noteLoss(d.type);
    if (msg) logLine(msg, 'bad');
    if (reason) scoreKill(d, reason);
  }

  /* ---------------------------------------------------------- 对抗计分 */
  /* 比分只记「谁做了什么」，不做期末加成：实时数字与结束数字永远一致，
     学生不会看到「刚才 120，结算变 200」这种说不清的变化。
     每一条 +N 都同时写进日志 —— 学生复盘时靠日志对账，而不是靠记忆。 */
  function duelCfg() { return (App.sc && App.sc.duel) || null; }

  function duelAdd(side, pts, label) {
    var D = App.duel;
    if (!D || D.over || !pts) return;
    if (side === 'atk') D.atk += pts; else D.def += pts;
    D.events.push({ side: side, pts: pts, label: label, t: App.t });
    if (D.events.length > 40) D.events.shift();
    logLine((side === 'atk' ? '攻方 +' : '守方 +') + pts + ' · ' + label,
      side === 'atk' ? 'good' : 'warn');
    renderScore();
  }

  function scoreKill(d, reason) {
    var cfg = duelCfg();
    var D = App.duel;
    if (!cfg || !D || !d) return;
    var pts = (cfg.def && cfg.def[d.type]) || 0;
    if (reason === 'jam') pts += (cfg.def && cfg.def.jam) || 0;
    D.kills++;
    if (reason === 'jam') D.jamKills++;
    if (!pts) return;
    var why = reason === 'jam'
      ? ('干扰 ' + d.id + ' 到失效')
      : (reason === 'sam' ? ('防空击落 ' + d.id) : ('拦截蜂群撞掉 ' + d.id));
    duelAdd('def', pts, why);
  }

  function scoreTarget(t) {
    var cfg = duelCfg();
    if (!cfg || !t) return;
    var pts = (cfg.atk && cfg.atk[t.kind]) || 0;
    if (pts) duelAdd('atk', pts, '摧毁' + (t.name || '') + ' ' + t.id);
  }

  function stepJam(dt) {
    var jamR = (C.jam && C.jam.r) || 60;
    var gpsMax = (C.jam && C.jam.gpsMax) || 8;
    var killT = (C.jam && C.jam.ctrlKill) || 8;
    var jams = App.defenses.filter(function (d) { return d.kind === 'jam'; });
    /* 能当基站用的机子：中继型。它自己免疫干扰，所以只要它在圈里，
       圈内的机子就还有一条路可以传出去 —— 这就是「中继对抗干扰」。 */
    var relays = aliveDrones().filter(function (d) { return relaySpec(d.type).relayR > 0; });

    aliveDrones().forEach(function (d) {
      var spec = relaySpec(d.type);
      var inJam = false;
      if (!spec.immune) {
        for (var i = 0; i < jams.length; i++) {
          if (dist(d.x, d.z, jams[i].x, jams[i].z) <= jamR) { inJam = true; break; }
        }
      }
      d.jammed = inJam;
      if (inJam) d.gpsNoise = gpsMax;
      else if (!d.ctrlLost) d.gpsNoise = 0;

      /* 圈里有中继机撑着吗？（不含自己） */
      var covered = false;
      if (inJam) {
        for (var k = 0; k < relays.length; k++) {
          var rl = relays[k];
          if (rl === d) continue;
          if (dist(d.x, d.z, rl.x, rl.z) <= (relaySpec(rl.type).relayR || 0)) { covered = true; break; }
        }
      }

      /* 立刻失控：进圈就压住，不掷骰子、不延迟。
         原来那套「按概率丢包 1 秒」太温和 —— 学生只会看到链路百分比掉一点，
         看不到「这架飞机现在不听我的了」。 */
      d.ctrlLost = inJam && !spec.immune && !covered;
      if (d.ctrlLost) {
        d.ctrlT = (d.ctrlT || 0) + dt;
        /* 失控且一直没联通：超过 ctrlKill 秒就按战损记账。
           不是「飞丢了」，是掉下来了 —— 所以它进 losses，不进 lostCount。 */
        if (d.ctrlT >= killT) {
          killDrone(d, 'A105 ' + d.id + ' 被干扰 ' + fmt(killT, 0) + 's 未联通 · 判定战损', 'jam');
        }
      } else {
        d.ctrlT = 0;
      }
    });

    App.jammedCount = aliveDrones().filter(function (d) { return d.jammed; }).length;
    App.ctrlLostCount = aliveDrones().filter(function (d) { return d.ctrlLost; }).length;
  }

  /* ------------------------------------------------------------ 特效池 */
  /* 这块画布不许渐变、不许发光，所以「特效」只有三样可用：同心圈、放射刻线、虚线。
     按年龄把圈推大、把刻线拉长、把虚线拉疏，就是全部的表现力。
     颜色仍然是语义色（bad = 打击/命中，ink3 = 未命中/余波），不新增色相。 */
  function pushFx(kind, x, z, dur, extra) {
    var f = { kind: kind, x: x, z: z, t: 0, dur: dur || 0.5 };
    if (extra) { for (var k in extra) f[k] = extra[k]; }
    App.fx.push(f);
    if (App.fx.length > 60) App.fx.shift();
    return f;
  }
  function stepFx(dt) {
    for (var i = App.fx.length - 1; i >= 0; i--) {
      var f = App.fx[i];
      f.t += dt;
      if (f.t >= f.dur) App.fx.splice(i, 1);
    }
  }
  function drawFx(ctx) {
    App.fx.forEach(function (f) {
      var p = clamp(f.t / f.dur, 0, 1);
      var px = sx(f.x), pz = sz(f.z);
      if (f.kind === 'launch') {
        /* 发射：两圈虚线往外推 + 四道斜刻线（发射架的烟） */
        circle(ctx, px, pz, 4 + p * 20, COL.bad, 1, [2, 4]);
        circle(ctx, px, pz, 2 + p * 11, COL.ink3, 0.8, [1, 3]);
        for (var i = 0; i < 4; i++) {
          var a = Math.PI / 4 + i * Math.PI / 2;
          var r0 = 5 + p * 12, r1 = r0 + 3 + p * 5;
          line(ctx, px + Math.cos(a) * r0, pz + Math.sin(a) * r0,
            px + Math.cos(a) * r1, pz + Math.sin(a) * r1, COL.bad, 1);
        }
      } else if (f.kind === 'impact') {
        /* 命中：双圈 + 八道放射刻线，中心先实点后散开 */
        var r1i = 3 + p * 16;
        circle(ctx, px, pz, r1i, COL.bad, 1.4);
        circle(ctx, px, pz, 1.5 + p * 9, COL.ink, 1, [1, 2]);
        for (var j = 0; j < 8; j++) {
          var b = j * Math.PI / 4 + Math.PI / 8;
          line(ctx, px + Math.cos(b) * (r1i + 1), pz + Math.sin(b) * (r1i + 1),
            px + Math.cos(b) * (r1i + 4 + p * 3), pz + Math.sin(b) * (r1i + 4 + p * 3), COL.bad, 1);
        }
        if (p < 0.45) disc(ctx, px, pz, 2.6 * (1 - p), COL.bad);
      } else if (f.kind === 'miss') {
        /* 未命中：虚线叉 + 两个字。不写这两个字，学生只会觉得「导弹坏了」 */
        if (p < 0.8) {
          cross(ctx, px, pz, 3 + p * 5, COL.ink3, 1);
          text(ctx, '未命中', px, pz - 10, { size: 8, color: COL.ink3, align: 'center' });
        }
      }
    });
  }

  /* ------------------------------------------------------------ 防空 */
  function stepDefense(dt) {
    var sam = C.sam || {};
    App.defenses.forEach(function (u) {
      if (u.kind !== 'sam') return;
      u.cd = Math.max(0, u.cd - dt);
      if (u.cd > 0 || u.ammo <= 0 || u.inFlight >= (sam.tracks || 2)) return;

      var best = null, bd = 1e9;
      var engageR = samEngageR(u);
      aliveDrones().forEach(function (d) {
        var dd = dist(d.x, d.z, u.x, u.z);
        if (dd > engageR) return;
        var sig = (C.drone[d.type] && C.drone[d.type].signature) || 1;
        var eff = dd / sig;
        if (eff < bd) { bd = eff; best = d; }
      });
      if (!best) return;

      u.ammo--;
      u.inFlight++;
      u.cd = sam.reload || 6;
      /* 提前量：打「到点时你在哪儿」。只取半个飞行时长，打机动目标不至于全空，
         也不会变成必中 —— 这是「略微加强」里最实的一档。 */
      var T = sam.flight || 1.5;
      var lead = sam.lead == null ? 0.55 : sam.lead;
      var ax = best.x + best.vx * T * lead;
      var az = best.z + best.vz * T * lead;
      App.missiles.push({
        x: u.x, z: u.z,
        tx: clamp(ax, FIELD.minX + 6, FIELD.maxX - 6),
        tz: clamp(az, FIELD.minZ + 6, FIELD.maxZ - 6),
        T: T,
        v: Math.max(24, dist(u.x, u.z, ax, az) / T),
        unit: u,
        locked: best.id,
        trail: [],
        dead: false
      });
      pushFx('launch', u.x, u.z, 0.5);
      logLine('A107 防空开火 · ' + u.id + ' 锁定 ' + best.id + (radarAlive() ? ' · 雷达制导' : ''), 'bad');
    });

    /* 导弹飞行 */
    for (var i = App.missiles.length - 1; i >= 0; i--) {
      var m = App.missiles[i];
      if (m.kind === 'agm') continue;
      m.T -= dt;
      var dir = norm(m.tx - m.x, m.tz - m.z);
      m.x += dir.x * m.v * dt;
      m.z += dir.z * m.v * dt;
      m.hd = Math.atan2(dir.x, dir.z);
      /* 尾迹只留最近 16 个点：画出来是一条由实到虚的线，长短本身就是「还有多远」 */
      m.trail.push({ x: m.x, z: m.z });
      if (m.trail.length > 16) m.trail.shift();
      if (m.T <= 0) {
        m.unit.inFlight = Math.max(0, m.unit.inFlight - 1);
        var hit = null, hd = 1e9;
        if (App.rng.chance(samPk(m.unit))) {
          aliveDrones().forEach(function (d) {
            var dd = dist(d.x, d.z, m.tx, m.tz);
            if (dd < hd) { hd = dd; hit = d; }
          });
        }
        if (hit && hd < 12) {
          hit.state = 'dead';
          /* 命中特效先落，再判战损：战损会把飞机从 aliveDrones() 里摘掉，
             而「这一发打中了」是导弹的结果，跟飞机还在不在无关。 */
          pushFx('impact', m.x, m.z, 0.6, { id: hit.id });
          killDrone(hit, 'A105 战损 · ' + hit.id + ' 被击落', 'sam');
        } else {
          pushFx('miss', m.x, m.z, 0.5);
        }
        App.missiles.splice(i, 1);
      }
    }
  }

  /* -------------------------------------------------------- 拦截蜂群 */
  function stepInterceptors(dt) {
    var ic = C.intercept || {};
    App.interceptors.forEach(function (b) {
      if (!b.alive) return;
      var best = null, bd = 1e9;
      aliveDrones().forEach(function (d) {
        var dd = dist(b.x, b.z, d.x, d.z);
        if (dd > (ic.chaseR || 100)) return;
        /* 按「距离 ÷ 特征」挑目标，和 SAM 完全一致：诱饵 signature 2 →
           同距离下有效距离减半，蜂群会先扑诱饵。原来只看纯距离，
           「诱饵特征 ×2」这条说明在拦截蜂群面前是假的。 */
        var sig = (C.drone[d.type] && C.drone[d.type].signature) || 1;
        var eff = dd / sig;
        if (eff < bd) { bd = eff; best = d; }
      });
      if (!best) return;
      var dir = norm(best.x - b.x, best.z - b.z);
      var vMax = ic.vMax || 18;
      b.vx += (dir.x * vMax - b.vx) * Math.min(1, dt * 3);
      b.vz += (dir.z * vMax - b.vz) * Math.min(1, dt * 3);
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      if (dist(b.x, b.z, best.x, best.z) < 2.5) {
        b.alive = false;
        best.state = 'dead';
        killDrone(best, 'A108 拦截蜂群撞击 · ' + best.id + ' 同归于尽', 'swarm');
      }
    });
    App.birds = App.interceptors.filter(function (b) { return b.alive; }).length;
  }

  /* ------------------------------------------------------ 目标与侦察 */
  function stepTargets(dt) {
    App.targets.forEach(function (t) {
      if (t.destroyed || !t.path || !t.path.length) return;
      var p = t.path[t.pathI % t.path.length];
      var dir = norm(p[0] - t.x, p[1] - t.z);
      var sp = t.speed || 8;
      t.x += dir.x * sp * dt;
      t.z += dir.z * sp * dt;
      if (dist(t.x, t.z, p[0], p[1]) < 3) t.pathI = (t.pathI + 1) % t.path.length;
    });

    /* R 机侦察扇：前向 fov，半径 sensorR */
    var spec = (C.drone && C.drone.R) || {};
    var sensorR = (spec.sensorR || 90) * (App.sensorScale || 1);
    var half = ((spec.fov || 140) * Math.PI / 180) / 2;

    aliveDrones().forEach(function (d) {
      if (d.type !== 'R' || !d.linkOn) return;
      var hd = Math.atan2(d.vz, d.vx);
      if (len(d.vx, d.vz) < 0.5) return;
      App.targets.forEach(function (t) {
        if (t.found || t.destroyed) return;
        var dd = dist(d.x, d.z, t.x, t.z);
        if (dd > sensorR) return;
        var ang = Math.atan2(t.z - d.z, t.x - d.x);
        var diff = Math.abs(((ang - hd + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diff <= half) {
          t.found = true;
          App.found++;
          logLine('发现目标 · ' + t.name + ' ' + t.id, 'good');
          var fc = duelCfg();
          duelAdd('atk', (fc && fc.atk && fc.atk.found) || 0, '先看见 ' + t.name);
        }
      });
    });
  }

  /* -------------------------------------------------------- 对抗时钟 */
  /* 三件事：走表、给守方发「活目标」分、判结束。
     结束只判一次 —— 结束后物理照跑（学生还能看飞机怎么飞），但比分冻结。 */
  function finishDuel(winner, why) {
    var D = App.duel;
    if (!D || D.over) return;
    D.over = true;
    D.winner = winner;
    D.why = why;
    var verdict = winner === 'atk' ? '进攻方胜' : '防守方胜';
    logLine('对抗结束 · ' + verdict + ' · ' + why + ' · 比分 ' + D.atk + ' : ' + D.def,
      winner === 'atk' ? 'good' : 'warn');
    toast(verdict + ' · ' + D.atk + ' : ' + D.def + '（' + why + '）');
    renderScore();
  }

  function stepDuel(dt) {
    var cfg = duelCfg();
    var D = App.duel;
    if (!cfg || !D || D.over) return;
    D.t += dt;

    /* 守方的按秒计分：还立着的目标每 holdEvery 秒送分。
       这一条让攻方必须快 —— 拖时间对守方有利，对攻方是纯亏。 */
    var every = (cfg.def && cfg.def.holdEvery) || 5;
    var per = (cfg.def && cfg.def.hold) || 0;
    D.holdT += dt;
    while (D.holdT >= every && !D.over) {
      D.holdT -= every;
      var standing = App.targets.filter(function (t) { return !t.destroyed; }).length;
      if (standing > 0 && per > 0) duelAdd('def', standing * per, standing + ' 个目标还立着');
    }
    if (D.over) return;

    var total = App.targets.length;
    var dead = App.targets.filter(function (t) { return t.destroyed; }).length;
    if (total > 0 && dead >= total) return finishDuel('atk', '目标全毁');
    if (aliveDrones().length === 0) return finishDuel('def', '机群全灭');
    if (D.t >= (cfg.duration || 180)) return finishDuel(D.atk > D.def ? 'atk' : 'def', '时间到');
  }

  /* -------------------------------------------------------- 攻击结算 */
  /* 命中结算：攻击机自爆、制导导弹命中都走这里。
     以前这段直接写在 stepAttack 里，加了第二种打击手段之后必须抽出来 ——
     哑弹计数、摧毁顺序（killOrder）、雷达被毁那行日志，两处口径一旦分家就会漂。 */
  function strikeTarget(tg, ord, isDud, who) {
    if (!tg) return false;
    if (isDud) {
      if (ord) ord.duds++;
      logLine('哑弹 · ' + who + ' 起爆未命中', 'warn');
      return false;
    }
    if (ord) ord.hits++;
    tg.hp--;
    logLine('命中 · ' + who + ' → ' + tg.name + ' HP ' + Math.max(0, tg.hp), 'good');
    if (tg.hp <= 0) {
      tg.destroyed = true;
      App.kills++;
      if (!App.killOrder) App.killOrder = [];
      App.killOrder.push(tg.kind);
      logLine('目标摧毁 · ' + tg.name + ' ' + tg.id, 'good');
      /* 雷达一灭，场上所有防空的「眼睛」就闭上了。把落差写成一行日志：
         学生分两次跑（先打指挥所 / 先拔雷达）时，这两行就是对比记录里的证据。 */
      if (tg.kind === 'radar') {
        var pkBase = (C.sam && C.sam.pk) || 0.8;
        var rBase = (C.sam && C.sam.engageR) || 110;
        logLine('A107 雷达站被毁 · 防空转入盲射：交战圈 ' + fmt(rBase * 1.3, 0) + '→' + fmt(rBase, 0) +
          ' m · 命中 ' + fmt(Math.min(0.98, pkBase + 0.12), 2) + '→' + fmt(pkBase, 2), 'warn');
      }
      scoreTarget(tg);
    }
    return true;
  }

  function ordOf(id) {
    if (!id) return null;
    for (var i = 0; i < App.attacks.length; i++) if (App.attacks[i].id === id) return App.attacks[i];
    return null;
  }

  function stepAttack(dt) {
    var detR = (C.attack && C.attack.detonateR) || 2.5;
    var dud = (C.attack && C.attack.dud) || 0.08;

    aliveDrones().forEach(function (d) {
      if (d.type !== 'A' || d.state !== 'attack' || !d.targetId) return;
      var tg = targetById(d.targetId);
      if (!tg || tg.destroyed) { d.state = 'standby'; d.hold = { x: d.x, z: d.z }; d.targetId = null; return; }
      if (dist(d.x, d.z, tg.x, tg.z) > detR) return;

      /* 起爆：8% 哑弹。攻击机是单程弹：这一架算损失，但不算守方战果 ——
         它是对着目标自己撞上去的，记到守方头上会让守方分数虚高。 */
      d.alive = false;
      d.state = 'dead';
      App.losses++;
      noteLoss(d.type);
      strikeTarget(tg, ordOf(d.atkId), App.rng.chance(dud), d.id);
      renderAttacks();
    });
  }

  /* ------------------------------------------------- 制导导弹（M 型） */
  /* 照射：只有侦察机能照，而且得在网、活着、贴到目标 laserR 以内。
     换成人话 —— 导弹的「眼睛」就是那架在目标头顶上转的侦察机。 */
  function laseOn(tg) {
    if (!tg || tg.destroyed) return [];
    var lr = (C.missile && C.missile.laserR) || 85;
    return aliveDrones().filter(function (d) {
      return d.type === 'R' && d.linkOn && !d.ctrlLost && dist(d.x, d.z, tg.x, tg.z) <= lr;
    });
  }

  /* 发射：M 型自己不发弹，得等有人照。没照射就只写一行日志，一发都不发 ——
     这条规则就是这一关的全部内容。 */
  function stepStandoff(dt) {
    var M = C.missile || {};
    var range = M.range || 320;
    var mcfg = C.drone.M || {};
    aliveDrones().forEach(function (d) {
      if (d.type !== 'M') return;
      d.launchT = Math.max(0, (d.launchT || 0) - dt);
      if (d.missilesLeft == null) d.missilesLeft = mcfg.missiles == null ? 3 : mcfg.missiles;
      /* 弹舱打空就转待机 —— 这一步必须排在「有没有照射」之前：
         不然没人照射时它会在上面那条 return 里卡住，永远挂着攻击态，
         右栏那条打击指令也就永远不结束。 */
      if (d.missilesLeft <= 0 && d.launchT <= 0 && d.state === 'attack') {
        d.state = 'standby';
        d.hold = { x: d.x, z: d.z };
        d.targetId = null;
        logLine('导弹机 ' + d.id + ' 弹舱打空 · 转待机', 'warn');
        return;
      }
      if (d.state !== 'attack' || !d.targetId) return;
      var tg = targetById(d.targetId);
      if (!tg || tg.destroyed) { d.state = 'standby'; d.hold = { x: d.x, z: d.z }; d.targetId = null; return; }

      var dd = dist(d.x, d.z, tg.x, tg.z);
      var las = laseOn(tg);
      if (!las.length) {
        if (!d.warnedLase) {
          d.warnedLase = true;
          logLine('M 型待机 · ' + d.id + ' 等不到照射，导弹不发（侦察机要贴到目标 ' +
            fmt(M.laserR || 85, 0) + ' m 内）', 'warn');
        }
        return;
      }
      d.warnedLase = false;
      if (d.launchT > 0 || dd > range) return;

      var sp = M.speed || 120;
      d.missilesLeft--;
      d.launchT = mcfg.reload || 6;
      App.msSeq = (App.msSeq || 0) + 1;
      App.missiles.push({
        kind: 'agm',
        id: 'M' + App.msSeq,
        x: d.x, z: d.z,
        tx: tg.x, tz: tg.z,
        targetId: tg.id,
        owner: d.id,
        atkId: d.atkId,
        T: Math.max(0.6, dd / sp),
        v: sp,
        hd: Math.atan2(tg.x - d.x, tg.z - d.z),
        trail: [],
        dead: false
      });
      /* 「远距发射」从 180 m 起算：比 standoff（200）留 20 m 余量，
         站位稍微偏一点也不至于把人卡在判据上。 */
      if (dd >= 180) App.standoffShots = (App.standoffShots || 0) + 1;
      var ordM = ordOf(d.atkId);
      if (ordM) ordM.shots = (ordM.shots || 0) + 1;
      pushFx('launch', d.x, d.z, 0.5);
      logLine('导弹发射 · ' + d.id + ' → ' + tg.name + ' · ' + fmt(dd, 0) + ' m 外 · 照射 ' + las[0].id, 'bad');
    });
  }

  /* 弹道：有照射就追着目标拐，照断了就按最后航向直飞（惯性弹）。
     命中率 pk → losP 的落差（0.90 → 0.25）就是这一关的教具。 */
  function stepMissiles(dt) {
    var M = C.missile || {};
    for (var i = App.missiles.length - 1; i >= 0; i--) {
      var m = App.missiles[i];
      if (m.kind !== 'agm') continue;
      var tg = targetById(m.targetId);
      m.T -= dt;
      var guided = !!(tg && !tg.destroyed && laseOn(tg).length);
      if (guided) { m.tx = tg.x; m.tz = tg.z; }
      var dir = norm(m.tx - m.x, m.tz - m.z);
      m.x += dir.x * m.v * dt;
      m.z += dir.z * m.v * dt;
      m.hd = Math.atan2(dir.x, dir.z);
      m.trail.push({ x: m.x, z: m.z });
      if (m.trail.length > 16) m.trail.shift();
      var near = (tg && !tg.destroyed) ? dist(m.x, m.z, tg.x, tg.z) : 1e9;
      if (m.T > 0 && near >= 5) continue;

      App.missiles.splice(i, 1);
      if (!tg || tg.destroyed) { pushFx('miss', m.x, m.z, 0.5); continue; }
      var pk = guided ? (M.pk == null ? 0.9 : M.pk) : (M.losP == null ? 0.25 : M.losP);
      var ord = ordOf(m.atkId);
      if (App.rng.chance(pk)) {
        pushFx('impact', m.x, m.z, 0.6, { id: tg.id });
        strikeTarget(tg, ord, false, m.owner);
      } else {
        pushFx('miss', m.x, m.z, 0.5);
        if (ord) ord.duds++;
        logLine('脱靶 · ' + m.id + (guided ? ' 有照射但没打中' : ' 照射断了，惯性弹脱靶'), 'warn');
      }
      renderAttacks();
    }
  }

  /* ============================================================ 任务机 */
  function missionFail(code, msg) {
    App.mission.status = 'error';
    App.mission.err = { code: code, msg: msg };
    logLine(code + ' ' + msg, 'bad');
  }

  /* 谁能执行打击。原来三处都只认 type === 'A'，于是 s10 这种「只有导弹机」的关
     里，点目标会直接弹「没有可用的攻击机」—— 功能做了，路却没通。
     规则：选中的机子里有能打的就用选中的；没有就按「攻击机优先、导弹机兜底」配。 */
  function strikeForce(tg, sel) {
    var canHit = function (d) { return d.alive && (d.type === 'A' || d.type === 'M'); };
    var pool = (sel && sel.length) ? sel.filter(canHit) : null;
    if (!pool || !pool.length) {
      var net = aliveDrones().filter(function (d) { return canHit(d) && d.linkOn; });
      var kam = net.filter(function (d) { return d.type === 'A'; });
      pool = kam.length ? kam : net.filter(function (d) { return d.type === 'M'; });
    }
    var need = Math.max(1, ((tg && tg.hp) || 1) + 1);
    return pool.slice(0, need);
  }
  App.strikeForce = strikeForce;

  function cmdAttack(drone, tg) {
    drone.state = 'attack';
    drone.targetId = tg.id;
    drone.goal = { x: tg.x, z: tg.z };

    /* 挂到「打击指令」上：同一目标的多架合并成一条，画布和右栏都看得见。
       原来下达攻击后画布上什么都没变 —— 学生看不出「谁去打、打到没有」。 */
    var ord = null;
    for (var i = 0; i < App.attacks.length; i++) {
      if (App.attacks[i].targetId === tg.id && App.attacks[i].state === 'pending') { ord = App.attacks[i]; break; }
    }
    var isNew = false;
    if (!ord) {
      App.atkSeq++;
      ord = {
        id: 'A' + App.atkSeq,
        targetId: tg.id,
        targetName: tg.name,
        who: [],
        t: 0,
        tNew: 0,
        state: 'pending',
        hits: 0,
        duds: 0
      };
      App.attacks.push(ord);
      if (App.attacks.length > 8) App.attacks.shift();
      isNew = true;
    }
    if (ord.who.indexOf(drone.id) < 0) ord.who.push(drone.id);
    drone.atkId = ord.id;

    if (isNew) {
      logLine('打击指令 ' + ord.id + ' → ' + tg.name, 'bad');
      toast('打击指令 ' + ord.id + ' → ' + tg.name);
    }
    renderAttacks();
    return ord;
  }

  /* 打击指令的进度：谁在飞、还差多远、命中还是哑弹 */
  function stepAttacks(dt) {
    App.attacks.forEach(function (o) {
      if (o.state !== 'pending') { o.tEnd = (o.tEnd || 0) + dt; return; }
      o.t += dt;
      var live = 0, active = 0, mCount = 0, near = 1e9;
      o.who.forEach(function (id) {
        var d = null;
        for (var i = 0; i < App.drones.length; i++) if (App.drones[i].id === id) { d = App.drones[i]; break; }
        if (!d || !d.alive) return;
        live++;
        if (d.state === 'attack') active++;
        /* 导弹机站在 200 m 外，「还差多少米」对它没意义 —— 它自己不会靠过去。 */
        if (d.type === 'M') { mCount++; return; }
        var tg = targetById(o.targetId);
        if (tg && !tg.destroyed) near = Math.min(near, dist(d.x, d.z, tg.x, tg.z));
      });
      o.live = live;
      o.active = active;
      o.mCount = mCount;
      o.near = near === 1e9 ? null : near;
      var tg2 = targetById(o.targetId);
      if (!tg2 || tg2.destroyed) { o.state = 'done'; o.tEnd = 0; return; }
      /* 导弹机打完弹舱只是转待机、不会死，所以「还有人活着」不足以判定结束；
         得看「还有没有人在打」+「还有没有弹在天上」。 */
      var flying = App.missiles.some(function (m) { return m.kind === 'agm' && m.atkId === o.id; });
      if (live === 0 || (active === 0 && !flying)) {
        o.state = o.hits > 0 ? 'done' : 'dud';
        o.tEnd = 0;
        logLine('打击指令 ' + o.id + ' 结束 · 命中 ' + o.hits + ' · 哑弹 ' + o.duds, o.hits > 0 ? 'good' : 'warn');
      }
    });
  }

  /* 右栏「打击指令」面板 */
  var atkSig = '';
  function renderAttacks() {
    var host = $('atk-list');
    var empty = $('atk-empty');
    if (!host) return;
    var sig = App.attacks.map(function (o) {
      return o.id + ':' + o.state + ':' + o.who.length + ':' + o.hits + ':' + o.duds + ':' +
        fmt(o.near == null ? -1 : o.near, 0) + ':' + (o.shots || 0) + ':' + (o.mCount || 0);
    }).join('|');
    if (sig === atkSig) return;
    atkSig = sig;
    host.textContent = '';
    App.attacks.slice().reverse().forEach(function (o) {
      var row = mk('li', 'atk-row ' + o.state);
      row.appendChild(mk('b', 'atk-id', o.id));
      row.appendChild(mk('span', 'atk-tg', o.targetName));
      row.appendChild(mk('span', 'atk-n', o.who.length + ' 架'));
      var st;
      if (o.state === 'done') st = '完成 · 命中 ' + o.hits + ' · 哑弹 ' + o.duds;
      else if (o.state === 'dud') st = '全部哑弹 · ' + o.duds;
      else if (o.shots) st = '已发射 ' + o.shots + ' 发 · ' + fmt(o.t, 1) + 's';
      else if (o.mCount && o.near == null) st = '导弹机 ' + o.mCount + ' 架 · 等照射';
      else st = '飞行 ' + fmt(o.t, 1) + 's · 差 ' + fmt(o.near == null ? 0 : o.near, 0) + ' m';
      row.appendChild(mk('span', 'atk-st', st));
      host.appendChild(row);
    });
    if (empty) {
      if (App.attacks.length) empty.setAttribute('hidden', '');
      else empty.removeAttribute('hidden');
    }
  }

  /* -------------------------------------------------------- 指令点（点击地图） */
  /* 点一下地图 = 落一个可见的指令点；被指派的飞机飞过去，到齐了标记变绿。
     这是「控制更明确」的核心：点了什么、谁在追、追到没有，画布上全看得见。 */
  function addCmd(gx, gz, who) {
    var list = (who && who.length) ? who : aliveDrones();
    if (!list.length) { toast('没有可指派的飞机'); return null; }
    App.cmdSeq++;
    var cmd = {
      id: 'C' + App.cmdSeq,
      x: gx, z: gz,
      t: 0,
      tReach: 0,
      state: 'pending',
      who: list.map(function (d) { return d.id; })
    };
    App.cmds.push(cmd);
    if (App.cmds.length > 12) App.cmds.shift();
    list.forEach(function (d) {
      d.state = 'move';
      d.goal = { x: gx, z: gz };
      d.cmdId = cmd.id;
      /* 只指派一架时自动脱离编队 —— 否则队形力会把它拽回去，看起来像「没反应」 */
      if (list.length === 1 && !d.solo) setSolo(d, true);
    });
    logLine('指令 ' + cmd.id + ' · ' + list.length + ' 架 → (' + fmt(gx, 0) + ', ' + fmt(gz, 0) + ')', '');
    toast('指令 ' + cmd.id + ' · ' + list.length + ' 架');
    renderCmds();
    renderSolo();
    return cmd;
  }

  /* 取消一个指令点：把被指派的飞机放回悬停 */
  function cancelCmd(cmd) {
    if (!cmd) return false;
    var i = App.cmds.indexOf(cmd);
    if (i < 0) return false;
    App.cmds.splice(i, 1);
    App.drones.forEach(function (d) {
      if (d.cmdId !== cmd.id) return;
      d.cmdId = null;
      if (d.state === 'move') {
        d.state = 'standby';
        d.hold.x = d.x; d.hold.z = d.z;
        d.goal = { x: d.x, z: d.z };
      }
    });
    renderCmds();
    renderSolo();
    logLine('取消 ' + cmd.id, 'warn');
    toast('已取消 ' + cmd.id);
    return true;
  }

  /* 找离屏幕点最近的指令点（用于「点它一下取消」） */
  function cmdAt(px, py, rPx) {
    var best = null, bd = rPx || 16;
    App.cmds.forEach(function (c) {
      var dd = dist(px, py, sx(c.x), sz(c.z));
      if (dd < bd) { bd = dd; best = c; }
    });
    return best;
  }

  function cmdById(id) {
    for (var i = 0; i < App.cmds.length; i++) if (App.cmds[i].id === id) return App.cmds[i];
    return null;
  }

  /* 撤销最后一个指令点：按钮、Z、Backspace 三处共用这一套 */
  function undoCmd() {
    var c = App.cmds.pop();
    if (!c) { toast('没有可撤销的指令点'); return; }
    App.drones.forEach(function (d) {
      if (d.cmdId !== c.id) return;
      d.cmdId = null;
      /* 撤销后回到悬停，不再追那个点 */
      if (d.state === 'move') { d.state = 'standby'; d.goal = { x: d.hold.x, z: d.hold.z }; }
    });
    renderCmds();
    logLine('撤销 ' + c.id, '');
  }

  function stepCmds(dt) {
    /* 抵达判据按「队形中心」算，不按单机算 ——
       编队飞行时机群本来就散在槽位上，要求每架都进 6 m 圈是永远达不到的。 */
    var arriveR = 6;
    App.cmds.forEach(function (c) {
      if (c.state !== 'pending') { c.tReach += dt; return; }
      c.t += dt;
      var live = 0, mx = 0, mz = 0, near = 0;
      c.who.forEach(function (id) {
        var d = null;
        for (var i = 0; i < App.drones.length; i++) if (App.drones[i].id === id) { d = App.drones[i]; break; }
        if (!d || !d.alive) return;
        live++;
        mx += d.x; mz += d.z;
        if (dist(d.x, d.z, c.x, c.z) <= arriveR) near++;
      });
      if (!live) {
        c.state = 'lost';
        logLine('指令 ' + c.id + ' · 执行机全部损失', 'bad');
        return;
      }
      c.near = near;
      c.live = live;
      var ax = mx / live, az = mz / live;
      c.dist = dist(ax, az, c.x, c.z);
      if (c.dist <= arriveR) {
        c.state = 'reached';
        c.tReach = 0;
        logLine('抵达 ' + c.id + ' · 用时 ' + fmt(c.t, 1) + ' s', 'good');
      }
    });
  }

  function stepMission(dt) {
    var M = App.mission;
    if (M.status === 'done' || M.status === 'error') return;
    if (!M.steps.length) return;
    if (M.status === 'idle') return;

    M.t += dt;
    var step = M.steps[M.pc];
    if (step == null) { M.status = 'done'; logLine('任务完成', 'good'); return; }

    var parts = String(step).split(':');
    var kind = parts[0];
    var base = aliveDrones().filter(function (d) { return d.linkOn; });
    var anchor = anchorOf(base);

    if (kind === 'form') {
      App.form = parts[1] || 'wedge';
      App.spacing = clamp(Number(parts[2]) || 12, (C.form && C.form.spacingMin) || 6, (C.form && C.form.spacingMax) || 30);
      renderModbar();
      logLine('编队 → ' + App.form + ' · 间距 ' + App.spacing + ' m', '');
      M.pc++;
      return;
    }
    if (kind === 'goto') {
      var wp = wpById(parts[1]);
      if (!wp) { missionFail('E203', '航点 ' + parts[1] + ' 不存在'); return; }
      var timeout = Number(parts[2]) || 120;
      if (M.phase !== 'motion') {
        M.phase = 'motion';
        base.forEach(function (d) { d.state = 'move'; d.goal = { x: wp.x, z: wp.z }; });
      }
      if (dist(anchor.x, anchor.z, wp.x, wp.z) < 15) {
        wp.reached = true;
        M.phase = 'idle'; M.t = 0; M.pc++;
        logLine('抵达 ' + wp.id, 'good');
        return;
      }
      if (M.t > timeout) { M.phase = 'idle'; M.t = 0; M.pc++; logLine('超时 · 跳过 ' + wp.id, 'warn'); }
      return;
    }
    if (kind === 'search') {
      var wp2 = wpById(parts[1]);
      if (!wp2) { missionFail('E203', '航点 ' + parts[1] + ' 不存在'); return; }
      var to2 = Number(parts[2]) || 60;
      if (M.phase !== 'motion') {
        M.phase = 'motion';
        base.forEach(function (d) { d.state = 'move'; d.goal = { x: wp2.x, z: wp2.z }; });
      }
      var anyFound = App.targets.some(function (t) { return t.found && !t.destroyed; });
      if (anyFound) {
        M.phase = 'idle'; M.t = 0; M.pc++;
        logLine('搜索完成 · 已发现目标', 'good');
        return;
      }
      if (M.t > to2) { M.phase = 'idle'; M.t = 0; M.pc++; logLine('搜索超时', 'warn'); }
      return;
    }
    if (kind === 'attack') {
      if (M.phase !== 'strike') {
        var tg = null, bd = 1e9;
        App.targets.forEach(function (t) {
          if (!t.found || t.destroyed) return;
          var dd = dist(anchor.x, anchor.z, t.x, t.z);
          if (dd < bd) { bd = dd; tg = t; }
        });
        if (!tg) { missionFail('E202', '没有可打击的目标（先侦察）'); return; }
        var force = strikeForce(tg, null);
        if (!force.length) { missionFail('E201', '没有可用的打击兵力（攻击机或导弹机）'); return; }
        force.forEach(function (d) { cmdAttack(d, tg); });
        M.phase = 'strike';
        M.target = tg.id;
        logLine('打击 ' + tg.name + ' · 配弹 ' + force.length + ' 架（' +
          (force[0].type === 'M' ? '导弹机' : '攻击机') + '）', '');
        return;
      }
      var tg2 = targetById(M.target);
      if (!tg2 || tg2.destroyed) {
        M.phase = 'idle'; M.t = 0; M.pc++;
        logLine('打击完成', 'good');
        return;
      }
      if (M.t > (Number(parts[2]) || 90)) { M.phase = 'idle'; M.t = 0; M.pc++; logLine('打击超时', 'warn'); }
      return;
    }
    if (kind === 'hold' || kind === 'wait') {
      var ms = Number(parts[1]) || (kind === 'hold' ? 5000 : 3000);
      if (M.phase !== 'wait') {
        M.phase = 'wait';
        if (kind === 'hold') base.forEach(function (d) { d.state = 'standby'; d.hold = { x: d.x, z: d.z }; });
      }
      if (M.t * 1000 >= ms) { M.phase = 'idle'; M.t = 0; M.pc++; }
      return;
    }
    if (kind === 'rtb') {
      if (M.phase !== 'motion') {
        M.phase = 'motion';
        base.forEach(function (d) { d.state = 'rtb'; d.goal = { x: App.home.x, z: App.home.z }; });
      }
      if (dist(anchor.x, anchor.z, App.home.x, App.home.z) < 20) {
        M.phase = 'idle'; M.t = 0; M.pc++;
        logLine('返航完成', 'good');
        return;
      }
      if (M.t > (Number(parts[1]) || 120)) { M.phase = 'idle'; M.t = 0; M.pc++; }
      return;
    }
    if (kind === 'log') {
      logLine(parts.slice(1).join(':') || '阶段完成', '');
      M.pc++;
      return;
    }
    if (kind === 'stop') {
      M.status = 'done';
      M.phase = 'idle';
      logLine('任务结束 · 结算判据', 'good');
      return;
    }
    M.pc++;
  }

  function wpById(id) {
    /* 任务块里的航点写作 '#W1'（与实验室 mission.js 的默认参数一致），这里统一去掉前缀 */
    var key = String(id == null ? '' : id).replace(/^#/, '');
    for (var i = 0; i < App.waypoints.length; i++) if (App.waypoints[i].id === key) return App.waypoints[i];
    return null;
  }

  /* ============================================================ 报警 */
  function stepAlarms(dt) {
    var al = aliveDrones();
    var s = {
      alive: al.length,
      losses: App.losses,
      linkPct: App.linkPct == null ? 1 : App.linkPct,
      formErr: App.formErr || 0,
      batteryMin: al.length ? Math.min.apply(null, al.map(function (d) { return d.battery; })) : 0,
      lostCount: App.lostCount || 0,
      jammedCount: App.jammedCount || 0,
      missiles: App.missiles.length,
      birds: App.birds || 0,
      stallT: App.stallT || 0
    };

    var RULES = [
      { code: 'A101', level: 'warn', name: '链路降级', on: s.alive >= 4 && s.linkPct < 0.6, msg: '连通率 ' + fmt(s.linkPct * 100, 0) + '%' },
      { code: 'A102', level: 'warn', name: '队形松散', on: s.formErr > 25, msg: '平均误差 ' + fmt(s.formErr, 0) + ' m' },
      { code: 'A103', level: 'fault', name: '电量告急', on: s.batteryMin < 20, msg: '电量 ' + fmt(s.batteryMin, 0) + '%' },
      { code: 'A104', level: 'fault', name: '无人机失联', on: s.lostCount > 0, msg: '失联 ' + s.lostCount + ' 架' },
      { code: 'A105', level: 'fault', name: '出现战损', on: s.losses > 0, msg: '损失 ' + s.losses + ' 架' },
      { code: 'A106', level: 'warn', name: '遭遇干扰', on: s.jammedCount > 0, msg: '干扰 ' + s.jammedCount + ' 架' },
      { code: 'A107', level: 'fault', name: '防空开火', on: s.missiles > 0, msg: '在飞 ' + s.missiles + ' 发' },
      { code: 'A108', level: 'fault', name: '拦截蜂群来袭', on: s.birds > 0, msg: '拦截 ' + s.birds + ' 架' },
      { code: 'A109', level: 'warn', name: '任务无进展', on: s.stallT > 30, msg: '停滞 ' + fmt(s.stallT, 0) + ' s' }
    ];

    var next = [];
    RULES.forEach(function (r) {
      var h = App.alarmHold[r.code] || 0;
      if (r.on) {
        h += dt;
        if (h >= 0.5) next.push(r);
      } else {
        h = 0;
      }
      App.alarmHold[r.code] = h;
    });

    var changed = next.length !== App.alarms.length;
    App.alarms = next;
    if (changed) renderAlarms();
  }

  /* ============================================================ 判据 */
  function evalGoal() {
    var sc = App.sc;
    if (!sc) return { pass: false, checks: [] };
    var q = sc.quality || {};
    var al = aliveDrones();
    var checks = [];
    function chk(label, ok, val, need) { checks.push({ label: label, ok: !!ok, val: val, need: need }); }

    if (sc.goalMode === 'free') {
      chk('自由探索', true, '—', '—');
      return { pass: false, checks: checks };
    }
    if (sc.goalMode === 'course') {
      var nReach = App.waypoints.filter(function (w) { return w.reached; }).length;
      chk('航点全到', nReach >= App.waypoints.length, nReach + '/' + App.waypoints.length, App.waypoints.length);
      chk('队形误差', (App.formErr || 0) < (q.formErr == null ? 15 : q.formErr), fmt(App.formErr || 0, 1) + ' m', '< ' + (q.formErr == null ? 15 : q.formErr) + ' m');
      chk('零碰撞', (App.collisions || 0) <= (q.collisions == null ? 0 : q.collisions), App.collisions || 0, q.collisions == null ? 0 : q.collisions);
    } else if (sc.goalMode === 'isr') {
      chk('发现目标', App.found >= 1, App.found, 1);
      var arr = al.filter(function (d) { return dist(d.x, d.z, App.waypoints.length ? App.waypoints[App.waypoints.length - 1].x : 0, App.waypoints.length ? App.waypoints[App.waypoints.length - 1].z : 0) < 40; }).length;
      App.arrivedFinal = arr;
      chk('抵达终点', arr >= (q.arrive == null ? 4 : q.arrive), arr, q.arrive == null ? 4 : q.arrive);
    } else if (sc.goalMode === 'strike' || sc.goalMode === 'sat') {
      var total = App.targets.length;
      var destroyed = App.targets.filter(function (t) { return t.destroyed; }).length;
      chk('目标全摧毁', destroyed >= total, destroyed + '/' + total, total);
      chk('损失上限', App.losses <= (q.lossesMax == null ? 5 : q.lossesMax), App.losses, '≤ ' + (q.lossesMax == null ? 5 : q.lossesMax));
    } else if (sc.goalMode === 'dogfight') {
      chk('击毁车辆', App.kills >= (q.kills == null ? 2 : q.kills), App.kills, q.kills == null ? 2 : q.kills);
      chk('存活下限', al.length >= (q.survivors == null ? 6 : q.survivors), al.length, '≥ ' + (q.survivors == null ? 6 : q.survivors));
    } else if (sc.goalMode === 'relay') {
      /* 信号中继：全程最低链路完整率 + 抵达终点机数。
       * 与 isr 的区别是它盯的是「链子有没有被剪断」，不是「有没有看见目标」。 */
      var minLink = App.minLink == null ? 1 : App.minLink;
      var need = q.linkPct == null ? 0.8 : q.linkPct;
      chk('最低链路完整率', minLink >= need, fmt(minLink * 100, 0) + '%', '≥ ' + fmt(need * 100, 0) + '%');
      /* s03 拿这一关当中继第一课：既要链子不断，也要真的看见目标。
         其它 relay 关不写 found，就还是原来的两条判据。 */
      if (q.found) chk('发现目标', App.found >= 1, App.found, 1);
      var arr2 = al.filter(function (d) {
        var last = App.waypoints.length ? App.waypoints[App.waypoints.length - 1] : null;
        return last ? dist(d.x, d.z, last.x, last.z) < 40 : false;
      }).length;
      App.arrivedFinal = arr2;
      chk('抵达终点', arr2 >= (q.arrive == null ? 4 : q.arrive), arr2, q.arrive == null ? 4 : q.arrive);
    } else if (sc.goalMode === 'bait') {
      /* 诱饵战术：目标全毁 + 总损失上限 + 攻击机还得剩几架。
       * 刻意不写「诱饵必须损失」—— 反向激励会教出「为达标故意送飞机」的坏习惯，
       * 教学点靠「攻击机存活」这一条就够了：它逼学生把损失挪到诱饵身上。 */
      var totB = App.targets.length;
      var desB = App.targets.filter(function (t) { return t.destroyed; }).length;
      var liveA = al.filter(function (d) { return d.type === 'A'; }).length;
      var maxLoss = q.lossesMax == null ? 8 : q.lossesMax;
      var needA = q.liveA == null ? 4 : q.liveA;
      var lb = App.lossBy || { R: 0, A: 0, D: 0, L: 0 };
      chk('目标全毁', desB >= totB, desB + '/' + totB, totB);
      chk('总损失上限', App.losses <= maxLoss,
        App.losses + '（R' + lb.R + ' A' + lb.A + ' D' + lb.D + ' L' + lb.L + '）', '≤ ' + maxLoss);
      chk('攻击机存活', liveA >= needA, liveA, '≥ ' + needA);
    } else if (sc.goalMode === 'sead') {
      /* 先拔眼：顺序也是判据。雷达站活着时 SAM 有制导（交战圈 ×1.3、命中 +0.12），
       * 所以「先炸雷达」不是一条规矩，是最省飞机的那条路 —— 让学生自己撞一次才服。 */
      var radarT = App.targets.filter(function (t) { return t.kind === 'radar'; })[0];
      var postT = App.targets.filter(function (t) { return t.kind === 'post'; })[0];
      var ko = App.killOrder || [];
      var iR = radarT ? ko.indexOf('radar') : -1;
      var iP = postT ? ko.indexOf('post') : -1;
      chk('雷达站摧毁', !!(radarT && radarT.destroyed), (radarT && radarT.destroyed) ? '1/1' : '0/1', '1 座');
      chk('指挥所摧毁', !!(postT && postT.destroyed), (postT && postT.destroyed) ? '1/1' : '0/1', '1 座');
      chk('先拔雷达', iR >= 0 && (iP < 0 || iR < iP),
        iR < 0 ? '雷达还没毁' : (iP < 0 ? '雷达已毁 · 指挥所还立着' : (iR < iP ? '雷达在前' : '顺序反了')),
        '雷达先毁');
      chk('损失上限', App.losses <= (q.lossesMax == null ? 5 : q.lossesMax), App.losses,
        '≤ ' + (q.lossesMax == null ? 5 : q.lossesMax));
    } else if (sc.goalMode === 'standoff') {
      /* 超视距打击：目标全毁 + 远距发射次数 + 导弹机存活 + 损失上限。
       * 第三条是关键 —— 全是贴脸发射也能全毁目标，但那不叫超视距。
       * 远距 = 180 m 外发射（判据比 standoff 200 m 留 20 m 余量）。 */
      var totS = App.targets.length;
      var desS = App.targets.filter(function (t) { return t.destroyed; }).length;
      var needShot = q.standoffShots == null ? 3 : q.standoffShots;
      var liveM = al.filter(function (d) { return d.type === 'M'; }).length;
      chk('目标全毁', desS >= totS, desS + '/' + totS, totS);
      chk('远距发射', (App.standoffShots || 0) >= needShot, (App.standoffShots || 0) + ' 发', '≥ ' + needShot + ' 发');
      chk('导弹机存活', liveM >= 1, liveM, '≥ 1');
      chk('损失上限', App.losses <= (q.lossesMax == null ? 4 : q.lossesMax), App.losses,
        '≤ ' + (q.lossesMax == null ? 4 : q.lossesMax));
    } else if (sc.goalMode === 'design') {
      /* 自由战场：先看布局合法不合法，再看打不打得动。
       * 「错误」必须为 0（摆到场地外、两个目标叠在一起都算错误）；
       * 警告（防御靠太近、没有目标）不拦人 —— 约束要硬，但不该绑住手脚。 */
      var errs = layoutErrors();
      chk('布局校验', errs.length === 0, errs.length ? errs[0].code + ' ' + errs[0].msg : '0 个错误', '0 个错误');
      /* 只有切到「试玩」才可能完成这一条 —— 编辑态下飞机不飞，
         所以这一格在编辑时必然是红的，那不是 bug，是提示你「去试玩」。
         标签里把这句写出来，免得学生以为是坏了。 */
      chk(isEditing() ? '跑通一次攻击（去试玩）' : '跑通一次攻击', App.kills >= 1, App.kills, 1);
      /* 对抗已开局：任意一方先得分。编辑态下这一格必然红（物理不跑），
         和上一条同理 —— 标签里直说「去试玩」，别让人以为坏了。 */
      if (App.duel) {
        chk('对抗已开局（任一方得分）', (App.duel.atk + App.duel.def) > 0,
          App.duel.atk + ' : ' + App.duel.def, '> 0');
      }
    }

    var pass = checks.every(function (c) { return c.ok; });
    return { pass: pass, checks: checks };
  }

  /* ============================================================ 主循环 */
  var lastT = 0;

  function physics(dt) {
    App.t += dt;
    stepMission(dt);
    stepJam(dt);
    stepLinks(dt);
    stepDrones(dt);
    stepCmds(dt);
    stepAttacks(dt);
    stepAttack(dt);
    stepStandoff(dt);
    stepDefense(dt);
    stepMissiles(dt);
    stepFx(dt);
    stepInterceptors(dt);
    stepTargets(dt);
    stepDuel(dt);
    stepAlarms(dt);

    /* 停滞计时：任务在跑但 pc 不动 */
    if (App.mission.status === 'run' && App.mission.pc === App._lastPc) {
      App.stallT = (App.stallT || 0) + dt;
    } else {
      App.stallT = 0;
      App._lastPc = App.mission.pc;
    }

    /* 采样 */
    App.sampleT += dt;
    if (App.sampleT >= 0.1) {
      App.sampleT = 0;
      App.series.push({
        t: App.t,
        linkPct: App.linkPct == null ? 1 : App.linkPct,
        formErr: App.formErr || 0,
        alive: aliveDrones().length,
        losses: App.losses
      });
      if (App.series.length > 600) App.series.shift();
    }
  }

  function frame(ts) {
    var t = typeof ts === 'number' ? ts : nowMs();
    var dt = lastT ? (t - lastT) / 1000 : 0.016;
    lastT = t;
    if (dt > 0.1) dt = 0.1;
    if (dt <= 0) dt = 0.016;

    App.fps = App.fps ? App.fps * 0.9 + (1 / dt) * 0.1 : 1 / dt;

    /* 单帧异常绝不能把动画循环打断：
       rAF 只在 frame() 末尾排队，中间任何一次抛错都会让循环彻底停下 ——
       画面上看起来就是「整个程序卡死」，而且什么提示都没有。
       所以这里把一帧的三件事都包起来，出错就记一次日志、跳过这一帧，下一帧照常跑。 */
    try {
      if (App.running && !App.paused) {
        var steps = Math.min(8, Math.max(1, Math.round((dt * App.timeScale) / (1 / 120))));
        var sub = (dt * App.timeScale) / steps;
        for (var i = 0; i < steps; i++) physics(sub);
      }

      draw();
      updateHud();
    } catch (e) {
      if (!frame.errs || frame.errs < 5) {
        frame.errs = (frame.errs || 0) + 1;
        logLine('绘制异常 · ' + (e && e.message ? e.message : e), 'bad');
        if (root.console && root.console.error) root.console.error('[sim] frame error', e);
      }
    }
    if (root.requestAnimationFrame) root.requestAnimationFrame(frame);
  }

  /* ============================================================ 绘制 */
  function draw() {
    var cv = $('scene');
    if (!cv) return;
    var ctx = cv.getContext('2d');
    if (!ctx) return;

    var dpr = Math.min(2, root.devicePixelRatio || 1);
    var w = cv.clientWidth || 900, h = cv.clientHeight || 500;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var q = App.quality === 'auto' ? 'medium' : App.quality;
    var theme = (App.sc && App.sc.theme) || 'day';

    /* 底：地形（道路 / 农田 / 水面 / 树林 / 建筑 / 阵地，全部线框） */
    if (App.terrain && TERRAIN2D.draw) {
      TERRAIN2D.draw(ctx, App.terrain, {
        sx: sx, sz: sz, ppm: App.cam.ppm, w: w, h: h,
        theme: theme, quality: q,
        discovered: function (tid) {
          var t = targetById(tid);
          return !!(t && t.found);
        }
      });
    } else {
      /* 地形没生成出来时退回纸面底，至少不黑屏 */
      ctx.fillStyle = COL.paper;
      ctx.fillRect(0, 0, w, h);
    }

    /* 网格：50 m 细 / 100 m 主。画在地形之上、实体之下 —— 它是"图纸"的那一层。 */
    if (q !== 'low') {
      var step = 50;
      for (var gx = FIELD.minX; gx <= FIELD.maxX; gx += step) {
        var major = (gx % 100 === 0);
        line(ctx, sx(gx), sz(FIELD.minZ), sx(gx), sz(FIELD.maxZ), major ? COL.l1 : 'rgba(18,18,14,.07)', 1);
      }
      for (var gz = FIELD.minZ; gz <= FIELD.maxZ; gz += step) {
        var major2 = (gz % 100 === 0);
        line(ctx, sx(FIELD.minX), sz(gz), sx(FIELD.maxX), sz(gz), major2 ? COL.l1 : 'rgba(18,18,14,.07)', 1);
      }
    }

    /* 场地框 */
    rect(ctx, sx(FIELD.minX), sz(FIELD.minZ), (FIELD.maxX - FIELD.minX) * App.cam.ppm, (FIELD.maxZ - FIELD.minZ) * App.cam.ppm, COL.l3, 1);

    /* HOME：虚线圆 + 45° 剖面线 */
    var hx = sx(App.home.x), hz = sz(App.home.z), hr = App.home.r * App.cam.ppm;
    circle(ctx, hx, hz, hr, COL.l2, 1, [4, 4]);
    hatch(ctx, hx, hz, hr, 'rgba(18,18,14,.10)', 7);
    text(ctx, 'HOME', hx, hz - hr - 5, { size: 9, color: COL.ink3, align: 'center' });

    /* 航点航线 */
    if (App.waypoints.length) {
      var prev = { x: App.home.x, z: App.home.z };
      App.waypoints.forEach(function (wp) {
        line(ctx, sx(prev.x), sz(prev.z), sx(wp.x), sz(wp.z), COL.l2, 1, [5, 5]);
        prev = wp;
      });
      App.waypoints.forEach(function (wp) {
        var px = sx(wp.x), pz = sz(wp.z);
        circle(ctx, px, pz, 7, wp.reached ? COL.good : COL.ink3, 1);
        text(ctx, wp.id, px, pz - 11, { size: 9, color: wp.reached ? COL.good : COL.ink3, align: 'center' });
      });
    }

    /* 悬停预览：鼠标还没点下去，就先看见「会落在哪、离队形中心多远」 */
    if (App.hover && !App.drag) {
      var hx = App.hover.x, hy = App.hover.y;
      var hwx = wx(hx), hwz = wz(hy);
      var inField = hwx > FIELD.minX && hwx < FIELD.maxX && hwz > FIELD.minZ && hwz < FIELD.maxZ;
      if (inField) {
        var base0 = aliveDrones().filter(function (d) { return d.linkOn; });
        var a0 = anchorOf(base0);
        var hd = dist(a0.x, a0.z, hwx, hwz);
        /* 从队形中心到落点的虚线 —— 一眼看出这一下要飞多远 */
        line(ctx, sx(a0.x), sz(a0.z), hx, hy, COL.l2, 1, [2, 4]);
        /* 淡十字 */
        line(ctx, hx - 7, hy, hx - 2, hy, COL.l3, 1);
        line(ctx, hx + 2, hy, hx + 7, hy, COL.l3, 1);
        line(ctx, hx, hy - 7, hx, hy - 2, COL.l3, 1);
        line(ctx, hx, hy + 2, hx, hy + 7, COL.l3, 1);
        circle(ctx, hx, hy, 6 * App.cam.ppm, COL.l1, 1, [1, 3]);
        /* 读数：世界坐标 + 距离 + 预计用时（按最慢机型 vMax 估） */
        var vSlow = C.drone.A.vMax;
        text(ctx, '落点 ' + fmt(hwx, 0) + ', ' + fmt(hwz, 0) + ' m · 距队形中心 ' + fmt(hd, 0) + ' m · 约 ' + fmt(hd / vSlow, 1) + ' s',
          hx + 12, hy - 10, { size: 9, color: COL.ink2 });
      }
    }

    /* 指令点：点一下地图就落一个，看得见编号、看得见谁在追、追到没有 */
    if (App.cmds.length) {
      App.cmds.forEach(function (c) {
        /* 抵达后 6 s 淡出，避免地图越点越乱 */
        var fade = 1;
        if (c.state === 'reached' || c.state === 'lost') {
          fade = clamp01(1 - (c.tReach - 6) / 4);
          if (fade <= 0) return;
        }
        var px = sx(c.x), pz = sz(c.z);
        var col = c.state === 'reached' ? COL.good : (c.state === 'lost' ? COL.bad : COL.ink);
        ctx.save();
        ctx.globalAlpha = fade;
        /* 十字准星 */
        line(ctx, px - 9, pz, px - 3, pz, col, 1.2);
        line(ctx, px + 3, pz, px + 9, pz, col, 1.2);
        line(ctx, px, pz - 9, px, pz - 3, col, 1.2);
        line(ctx, px, pz + 3, px, pz + 9, col, 1.2);
        /* 圈 + 编号 */
        circle(ctx, px, pz, 11, col, c.state === 'pending' ? 1.4 : 1, c.state === 'pending' ? [3, 3] : []);
        text(ctx, c.id, px, pz - 15, { size: 9, color: col, align: 'center' });
        /* 抵达半径 */
        circle(ctx, px, pz, 6 * App.cam.ppm, COL.l1, 1, [1, 3]);
        if (c.state === 'reached') {
          text(ctx, '抵达 ' + fmt(c.t, 1) + 's', px, pz + 20, { size: 8.5, color: COL.good, align: 'center' });
        } else if (c.state === 'lost') {
          text(ctx, '执行机损失', px, pz + 20, { size: 8.5, color: COL.bad, align: 'center' });
        } else {
          /* 飞行中：把「还差多远」写在点旁边 */
          text(ctx, fmt(c.dist == null ? 0 : c.dist, 0) + ' m', px, pz + 20, { size: 8.5, color: COL.ink3, align: 'center' });
        }
        ctx.restore();
      });
    }

    /* 打击指令：下达后画布上立刻出现「谁去打、打哪个、还差多远」 */
    if (App.attacks.length) {
      App.attacks.forEach(function (o) {
        var tg = targetById(o.targetId);
        if (!tg) return;
        var tpx = sx(tg.x), tpz = sz(tg.z);
        var done = o.state === 'done' || o.state === 'dud';
        var fade = 1;
        if (done) {
          fade = clamp01(1 - ((o.tEnd || 0) - 5) / 4);
          if (fade <= 0) return;
        }
        var col = o.state === 'dud' ? COL.warn : (done ? COL.good : COL.bad);
        ctx.save();
        ctx.globalAlpha = fade;
        /* 刚下达的 1.2 s 内：一圈向外扩散的环，保证「点了就有反应」 */
        if (!done && o.t < 1.2) {
          var k = o.t / 1.2;
          circle(ctx, tpx, tpz, 14 + k * 46, col, 2 - k * 1.4, []);
        }
        /* 目标上的打击环：双圈 + 四角标，一眼看出「这个目标被盯上了」 */
        var rr = Math.max(tg.w, tg.d) * App.cam.ppm * 0.5 + 10;
        circle(ctx, tpx, tpz, rr, col, 1.6, done ? [] : [4, 3]);
        circle(ctx, tpx, tpz, rr + 5, col, 1, [1, 4]);
        /* 编号写在目标上方 */
        text(ctx, '打击 ' + o.id, tpx, tpz - rr - 6, { size: 9, color: col, align: 'center' });
        /* 每架攻击机 → 目标：红色虚线，飞行中才画 */
        if (!done) {
          o.who.forEach(function (id) {
            var d = null;
            for (var i = 0; i < App.drones.length; i++) if (App.drones[i].id === id) { d = App.drones[i]; break; }
            if (!d || !d.alive) return;
            line(ctx, sx(d.x), sz(d.z), tpx, tpz, COL.bad, 1, [3, 4]);
            /* 攻击机身上加一个实心三角，和普通机动区分开 */
            var px = sx(d.x), pz = sz(d.z);
            ctx.beginPath();
            ctx.fillStyle = COL.bad;
            ctx.moveTo(px, pz - 9);
            ctx.lineTo(px + 4, pz - 3);
            ctx.lineTo(px - 4, pz - 3);
            ctx.closePath();
            ctx.fill();
          });
        }
        /* 读数：还差多远 / 命中几架 */
        var st = done
          ? ('命中 ' + o.hits + ' · 哑弹 ' + o.duds)
          : ('还差 ' + fmt(o.near == null ? 0 : o.near, 0) + ' m · ' + (o.live || 0) + ' 架在飞');
        text(ctx, st, tpx, tpz + rr + 14, { size: 8.5, color: col, align: 'center' });
        ctx.restore();
      });
    }

    /* 目标 */
    App.targets.forEach(function (t) {
      var px = sx(t.x), pz = sz(t.z);
      var bw = t.w * App.cam.ppm, bh = t.d * App.cam.ppm;
      var col = t.destroyed ? COL.ink3 : (t.found ? COL.bad : COL.l2);
      rect(ctx, px - bw / 2, pz - bh / 2, bw, bh, col, t.found ? 1.4 : 1);
      /* 四角标 */
      var c = Math.min(6, bw / 3);
      [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) {
        var cx0 = px + s[0] * bw / 2, cz0 = pz + s[1] * bh / 2;
        line(ctx, cx0, cz0, cx0 - s[0] * c, cz0, col, 1);
        line(ctx, cx0, cz0, cx0, cz0 - s[1] * c, col, 1);
      });
      /* HP 格 */
      for (var i = 0; i < t.hpMax; i++) {
        var pip = 4;
        var x0 = px - (t.hpMax * (pip + 1)) / 2 + i * (pip + 1);
        if (i < t.hp) { ctx.fillStyle = COL.bad; ctx.fillRect ? ctx.fillRect(x0, pz + bh / 2 + 3, pip, pip) : null; }
        else rect(ctx, x0, pz + bh / 2 + 3, pip, pip, COL.l2, 1);
      }
      /* 雷达站：方块上方加三道波束弧，和指挥所的方块区分开。
         不加这个，两个都是「一个方框 + 一行字」，学生找不到「眼睛」在哪。 */
      if (t.kind === 'radar') {
        var rOuter = Math.max(bw, bh) / 2 + 3;
        [0, 4, 8].forEach(function (k2) {
          ctx.beginPath();
          ctx.strokeStyle = col;
          ctx.lineWidth = 1;
          ctx.arc(px, pz, rOuter + k2, -Math.PI * 0.86, -Math.PI * 0.14);
          ctx.stroke();
        });
      }
      text(ctx, t.name + (t.destroyed ? ' · 已摧毁' : ''), px, pz - bh / 2 - 5, { size: 9, color: col, align: 'center' });
    });

    /* 防御 */
    /* 场上有没有雷达站：决定 SAM 的交战圈要不要按「雷达制导」放大，
       也决定标签后面要不要挂「雷达制导 / 雷达已毁」这半句。 */
    var radarOnField = App.targets.some(function (t) { return t.kind === 'radar'; });
    var guidedNow = radarOnField && radarAlive();
    App.defenses.forEach(function (u) {
      var px = sx(u.x), pz = sz(u.z);
      if (u.kind === 'sam') {
        var rr = samRadarR(u);
        var er = samEngageR(u);
        circle(ctx, px, pz, rr * App.cam.ppm, COL.l1, 1, [3, 5]);
        /* 有制导时圈画得更粗、更疏：同一条红线，学生一眼能看出「这次它看得更远」 */
        circle(ctx, px, pz, er * App.cam.ppm, COL.bad, guidedNow ? 1.6 : 1, guidedNow ? [4, 3] : [2, 3]);
        /* 三角 */
        var s = 6;
        ctx.beginPath();
        ctx.strokeStyle = COL.bad; ctx.lineWidth = 1.4;
        ctx.moveTo(px, pz - s);
        ctx.lineTo(px + s, pz + s * 0.8);
        ctx.lineTo(px - s, pz + s * 0.8);
        ctx.lineTo(px, pz - s);
        ctx.stroke();
        text(ctx, 'SAM ' + u.ammo + (radarOnField ? (guidedNow ? ' · 雷达制导' : ' · 雷达已毁') : ''),
          px, pz + s + 11, { size: 9, color: COL.bad, align: 'center' });
      } else if (u.kind === 'jam') {
        var jr = (C.jam && C.jam.r) || 60;
        circle(ctx, px, pz, jr * App.cam.ppm, COL.warn, 1, [1, 4]);
        disc(ctx, px, pz, 3, COL.warn);
        circle(ctx, px, pz, 7, COL.warn, 1);
        text(ctx, 'JAM', px, pz - 11, { size: 9, color: COL.warn, align: 'center' });
      } else if (u.kind === 'swarm') {
        var cr = (C.intercept && C.intercept.chaseR) || 100;
        circle(ctx, px, pz, cr * App.cam.ppm, COL.bad, 1, [2, 6]);
        /* 巢形：六边形 */
        var R = 7;
        ctx.beginPath();
        ctx.strokeStyle = COL.bad; ctx.lineWidth = 1.2;
        for (var k = 0; k <= 6; k++) {
          var a = (k / 6) * Math.PI * 2 - Math.PI / 2;
          var xx = px + Math.cos(a) * R, zz = pz + Math.sin(a) * R;
          if (k === 0) ctx.moveTo(xx, zz); else ctx.lineTo(xx, zz);
        }
        ctx.stroke();
        text(ctx, 'HIVE', px, pz - 12, { size: 9, color: COL.bad, align: 'center' });
      }
    });

    /* 拦截机 */
    App.interceptors.forEach(function (b) {
      if (!b.alive) return;
      var px = sx(b.x), pz = sz(b.z);
      circle(ctx, px, pz, 4, COL.bad, 1);
      line(ctx, px - 3, pz - 3, px + 3, pz + 3, COL.bad, 1);
      line(ctx, px + 3, pz - 3, px - 3, pz + 3, COL.bad, 1);
    });

    /* 链路 */
    var al = aliveDrones();
    for (var i = 0; i < al.length; i++) {
      for (var j = i + 1; j < al.length; j++) {
        if (!al[i].linkOn || !al[j].linkOn) continue;
        if (dist(al[i].x, al[i].z, al[j].x, al[j].z) <= ((C.comms && C.comms.linkR) || 80)) {
          line(ctx, sx(al[i].x), sz(al[i].z), sx(al[j].x), sz(al[j].z), 'rgba(18,18,14,.13)', 1);
        }
      }
    }

    /* 中继覆盖圈：把中继机的转发半径画出来。
       不画这个圈，「中继把链子接过去了」就只是数字上的 100%，没人看得见。 */
    al.forEach(function (d) {
      var rr = relaySpec(d.type).relayR;
      if (!rr) return;
      circle(ctx, sx(d.x), sz(d.z), rr * App.cam.ppm, 'rgba(43,87,53,.22)', 1, [3, 5]);
    });

    /* 残骸：阵亡飞机留在场上的位置。
       用「× + 编号」而不是删掉 —— 学生要能指着画面问「这架为什么掉的」。 */
    App.wrecks.forEach(function (w) {
      var wx = sx(w.x), wz = sz(w.z);
      cross(ctx, wx, wz, 3.4, COL.ink3);
      if (w.cause === 'jam') circle(ctx, wx, wz, 5.6, COL.warn, 1, [1, 2]);
      text(ctx, w.id, wx, wz + 11, { size: 7.5, color: COL.ink3, align: 'center' });
    });

    /* 槽位 */
    al.forEach(function (d) {
      if (!d.linkOn || d.solo) return;
      var px = sx(d.slot.x), pz = sz(d.slot.z);
      rect(ctx, px - 2.5, pz - 2.5, 5, 5, COL.l1, 1);
    });

    /* 无人机：五种机型五种轮廓（圆 / 三角 / 菱形 / 六边形 / 正方形），不靠颜色也能分辨 */
    var rPx = clamp(App.cam.ppm * 1.7, 4.6, 7.5);
    al.forEach(function (d) {
      var px = sx(d.x), pz = sz(d.z);
      var col = d.type === 'A' ? COL.bad
        : (d.type === 'D' ? COL.safety
          : (d.type === 'L' ? COL.good : (d.type === 'M' ? COL.ink2 : COL.ink)));
      /* 速度尾线 */
      if (len(d.vx, d.vz) > 1) line(ctx, px, pz, px - d.vx * 0.5 * App.cam.ppm, pz - d.vz * 0.5 * App.cam.ppm, col, 1);
      /* 机体：失联 = 空心，在网 = 实心 */
      droneIcon(ctx, px, pz, rPx, d.type, d.hd, d.linkOn ? col : COL.ink3, d.linkOn);
      /* 失联：红虚线圈 */
      if (!d.linkOn) circle(ctx, px, pz, rPx + 4, COL.bad, 1, [2, 2]);
      /* 失控（被干扰压住）：红叉 + 「失控」—— 这是「它现在不听你的」唯一可靠的画面语言 */
      if (d.ctrlLost) {
        cross(ctx, px, pz, rPx + 3, COL.bad);
        text(ctx, '失控', px, pz - rPx - 8, { size: 8.5, color: COL.bad, align: 'center' });
      }
      /* 选中环 + 编号：选中了哪几架，画布上直接写出来 */
      if (App.sel.indexOf(d) >= 0) {
        circle(ctx, px, pz, rPx + 5, COL.ink, 1.2);
        circle(ctx, px, pz, rPx + 8, COL.ink, 1, [1, 3]);
        text(ctx, d.id, px, pz - rPx - 8, { size: 8.5, color: COL.ink, align: 'center' });
      }
      /* 干扰：两档要分开标。
         受扰 = 点位在抖、还听指令（圈里有中继撑着）；
         失控 = 红叉那条，完全不听指令。
         只画一个琥珀虚线圈的话，学生分不出「这架还有救」和「这架已经在飘了」。 */
      if (d.jammed) {
        circle(ctx, px, pz, rPx + 8, COL.warn, 1, [1, 3]);
        if (!d.ctrlLost && App.sel.indexOf(d) < 0) {
          text(ctx, '受扰', px, pz - rPx - 8, { size: 8.5, color: COL.warn, align: 'center' });
        }
      }
      /* 脱离编队：琥珀色虚线环 + 「单机」标注 —— 一眼看出它已经不听队形了 */
      if (d.solo) {
        circle(ctx, px, pz, rPx + 6, COL.safety, 1.2, [2, 2]);
        text(ctx, '单机', px, pz + rPx + 20, { size: 8.5, color: COL.safety, align: 'center' });
      }
      /* 型号字 */
      text(ctx, d.type, px, pz + rPx + 9, { size: 8.5, color: COL.ink3, align: 'center' });
    });

    /* 导弹：尾迹 + 弹体（细长三角，指向当前航向）+ 预判拦截点 + 锁定准星。
       四个都在，才看得出「它在追谁、追到哪儿、追不追得上」；只画一个点的话，
       学生只会看到画面上多了一个红点，然后消失。 */
    App.missiles.forEach(function (m) {
      var hd = m.hd == null ? 0 : m.hd;
      /* 自己发的（制导导弹）画绿、防空拦截弹画红：同一条尾迹线上两种含义，
         颜色分开才不会把「我打出去的」看成「冲我来的」。 */
      var own = m.kind === 'agm';
      var mc = own ? COL.good : COL.bad;
      var mcDim = own ? 'rgba(43,87,53,.34)' : 'rgba(123,42,32,.32)';
      var px = sx(m.x), pz = sz(m.z);
      var tr = m.trail || [];
      for (var k = 1; k < tr.length; k++) {
        var older = (tr.length - k) > tr.length * 0.5;
        line(ctx, sx(tr[k - 1].x), sz(tr[k - 1].z), sx(tr[k].x), sz(tr[k].z),
          older ? mcDim : mc, older ? 1 : 1.2, older ? [2, 4] : [4, 3]);
      }
      var ix = sx(m.tx), iz = sz(m.tz);
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.strokeStyle = COL.ink3;
      ctx.lineWidth = 1;
      ctx.strokeRect(ix - 3.5, iz - 3.5, 7, 7);
      ctx.restore();
      cross(ctx, ix, iz, 2.4, COL.ink3, 1);
      var s = 4.2, ca = Math.cos(hd), sa = Math.sin(hd);
      ctx.beginPath();
      ctx.strokeStyle = mc;
      ctx.lineWidth = 1.3;
      ctx.moveTo(px + sa * s, pz + ca * s);
      ctx.lineTo(px - sa * s * 0.7 + ca * s * 0.8, pz - ca * s * 0.7 - sa * s * 0.8);
      ctx.lineTo(px - sa * s * 0.7 - ca * s * 0.8, pz - ca * s * 0.7 + sa * s * 0.8);
      ctx.closePath();
      ctx.stroke();
      var lk = null;
      App.drones.forEach(function (d) { if (d.id === m.locked && d.alive) lk = d; });
      if (lk) {
        var lx = sx(lk.x), lz = sz(lk.z), g = 7;
        ctx.beginPath();
        ctx.strokeStyle = COL.bad;
        ctx.lineWidth = 1;
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (c) {
          ctx.moveTo(lx + c[0] * g - c[0] * 3, lz + c[1] * g);
          ctx.lineTo(lx + c[0] * g, lz + c[1] * g);
          ctx.lineTo(lx + c[0] * g, lz + c[1] * g - c[1] * 3);
        });
        ctx.stroke();
      }
    });

    /* 照射链：侦察机 → 目标一条虚线，目标外圈一个「被照着」的方框。
       这一层是 s10 的全部可视证据 —— 没有它，学生只会看到导弹凭空命中、凭空脱靶。 */
    App.targets.forEach(function (t) {
      if (t.destroyed) return;
      var las = laseOn(t);
      if (!las.length) return;
      las.forEach(function (d) {
        line(ctx, sx(d.x), sz(d.z), sx(t.x), sz(t.z), COL.good, 1, [3, 3]);
      });
      var bx = sx(t.x), bz = sz(t.z);
      var hw = t.w * App.cam.ppm * 0.5 + 6, hh = t.d * App.cam.ppm * 0.5 + 6;
      ctx.save();
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = COL.good;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(bx - hw, bz - hh, hw * 2, hh * 2);
      ctx.restore();
    });

    /* 特效画在弹体之上：发射烟、命中圈、未命中叉，都是「刚刚发生」的东西 */
    drawFx(ctx);

    /* 自由战场的编辑标记：选中的实线方框 + 出错的目标红虚线框。
       拖完一眼就能看出「我手上是哪一个」和「哪个位置踩线了」。 */
    if (isEditable()) {
      var probs = validateLayout();
      var badT = {}, badD = {};
      probs.forEach(function (p) {
        if (p.level !== 'err') return;
        if (p.code === 'E103' || p.code === 'E104') {
          App.targets.forEach(function (t) { if (p.msg.indexOf(t.id) >= 0 || p.msg.indexOf(t.name) === 0) badT[t.id] = 1; });
        }
        if (p.code === 'E105') {
          App.defenses.forEach(function (d) { if (p.msg.indexOf(d.id) >= 0) badD[d.id] = 1; });
        }
      });
      App.targets.forEach(function (t) {
        if (!badT[t.id]) return;
        var px = sx(t.x), pz = sz(t.z), hw = t.w * App.cam.ppm * 0.5 + 8, hh = t.d * App.cam.ppm * 0.5 + 8;
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = COL.bad;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(px - hw, pz - hh, hw * 2, hh * 2);
        ctx.restore();
      });
      App.defenses.forEach(function (d) {
        if (!badD[d.id]) return;
        circle(ctx, sx(d.x), sz(d.z), 18, COL.bad, 1.2, [3, 3]);
      });

      var sel = editSelObj();
      if (sel) {
        var spx = sx(sel.x), spz = sz(sel.z);
        var rr = App.editSel.kind === 'target'
          ? Math.max(sel.w, sel.d) * App.cam.ppm * 0.5 + 10
          : (sel.r || 4) * App.cam.ppm + 10;
        circle(ctx, spx, spz, rr, COL.ink, 1.4);
        circle(ctx, spx, spz, rr + 4, COL.ink, 1, [2, 3]);
        text(ctx, '选中 ' + sel.id + ' · ' + sel.name, spx, spz - rr - 6, { size: 8.5, color: COL.ink, align: 'center' });
      }
    }

    /* 图框标题栏 + 比例尺 */
    drawTitleBlock(ctx, w, h);
  }

  function drawTitleBlock(ctx, w, h) {
    var bw = 300, bh = 26;
    var x0 = w - bw - 8, y0 = h - bh - 8;
    rect(ctx, x0, y0, bw, bh, COL.l2, 1);
    line(ctx, x0, y0 + 13, x0 + bw, y0 + 13, COL.l1, 1);
    text(ctx, 'SWARM-01 · 无人机蜂群战术单元 2D TACTICAL SIM', x0 + 6, y0 + 10, { size: 8.5, color: COL.ink2 });
    var sc = App.sc || {};
    text(ctx, 'SCALE 1:200 · REV B · ' + String(sc.id || '--').toUpperCase() + ' · ' + (sc.theme || '--'), x0 + 6, y0 + 22, { size: 8, color: COL.ink3 });

    /* 比例尺 100 m */
    var sx0 = 10, sy0 = h - 14;
    var len100 = 100 * App.cam.ppm;
    line(ctx, sx0, sy0, sx0 + len100, sy0, COL.ink2, 1.4);
    line(ctx, sx0, sy0 - 4, sx0, sy0 + 4, COL.ink2, 1);
    line(ctx, sx0 + len100, sy0 - 4, sx0 + len100, sy0 + 4, COL.ink2, 1);
    text(ctx, '100 m', sx0 + len100 / 2, sy0 - 6, { size: 8.5, color: COL.ink3, align: 'center' });

    /* 图例：五种机型五种轮廓，画布上直接能对照。
       五个机型加一句状态说明一共 400 来像素，窄画布上放不下 ——
       放不下就整体抬到标题栏上方一行，别让它压到标题栏上（截图里撞过两次）。 */
    var legendW = 5 * 58 + 118;
    var lx = sx0 + len100 + 22, ly = sy0 - 4;
    /* 图例靠右放：左下角是 boids 权重悬浮窗的默认位置，两样挤在一起谁都看不清。
       右边放不下（窄画布）才退回原位、并整体抬到标题栏上方。 */
    if (x0 - 10 - legendW >= sx0 + len100 + 12) lx = x0 - 10 - legendW;
    else ly = y0 - 9;
    var items = [['R', '侦察', COL.ink], ['A', '攻击', COL.bad], ['D', '诱饵', COL.safety],
      ['L', '中继', COL.good], ['M', '导弹', COL.ink2]];
    items.forEach(function (it, i) {
      var x = lx + i * 58;
      droneIcon(ctx, x, ly, 5, it[0], 0, it[2], true);
      text(ctx, it[0] + ' ' + it[1], x + 9, ly + 3.5, { size: 8.5, color: COL.ink3 });
    });
    text(ctx, '空心 = 失联 · 红叉 = 失控', lx + 5 * 58, ly + 3.5, { size: 8.5, color: COL.ink3 });
  }

  /* ---------------------------------------------------------- 比分板 */
  /* 只在 s11 出现：非对抗关把面板整块收起，不留一个写着 0:0 的空壳。
     数字、领先标记、标尺长度全部由 App.duel 现算，不读日志也不读 DOM，
     所以每帧重算也不会和计分函数漂移。 */
  function renderScore() {
    var panel = $('panel-score');
    var cfg = duelCfg();
    var D = App.duel;
    if (panel) {
      if (!(cfg && D)) panel.setAttribute('hidden', '');
      else panel.removeAttribute('hidden');
    }
    if (!panel || !cfg || !D) return;

    var total = App.targets.length;
    var destroyed = App.targets.filter(function (t) { return t.destroyed; }).length;

    setText('score-atk', D.atk);
    setText('score-def', D.def);
    setText('score-atk-sub', '目标 ' + destroyed + '/' + total + ' · 发现 ' + App.found);
    setText('score-def-sub', '击落 ' + D.kills + ' 架 · 活目标 ' + (total - destroyed));
    setText('duel-side-atk-k', cfg.atkName || '进攻 · 无人机');
    setText('duel-side-def-k', cfg.defName || '防守 · 阵地');

    /* 领先只用「三角 + 更黑」，不用红绿：纸面上两种饱和色一起出现，
       会把工程制图读成游戏 HUD。 */
    var leadA = D.atk > D.def;
    var leadD = D.def > D.atk;
    var sa = $('duel-side-atk');
    var sd = $('duel-side-def');
    if (sa) { if (leadA) sa.classList.add('lead'); else sa.classList.remove('lead'); }
    if (sd) { if (leadD) sd.classList.add('lead'); else sd.classList.remove('lead'); }

    var sum = D.atk + D.def;
    var share = sum > 0 ? D.atk / sum : 0.5;
    var fill = $('duel-meter-fill');
    if (fill && fill.style) fill.style.width = (share * 100).toFixed(1) + '%';

    var left = Math.max(0, (cfg.duration || 180) - D.t);
    var st;
    if (D.over) {
      st = (D.winner === 'atk' ? '进攻方胜' : '防守方胜') + ' · ' + D.why +
        ' · ' + D.atk + ' : ' + D.def + ' · 按 R 再开一局';
    } else if (!App.running) {
      st = '待开局 · 按空格开始 · 一局 ' + fmt(left, 0) + ' s';
    } else if (leadA) {
      st = '进攻方领先 ' + (D.atk - D.def) + ' 分 · 剩 ' + fmt(left, 0) + ' s';
    } else if (leadD) {
      st = '防守方领先 ' + (D.def - D.atk) + ' 分 · 剩 ' + fmt(left, 0) + ' s';
    } else {
      st = '持平 · 剩 ' + fmt(left, 0) + ' s';
    }
    setText('duel-status', st);
    if (D.over) panel.classList.add('done'); else panel.classList.remove('done');
  }

  /* ============================================================ HUD */
  function updateHud() {
    var fps = $('hud-fps');
    if (fps) fps.textContent = fmt(App.fps, 0) + ' FPS';

    var al = aliveDrones();
    setTxt('tel-alive', al.length);
    setTxt('tel-loss', App.losses);
    var lp = App.linkPct == null ? 1 : App.linkPct;
    setTxt('tel-link', fmt(lp * 100, 0) + '%', lp < 0.6 ? 'warn' : 'good');
    var fe = App.formErr || 0;
    setTxt('tel-form', fmt(fe, 1) + ' m', fe > 25 ? 'warn' : '');
    /* 电量：瓶颈是最低的那一架，所以看最小值，不看平均 */
    var minBat = null;
    for (var bi = 0; bi < al.length; bi++) {
      if (minBat == null || al[bi].battery < minBat) minBat = al[bi].battery;
    }
    var batV = $('tel-battery'), batFill = $('tel-battery-fill'), batNote = $('tel-battery-note');
    var batCls = minBat == null ? '' : (minBat <= 20 ? 'bad' : (minBat <= 50 ? 'warn' : ''));
    if (batV) {
      batV.textContent = minBat == null ? '--' : fmt(minBat, 0) + '%';
      batV.className = 'bat-v' + (batCls ? ' ' + batCls : '');
    }
    if (batFill) {
      batFill.style.width = (minBat == null ? 0 : clamp(minBat, 0, 100)) + '%';
      batFill.className = batCls;
    }
    if (batNote) {
      var batText = minBat == null ? '机群已不在'
        : (minBat <= 20 ? 'A103 电量告急 · 立刻返航'
          : (minBat <= 50 ? '偏低 · 留意返航' : '余量充足'));
      if (batNote.textContent !== batText) batNote.textContent = batText;
      batNote.className = 'bat-note' + (batCls ? ' ' + batCls : '');
    }
    setTxt('tel-time', fmt(App.t, 1) + 's');
    var M = App.mission;
    setTxt('tel-mission', M.steps.length ? (M.pc + '/' + M.steps.length) : '--');

    /* 判据 */
    App.goal = evalGoal();
    var hint = $('task-goal-hint');
    if (hint) {
      if (!App.goal.checks.length) hint.textContent = '';
      else if (App.goal.pass) hint.textContent = '目标达成';
      else {
        var bad = App.goal.checks.filter(function (c) { return !c.ok; }).slice(0, 3);
        hint.textContent = '未达成 · ' + bad.map(function (c) { return c.label + ' ' + c.val + '（需 ' + c.need + '）'; }).join(' · ');
      }
    }

    drawInstruments();
    renderScore();
    renderCmds();
    renderAttacks();
    renderSelect();
    renderSolo();
  }

  /* 右栏「指令点」列表：编号 / 坐标 / 指派几架 / 状态 */
  var cmdSig = '';
  function renderCmds() {
    var host = $('cmd-list');
    var empty = $('cmd-empty');
    if (!host) return;
    /* 每帧都调，但只有内容变了才重建 DOM */
    var sig = App.cmds.map(function (c) {
      return c.id + ':' + c.state + ':' + fmt(c.t, 1) + ':' + c.who.length + ':' + fmt(c.dist == null ? -1 : c.dist, 0);
    }).join('|');    if (sig === cmdSig) return;
    cmdSig = sig;
    host.textContent = '';
    App.cmds.slice().reverse().forEach(function (c) {
      var row = mk('li', 'cmd-row ' + c.state);
      row.appendChild(mk('b', 'cmd-id', c.id));
      row.appendChild(mk('span', 'cmd-pos', fmt(c.x, 0) + ', ' + fmt(c.z, 0)));
      row.appendChild(mk('span', 'cmd-n', c.who.length + ' 架'));
      var st = c.state === 'reached' ? ('抵达 ' + fmt(c.t, 1) + 's')
        : (c.state === 'lost' ? '执行机损失'
          : '飞行 ' + fmt(c.t, 1) + 's · 差 ' + fmt(c.dist == null ? 0 : c.dist, 0) + ' m');
      row.appendChild(mk('span', 'cmd-st', st));
      /* 每行一个取消按钮：点地图上的点也能取消，这里再给一条明确的路 */
      var bx = mk('button', 'btn btn-mini cmd-x', '取消');
      bx.setAttribute('data-cmd-cancel', c.id);
      bx.addEventListener('click', function () { cancelCmd(c); });
      row.appendChild(bx);
      host.appendChild(row);
    });
    if (empty) {
      if (App.cmds.length) empty.setAttribute('hidden', '');
      else empty.removeAttribute('hidden');
    }
  }

  function setTxt(id, v, cls) {
    var e = $(id);
    if (!e) return;
    e.textContent = String(v);
    e.setAttribute('class', 'tel-v' + (cls ? ' ' + cls : ''));
  }

  /* 三块仪器屏：链路 / 队形 / 威胁 */
  function drawInstruments() {
    drawSeries('instr-link', function (s) { return s.linkPct; }, 0, 1, CRT.lime, '连通率');
    drawSeries('instr-form', function (s) { return s.formErr; }, 0, 40, CRT.amber, '队形误差 m');
    drawSeries('instr-threat', function (s) { return s.losses; }, 0, 20, CRT.red, '累计损失');
    var cap = $('instr-cap');
    if (cap) cap.textContent = '采样 ' + App.series.length + ' 点 · 窗口 60 s';
  }

  function drawSeries(id, pick, lo, hi, color, label) {
    var cv = $(id);
    if (!cv) return;
    var ctx = cv.getContext('2d');
    if (!ctx) return;
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    var w = cv.clientWidth || 280, h = cv.clientHeight || 54;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    /* 暗玻璃底：不加这一层，曲线就是画在浅灰纸上，没有「屏」的感觉 */
    ctx.fillStyle = CRT.bg;
    ctx.fillRect(0, 0, w, h);

    var padL = 5, padR = 5, padT = 16, padB = 5;
    var W = w - padL - padR, H = h - padT - padB;

    /* 网格：磷光屏上的刻度线是暗的，不能抢曲线 */
    for (var k = 0; k <= 4; k++) {
      var yy = padT + (H * k) / 4;
      line(ctx, padL, yy, padL + W, yy, CRT.grid, 1);
    }

    var data = App.series.slice(-300);
    if (data.length > 1) {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      /* 描迹自带一点辉光：荧光粉被电子打到会散开，这就是「磷光」的来源 */
      ctx.shadowBlur = 4;
      ctx.shadowColor = color;
      data.forEach(function (s, i) {
        var v = clamp((pick(s) - lo) / (hi - lo), 0, 1);
        var xx = padL + (W * i) / (data.length - 1);
        var yy = padT + H * (1 - v);
        if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
      });
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    text(ctx, label, padL, padT - 5, { size: 10, color: CRT.dim });
    var last = data.length ? pick(data[data.length - 1]) : 0;
    text(ctx, fmt(last, 2), padL + W, padT - 5, { size: 10.5, color: CRT.amberHi, align: 'right' });
  }

  /* ============================================================ 面板渲染 */
  /* 画布左上角的操作提示：s11 是「编辑」，其余关是「指挥」。
     同一块地方两种活儿，提示对不上就会让人按错（点目标本来是要打的，在 s11 是选中）。 */
  function renderOpHint() {
    var host = $('op-hint');
    if (!host) return;
    host.textContent = '';
    var items;
    if (isEditable() && isEditing()) {
      items = [['点目标', '选中 / 拖动'], ['点按钮', '再点地图落'], ['Delete', '删选中'],
               ['方向键', '微调 2 m'], ['E', '去试玩'], ['拖空地', '平移'], ['滚轮', '缩放']];
    } else if (isEditable()) {
      items = [['点击目标', '指派攻击'], ['点击空地', '落指令点'], ['点击飞机', '选中'],
               ['E', '回编辑'], ['拖拽', '平移'], ['滚轮', '缩放']];
    } else {
      items = [['点击空地', '落指令点'], ['点击飞机', '选中'], ['点击指令点', '取消'],
               ['点击目标', '指派攻击'], ['拖拽', '平移'], ['滚轮', '缩放']];
    }
    items.forEach(function (it, i) {
      if (i) host.appendChild(mk('span', 'op-sep', '·'));
      host.appendChild(mk('b', 'op-k', it[0]));
      host.appendChild(mk('span', 'op-t', it[1]));
    });
  }

  /* 规则表的一行：左边标签、右边分值 —— 分值用等宽字体，两栏才对得齐 */
  function fillRuleList(host, rows) {
    if (!host) return;
    host.textContent = '';
    (rows || []).forEach(function (r) {
      var li = mk('li', '');
      li.appendChild(mk('span', '', r[0]));
      li.appendChild(mk('b', '', r[1]));
      host.appendChild(li);
    });
  }

  function renderTask() {
    var sc = App.sc;
    if (!sc) return;
    setText('brief-no', String(sc.id || '').replace('s', ''));
    setText('task-title', sc.name);
    setText('task-subtitle', sc.en);
    setText('brief-diff', '●'.repeat(sc.difficulty || 1) + '○'.repeat(Math.max(0, 5 - (sc.difficulty || 1))));
    setText('brief-min', (sc.minutes || 0) + ' 分钟');
    setText('brief-spawn', sc.spawn || '--');
    setText('brief-theme', ({ day: '白昼', dusk: '黄昏', night: '夜间' })[sc.theme] || sc.theme || '--');
    var dcfg = sc.duel || null;
    /* 自由战场的左栏从「任务书」变成「规则书」：这一关没有标准答案，
       只有一套要你自己权衡的交换比。 */
    setText('brief-desc', dcfg ? (dcfg.intro || '') : (sc.goalDetail || ''));

    var steps = $('task-steps');
    if (steps) {
      steps.textContent = '';
      (sc.steps || []).forEach(function (s, i) {
        var li = mk('li', '');
        li.appendChild(mk('span', 'step-num', pad2(i + 1)));
        li.appendChild(mk('span', '', s));
        steps.appendChild(li);
      });
    }

    var teach = $('task-teach');
    if (teach) {
      var L = (SWD.LESSONS || []).filter(function (x) { return (x.scenarios || []).indexOf(sc.id) >= 0; })[0];
      teach.textContent = L ? ('第 ' + L.no + ' 讲 · ' + L.title + '：' + L.goal) : '';
    }

    /* 对抗规则表：文字从 sc.duel 的分值表生成 —— 改分值时不用回头改这里，
       左栏的说明和右栏的计分必然一致。 */
    var dbox = $('task-duel');
    if (dbox) {
      if (!dcfg) {
        dbox.setAttribute('hidden', '');
      } else {
        dbox.removeAttribute('hidden');
        setText('duel-duration', '一局 ' + (dcfg.duration || 180) + ' s');
        setText('duel-atk-name', dcfg.atkName || '进攻 · 无人机');
        setText('duel-def-name', dcfg.defName || '防守 · 阵地');
        var TNAME = { post: '指挥所', depot: '油料库', radar: '雷达站', vehicle: '车辆' };
        var DNAME = { R: '侦察机', A: '攻击机', D: '诱饵机', L: '中继机', M: '导弹机' };
        var A = dcfg.atk || {}, B = dcfg.def || {};
        var atkRows = [], defRows = [];
        ['post', 'depot', 'radar', 'vehicle'].forEach(function (k) {
          if (A[k]) atkRows.push(['摧毁' + (TNAME[k] || k), '+' + A[k]]);
        });
        if (A.found) atkRows.push(['首次发现', '+' + A.found]);
        ['R', 'A', 'D', 'L', 'M'].forEach(function (k) {
          if (B[k]) defRows.push(['击落' + (DNAME[k] || k), '+' + B[k]]);
        });
        if (B.jam) defRows.push(['干扰致死再加', '+' + B.jam]);
        if (B.hold) defRows.push(['每个活目标 / ' + (B.holdEvery || 5) + ' s', '+' + B.hold]);
        fillRuleList($('duel-atk-list'), atkRows);
        fillRuleList($('duel-def-list'), defRows);
        /* 两本账：数字取 duel.atkBudget / defBudget，与布局窗的点数条同源。
           逐段 append 而不是拼 innerHTML —— 迷你 DOM 不实现 innerHTML。 */
        var poolsEl = $('duel-pools');
        if (poolsEl) {
          poolsEl.textContent = '';
          poolsEl.appendChild(mk('span', '', '进攻 '));
          poolsEl.appendChild(mk('b', '', String(dcfg.atkBudget || 0)));
          poolsEl.appendChild(mk('span', '', ' 点买无人机 · 防守 '));
          poolsEl.appendChild(mk('b', '', String(dcfg.defBudget || 0)));
          poolsEl.appendChild(mk('span', '', ' 点买阵地 · 两本账不能互借'));
        }
        setText('duel-win', '胜负：目标全毁 → 进攻方胜；机群全灭 → 防守方胜；' +
          (dcfg.duration || 180) + ' s 到点 → 分高者胜（平局算守住）。');
      }
    }
    var quiz = $('task-quiz');
    if (quiz) {
      var L2 = (SWD.LESSONS || []).filter(function (x) { return (x.scenarios || []).indexOf(sc.id) >= 0; })[0];
      quiz.textContent = L2 && L2.questions && L2.questions.length ? ('想一想：' + L2.questions[0]) : '';
    }
  }

  function setText(id, v) {
    var e = $(id);
    if (e) e.textContent = v == null ? '' : String(v);
  }

  function renderModbar() {
    var slotForm = $('slot-form');
    if (slotForm) {
      slotForm.textContent = '';
      (SWD.FORMS || []).forEach(function (f) {
        var b = mk('button', 'btn' + (App.form === f.id ? ' on' : ''), f.name);
        b.setAttribute('data-form', f.id);
        b.addEventListener('click', function () {
          App.form = f.id;
          renderModbar();
          logLine('队形 → ' + f.name, '');
        });
        slotForm.appendChild(b);
      });
    }

    var slotSp = $('slot-spacing');
    if (slotSp) {
      slotSp.textContent = '';
      var inp = doc.createElement('input');
      inp.setAttribute('type', 'range');
      inp.setAttribute('min', String((C.form && C.form.spacingMin) || 6));
      inp.setAttribute('max', String((C.form && C.form.spacingMax) || 30));
      inp.setAttribute('step', '1');
      inp.setAttribute('value', String(App.spacing));
      inp.value = String(App.spacing);
      inp.addEventListener('input', function () {
        App.spacing = Number(inp.value);
        var b = $('spacing-val');
        if (b) b.textContent = App.spacing + ' m';
      });
      slotSp.appendChild(inp);
      var val = mk('b', 'mono', App.spacing + ' m');
      val.setAttribute('id', 'spacing-val');
      slotSp.appendChild(val);
    }

    var slotW = $('slot-weights');
    if (slotW) {
      slotW.textContent = '';
      var presets = [
        { id: 'def', name: '默认', w: { wSep: 1.6, wAli: 0.9, wCoh: 0.5, wForm: 1.4 } },
        { id: 'nose', name: '无分离', w: { wSep: 0, wAli: 0.9, wCoh: 0.5, wForm: 1.4 } },
        { id: 'noali', name: '无对齐', w: { wSep: 1.6, wAli: 0, wCoh: 0.5, wForm: 1.4 } },
        { id: 'nofor', name: '无队形', w: { wSep: 1.6, wAli: 0.9, wCoh: 0.5, wForm: 0 } }
      ];
      presets.forEach(function (p) {
        var b = mk('button', 'btn btn-sm', p.name);
        b.setAttribute('data-preset', p.id);
        b.addEventListener('click', function () {
          App.weights = { wSep: p.w.wSep, wAli: p.w.wAli, wCoh: p.w.wCoh, wForm: p.w.wForm };
          renderWeights();
          logLine('权重预设 → ' + p.name, '');
        });
        slotW.appendChild(b);
      });
    }

    var desc = $('module-desc');
    if (desc) {
      var f = (SWD.FORMS || []).filter(function (x) { return x.id === App.form; })[0];
      desc.textContent = f ? (f.en + ' · ' + f.note) : '';
    }

    renderSelect();
  }

  /* 快速选择：一键选中某一类无人机（或全选 / 清空） */
  var selSig = '';
  function renderSelect() {
    var host = $('slot-select');
    if (!host) return;
    var al = aliveDrones();
    /* 机型表从 data.js 的 DRONE_KINDS 来，不在这里手写 R/A/D ——
       上一版就是手写的，加了中继型之后快速选择里一直缺一个「中继 L」。 */
    var list = (SWD.DRONE_KINDS && SWD.DRONE_KINDS.length) ? SWD.DRONE_KINDS : [
      { type: 'R', short: '侦察' }, { type: 'A', short: '攻击' },
      { type: 'D', short: '诱饵' }, { type: 'L', short: '中继' },
      { type: 'M', short: '导弹' }
    ];
    var nBy = {}, selBy = {};
    list.forEach(function (k) {
      nBy[k.type] = al.filter(function (d) { return d.type === k.type; }).length;
      selBy[k.type] = App.sel.filter(function (d) { return d.type === k.type; }).length;
    });

    /* 每帧都可能调，只有数量变了才重建 DOM */
    var sig = [al.length, App.sel.length]
      .concat(list.map(function (k) { return k.type + '=' + nBy[k.type] + '/' + selBy[k.type]; }))
      .join(',');
    if (sig === selSig) return;
    selSig = sig;

    host.textContent = '';
    var items = [{ id: 'all', name: '全部', n: al.length, on: App.sel.length === al.length && al.length > 0 }];
    list.forEach(function (k) {
      items.push({
        id: k.type,
        name: (k.short || k.type) + ' ' + k.type,
        n: nBy[k.type],
        on: selBy[k.type] > 0 && selBy[k.type] === nBy[k.type]
      });
    });
    items.push({ id: 'none', name: '清空', n: -1, on: App.sel.length === 0 });
    items.forEach(function (it) {
      var b = mk('button', 'btn btn-sm' + (it.on ? ' on' : ''), it.name + (it.n >= 0 ? ' ' + it.n : ''));
      b.setAttribute('data-sel', it.id);
      b.addEventListener('click', function () { selectKind(it.id); });
      host.appendChild(b);
    });
  }

  function selectKind(kind) {
    var al = aliveDrones();
    if (kind === 'all') App.sel = al.slice();
    else if (kind === 'none') App.sel = [];
    else App.sel = al.filter(function (d) { return d.type === kind; });
    renderSelect();
    if (kind === 'none') logLine('取消选择', '');
    else logLine('快速选择 · ' + App.sel.length + ' 架' + (kind === 'all' ? '（全部）' : '（' + kind + ' 型）'), '');
  }

  function renderWeights() {
    var host = $('weight-params');
    if (!host) return;
    host.textContent = '';
    var rows = [
      { k: 'wSep', name: '分离 SEP', min: 0, max: 3, step: 0.1 },
      { k: 'wAli', name: '对齐 ALI', min: 0, max: 3, step: 0.1 },
      { k: 'wCoh', name: '聚合 COH', min: 0, max: 3, step: 0.1 },
      { k: 'wForm', name: '队形 FORM', min: 0, max: 3, step: 0.1 }
    ];
    rows.forEach(function (r) {
      var row = mk('div', 'param');
      row.appendChild(mk('span', 'param-k', r.name));
      var inp = doc.createElement('input');
      inp.setAttribute('type', 'range');
      inp.setAttribute('min', String(r.min));
      inp.setAttribute('max', String(r.max));
      inp.setAttribute('step', String(r.step));
      inp.setAttribute('value', String(App.weights[r.k]));
      inp.value = String(App.weights[r.k]);
      inp.addEventListener('input', function () {
        App.weights[r.k] = Number(inp.value);
        var b = row.querySelector('.param-val');
        if (b) b.textContent = fmt(App.weights[r.k], 1);
      });
      row.appendChild(inp);
      row.appendChild(mk('span', 'param-val', fmt(App.weights[r.k], 1)));
      host.appendChild(row);
    });
  }

  function renderAlarms() {
    var host = $('alarm-list');
    var empty = $('alarm-empty');
    if (!host) return;
    host.textContent = '';
    App.alarms.forEach(function (a) {
      var li = mk('li', 'alarm-item ' + (a.level === 'fault' ? 'bad' : 'warn'));
      li.appendChild(mk('span', 'alarm-code', a.code));
      li.appendChild(mk('span', 'alarm-msg', a.name + ' · ' + a.msg));
      host.appendChild(li);
    });
    if (empty) empty.toggleAttribute ? empty.toggleAttribute('hidden', App.alarms.length > 0) : null;
    if (empty) { if (App.alarms.length) empty.setAttribute('hidden', ''); else empty.removeAttribute('hidden'); }
  }

  function logLine(msg, level) {
    App.log.push({ t: App.t, msg: msg, level: level || '' });
    if (App.log.length > 60) App.log.shift();
    renderLog();
  }

  function renderLog() {
    var host = $('log');
    if (!host) return;
    host.textContent = '';
    App.log.slice(-3).forEach(function (l) {
      var sp = mk('span', 'log-line ' + (l.level || ''));
      sp.appendChild(mk('span', 'log-ts', fmt(l.t, 1) + 's'));
      sp.appendChild(mk('span', '', l.msg));
      host.appendChild(sp);
    });
  }

  /* ------------------------------------------------------------ 对比记录 */
  var runs = [];

  function renderRuns() {
    var host = $('runs-list');
    var empty = $('runs-empty');
    if (!host) return;
    host.textContent = '';
    runs.forEach(function (r, i) {
      var row = mk('div', 'runs-row');
      row.appendChild(mk('b', '', pad2(i + 1)));
      var sp = mk('span', '');
      sp.textContent = r.text;
      row.appendChild(sp);
      host.appendChild(row);
    });
    if (empty) {
      if (runs.length) empty.setAttribute('hidden', '');
      else empty.removeAttribute('hidden');
    }
  }

  function addRun() {
    var al = aliveDrones();
    var lp = App.linkPct == null ? 1 : App.linkPct;
    var ok = App.goal && App.goal.pass;
    runs.push({
      text: App.form + ' · 间距 ' + App.spacing + ' · SEP ' + fmt(App.weights.wSep, 1) +
        ' · 误差 ' + fmt(App.formErr || 0, 1) + ' m · 链路 ' + fmt(lp * 100, 0) +
        '% · 损失 ' + App.losses + ' · 存活 ' + al.length + (ok ? ' · 达标' : '')
    });
    if (runs.length > 8) runs.shift();
    renderRuns();
    toast('已记下第 ' + runs.length + ' 行');
  }

  /* ------------------------------------------------------------ Toast */
  var toastT = 0;
  function toast(msg) {
    var e = $('toast');
    if (!e) return;
    e.textContent = msg;
    e.classList.add('on');
    toastT = 1.6;
  }

  /* ------------------------------------------------------------ 顶栏同步 */
  function syncTopbar() {
    var run = $('btn-run');
    if (run) {
      run.textContent = App.paused ? (App.running ? '继续' : '运行') : '暂停';
      run.setAttribute('class', 'btn btn-primary' + (App.paused ? '' : ' on'));
    }
  }

  function buildSelects() {
    var sel = $('sel-scenario');
    if (sel) {
      sel.textContent = '';
      (SWD.SCENARIOS || []).forEach(function (sc) {
        var o = doc.createElement('option');
        o.setAttribute('value', sc.id);
        o.textContent = sc.id.toUpperCase() + ' · ' + sc.name;
        sel.appendChild(o);
      });
      sel.addEventListener('change', function () {
        loadScenario(sel.value);
        /* 场景也写进地址栏，刷新后还停在这一关 */
        try { root.history.replaceState(null, '', '#' + sel.value); } catch (e) { /* file:// 可能被拒 */ }
      });
    }
    var sp = $('sel-speed');
    if (sp) {
      sp.textContent = '';
      ((C.sim && C.sim.timeScale) || [0.25, 0.5, 1, 2, 4]).forEach(function (k) {
        var o = doc.createElement('option');
        o.setAttribute('value', String(k));
        o.textContent = '×' + k;
        sp.appendChild(o);
      });
      sp.addEventListener('change', function () { App.timeScale = Number(sp.value) || 1; });
    }
  }

  /* ============================================================ 交互 */
  function bindUi() {
    var run = $('btn-run');
    if (run) run.addEventListener('click', toggleRun);

    var reset = $('btn-reset');
    if (reset) reset.addEventListener('click', function () { loadScenario(App.sc ? App.sc.id : 's01'); });

    var help = $('btn-help');
    if (help) help.addEventListener('click', function () { var h = $('help'); if (h) h.classList.add('on'); });
    var hc = $('btn-help-close');
    if (hc) hc.addEventListener('click', function () { var h = $('help'); if (h) h.classList.remove('on'); });

    var add = $('btn-run-add');
    if (add) add.addEventListener('click', addRun);
    var clr = $('btn-runs-clear');
    if (clr) clr.addEventListener('click', function () { runs = []; renderRuns(); });

    var cclr = $('btn-cmd-clear');
    if (cclr) cclr.addEventListener('click', function () {
      App.cmds = [];
      App.drones.forEach(function (d) { d.cmdId = null; });
      renderCmds();
      logLine('清空指令点', '');
    });

    var cundo = $('btn-cmd-undo');
    if (cundo) cundo.addEventListener('click', undoCmd);

    /* 布局编辑器（s11）：三个工具按钮 */
    var ldel = $('btn-lay-del');
    if (ldel) ldel.addEventListener('click', removeSel);
    var lsave = $('btn-lay-save');
    if (lsave) lsave.addEventListener('click', saveLayout);
    var lreset = $('btn-lay-reset');
    if (lreset) lreset.addEventListener('click', resetLayout);
    var lmode = $('lay-mode');
    if (lmode) {
      Array.prototype.forEach.call(lmode.querySelectorAll('button[data-mode]'), function (b) {
        b.addEventListener('click', function () { setEditMode(b.getAttribute('data-mode')); });
      });
    }

    var sall = $('btn-solo-all');
    if (sall) sall.addEventListener('click', function () {
      var list = soloDrones();
      if (!list.length) { toast('没有脱离编队的飞机'); return; }
      list.forEach(function (d) { setSolo(d, false); });
      logLine('全部归队 · ' + list.length + ' 架', 'good');
    });

    var q = $('sel-quality');
    if (q) q.addEventListener('change', function () { App.quality = q.value; });

    /* 画布：点击 / 拖拽 / 滚轮 */
    var cv = $('scene');
    if (cv) {
      var down = null;   /* {px,py,cx,cz,moved} —— px/py 是画布局部坐标 */
      cv.addEventListener('pointerdown', function (e) {
        var p = localPt(e);
        down = { px: p.x, py: p.y, cx: App.cam.cx, cz: App.cam.cz, moved: false };
        /* 自由战场：按在目标 / 防御上不是「拖画面」，是「拖那个东西」 */
        if (isEditing()) {
          var eh = editHit(p.x, p.y);
          if (eh) down.site = { kind: eh.kind, obj: eh.obj, ox: eh.obj.x, oz: eh.obj.z };
        }
        if (cv.setPointerCapture) { try { cv.setPointerCapture(e.pointerId); } catch (err) { } }
      });

      cv.addEventListener('pointermove', function (e) {
        var p = localPt(e);
        App.hover = { x: p.x, y: p.y };
        if (!down) return;
        var dx = p.x - down.px, dy = p.y - down.py;
        if (!down.moved && Math.abs(dx) + Math.abs(dy) > 4) {
          down.moved = true;
          cv.style.cursor = 'grabbing';
        }
        if (down.moved && down.site) {
          /* 拖阵地：世界坐标增量 = 像素增量 / ppm。夹在场地里，
             免得一松手就触发 E103 越界（想踩线可以往边上拖到底）。 */
          var site = down.site;
          var nx = clamp(site.ox + dx / App.cam.ppm, FIELD.minX + 6, FIELD.maxX - 6);
          var nz = clamp(site.oz + dy / App.cam.ppm, FIELD.minZ + 6, FIELD.maxZ - 6);
          var sdx = nx - site.obj.x, sdz = nz - site.obj.z;
          site.obj.x = nx; site.obj.z = nz;
          moveSite(site.kind, site.obj, sdx, sdz);
          return;
        }
        if (down.moved) {
          /* 拖拽 = 平移画面（不再误落指令点） */
          App.cam.cx = down.cx - dx / App.cam.ppm;
          App.cam.cz = down.cz - dy / App.cam.ppm;
        }
      });

      cv.addEventListener('pointerup', function (e) {
        var p = localPt(e);
        var px = p.x, py = p.y;
        var wasDrag = down && down.moved;
        var site = down && down.site;
        down = null;
        cv.style.cursor = 'crosshair';

        /* 自由战场优先：拖完了 / 只是点了一下 */
        if (site) {
          if (wasDrag) {
            rebuildTerrain();     /* 松手才重建：大门、进场路要跟着新位置重算 */
            renderLayout();
          } else {
            selectEdit(site.kind, site.obj);
          }
          return;
        }
        if (wasDrag) return;   /* 拖拽结束，不落点 */

        /* 自由战场：手里拿着一个「要放的东西」，点哪落哪 */
        if (isEditing() && App.arm) {
          addSite(App.arm.kind, App.arm.type, wx(px), wz(py));
          return;
        }

        /* 1) 点无人机 → 选中 */
        var hit = null, hd = 16;
        aliveDrones().forEach(function (d) {
          var dd = dist(px, py, sx(d.x), sz(d.z));
          if (dd < hd) { hd = dd; hit = d; }
        });
        if (hit) {
          if (e.shiftKey) {
            var i = App.sel.indexOf(hit);
            if (i >= 0) App.sel.splice(i, 1); else App.sel.push(hit);
          } else App.sel = [hit];
          renderSelect();
          logLine('选中 ' + hit.id + (App.sel.length > 1 ? ' · 共 ' + App.sel.length + ' 架' : ''), '');
          return;
        }

        /* 2) 点指令点 → 取消它（这就是「取消设定的点位」） */
        var cc = cmdAt(px, py, 16);
        if (cc) { cancelCmd(cc); return; }

        /* 3) 点目标 → 指派攻击 */
        var tg = null, td = 1e9;
        App.targets.forEach(function (t) {
          if (!t.found || t.destroyed) return;
          var dd = dist(px, py, sx(t.x), sz(t.z));
          if (dd < 22 && dd < td) { td = dd; tg = t; }
        });
        if (tg) {
          var force = strikeForce(tg, App.sel);
          if (!force.length) { toast('没有可用的打击兵力（攻击机或导弹机）'); return; }
          force.forEach(function (d) {
            cmdAttack(d, tg);
            /* 单架攻击也脱离编队，否则会被队形力拽住 */
            if (force.length === 1 && !d.solo) setSolo(d, true);
          });
          logLine('手动指派 · ' + force.length + ' 架 → ' + tg.name, '');
          renderSolo();
          return;
        }

        /* 4) 点空地 → 落一个可见的指令点 */
        var gx = clamp(wx(px), FIELD.minX + 6, FIELD.maxX - 6);
        var gz = clamp(wz(py), FIELD.minZ + 6, FIELD.maxZ - 6);
        addCmd(gx, gz, App.sel.length ? App.sel : aliveDrones());
      });

      cv.addEventListener('pointercancel', function () { down = null; cv.style.cursor = 'crosshair'; });
      cv.addEventListener('pointerleave', function () { App.hover = null; });

      cv.addEventListener('wheel', function (e) {
        var k = e.deltaY > 0 ? 0.9 : 1.1;
        App.cam.ppm = clamp(App.cam.ppm * k, 0.4, 12);
        if (e.preventDefault) e.preventDefault();
      });
    }

    /* 键盘 */
    doc.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      var k = e.key;
      if (k === ' ') { toggleRun(); if (e.preventDefault) e.preventDefault(); }
      else if (k === 'r' || k === 'R') loadScenario(App.sc ? App.sc.id : 's01');
      else if (k === 'f' || k === 'F') fitView();
      else if (k === 'a' || k === 'A') selectKind('all');
      else if (k === '1') selectKind('R');
      else if (k === '2') selectKind('A');
      else if (k === '3') selectKind('D');
      else if (k === 'e' || k === 'E') { if (isEditable()) setEditMode(App.mode === 'edit' ? 'play' : 'edit'); }
      else if (k === 'Escape') {
        selectKind('none');
        var h = $('help'); if (h) h.classList.remove('on');
        if (App.arm || App.editSel) { App.arm = null; App.editSel = null; renderLayout(); }
      }
      else if (k === 's' || k === 'S') toggleSoloSel();
      else if (k === 'z' || k === 'Z') undoCmd();
      else if (k === 'Backspace') { undoCmd(); if (e.preventDefault) e.preventDefault(); }
      else if (k === 'Delete') {
        /* 自由战场：Delete 删掉选中的目标 / 防御 */
        if (isEditable() && App.editSel) { removeSel(); if (e.preventDefault) e.preventDefault(); }
      }
      else if (isEditable() && App.editSel && /^Arrow(Up|Down|Left|Right)$/.test(k)) {
        /* 方向键微调 2 m：拖拽能到 100 m，能到 2 m 才叫摆位 */
        var o = editSelObj();
        if (o) {
          var step = (e.shiftKey ? 10 : 2);
          var mx = k === 'ArrowLeft' ? -step : (k === 'ArrowRight' ? step : 0);
          var mz = k === 'ArrowUp' ? -step : (k === 'ArrowDown' ? step : 0);
          var nx2 = clamp(o.x + mx, FIELD.minX + 6, FIELD.maxX - 6);
          var nz2 = clamp(o.z + mz, FIELD.minZ + 6, FIELD.maxZ - 6);
          moveSite(App.editSel.kind, o, nx2 - o.x, nz2 - o.z);
          o.x = nx2; o.z = nz2;
          rebuildTerrain();
          renderLayout();
          if (e.preventDefault) e.preventDefault();
        }
      }
    });

    if (root.addEventListener) {
      root.addEventListener('resize', function () { fitView(); });
    }
  }

  function toggleRun() {
    if (!App.running) {
      App.running = true;
      App.paused = false;
      if (App.mission.status === 'idle' && App.mission.steps.length) App.mission.status = 'run';
      logLine('开始运行', '');
    } else {
      App.paused = !App.paused;
      logLine(App.paused ? '暂停' : '继续', '');
    }
    syncTopbar();
  }

  /* ============================================================ 启动 */
  /* 支持 #s03 这样的深链：老师可以直接把某一关的链接发给学生，
     不用再口头说「打开后自己在下拉框里选第 3 个」。
     正则写成「s + 两位数字」而不是 s0[1-8]：上一版多加两关以后，
     #s08 / #s09 会被这条正则静默挡掉、回落 s01，链接照样能打开，
     只是打开的不是那一关 —— 这种错最难发现。 */
  function scenarioFromHash() {
    var h = String((root.location && root.location.hash) || '').replace(/^#/, '').toLowerCase();
    if (!/^s\d\d$/.test(h)) return null;
    return scenarioById(h) ? h : null;
  }

  /* 悬浮窗（权重 / 布局编辑共用一套「拖动 + 收起 + 记住位置」）。
   * 默认位置写在 CSS 里（跟着左栏宽、右栏宽与日志条高算），这里只管交互，
   * 并把结果记到 localStorage —— 每个老师摆窗子的习惯不一样，记住比记住位置重要。 */
  function makeFloat(panelId, headId, foldId, key, defW, defH) {
    var el = $(panelId);
    if (!el) return null;
    var head = $(headId);
    var fold = $(foldId);
    var drag = null;

    function winW() { return (root.innerWidth || (doc.documentElement && doc.documentElement.clientWidth) || 1280); }
    function winH() { return (root.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 800); }
    function box() {
      return el.getBoundingClientRect
        ? el.getBoundingClientRect()
        : { left: 0, top: 0, width: defW, height: defH };
    }

    function place(left, top) {
      var b = box();
      var w = b.width || defW, h = b.height || defH;
      var maxL = winW() - w - 6, maxT = winH() - h - 6;
      left = Math.max(6, Math.min(maxL, left));
      top = Math.max(6, Math.min(maxT, top));
      el.style.left = left + 'px';
      el.style.top = top + 'px';
      el.style.right = 'auto';
      el.style.bottom = 'auto';
    }

    function save(collapsed) {
      var b = box();
      try {
        root.localStorage.setItem(key, JSON.stringify({
          left: Math.round(b.left), top: Math.round(b.top), collapsed: !!collapsed
        }));
      } catch (e) { /* file:// 下 localStorage 可能被禁，不记住也不影响用 */ }
    }

    function restore() {
      var raw = null;
      try { raw = root.localStorage.getItem(key); } catch (e) { raw = null; }
      if (!raw) return;
      var p = null;
      try { p = JSON.parse(raw); } catch (e) { p = null; }
      if (!p) return;
      if (typeof p.left === 'number' && typeof p.top === 'number') place(p.left, p.top);
      if (p.collapsed) el.classList.add('collapsed');
    }

    if (fold) {
      fold.addEventListener('click', function () {
        var on = el.classList.toggle('collapsed');
        fold.textContent = on ? '+' : '−';
        fold.title = on ? '展开' : '收起';
        save(on);
      });
    }

    if (head) {
      head.addEventListener('pointerdown', function (e) {
        if (e.target === fold) return;
        var b = box();
        drag = { dx: (e.clientX || 0) - b.left, dy: (e.clientY || 0) - b.top };
        el.classList.add('dragging');
        try { head.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器没有指针捕获 */ }
        if (e.preventDefault) e.preventDefault();
      });
      head.addEventListener('pointermove', function (e) {
        if (!drag) return;
        place((e.clientX || 0) - drag.dx, (e.clientY || 0) - drag.dy);
      });
      function endDrag() {
        if (!drag) return;
        drag = null;
        el.classList.remove('dragging');
        save(el.classList.contains('collapsed'));
      }
      head.addEventListener('pointerup', endDrag);
      head.addEventListener('pointercancel', endDrag);
    }

    restore();
    if (fold && el.classList.contains('collapsed')) { fold.textContent = '+'; fold.title = '展开'; }
    return el;
  }

  function initFloatPanel() {
    makeFloat('panel-weights', 'fp-weights-head', 'btn-weights-fold', 'sim.float.weights', 236, 140);
    makeFloat('panel-layout', 'fp-layout-head', 'btn-layout-fold', 'sim.float.layout', 248, 300);
  }

  function init() {
    buildSelects();
    bindUi();
    initFloatPanel();
    loadScenario(scenarioFromHash() || 's01');
    if (root.requestAnimationFrame) root.requestAnimationFrame(frame);
  }

  App.init = init;
  App.loadScenario = loadScenario;
  App.toggleRun = toggleRun;
  App.fitView = fitView;
  App.addCmd = addCmd;
  App.cancelCmd = cancelCmd;
  App.undoCmd = undoCmd;
  App.cmdAttack = cmdAttack;
  App.setSolo = setSolo;
  App.toggleSoloSel = toggleSoloSel;
  App.selectKind = selectKind;
  App.addSite = addSite;
  App.removeSel = removeSel;
  App.selectEdit = selectEdit;
  App.validateLayout = validateLayout;
  App.saveLayout = saveLayout;
  App.applyLayout = applyLayout;
  App.resetLayout = resetLayout;
  App.renderLayout = renderLayout;
  App.setEditMode = setEditMode;
  App.isEditing = isEditing;
  App.serializeLayout = serializeLayout;
  App.makeDrone = makeDrone;
  App.addDrone = addDrone;
  App.layoutCost = layoutCost;
  App.pools = pools;
  App.dronePalette = dronePalette;
  /* 测试缝：domtest 要能直接造「一次摧毁」「一次击落」，不必等物理
     恰好跑到那一刻 —— 计分的正确性不该靠时序碰运气。 */
  App.__scoreTarget = scoreTarget;
  App.__killDrone = killDrone;
  App.renderScore = renderScore;
  /* 特效池的测试缝：直接造一圈命中、再让它过期，不必等 SAM 恰好开火。 */
  App.__pushFx = pushFx;
  App.__stepFx = stepFx;
  /* HUD 的测试缝：改完电量要能立刻看到读数变化，不必推一帧物理。 */
  App.updateHud = updateHud;
  App.__SIM_DIAG = function () {
    return {
      scenario: App.sc ? App.sc.id : null,
      running: App.running,
      paused: App.paused,
      t: App.t,
      drones: App.drones.length,
      alive: aliveDrones().length,
      losses: App.losses,
      /* 战损构成 + 摧毁顺序 + 雷达制导的当前档位：
         s08 / s09 的判据依赖前三项，domtest 直接读这里就能验「机制真的接上了」。 */
      lossBy: App.lossBy,
      killOrder: (App.killOrder || []).slice(),
      guide: (function () {
        var first = null;
        for (var i = 0; i < App.defenses.length; i++) {
          if (App.defenses[i].kind === 'sam') { first = App.defenses[i]; break; }
        }
        return {
          radar: radarAlive(),
          radarR: first ? samRadarR(first) : null,
          engageR: first ? samEngageR(first) : null,
          pk: first ? samPk(first) : null
        };
      })(),
      wrecks: App.wrecks.length,
      missiles: App.missiles.length,
      /* 照射链的现场读数：s10 的判据与 domtest 都靠这一组。
         lased 列出「此刻正被照着」的目标 id —— 空数组就是照射断了。 */
      standoff: {
        shots: App.standoffShots || 0,
        agm: App.missiles.filter(function (m) { return m.kind === 'agm'; }).length,
        lased: App.targets.filter(function (t) { return !t.destroyed && laseOn(t).length > 0; })
          .map(function (t) { return t.id; }),
        rockets: aliveDrones().filter(function (d) { return d.type === 'M'; })
          .map(function (d) { return { id: d.id, state: d.state, left: d.missilesLeft, launchT: d.launchT || 0 }; })
      },
      fx: App.fx.length,
      linkPct: App.linkPct,
      minLink: App.minLink,
      formErr: App.formErr,
      cmds: App.cmds.map(function (c) { return { id: c.id, state: c.state, who: c.who.length }; }),
      attacks: App.attacks.map(function (o) { return { id: o.id, state: o.state, who: o.who.length, hits: o.hits, duds: o.duds }; }),
      solo: soloDrones().map(function (d) { return d.id; }),
      sel: App.sel.map(function (d) { return d.id; }),
      alarms: App.alarms.map(function (a) { return a.code; }),
      mission: { pc: App.mission.pc, total: App.mission.steps.length, status: App.mission.status },
      duel: App.duel ? {
        atk: App.duel.atk, def: App.duel.def, kills: App.duel.kills,
        jamKills: App.duel.jamKills, t: App.duel.t,
        over: App.duel.over, winner: App.duel.winner
      } : null,
      goal: App.goal
    };
  };

  /* 测试钩子：直接推进物理步进，不过 rAF、不绘制。
     s10 的弹道要飞一两秒，靠「16 ms 一帧」去推既慢又脆（帧里还有绘制）。
     和 __killDrone / __stepFx 一样，只为自检存在，界面上一处都不碰。 */
  App.__advance = function (sec, dt) {
    dt = dt || 1 / 60;
    var n = Math.max(1, Math.round((sec || 0) / dt));
    for (var i = 0; i < n; i++) physics(dt);
    return n;
  };

  root.SIMAPP = App;

  if (doc.readyState === 'complete' || doc.readyState === 'interactive') init();
  else doc.addEventListener('DOMContentLoaded', init);

})(typeof window !== 'undefined' ? window : globalThis);
