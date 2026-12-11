/* C05 重载波次
 *
 * 前四关的飞机都是同一架轻型战斗机，变化全在甲板和规则上。
 * 这一关把第二个机型摆上台面：EW-08「哨兵」是螺旋桨预警机，翼展太大，
 * 偏流板间距只够 1 号位；停机时必须折翼；整备比战斗机慢一半；滑行也慢。
 *
 * 玩法上也换了骨架：不再是「把四架都放出去」，而是按波次窗口放。
 * 第一波是两架战斗机，第二波是两架预警机。窗口关了还没放够，直接判负——
 * 因为后面几波的机型和窗口都已经排好，缺一波补不回来。
 */
window.LEVEL5 = {
  id: 'c05',
  no: 'C05',
  name: '重载波次',
  subtitle: '两种机型、两扇窗口，轻的别压着重的',
  diff: '挑战',
  minutes: 7,
  timeLimit: 450,
  mode: 'wave',

  field: { minX: -14, maxX: 320, minZ: -14, maxZ: 104 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    theme: 'CV-08 · 第 3 飞行甲板',
    desc: '两架轻战、两架重警。预警机翼展太大只能上 1 号位，折着翼才滑得动。整备台只有一个。',
    goal: '按波次窗口放飞：第 1 波 2 架战斗机（0–120 s），第 2 波 2 架预警机（150–340 s）。',
    teach: '上弹射位后再「展开机翼」才放得出去。它的尾流更宽，不先挪走 P5，1 号位弹不了。',
    quiz: {
      q: '为什么第一波只给 120 秒，第二波却给了 190 秒？',
      a: '因为两种机型的前置工作不一样。战斗机加油 8 秒、挂弹 6 秒，滑行 7 m/s；' +
        '预警机要 12 秒和 10 秒，还只能跑到 5 m/s，而且只有 1 号位收它。' +
        '窗口长度是按机型给的，不是按架数给的——排顺序的时候要按「最慢的那架」倒推。'
    }
  },

  /* 不写 fuelTime / armTime / taxiSpeed：这三项交给机型规格去决定。
   * 前四关把它们写死成战斗机的数值，所以那四关的节奏完全不变。 */
  drama: [
    { t: 0, who: '塔台', text: '重家伙只吃一号位，别乱塞。' },
    { t: 30, who: '甲板值更', text: '停机先折翼，腾出地方。' },
    { t: 190, who: '塔台', text: '窗口开了，轻的先走。', pop: true },
    { t: 330, who: '舰桥', text: '重的还在等，油弹都齐了吗？' }
  ],

  rules: {
    elevatorTime: 14,
    launchTime: 4,
    singleLaunch: true,
    /* 返航三件套：这一关的教学目标还是「按窗口放飞」，回收不是必答题；
     * 但放出去的飞机必须叫得回来，否则它就一直挂在画面外。 */
    approachTime: 14,
    rolloutTime: 6,
    wireResetTime: 8,
    fuelBurn: 0.18
  },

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

  fire: { x: 0, z: 0 },

  blast: {
    C1: { x0: 168, x1: 244, z0: 30, z1: 44 },
    C2: { x0: 168, x1: 244, z0: 50, z1: 66 },
    C3: { x0: 92, x1: 164, z0: 70, z1: 84 }
  },
  /* 预警机的尾流：螺旋桨滑流铺得更宽，1 号位后方一直盖到 z54。
   * 正好罩住 P4、P5 两个停机位——不先挪走，1 号位弹不了。
   * 2 号位在 z56，刚好在滑流之外：这是留给学生的「绕开」空间。 */
  blastType: {
    ew08: {
      C1: { x0: 150, x1: 262, z0: 26, z1: 54 }
    }
  },

  nodes: [
    /* kind 用 'spot'：停机位靠这个值画系留环与标签，'park' 不会画出来 */
    { id: 'P1', x: 70, z: 52, kind: 'spot', label: 'P1' },
    { id: 'P2', x: 100, z: 52, kind: 'spot', label: 'P2' },
    { id: 'P3', x: 130, z: 52, kind: 'spot', label: 'P3' },
    { id: 'P4', x: 180, z: 52, kind: 'spot', label: 'P4' },
    { id: 'P5', x: 210, z: 52, kind: 'spot', label: 'P5' },

    { id: 'A0', x: 40, z: 40, kind: 'lane' },
    { id: 'A1', x: 80, z: 40, kind: 'lane' },
    { id: 'A2', x: 120, z: 40, kind: 'lane' },
    { id: 'A3', x: 160, z: 40, kind: 'lane' },
    { id: 'A4', x: 200, z: 40, kind: 'lane' },
    { id: 'A5', x: 240, z: 40, kind: 'lane' },
    { id: 'B0', x: 40, z: 64, kind: 'lane' },
    { id: 'B1', x: 80, z: 64, kind: 'lane' },
    { id: 'B2', x: 120, z: 64, kind: 'lane' },
    { id: 'B3', x: 160, z: 64, kind: 'lane' },
    { id: 'B4', x: 200, z: 64, kind: 'lane' },
    { id: 'B5', x: 240, z: 64, kind: 'lane' },

    { id: 'F', x: 40, z: 22, kind: 'fuel', label: '加油位' },
    { id: 'W', x: 80, z: 22, kind: 'arm', label: '挂弹位' },
    { id: 'E', x: 40, z: 80, kind: 'elevator', label: '升降机 1' },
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
    ['P1', 'B1'], ['P2', 'B2'], ['P3', 'B2'], ['P4', 'B4'], ['P5', 'B4'],
    ['LZ', 'B3']
  ],

  /* 预警机不挂弹：它们的「挂弹位」实际上就是整备位，
   * 上去做的是电子设备自检（serviced 由内核置位），所以 ord 一律为 0。 */
  aircraft: [
    { id: 'v1', callsign: '游隼 01', short: '隼 01', typeId: 'fa08', node: 'P1', fuel: 100, ord: 0 },
    { id: 'v2', callsign: '游隼 02', short: '隼 02', typeId: 'fa08', node: 'P2', fuel: 100, ord: 0 },
    { id: 'v3', callsign: '哨兵 01', short: '哨 01', typeId: 'ew08', node: 'P3', fuel: 30, ord: 0 },
    { id: 'v4', callsign: '哨兵 02', short: '哨 02', typeId: 'ew08', node: 'P5', fuel: 100, ord: 0 }
  ],

  /* 两扇窗口。第一波宽 120 s：两架战斗机各要一遍加油/挂弹/滑行，
   * 实测 107 s 才放完第二架，留 13 s 余量。第二波 150–340 s：
   * 预警机整备慢、滑行慢，还要先折翼挪位，实测 290 s。 */
  waves: [
    { from: 0, to: 120, need: 2, typeId: 'fa08' },
    { from: 150, to: 340, need: 2, typeId: 'ew08' }
  ],

  steps: [
    { id: 'wave1', text: '第 1 波：放出 2 架战斗机', sub: '窗口 0–120 s · 战斗机整备快，先占住这一段' },
    { id: 'fold', text: '折起预警机机翼', sub: '翼展 24 m，展着滑行会一路刮过去' },
    { id: 'clear', text: '把 P5 移出 1 号位尾流', sub: '螺旋桨滑流把危险区铺到 z54' },
    { id: 'wave2', text: '第 2 波：放出 2 架预警机', sub: '窗口 150–340 s · 只有 1 号位收它们' },
    { id: 'unfold', text: '弹射前展开机翼', sub: '折着翼弹射会把机翼撕掉' },
    { id: 'all', text: '两波都按时放飞', sub: '窗口外弹射算白放，不算数' }
  ]
};
