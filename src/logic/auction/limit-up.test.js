import { describe, it, expect } from 'vitest';
import { getLimitUpPct, parseAucPct, formatAucPct, isAuctionYiZi, buildYiZiSet, isStStockName, getCloseLimitState, getCloseNameTone, getBoardKind, isHighLimitBoard, getAuctionLimitState, getLimitStateByPct, isAucPctOutOfRange, buildAuctionPctMap, resolveAuctionPct, AUCPCT_MAX_ROUND_OVER, BOARD_STAR, BOARD_GROWTH, BOARD_BJ, BOARD_MAIN, BOARD_UNKNOWN } from './limit-up.js';

// [2026-09-22] 涨跌停看板：「竞价就涨停 / 竞价就跌停」判定。
// 与 getCloseLimitState 共用同一个核心（涨跌停幅度只有一份口径），这里锁住的是【竞价口径】的语义。
describe('getAuctionLimitState 竞价涨停/跌停', () => {
  it('竞价涨幅打到涨停 → up（含四舍五入容差）', () => {
    expect(getAuctionLimitState('+10.02%', '600371', '万向德农')).toBe('up');
    expect(getAuctionLimitState('+9.98%', '600371', '万向德农')).toBe('up');
    expect(getAuctionLimitState(10, '600371', '万向德农')).toBe('up');
  });
  it('竞价涨幅打到跌停 → down', () => {
    expect(getAuctionLimitState('-9.97%', '600371', '万向德农')).toBe('down');
    expect(getAuctionLimitState(-10, '600371', '万向德农')).toBe('down');
  });
  it('没打到板价 → null（常规展示，不标记）', () => {
    expect(getAuctionLimitState('+3.25%', '600371', '万向德农')).toBeNull();
    expect(getAuctionLimitState('-2.10%', '600371', '万向德农')).toBeNull();
    expect(getAuctionLimitState('0', '600371', '万向德农')).toBeNull();
  });
  it('⚠️ 无竞价涨幅数据 → null（⛔ 绝不退化成 up/down，§10）', () => {
    expect(getAuctionLimitState('', '600371', '万向德农')).toBeNull();
    expect(getAuctionLimitState(null, '600371', '万向德农')).toBeNull();
    expect(getAuctionLimitState(undefined, '600371', '万向德农')).toBeNull();
    expect(getAuctionLimitState('abc', '600371', '万向德农')).toBeNull();
  });
  it('按板块走各自的幅度（科创/创业 20%、北交所 30%）', () => {
    expect(getAuctionLimitState('+12%', '688111', '金山办公')).toBeNull();   // 主板早涨停了，科创板还没到
    expect(getAuctionLimitState('+20%', '688111', '金山办公')).toBe('up');
    expect(getAuctionLimitState('+20%', '830799', '某某')).toBeNull();       // 北交所要 30%
    expect(getAuctionLimitState('+30%', '830799', '某某')).toBe('up');
    expect(getAuctionLimitState('-30%', '830799', '某某')).toBe('down');
  });
  it('与收盘口径共用同一个核心（改一处两边同时生效）', () => {
    const args = ['+10.02%', '600371', '万向德农'];
    expect(getAuctionLimitState(...args)).toBe(getCloseLimitState(...args));
    expect(getLimitStateByPct(...args)).toBe('up');
  });
});

