import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    BOLL_STATUS,
    LIMIT_UP_PRICE_EPS,
    computeBoll,
    buildBollSignal,
    buildBollPanelView,
    pickSignalWindow,
    resolveLimitUpPrice,
    toBjDateStr,
    toBjHm,
    toBjTimeText
} from './boll-signal.js';
import { resolveBollSellTier, attachSellBollTier } from './boll-sell-tier.js';

/** 构造一段 1 分钟 bar（只关心收盘价时 o/h/l 跟随 c） */
function bar(t, c, extra) {
    return Object.assign({ t: t, o: c, h: c, l: c, c: c, v: 100 }, extra || {});
}

/** 002005 德豪润达 2026-12-25 早盘真实收盘价（与同花顺软件校准过） */
function build002005Rows() {
    const rows = [];
    // 12-24 最后 19 根：14:42~15:00，全部收 2.40
    for (let m = 42; m <= 59; m++) rows.push(bar('2026122414' + String(m).padStart(2, '0'), 2.40));
    rows.push(bar('202612241500', 2.40));
    // 12-25 09:30~09:40（09:30 为集合竞价 bar）
    const prices = [2.30, 2.39, 2.37, 2.41, 2.38, 2.41, 2.49, 2.60, 2.55, 2.61, 2.55];
    prices.forEach(function(c, i) {
        const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
        rows.push(bar('20261225' + hm, c));
    });
    return rows;
}

const NOW_AFTER_CLOSE = Date.parse('2026-12-25T09:45:00+08:00');

describe('computeBoll：BOLL(20,2) 样本标准差 N-1', () => {
    it('20 根窗口：19 根 2.40 + 1 根 2.30 → MA/UB/LB 与同花顺口径一致', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) rows.push(bar('2026122414' + String(42 + i).padStart(2, '0'), 2.40));
        rows.push(bar('202612241500', 2.30));
        computeBoll(rows);
        const last = rows[19];
        expect(last.ma).toBeCloseTo(2.395, 6);
        expect(last.ub).toBeCloseTo(2.4397, 4);
        expect(last.lb).toBeCloseTo(2.3503, 4);
        expect(rows[18].ma).toBeNull();
    });

    it('样本标准差不是总体标准差（N-1 与 N 的差异）', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) rows.push(bar('2026122414' + String(42 + i).padStart(2, '0'), 2.40));
        rows.push(bar('202612241500', 2.30));
        computeBoll(rows);
        const last = rows[19];
        const sampleSd = Math.sqrt(0.0095 / 19);
        expect(last.ub - last.ma).toBeCloseTo(sampleSd * 2, 6);
    });
});

