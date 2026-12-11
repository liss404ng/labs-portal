/* =============================================================
 * robot-lab-2d / js/robot2d.js
 * 2D 机器人：差速运动学（与 3D 版逐行相同）+ 俯视图绘制
 *
 * 为什么运动学不能改：学生手册里的所有实验都建立在
 * 「v=(vl+vr)/2、w=(vr-vl)/轮距、走 12 米会偏两三米」这些结论上。
 * 两个版本必须给出**同一个数字**，否则教师没法混用教材。
 * 所以 step() 里的加速度限幅、打滑、碰撞推出、电量消耗
 * 全部照搬 robot.js，只把「设置 mesh 位置」换成「记下 pose」。
 * ============================================================= */
(function (global) {
  'use strict';
  var RL = global.RL;
  var U = RL.util;
  var C = RL.CONFIG;
  var PI = Math.PI;

  var Robot2D = RL.Robot2D = function Robot2D(world) {
    this.world = world;
    this.modules = JSON.parse(JSON.stringify(RL.DEFAULT_MODULES));
    this.params = RL.computeRobotParams(this.modules);

    this.x = 0; this.z = 0; this.yaw = 0;
    this.v = 0; this.w = 0;
    this.vl = 0; this.vr = 0;
    this.collided = false;
    this.collisionCount = 0;
    this._hitCd = 0;
    this.odomL = 0; this.odomR = 0;

    /* ---- 自定位（v2.4.0）----
     * 车自己"以为"的位姿。真机上车不知道自己的真坐标，只靠轮速里程计推算：
     * 走直了积距离、转弯积差速，撞一下墙车身被推开，但轮子没转 —— 这个角度
     * 里程计是看不见的，于是"我以为在哪"和"实际在哪"越差越远。
     * 这就是为什么"把传感器全卸掉，车还能开到终点"是个 bug：以前控制器拿的是
     * 上面那个真位姿（this.x/this.z/this.yaw），等于开了上帝视角。
     * 现在控制器只看 est；装了 IMU（绝对方位）或 UWB（绝对坐标）才会被拉回来。 */
    this.est = { x: 0, z: 0, yaw: 0 };
    this._kS = 1.002;              // 轮径标定误差 0.2%：里程计的量程误差
    this.battery = C.robot.batteryFull;
    this.batteryDrain = 0;
    this.powerUse = 0;            // 当前瞬时功耗系数（v2.3，供仪表/遥测显示）
    this.terrain = 'floor';       // 脚下地形 id（v2.3）
    this._emptyWarned = false;

    /* 视觉：LED 颜色、轮胎转角（纯装饰，不参与物理） */
    this._ledFlash = null;
    this._ledCur = 0x34d399;
    this._wheelPhase = 0;
    this._tilt = 0;
  };

  var P = Robot2D.prototype;

  P.setPose = function (x, z, yaw) {
    this.x = x; this.z = z; this.yaw = U.wrapAngle(yaw);
    this.v = 0; this.w = 0; this.vl = 0; this.vr = 0;
    this.collided = false;
    this._hitCd = 0;
    // 复位时车停在已知起点：里程计从这里起算
    if (this.est) { this.est.x = this.x; this.est.z = this.z; this.est.yaw = this.yaw; }
  };

  /* ---- 多传感器融合（每帧、在控制器之前调用一次）----
   * 只有里程计时：est 就是纯积分的航位推算，撞墙越多越离谱。
   * 装 IMU：磁力计给绝对方位，航向误差被拉回来（一阶互补滤波）。
   * 装 UWB：给绝对坐标，位置误差被拉回来（偶尔丢帧时按里程计继续推）。
   * obs 为空或对应模块没装，就不做任何修正。 */
  P.estimate = function (dt, obs) {
    var e = this.est;
    if (!e) return null;
    if (obs && obs.imu) {
      var dy = U.wrapAngle((obs.imu.yaw || 0) - e.yaw);
      e.yaw = U.wrapAngle(e.yaw + dy * 0.35);
    }
    if (obs && obs.pose) {
      e.x += ((obs.pose.x || 0) - e.x) * 0.50;
      e.z += ((obs.pose.z || 0) - e.z) * 0.50;
    }
    return e;
  };

  Object.defineProperty(P, 'pose', {
    get: function () {
      return { x: this.x, z: this.z, yaw: this.yaw, v: this.v, w: this.w, vl: this.vl, vr: this.vr };
    },
    configurable: true
  });

  P.heading = function () {
    return { x: Math.cos(this.yaw), z: Math.sin(this.yaw) };
  };

  P.setModule = function (slot, moduleId) {
    var m = RL.MODULES[moduleId];
    if (!m) return false;
    /* 'none' 是通用空置件：它对任何槽位都合法（顶部槽也要能拆空）。 */
    if (moduleId !== 'none' && m.slot !== slot) return false;
    this.modules[slot] = moduleId;
    this.params = RL.computeRobotParams(this.modules);
    return true;
  };

  /* ---------------- 步进（与 3D 版 robot.js:361-428 完全相同） ---------------- */
  P.step = function (dt, cmd) {
    var p = this.params;

    /* ---- 脚下是什么地面（v2.3）----
     * 地形只改系数，不改碰撞：同一套运动学，换地面就换"身子"。
     *   speedK = 1 - (1 - 地形速度) × (1 - 越野能力)
     * 越野能力 0.80 的四驱几乎不吃减速，0.05 的竞速窄轮几乎全吃。
     * 没有地形系统的关卡 terrainAt 恒返回硬地，speedK = 1，行为不变。 */
    var tf = (this.world && this.world.terrainAt) ? this.world.terrainAt(this.x, this.z) : null;
    if (!tf) tf = (RL.TERRAIN && RL.TERRAIN.floor) || null;
    var rough = (p.rough || 0);
    var speedK = 1 - (1 - (tf ? tf.speed : 1)) * (1 - rough);
    /* 电量见底：速度再打个对折，让学生真的能看见"没电了" */
    if (this.battery <= 0) speedK *= 0.45;

    var vCap = p.maxSpeed * speedK;
    var vRev = p.maxReverse * speedK;
    var vT = U.clamp(cmd && cmd.v || 0, -vRev, vCap);
    var wT = U.clamp(cmd && cmd.w || 0, -p.maxOmega, p.maxOmega);

    /* 阿克曼转向：停着转不动，必须先走起来才能拐弯。
     * 这里用 |v| / 0.18 做软过渡，避免在起停瞬间方向"咔"一下跳变。 */
    if (p.turnInPlace === false) {
      wT *= U.clamp(Math.abs(this.v) / 0.18, 0, 1);
    }

    var dv = vT - this.v;
    var maxDv = p.accel * dt;
    this.v += U.clamp(dv, -maxDv, maxDv);
    var dw = wT - this.w;
    var maxDw = p.angAccel * dt;
    this.w += U.clamp(dw, -maxDw, maxDw);

    /* 打滑 = 轮子本身的误差 + 地形附加误差（抓地补偿能抵掉一部分）
     *   slipAdd：绝对附加量      slipMul：把原有打滑再乘一遍 */
    var slip = p.slip
      + (tf ? tf.slipAdd : 0) * (1 - (p.slipTol || 0))
      + p.slip * ((tf ? tf.slipMul : 1) - 1);
    if (slip < 0) slip = 0;
    this.terrain = tf ? tf.id : 'floor';
    this.vl = this.v - this.w * p.wheelBase / 2;
    this.vr = this.v + this.w * p.wheelBase / 2;
    if (slip > 0) {
      this.vl += U.gauss() * slip * 0.02;
      this.vr += U.gauss() * slip * 0.02;
    }
    this.odomL += this.vl / p.wheelRadius * dt;
    this.odomR += this.vr / p.wheelRadius * dt;

    /* 里程计推算"我以为的位姿"：只用轮子走过的距离和差速，不看真实位移 */
    var ds = (this.vl + this.vr) * 0.5 * dt * this._kS;
    var dyaw = (this.vr - this.vl) * dt / p.wheelBase * this._kS;
    if (this.est) {
      this.est.yaw = U.wrapAngle(this.est.yaw + dyaw);
      this.est.x += Math.cos(this.est.yaw) * ds;
      this.est.z += Math.sin(this.est.yaw) * ds;
    }

    var nx = this.x + this.v * Math.cos(this.yaw) * dt;
    var nz = this.z + this.v * Math.sin(this.yaw) * dt;
    var nyaw = U.wrapAngle(this.yaw + this.w * dt);

    var b = this.world && this.world.bounds;
    this.collided = false;
    this._cnx = 0; this._cnz = 0;
    if (this._hitCd > 0) this._hitCd -= dt;

    /* ---- 分段推进 + 逐段解算 ----
     * 原实现是"一步走完整段位移，再退出重叠"，位移超过半径时会跨过薄墙
     * （墙只有 0.30 米厚，机器人半径 0.19）。这里把位移切成每段不超过
     * 0.4 个半径的小段，逐段检测，速度再快也不会一步跨过障碍物。 */
    var r0 = p.radius;
    var dxTot = nx - this.x;
    var dzTot = nz - this.z;
    var travel = Math.sqrt(dxTot * dxTot + dzTot * dzTot);
    var segLen = r0 * 0.4;
    var segs = 1;
    if (travel > segLen) segs = Math.min(12, Math.ceil(travel / segLen));
    if (segs < 1) segs = 1;

    var cx = this.x, cz = this.z;
    for (var s = 0; s < segs; s++) {
      cx += dxTot / segs;
      cz += dzTot / segs;

      if (b) {
        var rr = p.radius;
        if (cx < b.minX + rr) { cx = b.minX + rr; this._hit(cx, cz); this._cnx = 1; this._cnz = 0; }
        if (cx > b.maxX - rr) { cx = b.maxX - rr; this._hit(cx, cz); this._cnx = -1; this._cnz = 0; }
        if (cz < b.minZ + rr) { cz = b.minZ + rr; this._hit(cx, cz); this._cnx = 0; this._cnz = 1; }
        if (cz > b.maxZ - rr) { cz = b.maxZ - rr; this._hit(cx, cz); this._cnx = 0; this._cnz = -1; }
      }

      if (this.world && this.world.collide) {
        for (var iter = 0; iter < 4; iter++) {
          /* 优先按"陷得最深的那一个"往外推：两个障碍物夹住时
           * 加权平均会互相抵消，把机器人从墙里挤出去。 */
          var w = this.world.collideWorst
            ? this.world.collideWorst(cx, cz, p.radius) : null;
          if (w && w.hit && w.pen > 1e-5) {
            cx += w.nx * (w.pen + 0.0005);
            cz += w.nz * (w.pen + 0.0005);
            this._hit(cx, cz);
            this._cnx = w.nx; this._cnz = w.nz;
            continue;
          }
          var c = this.world.collide(cx, cz, p.radius);
          if (!c || !c.hit) break;
          cx += c.nx * (c.pen + 0.001);
          cz += c.nz * (c.pen + 0.001);
          this._hit(cx, cz);
          this._cnx = c.nx; this._cnz = c.nz;
        }
      }
    }

    nx = cx; nz = cz;

    /* ---- 碰撞响应：分清"撞上去"和"贴着蹭" ----
     * 老版本只要接触就 this.v *= 0.35; this.w *= 0.6，于是一旦贴着墙，
     * 每帧速度被砍 65%、角速度被砍 40% —— 车想转出来也转不动，只能沿着墙
     * 一路刮到底。实测：环阵在第 3 关就是被这么磨出 20 多次碰撞的，
     * 而舵机转向指令明明是满偏（wT≈0.7）却输出 w=0.00。
     *
     * 现在按"速度在接触法线上的分量"分级：
     *   · 正撞（分量大）→ 按比例吃掉前进速度，这才是"撞墙"；
     *   · 纯切向蹭墙（分量≈0）→ 只加一点摩擦，**绝不动角速度**，
     *     差速底盘贴着墙照样能原地转开（这也是课堂上可以讲的一点）。
     */
    if (this.collided) {
      var cnx = this._cnx, cnz = this._cnz;
      var vx = this.v * Math.cos(this.yaw), vz = this.v * Math.sin(this.yaw);
      var into = -(vx * cnx + vz * cnz);          // >0：正在往障碍里钻
      if (!(into > 0)) into = 0;
      var loss = U.clamp(into / 0.22, 0, 1) * (1 - C.sim.collideBounce);
      this.v *= (1 - loss);
      this.v *= 0.995;                            // 切向摩擦
      var wLoss = U.clamp(into / 0.40, 0, 1) * 0.45;
      this.w *= (1 - wLoss);
      /* 只有"真撞"才算一次碰撞：贴着墙滑行不算，否则一次刮墙会被记成几十次 */
      if (into > 0.06 && this._hitCd <= 0) {
        this._hitCd = 0.25;
        this.collisionCount++;
        this._ledFlash = { color: 0xf87171, t: 0.35 };
        /* 撞墙这一下，车身被墙"拧"了一下，但左右轮转过的圈数一点没变 ——
         * 里程计对此完全无知，航向从此带上一个再也回不来的误差。
         * 撞得越狠丢得越多；干净跑完全程的车几乎没有这个误差项。
         * 这正是"只靠里程计、不装定位传感器"的车越走越偏的原因，
         * 也是"把传感器全卸掉就别指望它还能自己开到终点"的物理依据。 */
        if (this.est) {
          this.est.yaw = U.wrapAngle(this.est.yaw + U.gauss() * 0.012 * Math.min(1, into / 0.35));
        }
      }
    }

    this.x = nx; this.z = nz; this.yaw = nyaw;

    /* 耗电（v2.3 重做）：
     *   baseRate  基础 8% + 速度 40% + 转向 8%（%每秒，站着不动也在耗）
     *   powerUse  相对倍数 = 轮组系数 × 地面系数 —— 遥测里显示的 ×N 就是这个
     * 原来这里写死 0.02，一分钟只掉 1~2%，学生根本看不到电量有差别，
     * "差异化"就无从谈起。现在差速轮组在硬地上全速跑 40 秒约掉 20%。 */
    var baseRate = (0.08 + Math.abs(this.v) * 0.40 + Math.abs(this.w) * 0.08) * (C.robot.batteryRate || 1.5);
    this.powerUse = (p.drain || 1) * (tf ? tf.drain : 1);
    this.batteryDrain += baseRate * this.powerUse * dt / (p.batteryScale || 1);
    this.battery = Math.max(0, C.robot.batteryFull - this.batteryDrain);
    if (this.battery <= 0 && !this._emptyWarned) {
      this._emptyWarned = true;
      if (RL.log) RL.log('电量耗尽：速度降到 45%，快按 R 重置');
    }
  };

  P._hit = function (nx, nz) {
    /* 这里只标记"这一帧接触到了"，不再计数 —— 计数挪到 step() 里，
     * 按"撞进去的冲击速度"决定算不算一次碰撞（贴墙滑行不算）。
     * 冷却 _hitCd 仍然保留在 step() 里用。 */
    this.collided = true;
  };

  P.updateVisual = function (dt) {
    this._wheelPhase += (this.vl + this.vr) * 0.5 / this.params.wheelRadius * dt;
    var targetTilt = U.clamp(-this.v * 0.06, -0.05, 0.05);
    this._tilt = U.damp(this._tilt, targetTilt, 8, dt);
    if (this._ledFlash) {
      this._ledFlash.t -= dt;
      if (this._ledFlash.t <= 0) this._ledFlash = null;
    }
    this._ledCur = this._ledFlash ? this._ledFlash.color
      : (Math.abs(this.v) > 0.02 ? 0x38bdf8 : 0x34d399);
  };

  P.flashLed = function (color, ms) {
    this._ledFlash = { color: color, t: (ms || 300) / 1000 };
  };

  P.reset = function (world) {
    if (world) this.world = world;
    this.collisionCount = 0;
    this.batteryDrain = 0;
    this.battery = C.robot.batteryFull;
    this.powerUse = 0;
    this._emptyWarned = false;
    this.odomL = 0; this.odomR = 0;
    if (this.est) { this.est.x = this.x; this.est.z = this.z; this.est.yaw = this.yaw; }
    this._ledFlash = null;
  };

  /* =============================================================
   *  绘制
   * ============================================================= */

  function ledCss(hex, alpha) {
    var r = (hex >> 16) & 255, g = (hex >> 8) & 255, b = hex & 255;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + (alpha === undefined ? 1 : alpha) + ')';
  }

  /* 机器人的制图风格配色。
   * 车体是"纸"，结构线是"墨"：整体只有明度层次，不出现金属渐变和彩色装饰条。
   * 唯一保留彩色的地方是 LED（它承载"碰撞/正常"的语义），而且压低了饱和度。 */
  var RB = {
    /* 车体是整屏最亮的东西（毕竟是主角），但也没有纯白 ——
     * #9aa693 在暗磷光底上刚好"跳出来"而不刺眼。
     * 结构线用比底色更暗的墨，靠"暗线"而不是"白线"来勾轮廓，
     * 这样看起来像屏幕上的矢量图形，不像贴上去的贴纸。 */
    body: '#9aa693',
    bodyShade: '#82907c',
    ink: '#0b0e0a',
    inkSoft: 'rgba(11,14,10,0.55)',
    inkFaint: 'rgba(11,14,10,0.26)',
    wheel: '#1b201a',
    wheelTick: 'rgba(154,166,147,0.50)'
  };

  /**
   * 画机器人。cam 是 RL.Cam2D。
   * 所有尺寸用米，乘 cam.px 换成像素。
   *
   * 造型思路：把它当成一张"俯视装配图"来画 —— 一块浅色矩形底盘、
   * 一圈墨线、四条轮子、车头一块斜线填充的保险杠、中线一小段朝向刻线。
   * 不用渐变、不用高光、不用圆角（圆角只留极小半径，避免看起来像塑料件）。
   */
  P.draw = function (ctx, cam, opts) {
    opts = opts || {};
    var ppm = cam.ppm;
    var px = cam.sx(this.x);
    var py = cam.sz(this.z);
    var pr = cam.px(this.params.radius);

    /* 视锥剔除：机器人不可能在画布外时要跳过（机器人永远在中心，这里是给全景用的） */
    if (px < -60 || px > cam.w + 60 || py < -60 || py > cam.h + 60) return;

    var bodyLen = cam.px(0.40);   // 沿朝向
    var bodyWid = cam.px(0.34);   // 垂直朝向
    var lw = Math.max(1, ppm * 0.010);

    /* ---- 1. 地面投影：一个偏移的淡色矩形，不做模糊 ---- */
    if (opts.shadows !== false) {
      ctx.save();
      ctx.translate(px + pr * 0.16, py + pr * 0.16);
      ctx.rotate(this.yaw);
      ctx.fillStyle = 'rgba(18,18,14,0.16)';
      ctx.fillRect(-bodyLen / 2, -bodyWid / 2, bodyLen, bodyWid);
      ctx.restore();
    }

    /* ---- 2. 轮子（先在车身下面画，视觉上像被车身压住） ---- */
    var trackHalf = cam.px(this.params.wheelBase / 2);
    var wheelLen = cam.px(0.090);   // 每个轮的直径（沿朝向）
    var wheelWid = cam.px(0.038);

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(this.yaw);

    for (var side = -1; side <= 1; side += 2) {
      ctx.fillStyle = RB.wheel;
      ctx.fillRect(-wheelLen / 2, side * trackHalf - wheelWid / 2, wheelLen, wheelWid);
      /* 轮纹：三条细线，能看出轮子在转（也暗示这是橡胶轮） */
      ctx.strokeStyle = RB.wheelTick;
      ctx.lineWidth = Math.max(0.6, ppm * 0.005);
      for (var t = 0; t < 3; t++) {
        var off = ((this._wheelPhase * 0.10 + t / 3) % 1 - 0.5) * wheelLen * 0.8;
        ctx.beginPath();
        ctx.moveTo(off, side * trackHalf - wheelWid * 0.40);
        ctx.lineTo(off, side * trackHalf + wheelWid * 0.40);
        ctx.stroke();
      }
    }

    /* ---- 3. 底盘：平色 + 墨线，另加一圈内缩的细线（制图里的"厚度"表达） ---- */
    ctx.fillStyle = RB.body;
    ctx.fillRect(-bodyLen / 2, -bodyWid / 2, bodyLen, bodyWid);

    ctx.strokeStyle = RB.ink;
    ctx.lineWidth = lw;
    ctx.strokeRect(-bodyLen / 2, -bodyWid / 2, bodyLen, bodyWid);

    var inset = Math.max(1.2, cam.px(0.022));
    ctx.strokeStyle = RB.inkFaint;
    ctx.lineWidth = Math.max(0.7, lw * 0.6);
    ctx.strokeRect(-bodyLen / 2 + inset, -bodyWid / 2 + inset,
      bodyLen - inset * 2, bodyWid - inset * 2);

    /* ---- 4. 前部保险杠：斜线填充带 ----
     * 原来是一条黄黑警示条。单色后改用"斜线填充"表达同一个意思：
     * 这个区域是碰撞发生的地方，和工程图里标注"危险边"的做法一致。 */
    var bumpLen = Math.max(2.5, cam.px(0.050));
    var bx = bodyLen / 2 - bumpLen;
    var by = -bodyWid / 2 + cam.px(0.02);
    var bh = bodyWid - cam.px(0.04);

    ctx.save();
    ctx.beginPath();
    ctx.rect(bx, by, bumpLen, bh);
    ctx.clip();
    ctx.strokeStyle = RB.ink;
    ctx.lineWidth = Math.max(0.6, ppm * 0.005);
    var step = Math.max(2, ppm * 0.016);
    for (var hx = bx - bh; hx < bx + bumpLen + bh; hx += step) {
      ctx.beginPath();
      ctx.moveTo(hx, by + bh);
      ctx.lineTo(hx + bh, by);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = RB.ink;
    ctx.lineWidth = Math.max(0.7, lw * 0.7);
    ctx.strokeRect(bx, by, bumpLen, bh);

    /* ---- 5. 车身中线：一小段朝向刻线（代替原来的彩色品牌条） ---- */
    ctx.strokeStyle = RB.ink;
    ctx.lineWidth = Math.max(0.7, lw * 0.65);
    ctx.beginPath();
    ctx.moveTo(-bodyLen * 0.36, 0);
    ctx.lineTo(bodyLen * 0.10, 0);
    ctx.stroke();

    /* ---- 6. 朝向箭头：实心三角，明确这是"车头" ---- */
    var arrowTip = bodyLen / 2 + cam.px(0.115);
    ctx.beginPath();
    ctx.moveTo(arrowTip, 0);
    ctx.lineTo(bodyLen / 2 + cam.px(0.030), -cam.px(0.062));
    ctx.lineTo(bodyLen / 2 + cam.px(0.030), cam.px(0.062));
    ctx.closePath();
    ctx.fillStyle = RB.ink;
    ctx.fill();

    /* ---- 7. 模块外观（装配了什么就画什么） ---- */
    this._drawModules(ctx, cam, bodyLen, bodyWid);

    /* ---- 8. LED 指示灯：四个小方点 ----
     * 只有这里保留色相（碰撞=红、正常=青），因为它是学生要读的状态量。
     * 形状从圆点改成方点，和整体制图风格统一。 */
    var ledS = Math.max(1.8, cam.px(0.026));
    var ledX = -bodyLen * 0.36;
    for (var i = 0; i < 3; i++) {
      var ly = (i - 1) * cam.px(0.062);
      ctx.fillStyle = ledCss(this._ledCur, 0.30);
      ctx.fillRect(ledX - ledS / 2, ly - ledS / 2, ledS, ledS);
      ctx.fillStyle = ledCss(this._ledCur, 0.95);
      ctx.fillRect(ledX - ledS * 0.28, ly - ledS * 0.28, ledS * 0.56, ledS * 0.56);
    }

    /* ---- 9. 万向轮：一个小方框 ---- */
    ctx.fillStyle = RB.wheel;
    var cw = Math.max(1.6, cam.px(0.042));
    ctx.fillRect(-bodyLen * 0.30 - cw / 2, -cw / 2, cw, cw);

    ctx.restore();

    /* ---- 10. 碰撞范围圈（调试/教学可选）：虚线，墨色 ---- */
    if (opts.showRadius) {
      ctx.strokeStyle = 'rgba(28,28,24,0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  };

  /**
   * 模块外观：前部模块朝 +X（车头方向），顶部模块画在车身中间。
   *
   * 单色化之后，各模块靠"形状 + 线密度"区分，而不是靠颜色：
   *   超声波 = 两个带内圈的圆（像两只眼睛）
   *   红外   = 两个实心小圆
   *   雷达   = 一个圆 + 一根转动扫线
   *   碰撞开关 = 前部一条粗横线
   *   顶部雷达 = 同心双圆 + 转动标记点
   *   摄像头 = 小方块 + 前端一个圆
   *   九轴 IMU = 小方块 + 内部四等分（像芯片）
   *   电池热插拔 = 一个带正极标记的矩形
   * 只有 LED 与"雷达扫线"保留了一点色相，其余全部墨色。
   */
  P._drawModules = function (ctx, cam, bodyLen, bodyWid) {
    var m = this.modules;
    var ppm = cam.ppm;
    var lw = Math.max(1, ppm * 0.009);

    /* ---------- 前部 ---------- */
    var fx = bodyLen / 2 - cam.px(0.02);

    if (m.front === 'ultrasonic') {
      /* 两只"眼睛"：外圈墨线空心，内圈实心 */
      var eyeR = Math.max(1.8, cam.px(0.032));
      for (var s = -1; s <= 1; s += 2) {
        ctx.beginPath();
        ctx.arc(fx - cam.px(0.04), s * bodyWid * 0.24, eyeR, 0, PI * 2);
        ctx.fillStyle = RB.bodyShade;
        ctx.fill();
        ctx.strokeStyle = RB.ink;
        ctx.lineWidth = lw * 0.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(fx - cam.px(0.04), s * bodyWid * 0.24, eyeR * 0.42, 0, PI * 2);
        ctx.fillStyle = RB.ink;
        ctx.fill();
      }
    } else if (m.front === 'ir') {
      var irR = Math.max(1.5, cam.px(0.024));
      for (var s3 = -1; s3 <= 1; s3 += 2) {
        ctx.beginPath();
        ctx.arc(fx - cam.px(0.035), s3 * bodyWid * 0.20, irR, 0, PI * 2);
        ctx.fillStyle = RB.ink;
        ctx.fill();
      }
    } else if (m.front === 'lidar') {
      /* 雷达转塔：一个圆 + 一条扫描线（角度随模拟时间转） */
      var lr = Math.max(3, cam.px(0.058));
      var cx0 = bodyLen * 0.12;
      ctx.beginPath();
      ctx.arc(cx0, 0, lr, 0, PI * 2);
      ctx.fillStyle = RB.body;
      ctx.fill();
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw;
      ctx.stroke();
      /* 扫线：保留一点点青，学生才看得出"它在扫" */
      var ang = (RL.App && RL.App.world ? RL.App.world.t : 0) * 4.0;
      ctx.beginPath();
      ctx.moveTo(cx0, 0);
      ctx.lineTo(cx0 + Math.cos(ang) * lr * 0.88, Math.sin(ang) * lr * 0.88);
      ctx.strokeStyle = 'rgba(43,87,53,0.85)';
      ctx.lineWidth = Math.max(0.8, lw * 0.7);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx0, 0, Math.max(1, lr * 0.18), 0, PI * 2);
      ctx.fillStyle = RB.ink;
      ctx.fill();
    } else if (m.front === 'bumper') {
      /* 机械碰撞开关：前部一条粗横线 */
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = Math.max(1.6, cam.px(0.018));
      ctx.beginPath();
      ctx.moveTo(bodyLen / 2 - cam.px(0.045), -bodyWid * 0.42);
      ctx.lineTo(bodyLen / 2 - cam.px(0.045), bodyWid * 0.42);
      ctx.stroke();
    } else if (m.front === 'laserRange') {
      /* 激光测距仪：一个小镜头 + 一条细长点划线。
       * 和超声波（两只眼睛）刻意画得不一样：一个镜头、一条线、看得很远。 */
      var lensR = Math.max(1.8, cam.px(0.030));
      ctx.beginPath();
      ctx.arc(fx - cam.px(0.045), 0, lensR, 0, PI * 2);
      ctx.fillStyle = RB.bodyShade;
      ctx.fill();
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw * 0.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(fx - cam.px(0.045), 0, lensR * 0.38, 0, PI * 2);
      ctx.fillStyle = RB.ink;
      ctx.fill();
      ctx.strokeStyle = 'rgba(28,28,24,0.42)';
      ctx.lineWidth = Math.max(0.7, lw * 0.55);
      ctx.setLineDash([Math.max(2, cam.px(0.035)), Math.max(2, cam.px(0.022))]);
      ctx.beginPath();
      ctx.moveTo(fx - cam.px(0.012), 0);
      ctx.lineTo(fx + cam.px(0.26), 0);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (m.front === 'servoSonar') {
      /* 云台声呐：一个探头 + 摆动弧线（弧里那条实线随扫描相位真的在动）。
       * 学生一眼就能看出"它不是一直看正前方"。 */
      var svR = Math.max(1.8, cam.px(0.030));
      ctx.beginPath();
      ctx.arc(fx - cam.px(0.045), 0, svR, 0, PI * 2);
      ctx.fillStyle = RB.bodyShade;
      ctx.fill();
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw * 0.8;
      ctx.stroke();
      var swp = RL.MODULES.servoSonar.params.sweep;
      ctx.beginPath();
      ctx.arc(fx - cam.px(0.045), 0, cam.px(0.10), -swp, swp);
      ctx.setLineDash([Math.max(1.5, cam.px(0.018)), Math.max(1.5, cam.px(0.014))]);
      ctx.lineWidth = Math.max(0.7, lw * 0.6);
      ctx.stroke();
      ctx.setLineDash([]);
      var sa = (RL.App && RL.App.obs && RL.App.obs.servo) ? RL.App.obs.servo.ang : 0;
      ctx.beginPath();
      ctx.moveTo(fx - cam.px(0.045), 0);
      ctx.lineTo(fx - cam.px(0.045) + Math.cos(sa) * cam.px(0.115),
        Math.sin(sa) * cam.px(0.115));
      ctx.strokeStyle = 'rgba(43,87,53,0.85)';
      ctx.lineWidth = Math.max(0.9, lw * 0.75);
      ctx.stroke();
    }

    /* ---------- 顶部 ---------- */
    if (m.top === 'lidarTop') {
      var tr = Math.max(3, cam.px(0.052));
      ctx.beginPath();
      ctx.arc(0, 0, tr, 0, PI * 2);
      ctx.fillStyle = RB.body;
      ctx.fill();
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw;
      ctx.stroke();
      /* 内圈：一圈虚线，像图纸上的分度圆 */
      ctx.beginPath();
      ctx.arc(0, 0, tr * 0.66, 0, PI * 2);
      ctx.setLineDash([Math.max(1.5, tr * 0.22), Math.max(1.5, tr * 0.18)]);
      ctx.lineWidth = Math.max(0.7, lw * 0.6);
      ctx.stroke();
      ctx.setLineDash([]);
      /* 转动标记点 */
      var a2 = (RL.App && RL.App.world ? RL.App.world.t : 0) * 5.5;
      ctx.beginPath();
      ctx.arc(Math.cos(a2) * tr * 0.66, Math.sin(a2) * tr * 0.66, Math.max(1, cam.px(0.014)), 0, PI * 2);
      ctx.fillStyle = RB.ink;
      ctx.fill();
    } else if (m.top === 'sonarRing') {
      /* 超声波环阵：机身四周八个探头点 + 一圈极淡的虚线环。
       * 俯视图上这是最直观的"全向感知"图示 —— 它和雷达的区别是"糙"。 */
      var ringR = Math.max(2.2, cam.px(0.055));
      ctx.beginPath();
      ctx.arc(0, 0, ringR, 0, PI * 2);
      ctx.setLineDash([Math.max(1.5, cam.px(0.016)), Math.max(1.5, cam.px(0.020))]);
      ctx.strokeStyle = 'rgba(28,28,24,0.26)';
      ctx.lineWidth = Math.max(0.7, lw * 0.6);
      ctx.stroke();
      ctx.setLineDash([]);
      for (var rk = 0; rk < 8; rk++) {
        var ra2 = rk * PI / 4;
        ctx.beginPath();
        ctx.arc(Math.cos(ra2) * ringR, Math.sin(ra2) * ringR, Math.max(1.2, cam.px(0.017)), 0, PI * 2);
        ctx.fillStyle = RB.bodyShade;
        ctx.fill();
        ctx.strokeStyle = RB.ink;
        ctx.lineWidth = lw * 0.7;
        ctx.stroke();
      }
      /* 中心圆盘：让它看起来真的"装在身上" */
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(2.4, cam.px(0.032)), 0, PI * 2);
      ctx.fillStyle = RB.body;
      ctx.fill();
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw * 0.8;
      ctx.stroke();
    } else if (m.top === 'imu') {
      var iz = cam.px(0.026);
      ctx.fillStyle = RB.bodyShade;
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw * 0.8;
      ctx.beginPath();
      ctx.rect(-iz, -iz * 0.8, iz * 2, iz * 1.6);
      ctx.fill();
      ctx.stroke();
      /* 内部四等分：像芯片的引脚分区 */
      ctx.beginPath();
      ctx.moveTo(-iz, 0); ctx.lineTo(iz, 0);
      ctx.moveTo(0, -iz * 0.8); ctx.lineTo(0, iz * 0.8);
      ctx.lineWidth = Math.max(0.6, lw * 0.5);
      ctx.stroke();
    } else if (m.top === 'batteryHot') {
      ctx.fillStyle = RB.bodyShade;
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw * 0.8;
      ctx.beginPath();
      ctx.rect(-cam.px(0.11), -cam.px(0.075), cam.px(0.22), cam.px(0.15));
      ctx.fill();
      ctx.stroke();
      /* 正极标记：一个实心竖条 */
      ctx.fillStyle = RB.ink;
      ctx.fillRect(-cam.px(0.11) + cam.px(0.014), -cam.px(0.014), cam.px(0.030), cam.px(0.028));
    } else if (m.top === 'radarHigh') {
      /* 高位毫米波：画成"一根桅杆 + 顶上的小圆盘"。
       * 和 lidarTop 的区别靠两点：桅杆那根横线（说明它架得高）
       * 与更粗的分度（5 条粗束 vs 90 条细束）。 */
      var mh = Math.max(2.5, cam.px(0.032));
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = Math.max(1.2, lw * 1.1);
      /* 桅杆：一条短横线，暗示"架在别人头顶上" */
      ctx.beginPath();
      ctx.moveTo(-mh * 1.1, 0); ctx.lineTo(mh * 1.1, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, mh, 0, PI * 2);
      ctx.fillStyle = RB.body;
      ctx.fill();
      ctx.lineWidth = lw;
      ctx.stroke();
      /* 5 根粗分度线：一眼看出"束很少" */
      for (var k = -2; k <= 2; k++) {
        var ka = k * (RL.MODULES.radarHigh.params.fov / 2);
        ctx.beginPath();
        ctx.moveTo(Math.cos(ka) * mh * 0.35, Math.sin(ka) * mh * 0.35);
        ctx.lineTo(Math.cos(ka) * mh * 0.92, Math.sin(ka) * mh * 0.92);
        ctx.lineWidth = Math.max(0.8, lw * 0.7);
        ctx.stroke();
      }
    } else if (m.top === 'uwb') {
      /* UWB 定位标签：一个小方块 + 三圈同心弧（无线电波），
       * 和"雷达"的区别是它不长眼睛 —— 它只是知道自己在哪。 */
      var uw = cam.px(0.026);
      ctx.fillStyle = RB.bodyShade;
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = lw * 0.8;
      ctx.beginPath();
      ctx.rect(-uw, -uw, uw * 2, uw * 2);
      ctx.fill();
      ctx.stroke();
      for (var wq = 1; wq <= 3; wq++) {
        ctx.beginPath();
        ctx.arc(uw, 0, uw * 0.55 * wq, -0.7, 0.7);
        ctx.lineWidth = Math.max(0.6, lw * 0.5);
        ctx.strokeStyle = 'rgba(28,28,24,' + (0.55 - wq * 0.13).toFixed(2) + ')';
        ctx.stroke();
      }
    }

    /* ---------- 驱动 ---------- */
    if (m.drive === 'omni') {
      /* 全向轮：四个斜向的滚子（细短线） */
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = Math.max(0.7, lw * 0.6);
      for (var q = 0; q < 4; q++) {
        var qa = q * PI / 2 + PI / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(qa) * bodyWid * 0.44, Math.sin(qa) * bodyWid * 0.44);
        ctx.lineTo(Math.cos(qa) * bodyWid * 0.62, Math.sin(qa) * bodyWid * 0.62);
        ctx.stroke();
      }
    } else if (m.drive === 'bigwheel') {
      /* 大轮：在轮子外侧再加一条平行线，读起来像"更宽的胎" */
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = Math.max(1, lw * 0.8);
      var th = cam.px(this.params.wheelBase / 2) + cam.px(0.030);
      ctx.beginPath();
      ctx.moveTo(-bodyLen * 0.42, -th); ctx.lineTo(bodyLen * 0.42, -th);
      ctx.moveTo(-bodyLen * 0.42, th); ctx.lineTo(bodyLen * 0.42, th);
      ctx.stroke();
    } else if (m.drive === 'tracked') {
      /* 履带：两条粗带 + 内部分段短线，读起来像"齿"。
       * 有意画得比大轮更宽、更实，因为它的教学点就是"抓地力换速度"。 */
      ctx.strokeStyle = RB.ink;
      var tw = cam.px(this.params.wheelBase / 2) + cam.px(0.038);
      var thk = Math.max(2.4, cam.px(0.052));
      for (var sg = -1; sg <= 1; sg += 2) {
        ctx.lineWidth = thk;
        ctx.beginPath();
        ctx.moveTo(-bodyLen * 0.46, sg * tw);
        ctx.lineTo(bodyLen * 0.46, sg * tw);
        ctx.stroke();
        /* 齿纹 */
        ctx.strokeStyle = 'rgba(232,232,226,0.85)';
        ctx.lineWidth = Math.max(0.7, thk * 0.34);
        for (var ti = -3; ti <= 3; ti++) {
          var txx = ti * (bodyLen / 8.2);
          ctx.beginPath();
          ctx.moveTo(txx, sg * tw - thk * 0.36);
          ctx.lineTo(txx, sg * tw + thk * 0.36);
          ctx.stroke();
        }
        ctx.strokeStyle = RB.ink;
      }
    } else if (m.drive === 'fourWheel') {
      /* 四驱越野：前后各一对轮 —— 俯视图上多出来的那一对就是它的标志 */
      var fwOff = cam.px(this.params.wheelBase / 2) + cam.px(0.026);
      var fwLen = Math.max(2.2, cam.px(0.040));
      ctx.strokeStyle = RB.ink;
      ctx.lineWidth = Math.max(1.1, lw * 0.9);
      for (var fx = -1; fx <= 1; fx += 2) {
        for (var fz = -1; fz <= 1; fz += 2) {
          ctx.beginPath();
          ctx.moveTo(fx * bodyLen * 0.30 - fwLen * 0.5, fz * fwOff);
          ctx.lineTo(fx * bodyLen * 0.30 + fwLen * 0.5, fz * fwOff);
          ctx.stroke();
        }
      }
    } else if (m.drive === 'ackermann') {
      /* 阿克曼：前轮是会转的。用实际角速度反推一个前轮转角，
       * 让学生看出"这车拐弯靠打方向盘，不是原地搓"。 */
      var st = U.clamp(this.w * 0.20, -0.55, 0.55);
      var akOff = cam.px(this.params.wheelBase / 2) + cam.px(0.022);
      var akLen = Math.max(2.4, cam.px(0.046));
      ctx.strokeStyle = RB.ink;
      for (var az = -1; az <= 1; az += 2) {
        var axx = bodyLen * 0.34, azz = az * akOff;
        var cs = Math.cos(st), sn2 = Math.sin(st);
        ctx.lineWidth = Math.max(1.1, lw * 0.95);
        ctx.beginPath();
        ctx.moveTo(axx - cs * akLen * 0.5, azz - sn2 * akLen * 0.5);
        ctx.lineTo(axx + cs * akLen * 0.5, azz + sn2 * akLen * 0.5);
        ctx.stroke();
      }
      /* 后轮（不转） */
      ctx.lineWidth = Math.max(1, lw * 0.8);
      for (var rz = -1; rz <= 1; rz += 2) {
        ctx.beginPath();
        ctx.moveTo(-bodyLen * 0.34, rz * akOff);
        ctx.lineTo(-bodyLen * 0.34 + akLen * 0.7, rz * akOff);
        ctx.stroke();
      }
    } else if (m.drive === 'slick') {
      /* 竞速窄胎：细、亮、贴边 —— 一眼看出"轮胎接触面很小" */
      var slOff = cam.px(this.params.wheelBase / 2) + cam.px(0.004);
      ctx.strokeStyle = 'rgba(238,240,232,0.92)';
      ctx.lineWidth = Math.max(0.9, cam.px(0.014));
      for (var sz = -1; sz <= 1; sz += 2) {
        ctx.beginPath();
        ctx.moveTo(-bodyLen * 0.42, sz * slOff);
        ctx.lineTo(bodyLen * 0.42, sz * slOff);
        ctx.stroke();
      }
    }
  };

  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  P.dispose = function () { };

})(typeof window !== 'undefined' ? window : this);
