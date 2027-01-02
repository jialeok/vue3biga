#!/usr/bin/env node
// ===========================================================================
// audit-boll-rules.mjs — 布尔线规则审计（B0 / B1 / B2）
//
// 用法：
//   node src/components/bollsignal/rules/audit-boll-rules.mjs
//   BOLL_ROOT=/path/to/biga-main node src/components/bollsignal/rules/audit-boll-rules.mjs
//
// 防假绿铁律：判定文件 / 规则文件读不到 ⇒ exit 2，绝不输出「全 PASS」。
// ===========================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MARK = path.join('src', 'logic', 'bollsignal', 'boll-signal.js');

function walkUp(from) {
    let cur = path.resolve(from);
    for (let i = 0; i < 12; i++) {
        if (fs.existsSync(path.join(cur, MARK))) return cur;
        const up = path.dirname(cur);
        if (up === cur) break;
        cur = up;
    }
    return '';
}

function resolveRoot() {
    if (process.env.BOLL_ROOT) {
        const r = path.resolve(process.env.BOLL_ROOT);
        if (fs.existsSync(path.join(r, MARK))) return r;
        console.error('BOLL_ROOT=' + r + ' 下找不到 ' + MARK);
        return '';
    }
    const a = walkUp(process.cwd());
    if (a) return a;
    const b = walkUp(HERE);
    if (b) return b;
    try {
        const g = execFileSync('git', ['rev-parse', '--show-toplevel'], {
            cwd: HERE, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
        if (g && fs.existsSync(path.join(g, MARK))) return g;
    } catch { /* git 不可用，忽略 */ }
    return '';
}

const ROOT = resolveRoot();
if (!ROOT) {
    console.error('✗ 定位不到项目根目录（找不到 ' + MARK + '）。');
    console.error('  请在项目根目录下运行，或设置 BOLL_ROOT。');
    console.error('  ⛔ 拒绝在「读不到判定文件」的状态下输出结论 —— 那会给出假绿。');
    process.exit(2);
}

const REQUIRED = [
    'src/logic/bollsignal/boll-signal.js',
    'src/logic/bollsignal/boll-signal.test.js',
    'src/components/bollsignal/BollSignalPanel.vue',
    'src/components/bollsignal/rules/BOLL_RULES.md'
];
const missing = REQUIRED.filter(function(p) { return !fs.existsSync(path.join(ROOT, p)); });
if (missing.length) {
    console.error('✗ 以下必需文件不存在，审计无法进行：\n  ' + missing.join('\n  '));
    console.error('  项目根目录=' + ROOT);
    process.exit(2);
}
const F = Object.fromEntries(REQUIRED.map(function(p) {
    return [p, fs.readFileSync(path.join(ROOT, p), 'utf8')];
}));

const code = F['src/logic/bollsignal/boll-signal.js'];
const test = F['src/logic/bollsignal/boll-signal.test.js'];
const panel = F['src/components/bollsignal/BollSignalPanel.vue'];
const rules = F['src/components/bollsignal/rules/BOLL_RULES.md'];

let bad = 0;
function say(ok, msg) {
    console.log((ok ? '  OK   ' : '  FAIL ') + msg);
    if (!ok) bad++;
}

console.log('项目根目录：' + ROOT + '\n');

// ── 1. 规则编号登记 ─────────────────────────────────────────────
console.log('=== 1. 规则编号登记（B0/B1/B2/B3/B4/B5/B6/B7/B8/B9/B10） ===');
say(/B0/.test(rules), 'BOLL_RULES.md 登记了 B0（数据闸门）');
say(/B1/.test(rules), 'BOLL_RULES.md 登记了 B1（买点·下破下轨）');
say(/B2/.test(rules), 'BOLL_RULES.md 登记了 B2（卖点·上穿上轨）');
say(/B3/.test(rules), 'BOLL_RULES.md 登记了 B3（买点·强势回调跌破中轨）');
say(/B4/.test(rules), 'BOLL_RULES.md 登记了 B4（卖点·从第 3 根起连续 2 根跌破下轨）');
say(/B5/.test(rules), 'BOLL_RULES.md 登记了 B5（买点·从第 3 根起连续 2 根上穿上轨）');
say(/B6/.test(rules), 'BOLL_RULES.md 登记了 B6（卖点·后10分钟连续 2 根上穿中轨）');
say(/B7/.test(rules), 'BOLL_RULES.md 登记了 B7（卖点·两窗口无信号→最后一根卖出兜底）');
say(/B8/.test(rules), 'BOLL_RULES.md 登记了 B8（卖点·弱票第 2 根起 1 根跌破下轨 / 9:40 兜底）');
say(/B9/.test(rules), 'BOLL_RULES.md 登记了 B9（卖点·强势股 9:41 起延长监控到收盘）');
say(/B10/.test(rules), 'BOLL_RULES.md 登记了 B10（买点·涨停价闸门：信号落在涨停价此刻买不进，不直接标买入、自行决定看开板）');

// ── 2. 判定代码的 ruleText 编号与方向不交叉 ─────────────────────
console.log('\n=== 2. 判定代码 ruleText（B1/B3/B5 买点 / B2/B4/B6/B7/B8/B9 卖点） ===');
const buyLine = (code.match(/'B1 买点：[^']*'/) || [''])[0];
const b3Line = (code.match(/'B3 买点：[^']*'/) || [''])[0];
const b5Line = (code.match(/'B5 买点：[^']*'/) || [''])[0];
const sellLine = (code.match(/'B2 卖点：[^']*'/) || [''])[0];
const b4Line = (code.match(/'B4 卖点：[^']*'/) || [''])[0];
const b6Line = (code.match(/'B6 卖点：[^']*'/) || [''])[0];
const b7Line = (code.match(/'B7 卖点：[^']*'/) || [''])[0];
const b8Line = (code.match(/'B8 卖点：[^']*'/) || [''])[0];
const b9Line = (code.match(/'B9 卖点：[^']*'/) || [''])[0];
say(buyLine.length > 0, 'boll-signal.js 有 B1 买点 ruleText');
say(sellLine.length > 0, 'boll-signal.js 有 B2 卖点 ruleText');
say(buyLine.includes('下破下轨'), 'B1 规则文案含「下破下轨」');
say(buyLine.includes('1 根'), 'B1 规则文案含「1 根」（买点提前买，2026-12-27）');
say(buyLine !== '' && !buyLine.includes('连续 2 分钟'), 'B1 规则文案不再写「连续 2 分钟」（旧口径已退役）');
say(buyLine !== '' && !buyLine.includes('上穿上轨'), 'B1 规则文案不写上穿上轨（不借卖点口径）');
say(b3Line.length > 0, 'boll-signal.js 有 B3 买点 ruleText');
say(b3Line.includes('中轨') && b3Line.includes('前 5 根'), 'B3 规则文案含「前 5 根」/「中轨」');
say(b3Line.includes('强势回调'), 'B3 规则文案含「强势回调」说明');
say(sellLine.includes('上穿上轨'), 'B2 规则文案含「上穿上轨」');
say(sellLine.includes('连续 2 分钟'), 'B2 卖点仍保持「连续 2 分钟」确认');
say(sellLine !== '' && !sellLine.includes('下破下轨'), 'B2 规则文案不写下破下轨（不借买点口径）');
say(b4Line.length > 0, 'boll-signal.js 有 B4 卖点 ruleText');
say(b4Line.includes('第 3 根') && b4Line.includes('连续 2 根') && b4Line.includes('跌破下轨'),
    'B4 规则文案含「第 3 根」/「连续 2 根」/「跌破下轨」');
say(b5Line.length > 0, 'boll-signal.js 有 B5 买点 ruleText');
say(b5Line.includes('第 3 根') && b5Line.includes('连续 2 根') && b5Line.includes('上穿上轨'),
    'B5 规则文案含「第 3 根」/「连续 2 根」/「上穿上轨」');
say(b6Line.length > 0, 'boll-signal.js 有 B6 卖点 ruleText');
say(b6Line.includes('后10分钟') && b6Line.includes('连续 2 根') && b6Line.includes('中轨'),
    'B6 规则文案含「后10分钟」/「连续 2 根」/「中轨」');
say(b7Line.length > 0, 'boll-signal.js 有 B7 卖点 ruleText');
say(b7Line.includes('最后一根') && b7Line.includes('无信号'),
    'B7 规则文案含「最后一根」/「无信号」（卖点兜底，不再自行卖出）');
say(/weakAllBelowLower/.test(code), 'boll-signal.js 有 weakAllBelowLower（后10分钟全跌破下轨→太弱说明）');
say(b8Line.length > 0, 'boll-signal.js 有 B8 卖点 ruleText');
say(b8Line.includes('弱票') && b8Line.includes('第 2 根') && b8Line.includes('1 根') && b8Line.includes('跌破下轨'),
    'B8 规则文案含「弱票」/「第 2 根」/「1 根」/「跌破下轨」');
say(b8Line.includes('9:40') && b8Line.includes('不进第二窗口'),
    'B8 规则文案含「9:40 兜底」/「不进第二窗口」');
say(b9Line.length > 0, 'boll-signal.js 有 B9 卖点 ruleText');
say(b9Line.includes('强势股') && b9Line.includes('9:41') && b9Line.includes('连续 2 根') &&
    b9Line.includes('上穿上轨') && b9Line.includes('跌破下轨'),
    'B9 规则文案含「强势股」/「9:41」/「连续 2 根」/「上穿上轨」/「跌破下轨」');
say(b9Line.includes('全天无信号') && b9Line.includes('尾盘'),
    'B9 规则文案含「全天无信号」/「尾盘」（延长监控兜底卖）');
say(/EXT_WINDOW_START = '0941'/.test(code) && /EXT_WINDOW_END = '1000'/.test(code),
    '强势股延长监控常量 9:41 / 10:00 存在');
say(/CLOSE_HM = '1500'/.test(code), '收盘时刻常量 15:00 存在');
// ★★ [BOLL-LIMIT-UP-GATE 2027-01-02 用户口径 · B10] 买点信号落在涨停价 ⇒ 此刻买不进，自行决定看开板
const b10Line = (code.match(/'B10 买点闸门：[^']*'/) || [''])[0];
say(b10Line.length > 0, 'boll-signal.js 有 B10 买点闸门 ruleText');
say(b10Line.includes('涨停价') && b10Line.includes('买不进') && b10Line.includes('自行决定') &&
    b10Line.includes('开板') && b10Line.includes('下杀买'),
    'B10 规则文案含「涨停价」/「此刻买不进」/「自行决定」/「开板」/「下杀买」');
say(/export function resolveLimitUpPrice\(/.test(code), '存在涨停价纯函数 resolveLimitUpPrice（B10）');
say(/from '\.\.\/auction\/limit-up\.js'/.test(code) && /getLimitUpPct\(code, name\)/.test(code),
    '涨停幅度复用 auction/limit-up.js#getLimitUpPct（§6 唯一实现，不另抄前缀表）');
say(/LIMIT_UP: 'limit-up'/.test(code), '买点涨停价闸门状态 LIMIT_UP 存在');
say(/LIMIT_UP_PRICE_EPS = 0\.005/.test(code), '涨停价比较容差 LIMIT_UP_PRICE_EPS = 0.005');
say(/const firstBlocked = blockedOf\(firstSignal\)/.test(code) &&
    /const secondBlocked = blockedOf\(secondSignal\)/.test(code),
    '第一窗口与第二窗口买点都过涨停价闸门（blockedOf）');
say(/limitUpBlocked: blocked \|\| null/.test(code), '结果带 limitUpBlocked（被拦下的原信号可追溯）');
say(/tier === 'weak'/.test(code) && /tier === 'strong'/.test(code),
    'boll-signal.js 按 tier 分流（weak 弱票 / strong 强势股）');
say(/function _detectSellWeakFirstWindow/.test(code), '存在弱票第一窗口检测（B2/B8）');
say(/function _detectSellExtWindow/.test(code), '存在强势股延长监控检测（B9）');

// ── 3. BOLL 参数 / STD 口径 ─────────────────────────────────────
console.log('\n=== 3. BOLL 参数与 STD 口径 ===');
say(/export const BOLL_PERIOD = 20;/.test(code), 'BOLL_PERIOD = 20');
say(/export const BOLL_MULTIPLIER = 2;/.test(code), 'BOLL_MULTIPLIER = 2');
say(/ss \/ \(BOLL_PERIOD - 1\)/.test(code), 'STD 使用样本标准差 N-1（分母 19）');
say(/SIGNAL_WINDOW_START = '0930'/.test(code) && /SIGNAL_WINDOW_END = '0940'/.test(code),
    '观察窗口 9:30~9:40');

// ── 4. 时间显示不补前导 0 ──────────────────────────────────────
console.log('\n=== 4. 时间显示（H:MM） ===');
say(/return Number\(s\.slice\(0, 2\)\) \+ ':' \+ s\.slice\(2\)/.test(code),
    '_hmText 使用 Number(...) 去掉前导 0（9:30 格式）');
say(!/const h = String\(d\.getHours\(\)\)\.padStart\(2, '0'\)/.test(code),
    'toBjTimeText 不再补小时前导 0');
say(/export const BOLL_TIME_MARK_MAX = 10;/.test(code),
    '时间刻度最多 10 个关键点（2026-12-29：强势股长窗口防重叠）');

// ── 5. 规则说明 explainRows ─────────────────────────────────────
console.log('\n=== 5. 规则说明 explainRows ===');
say(/explainRows:\s*_buildExplainRows/.test(code), 'buildBollSignal 返回 explainRows');
say(/_buildExplainRows\(/.test(code), '存在 explainRows 生成函数');
say(panel.includes('规则说明') && panel.includes('boll-explain'), '面板有「规则说明」按钮与展开区');

// ── 6. 状态与两侧标签 ──────────────────────────────────────────
console.log('\n=== 6. 状态常量与两侧标签 ===');
['NO_DATA', 'WAITING', 'MONITORING', 'TRIGGERED', 'LIMIT_UP', 'NO_SIGNAL', 'MANUAL'].forEach(function(k) {
    say(new RegExp(k + "\\s*:\\s*'").test(code), '状态常量 ' + k + ' 存在');
});

// ── 7. 单测存在 G1/G2 口径 ─────────────────────────────────────
console.log('\n=== 7. Golden case 回放锁 ===');
say(test.includes('002005') && test.includes('9:37'), '单测含 002005 / 9:37（G1 卖点）');
say(test.includes('0934') && test.includes('7.24'), '单测含粤宏远 9:34 / 7.24（G4 买点 1 根）');
say(test.includes('0930') && test.includes('2.30'), '单测含 002005 9:30 / 2.30（G2 买点 1 根）');
say(test.includes('002969') && test.includes('10.37') && test.includes('B3'),
    '单测含嘉美包装 9:36 / 10.37 / B3（G5 买点中轨）');
say(test.includes('002045') && test.includes('0933') && test.includes('14.67') && test.includes('B4'),
    '单测含国光电器 9:33 / 14.67 / B4（G6 卖点下轨）');
say(test.includes('603080') && test.includes('0933') && test.includes('35.14') && test.includes('B5'),
    '单测含新疆火炬 9:33 / 35.14 / B5（G7 买点上穿）');
say(test.includes('603169') && test.includes('0948') && test.includes('6.51') && test.includes('B6'),
    '单测含兰石重装 9:48 / 6.51 / B6（G8 卖点中轨）');
say(test.includes('B7') && test.includes('weakAllBelowLower'),
    '单测含 B7 兜底 / weakAllBelowLower（G9/G10 卖点兜底与太弱说明）');
say(test.includes('B8') && test.includes("tier: 'weak'"),
    '单测含 B8 / tier weak（G11 弱票早卖 / 9:40 兜底）');
say(test.includes('B9') && test.includes("tier: 'strong'"),
    '单测含 B9 / tier strong（G12 强势股延长监控 / 尾盘兜底）');
say(test.includes('resolveBollSellTier') && test.includes('attachSellBollTier'),
    '单测含档位判定 resolveBollSellTier / attachSellBollTier（弱票→强势股→普通票）');
say(test.includes('14.81') && test.includes('limit-up') && test.includes('B10') && test.includes('涨停价·看开板'),
    '单测含国光电器 12-21 9:33 14.81 = 涨停价 ⇒ 买不进自行决定看开板（G13 · B10 涨停价闸门）');

// ── 8. 与选股规则隔离 ─────────────────────────────────────────
console.log('\n=== 8. 与选股规则隔离 ===');
// 只禁「实现文件引用」；「与 topicvolratio 目录不混放」这种隔离声明允许出现
say(!/src\/logic\/topicvolratio\/|tvrb-plan\.js/.test(rules), 'BOLL_RULES.md 不引用选股规则实现文件');
say(rules.includes('股票规则完全独立') || rules.includes('完全独立'), '规则文件声明与选股规则独立');

// ── 9. 买点侧 BOLL 排除项（新龙续命 / 竞价一字不挂买点 BOLL） ─────────
console.log('\n=== 9. 买点侧 BOLL 排除项（holdOnly / 竞价一字） ===');
let buyBlock = '';
try {
    buyBlock = fs.readFileSync(
        path.join(ROOT, 'src', 'components', 'topicvolratio', 'TvrbBuyBlock.vue'), 'utf8');
} catch { buyBlock = ''; }
say(buyBlock !== '', '读到 TvrbBuyBlock.vue（买点侧 BOLL 标签宿主）');
say(/!p\.holdOnly/.test(buyBlock) && /!p\.auctionYiziTag/.test(buyBlock),
    'TvrbBuyBlock.vue 的 BOLL 标签排除 holdOnly（新龙续命）/ auctionYiziTag（竞价一字）');
say(/holdOnly/.test(rules) && /auctionYiziTag/.test(rules),
    'BOLL_RULES.md 登记了 holdOnly / auctionYiziTag 排除项（§4.2）');

// ── 10. 卖点档位接线（三份名次入参 + UI 透传） ─────────────────────
// 2026-12-29 用户报障「不是缓存问题，是根本没生效」：
//   v2.0 上线时看板计划入参漏传 `range30Top` ⇒ 30 日名次恒判不出 ⇒ 永远普通票 ⇒ B9 从未生效。
console.log('\n=== 10. 卖点档位接线（三份名次入参） ===');
let boardSrc = '';
try {
    boardSrc = fs.readFileSync(
        path.join(ROOT, 'src', 'composables', 'useTopicVolRatioBoard.js'), 'utf8');
} catch { boardSrc = ''; }
say(boardSrc !== '', '读到 useTopicVolRatioBoard.js（看板组合式）');
const planCallI = boardSrc.indexOf('buildTopicVolRatioPlan(rec.topics, rec.dragonMap, {');
const planCallJ = planCallI >= 0 ? boardSrc.indexOf('\n      });', planCallI) : -1;
const planCall = (planCallI >= 0 && planCallJ > planCallI) ? boardSrc.slice(planCallI, planCallJ) : '';
say(planCall.includes('range10Rows: rec.range10Rows || null'), '计划入参传 range10Rows（10 日名次数据源）');
say(planCall.includes('range20Auc:'), '计划入参传 range20Auc（20 日名次数据源）');
say(planCall.includes('range30Top: _r30Top,'), '计划入参传 range30Top（30 日名次数据源 — 2026-12-29 修复项）');
say(/TvrbSellBlock[\s\S]*it\.bollTier/.test(rules) || rules.includes('it.bollTier'),
    'BOLL_RULES.md 登记了卖点档位写入 it.bollTier');

console.log('\n' + (bad === 0
    ? '✅ 全部通过（0 FAIL）'
    : '❌ 有 ' + bad + ' 项 FAIL，请先修复再改规则'));
process.exit(bad === 0 ? 0 : 1);