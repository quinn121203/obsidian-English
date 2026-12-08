# scripts 说明（v26）

`vocab.js` 是唯一入口，八个子命令；`corpus.js` 管真题语料，`shengyi.js` 管熟词生义识义卡，`sents.js` 从有道拉例句，`senses.js` 建义项表并出义项题，`quiz.js` 给空卡补语境题。**都在 `英语/_系统/` 下执行**。`server.js` 只是给启动 bat 用的转发（3 行）。

```bash
node scripts/vocab.js mine     # 笔记 → 卡片（错题 / 写作例句 / 句型）
node scripts/vocab.js serve    # 执行器：电脑 + 手机（同 wifi），启动时并入收件箱、顺带发布队列快照
node scripts/vocab.js speak    # 口语诊断 JSON → 词卡 / 缺口 / 台账
node scripts/vocab.js sync     # 本地 ⇄ Supabase：日志上行 / 词卡索引 / 待合并下行 / 发布队列
node scripts/vocab.js publish  # 只把今日四类队列打包成快照推上云（手机外网用）
node scripts/vocab.js add      # 批量加词：--file 清单.json（term/zh/exams/priority/distractors/example）
node scripts/vocab.js ex       # 只写主例句 + 译文：--file 例句.json（term/en/zh），不动释义/选项
node scripts/vocab.js backup   # 快照 词汇/ + cards/ + logs/ → _系统/backup/（--keep 10 控制份数）
```

另外几个配套脚本：

```bash
node scripts/sents.js --n 60 --dry-run         # 有道拉例句 + 筛难度/义项 → _系统/tmp/（喂给 ex）
node scripts/quiz.js --pool 210                # 空卡补题：抽可补词 → sents.js → --pick --emit → cards/quiz.json
node scripts/senses.js --n 20 --emit           # 义项表 → 一义项一题（--all 全量）→ cards/senses.json
node scripts/shengyi.js                        # 熟词生义 → 语境识义卡
node scripts/corpus.js build                   # 真题 jsonl → 语料/真题/ + 真题-词卡.json
```

v25 → v26 的变化：**义项卡的配额追上进水口**。每个词平均带出 2.79 张义项卡，一天学 9 个词就是 25 张的进水口，
而 `sn` 一直硬编码 9 张/天 —— 每天净积压 16 张，义项永远追不上已经学过的词。现在三个专项配额都进 `rules`
（`snCap` 20 / `syCap` 6 / `drillCap` 3），并把 `LIMIT0.reading` 从 55 提到 60：义项从 9 → 20 张，新词仍是 9 个，
没有被挤掉（reading 5 + listening 2 + writing 1 + speaking 1），代价是队列从 81 张涨到 92 张。

v19 → v20 的变化：**例句能批量回填了**。`ex` 只碰 `**主例句**：` 与 `**例句译文**：` 两行，不重建选项、
不覆盖释义、不动考纲 —— 之前想靠 `add --update` 补例句，会把 custom 卡手配的 `distractors` 换成随机池；
而且旧卡模板里已有一行空 `**主例句**：`，`add` 的追加写法会在文件尾部多写一行，`field()` 只读第一处 ⇒ 永远读到空。
现在 `setMain()` 就地填那一行（`add --update` 也走它，不再追加）。

v18 → v19 的变化：**手机能脱离电脑练了**。`publish` 把当天四类队列打成一个 jsonb 快照写进 `vocab_queue` 表
（`buildQueue` 那套义项 / 辨析 / 笔记挖空 / 轮转算法只在电脑上跑，手机不复刻）；手机打开 GitHub Pages 上的页面时
自动进「远程模式」（`location.protocol === 'https:'`），读快照、把评分写进 `vocab_pending`，回家跑一次 `sync` 就合进词卡。
`serve` 启动和 `sync` 末尾都会自动发布一次；电脑整天没开 ⇒ 手机明确提示「今天还没有队列」，不瞎出题。

v17 → v18 的变化：**代码减半、行为不动**。`vocab.js` 773 → 495 行（有效代码 717 → 443），三处去重：① 日志扫描收成一个 `scanLogs()`（原来笔记卡 / 听力 / 义项各扫一遍）；② 词卡解析加了 mtime 缓存 `doc()`，2615 张卡不再每次排队重读；③ 模板填充收成一个 `fillTpl()`，`state` / `rebuild` / `store` 全部一行化；④ 目录名与错题字段挪到 `_系统/config.json` 的 `dirs` / `rules`（不改代码就能换 vault 结构）。自检 4134ms → 40ms（索引命中）/ 1550ms（强制重扫），四类队列、缺口、优化规则、8 类写操作与 v17 **逐字节一致**。
v16 → v17 的变化：阅读多了两种卡 —— **义项卡**（词的每个义项单独测、单独排期，存在 `state.senses`）和**辨析卡**（`relCards()` 把词卡里的 `[[词]]（区别：…）` 变成挖空选词题，写进 `cards/rel.json`）；笔记卡改成**到期才出**，辨析卡每轮最多 3 张；选项打乱收成一个 `mix()`。
v15 → v16 的变化：**写作的题不再由脚本出，从你的写作 / 口语笔记里挖**（`noteDrills`：`> 句子 **词** 句子` → 填空或造句，按句子 hash 交替；`① **句型** → 中文` → 句型造句）；写作队列把填空和造句**交错**排；阅读题干上多一块**语境**（`ctx()`）；写 / 说 / 聊完多一个**优化 → 收录**闭环（`polish` 21 条本地规则 + `collect` 写回原笔记）；听力曲线丢失时的回填**兼容旧日志格式**，并且和笔记卡共用一次扫描。
v14 → v15 的变化：写作改成挖真句子（`writing.json` 的 `sample`），加词自动正反双链，听力播放键在听写模式下也能点。
更早删掉的：`sync`（并进 `serve` 启动）、`tune`（一次性迁移，已跑完）、`import`、`POST /api/inbox`、评分前备份、`reports/*.log`。

## 状态：一个文件

`logs/state.json`

```json
{ "n": 2615, "newest": 1796354070448,
  "words": [["abandon", 2, 1, "2026-12-07"]],
  "notes": { "read-…-Q4": { "level": 2, "streak": 1, "due": "2026-12-07", "last": "2026-12-04", "ability": "reading" } },
  "senses": { "s-promise-0": { "level": 2, "streak": 1, "due": "2026-12-08", "last": "2026-12-05" } },
  "audio": { "foundation": [1, 0, "2026-12-06"] } }
```

- `words` 是 `[term, level, streak, due]` 四元组，**2615 张词卡的调度都在这里**，不再一卡一文件去读
- `notes` 是笔记卡的调度（错题 / 辨析 / 义项 / 写作填空 / 造句 / 旧词回炉），它们没有自己的笔记，只能放这儿；义项卡 key 是 `sn-<词>-<n>`，和辨析卡、识义卡走同一条曲线
- `audio` 是听力单独一条曲线，不写词卡 frontmatter
- `n` + `newest` 是缓存指纹：词卡数量 + 最新 mtime。对不上（你在 Obsidian 里改了卡）就全量重扫一次
- **`notes` 和 `audio` 丢了都能长回来**：`scanLogs()` 扫 `logs/review-*.jsonl`（append-only），笔记卡按 `cardId`、听力按 `term`（旧行是 `wordId` / `reps`，也认）。一次扫描同时回填笔记卡 / 听力 / 上行日志
- 复习一张词卡时**同时**写 md 的 frontmatter（Dataview 要用）和 `state.json`，互不覆盖

