/* =============================================================
 * robot-lab / data/levels.js
 * 关卡元数据与布局（纯数据 + 开发期自检函数）
 * 全局命名空间：window.RL
 *
 * 坐标约定（见 docs/CONTRACT.md）：
 *   Y 轴向上，地面为 XZ 平面；机器人位姿 {x, z, yaw}
 *   yaw = 0 指向 +X，yaw = +PI/2 指向 +Z
 *   bounds 是机器人中心的活动范围（已扣掉外圈墙厚）
 *   外圈墙内表面正好落在 bounds 上，墙厚 WALL_T 向场地外侧延伸
 * ============================================================= */
(function (global) {
  'use strict';

  var RL = global.RL = global.RL || {};

  /* 与 js/world.js 保持一致的两个常量（validate 要用） */
  var WALL_T = 0.40;    // 外圈矮墙厚度（米），墙内表面 = bounds
  var ROBOT_R = 0.19;   // 机器人碰撞半径（RL.CONFIG.robot.radius）
  var PI = Math.PI;

  var LEVELS = RL.LEVELS = {};

  /* 关卡覆盖表：编辑器把用户正在编辑的草稿塞进 RL.LEVEL_OVERRIDES.editor，
   * world2d 的 P.build 优先读它，没有才走 LEVELS.get(id)。
   * 用独立的表而不是直接改 LEVELS.editor —— 默认模板必须保持干净，
   * 否则 validateAll() / __LAB_DIAG().levelCheck 会被用户的草图弄脏。 */
  RL.LEVEL_OVERRIDES = RL.LEVEL_OVERRIDES || {};

  /* ---------------------------------------------------------------
   * 物件类型表（唯一真相源）
   *
   * 以前 kind 的语义散落在三个地方：编辑器认 kind、world2d 画 kind、
   * 这里的 solidsOf 算 kind。加一种新物件要同步改三处，漏一处就会
   * 「画得出来但不挡人」或者「校验器看不见它」。现在统一成这张表：
   *
   *   shape  'box' 用 w/d/rot（矩形），'cyl' 用 r（圆）
   *   w d r h  缺省尺寸（关卡数据里写了就以数据为准）
   *   color    缺省颜色（关卡数据里有 color 就用数据的）
   *   cat      调色板里的分类（见下面的 KIND_CATS）
   *
   * world2d 的 _buildSolids、本文件的 solidsOf、编辑器的调色板都读它。
   * ------------------------------------------------------------- */
  var PROP_KINDS = RL.PROP_KINDS = {
    /* ---- 基础：仓库/教室场景里的常规障碍 ---- */
    box: { name: '货箱', cat: 'basic', shape: 'box', w: 1.20, d: 1.20, h: 1.00, color: '#aa9c89' },
    wall: { name: '墙', cat: 'basic', shape: 'box', w: 4.00, d: 0.30, h: 0.50, color: '#d9d5cb' },
    pallet: { name: '托盘', cat: 'basic', shape: 'box', w: 1.20, d: 1.00, h: 0.14, color: '#998772' },
    cone: { name: '锥桶', cat: 'basic', shape: 'cyl', r: 0.22, h: 0.42, color: '#a28d7f' },
    pillar: { name: '立柱', cat: 'basic', shape: 'cyl', r: 0.50, h: 2.40, color: '#b9b3a4' },
    cyl: { name: '油桶', cat: 'basic', shape: 'cyl', r: 0.35, h: 0.90, color: '#9aa8b6' },

    /* ---- 军事：据点、封锁线、工事 ---- */
    sandbag: { name: '沙袋', cat: 'military', shape: 'box', w: 1.40, d: 0.70, h: 0.50, color: '#9a8e73' },
    barrier: { name: '水泥墩', cat: 'military', shape: 'box', w: 2.00, d: 0.55, h: 0.85, color: '#b6bac1' },
    ammocrate: { name: '弹药箱', cat: 'military', shape: 'box', w: 1.00, d: 0.65, h: 0.55, color: '#687252' },
    wirefence: { name: '铁丝网', cat: 'military', shape: 'box', w: 3.00, d: 0.12, h: 1.20, color: '#8b929a' },
    watchtower: { name: '岗楼', cat: 'military', shape: 'box', w: 1.60, d: 1.60, h: 2.60, color: '#74796b' },
    fueldrum: { name: '军用油桶', cat: 'military', shape: 'cyl', r: 0.32, h: 0.92, color: '#5e674b' },

    /* ---- 家具：办公室、教室、卧室 ---- */
    table: { name: '桌子', cat: 'furniture', shape: 'box', w: 1.60, d: 0.80, h: 0.75, color: '#998772' },
    chair: { name: '椅子', cat: 'furniture', shape: 'box', w: 0.50, d: 0.50, h: 0.85, color: '#96816d' },
    sofa: { name: '沙发', cat: 'furniture', shape: 'box', w: 2.00, d: 0.90, h: 0.80, color: '#718098' },
    bookshelf: { name: '书架', cat: 'furniture', shape: 'box', w: 1.40, d: 0.40, h: 1.90, color: '#786957' },
    bed: { name: '床', cat: 'furniture', shape: 'box', w: 2.00, d: 1.20, h: 0.50, color: '#808fa3' },
    wardrobe: { name: '衣柜', cat: 'furniture', shape: 'box', w: 1.20, d: 0.60, h: 2.10, color: '#83715f' },

    /* ---- 生活：家电、绿植、街边杂物 ---- */
    fridge: { name: '冰箱', cat: 'life', shape: 'box', w: 0.70, d: 0.70, h: 1.80, color: '#cdd4da' },
    washer: { name: '洗衣机', cat: 'life', shape: 'box', w: 0.62, d: 0.62, h: 0.90, color: '#d1d6dc' },
    stool: { name: '凳子', cat: 'life', shape: 'cyl', r: 0.22, h: 0.45, color: '#96816d' },
    plant: { name: '绿植', cat: 'life', shape: 'cyl', r: 0.35, h: 1.10, color: '#5b7e64' },
    trash: { name: '垃圾桶', cat: 'life', shape: 'cyl', r: 0.28, h: 0.80, color: '#6f7a85' },
    vending: { name: '售卖机', cat: 'life', shape: 'box', w: 1.00, d: 0.80, h: 1.90, color: '#997171' }
  };

  /* 调色板分类（编辑器用选项卡切换） */
  RL.KIND_CATS = [
    { key: 'basic', name: '基础', icon: '🧱' },
    { key: 'military', name: '军事', icon: '🎖️' },
    { key: 'furniture', name: '家具', icon: '🛋️' },
    { key: 'life', name: '生活', icon: '🧺' }
  ];

  /** 取某类物件的尺寸缺省值；未知 kind 返回 null */
  function kindDef(kind) {
    return PROP_KINDS[kind] || null;
  }

  /* ---------------------------------------------------------------
   * 第 1 关 · 直线行走
   * 20m×16m 空地，左端出生朝 +X，目标在正前方 12m 处。
   * 只放两个装饰锥桶在两侧，不挡路。
   * ------------------------------------------------------------- */
  LEVELS.line = {
    id: 'line',
    name: '第 1 关 · 直线行走',
    subtitle: '认识机器人：它其实走不直',
    difficulty: 1,
    theme: 'classroom',
    desc: '一块干净的教室地板。机器人站在左侧，目标是正前方 12 米处的绿色光柱。' +
          '听起来很简单——但左右轮直径略有差异、地面还有一点点打滑。' +
          '如果不做闭环控制，走 12 米后机器人能偏出两三米。',
    goalHint: '只给两个轮子相同的转速，看看能走多直；再试试用 IMU 的航向角做修正。',
    spawn: { x: -8.2, z: 0, yaw: 0 },
    goal: { x: 3.8, z: 0, r: 0.7 },
    bounds: { minX: -9.6, maxX: 9.6, minZ: -7.6, maxZ: 7.6 },
    floor: { w: 20, d: 16, color1: '#d8d8d4', color2: '#d0d0cc', tile: 1.25 },
    props: [
      { kind: 'cone', x: -5.9, z: -2.6, r: 0.22, h: 0.42, color: '#a28d7f' },
      { kind: 'cone', x: -5.9, z: 2.6, r: 0.22, h: 0.42, color: '#a28d7f' }
    ]
  };

  /* ---------------------------------------------------------------
   * 第 2 关 · 认识传感器
   * 18m×14m，出生点在中间偏左，正前方 3m 处一堵 6m 宽矮墙（h = 0.45），
   * 墙左右各留通道，两个箱子把通道收窄；目标在墙后。
   * ------------------------------------------------------------- */
  LEVELS.sensor = {
    id: 'sensor',
    name: '第 2 关 · 认识传感器',
    subtitle: '前面 3 米有堵墙，你怎么知道？',
    difficulty: 2,
    theme: 'classroom',
    desc: '正前方 3 米横着一堵 45 厘米高的矮墙，目标就在墙后面。' +
          '不开传感器的话，机器人只会一头撞上去；装上超声波或激光雷达，' +
          '它才能在 3 米外看见墙，提前决定往左还是往右绕。',
    goalHint: '对比机械碰撞开关和超声波测距：前者撞了才知道，后者 3 米外就知道。' +
              '墙两侧各留了约 2 米宽的通道，注意别贴着箱子擦过去。',
    spawn: { x: -6.2, z: 0, yaw: 0 },
    goal: { x: 4.6, z: 0, r: 0.7 },
    bounds: { minX: -8.6, maxX: 8.6, minZ: -6.6, maxZ: 6.6 },
    floor: { w: 18, d: 14, color1: '#d8d8d4', color2: '#d2d2ce', tile: 1.2 },
    props: [
      /* 6m 宽矮墙：rot = PI/2 让它的宽度沿 Z 方向铺开，正好横在 +X 前进路线上 */
      { kind: 'wall', x: -3.2, z: 0, w: 6.0, d: 0.35, h: 0.45, rot: PI / 2, color: '#d9d5cb' },
      { kind: 'box', x: -3.2, z: -5.6, w: 0.7, d: 0.7, h: 0.50, rot: 0.15, color: '#aa9c89', label: '配电箱' },
      { kind: 'box', x: -3.2, z: 5.6, w: 0.7, d: 0.7, h: 0.50, rot: -0.2, color: '#9e8d78', label: '配电箱' }
    ]
  };

  /* ---------------------------------------------------------------
   * 第 3 关 · 反应式避障
   * 24m×20m，8 个高低错落的箱子散在中部，形成必须绕行的障碍带，
   * 出生点在左下角，目标在右上对角。任何一条直线都会被挡住。
   * ------------------------------------------------------------- */
  LEVELS.reactive = {
    id: 'reactive',
    name: '第 3 关 · 反应式避障',
    subtitle: '看见就拐：最朴素的避障策略',
    difficulty: 3,
    theme: 'warehouse',
    desc: '仓库地面上散落着八只高度不同的纸箱，从 0.55 米到 1.1 米。' +
          '它们交错排开，从左下角到右上角，没有任何一条直线能穿过去。' +
          '这一关练反应式控制：传感器说前面近了，就转向更空的一侧。',
    goalHint: '先把停车距离调大一点，机器人会更早开始转向；调得太大会在空地上打转。' +
              '箱子高度不同，但在这里它们都算实心障碍。',
    spawn: { x: -9.6, z: -7.6, yaw: 0.667 },
    goal: { x: 9.4, z: 7.4, r: 0.75 },
    bounds: { minX: -11.6, maxX: 11.6, minZ: -9.6, maxZ: 9.6 },
    floor: { w: 24, d: 20, color1: '#d6d6d2', color2: '#cececa', tile: 1.6 },
    props: [
      { kind: 'box', x: -3.4, z: -3.4, w: 1.9, d: 1.9, h: 0.95, rot: 0.15, color: '#aa9c89', label: '周转箱' },
      { kind: 'box', x: -0.9, z: -1.0, w: 1.6, d: 2.4, h: 0.75, rot: -0.30, color: '#9e8d78', label: '纸箱 B' },
      { kind: 'box', x: 1.9, z: 1.9, w: 2.1, d: 1.7, h: 1.05, rot: 0.25, color: '#baae9f', label: '大纸箱' },
      { kind: 'box', x: 3.6, z: -2.8, w: 1.6, d: 1.6, h: 0.60, rot: 0.45, color: '#998772', label: '矮箱' },
      { kind: 'box', x: -5.2, z: 1.2, w: 1.8, d: 1.3, h: 1.10, rot: -0.18, color: '#aa9c89', label: '高箱' },
      { kind: 'box', x: 1.6, z: 5.0, w: 1.8, d: 1.8, h: 0.70, rot: 0.30, color: '#9e8d78', label: '纸箱' },
      { kind: 'box', x: -2.6, z: 5.4, w: 1.4, d: 1.3, h: 0.55, rot: 0.10, color: '#baae9f', label: '小箱' },
      { kind: 'box', x: 6.2, z: 0.4, w: 1.6, d: 2.6, h: 0.85, rot: -0.35, color: '#998772', label: '长条箱' },
      /* 两只装饰锥桶，放在后方角落，不参与通行 */
      { kind: 'cone', x: -10.6, z: 8.6, r: 0.22, h: 0.42, color: '#a28d7f' },
      { kind: 'cone', x: -9.6, z: 8.6, r: 0.22, h: 0.42, color: '#a28d7f' }
    ]
  };

  /* ---------------------------------------------------------------
   * 第 4 关 · 迷宫寻路
   * 22m×22m，0.5m 高矮墙围成三层同心方环（准螺旋）。
   * 每层只留一个 1.9m 的开口，方向交错，通道净宽 2.35~2.4m。
   * 入口在外圈，目标在正中心。
   * ------------------------------------------------------------- */
  LEVELS.maze = {
    id: 'maze',
    name: '第 4 关 · 迷宫寻路',
    subtitle: '走一步看一步，很容易在环里转圈',
    difficulty: 4,
    theme: 'warehouse',
    desc: '三层同心方环，每层只开一个口，而且开口方向互相错开。' +
          '外圈开口在右前方，第二层开口在左后方，第三层开口又回到右前方——' +
          '目标就在最里面那个 5 米见方的空地上。',
    goalHint: '沿墙走策略在这一关特别好用：认准一侧墙一路摸过去。' +
              '反应式避障往往会在环里绕圈，因为每一段走廊看起来都一样。',
    spawn: { x: -9.3, z: 9.4, yaw: 0 },
    goal: { x: 0, z: 0, r: 0.6 },
    bounds: { minX: -10.6, maxX: 10.6, minZ: -10.6, maxZ: 10.6 },
    floor: { w: 22, d: 22, color1: '#d8d8d4', color2: '#d0d0cc', tile: 1.1 },
    props: [
      /* ---- A 环 a=8.1：侧墙贯通全长 2a+t=16.5，上下墙 2a-t=15.9，墙角严丝合缝对接 ---- */
      { kind: 'wall', x: -8.1, z: 0, w: 16.5, d: 0.30, h: 0.50, rot: PI / 2, color: '#d9d5cb' },
      { kind: 'wall', x: 8.1, z: 0, w: 16.5, d: 0.30, h: 0.50, rot: PI / 2, color: '#d9d5cb' },
      { kind: 'wall', x: 0, z: -8.1, w: 15.9, d: 0.30, h: 0.50, rot: 0, color: '#d9d5cb' },
      /* +Z 侧在 x=5.1 开 1.9m 的口 */
      { kind: 'wall', x: -1.9, z: 8.1, w: 12.1, d: 0.30, h: 0.50, rot: 0, color: '#d9d5cb' },
      { kind: 'wall', x: 7.0, z: 8.1, w: 1.9, d: 0.30, h: 0.50, rot: 0, color: '#d9d5cb' },

      /* ---- B 环 a=5.4，-Z 侧在 x=-3.0 开 1.9m 的口 ---- */
      { kind: 'wall', x: -5.4, z: 0, w: 11.1, d: 0.30, h: 0.50, rot: PI / 2, color: '#d6d1c6' },
      { kind: 'wall', x: 5.4, z: 0, w: 11.1, d: 0.30, h: 0.50, rot: PI / 2, color: '#d6d1c6' },
      { kind: 'wall', x: 0, z: 5.4, w: 10.5, d: 0.30, h: 0.50, rot: 0, color: '#d6d1c6' },
      { kind: 'wall', x: -4.6, z: -5.4, w: 1.3, d: 0.30, h: 0.50, rot: 0, color: '#d6d1c6' },
      { kind: 'wall', x: 1.6, z: -5.4, w: 7.3, d: 0.30, h: 0.50, rot: 0, color: '#d6d1c6' },

      /* ---- C 环 a=2.7，+Z 侧在 x=0 开 1.9m 的口 ---- */
      { kind: 'wall', x: -2.7, z: 0, w: 5.7, d: 0.30, h: 0.50, rot: PI / 2, color: '#d1cdc0' },
      { kind: 'wall', x: 2.7, z: 0, w: 5.7, d: 0.30, h: 0.50, rot: PI / 2, color: '#d1cdc0' },
      { kind: 'wall', x: 0, z: -2.7, w: 5.1, d: 0.30, h: 0.50, rot: 0, color: '#d1cdc0' },
      { kind: 'wall', x: -1.75, z: 2.7, w: 1.6, d: 0.30, h: 0.50, rot: 0, color: '#d1cdc0' },
      { kind: 'wall', x: 1.75, z: 2.7, w: 1.6, d: 0.30, h: 0.50, rot: 0, color: '#d1cdc0' },

      /* 两个角落锥桶，纯装饰 */
      { kind: 'cone', x: 9.9, z: 9.9, r: 0.22, h: 0.42, color: '#a28d7f' },
      { kind: 'cone', x: -9.9, z: -9.9, r: 0.22, h: 0.42, color: '#a28d7f' }
    ]
  };

  /* ---------------------------------------------------------------
   * 第 5 关 · 据点探查（真实情景）
   *
   * 情景：深夜，特警小队包围了一栋独栋小楼，里面情况不明。派一台
   * 机器人从西侧院子摸进去，穿过院子、进正门、沿走廊穿过门洞，
   * 一直摸到最里侧的房间，把图像发回来。
   *
   * 场地 26m×22m，两块区域：
   *   院子  x ∈ [-12.6, -3.15]  废弃车辆 / 沙袋掩体 / 油桶 / 警戒锥
   *   楼体  x ∈ [-3.15, 10.75]  四面外墙 + 走廊隔墙 V1 + 分界墙 H1
   *
   * 平面图（↑ -Z 为北）：
   *
   *     ┌──────────────────────────┐
   *     │  北侧制作间（诱饵分支）    │  ← 只有 V1 北门能进，进去是死的
   *     │                          │
   *     ├──── V1 北门 ─┬───────────┤  H1
   *     │   走  廊      │  南侧大厅  │
   *   门├──────────────┤   目标房间 │
   *     │   走  廊      │  （最里侧） │
   *     └───────────────┴──────────┘
   *
   * 设计要点（教学上吃紧的地方都在这儿）：
   *   1. 楼墙 h=1.15，比机器人高得多，站墙后真的看不见。门洞在哪只能
   *      靠雷达/超声波量出来 —— 这一关"用眼睛走"走不通。
   *   2. 所有门洞都按"机器人中心能走的净宽"留了余量：正门 2.6m（中心
   *      可走 1.6m）、V1 两门各 1.8m（中心可走 0.8m）、里间门 1.8m。
   *      0.5m 半径的宽松校验要求中心可走宽度 > 0，这里都留够了缓冲，
   *      不会卡在临界值上 —— 但也不会宽到闭着眼睛就能撞过去。
   *   3. 路线是蛇形的：进门在走廊，必须先往南穿 V1 南门进大厅，再绕到
   *      南边穿 H2 门洞才能进目标房间。走廊本身不直通目标。
   *   4. 北侧制作间是"诱饵分支"：里面东西最多、看着最像据点，但目标是
   *      死路尽头的空地。侦察的真实难点就是排除掉"看起来最像的地方"。
   * ------------------------------------------------------------- */
  LEVELS.arena = {
    id: 'arena',
    name: '第 5 关 · 据点探查',
    subtitle: '特警机器人夜闯据点',
    difficulty: 5,
    theme: 'night',
    desc: '深夜，一栋独栋小楼，里面情况不明。机器人从西侧院子出发：' +
          '绕过废弃车辆和沙袋掩体，找到楼体正门，穿过走廊的门洞，' +
          '一直摸到最里侧那间屋子。楼墙有一人多高，站在墙后是看不见的——' +
          '门洞在哪、走廊通不通，只能靠传感器量出来。',
    goalHint: '先开雷达把门洞的位置量出来，再要求自己"安静"：碰撞次数越少，' +
              '越接近一次合格的侦察。北边那间屋子东西最多，但目标不在那儿。',
    spawn: { x: -11.2, z: -8.4, yaw: 0.80 },
    goal: { x: 9.4, z: 6.4, r: 0.7 },
    bounds: { minX: -12.6, maxX: 12.6, minZ: -10.6, maxZ: 10.6 },
    floor: { w: 26, d: 22, color1: '#33333a', color2: '#2c2c32', tile: 1.4 },
    props: [
      /* =========================================================
       *  院区（x < -3.15）
       * ======================================================= */

      /* 两辆废弃车辆：院子里最高的遮挡，必须从侧面绕 */
      { kind: 'box', x: -9.0, z: -4.0, w: 3.6, d: 1.7, h: 1.10, rot: 0.05, color: '#79818b', label: '废弃车辆' },
      { kind: 'box', x: -8.0, z: 5.2, w: 3.2, d: 1.6, h: 1.00, rot: -0.08, color: '#6f777f', label: '废弃车辆' },

      /* 沙袋掩体：贴着西墙根，矮，传感器能部分越过去 */
      { kind: 'box', x: -4.4, z: -5.0, w: 2.2, d: 0.9, h: 0.55, rot: 0.04, color: '#8d8574', label: '沙袋' },
      { kind: 'box', x: -4.4, z: 4.6, w: 2.2, d: 0.9, h: 0.55, rot: -0.05, color: '#8d8574', label: '沙袋' },

      /* 正门两侧的门柱：把正门"框"出来，视觉上就是入口。
       * 位置放到 z=±2.2、半径收到 0.30 —— 离门洞留足距离，不会把门夹窄。 */
      { kind: 'pillar', x: -3.6, z: -2.2, r: 0.30, h: 2.20, color: '#8f959e', label: '门柱' },
      { kind: 'pillar', x: -3.6, z: 2.2, r: 0.30, h: 2.20, color: '#8f959e', label: '门柱' },

      /* 院子杂物 */
      { kind: 'cyl', x: -10.2, z: -6.2, r: 0.35, h: 0.90, color: '#818fa4', label: '油桶' },
      { kind: 'cyl', x: -10.6, z: 1.6, r: 0.35, h: 0.90, color: '#818fa4', label: '油桶' },
      { kind: 'box', x: -7.0, z: -8.8, w: 1.4, d: 1.2, h: 0.85, rot: 0.18, color: '#998772', label: '木箱' },
      { kind: 'pallet', x: -9.0, z: 2.9, w: 1.2, d: 1.0, rot: 0.22, color: '#998772' },

      /* 铁皮围挡：把院子西南角切掉，逼机器人先往北绕 */
      { kind: 'wall', x: -5.0, z: -9.6, w: 2.6, d: 0.30, h: 1.05, rot: 0, color: '#8e9299', label: '铁皮围挡' },

      /* 警戒锥桶 */
      { kind: 'cone', x: -9.8, z: 8.8, r: 0.22, h: 0.42, color: '#a28d7f' },
      { kind: 'cone', x: -9.0, z: 9.4, r: 0.22, h: 0.42, color: '#a28d7f' },
      { kind: 'cone', x: -10.6, z: 9.6, r: 0.22, h: 0.42, color: '#a28d7f' },
      { kind: 'cone', x: -5.6, z: -2.6, r: 0.22, h: 0.42, color: '#a28d7f' },
      { kind: 'cone', x: -4.9, z: 2.9, r: 0.22, h: 0.42, color: '#a28d7f' },

      /* =========================================================
       *  楼体 · 外墙（h=1.15，一人多高，站着看不见里面）
       *  正门开在西墙，z -1.30 ~ 1.30，净宽 2.6m
       * ======================================================= */
      { kind: 'wall', x: -3.00, z: -4.475, w: 6.35, d: 0.30, h: 1.15, rot: PI / 2, color: '#9aa2ad', label: '外墙' },
      { kind: 'wall', x: -3.00, z: 4.475, w: 6.35, d: 0.30, h: 1.15, rot: PI / 2, color: '#9aa2ad' },
      { kind: 'wall', x: 3.65, z: -7.80, w: 13.60, d: 0.30, h: 1.15, rot: 0, color: '#9aa2ad' },
      { kind: 'wall', x: 3.65, z: 7.80, w: 13.60, d: 0.30, h: 1.15, rot: 0, color: '#9aa2ad' },
      { kind: 'wall', x: 10.60, z: 0.00, w: 15.90, d: 0.30, h: 1.15, rot: PI / 2, color: '#9aa2ad' },

      /* =========================================================
       *  楼体 · 走廊隔墙 V1（x = 2.40），两个门洞各 1.8m
       *    北门 z -5.70 ~ -3.90  → 进北侧制作间（诱饵）
       *    南门 z  3.10 ~  4.90  → 进南侧大厅（通往目标）
       * ======================================================= */
      { kind: 'wall', x: 2.40, z: -6.675, w: 1.95, d: 0.30, h: 0.95, rot: PI / 2, color: '#8d949e', label: '隔墙' },
      { kind: 'wall', x: 2.40, z: -0.400, w: 7.00, d: 0.30, h: 0.95, rot: PI / 2, color: '#8d949e' },
      { kind: 'wall', x: 2.40, z: 6.275, w: 2.75, d: 0.30, h: 0.95, rot: PI / 2, color: '#8d949e' },

      /* =========================================================
       *  楼体 · 南北分界墙 H1（z = 0）：两间屋子只能各自从走廊进，
       *  中间不互通 —— 这是"必须绕"的关键。
       * ======================================================= */
      { kind: 'wall', x: 6.50, z: 0.00, w: 7.90, d: 0.30, h: 0.95, rot: 0, color: '#8d949e' },

      /* =========================================================
       *  楼体 · 最里侧房间（目标）的围合
       *  V2 在 x = 6.80，把大厅南侧隔成单间
       *  H2 在 z = 4.40，门洞 x 8.20 ~ 10.00（净宽 1.8m）
       * ======================================================= */
      { kind: 'wall', x: 6.80, z: 6.025, w: 3.25, d: 0.30, h: 0.95, rot: PI / 2, color: '#8d949e', label: '里间' },
      { kind: 'wall', x: 7.575, z: 4.40, w: 1.25, d: 0.30, h: 0.95, rot: 0, color: '#8d949e' },
      { kind: 'wall', x: 10.225, z: 4.40, w: 0.45, d: 0.30, h: 0.95, rot: 0, color: '#8d949e' },

      /* =========================================================
       *  楼内 · 走廊杂物（5.1m 宽的走廊，被切成 S 形）
       *  两件杂物在 z 上错开、在 x 上分开，中间永久留出 ≥1m 通道。
       * ======================================================= */
      { kind: 'box', x: -1.60, z: -6.20, w: 1.2, d: 1.1, h: 0.90, rot: 0.12, color: '#998772', label: '纸箱' },
      { kind: 'cyl', x: 1.35, z: -5.00, r: 0.30, h: 0.85, color: '#7e6e5b', label: '煤气罐' },
      { kind: 'box', x: -0.80, z: 6.60, w: 1.3, d: 1.3, h: 0.80, rot: -0.15, color: '#9e8d78', label: '纸箱' },

      /* =========================================================
       *  楼内 · 北侧制作间（诱饵分支：东西最多，但目标不在这儿）
       * ======================================================= */
      { kind: 'box', x: 8.60, z: -6.40, w: 1.8, d: 1.1, h: 0.80, rot: 0.06, color: '#6b6355', label: '工作台' },
      { kind: 'box', x: 9.90, z: -2.40, w: 0.9, d: 1.5, h: 1.60, rot: 0, color: '#5f5a52', label: '铁柜' },
      { kind: 'box', x: 5.40, z: -6.60, w: 1.5, d: 1.5, h: 0.90, rot: 0.15, color: '#aa9c89', label: '货箱' },
      { kind: 'cyl', x: 4.20, z: -3.00, r: 0.35, h: 0.90, color: '#818fa4', label: '油桶' },
      { kind: 'box', x: 6.40, z: -2.20, w: 1.4, d: 1.2, h: 0.75, rot: -0.20, color: '#9e8d78' },

      /* =========================================================
       *  楼内 · 南侧大厅
       *  V1 南门（z 3.1~4.9）朝东是必经之路，所以大厅里的杂物
       *  全部压在 z 靠北（挨着 H1）或贴东墙，把门口的走廊让出来。
       * ======================================================= */
      { kind: 'box', x: 5.20, z: 1.60, w: 1.6, d: 1.6, h: 0.90, rot: 0.18, color: '#aa9c89', label: '货箱' },
      { kind: 'box', x: 4.40, z: 6.40, w: 1.4, d: 1.4, h: 0.75, rot: -0.22, color: '#9e8d78' },
      { kind: 'cyl', x: 9.30, z: 2.60, r: 0.35, h: 0.90, color: '#818fa4', label: '油桶' },
      /* 承重柱放在大厅东北角、贴着 H1 那一侧 —— 不能落进目标房间，
       * 也不能压在 z≈4.2 这条必经通道上。 */
      { kind: 'pillar', x: 10.00, z: 1.20, r: 0.40, h: 2.00, color: '#a3a9b2', label: '承重柱' },

      /* =========================================================
       *  楼内 · 目标房间（最里侧）：只有一只弹药箱，空得可疑
       * ======================================================= */
      { kind: 'box', x: 7.60, z: 5.20, w: 1.1, d: 0.9, h: 0.75, rot: 0.10, color: '#757055', label: '弹药箱' }
    ]
  };

  /* ---------------------------------------------------------------
   * 第 6 关 · 传感器实验室（1.8.0 新增）
   *
   * 这一关不讲"怎么避障"，只讲"传感器到底能看见什么"。
   * 场上沿 +X 方向摆了四件高度不同的东西，故意让它们的**平面轮廓差不多大**，
   * 唯一的区别是高度：
   *   托盘 h=0.14、锥桶 h=0.42、矮墙 h=0.50、货箱 h=1.00、立柱 h=2.40
   * 于是：
   *   · 超声波 / 激光雷达（贴地扫）→ 四件全看得见；
   *   · 高位毫米波（架在 0.55 m 桅杆上，按 0.8 倍算是 0.44 m 的"高度门槛"）
   *     → 只看得到矮墙、货箱、立柱，**看不见托盘和锥桶**。
   * 这是整本书里最难讲清楚的一件事：传感器不是一个"全知的眼睛"，
   * 它只是在某个高度、某个角度上取了一小片信息。
   * ------------------------------------------------------------- */
  LEVELS.probe = {
    id: 'probe',
    name: '第 6 关 · 传感器实验室',
    subtitle: '它可以探测到哪些物体，取决于它的高度',
    difficulty: 2,
    theme: 'classroom',
    desc: '这条走廊上摆着五件东西，平面轮廓差不多大，只有高度不一样：' +
          '托盘 14 厘米、锥桶 42 厘米、矮墙 50 厘米、货箱 1 米、立柱 2.4 米。' +
          '开过去，逐个记下每种传感器读到什么。' +
          '你会发现高位毫米波对着托盘和锥桶，读数是空的。',
    goalHint: '先把前部模块在「超声波 / 激光测距 / 云台声呐」之间来回换，' +
              '再把顶部在「毫米波 / 环阵」之间换，看同一堆东西的读数差多少；' +
              '最后换驱动模块对比履带和差速的起步差别。',
    spawn: { x: -9.0, z: 0, yaw: 0 },
    goal: { x: 8.6, z: 0, r: 0.6 },
    bounds: { minX: -10.6, maxX: 10.6, minZ: -7.6, maxZ: 7.6 },
    floor: { w: 22, d: 16, color1: '#d8d8d4', color2: '#d2d2ce', tile: 1.25 },
    props: [
      { kind: 'pallet',  x: -3.0, z: 1.30, w: 1.2, d: 1.0, h: 0.14, color: '#c3b9a4', label: '托盘 14cm' },
      { kind: 'cone',    x: -0.6, z: -1.30, r: 0.22, h: 0.42, color: '#a28d7f', label: '锥桶 42cm' },
      /* 横在正前方的一小段矮墙：唯一必须绕过去的那个 */
      { kind: 'wall',    x: 2.0,  z: 0,     w: 3.0, d: 0.35, h: 0.50, rot: PI / 2, color: '#d9d5cb', label: '矮墙 50cm' },
      { kind: 'box',     x: 4.6,  z: 1.40,  w: 0.9, d: 0.9,  h: 1.00, rot: 0.20, color: '#aa9c89', label: '货箱 1m' },
      { kind: 'pillar',  x: 6.4,  z: -1.40, r: 0.50, h: 2.40, color: '#b3aa98', label: '立柱 2.4m' }
    ]
  };

  /* ---------------------------------------------------------------
   * 第 7 关 · 地形实验室（v2.3）
   * 一条横贯东西的走廊，从左到右铺四种地面：
   *   地毯（软、略慢）→ 草坪（软、耗电）→ 碎石（明显减速、打滑）→ 湿地（几乎不减速但打滑最凶）
   * 五种地面的系数定义在 js/terrain.js 的 RL.TERRAIN 里，
   * 这里只负责"哪一块地铺什么"，以及给每块地起个名字显示在地图上。
   * 关键教学设计：障碍物只有两排锥桶，几乎不挡路 ——
   * 学生看到的差别只可能来自地面和轮组，不会跟"绕障碍"混在一起。
   * ------------------------------------------------------------- */
  LEVELS.terrain = {
    id: 'terrain',
    name: '第 7 关 · 地形实验室',
    subtitle: '同一台车，四种地面',
    difficulty: 4,
    theme: 'classroom',
    desc: '这条走廊从左到右铺着四种地面：地毯、草坪、碎石、湿地。' +
          '障碍只有两排锥桶，基本不挡路 —— 所以同一条直线走下来，' +
          '快慢、跑偏、掉电的差别，全都来自脚下这块地。',
    goalHint: '先用差速轮组跑一遍记时间；再换四驱越野、竞速窄胎各跑一遍。' +
              '注意右下角「耗电」读数：湿地上竞速胎最快，但打滑也最凶。',
    spawn: { x: -8.8, z: 0, yaw: 0 },
    goal: { x: 8.2, z: 0, r: 0.7 },
    bounds: { minX: -10.6, maxX: 10.6, minZ: -7.6, maxZ: 7.6 },
    floor: { w: 22, d: 16, color1: '#cfcfca', color2: '#c7c7c2', tile: 1.25 },
    /* 地形块：不挡路、不挡传感器，只改速度 / 打滑 / 耗电 */
    terrain: [
      { kind: 'carpet', x0: -6.6, x1: -3.7, z0: -6.6, z1: 6.6, label: '地毯' },
      { kind: 'grass',  x0: -3.7, x1: -0.8, z0: -6.6, z1: 6.6, label: '草坪' },
      { kind: 'gravel', x0: -0.8, x1: 2.1,  z0: -6.6, z1: 6.6, label: '碎石' },
      { kind: 'wet',    x0: 2.1,  x1: 5.0,  z0: -6.6, z1: 6.6, label: '湿地' }
    ],
    props: [
      /* 两排锥桶：只做"地面分界"的视觉标记，故意摆在靠墙处，不挡主通道 */
      { kind: 'cone', x: -6.6, z: 6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: -3.7, z: 6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: -0.8, z: 6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: 2.1,  z: 6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: 5.0,  z: 6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: -6.6, z: -6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: -3.7, z: -6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: -0.8, z: -6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: 2.1,  z: -6.2, r: 0.22, h: 0.42, color: '#b08a6a' },
      { kind: 'cone', x: 5.0,  z: -6.2, r: 0.22, h: 0.42, color: '#b08a6a' }
    ]
  };

  /* ---------------------------------------------------------------
   * 第 8 关 · 自由创作
   * 空场地，用户用画布编辑器自己摆障碍。editable 是给 UI 看的：
   * 有它就显示左侧地图编辑器面板。
   * 这里的 props 只是"默认地图"，用户改动会写进 LEVEL_OVERRIDES.editor。
   * ------------------------------------------------------------- */
  LEVELS.editor = {
    id: 'editor',
    name: '第 8 关 · 自由创作',
    subtitle: '这张地图由你来画',
    difficulty: 3,
    editable: true,
    theme: 'warehouse',
    desc: '前面五关的场地都是老师摆好的。这一关的空场地交给你：' +
        '拖出墙和箱子，摆好起点和终点，然后切到「试玩」让机器人走一遍。' +
        '画一张自己觉得难、但一定能走通的地图。',
    goalHint: '先摆大结构（墙、走廊），再撒小物件（锥桶、油桶）。摆完记得看右下角的问题提示。',
    spawn: { x: -8.6, z: -6.8, yaw: 0.75 },
    goal: { x: 8.4, z: 6.6, r: 0.7 },
    bounds: { minX: -10.6, maxX: 10.6, minZ: -8.6, maxZ: 8.6 },
    floor: { w: 22, d: 18, color1: '#d8d8d4', color2: '#d1d1cd', tile: 1.3 },
    props: [
      { kind: 'wall',    x: 0,    z: 0,    w: 6.0, d: 0.30, h: 0.50, rot: 0 },
      { kind: 'box',     x: -5.0, z: 3.2,  w: 1.6, d: 1.6,  h: 1.00, rot: 0.30, label: '货箱' },
      { kind: 'box',     x: 4.5,  z: -3.0, w: 1.2, d: 1.2,  h: 0.80, rot: -0.25 },
      { kind: 'pillar',  x: -3.5, z: -4.5, r: 0.50, h: 2.00 },
      { kind: 'pillar',  x: 5.5,  z: 4.0,  r: 0.45, h: 1.80 },
      { kind: 'cyl',     x: -7.0, z: 4.5,  r: 0.35, h: 0.90, label: '油桶' }
    ]
  };

  RL.LEVEL_ORDER = ['line', 'sensor', 'reactive', 'maze', 'arena', 'probe', 'terrain', 'editor'];

  /** 取关卡（找不到时回落到第一关） */
  RL.LEVELS.get = function (id) {
    return RL.LEVELS[id] || RL.LEVELS.line;
  };

  /* =============================================================
   * 开发期自检：RL.LEVELS.validate(id) -> 中文问题数组（空数组 = 通过）
   * 检查项：
   *   1. 地面尺寸与 bounds 是否自洽
   *   2. spawn / goal 是否在场地内
   *   3. goal 是否与任何实体重叠
   *   4. spawn 周围 0.8m 是否干净
   *   5. 实体之间是否真实重叠（视觉会穿模）
   *   6. spawn -> goal 是否存在通路（0.19m 机器人半径撒点 BFS）
   *   7. 通路在 0.5m 半径下是否依然存在（通道净宽 >= 1m 的宽松检查）
   * ============================================================= */

  /** 把 props 展开成与 world.js 相同的 solids 结构。
   *  形状与缺省尺寸统一查 PROP_KINDS，跟 world2d 的 _buildSolids 共用一张表，
   *  所以新增物件只需要往表里加一行，校验器与渲染器自动认识它。 */
  function solidsOf(L) {
    var out = [], i, p, def;
    var props = L.props || [];
    for (i = 0; i < props.length; i++) {
      p = props[i];
      def = kindDef(p.kind);
      if (!def) continue;   // 未知 kind 直接忽略（world2d 也不会画它）
      if (def.shape === 'cyl') {
        out.push({
          type: 'cyl', cx: p.x, cz: p.z,
          r: (p.r !== undefined ? p.r : def.r),
          h: (p.h !== undefined ? p.h : def.h),
          kind: p.kind
        });
      } else {
        out.push({
          type: 'box', cx: p.x, cz: p.z,
          hx: (p.w !== undefined ? p.w : def.w) / 2,
          hz: (p.d !== undefined ? p.d : def.d) / 2,
          rot: p.rot || 0,
          h: (p.h !== undefined ? p.h : def.h),
          kind: p.kind
        });
      }
    }
    return out;
  }

  /** 圆心到实体表面的穿透深度（<=0 表示不重叠） */
  function penCircle(x, z, r, s) {
    if (s.type === 'cyl') {
      var dx = x - s.cx, dz = z - s.cz;
      var d = Math.sqrt(dx * dx + dz * dz);
      return r + s.r - d;
    }
    var c = Math.cos(s.rot), sn = Math.sin(s.rot);
    var ex0 = x - s.cx, ez0 = z - s.cz;
    var lx = ex0 * c - ez0 * sn;
    var lz = ex0 * sn + ez0 * c;
    var qx = lx < -s.hx ? -s.hx : (lx > s.hx ? s.hx : lx);
    var qz = lz < -s.hz ? -s.hz : (lz > s.hz ? s.hz : lz);
    var ex = lx - qx, ez = lz - qz;
    var d2 = ex * ex + ez * ez;
    if (d2 > r * r) return -1;
    var d0 = Math.sqrt(d2);
    if (d0 > 1e-9) return r - d0;
    var ox = s.hx - Math.abs(lx), oz = s.hz - Math.abs(lz);
    return (ox < oz ? ox : oz) + r;
  }

  function blocked(solids, x, z, r) {
    for (var i = 0; i < solids.length; i++) {
      if (penCircle(x, z, r, solids[i]) > 0) return true;
    }
    return false;
  }

  /* ---- 两个实体是否真的相交（2D 分离轴 + 盒-圆距离），用于查穿模 ---- */

  /** 盒体在局部坐标下的四个角（世界坐标） */
  function boxCorners(s) {
    var c = Math.cos(s.rot), sn = Math.sin(s.rot);
    var pts = [];
    var sx = [-1, 1, 1, -1], sz = [-1, -1, 1, 1];
    for (var i = 0; i < 4; i++) {
      var lx = sx[i] * s.hx, lz = sz[i] * s.hz;
      pts.push({ x: s.cx + lx * c - lz * sn, z: s.cz + lx * sn + lz * c });
    }
    return pts;
  }

  /** 点集在 (ax, az) 上的投影区间 */
  function projectOn(pts, ax, az) {
    var mn = Infinity, mx = -Infinity;
    for (var i = 0; i < pts.length; i++) {
      var d = pts[i].x * ax + pts[i].z * az;
      if (d < mn) mn = d;
      if (d > mx) mx = d;
    }
    return { mn: mn, mx: mx };
  }

  /** 2D OBB 相交（SAT），eps 为允许的最大重叠量 */
  function obbOverlap(a, b, eps) {
    var pa = boxCorners(a), pb = boxCorners(b);
    var axes = [
      { x: Math.cos(a.rot), z: Math.sin(a.rot) },
      { x: -Math.sin(a.rot), z: Math.cos(a.rot) },
      { x: Math.cos(b.rot), z: Math.sin(b.rot) },
      { x: -Math.sin(b.rot), z: Math.cos(b.rot) }
    ];
    for (var i = 0; i < axes.length; i++) {
      var ia = projectOn(pa, axes[i].x, axes[i].z);
      var ib = projectOn(pb, axes[i].x, axes[i].z);
      var ov = Math.min(ia.mx, ib.mx) - Math.max(ia.mn, ib.mn);
      if (ov <= eps) return 0;   /* 该轴上已分离 */
    }
    return 1;
  }

  /** 盒体与圆的最近距离（负值表示相交） */
  function boxCircleSignedDist(s, cx, cz, r) {
    var c = Math.cos(s.rot), sn = Math.sin(s.rot);
    var ex = cx - s.cx, ez = cz - s.cz;
    var lx = ex * c - ez * sn;
    var lz = ex * sn + ez * c;
    var qx = lx < -s.hx ? -s.hx : (lx > s.hx ? s.hx : lx);
    var qz = lz < -s.hz ? -s.hz : (lz > s.hz ? s.hz : lz);
    var dx = lx - qx, dz = lz - qz;
    var d = Math.sqrt(dx * dx + dz * dz);
    if (d > 1e-9) return d - r;
    /* 圆心在盒内：取到最近边的距离 */
    var ox = s.hx - Math.abs(lx), oz = s.hz - Math.abs(lz);
    return -((ox < oz ? ox : oz) + r);
  }

  /** 两实体相交返回 true（eps 容差，避免共边误报） */
  function solidsOverlap(a, b, eps) {
    if (a.type === 'box' && b.type === 'box') return obbOverlap(a, b, eps) === 1;
    if (a.type === 'box' && b.type === 'cyl') return boxCircleSignedDist(a, b.cx, b.cz, b.r) < -eps;
    if (a.type === 'cyl' && b.type === 'box') return boxCircleSignedDist(b, a.cx, a.cz, a.r) < -eps;
    var dx = a.cx - b.cx, dz = a.cz - b.cz;
    return Math.sqrt(dx * dx + dz * dz) < a.r + b.r - eps;
  }

  /** 在 bounds 内做撒点 BFS，判断 from -> to 是否可达 */
  function reachable(L, solids, r, from, to) {
    var b = L.bounds;
    var x0 = b.minX + r, x1 = b.maxX - r;
    var z0 = b.minZ + r, z1 = b.maxZ - r;
    if (x0 >= x1 || z0 >= z1) return false;
    if (from.x < x0 || from.x > x1 || from.z < z0 || from.z > z1) return false;
    if (to.x < x0 || to.x > x1 || to.z < z0 || to.z > z1) return false;

    var step = 0.20;
    var nx = Math.floor((x1 - x0) / step) + 1;
    var nz = Math.floor((z1 - z0) / step) + 1;
    var n = nx * nz;
    var block = new Uint8Array(n);
    var i, j, idx, x, z;
    for (j = 0; j < nz; j++) {
      z = z0 + j * step;
      for (i = 0; i < nx; i++) {
        x = x0 + i * step;
        block[j * nx + i] = blocked(solids, x, z, r) ? 1 : 0;
      }
    }
    function cellOf(px, pz) {
      var ci = Math.round((px - x0) / step);
      var cj = Math.round((pz - z0) / step);
      if (ci < 0) ci = 0;
      if (ci > nx - 1) ci = nx - 1;
      if (cj < 0) cj = 0;
      if (cj > nz - 1) cj = nz - 1;
      return cj * nx + ci;
    }
    var start = cellOf(from.x, from.z);
    var goal = cellOf(to.x, to.z);
    if (block[start]) {
      /* 起点正好卡在膨胀区里：在 0.6m 邻域内找一个最近的空格作为起点 */
      var best = -1, bestD = Infinity;
      for (j = 0; j < nz; j++) {
        for (i = 0; i < nx; i++) {
          idx = j * nx + i;
          if (block[idx]) continue;
          var ddx = (x0 + i * step) - from.x, ddz = (z0 + j * step) - from.z;
          var dd = ddx * ddx + ddz * ddz;
          if (dd < bestD && dd <= 0.36) { bestD = dd; best = idx; }
        }
      }
      if (best < 0) return false;
      start = best;
    }
    var seen = new Uint8Array(n);
    var queue = new Int32Array(n);
    var head = 0, tail = 0;
    queue[tail++] = start; seen[start] = 1;
    while (head < tail) {
      var cur = queue[head++];
      if (cur === goal) return true;
      var ci2 = cur % nx, cj2 = (cur - ci2) / nx;
      /* 四邻域 */
      if (ci2 > 0) { idx = cur - 1; if (!seen[idx] && !block[idx]) { seen[idx] = 1; queue[tail++] = idx; } }
      if (ci2 < nx - 1) { idx = cur + 1; if (!seen[idx] && !block[idx]) { seen[idx] = 1; queue[tail++] = idx; } }
      if (cj2 > 0) { idx = cur - nx; if (!seen[idx] && !block[idx]) { seen[idx] = 1; queue[tail++] = idx; } }
      if (cj2 < nz - 1) { idx = cur + nx; if (!seen[idx] && !block[idx]) { seen[idx] = 1; queue[tail++] = idx; } }
    }
    return seen[goal] === 1;
  }

  function f2(v) { return (Math.round(v * 100) / 100).toFixed(2); }

  RL.LEVELS.solidsOf = solidsOf;      /* 开发期工具，world.js 不依赖它 */
  RL.LEVELS.penCircle = penCircle;    /* 同上 */

  /** 对任意"关卡对象"做校验（编辑器草稿也能直接用）。
   *  这里只认 L 参数，不再从 RL.LEVELS 里查表 —— 这样默认模板和用户草稿
   *  可以走同一套规则，但互不影响。 */
  RL.LEVELS.validateLevel = function (L) {
    if (!L) return ['关卡对象为空'];
    var bad = [];
    var b = L.bounds, f = L.floor || {};
    var hw = (f.w || 0) / 2, hd = (f.d || 0) / 2;

    /* 1. 地面与 bounds 自洽 */
    if (Math.abs(b.maxX - (hw - WALL_T)) > 0.005 || Math.abs(b.minX + (hw - WALL_T)) > 0.005) {
      bad.push('bounds 的 X 范围与地面宽度不自洽（应为 ±' + f2(hw - WALL_T) + '）');
    }
    if (Math.abs(b.maxZ - (hd - WALL_T)) > 0.005 || Math.abs(b.minZ + (hd - WALL_T)) > 0.005) {
      bad.push('bounds 的 Z 范围与地面深度不自洽（应为 ±' + f2(hd - WALL_T) + '）');
    }

    /* 2. spawn / goal 在场地内 */
    if (L.spawn.x < b.minX + ROBOT_R || L.spawn.x > b.maxX - ROBOT_R ||
        L.spawn.z < b.minZ + ROBOT_R || L.spawn.z > b.maxZ - ROBOT_R) {
      bad.push('spawn 超出可行走范围');
    }
    if (L.goal.x < b.minX || L.goal.x > b.maxX || L.goal.z < b.minZ || L.goal.z > b.maxZ) {
      bad.push('goal 超出可行走范围');
    }

    var solids = solidsOf(L);
    var i, j;

    /* 3. goal 不与实体重叠 */
    for (i = 0; i < solids.length; i++) {
      var pen = penCircle(L.goal.x, L.goal.z, L.goal.r || 0.7, solids[i]);
      if (pen > 0) {
        bad.push('goal 与第 ' + (i + 1) + ' 个实体（' + (solids[i].kind || '?') + '）重叠 ' + f2(pen) + ' m');
      }
    }

    /* 4. spawn 周围 0.8m 干净 */
    for (i = 0; i < solids.length; i++) {
      var p2 = penCircle(L.spawn.x, L.spawn.z, 0.8, solids[i]);
      if (p2 > 0) {
        bad.push('spawn 周围 0.8m 内有实体（' + (solids[i].kind || '?') + '），需要 ' + f2(p2) + ' m 空间');
      }
    }

    /* 5. 实体之间真实相交（视觉穿模） */
    for (i = 0; i < solids.length; i++) {
      for (j = i + 1; j < solids.length; j++) {
        if (solidsOverlap(solids[i], solids[j], 0.02)) {
          bad.push('第 ' + (i + 1) + ' 与第 ' + (j + 1) + ' 个实体相交（' +
                   (solids[i].kind || '?') + ' @ ' + f2(solids[i].cx) + ',' + f2(solids[i].cz) + ' 与 ' +
                   (solids[j].kind || '?') + ' @ ' + f2(solids[j].cx) + ',' + f2(solids[j].cz) + '）');
        }
      }
    }

    /* 6. 通路：0.19m 半径必须可达 */
    if (!reachable(L, solids, ROBOT_R, L.spawn, L.goal)) {
      bad.push('从 spawn 到 goal 没有通路（机器人半径 ' + ROBOT_R + ' m）');
    }
    /* 7. 宽松检查：0.5m 半径仍可达（提示通道过窄） */
    if (!reachable(L, solids, 0.5, L.spawn, L.goal)) {
      bad.push('通道偏窄：0.5m 半径的圆无法通过（通道净宽不足 1m）');
    }

    return bad;
  };

  /** 按 id 校验默认模板（validateAll / __LAB_DIAG 走这里，永远看模板不看草稿） */
  RL.LEVELS.validate = function (id) {
    var L = RL.LEVELS[id];
    if (!L) return ['未知关卡 id: ' + id];
    return RL.LEVELS.validateLevel(L);
  };

  /** 一次跑完全部关卡，返回 {id: 问题数组} */
  RL.LEVELS.validateAll = function () {
    var out = {}, i, id;
    for (i = 0; i < RL.LEVEL_ORDER.length; i++) {
      id = RL.LEVEL_ORDER[i];
      out[id] = RL.LEVELS.validate(id);
    }
    return out;
  };

})(typeof window !== 'undefined' ? window : this);
