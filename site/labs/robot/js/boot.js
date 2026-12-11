/* =============================================================
 * robot-lab-2d / js/boot.js
 * 启动引导 + 诊断接口（window.__LAB_DIAG 供自动化验证使用）
 *
 * 与 3D 版的差别：
 *   · 不再检查 THREE —— 2D 版一根 THREE 都不用
 *   · World/Robot 换成 World2D/Robot2D
 *   · 渲染统计不再是 renderer.info，改成「本帧画了多少图元」
 * ============================================================= */
(function (global) {
  'use strict';
  var RL = global.RL;
  var errors = [];

  global.addEventListener('error', function (e) {
    errors.push((e.message || 'error') + ' @ ' + (e.filename || '') + ':' + (e.lineno || 0));
  });
  global.addEventListener('unhandledrejection', function (e) {
    errors.push('unhandled: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
  });

  function boot() {
    var missing = [];
    var must = ['util', 'CONFIG', 'Emitter', 'MODULES', 'Storage',
      'LEVELS', 'LESSONS', 'World2D', 'Robot2D', 'SensorSuite',
      'obsDist', 'ModFX', 'RunLog', 'Brain', 'App', 'UI', 'Editor',
      'TERRAIN', 'Terrain'];
    must.forEach(function (k) { if (!RL[k]) missing.push(k); });

    var cv = global.document.getElementById('scene');
    if (!cv) missing.push('#scene');
    else if (!cv.getContext) missing.push('canvas.getContext');

    if (missing.length) {
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;' +
        'background:#0b0f15;color:#f87171;font:14px/1.7 system-ui;padding:40px;text-align:center;z-index:9999';
      box.innerHTML = '<div><h2 style="color:#fbbf24">加载失败</h2>' +
        '<p>缺少模块：' + missing.join('、') + '</p>' +
        '<p style="color:#8494a8;font-size:12px">' + errors.join('<br>') + '</p></div>';
      document.body.appendChild(box);
      console.error('[robot-lab-2d] 缺少模块', missing, errors);
      return;
    }

    try {
      RL.App.init();
      RL.UI.init();
      if (RL.Editor) RL.Editor.init(RL.App);
      global.__LAB_READY = true;
      console.log('%c[robot-lab-2d] ready', 'color:#34d399;font-weight:700');
    } catch (e) {
      console.error('[robot-lab-2d] 初始化异常', e);
      errors.push(String(e && e.stack ? e.stack : e));
      var box2 = document.createElement('div');
      box2.style.cssText = 'position:fixed;left:12px;bottom:12px;right:12px;max-height:40vh;overflow:auto;' +
        'background:rgba(120,20,20,.94);color:#fff;font:12px/1.6 ui-monospace;padding:12px;' +
        'border-radius:10px;z-index:9999;white-space:pre-wrap';
      box2.textContent = '初始化异常：' + (e && e.message ? e.message : e) + '\n' + (e && e.stack ? e.stack : '');
      document.body.appendChild(box2);
    }
  }

  /* ---------------- 诊断接口 ---------------- */
  global.__LAB_DIAG = function () {
    var App = RL.App;
    var out = {
      ready: !!global.__LAB_READY,
      engine: 'canvas2d',
      errors: errors.slice(-8),
      missing: []
    };
    if (!out.ready || !App || !App.ctx) return out;

    try {
      var canvas = document.getElementById('scene');
      out.canvas = {
        w: canvas.width, h: canvas.height,
        cssW: canvas.clientWidth, cssH: canvas.clientHeight,
        dpr: App._dpr
      };
      out.state = {
        level: App.state.levelId,
        brain: App.brainId,
        running: App.state.running,
        fps: App.state.fps,
        camMode: App.camMode,
        quality: RL.Quality.tier,
        robot: { x: +App.robot.x.toFixed(3), z: +App.robot.z.toFixed(3), yaw: +App.robot.yaw.toFixed(3) },
        collisions: App.state.collisions,
        modules: JSON.parse(JSON.stringify(App.robot.modules))
      };
      out.world = {
        solids: App.world.solids.length,
        obstacles: App.world.obstacles.length,
        goal: App.world.goal,
        spawn: App.world.spawn,
        cachePx: App.world.cache ? (App.world.cache.width * App.world.cache.height) : 0,
        cachePpm: +(App.world._cachePpm || 0).toFixed(1)
      };
      out.cam = {
        cx: +App.cam.cx.toFixed(2), cz: +App.cam.cz.toFixed(2),
        ppm: +App.cam.ppm.toFixed(2)
      };
      out.sensors = (function () {
        var o = App.obs || {};
        return {
          front: o.front === null || o.front === undefined ? null : +o.front.toFixed(3),
          left: o.left === null || o.left === undefined ? null : +o.left.toFixed(3),
          right: o.right === null || o.right === undefined ? null : +o.right.toFixed(3),
          irL: o.irL === null || o.irL === undefined ? null : +o.irL.toFixed(3),
          lidar: o.lidar ? o.lidar.length : 0
        };
      })();

      /* 射线性能：2D 版这条链路和 3D 版完全一样，所以阈值也一样 */
      if (App.world.raycast) {
        var t0 = global.performance.now();
        var acc = 0;
        for (var i = 0; i < 900; i++) {
          var a = (i / 900) * Math.PI * 2;
          var h = App.world.raycast(App.robot.x, App.robot.z, Math.cos(a), Math.sin(a), 6);
          acc += h.dist;
        }
        out.raycast = { ms900: +(global.performance.now() - t0).toFixed(2), avgDist: +(acc / 900).toFixed(3) };
      }

      /* 绘制性能：整帧（清屏+静态图+传感器+机器人）跑 30 次取均值 */
      if (App._render) {
        var t1 = global.performance.now();
        for (var j = 0; j < 30; j++) App._render();
        out.render = { msFrame: +((global.performance.now() - t1) / 30).toFixed(3) };
      }

      if (RL.LEVELS && RL.LEVELS.validate) {
        out.levelCheck = {};
        RL.LEVEL_ORDER.forEach(function (id) { out.levelCheck[id] = RL.LEVELS.validate(id); });
      }

      var ids = ['topbar', 'btn-run', 'btn-reset', 'sel-level', 'sel-brain', 'hud-fps',
        'sel-quality', 'view-label',
        'panel-task', 'task-title', 'task-subtitle', 'task-steps', 'task-teach', 'task-quiz',
        'brief-no', 'brief-diff', 'brief-min', 'brief-dist', 'brief-obst', 'brief-desc', 'task-goal-hint',
        'brief-terrain',
        'modbar', 'slot-front', 'slot-top', 'slot-drive', 'module-desc',
        'panel-telemetry', 'tel-speed', 'tel-dist', 'tel-collisions', 'tel-time',
    'tel-yaw', 'tel-battery', 'tel-loc', 'tel-locerr',
        'instr-front', 'instr-top', 'instr-drive', 'instr-cap',
        'brain-params',
        'panel-runs', 'runs-list', 'runs-empty', 'btn-run-add', 'btn-runs-clear', 'btn-runs-fold',
        'btn-help', 'btn-help-close', 'btn-telemetry-fold',
        'panel-editor', 'ed-tabs', 'ed-palette', 'ed-tools', 'editor-problems', 'btn-ed-edit', 'btn-ed-play',
        'sel-ed-snap', 'sel-ed-size', 'btn-ed-save', 'btn-ed-load', 'btn-ed-clear',
        'btn-ed-random', 'btn-ed-undo',
        'log', 'toast', 'scene', 'help'];
      out.dom = { missing: ids.filter(function (id) { return !document.getElementById(id); }), total: ids.length };

      out.brains = RL.Brain.list.map(function (b) { return b.id; });
      if (RL.ModFX) {
        out.modfx = RL.ModFX.audit();
        out.modfx.ids = RL.ModFX.ids().length;
      }
      if (RL.RunLog) out.runs = RL.RunLog.list.length;
      var snap = App.snapshot();
      out.snapshot = {
        dist: +snap.dist.toFixed(2), time: +snap.time.toFixed(2),
        battery: +snap.battery.toFixed(1), goalReached: snap.goalReached
      };
    } catch (e) {
      out.diagError = String(e && e.stack ? e.stack : e);
    }
    return out;
  };

  /** 自动化测试辅助：跑 N 步物理 */
  global.__LAB_RUN = function (opts) {
    opts = opts || {};
    var steps = opts.steps || 300;
    var dt = 1 / 120;
    var App = RL.App;
    if (opts.reset !== false) App.reset({ keepBrain: true, silent: true });
    var t0 = global.performance.now();
    for (var i = 0; i < steps; i++) App._physicsStep(dt);
    var el = global.performance.now() - t0;
    return {
      ms: +el.toFixed(1),
      stepsPerMs: +(steps / el).toFixed(2),
      pose: { x: +App.robot.x.toFixed(3), z: +App.robot.z.toFixed(3), yaw: +App.robot.yaw.toFixed(3) },
      collisions: App.state.collisions,
      goalReached: App.state.goalReached,
      dist: +App.snapshot().dist.toFixed(2)
    };
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    setTimeout(boot, 0);
  }

})(typeof window !== 'undefined' ? window : this);