describe('buildBollSignal：只算第一次、只看 09:30~09:40', () => {
    it('002005 2026-12-25 卖点侧：09:37 第一次连续 2 分钟上穿上轨', () => {
        const rows = build002005Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal).toBeTruthy();
        expect(res.signal.time).toBe('0937');
        expect(res.signal.timeText).toBe('9:37');
        expect(res.signal.price).toBeCloseTo(2.60, 6);
        expect(res.signal.ub).toBeCloseTo(2.519, 3);
        expect(res.signal.lb).toBeCloseTo(2.296, 3);
        expect(res.bars.length).toBe(11);
        expect(res.ruleText).toContain('B2');
        expect(res.explainRows.length).toBeGreaterThan(0);
        expect(res.explainRows.some(function(r) { return r.text.includes('9:36'); })).toBe(true);
        expect(res.explainRows.some(function(r) { return r.text.includes('9:37'); })).toBe(true);
    });

    it('国光电器 002045 2026-12-22 卖点侧：从第3根起连续2根跌破下轨 → 09:33 B4 卖出信号', () => {
        const rows = [];
        const yPrices = [
            14.79, 14.81, 14.80, 14.81, 14.81, 14.81, 14.81, 14.80, 14.81, 14.80,
            14.81, 14.81, 14.81, 14.81, 14.81, 14.81, 14.81, 14.81, 14.81
        ];
        yPrices.forEach(function(c, i) {
            const hm = i === yPrices.length - 1 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, c));
        });
        const prices = [14.68, 14.81, 14.65, 14.67, 14.54, 14.39, 14.35, 14.26, 14.37, 14.31, 14.28];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261222' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B4');
        expect(res.signal.time).toBe('0933');
        expect(res.signal.price).toBeCloseTo(14.67, 6);
        expect(res.signal.lb).toBeCloseTo(14.68, 2);
        expect(res.ruleText).toContain('B4');
        expect(res.explainRows.some(function(r) { return r.label === '逻辑'; })).toBe(true);
    });

    it('卖点侧 B4：前两根跌破不算（从第3根起才参与）', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, 10.00));
        }
        const prices = [9.00, 8.90, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261222' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.NO_SIGNAL);
    });

    it('新疆火炬 603080 2026-12-22 买点侧：从第3根起连续2根上穿上轨 → 09:33 B5 买入信号', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, 33.11));
        }
        const prices = [34.11, 33.45, 34.63, 35.14, 35.29, 35.07, 35.17, 35.43, 35.47, 34.97, 35.37];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261222' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B5');
        expect(res.signal.time).toBe('0933');
        expect(res.signal.price).toBeCloseTo(35.14, 6);
        expect(res.signal.ub).toBeCloseTo(34.51, 2);
        expect(res.ruleText).toContain('B5');
        expect(res.explainRows.some(function(r) { return r.text.includes('强势突破'); })).toBe(true);
    });

    it('兰石重装 603169 2026-12-21 卖点侧：第一窗口无信号，后10分钟 9:48 B6 中轨卖出', () => {
        const rows = [];
        const yPrices = [
            6.53, 6.52, 6.54, 6.57, 6.56, 6.59, 6.58, 6.57, 6.56, 6.57,
            6.57, 6.57, 6.57, 6.58, 6.57, 6.57, 6.57, 6.57, 6.57
        ];
        yPrices.forEach(function(c, i) {
            const hm = i === yPrices.length - 1 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261218' + hm, c));
        });
        const prices = [
            6.41, 6.51, 6.48, 6.45, 6.47, 6.46, 6.54, 6.50, 6.45, 6.47, 6.44,
            6.45, 6.43, 6.40, 6.40, 6.40, 6.46, 6.51, 6.51, 6.49, 6.54
        ];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-21',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B6');
        expect(res.signal.time).toBe('0948');
        expect(res.signal.price).toBeCloseTo(6.51, 6);
        expect(res.signal.mid).toBeCloseTo(6.47, 2);
        expect(res.windowNo).toBe(2);
        expect(res.bars.length).toBe(10);
        expect(res.ruleText).toContain('B6');
        expect(res.ruleText).toContain('中轨');
    });

    it('买点侧：第一窗口无信号 → 后10分钟仍按 B1/B3/B5 检测（B1 9:41）', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, 10.00));
        }
        for (let i = 0; i < 11; i++) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261222' + hm, 10.00));
        }
        const second = [9.00, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00, 10.00];
        second.forEach(function(c, i) {
            rows.push(bar('20261222' + '09' + String(41 + i).padStart(2, '0'), c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B1');
        expect(res.signal.time).toBe('0941');
        expect(res.windowNo).toBe(2);
    });

    it('卖点侧两个10分钟均无信号 → B7 最后一根直接卖出', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, 10.00));
        }
        for (let i = 0; i < 21; i++) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261222' + hm, 10.00));
        }
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B7');
        expect(res.signal.type).toBe('sell');
        expect(res.windowNo).toBe(2);
        expect(res.bars.length).toBe(10);
        // 最后一根 = 后10分钟（9:41-9:50）的最后一根
        expect(res.signal.time).toBe('0950');
    });

    it('卖点侧两窗口无信号且后10分钟全部跌破下轨 → B7 追加「太弱」说明', () => {
        // 前 19 根 + 第一窗口全 10.00（无 B2/B4）；第二窗口缓降，每根都收在下轨下方
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, 10.00));
        }
        for (let i = 0; i < 11; i++) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261222' + hm, 10.00));
        }
        const second = [9.95, 9.90, 9.85, 9.80, 9.75, 9.70, 9.65, 9.60, 9.55, 9.50];
        second.forEach(function(c, i) {
            rows.push(bar('2026122209' + String(41 + i).padStart(2, '0'), c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B7');
        expect(res.signal.weakAllBelowLower).toBe(true);
        expect(res.ruleText).toContain('太弱');
        expect(res.signal.time).toBe('0950');
    });

    it('买点侧两个10分钟均无信号 → 仍 MANUAL 提示自行决定买入', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, 10.00));
        }
        for (let i = 0; i < 21; i++) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261222' + hm, 10.00));
        }
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.MANUAL);
        expect(res.progressText).toContain('自行决定买入');
        expect(res.windowNo).toBe(2);
        expect(res.bars.length).toBe(10);
    });

    it('002005 2026-12-25 买点侧：09:30 单根跌破下轨 → 1 根规则触发', () => {
        const rows = build002005Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.time).toBe('0930');
        expect(res.signal.price).toBeCloseTo(2.30, 6);
        expect(res.ruleText).toContain('B1');
        expect(res.ruleText).toContain('1 根');
        expect(res.explainRows.some(function(r) { return r.label === '触发根'; })).toBe(true);
    });

    it('粤宏远Ａ 2026-12-25 买点侧：9:34 单根跌破下轨 → 1 根规则触发', () => {
        const rows = [];
        const yPrices = [
            7.41, 7.40, 7.39, 7.37, 7.40, 7.38, 7.35, 7.36, 7.39, 7.38,
            7.40, 7.40, 7.42, 7.43, 7.43, 7.42, 7.43, 7.43, 7.36
        ];
        yPrices.forEach(function(c, i) {
            const hm = i === yPrices.length - 1 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261224' + hm, c));
        });
        const prices = [7.55, 7.36, 7.36, 7.37, 7.24, 7.28, 7.20, 7.34, 7.28, 7.31, 7.28];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261225' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.time).toBe('0934');
        expect(res.signal.price).toBeCloseTo(7.24, 6);
        expect(res.signal.lb).toBeCloseTo(7.28, 2);
    });

    it('嘉美包装 002969 2026-12-25 买点侧：前 5 根未跌破下轨，9:36 首次跌破中轨 → B3 买入信号', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261224' + hm, 10.49));
        }
        const prices = [11.00, 10.99, 10.85, 10.63, 10.71, 10.63, 10.37, 10.59, 10.76, 10.54, 10.60];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261225' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B3');
        expect(res.signal.time).toBe('0936');
        expect(res.signal.price).toBeCloseTo(10.37, 6);
        expect(res.signal.mid).toBeCloseTo(10.58, 2);
        expect(res.ruleText).toContain('B3');
        expect(res.ruleText).toContain('中轨');
        expect(res.explainRows.some(function(r) { return r.label === '逻辑'; })).toBe(true);
    });

    it('买点侧：第一次 1 根下破下轨 → 09:31 买入信号', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) rows.push(bar('2026122414' + String(42 + i).padStart(2, '0'), 10.00));
        const prices = [10.00, 9.00, 8.90, 9.00, 9.10, 9.20, 9.10, 9.00, 9.10, 9.20, 9.10];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261225' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.time).toBe('0931');
        expect(res.signal.price).toBeCloseTo(9.00, 6);
    });

    it('连续多根突破也只返回第一次信号', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) rows.push(bar('2026122414' + String(42 + i).padStart(2, '0'), 10.00));
        const prices = [10.00, 9.00, 8.90, 8.80, 8.70, 8.60, 8.50, 8.40, 8.30, 8.20, 8.10];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261225' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.time).toBe('0931');
        expect(res.signal.index).toBe(1);
    });

    it('目标日无数据 → no-data，不是「未触发」', () => {
        const rows = build002005Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-22',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.NO_DATA);
        expect(res.progressText).toContain('无分钟数据');
    });

    it('次日买且次日未到 → waiting', () => {
        const rows = build002005Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28',
            role: 'buy',
            nowMs: NOW_AFTER_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.WAITING);
        expect(res.progressText).toContain('等待');
    });

    it('盘中 09:35 无信号 → monitoring 进度提示', () => {
        const rows = [];
        for (let i = 0; i < 19; i++) rows.push(bar('2026122414' + String(42 + i).padStart(2, '0'), 10.00));
        const prices = [10.00, 10.00, 10.00, 10.00, 10.00, 10.00];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261225' + hm, c));
        });
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'buy',
            nowMs: Date.parse('2026-12-25T09:35:30+08:00')
        });
        expect(res.status).toBe(BOLL_STATUS.MONITORING);
        expect(res.progressText).toContain('监控中');
    });
});

