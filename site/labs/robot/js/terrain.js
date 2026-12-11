/* =====================================================================
 * terrain.js —— 地形系统（v2.3 新增）
 * =====================================================================
 * 这一版想让学生看清一件事：**同一个机器人，换地面就像换了个身子。**
 *
 * 做法很克制：地形不是物体，不参与碰撞、也不挡传感器。它只改四个
 * 运动系数，全部是"乘在原有参数上"的倍率：
 *
 *   speed     速度上限的倍率（0.66 = 只能跑到六成六）
 *   slipAdd   附加打滑（绝对值，直接加到轮速噪声上）
 *   slipMul   原有打滑再乘一遍（湿地最典型：轮子本身没问题，就是没摩擦）
 *   drain     耗电倍率（越软的地面越费电，这是真的）
 *
 * 为什么用倍率而不是"给每种地形一套完整参数"：
 *   1. 老关卡没有 terrain 字段时自动是"硬地"= 全 1.0，行为零变化；
 *   2. 学生换驱动时，地形的"性格"不变，改变的只是驱动能吸收多少
 *      （rough / slipTol 在驱动那边定义），这样两次实验只有一个变量；
 *   3. 数值能直接读成人话：「碎石 = 只能跑 66% 的速度、耗电 ×1.32」。
 *
 * 关卡里长这样（矩形块，按数组顺序先命中先返回）：
 *   terrain: [ { kind:'gravel', x0:-4, x1:0, z0:-9.6, z1:9.6, label:'碎石' } ]
 * =================================================================== */
(function (global) {
  'use strict';
  var RL = global.RL || (global.RL = {});

  /* 五种地形。颜色是"暗屏风格下的地面色"，绘制时还会过一遍 screenTone，
   * 所以这里给的色值只负责表达色相，不负责最终亮度。 */
  var TERRAIN = RL.TERRAIN = {
    floor: {
      id: 'floor', name: '硬地砖', short: '地砖',
      speed: 1.00, slipAdd: 0, slipMul: 1.0, drain: 1.00,
      color: '#434b40', hatch: null,
      desc: '平整的硬地砖，轮子想怎么滚就怎么滚。所有关卡默认都是它。'
    },
    carpet: {
      id: 'carpet', name: '地毯', short: '地毯',
      speed: 0.88, slipAdd: 0.02, slipMul: 1.2, drain: 1.10,
      color: '#4a4538', hatch: 'dot',
      desc: '绒面地毯：滚阻大一点、耗电多一点，但抓地没变差。'
    },
    gravel: {
      id: 'gravel', name: '碎石地', short: '碎石',
      speed: 0.66, slipAdd: 0.10, slipMul: 2.0, drain: 1.32,
      color: '#514b3f', hatch: 'cross',
      desc: '松散碎石：每次落地都在打滑，速度掉到六成六、耗电多三成。'
    },
    wet: {
      id: 'wet', name: '湿滑地面', short: '湿滑',
      speed: 1.02, slipAdd: 0.02, slipMul: 3.2, drain: 1.00,
      color: '#3b4a4d', hatch: 'wave',
      desc: '一层薄水膜：速度几乎不受影响，但轮子随时会飘——打滑乘三倍。'
    },
    grass: {
      id: 'grass', name: '草皮', short: '草皮',
      speed: 0.76, slipAdd: 0.05, slipMul: 1.6, drain: 1.18,
      color: '#3f4c37', hatch: 'tuft',
      desc: '短草皮：滚阻大、耗电高，比碎石好走但远不如硬地。'
    }
  };

  /* 地形列表（按"从好走到难走"排序，图例和文档都用这个顺序） */
  RL.TERRAIN_ORDER = ['floor', 'carpet', 'grass', 'gravel', 'wet'];

  RL.Terrain = {
    /** 取地形定义，未知 id 一律回硬地 */
    get: function (kind) {
      return TERRAIN[kind] || TERRAIN.floor;
    },

    /** 把一个矩形块规范化（吃掉写反的 x0/x1、缺失的 kind） */
    norm: function (p) {
      if (!p) return null;
      var x0 = Math.min(+p.x0, +p.x1), x1 = Math.max(+p.x0, +p.x1);
      var z0 = Math.min(+p.z0, +p.z1), z1 = Math.max(+p.z0, +p.z1);
      if (!isFinite(x0) || !isFinite(x1) || !isFinite(z0) || !isFinite(z1)) return null;
      if (x1 - x0 < 0.05 || z1 - z0 < 0.05) return null;
      var def = TERRAIN[p.kind] || TERRAIN.floor;
      return {
        kind: def.id, def: def,
        x0: x0, x1: x1, z0: z0, z1: z1,
        label: p.label || def.short
      };
    },

    /** 规范化整张地形表 */
    normAll: function (list) {
      var out = [];
      if (!list || !list.length) return out;
      for (var i = 0; i < list.length; i++) {
        var n = this.norm(list[i]);
        if (n) out.push(n);
      }
      return out;
    },

    /** 查询：没有匹配就回硬地（老关卡因此零变化） */
    at: function (pats, x, z) {
      if (pats && pats.length) {
        for (var i = 0; i < pats.length; i++) {
          var p = pats[i];
          if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1) return p.def;
        }
      }
      return TERRAIN.floor;
    },

    /** 这一关用了哪些地形（去重，按 TERRAIN_ORDER 排序）——图例与验收都用 */
    kindsOf: function (pats) {
      var seen = {};
      (pats || []).forEach(function (p) { seen[p.kind] = true; });
      var out = [];
      for (var i = 0; i < RL.TERRAIN_ORDER.length; i++) {
        if (seen[RL.TERRAIN_ORDER[i]]) out.push(TERRAIN[RL.TERRAIN_ORDER[i]]);
      }
      return out;
    },

    /** 给 UI 用的一句话解释：速度% 与 耗电× */
    describe: function (def) {
      var d = def || TERRAIN.floor;
      var pct = Math.round(d.speed * 100);
      var parts = ['速度 ' + pct + '%'];
      if (d.drain !== 1) parts.push('耗电 ×' + d.drain.toFixed(2).replace(/0$/, ''));
      if (d.slipMul > 1.05 || d.slipAdd > 0.03) parts.push('打滑 ×' + d.slipMul.toFixed(1));
      return parts.join(' · ');
    }
  };
})(typeof window !== 'undefined' ? window : global);