实测：`/api/queue` 端到端 625ms → 261ms（其中静态文件本身就占 ~200ms，纯计算从 ~400ms 降到 ~15ms）；v18 起词卡解析带 mtime 缓存，纯计算再降到 ~10ms 以内，并且换词只重读那一张卡。

## 调度

`next(level, streak, rating)`，一个函数说完：

| rating | level | streak | 间隔（按当前 streak 查表） |
|---|---|---|---|
| again | 0 | 归零 | 1 天 |
| hard | 1 | **不变** | 4 天 |
| good | 2 | +1 | 1 / 4 / 10 / 25 / 50 / 180 天 |
| easy | 3 | +1 | 2 / 6 / 15 / 35 / 70 / 240 天 |

三条约束，都是拿一年期模拟换来的，别随手改回去：

- **hard 不归零。** hard 是「想起来了但费力」，不该比 good 更狠。老版本把它当 again（streak 归零、2 天后再来），
  而真实数据里 hard 占 25.5%、again 占 20.4% —— **46% 的复习把词打回 1-2 天循环，永远出不去**。
- **阶梯要拉到 6 档。** 老版本 good 封顶 15 天、easy 封顶 25 天，每个词永久占位。按 8 新词/天模拟，
  一年后日复习 758 张（3-4 小时也做不完）。拉长到 180/240 天后，同年稳定在 111-145 张。
- **180 天 = 休眠（等效毕业）。** 间隔到 180 天就不再进日常队列（`buildQueue` 只取 `due <= 今天`），
  位置让给新词。答错会自动从短间隔重来，所以不是永久删除。

**专项卡（辨析 `r-` / 识义 `sy-` / 义项 `sn-`）答对即毕业**：`record()` 里对这三类前缀，
`good`/`easy` 直接把 due 推到十年后。它们是「认知拓展」不是「记忆维持」，答对一次就够，
之后靠词卡本身复习。不这么做，4032 张义项卡跟着走间隔曲线，单它们就要吃掉 300+ 张/天。

四种能力共用这一份 `next`，落点不同（词卡 md / `notes` / `audio`）。

## 队列（`buildQueue`）

四种排队理由，就是优先级：

```
笔记卡（错题 / 辨析：没测过或到期才出，不再「全上」）
  → 义项卡（senses.json 的 sn-*，到期才出，每轮最多 `rules.snCap`（20）张，同词一轮只出一种义项）
  → 缺口（词汇/缺口/ 里有档案且 streak < 3）
  → 到期（due ≤ 今天，烂得最久的先上）
  → 新词（level 0 且没有 due，吃剩下的额度）
```

四档是**轮转取牌**（`note, due, gap, new, note, due, new`），不是抽干一档再下一档 —— 之前会出现连做 21 张同篇错题。
再加一条**同源节流**：上一张的 `src`（错题文件名 / 笔记路径 / `w-term` / `ru-term`）和候选一样就跳过，同一篇的题不会连着出。

**笔记卡现在受调度管**：`notes` 段有 `due` 的，没到期就不出。97 张辨析卡因此不会一次糊上来；再加一条硬顶——辨析卡每轮最多 3 张。

**义项卡只有一条路**：`senses.json` 里的 `sn-<词>-<n>`，`from=drill`，进度记在 `notes` 段。到期才出，每轮最多 `rules.snCap`（20）张，同一个词一轮只出一种义项。原来还有一条「把词卡核心义拆成 `s-*` 再单独记 `state.senses`」的老路径，两套口径并存、同词一天出两道义项题，且那个段的读法和写法对不上（一练就崩），已整条删除。

写作那条线单独排：`reuse`（旧词回炉，最多 6 张）在前，剩下的按「逾期 → level 低 → hash」，然后把 `fill` 和 `write` **交替插花**（`A/B` 两摞轮流取），前 12 张是 `write fill write ×3 …`——不会连着十张同一种。

- 笔记卡排最前是刻意的：它跟你昨天做错的题直接相关，且总量有限，一两周就消化完
- 新词有**全局配额**（`rules.newTotal`，默认 9，四科合计），占不满的份额自动转给别的科 —— 见 `## 新词限流`
- 练过、没到期、也不是缺口 → 不进队列，不打扰；所以熟词一休眠（间隔到 180 天），位置自动让给新词
- 想一天多做几张：`serve --limit 50`（`limit` 是每科上限，不是必须量）

## 写作卡从哪来（`writingCards`）

两个来源合起来就是一整个写作队列：

| 来源 | 规则 | 产出 |
|---|---|---|
| `app/cards/writing.json` | 每条 `term / sample / prompt / checks`，`sample` 必须出现 `term` | `kind: write`，`prompt` = 中文场景，答完给参考句 + 拼写 + 搭配 |
| `写作/**`、`口语/**` 里的引用行 | `> The number of tourists **dropped dramatically** in 2009.` | `kind: fill`（这句挖掉那个词，中文提示）或 `kind: write`（给中文提示，自己写一句），由 `h32(文件+句子) % 2` 决定 |
| 同上文件里的句型行 | `① **... dropped dramatically ...** → 变化动词 + 幅度副词` | `kind: write`，`pattern` 是句型里的关键词，答完给「结构 / 出自」 |
| `state.json` 里 `level ≥ 1` 的词（`reuseCards`） | 按 `h32(今天+词)` 抽，例句从词卡 / 写作卡 / 听力卡 / 阅读卡四级兜底 | 「用 X 说一件你自己的事」 |

采集门槛（宁缺毋滥）：整句英文（不含中文）、不少于 5 个英文词、长度 40–240、`**词**` 不在行首 6 字符内、目标词是 1–2 个英文单词且在句子里出现。句型行的 `pattern` 至少 2 个 ≥4 字母的实词，且不能含中文。

卡片 id 由内容算出（`d-<hash>` / `p-<hash>` / `w-<term>` / `ru-<term>`），所以重跑永远同一批 id，调度历史不会丢；**改了句子措辞 = 新 id = 历史清零**，这是刻意的。

## 阅读卡（`mineMistakes` / `stock`）

`mine`（`serve` 启动时自动跑一次）做两件事：错题 → `cards/mined.json`，词卡里有「例句 + `[[词]]（区别：…）」的 → `cards/rel.json`。两者都是按内容算 id，重跑幂等。

`阅读/**/*错题*.md` 按 `^## Qn$` 切块，取 `**题目**` `**原文**` `我的答案` `正确答案` `**错因**`：

- `kind: choice`，选项 = 正确答案 + **你当时的错答** + 同篇其他题答案，题面里的 `(a / b)` 候选括号清掉（选项已经给了）
- **原文整段直接显示、不挖空**；要填的是题面那个空。答完原文里答案词 `<mark>` 高亮
- 题干上另有一块**语境**（`ctx()`）：反应式卡（`kind: choice`）先给一句带这个词的真句，**答之前就能在句子里认词义**；答完若有原文，整块换成原文
- 释义来自词卡 `**核心义**`，没有词卡就退回正确选项

