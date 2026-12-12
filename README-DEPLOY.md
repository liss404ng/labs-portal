# labs-portal —— 四实验室 + 门户首页（独立网站项目）

从主站剥离出来的**独立静态站点**：一个门户首页 + 四个可玩实验室（航母、机器人、蜂群、雷达）。
雷达哨兵是最后按同一套工程制图语言重写的，和其它三套一样挂在首页卡片上。

| 项 | 值 |
|---|---|
| 线上地址 | <https://labs-portal-workbuddy-test-d5g2lnakd72ad42fc.webapps.tcloudbase.com/> |
| 应用名 | `labs-portal`（type: static-hosting / framework: static） |
| 环境 | `workbuddy-test-d5g2lnakd72ad42fc` |
| 线上版本 | 静态托管版本化发布，每次 `deploy` 自动生成新版本（本轮交付内容 = 雷达 v1.4，四关 + 炮位侧翼与机械余弹显示） |
| 本地内容 | 门户首页 + 4 个首页可见实验室（含雷达哨兵） |

## 目录结构

```
labs-portal\
├─ site\                      # 发布内容（= 线上站点根目录）
│  ├─ index.html              # 门户首页「互动实验室」
│  ├─ data\labs.js            # 首页卡片清单（标题/文案/跳转/成绩章）
│  ├─ assets\                 # portal.css / portal.js / art.js / crt-map.png / favicon.svg
│  ├─ labs\carrier\           # 23 文件 —— 航母起降（11 关）
│  ├─ labs\robot\             # 17 文件 —— 轮式机器人（8 关）
│  ├─ labs\swarm\             #  7 文件 —— 无人机蜂群（11 关）
│  └─ labs\radar\             #  7 文件 —— 雷达哨兵（重写版，卡片 no.04）
├─ tools\
│  ├─ test-radar-sim.js       # 雷达 sim 无 DOM 自测
│  └─ probe-radar-corr.js     # 每扫相关细节探针（调试用，不发布）
├─ cloudbaserc.json           # envId + app{serviceName, framework, outputDir}
├─ deploy.ps1 / deploy.cmd    # 发布脚本（只上传 site\）
├─ README-DEPLOY.md
└─ .gitignore
```

## 本地预览

站点用了相对路径 + 脚本按需加载，双击 `site\index.html` 多数页面能看，但实验室里的
`fetch` 数据在中文件协议下会被拦，**建议起个静态服务**：

```powershell
cd D:\DSH=WORK\labs-portal\site
python -m http.server 8000      # 然后开 http://127.0.0.1:8000/
```

## 四个首页实验室

`site\data\labs.js` 是唯一清单，首页卡片和成绩章都从这里读。加一套实验室只要往数组里
追加一项（`id / no / kind / title / line / desc / tags / levels / href / art`），首页自动多一张卡。

- **carrier 航母起降**：整备加油、弹射放飞、回收窗口、夜间着舰、波次循环，11 关。
- **robot 轮式机器人**：差速驱动、传感器、反应式避障、迷宫寻路、自建地图，8 关。
- **swarm 无人机蜂群**：编队、通信中继、诱饵干扰、饱和突防，11 关。
- **radar 雷达哨兵**：PPI 圆屏、检测门限、起批、判敌我、高炮指挥仪，4 关（细节见下一节）。

## 雷达哨兵（labs\radar\，重写版）

一台 80 年代苏式防空雷达操作台：灰绿烤漆机箱 + 圆形 PPI 示波管 + 胶木旋钮 + 纸带式记录条。
整机按 1700×900 设计（PPI 屏两侧各接一块侧翼：左「发射机」电压表/拨杆/灯排/波段刻度，
右「击发台」三灯链、红色击发钮、机械余弹窗与四室转轮），等比放大到窗口（上限 1.45 倍），
窄屏（≤980px）退回单列流式排版，击发台压成一条横排。

- **玩法**：波束每扫一圈点亮屏幕上一片扇面；目标回波随距离闪烁，噪声斑每扫重掷。
  调「检测门限」把噪声压下去，再在回波上按**起批**（STT），然后对航迹判敌我（IFF）。
  门限越低看得越远，虚警也越多 —— 那正是前两关要权衡的东西。
- **四关**：S01 初见回波（单批，默认门限即可）；S02 噪声门限（低可探测目标在 38 km，
  默认 8 dB 时回波被噪声盖住，得压门限抓，代价是虚警要点掉）；S03 交叉航路（敌机与
  带应答机的民航班机在东南交会，波门只认最近点，航迹可能**改跟**另一架——值机记录里
  出现"改跟"就得回头复核判性；这一关还得把民航也盯住，友机覆盖 ≥ 60%）；S04 高炮
  指挥仪（屏上多出炮火界 9 km 与近界 4 km，两架直线突防；起批、判敌后**选中航迹**，
  屏上画出提前量箭头，再走右侧**击发台**：压红色击发钮（`空格` 同效）—— 余弹窗滚一格、转轮转 90°，打空的那一室变暗。
  击发台上三盏链灯（跟踪 / 诸元 / 授权）亮齐才打得响，护盖没提起来时钮是压不下去的；
  炮弹飞 6 秒，装填 5 秒，只有 4 发，弹链上一格一发；漏一架就记突入近界）。
