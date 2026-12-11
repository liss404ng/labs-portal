/* =============================================================================
 * robot-lab-2d / js/percept.js
 * =============================================================================
 * 「感知」层：把传感器快照 obs 翻译成「前后左右大概多远」。
 *
 * 这个文件是 v2.0.0 从 learning.js 里切出来的。v2.0.0 删掉了自主学习
 * （Q 学习 / 状态编码 / 奖励函数 / 训练循环），但控制器仍然需要知道
 * 「前面多远有东西」—— 反应式、沿墙跟随、向量场三个控制器全靠它。
 *
 * 所以这里只保留两件事：
 *   RL.lidarMin(lidar, a0, a1)  一段角度区间里的最近回波
 *   RL.obsDist(obs)             前/左/右/后四个距离（缺模块时逐级退化）
 *
 * 设计要点：**没有任何学习相关的东西**。本文件不依赖 DOM、不依赖 THREE，
 * 可以在纯 Node 里跑（tools/ 里的诊断脚本就靠这个）。
 *
 * 融合规则（v2.4.0 起）：**取所有可用传感器的最小值**，谁看到得近就信谁。
 * 每个方向都记着这个最小值是哪一路报的（src），面板上据此显示数据来源。
 * 没有任何测距模块时四个方向都退化成"一片开阔"，并置 blind=true ——
 * 这才是"把传感器全卸掉"应该有的样子（老版本会偷偷补一套完美测距）。
 *
 * 可用的测距源：
 *   超声波模块      前 / 左前 / 右前 / 后（4 m，3 条子射线，有噪声会漏检）
 *   激光测距仪      正前方（±1.7°、20 m、毫米级）
 *   云台声呐        单束往复扫，按当时朝向归到 左/前/右
 *   高位毫米波      正前方（±25°、8 m，会漏掉矮障碍）
 *   超声波环阵      八向（2.6 m、噪声大、会漏检）
 *   激光雷达        360°（5.5 m / 5 m），按角度区间取最小值
 *   红外            贴脸（0.32 m）
 * 碰撞开关不测距，它只是"撞了才知道"。
 * ========================================================================== */