### 义项卡（`senses.js` → `cards/senses.json`）

一句一义项，一义项一题。数据不是从核心义反拆，而是**柯林斯每条例句自带的义项标注**（`senseZh` + 词性 N-COUNT / V-T / ADJ），所以义项天然有语境、译文、词性、常用度（柯林斯给的顺序就是常用度）。

- `node scripts/senses.js --all --emit` 全量重建（读 `_系统/tmp/yd-cache`，首次要拉 3000 词）；`--n 30` 只抽样出报告
- 只有 1 个义项的词不出题（没有「义项之间选哪个」这回事，会退化成普通识义题）
- 选项 = 本义项 + **至多 1 个跨词性**的兄弟义项 + 同词性别词义项补足到 4 项
  - 同词性义项不进选项：中文释义字面不重合也可能同义（`advantage` 优势 / 有利条件），放一起两个都对
  - 干扰项**必须和答案长度接近**（差 ≤3 字），再按「长度最接近 → 哈希打散」排序 —— 否则「放弃(想法或思想方式)」这种一眼可排除，等于没有干扰；更早的版本没限长度，导致 52% 的题挑最短就能答对
  - 凑不满 4 项的义项宁可不生成
- 答完 `reveal` 给「全部义项（带词性）+ 该义项的译文」，`zh` 是答案义项

### 辨析卡（`relCards` → `cards/rel.json`）

词卡里的 `[[pledge]]（区别：promise 口头书面都行；pledge 更正式）` 就是题源。`mine` 扫一遍词卡，凑齐「例句 + 区别说明」的写进 `rel.json`（当前 97 张）：

- 例句：词卡主例句 → 没有就用 `sampleIdx()` 里这个词在你其它卡片中的那句
- 选项 = 本词 + 至多 2 个有关系说明的词 + 补足到 4 个的**同词性**干扰词（`kindOf()` 按后缀判名词/动词/形容词/副词）
- `kind: choice` + `stem`（挖空句），前端把它渲染成「挖空句 + 这句里该用哪一个？」
- 进度进 `notes` 段（`r-<词>`），不走词卡进度

听力两套练法，`localStorage['vocab-lmode']` 记住选择：`dictate`（默认）给挖空句 + 输入框，判 `term`，差一个字母判「差一点」；`choose` 是「听句子选中文意思」。听力进度单独存 `audio` 段。

## 优化 → 收录（`polish` / `collect`）

`POST /api/polish {text, term}` → `{ok, issues:[{bad,msg,fix}], better, words}`

本地 21 条规则，不联网，按顺序扫一遍，命中就记一条 issue 并改写：

`very + 动词` · `according to me` · `discuss about` · `emphasize on` · 不可数名词复数 · `make a progress` · `pay attention on` · `depend of` · `be consisted of` · `there have` · `there are + 不可数` · `people is` · `everyone are` · `although…but` · `because…so` · `in the nowadays` · `a lot of`（可数→many / 不可数→a great deal of / 代词→many of）· `etc.` · `more and more`（形容词→increasingly / 不可数→increasing / 名词→an increasing number of）· `the number of … are` · `a number of … is` · `many of them is` · 缩写。
末尾再补：中文没换掉、太短（< 6 词）、句末标点、句首大写、没用上目标词。改写永远不改你写的原句本身（只用于展示和收录时的「改为」）。

`POST /api/collect {ability, text, better, term, note}` → `{ok, wrote, file}`（`wrote` 为 `false` = 那行已经存在，不重复写）

| 情况 | 写到哪 |
|---|---|
| `note` 是 `写作/` 或 `口语/` 下的真实路径（且不含 `..`） | 就写那篇的 `## 我的造句` |
| `ability: speaking` 或 `chat` | `口语/我的口语/YYYY-MM.md` |
| 其它 | `写作/我的造句/YYYY-MM.md` |

行格式 `- 2026-12-05 用 term：你写的（改为：改后）`，**只追加、不覆盖**，同一个文件里完全相同的行不重复写。`/api/sentence` 是它的旧入口（等价 `collect({ability:'writing'})`）。

## serve

```bash
node scripts/vocab.js serve --port 8787 --limit 30 --open
node scripts/vocab.js serve --local        # 只绑 127.0.0.1，手机连不上
node scripts/vocab.js serve --no-token     # 关掉令牌校验（默认读 config.serveToken）
node scripts/vocab.js serve --token=abcd   # 临时换一个令牌
```

监听 `0.0.0.0`，启动时打印局域网地址（网页右上「···」也能看/复制）。手机连同一个 wifi，浏览器输那个地址即可：
**手机上的评分直接写回电脑里的 `词汇/词卡/*.md` 和 `state.json`，不经过任何云端。**

`config.json` 里的 `serveToken` 非空时，所有 `/api/*` 必须带令牌，否则 **401**：

- 方式一：地址后面加 `?token=xxxx`（启动打印的链接已经带好，手机直接点/输）
- 方式二：请求头 `x-vocab-token: xxxx`

静态资源（页面本身）不受限，所以页面能打开但数据取不到。**公共 wifi 下务必设令牌**，否则同网任何人都能读写你的词卡。留空或 `--no-token` 则不校验。

局域网地址会自动跳过代理的 TUN 网卡（`198.18.0.0/15`、`169.254.0.0/16`），优先取 `192.168.*` / `10.*` / `172.16-31.*` —— 否则手机上那行地址会指向代理网卡、根本连不上。

| 接口 | 说明 |
|---|---|
| `GET /api/queue?ability=reading\|listening\|writing\|speaking` | 队列 + 今日已练 + 手机地址（写作会带 `missing` 提示） |
| `GET /api/gaps` | 缺口账本 |
| `POST /api/review` | 单条，或 `{batch:[...]}` 批量补交（逐条 try，坏的进 `fail`） |
| `POST /api/add` | 加词：建卡 + `custom.json` + 自动双链 + `state.json` 补一行 |
| `POST /api/polish` | 21 条规则挑错 → issue 列表 + 改后整句 |
| `POST /api/collect` | 收录一句 → 回原笔记 / 我的造句 / 我的口语 |
| `POST /api/draft` | 对话页「存草稿」→ `_系统/inbox/口语-<日期> <时分>.md` |

所有 POST 走同一个 `guard()`：抛错就 `400 {ok:false,error}`，前端只认 `ok`。

前端断网时把评分存在 `localStorage`，回网自动补交；永远连不上就「导出 .jsonl」→ 丢进 `_系统/inbox/` → **下次 `serve` 启动自动并入**（`mergeInbox()`，并完移进 `logs/synced/`）。

## speak

```bash
node scripts/vocab.js speak --in _inbox/diag-2026-12-04.json
cat diag.json | node scripts/vocab.js speak
```

模型只产 JSON，**落盘全交给命令**：手写 frontmatter 会写坏，也没法去重。

