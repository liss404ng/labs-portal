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
      if (l.goals.coverage != null && (l.goals.coverage <= 0 || l.goals.coverage > 1)) bad.push(l.id + ': 覆盖率判据越界');
      if (l.weapon) {
        var w = l.weapon;
        if (!(w.rangeKm > 0)) bad.push(l.id + ': 炮火界无效');
        if (!(w.nearKm > 0 && w.nearKm < w.rangeKm)) bad.push(l.id + ': 近界应在 (0, 炮火界) 之间');
        if (!(w.tFlight > 0)) bad.push(l.id + ': 弹丸飞行时间无效');
        if (!(w.blastKm > 0)) bad.push(l.id + ': 爆炸半径无效');
        if (!(w.ammo > 0) || !(w.reload >= 0)) bad.push(l.id + ': 弹量/装填无效');
        if (l.goals.kills == null && l.goals.coverage == null) bad.push(l.id + ': 攻击关缺 kills 判据');
      }
    });
    return bad;
  }

  root.RADAR_LEVELS = LEVELS;
  root.RADAR_LEVELS_VALIDATE = validate;
})(window);// probe
