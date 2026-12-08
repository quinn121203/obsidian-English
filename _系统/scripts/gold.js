#!/usr/bin/env node
/** gold.js · 金标集回归（改任何补题参数前后都跑这个）
 *
 *   node scripts/quiz.js --pick --all        # 先出当前结果（tmp/quiz-cards.json + quiz-all.json）
 *   node scripts/gold.js                     # 对 _系统/gold.json 打分
 *
 * 金标 101 条来自 2026-12-08 的 150 候选，人工预标六类：
 *   ok        出了卡、答案对           → 无卡或答案变 = 回归
 *   imprecise 出了卡、意思对但不准      → 记着，不算错
 *   dirty     出了卡、选项文本脏        → 洗过文本才算修
 *   wrong     出了卡、答案是错的        → 改成 zh_expect 才算修
 *   fn        本该能出卡却被丢掉        → 补出来才算召回
 *   tn        丢得对（义项对不上/真判不出） → 现在出了卡 = 假警报
 */
'use strict';
const fs = require('fs'), path = require('path');
const V = path.resolve(__dirname, '..', '..'), d = (...p) => path.join(V, ...p);
const read = (p) => fs.readFileSync(p, 'utf8'), has = (p) => fs.existsSync(p);
const bigrams = (s) => { const t = String(s || '').replace(/[^\u4e00-\u9fa5]/g, ''), o = new Set(); for (let i = 0; i + 1 < t.length; i++) o.add(t.slice(i, i + 2)); return o; };
const near = (a, b) => { const A = bigrams(a), B = bigrams(b); if (!A.size || !B.size) return a === b; let n = 0; for (const g of A) if (B.has(g)) n++; return n > 0; };

const goldFile = d('_系统/gold.json'), cardFile = d('_系统/tmp/quiz-cards.json'), bankFile = d('_系统/app/cards/quiz.json');
if (!has(goldFile)) { console.error('缺 _系统/gold.json'); process.exit(1); }
if (!has(cardFile)) { console.error('缺 _系统/tmp/quiz-cards.json，先跑 quiz.js --pick'); process.exit(1); }
const gold = JSON.parse(read(goldFile)).items, cards = JSON.parse(read(cardFile));
// 本批（tmp）+ 已入库（cards/quiz.json）合并：金标是历史样本，只对一批打分必然「全部无卡」
const bank = has(bankFile) ? (JSON.parse(read(bankFile)).cards || []) : [];
const byTerm = new Map([...bank, ...cards].map((c) => [c.term, c]));

const row = (g) => {
  const c = byTerm.get(g.term), got = c ? c.zh : '';
  if (g.gold === 'ok') return !got ? 'lost' : got === g.zh_current ? 'pass' : near(got, g.zh_current) ? 'near' : 'changed';
  if (g.gold === 'imprecise' || g.gold === 'dirty') return !got ? 'lost' : got === g.zh_current ? 'same' : 'changed';
  if (g.gold === 'wrong') return !got ? 'lost' : near(got, g.zh_expect) && got !== g.zh_current ? 'fixed' : 'still-wrong';
  if (g.gold === 'fn') return !got ? 'still-missed' : near(got, g.zh_expect) ? 'recalled' : 'wrong-new';
  return got ? 'false-alarm' : 'ok-tn';                       // tn
};

const tally = {};
for (const g of gold) { const v = row(g); tally[`${g.gold}:${v}`] = (tally[`${g.gold}:${v}`] || 0) + 1; }
const n = (k) => tally[k] || 0;
const kept = cards.length, okN = gold.filter((g) => g.gold === 'ok').length;

console.log(`金标 ${gold.length} 条 · 本次出卡 ${kept} 张`);
console.log(`  精度    ok 保持 ${n('ok:pass')}/${okN} · 答案变了 ${n('ok:changed')} · 近义漂移 ${n('ok:near')} · 丢了 ${n('ok:lost')}`);
console.log(`  错答案  ${n('wrong:still-wrong')} 仍错 / ${n('wrong:fixed')} 已修`);
console.log(`  召回    fn 补出 ${n('fn:recalled')}/${gold.filter((g) => g.gold === 'fn').length} · 仍漏 ${n('fn:still-missed')} · 补错 ${n('fn:wrong-new')}`);
console.log(`  假警报  tn 被强行出卡 ${n('tn:false-alarm')}/${gold.filter((g) => g.gold === 'tn').length}`);
const miss = gold.filter((g) => ['fn', 'wrong', 'ok'].includes(g.gold) && ['still-missed', 'still-wrong', 'changed', 'lost'].includes(row(g)));
if (miss.length) console.log(`\n待看：\n  ${miss.slice(0, 14).map((g) => `${g.term}  金标=${g.gold}  期望「${g.zh_expect || '—'}」 现状「${(byTerm.get(g.term) || {}).zh || '无卡'}」`).join('\n  ')}`);
