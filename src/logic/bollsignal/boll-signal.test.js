import { describe, it, expect } from 'vitest';
import {
    BOLL_STATUS,
    computeBoll,
    buildBollSignal,
    buildBollPanelView,
    pickSignalWindow,
    toBjDateStr,
    toBjHm,
    toBjTimeText
} from './boll-signal.js';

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
        expect(view.timeMarks.length).toBe(11);
        expect(view.timeMarks[0].text).toBe('9:30');
        expect(view.timeMarks[10].text).toBe('9:40');
        expect(view.signalMarker).toBeTruthy();
        expect(view.signalMarker.text).toBe('卖');
        expect(view.upperLine.split(' ').length).toBeGreaterThan(0);
        expect(view.midLine.split(' ').length).toBeGreaterThan(0);
        expect(view.lowerLine.split(' ').length).toBeGreaterThan(0);
    });
});

describe('北京时间格式化', () => {
    it('2026-12-25 09:45 +08:00 → 日期 / 时分正确（显示时间不补前导 0）', () => {
        expect(toBjDateStr(NOW_AFTER_CLOSE)).toBe('2026-12-25');
        expect(toBjHm(NOW_AFTER_CLOSE)).toBe('09:45');
        expect(toBjTimeText(NOW_AFTER_CLOSE)).toBe('9:45:00');
    });
});