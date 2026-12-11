/* ============================================================================
 * 无人机蜂群 · 编队与攻击实验室 2D —— 互动版数据源
 * SWARM-01 SIM DATA · 唯一数字源
 *
 * 本文件是互动版里所有数字的唯一出处。每条常量后面注明它在实验室源码里的位置，
 * 改实验室 → 改这里 → 跑 node tools/check.cjs 确认没有漂移。
 *
 * 出处对照（路径相对 swarm-lab-2d-v1.0.0/）：
 *   swarm-lab-2d/app/js/core.js:236-265   SW.CONFIG
 *   swarm-lab-2d/app/data/world.js:45-114 SW.FORMS / SW.formSlots
 *   swarm-lab-2d/app/data/world.js        SCENARIOS / SW.validateScenario / SW.evalGoal
 *   swarm-lab-2d/app/js/metrics.js:21-49  报警规则 RULES
 *   swarm-lab-2d/app/js/faults.js:18-43   SW.FAULT_LIST
 *   swarm-lab-2d/app/js/mission.js:18-77  SW.MISSION_BLOCKS
 *   swarm-lab-2d/app/js/mission.js:169-175 DEMO 示例任务
 * ========================================================================== */
(function (root) {
  'use strict';

  /* 整个互动版只有这一处指向实验室本体。搬目录只改这一行。 */
  var LAB_HREF = '../swarm-lab-2d/app/index.html';

  /* ---------------------------------------------------------------- 元信息 */
  var META = {
    lab: '无人机蜂群 · 编队与攻击实验室 2D',
    code: 'SWARM-01',
    version: '1.3.0',
    subtitle: '战术级数字孪生 · 群体行为 · 约束下的规划',
    audience: '初中高年级 · 高中通用技术/信息技术 · 大学一年级',
    lessonMinutes: 45,
    labHref: LAB_HREF,
    /* 实验室本体不支持 URL 参数指定场景（app/ 下无 location.hash/search、无 postMessage），
     * 所以这里只能给到 index.html，场景要学生自己在顶栏切。
     * 但本互动版自己支持 #s03 这样的深链，见 js/simapp.js 的 scenarioFromHash()。 */
    labNote: '打开后默认停在 s01，请在顶栏「场景」下拉里切到本讲对应的关卡。'
  };

  /* ------------------------------------------------------- SW.CONFIG 镜像 */
  /* 逐字镜像 app/js/core.js:236-265。check.cjs 会做正则比对。 */
  var CONFIG = {
    sim: { dt: 1 / 120, maxSubSteps: 8, timeScale: [0.25, 0.5, 1, 2, 4], defaultTimeScale: 1 },
    drone: {
      R: { name: '侦察型', vMax: 22, aMax: 9, r: 0.6, sensorR: 90, fov: 140, battery: 100, drain: 0.2, drainV: 0.015 },
      A: { name: '攻击型', vMax: 16, aMax: 7, r: 0.6, sensorR: 45, fov: 360, battery: 100, drain: 0.25, drainV: 0.02, boost: 1.2, detonateR: 2.5, dud: 0.08 },
      D: { name: '诱饵型', vMax: 20, aMax: 9, r: 0.6, sensorR: 0, fov: 0, battery: 100, drain: 0.2, drainV: 0.015, signature: 2 },
      /* 中继型是课件侧新增的第四种机型（实验室本体只有 R/A/D）。
       * relayR 是它的「转发半径」：只要和一台中继机相距 relayR 以内，
       * 就算连上了 —— 链路半径从 80 m 变成 170 m。
       * immuneJam：干扰圈对它无效。它要能扎进干扰区把链子接起来，
       * 否则「用中继对抗干扰」这个教法根本不成立。 */
      L: {
        name: '中继型', vMax: 18, aMax: 7, r: 0.6, sensorR: 0, fov: 0,
        battery: 100, drain: 0.22, drainV: 0.018,
        relayR: 170, immuneJam: true
      },
      /* 导弹型是课件侧新增的第五种机型（实验室本体只有 R/A/D）。
       * 它自己不带战斗部：在 standoff 圈（200 m）上待着，把导弹打出去，
       * 导弹由侦察机照射制导 —— 没有 R 机贴到目标头上，它一发也发不出去。
       * missiles / reload 是发射架：3 发、6 秒装填一发。 */
      M: {
        name: '导弹型', vMax: 18, aMax: 7, r: 0.6, sensorR: 0, fov: 0,
        battery: 100, drain: 0.24, drainV: 0.02, signature: 1.2,
        missiles: 3, reload: 6
      }
    },
    /* 制导导弹（s10）。这套数就是这一关的教具：
     *   range 320 m 是发射上限、standoff 200 m 是它自己站着的地方；
     *   laserR 85 m 是「侦察机得贴多近才算照上」；
     *   pk 0.90 有照射、losP 0.25 断照后变惯性弹 —— 0.9 → 0.25 的落差就是全部。
     * 断照能不能命中，取决于发射时的距离与目标有没有动，所以不要指望它是个定值。 */
    missile: {
      range: 320, standoff: 200, laserR: 85, speed: 120,
      pk: 0.90, losP: 0.25, flight: 2.6
    },
    boids: { neighborR: 30, sepR: 8, wSep: 1.6, wAli: 0.9, wCoh: 0.5, wForm: 1.4, wAvoid: 2.0, avoidOn: true },
    form: { spacing: 12, spacingMin: 6, spacingMax: 30 },
    comms: { linkR: 80, lostHold: 10 },
    /* ctrlKill：被干扰的机子立刻失控；失控且持续失联超过这么多秒，
     * 就直接按「已战损」记账 —— 不是飞丢，是掉下来了。 */
    jam: { r: 60, dropP: 0.6, gpsMax: 8, gpsRate: 2, ctrlKill: 8 },
    /* 防空略微加强（互动版可调；实验室原值是 engageR 95 / reload 6 / pk 0.75 / tracks 2 / ammo 12）。
     * 只抬一档就够：它是 20 点的单位，一节课里被学生当「墙」用，太弱会被无脑绕过，
     * 太强则 60 点防守账直接封死天空，进攻方没有可玩的解法。
     * lead：导弹打的是「到点时你在哪儿」，取半个飞行时长做提前量 —— 打机动目标不再白打。 */
    /* 只抬四档：射程 95→110、命中 0.75→0.8、连射 6→5 s、备弹 12→14；
     * 同时引导数保持 2 —— 调到 3 会变成弹幕，攻方没有可玩的缝。 */
    sam: { radarR: 135, engageR: 110, reload: 5, pk: 0.8, tracks: 2, ammo: 14, flight: 1.5, lead: 0.55 },
    intercept: { chaseR: 100, vMax: 18, aMax: 8 },
    home: { x: -250, z: 0, r: 25 },
    attack: { detonateR: 2.5, dud: 0.08, boost: 1.2 },
    metrics: { window: 40, replaySec: 120, replayHz: 10 },
    render: { cacheMaxPpm: 210, autoDowngradeFps: 26 }
  };

  /* ------------------------------------------------------------- 场地与队形 */
  var FIELD = { minX: -300, maxX: 300, minZ: -260, maxZ: 260 };   /* world.js: SW.FIELD */

  /* world.js: SW.TARGET_KINDS / SW.DEF_KINDS —— 互动版画布要按这些尺寸画 */
  var TARGET_KINDS = {
    post: { name: '指挥所', hp: 2, w: 14, d: 10 },
    depot: { name: '油料库', hp: 1, w: 18, d: 12 },
    radar: { name: '雷达站', hp: 1, w: 8, d: 8 },
    vehicle: { name: '车辆', hp: 1, w: 5, d: 3, speed: 8 }
  };

  var DEF_KINDS = {
    sam: { name: '防空单元', r: 6 },
    jam: { name: '干扰机', r: 4 },
    swarm: { name: '拦截蜂群', r: 4 }
  };

  /* ------------------------------------------------------- 点数预算（课件侧） */
  /* 对抗关（s11）是两个独立的池子：进攻方买无人机、防守方买阵地，互不挪用。
   * 只给一个池子的话，「多放一台 SAM」就等于「少买两架攻击机」—— 防守方是在
   * 拿自己的兵力补贴对手，两边的取舍也没法各自独立优化。拆成两本账之后：
   *   进攻方配「侦察铺网 / 攻击弹量 / 诱饵骗弹 / 中继拉链」；
   *   防守方配「防空打硬目标 / 干扰断链 / 蜂群拼数量」。
   * 两池比例 2 : 1，因为攻方要突破，本来就需要更多资源。 */
  var COST = { R: 4, A: 10, D: 6, L: 12, M: 18, sam: 20, jam: 14, swarm: 16 };
  var BUDGET = 140;              /* 非对抗编辑场景的兜底池（s11 用下面两个） */
  var ATK_BUDGET = 120;          /* 进攻方：买无人机 */
  var DEF_BUDGET = 60;           /* 防守方：买阵地 */

  /* 画布图例与调色板共用的机型表（顺序即图例顺序） */
  var DRONE_KINDS = [
    { type: 'R', name: '侦察型', short: '侦察', cost: COST.R, note: '看得见：侦察扇 90 m / 140°' },
    { type: 'A', name: '攻击型', short: '攻击', cost: COST.A, note: '打得着：起爆 2.5 m，哑弹 8%' },
    { type: 'D', name: '诱饵型', short: '诱饵', cost: COST.D, note: '被优先锁定：特征 2 倍' },
    { type: 'L', name: '中继型', short: '中继', cost: COST.L, note: '链得长：转发 170 m，免疫干扰' },
    { type: 'M', name: '导弹型', short: '导弹', cost: COST.M, note: '打得远：200 m 外发射，需侦察机照射' }
  ];

  var FORMS = [
    { id: 'line', name: '横队', en: 'LINE', note: '一字排开，正面最宽、纵深最浅' },
    { id: 'column', name: '纵队', en: 'COLUMN', note: '首尾相接，纵深最长、正面最窄' },
    { id: 'wedge', name: '楔形', en: 'WEDGE', note: '默认队形，尖头朝前，兼顾正面与纵深' },
    { id: 'diamond', name: '菱形', en: 'DIAMOND', note: '四角分布，各向同性最好' },
    { id: 'ring', name: '环形', en: 'RING', note: '等角分布，适合全向警戒' },
    { id: 'wall', name: '双列墙', en: 'WALL', note: '两列并排，横向覆盖最宽' }
  ];

  /* ------------------------------------------------------------- 十一个场景 */
  /* s01–s06 逐字取自 app/data/world.js 的 SCENARIOS；
   * s07 信号中继、s08 诱饵战术、s09 先拔眼、s10 超视距打击、s11 自由战场
   * 是课件侧新增的五关。
   * 数组顺序就是关卡顺序（顶栏下拉、深链、地形表都按这个走）：
   * 前六个讲基础（编队 / 侦察 / 抗干扰 / 饱和 / 对抗），s07–s10 讲四个专题机制，
   * s11 自由战场压轴 —— 机制都摸过了，才谈得上「自己画一个战场」。 */
  var SCENARIOS = [
    {
      id: 's01', name: '认识蜂群', en: 'FIRST CONTACT', difficulty: 1, minutes: 15, theme: 'day',
      spawn: '6 × R', targets: [], defenses: [], waypoints: [],
      goalMode: 'free', goalTitle: '自由探索',
      goalDetail: '玩明白三股力：分离、对齐、聚合。没有判据。',
      quality: {}, alarmRules: [],
      steps: [
        '点一架，看右栏速度与电量',
        '按 A 全选，点地图，看整群怎么飞',
        '把「分离」拉到 0，再飞一次',
        '按 ? 看这一关在教什么'
      ]
    },
    {
      id: 's02', name: '保持队形', en: 'KEEP FORMATION', difficulty: 2, minutes: 20, theme: 'day',
      spawn: '8 × R', targets: [], defenses: [],
      waypoints: [[-140, -150], [20, -190], [200, 30], [90, 180]],
      goalMode: 'course', goalTitle: '航点巡航',
      goalDetail: '四个航点全到，队形误差 < 15 m，零碰撞。',
      quality: { formErr: 15, collisions: 0 }, alarmRules: ['A107'],
      steps: [
        '按 A 全选，依次点 4 个航点',
        '看误差：转弯变大，直飞收敛',
        '间距 12 → 25，再飞一次',
        '换纵队，比较误差曲线'
      ]
    },
    {
      /* s03 是「中继」的第一课，比 s07 早四关。
        * 只放一个干扰圈、只要求「链子别断」，把三种画面先立起来：
        *   进圈 → 红叉「失控」；圈里被中继撑住 → 「受扰」但仍听指令；
        *   失控满 8 秒 → 留一个残骸标记（不是凭空消失）。
        * s07 再把这个机制推满：两个圈、更长的路、更低的分。 */
      id: 's03', name: '无声区', en: 'SILENT ZONE', difficulty: 3, minutes: 25, theme: 'dusk',
      spawn: '4 × R + 2 × L',
      targets: [{ kind: 'post', x: 230, z: -95 }],
      defenses: [{ kind: 'jam', x: 60, z: -95 }],
      waypoints: [[-95, -140], [-15, -100], [105, -95], [215, -95]],
      goalMode: 'relay', goalTitle: '中继接力',
      goalDetail: '中继进圈：最低链路 ≥ 80%，发现指挥所，3 架抵达。',
      quality: { linkPct: 0.8, arrive: 3, found: true },
      alarmRules: ['A101', 'A103', 'A104', 'A106'],
      steps: [
        '先只派侦察机：进红圈即「失控」',
        '8 秒后留残骸 —— 别单独进去',
        '推 1 台中继进圈，看虚线转发圆',
        '另一台在圈外接力，再比一次'
      ]
    },
    {
      id: 's04', name: '发现即摧毁', en: 'SEEK & DESTROY', difficulty: 2, minutes: 20, theme: 'day',
      spawn: '4 × R + 4 × A',
      targets: [{ kind: 'post', x: 190, z: -130 }, { kind: 'depot', x: 215, z: 95 }],
      defenses: [], waypoints: [[0, -135], [105, -100], [180, 0]],
      goalMode: 'strike', goalTitle: '搜索并摧毁',
      goalDetail: '两个目标全毁，损失 ≤ 5。',
      quality: { lossesMax: 5 }, alarmRules: ['A108'],
      steps: [
        '跑一遍，看搜索→打击的节奏',
        '攻击机是消耗品：起爆即计损失',
        '指挥所 HP2 要两架，油料库要一架',
        '改配弹数量，比较损失'
      ]
    },
    {
      id: 's05', name: '饱和攻击', en: 'SATURATION', difficulty: 4, minutes: 30, theme: 'night',
      spawn: '4 × R + 12 × A + 6 × D',
      targets: [{ kind: 'post', x: 235, z: 10 }],
      defenses: [{ kind: 'sam', x: 180, z: -30 }, { kind: 'jam', x: 100, z: 80 }],
      waypoints: [[0, -150], [105, -115]],
      goalMode: 'sat', goalTitle: '饱和突防',
      goalDetail: '摧毁指挥所，损失 ≤ 6。示例会失败。',
      quality: { lossesMax: 6 }, alarmRules: ['A101', 'A102', 'A108'],
      steps: [
        '先派 1 架侦察，看 SAM 雷达圈',
        '6 架诱饵直线冲，吃掉弹舱',
        '攻击机分两波，从两侧跟进',
        '装填 6 s 就是你的窗口'
      ]
    },
    {
      id: 's06', name: '蜂群对蜂群', en: 'SWARM vs SWARM', difficulty: 5, minutes: 30, theme: 'night',
      spawn: '6 × R + 8 × A',
      targets: [
        { kind: 'vehicle', x: 145, z: -150, path: [[145, -150], [245, -150], [245, 110], [145, 110]] },
        { kind: 'vehicle', x: 159, z: -150, path: [[159, -150], [259, -150], [259, 110], [159, 110]] },
        { kind: 'vehicle', x: 173, z: -150, path: [[173, -150], [273, -150], [273, 110], [173, 110]] },
        { kind: 'vehicle', x: 187, z: -150, path: [[187, -150], [287, -150], [287, 110], [187, 110]] }
      ],
      defenses: [{ kind: 'swarm', x: 90, z: 75, n: 8 }],
      waypoints: [[0, -120], [110, -95]],
      goalMode: 'dogfight', goalTitle: '对抗拦截',
      goalDetail: '击毁 2 辆巡逻车，存活 ≥ 6。',
      quality: { kills: 2, survivors: 6 }, alarmRules: ['A101', 'A102', 'A108', 'A109'],
      steps: [
        '侦察机摸清拦截巢位置',
        '用速度差引开：22 > 18 m/s',
        '攻击机从另一侧截击',
        '打完就散，保住 6 架'
      ]
    },
    {
      /* 课件侧新增关卡（实验室本体 app/data/world.js 里没有）。
       * 判据由 js/simapp.js 的 evalGoal() 的 'relay' 分支实现。
       * 位置在自由战场（s11）之前：先把「链路怎么被剪断、中继怎么接回来」讲透，
       * 再进沙盘自己摆 —— 顺序反了，学生在自由战场里根本不知道该摆什么。 */
      id: 's07', name: '信号中继', en: 'SIGNAL RELAY', difficulty: 4, minutes: 25, theme: 'dusk',
      spawn: '4 × R + 2 × L',
      targets: [{ kind: 'post', x: 245, z: 175 }],
      defenses: [{ kind: 'jam', x: 35, z: 15 }, { kind: 'jam', x: 175, z: -105 }],
      waypoints: [[-140, -170], [-25, -85], [95, 35], [200, 140]],
      goalMode: 'relay', goalTitle: '中继链',
      goalDetail: '最低链路 ≥ 80%，3 架抵达。中继免疫干扰。',
      quality: { linkPct: 0.8, arrive: 3 }, alarmRules: ['A101', 'A104', 'A106'],
      steps: [
        '先不用中继，看失控与战损',
        '把中继放到圈边，重跑',
        '让中继先进圈，其余贴着飞',
        '对比链路曲线与战损'
      ]
    },
    {
      /* 课件侧新增关卡之二（v1.1.0）。中继之后、沙盘之前的三关「带着题目回战场」：
       * 一关只讲诱饵怎么把损失从攻击机身上挪走，一关只讲先打谁，一关只讲打得远。
       * 判据由 js/simapp.js 的 evalGoal() 的 'bait' / 'sead' / 'standoff' 分支实现。 */
      id: 's08', name: '诱饵战术', en: 'BAIT & SWITCH', difficulty: 3, minutes: 25, theme: 'dusk',
      spawn: '6 × R + 6 × A + 6 × D',
      /* 拦截蜂群在 150,20 卡住北路，防空单元在 55,-55 守着油料库。
       * 诱饵特征 ×2：拦截机按「距离 ÷ 特征」选目标，D 机在同距离下会被优先扑上来 ——
       * 这就是本关唯一要学生看见的东西。 */
      targets: [{ kind: 'post', x: 215, z: 75 }, { kind: 'depot', x: 120, z: -140 }],
      defenses: [{ kind: 'swarm', x: 150, z: 20, n: 10 }, { kind: 'sam', x: 55, z: -55 }],
      waypoints: [[-120, -175], [-10, -70], [110, 10]],
      goalMode: 'bait', goalTitle: '诱饵换命',
      goalDetail: '两个目标全毁，总损失 ≤ 8，攻击机至少活下来 4 架。诱饵不是送死，是把拦截引开。',
      quality: { lossesMax: 8, liveA: 4 }, alarmRules: ['A101', 'A105', 'A107', 'A108'],
      steps: [
        '先按示例任务硬冲一次，记下损失',
        '让 6 架诱饵先起飞，压到拦截圈里',
        '蜂群扑向诱饵时，攻击机从另一侧绕',
        '对比两次的攻击机存活数'
      ]
    },
    {
      /* 第三个新增关（v1.1.0）：唯一用雷达站（TARGET_KINDS.radar）的关卡。
       * 机制：雷达站活着，场上每台 SAM 都有「雷达制导」—— 交战圈 ×1.3、命中 +0.12；
       * 雷达一炸立刻回落（见 simapp.js 的 samEngageR / samPk）。 */
      id: 's09', name: '先拔眼', en: 'BLIND THE EYE', difficulty: 4, minutes: 30, theme: 'night',
      spawn: '4 × R + 8 × A + 2 × D',
      targets: [{ kind: 'radar', x: 185, z: -55 }, { kind: 'post', x: 245, z: 85 }],
      defenses: [{ kind: 'sam', x: 115, z: -30 }, { kind: 'sam', x: 200, z: 100 }],
      waypoints: [[-145, -160], [-25, -85], [95, -45]],
      goalMode: 'sead', goalTitle: '压制防空',
      goalDetail: '雷达站在最里面，两座防空罩着它。先炸雷达，再打指挥所，损失 ≤ 5。',
      quality: { lossesMax: 5 }, alarmRules: ['A101', 'A105', 'A107', 'A109'],
      steps: [
        '先打指挥所，看防空有多准',
        '改计划：第一波只冲雷达站',
        '雷达灭后回看交战圈与命中',
        '趁防空变瞎，收掉指挥所'
      ]
    },
    {
      /* 第五个新增关（v1.2.0）：唯一一关「射的人不在现场」。
       * M 型在 200 m 外发弹，导弹靠 R 型贴到目标 85 m 内照射制导；
       * 照断了弹就变惯性弹，命中率 0.90 → 0.25。
       * 教学张力就在这句话里：侦察机必须贴脸，而贴脸就在 SAM 交战圈里 ——
       * 情报不是白给的，照射链是拿飞机换的。 */
      id: 's10', name: '超视距打击', en: 'STANDOFF STRIKE', difficulty: 4, minutes: 30, theme: 'day',
      spawn: '4 × R + 4 × M + 2 × D',
      targets: [{ kind: 'post', x: 235, z: -70 }, { kind: 'depot', x: 150, z: 130 }],
      defenses: [{ kind: 'sam', x: 150, z: 60 }, { kind: 'sam', x: 230, z: 20 }, { kind: 'jam', x: 250, z: 110 }],
      waypoints: [[-170, -150], [-60, -90], [60, -80], [160, -70]],
      goalMode: 'standoff', goalTitle: '超视距打击',
      goalDetail: '目标全毁，至少 3 发从 180 m 外打出，损失 ≤ 4。',
      quality: { lossesMax: 4, standoffShots: 3 },
      alarmRules: ['A101', 'A105', 'A106', 'A107'],
      steps: [
        '不派侦察机照射，直接让导弹机发射',
        '看它待机：没照射，一发都不发',
        '派侦察机贴到目标 85 m 内',
        '保持照射，把两发打进指挥所'
      ]
    },
    {
      id: 's11', name: '自由战场', en: 'FREE PLAY', difficulty: 3, minutes: 30, theme: 'day',
      spawn: '4 × R + 6 × A + 4 × D',
      targets: [{ kind: 'post', x: 215, z: -90 }, { kind: 'depot', x: 235, z: 85 }],
      defenses: [{ kind: 'sam', x: 170, z: 10 }],
      waypoints: [],
      goalMode: 'design', goalTitle: '设计 · 指挥 · 对抗',
      goalDetail: '布局 0 错误（进攻 ' + ATK_BUDGET + ' 点 / 防守 ' + DEF_BUDGET + ' 点，不能互借），跑通一次攻击。',
      quality: {}, alarmRules: [], editable: true,
      /* 对抗计分：只有 s11 有 duel —— 其它关卡是单边教学任务，
       * 多一个「对手」只会分散注意力。分值写在这里而不是写死在 simapp 里，
       * 是为了让左栏的规则说明、右栏的比分板、计分函数共用同一份数字：
       * 改分值时只改这一处，说明不会和实现漂移。 */
      duel: {
        duration: 180,
        /* 两个独立的点数池：一边买无人机、一边买阵地。改这里就是改两边的『兵力上限』 */
        atkBudget: ATK_BUDGET,
        defBudget: DEF_BUDGET,
        intro: '你摆的阵地算防守方，你飞的编队算进攻方：两边各记一本分，最后按目标与比分判胜负。兵力也是两本账 —— 进攻 ' + ATK_BUDGET + ' 点买无人机，防守 ' + DEF_BUDGET + ' 点买阵地，不能互借。',
        atkName: '进攻 · 无人机',
        defName: '防守 · 阵地',
        /* 攻方：打掉什么值多少分；先看见 +10（信息也是战果） */
        atk: { found: 10, post: 100, depot: 90, radar: 60, vehicle: 40 },
        /* 守方：击落按机型给分（越贵越多），干扰致死再加 jam；
         * 还活着的目标每 holdEvery 秒送 hold 分 —— 时间站在守方一边，攻方必须快。 */
        def: { R: 15, A: 25, D: 10, L: 20, jam: 10, hold: 2, holdEvery: 5 }
      },
      steps: [
        '摆放阵地：守住两条进场路',
        '按 E 试玩，侦察找到目标再指派',
        '盯右栏比分：摧毁 / 击落 / 存活',
        '回编辑换摆法，再比一次'
      ]
    },
  ];

  /* ------------------------------------------------------------- 报警码表 */
  /* app/js/metrics.js:21-49 —— 逐字条件。HOLD = 0.5 s 持续门槛。 */
  var ALARMS = [
    { code: 'A101', level: 'warn', name: '链路降级', cond: '存活 ≥ 4 且 连通率 < 60%', msg: '连通率 N%' },
    { code: 'A102', level: 'warn', name: '队形松散', cond: '平均队形误差 > 25 m', msg: '平均误差 N m' },
    { code: 'A103', level: 'fault', name: '电量告急', cond: '最低电量 < 20%', msg: '电量 N%' },
    { code: 'A104', level: 'fault', name: '无人机失联', cond: '失联机数 > 0', msg: '失联 N 架' },
    { code: 'A105', level: 'fault', name: '出现战损', cond: '累计损失 > 0', msg: '损失 N 架' },
    { code: 'A106', level: 'warn', name: '遭遇干扰', cond: '被干扰机数 > 0', msg: '干扰 N 架' },
    { code: 'A107', level: 'fault', name: '防空开火', cond: '在飞导弹数 > 0', msg: '在飞 N 发' },
    { code: 'A108', level: 'fault', name: '拦截蜂群来袭', cond: '拦截机数 > 0', msg: '拦截 N 架' },
    { code: 'A109', level: 'warn', name: '任务无进展', cond: '停滞时间 > 30 s', msg: '停滞 N s' }
  ];

  /* ------------------------------------------------------------- 故障注入 */
  /* app/js/faults.js:18-43 —— code 字段是「该故障最可能触发的报警码」。 */
  var FAULTS = [
    { id: 'gpsLoss', tag: 'GPS', code: 'A106', level: 'warn', name: 'GPS 欺骗',
      desc: '全群定位漂移 σ12 m，遥测乱走', hint: '看点位读数与画布实位的偏差' },
    { id: 'linkJam', tag: 'LINK', code: 'A101', level: 'warn', name: '链路缩圈',
      desc: '通信半径 80 → 40 m，极易失联', hint: '拉开距离看失联与自动返航' },
    { id: 'motorDeg', tag: 'MOTOR', code: 'A102', level: 'warn', name: '电机降额',
      desc: '全群速度上限 ×0.6', hint: '同指令下机动变慢、队形拖长' },
    { id: 'sensorDrift', tag: 'SENSOR', code: 'A102', level: 'warn', name: '侦察扇偏移',
      desc: 'R 机视轴偏 30°，正前方反而看不见', hint: '让 R 机对准目标再对比发现距离' },
    { id: 'batteryFade', tag: 'BAT', code: 'A103', level: 'fault', name: '电量加速衰减',
      desc: '耗电 ×2.5，续航骤减', hint: '看遥测电量下降斜率' },
    { id: 'leaderLoss', tag: 'LEAD', code: 'A104', level: 'fault', name: '领队阵亡（一次性）',
      desc: '击落当前领队，观察重选与队形恢复', hint: '注入后看领队环转移' },
    { id: 'windShear', tag: 'WIND', code: 'A102', level: 'warn', name: '阵风',
      desc: '5 m/s 阵风每 1.5 s 换向，队形晃动', hint: '看队形误差曲线抖升' },
    { id: 'defenseBoost', tag: 'SAM', code: 'A107', level: 'fault', name: '防空增强',
      desc: '命中率 0.9 · 装填 3 s · 交战圈 120 m', hint: '饱和攻击关损失会明显上升' }
  ];

  /* ------------------------------------------------------------- 任务块表 */
  /* app/js/mission.js:18-77 —— 9 种块，逐字参数。 */
  var BLOCKS = [
    { id: 'form', name: '编队', en: 'FORM', group: 'move', params: '队形 / 间距', def: 'wedge / 12 m',
      note: '切换全群队形与间距，停泊机原地变换' },
    { id: 'goto', name: '机动', en: 'GOTO', group: 'move', params: '航点 / 超时', def: '#W1 / 120 s',
      note: '锚点进入航点 15 m 内即推进' },
    { id: 'search', name: '搜索', en: 'SRCH', group: 'move', params: '围绕 / 超时', def: '#W1 / 60 s',
      note: '飞到附近转圈，R 机发现目标即停' },
    { id: 'attack', name: '打击', en: 'ATK', group: 'strike', params: '目标 / 超时', def: 'auto / 90 s',
      note: '按 HP 自动配弹：hp + 1 架（+1 防哑弹）' },
    { id: 'hold', name: '悬停', en: 'HOLD', group: 'move', params: '时长', def: '5000 ms',
      note: '原地悬停等待，队形保持' },
    { id: 'wait', name: '等待', en: 'WAIT', group: 'flow', params: '时长', def: '3000 ms',
      note: '任务停摆（不动机），用于给窗口留时间' },
    { id: 'rtb', name: '返航', en: 'RTB', group: 'move', params: '超时', def: '120 s',
      note: '全队返回 HOME' },
    { id: 'log', name: '记录', en: 'LOG', group: 'flow', params: '内容', def: '阶段完成',
      note: '往日志里写一行，便于复盘' },
    { id: 'stop', name: '结束', en: 'STOP', group: 'flow', params: '无', def: '—',
      note: '任务完成，结算判据' }
  ];

  /* ------------------------------------------------------- 示例任务（逐字） */
  var DEMO = {
    s02: ['form:line:12', 'goto:#W1', 'goto:#W2', 'goto:#W3', 'goto:#W4', 'stop'],
    s03: ['form:wedge:12', 'goto:#W1', 'goto:#W2', 'goto:#W3', 'stop'],
    s04: ['form:line:12', 'goto:#W1', 'search:#W2:60', 'attack:auto', 'search:#W3:40', 'attack:auto', 'stop'],
    s05: ['form:wedge:12', 'goto:#W1', 'goto:#W2', 'attack:auto', 'stop'],
    s06: ['form:wedge:12', 'goto:#W1', 'search:#W2:45', 'attack:auto', 'attack:auto', 'stop']
  };

  /* 课件侧新增关卡的示例任务（实验室 mission.js 里没有，所以单独放一张表，
   * check.cjs 只拿 DEMO 去比对源码，不会误报）。 */
  var DEMO_EXTRA = {
    s07: ['form:wedge:12', 'goto:#W1', 'goto:#W2', 'goto:#W3', 'goto:#W4', 'stop'],
    s08: ['form:wedge:14', 'goto:#W1', 'goto:#W2', 'goto:#W3', 'attack:auto', 'stop'],
    s09: ['form:line:16', 'goto:#W1', 'goto:#W2', 'search:#W3:45', 'attack:auto', 'attack:auto', 'stop'],
    /* s10：侦察机一路推到 #W4（目标西边 75 m，正好在照射圈里、又在 SAM 交战圈外），
       导弹机留在 200 m 线上发弹。先把 #W1–#W2 走完，是给「照射链要跟上」留时间。 */
    s10: ['form:line:14', 'goto:#W1', 'goto:#W2', 'goto:#W3', 'goto:#W4', 'attack:auto', 'stop']
  };

  /* --------------------------------------------------- 布局校验码（自由战场） */
  var VALIDATE = [
    { code: 'E101', level: 'error', text: '蜂群超过 48 架' },
    { code: 'E102', level: 'error', text: '蜂群少于 1 架' },
    { code: 'E103', level: 'error', text: '目标越界（容差 8 m）' },
    { code: 'E104', level: 'error', text: '目标重叠' },
    { code: 'E105', level: 'error', text: '防御越界' },
    { code: 'E106', level: 'error', text: '航点越界' },
    { code: 'W101', level: 'warn', text: '防御间距 < 10 m，靠太近' },
    { code: 'W102', level: 'warn', text: '打击类场景没有目标' },
    /* 下面一条是课件侧新增的：实验室本体的布局校验里没有点数概念，
     * 互动版的自由战场用它来约束「多加一架攻击机就少放一台 SAM」。 */
    { code: 'E107', level: 'error', text: '超出进攻点数（无人机）' },
    { code: 'E108', level: 'error', text: '超出防守点数（阵地）' }
  ];

  /* ------------------------------------------------------- 任务 VM 错误码 */
  var ERRORS = [
    { code: 'E201', text: '没有可用的打击兵力（攻击机或导弹机）' },
    { code: 'E202', text: '没有可打击的目标（先侦察）' },
    { code: 'E203', text: '航点 X 不存在' },
    { code: 'E204', text: '任务程序为空' }
  ];

  /* --------------------------------------------------------- 五维评估量规 */
  var RUBRIC = [
    { dim: '概念', one: '能复述 boids 三力', three: '能解释权重与队形误差的关系', five: '能预测参数改动效果并验证' },
    { dim: '单变量实验', one: '会跑基准', three: '每次只改一个量', five: '用趋势曲线对比给结论' },
    { dim: '任务编排', one: '能跑示例', three: '能改参数达标', five: '从零拼出达标任务' },
    { dim: '诊断', one: '会看报警列表', three: '能从报警定位故障类型', five: '能区分「慢」与「跟不上」' },
    { dim: '设计', one: '能摆合法布局', three: '布局有战术意图', five: '互评中攻防双方都有明确推理' }
  ];

  /* ------------------------------------------------------------- 拓展任务 */
  var EXTENSIONS = [
    { no: '01', name: '极简编成', text: 's05 用最少的 A / D 达标，记录你砍掉了什么、为什么还能成' },
    { no: '02', name: '无诱饵饱和', text: '只用攻击机，靠几何与窗口达标，不许放诱饵' },
    { no: '03', name: '无中继穿越', text: 's03 一架中继都不放，硬穿干扰圈：记录最低链路点与开始减员的时刻，再和放中继的一次对比' },
    { no: '04', name: '故障组合拳', text: '同时注入 2 种故障保持完成，指出哪些可补偿、哪些致命' },
    { no: '05', name: '全班锦标赛', text: 's11 互评布局攻防，积分制，A 布防 B 攻破后交换角色' },
    /* v1.1.0 两条：都要求学生做「单变量对比」，不做对比就没有结论 */
    { no: '06', name: '诱饵最少用量', text: 's08 只用 2 架诱饵达标：记录攻击机存活数与总损失，说明为什么再少就不行' },
    { no: '07', name: '不许拔眼', text: 's09 绕开雷达站直接打指挥所，跑 3 次记损失，再和先拔雷达的一次对比命中率' },
    /* v1.2.0：照射链是唯一一条「射的人在别处」的杀伤链，值得单开一条对比作业 */
    { no: '08', name: '断照实验', text: 's10 发射后立刻把侦察机撤回，记几次脱靶；再全程保持照射跑一次，对比命中数与损失' }
  ];

  /* ==========================================================================
   * 教学脚本 —— 复刻 robot-lab-2d 教师手册 §6 的五段模板：
   *   教学目标 / 关键数字 / 流程 / 提问脚本 / 踩点提醒
   * ======================================================================== */
  var LESSONS = [
    {
      no: 1, id: 'L1', title: '群体从哪来', en: 'EMERGENCE',
      scenarios: ['s01', 's02'], minutes: 45,
      goal: '看见「单机规则 → 群体行为」这条因果链：没有一架飞机知道队形，队形是四股力互相拉扯出来的结果。',
      keyNumbers: [
        { k: '邻居半径', v: '30 m', note: 'boids 只在 30 m 内互相看' },
        { k: '分离半径', v: '8 m', note: '比这更近就互相推开' },
        { k: '四力权重', v: '1.6 / 0.9 / 0.5 / 1.4', note: '分离 / 对齐 / 聚合 / 队形' },
        { k: '默认间距', v: '12 m', note: '可调 6–30 m' },
        { k: '判据', v: '误差 < 15 m · 碰撞 0', note: 's02 的过关线' }
      ],
      flow: [
        { t: '5′', what: '导入：蒙眼走直线', detail: '一个人蒙眼从教室后走到讲台，只给一句「朝前走」。问：他为什么走不直？' },
        { t: '8′', what: '演示 s01', detail: '全选 → 点地图右上角 → 整群飞过去。再把分离权重拉到 0，重飞一次。' },
        { t: '18′', what: '学生上手', detail: 's01 玩 5′（改四个权重各一次）→ s02 跑示例 6′ → 改间距 12→25 再跑 7′' },
        { t: '10′', what: '对比记录', detail: '定死「只改一个量」，每人攒 4–6 行：权重 / 间距 / 队形误差 / 碰撞' },
        { t: '4′', what: '收束', detail: '三个收尾问题 + 写「今天最大的发现」一句话' }
      ],
      questions: [
        '你把分离权重拉到 0 之后，它们为什么叠在一起？谁该负责推开它们？',
        '对齐权重调大，队形误差先降后升——升的那一段发生了什么？',
        '间距从 12 拉到 25，误差是变大了还是变小了？为什么不是线性的？',
        '没有一架飞机知道「楔形」长什么样，那楔形是从哪来的？',
        '转弯的时候误差为什么变大，直线段为什么又收敛回去？'
      ],
      pitfalls: [
        '演示 8 分钟一分钟别省——学生没看见「整群飞过去」这个画面，后面全是抽象词。',
        '上手 18 分钟要掐表，宣布「s01 五分钟、s02 六分钟、改间距七分钟」。',
        '别急着讲公式。先让他们看见碰撞，再回头解释分离力。',
        '有学生把四个权重全拉到最大——会抖成一团，这正好是「过冲」的现场。'
      ]
    },
    {
      no: 2, id: 'L2', title: '连通性是生命线', en: 'CONNECTIVITY',
      scenarios: ['s03', 's07'], minutes: 45,
      goal: '理解「失联」不是「坠毁」：它是链路层的现象，而蜂群靠连通分量定义自己是谁。',
      keyNumbers: [
        { k: '链路半径', v: '80 m', note: '两机距离 ≤ 80 m 才算一条边' },
        { k: '失联判定', v: '最大连通分量', note: '不在最大分量里的机 = 失联' },
        { k: '自动返航', v: '10 s', note: '连续失联 10 s 触发返航' },
        { k: '干扰圈', v: '60 m', note: '进圈当场失控（不听指令），GPS σ → 8 m' },
        { k: '失控判死', v: '8 s', note: '连续失控 8 s 记战损，画面上留一个残骸标记' },
        { k: '中继机', v: '170 m · 免疫', note: 'L 型不进干扰；圈里有一台撑着，圈内其它机就不失控' },
        { k: '判据', v: '链路 ≥ 80% + 发现 + 3 架抵达', note: 's03 的过关线' }
      ],
      flow: [
        { t: '5′', what: '导入：失联算不算损失', detail: '问：一架飞机联系不上，它算损失了吗？先投票，再跑 s03。' },
        { t: '8′', what: '演示 s03（不放中继）', detail: '先只飞侦察机 → 进红圈立刻红叉「失控」→ 8 秒后原地留一个残骸 ×。' },
        { t: '18′', what: '学生上手', detail: 's03 先不放中继跑 8′（记战损）→ 把 2 台中继推进圈 10′：看「受扰」与「失控」两种标注' },
        { t: '10′', what: '对比记录', detail: '记录两次的：最低链路完整率 / 战损数 / 抵达机数 —— 只许改「中继放哪儿」这一个量' },
        { t: '4′', what: '收束', detail: '追问「中继自己也被干扰吗？为什么它能进圈」' }
      ],
      questions: [
        '链路完整率掉到 40% 的时候，是哪些飞机掉队了？它们坏了吗？',
        '屏幕上那个红叉、那个 ×，分别是什么意思？消失的飞机去哪了？',
        '中继机为什么不失控？它自己也在圈里，凭什么还能传话？',
        '把中继放圈外和放圈里，链路完整率差多少？为什么差这么多？',
        '圈里有一台中继撑着，其它机就只是「受扰」——受扰和失控差在哪一步？'
      ],
      pitfalls: [
        '学生第一反应是「失联 = 被打掉了」，要反复纠正：右栏「损失」和「失联」是两个数。',
        '「刚进圈飞机就没了」是错觉：先红叉「失控」，撑满 8 秒才留残骸；把时间轴指给他们看。',
        '干扰圈里点位会乱走（GPS σ 8 m），别让学生以为是程序坏了。',
        '中继机免疫干扰不等于无敌：它照样会被 SAM 打、照样耗电，别把它当盾牌用。'
      ]
    },
    {
      no: 3, id: 'L3', title: '消耗品经济学', en: 'EXPENDITURE',
      scenarios: ['s04'], minutes: 45,
      goal: '把「攻击机是消耗品」这件事算清楚：派几架不是勇气问题，是概率与预算问题。',
      keyNumbers: [
        { k: '指挥所 HP', v: '2', note: '需要 2 架命中' },
        { k: '油料库 HP', v: '1', note: '需要 1 架命中' },
        { k: '哑弹率', v: '8%', note: '起爆了但目标没掉血' },
        { k: '自动配弹', v: 'hp + 1 架', note: '多派一架对冲哑弹' },
        { k: '判据', v: '全摧毁 + 损失 ≤ 5', note: 's04 的过关线' }
      ],
      flow: [
        { t: '5′', what: '导入：HP2 有 4 架派几架', detail: '先让全班举手投票：2 架 / 3 架 / 4 架全上。记下票数。' },
        { t: '8′', what: '演示 s04', detail: '跑示例任务，看 search → attack → search → attack 的节奏。' },
        { t: '18′', what: '学生上手', detail: 's04 跑示例 6′ → 改配弹数量 6′ → 换目标顺序 6′' },
        { t: '10′', what: '对比记录', detail: '记录：派几架 / 命中几架 / 损失几架 / 是否达标' },
        { t: '4′', what: '收束', detail: '回到投票：现在你会派几架？为什么和刚才不一样？' }
      ],
      questions: [
        '指挥所 HP2，你派 2 架够吗？8% 哑弹率意味着什么？',
        '为什么自动配弹是 hp + 1，而不是全队压上？',
        '两个目标，先打哪个？顺序会影响损失吗？',
        '损失 ≤ 5 这个判据，是在限制你的什么？',
        '如果攻击机全派出去，剩下的侦察机还能干什么？'
      ],
      pitfalls: [
        '学生常把「起爆」当成「命中」——起爆了也可能哑弹，要分清。',
        '有人为了达标把攻击机全派上，结果第二个目标没弹了。',
        '示例任务里 search 的超时是 60 s / 40 s，别让学生以为是卡住了。',
        '损失计数包含哑弹的飞机——它也是消耗品。'
      ]
    },
    {
      no: 4, id: 'L4', title: '战术几何与对抗', en: 'GEOMETRY',
      scenarios: ['s05', 's06'], minutes: 45,
      goal: '从「能不能打」升级到「怎么打得起」：诱饵、绕行、几何窗口，都是把损失从 10+ 压到 6 以内的手段。',
      keyNumbers: [
        { k: 'SAM 雷达圈', v: '135 m', note: '进圈就被跟踪' },
        { k: 'SAM 交战圈', v: '110 m', note: '进圈才开火' },
        { k: '装填', v: '5 s', note: '两波之间的窗口' },
        { k: '命中率 / 弹舱', v: '0.8 / 14 发', note: '同时跟踪 2 个目标' },
        { k: '诱饵截面', v: '×2', note: '同距离有效距离减半，SAM 与拦截蜂群都优先锁它' },
        { k: '判据', v: '摧毁 + 损失 ≤ 6', note: 's05 的过关线（s08 换了一条，在 L6）' }
      ],
      flow: [
        { t: '5′', what: '导入：12 架硬冲为什么损失 10+', detail: '先跑一遍示例，让学生看着损失数字往上跳。' },
        { t: '8′', what: '演示三条战术', detail: '诱饵先行吸弹舱 → 绕行干扰圈 → 从背向 SAM 方向进入。' },
        { t: '18′', what: '学生上手', detail: 's05 试一种战术 9′ → 记录损失 → 再换一种 5′ → s06 对抗拦截 4′' },
        { t: '10′', what: '对比记录', detail: '记录：战术 / 损失 / 是否达标；同一战术跑 3 遍看波动' },
        { t: '4′', what: '收束', detail: '回放对比朴素 vs 战术的损失曲线' }
      ],
      questions: [
        '示例任务损失 10+，是程序坏了吗？先读任务卡上的判据。',
        '诱饵先行能吃掉几发弹舱？先算，再去 s08 数一遍。',
        '装填 6 s，你的第二波该在第几秒进圈？',
        '为什么从背向 SAM 的方向进入，暴露窗口能压到 3 s 以内？',
        's06 里侦察机 22 m/s、拦截机 18 m/s——这个速度差能干什么？'
      ],
      pitfalls: [
        's05 示例失败是教学点，不是 bug——先让学生自己发现，别提前说破。',
        '学生容易只跑一遍就下结论，要逼他们同一战术跑 3 遍看波动。',
        '诱饵不是「送死」，是「买时间」——这个措辞要讲清楚。',
        's06 拦截机是接触即同归于尽，不是被打掉。'
      ]
    },
    {
      no: 5, id: 'L5', title: '诊断与设计', en: 'DIAGNOSIS & DESIGN',
      scenarios: ['s06', 's11'], minutes: 45, optional: true,
      goal: '把「出问题了」拆成「哪一层出问题了」：8 种故障对 9 个报警码，以及从零设计一个战场。',
      keyNumbers: [
        { k: '故障种类', v: '8 种', note: 'GPS / 链路 / 电机 / 传感器 / 电量 / 领队 / 阵风 / 防空' },
        { k: '报警码', v: '9 个', note: 'A101–A109，warn 与 fault 两级' },
        { k: '持续门槛', v: '0.5 s', note: '报警要持续 0.5 s 才亮' },
        { k: '布局校验', v: 'E101–E108 / W101–W102', note: '8 个错误 + 2 个警告（E107/E108 是点数超支）' },
        { k: '蜂群上限', v: '48 架', note: '超过即 E101' }
      ],
      flow: [
        { t: '5′', what: '导入：慢还是跟不上', detail: '两架飞机都「没到」，一个是电机降额（慢），一个是链路缩圈（跟不上）。' },
        { t: '8′', what: '演示故障注入', detail: '注入电机降额 → 看队形拖长；注入链路缩圈 → 看大面积失联。' },
        { t: '18′', what: '学生上手', detail: 's06 注入 1 个故障 8′ → s11 自建战场 10′' },
        { t: '10′', what: '互评', detail: 'A 布防 B 攻破，交换角色，各写一条「我为什么这么摆」' },
        { t: '4′', what: '收束', detail: '五维量规自评 + 指出哪些故障可补偿、哪些致命' }
      ],
      questions: [
        '电机降额和链路缩圈，画面上都是「没到」，你怎么区分？',
        'GPS 欺骗会让点位乱走，但飞机其实没坏——你怎么证明？',
        '领队阵亡之后，谁接任？依据是什么？',
        '你的布局里 SAM 为什么摆在那？说一句战术理由。',
        '如果只能注入一个故障，你选哪个来考验对手？'
      ],
      pitfalls: [
        '学生常把「报警」当成「故障」——A101 是警告，A103 才是故障级。',
        '布局校验的 W101（防御间距 < 10 m）是警告不是错误，仍可运行。',
        's11 判据要求「跑通一次攻击」，光摆布局不算完成。',
        '互评时容易变成互相挑刺，要求每人必须说一条对方布局的优点。'
      ]
    },
    {
      /* v1.1.0 新增：两关都是「先去掉对方的能力，再打它的身体」。
       * L6 排在 L5（optional 诊断与设计）之后，作为进阶课时。 */
      no: 6, id: 'L6', title: '反制与压制', en: 'COUNTERMEASURE',
      scenarios: ['s08', 's09'], minutes: 45,
      goal: '把「打不着 / 一直被打」翻译成两个可操作的动词：把威胁引开（诱饵），把威胁的能力拆掉（反辐射/先拔眼）。',
      keyNumbers: [
        { k: '诱饵特征', v: '×2', note: 'SAM 与拦截蜂群都按「距离 ÷ 特征」选目标 —— 同距离先扑诱饵' },
        { k: '拦截蜂群', v: '10 架 · 追击 100 m', note: '接触 2.5 m 即同归于尽，不吃弹舱' },
        { k: '雷达站', v: 'HP 1 · 8×8 m', note: 's09 里它罩着两座防空' },
        { k: '雷达制导', v: '交战圈 ×1.3 · 命中 +0.12', note: '雷达活着 110 → 143 m、0.8 → 0.92；雷达一灭立刻回落' },
        { k: 's08 判据', v: '目标全毁 + 损失 ≤ 8 + 攻击机 ≥ 4', note: '没有「诱饵必须损失」这条' },
        { k: 's09 判据', v: '先拔雷达 + 摧毁指挥所 + 损失 ≤ 5', note: '顺序是硬判据' }
      ],
      flow: [
        { t: '5′', what: '导入：打不着，还是被打', detail: '先问：同一套队形，为什么 s08 是「够不着目标」，s09 是「一进去就被打下来」。' },
        { t: '8′', what: '演示 s08', detail: '硬冲一次记损失 → 让 6 架诱饵先压进拦截圈，看拦截机掉头扑诱饵、攻击机从另一侧过去。' },
        { t: '18′', what: '学生上手', detail: 's08 诱饵换命 10′ → s09 先拔眼 8′（先让他们不拔雷达打一次，记损失）' },
        { t: '10′', what: '对比记录', detail: 's08：攻击机存活 / 总损失；s09：雷达在 vs 雷达灭两种情况的被锁次数与命中' },
        { t: '4′', what: '收束', detail: '把两关合成一句话：先去掉对方的「眼睛」和「诱饵判定」，再打它的身体。' }
      ],
      questions: [
        '诱饵什么也没炸，为什么它算战果？它在替你买什么？',
        '拦截机为什么不理攻击机，先扑诱饵？读一下「距离 ÷ 特征」这句话。',
        's09 里雷达站自己不会开火，为什么必须先炸它？',
        '雷达炸掉之后，画面上哪两个圈变小了？变小多少？',
        '如果只能带 2 架诱饵进 s08，你会把它们派到哪个方向？'
      ],
      pitfalls: [
        's09 的雷达站在防空圈里面，学生第一反应是「飞不进去」——先讲清楚：圈是暴露窗口，不是禁飞区，损失 ≤ 5 说明有缝。',
        '「先拔雷达」是硬判据：后打雷达即使损失达标也不算过，允许他们先失败一次再讲。',
        '诱饵不是无敌：特征 ×2 只保证「优先被锁」，不保证「不被击落」。',
        's08 的判据里没有「诱饵必须损失」这一条，不许为了达标故意把诱饵往拦截圈里送，否则教出来的是「为达标先送飞机」。',
        '损失统计里包含诱饵；诱饵死光之后，拦截与防空就会回过头来锁攻击机。'
      ]
    },
    {
      /* v1.2.0 新增：唯一一关「射的人和看的人不在同一架飞机上」。
       * 讲清楚一条链：侦察机看得见 → 才有目标可打；侦察机照得上 → 导弹才打得中。 */
      no: 7, id: 'L7', title: '超视距与照射链', en: 'STANDOFF',
      scenarios: ['s10'], minutes: 45,
      goal: '把「制导」拆成三件事：谁看（侦察机）、谁射（导弹型）、谁把这两件事连起来（照射链）。断开任意一环，弹就白打。',
      keyNumbers: [
        { k: '发射距离', v: '≤ 320 m', note: 'CONFIG.missile.range；站位 200 m（standoff）' },
        { k: '照射半径', v: '85 m', note: '侦察机必须进到目标 85 m 内才算「照上」' },
        { k: '有照射命中', v: '0.90', note: '导弹一路跟着目标拐' },
        { k: '断照命中', v: '0.25', note: '惯性弹：按最后航向直飞，目标一走就打空' },
        { k: '发射架', v: '3 发 · 6 s 装填', note: '打光了就得回站，不会自己补弹' },
        { k: 's10 判据', v: '目标全毁 + 远距发射 ≥ 3 + 损失 ≤ 4', note: '「远距」= 180 m 外发射' }
      ],
      flow: [
        { t: '5′', what: '导入：谁在看', detail: '问：导弹自己不知道目标在哪，它凭什么打得中？把「制导」两个字写在黑板上，先不给答案。' },
        { t: '8′', what: '演示 s10（不照射）', detail: '直接让 M 型攻击：日志只有「M 型待机 · 等不到照射」，一发都不发。这一步不能省。' },
        { t: '18′', what: '学生上手', detail: '先派 1 架侦察机贴到目标 85 m 内 → 看画面上出现照射虚线 → 导弹开始发射 → 中途把侦察机撤走，看后面的弹脱靶。' },
        { t: '10′', what: '对比记录', detail: '记录两组数：全程照射的命中数 / 中途断照的命中数，以及为维持照射损失了几架侦察机。' },
        { t: '4′', what: '收束', detail: '回到「杀伤链」：发现 → 定位 → 制导 → 命中。任何一环断掉，前面花掉的都白花。' }
      ],
      questions: [
        '为什么导弹型不能自己冲上去？它在 200 m 外多待的那些秒换来了什么？',
        '照射与发射是同一架飞机做的吗？不是的话，两边各自怕什么？',
        '侦察机必须进到 85 m，这个距离和 SAM 的交战圈（110 m）差多少？差出来的那 25 m 值多少钱？',
        '照射断了以后命中率从 0.90 掉到 0.25，这个落差是谁造成的？',
        '如果只能带 1 架侦察机，你会让它先照哪个目标？为什么？'
      ],
      pitfalls: [
        '学生第一反应是「导弹为什么不打」——先让他们读那条待机日志，再解释照射链，不要直接给答案。',
        '远距发射是硬判据：贴着目标发射也能全毁目标，但「远距发射」那一栏不会涨，允许他们失败一次再讲。',
        '照射是持续行为：侦察机被击落或失控，正在飞的弹会立刻变惯性弹，这一点必须现场演一次。',
        '导弹机打光 3 发后就不打了（不会自己补弹），别以为程序卡了。'
      ]
    }
  ];

  /* --------------------------------------------------------------- 导出 */

  /* --------------------------------------------------------------- 导出 */
  root.SWD = {
    META: META,
    CONFIG: CONFIG,
    FIELD: FIELD,
    TARGET_KINDS: TARGET_KINDS,
    DEF_KINDS: DEF_KINDS,
    COST: COST,
    BUDGET: BUDGET,
    ATK_BUDGET: ATK_BUDGET,
    DEF_BUDGET: DEF_BUDGET,
    DRONE_KINDS: DRONE_KINDS,
    FORMS: FORMS,
    SCENARIOS: SCENARIOS,
    ALARMS: ALARMS,
    FAULTS: FAULTS,
    BLOCKS: BLOCKS,
    DEMO: DEMO,
    DEMO_EXTRA: DEMO_EXTRA,
    VALIDATE: VALIDATE,
    ERRORS: ERRORS,
    RUBRIC: RUBRIC,
    EXTENSIONS: EXTENSIONS,
    LESSONS: LESSONS
  };
})(typeof window !== 'undefined' ? window : globalThis);
