/* 雷达哨兵 · 仿真自测（node，无 DOM）
 * 用脚本操作员打两关：起批 / 判性 / 压门限 / 故意点两个噪声（测虚警记账），
 * 断言：判据全绿、快照完整、覆盖分母从入场扫算起、门限压低前 L2 远端不可见。
 * 用法：node tools/test-radar-sim.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'site', 'labs', 'radar', 'js');
/* 浏览器脚本末尾都是 `})(window)`，node 里先补一个 window 指向 globalThis */
globalThis.window = globalThis;
for (const f of ['core.js', 'data.js', 'sim.js']) {
  new Function(fs.readFileSync(path.join(ROOT, f), 'utf8')).call(globalThis);
}
const CORE = globalThis.RADAR_CORE;
const SIM = globalThis.RADAR_SIM;
const LEVELS = globalThis.RADAR_LEVELS;

let fails = 0;
function ok(cond, msg) {
  if (cond) console.log('  ok   ' + msg);
  else { fails++; console.log('  FAIL ' + msg); }
}

/* ---------- 校验器 ---------- */
const errs = globalThis.RADAR_LEVELS_VALIDATE();
ok(errs.length === 0, '关卡数据校验' + (errs.length ? '：' + errs.join(' | ') : '通过'));

/* ---------- 脚本操作员 ----------
 * markRaid(sim)：每扫结束后，若有目标回波且还没批 → 起批（点最新鲜的目标回波）
 * markNoise(sim, n)：点噪声回波制造虚警
 */
function freshBlip(sim, kind, entId) {
  let best = null;
  for (const b of sim.blips) {
    if (b.kind !== kind) continue;
    if (entId && b.entId !== entId) continue;
    if (sim.sweepIdx - b.born > 2) continue;
    if (!best || b.born > best.born) best = b;
  }
  return best;
}

function runLevel(lv, op) {
  const sim = new SIM.Sim(lv, {});
  let marked = {}, faWanted = 0, faMarked = 0;
  sim.running = true;
  let guard = 0;
  while (!sim.over && guard++ < 200000) {
    sim.step(0.05);
    op(sim, marked, () => { if (faMarked < faWanted) { faMarked++; return true; } return false; });
    if (sim.raid() && sim.raid().exited) break;
    if (sim.t > 420) break;
  }
  return sim;
}

console.log('\n== S01 初见回波：默认门限直接起批 ==');
{
  const lv = LEVELS[0];
  const sim = new SIM.Sim(lv, {});
  sim.running = true;
  let marked = false, guard = 0;
  while (guard++ < 200000 && !sim.raid().exited && sim.t < 420) {
    sim.step(0.05);
    if (!marked) {
      const b = freshBlip(sim, 'target');
      if (b) {
        const res = sim.tryMark(b.x, b.y);
        if (res.ok) { marked = true; sim.classify(res.track.id, 'foe'); }
      }
    }
  }
  const cov = sim.coverageNow();
  console.log('  扫数 ' + sim.sweepIdx + ' · 相关 ' + cov.corr + '/' + cov.in +
    ' = ' + Math.round(cov.ratio * 100) + '% · 虚警 ' + sim.stats.fa +
    ' · 航迹 ' + sim.tracks.map(t => t.id + ':' + t.state + ':' + t.cls).join(','));
  ok(marked, 'S01 起批成功');
  ok(cov.ratio >= 0.85, 'S01 覆盖率 ≥ 85%（实得 ' + Math.round(cov.ratio * 100) + '%）');
  ok(sim.stats.fa <= 9, 'S01 虚警 ≤ 9（实得 ' + sim.stats.fa + '）');
  ok(sim.tracks.some(t => t.cls === 'foe'), 'S01 判敌完成');
  ok(sim.snapshots.length > 30, 'S01 快照数 ' + sim.snapshots.length);
  const last = sim.snapshots[sim.snapshots.length - 1];
  ok(last && Array.isArray(last.blips) && Array.isArray(last.tracks) && last.stats, '快照结构完整');
}

