/* ============================================================================
 * 雷达哨兵 · 防空探测实验室 2D —— 操作台装配
 * app.js：把 sim 接到示波管、旋钮、航迹表、胶片记录器上。
 *
 * 一条值班流程：波束自转 → 屏上出回波 → 操作员调门限 → 点回波起批
 * → 右栏判性 → 底栏胶片每扫留一格，可拖回去看。
 * ========================================================================== */
(function (root) {
  'use strict';

  var C = root.RADAR_CORE;
  var $ = C.$, clamp = C.clamp, esc = C.esc;

  function wrap180(a) { return ((a + 180) % 360 + 360) % 360 - 180; }

  var LEVELS = root.RADAR_LEVELS;
  var Sim = root.RADAR_SIM.Sim;
  var Scope = root.RADAR_SCOPE;

  var S = {
    lv: 0,
    sim: null,
    scope: null,
    frozen: null,        /* 正在回放的快照（null = 实时） */
    hover: null,         /* 画布内鼠标位置（CSS px） */
    hit: null,           /* 鼠标下的可起批回波 */
    sel: null,           /* 攻击关：选中的航迹 id（指挥仪交火对象） */
    aim: null,           /* 攻击关：装定的瞄准点（世界坐标） */
    beamBaseAz: 0,       /* 导弹关：锁定时天线的方位 —— 手轮指针的零点 */
    last: 0,
    hudAt: 0,
    trackSig: '',
    logSig: '',
    endShown: false,
    knobRender: null,
    faSeen: 0,
    faWarnUntil: 0,
    brt: 6
  };

  var el = {};

  /* ---------------------------------------------------------------- 启动 */

  function boot() {
    el.canvas = $('scope');
    el.track = $('film-track');
    el.toast = $('toast');
    el.filmLabel = $('film-label');
    el.trkList = $('trk-list');
    el.trkEmpty = $('trk-empty');
    el.needle = $('dial-needle');
    el.tube = $('tube');
    el.asc = $('ascope');
    el.ascPeak = $('asc-peak');
    el.ascRng = $('asc-rng');
    el.ascCtx = el.asc ? el.asc.getContext('2d') : null;

    var bad = root.RADAR_LEVELS_VALIDATE ? root.RADAR_LEVELS_VALIDATE() : [];
    if (bad.length) console.warn('[radar] 关卡数据有问题：', bad);

    S.scope = new Scope(el.canvas);
    fitScale();
    /* 字号调大时（--fs > 1.25）给版面加一个标记：航迹行改成两行排，别硬挤 */
    try {
      var fsq = parseFloat(getComputedStyle(root.document.documentElement).getPropertyValue('--fs')) || 1;
      if (fsq > 1.25) root.document.body.classList.add('big-text');
    } catch (e) {}
    root.addEventListener('resize', fitScale, { passive: true });
    setupKnob();
    setupBrightness();
    bind();
    /* ?lv=N 直接落到第 N 关 —— 截图/预览用 */
    var lvQ = /[?&]lv=(\d+)/.exec(root.location.search);
    loadLevel(lvQ ? Math.min(+lvQ[1], LEVELS.length - 1) : 0, true);
    requestAnimationFrame(tick);
    /* #skipguide：截图/预览用，直接跳过上手层（开篇一并跳过） */
    if (root.location.hash === '#skipguide') {
      try { root.localStorage.setItem(GUIDE_KEY, '1'); } catch (e) {}
      try { root.localStorage.setItem(U2_KEY, '1'); } catch (e) {}
    }
    if (!u2Seen()) {
      /* 头一次来：先看开篇那一仗，看完接手层，手层关掉才弹简报 */
      showLayer('layer-u2');
      if (S.briefOpen) {
        S.briefOpen = false;
        hideLayer('layer-brief');
        S.briefPending = LEVELS[S.lv];
      }
    } else if (!guideSeen()) {
      showLayer('layer-guide');
      /* 头一次来：先看上手层，简报等上手层关掉再弹 */
      if (S.briefOpen) {
        S.briefOpen = false;
        hideLayer('layer-brief');
        S.briefPending = LEVELS[S.lv];
      }
    }

    /* 调试钩子：只在 ?dev=1 时挂，平时不占全局 */
    if (/[?&]dev=1\b/.test(root.location.search)) {
      root.RADAR = {
        S: S, el: el,
        closeBrief: closeBrief, openBrief: openBrief,
        draw: function () {
          S.scope.draw(S.sim, { hover: S.hover, hit: S.hit, frozen: S.frozen, sel: S.sel, aim: S.aim });
          renderAsc(S.sim, S.frozen);
        },
        /* 无头截图里 requestAnimationFrame 不一定跑得起来，手动刷一遍面板 */
        sync: function () {
          updateHud(); renderTracks(); renderGun(S.sim, S.frozen || null); syncWingLamps(); renderAsc(S.sim, S.frozen);
        },
        /* 截图脚本用：按 30Hz 把模拟推进 secs 秒，顺带清改跟队列 */
        advance: function (secs) {
          var dt = 1 / 30, n = Math.max(0, Math.round(secs / dt));
          for (var i = 0; i < n; i++) { S.sim.step(dt); drainReassoc(); }
        },
        /* 截图脚本用：挨个试屏上的回波，第一个起得上的就起批 */
        markBlip: function () {
          var list = S.sim.blips, i, r;
          for (i = 0; i < list.length; i++) {
            r = S.sim.tryMark(list[i].x, list[i].y);
            if (r && r.ok) return r.track.id;
          }
          return null;
        },
        lastWhy: function () {
          var l = S.sim.blips[0];
          return l ? S.sim.tryMark(l.x, l.y).why : 'empty';
        },
        judge: function (id, cls) { return S.sim.classify(id, cls); },
        /* 导弹关截图/调试：锁定第一条（或指定）航迹 */
        lock: function (id) {
          var tr = S.sim.tracks.filter(function (t) {
            return id ? t.id === id : (t.cls === 'foe' || t.state === 'live');
          })[0];
          if (!tr) return 'notrack';
          S.sel = tr.id;
          var r = S.sim.lockOn(tr);
          if (r.ok) { S.beamBaseAz = S.sim.lock.az; updateHud(); return tr.id; }
          return r.why;
        },
        /* 截图用：把天线拧到目标真方位上 */
        aim: function () {
          if (!S.sim.lock) return 'nolock';
          var tr = S.sim.tracks.filter(function (t) { return t.id === S.sim.lock.id; })[0];
          var e = tr && S.sim.entityOf(tr.entId);
          if (!e) return 'noent';
          var az = ((Math.atan2(e.x, e.y) * 180 / Math.PI) % 360 + 360) % 360;
          var d = ((az - S.sim.lock.az + 540) % 360) - 180;
          S.sim.turnBeam(d);
          return S.sim.lock.az;
        },
        beam: function (deg) { turnBeam(deg); return S.sim.lock ? S.sim.lock.az : null; },
        fire: function () {
          fireGun();
          var w = S.sim.weapon;
          return w ? { shots: w.shots.length, last: w.last } : null;
        },
        ticks: function (n) {   /* 推进 n 个 1/30 秒，顺带刷面板 */
          for (var i = 0; i < n; i++) { S.sim.step(1 / 30); }
          updateHud(); renderTracks();
          return S.sim.t;
        }
      };
      /* ?t=N：截图用，开场直接推进 N sim 秒再画一帧（无头浏览器里 rAF 未必跑） */
      var tQ = /[?&]t=(\d+)/.exec(root.location.search);
      if (tQ) {
        root.RADAR.advance(+tQ[1]);
        root.RADAR.sync();
        root.RADAR.draw();
      }
    }
  }

  /* 整机按设计尺寸 1700×980 等比缩放到窗口里；手机上退回流式排版 */
  function fitScale() {
    var W = 1700 + 28, H = 980 + 28;
    var k = Math.min(1.45, root.innerWidth / W, root.innerHeight / H);
    if (root.innerWidth <= 980) k = 1;
    root.document.documentElement.style.setProperty('--k', k.toFixed(4));
  }

  /* ---------------------------------------------------------------- 关卡 */

  function loadLevel(i, quiet) {
    var lv = LEVELS[i];
    if (!lv) return;
    S.lv = i;
    S.endShown = false;
    S.frozen = null;
    S.trackSig = '';
    S.logSig = '';
    S.sel = null;
    S.aim = null;
    S.beamBaseAz = 0;
    S.fireSig = '';

    var sim = new Sim(lv);
    sim.onSnapshot = onSnapshot;
    S.sim = sim;

    S.scope.setRange(lv.rangeKm);

    /* 顶栏 / 面板标签 */
    $('lv-no').textContent = lv.code;
    $('lv-title').textContent = lv.title;
    $('lv-goal').textContent = lv.goal;
    $('bz-rng').textContent = '量程 ' + lv.rangeKm + ' 公里';
    $('bz-mode').textContent = '慢扫 · ' + Math.round(600 / (360 / lv.sweepRate)) / 10 + ' 圈/分';
    $('od-rng').textContent = String(lv.rangeKm);

    /* 上手层的第 4 条只对炮关显示 */
    var gunLv = !!lv.weapon;
    var st4 = $('guide-step4');
    var gh = $('guide-h');
    if (st4) st4.hidden = !gunLv;
    if (gh) gh.textContent = gunLv ? '三件事，再加一条' : '就三件事';

    Array.prototype.forEach.call(document.querySelectorAll('#lvl-tabs .lv-key'), function (b) {
      var on = +b.getAttribute('data-lv') === i;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    /* 胶片清空 */
    el.track.innerHTML = '';
    el.track.scrollLeft = 0;
    el.filmLabel.textContent = '实时 · 第 000 圈';

    /* 面板 */
    el.trkList.innerHTML = '';
    el.trkEmpty.hidden = false;
    if (S.knobRender) S.knobRender();

    /* 攻击关：右栏多一块指挥仪，读数面板收成一行键 */
    var rack = document.querySelector('.rack');
    if (rack) rack.classList.toggle('is-gun', !!lv.weapon);
    var gunMod = $('mod-gun');
    if (gunMod) gunMod.hidden = !lv.weapon;
    resetFireWing(lv);

    /* 自由演练：脚下多一条演练台 */
    if (document.body) document.body.classList.toggle('is-free', !!lv.free);
    var sb = $('sandbox');
    if (sb) sb.hidden = !lv.free;

    hideLayer('layer-end');
    /* 任务简报：先讲这一关要干什么，关了简报波束才转 */
    var skipB = skipBrief();
    sim.running = !!skipB;
    sim.say('波束启动 · ' + lv.code + ' ' + lv.title, 'ok');
    setRunLabel(!!skipB);
    if (!skipB) {
      if ($('layer-guide') && !$('layer-guide').hidden) S.briefPending = lv;
      else openBrief(lv);
    }
    S.faSeen = 0;
    S.faWarnUntil = 0;

    if (!quiet) toast(lv.code + ' · ' + lv.title);
    S.last = 0;
  }

  /* 换关：击发台跟着这一关「有没有炮」复位 */
  function resetFireWing(lv) {
    var hasGun = !!lv.weapon;
    var wing = $('wing-fire');
    if (wing) wing.classList.toggle('is-idle', !hasGun);
    if (root.document.body) root.document.body.classList.toggle('has-gun', hasGun);
    setLamp('ch-lock', false);
    setLamp('ch-solv', false);
    setLamp('ch-arm', false);
    var btn = $('btn-fire');
    if (btn) {
      btn.disabled = true;
      btn.classList.remove('is-armed', 'is-press');
    }
    var hint = $('fire-hint');
    if (hint) hint.textContent = hasGun ? '先判敌' : '本机不带炮位';
    var state = $('fire-state');
    if (state) {
      state.textContent = hasGun ? '击发：等航迹判敌' : '击发：本关没有炮位';
      state.classList.remove('is-hot');
    }
    var fr = $('fire-reload');
    if (fr) fr.style.width = '0%';
    S.shownSpent = -1;
    renderFeed(hasGun ? lv.weapon.ammo : 0, hasGun ? lv.weapon.ammo : 0, hasGun);
    var note = $('fire-note');
    if (note) note.innerHTML = hasGun ? '判敌 → 压钮<br>四发弹位' : '本机<br>未装炮位';
    syncWingLamps();
  }

  /* ---------------------------------------------------------------- 回波指示器（A 型显示器） */

  var asc = { n: 200, bins: null, sig: null, W: 0, H: 0, peak: '', rng: '' };

  function angDiff(a, b) {
    return ((a - b) % 360 + 540) % 360 - 180;
  }

  function ascResize() {
    var o = el.asc;
    if (!o) return false;
    var w = o.clientWidth, h = o.clientHeight;
    if (!w || !h) return false;
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    var ww = Math.round(w * dpr), hh = Math.round(h * dpr);
    if (o.width !== ww) o.width = ww;
    if (o.height !== hh) o.height = hh;
    asc.W = ww; asc.H = hh; asc.dpr = dpr;
    return true;
  }

  /* 只画「波束此刻正在扫到的那一小段方位」上的回波 —— 这就是 A 型显示器的脾气：
     屏上是一条随时间（距离）起伏的幅度线，波束转到目标上才鼓一下，转开就靠余辉慢慢落下去。
     幅度轴：−2 dB 贴底、18 dB 顶格；门限那条虚线就是「这一下会不会亮」的分界。 */
  function renderAsc(sim, snap) {
    var ctx = el.ascCtx;
    if (!ctx) return;
    ascResize();
    var dpr = asc.dpr || 1, W = (asc.W || 0) / dpr, H = (asc.H || 0) / dpr;
    if (!W || !H) return;

    var n = asc.n, rangeKm = (snap && snap.rangeKm) || sim.rangeKm || 40;
    var beam = snap ? snap.beamAz : sim.beamAz;
    var thr = (snap && snap.thr != null) ? snap.thr : sim.threshold;
    var list = snap ? snap.blips : sim.blips;
    var bins = asc.bins, sig = asc.sig;
    if (!bins || bins.length !== n) bins = asc.bins = new Float32Array(n);
    if (!sig || sig.length !== n) sig = asc.sig = new Float32Array(n);

    var d, i, b, t, bin;
    if (snap) {
      bins.fill(0); sig.fill(0);   /* 回放：按那一圈的快照重画，不做余辉累加 */
    } else {
      for (d = 0; d < n; d++) { bins[d] *= .93; sig[d] *= .93; }
    }

    for (i = 0; i < list.length; i++) {
      b = list[i];
      if (b.snr == null || b.az == null) continue;
      if (Math.abs(angDiff(b.az, beam)) > 2.5) continue;
      bin = Math.round((b.r / rangeKm) * (n - 1));
      if (bin < 0) bin = 0; else if (bin >= n) bin = n - 1;
      t = (b.snr + 2) / 20;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      if (t > bins[bin]) bins[bin] = t;
      if (t > sig[bin]) sig[bin] = t;
    }

    /* 接收机噪声：每帧重掷，门限压得越低，这条线抖得越高（和杂物曲线同源） */
    if (!snap) {
      var nz = (12 - thr) / 16;
      if (nz < 0) nz = 0; else if (nz > 1) nz = 1;
      nz *= .17;
      for (d = 0; d < n; d++) {
        var r = Math.random() * nz;
        if (r > bins[d]) bins[d] = r;
      }
    }

    var padL = 2, padR = 2, padT = 4, padB = 6;
    var pw = W - padL - padR, ph = H - padT - padB;
    if (pw <= 10 || ph <= 10) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    var X = function (km) { return padL + (km / rangeKm) * pw; };
    var Y = function (v) { return padT + ph - v * ph; };

    /* 距离刻度：每 10 公里一根竖线，底下标数字 */
    ctx.font = '500 7.5px "IBM Plex Mono", "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    var step = rangeKm / 4;
    for (var k = 0; k <= 4; k++) {
      var km = k * step, x = X(km);
      ctx.strokeStyle = 'rgba(150,220,160,.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + .5, padT);
      ctx.lineTo(Math.round(x) + .5, padT + ph);
      ctx.stroke();
      ctx.fillStyle = 'rgba(170,230,180,.55)';
      ctx.fillText(String(Math.round(km)), Math.min(W - 6, Math.max(6, x)), padT + ph + 1);
    }

    /* 基线 */
    ctx.strokeStyle = 'rgba(150,220,160,.42)';
    ctx.beginPath();
    ctx.moveTo(padL, padT + ph + .5);
    ctx.lineTo(padL + pw, padT + ph + .5);
    ctx.stroke();

    /* 门限虚线 */
    var ty = Y(Math.max(0, Math.min(1, (thr + 2) / 20)));
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(232,180,120,.5)';
    ctx.beginPath();
    ctx.moveTo(padL, Math.round(ty) + .5);
    ctx.lineTo(padL + pw, Math.round(ty) + .5);
    ctx.stroke();
    ctx.restore();

    /* 回波：一条被噪声顶得发抖的细线 —— 真机 A 型显示器只画这一条轨迹。
       过门限的那一段再补一层更亮的描边，不做粗块。 */
    var colX = function (jj) { return padL + (jj / (n - 1)) * pw; };
    var colY = function (v) { return padT + ph - v * ph; };

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    /* 底迹：整条轨迹，暗一点 */
    ctx.beginPath();
    ctx.moveTo(colX(0), colY(bins[0]));
    for (i = 1; i < n; i++) ctx.lineTo(colX(i), colY(bins[i]));
    ctx.strokeStyle = 'rgba(118,196,138,.5)';
    ctx.lineWidth = .9;
    ctx.shadowColor = 'rgba(110,200,130,.35)';
    ctx.shadowBlur = 2;
    ctx.stroke();

    /* 过门限的连续段：细亮描边 + 光晕 */
    ctx.strokeStyle = 'rgba(190,255,205,.95)';
    ctx.lineWidth = 1.1;
    ctx.shadowColor = 'rgba(130,255,170,.85)';
    ctx.shadowBlur = 5;
    var run = false;
    ctx.beginPath();
    for (i = 0; i < n; i++) {
      if ((bins[i] * 20 - 2) >= thr) {
        if (!run) { ctx.moveTo(colX(i), colY(bins[i])); run = true; }
        else ctx.lineTo(colX(i), colY(bins[i]));
      } else if (run) {
        ctx.lineTo(colX(i - 1), colY(bins[i - 1]));
        ctx.stroke();
        ctx.beginPath();
        run = false;
      }
    }
    if (run) { ctx.lineTo(colX(n - 1), colY(bins[n - 1])); ctx.stroke(); }
    ctx.restore();

    /* 读数取「信号」那道迹，不把噪声算成峰值 */
    var peakV = 0, peakI = -1;
    for (i = 0; i < n; i++) { if (sig[i] > peakV) { peakV = sig[i]; peakI = i; } }

    /* 读数：峰值 dB 与它落在哪个距离上 */
    var pk = peakV > .02 ? (peakV * 20 - 2) : null;
    var pr = peakI >= 0 ? (peakI / (n - 1)) * rangeKm : null;
    var pkTxt = pk == null ? '—' : pk.toFixed(1);
    var rgTxt = pr == null ? '—' : pr.toFixed(1) + ' 公里';
    if (pkTxt !== asc.peak && el.ascPeak) { el.ascPeak.textContent = pkTxt; asc.peak = pkTxt; }
    if (rgTxt !== asc.rng && el.ascRng) { el.ascRng.textContent = rgTxt; asc.rng = rgTxt; }
  }

  /* ---------------------------------------------------------------- 主循环 */

  function tick(now) {
    var dt = S.last ? Math.min(70, now - S.last) : 16;
    S.last = now;

    if (S.sim.running && !S.sim.over && !S.frozen) S.sim.step(dt / 1000);
    drainReassoc();

    S.scope.draw(S.sim, { frozen: S.frozen, hover: S.hover, hit: S.hit, sel: S.sel, aim: S.aim });
    renderAsc(S.sim, S.frozen);

    var az = S.frozen ? S.frozen.beamAz : S.sim.beamAz;
    if (el.needle) el.needle.style.transform = 'rotate(' + az.toFixed(1) + 'deg)';

    S.hudTick = (S.hudTick || 0) + 1;
    if (S.hudTick % 6 === 1) updateHud();
    requestAnimationFrame(tick);
  }

  function updateHud() {
    var sim = S.sim, snap = S.frozen;
    /* 回放时读数跟着那一圈的快照走，别拿实时数字冒充历史 */
    var cov = snap ? snap.stats.coverage : sim.coverageNow();
    /* 还没相关过任何一圈时别拿 0% 吓人 —— 显示"—"表示"还没开始算" */
    var pct = (cov && cov.in > 2 && cov.corr > 0) ? Math.round((cov.ratio || 0) * 100) : -1;
    $('m-cov').textContent = pct < 0 ? '—' : pct + '%';
    $('m-cov-bar').style.width = (pct < 0 ? 0 : pct) + '%';
    var gcv = $('gun-cov');
    if (gcv) gcv.textContent = pct < 0 ? '—' : pct + '%';
    $('m-fa').textContent = snap ? snap.stats.fa : sim.stats.fa;
    $('m-tracks').textContent = (snap ? snap.tracks : sim.tracks).filter(function (t) {
      return t.state !== 'false';
    }).length;
    /* 攻击关的读数格：击落 / 漏放 / 用弹，跟面板上的战绩同一份数 */
    var wst = sim.weaponStats();
    if (wst) {
      $('w-kills').textContent = wst.kills;
      $('w-leaked').textContent = wst.leaked;
      $('w-fired').textContent = wst.fired;
    }
    $('m-sweep').textContent = ('00' + ((snap ? snap.k : sim.sweepIdx) % 1000)).slice(-3);
    $('m-clock-o').textContent = mmss(snap ? snap.t : sim.t);
    $('m-thr-o').textContent = (snap && snap.thr != null ? snap.thr : sim.avgThreshold()).toFixed(1);

    var thrNow = (snap && snap.thr != null) ? snap.thr : sim.threshold;
    renderThr(sim, thrNow, !!snap);

    /* 指示灯 */
    if (!snap && sim.stats.fa > S.faSeen) { S.faSeen = sim.stats.fa; S.faWarnUntil = performance.now() + 2600; }
    setLamp('lamp-pw', !sim.over);
    setLamp('lamp-emit', sim.running && !sim.over && !snap);
    setLamp('lamp-lock', (snap ? snap.tracks : sim.tracks).some(function (t) {
      return t.state !== 'false' && t.cls === 'foe';
    }));
    setLamp('lamp-warn', performance.now() < S.faWarnUntil);

    var sig = (snap ? snap.k : 'live') + '|' + (snap ? snap.tracks : sim.tracks).map(function (t) {
      return t.id + t.cls + t.state + t.miss;
    }).join('|');
    if (sig !== S.trackSig) { S.trackSig = sig; renderTracks(); }

    var top = sim.log[0];
    var lsig = top ? (top.text + '#' + sim.log.length) : '';
    if (lsig !== S.logSig) {
      S.logSig = lsig;
      if (top) $('tk-text').textContent = top.text;
    }

    if (!S.frozen) el.filmLabel.textContent = '实时 · 第 ' + pad3(sim.sweepIdx) + ' 圈';

    /* 发射机电压表：机器转着针就在抖，停了才落回零位 */
    var vm = $('vm-needle');
    if (vm) {
      var vv = (sim.running && !sim.over) ? 6.1 + Math.sin((sim.t || 0) * 1.9) * 0.26 : 0.4;
      vm.style.setProperty('--v', vv.toFixed(2));
    }

    renderGun(sim, snap);

    /* 选中的航迹结束（击落/丢失/撤销）后把交火目标交给下一条活着的敌迹，
       否则操作员盯着一条死航迹等炮 —— 指挥部不会这么干 */
    if (!snap && S.sel) {
      var selTr = sim.tracks.filter(function (t) { return t.id === S.sel; })[0];
      if (!selTr || selTr.state !== 'live') {
        var next = sim.tracks.filter(function (t) {
          return t.state === 'live' && t.cls === 'foe';
        })[0];
        S.sel = next ? next.id : null;
        S.trackSig = '';
      }
    }
  }

  /* ---------------------------------------------------------------- 指挥仪 */

  function selectedTrack(sim, snap) {
    var src = snap ? snap.tracks : sim.tracks;
    var hit = null;
    src.forEach(function (tr) { if (tr.id === S.sel) hit = tr; });
    return hit;
  }

  /* 画布像素 → 世界坐标（km）。和 pickAt 用同一套缩放，不另起一套换算。 */
  function pxToWorld(mx, my) {
    var sc = S.scope;
    var dx = mx - sc.cx, dy = sc.cy - my;
    var km = Math.sqrt(dx * dx + dy * dy) / sc.R * sc.rangeKm;
    var az = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
    return { x: Math.sin(az * Math.PI / 180) * km, y: Math.cos(az * Math.PI / 180) * km, az: az, r: km };
  }

  function renderGun(sim, snap) {
    var w = sim.level ? sim.level.weapon : null;
    if (!w) return;
    var st = snap && snap.w ? snap.w : sim.weapon;
    var ws = sim.weaponStats();
    var tr = selectedTrack(sim, snap);

    var tgtEl = $('gun-tgt');
    if (tgtEl) {
      if (tr) {
        tgtEl.textContent = tr.id + (tr.cls === 'foe' ? ' · 敌' : (tr.cls === 'friend' ? ' · 友' : ' · 不明'));
        tgtEl.classList.remove('is-none');
      } else {
        tgtEl.textContent = '未选（点航迹行）';
        tgtEl.classList.add('is-none');
      }
    }

    /* 数据行：优先用航迹外推（屏上读数就是指挥仪解算的那份） */
    var rng = null, spd = null, lead = null;
    if (tr) {
      var vx = tr.vx || 0, vy = tr.vy || 0;
      spd = Math.sqrt(vx * vx + vy * vy);
      rng = Math.sqrt(tr.x * tr.x + tr.y * tr.y);
      lead = spd * w.tFlight;
    }
    $('gun-r').textContent = rng == null ? '—' : rng.toFixed(1) + ' 公里';
    $('gun-v').textContent = spd == null || spd < 0.001 ? '—' : (spd * 1000).toFixed(0) + ' 米/秒';
    $('gun-lead').textContent = lead == null || lead < 0.01 ? '—' : lead.toFixed(2) + ' 公里';
    $('gun-tf').textContent = w.tFlight.toFixed(1) + ' 秒';

    /* 弹量与装填 */
    var dots = $('gun-ammo');
    if (dots) {
      var html = '';
      for (var i = 0; i < ws.ammo0; i++) html += '<i class="' + (i >= ws.ammo ? 'spent' : '') + '"></i>';
      if (dots.innerHTML !== html) dots.innerHTML = html;
    }
    var pr = w.reload > 0 ? 1 - (ws.reloading / w.reload) : 1;
    pr = Math.max(0, Math.min(1, pr));
    var rb = $('gun-reload');
    if (rb) rb.style.width = (pr * 100).toFixed(1) + '%';

    /* 击发台：弹位键与机械余弹窗跟弹量走 */
    renderFeed(ws.ammo, ws.ammo0, true);
    var fr = $('fire-reload');
    if (fr) {
      fr.style.width = (pr * 100).toFixed(1) + '%';
      var fbar = fr.parentNode;
      if (fbar) fbar.classList.toggle('is-loading', ws.reloading > 0);
    }

    /* 开炮链三灯：跟踪 → 诸元 → 授权（导弹关是 锁定 → 照射 → 授权） */
    var gateAll = sim.gunReady(snap ? null : tr);
    var linked = !!tr && tr.state === 'live';
    var solved = linked && gateAll.why !== 'nosol';
    var armed = !!gateAll.ok;
    if (w && w.kind === 'sam') {
      var onLockNow = !!sim.lock && !!tr && sim.lock.id === tr.id;
      var heldNow2 = onLockNow && sim.lock.err != null && Math.abs(sim.lock.err) <= (w.beamWidth || 4);
      linked = onLockNow;
      solved = heldNow2;
    }
    setLamp('ch-lock', linked);
    setLamp('ch-solv', solved);
    setLamp('ch-arm', armed);

    /* 开炮键：能打就亮，不能打就说清楚为什么 */
    var btn = $('btn-fire');
    var hint = $('fire-hint');
    if (btn) {
      var gate = sim.gunReady(snap ? null : sim.tracks.filter(function (t) { return t.id === S.sel; })[0]);
      var frozen = !!snap;
      btn.disabled = frozen || !gate.ok;
      btn.classList.toggle('is-armed', !btn.disabled);
      var why = frozen ? '回放模式' :
        gate.why === 'noweapon' ? '本关没有炮' :
          gate.why === 'noselect' ? '先点一条航迹' :
            gate.why === 'gone' ? '航迹已结束' :
                gate.why === 'notfoe' ? '未判敌不能开火' :
                  gate.why === 'nosol' ? '诸元未解出（再等两扫）' :
                    gate.why === 'nolock' ? '先锁定目标（L 键）' :
                      gate.why === 'busy' ? '制导通道占满' :
                        gate.why === 'tooclose' ? '目标压进近界，引信解不开' :
                  gate.why === 'noammo' ? '弹尽' :
                  gate.why === 'reload' ? '装填 ' + Math.max(0, gate.left).toFixed(1) + ' 秒' :
                    gate.why === 'outrange' ? '包线外 ' + gate.d.toFixed(1) + ' 公里' :
                      '待命';
      if (hint && hint.textContent !== why) hint.textContent = why;

      var stateEl = $('fire-state');
      if (stateEl) {
        var stTxt = (w && w.kind === 'sam' ? '发射：' : '击发：') + why;
        if (stateEl.textContent !== stTxt) stateEl.textContent = stTxt;
        stateEl.classList.toggle('is-hot', !btn.disabled);
      }
    }

    $('gun-kills').textContent = ws.kills;
    $('gun-fired').textContent = ws.fired;
    $('gun-leaked').textContent = ws.leaked;
    $('gun-fa').textContent = snap ? snap.stats.fa : sim.stats.fa;

    /* 射效灯板：弹丸一律不上屏，飞行中数秒，落点见分晓 */
    var gFly = $('gh-fly'), gHit = $('gh-hit'), gMiss = $('gh-miss'), gTxt = $('gun-hit');
    if (st && gFly && gHit && gMiss && gTxt) {
      var baseT = snap ? snap.t : sim.t;
      var flyLeft = null, flew = 0;
      (st.shots || []).forEach(function (s) {
        var left = (s.t0 + s.tf) - baseT;
        if (left > 0) { flew++; if (flyLeft === null || left < flyLeft) flyLeft = left; }
      });
      var lastR = st.last || null;
      var setL = function (el, k) { el.className = 'gun-lamp' + (k ? ' ' + k : ''); };
      var isSamLamp = !!w && w.kind === 'sam';
      var tcls = 'guns-t', txt;
      if (flew > 0) {
        setL(gFly, 'wait'); setL(gHit, ''); setL(gMiss, '');
        txt = (isSamLamp ? '导弹在飞 · ' + Math.ceil(Math.max(0, flyLeft)) + ' 秒后交会'
          : '弹丸飞行 · 还剩 ' + Math.max(0, flyLeft).toFixed(1) + ' 秒');
        tcls = 'guns-t wait';
      } else if (lastR) {
        setL(gFly, '');
        if (lastR.hit) {
          setL(gHit, 'on'); setL(gMiss, '');
          txt = (lastR.id ? lastR.id + ' 击落' : '击落') + ' · ' +
            (lastR.dist != null && lastR.dist < 0.05 ? '直击' :
              '末段偏差 ' + (lastR.dist != null ? lastR.dist.toFixed(2) : '—') + ' 公里');
          tcls = 'guns-t hit';
        } else {
          setL(gHit, ''); setL(gMiss, 'bad');
          txt = lastR.why === 'lost' ? '制导中断 —— 目标飞出了照射扇区'
            : '未中 · 末段偏差 ' + (lastR.dist != null ? lastR.dist.toFixed(2) : '—') + ' 公里';
          tcls = 'guns-t bad';
        }
      } else {
        setL(gFly, ''); setL(gHit, ''); setL(gMiss, '');
        txt = isSamLamp ? '待发射 · 锁定后屏上出扇区'
          : '待击发 · 每发飞行 ' + w.tFlight.toFixed(0) + ' 秒';
      }
      if (gTxt.className !== tcls) gTxt.className = tcls;
      if (gTxt.textContent !== txt) gTxt.textContent = txt;
    }

    /* ---------------------------------------------------------------- 导弹那一路
       锁定、照射方位、偏差、通道、丢照 —— 全在面板上，屏面只留扇区和锁定框。 */
    var samBox = $('mod-sam');
    if (samBox) {
      var isSam = !!w && w.kind === 'sam';
      samBox.hidden = !isSam;
      if (isSam) {
        var sam = snap ? ((snap.w && snap.w.sam) || null) : {
          lockId: sim.lock ? sim.lock.id : null,
          az: sim.lock ? sim.lock.az : null,
          err: sim.lock ? sim.lock.err : null,
          lost: sim.samStats ? sim.samStats.lostT : 0,
          hold: sim.samStats ? sim.samStats.hold : 0
        };
        var onLock = !!sam && sam.lockId != null;
        var bw = w.beamWidth || 4;

        var lk = $('sam-lock');
        if (lk) {
          var lkTxt = onLock ? sam.lockId : '未锁';
          if (lk.textContent !== lkTxt) lk.textContent = lkTxt;
          lk.className = 'sam-v' + (onLock ? ' is-on' : '');
        }
        var azEl = $('sam-az');
        if (azEl) azEl.textContent = onLock && sam.az != null ? ('00' + (Math.round(sam.az) % 360)).slice(-3) + '°' : '—';
        var errEl = $('sam-err');
        if (errEl) {
          var errTxt = onLock && sam.err != null
            ? (sam.err > 0 ? '+' : '') + sam.err.toFixed(1) + '°' : '—';
          if (errEl.textContent !== errTxt) errEl.textContent = errTxt;
          var heldNow = onLock && sam.err != null && Math.abs(sam.err) <= bw;
          errEl.className = 'sam-v' + (onLock ? (heldNow ? ' is-hit' : ' is-bad') : '');
        }
        var chEl = $('sam-ch');
        if (chEl) chEl.textContent = (st ? (st.shots || []).length : 0) + ' / ' + (w.channels || 1);
        var lostEl = $('sam-lost');
        if (lostEl) {
          var lostTxt = !onLock ? '—' : (sam.lost > 0.05 ? sam.lost.toFixed(1) + ' 秒' : '照住');
          if (lostEl.textContent !== lostTxt) lostEl.textContent = lostTxt;
          lostEl.className = 'sam-v' + (onLock ? (sam.lost > 0.05 ? ' is-bad' : ' is-hit') : '');
        }
        /* 手轮指针：指的就是当前照射方位（相对上一次锁定的方位） */
        var needle = $('bw-needle');
        if (needle) {
          var baseAz = S.beamBaseAz != null ? S.beamBaseAz : (sam && sam.az != null ? sam.az : 0);
          var rel = onLock && sam.az != null ? wrap180(sam.az - baseAz) : 0;
          needle.style.transform = 'rotate(' + clamp(rel, -90, 90).toFixed(1) + 'deg)';
        }
      }
    }

    /* 击发台随武器类型换装：高炮是"击发"，导弹是"发射" + 锁定键 + 照射手轮 */
    if (w) {
      var isSamW = w.kind === 'sam';
      var sf = $('sam-fire');
      if (sf) sf.hidden = !isSamW;

      var sig = isSamW ? 'sam' : 'gun';
      if (document.body.classList.contains('is-sam') !== isSamW) {
        document.body.classList.toggle('is-sam', isSamW);
      }
      if (S.kindSig !== sig) {
        S.kindSig = sig;
        var mt = document.querySelector('#btn-fire .mush-t');
        if (mt) mt.textContent = isSamW ? '发射' : '击发';
        var wl = document.querySelector('#wing-fire .wing-h span');
        if (wl) wl.textContent = isSamW ? '发射' : '击发';
        var wru = document.querySelector('#wing-fire .wing-h i');
        if (wru) wru.textContent = isSamW ? 'ПУСК' : 'ОГОНЬ';
        var chl = $('ch-lock') && $('ch-lock').querySelector('span');
        var chs = $('ch-solv') && $('ch-solv').querySelector('span');
        var cha = $('ch-arm') && $('ch-arm').querySelector('span');
        if (chl) chl.textContent = isSamW ? '锁定' : '跟踪';
        if (chs) chs.textContent = isSamW ? '照射' : '诸元';
        if (cha) cha.textContent = '授权';
        var gh = $('mod-gun-h');
        if (gh) gh.innerHTML = isSamW
          ? '<i class="tag">03</i><span>导弹制导</span><em>锁定与照射</em>'
          : '<i class="tag">03</i><span>高炮指挥仪</span><em>解算与开炮</em>';
        var gk = $('gun-lead-k');
        if (gk) gk.textContent = isSamW ? '交会' : '提前量';
        var tab = $('shtab');
        if (tab) {
          tab.innerHTML = isSamW
            ? '<div><dt>弹种</dt><dd>指令制导导弹</dd></div>' +
              '<div><dt>射程</dt><dd>' + w.rangeKm + ' 公里</dd></div>' +
              '<div><dt>迎头</dt><dd>' + (w.headOnKm || w.rangeKm) + ' 公里</dd></div>' +
              '<div><dt>近界</dt><dd>' + w.nearKm + ' 公里</dd></div>' +
              '<div><dt>通道</dt><dd>' + (w.channels || 1) + ' 条</dd></div>' +
              '<div><dt>战斗部</dt><dd>' + (w.blastKm * 1000).toFixed(0) + ' 米</dd></div>'
            : '<div><dt>弹种</dt><dd>曳光杀伤榴弹</dd></div>' +
              '<div><dt>引信</dt><dd>触发</dd></div>' +
              '<div><dt>初速</dt><dd>1000 米/秒</dd></div>' +
              '<div><dt>射高</dt><dd>≤ 4000 米</dd></div>' +
              '<div><dt>射界</dt><dd>0–85°</dd></div>' +
              '<div><dt>弹重</dt><dd>0.9 公斤</dd></div>';
        }
      }
      var lkId = $('lk-id');
      if (lkId && isSamW) {
        var lid = S.sim.lock ? S.sim.lock.id : (snap && snap.w && snap.w.sam ? snap.w.sam.lockId : null);
        var lx = lid ? lid : '未锁';
        if (lkId.textContent !== lx) lkId.textContent = lx;
        var lb = $('btn-lock');
        if (lb) lb.classList.toggle('is-on', !!lid);
      }
    }
  }

  /* 开炮：瞄准点 = 上一次点在屏上的位置；没有就给提前点（教学关兜底） */
  function fireGun() {
    var sim = S.sim;
    if (!sim.weapon || S.frozen || sim.over) return;
    var b = $('btn-fire');
    if (b) {
      b.classList.add('is-press');
      setTimeout(function () { b.classList.remove('is-press'); }, 130);
    }
    var tr = sim.tracks.filter(function (t) { return t.id === S.sel; })[0];
    var gate = sim.gunReady(tr);
    if (!gate.ok) { toast(fireWhyText(gate)); return; }
    if (sim.weapon.kind === 'sam') {
      /* 导弹不用在屏上点提前点：制导自己解交会，人只负责咬住和照住 */
      var rs = sim.fire(tr, 0, 0);
      if (rs.ok) toast('发射 —— 预计 ' + sim.weapon.tFlight.toFixed(0) + ' 秒后交会，照住别丢');
      else toast(fireWhyText(rs));
      return;
    }
    var aim = S.aim;
    if (!aim && tr) {
      var lp = sim.leadOf(tr);
      if (lp.spd > 0.001) aim = { x: lp.x, y: lp.y };
    }
    if (!aim) { toast('先在屏上点一个瞄准点'); return; }
    var res = sim.fire(tr, aim.x, aim.y);
    if (res.ok) {
      toast('开火 —— ' + (sim.weapon.tFlight.toFixed(0)) + ' 秒后弹着');
      S.aim = null;
    } else {
      toast(fireWhyText(res));
    }
  }

  function fireWhyText(g) {
    return g.why === 'notfoe' ? '没判敌不能开火 —— 先到航迹表判性'
      : g.why === 'noselect' ? '先点一条航迹选中它'
        : g.why === 'nosol' ? '诸元还没解出来 —— 等它再相关两扫'
          : g.why === 'outrange' ? '目标还在炮火界外 ' + g.d.toFixed(1) + ' 公里'
          : g.why === 'reload' ? '装填中，还剩 ' + Math.max(0, g.left).toFixed(1) + ' 秒'
            : g.why === 'noammo' ? '弹尽'
              : g.why === 'farmiss' ? '瞄得太远了，炮弹够不着'
                : '现在还打不了';
  }

  /* 锁定 / 解锁：导弹关的第一下 —— 锁的是航迹，屏上那条扇区就是从这条航迹外推出来的 */
  function toggleLock() {
    var sim = S.sim;
    if (!sim || !sim.weapon || sim.weapon.kind !== 'sam' || S.frozen || sim.over) return;
    if (sim.lock) { sim.unlock(); toast('解除锁定'); return; }
    var tr = sim.tracks.filter(function (t) { return t.id === S.sel; })[0];
    if (!tr) { toast('先点一条航迹，再锁定'); return; }
    var res = sim.lockOn(tr);
    if (res.ok) {
      S.beamBaseAz = sim.lock ? sim.lock.az : 0;
      if (!res.already) {
        toast('锁定 ' + tr.id + ' —— 扇区 ±' + (sim.weapon.beamWidth || 4) + '°，把它照在扇区里');
      }
    } else {
      toast(res.why === 'nosol' ? '这条航迹速度解不出来，锁不住'
        : res.why === 'gone' ? '航迹已经结束'
          : '锁不上');
    }
  }

  /* 照射手轮：A/D 或面板两个箭头，整度拧天线 */
  function turnBeam(deg) {
    var sim = S.sim;
    if (!sim || !sim.weapon || sim.weapon.kind !== 'sam' || S.frozen || sim.over) return;
    if (!sim.lock) { toast('先锁定一条航迹，天线才有得转'); return; }
    sim.turnBeam(deg);
  }

  /* 弹位指示板：四个按钮式弹位键。打一发，那一格"咔哒"按到底、指示灯灭 —— 不做子弹造型，
     真机上这就是发火线路的弹位键，值机员看陷进去几格、灭了几盏灯就知道还剩几发。 */
  function renderFeed(ammo, ammo0, on) {
    var cnt = $('cnt'), strip = $('cnt-strip'), grid = $('mag-grid');
    if (!cnt || !strip) return;
    var max = Math.max(1, ammo0 | 0);
    var n = Math.max(0, Math.min(max, ammo | 0));
    var spent = max - n;
    var b0 = strip.firstElementChild;
    var h = b0 ? (parseFloat(getComputedStyle(b0).height) || 30) : 30;
    strip.style.transform = 'translateY(' + (-spent * h).toFixed(2) + 'px)';
    cnt.classList.toggle('is-empty', !on || n <= 0);
    cnt.setAttribute('aria-label', on ? ('余弹 ' + n + ' 发') : '本关没有炮位');
    if (!grid) return;
    var mbs = grid.querySelectorAll('.mb');
    for (var i = 0; i < mbs.length; i++) mbs[i].classList.toggle('is-spent', i < spent);
    var mag = $('mag');
    if (mag) mag.setAttribute('aria-label',
      on ? ('弹位 ' + (max - spent) + ' 格待发，余弹 ' + n + ' 发，共 ' + max + ' 格')
         : '本关没有炮位，弹位全空');
    if (spent > S.shownSpent && spent > 0) {
      var hit = mbs[Math.min(spent, mbs.length) - 1];
      if (hit) { hit.classList.remove('is-hit'); void hit.offsetWidth; hit.classList.add('is-hit'); }
    }
    S.shownSpent = spent;
  }

  function syncWingLamps() {
    function on(id) { var b = $(id); return !!b && b.classList.contains('is-on'); }
    var pwr = on('sw-pwr'), fan = on('sw-fan'), ant = on('sw-ant');
    setLamp('wl-pw', pwr);
    setLamp('wl-em', pwr && ant);
    setLamp('wl-fan', fan);
    var cw = S.sim && S.sim.running;
    var el = $('wing-rpm');
    if (el) el.textContent = cw ? '7' : '0';
  }

  /* 改跟提示：机器换跟那一下必须让人看见 —— 值班记录写一行，屏上再弹一次。
     同一秒里连着换好几下只弹最后一条，别把提示刷成走马灯。 */
  var reassocUntil = 0;
  function drainReassoc() {
    var q = S.sim && S.sim.reassoc;
    if (!q || !q.length) return;
    var e = q[q.length - 1];
    q.length = 0;
    if (S.frozen || S.sim.over) return;
    var now = performance.now();
    if (now < reassocUntil) return;
    reassocUntil = now + 2200;
    toast('航迹 ' + e.track + ' 改跟了 ' + e.to + ' —— 判性复核');
  }

  /* ---------------------------------------------------------------- 航迹表 */

  function renderTracks() {
    var sim = S.sim;
    var src = S.frozen ? S.frozen.tracks : sim.tracks;
    var list = src.slice().reverse();
    el.trkEmpty.hidden = list.length > 0;
    var html = '';

    list.forEach(function (tr) {
      var rng = Math.sqrt(tr.x * tr.x + tr.y * tr.y);
      var brg = Math.round((Math.atan2(tr.x, tr.y) * 180 / Math.PI + 360) % 360);
      var spd = Math.sqrt(tr.vx * tr.vx + tr.vy * tr.vy);
      var symCls = tr.state === 'false' ? 'false'
        : tr.state === 'killed' ? 'killed'
          : (tr.cls === 'foe' ? 'foe' : (tr.cls === 'friend' ? 'friend' : 'unk'))
            + (tr.state === 'lost' ? ' lost' : '');
      var data = tr.state === 'false'
        ? '<span class="trk-name" style="color:#d8503a">虚警</span><span class="trk-meta">已撤销</span>'
        : tr.state === 'killed'
          ? '<span class="trk-name" style="color:#e08a6a">' + esc(tr.id) + ' · 击落</span>' +
            '<span class="trk-meta">' + pad3(brg) + '&deg; ' + rng.toFixed(1) + ' 公里</span>'
          : '<span class="trk-name">' + esc(tr.id) + '</span>' +
            '<span class="trk-meta">' + pad3(brg) + '&deg; ' + rng.toFixed(1) + ' 公里</span>' +
            (spd > 0.02 ? '<span class="trk-meta">' + (spd * 1000).toFixed(0) + ' 米/秒</span>' : '');

      var dead = tr.state === 'false' || tr.state === 'killed';
      html += '<div class="trk-row' + (tr.id === S.sel ? ' is-sel' : '') + '" data-row="' + esc(tr.id) + '">' +
        '<span class="trk-id">' + pad3(list.length - list.indexOf(tr)) + '</span>' +
        '<span class="trk-sym ' + symCls + '"></span>' +
        '<span class="trk-data">' + data + '</span>' +
        '<span class="trk-cls">' +
          '<button type="button" class="cls-btn ' + (tr.cls === 'foe' && !dead ? 'on-foe' : '') +
            '" data-trk="' + esc(tr.id) + '" data-cls="foe"' +
            (dead ? ' disabled' : '') + '>敌</button>' +
          '<button type="button" class="cls-btn ' + (tr.cls === 'friend' && !dead ? 'on-friend' : '') +
            '" data-trk="' + esc(tr.id) + '" data-cls="friend"' +
            (dead ? ' disabled' : '') + '>友</button>' +
          '<button type="button" class="cls-btn ' + (tr.cls === 'unk' && !dead ? 'on-unknown' : '') +
            '" data-trk="' + esc(tr.id) + '" data-cls="unk"' +
            (dead ? ' disabled' : '') + '>?</button>' +
          '<button type="button" class="cls-btn drop" data-drop="' + esc(tr.id) + '" ' +
            'aria-label="撤销 ' + esc(tr.id) + '">&times;</button>' +
        '</span>' +
      '</div>';
    });

    el.trkList.innerHTML = html;
  }

  /* ---------------------------------------------------------------- 交互 */

  /* ---------------------------------------------------------------- 演练台（自由关） */
  var WEAPON_KITS = {
    gun: { kind: 'gun', rangeKm: 9, nearKm: 4, tFlight: 6, blastKm: 0.55, ammo: 4, reload: 5 },
    sam: {
      kind: 'sam', rangeKm: 18, headOnKm: 20, nearKm: 4,
      tFlight: 10, blastKm: 0.5, ammo: 4, reload: 6, channels: 2,
      beamWidth: 5, breakTime: 3, slew: 6, speed: 0.5
    }
  };

  function sandboxLive() {
    return !!(S.sim && S.sim.free && !S.frozen);
  }

  function sbSpawn(kind) {
    if (!sandboxLive()) return;
    var e = S.sim.spawnEntity(kind);
    var name = kind === 'raid' ? '敌机' : kind === 'friend' ? '民航' : '干扰源';
    S.sim.say('演练台 · 放入' + name + ' ' + e.id);
    toast('放入' + name + ' ' + e.id);
  }

  function sbClear() {
    if (!sandboxLive()) return;
    S.sim.clearSandbox();
    S.sel = null;
    S.sim.say('演练台 · 清场');
    toast('清场');
  }

  function sbAmmo() {
    if (!S.sim || !S.sim.free || !S.sim.weapon) return;
    S.sim.reloadAmmo();
    renderFeed(S.sim.weapon.ammo, S.sim.weapon.ammo0, true);
    toast('补弹：' + S.sim.weapon.ammo0 + ' 发');
  }

  function sbWeapon() {
    if (!S.sim || !S.sim.free || S.frozen) return;
    var next = (S.sim.weapon && S.sim.weapon.kind === 'sam') ? 'gun' : 'sam';
    S.sim.weapon = S.sim.makeWeapon(WEAPON_KITS[next]);
    S.sim.lock = null;
    S.sim.samStats.lostT = 0;
    S.sim.say('演练台 · 换装' + (next === 'sam' ? '防空导弹' : '高炮'));
    resetFireWing(S.sim.level);
    renderFeed(S.sim.weapon.ammo, S.sim.weapon.ammo0, true);
    toast('换武器：' + (next === 'sam' ? '防空导弹 · L 锁定' : '高炮 · 空格击发'));
  }

  function bind() {
    $('btn-run').addEventListener('click', toggleRun);
    $('btn-reset').addEventListener('click', function () { loadLevel(S.lv); });
    $('btn-help').addEventListener('click', function () { toggleLayer('layer-help'); });
    $('btn-learn').addEventListener('click', function () { toggleLayer('layer-learn'); });
    $('btn-guide-learn').addEventListener('click', function () {
      /* 先开小课堂再关上手层：这样简报会等小课堂也关掉再弹 */
      showLayer('layer-learn');
      hideLayer('layer-guide');
    });
    $('btn-live').addEventListener('click', clearScrub);
    var briefOk = $('btn-brief-ok');
    if (briefOk) briefOk.addEventListener('click', closeBrief);
    var fireBtn = $('btn-fire');
    if (fireBtn) fireBtn.addEventListener('click', fireGun);
    var lockBtn = $('btn-lock');
    if (lockBtn) lockBtn.addEventListener('click', toggleLock);

    /* 照射手轮：点一下转 1°，按住连续转；拧的时候天线就跟着动 */
    [['bw-l', -1], ['bw-r', 1]].forEach(function (pair) {
      var b = $(pair[0]);
      if (!b) return;
      var dir = pair[1], timer = null;
      function stop() {
        if (timer) { clearInterval(timer); timer = null; }
      }
      b.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        turnBeam(dir);
        stop();
        timer = setInterval(function () { turnBeam(dir); }, 55);
      });
      ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(function (e) {
        b.addEventListener(e, stop);
      });
      b.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); turnBeam(dir); }
      });
    });

    /* 发射机拨杆：只是值机面上的状态，不参与评分 */
    ['sw-pwr', 'sw-fan', 'sw-ant'].forEach(function (id) {
      var b = $(id);
      if (!b) return;
      b.addEventListener('click', function () {
        var on = !b.classList.contains('is-on');
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        syncWingLamps();
      });
    });
    $('btn-again').addEventListener('click', function () { loadLevel(S.lv); });
    $('btn-next').addEventListener('click', function () {
      loadLevel(Math.min(S.lv + 1, LEVELS.length - 1));
    });

    Array.prototype.forEach.call(document.querySelectorAll('#lvl-tabs .lv-key'), function (b) {
      b.addEventListener('click', function () { loadLevel(+b.getAttribute('data-lv')); });
    });

    /* 开篇：U-2 那一仗。顶栏红戳随时能翻回去看 */
    if ($('btn-u2')) $('btn-u2').addEventListener('click', function () { showLayer('layer-u2'); });
    if ($('btn-u2-learn')) $('btn-u2-learn').addEventListener('click', function () {
      /* 开篇里点「小课堂」：先合上开篇（算看过了，顺手把手层排上），
         再把小课堂压在上面；关掉小课堂回到手层，手层关掉才轮到简报 */
      hideLayer('layer-u2');
      showLayer('layer-learn');
    });

    /* 演练台 */
    [['sb-raid', 'raid'], ['sb-friend', 'friend'], ['sb-decoy', 'decoy']].forEach(function (p) {
      var b = $(p[0]);
      if (b) b.addEventListener('click', function () { sbSpawn(p[1]); });
    });
    if ($('sb-clear')) $('sb-clear').addEventListener('click', sbClear);
    if ($('sb-ammo')) $('sb-ammo').addEventListener('click', sbAmmo);
    if ($('sb-weapon')) $('sb-weapon').addEventListener('click', sbWeapon);

    /* 浮层关闭：统一走 hideLayer，上手层顺手记“看过了”，简报挂起的也能接上 */
    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', function () {
        var l = b.closest('.layer');
        if (!l) return;
        if (l.id) hideLayer(l.id); else l.hidden = true;
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.layer'), function (l) {
      l.addEventListener('click', function (ev) {
        if (ev.target !== l) return;
        /* 简报只认「开始值班」，点空白不关，免得误触就开表 */
        if (l.id === 'layer-brief') return;
        if (l.id) hideLayer(l.id); else l.hidden = true;
      });
    });

    /* 画布 */
    el.canvas.addEventListener('mousemove', onMove);
    el.canvas.addEventListener('mouseleave', function () { S.hover = null; S.hit = null; });
    el.canvas.addEventListener('click', onClick);

    /* 航迹表现场委托 */
    el.trkList.addEventListener('click', function (ev) {
      var b = ev.target.closest('button');
      if (!b) {
        /* 点行 = 选中交火目标（攻击关用）；再点一次取消 */
        var row = ev.target.closest('[data-row]');
        if (row) {
          var id = row.getAttribute('data-row');
          S.sel = (S.sel === id) ? null : id;
          S.trackSig = '';
          updateHud();
        }
        return;
      }
      if (S.frozen) { toast('回放模式：先回到实时再改判'); return; }
      if (b.hasAttribute('data-drop')) {
        S.sim.dropTrack(b.getAttribute('data-drop'));
      } else if (b.hasAttribute('data-cls')) {
        S.sim.classify(b.getAttribute('data-trk'), b.getAttribute('data-cls'));
      }
      S.trackSig = '';
      /* 判完立刻刷新交战面板：不能等下一帧，屏上要点下去就有反应 */
      updateHud();
    });

    /* 胶片 */
    el.track.addEventListener('click', function (ev) {
      var t = ev.target.closest('.film-thumb');
      if (!t) return;
      var k = +t.getAttribute('data-k');
      if (k >= S.sim.sweepIdx - 0) return;
      setScrub(k);
    });

    document.addEventListener('keydown', onKey);

    /* 旋钮 */
    setupKnobEvents();
  }

  function toggleRun() {
    var sim = S.sim;
    if (sim.over) { loadLevel(S.lv); return; }
    if (S.frozen) clearScrub();
    sim.running = !sim.running;
    setRunLabel(sim.running);
    syncWingLamps();
    sim.say(sim.running ? '波束继续扫描' : '波束暂停（画面保持）', 'dim');
  }

  function onMove(ev) {
    if (S.frozen) { S.hover = null; S.hit = null; return; }
    pickAt(ev.clientX, ev.clientY);
  }

  /* 屏幕坐标 → 画布坐标 → 最近的可见回波。
     坐标空间说明：整机被 .cabinet 的 transform:scale(--k) 缩放，
     Scope.resize() 量的是**缩放后**的尺寸并据此建画布坐标，
     所以这里必须把屏幕位移按同一比例映射回画布坐标（r.width → sc.w），
     不能拿未缩放的 clientWidth 去换算 —— 那会把鼠标点放大 1/k 倍，越往右下越偏。 */
  function pickAt(clientX, clientY) {
    var sc = S.scope;
    var r = el.canvas.getBoundingClientRect();
    var sx = r.width && sc ? sc.w / r.width : 1;
    var sy = r.height && sc ? sc.h / r.height : 1;
    var mx = (clientX - r.left) * sx, my = (clientY - r.top) * sy;
    S.hover = { x: mx, y: my };

    S.hit = null;
    var bestD = 20;
    S.sim.blips.forEach(function (b) {
      if (S.sim.sweepIdx - b.born > 2) return;
      if (b.snr != null && b.snr < S.sim.threshold) return;  /* 门限以下：屏上看不见，也点不到 */
      var p = sc.project(b.az, b.r);
      var d = Math.sqrt((p.x - mx) * (p.x - mx) + (p.y - my) * (p.y - my));
      if (d < bestD) { bestD = d; S.hit = b; }
    });
    el.canvas.style.cursor = S.hit ? 'pointer' : 'crosshair';
    return { mx: mx, my: my };
  }

  function onClick(ev) {
    if (S.frozen) { toast(S.sim.weapon ? '回放模式：回到实时才能开炮' : '回放模式不能起批 —— 先回到实时'); return; }
    /* 按点击的坐标现算一次命中：鼠标没先移过来、或手指点屏时，S.hit 可能是空的 */
    if (ev && ev.clientX != null) pickAt(ev.clientX, ev.clientY);

    /* 攻击关：点在空白处 = 装定瞄准点；点在回波上仍然是起批 */
    if (S.sim.weapon && !S.hit && S.hover) {
      var wp = pxToWorld(S.hover.x, S.hover.y);
      S.aim = wp;
      toast('瞄准 ' + pad3(Math.round(wp.az) % 360) + '° / ' + wp.r.toFixed(1) +
        ' 公里' + (wp.r > S.sim.weapon.rangeKm ? '（界外，打不着）' : ''));
      return;
    }
    if (!S.hit) return;

    /* 同一个点已经批过就别再起新批 —— 否则一屏会堆出一串"虚警" */
    var near = null, nearD = 1e9;
    S.sim.tracks.forEach(function (tr) {
      if (tr.state === 'false') return;
      var d = Math.sqrt((tr.x - S.hit.x) * (tr.x - S.hit.x) + (tr.y - S.hit.y) * (tr.y - S.hit.y));
      if (d < nearD) { nearD = d; near = tr; }
    });
    if (near && nearD < 1.6) {
      toast(near.id + ' 已在这条航迹上 —— 去右栏判性');
      return;
    }

    var res = S.sim.tryMark(S.hit.x, S.hit.y);
    if (res.ok) {
      /* 起批即选中：刚指过的航迹就是下一发要打的，别让人再去表里找一遍 */
      S.sel = res.track.id;
      toast('已起批 ' + res.track.id + ' —— 在右栏判性');
      S.trackSig = '';
      updateHud();
    } else if (res.why === 'noblip') {
      toast('这块余辉太老了，等下一扫新点再批');
    }
  }

  function onKey(ev) {
    if (ev.target && /input|textarea|select/i.test(ev.target.tagName)) return;
    var k = ev.key;

    /* 简报开着的时候只认「开始」：空格 / 回车 / Esc 都是关简报 */
    if (S.briefOpen) {
      if (k === ' ' || k === 'Spacebar' || k === 'Enter' || k === 'Escape') {
        ev.preventDefault();
        closeBrief();
      }
      return;
    }

    /* 开篇那一页开着时，空格 / 回车 / Esc 都是「翻过去」 */
    var u2L = $('layer-u2');
    if (u2L && !u2L.hidden) {
      if (k === ' ' || k === 'Spacebar' || k === 'Enter' || k === 'Escape') {
        ev.preventDefault();
        hideLayer('layer-u2');
      }
      return;
    }

    if (k === ' ' || k === 'Spacebar') {
      ev.preventDefault();
      /* 攻击关：空格是开火键（暂停改用 P / 按钮） */
      if (S.sim.weapon && !S.frozen) { fireGun(); return; }
      toggleRun(); return;
    }
    if (k === 'p' || k === 'P') { toggleRun(); return; }
    if (k === 'f' || k === 'F') { if (S.sim.weapon) fireGun(); return; }
    if (k === 'l' || k === 'L') { toggleLock(); return; }
    if (k === 'a' || k === 'A') { turnBeam(-1); return; }
    if (k === 'd' || k === 'D') { turnBeam(1); return; }
    if (k === 'Escape') {
      var openL = document.querySelector('.layer:not([hidden])');
      if (openL && openL.id !== 'layer-end') { hideLayer(openL.id); return; }
      if (openL) return;
      clearScrub(); return;
    }
    if (k === 'r' || k === 'R') { loadLevel(S.lv); return; }
    if (k === '?' || k === '/') { toggleLayer('layer-help'); return; }
    if (/^[1-9]$/.test(k)) {
      loadLevel(Math.min(+k - 1, LEVELS.length - 1));
      return;
    }
    if (k === '0') { loadLevel(Math.min(9, LEVELS.length - 1)); return; }
    if (k === '-') { loadLevel(LEVELS.length - 1); return; }
    /* 自由关的演练台 */
    if (S.sim && S.sim.free) {
      if (k === 'n' || k === 'N') { sbSpawn('raid'); return; }
      if (k === 'm' || k === 'M') { sbSpawn('friend'); return; }
      if (k === 'j' || k === 'J') { sbSpawn('decoy'); return; }
      if (k === 'k' || k === 'K') { sbClear(); return; }
      if (k === 'b' || k === 'B') { sbAmmo(); return; }
      if (k === 'v' || k === 'V') { sbWeapon(); return; }
    }
    if (k === 'ArrowLeft' || k === 'ArrowRight') {
      ev.preventDefault();
      stepScrub(k === 'ArrowLeft' ? -1 : 1);
    }
  }

  /* ---------------------------------------------------------------- 门限旋钮 */

  /* 门限三读数：噪声密度条、屏面提示、突防目标余量。
     旋钮、HUD、回放都走这里，保证“拧一下”和屏面读数永远一致。
     余量 = 目标回波确定性强度 − 当前门限：>0 在屏上，<0 已经沉到屏下 ——
     这是门限“看不见目标”时唯一还能看到的反馈。 */
  function renderThr(sim, thr, frozen) {
    if (!sim) return;
    var p = clamp((14 - thr) / 16, 0, 1);
    var exp = sim.clutterPerSweep * p;
    $('thr-noise').textContent = exp >= 1 ? String(Math.round(exp)) : (exp > 0.05 ? '<1' : '0');
    var bar = $('thr-bar-fill');
    if (bar) bar.style.width = (sim.clutterPerSweep ? (p * 100).toFixed(1) : 0) + '%';
    var hint = $('thr-hint');
    if (hint) {
      hint.textContent = !sim.clutterPerSweep ? '本关无噪声'
        : exp < 0.5 ? '已压干净'
          : exp < 8 ? '零星'
            : exp < 26 ? '有雪花'
              : '满屏雪花';
    }
    var mEl = $('thr-margin');
    if (mEl) {
      var snr = frozen ? null : sim.raidSnrNow();
      var margin = snr == null ? null : snr - thr;
      mEl.textContent = margin == null ? '—'
        : (margin >= 0 ? '+' : '−') + Math.abs(margin).toFixed(1);
      mEl.className = margin != null && margin < 0 ? 'neg' : '';
      var line = mEl.parentNode;
      if (line) line.title = margin == null ? ''
        : margin >= 0 ? '目标回波比门限高 ' + margin.toFixed(1) + ' dB，屏上看得见'
          : '目标回波比门限低 ' + Math.abs(margin).toFixed(1) + ' dB —— 已经沉到屏下';
    }
  }

  function setupKnob() {
    var knob = $('thr-knob');
    var face = knob.querySelector('.knob-face');

    S.knobRender = function () {
      var sim = S.sim;
      if (!sim) return;
      /* 回放时旋钮显示“那一圈的门限”，跟屏上的雪花一致；实时才跟当前设置走 */
      var v = S.frozen && S.frozen.thr != null ? S.frozen.thr : sim.threshold;
      var lo = sim.thrMin, hi = sim.thrMax;
      var t = (v - lo) / (hi - lo);
      face.style.transform = 'rotate(' + (-135 + t * 270) + 'deg)';
      $('thr-val').textContent = v.toFixed(1);
      var fill = $('thr-fill');
      if (fill) fill.style.width = (t * 100).toFixed(1) + '%';
      var mk = $('thr-mark');
      if (mk) mk.style.left = (t * 100).toFixed(2) + '%';
      renderThr(sim, v, !!S.frozen);
      knob.setAttribute('aria-valuenow', v.toFixed(1));
      knob.setAttribute('aria-valuetext', v.toFixed(1) + ' dB');
    };
    S.knobRender();
    knob._render = S.knobRender;
  }

  function setupKnobEvents() {
    var knob = $('thr-knob');
    var drag = null;

    function setFromDelta(dv) {
      if (S.frozen) { toast('回放模式下不能调门限 —— 先回到实时'); return; }
      var sim = S.sim;
      var v = Math.round((sim.threshold + dv) * 2) / 2;
      sim.setThreshold(v);
      S.hit = null;              /* 门限动了，旧命中可能已经沉到屏下 */
      S.knobRender();
    }

    knob.addEventListener('keydown', function (ev) {
      var step = ev.shiftKey ? 2 : 0.5;
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') { ev.preventDefault(); setFromDelta(step); }
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') { ev.preventDefault(); setFromDelta(-step); }
      else if (ev.key === 'Home') { ev.preventDefault(); setFromDelta(-99); }
      else if (ev.key === 'End') { ev.preventDefault(); setFromDelta(99); }
    });

    knob.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      setFromDelta(ev.deltaY > 0 ? -0.5 : 0.5);
    }, { passive: false });

    knob.addEventListener('pointerdown', function (ev) {
      if (S.frozen) { toast('回放模式下不能调门限 —— 先回到实时'); return; }
      drag = { y: ev.clientY, v: S.sim.threshold };
      knob.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });

    knob.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      var dv = (drag.y - ev.clientY) * 0.06;   /* 往上拖 = 抬高门限 */
      var sim = S.sim;
      sim.setThreshold(Math.round((drag.v + dv) * 2) / 2);
      S.hit = null;
      S.knobRender();
    });

    function endDrag(ev) {
      if (!drag) return;
      drag = null;
      try { knob.releasePointerCapture(ev.pointerId); } catch (e) { /* noop */ }
    }
    knob.addEventListener('pointerup', endDrag);
    knob.addEventListener('pointercancel', endDrag);
  }

  /* ---------------------------------------------------------------- 胶片 */

  function onSnapshot(sim) {
    var snap = sim.snapshots[sim.snapshots.length - 1];
    if (!snap) return;

    var c = document.createElement('canvas');
    c.width = 116; c.height = 116;
    Scope.thumb(c, snap, sim.rangeKm);

    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'film-thumb';
    b.setAttribute('data-k', String(snap.k));
    b.title = '第 ' + pad3(snap.k) + ' 圈';
    b.appendChild(c);
    el.track.appendChild(b);

    while (el.track.children.length > 160) el.track.removeChild(el.track.firstChild);

    if (!S.frozen) {
      b.classList.add('is-cur');
      var prev = el.track.querySelector('.film-thumb.is-cur:not(:last-child)');
      if (prev) prev.classList.remove('is-cur');
      el.track.scrollLeft = el.track.scrollWidth;
    }

    updateHud();
    checkEnd(sim);
  }

  function findSnapshot(k) {
    var arr = S.sim.snapshots;
    for (var i = arr.length - 1; i >= 0; i--) if (arr[i].k === k) return arr[i];
    return null;
  }

  function setScrub(k) {
    var snap = findSnapshot(k);
    if (!snap) return;
    S.frozen = snap;
    el.filmLabel.textContent = '回放 · 第 ' + pad3(k) + ' 圈';
    Array.prototype.forEach.call(el.track.children, function (t) {
      t.classList.toggle('is-cur', +t.getAttribute('data-k') === k);
    });
    var t = el.track.querySelector('.film-thumb.is-cur');
    if (t) t.scrollIntoView({ block: 'nearest', inline: 'center' });
    $('tk-text').textContent = '回放第 ' + pad3(k) + ' 圈 —— 画面上的一切都是那一圈的快照';
    if (S.knobRender) S.knobRender();
  }

  function stepScrub(dir) {
    var arr = S.sim.snapshots;
    if (!arr.length) return;
    var cur = S.frozen ? S.frozen.k : S.sim.sweepIdx;
    var next = clamp(cur + dir, arr[0].k, arr[arr.length - 1].k);
    if (!S.frozen && dir > 0) return;
    setScrub(next);
  }

  function clearScrub() {
    if (!S.frozen) return;
    S.frozen = null;
    el.filmLabel.textContent = '实时 · 第 ' + pad3(S.sim.sweepIdx) + ' 圈';
    var last = el.track.lastElementChild;
    Array.prototype.forEach.call(el.track.children, function (t) {
      t.classList.toggle('is-cur', t === last);
    });
    el.track.scrollLeft = el.track.scrollWidth;
    if (S.knobRender) S.knobRender();
  }

  /* ---------------------------------------------------------------- 终局 */

  function checkEnd(sim) {
    if (S.endShown || sim.free) return;   /* 自由演练不判输赢 */
    var g = sim.level.goals;

    if (sim.stats.fa > g.maxFa) { finish(sim, false, '虚警超限'); return; }

    /* 攻击关：目标压进近界 = 突防成功，当场收班判负 */
    if (sim.weapon && sim.entities.some(function (e) {
      return e.kind === 'raid' && e.breached;
    })) { finish(sim, false, '目标突入近界'); return; }

    /* 终局跟着目标走：责任区里的突防目标全飞出去，这一班才算值完。
       早先按 sim.t > 260 硬截断，会在目标还在屏里时就把人按在「值班结束」上
       （S02 航路要走八分钟），「追到区域边界」的教学就断在半路。
       只留一个够长的安全阀，防关卡数据把目标永远留在屏里。 */
    var raids = sim.entities.filter(function (e) { return e.kind === 'raid'; });
    var allOut = raids.length > 0 && raids.every(function (e) { return e.exited; });
    if (allOut) { finish(sim, evaluate(sim).win, '目标离区'); return; }
    if (sim.wallT > 900) { finish(sim, evaluate(sim).win, '值班结束'); }
  }

  function evaluate(sim) {
    var lv = sim.level, g = lv.goals;
    var cov = sim.coverageNow();
    var raid = sim.raid();
    var friend = sim.friend();
    var rows = [];

    /* 攻击关：判据是战果，不是覆盖率 —— 打没打下来、漏没漏、误没误 */
    if (g.kills != null) {
      var ws = sim.weaponStats();
      var foeAny = sim.tracks.some(function (tr) {
        return tr.cls === 'foe' && tr.state !== 'false' && tr.state !== 'killed';
      });
      rows.push({
        label: '击落 ≥ ' + g.kills + ' 架',
        val: ws.kills + ' 架',
        ok: ws.kills >= g.kills
      });
      rows.push({
        label: '漏放 ≤ ' + g.leaked + ' 架',
        val: ws.leaked + ' 架',
        ok: ws.leaked <= g.leaked
      });
      rows.push({
        label: '虚警 ≤ ' + g.maxFa,
        val: sim.stats.fa + ' 条',
        ok: sim.stats.fa <= g.maxFa
      });
      rows.push({
        label: '判为敌',
        val: foeAny ? '已判' : '未判',
        ok: !g.needFoe || foeAny
      });
      /* 导弹关多两条判据：照射保持率、丢照次数 —— 命中只是最后一下，
         前面十几秒有没有把扇区压在目标上，才是这一关要练的 */
      if (g.sam) {
        if (g.minHold != null) {
          var hp = ws.holdPct == null ? 1 : ws.holdPct;
          rows.push({
            label: '照射保持 ≥ ' + Math.round(g.minHold * 100) + '%',
            val: Math.round(hp * 100) + '%',
            ok: hp >= g.minHold
          });
        }
        if (g.maxLost != null) {
          rows.push({
            label: '制导中断 ≤ ' + g.maxLost + ' 次',
            val: ws.lostTotal + ' 次',
            ok: ws.lostTotal <= g.maxLost
          });
        }
        if (g.noFriendFire) {
          rows.push({
            label: '未锁友机',
            val: ws.friendLock ? '锁了 ' + ws.friendLock + ' 次' : '没有',
            ok: !ws.friendLock
          });
        }
      }

      var winW = rows.every(function (r) { return r.ok; });
      return { win: winW, rows: rows, cov: cov };
    }

    /* 首点后多久起批：记在实体上 —— 航迹改跟、撤销重批都不该把"早上手"的功劳抹掉 */
    var initDelay = null;
    if (raid && raid.firstBlipSweep >= 0 && raid.firstCorrSweep >= 0) {
      initDelay = raid.firstCorrSweep - raid.firstBlipSweep;
    }
    rows.push({
      label: '首点后 ' + g.initWithin + ' 扫内起批相关',
      val: initDelay === null ? '没跟上' : initDelay + ' 扫',
      ok: initDelay !== null && initDelay <= g.initWithin
    });

    rows.push({
      label: '覆盖率 ≥ ' + Math.round(g.coverage * 100) + '%',
      val: Math.round((cov.ratio || 0) * 100) + '%',
      ok: (cov.ratio || 0) >= g.coverage
    });

    var foe = sim.tracks.filter(function (tr) {
      return tr.entId === raid.id && tr.cls === 'foe' && tr.state !== 'false';
    }).length > 0;
    rows.push({ label: '判为敌', val: foe ? '已判' : '未判', ok: g.needFoe ? foe : true });

    rows.push({
      label: '虚警 ≤ ' + g.maxFa,
      val: sim.stats.fa + ' 条',
      ok: sim.stats.fa <= g.maxFa
    });

    if (g.keepFriendClean && friend) {
      var frTracks = sim.tracks.filter(function (tr) {
        return tr.entId === friend.id && tr.state !== 'false';
      });
      var misjudged = frTracks.some(function (tr) { return tr.cls === 'foe'; });
      var right = frTracks.some(function (tr) { return tr.cls === 'friend'; });
      rows.push({
        label: '友机判为友',
        val: misjudged ? '判错了' : (right ? '已判友' : '没起批'),
        ok: right && !misjudged
      });
    }

    /* 第三关起：友机也得盯住 —— 光把敌机追到边界，民航丢在屏上不算值班 */
    if (g.friendCoverage && friend) {
      var fc = sim.coverageOf(friend);
      var fSeen = (fc.in > 2);
      rows.push({
        label: '友机覆盖 ≥ ' + Math.round(g.friendCoverage * 100) + '%',
        val: fSeen ? Math.round((fc.ratio || 0) * 100) + '%' : '—',
        ok: fSeen && (fc.ratio || 0) >= g.friendCoverage
      });
    }

    var win = rows.every(function (r) { return r.ok; });
    return { win: win, rows: rows, cov: cov };
  }

  function finish(sim, win, why) {
    S.endShown = true;
    sim.running = false;
    sim.over = true;
    setRunLabel(false);

    var ev = evaluate(sim);
    var stamp = $('end-stamp');
    stamp.textContent = win ? '任务达成' : '未达标';
    stamp.classList.toggle('fail', !win);
    $('end-h').textContent = sim.level.code + ' · ' + sim.level.title + ' · ' + why;

    $('end-goals').innerHTML = ev.rows.map(function (r) {
      return '<li class="' + (r.ok ? 'ok' : 'no') + '"><b>' + (r.ok ? '✓' : '✗') + '</b>' +
        '<span>' + esc(r.label) + '</span><em>' + esc(r.val) + '</em></li>';
    }).join('');

    var ws0 = sim.weaponStats();
    $('end-stats').textContent = ws0
      ? '击落 ' + ws0.kills + ' / ' + ws0.total +
        '　·　用弹 ' + ws0.fired + ' / ' + ws0.ammo0 +
        '　·　漏放 ' + ws0.leaked +
        '　·　虚警 ' + sim.stats.fa +
        '　·　用时 ' + mmss(sim.t)
      : '覆盖 ' + (ev.cov.corr || 0) + ' / ' + (ev.cov.in || 0) + ' 扫' +
        '　·　虚警 ' + sim.stats.fa +
        '　·　用时 ' + mmss(sim.t) +
        '　·　门限均 ' + sim.avgThreshold().toFixed(1) + ' dB';

    $('btn-next').hidden = S.lv >= LEVELS.length - 1;

    if (win) C.saveLevelDone(sim.level.id, LEVELS.length, {
      coverage: Math.round((ev.cov.ratio || 0) * 100),
      fa: sim.stats.fa,
      t: Math.round(sim.t)
    });

    $('tk-text').textContent = win ? '值班记录已归档 —— ' + why
      : '值班未通过（' + why + '）—— 按 R 重来';

    showLayer('layer-end');
  }

  /* ---------------------------------------------------------------- 小件 */

  /* 当前关有没有火控（决定空格是开炮还是暂停） */
  function hasGun() { return !!(S.sim && S.sim.weapon); }

  function setRunLabel(running) {
    var b = $('btn-run');
    var over = S.sim && S.sim.over;
    b.classList.toggle('is-live', !!running && !over);
    var main = b.querySelector('b');
    var em = b.querySelector('em');
    if (main) main.textContent = over ? '重来' : (running ? '暂停' : '继续');
    if (em) em.textContent = over ? '本关已结束' : (running ? (hasGun() ? '空格开炮' : '空格键') : '接着扫');
  }

  function setLamp(id, on) {
    var n = $(id);
    if (!n) return;
    if (on) n.classList.add('is-on'); else n.classList.remove('is-on');
  }

  function setupBrightness() {
    var k = $('brt-knob');
    var face = $('brt-face');

    function apply(v) {
      S.brt = clamp(v, 0, 10);
      if (el.tube) el.tube.style.setProperty('--crt', (0.42 + S.brt / 10 * 0.80).toFixed(3));
      if (face) face.style.transform = 'rotate(' + (-135 + S.brt / 10 * 270) + 'deg)';
      k.setAttribute('aria-valuenow', String(Math.round(S.brt)));
    }
    apply(S.brt);

    var drag = null;
    k.addEventListener('pointerdown', function (ev) {
      drag = { y: ev.clientY, v: S.brt };
      try { k.setPointerCapture(ev.pointerId); } catch (e) { /* noop */ }
      ev.preventDefault();
    });
    k.addEventListener('pointermove', function (ev) {
      if (!drag) return;
      apply(drag.v + (drag.y - ev.clientY) * 0.05);
    });
    function endDrag(ev) {
      if (!drag) return;
      drag = null;
      try { k.releasePointerCapture(ev.pointerId); } catch (e) { /* noop */ }
    }
    k.addEventListener('pointerup', endDrag);
    k.addEventListener('pointercancel', endDrag);
    k.addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowUp' || ev.key === 'ArrowRight') { ev.preventDefault(); apply(S.brt + 0.5); }
      else if (ev.key === 'ArrowDown' || ev.key === 'ArrowLeft') { ev.preventDefault(); apply(S.brt - 0.5); }
    });
    k.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      apply(S.brt + (ev.deltaY > 0 ? -0.4 : 0.4));
    }, { passive: false });
  }

  function mmss(t) {
    var s = Math.max(0, Math.floor(t));
    return pad3(Math.floor(s / 60)) + ':' + ('0' + (s % 60)).slice(-2);
  }
  function pad3(n) { return ('00' + n).slice(-3); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var GUIDE_KEY = 'radar.sentinel.guide.v1';
  var U2_KEY = 'radar.sentinel.u2.v1';
  function guideSeen() { try { return root.localStorage.getItem(GUIDE_KEY) === '1'; } catch (e) { return true; } }
  function markGuide() { try { root.localStorage.setItem(GUIDE_KEY, '1'); } catch (e) {} }
  function u2Seen() { try { return root.localStorage.getItem(U2_KEY) === '1'; } catch (e) { return true; } }
  function markU2() { try { root.localStorage.setItem(U2_KEY, '1'); } catch (e) {} }
  function showLayer(id) { $(id).hidden = false; }
  function hideLayer(id) {
    $(id).hidden = true;
    if (id === 'layer-guide') markGuide();
    /* 开篇看完接上手层，上手层看完才轮到简报 */
    if (id === 'layer-u2') {
      markU2();
      if (!guideSeen()) showLayer('layer-guide');
    }
    /* 简报被上手层挡住时挂起，等屏上最后一层关掉再弹出来 */
    var p = S.briefPending;
    if (p && !document.querySelector('.layer:not([hidden])')) {
      S.briefPending = null;
      openBrief(p);
    }
  }
  function toggleLayer(id) { var l = $(id); l.hidden = !l.hidden; }

  /* ---------------------------------------------------------------- 任务简报 */
  /* 每次开任务前先停下来，用白话讲清楚这一关要做什么、怎么算过；
     简报没关之前波束不转，关掉才开始走表。 */
  function skipBrief() { return /[?&]nobrief=1\b/.test(root.location.search); }

  function openBrief(lv) {
    if (!lv) return;
    S.briefOpen = true;
    $('brief-code').textContent = lv.code;
    $('brief-kind').textContent = lv.free ? '自由演练'
      : !lv.weapon ? '雷达值班任务'
        : lv.weapon.kind === 'sam' ? '导弹值班任务' : '炮组值班任务';
    $('brief-h').textContent = lv.title;
    $('brief-lead').textContent = lv.plain || lv.brief || '';
    var ol = $('brief-how'), i;
    while (ol.firstChild) ol.removeChild(ol.firstChild);
    var how = lv.how || [];
    for (i = 0; i < how.length; i++) {
      var li = document.createElement('li');
      li.textContent = how[i];
      ol.appendChild(li);
    }
    $('brief-goal').textContent = lv.goal || '';
    if (S.sim) S.sim.running = false;
    setRunLabel(false);
    showLayer('layer-brief');
  }

  function closeBrief() {
    if (!S.briefOpen) return;
    S.briefOpen = false;
    hideLayer('layer-brief');
    if (S.sim && !S.sim.over) {
      S.sim.running = true;
      setRunLabel(true);
    }
  }

  var toastTimer = 0;
  function toast(text) {
    el.toast.textContent = text;
    el.toast.hidden = false;
    requestAnimationFrame(function () { el.toast.classList.add('is-on'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.remove('is-on');
      setTimeout(function () { el.toast.hidden = true; }, 200);
    }, 1900);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