// [HIGH-LIMIT-BOARD 2026-09-21] 板块识别：早盘竞价列表「科创/创业/北交所 → 浅灰删除线」的判据。
describe('getBoardKind 板块识别', () => {
  it('科创板 688/689', () => {
    expect(getBoardKind('688111')).toBe(BOARD_STAR);
    expect(getBoardKind('689009')).toBe(BOARD_STAR);
  });
  it('创业板 300/301', () => {
    expect(getBoardKind('300750')).toBe(BOARD_GROWTH);
    expect(getBoardKind('301269')).toBe(BOARD_GROWTH);
  });
  it('北交所 43/83/87/88/92', () => {
    ['430047', '830799', '872925', '880000', '920002'].forEach(c => {
      expect(getBoardKind(c)).toBe(BOARD_BJ);
    });
  });
  it('主板 60/00/01', () => {
    expect(getBoardKind('600371')).toBe(BOARD_MAIN);
    expect(getBoardKind('000001')).toBe(BOARD_MAIN);
    expect(getBoardKind('001979')).toBe(BOARD_MAIN);
  });
  it('缺代码 / 非数字 → UNKNOWN（⛔ 不猜成主板）', () => {
    expect(getBoardKind('')).toBe(BOARD_UNKNOWN);
    expect(getBoardKind(null)).toBe(BOARD_UNKNOWN);
    expect(getBoardKind(undefined)).toBe(BOARD_UNKNOWN);
    expect(getBoardKind('abcdef')).toBe(BOARD_UNKNOWN);
  });
  it('带非数字字符也能识别（代码可能被写成 sh688111）', () => {
    expect(getBoardKind('sh688111')).toBe(BOARD_STAR);
    expect(getBoardKind('688 111')).toBe(BOARD_STAR);
  });
});

describe('isHighLimitBoard 涨跌幅放开板', () => {
  it('科创 / 创业 / 北交所 → true', () => {
    ['688111', '689009', '300750', '301269', '830799', '920002'].forEach(c => {
      expect(isHighLimitBoard(c)).toBe(true);
    });
  });
  it('主板 → false', () => {
    expect(isHighLimitBoard('600371')).toBe(false);
    expect(isHighLimitBoard('000001')).toBe(false);
  });
  it('⚠️ 主板 ST（5%）不算放开板 —— 判据是板块，不是「涨跌幅≠10%」', () => {
    expect(isHighLimitBoard('600371')).toBe(false);
    expect(getLimitUpPct('600371', '*ST某某')).toBe(5); // 幅度确实是 5%，但板块仍是主板
    expect(getBoardKind('600371')).toBe(BOARD_MAIN);
  });
  it('缺代码 → false（§40 不猜，宁可漏标也不乱标）', () => {
    expect(isHighLimitBoard('')).toBe(false);
    expect(isHighLimitBoard(null)).toBe(false);
  });
});

describe('limit-up 涨停幅度', () => {
  it('主板 10% / ST 5%', () => {
    expect(getLimitUpPct('600371', '万向德农')).toBe(10);
    expect(getLimitUpPct('000001', '平安银行')).toBe(10);
    expect(getLimitUpPct('600371', '*ST某某')).toBe(5);
  });
  it('创业板/科创板 20%（ST 也是 20%）', () => {
    expect(getLimitUpPct('300750', '宁德时代')).toBe(20);
    expect(getLimitUpPct('688111', '金山办公')).toBe(20);
    expect(getLimitUpPct('300750', 'ST某某')).toBe(20);
  });
  it('北交所 30%', () => {
    expect(getLimitUpPct('830799', '某某')).toBe(30);
    expect(getLimitUpPct('920002', '某某')).toBe(30);
  });
  it('缺代码按主板兜底（ST 名走 5%）', () => {
    expect(getLimitUpPct('', '某某')).toBe(10);
    expect(getLimitUpPct(null, 'ST某某')).toBe(5);
  });
  it('ST 名称识别', () => {
    expect(isStStockName('*ST海航')).toBe(true);
    expect(isStStockName('ST中安')).toBe(true);
    expect(isStStockName('中百集团')).toBe(false);
  });
});

describe('parseAucPct', () => {
  it('解析常见写法，解析不出返回 null（不退化成 0）', () => {
    expect(parseAucPct('+10.02%')).toBe(10.02);
    expect(parseAucPct('-7.71%')).toBe(-7.71);
    expect(parseAucPct('10.02')).toBe(10.02);
    expect(parseAucPct('')).toBe(null);
    expect(parseAucPct(null)).toBe(null);
    expect(parseAucPct('-')).toBe(null);
  });
});

