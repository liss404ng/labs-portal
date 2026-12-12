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

    var bad = root.RADAR_LEVELS_VALIDATE ? root.RADAR_LEVELS_VALIDATE() : [];
    if (bad.length) console.warn('[radar] 关卡数据有问题：', bad);

    S.scope = new Scope(el.canvas);
    fitScale();
    root.addEventListener('resize', fitScale, { passive: true });
    setupKnob();
    setupBrightness();
    bind();
    /* ?lv=N 直接落到第 N 关 —— 截图/预览用 */
    var lvQ = /[?&]lv=(\d+)/.exec(root.location.search);
    loadLevel(lvQ ? Math.min(+lvQ[1], LEVELS.length - 1) : 0, true);
    requestAnimationFrame(tick);
    /* #skipguide：截图/预览用，直接跳过上手层 */
    if (root.location.hash === '#skipguide') {
      try { root.localStorage.setItem(GUIDE_KEY, '1'); } catch (e) {}
    }
    if (!guideSeen()) showLayer('layer-guide');

    /* 调试钩子：只在 ?dev=1 时挂，平时不占全局 */
    if (/[?&]dev=1\b/.test(root.location.search)) {
      root.RADAR = {
        S: S, el: el,
        draw: function () {
          S.scope.draw(S.sim, { hover: S.hover, hit: S.hit, frozen: S.frozen, sel: S.sel, aim: S.aim });
        },
        /* 无头截图里 requestAnimationFrame 不一定跑得起来，手动刷一遍面板 */
        sync: function () {
          updateHud(); renderTracks(); renderGun(S.sim, S.frozen || null); syncWingLamps();
        }
      };
    }
  }

  /* 整机按设计尺寸 1700×900 等比缩放到窗口里；手机上退回流式排版 */
  function fitScale() {
    var W = 1700 + 28, H = 900 + 28;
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
    if (gh) gh.textContent = gunLv ? '你只需要做四件事' : '你只需要做三件事';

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

    hideLayer('layer-end');
    sim.running = true;
    sim.say('波束启动 · ' + lv.code + ' ' + lv.title, 'ok');
    setRunLabel(true);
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
    renderFeed(hasGun ? lv.weapon.ammo : 0, hasGun ? lv.weapon.ammo : 0, hasGun);
    var note = $('fire-note');
    if (note) note.innerHTML = hasGun ? '判敌 → 压钮<br>四发弹' : '本机<br>未装炮位';
    syncWingLamps();
  }

  /* ---------------------------------------------------------------- 主循环 */

  function tick(now) {
    var dt = S.last ? Math.min(70, now - S.last) : 16;
    S.last = now;

    if (S.sim.running && !S.sim.over && !S.frozen) S.sim.step(dt / 1000);
    drainReassoc();

    S.scope.draw(S.sim, { frozen: S.frozen, hover: S.hover, hit: S.hit, sel: S.sel, aim: S.aim });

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
    $('m-fa').textContent = snap ? snap.stats.fa : sim.stats.fa;
    $('m-tracks').textContent = (snap ? snap.tracks : sim.tracks).filter(function (t) {
      return t.state !== 'false';
    }).length;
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

    /* 击发台：机械余弹窗与转轮跟弹量走 */
    renderFeed(ws.ammo, ws.ammo0, true);
    var fr = $('fire-reload');
    if (fr) fr.style.width = (pr * 100).toFixed(1) + '%';

    /* 开炮链三灯：跟踪 → 诸元 → 授权 */
    var gateAll = sim.gunReady(snap ? null : tr);
    var linked = !!tr && tr.state === 'live';
    var solved = linked && gateAll.why !== 'nosol';
    var armed = !!gateAll.ok;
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
                    gate.why === 'noammo' ? '弹尽' :
                  gate.why === 'reload' ? '装填 ' + Math.max(0, gate.left).toFixed(1) + ' 秒' :
                    gate.why === 'outrange' ? '包线外 ' + gate.d.toFixed(1) + ' 公里' :
                      '待命';
      if (hint && hint.textContent !== why) hint.textContent = why;

      var stateEl = $('fire-state');
      if (stateEl) {
        var stTxt = '击发：' + why;
        if (stateEl.textContent !== stTxt) stateEl.textContent = stTxt;
        stateEl.classList.toggle('is-hot', !btn.disabled);
      }
    }

    $('gun-kills').textContent = ws.kills;
    $('gun-fired').textContent = ws.fired;
    $('gun-leaked').textContent = ws.leaked;
    $('gun-fa').textContent = snap ? snap.stats.fa : sim.stats.fa;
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

  /* 余弹机械显示：计数窗的转筒往下滚一格，转轮同时转 90°，打空的那一格变暗。
     这是值机员唯一能"数出来"的东西 —— 比一排小灯更像真机上的弹药计数器。 */
  function renderFeed(ammo, ammo0, on) {
    var cnt = $('cnt'), strip = $('cnt-strip'), ring = $('dr-ring'), drum = $('drum');
    if (!cnt || !strip) return;
    var max = Math.max(1, ammo0 | 0);
    var n = Math.max(0, Math.min(max, ammo | 0));
    var spent = max - n;
    var b0 = strip.firstElementChild;
    var h = b0 ? (parseFloat(getComputedStyle(b0).height) || 30) : 30;
    strip.style.transform = 'translateY(' + (-spent * h).toFixed(2) + 'px)';
    cnt.classList.toggle('is-empty', !on || n <= 0);
    cnt.setAttribute('aria-label', on ? ('余弹 ' + n + ' 发') : '本关没有炮位');
    if (ring) ring.style.transform = 'rotate(' + (-spent * 90) + 'deg)';
    if (drum) {
      var chs = drum.querySelectorAll('.dr-ch');
      for (var i = 0; i < chs.length; i++) chs[i].classList.toggle('is-spent', i < spent);
    }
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

  function bind() {
    $('btn-run').addEventListener('click', toggleRun);
    $('btn-reset').addEventListener('click', function () { loadLevel(S.lv); });
    $('btn-help').addEventListener('click', function () { toggleLayer('layer-help'); });
    $('btn-learn').addEventListener('click', function () { toggleLayer('layer-learn'); });
    $('btn-guide-learn').addEventListener('click', function () {
      hideLayer('layer-guide');
      showLayer('layer-learn');
    });
    $('btn-live').addEventListener('click', clearScrub);
    var fireBtn = $('btn-fire');
    if (fireBtn) fireBtn.addEventListener('click', fireGun);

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

    /* 浮层关闭 */
    Array.prototype.forEach.call(document.querySelectorAll('[data-close]'), function (b) {
      b.addEventListener('click', function () { b.closest('.layer').hidden = true; });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.layer'), function (l) {
      l.addEventListener('click', function (ev) { if (ev.target === l) l.hidden = true; });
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

    if (k === ' ' || k === 'Spacebar') {
      ev.preventDefault();
      /* 攻击关：空格是开火键（暂停改用 P / 按钮） */
      if (S.sim.weapon && !S.frozen) { fireGun(); return; }
      toggleRun(); return;
    }
    if (k === 'p' || k === 'P') { toggleRun(); return; }
    if (k === 'f' || k === 'F') { if (S.sim.weapon) fireGun(); return; }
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
    if (S.endShown) return;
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
  function guideSeen() { try { return root.localStorage.getItem(GUIDE_KEY) === '1'; } catch (e) { return true; } }
  function markGuide() { try { root.localStorage.setItem(GUIDE_KEY, '1'); } catch (e) {} }
  function showLayer(id) { $(id).hidden = false; }
  function hideLayer(id) { if (id === 'layer-guide') markGuide(); $(id).hidden = true; }
  function toggleLayer(id) { var l = $(id); l.hidden = !l.hidden; }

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