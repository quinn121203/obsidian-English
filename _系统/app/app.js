'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const regx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), markW = (t, w) => (w ? esc(t).replace(new RegExp(`\\b(${regx(w)}[a-z]*)`, 'gi'), '<mark>$1</mark>') : esc(t));
const norm = (x) => String(x || '').trim().toLowerCase().replace(/[.,!?;:'"‘’“”]/g, '').replace(/\s+/g, ' ');
const RATES = {
  reading: [['again', '忘了'], ['hard', '勉强'], ['good', '记得'], ['easy', '太简单']], listening: [['again', '没听懂'], ['hard', '听漏了'], ['good', '听懂了'], ['easy', '太简单']],
  writing: [['again', '写不出'], ['hard', '有错'], ['good', '基本对'], ['easy', '很顺']], speaking: [['again', '说不出'], ['hard', '卡壳'], ['good', '说清了'], ['easy', '很自然']],
};
const HINTS = { choice: '按 <code>1</code>–<code>4</code> 选', listen: '先听，再选 ·<code>空格</code> 重听', dictate: '先听，打完按 <code>回车</code> ·<code>空格</code> 重听',
  gap: '打完按 <code>回车</code>', fill: '把空填上 · <code>回车</code>', cloze: '打完按 <code>回车</code>', write: '写完点「检查」', trans: '译完点「检查」，再对照参考译文', output: '先出声说一遍，再点下面' };
const VIEWS = [...Object.keys(RATES), 'chat'], PEND = 'vocab-pending', TOUCH = matchMedia('(pointer:coarse)').matches;
const q0 = new URLSearchParams(location.search).get('ability');
const S = { view: VIEWS.includes(q0 || localStorage.getItem('vocab-view')) ? (q0 || localStorage.getItem('vocab-view')) : 'reading',
  queue: [], i: 0, answered: false, done: 0, session: [], net: '', pol: null, lmode: localStorage.getItem('vocab-lmode') === 'choose' ? 'choose' : 'dictate' };
const cur = () => S.queue[S.i], rows = () => RATES[S.view] || RATES.reading;
function toast(m) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = m; t.classList.add('on'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('on'), 2400);
}
const TK = new URLSearchParams(location.search).get('token') || '';
const api = (u) => (TK ? u + (u.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(TK) : u);   // serve 设了令牌时，每个 /api 请求都带上
const post = async (url, body) => (await (await fetch(api(url), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json());

// ── 远程模式：页面挂在 GitHub Pages（https）上时，直连 Supabase ──────────
// 电脑上跑 serve 推队列快照 → 这张表；手机只读快照、只把评分写进 vocab_pending。
// 这里只用 publishable key（本来就给前端用的），行级安全靠 RLS：一个登录用户只能碰自己那几行。
const REMOTE = location.protocol === 'https:' || /[?&]remote=1/.test(location.search);   // ?remote=1 只是本地调远程模式用的开关
const SB = { url: 'https://fwbxwlwenqxgicacbtar.supabase.co', key: 'sb_publishable_-41NutehliJSt2tNXjMnSA_vYX9yQme' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const auth0 = () => { try { return JSON.parse(localStorage.getItem('sb_auth') || 'null'); } catch { return null; } };
const setAuth = (a) => localStorage.setItem('sb_auth', JSON.stringify(a));
async function sbRefresh() {
  const a = auth0(); if (!a || !a.refresh_token) throw new Error('need-login');
  const r = await fetch(`${SB.url}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: SB.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: a.refresh_token }) });
  if (!r.ok) throw new Error('need-login');
  const j = await r.json(); setAuth({ ...a, access_token: j.access_token, refresh_token: j.refresh_token || a.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000 });
}
async function sbFetch(path, init = {}, retried) {
  let a = auth0(); if (!a) throw new Error('need-login');
  if (a.exp && a.exp < Date.now() + 6e4) { await sbRefresh(); a = auth0(); }
  const r = await fetch(SB.url + path, { ...init, headers: { apikey: SB.key, Authorization: `Bearer ${a.access_token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (r.status === 401 && !retried) { await sbRefresh(); return sbFetch(path, init, true); }
  const t = await r.text(), j = t ? JSON.parse(t) : null;
  if (!r.ok) throw new Error((j && (j.message || j.hint || j.details)) || `HTTP ${r.status}`);
  return j;
}
async function sbLogin(email, password) {
  const r = await fetch(`${SB.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: SB.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || j.msg || j.error || '登录失败');
  setAuth({ access_token: j.access_token, refresh_token: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, email });
  return true;
}
async function remoteQueue() {
  const rows = await sbFetch(`/rest/v1/vocab_queue?day=eq.${today()}&select=payload&limit=1`);
  if (!rows || !rows.length) throw new Error('no-snapshot');
  return rows[0].payload || {};
}
const remoteReview = async (items) => {
  await sbFetch('/rest/v1/vocab_pending', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(items.map((it) => ({ device: 'phone', payload: it }))) });
  return { ok: true, n: items.length };
};
function needLogin() {
  if (!REMOTE) return;
  $('#login').classList.add('on');
  $('#stage').innerHTML = '<div class="card"><div class="center"><p class="aside">手机第一次用要先登录一次，之后自动续期。</p></div></div>';
  $('#hint').textContent = '远程模式 · 数据在 Supabase，评分回电脑自动合并';
}
const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('已复制'), () => {
  const w = document.createElement('textarea'); w.value = text; document.body.appendChild(w); w.select(); document.execCommand('copy'); w.remove(); toast('已复制');
});
// 记录：先本地，断网就攒着
const pend = () => { try { return JSON.parse(localStorage.getItem(PEND) || '[]'); } catch { return []; } };
const setPend = (a) => { localStorage.setItem(PEND, JSON.stringify(a)); paintPend(); };
function paintPend() { const n = pend().length, b = $('#pend'); b.textContent = n ? `待传 ${n}` : '已同步'; b.classList.toggle('has', n > 0); $('#pnum').textContent = `${n} 条`; }
async function save(rec) { try { const j = REMOTE ? await remoteReview([rec]) : await post('/api/review', rec); if (j && j.ok) return true; } catch (e) { if (e.message === 'need-login') { needLogin(); return false; } } setPend(pend().concat([rec])); return false; }
async function flush() {
  const a = pend();
  if (!a.length) return toast('没有待传记录');
  try { const j = REMOTE ? await remoteReview(a) : await post('/api/review', { batch: a }); if (!j.ok) throw new Error(); setPend([]); toast(`补交 ${j.n} 条`); }
  catch (e) { toast(e.message === 'need-login' ? '先登录' : REMOTE ? '还是连不上，等有网再点' : '还是连不上，等回到同一个 wifi'); }
  paintPend();
}
function exportPend() {
  const a = pend();
  if (!a.length) return toast('没有待传记录');
  const url = URL.createObjectURL(new Blob([a.map((r) => JSON.stringify(r)).join('\n') + '\n'], { type: 'application/x-ndjson' })), el = document.createElement('a');
  el.href = url; el.download = `review-${new Date().toISOString().slice(0, 10)}.jsonl`; el.click(); setTimeout(() => URL.revokeObjectURL(url), 4000);
}
// 朗读：语音列表异步，iOS 要在用户手势内调用
const synth = window.speechSynthesis || null;
if (synth) { synth.getVoices(); synth.onvoiceschanged = () => synth.getVoices(); }
function say(text) {
  if (!synth) { toast('这台设备不支持朗读'); return false; }
  synth.cancel();
  const en = (synth.getVoices() || []).filter((v) => /^en[-_]/i.test(v.lang)), lc = (v) => String(v.lang || '').replace('_', '-').toLowerCase();
  const pick = en.find((v) => lc(v) === 'en-gb' && /natural|neural/i.test(v.name)) || en.find((v) => lc(v) === 'en-gb') || en.find((v) => lc(v).startsWith('en-') && /natural|neural/i.test(v.name)) || en[0];
  const u = new SpeechSynthesisUtterance(text);
  u.lang = pick ? lc(pick) : 'en-gb'; if (pick) u.voice = pick; u.rate = .92; synth.speak(u);
  return true;
}

// ---------- 渲染零件 ----------
const slots = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]{1,14})\]/g, '<span class="slot">$1</span>');
const hole = '<span class="hole" id="hole"></span>', blanked = (s) => esc(s).replace(/_{2,}/g, hole);
const metaBar = (c) => {
  const tag = c.why === 'note' ? '<span class="tag">笔记</span>' : c.why === 'gap' ? `<span class="tag gap">说不上来${c.gapZh ? ' · ' + esc(c.gapZh) : ''}</span>`
    : c.why === 'new' || c.why === 'reuse' ? `<span class="tag new">${c.why === 'reuse' ? '旧词' : '新'}</span>` : `<span class="tag">连对 ${c.streak || 0}</span>`;
  return `<div class="meta">${tag}<span>${esc(String(c.where || (c.priority === 'core' ? '核心' : '常考')).slice(0, 42))}</span></div>`;
};
/** 阅读：题面先给一句语境，那个词标出来 —— 在句子里认词义，而不是干背 */
const ctx = (c) => {
  const raw = c.from === 'note' ? ((c.reveal || {})['原文'] || '') : '';
  if (raw) return `<div class="origin"><h4>原文</h4><p>${S.answered ? markW(raw, c.term || c.word) : esc(raw)}</p></div>`;
  return S.view === 'reading' && c.kind === 'choice' && c.sample && !c.stem ? `<div class="origin"><h4>语境</h4><p>${markW(c.sample, c.term)}</p></div>` : '';   // 辨析卡已经挖空，再给原句就把答案递过去了
};
const optsHtml = (c) => `<div class="opts">${(c.options || []).map((o, i) => `<button class="opt" data-i="${i}"><span class="k">${i + 1}</span><span>${esc(o)}</span></button>`).join('')}</div>`;
const rateBar = () => `<div class="rates">${rows().map(([r, l], k) => `<button class="rate" data-r="${r}">${l}<small>${k + 1}</small></button>`).join('')}</div>`;
const inputRow = (ph) => `<div class="row"><input class="fill" id="fill" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${ph}"><button class="btn" id="go">确认</button></div>`;
const bar = () => { const t = S.queue.length; $('#pf').style.width = t ? `${(Math.min(S.i + 1, t) / t) * 100}%` : '0%'; $('#done').textContent = `${S.done} 张`; };

// ---------- 一张卡 ----------
function render() {
  const c = cur(), k = c.kind, dict = k === 'listen' && S.lmode === 'dictate';
  S.answered = false; S.pol = null;
  const head = `${c.audio ? '<div class="play"><button id="play">▶</button><span id="pc">点一下收听</span></div>' : ''}${ctx(c)}${metaBar(c)}`;
  let h = `<div class="card">${head}`;
  if (dict) h += `<p class="q cloze" id="dis">${c.term && new RegExp(`\\b${regx(c.term)}`, 'i').test(c.audio) ? esc(c.audio).replace(new RegExp(`\\b${regx(c.term)}[a-z]*\\b`, 'i'), hole) : esc(c.audio)}</p>
    <p class="aside">听整句，把空出来的那个词写下来</p>${inputRow('听到的那个词…')}<p class="swap"><button class="ghost" id="lmode">换成选择题</button></p>`;
  else if (k === 'choice' || k === 'listen') h += `${c.stem ? `<p class="q cloze">${blanked(c.stem)}</p><p class="aside">${esc(c.question || '')}</p>` : `<p class="q">${esc(c.question || '')}</p>`}${optsHtml(c)}${k === 'listen' ? '<p class="swap"><button class="ghost" id="lmode">换成听写</button></p>' : ''}`;
  else if (k === 'fill') h += `<p class="q cloze">${blanked(c.stem || '')}</p><p class="aside">${esc(c.prompt || '把空补上')}${c.zh ? `　<span class="tag">${esc(c.zh)}</span>` : ''}</p>${inputRow('这个词是…')}`;
  else if (k === 'gap') h += `<p class="q">${slots(c.stem || '')}</p><p class="aside">把空补上（词或短语）</p>${inputRow('输入…')}`;
  else if (k === 'cloze') h += `<p class="q cloze">${String(c.text || '').split(/\s*_{2,}\s*/).map(esc).join(hole)}</p><p class="aside">${esc(c.hint || (c.type === 'cloze-fill' ? '填入合适的词' : '选一个词填空'))}</p>${c.type === 'cloze-fill' ? inputRow('单词…') : optsHtml(c)}`;
  else if (k === 'trans') h += `<p class="q cn">${esc(c.cn || '')}</p><p class="aside">${c.scene ? `场景 · ${esc(c.scene)}　` : ''}译成英文，要用到 <code>${esc(c.term || '')}</code>${c.cue ? `<br><span class="cue">${esc(c.cue)}</span>` : ''}</p>
    <textarea class="write" id="w" rows="3" placeholder="Translate into English…"></textarea><div class="row" style="margin-top:10px"><button class="btn" id="go" style="width:100%">检查</button></div>`;
  else if (k === 'write') h += `<p class="q">${slots(c.prompt || '')}</p><p class="aside">自己写一句，别抄参考句</p>
    <textarea class="write" id="w" rows="3" placeholder="I ..."></textarea><div class="row" style="margin-top:10px"><button class="btn" id="go" style="width:100%">检查</button></div>`;
  else h += `<p class="q">${slots(c.prompt || (c.reveal || {})['用途'] || c.where || '说一句')}</p><p class="aside">先出声说一遍；说完可以把说的写下来，我帮你挑错</p>
    <textarea class="write" id="w" rows="2" placeholder="（可留空）把刚说的写下来…"></textarea><button class="btn" id="go" style="width:100%;margin-top:10px">说完了</button>`;
  $('#stage').innerHTML = `${h}<div id="tail"></div></div>`;
  if (c.audio) bindPlay(c);                                     // 听写 / 选择 / 听力卡，播放键都要能点
  if (dict) bindFill(c, c.term, (ok, close) => (ok ? '对' : close ? '差一点，正确拼写' : '正确拼写'));
  else if (k === 'choice' || (k === 'listen' && S.lmode === 'choose') || (k === 'cloze' && c.type !== 'cloze-fill')) $$('.opt').forEach((b) => b.addEventListener('click', () => pick(Number(b.dataset.i))));
  else if (k === 'fill' || k === 'gap' || k === 'cloze') bindFill(c, String(c.answer || c.term || c.blank || ''), (ok) => (ok ? '对' : '答案是'));
  else bindWrite(c, k);
  if ($('#lmode')) $('#lmode').addEventListener('click', () => { S.lmode = S.lmode === 'dictate' ? 'choose' : 'dictate'; localStorage.setItem('vocab-lmode', S.lmode); render(); });
  $('#hint').innerHTML = HINTS[dict ? 'dictate' : k] || ''; bar();
}
function bindPlay(c) {
  const btn = $('#play'), pc = $('#pc');
  let left = 2, warned = false;
  btn.addEventListener('click', () => {
    if (!S.answered && left <= 0) return toast('这一张听两遍了，先作答');
    if (!say(c.audio)) return;
    btn.classList.add('on'); setTimeout(() => btn.classList.remove('on'), 500);
    if (!warned) { warned = true; setTimeout(() => { if (!synth.speaking && !synth.pending) toast('没声音？看一下侧边静音键和媒体音量'); }, 1600); }
    if (S.answered) { pc.textContent = '可以反复听'; pc.className = ''; return; }
    left -= 1; pc.textContent = left > 0 ? `还可听 ${left} 次` : '听完了，作答吧'; if (left <= 0) pc.className = 'warn';
  });
}
const near = (x, y) => {                                       // 差一个字母算「差一点」
  if (x === y) return true;
  if (Math.abs(x.length - y.length) > 1) return false;
  let d = 0;
  for (let i = 0, j = 0; i < x.length && j < y.length;) {
    if (x[i] === y[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (x.length > y.length) i++; else if (y.length > x.length) j++; else { i++; j++; }
  }
  return true;
};
/** 听写 / 填空 / 挖空 共用一条输入流程 */
function bindFill(c, want, label) {
  const inp = $('#fill'), go = $('#go'), w = norm(want);
  const fire = () => {
    if (S.answered) return;
    const got = norm(inp.value);
    if (!got) return toast('还没写');
    const ok = got === w, close = !ok && near(got, w);
    S.answered = true; inp.value = want; inp.disabled = true; inp.blur(); go.disabled = true;
    if ($('#dis')) $('#dis').innerHTML = markW(c.audio, c.term);
    if ($('#hole')) { $('#hole').textContent = want; $('#hole').className = `hole ${ok ? 'ok' : 'no'}`; }
    if ($('#pc')) { $('#pc').textContent = '可以反复听'; $('#pc').className = ''; }
    if (c.from === 'note' && $('.origin')) $('.origin').outerHTML = ctx(c);
    finish(ok, want, label(ok, close), c);
  };
  go.addEventListener('click', fire);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fire(); } });
  if (!TOUCH) setTimeout(() => inp.focus(), 80);
}

// ---------- 判分后的统一收尾 ----------
function note(c) {
  const L = [], add = (k, v) => { v && !L.some((x) => x.v === v) && L.push({ k, v }); };
  const dup = (c.from === 'note' && ((c.reveal || {})['原文'] || '').includes(c.sample || '\u0000')) || (S.view === 'reading' && c.kind === 'choice');
  add('释义', c.zh); add('例句', c.kind !== 'trans' && c.sample && c.sample !== c.audio && !dup ? c.sample : '');   // 翻译卡把答案留给「参考译文」，别再挂个「例句」混着
  add('原句', c.audio && c.kind !== 'listen' ? c.audio : '');
  for (const [k, v] of Object.entries(c.reveal || {})) if (k !== '原文') add(k, v);
  if (c.links && c.links.length) L.push({ k: '联系', v: c.links.map((w) => `[[${w}]]`).join(' '), raw: 1 });
  add('说明', c.note);
  return L.length ? `<div class="note">${L.map((x) => `<div><b>${esc(x.k)}</b>　${x.raw ? esc(x.v) : markW(x.v, c.term)}</div>`).join('')}</div>` : '';
}
/** 优化面板：本地规则挑错 → 一句收录进笔记（写作回原笔记，口语/对话进 口语/我的口语） */
function polishPanel(box, text, c) {
  if (REMOTE) {                                                                        // 手机远程没有 /api/polish，不假装能挑错，只留深评入口
    box.innerHTML = '<div class="row" style="margin-top:2px"><button class="ghost" id="deep">复制给 AI 深评</button></div>';
    const dp = $('#deep'); if (dp) dp.addEventListener('click', () => copy(DEEP(text, c.term)));
    return;
  }
  post('/api/polish', { text, term: c.term || '' }).then((j) => {
    if (!j.ok) return toast(j.error || '检查失败');
    S.pol = { text, better: j.better || '' };
    const line = (x, i) => `<div>${i + 1}. <code>${esc(x.bad)}</code> ${esc(x.msg)}${x.fix ? `　→ <b>${esc(x.fix)}</b>` : ''}</div>`;
    box.innerHTML = `<div class="note"><b>优化</b>${j.issues.length ? `　${j.issues.length} 处` : '　没挑出明显问题'}
      ${j.issues.map(line).join('')}${j.better ? `<div style="margin-top:7px"><b>改后</b>　${esc(j.better)}</div>` : ''}
      <div class="row" style="margin-top:10px"><button class="ghost" id="keep">收录进笔记</button><button class="ghost" id="deep">复制给 AI 深评</button></div></div>`;
    $('#keep').addEventListener('click', async () => {
      try {
        const r = await post('/api/collect', { ability: S.view, text: j.better || text, better: j.better, term: c.term || '', note: c.note || '' });
        if (!r.ok) throw new Error(r.error || '没写进去');
        toast(`已收录 → ${r.file}`);
      } catch (e) { toast('收录失败：' + e.message); }
    });
    $('#deep').addEventListener('click', () => copy(DEEP(text, c.term)));
  }).catch(() => { box.innerHTML = '<div class="note"><b>优化</b>　连不上电脑，先自己读一遍</div>'; });
}
function finish(ok, right, label, c) {
  $('#tail').innerHTML = `${ok ? '<p class="verdict ok">对</p>' : `<p class="verdict no">${esc(label || '答案是')}${right ? ` ${esc(right)}` : ''}</p>`}${note(c)}
    ${c.kind === 'write' || c.kind === 'trans' || c.kind === 'output' ? '<div id="pol"></div>' : ''}${rateBar()}`;
  bindRate();
  $('#hint').innerHTML = TOUCH ? '往下滑，点一个评分 ↓' : `按 <code>1</code>–<code>4</code> 评分：${rows().map((r) => r[1]).join(' / ')}`;
  setTimeout(() => { const r = $('.rates'); if (r) r.scrollIntoView({ block: 'end' }); }, 50);
}
/** 造句 / 口语：写完先本地挑错，再决定收不收录 */
function bindWrite(c, k) {
  const ta = $('#w');
  $('#go').addEventListener('click', () => {
    if (S.answered) return;
    const mine = ta.value.trim();
    if ((k === 'write' || k === 'trans') && !mine) return toast(k === 'trans' ? '先译一句再检查' : '还没写');
    S.answered = true; ta.disabled = true; $('#go').disabled = true;
    const need = c.pattern || [c.term].filter(Boolean), test = (w) => (c.pattern ? new RegExp(`\\b${regx(w)}`, 'i') : new RegExp(`\\b${regx(w)}(s|es|ed|d|ing)?\\b`, 'i')).test(mine);
    const miss = need.filter((w) => !test(w));
    finish(!miss.length, '', miss.length ? `没用上 ${miss.join(' / ')}` : '', c);
    if (mine) polishPanel($('#pol'), mine, c);
    else $('#pol').innerHTML = '<div class="note"><b>提示</b>　把刚说的写进上面那个框，我帮你挑错；也可以点「复制给 AI 深评」。</div>';
  });
  if (!TOUCH) setTimeout(() => ta.focus(), 80);
  ta.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') $('#go').click(); });
}
function pick(i) {
  if (S.answered) return;
  const c = cur();
  S.answered = true;
  $$('.opt').forEach((b) => { const bi = Number(b.dataset.i); if (bi === c.answer) b.classList.add('correct'); else if (bi === i) b.classList.add('wrong'); });
  if ($('#pc')) { $('#pc').textContent = '可以反复听'; $('#pc').className = ''; }
  if ($('#hole')) { $('#hole').textContent = c.options[c.answer]; $('#hole').className = `hole ${i === c.answer ? 'ok' : 'no'}`; }   // 辨析卡：答完把空填回原句
  if (c.from === 'note' && $('.origin')) $('.origin').outerHTML = ctx(c);
  finish(i === c.answer, c.options[c.answer], '', c);
}
const bindRate = () => $$('.rate').forEach((b) => b.addEventListener('click', () => rate(b.dataset.r)));
async function rate(r) {
  const c = cur();
  if (!(await save({ cardId: c.id, wordId: c.term, from: c.from, rating: r, ability: S.view }))) toast('断网：先存手机，回网自动补交');
  S.session.push(r); S.i += 1; S.done += 1;
  return S.i >= S.queue.length ? done() : render();
}

// ---------- 对话 ----------
const DEEP = (text, term) => `你是雅思写作/口语批改老师。下面是我写的句子${term ? `，要求用上 ${term}` : ''}。
只输出 JSON，不要解释、不要代码块：
{"issues":[{"bad":"我的原句片段","msg":"问题（中英夹杂用中文解释）","fix":"改法"}],
 "better":"改后的完整句子（保持我的意思，别重写成另一句）",
 "level":"CEFR 大致档位","tip":"一句话：下次写这类句子注意什么"}

原句：
"""${text}"""`;
const ASK = (text) => `你是英语口语诊断器。下面是我英文口语的转写稿，我卡住时会直接用中文代替英文词。

只输出一个 JSON 对象，不要解释、不要代码块：
{
  "label": "自由说", "transcript": "原样保留我的转写稿",
  "gaps": [{"en":"该用的英文词","zh":"我当时顶上去的中文","said":"我当时说的那半句","paraphrase":"说不出它时可以怎么绕过去","register":"formal|neutral|colloquial","prompt":"一句中文场景提示，逼我在新场景里用出这个词","sample":"两句地道英文，必须真的用上这个词","note":"一句话：口语里它怎么用、什么时候别用"}],
  "grammar": [{"said":"我的原句","fix":"改后","type":"时态|冠词|介词|主谓一致|搭配|中式直译|其他","note":"一句话说明为什么"}],
  "upgrades": [{"said":"我的原句","better":"更地道的说法","register":"formal|neutral|colloquial","note":"为什么更好","term":"可选：这属于哪个词条"}],
  "ratings": [{"term":"我明明学过却没用出来的词","rating":"again|hard|good"}]
}
规则：1. gaps 只收「本来想说但说不出来、只能用中文代替」的词，最多 8 个；2. 中文替代处、改口（I mean…）、「you know」都算卡壳信号；
3. grammar 逐条列，最多 8 条，不为了凑数改我没说的句子；4. 不要编造。

转写稿：
"""${text}"""`;
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false, base = '', fin = '';

function chatView() {
  $('#stage').innerHTML = `<div class="chat">
    <textarea class="write" id="ta" spellcheck="false" placeholder="点「开始说」，或者把手机语音输入转好的文字粘进来。

说英文，卡住的地方直接用中文顶上 —— 比如 I want to 表示 that…。中文顶上去的那一处，就是你真正缺的词。"></textarea>
    <div id="pol"></div>
    <div class="chatbar"><button class="btn mic" id="mic">${SR ? '开始说' : '粘文字'}</button>
      <button class="ghost" id="opt">优化</button><button class="ghost" id="keep2">收录</button><button class="ghost" id="chatadd">加词</button>
      <button class="ghost" id="save">存草稿</button><button class="ghost" id="copyai">复制给 AI</button></div></div>`;
  $('#pf').style.width = '0%'; count();
  $('#ta').addEventListener('input', count);
  $('#mic').addEventListener('click', () => (!SR ? toast('这个浏览器没有语音识别，用输入法的语音转文字') : listening ? stopRec() : startRec()));
  $('#opt').addEventListener('click', () => { const t = ($('#ta').value || '').trim(); if (!t) return toast('还没有内容'); polishPanel($('#pol'), t, { term: '', note: '', kind: 'chat' }); });
  $('#keep2').addEventListener('click', async () => {
    const t = (S.pol && S.pol.better) || ($('#ta').value || '').trim();
    if (!t) return toast('还没有内容');
    try { const r = await post('/api/collect', { ability: 'chat', text: t, term: '', note: '' }); if (!r.ok) throw new Error(r.error || '没写进去'); toast(`已收录 → ${r.file}`); }
    catch (e) { toast('收录失败：' + e.message); }
  });
  $('#chatadd').addEventListener('click', openAdd);
  $('#save').addEventListener('click', saveDraft);
  $('#copyai').addEventListener('click', () => { const t = ($('#ta').value || '').trim(); if (!t) return toast('还没有内容'); copy(ASK(t)).then(() => toast('已复制。粘给任意 AI，把返回的 JSON 发我就能入库')); });
}
function count() {
  const t = ($('#ta').value || '').trim(), words = t ? t.split(/\s+/).length : 0, cn = (t.match(/[\u4e00-\u9fa5]/g) || []).length;
  $('#hint').innerHTML = !t ? (SR ? '说英文，卡住就说中文 —— <b>中文顶上去的那一处，正是要抓的东西</b>' : '浏览器不给麦克风，用手机输入法的语音转文字，粘进来就行')
    : cn ? `${words} 词 · 有 <b>${cn} 个中文字</b>，每一处都是一次「说不出这个词」` : `${words} 词 · 没有中文替代，很顺`;
}
function startRec() {
  base = ($('#ta').value || '').trim(); fin = '';
  rec = new SR();
  Object.assign(rec, { lang: 'en-US', continuous: true, interimResults: true, maxAlternatives: 1 });
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) { if (e.results[i].isFinal) fin += e.results[i][0].transcript.trim() + ' '; else interim += e.results[i][0].transcript; }
    const ta = $('#ta');
    ta.value = (base + (base ? ' ' : '') + fin + interim).replace(/\s+/g, ' '); ta.scrollTop = ta.scrollHeight; count();
  };
  rec.onerror = (e) => {
    if (/not-allowed|service-not-allowed/.test(e.error)) { toast('麦克风被拒了，地址栏左侧允许后再点一次'); stopRec(); }
    else if (e.error === 'network') { toast('识别服务连不上，改用输入法语音转文字'); stopRec(); }
  };
  rec.onend = () => { if (listening) { try { rec.start(); } catch { /* 已在跑 */ } } };
  try {
    rec.start(); listening = true; $('#mic').classList.add('on'); $('#mic').textContent = '正在听';
    $('#hint').innerHTML = '正在听。说英文，卡住就说中文；说完再点一下。';
  } catch { toast('启动失败，再点一次'); }
}
function stopRec() { listening = false; if (rec) { try { rec.stop(); } catch { /* 已停 */ } } $('#mic').classList.remove('on'); $('#mic').textContent = '继续录'; count(); }
async function saveDraft() {
  const text = ($('#ta').value || '').trim();
  if (!text) return toast('还没有内容');
  try { const j = await post('/api/draft', { text }); if (!j.ok) throw new Error(j.error || '写入失败'); toast(`已存 → ${j.file}`); } catch (e) { toast('存失败：' + e.message); }
}

// ---------- 加词 ----------
const openAdd = () => { $('#add').classList.add('on'); setTimeout(() => { if (!TOUCH) $('#at').focus(); }, 60); };
async function doAdd() {
  const term = $('#at').value.trim(), zh = $('#az').value.trim(), example = $('#ae').value.trim();
  if (!term) return toast('还没写词');
  try {
    const j = await post('/api/add', { term, zh, example });
    if (!j.ok) throw new Error(j.error || '加不了');
    $('#at').value = ''; $('#az').value = ''; $('#ae').value = ''; $('#add').classList.remove('on');
    toast(`已加 ${j.term}${j.links.length ? ` · 连上 ${j.links.slice(0, 3).join('、')}` : ''}`);
    if (S.view === 'reading') boot();
  } catch (e) { toast('加不了：' + e.message); }
}

// ---------- 流程 ----------
const endScreen = (h, p, btn, fn = boot) => {
  $('#stage').innerHTML = `<div class="card"><div class="center"><h2>${h}</h2><p>${p}</p><button class="btn" id="again">${btn}</button></div></div>`;
  $('#again').addEventListener('click', fn); $('#hint').textContent = '';
};
const empty = () => { endScreen('今天这块清完了', '没有到期的卡。想加内容就去改错题本或写作笔记，重开执行器会自动同步；也可以点「··· → 加一个词」。', '再看一次队列'); bar(); };
const done = () => {
  const hard = S.session.filter((r) => r === 'again' || r === 'hard').length;
  endScreen('这一轮清了', `${S.session.length} 张，其中 ${hard} 张「忘了 / 勉强」。<br>写作与口语点「收录」的句子已经进笔记。`, '再查一次'); bar();
};
async function boot() {
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.a === S.view));
  if (synth) synth.cancel();
  paintPend();
  if (pend().length) flush();
  if (!REMOTE) fetch(api('/api/gaps')).then((r) => r.json()).then((g) => { $('#gnum').textContent = `${g.total || 0} 个`; if (!S.net && g.net) $('#net').textContent = g.net; }).catch(() => {});
  if (S.view === 'chat') return chatView();
  $('#stage').innerHTML = '<div class="card"><div class="center"><p class="aside">载入队列…</p></div></div>';
  try {
    const j = REMOTE ? { ok: true, queue: (await remoteQueue())[S.view] || [], done: 0, net: '' } : await (await fetch(api(`/api/queue?ability=${encodeURIComponent(S.view)}`))).json();
    if (!j.ok) throw new Error(j.error || '载入失败');
    Object.assign(S, { queue: j.queue || [], done: j.done || 0, i: 0, session: [], net: j.net || '' });
    if (S.net) $('#net').textContent = S.net;
    return S.queue.length ? render() : empty();
  } catch (e) {
    if (REMOTE) {                                                                        // 手机远程：只有两种情况——没登录 / 电脑今天没推快照
      if (e.message === 'need-login') return needLogin();
      if (e.message === 'no-snapshot') return endScreen('今天还没有队列', '电脑今天没开过，所以没生成快照。<br>在电脑上跑一次执行器（或 <code>node vocab.js publish</code>），再点重试。', '重试', boot);
      return endScreen('连不上 Supabase', `手机网络有问题，或项目的 API 暂时不可用。<br><span class="aside">${esc(e.message)}</span>`, '重试', boot);
    }
    endScreen('连不上电脑', `${esc(e.message)}<br>确认电脑上执行器开着，且手机和电脑在同一个 wifi。`, '重试', boot);
    $('#hint').textContent = '手机地址见右上「···」';
  }
}

$$('.tab').forEach((t) => t.addEventListener('click', () => { if (t.dataset.a === S.view) return; S.view = t.dataset.a; localStorage.setItem('vocab-view', S.view); boot(); }));
$('#pend').addEventListener('click', flush); $('#flushbtn').addEventListener('click', flush); $('#exportbtn').addEventListener('click', exportPend);
$('#openadd').addEventListener('click', openAdd); $('#adobtn').addEventListener('click', doAdd);
$('#ae').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAdd(); });
$('#copyNet').addEventListener('click', () => copy(api(S.net || '')).then(() => toast(TK ? '地址已复制（含令牌）' : '地址已复制')));
$('#openset').addEventListener('click', () => $('#set').classList.add('on'));
$('#lbtn').addEventListener('click', async () => {
  const b = $('#lbtn'), em = $('#lemail').value.trim(), pw = $('#lpass').value;
  if (!em || !pw) return toast('邮箱和密码都要填');
  b.disabled = true; b.textContent = '登录中…';
  try { await sbLogin(em, pw); $('#login').classList.remove('on'); $('#lpass').value = ''; toast('已登录'); boot(); }
  catch (x) { toast('登录失败：' + x.message); }
  finally { b.disabled = false; b.textContent = '登录'; }
});
$('#lpass').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#lbtn').click(); });
$$('.sheet').forEach((s) => s.addEventListener('click', (e) => { if (e.target === s) s.classList.remove('on'); }));
document.addEventListener('keydown', (e) => {
  if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName || '') || S.view === 'chat') return;
  if (e.code === 'Space' && $('#play')) { e.preventDefault(); $('#play').click(); return; }
  const n = Number(e.key);
  if (!n || n < 1 || n > 4) return;
  if (!S.answered) { if ($('.opt')) { e.preventDefault(); pick(n - 1); } }
  else { const b = $(`.rate[data-r="${rows()[n - 1][0]}"]`); if (b) b.click(); }
});
if (REMOTE) {                                                                  // 远程只有「读快照 + 写 pending」，加词/收录/造句要碰本地文件，这里就不给
  document.body.classList.add('remote');
  ['copyNet', 'openadd', 'exportbtn'].forEach((id) => { const el = $('#' + id); if (el) el.style.display = 'none'; });
  const ct = $$('.tab').find((t) => t.dataset.a === 'chat'); if (ct) ct.style.display = 'none';
  if (S.view === 'chat') { S.view = 'reading'; localStorage.setItem('vocab-view', 'reading'); }
  $('#net').textContent = '手机直连 Supabase';
  const a = $('#set .aside'); if (a) a.innerHTML = '远程模式：评分写进 Supabase 的 <code>vocab_pending</code>，回电脑跑一次 <code>sync</code> 自动合进词卡。<br>加词、收录、造句、缺口统计要在电脑上做。';
}
paintPend();
boot();
