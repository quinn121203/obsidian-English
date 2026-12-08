#!/usr/bin/env node
/* fix-zh.js —— 核心义的卫生工具（柯林斯导入留下的三类脏）
 *
 *   node scripts/fix-zh.js            只报告，不改文件
 *   node scripts/fix-zh.js --write    真的写回 md
 *
 * 1) 词典标记：`【律】 指控` `[C-]国会` `[用于加强语气]非常` `[-]倒` → 去标记留释义
 * 2) 人名注：`；【名】 （Blossom）布洛瑟姆（人名）` → 整段丢掉（只删标记会剩「（法、塞」这种断头）
 * 3) 重复分区：`尊敬；尊重；问候；方面 / 尊敬；尊重` → 前半（后一半被完全包含）
 * 4) 截断：`native …（金属` —— 在第一个不闭合的「（」处截断，比整段丢掉强（保留「品质，骨气」）
 *
 * 分区只认「空格 / 空格」：`pave the way for sth./sb.` 里的斜杠不是词性分区，按裸 / 拆会切出半个句子。
 */
const fs = require('fs'), path = require('path');
const WF = path.resolve(__dirname, '../../词汇/词卡'), WRITE = process.argv.includes('--write');

const cutTrunc = (s) => {                     // 括号没闭合 = 导入时被硬切断
  let d = 0, cut = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '（' || s[i] === '(') { if (!d) cut = i; d++; }
    else if (s[i] === '）' || s[i] === ')') d--;
  }
  return d > 0 && cut >= 0 ? s.slice(0, cut) : s;
};

function clean(zh) {
  const s = String(zh).split(/[；;]/).filter((seg) => !/【名】|（人名）/.test(seg)).join('；');
  const strip = (x) => x.replace(/【[^】]{1,6}】\s*/g, '').replace(/\[[^\]]{1,12}\]\s*/g, '').replace(/^[-–—\s]+/, '').trim();
  const parts = s.split(/\s+\/\s+/)
    .map((p) => p.split(/[；;]/).map((x) => cutTrunc(strip(x)).replace(/[，,、；;：:\s]+$/, '')).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join('；'))
    .filter(Boolean);
  const segs = (p) => p.split(/[；;]/).map((x) => x.trim()).filter(Boolean);
  const out = parts.filter((p, i) => {         // 去掉完全重复的分区、以及被别的分区完全包含的分区
    const A = segs(p);
    return !parts.some((q, j) => j !== i && (q === p ? j < i : A.every((x) => segs(q).includes(x)) && A.length <= segs(q).length));
  });
  return out.join(' / ').replace(/^[；;，,、\s]+|[；;，,、\s]+$/g, '');
}

let n = 0; const rows = [];
for (const f of fs.readdirSync(WF).filter((x) => x.endsWith('.md'))) {
  const file = path.join(WF, f), text = fs.readFileSync(file, 'utf8');
  const m = /\*\*核心义\*\*[：:][ \t]*(.*)/.exec(text);
  if (!m) continue;
  const cur = m[1].trim(), nx = clean(cur);
  if (!nx || nx === cur) continue;
  n++; rows.push([f.replace(/\.md$/, ''), cur, nx]);
  if (WRITE) fs.writeFileSync(file, text.replace(m[0], `**核心义**：${nx}`), 'utf8');
}
console.log(`${WRITE ? '已改' : '[dry-run] 将改'} ${n} 张核心义`);
rows.slice(0, Number(process.env.N || 10)).forEach(([t, a, b]) => console.log(`  ${t}\n    ${a}\n → ${b}`));
if (rows.length > Number(process.env.N || 10)) console.log(`  …还有 ${rows.length - Number(process.env.N || 10)} 张（N=99 全看）`);
