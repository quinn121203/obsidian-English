/**
 * sents.js —— 从有道批量拉例句，按「句内命中词库词数」筛难度
 *
 *   node scripts/sents.js --n 60 --dry-run      抽样试水，只出报告不写卡
 *   node scripts/sents.js --terms a,b,c          指定词
 *   node scripts/sents.js --file 清单.json        指定清单 [{term}]
 *
 * 产出：
 *   _系统/tmp/sents-report.md      人看的报告
 *   _系统/tmp/sents-pick.json      喂给 vocab.js ex 的清单 [{term,en,zh}]
 *   _系统/tmp/yd-cache/<term>.json 原始候选缓存（重跑不重复请求）
 */
const fs = require('fs');
const path = require('path');

const D = (p) => path.join(__dirname, '..', '..', p);
const DIR = D('词汇/词卡');
const TMP = D('_系统/tmp');
const CACHE = path.join(TMP, 'yd-cache');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const has = (k) => process.argv.includes('--' + k);

/* ---------- 词库索引 ---------- */
const terms = new Set(fs.readdirSync(DIR).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '').toLowerCase()));

const IRR = {
  bore: 'bear', borne: 'bear', lit: 'light', met: 'meet', stuck: 'stick', wore: 'wear', worn: 'wear',
  rode: 'ride', ridden: 'ride', drove: 'drive', driven: 'drive', tipped: 'tip', rose: 'rise', risen: 'rise',
  fell: 'fall', fallen: 'fall', grew: 'grow', grown: 'grow', drew: 'draw', drawn: 'draw', blew: 'blow', blown: 'blow',
  threw: 'throw', thrown: 'throw', knew: 'know', known: 'know', led: 'lead', fed: 'feed', held: 'hold', made: 'make',
  paid: 'pay', said: 'say', took: 'take', taken: 'take', gave: 'give', given: 'give', saw: 'see', seen: 'see',
  went: 'go', gone: 'go', came: 'come', got: 'get', gotten: 'get', found: 'find', thought: 'think', brought: 'bring',
  bought: 'buy', caught: 'catch', taught: 'teach', fought: 'fight', sought: 'seek', spent: 'spend', built: 'build',
  sent: 'send', lost: 'lose', left: 'leave', kept: 'keep', slept: 'sleep', felt: 'feel', dealt: 'deal', meant: 'mean',
  stood: 'stand', understood: 'understand', spoke: 'speak', spoken: 'speak', broke: 'break', broken: 'break',
  chose: 'choose', chosen: 'choose', froze: 'freeze', frozen: 'freeze', stole: 'steal', stolen: 'steal',
  began: 'begin', begun: 'begin', drank: 'drink', drunk: 'drink', sang: 'sing', sung: 'sing', swam: 'swim', swum: 'swim',
  ran: 'run', shot: 'shoot', struck: 'strike', swept: 'sweep', wept: 'weep', crept: 'creep', dealt: 'deal',
  hung: 'hang', dug: 'dig', won: 'win', sat: 'sit', set: 'set', spread: 'spread', cost: 'cost', hurt: 'hurt',
  put: 'put', cut: 'cut', shut: 'shut', let: 'let', hit: 'hit', read: 'read', beat: 'beat', beaten: 'beat',
};

