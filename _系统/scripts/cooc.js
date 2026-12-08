#!/usr/bin/env node
/** cooc.js · 从已有例句里建词-词共现（分布语义），用来挑「语义场近但不同义」的干扰项
 *
 *   node scripts/cooc.js build          # → _系统/tmp/cooc.json（word → [[邻居, ppmi]…]）
 *   node scripts/cooc.js probe dorm     # 看某个词的邻居长什么样
 *
 * 为什么不用长度匹配：dorm 配「霉，霉菌」一眼排除，等于三选一。
 * 同句出现的词才是「语义场近」——dorm 的邻居该是 hostel / apartment / lounge。
 * 权重用 PPMI（正点互信息），压掉 the / of 这种谁旁边都站的词。
 */
'use strict';
const fs = require('fs'), path = require('path');
const V = path.resolve(__dirname, '..', '..'), d = (...p) => path.join(V, ...p);
const CACHE = d('_系统/tmp/yd-cache'), OUT = d('_系统/tmp/cooc.json'), WF = d('词汇/词卡');

const terms = new Set(fs.readdirSync(WF).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '').toLowerCase()));
/** 词形归并：只做到「能落回词库词」为止，不做完整 lemmatizer */
const IRR = { bore: 'bear', lit: 'light', met: 'meet', stuck: 'stick', wore: 'wear', worn: 'wear', rode: 'ride', driven: 'drive', drove: 'drive', rose: 'rise', risen: 'rise', fell: 'fall', fallen: 'fall', grew: 'grow', grown: 'grow', drew: 'draw', drawn: 'draw', blew: 'blow', blown: 'blow', threw: 'throw', thrown: 'throw', knew: 'know', known: 'know', led: 'lead', fed: 'feed', held: 'hold', made: 'make', paid: 'pay', said: 'say', took: 'take', taken: 'take', gave: 'give', given: 'give', saw: 'see', seen: 'see', went: 'go', gone: 'go', came: 'come', got: 'get', found: 'find', thought: 'think', brought: 'bring', bought: 'buy', caught: 'catch', taught: 'teach', fought: 'fight', spent: 'spend', built: 'build', sent: 'send', lost: 'lose', left: 'leave', kept: 'keep', felt: 'feel', dealt: 'deal', meant: 'mean', stood: 'stand', understood: 'understand', spoke: 'speak', spoken: 'speak', broke: 'break', broken: 'break', chose: 'choose', chosen: 'choose', froze: 'freeze', frozen: 'freeze', stole: 'steal', stolen: 'steal', began: 'begin', begun: 'begin', drank: 'drink', drunk: 'drink', sang: 'sing', sung: 'sing', swam: 'swim', swum: 'swim', ran: 'run', shot: 'shoot', struck: 'strike', swept: 'sweep', wept: 'weep', crept: 'creep', hung: 'hang', dug: 'dig', won: 'win', sat: 'sit', set: 'set', spread: 'spread', cost: 'cost', hurt: 'hurt', put: 'put', cut: 'cut', shut: 'shut', let: 'let', hit: 'hit', read: 'read', beat: 'beat', beaten: 'beat', children: 'child', men: 'man', women: 'woman', feet: 'foot', teeth: 'tooth', mice: 'mouse', lives: 'life' };
const cand = (t) => [t, t.replace(/ies$/, 'y'), t.replace(/(es|s)$/, ''), t.replace(/ed$/, ''), t.replace(/ed$/, 'e'), t.replace(/ing$/, ''), t.replace(/ing$/, 'e'), t.replace(/ly$/, ''), t.replace(/er$/, ''), t.replace(/est$/, '')];
function lemma(tok) {
  const t = String(tok).toLowerCase().replace(/[^a-z'-]/g, '').replace(/^'+|'+$/g, '');
  if (!t) return '';
  for (const c of [t, IRR[t], ...cand(t)]) if (c && terms.has(c)) return c;
  return '';
}

if (process.argv[2] === 'build' || process.argv[2] === 'probe') (() => {
  const files = fs.readdirSync(CACHE).filter((f) => f.endsWith('.json'));
  const df = new Map(), pair = new Map();               // df: 词出现在多少句里；pair: "a\u0000b" → 共现句数
  let sentN = 0;
  for (const f of files) {
    let pack; try { pack = JSON.parse(fs.readFileSync(path.join(CACHE, f), 'utf8')); } catch { continue; }
    for (const s of pack.sents || []) {
      const ws = [...new Set(String(s.en || '').split(/\s+/).map(lemma).filter(Boolean))];
      if (ws.length < 3) continue;
      sentN++;
      for (const w of ws) df.set(w, (df.get(w) || 0) + 1);
      for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) {
        const k = ws[i] < ws[j] ? `${ws[i]}\u0000${ws[j]}` : `${ws[j]}\u0000${ws[i]}`;
        pair.set(k, (pair.get(k) || 0) + 1);
      }
    }
  }
  // PPMI 邻接表
  const nb = new Map();
  for (const [k, c] of pair) {
    if (c < 2) continue;                                 // 只见过一次的共现几乎都是噪声
    const [a, b] = k.split('\u0000');
    const pmi = Math.log((c * sentN) / ((df.get(a) || 1) * (df.get(b) || 1)));
    if (pmi <= 0) continue;
    if (!nb.has(a)) nb.set(a, []); if (!nb.has(b)) nb.set(b, []);
    nb.get(a).push([b, +pmi.toFixed(3)]); nb.get(b).push([a, +pmi.toFixed(3)]);
  }
  for (const [, arr] of nb) arr.sort((x, y) => y[1] - x[1]);
  const top = {};
  for (const [w, arr] of nb) top[w] = arr.slice(0, 40);

  if (process.argv[2] === 'probe') {
    for (const w of process.argv.slice(3)) {
      const arr = top[w] || [];
      console.log(`${w}（df ${df.get(w) || 0}）→ ${arr.slice(0, 12).map(([x, p]) => `${x}(${p})`).join(' · ') || '无邻居'}`);
    }
    return;
  }
  fs.writeFileSync(OUT, JSON.stringify({ sentN, df: Object.fromEntries(df), words: top }) + '\n');
  const withNb = Object.keys(top).length;
  console.log(`句 ${sentN} · 有邻居的词 ${withNb}/${terms.size}（${(withNb / terms.size * 100).toFixed(0)}%）· 平均邻居 ${(Object.values(top).reduce((a, x) => a + x.length, 0) / Math.max(1, withNb)).toFixed(1)}`);
  console.log(`→ ${OUT} ${(fs.statSync(OUT).size / 1024 / 1024).toFixed(1)}MB`);
})();
