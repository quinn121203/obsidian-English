#!/usr/bin/env node
/** vocab.js v18 · mine / serve / speak / sync —— 功能与 v17 完全一致（773 → 400 行左右）。
 *  日志 / 词卡 / 关系段各只扫一遍并缓存；模板填充收成一个 fillTpl；目录名与错题字段可在 config.json 覆盖。 */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');
let V = path.resolve(__dirname, '..', '..');
const d = (...p) => path.join(V, ...p), has = fs.existsSync, read = (p) => fs.readFileSync(p, 'utf8'), put = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, 'utf8'); };
const safe = (fn, dv) => { try { return fn(); } catch { return dv; } }, p2 = (n) => String(n).padStart(2, '0'), one = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const day = (t = new Date()) => `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`, clock = () => { const t = new Date(); return `${p2(t.getHours())}:${p2(t.getMinutes())}`; };
const strip = (s) => String(s).replace(/\*\*/g, '').replace(/[❌✅]/g, '').trim(), esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rx = (s, f) => new RegExp(f || `\\b${esc(s)}`, 'i'), part = (t) => new RegExp(`\\b${esc(t)}(?:s|es|ed|d|ing|ly|er|est)?\\b`, 'i'), CJK = /[\u4e00-\u9fa5]/;
const rel = (f) => path.relative(V, f).split(path.sep).join('/');
const h32 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }, b36 = (s) => h32(s).toString(36);
const addDays = (s, n) => { const t = new Date(`${String(s).slice(0, 10)}T00:00:00Z`); if (Number.isNaN(t.getTime())) return ''; t.setUTCDate(t.getUTCDate() + Number(n || 0)); return `${t.getUTCFullYear()}-${p2(t.getUTCMonth() + 1)}-${p2(t.getUTCDate())}`; };
const args = (argv) => { const o = { _: [] }; for (let i = 0; i < argv.length; i++) { const a = argv[i], n = argv[i + 1]; if (!a.startsWith('-')) { o._.push(a); continue; } const [k, v] = a.replace(/^--?/, '').split('='); o[k.replace(/-([a-z])/g, (_m, c) => c.toUpperCase())] = v !== undefined ? v : n && !n.startsWith('-') ? argv[++i] : true; } return o; };

// ---------- 配置：目录名 / 错题字段都能换 ----------
const SUB = { word: '词汇/词卡', gap: '词汇/缺口', log: '_系统/logs', tpl: '_系统/templates', app: '_系统/app', cards: '_系统/app/cards', inbox: '_系统/inbox', wr: '写作', sp: '口语' };
const NEW_SPLIT0 = { reading: 5, listening: 2, writing: 1, speaking: 1 };   // 基准，config 覆盖时以它为底
const LIMIT0 = { reading: 60, listening: 18, writing: 10, speaking: 12 };   // 每科每日上限，合计约 100 张（实际约 92 张，看库存）
const R = {
  qid: 'Q\\d+', stem: '题目', right: '正确答案', raw: '原文', mine: '我的答案', why: '错因',
  newCap: 20,                                  // 单能力兜底上限（下面 newTotal 才是真配额）
  newTotal: 9,                                 // 一天所有能力加起来的新词总量 —— 真正该管的是这个数
  newSplit: { ...NEW_SPLIT0 },                 // 基础份额，合计 = newTotal
  // 专项卡每日配额。义项卡是「一词多义」的认知拓展，答对一次就退役（due +3650），
  // 但每学一个词平均带出 2.79 张，9 个新词/天就是 25 张的进水口；原来只开 9 张/天，
  // 每天净积压 16 张，义项永远追不上进度。20 ≈ 每个已学词每天都能轮到一次。
  snCap: 20, syCap: 6, drillCap: 3,
};
const KINDS = ['reading', 'listening', 'writing', 'speaking'], RATES = ['again', 'hard', 'good', 'easy'], MASK = '____';
const LVL = { again: 0, hard: 1, good: 2, easy: 3 };
// 间隔阶梯。老版本 good 封顶 15 天、easy 封顶 25 天，且 hard 把 streak 归零只给 2 天 ——
// 于是 46% 的复习把词打回 1-2 天循环，每个词永久占位、永不退役，一年后日复习涨到 700+ 张。
// 现在 good/easy 一路拉到 180/240 天进入休眠，真正掌握的词退出日常队列，把位置让给新词。
const STEP = { again: [1], hard: [4], good: [1, 4, 10, 25, 50, 180], easy: [2, 6, 15, 35, 70, 240] }, STREAK_MAX = 6;
const ORDER = ['term', 'exams', 'priority', 'cluster', 'level', 'streak', 'due', 'last', 'source', 'my_example', 'my_note'], SEG = { note: 'notes', drill: 'notes', reuse: 'notes' };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