| 输入字段 | 说明 |
|---|---|
| `gaps[].en` | 词典原形。含 `\ / : * ? " < > \| [ ] # ^` 或超 60 字符会被拒 |
| `gaps[].prompt` / `sample` | **两项都给才建口语卡**；`sample` 必须出现该词（容忍 `-s/-ed/-ing`） |
| `grammar[]` / `upgrades[]` | 只进台账（月度 `logs/speaking/YYYY-MM 口语台账.md`，带 hash 幂等标记） |
| `ratings[]` | 走 `record()`，和网页评分同一条路径 |

落点：`词汇/词卡/<en>.md`（没有就按模板建）、同卡 `## 口语卡壳（自动追加）`、`词汇/缺口/<en>-缺口.md`、`app/cards/speaking.json`、`logs/speaking-YYYY-MM.jsonl`。

## 加词：`add` 批量 / 执行器单个

**批量**（词表导入走这条，不起服务、不碰 HTTP）：

```bash
node scripts/vocab.js add --file 清单.json --dry-run     # 先看会入几个、几个缺释义 / 缺干扰项
node scripts/vocab.js add --file 清单.json               # 只补新词，已存在的跳过
node scripts/vocab.js add --file 清单.json --update      # 覆盖干扰项 / 考纲，但不动手写释义
```

清单是 JSON 数组，每条：

```json
{ "term": "effect", "zh": "影响，效果，作用", "exams": ["cet4", "ielts"],
  "priority": "core", "distractors": ["临时的，暂时的", "详尽的，周密的", "可选的，非强制的"],
  "example": "Her words had a magical effect on us." }
```

- `exams` 收数组或 `"toefl, gre"`，只认 `gaokao/cet4/cet6/ielts/toefl/gre/tem4/tem8`
- `distractors` 必须 3 个同词性错项；缺的时候会退化成 `poolZh()` 随机抓，命令末尾会报「缺干扰项 N」
- `--update` 不会覆盖 `**核心义**`（防止词典简义盖掉你手写的多义项），要改释义加 `forceZh: true`
- 卡在但 `state.json` 里缺词的，会自动补回 state —— 这是「卡建了却永远不出题」的隐形坑

**单个**：执行器里点「··· → 加一个词」或对话页的「加词」，走 `POST /api/add`，字段同上（JSON body）。

两者落点一致：

- 新建 `词汇/词卡/<词>.md`（按 `_系统/templates/word.md` 的**空值行**填，不是 `{{}}` 占位符）
- 卡片写进 `_系统/app/cards/custom.json`（单独一个文件，重抽 core 卡不会覆盖）
- **自动双链**：例句里出现的、库里已有的词，写进新卡的 `## 关系网络（自动建立）`，同时给旧词卡补一条「反向关联」
- `state.json` 补一行，加完就在「阅读」的新词最前面；例句留空就 `sampleFor()` 从你自己的卡片里捞一句
- 释义取「你填的 → 词卡已有的 `核心义`」，**两个都空就报错、不建卡**：v16 之前这种情况会把选项退化成「英文词 + 中文干扰项」，那张卡永远做不对
- 干扰项 `poolZh()` 先取同能力的卡，不够再抽词卡核心义，**只放中文**，长释义截到第一个分号前

## 辨析卡从哪来（`relOfText` + 语义场）

一张卡要变成辨析卡（句子挖空、选项是同族词），必须同时满足：**有主例句** + **有「区别」关系**。

- 「区别」先读卡自己的 `## 关系网络`：`[[X]]（区别：……）`
- 不够 2 个时，从 `词汇/语义场/*.md` 的 `## 辨析` 段补（`- **词**：……`）。53 个 hub 按 mtime 缓存，
  同语义场里**辨析文字点了这个词名的优先**，其余按 `h32` 稳定取，所以同一张卡的干扰项不会今天一套明天一套
- 干扰项近形词会被剔掉（`near()`：前 4 字母相同且长度差 ≤2，比如 `connexion` vs `connection`）—— 否则等于给两个正确答案；
  但语义场里明确列出的 `option/optional`、`classic/classical`、`historic/historical` 这类**词性/词义真辨析对**保留，那是考点本身

现在 154 张辨析卡（接入前 97）。**上限卡在主例句**：2951 张卡只有 51 张有主例句，光接语义场补不出来。

## 熟词生义识义卡（`shengyi.js`）

```bash
node scripts/shengyi.js               # → app/cards/shengyi.json + 就地修 custom.json 里的熟词生义卡
node scripts/shengyi.js --dry-run
```

**考点不是「X 是什么意思」，而是「X 在这一句里是什么意思」。** 熟词生义词你本来就认识（address=地址），
考的是它在这句里变成什么（address=着手解决）。所以：

- 题面 = 真题原句（前端 `markW` 把目标词加粗）+ `句中加粗的 address 是什么意思？`
- 四个选项 = **生义（正确）** + **熟义（第一个干扰项，这才是真正会混的）** + 2 个别的词的生义/熟义短释
- 解析 = 生义 / 熟义 / 出处 / 记忆钩子 / 原句
- 干扰项**同词性优先**（动词释义配名词释义一眼可辨），再按 `h32(term+选项)` 稳定取，不会今天一套明天一套

两份数据分工，一个词只出一个识义题：

| 词的情况 | 载体 | 进度 |
|---|---|---|
| 库里**没有**这张卡（基础词，CET4/星火词表都不收） | `custom.json` 里那张，**就地改** question/options/reveal | 词卡 SRS（new/due 池） |
| 库里**已有**词卡 | `cards/shengyi.json` 新建一张（`id: sy-<term>`） | `notes` 段（`from: drill`） |

队列里识义卡走单独的 `sy` 桶，**每轮最多 6 张**，不与辨析卡抢 `note` 槽位。

书本原文很脏（`①容积，容量 ②数`、`chalk sth. up to把某`、`on paper仅照字面看`），`pickZh()` 会去序号/箭头/前导英文短语，
剥完少于 4 个汉字的直接丢，短语型生义（含 `sth./sb.`）整条跳过 —— 这类做不成「句中这个词什么意思」的题。

## 新词限流（`rules.newTotal` / `rules.newSplit`）与每科上限（`LIMIT0`）

管的是**四科加起来一天进多少新词**，不是每科多少。`newCap` 那个老参数（每科 20）是它的兜底上限。

`publish` 分两趟：先对四科各跑一次 `buildQueue(…, 'probe')` 问「今天想要多少新词」，再用 `allocNew()` 按 `newSplit`（reading 5 / listening 2 / writing 1 / speaking 1，合计 = `newTotal` **9**）分配，某科要不了那么多（复习已占满、或库存不够）就把余量轮补给还想要的科。

「想要多少」= `min(库存里 level 0 且没 due 的词数, limit − 已有复习张数)`。所以：

- 复习少 → 新词多吃，队列长度稳定在 `limit`
- 复习多 → 新词自动饿死，先还债
- 熟词一休眠（间隔拉到 180 天）→ 不占位置 → 新词配额自动补进来

