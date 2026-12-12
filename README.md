# 实验室合集 · labs-portal

四套能真的上手玩的工程实验室，外加一张把它们串起来的门户首页。

纯静态 HTML / CSS / JavaScript：没有构建步骤、没有第三方依赖、没有打包器，
改完刷新就生效。归档自「工作台」的四个独立课题，现在按同一套界面语言重画在
一个站点里。

![门户首页](docs/screens/portal-index.png)

## 里面有什么

| 编号 | 实验 | 一句话 | 关卡 |
|---|---|---|---|
| 01 | 航母起降<br>`site/labs/carrier/` | 整备加油、弹射放飞、回收窗口、夜间着舰、波次循环 | 11 |
| 02 | 轮式机器人<br>`site/labs/robot/` | 差速驱动、传感器、反应式避障、迷宫寻路、自建地图 | 8 |
| 03 | 无人机蜂群<br>`site/labs/swarm/` | 编队、通信中继、诱饵干扰、饱和突防 | 11 |
| 04 | 雷达哨兵<br>`site/labs/radar/` | PPI 圆屏、检测门限、起批、判敌我、高炮指挥仪、逐圈回放 | 4 |

门户首页 `site/index.html` 是四张卡：顶栏标题、当年存档式的目录编号、每张卡一张
手绘封面（`site/assets/art.js` 画的矢量封面，不引位图），按 `1`–`4` 直接进。

雷达一页单独说明：一台 80 年代苏式防空雷达操作台，波束扫过屏面点亮回波，你得
压检测门限把噪声压下去、在回波上起批、再判敌我；四关分别讲"默认门限就能抓"
"低可探测目标得拿虚警换""两架目标交会时航迹会改跟，判性要回头复核""判完敌还得
解出提前量再压击发钮，只有 4 发弹 —— 侧翼的机械余弹窗和转轮跟着打一发滚一格"。

![击发台的机械余弹窗与四室转轮](docs/screens/radar-feed.png)


## 本地跑

```powershell
cd site
python -m http.server 8080
```

浏览器打开 <http://127.0.0.1:8080/>。也可以直接双击 `site/index.html`，但用服务器
打开更接近线上的行为（`fetch` 读 `data/labs.js` 之类的请求不会撞 `file://` 限制）。

## 自测

```powershell
node tools\test-radar-sim.js
```

雷达的 sim 是纯逻辑、不碰 DOM，这个脚本在 Node 里把四关各跑一遍，验证起批、
相关、判性、覆盖率分母、高炮解算（未判敌 / 刚起批 / 包线外 / 装填中 / 弹尽五种拒绝开火）
和回放快照语义。

## 发布

腾讯云开发静态托管，版本化发布 / 回滚，细节见 [README-DEPLOY.md](README-DEPLOY.md)。

```powershell
.\deploy.ps1 -DryRun   # 预览
.\deploy.ps1           # 发布一个新版本
.\deploy.ps1 -ListVersions
```

## 结构

```
site/                     ← 发布内容就是这个目录
├─ index.html             ← 门户首页
├─ data/labs.js           ← 四张卡的目录（编号、标题、一句话、封面）
├─ assets/                ← 样式、矢量封面、端口脚本、favicon
└─ labs/
   ├─ carrier/            ← 01 航母起降
   ├─ robot/              ← 02 轮式机器人
   ├─ swarm/              ← 03 无人机蜂群
   └─ radar/              ← 04 雷达哨兵（index.html + css/ + js/）
tools/
├─ test-radar-sim.js      ← 雷达 sim 自测（Node，无 DOM）
└─ probe-radar-corr.js    ← 每扫相关细节探针（调试用，不发布）
docs/screens/             ← 首页与雷达的截图（README 用）
```

## 一些约定

- 没有依赖、没有构建：所有页面直接 `<script>` 加载，样式在 `css/` 里手写。
- 视觉统一在一套"工程制图"语言里：纸、墨、等宽数字、细线、标签贴纸。
- 玩法说明写在页面里（帮助层、小课堂），不另建文档；README 只讲怎么跑、怎么发。
- 代码注释用中文，变量名用英文。

## 许可

仅作学习与演示用。其中不包含任何真实装备参数，所有数值都是页面上编的。