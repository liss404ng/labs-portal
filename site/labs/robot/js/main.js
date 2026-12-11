/* =============================================================
 * robot-lab-2d / js/main.js
 * 主循环：固定步长物理 + 俯视图绘制
 *
 * 与 3D 版 App 的接口**逐项对齐**（setLevel/setModule/setBrain/reset/
 * snapshot/toggleRun/...），因为 ui.js 是按这套接口写的。
 * 唯一大改的是渲染层与相机：
 *   · 3D 版有 chase/top/iso/free 四个机位，学生要在三维里找方向；
 *   · 2D 版只给两个机位，都是自动的：
 *       follow —— 跟着机器人（近距离看传感器扇区）
 *       fit    —— 整个场地铺满画面（看全局路径）
 *     用户明确说"不需要太多的自由视角"，所以不做 orbit 拖拽自由度，
 *     只保留滚轮缩放和拖拽平移（学生想把画面挪一下看看别处的手感）。
 * ============================================================= */
(function (global) {
  'use strict';
  var RL = global.RL;
  var U = RL.util;
  var C = RL.CONFIG;
  var PI = Math.PI;

  var App = RL.App = new RL.Emitter();

  /* ---------------- 初始化 ---------------- */
  App.init = function () {
    var doc = global.document;

    this.canvas = doc.getElementById('scene');
    if (!this.canvas) { RL.log('缺少 #scene'); return false; }
    this.ctx = this.canvas.getContext('2d');
    if (!this.ctx) { RL.log('无法获取 2d 上下文'); return false; }

    /* 2D 版不需要探测显卡，但仍复用画质模块：核数/内存判断依然有意义 */
    var detected = RL.Quality.detect(null);
    RL.Quality._detected = detected;

    var rCfg = C.render;
    var tier = rCfg.quality === 'auto' ? detected : rCfg.quality;
    var qc = RL.Quality.set(tier, true);
    this._quality = qc;

    /* 主相机（俯视） */
    this.cam = new RL.Cam2D();

    this.world = new RL.World2D();
    this.robot = new RL.Robot2D(this.world);
    this.sensors = new RL.SensorSuite(this.world, this.robot);

    this.obs = null;
    this.brain = null;
    this.brainId = 'manual';
    this._acc = 0;
    this._lastT = 0;
    this._fpsAcc = 0; this._fpsN = 0;
    this._uiTick = 0;
    this._uiEvery = qc.uiEvery || 3;

    /* 视口：'fit' 全景（默认）| 'follow' 跟机器人。用户说"不需要太多自由视角"，
     * 所以默认给全景 —— 一进页面就看见整张地图、机器人在哪、目标在哪，
     * 不用像 3D 版那样先转半天镜头找方向。 */
    this.camMode = 'fit';
    this.followLerp = 1;

    this.state = {
      running: false,
      levelId: 'line',
      brainId: 'manual',
      time: 0,
      score: 0,
      collisions: 0,
      goalReached: false,
      fps: 0,
      episode: 0,
      steps: 0,
      totalSteps: 0,
      bestTime: null
    };

    this.input = { keys: {}, v: 0, w: 0 };

    /* 传感器可视化开关（面板上的复选框） */
    this.showSensors = true;
    this.showTrail = true;
    this._trail = [];

    /* ---- 激光雷达扫描动画的状态 ----
     * _lidarSweep：扫描头当前的角位置（机器人自身坐标系，弧度 [0, 2π))
     * _lidarEchoes：扫描头掠过障碍时留下的回声点，慢慢淡掉
     * _lidarWaves：每转一圈发出的"波前"，向外扩散后消失
     *
     * 为什么不用 obs.lidar 的束角度直接画？因为传感器每帧都给出完整一圈
     * 距离（教学上要稳定，不能有"还没扫到"的空窗），但视觉上要像真的雷达
     * ——先看到一条扫描线转过去，它掠过的地方才亮起来，然后余辉淡掉。
     * 所以"数据是全量的，绘制是逐束按扫描位置衰减的"。 */
    this._lidarSweep = 0;
    this._lidarEchoes = [];
    this._lidarWaves = [];
    this._lidarRev = 0;          // 已完成的圈数，用来放波前

    this._bindKeys();
    this._bindPanZoom();
    this._resize();
    global.addEventListener('resize', this._resize.bind(this));

    this.setLevel('line', true);
    this.setBrain('manual');
    this.applyQuality(rCfg.quality, true);

    var self = this;
    this._loop = function (tms) { self._tickFrame(tms); };
    global.requestAnimationFrame(this._loop);

    RL.log('初始化完成（2D 版）');
    return true;
  };

  /* ---------------- 顶部装配条高度同步 ----------------
   * 装配条的按钮是 JS 生成的，还会随窗口宽度换行，所以它的高度不能写死。
   * 这里量一次实际像素写进 --modbar-h，画布（#scene）与左右栏的 top 都跟着这个变量走。
   * 值没变就直接返回 —— 这个方法在每次 resize 和初始化时都会调，
   * 反复写同一个 CSS 变量会让整页重新布局，白白掉帧。 */
  App._syncModbarH = function () {
    var bar = global.document && document.getElementById('modbar');
    if (!bar) return 0;
    var h = Math.round(bar.getBoundingClientRect().height);
    if (!h) return 0;
    if (h === this._modbarH) return h;
    this._modbarH = h;
    document.documentElement.style.setProperty('--modbar-h', h + 'px');
    return h;
  };

  /* ---------------- 画布尺寸 ---------------- */
  App._resize = function () {
    var cv = this.canvas;
    if (!cv) return;
    /* 装配条换了行数就会改画布可用高度，所以先把它的高度同步过来 */
    this._syncModbarH();
    /* 必须用画布**自己**的 CSS 盒子尺寸，不能用父元素。
     * #scene 被四边定位夹在左右面板之间，父元素 #app 是整个窗口 ——
     * 取父元素尺寸会让画布比可见区域大一圈，右下角被裁掉。 */
    var cw = Math.max(240, cv.clientWidth || 0);
    var ch = Math.max(180, cv.clientHeight || 0);
    if (!cw || !ch) {
      cw = Math.max(240, global.innerWidth - 620);
      ch = Math.max(180, global.innerHeight - 110);
    }

    var dpr = global.devicePixelRatio || 1;
    var cap = (this._quality && this._quality.pixelRatioCap) || 1.5;
    var ratio = Math.min(dpr, cap);

    cv.width = Math.round(cw * ratio);
    cv.height = Math.round(ch * ratio);
    /* 不写 cv.style.width/height —— canvas 的 CSS 尺寸由 style.css 的
     * 四边算式决定，在这里写死像素会和窗口缩放打架。 */

    this._dpr = ratio;
    this._cssW = cw;
    this._cssH = ch;
    this.cam.resize(cv.width, cv.height);

    /* 尺寸变了要重新取景 */
    if (this.camMode === 'fit') this._fitCam();
    else this._followCam(true);
  };

  /* ---------------- 键盘 ---------------- */
  App._bindKeys = function () {
    var self = this;
    global.addEventListener('keydown', function (e) {
      var k = e.key.toLowerCase();
      if (e.target && /input|select|textarea/i.test(e.target.tagName)) return;

      /* 编辑器接管键盘时不抢快捷键（否则按 r 想旋转，机器人却重置了） */
      if (self.isEditing && self.isEditing()) {
        if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].indexOf(k) >= 0) {
          e.preventDefault();
        }
        return;
      }

      self.input.keys[k] = true;
      if (k === ' ') { e.preventDefault(); self.toggleRun(); }
      else if (k === 'r') self.reset();
      else if (k === 'c') self.cycleCam();
      if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].indexOf(k) >= 0) e.preventDefault();
    });
    global.addEventListener('keyup', function (e) {
      self.input.keys[e.key.toLowerCase()] = false;
    });
    global.addEventListener('blur', function () { self.input.keys = {}; });
  };

  /** 编辑模式下机器人用键盘开（编辑器要拿方向键/空格），这里给个明确的开关。
   *  isEditing 既可能是布尔属性（编辑器自己的状态位），也可能是函数，
   *  两种写法都认，免得两边来回改。 */
  App.isEditing = function () {
    var ed = this.editor;
    if (!ed) return false;
    if (typeof ed.isEditing === 'function') return !!(ed.isEditing() || ed.isEditing);
    return !!ed.isEditing;
  };

  App._readKeys = function () {
    var k = this.input.keys;
    var v = 0, w = 0;
    if (k['w'] || k['arrowup']) v += 1;
    if (k['s'] || k['arrowdown']) v -= 1;
    if (k['a'] || k['arrowleft']) w -= 1;
    if (k['d'] || k['arrowright']) w += 1;
    var p = this.robot.params;
    this.input.v = v * p.maxSpeed;
    this.input.w = w * p.maxOmega;
  };

  /* ---------------- 鼠标：拖拽平移 + 滚轮缩放 ---------------- */
  App._bindPanZoom = function () {
    var self = this;
    var cv = this.canvas;
    var drag = null;

    cv.addEventListener('mousedown', function (e) {
      if (e.button !== 0) return;
      /* 编辑器在画布上画地图时，左键属于"放置障碍物"，不能拿来拖相机 */
      if (self.isEditing()) return;
      drag = { x: e.clientX, y: e.clientY, cx: self.cam.cx, cz: self.cam.cz };
      /* 一拖就切到"手动注视"，否则 follow 模式会把它拽回去 */
      self.camMode = 'manual';
      cv.style.cursor = 'grabbing';
    });
    global.addEventListener('mousemove', function (e) {
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      var ppm = self.cam.ppm / (self._dpr || 1);
      self.cam.cx = drag.cx - dx / ppm;
      self.cam.cz = drag.cz - dy / ppm;
    });
    global.addEventListener('mouseup', function () {
      if (!drag) return;
      drag = null;
      cv.style.cursor = '';
    });

    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      var rect = cv.getBoundingClientRect();
      var ax = (e.clientX - rect.left) * (self._dpr || 1);
      var ay = (e.clientY - rect.top) * (self._dpr || 1);
      var f = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      self.cam.zoomAt(f, ax, ay, 8, 140);
      /* 手动缩放后不要让 follow 立刻覆盖回去 */
      if (self.camMode === 'follow') self.camMode = 'manual';
    }, { passive: false });

    /* 双击回到跟随 */
    cv.addEventListener('dblclick', function () { self.setCamMode('follow'); });
  };

  /* ---------------- 关卡 / 模块 / 控制器 ---------------- */
  App.setLevel = function (id, silent) {
    if (!RL.LEVELS[id]) return;
    this.state.levelId = id;
    this.world.build(id);
    this.sensors.world = this.world;
    this.robot.world = this.world;
    this.world.setQuality(this._quality);
    this.reset({ keepBrain: true, silent: true });
    this.state.episode = 0;
    this.state.totalSteps = 0;
    this._trail.length = 0;

    this.emit('level', { id: id, level: RL.LEVELS[id] });
    if (!silent) this.toast('切换到 ' + RL.LEVELS[id].name);

    if (this.camMode === 'fit') this._fitCam();
    else this._followCam(true);
  };

  /**
   * 只重建世界（关卡数据可能被编辑器改过），不动机器人位姿、不动相机。
   * 编辑器每拖一下都会调它，所以必须便宜：静态缓存重画一次，
   * 障碍物层是每帧现画的，不需要额外处理。
   */
  App.reloadWorld = function () {
    var id = this.state.levelId;
    if (!RL.LEVELS[id]) return;
    this.world.build(id);
    this.sensors.world = this.world;
    this.robot.world = this.world;
    /* 编辑器把墙挪到机器人身上时，把机器人推出来，避免出生就卡在实体里 */
    var w = this.world.collideWorst
      ? this.world.collideWorst(this.robot.x, this.robot.z, this.robot.params.radius)
      : null;
    if (w && w.hit) {
      this.robot.setPose(
        this.robot.x + w.nx * (w.pen + 0.02),
        this.robot.z + w.nz * (w.pen + 0.02),
        this.robot.yaw
      );
    }
    this.sensors.reset();
    this._trail.length = 0;
    return this.world;
  };

  App.setModule = function (slot, moduleId) {
    if (!this.robot.setModule(slot, moduleId)) return false;
    this.sensors.attach(this.robot.modules);
    this.emit('modules', { modules: this.robot.modules, params: this.robot.params });
    this.toast('已装配：' + RL.MODULES[moduleId].name);
    return true;
  };

  /* 一次性装好三个扩展位。学生做对比实验时用它比点三次按钮快，
   * 编辑器试玩、验证脚本也走这个入口。 */
  App.applyModules = function (mods) {
    if (!mods) return false;
    var slots = ['front', 'top', 'drive'];
    var changed = false;
    for (var i = 0; i < slots.length; i++) {
      var id = mods[slots[i]];
      if (typeof id === 'string' && id && this.robot.modules[slots[i]] !== id) {
        if (this.setModule(slots[i], id)) changed = true;
      }
    }
    return changed;
  };

  App.setBrain = function (id, params) {
    var b = RL.Brain.make(id, params);
    if (!b) return false;
    b.reset && b.reset();
    this.brain = b;
    this.brainId = id;
    this.state.brainId = id;
    this.emit('brain', { id: id, brain: b });
    return true;
  };

  /* ---------------- 运行控制 ---------------- */
  App.start = function () {
    if (this.state.running) return;
    this.state.running = true;
    this.emit('tick', this.snapshot());
  };
  App.pause = function () {
    this.state.running = false;
    this.emit('tick', this.snapshot());
  };
  App.toggleRun = function () {
    if (this.state.running) this.pause(); else this.start();
  };

  App.reset = function (opts) {
    opts = opts || {};
    var sp = this.world.spawn || { x: 0, z: 0, yaw: 0 };
    this.robot.reset(this.world);
    this.robot.setPose(sp.x, sp.z, sp.yaw);
    this.sensors.reset();
    this.sensors.attach(this.robot.modules);

    this.state.time = 0;
    this.state.collisions = 0;
    this.state.goalReached = false;
    this.state.score = 0;
    this.state.steps = 0;
    this.input.keys = {};
    this.input.v = 0; this.input.w = 0;

    if (!opts.keepBrain && this.brain && this.brain.reset) this.brain.reset();
    this._trail.length = 0;

    if (this.camMode === 'fit') this._fitCam();
    else this._followCam(true);

    if (!opts.silent) this.emit('reset', this.snapshot());
    this.obs = this.sensors.update(0.016);
    this.emit('tick', this.snapshot());
  };

  /* ---------------- 相机 ---------------- */
  App.setCamMode = function (m) {
    this.camMode = m || 'follow';
    if (this.camMode === 'fit') this._fitCam();
    else if (this.camMode === 'follow') this._followCam(true);
    this.emit('cammode', this.camMode);
  };

  App.cycleCam = function () {
    var order = ['fit', 'follow'];
    var i = order.indexOf(this.camMode);
    if (i < 0) { this.setCamMode('fit'); return; }
    this.setCamMode(order[(i + 1) % order.length]);
  };

  /** 全景：整个场地铺满画布 */
  App._fitCam = function () {
    var cam = this.cam;
    /* 用静态缓存的实际覆盖范围（含围墙与伪 3D 头顶余量）而不是 bounds，
     * 否则围墙会被切掉一半，看着像地图没画完。 */
    var r = this.world.cacheRect || this.world.bounds;
    if (!r) { cam.resize(this.canvas.width, this.canvas.height); return cam; }
    var minX = r.wx0 !== undefined ? r.wx0 : r.minX;
    var maxX = r.wx1 !== undefined ? r.wx1 : r.maxX;
    var minZ = r.wz0 !== undefined ? r.wz0 : r.minZ;
    var maxZ = r.wz1 !== undefined ? r.wz1 : r.maxZ;

    cam.resize(this.canvas.width, this.canvas.height);
    cam.fit(minX, maxX, minZ, maxZ, 0.35);
    return cam;
  };

  /**
   * 跟随：机器人保持在画面中心。
   * ppm 的选择有讲究 —— 太小看不见周围障碍，太大又失去全局感。
   * 取「能看到机器人前后各 6 米」作为基准，再按画布尺寸自适应。
   *
   * 注意中心点要**夹在地图范围内**：出生点常常贴着场地边缘，
   * 一旦把机器人死死钉在正中，半个屏幕就是场外空地。
   */
  App._followCam = function (snap) {
    var cam = this.cam;
    var r = this.robot;
    var b = this.world.bounds;

    /* 目标：短边方向至少看到 13 米（前后各 6.5m） */
    var wantMeters = 13;
    var shortPx = Math.min(cam.w, cam.h);
    var targetPpm = shortPx / wantMeters;
    targetPpm = Math.max(10, Math.min(90, targetPpm));

    /* 视口半宽/半高（米），用来算"相机能往哪偏" */
    var halfW = cam.w * 0.5 / targetPpm;
    var halfH = cam.h * 0.5 / targetPpm;

    /* 相机中心允许的范围：整张地图，但不能小到把机器人挤出画面 */
    var loX = b.minX + halfW, hiX = b.maxX - halfW;
    var loZ = b.minZ + halfH, hiZ = b.maxZ - halfH;
    var tx, tz;
    if (loX > hiX) tx = (b.minX + b.maxX) * 0.5;         // 视口比场地还宽，直接居中
    else tx = U.clamp(r.x, loX, hiX);
    if (loZ > hiZ) tz = (b.minZ + b.maxZ) * 0.5;
    else tz = U.clamp(r.z, loZ, hiZ);

    if (snap) {
      cam.ppm = targetPpm;
      cam.cx = tx; cam.cz = tz;
    } else {
      var lerp = 1 - Math.exp(-2.6 * (this._dt || 0.016));
      cam.ppm += (targetPpm - cam.ppm) * lerp;
      cam.cx += (tx - cam.cx) * lerp;
      cam.cz += (tz - cam.cz) * lerp;
    }
  };

  App._goalDist = function () {
    var g = this.world.goal;
    if (!g) return 0;
    return Math.hypot(g.x - this.robot.x, g.z - this.robot.z);
  };

  /* ---------------- 物理步（与 3D 版六节结构一致） ---------------- */
  App._physicsStep = function (dt) {
    var r = this.robot;

    /* 1) 传感器 + 融合出的估计位姿 + 控制器
     * v2.4.0：控制器拿的是 r.est（里程计 + IMU/UWB 融合），不是真位姿。
     * 传感器射线仍然打在真位姿上 —— 传感器装在车身上，它当然知道自己朝哪，
     * 但它也不知道墙体坐标、更不会凭空知道"我在场地里的绝对位置"。 */
    var obs = this.sensors.update(dt);
    this.obs = obs;
    r.estimate(dt, obs);

    var cmd;
    if (this.brain) {
      if (this.brainId === 'manual') this._readKeys();
      cmd = this.brain.step(obs, dt, {
        robot: r, pose: r.est, world: this.world, goal: this.world.goal,
        sim: this.state, input: this.input
      });
      if (!cmd) cmd = { v: 0, w: 0 };
    } else {
      cmd = { v: 0, w: 0 };
    }

    /* 2) 积分 */
    r.step(dt, cmd);

    /* 3) 统计 */
    this.state.time += dt;
    this.state.steps++;
    this.state.totalSteps++;
    if (r.collided) {
      this.state.collisions = r.collisionCount;
      this.emit('collision', { count: r.collisionCount });
    }

    /* 5) 目标判定 */
    if (!this.state.goalReached && this.world.isGoalReached(r.x, r.z)) {
      this.state.goalReached = true;
      this.state.score += 100;
      r.flashLed(0x34d399, 900);
      this.emit('goal', { time: this.state.time, collisions: this.state.collisions });
      this.toast('🎉 到达目标！用时 ' + U.fmt(this.state.time, 2) + 's');
      if (this.state.bestTime === null || this.state.time < this.state.bestTime) {
        this.state.bestTime = this.state.time;
      }
    }

  };

  /* ---------------- 主循环 ---------------- */
  App._tickFrame = function (tms) {
    global.requestAnimationFrame(this._loop);
    if (!this._lastT) this._lastT = tms;
    var rawDt = Math.min((tms - this._lastT) / 1000, 0.1);
    this._lastT = tms;
    this._dt = rawDt;

    /* FPS */
    this._fpsAcc += rawDt; this._fpsN++;
    if (this._fpsAcc >= 0.5) {
      this.state.fps = Math.round(this._fpsN / this._fpsAcc);
      this._fpsAcc = 0; this._fpsN = 0;
      this._watchPerf(this.state.fps);
    }

    var dt = C.sim.dt;
    if (this.state.running) {
      this._acc += rawDt;
      var steps = 0;
      while (this._acc >= dt && steps < C.sim.maxSubSteps) {
        this._acc -= dt;
        this._physicsStep(dt);
        steps++;
      }
      if (steps >= C.sim.maxSubSteps) this._acc = 0;
    } else {
      this.obs = this.sensors.update(0);
    }

    this.robot.updateVisual(rawDt);
    this.world.update(rawDt);

    /* 轨迹点（每 0.12 秒记一个，用来画走过的路线） */
    this._trailAcc = (this._trailAcc || 0) + rawDt;
    if (this.state.running && this._trailAcc >= 0.12) {
      this._trailAcc = 0;
      this._trail.push({ x: this.robot.x, z: this.robot.z });
      if (this._trail.length > 900) this._trail.shift();
    }

    if (this.camMode === 'follow') this._followCam(false);

    this._render();

    this._uiTick++;
    if (this._uiTick % (this._uiEvery || 3) === 0) this.emit('tick', this.snapshot());
  };

  /* =============================================================
   *  绘制
   * ============================================================= */
  App._render = function () {
    var ctx = this.ctx, cam = this.cam, world = this.world;
    if (!ctx) return;

    var W = this.canvas.width, H = this.canvas.height;

    /* 背景（场地外的底色由静态缓存覆盖，这里只清屏） */
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = world.theme.outer;
    ctx.fillRect(0, 0, W, H);

    /* 1) 静态地图：地板/网格/围墙，一次 drawImage */
    world.blitStatic(ctx, cam);

    /* 2) 障碍物层：比机器人"远"（z 更小）的先画，
     *    这样机器人站在箱子后面时会被箱子挡住，站在前面时才盖住箱子。
     *    以前障碍物烤在静态缓存里，机器人永远在最上面——就是"穿透"的观感来源。 */
    var rz = this.robot.z;
    world.drawProps(ctx, cam, -Infinity, rz);

    /* 3) 轨迹 */
    if (this.showTrail && this._trail.length > 1) this._drawTrail(ctx, cam);

    /* 4) 传感器可视化 */
    if (this.showSensors) this._drawSensors(ctx, cam);

    /* 5) 目标 */
    world.t = this.world.t;
    world.drawGoal(ctx, cam);

    /* 6) 机器人 */
    this.robot.draw(ctx, cam, {
      shadows: this._quality ? this._quality.shadows : true
    });

    /* 7) 比机器人"近"的障碍物：盖住机器人下半身，遮挡关系才成立 */
    world.drawProps(ctx, cam, rz, Infinity);

    /* 8) 障碍物文字标签：最后画，谁也盖不住 */
    world.drawLabels(ctx, cam);

    /* 9) 地形编辑器（第 7 关才有，未启用时是空操作） */
    if (this.editor && this.editor.draw) this.editor.draw(ctx, cam);

    /* 10) 角落信息 */
    this._drawOverlay(ctx, cam);
  };

  /**
   * 轨迹：一条很细的虚线。
   *
   * 原来是一条发光的青色实线——在单色制图风格里，轨迹应该读成
   * "图纸上画出来的一条路径"，而不是霓虹灯。虚线还能顺便表达
   * "这是历史轨迹，不是实体"。
   */
  App._drawTrail = function (ctx, cam) {
    var t = this._trail;
    var dark = !!(this.world && this.world.theme && this.world.theme.dark);
    ctx.lineWidth = Math.max(1, cam.px(0.030));
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.setLineDash([Math.max(3, cam.px(0.16)), Math.max(3, cam.px(0.12))]);
    ctx.strokeStyle = dark ? 'rgba(220,220,216,0.34)' : 'rgba(18,18,14,0.32)';
    ctx.beginPath();
    ctx.moveTo(cam.sx(t[0].x), cam.sz(t[0].z));
    for (var i = 1; i < t.length; i++) {
      ctx.lineTo(cam.sx(t[i].x), cam.sz(t[i].z));
    }
    ctx.stroke();
    ctx.setLineDash([]);
  };

  /**
   * 推进激光雷达的扫描动画。
   *
   * 三件事各有一个"物理时间"：
   *   1. 扫描头按固定转速转（默认 0.55 转/秒，人能看清一圈的过程，
   *      又不会慢到像卡住；真实 2D 雷达是 5~10 转/秒，那样在人眼看来
   *      就是一团模糊，教学上反而看不出"扫描"这件事）；
   *   2. 每转满一圈，从传感器位置发一道波前，向外扩到量程后消失；
   *   3. 扫描头掠过一条"打到东西"的光束时，在那个命中点留一个回声。
   *
   * 注意：即使仿真暂停，扫描也继续转。这样学生按了暂停还能盯着雷达看
   * "它到底怎么扫的"，这是理解"一圈扫描 vs 一次性测距"最直接的演示。
   */
  /* =================================================================
   * 配件可视化（世界侧）
   * =================================================================
   * 这里不再有"每种传感器一段画法"。所有画法都在 js/modfx.js 的
   * RL.ModFX.SPEC[配件id].world 里，这里只按 front / top / drive 三个
   * 扩展位各调一次。
   *
   * 好处：新增一个配件，只需要在 modfx.js 里补一条 SPEC，
   * 这个世界视图 + 右栏仪表 + 一行读数会一起出现，不会漏。
   * ============================================================== */
  App._drawSensors = function (ctx, cam) {
    if (!RL.ModFX || !this.robot) return;
    var t = (this.world && this.world.t) || (Date.now() / 1000);
    var st = this._fxState(t);
    var slots = ['front', 'top', 'drive'];
    for (var i = 0; i < slots.length; i++) {
      RL.ModFX.drawWorld(ctx, cam, slots[i], t, st);
    }
  };

  /* 给 modfx 的上下文：只传它需要的东西，避免它伸手去摸 App 内部 */
  App._fxState = function (t) {
    return {
      obs: this.obs,
      robot: this.robot,
      state: this.state,
      params: this.robot && this.robot.params,
      t: t
    };
  };


  App._drawOverlay = function (ctx, cam) {
    var dpr = this._dpr || 1;
    var pad = 14 * dpr;

    /* 比例尺：找一个人眼舒服的整数米长度 */
    var meters = 1;
    var candidates = [0.5, 1, 2, 5, 10];
    for (var i = 0; i < candidates.length; i++) {
      if (cam.px(candidates[i]) > 70 * dpr) { meters = candidates[i]; break; }
      meters = candidates[i];
    }
    var barPx = cam.px(meters);

    var x0 = pad, y0 = this.canvas.height - pad;
    var dark = !!(this.world && this.world.theme && this.world.theme.dark);
    var ink = dark ? 'rgba(220,220,216,0.80)' : 'rgba(18,18,14,0.80)';

    ctx.setTransform(1, 0, 0, 1, 0, 0);

    /* 底衬：一块半透明的纸，避免线段压在深色地板上看不出 */
    ctx.fillStyle = dark ? 'rgba(20,20,22,0.45)' : 'rgba(211,211,208,0.62)';
    ctx.fillRect(x0 - 6 * dpr, y0 - 30 * dpr, barPx + 46 * dpr, 34 * dpr);

    ctx.strokeStyle = ink;
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    /* 两端竖端头 + 中间横线，标准制图比例尺 */
    ctx.moveTo(x0, y0 - 7 * dpr);
    ctx.lineTo(x0, y0);
    ctx.lineTo(x0 + barPx, y0);
    ctx.lineTo(x0 + barPx, y0 - 7 * dpr);
    /* 刻度：每半米一个短竖线（只在够长时画） */
    if (barPx > 60 * dpr) {
      var halves = 4;
      for (var t = 1; t < halves; t++) {
        var tx = x0 + barPx * (t / halves);
        var th = (t % 2 === 0) ? 7 * dpr : 4 * dpr;
        ctx.moveTo(tx, y0);
        ctx.lineTo(tx, y0 - th);
      }
    }
    ctx.stroke();

    ctx.font = '500 ' + Math.round(10.5 * dpr) + 'px ui-monospace, "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(meters + ' M', x0 + 1 * dpr, y0 - 6 * dpr);
  };

  App._drawSensorsInto = function (ctx, cam) {
    if (!this.showSensors) return;
    var saved = { ctx: this.ctx, cam: this.cam };
    this.ctx = ctx; this.cam = cam;
    try { this._drawSensors(ctx, cam); }
    finally { this.ctx = saved.ctx; this.cam = saved.cam; }
  };

  /* ---------------- 画质 ---------------- */
  App.applyQuality = function (tier, silent) {
    var qc = RL.Quality.set(tier, silent);
    this._quality = qc;
    this._uiEvery = qc.uiEvery || 3;

    if (this.world) this.world.setQuality(qc);

    var root = global.document && global.document.documentElement;
    if (root) {
      root.style.setProperty('--blur', qc.blur ? 'blur(12px)' : 'none');
      /* 扫描线/反光/四角压暗这一层是纯合成开销：
       * 低画质时整个关掉（老机器上省下来的每一帧都值）。
       * 注意 --crt-scan 不动 —— 它只是间距，真正决定"有没有"的是 alpha。 */
      // 扫描线强度：v2.1 整体提亮后从 0.34 降到 0.20，暗底变亮、扫描线别糊住地图
    root.style.setProperty('--crt-alpha', qc.blur ? '0.14' : '0');
    }

    this._resize();
    if (!silent) this.emit('quality', { tier: RL.Quality.tier, cfg: qc });
    return qc;
  };

  App.setQuality = function (tier) {
    var qc = this.applyQuality(tier, true);
    this.emit('quality', { tier: RL.Quality.tier, cfg: qc });
    return qc;
  };

  var TIER_ORDER = ['high', 'medium', 'low'];
  App._watchPerf = function (fps, dt) {
    /* 预热期：前 3 秒地图缓存/字体都还没稳，数字不可信 */
    dt = dt || 0.5;
    if (!RL.Quality.auto) return;
    this._perfT = (this._perfT || 0) + dt;
    if (this._perfT < 3) return;

    var lowBar = 26;
    if (fps >= lowBar) { this._perfLow = 0; return; }
    if (this._perfLow === undefined) this._perfLow = 0;

    /* 每满 1.5 秒记一次「低帧率」票。
     * 这里用绝对时间 _perfT 与上次投票时刻比，而不是另起一个累加器 ——
     * 后者要求恰好连调三次才会投出第一票，测试与真实调用节奏对不上。 */
    if (this._perfT - (this._perfLastVote || 0) < 1.5) return;
    this._perfLastVote = this._perfT;
    this._perfLow++;

    if (this._perfLow < 2) return;
    this._perfLow = 0;

    var i = TIER_ORDER.indexOf(RL.Quality.tier);
    if (i < 0 || i >= TIER_ORDER.length - 1) return;   // 已经最低档
    var next = TIER_ORDER[i + 1];
    this.applyQuality(next, true);
    RL.log('帧率偏低（' + fps + 'fps），画质降到 ' + next);
    this.toast('帧率偏低，已自动降低画质', 'info');
    this.emit('quality', { tier: next, cfg: this._quality, auto: true });
  };

  /* ---------------- 快照 ---------------- */
  App.snapshot = function () {
    var r = this.robot;
    var g = this.world.goal;
    return {
      running: this.state.running,
      levelId: this.state.levelId,
      brainId: this.brainId,
      time: this.state.time,
      steps: this.state.steps,
      collisions: this.state.collisions,
      goalReached: this.state.goalReached,
      fps: this.state.fps,
      episode: this.state.episode,
      bestTime: this.state.bestTime,
      pose: { x: r.x, z: r.z, yaw: r.yaw, v: r.v, w: r.w },
      /* v2.4.0：定位信息。<b>est 是车自己以为的位姿</b>，
       * locErr 是"以为的位置"和真位置差了多少 —— 撞一次墙就跳一点。
       * 这是课堂上最直观的一张图：不装 IMU/UWB，跑一圈回来偏差能到一两米。 */
      est: r.est ? { x: r.est.x, z: r.est.z, yaw: r.est.yaw } : null,
      locErr: r.est ? Math.hypot(r.est.x - r.x, r.est.z - r.z) : 0,
      locSrc: (function () {
        var m = r.modules || {}, s = ['里程计'];
        if (m.top === 'imu') s.push('IMU');
        if (m.top === 'uwb') s.push('UWB');
        return s.join(' + ');
      })(),
      battery: r.battery,
      powerUse: r.powerUse || 0,       // v2.3：当前功耗系数（轮组 × 地形）
      terrain: r.terrain || 'floor',   // v2.3：脚下地形 id
      dist: g ? Math.hypot(g.x - r.x, g.z - r.z) : 0,
      modules: r.modules,
      params: r.params,
      obs: this.obs || null,
      camMode: this.camMode
    };
  };

  App.toast = function (msg) { this.emit('toast', msg); };

})(typeof window !== 'undefined' ? window : this);