- **操作**：点回波起批（起批即选中）/ 点航迹选行 / `敌` `友` 判性（也可按 `1` `2`）/
  空格暂停（炮关：空格开炮）/ ←→ 逐圈回放 / `P` 暂停 / `?` 帮助 / `R` 重开。
- **中文界面**：整机标签、计数器、提示条、角标、回波命名全部中文；等宽字体只留给数字。
- **教程**：首次进来弹「你只需要做三件事」上手层（看亮线 / 点回波起批 / 右栏判敌我），
  30 秒能读完；层里可进「雷达小课堂」，四张纸卡讲清雷达怎么看见、为什么满屏雪花、
  什么是起批、覆盖率怎么算。炮关的上手层会多出第 4 条「判完敌再开火」，标题也跟着变
  「四件事」。上手层看过一次就不再弹（`localStorage` 记住），想给截图/预览跳过它，
  地址后面加 `#skipguide`。
- **旋钮**：检测门限旋钮 146px（原 104px），拖外圈或按 ↑↓ / 滚轮调门限；亮度旋钮 64px。
- **光标**：十字光标永远画在鼠标所在的那一点，离回波够近（20px）时额外在回波上画圈并用
  虚线连过去，标签写「起批」——点哪批哪，不再有"点偏了"的感觉。
- **评分**：覆盖率（首点之后、相关上的扫数 / 入场后总扫数）+ 虚警数 + 起批时延；
  炮关改判战果：击落 2 架 / 漏放 0 / 虚警 ≤ 1。
- **回放**：底部胶片条每扫存一帧缩略图，点一帧回到那一扫复盘（只读，不能改判）。
- **自测**：`node tools\test-radar-sim.js`（纯 sim、无 DOM，四关全跑）。

它已经作为第 4 张卡挂在首页上（`site\data\labs.js` 的 `no:'04'` 条目，`art:'radar'`，
封面在 `site\assets\art.js` 的 `radar()`，`LAB_ART.radar` 注册）。首页按 `1`–`4` 直接进。

## 发布 / 回滚

```powershell
cd D:\DSH=WORK\labs-portal
.\deploy.ps1 -DryRun        # 预览：文件数与体积 -> 应用 labs-portal
.\deploy.ps1                # 发布一个新版本（labs-portal-005…）
.\deploy.ps1 -ListVersions  # 查看历史版本
```

每次发布都会留一个版本记录，回滚就是把旧版本重新发布回去。换机器时设 `$env:TCB_BIN`
指向任意可用的 `tcb`。

## GitHub 镜像

同一份内容也放在 <https://github.com/liss404ng/labs-portal>（公开，`main` 分支；先前那版镜像在 <https://github.com/liss404nf/labs-portal>，两个账号互不相通，推送时要指定 `-Owner`）。这台机器上没有 git，所以推送走 GitHub REST API，脚本是
`tools\push-github.ps1`：

```powershell
$env:GH_TOKEN = "ghp_…"          # classic token，勾 repo 即可
.\tools\push-github.ps1 -DryRun  # 先看要推哪些文件
.\tools\push-github.ps1 -Owner liss404ng   # 建仓库（已存在就复用）+ 一个提交
```

它排除 `backups/`、`__*.html` 调试页和 `*.log`，其余原样推上去；`-Owner` 留空就用
令牌所属账号，`-Private` 改成私有仓库。

## 和主站的关系

- 主站 <https://workbuddy-test-d5g2lnakd72ad42fc-1326766856.tcloudbaseapp.com/> 原样未动，
  `/labs-portal/` 那份是旧的三实验室版本，可以留着对照，需要清理时
  `tcb hosting delete /labs-portal --dir`。
- 这个项目只认自己的应用域名，和主站互不影响。

## 坑（踩过的）

1. **`tcb deploy` 会无视 `cloudbaserc.json` 里的 `cloudPath`，直接铺到站点根**。所以配置里
   只留 `app` 块，**不要**把 hosting 块加回来。
2. **`app deploy` 的 `--deploy-path` 默认是 `/<service-name>`**，但 static-hosting 应用按
   应用域名根路径对外提供：`/`、`/index.html`、`/labs/carrier/` 都是 200。
3. **`cloudbaserc.json` 不能有 BOM**：PowerShell `Out-File -Encoding utf8` 会写 BOM，
   CLI 只报「配置文件解析失败 / INVALID_PARAM」。