**每科上限**在 `LIMIT0`：reading 60 / listening 18 / writing 10 / speaking 12（合计约 100，实际约 92 张）。
老版本四科都是 40，reading 装不下「复习 39 + 专项 18 + 新词 7」，新词会被挤成 3 张。
reading 从 55 提到 60 是为义项卡让位：11 张笔记 + 21 张到期已经占了 32，义项 20 张需要 52，
留在 55 只能给新词剩 3 个名额（实测 `quota.want.reading` 从 8 掉到 3），新词会被整体挤到听力/写作去。

`quota = 0` 也要截断（`quota >= 0` 判断）。老写法 `if (quota > 0)` 让配额 0 的科目把全部新词放进队列，
还挤掉了到期复习 —— 实测漏出 18 张新词（配额只有 9）。

实际分配会写进快照的 `payload.quota`，`publish --dump` 能直接看到 `want` 与 `given`。

**副作用**：队列总张数会随复习量浮动（今天 44+17+7+11 = 79 张），不是 bug —— 以前是每科硬灌新词凑满 30 张，一天 66 个新词记不住。

想调总量：改 `config.json` 的 `rules.newTotal`（单科兜底仍是 `newCap`）。

## ex（只写例句）

```bash
node scripts/vocab.js ex --file 清单.json            # 只补空的主例句，已有的跳过
node scripts/vocab.js ex --file 清单.json --force    # 覆盖已有例句
node scripts/vocab.js ex --file 清单.json --dry-run
```

清单是 `[{"term":"basic","en":"The basic unit of society is the family.","zh":"社会的基本单位是家庭。"}]`。
只动两行：`**主例句**：`、`**例句译文**：`（没有译文行就插在主例句下一行）。**不碰**释义、选项、考纲、干扰项。
跑完会打印「有主例句 X / 总卡数」，这就是主例句覆盖率。`ex` 不做删除 —— 想撤掉某张卡的例句要手改 md。

带真题元数据时多写一节：字段加 `src`（出处）、`sheng`（生义）、`shu`（熟义）、`note`（记忆钩子）→ 在卡尾追加
`## 熟词生义（真题）`，一行一条，重复跑不会写两遍。这批数据来自 `corpus.js` 生成的 `_系统/词表/真题-词卡.json`。

## sents（从有道拉例句）

```bash
node scripts/sents.js --n 60 --dry-run        # 分层抽样 60 张（core 5 / exam 3 / scene 2 的比例），只出报告
node scripts/sents.js --terms abandon,ability # 指定词
node scripts/sents.js --file 清单.json        # 指定清单
```

产物在 `_系统/tmp/`：`sents-report.md`（人看）、`sents-pick.json`（直接喂 `ex`）、`yd-cache/`（原始候选缓存，重跑不重复请求）。

**四个来源的质量差得很远**，权重按这个排：

| 来源 | 字段 | 有译文 | 特点 |
|---|---|---|---|
| 柯林斯 | `collins.collins_entries[].entries.entry[].tran_entry[].exam_sents.sent[]` | ✓ | 词典编者写的整句，几乎无专名，最像词卡该有的样子。**优先用这个** |
| 词典 | `blng_sents_part['sentence-pair']` | ✓ | 只有 3-4 条，偶尔有翻译腔（`supply-side structural reform`） |
| 权威 | `auth_sents_part.sent` | ✗ | FORBES / UNESCO / CNN 摘句，**专名密度高、缺上下文**（`The Abstract Expressionist painter Clyfford Still numbered his canvases…`），只做兜底 |
| 媒体 | `media_sents_part.sent[].eng` | ✗ | VOA 音频片段，句子在 `eng` 字段（不是 `foreign`），无译文 |

**难度** = 句中除目标词外还含几个你词库里的词（0 / 1 / 2 / ≥3），与 `vocab-import` skill 里的定义一致。1-2 最佳，0 偏浅，≥3 偏难。

**义项判断**（这是这套脚本唯一容易出偏差的地方，也最值钱）：

1. 柯林斯每条例句都跟着一段英英释义，末尾有中文（`…it soaks it up or takes it in. 吸收 (液体、气体等)`）。取这段中文跟卡片 `**核心义**` 的**首段**（`/` 之前）做 2-gram 比对，重合度高说明这条例句用的就是主义项。
2. 只靠 2-gram 不够：中文近义词常常零交集（`转向` vs `转换`），所以 `sm=0` 只轻罚 -12，让来源/长度/专名主导排序。
3. 再加一道**词性**闸：`ec.word[0].trs` 每个元素是一段「词性. 释义」，用**单字重合**（中文义项的词根是单字）判断卡片首段属于哪个词性；例句的柯林斯 `pos`（`V-T` / `N-COUNT` / `ADJ`）对不上就 -26。词典/权威源没有 `pos`，用上下文兜底：目标词前是冠词或形容词（`a` / `the` / `-less` / `-ous` / `-ive`）就判名词。
   > `switch` 就是这么修对的：卡首义是「转换，改变」(v.)，原先选到 `He flicked a switch`（名词·开关），加上词性闸后换成 `will switch over to digital television`。

**已知天花板：卡的义项排序错了，脚本救不了。** 有些卡把次要义项排在 `/` 前面（`component: 组成的 / 组成部分`、`defect: 变节 / 缺陷`），因为 `add` 是按有道词性顺序拼接的，不是按考频。这类卡要么改首段，要么例句就会跟着错义项走。`sents.js` 会在报告里标 `⚠疑偏差`。

> 这个天花板已经被 `senses.js` 绕过了：它不再看卡片的 `**核心义**`，直接用柯林斯每句自带的 `senseZh` 定义项（见下文「senses」一节）。`sents.js` 的角色退到「给词卡补一句主例句」。

跑完看报告，确认没问题再喂 `ex`：

```bash
node scripts/vocab.js ex --file _系统/tmp/sents-pick.json --dry-run
node scripts/vocab.js ex --file _系统/tmp/sents-pick.json
```

## quiz（空卡补题：给没题目的词卡配一道语境题）

```bash
node scripts/quiz.js --pool 210                                   # 从「没题可出」的空卡里抽 210 词 → _系统/tmp/pool.json
node scripts/sents.js --file _系统/tmp/pool.json --n 210          # 拉例句 → _系统/tmp/sents-pick.json
node scripts/quiz.js --pick                                       # 校验 + 出 _系统/tmp/quiz-preview.md（不写卡）
node scripts/quiz.js --pick --emit                                # 写入 _系统/app/cards/quiz.json
```

**为什么要它**：词库 3038 张词卡里只有 624 张有题目（`reading/listening/writing/speaking/custom` 五个题库），
`stock()` 只读题库，于是 2414 张词卡永远进不了队列 —— 新词供给只有 592 个，9 张/天只够 66 天。
补题这一步把空卡变成能出队的题：一张题 = 一句真例句 + 「句中 X 的意思是」+ 4 个中文释义。

**不算在可补池里的词**：已经有任何题目的（避免同词两题）、`senses` / `shengyi` 覆盖的（它们的释义题天天在出）。
2026-12-08 实测：空卡 2414 − senses 覆盖 1116 − 熟词生义 61 = **可补池 1246**（core 40 / exam 1200 / scene 6）。