function lemmas(tok) {
  const t = String(tok).toLowerCase().replace(/[^a-z'-]/g, '');
  if (!t) return [];
  const out = new Set([t]);
  if (IRR[t]) out.add(IRR[t]);
  if (t.endsWith('ies') && t.length > 4) out.add(t.slice(0, -3) + 'y');
  if (t.endsWith('es')) out.add(t.slice(0, -2));
  if (t.endsWith('s') && !t.endsWith('ss')) out.add(t.slice(0, -1));
  if (t.endsWith('ed')) { out.add(t.slice(0, -2)); out.add(t.slice(0, -1)); if (t.length > 4 && t[t.length - 3] === t[t.length - 4]) out.add(t.slice(0, -3)); }
  if (t.endsWith('ing') && t.length > 4) { out.add(t.slice(0, -3)); out.add(t.slice(0, -3) + 'e'); if (t[t.length - 4] === t[t.length - 5]) out.add(t.slice(0, -4)); }
  if (t.endsWith('ly')) out.add(t.slice(0, -2));
  if (t.endsWith('er')) out.add(t.slice(0, -2));
  if (t.endsWith('est')) out.add(t.slice(0, -3));
  if (t.endsWith('ally')) out.add(t.slice(0, -4));
  return [...out];
}

/** 难度 = 句中除目标词外，还含几个词库里的词（去重） */
function difficulty(sentence, term) {
  const toks = sentence.split(/\s+/);
  const mine = new Set(lemmas(term));
  const hit = new Set();
  for (const raw of toks) {
    const ls = lemmas(raw);
    const isTarget = ls.some((x) => mine.has(x));
    if (isTarget) continue;
    for (const l of ls) if (terms.has(l)) { hit.add(l); break; }
  }
  return hit.size;
}

const wordsIn = (s) => s.split(/\s+/).filter((x) => /[a-zA-Z]/.test(x)).length;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const part = (t) => new RegExp(`\\b${esc(t)}(?:s|es|ed|d|ing|ly|er|est)?\\b`, 'i');
const hasPlaceholder = (s) => /\b(sth|sb|somebody|something|one's|sb's)\.?\b/i.test(s) || /\.\.\.|…/.test(s);
const hasCJK = (s) => /[\u4e00-\u9fa5]/.test(s);
const clean = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();

/* ---------- 拉有道 ---------- */
async function fetchYoudao(term) {
  const cf = path.join(CACHE, term + '.json');
  if (fs.existsSync(cf)) {
    const v = JSON.parse(fs.readFileSync(cf, 'utf8'));
    if (v && !Array.isArray(v) && Array.isArray(v.sents)) return v;   // 旧格式（纯数组，无 senses）作废重拉
  }
  const url = 'https://dict.youdao.com/jsonapi?q=' + encodeURIComponent(term);
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  const out = [];
  // ec：每个 trs 元素是一段「词性. 释义」，用来判断卡片首段属于哪个词性
  const senses = [];
  for (const t of ((j.ec && j.ec.word && j.ec.word[0] && j.ec.word[0].trs) || [])) {
    for (const tr of (t.tr || [])) for (const it of ((tr.l && tr.l.i) || [])) {
      const m = /^\s*([a-z]+)\.\s*(.*)$/s.exec(String(it));
      if (m) senses.push({ pos: m[1].toLowerCase(), zh: m[2] });
    }
  }
  // 柯林斯：词典编者写的整句，带译文、几乎无专名 —— 质量最稳的一档
  // tran 里带英英释义 + 末尾中文（"... it soaks it up or takes it in. 吸收 (液体、气体等)"），
  // 这段中文能跟卡片核心义做比对，用来判断例句属于哪个义项
  const ce = (j.collins && j.collins.collins_entries) || [];
  for (const c of ce) for (const e of (c.entries && c.entries.entry) || []) for (const t of (e.tran_entry || [])) {
    const ss = (t.exam_sents && t.exam_sents.sent) || [];
    const tm = /([\u4e00-\u9fa5][\u4e00-\u9fa5，、；;（）()\s]*)$/.exec(String(t.tran || ''));
    const senseZh = tm ? tm[1].trim() : '';
    for (const s of ss) if (s.eng_sent) out.push({ src: '柯林斯', en: clean(s.eng_sent), zh: clean(s.chn_sent), who: (t.pos_entry && t.pos_entry.pos) || '', senseZh });
  }
  // 有道双语
  const b = j.blng_sents_part && j.blng_sents_part['sentence-pair'];
  if (Array.isArray(b)) for (const x of b) out.push({ src: '词典', en: clean(x.sentence), zh: clean(x['sentence-translation']), html: x['sentence-eng'] || '' });
  // 权威（FORBES / UNESCO / CNN 等，无译文）
  const a = j.auth_sents_part && j.auth_sents_part.sent;
  if (Array.isArray(a)) for (const x of a) out.push({ src: '权威', en: clean(x.foreign || x.speech), zh: '', html: x.foreign || '', who: clean(x.source || '') });
  // 媒体（VOA 等，句子在 eng 字段，无译文）
  const m = j.media_sents_part && j.media_sents_part.sent;
  if (Array.isArray(m)) for (const x of m) {
    const sn = (x.snippets && x.snippets.snippet && x.snippets.snippet[0]) || {};
    out.push({ src: '媒体', en: clean(x.eng), zh: '', who: clean(sn.source || '') });
  }
  fs.mkdirSync(CACHE, { recursive: true });
  const payload = { sents: out, senses };
  fs.writeFileSync(cf, JSON.stringify(payload, null, 1));
  return payload;
}

/* ---------- 选句打分 ---------- */
// 来源权重：柯林斯是词典编者写的整句，带译文、专名最少，最像词卡该有的样子
const SRC_BONUS = { 柯林斯: 32, 词典: 18, 权威: 0, 媒体: -8 };

const STOP_CAP = /^(The|A|An|And|But|Or|So|Yet|If|When|While|After|Before|Because|Although|Though|However|This|That|These|Those|It|He|She|They|We|You|In|On|At|For|With|From|To|Of|As|By|There|What|How|Why|Where|Who|Many|Most|Some|All|Each|Every|No|Not|Now|Then|Today|Recent|Scientists|Researchers|Experts|People|Studies|Research)$/;
const FRAG_HEAD = /^(So|But|And|Yet|Or|Also|Then|Thus|Hence|Moreover|Furthermore|Instead|However|Meanwhile|Therefore)[,;]/;

/** 汉字 2-gram，用来量「这段中文说的是不是同一个义项」 */
function bigrams(s) {
  const t = String(s || '').replace(/[^\u4e00-\u9fa5]/g, '');
  const out = new Set();
  for (let i = 0; i + 1 < t.length; i++) out.add(t.slice(i, i + 2));
  return out;
}
/** 例句所属义项的中文 vs 卡片核心义的重合度（2-gram 交集数） */
function senseMatch(core, c) {
  if (!core || !c.senseZh) return 0;
  const A = bigrams(core), B = bigrams(c.senseZh);
  let n = 0;
  for (const g of B) if (A.has(g)) n++;
  return n;
}

/** 词性归成大类，柯林斯的 V-T / N-COUNT 与有道 ec 的 v. / n. 才能对得上 */
function posClass(p) {
  const t = String(p || '').toUpperCase().trim();
  if (!t) return '';
  if (/^V(T|I)?(\/|$|-)/.test(t)) return 'v';
  if (/^N(-|$)/.test(t)) return 'n';
  if (/^ADJ/.test(t)) return 'adj';
  if (/^ADV/.test(t)) return 'adv';
  if (/^(PHRASE|CONJ|PREP|PRON|QUANT|NUM|MODAL|EXCLAM|DET|PREFIX|SUFFIX)/.test(t)) return 'other';
  return '';
}
function posOfEc(p) {
  const t = String(p || '').toLowerCase();
  if (t === 'vt' || t === 'vi' || t === 'v') return 'v';
  if (t === 'n' || t === 'u' || t === 'c') return 'n';
  if (t === 'a' || t === 'adj') return 'adj';
  if (t === 'ad' || t === 'adv') return 'adv';
  return 'other';
}

/** 卡片首段义项落在哪个词性 —— 拿首段跟 ec 各词性的释义比中文义项词。
 *  判词性用「单字重合」而非 2-gram：中文义项的词根是单字（「转向」「转换」共享「转」），
 *  2-gram 在近义词上会平局，进而错判成先出现的那个词性（switch 曾被判成 n）。 */
function mainPos(core, senses) {
  if (!core || !senses || !senses.length) return '';
  const A = new Set(String(core).replace(/[^\u4e00-\u9fa5]/g, '').split('').filter(Boolean));
  const AB = bigrams(core);
  let best = '', bs = -1, bb = -1;
  for (const s of senses) {
    const C = String(s.zh || '').replace(/[^\u4e00-\u9fa5]/g, '');
    let n = 0;
    for (const ch of new Set(C.split(''))) if (A.has(ch)) n++;
    let b = 0;
    for (const g of bigrams(s.zh)) if (AB.has(g)) b++;
    if (n > bs || (n === bs && b > bb)) { bs = n; bb = b; best = posOfEc(s.pos); }
  }
  return bs > 0 ? best : '';
}

/** 句中非句首大写词数 ≈ 专名密度。专名一多，句子脱离原文就读不懂，不适合当例句 */
function properNouns(en) {
  const toks = en.split(/\s+/);
  let n = 0;
  for (let i = 1; i < toks.length; i++) {
    const t = toks[i].replace(/[^A-Za-z.]/g, '');
    if (!t || !/^[A-Z]/.test(t)) continue;
    if (t === 'I' || STOP_CAP.test(t.replace(/\.$/, ''))) continue;
    n++;
  }
  return n;
}

/** 词典/权威源没有词性字段，只能从上下文认：目标词前是冠词或形容词 → 名词用法。
 *  `He flicked a switch` 的 switch 前面是 a，就是名词，不能配「转换，改变」这个动词义。 */
const DET = /^(a|an|the|this|that|these|those|my|his|her|its|our|their|your|no|some|any|each|every|another)$/i;
const ADJ_END = /(less|ous|ive|al|ful|ic|ary|ent|ant|able|ible)$/i;
function guessPos(en, term) {
  const toks = en.split(/\s+/);
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i].replace(/[^A-Za-z]/g, '');
    if (!w || !part(term).test(w)) continue;
    const prev = (toks[i - 1] || '').replace(/[^A-Za-z]/g, '');
    if (DET.test(prev) || ADJ_END.test(prev)) return 'n';
    return '';
  }
  return '';
}

