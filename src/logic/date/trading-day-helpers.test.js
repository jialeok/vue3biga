// 上一交易日口径：周一必须取周五，周日/周一都不能把周末当比较基准。
import { describe, it, expect, vi } from 'vitest';
import { getPreviousTradingDay } from './trading-day-helpers.js';

vi.mock('../../data/supabase-client.js', () => ({
  loadAllData: () => ({ holidays: [], tradingDays: [] })
}));
vi.mock('../../data/calendar-cache.js', () => ({ replaceInPlace: vi.fn() }));
vi.mock('../app-state.js', () => ({ state: {} }));



describe('getPreviousTradingDay · 周末与周一', () => {
  it('2026-12-21 周一 ⇒ 2026-12-18 周五，绝不是 12-20 周日', () => {
    expect(getPreviousTradingDay('2026-12-21')).toBe('2026-12-18');
  });

  it('周日查看时也回退到周五；周二则取周一', () => {
    expect(getPreviousTradingDay('2026-12-20')).toBe('2026-12-18');
    expect(getPreviousTradingDay('2026-12-22')).toBe('2026-12-21');
  });
});