**答案取哪一段**（这是唯一会「教错」的地方）：卡片的 `**核心义**` 是多义串（`counter: 柜台；计数器；筹码`），
句子里用的往往不是首义。所以：

1. 先用柯林斯给的 `senseZh`（这句所属义项的中文）对核心义**逐段**打分，3 分/2-gram 重合；
2. 再用整句译文复核，2 分/整段字面命中、1 分/首字命中；
3. **最高分与次高分相同就跳过**（判不出是哪个义项，宁可不出）；
4. 只认「整段命中」和「2-gram 命中」，不认单字：`fuel`（加油 vs 加剧）、`surgery`（手术室 vs 心脏手术）
   都是靠一个单字过关的错答案，改成单字只给 1 分后自动变成平局被丢掉。

跳过原因会按条数汇总打印（`anchored=0` / 两个义项都能对上 / 词性不符 / 干扰项凑不满），
明细和逐张例句在 `_系统/tmp/quiz-preview.md`。

**干扰项**：同词性优先（`kindOf` 后缀判词性，语文上更近）、长度差 ≤2（长度不成线索，也不会全是四字凑数）、
排除与答案有 2-gram 重合或互为子串的、滤掉 `【名】` 这类脏释义。四项等长只剩 5%，答案最短 45% / 最长 32% ——
长度基本不构成提示。

**已知限制**：

- 有道没有例句的词出不卡（`consequently` 之类抽象词例句够，反而没问题；个别专有名词拉不到）；
- 卡的 `**核心义**` 本身排错时（`component: 组成的 / 组成部分`）这道闸只能拦、不能纠；
- 一张卡只出一题，同一词的第二义项不重复出（那是 `senses` 的活）。

## senses（义项表 · 一义一句一题）

```bash
node scripts/senses.js --n 20 --emit      # 抽样 20 词看效果，写 cards/senses.json
node scripts/senses.js --terms account    # 指定词
node scripts/senses.js --all --emit       # 全量（3038 词，首次约 30-40 分钟，之后走缓存）
```

产物：`_系统/tmp/senses-report.md`（人看）、`_系统/tmp/senses-table.json`（平铺义项）、`_系统/app/cards/senses.json`（题目）。

**为什么要有这一步**：`vocab.js` 里本来就有「按义项出题」的机制（`sensesOf` 拆核心义、`senseCard` 按义项出、`state.senses` 按 `s-词-序号` 分进度），但它是从卡片那行 `**核心义**` 字符串反拆的，而那一行是 `add` 按有道词性顺序拼接的产物 —— `account` 的核心义是「说明原因；占 / 记述；解释；账目」，**最常用的「账户」根本不在里面**。义项集合本身不可靠，按它拆出来的题就没意义。

**正确的数据源是柯林斯例句自带的两样东西**：`senseZh`（这句用的是哪个义项）和 `pos`（`N-COUNT` / `V-T` / `ADJ`）。

```
账户    Some banks make it difficult to open an account.
客户    All three Internet agencies boast they've won major accounts.
报道    He gave a detailed account of what happened on the fateful night.
```

所以义项表不需要匹配算法：**一句一个义项，自带语境、译文、词性，柯林斯给的顺序就是常用度**。

**四条处理规则**（都是踩过坑定下来的）：

1. **只取 `N-/V-/ADJ-/ADV-` 的词义**，`PHRASE`（`on no account` / `by all accounts`）不进词义题，报告里单列，将来做搭配用。
2. **义项合并：去标点后完全相同，或一方是另一方的子串**。`front` 的「前面 / 前面的」、`appeal` 的「吸引力 / 有吸引力」合成一张；`active` 的「好动的 / 积极主动的」**不合并**（只共享「动的」两个字，是两个意思，合了就把义项吃掉了）。
   > 早先按「共享一个双字就合并」，`好动的` 把 `积极主动的` 吞了 —— 合并规则宁可保守，误合并比不合并糟。
3. **只有 1 个义项的词不出义项题**。没有「义项之间选哪个」这回事，题目会退化成「这词什么意思 + 3 个语义无关的干扰项」（`abundant` 配「阴冷多雨的」），比原来的卡还差。这类词继续走 `custom.json` 的普通卡。
4. **选项优先用这个词自己的其他义项**（最多 2 个），不足才拿别的词同词性的补，且长度差 ≤3。这样 `court` 是「法庭 / 球场 / 王宫 / 讨好」，考生必须靠语境判断 —— 这才是义项题该有的样子。

**和 `shengyi.js` 的关系**：`shengyi` 是星火真题那 153 个词的人工标注（生义 / 熟义 / 出处），质量最高，**优先**；`senses` 覆盖剩下的词，自动生成。两者按 `term` 去重，同一个词不会出两道识义题。

**已知限制**：字面完全不重合但同义的义项抓不住 —— `advantage` 的「优势 / 有利条件」会同时出现，两个都对。这类只能靠练习中暴露后手工修。义项题的天花板是柯林斯的义项标注质量，`fix`（书上没配句）这类词直接跳过。

## corpus（真题语料）

```bash
node scripts/corpus.js build          # _系统/词表/真题/*.jsonl → 语料/真题/星火熟词生义.md + 真题-词卡.json
node scripts/corpus.js page p33       # 只看某一页抄了什么
```

每行 jsonl = `{w, src, en, sheng, shu, note}`。`build` 会顺带体检：无例句 / 无熟义 / 例句里找不到目标词 / 库里还没这张卡，
四类都列出来。题源是星火《熟词生义》真题精讲 p33-48（16 个印刷页，158 条 153 词，句长中位 20 词）。

## backup（快照）

```bash
node scripts/vocab.js backup            # → _系统/backup/vocab-2026-12-06-2301/（保留最近 10 份）
node scripts/vocab.js backup --keep 3
```

`词汇/`、`app/cards/`、`logs/` 都在 `.gitignore` 里，**词卡没有版本控制**，批量改之前必须先跑一次。回滚就是把备份里的 `词卡/ cards/ logs/` 复制回原位。目录里有 `MANIFEST.json` 记录卡片数、custom 条数、state 词数。

## 收件箱（没有命令）

`serve` 启动时调 `mergeInbox()`：读 `_系统/inbox/*.jsonl`，每行一条 `{wordId|cardId, rating, ability}`，走 `record()`，然后把文件移到 `logs/synced/`。所以「把手机上的记录弄回来」不需要单独的命令——丢进 inbox，重开执行器就行。

## 选项打乱

`mix(id, options, answer)` 在内存里按 `h32(id)` 重排选项，**不写盘**：文件里 `answer` 永远指向原始位置，也不存在「正确答案总在第 2 个」的泄漏。刷新页面选项会重新排，答案位置不固定。`stock()` 和义项卡共用这一个函数。

## sync（Supabase · 纯 fetch，无依赖）

```bash
node vocab.js sync --selftest          # 不连网，只看本地准备好了没（日志行数 / 有释义的卡数）
node vocab.js sync --dry-run           # 连上去读一次，一行不写
node vocab.js sync --device 笔记本      # 真推 + 真拉
```

**三条铁律**，破了就会把真源搞坏：