function score(c, term, core, mp) {
  const en = c.en;
  if (!en) return { reason: '空句' };
  if (hasCJK(en)) return { reason: '含中文' };
  if (hasPlaceholder(en)) return { reason: '占位符/省略号' };
  if (!part(term).test(en)) return { reason: '无目标词' };
  const n = wordsIn(en);
  if (n < 6) return { reason: '太短' };
  if (n > 42 || en.length > 240) return { reason: '太长' };

  const d = difficulty(en, term);
  let s = 100 + (SRC_BONUS[c.src] || 0);
  // 义项吻合是最高权重：例句用的是别的义项，等于教错（abandon → with reckless abandon「放纵」）
  // 但 2-gram 对近义词失明（「转向」vs「转换」无交集），所以 sm=0 只轻罚，不足以一棍子打死
  const sm = senseMatch(core, c);
  if (c.senseZh) s += sm === 0 ? -12 : Math.min(46, 18 + sm * 9);
  // 词性对不上同样是错义项：switch 的卡首义是「转换，改变」(v.)，就不能选「按下开关」(n.)
  const pc = posClass(c.who) || guessPos(en, term);
  if (mp && pc && pc !== 'other' && pc !== mp) s -= 26;
  else if (mp && pc === 'other') s -= 6;
  if (d === 1) s += 40; else if (d === 2) s += 32; else if (d === 0) s += 5; else s += Math.max(0, 20 - (d - 3) * 7);
  const dev = Math.abs(n - 17);
  s += Math.max(-20, 16 - dev * 1.5);
  if (c.zh) s += 8;
  const pn = properNouns(en);
  s -= Math.min(3, pn) * 6;
  if (pn > 3) s -= 10;
  if (FRAG_HEAD.test(en)) s -= 8;
  return { ...c, diff: d, words: n, pn, sm, pc, score: s };
}

