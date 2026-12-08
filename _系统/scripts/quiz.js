#!/usr/bin/env node
/** quiz.js · 空卡补题
 *
 *   node scripts/sents.js --file 清单.json --n 100     # 先拉例句 → _系统/tmp/sents-pick.json
 *   node scripts/quiz.js --pick                       # 校验 + 预览（不写卡）
 *   node scripts/quiz.js --pick --emit                # 写入 _系统/app/cards/quiz.json
 *
 * 产出：_系统/tmp/quiz-preview.md（逐张人看）、cards/quiz.json（题目）
 *
 * 一张题 = 一句真例句 + 「句中 X 的意思是」+ 4 个中文释义。
 * 最要紧的是**答案得是这句话里那个义项**，不是卡片首义：
 *   counter 首义「柜台」，句子里却是 call counter「计数器」——答案给「柜台」就是教错。
 * 所以先拿柯林斯给的 senseZh（这句话所属义项的中文）去对卡片核心义的每一段，
 * 再用整句译文复核；两处都对不上就不出这张（宁缺毋滥）。
 */
'use strict';
const fs = require('fs'), path = require('path');

const V = path.resolve(__dirname, '..', '..');
const d = (...p) => path.join(V, ...p), has = (p) => fs.existsSync(p), read = (p) => fs.readFileSync(p, 'utf8'), put = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, 'utf8'); };
const one = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const arg = (k, v) => { const i = process.argv.indexOf('--' + k); const nx = i > 0 ? process.argv[i + 1] : ''; return nx && !nx.startsWith('--') ? nx : v; };
const has_ = (k) => process.argv.includes('--' + k);
const CARD = d('_系统/app/cards'), WF = d('词汇/词卡'), TMP = d('_系统/tmp');

/* ---------- 卡片索引 ---------- */
const md = new Map();                                   // term → { core: [段…], kind }
const KINDX = [[/ly$/, 'adv'], [/(tion|sion|ment|ness|ity|ance|ence|ism|ship|age|ery|ist|or|er|ure|cy|dom|hood|ics|ology)$/, 'n'], [/(ate|ify|ize|ise|en)$/, 'v'], [/(ous|ful|ive|able|ible|al|ic|ent|ant|ary|less|ish)$/, 'adj']];
const kindOf = (w) => (KINDX.find(([re]) => re.test(String(w))) || [0, 'x'])[1];
const bigrams = (s) => { const t = String(s || '').replace(/[^\u4e00-\u9fa5]/g, ''), out = new Set(); for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2)); return out; };
const overlap = (a, b) => { const B = bigrams(b); let n = 0; for (const g of bigrams(a)) if (B.has(g)) n++; return n; };
const h32 = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

/* 和 vocab.js 的 tierOf 同一套优先级：四级核心词（星火 1439）→ 常见 → 生僻 → 已认识的基础词沉底。
   补题顺序必须跟着它，否则「先补哪 400 个词」和「先学哪 400 个词」还是两回事。 */
const SXW = new Set(has(d('_系统/词表/星火1439.txt')) ? read(d('_系统/词表/星火1439.txt')).split(/\r?\n/).map((x) => x.trim().toLowerCase()).filter(Boolean) : []);
const DFD = has(d('_系统/tmp/cooc.json')) ? (JSON.parse(read(d('_系统/tmp/cooc.json'))).df || {}) : {};
const tierOf = (t) => {
  if (!SXW.size) return 0;
  const l = String(t).toLowerCase();
  if (SXW.has(l)) return 0;
  if ((DFD[l] || 0) >= 50) return 3;
  return (DFD[l] || 0) < 3 ? 2 : 1;
};

