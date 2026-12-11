/* =============================================================
 * robot-lab / js/sensors.js
 * 传感器套件：装配模块 → 采样射线 → 叠加噪声
 * 这里刻意保留了真实传感器的缺点（噪声、漏检、量程外）
 * 因为课堂教学的重点之一就是「传感器不可信」
 * ============================================================= */
(function (global) {
  'use strict';
  var RL = global.RL;
  var U = RL.util;
  var S = RL.CONFIG.sensor;

  /* 传感器在机器人局部坐标下的安装位置与朝向（弧度，0=正前，顺时针为正→+Z） */
  var MOUNTS = {
    front: { ang: 0 },          // 正前
    left: { ang: -Math.PI / 2 }, // 左（yaw 减小方向）
    right: { ang: Math.PI / 2 },
    rear: { ang: Math.PI }
  };

  var SensorSuite = RL.SensorSuite = function SensorSuite(world, robot) {
    this.world = world;
    this.robot = robot;
    this.t = 0;
    this.lidar = [];
    this._out = {
      t: 0,
      front: null, left: null, right: null, rear: null,
      irL: null, irR: null,
      lidar: null,
      imu: null,
      enc: { l: 0, r: 0 },
      // 附加：扇区最小值，供高阶算法使用
      sectors: null,
      probe: null,
      /* ---- 新增模块的输出（未装时保持 null，老代码读不到也不受影响） ---- */
      laser: null,    // 激光测距仪：[{a, d}]，a 为相对车头的角度，量程 20 m
      servo: null,    // 云台声呐：{ ang, d }  当前朝向与回波距离
      servoMap: null, // 云台声呐扫描记忆：[{a, d}]，1.1 s 内扫过的方向
      radar: null,    // 高位毫米波：[{a, d}]，已做"矮障碍穿透"
      ring: null,     // 超声波环阵：[{a, d}]，8 个方向、短量程
      pose: null      // UWB 定位：{ x, z } 绝对坐标；丢帧时为 null
    };
    // 预分配激光雷达数组，避免每帧分配
    for (var i = 0; i < 150; i++) this.lidar.push({ a: 0, d: 0 });
    // 激光测距 / 毫米波 / 环阵的波束数组同样预分配（长度在 attach 里按模块对齐）
    this.laser = []; this.radar = []; this.ring = [];
    for (var j = 0; j < 1; j++) this.laser.push({ a: 0, d: 0 });
    this.laser.push({ a: 0, d: 0 }); this.laser.push({ a: 0, d: 0 });
    for (var k = 0; k < 8; k++) this.radar.push({ a: 0, d: 0 });
    for (var q = 0; q < 8; q++) this.ring.push({ a: 0, d: 0 });
    this._servoA = 0;                 // 云台声呐的扫描相位
    this._servo = { ang: 0, d: 5 };   // 云台声呐的输出对象（复用，避免每帧分配）
    this._pose = { x: 0, z: 0 };      // UWB 的输出对象（同上）
    this._servoPrev = null;           // 云台声呐的低通状态
    this._sweepN = 12;                // 云台声呐的扫描记忆：12 个角仓
    this._pts = [];                   // 扫描记忆：回波点的世界坐标 [{x,z,age}]
    this._filters = { front: NaN, left: NaN, right: NaN, rear: NaN, irL: NaN, irR: NaN };
    this._miss = { front: 0, left: 0, right: 0, rear: 0, irL: 0, irR: 0 };
    this.reset();
  };

  var P = SensorSuite.prototype;

  P.attach = function (modules) {
    this.mods = modules || this.robot.modules;
    var f = this.mods.front, tp = this.mods.top;
    this.hasSonar = (f === 'ultrasonic');
    this.hasIr = (f === 'ir');
    this.hasLidar = (f === 'lidar');
    this.hasLidarTop = (tp === 'lidarTop');
    this.hasBumper = (f === 'bumper');
    this.hasImu = (tp === 'imu');
    /* ---- 新增模块 ---- */
    this.hasLaser = (f === 'laserRange');
    this.hasServo = (f === 'servoSonar');
    this.hasRadarHigh = (tp === 'radarHigh');
    this.hasRing = (tp === 'sonarRing');
    this.hasUwb = (tp === 'uwb');
    var n = this.hasLidar ? RL.MODULES.lidar.params.beams
      : (this.hasLidarTop ? RL.MODULES.lidarTop.params.beams : 0);
    this.beamCount = n;
    this.lidarActive = n > 0;
    // 各传感器的束数跟着模块走（预分配上限，实际可能更少）
    this._resizeBeams(this.laser, this.hasLaser ? RL.MODULES.laserRange.params.beams : 0, 20.0);
    this._resizeBeams(this.radar, this.hasRadarHigh ? RL.MODULES.radarHigh.params.beams : 0, 8.0);
    this._resizeBeams(this.ring, this.hasRing ? RL.MODULES.sonarRing.params.beams : 0, 2.6);
    // 关键：this.lidar 在构造里预分配了 MAX_BEAMS 条，而实际束数取决于装的模块
    // （90 / 120 / 0）。这里就地把数组长度对齐到 beamCount，避免把 150 条
    // 全空波束暴露给学习层（会让 encodeState 扫到一堆 d=0 的幽灵障碍）。
    this._resizeLidar(n);
    return this;
  };

  /**
   * 把 this.lidar 的长度调整到 n 条：
   *   - 变短：直接 truncate（不会重新分配整条数组，只是改 length）
   *   - 变长：补足新对象
   * 这样 update() 里的 `o.lidar = this.lidar` 永远给出一致的束数，
   * 也避免了每帧 slice() 带来的垃圾回收压力。
   */
  P._resizeLidar = function (n) {
    var cur = this.lidar.length;
    if (cur === n) return;
    if (cur > n) { this.lidar.length = n; return; }
    for (var i = cur; i < n; i++) this.lidar.push({ a: 0, d: S.lidarRange });
  };

  /**
   * 把波束数组长度对齐到 n（激光测距 / 毫米波 / 环阵共用）。变长时补的对象带默认量程，
   * 保证任何一帧读到的 d 都是有限数，不会把 undefined 漏进学习层。
   */
  P._resizeBeams = function (arr, n, dflt) {
    var cur = arr.length;
    if (cur === n) return;
    if (cur > n) { arr.length = n; return; }
    for (var i = cur; i < n; i++) arr.push({ a: 0, d: dflt });
  };

  /**
   * 高度感知射线：返回"有效距离"（米）。
   *
   * 为什么需要它：毫米波雷达架在 0.55 m 高的桅杆上，**看不见 0.44 m 以下的东西**。
   * 但 world.raycast 是纯平面的，不知道高度，所以这里在它之上做一层过滤：
   * 打到的若是矮障碍，就跳过它继续往远处投，最多跳 6 次。
   *
   * 跳过的方式不是"往前走 2 cm"（薄薄的墙会跳不出去，而方块会卡在里面），
   * 而是按该障碍的包围半径一次性跨过去 —— 这样无论打中的是圆柱还是旋转盒，
   * 都一定落在它背后。
   *
   * @param {number} maxBelowH 低于这个高度的障碍视为"看不见"，<=0 表示不做过滤
   */
  P._cast = function (x, z, ang, range, maxBelowH) {
    var ux = Math.cos(ang), uz = Math.sin(ang);
    var solids = this.world.solids || [];
    var travelled = 0;
    for (var hop = 0; hop < 6; hop++) {
      var rest = range - travelled;
      if (rest <= 0.01) return range;
      var hit = this.world.raycast(x + ux * travelled, z + uz * travelled, ux, uz, rest);
      var id = hit.hitId;
      if (id >= 0 && id < solids.length && maxBelowH > 0) {
        var s = solids[id];
        var h = (s.h === undefined || s.h === null) ? 99 : s.h;
        if (h < maxBelowH) {
          // 跨过这个矮障碍：命中距离 + 它的包围半径 ×1.25
          var br = (s.type === 'cyl') ? s.r : Math.sqrt(s.hx * s.hx + s.hz * s.hz);
          travelled += hit.dist + br * 1.25 + 0.02;
          continue;
        }
      }
      return Math.min(range, travelled + hit.dist);
    }
    return range;   // 跳过太多次还打不到东西：当作没有回波
  };

  /* 云台声呐：相位 → 相对车头的扫描角（±sweep 往复） */
  P._servoAngle = function () {
    var sweep = RL.MODULES.servoSonar.params.sweep;
    return sweep * Math.sin(this._servoA);
  };

  P.reset = function () {
    this.t = 0;
    this._servoA = 0;
    this._servoPrev = null;
    for (var k in this._filters) this._filters[k] = NaN;
    for (var m in this._miss) this._miss[m] = 0;
    this._pts = [];
    this.bumped = false;
    this._bumpCool = 0;
  };

  /* -------- 单条射线：带波束宽度，模拟声呐锥形波束 -------- */
  P._sonar = function (relAng) {
    var r = this.robot;
    // 7 条子射线铺满 ±0.35 rad（约 ±20°）：3 条时子射线之间相隔 16°，
    // 细柱子正好从缝里钻过去（第 3 关实测"读数 4 m 却撞上"就是这么来的）
    return this._fan(r.x, r.z, r.yaw + relAng, S.range, S.beamAngle * 1.25, 7, 0);
  };

  /* 漏检的"保持上一帧"逻辑（v2.4.0）：
   * 真实超声波丢一帧回波时，读数不会瞬间从 0.9 m 跳到 4 m 满量程 —— 它会停在
   * 上一帧附近晃一下。老版本直接吐满量程，控制器把"漏检"读成"前方一片开阔"，
   * 于是踩着油门撞上去。这里改成：先按上一帧的值顶住，再缓慢放远，
   * 连续漏检超过 HOLD_FRAMES 帧才真的认为"没有回波"。
   */
  var HOLD_FRAMES = 6;        // 约 50 ms（dt=1/120）
  var GHOST_LIMIT = 0.85;     // 上一帧比这个比例更近，就认为"跳满量程"是漏检
  var SERVO_MEMORY = 1.1;     // 云台声呐的扫描记忆：1.1 s 内扫过的点还算数

  P._ghost = function (key, val, range, isIr) {
    // 上一次明明看得见，这一次突然"一片开阔" —— 现实里这是漏检，不是墙塌了
    var prev = this._filters[key];
    if (isNaN(prev) || prev >= range * GHOST_LIMIT) return null;
    var miss = (this._miss[key] || 0) + 1;
    this._miss[key] = miss;
    if (miss > HOLD_FRAMES) return null;                  // 顶太久了，认了：前面真的空了
    var hold = prev + (range - prev) * 0.18;              // 每次往远处挪一点，不会永久记着墙
    hold += U.gauss() * (isIr ? 0 : S.noiseSonar * 0.5);
    hold = U.clamp(hold, S.minRange, range);
    this._filters[key] = hold;
    return isIr ? null : hold;                            // 红外干脆只报"有/没有"
  };

  P._post = function (val, key, isIr) {
    // 噪声 + 漏检 + 量程外
    var range = isIr ? S.irRange : S.range;
    if (val >= range - 1e-6 || Math.random() < S.dropout) {
      var g = this._ghost(key, val, range, isIr);
      if (g !== null) return g;
      // 量程外：只在红外里返回"无目标"，声呐返回满量程
      return isIr ? null : range;
    }
    this._miss[key] = 0;
    var noiseStd = isIr ? S.noiseIr : S.noiseSonar;
    // 距离越远噪声越大（真实传感器的特性）
    var scaled = noiseStd * (1 + val / range * 1.8);
    var v = val + U.gauss() * scaled;
    v = U.clamp(v, S.minRange, range);
    // 低通滤波（物理传感器的惯性），但保留一部分原始噪声
    var prev = this._filters[key];
    if (!isNaN(prev)) v = prev * 0.45 + v * 0.55;
    this._filters[key] = v;
    return v;
  };

  /* -------- 主更新 -------- */
  P.update = function (dt) {
    this.t += dt;
    var r = this.robot;
    var o = this._out;

    o.t = this.t;
    o.enc.l = r.odomL; o.enc.r = r.odomR;

    // 超声波：前 / 左前 / 右前 / 后（后向由顶部雷达或声呐补）
    if (this.hasSonar) {
      o.front = this._post(this._sonar(0), 'front', false);
      o.left = this._post(this._sonar(-Math.PI / 4), 'left', false);
      o.right = this._post(this._sonar(Math.PI / 4), 'right', false);
      o.rear = this._post(this._sonar(Math.PI), 'rear', false);
    } else {
      o.front = o.left = o.right = o.rear = null;
      this._filters.front = this._filters.left = this._filters.right = this._filters.rear = NaN;
    }

    // 红外：只有很近才有效
    if (this.hasIr) {
      var vL = this._irRaw(-0.32), vR = this._irRaw(0.32);
      o.irL = this._post(vL, 'irL', true);
      o.irR = this._post(vR, 'irR', true);
    } else { o.irL = null; o.irR = null; }

    // 机械碰撞开关：只有真的撞了才有信号
    if (this.hasBumper) {
      this._bumpCool -= dt;
      o.bumper = (r.collided && this._bumpCool <= 0);
      if (o.bumper) this._bumpCool = 0.35;
    } else o.bumper = false;

    // 激光雷达
    if (this.lidarActive) {
      this._scanLidar(dt);
      o.lidar = this.lidar;
    } else o.lidar = null;

    // IMU：航向 + 角速度
    if (this.hasImu) {
      o.imu = { gz: r.w + U.gauss() * 0.01, yaw: U.wrapAngle(r.yaw + U.gauss() * 0.006) };
    } else o.imu = null;

    /* ---- 扩展位模块：激光测距 / 云台声呐 / 高位毫米波 / 环阵 / UWB ---- */
    if (this.hasLaser) { this._scanLaser(dt); o.laser = this.laser; } else o.laser = null;
    if (this.hasServo) { this._scanServo(dt); }
    else { o.servo = null; o.servoMap = null; this._servoPrev = null; }
    if (this.hasRadarHigh) { this._scanRadar(dt); o.radar = this.radar; } else o.radar = null;
    if (this.hasRing) { this._scanRing(dt); o.ring = this.ring; } else o.ring = null;
    if (this.hasUwb) this._uwb(); else o.pose = null;

    // 扇区聚合（8 个方向的最小距离），让高阶算法不用自己扫 lidar
    o.sectors = this._sectors();

    return o;
  };

  /* 红外原始值（窄波束，不放噪声——噪声在 _post 里加） */
  P._irRaw = function (relAng) {
    var r = this.robot;
    var base = r.yaw + relAng;
    var best = S.irRange;
    for (var i = -1; i <= 1; i++) {
      var a = base + i * S.irFov * 0.5;
      var hit = this.world.raycast(r.x, r.z, Math.cos(a), Math.sin(a), S.irRange);
      if (hit.dist < best) best = hit.dist;
    }
    return best;
  };

  /* 激光雷达扫描：均匀分布在 360°，但前向分辨率更高 */
  P._scanLidar = function (dt) {
    var r = this.robot;
    var n = this.beamCount;
    var range = this.hasLidarTop ? RL.MODULES.lidarTop.params.range : RL.MODULES.lidar.params.range;
    // 雷达是旋转的，所以每帧只更新一部分（模拟扫描周期），但为了教学直观，这里全量更新
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2;
      var hit = this.world.raycast(r.x, r.z, Math.cos(r.yaw + a), Math.sin(r.yaw + a), range);
      var d = hit.dist;
      if (d < range - 1e-6) d += U.gauss() * 0.006;
      else d = range;
      this.lidar[i].a = U.wrapAngle(a);
      this.lidar[i].d = d;
    }
  };

  /* ================= 1.8.0 新增模块的扫描器 =================
   * 三个扫描器都只在装了对应模块时被调用，没装零开销。
   * 共同的坑：_cast 的 maxBelowH 不能取模块的安装高度本身。架子在 0.55 m 高，
   * 不代表"0.54 m 的东西看不见"——真实的波束有垂直张角。这里统一取 0.8 倍，
   * 于是毫米波（0.55 → 0.44）刚好漏掉锥桶 0.42 m、又能看见矮墙 0.50 m，
   * 对比实验的界线非常干净。
   */

  /* 扫描器的漏检：这一束按上一帧的读数顶住，不吐"满量程"（理由见 _ghost） */
  P._beamMiss = function (beam, range, noise) {
    var miss = (beam.miss || 0) + 1;
    beam.miss = miss;
    if (miss <= HOLD_FRAMES && beam.d > S.minRange && beam.d < range * 0.999) {
      var hold = beam.d + U.gauss() * noise * 0.5;
      hold = U.clamp(hold, S.minRange, range);
      beam.d = hold;
      return hold;
    }
    beam.d = range;
    return range;
  };

  /* 一条"有波束宽度"的射线：在 ±half 之间均匀打 n 条子射线取最小。
   * 真实超声波/环阵的波束有几十度宽；用一条无限细的射线去模拟，会漏掉落在
   * 两条波束之间的柱子 —— 这正是"装了环阵还蹭墙"的一个来源。 */
  P._fan = function (x, z, ang, range, half, n, maxBelowH) {
    if (n <= 1 || !(half > 0)) return this._cast(x, z, ang, range, maxBelowH);
    var best = range;
    for (var i = 0; i < n; i++) {
      var t = (i / (n - 1)) * 2 - 1;      // -1 .. 1
      var d = this._cast(x, z, ang + t * half, range, maxBelowH);
      if (d < best) best = d;
    }
    return best;
  };

  /** 激光测距仪：正前方 3 条极窄的束（±1.7°），量程 20 m，几乎不丢帧、噪声毫米级 */
  P._scanLaser = function (dt) {
    var r = this.robot;
    var M = RL.MODULES.laserRange.params;
    var n = this.laser.length;
    var half = M.fov;
    var maxBelowH = M.mountH * 0.80;
    for (var i = 0; i < n; i++) {
      var rel = (n <= 1) ? 0 : (-half + 2 * half * (i / (n - 1)));
      var d;
      if (M.dropout > 0 && Math.random() < M.dropout) {
        d = this._beamMiss(this.laser[i], M.range, M.noise);   // 漏检：顶住上一帧
      } else {
        this.laser[i].miss = 0;
        d = this._cast(r.x, r.z, r.yaw + rel, M.range, maxBelowH);
        if (d < M.range - 1e-6) {
          d += U.gauss() * M.noise * (1 + d / M.range * 0.5);
          if (d < 0.05) d = 0.05;
        } else d = M.range;
      }
      this.laser[i].a = U.wrapAngle(rel);
      this.laser[i].d = d;
    }
  };

  /**
   * 超声波环阵：8 个方向各一条粗束，量程只有 2.6 m、噪声大、偶尔漏检。
   * 与激光测距仪正好相反 —— 广而不远。
   */
  P._scanRing = function (dt) {
    var r = this.robot;
    var M = RL.MODULES.sonarRing.params;
    var n = this.ring.length;
    var maxBelowH = M.mountH * 0.80;
    /* 波束张角：8 束铺满 360°，每束间隔 45°。半角必须 ≥ 22.5°（π/n）才能让
     * 相邻波束首尾相接 —— 老版本用细射线，20° 斜方向的柱子正好从两条波束
     * 中间穿过去（第 3 关实测"读数 2.6 m 一片开阔，然后就撞了"）。 */
    var half = Math.PI / n;
    for (var i = 0; i < n; i++) {
      var rel = (i / n) * Math.PI * 2;
      var d;
      if (M.dropout > 0 && Math.random() < M.dropout) {
        d = this._beamMiss(this.ring[i], M.range, M.noise);    // 漏检：顶住上一帧
      } else {
        this.ring[i].miss = 0;
        d = this._fan(r.x, r.z, r.yaw + rel, M.range, half, 7, maxBelowH);
        if (d < M.range - 1e-6) {
          d += U.gauss() * M.noise * (1 + d / M.range * 1.6);
          d = U.clamp(d, S.minRange, M.range);
        } else d = M.range;
      }
      this.ring[i].a = U.wrapAngle(rel);
      this.ring[i].d = d;
    }
  };

  /** 云台声呐：单束，左右 ±sweep 往复扫描；扫过的点会记在扫描记忆里 */
  P._scanServo = function (dt) {
    var r = this.robot;
    var M = RL.MODULES.servoSonar.params;
    this._servoA += M.rate * Math.PI * 2 * dt;
    if (this._servoA > 1e6) this._servoA -= 1e6;
    var rel = this._servoAngle();
    var maxBelowH = M.mountH * 0.80;
    var d = this._cast(r.x, r.z, r.yaw + rel, M.range, maxBelowH);
    var v;
    if (d < M.range - 1e-6) {
      v = d + U.gauss() * M.noise * (1 + d / M.range);
      v = U.clamp(v, S.minRange, M.range);
      if (this._servoPrev !== null && isFinite(this._servoPrev)) v = this._servoPrev * 0.40 + v * 0.60;
    } else {
      v = M.range;
    }
    this._servoPrev = v;
    this._servo.ang = rel;
    this._servo.d = v;
    this._out.servo = this._servo;

    /* ---- 扫描记忆 ----------------------------------------------------
     * 云台 1.5 Hz 往复扫 ±0.6 rad，单帧只测一个方向。如果只把"当前这一束"
     * 交给决策，那么云台转到边上时正前方就是"没有数据"= 满量程，车会全速
     * 冲出去；真机操作员的用法是"记住刚才扫到的东西"，所以要做记忆。
     *
     * v2.4.0 修正：记忆必须记在**世界坐标**里。以前存的是"相对车头的角度"，
     * 车一原地转，这些读数跟着车一起转 —— 明明早就转到别的方向了，正前方
     * 还挂着一个 1.1 秒前的旧读数，于是"前面一直有墙"，车原地转圈转到 90 秒
     * 结束（实测：第 6 关只装云台声呐，0 次碰撞、0 进展、原地转了 60 秒）。
     * 现在记的是回波点的世界坐标 (x,z)，读的时候再按"当前车头朝向"换算成
     * 相对角度：车一转，这些点自然就转到别的方向上去了，跟真机一样。    */
    var MB = M.range;
    if (d < MB - 1e-6) {
      /* 把回波点换算成世界坐标存起来 */
      var hx = r.x + Math.cos(r.yaw + rel) * v;
      var hz = r.z + Math.sin(r.yaw + rel) * v;
      this._pts.push({ x: hx, z: hz, age: 0 });
      if (this._pts.length > 96) this._pts.shift();   // 只留最近 96 个点
    }
    /* 老化 + 丢弃过期点 */
    var kept = [];
    for (var k = 0; k < this._pts.length; k++) {
      var pt = this._pts[k];
      pt.age += dt;
      if (pt.age <= SERVO_MEMORY) kept.push(pt);
    }
    this._pts = kept;

    /* 按当前车头朝向，把记着的点归到 12 个角仓里（每仓取最近的点） */
    var NB = this._sweepN;
    var half = M.sweep;
    var binW = (half * 2) / NB;
    var grid = new Array(NB);
    for (var j = 0; j < NB; j++) grid[j] = null;
    for (var q = 0; q < kept.length; q++) {
      var pp = kept[q];
      var ddx = pp.x - r.x, ddz = pp.z - r.z;
      var dd = Math.sqrt(ddx * ddx + ddz * ddz);
      if (dd < S.minRange || dd > MB) continue;
      var arel = U.wrapAngle(Math.atan2(ddz, ddx) - r.yaw);
      if (arel < -half || arel > half) continue;    // 已经转到视野外
      var bi = U.clamp(Math.floor((arel + half) / binW), 0, NB - 1);
      if (grid[bi] === null || dd < grid[bi]) grid[bi] = dd;
    }
    var map = [];
    for (var m = 0; m < NB; m++) {
      if (grid[m] !== null) map.push({ a: (m + 0.5) * binW - half, d: grid[m] });
    }
    this._out.servoMap = map.length ? map : null;
  };

  /** 高位毫米波：±25° 内 5 条粗束，量程 8 m，会漏掉矮障碍、且偶发丢帧 */
  P._scanRadar = function (dt) {
    var r = this.robot;
    var M = RL.MODULES.radarHigh.params;
    var n = this.radar.length;
    var half = M.fov;
    var maxBelowH = M.mountH * 0.80;
    for (var i = 0; i < n; i++) {
      var rel = (n <= 1) ? 0 : (-half + 2 * half * (i / (n - 1)));
      var d;
      if (M.dropout > 0 && Math.random() < M.dropout) {
        d = this._beamMiss(this.radar[i], M.range, M.noise);   // 丢帧：顶住上一帧
      } else {
        this.radar[i].miss = 0;
        d = this._cast(r.x, r.z, r.yaw + rel, M.range, maxBelowH);
        if (d < M.range - 1e-6) {
          d += U.gauss() * M.noise * (1 + d / M.range);
          if (d < 0.10) d = 0.10;
        } else d = M.range;
      }
      this.radar[i].a = U.wrapAngle(rel);
      this.radar[i].d = d;
    }
  };

  /** UWB 室内定位：直接给绝对坐标，误差 σ、偶发丢帧（此时 pose 为 null） */
  P._uwb = function () {
    var r = this.robot;
    var M = RL.MODULES.uwb.params;
    if (M.dropout > 0 && Math.random() < M.dropout) { this._out.pose = null; return; }
    this._pose.x = r.x + U.gauss() * M.sigma;
    this._pose.z = r.z + U.gauss() * M.sigma;
    this._out.pose = this._pose;
  };

  /* 8 扇区最小值：0=正前，顺时针每 45°。
   *
   * v2.4.0 修正：这里以前不管装没装传感器，都会额外打 8×3 条平面射线，
   * 于是"把传感器全卸掉"的机器人照样有一套完美 360° 测距（4 m，无噪声无漏检），
   * 在感知层里正好把前后左右全补齐 —— 学生卸掉传感器，车还是一次不撞地开到终点。
   * 现在只做汇总：装了环阵就抄环阵的八向读数，装了激光雷达就把它已有的射线
   * 分到 8 个桶里，什么都没装就返回 null（让上层老老实实变成瞎子）。
   */
  P._sectors = function () {
    var n = 8;

    /* 环阵：八个方向本来就是一圈，直接抄过来（量程 2.6 m、有噪声、会漏检） */
    if (this.hasRing && this.ring.length === n) {
      var ring = new Array(n);
      for (var k = 0; k < n; k++) ring[k] = this.ring[k].d;
      return ring;
    }

    /* 激光雷达 / 顶置雷达：把已经打出来的射线分桶，不额外发射任何射线 */
    var beams = this.lidarActive ? this.lidar : null;
    if (!beams || !beams.length) return null;

    var range = this.hasLidarTop ? RL.MODULES.lidarTop.params.range : RL.MODULES.lidar.params.range;
    var out = new Array(n);
    for (var s = 0; s < n; s++) out[s] = range;
    for (var i = 0; i < beams.length; i++) {
      var b = beams[i];
      if (!b || !isFinite(b.d)) continue;
      var a = b.a;
      if (a < 0) a += Math.PI * 2;
      var idx = Math.round(a / (Math.PI / 4)) % n;
      if (b.d < out[idx]) out[idx] = b.d;
    }
    return out;
  };

  /* -------- 诊断用：一条"完美"射线，用于画可视化的射线束 -------- */
  P.probeRay = function (relAng, maxDist) {
    var r = this.robot;
    var a = r.yaw + relAng;
    var m = maxDist || S.range;
    return this.world.raycast(r.x, r.z, Math.cos(a), Math.sin(a), m);
  };

  P.read = function () { return this._out; };

})(typeof window !== 'undefined' ? window : this);
