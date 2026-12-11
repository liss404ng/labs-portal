/* CV-08 飞行甲板 · 第六关「带伤作业」
 * 世界坐标：x 从舰尾 0 到舰艏 300 m，z 从右舷 0 到左舷 90 m。
 *
 * 这一关的题眼不是「活更多」，而是「活被砍掉了」：
 * 甲板一次烧起五处火，火点所在的位置既不能停飞机、也不能走过去，
 * 于是通往某个加油位/挂弹位/弹射器的唯一通道就断了。
 * 损管队只有两支，修一处要占一支，五处在这点时限内根本救不完 ——
 * 必须判断哪两处掐住了命门，剩下的认了。
 */
window.LEVEL6 = {
  id: 'c06',
  no: 'C06',
  name: '带伤作业',
  subtitle: '五处起火，只救得起两处',
  diff: '挑战',
  minutes: 4,
  timeLimit: 280,

  field: { minX: -14, maxX: 320, minZ: -14, maxZ: 104 },
  deck: { x0: 8, x1: 296, z0: 12, z1: 82 },

  brief: {
    theme: 'CV-08 · 第 3 飞行甲板',
    desc: '五处同时起火，全压在通往挂弹位与弹射器的路上，还有一处烧在升降机井。损管只有两支。',
    goal: '在 4 分 40 秒内放飞全部 4 架飞机。',
    teach: '火点占住的节点不能停也不能过。不修挂弹位通道谁都挂不上弹；保一台弹射器就够送完。'
  },

  quiz: {
    q: '五处火、两支队伍，为什么只救两处也能过关？',
    a: '因为四架飞机的必经之路只有两条：一条通向挂弹位，一条通向任意一台弹射位。其余的弹射位放弃一台、升降机井这关没人用，都不影响把四架送走。全都救一遍反而来不及——排队的队伍是有限的，救错地方等于把时间扔进火里。'
  },

  drama: [
    { t: 0, who: '塔台', text: '能走的路，就那几条。' },
    { t: 58, who: '损管', text: '火！五处，先压最近的。', pop: true },
    { t: 92, who: '舰桥', text: '挂弹位那条道，不能断。' },
    { t: 190, who: '塔台', text: '撑住，剩下的只能认了。' }
  ],

  rules: {
    fuelTime: 8,
    armTime: 6,
    elevatorTime: 14,
    launchTime: 4,
    taxiSpeed: 7,
    /* 返航三件套：损管关只考「挑哪两处火」，不考回收；
     * 但放出去的飞机得叫得回来，否则它就永远飞在画面外。 */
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

  /* 损管：station 是待命的损管站，teams 是队伍数，speed 是到场速度 m/s，
   * travelPad 是穿装备的固定耗时，fixTime 是灭火本身要多久。
   * speed 12 是量出来的：从损管站到最远的一处火约 250 m，走过去 21 s。
   * fixTime 20 也是量出来的：一处火连走带灭约占住一支队伍 45 s，
   * 五处火两支队伍要 220 s 以上 —— 时限内救不全，逼玩家挑。 */
  dc: {
    station: 'DC',
    teams: 2,
    speed: 12,
    travelPad: 1,
    fixTime: 20
  },

  /* 五处火同时烧，只有两支队伍 —— 永远救不全，必须挑。
   *
   * 这五处都点在地图上唯一致命的节点上（没有第二条路能绕过去）：
   *   A1 —— 通往挂弹位 W 的唯一入口。不救，游隼 01 / 02 永远挂不上弹，
   *         四架里只能送走已经满弹的两架 —— 必输。
   *   A5 / B5 / B3 —— 1 / 2 / 3 号弹射位的唯一入口。每放弃一处，少一台位。
   *   E  —— 升降机井。这一关机库里没有飞机，烧着也不挡路。
   *
   * 于是「必救」只有一处：A1。剩下的队伍拿去保住任意一台弹射位就够放四架。
   * 这一关要教的判断是：「这处火卡住的是我下一步要用的那条路吗」，
   * 而不是「谁先冒烟先灭谁」—— 按冒烟先后救，正好会把 A1 排到最后。
   * 火点只有在该节点空着的时候才跳，不会凭空烧掉停在那儿的飞机。 */
  fires: [
    { at: 60, node: 'B5', label: '2 号弹射位入口起火' },
    { at: 60, node: 'B3', label: '3 号弹射位通道起火' },
    { at: 60, node: 'E', label: '升降机井起火' },
    { at: 60, node: 'A5', label: '1 号弹射位入口起火' },
    { at: 60, node: 'A1', label: '挂弹位通道起火' }
  ],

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
    { id: 'DC', x: 18, z: 72, kind: 'dc', label: '损管站' },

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
    ['DC', 'B0'], ['LZ', 'B3']
  ],

  aircraft: [
    { id: 'v1', callsign: '游隼 01', type: 'FA-08「游隼」', node: 'P1', fuel: 20, ord: 0 },
    { id: 'v2', callsign: '游隼 02', type: 'FA-08「游隼」', node: 'P2', fuel: 100, ord: 0 },
    { id: 'v3', callsign: '游隼 03', type: 'FA-08「游隼」', node: 'P4', fuel: 100, ord: 2 },
    { id: 'v4', callsign: '游隼 04', type: 'FA-08「游隼」', node: 'P5', fuel: 45, ord: 2 }
  ],

  steps: [
    { id: 'select', text: '选中一架飞机', sub: '点击甲板上的飞机' },
    { id: 'fire', text: '扑灭第一处火', sub: '点着火点，派一支损管队' },
    { id: 'both', text: '两支队伍同时在位', sub: '一处还没灭完，另一处已经派出去了' },
    { id: 'anyway', text: '火没灭时照样做整备', sub: '加油挂弹不依赖被烧断的通道' },
    { id: 'all', text: '放飞全部 4 架', sub: '三处火不必全扑，两台弹射位就够' }
  ]
};
