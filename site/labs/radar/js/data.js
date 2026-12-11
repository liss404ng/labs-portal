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
      goal: '起批 T1，判为敌，覆盖率 ≥ 85%',
      brief: '一条没有噪声的干净天波。屏幕上是三个扫次的三块回波，其中一块会走直线 —— 那就是目标。（这一关门限不用动）',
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
      goal: '起批 T1 判敌、判对友机，虚警 ≤ 2，覆盖 ≥ 80%',
      brief: '同一片天空里进来了噪声。门限一拧，雪花当场变密变稀；可抬得太高，远端那条弱航迹会跟着一起沉到屏下。',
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
      goal: '起批两条航迹：判对敌我、覆盖 ≥ 75%、虚警 ≤ 1',
      brief: '一架敌机压内线，一架民航带应答机进走廊，两架在东南方向交会。目标一多，波门就只认最近的点：机器换跟不吭声，判性却还贴在旧航迹上。值班记录里出现"改跟"，记得回头复核判性。',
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
      goal: '击落 2 架、漏放 0、虚警 ≤ 1',
      brief: '这回不只是看得见 —— 得把它打下来。起批、判敌、点航迹选中，屏上会画出目标 6 秒的行程箭头；点箭尖附近的提前点，空格开炮。炮火界 9 公里、近界 4 公里，4 发弹、每发装填 5 秒。压到炮位附近就算突防。',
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
})(window);