console.log('\n== S02 噪声门限：压门限 + 点两个噪声（虚警记账） ==');
{
  const lv = LEVELS[1];
  const sim = new SIM.Sim(lv, {});
  sim.running = true;
  sim.setThreshold(2.5);                 /* 压低门限抓远端 */

  /* 先证明：默认 9 dB 下前 10 扫 raid 从不可见 */
  const sim9 = new SIM.Sim(lv, {});
  sim9.running = true;
  let seen9 = false;
  for (let i = 0; i < 100; i++) sim9.step(0.05);
  for (const b of sim9.blips) if (b.kind === 'target') seen9 = true;
  ok(!seen9, 'S02 默认 9 dB 前 5 秒（sim 10 s）raid 不可见（门限的教学张力成立）');
  sim9.running = false;

  /* 真人操作员：丢了就重批（每扫最多点一次，判性等起批相关上之后），噪声点两次 */
  let raidFoe = false, faDone = 0, lastMarkSweep = -1, guard = 0;
  while (guard++ < 300000 && !sim.raid().exited && sim.t < 420) {
    sim.step(0.05);
    const raidLive = sim.tracks.some(t => t.state === 'live' &&
      (t.entId === 'E1' || (t.initOn && t.initOn.entId === 'E1')));
    if (!raidLive && sim.sweepIdx !== lastMarkSweep) {
      const b = freshBlip(sim, 'target', 'E1');
      if (b) {
        const res = sim.tryMark(b.x, b.y);
        if (res.ok) lastMarkSweep = sim.sweepIdx;
      }
    } else if (!raidFoe) {
      const t = sim.tracks.filter(t => t.entId === 'E1' && t.state === 'live')[0];
      if (t && t.corrN >= 2) { sim.classify(t.id, 'foe'); raidFoe = true; }
    }
    if (faDone < 2 && sim.sweepIdx > 5) {
      const n = freshBlip(sim, 'noise');
      if (n) {
        const res = sim.tryMark(n.x, n.y);
        if (res.ok) faDone++;
      }
    }
  }
  /* 最后一条相关上的 raid 航迹要判敌（丢了重批时判性会重置，收尾补一下） */
  const cov0 = sim.coverageNow();
  if (cov0.track && cov0.track.cls !== 'foe') sim.classify(cov0.track.id, 'foe');
  const cov = sim.coverageNow();
  console.log('  扫数 ' + sim.sweepIdx + ' · 相关 ' + cov.corr + '/' + cov.in +
    ' = ' + Math.round(cov.ratio * 100) + '% · 虚警 ' + sim.stats.fa +
    ' · 航迹 ' + sim.tracks.map(t => t.id + ':' + t.state + ':' + t.cls).join(','));
  ok(raidFoe, 'S02 起批并判敌');
  ok(faDone === 2, 'S02 故意点了 2 个噪声（实点 ' + faDone + '）');
  /* 虚警记账：噪声起的批，三扫跟不上就记一次 fa；如果它后来居然相关上了 raid，
     就变成真航迹、不再算虚警 —— 所以下限是 ≥1，上限是点过的噪声数。 */
  ok(sim.stats.fa >= 1 && sim.stats.fa <= 2,
    'S02 虚警记账 1–2（实得 ' + sim.stats.fa + '，点过 ' + faDone + ' 个噪声）');
  ok(cov.ratio >= 0.80, 'S02 覆盖率 ≥ 80%（实得 ' + Math.round(cov.ratio * 100) + '%）');
  const fr = sim.friend();
  const frTr = fr && sim.tracks.filter(t => t.entId === fr.id)[0];
  ok(!frTr || frTr.cls !== 'foe', 'S02 IFF 未误判敌');
  /* 覆盖分母 = 起批之后目标真正出过回波的扫数（不是挂钟扫数），分子可以被实体侧计数覆盖 */
  ok(cov.in > 0 && cov.in <= sim.sweepIdx &&
     cov.ratio === Math.min(1, cov.corr / cov.in),
    '覆盖分母 = 目标出过回波的扫数（corr ' + cov.corr + ' / in ' + cov.in + '）');
}