// [AUC-BADGE 2026-09-29] 竞价涨幅的【展示文本】：与 parseAucPct 配对（一个解析一个格式化，§6 单一实现）。
// 原本散落在 view-helpers.js 里手写 toFixed(2)，现在抽到 limit-up.js —— 早盘竞价与决策看板共用同一份。
describe('formatAucPct', () => {
  it('正数补 +、固定 2 位小数（与早盘竞价看板同一口径）', () => {
    expect(formatAucPct(1.2)).toBe('+1.20%');
    expect(formatAucPct(10.02)).toBe('+10.02%');
    expect(formatAucPct('+3.5%')).toBe('+3.50%');
  });
  it('负数保留 -、平开就是 0.00%（不带符号）', () => {
    expect(formatAucPct(-2.6)).toBe('-2.60%');
    expect(formatAucPct('-7.71%')).toBe('-7.71%');
    expect(formatAucPct(0)).toBe('0.00%');
  });
  it('⚠️ §10：缺数据 → 空串（⛔ 绝不补成 0.00% 把「没查到」画成「平开」）', () => {
    expect(formatAucPct(null)).toBe('');
    expect(formatAucPct(undefined)).toBe('');
    expect(formatAucPct('')).toBe('');
    expect(formatAucPct('abc')).toBe('');
    expect(formatAucPct(NaN)).toBe('');
  });
  it('与 parseAucPct 往返一致（parse → format 保持数值语义）', () => {
    expect(formatAucPct(parseAucPct('-0.98%'))).toBe('-0.98%');
    expect(formatAucPct(parseAucPct('+4.83%'))).toBe('+4.83%');
  });
});

describe('isAuctionYiZi 竞价一字判定', () => {
  it('主板 10.02% 判一字，9.5% 不判', () => {
    expect(isAuctionYiZi({ stock: '华脉科技', auc_pct_chg: '+10.02%' }, '603042')).toBe(true);
    expect(isAuctionYiZi({ stock: '中百集团', auc_pct_chg: '+8.44%' }, '000759')).toBe(false);
    expect(isAuctionYiZi({ stock: '亚盛集团', auc_pct_chg: '+9.47%' }, '600108')).toBe(false);
  });
  it('四舍五入容差：9.98% 仍判一字', () => {
    expect(isAuctionYiZi({ stock: '某某', auc_pct_chg: '+9.98%' }, '600000')).toBe(true);
  });
  it('创业板需 20% 才算一字（12% 不算）', () => {
    expect(isAuctionYiZi({ stock: '某某', auc_pct_chg: '+12.00%' }, '300750')).toBe(false);
    expect(isAuctionYiZi({ stock: '某某', auc_pct_chg: '+20.00%' }, '300750')).toBe(true);
  });
  it('ST 主板 5% 即一字', () => {
    expect(isAuctionYiZi({ stock: '*ST某某', auc_pct_chg: '+5.03%' }, '600000')).toBe(true);
  });
  it('无竞价涨幅字段 → false（绝不把没数据当成一字）', () => {
    expect(isAuctionYiZi({ stock: '某某' }, '600000')).toBe(false);
    expect(isAuctionYiZi(null, '600000')).toBe(false);
  });
});