describe('pickSignalWindow', () => {
    it('只取 09:30~09:40，不含 09:41', () => {
        const rows = build002005Rows();
        rows.push(bar('202612250941', 2.55));
        const win = pickSignalWindow(rows, '2026-12-25');
        expect(win.length).toBe(11);
        expect(win[0].t.slice(8)).toBe('0930');
        expect(win[win.length - 1].t.slice(8)).toBe('0940');
    });
});

describe('buildBollPanelView', () => {
    it('美国线 / BOLL 三线 / 成交量 / 信号标记都能生成坐标', () => {
        const rows = build002005Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-25',
            role: 'sell',
            nowMs: NOW_AFTER_CLOSE
        });
        const view = buildBollPanelView(res.bars, res.signal);
        expect(view).toBeTruthy();
        expect(view.candles.length).toBe(11);
        expect(view.volumeBars.length).toBe(11);
        // 2026-12-29 起时间标签限流到最多 10 个（只减文字刻度，图/蜡烛一根不动）
        expect(view.timeMarks.length).toBe(10);
        expect(view.timeMarks[0].text).toBe('9:30');
        expect(view.timeMarks[view.timeMarks.length - 1].text).toBe('9:40');
        expect(view.signalMarker).toBeTruthy();
        expect(view.signalMarker.text).toBe('卖');
        expect(view.upperLine.split(' ').length).toBeGreaterThan(0);
        expect(view.midLine.split(' ').length).toBeGreaterThan(0);
        expect(view.lowerLine.split(' ').length).toBeGreaterThan(0);
    });

    it('强势股长序列（30 根）：时间标签≤10 且必含首尾/信号根/破位起点，蜡烛与成交量一根不少', () => {
        const rows = [];
        // 09:41~10:10 共 30 根；第 25/26 根收盘突破上轨（连续 2 根），信号根 = 26（10:07）
        for (let step = 11; step <= 40; step++) {
            const total = 9 * 60 + 30 + step;
            const hm = String(Math.floor(total / 60)).padStart(2, '0') + String(total % 60).padStart(2, '0');
            const broke = step >= 36;
            const c = broke ? 10.7 : 10.0;
            rows.push(bar('20261228' + hm, c, { ma: 10.0, ub: 10.5, lb: 9.5 }));
        }
        const signal = { index: 26, type: 'sell', ruleNo: 'B9', timeText: '10:07' };
        const view = buildBollPanelView(rows, signal);
        // 图不变：30 根蜡烛 / 30 根成交量
        expect(view.candles.length).toBe(30);
        expect(view.volumeBars.length).toBe(30);
        // 时间标签限流
        expect(view.timeMarks.length).toBeLessThanOrEqual(10);
        expect(view.timeMarks[0].text).toBe('9:41');
        expect(view.timeMarks[view.timeMarks.length - 1].text).toBe('10:10');
        const sig = view.timeMarks.find(function(m) { return m.text === '10:07'; });
        expect(sig).toBeTruthy();
        expect(sig.tone).toBe('signal');
        // 破位起点（第 25 根 = 10:06）优先标出
        const brk = view.timeMarks.find(function(m) { return m.text === '10:06'; });
        expect(brk).toBeTruthy();
        expect(brk.tone).toBe('break');
        // 标签按时间升序、无重复（用 x 坐标判断顺序，避免 '9:41' 与 '10:06' 的字符串排序陷阱）
        const texts = view.timeMarks.map(function(m) { return m.text; });
        expect(new Set(texts).size).toBe(texts.length);
        const xs = view.timeMarks.map(function(m) { return m.x; });
        expect(xs).toEqual(xs.slice().sort(function(a, b) { return a - b; }));
    });

    it('短序列（≤10 根）无需限流：每根都标', () => {
        const rows = [];
        for (let i = 0; i < 5; i++) {
            rows.push(bar('2026122809' + String(30 + i), 10.0, { ma: 10.0, ub: 10.5, lb: 9.5 }));
        }
        const view = buildBollPanelView(rows, null);
        expect(view.timeMarks.length).toBe(5);
    });
});

