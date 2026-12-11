/* CV-08 飞行甲板 · 第三关「交替甲板」
 * 世界坐标：x 从舰尾 0 到舰艏 300 m，z 从右舷 0 到左舷 90 m。
 *
 * 本关的题眼是几何：3 号弹射位 (160,76) 就压在斜角着舰带的中心线上，
 * 而 1、2 号弹射器这一局在检修——能用的弹射器只有这一台。
 * 于是「放飞」和「回收」不再能各打各的：想放，就得占住着舰带；
 * 想收，就得把它清空。甲板只有一块，两种作业只能轮着来。
 */
window.LEVEL3 = {
  id: 'c03',
  no: 'C03',
  name: '交替甲板',
  subtitle: '一边放飞、一边回收，抢同一块甲板',
  diff: '挑战',
  minutes: 3,
  timeLimit: 165,
  mode: 'mixed',
  launchGoal: 3,
  recoverGoal: 3,

  /* 1、2 号弹射器本关停用：把冲突逼到无法回避 */
  offline: ['C1', 'C2'],
  field: { minX: -40, maxX: 340, minZ: -16, maxZ: 126 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    theme: 'CV-08 · 第 3 飞行甲板',
    desc: '1、2 号弹射器检修，只剩架在着舰带上的 3 号。三架在空中等收，甲板还有三架要放。',
    goal: '在 2 分 45 秒内放飞 3 架、回收 3 架。',
    teach: '交替不是礼仪，是省时间：一架在进近，其余飞机同时加油、挂弹、滑行。'
  },

  quiz: {
    q: '为什么这一关不能先把甲板上的三架全放完，再慢慢回收？',
    a: '甲板只有一条着舰带，而唯一的弹射位就架在上面——这是一台只能串行使用的「机器」。串行时甲板大半时间在等，2 分 45 秒也不够用。让加油、挂弹、滑行这些不占甲板的工作与进近、拦阻重叠起来，甲板才不空转。'
  },

  drama: [
    { t: 0, who: '甲板值更', text: '放和收挤在同一条道上。' },
    { t: 22, who: '塔台', text: '三号位先别动，等它落稳。' },
    { t: 70, who: '舰桥', text: '别让收的堵住放的，轮着来。', pop: true },
    { t: 118, who: '塔台', text: '谁先谁后，你排，别慌。' }
  ],

  rules: {
    fuelTime: 8,
    armTime: 6,
    elevatorTime: 14,
    launchTime: 4,
    taxiSpeed: 7,
    approachTime: 14,
    rolloutTime: 6,
    wireResetTime: 8,
    waveOffTime: 18,
    fuelBurn: 0.22,

    /* 本关新增：一次只能弹一架（蒸汽弹射器要蓄压） */
    singleLaunch: true,
    /* 这台弹射器架在着舰带上——它在用时，着舰带就不能接机 */
    landingCat: 'C3'
  },

  /* 斜角甲板着舰区：中心线 + 半宽（米） */
  landing: {
    ax: 48, az: 85,
    bx: 200, bz: 73,
    halfWidth: 6.5
  },

  /* 进场几何：从舰尾后方沿斜角甲板向舰艏方向接地，拦阻后停在 LZ */
  pattern: {
    entry: { x: -26, z: 92 },
    touchdown: { x: 70, z: 83 },
    rolloutEnd: { x: 170, z: 75 },
    holdX0: 20,
    holdStep: 42,
    holdZ: 104
  },

  blast: {
    C1: { x0: 168, x1: 244, z0: 30, z1: 44 },
    C2: { x0: 168, x1: 244, z0: 50, z1: 66 },
    C3: { x0: 92, x1: 164, z0: 70, z1: 84 }
  },

  nodes: [
    { id: 'P1', x: 70, z: 52, kind: 'spot', label: 'P1' },
    { id: 'P2', x: 100, z: 52, kind: 'spot', label: 'P2' },
    { id: 'P3', x: 130, z: 52, kind: 'spot', label: 'P3' },
    { id: 'P4', x: 180, z: 50, kind: 'spot', label: 'P4' },
    { id: 'P5', x: 210, z: 48, kind: 'spot', label: 'P5' },
    { id: 'PB1', x: 252, z: 24, kind: 'spot', label: 'PB1' },
    { id: 'PB2', x: 276, z: 36, kind: 'spot', label: 'PB2' },

    { id: 'A0', x: 40, z: 40, kind: 'taxi' },
    { id: 'A1', x: 80, z: 40, kind: 'taxi' },
    { id: 'A2', x: 120, z: 40, kind: 'taxi' },
    { id: 'A3', x: 160, z: 40, kind: 'taxi' },
    { id: 'A4', x: 200, z: 40, kind: 'taxi' },
    { id: 'A5', x: 240, z: 40, kind: 'taxi' },

    { id: 'B0', x: 40, z: 62, kind: 'taxi' },
    { id: 'B1', x: 80, z: 62, kind: 'taxi' },
    { id: 'B2', x: 120, z: 62, kind: 'taxi' },
    { id: 'B3', x: 160, z: 62, kind: 'taxi' },
    { id: 'B4', x: 200, z: 62, kind: 'taxi' },
    { id: 'B5', x: 240, z: 62, kind: 'taxi' },

    { id: 'F', x: 40, z: 22, kind: 'fuel', label: '加油位' },
    { id: 'W', x: 80, z: 22, kind: 'arm', label: '挂弹位' },
    { id: 'E', x: 40, z: 89, kind: 'elevator', label: '升降机 1' },
    { id: 'LZ', x: 170, z: 75, kind: 'landing', label: '着舰区' },

    { id: 'C1', x: 240, z: 36, kind: 'cat', cat: 1, label: '弹射位 1' },
    { id: 'C2', x: 240, z: 56, kind: 'cat', cat: 2, label: '弹射位 2' },
    { id: 'C3', x: 160, z: 76, kind: 'cat', cat: 3, label: '弹射位 3' }
  ],

  lanes: [
    ['A0', 'A1'], ['A1', 'A2'], ['A2', 'A3'], ['A3', 'A4'], ['A4', 'A5'],
    ['B0', 'B1'], ['B1', 'B2'], ['B2', 'B3'], ['B3', 'B4'], ['B4', 'B5'],
    ['A0', 'B0'], ['A2', 'B2'], ['A4', 'B4'],
    ['A0', 'F'], ['A1', 'W'], ['B0', 'E'],
    ['A5', 'C1'], ['B5', 'C2'], ['B3', 'C3'],
    ['A5', 'PB1'], ['A5', 'PB2'], ['B5', 'PB2'],
    ['P1', 'B1'], ['P2', 'B2'], ['P3', 'B2'], ['P4', 'B4'], ['P5', 'B4'],
    ['LZ', 'B3']
  ],

  aircraft: [
    /* 甲板三架：有的缺油、有的缺弹、有的在机库 */
    { id: 'v1', callsign: '游隼 01', type: 'FA-08「游隼」', node: 'P1', fuel: 20, ord: 0 },
    { id: 'v2', callsign: '游隼 02', type: 'FA-08「游隼」', node: 'P2', fuel: 100, ord: 0 },
    { id: 'v3', callsign: '游隼 03', type: 'FA-08「游隼」', node: 'P4', fuel: 55, ord: 2 },

    /* 空中三架：油量依次降低，逼出「先收哪一架」的判断 */
    { id: 'v4', callsign: '游隼 04', type: 'FA-08「游隼」', air: true, fuel: 34 },
    { id: 'v5', callsign: '游隼 05', type: 'FA-08「游隼」', air: true, fuel: 50 },
    { id: 'v6', callsign: '游隼 06', type: 'FA-08「游隼」', air: true, fuel: 66 }
  ],

  steps: [
    { id: 'launch1', text: '放飞第一架', sub: '整备完 → 弹射位 → 放飞' },
    { id: 'clear', text: '让出着舰带', sub: '3 号弹射位就在带上' },
    { id: 'recover1', text: '回收第一架', sub: '油最少的 游隼 04 只剩 34%' },
    { id: 'wire', text: '点「重设拦阻索」', sub: '每次拦阻后 8 秒' },
    { id: 'vacate', text: '把拦阻的飞机拖离跑道', sub: '停在带上就接不了下一架' },
    { id: 'all', text: '放飞 3 架 + 回收 3 架', sub: '轮着来，别把甲板占死' }
  ]
};
