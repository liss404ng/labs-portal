/* 探针：S02 里 raid 航迹每扫的相关细节 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', 'site', 'labs', 'radar', 'js');
for (const f of ['core.js', 'data.js', 'sim.js']) {
  new Function(fs.readFileSync(path.join(ROOT, f), 'utf8')).call(globalThis);
}
const SIM = globalThis.RADAR_SIM;
const LEVELS = globalThis.RADAR_LEVELS;

const sim = new SIM.Sim(LEVELS[1], {});
sim.running = true;
sim.setThreshold(2.5);

let lastSweep = 0, marked = false, lastMarkSweep = -1, guard = 0;
const log = [];
while (guard++ < 300000 && !sim.raid().exited && sim.t < 420) {
  sim.step(0.05);
  if (sim.sweepIdx !== lastSweep) {
    lastSweep = sim.sweepIdx;
    /* 刚结束的那扫（sweepIdx-1）情况 */
    const raid = sim.raid();
    const tr = sim.tracks.filter(t => t.entId === 'E1')[0];
    const freshRaid = sim.blips.filter(b => b.kind === 'target' && b.entId === 'E1' && b.born === sim.sweepIdx - 1);
    const r = Math.sqrt(raid.x * raid.x + raid.y * raid.y);
    log.push('sw' + String(sim.sweepIdx - 1).padStart(2) +
      ' r=' + r.toFixed(0) +
      ' blip=' + (freshRaid.length ? 'Y' : '-') +
      ' tr=' + (tr ? (tr.state + ' miss' + tr.miss + ' corr' + tr.corrN) : '--'));
    if (!marked) {
      const b = sim.blips.filter(b => b.kind === 'target' && b.entId === 'E1' &&
        sim.sweepIdx - b.born <= 2).slice(-1)[0];
      if (b) { sim.tryMark(b.x, b.y); marked = true; lastMarkSweep = sim.sweepIdx; }
    }
  }
}
console.log(log.join('\n'));
console.log('final: corr=' + sim.coverageNow().corr + '/' + sim.coverageNow().in +
  ' t=' + sim.t.toFixed(0) + ' tracks=' + sim.tracks.map(t => t.id + ':' + t.state).join(','));
