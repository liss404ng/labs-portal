/* =============================================================
 * robot-lab / js/editor.js
 * 第 7 关 · 自由创作：画布上的地图编辑器
 *
 * 这个模块只做三件事：
 *   1. 维护一份"草稿地图" RL.LEVEL_OVERRIDES.editor（结构跟 LEVELS 里的关卡一样）
 *   2. 在 #scene 上接 pointer 事件，把点击/拖动翻译成草稿里的实体
 *   3. 在世界画完之后往画布上叠一层编辑辅助线（网格 / 预览 / 选中框 / 起点终点手柄）
 *
 * 为什么草稿要放 RL.LEVEL_OVERRIDES 而不是直接改 RL.LEVELS.editor：
 *   LEVELS.editor 是"默认模板"，validateAll() 和 __LAB_DIAG() 都要看它。
 *   用户乱画不该把开发期自检弄脏，所以草稿单独一份，渲染时优先用它。
 * ============================================================= */
(function (global) {
  'use strict';

  var RL = global.RL;
  var PI = Math.PI;

  var E = RL.Editor = {};

  /* ---------------- 常量 ---------------- */

  /* 画布坐标是"设备像素"，鼠标是 CSS 像素，换算要乘 App._dpr。
   * 所有世界坐标都是米，跟 levels.js / world2d.js 一致。 */

  var SNAP_LIST = [0.25, 0.5, 1.0];

  /* 场地尺寸档位：改的是 floor.w/d，bounds 由它推出来
   * （bounds = ±(floor/2 - 墙厚 0.40)，与 levels.js 的 validate 规则一致） */
  var WALL_T = 0.40;
  var SIZES = {
    s: { w: 16, d: 14 },
    m: { w: 22, d: 18 },
    l: { w: 28, d: 22 }
  };

  /* 编辑边界留白：物件中心不能贴到 bounds 线上，否则机器人出生就顶着它 */
  var MARGIN = 0.30;

  /* 盒类（用 w/d/rot）与圆柱类（用 r）。
   * 形状的唯一真相源是 RL.PROP_KINDS[kind].shape —— 这里只做一层兼容封装，
   * 因为下面十几处判断都写成 isBoxKind(p.kind)，改成读表不用全改。 */
  function kindShape(kind) {
    var t = RL.PROP_KINDS;
    if (t && t[kind]) return t[kind].shape;
    return (kind === 'box' || kind === 'wall' || kind === 'pallet') ? 'box' : 'cyl';
  }

  function isBoxKind(kind) {
    return kindShape(kind) === 'box';
  }

  /* 调色板用的分类表（选项卡）。物件清单来自 RL.PROP_KINDS，分类顺序来自 RL.KIND_CATS。
   * 两者都由 data/levels.js 提供 —— 想加一种新物件，只改那一张表即可。 */
  var KIND_CATS = (function () {
    var src = RL.KIND_CATS || [];
    var out = [];
    var i;
    for (i = 0; i < src.length; i++) out.push({ key: src[i].key, name: src[i].name, icon: src[i].icon, kinds: [] });
    for (i = 0; i < out.length; i++) {
      var t = RL.PROP_KINDS || {};
      for (var k in t) {
        if (!Object.prototype.hasOwnProperty.call(t, k)) continue;
        if ((t[k].cat || 'basic') === out[i].key) out[i].kinds.push(k);
      }
    }
    /* 没有归类的兜底丢进第一类，避免"表里有、面板里点不到" */
    if (out.length && RL.PROP_KINDS) {
      for (var kk in RL.PROP_KINDS) {
        if (!Object.prototype.hasOwnProperty.call(RL.PROP_KINDS, kk)) continue;
        var found = false;
        for (i = 0; i < out.length; i++) if (out[i].kinds.indexOf(kk) >= 0) found = true;
        if (!found) out[0].kinds.push(kk);
      }
    }
    return out;
  }());

  /** 把 RL.PROP_KINDS 摊平成编辑器内部的 KINDS（含缺省尺寸） */
  var KINDS = (function () {
    var out = {};
    var src = RL.PROP_KINDS || {};
    for (var k in src) {
      if (!Object.prototype.hasOwnProperty.call(src, k)) continue;
      var d = src[k];
      out[k] = {
        name: d.name, box: d.shape !== 'cyl',
        w: d.w, d: d.d, r: d.r, h: d.h, rot: 0,
        color: d.color, cat: d.cat || 'basic'
      };
    }
    return out;
  }());

  /* 扁平清单（撤销/随机/校验等处按名字遍历用） */
  var KIND_ORDER = (function () {
    var out = [], i;
    for (i = 0; i < KIND_CATS.length; i++) {
      for (var j = 0; j < KIND_CATS[i].kinds.length; j++) out.push(KIND_CATS[i].kinds[j]);
    }
    if (!out.length) out = ['box', 'wall', 'pallet', 'cone', 'pillar', 'cyl'];
    return out;
  }());

  var TOOLS = {
    select: { name: '选择', icon: '⬚', hint: '点物件选中，按住可以拖走它；方向键之外还能用 r 旋转、[ ] 改尺寸' },
    spawn: { name: '起点', icon: '◉', hint: '点一下设置机器人出生点（朝向保持不变）' },
    goal: { name: '终点', icon: '◎', hint: '点一下把目标圆盘放到这里' },
    erase: { name: '删除', icon: '✕', hint: '点哪个删哪个；误删可以按「撤销」' }
  };

  var TOOL_ORDER = ['select', 'spawn', 'goal', 'erase'];

  /* ---------------- 小工具 ---------------- */

  function $(id) { return global.document ? global.document.getElementById(id) : null; }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  function num(v, dv) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : dv;
  }

  function deepCopy(o) {
    try { return JSON.parse(JSON.stringify(o)); } catch (e) { return null; }
  }

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.arcTo(x + w, y, x + w, y + rr, rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
    ctx.lineTo(x + rr, y + h);
    ctx.arcTo(x, y + h, x, y + h - rr, rr);
    ctx.lineTo(x, y + rr);
    ctx.arcTo(x, y, x + rr, y, rr);
    ctx.closePath();
  }

  /* ---------------- 状态 ---------------- */

  E.isEditing = true;      // true = 画布交互归编辑器（App 的拖拽/热键要被屏蔽）
  E.tool = 'select';
  E.snap = 0.5;
  E.draft = null;          // 当前草稿（同时挂在 RL.LEVEL_OVERRIDES.editor 上）
  E.selected = null;       // 选中的 prop 对象（props 数组里的引用）
  E.drag = null;           // 拖拽中间状态
  E.history = [];          // 撤销栈：每次改动前压一份 props 快照
  E.levelId = '';
  E._sizeKey = 'm';
  E.tab = 'basic';         // 调色板当前选项卡（分类 key，见 RL.KIND_CATS）

  var MAX_PROPS = 200;
  var MAX_HISTORY = 40;

  /* =============================================================
   *  草稿：创建 / 清洗 / 装进 override
   * ============================================================= */

  /** 由 floor 推 bounds（与 levels.js 的规则完全一致） */
  function boundsFromFloor(w, d) {
    return {
      minX: -(w / 2 - WALL_T), maxX: (w / 2 - WALL_T),
      minZ: -(d / 2 - WALL_T), maxZ: (d / 2 - WALL_T)
    };
  }

  function defaultDraft() {
    var d = deepCopy(RL.LEVELS.editor);
    if (!d) d = {};
    return d;
  }

  /** 把一份野生数据清洗成可信的草稿。
   *  宁可丢掉字段也不要把 NaN / 负尺寸 / 未知 kind 放进世界里 ——
   *  world2d 的碰撞函数对 NaN 是静默失败的，画面上看起来"没东西"。 */
  function sanitize(src) {
    var base = defaultDraft();
    if (!src || typeof src !== 'object') return base;

    var out = {};

    /* --- 固定元信息：这些不给用户改 --- */
    out.id = 'editor';
    out.name = base.name;
    out.subtitle = base.subtitle;
    out.difficulty = base.difficulty;
    out.editable = true;
    out.theme = base.theme;
    out.desc = base.desc;
    out.goalHint = base.goalHint;

    /* --- 场地 --- */
    var fw = clamp(num(src.floor && src.floor.w, base.floor.w), 10, 40);
    var fd = clamp(num(src.floor && src.floor.d, base.floor.d), 10, 40);
    out.floor = {
      w: fw, d: fd,
      color1: base.floor.color1,
      color2: base.floor.color2,
      tile: clamp(num(src.floor && src.floor.tile, base.floor.tile), 0.5, 4)
    };
    out.bounds = boundsFromFloor(fw, fd);
    var b = out.bounds;

    /* --- 起点 / 终点：clamp 进 bounds --- */
    var sp = src.spawn || {};
    var gl = src.goal || {};
    out.spawn = {
      x: clamp(num(sp.x, base.spawn.x), b.minX + 0.30, b.maxX - 0.30),
      z: clamp(num(sp.z, base.spawn.z), b.minZ + 0.30, b.maxZ - 0.30),
      yaw: num(sp.yaw, base.spawn.yaw)
    };
    out.goal = {
      x: clamp(num(gl.x, base.goal.x), b.minX + 0.30, b.maxX - 0.30),
      z: clamp(num(gl.z, base.goal.z), b.minZ + 0.30, b.maxZ - 0.30),
      r: clamp(num(gl.r, base.goal.r), 0.30, 2.0)
    };

    /* --- props --- */
    out.props = [];
    var arr = src.props;
    if (arr && arr.length) {
      for (var i = 0; i < arr.length && out.props.length < MAX_PROPS; i++) {
        var p = sanitizeProp(arr[i], b);
        if (p) out.props.push(p);
      }
    }
    return out;
  }

  function sanitizeProp(p, b) {
    if (!p || typeof p !== 'object') return null;
    var kind = String(p.kind || '');
    if (!KINDS[kind]) return null;

    var x = num(p.x, NaN), z = num(p.z, NaN);
    if (!isFinite(x) || !isFinite(z)) return null;

    var o = { kind: kind };
    o.x = clamp(x, b.minX, b.maxX);
    o.z = clamp(z, b.minZ, b.maxZ);

    if (isBoxKind(kind)) {
      o.w = clamp(num(p.w, KINDS[kind].w), 0.5, 14);
      o.d = clamp(num(p.d, KINDS[kind].d), 0.30, 14);
      o.rot = num(p.rot, 0);
    } else {
      o.r = clamp(num(p.r, KINDS[kind].r), 0.12, 3.0);
    }
    o.h = clamp(num(p.h, KINDS[kind].h), 0.06, 4.0);

    if (typeof p.label === 'string' && p.label) o.label = p.label.slice(0, 12);
    if (typeof p.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(p.color)) o.color = p.color;
    return o;
  }

  /** 保证 RL.LEVEL_OVERRIDES.editor 指向当前草稿 */
  function ensureOverride() {
    if (!RL.LEVEL_OVERRIDES) RL.LEVEL_OVERRIDES = {};
    if (E.draft) RL.LEVEL_OVERRIDES.editor = E.draft;
    return E.draft;
  }

  /* 每次改完都重设 override 再重建世界 —— 重建一次几十毫秒，只在"落手"时调 */
  function reloadWorld() {
    ensureOverride();
    var app = RL.App;
    if (!app) return;

    if (typeof app.reloadWorld === 'function') {
      app.reloadWorld();
      return;
    }

    /* 兜底：主循环还没提供 reloadWorld 时自己重建一次。
     * 不重置机器人位姿（跟 reloadWorld 的语义保持一致）。 */
    if (app.world && app.world.build) {
      app.world.build('editor');
      if (app.sensors) app.sensors.world = app.world;
      if (app.robot) app.robot.world = app.world;
      if (app.world.setQuality && app._quality) app.world.setQuality(app._quality);
      if (app._trail) app._trail.length = 0;
    }
  }

  /* =============================================================
   *  几何：吸附 / 夹紧 / 命中
   * ============================================================= */

  function snapVal(v) {
    var s = E.snap > 0 ? E.snap : 0.5;
    return Math.round(v / s) * s;
  }

  /** 把点夹到可用区域（留 MARGIN 边距） */
  function clampPoint(x, z) {
    var b = E.draft ? E.draft.bounds : null;
    if (!b) return { x: x, z: z };
    return {
      x: clamp(x, b.minX + MARGIN, b.maxX - MARGIN),
      z: clamp(z, b.minZ + MARGIN, b.maxZ - MARGIN)
    };
  }

  /** 让一个盒子整体落在 bounds 内：先缩尺寸（太宽时），再挪中心 */
  function fitBox(p) {
    var b = E.draft.bounds;
    var maxW = (b.maxX - b.minX) - MARGIN * 2;
    var maxD = (b.maxZ - b.minZ) - MARGIN * 2;
    if (p.w > maxW) p.w = maxW;
    if (p.d > maxD) p.d = maxD;
    var lx = b.minX + MARGIN + p.w / 2, hx = b.maxX - MARGIN - p.w / 2;
    var lz = b.minZ + MARGIN + p.d / 2, hz = b.maxZ - MARGIN - p.d / 2;
    p.x = lx <= hx ? clamp(p.x, lx, hx) : (b.minX + b.maxX) / 2;
    p.z = lz <= hz ? clamp(p.z, lz, hz) : (b.minZ + b.maxZ) / 2;
    return p;
  }

  function fitCyl(p) {
    var b = E.draft.bounds;
    p.x = clamp(p.x, b.minX + MARGIN + p.r, b.maxX - MARGIN - p.r);
    p.z = clamp(p.z, b.minZ + MARGIN + p.r, b.maxZ - MARGIN - p.r);
    return p;
  }

  function fitProp(p) {
    return isBoxKind(p.kind) ? fitBox(p) : fitCyl(p);
  }

  /** 点到旋转盒的距离（盒内为 0） */
  function distToBox(x, z, p) {
    var c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
    var ex = x - p.x, ez = z - p.z;
    var lx = ex * c - ez * s;
    var lz = ex * s + ez * c;
    var dx = Math.abs(lx) - p.w / 2;
    var dz = Math.abs(lz) - p.d / 2;
    if (dx < 0) dx = 0;
    if (dz < 0) dz = 0;
    return Math.sqrt(dx * dx + dz * dz);
  }

  function distToProp(x, z, p) {
    if (isBoxKind(p.kind)) return distToBox(x, z, p);
    var dx = x - p.x, dz = z - p.z;
    var d = Math.sqrt(dx * dx + dz * dz) - p.r;
    return d < 0 ? 0 : d;
  }

  /** 命中最靠上的物件（后加的在上层，所以倒着找） */
  function hitProp(x, z, threshold) {
    if (!E.draft) return null;
    var th = threshold === undefined ? 0.32 : threshold;
    var props = E.draft.props;
    var best = null, bestD = th + 1e-6;
    for (var i = props.length - 1; i >= 0; i--) {
      var d = distToProp(x, z, props[i]);
      if (d <= bestD) { bestD = d; best = props[i]; }
    }
    return best;
  }

  /* =============================================================
   *  增删改
   * ============================================================= */

  function pushHistory() {
    if (!E.draft) return;
    E.history.push(JSON.stringify(E.draft.props));
    if (E.history.length > MAX_HISTORY) E.history.shift();
  }

  function makeProp(kind, x, z, over) {
    var def = KINDS[kind];
    var p = { kind: kind, x: x, z: z };
    if (def.box) {
      p.w = def.w; p.d = def.d; p.h = def.h; p.rot = def.rot || 0;
    } else {
      p.r = def.r; p.h = def.h;
    }
    if (over) {
      for (var k in over) {
        if (Object.prototype.hasOwnProperty.call(over, k)) p[k] = over[k];
      }
    }
    return p;
  }

  function addProp(p) {
    if (!E.draft) return null;
    if (E.draft.props.length >= MAX_PROPS) {
      toast('最多 200 件，先删掉一些吧');
      return null;
    }
    pushHistory();
    fitProp(p);
    E.draft.props.push(p);
    E.selected = p;
    return p;
  }

  function removeProp(p) {
    if (!E.draft || !p) return false;
    var i = E.draft.props.indexOf(p);
    if (i < 0) return false;
    pushHistory();
    E.draft.props.splice(i, 1);
    if (E.selected === p) E.selected = null;
    return true;
  }

  function toast(msg) {
    if (RL.App && RL.App.toast) RL.App.toast(msg);
  }

  /* =============================================================
   *  校验 + 面板刷新
   * ============================================================= */

  function problems() {
    if (!E.draft) return [];
    if (!RL.LEVELS || !RL.LEVELS.validateLevel) return [];
    try { return RL.LEVELS.validateLevel(E.draft) || []; }
    catch (e) { return ['校验器出错：' + (e && e.message ? e.message : e)]; }
  }

  function renderProblems() {
    var ul = $('editor-problems');
    if (!ul) return;
    var list = problems();
    ul.innerHTML = '';
    if (!list.length) {
      var ok = global.document.createElement('li');
      ok.className = 'ok';
      ok.textContent = '✓ 这张图可以走通';
      ul.appendChild(ok);
      return;
    }
    /* 只显示前 6 条：问题多的时候（比如一键随机）列表会把面板撑得很长 */
    var n = Math.min(list.length, 6);
    for (var i = 0; i < n; i++) {
      var li = global.document.createElement('li');
      li.textContent = list[i];
      ul.appendChild(li);
    }
    if (list.length > n) {
      var more = global.document.createElement('li');
      more.className = 'more';
      more.textContent = '…还有 ' + (list.length - n) + ' 条';
      ul.appendChild(more);
    }
  }

  /** 选中物的数值面板：全部用 −/+ 按钮，不做输入框（少一堆 focus/Enter 的坑） */
  function renderProps() {
    var box = $('ed-props');
    if (!box) return;
    box.innerHTML = '';
    var p = E.selected;
    if (!p) {
      var empty = global.document.createElement('div');
      empty.className = 'ed-empty';
      empty.textContent = '没有选中任何物件。用「选择」工具点一下画布上的东西。';
      box.appendChild(empty);
      return;
    }

    var head = global.document.createElement('div');
    head.className = 'ed-props-head';
    head.textContent = KINDS[p.kind] ? KINDS[p.kind].name : p.kind;
    box.appendChild(head);

    var S = E.snap > 0 ? E.snap : 0.5;

    /* 一行两列：标签 + [−][值][+] */
    function row(label, val, step, apply) {
      var r = global.document.createElement('div');
      r.className = 'ed-prop-row';

      var lab = global.document.createElement('span');
      lab.className = 'ed-prop-k';
      lab.textContent = label;
      r.appendChild(lab);

      var wrap = global.document.createElement('span');
      wrap.className = 'ed-prop-ctl';

      var minus = global.document.createElement('button');
      minus.className = 'btn btn-mini';
      minus.textContent = '−';
      minus.addEventListener('click', function () { apply(-step); });

      var v = global.document.createElement('b');
      v.className = 'ed-prop-v';
      v.textContent = (Math.round(val * 100) / 100).toFixed(2);

      var plus = global.document.createElement('button');
      plus.className = 'btn btn-mini';
      plus.textContent = '+';
      plus.addEventListener('click', function () { apply(step); });

      wrap.appendChild(minus);
      wrap.appendChild(v);
      wrap.appendChild(plus);
      r.appendChild(wrap);
      box.appendChild(r);
    }

    /* 属性区的 −/+ 是离散点击，每次都要重建世界：
     * w/d/r 直接改碰撞体，不重建的话画面和碰撞就对不上了。 */
    row('X 位置', p.x, S, function (d) { p.x += d; fitProp(p); afterEdit(true); });
    row('Z 位置', p.z, S, function (d) { p.z += d; fitProp(p); afterEdit(true); });
    if (isBoxKind(p.kind)) {
      row('长 (w)', p.w, 0.2, function (d) { p.w = Math.max(0.5, p.w + d); fitProp(p); afterEdit(true); });
      row('深 (d)', p.d, 0.2, function (d) { p.d = Math.max(0.30, p.d + d); fitProp(p); afterEdit(true); });
    } else {
      row('半径 (r)', p.r, 0.05, function (d) { p.r = Math.max(0.12, p.r + d); fitProp(p); afterEdit(true); });
    }
    row('高 (h)', p.h, 0.1, function (d) { p.h = Math.max(0.06, p.h + d); afterEdit(true); });
    if (isBoxKind(p.kind)) {
      row('旋转', p.rot, PI / 12, function (d) { p.rot += d; afterEdit(true); });
    }

    var del = global.document.createElement('button');
    del.className = 'btn btn-mini ed-del';
    del.textContent = '删除这件';
    del.addEventListener('click', function () {
      if (removeProp(p)) afterEdit(true);
    });
    box.appendChild(del);
  }

  function renderHint() {
    var el = $('ed-hint');
    if (!el) return;
    if (!E.isEditing) {
      el.textContent = '试玩中：机器人按当前地图跑。想改图就点「编辑」。';
      return;
    }
    var t = TOOLS[E.tool];
    if (t) { el.textContent = t.hint; return; }
    var def = KINDS[E.tool];
    if (def) {
      var cat = currentCat();
      var size = def.box
        ? (def.w + '×' + def.d + '×' + def.h + ' m')
        : ('r' + def.r + ' / h' + def.h + ' m');
      el.textContent = (cat ? cat.name + '类 · ' : '') + def.name + '（' + size + '）：在画布上点一下放下，拖动可以拉长';
      return;
    }
    el.textContent = '选一个工具，然后在画布上点或拖动';
  }

  function renderChips() {
    var ids = ['ed-palette', 'ed-tools'];
    for (var w = 0; w < ids.length; w++) {
      var wrap = $(ids[w]);
      if (!wrap) continue;
      var chips = wrap.querySelectorAll('.ed-chip');
      for (var i = 0; i < chips.length; i++) {
        var k = chips[i].getAttribute('data-tool');
        chips[i].classList.toggle('active', k === E.tool);
      }
    }
  }

  function renderModeButtons() {
    var edit = $('btn-ed-edit'), play = $('btn-ed-play');
    if (edit) edit.classList.toggle('btn-primary', E.isEditing);
    if (play) play.classList.toggle('btn-primary', !E.isEditing);
  }

  function renderSnapSelect() {
    var sel = $('sel-ed-snap');
    if (sel) sel.value = String(E.snap);
  }

  function renderSizeSelect() {
    var sel = $('sel-ed-size');
    if (!sel || !E.draft) return;
    sel.value = E._sizeKey;
  }

  function refreshAll() {
    renderChips();
    renderModeButtons();
    renderSnapSelect();
    renderSizeSelect();
    renderProps();
    renderHint();
    renderProblems();
  }

  /** 一次"落手"之后的统一收尾：重建世界 + 刷新面板
   *  rebuild=true 时才重建（改数值也要重建，因为碰撞体变了） */
  function afterEdit(rebuild) {
    if (rebuild !== false) reloadWorld();
    renderProps();
    renderProblems();
  }

  /* =============================================================
   *  画布事件
   * ============================================================= */

  function pointerWorld(ev) {
    var app = RL.App;
    if (!app || !app.cam) return null;
    var cv = app.canvas || $('scene');
    if (!cv) return null;
    var r = cv.getBoundingClientRect();
    var dpr = app._dpr || 1;
    return {
      x: app.cam.wx((ev.clientX - r.left) * dpr),
      z: app.cam.wz((ev.clientY - r.top) * dpr)
    };
  }

  function onPointerDown(ev) {
    if (!E.isEditing) return;
    if (!E.draft) return;
    if (RL.App && RL.App.state && RL.App.state.levelId !== 'editor') return;
    if (ev.button !== undefined && ev.button !== 0) return;

    /* 必须拦掉默认行为：否则浏览器还会补一个 mousedown，
     * 而 main.js 的 _bindPanZoom 会把画布拖成平移。
     * 同时 setPointerCapture，保证鼠标移出画布后 pointerup 还能收到。 */
    ev.preventDefault();
    try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) {}

    var pt = pointerWorld(ev);
    if (!pt) return;

    var tool = E.tool;

    if (tool === 'spawn' || tool === 'goal') {
      var c = clampPoint(snapVal(pt.x), snapVal(pt.z));
      pushHistory();
      if (tool === 'spawn') { E.draft.spawn.x = c.x; E.draft.spawn.z = c.z; }
      else { E.draft.goal.x = c.x; E.draft.goal.z = c.z; }
      reloadWorld();
      renderProblems();
      return;
    }

    if (tool === 'erase') {
      var victim = hitProp(pt.x, pt.z, 0.30);
      if (victim && removeProp(victim)) afterEdit(true);
      return;
    }

    if (tool === 'select') {
      var picked = hitProp(pt.x, pt.z, 0.30);
      E.selected = picked;
      if (picked) {
        E.drag = {
          mode: 'move',
          prop: picked,
          ox: picked.x - pt.x,
          oz: picked.z - pt.z,
          x0: picked.x,
          z0: picked.z,
          moved: false
        };
      } else {
        E.drag = null;
      }
      renderProps();
      renderProblems();
      return;
    }

    /* 剩下的都是"放一个实体" */
    if (!KINDS[tool]) return;
    E.drag = {
      mode: 'place',
      kind: tool,
      ax: pt.x, az: pt.z,          // 原始起点（判"点一下"用）
      bx: pt.x, bz: pt.z,
      moved: false
    };
  }

  function onPointerMove(ev) {
    if (!E.isEditing || !E.drag || !E.draft) return;
    var pt = pointerWorld(ev);
    if (!pt) return;
    ev.preventDefault();

    var d = E.drag;

    if (d.mode === 'place') {
      d.bx = pt.x; d.bz = pt.z;
      var ddx = d.bx - d.ax, ddz = d.bz - d.az;
      if (Math.sqrt(ddx * ddx + ddz * ddz) > 0.10) d.moved = true;
      return;
    }

    if (d.mode === 'move') {
      var np = clampPoint(snapVal(pt.x + d.ox), snapVal(pt.z + d.oz));
      var p = d.prop;
      if (Math.abs(np.x - p.x) > 1e-6 || Math.abs(np.z - p.z) > 1e-6) d.moved = true;
      p.x = np.x; p.z = np.z;
      fitProp(p);
    }
  }

  function onPointerUp(ev) {
    var d = E.drag;
    E.drag = null;
    if (!E.isEditing || !d) return;
    if (ev && ev.currentTarget) {
      try { ev.currentTarget.releasePointerCapture(ev.pointerId); } catch (e) {}
    }

    if (d.mode === 'move') {
      /* 只是点了一下（没拖动）：不重建世界，省一次重绘 */
      if (!d.moved) return;
      afterEdit(true);
      return;
    }

    if (d.mode !== 'place') return;

    var kind = d.kind;
    var rawX = d.bx - d.ax, rawZ = d.bz - d.az;
    var raw = Math.sqrt(rawX * rawX + rawZ * rawZ);
    var prop;

    if (isBoxKind(kind)) {
      if (raw < 0.15) {
        /* 点一下 = 用默认尺寸放在这里 */
        var c0 = clampPoint(snapVal(d.ax), snapVal(d.az));
        prop = makeProp(kind, c0.x, c0.z, null);
      } else {
        /* 拖出来 = 任意大小的矩形。两端各自吸附再夹紧，
         * 这样画一条穿过整个场地的长墙也不会露头 */
        var a = clampPoint(snapVal(d.ax), snapVal(d.az));
        var b2 = clampPoint(snapVal(d.bx), snapVal(d.bz));
        var x0 = Math.min(a.x, b2.x), x1 = Math.max(a.x, b2.x);
        var z0 = Math.min(a.z, b2.z), z1 = Math.max(a.z, b2.z);
        var w = Math.max(0.5, x1 - x0);
        var dd = Math.max(0.30, z1 - z0);
        prop = makeProp(kind, (x0 + x1) / 2, (z0 + z1) / 2, { w: w, d: dd });
      }
    } else {
      /* 圆柱类不看拖动距离：直接落在松手处 */
      var c1 = clampPoint(snapVal(d.bx), snapVal(d.bz));
      prop = makeProp(kind, c1.x, c1.z, null);
    }

    if (addProp(prop)) afterEdit(true);
  }

  function onPointerCancel() {
    E.drag = null;
  }

  /* =============================================================
   *  键盘
   * ============================================================= */

  function isTypingTarget(t) {
    if (!t) return false;
    var tag = (t.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable === true;
  }

  function nudgeSelected(which, dir) {
    var p = E.selected;
    if (!p) return false;
    if (which === 'rot') {
      if (!isBoxKind(p.kind)) return false;
      p.rot += dir * (PI / 12);
    } else if (which === 'size') {
      if (isBoxKind(p.kind)) {
        p.w = Math.max(0.5, p.w + dir * 0.2);
        p.d = Math.max(0.30, p.d + dir * 0.2);
      } else {
        p.r = Math.max(0.12, p.r + dir * 0.05);
      }
      fitProp(p);
    } else if (which === 'h') {
      p.h = Math.max(0.06, p.h + dir * 0.1);
    }
    afterEdit(true);
    return true;
  }

  function onKeyDown(ev) {
    if (!E.isEditing) return;
    if (RL.App && RL.App.state && RL.App.state.levelId !== 'editor') return;
    if (isTypingTarget(ev.target)) return;

    var k = ev.key;

    if (k === 'Delete' || k === 'Backspace') {
      if (E.selected && removeProp(E.selected)) {
        afterEdit(true);
        ev.preventDefault();
      }
      return;
    }

    if (k === 'Escape') {
      if (E.selected) { E.selected = null; renderProps(); }
      else if (E.tool !== 'select') { E.selectKind('select'); }
      return;
    }

    var lower = (k || '').toLowerCase();
    if (lower === 'r') {
      if (nudgeSelected('rot', 1)) ev.preventDefault();
      return;
    }
    if (k === '[') {
      if (nudgeSelected('size', -1)) ev.preventDefault();
      return;
    }
    if (k === ']') {
      if (nudgeSelected('size', 1)) ev.preventDefault();
      return;
    }
    if (k === '+' || k === '=') {
      if (nudgeSelected('h', 1)) ev.preventDefault();
      return;
    }
    if (k === '-' || k === '_') {
      if (nudgeSelected('h', -1)) ev.preventDefault();
      return;
    }
  }

  /* =============================================================
   *  绘制（每帧在世界与机器人之后调用）
   * ============================================================= */

  /**
   * 编辑网格：每 0.5 m 一个小十字点。
   *
   * 用点不用线：线会和地面的勾缝混在一起看不清，
   * 点在灰纸底上就是"图纸的毫米格"。
   */
  function drawGrid(ctx, cam) {
    if (cam.ppm < 18) return;
    var b = E.draft.bounds;
    var step = 0.5;
    var px0 = cam.sx(b.minX), px1 = cam.sx(b.maxX);
    var pz0 = cam.sz(b.minZ), pz1 = cam.sz(b.maxZ);
    var x, z, count = 0;
    ctx.fillStyle = 'rgba(18,18,14,0.22)';
    var size = Math.max(1, Math.round(cam.ppm * 0.012));
    for (x = b.minX; x <= b.maxX + 1e-6; x += step) {
      var sx = cam.sx(x);
      for (z = b.minZ; z <= b.maxZ + 1e-6; z += step) {
        if (count >= 4000) return;
        count++;
        ctx.fillRect(sx - size / 2, cam.sz(z) - size / 2, size, size);
      }
    }
    /* px0/px1/pz0/pz1 只是在调试时方便看范围，留着但不参与绘制 */
    void px0; void px1; void pz0; void pz1;
  }

  /** 画一个旋转盒的四个角（屏幕坐标） */
  function boxCorners(p, cam) {
    var c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
    var hw = p.w / 2, hd = p.d / 2;
    var xs = [-hw, hw, hw, -hw];
    var zs = [-hd, -hd, hd, hd];
    var out = [];
    for (var i = 0; i < 4; i++) {
      var lx = xs[i], lz = zs[i];
      var wx = p.x + lx * c - lz * s;
      var wz = p.z + lx * s + lz * c;
      out.push({ x: cam.sx(wx), y: cam.sz(wz) });
    }
    return out;
  }

  function drawPreview(ctx, cam) {
    var d = E.drag;
    if (!d || d.mode !== 'place') return;

    var kind = d.kind;
    var rawX = d.bx - d.ax, rawZ = d.bz - d.az;
    var raw = Math.sqrt(rawX * rawX + rawZ * rawZ);
    var step = E.snap > 0 ? E.snap : 0.5;

    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 1.2;
    /* 预览一律墨线：这是"还没放下"的东西，用虚线和弱填充表达 */
    ctx.strokeStyle = 'rgba(18,18,14,0.78)';
    ctx.fillStyle = 'rgba(18,18,14,0.10)';

    if (isBoxKind(kind)) {
      var p;
      if (raw < 0.15) {
        var c0 = clampPoint(snapVal(d.ax), snapVal(d.az));
        p = makeProp(kind, c0.x, c0.z, null);
        fitProp(p);
      } else {
        var a = clampPoint(snapVal(d.ax), snapVal(d.az));
        var b2 = clampPoint(snapVal(d.bx), snapVal(d.bz));
        var x0 = Math.min(a.x, b2.x), x1 = Math.max(a.x, b2.x);
        var z0 = Math.min(a.z, b2.z), z1 = Math.max(a.z, b2.z);
        p = makeProp(kind, (x0 + x1) / 2, (z0 + z1) / 2, {
          w: Math.max(0.5, x1 - x0),
          d: Math.max(0.30, z1 - z0)
        });
      }
      var pts = boxCorners(p, cam);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      var c1 = clampPoint(snapVal(d.bx), snapVal(d.bz));
      var r = cam.px(KINDS[kind].r);
      ctx.beginPath();
      ctx.arc(cam.sx(c1.x), cam.sz(c1.z), Math.max(2, r), 0, PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    /* 画长条时顺手标一下尺寸，省得学生靠猜 */
    if (raw >= 0.15) {
      var mx = cam.sx((d.ax + d.bx) / 2);
      var my = cam.sz((d.az + d.bz) / 2) - 10;
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(19,19,16,0.95)';
      ctx.font = '500 11px ui-monospace, "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      var txt = (Math.round(Math.abs(snapVal(d.bx) - snapVal(d.ax)) * 10) / 10) + ' × ' +
                (Math.round(Math.abs(snapVal(d.bz) - snapVal(d.az)) * 10) / 10) + ' M';
      ctx.fillText(txt, mx, my);
    }

    ctx.restore();
    void step;
  }

  function drawSelection(ctx, cam) {
    var p = E.selected;
    if (!p) return;
    if (E.draft.props.indexOf(p) < 0) { E.selected = null; return; }

    ctx.save();
    /* 选中 = "点划线"（制图里标中心/轴线用的线型）。
     * 不能用颜色区分，所以把线型做成一长一短，和预览的均匀虚线分开。 */
    ctx.setLineDash([9, 4, 2, 4]);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(19,19,16,0.92)';

    if (isBoxKind(p.kind)) {
      var pts = boxCorners(p, cam);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.lineTo(pts[2].x, pts[2].y);
      ctx.lineTo(pts[3].x, pts[3].y);
      ctx.closePath();
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(cam.sx(p.x), cam.sz(p.z), Math.max(3, cam.px(p.r) + 3), 0, PI * 2);
      ctx.stroke();
    }

    /* 中心十字 + 四个角的小方块夹点（暗示"可以改尺寸"） */
    var cx = cam.sx(p.x), cy = cam.sz(p.z);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy); ctx.lineTo(cx + 7, cy);
    ctx.moveTo(cx, cy - 7); ctx.lineTo(cx, cy + 7);
    ctx.stroke();

    if (isBoxKind(p.kind)) {
      var q = boxCorners(p, cam);
      ctx.fillStyle = 'rgba(19,19,16,0.92)';
      for (var i = 0; i < 4; i++) {
        ctx.fillRect(q[i].x - 2.5, q[i].y - 2.5, 5, 5);
      }
    }

    ctx.restore();
  }

  function drawHandles(ctx, cam) {
    var d = E.draft;
    var R = Math.max(6, cam.px(0.55));

    ctx.save();
    ctx.lineWidth = 1.4;

    /* 起终点用"实心 / 空心圆"区分，不用颜色 —— 制图里这是最标准的区分方式 */
    var sx = cam.sx(d.spawn.x), sy = cam.sz(d.spawn.z);
    ctx.strokeStyle = 'rgba(19,19,16,0.86)';
    ctx.fillStyle = 'rgba(19,19,16,0.10)';
    ctx.beginPath();
    ctx.arc(sx, sy, R, 0, PI * 2);
    ctx.fill();
    ctx.stroke();

    var yaw = d.spawn.yaw || 0;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    var ax = sx + Math.cos(yaw) * (R + 9);
    var ay = sy + Math.sin(yaw) * (R + 9);
    ctx.lineTo(ax, ay);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax - Math.cos(yaw - 0.4) * 7, ay - Math.sin(yaw - 0.4) * 7);
    ctx.lineTo(ax - Math.cos(yaw + 0.4) * 7, ay - Math.sin(yaw + 0.4) * 7);
    ctx.closePath();
    ctx.fillStyle = 'rgba(19,19,16,0.92)';
    ctx.fill();

    /* 终点：双环（外环 + 判定半径的实线环） */
    var gx = cam.sx(d.goal.x), gy = cam.sz(d.goal.z);
    ctx.strokeStyle = 'rgba(19,19,16,0.86)';
    ctx.fillStyle = 'rgba(19,19,16,0.05)';
    ctx.beginPath();
    ctx.arc(gx, gy, R, 0, PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(gx, gy, Math.max(2, cam.px(d.goal.r)), 0, PI * 2);
    ctx.stroke();
    /* 终点内部再画一个小实心方块，和起点区分开 */
    ctx.fillStyle = 'rgba(19,19,16,0.86)';
    ctx.fillRect(gx - 2.5, gy - 2.5, 5, 5);

    ctx.restore();
  }

  /**
   * 画布左上角的状态条：反相墨条 + 等宽小字。
   * 这是整个编辑器的"图签"，和右下的比例尺、右上的折角同一套语言。
   */
  function drawStatus(ctx, cam, dpr) {
    var name = TOOLS[E.tool] ? TOOLS[E.tool].name
      : (KINDS[E.tool] ? KINDS[E.tool].name : E.tool);
    var n = E.draft.props.length;
    var cat = currentCat();
    var catTxt = cat ? (cat.name + '类 · ') : '';
    var txt = '工具：' + name + '　吸附 ' + E.snap + ' M　物件 ' + n + ' 件';
    if (KINDS[E.tool] && cat) txt = '工具：' + name + '（' + catTxt.replace(' · ', '') + '）　吸附 ' + E.snap + ' M　物件 ' + n + ' 件';
    if (!E.isEditing) txt = '试玩中（点左栏「编辑」回到编辑模式）';

    var pad = Math.round(9 * dpr);
    var fs = Math.round(10.5 * dpr);

    ctx.save();
    ctx.font = '500 ' + fs + 'px ui-monospace, "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    var w = ctx.measureText(txt).width + pad * 2;
    var h = fs + pad * 1.6;
    var x = Math.round(14 * dpr), y = Math.round(14 * dpr);

    /* 编辑中：反相墨条（纸色字）；试玩中：空心 + 纸色底（墨色字） */
    if (E.isEditing) {
      ctx.fillStyle = 'rgba(19,19,16,0.90)';
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = 'rgba(216,216,213,0.96)';
    } else {
      ctx.fillStyle = 'rgba(216,216,213,0.90)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(19,19,16,0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
      ctx.fillStyle = 'rgba(19,19,16,0.86)';
    }

    ctx.fillText(txt, x + pad, y + h / 2 + 0.5);
    ctx.restore();

    void cam;
  }

  /** 主循环每帧调用。注意：这里必须自己 save/restore，
   *  不能把 setTransform 留给下一帧（main.js 依赖"画完是单位矩阵"）。 */
  E.draw = function (ctx, cam) {
    var app = RL.App;
    if (!ctx || !cam || !app || !E.draft) return;
    if (!app.state || app.state.levelId !== 'editor') return;

    var dpr = app._dpr || 1;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    try {
      drawGrid(ctx, cam);
      drawPreview(ctx, cam);
      drawSelection(ctx, cam);
      drawHandles(ctx, cam);
      drawStatus(ctx, cam, dpr);
    } finally {
      ctx.restore();
    }
  };

  /* =============================================================
   *  对外动作
   * ============================================================= */

  E.selectKind = function (kind) {
    if (!TOOLS[kind] && !KINDS[kind]) return;
    E.tool = kind;
    E.drag = null;
    if (kind !== 'select') E.selected = null;
    /* 若选中的物件不在当前选项卡里（快捷键/外部调用），把选项卡也带过去，
     * 否则面板上看不到任何高亮的物件 chip。 */
    if (KINDS[kind] && KINDS[kind].cat && KINDS[kind].cat !== E.tab) {
      E.tab = KINDS[kind].cat;
      E._buildPalette();
    }
    E._syncCursor();
    renderChips();
    renderTabs();
    renderHint();
    renderProps();
  };

  /** 画布光标：编辑模式一律十字，试玩/别的关卡还原 */
  E._syncCursor = function () {
    var cv = $('scene');
    if (!cv) return;
    var app = RL.App;
    var onEditor = app && app.state && app.state.levelId === 'editor';
    if (onEditor && E.isEditing) cv.style.cursor = E.tool === 'select' ? 'default' : 'crosshair';
    else cv.style.cursor = '';
  };

  E.setSnap = function (v) {
    var s = num(v, 0.5);
    if (SNAP_LIST.indexOf(s) < 0) s = 0.5;
    E.snap = s;
    var sel = $('sel-ed-snap');
    if (sel) sel.value = String(s);
    renderProps();
  };

  /** 换场地尺寸：重算 floor/bounds，把起点终点和所有物件夹回界内 */
  E.setSize = function (key) {
    if (!SIZES[key] || !E.draft) key = 'm';
    E._sizeKey = key;
    var sz = SIZES[key];
    pushHistory();
    E.draft.floor.w = sz.w;
    E.draft.floor.d = sz.d;
    E.draft.bounds = boundsFromFloor(sz.w, sz.d);

    var b = E.draft.bounds;
    E.draft.spawn.x = clamp(E.draft.spawn.x, b.minX + 0.30, b.maxX - 0.30);
    E.draft.spawn.z = clamp(E.draft.spawn.z, b.minZ + 0.30, b.maxZ - 0.30);
    E.draft.goal.x = clamp(E.draft.goal.x, b.minX + 0.30, b.maxX - 0.30);
    E.draft.goal.z = clamp(E.draft.goal.z, b.minZ + 0.30, b.maxZ - 0.30);
    for (var i = 0; i < E.draft.props.length; i++) fitProp(E.draft.props[i]);

    reloadWorld();
    var sel = $('sel-ed-size');
    if (sel) sel.value = key;
    renderProblems();
    renderProps();
  };

  E.save = function () {
    if (!E.draft) return false;
    var ok = RL.Storage.set('editor:map', JSON.stringify(E.draft));
    toast(ok ? '地图已保存' : '保存失败：浏览器禁用了本地存储');
    return ok;
  };

  E.load = function (silent) {
    var raw = RL.Storage.get('editor:map');
    if (raw === null || raw === undefined) {
      if (!silent) toast('还没有保存过地图');
      return false;
    }
    var obj = raw;
    if (typeof raw === 'string') {
      try { obj = JSON.parse(raw); }
      catch (e) { if (!silent) toast('存档解析失败'); return false; }
    }
    var draft = sanitize(obj);
    E.draft = draft;
    ensureOverride();
    E.selected = null;
    E.history.length = 0;
    /* 从 floor 反推尺寸档位 */
    E._sizeKey = guessSize(draft.floor.w, draft.floor.d);
    var sel = $('sel-ed-size');
    if (sel) sel.value = E._sizeKey;
    reloadWorld();
    refreshAll();
    if (!silent) toast('地图已读取');
    return true;
  };

  function guessSize(w, d) {
    var keys = ['s', 'm', 'l'];
    for (var i = 0; i < keys.length; i++) {
      if (Math.abs(SIZES[keys[i]].w - w) < 1.5 && Math.abs(SIZES[keys[i]].d - d) < 1.5) return keys[i];
    }
    return '';
  }

  E.clear = function () {
    if (!E.draft) return;
    pushHistory();
    E.draft.props.length = 0;
    E.selected = null;
    afterEdit(true);
    toast('已清空，起点和终点还在');
  };

  /** 随机生成一张"大致能走"的地图。
   *  只做拒绝采样，不保证一定通过校验 —— 剩下的交给问题列表告诉学生哪里不行。 */
  E.random = function () {
    if (!E.draft) return;
    pushHistory();
    var b = E.draft.bounds;
    var sp = E.draft.spawn, gl = E.draft.goal;
    /* 随机地图的候选池：基础件权重高（保证有点障碍感），其余分类随机掺一些，
     * 这样「随机」按钮也能产出军事基地 / 家具摆设这种风格化的图。 */
    var pool = ['box', 'box', 'box', 'wall', 'wall', 'pallet', 'cone', 'cone', 'pillar', 'cyl'];
    var extra = ['sandbag', 'barrier', 'ammocrate', 'wirefence', 'watchtower', 'fueldrum',
      'table', 'chair', 'sofa', 'bookshelf', 'bed', 'wardrobe',
      'fridge', 'washer', 'stool', 'plant', 'trash', 'vending'];
    for (var ei = 0; ei < extra.length; ei++) {
      if (!KINDS[extra[ei]]) continue;
      if (Math.random() < 0.45) pool.push(extra[ei]);
    }
    var props = [];
    var target = 10 + Math.floor(Math.random() * 6);
    var tries = 0;

    while (props.length < target && tries < 400) {
      tries++;
      var kind = pool[Math.floor(Math.random() * pool.length)];
      var x = b.minX + 0.7 + Math.random() * (b.maxX - b.minX - 1.4);
      var z = b.minZ + 0.7 + Math.random() * (b.maxZ - b.minZ - 1.4);
      x = Math.round(x * 2) / 2;
      z = Math.round(z * 2) / 2;

      /* 起点周围至少 1.2m、终点周围至少 1.0m 留空 */
      var ds = Math.sqrt((x - sp.x) * (x - sp.x) + (z - sp.z) * (z - sp.z));
      if (ds < 1.2) continue;
      var dg = Math.sqrt((x - gl.x) * (x - gl.x) + (z - gl.z) * (z - gl.z));
      if (dg < 1.0 + (gl.r || 0.7)) continue;

      var p = makeProp(kind, x, z, null);
      if (kind === 'wall') {
        p.w = 2.0 + Math.floor(Math.random() * 3) * 0.5;
        if (Math.random() < 0.5) p.rot = PI / 2;
      } else if (kind === 'box') {
        p.w = 0.8 + Math.floor(Math.random() * 3) * 0.4;
        p.d = 0.8 + Math.floor(Math.random() * 3) * 0.4;
        p.rot = Math.round((Math.random() - 0.5) * 2 * 4) / 8;
      }
      fitProp(p);

      /* 跟已有物件至少留 1.0m 净空，避免一堆相交的红字 */
      var ok = true;
      for (var i = 0; i < props.length; i++) {
        var q = props[i];
        var far = Math.sqrt((p.x - q.x) * (p.x - q.x) + (p.z - q.z) * (p.z - q.z));
        var need = 0.9;
        if (isBoxKind(p.kind)) need += Math.max(p.w, p.d) / 2;
        else need += p.r;
        if (isBoxKind(q.kind)) need += Math.max(q.w, q.d) / 2;
        else need += q.r;
        if (far < need) { ok = false; break; }
      }
      if (!ok) continue;
      props.push(p);
    }

    E.draft.props = props;
    E.selected = null;
    afterEdit(true);
    toast('随机生成了 ' + props.length + ' 件障碍，看看问题提示');
  };

  E.undo = function () {
    if (!E.history.length) { toast('没有可撤销的操作'); return; }
    try {
      E.draft.props = JSON.parse(E.history.pop());
    } catch (e) { return; }
    E.selected = null;
    afterEdit(true);
  };

  E.exportMap = function () {
    if (!E.draft) return '';
    var txt = JSON.stringify(E.draft);
    var got = global.prompt('复制下面这串 JSON 发给同学：', txt);
    if (got === null) return txt;
    return txt;
  };

  E.importMap = function () {
    var txt = global.prompt('粘贴同学给你的地图 JSON：', '');
    if (txt === null || !txt) return false;
    var obj = null;
    try { obj = JSON.parse(txt); }
    catch (e) { toast('JSON 解析失败'); return false; }
    if (!obj || typeof obj !== 'object') { toast('这不是一张地图'); return false; }
    pushHistory();
    E.draft = sanitize(obj);
    ensureOverride();
    E.selected = null;
    E._sizeKey = guessSize(E.draft.floor.w, E.draft.floor.d);
    reloadWorld();
    refreshAll();
    toast('地图已导入');
    return true;
  };

  /* 编辑 / 试玩 切换 */
  E.setMode = function (editing) {
    E.isEditing = !!editing;
    var app = RL.App;
    if (!E.isEditing) {
      E.drag = null;
      /* 复位到新地图的出生点，但不自动开跑 ——
       * 学生应该先看一眼图，再自己按运行（或者直接改控制器参数） */
      if (app && app.reset) app.reset();
      E._syncCursor();
      toast('试玩模式：点「运行」让机器人走一遍');
    } else {
      if (app && app.pause) app.pause();
    }
    renderModeButtons();
    renderHint();
    E._syncCursor();
  };

  /* =============================================================
   *  初始化
   * ============================================================= */

  /* 调色板 = 选项卡（分类）+ 物件网格 + 工具网格。
   * 选项卡只切换"显示哪一类物件"，工具区（选择/起点/终点/删除）常驻显示。 */
  E._buildPalette = function () {
    var tabWrap = $('ed-tabs');
    var palWrap = $('ed-palette');
    var toolWrap = $('ed-tools');
    if (tabWrap) tabWrap.innerHTML = '';
    if (palWrap) palWrap.innerHTML = '';
    if (toolWrap) toolWrap.innerHTML = '';

    /* 图标分两种：物件用「实心小方块/小圆点 + 该物件自己的颜色」，
     * 工具用文字符号。这样 24 种物件不用读文字也能一眼区分（木色=家具、
     * 军绿=军事、浅灰=家电…），也顺便把配色在面板上先露一眼。 */
    function chip(parent, key, label, icon, color, shape) {
      var b = global.document.createElement('button');
      b.className = 'ed-chip';
      b.setAttribute('data-tool', key);
      b.type = 'button';
      b.title = label;
      var i = global.document.createElement('span');
      i.className = 'ed-chip-ico' + (color ? ' ed-swatch' : '');
      if (color) {
        i.style.background = color;
        if (shape === 'cyl') i.style.borderRadius = '50%';
      } else {
        i.textContent = icon;
      }
      var t = global.document.createElement('span');
      t.className = 'ed-chip-txt';
      t.textContent = label;
      b.appendChild(i);
      b.appendChild(t);
      b.addEventListener('click', function () { E.selectKind(key); });
      parent.appendChild(b);
      return b;
    }

    /* 选项卡 */
    if (tabWrap) {
      for (var c = 0; c < KIND_CATS.length; c++) {
        (function (cat) {
          var tb = global.document.createElement('button');
          tb.className = 'ed-tab';
          tb.type = 'button';
          tb.setAttribute('data-cat', cat.key);
          tb.textContent = (cat.icon ? cat.icon + ' ' : '') + cat.name;
          tb.addEventListener('click', function () { E.setTab(cat.key); });
          tabWrap.appendChild(tb);
        }(KIND_CATS[c]));
      }
    }

    /* 物件网格：只渲染当前分类 */
    var cat = currentCat();
    if (palWrap && cat) {
      for (var i = 0; i < cat.kinds.length; i++) {
        var k = cat.kinds[i];
        chip(palWrap, k, KINDS[k].name, '■', KINDS[k].color, KINDS[k].box ? 'box' : 'cyl');
      }
    }

    /* 工具：常驻 */
    if (toolWrap) {
      for (var t = 0; t < TOOL_ORDER.length; t++) {
        var key = TOOL_ORDER[t];
        chip(toolWrap, key, TOOLS[key].name, TOOLS[key].icon);
      }
    }

    renderTabs();
    renderChips();
  };

  /** 当前选项卡对应的分类对象 */
  function currentCat() {
    var i;
    for (i = 0; i < KIND_CATS.length; i++) {
      if (KIND_CATS[i].key === E.tab) return KIND_CATS[i];
    }
    return KIND_CATS[0] || null;
  }

  /** 切换选项卡。若当前工具不属于新分类，就把工具退回「选择」，
   *  避免出现"面板上没高亮任何东西"的尴尬状态。 */
  E.setTab = function (key) {
    if (E.tab === key) return;
    E.tab = key;
    var cat = currentCat();
    if (cat && KINDS[E.tool] && cat.kinds.indexOf(E.tool) < 0) {
      E.tool = 'select';
      E.drag = null;
      E._syncCursor();
      renderHint();
    }
    E._buildPalette();
    renderProps();
  };

  function renderTabs() {
    var wrap = $('ed-tabs');
    if (!wrap) return;
    var tabs = wrap.querySelectorAll('.ed-tab');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-cat') === E.tab);
    }
  }

  E._bindDom = function () {
    var cv = $('scene');
    if (cv) {
      cv.addEventListener('pointerdown', onPointerDown);
      cv.addEventListener('pointermove', onPointerMove);
      cv.addEventListener('pointerup', onPointerUp);
      cv.addEventListener('pointercancel', onPointerCancel);
      cv.addEventListener('pointerleave', onPointerCancel);
    }

    global.addEventListener('keydown', onKeyDown);

    var b;
    b = $('btn-ed-edit');
    if (b) b.addEventListener('click', function () { E.setMode(true); });
    b = $('btn-ed-play');
    if (b) b.addEventListener('click', function () { E.setMode(false); });

    var sel = $('sel-ed-snap');
    if (sel) sel.addEventListener('change', function () { E.setSnap(sel.value); });

    var sz = $('sel-ed-size');
    if (sz) sz.addEventListener('change', function () { E.setSize(sz.value); });

    b = $('btn-ed-undo');
    if (b) b.addEventListener('click', function () { E.undo(); });
    b = $('btn-ed-clear');
    if (b) b.addEventListener('click', function () { E.clear(); });
    b = $('btn-ed-random');
    if (b) b.addEventListener('click', function () { E.random(); });
    b = $('btn-ed-save');
    if (b) b.addEventListener('click', function () { E.save(); });
    b = $('btn-ed-load');
    if (b) b.addEventListener('click', function () { E.load(); });
    b = $('btn-ed-export');
    if (b) b.addEventListener('click', function () { E.exportMap(); });
    b = $('btn-ed-import');
    if (b) b.addEventListener('click', function () { E.importMap(); });
  };

  E.init = function (app) {
    E.app = app || RL.App;
    /* 主循环会检查 App.editor 来屏蔽拖拽平移和 r/c/空格热键 */
    if (E.app) E.app.editor = E;

    /* 说明：App.isEditing() 在 main.js 里实现，且已同时兼容
     * 「布尔属性」与「返回布尔的函数」两种写法，这里不再覆盖它。
     * 编辑态的唯一真相就是 E.isEditing 这个布尔标志。 */
    if (!E.draft) {
      /* 有存档就先读出来，没有就用默认模板深拷贝一份。
       * 这一步必须在任何 world.build 之前完成，否则第一次进关卡会先闪一下默认图。 */
      var raw = RL.Storage.get('editor:map');
      var obj = raw;
      if (typeof raw === 'string') {
        try { obj = JSON.parse(raw); } catch (e) { obj = null; }
      }
      E.draft = obj ? sanitize(obj) : defaultDraft();
      E._sizeKey = guessSize(E.draft.floor.w, E.draft.floor.d) || 'm';
    }
    ensureOverride();

    E._buildPalette();
    E._bindDom();

    E.selectKind('select');
    renderProblems();
    renderProps();

    /* 开局就在第 7 关时（可能从 URL / 存档恢复）也要把面板打开 */
    if (E.app && E.app.state && E.app.state.levelId === 'editor') {
      E.onLevel('editor');
    } else {
      var panel = $('panel-editor');
      if (panel) panel.hidden = true;
      E.isEditing = false;
    }
  };

  E.onLevel = function (id) {
    E.levelId = id;
    E.selected = null;
    E.drag = null;
    E.history.length = 0;

    var panel = $('panel-editor');
    if (panel) panel.hidden = (id !== 'editor');

    if (id !== 'editor') {
      E.isEditing = false;
      E._syncCursor();
      return;
    }

    /* 进关卡默认就是编辑模式：先别让机器人乱跑，学生要先画图 */
    E.isEditing = true;
    if (E.app && E.app.pause) E.app.pause();
    ensureOverride();
    reloadWorld();
    if (E.app && E.app.reset) E.app.reset({ keepBrain: true, silent: true });

    refreshAll();
    E._syncCursor();

    /* 面板能不能看见比"存不存在"更重要：任务面板很长，如果滚动位置
     * 停在下面，学生进关后一个按钮都摸不到。进关时把左栏拉回顶部
     * （CSS 已用 order:-1 把编辑器面板排在最前）。 */
    var left = $('left');
    if (left && left.scrollTop) left.scrollTop = 0;
  };

})(typeof window !== 'undefined' ? window : this);
