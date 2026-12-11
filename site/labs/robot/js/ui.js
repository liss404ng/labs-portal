/* =============================================================
 * robot-lab / js/ui.js
 * DOM 渲染与交互：所有 DOM 操作集中在这里
 * 设计原则：UI 只从 RL.App 读数据、只往 RL.App 写命令
 * ============================================================= */
(function (global) {
  'use strict';
  var RL = global.RL;
  var U = RL.util;

  var UI = RL.UI = {};

  // 常用元素
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, txt) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  }

  UI.init = function () {
    var App = RL.App;
    this.App = App;
    this.logs = [];

    this._buildTopbar();
    this._buildModules();
    this._buildBrainParams();
    this._bindButtons();
    this._bindHelp();

    App.on('tick', this._onTick.bind(this));
    App.on('toast', this._onToast.bind(this));
    App.on('level', this._onLevel.bind(this));
    App.on('brain', this._onBrain.bind(this));
    App.on('modules', this._onModules.bind(this));
    App.on('collision', function (d) {
      if (d.count === 1 || d.count % 5 === 0) UI.log('💥 发生碰撞（第 ' + d.count + ' 次）', 'bad');
    });
    App.on('goal', function (d) {
      UI.log('🏁 到达目标：' + U.fmt(d.time, 2) + 's，碰撞 ' + d.collisions + ' 次' +
        ' —— 已自动记入「对比记录」', 'good');
      /* 到达就自动记一条：这样一节课下来，表里自然就攒满了
       * 「同一关、不同装配」的对比数据，学生不用记得点按钮。 */
      if (RL.RunLog) {
        RL.RunLog.add({
          level: App.state.levelId,
          front: App.robot.modules.front,
          top: App.robot.modules.top,
          drive: App.robot.modules.drive,
          time: d.time,
          col: d.collisions,
          ok: true
        });
      }
    });
    /* 2D 版只有两个自动机位，外加拖拽后进入的"手动"状态。
     * 3D 版的 chase/top/iso 在这里全部去掉 —— 用户明确说
     * 「不需要太多的自由视角」，俯视图本来就没有"转向看"的需求。 */
    App.on('cammode', function (m) {
      var names = { follow: '跟随视角', fit: '全景视角', manual: '手动视角' };
      $('view-label').textContent = names[m] || m;
    });

    this._onLevel({ id: App.state.levelId, level: RL.LEVELS[App.state.levelId] });
    this._onBrain({ id: App.brainId, brain: App.brain });
    this._onModules({ modules: App.robot.modules, params: App.robot.params });

    // 对比记录
    if (RL.RunLog) {
      var self = this;
      RL.RunLog.on('change', function () {
        RL.RunLog.render($('runs-list'), $('runs-empty'));
      });
      RL.RunLog.render($('runs-list'), $('runs-empty'));
      var addBtn = $('btn-run-add');
      if (addBtn) {
        addBtn.addEventListener('click', function () {
          var row = RL.RunLog.add(null);
          if (!row) return;
          UI.log('🧾 已记录：' + RL.RunLog.kitText(App.robot) +
            ' · ' + U.fmt(row.time, 1) + 's · 碰 ' + row.col, 'info');
          App.toast(row.ok ? '已记录这次到达' : '已记录这次尝试');
        });
      }
      var clrBtn = $('btn-runs-clear');
      if (clrBtn) {
        clrBtn.addEventListener('click', function () {
          RL.RunLog.clear();
          UI.log('🧾 对比记录已清空', 'info');
        });
      }
      var foldBtn = $('btn-runs-fold');
      if (foldBtn) {
        foldBtn.addEventListener('click', function () {
          var pn = $('panel-runs');
          pn.classList.toggle('folded');
          foldBtn.textContent = pn.classList.contains('folded') ? '+' : '−';
        });
      }
    }
    /* 装配条的按钮由 JS 生成，生成完才知道它有多高 ——
     * 这里量一次回写到 --modbar-h，画布与左右栏的 top 才会刚好接在它下面。 */
    if (App._syncModbarH) App._syncModbarH();
    this.log('实验室就绪，按 空格 开始', 'info');
  };

  /* ================= 顶栏 ================= */
  UI._buildTopbar = function () {
    var App = this.App;
    var selLevel = $('sel-level');
    selLevel.innerHTML = '';
    RL.LEVEL_ORDER.forEach(function (id) {
      var lv = RL.LEVELS[id];
      var o = el('option', null, lv.name);
      o.value = id;
      selLevel.appendChild(o);
    });
    selLevel.value = App.state.levelId;
    selLevel.addEventListener('change', function () {
      App.setLevel(selLevel.value);
    });

    var selBrain = $('sel-brain');
    selBrain.innerHTML = '';
    RL.Brain.list.forEach(function (b) {
      var o = el('option', null, b.name);
      o.value = b.id;
      selBrain.appendChild(o);
    });
    selBrain.value = App.brainId;
    selBrain.addEventListener('change', function () {
      App.setBrain(selBrain.value);
      UI.log('控制器切换为 ' + selBrain.options[selBrain.selectedIndex].text, 'info');
    });

    /* 画质下拉。学生机器卡顿时最直接的自救入口——
     * 自动降档只降不升，万一把机器判断错了（比如一开始很卡后来好转），
     * 学生没法自己调回来。给个显式下拉，同时也能反证「卡是因为画面而不是因为算法」。 */
    var selQ = $('sel-quality');
    if (selQ) {
      selQ.value = RL.Quality.auto ? 'auto' : RL.Quality.tier;
      selQ.addEventListener('change', function () {
        App.setQuality(selQ.value);
        var txt = selQ.options[selQ.selectedIndex].text;
        var real = selQ.value === 'auto' ? ('自动 → ' + RL.Quality.tier) : txt;
        UI.log('画质切换为 ' + real, 'info');
      });
      App.on('quality', function (d) {
        // 自动降档时把下拉框同步到实际档位，避免显示"自动"但实际已是 low
        if (RL.Quality.auto) selQ.value = 'auto';
        else selQ.value = RL.Quality.tier;
        UI._syncQualityNote(d);
      });
    }
  };

  /* 在 FPS 旁边标一下当前档位，省得学生以为「画质=自动」就不会变 */
  UI._syncQualityNote = function (d) {
    var fps = $('hud-fps');
    if (!fps) return;
    var tierName = { high: '高', medium: '中', low: '低' }[RL.Quality.tier] || RL.Quality.tier;
    fps.title = '画质：' + tierName + (RL.Quality.auto ? '（自动）' : '（手动）') +
      '　显卡：' + (RL.Quality.gpu || '未知');
  };

  /* ================= 模块面板 ================= */
  UI._buildModules = function () {
    var App = this.App;
    var SLOT_NAME = { front: '前部扩展位', top: '顶部扩展位', drive: '驱动轮组' };
    ['front', 'top', 'drive'].forEach(function (slot) {
      var host = $('slot-' + slot);
      if (!host) return;
      host.innerHTML = '';
      var head = el('div', 'slot-head');
      head.appendChild(el('span', 'slot-name', SLOT_NAME[slot]));
      head.appendChild(el('span', 'slot-cur', ''));
      host.appendChild(head);

      var list = el('div', 'slot-list');
      RL.MODULES_BY_SLOT[slot].forEach(function (mid) {
        var m = RL.MODULES[mid];
        var b = el('button', 'mod-btn');
        b.dataset.module = mid;
        b.dataset.slot = slot;
        /* 按钮上放短名（超声波 / 毫米波 / 履带…），完整名字与说明都在 title 里。
         * 装配条要横着放下 18 个按钮，全名会直接把它挤成两行 ——
         * 两行就是从地图上切掉 30px 高度，不划算。 */
        b.title = m.name + (m.mass > 0 ? '（+' + Math.round(m.mass * 1000) + 'g）' : '') + '\n' + m.desc;
        b.setAttribute('aria-label', m.name);
        b.appendChild(el('span', 'mod-name', m.short || m.name));
        if (m.mass > 0) b.appendChild(el('span', 'mod-mass', '+' + Math.round(m.mass * 1000) + 'g'));
        b.addEventListener('click', function () {
          App.setModule(slot, mid);
        });
        b.addEventListener('mouseenter', function () {
          $('module-desc').textContent = m.desc;
          $('module-desc').classList.add('show');
        });
        b.addEventListener('mouseleave', function () {
          /* 鼠标移开要把说明还原成"总质量"那一行 ——
           * 否则那块地方会一直停在上一个模块的长说明上，
           * 而且长文本会把装配条撑高，地图跟着抖一下。 */
          $('module-desc').classList.remove('show');
          if (UI._massTxt) $('module-desc').textContent = UI._massTxt;
        });
        list.appendChild(b);
      });
      host.appendChild(list);
    });
  };

  UI._onModules = function (d) {
    ['front', 'top', 'drive'].forEach(function (slot) {
      var host = $('slot-' + slot);
      if (!host) return;
      var cur = host.querySelector('.slot-cur');
      if (cur) cur.textContent = RL.MODULES[d.modules[slot]].name;
      host.querySelectorAll('.mod-btn').forEach(function (b) {
        b.classList.toggle('active', b.dataset.module === d.modules[slot]);
      });
    });
    var p = d.params;
    /* 装配条右端那一行。写短一点、不要中文标签 ——
     * 1280~1366 的教室里它必须和 18 个按钮挤在同一行，
     * 长一寸就会把装配条顶成两行（等于从地图上切掉 20px）。 */
    var massTxt = '⚖ ' + U.fmt(p.mass, 2) + ' kg · ' + U.fmt(p.maxSpeed, 2) + ' m/s';
    /* 存一份，鼠标离开模块按钮时还原用（见 _buildModules 的 mouseleave） */
    UI._massTxt = massTxt;
    if ($('module-desc') && !$('module-desc').classList.contains('show')) {
      $('module-desc').textContent = massTxt;
    }
  };

  /* ================= 控制器参数 ================= */
  UI._buildBrainParams = function () {
    var App = this.App;
    var host = $('brain-params');
    host.innerHTML = '';
    var meta = RL.Brain.list.filter(function (b) { return b.id === App.brainId; })[0];
    if (!meta) return;

    host.appendChild(el('div', 'brain-desc', meta.desc));

    if (!meta.params || !meta.params.length) {
      host.appendChild(el('div', 'brain-empty', '这个控制器没有可调参数。'));
      return;
    }
    var current = (App.brain && App.brain.params) || {};
    meta.params.forEach(function (p) {
      var row = el('div', 'param-row');
      var lab = el('label', 'param-label', p.label);
      lab.title = p.label;
      var val = el('span', 'param-val', U.fmt(current[p.key] !== undefined ? current[p.key] : p.def, 2) + (p.unit || ''));
      var inp = document.createElement('input');
      inp.type = 'range';
      inp.min = p.min; inp.max = p.max; inp.step = p.step || 0.01;
      inp.value = (current[p.key] !== undefined ? current[p.key] : p.def);
      inp.className = 'param-range';
      inp.addEventListener('input', function () {
        val.textContent = U.fmt(parseFloat(inp.value), 2) + (p.unit || '');
      });
      inp.addEventListener('change', function () {
        var v = parseFloat(inp.value);
        App.brain.params[p.key] = v;
        if (App.brain.setParam) App.brain.setParam(p.key, v);
        UI.log('参数 ' + p.label + ' = ' + U.fmt(v, 2), 'info');
      });
      row.appendChild(lab);
      row.appendChild(inp);
      row.appendChild(val);
      host.appendChild(row);
    });
  };

  /* ================= 按钮 ================= */
  UI._bindButtons = function () {
    var App = this.App;
    var btnRun = $('btn-run');
    btnRun.addEventListener('click', function () { App.toggleRun(); });

    $('btn-reset').addEventListener('click', function () {
      App.reset({ keepBrain: true });
      UI.log('回合已重置', 'info');
    });

    // 折叠
    $('btn-telemetry-fold').addEventListener('click', function () {
      var p = $('panel-telemetry');
      p.classList.toggle('folded');
      this.textContent = p.classList.contains('folded') ? '+' : '−';
    });
    /* 拖拽平移 / 滚轮缩放由 main.js 的 _bindPanZoom 负责。
     * 3D 版在这里绑的是"轨道旋转"（改 App.orbit 的 yaw/pitch/dist），
     * 2D 俯视图没有旋转可言，所以整块删掉，避免两套处理互相打架。 */
  };

  UI._bindHelp = function () {
    var help = $('help');
    $('btn-help').addEventListener('click', function () { help.classList.add('show'); });
    $('btn-help-close').addEventListener('click', function () { help.classList.remove('show'); });
    help.addEventListener('click', function (e) {
      if (e.target === help) help.classList.remove('show');
    });
  };

  /* ================= 事件 ================= */
  /* 图例用紧凑写法：「88% · 电×1.1 · 滑×1.2」。
   * Terrain.describe 的完整版会把 1fr 那一列撑爆并被省略号截掉。 */
  function legendVal(def) {
    if (!def) return '';
    var parts = [Math.round(def.speed * 100) + '%'];
    if (def.drain !== 1) parts.push('电×' + def.drain.toFixed(2).replace(/0$/, ''));
    if (def.slipMul > 1.05 || def.slipAdd > 0.03) parts.push('滑×' + def.slipMul.toFixed(1));
    return parts.join(' · ');
  }

  UI._onLevel = function (d) {
    var lv = d.level;
    var lesson = RL.LESSONS[d.id];

    /* 下拉框也要跟着变。
     * 这条以前漏了：学生点下拉框切关时是下拉框自己变的，没问题；
     * 但"训练把关卡自动切走 / 代码里调 setLevel / 从 localStorage 恢复"这些路径
     * 只更新了任务卡和 3D 场景，下拉框还停在上一关 ——
     * 界面自相矛盾（任务卡写着第 5 关、下拉显示第 4 关），学生一定会懵。
     * 所以这里统一以 App 的状态为准回写下拉框。 */
    var selLv = $('sel-level');
    if (selLv && selLv.value !== d.id) selLv.value = d.id;

    $('task-title').textContent = lv ? lv.name : '任务';
    $('task-subtitle').textContent = (lv && lv.subtitle) || '';

    /* ---- 任务简报：抬头序号 + 四格元信息 + 场景描述 + 目标提示 ----
     * 这些字段（difficulty / minutes / desc / goalHint）关卡数据里一直都有，
     * 但之前界面上一个字都没显示 —— 学生只能看步骤猜"这关有多难、要多久"。
     * 现在把它们顶到最前面，任务卡才像一张"发下来的单子"。 */
    var idx = d.id ? RL.LEVEL_ORDER.indexOf(d.id) + 1 : 0;
    var no = $('brief-no');
    if (no) no.textContent = idx > 0 ? (idx < 10 ? '0' + idx : '' + idx) : '--';

    var diff = $('brief-diff');
    if (diff) {
      var n = (lv && lv.difficulty) ? U.clamp(Math.round(lv.difficulty), 1, 5) : 1;
      var s = '';
      for (var k = 0; k < 5; k++) s += (k < n ? '●' : '○');
      diff.textContent = s;
      diff.title = '难度 ' + n + ' / 5';
    }

    var mins = $('brief-min');
    if (mins) mins.textContent = (lesson && lesson.minutes) ? (lesson.minutes + ' 分钟') : '-- 分钟';

    /* 出生点到目标的直线距离：用世界数据的真值算，不是关卡里写死的文案 */
    var dist = $('brief-dist');
    if (dist) {
      var L = lv || {};
      if (L.spawn && L.goal) {
        var dx = L.goal.x - L.spawn.x, dz = L.goal.z - L.spawn.z;
        dist.textContent = U.fmt(Math.sqrt(dx * dx + dz * dz), 1) + ' m';
      } else dist.textContent = '-- m';
    }

    var obst = $('brief-obst');
    if (obst) {
      var np = (lv && lv.props) ? lv.props.length : 0;
      obst.textContent = np + ' 件';
    }

    /* 地形图例（v2.3）：只有这一关有地形块，其它关卡整块隐藏。
     * 每行写「名字 · 速度 66% · 耗电 ×1.32 · 打滑 ×2.0」——
     * 把影响直接摆在学生动手之前，免得他们只能靠猜。 */
    var bter = $('brief-terrain');
    if (bter) {
      /* Terrain.kindsOf 返回的是「地形定义对象」数组（按 TERRAIN_ORDER 排好序），
       * 不是 id 字符串 —— 这里直接用对象，别再拿它去 TERRAIN 里查一次。 */
      var defs = (RL.Terrain && lv && lv.terrain) ? RL.Terrain.kindsOf(RL.Terrain.normAll(lv.terrain)) : [];
      if (!defs.length) {
        bter.hidden = true;
        bter.textContent = '';
      } else {
        bter.hidden = false;
        bter.textContent = '';
        bter.appendChild(el('div', 'bt-title', '地面 · 影响'));
        defs.forEach(function (def) {
          if (!def) return;
          var row = el('div', 'bt-row');
          var sw = el('span', 'bt-sw');
          sw.style.background = def.color || '#555';
          row.appendChild(sw);
          row.appendChild(el('span', 'bt-name', def.short || def.id));
          row.appendChild(el('span', 'bt-val', legendVal(def)));
          bter.appendChild(row);
        });
      }
    }

    var bd = $('brief-desc');
    if (bd) bd.textContent = (lv && lv.desc) || '';

    var gh = $('task-goal-hint');
    if (gh) gh.textContent = (lv && lv.goalHint) ? ('提示：' + lv.goalHint) : '';

    var ol = $('task-steps');
    ol.innerHTML = '';
    if (lesson && lesson.steps) {
      lesson.steps.forEach(function (s, i) {
        var li = el('li', 'task-step');
        var num = el('span', 'step-num', String(i + 1));
        li.appendChild(num);
        var body = el('div', 'step-body');
        body.appendChild(el('div', 'step-text', s.text));
        if (s.hint) body.appendChild(el('div', 'step-hint', s.hint));
        li.appendChild(body);
        ol.appendChild(li);
      });
    }

    var teach = $('task-teach');
    teach.innerHTML = '';
    if (lesson && lesson.teach) {
      teach.appendChild(el('div', 'teach-title', '知识点'));
      teach.appendChild(el('p', 'teach-text', lesson.teach));
    }
    if (lesson && lesson.objectives) {
      var ul = el('ul', 'obj-list');
      lesson.objectives.forEach(function (o) { ul.appendChild(el('li', null, o)); });
      teach.appendChild(ul);
    }

    /* 课后延伸（lessons.challenge）：以前这个字段写了却没渲染，
     * 学生手册里提到的"进阶任务"在页面上其实看不到，这里补上。 */
    var chBox = $('task-challenge');
    if (!chBox && quiz && quiz.parentNode) {
      chBox = document.createElement('div');
      chBox.id = 'task-challenge';
      chBox.className = 'task-challenge';
      quiz.parentNode.insertBefore(chBox, quiz.nextSibling);
    }
    if (chBox) {
      chBox.textContent = '';
      if (ls && ls.challenge) {
        chBox.hidden = false;
        var chK = document.createElement('span');
        chK.className = 'ch-k';
        chK.textContent = '进阶任务';
        chBox.appendChild(chK);
        chBox.appendChild(document.createTextNode(ls.challenge));
      } else {
        chBox.hidden = true;
      }
    }

    var quiz = $('task-quiz');
    quiz.innerHTML = '';
    if (lesson && lesson.quiz && lesson.quiz.length) {
      quiz.appendChild(el('div', 'teach-title', '想一想'));
      lesson.quiz.forEach(function (q, qi) {
        var box = el('div', 'quiz-box');
        box.appendChild(el('div', 'quiz-q', (qi + 1) + '. ' + q.q));
        var opts = el('div', 'quiz-opts');
        q.a.forEach(function (txt, ai) {
          var b = el('button', 'quiz-opt', txt);
          b.addEventListener('click', function () {
            opts.querySelectorAll('.quiz-opt').forEach(function (x) {
              x.classList.remove('right', 'wrong');
            });
            if (ai === q.correct) {
              b.classList.add('right');
              UI.log('✅ 答对了：' + q.why, 'good');
            } else {
              b.classList.add('wrong');
              opts.querySelectorAll('.quiz-opt')[q.correct].classList.add('right');
              UI.log('❌ ' + q.why, 'warn');
            }
            var why = box.querySelector('.quiz-why');
            if (!why) { why = el('div', 'quiz-why'); box.appendChild(why); }
            why.textContent = q.why;
          });
          opts.appendChild(b);
        });
        box.appendChild(opts);
        quiz.appendChild(box);
      });
    }

    // 关卡切换后重建参数面板
    this._buildBrainParams();

    /* 注意：这里的 d 必须是事件对象（有 .id），别在本函数里再用 d 当局部变量。
     * 第 7 关才显示地图编辑器面板；其它关卡藏起来。
     * 面板的显隐放在 UI 里统一管，Editor 只负责自己内部的状态刷新 ——
     * 否则两边都改同一个 hidden，容易打架。 */
    var edPanel = document.getElementById('panel-editor');
    if (edPanel) edPanel.hidden = d.id !== 'editor';
    if (RL.Editor) RL.Editor.onLevel(d.id);
  };

  UI._onBrain = function (d) {
    var sel = $('sel-brain');
    if (sel) sel.value = d.id;
    this._buildBrainParams();
  };

  UI._onTick = function (s) {
    if (!s) return;
    var App = this.App;

    $('btn-run').textContent = s.running ? '暂停' : '运行';
    $('btn-run').classList.toggle('is-running', s.running);
    $('hud-fps').textContent = s.fps + ' FPS';
    $('tel-speed').textContent = U.fmt(s.pose.v, 2) + ' m/s';
    // v2.1 精简遥测：四个大格只留关键量，朝向/电量降到下面一行小字。
    // 全部按"存在才写"处理，以后删格子也不会报错。
    var elYaw = $('tel-yaw');
    if (elYaw) elYaw.textContent = U.fmt(U.deg(s.pose.yaw), 0) + '°';
    /* v2.4.0：定位来源与偏差。偏差一变大就变红 —— 撞墙、打滑都会让它跳。 */
    var elLoc = $('tel-loc');
    if (elLoc) elLoc.textContent = s.locSrc || '里程计';
    var elLocErr = $('tel-locerr');
    if (elLocErr) {
      var le = s.locErr || 0;
      elLocErr.textContent = U.fmt(le, 2) + ' m';
      elLocErr.className = le > 1.0 ? 'low' : (le > 0.35 ? 'mid' : '');
    }
    $('tel-dist').textContent = U.fmt(s.dist, 2) + ' m';
    $('tel-collisions').textContent = String(s.collisions);
    $('tel-collisions').className = 'tel-v' + (s.collisions > 0 ? ' bad' : '');
    $('tel-time').textContent = U.fmt(s.time, 1) + 's';
    var elBat = $('tel-battery');
    if (elBat) {
      /* v2.3：电量后面带一个"当前功耗 ×N"的小尾巴，
       * 学生换轮组/走上碎石时能立刻看到这个数变。 */
      var pw = (s.powerUse && s.powerUse > 0) ? ' ×' + U.fmt(s.powerUse, 2) : '';
      if (elBat.tagName === 'B') {
        elBat.textContent = Math.round(U.clamp(s.battery, 0, 100)) + '%' + pw;
        elBat.className = s.battery < 20 ? 'low' : (s.battery < 50 ? 'mid' : '');
      } else {
        var bat = elBat.querySelector('b');
        if (bat) {
          bat.style.width = U.clamp(s.battery, 0, 100) + '%';
          bat.className = s.battery < 20 ? 'low' : (s.battery < 50 ? 'mid' : '');
        }
      }
    }

    // 仪器台：按当前装配的三件配件分别绘制
    this._renderInstr(s.obs);

    /* 编辑模式：左栏的简报要收起来，把位置让给编辑器面板。
     * 只在真值变化时改 class —— 每帧都写 className 会让浏览器反复失效重排。 */
    var editing = !!(App && App.isEditing && App.isEditing());
    if (editing !== this._editingCache) {
      this._editingCache = editing;
      var left = $('left');
      if (left) left.classList.toggle('editing', editing);
    }

  };

  /* =================================================================
   * 仪器台（配件动态面板）
   * =================================================================
   * 右栏三块小屏，分别对应 前部 / 顶部 / 驱动 三个扩展位。
   * 每块屏画什么，完全由 RL.ModFX.SPEC[当前配件].instr 决定 ——
   * ui.js 这边只负责：拿到 canvas、算动画时钟、把 state 传进去。
   *
   * 为什么动画时钟用 performance.now() 而不是物理步计数：
   * 机器人停下时仪表也该继续动（冷战仪表盘就该是这个样子），
   * 而且暂停时学生还能看清楚指针在哪。
   * ============================================================== */
  UI._renderInstr = function (obs) {
    var App = this.App;
    if (!App || !RL.ModFX || !App.robot) return;
    var now = (global.performance || Date).now();
    var t = now / 1000;
    var st = {
      obs: obs,
      robot: App.robot,
      state: App.state,
      params: App.robot.params,
      dt: (this._instrLast ? Math.min(0.2, (now - this._instrLast) / 1000) : 0.016)
    };
    this._instrLast = now;

    var slots = ['front', 'top', 'drive'];
    var lines = [];
    for (var i = 0; i < slots.length; i++) {
      var slot = slots[i];
      var cv = $('instr-' + slot);
      // 空置的扩展位不占版面：整块小屏收起来（v2.1 精简右栏）
      var mid = RL.ModFX.idOfSlot ? RL.ModFX.idOfSlot(App.robot, slot) : 'none';
      if (cv) {
        if (mid === 'none') {
          if (cv.style.display !== 'none') cv.style.display = 'none';
        } else {
          if (cv.style.display === 'none') cv.style.display = '';
          var w = Math.round(cv.clientWidth) || 296;
          var h = Math.round(cv.clientHeight) || 88;
          if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
          var ctx = cv.getContext('2d');
          RL.ModFX.drawInstr(ctx, w, h, slot, t, st);
        }
      }
      var rd = RL.ModFX.readOf(slot, st);
      if (rd) lines.push(rd);
    }
    var cap = $('instr-cap');
    if (cap) cap.textContent = lines.join('  ·  ');
  };

  UI._sizeCanvas = function (cv, w, h) {
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    if (cv.width !== w * dpr || cv.height !== h * dpr) {
      cv.width = w * dpr;
      cv.height = h * dpr;
      cv.style.width = w + 'px';
      cv.style.height = h + 'px';
      var ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  };

  /* ================= 训练事件 ================= */
  UI.log = function (msg, kind) {
    var host = $('log');
    if (!host) return;
    var now = new Date();
    var ts = ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2) + ':' + ('0' + now.getSeconds()).slice(-2);
    var line = el('div', 'log-line ' + (kind || 'info'));
    line.appendChild(el('span', 'log-ts', ts));
    line.appendChild(el('span', 'log-msg', msg));
    host.insertBefore(line, host.firstChild);
    while (host.children.length > 6) host.removeChild(host.lastChild);
  };

  UI._onToast = function (msg) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  };

})(typeof window !== 'undefined' ? window : this);