// ══════════════════════════════════════════════════════════════════════════════════════
// [AUC-SANE 2026-10-12 用户口径] 竞价涨幅【物理越界】闸门
//
// 现场（用户 2026-10-12 报障，已用同花顺 + 库内 updated_at 双向取证）：
//   numcat daily_auc 把 时代万恒(600241) 的竞价涨幅写成 +16.74%，真实只有 +6.12%
//   —— 主板涨停 10%，16.74% 物理上不可能。旧判据「pct ≥ 涨停幅度」让它命中 ⇒ 被当成
//   【竞价一字·买不进】跳过 ⇒ 题材量比看板顺延取龙二 紫竹高科 ⇒ **真龙一被漏选**。
//
// 这个 describe 钉住两条不变量（改坏了会立刻红）：
//   ① 越界判定本身（物理上界 = 涨停幅度 + 0.5，0.5 来自涨停价四舍五入到「分」）；
//   ② 越界值**永远不判一字**，而合法的一字（含 10.03% / 10.04% 这类四舍五入值）不受影响。
// ══════════════════════════════════════════════════════════════════════════════════════
describe('isAucPctOutOfRange 竞价涨幅物理越界（坏值闸门）', () => {
  it('主板 10% 板：真实一字（≤10.5%）不越界，numcat 坏值越界', () => {
    expect(isAucPctOutOfRange('+10.00%', '600241', '时代万恒')).toBe(false);
    expect(isAucPctOutOfRange('+10.03%', '001300', '三柏硕')).toBe(false);   // 实测的真实一字
    expect(isAucPctOutOfRange('+10.04%', '002242', '九阳股份')).toBe(false); // 实测的真实一字
    expect(isAucPctOutOfRange('+10.50%', '600241', '时代万恒')).toBe(false); // 恰好等于上界
    expect(isAucPctOutOfRange('+16.74%', '600241', '时代万恒')).toBe(true);  // ★ 事故现场
    expect(isAucPctOutOfRange('+10.60%', '601118', '海南橡胶')).toBe(true);  // ★ 同日受害票
    expect(isAucPctOutOfRange('+20.99%', '600812', '华北制药')).toBe(true);
    expect(isAucPctOutOfRange('+16.91%', '603533', '掌阅科技')).toBe(true);
    // 上界 = 涨停幅度 + AUCPCT_MAX_ROUND_OVER（改常量必须连这里一起改 —— 把口径钉死）
    const hi = 10 + AUCPCT_MAX_ROUND_OVER;
    expect(isAucPctOutOfRange('+' + hi.toFixed(2) + '%', '600241', '时代万恒')).toBe(false);
    expect(isAucPctOutOfRange('+' + (hi + 0.01).toFixed(2) + '%', '600241', '时代万恒')).toBe(true);
  });
  it('按板块走各自的上界（创业板/科创板 20%、北交所 30%、ST 5%）', () => {
    expect(isAucPctOutOfRange('+20.50%', '300750', '宁德时代')).toBe(false);
    expect(isAucPctOutOfRange('+25.00%', '300750', '宁德时代')).toBe(true);
    expect(isAucPctOutOfRange('+17.91%', '300530', '领湃科技')).toBe(false); // 20% 板内，不算越界
    expect(isAucPctOutOfRange('+30.50%', '830799', '某某')).toBe(false);
    expect(isAucPctOutOfRange('+35.00%', '830799', '某某')).toBe(true);
    expect(isAucPctOutOfRange('+5.50%', '600000', '*ST某某')).toBe(false);
    expect(isAucPctOutOfRange('+8.00%', '600000', '*ST某某')).toBe(true);    // ST 5% 板，+8% 不可能
  });
  it('跌停方向同样受约束（下界 = −涨停幅度 − 0.5）', () => {
    expect(isAucPctOutOfRange('-10.04%', '600241', '时代万恒')).toBe(false);
    expect(isAucPctOutOfRange('-15.00%', '600241', '时代万恒')).toBe(true);
    expect(isAucPctOutOfRange('-9.89%', '001300', '三柏硕')).toBe(false);
  });
  it('§10：缺数据 ≠ 越界（false），两者含义不同，不可混用', () => {
    expect(isAucPctOutOfRange(null, '600241', '时代万恒')).toBe(false);
    expect(isAucPctOutOfRange(undefined, '600241', '时代万恒')).toBe(false);
    expect(isAucPctOutOfRange('', '600241', '时代万恒')).toBe(false);
    expect(isAucPctOutOfRange('abc', '600241', '时代万恒')).toBe(false);
  });
  it('代码缺失 → 按主板 10% 兜底（与 getLimitUpPct 同口径，§6）', () => {
    expect(isAucPctOutOfRange('+10.03%', '', '某某')).toBe(false);
    expect(isAucPctOutOfRange('+16.74%', '', '某某')).toBe(true);
  });
});