// ---------- frontmatter ----------
const splitFm = (t) => { const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(t); return m ? [m[1], t.slice(m[0].length)] : [null, t]; };
const yamlVal = (v) => { const s = String(v == null ? '' : v); return !s || /^\[[^\]]*\]$/.test(s) || /^[A-Za-z0-9\u4e00-\u9fa5][^#:"'\n]*$/.test(s) ? s : `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`; };
const parseFm = (t) => { const [fm] = splitFm(t); if (fm === null) return null; const o = {}; for (const l of fm.split(/\r?\n/)) { const m = /^([A-Za-z_][\w-]*):[ \t]*(.*)$/.exec(l); if (m) o[m[1]] = m[2].trim().replace(/^["']|["']$/g, '').split('#')[0].trim(); } return o; };
const writeFm = (t, p) => { const [fm, body] = splitFm(t), cur = (fm === null ? {} : parseFm(t)) || {}, m = Object.assign({}, cur, p), out = ORDER.filter((k) => k in m).map((k) => `${k}: ${yamlVal(m[k])}`); for (const k of Object.keys(cur)) if (!ORDER.includes(k)) out.push(`${k}: ${yamlVal(cur[k])}`); return `---\n${out.join('\n')}\n---\n${body}`; };
/** 追加一个小节；同一句不重复写 */
const sec = (file, head, lines) => { const t = has(file) ? read(file) : '', h = `## ${head}`, ln = lines.filter((x) => x.trim() && !t.includes(x.trim())); if (ln.length) put(file, t.includes(h) ? t.replace(new RegExp(`(${esc(h)}[^\\n]*\\n)`), (m) => `${m}${ln.join('\n')}\n`) : `${t.replace(/\s*$/, '')}\n\n${h}\n${ln.join('\n')}\n`); return !!ln.length; };

// ---------- 词卡：一次读盘，释义 / 例句 / 双链 / 关系词 / 语义场一起出 ----------
const WF = (t) => d(SUB.word, `${t}.md`), EMPTY = { zh: '', main: '', sample: '', links: [], rel: [], cluster: '' }, MEMO = new Map();
const field = (t, name) => { const m = new RegExp(`\\*\\*${name}\\*\\*[：:][ \\t]*([^\\n]*)`).exec(t); return m ? one(strip(m[1])) : ''; };
const relOfText = (t, term) => { const seg = t.split(/^## /m).find((s) => /^关系/.test(s)) || ''; return [...seg.matchAll(/\[\[([^\]|#]+)\]\]\s*（区别[：:]\s*([^）]*)/g)].map((m) => ({ w: one(m[1]), why: one(m[2]) })).filter((x) => x.w && x.w !== term && has(WF(x.w))).slice(0, 2); };
/** 语义场 hub 里的「- **词**：辨析」→ 词 → {cluster, why}。53 个文件按 mtime 缓存，只在改过时重读 */
let SEM = null;
function semIndex() {
  const dir = d('词汇/语义场'), files = has(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.md')).sort() : [], key = files.map((f) => `${f}:${fs.statSync(path.join(dir, f)).mtimeMs}`).join('|');
  if (SEM && SEM.key === key) return SEM.v;
  const m = new Map();
  for (const f of files) {
    const t = read(path.join(dir, f)), cluster = one((parseFm(t) || {}).cluster || path.basename(f, '.md')), seg = t.split(/^## /m).find((s) => /^辨析/.test(s)) || '';
    for (const mm of seg.matchAll(/^-\s*\*\*(.+?)\*\*[：:]\s*(.+)$/gm)) { const w = one(mm[1]), why = one(mm[2]); if (w && why && !m.has(w)) m.set(w, { cluster, why }); }
  }
  return (SEM = { key, v: m }).v;
}
/** 卡上没写够「区别」时，从同语义场里补：辩析文字里点了这个词名的优先，其余按 hash 稳定取 */
const semRel = (term, own) => {
  const idx = semIndex(), self = idx.get(term); if (!self) return [];
  const own2 = new Set(own.map((x) => x.w));
  return [...idx].filter(([w, x]) => w !== term && x.cluster === self.cluster && !own2.has(w) && has(WF(w)))
    .sort((a, b) => (Number(b[1].why.includes(term)) - Number(a[1].why.includes(term))) || (h32(term + a[0]) - h32(term + b[0])))
    .slice(0, Math.max(0, 2 - own.length)).map(([w, x]) => ({ w, why: x.why }));
};
/** mtime 变了才重读：2615 张卡不会每次排队都重新解析 */
function doc(term) {
  const p = WF(term); if (!term || !has(p)) return EMPTY;
  const m = fs.statSync(p).mtimeMs, hit = MEMO.get(term); if (hit && hit.m === m) return hit.v;
  const t = read(p), fm = parseFm(t) || {}, main = field(t, '主例句'), links = [...new Set([...t.matchAll(/\[\[([^\]|#]+)/g)].map((x) => x[1].trim()).filter((x) => x && x !== term && has(WF(x))))].slice(0, 5), own = relOfText(t, term);
  return MEMO.set(term, { m, v: { zh: field(t, '核心义').slice(0, 90), main, sample: main || one(fm.my_example), links, rel: own.length >= 2 ? own : [...own, ...semRel(term, own)], cluster: String(fm.cluster || '') } }).get(term).v;
}
/** 一个词有几个义项：核心义按 ；/ | / 斜杠拆开，括号里的注解不算义项 */
const sensesOfZh = (zh) => zh ? [...new Set(zh.split(/[；;|]|\s\/\s|\/ | \//).map((s) => one(s.replace(/[（(][^）)]*[）)]/g, '')).replace(/^[、，,]+|[。.；;]+$/g, '')).filter((s) => s.length >= 2 && s.length <= 20))].slice(0, 4) : [];
const sensesOf = (term) => sensesOfZh(doc(term).zh);
const sampleIdx = () => { const m = new Map(); for (const n of ['writing', 'listening', 'reading', 'speaking']) for (const c of json(n)) { const t = c.term || c.word, s = one(c.sample || c.audio || c.context || ''); if (t && s && !m.has(t) && rx(t).test(s)) m.set(t, s); } return m; };
/** 词 → 一句真句子：词卡没写主例句也照样有例句 */
const sampleFor = (c, term, idx) => { const t = String((c.reveal || {})['原文'] || c.text || c.context || '').replace(/_{2,}/g, term); return c.en || c.sample || doc(term).sample || idx.get(term) || (!term || !t ? '' : t.split(/(?<=[.!?])\s+/).find((s) => rx(term).test(s)) || ''); };
const sampleOf = (term) => { const s = doc(term).sample; if (s) return s; const c = ['writing', 'reading', 'listening'].map((n) => json(n).find((x) => (x.term || '') === term && (x.sample || x.audio || x.context))).find(Boolean); return c ? one(c.sample || c.audio || c.context) : ''; };
// 义项题只有一条路：senses.json 的 sn-* 卡（柯林斯一句一义项，from=drill，进度走 notes 段）。
// 原来还有一条「拿词卡核心义拆成 s-* 再按义项单独记进度」的老路径，两套口径并存、
// 同词出两道义项题、state.senses 还和 buildQueue 的读法对不上（一练就崩）——整条删掉了。

// ---------- 状态 ----------
const stateFile = () => d(SUB.log, 'state.json'), saveState = (st) => (put(stateFile(), JSON.stringify(st) + '\n'), st);
const wordState = (st) => new Map(st.words.map(([t, l, s, du]) => [t, { level: l, streak: s, due: du }]));
let LOG = null;
/** 一次扫描出四样：笔记卡 / 义项 / 听力 / 上行日志。文件 mtime 没变就复用 */
function scanLogs() {
  const dir = d(SUB.log), files = has(dir) ? fs.readdirSync(dir).filter((x) => /^review-\d{4}-\d{2}\.jsonl$/.test(x)).sort() : [], key = files.map((f) => `${f}:${fs.statSync(path.join(dir, f)).mtimeMs}`).join('|');
  if (LOG && LOG.key === key) return LOG.v;
  const note = {}, audio = {}, rows = [];
  for (const f of files) for (const l of read(path.join(dir, f)).split('\n')) { if (!l.trim()) continue; try { const r = JSON.parse(l), t = r.term || r.wordId, row = { level: r.level, streak: r.streak, due: r.due, last: String(r.ts).slice(0, 10), ability: r.ability }; if (r.ts && r.rating) rows.push(r); if (r.cardId) note[r.cardId] = row; if (r.ability === 'listening' && t) audio[t] = [Number(r.level ?? r.reps ?? 1), Number(r.streak ?? 0), String(r.due || '')]; } catch { } }
  return (LOG = { key, v: { note, audio, rows } }).v;
}
/** 词卡目录指纹：数量 + 最新 mtime */
const cardScan = () => { const dir = d(SUB.word); if (!has(dir)) return { n: 0, newest: 0, paths: [] }; const paths = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => path.join(dir, f)); return { n: paths.length, newest: paths.reduce((a, p) => Math.max(a, fs.statSync(p).mtimeMs), 0), paths }; };
const rebuild = () => {   // 丢了就从 append-only 日志长回来
  const prev = safe(() => JSON.parse(read(stateFile())), null) || {}, sc = cardScan(), lg = scanLogs(), st = { n: sc.n, newest: sc.newest, words: [], audio: Object.assign(lg.audio, prev.audio || {}), notes: Object.keys(prev.notes || {}).length ? prev.notes : lg.note };
  for (const p of sc.paths) { const fm = parseFm(read(p)) || {}; st.words.push([String(fm.term || path.basename(p, '.md')), Number(fm.level || 0), Number(fm.streak || 0), String(fm.due || '')]); }
  return saveState(st);
};
const state = (check = true) => { const st = safe(() => JSON.parse(read(stateFile())), null); if (!st || !Array.isArray(st.words)) return rebuild(); if (!check) return st; const sc = cardScan(); return st.n === sc.n && st.newest === sc.newest ? st : rebuild(); };
const patchWord = (st, term, nx, file) => { const i = st.words.findIndex((w) => w[0] === term); if (i >= 0) st.words[i] = [term, nx.level, nx.streak, nx.due]; else { st.words.push([term, nx.level, nx.streak, nx.due]); st.n = st.words.length; } if (file && has(file)) { const mt = fs.statSync(file).mtimeMs; if (mt > st.newest) st.newest = mt; } return saveState(st); };
/** hard = 想起来了但费力：间隔拉到 4 天，但**不推翻**已积累的熟练度（老版本归零，等于永远出不去） */
const next = (level, streak, rating) => {
  const r = LVL[rating], s0 = Number(streak || 0), t = STEP[rating];
  const s = r === 1 ? Math.min(s0, STREAK_MAX) : r >= 2 ? Math.min(s0 + 1, STREAK_MAX) : 0;
  return { level: r, streak: s, due: addDays(day(), t[Math.min(s, t.length - 1)]) };
};

// ---------- 卡片 ----------
const cardFile = (n) => d(SUB.cards, `${n}.json`), byHash = (k) => (a, b) => h32(a + k) - h32(b + k);
const json = (n) => safe(() => { const j = JSON.parse(read(cardFile(n))); return Array.isArray(j.cards) ? j.cards : []; }, []);
/** 选项打乱：正确答案不一定在第几个，刷新也不泄漏 */
const mix = (id, options, answer) => { const right = options[answer], others = options.filter((_, i) => i !== answer).sort(byHash(id)), slot = h32(id) % options.length, out = []; for (let i = 0, k = 0; i < options.length; i++) out.push(i === slot ? right : others[k++]); return { options: out, answer: slot }; };
/** 固定打散：按 id 的 hash 排一次，之后就稳定。drill 三类库存是按字母排的 json，
 *  配额只取「遍历到的前 N 张」，不打散就永远是 A 开头那几个词，后面几百张一辈子轮不到 */
const shuf = (arr) => arr.map((c) => [h32(String(c.id || c.term || '')), c]).sort((a, b) => a[0] - b[0] || String(a[1].id || a[1].term).localeCompare(String(b[1].id || b[1].term))).map((x) => x[1]);
function stock(ability) {
  // 义项卡（柯林斯句 → 一义一项）覆盖的词，其「X 的意思是」自动卡不再出，否则同一词两道释义题
  const snTerms = new Set(json('senses').map((c) => c.term));
  const take = (c, from) => Object.assign({}, c, { from }), raw = [...json(ability).filter((c) => c && (!c.ability || c.ability === ability)).map((c) => take(c, 'card')), ...json('custom').filter((c) => (!c.ability || c.ability === ability) && !(snTerms.has(c.term) && /的意思是/.test(String(c.question || '')))).map((c) => Object.assign({}, c, { from: 'word', custom: true })), ...(ability === 'reading' ? [...json('mined').filter((c) => c.ability === 'reading').map((c) => take(c, 'note')), ...json('quiz').map((c) => take(c, 'card')), ...shuf(json('rel')).map((c) => take(c, 'drill')), ...shuf(json('shengyi')).map((c) => take(c, 'drill')), ...shuf(json('senses')).map((c) => take(c, 'drill'))] : [])];
  return raw.map((c) => { const kind = /^cloze/.test(String(c.type || '')) ? 'cloze' : c.audio ? 'listen' : Array.isArray(c.options) ? 'choice' : 'output'; return Array.isArray(c.options) && typeof c.answer === 'number' ? Object.assign({ kind }, c, mix(`${ability}|${c.id || c.term}`, c.options, c.answer)) : Object.assign({ kind }, c); });
}

// ---------- mine：错题 → 卡片 ----------
const walkMd = (dir, want) => !has(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => { const p = path.join(dir, e.name); return e.isDirectory() ? (/^[._]/.test(e.name) ? [] : walkMd(p, want)) : (e.name.endsWith('.md') && want(e.name) ? [p] : []); });
const block = (body, name) => { const m = new RegExp(`(?:^|\\n)[ \\t]*(?:[-*][ \\t]*)?\\*{0,2}${name}\\*{0,2}[ \\t]*[：:][ \\t]*([\\s\\S]*?)(?=\\n[ \\t]*\\n|\\n[ \\t]*(?:[-*]|\\*\\*|#{2,})|$)`).exec(body); return m ? strip(m[1]).replace(/\s*\n\s*/g, ' ') : ''; };
function mineMistakes(file) {
  const text = read(file), title = strip((/^# (.+)$/m.exec(text) || [])[1] || '').replace(/^阅读错题\s*·\s*/, ''), parts = text.split(new RegExp(`^## (${R.qid})\\s*$`, 'm')), rows = [], base = path.basename(file, '.md');
  for (let i = 1; i < parts.length; i += 2) { const body = parts[i + 1] || '', stem = block(body, R.stem), right = block(body, R.right); if (stem && right) rows.push({ qid: parts[i], right, stem: stem.replace(/\(\s*[A-Za-z][\w'-]*\s*\/\s*[A-Za-z][\w'-]*\s*\)/g, '').replace(/\s{2,}/g, ' ').trim(), raw: block(body, R.raw), mine: block(body, R.mine), why: block(body, R.why) }); }
  return rows.map((r) => { const opts = [r.right]; if (r.mine && r.mine !== r.right) opts.push(r.mine); for (const o of rows) { if (opts.length >= 4) break; if (!opts.includes(o.right)) opts.push(o.right); }
    return { id: `read-${base}-${r.qid}`, kind: 'choice', ability: 'reading', title, where: `${title} · ${r.qid}`, stem: r.stem, options: opts, answer: 0, reveal: { 原文: r.raw, ...(r.why ? { 错因: r.why } : {}), ...(r.mine && r.mine !== r.right ? { 我当时填的: r.mine } : {}) }, word: r.right.toLowerCase().replace(/[^a-z]/g, ''), src: `阅读/${base}` }; });
}
const KINDX = [[/ly$/, 'adv'], [/(tion|sion|ment|ness|ity|ance|ence|ism|ship|age|ery|ist|or|er|ure|cy|dom|hood|ics|ology)$/, 'n'], [/(ate|ify|ize|ise|en)$/, 'v'], [/(ous|ful|ive|able|ible|al|ic|ent|ant|ary|less|ish)$/, 'adj']];
const kindOf = (w) => (KINDX.find(([re]) => re.test(String(w))) || [0, ''])[1] || 'x';
/** 近形：前 4 个字母一样、长度差 ≤2（connection/connexion、connect）—— 拿来当干扰项等于送两个正确答案 */
const near = (a, b) => { const x = String(a).toLowerCase(), y = String(b).toLowerCase(); return x !== y && x.slice(0, 4) === y.slice(0, 4) && Math.abs(x.length - y.length) <= 2; };
/** 词卡里的「[[X]]（区别：…）」→ 辨析卡：句子挖空，选项是这个词和它的近义 / 易混词 */
function relCards() {
  const out = [], pool = state(false).words.map((w) => w[0]), idx = sampleIdx(), clean = (s) => one(s).replace(/[。；;，,\s]+$/, '');
  for (const f of walkMd(d(SUB.word), (n) => n.endsWith('.md'))) {
    const term = one((parseFm(read(f)) || {}).term || path.basename(f, '.md')), o = doc(term), ex = o.main || idx.get(term) || '';
    if (!o.rel.length || !ex || CJK.test(ex) || !part(term).test(ex)) continue;
    const k = kindOf(term), ok = (w) => w !== term && !o.rel.some((x) => x.w === w), same = pool.filter((w) => ok(w) && kindOf(w) === k).sort(byHash(term)), other = pool.filter((w) => ok(w) && kindOf(w) !== k).sort(byHash(term));   // 干扰项同词性优先
    const cand = [...same, ...other], used = [term, ...o.rel.map((x) => x.w)], picks = [];   // 近形词（connection/connexion、connect）不做干扰项，否则两个都像对的
    for (const w of cand) { if (picks.length >= 3 - o.rel.length) break; if (used.some((x) => near(x, w))) continue; picks.push(w); used.push(w); }
    for (const w of cand) { if (picks.length >= 3 - o.rel.length) break; if (!used.includes(w)) { picks.push(w); used.push(w); } }
    out.push({ id: `r-${term}`, term, ability: 'reading', kind: 'choice', stem: ex.replace(part(term), MASK), question: '这句里该用哪一个？', options: [term, ...o.rel.map((x) => x.w), ...picks], answer: 0, reveal: { 区别: o.rel.map((x) => `${x.w}：${clean(x.why)}`).join('；'), 原句: ex }, sample: ex, zh: o.zh });
  }
  return out;
}
function cmdMine(o) {
  const cards = [], seen = new Set();
  for (const f of walkMd(d('阅读'), (n) => /错题/.test(n))) for (const c of mineMistakes(f)) if (!seen.has(c.id)) { seen.add(c.id); cards.push(c); }
  const rel2 = safe(relCards, []);
  if (!o.dryRun) { put(cardFile('mined'), JSON.stringify({ generated: day(), cards }, null, 1) + '\n'); put(cardFile('rel'), JSON.stringify({ generated: day(), cards: rel2 }, null, 1) + '\n'); }
  if (!o.quiet) console.log(`错题 → 题卡 ${cards.length} 张；辨析 → ${rel2.length} 张`);
  return cards.length;
}

// ---------- 写作：从笔记里挖句型与例句 ----------
/** `### 1. Increase（增加）` + 中文行 + `> 句子 **目标词** 句子`；句型行是 `① **... dropped ...** → 中文` */
const TERM1 = /^[A-Za-z][A-Za-z'’-]*(?: [A-Za-z][A-Za-z'’-]*)?$/, englishEnough = (s) => !CJK.test(s) && (s.match(/[A-Za-z]{2,}/g) || []).length >= 5;   // 整句英文才收
function noteDrills() {
  const out = [];
  for (const f of [...walkMd(d(SUB.wr), (n) => /\.md$/.test(n)), ...walkMd(d(SUB.sp), (n) => /\.md$/.test(n))]) {
    const text = read(f), file = rel(f), title = one((/^# (.+)$/m.exec(text) || [])[1] || path.basename(f, '.md'));
    for (const chunk of text.split(/\n(?=#{2,3} )/)) {
      const head = one((/^#{2,3} (.+)$/m.exec(chunk) || [])[1] || ''), gloss = one((/[（(]([^）)]*[\u4e00-\u9fa5][^）)]*)[）)]/.exec(head) || [])[1] || '');
      const hint = gloss || one(chunk.split('\n').find((l) => CJK.test(l) && !/^[>#|!\-*\s💡⚠]/.test(l.trim()) && l.trim().length < 60) || ''), base = { note: file, where: title, src: file, zh: hint };
      for (const raw of chunk.split('\n')) {
        const line = raw.trim(), m = /^>\s*(.*)$/.exec(line);
        if (m) {   // 引用行：**目标词** 在句子里
          const s = one(strip(m[1])), b = /\*\*([^*]{2,40})\*\*/.exec(m[1]);
          if (!b || !englishEnough(s) || s.length < 40 || s.length > 240 || m[1].indexOf('**') < 6) continue;
          const term = one(b[1]); if (!TERM1.test(term) || !rx(term).test(s)) continue;
          const id = `d-${b36(file + s)}`;
          out.push(Object.assign({}, base, h32(file + s) % 2 ? { kind: 'fill', id, term, stem: s.replace(rx(term), MASK), answer: term, en: s, check: [term], prompt: hint || `填入那个词` } : { kind: 'write', id, term, en: s, check: [term], prompt: `用 ${term} 仿写一句${hint ? `｜${hint}` : ''}` }, { reveal: { 参考句: s, 语境: hint } }));
          continue;
        }
        const p = /^[①②③④⑤⑥⑦⑧⑨]\s*\*\*(.+?)\*\*\s*(?:→|->)?\s*(.*)$/.exec(line), pat = p && one(p[1]).replace(/^\.\.\.\s*|\s*\.\.\.$/g, ''), words = p && (pat.match(/[A-Za-z]{4,}/g) || []).map((x) => x.toLowerCase());
        if (p && !CJK.test(pat) && words.length >= 2) out.push(Object.assign({}, base, { kind: 'write', id: `p-${b36(file + pat)}`, term: pat, pattern: words, en: '', prompt: `句型 ${pat}　${one(p[2])}`.slice(0, 120), reveal: { 结构: one(p[2]), 出自: title } }));
      }
    }
  }
  return out;
}
/** `写一句旅行回忆：我们在河边……` → { scene:'旅行回忆', cn:'我们在河边……' }；没这个前缀就退回造句卡 */
const cnOf = (p) => { const m = /^写一句([^：:]{0,14})[：:]\s*(.+)$/.exec(p || ''); return m ? { scene: m[1].trim(), cn: m[2].trim() } : null; };
const writingCards = () => [
  ...json('writing').map((c) => ({ en: one(c.sample || ''), term: one(c.term), prompt: one(c.prompt), checks: c.checks })).filter((c) => c.en && c.term && rx(c.term).test(c.en))
    .map((c) => {
      const ck = c.checks || {}, cn = cnOf(c.prompt), id = `w-${c.term}`, base = { from: 'drill', ability: 'writing', id, term: c.term, en: c.en, check: [c.term], src: id };
      if (!cn) return Object.assign({}, base, { kind: 'write', prompt: c.prompt || `用 ${c.term} 写一句`, where: `场景 · ${c.term}`, reveal: { 参考句: c.en, 拼写: one(ck.spell), 搭配: one(ck.collocation) } });
      return Object.assign({}, base, { kind: 'trans', cn: cn.cn, scene: cn.scene, cue: one(ck.pattern) || one(ck.collocation), where: `翻译 · ${cn.scene || c.term}`, reveal: { 参考译文: c.en, 结构: one(ck.pattern), 搭配: one(ck.collocation), 拼写: one(ck.spell) } });
    }),
  ...noteDrills().map((c) => Object.assign({ from: 'drill', ability: 'writing' }, c)),
];
/** 旧词回炉：学过的词（level ≥ 1）用真实经历说一句 */
const reuseCards = (limit) => {
  const out = [];
  for (const [term] of state(false).words.filter((w) => w[1] >= 1).sort(byHash(day()))) { if (out.length >= limit) break; const o = doc(term), sample = o.sample || sampleOf(term); if (sample) out.push({ kind: 'write', from: 'reuse', id: `ru-${term}`, term, where: `旧词 · ${term}`, src: `ru-${term}`, zh: o.zh, links: o.links, prompt: `用 ${term} 说一件你自己的事（真事，不是造句）`, en: sample, check: [term], reveal: { 我学过的例句: sample } }); }
  return out;
};

// ---------- 缺口 ----------
const gapIndex = () => { const idx = new Map(), dir = d(SUB.gap); if (has(dir)) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) { const fm = parseFm(read(path.join(dir, f))) || {}; if (fm.term) idx.set(String(fm.term), { zh: fm.zh || '', date: String(fm.date || '') }); } return idx; };

/** 词频（例句语料里出现在多少句）：排新词用；缺 cooc.json 就是全 0，退回纯 hash。
 *  26282 句例句里出现 20 次的词，比一次没出现的词更该先学 —— 老写法按 hash，等于随机撒。 */
const freqOf = (() => {
  const m = new Map(Object.entries(safe(() => JSON.parse(read(d('_系统/tmp/cooc.json'))).df, {}) || {}));
  return (t) => m.get(String(t || '').toLowerCase()) || 0;
})();
/** 语法词：26282 句例句里出现 300 次以上的 9 个词（to / work / take / even / back / show / around / point / place）。
 *  它们是「早会了但没在系统里学过」的卡，当初想按词频排新词，实测反而把这 9 张顶到最前 ——
 *  频次高 ≠ 该学，频率高的恰好是最基础的那批。所以词频只当过滤器用，不当排序键。 */
const GRAM = new Set(Object.entries(safe(() => JSON.parse(read(d('_系统/tmp/cooc.json'))).df, {}) || {}).filter(([, v]) => v >= 300).map(([k]) => k));

/** 基础词：不在「星火 1439 核心词表」里、但例句语料出现 ≥50 句的。
 *  典型是 book(278) / human(261) / develop(243) / set(236) / home(235) —— 大一必然认识，
 *  却因为「手动加词」进了 custom，按 custom 优先天天抢新词名额。
 *  双信号缺一不可：只看「不在星火表」会把 senator / curriculum 这类超纲词也算进来；
 *  只看「出现次数多」会把 to / take 这类语法词算进来（已由 GRAM 拦）。两表都没有就退化（不沉底）。 */
const SX = new Set(safe(() => read(d('_系统/词表/星火1439.txt')).split(/\r?\n/).map((x) => x.trim().toLowerCase()).filter(Boolean), []) || []);
const DFD = safe(() => JSON.parse(read(d('_系统/tmp/cooc.json'))).df, {}) || {};
const dfOf = (t) => DFD[String(t || '').toLowerCase()] || 0;
const BASE = new Set(SX.size ? Object.keys(DFD).filter((t) => dfOf(t) >= 50 && !SX.has(t)) : []);
/** 新词优先级四档（缺星火表时退化为「全 0，纯 hash」）：
 *   0 四级核心词（星火 1439 收录）—— 考点词，先学；892 张未学池里占 533，够 59 天
 *   1 其余（超纲但语料里见得到）
 *   2 语料里几乎不出现的（df<3）—— 多半是生僻词，靠后
 *   3 已认识的基础词（BASE，见上）—— 沉底不删
 *  老写法是纯 hash，等于随机撒：book(278) 和 abnormally 机会一样。 */
const tierOf = (term) => {
  if (!SX.size) return 0;
  const t = String(term || '').toLowerCase();
  if (SX.has(t)) return 0;
  if (BASE.has(t)) return 3;
  return dfOf(t) < 3 ? 2 : 1;
};


// ---------- 队列：笔记 / 到期 / 缺口 / 新词 轮转，同源不连着出 ----------
/** 全局新词配额：按 newSplit 比例分（总量调小时各科等比缩，不会把排在最后的科饿死），
 *  某科要不了那么多（复习已占满 / 库存不够）就把余量轮补给还想要的 */
function allocNew(want, total) {
  const out = {}, rest = Math.max(0, Number(total || 0));
  const W = KINDS.reduce((a, k) => a + (Number(R.newSplit[k]) || 0), 0);
  if (!W || !rest) return out;
  for (const k of KINDS) out[k] = Math.min(Number(want[k] || 0), Math.floor(rest * (Number(R.newSplit[k]) || 0) / W));
  let left = rest - KINDS.reduce((a, k) => a + out[k], 0);
  while (left > 0) {
    const open = KINDS.filter((k) => out[k] < Number(want[k] || 0));
    if (!open.length) break;
    for (const k of open) { if (left <= 0) break; out[k] += 1; left -= 1; }
  }
  return out;
}

/** opt = 数字（本能力新词上限）| 'probe'（只回报想要多少，不排队） */
function buildQueue(ability, limit, opt) {
  const probe = opt === 'probe', quota = typeof opt === 'number' ? opt : Number(R.newCap || 0);
  const st = state(), gap = gapIndex(), ws = wordState(st), audio = st.audio || {}, speak = st.speak || {}, prog = st.notes || {}, idx = sampleIdx(), b = { note: [], sy: [], sn: [], due: [], gap: [], new: [], reuse: [] };
  const push = (why, c, row) => b[why].push(Object.assign({ c, key: c.id || c.term, why, src: c.src || c.where || c.id || c.term || why }, row));
  if (ability === 'writing') {
    const lv = (t) => Number((ws.get(t) || {}).level || 0), late = (x) => (x.due && x.due <= day() ? 0 : 1), A = [], B = [], C = [];
    for (const c of reuseCards(6)) push('reuse', c, {});
    for (const c of writingCards()) push('new', c, { due: String((prog[c.id] || {}).due || ''), level: Number((prog[c.id] || {}).level || 0) });
    for (const x of b.new.sort((x, y) => late(x) - late(y) || lv(x.c.term) - lv(y.c.term) || h32(day() + x.key) - h32(day() + y.key))) (x.c.kind === 'fill' ? A : x.c.kind === 'trans' ? B : C).push(x);
    // 填空 / 翻译 / 仿写 轮转，且翻译一轮出两次：写作板块主线是中译英，填空和仿写当穿插
    b.new = []; while (A.length || B.length || C.length) { if (A.length) b.new.push(A.shift()); if (B.length) b.new.push(B.shift()); if (C.length) b.new.push(C.shift()); if (B.length) b.new.push(B.shift()); }
  } else {
    let relN = 0, syN = 0, snN = 0; const snSeen = new Set();
    for (const c0 of stock(ability)) {
      const key0 = c0.id || c0.term; if (!key0) continue;
      if (c0.from === 'note' || c0.from === 'drill') {               // 错题卡 / 辨析卡 / 识义卡 / 义项卡：进度在 notes 段，到期才出
        const s = prog[key0] || {}, sdue = String(s.due || '');
        // 先判到期、再算配额。老写法反了：没到期的卡先 ++ 吃掉名额，而遍历顺序是固定的，
        // 结果 rel 172 张里只有排在最前的那 3 张（恰好未到期）占位，其余 169 张永远轮不到；
        // sy 61 张只出得来 1 张；sn 每天都还是同一批 8 个词。
        if (sdue && sdue > day()) continue;
        // 义项卡（sn-）/ 识义卡（sy-）考的是「一个**已经认识**的词还有哪些别的意思」，词卡没学过就先辨析义项，
        // 等于倒着走：今天 9 张义项卡落在 presence / select / reform 上，6 张识义卡落在 universal / package 上，
        // 这 15 个词一个都没进过新词队列。4032 张义项卡覆盖 1447 词，已学只有 22 词 → 真正配得上的只有 63 张。
        // 所以这两类先过一道「词卡 level > 0」的闸；辨析卡（r-）是词与词的对比，不要求先学过。
        if (c0.sub === 'sn' || c0.sub === 'sy') { const w0 = ws.get(String(c0.term || '')); if (!w0 || !(Number(w0.level) > 0)) continue; }
        if (c0.sub === 'sy') { if (syN++ >= Number(R.syCap || 6)) continue; }             // 识义卡单独配额，别跟辨析卡挤
        else if (c0.sub === 'sn') {                                    // 义项卡：同一个词本轮只出一种义项，别一天撞四次 account
          if (snSeen.has(c0.term)) continue;
          if (snN++ >= Number(R.snCap || 20)) continue;
          snSeen.add(c0.term);
        }
        else if (c0.from === 'drill' && relN++ >= Number(R.drillCap || 3)) continue;         // 辨析卡每轮最多 3 张，不会一次糊上来
        push(c0.sub === 'sy' ? 'sy' : c0.sub === 'sn' ? 'sn' : 'note', c0, { due: sdue, level: Number(s.level || 0), streak: Number(s.streak || 0) });
        continue;
      }
      const term = String(c0.term || key0), w = ws.get(term); if (!w) continue;
      // 听力：自己有独立曲线（audio），但**不能把「阅读已学会的词」当新词**。
      // 听力题库 120 个词 100% 与阅读重叠，老写法只看 audio，于是 foundation(阅读 level 2)
      // 这类词天天被当成 listening 新词重学，一天 7 个新词名额全是复用词、真生词一个没进。
      // 现在：audio 没记录时沿用阅读的进度 —— 学过的词等同一个 due（当复习），没学过的才排新词。
      // 每个技能一条独立曲线（listening → audio，speaking → speak，其余走词卡本身）。
      // 原来只有听力和阅读分开，口语跟阅读共用 md 里那条 level：同一个词一天在阅读和口语各评一次 good，
      // 阶梯就从 1 直接跳到 3 —— 本该等 4 天，第二条记录直接推到 +10，间隔被提前拉长。
      // 没有自己记录时拿词卡的现状当初值：练的是「听/说这个已经学过的词」，不该从 0 重来。
      const chan = ability === 'listening' ? audio : ability === 'speaking' ? speak : null;
      const [l, sk, du] = chan ? (chan[term] || (w.level || w.due ? [w.level, w.streak, w.due] : [0, 0, ''])) : [w.level, w.streak, w.due];
      const row = { due: String(du || ''), level: l, streak: sk, term };
      if (gap.has(term) && sk < 3) push('gap', c0, row); else if (du && du <= day()) push('due', c0, row); else if (!l && !du && !GRAM.has(term)) push('new', c0, row);
    }
    const byK = byHash('');
    b.note.sort((x, y) => (x.due || '0').localeCompare(y.due || '0')); b.gap.sort((x, y) => x.streak - y.streak);
    b.sy.sort((x, y) => (x.due || '0').localeCompare(y.due || '0') || x.level - y.level);
    b.sn.sort((x, y) => (x.due || '0').localeCompare(y.due || '0') || x.level - y.level);
    b.due.sort((x, y) => (x.due || '').localeCompare(y.due || '') || x.level - y.level);
    // 新词顺序：custom（手动加的有目的性，先学）→ 真实语料里出现得多的 → 其余按 hash。
    // 老写法是「其余按 hash」，等于随机撒：出现 20 次的词和出现 0 次的词机会一样。
    // 词频取自 cooc.js 的 df（26282 句例句里出现过多少句），没有 cooc.json 时退化为纯 hash。
    // 新词顺序：优先档 → custom → hash。优先级看 tierOf（核心词 → 常见 → 生僻 → 已认识的基础词沉底）。
    b.new.sort((x, y) => tierOf(x.c.term || x.key) - tierOf(y.c.term || y.key) || (x.c.custom ? 0 : 1) - (y.c.custom ? 0 : 1) || byK(x.key, y.key));
    // 同一个词只留一张：四科题库各有一张 navigation，rel 里还有一张辨析卡 r-navigation，
    // 两路都当「没学过的新词」推进来就会一天出两张同词。（card 排在 drill 前，保留词卡）
    const seenNew = new Set();
    b.new = b.new.filter((x) => { const t = String(x.c.term || x.key).toLowerCase(); if (!t || seenNew.has(t)) return false; seenNew.add(t); return true; });
    const cap = Number(R.newCap || 0); if (cap > 0) b.new = b.new.slice(0, cap);   // 每日新词上限：批量加词不再一次灌爆队列
  }
  // 新词配额统一收口（写作分支原先漏了 cap，writing 会一次灌 24 个）：
  // 想要多少 = 库存里还没练过的；真能放多少 = 还要受「限张数 - 复习已占位」和本能力配额双重约束
  const revN = b.note.length + b.due.length + b.gap.length + b.sy.length + b.sn.length + b.reuse.length;
  const wantNew = Math.min(b.new.length, Math.max(0, limit - revN));
  if (probe) return { newN: wantNew, revN };
  if (quota >= 0) b.new = b.new.slice(0, Math.max(0, Math.min(quota, wantNew)));   // quota=0 也要截（老写法 >0 才截，够 0 张却漏出十几张新词，还挤掉了到期复习）
  const order = ability === 'writing' ? ['reuse', 'new'] : ['note', 'due', 'gap', 'new', 'sy', 'sn', 'due', 'new', 'sy', 'sn', 'note'], out = [], seen = new Set();
  let last = '';
  while (out.length < limit) {
    let got = false;
    for (const k of order) {
      const arr = b[k]; if (!arr.length) continue;
      let i = 0; while (i < arr.length && arr[i].src === last) i++;    // 同一篇 / 同一个词不连着出
      if (i >= arr.length) continue;
      const x = arr.splice(i, 1)[0];
      if (seen.has(x.key)) continue;                                   // 义项卡两边都推到，只留一张
      seen.add(x.key); out.push(x); last = x.src; got = true;
      if (out.length >= limit) break;
    }
    if (!got) break;
  }
  return out.map((r) => { const c = r.c, term = c.term || c.word || '', o = doc(term || c.word); return Object.assign({}, c, { id: r.key, term, why: r.why, due: r.due || '', level: r.level || 0, streak: r.streak || 0, gapZh: r.why === 'gap' ? (gap.get(r.term) || {}).zh || '' : '', zh: c.zh || o.zh, links: c.links || o.links, sample: sampleFor(c, term, idx) }); });
}
const todayCount = (ability) => scanLogs().rows.filter((r) => String(r.ts || '').slice(0, 10) === day() && (!ability || r.ability === ability)).length;

// ---------- 写一笔 ----------
const logFile = () => d(SUB.log, `review-${day().slice(0, 7)}.jsonl`);
function record(b) {
  const rating = String(b.rating || '').toLowerCase();
  if (!RATES.includes(rating)) throw new Error('rating 只能是 again / hard / good / easy');
  const ability = KINDS.includes(String(b.ability)) ? b.ability : 'reading', st = state(false), ts = `${day()}T${clock()}`, id = String(b.cardId || '').trim(), term = String(b.wordId || b.term || '').trim(), seg = SEG[b.from];
  let nx, rec = null;
  if (seg) {                                                           // 笔记卡 / 义项卡 / 旧词回炉：只写 state
    if (!id) throw new Error('缺 cardId');
    const cur = (st[seg] = st[seg] || {})[id] || {}; nx = next(cur.level, cur.streak, rating);
    // 专项卡（辨析 r- / 识义 sy- / 义项 sn-）是「认知拓展」，不是「记忆维持」：答对一次就够，
    // 之后靠词卡本身去复习。否则 4032 张义项卡跟着走间隔曲线，单它们就要吃掉 300+ 张/天的预算。
    // 答错才留在短间隔里重来，答对即毕业（due 推到十年后，不再排队）。
    if (/^(r|sy|sn)-/.test(id) && (rating === 'good' || rating === 'easy')) nx = { level: 3, streak: STREAK_MAX, due: addDays(day(), 3650) };
    st[seg][id] = { level: nx.level, streak: nx.streak, due: nx.due, last: day(), ability }; saveState(st);
    rec = { ts, cardId: id, ability, rating, ...nx };
  } else {
    if (!term || /[\\/]|\.\./.test(term) || !has(WF(term))) throw new Error(`找不到词卡 ${term}`);
    if (ability === 'listening' || ability === 'speaking') {          // 听觉 / 口语各开一条曲线，不动词卡 md
      const box = (st[ability === 'listening' ? 'audio' : 'speak'] = st[ability === 'listening' ? 'audio' : 'speak'] || {});
      const fmx = parseFm(read(WF(term))) || {};
      const base = box[term] || [Number(fmx.level) || 0, Number(fmx.streak) || 0, fmx.due || ''], n2 = next(base[0], base[1], rating);
      box[term] = [n2.level, n2.streak, n2.due]; saveState(st); nx = n2;
    } else {
      const text = read(WF(term)), fm = parseFm(text) || {}; nx = next(fm.level, fm.streak, rating);
      put(WF(term), writeFm(text, { level: nx.level, streak: nx.streak, due: nx.due, last: day() })); patchWord(st, term, nx, WF(term));
    }
    rec = { ts, term, ability, rating, ...nx };
  }
  fs.appendFileSync(logFile(), JSON.stringify(rec) + '\n', 'utf8');
  return rec;
}

// ---------- 加词：释义 / 例句 / 双链一次配齐 ----------
const SAFE = /[\\/:*?"<>|\[\]#^]/, safeTerm = (t) => { const s = one(t); return !s || s.length > 60 || SAFE.test(s) || s.startsWith('.') ? '' : s; };
const linkTargets = (term, ex) => { const known = new Set(state(false).words.map((w) => w[0])), out = []; for (const w of String(ex).toLowerCase().match(/[a-z][a-z'-]{2,}/g) || []) if (w !== term.toLowerCase() && known.has(w) && !out.includes(w)) out.push(w); return out.slice(0, 5); };   // 例句里出现的、库里已有的词 = 天然的联系
/** 模板是「空值行」，不是 {{ }} 占位符：frontmatter 按 key 换，正文按正则换，最后剩的 {{term}} 换成词本身 */
const fillTpl = (tpl, fm, lines, term) => tpl.split(/\r?\n/).map((l) => { const k = /^([a-z_]+):/.exec(l); if (k && fm[k[1]]) return fm[k[1]]; const hit = lines.find(([re]) => re.test(l)); return hit ? hit[1] : l; }).join('\n').split('{{term}}').join(term || '');
const blankNote = (tpl, term, zh, ex, fm = {}) => fillTpl(tpl, Object.assign({ term: `term: ${yamlVal(term)}`, priority: `priority: ${fm.priority || 'core'}`, source: `source: ${fm.source || '手动加词'}`, my_example: `my_example: ${yamlVal(ex)}` }, fm.exams ? { exams: `exams: ${fm.exams}` } : {}, fm.cluster ? { cluster: `cluster: ${fm.cluster}` } : {}), [[/^\*\*核心义\*\*[：:]/, `**核心义**：${zh}`], [/^\*\*主例句\*\*[：:]/, `**主例句**：${ex}`]], term);
/** 考纲：数组 / 逗号串 / 空格串都收，只留已知标签 */
const KNOWN_EXAMS = ['gaokao', 'cet4', 'cet6', 'ielts', 'toefl', 'gre', 'tem4', 'tem8'], normExams = (v) => [...new Set((Array.isArray(v) ? v : String(v == null ? '' : v).split(/[\s,，、]+/)).map((x) => one(x).toLowerCase()).filter((x) => KNOWN_EXAMS.includes(x)))];
const short = (zh) => String(zh || '').split(/[；;（(/]/)[0].trim().slice(0, 14) || String(zh || '').slice(0, 14);   // 选项里只放中文，别把整行释义塞进按钮
function poolZh(ability, zh, n, term) {
  const seen = new Set([zh, short(zh), ...(term ? sensesOf(term) : [])]), out = [], take = (v) => { const s = short(v); if (s && !seen.has(s) && out.length < n) { seen.add(s); out.push(s); } };
  for (const r of term ? doc(term).rel : []) take(doc(r.w).zh);                          // 先拿有双链关系的词：越像答案越能考出区别
  for (const c of [...json(ability), ...json('custom')]) { if (out.length >= n) break; const v = Array.isArray(c.options) && typeof c.answer === 'number' ? c.options[c.answer] : ''; if (v) take(v); }
  if (out.length < n) for (const [t] of state(false).words.slice(0, 400)) { if (out.length >= n) break; take(doc(t).zh); }
  while (out.length < n) out.push(`另一个意思（${out.length + 1}）`);
  return out.slice(0, n);
}
function addWord(b) {
  const term = safeTerm(b.term);
  if (!term) throw new Error('词不合法（不能带 / \\ : * ? " < > | # ^）');
  const zh = one(b.zh) || doc(term).zh, ex = one(b.example) || sampleOf(term), ability = KINDS.includes(String(b.ability)) ? b.ability : 'reading', file = WF(term);
  if (!zh) throw new Error('缺中文释义：加词时填一个，或先把词卡的 **核心义** 写上');
  const exams = normExams(b.exams), priority = ['core', 'exam', 'scene'].includes(String(b.priority)) ? String(b.priority) : 'core', cluster = one(b.cluster), ds = (Array.isArray(b.distractors) ? b.distractors : []).map((x) => short(one(x))).filter(Boolean).slice(0, 3), examLine = exams.length ? `[${exams.join(', ')}]` : '';
  if (!has(file)) { const tplFile = d(SUB.tpl, 'word.md'); put(file, blankNote(has(tplFile) ? read(tplFile) : ['---', 'term: ', 'priority: ', 'level: 0', 'streak: 0', 'due: ', '---', '', '# {{term}}', '', '**核心义**：', '**主例句**：', ''].join('\n'), term, zh, ex, { priority, exams: examLine, cluster, source: one(b.source) })); }
  else {                                         // 已有卡：释义覆盖、考纲取并集、cluster 只补空，priority 只在 --force 时改
    let text = read(file); if (zh) text = /\*\*核心义\*\*[：:]/.test(text) ? text.replace(/(\*\*核心义\*\*[：:]\s*)(.*)/, (_m, a) => a + zh) : `${text.replace(/\s*$/, '')}\n\n**核心义**：${zh}\n`;
    if (ex && !field(text, '主例句')) text = setMain(text, ex);
    const cur = parseFm(text) || {}, union = normExams(`${cur.exams || ''} ${exams.join(' ')}`), patch = {};
    if (union.length > normExams(cur.exams).length) patch.exams = `[${union.join(', ')}]`;
    if (cluster && !String(cur.cluster || '').trim()) patch.cluster = cluster;
    if (b.force && priority) patch.priority = priority;
    put(file, Object.keys(patch).length ? writeFm(text, patch) : text);
  }
  const links = linkTargets(term, `${ex} ${zh}`);                     // 正反各写一条，复习时顺着摸回旧词
  if (links.length) { sec(file, '关系网络（自动建立）', links.map((w) => `- 例句同现：[[${w}]]`)); for (const w of links) if (has(WF(w)) && !read(WF(w)).includes(`[[${term}]]`)) sec(WF(w), '关系网络（自动建立）', [`- 反向关联：[[${term}]]（例句同现）`]); }
  const cards = json('custom').filter((c) => !(c.term === term && (c.ability || 'reading') === ability)), zhS = short(zh), opts = ds.length === 3 ? [zhS, ...ds] : [zhS, ...poolZh(ability, zh, 3, term)];
  cards.push(Object.assign({ term, ability, senseId: 'custom', source: one(b.source) || '加词', zh: zhS, question: `${term} 的意思是：`, options: opts, answer: 0, note: ex, links: links.slice(0, 4) }, ds.length === 3 ? { distractors: ds } : {}));
  put(cardFile('custom'), JSON.stringify({ cards }, null, 1) + '\n');
  patchWord(state(false), term, { level: 0, streak: 0, due: '' }, file);
  return { term, ability, zh, exams, priority, example: ex, links, file: rel(file) };
}
/** 批量加词：清单 JSON = [{term, zh, exams, priority, distractors, example, ability}] */
function cmdAdd(o) {
  if (!o.file) throw new Error('用法：add --file 清单.json [--dry-run] [--update]');
  const rows = JSON.parse(read(path.resolve(String(o.file))));
  if (!Array.isArray(rows)) throw new Error('清单必须是 JSON 数组');
  let ok = 0, skip = 0, noDist = 0; const bad = [], known = new Set(state(false).words.map((w) => w[0]));
  for (const b of rows) {
    const term = safeTerm(b.term);
    if (!term) { bad.push(`${b.term || '?'}：词不合法`); continue; }
    if (has(WF(term)) && !o.update) {                              // 默认只补新词，改旧卡要显式 --update
      if (known.has(term)) { skip++; continue; }
      if (!o.dryRun) { patchWord(state(false), term, { level: 0, streak: 0, due: '' }, WF(term)); known.add(term); }   // 卡在但 state 缺词：不出题，补回去
      ok++; continue;
    }
    const full = Object.assign({ source: '词表导入' }, b);
    if (o.update && !b.forceZh) full.zh = '';                      // --update 只补干扰项/考纲，不覆盖手写释义
    if (o.dryRun) { if (!one(b.zh) && !doc(term).zh) bad.push(`${term}：缺中文释义`); else { ok++; if (!Array.isArray(b.distractors) || b.distractors.length !== 3) noDist++; } continue; }
    try { addWord(full); ok++; known.add(term); if (!Array.isArray(b.distractors) || b.distractors.length !== 3) noDist++; } catch (e) { bad.push(`${term}：${e.message}`); }
  }
  console.log(`${o.dryRun ? '[dry-run] 将入库' : '入库'} ${ok} · 已存在跳过 ${skip} · 失败 ${bad.length} · 缺干扰项 ${noDist}`);
  if (bad.length) console.log(`失败明细：\n  ${bad.slice(0, 20).join('\n  ')}${bad.length > 20 ? `\n  …还有 ${bad.length - 20} 条` : ''}`);
  if (noDist) console.log(`  提示：这 ${noDist} 个词没配 distractors，选项由 poolZh 从词库随机抓，可能不搭（配好再 --update 覆盖）`);
  console.log(`当前 词卡 ${cardScan().n} · state ${state(false).words.length} · custom ${json('custom').length}`);
  return ok;
}
/** 主例句单独写回：空行就地填（不追加第二行，否则 field() 永远读到上面那个空的） */
const setMain = (t, ex, zh) => {
  const line = /(\*\*主例句\*\*[：:])[ \t]*\r?$/m;
  let out = line.test(t) ? t.replace(line, (_m, a) => `${a}${ex}`) : /(\*\*主例句\*\*[：:])[^\n]*/.test(t) ? t.replace(/(\*\*主例句\*\*[：:])[^\n]*/, (_m, a) => `${a}${ex}`) : `${t.replace(/\s*$/, '')}\n**主例句**：${ex}\n`;
  if (!zh) return out;
  return /\*\*例句译文\*\*[：:]/.test(out) ? out.replace(/(\*\*例句译文\*\*[：:])[^\n]*/, (_m, a) => `${a}${zh}`) : out.replace(/(\*\*主例句\*\*[：:][^\n]*\n)/, (_m, a) => `${a}**例句译文**：${zh}\n`);
};
/** ex：只写主例句 + 译文（可选带真题出处/生义/熟义 → 追加「熟词生义」小节）。不动释义 / 选项 / 考纲 / 干扰项 */
const senseLine = (b) => [`- ${one(b.src) || '出处未标'}｜生：${one(b.sheng)}${one(b.shu) ? `｜熟：${one(b.shu)}` : ''}${one(b.note) ? `｜记：${one(b.note)}` : ''}`];
function cmdEx(o) {
  if (!o.file) throw new Error('用法：ex --file 例句.json [--dry-run] [--force]');
  const rows = JSON.parse(read(path.resolve(String(o.file))));
  if (!Array.isArray(rows)) throw new Error('清单必须是 JSON 数组');
  let ok = 0, skip = 0, secN = 0; const bad = [];
  for (const b of rows) {
    const term = safeTerm(b.term), ex = one(b.en || b.example), zh = one(b.zh), sense = one(b.sheng);
    if (!term) { bad.push(`${b.term || '?'}：词不合法`); continue; }
    if (!ex && !sense) { bad.push(`${term}：既没有句子也没有生义`); continue; }
    const file = WF(term);
    if (!has(file)) { bad.push(`${term}：没有这张卡`); continue; }
    if (o.dryRun) { const cur = field(read(file), '主例句'); if (ex && (!cur || o.force)) ok++; else if (ex) skip++; if (sense) secN++; continue; }
    const text = read(file), cur = field(text, '主例句');
    if (ex && (!cur || o.force)) { put(file, setMain(text, ex, zh)); ok++; } else if (ex) skip++;
    if (sense && sec(file, '熟词生义（真题）', senseLine(b))) secN++;
  }
  console.log(`${o.dryRun ? '[dry-run] 将写入' : '写入例句'} ${ok} · 已有例句跳过 ${skip} · 熟词生义小节 ${secN} 条 · 失败 ${bad.length}`);
  if (bad.length) console.log(`失败明细：\n  ${bad.slice(0, 20).join('\n  ')}${bad.length > 20 ? `\n  …还有 ${bad.length - 20} 条` : ''}`);
  console.log(`当前 有主例句 ${cardScan().paths.filter((p) => field(read(p), '主例句')).length} / ${cardScan().n}`);
  return ok;
}
const dirSize = (p) => !has(p) ? 0 : fs.statSync(p).isDirectory() ? fs.readdirSync(p).reduce((a, x) => a + dirSize(path.join(p, x)), 0) : fs.statSync(p).size;
/** 自己递归复制：Node 的 fs.cpSync 在 Windows 上会报 EIO */
const copyDir = (src, dst) => { fs.mkdirSync(dst, { recursive: true }); for (const e of fs.readdirSync(src, { withFileTypes: true })) { const s = path.join(src, e.name), t = path.join(dst, e.name); if (e.isDirectory()) copyDir(s, t); else if (e.isFile()) fs.copyFileSync(s, t); } };
/** 快照：词汇/ + app/cards/ + logs/ → _系统/backup/vocab-YYYY-MM-DD-HHmm/ */
function cmdBackup(o) {
  const now = new Date(), stamp = `${day(now)}-${p2(now.getHours())}${p2(now.getMinutes())}`, root = d('_系统/backup'), out = path.join(root, `vocab-${stamp}`), srcs = [SUB.word, SUB.cards, SUB.log].map((s) => d(s)).filter(has);
  if (!srcs.length) throw new Error('没找到要备份的目录（先确认 vault 路径）');
  fs.mkdirSync(out, { recursive: true });
  for (const s of srcs) copyDir(s, path.join(out, path.basename(s)));
  const man = { day: day(now), at: now.toISOString(), cards: cardScan().n, custom: json('custom').length, stateWords: state(false).words.length, dirs: srcs.map((s) => [rel(s), path.basename(s)]) };
  put(path.join(out, 'MANIFEST.json'), JSON.stringify(man, null, 1) + '\n');
  const keep = Math.max(1, Number(o.keep || 3)), all = fs.readdirSync(root).filter((x) => /^vocab-\d{4}-\d{2}-\d{2}-\d{4}$/.test(x)).sort();
  for (const x of all.slice(0, Math.max(0, all.length - keep))) {
    try { fs.rmSync(path.join(root, x), { recursive: true, force: true }); }
    catch (e) { console.log(`  ! 旧备份删不掉（${x}）：${e.message.split('\n')[0]}　可手动删 _系统/backup/${x}`); }
  }
  console.log(`✓ 备份 ${rel(out)}　卡 ${man.cards} · custom ${man.custom} · state ${man.stateWords} 词 · ${(dirSize(out) / 1048576).toFixed(1)} MB（保留最近 ${keep} 份）`);
  console.log(`  回滚：把该目录里的 词卡/ cards/ logs/ 复制回原位置`);
  return out;
}
/** 收录：回原笔记 / 我的造句 / 我的口语 */
function collect(b) {
  const ability = KINDS.includes(String(b.ability)) ? b.ability : 'writing', text = one(b.text), term = one(b.term);
  if (!text) throw new Error('没内容');
  const note = String(b.note || '').replace(/\\/g, '/'), ok = /^(写作|口语)\//.test(note) && !note.includes('..') && has(d(note));
  const file = ok ? d(note) : d(`${ability === 'speaking' || b.ability === 'chat' ? `${SUB.sp}/我的口语` : `${SUB.wr}/我的造句`}/${day().slice(0, 7)}.md`);
  return { ok: true, wrote: sec(file, '我的造句', [`- ${day()} ${term ? `用 ${term}：` : ''}${text}${b.better && b.better !== text ? `（改为：${b.better}）` : ''}`]), file: rel(file) };
}

// ---------- 优化：本地规则，不联网，立刻有反馈 ----------
const ABBR = { "don't": 'do not', "can't": 'cannot', "won't": 'will not', "isn't": 'is not', "aren't": 'are not', "doesn't": 'does not', "didn't": 'did not', "it's": 'it is' };
const FIX = [
  [/\bvery (like|love|enjoy|want|need|hope)\b/gi, (m, v) => `really ${v}`, 'very 不直接修饰动词：really / … very much'],
  [/\baccording to me\b/gi, () => 'in my opinion', '「据我看来」是 in my opinion / from my point of view'],
  [/\bdiscuss(ed|es|ing)? about\b/gi, (m, v) => `discuss${v || ''}`, 'discuss 及物，不加 about'],
  [/\b(emphasi[sz]e[ds]?) on\b/gi, (m, v) => v, 'emphasize 及物，不加 on'],
  [/\b(informations|advices|equipments|researches|furnitures|homeworks|knowledges)\b/gi, (m, w) => w.replace(/(s|es)$/, ''), '这些是不可数名词，没有复数'],
  [/\bmake (a )?progress\b/gi, () => 'make progress', 'progress 不可数：make progress'],
  [/\bpay (more )?attention on\b/gi, (m, v) => `pay ${v || ''}attention to`, 'pay attention to'],
  [/\bdepend(s|ed|ing)? of\b/gi, (m, v) => `depend${v || ''} on`, 'depend on'],
  [/\bbe (consisted|composed) of\b/gi, (m, w) => `${w} of`, 'consist / compose 不用被动'],
  [/\bthere (have|has)\b/gi, () => 'there are', '「有」用 there is / are'],
  [/\bthere (are|were) (a great deal of|much|little|a little|a lot of)\b/gi, (m, v, w) => `there ${v === 'are' ? 'is' : 'was'} ${w}`, '不可数名词前用 there is'],
  [/\bpeople (is|was)\b/gi, (m, v) => `people ${v === 'is' ? 'are' : 'were'}`, 'people 是复数'],
  [/\b(everyone|everybody) (are|were)\b/gi, (m, w, v) => `${w} ${v === 'are' ? 'is' : 'was'}`, 'everyone 视为单数'],
  [/\b(although|though)\b\s+([^.!?,]{3,}?),?\s+but\b/gi, (m, w, rest) => `${w} ${rest},`, 'although 与 but 不能同句'],
  [/\bbecause\b\s+([^.!?,]{3,}?),?\s+so\b/gi, (m, rest) => `because ${rest},`, 'because 与 so 不能同句'],
  [/\bin the nowadays\b/gi, () => 'nowadays', 'nowadays 前面不加 in the'],
  [/\ba lot of\b(?:\s+([A-Za-z-]+))?/gi, (m, w) => (PRON.includes(String(w).toLowerCase()) ? `many of${w ? ' ' + w : ''}` : uncount(w) ? `a great deal of${w ? ' ' + w : ''}` : `many${w ? ' ' + w : ''}`), '书面里换 many (of) / a great deal of'],
  [/\betc\.?/gi, () => '', 'etc. 不在雅思作文里用，写完整'],
  [/\bmore and more\b(?:\s+([A-Za-z-]+))?/gi, (m, w) => (!w ? 'increasingly' : adj(w) ? `increasingly ${w}` : uncount(w) ? `increasing ${w}` : `an increasing number of ${w}`), '换 increasingly（修饰形容词）/ an increasing number of（修饰名词）'],
  [/\b(many|most|some|few|both|none) of (them|us|you|these|those|[A-Za-z-]+s) (is|was)\b/gi, (m, a, b, v) => `${a} of ${b} ${v === 'is' ? 'are' : 'were'}`, '… of + 复数，谓语用复数'],
  [/\bthe number of ((?:[A-Za-z'-]+ ){0,4}?)(are|were|have)\b/gi, (m, w, v) => `the number of ${w}${v === 'have' ? 'has' : v === 'are' ? 'is' : 'was'}`, 'the number of … 谓语用单数'],
  [/\ba number of ((?:[A-Za-z'-]+ ){0,4}?)(is|was|has)\b/gi, (m, w, v) => `a number of ${w}${v === 'has' ? 'have' : v === 'is' ? 'are' : 'were'}`, 'a number of … 谓语用复数'],
  [/\b(don't|can't|won't|isn't|aren't|doesn't|didn't|it's)\b/gi, (m) => ABBR[m.toLowerCase()], '作文里不用缩写'],
];
const UNCOUNT = 'information money time water work research evidence traffic pollution progress land food energy news advice knowledge equipment homework furniture weather education transport housing unemployment', ADJ = 'aware important popular common difficult expensive likely concerned interested reliant severe serious frequent competitive efficient affordable accessible crowded healthy harmful beneficial dangerous', PRON = 'them us you it him her me these those their his its our',
  uncount = (w) => !!w && UNCOUNT.split(' ').includes(String(w).toLowerCase()), adj = (w) => !!w && (ADJ.split(' ').includes(String(w).toLowerCase()) || /(ed|ing|ous|ful|ive|able|ible|al|ic|ent|ant|ly)$/i.test(w));
function polish(b) {
  const t = one(b.text), term = one(b.term), issues = [];
  if (!t) throw new Error('没内容');
  let better = t;
  const cn = t.match(/[\u4e00-\u9fa5]+/g), n = t.split(/\s+/).length;
  if (cn) issues.push({ bad: cn.slice(0, 3).join(' '), msg: '有中文：先换成英文；换不出的那个词就是缺口', fix: '' });
  for (const [re, fix, msg] of FIX) { const m = new RegExp(re.source, re.flags.replace('g', '')).exec(t); if (!m) continue; issues.push({ bad: m[0], msg, fix: typeof fix === 'function' ? fix(...m) : fix }); better = better.replace(re, fix); }   // 带 g 的 match 拿不到分组
  if (n < 6) issues.push({ bad: `${n} 个词`, msg: '太短：补一个原因或一个例子', fix: '' });
  if (!/[.?!]$/.test(t)) issues.push({ bad: '句末', msg: '补标点', fix: `${t}.` });
  if (/^[a-z]/.test(t)) issues.push({ bad: t.slice(0, 10), msg: '句首大写', fix: t[0].toUpperCase() + t.slice(1) });
  if (term && !part(term).test(t)) issues.push({ bad: term, msg: `没用上 ${term}`, fix: '' });
  better = better.replace(/ {2,}/g, ' ').replace(/\s+([.,!?])/g, '$1').trim();
  better = better.charAt(0).toUpperCase() + better.slice(1);            // 规则里的替换会把句首改成小写，最后统一补回
  if (better && !/[.?!]$/.test(better)) better += '.';
  return { ok: true, issues, better: better === t ? '' : better, words: n };
}

// ---------- speak：口语转写 → 词卡 / 缺口 / 口语卡 / 台账 ----------
function wordNote(tpl, term, x, date) {
  const zh = one(x.zh), said = one(x.said), reg = ['formal', 'neutral', 'colloquial'].includes(x.register) ? x.register : 'neutral';
  return fillTpl(tpl, { term: `term: ${yamlVal(term)}`, priority: 'priority: scene', source: `source: 口语 ${date}`, my_example: `my_example: ${yamlVal(said)}` }, [
    [/^\*\*核心义\*\*[：:]/, `**核心义**：${zh ? `${zh}（口语里想不起，用中文带过）` : ''}`],
    [/^\*\*主例句\*\*[：:]/, `**主例句**：${one(x.sample)}`],
    [/^\*\*语域\*\*[：:]/, `**语域**：${reg}`],
    [/^- 原句 \/ 场景[：:]/, `- 原句 / 场景：${said || '（转写稿里卡住的那句）'}`],
    [/^- 我为什么会搞错[：:]/, `- 我为什么会搞错：${one(x.why) || `想不起 ${term}，只能用「${zh || '…'}」带过去`}`],
  ], term);
}
const gapNote = (term, x, date) => ['---', 'tags: [vocab-gap]', `term: ${yamlVal(term)}`, `date: ${date}`, `zh: ${yamlVal(one(x.zh))}`, '---', '', `# 说不上来：${term}`, '',
  `- 当时想说：**${one(x.zh) || '（空）'}**`, `- 我说出口的：${x.said ? '`' + one(x.said) + '`' : '（只有中文，没说出英文）'}`,
  `- 该用的词：\`${term}\`${x.sample ? ' → `' + one(x.sample) + '`' : ''}`, `- 绕路备用：${one(x.paraphrase) || '（待补）'}`, `- 触发场景：${one(x.prompt) || '（待补）'}`, `- 词卡：[[${term}]]`, ''].join('\n');
function cmdSpeak(o) {
  const date = o.date || day(), b = (() => { try { return JSON.parse(o.in ? read(path.resolve(V, o.in)) : fs.readFileSync(0, 'utf8')); } catch (e) { throw new Error(`诊断 JSON 非法：${e.message}`); } })();
  const gaps = (b.gaps || []).filter((g) => safeTerm(g.en || g.term)), tplFile = d(SUB.tpl, 'word.md');
  if (!has(tplFile)) throw new Error('缺 _系统/templates/word.md');
  const tpl = read(tplFile), made = [], reused = [], carded = [], skipped = [], rated = [];
  for (const g of gaps) {
    const term = safeTerm(g.en || g.term), file = WF(term);
    if (!has(file)) { put(file, wordNote(tpl, term, g, date)); made.push(term); }
    else { reused.push(term); sec(file, '口语卡壳（自动追加）', [`- ${date} · 想说「${one(g.zh) || '…'}」，说成 \`${one(g.said) || '（只有中文）'}\`${g.paraphrase ? `；说不出时用 ${one(g.paraphrase)}` : ''}`]); }
    put(d(SUB.gap, `${term}-缺口.md`), gapNote(term, g, date));
  }
  const live = json('speaking');                                        // 口语卡要 prompt + 真句子，缺一个就不出
  for (const g of gaps) { const term = safeTerm(g.en || g.term); if (!one(g.prompt) || !one(g.sample) || !part(term).test(g.sample)) { skipped.push(term); continue; } if (live.some((c) => c.term === term)) continue; live.push({ term, type: 'speaking', ability: 'speaking', prompt: one(g.prompt), sample: one(g.sample), note: one(g.note) }); carded.push(term); }
  if (carded.length) put(cardFile('speaking'), JSON.stringify({ cards: live }, null, 1) + '\n');
  for (const r of b.ratings || []) { const term = safeTerm(r.term || r.wordId); if (!term || !has(WF(term))) continue; try { record({ wordId: term, rating: r.rating, ability: 'speaking' }); rated.push(`${term}:${r.rating}`); } catch { } }
  const ledger = d(SUB.log, 'speaking', `${date.slice(0, 7)} 口语台账.md`), mark = `<!-- ${h32(date + String(b.label || '') + String(b.transcript || ''))} -->`;
  if (!has(ledger) || !read(ledger).includes(mark)) {
    const L = has(ledger) ? [] : [`# ${date.slice(0, 7)} 口语台账`, '', '> 每次说完追加一块，旧块不改。', ''];
    L.push(`## ${date.slice(5)} · ${String(b.label || '口语转写')}`, '');
    if (b.transcript) L.push('**原话**', '', '```', String(b.transcript).trim(), '```', '');
    if (gaps.length) L.push('**卡壳**', '', '| 想说的 | 该用的词 | 当时说成 |', '| --- | --- | --- |', ...gaps.map((g) => `| ${one(g.zh) || '—'} | [[${g.en || g.term}]] | ${one(g.said) || '—'} |`), '');
    for (const [t, arr, k] of [['语法', b.grammar, 'fix'], ['更好地说', b.upgrades, 'better']]) { if (!Array.isArray(arr) || !arr.length) continue; L.push(`**${t}**`, '', ...arr.map((x) => `- ${one(x.said)} → **${one(x[k])}**${x.type || x.register ? `（${x.type || x.register}）` : ''}${x.note ? ` — ${x.note}` : ''}`), ''); }
    put(ledger, [...L, mark, ''].join('\n') + '\n');
  }
  fs.appendFileSync(d(SUB.log, `speaking-${date.slice(0, 7)}.jsonl`), JSON.stringify({ date, label: b.label || '', gaps, grammar: b.grammar || [], upgrades: b.upgrades || [] }) + '\n', 'utf8');
  console.log([`口语入库 ${date}`, `新建词卡 ${made.join(', ') || '—'}`, `已有词卡 ${reused.join(', ') || '—'}`, `缺口档案 ${gaps.length} 张`, `口语卡   ${carded.join(', ') || '—'}${skipped.length ? `（缺 prompt/sample：${skipped.join(', ')}）` : ''}`, ...(rated.length ? [`评分     ${rated.join(', ')}`] : []), `台账     ${rel(ledger)}`].join('\n'));
}

// ---------- 收件箱：离线补交 ----------
function mergeInbox() {
  const dir = d(SUB.inbox), done = d(SUB.log, 'synced'), files = has(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')) : [];
  let ok = 0, bad = 0;
  for (const f of files) { for (const l of read(path.join(dir, f)).split('\n')) { if (!l.trim()) continue; try { record(JSON.parse(l)); ok++; } catch { bad++; } } fs.mkdirSync(done, { recursive: true }); fs.renameSync(path.join(dir, f), path.join(done, f)); }
  if (files.length) console.log(`  并入 ${ok} 条离线记录${bad ? `，跳过 ${bad}` : ''}`);
}

// ---------- 云端（Supabase · 纯 fetch，不加任何依赖） ----------
const CFG = () => d('_系统/config.json'), TOK = () => d('_系统/logs/.sb-token.json'), IDX = () => d(SUB.log, '.card-index.json');
function cfg() {
  if (!has(CFG())) throw new Error('缺 _系统/config.json（照 config.example.json 填 url / anonKey / email / password）');
  const c = JSON.parse(read(CFG())), miss = ['url', 'anonKey', 'email', 'password'].filter((k) => !c[k]);
  if (miss.length) throw new Error(`config.json 缺 ${miss.join(' / ')}`);
  return c;
}
async function req(url, init, n = 3) {                                // 手机会断网、跨境线路会抖：退避重试 3 次
  for (let i = 0; ; i++) { try { return await fetch(url, init); } catch (e) { if (i >= n - 1) throw e; await new Promise((r) => setTimeout(r, 700 * (i + 1))); } }
}
async function token(c, force) {
  const t = safe(() => JSON.parse(read(TOK())), null);
  if (!force && t && t.access_token && t.exp > Date.now() + 6e4) return t.access_token;
  const base = c.url.replace(/\/$/, ''), r = await req(`${base}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: c.anonKey }, body: JSON.stringify({ email: c.email, password: c.password }) }).catch((e) => { throw new Error(`连不上 ${base}（URL 拼错 / 项目暂停 / 网络不通）：${e.message}`); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`登录失败(${r.status})：${j.error_description || j.msg || j.error || '检查邮箱密码，以及后台 Auth 是否开了 Email 登录'}`);
  put(TOK(), JSON.stringify({ access_token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 })); return j.access_token;
}
async function sb(c, p, init = {}, retried) {
  const t = await token(c), r = await req(`${c.url.replace(/\/$/, '')}/rest/v1/${p}`, Object.assign({}, init, { headers: Object.assign({ apikey: c.anonKey, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, init.headers || {}) })), txt = await r.text(), j = safe(() => (txt ? JSON.parse(txt) : null), txt);
  if (r.status === 401 && !retried) { await token(c, true); return sb(c, p, init, true); }   // token 过期就换一张再来一次
  if (!r.ok) throw new Error(`Supabase ${r.status}：${typeof j === 'string' ? j.slice(0, 160) : (j && (j.message || j.hint || j.details)) || ''}`);
  return j;
}
const chunk = (a, n) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const rowOf = (r, device) => ({ ts: new Date(String(r.ts).length <= 16 ? `${r.ts}:00` : r.ts).toISOString(), device, card_id: r.cardId || null, term: r.term || r.wordId || null, ability: r.ability || 'reading', rating: r.rating, level: Number(r.level || 0), streak: Number(r.streak || 0), due: r.due || null, src: r.from || null, dedupe: `${r.ts}|${r.cardId || r.term || r.wordId || ''}|${r.ability || 'reading'}` });
/** 上行一行索引 = 读一次 md 拿全；2615 张卡的索引按 state 指纹缓存，没改卡就不重读 */
const cardRow = ([term, l, sk, du]) => { const o = doc(term); return { term, zh: o.zh, senses: sensesOfZh(o.zh), sample: o.sample, links: o.rel, cluster: o.cluster, level: l, streak: sk, due: du || null, updated_at: new Date().toISOString() }; };
function cardRows(st, fresh) {
  const key = `${st.n}|${st.newest}`, hit = fresh ? null : safe(() => JSON.parse(read(IDX())), null);
  if (hit && hit.key === key && hit.rows.length === st.words.length) return hit.rows;
  const rows = st.words.map(cardRow); put(IDX(), JSON.stringify({ key, rows })); return rows;
}
/** sync：日志上行（幂等）+ 词卡索引上行 + 手机待合并队列下行。md 一个字节都不动，除非合并 pending 时该写。 */
async function cmdSync(o) {
  if (o.selftest) {
    const t0 = Date.now(), revs = scanLogs().rows, st = state(), rows = cardRows(st, o.fresh), wz = rows.filter((r) => r.zh), say = (s) => console.log(s);
    say([`自检（不连网 · ${Date.now() - t0}ms）`, `  日志   ${revs.length} 行`, `  词卡   ${st.words.length} 张，有释义 ${wz.length} 张（没释义的不上行）`, `  例句   ${rows.filter((r) => r.sample).length} 张 · 关系词 ${rows.filter((r) => r.links.length).length} 张 · 多义项 ${rows.filter((r) => r.senses.length > 1).length} 张`, `  索引   ${o.fresh ? '强制重扫' : 'logs/.card-index.json 缓存（--fresh 重扫）'}`, `  样例   ${JSON.stringify(wz.find((r) => r.links.length) || wz[0] || {}).slice(0, 260)}`].join('\n'));
    return { selftest: true, reviews: revs.length, cards: wz.length };
  }
  const c = cfg(), device = String(o.device || 'local'), st = state(), say = (s) => console.log(s);
  say(`→ ${c.url}  ·  device=${device}${o.dryRun ? '  (dry-run 不写)' : ''}`);
  if (o.dryRun) { say(`  日志 ${scanLogs().rows.length} 行 · 词卡 ${st.words.length} 张 · 待合并 ${(await sb(c, 'vocab_pending?merged_at=is.null&select=id&limit=500')).length} 条`); return { dryRun: true }; }
  const revs = scanLogs().rows;
  for (const b of chunk(revs, 200)) await sb(c, 'vocab_reviews?on_conflict=uid,dedupe', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(b.map((r) => rowOf(r, device))) });
  say(`  日志 ↑ ${revs.length} 行（已存在的自动跳过）`);
  const rows = cardRows(st).filter((r) => r.zh);
  for (const b of chunk(rows, 200)) await sb(c, 'vocab_cards?on_conflict=uid,term', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(b) });
  say(`  词卡 ↑ ${rows.length} 张（没写核心义的 ${st.words.length - rows.length} 张跳过）`);
  const pend = await sb(c, 'vocab_pending?merged_at=is.null&order=created_at.asc&limit=300'), okIds = [];
  let merged = 0, bad = 0;
  for (const row of pend) { const items = (row.payload && row.payload.batch) || (row.payload ? [row.payload] : []); try { for (const it of items) record(it); okIds.push(row.id); merged += items.length; } catch (e) { bad++; console.warn(`  ⚠ pending#${row.id} 合并失败：${e.message}`); } }
  if (okIds.length) await sb(c, `vocab_pending?id=in.(${okIds.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ merged_at: new Date().toISOString() }) });
  say(`  待合并 ↓ ${pend.length} 条 → 写回本地 ${merged} 次评分${bad ? `（失败 ${bad}）` : ''}`);
  if (!o.noPublish) { try { await cmdPublish({ limit: o.limit, device }); } catch (e) { say(`  ⚠ 队列快照没发上去：${e.message}`); } }
  say('✓ 同步完成。md 只在合并 pending 时被追加，其它一律没动。');
  return { pushed: revs.length, cards: rows.length, pending: pend.length, merged };
}

// ---------- serve ----------
const lanUrl = (port) => {                                                                    // 代理的 TUN 网卡（198.18/15）会被当成局域网，手机连不上，必须排掉
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) ips.push(a.address);
  const real = ips.find((ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip)) || ips.find((ip) => !/^(198\.1[89]\.|169\.254\.)/.test(ip));
  return `http://${real || 'localhost'}:${port}`;
};
function cmdServe(o) {
  const port = Number(o.port || 8787), limit = Number(o.limit || 40), APP = d(SUB.app);
  const TOKEN = o.noToken ? '' : one(o.token !== undefined && o.token !== true ? o.token : safe(() => JSON.parse(read(CFG())).serveToken, ''));   // --no-token 或 --token= 关闭；--token=xxx 覆盖
  const qs = TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : '';
  try { cmdMine({ quiet: true }); } catch (e) { console.warn(`  ⚠ 抽卡跳过：${e.message}`); }
  try { mergeInbox(); } catch (e) { console.warn(`  ⚠ 并入跳过：${e.message}`); }
  state();
  if (!o.noPublish && has(CFG())) safe(() => cmdPublish({ limit }).then((r) => console.log(`  快照   ${r.cards} 张已上云（手机外网可练）`)).catch((e) => console.warn(`  ⚠ 队列快照没发上去：${e.message}`)), null);
  const send = (res, code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); }, out = (res, code, obj) => send(res, code, JSON.stringify(obj));
  const bodyIn = (req, cb) => { let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 2e5) req.destroy(); }); req.on('end', () => cb(safe(() => JSON.parse(raw || '{}'), null))); };
  const guard = (fn) => (b, res) => { try { return out(res, 200, fn(b)); } catch (e) { return out(res, 400, { ok: false, error: e.message }); } };
  const POST = {
    '/api/review': (b, res) => {
      const items = Array.isArray(b.batch) ? b.batch : [b], done = [], fail = [];
      for (const it of items) { try { done.push(record(it)); } catch (e) { fail.push(e.message); } }
      if (done.length) console.log(`✓ ${done.length} 条${fail.length ? `（失败 ${fail.length}）` : ''}`);
      return out(res, done.length ? 200 : 400, { ok: done.length > 0, n: done.length, records: done, fail });
    },
    '/api/add': guard((b) => Object.assign({ ok: true }, addWord(b))), '/api/sentence': guard((b) => collect(Object.assign({ ability: 'writing' }, b))), '/api/collect': guard(collect), '/api/polish': guard(polish),
    '/api/draft': (b, res) => {
      const text = String((b || {}).text || '').trim();
      if (!text) return out(res, 400, { ok: false, error: '没有内容' });
      const name = `口语-${day()} ${clock().replace(':', '')}.md`;
      put(d(SUB.inbox, name), `---\ntags: [speaking-draft]\ndate: ${day()}\n---\n\n${text}\n`); return out(res, 200, { ok: true, file: `_系统/inbox/${name}` });
    },
  };
  http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    try {
      if (p.startsWith('/api/') && TOKEN && url.searchParams.get('token') !== TOKEN && req.headers['x-vocab-token'] !== TOKEN) return out(res, 401, { ok: false, error: '缺令牌：地址后面要带 ?token=…（见启动时打印的链接）' });
      if (p === '/api/queue') { const ability = url.searchParams.get('ability') || 'reading'; if (!KINDS.includes(ability)) return out(res, 400, { ok: false, error: 'ability 不合法' }); return out(res, 200, { ok: true, ability, net: lanUrl(port), done: todayCount(ability), queue: buildQueue(ability, limit, Number(R.newSplit[ability] || R.newCap)) }); }
      if (p === '/api/gaps') { const list = [...gapIndex()].map(([term, g]) => ({ term, zh: g.zh, date: g.date })).sort((a, b) => b.date.localeCompare(a.date)); return out(res, 200, { ok: true, total: list.length, net: lanUrl(port), gaps: list.slice(0, 80) }); }
      if (POST[p] && req.method === 'POST') return bodyIn(req, (b) => (b ? POST[p](b, res) : out(res, 400, { ok: false, error: 'JSON 非法' })));
      const file = path.join(APP, path.normalize(p === '/' ? 'index.html' : p.replace(/^\/+/, '')));
      if (!file.startsWith(APP)) return send(res, 403, 'forbidden', 'text/plain; charset=utf-8');
      if (!has(file) || !fs.statSync(file).isFile()) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
      return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || 'application/octet-stream');
    } catch (e) { return out(res, 500, { ok: false, error: e.message }); }
  }).listen(port, o.local ? '127.0.0.1' : '0.0.0.0', () => {
    console.log(['════════════════════════════════', ` 电脑   http://localhost:${port}${qs}`, ` 手机   ${lanUrl(port)}${qs}   （同一个 wifi 直接输这个）`, TOKEN ? ' 令牌   已开启（config.serveToken；公共 wifi 下也别随便给链接）' : ' 令牌   未设（任何同网设备都能读写，公共 wifi 建议在 config.json 填 serveToken）', ` 卡片   ${KINDS.map((k) => `${k} ${k === 'writing' ? writingCards().length : stock(k).length}`).join(' · ')}`, ` 缺口   ${gapIndex().size} 个说不出来的词`, '════════════════════════════════'].join('\n'));
    if (o.open) require('child_process').spawn('cmd', ['/c', 'start', '', `http://localhost:${port}${qs}`], { stdio: 'ignore' });
  });
}

/** publish：把今天四类队列打包成快照推上云。buildQueue 只在电脑上跑，手机读这份练。 */
async function cmdPublish(o) {
  const c = cfg(), d0 = day(), payload = {};
  // 两趟：先问各能力「今天想要多少新词」，再按全局总量 9 分配，最后按分配额真排。
  // 复习占位多的能力自动少拿（want 已扣掉 limit-revN），复习少的自动多拿 —— 熟词一休眠就让位给新词。
  const lim = (k) => Number(o.limit || LIMIT0[k] || 40);
  const want = {};
  for (const k of KINDS) want[k] = buildQueue(k, lim(k), 'probe').newN;
  const quota = allocNew(want, R.newTotal);
  for (const k of KINDS) payload[k] = buildQueue(k, lim(k), quota[k]);
  payload.quota = { want, given: quota, total: R.newTotal };   // 落在快照里，手机上也能看出今天新词是怎么分的
  payload.built_at = new Date().toISOString(); payload.device = String(o.device || 'local');
  const n = KINDS.reduce((a, k) => a + payload[k].length, 0), kb = (JSON.stringify(payload).length / 1024).toFixed(0);
  const line = `${d0} · ${KINDS.map((k) => `${k} ${payload[k].length}`).join(' · ')}（共 ${n} 张 ${kb}KB）`;
  if (o.dump) { put(d('_系统', 'tmp', 'queue-dump.json'), JSON.stringify(payload, null, 1)); console.log('  dump → _系统/tmp/queue-dump.json'); }
  if (o.dryRun) { console.log(`  dry-run ${line}`); return { dryRun: n }; }
  await sb(c, 'vocab_queue?on_conflict=uid,day', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify([{ day: d0, payload, updated_at: new Date().toISOString() }]) });   // updated_at 有 default now()，但冲突更新时不会自动刷新，得显式带上
  console.log(`  ✓ 队列快照已上云：${line}`);
  return { day: d0, cards: n };
}

// ---------- 入口 ----------
const CMDS = { mine: cmdMine, serve: cmdServe, speak: cmdSpeak, sync: cmdSync, publish: cmdPublish, add: cmdAdd, ex: cmdEx, backup: cmdBackup };
function main(argv) {
  const [cmd, ...rest] = argv;
  if (!CMDS[cmd]) { console.log(['用法: node vocab.js <mine|serve|speak|sync|publish|add|ex|backup>', '  mine                      错题 / 关系词 → 卡片', '  serve  --port 8787 --local --open --no-token     每科上限读 LIMIT0（reading 55 / listening 15 / writing 8 / speaking 5，约 83 张）', '  sync   --device 笔记本 --dry-run --fresh      本地 ⇄ Supabase（日志上行 / 待合并下行 / 顺带发布队列）', '  publish --limit 83 --dry-run                 只把今日队列快照推上云（手机外网练）', '  add    --file 清单.json --dry-run --update    批量加词：term/zh/exams/priority/distractors/example', '  ex     --file 例句.json --dry-run --force     只写主例句 + 译文：term/en/zh', '  backup --keep 3                              快照 词汇/ + cards/ + logs/ 到 _系统/backup/', '  speak  --in 诊断.json  --date 2026-12-05'].join('\n')); process.exit(1); }
  const o = args(rest);
  if (o.vault) V = path.resolve(String(o.vault));
  const cf = safe(() => JSON.parse(read(d('_系统/config.json'))), {});
  Object.assign(SUB, cf.dirs || {}); Object.assign(R, cf.rules || {});
  if (cf.rules && cf.rules.newSplit) R.newSplit = Object.assign({}, NEW_SPLIT0, cf.rules.newSplit);   // 只改一科时别把其余科归零
  const fail = (e) => { console.error(`✗ ${e.message}`); process.exit(1); };
  try { const r = CMDS[cmd](o); if (r && typeof r.then === 'function') r.catch(fail); } catch (e) { fail(e); }
}
if (require.main === module) main(process.argv.slice(2));
else module.exports = (cmd, argv = []) => main([cmd, ...argv, ...process.argv.slice(2)]);
