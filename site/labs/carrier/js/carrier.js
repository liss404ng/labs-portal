/* CV-08 飞行甲板 · 内核
 * 纯逻辑，不碰 DOM；Node 下可直接 require。
 */
(function (root) {
  'use strict';

  var EPS = 1e-6;

  /* 两段时间曲线的陡度：弹射要「越跑越猛」，拦阻要「一挂就刹住」。
   * 只改曲线形状、不改总时长，所以通关时间与既有断言都不受影响。
   * 进近段保持匀速——真实着舰是定速下滑，减速发生在挂住拦阻索之后。 */
  var LAUNCH_P = 2.2;
  var ROLLOUT_P = 2.4;

  /* ------------------------------------------------------------ 燃油模型
   * 油耗不是一个常数。同样一箱油，飞机在做不同的事，烧得完全不是一个速度：
   *
   *   弹射后爬升加力   2.0 倍   —— 开加力爬升是全程最费油的一段
   *   空中警戒（airborne）1.4 倍 —— 挂弹高速巡逻，随时准备接敌
   *   等待航线（holding） 1.0 倍 —— 绕圈，是整个剖面里最省的飞法
   *   进近（approach）    2.2 倍 —— 放起落架、减速、迎风，油表肉眼可见地走
   *   拦阻滑跑（rollout） 0.2 倍 —— 已经接地，只剩发动机慢车
   *
   * 这三档系数是这一版把「油量」变成一条曲线的地方：原先只有 holding /
   * approach 在掉油，airborne 一滴不烧——于是空战关里飞机在天上待一整局，
   * 油表仍然停在 100%，油耗这条设计等于没写。现在升空即烧，而且爬升段
   * 有明显的开头冲量，落地前还有进近段的第二段陡降。
   *
   * 低油再加一档：低于 FUEL_LOW 之后飞行员要留机动余油，不再按最优巡航
   * 油门飞，油耗 ×FUEL_LOW_GAIN。所以曲线不是直线，越接近见底走得越快。
   */
  var FUEL_PHASE = { airborne: 1.4, holding: 1.0, approach: 2.2, rollout: 0.2 };
  var FUEL_CLIMB = 2.0;        /* 弹射后爬升加力段倍数 */
  var FUEL_CLIMB_TIME = 15;    /* 这一段持续多少秒 */
  var FUEL_TRANSIT = 1.35;     /* 跨扇区转场：开加力赶路 */
  var FUEL_LOW = 30;           /* 低油阈值（%）：开始留余油 */
  var FUEL_LOW_GAIN = 1.25;
  var FUEL_BINGO = 35;         /* 返航油量（%）：到了就该安排回收 */

  function dist(a, b) {
    var dx = a.x - b.x, dz = a.z - b.z;
    return Math.sqrt(dx * dx + dz * dz);
  }

  /* 缓动：弹射要「越跑越猛」，拦阻要「一挂就减速」，两者用同一族曲线反向取用 */
  function easeIn(u, p) {
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    return Math.pow(u, p);
  }
  function easeOut(u, p) {
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    return 1 - Math.pow(1 - u, p);
  }
  function segLen(ax, az, bx, bz) {
    var dx = bx - ax, dz = bz - az;
    return Math.sqrt(dx * dx + dz * dz);
  }
  function clamp01(u) { return u < 0 ? 0 : u > 1 ? 1 : u; }

  /* 确定性随机：拦截命中率要能复现，否则学生两次打同一关结果不同，
   * 「为什么这次漏了一架」就变成玄学。用最小 LCG，seed 来自关卡。
   * 不用 Math.random 的另一个原因：domtest 里要断言「同一 seed 结果一致」。 */
  function makeRng(seed) {
    var s = (seed | 0) || 1;
    return function () {
      s = (s * 1664525 + 1013904223) & 0x7fffffff;
      return s / 0x7fffffff;
    };
  }

  /* 非空情关的「空域里没有敌人」配置：扇区、环数照旧，waves 恒空、
   * 无中继、容许突防 0。每次调用都给新对象——幕与幕之间不能共用
   * 同一份 inbound/damage，否则上一幕的敌机会漂进下一幕的雷达。 */
  function emptyRadar() {
    return {
      sectors: 4,
      rings: 3,
      bandTime: 20,
      engageTime: 6,
      sectorTime: 8,
      pHit: 0.8,
      engageAdvance: 0.45,
      maxLeak: 0,
      relay: null,
      waves: [],
      inbound: [],
      damage: [],
      kills: 0,
      misses: 0,
      leaked: 0,
      spawned: 0,
      seq: 0
    };
  }

  /* 点到线段距离：用于判断飞机是否压在斜角甲板着舰区上 */
  function segDist(px0, pz0, ax, az, bx, bz) {
    var vx = bx - ax, vz = bz - az;
    var wx = px0 - ax, wz = pz0 - az;
    var L2 = vx * vx + vz * vz;
    var t = L2 > 1e-9 ? (wx * vx + wz * vz) / L2 : 0;
    t = Math.max(0, Math.min(1, t));
    var cx = ax + vx * t, cz = az + vz * t;
    var dx = px0 - cx, dz = pz0 - cz;
    return Math.sqrt(dx * dx + dz * dz);
  }

  /* 机种规格：来自 data/types.js 的 TYPES 表。
   * 表没加载时退回内置的轻型机规格——内核不依赖脚本加载顺序，
   * Node 下单跑 carrier.js 也不会炸。 */
  var FALLBACK_SPEC = {
    id: 'fa08', name: 'FA-08「游隼」', short: '隼', shape: 'jet',
    cats: ['C1', 'C2', 'C3'], prep: { fuel: 8, arm: 6 },
    taxiSpeed: 7, ordNeed: 2, fold: false, foldTime: 0
  };
  function specOf(typeId) {
    var table = root.TYPES;
    if (table && table[typeId]) return table[typeId];
    if (table && table.fa08) return table.fa08;
    return FALLBACK_SPEC;
  }

  /* 「1 号位 / 1、2 号位」这种念法，用于提示文案 */
  function mineNames(world, ac) {
    var list = world.catsFor(ac);
    var out = [];
    for (var i = 0; i < list.length; i++) out.push(list[i].replace('C', '') + ' 号位');
    if (out.length === 0) return '没有可用弹射位';
    return out.join(' / ');
  }

  function buildGraph(level) {
    var byId = {}, nodes = [], lanes = [], adj = {};
    var i, n, l, a, b, len;
    var off = level.offline || [];

    for (i = 0; i < level.nodes.length; i++) {
      n = level.nodes[i];
      n.occ = null;
      n.reserved = null;
      n.offline = false;
      /* 火点封住的节点：既不能停，也不能通过。由 fires 在运行中置位，
       * 这里先清干净，免得同一个关卡对象被重跑时残留上一局的封锁。 */
      n.blocked = false;
      for (var k = 0; k < off.length; k++) if (off[k] === n.id) n.offline = true;
      byId[n.id] = n;
      nodes.push(n);
      adj[n.id] = [];
    }
    for (i = 0; i < level.lanes.length; i++) {
      l = level.lanes[i];
      a = byId[l[0]];
      b = byId[l[1]];
      if (!a || !b) continue;
      len = dist(a, b);
      var lane = { a: a.id, b: b.id, len: len, occ: null };
      lanes.push(lane);
      adj[a.id].push({ to: b.id, lane: lane });
      adj[b.id].push({ to: a.id, lane: lane });
    }
    return { byId: byId, nodes: nodes, lanes: lanes, adj: adj };
  }

  function findLane(g, a, b) {
    var list = g.adj[a] || [], i;
    for (i = 0; i < list.length; i++) {
      if (list[i].to === b) return list[i].lane;
    }
    return null;
  }

  /* Dijkstra；跳过被其他飞机占用/预约的节点。 */
  function pathFind(g, fromId, toId, selfId) {
    if (fromId === toId) return { nodes: [fromId], dist: 0 };
    var ids = Object.keys(g.byId);
    var dists = {}, prev = {}, done = {}, i;
    for (i = 0; i < ids.length; i++) dists[ids[i]] = Infinity;
    if (!g.byId[fromId] || !g.byId[toId]) return null;
    dists[fromId] = 0;

    for (;;) {
      var best = null, bestD = Infinity, id, j;
      for (i = 0; i < ids.length; i++) {
        id = ids[i];
        if (done[id]) continue;
        if (dists[id] < bestD) { bestD = dists[id]; best = id; }
      }
      if (!best) break;
      if (best === toId) break;
      done[best] = true;
      var edges = g.adj[best] || [];
      for (j = 0; j < edges.length; j++) {
        var e = edges[j], nb = g.byId[e.to];
        if (!nb || done[e.to]) continue;
        if (nb.offline) continue;   /* 检修中的弹射器不进图，别指望从那儿过 */
        /* 起火封锁的节点也进不了图：这正是「一条通道被烧断」的表达方式。
         * 用 blocked 而不是 offline，因为 blocked 是临时的、修完会解除。 */
        if (nb.blocked) continue;
        if (e.to !== toId && e.to !== fromId) {
          if (nb.occ && nb.occ !== selfId) continue;
          if (nb.reserved && nb.reserved !== selfId) continue;
        }
        var nd = dists[best] + e.lane.len;
        if (nd < dists[e.to] - EPS) {
          dists[e.to] = nd;
          prev[e.to] = { from: best, lane: e.lane };
        }
      }
    }
    if (!isFinite(dists[toId])) return null;

    var seq = [toId], cur = toId, guard = 0;
    while (cur !== fromId && guard++ < 200) {
      var p = prev[cur];
      if (!p) return null;
      cur = p.from;
      seq.unshift(cur);
    }
    return { nodes: seq, dist: dists[toId] };
  }

  function World(level) {
    this.level = level;
    this.reset();
  }

  World.prototype.reset = function () {
    var g = buildGraph(this.level);
    this.byId = g.byId;
    this.nodes = g.nodes;
    this.lanes = g.lanes;
    this.adj = g.adj;

    /* 分幕剧本（C10）：level.phases 存在时，幕数据会在 enterPhase 里
     * 写回 this.level（界面的 G.level 与它是同一个对象，自动跟随）。
     * reset 必须先把顶层键恢复成 pristine，再进入第一幕——否则第二局
     * 开局就带着上一局最后一幕的数据。 */
    this.phases = (this.level.phases && this.level.phases.length) ? this.level.phases : null;
    this.phaseIdx = 0;
    this.wallT = 0;

    this.t = 0;
    this.over = false;
    this.won = false;
    this.endTime = 0;
    this.launched = 0;
    this.recovered = 0;
    this.ditched = 0;
    this.incidents = 0;
    this.wireTimer = 0;
    this.wireReady = true;
    this.holdSeq = 0;
    this.events = [];
    this.stats = {
      fuelDone: false,
      armDone: false,
      elevatorDone: false,
      firstLaunch: false,
      movedBlockers: false,
      clearShown: false,
      firstRecover: false,
      firstWire: false,
      vacated: false,
      lightsSet: false,
      folded: false,
      unfolded: false,
      blastCleared: false,
      /* 损管关的四个里程碑。名字对齐 data/level6.js 的 steps id，
       * 界面那边 syncSteps 直接按 id 取，不用再维护一张映射表。 */
      fire: false,
      bothTeams: false,
      anyway: false,
      reopen: false,
      /* 循环出动关的两个里程碑：给飞过一次的那架重新备过弹（reprep），
       * 以及真的有一架飞了第二趟（recycle）。八关里没人读它们。 */
      reprep: false,
      recycle: false
    };
    /* 循环出动：默认关。为真时 canLaunch 不再拦「这架已经放飞过了」，
     * 改由「油加满 + 弹挂好」来挡——回收机落地时油是烧掉的、弹是打光的，
     * 所以它必须真的走完拖离、加油、挂弹、重新上弹射位这一整圈，
     * 一分便宜都占不到。反过来说，八关（不写这个键）的行为一字不变。 */
    this.cyclic = !!(this.level.rules && this.level.rules.cyclic);
    /* 循环出动的归航时长：弹射升空之后飞多久自己转回等待航线。
     * 没有这一段，「同一架再飞一趟」根本转不起来——飞机弹出去就停在画面外，
     * 既回不来也点不到。前八关不读它（cyclic 为假时整段短路）。 */
    this.returnTime = (this.level.rules && this.level.rules.returnTime) || 30;
    this.elevatorBusy = null;
    this.aircraft = [];
    this.orderSeq = 0;

    /* 夜间关的灯光条件。白天关没有 lights 字段，这里给一组「全开」的默认值，
     * 让 isNight() 为假时灯光判断整段短路，不影响前三关。 */
    var lg = this.level.lights || { optics: true, deck: 'full' };
    this.lights = { optics: !!lg.optics, deck: lg.deck || 'full' };
    this.faults = [];
    for (i = 0; i < (this.level.faults || []).length; i++) {
      var f = this.level.faults[i];
      this.faults.push({ at: f.at, target: f.target, to: f.to, msg: f.msg, fired: false });
    }
    this.faultCount = 0;

    this.wasted = 0;

    /* 损管：fire 是还没灭的火，team 是两支（或关卡指定的）队伍。
     * 队伍状态机 idle → moving → fighting → idle，moving/fighting 都占着这支队伍，
     * 所以「两支队伍同时在位」才是一个值得在简报里打钩的里程碑。 */
    var dc = this.level.dc || null;
    this.dc = dc ? {
      station: dc.station || 'DC',
      teams: dc.teams || 0,
      speed: dc.speed || 8,
      travelPad: dc.travelPad || 0,
      fixTime: dc.fixTime || 10
    } : null;
    this.fireSeq = 0;
    this.fires = [];
    for (i = 0; i < (this.level.fires || []).length; i++) {
      var fi = this.level.fires[i];
      this.fires.push({ id: 'f' + (i + 1), at: fi.at, node: fi.node, label: fi.label, fired: false, out: false });
    }
    this.teams = [];
    if (this.dc) {
      for (i = 0; i < this.dc.teams; i++) {
        this.teams.push({ id: i, state: 'idle', fireId: null, timer: 0, node: null, from: null, to: null, prog: 0, heading: 0 });
      }
    }
    this.firesOut = 0;
    this.busyTeams = 0;
    this.bothTeamsUsed = false;
    /* 曾经被封过、后来又通了 = 「修通一台弹射器」这个里程碑。
     * 存 id 而不是布尔，因为三台各自可能被封又恢复。 */
    this.everBlocked = {};
    this.reopened = {};

    /* 波次：每波一扇时间窗。窗口外弹射算「白放」，窗口关了还没放够就是直接判负。
     * 波次状态整体由 reset 建一次，step 里只更新，画布和遥测读同一份。 */
    this.waveIdx = 0;
    this.missed = 0;
    this.waves = [];
    for (i = 0; i < (this.level.waves || []).length; i++) {
      var wv = this.level.waves[i];
      /* 编成：need 有两种写法
       *   数字 2                → 2 架同型机（C05 的老写法，typeId 在波次上）
       *   对象 { a08: 2, ew08: 1 } → 各机型各要几架（C07 起的任务包写法）
       * 内部一律摊成 needMap，need 保留成总数——老关卡的断言全读 got/need 两个数字。 */
      var map = {}, total = 0, tid, k;
      if (wv.need && typeof wv.need === 'object') {
        for (tid in wv.need) {
          if (!Object.prototype.hasOwnProperty.call(wv.need, tid)) continue;
          k = wv.need[tid] | 0;
          if (k <= 0) continue;
          map[tid] = k;
          total += k;
        }
      } else {
        tid = wv.typeId || 'fa08';
        k = wv.need | 0;
        if (k > 0) { map[tid] = k; total = k; }
      }
      var gotMap = {};
      for (tid in map) {
        if (Object.prototype.hasOwnProperty.call(map, tid)) gotMap[tid] = 0;
      }
      this.waves.push({
        from: wv.from, to: wv.to,
        need: total, needMap: map,
        typeId: wv.typeId || null,
        after: (wv.after == null ? null : wv.after),
        got: 0, gotMap: gotMap,
        failed: false
      });
    }

    /* 空域：4 扇区 × 3 距离环。敌机从外环往内推，推到尽头就是突防。
     * 这里刻意不建完整的飞行模型——只记「在第几扇区、推到第几环」。
     * 空战能不能打，取决于甲板上放出去的那几架还剩几枚弹，而不是飞行技术。
     * 关卡没有 air 字段时整段为 null，前七关一行都不受影响。 */
    var ar = this.level.air || null;
    this.air = ar ? {
      sectors: ar.sectors || 4,
      rings: ar.rings || 3,
      bandTime: ar.bandTime || 18,
      engageTime: ar.engageTime || 6,
      sectorTime: ar.sectorTime || 8,
      pHit: (ar.pHit == null ? 0.8 : ar.pHit),
      /* 交战中目标的内推速度倍数（1 = 完全不受影响，0 = 冻住）。
       * 0 是被 probe 否掉的：那样「只要咬住就一定安全」，
       * 早拦晚拦结果相同，这一关的题眼就不存在了。 */
      engageAdvance: (ar.engageAdvance == null ? 0.45 : ar.engageAdvance),
      maxLeak: (ar.maxLeak == null ? 1 : ar.maxLeak),
      /* 中继：预警机在空中时，全队跨扇区转场时间乘 factor，
       * 并且刚开始的敌机在最外环就被看见（warnRings = 0）。
       * 没有预警机时，敌机要推进 warnRings 环才被雷达发现——
       * 这是它真正的作用：不是多一架战斗机，而是把探测圈往前推。
       * 关卡不写 relay 就按 null（等于没有中继），前七关与 C08 初版都不受影响。 */
      relay: ar.relay ? {
        factor: (ar.relay.factor == null ? 0.45 : ar.relay.factor),
        warnRings: (ar.relay.warnRings == null ? 1 : ar.relay.warnRings)
      } : null,
      /* 深层拷贝：敌机波次带 fired 标记，是「这一局的状态」而不是关卡数据。
       * 直接引用 level8.js 里那个数组的话，第一局跑完这五架的 fired 就全成了 true，
       * 第二局一个敌机都不出——而 probe 里连打四种打法，正是踩这个坑。 */
      waves: (ar.waves || []).map(function (w) {
        return {
          at: w.at | 0,
          count: w.count | 0 || 1,
          sectors: (w.sectors || []).slice(),
          /* 出场环（可空）：自由战役拿它做难度爬坡，其余关卡不写就是外环 */
          ring: w.ring == null ? null : (w.ring | 0),
          log: w.log || null,
          fired: false
        };
      }),
      inbound: [],
      damage: [],
      kills: 0,
      misses: 0,
      leaked: 0,
      spawned: 0,
      seq: 0
    } : null;
    /* 甲板雷达：不管这一关有没有空情，雷达都要能在底栏常驻。
     * 非空情关给一份「空域里没有敌人」的配置——扇区、环数照旧，
     * 只是 waves 恒为空（永不刷敌机）、没有中继、容许突防 0 架。
     * 这样雷达的几何换算（friendPolar/airPolar）、读数汇总（airStatus）
     * 和画布绘制就不需要为「有没有 air」各写一套分支；
     * 界面上只差一句显示/隐藏，而那一句现在是恒显示。
     * 注意：判胜负仍然只看 this.air——十一关的题眼不能被雷达顺手带进来。 */
    this.radar = this.air || emptyRadar();

    /* 自由战役：没有剧本，敌机自己一波一波来。
     * 状态只记「到第几波了、下一波什么时候」，波次本体还是往
     * this.air.waves 里 push —— 这样生成、内推、拦截、突防全复用空战那套，
     * 一行都不用重写；自由战役唯一新增的东西是「谁来排这个波次表」。
     *
     * 波次表按需生成而不是预生成 12 条：预生成要先把难度曲线算死，
     * 而难度随「玩家现在还剩几架能动」变化才有意义（甲板崩了就该缓一点）。
     * 现在先按波次号线性加码，够用，也留了口子。 */
    var cp = this.level.mode === 'campaign' ? (this.level.campaign || {}) : null;
    this.camp = cp ? {
      wave: 0,
      wavesToWin: cp.wavesToWin || 12,
      maxLeak: cp.maxLeak == null ? 5 : cp.maxLeak,
      waveGap: cp.waveGap || 42,
      firstAt: cp.firstAt == null ? 25 : cp.firstAt,
      count0: cp.count0 || 1,
      /* 注意 `||` 会把 0 当成没写：这里的 0 是「每波一架」这个正经配置，
       * 所以只有 null/undefined 才走默认值。 */
      growEvery: cp.growEvery == null ? 2 : cp.growEvery,
      growBy: cp.growBy == null ? 1 : cp.growBy,
      /* 从第 deepFrom 波起，每 deepEvery 波把出场环往内挪一环（最低 1 环） */
      deepFrom: cp.deepFrom || 5,
      deepEvery: cp.deepEvery || 3,
      nextAt: cp.firstAt == null ? 25 : cp.firstAt,
      started: false
    } : null;
    /* 突防上限只有一个来源：战役配置。空域那份 maxLeak 跟着它走，
     * 否则 airStatus().leakedOut 与战役判负会用两个不同的数。 */
    if (this.camp && this.air) this.air.maxLeak = this.camp.maxLeak;
    /* 命中判定用可复现随机：同一个 seed、同一套操作必须得到同样的结果，
     * 否则学生复盘时「上次这里明明拦住了」根本没法验证。 */
    this.rnd = ar ? makeRng(ar.seed == null ? 20260101 : ar.seed) : null;
    this.stationSeq = 0;
    /* 已升空的中继机（预警机）架数。判胜要它够数：
     * 「放出 3 架」不能拿三架战斗机凑，否则预警机就是可选项。 */
    this.guardUp = 0;

    var i, src, ac;
    for (i = 0; i < this.level.aircraft.length; i++) {
      src = this.level.aircraft[i];
      ac = {
        id: src.id,
        callsign: src.callsign,
        type: src.type,
        typeId: src.typeId || 'fa08',
        fuel: src.fuel,
        ord: src.ord || 0,
        /* 电子战机不挂弹，走「设备整备」这条路；挂弹机永远用 ord */
        serviced: src.serviced === true,
        state: 'parked',
        node: null,
        lane: null,
        from: null,
        to: null,
        prog: 0,
        route: [],
        routeIdx: 0,
        orderDest: null,
        timer: 0,
        heading: 0,
        hangar: !!src.hangar,
        cat: null,
        slot: i,
        locks: [],
        startedOnDeck: !src.hangar && !src.air,
        launchedOnce: false,
        recoveredOnce: false,
        launchedAt: null,
        waveIdx: -1
      };
      /* 机种规格：没写 typeId 的一律当轻型战斗机，前四关因此完全不受影响 */
      ac.spec = specOf(ac.typeId);
      ac.type = ac.type || ac.spec.name;
      /* 画布上的短呼号：机种不同，从长呼号里剥出来的前缀也不同，
       * 所以由关卡直接给，缺省再退回「去掉第一个词」。 */
      ac.short = src.short || String(ac.callsign).split(' ').pop();
      /* 折叠翼机型停在甲板上就是折着翼的；飞行中的当然已经展开了 */
      ac.folded = ac.spec.fold ? true : false;
      if (src.folded === false) ac.folded = false;
      if (src.hangar) {
        ac.state = 'hangar';
      } else if (src.air) {
        ac.state = 'holding';
        ac.holdSlot = this.holdSeq++;
        ac.alt = 1;
      } else {
        ac.node = src.node;
        this.byId[src.node].occ = ac.id;
      }
      this.aircraft.push(ac);
    }

    /* 分幕：reset 末尾装载第一幕。先存一份顶层 pristine 引用——
     * enterPhase 会改写 this.level 的键，第二局 reset 时要能恢复。
     * 注意存的是「键 → 原值引用」：level 顶层的 waves/air/fires 等本来就是
     * 每局重建的派生态（reset 里重建 this.waves / this.air），pristine 只需要
     * 关卡数据那份原始键值。 */
    if (this.phases) {
      this._pristine = {};
      for (var pk in this.level) {
        if (Object.prototype.hasOwnProperty.call(this.level, pk) && pk !== 'phases') {
          this._pristine[pk] = this.level[pk];
        }
      }
      for (var rk in this._pristine) {
        if (Object.prototype.hasOwnProperty.call(this._pristine, rk)) {
          this.level[rk] = this._pristine[rk];
        }
      }
      this.enterPhase(0, true);
      return;
    }

    this.log('info', this.level.mode === 'recover'
      ? 'CV-08 飞行甲板 · 回收作业就绪'
      : this.level.mode === 'mixed'
        ? 'CV-08 飞行甲板 · 放收交替作业就绪'
        : 'CV-08 飞行甲板 · 第 3 飞行甲板已就绪');
  };

  /* ------------------------------------------------------------ 分幕剧本
   * enterPhase(i) 把第 i 幕的剧本数据写回 this.level（界面读的 G.level
   * 与它是同一个对象，文案与面板显隐自动跟随），然后重建这一幕自己的
   * 派生态（波次、空域、火点、队伍）。
   * 关键决定：飞机的油弹与架次账跨幕保留——前一幕收回来什么状态，
   * 后一幕就真的得照着整备，这正是「毕业考」要考的连续性。
   * 幕时间归零（每幕的窗口/故障时刻都相对幕开始），wallT 累计全天。
   */
  World.prototype.enterPhase = function (i, first) {
    this.phaseIdx = i;
    var ph = this.phases[i];
    var lv = this.level, k;

    /* 覆盖顶层键：幕里给了才覆盖，没给的沿用顶层/上一幕的值。
     * rules 是浅合并——幕里通常只改 cyclic / returnTime / 进近耗时这一类。 */
    /* 但有些开关必须先复位：幕没写 night/lights/air/dc/fires/faults/offline 时，
     * 应该回到「这一幕没有这些东西」的干净状态，而不是继承上一幕的——
     * 否则夜幕（幕3）把 lights.night 留给白天幕（幕5），
     * canApproach 会被「光学助降灯未开」拦死，进场永远进不了。 */
    lv.night = false;
    lv.lights = { optics: true, deck: 'full' };
    lv.air = null;
    lv.dc = null;
    lv.fires = null;
    lv.faults = null;
    lv.offline = null;
    /* 幕没有写的键一律清空：上一幕的波次/空情/火点/故障不能漏到这一幕 */
    lv.waves = null;
    lv.air = null;
    lv.fires = null;
    lv.dc = null;
    lv.faults = null;
    lv.offline = null;
    lv.night = false;
    lv.lights = { optics: true, deck: 'full' };
    if (ph.mode != null) lv.mode = ph.mode;
    if (ph.timeLimit != null) lv.timeLimit = ph.timeLimit;
    if (ph.launchGoal != null) lv.launchGoal = ph.launchGoal;
    if (ph.recoverGoal != null) lv.recoverGoal = ph.recoverGoal;
    if (ph.night != null) lv.night = ph.night;
    if (ph.lights) lv.lights = ph.lights;
    if (ph.waves) lv.waves = ph.waves;
    if (ph.air) lv.air = ph.air;
    if (ph.fires) lv.fires = ph.fires;
    if (ph.dc) lv.dc = ph.dc;
    if (ph.faults) lv.faults = ph.faults;
    if (ph.offline) lv.offline = ph.offline;
    if (ph.steps) lv.steps = ph.steps;
    if (ph.brief) lv.brief = ph.brief;
    if (ph.quiz) lv.quiz = ph.quiz;
    if (ph.sub != null) lv.subtitle = ph.sub;
    if (ph.rules) {
      lv.rules = lv.rules || {};
      for (k in ph.rules) {
        if (Object.prototype.hasOwnProperty.call(ph.rules, k)) lv.rules[k] = ph.rules[k];
      }
    }
    this.ph = ph;

    /* 幕可以改 rules（C10 顶层开 cyclic，幕 5 再改 returnTime）——
     * 这两个值 reset 时算过一次，但那是第一幕的 rules。
     * 不在这里重算的话，幕 4 里「夜里收回的机」会被
     * 「这架已经放飞过了」拦死，循环作业整个转不起来。 */
    this.cyclic = !!(lv.rules && lv.rules.cyclic);
    this.returnTime = (lv.rules && lv.rules.returnTime) || 30;

    /* 幕时间归零；全天时长另记 */
    this.t = 0;
    this.over = false;
    this.won = false;
    this.endTime = 0;

    /* 每幕自己的步骤打钩：stats 键名对齐这一幕的 steps id */
    this.stats = {
      fuelDone: false, armDone: false, elevatorDone: false,
      firstLaunch: false, movedBlockers: false, clearShown: false,
      firstRecover: false, firstWire: false, vacated: false,
      lightsSet: false, folded: false, unfolded: false, blastCleared: false,
      fire: false, bothTeams: false, anyway: false, reopen: false,
      reprep: false, recycle: false
    };

    /* 重建派生态：波次 / 空域 / 火点 / 队伍 / 故障 / 灯光 / 拦阻索。
     * 这些在 reset() 里都是从 level 顶层键建的——现在 level 已经是本幕的投影，
     * 直接照抄那段逻辑最稳。 */
    this.lights = { optics: !!(lv.lights ? lv.lights.optics : true), deck: (lv.lights && lv.lights.deck) || 'full' };
    this.faults = [];
    for (i = 0; i < (lv.faults || []).length; i++) {
      var f = lv.faults[i];
      this.faults.push({ at: f.at, target: f.target, to: f.to, msg: f.msg, fired: false });
    }
    this.faultCount = 0;

    var dc = lv.dc || null;
    this.dc = dc ? {
      station: dc.station || 'DC',
      teams: dc.teams || 0,
      speed: dc.speed || 8,
      travelPad: dc.travelPad || 0,
      fixTime: dc.fixTime || 10
    } : null;
    this.fireSeq = 0;
    this.fires = [];
    for (i = 0; i < (lv.fires || []).length; i++) {
      var fi = lv.fires[i];
      this.fires.push({ id: 'f' + (i + 1), at: fi.at, node: fi.node, label: fi.label, fired: false, out: false });
    }
    this.teams = [];
    if (this.dc) {
      for (i = 0; i < this.dc.teams; i++) {
        this.teams.push({ id: i, state: 'idle', fireId: null, timer: 0, node: null, from: null, to: null, prog: 0, heading: 0 });
      }
    }
    this.firesOut = 0;
    this.busyTeams = 0;
    this.bothTeamsUsed = false;
    this.everBlocked = {};
    this.reopened = {};

    this.waveIdx = 0;
    this.missed = 0;
    this.wasted = 0;
    this.waves = [];
    for (i = 0; i < (lv.waves || []).length; i++) {
      var wv = lv.waves[i];
      var map = {}, total = 0, tid, kk;
      if (wv.need && typeof wv.need === 'object') {
        for (tid in wv.need) {
          if (!Object.prototype.hasOwnProperty.call(wv.need, tid)) continue;
          kk = wv.need[tid] | 0;
          if (kk <= 0) continue;
          map[tid] = kk;
          total += kk;
        }
      } else {
        tid = wv.typeId || 'fa08';
        kk = wv.need | 0;
        if (kk > 0) { map[tid] = kk; total = kk; }
      }
      var gotMap = {};
      for (tid in map) {
        if (Object.prototype.hasOwnProperty.call(map, tid)) gotMap[tid] = 0;
      }
      this.waves.push({
        from: wv.from, to: wv.to,
        need: total, needMap: map,
        typeId: wv.typeId || null,
        after: (wv.after == null ? null : wv.after),
        got: 0, gotMap: gotMap,
        failed: false
      });
    }

    var ar = lv.air || null;
    this.air = ar ? {
      sectors: ar.sectors || 4,
      rings: ar.rings || 3,
      bandTime: ar.bandTime || 18,
      engageTime: ar.engageTime || 6,
      sectorTime: ar.sectorTime || 8,
      pHit: (ar.pHit == null ? 0.8 : ar.pHit),
      engageAdvance: (ar.engageAdvance == null ? 0.45 : ar.engageAdvance),
      maxLeak: (ar.maxLeak == null ? 1 : ar.maxLeak),
      relay: ar.relay ? {
        factor: (ar.relay.factor == null ? 0.45 : ar.relay.factor),
        warnRings: (ar.relay.warnRings == null ? 1 : ar.relay.warnRings)
      } : null,
      waves: (ar.waves || []).map(function (w) {
        return { at: w.at | 0, count: w.count | 0 || 1, sectors: (w.sectors || []).slice(),
          ring: w.ring == null ? null : (w.ring | 0), log: w.log || null, fired: false };
      }),
      inbound: [],
      damage: [],
      kills: 0,
      misses: 0,
      leaked: 0,
      spawned: 0,
      seq: 0
    } : null;
    /* 雷达必须跟着这一幕的空域走。reset() 里虽然也设过一次，但那是
     * enterPhase(0) 之前的旧值；幕切换时 air 被整份重建，不在这里重挂
     * radar 的话它会一直停在开局那具空配置上——C10 幕 5 于是「只放不拦
     * 也判胜」：漏网数永远读 0。 */
    this.radar = this.air || emptyRadar();
    this.rnd = ar ? makeRng(ar.seed == null ? 20260101 : ar.seed) : null;
    this.guardUp = 0;
    this.wireTimer = 0;
    this.wireReady = true;
    this.holdSeq = 0;

    /* 幕切换时把上一幕放出去的飞机接到等待航线：
     * airborne（升空游离态）与 launching（弹射行程中）统一转入 holding，
     * 落地流程才接得上。夜幕开场三架在等的场景就是这么来的。
     * 油量保护：等待航线里油是实打实烧的（fuelBurn），从上一幕接进来的
     * 机油量参差，最少的会在夜里被烧穿——剧情上是「返航途中完成了伙伴加油」，
     * 数值上托底到 55%，够等一整幕的进场排班。 */
    for (var ai = 0; ai < this.aircraft.length; ai++) {
      var ac2 = this.aircraft[ai];
      if (ac2.state === 'airborne' || ac2.state === 'launching') {
        ac2.state = 'holding';
        ac2.holdSlot = this.holdSeq++;
        ac2.alt = 1;
        ac2.sector = ac2.sector || 0;
        ac2.transit = 0;
        ac2.sectorTo = null;
        ac2.fuel = Math.max(ac2.fuel, 55);
      }
    }

    this.log('info', '—— 第 ' + (i + 1) + ' 幕：' + ph.name + ' ——');
    /* 过场事件：界面读到它就暂停世界、弹幕过渡弹窗。
     * 第一幕（reset 时）不推——开局直接跑，过场弹窗留给幕与幕之间。
     * 注意 i 在这里必须是幕序号：上面接机循环已改用 ai，
     * 否则事件里的 idx / nextName 会读到飞机数，弹窗报错幕名。 */
    if (!first) {
      this.events.push({ t: 0, type: 'phase', msg: ph.name, idx: i, name: ph.name,
        total: this.phases.length, nextName: (i + 1 < this.phases.length) ? this.phases[i + 1].name : null,
        outro: (i > 0 && this.phases[i - 1].outro) ? this.phases[i - 1].outro : null });
    }
  };

  World.prototype.node = function (id) { return this.byId[id] || null; };

  /* 本关停用的站位（检修中的弹射器）。
   * 直接把节点标成离线，而不是从图上删掉——画布还要照常把它画出来，
   * 学生得看得见「这台在检修」，才会想到只剩一台能用。 */
  World.prototype.isOffline = function (id) {
    var off = this.level.offline;
    if (!off) return false;
    for (var i = 0; i < off.length; i++) if (off[i] === id) return true;
    return false;
  };

  /* 可用的弹射器编号列表 */
  World.prototype.catsOnline = function () {
    var out = [];
    for (var i = 0; i < this.nodes.length; i++) {
      if (this.nodes[i].kind === 'cat' && !this.isOffline(this.nodes[i].id)) out.push(this.nodes[i].id);
    }
    return out;
  };
  World.prototype.aircraftById = function (id) {
    for (var i = 0; i < this.aircraft.length; i++) {
      if (this.aircraft[i].id === id) return this.aircraft[i];
    }
    return null;
  };
  World.prototype.total = function () { return this.aircraft.length; };

  /* 整备时长按机种：预警机加油 12 s、设备整备 10 s，比战斗机慢一半。
   * 关卡若显式写了 fuelTime / armTime 就用关卡的（C01–C04 都写了）。
   * 不挂弹的机种（预警机）在「挂弹位」做的是电子设备整备，读 spec.prep.service。 */
  World.prototype.prepTime = function (ac, kind) {
    var r = this.level.rules;
    var spec = ac && ac.spec ? ac.spec : specOf('fa08');
    if (kind === 'fuel') {
      if (r.fuelTime != null) return r.fuelTime;
      return spec.prep.fuel;
    }
    if (spec.service) {
      if (r.serviceTime != null) return r.serviceTime;
      return spec.prep.service;
    }
    if (r.armTime != null) return r.armTime;
    return spec.prep.arm;
  };

  /* 这架飞机是否已经把「能飞的那一步整备」做完：
   * 挂弹机看弹药，电子战机看设备自检。弹射条件统一走这里。
   *
   * 门槛读 spec.ordNeed 而不是写死 2：重锤能挂 6 枚，但「能走」的线仍是 2 枚。
   * 于是打完 5 枚的飞机回甲板不用补满也能再走，打到只剩 1 枚就必须补挂——
   * 「省着打」这才变成一道要算的账，而不是「挂满就一定有弹」。 */
  World.prototype.isPrepped = function (ac) {
    if (!ac) return false;
    var sp = ac.spec || {};
    if (sp.service) return ac.serviced === true;
    return ac.ord >= (sp.ordNeed == null ? 2 : sp.ordNeed);
  };

  /* 这个机种能用哪几台弹射器：偏流板间距、翼展决定的硬约束。
   * 只保留本关在役的那些——停用的不该出现在提示里。 */
  World.prototype.catsFor = function (ac) {
    var spec = ac && ac.spec ? ac.spec : specOf('fa08');
    var online = this.catsOnline();
    var out = [];
    for (var i = 0; i < spec.cats.length; i++) {
      for (var k = 0; k < online.length; k++) {
        if (online[k] === spec.cats[i]) out.push(spec.cats[i]);
      }
    }
    return out;
  };

  World.prototype.setFold = function (ac, want) {
    if (!ac) return { ok: false, msg: '未选择飞机' };
    if (this.over) return { ok: false, msg: '任务已结束' };
    if (!ac.spec.fold) return { ok: false, msg: ac.spec.short + ' 是固定翼，没有折叠机构' };
    if (ac.state === 'taxi' || ac.state === 'launching' || ac.state === 'airborne' ||
        ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout' ||
        ac.state === 'hangar' || ac.state === 'elevating') {
      return { ok: false, msg: '滑行或飞行中不能折翼' };
    }
    var next = !!want;
    if (next === ac.folded) {
      return { ok: false, msg: next ? '机翼已经折起' : '机翼已经展开' };
    }
    /* 只翻一个标志位，不动状态机：折/展是甲板上的一个动作，
     * 不是新状态。这样在弹射位上就地展开也合法，不用退回去重走一遍。 */
    ac.folded = next;
    ac.foldTimer = ac.spec.foldTime;
    if (next) this.stats.folded = true;
    else this.stats.unfolded = true;
    this.log('info', ac.callsign + (next ? ' 折翼完成，可以滑行' : ' 机翼展开完成，可以弹射'));
    return { ok: true };
  };

  /* 波次：返回到点的时间窗；窗口外弹射算白放 */
  World.prototype.waveOf = function (idx) {
    return this.waves[idx] || null;
  };

  /* 某一波是否已经满足编成要求 */
  function waveDone(w) {
    return !!w && w.got >= w.need;
  }

  /* 还差哪几种机型、各差几架。用于横幅与波次条：
   * 「哨 1/1 · 锤 0/2」这种读法比「1 / 3」更能说明问题。 */
  function waveMissing(w) {
    var out = [], tid;
    if (!w || !w.needMap) return out;
    for (tid in w.needMap) {
      if (!Object.prototype.hasOwnProperty.call(w.needMap, tid)) continue;
      var g = w.gotMap[tid] | 0;
      if (g < w.needMap[tid]) {
        out.push({ typeId: tid, need: w.needMap[tid], got: g, left: w.needMap[tid] - g });
      }
    }
    return out;
  }

  /* 前置波次是否已经达标（wave.after）。
   * 前置失败了，这一波也没有意义——统一在第 1 个失败处判负。 */
  function prereqOk(world, w) {
    if (!w || w.after == null) return true;
    var dep = world.waves[w.after];
    if (!dep) return true;
    return waveDone(dep);
  }

  World.prototype.waveStatus = function (idx, t) {
    var w = this.waves[idx];
    if (!w) return { state: 'none', left: 0, got: 0, need: 0, missing: [] };
    var now = (t == null ? this.t : t);
    var state;
    if (w.failed) state = 'failed';
    else if (waveDone(w)) state = 'done';
    else if (!prereqOk(this, w)) state = 'blocked';
    else if (now < w.from) state = 'wait';
    else if (now <= w.to) state = 'open';
    else state = 'failed';
    return {
      state: state,
      from: w.from,
      to: w.to,
      left: Math.max(0, w.to - now),
      until: Math.max(0, w.from - now),
      got: w.got,
      need: w.need,
      gotMap: w.gotMap,
      needMap: w.needMap,
      missing: waveMissing(w),
      after: w.after,
      typeId: w.typeId
    };
  };

  /* 当前该看哪一波：第一个还没完成、没失败、前置也满足的。
   * 前置没满足的那一波直接跳过——盯着一扇开不了的门没有意义。 */
  World.prototype.activeWave = function () {
    for (var i = 0; i < this.waves.length; i++) {
      var w = this.waves[i];
      if (waveDone(w) || w.failed) continue;
      if (!prereqOk(this, w)) continue;
      return i;
    }
    return -1;
  };

  /* 某一波要的机型规格，供 UI 显示「第 1 波 · 隼」这类标签。
   * 多机型编成的波次返回 null——标签由界面按 needMap 自己拼。 */
  World.prototype.specOfWave = function (idx) {
    var w = this.waves[idx];
    if (!w) return null;
    if (w.typeId) return specOf(w.typeId);
    var keys = [], tid;
    for (tid in w.needMap) {
      if (Object.prototype.hasOwnProperty.call(w.needMap, tid)) keys.push(tid);
    }
    if (keys.length === 1) return specOf(keys[0]);
    return null;
  };

  /* 波次的机型组成，给界面拼标签：「哨 ×1 + 锤 ×2」 */
  World.prototype.waveLabel = function (idx) {
    var w = this.waves[idx];
    if (!w) return '--';
    var keys = [], tid, i, parts = [];
    for (tid in w.needMap) {
      if (Object.prototype.hasOwnProperty.call(w.needMap, tid)) keys.push(tid);
    }
    for (i = 0; i < keys.length; i++) {
      parts.push(specOf(keys[i]).short + ' ×' + w.needMap[keys[i]]);
    }
    return parts.join(' + ') || '--';
  };

  World.prototype.log = function (type, msg) {
    this.events.push({ t: Math.round(this.t * 10) / 10, type: type, msg: msg });
  };
  World.prototype.takeEvents = function () {
    var list = this.events;
    this.events = [];
    return list;
  };

  World.prototype.nodeFree = function (id, selfId) {
    var n = this.byId[id];
    if (!n) return false;
    /* 火点封住的位置对谁都不算空：可以停也停不进去 */
    if (n.blocked) return false;
    if (n.occ && n.occ !== selfId) return false;
    if (n.reserved && n.reserved !== selfId) return false;
    return true;
  };

  World.prototype.pos = function (ac) {
    if (!ac) return { x: 0, z: 0 };
    var pat = this.level.pattern;
    if (ac.state === 'hangar') {
      return { x: 40, z: 95 };
    }
    if (ac.state === 'holding') {
      return this.holdPos(ac);
    }
    if (ac.state === 'approach') {
      var e = pat.entry, td = pat.touchdown;
      /* 定速下滑：真实着舰靠油门维持恒定下降率，减速发生在挂索之后 */
      var k = clamp01(1 - Math.max(0, ac.timer) / this.level.rules.approachTime);
      return { x: e.x + (td.x - e.x) * k, z: e.z + (td.z - e.z) * k };
    }
    if (ac.state === 'rollout') {
      var t0 = pat.touchdown, t1 = pat.rolloutEnd;
      var q = clamp01(1 - Math.max(0, ac.timer) / this.level.rules.rolloutTime);
      /* 拦阻：一挂上就掉速，最后约 1 s 几乎停在原地 */
      var qe = easeOut(q, ROLLOUT_P);
      return { x: t0.x + (t1.x - t0.x) * qe, z: t0.z + (t1.z - t0.z) * qe };
    }
    if (ac.state === 'launching') {
      var cat = this.byId[ac.catNode];
      var kk = clamp01(1 - Math.max(0, ac.timer) / this.level.rules.launchTime);
      /* 弹射：前 1 s 慢推，滑块到底后 3 s 内冲到末端 */
      var kq = easeIn(kk, LAUNCH_P);
      return { x: cat.x + 88 * kq, z: cat.z };
    }
    if (ac.state === 'airborne') {
      return { x: 330, z: ac.catZ || 40 };
    }
    if (ac.lane) {
      var a = this.byId[ac.from], b = this.byId[ac.to];
      var p = Math.max(0, Math.min(1, ac.prog / ac.lane.len));
      return { x: a.x + (b.x - a.x) * p, z: a.z + (b.z - a.z) * p };
    }
    if (ac.node) {
      var n = this.byId[ac.node];
      return { x: n.x, z: n.z };
    }
    return { x: 0, z: 0 };
  };

  /* 空中待机位：沿舰艏方向排开，避免与甲板重叠 */
  World.prototype.holdPos = function (ac) {
    var pat = this.level.pattern;
    var i = ac.holdSlot || 0;
    var n = this.level.recoverGoal || 4;
    return { x: pat.holdX0 + i * pat.holdStep * (200 / Math.max(1, n * 44)), z: pat.holdZ };
  };

  World.prototype.heading = function (ac) {
    if (ac.state === 'launching' || ac.state === 'airborne') return 0;
    if (ac.state === 'holding') return Math.PI;
    if (ac.state === 'approach' || ac.state === 'rollout') {
      var pat = this.level.pattern;
      return Math.atan2(pat.touchdown.z - pat.entry.z, pat.touchdown.x - pat.entry.x);
    }
    if (ac.lane) {
      var a = this.byId[ac.from], b = this.byId[ac.to];
      return Math.atan2(b.z - a.z, b.x - a.x);
    }
    if (ac.route && ac.routeIdx + 1 < ac.route.length && ac.node) {
      var c = this.byId[ac.node], d = this.byId[ac.route[ac.routeIdx + 1]];
      return Math.atan2(d.z - c.z, d.x - c.x);
    }
    return ac.heading || 0;
  };

  /* 当前瞬时速度（m/s）：给遥测读数和画布特效用。
   * 缓动只改位移曲线，速度取曲线导数就能拿到「越跑越猛 / 一挂就刹住」的真实数值。 */
  World.prototype.speedOf = function (ac) {
    if (!ac) return 0;
    var r = this.level.rules, pat = this.level.pattern;
    if (ac.state === 'launching') {
      var kk = clamp01(1 - Math.max(0, ac.timer) / r.launchTime);
      /* d/dt[88 * k^p] = 88 * p * k^(p-1) / T */
      return 88 * LAUNCH_P * Math.pow(kk, LAUNCH_P - 1) / r.launchTime;
    }
    if (ac.state === 'rollout') {
      var q = clamp01(1 - Math.max(0, ac.timer) / r.rolloutTime);
      var lenR = pat ? segLen(pat.touchdown.x, pat.touchdown.z, pat.rolloutEnd.x, pat.rolloutEnd.z) : 0;
      /* d/dt[len * (1-(1-q)^p)] = len * p * (1-q)^(p-1) / T */
      return lenR * ROLLOUT_P * Math.pow(1 - q, ROLLOUT_P - 1) / r.rolloutTime;
    }
    if (ac.state === 'approach') {
      if (!pat) return 0;
      return segLen(pat.entry.x, pat.entry.z, pat.touchdown.x, pat.touchdown.z) / r.approachTime;
    }
    if (ac.state === 'taxi') return r.taxiSpeed;
    return 0;
  };

  /* 起降阶段与进度：0 → 1，供画布画尾焰、轮烟、速度条 */
  World.prototype.phase = function (ac) {
    if (!ac) return { kind: '', k: 0 };
    var r = this.level.rules;
    if (ac.state === 'launching') {
      return { kind: 'launch', k: clamp01(1 - Math.max(0, ac.timer) / r.launchTime) };
    }
    if (ac.state === 'approach') {
      return { kind: 'approach', k: clamp01(1 - Math.max(0, ac.timer) / r.approachTime) };
    }
    if (ac.state === 'rollout') {
      return { kind: 'rollout', k: clamp01(1 - Math.max(0, ac.timer) / r.rolloutTime) };
    }
    return { kind: '', k: 0 };
  };

  /* 飞机是否压在斜角甲板着舰区上（含滑行途中） */
  World.prototype.inLandingArea = function (ac) {
    var L = this.level.landing;
    if (!L) return false;
    var p = this.pos(ac);
    return segDist(p.x, p.z, L.ax, L.az, L.bx, L.bz) <= L.halfWidth;
  };

  /* 着舰区被谁占着（排除自己） */
  World.prototype.landingBlockedBy = function (selfId) {
    for (var i = 0; i < this.aircraft.length; i++) {
      var ac = this.aircraft[i];
      if (ac.id === selfId) continue;
      if (ac.state === 'hangar' || ac.state === 'holding' || ac.state === 'airborne') continue;
      if (ac.state === 'approach') continue;
      if (this.inLandingArea(ac)) return ac;
    }
    return null;
  };

  /* 空中还有几架在等 */
  World.prototype.airborneCount = function () {
    var n = 0, i, ac;
    for (i = 0; i < this.aircraft.length; i++) {
      ac = this.aircraft[i];
      if (ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout') n++;
    }
    return n;
  };

  /* 允许进场的关卡模式：纯回收，以及「放收交替」的混合关 */
  World.prototype.isRecoveryMission = function () {
    var m = this.level.mode;
    return m === 'recover' || m === 'mixed';
  };

  /* ------------------------------------------------------------ 空域与拦截
   * C08 起有 air 字段才有这一段。空域不是三维空战，是「扇区 + 距离环」的
   * 离散格位：4 个扇区（责任区）× 3 个距离环（外→内）。敌机每 bandTime 秒
   * 往里推一环，推到最内环再往里就是突防——甲板上挨一下。
   *
   * 为什么不建完整飞行模型：这套游戏的操作面是甲板。玩家能决定的是
   * 「放哪几架、还剩几枚弹、把谁调到哪个扇区」，不是俯仰和油门。
   * 一旦给飞机加上转弯半径和能量管理，题眼就从甲板跑到操纵上了。
   */
  World.prototype.isAir = function () { return !!this.air; };

  /* 弹射器按编号排序，突防时按扇区轮流封锁一台 */
  World.prototype.catList = function () {
    var out = [], i;
    for (i = 0; i < this.nodes.length; i++) {
      if (this.nodes[i].kind === 'cat') out.push(this.nodes[i].id);
    }
    out.sort();
    return out;
  };

  World.prototype.airById = function (id) {
    if (!this.air) return null;
    for (var i = 0; i < this.air.inbound.length; i++) {
      if (this.air.inbound[i].id === id) return this.air.inbound[i];
    }
    return null;
  };

  /* 在空中的己方飞机：能拦的只有这些，甲板上和机库里的都不算。
     注意这里刻意只收 airborne —— 拦截、转场、判胜读的都是这一份，
     把等待航线里的飞机也算进来，「几架能打」立刻就假了。
     雷达要画的友机是另一份（radarFriends），两者含义不同。 */
  World.prototype.airFriendlies = function () {
    var out = [], i, ac;
    for (i = 0; i < this.aircraft.length; i++) {
      ac = this.aircraft[i];
      if (ac.state === 'airborne') out.push(ac);
    }
    return out;
  };

  /* 雷达上要画的己方目标：离开地面的都算——弹射升空、等待航线、
     进近、拦阻滑跑。空情关（有 air）时雷达是空域图，只画真在空域里的；
     其余关是「甲板雷达」，它要回答的是「现在甲板以外有几架、在哪个方位」，
     所以进近和滑跑这两段也必须标出来：它们正是「为什么接不了下一架」的原因。 */
  World.prototype.radarFriends = function () {
    var out = [], i, ac, st;
    for (i = 0; i < this.aircraft.length; i++) {
      ac = this.aircraft[i];
      st = ac.state;
      if (this.air) {
        if (st === 'airborne') out.push(ac);
      } else if (st === 'airborne' || st === 'holding' || st === 'approach' || st === 'rollout') {
        out.push(ac);
      }
    }
    return out;
  };

  /* 中继机：空中的预警机。它自己拦不了（不挂弹），
   * 但只要它在天上，别人的转场就能抄近路——这才是「放飞预警机」在甲板上的意义：
   * 你不是多了一架战斗机，你是把「一架只能守一个方向」的代价压小了。 */
  World.prototype.relayUp = function () {
    if (!this.air || !this.air.relay) return null;
    for (var i = 0; i < this.aircraft.length; i++) {
      var ac = this.aircraft[i];
      if (ac.state !== 'airborne') continue;
      if (ac.spec && ac.spec.relay) return ac;
    }
    return null;
  };

  /* 当前一次跨扇区转场要多久：有中继就短一截。 */
  World.prototype.transitTime = function () {
    var base = this.air ? this.air.sectorTime : 0;
    if (!this.air || !this.air.relay) return base;
    return this.relayUp() ? base * this.air.relay.factor : base;
  };

  /* 敌机外观参数：方位角（度，0 = 舰艏）+ 半径（环序号换算成 0..1） */
  World.prototype.airPolar = function (e) {
    var A = this.radar;
    if (!A) return { ang: 0, r: 1 };
    var span = 360 / A.sectors;
    /* 扇区中线朝外；同一格里的两架左右错开，免得雷达上叠成一个点 */
    var ang = e.sector * span + span / 2 + (e.off || 0) * span * 0.16;
    /* 外环在最外：ring = rings-1 → 1.0，最内环 → 内侧但不到圆心 */
    var r = (e.ring + 1) / (A.rings + 1) + (e.prog || 0) / (A.rings + 1);
    return { ang: ang, r: Math.max(0.08, Math.min(1, r)) };
  };

  /* 己方在空中的位置：同样用扇区 + 环，默认落在中环。
     没有空域（非空情关）时 radar 是那份空配置，扇区照算；
     回收中的那几架（holding/approach/rollout）没有 sector，落到 0 号扇区中环——
     它们本来就在舰尾附近，中环是这份离散模型能给的最接近的位置。 */
  World.prototype.friendPolar = function (ac) {
    var A = this.radar;
    if (!A) return { ang: 0, r: 0.5 };
    var span = 360 / A.sectors;
    var sec = ac.sector == null ? 0 : ac.sector;
    var ring = ac.ring == null ? 1 : ac.ring;
    var ang = sec * span + span / 2;
    var r = (ring + 1) / (A.rings + 1);
    return { ang: ang, r: Math.max(0.08, Math.min(1, r)) };
  };

  /* 放一架出去。扇区按弹射器顺位分，中环待战。 */
  World.prototype.enterAirspace = function (ac) {
    if (!this.air) return;
    var cats = this.catList();
    var idx = 0, i;
    for (i = 0; i < cats.length; i++) if (cats[i] === ac.catNode) idx = i;
    ac.sector = idx % this.air.sectors;
    ac.ring = Math.min(1, this.air.rings - 1);
    ac.transit = 0;
    ac.sectorTo = null;
  };

  /* 敌机波次生成。air.waves 的每一项 {at, count, sectors}：
   * sectors 不给就平摊到各扇区，给了就按给的顺序分配。
   *
   * 探测：没有预警机时，敌机要推到 warnRings 环以内才被发现（hidden 标记）；
   * 预警机在空中时，第一批在外环就被看见。看不见的目标不显示、
   * 也不能被拦截——「先放眼睛」因此有了甲板之外的理由。 */
  World.prototype.stepAirSpawn = function () {
    var A = this.air, i, j, wv;
    var relay = this.relayUp();
    var hiddenAt = 0;
    if (A.relay && !relay) hiddenAt = A.relay.warnRings;
    for (i = 0; i < A.waves.length; i++) {
      wv = A.waves[i];
      if (wv.fired) continue;
      if (this.t < wv.at) continue;
      wv.fired = true;
      var cnt = wv.count || 1;
      /* 出场环：常规是外环（rings-1）。自由战役用它做难度爬坡——
       * 后面的波次直接从更靠内的一环出现，等于把「发现得早还是晚」
       * 这条本来就存在的账，算得更紧。改的是这一波，不是全局 bandTime，
       * 因为全局 bandTime 会连已经在飞的敌机一起提速，玩家算好的节奏会被改掉。 */
      var ring0 = (wv.ring == null) ? A.rings - 1
        : Math.max(0, Math.min(A.rings - 1, wv.ring));
      for (j = 0; j < cnt; j++) {
        var sec = (wv.sectors && wv.sectors.length)
          ? wv.sectors[j % wv.sectors.length]
          : (A.seq % A.sectors);
        A.seq++;
        A.inbound.push({
          id: 'e' + (++A.spawned),
          sector: sec,
          ring: ring0,
          prog: 0,
          off: (j % 2 === 0 ? -1 : 1) * (0.5 + Math.floor(j / 2) * 0.4),
          state: 'inbound',
          by: null,
          timer: 0,
          /* 到这一环之前雷达上不显示：没有预警机时是 1（推一环才看见） */
          revealAt: hiddenAt,
          log: wv.log || null
        });
      }
      A.spawnedWaves = (A.spawnedWaves || 0) + 1;
      this.log('warn', wv.log || ('雷达发现来袭目标：' + cnt + ' 架，方位 ' + (sec * (360 / A.sectors) + 360 / A.sectors / 2).toFixed(0) + ' 度'));
    }
  };

  /* 某个敌机此刻是否已被发现：预警机在天上时全部可见，
   * 否则要它自己推进到 revealAt 环以内。 */
  World.prototype.seen = function (e) {
    if (!this.air || !this.air.relay) return true;
    if (this.relayUp()) return true;
    return e.ring < (e.revealAt == null ? 1 : e.revealAt);
  };

  /* 突防：最内环再往里走一格。代价是一台弹射器被封锁——
   * 封锁用的是 C06 那套 n.blocked，所以画布、寻路、遥测全都自动认识它。 */
  World.prototype.airLeak = function (e) {
    var A = this.air;
    e.state = 'leaked';
    e.doneAt = this.t;
    A.leaked++;
    this.incidents++;
    A.damage.push({ sector: e.sector, t: this.t });
    var cats = this.catList();
    if (cats.length && this.level.air.leakBlocks !== false) {
      var cid = cats[e.sector % cats.length];
      var n = this.byId[cid];
      if (n && n.blocked !== true) {
        n.blocked = true;
        this.everBlocked[cid] = true;
        /* 自由战役要撑十二波，突防上限也放到了 5——如果每次突防都永久封死一台，
         * 第三次突防就没法放飞机了，「容许 5 架」等于说了不算。
         * 所以战役里封锁是临时的：损管组清完碎片就恢复（默认 25 秒）。 */
        if (this.level.mode === 'campaign') {
          n.blockTimer = (this.level.campaign && this.level.campaign.leakClear) || 25;
          this.log('alarm', '突防：敌方进入 ' + (e.sector + 1) + ' 号扇区，' + (n.catLabel || cid) +
            ' 被封锁，损管 ' + Math.round(n.blockTimer) + ' 秒');
        } else {
          this.log('alarm', '突防：敌方进入 ' + (e.sector + 1) + ' 号扇区，' + (n.catLabel || cid) + ' 被封锁');
        }
      } else {
        this.log('alarm', '突防：敌方进入 ' + (e.sector + 1) + ' 号扇区，甲板受损');
      }
    } else {
      this.log('alarm', '突防：敌方进入 ' + (e.sector + 1) + ' 号扇区');
    }
  };

  /* 拦截指令。ac 必须已在空中；目标必须还没被处理。
   * 不在同一扇区就先转场：转场只花时间，不花弹药——
   * 这样「两个扇区同时来敌、只放出一架」的困境才成立。 */
  World.prototype.intercept = function (acId, eid) {
    if (!this.air) return { ok: false, msg: '本关没有空情' };
    var ac = this.aircraftById(acId);
    var e = this.airById(eid);
    if (!ac) return { ok: false, msg: '没有这架飞机' };
    if (ac.state !== 'airborne') return { ok: false, msg: '这架不在空中，拦不了' };
    if (!e) return { ok: false, msg: '没有这个目标' };
    if (!this.seen(e)) return { ok: false, msg: '雷达还没发现这个目标，先派预警机上去' };
    if (e.state !== 'inbound') return { ok: false, msg: '这个目标已经处理过了' };
    if (e.by) {
      var holder = this.aircraftById(e.by);
      return { ok: false, msg: (holder ? holder.callsign : '另一架') + ' 已经在拦它了' };
    }
    if (ac.spec && ac.spec.relay) return { ok: false, msg: '预警机不挂弹，它只负责中继' };
    if (ac.ord <= 0) return { ok: false, msg: '这架弹打光了，先去挂弹' };
    if (ac.transit > 0) return { ok: false, msg: '正在转场，还没到 ' + (ac.sectorTo + 1) + ' 号扇区' };

    var same = ac.sector === e.sector;
    /* 跨扇区拦截必须有预警机引导。
     * 这不是为了「让预警机有用」而硬加的规定，而是这一关唯一说得通的分工：
     * 战斗机自己的雷达只看得到机身前方一个锥形，远处的目标要靠管制员用无线电
     * 把它「引导」过去（GCI，二战后期到冷战的标准做法）。
     * 没有预警机时，飞行员只知道眼前这一摊——于是「两个方向同时来敌、
     * 而你只有三架」立刻变成死局，这也是为什么真实的编成里眼睛永远排在最前。 */
    if (!same && this.air.relay && !this.relayUp()) {
      return {
        ok: false,
        msg: '没有预警机引导，无法跨扇区拦截（先放哨兵上去）'
      };
    }
    /* 转场时长由中继决定：预警机在天上时这一段变短。 */
    var tt = this.transitTime();
    /* 弹药在这一刻就扣掉：导弹已经离架，命中与否是后面的事。
     * 若改成命中才扣，玩家可以拿「没打中」当免费试探。 */
    ac.ord--;
    e.by = ac.id;
    e.state = 'engaged';
    e.timer = this.air.engageTime + (same ? 0 : tt);
    /* 记下「咬住它的那一环」。命中率不是常数——目标越靠近本舰，
     * 留给飞行员的时间越少，越仓促。没有这一条，早拦和晚拦的
     * 结果几乎一样（敌机被咬住就不内推），「越早发现越便宜」
     * 就只是口号，学生算不出来。 */
    e.engagedRing = e.ring;
    if (!same) {
      ac.sectorTo = e.sector;
      ac.transit = tt;
      this.log('info', ac.callsign + ' 转场至 ' + (e.sector + 1) + ' 号扇区（' +
        tt.toFixed(0) + ' 秒），拦截来袭目标');
    } else {
      this.log('info', ac.callsign + ' 锁定 ' + (e.sector + 1) + ' 号扇区的来袭目标');
    }
    return { ok: true, msg: same ? '已锁定，正在接敌' : '正在转场接敌' };
  };

  World.prototype.resolveEngage = function (e) {
    var A = this.air;
    var ac = e.by ? this.aircraftById(e.by) : null;
    e.by = null;
    /* 拦截机中途返航/落地了，这一发就不算数 */
    if (!ac || ac.state !== 'airborne') {
      e.state = 'inbound';
      A.misses++;
      this.log('warn', '拦截中断：' + (ac ? ac.callsign : '拦截机') + ' 已不在空中，目标继续内推');
      return;
    }
    ac.sector = e.sector;
    ac.sectorTo = null;
    /* 命中率随咬住的那一环打折：最外环 = pHit，往内每环 -0.22（下限 0.45）。
     * 这是「早发现」唯一能被学生算出来的价格：
     * 同一架敌机，在外环咬住是 0.82，拖到中环是 0.60，到内环只剩 0.45——
     * 晚了不只是慢一点，是大概率白打一枚弹。 */
    var ringAt = (e.engagedRing == null ? e.ring : e.engagedRing);
    var late = Math.max(0, (A.rings - 1) - ringAt);
    var pHit = Math.max(0.45, A.pHit - late * 0.22);
    e.engagedRing = null;
    if (this.rnd() <= pHit) {
      e.state = 'killed';
      e.doneAt = this.t;
      A.kills++;
      this.log('good', ac.callsign + ' 击落 1 架：' + (e.sector + 1) + ' 号扇区，' + (e.ring + 1) + ' 环');
    } else {
      e.state = 'inbound';
      A.misses++;
      this.log('warn', ac.callsign + ' 未命中（' +
        (late > 0 ? '目标已推到 ' + (ringAt + 1) + ' 环，仓促拦截' : '正常拦截') +
        '），目标继续内推（剩 ' + ac.ord + ' 枚）');
    }
  };

  /* 自由战役：排下一波。
   *
   * 节奏是「攒够时间就放一批」，不是「打完一批再计时」——后者会让
   * 玩家发现「故意不拦」能把节奏拖慢，于是最优解变成看着敌机突防。
   * 现在时间到就放，拦不住就只能拿突防数去还。
   *
   * 加码只加两样：架数与出场环。不加 bandTime，也不动 pHit：
   * 那两个是全局量，改了会连已经在飞的敌机一起变，玩家算好的账会当场失效。 */
  World.prototype.stepCampaign = function () {
    var C = this.camp, A = this.air;
    if (!C || !A || this.over) return;
    if (C.wave >= C.wavesToWin) return;
    if (this.t < C.nextAt) return;
    C.wave++;
    var n = C.wave;
    /* growEvery 为 0 表示「每波就一架」：这一关的难度长在「越靠里」，
     * 不长在数量上。甲板四架飞机的周转摆在那儿，数量加码只会把玩家
     * 逼成「干脆不拦」，那不是考调度，是考算术。 */
    var grow = C.growEvery > 0 ? Math.floor((n - 1) / C.growEvery) * C.growBy : 0;
    var count = Math.max(1, C.count0 + grow);
    /* 扇区用可复现随机：同一 seed、同一套操作，敌机永远出现在同一批扇区，
     * 复盘时「上次这波是从 3 号扇区来的」才立得住。 */
    var sector = Math.floor(this.rnd() * A.sectors) % A.sectors;
    /* 出场环默认给外环、并且**显式写出来**：留 null 的话，
     * 「第 3 波从外环来还是从 1 环来」这件事在数据里读不到，
     * 复盘与自检都得回头问 stepAirSpawn 的兜底值才算得清。 */
    var ring = A.rings - 1;
    if (n >= C.deepFrom && (n - C.deepFrom) % C.deepEvery === 0) {
      ring = Math.max(1, A.rings - 1 - Math.floor((n - C.deepFrom) / C.deepEvery + 1));
    }
    A.waves.push({
      at: this.t,
      count: count,
      sectors: [sector],
      ring: ring,
      log: '第 ' + n + ' 波：' + count + ' 架，' + (sector + 1) + ' 号扇区' +
        (ring < A.rings - 1 ? '，出场即 ' + (ring + 1) + ' 环' : ''),
      fired: false
    });
    C.nextAt = this.t + C.waveGap;
  };

  World.prototype.campaignScore = function () {
    var C = this.camp, A = this.air;
    if (!C) return 0;
    var kills = A ? A.kills : 0;
    var leaked = A ? A.leaked : 0;
    return kills * 100 + this.launched * 40 + (C.wave - leaked) * 50 - leaked * 150;
  };

  /* 名字不能叫 stepAir：那一层已经是「飞机自身每帧掉油」的 stepAir(ac, dt)，
   * 同名会被后者的 2200 行付上去直接盖掉（JS 函数声明按执行顺序覆盖），
   * 现象是雷达一个敌机都不动，也不报错。 */
  World.prototype.stepAirspace = function (dt) {
    var A = this.air;
    if (!A) return;
    /* 被突防封住的弹射器：损管清了碎片就恢复。
     * 只认 blockTimer 这个自己打的标记，不碰 C06 火情留下的 blocked——
     * 那类封锁要玩家派损管，乱解会把那一课的规则架空。 */
    var ni, nn;
    for (ni = 0; ni < this.nodes.length; ni++) {
      nn = this.nodes[ni];
      if (!(nn.blockTimer > 0)) continue;
      nn.blockTimer -= dt;
      if (nn.blockTimer <= 0) {
        nn.blockTimer = 0;
        nn.blocked = false;
        this.log('good', (nn.catLabel || nn.id) + ' 损管完成，恢复可用');
      }
    }
    /* 先排波次再出场：同一帧内「刚决定放这一波」就该立刻出现在雷达上，
     * 否则玩家会看到倒计时归零却什么也没有的一帧空窗。 */
    this.stepCampaign();
    this.stepAirSpawn();

    var i, e;
    for (i = 0; i < A.inbound.length; i++) {
      e = A.inbound[i];
      if (e.state === 'killed' || e.state === 'leaked') continue;
      if (e.state === 'engaged') {
        e.timer -= dt;
        if (e.timer <= 0) { this.resolveEngage(e); continue; }
        /* 交战中被咬住的敌机并不停住，只是内推变慢（默认 0.45 倍）。
         *
         * 早先写的是「交战中完全停止内推」，结果是：只要咬住了就一定安全，
         * 于是「外环就拦」和「推到中环才拦」的结果一模一样（实测都 250.0 s 通关），
         * 这一关的题眼就不存在了。改成慢速穿越之后，晚拦有了真实的代价：
         * 咬住时目标越靠近最内环，它剩下的余量越少，同样的 6 秒交战时间
         * 就可能把它送过终点——「越早发现越便宜」变成一道能算的账。
         *
         * 转场途中也在内推：导弹还在路上，目标当然还在飞。 */
        e.prog += dt * A.engageAdvance / A.bandTime;
        while (e.prog >= 1 && e.ring > 0) { e.prog -= 1; e.ring -= 1; }
        if (e.ring <= 0) this.airLeak(e);
        continue;
      }
      e.prog += dt / A.bandTime;
      while (e.prog >= 1 && e.ring > 0) { e.prog -= 1; e.ring -= 1; }
      /* 推进到最内环本身就算突防。
       * 这一条是 C08 的题眼所在：如果「到了最内环还有 20 秒可以拦」，
       * 那晚拦也只是慢一点，学生学不到「越早发现越便宜」。
       * 现在最内环就是终点，ring = 0 一出现就判突防——
       * 所以要拦就得在它还在一环以外时把它咬住。 */
      if (e.ring <= 0) this.airLeak(e);
    }

    /* 转场计时 */
    var j, ac;
    for (j = 0; j < this.aircraft.length; j++) {
      ac = this.aircraft[j];
      if (ac.state !== 'airborne') continue;
      if (ac.transit > 0) {
        ac.transit = Math.max(0, ac.transit - dt);
        if (ac.transit === 0 && ac.sectorTo != null) {
          ac.sector = ac.sectorTo;
          ac.sectorTo = null;
        }
      }
    }
  };

  /* 空情汇总：雷达屏、遥测、判胜负都读这一份，不各算各的。
     读的是 this.radar，而 radar 在每一幕都由 this.air 重建（C08/C11 有真实
     空域，其余关是空配置）。这样「有没有 air」只影响内容，不影响读数形状，
     底栏雷达也不会因为非空情关而空白。 */
  World.prototype.airStatus = function () {
    var A = this.radar;
    if (!A) return null;
    var i, e, live = 0, engaged = 0, threatened = 0, hidden = 0;
    for (i = 0; i < A.inbound.length; i++) {
      e = A.inbound[i];
      if (e.state === 'killed' || e.state === 'leaked') continue;
      live++;
      if (!this.seen(e)) { hidden++; continue; }
      if (e.state === 'engaged') engaged++;
      if (e.ring <= 0) threatened++;
    }
    var allFired = true;
    for (i = 0; i < A.waves.length; i++) if (!A.waves[i].fired) allFired = false;
    var cleared = allFired && live === 0;
    var relay = this.relayUp();
    return {
      sectors: A.sectors,
      rings: A.rings,
      kills: A.kills,
      misses: A.misses,
      leaked: A.leaked,
      maxLeak: A.maxLeak,
      live: live,
      engaged: engaged,
      threatened: threatened,
      hidden: hidden,
      spawned: A.spawned,
      allFired: allFired,
      cleared: cleared,
      leakedOut: A.leaked > A.maxLeak,
      /* 中继状态：界面上要能一眼看出「转场为什么快了/慢了」 */
      relayOn: !!relay,
      relayBy: relay ? relay.callsign : null,
      /* 累计升空过的中继机数（落地也算）。步骤条读它而不是 relayOn：
       * 「放飞预警机」在弹射那一刻就完成了，飞机后来返场不该把这一步打回去。 */
      guardUp: this.guardUp || 0,
      guardGoal: this.level.guardGoal || 0,
      transitTime: this.transitTime(),
      baseTransit: A.sectorTime,
      inbound: A.inbound.slice()
    };
  };

  /* ------------------------------------------------------------ 夜间灯光
   * 白天关没有 lights，isNight() 为假，下面这套判断整段短路。
   * 夜间关的题眼全在这里：进场许可不再只看甲板空不空，而先看灯光条不条件。
   */
  World.prototype.isNight = function () {
    return !!(this.level.night || (this.level.rules && this.level.rules.night));
  };

  /* 灯光是否满足目视进近条件：
   *   optics  光学助降灯必须亮 —— 飞行员靠它判断高低
   *   deck    甲板照明必须是「暗」——
   *           full（亮）会把助降灯淹掉，飞行员对不上下滑道；
   *           off（全关）看不见着舰带边界，晚上分不清跑道在哪。
   * 返回 { ok, code, msg }，code 给 UI 用（optics-off / deck-full / deck-off）。 */
  World.prototype.lightCheck = function () {
    if (!this.isNight()) return { ok: true, code: 'day', msg: '昼间目视条件良好' };
    if (!this.lights.optics) {
      return { ok: false, code: 'optics-off', msg: '光学助降灯未开，飞行员没有下滑道' };
    }
    if (this.lights.deck === 'full') {
      return { ok: false, code: 'deck-full', msg: '甲板照明过亮，助降灯被淹掉' };
    }
    if (this.lights.deck === 'off') {
      return { ok: false, code: 'deck-off', msg: '甲板照明全关，看不见着舰带边界' };
    }
    return { ok: true, code: 'ok', msg: '灯光条件满足夜间进近' };
  };

  World.prototype.setOptics = function (on) {
    if (!this.isNight()) return { ok: false, msg: '昼间无需助降灯' };
    if (this.over) return { ok: false, msg: '任务已结束' };
    on = !!on;
    if (this.lights.optics === on) return { ok: false, msg: on ? '助降灯已开' : '助降灯已关' };
    this.lights.optics = on;
    this.stats.lightsSet = true;
    this.log(on ? 'good' : 'warn', on ? '光学助降灯已开启' : '光学助降灯已关闭');
    this.noteLightChange();
    return { ok: true };
  };

  World.prototype.setDeckLight = function (level) {
    if (!this.isNight()) return { ok: false, msg: '昼间无需甲板照明' };
    if (this.over) return { ok: false, msg: '任务已结束' };
    if (level !== 'off' && level !== 'dim' && level !== 'full') return { ok: false, msg: '档位无效' };
    if (this.lights.deck === level) return { ok: false, msg: '已在该档位' };
    this.lights.deck = level;
    this.stats.lightsSet = true;
    var t = level === 'full' ? '亮' : (level === 'dim' ? '暗' : '全关');
    this.log('info', '甲板照明调至「' + t + '」');
    this.noteLightChange();
    return { ok: true };
  };

  /* 灯光在进近途中变了：飞行员失去引导，只能复飞。
   * 这是本关最狠的一条——先把灯调好再放人，否则白烧 18 秒和一次事故。 */
  World.prototype.noteLightChange = function () {
    if (!this.isNight()) return;
    var chk = this.lightCheck();
    if (chk.ok) return;
    for (var i = 0; i < this.aircraft.length; i++) {
      var ac = this.aircraft[i];
      if (ac.state !== 'approach') continue;
      ac.state = 'holding';
      ac.timer = 0;
      ac.fuel = Math.max(1, ac.fuel - 6);
      this.incidents++;
      this.log('alarm', ac.callsign + ' 进近中失去灯光引导，被迫复飞（事故 +1）');
    }
  };

  /* 剧本故障：到点自己跳一次，逼玩家在飞行中途重设灯光。
   * 但故障不会在有人正在进近/滑跑时跳——那不是玩家的错，硬跳等于白送一次事故。
   * 顺序上等甲板静下来再跳，压力一点没少：灯变了，下一架照样进不去。 */
  World.prototype.stepFaults = function () {
    if (!this.isNight() || this.over) return;
    var i, busy = false;
    for (i = 0; i < this.aircraft.length; i++) {
      var a = this.aircraft[i];
      if (a.state === 'approach' || a.state === 'rollout') { busy = true; break; }
    }
    for (i = 0; i < this.faults.length; i++) {
      var f = this.faults[i];
      if (f.fired || this.t < f.at) continue;
      if (busy) continue;
      f.fired = true;
      this.faultCount++;
      if (f.target === 'optics') {
        if (!!f.to === this.lights.optics) { continue; }
        this.lights.optics = !!f.to;
      } else {
        if (f.to === this.lights.deck) { continue; }
        this.lights.deck = f.to;
      }
      this.log('alarm', f.msg);
      this.noteLightChange();
    }
  };

  /* ---------- 损管 ----------
   * 六个函数，三层：火自己烧起来（stepFires）、队伍走过去并灭火（stepTeams）、
   * 玩家点一个着火点派队伍（dispatch）。队伍走路不受甲板占位限制——
   * 人是走在甲板上的，不是滑行的，所以不用 lockRoute 那套预约。 */

  World.prototype.fireAt = function (nodeId) {
    for (var i = 0; i < this.fires.length; i++) {
      var f = this.fires[i];
      if (!f.out && f.fired && f.node === nodeId) return f;
    }
    return null;
  };

  World.prototype.fireById = function (id) {
    for (var i = 0; i < this.fires.length; i++) if (this.fires[i].id === id) return this.fires[i];
    return null;
  };

  World.prototype.teamById = function (id) {
    for (var i = 0; i < this.teams.length; i++) if (this.teams[i].id === id) return this.teams[i];
    return null;
  };

  World.prototype.teamOnFire = function (fireId) {
    for (var i = 0; i < this.teams.length; i++) {
      var t = this.teams[i];
      if (t.fireId === fireId && t.state !== 'idle') return t;
    }
    return null;
  };

  World.prototype.idleTeams = function () {
    var out = [];
    for (var i = 0; i < this.teams.length; i++) if (this.teams[i].state === 'idle') out.push(this.teams[i]);
    return out;
  };

  World.prototype.activeFires = function () {
    var out = [];
    for (var i = 0; i < this.fires.length; i++) {
      var f = this.fires[i];
      if (f.fired && !f.out) out.push(f);
    }
    return out;
  };

  /* 被封锁的节点数。判「路线是不是被火烧断」用它：
   * 火灭掉的同一刻会先解封锁，但那一刻算出来的路线已经是断的。 */
  World.prototype.countBlocked = function () {
    var n = 0;
    for (var i = 0; i < this.nodes.length; i++) if (this.nodes[i].blocked) n++;
    return n;
  };

  /* 点到场路径：这里用简单的广度优先，且**不避让**封锁节点——
   * 唯一的例外是终点本身（火点当然是被封住的，队伍就是要去那儿）。 */
  World.prototype.routeToFire = function (nodeId) {
    var start = this.dc.station;
    if (start === nodeId) return [start];
    var prev = {}, seen = {}, queue = [start], i;
    seen[start] = true;
    while (queue.length) {
      var cur = queue.shift();
      if (cur === nodeId) break;
      var list = this.adj[cur] || [];
      for (i = 0; i < list.length; i++) {
        var nx = list[i].to;
        if (seen[nx]) continue;
        var nn = this.byId[nx];
        if (!nn) continue;
        /* 别的火点过不去；终点是本次目标，允许 */
        if (nx !== nodeId && this.fireAt(nx)) continue;
        seen[nx] = true;
        prev[nx] = cur;
        queue.push(nx);
      }
    }
    if (!seen[nodeId]) return null;
    var seq = [nodeId], cur2 = nodeId, guard = 0;
    while (cur2 !== start && guard++ < 200) {
      cur2 = prev[cur2];
      if (!cur2) return null;
      seq.unshift(cur2);
    }
    return seq;
  };

  /* 派一支队伍去某处火点。teamId 省略时自动挑一支空闲的。 */
  World.prototype.dispatch = function (fireId, teamId) {
    if (!this.dc) return { ok: false, msg: '本关没有损管配置' };
    if (this.over) return { ok: false, msg: '任务已结束' };
    var fire = this.fireById(fireId);
    if (!fire) return { ok: false, msg: '没有这个火点' };
    if (!fire.fired) return { ok: false, msg: '那里还没起火' };
    if (fire.out) return { ok: false, msg: '这处火已经灭了' };
    if (this.teamOnFire(fireId)) return { ok: false, msg: '已经有队伍在去了' };

    var team = null;
    if (teamId != null) {
      team = this.teamById(teamId);
      if (!team) return { ok: false, msg: '没有这支队伍' };
      if (team.state !== 'idle') return { ok: false, msg: '第 ' + (team.id + 1) + ' 队还在处置别处' };
    } else {
      var idle = this.idleTeams();
      if (!idle.length) return { ok: false, msg: '两支损管队都在处置中' };
      team = idle[0];
    }

    var route = this.routeToFire(fire.node);
    if (!route) return { ok: false, msg: '火烧断了通路，队伍过不去' };

    team.state = team.route && team.route.length ? 'moving' : 'moving';
    team.fireId = fire.id;
    team.route = route;
    team.routeIdx = 0;
    team.timer = this.dc.travelPad;
    var p0 = this.teamPos(team);
    team.x = p0.x;
    team.z = p0.z;
    team.node = this.dc.station;
    this.busyTeams = 0;
    for (var bi = 0; bi < this.teams.length; bi++) if (this.teams[bi].state !== 'idle') this.busyTeams++;
    if (this.busyTeams >= this.teams.length && this.teams.length > 1) this.bothTeamsUsed = true;
    if (this.busyTeams >= 2) this.stats.bothTeams = true;
    this.stats.fire = true;
    this.log('info', '第 ' + (team.id + 1) + ' 损管队出动：' + fire.label);
    return { ok: true, team: team, route: route };
  };

  World.prototype.recallTeam = function (teamId) {
    var team = this.teamById(teamId);
    if (!team || team.state === 'idle') return { ok: false, msg: '这支队伍本来就在待命' };
    team.state = 'idle';
    team.fireId = null;
    team.route = [];
    team.routeIdx = 0;
    team.timer = 0;
    team.node = this.dc ? this.dc.station : null;
    var p = this.teamPos(team);
    team.x = p.x; team.z = p.z;
    /* 撤回也要重算忙碌队数：否则「待命 N 支」永远少算一支，
     * 按钮灰着不让派队，而实际有空队。 */
    this.busyTeams = 0;
    for (var bi = 0; bi < this.teams.length; bi++) if (this.teams[bi].state !== 'idle') this.busyTeams++;
    this.log('info', '第 ' + (team.id + 1) + ' 损管队撤回');
    return { ok: true };
  };

  /* 队伍位置：单程按路径节点直插，不做曲线——它是甲板上的小人，不是飞机 */
  World.prototype.teamPos = function (team) {
    if (!team) return { x: 0, z: 0 };
    if (team.state === 'idle') {
      var st = this.byId[this.dc ? this.dc.station : 'DC'];
      return st ? { x: st.x, z: st.z } : { x: 0, z: 0 };
    }
    if (team.x != null && team.z != null) return { x: team.x, z: team.z };
    var n0 = this.byId[this.dc ? this.dc.station : 'DC'];
    return n0 ? { x: n0.x, z: n0.z } : { x: 0, z: 0 };
  };

  /* 起火：到点跳一处，但**不在有人停着的位置起火**——
   * 否则等于凭空烧掉一架飞机，那不是玩家能防的事。 */
  World.prototype.stepFires = function (dt) {
    if (!this.dc || this.over) return;
    for (var i = 0; i < this.fires.length; i++) {
      var f = this.fires[i];
      if (f.fired || this.t < f.at) continue;
      var n = this.byId[f.node];
      if (!n) { f.fired = true; f.out = true; continue; }
      if (n.occ || n.reserved) continue;   /* 有人/有预约，等它空出来再烧 */
      f.fired = true;
      n.blocked = true;
      this.everBlocked[f.node] = true;
      this.fireSeq++;
      this.log('alarm', f.label + ' · 通道封锁');
    }
  };

  World.prototype.stepTeams = function (dt) {
    if (!this.dc || this.over) return;
    for (var i = 0; i < this.teams.length; i++) {
      var team = this.teams[i];
      if (team.state === 'idle') continue;

      if (team.timer > 0) { team.timer = Math.max(0, team.timer - dt); continue; }

      if (team.state === 'moving') {
        var route = team.route || [];
        if (team.routeIdx >= route.length - 1) {
          /* 到位，开打 */
          team.state = 'fighting';
          team.timer = this.dc.fixTime;
          var tn = this.byId[route[route.length - 1]];
          if (tn) { team.x = tn.x; team.z = tn.z; }
          this.log('info', '第 ' + (team.id + 1) + ' 损管队到场，开始灭火');
          continue;
        }
        var nextId = route[team.routeIdx + 1];
        var nx = this.byId[nextId];
        if (!nx) { team.routeIdx++; continue; }
        var dx = nx.x - (team.x || 0), dz = nx.z - (team.z || 0);
        var d = Math.sqrt(dx * dx + dz * dz);
        var stepLen = this.dc.speed * dt;
        if (d <= stepLen || d < 1e-6) {
          team.x = nx.x; team.z = nx.z;
          team.node = nextId;
          team.routeIdx++;
        } else {
          team.x = (team.x || 0) + dx / d * stepLen;
          team.z = (team.z || 0) + dz / d * stepLen;
          team.heading = Math.atan2(dz, dx);
        }
        continue;
      }

      if (team.state === 'fighting') {
        if (team.timer > 0) continue;
        var fire = this.fireById(team.fireId);
        if (fire) {
          fire.out = true;
          var fn = this.byId[fire.node];
          if (fn) fn.blocked = false;
          this.firesOut++;
          /* 只有「原本封住、现在通了」才算修通：一开始就没烧到的节点不算 */
          if (this.everBlocked[fire.node]) this.reopened[fire.node] = true;
          for (var rk in this.reopened) if (this.reopened[rk]) { this.stats.reopen = true; break; }
          this.log('good', fire.label.replace('起火', '') + '火已扑灭 · 通道恢复');
        }
        team.state = 'idle';
        team.fireId = null;
        team.route = [];
        team.routeIdx = 0;
        team.timer = 0;
        var stn = this.byId[this.dc.station];
        if (stn) { team.x = stn.x; team.z = stn.z; }
      }
    }
    this.busyTeams = 0;
    for (var bi = 0; bi < this.teams.length; bi++) if (this.teams[bi].state !== 'idle') this.busyTeams++;
  };

  /* 一条通道被烧断后，剩下哪几台弹射器还够得着？
   * 用 pathFind 从最近的一个空停机位试过去：不可达就说明这台暂时用不了。
   * 界面拿这个渲染「可用弹射位」，别让学生点了一台走不到的。 */
  World.prototype.catsReachable = function () {
    var out = [], i, k;
    var cats = this.catsOnline();
    var spots = ['P1', 'P2', 'P3', 'P4', 'P5'];
    for (i = 0; i < cats.length; i++) {
      var ok = false;
      for (k = 0; k < spots.length; k++) {
        var sp = this.byId[spots[k]];
        if (!sp || sp.occ || sp.reserved) continue;
        if (pathFind(this, spots[k], cats[i], null)) { ok = true; break; }
      }
      if (ok) out.push(cats[i]);
    }
    return out;
  };

  World.prototype.canApproach = function (ac) {
    /* 放行模式：只要这一关有着舰几何（landing + pattern + LZ），
     * 就允许接机——不再拿 mode 卡。十一关现在都有这套几何：
     * 前七关原本是「放出去就不回来了」，加了返航之后它们也得能把人接下来，
     * 否则点了「返航」只是把飞机从画面外挪到等待航线，然后卡在那里。
     * 纯空战关（C08）甲板上没有 holding 机，这条放行对它没有影响。 */
    if (!this.level.pattern || !this.level.landing) {
      return { ok: false, msg: '本关没有着舰几何，接不了机' };
    }
    /* 升空（airborne）也算：返航的第一段就是「脱离编队」，落地前不必
     * 先手动把它挪进等待航线——那是玩家点两次按钮才能做完的一件事。 */
    if (!ac || (ac.state !== 'holding' && ac.state !== 'airborne')) {
      return { ok: false, msg: '这架飞机不在空中待机' };
    }
    /* 夜间：灯光条件优先于甲板条件——灯不对，甲板空着也不能进 */
    var lc = this.lightCheck();
    if (!lc.ok) return { ok: false, msg: lc.msg, light: lc.code };
    if (!this.wireReady) {
      return {
        ok: false,
        msg: this.wireTimer > 0 ? '拦阻索重设中（还有 ' + Math.ceil(this.wireTimer) + ' 秒）'
          : '拦阻索未就绪，先点「重设拦阻索」'
      };
    }
    var blocker = this.landingBlockedBy(ac.id);
    if (blocker) return { ok: false, msg: '着舰区被 ' + blocker.callsign + ' 占用', blocker: blocker };
    for (var i = 0; i < this.aircraft.length; i++) {
      var o = this.aircraft[i];
      if (o.id !== ac.id && (o.state === 'approach' || o.state === 'rollout')) {
        return { ok: false, msg: o.callsign + ' 正在进近，等它落定', busy: o };
      }
    }
    return { ok: true };
  };

  /* 允许进场：进入 approach 状态 */
  World.prototype.approach = function (ac) {
    var chk = this.canApproach(ac);
    if (!chk.ok) {
      /* 只有把飞机送向被占用的甲板才算事故；排队等待不算 */
      if (chk.blocker) {
        this.incidents++;
        this.log('warn', '进场被拒：' + chk.msg + '（事故 +1）');
      } else {
        this.log('info', '进场被拒：' + chk.msg);
      }
      return chk;
    }
    ac.state = 'approach';
    ac.timer = this.level.rules.approachTime;
    this.log('info', ac.callsign + ' 获准进场，开始下降');
    return { ok: true };
  };

  /* 复飞：空中油量最低的优先 */
  World.prototype.waveOff = function (ac) {
    if (!ac) return { ok: false, msg: '未选择飞机' };
    if (ac.state !== 'holding') return { ok: false, msg: '只有空中待机可以复飞' };
    this.incidents++;
    ac.fuel = Math.max(1, ac.fuel - 6);
    this.log('warn', ac.callsign + ' 复飞，重新加入等待航线');
    return { ok: true };
  };

  /* 返航：把已经飞出去的飞机叫回来。
   * 这是「放出去就不回来了」这个缺口的补丁——飞机弹出去之后，
   * 除了 C08 能拦敌机、C09 能循环出动，其余关里它就是一个飞在画面外、
   * 点不到也管不着的状态，判胜负那边也从来不数它。
   *
   * 落到 holding 而不是直接落地：返航是「回到等待航线」，
   * 什么时候进场仍然要玩家自己排——先清着舰区、先看灯光、
   * 先等拦阻索。一步到位把两件事压成一件事，这一课就没了。
   * 没有 pattern 的关（理论上不存在了，但内核不假设数据）直接拒绝。 */
  World.prototype.recall = function (ac) {
    if (!ac) return { ok: false, msg: '未选择飞机' };
    if (ac.state !== 'airborne') {
      return {
        ok: false,
        msg: ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout'
          ? '这架已经在返航流程里了'
          : '这架飞机不在空中'
      };
    }
    if (!this.level.pattern) return { ok: false, msg: '本关没有等待航线，接不回来' };
    ac.state = 'holding';
    ac.timer = 0;
    ac.holdSlot = this.holdSeq++;
    ac.alt = 1;
    ac.transit = 0;
    ac.sectorTo = null;
    ac.airTimer = 0;
    this.log('info', ac.callsign + ' 收到返航指令，脱离编队回到等待航线');
    return { ok: true };
  };

  /* 重置拦阻索：拦阻后拦阻索被拉出，必须手动重设 8 秒才能接下一架 */
  World.prototype.resetWire = function () {
    if (this.wireReady) return { ok: false, msg: '拦阻索已就绪' };
    if (this.wireTimer > 0) return { ok: false, msg: '拦阻索仍在重设' };
    this.wireTimer = this.level.rules.wireResetTime;
    this.stats.firstWire = true;
    this.log('info', '开始重设拦阻索，8 秒后可用');
    return { ok: true };
  };

  /* 拦阻后：拦阻索被拉出，需要重设 */
  World.prototype.startWireTimer = function () {
    this.wireReady = false;
    this.wireTimer = 0;
  };

  /* 空中燃油随时间消耗；耗尽即迫降（记事故）。
   * fuelBurn 是可选项（前七关的一部分、C10 的大部分幕都没有）：没写就是 0——
   * 曾经直接 `rules.fuelBurn * dt`，undefined × 数 = NaN，
   * NaN 一路传染进 fuel，Math.max(0, NaN) 还是 NaN，迫降判定永远不触发，
   * 飞机烧着一箱「不是数」的油停在等待航线里。
   *
   * 现在的不再是「每秒掉一个常数」，而是按飞行阶段分档：
   * 爬升冲量（弹射后 15 秒）> 进近 > 警戒 > 待机，落地滑跑几乎不烧，
   * 低油再乘一档。系数与理由写在文件头的 FUEL_* 常量那里。
   *
   * 为什么 airborne 也必须烧：空战关里飞机升空之后就在画面外待着，
   * 原先只有 holding 掉油，于是「放出去」变成零成本——放得越多越好，
   * 油耗这条约束整关不存在。现在升空即进爬升段，之后按警戒油门走，
   * 「先放几架」才真的是一笔要付油钱的账。 */
  World.prototype.fuelRate = function (ac) {
    var base = (this.level.rules && this.level.rules.fuelBurn) || 0;
    if (!base) return 0;
    var k = FUEL_PHASE[ac.state] || 0;
    if (!k) return 0;
    /* 爬升段：弹射后头 15 秒开加力。launchedAt 是内核在 launch() 里打的戳；
     * 开局就在空中、或者从上一幕接过来的飞机没有这个戳，从 0 算，
     * 也就是当它已经飞在巡航高度上——不该凭空给它一段加力。 */
    if (ac.state === 'airborne' && ac.launchedAt != null &&
        (this.t - ac.launchedAt) < FUEL_CLIMB_TIME) {
      k *= FUEL_CLIMB;
    }
    /* 跨扇区转场也开加力：9 秒（有中继 4 秒）要赶完一个扇区的距离 */
    if (ac.transit > 0) k *= FUEL_TRANSIT;
    /* 低油留余油：越接近见底，越不敢按最优巡航烧 */
    if (ac.fuel < FUEL_LOW) k *= FUEL_LOW_GAIN;
    /* 机种自身的耗油特性：重锤两台大推力发动机配的是大油箱，
     * 同一箱油能多飞约四成（fuelFactor 0.72）。乘在这里而不是改
     * FUEL_PHASE——相位系数讲的是「在干什么」，机种系数讲的是「谁在飞」。 */
    if (ac.spec && ac.spec.fuelFactor != null) k *= ac.spec.fuelFactor;
    return base * k;
  };

  World.prototype.stepAir = function (ac, dt) {
    var burning = ac.state === 'airborne' || ac.state === 'holding' ||
      ac.state === 'approach' || ac.state === 'rollout';
    if (!burning) return;
    var burn = this.fuelRate(ac) * dt;
    if (burn > 0) {
      ac.fuel = Math.max(0, ac.fuel - burn);
      /* 三档油量告警：只报一次，且只报真正在天上的那几档状态——
       * 否则滑跑接地那 0.2 倍也会刷一条「低油」出来。 */
      if (ac.fuelWarn == null) ac.fuelWarn = 0;
      if (ac.fuelWarn < 1 && ac.fuel < FUEL_BINGO && ac.state !== 'rollout') {
        ac.fuelWarn = 1;
        this.log('warn', ac.callsign + ' 到达返航油量 ' + Math.round(ac.fuel) +
          '% · 该安排回收了');
      }
      if (ac.fuelWarn < 2 && ac.fuel < FUEL_LOW && ac.state !== 'rollout') {
        ac.fuelWarn = 2;
        this.log('alarm', ac.callsign + ' 燃油仅剩 ' + Math.round(ac.fuel) +
          '% · 优先让它进场');
      }
    }
    if (ac.fuel <= 0 && ac.state !== 'rollout') {
      ac.state = 'ditched';
      ac.timer = 0;
      this.ditched++;
      this.incidents++;
      this.log('alarm', ac.callsign + ' 燃油耗尽，被迫海上迫降');
    }
  };

  /* 舰载机是否在喷流危险区（排除自己）
   * 尾流大小随机型：螺旋桨预警机的尾流比战斗机宽得多，
   * 所以关卡可以用 blastType 给某一机型另配一套矩形。
   *
   * 没有另配矩形的机型按 spec.blastScale 缩放基础矩形——
   * 重型机的两台大推力发动机吹出来的尾流本来就比游隼宽，
   * 而「尾流更宽」正是重锤要付的甲板代价：它一上弹射器，
   * 后面一整排停机位都得先清空。 */
  World.prototype.blastAt = function (catId, typeId) {
    var bt = this.level.blastType;
    if (bt && typeId && bt[typeId] && bt[typeId][catId]) return bt[typeId][catId];
    var base = this.level.blast[catId];
    if (!base) return base;
    var sp = typeId ? specOf(typeId) : null;
    var sc = (sp && sp.blastScale) || 1;
    if (sc === 1) return base;
    /* 从弹射器那一端往前扩：机尾喷口在 x0 一侧，放大时只向外吃甲板，
     * 起点不动——否则尾流会缩回飞机身上，看上去像没画。 */
    var cx = (base.x0 + base.x1) / 2, cz = (base.z0 + base.z1) / 2;
    return {
      x0: base.x0,
      x1: cx + (base.x1 - cx) * sc,
      z0: cz - (cz - base.z0) * sc,
      z1: cz + (base.z1 - cz) * sc
    };
  };

  World.prototype.blastBlockedBy = function (catId, selfId) {
    var self = selfId ? this.aircraftById(selfId) : null;
    var r = this.blastAt(catId, self ? self.typeId : 'fa08');
    if (!r) return null;
    for (var i = 0; i < this.aircraft.length; i++) {
      var ac = this.aircraft[i];
      if (ac.id === selfId) continue;
      if (ac.state === 'airborne' || ac.state === 'hangar') continue;
      var p = this.pos(ac);
      if (p.x >= r.x0 && p.x <= r.x1 && p.z >= r.z0 && p.z <= r.z1) return ac;
    }
    return null;
  };

  /* 某台弹射器按某个机型的尾流区是否已经空出来。
   * 波次关用它给「把 P5 移出尾流」这一步打钩，和 canLaunch 用的是同一套矩形。 */
  World.prototype.blastClearFor = function (catId, typeId) {
    var r = this.blastAt(catId, typeId);
    if (!r) return true;
    for (var i = 0; i < this.aircraft.length; i++) {
      var ac = this.aircraft[i];
      if (ac.state === 'airborne' || ac.state === 'hangar') continue;
      var p = this.pos(ac);
      if (p.x >= r.x0 && p.x <= r.x1 && p.z >= r.z0 && p.z <= r.z1) return false;
    }
    return true;
  };

  World.prototype.order = function (ac, destId) {
    if (!ac) return { ok: false, msg: '未选择飞机' };
    if (this.over) return { ok: false, msg: '任务已结束' };
    if (ac.state === 'hangar') return { ok: false, msg: '飞机还在机库，先叫升降机' };
    if (ac.state === 'elevating') return { ok: false, msg: '升降机运行中' };
    if (ac.state === 'launching' || ac.state === 'airborne') return { ok: false, msg: '飞机已升空' };
    if (ac.state === 'holding') return { ok: false, msg: '飞机在空中待机，先让它进场' };
    if (ac.state === 'approach') return { ok: false, msg: '飞机正在进近' };
    if (ac.state === 'rollout') return { ok: false, msg: '飞机正在拦阻滑跑' };
    if (ac.state === 'ditched') return { ok: false, msg: '飞机已迫降' };
    if (ac.state === 'taxi') return { ok: false, msg: '滑行中，到达后再下指令' };
    /* 正在服务（加油/挂弹/自检）时不能直接改令：人已经接上管线了，
     * 让它滑走等于服务白做，而且状态会悬在 arming 上永远做不完。 */
    if (ac.state === 'fueling' || ac.state === 'arming') {
      return { ok: false, msg: '正在整备，等这一项做完' };
    }

    var dest = this.byId[destId];
    if (!dest) return { ok: false, msg: '目标不存在' };
    /* 折叠翼机型滑行前必须先折起：伸着 24 m 翼展在甲板上走，
     * 会把停机位和弹射位一一刮过去。到了弹射位再展开。 */
    if (ac.spec.fold && !ac.folded) {
      return { ok: false, msg: ac.spec.short + ' 机翼还展着，先折起来再滑行' };
    }
    /* 机种只能上自己那几台弹射器：翼展决定偏流板间距够不够 */
    if (dest.kind === 'cat' && !this.isOffline(dest.id)) {
      var mine = this.catsFor(ac);
      var can = false;
      for (var mi = 0; mi < mine.length; mi++) if (mine[mi] === dest.id) can = true;
      if (!can) return { ok: false, msg: ac.spec.short + ' 只能上 ' + mineNames(this, ac) };
    }
    if (dest.id === ac.node) {
      if (dest.kind === 'cat') return { ok: false, msg: '已经在弹射器上' };
      return { ok: false, msg: '已经在这个站位' };
    }
    if (!this.nodeFree(destId, ac.id)) {
      /* 火点占住的位置要单独说清楚：说「被占用」会让人以为是另一架飞机停在那儿，
       * 于是去甲板上找一个不存在的飞机，而不是去派损管。 */
      if (dest.blocked) return { ok: false, msg: '目的地起火封住了 · 先派损管灭火' };
      return { ok: false, msg: '目标站位被占用' };
    }
    if (this.isOffline(destId)) {
      return { ok: false, msg: this.byId[destId].label + ' 正在检修，本关不可用' };
    }

    var path = pathFind(this, ac.node, destId, ac.id);
    if (!path) {
      /* 路线断了优先报火：这是本关唯一会让路线消失的原因。
       * 判「有没有封锁节点」而不是「有没有正在烧的火」——火灭掉之前
       * 封锁先解除，但路线是那一刻算的，报错要跟着封锁走。 */
      if (this.activeFires().length || this.countBlocked() > 0) {
        return { ok: false, msg: '通往那里的通道被火封住了' };
      }
      return { ok: false, msg: '没有可用滑行路线' };
    }

    /* 整条路线一次锁住（甲板调度：一次只放一条滑行路线）。
     * 只锁终点是不够的——两条车在同一条单向通道上对头，谁也过不去，
     * 又没有侧道可以退让。锁整条路线把这个问题从根上消掉。 */
    this.lockRoute(ac, path.nodes, destId);
    ac.route = path.nodes;
    ac.routeIdx = 0;
    ac.orderDest = destId;
    if (ac.state === 'landed') {
      this.stats.vacated = true;
      this.log('info', ac.callsign + ' 滑离着舰区');
    }
    if (this.inLandingArea(ac)) {
      this.stats.movedBlockers = true;
    }
    ac.state = 'taxi';
    ac.lane = null;
    ac.from = null;
    ac.to = null;
    ac.prog = 0;
    this.orderSeq++;
    return { ok: true, path: path.nodes, dist: path.dist };
  };

  /* 路线锁：order() 时把整条路线的中间节点一并预约，
   * 走完一个节点就释放一个。这样别的车不会走上同一条路反过来对头。 */
  World.prototype.lockRoute = function (ac, nodes, destId) {
    this.unlockRoute(ac);
    ac.locks = [];
    for (var i = 1; i < nodes.length; i++) {
      var n = this.byId[nodes[i]];
      if (!n) continue;
      if (n.occ && n.occ !== ac.id) continue;
      n.reserved = ac.id;
      ac.locks.push(n.id);
    }
    /* 终点即使被别人预约也要锁住——order 前面已经查过 nodeFree */
    var d = this.byId[destId];
    if (d && !d.occ) {
      d.reserved = ac.id;
      if (ac.locks.indexOf(d.id) < 0) ac.locks.push(d.id);
    }
  };

  World.prototype.unlockRoute = function (ac) {
    if (!ac || !ac.locks) return;
    for (var i = 0; i < ac.locks.length; i++) {
      var n = this.byId[ac.locks[i]];
      if (n && n.reserved === ac.id) n.reserved = null;
    }
    ac.locks = [];
  };

  /* 到达一个节点就放掉这一个的预约 */
  World.prototype.releaseLock = function (ac, id) {
    if (!ac || !ac.locks) return;
    var k = ac.locks.indexOf(id);
    if (k >= 0) ac.locks.splice(k, 1);
    var n = this.byId[id];
    if (n && n.reserved === ac.id) n.reserved = null;
  };

  World.prototype.beginLane = function (ac, nextId) {
    var lane = findLane({ adj: this.adj }, ac.node, nextId);
    if (!lane) return false;
    if (lane.occ && lane.occ !== ac.id) return false;
    var next = this.byId[nextId];
    if (!next) return false;
    if (next.occ && next.occ !== ac.id) return false;
    if (next.reserved && next.reserved !== ac.id) return false;

    var cur = this.byId[ac.node];
    if (cur) cur.occ = null;
    lane.occ = ac.id;
    ac.from = ac.node;
    ac.to = nextId;
    ac.node = null;
    ac.lane = lane;
    ac.prog = 0;
    next.reserved = ac.id;
    return true;
  };

  World.prototype.arriveAt = function (ac) {
    var n = this.byId[ac.route[ac.route.length - 1]];
    ac.lane = null;
    ac.node = n.id;
    this.releaseLock(ac, n.id);
    n.reserved = null;
    n.occ = ac.id;
    ac.route = [];
    ac.routeIdx = 0;
    ac.orderDest = null;

    if (n.kind === 'fuel') {
      ac.state = 'fueling';
      ac.timer = this.prepTime(ac, 'fuel');
      this.log('info', ac.callsign + ' 进入加油位');
    } else if (n.kind === 'arm') {
      ac.state = 'arming';
      ac.timer = this.prepTime(ac, 'arm');
      /* 同一块站位对不同机种意义不同：挂弹机在这里挂弹，
       * 电子战机在这里做雷达/电子战设备自检，所以提示语分开写。 */
      this.log('info', ac.callsign + (ac.spec && ac.spec.service
        ? ' 进入整备位（设备自检）' : ' 进入挂弹位'));
    } else if (n.kind === 'cat') {
      ac.state = 'atCat';
      ac.cat = n.cat;
      ac.catNode = n.id;
      this.log('info', ac.callsign + ' 就位弹射位 ' + n.cat);
    } else {
      ac.state = 'parked';
    }
  };

  World.prototype.stepTaxi = function (ac, dt) {
    if (ac.state !== 'taxi') return;
    if (!ac.route || ac.route.length === 0) return;

    if (!ac.lane) {
      var nextIdx = ac.routeIdx + 1;
      if (nextIdx >= ac.route.length) { this.arriveAt(ac); return; }
      if (!this.beginLane(ac, ac.route[nextIdx])) return;
    }

    /* 滑行速度按机种：重型预警机转弯半径大，开得比战斗机慢。
     * 关卡 rules 里显式给了 taxiSpeed 仍优先——前四关都写了，行为不变。 */
    var speed = (this.level.rules.taxiSpeed != null)
      ? this.level.rules.taxiSpeed
      : (ac.spec ? ac.spec.taxiSpeed : 7);
    ac.prog += speed * dt;
    if (ac.prog + EPS < ac.lane.len) return;

    var lane = ac.lane;
    lane.occ = null;
    ac.routeIdx++;
    ac.prog = 0;
    ac.lane = null;
    ac.node = ac.to;
    var n = this.byId[ac.node];
    if (n) {
      this.releaseLock(ac, ac.node);
      n.reserved = null;
      n.occ = ac.id;
    }
    if (ac.routeIdx >= ac.route.length - 1) this.arriveAt(ac);
  };

  World.prototype.stepService = function (ac, dt) {
    if (ac.state === 'fueling') {
      ac.timer -= dt;
      if (ac.timer <= 0) {
        ac.timer = 0;
        ac.fuel = 100;
        /* 加满就把告警档位归零：循环关里同一架会飞两趟，
         * 不归零的话第二趟再次落到 35% 以下就不会再报警了。 */
        ac.fuelWarn = 0;
        ac.state = 'ready';
        this.stats.fuelDone = true;
        /* 「火没灭时照样做整备」这个里程碑：加油/挂弹不依赖那条被烧断的通道，
         * 所以有火在烧的时候完成一次整备是正解节奏的一部分，不是失误。 */
        if (this.activeFires().length) this.stats.anyway = true;
        /* 给飞过一次的那架重新加满油 = 循环出动的第一半。
         * 光有油还不够，还得挂弹才算备好了（见下面 arming 分支）。 */
        if (ac.launchedOnce) this.stats.reprep = true;
        this.log('good', ac.callsign + ' 加油完成');
      }
    } else if (ac.state === 'arming') {
      ac.timer -= dt;
      if (ac.timer <= 0) {
        ac.timer = 0;
        if (ac.spec && ac.spec.service) {
          ac.serviced = true;
          ac.state = 'ready';
          this.stats.armDone = true;
          if (ac.launchedOnce) this.stats.reprep = true;
          this.log('good', ac.callsign + ' 电子设备自检完成');
        } else {
          /* 一次挂满：重锤 6 枚，游隼 2 枚。挂满要花的时间写在 spec.prep.arm，
           * 所以「打得多」和「补得慢」是同一笔交易的两面，不靠额外规则硬凑。 */
          ac.ord = (ac.spec && ac.spec.ordCount != null) ? ac.spec.ordCount : 2;
          ac.state = 'ready';
          this.stats.armDone = true;
          if (ac.launchedOnce) this.stats.reprep = true;
          this.log('good', ac.callsign + ' 挂弹完成');
        }
      }
    } else if (ac.state === 'elevating') {
      ac.timer -= dt;
      if (ac.timer <= 0) {
        ac.timer = 0;
        var e = this.byId.E;
        e.occ = ac.id;
        ac.node = 'E';
        ac.hangar = false;
        ac.state = 'parked';
        this.elevatorBusy = null;
        this.stats.elevatorDone = true;
        this.log('good', ac.callsign + ' 已从机库提升到甲板');
      }
    } else if (ac.state === 'approach') {
      ac.timer -= dt;
      if (ac.timer <= 0) {
        ac.timer = this.level.rules.rolloutTime;
        ac.state = 'rollout';
        this.log('good', ac.callsign + ' 接地，拦阻索挂上');
        this.stats.firstRecover = true;
      }
    } else if (ac.state === 'rollout') {
      ac.timer -= dt;
      if (ac.timer <= 0) {
        ac.timer = 0;
        /* 落点：有着舰区节点就落上去；没有（老数据）才退到滑行道。
         * 原先这里按 isRecoveryMission() 在 'LZ' 和 'TD' 之间选，
         * 而 'TD' 这个节点在整个项目里从来没被定义过——落在它上面的分支
         * 等于直接走 'B3' 兜底。现在返航是十一关通用的，落点只看节点在不在。 */
        var lzId = this.byId.LZ ? 'LZ' : 'B3';
        ac.node = lzId;
        if (this.byId[ac.node]) this.byId[ac.node].occ = ac.id;
        ac.state = 'landed';
        ac.landed = true;
        ac.recoveredOnce = true;
        this.recovered++;
        this.startWireTimer();
        this.log('good', ac.callsign + ' 拦阻成功 · 已回收 ' + this.recovered + ' 架，拦阻索重设中');
      }
    } else if (ac.state === 'launching') {
      ac.timer -= dt;
      if (ac.timer <= 0) {
        ac.timer = 0;
        var cn = this.byId[ac.catNode];
        if (cn) cn.occ = null;
        ac.state = 'airborne';
        this.launched++;
        if (!this.stats.firstLaunch) this.stats.firstLaunch = true;
        /* 只有空战关才把飞机摆进扇区；前七关 ac.sector 保持 undefined，
         * 雷达屏那侧据此判断「这架没有空域坐标」而不是画在 0 度 0 环上。 */
        if (this.air) this.enterAirspace(ac);
        /* 中继机单独记数：关卡要它够数才能判胜 */
        if (ac.spec && ac.spec.relay) {
          this.guardUp = (this.guardUp || 0) + 1;
          if (this.air && this.air.relay) {
            this.log('good', ac.callsign + ' 中继上线：全队转场缩短到 ' +
              this.transitTime().toFixed(0) + ' 秒');
          }
        }
        this.log('good', ac.callsign + ' 弹射升空 · 第 ' + this.launched + ' 架');
        /* 循环出动：给它一个归航计时器。前八关不设，飞机飞出去就一直在
         * 画面外（那些关本来也不需要它们回来）。 */
        if (this.cyclic) ac.airTimer = this.returnTime;
      }
    } else if (ac.state === 'airborne' && this.cyclic) {
      /* 循环出动的后半程：飞完这一段自己转回等待航线。
       * 落在 holding 而不是直接落地——回不回收、什么时候回收仍然是玩家的决定，
       * 教学要考的是「排得出循环」，不是「等它自己回来」。 */
      ac.airTimer = (ac.airTimer || 0) - dt;
      if (ac.airTimer <= 0) {
        ac.airTimer = 0;
        ac.state = 'holding';
        ac.holdSlot = this.holdSeq++;
        ac.alt = 1;
        ac.transit = 0;
        ac.sectorTo = null;
        this.log('info', ac.callsign + ' 本次出动结束，回到等待航线');
      }
    }
  };

  /* 分幕判胜的统一出口：这一幕的目标达成了。
   * 有下一幕 → 不结算整关，推进到下一幕（enterPhase 会推 phase 事件，
   * 界面弹过场弹窗暂停世界）；最后一幕 → 真正 over/won，走结算。
   * 返回 true 表示「整关完成」，调用方照旧走自己的收尾。 */
  World.prototype.completePhase = function () {
    var ph = this.phases[this.phaseIdx];
    this.log('good', '第 ' + (this.phaseIdx + 1) + ' 幕「' + ph.name + '」完成');
    if (this.phaseIdx + 1 < this.phases.length) {
      this.enterPhase(this.phaseIdx + 1);
      return false;
    }
    this.over = true;
    this.won = true;
    this.endTime = this.t;
    this.log('good', '毕业考全部五幕完成：放飞 ' + this.launched + ' 架次、回收 ' +
      this.recovered + ' 架次，用时 ' + Math.round(this.wallT) + ' 秒');
    return true;
  };

  World.prototype.step = function (dt) {
    if (this.over) return;
    if (!(dt > 0)) return;
    if (dt > 0.25) dt = 0.25;
    this.t += dt;
    this.wallT += dt;

    this.stepFaults();
    /* 损管：先烧起来（会让某些节点封住），再让队伍走一步。
     * 顺序不能反：这一帧刚烧起来的路，队伍这一帧就得看得见。 */
    this.stepFires(dt);
    this.stepTeams(dt);

    if (this.wireTimer > 0) {
      this.wireTimer = Math.max(0, this.wireTimer - dt);
      if (this.wireTimer === 0) {
        this.wireReady = true;
        this.log('info', '拦阻索重设完成');
      }
    }

    /* 做一次「这一帧开始时有没有飞机正在弹射行程上」的快照。
     * 放飞数是记在弹射开始那一刻的，但飞机真正离舰还要 4 s；
     * 如果等这一帧的 stepService 把 launching 推成 airborne 之后再判胜，
     * 画面就会在飞机刚滑到一半时结算。所以要在推进之前取样。 */
    var wasLaunching = false;
    for (var li = 0; li < this.aircraft.length; li++) {
      if (this.aircraft[li].state === 'launching') { wasLaunching = true; break; }
    }

    for (var i = 0; i < this.aircraft.length; i++) {
      var ac = this.aircraft[i];
      this.stepAir(ac, dt);
      this.stepService(ac, dt);
      this.stepTaxi(ac, dt);
    }

    /* 空域在甲板推进之后走：这一帧刚升空的飞机要能从下一帧开始接敌，
     * 但敌机内推不该抢在弹射之前——否则「差一秒拦住」的判定会随机偏向一边。 */
    this.stepAirspace(dt);

    if (this.level.mode === 'recover') {
      if (!this.over && this.airborneCount() === 0) {
        if (this.phases && this.recovered >= (this.level.recoverGoal || 4)) {
          this.completePhase();
          return;
        }
        this.over = true;
        this.won = this.recovered >= (this.level.recoverGoal || 4);
        this.endTime = this.t;
        this.log(this.won ? 'good' : 'alarm', this.won
          ? '任务完成：全部 ' + this.recovered + ' 架已回收'
          : '任务结束：只有 ' + this.recovered + ' 架成功回收');
      }
      if (!this.over && this.t >= this.level.timeLimit) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '任务超时：仍有飞机在空中');
      }
      return;
    }

    /* 空战关：既要放出护航机，也要把来袭的挡住。
     * 判据三条缺一不可：放飞数够、空情清空、突防没超标。
     * 只看「敌机清空」是不够的——玩家可以一架都不放，敌机全突防，
     * 那时候空情也是空的。 */
    if (this.level.mode === 'air') {
      var as = this.airStatus();
      var aGoal = this.level.launchGoal || this.total();
      /* 预警机目标（guardGoal）：只要求升空的架数还不够，
       * 中继机必须在天上——否则「放出 3 架」可以拿三架战斗机凑数，
       * 预警机就变成可选项，这一关设的权衡就没了。 */
      var gGoal = this.level.guardGoal || 0;
      var guardOk = !gGoal || this.guardUp >= gGoal;
      if (as && as.leakedOut) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '任务失败：突防 ' + as.leaked + ' 架，超过容许的 ' + as.maxLeak + ' 架');
        return;
      }
      if (this.over) return;
      if (this.launched >= aGoal && guardOk && as && as.cleared) {
        if (this.phases) { this.completePhase(); return; }
        this.over = true;
        this.won = true;
        this.endTime = this.t;
        this.log('good', '任务完成：放飞 ' + this.launched + ' 架，击落 ' +
          as.kills + ' 架，突防 ' + as.leaked + ' 架');
      } else if (this.t >= this.level.timeLimit) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '任务超时：放飞 ' + this.launched + '/' + aGoal +
          (gGoal ? '，预警机 ' + this.guardUp + '/' + gGoal : '') +
          '，空情' + (as && as.cleared ? '已清空' : '仍有 ' + (as ? as.live : 0) + ' 架在空'));
      }
      return;
    }

    /* 自由战役：没有「该放几架」这个目标，只有「撑住」。
     * 判据两条：突防到量就结束；12 波都清空才算赢。
     * 为什么胜利不能只看「波次号到 12」：那样玩家最后几波可以完全不拦，
     * 让敌机自己突防——只要没到上限就算赢，仗等于不打。
     * 所以最后一条必须是空情真的清空（as.cleared 里含「全部波次已出场且无人存活」）。 */
    if (this.level.mode === 'campaign' && this.camp) {
      var cas = this.airStatus();
      if (cas && cas.leakedOut) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '战役结束：累计突防 ' + cas.leaked + ' 架，超出容许的 ' +
          this.camp.maxLeak + ' 架 · 得分 ' + this.campaignScore());
        return;
      }
      if (this.over) return;
      if (this.camp.wave >= this.camp.wavesToWin && cas && cas.cleared) {
        this.over = true;
        this.won = true;
        this.endTime = this.t;
        this.log('good', '战役完成：' + this.camp.wavesToWin + ' 波全部挡住 · 击落 ' +
          cas.kills + ' 架、突防 ' + cas.leaked + ' 架 · 得分 ' + this.campaignScore());
      }
      return;
    }

    /* 波次关：每波一扇时间窗，窗口内放够数才算过。
     * 窗口一关还没放够就直接判负——不是超时，是「这一波错过了」，
     * 因为后面几波的机型和窗口都已经排好了，缺一波是补不回来的。
     *
     * 编成（needMap 多个机型）与依赖（wave.after）不改变这条规则，
     * 只是把「放够数」从「N 架」换成「每种机型各自够数」，
     * 并且前置波次没达标的波次根本不该开窗——它连失败都不算，
     * 是被前一波拖下去的（blocked），日志要说清是哪个拖的。 */
    if (this.level.mode === 'wave') {
      var wi, w, allDone = true;
      /* 最后一架还在弹射行程上时不算完（取样在推进之前，见上） */
      if (wasLaunching) allDone = false;
      /* 空中油耗：波次关一旦开了 fuelBurn，护航机待机久了会掉油。
       * 掉光就是迫降——那不是「晚了一点」，是任务包少了一架，直接判负。 */
      if (this.level.rules && this.level.rules.fuelBurn && this.ditched > 0 && !this.over) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '任务失败：有 ' + this.ditched + ' 架空中待机燃油耗尽迫降');
        return;
      }
      for (wi = 0; wi < this.waves.length; wi++) {
        w = this.waves[wi];
        if (waveDone(w)) continue;
        if (w.failed) continue;
        /* 前置波次已经失败：本波没必要再等，直接跟着判负 */
        if (w.after != null) {
          var dep = this.waves[w.after];
          if (dep && dep.failed) {
            w.failed = true;
            this.missed++;
            this.log('alarm', '第 ' + (wi + 1) + ' 波作废：前置的第 ' + (w.after + 1) + ' 波没达标');
            continue;
          }
        }
        if (this.t > w.to) {
          w.failed = true;
          this.missed++;
          var missNow = waveMissing(w);
          this.log('alarm', '第 ' + (wi + 1) + ' 波窗口关闭，只放出 ' + w.got + '/' + w.need +
            (missNow.length ? '（缺 ' + missNow.map(function (m) {
              return specOf(m.typeId).short + ' ×' + m.left;
            }).join('、') + '）' : ''));
          continue;
        }
        allDone = false;
      }
      /* 上面循环里的 continue 会把「刚判失败的这一波」跳过，
       * 于是 allDone 还停在上一次的值上——最后一波失败时它仍然是 true，
       * 下一行就会把判负走成判胜。所以这里按「每一波都真的够了」重算一次，
       * 不看循环过程，只看结果。 */
      if (this.waves.length) {
        allDone = this.waves.every(waveDone);
      }
      if (wasLaunching) allDone = false;
      if (allDone && this.missed === 0) {
        if (this.phases) { this.completePhase(); return; }
        this.over = true;
        this.won = true;
        this.endTime = this.t;
        this.log('good', '全部 ' + this.waves.length + ' 波已按时放飞' +
          (this.wasted ? '（白放 ' + this.wasted + ' 架）' : ''));
      } else if (this.missed > 0) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '任务失败：错过 ' + this.missed + ' 个波次窗口');
      } else if (this.t >= this.level.timeLimit) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '任务超时：仍有波次未完成');
      }
      return;
    }

    /* 混合关：既要放飞够数，也要回收够数。两者都满足才算完成。 */
    if (this.level.mode === 'mixed') {
      var lg = this.level.launchGoal || 0;
      var rg = this.level.recoverGoal || 0;
      if (this.launched >= lg && this.recovered >= rg) {
        this.over = true;
        this.won = true;
        this.endTime = this.t;
        this.log('good', '任务完成：放飞 ' + this.launched + ' 架、回收 ' + this.recovered + ' 架');
      } else if (this.t >= this.level.timeLimit) {
        this.over = true;
        this.won = false;
        this.endTime = this.t;
        this.log('alarm', '任务超时：放飞 ' + this.launched + '/' + lg +
          '，回收 ' + this.recovered + '/' + rg);
      } else {
        /* 空中剩下的加已回收的凑不够回收目标 → 这一局已经没救了，提前收摊。
         * 循环出动关例外：那里的 recovered 是「架次」不是「机数」，
         * 三架飞机收四架次是常态，回收数一时少于目标完全不代表没救，
         * 所以只认时限，不做这个提前判定。 */
        var alive = this.recovered;
        for (var k = 0; k < this.aircraft.length; k++) {
          var a2 = this.aircraft[k];
          if (a2.state === 'holding' || a2.state === 'approach' || a2.state === 'rollout') alive++;
        }
        if (!this.cyclic && alive < rg) {
          this.over = true;
          this.won = false;
          this.endTime = this.t;
          this.log('alarm', '任务失败：可回收的飞机只剩 ' + alive + ' 架，达不到 ' + rg + ' 架目标');
        }
      }
      return;
    }

    /* 纯出动关的分幕版：判胜看 launchGoal（累计值），不是 total()——
     * C10 第一幕「累计放飞 1 架」时甲板明明还有两架，按 total() 永远凑不满。
     * 幕里写了 launchGoal 就按它判；没写（前九关）沿用 total()。
     * 注意条件顺序：能判胜先判胜，超时才兜底——否则幕 1 刚过时限就误判负。 */
    var lg0 = this.phases ? (this.level.launchGoal || this.total()) : this.total();
    if (this.launched >= lg0) {
      if (this.phases) { this.completePhase(); return; }
      this.over = true;
      this.won = true;
      this.endTime = this.t;
      this.log('good', '任务完成：全部 ' + this.total() + ' 架已升空');
    } else if (this.t >= this.level.timeLimit) {
      this.over = true;
      this.won = false;
      this.endTime = this.t;
      this.log('alarm', '任务超时：仍有飞机未升空');
    }
  };

  /* 放飞需要多少油。
   *
   * 老规矩是「必须满油」。这对刚整备好的新机是对的（加油是第一课），
   * 但对一架飞到 70% 就回来了的飞机就是假约束：它明明还能飞一个架次，
   * 却必须去加油位站 8 秒，只是为了把 70 变成 100。
   * 现在按「飞过没有」分两档：没飞过的仍要满油，飞过的到 60% 就能再走。
   *
   * 判据用 launchedOnce 而不是 recoveredOnce，是因为「飞过」这件事
   * 从弹射那一刻起就成立了；落地只是它回到能再弹的位置。两者的差别
   * 只影响「刚弹射还没落地」这种不可能进 canLaunch 的状态，选哪个都对，
   * 但 launchedOnce 的语义更贴「这架已经烧过一箱油」。
   */
  World.prototype.launchFuel = function (ac) {
    var r = this.level.rules || {};
    if (ac && ac.launchedOnce) {
      return r.relaunchFuel == null ? 60 : r.relaunchFuel;
    }
    return r.launchFuel == null ? 100 : r.launchFuel;
  };

  World.prototype.fuelOk = function (ac) {
    if (!ac) return false;
    return ac.fuel >= this.launchFuel(ac);
  };

  World.prototype.canLaunch = function (ac) {
    if (!ac || ac.state !== 'atCat') return { ok: false, msg: '不在弹射器上' };
    /* 放飞过一次就不再记数：否则「接回来再弹一遍」可以刷满放飞目标，
     * 交替关的题眼就被绕过去了。
     * 循环出动关（rules.cyclic）是唯一的例外，而且要看清它为什么安全：
     * 那一关里放行这一条的同时，下面「油要满、弹要挂」两道闸一点都不松，
     * 而回收机落地时油是烧掉的、弹是打光的——所以想让同一架再飞一趟，
     * 必须真的走完拖离、加油、挂弹、重新滑到弹射位这一整圈。
     * 挡住刷分的是油弹重备，不是这面墙；两面墙一起立着反而谁也教不了。 */
    if (ac.launchedOnce && !this.cyclic) {
      return { ok: false, msg: '这架已经放飞过了，不能重复弹射' };
    }
    if (!this.fuelOk(ac)) {
      return {
        ok: false,
        msg: '燃油不足（返航机也需 ' + this.launchFuel(ac) + '% 以上），先加油'
      };
    }
    if (!this.isPrepped(ac)) {
      return {
        ok: false,
        msg: ac.spec && ac.spec.service ? '设备还没自检，先去整备位' : '未挂弹，先挂弹'
      };
    }
    /* 折叠翼机型：折着翼弹射会把机翼撕掉，必须先展开。
     * 在弹射位上展开是合法解法——重型机只有 1 号位能上，就地展开最省时间。 */
    if (ac.folded) return { ok: false, msg: ac.spec.short + ' 机翼还折着，先展开再弹射' };
    /* 混合关：蒸汽弹射器要蓄压，一次只能弹一架。
     * 纯出动关不开这个限制——那一关的节奏是「连着放」。 */
    if (this.level.rules.singleLaunch) {
      for (var i = 0; i < this.aircraft.length; i++) {
        var o = this.aircraft[i];
        if (o.id !== ac.id && o.state === 'launching') {
          return { ok: false, msg: o.callsign + ' 正在弹射，蓄压中', busy: o };
        }
      }
    }
    var b = this.blastBlockedBy(ac.catNode, ac.id);
    if (b) return { ok: false, msg: '喷流危险区有 ' + b.callsign, blocker: b };
    return { ok: true };
  };

  World.prototype.launch = function (ac) {
    var chk = this.canLaunch(ac);
    if (!chk.ok) {
      if (chk.blocker) {
        this.incidents++;
        this.log('alarm', '弹射中止：' + chk.msg + '，先清空尾流区');
      } else {
        this.log('warn', '弹射中止：' + chk.msg);
      }
      return chk;
    }
    ac.state = 'launching';
    ac.timer = this.level.rules.launchTime;
    ac.catZ = this.byId[ac.catNode].z;
    ac.launchedOnce = true;
    ac.launchedAt = this.t;
    /* 出动架次：这一架是第几次被弹出去。
     * 循环出动关里同一架会到 2、3 次；八关里它恒为 1，
     * 所以判「放够几架」的地方仍然读 this.launched（架次）即可，语义不变。 */
    ac.sorties = (ac.sorties || 0) + 1;
    /* 飞过一次又回来的那架，第二次弹射就是这一关要教的那一下。 */
    if (ac.sorties > 1) {
      this.stats.recycle = true;
      this.log('good', ac.callsign + ' 再次升空 · 第 ' + ac.sorties + ' 次出动');
    }
    this.noteWaveLaunch(ac);
    this.log('info', ac.callsign + ' 弹射起飞');
    return { ok: true };
  };

  /* 波次记账：窗口内且机型对得上才算数，窗口外照样能弹但白放。
   * 这里不拦——「白放」本身就是这一关要教的东西：放得出去不等于放得对。
   *
   * 编成波次（needMap 有多个机型）里，「对得上」还要多一条：
   * 该机型这一波已经够了，再放也是白放——任务包不缺这一架。 */
  World.prototype.noteWaveLaunch = function (ac) {
    if (!this.waves.length) return;
    var idx = this.activeWave();
    if (idx < 0) {
      /* 区分两种「没窗口」：全部放完了，还是卡在前置波次上。
       * 后者要告诉玩家等哪一波，否则他会以为是自己的操作错了。 */
      var blockedAt = -1, bi;
      for (bi = 0; bi < this.waves.length; bi++) {
        var bw = this.waves[bi];
        if (waveDone(bw) || bw.failed) continue;
        blockedAt = bi;
        break;
      }
      this.wasted++;
      if (blockedAt >= 0 && this.waves[blockedAt].after != null) {
        this.log('warn', ac.callsign + ' 白放：第 ' + (blockedAt + 1) +
          ' 波还卡在等第 ' + (this.waves[blockedAt].after + 1) + ' 波达标');
      } else {
        this.log('warn', ac.callsign + ' 弹射时全部波次窗口都已关闭，这一次白放');
      }
      return;
    }
    var w = this.waves[idx];
    /* 循环出动关：同一架飞机可以被弹两次，但一波的编成不能靠它刷满。
     * 一架飞机在第 N 波只记一次账，第二次出动的记为白放——
     * 这是「循环出动」和「波次编成」同时打开时唯一说得通的算法。 */
    if (this.cyclic) {
      ac.waveMark = ac.waveMark || {};
      if (ac.waveMark[idx]) {
        this.wasted++;
        this.log('warn', ac.callsign + ' 已经算进第 ' + (idx + 1) +
          ' 波了，这一次出动不计入编成');
        return;
      }
    }
    if (!Object.prototype.hasOwnProperty.call(w.needMap, ac.typeId)) {
      this.wasted++;
      this.log('warn', ac.callsign + ' 不属于第 ' + (idx + 1) + ' 波机型，这一次白放');
      return;
    }
    if ((w.gotMap[ac.typeId] | 0) >= w.needMap[ac.typeId]) {
      this.wasted++;
      this.log('warn', ac.callsign + ' 第 ' + (idx + 1) + ' 波已经够 ' +
        specOf(ac.typeId).short + ' 了，这一架白放');
      return;
    }
    if (this.t < w.from) {
      this.wasted++;
      this.log('warn', ac.callsign + ' 在第 ' + (idx + 1) + ' 波窗口打开前弹射，白放');
      ac.waveIdx = idx;
      return;
    }
    if (this.t > w.to) {
      this.wasted++;
      this.log('warn', ac.callsign + ' 晚于第 ' + (idx + 1) + ' 波窗口关闭，白放');
      ac.waveIdx = idx;
      return;
    }
    w.gotMap[ac.typeId] = (w.gotMap[ac.typeId] | 0) + 1;
    w.got++;
    ac.waveIdx = idx;
    if (this.cyclic) {
      ac.waveMark = ac.waveMark || {};
      ac.waveMark[idx] = true;
    }
    var miss = waveMissing(w);
    this.log('good', ac.callsign + ' 第 ' + (idx + 1) + ' 波 ' + w.got + '/' + w.need +
      (miss.length ? '（还差 ' + miss.map(function (m) {
        return specOf(m.typeId).short + ' ×' + m.left;
      }).join('、') + '）' : '（编成齐了）'));
  };

  World.prototype.callElevator = function (ac) {
    if (this.over) return { ok: false, msg: '任务已结束' };
    if (!ac || ac.state !== 'hangar') return { ok: false, msg: '飞机不在机库' };
    if (this.elevatorBusy) return { ok: false, msg: '升降机占用中' };
    var e = this.byId.E;
    if (e.occ) return { ok: false, msg: '升降机平台被占用' };
    this.elevatorBusy = ac.id;
    ac.state = 'elevating';
    ac.timer = this.level.rules.elevatorTime;
    this.log('info', '升降机开始提升 ' + ac.callsign);
    return { ok: true };
  };

  /* 循环出动：这一局一共有几架次是「回头路」——同一架的第二次、第三次升空。
   * 判据与遥测都用它，而不是去数 launched - total()（那样在有飞机没飞时会对不上）。 */
  World.prototype.recycleCount = function () {
    var n = 0;
    for (var i = 0; i < this.aircraft.length; i++) {
      n += Math.max(0, (this.aircraft[i].sorties | 0) - 1);
    }
    return n;
  };

  World.prototype.snapshot = function () {
    var ready = 0, hangar = 0, servicing = 0, deck = 0, airborne = 0, air = 0;
    for (var i = 0; i < this.aircraft.length; i++) {
      var ac = this.aircraft[i];
      if (ac.state === 'hangar' || ac.state === 'elevating') hangar++;
      else if (ac.state === 'airborne') airborne++;
      else deck++;
      if (ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout') air++;
      if (ac.state !== 'airborne' && ac.state !== 'hangar' &&
          ac.state !== 'elevating' && ac.state !== 'launching' &&
          ac.state !== 'holding' && ac.state !== 'approach' &&
          ac.state !== 'rollout' && ac.state !== 'ditched' &&
          this.fuelOk(ac) && this.isPrepped(ac)) ready++;
      if (ac.state === 'fueling' || ac.state === 'arming') servicing++;
    }
    /* 混合关：着舰带上的那台弹射器一旦有人就位/弹射，着舰带就废了。
     * 这个字段只做遥测提示，真正的拦截在 landingBlockedBy 里。 */
    var catOnDeck = null, lc = this.level.rules && this.level.rules.landingCat;
    if (lc && this.byId[lc] && this.byId[lc].occ) {
      catOnDeck = this.aircraftById(this.byId[lc].occ);
    }
    /* 波次遥测：把当前该盯的那一波摊平，界面不用自己去翻数组。
     * 编成关（多个机型凑一个任务包）还要带上 needMap 与 missing——
     * 只报「1 / 3」说不清缺的是哪一种，玩家会去放错机型。 */
    var aw = this.activeWave();
    var wave = null;
    if (aw >= 0) {
      var ws = this.waveStatus(aw);
      wave = {
        idx: aw + 1,
        state: ws.state,
        got: ws.got,
        need: ws.need,
        left: ws.left,
        until: ws.until,
        typeId: ws.typeId,
        needMap: ws.needMap,
        gotMap: ws.gotMap,
        missing: ws.missing,
        after: ws.after,
        label: this.waveLabel ? this.waveLabel(aw) : '',
        count: this.waves.length
      };
    }
    /* 损管遥测：火点、队伍、被封通道、还能用哪几台弹射器。
     * reachable 每次快照都重算（节点不到 30 个，跑一次 Dijkstra 很便宜），
     * 比在界面里各自拼一套判断可靠。 */
    var firesLive = this.activeFires();
    var teamsBusy = this.busyTeams;
    var blockedNodes = [];
    for (var bi = 0; bi < this.nodes.length; bi++) if (this.nodes[bi].blocked) blockedNodes.push(this.nodes[bi].id);
    var reach = this.dc ? this.catsReachable() : this.catsOnline();

    return {
      t: this.t,
      limit: this.level.timeLimit,
      mode: this.level.mode || 'launch',
      /* 分幕剧本（C10）：当前第几幕、幕名、共几幕。
       * 前九关 phases 为空，这三个字段恒为 0/'',0——界面照旧不显示。 */
      phaseIdx: this.phases ? this.phaseIdx : 0,
      phaseName: this.phases && this.ph ? this.ph.name : '',
      phaseCount: this.phases ? this.phases.length : 0,
      wallT: this.wallT || 0,
      launched: this.launched,
      recovered: this.recovered,
      ditched: this.ditched,
      goal: this.level.recoverGoal || this.total(),
      launchGoal: this.level.launchGoal || this.total(),
      recoverGoal: this.level.recoverGoal || 4,
      total: this.total(),
      /* 循环出动：cyclic 是本关能不能让同一架再飞一趟，
       * recycles 是这一局真的飞了几趟回头路，recycle/reprep 是两步打钩。
       * 八关里 recycles 恒为 0，界面照旧不显示。 */
      cyclic: this.cyclic,
      recycles: this.recycleCount(),
      recycle: !!this.stats.recycle,
      reprep: !!this.stats.reprep,
      ready: ready,
      hangar: hangar,
      servicing: servicing,
      deck: deck,
      airborne: airborne,
      air: air,
      wireTimer: this.wireTimer,
      wireReady: this.wireReady,
      night: this.isNight(),
      optics: this.lights.optics,
      deckLight: this.lights.deck,
      lightOk: this.lightCheck().ok,
      lightMsg: this.lightCheck().msg,
      lightCode: this.lightCheck().code,
      faultCount: this.faultCount,
      faultsPending: this.faults.length - this.faultCount,
      landingCat: lc || null,
      catOnDeck: catOnDeck,
      wave: wave,
      waves: this.waves.length,
      wasted: this.wasted,
      missed: this.missed,
      fires: firesLive.length,
      firesTotal: this.fires.length,
      firesOut: this.firesOut,
      fireList: firesLive,
      teams: this.teams.length,
      teamsBusy: teamsBusy,
      teamsIdle: this.teams.length - teamsBusy,
      blockedNodes: blockedNodes,
      reachableCats: reach,
      airStatus: this.airStatus(),
      /* 自由战役遥测：波次进度与下一波的时间点。
       * 界面拿它算倒计时，而不是自己数秒——两处各数一份，迟早差一拍。
       * 前九关 camp 为 null，这一格恒为空对象，界面按 mode 判。 */
      campaign: this.camp ? {
        wave: this.camp.wave,
        wavesToWin: this.camp.wavesToWin,
        nextAt: this.camp.nextAt,
        gap: this.camp.waveGap,
        maxLeak: this.camp.maxLeak,
        score: this.campaignScore()
      } : null,
      incidents: this.incidents,
      over: this.over,
      won: this.won,
      endTime: this.endTime
    };
  };

  World.prototype.stateText = function (ac) {
    if (!ac) return '';
    switch (ac.state) {
      case 'hangar': return '机库待提';
      case 'elevating': return '升降机上升中';
      case 'taxi': return '滑行中';
      case 'fueling': return '加油中';
      case 'arming': return ac.spec && ac.spec.service ? '设备自检中' : '挂弹中';
      case 'ready': return ac.folded ? '整备完成 · 机翼待折'
        : (this.cyclic && ac.launchedOnce ? '整备完成 · 可再次出动' : '整备完成');
      case 'atCat': return '已就位 · 弹射位 ' + ac.cat + (ac.folded ? ' · 待展翼' : '');
      case 'launching': return '弹射中';
      case 'airborne': return ac.sorties > 1 ? '已升空 · 第 ' + ac.sorties + ' 次出动' : '已升空';
      case 'holding': return '空中待机 · 油 ' + Math.round(ac.fuel) + '%';
      case 'approach': return '进近中 · 即将接地';
      case 'rollout': return '已接地 · 拦阻滑跑';
      case 'landed': return this.cyclic ? '已回收 · 待拖离整备' : '已回收 · 停在着舰区';
      case 'ditched': return '燃油耗尽 · 迫降';
      default:
        if (ac.spec && ac.spec.fold && ac.folded) {
          if (this.fuelOk(ac) && this.isPrepped(ac)) return '已整备 · 机翼已折，可滑行';
          return '停放 · 机翼已折';
        }
        if (this.fuelOk(ac) && this.isPrepped(ac)) {
          /* 文案分两种：满油的是「满油满弹」，靠 60% 那道线走的就别这么说——
           * 否则学生以为自己挂满了油，下一趟飞回来才发现油不够。 */
          if (ac.fuel >= 100) {
            return ac.spec && ac.spec.service
              ? '满油已整备 · 可滑行至弹射器' : '满油满弹 · 可滑行至弹射器';
          }
          return '油 ' + Math.round(ac.fuel) + '% 已够再飞 · 可滑行至弹射器';
        }
        return '停放';
    }
  };

  root.CARRIER = {
    World: World,
    buildGraph: buildGraph,
    pathFind: pathFind,
    dist: dist,
    /* 油耗系数往外露一份：界面要画返航油量刻度、要算「还能撑几秒」，
     * 那些数字必须和内核同一个来源，不能在 app.js 里再抄一遍。
     * 抄一遍的后果是调内核曲线时界面读数不跟着动，而且没人会发现。 */
    FUEL: {
      PHASE: FUEL_PHASE,
      CLIMB: FUEL_CLIMB,
      CLIMB_TIME: FUEL_CLIMB_TIME,
      TRANSIT: FUEL_TRANSIT,
      LOW: FUEL_LOW,
      LOW_GAIN: FUEL_LOW_GAIN,
      BINGO: FUEL_BINGO
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.CARRIER;
  }
})(typeof window !== 'undefined' ? window : globalThis);