1. **md 是唯一真源。** 云端只放「可重建」或「只追加」的东西。`sync` 除了合并 `pending` 时调一次 `record()`（那是正常写词卡），不碰任何 md。
2. **日志只追加。** `vocab_reviews` 用 `dedupe = ts|cardId|ability` 做唯一键，重复推是幂等的（`resolution=ignore-duplicates`）。这也是为什么多设备同步不需要冲突解决——两边都只会往上加行。
3. **state 永不上行。** `level/streak/due` 是日志算出来的结果，推上去成真源就回不来了。`vocab_cards` 里的这三列只是给人看/给手机排队的**快照**。

| 表 | 方向 | 内容 | 丢了怎么办 |
|---|---|---|---|
| `vocab_reviews` | ↑ 上行 | 复习日志，和 `review-YYYY-MM.jsonl` 同构 | md 里没有，靠它才是真丢了；所以这张表才是要备份的 |
| `vocab_cards` | ↑ 上行 | 2615 张词卡的索引（释义 / 义项 / 例句 / 关系词 / 语义场） | `sync` 重跑即重建 |
| `vocab_pending` | ↓ 下行 | 手机在外网练完的评分，`merged_at` 为空的是待合并 | 未合并的会一直在；已合并的只是回执 |

认证走 Supabase Auth 邮箱密码（`/auth/v1/token?grant_type=password`），access_token 缓存在 `_系统/logs/.sb-token.json`，过期前 60 秒自动续，401 时重试一次。**没有 service_role key，没有明文密码进仓库**——`_系统/config.json` 在 `.gitignore` 里。

## config.json 字段

复制 `_系统/config.example.json` 改，全部字段见那张示例。四个是 Supabase 用的，两个是可选的：

| 字段 | 必填 | 作用 |
|---|---|---|
| `url` / `anonKey` / `email` / `password` | 用 `sync` 时必填 | Supabase 项目地址、publishable key、账号密码 |
| `serveToken` | 否 | `serve` 的访问令牌。非空则 `/api/*` 必须带 `?token=`，留空不校验 |
| `dirs` | 否 | 覆盖 vault 里的目录名，共 9 个键（`word` / `gap` / `log` / `tpl` / `app` / `cards` / `inbox` / `wr` / `sp`）。**换 vault 结构不用改代码** |
| `rules` | 否 | 覆盖错题笔记里的字段名，共 6 个键（`qid` / `stem` / `right` / `raw` / `mine` / `why`）。你的笔记用别的叫法（比如「题干」「标准答案」）时改这里 |

两个可选段都是**整段覆盖**：写几个键就覆盖几个，没写的用代码里的默认值。所以只想改一处目录名，写一行就够：

```json
{ "url": "…", "anonKey": "…", "email": "…", "password": "…", "dirs": { "word": "Vocabulary/cards" } }
```

`sense` 的义项进度（`state.senses`）和笔记卡（`state.notes`）都从日志回填，所以 `vocab_reviews` 一旦完整，换台电脑 clone 下来跑一次 `sync` 就能把调度状态长回来 —— 前提是 md 也在（那是你另一条 git 私有仓的事）。

## 退出码

`0` 成功（含部分跳过），`1` 输入缺失 / JSON 非法 / 模板缺失。

## gold（金标集 · 改算法前后的唯一尺子）

```bash
node scripts/quiz.js --pick --all     # 出 tmp/quiz-cards.json + quiz-all.json（连被丢掉的候选一起）
node scripts/gold.js                  # 对 _系统/gold.json（101 条）打分
```

没有这把尺子，改参数就只能靠肉眼看 20 条，改好改坏说不清。金标 101 条来自 2026-12-08 的 150 候选，
**AI 预标**（六类：`ok` / `imprecise` / `dirty` / `wrong` / `fn` / `tn`），人工抽查后改 `gold` 字段。

**基线（2026-12-08，补题第一版）**：

| 指标 | 数 |
|---|---|
| 出的卡答案正确率 | 56/60 = **93%**（另有 2 条意思对但不准、1 条脏选项、1 条错答案） |
| 漏掉的可用卡（fn） | **22/41 = 54%** —— 判"丢得对"只有 19 条 |
| 强行出卡的假警报（tn） | 0 |

结论：**precision 够用，recall 太差**。跳过闸把一半本可出卡的词丢掉了，主因是
`anchored=0`（译文用词和卡片义项字面不交，如 `resemble`「像」vs「味道像牛肉」）和
「答案 ≤1 字就丢」（`lung` 肺、`vinegar` 醋、`ministry` 部 — 都是一字正确释义）。

**Step 3 字符 IDF（2026-12-08）**：把「无权重 2-gram 计数」换成「字符 IDF 加权覆盖 + 近义词组取最高」。

- 义项段内部是若干近义词（`极好的，极出色的，了不起的`），按逗号拆组、**取最高覆盖**，否则长义项的分母被同义词撑大，`fantastic` 整段全军覆没；
- 命中要求**至少两个字**：单字太容易蹭（`fuel` 加油靠一个「加」对上「加剧」）；义项本身一两个字时（肺/醋/部）全中即算；
- 译文是主证据（权重 1），柯林斯 `senseZh` 是辅证（权重 0.5）——译文是这句的直译，措辞比词典解释更贴。

| | 基线（2-gram） | IDF（step 3） |
|---|---|---|
| ok 保持 | 56/56 | 56/56 |
| 错答案 | 1 仍错 | **0 仍错（已修）** |
| fn 召回 | 0/22 | **9/25（36%）** |
| tn 假警报 | 0/16 | 3/16（全是擦边不算错：flesh「果肉」/ improvement「胜过」/ accountancy「会计工作」） |
| 出卡 | 101/150 | **111/150（74%）** |

剩下的 16 个 fn 多是「译文用了近义词、字面完全不交」（`immense` 巨大 vs「无比自豪」、`amongst` 在…之中 vs「深受…喜爱」）——字面算法到此为止，再往上要靠语义向量，不值当。

**Step 4 共现干扰项（`cooc.js`）**：干扰项从「长度匹配」换成「语义场匹配」。

```bash
node scripts/cooc.js build      # 26282 句例句 → tmp/cooc.json（0.9MB，约 3 秒）
node scripts/cooc.js probe dorm # 看某个词的邻居
```

同句出现过的词才是同一语义场。`surgery` 的邻居是 `transplant / ankle / bypass / elective`，
`court` 是 `supreme / solicitor / offence / divorce`，`magnetic` 是 `coil / electrical / electron`。
权重用 PPMI（只留共现 ≥2 次、pmi>0 的边），压掉 the / of 这种谁旁边都站的词。

- 取邻居时**单义项的邻居优先**：多义词只拿 `segs[0]` 会张冠李戴（`range` 当 `rifle` 的邻居，
  释义给了「变动」，句子里却是「射击场」那种意思）；
- 邻居凑不满 3 个（低频词，`dorm` 全语料只出现 4 句）就退回「同词性 + 长度差 ≤2 + hash 打散」；
- 覆盖率：**93% 的卡有共现邻居**，97% 的词库词在语料里有邻居。

**Step 5 词频：当过滤器，不当排序键**（实测否决了原计划）。

