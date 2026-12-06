#!/usr/bin/env node
/** corpus.js · 真题语料整理：_系统/词表/真题/*.jsonl → 语料/真题/星火熟词生义.md + 两个清单
 *  用法：node scripts/corpus.js build
 *  jsonl 每行 {w, src, en, sheng, shu, note}；en 可为空（书里个别词条没配例句）
 */
'use strict';
const fs = require('fs'), path = require('path');
let V = path.resolve(__dirname, '..', '..');
const d = (...p) => path.join(V, ...p), has = fs.existsSync, read = (p) => fs.readFileSync(p, 'utf8'), put = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s, 'utf8'); };
const one = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 目标词在该句里出现（允许 -s/-ed/-ing 等屈折） */
const part = (t) => new RegExp(`\\b${esc(t)}(?:s|es|ed|d|ing|ly|er|est)?\\b`, 'i');

function load() {
  const dir = d('_系统/词表/真题'), files = has(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort() : [];
  const rows = [], bad = [];
  for (const f of files) for (const [i, l] of read(path.join(dir, f)).split('\n').entries()) {
    if (!l.trim()) continue;
    try { const r = JSON.parse(l); if (!r.w) throw new Error('缺 w'); rows.push(Object.assign({ page: f.replace('.jsonl', '') }, r)); }
    catch (e) { bad.push(`${f}:${i + 1} ${e.message}`); }
  }
  return { files, rows, bad };
}

function build() {
  const { files, rows, bad } = load();
  const noEn = rows.filter((r) => !r.en), noShu = rows.filter((r) => !r.shu), mismatch = rows.filter((r) => r.en && !part(r.w).test(r.en));
  const words = new Set(rows.map((r) => r.w));
  // 1) 可读语料：按首字母分组
  const byLetter = new Map();
  for (const r of rows) { const k = r.w[0].toUpperCase(); if (!byLetter.has(k)) byLetter.set(k, []); byLetter.get(k).push(r); }
  const L = ['---', 'tags: [corpus, vocab]', 'source: 星火《熟词生义》真题精讲 p33-48', '---', '', '# 星火熟词生义 · 真题语料', '',
    `> ${files.length} 页手抄进 \`_系统/词表/真题/\`，共 ${rows.length} 条 / ${words.size} 个词。每条 = 真题原句 + 生义（考的那个意思）+ 熟义（你以为的那个意思）+ 出处。`,
    '> 用途：① 给词卡当主例句；② 辨析卡挖空句；③ 写作仿写素材。', ''];
  for (const k of [...byLetter.keys()].sort()) {
    L.push(`## ${k}`, '');
    for (const r of byLetter.get(k)) {
      L.push(`### ${r.w}`, '', `- **生**：${r.sheng}　**熟**：${r.shu}`);
      L.push(`- **出处**：${r.src}${r.note ? `　**记**：${r.note}` : ''}`);
      if (r.en) L.push(`- **原句**：${r.en}`);
      L.push('');
    }
  }
  put(d('语料/真题/星火熟词生义.md'), L.join('\n') + '\n');
  // 2) 一个清单直接喂 `vocab.js ex`：句子 + 出处 + 生/熟义
  put(d('_系统/词表/真题-词卡.json'), JSON.stringify(rows.map((r) => ({ term: r.w, en: r.en, src: r.src, sheng: r.sheng, shu: r.shu, note: r.note })), null, 1) + '\n');
  // 3) 覆盖率：这些词里有几张已有词卡
  const cardDir = d('词汇/词卡'), have = new Set(fs.existsSync(cardDir) ? fs.readdirSync(cardDir).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')) : []);
  const covered = [...words].filter((w) => have.has(w)), missing = [...words].filter((w) => !have.has(w));
  const lens = rows.filter((r) => r.en).map((r) => r.en.split(/\s+/).length).sort((a, b) => a - b);
  console.log(`真题语料：${files.length} 页 · ${rows.length} 条 · ${words.size} 个词`);
  console.log(`  有词卡 ${covered.length} · 库里还没这张卡 ${missing.length}${missing.length ? `（${missing.slice(0, 15).join(', ')}${missing.length > 15 ? '…' : ''}）` : ''}`);
  console.log(`  句长 中位 ${lens[Math.floor(lens.length / 2)]} 词 / 平均 ${Math.round(lens.reduce((a, b) => a + b, 0) / lens.length)} 词 / 最长 ${lens[lens.length - 1]}`);
  if (noEn.length) console.log(`  ⚠ 无例句 ${noEn.length} 条：${noEn.map((r) => r.w).join(', ')}`);
  if (noShu.length) console.log(`  ⚠ 无熟义 ${noShu.length} 条：${noShu.map((r) => r.w).join(', ')}`);
  if (mismatch.length) console.log(`  ⚠ 例句里找不到目标词 ${mismatch.length} 条：${mismatch.map((r) => r.w).join(', ')}`);
  if (bad.length) console.log(`  ⚠ 解析失败 ${bad.length} 行：${bad.slice(0, 5).join(' / ')}`);
  return rows.length;
}

const cmd = process.argv[2] || 'build';
if (cmd === 'build') build();
else if (cmd === 'page') { const { rows } = load(); const p = process.argv[3]; const hit = rows.filter((r) => r.page === p); console.log(hit.map((r) => `${r.w}｜${r.src}｜${r.sheng}｜${(r.en || '').slice(0, 60)}`).join('\n')); }
else { console.log('用法：node scripts/corpus.js build | page p33'); process.exit(1); }
