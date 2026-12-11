/* C11 自由战役
 *
 * 前十关都是「排好的题」：放几架、哪一波来、什么时候该清空甲板，
 * 全写在数据里。学生做对一次，就知道自己为什么对。
 *
 * 这一关反过来：没有剧本，只有一直来的空情，和一架能反复上场的甲板。
 * 三件事交给学生自己算：
 *   · 放几架上去（两架以上才轮得开，但每多一架就少一架在甲板等弹）；
 *   · 什么时候把它叫回来（60% 油就够再飞，硬等加满会空掉一段班）；
 *   · 重锤的六枚弹用在哪一批（一次咬一个目标，六发只能覆盖六次出动）。
 *
 * 波次不在数据里写死，由内核的 stepCampaign() 现排：
 * 每 waveGap 秒放一批，架数按 count0 + floor((n-1)/growEvery) * growBy 加，
 * 从第 deepFrom 波起每 deepEvery 波把出场环往里挪一环。
 * 这样「难度」是一根可调的曲线，而不是十二行手写的坐标。
 * 现排的另一个好处：难度跟着「甲板还剩几架能动」走，而不是跟着脚本走。 */
window.LEVEL11 = {
  id: 'c11',
  no: 'C11',
  name: '自由战役',
  subtitle: '没有剧本，只有一直来的空情',
  diff: '沙盘',
  minutes: 15,
  timeLimit: 9999,
  mode: 'campaign',

  /* 自由战役没有终点时间：胜负由波次与突防决定。
   * timeLimit 仍要给一个数——snapshot 与超时判据都读它。
   * 给 9999 等于「不会因为时间到而结束」。 */
  theme: 'CV-08 · 第 3 飞行甲板',

  /* 甲板与镜头的边界照抄 C08：同一块甲板、同样的坐标，
   * 换关时镜头不该跳一下，学生也不用重新认方向。 */
  field: { minX: -14, maxX: 320, minZ: -14, maxZ: 104 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    desc: '剧本撤了：没有预演、没有固定波次，敌机从某个扇区外环一波接一波进来。',
    goal: '挡住十二波来袭，累计突防不超过 5 架。',
    teach: '飞过一趟的飞机油量 60% 就能再弹。重锤六发、飞得久，但补一次要 34 秒——什么时候用它。',
    quiz: {
      q: '为什么不能把四架飞机一次全放上去？',
      a: '放光了甲板就空了。十二波之间没有「休息」，只有轮换：' +
        '一波打完，回来加油、补弹、再弹，全程串行。' +
        '一次全放上去，头一波是好看，但第一架回来之前你没有任何能动的牌；' +
        '而甲板上的弹射、挂弹、加油都是串行的，烧掉就补不回来。'
    }
  },

  drama: [
    { t: 0, who: '塔台', text: '没有剧本了，来多少挡多少。' },
    { t: 30, who: '舰桥', text: '第一批进场，方向不明。', pop: true },
    { t: 130, who: '塔台', text: '飞过的还能再上，油够就行。' },
    { t: 300, who: '损管', text: '甲板还撑得住，别慌。' }
  ],

  rules: {
    elevatorTime: 14,
    launchTime: 4,
    /* 单发弹射：三台弹射器不能同时作业。这一关的节奏是「一处一处来」，' +
     * 不给并发，玩家的班次才排得出来。 */
    singleLaunch: true,
    /* 循环出动：飞过一趟的飞机可以再弹。不开这条，C11 的十二波变成「四架打完就结束」。 */
    cyclic: true,
    approachTime: 14,
    rolloutTime: 6,
    wireResetTime: 8,
    /* 归航时长：循环关默认 30 秒就自己转回等待航线，那套节奏属于 C09
     * （「排循环」是那一关的题）。自由战役要的是「你自己决定什么时候收」，
     * 所以给一个等于不会自动归航的数，让「返航」按钮成为真正的决策：
     * 60% 油还能再打一轮，还是先回来保下一波？ */
    returnTime: 900,
    /* 0.24 与 C08 的 0.26 接近：同样的 20 秒一环，但这一关要打十二波，
     * 续航必须够撑过一个完整轮换（起飞 → 拦截 → 返航 → 再起飞）。 */
    fuelBurn: 0.24,
    /* 两条门槛写在这里而不是内核里：返航机 60% 就够再飞，
     * 没飞过的仍要满油。写作数据，下一关想收紧到 75% 改一行即可。 */
    relaunchFuel: 60,
    launchFuel: 100
  },

  landing: { ax: 48, az: 85, bx: 200, bz: 73, halfWidth: 6.5 },

  pattern: {
    entry: { x: -26, z: 92 },
    touchdown: { x: 70, z: 83 },
    rolloutEnd: { x: 170, z: 75 },
    holdX0: 20,
    holdStep: 42,
    holdZ: 104
  },

  /* 自由战役三台弹射器全开：这一关的难在波次，不在甲板缺件。 */
  offline: [],

  fire: { x: 0, z: 0 },

  /* 空域：与 C08 同一套几何（扇区、环、量程、转场），因为学生已经学过雷达怎么读，
   * 这一关不该再花时间重新认刻度。变的是节奏：waves 留空，由 stepCampaign 填。 */
  air: {
    seed: 31100,
    sectors: 4,
    rings: 3,
    rangeKm: 48,
    bandTime: 20,
    engageTime: 6,
    sectorTime: 9,
    relay: { factor: 0.45, warnRings: 2 },
    pHit: 0.82,
    maxLeak: 5,
    /* 战役里突防不封死弹射器。C08 那两波是一次性的，封一台是「这一波你完了」；
     * 十二波的沙盘里，封一台会把「漏一架」放大成「甲板永久少一台」，
     * 几次失误之后再也放不出飞机——那不是难，那是死循环。
     * 突防的代价改成记分与上限（5 架就输），甲板照常转。 */
    leakBlocks: false,
    waves: []
  },

  campaign: {
    wavesToWin: 12,
    maxLeak: 5,
    /* 首波在 25 秒：够放第一架上去，不够把四架排完。
     * 这个数是这一关的第一句台词——「你不可能先把甲板准备好再开打」。 */
    firstAt: 25,
    waveGap: 42,
    count0: 1,
    /* 每波就一架（growEvery: 0 关掉加码）：十二波、十二架。
     * 这一关的难度长在「一波比一波进得深」，不长在数量——
     * 甲板四架飞机的周转上限摆在那儿，两头一起加只会变成算术题。 */
    growEvery: 0,
    growBy: 0,
    /* 突防封住的弹射器是临时的：损管清 25 秒。
     * 不设这个就只剩 3 次失误的余量，「容 5 架」在数据上说了不算。 */
    leakClear: 25,
    /* 从第 5 波起，每 3 波把出场环往内挪一环：反应窗口从 40 秒压到 20 秒。
     * 这是难度真正的上升，比多来一架更致命。 */
    deepFrom: 5,
    deepEvery: 3
  },

  blast: {
    C1: { x0: 168, x1: 244, z0: 30, z1: 44 },
    C3: { x0: 92, x1: 164, z0: 70, z1: 84 }
  },

  nodes: [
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

  /* 三套预设编队。共性：都是四架、三架在甲板一架在机库——
   * 编队差异只给「不同的牌」，不给「不同的工作量」，
   * 否则学生会以为选重锤编队是在选难度。
   *
   * 每套的差异是刻意的：
   *   A 轻甲：三架游隼 + 一架哨兵。弹射最快、备弹最少（一轮六发），靠轮换换覆盖；
   *   B 重锤主：六发弹 + 长滞空，一架顶两架，代价是整备 34 秒；
   *   C 混编：一架预警机压转场，两架战斗机轮换，最像「标准答案」却也最吃排班。
   *
   * 三套都带一架哨兵，不是偷懒：没有中继，雷达只能看见内两环、也不能跨扇区拦，
   * 那不是「少一张牌」，是这副牌根本打不出去。差异留在战斗机的数量与型号上。 */
  squadrons: [
    {
      id: 'light',
      name: '轻甲',
      tag: '快',
      note: '三架游隼 + 一架哨兵：弹射最快，一轮只有六发弹',
      aircraft: [
        { id: 'v1', callsign: '游隼 01', short: '隼 01', typeId: 'fa08', node: 'P1', fuel: 100, ord: 2 },
        { id: 'v2', callsign: '游隼 02', short: '隼 02', typeId: 'fa08', node: 'P2', fuel: 100, ord: 2 },
        { id: 'v3', callsign: '哨兵 01', short: '哨 01', typeId: 'ew08', node: 'P3', fuel: 100, ord: 0 },
        { id: 'v4', callsign: '游隼 04', short: '隼 04', typeId: 'fa08', hangar: true, fuel: 40, ord: 2 }
      ]
    },
    {
      id: 'heavy',
      name: '重锤主',
      tag: '厚',
      note: '两架重锤各带六弹，一架游隼、一架哨兵压阵',
      aircraft: [
        { id: 'v1', callsign: '重锤 01', short: '锤 01', typeId: 'a08', node: 'P1', fuel: 100, ord: 6 },
        { id: 'v2', callsign: '游隼 02', short: '隼 02', typeId: 'fa08', node: 'P2', fuel: 100, ord: 2 },
        { id: 'v3', callsign: '哨兵 01', short: '哨 01', typeId: 'ew08', node: 'P3', fuel: 100, ord: 0 },
        { id: 'v4', callsign: '重锤 02', short: '锤 02', typeId: 'a08', hangar: true, fuel: 60, ord: 6 }
      ]
    },
    {
      id: 'mixed',
      name: '混编',
      tag: '稳',
      note: '一架预警机压转场，重锤与游隼各一，机库留一架',
      aircraft: [
        { id: 'v1', callsign: '游隼 01', short: '隼 01', typeId: 'fa08', node: 'P1', fuel: 100, ord: 2 },
        { id: 'v2', callsign: '重锤 01', short: '锤 01', typeId: 'a08', node: 'P2', fuel: 100, ord: 6 },
        { id: 'v3', callsign: '哨兵 01', short: '哨 01', typeId: 'ew08', node: 'P3', fuel: 100, ord: 0 },
        { id: 'v4', callsign: '游隼 04', short: '隼 04', typeId: 'fa08', hangar: true, fuel: 100, ord: 2 }
      ]
    }
  ],

  /* aircraft 必须是「开局就成立」的一套：深链 #c11 直接进关、以及
   * 没走编队选择面板的旧链接，都靠这一份。默认轻甲（最快上手）。 */
  aircraft: [
    { id: 'v1', callsign: '游隼 01', short: '隼 01', typeId: 'fa08', node: 'P1', fuel: 100, ord: 2 },
    { id: 'v2', callsign: '游隼 02', short: '隼 02', typeId: 'fa08', node: 'P2', fuel: 100, ord: 2 },
    { id: 'v3', callsign: '哨兵 01', short: '哨 01', typeId: 'ew08', node: 'P3', fuel: 100, ord: 0 },
    { id: 'v4', callsign: '游隼 04', short: '隼 04', typeId: 'fa08', hangar: true, fuel: 40, ord: 2 }
  ],

  steps: [
    { id: 'first', text: '放出第一架', sub: '首波 25 秒就到，别等四架排完' },
    { id: 'relay', text: '让预警机留在天上', sub: '它一落地，全队转场回到 9 秒' },
    { id: 'pair', text: '同时有两架在空中', sub: '一架只能咬一个目标，换方向要 9 秒' },
    { id: 'kill', text: '拦下第一架', sub: '打偏也算出手，不出手等于放它进圈' },
    { id: 'noleak', text: '突防不超过 5 架', sub: '每突防 1 架，甲板就少一台弹射器' },
    { id: 'wave', text: '挡住第 12 波并清空空情', sub: '轮换撑住的才叫撑住' }
  ]
};
