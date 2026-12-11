/* ============================================================================
 * 无人机蜂群 2D · 配套课件 —— 精简蜂群内核
 * SWARM-01 COURSE DECK · sim.js
 *
 * 这不是实验室的复制品，而是把 app/js/swarm.js 与 app/data/world.js 里
 * 真正决定行为的几段公式抽出来，做成课件里能实时跑的小内核：
 *   · formSlots()      —— 逐字移植 world.js:45-114 的六种队形槽位
 *   · boids 四力        —— 逐字移植 swarm.js _vDes() 的合成顺序与系数
 *   · linkComponents() —— 逐字移植 _updateLinks() 的连通分量判据
 *   · 其余（干扰/防空/配弹/蒙特卡洛）是同一套数字的算术推演
 *
 * 所有常量都从 SWD.CONFIG 取，不在这里写死第二份。
 * ========================================================================== */
(function (root) {
  'use strict';

  var SWD = root.SWD || {};
  var C = SWD.CONFIG || {};

  /* ------------------------------------------------------------------ 数学 */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function clamp01(v) { return clamp(v, 0, 1); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function dist(ax, az, bx, bz) { var dx = bx - ax, dz = bz - az; return Math.sqrt(dx * dx + dz * dz); }
  function len(x, z) { return Math.sqrt(x * x + z * z); }
  function norm(x, z) { var l = len(x, z); return l > 1e-9 ? { x: x / l, z: z / l } : { x: 0, z: 0 }; }

  /* mulberry32 —— 与 core.js SW.Rng 同款，保证课件里的"掷骰子"可复现 */
  function Rng(seed) {
    var a = (seed >>> 0) || 1;
    return {
      next: function () {
        a = (a + 0x6D2B79F5) >>> 0;
        var t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      },
      range: function (lo, hi) { return lo + (hi - lo) * this.next(); },
      int: function (lo, hi) { return Math.floor(this.range(lo, hi + 1)); },
      chance: function (p) { return this.next() < p; },
      gauss: function () {
        var u = 1 - this.next(), v = this.next();
        return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
      },
      pick: function (arr) { return arr[Math.floor(this.next() * arr.length)]; }
    };
  }

  /* ------------------------------------------------- 队形槽位（world.js 移植） */
  /* 沿菱形四角 (r,0)(0,r)(-r,0)(0,-r) 的周长插值，t∈[0,1) */
  function rhombus(t, r) {
    t = ((t % 1) + 1) % 1;
    var seg = Math.floor(t * 4);
    var f = t * 4 - seg;
    var pts = [[r, 0], [0, r], [-r, 0], [0, -r]];
    var a = pts[seg], b = pts[(seg + 1) % 4];
    return { x: lerp(a[0], b[0], f), z: lerp(a[1], b[1], f) };
  }

  /**
   * 六种队形的槽位。返回 [{x,z}]，形心已归零（锚点 = 队形中心）。
   * @param {string} shape line|column|wedge|diamond|ring|wall
   * @param {number} n 机数
   * @param {number} s 间距 m
   * @param {number} heading 行进方向（弧度，0 = +x）
   */
  function formSlots(shape, n, s, heading) {
    n = Math.max(1, n | 0);
    s = s || 12;
    heading = heading || 0;

    var ux = Math.cos(heading), uz = Math.sin(heading);
    var lx = -uz, lz = ux;              // 左侧方向
    var out = [];
    var i, d, side, t, p;

    for (i = 0; i < n; i++) {
      var dx = 0, dz = 0;

      if (shape === 'line') {
        d = i - (n - 1) / 2;
        dx = lx * d * s; dz = lz * d * s;
      } else if (shape === 'column') {
        d = i - (n - 1) / 2;
        dx = -ux * d * s; dz = -uz * d * s;
      } else if (shape === 'wedge') {
        d = Math.ceil(i / 2);
        side = (i % 2 === 0) ? -1 : 1;
        dx = -ux * d * s * 0.8 + lx * side * d * s * 0.7;
        dz = -uz * d * s * 0.8 + lz * side * d * s * 0.7;
      } else if (shape === 'diamond') {
        t = (i + 0.5) / n;
        p = rhombus(t, s * 1.4);
        dx = p.x; dz = p.z;
      } else if (shape === 'ring') {
        t = (i / n) * Math.PI * 2 - Math.PI / 2;
        d = Math.max(s, s * n / (2 * Math.PI));
        dx = Math.cos(t) * d; dz = Math.sin(t) * d;
      } else if (shape === 'wall') {
        d = Math.floor(i / 2) - (Math.ceil(n / 2) - 1) / 2;
        side = (i % 2 === 0) ? 0 : 1;
        dx = lx * d * s * 1.2 - ux * side * s * 0.8;
        dz = lz * d * s * 1.2 - uz * side * s * 0.8;
      }

      out.push({ x: dx, z: dz });
    }

    // 形心归零：锚点 = 队形中心（楔形/墙原本整体偏后）
    var mx = 0, mz = 0;
    for (i = 0; i < out.length; i++) { mx += out[i].x; mz += out[i].z; }
    mx /= out.length; mz /= out.length;
    for (i = 0; i < out.length; i++) { out[i].x -= mx; out[i].z -= mz; }

    return out;
  }

  /* 到点减速：dist<3 归零，速度 = vMax*clamp01(dist/arriveR) */
  function seekVel(x, z, gx, gz, vMax, arriveR) {
    var dx = gx - x, dz = gz - z;
    var dd = len(dx, dz);
    if (dd < 3) return { x: 0, z: 0 };
    var sp = vMax * clamp01(dd / (arriveR || 15));
    return { x: dx / dd * sp, z: dz / dd * sp };
  }

  /* --------------------------------------------- 网状链路：连通分量（swarm.js 移植） */
  /**
   * 按连通分量判定谁在网：最大分量（≥2 机）为蜂群本体，其余视为失联。
   * 干扰中的机不入网。
   * opts.radii：每架机自己的转发半径。中继机比普通机远得多，一条链路只要
   *   有一头是中继机，就按两头里更大的那个半径算 —— 这就是「接力」。
   *   不传就是所有机都用 linkR（老行为，实验室本体的语义）。
   * @returns {{comp:number[], comps:number[][], linkPct:number, lost:number[]}}
   */
  function linkComponents(pts, linkR, jammed, opts) {
    var n = pts.length;
    var radii = (opts && opts.radii) || null;
    var seen = new Array(n);
    var comps = [];
    var i, j;

    function reach(a, b) {
      var ra = radii ? Math.max(linkR, radii[a] || 0) : linkR;
      var rb = radii ? Math.max(linkR, radii[b] || 0) : linkR;
      return dist(pts[a].x, pts[a].z, pts[b].x, pts[b].z) <= Math.max(ra, rb);
    }

    for (i = 0; i < n; i++) {
      if (seen[i]) continue;
      if (jammed && jammed[i]) { seen[i] = 1; continue; }
      var stack = [i], comp = [];
      seen[i] = 1;
      while (stack.length) {
        var a = stack.pop();
        comp.push(a);
        for (j = 0; j < n; j++) {
          if (seen[j]) continue;
          if (jammed && jammed[j]) continue;
          if (reach(a, j)) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
      comps.push(comp);
    }

    var best = [];
    for (i = 0; i < comps.length; i++) if (comps[i].length > best.length) best = comps[i];

    var inNet = new Array(n);
    for (i = 0; i < n; i++) inNet[i] = false;
    if (best.length >= 2) for (i = 0; i < best.length; i++) inNet[best[i]] = true;

    var lost = [];
    for (i = 0; i < n; i++) if (!inNet[i]) lost.push(i);

    return {
      comp: best,
      comps: comps,
      inNet: inNet,
      lost: lost,
      linkPct: n ? best.length / n : 0
    };
  }

  /* ------------------------------------------------------------ 干扰与防空 */
  /** 点是否落在任一干扰圈内 */
  function jamAt(x, z, jams) {
    for (var i = 0; i < (jams || []).length; i++) {
      if (dist(x, z, jams[i].x, jams[i].z) <= (jams[i].r || C.jam.r)) return jams[i];
    }
    return null;
  }

  /**
   * 单发导弹的命中结算：按 1.5 s 飞行时间结算一次 Pk。
   * 返回 {hit, pk, flight}
   */
  function resolveMissile(rng, pk, flight) {
    var p = pk == null ? C.sam.pk : pk;
    return { hit: rng.chance(p), pk: p, flight: flight == null ? C.sam.flight : flight };
  }

  /**
   * 饱和攻击的算术推演：一个 SAM 单元在 T 秒内能打出多少发。
   * 装填 6 s、同时 2 目标、备弹 12 发 → 每 6 s 一波 2 发。
   */
  function samCapacity(seconds, sam) {
    sam = sam || C.sam;
    var waves = Math.floor(seconds / sam.reload) + 1;
    var shots = Math.min(sam.ammo, waves * sam.tracks);
    return { waves: waves, shots: shots, ammo: sam.ammo };
  }

  /**
   * 自动配弹：hp + 1 架（+1 防 8% 哑弹）。
   * 逐字对应 mission.js 的 `Math.min(this.target.hp + 1, aDrones.length)`。
   */
  function allocAttack(hp, available) {
    var need = Math.min(hp + 1, available);
    return { need: need, spare: need - hp, enough: need >= hp + 1 };
  }

  /**
   * 摧毁一个目标需要几架：每架 1 点伤害，哑弹率 dud 时按期望补足。
   * 返回 {need, expected, pAllDud}
   */
  function expectedWarheads(hp, dud) {
    dud = dud == null ? C.attack.dud : dud;
    var need = hp + 1;
    var pAllDud = Math.pow(dud, need);
    return { need: need, expected: need * (1 - dud), pAllDud: pAllDud };
  }

  /* ------------------------------------------------------- 精简蜂群（boids 内核） */
  /**
   * 只保留决定"群体行为"的那几层，顺序与 swarm.js _vDes() 一致：
   *   指令层 → 停泊保持 → boids（分离/对齐/聚合）→ 编队槽位 → 限幅
   */
  function Swarm(opts) {
    opts = opts || {};
    var self = this;

    this.n = opts.n || 8;
    this.shape = opts.shape || 'wedge';
    this.spacing = opts.spacing || C.form.spacing;
    this.weights = {
      wSep: opts.wSep == null ? C.boids.wSep : opts.wSep,
      wAli: opts.wAli == null ? C.boids.wAli : opts.wAli,
      wCoh: opts.wCoh == null ? C.boids.wCoh : opts.wCoh,
      wForm: opts.wForm == null ? C.boids.wForm : opts.wForm
    };
    this.vMax = opts.vMax || C.drone.R.vMax;
    this.aMax = opts.aMax || C.drone.R.aMax;
    this.goal = { x: opts.gx || 0, z: opts.gz || 0 };
    this.heading = 0;
    this.frozen = false;
    this.t = 0;
    this.formErr = 0;
    this.collisions = 0;
    this.arrived = false;

    this.drones = [];
    for (var i = 0; i < this.n; i++) {
      var a = (i / this.n) * Math.PI * 2;
      this.drones.push({
        x: Math.cos(a) * 26 - 60,
        z: Math.sin(a) * 26,
        vx: 0, vz: 0,
        slot: { x: 0, z: 0 }
      });
    }
    this._slots();
  }

  Swarm.prototype._slots = function () {
    var anchor = this._anchor();
    var slots = formSlots(this.shape, this.n, this.spacing, this.heading);
    for (var i = 0; i < this.n; i++) {
      this.drones[i].slot.x = anchor.x + slots[i].x;
      this.drones[i].slot.z = anchor.z + slots[i].z;
    }
  };

  Swarm.prototype._anchor = function () {
    var mx = 0, mz = 0;
    for (var i = 0; i < this.drones.length; i++) { mx += this.drones[i].x; mz += this.drones[i].z; }
    return { x: mx / this.drones.length, z: mz / this.drones.length };
  };

  Swarm.prototype.setForm = function (shape) { this.shape = shape; this._slots(); };
  Swarm.prototype.setSpacing = function (s) { this.spacing = clamp(s, C.form.spacingMin, C.form.spacingMax); this._slots(); };
  Swarm.prototype.setGoal = function (x, z) { this.goal.x = x; this.goal.z = z; this.frozen = false; };
  Swarm.prototype.setWeight = function (k, v) { this.weights[k] = v; };

  Swarm.prototype.reset = function () {
    this.t = 0; this.formErr = 0; this.collisions = 0; this.arrived = false; this.frozen = false;
    for (var i = 0; i < this.n; i++) {
      var a = (i / this.n) * Math.PI * 2;
      var d = this.drones[i];
      d.x = Math.cos(a) * 26 - 60; d.z = Math.sin(a) * 26;
      d.vx = 0; d.vz = 0;
    }
    this._slots();
  };

  Swarm.prototype.step = function (dt) {
    var B = C.boids, F = C.form;
    var W = this.weights;
    var n = this.n;
    var i, j;

    this.t += dt;

    // 锚点与航向：进入 20 m 减速区后冻结航向（否则框架会被甩成镜像）
    var anchor = this._anchor();
    var toGoal = dist(anchor.x, anchor.z, this.goal.x, this.goal.z);
    if (toGoal < 20) this.frozen = true;
    if (!this.frozen) {
      var dir = norm(this.goal.x - anchor.x, this.goal.z - anchor.z);
      if (dir.x || dir.z) this.heading = Math.atan2(dir.z, dir.x);
    }
    this._slots();

    var formErrSum = 0;

    for (i = 0; i < n; i++) {
      var d = this.drones[i];
      var vx = 0, vz = 0;

      // 1) 指令层：飞向目标（途中叠加槽位偏移 → 保持队形）
      var cmd = seekVel(d.x, d.z, this.goal.x, this.goal.z, this.vMax, 15);
      vx += cmd.x; vz += cmd.z;
      if (W.wForm > 0) {
        var off = norm(d.slot.x - anchor.x, d.slot.z - anchor.z);
        var od = dist(anchor.x, anchor.z, d.slot.x, d.slot.z);
        vx += off.x * od * 0.12; vz += off.z * od * 0.12;
      }

      // 2) boids 三力
      var sepX = 0, sepZ = 0, aliX = 0, aliZ = 0, cohX = 0, cohZ = 0;
      var sepN = 0, aliN = 0, cohN = 0;

      for (j = 0; j < n; j++) {
        if (j === i) continue;
        var o = this.drones[j];
        var dd = dist(d.x, d.z, o.x, o.z);
        if (dd > B.neighborR) continue;

        cohX += o.x; cohZ += o.z; cohN++;

        if (dd < B.sepR && dd > 1e-6) {
          sepX += (d.x - o.x) / dd; sepZ += (d.z - o.z) / dd; sepN++;
        }
        if (dd > 1e-6) {
          aliX += o.vx; aliZ += o.vz; aliN++;
        }
      }

      if (sepN) { vx += sepX / sepN * this.vMax * W.wSep * 0.9; vz += sepZ / sepN * this.vMax * W.wSep * 0.9; }
      if (aliN) { vx += aliX / aliN * W.wAli * 0.5; vz += aliZ / aliN * W.wAli * 0.5; }
      if (cohN) {
        var ck = clamp01(dist(d.x, d.z, cohX / cohN, cohZ / cohN) / B.neighborR) * W.wCoh * 0.5;
        var cd = norm(cohX / cohN - d.x, cohZ / cohN - d.z);
        vx += cd.x * this.vMax * ck; vz += cd.z * this.vMax * ck;
      }

      // 3) 编队槽位
      var fs = seekVel(d.x, d.z, d.slot.x, d.slot.z, this.vMax * W.wForm * 0.55, 8);
      vx += fs.x; vz += fs.z;

      // 4) 限幅
      var sp = len(vx, vz);
      if (sp > this.vMax) { vx = vx / sp * this.vMax; vz = vz / sp * this.vMax; }

      // 一阶惯性：加速度受限
      var ax = vx - d.vx, az = vz - d.vz;
      var al = len(ax, az), aMax = this.aMax * dt;
      if (al > aMax) { ax = ax / al * aMax; az = az / al * aMax; }
      d.vx += ax; d.vz += az;

      d.x += d.vx * dt;
      d.z += d.vz * dt;

      formErrSum += dist(d.x, d.z, d.slot.x, d.slot.z);
    }

    this.formErr = formErrSum / n;

    // 相撞：机间距离 < 2×机身半径
    var rr = 2 * (C.drone.R.r || 0.6);
    for (i = 0; i < n; i++) {
      for (j = i + 1; j < n; j++) {
        if (dist(this.drones[i].x, this.drones[i].z, this.drones[j].x, this.drones[j].z) < rr) this.collisions++;
      }
    }

    this.arrived = dist(anchor.x, anchor.z, this.goal.x, this.goal.z) < 6;
  };

  /* ------------------------------------------------- 单力扫描：只留一个力 */
  /**
   * 把三个权重按比例缩放到总和为 1，用于"只改一个量"的消融实验。
   */
  function normalizeWeights(w) {
    var sum = (w.wSep || 0) + (w.wAli || 0) + (w.wCoh || 0) + (w.wForm || 0);
    if (sum <= 0) return { wSep: 0, wAli: 0, wCoh: 0, wForm: 0 };
    return {
      wSep: w.wSep / sum, wAli: w.wAli / sum, wCoh: w.wCoh / sum, wForm: w.wForm / sum
    };
  }

  /* --------------------------------------------------------- 饱和攻击推演 */
  /**
   * 饱和攻击的算术推演（不是逐帧复刻，是把实验室那套数字摊开算）。
   *
   * 输入全部来自 SWD.CONFIG：
   *   SAM 装填 6 s · 同时 2 目标 · 备弹 12 发 · Pk 0.75 · 飞行 1.5 s
   *   诱饵截面 ×2 → 有效距离减半 → 优先被锁
   *   攻击机 8% 哑弹，起爆即计入损失；指挥所 HP2 → 自动配弹 hp+1 = 3 架
   *
   * 三种战术只改两个量：暴露时长 T（秒）与诱饵吸弹数。
   *   naive  正面硬冲：T = 36 s，诱饵不挡枪
   *   decoy  诱饵先行：T = 36 s，诱饵吸走 8 发
   *   flank  背向切入：T = 12 s，诱饵不挡枪
   *
   * @returns {{tactic, losses, destroyed, shots, absorbed, kills, detonations, series}}
   */
  function satRun(opts) {
    opts = opts || {};
    var tactic = opts.tactic || 'naive';
    var seed = opts.seed == null ? 20241122 : opts.seed;
    var hp = opts.hp || 2;
    var dud = opts.dud == null ? C.attack.dud : opts.dud;
    var pk = opts.pk == null ? C.sam.pk : opts.pk;
    var ammo = opts.ammo == null ? C.sam.ammo : opts.ammo;
    var reload = opts.reload == null ? C.sam.reload : opts.reload;
    var tracks = opts.tracks == null ? C.sam.tracks : opts.tracks;

    var TACTICS = {
      naive: { T: 36, absorb: 0, note: '正面硬冲' },
      decoy: { T: 36, absorb: 8, note: '诱饵先行' },
      flank: { T: 12, absorb: 0, note: '背向切入' },
      combo: { T: 12, absorb: 4, note: '诱饵先行 + 背向切入' }
    };
    var tac = TACTICS[tactic] || TACTICS.naive;
    var T = opts.exposure == null ? tac.T : opts.exposure;
    var absorb = opts.absorb == null ? tac.absorb : opts.absorb;

    var rng = Rng(seed);

    // 1) SAM 在 T 秒内能打出几发：每 reload 秒一波，每波 tracks 发，受备弹限制
    var waves = Math.floor(T / reload) + 1;
    var capacity = Math.min(ammo, waves * tracks);

    // 2) 诱饵先挨：吸走一部分，剩下的才轮到攻击机
    var absorbed = Math.min(absorb, capacity);
    var shots = capacity - absorbed;

    // 3) 每发按 Pk 结算
    var kills = 0;
    var series = [];
    var i;
    for (i = 0; i < shots; i++) {
      if (rng.chance(pk)) kills++;
      series.push({ shot: i + 1, kills: kills });
    }

    // 4) 攻击机冲上去起爆：hp+1 架，每架 8% 哑弹
    var need = hp + 1;
    var detonations = 0;
    var dmg = 0;
    for (i = 0; i < need; i++) {
      detonations++;
      if (!rng.chance(dud)) dmg++;
    }

    return {
      tactic: tactic,
      note: tac.note,
      exposure: T,
      capacity: capacity,
      absorbed: absorbed,
      shots: shots,
      kills: kills,
      detonations: detonations,
      losses: kills + detonations,
      destroyed: dmg >= hp,
      series: series
    };
  }

  /**
   * 同一战术反复掷骰子，看分布而不是看单次。
   * @returns {{runs, tactic, mean, p50, p90, min, max, passRate, lossesMax, hist}}
   */
  function monteCarlo(opts) {
    opts = opts || {};
    var runs = opts.runs || 200;
    var tactic = opts.tactic || 'naive';
    var lossesMax = opts.lossesMax == null ? 6 : opts.lossesMax;
    var base = opts.seed == null ? 20241122 : opts.seed;

    var arr = [];
    var pass = 0;
    var hist = {};
    var i;

    for (i = 0; i < runs; i++) {
      var r = satRun({
        tactic: tactic,
        seed: base + i * 7919,
        hp: opts.hp,
        dud: opts.dud,
        pk: opts.pk,
        ammo: opts.ammo,
        reload: opts.reload,
        tracks: opts.tracks,
        exposure: opts.exposure,
        absorb: opts.absorb
      });
      arr.push(r.losses);
      if (r.destroyed && r.losses <= lossesMax) pass++;
      hist[r.losses] = (hist[r.losses] || 0) + 1;
    }

    var sorted = arr.slice().sort(function (a, b) { return a - b; });
    var mean = sorted.reduce(function (a, b) { return a + b; }, 0) / sorted.length;

    return {
      runs: runs,
      tactic: tactic,
      losses: sorted,
      mean: mean,
      min: sorted[0],
      max: sorted[sorted.length - 1],
      p50: sorted[Math.floor(sorted.length * 0.5)],
      p90: sorted[Math.floor(sorted.length * 0.9)],
      passRate: pass / runs,
      lossesMax: lossesMax,
      hist: hist
    };
  }

  /* --------------------------------------------------------------- 导出 */
  root.SIM = {
    clamp: clamp, clamp01: clamp01, lerp: lerp, dist: dist, len: len, norm: norm,
    Rng: Rng,
    formSlots: formSlots,
    seekVel: seekVel,
    linkComponents: linkComponents,
    jamAt: jamAt,
    resolveMissile: resolveMissile,
    samCapacity: samCapacity,
    allocAttack: allocAttack,
    expectedWarheads: expectedWarheads,
    normalizeWeights: normalizeWeights,
    satRun: satRun,
    monteCarlo: monteCarlo,
    Swarm: Swarm
  };
})(typeof window !== 'undefined' ? window : globalThis);
