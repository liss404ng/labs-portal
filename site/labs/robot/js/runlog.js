/* =====================================================================
 * runlog.js —— 对比记录
 * =====================================================================
 * 这一版的重点是「不同配件对行走的影响」，所以学生必须能把几次实验
 * 放在一起比。这里只做一件事：记下每一次的装配与成绩，并渲染成短行。
 *
 * 为什么存 localStorage 而不是内存：
 * 课堂上一节课要换十几次装配，刷新页面（或者一会儿去看手册再回来）
 * 不该把半天的记录全丢掉。
 *
 * 记录字段：
 *   level   关卡 id
 *   front/top/drive  三个扩展位上装的是什么（用 RL.MODULES 的短名）
 *   time    用时（秒，到达目标时那一刻的时间）
 *   col     碰撞次数
 *   ok      是否到达目标
 *   at      记录时间（毫秒时间戳）
 * =================================================================== */
(function (global) {
  'use strict';
  var RL = global.RL || (global.RL = {});
  var U = RL.util;
  var C = RL.CONFIG;
  var KEY = 'runs:v2';   // RL.Storage 会自动加 'rl:' 前缀
  var MAX = 24;            // 最多留 24 条，再多就滚动，不会无限膨胀

  var RunLog = RL.RunLog = new RL.Emitter();
  RunLog.KEY = KEY;
  RunLog.list = [];

  function shortName(id) {
    var M = RL.MODULES && RL.MODULES[id];
    if (!M) return '—';
    return M.short || M.name || id;
  }
  RunLog.shortName = shortName;

  /* ---------------- 存取 ---------------- */
  RunLog.load = function () {
    var raw = RL.Storage.get(KEY, null);
    var arr = [];
    if (Array.isArray(raw)) arr = raw;
    else if (typeof raw === 'string') {
      try { arr = JSON.parse(raw) || []; } catch (e) { arr = []; }
    }
    RunLog.list = (arr || []).filter(function (r) {
      return r && typeof r.level === 'string';
    }).slice(-MAX);
    return RunLog.list;
  };

  RunLog.save = function () {
    RL.Storage.set(KEY, RunLog.list);
  };

  /* ---------------- 记录一条 ---------------- */
  /* rec 可以省略，省略时就从 App 现场抓。 */
  RunLog.add = function (rec) {
    var A = RL.App;
    if (!rec && A) {
      rec = {
        level: A.state.levelId,
        front: A.robot.modules.front,
        top: A.robot.modules.top,
        drive: A.robot.modules.drive,
        time: A.state.time,
        col: A.state.collisions,
        ok: !!A.state.goalReached
      };
    }
    if (!rec || !rec.level) return null;
    var row = {
      level: rec.level,
      front: rec.front || 'none',
      top: rec.top || 'none',
      drive: rec.drive || 'none',
      time: U.clamp(+rec.time || 0, 0, 9999),
      col: Math.max(0, rec.col | 0),
      ok: !!rec.ok,
      at: Date.now()
    };
    RunLog.list.push(row);
    if (RunLog.list.length > MAX) RunLog.list.splice(0, RunLog.list.length - MAX);
    RunLog.save();
    RunLog.emit('add', row);
    RunLog.emit('change', RunLog.list);
    return row;
  };

  RunLog.clear = function () {
    RunLog.list.length = 0;
    RunLog.save();
    RunLog.emit('change', RunLog.list);
  };

  /* ---------------- 渲染 ---------------- */
  /* 一行长这样：
   *   1  超声波 / — / 差速       18.4 s   碰 0   ✅
   * 装配三件都用短名，超过 2 个字就缩成 2 个字，保证 288px 左栏放得下。
   */
  function cut(s, n) {
    s = String(s || '—');
    return s.length > n ? s.slice(0, n) : s;
  }

  RunLog.render = function (listEl, emptyEl) {
    if (!listEl) return;
    var arr = RunLog.list;
    listEl.innerHTML = '';
    if (emptyEl) emptyEl.hidden = arr.length > 0;

    // 最近的排在最上面：学生刚跑完就想看这一条
    for (var i = arr.length - 1; i >= 0; i--) {
      var r = arr[i];
      var li = document.createElement('li');
      li.className = 'run-row' + (r.ok ? ' ok' : '');

      var no = document.createElement('span');
      no.className = 'run-no';
      no.textContent = String(i + 1);

      var kit = document.createElement('span');
      kit.className = 'run-kit';
      kit.textContent = cut(shortName(r.front), 3) + '/' +
        cut(shortName(r.top), 3) + '/' + cut(shortName(r.drive), 3);
      kit.title = shortName(r.front) + ' + ' + shortName(r.top) + ' + ' + shortName(r.drive) +
        '（' + (RL.LEVELS.get(r.level) ? RL.LEVELS.get(r.level).name : r.level) + '）';

      var val = document.createElement('span');
      val.className = 'run-val';
      val.innerHTML = '<b>' + U.fmt(r.time, 1) + ' s</b> · 碰 ' + r.col +
        ' · <em>' + (r.ok ? '到达' : '未达') + '</em>';

      li.appendChild(no);
      li.appendChild(kit);
      li.appendChild(val);
      listEl.appendChild(li);
    }
  };

  /* 当前装配的简写，给日志与提示用 */
  RunLog.kitText = function (robot) {
    if (!robot || !robot.modules) return '—';
    var m = robot.modules;
    return shortName(m.front) + ' + ' + shortName(m.top) + ' + ' + shortName(m.drive);
  };

  RunLog.load();
})(typeof window !== 'undefined' ? window : global);