describe('北京时间格式化', () => {
    it('2026-12-25 09:45 +08:00 → 日期 / 时分正确（显示时间不补前导 0）', () => {
        expect(toBjDateStr(NOW_AFTER_CLOSE)).toBe('2026-12-25');
        expect(toBjHm(NOW_AFTER_CLOSE)).toBe('09:45');
        expect(toBjTimeText(NOW_AFTER_CLOSE)).toBe('9:45:00');
    });
});

/** 相对 09:30 的第 step 根 → HHMM（step=0 → 0930；10 → 0940；20 → 0950；30 → 1000；330 → 1500） */
function hmOf(step) {
    const total = 9 * 60 + 30 + step;
    return String(Math.floor(total / 60)).padStart(2, '0') + String(total % 60).padStart(2, '0');
}

/** 构造 2026-12-28 合成序列：前 19 根 10.00 + 指定分钟的收盘价 */
function buildSyntheticRows(minutePrices) {
    const rows = [];
    for (let i = 0; i < 19; i++) {
        const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
        rows.push(bar('20261225' + hm, 10.00));
    }
    (minutePrices || []).forEach(function(entry) {
        rows.push(bar('20261228' + entry[0], entry[1]));
    });
    return rows;
}

function flatSteps(from, to, price) {
    const arr = [];
    for (let s = from; s <= to; s++) arr.push([hmOf(s), price]);
    return arr;
}

