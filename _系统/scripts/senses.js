/**
 * senses.js —— 义项表：一句一义项，一义项一题
 *
 *   node scripts/senses.js --n 20        抽样看效果，只出报告
 *   node scripts/senses.js --terms account,accord
 *   node scripts/senses.js --all         全量（依赖 yd-cache，首次要拉 3000 词）
 *
 * 数据来源的关键发现：**柯林斯每条例句都自带义项标注**（senseZh）和词性（N-COUNT / V-T / ADJ…）。
 *   账户：Some banks make it difficult to open an account.
 *   客户：All three Internet agencies boast they've won major accounts.
 * 所以义项表不需要从「核心义」那行字符串反拆，也不需要写匹配算法——一句就是一个义项，
 * 自带语境、译文、词性、常用度（柯林斯给的顺序就是常用度）。
 *
 * 这同时解决了之前三个病：
 *   ① 卡片「核心义」缺常用义（account 缺「账户」）——柯林斯句里有；
 *   ② 近义义项互为选项两个都对（absent 的缺席/缺乏/心不在焉）——同一 senseZh 只留一组；
 *   ③ 义项没有词性，题面分不清 n./v.（switch/component）——柯林斯 pos 直接给。
 *
 * 产出：
 *   _系统/tmp/senses-report.md    人看
 *   _系统/tmp/senses-table.json   平铺义项 [{term,pos,zh,en,zhEx,src,diff,words}]
 */
const fs = require('fs');
const path = require('path');
const S = require('./sents.js');

const D = (p) => path.join(__dirname, '..', '..', p);
const TMP = D('_系统/tmp');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const has = (k) => process.argv.includes('--' + k);
const one = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** 柯林斯词性 → n/v/adj/adv/phr */
const posKey = (p) => {
  const t = String(p || '').toUpperCase();
  if (/^N(-|$)/.test(t)) return 'n';
  if (/^V(-|$)/.test(t)) return 'v';
  if (/^ADJ/.test(t)) return 'adj';
  if (/^ADV/.test(t)) return 'adv';
  if (/^PHRASE/.test(t)) return 'phr';
  if (/^(MODAL|AUX)/.test(t)) return 'v';
  return '';
};
const POS_CN = { n: 'n.', v: 'v.', adj: 'adj.', adv: 'adv.', phr: '短语' };

/** 义项名清洗：`进入手段; 进入权` → `进入手段；进入权`，去掉括号残缺与超长 */
function senseLabel(z) {
  let t = one(String(z).replace(/[;]/g, '；'));
  t = t.replace(/[（(]\s*[）)]/g, '').replace(/^[；，、\s]+|[；，、\s]+$/g, '');
  // `不) 为 (某人的) 缘故 (而做某事)` 这类半截括号，直接判废
  if (/[（(][^）)]*$/.test(t) || /^[^（(]*[）)]/.test(t)) return '';
  t = t.replace(/\s*([；，、（）()])\s*/g, '$1');           // 标点两侧不留空格
  if (t.length < 2 || t.length > 22) return '';
  return t;
}

const KIND_ORDER = { n: 0, v: 1, adj: 2, adv: 3, phr: 4 };
const safeJson = (f) => { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return Array.isArray(j.cards) ? j.cards : []; } catch (e) { return []; } };