describe('isAuctionYiZi × 越界闸门（越界值绝不判一字）', () => {
  it('★ 事故回归：时代万恒 +16.74%（主板）不再被判成一字 → 真龙一不会被跳过', () => {
    const row = { stock: '时代万恒', auc_pct_chg: '+16.74%', code: '600241' };
    expect(isAuctionYiZi(row, '600241')).toBe(false);
    // 真值（同花顺 +6.12%）本来也不是一字 —— 两种口径下结论一致，说明这条修复不改变正确结论
    expect(isAuctionYiZi({ stock: '时代万恒', auc_pct_chg: '+6.12%', code: '600241' }, '600241')).toBe(false);
  });
  it('同日其它受害票同样不再假一字', () => {
    expect(isAuctionYiZi({ stock: '掌阅科技', auc_pct_chg: '+16.91%' }, '603533')).toBe(false);
    expect(isAuctionYiZi({ stock: '华北制药', auc_pct_chg: '+20.99%' }, '600812')).toBe(false);
    expect(isAuctionYiZi({ stock: '海南橡胶', auc_pct_chg: '+10.60%' }, '601118')).toBe(false);
  });
  it('⛔ 合法的一字一个都不能少（防过度拦截）', () => {
    expect(isAuctionYiZi({ stock: '三柏硕', auc_pct_chg: '+10.03%' }, '001300')).toBe(true);
    expect(isAuctionYiZi({ stock: '九阳股份', auc_pct_chg: '+10.04%' }, '002242')).toBe(true);
    expect(isAuctionYiZi({ stock: '某某', auc_pct_chg: '+9.98%' }, '600000')).toBe(true);
    expect(isAuctionYiZi({ stock: '某某', auc_pct_chg: '+20.00%' }, '300750')).toBe(true);
    expect(isAuctionYiZi({ stock: '*ST某某', auc_pct_chg: '+5.03%' }, '600000')).toBe(true);
  });
});

describe('isAucPctOutOfRange × 已知有界副作用（⛔ 不是 bug，别去「修」）', () => {
  // 全库 54914 行（2026-03-06 ~ 2026-10-12）实测：闸门唯一会误伤的类别 =
  //   新股/次新股【上市后前 5 个交易日不设涨跌幅限制】（全面注册制后主板同样适用）。
  // 这 6 行都是真值，却被判越界 ⇒ 当日不会被判「竞价一字」。
  // 定调：可接受（7 个月 6 行，且次新首日无「一字买不进」的实盘含义），
  //   换来「坏值 ⇒ 成片漏选真龙一」这个系统性错误被掐断。
  // ⛔ 本判据是纯函数、拿不到上市日期 ⇒ 刻意不做次新豁免（不引入新数据依赖，§32/§36）。
  // ⛔ worker 侧已配套修正：同花顺（权威源）回补的值【即使仍越界也如实入库】，
  //    所以这 6 类真实数据**不会**因此被丢空（见 morning-workflow.js#repairOutOfRangeAucPct）。
  it('新股上市前 5 日（不设涨跌幅）：会被判越界 —— 已知且可接受', () => {
    expect(isAucPctOutOfRange(+458.38, '603435', '嘉德利')).toBe(true);
    expect(isAucPctOutOfRange(+800.0, '301583', '托伦斯')).toBe(true);
    expect(isAucPctOutOfRange(-12.89, '603407', '长裕集团')).toBe(true);
  });
  it('副作用范围：这类票当日不判一字（是行为改变，不是数据丢失）', () => {
    expect(isAuctionYiZi({ stock: '托伦斯', auc_pct_chg: '+800.00%' }, '301583')).toBe(false);
  });
});

describe('buildYiZiSet', () => {
  it('批量产出名称集合', () => {
    const list = [
      { stock: '甲', auc_pct_chg: '+10.01%', code: '600001' },
      { stock: '乙', auc_pct_chg: '+3.00%', code: '600002' },
      { stock: '丙', auc_pct_chg: '+19.99%', code: '300001' }
    ];
    const set = buildYiZiSet(list);
    expect([...set].sort()).toEqual(['丙', '甲']);
  });
});