(function (global) {
  'use strict';

  var RL = global.RL;
  if (!RL) { throw new Error('[percept.js] 必须先加载 core.js'); }

  var C = RL.CONFIG;
  var U = RL.util;
  var RANGE = (C.sensor && C.sensor.range) || 4.0;

  /**
   * 雷达扇区最小值：相对车头的角度区间 [a0, a1]（弧度，0=正前方，+为右转方向）。
   * 没有任何一束落进区间时返回 null。
   */
  RL.lidarMin = function (lidar, a0, a1) {
    if (!lidar || !lidar.length) return null;
    var best = null;
    for (var i = 0; i < lidar.length; i++) {
      var beam = lidar[i];
      if (!beam) continue;
      var a = U.wrapAngle(beam.a);
      if (a >= a0 && a <= a1) {
        var d = beam.d;
        if (typeof d === 'number' && isFinite(d) && (best === null || d < best)) best = d;
      }
    }
    return best;
  };

  /** 取数值（避免 NaN 污染） */
  function num(v) {
    return (typeof v === 'number' && isFinite(v)) ? v : null;
  }

  /* memo：同一帧内多个控制器会反复要这几个数，扫一遍 lidar 就够了 */
  var distCache = { obs: null, t: NaN, out: null };

  /**
   * 从传感器快照 obs 里取出 前/左/右/后 四个距离（米）。
   * 返回 {front, left, right, rear, src:{...}, blind}
   *   blind=true 表示"完全没有测距能力"（只装了碰撞开关），此时只能瞎撞。
   */
  RL.obsDist = function (obs) {
    if (!obs) return { front: RANGE, left: RANGE, right: RANGE, rear: RANGE, src: {}, blind: true };
    if (distCache.obs === obs && distCache.t === obs.t && distCache.out) return distCache.out;

    var out = { front: null, left: null, right: null, rear: null, src: {}, blind: false };
    var lidar = obs.lidar;
    var sec = obs.sectors;

    /* v2.4.0：融合规则从"逐级退化、先到先得"改成"取所有可用传感器的最小值"。
     *
     * 老规则只要有一个源给出数就把它当成真相，于是：
     *   · 环阵（2.6 m、噪声大、会漏检）排在激光雷达前面，把雷达的精确读数顶掉；
     *   · 某一路读数因为漏检突然跳到满量程，控制器立刻以为前方开阔。
     * 安全侧的做法是取最小值：任何一个传感器说"前面有东西"，就先信它。
     * src 记的是"这个最小值是谁报的"，所以面板上仍然能讲清数据来源。
     */
    function take(key, v, who) {
      var d = num(v);
      if (d === null) return;
      if (out[key] === null || d < out[key]) { out[key] = d; out.src[key] = who; }
    }

    // 1) 直读（超声波模块：前 / 左前 / 右前 / 后）
    take('front', obs.front, 'sonar');
    take('left', obs.left, 'sonar');
    take('right', obs.right, 'sonar');
    take('rear', obs.rear, 'sonar');

    // 1b) 激光测距仪（±1.7°、20 m，极准但极窄 —— 只能算正前方）
    if (obs.laser && obs.laser.length) take('front', RL.lidarMin(obs.laser, -0.50, 0.50), 'laser');

    /* 1c) 云台声呐：单束在 ±sweep 之间来回摆，1.5 Hz 扫一遍要 0.67 s。
     * 如果只把"当前这一束"当读数，云台一转到边上，正前方就变成"没有数据"，
     * 控制器读着 4 m 满量程全速冲出去 —— 这跟"装了传感器还撞墙"的投诉完全
     * 对得上。所以优先用 sensors.js 的扫描记忆（servoMap：1.1 s 内扫过的所有
     * 方向），只有拿不到记忆时才退回单束读数。 */
    var smap = obs.servoMap;
    if (smap && smap.length) {
      /* 云台只扫 ±0.6 rad（±34°），所以左右窗口只能贴着扫幅的两端开：
       * 前 ±0.30，左 -0.62~-0.30，右 0.30~0.62。老版本把窗口开在 ±0.55 之外，
       * 12 个角仓里几乎没有仓能落进去，左右就一直是"镜像出来的 front"，
       * 于是"正前方有东西、左右读数一样"→ 车原地打转出不来。 */
      var svF = RL.lidarMin(smap, -0.30, 0.30);
      if (svF !== null) take('front', svF, 'servo');
      var svL = RL.lidarMin(smap, -0.62, -0.30);
      if (svL !== null) take('left', svL, 'servo');
      var svR = RL.lidarMin(smap, 0.30, 0.62);
      if (svR !== null) take('right', svR, 'servo');
    } else if (obs.servo && num(obs.servo.d) !== null) {
      var sa = U.wrapAngle(num(obs.servo.ang) || 0);
      var sdv = num(obs.servo.d);
      if (Math.abs(sa) < 0.45) take('front', sdv, 'servo');
      else if (sa < 0) take('left', sdv, 'servo');
      else take('right', sdv, 'servo');
    }

    // 1d) 高位毫米波：只补前方（它装在桅杆上朝前看）
    if (obs.radar && obs.radar.length) take('front', RL.lidarMin(obs.radar, -0.50, 0.50), 'radar');

    // 1e) 超声波环阵：八个方向都能补，量程只有 2.6 m、噪声大、会漏检
    if (obs.ring && obs.ring.length) {
      take('front', RL.lidarMin(obs.ring, -0.40, 0.40), 'ring');
      take('left', RL.lidarMin(obs.ring, -1.18, -0.40), 'ring');
      take('right', RL.lidarMin(obs.ring, 0.40, 1.18), 'ring');
      var gb = RL.lidarMin(obs.ring, 2.09, Math.PI);
      var gb2 = RL.lidarMin(obs.ring, -Math.PI, -2.09);
      if (gb === null || (gb2 !== null && gb2 < gb)) gb = gb2;
      take('rear', gb, 'ring');
    }

    // 2) 激光雷达：按角度区间自己算最小值
    if (lidar && lidar.length) {
      take('front', RL.lidarMin(lidar, -0.50, 0.50), 'lidar');
      take('left', RL.lidarMin(lidar, -1.15, -0.50), 'lidar');
      take('right', RL.lidarMin(lidar, 0.50, 1.15), 'lidar');
      var b1 = RL.lidarMin(lidar, 2.35, 3.15);
      var b2 = RL.lidarMin(lidar, -3.15, -2.35);
      if (b1 === null || (b2 !== null && b2 < b1)) b1 = b2;
      take('rear', b1, 'lidar');
    }

    /* 3) sensors.js 的 8 扇区（0=正前，顺时针每 45°）
     * 注意：v2.4.0 起这东西**不再是无条件的**，没装测距模块时 sensors.js 直接给 null。 */
    if (sec && sec.length >= 8) {
      take('front', sec[0], 'sectors');
      take('right', sec[1], 'sectors');
      take('rear', sec[4], 'sectors');
      take('left', sec[7], 'sectors');
    }

    // 4) 红外：只在很近时有效，把它当作"前方贴脸"的依据
    var irL = num(obs.irL), irR = num(obs.irR);
    if (irL !== null || irR !== null) {
      var irMin = RANGE;
      if (irL !== null) irMin = Math.min(irMin, irL);
      if (irR !== null) irMin = Math.min(irMin, irR);
      take('front', irMin, 'ir');
    }

    // 5) 遮羞布：仍然没有，就当"一片开阔"，并把该维标记成默认值
    var any = (out.front !== null) || (out.left !== null) ||
      (out.right !== null) || (out.rear !== null);
    if (out.front === null) {
      out.front = (out.left !== null && out.right !== null) ? Math.min(out.left, out.right) : RANGE;
      out.src.front = 'default';
    }
    if (out.left === null) { out.left = out.front; out.src.left = out.src.front === 'default' ? 'default' : 'mirror'; }
    if (out.right === null) { out.right = out.front; out.src.right = out.src.front === 'default' ? 'default' : 'mirror'; }
    if (out.rear === null) { out.rear = RANGE; out.src.rear = 'default'; }
    out.blind = !any;

    distCache.obs = obs; distCache.t = obs.t; distCache.out = out;
    return out;
  };

  /** 供教学面板/诊断脚本使用：这次四个数是分别从哪个传感器凑出来的 */
  RL.obsDist.srcOf = function (obs) {
    return RL.obsDist(obs).src;
  };

  /**
   * 四个方向的"可信度"（0~1）。面板上用来提示学生：
   * 音频环阵补出来的数没有雷达准，同一个墙角两边读数差 5 cm 是正常的。
   */
  RL.obsDist.quality = function (src) {
    var q = { sonar: 0.8, laser: 0.95, servo: 0.55, radar: 0.6, lidar: 1.0, sectors: 0.5, ir: 0.35, default: 0.1, mirror: 0.2 };
    var s = 0, n = 0, k;
    for (k in src) { if (Object.prototype.hasOwnProperty.call(src, k)) { s += (q[src[k]] !== undefined ? q[src[k]] : 0.4); n++; } }
    return n ? s / n : 0;
  };

  /** 清空 memo（换关卡 / 重置时调用，避免旧一帧的数据混进来） */
  RL.obsDist.clear = function () {
    distCache.obs = null; distCache.t = NaN; distCache.out = null;
  };

})(typeof window !== 'undefined' ? window : this);