if (has(WF)) for (const f of fs.readdirSync(WF).filter((x) => x.endsWith('.md'))) {
  const t = read(path.join(WF, f)), term = f.replace(/\.md$/, '');
  const m = /\*\*核心义\*\*[：:][ \t]*(.*)/.exec(t);
  // 卡片里的分隔符：`；` 是同词性的几个义项，`/` 是换词性的一组（chemical: 化学的 / 化学制品）——两者都是义项边界
  const segs = (m ? one(m[1]) : '').split(/[；;／/]/).map((s) => one(s.split(/[（(]/)[0]).replace(/^[的地得]+|[。，,、]+$/g, '')).filter((s) => s && !/^[a-z]+\./.test(s));
  if (segs.length) md.set(term, { segs, kind: kindOf(term) });
}

const cardsOf = (n) => { if (!has(path.join(CARD, n + '.json'))) return []; const j = JSON.parse(read(path.join(CARD, n + '.json'))); return Array.isArray(j.cards) ? j.cards : []; };
/** 有题 / 已经有「这词什么意思」类题目的词，不再出语境题 */
const taken = new Set(), meaning = new Set();
for (const f of ['reading', 'listening', 'writing', 'speaking', 'custom', 'quiz']) for (const c of cardsOf(f)) if (c.term) taken.add(String(c.term).toLowerCase());
for (const f of ['senses', 'shengyi']) for (const c of cardsOf(f)) if (c.term) meaning.add(String(c.term));

/* ---------- 干扰项池：全词库释义，按词性分组 ---------- */
const pool = new Map();
const cleanZh = (z) => !!z && z.length >= 2 && z.length <= 14 && !/[【】\[\]a-zA-Z]/.test(z) && /[\u4e00-\u9fa5]{2}/.test(z);
for (const [t, o] of md) { const z = o.segs[0]; if (!cleanZh(z)) continue; if (!pool.has(o.kind)) pool.set(o.kind, new Set()); pool.get(o.kind).add(z); }

/* ---------- 字符 IDF ----------
 * 常用字（的/性/化/物/用）在每条释义里都有，命中它不代表义项对上；
 * 生僻字（磁/氧/碱）基本只在特定义项出现，命中一次就是硬证据。
 * 权重取 log(总卡数 / 含该字的卡数)，和 TF-IDF 的 idf 同形。 */
const DF = new Map(); let DN = 0;
const bump = (t) => { DN++; for (const c of new Set(String(t || '').replace(/[^\u4e00-\u9fa5]/g, ''))) DF.set(c, (DF.get(c) || 0) + 1); };
for (const [, o] of md) bump(o.segs.join(''));
for (const c of cardsOf('senses')) bump(c.zh);
const idf = (c) => Math.log(DN / (1 + (DF.get(c) || 0)));
const CONTENT = (s) => [...new Set(String(s || '').replace(/[^\u4e00-\u9fa5]/g, '').split(''))].filter((c) => !'的地得了着过和与之其'.includes(c));
/** 这段释义有多少「分量」落在文本里：cov = 加权覆盖率（0-1），hitN = 命中的不同字数 */
function cover(seg, texts) {
  const cs = CONTENT(seg); if (!cs.length) return { cov: 0, hitN: 0 };
  let all = 0, hit = 0, hitN = 0;
  for (const c of cs) { const w = idf(c); all += w; if (texts.some((t) => t && String(t).includes(c))) { hit += w; hitN++; } }
  return { cov: all ? hit / all : 0, hitN };
}

const coocFile = d('_系统/tmp/cooc.json');
const cooc = has(coocFile) ? JSON.parse(read(coocFile)) : null;   // cooc.js build 生成的共现邻居
if (!cooc) console.warn('  ⚠ 没有 tmp/cooc.json，干扰项退回长度匹配（node scripts/cooc.js build 生成）');

/** --pool N：按「进队名次」取词，不按字母 / 不按 priority 比例。
 *  buildQueue 里新词的排序是「custom 优先，其余按 h32(term)」；空卡都还没有题目，
 *  补上题以后一律落在非 custom 组，谁先被排到完全由 h32 决定 —— 所以这里用同一个 h32 排序取前 N，
 *  补出来的题就紧接在现有新词后面，不必在队尾等两个月（老写法按字母等距抽，和队列顺序毫无关系）。 */
if (has_('pool')) {
  const N = Number(arg('pool', 200)) || 200;
  const cands = [], byPri = {};
  for (const f of fs.readdirSync(WF).filter((x) => x.endsWith('.md'))) {
    const term = f.replace(/\.md$/, '');
    if (taken.has(term.toLowerCase()) || meaning.has(term) || !md.has(term)) continue;
    const p = ((/^priority:[ \t]*(.*)$/m.exec(read(path.join(WF, f))) || [])[1] || 'exam').trim();
    byPri[p] = (byPri[p] || 0) + 1;
    cands.push(term);
  }
  cands.sort((a, b) => tierOf(a) - tierOf(b) || h32(a) - h32(b));   // 就是队列顺序
  const list = cands.slice(0, N);
  // 队列前面还压着多少张已有新词（学过的不算）
  const stFile = d('_系统/logs/state.json');
  const ws = new Map((has(stFile) ? JSON.parse(read(stFile)).words || [] : []).map((w) => [w[0], { level: w[1], due: w[3] }]));
  const fresh = (t) => { const w = ws.get(t) || {}; return !Number(w.level) && !w.due; };
  // 队列位置：按 vocab.js 的 (tier → custom → h32) 三键比较，补上题以后就插在这个位置
  const pos = (t, cu) => `${tierOf(t)}${cu ? '0' : '1'}${String(h32(t)).padStart(10, '0')}`;
  const freshCards = ['custom', 'reading', 'quiz'].flatMap((f) => cardsOf(f).filter((c) => c.term && fresh(c.term)).map((c) => ({ t: c.term, cu: f === 'custom' })));
  const p0 = list.length ? pos(list[0], false) : '';
  const ahead = list.length ? freshCards.filter((x) => pos(x.t, x.cu) < p0).length : 0;
  const custAhead = list.length ? freshCards.filter((x) => x.cu && pos(x.t, x.cu) < p0).length : 0;
  put(path.join(TMP, 'pool.json'), JSON.stringify(list.map((term) => ({ term })), null, 1) + '\n');
  console.log(`可补池 ${cands.length}（${Object.entries(byPri).map(([k, v]) => `${k} ${v}`).join(' / ')}）→ 取 ${list.length} 个 → _系统/tmp/pool.json`);
  console.log(`队列已压 ${ahead} 张在前面（其中 custom ${custAhead}）→ 这批题第 ${ahead + 1} 位登场（9 张/天 ≈ 第 ${Math.ceil((ahead + 1) / 9)} 天）`);
  process.exit(0);
}

/** 干扰项两层：
 *  ① 共现邻居（cooc.js）：同句出现过的词才是同一语义场 —— surgery 的邻居是 transplant / ankle / bypass，
 *     而不是靠长度凑出来的四字释义。同词性优先，两趟取。
 *  ② 兜底：低频词没有邻居，退回「同词性 + 长度差 ≤2 + hash 打散」，并保证不出现同义、子串、脏释义。 */
function dis(term, ans, kind, n = 3) {
  const out = [], ok = (z) => z && z !== ans && !ans.includes(z) && !z.includes(ans) && !overlap(z, ans) && !out.some((x) => x === z || x.includes(z) || z.includes(x));
  const push = (z) => { if (out.length < n && ok(z)) out.push(z); };
  const nbr = (cooc && cooc.words[term]) || [];
  // 单义项的邻居优先：多义词只取 segs[0] 会张冠李戴（range 当 rifle 的邻居，释义给了「变动」，
  // 而句子里是「射击场」那种意思），宁可先拿没有歧义的邻居
  const sorted = nbr.map(([w, p]) => [w, p, (md.get(w) || {}).segs]).filter((x) => x[2]).sort((a, b) => (a[2].length === 1 ? 0 : 1) - (b[2].length === 1 ? 0 : 1) || b[1] - a[1]);
  for (const pass of [0, 1]) for (const [w] of sorted) {
    const o = md.get(w);
    if ((o.kind === kind) !== (pass === 0)) continue;          // pass 0 只取同词性，pass 1 放开
    const z = o.segs[0]; if (!cleanZh(z)) continue;
    push(z);
    if (out.length >= n) break;
  }
  if (out.length < n) {
    const lenOk = (z) => Math.abs(z.length - ans.length) <= 2;
    const same = [...(pool.get(kind) || [])].filter((z) => lenOk(z) && ok(z));
    const other = [...pool.values()].flatMap((x) => [...x]).filter((z) => lenOk(z) && ok(z) && !same.includes(z));
    const order = [...same.map((z) => [0, z]), ...other.map((z) => [1, z])].map(([g, z]) => [g, h32(ans + z), z]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    for (const z of order) { push(z); if (out.length >= n) break; }
  }
  return out;
}

/* ---------- 主流程 ---------- */
const pickFile = path.resolve(arg('pick', path.join(TMP, 'sents-pick.json')));
if (!has(pickFile)) { console.error(`找不到 ${pickFile}，先跑 scripts/sents.js`); process.exit(1); }
const rows = JSON.parse(read(pickFile));
const keep = [], skip = [], raw = [];
/** 跳过时连同「这句到底该选哪个义项」一起留档，金标集和调参都要看被丢掉的那批 */
const why = (r, reason) => { skip.push(`${r.term}：${reason}`); raw.push({ term: r.term, reason: reason.replace(/（.*$/, ''), en: r.en || '', zh: r.zh || '', core: (md.get(one(r.term)) || {}).segs || [], senseZh: r.senseZh || '' }); return true; };

for (const r of rows) {
  const term = one(r.term), o = md.get(term), en = one(r.en);
  if (!o) { why(r, '没有词卡 / 核心义'); continue; }
  if (!en) { why(r, '没有例句'); continue; }
  if (taken.has(term.toLowerCase())) { why(r, '已有题目'); continue; }
  if (meaning.has(term)) { why(r, '义项表 / 熟词生义已覆盖'); continue; }
  const mp = one(r.mp), pc = one(r.pc);
  if (mp && pc && pc !== 'other' && pc !== mp) { why(r, `句子词性 ${pc} ≠ 卡片首义 ${mp}`); continue; }
  /* 答案是哪一段：字符 IDF 加权覆盖率 —— 译文当主证据，柯林斯 senseZh 当辅证（措辞常不同，权重 0.5）。
     命中要求**至少两个字**：单字太容易蹭，fuel 的「加油」靠一个「加」就对上「加剧」、surgery 的
     「手术室」靠「手术」对上「心脏手术」，两句的真义都不是它。义项本身只有一两个字时（肺 / 醋 / 部）全中即算。 */
  // 义项段内部常是几个近义词（`极好的，极出色的，了不起的`），任一个对上就算这个义项 —— 按「词组」取最高，
  // 否则长义项的分母被同义词撑大，`fantastic` 这种只会全军覆没
  const bestOf = (seg, texts) => seg.split(/[，,、]/).map((g) => g.trim()).filter(Boolean)
    .map((g) => Object.assign(cover(g, texts), { n: CONTENT(g).length })).sort((a, b) => b.cov - a.cov)[0] || { cov: 0, hitN: 0, n: 0 };
  const rank = o.segs.map((s) => {
    const a = bestOf(s, [r.zh]), b = bestOf(s, [r.senseZh]);
    const cov = a.cov + 0.5 * b.cov, hitN = Math.max(a.hitN, b.hitN);
    // 命中 1 个字也算：`alter` 改变 vs 译文「更改」、`vary` 改变 vs「变化」、`wisdom` 才智 vs「明智」
    // 都是单字正确。老规则要求 ≥2 字，是为了防 fuel「加油」靠一个「加」蹭到「加剧」，
    // 但那种情况会让两个义项同分、被下面的平局闸拦掉 —— 用手调阈值换「宁漏不错」不值。
    const strong = (a.n <= 2 && a.cov >= 0.99) || (hitN >= 1 && cov >= 0.3);
    return { s, cov, strong };
  }).sort((x, y) => y.cov - x.cov);
  const top = rank[0] || { s: '', cov: 0 }, ans = top.s || '';
  if (!ans) { why(r, '核心义为空'); continue; }
  if (!top.strong) { why(r, `锚不定（${o.segs.join('/')} 对不上译文）`); continue; }
  if (rank[1] && top.cov - rank[1].cov < 0.05) { why(r, `两个义项都像（${ans} / ${rank[1].s}）`); continue; }
  if (ans.length > 14) { why(r, `答案太长（${ans}）`); continue; }
  const ds = dis(term, ans, o.kind);
  if (ds.length < 3) { why(r, '干扰项凑不满'); continue; }
  keep.push({ id: `q-${term}`, sub: 'q', ability: 'reading', kind: 'choice', term, source: '有道例句', sample: en, question: `句中 ${term} 的意思是：`, options: [ans, ...ds], answer: 0, zh: ans, note: r.zh || '', senseId: 'core', core: o.segs.join('|'), anchor: Number(top.cov.toFixed(2)), senseZh: one(r.senseZh) });
}

const cnt = {}; for (const s of skip) { const k = s.replace(/^[^：]+：/, '').replace(/（.*$/, ''); cnt[k] = (cnt[k] || 0) + 1; }
console.log(`候选 ${rows.length} · 出卡 ${keep.length} · 跳过 ${skip.length}`);
for (const [k, n] of Object.entries(cnt).sort((a, b) => b[1] - a[1])) console.log(`  ${n}  ${k}`);
if (skip.length) console.log(`跳过明细：\n  ${skip.slice(0, 12).join('\n  ')}${skip.length > 12 ? `\n  …还有 ${skip.length - 12} 条` : ''}`);

put(path.join(TMP, 'quiz-cards.json'), JSON.stringify(keep, null, 1) + '\n');
if (has_('all')) put(path.join(TMP, 'quiz-all.json'), JSON.stringify({ keep, skip: raw }, null, 1) + '\n');   // 金标集：连被丢掉的候选一起留档

if (has_('emit')) {
  const file = path.join(CARD, 'quiz.json'), old = cardsOf('quiz');
  const force = has_('force'), map = new Map(old.map((c) => [c.id, c]));
  let add = 0;
  for (const c of keep) { if (map.has(c.id) && !force) continue; map.set(c.id, Object.assign({}, map.get(c.id) || {}, c)); add++; }
  put(file, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), cards: [...map.values()] }, null, 1) + '\n');
  console.log(`写入 cards/quiz.json ${add} 张（累计 ${map.size}）`);
}

/* ---------- 预览 ---------- */
const out = ['# 空卡补题预览\n', `候选 ${rows.length} · 出卡 ${keep.length} · 跳过 ${skip.length}`, '', '| 词 | 核心义 | 选中义 | 柯林斯义项 | 例句 | 译文 | 选项 |', '|---|---|---|---|---|---|---|'];
for (const c of keep) out.push(`| ${c.term} | ${c.core} | **${c.zh}** | ${c.senseZh || '—'} | ${c.sample.replace(/\|/g, '\\|')} | ${(c.note || '—').replace(/\|/g, '\\|')} | ${c.options.join(' / ')} |`);
if (skip.length) out.push('\n## 跳过\n', ...skip.map((s) => `- ${s}`));
put(path.join(TMP, 'quiz-preview.md'), out.join('\n') + '\n');
console.log('预览 _系统/tmp/quiz-preview.md');