const NOW_1228_CLOSE = Date.parse('2026-12-28T15:30:00+08:00');

describe('卖点侧档位判定（2026-12-28 v2.0 · 弱票 → 强势股 → 普通票）', () => {
    it('判定顺序：弱票优先，其次强势股，其余普通票；名次缺项按普通票保守处理', () => {
        expect(resolveBollSellTier({ r10: 11, r20: 1, r30: 1 })).toBe('weak');
        expect(resolveBollSellTier({ r10: 1, r20: 1, r30: 1 })).toBe('strong');
        expect(resolveBollSellTier({ r10: 1, r20: 1, r30: null })).toBe('normal');
        expect(resolveBollSellTier({ r10: 1, r20: 5, r30: 20 })).toBe('normal');
        expect(resolveBollSellTier({ r10: null, r20: null, r30: null })).toBe('normal');
    });

    it('attachSellBollTier 给卖点行挂档位字段，不改分组与卖点动作', () => {
        const groups = [{
            topic: '包装',
            items: [
                { name: '佳美包装', sellActionTag: '尾盘卖' },
                { name: '强势票', sellActionTag: '持有' },
                { name: '普通票', sellActionTag: '竞价卖' }
            ]
        }];
        const stat = attachSellBollTier(groups, {
            r10RankMap: new Map([['佳美包装', { rank: 11 }], ['强势票', { rank: 1 }], ['普通票', { rank: 5 }]]),
            r20RankMap: new Map([['强势票', { rank: 1 }]]),
            r30RankList: [{ stock: '强势票' }]
        });
        expect(stat).toEqual({ total: 3, weak: 1, normal: 1, strong: 1 });
        expect(groups[0].items[0].bollTier).toBe('weak');
        expect(groups[0].items[0].bollRank10).toBe(11);
        expect(groups[0].items[0].sellActionTag).toBe('尾盘卖');
        expect(groups[0].items[1].bollTier).toBe('strong');
        expect(groups[0].items[1].bollRank30).toBe(1);
        expect(groups[0].items[2].bollTier).toBe('normal');
        expect(groups[0].items[2].bollRank30).toBeNull();
    });
});

