/* CV-08 飞行甲板 · 第四关「夜间回收」
 * 世界坐标：x 从舰尾 0 到舰艏 300 m，z 从右舷 0 到左舷 90 m。
 * 本关主题：天黑之后，能不能接机不再取决于甲板空不空，而取决于灯光条不条件。
 * 光学助降灯没开、甲板照明全开（眩光）或全关（看不见边界），飞机都不许进场；
 * 进了场再断电，飞行员只能复飞。整关还会跳两次继电器故障。
 */
window.LEVEL4 = {
  id: 'c04',
  no: 'C04',
  name: '夜间回收',
  subtitle: '靠灯光而非目视，把四架接回甲板',
  diff: '挑战',
  minutes: 5,
  timeLimit: 330,
  mode: 'recover',
  night: true,
  field: { minX: -40, maxX: 340, minZ: -16, maxZ: 126 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    theme: 'CV-08 · 第 3 飞行甲板',
    desc: '夜里飞行员看不见甲板，只能盯着助降灯的「球」。灯没开，甲板照明却开到最亮。',
    goal: '在 5 分 30 秒内回收全部 4 架空中飞机。',
    teach: '甲板照明「亮」会淹掉助降灯，「全关」又看不见着舰带。只有「暗」接得了机。'
  },

  quiz: {
    q: '为什么把甲板照明调到最亮，反而更接不了机？',
    a: '助降灯是几排小灯，飞行员在几公里外用「球」判断自己高了还是低了。甲板照明一开到最亮，四周一片白，那颗球的相对亮度就没了——眼睛对不上去。所以夜间要反过来做：甲板压到「暗」，把对比留给助降灯。'
  },

  drama: [
    { t: 0, who: '塔台', text: '灯全关了，只剩助降灯。' },
    { t: 20, who: '舰桥', text: '盯着光的斜率，别信眼睛。' },
    { t: 100, who: '塔台', text: '第一架对上了，稳住。', pop: true },
    { t: 220, who: '舰桥', text: '最后一架，甲板灯别开早。' }
  ],

  rules: {
    fuelTime: 8,
    armTime: 6,
    elevatorTime: 14,
    launchTime: 4,
    taxiSpeed: 7,
    /* 夜间下降更慢、滑跑更长、重设拦阻索更慢、绕飞更费油 */
    approachTime: 18,
    rolloutTime: 7,
    wireResetTime: 10,
    waveOffTime: 18,
    fuelBurn: 0.30,
    night: true
  },

  /* 开局灯光：助降灯关着，甲板照明全亮。两样都不对，玩家得先调灯。 */
  lights: { optics: false, deck: 'full' },

  /* 剧本故障：到点自己跳。灯光一变，正在进近的飞机就要复飞。 */
  faults: [
    { at: 85, target: 'deck', to: 'off', msg: '甲板照明继电器跳闸 · 着舰带灯全灭' },
    { at: 195, target: 'optics', to: false, msg: '助降灯电源闪断 · 下滑道指示消失' }
  ],

  /* 斜角甲板着舰区：中心线 + 半宽（米） */
  landing: {
    ax: 48, az: 85,
    bx: 200, bz: 73,
    halfWidth: 6.5
  },

  pattern: {
    entry: { x: -26, z: 92 },
    touchdown: { x: 70, z: 83 },
    rolloutEnd: { x: 170, z: 75 },
    holdX0: 8,
    holdStep: 48,
    holdZ: 112
  },

  /* 助降灯装在左舷舷外、拦阻段末端偏后：贴近真实（左舷正对着下滑道），
   * 而且落在甲板外的空海面上——不会压住停机位标签，也不会混进空中待机那一排。
   * （待机线在 z=112、x 从 8 排到 152，这里 x=250 已经越过它们。） */
  optics: { x: 250, z: 104 },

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

    /* 两架白天的余机，正压在着舰带中心线上 —— 夜间更得先挪走 */
    { id: 'X1', x: 120, z: 79, kind: 'spot', label: 'X1' },
    { id: 'X2', x: 160, z: 74, kind: 'spot', label: 'X2' },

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
    ['X1', 'B2'], ['X2', 'B3'], ['LZ', 'B3']
  ],

  aircraft: [
    { id: 'v1', callsign: '游隼 01', type: 'FA-08「游隼」', air: true, fuel: 46 },
    { id: 'v2', callsign: '游隼 02', type: 'FA-08「游隼」', air: true, fuel: 58 },
    { id: 'v3', callsign: '游隼 03', type: 'FA-08「游隼」', air: true, fuel: 70 },
    { id: 'v4', callsign: '游隼 04', type: 'FA-08「游隼」', air: true, fuel: 80 },
    { id: 'v5', callsign: '游隼 05', type: 'FA-08「游隼」', node: 'X1', fuel: 88, ord: 2 },
    { id: 'v6', callsign: '游隼 06', type: 'FA-08「游隼」', node: 'X2', fuel: 88, ord: 2 }
  ],

  steps: [
    { id: 'lights', text: '把灯光调到可进场条件', sub: '助降灯开 · 甲板照明调「暗」' },
    { id: 'move', text: '把 X1 / X2 上的飞机滑走', sub: '夜间停在着舰带上等于埋雷' },
    { id: 'clear', text: '清空斜角甲板着舰区', sub: '着舰带内不能有任何飞机' },
    { id: 'approach', text: '允许一架进场降落', sub: '夜间进近 18 秒 · 油少的先落' },
    { id: 'wire', text: '等拦阻索重设', sub: '夜间重设 10 秒' },
    { id: 'vacate', text: '把拦阻的飞机滑离着舰区', sub: '不清空就接不了下一架' },
    { id: 'all', text: '回收全部 4 架', sub: '留神两次灯光故障' }
  ]
};
