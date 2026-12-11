/* ============================================================================
 * 无人机蜂群 2D · 互动版 · 地形线框渲染
 * SWARM-01 SIM · terrain2d.js
 *
 * 目标：把俯视战术图从「一张空白网格」变成「一张真的地形图」——
 *   道路有路肩和中心虚线、房子有投影和屋脊、农田有垄沟、树林有树冠、
 *   水面有岸线和波纹、阵地有围墙和掩体。
 *
 * 但仍然是**线框**：所有东西都是 stroke 出来的，填充只用极淡的一层，
 * 不画照片、不用渐变、不用阴影模糊 —— 保持单色工程制图的调子。
 *
 * 用法：
 *   TERRAIN2D.draw(ctx, terr, view)
 *   view = { sx, sz, ppm, w, h, theme, quality, discovered }
 *     sx/sz  世界米 → 画布像素（由 simapp 提供，保证与实体同一套变换）
 *     ppm    像素/米
 *     theme  'day' | 'dusk' | 'night'
 *     quality 'high' | 'medium' | 'low'
 *     discovered  function(targetId) → bool，未发现的目标阵地不画
 * ========================================================================== */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ 主题 */
  /* 三套色：白昼 / 黄昏 / 夜间。全部是「纸 + 墨」的关系，只是明度不同。
   *
   * 水面用**不透明**色：河是「先画深色岸、再画浅色水」两层叠出来的，
   * 水要是半透明，底下的深色岸会透上来，整条河就变成一条黑带子。 */
  var THEMES = {
    day: {
      land: '#d6d4cb',
      field: 'rgba(18,18,14,.075)', fieldLine: 'rgba(18,18,14,.24)',
      fieldHatch: 'rgba(18,18,14,.13)',
      water: '#b9c4c5', waterLine: 'rgba(18,18,14,.42)',
      tree: 'rgba(18,18,14,.38)', treeFill: 'rgba(120,130,110,.22)',
      road: 'rgba(233,230,220,.72)', roadEdge: 'rgba(18,18,14,.40)',
      yard: 'rgba(18,18,14,.07)', yardLine: 'rgba(18,18,14,.28)',
      bldg: 'rgba(18,18,14,.13)', bldgLine: 'rgba(18,18,14,.68)',
      shadow: 'rgba(18,18,14,.16)',
      label: 'rgba(18,18,14,.58)',
      grid: 'rgba(18,18,14,.07)', gridMajor: 'rgba(18,18,14,.20)'
    },
    dusk: {
      land: '#c9c7bd',
      field: 'rgba(18,18,14,.08)', fieldLine: 'rgba(18,18,14,.25)',
      fieldHatch: 'rgba(18,18,14,.14)',
      water: '#aeb9ba', waterLine: 'rgba(18,18,14,.40)',
      tree: 'rgba(18,18,14,.40)', treeFill: 'rgba(110,118,100,.24)',
      road: 'rgba(226,223,214,.70)', roadEdge: 'rgba(18,18,14,.38)',
      yard: 'rgba(18,18,14,.075)', yardLine: 'rgba(18,18,14,.26)',
      bldg: 'rgba(18,18,14,.14)', bldgLine: 'rgba(18,18,14,.64)',
      shadow: 'rgba(18,18,14,.18)',
      label: 'rgba(18,18,14,.56)',
      grid: 'rgba(18,18,14,.07)', gridMajor: 'rgba(18,18,14,.19)'
    },
    /* 夜间不做成黑底：这张图上的所有标注（航点号、机号、指令点读数）
     * 都是深墨色，底一黑就全看不见了。所以夜间只是「纸更冷、线更重」，
     * 靠对比度而不是靠反色来表达"天黑了"。 */
    night: {
      land: '#c3c3bd',
      field: 'rgba(18,18,14,.075)', fieldLine: 'rgba(18,18,14,.20)',
      fieldHatch: 'rgba(18,18,14,.11)',
      water: '#a6b1b3', waterLine: 'rgba(18,18,14,.40)',
      tree: 'rgba(18,18,14,.38)', treeFill: 'rgba(96,104,88,.22)',
      road: 'rgba(230,227,218,.70)', roadEdge: 'rgba(18,18,14,.38)',
      yard: 'rgba(18,18,14,.07)', yardLine: 'rgba(18,18,14,.26)',
      bldg: 'rgba(18,18,14,.13)', bldgLine: 'rgba(18,18,14,.68)',
      shadow: 'rgba(18,18,14,.20)',
      label: 'rgba(18,18,14,.58)',
      grid: 'rgba(18,18,14,.08)', gridMajor: 'rgba(18,18,14,.22)'
    }
  };

  var MONO = 'ui-monospace,"Cascadia Mono",Consolas,monospace';

  /* ------------------------------------------------------------------ 基础 */
  function path(ctx, pts, view) {
    ctx.beginPath();
    for (var i = 0; i < pts.length; i++) {
      var x = view.sx(pts[i].x), z = view.sz(pts[i].z);
      if (i === 0) ctx.moveTo(x, z); else ctx.lineTo(x, z);
    }
  }

  function strokePath(ctx, pts, view, color, w, dash, close) {
    if (!pts || pts.length < 2) return;
    path(ctx, pts, view);
    if (close) ctx.closePath();
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = color;
    ctx.lineWidth = w || 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function fillPath(ctx, pts, view, color, close) {
    if (!pts || pts.length < 2) return;
    path(ctx, pts, view);
    if (close !== false) ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  /* 折线加粗描边（用来画道路：先画宽的路肩，再画窄的路面） */
  function thickPath(ctx, pts, view, color, wMeters) {
    if (!pts || pts.length < 2) return;
    path(ctx, pts, view);
    ctx.setLineDash([]);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, wMeters * view.ppm);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  /* 矩形（世界坐标 + 旋转）→ 四个角 */
  function rectPts(x, z, w, d, rot) {
    var c = Math.cos(rot || 0), s = Math.sin(rot || 0);
    var hw = w / 2, hd = d / 2;
    var local = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    var out = [];
    for (var i = 0; i < 4; i++) {
      out.push({ x: x + local[i][0] * c - local[i][1] * s,
                 z: z + local[i][0] * s + local[i][1] * c });
    }
    return out;
  }

  /* 矩形内画平行剖面线（垄沟 / 硬化地面 / 屋顶） */
  function hatchRect(ctx, view, x, z, w, d, rot, gapM, color, lw, angle) {
    var gap = Math.max(3, gapM * view.ppm);
    var cx = view.sx(x), cz = view.sz(z);
    var pw = w * view.ppm, pd = d * view.ppm;
    var R = Math.sqrt(pw * pw + pd * pd) / 2 + 2;
    ctx.save();
    ctx.beginPath();
    var pts = rectPts(x, z, w, d, rot);
    for (var i = 0; i < 4; i++) {
      var px = view.sx(pts[i].x), pz = view.sz(pts[i].z);
      if (i === 0) ctx.moveTo(px, pz); else ctx.lineTo(px, pz);
    }
    ctx.closePath();
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw || 1;
    ctx.setLineDash([]);
    var a = angle == null ? -Math.PI / 4 : angle;
    var dx = Math.cos(a), dz = Math.sin(a);
    for (var t = -R; t <= R; t += gap) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * t - dz * R, cz + dz * t + dx * R);
      ctx.lineTo(cx + dx * t + dz * R, cz + dz * t - dx * R);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* 圆内画放射刻线（树冠 / 储罐） */
  function radialTicks(ctx, cx, cz, r, n, color, lw, inner) {
    if (!(r > 0)) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw || 1;
    ctx.setLineDash([]);
    var r0 = inner == null ? r * 0.45 : inner;
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cz + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r, cz + Math.sin(a) * r);
      ctx.stroke();
    }
  }

  function circleStroke(ctx, cx, cz, r, color, lw, dash) {
    /* !(r > 0.4) 同时挡住负数与 NaN：arc() 收到负数会抛 RangeError，
       一旦从 draw() 冒出去，rAF 就不再排队 —— 整个程序看起来就卡死了。 */
    if (!(r > 0.4)) return;
    ctx.beginPath();
    ctx.setLineDash(dash || []);
    ctx.strokeStyle = color;
    ctx.lineWidth = lw || 1;
    ctx.arc(cx, cz, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function label(ctx, view, x, z, txt, size, color) {
    var px = view.sx(x), pz = view.sz(z);
    ctx.font = (size || 9) + 'px ' + MONO;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, px, pz);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  /* --------------------------------------------------------------- 各图层 */

  /* 农田：地块边框 + 垄沟。crop 0..3 决定垄沟方向，看起来不像复制粘贴。 */
  function drawFields(ctx, view, T, terr) {
    var q = view.quality;
    for (var i = 0; i < terr.fields.length; i++) {
      var f = terr.fields[i];
      var pts = rectPts(f.x, f.z, f.w, f.d, f.rot);
      fillPath(ctx, pts, view, T.field);
      strokePath(ctx, pts, view, T.fieldLine, 1, [], true);
      if (q === 'low') continue;
      var crop = f.crop || 0;
      var ang = crop === 0 ? 0 : (crop === 1 ? Math.PI / 2 : (crop === 2 ? Math.PI / 4 : -Math.PI / 4));
      /* 垄沟间距按地块尺寸自适应：小地块 4 m，大地块 7 m，
         否则 30 m 的地块里塞 6 条线会糊成一片灰。 */
      var gap = Math.max(3.5, Math.min(8, Math.min(f.w, f.d) / 5));
      hatchRect(ctx, view, f.x, f.z, f.w, f.d, f.rot, gap, T.fieldHatch, 0.7, ang);
    }
  }

  /* 水面：多边形 + 岸线 + 波纹 */
  function drawWater(ctx, view, T, terr) {
    if (terr.water) {
      fillPath(ctx, terr.water.pts, view, T.water);
      strokePath(ctx, terr.water.pts, view, T.waterLine, 1.2, [], true);
      /* 岸线内侧再描一道，做出「滩涂」的层次 */
      if (view.quality !== 'low') {
        ctx.save();
        path(ctx, terr.water.pts, view);
        ctx.closePath();
        ctx.clip();
        ctx.strokeStyle = T.waterLine;
        ctx.lineWidth = 0.8;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        for (var i = 0; i < terr.water.pts.length; i++) {
          var p = terr.water.pts[i];
          var px = view.sx(p.x), pz = view.sz(p.z);
          if (i === 0) ctx.moveTo(px, pz); else ctx.lineTo(px, pz);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        /* 波纹：几条短横线 */
        var minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
        for (var j = 0; j < terr.water.pts.length; j++) {
          minX = Math.min(minX, terr.water.pts[j].x); maxX = Math.max(maxX, terr.water.pts[j].x);
          minZ = Math.min(minZ, terr.water.pts[j].z); maxZ = Math.max(maxZ, terr.water.pts[j].z);
        }
        ctx.strokeStyle = T.waterLine;
        ctx.lineWidth = 0.7;
        for (var wz = minZ + 14; wz < maxZ; wz += 22) {
          for (var wx = minX + 10; wx < maxX; wx += 34) {
            var a = view.sx(wx), b = view.sz(wz);
            ctx.beginPath();
            ctx.moveTo(a, b);
            ctx.quadraticCurveTo(a + 5, b - 2.2, a + 10, b);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
    if (terr.river) {
      /* 河要先画「岸」再画「水」：只描中心线的话，河看起来就是一条
         带黑线的浅色带子，没有河岸。岸 = 比水面宽 2 m 的深色描边。 */
      thickPath(ctx, terr.river.pts, view, T.waterLine, terr.river.w + 2);
      thickPath(ctx, terr.river.pts, view, T.water, terr.river.w);
      /* 河心虚线：表示流向 */
      if (view.quality !== 'low') {
        strokePath(ctx, terr.river.pts, view, T.waterLine, 0.7, [6, 8]);
      }
    }
  }

  /* 树林：每棵树一个圆 + 放射刻线；林区外圈虚线 */
  function drawWoods(ctx, view, T, terr) {
    var q = view.quality;
    for (var i = 0; i < terr.woods.length; i++) {
      var wd = terr.woods[i];
      circleStroke(ctx, view.sx(wd.x), view.sz(wd.z), wd.r * view.ppm, T.tree, 0.8, [4, 6]);
    }
    var trees = terr.trees;
    var step = q === 'low' ? 3 : (q === 'medium' ? 2 : 1);
    for (var j = 0; j < trees.length; j += step) {
      var t = trees[j];
      var px = view.sx(t.x), pz = view.sz(t.z), r = Math.max(1.6, t.r * view.ppm);
      if (!(r > 0.4)) continue;
      ctx.beginPath();
      ctx.fillStyle = T.treeFill;
      ctx.arc(px, pz, r, 0, Math.PI * 2);
      ctx.fill();
      circleStroke(ctx, px, pz, r, T.tree, 0.9);
      if (q === 'high' && r > 3) radialTicks(ctx, px, pz, r, 5, T.tree, 0.7, r * 0.35);
    }
  }

  /* 硬化地面（厂区 / 停车场）：边框 + 网格 + 角标 */
  function drawYards(ctx, view, T, terr) {
    for (var i = 0; i < terr.yards.length; i++) {
      var y = terr.yards[i];
      var pts = rectPts(y.x, y.z, y.w, y.d, y.rot);
      fillPath(ctx, pts, view, T.yard);
      strokePath(ctx, pts, view, T.yardLine, 1.1, [], true);
      if (view.quality === 'low') continue;
      /* 铺装分格：每 12 m 一条 */
      var n = Math.max(2, Math.round(y.w / 12));
      for (var k = 1; k < n; k++) {
        var t = -y.w / 2 + (y.w / n) * k;
        var a = { x: y.x + t, z: y.z - y.d / 2 };
        var b = { x: y.x + t, z: y.z + y.d / 2 };
        strokePath(ctx, [a, b], view, T.yardLine, 0.6, []);
      }
      var m = Math.max(2, Math.round(y.d / 12));
      for (var k2 = 1; k2 < m; k2++) {
        var t2 = -y.d / 2 + (y.d / m) * k2;
        var a2 = { x: y.x - y.w / 2, z: y.z + t2 };
        var b2 = { x: y.x + y.w / 2, z: y.z + t2 };
        strokePath(ctx, [a2, b2], view, T.yardLine, 0.6, []);
      }
    }
  }

  /* 道路：三层 —— 路肩（宽 + 2 m）、路面、中心虚线（只主干道） */
  function drawRoads(ctx, view, T, terr) {
    var i, rd;
    /* 先画所有路肩，再画所有路面，避免交叉口出现断口 */
    for (i = 0; i < terr.roads.length; i++) {
      rd = terr.roads[i];
      thickPath(ctx, rd.pts, view, T.roadEdge, rd.w + 2.2);
    }
    for (i = 0; i < terr.roads.length; i++) {
      rd = terr.roads[i];
      thickPath(ctx, rd.pts, view, T.road, rd.w);
    }
    if (view.quality === 'low') return;
    for (i = 0; i < terr.roads.length; i++) {
      rd = terr.roads[i];
      if (rd.cls === 'main') {
        strokePath(ctx, rd.pts, view, T.roadEdge, 0.9, [7, 9]);
      } else if (rd.cls === 'local') {
        strokePath(ctx, rd.pts, view, T.roadEdge, 0.7, [3, 7]);
      }
    }
  }

  /* 建筑：投影 + 屋顶 + 屋脊 + 屋顶剖面线 + 门 */
  function drawBuildings(ctx, view, T, terr) {
    var q = view.quality;
    for (var i = 0; i < terr.buildings.length; i++) {
      var b = terr.buildings[i];
      var off = 2 / view.ppm;   /* 投影固定 2 px，换算成米 */
      var sh = rectPts(b.x + off, b.z + off, b.w, b.d, b.rot);
      fillPath(ctx, sh, view, T.shadow);
      var pts = rectPts(b.x, b.z, b.w, b.d, b.rot);
      fillPath(ctx, pts, view, T.bldg);
      strokePath(ctx, pts, view, T.bldgLine, 1.2, [], true);
      if (q === 'low') continue;
      /* 屋脊：沿长边中线 */
      var c = Math.cos(b.rot || 0), s = Math.sin(b.rot || 0);
      var long = b.w >= b.d;
      var half = (long ? b.d : b.w) / 2;
      var a1 = { x: b.x - (long ? 0 : half) * c + (long ? half : 0) * s,
                 z: b.z - (long ? 0 : half) * s - (long ? half : 0) * c };
      var a2 = { x: b.x + (long ? 0 : half) * c - (long ? half : 0) * s,
                 z: b.z + (long ? 0 : half) * s + (long ? half : 0) * c };
      strokePath(ctx, [a1, a2], view, T.bldgLine, 0.8, []);
      /* 屋顶剖面线（厂房/仓库才有，住宅留白更像房子） */
      if (b.kind === 'factory' || b.kind === 'warehouse') {
        hatchRect(ctx, view, b.x, b.z, b.w, b.d, b.rot, 6, T.bldgLine, 0.55, Math.PI / 4);
      }
      /* 门：短粗线 */
      if (b.kind === 'house' || b.kind === 'main') {
        var dw = Math.min(3, b.w * 0.3);
        var dx = b.x + (long ? 0 : (b.w / 2)) * c - (long ? (b.d / 2) : 0) * s;
        var dz = b.z + (long ? 0 : (b.w / 2)) * s + (long ? (b.d / 2) : 0) * c;
        strokePath(ctx, [{ x: dx - dw / 2, z: dz }, { x: dx + dw / 2, z: dz }],
          view, T.bldgLine, 2.2, []);
      }
    }
  }

  /* 储罐：外圆 + 内圆 + 放射刻线 */
  function drawTanks(ctx, view, T, terr) {
    for (var i = 0; i < terr.tanks.length; i++) {
      var t = terr.tanks[i];
      var px = view.sx(t.x), pz = view.sz(t.z), r = t.r * view.ppm;
      if (!(r > 0.4)) continue;
      ctx.beginPath();
      ctx.fillStyle = T.bldg;
      ctx.arc(px, pz, r, 0, Math.PI * 2);
      ctx.fill();
      circleStroke(ctx, px, pz, r, T.bldgLine, 1.2);
      circleStroke(ctx, px, pz, r * 0.72, T.bldgLine, 0.7, [3, 4]);
      if (view.quality !== 'low') radialTicks(ctx, px, pz, r * 0.72, 8, T.bldgLine, 0.6, r * 0.2);
    }
  }

  /* 码头：矩形 + 板缝 */
  function drawPiers(ctx, view, T, terr) {
    for (var i = 0; i < terr.piers.length; i++) {
      var p = terr.piers[i];
      var pts = rectPts(p.x, p.z, p.w, p.d, p.rot);
      fillPath(ctx, pts, view, T.bldg);
      strokePath(ctx, pts, view, T.bldgLine, 1.1, [], true);
      if (view.quality === 'low') continue;
      var n = Math.max(2, Math.round(p.d / 4));
      for (var k = 1; k < n; k++) {
        var t = -p.d / 2 + (p.d / n) * k;
        strokePath(ctx, [{ x: p.x - p.w / 2, z: p.z + t }, { x: p.x + p.w / 2, z: p.z + t }],
          view, T.bldgLine, 0.6, []);
      }
    }
  }

  /* 阵地：跟着目标/防御长出来的那几栋 */
  function drawSites(ctx, view, T, terr, discovered) {
    for (var i = 0; i < terr.sites.length; i++) {
      var s = terr.sites[i];
      if (s.hidden && discovered && s.targetId && !discovered(s.targetId)) continue;
      if (s.type === 'compound') drawCompound(ctx, view, T, s);
      else if (s.type === 'tankfarm') drawTankfarm(ctx, view, T, s);
      else if (s.type === 'radar') drawRadarSite(ctx, view, T, s);
      else if (s.type === 'shed') drawShed(ctx, view, T, s);
      else if (s.type === 'revetment') drawRevetment(ctx, view, T, s);
      else if (s.type === 'mast') drawMast(ctx, view, T, s);
      else if (s.type === 'hive') drawHive(ctx, view, T, s);
    }
  }

  function drawCompound(ctx, view, T, s) {
    /* 围墙：矩形，门口留缺口 */
    var pts = rectPts(s.x, s.z, s.w, s.d, 0);
    strokePath(ctx, pts, view, T.bldgLine, 1.4, [], true);
    /* 围墙内侧再一道，做出墙厚 */
    var inner = rectPts(s.x, s.z, s.w - 2.4, s.d - 2.4, 0);
    strokePath(ctx, inner, view, T.bldgLine, 0.6, []);
    /* 大门 */
    if (s.gate) {
      var gw = 7;
      strokePath(ctx, [{ x: s.gate.x - gw / 2, z: s.gate.z }, { x: s.gate.x + gw / 2, z: s.gate.z }],
        view, T.land, 3.2, []);
      strokePath(ctx, [{ x: s.gate.x - gw / 2, z: s.gate.z }, { x: s.gate.x - gw / 2, z: s.gate.z - 3 }],
        view, T.bldgLine, 1, []);
      strokePath(ctx, [{ x: s.gate.x + gw / 2, z: s.gate.z }, { x: s.gate.x + gw / 2, z: s.gate.z - 3 }],
        view, T.bldgLine, 1, []);
    }
    for (var i = 0; i < (s.buildings || []).length; i++) {
      var b = s.buildings[i];
      var bp = rectPts(b.x, b.z, b.w, b.d, b.rot);
      fillPath(ctx, bp, view, T.bldg);
      strokePath(ctx, bp, view, T.bldgLine, 1.2, [], true);
      if (view.quality !== 'low') {
        hatchRect(ctx, view, b.x, b.z, b.w, b.d, b.rot, 5, T.bldgLine, 0.5, Math.PI / 4);
      }
    }
  }

  function drawTankfarm(ctx, view, T, s) {
    var pts = rectPts(s.x, s.z, s.w, s.d, 0);
    strokePath(ctx, pts, view, T.bldgLine, 1.3, [], true);
    /* 防火堤：内侧虚线 */
    var inner = rectPts(s.x, s.z, s.w - 5, s.d - 5, 0);
    strokePath(ctx, inner, view, T.bldgLine, 0.7, [5, 5]);
    for (var i = 0; i < (s.tanks || []).length; i++) {
      var t = s.tanks[i];
      var px = view.sx(t.x), pz = view.sz(t.z), r = t.r * view.ppm;
      if (!(r > 0.4)) continue;   /* 罐半径退化（目标太小）时整只罐子不画，绝不给 arc() 传负数 */
      ctx.beginPath();
      ctx.fillStyle = T.bldg;
      ctx.arc(px, pz, r, 0, Math.PI * 2);
      ctx.fill();
      circleStroke(ctx, px, pz, r, T.bldgLine, 1.2);
      circleStroke(ctx, px, pz, r * 0.7, T.bldgLine, 0.6, [3, 4]);
      if (view.quality !== 'low') radialTicks(ctx, px, pz, r * 0.7, 8, T.bldgLine, 0.55, r * 0.18);
    }
  }

  function drawRadarSite(ctx, view, T, s) {
    var px = view.sx(s.x), pz = view.sz(s.z), r = s.r * view.ppm;
    circleStroke(ctx, px, pz, r, T.bldgLine, 1.2);
    circleStroke(ctx, px, pz, r * 0.55, T.bldgLine, 0.7, [4, 5]);
    /* 天线杆：中心十字 + 小方 */
    strokePath(ctx, [{ x: s.x - 3, z: s.z }, { x: s.x + 3, z: s.z }], view, T.bldgLine, 1.4, []);
    strokePath(ctx, [{ x: s.x, z: s.z - 3 }, { x: s.x, z: s.z + 3 }], view, T.bldgLine, 1.4, []);
    if (s.hut) {
      var hp = rectPts(s.hut.x, s.hut.z, s.hut.w, s.hut.d, s.hut.rot);
      fillPath(ctx, hp, view, T.bldg);
      strokePath(ctx, hp, view, T.bldgLine, 1.1, [], true);
    }
  }

  function drawShed(ctx, view, T, s) {
    var pts = rectPts(s.x, s.z, s.w, s.d, 0);
    strokePath(ctx, pts, view, T.bldgLine, 1, [4, 4]);
    /* 车位分隔线 */
    if (view.quality !== 'low') {
      var n = 4;
      for (var k = 1; k < n; k++) {
        var t = -s.w / 2 + (s.w / n) * k;
        strokePath(ctx, [{ x: s.x + t, z: s.z - s.d / 2 }, { x: s.x + t, z: s.z + s.d / 2 }],
          view, T.bldgLine, 0.6, []);
      }
    }
  }

  function drawRevetment(ctx, view, T, s) {
    var px = view.sx(s.x), pz = view.sz(s.z), r = s.r * view.ppm;
    /* 土垒：外圈 + 内侧虚线 */
    circleStroke(ctx, px, pz, r, T.bldgLine, 1.2);
    circleStroke(ctx, px, pz, r - (s.berm || 4) * view.ppm, T.bldgLine, 0.7, [4, 5]);
    if (s.box) {
      var bp = rectPts(s.box.x, s.box.z, s.box.w, s.box.d, s.box.rot);
      fillPath(ctx, bp, view, T.bldg);
      strokePath(ctx, bp, view, T.bldgLine, 1.2, [], true);
      if (view.quality !== 'low') {
        hatchRect(ctx, view, s.box.x, s.box.z, s.box.w, s.box.d, s.box.rot, 4, T.bldgLine, 0.5, Math.PI / 4);
      }
    }
  }

  function drawMast(ctx, view, T, s) {
    var px = view.sx(s.x), pz = view.sz(s.z), r = s.r * view.ppm;
    circleStroke(ctx, px, pz, r, T.bldgLine, 0.8, [3, 5]);
    /* 三根拉线 */
    var n = s.guys || 3;
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2 - Math.PI / 2;
      strokePath(ctx, [{ x: s.x, z: s.z },
        { x: s.x + Math.cos(a) * s.r, z: s.z + Math.sin(a) * s.r }],
        view, T.bldgLine, 0.7, [2, 3]);
    }
    /* 杆：小圆 + 十字 */
    circleStroke(ctx, px, pz, Math.max(2, 1.6 * view.ppm), T.bldgLine, 1.4);
    strokePath(ctx, [{ x: s.x - 2.4, z: s.z }, { x: s.x + 2.4, z: s.z }], view, T.bldgLine, 1.2, []);
    strokePath(ctx, [{ x: s.x, z: s.z - 2.4 }, { x: s.x, z: s.z + 2.4 }], view, T.bldgLine, 1.2, []);
    if (s.hut) {
      var hp = rectPts(s.hut.x, s.hut.z, s.hut.w, s.hut.d, s.hut.rot);
      fillPath(ctx, hp, view, T.bldg);
      strokePath(ctx, hp, view, T.bldgLine, 1, [], true);
    }
  }

  function drawHive(ctx, view, T, s) {
    circleStroke(ctx, view.sx(s.x), view.sz(s.z), s.r * view.ppm, T.bldgLine, 0.8, [3, 5]);
    for (var i = 0; i < (s.cells || []).length; i++) {
      var c = s.cells[i];
      var px = view.sx(c.x), pz = view.sz(c.z), r = Math.max(1.8, c.r * view.ppm);
      if (!(r > 0.4)) continue;
      ctx.beginPath();
      ctx.fillStyle = T.bldg;
      ctx.arc(px, pz, r, 0, Math.PI * 2);
      ctx.fill();
      circleStroke(ctx, px, pz, r, T.bldgLine, 1);
    }
  }

  /* 地名：小字 + 引线 */
  function drawLabels(ctx, view, T, terr) {
    if (view.quality === 'low') return;
    for (var i = 0; i < terr.labels.length; i++) {
      var l = terr.labels[i];
      var px = view.sx(l.x), pz = view.sz(l.z);
      var size = Math.max(8, Math.min(13, (l.size || 9) * 1.15));
      ctx.font = size + 'px ' + MONO;
      ctx.fillStyle = T.label;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(l.text, px, pz);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }
  }

  /* --------------------------------------------------------------- 主入口 */
  function draw(ctx, terr, view) {
    if (!terr) return;
    var T = THEMES[view.theme] || THEMES.day;
    var q = view.quality || 'medium';

    /* 1 底：整块地 */
    ctx.fillStyle = T.land;
    ctx.fillRect(0, 0, view.w, view.h);

    /* 2 农田 */
    drawFields(ctx, view, T, terr);

    /* 3 水面 / 河流 */
    drawWater(ctx, view, T, terr);

    /* 4 树林 */
    drawWoods(ctx, view, T, terr);

    /* 5 硬化地面 */
    drawYards(ctx, view, T, terr);

    /* 6 道路 */
    drawRoads(ctx, view, T, terr);

    /* 7 建筑 */
    drawBuildings(ctx, view, T, terr);

    /* 8 储罐 / 码头 */
    drawTanks(ctx, view, T, terr);
    drawPiers(ctx, view, T, terr);

    /* 9 阵地 */
    drawSites(ctx, view, T, terr, view.discovered);

    /* 10 地名 */
    drawLabels(ctx, view, T, terr);
  }

  root.TERRAIN2D = {
    THEMES: THEMES,
    draw: draw,
    /* 供外部复用的小工具 */
    rectPts: rectPts,
    hatchRect: hatchRect,
    circleStroke: circleStroke,
    strokePath: strokePath
  };
})(typeof window !== 'undefined' ? window : globalThis);
