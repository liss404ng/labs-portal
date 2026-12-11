/* =============================================================
 * robot-lab-2d / js/world2d.js
 * 2D 俯视场景：关卡数据 → 碰撞体 → 静态地图缓存
 *
 * 设计要点（性能是这一版的第一目标）：
 *   1. 碰撞与射线求交的**数学部分与 3D 版逐行相同**，只是去掉了网格构建。
 *      circleBox / circleCyl / collide / raycast 全部照搬，所以
 *      「机器人撞不撞墙、声呐读数是多少」两个版本完全一致。
 *   2. 场景是静态的（墙和箱子不会动），所以整张地图只画一次，
 *      存进一张 offscreen canvas，之后每帧只做一次 drawImage。
 *      这是 2D 版最大的性能来源：把「几百次 fillRect」变成「一次 blit」。
 *   3. 画的时候用一个「世界单位」的变换矩阵（ctx.transform），
 *      这样所有坐标都能直接写米，不用到处乘 ppm。
 * ============================================================= */
(function (global) {
  'use strict';
  var RL = global.RL;
  var U = RL.util;
  var PI = Math.PI;

  /* ---------------- 主题 ----------------
   * 2D 俯视图没有光照，所以"立体感"全靠配色层次：
   *   outer  场地外面（比场内暗，形成第一眼的边界感）
   *   wall   围墙顶面 / wallSide 围墙侧面（伪 3D 的厚度）
   *   shadow 投影（压暗用）
   * 地砖颜色来自关卡数据（L.floor.color1/color2），不在这里定。
   */
  var THEMES = {
    /* 冷战电子屏：整套都是"磷光暗底 + 比底色亮一点的地板"。
     * 关键取舍：地板与场外底色的明度差只有一点点（12~20 级），
     * 边界靠围墙那一圈亮线交代，而不是靠大面积色块对比 ——
     * 这正是老师说的「对比度不用太大」。 */
    classroom: {
      dark: true,
      outer: '#1c2619',
      wall: '#5c6a4f', wallSide: '#37412f', wallCap: '#8b9a7c',
      grid: 'rgba(178,192,168,0.10)',
      goal: '#93b183', goalGlow: 'rgba(147,177,131,0.20)',
      shadow: 'rgba(0,0,0,0.38)',
      ink: '#b9c6ae'
    },
    warehouse: {
      dark: true,
      outer: '#1a2216',
      wall: '#566247', wallSide: '#333d2d', wallCap: '#829074',
      grid: 'rgba(178,192,168,0.11)',
      goal: '#93b183', goalGlow: 'rgba(147,177,131,0.20)',
      shadow: 'rgba(0,0,0,0.40)',
      ink: '#b9c6ae'
    },
    night: {
      /* 第 5 关"夜闯据点"：比其它关再暗一档。
       * 教学点还在（没装传感器就是看不见），但现在整屏本来就暗，
       * 所以这一关要靠"围墙更矮更暗 + 目标光圈更弱"来营造。 */
      dark: true,
      outer: '#0e140d',
      wall: '#3a4534', wallSide: '#212a1e', wallCap: '#5b6852',
      grid: 'rgba(178,192,168,0.09)',
      goal: '#84a276', goalGlow: 'rgba(132,162,118,0.18)',
      shadow: 'rgba(0,0,0,0.50)',
      ink: '#a9b79f'
    }
  };

  /* 伪 3D 的"高度压缩系数"：1 米高在俯视图上画多少米远。
   * 0.55 是试出来的——再大箱子会盖住后面的路，再小就没有立体感。 */
  var ZK = 0.55;

  /* 各 kind 的默认颜色（关卡数据里有 color 就用关卡的）。
   * 真正的缺省表在 data/levels.js 的 RL.PROP_KINDS 里，这里只是它的镜像，
   * 供老代码 / 未知 kind 兜底用；新物件加进 PROP_KINDS 即可，不必改这里。
   *
   * 配色原则：全部是"褪色的印刷油墨"，不用纯色。
   * 纸底是灰的，物件如果还是高饱和橙/蓝，画面立刻变成彩页，
   * 和整体制图风格打架；降饱和后靠深浅和线宽区分材质就够了。 */
  /* 地形底色的暗屏调色表（v2.3）。
   * 不能用 screenTone 走窄带：地毯原始色 #4a4538 太暗，压完几乎全黑，
   * 地图上看起来像挖了个洞。这里按"一眼能分出四种地"的目标直接给值。 */
  var TERRAIN_FILL = {
    floor: '#3b4438',
    carpet: '#4d5540',
    grass: '#3f5a3a',
    gravel: '#5c5342',
    wet: '#3d5560'
  };

  var KIND_COLOR = {
    box: '#8a8272', wall: '#9aa093', pallet: '#7f7764',
    cone: '#87695a', pillar: '#8b9088', cyl: '#76828c'
  };

  /** 取物件类型定义：优先 RL.PROP_KINDS（唯一真相源），否则退回内置 6 种 */
  function kindDef(kind) {
    var t = RL.PROP_KINDS;
    if (t && t[kind]) return t[kind];
    if (KIND_COLOR[kind]) return { name: kind, shape: (kind === 'cone' || kind === 'pillar' || kind === 'cyl') ? 'cyl' : 'box', color: KIND_COLOR[kind] };
    return null;
  }

  /* =============================================================
   *  碰撞数学（与 3D 版 world.js 完全一致）
   * ============================================================= */

  /** 点(圆) 与 旋转盒：转到盒体局部做 AABB，返回指向圆心的法线 */
  function circleBox(x, z, r, s, out) {
    var c = Math.cos(s.rot), sn = Math.sin(s.rot);
    var ex = x - s.cx, ez = z - s.cz;
    var lx = ex * c - ez * sn;
    var lz = ex * sn + ez * c;
    var hx = s.hx, hz = s.hz;
    var qx = lx < -hx ? -hx : (lx > hx ? hx : lx);
    var qz = lz < -hz ? -hz : (lz > hz ? hz : lz);
    var dx = lx - qx, dz = lz - qz;
    var d2 = dx * dx + dz * dz;
    if (d2 > r * r) { out.hit = false; out.pen = 0; return out; }

    var nlx, nlz, pen;
    if (d2 > 1e-10) {
      var d = Math.sqrt(d2);
      nlx = dx / d; nlz = dz / d;
      pen = r - d;
    } else {
      var ox = hx - Math.abs(lx);
      var oz = hz - Math.abs(lz);
      if (ox < oz) { nlx = lx < 0 ? -1 : 1; nlz = 0; pen = ox + r; }
      else { nlx = 0; nlz = lz < 0 ? -1 : 1; pen = oz + r; }
    }
    out.hit = true;
    out.nx = nlx * c + nlz * sn;
    out.nz = -nlx * sn + nlz * c;
    out.pen = pen;
    return out;
  }

  /** 圆 与 圆柱 */
  function circleCyl(x, z, r, s, out) {
    var dx = x - s.cx, dz = z - s.cz;
    var d2 = dx * dx + dz * dz;
    var rr = r + s.r;
    if (d2 > rr * rr) { out.hit = false; out.pen = 0; return out; }
    var d = Math.sqrt(d2);
    if (d > 1e-9) { out.nx = dx / d; out.nz = dz / d; }
    else { out.nx = 1; out.nz = 0; }
    out.hit = true;
    out.pen = rr - d;
    return out;
  }

  function circleSolid(x, z, r, s, out) {
    if (s.type === 'cyl') return circleCyl(x, z, r, s, out);
    return circleBox(x, z, r, s, out);
  }

  var _tmpOut = { hit: false, nx: 0, nz: 0, pen: 0 };

  /* =============================================================
   *  RL.World2D
   * ============================================================= */
  function World2D() {
    this.levelId = '';
    this.themeName = 'classroom';
    this.theme = THEMES.classroom;
    this.spawn = { x: 0, z: 0, yaw: 0 };
    this.goal = null;
    this.bounds = { minX: -10, maxX: 10, minZ: -8, maxZ: 8 };

    this.solids = [];
    this.obstacles = [];
    this._level = null;
    /* v2.3 地形块表（空 = 全硬地，老关卡行为不变） */
    this.terrain = [];
    this.terrainKinds = [];

    this.t = 0;
    this.quality = { shadows: true, grid: 1 };

    /* 静态地图缓存 */
    this.cache = null;          // offscreen canvas
    this.cacheCam = new RL.Cam2D();
    this.cacheRect = null;      // {wx0, wz0, wx1, wz1}
    this._cachePpm = 0;
  }

  var P = World2D.prototype;

  /* ---------------- 构建 ---------------- */
  P.build = function (levelId) {
    var levels = RL.LEVELS;
    if (!levels) {
      if (RL.log) RL.log('world2d.js: 未找到 RL.LEVELS，请先加载 data/levels.js');
      return this;
    }
    /* 第 7 关（自由创作）允许外部传入"正在编辑的草稿"。
     * 优先级：RL.LEVEL_OVERRIDES[id]（编辑器草稿） > RL.LEVELS[id]（预设模板）
     * 这样编辑器改一格就能让世界按草稿重建，而预设模板本身不被破坏。 */
    var ov = RL.LEVEL_OVERRIDES;
    var L = ov && ov[levelId] ? ov[levelId] : (levels.get ? levels.get(levelId) : levels[levelId]);
    if (!L) L = levels.line;

    this._level = L;
    this.levelId = L.id;
    this.themeName = L.theme || 'classroom';
    this.theme = THEMES[this.themeName] || THEMES.classroom;

    this.spawn = { x: L.spawn.x, z: L.spawn.z, yaw: L.spawn.yaw || 0 };
    this.goal = L.goal ? { x: L.goal.x, z: L.goal.z, r: L.goal.r } : null;
    this.bounds = {
      minX: L.bounds.minX, maxX: L.bounds.maxX,
      minZ: L.bounds.minZ, maxZ: L.bounds.maxZ
    };

    this._buildSolids(L);
    /* v2.3 地形：只是一张矩形块表，不进碰撞、不挡射线，
     * 只给 robot.step 提供速度/打滑/耗电的倍率，以及绘制时上色。 */
    this._buildTerrain(L);
    this._buildCache();
    return this;
  };

  /** 关卡 terrain → 规范化块表（老关卡没有这个字段就是空表 = 全硬地） */
  P._buildTerrain = function (L) {
    var T = RL.Terrain;
    this.terrain = (T && T.normAll) ? T.normAll(L.terrain) : [];
    this.terrainKinds = (T && T.kindsOf) ? T.kindsOf(this.terrain) : [];
    return this;
  };

  /** 某点脚下的地形。没有地形系统时返回 null，调用方按全 1.0 处理。 */
  P.terrainAt = function (x, z) {
    if (!RL.Terrain || !this.terrain || !this.terrain.length) return RL.TERRAIN.floor;
    return RL.Terrain.at(this.terrain, x, z);
  };

  /** 关卡 props → 碰撞体（与 3D 版 world.js:560-604 的尺寸规则逐条对齐） */
  P._buildSolids = function (L) {
    this.solids.length = 0;
    this.obstacles.length = 0;
    var props = L.props || [];

    for (var i = 0; i < props.length; i++) {
      var p = props[i];
      var def = kindDef(p.kind);
      if (!def) continue;   // 未知 kind：不画、不挡（编辑器导入脏数据时兜底）

      var solid;
      if (def.shape === 'cyl') {
        solid = {
          type: 'cyl', cx: p.x, cz: p.z,
          r: (p.r !== undefined ? p.r : def.r),
          h: (p.h !== undefined ? p.h : def.h)
        };
      } else {
        solid = {
          type: 'box', cx: p.x, cz: p.z,
          hx: (p.w !== undefined ? p.w : def.w) / 2,
          hz: (p.d !== undefined ? p.d : def.d) / 2,
          rot: p.rot || 0,
          h: (p.h !== undefined ? p.h : def.h)
        };
      }

      solid.kind = p.kind;
      solid.color = p.color || def.color || KIND_COLOR[p.kind] || '#b0a898';
      this.solids.push(solid);
      this.obstacles.push({
        kind: p.kind, x: p.x, z: p.z, solid: solid,
        index: this.solids.length - 1, label: p.label || ''
      });
    }
    return this;
  };

  /* =============================================================
   *  碰撞 / 射线（与 3D 版逐行相同，只是没了 mesh）
   * ============================================================= */
  P.collide = function (x, z, radius) {
    var r = radius > 0 ? radius : RL.CONFIG.robot.radius;
    var solids = this.solids;
    var nx = 0, nz = 0, pen = 0;
    var hit = false;

    for (var i = 0; i < solids.length; i++) {
      circleSolid(x, z, r, solids[i], _tmpOut);
      if (!_tmpOut.hit || _tmpOut.pen <= 0) continue;
      hit = true;
      nx += _tmpOut.nx * _tmpOut.pen;
      nz += _tmpOut.nz * _tmpOut.pen;
      if (_tmpOut.pen > pen) pen = _tmpOut.pen;
    }

    var b = this.bounds;
    if (x > b.maxX) { hit = true; nx -= (x - b.maxX); if (x - b.maxX > pen) pen = x - b.maxX; }
    else if (x < b.minX) { hit = true; nx += (b.minX - x); if (b.minX - x > pen) pen = b.minX - x; }
    if (z > b.maxZ) { hit = true; nz -= (z - b.maxZ); if (z - b.maxZ > pen) pen = z - b.maxZ; }
    else if (z < b.minZ) { hit = true; nz += (b.minZ - z); if (b.minZ - z > pen) pen = b.minZ - z; }

    if (!hit) return { hit: false, nx: 0, nz: 0, pen: 0 };
    var len = Math.sqrt(nx * nx + nz * nz);
    if (len > 1e-9) { nx /= len; nz /= len; }
    else { nx = 1; nz = 0; }
    return { hit: true, nx: nx, nz: nz, pen: pen };
  };

  /**
   * 只取"陷得最深"的那一个实体的法线。
   *
   * collide() 把所有实体的法线按穿透量加权求和，这在两个障碍物夹住机器人时
   * 会互相抵消（法线接近相反 → 长度为 0 → 兜底成 (1,0)），于是机器人被
   * 沿着一个随机方向推出去，看起来就是"穿过了障碍物"。
   * 单独给出最深的那个法线，让调用方可以优先按它解算，推出去的方向一定是
   * "从最深的那堵墙往外"，不会两头互相抵消。
   */
  P.collideWorst = function (x, z, radius) {
    var r = radius > 0 ? radius : RL.CONFIG.robot.radius;
    var solids = this.solids;
    var bestPen = 0, bnx = 0, bnz = 0, hit = false;

    for (var i = 0; i < solids.length; i++) {
      circleSolid(x, z, r, solids[i], _tmpOut);
      if (!_tmpOut.hit || _tmpOut.pen <= bestPen) continue;
      hit = true;
      bestPen = _tmpOut.pen;
      bnx = _tmpOut.nx; bnz = _tmpOut.nz;
    }

    /* 越界也要参与比较：贴墙时边界往往才是陷得最深的那一面 */
    var b = this.bounds;
    var pen;
    if (x > b.maxX) { pen = x - b.maxX; if (pen > bestPen) { bestPen = pen; bnx = -1; bnz = 0; hit = true; } }
    else if (x < b.minX) { pen = b.minX - x; if (pen > bestPen) { bestPen = pen; bnx = 1; bnz = 0; hit = true; } }
    if (z > b.maxZ) { pen = z - b.maxZ; if (pen > bestPen) { bestPen = pen; bnx = 0; bnz = -1; hit = true; } }
    else if (z < b.minZ) { pen = b.minZ - z; if (pen > bestPen) { bestPen = pen; bnx = 0; bnz = 1; hit = true; } }

    if (!hit) return { hit: false, nx: 0, nz: 0, pen: 0 };
    return { hit: true, nx: bnx, nz: bnz, pen: bestPen };
  };

  P.raycast = function (x, z, dirX, dirZ, maxDist) {
    var len = Math.sqrt(dirX * dirX + dirZ * dirZ);
    if (len < 1e-9) return { dist: maxDist, nx: -dirX, nz: -dirZ, hitId: -1 };
    var ux = dirX / len, uz = dirZ / len;
    var maxD = maxDist > 0 ? maxDist : 0;

    var best = maxD;
    var bnx = -ux, bnz = -uz;
    var bestId = -1;

    var solids = this.solids;
    var i, s;

    for (i = 0; i < solids.length; i++) {
      s = solids[i];
      var ddx = s.cx - x, ddz = s.cz - z;
      var br = (s.type === 'cyl') ? s.r : Math.sqrt(s.hx * s.hx + s.hz * s.hz);
      var reach = best + br;
      var dc2 = ddx * ddx + ddz * ddz;
      if (dc2 > reach * reach) continue;
      if (ddx * ux + ddz * uz < -br) continue;

      var t, tnx, tnz;
      if (s.type === 'cyl') {
        /* 射线-圆求交的标准解：
         *   设 d = 圆心 - 起点，b = d·u，c = |d|² - r²
         *   方程 t² - 2b·t + c = 0  →  t = b ± sqrt(b² - c)
         * 这里曾经把 t 写成 "-b ± sqrt(b²-c)"，符号反了 —— 结果所有圆柱
         * （立柱/锥桶/油桶）都解出负数 t 被当成"没打到"，声呐和雷达对它们
         * 完全失明。第 5 关 40 件障碍里 20 件是圆柱，所以那一关所有避障
         * 程序都像"瞎了"一样直直撞上去。3D 版同一个公式也有同样的错。 */
        var bq = ddx * ux + ddz * uz;
        var cq = dc2 - s.r * s.r;
        var disc = bq * bq - cq;
        if (disc < 0) continue;              // 射线错过了圆
        var sq = Math.sqrt(disc);
        t = bq - sq;                         // 近交点
        if (t < 0) t = bq + sq;              // 起点在圆内：取远交点
        if (t < 0 || t >= best) continue;
        var hx2 = x + ux * t - s.cx;
        var hz2 = z + uz * t - s.cz;
        var hl = Math.sqrt(hx2 * hx2 + hz2 * hz2);
        if (hl < 1e-9) continue;
        tnx = hx2 / hl; tnz = hz2 / hl;
      } else {
        var c = Math.cos(s.rot), sn = Math.sin(s.rot);
        var ex = x - s.cx, ez = z - s.cz;
        var lx = ex * c - ez * sn;
        var lz = ex * sn + ez * c;
        var ldx = ux * c - uz * sn;
        var ldz = ux * sn + uz * c;

        var tmin = -Infinity, tmax = Infinity;
        var axis = 0, sign = 1;

        if (Math.abs(ldx) < 1e-9) {
          if (lx < -s.hx || lx > s.hx) continue;
        } else {
          var inv = 1 / ldx;
          var t1 = (-s.hx - lx) * inv;
          var t2 = (s.hx - lx) * inv;
          if (t1 > t2) { var tt = t1; t1 = t2; t2 = tt; }
          if (t1 > tmin) { tmin = t1; axis = 1; sign = ldx > 0 ? -1 : 1; }
          if (t2 < tmax) tmax = t2;
        }
        if (Math.abs(ldz) < 1e-9) {
          if (lz < -s.hz || lz > s.hz) continue;
        } else {
          var inv2 = 1 / ldz;
          var s1 = (-s.hz - lz) * inv2;
          var s2 = (s.hz - lz) * inv2;
          if (s1 > s2) { var ss = s1; s1 = s2; s2 = ss; }
          if (s1 > tmin) { tmin = s1; axis = 2; sign = ldz > 0 ? -1 : 1; }
          if (s2 < tmax) tmax = s2;
        }

        if (tmin > tmax || tmax < 0) continue;
        t = tmin < 0 ? 0 : tmin;
        if (t >= best) continue;

        var nlx = axis === 1 ? sign : 0;
        var nlz = axis === 2 ? sign : 0;
        tnx = nlx * c + nlz * sn;
        tnz = -nlx * sn + nlz * c;
      }

      best = t; bnx = tnx; bnz = tnz; bestId = i;
    }

    /* 外圈四面墙 */
    var b = this.bounds;
    var base0 = solids.length;
    var tSide;

    if (ux > 1e-9) {
      tSide = (b.maxX - x) / ux;
      if (tSide >= 0 && tSide < best) { best = tSide; bnx = -1; bnz = 0; bestId = base0 + 0; }
    } else if (ux < -1e-9) {
      tSide = (b.minX - x) / ux;
      if (tSide >= 0 && tSide < best) { best = tSide; bnx = 1; bnz = 0; bestId = base0 + 1; }
    }
    if (uz > 1e-9) {
      tSide = (b.maxZ - z) / uz;
      if (tSide >= 0 && tSide < best) { best = tSide; bnx = 0; bnz = -1; bestId = base0 + 2; }
    } else if (uz < -1e-9) {
      tSide = (b.minZ - z) / uz;
      if (tSide >= 0 && tSide < best) { best = tSide; bnx = 0; bnz = 1; bestId = base0 + 3; }
    }

    if (bestId < 0) return { dist: maxD, nx: -ux, nz: -uz, hitId: -1 };
    return { dist: best, nx: bnx, nz: bnz, hitId: bestId };
  };

  P.isGoalReached = function (x, z) {
    if (!this.goal) return false;
    var dx = x - this.goal.x, dz = z - this.goal.z;
    var r = this.goal.r;
    return dx * dx + dz * dz <= r * r;
  };

  P.isFree = function (x, z, radius) {
    return !this.collide(x, z, radius).hit;
  };

  P.update = function (dt) { this.t += dt; };

  P.setQuality = function (q) {
    if (!q) return this;
    var changed = (this.quality.grid !== (q.grid || 1)) || (this.quality.shadows !== !!q.shadows);
    this.quality = { shadows: !!q.shadows, grid: q.grid || 1 };
    /* 网格密度变了要重画缓存（网格是静态层的一部分） */
    if (changed && this._level) this._buildCache();
    return this;
  };

  /* =============================================================
   *  静态地图缓存
   * ============================================================= */

  /** 把世界坐标变换设成"1 单位 = 1 米"，之后所有绘制都能直接写米 */
  function setWorldTransform(ctx, cam, extraPpm) {
    var ppm = cam.ppm;
    ctx.setTransform(ppm, 0, 0, ppm, cam.w * 0.5 - cam.cx * ppm, cam.h * 0.5 - cam.cz * ppm);
  }

  P._buildCache = function () {
    var L = this._level;
    if (!L || !global.document) return;

    var b = this.bounds;
    var th = this.theme;

    /* 缓存覆盖的世界范围：场地 + 围墙 + 一点余量 */
    var wallT = 0.55;                         // 围墙厚度（米）
    var maxH = 0.55;                          // 最高的 prop，用来给伪 3D 留头
    for (var i = 0; i < this.solids.length; i++) {
      if (this.solids[i].h > maxH) maxH = this.solids[i].h;
    }
    var padTop = maxH * ZK + 0.6;

    var wx0 = b.minX - wallT - 0.8;
    var wx1 = b.maxX + wallT + 0.8;
    var wz0 = b.minZ - wallT - 0.8 - padTop;
    var wz1 = b.maxZ + wallT + 0.8;

    var wm = wx1 - wx0, hm = wz1 - wz0;

    /* 缓存分辨率：够清晰但要控住内存。
     * 上限 400 万像素（约 16MB），典型 26×22m 的场地拿到 70 ppm 左右，
     * 而正常取景只要 35~40 ppm，所以放大到 2 倍也不糊。 */
    var MAXPX = 4.0e6;
    var ppm = Math.min(96, Math.sqrt(MAXPX / (wm * hm)));
    ppm = Math.max(24, ppm);

    var cw = Math.round(wm * ppm);
    var ch = Math.round(hm * ppm);

    var cv = this.cache;
    if (!cv) { cv = this.cache = global.document.createElement('canvas'); }
    cv.width = cw; cv.height = ch;

    var ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    /* 缓存自己用一个临时相机，居中到这块范围 */
    var cam = this.cacheCam;
    cam.resize(cw, ch);
    cam.set((wx0 + wx1) * 0.5, (wz0 + wz1) * 0.5, ppm);

    this.cacheRect = { wx0: wx0, wz0: wz0, wx1: wx1, wz1: wz1 };
    this._cachePpm = ppm;

    this._paintStatic(ctx, cam, L, th, wallT);
    return this;
  };

  /** 真正把静态图层画出来（全部用米作单位） */
  P._paintStatic = function (ctx, cam, L, th, wallT) {
    var b = this.bounds;
    var self = this;
    var gridEvery = this.quality.grid || 1;

    /* ---- 1. 场地外底色 ---- */
    setWorldTransform(ctx, cam);
    var r0 = this.cacheRect;
    ctx.fillStyle = th.outer;
    ctx.fillRect(r0.wx0, r0.wz0, r0.wx1 - r0.wx0, r0.wz1 - r0.wz0);

    /* ---- 2. 地板 + 地砖 ---- */
    var fd = L.floor || {};
    var tile = fd.tile || 1.2;
    /* 关卡数据里的地砖色是浅纸色，这里压进 22~32 的暗带。
     * 两色的相对明暗关系保留，所以棋盘格仍然看得见，只是不再刺眼。 */
    var c1 = screenTone(fd.color1 || '#cfc4ab', 60, 74);
    var c2 = screenTone(fd.color2 || '#a89c81', 47, 59);

    var fx0 = b.minX - wallT, fx1 = b.maxX + wallT;
    var fz0 = b.minZ - wallT, fz1 = b.maxZ + wallT;

    ctx.fillStyle = c1;
    ctx.fillRect(fx0, fz0, fx1 - fx0, fz1 - fz0);

    /* 棋盘格：一格一条填充，数量 = (宽/砖) × (高/砖)，典型 26×22/1.4 ≈ 290 格。
     * 只在画缓存时做一次，所以可以放心用高密度。 */
    var nx = Math.ceil((fx1 - fx0) / tile);
    var nz = Math.ceil((fz1 - fz0) / tile);
    ctx.fillStyle = c2;
    for (var ix = 0; ix < nx; ix++) {
      for (var iz = 0; iz < nz; iz++) {
        if ((ix + iz) % 2 === 0) continue;
        var tx = fx0 + ix * tile;
        var tz = fz0 + iz * tile;
        var tw = Math.min(tile, fx1 - tx);
        var th2 = Math.min(tile, fz1 - tz);
        if (tw <= 0 || th2 <= 0) continue;
        ctx.fillRect(tx, tz, tw, th2);
      }
    }

    /* ---- 2b. 地形块（v2.3） ----
     * 地形不是物体：它不挡路、不挡传感器，只是地面"材质"变了。
     * 所以画在地砖之上、网格线之下 —— 网格线压在地形上面时，
     * 学生更容易看出"区域边界是直的"。 */
    var tps = this.terrain;
    if (tps && tps.length) {
      for (var ti = 0; ti < tps.length; ti++) {
        var tp = tps[ti];
        var tc = TERRAIN_FILL[tp.kind] || screenTone(tp.def.color || '#4a4a44', 66, 92);
        ctx.fillStyle = tc;
        ctx.fillRect(tp.x0, tp.z0, tp.x1 - tp.x0, tp.z1 - tp.z0);
        this._paintTerrainHatch(ctx, tp, cam);
      }
    }

    /* ---- 3. 网格线 ---- */
    if (gridEvery < 4) {
      ctx.strokeStyle = th.grid;
      ctx.lineWidth = 1 / cam.ppm;
      var step = tile * gridEvery;
      ctx.beginPath();
      for (var gx = fx0; gx <= fx1 + 1e-6; gx += step) {
        ctx.moveTo(gx, fz0); ctx.lineTo(gx, fz1);
      }
      for (var gz = fz0; gz <= fz1 + 1e-6; gz += step) {
        ctx.moveTo(fx0, gz); ctx.lineTo(fx1, gz);
      }
      ctx.stroke();
    }

    /* ---- 3b. 地砖勾缝 ----
     * 只有两种交错的颜色时，俯视图看着像一块布；补一圈极细的缝
     * 立刻就能读出"这是一块一块铺的地板"。只在缓存里画一次，白送。 */
    if (cam.ppm >= 26) {
      ctx.strokeStyle = 'rgba(18,18,14,0.13)';
      ctx.lineWidth = Math.max(0.016, 1 / cam.ppm);
      ctx.beginPath();
      for (var sx = fx0; sx <= fx1 + 1e-6; sx += tile) {
        ctx.moveTo(sx, fz0); ctx.lineTo(sx, fz1);
      }
      for (var sz = fz0; sz <= fz1 + 1e-6; sz += tile) {
        ctx.moveTo(fx0, sz); ctx.lineTo(fx1, sz);
      }
      ctx.stroke();
    }

    /* ---- 4. 出生点记号 ----
     * 制图风格里"起点"就是一个空心圆圈 + 一根朝向线，
     * 不用发光、不用实心填充。 */
    var sp = this.spawn;
    ctx.strokeStyle = th.ink;
    ctx.lineWidth = 0.030;
    ctx.beginPath();
    ctx.arc(sp.x, sp.z, 0.40, 0, PI * 2);
    ctx.stroke();
    /* 朝向线 + 箭头（细线，不是实心三角） */
    var ax = sp.x + Math.cos(sp.yaw) * 0.62;
    var az = sp.z + Math.sin(sp.yaw) * 0.62;
    ctx.beginPath();
    ctx.moveTo(sp.x, sp.z);
    ctx.lineTo(ax, az);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ax, az);
    ctx.lineTo(sp.x + Math.cos(sp.yaw + 2.6) * 0.22, sp.z + Math.sin(sp.yaw + 2.6) * 0.22);
    ctx.lineTo(sp.x + Math.cos(sp.yaw - 2.6) * 0.22, sp.z + Math.sin(sp.yaw - 2.6) * 0.22);
    ctx.closePath();
    ctx.fillStyle = th.ink;
    ctx.fill();
    /* 圈心一个 2px 的小点，方便教师在投影上指位置 */
    ctx.beginPath();
    ctx.arc(sp.x, sp.z, 0.055, 0, PI * 2);
    ctx.fill();

    /* ---- 4b. 四角套准十字 ----
     * 参考图里最标志性的一笔：图纸四角各一个十字准星。
     * 画在场地外框的四个角上，提示"这是一张有边界的图"。 */
    var arms = 0.42;
    var gap = 0.16;
    ctx.strokeStyle = th.ink;
    ctx.lineWidth = 0.026;
    var corners = [
      [fx0, fz0], [fx1, fz0], [fx0, fz1], [fx1, fz1]
    ];
    ctx.beginPath();
    for (var ci = 0; ci < corners.length; ci++) {
      var ccx = corners[ci][0], ccz = corners[ci][1];
      var sxs = ccx === fx0 ? 1 : -1;
      var szs = ccz === fz0 ? 1 : -1;
      ctx.moveTo(ccx + sxs * gap, ccz);
      ctx.lineTo(ccx + sxs * (gap + arms), ccz);
      ctx.moveTo(ccx, ccz + szs * gap);
      ctx.lineTo(ccx, ccz + szs * (gap + arms));
    }
    ctx.stroke();

    /* ---- 5. 围墙 ----
     * 注意：障碍物和文字标签**不再**进静态缓存。
     * 它们必须每帧按 z 与机器人交错绘制，否则机器人永远压在障碍物上面
     * （这正是"机器人跑到障碍物图层上方"的原因）。见 drawProps / drawLabels。 */
    this._paintWalls(ctx, b, th, wallT);
  };

  /* =============================================================
   *  每帧的障碍物层（与机器人做深度交错）
   * ============================================================= */

  /**
   * 画 z 落在 [zLo, zHi) 区间里的障碍物，内部按 cz 从远到近排序。
   * 调用方把机器人夹在两次调用中间：
   *   drawProps(-Inf, robot.z) → 机器人 → drawProps(robot.z, +Inf)
   * 这样机器人站在箱子后面就会被箱子挡住，站在前面就挡住箱子。
   */
  P.drawProps = function (ctx, cam, zLo, zHi) {
    var solids = this.solids;
    if (!solids.length) return;
    var list = [];
    for (var i = 0; i < solids.length; i++) {
      var s = solids[i];
      if (s.cz >= zLo && s.cz < zHi) list.push(s);
    }
    if (!list.length) return;
    list.sort(function (a, c) { return a.cz - c.cz; });
    var th = this.theme;
    var ppm = cam ? cam.ppm : 48;
    /* _paintProp 用的是世界坐标（米），而调用方的 ctx 处在像素空间
     * （左上角原点、单位为屏幕像素），所以这里必须自己套一次世界变换，
     * 画完再还原，别把后续的像素级绘制（机器人/传感器）搞乱。 */
    ctx.save();
    setWorldTransform(ctx, cam);
    for (var k = 0; k < list.length; k++) this._paintProp(ctx, list[k], th, ppm);
    ctx.restore();
  };

  /** 文字标签：必须画在障碍物和机器人之后，否则会被盖住 */
  P.drawLabels = function (ctx, cam) {
    this._paintLabels(ctx, cam, this.theme);
  };

  /* 画盒子/圆柱时复用的角点缓冲，避免每帧生成临时对象 */
  var _bx = new Float64Array(4), _bz = new Float64Array(4);
  var _tx = new Float64Array(4), _tz = new Float64Array(4);
  var _nxL = [0, 1, 0, -1], _nzL = [-1, 0, 1, 0];

  /**
   * 画一个障碍物：接地阴影 + 按形状分派。
   *
   * 关键点：**侧面不能靠画一个整体偏移的矩形糊弄** —— 那样做出来的
   * "侧面"方向会跟着 box 的 rot 一起转，两个箱子会朝不同方向投影，
   * 看起来就"邪"。正确做法是把底面四个角点算成世界坐标，顶面 = 同一组
   * 角点整体上移 lift，然后只填**法线朝观察者**的那几条边（nz > 0）。
   *
   * 配色改成了单色制图：形状由线的走向和明度层次读出来，
   * 不再依赖渐变和白色高光。缩得很小时（ppm < 22）退化成平色块。
   */

  /* 地形纹理：只在静态缓存里画一次，所以可以画得密一点。
   * 目的不是"好看"，是让学生一眼分出这片地和那片地不是同一种材质：
   *   碎石 = 小十字 / 草皮 = 小竖簇 / 地毯 = 点阵 / 湿滑 = 波浪线 */
  P._paintTerrainHatch = function (ctx, tp, cam) {
    var kind = tp.kind;
    var w = tp.x1 - tp.x0, h = tp.z1 - tp.z0;
    var step = kind === 'gravel' ? 0.34 : (kind === 'carpet' ? 0.30 : 0.42);
    /* 注意：这个函数跑在已经 setWorldTransform 过的上下文里，
     * 也就是「1 个绘图单位 = 1 米」，所以线宽/半径都要用米做单位。
     * 早先误写成 cam.px(...)（0.010 米被当成 0.96 个单位），
     * 地毯的点阵半径变成了一个 0.4+ 米的圆，整块地被糊成一片黑。 */
    var lw = 0.012;
    ctx.save();
    ctx.beginPath();
    ctx.rect(tp.x0, tp.z0, w, h);
    ctx.clip();
    ctx.strokeStyle = 'rgba(24,30,22,0.30)';
    ctx.lineWidth = lw;
    var x, z, i, j;
    if (kind === 'gravel') {
      /* 小十字：撒石子的感觉 */
      var nx = Math.floor(w / step), nz = Math.floor(h / step);
      for (i = 0; i < nx; i++) {
        for (j = 0; j < nz; j++) {
          var gx = tp.x0 + (i + 0.5) * step + ((i * 7 + j * 13) % 5 - 2) * 0.012;
          var gz = tp.z0 + (j + 0.5) * step + ((i * 11 + j * 5) % 5 - 2) * 0.012;
          var d = 0.035;
          ctx.beginPath();
          ctx.moveTo(gx - d, gz); ctx.lineTo(gx + d, gz);
          ctx.moveTo(gx, gz - d); ctx.lineTo(gx, gz + d);
          ctx.stroke();
        }
      }
    } else if (kind === 'grass') {
      /* 竖簇：三根小草 */
      var nx2 = Math.floor(w / step), nz2 = Math.floor(h / step);
      for (i = 0; i < nx2; i++) {
        for (j = 0; j < nz2; j++) {
          var bx = tp.x0 + (i + 0.5) * step, bz = tp.z0 + (j + 0.5) * step;
          for (var k = -1; k <= 1; k++) {
            ctx.beginPath();
            ctx.moveTo(bx + k * 0.045, bz + 0.05);
            ctx.lineTo(bx + k * 0.075, bz - 0.05);
            ctx.stroke();
          }
        }
      }
    } else if (kind === 'carpet') {
      /* 点阵 */
      var nx3 = Math.floor(w / step), nz3 = Math.floor(h / step);
      for (i = 0; i < nx3; i++) {
        for (j = 0; j < nz3; j++) {
          ctx.beginPath();
          ctx.arc(tp.x0 + (i + 0.5) * step, tp.z0 + (j + 0.5) * step, 0.030, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(24,30,22,0.30)';
          ctx.fill();
        }
      }
    } else if (kind === 'wet') {
      /* 波浪线：水膜的暗示 */
      ctx.strokeStyle = 'rgba(170,196,204,0.16)';
      ctx.lineWidth = 0.016;
      var rows = Math.floor(h / 0.55);
      for (j = 0; j <= rows; j++) {
        var z2 = tp.z0 + j * 0.55;
        ctx.beginPath();
        for (i = 0; i <= 24; i++) {
          var xx = tp.x0 + (w * i) / 24;
          var yy = z2 + Math.sin(i * 0.9 + j * 1.7) * 0.06;
          if (i === 0) ctx.moveTo(xx, yy); else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
      }
    }
    ctx.restore();

    /* 区块边框：一条很淡的亮线，告诉学生"这里是分界线" */
    ctx.strokeStyle = 'rgba(196,210,186,0.20)';
    ctx.lineWidth = 0.014;
    ctx.strokeRect(tp.x0, tp.z0, w, h);
  };

  P._paintProp = function (ctx, s, th, ppm) {
    var h = s.h || 0.5;
    var lift = h * ZK;             // 顶面相对地面的上移量（米）
    var flat = ppm !== undefined && ppm < 22;   // 缩太小就别画细节了

    /* ---- 接地阴影：一个偏移的淡色轮廓，不做模糊 ----
     * 制图风格里阴影只用来"把物体压在地上"，不是光源模拟。 */
    ctx.fillStyle = th.shadow;
    if (s.type === 'cyl') {
      ctx.beginPath();
      ctx.ellipse(s.cx + 0.06, s.cz + 0.06, s.r * 1.02, s.r * 0.92, 0, 0, PI * 2);
      ctx.fill();
    } else {
      ctx.save();
      ctx.translate(s.cx + 0.06, s.cz + 0.06);
      ctx.rotate(s.rot);
      ctx.fillRect(-s.hx, -s.hz, s.hx * 2, s.hz * 2);
      ctx.restore();
    }

    /* 亮 = 高（立柱最亮、托盘最暗），暗屏上靠这一层明度差区分体量 */
    var col = screenTone(s.color || '#a09a8c', 104, 176);
    if (s.type === 'cyl') paintCyl(ctx, s, col, lift, flat);
    else paintBox(ctx, s, col, lift, flat);
  };

  /**
   * 方形柱体：四个世界角点 → 挤出的侧面 + 顶面。
   *
   * 制图风格的三条规则（替换掉原来的渐变/高光）：
   *   1. 每个面只有**一个平色**，靠"顶面浅、侧面深、越朝观察者越深"区分；
   *   2. 所有边界都是 1px 墨线，线比面重要 —— 形状是线读出来的，不是靠明暗；
   *   3. 不用白色高光、不用径向渐变，避免出现"塑料感"。
   */
  function paintBox(ctx, s, col, lift, flat) {
    var c = Math.cos(s.rot), sn = Math.sin(s.rot);
    var hx = s.hx, hz = s.hz;
    var i, lx, lz;

    /* 底面 4 角（顺序：-x-z, +x-z, +x+z, -x+z）与对应的顶面角点 */
    for (i = 0; i < 4; i++) {
      lx = (i === 0 || i === 3) ? -hx : hx;
      lz = (i === 0 || i === 1) ? -hz : hz;
      _bx[i] = s.cx + lx * c - lz * sn;
      _bz[i] = s.cz + lx * sn + lz * c;
      _tx[i] = _bx[i];
      _tz[i] = _bz[i] - lift;
    }

    /* ---- 侧面：只看得到法线朝 +Z（屏幕下方、也就是朝观察者）的两个面 ---- */
    var vis = [], visNz = [];
    for (i = 0; i < 4; i++) {
      var nz = _nxL[i] * sn + _nzL[i] * c;   // 法线旋转到世界坐标的 z 分量
      if (nz > 1e-4) { vis.push(i); visNz.push(nz); }
    }
    /* 离观察者远的先画（质心 z 小的先画） */
    if (vis.length > 1) {
      var cen = [];
      for (i = 0; i < vis.length; i++) {
        var e = vis[i], e2 = (e + 1) % 4;
        cen.push({ k: i, z: _bz[e] + _bz[e2] });
      }
      cen.sort(function (a, b) { return a.z - b.z; });
      var nv = [], nn = [];
      for (i = 0; i < cen.length; i++) { nv.push(vis[cen[i].k]); nn.push(visNz[cen[i].k]); }
      vis = nv; visNz = nn;
    }

    /* 侧面统一压暗，两个可见面之间留一档色差（不靠渐变） */
    for (i = 0; i < vis.length; i++) {
      var a = vis[i], b2 = (a + 1) % 4;
      var tone = -0.40 + 0.18 * visNz[i];
      ctx.fillStyle = shade(col, tone);
      ctx.beginPath();
      ctx.moveTo(_tx[a], _tz[a]);
      ctx.lineTo(_tx[b2], _tz[b2]);
      ctx.lineTo(_bx[b2], _bz[b2]);
      ctx.lineTo(_bx[a], _bz[a]);
      ctx.closePath();
      ctx.fill();
      if (!flat) {
        ctx.strokeStyle = shade(col, -0.62);
        ctx.lineWidth = 0.014;
        ctx.stroke();
      }
    }

    /* ---- 顶面：单色浅填 + 墨线勾边 ---- */
    ctx.beginPath();
    ctx.moveTo(_tx[0], _tz[0]);
    ctx.lineTo(_tx[1], _tz[1]);
    ctx.lineTo(_tx[2], _tz[2]);
    ctx.lineTo(_tx[3], _tz[3]);
    ctx.closePath();
    ctx.fillStyle = shade(col, 0.14);
    ctx.fill();

    if (!flat) {
      ctx.strokeStyle = shade(col, -0.62);
      ctx.lineWidth = 0.018;
      ctx.stroke();
    }
  }

  /** 圆柱：平色侧面 + 平色顶面 + 一圈墨线 + 一条竖向细亮线（暗示曲率） */
  function paintCyl(ctx, s, col, lift, flat) {
    var r = s.r, ry = r * 0.92;
    var cx = s.cx, cz = s.cz;
    var topZ = cz - lift;

    /* ---- 侧面 ---- */
    ctx.beginPath();
    ctx.ellipse(cx, cz, r, ry, 0, 0, PI);
    ctx.lineTo(cx - r, topZ);
    ctx.ellipse(cx, topZ, r, ry, 0, PI, 0, true);
    ctx.closePath();
    ctx.fillStyle = shade(col, -0.30);
    ctx.fill();
    if (!flat) {
      ctx.strokeStyle = shade(col, -0.62);
      ctx.lineWidth = 0.014;
      ctx.stroke();
    }

    /* ---- 侧面一条竖向细线：不是高光，是"素线"，
     * 制图里圆柱就是靠这条线看出是圆的 ---- */
    if (!flat) {
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.46, cz + ry * 0.72);
      ctx.lineTo(cx - r * 0.46, topZ - ry * 0.72);
      ctx.strokeStyle = shade(col, -0.46);
      ctx.lineWidth = 0.010;
      ctx.stroke();
    }

    /* ---- 顶面 ---- */
    ctx.beginPath();
    ctx.ellipse(cx, topZ, r, ry, 0, 0, PI * 2);
    ctx.fillStyle = shade(col, 0.12);
    ctx.fill();

    if (!flat) {
      ctx.strokeStyle = shade(col, -0.62);
      ctx.lineWidth = 0.018;
      ctx.stroke();
      /* 顶面圆心一个小点 + 一条半径线，像图纸上的定位圆 */
      ctx.beginPath();
      ctx.moveTo(cx, topZ);
      ctx.lineTo(cx + r * 0.62, topZ - ry * 0.62);
      ctx.strokeStyle = shade(col, -0.44);
      ctx.lineWidth = 0.009;
      ctx.stroke();
    }
  }

  /**
   * 围墙：一圈有厚度的带子。
   *
   * 制图风格的做法是把"厚度"交给**两条平行线 + 中间平色**，
   * 而不是交给渐变。原来那圈内侧落影渐变在浅纸底上会变成一团脏灰，
   * 现在改成：墙带平色填充 → 内外两条墨线 → 顶上一条更浅的压顶带。
   * 想强调"撞不出去的边界"这个信息，靠的是那条更重的内沿墨线。
   */
  P._paintWalls = function (ctx, b, th, wallT) {
    var x0 = b.minX - wallT, x1 = b.maxX + wallT;
    var z0 = b.minZ - wallT, z1 = b.maxZ + wallT;
    var w = b.maxX - b.minX, h = b.maxZ - b.minZ;

    /* 墙体：平色四条带 */
    ctx.fillStyle = th.wallSide;
    ctx.fillRect(x0, z0, x1 - x0, wallT);
    ctx.fillRect(x0, b.maxZ, x1 - x0, wallT);
    ctx.fillRect(x0, b.minZ, wallT, h);
    ctx.fillRect(b.maxX, b.minZ, wallT, h);

    /* 压顶：比侧面亮一档，缩进半条带宽，读起来像"墙有个顶面" */
    var cap = wallT * 0.52;
    ctx.fillStyle = th.wall;
    ctx.fillRect(x0, z0, x1 - x0, cap);
    ctx.fillRect(x0, b.maxZ + wallT - cap, x1 - x0, cap);
    ctx.fillRect(x0, b.minZ, cap, h);
    ctx.fillRect(b.maxX + wallT - cap, b.minZ, cap, h);

    /* 压顶与墙身之间的分缝：一条发丝线，厚度感就出来了 */
    ctx.strokeStyle = 'rgba(18,18,14,0.28)';
    ctx.lineWidth = 0.014;
    ctx.beginPath();
    ctx.moveTo(x0, z0 + cap); ctx.lineTo(x1, z0 + cap);
    ctx.moveTo(x0, b.maxZ + wallT - cap); ctx.lineTo(x1, b.maxZ + wallT - cap);
    ctx.moveTo(x0 + cap, b.minZ); ctx.lineTo(x0 + cap, b.maxZ);
    ctx.moveTo(b.maxX + wallT - cap, b.minZ); ctx.lineTo(b.maxX + wallT - cap, b.maxZ);
    ctx.stroke();

    /* 内沿重线：这是"场地边界"，也是碰撞发生的地方 */
    ctx.strokeStyle = th.wallCap;
    ctx.lineWidth = 0.040;
    ctx.strokeRect(b.minX, b.minZ, w, h);

    /* 外沿细线：把墙从底纸上抠出来 */
    ctx.strokeStyle = 'rgba(18,18,14,0.42)';
    ctx.lineWidth = 0.026;
    ctx.strokeRect(x0, z0, x1 - x0, z1 - z0);

    /* 场内四角各画一段 45° 短斜线（制图里表示"这里是角落"） */
    var cw = Math.min(0.85, Math.min(w, h) * 0.10);
    ctx.strokeStyle = 'rgba(18,18,14,0.20)';
    ctx.lineWidth = 0.018;
    ctx.beginPath();
    ctx.moveTo(b.minX, b.minZ); ctx.lineTo(b.minX + cw, b.minZ + cw);
    ctx.moveTo(b.maxX, b.minZ); ctx.lineTo(b.maxX - cw, b.minZ + cw);
    ctx.moveTo(b.minX, b.maxZ); ctx.lineTo(b.minX + cw, b.maxZ - cw);
    ctx.moveTo(b.maxX, b.maxZ); ctx.lineTo(b.maxX - cw, b.maxZ - cw);
    ctx.stroke();
  };

  /**
   * 障碍物标签：等宽大写小字 + 一条引线。
   * 原来是一个深色药丸底 + 白字，放在浅纸底上像贴了块胶布；
   * 现在改成"图纸标注"：一段引线从物体顶部引出来，文字写在引线末端。
   */
  P._paintLabels = function (ctx, cam, th) {
    if (cam.ppm < 26) return;   // 太小就别画了，糊成一团
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    var fs = Math.round(Math.max(9, cam.ppm * 0.245));
    ctx.font = '500 ' + fs + 'px ui-monospace, "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    var dark = isDarkTheme(th);

    for (var i = 0; i < this.obstacles.length; i++) {
      var o = this.obstacles[i];
      if (!o.label) continue;
      var px = cam.sx(o.x);
      var py = cam.sz(o.z) - (o.solid.h || 0.5) * ZK * cam.ppm;
      if (px < -80 || px > cam.w + 80 || py < -24 || py > cam.h + 24) continue;

      var txt = String(o.label).toUpperCase();
      var tw = ctx.measureText(txt).width;
      var lx = px + 8;          // 引线折点
      var ly = py - 12;         // 文字基线

      /* 引线：从物体顶部斜拉出去，再一小段水平横线 */
      ctx.strokeStyle = dark ? 'rgba(220,220,216,0.55)' : 'rgba(18,18,14,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(lx, ly);
      ctx.lineTo(lx + tw + 4, ly);
      ctx.stroke();

      ctx.fillStyle = dark ? 'rgba(230,230,224,0.92)' : 'rgba(19,19,16,0.86)';
      ctx.fillText(txt, lx + 2, ly - fs * 0.62);
    }

    /* 地形区块名（v2.3）：写在地块靠上的位置，字号比障碍标签小一号，
     * 免得跟"托盘 14CM"这类障碍标签抢注意力。地块太窄就不写。 */
    if (this.terrain && this.terrain.length) {
      var tfs = Math.round(Math.max(8, cam.ppm * 0.20));
      ctx.font = '500 ' + tfs + 'px ui-monospace, "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      for (var ti = 0; ti < this.terrain.length; ti++) {
        var tp = this.terrain[ti];
        var pw = cam.px(tp.x1 - tp.x0);
        if (pw < 46) continue;
        var cxp = cam.sx((tp.x0 + tp.x1) / 2);
        var cyp = cam.sz(tp.z0 + 0.42);
        if (cxp < -60 || cxp > cam.w + 60 || cyp < -20 || cyp > cam.h + 20) continue;
        ctx.fillStyle = dark ? 'rgba(224,236,214,0.82)' : 'rgba(28,30,22,0.70)';
        ctx.fillText(String(tp.label), cxp, cyp);
      }
      ctx.textAlign = 'left';
    }
  };

  /* =============================================================
   *  每帧绘制
   * ============================================================= */

  /** 把静态缓存 blit 到主画布（每帧唯一的地图成本） */
  P.blitStatic = function (ctx, cam) {
    if (!this.cache || !this.cacheRect) return;
    var r = this.cacheRect;
    var dx = cam.sx(r.wx0), dy = cam.sz(r.wz0);
    var dw = cam.px(r.wx1 - r.wx0), dh = cam.px(r.wz1 - r.wz0);
    ctx.drawImage(this.cache, 0, 0, this.cache.width, this.cache.height, dx, dy, dw, dh);
  };

  /**
   * 目标点：制图风格的目标就是"一个带十字的定位圆"。
   *
   * 原来那套径向光晕 + 两圈扩散脉冲，在浅灰纸底上会糊成一团发绿的雾。
   * 现在改成：细虚线判定圈（这是"进到圈里才算到"的真正的信息）+
   * 中心小实心圆 + 十字准星 + 一条缓慢转动的定位线。
   * 脉动只保留 opacity，不做尺寸扩散 —— 尺寸动画会让人误判半径。
   */
  P.drawGoal = function (ctx, cam) {
    var g = this.goal;
    if (!g) return;
    var th = this.theme;
    var px = cam.sx(g.x), py = cam.sz(g.z);
    var pr = cam.px(g.r);

    var pulse = 0.5 + 0.5 * Math.sin(this.t * 3.2);

    /* 判定圆内部：极淡的一层底色，只为把"圈里"和"圈外"分开 */
    ctx.fillStyle = th.goalGlow;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, PI * 2);
    ctx.fill();

    /* 判定圈：虚线，转动很慢，读起来像图纸上的定位圈 */
    ctx.save();
    ctx.strokeStyle = th.goal;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([Math.max(4, pr * 0.30), Math.max(3, pr * 0.20)]);
    ctx.lineDashOffset = -(this.t * pr * 0.35) % 1e6;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, PI * 2);
    ctx.stroke();
    ctx.restore();

    /* 四根向外的引线（0/90/180/270°），把判定圈"钉"在场上 */
    var arm = Math.max(6, pr * 0.55);
    ctx.strokeStyle = th.goal;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px - pr - arm, py); ctx.lineTo(px - pr, py);
    ctx.moveTo(px + pr, py); ctx.lineTo(px + pr + arm, py);
    ctx.moveTo(px, py - pr - arm); ctx.lineTo(px, py - pr);
    ctx.moveTo(px, py + pr); ctx.lineTo(px, py + pr + arm);
    ctx.stroke();

    /* 中心：小实心圆 + 呼吸的透明度（不改半径） */
    ctx.fillStyle = th.goal;
    ctx.globalAlpha = 0.72 + pulse * 0.28;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(2.2, pr * 0.16), 0, PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    /* 十字准星：两条细线穿过中心，只在够大时才画 */
    if (pr > 9) {
      ctx.strokeStyle = th.goal;
      ctx.lineWidth = 1;
      var cr = pr * 0.52;
      ctx.beginPath();
      ctx.moveTo(px - cr, py); ctx.lineTo(px + cr, py);
      ctx.moveTo(px, py - cr); ctx.lineTo(px, py + cr);
      ctx.stroke();
    }
  };

  /* ---------------- 工具 ---------------- */

  /** 主题是不是深色底（夜场）。深色底上的墨线、标签要反过来用浅色。 */
  function isDarkTheme(th) {
    if (!th) return false;
    return th.dark === true;
  }

  /** 颜色明暗调整：amt>0 提亮，amt<0 压暗。支持 #rrggbb */
  function shade(hex, amt) {
    var h = String(hex || '#999999').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return hex;
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    if (amt >= 0) {
      r = r + (255 - r) * amt; g = g + (255 - g) * amt; b = b + (255 - b) * amt;
    } else {
      r = r * (1 + amt); g = g * (1 + amt); b = b * (1 + amt);
    }
    return 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')';
  }

  /* ---------------------------------------------------------------------
   * 暗屏亮度映射（v2.0.0 的关键一步）
   * ---------------------------------------------------------------------
   * 关卡数据里的物件颜色是为"灰纸图纸"配的（#a89a80、#96705a 这些浅色），
   * 直接画到暗屏上会变成一堆刺眼的亮块，恰好违背"对比度不用太大"。
   *
   * 所以这里不逐条改数据（7 关 × 几十件物件，改不完也维护不住），
   * 而是在绘制入口做一次映射：保留色相，把亮度压进 [lo, hi] 这个窄带。
   * 原来的相对明暗关系还在（浅的仍偏亮、深的仍偏暗），
   * 但整屏的动态范围被收拢到 40% 左右 —— 这就是"电子屏"和"照片"的区别。
   * ------------------------------------------------------------------- */
  function screenTone(hex, lo, hi) {
    lo = (lo === undefined) ? 70 : lo;
    hi = (hi === undefined) ? 118 : hi;
    var h = String(hex || '#808080').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) {
      var q = Math.round((lo + hi) / 2);
      return '#' + ((1 << 24) + (q << 16) + (q << 8) + q).toString(16).slice(1);
    }
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    var lum = 0.299 * r + 0.587 * g + 0.114 * b;
    var t = U.clamp(lum / 255, 0, 1);
    var target = lo + (hi - lo) * t;
    var k = target / Math.max(lum, 1);
    function ch(v) {
      v = Math.round(U.clamp(v * k, 0, 255));
      return (v < 16 ? '0' : '') + v.toString(16);
    }
    return '#' + ch(r) + ch(g) + ch(b);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  P.stats = function () {
    return {
      solids: this.solids.length,
      props: this.obstacles.length,
      cachePx: this.cache ? (this.cache.width * this.cache.height) : 0,
      cachePpm: Math.round(this._cachePpm || 0)
    };
  };

  P.dispose = function () {
    this.solids.length = 0;
    this.obstacles.length = 0;
    this._level = null;
    if (this.cache) { this.cache.width = 1; this.cache.height = 1; }
    this.cache = null;
    this.cacheRect = null;
  };

  /* 供外部画图用 */
  World2D.shade = shade;
  World2D.roundRect = roundRect;
  World2D.ZK = ZK;
  World2D.THEMES = THEMES;

  RL.World2D = World2D;
  RL.shade2d = shade;
  RL.screenTone = screenTone;
  RL.roundRect2d = roundRect;

})(typeof window !== 'undefined' ? window : this);
