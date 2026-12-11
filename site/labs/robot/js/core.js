/* =============================================================
 * robot-lab / js/core.js
 * 配置、工具、事件总线、模块目录、本地存储、程序纹理工厂
 * 全局命名空间：window.RL
 * ============================================================= */
(function (global) {
  'use strict';

  var RL = global.RL = global.RL || {};

  /* ---------------- 工具 ---------------- */
  var util = RL.util = {
    clamp: function (v, a, b) { return v < a ? a : (v > b ? b : v); },
    lerp: function (a, b, t) { return a + (b - a) * t; },
    /** 指数平滑，与帧率无关 */
    damp: function (a, b, lambda, dt) { return b + (a - b) * Math.exp(-lambda * dt); },
    /** 归一到 (-PI, PI] */
    wrapAngle: function (a) {
      a = (a + Math.PI) % (Math.PI * 2);
      if (a < 0) a += Math.PI * 2;
      return a - Math.PI;
    },
    /** b - a 的最短角差 */
    angDiff: function (a, b) { return util.wrapAngle(b - a); },
    fmt: function (n, digits) {
      if (typeof n !== 'number' || !isFinite(n)) return '--';
      var d = (digits === undefined) ? 2 : digits;
      // 去掉 "-0.00"：轮速在 0 附近抖动时读数会显示负零，学生以为是 bug
      if (Math.abs(n) < Math.pow(10, -d) / 2) n = 0;
      return n.toFixed(d);
    },
    rand: function (a, b) { return a + Math.random() * (b - a); },
    /** 标准正态，Marsaglia 极坐标法 */
    gauss: function () {
      if (util._gs !== undefined) { var g = util._gs; util._gs = undefined; return g; }
      var u, v, s;
      do {
        u = Math.random() * 2 - 1;
        v = Math.random() * 2 - 1;
        s = u * u + v * v;
      } while (s >= 1 || s === 0);
      var m = Math.sqrt(-2 * Math.log(s) / s);
      util._gs = v * m;
      return u * m;
    },
    uid: (function () { var i = 0; return function () { return 'u' + (++i); }; })(),
    /* v2.4.0：gauss() 用 Box–Muller 成对出数，会缓存第二颗（util._gs）。
     * 这个缓存在整页生命周期里一直留着 —— 于是"两次相同的随机种子"其实
     * 落在随机序列的不同位置上：验收脚本里换个跑法，同一套参数就会得出
     * 不同数字，回头再也没法判断是不是改坏了。
     * 要复现实验（tools/sim.cjs 就是这么用的），播种之后必须调一下它。 */
    resetNoise: function () { util._gs = undefined; },
    deg: function (r) { return r * 180 / Math.PI; },
    rad: function (d) { return d * Math.PI / 180; }
  };

  /* ---------------- 事件总线 ---------------- */
  RL.Emitter = function Emitter() { this._h = {}; };
  RL.Emitter.prototype.on = function (evt, fn) {
    (this._h[evt] || (this._h[evt] = [])).push(fn);
    return this;
  };
  RL.Emitter.prototype.off = function (evt, fn) {
    var a = this._h[evt];
    if (!a) return this;
    if (!fn) { delete this._h[evt]; return this; }
    var i = a.indexOf(fn);
    if (i >= 0) a.splice(i, 1);
    return this;
  };
  RL.Emitter.prototype.emit = function (evt, payload) {
    var a = this._h[evt];
    if (a) for (var i = 0; i < a.length; i++) {
      try { a[i](payload); } catch (e) { console.error('[emit ' + evt + ']', e); }
    }
    var w = this._h['*'];
    if (w) for (var j = 0; j < w.length; j++) {
      try { w[j](evt, payload); } catch (e2) { console.error('[emit *]', e2); }
    }
    return this;
  };

  /* ---------------- 配置 ---------------- */
  var C = RL.CONFIG = {
    /** 机器人物理参数 */
    robot: {
      radius: 0.19,          // 碰撞半径 m
      halfWidth: 0.19,
      halfLength: 0.22,
      mass: 1.8,             // kg
      maxSpeed: 0.62,        // m/s  前进
      maxReverse: 0.28,      // m/s  后退
      maxOmega: 2.6,         // rad/s
      accel: 1.9,            // m/s^2 线加速度上限
      angAccel: 7.5,         // rad/s^2
      wheelRadius: 0.055,
      wheelBase: 0.30,       // 左右轮距
      batteryFull: 100,
      /* 电量消耗率（v2.3 新增）。
       * 原来的公式里硬编码了 0.02，跑完一整关电量几乎不动（1~2%），
       * 所以"电量"是个看不见的数。现在按每秒百分比算：
       *   baseRate = (0.08 + 速度×0.40 + 转向×0.08) × batteryRate
       * 再乘「轮组系数 × 地面系数」。差速在硬地上全速跑 40 秒约掉 20%，
       * 碎石上约 26%；履带 ×1.45、竞速 ×0.82 —— 遥测里一眼能看出差别。 */
      batteryRate: 1.5
    },
    /** 传感器 */
    sensor: {
      range: 4.0,            // 声呐/激光最大量程 m
      minRange: 0.06,
      beamAngle: 0.28,       // 单束声呐半角（用于多射线平均）
      irRange: 0.32,         // 红外短距
      irFov: 0.6,
      lidarBeams: 90,
      lidarRange: 5.5,
      noiseSonar: 0.012,     // 高斯噪声 std m
      noiseIr: 0.008,
      dropout: 0.004,        // 随机漏检概率
      raySpeckle: 0.0
    },
    /** 仿真 */
    sim: {
      dt: 1 / 120,           // 物理步长
      maxSubSteps: 6,
      speed: 1,              // 时间倍率
      collideBounce: 0.35,   // 碰撞后速度衰减
      wheelSlip: 0.03
    },
    /** 渲染（2D Canvas） */
    render: {
      /* 2D 版跟 3D 版的成本结构完全不同，所以档位参数也重新定过。
       * 3D 版的瓶颈是填充率与阴影（降 pixelRatio 收益最大）；
       * 2D Canvas 版的瓶颈是「每帧重绘多少矢量图元」以及「像素缓存盘」。
       *   · 场景是静态的（墙和箱子不会动），所以整张地图预先画进一张
       *     offscreen canvas，每帧只 blit 一次 —— 这是 2D 版最大的性能来源。
       *   · 真正每帧要重画的是：机器人、目标光柱脉动、传感器扇形/雷达束。
       *   · 雷达 90 条线在小画布上是实打实的 90 次 stroke，低档直接不画束、
       *     只画扇区轮廓，能省下大部分时间。
       * 下面这些值是我在 2D 版上按"能看/最省"两个极端定的，不是抄 3D 版的。 */
      cameraFov: 52,          // 保留字段，2D 版不用
      camFollowLerp: 4.2,     // 相机跟随速度（与 3D 版同一手感）

      /* 默认就给学生机最省的一档：学校机房显卡普遍一般，而且这一版
     * 已经不需要靠高分辨率撑画面了。想看得漂亮，顶栏「画质」里手动调高即可。 */
    quality: 'low',          // 'auto' | 'high' | 'medium' | 'low'
      qualityTiers: {
        /* pixelRatioCap：2D 版同样有效——画布分辨率是 CSS 像素的多少倍。
         * 高 DPI 屏上 cap=2 会画 4 倍像素，而 2D Canvas 的 fill 是纯 CPU 活，
         * 所以低档压到 1.0。
         * grid：地砖网格线的密度除数（1=正常，2=隔一条画，4=不画）
         * lidarBeams：雷达可视化画多少条（实际传感器束数不受影响！）
         * shadows：画不画机器人投影与箱子的落影
         * blur：面板毛玻璃 backdrop-filter
         * pipFps：右侧「传感器视野」小窗的刷新率
         * uiEvery：每多少帧刷新一次 DOM 面板 */
        high:   { pixelRatioCap: 2.00, shadows: true,  blur: true,  pipFps: 30, uiEvery: 3, grid: 1, lidarBeams: 90 },
        medium: { pixelRatioCap: 1.50, shadows: true,  blur: true,  pipFps: 15, uiEvery: 4, grid: 2, lidarBeams: 45 },
        low:    { pixelRatioCap: 1.00, shadows: false, blur: false, pipFps: 8,  uiEvery: 6, grid: 4, lidarBeams: 0 }
      }
    },
    /** 学习 */
    learn: {
      alpha: 0.25,
      gamma: 0.98,          // 按"一次决策"打折（QBrain 的决策间隔约 0.5s）
      eps: 0.35,
      epsMin: 0.02,
      epsDecay: 0.985,
      rewardGoal: 120,
      rewardCollision: -22,
      rewardStep: -0.05,     // 每秒（不是每步）的生存代价，learning.js 里按 dt 缩放
      rewardApproach: 1.6,   // 靠近目标的正奖励系数
      // 单局步数上限。1/120s 的物理步下，走完第 1 关 12m 需要约 2670 步（0.45m/s）；
      // 原来设 900 步 = 7.5 秒 = 只走了 3.4m 就被强制判负。
      // 改成 3600 后看着"够了"，其实只剩 11% 的余量 —— 机器人稍微绕一下、
      // 转个向就撞线超时，于是**同样的配置三次训练，一次也学不出来、另外两次是 0%**。
      // 实测 6000 步（50 秒）之后，学习曲线在 6/6 次重复里都稳定地从 0 爬到 1.0。
      // 结论：回合一超时，"本来要成功的那一局"就永远记不到正反馈，
      // 这不是算法问题，是**时间预算给得太紧**。
      episodeMaxSteps: 6000,
      maxEpisodes: 400
    }
  };

  /* ---------------- 模块目录 ----------------
   * slot: front（前部扩展位）/ top（顶部扩展位）/ drive（驱动轮组）
   * 每个模块给出对学生可读的说明与对传感器的影响，sensors.js 依此装配。
   */
  var MODULES = RL.MODULES = {
    /* 前部：仅能装一个 */
    'none': {
      id: 'none', name: '空置', short: '空置', slot: 'front', mass: 0,
      desc: '扩展位留空。前部留空时机器人只能靠碰撞学习；顶部留空时没有任何附加传感器。',
      params: {}
    },
    'ultrasonic': {
      id: 'ultrasonic', name: '超声波测距 ×2', short: '超声波', slot: 'front', mass: 0.05,
      desc: '前向 + 左右斜向的声呐，量程 4 m。能测出"前面有多远"，但看不到细节，是最经典的避障传感器。',
      params: { fov: 0.35, range: 4.0 }
    },
    'ir': {
      id: 'ir', name: '红外接近 ×2', short: '红外', slot: 'front', mass: 0.03,
      desc: '短距红外（< 0.32 m）。只在很近时报警，适合"贴墙跟随"和精确定位停靠，远距离无效。',
      params: { range: 0.32 }
    },
    'lidar': {
      id: 'lidar', name: '2D 激光雷达', short: '激光雷达', slot: 'front', mass: 0.09,
      desc: '90 束 2D 激光，量程 5.5 m，可绘制平面地图。信息最丰富、也最贵最重。',
      params: { beams: 90, range: 5.5 }
    },
    'bumper': {
      id: 'bumper', name: '机械碰撞开关', short: '碰撞开关', slot: 'front', mass: 0.02,
      desc: '没有前瞻能力，只有真的撞上才触发。用来演示"为什么需要传感器"。',
      params: {}
    },
    'laserRange': {
      id: 'laserRange', name: '激光测距仪', short: '激光测距', slot: 'front', mass: 0.03,
      desc: '单点激光测距：量程 20 m、精度毫米级，但只测正前方一条线（±1.7°）。' +
        '"用视野换量程"的极端例子 —— 它看得最远，也最容易什么都没看到。',
      params: { fov: 0.03, beams: 3, range: 20.0, mountH: 0.25, noise: 0.004, dropout: 0.002 }
    },
    'servoSonar': {
      id: 'servoSonar', name: '云台声呐（扫描）', short: '云台声呐', slot: 'front', mass: 0.06,
      desc: '一颗声呐装在舵机上，左右 ±35° 来回扫，1.5 圈/秒。它只有一个波束，' +
        '"看到"和"扫回来"之间隔着一小段时间 —— 车越快，这份延迟越致命。',
      params: { sweep: 0.60, rate: 1.5, range: 5.0, mountH: 0.28, noise: 0.012, dropout: 0 }
    },

    /* 顶部：仅能装一个 */
    'lidarTop': {
      id: 'lidarTop', name: '顶部雷达（俯视）', short: '顶视雷达', slot: 'top', mass: 0.06,
      desc: '架高后的 360° 雷达，视野更干净，能同时规划前后。',
      params: { beams: 120, range: 5.0 }
    },
    'sonarRing': {
      id: 'sonarRing', name: '超声波环阵', short: '环阵', slot: 'top', mass: 0.06,
      desc: '八个超声探头贴成一圈，同时看八个方向；但量程只有 2.6 m、噪声也大。' +
        '广而不远：判断"哪边更近"很好用，想测准距离就不行。',
      params: { range: 2.6, mountH: 0.15, beams: 8, noise: 0.02, dropout: 0.03 }
    },
    'imu': {
      id: 'imu', name: '九轴 IMU', short: 'IMU', slot: 'top', mass: 0.02,
      desc: '提供航向角与角速度。轮式里程计会漂移，IMU 能显著改善直行稳定性。',
      params: {}
    },
    'batteryHot': {
      id: 'batteryHot', name: '大容量电池', short: '大电池', slot: 'top', mass: 0.12,
      desc: '续航 ×2.2，但重量增加会降低加速度并让转向变慢。',
      params: { batteryScale: 2.2, accelScale: 0.82 }
    },
    'radarHigh': {
      id: 'radarHigh', name: '高位毫米波雷达', short: '毫米波', slot: 'top', mass: 0.05,
      desc: '架在 0.55 m 高的桅杆上，量程 8 m —— 但它只看得到"0.44 m 以上"的东西。' +
        '托盘（0.14 m）、锥桶（0.42 m）会从画面上消失，矮墙（0.50 m）才出现。' +
        '传感器看到的从来不是整个世界，而是某个高度的一个切片。',
      params: { fov: 0.44, beams: 5, range: 8.0, mountH: 0.55, noise: 0.05, dropout: 0.08 }
    },
    'uwb': {
      id: 'uwb', name: 'UWB 室内定位', short: 'UWB', slot: 'top', mass: 0.03,
      desc: '靠墙上的基站直接测出"我在场地的哪个坐标"，误差约 4 cm，但每二十次会有一次丢失。' +
        '它不告诉你前面有没有障碍 —— 它告诉你"你在哪"，这是里程计做不到的事。',
      params: { sigma: 0.04, dropout: 0.05 }
    },

    /* 驱动：仅能装一个
     * ---------------------------------------------------------------
     * 除了运动学（maxSpeed/maxOmega/slip），v2.3 给每种驱动加了三个
     * 和「地面」有关的字段，它们是这一版的核心：
     *   drain        耗电倍率。同样的动作，履带就是比竞速轮费电。
     *   rough        越野能力 0~1：地形减速里，"路面变软变糙"这一部分
     *                它能吸收掉多少。四驱越野 0.80 几乎不吃亏，竞速窄轮 0.05。
     *   slipTol      抓地补偿 0~1：地形附加打滑能抵消多少。履带压得实，
     *                碎石上也基本不打滑；竞速窄轮一进碎石就开始乱飘。
     *   turnInPlace  能不能原地转。阿克曼转向必须"走着才能转"，
     *                这是它和差速轮最本质的区别。
     * --------------------------------------------------------------- */
    'diff': {
      id: 'diff', name: '差速轮组（标准）', short: '差速', slot: 'drive', mass: 0.0,
      desc: '左右两轮独立驱动的经典方案，能原地转向。平衡、好控制。' +
        '地形不平时表现一般：碎石会让它明显变慢、开始偏。',
      params: {
        maxSpeed: 0.62, maxOmega: 2.6, slip: 0.03,
        drain: 1.00, rough: 0.20, slipTol: 0.30, turnInPlace: true
      }
    },
    'omni': {
      id: 'omni', name: '麦克纳姆轮（全向）', short: '麦克纳姆', slot: 'drive', mass: 0.04,
      desc: '可以横向平移！角度控制更灵活，但轮子打滑更明显，里程计精度下降。' +
        '四十五度滚子最怕粗地面：碎石、草皮上会额外耗电也更容易飘。',
      params: {
        maxSpeed: 0.55, maxOmega: 3.1, slip: 0.12, holonomic: true,
        drain: 1.30, rough: 0.15, slipTol: 0.10, turnInPlace: true
      }
    },
    'bigwheel': {
      id: 'bigwheel', name: '大轮高底盘', short: '大轮', slot: 'drive', mass: 0.06,
      desc: '轮径大，越障能力强，速度更快，但转向半径大、转弯笨重。' +
        '轮子大＝滚过小坑小坎更省力，所以在碎石和草皮上比差速从容。',
      params: {
        maxSpeed: 0.78, maxOmega: 1.7, slip: 0.05,
        drain: 0.95, rough: 0.55, slipTol: 0.45, turnInPlace: true
      }
    },
    'tracked': {
      id: 'tracked', name: '履带轮组', short: '履带', slot: 'drive', mass: 0.10,
      desc: '两条履带压在地上，几乎不打滑（0.008），原地转向比差速还快；' +
        '代价是慢（0.45 m/s）、重，而且最费电（×1.45）。' +
        '烂地上它稳得离谱——抓地补偿把碎石打滑抹掉了大半。',
      params: {
        maxSpeed: 0.45, maxOmega: 3.4, slip: 0.008,
        drain: 1.45, rough: 0.45, slipTol: 0.55, turnInPlace: true
      }
    },
    'fourWheel': {
      id: 'fourWheel', name: '四驱越野轮组', short: '四驱', slot: 'drive', mass: 0.09,
      desc: '四个带花纹的越野轮，前后一起出力。平地不如差速轻快（0.66 m/s），' +
        '但越野能力 0.80：碎石和草皮只让它掉一点速，几乎不打滑。' +
        '结论很直接——跑烂地选它，跑平地它白费电。',
      params: {
        maxSpeed: 0.66, maxOmega: 2.2, slip: 0.025,
        drain: 1.15, rough: 0.80, slipTol: 0.65, turnInPlace: true
      }
    },
    'ackermann': {
      id: 'ackermann', name: '阿克曼转向（前轮转向）', short: '阿克曼', slot: 'drive', mass: 0.06,
      desc: '像汽车一样靠前轮打方向，跑得直、高速稳（0.74 m/s），' +
        '但它不能原地转——必须先动起来才能拐弯，最小转弯半径也大。' +
        '在地形实验那关走廊尽头要掉头时，你会很想念差速轮。',
      params: {
        maxSpeed: 0.74, maxOmega: 1.25, slip: 0.02,
        drain: 1.05, rough: 0.40, slipTol: 0.40, turnInPlace: false
      }
    },
    'slick': {
      id: 'slick', name: '竞速窄轮', short: '竞速', slot: 'drive', mass: 0.02,
      desc: '又窄又硬的光头轮：平地最快（0.95 m/s）、最省电（×0.82），' +
        '是刷时间纪录的首选。但越野能力只有 0.05、抓地补偿为 0 ——' +
        '一进碎石就掉到 0.6 出头还到处飘。典型的"偏科生"。',
      params: {
        maxSpeed: 0.95, maxOmega: 3.0, slip: 0.05,
        drain: 0.82, rough: 0.05, slipTol: 0.00, turnInPlace: true
      }
    }
  };

  var MODULES_BY_SLOT = RL.MODULES_BY_SLOT = { front: [], top: [], drive: [] };
  for (var k in MODULES) if (MODULES.hasOwnProperty(k)) {
    MODULES_BY_SLOT[MODULES[k].slot].push(k);
  }
  /* 'none'（空置）在 MODULES 里登记在 front 槽，但"什么都不装"对顶部槽同样有意义：
   * 学生要做"装了雷达 vs 什么都没装"的对比实验，必须有办法把顶部模块拆下来。
   * 驱动槽不放空置 —— 没轮子的机器人没法做任何实验。 */
  if (MODULES_BY_SLOT.top.indexOf('none') < 0) MODULES_BY_SLOT.top.unshift('none');

  /** 默认装配 */
  RL.DEFAULT_MODULES = { front: 'ultrasonic', top: 'none', drive: 'diff' };

  /* 由模块计算最终机器人参数（重量、速度、续航等） */
  RL.computeRobotParams = function (modules) {
    var p = JSON.parse(JSON.stringify(C.robot));
    var mass = C.robot.mass;
    p.batteryScale = 1; p.accelScale = 1; p.slip = C.sim.wheelSlip; p.holonomic = false;
    /* v2.3：驱动与地形配合相关。默认值等于"没有地形效果"，老关卡零变化。 */
    p.drain = 1; p.rough = 0.2; p.slipTol = 0.3; p.turnInPlace = true;
    for (var slot in modules) if (modules.hasOwnProperty(slot)) {
      var m = MODULES[modules[slot]];
      if (!m) continue;
      mass += (m.mass || 0);
      var q = m.params || {};
      if (q.maxSpeed) p.maxSpeed = q.maxSpeed;
      if (q.maxOmega) p.maxOmega = q.maxOmega;
      if (q.slip !== undefined) p.slip = q.slip;
      if (q.holonomic) p.holonomic = true;
      if (q.batteryScale) p.batteryScale *= q.batteryScale;
      if (q.accelScale) p.accelScale *= q.accelScale;
      if (q.drain) p.drain = q.drain;
      if (q.rough !== undefined) p.rough = q.rough;
      if (q.slipTol !== undefined) p.slipTol = q.slipTol;
      if (q.turnInPlace === false) p.turnInPlace = false;
    }
    p.mass = mass;
    // 重的东西加速慢
    var mf = Math.pow(C.robot.mass / mass, 0.8);
    p.accel *= mf * p.accelScale;
    p.angAccel *= 0.6 + 0.4 * mf;
    return p;
  };

  /* ---------------- 存储（file:// 下 localStorage 可能被禁） ---------------- */
  var memStore = {};
  var lsOK = (function () {
    try { global.localStorage.setItem('__rl_t', '1'); global.localStorage.removeItem('__rl_t'); return true; }
    catch (e) { return false; }
  })();
  RL.Storage = {
    ok: lsOK,
    get: function (key, fallback) {
      try {
        var raw = lsOK ? global.localStorage.getItem('rl:' + key) : memStore[key];
        if (raw === null || raw === undefined) return fallback;
        return JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try {
        var raw = JSON.stringify(value);
        if (lsOK) global.localStorage.setItem('rl:' + key, raw);
        else memStore[key] = raw;
        return true;
      } catch (e) { return false; }
    },
    remove: function (key) {
      try {
        if (lsOK) global.localStorage.removeItem('rl:' + key);
        else delete memStore[key];
      } catch (e) {}
    }
  };

  /* ---------------- 程序纹理工厂 ----------------
   * 2D 版没有 THREE，所以这里直接返回 canvas 本身。
   * 保留同名函数是为了让 world2d/robot2d 的代码结构跟 3D 版一致，
   * 也方便以后有人把 3D 版的地砖/轮胎绘制逻辑照搬过来。
   * 调用方拿到的是 canvas，用 ctx.drawImage 贴到主画布上。
   */
  RL.makePatternCanvas = function (w, h, drawFn) {
    var cv = global.document.createElement('canvas');
    cv.width = w; cv.height = h;
    var ctx = cv.getContext('2d');
    drawFn(ctx, w, h);
    return cv;
  };

  /* 保留旧名字做别名。3D 版里它返回 THREE.CanvasTexture，
   * 2D 版返回 canvas——两者都支持被当作图片源用，语义够接近。 */
  RL.saveCanvasTexture = RL.makePatternCanvas;

  /* ---------------- 画质档位 ----------------
   * 为什么需要它：机房里老机器的显卡跑不动 1.75 倍像素比的填充率。
   * 实测（见 CONFIG.render.qualityTiers 的注释）瓶颈几乎全在像素填充与阴影，
   * 物理仿真只占 0.04ms，完全不是问题。所以降档只动渲染，绝不动物理——
   * 学生看到的运动、传感器读数、学习结果都和高端机一模一样，
   * 只是画面少一点分辨率/阴影。这一点很重要：不能因为降档让实验结果变掉。
   */
  RL.Quality = (function () {
    var Q = new RL.Emitter();
    Q.tier = 'high';
    Q.auto = true;

    /* 硬件探测：优先问显卡，其次看核数。
     * 软件光栅化（SwiftShader / llvmpipe / Basic Render）一律最低档——
     * 这类环境（虚拟机、远程桌面、没装驱动的机房）是学生卡顿的头号原因。 */
    Q.detect = function (renderer) {
      var soft = false, gpu = '';
      try {
        var gl = renderer && renderer.getContext && renderer.getContext();
        if (gl) {
          var dbg = gl.getExtension('WEBGL_debug_renderer_info');
          gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
          if (/swiftshader|llvmpipe|software|basic render|mesa offscreen/i.test(gpu)) soft = true;
        }
      } catch (e) { }

      var cores = global.navigator ? (global.navigator.hardwareConcurrency || 0) : 0;
      var mem = global.navigator ? (global.navigator.deviceMemory || 0) : 0;

      var tier = 'high';
      if (soft) tier = 'low';
      else if (cores && cores <= 2) tier = 'low';
      else if (mem && mem <= 2) tier = 'low';
      else if (cores && cores <= 4) tier = 'medium';

      Q.gpu = gpu;
      Q.cores = cores;
      Q.software = soft;
      return tier;
    };

    /** 设定档位并广播。'auto' 表示按硬件探测结果走。 */
    Q.set = function (tier, silent) {
      var C = RL.CONFIG.render;
      Q.auto = (tier === 'auto');
      if (Q.auto) tier = Q._detected || Q.detect(RL.App && RL.App.renderer);
      if (!C.qualityTiers[tier]) tier = 'high';
      var changed = (Q.tier !== tier);
      Q.tier = tier;
      Q.cfg = C.qualityTiers[tier];
      if (!silent) Q.emit('change', { tier: tier, cfg: Q.cfg, changed: changed });
      return Q.cfg;
    };

    Q.cfgOf = function (tier) {
      return RL.CONFIG.render.qualityTiers[tier] || RL.CONFIG.render.qualityTiers.high;
    };

    return Q;
  })();

  /** 噪声点（用于地砖/金属做旧） */
  RL.speckle = function (ctx, w, h, count, alpha, radius) {
    for (var i = 0; i < count; i++) {
      var x = Math.random() * w, y = Math.random() * h;
      var a = (Math.random() * (alpha || 0.06));
      ctx.fillStyle = 'rgba(0,0,0,' + a.toFixed(3) + ')';
      var r = (radius || 1) * (0.5 + Math.random());
      ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
    }
  };

  /* =============================================================
   *  RL.Cam2D —— 2D 版的世界坐标 ↔ 画布像素 变换
   *
   *  约定（非常重要，所有绘制代码都依赖它）：
   *    · 俯视图。世界 +X 指向屏幕右，世界 +Z 指向屏幕下。
   *      所以 yaw=0 的机器人朝屏幕右，yaw=+PI/2 朝屏幕下。
   *      这与 3D 版「yaw=0 → +X，yaw=+PI/2 → +Z」完全一致，
   *      因此算法层（learning/brains/sensors）一个字都不用改。
   *    · ppm = pixels per meter（每米多少像素），是唯一的缩放参数。
   *    · 不做任何旋转：学生看地图时"上北下南"是固定参考系，
   *      如果跟着机器人转，会分不清自己往哪开了。
   * ============================================================= */
  function Cam2D() {
    this.cx = 0;            // 视口中心的世界 X
    this.cz = 0;            // 视口中心的世界 Z
    this.ppm = 40;          // 每米像素数
    this.w = 800;           // 画布像素宽
    this.h = 600;           // 画布像素高
  }

  var CP = Cam2D.prototype;

  /** 世界 X → 画布 x 像素 */
  CP.sx = function (x) { return (x - this.cx) * this.ppm + this.w * 0.5; };
  /** 世界 Z → 画布 y 像素 */
  CP.sz = function (z) { return (z - this.cz) * this.ppm + this.h * 0.5; };
  /** 米 → 像素长度 */
  CP.px = function (m) { return m * this.ppm; };

  /** 画布 x 像素 → 世界 X（拖拽平移用） */
  CP.wx = function (px) { return (px - this.w * 0.5) / this.ppm + this.cx; };
  /** 画布 y 像素 → 世界 Z */
  CP.wz = function (py) { return (py - this.h * 0.5) / this.ppm + this.cz; };

  /** 直接设置视口 */
  CP.set = function (cx, cz, ppm) {
    this.cx = cx; this.cz = cz;
    if (ppm > 0) this.ppm = ppm;
    return this;
  };

  /** 画布尺寸变化时同步（保持 ppm 不变，只更新中心偏移） */
  CP.resize = function (w, h) {
    this.w = w; this.h = h;
    return this;
  };

  /**
   * 让一个世界矩形完整落在画布内（留 padM 米边距），并居中。
   * 用于「全景」模式和关卡刚切进来时的初始取景。
   */
  CP.fit = function (minX, maxX, minZ, maxZ, padM) {
    var pad = (padM === undefined) ? 1.0 : padM;
    var wm = Math.max(0.5, (maxX - minX) + pad * 2);
    var hm = Math.max(0.5, (maxZ - minZ) + pad * 2);
    var sx = this.w / wm, sz = this.h / hm;
    this.ppm = Math.max(4, Math.min(sx, sz));
    this.cx = (minX + maxX) * 0.5;
    this.cz = (minZ + maxZ) * 0.5;
    return this;
  };

  /** 平移（单位：米） */
  CP.pan = function (dxM, dzM) {
    this.cx += dxM; this.cz += dzM;
    return this;
  };

  /** 缩放。以画布上某点为锚点（默认正中心），保证缩放时该点不动 */
  CP.zoomAt = function (factor, anchorPx, anchorPy, minPpm, maxPpm) {
    var lo = minPpm || 8, hi = maxPpm || 120;
    var wx0 = this.wx(anchorPx === undefined ? this.w * 0.5 : anchorPx);
    var wz0 = this.wz(anchorPy === undefined ? this.h * 0.5 : anchorPy);
    this.ppm = Math.max(lo, Math.min(hi, this.ppm * factor));
    /* 缩放后把锚点的世界坐标重新钉回原来的像素位置 */
    var apx = (anchorPx === undefined ? this.w * 0.5 : anchorPx);
    var apy = (anchorPy === undefined ? this.h * 0.5 : anchorPy);
    this.cx = wx0 - (apx - this.w * 0.5) / this.ppm;
    this.cz = wz0 - (apy - this.h * 0.5) / this.ppm;
    return this;
  };

  /** 视锥剔除：世界点是否可能出现在画布上（marginM 米余量） */
  CP.visible = function (x, z, marginM) {
    var m = marginM || 0;
    return Math.abs(x - this.cx) * this.ppm < this.w * 0.5 + m * this.ppm &&
      Math.abs(z - this.cz) * this.ppm < this.h * 0.5 + m * this.ppm;
  };

  /** 当前视口覆盖的世界矩形（画静态缓存、判断要不要重画用） */
  CP.viewRect = function () {
    return {
      minX: this.wx(0), maxX: this.wx(this.w),
      minZ: this.wz(0), maxZ: this.wz(this.h)
    };
  };

  RL.Cam2D = Cam2D;

  /* 2D 版自己的版本号：算法层与 3D 版 v1.1.0 同源，但这是 2D 的第一个发行版，
   * 所以从 1.0.0 起算。两者版本号不必对齐，学生只需要认「2D 版」。
   *
   * v2.4.0（感知与定位诚实化）：修掉两个"仿真在作弊"的 bug ——
   *   ① 卸掉全部传感器，车依然有一套完美 360° 测距，照样零碰撞开到终点；
   *   ② 装了传感器还是撞墙：碰撞一发生角速度就被打到 0（贴墙刮到底），
   *      漏检被当成"前方一片开阔"，控制器又按车心距离而不按净空限速。
   *   详见 js/sensors.js 的 _sectors / _beamMiss、js/percept.js 的融合顺序、
   *   js/brains.js 的 safeSpeed、js/robot2d.js 的碰撞响应与 est 位姿估计。 */
  RL.VERSION = '2.4.0';
  RL.log = function () {
    var a = ['%c[robot-lab-2d]', 'color:#38bdf8;font-weight:600'];
    for (var i = 0; i < arguments.length; i++) a.push(arguments[i]);
    console.log.apply(console, a);
  };

})(typeof window !== 'undefined' ? window : this);
