/* C07 打击包
 *
 * 前六关的波次都是「这一波要 2 架某某机」——一个波次就是同一种机型凑够数。
 * 这一关把「波次」换成「任务包」：一个包由不同机型按份数组成，
 * 缺哪一份这个包都发不出去。第一波要的是 1 架电子战机开路，
 * 第二波要的是 2 架重型战斗机进去砸——它们不是同一件事的重复，
 * 而是同一件事的两半。
 *
 * 甲板上还停着一架满油满弹的游隼。它看上去「随时能走」，
 * 但它不在任何一个包的编成里：放它出去只会在日志里留一行「白放」。
 * 这一关要教的就是这件事——放得出去，不等于放得对。
 */
window.LEVEL7 = {
  id: 'c07',
  no: 'C07',
  name: '打击包',
  subtitle: '一个波次是一组搭配，不是一堆同型机',
  diff: '挑战',
  minutes: 7,
  timeLimit: 430,
  mode: 'wave',

  field: { minX: -14, maxX: 320, minZ: -14, maxZ: 104 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    theme: 'CV-08 · 第 3 飞行甲板',
    desc: '不是清空甲板，是凑两个包：哨兵先出去蒙住对面的眼，两架重锤等它到位再进。',
    goal: '第 1 波（0–150 s）放出 1 架哨兵；第 2 波（170–300 s）放出 2 架重锤。',
    teach: '波次看编成——不在包里的机型弹出去也算白放。重锤整备慢，等窗口时就把油弹做完。',
    quiz: {
      q: '为什么第 2 波要求「2 架重锤」而不是「再放 2 架」？',
      a: '因为两个波次干的不是同一件事。哨兵是电子战开路，重锤是对地打击，' +
        '两架游隼顶上去并不能替代重锤。编成规定了机型，也就规定了这一波能干什么；' +
        '换机型当量再足也是白放。'
    }
  },

  drama: [
    { t: 0, who: '塔台', text: '两个包，不是一个集合。' },
    { t: 45, who: '舰桥', text: '哨兵先走，蒙掉它们的眼。' },
    { t: 175, who: '塔台', text: '第二波，两架重的，只走一号位。', pop: true },
    { t: 265, who: '甲板值更', text: '游隼不在包里，别弹错。' }
  ],

  rules: {
    elevatorTime: 14,
    launchTime: 4,
    singleLaunch: true,
    /* 返航三件套：这一关考的是机型差异与弹射位快慢，回收不是必答题；
     * 但放出去的飞机得叫得回来，否则它就一直飞在画面外。 */
    approachTime: 14,
    rolloutTime: 6,
    wireResetTime: 8,
    fuelBurn: 0.18
  },

  /* 不写 fuelTime / armTime / taxiSpeed：交给机型规格，
   * 三种机型才各自有各自的整备时间与滑行速度。 */
  fire: { x: 0, z: 0 },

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
    /* kind 必须是 'spot'：'park' 画不出系留环与停机位标签 */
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

  /* 四架、三种机型。
   * v1 游隼是诱饵：满油满弹，能弹，但两个包的编成里都没有它。
   * v3 哨兵带着折起来的机翼、油只有 40——它自己还得先去加油位。 */
  aircraft: [
    { id: 'v1', callsign: '游隼 01', short: '隼 01', typeId: 'fa08', node: 'P2', fuel: 100, ord: 2 },
    { id: 'v2', callsign: '重锤 01', short: '锤 01', typeId: 'a08', node: 'P1', fuel: 60, ord: 0 },
    { id: 'v3', callsign: '哨兵 01', short: '哨 01', typeId: 'ew08', node: 'P3', fuel: 40, ord: 0 },
    { id: 'v4', callsign: '重锤 02', short: '锤 02', typeId: 'a08', node: 'P5', fuel: 100, ord: 0 }
  ],

  /* 两扇窗口，编成都是对象形态。
   * 第 1 波只要 1 架哨兵，窗口给到 150 s：它得先折翼、滑到加油位、
   * 加 12 秒油、再横穿整条甲板滑到 1 号位、展开、弹射——实测 101 s。
   *
   * 第 2 波 170–300 s 这一段是全关的题眼，长度是量出来的：
   *   准备与窗口并行（趁第 1 波在走就把两架重锤加油挂弹）→ 第二架 268 s 离舰，留 32 s；
   *   等窗口开了才动手整备 → 第二架要到 319 s，窗口已经关了。
   * 也就是说这 130 秒不是留给「放得快」的，是留给「提前准备」的。 */
  waves: [
    { from: 0, to: 150, need: { ew08: 1 } },
    { from: 170, to: 300, need: { a08: 2 } }
  ],

  steps: [
    { id: 'wave1', text: '第 1 波：放出 1 架哨兵', sub: '窗口 0–150 s · 编成里只有它' },
    { id: 'prep', text: '趁窗口在走，把两架重锤整备好', sub: '重锤加油 10 s、挂弹 12 s，滑行 6 m/s' },
    { id: 'waste', text: '别放编成之外的飞机', sub: '满油满弹的游隼不在任何一个包里' },
    { id: 'wave2', text: '第 2 波：放出 2 架重锤', sub: '窗口 170–300 s · 只有 1、3 号位收得下' },
    { id: 'all', text: '两个包都按编成发出', sub: '窗口外弹射、机型不对，都算白放' }
  ]
};
