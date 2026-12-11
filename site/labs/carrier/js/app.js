/* CV-08 飞行甲板 · 交互与绘制 */
(function (root) {
  'use strict';

  var C = root.CANVAS;
  var K = root.CARRIER;

  /* 版本号：全程序唯一来源。
   * 顶栏角标、帮助弹窗脚注、页面标题三处都读这两个常量，
   * 发新版本只改这里，不要去 HTML 和 CSS 里找第二份。 */
  var VERSION = '1.1';
  var BUILD = '2026-12-09';

  /* 油耗系数只在 js/carrier.js 里定义一份（FUEL_PHASE 那组常量）。
   * 界面要画返航油量刻度、要算「还能撑几秒」，都用内核露出来的这一份——
   * 在 app.js 里再抄一套的后果是调曲线时读数不跟着动，而且没人会发现。 */
  var FUEL = K.FUEL;

  var G = {
    el: {},
    world: null,
    level: null,
    cv: null,
    ctx: null,
    cam: null,
    W: 0,
    H: 0,
    dpr: 1,
    sel: null,
    hover: null,
    hoverNode: null,
    alarms: [],
    runs: [],
    state: { running: false, scale: 1, fps: 0, ended: false, overlayClosed: false },
    last: 0,
    acc: 0,
    uiT: 0,
    fpsN: 0,
    fpsT: 0,
    toastTimer: 0,
    lastEvents: [],
    /* 自由战役的编队：squad 是已经生效的那一套，squadSel 是浮层里
       正在预览的那一套。分成两个变量是因为「点一下」只预览、
       「开始这一局」才生效——重开一局的代价比多按一次键贵。 */
    squad: 0,
    squadSel: 0
  };

  function $(id) { return document.getElementById(id); }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtTime(t) {
    t = Math.max(0, Math.round(t));
    return pad2(Math.floor(t / 60)) + ':' + pad2(t % 60);
  }
  function starsText(n) {
    var s = '', i;
    for (i = 0; i < 3; i++) s += i < n ? '●' : '○';
    return s;
  }

  /* 三种关卡形态：出动 / 回收 / 放收交替。
   * 交替关是本作的新东西——同一块甲板上既要放飞又要回收，
   * 所以它同时拥有出动与回收两套控件，只是按选中飞机的状态切换。 */
  function isMixed() { return G.level && G.level.mode === 'mixed'; }
  function isRecov() { return G.level && (G.level.mode === 'recover' || G.level.mode === 'mixed'); }
  /* 有着舰几何 = 收得回飞机。十一关现在都有（返航十一关通用），
   * 但界面上的判断一律走这个函数，而不是散落各处写 G.level.landing。 */
  function hasGear() { return !!(G.level && G.level.landing && G.level.pattern); }
  /* 夜间关：灯光是进场的前置条件。这个判断只在 C04 为真，前三关整段短路。 */
  function isNight() { return !!(G.level && (G.level.night || (G.level.rules && G.level.rules.night))); }
  /* 波次关：窗口是整关的时间骨架。这个判断只在 C05 为真。 */
  function isWave() { return !!(G.level && G.level.mode === 'wave'); }
  /* 关卡里的波浪数组（C05 才有），供 UI 直接读，不用每次进 world */
  function wavesOf() { return (G.level && G.level.waves) || []; }

  /* 损管关：火点是整关的公共状态。这个判断只在 C06 为真。 */
  function isFire() { return !!(G.level && G.level.fires); }
  function firesOf() { return (G.level && G.level.fires) || []; }

  /* 空情关：雷达屏是这一关的主操作面。这个判断只在 C08 为真。
   * 第十一关「自由战役」是它的加码版：同样一块空情显示器、同样一套
   * 拦截与中继规则，只是敌机不再由关卡脚本写好，而是引擎一波波放进来。
   * 所以凡是「要不要用空情那套界面」的地方，两种模式都算数；
   * 凡是「敌机从哪来」的地方，才分开判断（见 isCampaign）。 */
  function isAir() {
    return !!(G.level && (G.level.mode === 'air' || G.level.mode === 'campaign'));
  }
  /* 自由战役：敌机由引擎按波次生成，编队由玩家开局选。
   * 与 C08 的区别只在「敌机从哪来」和「怎么算赢」，
   * 空情界面、拦截、中继、突防这几套东西两边共用。 */
  function isCampaign() { return !!(G.level && G.level.mode === 'campaign'); }
  /* 军用仪表皮肤的画布色板，只在 isAir()（空情关 C08）时启用。
   *
   * 来源是参考图的座舱警告板：底是纯黑，字是荧光绿，告警是品红，
   * 警示是琥珀，辅助读数是青。层次靠「字亮、线暗」分出来，不靠底色深浅——
   * 所以下面每个颜色都配了一个更暗的线色，画框和画字用的是两套。
   *
   * 集中成一个对象而不是散在各函数里：同一个色号甲板、停机位、雷达三处都要用，
   * 散着写以后改一个忘一个，不出一周就对不上。 */
  var MIL = {
    /* ---- 字符：三档亮度，够用且不会花 ---- */
    bright: '#33ff66',    /* 最亮：关键读数、选中的东西 */
    ink: '#7dffa8',       /* 常态标签 */
    dim: 'rgba(63,157,99,.75)',  /* 弱字符：刻度、注记 */
    /* ---- 语义色：只许出现在"该看的地方" ---- */
    amber: '#ffd400',     /* 注意 / 待办 */
    red: '#ff0055',       /* 告警 / 失败 */
    cyan: '#3fffd0',      /* 辅助读数（油、高度这类连续量） */
    /* ---- 面 ---- */
    sea: '#000000',
    grid: 'rgba(51,255,102,.07)',
    hull: '#04120a',
    deck: '#07180e',
    /* ---- 线：一律比字暗一档 ---- */
    line: 'rgba(51,255,102,.22)',
    line2: 'rgba(51,255,102,.42)',
    hullLine: 'rgba(51,255,102,.42)',
    deckLine: 'rgba(51,255,102,.85)',
    seam: 'rgba(51,255,102,.14)',
    ghost: 'rgba(63,157,99,.36)'
  };
  /* 循环出动关：同一架飞机可以回收后再出击。这个判断只在 C09 为真。
   * 读关卡数据而不是 world，因为重置前就要用它写视图标签。 */
  function isCyclic() { return !!(G.level && G.level.rules && G.level.rules.cyclic); }
  /* 关卡里的来袭批次（C08 才有），供 UI 直接读 */
  function airWaves() { return (G.level && G.level.air && G.level.air.waves) || []; }
  /* 空域参数：读关卡数据而不是读 world.air，
  因为重置前就要用它写视图标签（那时 world 还是上一关的）。 */
  function airCfg() { return (G.level && G.level.air) || null; }

  /* 「能飞的那一步整备做完了吗」：挂弹机看弹药，预警机看设备自检。
   * 界面文案与按钮禁用都走这一个判断，免得满屏再抄一遍 ord >= 2。 */
  function isPrepped(ac) {
    if (!ac) return false;
    if (ac.spec && ac.spec.service) return ac.serviced === true;
    return ac.ord >= 2;
  }

  /* 想一想：前四关把 quiz 放在关卡顶层，第五关放在 brief 里。
   * 两种写法都认，免得换关时炸在取字段上。 */
  function quizOf() {
    var lv = G.level;
    if (!lv) return { q: '', a: '' };
    return lv.quiz || (lv.brief && lv.brief.quiz) || { q: '', a: '' };
  }

  /* 舰桥通话：每关预设一串剧情 beats，{ t, who, text }，按任务时间逐条放。
   * 只显示最新一条——剧情要跟着「现在」走，翻旧账是日志的事了；
   * 但也别一次全放出来：开局就把五句话摊在屏上，等于没有剧情。 */
  function dramaBeats() {
    var raw = (G.level && G.level.drama) || [];
    return raw.slice().sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
  }
  function resetDrama() {
    var el = G.el;
    G.dramaList = dramaBeats();
    G.dramaBeat = 0;
    /* 一条通话有两种走法：屏底那行是「播报」，弹窗是「对话」。
     * 播报不打断人——它在看甲板图时从余光里滚过去就够了；
     * 对话要人点一下才继续，所以只给真正需要停下来的节点用：
     * 每关的开场（t = 0，按下「开始」时弹），以及数据里标了 pop 的那几条。
     * 全标 pop 会让一局变成读小说，全不标又回到纯日志。 */
    G.dlgQueue = [];
    G.dlgCur = null;
    G.dlgOpen = false;
    G.dlgMuted = false;
    G.dlgStarted = false;
    if (el && el.dlg_overlay) el.dlg_overlay.hidden = true;
    if (!el) return;
    if (el.brief_drama) el.brief_drama.hidden = G.dramaList.length === 0;
    if (el.drama_who) el.drama_who.textContent = '舰桥';
    if (el.drama_line) {
      el.drama_line.textContent = G.dramaList.length ? '…' : '';
      el.drama_line.classList.remove('hit');
    }
    if (el.drama_count) el.drama_count.textContent = '0 / ' + G.dramaList.length;
  }

  /* 一条 beat 是否该弹窗：开场必弹，其余看数据里有没有 pop。
   * 开场延到玩家按下「开始」才弹（见 toggleRun），否则页面一加载就糊住甲板图。 */
  function wantsDialog(b) {
    return !!(b && (b.pop || (b.t || 0) <= 0));
  }

  function openDialog(beat) {
    var el = G.el;
    if (!el || !el.dlg_overlay) return;
    G.dlgCur = beat;
    if (el.dlg_who) el.dlg_who.textContent = beat.who || '舰桥';
    if (el.dlg_line) el.dlg_line.textContent = beat.text || '';
    if (el.dlg_n) {
      /* 用这条台词自己在剧情表里的序号，而不是「已经放到第几条」——
       * 开场会把紧接着的一条排进队列，那时它还没到点，按 G.dramaBeat 记会显示成 1 / 4。 */
      var list = G.dramaList || [];
      var idx = list.indexOf(beat);
      el.dlg_n.textContent = (idx >= 0 ? idx + 1 : (G.dramaBeat || 0)) + ' / ' + list.length;
    }
    el.dlg_overlay.hidden = false;
    /* 弹窗开着就冻住时间：读一句台词不该花任务时间，
     * 这条规矩也让「先看完再决定」变成一种正当打法。 */
    G.dlgOpen = true;
  }

  function closeDialog() {
    var el = G.el;
    G.dlgOpen = false;
    G.dlgCur = null;
    if (el && el.dlg_overlay) el.dlg_overlay.hidden = true;
    if (el && el.btn_run) el.btn_run.focus && el.btn_run.focus();
  }

  /* 「收到」：队列里还有就接着弹，没有再关掉 */
  function advanceDialog() {
    if (!G.dlgOpen) return;
    if (G.dlgQueue && G.dlgQueue.length) { openDialog(G.dlgQueue.shift()); return; }
    closeDialog();
    sync();
  }

  /* 「跳过」：不只是跳过这一条，是把本关剩下的弹窗全关掉——
   * 已经决定不看剧情的人，每 30 秒被打断一次比完全不弹更烦。 */
  function skipDialogs() {
    G.dlgMuted = true;
    G.dlgQueue = [];
    if (G.dlgOpen) closeDialog();
    sync();
  }

  /* 把一条该弹的通话塞进队列；弹窗已经开着就排队，等这一条读完 */
  function queueDialog(beat) {
    if (G.dlgMuted) return false;
    if (!G.dlgQueue) G.dlgQueue = [];
    if (G.dlgOpen) { G.dlgQueue.push(beat); return true; }
    openDialog(beat);
    return true;
  }

  function stepDrama(t) {
    var el = G.el, L = G.dramaList;
    if (!el || !L || !L.length) return;
    var last = null;
    /* while 而不是 if：掉帧或倍速播时可能有两条同时到期，
     * 一次只放一条会让剧情越落越远。 */
    while (G.dramaBeat < L.length && t + 1e-6 >= (L[G.dramaBeat].t || 0)) {
      last = L[G.dramaBeat];
      G.dramaBeat++;
      /* 到期的每一条都要过一遍弹窗判据，不能只看最后一条：
       * 两条同时到期时，前一条若标了 pop 就被吞掉了。 */
      if (wantsDialog(last) && (last.t || 0) > 0) queueDialog(last);
    }
    if (!last) return;
    if (el.drama_who) el.drama_who.textContent = last.who || '舰桥';
    if (el.drama_line) {
      el.drama_line.textContent = last.text;
      /* 重新触发一次动画：同一条 class 反复加是不动的 */
      el.drama_line.classList.remove('hit');
      void el.drama_line.offsetWidth;
      el.drama_line.classList.add('hit');
    }
    if (el.drama_count) el.drama_count.textContent = G.dramaBeat + ' / ' + L.length;
  }

  /* 开场的对话：玩家第一次按下「开始」时弹，先读台词再走时间 */
  function openIntroDialog() {
    if (G.dlgStarted || G.dlgMuted) return false;
    var L = G.dramaList || [];
    if (!L.length) return false;
    var first = L[0];
    if (!wantsDialog(first) || (first.t || 0) > 0) { G.dlgStarted = true; return false; }
    G.dlgStarted = true;
    /* 开场若已有第二条紧接着（t 很小），一起排进队列，读起来像一段对话 */
    var queued = [];
    for (var i = 1; i < L.length && (L[i].t || 0) <= 20 && L[i].pop; i++) queued.push(L[i]);
    if (queued.length) G.dlgQueue = G.dlgQueue.concat(queued);
    openDialog(first);
    return true;
  }

  /* 停机位是否被占：位上停着飞机、或正有飞机滑进来，编号牌就让位给呼号牌。
   * 判据取内核的三个事实（node / to / orderDest），不另外记一份状态——
   * 画布和内核各记一份迟早会错开。 */
  function spotOccupied(n) {
    var list = G.world ? G.world.aircraft : [];
    for (var i = 0; i < list.length; i++) {
      var ac = list[i];
      if (ac.node === n.id) return true;
      if (ac.to === n.id) return true;
      if (ac.orderDest === n.id) return true;
    }
    return false;
  }

  /* 本关是否混有电子战机：有的话，挂弹位对它是整备位，画布标签与悬停提示都要改口 */
  function hasServiceNode() {
    var list = G.world ? G.world.aircraft : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].spec && list[i].spec.service) return true;
    }
    return false;
  }

  /* 在役弹射位清单：检修的（如 C03 的 1、2 号）不能出现在「滑行到弹射位 …」这类提示里，
  否则学生会照着提示点一个灰按钮。文案与画布、按钮三处都从这一个来源取。 */
  function catsOnline() {
    var out = [];
    if (!G.world) return out;
    var ids = G.world.catsOnline();
    for (var i = 0; i < ids.length; i++) out.push(ids[i].replace('C', ''));
    return out;
  }
  function catListText() {
    var list = catsOnline();
    if (!list.length) return '在役弹射位';
    return '弹射位 ' + list.join(' / ');
  }

  /* ------------------------------------------------------------ 启动 */
  function boot() {
    var ids = ['topbar', 'mission-no', 'mission-name', 'mission-clock', 'btn-run', 'btn-reset',
    'brand-ver', 'help-ver',
    'btn-help', 'btn-help-close', 'sel-speed', 'hud-fps', 'left', 'right', 'center', 'dock',
    'log-float', 'log-head', 'log-count', 'log-toggle', 'log-last',
    'scene', 'scene-wrap', 'view-label', 'op-hint', 'panel-task', 'brief-no', 'task-title',
    'task-subtitle', 'brief-diff', 'brief-min', 'brief-deck', 'brief-desc', 'task-steps',
    'task-goal-hint', 'task-teach', 'task-quiz', 'btn-answer', 'task-answer', 'runs-count',
    'brief-tag', 'quiz-col',
    'brief-drama', 'drama-who', 'drama-line', 'drama-count',
    'dlg-overlay', 'dlg-who', 'dlg-n', 'dlg-line', 'btn-dlg-next', 'btn-dlg-skip',
    'squad-overlay', 'squad-list', 'squad-note', 'btn-squad-start',
    'runs-list', 'runs-empty', 'btn-runs-clear', 'tel-launched', 'tel-ready', 'tel-deck',
    'tel-time', 'tel-incidents', 'tel-servicing', 'deck-state', 'instr-bars', 'instr-cap',
    'sel-tag', 'sel-empty', 'sel-card', 'sel-ops', 'sel-name', 'sel-type', 'sel-state', 'sel-fuel-bar',
    'sel-fuel-tick', 'sel-fuel-sub',
    'sel-fuel', 'sel-ord', 'sel-ord-n', 'sel-hint', 'act-fuel', 'act-arm', 'act-cat1',
    'act-cat2', 'act-cat3', 'act-launch', 'act-elev', 'act-approach', 'act-recall',
    'act-waveoff',
    'act-wire', 'sel-level', 'strip-recover', 'tel-wire-row', 'tel-wire', 'tel-title',
    'light-bar', 'btn-optics', 'btn-deck-off', 'btn-deck-dim', 'btn-deck-full', 'light-state',
    'wave-bar', 'wave-slots', 'wave-state',
    'fire-bar', 'btn-fire-1', 'btn-fire-2', 'btn-fire-3', 'btn-fire-4', 'btn-fire-5', 'fire-state',
    'act-fold', 'strip-arm-txt', 'sel-ord-k',
    'act-intercept', 'radar', 'radar-cv', 'radar-mode', 'radar-sweep',
    'radar-scope', 'radar-rate', 'radar-tracks', 'radar-relay', 'radar-name',
    'radar-friend', 'radar-foe', 'radar-kill', 'radar-leak', 'radar-threat',
    'tel-launched-k', 'tel-ready-k', 'tel-banner', 'tel-banner-text', 'cell-launched',
    'cell-ready', 'cell-deck', 'cell-time', 'panel-alarm', 'alarm-list',
    'alarm-empty', 'alarm-count', 'log-list', 'toast', 'tip', 'help', 'overlay', 'ov-kicker',
    'ov-time', 'ov-title', 'ov-desc', 'ov-stars', 'ov-launched', 'ov-launched-k', 'ov-used', 'ov-incidents',
    'btn-replay', 'btn-close-ov',
    'phase-modal', 'pm-kicker', 'pm-time', 'pm-title', 'pm-desc', 'pm-next', 'btn-phase-go',
    'status-bar', 'hud-air'];
    var i;
    for (i = 0; i < ids.length; i++) G.el[ids[i].replace(/-/g, '_')] = $(ids[i]);

    /* 版本号落到三处：这里只写两处静态位置，
     * 标题里的那一份在 resetWorld() 里拼（标题本身就跟着关卡换）。 */
    if (G.el.brand_ver) G.el.brand_ver.textContent = 'v' + VERSION;
    if (G.el.help_ver) {
      G.el.help_ver.textContent = 'CV-08 飞行甲板 v' + VERSION +
        ' · 十一关 · ' + BUILD + ' · 单文件静态版';
    }

    /* 十一关的关卡数据在这里一次挂好：切关只是换引用，不重新解析脚本 */
    G.levels = {
      c01: root.LEVEL1, c02: root.LEVEL2, c03: root.LEVEL3, c04: root.LEVEL4,
      c05: root.LEVEL5, c06: root.LEVEL6, c07: root.LEVEL7, c08: root.LEVEL8,
      c09: root.LEVEL9, c10: root.LEVEL10, c11: root.LEVEL11
    };
    G.currentId = 'c01';
    G.level = G.levels.c01;
    G.cv = G.el.scene;
    G.ctx = G.cv.getContext('2d');
    G.cam = C.makeCam(G.cv, G.level.field, { pad: 1.02 });
    /* 雷达画布与它的 2d 上下文单独拿一份：主画布的 ctx 每帧都带着相机变换，
    雷达用的是纯屏幕坐标，混用会画到甲板上去。 */
    G.rcv = G.el.radar_cv;
    G.rctx = G.rcv ? G.rcv.getContext('2d') : null;
    G.radarShapes = null;

    bindUi();
    loadRuns();
    resetWorld();
    doResize();
    if (root.location) {
      var h = root.location.hash;
      if (h === '#demo') runDemo();
      else if (h === '#launchdemo') demoLaunch();
      else if (h === '#rolldemo') { setLevel('c02'); demoRoll(); }
      else if (h === '#c04') setLevel('c04');
      else if (h === '#c04demo') { setLevel('c04'); runDemo(); }
      else if (h === '#c02') setLevel('c02');
      else if (h === '#c02demo') { setLevel('c02'); runDemo(); }
      else if (h === '#c03') setLevel('c03');
      else if (h === '#c03demo') { setLevel('c03'); runDemo(); }
      else if (h === '#c05') setLevel('c05');
      else if (h === '#c05demo') { setLevel('c05'); runDemo(); }
      else if (h === '#c06') setLevel('c06');
      else if (h === '#c06demo') { setLevel('c06'); runDemo(); }
      else if (h === '#c07') setLevel('c07');
      else if (h === '#c07demo') { setLevel('c07'); runDemo(); }
      else if (h === '#c08') setLevel('c08');
      else if (h === '#c08demo') { setLevel('c08'); runDemo(); }
      else if (h === '#c09') setLevel('c09');
      else if (h === '#c09demo') { setLevel('c09'); runDemo(); }
      else if (h === '#c10') setLevel('c10');
      else if (h === '#c10demo') { setLevel('c10'); runDemo(); }
      else if (h === '#c11') setLevel('c11');
      else if (h === '#c11demo') { setLevel('c11'); runDemo(); }
    }

    if (root.requestAnimationFrame) root.requestAnimationFrame(frame);
  }

  /* 切换关卡：重建相机（field 不同）并重置世界 */
  /* 自由战役的关卡副本：编队换的是飞机，不是规则。
   * 直接改 root.LEVEL11.aircraft 会把模板改脏——回主菜单再进来，
   * 上一局的编队会变成默认值。所以每次取关卡都现做一份浅拷贝，
   * 只把 aircraft 换掉，rules / air / campaign 全部沿用模板那一份。 */
  function levelFor(lv) {
    if (!lv || lv.mode !== 'campaign' || !lv.squadrons || !lv.squadrons.length) return lv;
    var sq = lv.squadrons[G.squad] || lv.squadrons[0];
    var out = {};
    for (var k in lv) if (Object.prototype.hasOwnProperty.call(lv, k)) out[k] = lv[k];
    out.aircraft = sq.aircraft;
    out.squadron = sq;
    return out;
  }

  /* ---------------------------------------------------- 自由战役：选编队
   * 三步：卡片只「预览」→ 底部按钮「开始」才真正重建世界。
   * 为什么不点一下就开打：编队决定的是整局的牌，误触的代价是重开一局。 */
  function renderSquadList() {
    var el = G.el, list = el.squad_list, src = G.level && G.level.squadrons;
    if (!list || !src) return;
    var html = '', i, sq, j, air;
    for (i = 0; i < src.length; i++) {
      sq = src[i];
      html += '<button type="button" class="squad-opt' +
        (i === G.squadSel ? ' on' : '') + '" data-sq="' + i + '">' +
        '<span class="so-top"><span class="so-name">' + sq.name + '</span>' +
        '<span class="so-tag">' + (sq.tag || '') + '</span></span>' +
        '<span class="so-note">' + (sq.note || '') + '</span>' +
        '<span class="so-air">';
      for (j = 0; j < sq.aircraft.length; j++) {
        air = sq.aircraft[j];
        html += '<i>' + air.callsign + ' · ' + specShort(air.typeId) +
          ' · 油 ' + air.fuel + '% · 弹 ' + air.ord + '</i>';
      }
      html += '</span></button>';
    }
    list.innerHTML = html;
    if (el.squad_note) {
      var cur = src[G.squadSel] || src[0];
      el.squad_note.textContent = cur ? (cur.name + '：' + cur.note) : '';
    }
  }

  function showSquadOverlay(on) {
    var el = G.el;
    if (!el.squad_overlay) return;
    if (on && isCampaign() && G.level.squadrons) {
      G.squadSel = G.squad;
      renderSquadList();
      el.squad_overlay.hidden = false;
      G.state.running = false;
    } else {
      el.squad_overlay.hidden = true;
    }
  }

  function hideSquadOverlay() {
    if (G.el.squad_overlay) G.el.squad_overlay.hidden = true;
  }

  function commitSquadron() {
    G.squad = G.squadSel;
    hideSquadOverlay();
    G.level = levelFor(G.levels[G.currentId] || G.level);
    /* resetWorld 结尾会重新弹编队浮层（重开一局要重问编队）。刚在这里
     * 提交过的这一次要跳过，否则点「开始这一局」之后浮层立刻又盖回来。
     * 用一个一次性的旗子而不是加参数，是为了不让 resetWorld 多一个
     * 只有一处传 true 的分支。 */
    G.squadJustCommitted = true;
    resetWorld();
    G.squadJustCommitted = false;
  }

  /* 切换关卡：重建相机（field 不同）并重置世界 */
  function setLevel(id) {
    var lv = levelFor(G.levels[id]);
    if (!lv) return;
    G.currentId = id;
    G.level = lv;
    G.cam = C.makeCam(G.cv, lv.field, { pad: 1.02 });
    if (G.el.sel_level) G.el.sel_level.value = id;
    /* 空情关（C08）与自由战役（C11）换「军用 CRT」皮肤，其余关卡保持原样。
     * 只挂一个 body 类，样式全写在 css/deck.css 的 .mil 作用域里，
     * 切关时一行 classList.toggle 就能整页换肤，不会漏改。 */
    if (document.body) document.body.classList.toggle('mil', isAir());
    resetWorld();
    doResize();
    showSquadOverlay(isCampaign());
  }

  /* 截图/公开演示用：直接摆出可读状态 */
  function runDemo() {
    G.state.running = true;
    var i, ac;

    /* 分幕剧本（C10）：演示态跑到第二幕「甲板遇袭」的火点刚烧起来、
     * 两支损管队都已派出的那一刻停下来——一张截图同时有火、队伍、
     * 等着整备的飞机，说明这一幕在干什么。
     * 注意这个分支必须放在所有按形态判断的分支之前：
     * C10 顶层开着 cyclic（循环作业），isCyclic() 会在每一幕命中 C09 的演示逻辑，
     * 幕 2 有 fires 会命中损管分支，幕 3 是夜幕、幕 5 是空情——都不对。 */
    if (G.world.phases) {
      var Wd = G.world;
      var d1 = Wd.aircraftById('v1');
      var d2 = Wd.aircraftById('v2');
      var d3 = Wd.aircraftById('v3');
      var runPhase = function (maxSec) {
        var t0 = Wd.t;
        while (Wd.phaseIdx < 1 && Wd.t - t0 < maxSec && !Wd.over) {
          Wd.step(1 / 30);
          demoLoop('phase1');
        }
      };
      var demoLoop = function (mode) {
        var k, a;
        for (k = 0; k < Wd.aircraft.length; k++) {
          a = Wd.aircraft[k];
          if (a.state === 'parked' || a.state === 'ready') {
            /* 第一幕只整备主角 v1：加油位 / 挂弹位各只有一个，
             * 02 / 03 要是也来抢，01 会被堵在加油位出不去。
             * 它们是第二幕「该放的还得放」的活，第二幕一开始再整备。 */
            if (mode === 'phase1' && a !== d1) continue;
            if (a.fuel < 100) { Wd.order(a, 'F'); continue; }
            if (a.ord < 2) { Wd.order(a, 'W'); continue; }
            /* 第二幕整幕压住弹射：launched 是跨幕累计值，贪心弹射
             * 会在火点（幕内 t=20/25）前后凑满架数把这一幕提前打完。 */
            if (mode === 'phase2') continue;
            for (var ci = 0; ci < 3; ci++) {
              var cid = ['C1', 'C2', 'C3'][ci];
              if (!Wd.isOffline(cid) && !Wd.byId[cid].occ && !Wd.byId[cid].reserved) {
                if (Wd.order(a, cid).ok) break;
              }
            }
          }
          if (a.state === 'atCat' && mode === 'phase1' && a === d1 && Wd.canLaunch(a).ok) Wd.launch(a);
        }
        for (k = 0; k < Wd.fires.length; k++) {
          var f = Wd.fires[k];
          if (f.fired && !f.out && !Wd.teamOnFire(f.id) && Wd.idleTeams().length) Wd.dispatch(f.id);
        }
      };
      /* 第一幕：01 缺油缺弹，走完整条整备线再放出去（幕时限 90 s，
       * 全程约 40 s，富余）。02 / 03 原位待命。 */
      if (d1) Wd.order(d1, 'F');
      runPhase(120);
      /* 第二幕：02 补油、03 补弹，火在幕内 t=20/25 烧起来、两支损管队
       * 随即派出。02 备好（t≈14）就停：两处火都烧着、队都已到位、
       * 03 多半还被 A1 的火堵在半路——「A1 是挂弹位的必经之路」
       * 正是这一幕要教的判断，截图停在这个局面最有说服力。 */
      var t1 = Wd.t;
      while (Wd.phaseIdx === 1 && Wd.t - t1 < 90 && !Wd.over) {
        Wd.step(1 / 30);
        demoLoop('phase2');
        var allFired = Wd.fires.length === 2 && Wd.fires.every(function (f) { return f.fired; });
        var allCovered = Wd.fires.every(function (f) { return f.out || Wd.teamOnFire(f.id); });
        var prepped = !d2 || d2.fuel >= 100;
        if (allFired && allCovered && prepped) break;
      }
      /* 幕间过场事件不出弹窗（演示态不要停下来读字）：
       * 排空事件队列，界面直接按第二幕刷新。 */
      Wd.takeEvents();
      applyPhaseUI();
      if (d2) select(d2);
      G.state.running = false;
      G.el.btn_run.textContent = '继续';
      G.el.op_hint.textContent = '两支损管队正在灭火 · 游隼 02 已备好待命，火让开路就放';
      addLog('info', '演示态：第 2 幕「甲板遇袭」——A1 / A5 起火，损管队已出动');
      sync();
      draw();
      return;
    }

    /* 空情关：雷达上要同时有「一批已交战、一批在推、一批还没来」，
     * 这样一张截图就能说明这块屏在干什么。
     *
     * 顺序刻意照正解走：先放哨兵，再放战斗机。
     * 演示态如果自己都不按正解放，就很难看出「先放眼睛」到底改变了什么——
     * 哨兵在空中时右上角的中继读数会变绿、转场读数从 9 s 变 4 s，
     * 这两个数才是这一关真正要展示的东西。 */
    if (isAir()) {
      var W = G.world;
      /* 演示态一律按「世界时间 / 真实状态」推进，不写死帧数。
       * 早先写的是 for (i = 0; i < 900 && gw.state !== 'ready'; ...)，
       * 而哨兵整备（设备自检 10 s + 从 P2 滑到挂弹位的路）实测要 31.1 s = 933 帧，
       * 900 帧的循环先到上限退出，后面的 order('C1') 就被「正在整备」挡回，
       * 于是演示态一架预警机都没飞起来、中继读数始终是灰的。
       * 帧数上限是最容易被参数改动悄悄突破的东西，这里改成按秒给预算。 */
      var untilState = function (ac, st, maxSec) {
        var t0 = W.t;
        while (ac.state !== st && W.t - t0 < maxSec && !W.over) W.step(1 / 30);
        return ac.state === st;
      };
      var stepTo = function (t2) {
        var n = 0;
        while (W.t < t2 && n++ < 30000 && !W.over) W.step(1 / 30);
      };
      var a1 = W.aircraftById('v1');
      var gw = W.aircraft.filter(function (x) { return x.spec && x.spec.relay; })[0];
      /* 先放战斗机：它满油满弹、就在 1 号停机位，是唯一赶得上第一批的。
       * 演示态要展示的是「雷达上有活可干」，不是「正解顺序」——
       * 先放哨兵的话第一批必然在哨兵滑行途中就突防了，屏上只剩一条告警。 */
      if (a1) {
        W.order(a1, 'C3');
        if (untilState(a1, 'atCat', 120)) {
          W.launch(a1);
          untilState(a1, 'airborne', 10);
        }
      }
      /* 哨兵：整备（设备自检，不是挂弹）→ 只能上 1 号位 → 到弹射位展开机翼 → 弹射。
       * 四步一步都不能省，这就是它真实的成本，也是演示态真正要展示的东西：
       * 它一升空，右上角中继读数变绿、转场读数从 9 s 变 4 s。 */
      if (gw) {
        W.order(gw, 'W');
        if (untilState(gw, 'ready', 120)) {
          W.order(gw, 'C1');
          if (untilState(gw, 'atCat', 150)) {
            W.setFold(gw, false);
            var f = 0;
            while (gw.folded && f++ < 200) W.step(1 / 30);
            W.launch(gw);
            untilState(gw, 'airborne', 10);
          }
        }
      }
      /* 推过第一批来袭（70 s），让雷达上有活目标 */
      stepTo(74);
      var foes = W.air.inbound.filter(function (x) { return x.state === 'inbound' && W.seen(x); });
      /* 同扇区才拦得动（跨扇区要中继引导，那是另一条规则），
       * 所以给 a1 挑一个同扇区的目标；没有就换扇区 */
      var tgt = null, k;
      for (k = 0; k < foes.length; k++) {
        if (foes[k].sector === a1.sector) { tgt = foes[k]; break; }
      }
      if (!tgt && foes.length) tgt = foes[0];
      if (tgt && a1 && a1.state === 'airborne') {
        if (tgt.sector !== a1.sector) { a1.sector = tgt.sector; a1.sectorTo = null; a1.transit = 0; }
        G.selTarget = tgt;
        W.intercept(a1.id, tgt.id);
      }
      /* 再推到第二批开窗（140 s）之后：一屏上必须同时有「打到一半的」
       * 和「刚进来的」，雷达的空情才不是空的。 */
      stepTo(146);
      var foes2 = W.air.inbound.filter(function (x) {
        return x.state === 'inbound' && W.seen(x) && (!G.selTarget || x.id !== G.selTarget.id);
      });
      if (foes2.length && a1 && a1.ord > 0) {
        G.selTarget = foes2[0];
        W.intercept(a1.id, foes2[0].id);
      }
      /* 再给 3 秒：咬住的那架还在交战（黄叉 + 环），另一架仍是红三角 */
      var j3;
      for (j3 = 0; j3 < 90; j3++) W.step(1 / 30);
      select(a1 || null);
      G.state.running = false;
      G.el.btn_run.textContent = '继续';
      G.el.op_hint.textContent = '点雷达上的红点选中目标 · 再点「拦截」';
      var asd = W.airStatus();
      addLog('info', '演示态：' + W.airFriendlies().length + ' 架在空中，' + asd.engaged +
      ' 个目标已被咬住，另一路仍在推（中继' + (asd.relayOn ? '已建立' : '未建立') + '）');
      sync();
      draw();
      return;
    }

    /* 损管关：五处火已经在烧，两支队伍都派出去了，
     * 右边选中的是一架被火挡在甲板上的飞机——画面里同时有「火、人、被堵的路」。 */
    if (isFire()) {
      /* 火在 60 s 同时烧起，所以必须真的推到那一刻 */
      for (i = 0; i < 2200 && G.world.activeFires().length < 5; i++) G.world.step(1 / 30);
      var fs = G.world.activeFires();
      if (fs.length > 3) G.world.dispatch(fs[3].id);   /* A5 · 1 号弹射位入口 */
      if (fs.length > 4) G.world.dispatch(fs[4].id);   /* A1 · 挂弹位通道 */
      for (i = 0; i < 90; i++) G.world.step(1 / 30);
      select(G.world.aircraftById('v2'));
      /* 不暂停：横幅的优先级是「暂停」在最前，一暂停就只剩「空格继续」，
      而这一页要展示的正是「哪条路被烧断了、队伍在哪」。 */
      G.el.op_hint.textContent = '点击甲板上的火点派损管队 · 两支队伍只够救两处';
      addLog('info', '演示态：五处起火，两支队伍已派出，挂弹位通道与 1 号弹射位正在灭火');
      sync();
      draw();
      return;
    }

    /* 循环出动关：演示态必须展示「同一架飞机回头再来一趟」这件事本身。
     * 画面里要同时有：一架刚被拖离着舰区、正在往加油位走的回收机，
     * 和另一架已经在弹射位上就绪的飞机。这两件事同框，
     * 才看得出「甲板是一条产线，不是一张清单」。 */
    if (isCyclic()) {
      var Wc = G.world;
      var waitState = function (ac, st, maxSec) {
        var t0 = Wc.t;
        while (ac.state !== st && Wc.t - t0 < maxSec && !Wc.over) Wc.step(1 / 30);
        return ac.state === st;
      };
      var deckAc = Wc.aircraftById('v2');      /* 甲板上那架，先放它出去 */
      var backAc = Wc.aircraftById('v3');      /* 空中那架，是这一局的回头客 */
      /* 1) 甲板那架：挂弹 → 上 1 号位 → 弹射。它会成为「第 1 架次」。
       *    先放它，是为了让后面回收的那架落地时，甲板上已经有一架在等着接位——
       *    循环出动的时间账全在这种重叠里。 */
      if (deckAc) {
        if (!Wc.isPrepped(deckAc)) {
          Wc.order(deckAc, 'W');
          waitState(deckAc, 'ready', 120);
        }
        Wc.order(deckAc, 'C1');
        if (waitState(deckAc, 'atCat', 120)) {
          Wc.launch(deckAc);
          waitState(deckAc, 'airborne', 10);
        }
      }
      /* 2) 空中那架：让它进场、拦阻、落地。落地那一刻它就是「已回收」。 */
      if (backAc) {
        Wc.approach(backAc);
        waitState(backAc, 'landed', 60);
        /* 3) 落地后第一件事永远是把它拖离着舰区——
         *    它停在 LZ 上，下一架就接不回来。这一关这条规矩一点没松。 */
        Wc.order(backAc, 'F');
        waitState(backAc, 'fueling', 40);
        waitState(backAc, 'ready', 40);
        /* 4) 加满油不算备好：还得挂弹。这一步走完，同一架就又能上弹射器了。 */
        Wc.order(backAc, 'W');
        if (waitState(backAc, 'ready', 60)) {
          Wc.order(backAc, 'C2');
          waitState(backAc, 'atCat', 120);
        }
      }
      /* 停在「它已经在弹射位上、随时可以再飞一趟」这一刻。
       * 不替玩家按下去，是因为这一下正是整关的题眼。 */
      select(backAc || deckAc);
      G.state.running = false;
      G.el.btn_run.textContent = '继续';
      G.el.op_hint.textContent = '同一架已经备好、就在弹射位上 · 点「放飞」就是第二趟';
      addLog('info', '演示态：游隼 03 回收后已重新挂弹、回到 C2，' +
      '出动 ' + Wc.launched + ' 架次、回收 ' + Wc.recovered + ' 架次');
      sync();
      draw();
      return;
    }

    /* 交替关：一边有飞机正在进近，一边有一架已在弹射位就绪。
     * 这正是本关的核心画面——同一块甲板上两件事同时在发生。 */
    if (G.level.mode === 'mixed') {
      var launcher = G.world.aircraftById('v2');
      var inbound = G.world.aircraftById('v4');
      if (launcher) {
        /* 先补弹：这一关甲板只有一块，整备必须与接机并行才有意义 */
        G.world.order(launcher, 'W');
        for (i = 0; i < 2400 && launcher.state !== 'ready'; i++) G.world.step(1 / 30);
      }
      if (inbound) G.world.approach(inbound);
      /* 推到进近后段：这时机头已经压进斜角甲板，画面里看得出「它就快压上弹射位了」 */
      for (i = 0; i < 330; i++) G.world.step(1 / 30);
      select(launcher || inbound);
      G.state.running = false;
      G.el.op_hint.textContent = '点击飞机下达指令 · 甲板同一时间只能做一件事';
      addLog('info', '演示态：游隼 02 已挂弹待发，游隼 04 正沿斜角甲板进近');
      sync();
      draw();
      return;
    }

    /* 波次关演示：第 1 波已经放出、第 2 波还没开窗。
     * C05 只要求「放够两架同型机」，C07 要求「按编成凑包」，
     * 所以这里不能写死机型——按本关第 1 波的 needMap 现找一架该型的飞机。 */
    if (G.level.mode === 'wave') {
      var firstNeed = G.world.waves[0].needMap || {};
      var firstType = Object.keys(firstNeed)[0];
      var flyer = null, sentry = null, j;
      for (j = 0; j < G.world.aircraft.length; j++) {
        var cand = G.world.aircraft[j];
        if (!flyer && cand.typeId === firstType) { flyer = cand; continue; }
        /* 选中卡上要停一架「还得动手」的飞机：
         * 折叠翼机型最能说明问题（要先折翼才能滑行），没有就选第二波的机。 */
        if (!sentry && cand.typeId !== firstType && cand.spec.fold) sentry = cand;
      }
      if (!sentry) {
        var secondNeed = (G.world.waves[1] && G.world.waves[1].needMap) || {};
        var secondType = Object.keys(secondNeed)[0];
        for (j = 0; j < G.world.aircraft.length; j++) {
          var c2 = G.world.aircraft[j];
          if (!sentry && c2.typeId === secondType && c2 !== flyer) sentry = c2;
        }
      }
      if (flyer) {
        /* 让演示里的第 1 波真的记账：把该备的都备齐再送上去 */
        if (flyer.fuel < 100) {
          G.world.order(flyer, 'F');
          for (i = 0; i < 2400 && flyer.state !== 'ready'; i++) G.world.step(1 / 30);
        }
        if (!G.world.isPrepped(flyer)) {
          G.world.order(flyer, 'W');
          for (i = 0; i < 2400 && flyer.state !== 'ready'; i++) G.world.step(1 / 30);
        }
        var demoCat = (flyer.spec.cats && flyer.spec.cats[0]) || 'C1';
        G.world.order(flyer, demoCat);
        for (i = 0; i < 2400 && flyer.state !== 'atCat'; i++) G.world.step(1 / 30);
        if (flyer.spec.fold && flyer.folded) G.world.setFold(flyer, false);
        G.world.launch(flyer);
        for (i = 0; i < 60; i++) G.world.step(1 / 30);
      }
      select(sentry || flyer);
      G.state.running = false;
      G.el.op_hint.textContent = sentry && sentry.spec.fold
      ? '点击飞机下达指令 · 折翼机要先「折起机翼」才能滑行'
      : '点击飞机下达指令 · 波次要按编成凑齐，不是放够架数就行';
      addLog('info', '演示态：第 1 波已放出 ' + (G.world.waves[0].got || 0) + ' / ' +
      G.world.waves[0].need + '，还差 ' +
      ((G.world.waves[0].needMap && Object.keys(G.world.waves[0].needMap)[0]) === 'ew08'
      ? '第 2 波的重锤' : '下一波'));
      sync();
      draw();
      return;
    }

    if (G.level.mode === 'recover') {
      /* 夜间关：先把灯调对，否则 approach 会被灯光拦下，演示画面就停在原地了 */
      if (isNight()) {
        G.world.setOptics(true);
        G.world.setDeckLight('dim');
      }
      /* 先挪开占位机，再放一架进场，展示进近与拦阻索重设 */
      var b1 = G.world.aircraftById('v5'), b2 = G.world.aircraftById('v6');
      if (b1) G.world.order(b1, 'PB1');
      if (b2) G.world.order(b2, 'PB2');
      for (i = 0; i < 260; i++) G.world.step(1 / 30);
      ac = G.world.aircraftById('v1');
      select(ac);
      G.world.approach(ac);
      for (i = 0; i < 200; i++) G.world.step(1 / 30);
      G.state.running = false;
      G.el.op_hint.textContent = isNight()
      ? '点击空中飞机选择 · 灯调对了才能放一架降落'
      : '点击空中飞机选择 · 「允许进场」放一架降落';
      addLog('info', isNight()
      ? '演示态：助降灯已开、甲板照明调暗，游隼 01 正在进近'
      : '演示态：游隼 01 正在进近，着舰区已清空');
      sync();
      draw();
      return;
    }
    ac = G.world.aircraftById('v1');
    select(ac);
    G.world.order(ac, 'F');
    for (i = 0; i < 75; i++) G.world.step(1 / 30);
    G.state.running = false;
    G.el.op_hint.textContent = '点击飞机选择 · 点击站位下达指令';
    addLog('info', '演示态：游隼 01 正在滑行至加油位');
    sync();
    draw();
  }

  /* 截图用：#launchdemo 停在弹射后半段，能看到尾焰与速度读数 */
  function demoLaunch() {
    var ac = G.world.aircraftById('v4');
    if (ac) {
      select(ac);
      G.world.order(ac, 'C2');
      var guard = 0;
      while (ac.state !== 'atCat' && guard++ < 3000) G.world.step(1 / 30);
      var r = G.world.launch(ac);
      if (r.ok) {
        /* 推进到弹射段的 3.0 / 4.0，尾焰最长、读数最高 */
        var i;
        for (i = 0; i < 90; i++) G.world.step(1 / 30);
        addLog('info', '演示态：游隼 04 正在弹射，速度 ' +
        Math.round(G.world.speedOf(ac) * 3.6) + ' km/h');
      }
    }
    G.state.running = false;
    G.el.op_hint.textContent = '点击飞机选择 · 点击站位下达指令';
    sync();
    draw();
  }

  /* 截图用：#rolldemo 停在拦阻滑跑中段 */
  function demoRoll() {
    var b1 = G.world.aircraftById('v5'), b2 = G.world.aircraftById('v6');
    if (b1) G.world.order(b1, 'PB1');
    if (b2) G.world.order(b2, 'PB2');
    var i, guard = 0;
    while (guard++ < 1200) G.world.step(1 / 30);
    var ac = G.world.aircraftById('v1');
    if (ac) {
      select(ac);
      G.world.approach(ac);
      /* 进近 14 s 走完，再推进 1.2 s 进入滑跑前段 */
      guard = 0;
      while (ac.state === 'approach' && guard++ < 900) G.world.step(1 / 30);
      for (i = 0; i < 36; i++) G.world.step(1 / 30);
      addLog('info', '演示态：游隼 01 拦阻滑跑，速度 ' +
      Math.round(G.world.speedOf(ac) * 3.6) + ' km/h');
    }
    G.state.running = false;
    G.el.op_hint.textContent = '点击空中飞机选择 · 「允许进场」放一架降落';
    sync();
    draw();
  }

  function bindUi() {
    var el = G.el;
    el.btn_run.addEventListener('click', toggleRun);
    el.btn_reset.addEventListener('click', resetWorld);
    el.btn_help.addEventListener('click', function () { el.help.hidden = false; });
    el.btn_help_close.addEventListener('click', function () { el.help.hidden = true; });
    el.btn_runs_clear.addEventListener('click', function () { G.runs = []; saveRuns(); renderRuns(); toast('出动记录已清空'); });
    el.btn_answer.addEventListener('click', function () {
      el.task_answer.hidden = false;
      el.task_answer.textContent = quizOf().a;
    });
    /* 编队浮层用事件委托：卡片是每局现拼的，逐个 addEventListener
     * 会在换编队时留下一串指向旧节点的监听器。 */
    if (el.squad_list) {
      el.squad_list.addEventListener('click', function (ev) {
        var t = ev.target;
        while (t && t !== el.squad_list && !t.getAttribute('data-sq')) t = t.parentNode;
        if (!t || t === el.squad_list) return;
        G.squadSel = parseInt(t.getAttribute('data-sq'), 10) || 0;
        renderSquadList();
      });
    }
    if (el.btn_squad_start) {
      el.btn_squad_start.addEventListener('click', function () { commitSquadron(); });
    }
    el.btn_replay.addEventListener('click', function () {
      el.overlay.hidden = true;
      resetWorld();
    });
    el.btn_close_ov.addEventListener('click', function () {
      el.overlay.hidden = true;
      G.state.overlayClosed = true;
    });
    /* 分幕过场：点「继续」关闭弹窗、恢复运行、按新幕刷新界面 */
    el.btn_phase_go.addEventListener('click', function () {
      el.phase_modal.hidden = true;
      if (G.world.over || G.state.ended) return;
      G.state.running = true;
      el.btn_run.textContent = '暂停';
      el.btn_run.classList.add('on');
      applyPhaseUI();
    });

    el.sel_speed.addEventListener('change', function () {
      G.state.scale = Number(el.sel_speed.value) || 1;
    });

    el.act_fuel.addEventListener('click', function () { orderSelected('F'); });
    el.act_arm.addEventListener('click', function () { orderSelected('W'); });
    el.act_cat1.addEventListener('click', function () { orderSelected('C1'); });
    el.act_cat2.addEventListener('click', function () { orderSelected('C2'); });
    el.act_cat3.addEventListener('click', function () { orderSelected('C3'); });
    el.act_launch.addEventListener('click', function () { tryLaunch(); });
    el.act_fold.addEventListener('click', function () { tryFold(); });
    el.act_elev.addEventListener('click', function () { tryElevator(); });
    el.act_approach.addEventListener('click', function () { tryApproach(); });
    el.act_recall.addEventListener('click', function () { tryRecall(); });
    el.act_waveoff.addEventListener('click', function () { tryWaveOff(); });
    el.act_wire.addEventListener('click', function () { tryResetWire(); });
    el.act_intercept.addEventListener('click', function () { tryIntercept(); });

    /* 夜间灯光：三项都是「甲板级」操作，不需要先选飞机 */
    el.btn_optics.addEventListener('click', function () {
      var r = G.world.setOptics(!G.world.lights.optics);
      if (!r.ok) toast(r.msg);
      sync(); draw();
    });
    el.btn_deck_off.addEventListener('click', function () { setDeckLight('off'); });
    el.btn_deck_dim.addEventListener('click', function () { setDeckLight('dim'); });
    el.btn_deck_full.addEventListener('click', function () { setDeckLight('full'); });

    /* 损管条：五个按钮对应关卡 fires 数组的五处火，不需要先选飞机 */
    for (var fi = 0; fi < 5; fi++) {
      (function (idx) {
        var b = el['btn_fire_' + (idx + 1)];
        if (!b) return;
        b.addEventListener('click', function () { tryDispatch(idx); });
      })(fi);
    }

    el.sel_level.addEventListener('change', function () {
      setLevel(el.sel_level.value);
    });

    G.cv.addEventListener('click', onCanvasClick);
    G.cv.addEventListener('mousemove', onCanvasMove);
    G.cv.addEventListener('mouseleave', hideTip);
    /* 雷达是第二块画布，单独一套点击：它的坐标是极坐标摊平后的屏幕像素，
    和甲板相机没有任何关系，混在一个监听里迟早算错。 */
    if (G.rcv) G.rcv.addEventListener('click', onRadarClick);

    document.addEventListener('keydown', onKey);

    /* 通话弹窗：两个按钮，语义分工要清楚——
     * 「收到」是继续（队列里还有下一条就接着弹），
     * 「跳过」是本关剩下的都不弹了（播报照旧，只是不再打断）。
     * 只留「收到」会让人每次都得读；只留「跳过」又会被当成关闭窗口用。 */
    if (el.btn_dlg_next) el.btn_dlg_next.addEventListener('click', function () { advanceDialog(); });
    if (el.btn_dlg_skip) el.btn_dlg_skip.addEventListener('click', function () { skipDialogs(); });
    root.addEventListener('resize', doResize);

    el.alarm_list.addEventListener('click', function (ev) {
      var li = ev.target && ev.target.closest ? ev.target.closest('li') : null;
      if (!li) return;
      var id = li.getAttribute && li.getAttribute('data-ac');
      if (id) {
        var ac = G.world.aircraftById(id);
        if (ac) { select(ac); }
      }
    });
    /* 编队条：点一行 = 在甲板上点那架飞机。
     * 用事件委托而不是给每行挂监听——行是每次换关重建的，
     * 直接挂会在重建后指向已经扔掉的节点。 */
    if (el.hud_air) {
      el.hud_air.addEventListener('click', function (ev) {
        var row = ev.target && ev.target.closest ? ev.target.closest('.hud-row') : null;
        if (!row) return;
        var id = row.getAttribute('data-id');
        if (!id) return;
        var ac = G.world.aircraftById(id);
        if (ac) select(ac);
      }

      );
    }

    /* 日志浮窗：拖动 + 收起。
     * 位置一旦拖过就改用 left/top 记在 style 上（初始是贴右下角），
     * 拖动时按画布外框夹一下——不夹的话往右拖出画布就再也抓不回来。
     * 收起后高度只剩标题栏，要重新夹一遍，否则展开时下半截还在画布外面。 */
    if (el.log_head && el.log_float) {
      var drag = null;
      el.log_head.addEventListener('pointerdown', function (ev) {
        if (ev.target && ev.target.id === 'log-toggle') return;
        var box = el.log_float;
        var host = el.scene_wrap || box.parentNode;
        var b = box.getBoundingClientRect();
        var hb = host.getBoundingClientRect ? host.getBoundingClientRect() : { left: 0, top: 0 };
        drag = {
          dx: (ev.clientX || 0) - (b.left - hb.left),
          dy: (ev.clientY || 0) - (b.top - hb.top),
          w: b.width, h: b.height
        };
        box.style.left = (b.left - hb.left) + 'px';
        box.style.top = (b.top - hb.top) + 'px';
        box.style.right = 'auto';
        box.style.bottom = 'auto';
        box.classList.add('dragging');
        if (ev.preventDefault) ev.preventDefault();
      });
      document.addEventListener('pointermove', function (ev) {
        if (!drag) return;
        var box = el.log_float;
        var host = el.scene_wrap || box.parentNode;
        var hb = host.getBoundingClientRect ? host.getBoundingClientRect() : { width: 0, height: 0 };
        var x = (ev.clientX || 0) - drag.dx;
        var y = (ev.clientY || 0) - drag.dy;
        var maxX = Math.max(0, (hb.width || 0) - drag.w - 4);
        var maxY = Math.max(0, (hb.height || 0) - drag.h - 4);
        box.style.left = Math.min(Math.max(4, x), maxX) + 'px';
        box.style.top = Math.min(Math.max(4, y), maxY) + 'px';
      });
      document.addEventListener('pointerup', function () {
        if (!drag) return;
        drag = null;
        el.log_float.classList.remove('dragging');
      });
      el.log_toggle.addEventListener('click', function () {
        var on = el.log_float.classList.toggle('collapsed');
        el.log_toggle.textContent = on ? '展开' : '收起';
        clampFloat();
      });
    }
  }

  /* 把浮窗夹回画布可视范围。只有被拖动过（style.left 有值）才需要管，
   * 没拖过的浮窗靠 right/bottom 自己贴边，窗口变窄时也跟着变。 */
  function clampFloat() {
    var el = G.el, box = el.log_float;
    if (!box || !box.style || !box.style.left) return;
    var host = el.scene_wrap || box.parentNode;
    var hb = host.getBoundingClientRect ? host.getBoundingClientRect() : null;
    if (!hb) return;
    var w = box.offsetWidth || 0, h = box.offsetHeight || 0;
    var x = Math.min(Math.max(4, parseFloat(box.style.left) || 0), Math.max(0, hb.width - w - 4));
    var y = Math.min(Math.max(4, parseFloat(box.style.top) || 0), Math.max(0, hb.height - h - 4));
    box.style.left = x + 'px';
    box.style.top = y + 'px';
  }
  /* ------------------------------------------------------------ 重置 */
  function resetWorld() {
    var el = G.el, recover = G.level.mode === 'recover', mixed = G.level.mode === 'mixed',
    wave = G.level.mode === 'wave', fire = isFire(), air = isAir();
    G.world = new K.World(G.level);
    G.sel = null;
    G.selTarget = null;
    G.hover = null;
    G.hoverNode = null;
    G.alarms = [];
    G.state.running = false;
    G.state.ended = false;
    G.state.overlayClosed = false;
    G.acc = 0;
    G.uiT = 0;

    el.mission_no.textContent = G.level.no;
    el.mission_name.textContent = G.level.name;
    el.brief_no.textContent = G.level.no;
    el.task_title.textContent = G.level.name;
    el.task_subtitle.textContent = G.level.subtitle;
    el.brief_diff.textContent = G.level.diff;
    el.brief_min.textContent = isCampaign() ? '无时限' : fmtTime(G.level.timeLimit);
    el.brief_deck.textContent = 'CV-08';
    el.brief_desc.textContent = G.level.brief.desc;
    el.task_teach.textContent = G.level.brief.teach;
    el.task_quiz.textContent = quizOf().q;
    el.brief_tag.textContent = G.level.no;
    /* C05/C07/C08 没有「想一想」，空标题留在底栏里只是噪音 */
    el.quiz_col.hidden = !quizOf().q;
    el.task_answer.hidden = true;
    el.task_answer.textContent = '';
    resetDrama();
    el.overlay.hidden = true;
    el.help.hidden = true;
    el.toast.classList.remove('show');
    el.tip.hidden = true;
    document.title = 'CV-08 飞行甲板 · ' + G.level.name + ' · v' + VERSION;

    /* 回收关与出动关的标签不同；交替关两者都要 */
    el.tel_title.textContent = air ? '空情遥测' : (fire ? '损管遥测' : (wave ? '波次遥测' : (mixed ? '放收遥测' : (recover ? '回收遥测' : '甲板遥测'))));
    el.tel_launched_k.textContent = wave ? '已放飞' : (mixed ? '已放飞' : (recover ? '已回收' : '已放飞'));
    el.tel_ready_k.textContent = air ? '击落' : (fire ? '已灭火' : (wave
    ? '本波进度'
    : (mixed ? '已回收' : (recover ? '空中待回收' : '可出动'))));
    el.strip_recover.hidden = !(recover || mixed);
    /* 图例里的「挂弹位」跟着机种改口：本关有电子战机时它是「整备位」 */
    if (el.strip_arm_txt) el.strip_arm_txt.textContent = hasServiceNode() ? '整备 / 挂弹位' : '挂弹位';
    /* 拦阻索读数：只要这一关收得回飞机就要看得见。返航十一关通用之后，
     * 任何一关都可能接一架回来，而接完一架拦阻索就被拉出去了——
     * 那行字是玩家唯一能看出「为什么接不了下一架」的地方。
     * （回收图例仍只给回收/交替关：它讲的是「空中待机梯队」，
     * 其它关能收机，但没有「排队等进场」这件事。） */
    if (el.tel_wire_row) el.tel_wire_row.hidden = !hasGear();
    el.light_bar.hidden = !isNight();
    el.wave_bar.hidden = !wave;
    el.fire_bar.hidden = !fire;
    /* 空情关才把雷达从底栏里亮出来。其余关它整个 hidden，
    连布局都不参与——底栏宽度有限，多一块不用的面板就是多挤一行日志。 */
    /* 雷达十一关常驻。底栏现在只剩它这一块：空情关看敌人，
     * 其余关看「甲板外面还有几架、在哪个方位」。
     * 藏起来会让底栏整条消失（#dock 的 :not(:has()) 规则），
     * 画布白白矮一截，而雷达本身对每一关都有话可说。 */
    el.radar.hidden = false;
    G.radarShapes = null;
    G.radarTrail = {};
    G.trackKey = null;
    el.instr_cap.textContent = air ? '出动进度' : (wave ? '出动进度' : (mixed ? '放收进度' : (recover ? '回收进度' : '出动进度')));
    /* 分幕剧本（C10）自带幕名：世界建好就带第一幕投影，视图标签直接用它 */
    el.view_label.textContent = (G.world && G.world.phases)
    ? 'CV-08 · 毕业考 · 第 ' + (G.world.phaseIdx + 1) + ' 幕 · ' + (G.world.ph ? G.world.ph.name : '')
    : isNight()
    ? 'CV-08 · 第 3 甲板 · 夜间回收'
    : air
    ? (isCampaign() ? 'CV-08 · 第 3 甲板 · 自由战役' : 'CV-08 · 第 3 甲板 · 空中警戒')
    : fire
    ? 'CV-08 · 第 3 甲板 · 带伤作业'
    : (isCyclic()
    ? 'CV-08 · 第 3 甲板 · 循环出动'
    : wave
    ? 'CV-08 · 第 3 甲板 · 波次出动'
    : (mixed
    ? 'CV-08 · 第 3 甲板 · 放收交替'
    : (recover
    ? 'CV-08 · 第 3 甲板 · 回收作业'
    : 'CV-08 · 第 3 甲板 · 俯视')));

    el.btn_run.textContent = '开始';
    el.btn_run.classList.remove('on');
    el.log_list.innerHTML = '';
    if (el.log_count) el.log_count.textContent = '0';
    if (el.log_last) el.log_last.textContent = '等待开始';
    var tail = fire
    ? ' · ' + firesOf().length + ' 处起火点，损管队 ' + ((G.level.dc && G.level.dc.teams) || 2) + ' 支'
    : (air
    ? ' · ' + airWaves().length + ' 批来袭，' + ((G.level.air && G.level.air.sectors) || 4) + ' 个扇区'
    : (wave
    ? ' · ' + wavesOf().length + ' 个波次窗口，共 ' + G.world.aircraft.length + ' 架'
    : (mixed
    ? ' · 放飞 ' + (G.level.launchGoal || 3) + ' 架 + 回收 ' + (G.level.recoverGoal || 3) + ' 架'
    : (recover
    ? ' · 回收全部 ' + (G.level.recoverGoal || 4) + ' 架'
    : ' · 放飞全部 ' + G.world.aircraft.length + ' 架'))));
    addLog('info', G.level.no + ' ' + G.level.name + ' · 时限 ' + fmtTime(G.level.timeLimit) + tail);
    renderAlarms();

    buildSteps();
    renderRuns();
    sync();
    draw();
    /* 自由战役：重置之后回到「选编队」——重开一局本来就该重问编队。
     * 放在这里而不是绑在某个按钮上，是因为结算页的「再来一局」也走 resetWorld，
     * 两条入口共用一条路径才不会一条问一条不问。 */
    if (isCampaign() && !G.squadJustCommitted) showSquadOverlay(true);
  }

  function buildSteps() {
    var el = G.el, list = el.task_steps, i, s, li, tick, body, main, sub;
    list.innerHTML = '';
    for (i = 0; i < G.level.steps.length; i++) {
      s = G.level.steps[i];
      li = document.createElement('li');
      li.setAttribute('data-step', s.id);
      tick = document.createElement('span');
      tick.className = 'tick';
      body = document.createElement('div');
      body.className = 't-text';
      /* 正文与注脚分成两个 span：完成态的删除线只该划掉正文。
         直接挂在 .t-text 上会把行内的注脚一起划穿——text-decoration 会
         传给后代且子元素无法取消，于是那一行看着像两段字叠在一起。 */
      main = document.createElement('span');
      main.className = 't-main';
      main.textContent = s.text;
      sub = document.createElement('span');
      sub.className = 't-sub';
      sub.textContent = s.sub || '';
      body.appendChild(main);
      body.appendChild(sub);
      li.appendChild(tick);
      li.appendChild(body);
      list.appendChild(li);
    }
  }

  /* ------------------------------------------------------------ 帧循环 */
  function frame(ts) {
    var now = ts || 0;
    if (!G.last) G.last = now;
    var real = (now - G.last) / 1000;
    G.last = now;
    if (!isFinite(real) || real < 0) real = 0;
    real = Math.min(real, 0.12);

    G.fpsN++;
    G.fpsT += real;
    if (G.fpsT >= 0.5) {
      G.state.fps = Math.round(G.fpsN / G.fpsT);
      G.fpsN = 0;
      G.fpsT = 0;
      G.el.hud_fps.textContent = G.state.fps + ' fps';
    }

    /* 弹窗开着就不走时间：读台词、想下一步都不该算在任务秒数里。
     * 冻结放在这里而不是把 running 置假，是为了「收到」之后能原地接着跑，
     * 不用玩家再按一次开始。 */
    if (G.state.running && !G.state.ended && !G.dlgOpen) {
      G.acc += real * G.state.scale;
      var guard = 0;
      while (G.acc >= 1 / 30 && guard++ < 12) {
        G.world.step(1 / 30);
        G.acc -= 1 / 30;
      }
      if (G.acc > 0.5) G.acc = 0;
      processEvents();
      G.uiT += real;
      if (G.uiT >= 0.1) { G.uiT = 0; sync(); }
      if (G.world.over && !G.state.ended) finish();
    }

    draw();
    if (root.requestAnimationFrame) root.requestAnimationFrame(frame);
  }

  function toggleRun() {
    if (G.state.ended) return;
    /* 第一次按下「开始」，先把开场那句念完：弹窗自己会冻住时间，
     * 所以这里照常把 running 打开，玩家点「收到」之后时间才开始走。 */
    if (!G.state.running) openIntroDialog();
    G.state.running = !G.state.running;
    G.el.btn_run.textContent = G.state.running ? '暂停' : '开始';
    G.el.btn_run.classList.toggle('on', G.state.running);
    G.el.op_hint.textContent = G.state.running ? '点击飞机下达指令 · 空格暂停' : '点「开始」或按空格';
    sync();
  }

  /* ------------------------------------------------------------ 指令 */
  function orderSelected(dest) {
    var ac = G.sel;
    if (!ac) { toast('先在甲板上选择一架飞机'); return; }
    if (ac.state === 'atCat' && ac.node === dest) { tryLaunch(); return; }
    var r = G.world.order(ac, dest);
    if (!r.ok) { toast(r.msg); return; }
    var n = G.world.byId[dest];
    addLog('info', ac.callsign + ' 滑行至 ' + (n.label || dest));
    toast(ac.callsign + ' 前往 ' + (n.label || dest));
    sync();
    draw();
  }

  function tryLaunch() {
    var ac = G.sel;
    if (!ac) { toast('先选择要放飞的飞机'); return; }
    var r = G.world.launch(ac);
    if (!r.ok) {
      toast(r.msg);
      if (r.blocker) {
        addAlarm('弹射中止：' + r.msg, r.blocker.id);
        addLog('alarm', '弹射中止：' + r.msg + '，先清空尾流区');
      }
      sync();
      draw();
      return;
    }
    toast(ac.callsign + ' 弹射起飞');
    sync();
    draw();
  }

  /* 折叠翼：哨兵独有的甲板动作。展开/折起都是就地动作，不改状态机，
  所以在弹射位上发现机翼还折着，可以直接点一次展开再弹。 */
  function tryFold() {
    var ac = G.sel;
    if (!ac) { toast('先选择一架飞机'); return; }
    var r = G.world.setFold(ac, !ac.folded);
    if (!r.ok) { toast(r.msg); return; }
    addLog('info', ac.callsign + (ac.folded ? ' 折起机翼' : ' 展开机翼'));
    toast(ac.callsign + (ac.folded ? ' 折起机翼' : ' 展开机翼'));
    sync();
    draw();
  }

  function tryElevator() {
    var ac = G.sel;
    if (!ac) { toast('先在机库选择一架飞机'); return; }
    var r = G.world.callElevator(ac);
    if (!r.ok) { toast(r.msg); return; }
    toast('升降机提升 ' + ac.callsign);
    sync();
    draw();
  }

  /* 回收：允许进场 */
  function tryApproach() {
    var ac = G.sel;
    if (!ac) { toast('先选择空中的飞机'); return; }
    var r = G.world.approach(ac);
    if (!r.ok) {
      toast(r.msg);
      if (r.blocker) {
        addAlarm('进场中止：' + r.msg, r.blocker.id);
        addLog('alarm', '进场中止：' + r.msg);
      }
      sync();
      draw();
      return;
    }
    toast(ac.callsign + ' 获准进场');
    sync();
    draw();
  }

  /* 返航：把已经飞出去的飞机叫回等待航线。
   * 前七关原本没有这一步——飞机弹出去就飞出画面，除了 C08 的拦截和
   * C09 的循环，中间没有任何能对它下指令的时机。按钮只在「这架已经升空
   * 且这一关有着舰几何」时出现，其余时候藏起来，避免点了没反应。 */
  function tryRecall() {
    var ac = G.sel;
    if (!ac) { toast('先选择空中的飞机'); return; }
    var r = G.world.recall(ac);
    if (!r.ok) { toast(r.msg); return; }
    addLog('info', ac.callsign + ' 返航');
    toast(ac.callsign + ' 返航，回到等待航线');
    sync();
    draw();
  }

  /* 回收：复飞 */
  function tryWaveOff() {
    var ac = G.sel;
    if (!ac) { toast('先选择空中的飞机'); return; }
    var r = G.world.waveOff(ac);
    if (!r.ok) { toast(r.msg); return; }
    addAlarm(ac.callsign + ' 复飞', ac.id);
    toast(ac.callsign + ' 复飞');
    sync();
    draw();
  }

  /* 回收：重设拦阻索 */
  function tryResetWire() {
    var r = G.world.resetWire();
    if (!r.ok) { toast(r.msg); return; }
    toast('拦阻索开始重设');
    sync();
    draw();
  }

  /* 夜间：切甲板照明档位 */
  function setDeckLight(level) {
    var r = G.world.setDeckLight(level);
    if (!r.ok) toast(r.msg);
    sync();
    draw();
  }

  /* 损管：派一支队伍去某处火。idx 是关卡 fires 数组下标，
  已经有队伍在路上的火点再点一次就是撤回——这是玩家唯一的撤销手段。 */
  function tryDispatch(idx) {
    var w = G.world, f = w.fires && w.fires[idx];
    if (!f) return;
    if (!f.fired) { toast('那里还没起火'); return; }
    if (f.out) { toast('这处火已经扑灭了'); return; }
    var team = w.teamOnFire(f.id);
    if (team) {
      var rr = w.recallTeam(team.id);
      if (!rr.ok) { toast(rr.msg); return; }
      addLog('info', '第 ' + (team.id + 1) + ' 队撤回：' + f.label);
      toast('第 ' + (team.id + 1) + ' 队已撤回');
      sync();
      draw();
      return;
    }
    var r = w.dispatch(f.id);
    if (!r.ok) { toast(r.msg); return; }
    toast('第 ' + (r.team.id + 1) + ' 队前往 ' + f.label);
    sync();
    draw();
  }

  /* ------------------------------------------------------------ 选中 */
  function select(ac) {
    G.sel = ac || null;
    G.hover = ac || null;
    sync();
    draw();
  }

  /* ------------------------------------------------------------ 事件 */
  function processEvents() {
    var list = G.world.takeEvents(), i, e;
    for (i = 0; i < list.length; i++) {
      e = list[i];
      addLog(e.type, e.msg);
      if (e.type === 'alarm') {
        addAlarm(e.msg, null);
        toast(e.msg);
      }
      /* 分幕剧本（C10）：内核推来的 phase 事件 = 这一幕完成、下一幕已装载。
       * 暂停世界，弹过场弹窗——玩家读完旁白点「继续」才接着跑。 */
      if (e.type === 'phase') {
        G.state.running = false;
        setDisabled(G.el.btn_run, false);
        G.el.btn_run.textContent = '继续';
        showPhaseModal(e);
      }
    }
  }

  /* 分幕过场弹窗：幕完成旁白 + 下一幕预告 */
  function showPhaseModal(e) {
    var el = G.el;
    el.pm_kicker.textContent = '第 ' + (e.idx + 1) + ' / ' + e.total + ' 幕 · 完成';
    el.pm_time.textContent = '全天 T+' + fmtTime(G.world.wallT || 0);
    el.pm_title.textContent = '「' + e.name + '」完成';
    el.pm_desc.textContent = e.outro || '';
    el.pm_desc.hidden = !e.outro;
    el.pm_next.textContent = e.nextName ? '下一幕：' + e.nextName + ' —— 点「继续」进入' : '';
    el.pm_next.hidden = !e.nextName;
    el.phase_modal.hidden = false;
  }

  /* 分幕推进后刷新界面：左栏文案、遥测标签、面板显隐、步骤清单。
   * 与 resetWorld 的差别：不清日志、不重置按钮状态——
   * 幕与幕是同一场战斗的继续，叙事要连着读。 */
  function applyPhaseUI() {
    var el = G.el, level = G.level, world = G.world;
    var recover = level.mode === 'recover', mixed = level.mode === 'mixed',
    wave = level.mode === 'wave', fire = isFire(), air = isAir();

    el.brief_no.textContent = level.no;
    el.task_title.textContent = level.name;
    el.task_subtitle.textContent = world.ph ? world.ph.sub || level.subtitle : level.subtitle;
    el.brief_min.textContent = isCampaign() ? '无时限' : fmtTime(level.timeLimit);
    el.brief_desc.textContent = level.brief.desc;
    el.task_teach.textContent = level.brief.teach;
    el.task_quiz.textContent = level.quiz ? level.quiz.q : '';
    el.brief_tag.textContent = level.no;
    if (el.quiz_col) el.quiz_col.hidden = !(level.quiz && level.quiz.q);
    el.task_answer.hidden = true;
    el.task_answer.textContent = '';
    resetDrama();

    el.tel_title.textContent = air ? '空情遥测' : (fire ? '损管遥测' : (wave ? '波次遥测' : (mixed ? '放收遥测' : (recover ? '回收遥测' : '甲板遥测'))));
    el.tel_launched_k.textContent = recover ? '已回收' : '已放飞';
    el.tel_ready_k.textContent = air ? '击落' : (fire ? '已灭火' : (wave
    ? '本波进度'
    : (mixed ? '已回收' : (recover ? '空中待回收' : '可出动'))));
    el.strip_recover.hidden = !(recover || mixed);
    el.tel_wire_row.hidden = !hasGear();
    el.light_bar.hidden = !isNight();
    el.wave_bar.hidden = !wave;
    el.fire_bar.hidden = !fire;
    el.radar.hidden = false;
    G.radarShapes = null;
    G.radarTrail = {};
    G.trackKey = null;
    el.instr_cap.textContent = mixed ? '放收进度' : (recover ? '回收进度' : '出动进度');
    el.view_label.textContent = world.phases
    ? 'CV-08 · 毕业考 · 第 ' + (world.phaseIdx + 1) + ' 幕 · ' + (world.ph ? world.ph.name : '')
    : el.view_label.textContent;

    buildSteps();
    sync();
    draw();
  }

  function addLog(type, msg) {
    var el = G.el, row = document.createElement('div');
    row.className = 'log-row ' + (type || 'info');
    var t = document.createElement('span');
    t.className = 'lt';
    t.textContent = 'T+' + fmtTime(G.world ? G.world.t : 0);
    var k = document.createElement('span');
    k.className = 'lk';
    k.textContent = (type || 'info').toUpperCase();
    var m = document.createElement('span');
    m.textContent = msg;
    row.appendChild(t);
    row.appendChild(k);
    row.appendChild(m);
    var box = el.log_list;
    /* 浮窗里的日志：只有在用户本来就在底部时才跟着滚。
     * 摊在底栏时永远滚到底没问题；浮窗只有十来行高，
     * 想往上翻两级看前一分钟，新来一条就把视线弹回底部等于读不了。 */
    var atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 24;
    box.appendChild(row);
    while (box.children.length > 80) box.removeChild(box.firstChild);
    if (atBottom) box.scrollTop = box.scrollHeight;
    if (el.log_count) el.log_count.textContent = String(box.children.length);
    /* 收起态下只有这一行可见，所以它必须每一条都跟着换。
     * 截断交给 CSS（单行省略），这里不手工砍字——砍了就没法从 title 读全。 */
    if (el.log_last) el.log_last.textContent = 'T+' + fmtTime(G.world ? G.world.t : 0) + ' ' + msg;
  }

  function addAlarm(msg, acId) {
    G.alarms.unshift({ msg: msg, id: acId, t: G.world ? G.world.t : 0 });
    if (G.alarms.length > 6) G.alarms.pop();
    renderAlarms();
  }

  function renderAlarms() {
    var el = G.el, i, a, li;
    el.alarm_list.innerHTML = '';
    for (i = 0; i < G.alarms.length; i++) {
      a = G.alarms[i];
      li = document.createElement('li');
      li.textContent = 'T+' + fmtTime(a.t) + ' · ' + a.msg;
      if (a.id) li.setAttribute('data-ac', a.id);
      el.alarm_list.appendChild(li);
    }
    el.alarm_count.textContent = String(G.alarms.length);
    el.alarm_empty.hidden = G.alarms.length > 0;
  }

  function toast(msg) {
    var el = G.el;
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    if (G.toastTimer && root.clearTimeout) root.clearTimeout(G.toastTimer);
    G.toastTimer = root.setTimeout ? root.setTimeout(function () {
      el.toast.classList.remove('show');
    }, 2200) : 0;
  }

  /* ------------------------------------------------------------ 同步 UI */
  function sync() {
    var el = G.el, w = G.world, snap = w.snapshot();
    var mixed = snap.mode === 'mixed';
    var wave = snap.mode === 'wave';
    var recover = snap.mode === 'recover' || mixed;
    var fire = isFire();
    var air = isAir();
    var camp = isCampaign();

    el.mission_clock.textContent = 'T+' + fmtTime(snap.t);
    if (camp) {
      /* 自由战役：两格换口径——左边「这一波走到第几波」，
       * 右边「已经漏进来几架 / 容许几架」。突防数是这一关唯一的失败条件，
       * 用「3 / 5」而不是「已击落 12」来报，玩家才知道还剩几步余地。 */
      var cp = snap.campaign || {};
      el.tel_launched_k.textContent = '波次';
      el.tel_ready_k.textContent = '突防';
      el.tel_launched.textContent = (cp.wave || 0) + ' / ' + (cp.wavesToWin || 12);
      var as2 = snap.airStatus || {};
      el.tel_ready.textContent = (as2.leaked || 0) + ' / ' + (as2.maxLeak || 5);
    } else if (air) {
      /* 空情关：两格分别报「放出够不够」与「打掉几架」。
       * 这里不能落进下面的默认分支——默认分支写的是 ready（甲板待命数），
       * 而空情关那一格的表头是「击落」，会读成「一架都没打下来」。 */
      var as1 = snap.airStatus || {};
      el.tel_launched.textContent = snap.launched + ' / ' + snap.launchGoal;
      el.tel_ready.textContent = String(as1.kills == null ? 0 : as1.kills);
    } else if (fire) {
      /* 损管关：一格放飞机，一格看火；「甲板/机库」与任务时间照旧 */
      el.tel_launched.textContent = snap.launched + ' / ' + snap.total;
      el.tel_ready.textContent = snap.firesOut + ' / ' + snap.firesTotal;
    } else if (mixed) {
      /* 交替关：一格放、一格收，两边都是「已完成 / 目标」 */
      el.tel_launched.textContent = snap.launched + ' / ' + snap.launchGoal;
      el.tel_ready.textContent = snap.recovered + ' / ' + snap.recoverGoal;
    } else if (wave) {
      el.tel_launched.textContent = snap.launched + ' / ' + snap.total;
      /* 本波进度：编成关不能只报总数——「1 / 3」看不出缺的是哪一种，
       * 所以缺人的时候直接把缺的机型念出来。 */
      if (snap.wave) {
        var sw = snap.wave;
        var sm = sw.missing || [];
        el.tel_ready.textContent = sw.got + ' / ' + sw.need +
        (sm.length ? ' · 缺 ' + sm.map(function (m) {
          return specShort(m.typeId) + ' ×' + m.left;
        }).join('、') : '');
      } else {
        el.tel_ready.textContent = '--';
      }
    } else {
      el.tel_launched.textContent = recover
      ? snap.recovered + ' / ' + snap.goal
      : snap.launched + ' / ' + snap.total;
      el.tel_ready.textContent = recover ? String(snap.air) : String(snap.ready);
    }
    el.tel_deck.textContent = snap.deck + ' / ' + snap.hangar;
    /* 自由战役没有时限（level.timeLimit 是 9999 的占位）：
     * 报正计时比报「还剩 2:46:39」更像这一关该看的东西。 */
    el.tel_time.textContent = camp
    ? fmtTime(snap.t)
    : fmtTime(Math.max(0, snap.limit - snap.t));
    el.tel_incidents.textContent = String(snap.incidents);
    el.tel_servicing.textContent = String(snap.servicing);
    /* 拦阻索一行的可见性早就按「有着舰几何」算了（:1231），
     * 文案却只在回收关更新——出动关接完一架，那一行还挂着进关时的
     * 「就绪」，等于告诉学生索是好的，其实它刚被拉出去。 */
    if (hasGear()) {
      var wireTxt = snap.wireTimer > 0
      ? '重设 ' + Math.ceil(snap.wireTimer) + 's'
      : (snap.wireReady ? '就绪' : '待重设');
      /* 交替关额外提示：着力舰带的弹射器有人，着舰带就废了 */
      if (mixed && snap.landingCat) {
        wireTxt += snap.catOnDeck
        ? ' · 弹射位 3 占用'
        : ' · 着舰带空';
      }
      el.tel_wire.textContent = wireTxt;
    }
    el.deck_state.textContent = snap.over ? (snap.won ? '完成' : '失败')
    : (snap.incidents > 0 ? '注意' : '正常');

    stepDrama(snap.t);

    /* 单元格状态：只有真正需要注意的格子才变色，避免整屏都在报警 */
    setCellState('cell_launched', snap.over && !snap.won ? 'bad' : '');
    setCellState('cell_time', snap.limit - snap.t <= 30 ? 'bad' : (snap.limit - snap.t <= 60 ? 'warn' : ''));
    if (mixed) {
      setCellState('cell_launched', snap.launched >= snap.launchGoal ? '' : 'warn');
      setCellState('cell_ready', snap.recovered >= snap.recoverGoal ? '' : 'warn');
    } else if (fire) {
      /* 损管关：还有火没灭就是 warn，队伍全派出去了就把火格标 bad（没人可派了） */
      setCellState('cell_ready', snap.fires > 0 ? (snap.teamsIdle === 0 ? 'bad' : 'warn') : '');
      setCellState('cell_launched', snap.reachableCats && snap.reachableCats.length === 0 ? 'bad' : '');
    } else if (wave) {
      /* 波次关：本波进度没满就一直是 warn，时间格由通用逻辑接管 */
      var ws0 = snap.wave;
      setCellState('cell_ready', ws0 && ws0.state === 'open' ? 'warn'
      : (ws0 && ws0.state === 'failed' ? 'bad' : ''));
      setCellState('cell_launched', snap.wasted > 0 ? 'warn' : '');
    } else if (recover) {
      setCellState('cell_ready', snap.air > 0 ? '' : 'warn');
      if (snap.wireReady || snap.wireTimer > 0) setCellState('cell_launched', '');
    }

    syncBanner(snap, recover, mixed);
    syncLights(snap);
    syncWaves(snap);
    syncFires(snap);

    syncSteps(snap);
    syncSelected();
    syncInstr(snap);
    syncHud();
    /* 雷达读数跟遥测走同一个节拍：读数归 sync，图形归 drawRadar。
     * 两处都调一次会在同一帧重复写 DOM，也会让「点一下红点」这种不推进时间的
     * 动作只能等下一帧才看到读数变化。 */
    syncRadarPanel();
  }

  /* 灯光条：三项灯光的状态与可进场结论。
   * 结论只有一个来源（world.lightCheck），画布、横幅、按钮都读它，避免三处各说一套。 */
  function syncLights(snap) {
    var el = G.el;
    if (!el.light_bar || el.light_bar.hidden) return;
    var w = G.world, lc = w.lightCheck();
    el.btn_optics.classList.toggle('on', w.lights.optics);
    el.btn_deck_off.classList.toggle('on', w.lights.deck === 'off');
    el.btn_deck_dim.classList.toggle('on', w.lights.deck === 'dim');
    el.btn_deck_full.classList.toggle('on', w.lights.deck === 'full');
    setDisabled(el.btn_deck_off, w.over);
    setDisabled(el.btn_deck_dim, w.over);
    setDisabled(el.btn_deck_full, w.over);
    var tone = lc.ok ? 'on' : (lc.code === 'optics-off' ? 'warn' : 'bad');
    el.light_state.className = 'lb-state ' + tone;
    el.light_state.textContent = lc.ok ? '可进场' : lc.msg;
  }

  /* 波次条：每格一个窗口。状态只有一个来源（world.waveStatus），
   * 画布、横幅、进度条都读它，避免三处各说一套。 */
  /* 波次条：格子数量按本关 waves 的长度动态生成。
   * 原先写死两格（wv-1 / wv-2），C07 的编成波次一来就露馅——
   * 所以这里按需建 DOM，关与关之间条数不同也不会错位。 */
  function ensureWaveSlots(n) {
    var el = G.el, host = el.wave_slots;
    if (!host) return [];
    if (!G.waveSlots) { G.waveSlots = []; G.waveSlotCount = -1; }
    if (G.waveSlotCount === n) return G.waveSlots;
    host.innerHTML = '';
    G.waveSlots = [];
    for (var i = 0; i < n; i++) {
      var box = document.createElement('span');
      box.className = 'wv';
      box.setAttribute('id', 'wv-' + (i + 1));
      var dot = document.createElement('i');
      dot.className = 'wv-dot';
      box.appendChild(dot);
      var nm = document.createElement('b');
      nm.setAttribute('id', 'wv-' + (i + 1) + '-name');
      box.appendChild(nm);
      var tx = document.createElement('span');
      tx.setAttribute('id', 'wv-' + (i + 1) + '-txt');
      box.appendChild(tx);
      host.appendChild(box);
      G.waveSlots.push({ box: box, name: nm, txt: tx });
    }
    G.waveSlotCount = n;
    return G.waveSlots;
  }

  /* 一格波次的三段文案：
   *   名字 —— 「第 1 波 · 哨 ×1」，编成多机型时按 needMap 拼；
   *   数字 —— 编成齐了显示「已放出」，缺人显示「x / y」并列出还缺哪种；
   *   状态 —— 由内核 waveStatus 的 state 直接映射到 .wv 的 class。 */
  function waveSlotText(ws) {
    if (ws.state === 'done') return ws.got + ' / ' + ws.need + ' 已放出';
    if (ws.state === 'failed') return '错过 · ' + ws.got + ' / ' + ws.need;
    if (ws.state === 'blocked') return '等前置波次';
    if (ws.state === 'wait') return Math.ceil(ws.until) + ' s 后开窗';
    var miss = ws.missing || [];
    if (miss.length) {
      return ws.got + ' / ' + ws.need + ' · 还剩 ' + Math.ceil(ws.left) + ' s' +
      '（缺 ' + miss.map(function (m) {
        return specShort(m.typeId) + ' ×' + m.left;
      }).join('、') + '）';
    }
    return ws.got + ' / ' + ws.need + ' · 还剩 ' + Math.ceil(ws.left) + ' s';
  }

  function specShort(typeId) {
    var t = root.TYPES && root.TYPES[typeId];
    return t ? t.short : typeId;
  }

  function waveSlotName(idx) {
    var w = G.world;
    var label = w.waveLabel ? w.waveLabel(idx) : '';
    var ws = w.waveStatus(idx);
    return '第 ' + (idx + 1) + ' 波 · ' + (label || ws.typeId || '');
  }

  function syncWaves(snap) {
    var el = G.el, w = G.world;
    if (!el.wave_bar || el.wave_bar.hidden) return;
    var n = (w.waves || []).length;
    var slots = ensureWaveSlots(n);
    var i, slot, ws, tone, word;
    for (i = 0; i < slots.length; i++) {
      slot = slots[i];
      ws = w.waveStatus(i);
      if (ws.state === 'none') { slot.box.hidden = true; continue; }
      slot.box.hidden = false;
      slot.name.textContent = waveSlotName(i);
      tone = ws.state === 'done' ? 'done'
      : ws.state === 'failed' ? 'failed'
      : ws.state === 'open' ? 'open'
      : ws.state === 'blocked' ? 'blocked' : 'wait';
      slot.box.className = 'wv ' + tone;
      slot.txt.textContent = waveSlotText(ws);
    }
    var aw = w.activeWave();
    var st = el.wave_state;
    if (snap.over) {
      st.className = 'lb-state ' + (snap.won ? 'on' : 'bad');
      st.textContent = snap.won ? '全部波次完成' : '波次失败';
    } else if (aw < 0) {
      st.className = 'lb-state on';
      st.textContent = '全部达标';
    } else {
      var cs = w.waveStatus(aw);
      st.className = 'lb-state ' + (cs.state === 'open' ? 'warn' : '');
      st.textContent = cs.state === 'open'
      ? '第 ' + (aw + 1) + ' 波开窗中'
      : '等第 ' + (aw + 1) + ' 波';
      if (snap.wasted > 0) st.textContent += ' · 白放 ' + snap.wasted;
    }
  }

  /* 损管条：一格一处火。状态只有一个来源（world.fires + world.teams），
   * 画布、横幅、按钮三处都读它，避免各说一套。 */
  function syncFires(snap) {
    var el = G.el, w = G.world;
    if (!el.fire_bar || el.fire_bar.hidden) return;
    var i, f, b, team, tone, word;
    for (i = 0; i < 5; i++) {
      b = el['btn_fire_' + (i + 1)];
      if (!b) continue;
      f = w.fires[i];
      if (!f) { b.hidden = true; continue; }
      b.hidden = false;
      team = w.teamOnFire(f.id);
      if (f.out) { tone = 'out'; word = f.node + ' 已灭'; }
      else if (team && team.state === 'fighting') { tone = 'work'; word = f.node + ' 灭火 ' + Math.ceil(team.timer) + 's'; }
      else if (team) { tone = 'work'; word = f.node + ' 前往'; }
      else if (f.fired) { tone = 'burn'; word = f.node + ' 起火'; }
      else { tone = 'idle'; word = f.node + ' 正常'; }
      b.className = 'btn small fire-btn ' + tone;
      b.textContent = word;
      /* 没起火/已灭的不给点；起火且无人可派时禁用（横幅会说明原因） */
      setDisabled(b, f.out || !f.fired || (snap.teamsIdle === 0 && !team) || snap.over);
    }
    var st = el.fire_state;
    var cats = snap.reachableCats || [];
    if (snap.over) {
      st.className = 'lb-state ' + (snap.won ? 'on' : 'bad');
      st.textContent = snap.won ? '全部放飞' : '任务失败';
    } else if (snap.fires === 0 && snap.firesOut > 0) {
      st.className = 'lb-state on';
      st.textContent = '火已全部扑灭';
    } else {
      st.className = 'lb-state ' + (snap.fires > 0 ? (snap.teamsIdle === 0 ? 'bad' : 'warn') : '');
      st.textContent = '火 ' + snap.fires + ' · 待命队 ' + snap.teamsIdle +
      ' · 可用弹射位 ' + cats.length;
    }
  }

  /* 状态横幅：右栏最上方一行，说明「现在该做什么 / 出了什么问题」 */
  function syncBanner(snap, recover, mixed) {
    var el = G.el, box = el.tel_banner, txt = el.tel_banner_text;
    var wave = snap.mode === 'wave';
    /* 损管关要单独一套横幅：火点封路之后「该往哪走」和平时完全不一样 */
    var fire = isFire();
    var air = isAir();
    if (!box || !txt) return;
    var cls = 'banner', msg = '', s;
    if (snap.over) {
      var as0 = snap.airStatus || {};
      if (snap.won) {
        cls += ' good';
        msg = air ? '放飞 ' + snap.launched + ' 架 · 击落 ' + as0.kills + ' · 突防 ' + as0.leaked + ' · 任务完成'
        : mixed ? '放飞 ' + snap.launched + ' 架 · 回收 ' + snap.recovered + ' 架 · 任务完成'
        : recover ? '全部飞机已回收 · 任务完成' : '四机全部升空 · 任务完成';
      } else {
        cls += ' bad';
        msg = '任务失败：' + (air
        ? (as0.leakedOut ? '突防 ' + as0.leaked + ' 架，超过容许的 ' + as0.maxLeak + ' 架'
        : '只放飞 ' + snap.launched + '/' + snap.launchGoal + '、空情未清空')
        : mixed
        ? '只放飞 ' + snap.launched + '/' + snap.launchGoal + '、回收 ' + snap.recovered + '/' + snap.recoverGoal
        : recover ? '仍有飞机在空中' : '未能在时限内放飞');
      }
    } else if (G.dlgOpen) {
      /* 弹窗冻住时间，横幅必须跟着说一句——否则玩家会以为游戏卡死了：
       * 时间不走、按空格也只推进台词，看起来像「按了没反应」。 */
      cls += ' warn';
      msg = '舰桥通话 · 点「收到」继续';
    } else if (!G.state.running) {
      if (snap.t === 0) msg = '点「开始」或按空格 → 然后先选一架飞机';
      else { cls += ' warn'; msg = '已暂停 · 空格继续'; }
    } else if (mixed) {
      /* 交替关的时刻判断：此刻甲板该「收」还是该「放」 */
      var mBlocked = G.world.landingBlockedBy(null);
      var wireIdle = snap.wireReady;
      var inbound = false, i, a;
      for (i = 0; i < G.world.aircraft.length; i++) {
        a = G.world.aircraft[i];
        if (a.state === 'approach' || a.state === 'rollout') inbound = true;
      }
      var needLaunch = snap.launched < snap.launchGoal;
      var needRecover = snap.recovered < snap.recoverGoal;
      /* 空中最低油量，用来提醒「该收了」 */
      var lowFuel = null;
      for (i = 0; i < G.world.aircraft.length; i++) {
        a = G.world.aircraft[i];
        if (a.state === 'holding' && (!lowFuel || a.fuel < lowFuel.fuel)) lowFuel = a;
      }
      if (snap.ditched > 0 && needRecover) {
        cls += ' bad'; msg = '有 ' + snap.ditched + ' 架燃油耗尽迫降 · 本局已无法满星';
      } else if (inbound) {
        msg = '有飞机正在进近 · 别再动弹射位 3，等它落定';
      } else if (needRecover && !snap.wireReady && snap.wireTimer <= 0) {
        cls += ' warn'; msg = '拦阻索待重设 · 点「重设拦阻索」才能接下一架';
      } else if (needRecover && snap.wireTimer > 0) {
        cls += ' warn'; msg = '拦阻索重设中 · 还需 ' + Math.ceil(snap.wireTimer) + ' 秒';
      } else if (needRecover && snap.catOnDeck &&
      mBlocked && mBlocked.id === snap.catOnDeck.id) {
        /* 占着跑道的正是弹射位 3 上那架：这时该说「先弹走」，而不是「先滑离」 */
        var cd0 = snap.catOnDeck;
        cls += ' warn';
        msg = (cd0.fuel >= 100 && isPrepped(cd0))
        ? cd0.callsign + ' 在弹射位 3（着舰带上）· 先弹走它再谈接机'
        : cd0.callsign + ' 占着弹射位 3 · 补齐燃油' + (cd0.spec && cd0.spec.service ? '与设备自检' : '挂弹') + '或挪开';
      } else if (needRecover && mBlocked && mBlocked !== null) {
        cls += ' bad'; msg = '着舰带被占 · 先把 ' + mBlocked.callsign + ' 滑离';
      } else if (needRecover && lowFuel && lowFuel.fuel < 40) {
        cls += ' warn'; msg = lowFuel.callsign + ' 油量 ' + Math.round(lowFuel.fuel) +
        '% · 让出着舰带，准备接它';
      } else if (needLaunch && snap.catOnDeck) {
        var cd = snap.catOnDeck;
        msg = (cd.fuel >= 100 && isPrepped(cd))
        ? cd.callsign + ' 在弹射位 3（着舰带上）· 先弹走它再谈接机'
        : cd.callsign + ' 占着弹射位 3 · 补齐燃油' + (cd.spec && cd.spec.service ? '与设备自检' : '挂弹') + '或挪开';
        cls += ' warn';
      } else if (needRecover && wireIdle) {
        msg = '着舰带已空 · 选中空中飞机点「允许进场」';
      } else if (needLaunch) {
        msg = '选中甲板飞机，整备后滑往' + catListText() + ' 放飞';
      } else {
        msg = '回收完成 · 继续放飞最后一架';
      }
    } else if (recover) {
      var blocked = G.world.landingBlockedBy(null);
      var lc4 = G.world.lightCheck();
      /* 有没有人已经在跑道上（进近或滑跑）——夜间这一条尤其要紧 */
      var inboundR = null, j;
      for (j = 0; j < G.world.aircraft.length; j++) {
        var aj = G.world.aircraft[j];
        if (aj.state === 'approach' || aj.state === 'rollout') { inboundR = aj; break; }
      }
      /* 夜间：灯光不达标时，一切都是次要的——先说灯 */
      if (snap.night && !lc4.ok) {
        cls += ' bad'; msg = lc4.msg + ' · 先调灯光，甲板空着也进不了场';
      }
      else if (inboundR) {
        /* 有人已经在跑道上了：这时最该提醒的是「别再动灯、别动甲板」 */
        msg = inboundR.callsign + ' 正在进近 · 保持灯光，别再到甲板上动车';
      }
      else if (!snap.wireReady && snap.wireTimer <= 0) { cls += ' warn'; msg = '拦阻索待重设 · 点「重设拦阻索」再放下一架'; }
      else if (snap.wireTimer > 0) { cls += ' warn'; msg = '拦阻索重设中 · 还需 ' + Math.ceil(snap.wireTimer) + ' 秒'; }
      else if (blocked) { cls += ' bad'; msg = '着舰区被占 · 先把 ' + blocked.callsign + ' 滑离跑道'; }
      else if (G.world.recovered >= snap.goal) { cls += ' good'; msg = '回收完成 · 等待落地判定'; }
      else if (snap.air > 0) { msg = '着舰区已清空 · 选中空中飞机点「允许进场」'; }
      else { cls += ' bad'; msg = '没有飞机在等待回收 · 检查是否有飞机迫降'; }
      if (snap.ditched > 0) { cls += ' bad'; msg = '有 ' + snap.ditched + ' 架燃油耗尽迫降 · 本局已无法满星'; }
    } else if (wave) {
      /* 波次关：先说「现在这一波还差什么」，再说飞机本身。
       * 注意这一段必须排在 launched>=total 之前——C07 的甲板上有一架
       * 永远不该起飞的诱饵，按「全放出去」判会先命中上面那条分支。 */
      var aw = G.world.activeWave();
      var ws = aw >= 0 ? G.world.waveStatus(aw) : null;
      var selA = G.sel;
      var missNow = ws && ws.missing ? ws.missing : [];
      var missTxt = missNow.map(function (m) {
        return specShort(m.typeId) + ' ×' + m.left;
      }).join('、');
      /* 还没开窗时，指出「现在就能做的准备」——编成关的时间全花在等窗口上 */
      var prepTxt = wavePrepHint();
      if (snap.missed > 0) {
        cls += ' bad'; msg = '错过 ' + snap.missed + ' 个波次窗口 · 本关已判负';
      } else if (!ws) {
        cls += ' good'; msg = '全部波次达标 · 等待判定';
      } else if (ws.state === 'blocked') {
        cls += ' warn';
        msg = '第 ' + (aw + 1) + ' 波要等第 ' + (ws.after + 1) + ' 波达标才开窗';
      } else if (ws.state === 'wait') {
        cls += ' warn';
        msg = '第 ' + (aw + 1) + ' 波 ' + Math.ceil(ws.until) + ' 秒后开窗' +
        (prepTxt ? ' · ' + prepTxt : ' · 先把飞机挪到位');
        /* 已经白放过，就把这笔账挂在最显眼的地方——等着开窗的时候
         * 玩家最需要知道的是「刚才有一架白飞了」，而不是只剩几秒。 */
        if (snap.wasted > 0) msg = '已白放 ' + snap.wasted + ' 架 · ' + msg;
      } else if (selA && selA.state === 'atCat' && selA.spec.fold && selA.folded) {
        cls += ' warn'; msg = selA.callsign + ' 机翼还折着 · 点「展开机翼」再放飞';
      } else if (selA && selA.spec.fold && selA.folded && selA.state !== 'taxi') {
        msg = selA.callsign + ' 折翼待命 · 滑行前不用展开，上弹射位后再展开';
      } else if (snap.wasted > 0) {
        cls += ' warn';
        msg = '第 ' + (aw + 1) + ' 波 ' + ws.got + ' / ' + ws.need +
        ' · 已白放 ' + snap.wasted + ' 架' + (missTxt ? '（还缺 ' + missTxt + '）' : '');
      } else {
        msg = '第 ' + (aw + 1) + ' 波开窗中（' + ws.got + ' / ' + ws.need +
        (missTxt ? ' · 缺 ' + missTxt : '') + '）· 还剩 ' + Math.ceil(ws.left) + ' 秒';
      }
    } else if (air && !isCampaign()) {
      /* 空情关：横幅要说的是「现在有没有威胁、够不够人去拦」，
       * 而不是甲板上那套第一步第二步。
       * 自由战役也满足 isAir()（有雷达、有目标），但它的横幅口径是「还剩几波」，
       * 所以在这里让位给下面的战役分支——否则那段永远走不到。 */
      var as = snap.airStatus || {};
      var live = as.live || 0, eng = as.engaged || 0;
      var free = 0, lowOrd = 0, mm, frees = G.world.airFriendlies();
      for (mm = 0; mm < frees.length; mm++) {
        if (frees[mm].ord > 0 && frees[mm].transit <= 0) free++;
        else if (frees[mm].ord <= 0) lowOrd++;
      }
      if (as.leakedOut) {
        cls += ' bad'; msg = '突防 ' + as.leaked + ' 架 · 超过容许的 ' + as.maxLeak + ' 架';
      } else if (snap.launched < snap.launchGoal && live === 0) {
        cls += ' warn';
        msg = '还没放够 ' + snap.launchGoal + ' 架 · 先整备滑出，敌机 70 秒后到第一批';
      } else if (live > 0 && free === 0) {
        cls += ' bad';
        msg = '空中有 ' + live + ' 个目标，手上没有能动的飞机' +
        (lowOrd > 0 ? '（' + lowOrd + ' 架弹打完）' : '（都在转场或拦截中）');
      } else if (live > 0) {
        cls += ' warn';
        msg = '空中有 ' + live + ' 个目标 · 可动 ' + free + ' 架' +
        (eng > 0 ? '（' + eng + ' 架正在拦截）' : '') + ' · 点雷达上的红点选中';
      } else if (as.cleared && snap.launched >= snap.launchGoal) {
        cls += ' good'; msg = '空情清空 · 三批来袭全部处理';
      } else {
        msg = '空情正常 · 下次来袭前把下一架整备好';
      }
    } else if (isCampaign()) {
      /* 自由战役：横幅只说三件事——还剩几波、下一波什么时候来、手上能飞几架。
       * 前几波的节奏是「整备 — 拦 — 再整备」，所以「下波倒计时」比「已打掉几架」
       * 更该占主句；击落与得分放到结算页。 */
      var cp2 = snap.campaign || {};
      var as3 = snap.airStatus || {};
      var live2 = as3.live || 0, eng2 = as3.engaged || 0;
      var free2 = 0, lowOrd2 = 0, f2 = G.world.airFriendlies(), n2;
      for (n2 = 0; n2 < f2.length; n2++) {
        if (f2[n2].ord > 0 && f2[n2].transit <= 0) free2++;
        else if (f2[n2].ord <= 0) lowOrd2++;
      }
      var left2 = (cp2.wavesToWin || 12) - (cp2.wave || 0);
      var eta2 = Math.max(0, Math.ceil((cp2.nextAt || 0) - snap.t));
      if (as3.leakedOut) {
        cls += ' bad'; msg = '突防 ' + as3.leaked + ' 架 · 超过容许的 ' + as3.maxLeak + ' 架 · 战役失败';
      } else if (snap.over && snap.won) {
        cls += ' good'; msg = '战役完成：' + (cp2.wave || 0) + ' 波全部挡住 · 得分 ' + (cp2.score || 0);
      } else if (live2 > 0 && f2.length === 0) {
        /* 一架都没升空时不能说「都在转场或拦截中」——那是有人在飞的文案。
         * 这一关最常见的第一步就是「还没起飞」，横幅要直接给动作。 */
        cls += ' bad';
        msg = '空中有 ' + live2 + ' 个目标 · 甲板上一架都没升空 · 先弹一架上去' +
        (G.world.relayUp() ? '' : '（没有预警机，雷达只看得见内两环）');
      } else if (live2 > 0 && free2 === 0) {
        cls += ' bad';
        msg = '空中有 ' + live2 + ' 个目标，手上没有能动的飞机' +
        (lowOrd2 > 0 ? '（' + lowOrd2 + ' 架弹打完）' : '（都在转场或拦截中）');
      } else if (live2 > 0) {
        cls += ' warn';
        msg = '空中有 ' + live2 + ' 个目标 · 可动 ' + free2 + ' 架' +
        (eng2 > 0 ? '（' + eng2 + ' 架正在拦截）' : '') + ' · 点雷达上的红点选中';
      } else if (left2 > 0) {
        msg = '还差 ' + left2 + ' 波 · 下一波 ' + eta2 + ' 秒后' +
        (free2 > 0 ? ' · 手上 ' + free2 + ' 架可动' : ' · 先放一架上去');
      } else {
        cls += ' good'; msg = '十二波打完 · 清空空情即胜';
      }
    } else if (fire) {
      /* 损管关：先看火有没有卡住必经之路，再说飞机。
       * 优先级按「此刻最该动手的一件事」排，不是按严重程度排。 */
      var w1 = G.world;
      var needArm = false, needAnyCat = true, k, ak;
      /* 还有飞机没挂上弹 / 没自检 → 挂弹位通道是关键通路 */
      for (k = 0; k < w1.aircraft.length; k++) {
        ak = w1.aircraft[k];
        if (isPrepped(ak) || ak.state === 'airborne' || ak.state === 'launching') continue;
        needArm = true; break;
      }
      if (w1.catsReachable().length > 0) needAnyCat = false;
      var blockedArm = w1.byId.W && w1.byId.W.blocked;
      var blockedCats = needAnyCat;
      if (snap.fires > 0 && blockedArm && needArm) {
        cls += ' bad'; msg = '挂弹位通道起火 · 谁都挂不上弹，先派队伍去 W 那边';
      } else if (snap.fires > 0 && blockedCats) {
        cls += ' bad'; msg = '所有弹射位都被火烧断了 · 先打通任意一处';
      } else if (snap.fires > 0 && snap.teamsIdle === 0) {
        cls += ' warn'; msg = snap.fires + ' 处火还在烧 · 两支队伍都在处置中';
      } else if (snap.fires > 0) {
        cls += ' warn'; msg = snap.fires + ' 处火未灭 · 点甲板上的火点派队伍（还有 ' +
        snap.teamsIdle + ' 支待命）';
      } else if (snap.launched < snap.total) {
        msg = '火都灭了 · 选中甲板飞机，整备后滑往' + catListText() + ' 放飞';
      } else {
        cls += ' good'; msg = '四机全部升空 · 任务完成';
      }
    } else if (snap.launched >= snap.total) {
      cls += ' good'; msg = '四机全部升空 · 任务完成';
    } else if (G.sel) {
      var ac = G.sel;
      if (ac.state === 'atCat') {
        msg = (ac.fuel >= 100 && isPrepped(ac)) ? '已就位 · 点「放飞」'
        : (ac.spec && ac.spec.service ? '燃油或设备自检不足 · 补齐后再放飞' : '燃油或挂弹不足 · 补齐后再放飞');
        if (!(ac.fuel >= 100 && isPrepped(ac))) cls += ' warn';
      } else if (ac.fuel < 100) { cls += ' warn'; msg = ac.callsign + ' 燃油 ' + Math.round(ac.fuel) + '% · 先去加油位'; }
      else if (!isPrepped(ac)) {
        cls += ' warn';
        msg = ac.spec && ac.spec.service
        ? ac.callsign + ' 设备未自检 · 先去整备位'
        : ac.callsign + ' 未挂弹 · 先去挂弹位';
      } else { msg = ac.callsign + ' 已整备 · 滑行到' + catListText(); }
    } else if (snap.ready > 0) {
      msg = '有 ' + snap.ready + ' 架已整备 · 选中后滑往弹射位';
    } else {
      cls += ' warn'; msg = '点一架飞机，按提示滑行整备';
    }
    box.className = cls;
    txt.textContent = msg;
  }

  function setCellState(id, state) {
    var c = G.el[id];
    if (!c) return;
    c.classList.toggle('warn', state === 'warn');
    c.classList.toggle('bad', state === 'bad');
  }

  /* 某一波编成是否已齐（按机型各自够数，不是总架数） */
  function waveStageDone(idx) {
    var w = G.world.waves[idx];
    if (!w) return false;
    return w.got >= w.need;
  }

  /* 「整备」这一步：下一波编成里要的机型，是不是已经全部满油 + 整备完毕。
   * 为什么要单独算：编成关卡里最省时间的动作不是「放得快」，而是「在等窗口的时候
   * 就把重的那几架备好」。这一步给玩家一个可见的钩子，知道自己做对了。 */
  function wavePrepDone() {
    var w = G.world, i, wi, wv, ac, any = false;
    for (wi = 0; wi < w.waves.length; wi++) {
      wv = w.waves[wi];
      if (wv.got >= wv.need) continue;
      for (i = 0; i < w.aircraft.length; i++) {
        ac = w.aircraft[i];
        if (!Object.prototype.hasOwnProperty.call(wv.needMap, ac.typeId)) continue;
        if (ac.state === 'airborne' || ac.state === 'launching' ||
        ac.state === 'hangar' || ac.state === 'elevating') continue;
        any = true;
        if (!(ac.fuel >= 100 && w.isPrepped(ac))) return false;
      }
      /* 只看第一个未完成的波次：后面的波次现在还不该开始整备 */
      break;
    }
    return any;
  }

  /* 等窗口的时候该干什么：编成里还缺哪几架、它们现在备到哪一步了。
   * 只说「先把飞机挪到位」对编成关没用——真正省时间的是提前把重机备好。 */
  function wavePrepHint() {
    var w = G.world, i, wi, wv, ac, pending = [], any = false;
    for (wi = 0; wi < w.waves.length; wi++) {
      wv = w.waves[wi];
      if (wv.got >= wv.need || wv.failed) continue;
      for (i = 0; i < w.aircraft.length; i++) {
        ac = w.aircraft[i];
        if (!Object.prototype.hasOwnProperty.call(wv.needMap, ac.typeId)) continue;
        if (ac.state === 'airborne' || ac.state === 'launching' ||
        ac.state === 'hangar' || ac.state === 'elevating') continue;
        if (ac.fuel >= 100 && w.isPrepped(ac)) continue;
        any = true;
        if (pending.length < 2) pending.push(ac.callsign);
      }
      break;
    }
    if (!any) return '';
    return pending.join('、') + ' 还没整备好';
  }

  function syncSteps(snap) {
    var el = G.el, st = G.world.stats, recover = G.level.mode === 'recover',
    mixed = G.level.mode === 'mixed', wave = G.level.mode === 'wave',
    fire = isFire(), air = isAir();
    var done;
    if (isCampaign()) {
      /* 自由战役六步：放第一架 → 空中保持一架预警机 → 两架同时在空 →
       * 第一次击落 → 突防没超额 → 撑到十二波。步骤按「这一局教什么」排，
       * 不按时间先后排：中继那一条在第 3 波之前就该点亮，
       * 因为跨扇区拦截全靠它。 */
      var cp3 = snap.campaign || {};
      var as4 = snap.airStatus || {};
      var relaySpec = (G.level.squadron && G.level.squadron.aircraft) || G.level.aircraft || [];
      var hasRelayAir = false, ri;
      for (ri = 0; ri < relaySpec.length; ri++) {
        if (/ew08/.test(relaySpec[ri].typeId)) hasRelayAir = true;
      }
      done = {
        first: snap.launched >= 1,
        relay: hasRelayAir ? !!as4.relayOn : true,
        pair: G.world.airFriendlies().length >= 2,
        kill: (as4.kills || 0) > 0,
        noleak: (as4.leaked || 0) <= (as4.maxLeak == null ? 5 : as4.maxLeak),
        wave: (cp3.wave || 0) >= (cp3.wavesToWin || 12) && !!as4.cleared
      };
    } else if (air) {
      /* 空情关五步：放够三架 → 升空的都带弹 → 真正拦到过 → 突防没超额 → 空情清空。
       * 「拦到过」取 misses+kills>0：既算了命中也算了打偏，
       * 因为这一步要记的是「你确实派出去拦了」，不是「你必须命中」。 */
      var as1 = snap.airStatus || {};
      var armedOk = as1.spawned > 0, ai;
      for (ai = 0; ai < G.world.aircraft.length; ai++) {
        var ax = G.world.aircraft[ai];
        if (ax.state === 'airborne' && ax.ord <= 0) armedOk = false;
      }
      /* 「放飞预警机」与「让它留在空中」是两条独立的步骤，不能合成一条：
       * 前者是甲板动作（整备 → 1 号位 → 展开 → 弹射），做完就完成了；
       * 后者是持续状态（它一落地，全队转场又回到 9 秒），
       * 所以一条看 guardUp（累计升空过的中继机数），一条看此刻 relayOn。 */
      var gGoal = G.level.guardGoal || 0;
      done = {
        guard: !gGoal || (as1.guardUp || 0) >= gGoal,
        launch3: snap.launched >= (G.level.launchGoal || 3),
        armed: armedOk,
        relay: !gGoal || !!as1.relayOn,
        track: (as1.kills + as1.misses) > 0,
        noleak: as1.leaked <= (as1.maxLeak == null ? 2 : as1.maxLeak),
        clear: !!as1.cleared && snap.launched >= (G.level.launchGoal || 3)
      };
    } else if (fire) {
      /* 损管关五步：选机 → 扑灭第一处火 → 两支同时在位 → 火没灭时照样整备 → 放飞全部 */
      done = {
        select: !!G.sel,
        fire: !!st.fire,
        both: !!st.bothTeams,
        anyway: !!st.anyway,
        all: G.world.launched >= G.world.total()
      };
    } else if (wave) {
      /* 波次关的步骤不是固定六条：C05 是「第 1 波 → 折翼 → 清尾流 → 第 2 波 → 展开 → 全达成」，
       * C07 是「第 1 波 → 整备重锤 → 别白放 → 第 2 波 → 全达成」。
       * 所以这里把所有可能的步骤都算出来，buildSteps() 只渲染本关真有那几条——
       * 对不上的键自然被忽略，不用为每关写一个分支。 */
      var wvA = G.world.waveStatus(0), wvB = G.world.waveStatus(1);
      var wavesAll = true, wi;
      for (wi = 0; wi < G.world.waves.length; wi++) {
        if (!waveStageDone(wi)) wavesAll = false;
      }
      done = {
        wave1: wvA.got >= wvA.need,
        fold: !!st.folded,
        /* 「尾流清空」实时判定：只要 1 号位的重型机尾流区里还有人，这一步就还没打钩 */
        clear: G.world.blastClearFor('C1', 'ew08'),
        wave2: wvB.got >= wvB.need,
        unfold: !!st.unfolded,
        /* 「整备」：下一波编成里要的机型，全部满油且该做的整备都做完了。
         * 编成把关卡从「放够数」变成「凑齐搭配」，那么提前把重的那几架备好，
         * 才是真正的省时间手段——这一步就是给它打钩的。 */
        prep: wavePrepDone(),
        /* 「别白放」：放过至少一架，且一架都没白放。只看 wasted===0 会在开局自动打钩。 */
        waste: G.world.launched > 0 && G.world.wasted === 0,
        /* 「全达成」必须按波次判，不能按 launched >= total()：
         * C07 甲板上那架诱饵游隼从头到尾都不该起飞，总数永远凑不满。 */
        all: wavesAll
      };
    } else if (mixed) {
      /* 交替关六步：放一架 → 让出着舰带 → 收一架 → 重设拦阻索 → 拖离跑道 → 达成双目标 */
      done = {
        launch1: st.firstLaunch,
        clear: !!st.clearShown,
        recover1: st.firstRecover,
        wire: st.firstWire,
        vacate: st.vacated,
        all: G.world.launched >= (G.level.launchGoal || 3) &&
        G.world.recovered >= (G.level.recoverGoal || 3)
      };
      done.clear = !G.world.landingBlockedBy(null);
      if (done.clear && G.world.t > 5) st.clearShown = true;
      done.clear = !!st.clearShown;
      /* 循环出动关（第九关）在这六步之后另加两步：
       * reprep = 给飞过一次的那架重新加满油、重新挂上弹；
       * cycle  = 同一架真的第二次升空。
       * 这两步只在关卡数据里写了这两个 id 时才存在，C03 那六步一字不变。 */
      if (G.world.cyclic) {
        done.reprep = !!st.reprep;
        done.cycle = !!st.recycle;
      }
    } else if (recover) {
      done = {
        move: st.movedBlockers,
        clear: !!st.clearShown,
        approach: st.firstRecover,
        wire: st.firstWire,
        vacate: st.vacated,
        all: G.world.recovered >= (G.level.recoverGoal || 4)
      };
      /* 夜间关多一步「把灯光调到可进场条件」：不只看有没有动过开关，
      还要此刻真的满足条件——继电器跳闸会把这一步重新变回未完成。 */
      if (isNight()) done.lights = G.world.lightCheck().ok;
      /* 着舰区是否已清空（实时判定） */
      done.clear = !G.world.landingBlockedBy(null);
      if (done.clear) st.clearShown = true;
      done.clear = !!st.clearShown;
    } else {
      done = {
        select: !!G.sel,
        fuel: st.fuelDone,
        arm: st.armDone,
        launch: st.firstLaunch,
        elevator: st.elevatorDone,
        all: G.world.launched >= G.world.total()
      };
    }
    var lis = el.task_steps.children, i, li, id;
    for (i = 0; i < lis.length; i++) {
      li = lis[i];
      id = li.getAttribute('data-step');
      if (done[id]) {
        li.classList.add('done');
        li.firstChild.textContent = 'x';
      } else {
        li.classList.remove('done');
        li.firstChild.textContent = '';
      }
    }
    if (el.task_goal_hint) {
      /* 时限就写真实值：这一关是 2 分 40 秒，写「3 分钟内」会让人以为还有富余 */
      var lim3 = fmtTime(G.level.timeLimit);
      if (air) {
        var asg = snap.airStatus || {};
        var ag = G.level.launchGoal || 3;
        /* 预警机单独报一次。它算在「放出 N 架」里，但玩家真正会漏的是
         * 「放了 3 架没带眼睛」——不写出来，那三架会显示成已完成。 */
        var gg4 = G.level.guardGoal || 0;
        el.task_goal_hint.textContent = '目标：' + lim3 + ' 内放出 ' + ag + ' 架' +
        (gg4 ? '（含预警机 ' + (asg.guardUp || 0) + ' / ' + gg4 + '）' : '') +
        '、突防不超过 ' + (asg.maxLeak == null ? 2 : asg.maxLeak) + ' 架（已放 ' +
        G.world.launched + ' / ' + ag + '，击落 ' + (asg.kills || 0) +
        '，突防 ' + (asg.leaked || 0) + '）。';
      } else if (mixed) {
        var lg3 = G.level.launchGoal || 3, rg3 = G.level.recoverGoal || 3;
        if (G.world.launched >= lg3 && G.world.recovered >= rg3) {
          el.task_goal_hint.textContent = '放 ' + lg3 + ' 收 ' + rg3 + ' 都已达成 · 任务完成';
        } else {
          el.task_goal_hint.textContent = '目标：' + lim3 + ' 内放飞 ' + lg3 +
          ' 架 + 回收 ' + rg3 + ' 架（已放 ' + G.world.launched + '、已收 ' +
          G.world.recovered + '，空中 ' + G.world.airborneCount() + '）。';
        }
      } else if (recover) {
        var goal = G.level.recoverGoal || 4;
        if (G.world.recovered >= goal) {
          el.task_goal_hint.textContent = '全部飞机已回收 · 任务完成';
        } else {
          el.task_goal_hint.textContent = '目标：' + lim3 + ' 内回收 ' +
          goal + ' 架（已收 ' + G.world.recovered + ' 架，空中 ' +
          G.world.airborneCount() + ' 架）。';
        }
      } else if (wave) {
        el.task_goal_hint.textContent = '目标：' + lim3 + ' 内完成 ' +
        G.world.waves.length + ' 个波次（已放 ' + G.world.launched + ' / ' +
        G.world.total() + ' 架，白放 ' + G.world.wasted + ' 架）。';
      } else if (fire) {
        el.task_goal_hint.textContent = '目标：' + lim3 + ' 内放飞 ' +
        G.world.total() + ' 架（已放 ' + G.world.launched + ' 架，起火 ' +
        G.world.activeFires().length + ' 处，待命队 ' + G.world.idleTeams().length + ' 支）。';
      } else if (G.world.launched >= G.world.total()) {
        el.task_goal_hint.textContent = '全部飞机已升空 · 任务完成';
      } else {
        el.task_goal_hint.textContent = '目标：' + lim3 + ' 内放飞 ' +
        G.world.total() + ' 架（已放 ' + G.world.launched + ' 架）。';
      }
    }
  }

  function setDisabled(btn, off) {
    if (!btn) return;
    if (off) btn.setAttribute('disabled', 'disabled');
    else btn.removeAttribute('disabled');
  }

  function setHidden(btn, off) {
    if (!btn) return;
    if (off) btn.setAttribute('hidden', 'hidden');
    else btn.removeAttribute('hidden');
  }

  /* 选中卡的油耗副行。
   * 显示三个数：当前消耗率、照这个速度还能撑多久、当前处于哪一档油门。
   * 为什么把「还能撑多久」做成主角：油条只说明存量，
   * 而玩家真正要做的决定是「现在叫它回来，还是让它再飞一趟」——
   * 那个决定靠的是时间，不是百分比。
   * 分母用内核的 fuelRate() 而不是自己乘系数：爬升加力、转场加力、
   * 低油加浓三档都在那个函数里，抄到这儿迟早会跟内核走散。 */
  function fuelNote(ac) {
    var flying = ac.state === 'airborne' || ac.state === 'holding' ||
      ac.state === 'approach';
    if (!flying) return null;
    var rate = G.world.fuelRate(ac);
    if (!(rate > 0)) return null;
    var left = ac.fuel / rate;
    var tag = '巡航';
    if (ac.state === 'airborne' && ac.launchedAt != null &&
        (G.world.t - ac.launchedAt) < FUEL.CLIMB_TIME) tag = '爬升';
    else if (ac.transit > 0) tag = '转场';
    else if (ac.state === 'approach') tag = '进近';
    else if (ac.state === 'holding') tag = '待机';
    return {
      rate: rate,
      left: left,
      tag: tag,
      bingo: ac.fuel < FUEL.BINGO,
      critical: ac.fuel < FUEL.LOW
    };
  }

  function syncFuelNote(ac) {
    var box = G.el.sel_fuel_sub;
    if (!box) return;
    var note = fuelNote(ac);
    if (!note) { box.hidden = true; return; }
    box.hidden = false;
    box.className = 'sel-fuel-sub' + (note.critical ? ' bad' : '');
    var txt = note.tag + ' <b>' + note.rate.toFixed(2) + '%/s</b> · 还能撑 <b>' +
      Math.floor(note.left) + ' 秒</b>';
    if (note.critical) txt += ' · 低于返航油量';
    else if (note.bingo) txt += ' · 已过返航油量';
    box.innerHTML = txt;
  }

  function syncSelected() {
    var el = G.el, ac = G.sel;
    if (!ac) {
      el.sel_empty.hidden = false;
      el.sel_card.hidden = true;
      el.sel_ops.hidden = true;
      el.sel_tag.textContent = '--';
      return;
    }
    el.sel_empty.hidden = true;
    el.sel_card.hidden = false;
    el.sel_ops.hidden = false;
    var rec = G.level.mode === 'recover' || G.level.mode === 'mixed';
    var wave = G.level.mode === 'wave';
    var inLanding = G.world.inLandingArea(ac);
    el.sel_tag.textContent = ac.state === 'airborne' ? '升空'
    : (ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout') ? '空中'
    : ac.state === 'landed' ? '已回收'
    : ac.state === 'ditched' ? '迫降' : '甲板';
    el.sel_name.textContent = ac.callsign;
    el.sel_type.textContent = ac.type;
    el.sel_state.textContent = G.world.stateText(ac);
    el.sel_state.style.color = ac.state === 'ready' || ac.state === 'atCat'
      || ac.state === 'landed' ? '#85c98d'
    : ac.state === 'launching' || ac.state === 'airborne' ? '#e9b64f'
    : ac.state === 'ditched' ? '#e5715a'
    : ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout' ? '#e9b64f' : '#c3d0d6';
    el.sel_fuel.textContent = Math.round(ac.fuel) + '%';
    el.sel_fuel_bar.style.width = Math.max(0, Math.min(100, ac.fuel)) + '%';
    el.sel_fuel_bar.style.background = ac.fuel >= 100 ? '#85c98d' : '#e9b64f';
    /* 返航油量刻度钉在 35%：油条答「还剩多少」，这条线答「到这儿该回收了」 */
    el.sel_fuel_tick.style.left = FUEL.BINGO + '%';
    syncFuelNote(ac);

    /* 挂弹槽：预警机不挂弹，这一栏对它是「设备自检」——
     * 硬画两枚导弹会让学生以为它也能打。所以按机型换一套渲染。
     * 槽位数读 spec.ordCount（重锤 6、游隼 2），不写死 2：
     * 六枚弹的飞机在「挂弹 6 / 6」和「挂弹 2 / 2」下是两种战术，
     * 界面若能画错，课堂上就一定会被问住。 */
    var slots = '';
    var i;
    var ordMax = (ac.spec && ac.spec.ordCount != null) ? ac.spec.ordCount : 2;
    if (ac.spec && ac.spec.service) {
      el.sel_ord_k.textContent = '设备';
      el.sel_ord_n.textContent = ac.serviced ? '已自检' : '待自检';
    } else {
      el.sel_ord_k.textContent = '挂弹';
      el.sel_ord_n.textContent = ac.ord + ' / ' + ordMax;
    }
    slots = '';
    for (i = 0; i < ordMax; i++) {
      slots += '<u class="' + (ac.spec && ac.spec.service
      ? (ac.serviced ? 'on' : '')
      : (ac.ord > i ? 'on' : '')) + '"></u>';
    }
    el.sel_ord.innerHTML = slots;

    var busy = ac.state === 'taxi' || ac.state === 'launching' || ac.state === 'airborne' ||
    ac.state === 'elevating' || ac.state === 'fueling' || ac.state === 'arming';
    var movable = !busy && ac.state !== 'hangar';

    /* 三种关卡的按钮组合不同：
     * - 出动关：整备 + 弹射
     * - 回收关：进场 / 复飞 / 重设拦阻索
     * - 交替关：按选中飞机在不在空中切一套，另外永远留着「重设拦阻索」——
     *   因为甲板上的飞机也要能把拦阻索修好，才好接下一架。 */
    var mixed = G.level.mode === 'mixed';
    var wave = G.level.mode === 'wave';
    /* 整备按钮：预警机上去做的是设备自检，按钮文案跟着机型走，
     * 免得学生以为它也要挂导弹（同一个站位，两件不同的事）。 */
    el.act_arm.textContent = (ac.spec && ac.spec.service) ? '整备' : '挂弹';
    /* 折叠翼按钮：只有带折叠机构的机型才出现 */
    setHidden(el.act_fold, !(ac.spec && ac.spec.fold));
    if (ac.spec && ac.spec.fold) {
      /* 折/展在滑行与飞行中都不许做，其余时候都行（包括弹射位上就地展开） */
      el.act_fold.textContent = ac.folded ? '展开机翼' : '折起机翼';
      setDisabled(el.act_fold, busy);
    }
    /* 「这架在空中」的口径：进场、复飞、重设拦阻索三个按钮都看它。
     * 提到分支外面算，是因为下面 notRec 那支也要用——原来写在 mixed 里，
     * 分支外的引用拿到的永远是 undefined。 */
    var airSel = ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout';
    if (mixed) {
      setHidden(el.act_approach, !airSel);
      setHidden(el.act_waveoff, ac.state !== 'holding');
      setHidden(el.act_wire, false);
      ['act_fuel', 'act_arm', 'act_cat1', 'act_cat2', 'act_cat3', 'act_launch', 'act_elev'].forEach(function (k) {
        setHidden(el[k], airSel);
      });
      setDisabled(el.act_approach, ac.state !== 'holding');
      setDisabled(el.act_waveoff, ac.state !== 'holding');
      setDisabled(el.act_wire, G.world.wireReady || G.world.wireTimer > 0);
    } else if (rec) {
      var airShow = ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout';
      setHidden(el.act_approach, !airShow);
      setHidden(el.act_waveoff, ac.state !== 'holding');
      setHidden(el.act_wire, false);
      setDisabled(el.act_approach, ac.state !== 'holding');
      setDisabled(el.act_waveoff, ac.state !== 'holding');
      setDisabled(el.act_wire, G.world.wireReady || G.world.wireTimer > 0);
      ['act_fuel', 'act_arm', 'act_cat1', 'act_cat2', 'act_cat3', 'act_launch', 'act_elev'].forEach(function (k) {
        setHidden(el[k], true);
      });
    } else if (hasGear()) {
      /* 出动关里叫回来的飞机。返航是十一关通用的，C01/C06/C05/C07/C08 这些
       * 关卡的模式不是 recover/mixed，原先整段落进下面的 else，把进场、
       * 复飞、重设拦阻索一起藏了——飞机停在等待航线上，界面上没有任何
       * 一个按钮能让它下来。
       * 这里按「这一关有没有着舰几何」来分，而不是按 mode：
       * - 进场 / 复飞只在它还在空中时有意义；
       * - 拦阻索按钮一直留着，刚落地那阵索还没复位，甲板上的飞机
       *   也得能把它修好再接下一架（和回收关同一个理由）。 */
      setHidden(el.act_approach, !airSel);
      setHidden(el.act_waveoff, ac.state !== 'holding');
      setHidden(el.act_wire, false);
      setDisabled(el.act_approach, ac.state !== 'holding');
      setDisabled(el.act_waveoff, ac.state !== 'holding');
      setDisabled(el.act_wire, G.world.wireReady || G.world.wireTimer > 0);
      ['act_fuel', 'act_arm', 'act_cat1', 'act_cat2', 'act_cat3', 'act_launch', 'act_elev'].forEach(function (k) {
        setHidden(el[k], airSel);
      });
    } else {
      setHidden(el.act_approach, true);
      setHidden(el.act_waveoff, true);
      setHidden(el.act_wire, true);
      ['act_fuel', 'act_arm', 'act_cat1', 'act_cat2', 'act_cat3', 'act_launch', 'act_elev'].forEach(function (k) {
        setHidden(el[k], false);
      });
    }

    /* 返航：只有「已经升空、还没回到等待航线」的飞机才需要这个指令。
     * 循环出动关（C09）不显示——那一关的归航是自动的，多一个手动按钮
     * 会让学生以为「排循环」里还有一步叫「点返航」。 */
    /* 循环出动关（C09）自动归航，所以不给「召回」；自由战役虽然也开着
     * cyclic，但它的 returnTime 是 900 秒（等于不自动回）——
     * 「什么时候把它收回来」正是这一关的题眼，所以单独放行。 */
    var canRecall = ac.state === 'airborne' && (!isCyclic() || isCampaign()) &&
      !!(G.level.pattern && G.level.landing);
    setHidden(el.act_recall, !canRecall);
    setDisabled(el.act_recall, false);

    /* 空情关：升空之后甲板那一套按钮全部收起来，只留「拦截」——
     * 一架已经在空中的飞机，你还能为它做的唯一决定就是「咬谁」。
     * 不收起的话，界面上会摆着一排「加油 / 挂弹 / 弹射位」，全是点了没用的。 */
    if (isAir() && ac.state === 'airborne') {
      ['act_fuel', 'act_arm', 'act_cat1', 'act_cat2', 'act_cat3', 'act_launch', 'act_elev'].forEach(function (k) {
        setHidden(el[k], true);
      });
      setHidden(el.act_fold, true);
      setHidden(el.act_approach, true);
      setHidden(el.act_waveoff, true);
      setHidden(el.act_wire, true);
      setHidden(el.act_intercept, false);
      var tgt = G.selTarget;
      var canInt = !!tgt && tgt.state === 'inbound' && ac.ord > 0 && ac.transit <= 0;
      setDisabled(el.act_intercept, !canInt);
      el.act_intercept.textContent = ac.ord <= 0 ? '无弹' : (ac.transit > 0 ? '转场 ' + Math.ceil(ac.transit) + 's' : '拦截');
    } else {
      setHidden(el.act_intercept, true);
    }

    setDisabled(el.act_fuel, !movable || ac.node === 'F');
    setDisabled(el.act_arm, !movable || ac.node === 'W');
    var myCats = ac.spec && ac.spec.cats ? ac.spec.cats : ['C1', 'C2', 'C3'];
    setDisabled(el.act_cat1, !movable || ac.node === 'C1' || G.world.isOffline('C1')
      || myCats.indexOf('C1') < 0);
    setDisabled(el.act_cat2, !movable || ac.node === 'C2' || G.world.isOffline('C2')
      || myCats.indexOf('C2') < 0);
    setDisabled(el.act_cat3, !movable || ac.node === 'C3' || G.world.isOffline('C3')
      || myCats.indexOf('C3') < 0);
    /* 循环出动关（rules.cyclic）：同一架飞机回收整备后可以再弹一次。
     * 按钮的可用态必须和内核对齐，否则会出现「按下去什么都没发生」——
     * 那是这类程序唯一的致命伤。飞过的那架在非循环关里永远点不亮。 */
    setDisabled(el.act_launch, !(ac.state === 'atCat' && G.world.fuelOk(ac) &&
    isPrepped(ac) && (!ac.launchedOnce || G.world.cyclic)));
    setDisabled(el.act_elev, ac.state !== 'hangar');

    var hint = '';
    var nightNoLight = isNight() && !G.world.lightCheck().ok;
    if (ac.state === 'holding') {
      hint = nightNoLight
      ? '空中待机：灯光条件不满足（' + G.world.lightCheck().msg + '），先把灯调对。'
      : '空中待机：点「允许进场」开始下降（先把着舰带清空）。';
    }
    else if (ac.state === 'approach') hint = '进近中，' + G.level.rules.approachTime + ' 秒后接地。';
    else if (ac.state === 'rollout') hint = '已接地，拦阻滑跑中。';
    else if (ac.state === 'airborne' && isCyclic()) {
      /* 循环出动关的空中是「干线」，不是「战场」：飞机飞完这一段自己回到
       * 等待航线，玩家要做的只是盯着它别耗光油。
       * 这段必须排在空情关那段之前——那一段讲的是扇区、拦截、雷达，
       * 摆在这一关里全是点了没用的词。 */
      hint = '出动中 · 第 ' + (ac.sorties || 1) + ' 次 · 约 ' +
      Math.ceil(ac.airTimer || 0) + ' 秒后回到等待航线。';
    }
    else if (ac.state === 'airborne' && !isAir()) {
      /* 非空情关的升空：这一关没有扇区、没有敌机，飞机只是飞出了画面。
       * 原先它会掉进下面那段空情文案，读出「在 NaN 号扇区警戒」——
       * 一句纯属胡说的话。现在给它一句实话加一个出口。 */
      hint = '已升空巡航：点「返航」把它叫回等待航线，再安排进场回收。';
    }
    else if (ac.state === 'airborne') {
      /* 空情关：升空之后甲的甲板指令全都用不上，提示必须换成「下一步看雷达」。
       * 否则会掉进下面那条「尚未挂弹，先滑行到挂弹位」——一架已经飞出去的
       * 飞机被提示去滑行，是这套提示链里最容易误导人的一处。 */
      var tg0 = G.selTarget;
      if (ac.ord <= 0) hint = '弹药打光了：点「返航」把这架叫回来重新挂弹。';
      else if (ac.transit > 0) hint = '正在转场到 ' + (ac.sectorTo + 1) + ' 号扇区，还剩 ' + Math.ceil(ac.transit) + ' 秒。';
      else if (tg0 && tg0.state === 'inbound') {
        hint = '已锁定 ' + (tg0.sector + 1) + ' 号扇区目标：点「拦截」派出这一架。';
      } else hint = '在 ' + (ac.sector + 1) + ' 号扇区警戒：点雷达上的红点选中目标，再点「拦截」。';
    }
    else if (ac.state === 'landed') {
      /* 循环关：落地不是终点，是下一圈的起点——这句话必须改，
       * 否则学生会以为「收回来」就是这一关要做的事。 */
      hint = isCyclic()
      ? '已回收 · 先拖离着舰区，再推去加油、挂弹，才能再上弹射器。'
      : '已回收：滑行到停机位，把着舰带让出来。';
    }
    else if (ac.state === 'ditched') hint = '燃油耗尽，已迫降。';
    else if (ac.state === 'hangar') hint = '飞机在机库：点「提上甲板」用升降机送上甲板。';
    else if (ac.state === 'elevating') hint = '升降机上升中，等待 14 秒。';
    else if (ac.state === 'fueling') hint = '正在加油，完成后' + (ac.spec && ac.spec.service ? '去整备位做设备自检' : '可以继续挂弹或滑行') + '。';
    else if (ac.state === 'arming') hint = ac.spec && ac.spec.service ? '设备自检中，完成后即可弹射。' : '正在挂弹，完成后即可弹射。';
    else if (ac.state === 'atCat') {
      /* 交替关：弹射位 3 在着舰带上，占用它就没法接机——这句提示是本关的关键 */
      var onDeckCat = mixed && G.level.rules.landingCat === ac.node;
      if (ac.spec && ac.spec.fold && ac.folded) hint = '机翼还折着：点「展开机翼」再放飞。';
      else if (!(ac.fuel >= 100 && isPrepped(ac))) {
        hint = ac.spec && ac.spec.service ? '先补齐燃油并完成设备自检，再放飞。' : '先补齐燃油和挂弹，再放飞。';
      }
      else if (onDeckCat) hint = '已就位。注意：这台弹射器架在着舰带上，弹走之前接不了机。';
      else hint = '已就位，点「放飞」弹射。';
    }
    else if (ac.state === 'taxi') hint = rec ? '滑行中，注意别在着舰带上久留。' : '滑行中，到达后再下指令。';
    else if (ac.spec && ac.spec.fold && ac.folded) {
      /* 波次关：折翼的哨兵要先折起来才能滑行，这句是新手最容易卡住的地方 */
      hint = '机翼折起待命 · 滑行到弹射位后再点「展开机翼」。';
    }
    else if (rec && (ac.state === 'parked' || ac.state === 'ready') && inLanding) {
      hint = '停在着舰带上：先滑到停机位，让出跑道。';
    }
    else if (isFire()) {
      /* 损管关：先看它要去的站位有没有被火烧着，再看燃油与挂弹 */
      var tgtBlocked = false;
      if (ac.fuel < 100 && G.world.byId.F && G.world.byId.F.blocked) tgtBlocked = true;
      if (!isPrepped(ac) && G.world.byId.W && G.world.byId.W.blocked) tgtBlocked = true;
      if (tgtBlocked) hint = '要去的站位通道被封住了：先派一支损管队灭火。';
      else if (ac.fuel < 100) hint = '燃油不足，先滑行到加油位。';
      else if (!isPrepped(ac)) {
        hint = ac.spec && ac.spec.service ? '设备还没自检：先滑行到整备位。' : '尚未挂弹，先滑行到挂弹位。';
      }
      else hint = '整备完成，滑行到' + catListText() + ' 准备弹射。';
    }
    else if (ac.fuel < 100) hint = '燃油不足，先滑行到加油位。';
    else if (!isPrepped(ac)) {
      hint = ac.spec && ac.spec.service ? '设备还没自检：先滑行到整备位。' : '尚未挂弹，先滑行到挂弹位。';
    }
    else hint = '整备完成，滑行到' + catListText() + ' 准备弹射。';
    el.sel_hint.textContent = hint;
  }

  /* 出动/回收进度：用 DOM 行而不是 canvas，
   * 窄屏下不会被横向拉伸，字号也跟随 CSS 令牌。 */
  function syncInstr(snap) {
    var box = G.el.instr_bars;
    if (!box) return;
    var i, total = snap.total, ac, row, st, airState, cls, tail, fill;
    var mixed = snap.mode === 'mixed';
    var rec = snap.mode === 'recover';
    var waveM = snap.mode === 'wave';
    if (!box.children.length || box.children.length !== total) {
      box.innerHTML = '';
      for (i = 0; i < total; i++) {
        row = document.createElement('div');
        row.className = 'instr-row';
        row.innerHTML = '<span class="ii-name"></span><span class="iv"><i></i></span><span class="ii-state"></span>';
        box.appendChild(row);
      }
    }
    for (i = 0; i < total; i++) {
      row = box.children[i];
      ac = G.world.aircraft[i];
      st = ac ? ac.state : '';
      airState = st === 'holding' || st === 'approach' || st === 'rollout';
      cls = 'iv'; fill = 0;
      if (mixed) {
        /* 交替关每条状态条同时承载两种结局：升空（放走）与回收（接回） */
        if (st === 'landed') { cls += ' good'; fill = 1; tail = '回收'; }
        else if (st === 'launching') { cls += ' good'; fill = 1; tail = '升空'; }
        /* 循环关的 airborne 不是终态：它还要自己飞回来再走一圈，
         * 标成「返航中」而不是「升空」，否则学生以为这一架已经交差了。 */
        else if (st === 'airborne') { cls += ' warn'; fill = 0.8; tail = G.world.cyclic ? '返航中' : '升空'; }
        else if (airState) { cls += ' warn'; fill = 0.5; tail = '空中'; }
        else if (st === 'ditched') { cls += ' bad'; fill = 1; tail = '迫降'; }
        else { cls += ''; fill = ac && ac.fuel >= 100 && isPrepped(ac) ? 0.66 : 0.3; tail = '甲板'; }
      } else if (waveM) {
        /* 波次关：一条条读飞机的实际状态，折着翼的甲板机标 warn */
        if (st === 'airborne') { cls += ' good'; fill = 1; tail = '升空'; }
        else if (st === 'launching') { cls += ' good'; fill = 1; tail = '弹射'; }
        else if (st === 'ditched') { cls += ' bad'; fill = 1; tail = '迫降'; }
        else if (ac && ac.folded) { cls += ' warn'; fill = 0.3; tail = '折翼'; }
        else { cls += ''; fill = ac && ac.fuel >= 100 && isPrepped(ac) ? 0.66 : 0.3; tail = '甲板'; }
      } else if (rec) {
        if (st === 'landed') { cls += ' good'; fill = 1; }
        else if (airState) { cls += ' warn'; fill = 0.5; }
        else if (st === 'ditched') { cls += ' bad'; fill = 1; }
        tail = st === 'landed' ? '回收' : airState ? '空中' : st === 'ditched' ? '迫降' : '甲板';
      } else {
        if (i < snap.launched) { cls += ' good'; fill = 1; }
        else if (i < snap.launched + snap.ready) { cls += ' warn'; fill = 0.66; }
        tail = i < snap.launched ? '升空' : '甲板';
      }
      row.children[0].textContent = ac && ac.callsign ? ac.callsign : '游隼 0' + (i + 1);
      row.children[1].className = cls;
      row.children[1].firstChild.style.width = Math.round(fill * 100) + '%';
      row.children[2].textContent = tail;
      row.children[2].className = 'ii-state' + (fill === 1 ? ' on' : '');
    }
  }

  /* 状态里的短标签：编队条一格只有 132 px 宽，
   * 塞不下 stateText() 那种「整备完成 · 可再次出动」的整句，
   * 所以这里另写一套两字表。它只用于这一处，不参与任何判定。 */
  function hudTail(ac) {
    if (!ac) return '';
    switch (ac.state) {
      case 'hangar': return '机库';
      case 'elevating': return '升降';
      case 'taxi': return '滑行';
      case 'fueling': return '加油';
      case 'arming': return ac.spec && ac.spec.service ? '自检' : '挂弹';
      case 'ready': return '待命';
      case 'atCat': return '就位';
      case 'launching': return '弹射';
      case 'airborne': return G.world.cyclic && ac.launchedOnce ? '返航' : '升空';
      case 'holding': return '待机';
      case 'approach': return '进近';
      case 'rollout': return '滑跑';
      case 'landed': return '回收';
      case 'ditched': return '迫降';
      default: return '甲板';
    }
  }
  /* 编队条（画布右缘）：一架一行，呼号 + 状态 + 油量。
   * 为什么放在画布上而不是右栏：右栏的选中卡只讲「选中的这一架」，
   * 而「谁在等、谁在飞、谁快没油了」是一眼扫过的问题，扫的地方应该是甲板旁边。
   * 点一行等于在甲板上点那架飞机——飞行甲板上认机不认表，习惯是一样的。 */
  function syncHud() {
    var box = G.el.hud_air;
    if (!box) return;
    var list = G.world.aircraft, i, ac, row, st;
    if (box.children.length !== list.length) {
      box.innerHTML = '';
      for (i = 0; i < list.length; i++) {
        row = document.createElement('div');
        row.className = 'hud-row';
        row.setAttribute('data-id', '');
        row.innerHTML = '<span class="hud-name"></span><span class="hud-state"></span>' +
          '<span class="hud-bar"><i></i></span>';
        box.appendChild(row);
      }
    }
    for (i = 0; i < list.length; i++) {
      ac = list[i];
      row = box.children[i];
      row.setAttribute('data-id', ac.id);
      row.classList.toggle('on', G.sel === ac);
      /* 用完整呼号而不是短呼号：画布上位置紧，短呼号是给「挤在甲板上那点空隙」用的； 编队条是一整行，写「游隼 01」比「01」更能确认点的是哪一架。 */
      row.children[0].textContent = ac.callsign;
      st = hudTail(ac);
      /* 空中梯队标一句油量——返航是靠油算出来的，这是循环关最要紧的数 */
      if (ac.state === 'holding' || ac.state === 'approach' || ac.state === 'airborne') {
        st += ' ' + Math.round(ac.fuel) + '%';
      }
      row.children[1].textContent = st;
      var bar = row.children[2].firstChild;
      bar.style.width = Math.round(clamp(ac.fuel, 0, 100)) + '%';
      /* 变红的那一刻要和「该安排回收」对齐：过返航油量就红。
       * 原来按 25% 变红，比内核的告警晚 10 个点——条子还是黄的，
       * 日志里已经在喊「优先让它进场」，两处说法打架。 */
      bar.className = ac.fuel <= FUEL.BINGO ? 'crit' : (ac.fuel < 60 ? 'low' : '');
    }
  }
  /* ------------------------------------------------------------ 结束 */
  function finish() {
    var w = G.world, el = G.el, rec = G.level.mode === 'recover' || G.level.mode === 'mixed';
    var mixed = G.level.mode === 'mixed';
    var wave = G.level.mode === 'wave';
    var night = isNight();
    var fire = isFire();
    var air = isAir();
    G.state.ended = true;
    G.state.running = false;
    el.btn_run.textContent = '开始';
    el.btn_run.classList.remove('on');

    var stars = 0;
    if (w.won) {
      var asF = w.airStatus();
      if (air) {
        /* 空情关：时限本身就是唯一的胜负线（240 s 内没清完就判负），
         * 所以星级不能再卡时间——赢了就说明已经压在线内，
         * 再写「endTime <= 240 满星」等于赢了一律满星、两星那一档永远够不着。
         * 改按「漏了几架」分档：一架没漏才是满星，
         * 漏到容许上限是两星——漏一架说明有方向没人看着，光快不算漂亮。 */
        if (asF.leaked === 0 && w.incidents === 0) stars = 3;
        else if (asF.leaked <= asF.maxLeak) stars = 2;
        else stars = 1;
      } else if (mixed) {
        /* 本关时限只有 160 s，交替打法实测 129.5 s。星级必须落在时限以内才有区分度：
        140 s 内且零事故满星，压着时限完成是两星，其余一星。 */
        if (w.endTime <= 140 && w.incidents === 0) stars = 3;
        else if (w.endTime <= 160) stars = 2;
        else stars = 1;
      } else if (night) {
        /* 夜间关时限 300 s，盯灯打法实测 137 s。夜间进近更慢、还要跑开关，
        星级给得比白天宽：200 s 内零事故满星，压着时限是两星。 */
        if (w.endTime <= 200 && w.incidents === 0) stars = 3;
        else if (w.endTime <= 250) stars = 2;
        else stars = 1;
      } else if (rec) {
        if (w.endTime <= 160 && w.incidents === 0) stars = 3;
        else if (w.endTime <= 220) stars = 2;
        else stars = 1;
      } else if (wave) {
        /* 波次关：正解实测 333 s / 420 s。星级同时卡「有没有白放」——
        白放说明有人没看懂窗口，光快不能算漂亮。 */
        if (w.endTime <= 360 && w.incidents === 0 && w.wasted === 0) stars = 3;
        else if (w.endTime <= 400 && w.missed === 0) stars = 2;
        else stars = 1;
      } else if (fire) {
        /* 损管关：正解实测 222.6 s / 260 s。星级同时卡「救火有没有救错」——
        救光五处虽然不扣分，但用时一定超；
        三颗星要求几乎全程没让甲板空转。 */
        if (w.endTime <= 240 && w.incidents === 0) stars = 3;
        else if (w.endTime <= 255) stars = 2;
        else stars = 1;
      } else if (w.endTime <= 240 && w.incidents === 0) stars = 3;
      else if (w.endTime <= 300) stars = 2;
      else stars = 1;
    }
    G.state.stars = stars;
    G.state.result = {
      won: w.won,
      mode: wave ? 'wave' : fire ? 'fire' : air ? 'air' : mixed ? 'mixed' : rec ? 'recover' : 'launch',
      time: w.endTime,
      launched: mixed ? w.launched : rec ? w.recovered : w.launched,
      total: mixed ? (G.level.launchGoal || 3) : rec ? (G.level.recoverGoal || 4) : w.total(),
      recovered: mixed ? w.recovered : 0,
      recoverTotal: mixed ? (G.level.recoverGoal || 3) : 0,
      incidents: w.incidents,
      stars: stars
    };

    el.overlay.hidden = false;
    el.ov_kicker.textContent = w.won ? 'MISSION COMPLETE' : 'MISSION FAILED';
    el.ov_title.textContent = w.won ? '任务完成' : '任务失败';
    el.ov_desc.textContent = rid(G.state.result.mode, w);
    el.ov_launched_k.textContent = wave ? '按时放飞' : (air ? '放飞 / 击落' : (mixed ? '放飞 / 回收' : rec ? '回收' : '放飞'));
    el.ov_stars.textContent = starsText(stars);
    el.ov_launched.textContent = mixed
    ? (G.state.result.launched + ' / ' + G.state.result.total + '　·　' +
    G.state.result.recovered + ' / ' + G.state.result.recoverTotal)
    : (G.state.result.launched + ' / ' + G.state.result.total);
    if (wave) {
      el.ov_launched.textContent = w.launched + ' / ' + w.total() +
      (w.wasted > 0 ? '　·　白放 ' + w.wasted : '');
    }
    if (fire) {
      el.ov_launched.textContent = w.launched + ' / ' + w.total() +
      '　·　灭火 ' + w.firesOut + ' / ' + w.fires.length;
    }
    if (air) {
      var asO = w.airStatus();
      el.ov_launched.textContent = w.launched + ' / ' + (G.level.launchGoal || 3) +
      '　·　击落 ' + asO.kills + '　·　突防 ' + asO.leaked + ' / ' + asO.maxLeak;
    }
    el.ov_used.textContent = fmtTime(w.endTime);
    el.ov_incidents.textContent = String(w.incidents);
    el.ov_time.textContent = 'T+' + fmtTime(w.endTime);

    addLog(w.won ? 'good' : 'alarm', w.won
    ? (wave
    ? '任务完成：' + w.waves.length + ' 个波次全部按时放飞，用时 ' + fmtTime(w.endTime)
    : (air
    ? '任务完成：放出 ' + w.launched + ' 架、击落 ' + w.airStatus().kills +
    ' 架、突防 ' + w.airStatus().leaked + ' 架，用时 ' + fmtTime(w.endTime)
    : (mixed
    ? '任务完成：放飞 ' + w.launched + ' 架、回收 ' + w.recovered + ' 架，用时 ' + fmtTime(w.endTime)
    : (fire
    ? '任务完成：四架全部放飞，灭火 ' + w.firesOut + ' / ' + w.fires.length +
    '，用时 ' + fmtTime(w.endTime)
    : '任务完成：' + G.state.result.launched + ' 架' + (rec ? '回收' : '升空') + '，用时 ' + fmtTime(w.endTime)))))
    : (wave
    ? (w.missed > 0
    ? '任务失败：错过 ' + w.missed + ' 个波次窗口'
    : '任务失败：仍有波次未完成')
    : (air
    ? (w.airStatus().leakedOut
    ? '任务失败：突防 ' + w.airStatus().leaked + ' 架，超过容许的 ' + w.airStatus().maxLeak + ' 架'
    : '任务失败：空情未清空')
    : (mixed
    ? '任务失败：放飞 ' + w.launched + '/' + (G.level.launchGoal || 3) +
    '、回收 ' + w.recovered + '/' + (G.level.recoverGoal || 3)
    : '任务失败：超时'))));
    saveResult(G.state.result);
    sync();
  }

  function rid(mode, w) {
    if (mode === 'campaign') {
      var asC = w.airStatus(), cpR = w.camp || {};
      var scoreR = w.campaignScore();
      if (w.won) {
        return (cpR.wave || 0) + ' 波全部挡住，击落 ' + asC.kills + ' 架，得分 ' + scoreR +
        '。这一局的胜负不在某一次拦截，在于「还有几架能飞」始终没归零。';
      }
      if (asC.leakedOut) {
        return '突防 ' + asC.leaked + ' 架，超过容许的 ' + asC.maxLeak + ' 架。' +
        '得分 ' + scoreR + '。漏一架换一架是这笔账里最亏的：拦得住的那几波，往往只差一架在等。';
      }
      return '战役中断。得分 ' + scoreR + '。';
    }
    if (mode === 'air') {
      var asR = w.airStatus();
      if (w.won) {
        return '三批来袭全部处理，突防 ' + asR.leaked + ' 架。' +
        '这一关赢的不是命中率，是「哪个方向空了」被你提前看见了。';
      }
      if (asR.leakedOut) {
        return '突防 ' + asR.leaked + ' 架，超过容许的 ' + asR.maxLeak + ' 架。' +
        '两个方向同时告警时，一架飞机只能拦一个——放几架比放得多快重要。';
      }
      return '任务超时：空情还没清空。敌机从外环推到内环要 ' +
      ((G.level.air && G.level.air.bandTime) || 20) + ' 秒一环，别等它进内圈才派。';
    }
    if (mode === 'wave') {
      if (w.won) return '四个波次全部按时放飞：轻的占住前面，重的等窗口，甲板没空转。';
      if (w.missed > 0) return '错过了 ' + w.missed + ' 个波次窗口。窗口不会等人——排顺序要按最慢那架倒推。';
      return '任务超时：仍有波次没完成。重机整备慢、滑行慢，得提前折翼挪位。';
    }
    if (mode === 'fire') {
      var left = w.activeFires ? w.activeFires().length : 0;
      if (w.won) {
        return '四架全部送走，灭火 ' + w.firesOut + ' / ' + w.fires.length +
        '。这一关的关键不是救得多，是救得准：掐住必经之路，其余的让它烧。';
      }
      if (left > 0) {
        return '任务超时：还有 ' + left + ' 处火没灭完。两支队伍救不满五处，' +
        '先保挂弹位那条路，再保任意一台弹射位。';
      }
      return '任务超时：火都灭了，但四架没来得及全部送走。灭火要派在整备的间隙里。';
    }
    if (mode === 'mixed') {
      var lg = G.level.launchGoal || 3, rg = G.level.recoverGoal || 3;
      if (w.won) return '放 ' + lg + ' 收 ' + rg + ' 全部达成：弹射位 3 让出来的时候，甲板正好接住下一架。';
      if (w.launched < lg) return '任务超时：只放飞了 ' + w.launched + ' 架。甲板上的飞机要抢在着舰空档里滑出去。';
      if (w.recovered < rg) return '任务超时：只回收了 ' + w.recovered + ' 架。拦阻索重设和清空着舰带都吃掉时间。';
      return '任务失败：可回收的飞机不够 ' + rg + ' 架。空中油量是硬倒计时。';
    }
    if (mode === 'recover') {
      if (w.won) return '四架游隼全部回收，着舰区已清空。';
      if (w.recovered > 0) return '任务超时：只回收了 ' + w.recovered + ' 架，还有飞机在空中。';
      return '任务失败：一架都没回收。先清空着舰区，再按油量顺序接机。';
    }
    return w.won
    ? '四架游隼全部升空。甲板恢复待命状态。'
    : '任务超时，仍有飞机未升空。重新安排加油、挂弹和弹射顺序。';
  }

  function saveResult(r) {
    var rec = {
      no: G.level.no,
      name: G.level.name,
      won: r.won,
      stars: r.stars,
      time: Math.round(r.time),
      launched: r.launched,
      total: r.total,
      incidents: r.incidents
    };
    G.runs.unshift(rec);
    if (G.runs.length > 8) G.runs.pop();
    saveRuns();
    renderRuns();
  }

  function loadRuns() {
    try {
      var raw = root.localStorage && root.localStorage.getItem('cvn73.runs');
      if (raw) G.runs = JSON.parse(raw) || [];
    } catch (e) { G.runs = []; }
    if (!G.runs || !G.runs.length) G.runs = [];
  }

  function saveRuns() {
    try {
      if (root.localStorage) root.localStorage.setItem('cvn73.runs', JSON.stringify(G.runs));
    } catch (e) { /* file:// 或隐私模式下不持久化 */ }
  }

  function renderRuns() {
    var el = G.el, i, r, row;
    el.runs_list.innerHTML = '';
    for (i = 0; i < G.runs.length; i++) {
      r = G.runs[i];
      row = document.createElement('div');
      row.className = 'runs-row';
      row.innerHTML = '<b>' + (r.won ? starsText(r.stars) : 'xxx') + '</b>' +
      '<span>' + r.no + ' · ' + fmtTime(r.time) + '</span>' +
      '<span>' + (r.won ? 'OK' : 'FAIL') + '</span>';
      el.runs_list.appendChild(row);
    }
    el.runs_empty.hidden = G.runs.length > 0;
    el.runs_count.textContent = String(G.runs.length);
  }

  /* ------------------------------------------------------------ 画布 */
  function doResize() {
    if (!G.cv) return;
    var r = C.resize(G.cv, G.ctx, G.cam);
    G.W = r.w;
    G.H = r.h;
    G.dpr = r.dpr;
    /* 窗口变小之后，被拖过的日志浮窗可能整块留在画布外面——
     * 那时它既看不见也抓不回来，等于日志没了。每次改尺寸收一次。 */
    clampFloat();
    draw();
  }

  function localPt(e) {
    var r = G.cv.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function hitAircraft(px, py) {
    var best = null, bestD = 22, i, ac, p, dx, dy, d;
    for (i = 0; i < G.world.aircraft.length; i++) {
      ac = G.world.aircraft[i];
      if (ac.state === 'airborne') continue;
      p = G.world.pos(ac);
      dx = G.cam.sx(p.x) - px;
      dy = G.cam.sz(p.z) - py;
      d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD) { bestD = d; best = ac; }
    }
    return best;
  }

  function hitNode(px, py) {
    var best = null, bestD = 18, i, n, dx, dy, d;
    for (i = 0; i < G.world.nodes.length; i++) {
      n = G.world.nodes[i];
      if (n.kind === 'taxi') continue;
      dx = G.cam.sx(n.x) - px;
      dy = G.cam.sz(n.z) - py;
      d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD) { bestD = d; best = n; }
    }
    return best;
  }

  /* 火点命中：火可能烧在滑行通道上（kind 是 taxi，hitNode 会跳过），
  所以单独判一次。半径给 15 px——火点是这一关最重要的可点对象。 */
  function hitFire(px, py) {
    if (!isFire()) return null;
    var best = null, bestD = 15, i, f, n, dx, dy, d;
    for (i = 0; i < G.world.fires.length; i++) {
      f = G.world.fires[i];
      if (!f.fired || f.out) continue;
      n = G.world.byId[f.node];
      if (!n) continue;
      dx = G.cam.sx(n.x) - px;
      dy = G.cam.sz(n.z) - py;
      d = Math.sqrt(dx * dx + dy * dy);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  function onCanvasClick(e) {
    if (!G.el.overlay.hidden || !G.el.help.hidden) return;
    var p = localPt(e), ac = hitAircraft(p.x, p.y);
    if (ac) { select(ac); return; }

    /* 火点优先于站位：烧着的节点本来就没法停飞机，点它只可能是在派队伍 */
    var fi = hitFire(p.x, p.y);
    if (fi != null) { tryDispatch(fi); return; }

    var n = hitNode(p.x, p.y);
    if (n) {
      if (!G.sel) { toast('先选择一架飞机，再点站位'); return; }
      if (n.kind === 'cat' && G.sel.node === n.id) { tryLaunch(); return; }
      if (n.kind === 'elevator' && G.sel.state === 'hangar') { tryElevator(); return; }
      if (n.kind === 'landing') {
        toast('着舰区不是停机位：把飞机滑到停机位，让出跑道');
        return;
      }
      orderSelected(n.id);
      return;
    }
    select(null);
  }

  function onCanvasMove(e) {
    var p = localPt(e), ac = hitAircraft(p.x, p.y), n = null, tip;
    var fi = (!ac && isFire()) ? hitFire(p.x, p.y) : null;
    if (ac) {
      n = null;
      tip = ac.callsign + ' · ' + ac.type + '\n' + G.world.stateText(ac) +
      '\n燃油 ' + Math.round(ac.fuel) + '%   ' +
      (ac.spec && ac.spec.service ? ('设备 ' + (ac.serviced ? '已自检' : '待自检'))
      : ('挂弹 ' + ac.ord + '/2'));
    } else if (fi != null) {
      var f = G.world.fires[fi], team = G.world.teamOnFire(f.id);
      n = G.world.byId[f.node];
      tip = '起火 · ' + f.label + '\n通道已封锁，飞机过不去';
      if (team) tip += '\n第 ' + (team.id + 1) + ' 队正在处置（点一下撤回）';
      else if (G.world.idleTeams().length) tip += '\n点一下派一支损管队（待命 ' + G.world.idleTeams().length + ' 支）';
      else tip += '\n两支队伍都在处置别处';
    } else {
      n = hitNode(p.x, p.y);
      if (n) {
        tip = n.label || n.id;
        if (n.kind === 'cat') tip += ' · 弹射器';
        else if (n.kind === 'fuel') tip += ' · 加油位';
        else if (n.kind === 'arm') tip += hasServiceNode() ? ' · 整备 / 挂弹位' : ' · 挂弹位';
        else if (n.kind === 'elevator') tip += ' · 升降机';
        else tip += ' · 停机位';
        tip += '\n点击下令';
      }
    }
    G.hover = ac;
    G.hoverNode = n;
    if (tip) showTip(tip, e.clientX, e.clientY);
    else hideTip();
  }

  function showTip(text, x, y) {
    var el = G.el.tip;
    el.textContent = text;
    el.hidden = false;
    el.style.left = Math.min(x + 14, (root.innerWidth || 1366) - 250) + 'px';
    el.style.top = Math.min(y + 14, (root.innerHeight || 800) - 90) + 'px';
  }

  function hideTip() {
    G.el.tip.hidden = true;
    G.hover = null;
    G.hoverNode = null;
  }

  function onKey(e) {
    var k = e.key;
    /* 弹窗开着时，空格 / 回车是「收到」，Esc 是「跳过」——
     * 这三个键在别处各有主（空格暂停、回车拦截），必须先让给弹窗，
     * 否则读台词时按空格会把任务暂停掉，看起来像没反应。 */
    if (G.dlgOpen) {
      if (k === ' ' || k === 'Spacebar' || k === 'Enter') {
        e.preventDefault();
        advanceDialog();
        return;
      }
      if (k === 'Escape') {
        e.preventDefault();
        skipDialogs();
        return;
      }
    }
    if (k === ' ' || k === 'Spacebar') {
      e.preventDefault();
      if (!G.el.overlay.hidden) return;
      toggleRun();
    } else if (k === 'r' || k === 'R') {
      if (!G.el.overlay.hidden) return;
      resetWorld();
    } else if (k === 'h' || k === 'H') {
      G.el.help.hidden = !G.el.help.hidden;
    } else if (k === 'Escape') {
      if (!G.el.overlay.hidden) { G.el.overlay.hidden = true; G.state.overlayClosed = true; return; }
      G.el.help.hidden = true;
      select(null);
    } else if (k >= '1' && k <= '9') {
      var idx = Number(k) - 1;
      if (G.world.aircraft[idx]) select(G.world.aircraft[idx]);
    } else if (k === 'i' || k === 'I' || k === 'Enter') {
      /* 空情关的第二个动词：选中目标 + 选中飞机之后，回车就是「拦截」。
      键盘上有它，连着派三架的时候不用来回抓鼠标。 */
      if (isAir()) { tryIntercept(); }
    }
  }

  /* ------------------------------------------------------------ 绘制工具 */
  function px(x) { return G.cam.sx(x); }
  function pz(z) { return G.cam.sz(z); }
  function ppm() { return G.cam.ppm; }

  function poly(pts, fill, stroke, lw) {
    var ctx = G.ctx, i;
    ctx.beginPath();
    for (i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(px(pts[i][0]), pz(pts[i][1]));
      else ctx.lineTo(px(pts[i][0]), pz(pts[i][1]));
    }
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 1; ctx.stroke(); }
  }

  function wrect(x, z, w, h, fill, stroke, lw) {
    var X = px(x), Y = pz(z), Wd = w * ppm(), Hd = h * ppm();
    if (fill) { G.ctx.fillStyle = fill; G.ctx.fillRect(X, Y, Wd, Hd); }
    if (stroke) {
      G.ctx.strokeStyle = stroke;
      G.ctx.lineWidth = lw || 1;
      G.ctx.strokeRect(X + 0.5, Y + 0.5, Wd, Hd);
    }
  }

  /* 带底板的文字，避免压在甲板纹理上看不清。
   * avoid=true 时做一次简单避让：与已画的底板重叠就上移，最多试 3 档，仍冲突则放弃。
   * 这条规则专治「飞机挤在一起时呼号牌叠成一团」。
   * 空情关（mil）下不画底板：甲板本身已经压到近黑，绿字直接浮在黑底上，
   * 带方底反而像贴了一张纸——参考图的仪表字符全是无底的。 */
  function plate(s, x, y, color, align, size, avoid) {
    var ctx = G.ctx, w, h, tx, ty, i, mil = isAir();
    /* 画布上的最小字号：小于 10px 在 1366 屏上基本读不出来 */
    size = size || 10;
    h = Math.max(14, size + 5);
    w = s.length * size * 0.62 + 8;
    if (align === 'center') tx = x - w / 2;
    else if (align === 'right') tx = x - w;
    else tx = x;
    ty = y;
    if (avoid) {
      /* 冲突就上移让位；最多两档，再挤也照画 —— 宁可叠一层，也不能让呼号消失 */
      for (i = 0; i < 2; i++) {
        if (!boxHit(tx, ty - h + 3, w, h)) break;
        ty -= h + 3;
      }
    }
    if (G.lbl) G.lbl.push([tx, ty - h + 3, w, h]);
    if (mil) {
      color = milInk(color);
    }
    else {
      ctx.fillStyle = 'rgba(7,12,16,.86)';
      ctx.fillRect(tx, ty - h + 3, w, h);
    }
    ctx.fillStyle = color;
    ctx.font = size + 'px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, tx + 4, ty);
    return w;
  }

  /* 把常规配色的文字色映射到军用皮肤的三色体系上。
   * 逐个匹配而不是算色相：这套代码里的颜色就那么十来个，
   * 列出来一眼能看懂哪个标签会变成什么色，算色相反而没法预测。 */
  function milInk(c) {
    var s = String(c || '');
    function has(k) { return s.indexOf(k) >= 0; }
    if (has('201,84,63') || has('224,120,96') || has('e5715a') || has('201,122,94') ||
        has('240,184,162') || has('242,')) return MIL.red;
    if (has('233,182,79') || has('f6cd77') || has('e9b64f') || has('217,164,65') ||
        has('f0c266')) return MIL.amber;
    if (has('133,201,141') || has('85c98d') || has('162,214,162') ||
        has('127,174,127')) return MIL.ink;
    if (has('147,182,203') || has('168,203,222') || has('124,182,210') ||
        has('7cb6d2') || has('111,169,191') || has('168,219,236')) return MIL.cyan;
    return MIL.ink;
  }
  function boxHit(x, y, w, h) {
    var L = G.lbl, i, b;
    if (!L) return false;
    for (i = 0; i < L.length; i++) {
      b = L[i];
      if (x < b[0] + b[2] + 2 && x + w + 2 > b[0] &&
      y < b[1] + b[3] + 2 && y + h + 2 > b[1]) return true;
    }
    return false;
  }

  function draw() {
    var ctx = G.ctx;
    if (!ctx || !G.world) return;
    ctx.clearRect(0, 0, G.W, G.H);
    G.lbl = [];
    drawSea();
    drawLanes();
    drawHull();
    drawLandingArea();
    nightWash();
    drawHoldingArea();
    drawBlast();
    drawIsland();
    drawStations();
    drawFires();
    drawHangar();
    drawRoute();
    drawAircraft();
    drawTeams();
    drawKinetics();
    drawDeckLights();
    drawScale();
    drawRadar();
  }

  /* ------------------------------------------------------------ 空情雷达（C08）
   *
   * 这块屏只在空情关出现，占底栏左侧。它做的是一件事：把「四个扇区、三个距离环」
   * 这套极坐标摊成一张可以点的图——玩家不用在脑子里把公里、方位换算成威胁。
   *
   * 几条刻意的取舍：
   *  · 扫描线只用 world.t 做相位，绝不驱动光点位置。上一版起降特效就是因为
   *    让时间驱动位移，烟团一路飘出画布，看起来像特效和飞机脱了节。
   *  · 光点画在扫描线之下，扫描线是「读一遍」的节拍器，不是遮挡物。
   *  · 敌机进到最内环才闪烁。闪烁是唯一的动态提示，用多了整屏都在跳。
   *  · 光点按屏幕像素给 9 px 命中半径：雷达半径只有 80 px 上下，
   *    给 15 px 会连隔壁扇区的点一起选中。
   */
  var RAD_SWEEP = 1.5;   /* 扫描一圈的秒数 */

  function radarGeom() {
    var cv = G.rcv;
    if (!cv) return null;
    var cw = cv.clientWidth || 280, ch = cv.clientHeight || 280;
    var size = Math.min(cw, ch);
    /* 半径要先扣掉外面那一圈方位字与扇区编号：不扣的话 000 与 270
    两组方位数会被画布边缘切掉一半，读起来像少了两个扇区。
    方位字压在 1.17 R 上、字高约 9 px，所以真正的上限是
    「1.17R + 半个字高 ≤ 半宽」，直接用这条式子反推，圆盘长大以后
    才不会把「000」顶到边线上。 */
    var half = size / 2;
    return {
      w: cw, h: ch,
      cx: cw / 2, cy: ch / 2,
      R: Math.max(18, Math.min(half - 14, (half - 7) / 1.18))
    };
  }

  /* 极坐标 → 屏幕。0 度在正上方，顺时针增大：
  雷达的方位读数习惯就是这样，逆着画会让人下意识读错扇区编号。 */
  function radarPt(g, ang, r) {
    var a = (ang - 90) * Math.PI / 180;
    return { x: g.cx + Math.cos(a) * g.R * r, y: g.cy + Math.sin(a) * g.R * r };
  }

  /* 量程写在关卡里（air.rangeKm），缺省 48 km。
  画成数字比写「远 / 中 / 近」有用得多：学生对着环数就能说出
  「还有 32 公里」，简报里那句「20 秒内推一环」也才对得上距离。 */
  function radarRangeKm() {
    var ar = G.level && G.level.air;
    return (ar && ar.rangeKm) || 48;
  }

  /* 航迹余晖：每 0.7 秒记一个点，最多留 6 个。
  和扫描线一个道理——时间是刻度，不是位移；这里只记录光点曾经在哪，
  绝不拿时间去做偏移，否则整条航迹会自己往外飘。 */
  var RAD_TRAIL_DT = 0.7, RAD_TRAIL_MAX = 6;
  function pushTrail(id, ang, r, now) {
    if (!G.radarTrail) G.radarTrail = {};
    var list = G.radarTrail[id];
    if (!list) list = G.radarTrail[id] = [];
    var last = list.length ? list[list.length - 1] : null;
    if (last && now - last.t < RAD_TRAIL_DT) return list;
    list.push({ ang: ang, r: r, t: now });
    while (list.length > RAD_TRAIL_MAX) list.shift();
    return list;
  }

  function drawTrail(g, list, col) {
    if (!list || list.length < 2) return;
    var ctx = G.rctx, i, p;
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (i = 0; i < list.length; i++) {
      p = radarPt(g, list[i].ang, list[i].r);
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  }

  function drawRadar() {
    var cv = G.rcv, ctx = G.rctx, el = G.el;
    if (!cv || !ctx) return;
    if (el.radar && el.radar.hidden) return;
    /* 雷达十一关常驻：原先这里还有一句「没有 air 就直接返回」，
     * 非空情关的画布因此永远是空白。现在空的只是敌机那一层——
     * 扇区、环、方位、己方目标都由 world.radar 那份配置兜着。 */
    if (!G.world || !G.world.radar) return;

    var g = radarGeom();
    if (!g) return;
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    var pw = Math.round(g.w * dpr), ph = Math.round(g.h * dpr);
    if (cv.width !== pw || cv.height !== ph) {
      cv.width = pw;
      cv.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, g.w, g.h);

    var A = G.world.radar || G.world.air, sectors = A.sectors, rings = A.rings;
    var span = 360 / sectors;
    var i, j, p, p2, a0, a1;

    var rangeKm = radarRangeKm();
    var bandKm = rangeKm / (rings + 1);

    /* 底：同心环 + 十字 + 外框。
    军用皮肤下这一层再补三样东西，都是从座舱照片上抄的：
    ① 两根主轴的「长刻度」——圆心到外环每隔一格打一小段横杠，
       读方位时眼睛有落脚点；
    ② 一圈外框双线，内侧那圈只画四个 45° 弧段，像示波管的护角；
    ③ 底噪——一层极淡的随机麻点，让屏幕看起来是「在工作的」。
       麻点用固定种子的伪随机，不能用 Math.random，否则每帧都在跳。 */
    var MILR = isAir();
    ctx.strokeStyle = MILR ? 'rgba(51,255,102,.34)' : 'rgba(70,120,96,.42)';
    ctx.lineWidth = 1;
    for (i = 1; i <= rings + 1; i++) {
      var rr = i / (rings + 1);
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, g.R * rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(g.cx - g.R, g.cy); ctx.lineTo(g.cx + g.R, g.cy);
    ctx.moveTo(g.cx, g.cy - g.R); ctx.lineTo(g.cx, g.cy + g.R);
    ctx.stroke();

    if (MILR) {
      /* ① 主轴长刻度：沿十字轴每 1/8 环打一道 5 px 横杠 */
      ctx.strokeStyle = 'rgba(51,255,102,.22)';
      for (i = 1; i <= 8; i++) {
        var t = i / 8;
        if (Math.abs(t * (rings + 1) - Math.round(t * (rings + 1))) < 1e-6) continue;
        var dv = g.R * t;
        ctx.beginPath();
        ctx.moveTo(g.cx - 4, g.cy - dv); ctx.lineTo(g.cx + 4, g.cy - dv);
        ctx.moveTo(g.cx - 4, g.cy + dv); ctx.lineTo(g.cx + 4, g.cy + dv);
        ctx.moveTo(g.cx - dv, g.cy - 4); ctx.lineTo(g.cx - dv, g.cy + 4);
        ctx.moveTo(g.cx + dv, g.cy - 4); ctx.lineTo(g.cx + dv, g.cy + 4);
        ctx.stroke();
      }
      /* ② 护角弧：只画斜对角四段，留出上下左右的口子 —— 整圈实线
         会把圆盘封成一个饼，护角开口才像屏幕的边。 */
      ctx.strokeStyle = 'rgba(51,255,102,.55)';
      ctx.lineWidth = 1.4;
      for (i = 0; i < 4; i++) {
        var a1 = (i * 90 + 13) * Math.PI / 180;
        ctx.beginPath();
        ctx.arc(g.cx, g.cy, g.R + 9, a1, a1 + 64 * Math.PI / 180);
        ctx.stroke();
      }
      ctx.lineWidth = 1;
      /* ③ 底噪：竖向排布的稀疏短点，固定种子 —— 这是「示波管」和
         「矢量图」的区别所在，屏幕得有一点不干净的颗粒感。 */
      ctx.fillStyle = 'rgba(51,255,102,.10)';
      var seed = 20260805;
      for (i = 0; i < 220; i++) {
        seed = (seed * 1103515245 + 12345) % 2147483648;
        var nx = (seed / 2147483648) * g.w;
        seed = (seed * 1103515245 + 12345) % 2147483648;
        var ny = (seed / 2147483648) * g.h;
        ctx.fillRect(nx, ny, 1, 1);
      }
    }

    /* 量程刻度：不在环上标公里数。
    试过沿正右方标，四条环的「12km/24km/36km/48km」横向挤成一团；
    换任何一条径线都会撞上 12 个方位数中的一个——圆周只有这么宽，
    环与环之间就 17 px，字比间距宽。改由头部那句「每环 12 km」交代，
    具体距离去航迹列表里读，那里一条一行，比在圆上找数字快。 */

    /* 扇区分界：从圆心往外，但只到外环，别和画布边框连成一片 */
    ctx.strokeStyle = MILR ? 'rgba(51,255,102,.20)' : 'rgba(70,120,96,.30)';
    ctx.setLineDash([3, 4]);
    for (i = 0; i < sectors; i++) {
      a0 = i * span;
      p = radarPt(g, a0, 1);
      ctx.beginPath();
      ctx.moveTo(g.cx, g.cy);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    /* 30 度刻度：贴在环外面，读方位用。整 90 度那四根加长。 */
    ctx.strokeStyle = MILR ? 'rgba(51,255,102,.45)' : 'rgba(90,140,110,.55)';
    for (i = 0; i < 12; i++) {
      p = radarPt(g, i * 30, 1);
      p2 = radarPt(g, i * 30, i % 3 === 0 ? 1.09 : 1.045);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }

    /* 方位读数：每 30 度一个三位数。真实 PPI 就是这么标的，
    学生念「目标在 060」比念「在 1 号扇区」更容易和简报对上。
    字号跟着圆盘走：圆盘长到 96 半径后，还给 8 px 就白瞎了这块地方。 */
    var labFs = Math.max(8, Math.min(11, Math.round(g.R / 11)));
    ctx.fillStyle = MILR ? 'rgba(126,240,161,.82)' : 'rgba(147,165,173,.82)';
    ctx.font = labFs + 'px ' + C.MONO;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (i = 0; i < 12; i++) {
      var az = i * 30;
      var lbl = (az < 100 ? '0' : '') + (az < 10 ? '0' : '') + az;
      p = radarPt(g, az, 1.17);
      ctx.fillText(lbl, p.x, p.y);
    }

    /* 扇区编号：压在环内 1.05 处、贴着扇区中线。走到环外会和方位数打架。 */
    ctx.fillStyle = MILR ? 'rgba(255,212,0,.85)' : 'rgba(233,182,79,.85)';
    ctx.font = (labFs + 1.5) + 'px ' + C.MONO;
    for (i = 0; i < sectors; i++) {
      p = radarPt(g, i * span + span / 2, 1.05);
      ctx.fillText('S' + i, p.x, p.y);
    }

    /* 圆心 = 本舰 */
    ctx.fillStyle = 'rgba(133,201,141,.95)';
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, 2.4, 0, Math.PI * 2);
    ctx.fill();

    var shapes = [];
    var now = G.world.t || 0;

    /* 跟着扫描线扫过去的地方亮一点：把「刚扫到」的意思画出来，
    但亮度只作用在环上，不作用在光点——光点要一直看得见。 */
    var sweepDeg = (now / RAD_SWEEP % 1) * 360;
    var sEnd = radarPt(g, sweepDeg, 1);
    ctx.strokeStyle = MILR ? 'rgba(51,255,102,.75)' : 'rgba(133,201,141,.60)';
    ctx.lineWidth = MILR ? 1.4 : 1;
    ctx.beginPath();
    ctx.moveTo(g.cx, g.cy);
    ctx.lineTo(sEnd.x, sEnd.y);
    ctx.stroke();
    ctx.lineWidth = 1;
    /* 余辉：拖在扫描线后面的扇形由几段同心弧叠出来，一段比一段淡。
       不能用渐变（自检禁止），但「多画几段、每段降一点 alpha」
       在屏幕上看不出接缝——这是这套皮肤里最像示波管的一笔。 */
    var glowSteps = MILR ? 5 : 1;
    for (j = 0; j < glowSteps; j++) {
      var g0 = (sweepDeg - 90 - (26 + j * 13)) * Math.PI / 180;
      var g1 = (sweepDeg - 90 - j * 13) * Math.PI / 180;
      ctx.fillStyle = MILR
        ? 'rgba(51,255,102,' + (0.085 - j * 0.015).toFixed(3) + ')'
        : 'rgba(133,201,141,.05)';
      ctx.beginPath();
      ctx.moveTo(g.cx, g.cy);
      ctx.arc(g.cx, g.cy, g.R, g0, g1);
      ctx.closePath();
      ctx.fill();
    }

    /* 友机：绿色空心菱形 + 一段航迹余晖。
     * 读的是 radarFriends() 而不是 airFriendlies()：前者在非空情关里
     * 把等待航线、进近、滑跑也标出来——那正是「甲板雷达」要回答的问题
     * （甲板外面还有几架、在哪个方位）。空情关两者等价。 */
    if (!G.radarTrail) G.radarTrail = {};
    var frees = G.world.radarFriends();
    for (i = 0; i < frees.length; i++) {
      var fa = G.world.friendPolar(frees[i]);
      var fr = frees[i];
      var isSel = G.sel && G.sel.id === fr.id;
      drawTrail(g, pushTrail(fr.id, fa.ang, fa.r, now), 'rgba(133,201,141,.30)');
      p = radarPt(g, fa.ang, fa.r);
      ctx.strokeStyle = isSel ? '#f6cd77' : 'rgba(133,201,141,.92)';
      ctx.lineWidth = isSel ? 1.6 : 1.1;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 4.4);
      ctx.lineTo(p.x + 4.4, p.y);
      ctx.lineTo(p.x, p.y + 4.4);
      ctx.lineTo(p.x - 4.4, p.y);
      ctx.closePath();
      ctx.stroke();
      /* 还带着弹，就在中心点一下：雷达上分不清「能打」和「只是飞着」
      时，玩家会挑到一架没弹的飞机，白点一次「拦截」。 */
      if (fr.ord > 0) {
        ctx.fillStyle = isSel ? '#f6cd77' : 'rgba(133,201,141,.85)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      if (fr.transit > 0) {
        /* 转场中画一个小尾巴，说明这架正在换扇区、此刻不能接敌 */
        ctx.strokeStyle = 'rgba(233,182,79,.55)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
        ctx.stroke();
      }
      shapes.push({ kind: 'friend', id: fr.id, x: p.x, y: p.y });
    }

    /* 敌机与交战：红三角 / 黄叉（咬住）/ 淡出叉（已击落）。
     * 非空情关的 radar.inbound 恒为空数组，这一整段自然什么都不画。 */
    var all = (G.world.radar || G.world.air).inbound;
    for (i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.state === 'killed' || e.state === 'leaked') continue;
      var ea = G.world.airPolar(e);
      p = radarPt(g, ea.ang, ea.r);
      /* 航迹只对进场中的敌机画：被咬住的敌机在原地规避，
      给它拖一条尾巴反而像在往外跑。 */
      if (e.state === 'inbound') {
        drawTrail(g, pushTrail(e.id, ea.ang, ea.r, now), 'rgba(229,113,90,.26)');
      }
      /* 航向矢量：指向圆心（它就是要来打本舰的）。
      长度按「还剩几环」给，越近越短——和距离读数一致。 */
      var hx = radarPt(g, ea.ang, Math.max(0, ea.r - 0.14));
      ctx.strokeStyle = e.state === 'engaged' ? 'rgba(233,182,79,.45)' : 'rgba(229,113,90,.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(hx.x, hx.y);
      ctx.stroke();
      var blink = e.ring <= 0 ? (Math.sin(now * 7) > -0.2) : true;
      if (e.state === 'engaged') {
        ctx.strokeStyle = 'rgba(233,182,79,.95)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(p.x - 4, p.y - 4); ctx.lineTo(p.x + 4, p.y + 4);
        ctx.moveTo(p.x + 4, p.y - 4); ctx.lineTo(p.x - 4, p.y + 4);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 7.5, 0, Math.PI * 2);
        ctx.stroke();
      } else if (blink) {
        ctx.fillStyle = 'rgba(229,113,90,.95)';
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - 4.8);
        ctx.lineTo(p.x + 4.6, p.y + 3.4);
        ctx.lineTo(p.x - 4.6, p.y + 3.4);
        ctx.closePath();
        ctx.fill();
      }
      if (G.selTarget && G.selTarget.id === e.id) {
        ctx.strokeStyle = '#f6cd77';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      shapes.push({ kind: 'foe', id: e.id, x: p.x, y: p.y });
    }

    /* 已结束的目标留一个短痕：屏幕上还看得见"刚才那一下打在哪"，
    但不能再点。痕迹只留最近 6 个，否则打多了满屏都是叉。
    同时把它的航迹余晖一起清掉——目标都不在了，尾巴还在画，
    看起来像还有一架在那儿飞。 */
    var marks = all.filter(function (x) { return x.state === 'killed' || x.state === 'leaked'; });
    marks = marks.slice(Math.max(0, marks.length - 6));
    for (i = 0; i < marks.length; i++) {
      var mk = marks[i];
      delete G.radarTrail[mk.id];
      var ma = G.world.airPolar(mk);
      p = radarPt(g, ma.ang, ma.r);
      var age = mk.doneAt == null ? 99 : now - mk.doneAt;
      var fade = Math.max(0, 1 - age / 14);
      if (fade <= 0) continue;
      var col = mk.state === 'killed' ? '133,201,141' : '229,113,90';
      ctx.strokeStyle = 'rgba(' + col + ',' + (fade * 0.8).toFixed(2) + ')';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(p.x - 3.5, p.y - 3.5); ctx.lineTo(p.x + 3.5, p.y + 3.5);
      ctx.moveTo(p.x + 3.5, p.y - 3.5); ctx.lineTo(p.x - 3.5, p.y + 3.5);
      ctx.stroke();
      /* 击落 / 突防的字样压在叉的下方：一屏上四五个叉时，
      光看颜色分不清哪个是打下来的、哪个是漏过去的。 */
      if (fade > 0.25) {
        ctx.fillStyle = 'rgba(' + col + ',' + (fade * 0.7).toFixed(2) + ')';
        ctx.font = '7.5px ' + C.MONO;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(mk.state === 'killed' ? 'K' : 'L', p.x, p.y + 6);
      }
    }

    G.radarShapes = shapes;
    syncRadarPanel();
  }

  /* 雷达右侧的读数：状态只有一个来源（world.airStatus），
  画布、面板、横幅都读它，避免三处各说一套。 */
  function syncRadarPanel() {
    var el = G.el, w = G.world;
    if (!w || !w.radar || !el.radar || el.radar.hidden) return;
    var A = w.airStatus();
    if (!A) return;
    /* 友机数：空情关报「在空域里的」，其余关报「甲板以外所有在飞的」——
     * 后者才是这一关玩家真正要管的人数。 */
    if (el.radar_friend) el.radar_friend.textContent = String(w.radarFriends().length);
    if (el.radar_foe) {
      /* 非空情关没有敌机这个概念，写 0 会让人以为「零威胁」，
       * 写「—」才是实话：这一栏对这几关不适用。 */
      el.radar_foe.textContent = w.air ? String(A.live) : '—';
    }
    if (el.radar_kill) el.radar_kill.textContent = w.air ? String(A.kills) : '—';
    if (el.radar_leak) el.radar_leak.textContent = w.air ? (A.leaked + ' / ' + A.maxLeak) : '—';
    if (el.radar_rate) el.radar_rate.textContent = RAD_SWEEP + ' s/圈';
    if (el.radar_scope) {
      /* 量程直接报公里：简报里说的是「20 秒内推一环」，
      环与公里的对应关系只能靠这一行给出。
      前缀「量程」已经由旁边的 .rs-k 标签给出，这里只留数值。 */
      var ar0 = (G.level && G.level.air) || {};
      var per = Math.round(radarRangeKm() / ((ar0.rings || 3) + 1));
      el.radar_scope.textContent = radarRangeKm() + ' km · 每环 ' + per + ' km';
    }
    var th = el.radar_threat;
    if (th) {
      /* 没有空域的关恒为「低」：它们的雷达是甲板雷达，威胁这一栏本来
       * 就没有意义，标红反倒会让人去找敌人。 */
      var tone = !w.air ? 'low' : (A.leakedOut ? 'high' : A.live > 0 ? 'mid' : 'low');
      th.className = tone;
      th.textContent = tone === 'high' ? '超限' : tone === 'mid' ? '高' : '低';
    }
    if (el.radar_mode) {
      /* 名字那一格已经写了「甲板雷达」，这里就不再重复一遍；
       * 只报扇区数，和空情关那一行读法一致（「4 扇区 × 3 环」）。 */
      el.radar_mode.textContent = w.air
        ? (A.sectors + ' 扇区 × ' + A.rings + ' 环')
        : (A.sectors + ' 扇区 · 无空情');
    }
    /* 表头名字也跟着改口：十一关共用同一块屏，但「空情显示器」这个名字
     * 在有敌人的那一关才成立。其余关它画的是自己甲板以外的那几架，
     * 叫「甲板雷达」才是实话——第一眼看错名字，后面六格读数就都会读歪。 */
    if (el.radar_name) el.radar_name.textContent = w.air ? '空情显示器' : '甲板雷达';
    /* 中继读数：转场时间是本关唯一会变的硬数字（9 s ↔ 4 s），
     * 光写「已中继」不够——玩家得能看出「快了多少」，
     * 否则预警机就只是一个好看的点。没有预警机的关卡整段隐藏。 */
    if (el.radar_relay) {
      var hasRl = !!(G.level.air && G.level.air.relay);
      el.radar_relay.hidden = !hasRl;
      if (hasRl) {
        el.radar_relay.className = 'rh-relay ' + (A.relayOn ? 'on' : 'off');
        el.radar_relay.textContent = A.relayOn
        ? '中继 · ' + A.relayBy + ' · 转场 ' + A.transitTime.toFixed(0) + ' s'
        : '无中继 · 转场 ' + A.transitTime.toFixed(0) + ' s';
      }
    }
    if (el.radar_sweep) {
      /* 目标数比扫描速度更值得占这行字：扫描是恒定节拍，不用报。
       * 锁了目标就换成下一步该按什么——玩家点完红点最常犯的错是
       * 以为「点了就等于派了」，这里必须写清楚还差一下。 */
      var tg = G.selTarget;
      if (!w.air) el.radar_sweep.textContent = '甲板雷达 · 只显示己方目标';
      else if (tg && tg.state === 'inbound') {
        el.radar_sweep.textContent = '已锁定 ' + (tg.sector + 1) + ' 号扇区 · 按「拦截」';
      } else {
        el.radar_sweep.textContent = A.live > 0
        ? '点红点选中 · ' + A.live + ' 个目标'
        : '点红点选中目标';
      }
    }
    renderTracks(A);
  }

  /* 航迹列表：把雷达上那几个点翻译成可以念出来的句子。
  一屏四个目标时，光点只说明「有这个方向」，说不清「哪个更急」——
  而这是本关唯一需要判断的事。按「环数升序 + 同一环里进度大的在前」
  排，最上面那行永远是此刻最该拦的。 */
  function renderTracks(A) {
    var box = G.el.radar_tracks;
    if (!box) return;
    var list = (A.inbound || []).filter(function (e) {
      return e.state === 'inbound' || e.state === 'engaged';
    });
    list.sort(function (a, b) {
      if (a.ring !== b.ring) return a.ring - b.ring;
      return (b.prog || 0) - (a.prog || 0);
    });
    list = list.slice(0, 3);
    var span = 360 / (A.sectors || 4);
    /* 空列表也要进 key：否则「等待雷达截获 → 空域无目标」这一步永远不触发，
    因为两种情况算出来的 key 都是空串，缓存直接返回了。 */
    var key = list.length
    ? list.map(function (e) { return e.id + e.state + e.ring; }).join(',')
    : '0:' + (G.world && G.world.air ? (A.spawned > 0 ? 'dark' : 'wait') : 'deck');
    /* 没变化就不重建 DOM：每帧重建会把点击吃掉，而且看不出数值在动。 */
    if (G.trackKey === key) return;
    G.trackKey = key;
    box.innerHTML = '';
    if (!list.length) {
      var em = document.createElement('div');
      em.className = 'rs-empty';
      em.textContent = !(G.world && G.world.air) ? '甲板雷达 · 无空情'
        : (A.spawned > 0 ? '空域无目标' : '等待雷达截获');
      box.appendChild(em);
      return;
    }
    var i, e, row, d, az, st, azs;
    for (i = 0; i < list.length; i++) {
      e = list[i];
      az = Math.round(e.sector * span + span / 2);
      azs = (az < 100 ? '0' : '') + (az < 10 ? '0' : '') + az;
      d = (e.ring + 1) / ((A.rings || 3) + 1);
      /* 敌机的状态词不能借用友机的「进场」——那在本程序里专指获准降落。
       * 敌机只有三态：还在往里推 / 已到最内环 / 正被咬住。 */
      st = e.state === 'engaged' ? '交战' : e.ring <= 0 ? '内环' : '内推';
      row = document.createElement('div');
      row.className = 'rs-track' + (e.state === 'engaged' ? ' engaged' : '') +
      (e.ring <= 0 ? ' near' : '');
      row.innerHTML = '<span class="tk-id">' + e.id.toUpperCase() + '</span>' +
      '<span class="tk-br">' + azs + '</span>' +
      '<span class="tk-rg">' + Math.round(radarRangeKm() * d) + 'km</span>' +
      '<span class="tk-st">' + st + '</span>';
      box.appendChild(row);
    }
  }
  /* 雷达光点命中：按屏幕像素找最近的光点。11 px 是量出来的——
  雷达半径从 40 px 长到 110 px 上下之后，光点之间拉开了，
  给 15 px 仍会连隔壁扇区的点一起选中，给 9 px 又太难点。 */
  function hitRadar(px, py) {
    var list = G.radarShapes || [], best = null, bestD = 11, i, s, d;
    for (i = 0; i < list.length; i++) {
      s = list[i];
      if (s.kind !== 'foe') continue;
      d = Math.sqrt((s.x - px) * (s.x - px) + (s.y - py) * (s.y - py));
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  /* 点雷达上的红点：选中「要打的敌人」，而不是选中飞机。
   * 这与画布上的点选不冲突——甲板上的点击永远落不到敌机上。 */
  function onRadarClick(e) {
    if (!G.el.overlay.hidden || !G.el.help.hidden) return;
    var r = G.rcv.getBoundingClientRect();
    var hit = hitRadar(e.clientX - r.left, e.clientY - r.top);
    if (!hit) {
      G.selTarget = null;
      sync();
      draw();
      return;
    }
    var e0 = G.world.airById(hit.id);
    if (!e0) return;
    G.selTarget = e0;
    /* 顺手把「最能打的那架友机」选中：玩家的意图是「拦它」，
    让他再去甲板/面板上找飞机多一步，而那一步没有任何决策含量。 */
    var frees = G.world.airFriendlies();
    var bestAc = null, bestScore = -1e9, i, ac, sc;
    for (i = 0; i < frees.length; i++) {
      ac = frees[i];
      if (ac.ord <= 0) continue;
      sc = (ac.sector === e0.sector ? 100 : 0) + (ac.transit <= 0 ? 50 : -ac.transit);
      if (sc > bestScore) { bestScore = sc; bestAc = ac; }
    }
    if (bestAc) G.sel = bestAc;
    /* 只选中，不自动派机：点一下红点就替你决定「哪架去拦」，
    等于把本关唯一有价值的判断拿走了。选好之后按「拦截」或回车才动手。 */
    var t0 = G.selTarget;
    toast('已锁定 ' + (t0.sector + 1) + ' 号扇区目标' + (bestAc ? ' · 按「拦截」派出' + bestAc.callsign : ' · 手上没有能动的飞机'));
    sync();
    draw();
  }

  /* 拦截：唯一一个「点了就发生」的空情操作。 */
  function tryIntercept() {
    var ac = G.sel, t = G.selTarget;
    if (!ac) { toast('先选中一架空中的飞机'); return false; }
    if (!t) { toast('先在雷达上点一个红点'); return false; }
    var r = G.world.intercept(ac.id, t.id);
    if (!r.ok) { toast(r.msg); sync(); draw(); return true; }
    addLog('info', ac.callsign + ' 前去拦截：' + t.sector + ' 号扇区');
    toast(ac.callsign + ' 前往 ' + t.sector + ' 号扇区拦截');
    sync();
    draw();
    return true;
  }


  /* 夜间压暗：只压静态部分（海面、舰体、着舰带），
   * 飞机与站位在压暗之后画，仍然清晰——夜里甲板是暗的，但你要看的东西必须看得见。 */
  function nightWash() {
    if (!isNight()) return;
    var ctx = G.ctx;
    ctx.fillStyle = 'rgba(2,6,10,.46)';
    ctx.fillRect(0, 0, G.W, G.H);
  }

  /* 夜间灯光：甲板边灯 + 助降灯（菲涅尔透镜）。
   * 这两样是本关唯一的信息来源，所以画在压暗层之上，亮度直接对应游戏里的灯光档位。 */
  function drawDeckLights() {
    if (!isNight()) return;
    var ctx = G.ctx, L = G.level.landing, lv = G.world.lights.deck, i, t, k;
    if (!L) return;

    /* 沿斜角着舰带两侧的边灯 */
    var dx = L.bx - L.ax, dz = L.bz - L.az;
    var len = Math.sqrt(dx * dx + dz * dz) || 1;
    var nx = -dz / len, nz = dx / len;
    var half = L.halfWidth + 2.4;
    var count = 14;
    var col, r, alpha;
    if (lv === 'full') { col = '255,246,226'; r = 2.0; alpha = .92; }
    else if (lv === 'dim') { col = '233,182,79'; r = 1.7; alpha = .88; }
    else { col = '201,84,63'; r = 1.5; alpha = .30; }

    for (i = 0; i < count; i++) {
      k = i / (count - 1);
      t = 6 + k * (len - 10);
      var px0 = L.ax + dx / len * t, pz0 = L.az + dz / len * t;
      ctx.fillStyle = 'rgba(' + col + ',' + alpha + ')';
      ctx.beginPath();
      ctx.arc(px(px0 + nx * half), pz(pz0 + nz * half), r, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px(px0 - nx * half), pz(pz0 - nz * half), r, 0, Math.PI * 2);
      ctx.fill();
    }

    /* 照明全亮时加一层「泛光」：不用渐变，靠几层低透明度描边叠出来 */
    if (lv === 'full') {
      ctx.save();
      for (i = 3; i >= 1; i--) {
        ctx.strokeStyle = 'rgba(255,246,226,' + (0.05 * i) + ')';
        ctx.lineWidth = i * 5;
        ctx.beginPath();
        ctx.moveTo(px(L.ax + nx * half), pz(L.az + nz * half));
        ctx.lineTo(px(L.bx + nx * half), pz(L.bz + nz * half));
        ctx.stroke();
      }
      ctx.restore();
    }

    /* 助降灯：默认装在半透明着舰带端口外侧的左舷；关卡可以用 optics 显式给坐标。
     * 为什么要能指定：待机线是往舰尾方向排的，灯如果也跟着着舰带端点算法走，
     * 就会正好落在空中待机的那一排飞机里，屏幕上看起来像贴在机群上的牌子。 */
    var op = G.level.optics;
    var lx = op ? op.x : L.ax - 14;
    var lz = op ? op.z : L.az + 12;
    var on = G.world.lights.optics;
    var bx = px(lx), bz = pz(lz);
    ctx.fillStyle = on ? 'rgba(10,18,24,.92)' : 'rgba(10,14,18,.86)';
    ctx.fillRect(bx - 13, bz - 17, 26, 34);
    ctx.strokeStyle = on ? 'rgba(198,214,222,.66)' : 'rgba(120,140,150,.34)';
    ctx.lineWidth = 1;
    ctx.strokeRect(bx - 13, bz - 17, 26, 34);

    if (on) {
      /* 四条绿色基准条：飞行员靠「球」相对这几条的位置判断高低 */
      ctx.strokeStyle = 'rgba(133,201,141,.92)';
      ctx.lineWidth = 1.6;
      for (i = 0; i < 4; i++) {
        var gy = bz + 8 - i * 5.2;
        ctx.beginPath();
        ctx.moveTo(bx - 9, gy);
        ctx.lineTo(bx + 9, gy);
        ctx.stroke();
      }
      /* 琥珀色的「球」：稳定停在中线（真实装置里它随飞机高低上下滑） */
      ctx.fillStyle = 'rgba(246,205,119,.98)';
      ctx.beginPath();
      ctx.arc(bx, bz + 8 - 5.2 * 1.5, 3.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,246,226,.72)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(bx, bz + 8 - 5.2 * 1.5, 5.6, 0, Math.PI * 2);
      ctx.stroke();
    }
    plate(on ? '助降灯 · 开' : '助降灯 · 关', bx, bz + 27,
    on ? 'rgba(133,201,141,.98)' : 'rgba(201,84,63,.92)', 'center', 10.5);
  }

  function drawSea() {
    var ctx = G.ctx, i;
    if (isAir()) {
      /* 军用皮肤：海面就是一块纯黑的示波管底，铺一层极淡的方格网 （座舱地图页的经纬格），右下角标航区。方格比波纹更有"仪表"味： 波纹是海，方格是坐标。 */
      ctx.fillStyle = MIL.sea;
      ctx.fillRect(0, 0, G.W, G.H);
      ctx.strokeStyle = MIL.grid;
      ctx.lineWidth = 1;
      var step = Math.max(48, Math.round(G.W / 16));
      for (i = 0; i < G.W; i += step) {
        ctx.beginPath();
        ctx.moveTo(i + .5, 0);
        ctx.lineTo(i + .5, G.H);
        ctx.stroke();
      }
      for (i = 0; i < G.H; i += step) {
        ctx.beginPath();
        ctx.moveTo(0, i + .5);
        ctx.lineTo(G.W, i + .5);
        ctx.stroke();
      }
      ctx.fillStyle = MIL.dim;
      ctx.font = '10.5px ui-monospace, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('PACIFIC · SEA 2 · SECTOR 04', 14, G.H - 16);
      return;
    }
    ctx.fillStyle = '#0a161d';
    ctx.fillRect(0, 0, G.W, G.H);
    ctx.strokeStyle = 'rgba(95,143,168,.09)';
    ctx.lineWidth = 1;
    for (i = 0; i < 9; i++) {
      var y = (i + 1) * G.H / 10;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(G.W, y - 6);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(124,182,210,.42)';
    ctx.font = '11.5px ui-monospace, Consolas, monospace';
    ctx.fillText('太平洋 · 海况 2', 14, G.H - 18);
  }

  function drawLanes() {
    var ctx = G.ctx, i, l, a, b;
    ctx.strokeStyle = isAir() ? 'rgba(51,255,102,.16)' : 'rgba(217,164,65,.11)';
    ctx.lineWidth = 1;
    for (i = 0; i < G.world.lanes.length; i++) {
      l = G.world.lanes[i];
      a = G.world.byId[l.a];
      b = G.world.byId[l.b];
      ctx.beginPath();
      ctx.moveTo(px(a.x), pz(a.z));
      ctx.lineTo(px(b.x), pz(b.z));
      ctx.stroke();
    }
  }

  function drawHull() {
    var ctx = G.ctx, i;

    /* 两套配色在这里一次性取好：mil 皮肤下舰体是黑底绿线，
     * 甲板是近黑底 + 亮绿轮廓。写成 C 对象而不是每处 isAir() 三元，
     * 是因为下面要连续改十几个色号，逐处判断太容易漏。 */
    var C = isAir() ? {
      hullF: MIL.hull,
      hullS: MIL.hullLine,
      deckF: MIL.deck,
      deckS: MIL.deckLine,
      inner: MIL.seam,
      seam: MIL.seam,
      liftF: '#020c07',
      liftS: MIL.line2,
      liftHatch: 'rgba(51,255,102,.20)',
      liftTxt: MIL.ink,
      spare: 'rgba(51,255,102,.16)',
      tie: 'rgba(51,255,102,.22)',
      walk: 'rgba(255,212,0,.22)',
      edge: MIL.amber,
      hullNo: MIL.dim
    }
    : {
      hullF: '#0f171c',
      hullS: '#6d838f',
      deckF: '#2b3942',
      deckS: '#b8c9d2',
      inner: 'rgba(198,214,222,.26)',
      seam: 'rgba(198,214,222,.17)',
      liftF: '#26343b',
      liftS: 'rgba(154,172,181,.42)',
      liftHatch: 'rgba(127,174,127,.24)',
      liftTxt: 'rgba(162,214,162,.92)',
      spare: 'rgba(198,214,222,.16)',
      tie: 'rgba(198,214,222,.16)',
      walk: 'rgba(217,164,65,.22)',
      edge: '#d9a441',
      hullNo: '#cfe0e6'
    };
    /* 舰体：按参考图（舰尾在左、舰艏在右）绘制；舰艏宽平截，艉肩收窄 */
    var hull = [[0, 38], [2, 31], [10, 26], [27, 23], [42, 19], [48, 7],
    [65, 4], [86, 5], [214, 3], [226, 5], [239, 13], [251, 21],
    [274, 25], [299, 27], [311, 28], [316, 30], [316, 74],
    [311, 76], [299, 77], [274, 79], [251, 81], [239, 89], [226, 97], [214, 99],
    [86, 97], [65, 98], [48, 95], [42, 81], [27, 77], [10, 74],
    [2, 69], [0, 62]];

    poly(hull, C.hullF, C.hullS, 1.8);
    /* 飞行甲板：宽阔长方形主甲板，艉部斜肩、舰艏短倒角接垂直端面 */
    var deck = [[4, 39], [6, 33], [13, 29], [29, 26], [44, 22], [51, 11],
    [67, 8], [87, 9], [212, 7], [223, 9], [236, 17], [249, 25],
    [272, 29], [296, 31], [307, 32], [311, 34], [311, 70],
    [307, 72], [296, 73], [272, 75], [249, 77], [236, 85], [223, 93], [212, 95],
    [87, 93], [67, 94], [51, 91], [44, 79], [29, 75], [13, 72],
    [6, 68], [4, 61]];

    poly(deck, C.deckF, C.deckS, 1.5);
    /* 甲板内框跟随不对称外形；舰艏用短平边收口，不做尖头 */
    var inner = [[8, 40], [10, 35], [17, 32], [31, 29], [47, 25], [54, 15],
    [69, 12], [88, 13], [210, 11], [221, 13], [234, 21], [247, 29],
    [270, 33], [293, 35], [303, 36], [304, 38], [304, 66],
    [303, 68], [293, 69], [270, 71], [247, 73], [234, 81], [221, 89], [210, 91],
    [88, 89], [69, 90], [54, 87], [47, 76], [31, 72], [17, 69],
    [10, 66], [8, 60]];

    poly(inner, null, C.inner, 1);
    /* 甲板板缝：裁在甲板轮廓内 */
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(px(deck[0][0]), pz(deck[0][1]));
    for (i = 1; i < deck.length; i++) ctx.lineTo(px(deck[i][0]), pz(deck[i][1]));
    ctx.closePath();
    ctx.clip();
    ctx.strokeStyle = C.seam;
    ctx.lineWidth = 1;
    for (i = 0; i < 11; i++) {
      var x = 18 + i * 25;
      ctx.beginPath();
      ctx.moveTo(px(x), pz(8));
      ctx.lineTo(px(x + 4), pz(92));
      ctx.stroke();
    }
    for (i = 0; i < 4; i++) {
      var z = 26 + i * 15;
      ctx.beginPath();
      ctx.moveTo(px(12), pz(z));
      ctx.lineTo(px(284), pz(z + 1));
      ctx.stroke();
    }
    ctx.restore();

    /* 右舷三台舷侧升降机（E2/E3/E4）：依参考平面图布置在舰体同侧下缘 */
    var lifts = [[54, 84, 21, 16, 'E2'], [114, 84, 21, 16, 'E3'],
    [186, 80, 21, 16, 'E4']];
    for (i = 0; i < lifts.length; i++) {
      var lf = lifts[i];
      var lx = px(lf[0]), ly = pz(lf[1]), lw = lf[2] * ppm(), lh = lf[3] * ppm();
      ctx.fillStyle = C.liftF;
      ctx.fillRect(lx, ly, lw, lh);
      ctx.strokeStyle = C.liftS;
      ctx.lineWidth = 1.2;
      ctx.strokeRect(lx, ly, lw, lh);
      ctx.save();
      ctx.beginPath();
      ctx.rect(lx, ly, lw, lh);
      ctx.clip();
      ctx.strokeStyle = C.liftHatch;
      ctx.lineWidth = 1;
      for (var h = 0; h < 5; h++) {
        ctx.beginPath();
        ctx.moveTo(lx + h * 7, ly);
        ctx.lineTo(lx + h * 7 - lh, ly + lh);
        ctx.stroke();
      }
      ctx.restore();
      plate(lf[4], lx + 3, ly + 12, C.liftTxt, 'left', 10);
    }

    /* 备用弹射位（封存） */
    ctx.save();
    ctx.strokeStyle = C.spare;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(px(80), pz(83));
    ctx.lineTo(px(176), pz(74));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    /* 系留点 */
    ctx.fillStyle = C.tie;
    for (i = 0; i < 8; i++) {
      for (var j = 0; j < 3; j++) {
        ctx.fillRect(px(28 + i * 34), pz(22 + j * 20), 1.4, 1.4);
      }
    }

    /* 舷侧走道与甲板边灯 */
    ctx.strokeStyle = C.walk;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(8), pz(18));
    ctx.lineTo(px(8), pz(72));
    ctx.stroke();
    ctx.fillStyle = C.edge;
    for (i = 0; i < 14; i++) {
      ctx.fillRect(px(18 + i * 17), pz(84) - 1, 2, 2);
      ctx.fillRect(px(18 + i * 17), pz(14) - 1, 2, 2);
    }

    /* 舰艏舷号，低对比压住甲板纹路 */
    ctx.save();
    ctx.globalAlpha = .18;
    ctx.fillStyle = C.hullNo;
    ctx.font = 'bold 34px ui-monospace, Consolas, monospace';
    ctx.fillText('08', px(252), pz(48));
    ctx.restore();
  }

  /* 空中待机区：待机梯队与进近航线的海面示意 */
  function drawHoldingArea() {
    var L = G.level.pattern;
    /* 只要这一关有着舰几何就画：返航十一关通用之后，任何一关都可能有人
     * 在等待航线里，进近航线也就不再是「回收关专属」的东西。 */
    if (!L || !G.level.landing) return;
    var ctx = G.ctx;
    var n = G.world.aircraft.filter(function (a) {
      return a.state === 'holding';
    }).length;
    if (!n) return;
    ctx.save();
    /* 进近航线：待机区 -> 着舰入口 -> 接地段 */
    ctx.strokeStyle = 'rgba(127,166,189,.22)';
    ctx.lineWidth = 1;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(px(L.entry.x), pz(L.entry.z));
    ctx.lineTo(px(L.ax), pz(L.az));
    ctx.lineTo(px(L.bx), pz(L.bz));
    ctx.stroke();
    ctx.setLineDash([]);
    plate('进近航线', px((L.entry.x + L.ax) / 2), pz((L.entry.z + L.az) / 2) - 26, 'rgba(147,182,203,.92)', 'center', 10.5);
    /* 计数放画布左上角第二行：右上角会被面板边缘切掉 */
    plate('空中待机 ' + n + ' 架', 12, 58, 'rgba(168,203,222,.98)', 'left', 11);
    ctx.restore();
  }

  function drawLandingArea() {
    var ctx = G.ctx;
    var L = G.level.landing;
    var strip, a1, b1, a2, b2, w, wx, tx, tz, nx, nz;
    if (L) {
      /* 按关卡数据算斜角着舰带：中心线 ax,az -> bx,bz，两侧各 halfWidth 米 */
      var dx = L.bx - L.ax, dz = L.bz - L.az;
      var len = Math.sqrt(dx * dx + dz * dz) || 1;
      nx = -dz / len * L.halfWidth;
      nz = dx / len * L.halfWidth;
      a1 = [L.ax + nx, L.az + nz];
      a2 = [L.ax - nx, L.az - nz];
      b1 = [L.bx + nx, L.bz + nz];
      b2 = [L.bx - nx, L.bz - nz];
      strip = [a1, b1, b2, a2];
      poly(strip, 'rgba(27,38,43,.46)', 'rgba(217,164,65,.26)', 1);

      ctx.save();
      /* 中心虚线 */
      ctx.strokeStyle = 'rgba(240,194,102,.52)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(px(L.ax), pz(L.az));
      ctx.lineTo(px(L.bx), pz(L.bz));
      ctx.stroke();
      ctx.setLineDash([]);

      /* 入口横杠：在起点之后 */
      ctx.strokeStyle = 'rgba(240,194,102,.55)';
      ctx.lineWidth = 2;
      for (var g = 0; g < 3; g++) {
        var gx = L.ax + dx / len * (4 + g * 5);
        var gz = L.az + dz / len * (4 + g * 5);
        ctx.beginPath();
        ctx.moveTo(px(gx + nx), pz(gz + nz));
        ctx.lineTo(px(gx - nx), pz(gz - nz));
        ctx.stroke();
      }

      /* 四条拦阻索：垂直于中心线，布置在接地段前部 */
      ctx.strokeStyle = 'rgba(198,214,222,.46)';
      ctx.lineWidth = 1.6;
      for (w = 0; w < 4; w++) {
        tx = L.ax + dx / len * (18 + w * 6);
        tz = L.az + dz / len * (18 + w * 6);
        ctx.beginPath();
        ctx.moveTo(px(tx + nx * 0.86), pz(tz + nz * 0.86));
        ctx.lineTo(px(tx - nx * 0.86), pz(tz - nz * 0.86));
        ctx.stroke();
      }

      /* 着舰区是否被占：用琥珀/红色边线提示。
       * 现在十一关都有着舰几何，所以不再按 isRecov() 收，只看「带上有没人」。 */
      var blocked = G.world.landingBlockedBy(null);
      if (blocked) {
        ctx.strokeStyle = 'rgba(201,84,63,.85)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(px(a1[0]), pz(a1[1]));
        ctx.lineTo(px(b1[0]), pz(b1[1]));
        ctx.lineTo(px(b2[0]), pz(b2[1]));
        ctx.lineTo(px(a2[0]), pz(a2[1]));
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        /* 标签贴着着舰带末端往舰艏方向挂，别压在跑道和飞机标签上 */
        plate('着舰带 · 被占', px(L.bx) + 6, pz(L.bz), '#f6b0a2', 'left', 10.5);
      }
      /* 交替关额外标出「弹射器就架在着舰带上」：这台机器一有人，接机就废了 */
      var onDeckCat = isMixed() && G.level.rules && G.level.rules.landingCat;
      if (onDeckCat) {
        var cn = null, ci;
        for (ci = 0; ci < G.level.nodes.length; ci++) {
          if (G.level.nodes[ci].id === onDeckCat) { cn = G.level.nodes[ci]; break; }
        }
        if (cn) {
          var catOcc = G.world.byId[onDeckCat].occ;
          var occ = catOcc ? G.world.aircraftById(catOcc) : null;
          var cx0 = cn.x, cz0 = cn.z;
          ctx.strokeStyle = occ ? 'rgba(233,182,79,.94)' : 'rgba(233,182,79,.34)';
          ctx.lineWidth = occ ? 2 : 1.2;
          ctx.setLineDash(occ ? [] : [4, 6]);
          ctx.strokeRect(px(cx0) - 15, pz(cz0) - 11, 30, 22);
          ctx.setLineDash([]);
          /* 标签放上方：下方是 E4 升降机的铭牌，叠上去两边都看不清 */
          plate(occ ? '弹射位 3 · 占用' : '弹射位 3 · 与着舰带重叠',
          px(cx0), pz(cz0) - 16, occ ? '#f6cd77' : 'rgba(233,182,79,.78)', 'center', 10.5);
        }
      }
      ctx.restore();
      return;
    }

    /* 第一关：固定几何的斜角甲板 */
    strip = [[18, 71], [18, 82], [236, 60], [236, 49]];
    poly(strip, 'rgba(27,38,43,.40)', 'rgba(217,164,65,.24)', 1);

    ctx.save();
    ctx.strokeStyle = 'rgba(217,164,65,.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(24), pz(72));
    ctx.lineTo(px(230), pz(50));
    ctx.moveTo(px(24), pz(81));
    ctx.lineTo(px(230), pz(59));
    ctx.stroke();

    ctx.strokeStyle = 'rgba(240,194,102,.52)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(px(22), pz(76.5));
    ctx.lineTo(px(230), pz(54.5));
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(198,214,222,.42)';
    ctx.lineWidth = 1.6;
    for (w = 0; w < 4; w++) {
      wx = 34 + w * 5;
      ctx.beginPath();
      ctx.moveTo(px(wx), pz(73 + w * 0.4));
      ctx.lineTo(px(wx), pz(82 + w * 0.4));
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(240,194,102,.55)';
    ctx.lineWidth = 2;
    for (var i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(px(18 + i * 3), pz(71 + i * 0.8));
      ctx.lineTo(px(24 + i * 3), pz(82 + i * 0.8));
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawBlast() {
    var ctx = G.ctx, id, r, x, y, w, h, active;
    var cats = G.world.byId;
    ['C1', 'C2', 'C3'].forEach(function (cid) {
      r = G.level.blast[cid];
      if (!r) return;
      x = px(r.x0); y = pz(r.z0);
      w = (r.x1 - r.x0) * ppm(); h = (r.z1 - r.z0) * ppm();
      active = false;
      var list = G.world.aircraft;
      for (var i = 0; i < list.length; i++) {
        if (list[i].state === 'launching' && list[i].catNode === cid) active = true;
      }
      ctx.fillStyle = active ? 'rgba(201,84,63,.26)' : 'rgba(201,84,63,.13)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = active ? 'rgba(224,120,96,.95)' : 'rgba(201,84,63,.55)';
      ctx.lineWidth = active ? 1.4 : 1;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(x + 0.5, y + 0.5, w, h);
      ctx.setLineDash([]);
      /* 斜排线，让危险区在深色甲板上可辨 */
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.strokeStyle = active ? 'rgba(224,120,96,.22)' : 'rgba(201,84,63,.13)';
      ctx.lineWidth = 1;
      for (var d = -h; d < w; d += 12) {
        ctx.beginPath();
        ctx.moveTo(x + d, y + h);
        ctx.lineTo(x + d + h, y);
        ctx.stroke();
      }
      ctx.restore();
      if (active) {
        /* 贴在矩形靠舰尾那一端：飞机在另一端滑出，标签放同侧会压住机身 */
        plate('喷流危险 · 弹射中', x + 4, y + h - 4, '#f6b0a2', 'left', 10.5);
      }
    });
  }

  function drawIsland() {
    var ctx = G.ctx, i;
    /* 舰岛在右舷（图上沿），是一座压着甲板边缘的建筑。
     * 位置量了三轮才定下来，把三条硬约束记在这里，免得以后再挪：
     *   1) 不能碰到加油位/挂弹位——F(40,22)、W(80,22) 就在 z≈22 那条带上，
     *      所以基座的 x 起点必须大于 110，否则会盖住「整备 / 挂弹」标签；
     *   2) 不能碰到停机位呼号牌——P1–P5 在 z=52，呼号牌画在机身上方约 13 m
     *      （z≈39），所以基座的 z 必须收在 33 以内；
     *   3) 不能越出甲板（z0=12）——越出去就是压在海上，看着像漂着的盒子。
     * 满足三条的只有 x 112..166 这一段：往左 46 m。
     * 曾经按 x 平移 -110 m（盖住挂弹位）、-58 m（压到 P2/P3 呼号牌）、
     * 以及 z 平移 -14 m（整座舰岛漂到甲板外）都不成立。 */
    ctx.save();
    ctx.translate(-46 * ppm(), 0);

    /* 舰岛基座：贴右舷，向甲板内收 */
    var base = [[158, 12], [212, 12], [216, 27], [205, 31], [166, 31], [158, 26]];
    poly(base, '#2b353c', '#6f818a', 1.2);
    var top = [[164, 15], [208, 15], [210, 26], [200, 29], [170, 29], [164, 25]];
    poly(top, '#3a464e', '#8a9ba4', 1);

    /* 舰桥与相控阵 */
    wrect(169, 16, 31, 8, '#46535b', '#9badb6', 1);
    ctx.fillStyle = '#5f7480';
    for (i = 0; i < 3; i++) {
      ctx.fillRect(px(172 + i * 8), pz(17), 4 * ppm(), 3 * ppm());
    }
    ctx.strokeStyle = 'rgba(198,214,222,.42)';
    ctx.lineWidth = 1;
    for (i = 0; i < 3; i++) {
      ctx.strokeRect(px(172 + i * 8), pz(17), 4 * ppm(), 3 * ppm());
    }

    /* 烟囱 */
    wrect(199, 17, 8, 6, '#232e35', '#667981', 1);
    ctx.strokeStyle = 'rgba(198,214,222,.34)';
    for (i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(px(200 + i * 2.4), pz(18));
      ctx.lineTo(px(200 + i * 2.4), pz(22));
      ctx.stroke();
    }

    /* 桅杆与旋转雷达 */
    ctx.strokeStyle = '#aabcc4';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(px(181), pz(17));
    ctx.lineTo(px(181), pz(7));
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px(175), pz(11));
    ctx.lineTo(px(187), pz(11));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px(181), pz(7), 4.6 + Math.sin((G.world.t || 0) * 2) * 1.1, 0, 6.2832);
    ctx.stroke();
    ctx.fillStyle = '#d9a441';
    ctx.fillRect(px(180), pz(7) - 1, 2, 2);

    /* 舷号写在舰岛基座自己的甲板上，不往舷外伸。
     * 原来写在 px(150)/pz(11)——那是基座的左上角外侧，
     * 在 1366 下正好和 P2「隼 01」的呼号牌同一行，两个字叠在一起变成
     * 「隼 01V-08」。基座内部随便挑一块空地都比外面安全。 */
    plate('CV-08', px(164), pz(28), 'rgba(246,205,119,.92)', 'left', 10);
    ctx.restore();
  }

  function drawStations() {
    var ctx = G.ctx, i, n;
    /* 军用皮肤下站位只用绿的一族：系的环、框、注记都靠亮度分层次，
       不再用琥珀/蓝区分机位种类——参考图上所有非告警的东西都是绿的。 */
    var M = isAir();

    /* 停机位：系留环 + 十字 */
    for (i = 0; i < G.world.nodes.length; i++) {
      n = G.world.nodes[i];
      if (n.kind !== 'spot') continue;
      var sx = px(n.x), sy = pz(n.z);
      ctx.save();
      ctx.strokeStyle = M ? 'rgba(51,255,102,.38)' : 'rgba(217,164,65,.34)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(sx, sy, 5.4 * ppm(), 0, 6.2832);
      ctx.stroke();
      ctx.strokeStyle = M ? 'rgba(51,255,102,.22)' : 'rgba(217,164,65,.22)';
      ctx.beginPath();
      ctx.moveTo(sx - 3, sy);
      ctx.lineTo(sx + 3, sy);
      ctx.moveTo(sx, sy - 3);
      ctx.lineTo(sx, sy + 3);
      ctx.stroke();
      ctx.restore();
      /* 停机位编号只在「空位」上写。飞机本身贴着站位画，重锤的翼展在 1366 下
       * 差不多 68 px，正好把右侧 10 px 处的编号牌整块吃掉——腾空编号牌的代价
       * 是把牌子推远到与隔壁机位重叠，不如该留的时候留、该省的时候省：
       * 空位才是你要挑的目的地，位上有飞机时看呼号牌就够了。 */
      if (!spotOccupied(n)) {
        plate(n.label, sx + 10, sy + 4, M ? 'rgba(51,255,102,.95)' : 'rgba(233,182,79,.95)', 'left', 10.5, true);
      }
    }

    /* FUEL：加油位与输油管 */
    wrect(32, 17, 15, 10, M ? '#02100a' : '#1d2b31', M ? MIL.line2 : '#6fa9bf', 1);
    ctx.strokeStyle = M ? 'rgba(51,255,102,.38)' : 'rgba(111,169,191,.38)';
    ctx.beginPath();
    ctx.moveTo(px(32), pz(17));
    ctx.lineTo(px(47), pz(27));
    ctx.moveTo(px(47), pz(17));
    ctx.lineTo(px(32), pz(27));
    ctx.stroke();
    plate('加油位', px(32) + 2, pz(26), M ? MIL.ink : '#a8dbec', 'left', 10.5);
    ctx.beginPath();
    ctx.arc(px(39.5), pz(22), 2.2 * ppm(), 0, 6.2832);
    ctx.strokeStyle = M ? MIL.ink : '#6fa9bf';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    /* ORD：挂弹位与弹架。
     * 波次关里这块站位对预警机是「整备位」（做设备自检），所以标签跟着机种走：
     * 只要本关有电子战机，就标成「整备 / 挂弹」，免得学生以为它也要挂导弹。 */
    var hasService = hasServiceNode();
    wrect(72, 17, 16, 10, M ? '#0d1002' : '#2d2819', M ? MIL.amber : '#c9a35a', 1);
    plate(hasService ? '整备 / 挂弹' : '挂弹位', px(72) + 3, pz(26), M ? MIL.amber : '#f0d192', 'left', 10.5);
    for (i = 0; i < 3; i++) {
      ctx.fillStyle = M ? MIL.amber : '#d9a441';
      ctx.fillRect(px(75 + i * 4), pz(21), 2.2 * ppm(), 1.0 * ppm());
    }

    /* ELEV：左舷舷侧升降机，外飘平台，黄黑警示边 */
    wrect(26, 76, 26, 20, M ? '#02100a' : '#202b25', M ? MIL.line2 : '#7fae7f', 1);
    ctx.strokeStyle = M ? MIL.amber : 'rgba(217,164,65,.62)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px(26), pz(76));
    ctx.lineTo(px(52), pz(76));
    ctx.moveTo(px(26), pz(96));
    ctx.lineTo(px(52), pz(96));
    ctx.stroke();
    plate('升降机 1', px(28), pz(94), M ? MIL.ink : '#c2e6c6', 'left', 10.5);
    ctx.strokeStyle = M ? MIL.ghost : 'rgba(127,174,127,.5)';
    ctx.lineWidth = 1;
    for (i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.moveTo(px(28 + i * 5), pz(77));
      ctx.lineTo(px(33 + i * 5), pz(95));
      ctx.stroke();
    }

    /* CAT 弹射轨道 */
    drawCat('C1', 300);
    drawCat('C2', 300);
    drawCat('C3', 230);

    /* DC：损管站。只在有损管配置的关卡（C06）出现——
    画成带卷帘门的方舱，两支队伍从这里出发。 */
    if (G.level.dc && G.world.byId.DC) {
      var d = G.world.byId.DC;
      wrect(d.x - 9, d.z - 7, 18, 14, '#2a1d1d', '#c97a5e', 1.2);
      ctx.fillStyle = 'rgba(201,122,94,.30)';
      ctx.fillRect(px(d.x - 7), pz(d.z - 5), 6 * ppm(), 10 * ppm());
      ctx.strokeStyle = 'rgba(201,122,94,.55)';
      ctx.lineWidth = 1;
      for (i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.moveTo(px(d.x - 7 + i * 1.5), pz(d.z - 5));
        ctx.lineTo(px(d.x - 7 + i * 1.5), pz(d.z + 5));
        ctx.stroke();
      }
      plate('损管站', px(d.x - 9), pz(d.z - 7) - 2, '#f0b8a2', 'left', 10.5);
    }
  }

  /* 火点：两处状态——正在烧（红斜线 + 脉动圈）、已扑灭（灰圈 + 短横）。
   * 脉动只改透明度，不改位置：用 world.t 驱动位移会「飘」，这一点在起降动效里踩过。 */
  function drawFires() {
    if (!isFire()) return;
    var ctx = G.ctx, i, f, n, sx, sy, r, k, pulse;
    /* 五处火同时烧，标签必然会碰到站位名。老办法是一律往右上写，
     * 结果 A1 的「起火」正好压住挂弹位。改成按火点位置往「外侧」写：
     * 左半甲板往左、右半往右，靠舷侧的往上、靠内的往下。 */
    var lx, align, dy;
    for (i = 0; i < G.world.fires.length; i++) {
      f = G.world.fires[i];
      n = G.world.byId[f.node];
      if (!n) continue;
      sx = px(n.x); sy = pz(n.z);
      lx = n.x < 150 ? sx - 15 : sx + 15;
      align = n.x < 150 ? 'right' : 'left';
      /* 纵向分三档：最靠舷侧的（升降机井 z80）往下让开站名与损管站，
       * 中间的往下一点，靠甲板内侧的往上 */
      dy = n.z > 70 ? 34 : (n.z > 58 ? 16 : (n.z < 26 ? -16 : 4));
      if (f.out) {
        ctx.strokeStyle = 'rgba(147,165,173,.55)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(sx, sy, 9, 0, 6.2832);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx - 3.5, sy);
        ctx.lineTo(sx + 3.5, sy);
        ctx.stroke();
        plate(f.node + ' 已灭', lx, sy + dy, 'rgba(147,165,173,.85)', align, 9.5);
        continue;
      }
      if (!f.fired) continue;
      /* 正在烧：斜线填充 + 双圈 + 脉动外圈 */
      r = 11;
      ctx.save();
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, 6.2832);
      ctx.clip();
      ctx.strokeStyle = 'rgba(229,113,90,.42)';
      ctx.lineWidth = 1.6;
      for (k = -r; k < r * 2; k += 5) {
        ctx.beginPath();
        ctx.moveTo(sx - r + k, sy - r);
        ctx.lineTo(sx - r + k + r * 2, sy + r);
        ctx.stroke();
      }
      ctx.restore();
      pulse = 0.30 + 0.34 * (0.5 + 0.5 * Math.sin((G.world.t || 0) * 3.4));
      ctx.strokeStyle = 'rgba(229,113,90,' + pulse.toFixed(2) + ')';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, 6.2832);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(229,113,90,.95)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, sy, r + 4, 0, 6.2832);
      ctx.stroke();
      /* 十字标记，让「这一点被封锁」比圆环更明确 */
      ctx.beginPath();
      ctx.moveTo(sx - 6, sy - 6);
      ctx.lineTo(sx + 6, sy + 6);
      ctx.moveTo(sx + 6, sy - 6);
      ctx.lineTo(sx - 6, sy + 6);
      ctx.stroke();
      /* 引导线：标签被推远了，得有一条线把它指回来 */
      ctx.strokeStyle = 'rgba(246,176,162,.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx + (align === 'left' ? 8 : -8), sy - 2);
      ctx.lineTo(lx + (align === 'left' ? -3 : 3), sy + dy - 3.4);
      ctx.stroke();
      plate('起火 ' + f.node, lx, sy + dy, '#f6b0a2', align, 10.5);
    }
  }

  /* 损管队：两个小方块 + 一条去路虚线。
   * 队伍是甲板上的人，不是飞机，所以画成方块而不是箭头。 */
  function drawTeams() {
    if (!isFire()) return;
    var ctx = G.ctx, i, t, p, sx, sy, col;
    for (i = 0; i < G.world.teams.length; i++) {
      t = G.world.teams[i];
      if (t.state === 'idle') continue;
      p = G.world.teamPos(t);
      sx = px(p.x); sy = pz(p.z);
      /* 剩余路线虚线 */
      if (t.route && t.route.length) {
        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = 'rgba(126,182,210,.55)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        for (var j = t.routeIdx || 0; j < t.route.length; j++) {
          var rn = G.world.byId[t.route[j]];
          if (rn) ctx.lineTo(px(rn.x), pz(rn.z));
        }
        ctx.stroke();
        ctx.restore();
      }
      col = t.state === 'fighting' ? '#f6cd77' : '#7cb6d2';
      ctx.fillStyle = col;
      ctx.fillRect(sx - 4, sy - 4, 8, 8);
      ctx.strokeStyle = 'rgba(8,14,18,.9)';
      ctx.lineWidth = 1;
      ctx.strokeRect(sx - 3.5, sy - 3.5, 7, 7);
      plate(t.id + 1 + ' 队', sx + 7, sy - 6, col, 'left', 9.5);
    }
  }

  function drawCat(id, xEnd) {
    var n = G.world.byId[id], ctx = G.ctx;
    if (!n) return;
    var down = G.world.isOffline(id);
    var col = down ? 'rgba(120,132,139,.44)'
      : (isAir() ? (n.occ ? '#ffd400' : 'rgba(255,212,0,.62)')
        : (n.occ ? '#d08a6a' : 'rgba(196,122,95,.62)'));
    var x0 = px(n.x), y0 = pz(n.z), x1 = px(xEnd);
    var startX = id === 'C3' ? 96 : Math.max(0, n.x - 64);
    var startZ = id === 'C3' ? 82 : n.z;
    var endZ = id === 'C3' ? 69 : n.z;
    var xs = px(startX), ys = pz(startZ), ye = pz(endZ);

    /* 双轨弹射器：艏部两条沿舰轴，斜角甲板弹射位随斜角跑道 */
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(xs, ys);
    ctx.lineTo(x1, ye);
    ctx.stroke();
    ctx.strokeStyle = down ? 'rgba(120,132,139,.20)'
      : (isAir() ? 'rgba(255,212,0,.30)' : 'rgba(196,122,95,.30)');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xs, ys - 3);
    ctx.lineTo(x1, ye - 3);
    ctx.moveTo(xs, ys + 3);
    ctx.lineTo(x1, ye + 3);
    ctx.stroke();

    /* 停用的弹射器画一条斜杠：一眼看出这台在检修 */
    if (down) {
      ctx.strokeStyle = 'rgba(141,153,160,.62)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x0 - 7, y0 - 7);
      ctx.lineTo(x0 + 7, y0 + 7);
      ctx.moveTo(x0 + 7, y0 - 7);
      ctx.lineTo(x0 - 7, y0 + 7);
      ctx.stroke();
      plate(id + ' 检修', x0 - 13, y0 + 4, 'rgba(141,153,160,.86)', 'right', 10, true);
      if (curSelectedNode() === id) {
        ctx.strokeStyle = isAir() ? MIL.amber : '#f0c266';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(x0 - 12, y0 - 12, 24, 24);
      }
      return;
    }

    /* 喷流偏流板。军用皮肤下这块是唯一该用品红的地方：它是甲板上
       真正会把人和飞机吹翻的东西，参考图也只用品红标这类高温危险区。 */
    var blastF = isAir() ? 'rgba(255,0,85,.34)' : 'rgba(201,84,63,.38)';
    var blastS = isAir() ? 'rgba(255,0,85,.85)' : 'rgba(224,120,96,.75)';
    ctx.fillStyle = blastF;
    if (id === 'C3') {
      poly([[152, 73], [154, 70], [168, 82], [166, 85]], blastF, blastS, 1);
    } else {
      ctx.fillRect(x0 - 6, y0 - 8, 7, 16);
      ctx.strokeStyle = blastS;
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 - 6, y0 - 8, 7, 16);
    }

    /* 轨道端部箭头 */
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x1 - 9, ye - 5);
    ctx.lineTo(x1, ye);
    ctx.lineTo(x1 - 9, ye + 5);
    ctx.stroke();

    /* 弹射位用短编号挂在轨道起点左侧：全称在右栏按钮和图例里，画布上只留代号 */
    plate(id, x0 - 13, y0 + 4, col, 'right', 10.5, true);
    if (curSelectedNode() === id) {
      ctx.strokeStyle = isAir() ? MIL.amber : '#f0c266';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(x0 - 12, y0 - 12, 24, 24);
    }
  }

  function curSelectedNode() {
    return G.sel && G.sel.node ? G.sel.node : null;
  }

  function drawHangar() {
    var ctx = G.ctx, ac = null, i;
    wrect(8, 98, 52, 8, '#101a20', '#4d5c64', 1);
    ctx.fillStyle = 'rgba(195,208,214,.85)';
    ctx.font = '10.5px ui-monospace, Consolas, monospace';
    ctx.fillText('机库', px(10), pz(102));
    ctx.strokeStyle = 'rgba(127,174,127,.45)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(px(48), pz(88));
    ctx.lineTo(px(48), pz(101));
    ctx.stroke();
    ctx.setLineDash([]);
    for (i = 0; i < G.world.aircraft.length; i++) {
      if (G.world.aircraft[i].state === 'hangar') ac = G.world.aircraft[i];
    }
    if (ac) {
      drawAircraftShape(px(36), pz(102), 0, '#6c7c84', 0.55);
    }
  }

  function drawRoute() {
    var ac = G.sel, ctx = G.ctx;
    if (!ac || !ac.route || ac.route.length < 2) return;
    var i, n;
    ctx.save();
    ctx.strokeStyle = 'rgba(240,194,102,.85)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    var p0 = G.world.pos(ac);
    ctx.moveTo(px(p0.x), pz(p0.z));
    for (i = ac.routeIdx + 1; i < ac.route.length; i++) {
      n = G.world.byId[ac.route[i]];
      ctx.lineTo(px(n.x), pz(n.z));
    }
    ctx.stroke();
    ctx.restore();
    var last = G.world.byId[ac.route[ac.route.length - 1]];
    ctx.strokeStyle = '#f0c266';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(px(last.x), pz(last.z), 7, 0, 6.2832);
    ctx.stroke();
  }

  function stateColor(ac) {
    switch (ac.state) {
      case 'ready': case 'atCat': return '#85c98d';
      case 'taxi': case 'launching': return '#e9b64f';
      case 'fueling': return '#7cb6d2';
      case 'arming': return '#e9b64f';
      case 'hangar': return '#6c7c84';
      case 'holding': return '#7cb6d2';
      case 'approach': return '#e9b64f';
      case 'rollout': return '#c3d0d6';
      case 'landed': return '#85c98d';
      case 'ditched': return '#e5715a';
      default: return '#93a5ad';
    }
  }

  function drawAircraft() {
    var i, ac, p, x, y, ang, color;
    for (i = 0; i < G.world.aircraft.length; i++) {
      ac = G.world.aircraft[i];
      if (ac.state === 'airborne') continue;
      if (ac.state === 'hangar') continue;
      p = G.world.pos(ac);
      x = px(p.x);
      y = pz(p.z);
      ang = G.world.heading(ac);
      color = stateColor(ac);
      /* 军用皮肤下把状态色压进三色体系：甲板已经够暗，再叠原色会花 */
      if (isAir()) color = milInk(color);

      /* 空中梯队：虚线待机圈 + 高度注记，与甲板上的飞机区分 */
      var inAir = ac.state === 'holding' || ac.state === 'approach' || ac.state === 'rollout';
      if (inAir) {
        C.circle(G.ctx, x, y, 26, 'rgba(147,182,203,.42)', 1.2, [4, 5]);
        plate('空中', x, y + 34, 'rgba(168,203,222,.95)', 'center', 10);
      }

      drawAircraftShape(x, y, ang, color, inAir ? 0.92 : 1, ac.ord,
      ac.spec ? ac.spec.shape : 'jet', ac.spec && ac.spec.fold && ac.folded);

      if (ac.state === 'fueling' || ac.state === 'arming') {
        /* 整备进度条：时长必须问内核要，不能直接读 rules.fuelTime / armTime——
         * 第五关故意没写这两项，改由机型规格决定（战斗机 8 / 6，预警机 12 / 10），
         * 直接读 rules 会拿到 undefined，frac 变 NaN，fillRect 收到 NaN 就整条不画。 */
        var total = G.world.prepTime(ac, ac.state === 'fueling' ? 'fuel' : 'arm');
        var frac = total > 0 ? 1 - ac.timer / total : 0;
        var ctx = G.ctx;
        ctx.fillStyle = 'rgba(10,16,20,.9)';
        ctx.fillRect(x - 15, y - 25, 30, 4);
        ctx.fillStyle = ac.state === 'fueling' ? '#7cb6d2' : '#e9b64f';
        ctx.fillRect(x - 15, y - 25, 30 * clamp(frac, 0, 1), 4);
        /* 整备中的飞机在呼号后面标一句，避免只有一根看不出含义的小条 */
        plate(ac.state === 'fueling' ? '加油中' : (ac.spec && ac.spec.service ? '自检中' : '挂弹中'),
        x, y + 30, ac.state === 'fueling' ? '#a8dbec' : '#f6cd77', 'center', 10);
      }

      /* 油量条 */
      var ctx2 = G.ctx;
      ctx2.fillStyle = 'rgba(10,16,20,.9)';
      ctx2.fillRect(x - 15, y - 33, 30, 4);
      ctx2.fillStyle = ac.fuel >= 100 ? '#85c98d' : (ac.fuel > 30 ? '#e9b64f' : '#e5715a');
      ctx2.fillRect(x - 15, y - 33, 30 * clamp(ac.fuel / 100, 0, 1), 4);

      var short = ac.short || ac.callsign.replace('游隼 ', '隼');
      plate(short, x, y - 40, ac === G.sel ? '#f6cd77' : color,
      'center', 11, true);

      if (ac === G.sel) {
        C.circle(G.ctx, x, y, 21, 'rgba(246,205,119,.95)', 1.6);
        C.circle(G.ctx, x, y, 15, 'rgba(246,205,119,.45)', 1);
      } else if (G.hover === ac) {
        C.circle(G.ctx, x, y, 19, 'rgba(226,236,240,.8)', 1.2);
      }
    }
  }

  /* 起降动效：蓝图式标注。
   * 只用 1 px 细线、刻度、虚线扫描与引导线，不做火焰、烟团、闪光环 ——
   * 甲板图是「图纸」，动态信息应该像图上临时加注的记号，而不是特效。
   * 本地坐标是屏幕像素（机头 +x，机尾约在 x = -22 px），随飞机一起旋转。 */

  function hair(x1, y1, x2, y2, col, w) {
    var ctx = G.ctx;
    ctx.strokeStyle = col;
    ctx.lineWidth = w || 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  /* 推进相位：直接取世界时间，暂停时自然冻结（只用于虚线偏移，不加抖幅） */
  function fxPhase() {
    return (G.world ? G.world.t : 0);
  }

  /* 弹射：机身两侧的加速度标尺 + 机头速度矢量 + 轨道虚线推进 */
  function fxLaunch(k, now) {
    var ctx = G.ctx, i, x0, a, len, head;
    a = 0.14 + 0.30 * k;

    /* 加速度标尺：机尾两侧每 7 px 一格，越靠后越亮，读作「刻度在往后跑」 */
    for (i = 1; i <= 6; i++) {
      x0 = -8 - i * 7;
      ctx.strokeStyle = 'rgba(233,182,79,' + (a * (0.30 + 0.70 * i / 6)) + ')';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, -6.4);
      ctx.lineTo(x0, -6.4 - (i % 2 ? 3.0 : 5.0));
      ctx.moveTo(x0, 6.4);
      ctx.lineTo(x0, 6.4 + (i % 2 ? 3.0 : 5.0));
      ctx.stroke();
    }

    /* 两条轨道细线 + dash 偏移：偏移量随进度增长，暗示滑块在加速 */
    ctx.save();
    ctx.strokeStyle = 'rgba(246,205,119,' + (0.16 + 0.24 * k) + ')';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 7]);
    if ('lineDashOffset' in ctx) ctx.lineDashOffset = -k * 46;
    ctx.beginPath();
    ctx.moveTo(-30, -9.5);
    ctx.lineTo(-4, -9.5);
    ctx.moveTo(-30, 9.5);
    ctx.lineTo(-4, 9.5);
    ctx.stroke();
    ctx.restore();

    /* 机头速度矢量：长度随速度增长，末端两笔短箭头 */
    len = 8 + 26 * k;
    head = 3.4 + 1.6 * k;
    hair(11.5, 0, 11.5 + len, 0, 'rgba(246,205,119,' + (0.30 + 0.34 * k) + ')', 1.2);
    hair(11.5 + len, 0, 11.5 + len - head, -head * 0.66,
    'rgba(246,205,119,' + (0.34 + 0.30 * k) + ')', 1.2);
    hair(11.5 + len, 0, 11.5 + len - head, head * 0.66,
    'rgba(246,205,119,' + (0.34 + 0.30 * k) + ')', 1.2);
  }

  /* 拦阻：机头刹车矢量收缩 + 机尾四条拦阻索刻线逐条熄灭 + 剩余滑跑虚线 */
  function fxRollout(k, now) {
    var ctx = G.ctx, i, a, len, x;

    /* 剩余滑跑虚线：机头前方，越往后越短 */
    a = (1 - k) * (1 - k);
    for (i = 0; i < 4; i++) {
      x = 12 + i * 9;
      hair(x, -6.6, x, 6.6, 'rgba(190,214,226,' + (a * 0.26) + ')', 1);
    }

    /* 刹车矢量：长度随速度收缩，末端两笔竖线（制动记号） */
    len = 4 + 30 * (1 - k);
    hair(12, 0, 12 + len, 0, 'rgba(240,184,162,' + (0.18 + 0.30 * (1 - k)) + ')', 1.2);
    hair(12 + len, -4, 12 + len, 4,
    'rgba(240,184,162,' + (0.22 + 0.34 * (1 - k)) + ')', 1.2);

    /* 四条拦阻索：越过一条就暗一条，位置固定在机身尾部附近，不随世界时间漂移 */
    for (i = 0; i < 4; i++) {
      var passed = k * 4 > i + 1;
      var al = passed ? 0.10 : (0.42 - i * 0.06);
      hair(-20 - i * 7, -8.2, -20 - i * 7, 8.2, 'rgba(233,182,79,' + al + ')', 1);
      if (!passed) {
        hair(-20 - i * 7, -8.2, -20 - i * 7 + 2.4, -8.2, 'rgba(233,182,79,' + (al + 0.12) + ')', 1);
        hair(-20 - i * 7, 8.2, -20 - i * 7 + 2.4, 8.2, 'rgba(233,182,79,' + (al + 0.12) + ')', 1);
      }
    }
  }

  /* 进近：机尾三段下滑道刻线 + 接地前的小十字准星（不闪烁） */
  function fxApproach(k, now) {
    var i, a, off;
    for (i = 0; i < 3; i++) {
      off = -30 - i * 13;
      a = 0.10 + 0.10 * (1 - k);
      hair(off, 0, off - 7, 0, 'rgba(168,204,224,' + a + ')', 1);
    }
    if (k > 0.86) {
      a = 0.34 + 0.16 * k;
      hair(-9, 0, -5, 0, 'rgba(246,205,119,' + a + ')', 1);
      hair(5, 0, 9, 0, 'rgba(246,205,119,' + a + ')', 1);
      hair(0, -9, 0, -5, 'rgba(246,205,119,' + a + ')', 1);
      hair(0, 5, 0, 9, 'rgba(246,205,119,' + a + ')', 1);
    }
  }

  /* 速度读数：固定栏位，不跟着飞机跑。
   * 第一版把读数挂在机身旁边，弹射末段贴着画布右缘被裁、拦阻时又压住别的标签。
   * 图纸上的仪表注解都在固定栏位，读的时候不需要在图上找 —— 这里同理。 */
  function readout(kind, spd, k) {
    var ctx = G.ctx, i, gx, on;
    /* 固定在画布右上角的仪表框：左上是图号、左下是操作提示，只有右上角常空 */
    var w = 134, h = 46, x = G.W - w - 14, y = 14;
    var col = kind === 'launch' ? 'rgba(246,205,119,.94)' : 'rgba(240,184,162,.94)';
    var frac = k < 0 ? 0 : k > 1 ? 1 : k;
    if (G.lbl) G.lbl.push([x - 2, y - 2, w + 4, h + 4]);
    ctx.save();
    ctx.fillStyle = 'rgba(7,12,16,.74)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(198,214,222,.30)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
    ctx.fillStyle = 'rgba(147,165,173,.96)';
    ctx.font = '9.5px ui-monospace, Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(kind === 'launch' ? 'CATAPULT' : 'ARREST', x + 8, y + 15);
    ctx.fillStyle = col;
    ctx.font = '17px ui-monospace, Consolas, monospace';
    ctx.fillText(String(Math.round(spd * 3.6)), x + 8, y + 34);
    ctx.fillStyle = 'rgba(195,208,214,.70)';
    ctx.font = '9.5px ui-monospace, Consolas, monospace';
    ctx.fillText('km/h', x + 44, y + 34);
    /* 十格刻度尺，像图纸上的量程条 */
    gx = x + w - 9;
    for (i = 0; i < 10; i++) {
      on = i / 10 < frac;
      hair(gx - i * 4, y + 26, gx - i * 4, y + 32,
      on ? col : 'rgba(198,214,222,.16)', 1);
    }
    ctx.restore();
  }

  /* 起降动效总入口：画在飞机之上，包含速度注解 */
  function drawKinetics() {
    var i, ac, ph, p, x, y, ang, spd, now;
    now = fxPhase();
    for (i = 0; i < G.world.aircraft.length; i++) {
      ac = G.world.aircraft[i];
      ph = G.world.phase(ac);
      if (!ph.kind) continue;
      p = G.world.pos(ac);
      x = px(p.x);
      y = pz(p.z);
      ang = G.world.heading(ac);
      spd = G.world.speedOf(ac);

      G.ctx.save();
      G.ctx.translate(x, y);
      G.ctx.rotate(ang);
      if (ph.kind === 'launch') fxLaunch(ph.k, now);
      else if (ph.kind === 'rollout') fxRollout(ph.k, now);
      else fxApproach(ph.k, now);
      G.ctx.restore();

      /* 速度读数：固定栏位（同一时刻只会有一架在弹射或滑跑） */
      if (ph.kind === 'launch' || ph.kind === 'rollout') {
        readout(ph.kind, spd, ph.k);
      }
    }
  }

  /* 两种机型共用一套「机身 + 侧影」画法：
   * - jet  ＝ FA-08「游隼」：尖鼻、后掠翼、外倾双垂尾
   * - prop ＝ EW-08「哨兵」：粗机身、平直上单翼、四发布局、机背雷达罩
   * 折翼时机翼收到机身两侧，轮廓长度不变——玩家一眼就能看出「这架还没展开」。 */
  function drawAircraftShape(x, y, ang, color, alpha, ord, shape, folded) {
    var ctx = G.ctx, s = ppm(), i;
    ctx.save();
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.translate(x, y);
    ctx.rotate(ang);
    ctx.scale(s * 1.18, s * 1.18);
    if (shape === 'prop') { drawPropShape(color, ord, folded); ctx.restore(); return; }
    if (shape === 'heavy') { drawHeavyShape(color, ord); ctx.restore(); return; }

    /* FA-08「游隼」俯视轮廓：尖鼻、LEX、后掠翼、外倾双垂尾 */
    ctx.beginPath();
    ctx.moveTo(9.4, 0);
    ctx.lineTo(8.2, -0.45);
    ctx.lineTo(6.4, -0.95);
    ctx.lineTo(4.9, -1.65);
    ctx.lineTo(3.0, -2.15);
    ctx.lineTo(2.2, -2.85);
    ctx.lineTo(1.05, -6.95);
    ctx.lineTo(0.05, -7.25);
    ctx.lineTo(-0.7, -6.6);
    ctx.lineTo(-2.15, -2.9);
    ctx.lineTo(-4.4, -2.8);
    ctx.lineTo(-5.4, -3.95);
    ctx.lineTo(-7.35, -4.2);
    ctx.lineTo(-8.15, -3.35);
    ctx.lineTo(-7.2, -1.3);
    ctx.lineTo(-8.85, -1.05);
    ctx.lineTo(-9.2, -0.45);
    ctx.lineTo(-9.2, 0.45);
    ctx.lineTo(-8.85, 1.05);
    ctx.lineTo(-7.2, 1.3);
    ctx.lineTo(-8.15, 3.35);
    ctx.lineTo(-7.35, 4.2);
    ctx.lineTo(-5.4, 3.95);
    ctx.lineTo(-4.4, 2.8);
    ctx.lineTo(-2.15, 2.9);
    ctx.lineTo(-0.7, 6.6);
    ctx.lineTo(0.05, 7.25);
    ctx.lineTo(1.05, 6.95);
    ctx.lineTo(2.2, 2.85);
    ctx.lineTo(3.0, 2.15);
    ctx.lineTo(4.9, 1.65);
    ctx.lineTo(6.4, 0.95);
    ctx.lineTo(8.2, 0.45);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#0b1216';
    ctx.lineWidth = 0.32;
    ctx.stroke();

    /* 机背高光与蒙皮分块 */
    ctx.strokeStyle = 'rgba(240,248,250,.20)';
    ctx.lineWidth = 0.18;
    ctx.beginPath();
    ctx.moveTo(8.6, 0);
    ctx.lineTo(3.2, 0);
    ctx.moveTo(1.2, -4.2);
    ctx.lineTo(-0.6, -6.0);
    ctx.moveTo(1.2, 4.2);
    ctx.lineTo(-0.6, 6.0);
    ctx.stroke();

    /* 座舱 */
    ctx.save();
    ctx.translate(5.05, 0);
    ctx.rotate(0);
    ctx.scale(1.65, 0.58);
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, 6.2832);
    ctx.fillStyle = '#0c171d';
    ctx.fill();
    ctx.strokeStyle = 'rgba(170,220,232,.55)';
    ctx.lineWidth = 0.35;
    ctx.stroke();
    ctx.restore();

    /* 进气道 */
    ctx.fillStyle = 'rgba(10,17,21,.85)';
    ctx.beginPath();
    ctx.moveTo(0.8, -1.35);
    ctx.lineTo(-0.5, -2.25);
    ctx.lineTo(-0.7, -1.15);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0.8, 1.35);
    ctx.lineTo(-0.5, 2.25);
    ctx.lineTo(-0.7, 1.15);
    ctx.closePath();
    ctx.fill();

    /* 外倾双垂尾 */
    ctx.fillStyle = 'rgba(9,15,19,.78)';
    ctx.beginPath();
    ctx.moveTo(-4.9, -0.9);
    ctx.lineTo(-6.2, -3.15);
    ctx.lineTo(-7.0, -2.75);
    ctx.lineTo(-6.0, -0.75);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-4.9, 0.9);
    ctx.lineTo(-6.2, 3.15);
    ctx.lineTo(-7.0, 2.75);
    ctx.lineTo(-6.0, 0.75);
    ctx.closePath();
    ctx.fill();

    /* 尾喷口 */
    ctx.fillStyle = '#0a1014';
    ctx.fillRect(-9.0, -1.05, 1.2, 0.8);
    ctx.fillRect(-9.0, 0.25, 1.2, 0.8);
    ctx.fillStyle = 'rgba(240,160,90,.35)';
    ctx.fillRect(-9.0, -0.95, 0.5, 0.55);
    ctx.fillRect(-9.0, 0.4, 0.5, 0.55);

    /* 翼下挂弹：翼尖近距弹 + 翼下中距弹 */
    if (ord > 0) {
      for (i = 0; i < 2; i++) {
        var side = i === 0 ? -1 : 1;
        ctx.fillStyle = '#d8c9a4';
        ctx.fillRect(0.9, side * 7.05 - 0.22, 3.2, 0.44);
        ctx.fillStyle = '#c9a35a';
        ctx.fillRect(0.2, side * 7.05 - 0.3, 0.8, 0.6);
        ctx.fillStyle = '#cfd8dc';
        ctx.fillRect(0.2, side * 3.85 - 0.3, 4.1, 0.6);
        ctx.fillStyle = '#8b979c';
        ctx.fillRect(1.1, side * 3.85 - 0.42, 1.0, 0.84);
      }
    }
    ctx.restore();
  }

  /* A-08「重锤」俯视轮廓：双发重型战斗机，不是对地攻击机。
   *
   * 上一版把它画成了钝头、宽身、平直翼、发动机吊在翼根的样子——
   * 那是对地攻击机（苏-25 / A-10 那一类）的剪影，读起来「慢、笨、低空」。
   * 重锤在关卡里干的是重载波次、远程护航，它该读成「大、快、猛」。
   *
   * 现在按重型战斗机画，四个特征是承重的：
   *   1. 尖雷达罩 + 长机头 —— 前端有一部雷达，是夺取制空权的机器；
   *   2. 45° 后掠梯形翼 + 翼根填角 —— 高亚音速机动，不是低速盘旋；
   *   3. 双发并进机身（不是吊舱），喷口粗一倍 —— 推力大，尾流宽，blastScale 1.35；
   *   4. 外倾双垂尾 + 双平尾 —— 和游隼同族但更远、更重，一眼可辨。
   * 机身比游隼长 13%、翼展略大一圈：它「重」得看得出来，而不是只有数值重。
   *
   * 画法：整机一条闭合轮廓（机翼焊在机身里，不分两条路径），
   * 然后按「翼面暗部 → 双垂尾 → 双喷口 → 座舱 → 挂弹」叠细节。
   * 分两条路径画过三轮，每一轮机翼的闭合边都斜穿机身、把整机填成一枚三角。 */
  function drawHeavyShape(color, ord) {
    var ctx = G.ctx, i;
    /* 甲板色偏暗，翼面和机身同色填充、只靠一条深描边 + 翼面暗部读出结构。
     * 早期版本把机翼填成浅灰实色，浅色压深色反而让整机糊成「一枚三角」，
     * 和 FA-08 一样用单色 + 描边，小尺寸下才立得住。 */
    var EDGE = '#0b1216';

    /* 整机一条闭合路径。这是踩了三次坑才定下来的画法：
     * 先用「机身一条、机翼一条」分开画，机翼的闭合边必然斜穿机身，
     * 甲板 14 px/单位 的尺寸下整机立刻读成一个大三角；
     * 改成一条路径把翼根和机身焊在一起，轮廓上只剩「翼尖—后缘缺口—平尾」三个折点，
     * 才看得出是双发重型战斗机。
     * 顺序：机头 → 边条 → 翼根前缘 → 翼尖 → 翼后缘 → 后机身缺口 → 平尾 → 机尾。
     * 只写右半边（y 为负），左半边在下面镜像回来。 */
    var HALF = [
      [10.4, 0], [9.8, -0.26], [8.9, -0.56], [7.7, -0.92],
      [6.4, -1.16], [4.6, -1.30], [3.2, -1.34],
      [-0.9, -6.95], [-2.7, -6.95], [-2.0, -1.38],
      [-2.6, -1.30], [-5.4, -1.24],
      [-6.6, -1.22], [-9.6, -4.10], [-10.4, -4.10], [-10.0, -1.16],
      [-10.6, -1.00]
    ];
    function outline() {
      ctx.beginPath();
      ctx.moveTo(HALF[0][0], HALF[0][1]);
      for (var k = 1; k < HALF.length; k++) ctx.lineTo(HALF[k][0], HALF[k][1]);
      for (var m = HALF.length - 2; m >= 0; m--) ctx.lineTo(HALF[m][0], -HALF[m][1]);
      ctx.closePath();
    }

    outline();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = EDGE;
    ctx.lineWidth = 0.44;
    ctx.stroke();

    /* 翼面暗部：贴着翼尖后缘一块，把「翼」和「后机身」在色阶上分开。
     * 位置必须和 HALF 里翼根前缘 3.2 / 翼尖 -0.9,-2.7 / 翼后缘 -2.0 对齐，
     * 错开一点就会露出一条穿帮的缝。 */
    for (var s = -1; s <= 1; s += 2) {
      ctx.beginPath();
      ctx.moveTo(3.2 * 1, s * 1.34);
      ctx.lineTo(-0.9, s * 6.95);
      ctx.lineTo(-2.7, s * 6.95);
      ctx.lineTo(-2.0, s * 1.38);
      ctx.closePath();
      ctx.fillStyle = 'rgba(0,0,0,.10)';
      ctx.fill();
    }

    /* 外倾双垂尾：俯视下是两条后掠窄条。单垂尾会立刻读成苏-25 那一类攻击机，
     * 双垂尾是重型战斗机最省笔画的一个记认点，14 px 尺寸下也还看得出两个尖。 */
    for (var v = -1; v <= 1; v += 2) {
      ctx.beginPath();
      ctx.moveTo(-5.7, v * 1.02);
      ctx.lineTo(-8.8, v * 2.90);
      ctx.lineTo(-9.5, v * 2.72);
      ctx.lineTo(-7.1, v * 0.95);
      ctx.closePath();
      ctx.fillStyle = 'rgba(9,15,19,.85)';
      ctx.fill();
    }

    /* 双发喷口：并进机身后段、不伸出轮廓。吊在机尾外侧就成了运输机的挂法。 */
    for (i = 0; i < 2; i++) {
      var sz = i === 0 ? -0.48 : 0.48;
      ctx.fillStyle = '#0a1014';
      ctx.fillRect(-10.5, sz - 0.36, 1.1, 0.72);
      ctx.fillStyle = 'rgba(240,160,90,.45)';
      ctx.fillRect(-10.5, sz - 0.22, 0.38, 0.44);
    }

    /* 座舱：单座气泡罩，靠前、细长。串列双座是攻击机的记认，这里必须是一座。 */
    ctx.beginPath();
    ctx.moveTo(8.4, 0);
    ctx.quadraticCurveTo(7.5, -0.52, 5.9, -0.56);
    ctx.lineTo(5.0, -0.28);
    ctx.lineTo(5.0, 0.28);
    ctx.lineTo(5.9, 0.56);
    ctx.quadraticCurveTo(7.5, 0.52, 8.4, 0);
    ctx.closePath();
    ctx.fillStyle = '#0b1620';
    ctx.fill();
    ctx.strokeStyle = 'rgba(170,220,232,.55)';
    ctx.lineWidth = 0.15;
    ctx.stroke();

    /* 翼下挂弹：四枚，两对外侧短、内侧长。
     * 单枚弹是「尖头 + 方尾 + 小尾翼」，不是一根棒；弹头不出翼前缘，否则像悬空。 */
    if (ord > 0) {
      var pyl = [
        [-4.3, -2.6, 2.7, 0.32],
        [-1.7, -2.3, 2.9, 0.42],
        [1.7, -2.3, 2.9, 0.42],
        [4.3, -2.6, 2.7, 0.32]
      ];
      for (i = 0; i < 4; i++) {
        var hz = pyl[i][0], x0 = pyl[i][1], len = pyl[i][2], th = pyl[i][3];
        var x1 = x0 + len;
        ctx.beginPath();
        ctx.moveTo(x0, hz - th / 2);
        ctx.lineTo(x1, hz - th / 2);
        ctx.lineTo(x1 + 0.42, hz);
        ctx.lineTo(x1, hz + th / 2);
        ctx.lineTo(x0, hz + th / 2);
        ctx.closePath();
        ctx.fillStyle = th > 0.38 ? '#d9a74e' : '#e2c58a';
        ctx.fill();
        ctx.strokeStyle = EDGE;
        ctx.lineWidth = 0.10;
        ctx.stroke();
      }
    }
  }

  /* EW-08「哨兵」俯视轮廓：粗机身、平直上单翼、四台涡轮螺旋桨、机背旋转雷达罩。
   * 折翼时机翼沿机身收回，翼展从 ±11 缩到 ±3，画面上「变细了」正是玩家要的判断依据。 */
  /* 预警机俯视外形。
   * 配色原则：甲板是深灰 #263238，机身用状态色（绿/琥珀），机翼必须比甲板亮得多，
   * 否则展开的直翼会整块糊进甲板底色里——这正是上一版的问题。
   * 所以翼面用浅灰实色 + 深色描边，靠「亮面压暗边」的对比把轮廓读出来。 */
  function drawPropShape(color, ord, folded) {
    var ctx = G.ctx, i;
    var WING = isAir() ? '#0b2a16' : '#b9c6cd';   /* 翼面浅灰：比甲板亮两档 */
    var WING_EDGE = isAir() ? 'rgba(51,255,102,.55)' : '#20303a';  /* 翼根暗边，把机翼从甲板上「切」出来 */

    /* 机身（状态色），沿用喷气机的画法：先填后描 */
    ctx.beginPath();
    ctx.moveTo(10.6, 0);
    ctx.lineTo(9.4, -1.6);
    ctx.lineTo(7.4, -2.6);
    ctx.lineTo(-1.0, -3.0);
    ctx.lineTo(-8.6, -2.4);
    ctx.lineTo(-10.0, -1.1);
    ctx.lineTo(-10.0, 1.1);
    ctx.lineTo(-8.6, 2.4);
    ctx.lineTo(-1.0, 3.0);
    ctx.lineTo(7.4, 2.6);
    ctx.lineTo(9.4, 1.6);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = '#0b1216';
    ctx.lineWidth = 0.4;
    ctx.stroke();

    if (folded) {
      /* 折翼：机翼贴着机身收窄，两条浅灰窄条 + 琥珀折线 */
      ctx.fillStyle = WING;
      ctx.fillRect(-4.2, -3.9, 9.0, 1.35);
      ctx.fillRect(-4.2, 2.55, 9.0, 1.35);
      ctx.strokeStyle = WING_EDGE;
      ctx.lineWidth = 0.3;
      ctx.strokeRect(-4.2, -3.9, 9.0, 1.35);
      ctx.strokeRect(-4.2, 2.55, 9.0, 1.35);
      /* 折线用琥珀虚线提示「现在不能滑行」 */
      ctx.strokeStyle = 'rgba(233,182,79,.9)';
      ctx.lineWidth = 0.38;
      ctx.setLineDash([1.0, 0.9]);
      ctx.beginPath();
      ctx.moveTo(5.0, -4.2);
      ctx.lineTo(5.0, 4.2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      /* 平直上单翼：浅灰实面 + 暗描边 + 一条翼梁线 */
      ctx.beginPath();
      ctx.moveTo(4.8, -2.6);
      ctx.lineTo(3.2, -11.6);
      ctx.lineTo(1.4, -12.0);
      ctx.lineTo(-2.2, -11.6);
      ctx.lineTo(-3.2, -2.6);
      ctx.lineTo(-3.2, 2.6);
      ctx.lineTo(-2.2, 11.6);
      ctx.lineTo(1.4, 12.0);
      ctx.lineTo(3.2, 11.6);
      ctx.lineTo(4.8, 2.6);
      ctx.closePath();
      ctx.fillStyle = WING;
      ctx.fill();
      ctx.strokeStyle = WING_EDGE;
      ctx.lineWidth = 0.44;
      ctx.stroke();
      /* 翼梁：一条浅色中线，读成「有厚度」而不是一块平板 */
      ctx.strokeStyle = 'rgba(246,252,255,.5)';
      ctx.lineWidth = 0.28;
      ctx.beginPath();
      ctx.moveTo(2.4, -11.2);
      ctx.lineTo(2.4, 11.2);
      ctx.stroke();

      /* 翼上四台涡桨：短舱浅灰 + 螺旋桨盘 */
      var engX = [1.9, 1.9], engZ = [-8.6, 8.6];
      for (i = 0; i < 4; i++) {
        var ex, ez, ew, eh;
        if (i < 2) { ex = engX[i]; ez = engZ[i]; ew = 3.4; eh = 2.2; }
        else { ex = -0.9; ez = engZ[i - 2] * 0.62; ew = 2.6; eh = 1.7; }
        ctx.fillStyle = '#8d9aa0';
        ctx.fillRect(ex - ew / 2, ez - eh / 2, ew, eh);
        ctx.strokeStyle = '#16242c';
        ctx.lineWidth = 0.28;
        ctx.strokeRect(ex - ew / 2, ez - eh / 2, ew, eh);
        /* 桨盘：亮环 + 十字，读到「在转」 */
        var pr = eh * 0.78, pcx = ex + ew / 2 + 0.5;
        ctx.strokeStyle = 'rgba(232,242,246,.78)';
        ctx.lineWidth = 0.3;
        ctx.beginPath();
        ctx.arc(pcx, ez, pr, 0, 6.2832);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(pcx, ez - pr);
        ctx.lineTo(pcx, ez + pr);
        ctx.moveTo(pcx - pr, ez);
        ctx.lineTo(pcx + pr, ez);
        ctx.stroke();
      }
    }

    /* 机背旋转雷达罩：深色蘑菇盘 + 亮环，是这型机最容易被认出来的特征 */
    var dr = folded ? 2.0 : 2.5;
    ctx.fillStyle = '#12212a';
    ctx.beginPath();
    if (ctx.ellipse) ctx.ellipse(-4.0, 0, dr, dr * 0.68, 0, 0, 6.2832);
    else ctx.arc(-4.0, 0, dr, 0, 6.2832);
    ctx.fill();
    ctx.strokeStyle = 'rgba(186,226,238,.85)';
    ctx.lineWidth = 0.34;
    ctx.stroke();
    /* 转动的扫描线：一条静态斜线，示意「一直在转」 */
    ctx.strokeStyle = 'rgba(186,226,238,.7)';
    ctx.lineWidth = 0.26;
    ctx.beginPath();
    ctx.moveTo(-4.0, 0);
    ctx.lineTo(-4.0 + dr * 0.86, -dr * 0.5);
    ctx.stroke();

    /* 驾驶舱风挡 */
    ctx.fillStyle = '#0d1b22';
    ctx.beginPath();
    ctx.moveTo(8.4, -1.2);
    ctx.lineTo(6.2, -1.5);
    ctx.lineTo(6.2, 1.5);
    ctx.lineTo(8.4, 1.2);
    ctx.closePath();
    ctx.fill();

    /* 蒙皮分块：两条横线，把机身读成有几段 */
    ctx.strokeStyle = 'rgba(240,248,250,.24)';
    ctx.lineWidth = 0.2;
    ctx.beginPath();
    ctx.moveTo(-6.4, -2.1);
    ctx.lineTo(-6.4, 2.1);
    ctx.moveTo(1.2, -2.8);
    ctx.lineTo(1.2, 2.8);
    ctx.stroke();

    /* 四片垂尾（螺旋桨预警机的标志性尾翼），折翼时也画，位置不变 */
    ctx.fillStyle = 'rgba(24,38,46,.92)';
    var tailZ = [-11.0, -8.6, 8.6, 11.0];
    for (i = 0; i < 4; i++) {
      ctx.fillRect(-0.6, tailZ[i] - 0.42, 2.4, 0.84);
    }
    ctx.strokeStyle = 'rgba(233,182,79,.55)';
    ctx.lineWidth = 0.22;
    for (i = 0; i < 4; i++) {
      ctx.strokeRect(-0.6, tailZ[i] - 0.42, 2.4, 0.84);
    }

    /* 不挂弹：这型机在整备位做的是设备自检，翼下什么都不挂。
     * ord 参数保留在签名里只为与喷气机统一调用，这里不使用。 */
  }

  function drawScale() {
    var ctx = G.ctx;
    var len = 50 * ppm();
    var x = G.W - len - 18, y = G.H - 18;
    ctx.strokeStyle = 'rgba(226,236,240,.8)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + len, y);
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y + 5);
    ctx.moveTo(x + len, y - 5);
    ctx.lineTo(x + len, y + 5);
    ctx.stroke();
    ctx.fillStyle = 'rgba(226,236,240,.9)';
    ctx.font = '11.5px ui-monospace, Consolas, monospace';
    ctx.fillText('50 m', x + len / 2 - 13, y - 9);
  }

  /* ------------------------------------------------------------ 测试出口 */
  root.CARRIERAPP = {
    boot: boot,
    version: VERSION,
    build: BUILD,
    state: G.state,
    G: G,
    reset: resetWorld,
    sync: sync,
    draw: draw,
    select: select,
    order: orderSelected,
    toggleRun: toggleRun,
    launch: tryLaunch,
    elevator: tryElevator,
    approach: tryApproach,
    waveOff: tryWaveOff,
    resetWire: tryResetWire,
    fold: tryFold,
    dispatch: tryDispatch,
    setLevel: setLevel,
    finish: finish,
    /* 通话弹窗的两种走向也露给自检：无头环境里没人去点那两个按钮，
     * 而「收到 / 跳过」正是这条链上最容易接错的地方。 */
    dialogNext: advanceDialog,
    dialogSkip: skipDialogs,
    /* 演示态也走自检：无头环境里没人会去点 #c08demo，
     * 而演示态是全项目最容易「自己在说谎」的一段（曾经日志写第二批已到、
     * 屏上却写着空域无目标）。 */
    demo: runDemo,
    /* 自检用：正常运行时事件在每帧 frame() 里被取走，测试里没有帧循环，
    所以要能手动把积压事件冲出来，否则「报警/日志」类断言永远看不到内容。 */
    pump: processEvents,
    pos: function (id) {
      var ac = G.world.aircraftById(id);
      return ac ? G.world.pos(ac) : null;
    },
    speed: function (id) {
      var ac = G.world.aircraftById(id);
      return ac ? G.world.speedOf(ac) : 0;
    },
    phase: function (id) {
      var ac = G.world.aircraftById(id);
      return ac ? G.world.phase(ac) : { kind: '', k: 0 };
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