(async () => {
  let list = [];
  if (arg('terms')) list = String(arg('terms')).split(',').map((x) => x.trim()).filter(Boolean);
  else {
    const all = fs.readdirSync(S.DIR).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort();
    const N = Number(arg('n', 20));
    if (has('all')) list = all;
    else { const step = all.length / N; for (let i = 0; i < N; i++) list.push(all[Math.floor(i * step)]); }
    console.log(`词库 ${all.length} · 抽 ${list.length}`);
  }

  const rows = [], table = [];
  let i = 0;
  for (const term of list) {
    i++;
    let pack = { sents: [] };
    try { pack = await S.fetchYoudao(term); } catch (e) { rows.push({ term, err: e.message }); process.stdout.write(`\r${i}/${list.length} ${term} 拉取失败  `); continue; }
    const core = S.coreOf(term);
    const mp0 = S.mainPos(core, pack.senses || []);

    // 打分（只为挑「同一义项里哪句最好」，不再用来判义项归属）
    const scored = pack.sents.map((c) => S.score(c, term, core, mp0)).filter((x) => x.score != null);

    // 按 (词性, 义项标注) 分组 —— 一组 = 一个义项
    const groups = new Map(), order = [];
    for (const c of scored) {
      if (c.src !== '柯林斯' || !c.senseZh) continue;          // 只有柯林斯带义项标注
      const pos = posKey(c.who);
      if (!pos) continue;
      const zh = senseLabel(c.senseZh);
      if (!zh) continue;
      const key = pos + '|' + zh;
      if (!groups.has(key)) { groups.set(key, []); order.push(key); }
      groups.get(key).push(c);
    }

    const senses = order.map((k) => {
      const [pos, zh] = k.split('|');
      const best = groups.get(k).sort((a, b) => b.score - a.score)[0];
      return { pos, zh, en: best.en, zhEx: best.zh || '', src: best.src, diff: best.diff, words: best.words, n: groups.get(k).length, alias: [] };
    });

    // 排序：卡片主义项的词性优先（abandon 的卡片首义是 v. 抛弃，n. 放纵只是熟词生义），
    // 同词性保持柯林斯原顺序（≈常用度），再按 n>v>adj>adv
    senses.sort((a, b) => {
      const am = mp0 && a.pos === mp0 ? 0 : 1, bm = mp0 && b.pos === mp0 ? 0 : 1;
      return am - bm || ((KIND_ORDER[a.pos] ?? 9) - (KIND_ORDER[b.pos] ?? 9));
    });

    // 合并义项：去标点后**完全相同**、**一方是另一方的子串**、**去「的/地/得」后相同**、
    // 或**括号前的主释义相同**，才算同一个义项。
    //   合并：front「前面 / 前面的」、appeal「吸引力 / 有吸引力」、
    //         awkward「令人尴尬的 / 令人尴尬地」（只差词性标记，选项里同框两个都对）、
    //         approximate「大概的(数字、时间…) / 大概的(观点…)」（括号里是用法注解，不是另一个义项）
    //   不合并：active「好动的 / 积极主动的」—— 只共享「动的」两个字，但是两个意思；
    //           administration「行政工作；管理工作 / 管理层；行政部门」—— 工作 vs 部门/人，是两件事。
    // 早先按「共享一个双字」合并，会把「好动的」和「积极主动的」并成一张，那是错的方向。
    const strip = (z) => String(z).replace(/[，,、；;（）()\s]/g, '');
    const corez = (z) => strip(z).replace(/[的地得]/g, '');                      // 差个词性标记不算两个义项
    const headz = (z) => { const h = strip(String(z).replace(/^[（(][^）)]*[）)]/, '').split(/[（(]/)[0]); return h.length >= 2 ? h : ''; };
    const sameSense = (a, b) => { const A = strip(a), B = strip(b); return A === B || A.includes(B) || B.includes(A) || corez(a) === corez(b) || (headz(a) && headz(a) === headz(b)); };
    const merged = [];
    for (const s of senses) {
      const hit = merged.find((m) => sameSense(s.zh, m.zh));
      if (hit) { if (strip(hit.zh) !== strip(s.zh) && !hit.alias.includes(s.zh)) hit.alias.push(s.zh); hit.n += s.n; }
      else merged.push(Object.assign({}, s, { alias: [] }));
    }

    const keep = merged.filter((s) => s.pos !== 'phr').slice(0, 4);      // 词义最多 4 个，短语另存
    const phr = merged.filter((s) => s.pos === 'phr');

    rows.push({ term, core, mp0, senses: keep, phr, cands: pack.sents.length, scored: scored.length, allZh: merged.map((x) => x.zh) });
    for (const s of keep) table.push({ term, pos: s.pos, zh: s.zh, en: s.en, zhEx: s.zhEx, src: s.src, diff: s.diff, words: s.words, alias: s.alias || [] });
    process.stdout.write(`\r${i}/${list.length} ${term} 义项 ${keep.length}${phr.length ? '+' + phr.length + '短语' : ''}  `);
    // 只有真要出网才限速。缓存命中还睡 160ms 的话，全量重建要空等 8 分钟（3038 词 × 0.16s）
    if (i < list.length && !fs.existsSync(path.join(S.CACHE, term + '.json'))) await new Promise((r) => setTimeout(r, 160));
  }
  console.log('');

  /* 汇总 */
  const ok = rows.filter((r) => !r.err);
  const noSense = ok.filter((r) => !r.senses.length);
  const dist = {}; for (const r of ok) dist[r.senses.length] = (dist[r.senses.length] || 0) + 1;
  const totS = ok.reduce((a, r) => a + r.senses.length, 0);
  const multi = ok.filter((r) => r.senses.length > 1).length;

  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(path.join(TMP, 'senses-table.json'), JSON.stringify(table, null, 1) + '\n');

  /* ---------- 生成卡片 ---------- */
  if (has('emit')) {
    const byTerm = new Map();
    for (const s of table) { if (!byTerm.has(s.term)) byTerm.set(s.term, []); byTerm.get(s.term).push(s); }
    // 干扰项池：全表按词性分组（同词性优先）；allZh 是全表所有释义，短干扰项不够时从这里补
    const pool = new Map(), allZh = [...new Set(table.map((s) => s.zh))];
    for (const s of table) { if (!pool.has(s.pos)) pool.set(s.pos, new Set()); pool.get(s.pos).add(s.zh); }
    // 星火真题义项（shengyi）优先，那些词不重复出柯林斯义项题
    const syTerms = new Set(safeJson(D('_系统/app/cards/shengyi.json')).map((c) => c.term));
    // 该词**全部**义项（含被 4 项上限截掉的）—— 干扰项池必须整体避开，否则 appeal 的「呼吁」
    // 虽没进义项表，仍会从别的词的池子里漏回来，又出现两个都对
    const fullZh = new Map(rows.filter((r) => !r.err).map((r) => [r.term, new Set(r.allZh || [])]));

    const h32 = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
    const cards = [];
    for (const [term, ss] of byTerm) {
      if (syTerms.has(term)) continue;
      // 只有 1 个义项的词不出义项题：没有「义项之间选哪个」这回事，题目会退化成
      // 「这词什么意思 + 3 个语义无关的干扰项」（abundant 配「阴冷多雨的」），比原来的卡还差。
      if (ss.length < 2) continue;
      ss.forEach((s, k) => {
        // 选项：该词只拿 1 个**跨词性**的义项当干扰（switch 的 v.转向 vs n.开关、abandon 的 v.抛弃 vs n.放纵
        // —— 熟词生义最值钱的辨析），同词性的义项一律不进选项：
        // 中文释义字面不重合也可能同义（advantage 的「优势 / 有利条件」共享 0 个双字但意思一样），
        // 放一起两个都对。同词性义项改到解析里展示，用户答完能看到这个词还有哪些意思。
        // 选项优先用「这个词自己的其他义项」——同一个词的不同意思，靠语境决定选哪个，
        // 这是义项题真正的考点（court: 法庭 / 球场 / 王宫 / 讨好）。不足 4 项才拿别的词补，
        // 且限制长度差（「一次偷得之量」这种一眼可排除，等于没有干扰）。
        if (s.zh.length > 16) return;                         // 义项太长当选项没法读
        // 干扰项两层：① 1 个跨词性的兄弟义项（同词性字面不重合也可能同义，放一起两个都对）；② 别的词同词性释义补齐。
        // 长度不硬卡「和答案差不多」—— 那样 89% 的题四个选项一样长，干扰项全变成语义无关的短词，等于白给。
        // 改成**让答案的长度排名随机**：答案在这四项里排第几长由哈希定，挑够比它长 / 比它短的干扰项，
        // 于是「总选最短」或「总选最长」都蒙不到（老版本 52% 的题挑最短就对）。
        const own = ss.filter((x) => x.zh !== s.zh && x.pos !== s.pos).map((x) => x.zh).slice(0, 1);
        const mine = fullZh.get(term) || new Set(), okz = (z) => z !== s.zh && !mine.has(z) && !own.includes(z);
        const same = [...(pool.get(s.pos) || [])].filter(okz);                       // 同词性优先：语义距离近，干扰更实
        const order = [...same, ...allZh.filter((z) => okz(z) && !same.includes(z))]; // 不够时放开到全表 —— 选项只有中文，看不出词性
        // 干扰项一律取「和答案长度最接近」的：37.8% 的答案本身就是两字短释义、全表也没有更短的词可配，
        // 所以「排第几长」没法靠挑选项解决。让长度全部贴近答案，长度就彻底不成线索（老版本 52% 挑最短就对）。
        const near = order.map((z) => [Math.abs(z.length - s.zh.length), z]).sort((a, b) => a[0] - b[0] || h32(term + a[1]) - h32(term + b[1])).map((x) => x[1]);
        const options = [s.zh, ...own, ...near.slice(0, 3)].slice(0, 4);
        if (options.length < 4) return;                       // 凑不满 4 项不出，宁缺毋滥
        cards.push({
          id: `sn-${term}-${k + 1}`, sub: 'sn', ability: 'reading', kind: 'choice',
          term, pos: s.pos, source: '柯林斯义项', context: '义项',
          question: `句中加粗的 ${term} 是什么意思？`,
          options, answer: 0,
          sample: s.en, zh: s.zh,
          reveal: Object.assign(
            { 义项: ss.map((x) => `${POS_CN[x.pos] || x.pos} ${x.zh}${(x.alias || []).length ? `（另作：${x.alias.join('、')}）` : ''}`).join('　') },
            s.zhEx ? { 译文: s.zhEx } : {},
          ),
        });
      });
    }
    const outFile = D('_系统/app/cards/senses.json');
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), cards }, null, 1) + '\n');
    console.log(`已写 _系统/app/cards/senses.json：${cards.length} 张（覆盖 ${new Set(cards.map((c) => c.term)).size} 词）`);
  }

  const md = [];
  md.push('# 义项表（柯林斯句 → 一义项一题）\n');
  md.push(`词 ${rows.length} · 拉取失败 ${rows.filter((r) => r.err).length} · 无可用义项 ${noSense.length}`);
  md.push(`义项 ${totS} 个 · 多义词 ${multi} 个 · 每词义项数 ${Object.keys(dist).sort().map((k) => `${k}项 ${dist[k]}词`).join(' · ')}`);
  md.push('');
  for (const r of rows) {
    if (r.err) { md.push(`## ${r.term}\n拉取失败：${r.err}\n`); continue; }
    md.push(`## ${r.term}　${r.core ? '（卡片核心义：' + r.core + '）' : ''}`);
    if (!r.senses.length) { md.push(`候选 ${r.cands} 条、过筛 ${r.scored} 条，但没有带义项标注的柯林斯句 → 无法建义项表\n`); continue; }
    r.senses.forEach((s, k) => md.push(`${k + 1}. **${POS_CN[s.pos] || s.pos} ${s.zh}**（${s.n} 句同义）· ${s.en}${s.zhEx ? ' —— ' + s.zhEx : ''}`));
    if (r.phr.length) md.push(`   _短语义（不单独出题）：${r.phr.map((p) => p.zh).join('、')}_`);
    md.push('');
  }
  fs.writeFileSync(path.join(TMP, 'senses-report.md'), md.join('\n') + '\n');

  console.log(`义项 ${totS} · 多义词 ${multi}/${ok.length} · 无义项 ${noSense.length}（${noSense.map((r) => r.term).slice(0, 8).join(',')}）`);
  console.log('报告 _系统/tmp/senses-report.md · 表 _系统/tmp/senses-table.json');
})();
