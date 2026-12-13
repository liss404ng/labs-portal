/* ============================================================================
 * 雷达哨兵 · 防空探测实验室 2D —— 探测仿真
 * sim.js：PPI 世界模型 —— 旋转波束、回波起伏、噪声斑、航迹相关。
 *
 * 世界约定（与现实防空雷达一致）：
 *   - 坐标 x=正东 km、y=正北 km，原点是雷达站。
 *   - 方位角 az 以正北为 000°，顺时针增大（000 北 / 090 东 / 180 南 / 270 西）。
 *   - 波束顺时针匀速旋转，扫过目标方位的那一刻做一次检测（照射）。
 *   - SNR(dB) = RCS − 20·log10(r/10) ± 起伏；显示与否由操作员门限决定。
 *   - 噪声斑每扫随机出现、下一扫就换位置 —— 只有真目标的回波会“留在原地走直线”。
 *   - 航迹 = 操作员起批（点回波）+ 波门自动相关；连续 3 扫丢点判“丢失”，
 *     起批后从未相关上的航迹判“虚警”（这是门限压太低的代价）。
 *
 * 时间缩放：sim 时钟比墙钟快 timeScale 倍（关卡给定），
 * 这样“900 km/h 的 raid 飞完 40 km 航路”在屏幕上只需要两三分钟。
 * ========================================================================== */