4. **`deploy.ps1` 必须 ASCII**：Windows PowerShell 5.1 读无 BOM 的 UTF-8 中文注释会
   `Unexpected token`，中文说明只放本文档。
5. **`$ErrorActionPreference` 不能是 `Stop`**：CLI 往 stderr 写进度会被当成
   `NativeCommandError` 中断脚本；脚本用 `'Continue'` + 手动判 `$LASTEXITCODE`
   （退出码 1 只是这个怪癖，部署本身可能已成功）。
6. **缩放机箱里点不准**：整机有 `transform:scale()` 时，`getBoundingClientRect()` 给的是
   缩放后的屏幕像素 —— 画布坐标、光标、命中检测必须三者同一空间。详见下面第 11 条
   （踩过两次：第一次只改了光标绘图，第二次才发现画布本身建在了缩放尺寸上）。
7. **本机没有 git**：`.gitignore` 已备好，装 MinGit 后 `git init` 即可；回滚靠应用版本记录。
8. **node 里跑自测要先补 `window`**：`site\labs\radar\js\*.js` 结尾都是 `})(window)`，
   node 没有 `window` 会 `ReferenceError`。`tools\test-radar-sim.js` 里已加
   `globalThis.window = globalThis;`，换机器重跑不用改。
9. **headless 截图有最小窗宽**：Edge 的 `--window-size` 低于 ~500px 时实际视口仍是 496，
   390px 的手机截图其实是 496 版式被裁到 390 —— 判断窄屏溢出要看
   `document.documentElement.scrollWidth`，别信截图右边被切。
10. **无头截图里的 CSS 动画是冻住的**：`--virtual-time-budget` 下 `sheetIn` 这类动画停在
   起始帧（`opacity` 偏暗）。看到的纸卡发灰是截图假象，真机是正常亮度。
11. **画布坐标必须建在“布局尺寸”上**：`.cabinet` 用 `transform:scale(--k)` 缩放整机，
   `getBoundingClientRect()` 量到的是**缩放后**的尺寸。`Scope.resize()` 若拿它建画布坐标，
   而鼠标换算按未缩放的 `clientWidth` 走，两边差 1/k 倍 —— 越往右下偏得越多
   （窗口 1100px 时 k≈0.76，鼠标点 400px 处能偏 100px 以上，点回波永远点不中）。
   正确做法：画布/绘制一律用 `offsetWidth/clientWidth`（布局像素，与 --k 无关），
   鼠标坐标用 `sc.w / rect.width` 映射回同一空间。自测脚本里已验证：
   k=0.76 与 k=1 两种缩放下，光标与回波偏差 ≤ 1px、点四角线性无漂移。

## 验证记录

| 检查 | 结果 |
|---|---|
| 本地 `/` | 200，6595 B（门户首页） |
| 本地 `/labs/carrier/` | 200，30758 B |
| 本地 `/labs/robot/` | 200，11016 B |
| 本地 `/labs/swarm/` | 200 |
| 本地 `/labs/radar/` | 200，20972 B（v1.4，四关 + 侧翼 + 机械余弹） |
| 雷达 S01 全流程 | 可用：36 圈通关，相关 35/36 = 97%，虚警 0，快照 36 帧 |
| 雷达 S02 门限平衡 | 压到 2.5 dB 抓远端：39 圈，相关 38/38 = 100%，虚警 2；默认 9 dB 前 10 圈 raid 不可见 |
| 雷达 S03 交叉航路 | 45 圈，敌机/友机覆盖均 100%，起批 2 次，判性无错（敌判敌、友判友），虚警 0 |
| 雷达 S04 高炮指挥仪 | 开火 2 次，击落 2/2，漏放 0，余弹 2（余弹窗 `translateY(-60px)`、转轮 `-180°`、两室变暗），用时 71 s；未判敌 / 刚起批 / 包线外 / 装填中 / 弹尽五种拒绝开火均不耗弹 |
| 雷达自测 | `node tools\test-radar-sim.js` 全部通过（关卡校验 / 四关全流程 / 余弹与护盖拆除 / 回放快照语义，48 条断言） |
| 光标与鼠标（k=0.76） | 鼠标点落回波上：`hoverErr 1.0px`、`hitIsBlip=true`、点击生成 `T1` |
| 光标与鼠标（k=1.00） | `hoverErr 0.64px`、`hitIsBlip=true`、点击生成 `T1` |
| 四角线性检验 | 画布四角 `hover` 与期望值偏差 ≤ 0.9px（无缩放漂移；修前会偏 1/k≈1.3 倍） |
| 首次访问 | 上手层自动弹（`guideShown=true`），`#skipguide` 可跳过 |
| 桌面板式 | 1460×960 下桌区 757/757、右栏 733/733，无溢出；旋钮 146 / 64 |