/* 雷达哨兵 · 导弹关自测（node，无 DOM）
 * 打的是"锁定 → 照射 → 交会"这条链，外加三处硬规矩：
 * 速度解不出来锁不上、锁定占制导通道、锁友机会记过。
 * 用法：node tools/test-radar-sam.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'site', 'labs', 'radar', 'js');
globalThis.window = globalThis;
for (const f of ['core.js', 'data.js', 'sim.js']) {
  new Function(fs.readFileSync(path.join(ROOT, f), 'utf8')).call(globalThis);
}
const SIM = globalThis.RADAR_SIM;
const LEVELS = globalThis.RADAR_LEVELS;

let fails = 0;
function ok(cond, msg) {
  if (cond) console.log('  ok   ' + msg);
  else { fails++; console.log('  FAIL ' + msg); }
}
const lv = (id) => LEVELS.find(l => l.id === id);
function mk(id) { const s = new SIM.Sim(lv(id), {}); s.running = true; return s; }

/* 等到航迹解出速度（两扫以上相关）—— 没有速度解的航迹锁不上也打不了 */
function waitTrack(sim, maxS) {
  let guard = 0;
  while (guard++ < 20000) {
    const tr = sim.tracks[0];
    const spd = tr ? Math.sqrt((tr.vx || 0) * (tr.vx || 0) + (tr.vy || 0) * (tr.vy || 0)) : 0;
    if (tr && spd > 0.01) return tr;
    if (sim.t > maxS) return tr || null;
    work(sim, 0.5);
  }
  return sim.tracks[0] || null;
}

function trueAz(ent) {
  const d = Math.atan2(ent.x, ent.y) * 180 / Math.PI;
  return ((d % 360) + 360) % 360;
}
function entOf(sim, tr) { return sim.entities.filter(e => e.id === tr.entId)[0]; }
function trackOf(sim, id) { return sim.tracks.filter(t => t.id === id)[0]; }

/* 每扫：新回波起批、航迹判敌 —— 值机员最规矩的操作 */
function workSweep(sim) {
  sim.blips.forEach(b => {
    if (b.kind !== 'target' || sim.sweepIdx - b.born > 1) return;
    if (sim.tracks.some(t => t.entId === b.entId)) return;
    sim.tryMark(b.x, b.y);
  });
  sim.tracks.forEach(tr => { if (tr.cls !== 'foe') sim.classify(tr.id, 'foe'); });
}

function work(sim, seconds, extra) {
  let t0 = sim.t, guard = 0, lastSweep = -1;
  while (sim.t - t0 < seconds && !sim.over && guard++ < 200000) {
    sim.step(0.05);
    if (sim.sweepIdx !== lastSweep) { lastSweep = sim.sweepIdx; workSweep(sim); }
    if (extra) extra(sim);
  }
}

/* 把天线拧到目标真方位（完美操作员） */
function aimBeam(sim, offsetDeg) {
  if (!sim.lock) return;
  const tr = trackOf(sim, sim.lock.id);
  const ent = tr && entOf(sim, tr);
  if (!ent) return;
  sim.lock.az = ((trueAz(ent) + (offsetDeg || 0)) % 360 + 360) % 360;
}

/* ------------------------------------------------------------------ S05 */
console.log('\n[S05 跟踪与锁定]');
{
  const sim = mk('s05');
  const tr = waitTrack(sim, 60);
  ok(!!tr, '起批出一条航迹');
  ok(!!tr && tr.cls === 'foe', '判敌成功');

  const g0 = sim.gunReady(trackOf(sim, tr.id));
  ok(g0.why === 'nolock', '没锁定时开火被拒（' + g0.why + '）');

  const lr = sim.lockOn(trackOf(sim, tr.id));
  ok(lr.ok === true, '锁定成功');

  let fired = false;
  work(sim, 60, (s) => {
    aimBeam(s, 0);
    if (fired || !s.lock) return;
    const t = trackOf(s, s.lock.id);
    if (t && s.gunReady(t).ok) { s.fire(t, 0, 0); fired = true; }
  });
  ok(fired, '包线内发射成功');
  ok(sim.weapon.kills === 1, '照住后击落（kills=' + sim.weapon.kills + '）');
  const ws = sim.weaponStats();
  ok(ws.holdPct > 0.85, '照射保持率 > 85%（' + Math.round(ws.holdPct * 100) + '%）');
  ok(sim.weapon.last && sim.weapon.last.why === 'hit', '射后判据为 hit');
}

