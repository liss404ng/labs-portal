/* ============================================================================
 * 雷达哨兵 · 防空探测实验室 2D —— 关卡数据
 * data.js：世界怎么飞、门限怎么变、判据怎么算。
 *
 * 一关 = 一次值班。targets 的 path 是折线航路（[方位°, 距离 km]），
 * 飞完整条航路就算“走完”；覆盖率的分母只算它出现后的扫数。
 * ========================================================================== */
(function (root) {
  'use strict';

  var LEVELS = [
    {
      id: 's01',
      code: 'S01',
      title: '初见回波',
      sub: 'FENCE IN',
      goal: '把 T1 判成敌，覆盖 85% 以上',
      brief: '一条没有噪声的干净天波。屏幕上是三个扫次的三块回波，其中一块会走直线 —— 那就是目标。（这一关门限不用动）',
      plain: '天是干净的。亮点里有一个会自己走，先把它跟住。',
      how: [
        '那条转着的亮线扫到哪，哪才有回波。',
        '点一下回波，它就变成一条航迹，转一圈自己跟一次。',
        '右边航迹表里点「敌」。',
      ],
      rangeKm: 40,
      sweepRate: 40,
      timeScale: 2,
      clutterPerSweep: 0,          /* 第一关：真正的干净天波，先学会看波束和起批 */
      seed: 11,
      defaultThr: 8,
      thrMin: 0,
      thrMax: 16,
      goals: { coverage: 0.85, initWithin: 4, needFoe: true, maxFa: 9 },
      targets: [
        {
          id: 'RAID-1', kind: 'raid', rcs: 26, speed: 0.18, spawnT: 6,
          path: [[215, 30], [75, 13], [40, 26]]
        }
      ]
    },
    {
      id: 's02',
      code: 'S02',
      title: '噪声门限',
      sub: 'CLUTTER GATE',
      goal: '两架敌机都判敌，覆盖 80% 以上，虚警最多 2 次',
      brief: '同一片天空里进来了噪声。门限一拧，雪花当场变密变稀；可抬得太高，远端那条弱航迹会跟着一起沉到屏下。',
      plain: '下雪了。门限抬太高，远处那架也跟着没了。',
      how: [
        '旋钮往左，看得远、雪花多；往右，屏面干净、远的也糊。',
        '见到回波就点一下起航迹。带圈的是民航，机器自己判友。',
        '表里两架敌机都点「敌」。',
      ],
      rangeKm: 40,
      sweepRate: 40,
      timeScale: 2,
      clutterPerSweep: 44,
      seed: 23,
      defaultThr: 8,
      thrMin: 0,
      thrMax: 16,
      goals: { coverage: 0.8, initWithin: 6, needFoe: true, maxFa: 2, keepFriendClean: true },
      targets: [
        {
          id: 'RAID-2', kind: 'raid', rcs: 17, speed: 0.16, spawnT: 6,
          path: [[150, 38], [200, 21], [260, 30]]
        },
        {
          id: 'CIV-77', kind: 'friend', iff: true, rcs: 22, speed: 0.19, spawnT: 6,
          path: [[60, 38], [300, 38]]
        }
      ]
    },
    {
      id: 's03',
      code: 'S03',
      title: '交叉航路',
      sub: 'CROSSING',
      goal: '两条都判对，覆盖 75% 以上，虚警最多 1 次',
      brief: '一架敌机压内线，一架民航带应答机进走廊，两架在东南方向交会。目标一多，波门就只认最近的点：机器换跟不吭声，判性却还贴在旧航迹上。值班记录里出现"改跟"，记得回头复核判性。',
      plain: '两架在东南角错身。跟错一次，判性就贴到别人身上了。',
      how: [
        '两架都起航迹。带圈的是民航，机器自己判友。',
        '看到记录里冒出「改跟」，把那条的判性再点一遍。',
        '判错一次记一次虚警，这关只容一次。',
      ],
      rangeKm: 40,
      sweepRate: 40,
      timeScale: 2,
      clutterPerSweep: 22,
      seed: 31,
      defaultThr: 7,
      thrMin: 0,
      thrMax: 16,
      goals: { coverage: 0.75, initWithin: 5, needFoe: true, maxFa: 1, keepFriendClean: true, friendCoverage: 0.6 },
      targets: [
        {
          id: 'RAID-3', kind: 'raid', rcs: 16, speed: 0.17, spawnT: 10,
          path: [[55, 38], [174.8, 39.6]]
        },
        {
          id: 'CIV-88', kind: 'friend', iff: true, rcs: 30, speed: 0.20, spawnT: 10,
          path: [[295, 38], [141.2, 39.8]]
        }
      ]
    },
    {
      id: 's04',
      code: 'S04',
      title: '高炮指挥仪',
      sub: 'FLAK FIRE',
      goal: '击落 2 架，一架不漏，虚警最多 1 次',
      brief: '这回不只是看得见 —— 得把它打下来。起批、判敌、点航迹选中，屏上会画出目标 6 秒的行程箭头；点箭尖附近的提前点，空格开炮。炮火界 9 公里、近界 4 公里，4 发弹、每发装填 5 秒。压到炮位附近就算突防。',
      plain: '把它打下来。屏上多了炮的射界。',
      how: [
        '起航迹、判敌、选中。屏上会画出目标六秒后会到哪儿。',
        '右翼三盏灯全亮了再打：红色击发钮，或者空格。',
        '中没中看下面灯板。四发弹，打完就没。',
      ],
      rangeKm: 16,
      sweepRate: 55,
      timeScale: 2,
      clutterPerSweep: 8,
      seed: 41,
      defaultThr: 6,
      thrMin: 0,
      thrMax: 16,
      /* 攻击关：炮位在原点，弹丸直线飞 tFlight 秒，落点 0.55 公里内算命中。
         指挥仪不替你算提前量 —— 它只把"目标飞行时间里会走多远"画成箭头。 */
      weapon: {
        kind: 'gun', rangeKm: 9, nearKm: 4,
        tFlight: 6, blastKm: 0.55,
        ammo: 4, reload: 5
      },
      /* kills/leaked 由 app 按武器战果判定；maxFa 沿用虚警上限 */
      goals: { kills: 2, leaked: 0, maxFa: 1, needFoe: true },
      targets: [
        /* 斜穿责任区，最近点 1.2 公里 —— 不打下来就会压进近界 */
        {
          id: 'RAID-4', kind: 'raid', rcs: 14, speed: 0.13, spawnT: 6,
          path: [[41.4, 15.05], [212.3, 15.05]]
        },
        /* 北侧平飞压线，最近点 4.5 公里 —— 打完第一架还有一发余量 */
        {
          id: 'RAID-5', kind: 'raid', rcs: 12, speed: 0.17, spawnT: 40,
          path: [[296.6, 12.3], [70.2, 10.63]]
        }
      ]
    },

    /* ---------------------------------------------------------------- 05 跟踪与锁定
       导弹关的第一课：先把"咬住"这件事做出来。目标不打弯，
       难的是发令时机 —— 刚起批的航迹没有速度解，锁不进去。 */
    {
      id: 's05',
      code: 'S05',
      title: '跟踪与锁定',
      sub: 'LOCK ON',
      goal: '击落 1 架，不漏放',
      brief: '看得见不等于咬得住。判敌之后把航迹锁定，跟踪通道就交出去了 —— 天线指着的是这条航迹外推出来的方位，不是目标本身。锁定后屏上多一条±6°的扇区，扇区压住目标才能发射。这一关目标不打弯，先把手上的活练熟：等两扫再锁，锁上再打。',
      plain: '换导弹。锁定，让扇区照住，再打。',
      how: [
        '起航迹、判敌、选中，按右边「锁定」。',
        '屏上多出一道扇区，扇区压住航迹才打得中。',
        '空格发射。一发打完，装填好了再打下一发。',
      ],
      rangeKm: 20,
      sweepRate: 55,
      timeScale: 2,
      clutterPerSweep: 6,
      seed: 51,
      defaultThr: 6,
      thrMin: 0,
      thrMax: 16,
      /* 导弹：扇区宽、丢照容忍度高 —— 先让学生把"锁 → 射 → 照住"走顺 */
      weapon: {
        kind: 'sam', rangeKm: 15, nearKm: 4,
        tFlight: 10, blastKm: 0.40,
        ammo: 2, reload: 12, channels: 1,
        beamWidth: 6, breakTime: 3, slew: 6, speed: 0.5
      },
      goals: { kills: 1, leaked: 0, maxFa: 3, needFoe: true, sam: true, minHold: 0.8 },
      targets: [
        {
          id: 'RAID-6', kind: 'raid', rcs: 20, speed: 0.14, spawnT: 6,
          path: [[70, 17], [255, 15]]
        }
      ]
    },

    /* ---------------------------------------------------------------- 06 手控照射
       术：外推是直线的，目标一蛇行，扇区就偏 —— 拿手轮拧回来。 */
    {
      id: 's06',
      code: 'S06',
      title: '手控照射',
      sub: 'ILLUMINATE',
      goal: '命中 1 架，丢照最多 1 次',
      brief: '目标十二秒后开始蛇行。航迹是每圈一个点、按直线外推的 —— 目标一拐，外推就偏，扇区跟着偏，偏差读数会跳出扇区外。拿左右方向键或面板上的照射手轮把扇区拧回目标上；偏差连续超过扇区两秒半，制导就断。',
      plain: '它会拐弯。扇区歪了，得你自己拽回来。',
      how: [
        '老一套：起航迹、判敌、锁定。',
        '目标往外拐，用 A / D（或左右键）扭天线，把扇区压回去。',
        '偏差超过两秒半，这发就废了。松手前看一眼读数。',
      ],
      rangeKm: 20,
      sweepRate: 55,
      timeScale: 2,
      clutterPerSweep: 7,
      seed: 57,
      defaultThr: 6,
      thrMin: 0,
      thrMax: 16,
      weapon: {
        kind: 'sam', rangeKm: 16, nearKm: 4,
        tFlight: 11, blastKm: 0.40,
        ammo: 2, reload: 12, channels: 1,
        beamWidth: 4.5, breakTime: 2.5, slew: 5, speed: 0.5
      },
      goals: { kills: 1, leaked: 0, maxFa: 3, needFoe: true, sam: true, maxLost: 1 },
      targets: [
        {
          id: 'RAID-7', kind: 'raid', rcs: 17, speed: 0.15, spawnT: 6,
          path: [[62, 16], [240, 14]],
          maneuver: { at: 12, ampKm: 0.7, period: 10 }
        }
      ]
    },

    /* ---------------------------------------------------------------- 07 防空导弹
       三个目标：一个会拐的突防机、一架迎头来的快目标、一个亮得扎眼的干扰源，
       再加一架必须放过的民航。四条规矩同时压着：判敌、咬住、包线、别锁友机。 */
    {
      id: 's07',
      code: 'S07',
      title: '防空导弹',
      sub: 'SAM LAUNCH',
      goal: '击落 2 架，不漏放，不锁友机',
      brief: '这一班是真打。远界 14 公里、迎头放宽到 20 公里，近界 3.5 公里内引信来不及解算；四发弹、两个制导通道、装填十秒。屏上那颗亮得扎眼的点是个干扰源 —— 速度解不出来，锁了也打不出去。东南方向的民航带应答机，锁它一次就算误伤。',
      plain: '真打。两架一起，两个通道。',
      how: [
        '一架一架来：判敌、锁定，进了射程再打。',
        '两个通道能同时挂两发，但扇区只有一个，先打近的。',
        '民航别锁。最亮那颗是干扰源，锁也打不出去。',
      ],
      rangeKm: 24,
      sweepRate: 55,
      timeScale: 2,
      clutterPerSweep: 10,
      seed: 71,
      defaultThr: 6,
      thrMin: 0,
      thrMax: 16,
      weapon: {
        kind: 'sam', rangeKm: 14, headOnKm: 20, nearKm: 3.5,
        tFlight: 14, blastKm: 0.42,
        ammo: 4, reload: 10, channels: 2,
        beamWidth: 4, breakTime: 2, slew: 5, speed: 0.5
      },
      goals: { kills: 2, leaked: 0, maxFa: 2, needFoe: true, sam: true, noFriendFire: true },
      targets: [
        /* 斜穿责任区，二十六秒后开始蛇行 —— 末段要靠手轮才照得住 */
        {
          id: 'RAID-8', kind: 'raid', rcs: 15, speed: 0.16, spawnT: 5,
          path: [[305, 20], [125, 18]],
          maneuver: { at: 26, ampKm: 0.9, period: 11 }
        },
        /* 迎头压线，接近率高 —— 包线能拉到 20 公里 */
        {
          id: 'RAID-9', kind: 'raid', rcs: 18, speed: 0.20, spawnT: 34,
          path: [[95, 21], [268, 17]]
        },
        /* 干扰源：回波比真目标还亮，可是不动 —— 速度解不出来，锁了白锁 */
        {
          id: 'DECOY-1', kind: 'decoy', label: '干扰源', rcs: 40, speed: 0.001, spawnT: 8,
          path: [[150, 15], [150.4, 15]], iff: false
        },
        /* 民航：带应答机，必须放过 */
        {
          id: 'CIV-9', kind: 'friend', iff: true, rcs: 26, speed: 0.16, spawnT: 12,
          path: [[115, 13], [235, 12]]
        }
      ]
    },
    /* ---------------------------------------------------------------- S08
       杂波走廊：东边一条雨幕。带里噪声密、目标回波掉七个分贝 ——
       门限要么压低硬看，要么等目标出带。带里的雪花最容易起假航迹。 */
    {
      id: 's08',
      code: 'S08',
      title: '杂波走廊',
      sub: 'CLUTTER BELT',
      goal: '两条判敌，覆盖 70% 以上，虚警最多 2 次',
      brief: '这一班东边压着一条雨幕。带里回波要掉七个分贝，噪声还密。目标进带以后得把门限压下去才看得见，出了带再抬回来 —— 抬晚了，带外的雪花就开始起航迹。三架里两架是敌机，一架民航。',
      plain: '东南那片雨幕把回波吃了。压低门限，或者等它出带。',
      how: [
        '斜线扇环就是杂波带，带里回波虚、雪花密。',
        '目标在带里压低门限，出了带记得抬回来。',
        '带里起批容易把雪花当目标，虚警只容两次。'
      ],
      rangeKm: 36,
      sweepRate: 45,
      timeScale: 2,
      clutterPerSweep: 18,
      seed: 83,
      defaultThr: 8,
      thrMin: 0,
      thrMax: 16,
      clutterZones: [{ az0: 40, az1: 78, r0: 6, r1: 18, mult: 2.6, atten: 7 }],
      goals: { coverage: 0.7, initWithin: 6, needFoe: true, maxFa: 2, keepFriendClean: true },
      targets: [
        /* 直接穿带：进带掉信号，出带才亮回来 */
        {
          id: 'RAID-30', kind: 'raid', rcs: 19, speed: 0.15, spawnT: 6,
          path: [[58, 17], [62, 9], [96, 5], [130, 13]]
        },
        /* 贴带边飞，来回蹭 */
        {
          id: 'RAID-31', kind: 'raid', rcs: 16, speed: 0.17, spawnT: 26,
          path: [[24, 28], [66, 24], [112, 18]]
        },
        /* 民航从带北边过 */
        {
          id: 'CIV-30', kind: 'friend', iff: true, rcs: 24, speed: 0.17, spawnT: 14,
          path: [[124, 22], [88, 21], [46, 17]]
        }
      ]
    },
    /* ---------------------------------------------------------------- S09
       低空盲区：东南山脊遮着一道扇区，三公里半以内越顶也不出回波。
       航迹还在按原航路外推 —— 考验的是"别急着撤批"。 */
    {
      id: 's09',
      code: 'S09',
      title: '低空盲区',
      sub: 'BLIND ARC',
      goal: '覆盖 65% 以上，虚警最多 1 次，友机也要接上',
      brief: '东南那道扇区被山脊遮住了，目标进去就在屏上消失；三公里半以内越顶的也一样。可航迹不会跟着消失，它还在按原来的航路往外推。别在盲区里撤批 —— 等它出来，第一圈就能接上。',
      plain: '那道扇区是盲区，目标进去就没了。别急着撤批。',
      how: [
        '盲区里、三公里半以内都不出回波，屏上是空的。',
        '航迹会照着原航路往外推，别在盲区里撤批。',
        '目标出盲区第一圈就接上，覆盖就丢不了。'
      ],
      rangeKm: 40,
      sweepRate: 45,
      timeScale: 2,
      clutterPerSweep: 16,
      seed: 91,
      defaultThr: 7,
      thrMin: 0,
      thrMax: 16,
      masks: [{ az0: 48, az1: 72 }],
      blindKm: 3.5,
      goals: { coverage: 0.65, initWithin: 6, needFoe: true, maxFa: 1, keepFriendClean: true, friendCoverage: 0.55 },
      targets: [
        /* 斜穿盲区再出来 */
        {
          id: 'RAID-40', kind: 'raid', rcs: 18, speed: 0.16, spawnT: 6,
          path: [[30, 34], [60, 20], [70, 9], [96, 6], [122, 20]]
        },
        /* 民航绕开盲区，但从远距离过 —— 也得接得上 */
        {
          id: 'CIV-40', kind: 'friend', iff: true, rcs: 22, speed: 0.16, spawnT: 16,
          path: [[126, 30], [104, 26], [88, 24]]
        }
      ]
    },
    /* ---------------------------------------------------------------- S10
       饱和攻击：四架一起进来，六发弹、两个通道。先打近的，别让它们压到近界。 */
    {
      id: 's10',
      code: 'S10',
      title: '饱和攻击',
      sub: 'SATURATION',
      goal: '击落 3 架，漏放最多 1 架',
      brief: '四架几乎同时进来，只给你六发弹、两个通道、装填八秒。远界 16 公里，迎头放宽到 18 公里，近界 4 公里 —— 压进 4 公里就算漏放。先打近的，两发同时在飞的时候别慌，制导跟得上。东南还有一架民航。',
      plain: '四架一起来，六发弹，自己排个先后。',
      how: [
        '先打离得近的，四公里以内就算漏放。',
        '两个通道能同时挂两发，装填八秒。',
        '民航别锁，锁一次就输。'
      ],
      rangeKm: 26,
      sweepRate: 55,
      timeScale: 2,
      clutterPerSweep: 14,
      seed: 101,
      defaultThr: 6,
      thrMin: 0,
      thrMax: 16,
      weapon: {
        kind: 'sam', rangeKm: 16, headOnKm: 18, nearKm: 4,
        tFlight: 12, blastKm: 0.42,
        ammo: 6, reload: 8, channels: 2,
        beamWidth: 4.5, breakTime: 2.2, slew: 5, speed: 0.5
      },
      goals: { kills: 3, leaked: 1, maxFa: 3, needFoe: true, sam: true, noFriendFire: true },
      targets: [
        { id: 'RAID-20', kind: 'raid', rcs: 16, speed: 0.17, spawnT: 4, path: [[20, 24], [150, 10]] },
        { id: 'RAID-21', kind: 'raid', rcs: 14, speed: 0.19, spawnT: 9, path: [[100, 23], [250, 12]] },
        { id: 'RAID-22', kind: 'raid', rcs: 18, speed: 0.155, spawnT: 16, path: [[200, 22], [40, 14]] },
        { id: 'RAID-23', kind: 'raid', rcs: 15, speed: 0.18, spawnT: 24, path: [[300, 20], [60, 16]] },
        { id: 'CIV-20', kind: 'friend', iff: true, rcs: 24, speed: 0.16, spawnT: 12, path: [[330, 18], [220, 15]] }
      ]
    },
    /* ---------------------------------------------------------------- S11
       自由演练：不判输赢。演练台现场放目标，随便试。 */
    {
      id: 's11',
      code: 'S11',
      title: '自由演练',
      sub: 'SANDBOX',
      free: true,
      goal: '不判输赢，自己试',
      brief: '这儿不打分。演练台能现场放敌机、民航、干扰源，也能清场、补弹；按 V 在高炮和导弹之间换，规则跟着换。门限旋钮、判敌、锁定、开火，都跟前面一样。飞进来的目标不会触发终局。',
      plain: '这儿不打分。放几架，随便玩。',
      how: [
        '演练台：N 放敌机、M 放民航、J 放干扰。',
        'K 清场，弹打光了就补弹。',
        '按 V 换武器，高炮和导弹的规矩不一样。'
      ],
      rangeKm: 30,
      sweepRate: 50,
      timeScale: 2,
      clutterPerSweep: 18,
      seed: 111,
      defaultThr: 7,
      thrMin: 0,
      thrMax: 16,
      weapon: {
        kind: 'sam', rangeKm: 18, headOnKm: 20, nearKm: 4,
        tFlight: 10, blastKm: 0.5,
        ammo: 4, reload: 6, channels: 2,
        beamWidth: 5, breakTime: 3, slew: 6, speed: 0.5
      },
      goals: { maxFa: 999 },
      targets: [
        { id: 'RAID-50', kind: 'raid', rcs: 18, speed: 0.16, spawnT: 5, path: [[300, 26], [60, 20]] }
      ]
    }
  ];

  function validate() {
    var bad = [];
    LEVELS.forEach(function (l, i) {
      if (!l.id) bad.push('level ' + i + ': 缺 id');
      if (!l.targets || !l.targets.length) bad.push(l.id + ': 没有目标');
      (l.targets || []).forEach(function (t) {
        if (!t.path || t.path.length < 2) bad.push(l.id + '/' + t.id + ': 航路不足两点');
        if (!(t.spawnT >= 0)) bad.push(l.id + '/' + t.id + ': spawnT 无效');
        (t.path || []).forEach(function (p) {
          if (p[1] > l.rangeKm) bad.push(l.id + '/' + t.id + ': 航点在量程外 ' + p[1]);
          if (p[0] < 0 || p[0] > 360) bad.push(l.id + '/' + t.id + ': 方位越界');
        });
      });
      (l.clutterZones || []).forEach(function (z) {
        if (!(z.az0 >= 0 && z.az1 <= 360 && z.az0 < z.az1)) bad.push(l.id + ': 杂波带方位越界');
        if (!(z.r0 > 0 && z.r1 <= l.rangeKm && z.r0 < z.r1)) bad.push(l.id + ': 杂波带距离越界');
        if (!(z.atten >= 0 && z.atten < 30)) bad.push(l.id + ': 杂波带衰减越界');
      });
      (l.masks || []).forEach(function (m) {
        if (!(m.az0 >= 0 && m.az1 <= 360 && m.az0 < m.az1)) bad.push(l.id + ': 遮蔽扇区方位越界');
      });
      if (l.blindKm != null && !(l.blindKm >= 0 && l.blindKm < l.rangeKm)) bad.push(l.id + ': 顶空盲区越界');
      if (!l.goals) l.goals = {};
      if (l.free && l.weapon == null) bad.push(l.id + ': 自由关至少要有一种武器');
      if (!l.free && l.goals.coverage != null && (l.goals.coverage <= 0 || l.goals.coverage > 1)) bad.push(l.id + ': 覆盖率判据越界');
      if (l.weapon) {
        var w = l.weapon;
        if (!(w.rangeKm > 0)) bad.push(l.id + ': 炮火界无效');
        if (!(w.nearKm > 0 && w.nearKm < w.rangeKm)) bad.push(l.id + ': 近界应在 (0, 炮火界) 之间');
        if (!(w.tFlight > 0)) bad.push(l.id + ': 弹丸飞行时间无效');
        if (!(w.blastKm > 0)) bad.push(l.id + ': 爆炸半径无效');
        if (!(w.ammo > 0) || !(w.reload >= 0)) bad.push(l.id + ': 弹量/装填无效');
        if (!l.free && l.goals.kills == null && l.goals.coverage == null) bad.push(l.id + ': 攻击关缺 kills 判据');
      }
    });
    return bad;
  }

  root.RADAR_LEVELS = LEVELS;
  root.RADAR_LEVELS_VALIDATE = validate;
})(window);// probe

