#!/usr/bin/env node
/** shengyi.js · 熟词生义 → 语境识义卡
 *  考点不是「X 是什么意思」，而是「X 在这句里是什么意思」——熟义是最强的错误答案。
 *  读 _系统/词表/真题/*.jsonl（唯一真源），产出：
 *    1) _系统/app/cards/shengyi.json —— 给「已有词卡」的词生成识义卡（走 notes 段进度，每轮限量）
 *    2) 顺手修 custom.json 里 source=星火熟词生义 的卡 —— 那批卡的选项原来是随机池抓的
 *         （address 配「男性的，雄性的」），答案还是熟义，等于白考。改成生义正确 + 熟义干扰。
 *  用法：node scripts/shengyi.js [--dry-run]
 */
'use strict';
const fs = require('fs'), path = require('path');
let V = path.resolve(__dirname, '..', '..');
const d = (...p) => path.join(V, ...p), has = fs.existsSync, read = (p) => fs.readFileSync(p, 'utf8'), put = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, 'utf8'); };
const one = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const DRY = process.argv.includes('--dry-run');
const h32 = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

/** 义项短释：`vt.(着手)解决，处理(问题)` → `着手解决，处理问题`
 *  书本原文很脏（`①容积，容量 ②数`、`chalk sth. up to把某`、`on paper仅照字面看`），不洗就成了假选项：
 *  先去序号 / 箭头 / 前导英文短语，还残留英文的一律丢弃，只留 2–9 字的纯中文片段。*/
