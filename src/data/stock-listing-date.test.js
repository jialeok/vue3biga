// stock-listing-date.test.js — 第四十九条【次新股不选】数据层：内存缓存读取口径
//   · 按名称 / 归一名称（全角半角、空白）/ 代码 / 名称变体（经 stockcodemap 代码）都能读到；
//   · §10：缓存为空 / 某只票不在表里 ⇒ 返回 ''（判不出），⛔ 绝不返回「不是次新」的默认值。
import { describe, it, expect, beforeEach } from 'vitest';
import { getListingDate, _setListingDateMapForTest } from './stock-listing-date.js';
import { state } from '../logic/app-state.js';

describe('data/stock-listing-date · getListingDate 同步读内存', function () {
  beforeEach(function () {
    _setListingDateMapForTest({
      byName: { '埃泰克': '2026-04-16', '粤电力A': '2001-01-01' },
      byNorm: { '粤电力A': '2001-01-01', '粤宏远A': '1994-08-15' },
      byCode: { '603293': '2026-04-16', '000573': '1994-08-15' }
    });
    state._scMapCache = { '粤宏远Ａ': '000573' };
  });

  it('按名称命中', function () {
    expect(getListingDate('埃泰克')).toBe('2026-04-16');
  });

  it('归一名称命中（全角 Ａ / 空白）', function () {
    expect(getListingDate('粤电力 A')).toBe('2001-01-01');
    expect(getListingDate('粤宏远Ａ')).toBe('1994-08-15');
  });

  it('按代码命中', function () {
    expect(getListingDate('603293')).toBe('2026-04-16');
  });

  it('名称变体：byName 查不到时用 stockcodemap 的代码再查 byCode', function () {
    expect(getListingDate('XD粤宏远')).toBe('');   // 名称查不到、stockcodemap 也没有 ⇒ 判不出
    state._scMapCache = { 'XD粤宏远': '000573' };
    expect(getListingDate('XD粤宏远')).toBe('1994-08-15');
  });

  it('§10：表没加载（null）/ 票不在表里 ⇒ 返回空串（判不出，⛔ 不猜不是次新）', function () {
    expect(getListingDate('不存在的票')).toBe('');
    _setListingDateMapForTest(null);
    expect(getListingDate('埃泰克')).toBe('');
    expect(getListingDate('')).toBe('');
  });
});
