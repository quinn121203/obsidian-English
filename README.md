# vocab.js

> A spaced-repetition vocabulary system that grows out of your Obsidian notes — no build step, no dependencies, mobile-friendly, cloud-syncable.

把 Obsidian 里的笔记变成能刷的题：**错题本是选择题，句型是填空题，词卡是义项题，近义词能互相辨析**。跑一个 Node 脚本，手机连同一个 wifi 就能练，数据当场写回 md。

---

## 为什么不是 Anki

Anki 的问题是**卡片和你的笔记是两份东西**。你得把笔记里的句子再抄一遍进 Anki，抄完就再也不想改笔记了。

这个项目的做法反过来：**卡片从笔记里长出来**。

| 你在 Obsidian 里写了 | 它就变成 |
|---|---|
| `阅读/练习/xxx错题.md` 里每个 `## Q4` 一节 | 选择题，干扰项里混着**你当时选错的那个** |
| `写作/…/Task1-动态图-单趋势句型.md` 里 `> 句子 **词** 句子` | 填空（挖掉那个词）或造句（给中文提示自己写），交替出 |
| `词汇/词卡/promise.md` 的 `**核心义**：承诺，答应；前途，潜力` | 两个义项**分别排期**，各自到期 |
| 词卡里的 `[[pledge]]（区别：更正式）` | 挖空选词题，答完给区别说明 |

你写的笔记越多，题目自动越多。不用维护第二份题库。

## 三条铁律

设计上只有这三条，但它们决定了整个结构：

1. **md 是唯一真源。** 云端只放「可重建」或「只追加」的东西。词卡、笔记、错题永远在你自己磁盘上，用 Git 管。
2. **日志只追加。** 复习记录用 `ts|cardId|ability` 做唯一键，多设备同步天然没有冲突 —— 两边都只会往上加行，永远不会改同一行。
3. **调度状态可重建。** `state.json` 丢了不影响，从 append-only 的日志能完整长回来（`level / streak / due` 全部）。

## 快速开始

需要 Node 18+（推荐 22+，用到了内置 `fetch`）。**没有 npm install，没有构建步骤。**

```bash
# 1. 把整个 _系统/ 文件夹放进你的 Obsidian vault 根目录

# 2. 起服务
node _系统/scripts/vocab.js serve --port 8787

# 手机连同一个 wifi，打开终端里打印的地址
# 公共 wifi 下先在 _系统/config.json 填 serveToken，打印的链接会自动带上 ?token=
```

第一次跑看到的队列可能是空的 —— 因为 `词汇/词卡/` 还没东西。复制 `_系统/templates/word.md`，改一个词进去：

```markdown
---
term: promise
level: 0
streak: 0
---

**核心义**：承诺，答应；前途，潜力

**主例句**：The government promised to cut taxes, but nobody believes that promise any more.

## 关系网络（自动建立）
- 近义：[[pledge]]（区别：promise 口头书面都行；pledge 更正式）
- 易混：[[contract]]（区别：contract 是法律合同）
```

再跑一次 `serve`，它就在队列里了。

## 五种题型

| 能力 | 默认形态 | 说明 |
|---|---|---|
| **阅读** | 选择题 / 义项题 / 辨析题 | 题干上方先给一句带目标词的**语境**，答前就能在句子里认词义；错题卡给整段原文（不挖空） |
| **听力** | 听写 | 给挖空的句子，播整句，你填那个词（像 Section 4）；可切成「听句子选意思」 |
| **写作** | 填空 / 造句 | 句子全部来自你自己的写作笔记，不是脚本编的模板 |
| **口语** | 说一句 | 给一个词或场景，说英文，用 Web Speech API 转文字 |
| **对话** | 自由对话 | 说英文 → 转写 → 一键复制给 AI 深评 |

写作 / 口语 / 对话共用一套「优化 → 收录」：先跑 21 条本地规则挑错（`very + 动词`、`although…but`、`the number of … are`、不可数名词复数…），点「收录」把改后的句子写回**它出自的那篇笔记**的 `## 我的造句`。

## 调度

一个 SRM 变体，四档评分：

```js
LEVEL = { again: 0, hard: 1, good: 2, easy: 3 }
STEP  = { again: [1], hard: [4], good: [1,4,10,25,50,180], easy: [2,6,15,35,70,240] }
```

队列不是「一档抽干再下一档」，而是**轮转取牌**（`note, due, gap, new, note, due, new`），再加一条同源节流：上一张的出处和候选一样就跳过，同一篇错题不会连着出。

义项卡（`sn-<词>-<n>`，来自 `cards/senses.json`）进度记在 `notes` 段，**答对即毕业**（due 推到十年后）——它是认知拓展，不是记忆维持。每天最多 `rules.snCap`（20）张，同一个词一轮只出一种义项。

## 接 Supabase（可选）

想让「不在电脑前也能练」，接一个 Supabase 存日志和待合并队列。

```
vocab_reviews   ↑ 只追加的复习日志（多设备同步单位）
vocab_cards     ↑ 词卡索引快照，删了重跑即重建
vocab_pending   ↓ 手机练完先丢这儿，回家 sync 一次合并进 md
```

```bash
node _系统/scripts/vocab.js sync --selftest          # 不连网，看本地准备情况
node _系统/scripts/vocab.js sync --device 笔记本      # 推 + 拉
```

建表 SQL 在 `_系统/sql/schema.sql`，接线步骤在 `_系统/sql/接入说明.md`。**它不会碰你的 md 真源**，除了合并 pending 时按正常流程写一次词卡。

## 目录

```
_系统/
  scripts/vocab.js      全部逻辑，单文件
  scripts/README.md     函数级说明
  app/index.html        前端入口（4.7KB 启动器，见下）
  app/style.css         样式，按 ?v= 加载
  app/app.js            逻辑，按 ?v= 加载
  templates/word.md     词卡模板
  sql/schema.sql        Supabase 建表
```

vault 里的笔记结构是自由的，只要 `词汇/词卡/` 放词卡就行 —— 目录名在 `vocab.js` 开头的 `SUB` 常量里改（也能用 `_系统/config.json` 的 `dirs` 覆盖，不改代码）。

## 已知边界

- **个人工具。** 按我自己的笔记习惯写的，没有为通用 vault 结构做适配，不承诺支持。想用就改 `SUB` 和那几处解析规则。
- **没有自动化测试。** 靠 headless 浏览器断言 + 临时库跑一遍验证。
- **前端不拆框架，但拆文件。** 本来是一个 46KB 的 `index.html`。问题出在 GitHub Pages：它给 HTML 写死 `Cache-Control: max-age=600`，又不让自定义响应头，于是每次改前端都得在手机上清 Safari 网站数据，否则一直看旧页面。
  现在 `index.html` 只剩 4.7KB，干一件事：读 `build.json` 拿到本次构建的 commit 短哈希，再按 `style.css?v=` / `app.js?v=` 拉资源。重新部署 → `v` 变 → URL 变 → 浏览器一定重新下载。
  启动器本身几乎永不改动，被缓存也无所谓；`build.json` 拿不到就退回时间戳，页面照常打开。这样改完前端不用再清缓存。

## License

MIT
