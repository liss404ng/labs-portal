/* CV-08 飞行甲板 · 第一关「黎明出动」
 * 世界坐标：x 从舰尾 0 到舰艏 300 m，z 从右舷 0 到左舷 90 m。
 * 所有速度 m/s，时间 s。
 */
window.LEVEL1 = {
  id: 'c01',
  no: 'C01',
  name: '黎明出动',
  subtitle: '整备并放飞四架战斗机',
  diff: '基础',
  minutes: 6,
  timeLimit: 390,
  field: { minX: -14, maxX: 320, minZ: -14, maxZ: 104 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    theme: 'CV-08 · 第 3 飞行甲板',
    desc: '拂晓，四架「游隼」要加油、挂弹、弹射。甲板窄，弹射尾流会吹翻后方的飞机。',
    goal: '在 6 分 30 秒内放飞全部 4 架飞机。',
    teach: '先加油还是先挂弹都行，整备完才弹得出去。弹射器后方是尾流危险区，放飞前清空。'
  },

  quiz: {
    q: '2 号弹射位放飞前，为什么要把停在 P4 的飞机挪开？',
    a: '2 号弹射位的喷流危险区覆盖 P4。弹射时尾流会把后方飞机吹翻，所以要先清空危险区。'
  },

  /* 舰桥通话：剧情跟时间走，不写进任务背景——背景是「这一局要做什么」，
     翻完就不再看；通话是「现在正在发生什么」。 */
  drama: [
    { t: 0, who: '塔台', text: '天刚亮了，甲板开始动。' },
    { t: 14, who: '舰桥', text: '一号位空着，第一架推上去。', pop: true },
    { t: 95, who: '塔台', text: '海面很静，什么动静都听得见。' },
    { t: 210, who: '舰桥', text: '时间过半了，别都挤一个位。' }
  ],

  rules: {
    fuelTime: 8,
    armTime: 6,
    elevatorTime: 14,
    launchTime: 4,
    taxiSpeed: 7,
    holdTime: 0,
    /* 返航三件套的时间常量：这一关不要求回收，但飞机放飞后可以点「返航」
     * 叫回来，否则它会一直飞在画面外、点不到也管不着。 */
    approachTime: 14,
    rolloutTime: 6,
    wireResetTime: 8,
    fuelBurn: 0.20
  },

  /* 斜角甲板着舰区（与第二关同一套几何）：只为了能接回落单的飞机，
   * 不是这一关的教学目标——步骤条里没有回收那几步。 */
  landing: {
    ax: 48, az: 85,
    bx: 200, bz: 73,
    halfWidth: 6.5
  },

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
    { id: 'P4', x: 180, z: 52, kind: 'spot', label: 'P4' },
    { id: 'P5', x: 210, z: 52, kind: 'spot', label: 'P5' },

    { id: 'A0', x: 40, z: 40, kind: 'taxi' },
    { id: 'A1', x: 80, z: 40, kind: 'taxi' },
    { id: 'A2', x: 120, z: 40, kind: 'taxi' },
    { id: 'A3', x: 160, z: 40, kind: 'taxi' },
    { id: 'A4', x: 200, z: 40, kind: 'taxi' },
    { id: 'A5', x: 240, z: 40, kind: 'taxi' },

    { id: 'B0', x: 40, z: 64, kind: 'taxi' },
    { id: 'B1', x: 80, z: 64, kind: 'taxi' },
    { id: 'B2', x: 120, z: 64, kind: 'taxi' },
    { id: 'B3', x: 160, z: 64, kind: 'taxi' },
    { id: 'B4', x: 200, z: 64, kind: 'taxi' },
    { id: 'B5', x: 240, z: 64, kind: 'taxi' },

    { id: 'F', x: 40, z: 22, kind: 'fuel', label: '加油位' },
    { id: 'W', x: 80, z: 22, kind: 'arm', label: '挂弹位' },
    { id: 'E', x: 40, z: 80, kind: 'elevator', label: '升降机 1' },
    { id: 'LZ', x: 170, z: 75, kind: 'landing', label: '着舰区' },

    { id: 'C1', x: 240, z: 36, kind: 'cat', cat: 1, label: '弹射位 1' },
    { id: 'C2', x: 240, z: 58, kind: 'cat', cat: 2, label: '弹射位 2' },
    { id: 'C3', x: 160, z: 76, kind: 'cat', cat: 3, label: '弹射位 3' }
  ],

  lanes: [
    ['A0', 'A1'], ['A1', 'A2'], ['A2', 'A3'], ['A3', 'A4'], ['A4', 'A5'],
    ['B0', 'B1'], ['B1', 'B2'], ['B2', 'B3'], ['B3', 'B4'], ['B4', 'B5'],
    ['A0', 'B0'], ['A2', 'B2'], ['A4', 'B4'],
    ['A0', 'F'], ['A1', 'W'], ['B0', 'E'], ['B3', 'C3'],
    ['A5', 'C1'], ['B5', 'C2'],
    ['P1', 'B1'], ['P2', 'B2'], ['P3', 'B2'], ['P4', 'B4'], ['P5', 'B4'],
    ['LZ', 'B3']
  ],

  aircraft: [
    { id: 'v1', callsign: '游隼 01', type: 'FA-08「游隼」', node: 'P1', fuel: 15, ord: 0 },
    { id: 'v2', callsign: '游隼 02', type: 'FA-08「游隼」', node: 'P2', fuel: 100, ord: 0 },
    { id: 'v3', callsign: '游隼 03', type: 'FA-08「游隼」', hangar: true, fuel: 30, ord: 0 },
    { id: 'v4', callsign: '游隼 04', type: 'FA-08「游隼」', node: 'P4', fuel: 100, ord: 2 }
  ],

  steps: [
    { id: 'select', text: '选中一架飞机', sub: '点击甲板上的飞机' },
    { id: 'fuel', text: '完成一次加油', sub: '加油位 · 8 秒' },
    { id: 'arm', text: '完成一次挂弹', sub: '挂弹位 · 6 秒' },
    { id: 'launch', text: '弹射第一架', sub: '滑行至弹射位后点「放飞」' },
    { id: 'elevator', text: '把机库里的游隼 03 提上来', sub: '升降机 1 · 14 秒' },
    { id: 'all', text: '放飞全部 4 架', sub: '注意 2 号弹射位尾流危险区' }
  ]
};