(function (root) {
  'use strict';

  var TAU = Math.PI * 2;
  var D2R = Math.PI / 180;

  function azOf(x, y) {           /* 方位：正北 000，顺时针 */
    var a = Math.atan2(x, y) / D2R;
    return (a + 360) % 360;
  }
  function wrap360(a) { return ((a % 360) + 360) % 360; }
  /* 有符号的角差：把任意角折到 (−180, 180]，天线偏差读数用它 */
  function wrap180(a) { return wrap360(a + 180) - 180; }

  /* 波束从 prev 顺时针扫到 next 时，有没有越过方位 a。
     0.25° 容差：目标方位正好贴在波束起步处时，浮点误差会让它"差一点点没到"，
     于是整扫漏掉一个回波 —— 这一扫的航迹就白丢了。两边同时平移即可。 */
  function beamCrossed(a, prev, next) {
    var d = wrap360(next - prev);
    var rel = wrap360(a - prev + 0.25);
    return rel <= d + 0.25;
  }

  function Sim(level, opts) {
    this.level = level;
    this.rng = root.RADAR_CORE.mkRNG(level.seed || 7);
    this.timeScale = level.timeScale || 1;
    this.sweepRate = level.sweepRate || 40;      /* deg / sim 秒 */
    this.sweepPeriod = 360 / this.sweepRate;     /* sim 秒 */
    this.rangeKm = level.rangeKm || 40;
    this.threshold = level.defaultThr != null ? level.defaultThr : 8;
    this.thrMin = level.thrMin != null ? level.thrMin : 0;
    this.thrMax = level.thrMax != null ? level.thrMax : 16;
    this.clutterPerSweep = level.clutterPerSweep || 0;
    this.noiseAcc = 0;          /* 噪声斑随波束逐段生成的小数累加器 */
    /* 杂波走廊：扇环里噪声更密、目标回波被吃掉一截（雨幕 / 地物） */
    this.zones = (level.clutterZones || []).map(function (z) {
      return { az0: z.az0, az1: z.az1, r0: z.r0, r1: z.r1,
        mult: z.mult || 2.5, atten: z.atten != null ? z.atten : 7 };
    });
    /* 盲区：方位扇区里不出回波；blindKm 以内是顶空盲区 */
    this.masks = (level.masks || []).map(function (m) { return { az0: m.az0, az1: m.az1 }; });
    this.blindKm = level.blindKm || 0;
    this.free = !!level.free;   /* 自由演练：不打分、不判终局 */
    this.entitySeq = (level.targets || []).length;

    this.t = 0;                 /* sim 秒 */
    this.wallT = 0;             /* 墙钟秒（倍速累计） */
    this.sweepIdx = 0;          /* 完整圈数 */
    this.beamAz = 0;
    this.running = false;
    this.over = false;          /* 关卡终局（win/fail 已出） */

    this.entities = [];         /* 真目标：raid / friendly */
    this.blips = [];            /* 当前屏上的回波（含噪声斑），带 born 扫数 */
    this.sweepBlips = [];       /* 本扫新产生的回波（相关用） */
    this.claimed = {};          /* 本扫已被航迹吃掉的回波 id */
    this.tracks = [];           /* 航迹 */
    this.trackSeq = 0;
    this.snapshots = [];        /* 每扫一份，供回放 scrub */
    this.log = [];              /* 事件文本（时间、文本），最新在前 */
    this.reassoc = [];          /* 航迹改跟事件队列（界面每帧取走） */
    this.stats = {
      fa: 0,                    /* 虚警航迹数 */
      thrSum: 0, thrN: 0,
      noiseShown: 0
    };

    /* 武器（只有"攻击关"才有）：炮位固定在原点，弹丸沿直线飞到装定的瞄准点。
       指挥仪不替你算提前量 —— 它只把"目标飞行时间里会走多远"画成箭头。 */
    this.weapon = this.makeWeapon(level.weapon);
    this.lock = null;
    this.samStats = { hold: 0, lostT: 0, lost: 0, breaks: 0, locked: 0, friendLock: 0 };

    this.initEntities();
  }

  /* 武器对象：换武器（自由演练）时复用同一套构造 */
  Sim.prototype.makeWeapon = function (wp) {
    if (!wp) return null;
    return {
      kind: wp.kind || 'gun',
      rangeKm: wp.rangeKm || 9,      /* 炮火界：目标进不来就不交火 */
      nearKm: wp.nearKm || 4,        /* 近界：压到这儿算突防 */
      tFlight: wp.tFlight || 6,      /* 弹丸 / 导弹飞行（sim 秒） */
      blastKm: wp.blastKm || 0.55,   /* 战斗部半径 */
      ammo: wp.ammo || 4, ammo0: wp.ammo || 4,
      reload: wp.reload || 5,        /* 装填（sim 秒） */
      reloading: 0,
      shots: [],                     /* 飞行中的弹（屏上不画，只在灯板上数秒） */
      last: null,                    /* 最近一次射效：{hit, dist, id, t} */
      kills: 0, fired: 0,
      /* —— 防空导弹专用 —— */
      headOnKm: wp.headOnKm || 0,    /* 迎头包线：接近率足够高时远界放宽到这儿 */
      beamWidth: wp.beamWidth || 4,  /* 照射扇区半宽（度）：偏出去就算丢照 */
      breakTime: wp.breakTime || 2,  /* 连续丢照多少秒算制导中断 */
      maxInFlight: wp.channels || 1, /* 同时能制导几发 */
      slew: wp.slew || 5,            /* 天线随动速率（度/秒）：不转手轮也跟着目标慢慢挪 */
      speed: wp.speed || 0.45        /* 导弹平均速度（公里 / sim 秒） */
    };
  };

  /* 某点是否落在杂波带里 */
  Sim.prototype.zoneAt = function (az, r) {
    for (var i = 0; i < this.zones.length; i++) {
      var z = this.zones[i];
      if (az >= z.az0 && az <= z.az1 && r >= z.r0 && r <= z.r1) return z;
    }
    return null;
  };

  Sim.prototype.inMask = function (az) {
    for (var i = 0; i < this.masks.length; i++) {
      var m = this.masks[i];
      if (az >= m.az0 && az <= m.az1) return m;
    }
    return null;
  };

  Sim.prototype.initEntities = function () {
    var lv = this.level;
    var self = this;
    (lv.targets || []).forEach(function (t, i) {
      var ent = {
        id: 'E' + (i + 1),
        kind: t.kind,               /* 'raid' | 'friendly' */
        label: t.label || (t.kind === 'raid' ? '不明空中目标' : 'IFF 应答机'),
        rcs: t.rcs,
        iff: !!t.iff,
        speed: t.speed,             /* km / sim 秒 */
        spawnT: t.spawnT || 0,      /* sim 秒 */
        path: t.path.map(function (wp) {   /* [az, r] -> {x,y} */
          var az = wp[0] * D2R, r = wp[1];
          return { x: r * Math.sin(az), y: r * Math.cos(az) };
        }),
        wp: 0,
        x: 0, y: 0, live: false, exited: false,
        /* 蛇行机动：基础航路照走，(bx,by) 记基础位置，x/y 再叠一个侧向摆幅。
           「按航路走」和「屏幕上的真位置」分开存，外推才有一致性可讲。 */
        maneuver: t.maneuver || null,
        bx: 0, by: 0, dx: 1, dy: 0,
        firstBlipSweep: -1,
        acqSweep: -1               /* 覆盖率起点：目标第一次在屏上出现的扫数，晚点批就少吃几扫 */
      };
      ent.x = ent.path[0].x; ent.y = ent.path[0].y;
      ent.bx = ent.x; ent.by = ent.y;
      self.entities.push(ent);
    });
  };

  /* ------------------------------------------------------------ 自由演练 */
  /* 现场放一架：方位、航路、速度都是随机的，从量程边上穿到对面 */
  Sim.prototype.spawnEntity = function (kind, opts) {
    opts = opts || {};
    kind = kind || 'raid';
    var az = opts.az != null ? opts.az : this.rng() * 360;
    var r = Math.min(this.rangeKm * 0.94, Math.max(this.rangeKm * 0.6, opts.r || this.rangeKm * 0.88));
    var a = az * D2R;
    var x0 = r * Math.sin(a), y0 = r * Math.cos(a);
    var endAz = wrap360(az + 180 + (this.rng() * 40 - 20));
    var ea = endAz * D2R, er = this.rangeKm * 0.94;
    var speed = opts.speed || (kind === 'decoy' ? 0.001 : 0.13 + this.rng() * 0.07);
    var rcs = opts.rcs || (kind === 'decoy' ? 40 : kind === 'friend' ? 24 : 14 + this.rng() * 10);
    var ent = {
      id: 'S' + (++this.entitySeq),
      kind: kind,
      label: kind === 'decoy' ? '干扰源' : kind === 'friend' ? 'IFF 应答机' : '不明空中目标',
      rcs: rcs, iff: kind === 'friend',
      speed: speed, spawnT: this.t,
      path: [{ x: x0, y: y0 }, { x: er * Math.sin(ea), y: er * Math.cos(ea) }],
      wp: 0, x: x0, y: y0, bx: x0, by: y0, live: false, exited: false,
      maneuver: null, dx: 1, dy: 0, firstBlipSweep: -1, acqSweep: -1,
      sandbox: true
    };
    if (kind === 'decoy') ent.path = [{ x: x0, y: y0 }, { x: x0 + 0.4, y: y0 }];
    this.entities.push(ent);
    return ent;
  };

  Sim.prototype.clearSandbox = function () {
    this.entities = this.entities.filter(function (e) { return !e.sandbox; });
    var keep = {};
    this.entities.forEach(function (e) { keep[e.id] = 1; });
    this.tracks = this.tracks.filter(function (t) { return t.entId == null || keep[t.entId]; });
    this.blips = this.blips.filter(function (b) { return !b.entId || keep[b.entId]; });
    this.sweepBlips = this.sweepBlips.filter(function (b) { return !b.entId || keep[b.entId]; });
  };

  Sim.prototype.reloadAmmo = function () {
    if (!this.weapon) return;
    this.weapon.ammo = this.weapon.ammo0;
    this.weapon.reloading = 0;
  };

  /* ---------------------------------------------------------------- 日志 */
  Sim.prototype.say = function (text, cls) {
    this.log.unshift({ t: this.t, sweep: this.sweepIdx, text: text, cls: cls || '' });
    if (this.log.length > 60) this.log.length = 60;
  };

  /* ---------------------------------------------------------------- 推进 */
  Sim.prototype.step = function (dtWall) {
    if (!this.running || this.over) return;
    var dt = dtWall * this.timeScale;
    var prevAz = this.beamAz;
    this.t += dt;
    this.wallT += dtWall;
    this.beamAz = wrap360(this.beamAz + this.sweepRate * dt);

    this.moveEntities(dt);      /* 退场判定也在里面（航点走完 / 无下一航点） */
    this.stepWeapon(dt);        /* 弹丸落地、装填计时、近界判定 */

    /* 波束越过的目标都做一次照射 */
    var self = this;
    var wrapped = this.beamAz < prevAz;      /* 跨过 000 的那一帧 */
    this.entities.forEach(function (e) {
      if (!e.live || e.exited) return;
      var a = azOf(e.x, e.y);
      var hit = wrapped
        ? beamCrossed(a, prevAz, 360) || beamCrossed(a, 0, self.beamAz)
        : beamCrossed(a, prevAz, self.beamAz);
      if (hit) self.illuminate(e);
    });

    /* 噪声：跟着波束扫过的这一小段方位一小片一小片地冒出来。
       不是等一圈结束才“换一批” —— 拧门限的时候，波束扫到哪儿，
       哪儿的雪花当场变多/变少，屏面反应是即时的。 */
    if (this.clutterPerSweep > 0) {
      if (wrapped) {
        this.emitNoiseArc(prevAz, 360);
        this.emitNoiseArc(0, this.beamAz);
      } else {
        this.emitNoiseArc(prevAz, this.beamAz);
      }
    }

    /* 完成一整圈：相关、判据、快照 */
    if (wrapped) this.endOfSweep();
  };

  /* 波束扫过 [a0, a1] 这一小段方位时，按天波密度撒噪声斑。
     每个斑的 SNR 均匀落在 [−2, 14] dB；低于门限的直接扔掉 ——
     所以门限每抬 1 dB，落到屏上的雪花就少一截；压低门限，雪花马上多出来。
     用小数累加器保证“平均每圈 clutterPerSweep 个”，不会一帧一个或一帧没有。 */
  Sim.prototype.emitNoiseArc = function (a0, a1) {
    var arc = a1 - a0;
    if (!(arc > 0)) return;
    this.noiseAcc += this.clutterPerSweep * arc / 360;
    var n = Math.floor(this.noiseAcc);
    this.noiseAcc -= n;
    for (var i = 0; i < n; i++) {
      var az = a0 + this.rng() * arc;
      var r = 1.5 + this.rng() * (this.rangeKm - 2);
      var z = this.zoneAt(az, r);
      /* 杂波带里按倍数补点：一个基准点续出 mult-1 个，位置全在带内 */
      var count = 1;
      if (z) {
        var want = Math.max(0, z.mult - 1);
        count += Math.floor(want) + (this.rng() < (want - Math.floor(want)) ? 1 : 0);
      }
      for (var k = 0; k < count; k++) {
        var saz = az, sr = r;
        if (z && k > 0) {
          saz = Math.min(a1, Math.max(a0, z.az0 + this.rng() * (z.az1 - z.az0)));
          sr = z.r0 + this.rng() * (z.r1 - z.r0);
        }
        var snr = -2 + this.rng() * 16 + (z ? 5 : 0);
        if (snr < this.threshold) continue;
        var a = saz * D2R;
        this.noiseSeq = (this.noiseSeq || 0) + 1;
        this.stats.noiseShown++;
        this.blips.push({
          id: 'N' + this.sweepIdx + '-' + this.noiseSeq,
          kind: 'noise', entId: null, iff: false,
          x: sr * Math.sin(a), y: sr * Math.cos(a), r: sr, az: saz,
          snr: snr, born: this.sweepIdx
        });
      }
    }
  };

  Sim.prototype.moveEntities = function (dt) {
    var self = this;
    this.entities.forEach(function (e) {
      if (e.exited) return;
      if (!e.live) {
        if (self.t >= e.spawnT) {
          e.live = true;
          self.say('第 ' + self.pad3(self.sweepIdx) + ' 圈 · ' + e.id + ' 进入责任区（' +
            Math.round(azOf(e.x, e.y)) + '° / ' +
            Math.sqrt(e.x * e.x + e.y * e.y).toFixed(1) + ' 公里）');
        } else return;
      }
      var tgt = e.path[e.wp + 1];
      if (!tgt) { self.exitEntity(e, '飞出量程'); return; }
      var dx = tgt.x - e.bx, dy = tgt.y - e.by;
      var d = Math.sqrt(dx * dx + dy * dy);
      var step = e.speed * dt;
      if (d > 1e-9) { e.dx = dx / d; e.dy = dy / d; }
      var ended = false;
      if (step >= d) {
        e.bx = tgt.x; e.by = tgt.y; e.wp++;
        ended = e.wp >= e.path.length - 1;
      } else {
        e.bx += e.dx * step; e.by += e.dy * step;
      }
      /* 蛇行：从 maneuver.at 起沿航路法向叠一条正弦。
         目标是这么"拐"的，而航迹只是每圈一个点、靠直线外推 ——
         外推一拐弯就偏，这就是导弹关里要拿手轮把扇区拉回来的原因。 */
      var px = e.x, py = e.y;
      var off = 0;
      if (e.maneuver && self.t >= e.maneuver.at) {
        var mp = e.maneuver.period || 9;
        off = (e.maneuver.ampKm || 0.5) * Math.sin(TAU * (self.t - e.maneuver.at) / mp);
      }
      e.x = e.bx - e.dy * off;
      e.y = e.by + e.dx * off;
      /* 真速度（给导弹解交会用）。用位置差反推，蛇行也算进去 —— 解算看到的是真运动 */
      if (dt > 1e-6) { e.vx = (e.x - px) / dt; e.vy = (e.y - py) / dt; }
      if (ended) self.exitEntity(e, '到达航路终点');
    });
  };

  Sim.prototype.exitEntity = function (e, why) {
    e.exited = true;
    this.say(e.id + ' ' + why + '（方位 ' + Math.round(azOf(e.x, e.y)) + '°）');
  };

  /* ------------------------------------------------------------ 照射检测 */
  Sim.prototype.illuminate = function (e) {
    /* 一扫只照一次：容差可能让同一个目标在同一扫里多过两次 */
    if (this.sweepBlips.some(function (b) { return b.entId === e.id; })) return;
    var r = Math.sqrt(e.x * e.x + e.y * e.y);
    if (r > this.rangeKm || r < 0.5) return;
    var az = azOf(e.x, e.y);
    /* 盲区：扇区遮蔽和目标越顶的空域都不出回波 */
    if (this.blindKm > 0 && r < this.blindKm) { e.blinded = '顶空盲区'; return; }
    if (this.inMask(az)) { e.blinded = '遮蔽扇区'; return; }
    e.blinded = null;
    var scint = (this.rng() * 2 - 1) * 1.5;               /* 回波起伏 ±1.5 dB */
    var z = this.zoneAt(az, r);
    var snr = e.rcs - 20 * Math.log10(r / 10) + scint - (z ? z.atten : 0);
    if (snr < this.threshold) return;                     /* 低于门限：屏幕上什么都没有 */
    var blip = {
      id: 'B' + this.sweepIdx + '-' + Math.floor(this.rng() * 1e6),
      kind: 'target', entId: e.id, iff: e.iff,
      x: e.x, y: e.y, r: r, az: az,
      snr: snr, born: this.sweepIdx, t: this.t
    };
    this.blips.push(blip);
    this.sweepBlips.push(blip);
    e.blipSweeps = (e.blipSweeps || 0) + 1;   /* 该目标真正"看得见"的扫数 */
    if (!e.blipIdx) e.blipIdx = [];
    e.blipIdx.push(this.sweepIdx);            /* 哪几扫有回波 —— 覆盖率要按"起批之后"算 */
    if (e.firstBlipSweep < 0) {
      e.firstBlipSweep = this.sweepIdx;
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 新回波 ' + e.id +
        ' @ ' + Math.round(blip.az) + '° / ' + blip.r.toFixed(1) + ' 公里', 'hit');
    }
  };

  Sim.prototype.pad3 = function (n) { return (n < 100 ? (n < 10 ? '00' : '0') : '') + n; };

  /* ------------------------------------------------------------ 一扫结束 */
  Sim.prototype.endOfSweep = function () {
    var self = this;

    /* 1) 航迹相关：老航迹优先，波门内最近点 */
    this.claimed = {};
    var ordered = this.tracks.slice().sort(function (a, b) { return b.bornSweep - a.bornSweep; });
    ordered.forEach(function (tr) { self.correlate(tr); });

    /* 2) 修剪过期回波：目标留 3 扫余辉（画到 age 3），噪声留 2 扫（画到 age 2）。
       这里先按“下一扫”的年龄剪，剪完才 sweepIdx++，屏上就不会出现画不出来的旧点 */
    this.blips = this.blips.filter(function (b) {
      return self.sweepIdx - b.born <= (b.kind === 'target' ? 2 : 1);
    });

    /* 3) 判据交给 app（回调） */
    this.sweepIdx++;
    if (this.onSweep) this.onSweep(this);

    /* 4) 快照（供回放） */
    this.pushSnapshot();
    if (this.onSnapshot) this.onSnapshot(this);

    this.stats.thrSum += this.threshold; this.stats.thrN++;
    this.sweepBlips = [];
  };

  Sim.prototype.correlate = function (tr) {
    if (tr.state !== 'live') return;
    /* 波门开在"预测点"上（真航迹相关器就是拿外推位置去套下一扫的点）：
       只用上一点开窗的话，目标拐弯一个身位就掉出波门，教学上也不对 */
    var px = tr.x + (tr.vx || 0) * this.sweepPeriod;
    var py = tr.y + (tr.vy || 0) * this.sweepPeriod;
    var gateKm = Math.max(2.0, (tr.spd || 0) * this.sweepPeriod * 0.9)
      + (tr.corrN ? 0 : 2.5)          /* 建航波门：速度还未知，先放大一档 */
      + (tr.miss || 0) * 1.5;         /* 漏扫一次放一档，别让目标一走神就掉批 */
    var best = null, bestD = gateKm;
    var self = this;
    this.sweepBlips.forEach(function (b) {
      if (self.claimed[b.id]) return;
      var dx = b.x - px, dy = b.y - py;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD) { bestD = d; best = b; }
    });
    if (best) {
      this.claimed[best.id] = tr.id;
      var prev = tr.hist[tr.hist.length - 1];
      tr.x = best.x; tr.y = best.y;
      /* 噪声斑没有 entId —— 别拿它把已有的目标归属抹掉 */
      if (best.entId) {
        var prevEnt = tr.entId;
        tr.entId = best.entId; tr.iff = best.iff;
        /* 波门只认最近的点：两架目标靠近时，航迹可能改跟另一架。
           判性标签不自动清空 —— 机器只认点、不认人，改跟了要人回头复核。 */
        if (prevEnt && prevEnt !== best.entId) {
          this.reassoc.push({ track: tr.id, from: prevEnt, to: best.entId, sweep: this.sweepIdx });
          this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 航迹 ' + tr.id + ' 改跟 ' + best.entId +
            '（判性请复核）', 'warn');
        }
        var ent = this.entities.filter(function (e) { return e.id === best.entId; })[0];
        if (ent) {
          if (!ent.corrSweeps) ent.firstCorrSweep = this.sweepIdx;  /* 第一次相关上的扫（起批延迟判据，改跟/重批不抹） */
          ent.corrSweeps = (ent.corrSweeps || 0) + 1;   /* 实体侧计数：换批也不丢 */
          /* 覆盖率的起点只认第一次：扯掉航迹再重批，分母不会往回缩 */
          /* 从目标第一次出现在屏上算起 —— 不是从你起批那一刻算。
       晚起批的扫数没被判读，覆盖率就少一截：这正是"早起点批"要教的。 */
    if (ent.acqSweep == null || ent.acqSweep < 0) {
      ent.acqSweep = (ent.firstBlipSweep >= 0) ? ent.firstBlipSweep : tr.bornSweep;
    }
        }
      }
      tr.hist.push({ x: best.x, y: best.y, s: this.sweepIdx });
      /* 这一次定位的准确时刻：回波是波束扫到目标那一刻打的，
         不是整圈结束才打的。指挥仪外推要靠它，否则提前量系统性偏后。 */
      tr.fixT = best.t != null ? best.t : this.t;
      tr.corrN = (tr.corrN || 0) + 1;                     /* 相关计数（hist 只留尾巴供画图） */
      if (tr.hist.length > 12) tr.hist.shift();
      if (prev) {
        var dsw = Math.max(1, this.sweepIdx - prev.s);
        tr.vx = (best.x - prev.x) / (dsw * this.sweepPeriod);
        tr.vy = (best.y - prev.y) / (dsw * this.sweepPeriod);
        tr.spd = Math.sqrt(tr.vx * tr.vx + tr.vy * tr.vy);
      }
      if (tr.state === 'live' && tr.entId && !tr.everCorr) {
        tr.everCorr = true;
        this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 航迹 ' + tr.id + ' 已相关（' +
          Math.round(best.az) + '° / ' + best.r.toFixed(1) + ' 公里）', 'ok');
      }
      if (tr.entId && tr.iff && tr.cls === 'unk') tr.cls = 'friend';
      tr.miss = 0;
    } else {
      tr.miss++;
      if (tr.miss === 3 && tr.state === 'live') {
        if (!tr.everCorr) {
          tr.state = 'false';
          this.stats.fa++;
          this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · ' + tr.id + ' 判虚警（噪声起批）',
            'bad');
        } else {
          tr.state = 'lost';
          this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 航迹 ' + tr.id + ' 丢失（连续 3 扫无点）',
            'warn');
        }
      }
    }
  };

  /* ------------------------------------------------------------ 操作员动作 */
  /* 点击屏幕（世界坐标）：附近 1.4 公里 内有可见回波（2 扫内）→ 起批 */
  Sim.prototype.tryMark = function (wx, wy) {
    if (this.over) return { ok: false, why: 'over' };
    var self = this;
    var best = null, bestD = 1.4;
    this.blips.forEach(function (b) {
      if (self.sweepIdx - b.born > 2) return;            /* 余辉太老的点不批 */
      if (b.snr != null && b.snr < self.threshold) return; /* 门限以下的点屏上根本看不见 */
      var dx = b.x - wx, dy = b.y - wy;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD) { bestD = d; best = b; }
    });
    if (!best) return { ok: false, why: 'noblip' };
    var tr = {
      id: 'T' + (++this.trackSeq),
      bornSweep: this.sweepIdx,
      x: best.x, y: best.y,
      vx: 0, vy: 0, spd: 0.35,                           /* 先验速度：给个中等波门 */
      cls: best.iff ? 'friend' : 'unk',                  /* IFF 应答直接判友 */
      state: 'live', miss: 0, everCorr: false, corrN: 0,
      entId: null, iff: best.iff,
      hist: [{ x: best.x, y: best.y, s: this.sweepIdx }],
      fixT: best.t != null ? best.t : this.t,
      initSweep: this.sweepIdx, initOn: best
    };
    this.tracks.push(tr);
    this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 起批 ' + tr.id +
      '（' + Math.round(best.az) + '° / ' + best.r.toFixed(1) + ' 公里' +
      (best.iff ? ' · IFF 友' : '') + '）', 'ok');
    return { ok: true, track: tr };
  };

  Sim.prototype.classify = function (trackId, cls) {
    var tr = this.tracks.filter(function (t) { return t.id === trackId; })[0];
    if (!tr) return;
    tr.cls = cls;
    var name = cls === 'foe' ? '敌' : (cls === 'friend' ? '友' : '不明');
    this.say(tr.id + ' 人工判性：' + name, cls === 'foe' ? 'bad' : 'ok');
  };

  Sim.prototype.dropTrack = function (trackId) {
    var tr = this.tracks.filter(function (t) { return t.id === trackId; })[0];
    if (!tr) return;
    this.tracks = this.tracks.filter(function (t) { return t.id !== trackId; });
    if (tr.state === 'live' && !tr.everCorr) {
      /* 及时撤销的噪声批不计虚警——练习“看两扫再批”的门道 */
      this.say(tr.id + ' 已撤销（未相关，不计虚警）', 'dim');
    } else {
      this.say(tr.id + ' 已撤销');
    }
  };

  Sim.prototype.setThreshold = function (v) {
    v = root.RADAR_CORE.clamp(v, this.thrMin, this.thrMax);
    var next = Math.round(v * 10) / 10;
    if (next === this.threshold) return;
    this.threshold = next;
    /* 抬高门限：屏上那些已经不够格的噪声斑立刻撤掉，不是等它自己淡出 ——
       否则旋钮拧上去好几秒屏面还在“淅淅沥沥”，看不出变化。
       压低门限：不补旧点，让波束扫到哪片、雪花从哪片长出来。 */
    var self = this;
    this.blips = this.blips.filter(function (b) {
      return b.kind !== 'noise' || b.snr >= self.threshold;
    });
  };

  /* 突防目标此刻的门限余量（dB）：>0 在屏上，<0 已经沉到屏下。
     用确定项（不含起伏），面板上给操作员一个“再拧一点就丢了”的读数。 */
  Sim.prototype.raidSnrNow = function () {
    var e = this.raid();
    if (!e || !e.live || e.exited) return null;
    var r = Math.sqrt(e.x * e.x + e.y * e.y);
    if (!(r > 0)) return null;
    return e.rcs - 20 * Math.log10(r / 10);
  };

  /* ------------------------------------------------------------ 武器 · 高炮 */
  Sim.prototype.entityOf = function (id) {
    if (!id) return null;
    var hit = null;
    this.entities.forEach(function (e) { if (e.id === id) hit = e; });
    return hit;
  };

  /* 能不能开炮：不给副作用，界面每帧都能问一遍（用来显示拒绝理由）。 */
  Sim.prototype.gunReady = function (tr) {
    var w = this.weapon;
    if (!w) return { ok: false, why: 'noweapon' };
    if (!tr) return { ok: false, why: 'noselect' };
    if (tr.state !== 'live') return { ok: false, why: 'gone' };
    if (tr.cls !== 'foe') return { ok: false, why: 'notfoe' };
    /* 指挥仪要先解出速度才有诸元：刚起批的航迹还没相关两扫，打出去只能落在目标屁股后面 */
    var vx = tr.vx || 0, vy = tr.vy || 0;
    if (Math.sqrt(vx * vx + vy * vy) < 0.005) return { ok: false, why: 'nosol' };
    if (w.ammo <= 0) return { ok: false, why: 'noammo' };
    if (w.reloading > 0) return { ok: false, why: 'reload', left: w.reloading };
    /* 导弹：得先咬住、通道没占满、目标在发射包线里 */
    if (w.kind === 'sam') {
      if (!this.lock || this.lock.id !== tr.id) return { ok: false, why: 'nolock' };
      if (this.inFlight() >= w.maxInFlight) return { ok: false, why: 'busy' };
      var es = this.entityOf(tr.entId);
      var rr = (es && es.live && !es.exited)
        ? Math.sqrt(es.x * es.x + es.y * es.y)
        : Math.sqrt(tr.x * tr.x + tr.y * tr.y);
      if (rr < w.nearKm) return { ok: false, why: 'tooclose', d: w.nearKm - rr };
      var far = w.rangeKm;
      /* 迎头包线：接近率够高时导弹有更多时间，远界可以放宽 */
      if (w.headOnKm && es && es.live) {
        var rad = Math.sqrt(es.x * es.x + es.y * es.y) || 1;
        var closing = -(es.x * (tr.vx || 0) + es.y * (tr.vy || 0)) / rad;
        if (closing > 0.10) far = w.headOnKm;
      }
      if (rr > far) return { ok: false, why: 'outrange', d: rr - far };
      return { ok: true, r: rr };
    }
    /* 包线按"目标的真实位置"算，不按航迹点的位置 —— 目标一直在动 */
    var ent = this.entityOf(tr.entId);
    var r = (ent && ent.live && !ent.exited)
      ? Math.sqrt(ent.x * ent.x + ent.y * ent.y)
      : Math.sqrt(tr.x * tr.x + tr.y * tr.y);
    if (r > w.rangeKm) return { ok: false, why: 'outrange', d: r - w.rangeKm };
    return { ok: true, r: r };
  };


  /* 开炮：装定瞄准点（世界坐标）。弹丸 tFlight 秒后到点爆炸，命中判定在 detonate。 */
  Sim.prototype.fire = function (tr, ax, ay) {
    var w = this.weapon;
    var gate = this.gunReady(tr);
    if (!gate.ok) return gate;
    /* 导弹：不装定瞄准点 —— 交会点由制导实时刷新，这里只装一枚弹出去 */
    if (w.kind === 'sam') {
      var ent0 = this.entityOf(tr.entId);
      var tf = w.tFlight;
      var vx0 = ent0 ? (ent0.vx || 0) : (tr.vx || 0);
      var vy0 = ent0 ? (ent0.vy || 0) : (tr.vy || 0);
      var ox = ent0 ? ent0.x : tr.x, oy = ent0 ? ent0.y : tr.y;
      w.ammo--; w.fired++; w.reloading = w.reload;
      w.shots.push({
        id: 'M' + w.fired, tid: tr.id, entId: tr.entId, t0: this.t, tf: tf,
        aimX: ox + vx0 * tf, aimY: oy + vy0 * tf,
        guidedT: 0, lost: 0, breakLogged: false, state: 'fly'
      });
      var az = azOf(ox, oy), rr = Math.sqrt(ox * ox + oy * oy);
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 发射（' + tr.id + '）' +
        Math.round(az) + '° / ' + rr.toFixed(1) + ' 公里 · 预计 ' + tf.toFixed(0) + ' 秒后交会', 'warn');
      return { ok: true };
    }
    var r = Math.sqrt(ax * ax + ay * ay);
    if (r > w.rangeKm * 1.35) return { ok: false, why: 'farmiss' };   /* 点得太离谱：炮弹够不着 */
    w.ammo--;
    w.fired++;
    w.reloading = w.reload;
    var az = azOf(ax, ay);
    w.shots.push({ x1: ax, y1: ay, r: r, az: az, t0: this.t, tf: w.tFlight, track: tr.id });
    this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 开火（' + tr.id + '）瞄准 ' +
      Math.round(az) + '° / ' + r.toFixed(1) + ' 公里 · 飞行 ' + w.tFlight.toFixed(0) + ' 秒', 'warn');
    return { ok: true };
  };

  /* 指挥仪的提前点：航迹点停在"上一次扫到"的位置（最多差一整圈），
     先用速度外推到此刻，再往前推 tFlight —— 屏上的箭头就从这儿起画。
     少了这一步，箭头比目标慢半圈，照着箭头打会系统性偏后。 */
  Sim.prototype.leadOf = function (tr) {
    var w = this.weapon;
    var vx = tr.vx || 0, vy = tr.vy || 0;
    var spd = Math.sqrt(vx * vx + vy * vy);
    var tf = w ? w.tFlight : 0;
    var h = tr.hist && tr.hist.length ? tr.hist[tr.hist.length - 1] : null;
    var lastT = (tr.fixT != null) ? tr.fixT : ((h && h.s != null) ? h.s * this.sweepPeriod : 0);
    var dt = Math.max(0, Math.min(this.sweepPeriod * 1.2, this.t - lastT));
    var nx = tr.x + vx * dt, ny = tr.y + vy * dt;
    return {
      nowX: nx, nowY: ny,
      x: nx + vx * tf, y: ny + vy * tf,
      spd: spd, lead: spd * tf
    };
  };

  /* --------------------------------------------------------- 跟踪 / 照射 */

  /* 锁定：把跟踪通道交给某条航迹。锁的是"航迹"，不是真目标 ——
     天线指向的是这条航迹外推出来的方位，外推会偏。 */
  Sim.prototype.lockOn = function (tr) {
    var w = this.weapon;
    if (!w || w.kind !== 'sam') return { ok: false, why: 'noweapon' };
    if (!tr || tr.state !== 'live') return { ok: false, why: 'gone' };
    var vx = tr.vx || 0, vy = tr.vy || 0;
    if (Math.sqrt(vx * vx + vy * vy) < 0.005) return { ok: false, why: 'nosol' };
    if (this.lock && this.lock.id === tr.id) return { ok: true, already: true };
    var est = this.beamEstAz(tr);
    this.lock = {
      id: tr.id, entId: tr.entId, az: est.az, lostT: 0, wasLost: false,
      since: this.t, holds: 0, lost: 0, err: 0
    };
    this.samStats.locked++;
    if (tr.cls === 'friend' || tr.iff) {
      this.samStats.friendLock++;
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 跟踪通道压住了应答机 ' + tr.id + ' —— 别开火', 'bad');
    } else {
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 跟踪通道锁定 ' + tr.id +
        '（方位 ' + Math.round(est.az) + '°）', 'hit');
    }
    return { ok: true };
  };

  Sim.prototype.unlock = function () { this.lock = null; };

  /* 照射手轮：整度转天线。只在锁定后有效 —— 这就是导弹关里"盯住"的手。 */
  Sim.prototype.turnBeam = function (deg) {
    if (!this.lock || !this.weapon || this.weapon.kind !== 'sam') return false;
    this.lock.az = wrap360(this.lock.az + deg);
    return true;
  };

  /* 航迹外推出的此刻方位：线性外推，外推不是真值 */
  Sim.prototype.beamEstAz = function (tr) {
    var vx = tr.vx || 0, vy = tr.vy || 0;
    var h = tr.hist && tr.hist.length ? tr.hist[tr.hist.length - 1] : null;
    var lastT = (tr.fixT != null) ? tr.fixT : ((h && h.s != null) ? h.s * this.sweepPeriod : 0);
    var dt = Math.max(0, Math.min(this.sweepPeriod * 1.2, this.t - lastT));
    var nx = tr.x + vx * dt, ny = tr.y + vy * dt;
    return { az: azOf(nx, ny), x: nx, y: ny };
  };

  Sim.prototype.inFlight = function () {
    var w = this.weapon;
    if (!w) return 0;
    return w.shots.filter(function (s) { return s.state !== 'dead'; }).length;
  };

  /* 制导一拍：天线随动 → 偏差角 → 丢照计时 → 导弹推进 / 末段判定 */
  Sim.prototype.stepSam = function (dt) {
    var w = this.weapon, self = this;
    if (!w || w.kind !== 'sam') return;
    var lock = this.lock;

    if (lock) {
      var tr = null;
      this.tracks.forEach(function (t) { if (t.id === lock.id) tr = t; });
      if (!tr || tr.state !== 'live') { this.unlock(); lock = null; }
    }

    if (lock) {
      var tr2 = null;
      this.tracks.forEach(function (t) { if (t.id === lock.id) tr2 = t; });
      var est = this.beamEstAz(tr2);
      /* 天线随动只在大偏差时追：手轮拧进去的小修正不该被立刻抹掉 */
      var d = wrap180(est.az - lock.az);
      if (Math.abs(d) > w.beamWidth * 0.75) {
        var m = Math.min(Math.abs(d), w.slew * dt);
        lock.az = wrap360(lock.az + (d > 0 ? m : -m));
      }
      var ent = this.entityOf(lock.entId);
      var truthAz = (ent && ent.live && !ent.exited) ? azOf(ent.x, ent.y) : est.az;
      lock.err = wrap180(truthAz - lock.az);
      if (Math.abs(lock.err) <= w.beamWidth) {
        lock.lostT = 0;
        lock.holds += dt;
        this.samStats.hold += dt;
        if (lock.wasLost) {
          lock.wasLost = false;
          this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 重新照住 ' + lock.id, 'hit');
        }
      } else {
        lock.lostT += dt;
        this.samStats.lostT += dt;
        if (lock.lostT > w.breakTime) {
          lock.lostT = 0;
          lock.wasLost = true;
          lock.lost++;
          this.samStats.lost++;
          this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 丢照 ' + lock.id +
            '（偏差 ' + lock.err.toFixed(1) + '°）', 'bad');
          lock.az = est.az;   /* 丢失后天线被拉回估算方位 */
        }
      }
    }

    /* 导弹：由锁定的那条航迹制导。照住 → 交会点跟着目标真运动刷新；
       照丢 → 交会点冻住，最后按冻住的那一点判生死。 */
    w.shots.forEach(function (s) {
      if (s.state === 'dead') return;
      var left = s.t0 + s.tf - self.t;
      var guided = !!(lock && lock.id === s.tid && Math.abs(lock.err) <= w.beamWidth);
      if (guided) {
        var e2 = self.entityOf(s.entId);
        if (e2 && e2.live && !e2.exited) {
          s.aimX = e2.x + (e2.vx || 0) * Math.max(0, left);
          s.aimY = e2.y + (e2.vy || 0) * Math.max(0, left);
          s.guidedT += dt;
        }
      } else {
        s.lost += dt;
        if (s.lost > w.breakTime && !s.breakLogged) {
          s.breakLogged = true;
          self.samStats.breaks++;
          self.say('第 ' + self.pad3(self.sweepIdx) + ' 圈 · 导弹 ' + s.id + ' 制导中断', 'bad');
        }
      }
      if (left <= 0) { self.resolveSam(s); }
    });
    w.shots = w.shots.filter(function (s) { return s.state !== 'dead'; });
  };

  Sim.prototype.resolveSam = function (s) {
    var w = this.weapon;
    var e = this.entityOf(s.entId);
    var dist = e ? Math.sqrt((e.x - s.aimX) * (e.x - s.aimX) + (e.y - s.aimY) * (e.y - s.aimY)) : null;
    var broke = s.breakLogged && s.guidedT < s.tf * 0.5;
    var hit = dist != null && dist <= w.blastKm && !broke;
    s.state = 'dead';
    w.last = {
      t: this.t, firedT: s.t0, hit: hit, dist: dist, id: e ? e.id : null,
      label: e ? (e.label || '空中目标') : null,
      why: hit ? 'hit' : (broke ? 'lost' : 'miss')
    };
    if (hit) {
      w.kills++;
      e.killed = true; e.exited = true; e.killT = this.t;
      this.tracks.forEach(function (tr) { if (tr.entId === e.id) tr.state = 'killed'; });
      this.blips = this.blips.filter(function (b) { return b.entId !== e.id; });
      this.sweepBlips = this.sweepBlips.filter(function (b) { return b.entId !== e.id; });
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 击落 ' + e.id + '（' +
        (e.label || '空中目标') + '，末段偏差 ' + dist.toFixed(2) + ' 公里）', 'hit');
    } else if (broke) {
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 导弹 ' + s.id + ' 制导中断，未命中', 'bad');
    } else {
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 未命中（末段偏差 ' +
        (dist == null ? '—' : dist.toFixed(2) + ' 公里') + '）', 'dim');
    }
  };

  Sim.prototype.stepWeapon = function (dt) {
    var w = this.weapon;
    if (!w) return;
    var self = this;
    if (w.reloading > 0) w.reloading = Math.max(0, w.reloading - dt);
    /* 导弹走制导那一路：天线、丢照、交会点都在 stepSam 里推进 */
    if (w.kind === 'sam') { this.stepSam(dt); }
    else {
      var due = w.shots.filter(function (s) { return self.t >= s.t0 + s.tf; });
      w.shots = w.shots.filter(function (s) { return self.t < s.t0 + s.tf; });
      due.forEach(function (s) { self.detonate(s); });
    }
    if (this.over) return;
    /* 近界：目标压到炮位近旁 —— 这一关就没得打了 */
    this.entities.forEach(function (e) {
      if (e.kind !== 'raid' || !e.live || e.exited) return;
      var r = Math.sqrt(e.x * e.x + e.y * e.y);
      if (r < w.nearKm && !e.breached) {
        e.breached = true;
        self.say('第 ' + self.pad3(self.sweepIdx) + ' 圈 · ' + e.id + ' 突入近界（' +
          r.toFixed(1) + ' 公里）', 'bad');
      }
    });
  };

  Sim.prototype.detonate = function (s) {
    var w = this.weapon, self = this;
    var best = null, bestD = 1e9;
    this.entities.forEach(function (e) {
      if (e.kind !== 'raid' || !e.live || e.exited) return;
      var dx = e.x - s.x1, dy = e.y - s.y1;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD) { bestD = d; best = e; }
    });
    var hit = !!best && bestD <= w.blastKm;
    /* 射效只记在指挥仪的灯板上：屏上不画弹丸、也不画炸点 */
    w.last = {
      t: this.t, firedT: s.t0, hit: hit,
      dist: best ? bestD : null,
      id: best ? best.id : null,
      label: best ? (best.label || '空中目标') : null
    };
    if (hit) {
      w.kills++;
      best.killed = true; best.exited = true; best.killT = this.t;
      this.tracks.forEach(function (tr) { if (tr.entId === best.id) tr.state = 'killed'; });
      /* 打掉的回波当场清空：余辉再留两圈，会被人当成新目标再批一次 */
      this.blips = this.blips.filter(function (b) { return b.entId !== best.id; });
      this.sweepBlips = this.sweepBlips.filter(function (b) { return b.entId !== best.id; });
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 击落 ' + best.id + '（' +
        (best.label || '空中目标') + '，弹着偏差 ' + bestD.toFixed(2) + ' 公里）', 'hit');
    } else {
      this.say('第 ' + this.pad3(this.sweepIdx) + ' 圈 · 脱靶' +
        (best ? '（就近目标差 ' + bestD.toFixed(2) + ' 公里）' : '（爆炸点附近没有目标）'), 'dim');
    }
  };

  /* 弹量 / 命中 / 漏放，一屏读数用 */
  Sim.prototype.weaponStats = function () {
    var w = this.weapon;
    if (!w) return null;
    var leaked = this.entities.filter(function (e) {
      return e.kind === 'raid' && e.exited && !e.killed;
    }).length;
    var total = this.entities.filter(function (e) { return e.kind === 'raid'; }).length;
    var guid = this.inFlight();
    var lock = this.lock;
    var holdS = this.samStats.hold, lostS = this.samStats.lostT;
    return {
      ammo: w.ammo, ammo0: w.ammo0, reloading: w.reloading,
      rangeKm: w.rangeKm, nearKm: w.nearKm, tFlight: w.tFlight,
      headOnKm: w.headOnKm, kind: w.kind, maxInFlight: w.maxInFlight,
      kills: w.kills, fired: w.fired, leaked: leaked, total: total,
      /* 制导读数 */
      lockId: lock ? lock.id : null, lockAz: lock ? lock.az : null,
      beamErr: lock ? lock.err : null, lockLost: lock ? lock.lost : 0,
      hold: holdS, lostT: lostS, locked: this.samStats.locked,
      lostTotal: this.samStats.breaks, beamLost: this.samStats.lost,
      friendLock: this.samStats.friendLock,
      inFlight: guid,
      holdPct: (holdS + lostS) > 0 ? holdS / (holdS + lostS) : 1,
      shots: w.shots.map(function (s) {
        return { id: s.id, tid: s.tid, t0: s.t0, tf: s.tf, aimX: s.aimX, aimY: s.aimY };
      })
    };
  };

  /* ------------------------------------------------------------ 回放快照 */
  Sim.prototype.pushSnapshot = function () {
    var snap = {
      k: this.sweepIdx,
      t: this.t,
      beamAz: this.beamAz,
      thr: this.threshold,
      blips: this.blips.map(function (b) {
        return { id: b.id, kind: b.kind, x: b.x, y: b.y, snr: b.snr, iff: b.iff, born: b.born };
      }),
      tracks: this.tracks.map(function (tr) {
        return {
          id: tr.id, x: tr.x, y: tr.y, vx: tr.vx, vy: tr.vy, cls: tr.cls,
          state: tr.state, iff: tr.iff, entId: tr.entId,
          hist: tr.hist.map(function (h) { return { x: h.x, y: h.y }; })
        };
      }),
      stats: { fa: this.stats.fa, coverage: this.coverageNow() },
      /* 武器状态也进快照：回放时面板读数要跟当时一帧对得上 */
      w: this.weapon ? {
        ammo: this.weapon.ammo, reloading: this.weapon.reloading,
        kills: this.weapon.kills, fired: this.weapon.fired,
        last: this.weapon.last ? {
          t: this.weapon.last.t, hit: this.weapon.last.hit,
          dist: this.weapon.last.dist, id: this.weapon.last.id
        } : null,
        shots: this.weapon.shots.map(function (s) {
          return { x1: s.x1, y1: s.y1, t0: s.t0, tf: s.tf, aimX: s.aimX, aimY: s.aimY };
        }),
        /* 制导状态也进快照：回放时扇区与偏差读数要跟当时一帧对得上 */
        sam: this.weapon.kind === 'sam' ? {
          lockId: this.lock ? this.lock.id : null,
          az: this.lock ? this.lock.az : null,
          err: this.lock ? this.lock.err : null,
          lost: this.samStats.lost, hold: this.samStats.hold
        } : null
      } : null
    };
    this.snapshots.push(snap);
    if (this.snapshots.length > 160) this.snapshots.shift();
  };

  /* ------------------------------------------------------------ 判据读数 */
  Sim.prototype.raid = function () {
    return this.entities.filter(function (e) { return e.kind === 'raid'; })[0] || null;
  };
  Sim.prototype.friend = function () {
    return this.entities.filter(function (e) {
      return e.kind === 'friend' || e.kind === 'friendly';   /* data 里写 friend，旧写法也认 */
    })[0] || null;
  };

  /* raid 从进量程起在屏内的扫数（分母） / 航迹相关上的扫数（分子）。
   * 分母从入场扫算起而不是从首点算起 —— 否则“等它飞近才开批”也能拿满分，
   * 门限该压就压的教学就丢了。分子累加该实体的所有航迹（丢批后重批的也算），
   * 虚警航迹（从未相关过，entId 为空）天然不进来。 */
  /* 覆盖率按“目标”算：给哪个实体算，就用它的回波历史与相关计数。 */
  Sim.prototype.coverageOf = function (e) {
    if (!e) return { corr: 0, in: 0, ratio: 0 };
    var entrySweep = Math.floor(Math.max(0, e.spawnT) / this.sweepPeriod);
    var inSweeps = Math.max(0, this.sweepIdx - entrySweep);
    var corr = 0, best = null;
    this.tracks.forEach(function (t) {
      if (t.entId !== e.id || t.state === 'false') return;
      corr += (t.corrN || 0);
      if (!best || (t.corrN || 0) > (best.corrN || 0)) best = t;
    });
    /* 分母用"目标真的出过回波的扫数"，而不是挂钟扫数：
       目标离区/掉到门限以下之后，覆盖率不该被继续稀释。
       分子优先取实体侧计数（航迹被噪声斑带偏、丢批重批都不会丢历史）。
       关键：只数"起批之后"的回波 —— 起批前那几扫没被判读，
       算进分母会把覆盖率凭空压掉一截（3 扫起批 → 天花板只有 67%）。 */
    /* 分母从"第一次相关上的扫"算起，而且记在实体上：
       扯掉航迹再重批也不会把起点往后挪（否则撤销重批能刷覆盖率）。 */
    var acq = (e.acqSweep != null && e.acqSweep >= 0) ? e.acqSweep : Infinity;
    if (acq === Infinity) {
      this.tracks.forEach(function (t) {
        if (t.entId === e.id && t.bornSweep < acq) acq = t.bornSweep;
      });
    }
    var seen = (e.blipIdx || []).filter(function (s) { return s >= acq; }).length;
    if (e.corrSweeps != null) corr = e.corrSweeps;
    var denom = seen > 0 ? seen : inSweeps;
    var ratio = denom > 2 ? Math.min(1, corr / denom) : 0;
    return { corr: corr, in: denom, ratio: ratio, track: best, ent: e };
  };

  Sim.prototype.coverageNow = function () {
    return this.coverageOf(this.raid());
  };

  Sim.prototype.avgThreshold = function () {
    return this.stats.thrN ? this.stats.thrSum / this.stats.thrN : this.threshold;
  };

  root.RADAR_SIM = { Sim: Sim, azOf: azOf, wrap360: wrap360, beamCrossed: beamCrossed };
})(typeof globalThis !== 'undefined' ? globalThis : this);
