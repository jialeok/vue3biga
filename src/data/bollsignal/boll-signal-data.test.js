import { describe, it, expect } from 'vitest';
import { parseThsLineAll } from './boll-signal-data.js';

/** 构造一段最小可用的同花顺 61/all.js 文本（quotebridge(...) 包裹） */
function wrap(obj) {
    return 'quotebridge_v6_line_hs_002005_61_all(' + JSON.stringify(obj) + ')';
}

describe('parseThsLineAll：同花顺 61/all.js 压缩列解码', () => {
    it('低点 / 开-低 / 高-低 / 收-低 + priceFactor=100 能还原 OHLC', () => {
        const text = wrap({
            priceFactor: 100,
            sortYear: [[2026, 3]],
            dates: '12250930,12250931,12250932',
            // 每 4 个一组：[low, open-low, high-low, close-low]
            price: '749,0,1,0,750,1,2,1,751,2,3,2',
            volumn: '100,200,300'
        });
        const rows = parseThsLineAll(text);
        expect(rows.length).toBe(3);
        expect(rows[0].t).toBe('202612250930');
        expect(rows[0].o).toBeCloseTo(7.49, 6);
        expect(rows[0].h).toBeCloseTo(7.50, 6);
        expect(rows[0].l).toBeCloseTo(7.49, 6);
        expect(rows[0].c).toBeCloseTo(7.49, 6);
        expect(rows[0].v).toBe(100);
        expect(rows[2].o).toBeCloseTo(7.53, 6);
        expect(rows[2].h).toBeCloseTo(7.54, 6);
        expect(rows[2].c).toBeCloseTo(7.53, 6);
    });

    it('换个 priceFactor / 年份也能还原（避免只验证自己写死的那组）', () => {
        const text = wrap({
            priceFactor: 1000,
            sortYear: [[2025, 1]],
            dates: '01020931',
            price: '15000,100,200,50',
            volumn: '500'
        });
        const rows = parseThsLineAll(text);
        expect(rows.length).toBe(1);
        expect(rows[0].t).toBe('202501020931');
        expect(rows[0].l).toBeCloseTo(15.0, 6);
        expect(rows[0].o).toBeCloseTo(15.1, 6);
        expect(rows[0].h).toBeCloseTo(15.2, 6);
        expect(rows[0].c).toBeCloseTo(15.05, 6);
        expect(rows[0].v).toBe(500);
    });

    it('非 quotebridge(...) 格式直接报错，不返回假数据', () => {
        expect(function() { parseThsLineAll('<html>403 Forbidden</html>'); })
            .toThrow(/格式不匹配/);
    });
});