describe('B8 弱票早卖（2026-12-28 v2.0 · 仅卖点侧）', () => {
    it('G11：第 2 根（9:31）起 1 根收盘跌破下轨即卖，不用连续 2 根；不进第二窗口', () => {
        const prices = flatSteps(0, 10, 10.00).map(function(x, i) {
            return [x[0], i === 1 ? 9.00 : 10.00];
        }).concat(flatSteps(11, 20, 10.50)); // 第二窗口故意放 B6 信号，弱票必须无视
        const rows = buildSyntheticRows(prices);
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'weak', nowMs: NOW_1228_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B8');
        expect(res.signal.time).toBe('0931');
        expect(res.signal.price).toBeCloseTo(9.00, 6);
        expect(res.windowNo).toBe(1);
        expect(res.tier).toBe('weak');
        expect(res.tierText).toBe('弱票');
        expect(res.ruleText).toContain('B8');
        expect(res.explainRows.some(function(r) { return r.text.includes('1 根跌破确认'); })).toBe(true);
    });

    it('弱票：B4 让位给 B8（9:32 第 1 根跌破即卖，不等 9:33 第 2 根）', () => {
        const prices = flatSteps(0, 10, 10.00).map(function(x, i) {
            return [x[0], (i === 2 || i === 3) ? 9.00 : 10.00];
        });
        const rows = buildSyntheticRows(prices);
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'weak', nowMs: NOW_1228_CLOSE
        });
        expect(res.signal.ruleNo).toBe('B8');
        expect(res.signal.time).toBe('0932');
    });

    it('弱票仍保留 B2：高开高走连续 2 根上穿上轨照旧卖出', () => {
        const prices = flatSteps(0, 10, 10.00).map(function(x, i) {
            return [x[0], i === 1 ? 10.50 : (i === 2 ? 10.60 : 10.00)];
        });
        const rows = buildSyntheticRows(prices);
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'weak', nowMs: NOW_1228_CLOSE
        });
        expect(res.signal.ruleNo).toBe('B2');
        expect(res.signal.time).toBe('0932');
    });

    it('弱票第一窗口既无 B2 也无 B8 → 9:40 最后一根兜底卖出，绝不进入第二窗口', () => {
        const rows = buildSyntheticRows(flatSteps(0, 30, 10.00));
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'weak', nowMs: NOW_1228_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B8');
        expect(res.signal.time).toBe('0940');
        expect(res.signal.forced).toBe(true);
        expect(res.signal.weakForced).toBe(true);
        expect(res.windowNo).toBe(1);
        expect(res.bars.length).toBe(11);
        expect(res.ruleText).toContain('9:40');
    });
});

describe('B9 强势股延长监控（2026-12-28 v2.0 · 仅卖点侧）', () => {
    it('G12-a：第一窗口无信号，9:51 起连续 2 根上穿上轨 → 9:52 B9 卖出，显示 9:41~10:00 共 20 根', () => {
        const prices = flatSteps(0, 20, 10.00).concat([
            [hmOf(21), 10.50], [hmOf(22), 10.60]
        ]).concat(flatSteps(23, 30, 10.10));
        const rows = buildSyntheticRows(prices);
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'strong', nowMs: NOW_1228_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B9');
        expect(res.signal.time).toBe('0952');
        expect(res.signal.basis).toBe('above');
        expect(res.windowNo).toBe(3);
        expect(res.bars.length).toBe(20);
        expect(res.tier).toBe('strong');
        expect(res.tierText).toBe('强势股');
        expect(res.windowText).toContain('9:41-10:00');
        expect(res.ruleText).toContain('B9');
    });

    it('G12-b：9:51 第 1 根起连续 2 根跌破下轨也生效（常规卖点，不只认上穿）', () => {
        const prices = flatSteps(0, 20, 10.00).concat([
            [hmOf(21), 9.00], [hmOf(22), 8.90]
        ]).concat(flatSteps(23, 30, 9.00));
        const rows = buildSyntheticRows(prices);
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'strong', nowMs: NOW_1228_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B9');
        expect(res.signal.time).toBe('0952');
        expect(res.signal.basis).toBe('below');
        expect(res.bars.length).toBe(20);
    });

    it('强势股 10:00 后仍继续监控，未到收盘不兜底卖出', () => {
        const rows = buildSyntheticRows(flatSteps(0, 30, 10.00));
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'strong',
            nowMs: Date.parse('2026-12-28T10:30:00+08:00')
        });
        expect(res.status).toBe(BOLL_STATUS.MONITORING);
        expect(res.windowNo).toBe(3);
        expect(res.bars.length).toBe(20);
        expect(res.progressText).toContain('强势股延长监控');
    });

    it('强势股全天无信号 → 尾盘最后一根（15:00）兜底卖出', () => {
        const prices = flatSteps(0, 30, 10.00).concat([[hmOf(329), 10.00], [hmOf(330), 10.00]]);
        const rows = buildSyntheticRows(prices);
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-28', role: 'sell', tier: 'strong', nowMs: NOW_1228_CLOSE
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal.ruleNo).toBe('B9');
        expect(res.signal.time).toBe('1500');
        expect(res.signal.forced).toBe(true);
        expect(res.signal.closeForced).toBe(true);
        expect(res.windowNo).toBe(3);
        expect(res.ruleText).toContain('尾盘最后一根');
    });
});

