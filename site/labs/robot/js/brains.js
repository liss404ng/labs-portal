/* =============================================================
 * robot-lab / js/brains.js
 * 控制器族（机器人的"脑"）：手动 / 反应式 / 沿墙 / 向量场 / Q 学习
 * 全局命名空间：window.RL   （依赖 core.js 与 percept.js，必须在其后加载）
 * =============================================================
 * 统一接口（CONTRACT §6）：
 *   RL.Brain.make(id, params) -> {
 *     id, name, desc, levelHint, params,
 *     reset(), step(obs, dt, ctx) -> {v, w}
 *   }
 *   RL.Brain.list -> [{id, name, desc, levelHint, params:[{key,label,min,max,step,def,unit}]}]
 *
 * 所有控制器的输出都做了两件事（很重要，否则仿真会抖成一团）：
 *   1) 限幅：|v| ≤ robot.maxSpeed / maxReverse，|w| ≤ maxOmega
 *   2) 加速度限制：每步变化量不超过 accel·dt / angAccel·dt
 *
 * 符号约定（全文件统一，务必记住）：
 *   yaw=0 → +X；机器人朝向 (cos yaw, 0, sin yaw)；**w > 0 是右转，w < 0 是左转**
 *   （由 CONTRACT §0.4 决定，sensors.js 的左右声呐安装角也是这么定的）
 * ============================================================= */