const pickZh = (s) => {
  const raw = one(s).replace(/[①②③④⑤⑥]/g, '；').replace(/[↔→←]/g, '；');
  if (/sth|sb\.|somebody|something|one's/i.test(raw)) return '';        // 短语型生义（chalk sth. up to）不适合作识义题
  let t = raw.replace(/^[a-z]+\.\s*/i, '');                              // 先削掉词性缩写
  const hadPhrase = /[a-zA-Z]{2}/.test(t);                               // 削完还有英文 = 夹了短语
  t = t.replace(/[（(][^）)]*[）)]/g, (m) => (/[a-zA-Z]{2}/.test(m) ? '，' : m.slice(1, -1)));   // 括号里是英文短语就丢，是中文就留
  t = t.replace(/^[a-z][a-z\s.'’-]*?(?=[\u4e00-\u9fa5])/i, '');
  if (hadPhrase && t.replace(/[^\u4e00-\u9fa5]/g, '').length < 4) return '';   // 剥完只剩「把某」这种，太假
  if (/[a-zA-Z]{2}/.test(t)) return '';
  t = t.replace(/[（(]/g, '').replace(/[）)]/g, '');
  const keep = [];
  for (const p of t.split(/[，,、；;：:\s]/).map((x) => x.trim())) {
    if (p.length >= 2 && p.length <= 9 && !/[a-zA-Z]/.test(p)) keep.push(p);
    if (keep.length >= 2) break;
  }
  const out = keep.join('，');
  return out && out.length <= 14 ? out : '';
};
/** 目标词在句中：规则屈折 + 常考不规则（bore/lit/met/stuck/wore…书上一句常配原形词条） */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const IRR = { bear: 'bore|borne', light: 'lit', meet: 'met', ride: 'riding|rode', stick: 'stuck', drive: 'driving|drove', wear: 'wore', tip: 'tipped', begin: 'began|begun', grow: 'grew|grown', lead: 'led', rise: 'rose|risen' };
const part = (t) => new RegExp(`\\b${esc(t)}(?:s|es|ed|d|ing|ly|er|est)?\\b${IRR[String(t).toLowerCase()] ? `|\\b(?:${IRR[String(t).toLowerCase()]})\\b` : ''}`, 'i');

function load() {
  const dir = d('_系统/词表/真题');
  if (!has(dir)) throw new Error('没找到 _系统/词表/真题/*.jsonl');
  const rows = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort())
    for (const l of read(path.join(dir, f)).split('\n')) {
      if (!l.trim()) continue;
      let r; try { r = JSON.parse(l); } catch (e) { continue; }
      if (r.w && r.sheng) rows.push(r);
    }
  return rows;
}

/** 干扰项池：所有词的「生义 + 熟义」短释，连词性一起存。
 *  动词释义配名词释义一眼可辨（author「写作」vs「药片」），所以排序时同词性优先 */
const posOf = (s) => { const m = /^([a-z]+)/i.exec(one(s).replace(/^[（(]/, '')); return m ? m[1].toLowerCase().slice(0, 2) : ''; };
function poolOf(rows) {
  const seen = new Map();
  for (const r of rows) for (const k of ['sheng', 'shu']) { const z = pickZh(r[k]); if (z && !seen.has(z)) seen.set(z, posOf(r[k])); }
  return [...seen].map(([zh, pos]) => ({ zh, pos }));
}

function main() {
  const rows = load(), pool = poolOf(rows);
  const cards = has(d('_系统/app/cards/custom.json')) ? (JSON.parse(read(d('_系统/app/cards/custom.json'))).cards || []) : [];
  const customIdx = new Map(cards.map((c, i) => [c.term, i]));
  const haveCard = new Set(has(d('词汇/词卡')) ? fs.readdirSync(d('词汇/词卡')).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')) : []);

  const out = [], fixed = new Set(), skipped = [];
  const used = new Set();                                    // 同词同生义只出一张
  for (const r of rows) {
    const term = one(r.w), en = one(r.en);
    const sheng = one(r.sheng), shu = one(r.shu);
    const key = `${term}|${sheng}`; if (used.has(key)) continue; used.add(key);
    const ci = customIdx.get(term), c0 = ci != null ? cards[ci] : null;
    const isSyCard = !!c0 && String(c0.source || '') === '星火熟词生义';
    // 自动生成的「X 的意思是：」也是随机选项池抓的（deliver 配「开车」），一并接管；
    // 但用户手改过 question 的不动，那种是有意 hand-tune 的卡
    const isAuto = !!c0 && one(c0.question) === `${term} 的意思是：`;
    const hasEn = !!en && part(term).test(en);
    if (!haveCard.has(term)) { skipped.push(`${term}（无词卡）`); continue; }
    if (!hasEn && !isSyCard && !isAuto) { skipped.push(`${term}（${!en ? '无句' : '句里没这词'}）`); continue; }   // 没句子做不了语境题，除非是待修的老卡

    const right = pickZh(sheng) || pickZh(shu), wrong = pickZh(shu);
    if (!right) { skipped.push(`${term}（释义洗不干净：${sheng}）`); continue; }
    // 熟义做第一个干扰项（这才是真正会混淆的答案）；再从别的词的生义/熟义里补 2 个，同词性优先
    const clash = (z) => z === right || z === wrong || String(right).includes(z) || z.includes(String(right)) || (wrong ? String(wrong).includes(z) || z.includes(String(wrong)) : false);
    const p0 = posOf(sheng) || posOf(shu);
    const cand = pool.filter((x) => !clash(x.zh)).sort((a, b) => (p0 && a.pos === p0 ? 0 : 1) - (p0 && b.pos === p0 ? 0 : 1) || h32(term + a.zh) - h32(term + b.zh)).map((x) => x.zh);
    const ds = (wrong && wrong !== right ? [wrong] : []).concat(cand).slice(0, 3);
    const options = [right, ...ds].slice(0, 4);
    const base = {
      id: `sy-${term}`, sub: 'sy', ability: 'reading', kind: 'choice', term, source: '星火熟词生义', context: '真题',
      question: hasEn ? `句中加粗的 ${term} 是什么意思？` : `${term} 除了「${wrong || '常见义'}」，还可以表示：`,
      options, answer: 0, sample: hasEn ? en : '', zh: wrong || right,
      // 不再往 reveal 塞「原句」：题面上方的语境块一直显示着这句，答完再挂一遍只是噪音
      reveal: Object.assign({ 生义: sheng }, shu ? { 熟义: shu } : {}, r.src ? { 出处: r.src } : {}, r.note ? { 记: one(r.note) } : {}),
    };

    // 有 custom 卡的词：就地修那张卡（它本来就在 new/due 池里，不用再生成一张重复的）
    if (isSyCard || isAuto) {
      const c = cards[ci];
      cards[ci] = Object.assign({}, c, { question: base.question, options, answer: 0, distractors: ds, context: '真题', zh: base.zh, reveal: base.reveal, source: '星火熟词生义' }, hasEn ? { sample: en, note: '' } : {});
      fixed.add(term);
      continue;
    }
    // 同词多生义：id 加后缀
    const dup = out.filter((x) => x.term === term).length;
    if (dup) base.id = `sy-${term}-${dup + 1}`;
    out.push(base);
  }

  if (!DRY) {
    put(d('_系统/app/cards/shengyi.json'), JSON.stringify({ generated: new Date().toISOString().slice(0, 10), cards: out }, null, 1) + '\n');
    if (fixed.size) put(d('_系统/app/cards/custom.json'), JSON.stringify({ cards }, null, 1) + '\n');
  }
  const bad = out.filter((c) => c.options.length !== 4 || new Set(c.options).size !== 4);
  console.log(`${DRY ? '[dry-run] ' : ''}识义卡 ${out.length} 张 · 修 custom 卡 ${fixed.size} 张 · 跳过 ${skipped.length}`);
  if (bad.length) console.log(`  ⚠ 选项不足 4 或重复 ${bad.length} 张：${bad.slice(0, 6).map((c) => c.term).join(', ')}`);
  if (skipped.length) console.log(`  跳过明细：${skipped.slice(0, 12).join('；')}`);
  for (const c of out.slice(0, 5)) console.log(`  ${c.term}｜${c.options.join(' / ')}｜${(c.sample || c.question).slice(0, 48)}…`);
  const fx = [...fixed].slice(0, 3).map((t) => { const c = cards[customIdx.get(t)]; return `${t} → ${c.options.join(' / ')}`; });
  if (fx.length) console.log(`  修后：${fx.join('　')}`);
  return out.length;
}

main();
