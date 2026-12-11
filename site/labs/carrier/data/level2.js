/* CV-08 飞行甲板 · 第二关「回收窗口」
 * 世界坐标：x 从舰尾 0 到舰艏 300 m，z 从右舷 0 到左舷 90 m。
 * 本关主题：把空中的飞机收回来。斜角甲板着舰区必须清空，拦阻索每次拦阻后要重设。
 */
window.LEVEL2 = {
  id: 'c02',
  no: 'C02',
  name: '回收窗口',
  subtitle: '清空着舰区，把四架飞机收回来',
  diff: '进阶',
  minutes: 5,
  timeLimit: 330,
  mode: 'recover',
  field: { minX: -40, maxX: 340, minZ: -16, maxZ: 126 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    theme: 'CV-08 · 第 3 飞行甲板',
    desc: '四架「游隼」在等待回收，油量各不相同。斜角甲板上两架占位机正压着着舰区。',
    goal: '在 5 分 30 秒内回收全部 4 架空中飞机。',
    teach: '着舰区清空才接得下飞机，一次拦阻后拦阻索要重设 8 秒。油少的先落。'
  },

  quiz: {
    q: '为什么拦阻了一架之后，不能马上让下一架进场？',
    a: '两个原因：拦阻后的飞机还停在着舰区，挡住后机；拦阻索被拉出后要重设 8 秒才能再次使用。必须先把前机滑离着舰区，并等拦阻索重设完成。'
  },

  drama: [
    { t: 0, who: '塔台', text: '四架全在天上，油快见底了。' },
    { t: 18, who: '舰桥', text: '着舰区清空，批准进场。', pop: true },
    { t: 90, who: '塔台', text: '第一架钩住了，拖走，后面排着。' },
    { t: 200, who: '舰桥', text: '最后一架了，谁也别抢跑道。' }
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
    fuelBurn: 0.22
  },

  /* 斜角甲板着舰区：中心线 + 半宽（米）。落在带内的飞机挡住着舰。 */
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

  recoverGoal: 4,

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

    /* 两架占位机，正压在着舰区上 */
    { id: 'X1', x: 100, z: 79, kind: 'spot', label: 'X1' },
    { id: 'X2', x: 150, z: 76, kind: 'spot', label: 'X2' },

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
    ['A5', 'C1'], ['B5', 'C2'],
    ['A5', 'PB1'], ['A5', 'PB2'], ['B5', 'PB2'],
    ['P1', 'B1'], ['P2', 'B2'], ['P3', 'B2'], ['P4', 'B4'], ['P5', 'B4'],
    ['X1', 'B1'], ['X2', 'B3'], ['LZ', 'B3']
  ],

  aircraft: [
    { id: 'v1', callsign: '游隼 01', type: 'FA-08「游隼」', air: true, fuel: 52 },
    { id: 'v2', callsign: '游隼 02', type: 'FA-08「游隼」', air: true, fuel: 62 },
    { id: 'v3', callsign: '游隼 03', type: 'FA-08「游隼」', air: true, fuel: 72 },
    { id: 'v4', callsign: '游隼 04', type: 'FA-08「游隼」', air: true, fuel: 82 },
    { id: 'v5', callsign: '游隼 05', type: 'FA-08「游隼」', node: 'X1', fuel: 88, ord: 2 },
    { id: 'v6', callsign: '游隼 06', type: 'FA-08「游隼」', node: 'X2', fuel: 88, ord: 2 }
  ],

  steps: [
    { id: 'move', text: '把 X1 / X2 上的飞机滑走', sub: '它们压在着舰区上' },
    { id: 'clear', text: '清空斜角甲板着舰区', sub: '着舰区内不能有任何飞机' },
    { id: 'approach', text: '允许一架进场降落', sub: '进场 14 秒 · 油少的先落' },
    { id: 'wire', text: '等拦阻索重设', sub: '每次拦阻后 8 秒' },
    { id: 'vacate', text: '把拦阻的飞机滑离着舰区', sub: '不清空就接不了下一架' },
    { id: 'all', text: '回收全部 4 架', sub: '注意空中燃油' }
  ]
};