console.log('\n== S03 交叉航路：两条航迹、交会时机器换跟、判性要复核 ==');
{
  const lv = LEVELS[2];
  const sim = new SIM.Sim(lv, {});
  sim.running = true;
  sim.setThreshold(3.5);                  /* 噪声 22/扫，压一点门限才看得清交叉 */

  const raid = sim.raid(), civ = sim.friend();
  const liveOf = (e) => sim.tracks.filter(t => t.entId === e.id && t.state === 'live')[0];
  let marks = 0, guard = 0;
  while (guard++ < 400000 && sim.t < 420) {
    sim.step(0.05);
    /* 每扫最多点一次：哪个目标没挂着航迹就补批 */
    [raid, civ].forEach(e => {
      if (!e || e.exited) return;
      if (liveOf(e)) return;
      if (sim.sweepIdx === (e.lastMarkSweep || -1)) return;
      for (const b of sim.blips) {
        if (b.kind === 'target' && b.entId === e.id && sim.sweepIdx - b.born <= 2) {
          if (sim.tryMark(b.x, b.y).ok) { e.lastMarkSweep = sim.sweepIdx; marks++; }
          break;
        }
      }
    });
    /* 判性：相关上两扫以后再判，改跟之后重新判（模拟真实值班的复核） */
    sim.tracks.forEach(t => {
      if (t.state !== 'live' || !t.entId || t.corrN < 2) return;
      const want = t.entId === (raid && raid.id) ? 'foe' : (t.entId === (civ && civ.id) ? 'friend' : null);
      if (want && t.cls !== want) sim.classify(t.id, want);
    });
    if (raid && raid.exited && civ && civ.exited) break;
  }

  const cov = sim.coverageNow();
  const covF = civ ? sim.coverageOf(civ) : { ratio: 0 };
  const frTracks = civ ? sim.tracks.filter(t => t.entId === civ.id) : [];
  const raidTracks = raid ? sim.tracks.filter(t => t.entId === raid.id) : [];
  console.log('  扫数 ' + sim.sweepIdx + ' · 敌机覆盖 ' + Math.round(cov.ratio * 100) +
    '% · 友机覆盖 ' + Math.round((covF.ratio || 0) * 100) + '% · 虚警 ' + sim.stats.fa +
    ' · 起批次数 ' + marks + ' · 改跟 ' + sim.reassoc.length +
    ' · 航迹 ' + sim.tracks.map(t => t.id + ':' + t.state + ':' + t.cls).join(','));
  if (sim.reassoc.length) {
    console.log('  改跟事件 ' + sim.reassoc.map(r => r.track + ' ' + r.from + '→' + r.to + ' @' + r.sweep).join(' / '));
  }
  ok(marks >= 2, 'S03 两条航迹都起过批（起批 ' + marks + ' 次）');
  ok(raidTracks.some(t => t.cls === 'foe'), 'S03 敌机判为敌');
  ok(frTracks.length > 0 && frTracks.every(t => t.cls !== 'foe'), 'S03 友机没有误判为敌');
  ok(frTracks.some(t => t.cls === 'friend'), 'S03 友机判为友');
  ok(cov.ratio >= 0.75, 'S03 敌机覆盖 ≥ 75%（实得 ' + Math.round(cov.ratio * 100) + '%）');
  ok((covF.ratio || 0) >= 0.6, 'S03 友机覆盖 ≥ 60%（实得 ' + Math.round((covF.ratio || 0) * 100) + '%）');
  ok(sim.stats.fa <= 1, 'S03 虚警 ≤ 1（实得 ' + sim.stats.fa + '）');
}