原计划是「新词按语料词频降序」，跑出来前 9 个是 `to / work / take / even / back / show / around / point / place`
—— 频率高≠该学，频率最高的恰好是最基础的那批。所以改回 hash 排序，只把 `df ≥ 300` 的 12 个语法词
从**新词池**里剔除（复习不受影响）。真要按价值排，得给卡片标 `known`，那是数据活，不是排序活。

> 顺带暴露：未学新词池 747 张里 `book(278) / human(261) / develop(243) / set(236) / home(235)` 这类基础词不少，
> 它们照样会一天一个地占名额。这属于卡片数据本身的价值问题，README 记一笔。

**Step 6 MMR 批量去重：测完不做**。

先量再决定：300 张卡里「实词 Jaccard > 0.5」的近似重复卡对 = **0**，前两词重复最多的是 `he was`×4（自然英语）。
原因是有道按词返回不同例句，每题天然不共享上下文，和「同一篇文章切多句」完全不是一回事。
再加 30 行 MMR 是白加复杂度。

**新词四档优先级（`tierOf`，2026-12-08 晚）**

老写法新词排序是「custom 优先，其余按 h32」——纯随机撒，`book(278)` 和 `abnormally` 机会一样。
现在按四档：

| 档 | 条件 | 池里数量 |
|---|---|---|
| 0 | 星火 1439 核心词表收录 | 533（够 59 天）|
| 1 | 其余（超纲但语料里见得到）| 256 |
| 2 | 语料里几乎不出现（df<3）| 2 |
| 3 | **已认识的基础词**（不在表内 且 df≥50）| 101 |

第 3 档 `book / human / develop / set / home` 这类是被手动加进 custom 的，大一必然认识，
却因为「custom 优先」天天抢名额。**沉底不删** —— 池子耗尽时还会轮到。
判据双信号缺一不可：只看「不在星火表」会把 `senator / curriculum` 算进来，只看「出现次数多」会把 `to / take` 算进来（已由 `GRAM` 拦）。

`quiz.js --pool` 用同一套 tier 排序，补题顺序和学词顺序终于一致；报表按 `(tier→custom→h32)` 三键算真实位次。

**同词去重**：四科题库各有一张 `navigation`，`rel` 里还有一张辨析卡 `r-navigation`，
两路都当「没学过的新词」推进来会一天出两张同词。`b.new` 最后按 term 去重（词卡优先于 drill）。

**补题收尾（2026-12-08，累计 1021 张）**

| 批次 | 候选 | 出卡 | yield |
|---|---|---|---|
| 一 | 210 | 155 | 74% |
| 二 | 400 | 300 | 75% |
| 三 | 400 | 290 | 72.5% |
| 四 | 546 | 350 | 64% |
| 五 | 306 | 81 | **26.5%** |

边际递减很明显：池子里剩下的全是多义词和难锚定的（第五批跳过里 `锚不定` 占 40%、`两个义项都像` 占 18%）。
**挖到 26.5% 就该停** —— 再往下是拿人工审校的成本换几张卡的收益。

结果：有题词 624 → **1645**，未学 1615，9/天 ≈ **179 天**（6 个月）；其中四级核心词 790 张够 88 天。

> `cards/` 在 `.gitignore` 里（运行时产物，部署也 `--exclude cards`），前端是从 Supabase
> `vocab_queue` 取当天队列的。所以题池变化只落在本地 `cards/quiz.json`，靠 `publish` 进队列 ——
> 别指望在 git 里看到它，也别把它当版本管理对象。

**专项卡闸门 + 技能独立曲线（2026-12-08 晚）**

义项卡（`sn-`）和识义卡（`sy-`）现在只在**词卡学过之后**（level > 0）才出。原因：

- 4032 张义项卡覆盖 1447 词，已学只有 22 词 → 真正配得上的只有 **63 张**；
- 修之前每天硬出 9 张义项 + 6 张识义，15 张全打在没学过的词上（presence / select / reform / universal / package…），
  等于「词还没学就先辨析它的义项」；61 张熟词生义更是一个熟词都没匹配上。

闸门按学习进度自然放开：每天学 9 个词 → 第二天多出约 25 张可出的义项卡，9 张/天的消耗完全跟得上。

**speaking 现在有独立曲线**（`state.speak`，和 `state.audio` 同构）。之前只有听力和阅读分开，口语跟阅读共用
md 里那条 `level`：同一个词一天在阅读和口语各评一次 good，阶梯从 1 直接跳到 3（该等 4 天，第二条记录推到 +10），
间隔被提前拉长。两条曲线第一次评估时都拿词卡现状当初值，不从 0 重来。

```bash
# 实测（起 serve 打两条，md 不动）
speaking good #1 → {"level":2,"streak":1,"due":"2026-12-12"}
speaking good #2 → {"level":2,"streak":2,"due":"2026-12-18"}   # md level 仍 0，state.words 仍 0
```

**例句回填**：从 `cards/quiz.json` 的 1021 条 sample 走 `ex --file` 写进 md，有主例句 258 → 1335。
剩下的 1702 张裸卡（当初补题时因义项难以确定被跳过）用 `sents.js --file` 全量跑了一轮：
1702/1702 都有合格句，但其中 **178 张**的柯林斯义项和卡片核心义对不上（`sm=0` 且柯林斯给了另一条义项的中文），
这类「主例句教错义项」比没有例句更糟，先押后；用单字命中（≥1 个汉字重合，和义项锚定同一条规则）救回 116 张，
**真正冲突的 62 张仍留白**（清单 `_系统/tmp/sents-hold2.json`）。当前有主例句 **2975 / 3037（97.9%）**。

`sents.js` 现在对单个词打分异常也会 try/catch 跳过，不会让 1700 个词的一轮全废（实测就是这么死过一次：
清单传成字符串数组，`term` 全 undefined）。

**核心义清洗**（`scripts/fix-zh.js`，默认只报告，`--write` 才写回）：

- 89 张：去 `【律】` `[C-]` `[用于加强语气]` 这类词典标记、砍「【名】（Blossom）布洛瑟姆（人名）」人名注、
  去重复分区与被包含的子集分区（`respect: 尊敬；尊重；问候；方面 / 尊敬；尊重` → 前半）；
- 18 张：核心义在括号处被硬切断（`native …（金属`、`fiber …（常作 moral fib`），在第一个不闭合的「（」处截断；
- 1 张手动修：`content …投赞成票的贵` → `投赞成票的（议员）`。

> 注意分区只认「空格 / 空格」：`pave the way for sth./sb.` 里的斜杠不是词性分区，按裸 `/` 拆会切出半个句子。

**配额回收：本来就是自动的（更正我先前的判断）**

先前我把「写作池 31 天后耗尽 → 1 个新词名额空转」当成待修问题，实测 `allocNew` 已经是这么写的：
`out[k] = min(want[k], 9 × split[k]/9)`，剩余名额按 `out[k] < want[k]` 轮着补。写作池空了 `want.writing = 0`，
那一份自动给阅读（5 → 6）。不需要改代码 —— 但**总数会掉**（9 → 6-8），因为池子空了造不出卡，这是数据问题不是算法问题。