(function (global) {
  'use strict';

  var RL = global.RL;
  if (!RL) { throw new Error('[brains.js] 必须先加载 core.js'); }
  var U = RL.util;
  var C = RL.CONFIG;

  /* =================================================================
   * 公共工具
   * ================================================================= */

  /** 取当前机器人参数（优先用机器人实例上的 params：装了模块参数会变） */
  function robotParams(ctx) {
    var r = (ctx && ctx.robot) || null;
    var p = (r && r.params) || null;
    return p || C.robot;
  }

  /** 有限数兜底 */
  function fin(v, d) { return (typeof v === 'number' && isFinite(v)) ? v : (d || 0); }

  /** 控制器能看到的位姿：优先"车自己的估计位姿"（ctx.pose），
   *  没有再退回机器人实例上的真位姿。v2.4.0 起主循环都会传 ctx.pose，
   *  这条回退只是为了旧脚本/单测还能跑。 */
  RL.poseOf = function (ctx) {
    if (!ctx) return null;
    if (ctx.pose) return ctx.pose;
    var r = ctx.robot;
    return (r && r.pose) ? r.pose : null;
  };

  /**
   * 限幅 + 加速度限制。
   * @param st  控制器的私有状态（st.v, st.w 记上一步的输出）
   * @param vT  期望线速度
   * @param wT  期望角速度
   * @param dt  步长
   * @param ctx {robot, world, goal, sim}
   * @param fast 可选：true 时放宽加速度限制（用于"脱困"瞬间），一般不用
   */
  function limit(st, vT, wT, dt, ctx, fast) {
    var p = robotParams(ctx);
    var vMax = fin(p.maxSpeed, C.robot.maxSpeed);
    var vMin = -fin(p.maxReverse, C.robot.maxReverse);
    var wMax = fin(p.maxOmega, C.robot.maxOmega);
    var acc = fin(p.accel, C.robot.accel) * (fast ? 2.2 : 1);
    var aacc = fin(p.angAccel, C.robot.angAccel) * (fast ? 2.2 : 1);
    var h = (dt && isFinite(dt) && dt > 0) ? dt : C.sim.dt;
    if (h > 0.1) h = 0.1;                       // 掉帧保护

    vT = U.clamp(fin(vT, 0), vMin, vMax);
    wT = U.clamp(fin(wT, 0), -wMax, wMax);

    var dv = U.clamp(vT - st.v, -acc * h, acc * h);
    var dw = U.clamp(wT - st.w, -aacc * h, aacc * h);
    st.v = U.clamp(st.v + dv, vMin, vMax);
    st.w = U.clamp(st.w + dw, -wMax, wMax);
    if (!isFinite(st.v)) st.v = 0;
    if (!isFinite(st.w)) st.w = 0;
    // 目标就是 0 且已经很接近时，直接归零，避免无限小的爬行噪声
    if (vT === 0 && Math.abs(st.v) < 0.004) st.v = 0;
    if (wT === 0 && Math.abs(st.w) < 0.004) st.w = 0;
    return { v: st.v, w: st.w };
  }

  /** 从参数定义里取默认值对象 */
  function defaults(spec) {
    var o = {};
    for (var i = 0; i < spec.params.length; i++) o[spec.params[i].key] = spec.params[i].def;
    return o;
  }

  /** 合并用户参数（只认 spec 里声明过的 key，非法值忽略） */
  function mergeParams(spec, user) {
    var o = defaults(spec);
    if (!user) return o;
    for (var i = 0; i < spec.params.length; i++) {
      var k = spec.params[i].key, v = user[k];
      if (typeof v === 'number' && isFinite(v)) {
        o[k] = U.clamp(v, spec.params[i].min, spec.params[i].max);
      }
    }
    return o;
  }

  /** 取观测距离（走 percept.js 的退化逻辑：声呐 → 激光/毫米波/环阵 → 雷达 → 扇区 → 红外） */
  function dist(obs) { return RL.obsDist(obs); }

  /**
   * 给所有控制器统一补 setParam（ui.js:178 参数滑块拖动时会调用）。
   * 只接受 spec 里声明过的 key，并按 min/max 夹取 —— 防止 UI 传进离谱的值把仿真搞崩。
    * 参数滑块改动后由 UI 调用，写回 this.params 即可。
   */
  function attachSetParam(Ctor) {
    Ctor.prototype.setParam = function (key, value) {
      var spec = this.spec;
      if (!spec) return this;
      for (var i = 0; i < spec.params.length; i++) {
        if (spec.params[i].key === key) {
          if (typeof value === 'number' && isFinite(value)) {
            this.params[key] = U.clamp(value, spec.params[i].min, spec.params[i].max);
          }
          return this;
        }
      }
      return this;
    };
  }

  /** 一阶低通（抗噪）；lam 越大越跟手，越小越平滑 */
  function lp(prev, raw, lam, dt) {
    if (!isFinite(raw)) return prev;
    if (!isFinite(prev)) return raw;
    var h = (dt > 0 && isFinite(dt)) ? dt : C.sim.dt;
    // 与帧率无关的指数平滑
    var a = 1 - Math.exp(-lam * h);
    return prev + (raw - prev) * a;
  }

  /** 声呐"幽灵远点"过滤：读数突然跳到远处但之前很近 → 认为漏检，沿用旧值 */
  function robust(prev, raw, range) {
    if (!isFinite(raw)) return prev;
    if (!isFinite(prev)) return raw;
    if (raw > prev * 2.5 + 0.25 && prev < range * 0.45) return prev;
    return raw;
  }

  /* =================================================================
   * 安全包络（v2.4.0 新增，三个自动控制器共用）
   * =================================================================
   * 这一层是"装了传感器还撞墙"的主因之一。老版本的控制器直接拿读数当
   * "前面还有多少路"，于是每次都少算一个车身半径；而且只在距离很近时
   * 才减速，控制器根本来不及把速度降下来。
   *
   *   ① 净空：射线是从**车体中心**打出去的，读数里已经包含了车身半径。
   *      真正能用的是 clearance = d − radius（r = 0.19 m）。
   *   ② 制动距离：以 v 前进时刹停要 v²/(2a) 米。想要不撞，
   *      必须 v ≤ sqrt(2·a·净空)。这一条比任何"减速距离"参数都硬。
   *   ③ 比例限速：v ≤ SAFE_K · 净空。相当于"1 秒内不许把净空吃光"，
   *      这样接近速度是渐进的，不会到最后一刻才急刹。
   *   ④ 侧向：贴墙时不许全速。老版本 cruise 模式满速 0.62 m/s 刮着墙走，
   *      读数只剩 0.22 m（净空 3 cm）也不减速 —— 这就是"偶尔蹭一下"的来源。
   * ================================================================= */
  var SAFE_K = 1.9;        // 速度 / 净空（1/s）
  var KEEP_OUT = 0.04;     // 至少留 4 cm 余量，别真的贴上去
  /* 每类测距源"多久刷新一次"（秒）。这是物理事实，不是调参：
   *  - 声呐/红外/激光雷达：每个控制周期都实测，几乎无滞后；
   *  - 环阵：8 束轮询，一束 1/8 周期；
   *  - 云台声呐：1.5 Hz 摆一次 ±34°，同一方向约 0.67 s 才被扫到一次；
   *  - 毫米波：250 ms 量级刷新。
   * 读数越旧，能担保的距离越短：0.6 m/s 走 0.67 s 就吃掉 0.4 m。
   * 旧版没有这一项，云台声呐的"上一秒还开阔"直接变成"现在可以全速"，
   * 第 6 关就撞成了一串 —— 这是"装了传感器还撞墙"的第三个根因。 */
  var LATENCY = {
    sonar: 0.03, ir: 0.03, lidar: 0.02, lidarTop: 0.02,
    ring: 0.09, servo: 0.67, radar: 0.25, laser: 0.02,
    sectors: 0.02, default: 0, blind: 0, mirror: 0
  };
  function latencyOf(who) {
    var v = LATENCY[who];
    return (v === undefined) ? 0.10 : v;
  }
  RL.latencyOf = latencyOf;

  function bodyRadius(ctx) {
    return fin(robotParams(ctx).radius, C.robot.radius);
  }
  function clearance(d, r) {
    if (!isFinite(d)) return 0;
    var c = d - r;
    return c > 0 ? c : 0;
  }
  /** 这个方向到底有没有测到东西？没有（兜底值）就不能当成"一片开阔"。
   *  v2.4.0 备查：试过据此给"盲区侧"降速/避让，实测反而把激光测距仪那一档
   *  从"能到终点"变成"到不了"，因为窄视野传感器本来就没法靠转向补救。
   *  结论留在工具函数里，别再走那条路 —— 窄视野传感器的正确做法是"承认它会撞"，
   *  在课件里把它写成"量程实验件"而不是"避障件"。 */
  function unknownDir(d, key) {
    if (!d) return true;
    var src = d.src || d;
    var s = src && src[key];
    if (!s) return true;
    if (s === 'default' || s === 'blind' || s === 'mirror') return true;
    return false;
  }
  RL.unknownDir = unknownDir;
  /** 净空 → 允许的最大前进速度（不含 vMax 限幅）
   *  d 可选：给了就能知道哪一侧其实"没有数据"，没数据不等于没障碍 */
  function safeSpeed(ctx, cf, cl, cr, vMax, d) {
    var p = robotParams(ctx);
    var a = Math.max(0.25, fin(p.accel, C.robot.accel));
    var use = Math.max(0, cf - KEEP_OUT);
    // 前方：净空越小越慢，而且必须能在净空耗尽之前停下来
    var v = Math.min(vMax, SAFE_K * use, Math.sqrt(2 * a * use) * 0.80);
    /* 读数滞后补偿：这个净空是"lat 秒之前"测到的，按当前车速车头已经又
     * 前进了 v*lat。只认"lag 之后仍然担保得住"的那部分净空。 */
    var lat = d ? latencyOf((d.src && d.src.front) || 'default') : 0;
    if (lat > 0) {
      var trusted = Math.max(0, use - v * lat * 1.15);
      v = Math.min(v, SAFE_K * trusted, Math.sqrt(2 * a * trusted) * 0.80);
      if (lat >= 0.3) v = Math.min(v, Math.max(0.10, trusted / lat) * 0.55);
    }
    /* 侧向：旁边贴得越近越慢，但**不刹死** —— 侧向贴墙并不等于不能往前走，
     * 真正危险的是"贴墙还全速"。所以按净空线性降到 35% 车速就不再往下压。 */
    var side = Math.min(cl, cr);
    var sideK = U.clamp(0.45 + 0.55 * side / 0.85, 0.45, 1);
    v = Math.min(v, vMax * sideK);
    return v > 0 ? v : 0;
  }
  /** 原地转/倒车之前先确认后方真的有空 */
  function canReverse(ctx, d) {
    return clearance(d.rear, bodyRadius(ctx)) > 0.28;
  }

  /* =================================================================
   * 控制器 1：手动
   * ================================================================= */
  var SPEC_MANUAL = {
    id: 'manual', name: '手动驾驶',
    desc: '键盘直接控制：↑↓ 前后，←→ 转向。用来建立"机器人是怎么动的"直觉，也是后面所有算法的对照基线。',
    levelHint: '第 1 关（认识机器人）',
    params: [
      { key: 'speedScale', label: '速度上限', min: 0.1, max: 1, step: 0.05, def: 0.75, unit: '×' }
    ]
  };

  function ManualBrain(spec, params) {
    this.id = spec.id; this.name = spec.name; this.desc = spec.desc;
    this.levelHint = spec.levelHint; this.spec = spec;
    this.params = params;
    this._st = { v: 0, w: 0 };
    this.reset();
  }
  ManualBrain.prototype.reset = function () {
    this._st.v = 0; this._st.w = 0;
    this.input = { v: 0, w: 0 };
    return this;
  };
  /**
   * 直接注入输入（不经过键盘）。默认按 **归一化 -1..1** 解释：
   *   setInput(1, 0)  → 全速前进
   *   setInput(-1, 0) → 全速后退
   * 想直接给物理量（m/s、rad/s）就传第三个参数 norm=false：
   *   setInput(0.3, 0.8, false)
   */
  ManualBrain.prototype.setInput = function (v, w, norm) {
    this.input.v = fin(v, 0);
    this.input.w = fin(w, 0);
    this.input.norm = (norm !== false);
    return this;
  };
  /** 速度倍率改动后无需特殊处理，step 每次都读 this.params.speedScale */
  ManualBrain.prototype.setParam = function (key, value) {
    if (typeof value === 'number' && isFinite(value) && key in this.params) this.params[key] = value;
    return this;
  };
  ManualBrain.prototype.step = function (obs, dt, ctx) {
    var src = (ctx && ctx.input) || this.input || { v: 0, w: 0 };
    var p = robotParams(ctx);
    var vMax = fin(p.maxSpeed, 0.62), vMin = fin(p.maxReverse, 0.28), wMax = fin(p.maxOmega, 2.6);
    var s = U.clamp(fin(this.params.speedScale, 0.75), 0.05, 1);

    var rawV = fin(src.v, 0), rawW = fin(src.w, 0);
    /* 量纲兼容（很重要：main.js 与外部演示/测试写进来的东西不一样）：
     *   main.js 的 _readKeys() 往 ctx.input 里写的是**物理量**
     *     （this.input.v = keys * p.maxSpeed，范围约 ±0.62 / ±2.6），
     *   而课堂演示里手写 setInput(1, 0) 或者 {v:1,w:0,norm:true} 是**归一化量**。
     *
     *   区分规则（按优先级）：
     *     1) src.norm === true / src.norm === 1  → 归一化量（-1..1 的乘子）
     *     2) 其余一律当**物理量**（m/s、rad/s）——这是 main.js 的真实约定，
     *        宁可默认贴合 main.js，也不要让键盘手感每次都打折扣。
     *   归一化量会在这里乘上当前机器人的最大速度/角速度。 */
    var norm = (src.norm === true || src.norm === 1);

    var vT, wT;
    if (norm) {
      // 归一化量：v 按正/负分别乘最大前进/后退出速度，w 乘最大角速度
      vT = U.clamp(rawV, -1, 1) * (rawV < 0 ? vMin : vMax) * s;
      wT = U.clamp(rawW, -1, 1) * wMax * s;
    } else {
      vT = rawV * s;                       // 物理量直接乘"速度上限"倍率
      wT = rawW * s;
    }
    // 没有输入时停车（rawV/rawW 都是 0 时 vT/wT 自然为 0，limit() 会平滑减速到 0）
    return limit(this._st, vT, wT, dt, ctx);
  };

  /* =================================================================
   * 控制器 2：反应式（Braitenberg 式）
   * =================================================================
   * 思想：不建地图、不做规划，只写"if 前面太近 then 转"。
   * 这是 1984 年 Valentino Braitenberg《Vehicles》里的经典思路：
   * 极其简单的连线也能产生看起来"聪明"的行为。
   * 优点：好懂、反应快、计算量几乎为零。
   * 缺点：只看眼前 1~2 米，进凹形障碍（U 形墙）就必然被困死。
   * ================================================================= */
  var SPEC_REACTIVE = {
    id: 'reactive', name: '反应式避障',
    desc: 'Braitenberg 式：前方越近转得越急，哪边空就往哪边转；左右都被堵就倒车。不看地图，只靠反射。',
    levelHint: '第 3 关（传感器 → 反射行为）',
    params: [
      { key: 'stopDist', label: '减速距离', min: 0.5, max: 2.5, step: 0.05, def: 1.25, unit: 'm' },
      { key: 'turnGain', label: '转向增益', min: 1, max: 4, step: 0.1, def: 2.2, unit: '×' }
    ]
  };

  function ReactiveBrain(spec, params) {
    this.id = spec.id; this.name = spec.name; this.desc = spec.desc;
    this.levelHint = spec.levelHint; this.spec = spec;
    this.params = params;
    this._st = { v: 0, w: 0 };
    this.reset();
  }
  ReactiveBrain.prototype.reset = function () {
    this._st.v = 0; this._st.w = 0;
    this._f = NaN; this._l = NaN; this._r = NaN;
    this.mode = 'cruise';   // 'cruise' | 'steer' | 'escape' | 'unstick'
    // 卡死检测：只看"车还在不在动"，跟目标在哪无关
    this._px = NaN; this._pz = NaN;
    this._chkT = 0; this._stuck = 0; this._turned = 0;
    this._unstT = 0; this._unstickDir = 1; this._commitT = 0;
    return this;
  };

  /** 靠"原地转了半天却没挪窝"判断卡死（对应真机上的编码器空转） */
  ReactiveBrain.prototype._stuckWatch = function (ctx, dt) {
    var rb = ctx && ctx.robot;
    if (!rb) return false;
    if (!isFinite(this._px)) { this._px = rb.x; this._pz = rb.z; this._chkT = 0; this._turned = 0; }
    this._chkT += dt;
    this._turned += Math.abs(this._st.w) * dt;
    if (this._chkT >= 1.2) {
      var moved = Math.sqrt((rb.x - this._px) * (rb.x - this._px) + (rb.z - this._pz) * (rb.z - this._pz));
      /* 两个条件都要满足才算卡死：
       *   · 1.2 秒内位移不到 14 cm；
       *   · 而且这段时间确实在转（累计转角 > 1.2 rad）。
       * 只看位移会误判：正常绕障、窄道里慢慢挪也会位移很小，
       * 一误判就多倒一次车，第 6 关只装环阵的成绩就从 12 次碰撞退到 52 次。 */
      if (moved < 0.14 && this._turned > 1.2) this._stuck += 1; else this._stuck = 0;
      this._px = rb.x; this._pz = rb.z; this._chkT = 0; this._turned = 0;
    }
    if (this._unstT > 0) {
      this._unstT -= dt;
      if (this._unstT <= 0) this._commitT = 1.2;   // 转完了，接着硬着头皮冲一段
      return true;
    }
    if (this._stuck >= 2) {                       // 连续两次"原地打转"→ 认了，脱困
      this._stuck = 0; this._unstT = 1.1;
      this._unstickDir = -this._unstickDir;       // 左右交替，别老往同一边顶
      return true;
    }
    return false;
  };
  ReactiveBrain.prototype.step = function (obs, dt, ctx) {
    var p = robotParams(ctx);
    var vMax = fin(p.maxSpeed, 0.62);
    var wMax = fin(p.maxOmega, 2.6);
    var d = dist(obs);
    // 低通（12 rad/s ≈ 80ms 时间常数），否则声呐噪声会让机器人原地抽搐
    this._f = lp(this._f, d.front, 12, dt);
    this._l = lp(this._l, d.left, 10, dt);
    this._r = lp(this._r, d.right, 10, dt);
    var f = this._f, l = this._l, r = this._r;
    var stop = this.params.stopDist;
    var slow = stop * 2.1;
    var turnGain = this.params.turnGain;

    /* 净空 = 读数 − 车身半径。下面所有"近不近"的判断都用净空，
     * 这样"减速距离 1.25 m"才真的是"车头离墙 1.25 m"，而不是"车心离墙 1.25 m"。 */
    var R0 = bodyRadius(ctx);
    var cf = clearance(f, R0), cl = clearance(l, R0), cr = clearance(r, R0);
    // 净空 + 制动距离算出来的"当前还敢开多快"
    var vCap = safeSpeed(ctx, cf, cl, cr, vMax, d);

    /* 脱困之后先"直线冲一小段"：只转不走的脱困会立刻退回到原来的
     * 轨道里打转（实测只装云台声呐时，转了 60 秒还在原地画圈）。
     * 认一个方向、硬着头皮走 1.2 秒，才能真的离开那个死循环。 */
    if (this._commitT > 0 && this._unstT <= 0) {
      this._commitT -= dt;
      this.mode = 'commit';
      // 光看侧向净空，不看目标：这一段的目的是"离开"，不是"对准"
      return limit(this._st, Math.min(vCap, vMax * 0.55), 0, dt, ctx);
    }

    /* ---- 朝目标的比例导引（吸引项）----
     * 没有这一项时，cruise 模式只会用 (r-l) 把车身挤到通道中间，
     * 机器人会一路直冲到场地边缘、贴着墙走，目标在侧后方就再也绕不回来
     * （实测在第 3 关绕到右上角差 3.5 m 到不了）。
     * 有了它：前方越空，越敢转向目标；有障碍时被下面的避障项压制。 */
    var bearErr = this._bearingError(ctx);
    var attract = turnGain * wMax * 0.5 * U.clamp(bearErr * 1.6, -1, 1);

    var vT = 0, wT = 0;

    /* ---- 卡死脱困（放在最前面）----
     * 反应式只有"反射"，遇到对称局面就会原地打转：正前方有东西、左右读数又
     * 一样（单束传感器被左右镜像出来的常见情况），转向项永远是同一个方向，
     * 车就在原地画圈 —— 实测第 6 关只装云台声呐时转了 60 秒没挪窝。
     * 真机遇到这种情况要人为给一个"脱困动作"，这里也一样：认一个方向、
     * 原地转够角度、必要时倒一点车，然后再交给反射。 */
    if (this._stuckWatch(ctx, dt)) {
      this.mode = 'unstick';
      wT = this._unstickDir * wMax * 0.85;
      vT = canReverse(ctx, d) ? -fin(p.maxReverse, 0.28) * 0.60 : 0;
      return limit(this._st, vT, wT, dt, ctx);
    }

    /* ---- 贴脸时"原地转到看得见空档为止"（锁存）----
     * 比例式转向有个天生的毛病：绕着障碍物转的时候，障碍物一直停在正前方，
     * 转向量也一直不大不小，结果就是**绕着它画圈**。实测只装云台声呐时，
     * 车在距障碍 0.9 m 的地方绕了 60 秒，一次都没撞，但也一步没前进。
     * 真机驾驶员不会这么干：他会先原地转，直到前方确实空出来再走。
     * 这里就照这个来 —— 一旦贴到 60% 减速距离以内，就锁一个方向，
     * 原地转到前方空出来（或已经转过半圈）为止。 */
    if (!this._turning && cf < stop * 0.60) {
      this._turning = 1; this._turnAcc = 0;
      this._turnDir = (cr >= cl) ? 1 : -1;    // 往更空的一侧转
    }
    if (this._turning) {
      this._turnAcc += Math.abs(this._st.w) * dt;
      if (cf > slow * 0.85 || this._turnAcc > 2.6) this._turning = 0;
    }
    if (this._turning) {
      this.mode = 'turn';
      return limit(this._st, 0, this._turnDir * wMax * 0.75, dt, ctx);
    }

    if (cf < stop * 0.40 && cl < stop * 0.55 && cr < stop * 0.55) {
      /* ---- 左右都堵：倒车脱困 ----
       * 倒车时必须同时转向，否则会原地前后摆动；
       * 往"更空的一侧"偏，倒出来以后再决定去哪。
       * 但倒车本身也要看后方：后面同样贴脸时原地转，别拿车尾去撞墙。 */
      this.mode = 'escape';
      var bias = (cr > cl) ? 1 : -1;          // 右边更空 → 右转（w>0）
      wT = bias * wMax * 0.55;
      vT = canReverse(ctx, d) ? -fin(p.maxReverse, 0.28) * 0.75 : 0;
      if (vT < 0) vT = -Math.min(-vT, Math.abs(safeSpeed(ctx, clearance(d.rear, R0), 9, 9, 1e9)) * 0.75);
    } else if (cf < slow) {
      /* ---- 前方进入减速区：一边减速一边偏转 ---- */
      this.mode = 'steer';
      // 0（刚进入减速区）→ 1（贴脸）
      var urg = U.clamp(1 - (cf - stop * 0.3) / (slow - stop * 0.3), 0, 1);
      /* v2.4.0：这里以前在 safeSpeed 之外又叠了一层"按减速距离线性降速"，
       * 等于同一个理由罚两次 —— 第 5 关（据点，41 件杂物）里车长期落在
       * steer 分支，速度被压到 0.33 m/s 爬完全程，90 秒都到不了目标。
       * safeSpeed 已经按"净空 + 制动距离"算过硬上限，这里只需要留一点余量，
       * 让转向本身也有时间，所以直接取 vCap 的 85%。 */
      vT = vCap * 0.95;
      /* 但"贴到脸上"（< 减速距离的 35%）时，一边往前走一边转向 = 用车身去蹭墙。
       * 差速底盘完全可以原地转，所以这里直接把前进量清零，纯转向脱开。
       * 这一条是课堂上的一个小结论：能原地转的底盘，遇到危险先转再走，比边走边转安全。 */
      if (cf < stop * 0.35) vT = 0;
      // 两侧空隙差决定转向方向与力度：右边更空 → 右转（w>0）
      var gap = (cr - cl) / (Math.abs(cr) + Math.abs(cl) + 0.35);
      wT = turnGain * wMax * 0.5 * U.clamp(gap * 2.2, -1, 1) * (0.35 + 0.65 * urg);
      // 目标在"空隙更大的一侧"时，把吸引项按 (1-urg) 混进来：
      // 离得远时以目标为主，贴脸时以躲开为主
      wT = wT * (0.55 + 0.45 * urg) + attract * (1 - urg) * 0.75;
      // 前方非常近时，至少给一个确定的转向，别犹豫（犹豫=撞上）
      if (cf < stop * 0.6 && Math.abs(wT) < wMax * 0.3) {
        wT = ((cr >= cl) ? 1 : -1) * wMax * 0.55 * (0.4 + urg);
      }
    } else {
      /* ---- 前方开阔：按安全包络给的速度前进，同时朝目标修正航向 ---- */
      this.mode = 'cruise';
      vT = vCap;
      // 两侧贴太近就轻微往中间"挤"一下，走走廊时不至于蹭墙
      var g2 = (cr - cl) / (Math.abs(cr) + Math.abs(cl) + 0.6);
      var corridor = U.clamp(g2 * 2.0, -1, 1) * wMax * 0.25;

      /* 侧向安全距离：读数 < sideSafe 说明车身快贴墙了。
       * 这一项必须能压过目标吸引，否则两个力矩会互相抵消 ——
       * 实测现象：机器人以 0.2 m 的间隙"刮着墙"匀速直行，300 多次碰撞读数，
       * 看起来像卡死。优先级设计：安全 > 目标。 */
      var sideSafe = stop * 0.85;
      var closest = Math.min(cl, cr);
      var urgSide = U.clamp((sideSafe - closest) / sideSafe, 0, 1);
      var away = (cl < cr) ? 1 : -1;                 // 左侧更近 → 右转（w>0）
      var wallTurn = away * wMax * 0.75 * urgSide;

      wT = attract * (1 - 0.85 * urgSide) + wallTurn + corridor * (0.4 * (1 - urgSide));
      if (Math.abs(wT) < wMax * 0.03) wT = 0;
    }
    return limit(this._st, vT, wT, dt, ctx);
  };

  /**
   * 目标方位相对车头的角度误差（-PI~PI，正 = 要右转）。
   * yaw=0 指向 +X，朝向向量 (cos yaw, 0, sin yaw)，w>0 是右转。
   */
  ReactiveBrain.prototype._bearingError = function (ctx) {
    var g = ctx && ctx.goal;
    /* v2.4.0：用"车以为自己在哪"（ctx.pose = 里程计/IMU/UWB 融合出来的估计位姿），
     * 不再直接读 ctx.robot 的真位姿 —— 那是上帝视角。没有定位传感器时，
     * 撞墙会把这份估计越带越偏，控制器也就越走越歪（这是教案里"开环会跑偏"的原型）。 */
    var rb = RL.poseOf ? RL.poseOf(ctx) : ((ctx && ctx.robot) || null);
    if (!g || !rb) return 0;
    var dx = g.x - rb.x, dz = g.z - rb.z;
    if (Math.abs(dx) < 1e-6 && Math.abs(dz) < 1e-6) return 0;
    var want = Math.atan2(dz, dx);
    return U.wrapAngle(want - rb.yaw);
  };

  /* =================================================================
   * 控制器 3：沿墙走（PID）
   * =================================================================
   * 思想：把"贴着墙走"变成一个控制问题 —— 让侧向距离恒定。
   *   error = targetGap - 侧向距离       （正 = 太靠近墙了，需要转开）
   *   w = kp·error + ki·∫error + kd·d(error)/dt
   * PID 三项各自的作用（课堂上要讲）：
   *   P 比例：离目标越远修正越猛，但会稳不住、来回摆
   *   I 积分：慢慢积累，消掉"总是差 5cm"的稳态误差（墙是斜的时候尤其明显）
   *   D 微分：看到误差正在快速变化就提前刹车，抑制超调（阻尼）
   * 抗噪：读数做一阶低通 + 幽灵远点过滤；积分项要限幅（否则饱和后要很久才退出来）。
   * ================================================================= */
  var SPEC_WALLFOLLOW = {
    id: 'wallfollow', name: '沿墙跟随',
    desc: 'PID 保持恒定贴墙距离（默认跟左墙）：P 修偏差、I 消除稳态误差、D 抑制超调。前方受阻则转向离开墙。',
    levelHint: '第 4 关（闭环控制 / PID）',
    params: [
      { key: 'targetGap', label: '贴墙距离', min: 0.3, max: 1.2, step: 0.05, def: 0.55, unit: 'm' },
      { key: 'kp', label: 'P 比例', min: 0, max: 4, step: 0.1, def: 2.0, unit: '' },
      { key: 'ki', label: 'I 积分', min: 0, max: 2, step: 0.05, def: 0.35, unit: '' },
      { key: 'kd', label: 'D 微分', min: 0, max: 1.5, step: 0.05, def: 0.45, unit: '' },
      { key: 'side', label: '跟哪侧墙（0自动/1左/2右）', min: 0, max: 2, step: 1, def: 1, unit: '' }
    ]
  };

  function WallBrain(spec, params) {
    this.id = spec.id; this.name = spec.name; this.desc = spec.desc;
    this.levelHint = spec.levelHint; this.spec = spec;
    this.params = params;
    this._st = { v: 0, w: 0 };
    this.reset();
  }
  WallBrain.prototype.reset = function () {
    this._st.v = 0; this._st.w = 0;
    this._side = NaN; this._front = NaN; this._errI = 0; this._errPrev = NaN;
    this._wall = 1;      // 当前跟的墙：1 左 / -1 右（给 UI 显示用）
    this.mode = 'follow';
    /* 接近角 φ 的估计器：每 ~0.12 秒用"这段时间走了多远 + 侧向距离变了多少"
     * 反推车头与墙的夹角。噪声靠拉长采样窗口压住（单帧噪声 1.2cm ÷ 1/120s
     * 会变成 1.4 m/s 的假速度，直接微分完全不可用）。 */
    this._phi = 0;           // 估计值（弧度），>0 表示车头正朝墙里扎
    this._phiCmd = 0;        // 上一步下发的目标接近角（给 UI/调试看）
    this._phiT = 0;          // 采样计时
    this._phiSide = NaN; this._phiX = NaN; this._phiZ = NaN;
    return this;
  };
  WallBrain.prototype.step = function (obs, dt, ctx) {
    var p = robotParams(ctx);
    var vMax = fin(p.maxSpeed, 0.62);
    var wMax = fin(p.maxOmega, 2.6);
    var R = fin((C.sensor && C.sensor.range), 4.0);
    var d = dist(obs);

    /* ---- 选墙 ---- */
    var mode = this.params.side;
    if (mode === 1) this._wall = 1;
    else if (mode === 2) this._wall = -1;
    else this._wall = (d.left <= d.right) ? 1 : -1;   // 自动：跟更近的那侧

    var rawSide = (this._wall > 0) ? d.left : d.right;
    var rawFront = d.front;

    /* ---- 抗噪：先过滤幽灵远点，再一阶低通 ---- */
    rawSide = robust(this._side, rawSide, R);
    rawFront = robust(this._front, rawFront, R);
    this._side = lp(this._side, rawSide, 9, dt);
    this._front = lp(this._front, rawFront, 11, dt);
    var side = isFinite(this._side) ? this._side : rawSide;
    var front = isFinite(this._front) ? this._front : rawFront;
    var h = (dt > 0 && isFinite(dt)) ? dt : C.sim.dt;
    var gap = this.params.targetGap;
    var range = (C.sensor && C.sensor.range) || 4.0;

    /* 侧向读数贴着量程上限 → 这一侧根本没有墙可跟。
     * 这一条是必需的：空旷场地上 side 恒等于 4.0m，误差 e = 0.55-4 = -3.45，
     * 乘 kp=2 就是 -6.9 rad/s，机器人只会满舵原地转圈。没有墙的时候
     * "保持 0.55m 距离"是个无解的目标，只能先去找一堵墙。 */
    var hasWall = side < range * 0.94;
    if (!hasWall) this._errI = 0;

    /* ---- PID：输入是"离墙距离误差"，输出是"转向力度" ----
     * 三道必须有的保护（都是实测踩出来的，缺一道就退化成原地打转）：
     *   ① 死区：|误差| < 12cm 时不动方向。声呐本身有 1.2cm 噪声，
     *      没有死区车会贴着目标值来回抖。
     *   ② 输出限幅：最多一半角速度。原来只做 tanh 软饱和，离墙 2m 时
     *      u 已经超过 wMax，转弯半径只剩 0.24m，实测 maze 关 20 秒只挪
     *      0.85m、64% 的步都是满舵。
     *   ③ 积分限幅 + 死区内不积分：误差长期偏一侧时 I 项会一直涨，
     *      一旦饱和方向就被永久锁死。 */
    var e = side - gap;                     // 正=离墙太远，负=太近
    var dead = 0.12;
    var eA = Math.abs(e) - dead;
    if (eA < 0) eA = 0;

    if (eA > 0) this._errI = U.clamp(this._errI + e * h, -0.30, 0.30);
    else this._errI *= 0.94;                 // 死区内慢慢泄放，避免残留
    var dE = isFinite(this._errPrev) ? U.clamp((e - this._errPrev) / h, -3, 3) : 0;
    this._errPrev = e;
    // 微分项对读数噪声极敏感（h 只有 1/120 s），先限幅再低通
    this._dFilt = lp(this._dFilt, dE, 8, dt);

    var uMag = this.params.kp * 0.42 * eA +
      this.params.ki * 0.8 * Math.abs(this._errI) +
      this.params.kd * 0.10 * (isFinite(this._dFilt) ? Math.abs(this._dFilt) : 0);

    /* 符号：离墙太远(e>0)就要朝墙转。跟左墙(wall=1)朝墙=左转=w<0，
     * 跟右墙(wall=-1)朝墙=右转=w>0，所以 w = -wall * sign(e) * uMag。 */
    var wCap = wMax * 0.5;
    var wRaw = -this._wall * (e > 0 ? 1 : -1) * uMag;
    var wT = wCap * Math.tanh(wRaw / wCap);

    /* ---- "旁边真的有墙吗"：这是关键的一条 ----
     * 45° 斜前方的声呐会同时看到"脚边的墙"和"几米外一个墙角"，而这两者
     * 走的是完全相反的动作：
     *   墙在脚边 → 快撞上了 → 转向离开
     *   墙在远处 → 朝它开过去 → 转向靠近
     * 分不清这两件事，控制器就会对着一个永远追不上的墙角原地画圈
     * （实测：maze 关出生点左前方 1.63m 是个墙角，机器人一路左转，
     *  侧向读数反而从 1.61 涨到 2.95，20 秒只挪 1.8m）。
     * 判据：只有当侧向读数落在 [gap, gap×2.2] 这个"确实有一堵墙在旁边"
     * 的窄带里，才去调节距离；落在窄带之外就直行，等墙自己进到旁边来。 */
    var nearBand = gap * 2.2;
    var alongside = hasWall && side <= nearBand;
    if (!alongside) {
      // 没墙在旁边：不追，直行；但侧向已经贴脸时还是要躲
      wT = (hasWall && side < gap) ? wT : 0;
      this._errI = 0;
    }

    /* ---- 前向速度：转向越大越慢；前方越近越慢 ---- */
    var vT = vMax * U.clamp(1 - 0.7 * Math.abs(wT) / wMax, 0.5, 1);
    if (!hasWall) vT = vMax * 0.9;
    if (side < gap * 0.55) vT *= 0.75;
    /* 前方距离直接限速：1.1m 开始减速、0.45m 停住。
     * 原来只在 front < 0.63m 时才减速，以 0.62m/s 冲过去只剩 1 秒反应时间，
     * 实测 maze 关 60 秒撞 82 次。 */
    vT = Math.min(vT, vMax * U.clamp((front - 0.45) / 0.65, 0, 1));

    this.mode = hasWall ? 'follow' : 'seek';
    if (front < 1.20) {
      /* 前方受阻：朝**更空的那一侧**转。
       * 这里不能用"朝离开所跟墙的方向"——前方那堵墙跟左侧跟的那堵墙根本
       * 不是同一堵，按后者转会直接撞上去（实测撞 82 次就是这么来的）。 */
      this.mode = 'turn';
      var open = (d.right >= d.left) ? 1 : -1;   // 1=右转，-1=左转
      wT = open * wMax * 0.78;
      vT = Math.min(vT, vMax * 0.40);
      if (front < 0.6) vT = 0;
    }

    // 死区：抑制"贴着目标值来回抖"（噪声永远不可能正好等于 0）
    if (Math.abs(wT) < wMax * 0.02) wT = 0;
    return limit(this._st, vT, wT, dt, ctx);
  };

  /* =================================================================
   * 控制器 4：向量场 / 人工势场
   * =================================================================
   * 思想：把整个场地想成一张"坡"，目标点是最低点（吸引），障碍是山峰（排斥）。
   * 机器人只要"顺着坡往下走"就能到目标 —— 看起来像水往低处流。
   *
   *   总向量 = kAtt · 指向目标的单位向量
   *          + Σ kRep · (1/d − 1/repRange) · 背离障碍的单位向量      (d < repRange 时)
   *
   * 优点：数学漂亮，一行公式搞定吸引 + 排斥，而且天然"平滑"。
   * 致命缺点：**局部极小值**。
   *   想象目标在一堵 U 形墙的凹槽里：吸引和排斥刚好互相抵消，
   *   合力为零 → 机器人卡在原地不动，明明"上坡"就能出去，但它不会上坡。
   * 解决办法（本实现采用的）：**跳出局部极小**
   *   监视最近一段时间内的净位移；如果连续 N 步几乎没动，
   *   就判定卡住了 → 随机选一个方向"随机游走"一小段时间（并停掉排斥的吸附），
   *   走够距离再恢复正常势场。这是机器人领域最朴素的 escape 策略，
   *   更高级的做法是导航函数 / 随机树，但那个就不适合一节课讲完了。
   * ================================================================= */
  var SPEC_VECTOR = {
    id: 'vectorfield', name: '向量场（势场）',
    desc: '目标吸引 + 障碍排斥合成一个方向，再解算成速度。遇到凹形障碍会卡在局部极小值时，自动切随机游走脱困。',
    levelHint: '第 5 关（势场 / 局部极小值）',
    params: [
      { key: 'kAtt', label: '引力增益', min: 0.2, max: 3, step: 0.1, def: 1.0, unit: '×' },
      { key: 'kRep', label: '斥力增益', min: 0.2, max: 4, step: 0.1, def: 1.8, unit: '×' },
      { key: 'repRange', label: '斥力半径', min: 0.5, max: 2.5, step: 0.05, def: 1.20, unit: 'm' }
    ]
  };

  function VectorBrain(spec, params) {
    this.id = spec.id; this.name = spec.name; this.desc = spec.desc;
    this.levelHint = spec.levelHint; this.spec = spec;
    this.params = params;
    this._st = { v: 0, w: 0 };
    this.reset();
  }
  VectorBrain.prototype.reset = function () {
    this._st.v = 0; this._st.w = 0;
    this._lastX = NaN; this._lastZ = NaN;
    this._stillT = 0;        // 已经"几乎没动"多久（秒）
    this._escapeT = 0;       // 脱困剩余时间（秒）
    this._escapeW = 0;       // 脱困时固定的转向
    this.mode = 'attract';
    this.stuckCount = 0;
    return this;
  };
  /** 障碍方向表：相对机器人前方的角度（0=正前，+为右，与 sensors.js 一致） */
  var OB_DIRS = [
    { a: 0, k: 'front' },
    { a: -Math.PI / 2, k: 'left' },
    { a: Math.PI / 2, k: 'right' },
    { a: Math.PI, k: 'rear' }
  ];
  VectorBrain.prototype.step = function (obs, dt, ctx) {
    var p = robotParams(ctx);
    var vMax = fin(p.maxSpeed, 0.62);
    var wMax = fin(p.maxOmega, 2.6);
    var h = (dt > 0 && isFinite(dt)) ? dt : C.sim.dt;
    var d = dist(obs);
    var R = fin((C.sensor && C.sensor.range), 4.0);

    /* ---- 机器人位姿与目标（没有就退化成"一直往前"） ----
     * 位姿用估计值 ctx.pose（见 RL.poseOf），不是真值。 */
    var pose = RL.poseOf ? RL.poseOf(ctx) : ((ctx && ctx.robot && ctx.robot.pose) ? ctx.robot.pose : null);
    var x = pose ? fin(pose.x, 0) : 0;
    var z = pose ? fin(pose.z, 0) : 0;
    var yaw = pose ? fin(pose.yaw, 0) : 0;
    var goal = (ctx && ctx.goal) || null;
    var hasPose = !!(pose && goal);

    /* ---- 1) 引力：世界坐标里指向目标 ---- */
    var ax = 0, az = 0, distGoal = NaN;
    if (hasPose) {
      var gx = fin(goal.x, 0) - x, gz = fin(goal.z, 0) - z;
      distGoal = Math.sqrt(gx * gx + gz * gz);
      if (distGoal > 1e-4) {
        // 远处满力吸引，近处按距离收力（免得冲过头在目标附近绕着抖）
        var aMag = this.params.kAtt * Math.min(1, distGoal / 0.9 + 0.25);
        ax += gx / distGoal * aMag;
        az += gz / distGoal * aMag;
      }
    } else {
      // 没有目标信息：朝"前方"走（相当于只做避障）
      ax += Math.cos(yaw) * this.params.kAtt * 0.6;
      az += Math.sin(yaw) * this.params.kAtt * 0.6;
    }

    /* ---- 2) 斥力：世界里背离障碍 ---- */
    var kRep = this.params.kRep, repR = this.params.repRange;
    var rx = 0, rz = 0;
    for (var i = 0; i < OB_DIRS.length; i++) {
      var dd = d[OB_DIRS[i].k];
      if (!(dd > 1e-3) || dd >= repR) continue;
      // (1/d − 1/repRange)：远处为 0、贴脸时急剧变大（经典的 Khatib 势场斥力）
      var mag = kRep * (1 / Math.max(dd, 0.15) - 1 / repR);
      if (!isFinite(mag) || mag <= 0) continue;
      // 局部角度 → 世界角度，方向取"从障碍指向机器人"（即反向）
      var wa = yaw + OB_DIRS[i].a;
      rx += -Math.cos(wa) * mag;
      rz += -Math.sin(wa) * mag;
    }
    // 斥力封顶，否则贴墙瞬间会得到荒谬的巨大向量
    var rl = Math.sqrt(rx * rx + rz * rz);
    var rCap = 6;
    if (rl > rCap) { rx = rx / rl * rCap; rz = rz / rl * rCap; }

    /* ---- 3) 局部极小值检测 ---- */
    this.mode = 'attract';
    var moved = 0;
    if (isFinite(this._lastX)) {
      moved = Math.sqrt((x - this._lastX) * (x - this._lastX) + (z - this._lastZ) * (z - this._lastZ));
    }
    this._lastX = x; this._lastZ = z;

    var nearGoal = hasPose && distGoal < 0.75;
    if (!nearGoal && this._escapeT <= 0) {
      /* 卡住判据必须用**速度**，不能用"每步位移"。
       * 原来写的是 moved < 0.012 * (h / C.sim.dt)：本意是"每 1/120 秒挪不到
       * 1.2cm 就算卡住"，可换算成速度是 1.44 m/s —— 比最高车速 0.62 m/s 还高。
       * 结果机器人全速前进时每步也只走 0.0052m，被判成"一直卡着"，全程在
       * escape 分支里倒车（实测 maze 关 20 秒只挪 1.3m、58% 的步都在逃逸）。
       * 现在直接比速度：低于最高车速的 18%（且不低于 0.06 m/s）才累计。 */
      var stillSpeed = Math.max(0.06, vMax * 0.18);
      var speedNow = (h > 0) ? (moved / h) : 0;
      /* 只有"本来想往前走"的时候才算卡住。原地转向（目标在侧后方、正在掉头）
       * 本来就该几乎不动，把它算成卡住会触发无谓的倒车脱困，
       * 实测让 arena 关的净前进量掉了一半。 */
      if ((this._lastSpeedK || 1) > 0.25 && speedNow < stillSpeed) this._stillT += h;
      else this._stillT = Math.max(0, this._stillT - h * 2.2);
      if (this._stillT > 0.85) {
        // 连续 0.85 s 净位移都不够 → 判定"卡住了"，开始脱困
        this.stuckCount++;
        this._stillT = 0;
        this._escapeT = 0.85 + Math.random() * 0.6;
        this._escapeW = (Math.random() < 0.5 ? -1 : 1) * (0.55 + Math.random() * 0.45);
        this._escapeRef = Math.random() < 0.5 ? -1 : 1;
      }
    }

    /* ---- 4) 合成 → (v, w) ---- */
    var vT, wT;
    if (this._escapeT > 0) {
      /* 脱困：一边缓慢倒车一边大角度转向，把机器人从凹槽里"摇"出来 */
      this.mode = 'escape';
      this._escapeT -= h;
      vT = -fin(p.maxReverse, 0.28) * 0.7;
      wT = this._escapeW * wMax * 0.8;
    } else {
      var vx = ax + rx, vz = az + rz;
      var mag2 = Math.sqrt(vx * vx + vz * vz);
      if (mag2 < 1e-6) {
        // 合力为零（正好平衡）：给个确定性的探测转向，别原地发呆
        this.mode = 'balance';
        vT = 0;
        wT = wMax * 0.5 * (this._escapeRef || 1);
      } else {
        // 世界方向 → 相对机器人前方的角度误差
        var desired = Math.atan2(vz, vx);
        var err = U.wrapAngle(desired - yaw);          // 正 = 目标在右
        // 前方障碍贴脸时，先转再走
        var clear = U.clamp((d.front - 0.35) / 0.9, 0, 1);
        // 角度误差大 → 原地转；误差小 → 全力前进
        var cosE = Math.cos(err);
        var speedK = U.clamp(cosE, 0, 1) * (0.35 + 0.65 * clear);
        this._lastSpeedK = speedK;
        vT = vMax * speedK;
        wT = U.clamp(err * 2.6, -1, 1) * wMax * (0.55 + 0.45 * (1 - speedK));
        // 目标在身后：只有在"前面还堵着、后面是空的"时候才倒车。
        // 原来只要 |err|>2.5 就倒，结果一路 attract↔backoff 反复切换
        // （实测 maze 关 60 秒 2% 的步在满舵、净位移只有 14m），
        // 目标在身后其实原地转过来就行，差速车掉头只花 1 秒。
        if (Math.abs(err) > 2.2 && d.rear > 1.2 && d.front < 1.2) {
          vT = -fin(p.maxReverse, 0.28) * 0.8;
          wT = U.clamp(err, -1, 1) * wMax * 0.35;
          this.mode = 'backoff';
        }
        // 贴脸保护：前方 0.45 m 内一律不许前进
        if (d.front < 0.45 && vT > 0) {
          vT = 0;
          wT = (d.right >= d.left ? 1 : -1) * wMax * 0.6;
          this.mode = 'blocked';
        }
      }
    }
    return limit(this._st, vT, wT, dt, ctx);
  };

  /* =================================================================
   * 工厂
   * ================================================================= */
  // 给"参数面板型"控制器统一补 setParam
  attachSetParam(ReactiveBrain);
  attachSetParam(WallBrain);
  attachSetParam(VectorBrain);
  var SPECS = [SPEC_MANUAL, SPEC_REACTIVE, SPEC_WALLFOLLOW, SPEC_VECTOR];
  var CTORS = {
    manual: ManualBrain,
    reactive: ReactiveBrain,
    wallfollow: WallBrain,
    vectorfield: VectorBrain,
  };

  var Brain = RL.Brain = {
    /** 控制器清单（含参数定义，UI 用它生成滑块） */
    list: SPECS,

    ids: ['manual', 'reactive', 'wallfollow', 'vectorfield'],

    /**
     * 造一个控制器。
     * @param {string} id
     * @param {object} params 覆盖默认参数（不合法的值会被忽略）
     */
    make: function (id, params, opts) {
      var key = (id || 'manual') + '';
      var spec = null;
      for (var i = 0; i < SPECS.length; i++) if (SPECS[i].id === key) spec = SPECS[i];
      if (!spec) {
        if (global.console) global.console.warn('[RL.Brain] 未知控制器: ' + id + '，退回手动');
        spec = SPEC_MANUAL;
      }
      var p = mergeParams(spec, params);
      var Ctor = CTORS[spec.id];
      var b = new Ctor(spec, p, opts);
      // 统一补上几个便利字段
      b.specParams = spec.params;
      b.defaults = defaults(spec);
      return b;
    },

    /** 取参数定义（UI 渲染滑块用） */
    params: function (id) {
      for (var i = 0; i < SPECS.length; i++) if (SPECS[i].id === id) return SPECS[i].params;
      return [];
    },

    /** 取一段中文说明（UI 的 #panel-brain 用） */
    describe: function (id) {
      for (var i = 0; i < SPECS.length; i++) if (SPECS[i].id === id) {
        return { id: SPECS[i].id, name: SPECS[i].name, desc: SPECS[i].desc, levelHint: SPECS[i].levelHint };
      }
      return null;
    }
  };

})(typeof window !== 'undefined' ? window : this);
