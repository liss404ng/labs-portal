/* ============================================================================
 * 互动组件 · widgets.js
 *
 * 五个组件共用下面这套小工具。约定：
 *   · 每个组件自己建 DOM，HTML 里只留 <div class="w" data-widget="id"></div>
 *   · 读数条 .w-foot 是灵魂 —— 学生改一个量，得立刻看见数字变
 *   · 所有数字从 APPD（js/data.js）读，不许在本文件里写死秒数
 *   · 不用 requestAnimationFrame 循环：课件翻页时一堆画布空转只会拖慢投影机，
 *     所有重绘都由输入事件或 'slide' 事件触发
 * ========================================================================== */
(function (root) {
  'use strict';

  var APPD = root.APPD || {};
  var D = document;

  var MONO = '"Cascadia Mono", Consolas, monospace';

  /* 色板与 css/deck.css 的 :root 一一对应，不临时新增颜色 */
  var COL = {
    ink: '#eef4f6', ink2: '#c3d0d6', ink3: '#93a5ad',
    amber: '#e9b64f', amber2: '#f6cd77',
    green: '#85c98d', red: '#e5715a', blue: '#7cb6d2',
    line: '#2f4048', line2: '#43585f',
    panel2: '#1b252c', panel3: '#22303a', sea: '#081318'
  };

  /* ------------------------------------------------------------ 小工具 */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /* 三段式外壳：标题栏 / 正文 / 读数条。缺读数条，组件就不像仪表像贴图。 */
  function shell(host, title, en, body, foot) {
    host.innerHTML =
      '<div class="w-head"><b>' + title + '</b><span class="grow"></span><span>' + en + '</span></div>' +
      '<div class="w-body">' + body + '</div>' +
      (foot ? '<div class="w-foot">' + foot + '</div>' : '');
  }

  /* 按 DPR 缩放并清屏。dpr 上限 2 —— 教室投影仪上 3 倍没意义。 */
  function setup(cv) {
    var dpr = Math.min(2, root.devicePixelRatio || 1);
    var w = Math.max(40, cv.clientWidth || 320);
    var h = Math.max(30, cv.clientHeight || 150);
    var W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    var ctx = cv.getContext('2d');
    if (ctx && ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (ctx) ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }

  function txt(ctx, s, x, y, o) {
    o = o || {};
    ctx.save();
    ctx.font = (o.size || 12) + 'px ' + MONO;
    ctx.fillStyle = o.color || COL.ink3;
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = o.base || 'alphabetic';
    ctx.fillText(s, x, y);
    ctx.restore();
  }

  function box(ctx, x, y, w, h, color, lw) {
    ctx.save();
    ctx.strokeStyle = color || COL.line2;
    ctx.lineWidth = lw || 1;
    ctx.strokeRect(x + .5, y + .5, w, h);   /* +.5 让 1px 线落在像素中心，不糊 */
    ctx.restore();
  }

  function fill(ctx, x, y, w, h, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  function arrow(ctx, x1, y1, x2, y2, color) {
    ctx.save();
    ctx.strokeStyle = color || COL.line2;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    var a = Math.atan2(y2 - y1, x2 - x1);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - Math.cos(a - .45) * 5, y2 - Math.sin(a - .45) * 5);
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - Math.cos(a + .45) * 5, y2 - Math.sin(a + .45) * 5);
    ctx.stroke();
    ctx.restore();
  }

  /* 指针坐标必须减 rect —— 只减一处、别处不减，会出现「落点对了但悬停偏」。 */
  function localPt(el, e) {
    var r = el.getBoundingClientRect();
    return { x: (e.clientX || 0) - r.left, y: (e.clientY || 0) - r.top };
  }

  /* ------------------------------------------------------ 组件注册表 */
  var WIDGETS = [];
  var REDRAWS = [];

  function widget(id, factory) { WIDGETS.push({ id: id, factory: factory }); }

  /* 画布类组件登记一个重绘函数，翻到本页时补画一次 */
  function onSlide(draw) { REDRAWS.push(draw); }

  function boot() {
    WIDGETS.forEach(function (w) {
      var hosts = D.querySelectorAll('[data-widget="' + w.id + '"]');
      Array.prototype.forEach.call(hosts, function (host) {
        try { w.factory(host); } catch (e) {
          host.innerHTML = '<div class="w-head"><b>组件没起来</b></div>' +
            '<div class="w-body"><pre>' + (e && e.message) + '</pre></div>';
        }
      });
    });

    D.addEventListener('slide', function () {
      REDRAWS.forEach(function (fn) {
        try { fn(); } catch (e) { /* 单页组件崩了不拖累整本课件 */ }
      });
    });
  }

  /* ==========================================================================
   * 组件一 · 流程图 w-flow
   * 点任意一个框，右下读数条说明这一步在实验室里对应什么。
   * ======================================================================== */
  /* 注解里的秒数一律从 APPD.rules 拼出来：课件改了数字，注解跟着变，
     不会出现「幻灯片说 8 秒、注解还是 8 秒」的半新半旧。 */
  var R = APPD.rules || {};
  var FLOW = [
    { id: 'start', k: 'start', label: '开始', note: '甲板上的四架飞机，就是四个待办。' },
    { id: 'fuel', k: 'step', label: '加油', note: '停在加油位 F，' + R.fuelTime + ' 秒把油加满到 ' + ((APPD.need || {}).fuel || 100) + '%。' },
    { id: 'arm', k: 'step', label: '挂弹', note: '停在挂弹位 W，' + R.armTime + ' 秒挂满 ' + ((APPD.need || {}).ord || 2) + ' 枚。' },
    { id: 'taxi', k: 'step', label: '滑行到弹射位', note: '沿滑行道开到弹射位，速度 ' + R.taxiSpeed + ' m/s。' },
    { id: 'check', k: 'if', label: '三关都过了吗', note: '燃油满、挂弹足、尾流区没人 —— 有一条不满足就不能放飞。' },
    { id: 'go', k: 'step', label: '放飞', note: '弹射 ' + R.launchTime + ' 秒，飞机升空。' },
    { id: 'end', k: 'end', label: '结束', note: '四架都升空，这一轮算法跑完了。' }
  ];

  widget('flow', function (host) {
    shell(host, '一架飞机的算法', 'FLOWCHART',
      '<div class="cv-wrap" id="flow-wrap"><canvas id="flow-cv"></canvas></div>',
      '<span class="cut">点击流程图里的任意一个框 <b id="flow-hl">开始</b></span>' +
      '<span id="flow-note" style="flex:1 1 100%">甲板上的四架飞机，就是四个待办。</span>');

    var cv = host.querySelector('#flow-cv');
    var noteEl = host.querySelector('#flow-note');
    var hlEl = host.querySelector('#flow-hl');
    var picked = 'start';
    var hit = [];

    function draw() {
      if (!cv) return;
      var r = setup(cv);
      var ctx = r.ctx, w = r.w, h = r.h;
      if (!ctx) return;

      hit = [];
      var gap = 6;
      /* 框高按可用高度均分，但封顶 54：容器再高也不把框拉成大方块，
         多出来的高度上下平分，整串流程在面板里居中。 */
      var rowH = (h - 20 - gap * (FLOW.length - 1)) / FLOW.length;
      rowH = Math.max(22, Math.min(54, rowH));
      var stackH = rowH * FLOW.length + gap * (FLOW.length - 1);
      var top = Math.max(10, (h - stackH) / 2);
      var bw = Math.min(w - 60, 210);
      var bx = (w - bw) / 2;

      FLOW.forEach(function (f, i) {
        var y = top + i * (rowH + gap);
        var on = f.id === picked;
        var isIf = f.k === 'if';
        var edge = isIf ? COL.amber : (f.k === 'start' || f.k === 'end' ? COL.line2 : COL.line2);

        fill(ctx, bx, y, bw, rowH, on ? COL.panel3 : COL.panel2);
        box(ctx, bx, y, bw, rowH, on ? COL.amber2 : edge, on ? 1.6 : 1);

        var col = on ? COL.amber2 : (f.k === 'start' || f.k === 'end' ? COL.ink3 : COL.ink2);
        txt(ctx, f.label, w / 2, y + rowH / 2 + 4, { size: 12, color: col, align: 'center' });

        if (i < FLOW.length - 1) {
          arrow(ctx, w / 2, y + rowH, w / 2, y + rowH + gap, COL.line2);
        }
        hit.push({ id: f.id, x: bx, y: y, w: bw, h: rowH });
      });
    }

    function pick(id) {
      picked = id;
      var f = null;
      for (var i = 0; i < FLOW.length; i++) if (FLOW[i].id === id) f = FLOW[i];
      if (f) {
        if (hlEl) hlEl.textContent = f.label;
        if (noteEl) noteEl.textContent = f.note;
      }
      draw();
    }

    if (cv) {
      cv.addEventListener('pointerdown', function (e) {
        var p = localPt(cv, e);
        for (var i = 0; i < hit.length; i++) {
          var b = hit[i];
          if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) { pick(b.id); return; }
        }
      });
    }

    draw();
    onSlide(draw);
    host.__pick = pick;
  });

  /* ==========================================================================
   * 组件二 · 顺序排序 w-sort
   * 四个步骤乱序摆着，按正确先后点一遍。点错立刻标红并说明。
   * ======================================================================== */
  widget('sort', function (host) {
    var steps = APPD.stepOrder || ['加油', '挂弹', '滑行到弹射位', '放飞'];
    var shown = ['挂弹', '放飞', '加油', '滑行到弹射位'];   /* 固定乱序，测试可复现 */
    var put = [];
    var wrong = 0;

    shell(host, '把四步排好', 'ORDER',
      '<div id="sort-src" class="btn-row"></div>' +
      '<div class="seq tight sort-out-box" id="sort-out"></div>' +
      '<div class="btn-row"><button class="btn" id="sort-reset" type="button">重来</button></div>',
      '<span class="cut">已排 <b id="sort-n">0</b> / 4</span>' +
      '<span id="sort-msg" style="flex:1 1 100%">从「第一步」点起。</span>');

    var srcEl = host.querySelector('#sort-src');
    var outEl = host.querySelector('#sort-out');
    var nEl = host.querySelector('#sort-n');
    var msgEl = host.querySelector('#sort-msg');

    function say(s, cls) {
      if (!msgEl) return;
      msgEl.textContent = s;
      msgEl.style.color = cls || COL.ink2;
    }

    function renderSrc() {
      if (!srcEl) return;
      srcEl.innerHTML = '';
      shown.forEach(function (s) {
        if (put.indexOf(s) >= 0) return;
        var b = D.createElement('button');
        b.setAttribute('class', 'btn');
        b.setAttribute('type', 'button');
        b.textContent = s;
        b.addEventListener('click', function () { tap(s); });
        srcEl.appendChild(b);
      });
      if (!srcEl.children.length) srcEl.textContent = '四步都排完了。';
    }

    function renderOut() {
      if (!outEl) return;
      outEl.innerHTML = '';
      if (!put.length) {
        outEl.textContent = '（还没有排任何一步）';
        return;
      }
      put.forEach(function (s, i) {
        var d = D.createElement('span');
        var ok = steps.indexOf(s) === i;
        d.setAttribute('class', 's');
        d.textContent = pad2(i + 1) + ' ' + s;
        if (!ok) d.style.borderColor = COL.red;
        outEl.appendChild(d);
      });
    }

    function tap(s) {
      var want = steps[put.length];
      if (s !== want) {
        /* 点错不占位：把错的也算进「已排 N / 4」，学生会以为那一步已经排好了。
           这里只累计错误次数并说明，位置留空等他点对。 */
        wrong++;
        say('「' + s + '」放早了 —— 第 ' + (put.length + 1) + ' 步应该是「' + want + '」。点「重来」再试。', COL.red);
        return;
      }
      put.push(s);
      if (put.length === steps.length) {
        say('排对了：' + steps.join(' → ') + '。这就是一架飞机的顺序结构。', COL.green);
      } else {
        say('对，第 ' + put.length + ' 步是「' + s + '」。接着点。', COL.green);
      }
      renderSrc();
      renderOut();
      if (nEl) nEl.textContent = String(put.length);
    }

    function reset() {
      put = [];
      wrong = 0;
      if (nEl) nEl.textContent = '0';
      say('从「第一步」点起。');
      renderSrc();
      renderOut();
    }

    var rb = host.querySelector('#sort-reset');
    if (rb) rb.addEventListener('click', reset);

    reset();
    host.__tap = tap;
    host.__reset = reset;
    host.__state = function () { return { put: put.slice(), wrong: wrong }; };
  });

  /* ==========================================================================
   * 组件三 · 三道闸门 w-gate
   * 三个开关拨到满足/不满足，点「试放飞」。读数条说明卡在第几条。
   * 教学点：条件是从上往下一条条查的，第一条不满足就停 —— 不再往下看。
   * ======================================================================== */
  widget('gate', function (host) {
    var gates = APPD.gates || [];
    var on = { fuel: true, ord: false, blast: true };   /* blast=true 表示「区里有人」，是不满足 */

    function body() {
      return '<div class="btn-row" id="gate-row"></div>' +
        '<div class="btn-row"><button class="btn on" id="gate-try" type="button">试放飞</button>' +
        '<button class="btn" id="gate-all" type="button">全部拨到满足</button></div>' +
        '<div class="gate-scan" id="gate-scan"></div>';
    }

    shell(host, '放飞前的三道关', 'IF / THEN', body(),
      '<span class="cut">结论 <b id="gate-ans">还没试</b></span>' +
      '<span id="gate-why" style="flex:1 1 100%">把三个开关拨一拨，再点「试放飞」。</span>');

    var rowEl = host.querySelector('#gate-row');
    var ansEl = host.querySelector('#gate-ans');
    var whyEl = host.querySelector('#gate-why');
    var scanEl = host.querySelector('#gate-scan');

    /* 逐条检查的「检查单」：哪几条真的看过、卡在哪一条、后面几条根本没走到。
       空着的时候给一行占位说明，学生先看有没有东西可看。 */
    function renderScan(last) {
      if (!scanEl) return;
      scanEl.innerHTML = '';
      if (!last) {
        scanEl.textContent = '还没检查过。点「试放飞」，这里会一条一条记下检查结果。';
        return;
      }
      gates.forEach(function (g, i) {
        var listed = i < last.looked;                       /* 真的检查到这一条了吗 */
        var okNow = g.key === 'blast' ? !on[g.key] : on[g.key];
        /* 卡住的是「检查到的最后一条」：last.looked 是序号（1 起），比成布尔再减 1 会恒为 0 */
        var stuck = last.looked - 1 === i && !last.ok;
        var row = D.createElement('div');
        row.setAttribute('class', 'scan-row' +
          (stuck ? ' stuck' : '') + (listed ? '' : ' skipped'));
        var no = D.createElement('b');
        no.textContent = '第 ' + (i + 1) + ' 条';
        var nm = D.createElement('span');
        nm.textContent = g.label;
        var st = D.createElement('em');
        if (!listed) st.textContent = '没检查到';
        else if (stuck) st.textContent = '不满足 · 卡在这里';
        else if (okNow) st.textContent = '满足';
        else st.textContent = '不满足';
        row.appendChild(no); row.appendChild(nm); row.appendChild(st);
        scanEl.appendChild(row);
      });
    }

    function renderRow() {
      if (!rowEl) return;
      rowEl.innerHTML = '';
      gates.forEach(function (g) {
        var b = D.createElement('button');
        b.setAttribute('class', 'btn' + (on[g.key] ? ' on' : ''));
        b.setAttribute('type', 'button');
        b.setAttribute('data-k', g.key);
        b.textContent = g.label + (on[g.key] ? ' · 满足' : ' · 不满足');
        b.addEventListener('click', function () {
          on[g.key] = !on[g.key];
          renderRow();
        });
        rowEl.appendChild(b);
      });
    }

    /* 与内核 canLaunch() 同序：先燃油，再挂弹，最后尾流 */
    function check() {
      var looked = 0;
      for (var i = 0; i < gates.length; i++) {
        var g = gates[i];
        looked++;
        var ok = g.key === 'blast' ? !on[g.key] : on[g.key];
        if (!ok) return { ok: false, at: g, looked: looked };
      }
      return { ok: true, at: null, looked: looked };
    }

    function tryGo() {
      var r = check();
      if (ansEl) ansEl.textContent = r.ok ? '允许升空' : '拒绝';
      if (ansEl) ansEl.style.color = r.ok ? COL.green : COL.red;
      if (whyEl) {
        whyEl.textContent = r.ok
          ? '三条都满足，才走到「放飞」。检查了 ' + r.looked + ' 条。'
          : '卡在第 ' + r.looked + ' 条『' + r.at.label + '』：' + r.at.hint +
            '。后面 ' + (gates.length - r.looked) + ' 条根本没查 —— 因为已经不用放行了。';
        whyEl.style.color = r.ok ? COL.green : COL.red;
      }
      renderScan(r);
    }

    var tb = host.querySelector('#gate-try');
    if (tb) tb.addEventListener('click', tryGo);

    var ab = host.querySelector('#gate-all');
    if (ab) ab.addEventListener('click', function () {
      on = { fuel: true, ord: true, blast: false };
      renderRow();
      if (whyEl) { whyEl.textContent = '三条都拨到满足了，点「试放飞」看看。'; whyEl.style.color = COL.ink2; }
      renderScan(null);
    });

    renderRow();
    /* 开局先跑一次检查：否则右侧是一整块空框，学生不知道该干什么。
       初始状态正好是「第 2 条不满足」，一上来就能看见逐条检查的效果。 */
    tryGo();
    host.__state = function () { return { on: { fuel: on.fuel, ord: on.ord, blast: on.blast } }; };
    host.__check = check;
    host.__tryGo = tryGo;
  });

  /* ==========================================================================
   * 组件四 · 循环计数 w-loop
   * 拖滑杆改飞机数，柱状图与总时长跟着变；「记下这一次」进对比表。
   * ======================================================================== */
  widget('loop', function (host) {
    var per = (APPD.rules ? (APPD.rules.fuelTime + APPD.rules.armTime) : 14);   /* 一架的整备秒数 */
    var n = APPD.fleet || 4;

    shell(host, '整备几架，就要重复几遍', 'LOOP',
      '<div class="w-lab"><span>飞机数</span>' +
      '<input type="range" id="loop-n" min="1" max="8" step="1" value="' + n + '">' +
      '<b id="loop-v">' + n + ' 架</b></div>' +
      '<div class="cv-wrap" style="height:150px"><canvas id="loop-cv"></canvas></div>' +
      '<div data-k="rec"></div>',
      '<span class="cut">一架整备 <b id="loop-per">' + per + '</b> 秒</span>' +
      '<span class="cut">合计 <b id="loop-sum">' + (per * n) + '</b> 秒</span>' +
      '<span class="cut">= <b id="loop-clk">' + (APPD.clock ? APPD.clock(per * n) : '') + '</b></span>' +
      '<span class="cut" style="flex:1 1 100%">同一套步骤重复 n 次，总时长就是 n 倍 —— 这就是循环。</span>');

    var cv = host.querySelector('#loop-cv');
    var rng = host.querySelector('#loop-n');
    var vEl = host.querySelector('#loop-v');
    var sumEl = host.querySelector('#loop-sum');
    var clkEl = host.querySelector('#loop-clk');
    var recEl = host.querySelector('[data-k="rec"]');
    var rows = [];

    function renderRec() {
      if (!recEl) return;
      if (!rows.length) {
        recEl.innerHTML = '<div class="wr-empty">还没有记录 —— 拖一个数，点「记下这一次」。</div>';
        return;
      }
      recEl.innerHTML =
        '<div class="wr-row wr-h"><b>#</b><span>架数</span><span>整备总时长</span></div>' +
        rows.map(function (r, i) {
          return '<div class="wr-row"><b>' + pad2(i + 1) + '</b><span>' + r[0] + ' 架</span><span>' + r[1] + ' 秒</span></div>';
        }).join('');
    }

    function draw() {
      if (!cv) return;
      var r = setup(cv);
      var ctx = r.ctx, w = r.w, h = r.h;
      if (!ctx) return;

      var base = h - 26;
      var top = 14;
      var maxN = 8;
      var bw = Math.max(8, (w - 34) / maxN - 6);

      for (var i = 1; i <= maxN; i++) {
        var x = 17 + (i - 1) * (bw + 6);
        var hh = (base - top) * (i / maxN) * (i <= n ? 1 : 0.16);
        var on = i <= n;
        fill(ctx, x, base - hh, bw, hh, on ? COL.panel3 : COL.panel2);
        box(ctx, x, base - hh, bw, hh, on ? COL.amber : COL.line, 1);
        txt(ctx, String(i), x + bw / 2, base + 13, { size: 10, color: on ? COL.ink2 : COL.ink3, align: 'center' });
      }
      txt(ctx, '每根柱子 = 一架飞机，整备 ' + per + ' 秒', 8, 11, { size: 11, color: COL.ink3 });
      txt(ctx, '共 ' + n + ' 架 = ' + (per * n) + ' 秒', w - 8, 11, { size: 11, color: COL.amber2, align: 'right' });
    }

    function sync() {
      if (vEl) vEl.textContent = n + ' 架';
      if (sumEl) sumEl.textContent = String(per * n);
      if (clkEl) clkEl.textContent = APPD.clock ? APPD.clock(per * n) : '';
      draw();
    }

    if (rng) {
      rng.addEventListener('input', function (e) {
        n = parseInt((e && e.target && e.target.value) || rng.value, 10) || 1;
        sync();
      });
      rng.addEventListener('change', function () {
        n = parseInt(rng.value, 10) || 1;
        sync();
      });
    }

    var addBtn = D.createElement('button');
    addBtn.setAttribute('class', 'btn');
    addBtn.setAttribute('type', 'button');
    addBtn.textContent = '记下这一次';
    addBtn.addEventListener('click', function () {
      rows.push([n, per * n]);
      if (rows.length > 6) rows.shift();
      renderRec();
    });

    var foot = host.querySelector('.w-foot');
    if (foot) {
      var holder = D.createElement('span');
      holder.setAttribute('style', 'flex:1 1 100%');
      holder.appendChild(addBtn);
      foot.appendChild(holder);
    }

    renderRec();
    sync();
    onSlide(draw);

    host.__set = function (k) {
      n = clamp(parseInt(k, 10) || 1, 1, 8);
      if (rng) rng.value = String(n);
      sync();
    };
    host.__add = function () {
      rows.push([n, per * n]);
      if (rows.length > 6) rows.shift();
      renderRec();
    };
    host.__state = function () { return { n: n, per: per, total: per * n, rows: rows.length }; };
  });

  /* ==========================================================================
   * 组件五 · 辨认三结构 w-judge
   * 三段真实规则，各选一个结构。选错不罚，选完就给理由。
   * ======================================================================== */
  widget('judge', function (host) {
    var items = APPD.judge || [];
    var name = APPD.structName || { seq: '顺序', if: '分支', loop: '循环' };
    var done = {};
    var right = 0;

    var body = items.map(function (it) {
      return '<div class="judge-item" data-id="' + it.id + '">' +
        '<div class="code">' + it.code + '</div>' +
        '<div class="btn-row">' +
          '<button class="btn" type="button" data-pick="seq">顺序</button>' +
          '<button class="btn" type="button" data-pick="if">分支</button>' +
          '<button class="btn" type="button" data-pick="loop">循环</button>' +
        '</div>' +
        '<div class="why" hidden></div>' +
      '</div>';
    }).join('');

    shell(host, '这三段各是什么结构', 'SEQUENCE · IF · LOOP', body,
      '<span class="cut">已判断 <b id="judge-n">0</b> / ' + items.length + '</span>' +
      '<span id="judge-msg" style="flex:1 1 100%">每条选一个结构，选完会告诉你为什么。</span>');

    var nEl = host.querySelector('#judge-n');
    var msgEl = host.querySelector('#judge-msg');

    function pick(id, key) {
      var it = null;
      for (var i = 0; i < items.length; i++) if (items[i].id === id) it = items[i];
      if (!it) return;

      var cardEl = null;
      var cards = host.querySelectorAll('.judge-item');
      for (var c = 0; c < cards.length; c++) {
        if (cards[c].getAttribute('data-id') === id) cardEl = cards[c];
      }
      if (!cardEl) return;

      var ok = it.answer === key;
      if (!done[id]) { done[id] = true; }
      if (ok) {
        var wasRight = cardEl.getAttribute('data-ok') === '1';
        if (!wasRight) right++;
        cardEl.setAttribute('data-ok', '1');
      }
      cardEl.setAttribute('class', 'judge-item ' + (ok ? 'done-ok' : 'done-bad'));

      var why = cardEl.querySelector('.why');
      if (why) {
        why.hidden = false;
        why.textContent = (ok ? '对。' : '再想想：这是 ' + name[it.answer] + '。') + ' ' + it.why;
      }

      var cnt = 0;
      for (var k in done) if (done.hasOwnProperty(k)) cnt++;
      if (nEl) nEl.textContent = String(cnt);
      if (msgEl) {
        if (cnt === items.length && right === items.length) {
          msgEl.textContent = '三条都对了。甲板上这三种结构每天都在用。';
          msgEl.style.color = COL.green;
        } else if (cnt === items.length) {
          msgEl.textContent = '都判断过了，有 ' + (items.length - right) + ' 条看错 —— 看看理由再点一次。';
          msgEl.style.color = COL.amber;
        } else {
          msgEl.textContent = '还差 ' + (items.length - cnt) + ' 条。';
          msgEl.style.color = COL.ink2;
        }
      }
    }

    var btns = host.querySelectorAll('[data-pick]');
    Array.prototype.forEach.call(btns, function (b) {
      b.addEventListener('click', function () {
        var card = b.closest ? b.closest('.judge-item') : null;
        if (!card) {
          /* 迷你 DOM 里 closest 可用；真浏览器里也一样。兜底：向上找父节点 */
          var p = b.parent;
          while (p && !(p.getAttribute && p.getAttribute('data-id'))) p = p.parent;
          card = p;
        }
        if (card) pick(card.getAttribute('data-id'), b.getAttribute('data-pick'));
      });
    });

    host.__pick = pick;
    host.__state = function () { return { done: Object.keys(done).length, right: right }; };
  });

  /* ---------------------------------------------------------------- 启动 */
  root.WIDGETS = { widget: widget, boot: boot, COL: COL, txt: txt, box: box, fill: fill, setup: setup };

  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