/* ---------- S04 高炮指挥仪 ---------- */
console.log('\n== S04 高炮指挥仪：起批、判敌、解算提前量、开炮 ==');
{
  const lv = LEVELS[3];
  ok(!!lv.weapon && lv.weapon.kind === 'gun', 'S04 带高炮配置');
  ok(lv.weapon.nearKm < lv.weapon.rangeKm, '近界落在炮火界之内');

  /* 拒绝理由：未判敌 / 包线外 / 装填中 */
  const s0 = new SIM.Sim(lv, {});
  s0.running = true;
  let guard = 0;
  while (!s0.blips.some((b) => b.kind === 'target') && guard++ < 40000) s0.step(0.02);
  const b0 = freshBlip(s0, 'target');
  const tr0 = s0.tryMark(b0.x, b0.y).track;
  let gate = s0.gunReady(tr0);
  ok(!gate.ok && gate.why === 'notfoe', '未判敌不能开火（why=notfoe）');
  s0.classify(tr0.id, 'foe');
  gate = s0.gunReady(tr0);
  ok(!gate.ok && gate.why === 'nosol', '刚起批还没有速度诸元，不能开火（why=nosol）');
  /* 等它再相关两扫、解出速度诸元 */
  guard = 0;
  while (guard++ < 40000) {
    s0.step(0.02);
    const t0 = s0.tracks.filter((t) => t.id === tr0.id)[0];
    if (t0 && t0.entId && Math.hypot(t0.vx || 0, t0.vy || 0) > 0.005) break;
  }
  gate = s0.gunReady(tr0);
  ok(!gate.ok && gate.why === 'outrange', '目标在炮火界外不能开火（why=outrange）');
  ok(s0.weapon.ammo === lv.weapon.ammo, '拒绝开火不耗弹');

  /* 脚本炮手：判敌 → 解算提前点 → 包线内就开炮，装填一好再打 */
  const sim = new SIM.Sim(lv, {});
  sim.running = true;
  let shots = 0;
  guard = 0;
  while (guard++ < 60000) {
    sim.step(0.02);
    /* 起批：有回波就先批下来（脚本操作员也要先看见目标） */
    if (!sim.tracks.some((t) => t.state === 'live')) {
      const b = freshBlip(sim, 'target');
      if (b) sim.tryMark(b.x, b.y);
    }
    for (const tr of sim.tracks) {
      if (tr.state !== 'live' || !tr.entId) continue;
      if (tr.cls !== 'foe') sim.classify(tr.id, 'foe');
      const g = sim.gunReady(tr);
      if (!g.ok) continue;
      /* 已经有一发在飞就别再打 —— 双发对同一目标只是浪费弹药 */
      if (sim.weapon.shots.some((s) => s.track === tr.id)) continue;
      const lp = sim.leadOf(tr);
      const res = sim.fire(tr, lp.x, lp.y);
      if (res.ok) shots++;
    }
    if (sim.entities.every((e) => e.exited)) break;
    if (sim.t > 400) break;
  }

  const ws = sim.weaponStats();
  console.log('  开火 ' + ws.fired + ' 次 · 击落 ' + ws.kills + ' / ' + ws.total +
    ' · 漏放 ' + ws.leaked + ' · 余弹 ' + ws.ammo + ' · 用时 ' + sim.t.toFixed(0) + ' s');
  ok(ws.fired === shots, '开炮次数与脚本一致（' + shots + '）');
  ok(ws.kills >= 1, '至少击落一架（实得 ' + ws.kills + '）');
  ok(ws.kills === 2, '两架都打下来（实得 ' + ws.kills + '）');
  ok(ws.leaked === 0, '没有漏放');
  ok(ws.ammo === ws.ammo0 - ws.fired, '弹量记账一致');
  ok(sim.log.some((l) => l.text.indexOf('击落') >= 0), '值班记录里有击落');
  const killedTracks = sim.tracks.filter((t) => t.state === 'killed');
  ok(killedTracks.length >= 1, '击落的航迹标为 killed（' + killedTracks.length + ' 条）');
  ok(sim.weapon.last && sim.weapon.last.hit === true, '射效表记成"击毁"');
  ok(sim.weapon.last && sim.weapon.last.id && sim.weapon.last.dist <= 0.55, '击毁记录带目标与弹着偏差');
  ok(!sim.entities.some((e) => e.breached), '目标没压进近界');

  /* 余弹：打空就报 noammo，弹量不许变负数；护盖联锁已经整段拆掉 */
  const sl = new SIM.Sim(lv, {});
  sl.running = true;
  const fakeTr = { id: 'T0', state: 'live', cls: 'foe', entId: 'E1', vx: 0.1, vy: 0.1, x: 5, y: 5 };
  sl.weapon.ammo = 0;
  const g0 = sl.gunReady(fakeTr);
  ok(!g0.ok && g0.why === 'noammo', '弹尽后 gunReady 报 noammo');
  ok(!('cover' in sl.weapon), '武器状态里没有护盖字段（护盖已拆）');
  ok(typeof sl.setCover === 'undefined', 'setCover 接口已移除');
  sl.weapon.ammo = sl.weapon.ammo0;
  ok(sl.gunReady(fakeTr).ok, '余弹回满后能打（noammo 不残留）');

  /* 装填门：开一炮后立刻再问，必须被装填挡住 */
  const s1 = new SIM.Sim(lv, {});
  s1.running = true;
  guard = 0;
  while (guard++ < 60000) {
    s1.step(0.02);
    const tr = s1.tracks.filter((t) => t.state === 'live' && t.entId && t.cls === 'foe')[0];
    if (tr && s1.gunReady(tr).ok) {
      const lp = s1.leadOf(tr);
      ok(s1.fire(tr, lp.x, lp.y).ok, '首发生效');
      const g2 = s1.gunReady(tr);
      ok(!g2.ok && g2.why === 'reload', '装填中不能连发（why=reload）');
      break;
    }
    /* 先把目标批下来、判敌 */
    if (!s1.tracks.length) {
      const b = freshBlip(s1, 'target');
      if (b) s1.tryMark(b.x, b.y);
    } else {
      s1.tracks.forEach((t) => { if (t.cls !== 'foe') s1.classify(t.id, 'foe'); });
    }
  }

  /* 打偏：瞄在提前点 3 公里外 —— 弹着点附近没目标，不许赖成击落 */
  const s2 = new SIM.Sim(lv, {});
  s2.running = true;
  guard = 0;
  let firedMiss = false;
  while (guard++ < 60000) {
    s2.step(0.02);
    if (!firedMiss) {
      const tr = s2.tracks.filter((t) => t.state === 'live' && t.entId && t.cls === 'foe')[0];
      if (tr && s2.gunReady(tr).ok) {
        const lp = s2.leadOf(tr);
        const d = Math.sqrt(lp.x * lp.x + lp.y * lp.y) || 1;
        s2.fire(tr, lp.x + lp.x / d * 3, lp.y + lp.y / d * 3);
        firedMiss = true;
      } else if (!s2.tracks.length) {
        const b = freshBlip(s2, 'target');
        if (b) s2.tryMark(b.x, b.y);
      } else {
        s2.tracks.forEach((t) => { if (t.cls !== 'foe') s2.classify(t.id, 'foe'); });
      }
    }
    if (firedMiss && s2.weapon.last && s2.weapon.last.hit === false &&
      s2.weapon.shots.length === 0 &&
      s2.log.some((l) => l.text.indexOf('脱靶') >= 0)) break;
    if (s2.t > 300) break;
  }
  ok(s2.weaponStats().fired === 1, '打偏只算一发');
  ok(s2.weaponStats().kills === 0, '打偏不算击落');
  ok(s2.weapon.last && s2.weapon.last.hit === false, '射效表记成"未中"');
  ok(s2.weapon.last && s2.weapon.last.dist != null && s2.weapon.last.dist > 0.55, '脱靶距离大于爆破半径');
  ok(s2.log.some((l) => l.text.indexOf('脱靶') >= 0), '值班记录里写脱靶');

  /* 不拦截：目标一定要压进近界（否则近界判据是摆设） */
  const s3 = new SIM.Sim(lv, {});
  s3.running = true;
  guard = 0;
  while (guard++ < 60000) {
    s3.step(0.02);
    if (s3.entities.some((e) => e.kind === 'raid' && e.breached)) break;
    if (s3.t > 400) break;
  }
  ok(s3.entities.some((e) => e.kind === 'raid' && e.breached), '不打它就会突入近界');
}

