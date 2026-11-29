// range20-display-top.test.js — 第三十条排名参照池 = 「20日涨幅」toggle 的渲染行集（§15 纯函数单测）
//
// 用户口径（2026-11-29 报障）：「规则说明写总龙三/主板第 3 名，但我看到的是第五名，为什么对不上？」
//   ⇒ 规则侧的名次必须与 toggle 屏幕上看到的【逐只相同】。
//   toggle 的行集 = 当日 9:25 名单 + 20日补位 + 30日补位（auction/view-helpers.js 的 fullOrder），
//   名次 = assignTotalDragonRanks 对该行集按 20日涨幅降序、只数主板、缺值不占位。
//
// 本文件锁住六件事：
//   ① 名单 + 20日补位合并后按涨幅降序，补位票占名次（8/18 天洋新材从第 3 变第 5）；
//   ② 补位票 buyable=false（当天不在名单 ⇒ 没有竞价数据 ⇒ 不能买）；名单票 buyable=true；
//   ③ 同一只票同时出现在名单与补位榜 ⇒ 去重、以「可买」为准；
//   ④ 非主板（创业板/科创板/北交所）不占名次，名次顺延；缺代码 = 未知板块 ⇒ 有资格（与 toggle 同判据）；
//   ⑤ §10：缺值 / 非数值不占名次（⛔ 不补 0）；
//   ⑥ 只取前五。

import { describe, it, expect } from 'vitest';
import { buildRange20DisplayTop, RANGE20_DISPLAY_TOP_N } from './range20-display-top.js';

/** 造行：只带本模块要读的字段 */
function r(stock, pct, code, days) {
  return { stock: stock, pct: pct, code: code === undefined ? '600000' : code, days: days || 20 };
}

describe('range20-display-top · 常量', () => {
  it('只数上限 = 5（与 toggle 的总龙一~五一致）', () => {
    expect(RANGE20_DISPLAY_TOP_N).toBe(5);
  });
});

describe('range20-display-top · 8/18 天洋新材两种列表状态', () => {
  // 8/18 当日名单（主板）—— 97 行状态下 toggle 显示的主板前五
  const listed = [
    r('一鸣食品', 144.60, '605179'),
    r('高争民爆', 139.96, '002827'),
    r('天洋新材', 111.27, '603330'),
    r('百花医药', 102.61, '600721'),
    r('誉衡药业', 76.68, '002437')
  ];

  it('没有补位行 ⇒ 天洋新材第 3（与屏幕一致）', () => {
    const top = buildRange20DisplayTop({ listed: listed, fill20: [], fill30: [] });
    expect(top.map(function(x) { return x.stock; })).toEqual([
      '一鸣食品', '高争民爆', '天洋新材', '百花医药', '誉衡药业'
    ]);
    expect(top[2].buyable).toBe(true);
  });

  it('出现 20日补位行（爱丽/传智）⇒ 天洋新材被挤到第 5，补位票不可买', () => {
    const fill20 = [
      r('爱丽家居', 156.85, '603221', 20),
      r('传智教育', 142.44, '003032', 20)
    ];
    const top = buildRange20DisplayTop({ listed: listed, fill20: fill20, fill30: [] });
    expect(top.map(function(x) { return x.stock; })).toEqual([
      '爱丽家居', '一鸣食品', '传智教育', '高争民爆', '天洋新材'
    ]);
    expect(top[0].buyable).toBe(false);   // 补位票只占名次
    expect(top[1].buyable).toBe(true);
    expect(top[2].buyable).toBe(false);
    expect(top[4].buyable).toBe(true);
  });
});

describe('range20-display-top · 边界与判据', () => {
  it('同一只票同时在名单与补位榜 ⇒ 去重、以「可买」为准', () => {
    const top = buildRange20DisplayTop({
      listed: [r('甲', 100, '600001')],
      fill20: [r('甲', 100, '600001')],
      fill30: []
    });
    expect(top.length).toBe(1);
    expect(top[0].buyable).toBe(true);
  });

  it('非主板不占名次，名次顺延给下一只主板票', () => {
    const top = buildRange20DisplayTop({
      listed: [
        r('创业板票', 300, '300001'),
        r('科创板票', 250, '688001'),
        r('北交所票', 240, '920001'),
        r('主板甲', 200, '600001')
      ],
      fill20: [],
      fill30: []
    });
    expect(top.map(function(x) { return x.stock; })).toEqual(['主板甲']);
    expect(top[0].buyable).toBe(true);
  });

  it('缺代码 = 未知板块 ⇒ 有资格（与 toggle 的 assignTotalDragonRanks 同一判据）', () => {
    const top = buildRange20DisplayTop({
      listed: [{ stock: '无代码', pct: 50, days: 20 }],
      fill20: [],
      fill30: []
    });
    expect(top.map(function(x) { return x.stock; })).toEqual(['无代码']);
  });

  it('§10：缺值 / 非数值不占名次（⛔ 不补 0）', () => {
    const top = buildRange20DisplayTop({
      listed: [
        r('空值', null, '600002'),
        r('非数', 'abc', '600003'),
        r('有效', 10, '600004')
      ],
      fill20: [],
      fill30: []
    });
    expect(top.map(function(x) { return x.stock; })).toEqual(['有效']);
  });

  it('只取前五', () => {
    const many = [];
    for (let i = 0; i < 8; i++) many.push(r('票' + i, 100 - i, '60010' + i));
    const top = buildRange20DisplayTop({ listed: many, fill20: [], fill30: [] });
    expect(top.length).toBe(5);
    expect(top[4].stock).toBe('票4');
  });

  it('30日补位行同样参与名次（它也会显示在 toggle 里）', () => {
    const top = buildRange20DisplayTop({
      listed: [r('甲', 10, '600001')],
      fill20: [],
      fill30: [r('乙', 20, '600002')]
    });
    expect(top.map(function(x) { return x.stock; })).toEqual(['乙', '甲']);
    expect(top[0].buyable).toBe(false);
  });
});