describe('getCloseLimitState 收盘涨停/跌停判定（2026-09-11 新增）', () => {
  it('主板：+10.02% 涨停 / -9.97% 跌停 / ±9.5% 都不是', () => {
    expect(getCloseLimitState('+10.02%', '600865', '百大集团')).toBe('up');
    expect(getCloseLimitState('-9.97%', '600865', '百大集团')).toBe('down');
    expect(getCloseLimitState('+9.50%', '600865', '百大集团')).toBe(null);
    expect(getCloseLimitState('-9.50%', '600865', '百大集团')).toBe(null);
  });

  it('四舍五入容差：+9.88%（低价股涨停价四舍五入所致）仍判涨停', () => {
    expect(getCloseLimitState('+9.88%', '600000', '某某')).toBe('up');
    expect(getCloseLimitState('-9.88%', '600000', '某某')).toBe('down');
  });

  it('创业板/科创板 20%、北交所 30%、ST 主板 5%', () => {
    expect(getCloseLimitState('+20.00%', '300750', '宁德时代')).toBe('up');
    expect(getCloseLimitState('+10.00%', '300750', '宁德时代')).toBe(null); // 10% 不是创业板涨停
    expect(getCloseLimitState('+30.00%', '830799', '某某')).toBe('up');
    expect(getCloseLimitState('+5.03%', '600000', '*ST某某')).toBe('up');
    expect(getCloseLimitState('-5.03%', '600000', '*ST某某')).toBe('down');
  });

  it('接受 number 入参；0% 与无数据都返回 null（绝不把没数据当停板）', () => {
    expect(getCloseLimitState(10.01, '600000', '某某')).toBe('up');
    expect(getCloseLimitState(0, '600000', '某某')).toBe(null);
    expect(getCloseLimitState('', '600000', '某某')).toBe(null);
    expect(getCloseLimitState(null, '600000', '某某')).toBe(null);
    expect(getCloseLimitState(undefined, '600000', '某某')).toBe(null);
  });

  it('缺代码按主板 10% 兜底', () => {
    expect(getCloseLimitState('+10.00%', '', '某某')).toBe('up');
  });
});

describe('getCloseNameTone 股票名字体颜色档位（2026-09-11 新增）', () => {
  // 闸门就绪 = 题材模式 + 该日已是收盘口径（北京 16:05 起）
  const READY = { byTopic: true, closeWindow: true };

  it('收盘涨幅 > 0 → 红（up）', () => {
    expect(getCloseNameTone(3.21, READY)).toBe('up');
    expect(getCloseNameTone('+0.01%', READY)).toBe('up');
    expect(getCloseNameTone('+10.00%', READY)).toBe('up');
  });

  it('收盘涨幅 < 0 → 绿（down）', () => {
    expect(getCloseNameTone(-2.5, READY)).toBe('down');
    expect(getCloseNameTone('-0.01%', READY)).toBe('down');
    expect(getCloseNameTone('-9.97%', READY)).toBe('down');
  });

  it('平盘（= 0）→ null（保持默认色，不作红/绿）', () => {
    expect(getCloseNameTone(0, READY)).toBe(null);
    expect(getCloseNameTone('0', READY)).toBe(null);
    expect(getCloseNameTone('0.00%', READY)).toBe(null);
    expect(getCloseNameTone('-0', READY)).toBe(null);
  });

  it('无数据 → null（§10：绝不把「没数据」着色）', () => {
    expect(getCloseNameTone(null, READY)).toBe(null);
    expect(getCloseNameTone(undefined, READY)).toBe(null);
    expect(getCloseNameTone('', READY)).toBe(null);
    expect(getCloseNameTone('--', READY)).toBe(null);
    expect(getCloseNameTone(NaN, READY)).toBe(null);
    expect(getCloseNameTone(Infinity, READY)).toBe(null);
  });

  it('与停板判定相互独立：未涨停但上涨仍然上红色', () => {
    // +3% 不是涨停（getCloseLimitState → null），但方向为涨 → 名字要红
    expect(getCloseLimitState('+3.00%', '600000', '某某')).toBe(null);
    expect(getCloseNameTone('+3.00%', READY)).toBe('up');
  });

  it('【核心需求】早盘未到收盘口径 → 一律不上色（change_pct 只是竞价副本）', () => {
    // 竞价阶段哪怕涨幅 +9.9%（看起来是红的），也必须保持默认黑
    expect(getCloseNameTone('+9.90%', { byTopic: true, closeWindow: false })).toBe(null);
    expect(getCloseNameTone('-5.00%', { byTopic: true, closeWindow: false })).toBe(null);
  });

  it('非题材模式 → 不上色（与竞价一字 / 停板蚂蚁线同口径）', () => {
    expect(getCloseNameTone('+3.00%', { byTopic: false, closeWindow: true })).toBe(null);
    expect(getCloseNameTone('-3.00%', {})).toBe(null);
  });

  it('闸门内置：ctx 缺失/不完整 → 安全方向（不上色），绝不拿竞价副本冒充收盘', () => {
    expect(getCloseNameTone('+9.90%')).toBe(null);
    expect(getCloseNameTone('+9.90%', null)).toBe(null);
    expect(getCloseNameTone('+9.90%', { byTopic: true })).toBe(null);
    expect(getCloseNameTone('+9.90%', { closeWindow: true })).toBe(null);
  });
});

