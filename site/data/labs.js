/* ============================================================================
 * 互动实验室 · 唯一清单
 *
 * 这个文件同时被两处使用：
 *   1. 浏览器  —— <script src="data/labs.js"> 之后挂在 window.LABS
 *   2. 构建脚本 —— tools/build.cjs 里 require() 拿到同一个数组
 *
 * 加一套实验室：往数组里追加一项即可，页面与构建都会自动认。
 * 字段说明见 README.md「加一套实验室」。
 * ========================================================================== */
(function (root, factory) {
  var list = factory();
  if (typeof module === 'object' && module.exports) module.exports = list;
  else root.LABS = list;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  return [
    {
      id: 'carrier',
      no: '01',
      kind: 'CARRIER OPS',
      title: '航母起降',
      en: 'CARRIER APPROACH & LAUNCH',
      line: '一条甲板，四架「游隼」，先放谁？',
      desc: '从整备加油、弹射放飞，到回收窗口、夜间着舰与波次循环。十一关，风、油量、甲板占用都要算进去。',
      tags: ['弹射', '回收', '甲板调度'],
      levels: 11,
      time: '约 90 分钟',
      difficulty: '进阶',
      stamp: 'v1.1',
      accent: '#33456e',
      accentSoft: 'rgba(51,69,110,.10)',
      href: 'labs/carrier/',
      source: 'carrier-lab-2d',
      art: 'carrier'
    },
    {
      id: 'robot',
      no: '02',
      kind: 'MOBILE ROBOT',
      title: '轮式机器人',
      en: 'WHEELED ROBOT',
      line: '它总往一边偏，先学会走直线。',
      desc: '八关：直线行走、传感器、反应式避障、迷宫寻路、据点探查、传感器与地形实验室，最后自己画地图。调轮速差、换控制器，每关只多一个变量。',
      tags: ['差速驱动', '雷达', '寻路'],
      levels: 8,
      time: '约 80 分钟',
      difficulty: '入门 → 进阶',
      stamp: 'v2.4',
      accent: '#55683a',
      accentSoft: 'rgba(85,104,58,.12)',
      href: 'labs/robot/',
      source: 'robot-lab-2d',
      ignore: ['app'],
      art: 'robot'
    },
    {
      id: 'swarm',
      no: '03',
      kind: 'SWARM OPS',
      title: '无人机蜂群',
      en: 'DRONE SWARM',
      line: '十一关：从保持队形到饱和突防。',
      desc: '指挥一支无人机蜂群：编队、通信中继、诱饵、干扰与对抗。链路半径和电量都有限，每一关都在损失与得分之间做取舍。',
      tags: ['编队', '链路', '对抗'],
      levels: 11,
      time: '约 45 分钟',
      difficulty: '进阶',
      stamp: 'v1.3',
      accent: '#2f6472',
      accentSoft: 'rgba(47,100,114,.12)',
      href: 'labs/swarm/',
      source: 'swarm-lab',
      art: 'swarm'
    },
    {
      id: 'radar',
      no: '04',
      kind: 'AIR DEFENSE',
      title: '雷达哨兵',
      en: 'AIR DEFENSE RADAR',
      line: '满屏雪花里，把一条航迹从噪声里拎出来；两架交会时，别让机器换跟骗了你；轮到高炮，还得自己解提前量；导弹那几关得手控照射，最后再进雨幕和山影里走一遭。',
      desc: '一台 80 年代苏式防空雷达操作台：压检测门限、点回波起批、判敌我、追到区域边界。十一关从干净天波、噪声门限、双目标交会，一路走到高炮指挥仪、防空导弹双通道、杂波带与低空盲区，最后一个是自由演练。',
      tags: ['PPI 圆屏', '检测门限', '起批判性', '高炮解算'],
      levels: 11,
      time: '约 55 分钟',
      difficulty: '入门 → 进阶',
      stamp: 'v2.0',
      accent: '#3f6b52',
      accentSoft: 'rgba(63,107,82,.14)',
      href: 'labs/radar/',
      source: 'radar-lab-2d',
      art: 'radar'
    },
    {
      id: 'black-relay',
      no: '05',
      kind: 'TACTICAL OPS',
      title: 'SLG测试',
      en: 'SLG TEST',
      line: '雨幕、楼群与运河之间，四支小队夺回三处城市节点。',
      desc: '冷战电子屏风格的等距战术小队原型：30×18 城市核心，四支协约小队对八名灰烬阵线武装人员。移动、射击、换弹、蹲姿、压制与士气，每一步都要在射界和掩体之间取舍。',
      tags: ['等距战术', '小队指挥', '城市节点'],
      levels: 1,
      time: '约 20 分钟',
      difficulty: '入门 → 进阶',
      stamp: 'v0.5',
      accent: '#4f7a5a',
      accentSoft: 'rgba(79,122,90,.14)',
      href: 'labs/black-relay/',
      source: 'black-relay',
      art: 'blackRelay'
    }
  ];
});
