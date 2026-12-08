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
  cands.sort((a, b) => h32(a) - h32(b));                      // 就是队列顺序
  const list = cands.slice(0, N);
  // 队列前面还压着多少张已有新词（学过的不算）
  const stFile = d('_系统/logs/state.json');
  const ws = new Map((has(stFile) ? JSON.parse(read(stFile)).words || [] : []).map((w) => [w[0], { level: w[1], due: w[3] }]));
  const fresh = (t) => { const w = ws.get(t) || {}; return !Number(w.level) && !w.due; };
  const custN = cardsOf('custom').filter((c) => c.term && fresh(c.term)).length;
  const existing = ['reading', 'quiz'].flatMap((f) => cardsOf(f).filter((c) => c.term && fresh(c.term) && !c.custom).map((c) => c.term));
  // 池词补上题以后不是排在所有新词后面，而是按 h32 插进非 custom 组里 —— 数一下有几张顶在它前面
  const head = list.length ? existing.filter((t) => h32(t) < h32(list[0])).length : 0;
  put(path.join(TMP, 'pool.json'), JSON.stringify(list.map((term) => ({ term })), null, 1) + '\n');
  console.log(`可补池 ${cands.length}（${Object.entries(byPri).map(([k, v]) => `${k} ${v}`).join(' / ')}）→ 取 ${list.length} 个 → _系统/tmp/pool.json`);
  console.log(`队列前排：custom ${custN} 张 + 非 custom 里 h32 更小的 ${head} 张 → 这批题约在第 ${custN + head + 1} 位登场（9 张/天 ≈ 第 ${Math.ceil((custN + head + 1) / 9)} 天）`);
  process.exit(0);
}

/** 挑 3 个干扰项：同词性优先（语义近，干扰才实）、长度差 ≤2（长度不成线索，又不至于全是四字词）、避开同义与重复 */
function dis(ans, kind, n = 3) {
  const ok = (z) => z !== ans && !ans.includes(z) && !z.includes(ans) && overlap(z, ans) === 0 && Math.abs(z.length - ans.length) <= 2;
  const same = [...(pool.get(kind) || [])].filter(ok);
  const other = [...pool.values()].flatMap((s) => [...s]).filter((z) => ok(z) && !same.includes(z));
  // 同组内按 hash 打散：不再一律挑「长度一模一样」的，否则四项永远等长、选项全变成凑数的四字词
  const order = [...same.map((z) => [0, z]), ...other.map((z) => [1, z])].map(([g, z]) => [g, h32(ans + z), z]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  const out = [];
  for (const z of order) { if (out.length >= n) break; if (!out.some((x) => x === z || x.includes(z) || z.includes(x))) out.push(z); }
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
  /* 答案是哪一段：先看柯林斯给的 senseZh（这句所属义项的中文），再用整句译文复核。
     短义项（磁的）没有 2-gram 可对，所以补一条「开头的字出现在译文里」的加分，
     否则 磁的 会输给「有吸引力的」（后者靠「力的」蹭到 1 分）——这句讲的是磁力，不是吸引力。 */
  const rank = o.segs.map((s) => {
    const head = s.replace(/[的地得，,、]/g, '');
    // 只认「整段字面命中」和「2-gram 命中」两种证据：单字命中太松（fuel 的「加油」靠一个「加」
    // 就对上「加剧」，surgery 的「手术室」靠「手术」对上「心脏手术」，两句的真义都不是它）。
    const hit = overlap(s, r.senseZh) * 3 + overlap(s, r.zh) + (head.length >= 2 && String(r.zh || '').includes(head) ? 2 : head && String(r.zh || '').includes(head) ? 1 : 0);
    return [hit, s];
  }).sort((a, b) => b[0] - a[0]);
  const [hit, ans] = rank[0] || [0, ''];
  if (!ans) { why(r, '核心义为空'); continue; }
  if (!hit) { why(r, `anchored=0（义项对不上：${o.segs.join('/')}）`); continue; }
  if (rank[1] && rank[1][0] === hit) { why(r, `两个义项都能对上（${ans} / ${rank[1][1]}）`); continue; }   // 判不出来就别出
  if (ans.length < 2 || ans.length > 14) { why(r, `答案太长/太短（${ans}）`); continue; }
  const ds = dis(ans, o.kind);
  if (ds.length < 3) { why(r, '干扰项凑不满'); continue; }
  keep.push({ id: `q-${term}`, sub: 'q', ability: 'reading', kind: 'choice', term, source: '有道例句', sample: en, question: `句中 ${term} 的意思是：`, options: [ans, ...ds], answer: 0, zh: ans, note: r.zh || '', senseId: 'core', core: o.segs.join('|'), anchor: hit, senseZh: one(r.senseZh) });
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