console.log('\n== 回放快照语义 ==');
{
  const lv = LEVELS[0];
  const sim = new SIM.Sim(lv, {});
  sim.running = true;
  for (let i = 0; i < 500; i++) sim.step(0.05);   /* 50 sim s ≈ 5.5 扫 */
  ok(sim.snapshots.length >= 5, '每扫一份快照（' + sim.snapshots.length + '）');
  const s0 = sim.snapshots[0];
  ok(s0.k === 1, '第一份快照 k=1（当前=' + s0.k + '）');
  const ids = sim.snapshots.map(s => s.k);
  ok(ids.every((k, i) => i === 0 || k === ids[i - 1] + 1), '快照 k 连续递增');
}

console.log('\n== 新关卡：杂波带 / 盲区 / 自由关 ==');
{
  ok(LEVELS.length === 11, '十一关都在（' + LEVELS.length + '）');

  function snrAt(sim, azDeg, rKm) {
    sim.blips = [];
    sim.sweepBlips = [];
    const a = (azDeg * Math.PI) / 180;
    const e = {
      id: 'T1', kind: 'raid', rcs: 30, iff: false, speed: 0, spawnT: 0,
      path: [], wp: 0, live: true, exited: false, firstBlipSweep: -1, acqSweep: -1,
      x: rKm * Math.sin(a), y: rKm * Math.cos(a)
    };
    sim.entities = [e];
    sim.illuminate(e);
    return sim.blips.length ? sim.blips[0].snr : null;
  }

  /* S08 杂波带：带内目标回波被压、噪声更密 */
  const s08 = LEVELS.find((l) => l.id === 's08');
  const z = s08.clutterZones[0];
  const sim8 = new SIM.Sim(s08, {});
  sim8.threshold = 0;
  ok(!!sim8.zoneAt((z.az0 + z.az1) / 2, (z.r0 + z.r1) / 2), '杂波带中点落在带内');
  ok(sim8.zoneAt(200, 20) === null, '带外不算杂波带');
  const sIn = snrAt(sim8, (z.az0 + z.az1) / 2, 12);
  const sOut = snrAt(sim8, 200, 12);
  ok(sIn != null && sOut != null, '带内带外都出回波');
  ok(sOut - sIn > 4, '带内回波更弱（' + (sOut - sIn).toFixed(1) + ' dB）');

  const sim8b = new SIM.Sim(s08, {});
  sim8b.threshold = 0;
  sim8b.running = true;
  let nz = 0;
  let lastSweep = sim8b.sweepIdx;
  for (let i = 0; i < 900; i++) {
    sim8b.step(0.05);
    if (sim8b.sweepIdx !== lastSweep) {   // 圈末再数，本圈的回波还没被清
      nz += sim8b.blips.filter((b) => b.kind === 'noise' && sim8b.zoneAt(b.az, b.r)).length;
      lastSweep = sim8b.sweepIdx;
    }
  }
  ok(nz > 0, '杂波带里落下噪声斑（' + nz + '）');

  /* S09 盲区：遮蔽扇区与顶空都不出回波 */
  const s09 = LEVELS.find((l) => l.id === 's09');
  const sim9 = new SIM.Sim(s09, {});
  sim9.threshold = 0;
  ok(snrAt(sim9, 60, 20) === null, '遮蔽扇区里不出回波');
  ok(snrAt(sim9, 120, 20) != null, '扇区外出回波');
  ok(snrAt(sim9, 120, 2) === null, '三公里半以内不出回波');

  /* S11 自由关：现场放靶、清场、补弹、换武器 */
  const s11 = LEVELS.find((l) => l.id === 's11');
  const simF = new SIM.Sim(s11, {});
  ok(simF.free === true, '自由关标记生效');
  simF.running = true;
  for (let i = 0; i < 40; i++) simF.step(0.05);
  const before = simF.entities.length;
  const e1 = simF.spawnEntity('raid');
  ok(simF.entities.length === before + 1 && e1.sandbox === true, '演练台现场放一架');
  ok(e1.id.charAt(0) === 'S', '沙盒目标用 S 前缀（' + e1.id + '）');
  for (let i = 0; i < 240; i++) simF.step(0.05);
  ok(e1.live === true, '放进去的目标会活起来');
  simF.clearSandbox();
  ok(simF.entities.every((e) => !e.sandbox), '清场清掉沙盒目标');
  ok(simF.entities.length === before, '清场不误伤原目标');

  simF.weapon.ammo = 0;
  simF.reloadAmmo();
  ok(simF.weapon.ammo === simF.weapon.ammo0, '补弹回满');
  const gun = simF.makeWeapon({ kind: 'gun', rangeKm: 9, nearKm: 4, tFlight: 6, blastKm: 0.55, ammo: 4, reload: 5 });
  ok(gun.kind === 'gun' && gun.tFlight === 6, '换武器：高炮参数生效');
}

console.log('\n' + (fails ? '共 ' + fails + ' 项失败' : '全部通过 ✔'));
process.exit(fails ? 1 : 0);