// ★★ [WEAK-HUDDLE-LIMITDOWN 2026-11-29 二修 · 9/16 国芳 / 11/2 新华 没灰化]
//   根因：决策看板的行只来自「当日正式列表 / 灰行」，抱团票常常不在里面 ⇒ 行内 auc 是 null ⇒ 跌停判不出来。
//   修法：用当日 market_metrics(scope=auction) 全量行建 Map，取值「Map 优先 → 行内兜底 → null」。
describe('buildAuctionPctMap / resolveAuctionPct 全日竞价涨幅口径', () => {
  it('建 Map：只收有值的行；字符串百分号能解析', () => {
    const m = buildAuctionPctMap([
      { stock: '国芳集团', auc_pct_chg: '-10.01%' },
      { stock: '新华传媒', aucPctChg: '-10.03%' },
      { stock: '缺数据', auc_pct_chg: null },
      { stock: '', auc_pct_chg: '1.00%' }
    ]);
    expect(m.get('国芳集团')).toBe(-10.01);
    expect(m.get('新华传媒')).toBe(-10.03);
    expect(m.has('缺数据')).toBe(false);
    expect(m.has('')).toBe(false);
  });

  it('§10：空数组 / null ⇒ null（= 判不出，⛔ 不伪造成空 Map）', () => {
    expect(buildAuctionPctMap([])).toBe(null);
    expect(buildAuctionPctMap(null)).toBe(null);
  });

  it('取值：Map 优先于当日行（行内 null 也能靠 Map 判出跌停）', () => {
    const m = buildAuctionPctMap([{ stock: '新华传媒', auc_pct_chg: '-10.03%' }]);
    expect(resolveAuctionPct(m, '新华传媒', null)).toBe(-10.03);
    expect(getAuctionLimitState(resolveAuctionPct(m, '新华传媒', null), '600825', '新华传媒')).toBe('down');
  });

  it('取值：Map 没有这只票 ⇒ 回落行内值；两边都没有 ⇒ null', () => {
    const m = buildAuctionPctMap([{ stock: '别的票', auc_pct_chg: '1.00%' }]);
    expect(resolveAuctionPct(m, '一鸣食品', '-9.96%')).toBe(-9.96);
    expect(resolveAuctionPct(null, '一鸣食品', '-9.96%')).toBe(-9.96);
    expect(resolveAuctionPct(null, '一鸣食品', null)).toBe(null);
  });
});