/* ------------------------------------------------------------------ 不照住 */
console.log('\n[S05 不照住打不中]');
{
  const sim = mk('s05');
  const tr = waitTrack(sim, 60);
  sim.lockOn(tr);
  let fired = false;
  work(sim, 70, (s) => {
    aimBeam(s, 28);           /* 扇区故意偏 28°：远大于 ±6° */
    if (fired || !s.lock) return;
    const t = trackOf(s, s.lock.id);
    if (t && s.gunReady(t).ok) { s.fire(t, 0, 0); fired = true; }
  });
  ok(fired, '盲打也能发出去');
  ok(sim.weapon.kills === 0, '不照住：没有击落');
  ok(sim.samStats.lost >= 1, '记到丢照（lost=' + sim.samStats.lost + '）');
}

/* ------------------------------------------------------------------ 诱饵 / 友机 */
console.log('\n[S07 干扰源与友机]');
{
  const sim = mk('s07');
  work(sim, 20);
  const decoyEnt = sim.entities.filter(e => e.kind === 'decoy')[0];
  let decoyTr = sim.tracks.filter(t => t.entId === decoyEnt.id)[0];
  if (!decoyTr) {                       /* 自动起批没抓到的，手动点一下 */
    const b = sim.blips.filter(x => x.entId === decoyEnt.id).pop();
    if (b) sim.tryMark(b.x, b.y);
    decoyTr = sim.tracks.filter(t => t.entId === decoyEnt.id)[0];
  }
  ok(!!decoyTr, '干扰源起了批');
  if (decoyTr) {
    const r = sim.lockOn(decoyTr);
    ok(r.ok === false && r.why === 'nosol', '干扰源速度解不出来，锁不上（' + (r.why || 'ok') + '）');
  }

  sim.unlock();
  work(sim, 20);
  const civEnt = sim.entities.filter(e => e.kind === 'friend')[0];
  let civTr = sim.tracks.filter(t => t.entId === civEnt.id)[0];
  if (!civTr) {
    const b = sim.blips.filter(x => x.entId === civEnt.id).pop();
    if (b) sim.tryMark(b.x, b.y);
    civTr = sim.tracks.filter(t => t.entId === civEnt.id)[0];
  }
  ok(!!civTr, '民航起了批');
  if (civTr) {
    sim.lockOn(civTr);
    ok(sim.samStats.friendLock === 1, '锁民航记过一次（friendLock=1）');
  }
}

/* ------------------------------------------------------------------ 通道 / 装填 */
console.log('\n[S07 制导通道]');
{
  const sim = mk('s07');
  work(sim, 30);
  const foe = sim.tracks.filter(t => t.cls === 'foe')[0];
  ok(!!foe, 'S07 有敌航迹');
  if (foe) {
    sim.lockOn(foe);
    let fired = 0;
    work(sim, 60, (s) => {
      aimBeam(s, 0);
      if (!s.lock) return;
      const t = trackOf(s, s.lock.id);
      if (t && s.gunReady(t).ok && s.fire(t, 0, 0).ok) fired++;
    });
    ok(fired >= 1, '发射了 ' + fired + ' 发');
    ok(fired <= 4, '弹量封顶（4 发）');
  }
}

console.log(fails === 0 ? '\n全部通过' : '\n失败 ' + fails + ' 项');
process.exit(fails === 0 ? 0 : 1);