/** 卡片核心义的首段（`/` 之前）= 主义项，用来跟例句义项比对 */
function coreOf(term) {
  const f = path.join(DIR, term + '.md');
  if (!fs.existsSync(f)) return '';
  const m = /\*\*核心义\*\*[：:][ \t]*(.*)/.exec(fs.readFileSync(f, 'utf8'));
  return m ? String(m[1]).split('/')[0].trim() : '';
}

/* ---------- 供 senses.js 复用 ---------- */
module.exports = { fetchYoudao, score, senseMatch, bigrams, posClass, posOfEc, mainPos, guessPos, difficulty, part, coreOf, terms, CACHE, TMP, DIR };

/* ---------- 主流程 ---------- */
if (require.main === module) (async () => {
  const N = Number(arg('n', 60));
  let list = [];
  if (arg('terms')) list = String(arg('terms')).split(',').map((x) => x.trim()).filter(Boolean);
  else if (arg('file')) list = JSON.parse(fs.readFileSync(path.resolve(arg('file')), 'utf8')).map((x) => x.term);
  else {
    // 分层抽样：core 30 / exam 20 / scene 10（都取无例句的）
    const pool = { core: [], exam: [], scene: [] };
    for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.md'))) {
      const t = fs.readFileSync(path.join(DIR, f), 'utf8');
      if (/\*\*主例句\*\*[：:][ \t]*\S/.test(t)) continue;
      const m = /^priority:[ \t]*(.*)$/m.exec(t);
      const p = (m ? m[1].trim() : 'exam') || 'exam';
      if (pool[p]) pool[p].push(f.replace(/\.md$/, ''));
    }
    for (const [p, q] of Object.entries(pool)) q.sort();
    const want = { core: Math.round(N * 0.5), exam: Math.round(N * 1 / 3), scene: N - Math.round(N * 0.5) - Math.round(N * 1 / 3) };
    // 等距抽样，避免全挤在字母表开头
    const pick = (arr, k) => { const step = arr.length / k, out = []; for (let i = 0; i < k && Math.floor(i * step) < arr.length; i++) out.push(arr[Math.floor(i * step)]); return out; };
    for (const p of Object.keys(want)) list.push(...pick(pool[p], want[p]));
    console.log(`抽样：core ${want.core} / exam ${want.exam} / scene ${want.scene}（池 core ${pool.core.length} exam ${pool.exam.length} scene ${pool.scene.length}）`);
  }

  list = [...new Set(list)].slice(0, N);
  const rows = [];
  const reasons = {};
  let i = 0;
  for (const term of list) {
    i++;
    let pack = { sents: [], senses: [] };
    try { pack = await fetchYoudao(term); } catch (e) { rows.push({ term, err: e.message, cands: 0, why: [] }); process.stdout.write(`\r${i}/${list.length} ${term} 拉取失败  `); continue; }
    const cands = pack.sents || [];
    const core = coreOf(term);
    const mp = mainPos(core, pack.senses);
    // 单张卡出错（正则 / 脏数据）不该让整轮 1700 个词的拉取全废：记下来跳过，下轮再看
    let all = [];
    try { all = cands.map((c) => score(c, term, core, mp)); }
    catch (e) { rows.push({ term, err: '打分异常 ' + e.message, cands: cands.length, why: [] }); process.stdout.write(`\r${i}/${list.length} ${term} 打分异常   `); continue; }
    const ok = all.filter((x) => x.score != null).sort((a, b) => b.score - a.score);
    const why = [...new Set(all.filter((x) => x.score == null).map((x) => x.reason))];
    for (const w of why) reasons[w] = (reasons[w] || 0) + 1;
    rows.push({ term, core, mp, cands: cands.length, ok: ok.length, best: ok[0] || null, all: ok.slice(0, 3), why });
    process.stdout.write(`\r${i}/${list.length} ${term} 候选 ${cands.length} 合格 ${ok.length}   `);
    if (i < list.length) await new Promise((r) => setTimeout(r, 180));
  }
  console.log('');

  /* 汇总 */
  const picked = rows.filter((r) => r.best);
  const none = rows.filter((r) => !r.best);
  const dist = {};
  for (const r of picked) dist[r.best.diff] = (dist[r.best.diff] || 0) + 1;

  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'sents-pick.json'), JSON.stringify(picked.map((r) => ({ term: r.term, en: r.best.en, zh: r.best.zh, core: r.core, mp: r.mp, pc: r.best.pc || '', senseZh: r.best.senseZh || '', sm: r.best.sm || 0, src: r.best.src })), null, 1) + '\n');

  const md = [];
  md.push('# 例句试水报告（有道拉取）\n');
  md.push(`抽样 ${list.length} 张 · 有合格句 ${picked.length} · 无合格句 ${none.length}`);
  md.push(`难度分布：${Object.keys(dist).sort().map((k) => `${k} 个词库词 → ${dist[k]} 张`).join(' · ')}`);
  md.push(`来源：${(() => { const s = {}; for (const r of picked) s[r.best.src] = (s[r.best.src] || 0) + 1; return Object.entries(s).map(([k, v]) => k + ' ' + v).join(' · '); })()}`);
  md.push(`每词候选：${(() => { const a = rows.filter((r) => r.cands).map((r) => r.cands); return a.length ? `中位 ${a.sort((x, y) => x - y)[Math.floor(a.length / 2)]} 条` : '—'; })()}`);
  if (Object.keys(reasons).length) md.push(`不过筛原因（词数）：${Object.entries(reasons).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  md.push('');
  md.push('| 词 | 核心义 | 词性 | 义项 | 难度 | 词数 | 专名 | 来源 | 例句 | 译文 |');
  md.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of picked) {
    const b = r.best;
    const sense = b.sm > 0 ? '✓' + b.sm : b.senseZh ? '⚠疑偏差' : '—';
    md.push(`| ${r.term} | ${(r.core || '').slice(0, 20)} | ${r.mp || '?'} | ${sense} | ${b.diff} | ${b.words} | ${b.pn} | ${b.src}${b.who ? '·' + b.who.slice(0, 12) : ''} | ${b.en.replace(/\|/g, '\\|')} | ${(b.zh || '—').replace(/\|/g, '\\|')} |`);
  }
  if (none.length) {
    md.push('\n## 无合格句\n');
    for (const r of none) md.push(`- ${r.term}：${r.err ? '拉取失败 ' + r.err : `候选 ${r.cands} 条，全未过筛（${r.why.join('、') || '—'}）`}`);
  }
  md.push('\n## 备选句（每词第 2-3 名，换句时用）\n');
  for (const r of picked) {
    const alt = r.all.slice(1);
    if (!alt.length) continue;
    md.push(`**${r.term}**`);
    for (const a of alt) md.push(`- [义${a.sm}/难${a.diff}/${a.words}w/专名${a.pn}/${a.src}] ${a.en}${a.zh ? ' —— ' + a.zh : ''}`);
  }
  fs.writeFileSync(path.join(TMP, 'sents-report.md'), md.join('\n') + '\n');

  console.log(`有合格句 ${picked.length}/${list.length} · 难度分布 ${JSON.stringify(dist)}`);
  console.log('报告 _系统/tmp/sents-report.md · 清单 _系统/tmp/sents-pick.json');
  if (has('dry-run')) console.log('（--dry-run：未写入任何词卡）');
})();