describe('买点侧完全不受档位影响（2026-12-28 铁律）', () => {
    it('同一份 002005 数据无论 tier 传什么，买点信号逐项一致', () => {
        const rows = build002005Rows();
        computeBoll(rows);
        const base = buildBollSignal(rows, {
            targetDate: '2026-12-25', role: 'buy', nowMs: NOW_AFTER_CLOSE
        });
        ['weak', 'normal', 'strong'].forEach(function(tier) {
            const got = buildBollSignal(rows, {
                targetDate: '2026-12-25', role: 'buy', tier: tier, nowMs: NOW_AFTER_CLOSE
            });
            expect(got.tier).toBe('normal');
            expect(got.tierText).toBe('');
            expect(got.signal).toEqual(base.signal);
            expect(got.ruleText).toEqual(base.ruleText);
        });
    });
});
// ══ ★★ [BOLL-LIMIT-UP-GATE 2027-01-02 用户口径 · B10] 买点信号落在涨停价 ⇒ 此刻买不进，自行决定看开板 ══
// 用户原话：「像12月21日买点侧，国光电器，它标的是第四根买，在涨停板上标是不合理的，
//   因为根本买不进……像这种类似一字板盘中开板后，如果添加规则……」
// 拍板：方案 A —— 只修错标（信号落在涨停价不直接标买入）；⛔ 不做「开板回踩中轨买」（方案 B 未采纳）。
// 2027-01-02 补充口径：「不是不买，是看个人判断和反应：此刻买不进，自行决定，等盘中观察，
//   如果开板符合条件，下杀买」—— 标签/说明按此改写（逻辑零改动）。
describe('B10 买点·涨停价闸门（2027-01-02 用户口径：信号落在涨停价 ⇒ 此刻买不进，自行决定看开板）', () => {
    /** 国光电器 002045 2026-12-21 真实早盘：前收 13.46 → 涨停价 14.81 */
    function build002045_1221Rows() {
        const rows = [];
        for (let i = 0; i < 19; i++) {
            const hm = i === 18 ? '1500' : '14' + String(42 + i).padStart(2, '0');
            rows.push(bar('20261218' + hm, 13.46));
        }
        // 真实 1 分钟收盘价（12-21 09:30~09:40）：9:31 封板 14.81，9:37 开板
        const prices = [14.40, 14.81, 14.81, 14.81, 14.81, 14.81, 14.81, 14.40, 14.15, 14.11, 14.40];
        prices.forEach(function(c, i) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, c));
        });
        return rows;
    }

    it('G13：国光电器 002045 2026-12-21 买点侧 9:33 B5 正好打在涨停价 14.81 ⇒ 此刻买不进、自行决定看开板（status=limit-up, signal=null）', () => {
        const rows = build002045_1221Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-21', role: 'buy', code: '002045', name: '国光电器',
            nowMs: Date.parse('2026-12-21T10:00:00+08:00')
        });
        expect(res.status).toBe(BOLL_STATUS.LIMIT_UP);
        expect(res.signal).toBeNull();                       // ⛔ 不画「买」标记
        expect(res.limitUpBlocked.ruleNo).toBe('B5');
        expect(res.limitUpBlocked.timeText).toBe('9:33');
        expect(res.limitUpBlocked.price).toBeCloseTo(14.81, 6);
        expect(res.limitUpBlocked.limitUp).toBeCloseTo(14.81, 6);
        expect(res.progressText).toContain('涨停价');
        expect(res.progressText).toContain('买不进');
        expect(res.progressText).toContain('自行决定');
        expect(res.progressText).toContain('开板');
        expect(res.progressText).toContain('下杀买');
        expect(res.explainRows.some(function(r) { return r.label === '逻辑' && r.text.includes('涨停价'); })).toBe(true);
        expect(res.explainRows.some(function(r) { return r.text.includes('B10'); })).toBe(true);
        expect(res.explainRows.some(function(r) { return r.text.includes('开板') && r.text.includes('下杀买'); })).toBe(true);
        // 图不变、只是不标「买」：美国线 / 三线 / 成交量照旧，signalMarker 必须为空
        const view = buildBollPanelView(res.bars, res.signal);
        expect(view).toBeTruthy();
        expect(view.signalMarker).toBeNull();
        expect(view.candles.length).toBe(res.bars.length);
        // ruleText 里有 B10 闸门说明
        expect(res.ruleText).toContain('B10');
    });

    it('对照（不命中）：同一份数据若按 20% 板块（300 开头）算涨停价 16.15 ⇒ 14.81 不是涨停价 ⇒ B5 照常成立', () => {
        const rows = build002045_1221Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-21', role: 'buy', code: '300045', name: '国光电器',
            nowMs: Date.parse('2026-12-21T10:00:00+08:00')
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal).toBeTruthy();
        expect(res.signal.ruleNo).toBe('B5');
        expect(res.signal.price).toBeCloseTo(14.81, 6);
        expect(res.limitUpBlocked).toBeNull();
    });

    it('卖点侧不受闸门影响：同一份数据 9:31 卖点 B2 落在涨停价 14.81 照常卖（涨停价卖出是最优价）', () => {
        const rows = build002045_1221Rows();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-21', role: 'sell', tier: 'normal', code: '002045', name: '国光电器',
            nowMs: Date.parse('2026-12-21T10:00:00+08:00')
        });
        expect(res.status).toBe(BOLL_STATUS.TRIGGERED);
        expect(res.signal).toBeTruthy();
        expect(res.signal.price).toBeCloseTo(14.81, 6);
    });

    it('resolveLimitUpPrice：主板 10% / 主板ST 5% / 创业板·科创板 20% / 北交所 30%（复用 getLimitUpPct）', () => {
        const rows = build002045_1221Rows();
        expect(resolveLimitUpPrice(rows, '2026-12-21', '002045', '国光电器')).toBeCloseTo(14.81, 6);
        expect(resolveLimitUpPrice(rows, '2026-12-21', '002045', 'ST国光')).toBeCloseTo(14.13, 6);
        expect(resolveLimitUpPrice(rows, '2026-12-21', '300045', '国光电器')).toBeCloseTo(16.15, 6);
        expect(resolveLimitUpPrice(rows, '2026-12-21', '688045', '国光电器')).toBeCloseTo(16.15, 6);
        expect(resolveLimitUpPrice(rows, '2026-12-21', '830045', '国光电器')).toBeCloseTo(17.50, 6);
        expect(LIMIT_UP_PRICE_EPS).toBe(0.005);
    });

    it('§10：没有目标日之前的 bar（前收判不出）⇒ 涨停价 null ⇒ 闸门不生效（⛔ 不因判不出清掉信号）', () => {
        // rows 里只有目标日 2026-12-21 自己的 bar（历史最早一天，没有前一日前收）
        const rows = [];
        for (let i = 0; i < 11; i++) {
            const hm = i === 0 ? '0930' : '09' + String(30 + i).padStart(2, '0');
            rows.push(bar('20261221' + hm, 14.81));
        }
        expect(resolveLimitUpPrice(rows, '2026-12-21', '002045', '国光电器')).toBeNull();
        computeBoll(rows);
        const res = buildBollSignal(rows, {
            targetDate: '2026-12-21', role: 'buy', code: '002045', name: '国光电器',
            nowMs: Date.parse('2026-12-21T10:00:00+08:00')
        });
        // 闸门判不出 ⇒ 不拦（结果保持原状态，不是 limit-up）
        expect(res.status).not.toBe(BOLL_STATUS.LIMIT_UP);
        expect(res.limitUpBlocked).toBeNull();
    });

    it('静态契约：useBollSignal 传 code/name（★漏传会静默退化成 10% 兜底）；badge 有涨停价文案', () => {
        const comp = readFileSync(new URL('../../composables/useBollSignal.js', import.meta.url), 'utf8');
        expect(comp).toContain('code: t.code,');
        expect(comp).toContain('name: t.name,');
        const badge = readFileSync(new URL('../../components/bollsignal/BollSignalBadge.vue', import.meta.url), 'utf8');
        expect(badge).toContain("s.status === 'limit-up'");
        expect(badge).toContain('涨停价·看开板');
        expect(badge).toContain('.boll-badge-status-limit-up');
    });
});
