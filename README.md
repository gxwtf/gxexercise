# 广学题库（Guangxue Exercise）

面向中学场景的在线刷题与组卷练习系统（当前版本 **0.3.0-rc1**，公测期），支持数学、语文、英语、物理、化学、生物、政治、历史、地理九个学科，提供题库浏览、单题 / 组题 / 套卷练习、提交记录回顾，以及基于大模型的主观题（英语作文、阅读表达等）AI 自动批改。

## 功能特性

- **题库浏览**：按学科 → 类别逐级浏览，支持关键词搜索以及题型、来源、年份、年级 / 标签多维度筛选
- **三种练习形态**：
  - 单题（Question）：选择、填空、解答等
  - 组题（QuestionGroup）：完形填空、语法填空、阅读理解、七选五、选词填空等共享题干的题组
  - 套卷（TestPaper）：整卷计时练习，交卷后查看成绩与逐题解析
- **答题与回顾**：客观题自动判分，主观题支持 AI 评分与反馈，可查看历史提交记录；每次提交都能单独回顾（`/question/<submissionId>/review/<题号>`，作答记录点行即进入），回顾页页头标题下方标出**这次作答的提交时间**（无作答时显示「尚未作答」）
- **优秀解答**：主观题得分率达到优秀标准的作答（英语作文 90%，即 20 分制的 18 分；语文大作文 / 微写作 90%）可按得分展示在本题回顾页，提交时可选择是否允许展示
- **管理员视角**：管理员（打开「管理 → 全部作答记录」，或 `/admin/submissions`）可查看全体用户的作答记录，支持按学科、用户名 / ID、题组关键词、是否待批改筛选与排序；可查看单条作答的作答全文与 AI 批改反馈，也可删除指定记录（二次确认，服务端写审计日志；套卷小节会连同整份套卷一起删除）
- **题库管理**（管理 → 题库管理，或 `/admin/questions`，网站管理员与题目审核管理成员可用）：编辑页按「基本信息 / 题组正文 / 单题」三个板块组织：基本信息管标题、学科 / 类别 / 题型、年级、来源、作答模式、标签与封面；题组正文单独编辑阅读材料 / 语料；单题板块逐题改题型、题干、选项、答案、解析、分值、标签、类别 / 年级 / 年份 / 来源。**题组分值只读、由单题分值自动合计**（普通题组取小计、任选一题题组取单题满分，保存单题时服务端重算，保留 .5 这类小数；接口也拒绝直接改题组分值）。题组正文与题干直接编辑 Markdown（支持公式 $...$ 与题库私有填空标签）。每次保存都写入审计日志（`AdminEditLog`：哪个管理员、什么时候、改了哪个题组 / 单题、哪些字段、改动前后内容，封面选用还会记下候选序号与出处），可在「修改记录」页按对象 / 关键词 / 管理员查询。封面与题组信息在同一张卡片里维护：可上传本地图片（服务端用 ImageMagick 转 JPG 并压到 1600px 内），也可以从流水线生成的候选封面里挑任意一张——**不限于分数最高的那张**（候选读自 `.cache/cover/<groupId>.candidates.json`，目录可用 `COVERS_CACHE_DIR` 覆盖；选用时服务端重新下载原图并转存到本地封面目录，源站不可达会明确提示换一张）。题组与单题的**增删、排序**仍由导入脚本负责，页面只改内容
- **PDF 导出**：
  - 题组 / 套卷可导出「纸质作答卷」PDF：无答案、按考试卷版式排版并留出作答空间，可直接打印后手写作答
  - 单题回顾可导出 PDF（含作答、正确答案 / AI 反馈与解析）
  - 套卷还可下载入库时抓到的原始试卷 PDF（需登录）
- **AI 批改**：通过 OpenAI 兼容接口调用大模型，提示词按题型可配置；应用内内置轮询 Worker，异步批改 `pending` 状态的提交
- **SSO 登录**：基于 iron-session 维护会话，对接广学统一账号中心（Guangxue Account）完成单点登录
- **内容渲染**：题目与文章使用 MDX 渲染，支持 GFM、数学公式（KaTeX）与图片
- **试卷导入工具**：`problem_generate/` 下提供试卷 docx 解析与入库脚本

## 技术栈

| 分类 | 技术 |
|------|------|
| 框架 | Next.js 16（App Router）、React 19、React Compiler |
| 语言 | TypeScript |
| 数据库 | PostgreSQL + Prisma 7（`@prisma/adapter-pg`） |
| 样式 / UI | Tailwind CSS 4、shadcn 风格组件、radix-ui / @base-ui、lucide-react |
| 内容渲染 | next-mdx-remote、remark-gfm、remark-math、rehype-katex |
| 数据请求 | SWR |
| 交互 | react-dnd（七选五 / 选词填空拖拽）、next-themes（明暗主题）、sonner（通知） |
| 会话 | iron-session |
| AI | openai（OpenAI 兼容接口） |
| 包管理 | pnpm |

## 快速开始

### 环境要求

- Node.js 20.9+
- pnpm
- PostgreSQL

### 1. 安装依赖

```bash
pnpm install
```

### 2. 配置环境变量

复制示例文件并按需修改：

```bash
cp .env.example .env
```

| 变量 | 说明 |
|------|------|
| `DATABASE_URL` | PostgreSQL 连接串 |
| `SES_SECRET` | iron-session 加密密钥（生产环境请使用足够复杂的随机值） |
| `GXACCOUNT_URL` | 广学统一账号中心地址，用于 SSO 登录 |
| `OPENAI_BASE_URL` | OpenAI 兼容 API 地址（如 SiliconFlow） |
| `OPENAI_API_KEY` | 大模型 API Key |
| `OPENAI_MODEL` | 批改使用的模型名称 |
| `GXEXERCISE_API_KEY` | `/api/v1` 只读接口的 Bearer key（逗号分隔可配多把，留空则接口 503） |

### 3. 初始化数据库

```bash
pnpm run db:generate   # 生成 Prisma Client
pnpm run db:push       # 将 schema 推送到数据库
pnpm run db:seed       # 写入种子数据
```

另有学科专项种子脚本：

```bash
pnpm run db:seed-math      # 数学
pnpm run db:seed-chinese   # 语文（数据见 prisma/seed-chinese.json）
```

### 4. 启动开发服务器

```bash
pnpm dev
```

访问 [http://localhost:3000](http://localhost:3000)。

## 常用脚本

| 命令 | 说明 |
|------|------|
| `pnpm dev` | 启动开发服务器 |
| `pnpm build` | 生产构建 |
| `pnpm start` | 运行生产构建 |
| `pnpm lint` | ESLint 检查 |
| `pnpm run db:generate` | 生成 Prisma Client（输出到 `src/generated/prisma`） |
| `pnpm run db:push` | 同步 schema 到数据库 |
| `pnpm run db:seed` | 执行基础种子脚本 `prisma/seed.ts` |

## 开放 API（`/api/v1`）

给脚本、快捷指令、其他站点读取题库用的一套**只读**接口，Bearer 鉴权，不依赖浏览器登录态。
配置：`.env` 里加 `GXEXERCISE_API_KEY=<随机 48 位十六进制>`（逗号分隔可配多把）。

| 接口 | 说明 |
|------|------|
| `GET /api/v1/health` | 健康检查（公开，不需要 key） |
| `GET /api/v1/meta` | 学科 / 类别 / 路由 slug / 考区枚举 |
| `GET /api/v1/questions` | 题组列表（筛选 + 分页，只回元信息） |
| `GET /api/v1/questions/<groupId>` | 题组详情（含题干、选项、答案、解析） |
| `GET /api/v1/test-papers` | 套卷列表 |
| `GET /api/v1/test-papers/<id>` | 套卷结构（按顺序展开题组与单题） |
| `GET /api/v1/stats` | 题库规模总览 |

```bash
curl -fsS "https://ti.gxwtf.cn/api/v1/questions?subject=math&pageSize=5" \
  -H "Authorization: Bearer $GXEXERCISE_API_KEY"
```

字段、筛选参数与错误码见开发文档 [开放 API](https://dev.gxwtf.cn/#/gxexercise/api)。

> PDF / 参考答案下载走的是**登录态**，不是这套 Bearer key：
> `/api/test-paper/<id>/pdf`、`/api/test-paper/<id>/answer` 未登录返回 401。

## 目录结构

```
prisma/
  schema.prisma          # 数据模型（题目 / 组题 / 套卷 / 提交记录 / 用户）
  seed.ts 等              # 各学科种子数据与脚本
problem_generate/        # 试卷解析与导入工具（docx → json → 数据库）
  parse-exam.js          # 解析试卷文件
  import-exam.ts         # 将解析结果导入数据库
src/
  app/
    (root)/              # 首页、登录页
    questions/[subject]/[category]/   # 题库浏览
    question/[id]/                    # 单题作答与回顾
    question/[id]/review/[i]/pdf/     # 单题回顾 PDF
    question/[id]/paper/pdf/          # 题组「纸质作答卷」PDF
    test-paper/[id]/                  # 套卷详情 / 练习 / 结果
    test-paper/[id]/paper/pdf/        # 套卷「纸质作答卷」PDF
    api/test-paper/[id]/pdf/          # 下载套卷的原始 PDF（素材目录）
    sso/                              # SSO 登录跳转与回调
    admin/                            # 管理后台：全部作答记录 / 题库管理（题组列表、编辑页、修改记录）
    api/                              # 会话、统计、提交、AI 批改、题库编辑等接口
  components/            # UI 组件、题目 / 题组作答组件、回顾组件
  constants/             # 学科、类别、题型等常量与路由映射
  lib/
    prisma.ts            # Prisma Client 单例
    iron.ts              # 会话配置
    ai-service.ts        # 大模型调用与评分解析
    grading-worker.ts    # AI 批改后台轮询任务
    grading-prompts/     # 各题型批改提示词（en-writing、reading-expression）
    transformers.ts      # 数据转换
    pdf/
      soffice.ts         # HTML → PDF（LibreOffice headless）
      markdown.ts        # 轻量 Markdown → HTML（题库私有标签、KaTeX、插图尺寸）
      review-doc.ts      # 单题回顾 PDF 正文
      paper-doc.ts       # 纸质作答卷版式（题组 / 整卷）
      paper-source.ts    # Prisma 数据 → 卷面结构（连续题号）
      image-size.ts      # 读图片像素尺寸，供打印稿算显示宽高
      attachment.ts      # PDF 附件下载响应
  instrumentation.ts     # 启动批改 Worker
```

## 题库管理权限

「题库管理」（`/admin/questions/**`）不等于「网站管理员」：

- 网站管理员（SSO `admin`）默认可用；
- 另外维护一份**题目审核管理**（表 `QuestionBankReviewer`，按广学账号用户名存放），名单里的同学登录后也能看、能改题目；
- 名单由网站管理员在「题库管理 → 审核名单」（`/admin/questions/reviewers`）里增删，变更会记入修改记录；
- 审核同学看不到「全部作答记录」等其他管理员页面，只能进题库管理相关页面；
- 权限在页面与接口里都校验（接口返回 401/403），不依赖前端隐藏。
- **回顾页入口（2026-11-15）**：「学习回顾」页右上角对上述两类用户显示「管理题目」按钮，
  新开标签页直达编辑器并定位到当前小题 —— `/admin/questions/<groupId>?tab=questions&q=<questionId>`。
  编辑器支持 `?tab=basic|content|questions` 与 `?q=<questionId>`：打开指定板块、只展开目标单题并滚到卡片；
  不带参数时仍是「基本信息 + 展开第一题」。按钮可见性由服务端按当前用户即时判定（同 `getQuestionBankViewer`）。

## 数据模型概览

- `Question`：单题，含题型、题干、选项、答案、解析、学科、类别、来源、年份、标签等
- `QuestionGroup` / `GroupItem`：题组及其与单题的有序关联（阅读理解、完形填空等）
- `TestPaper` / `PaperItem`：套卷及其包含的题组 / 单题
- `QuestionSubmission`、`QuestionGroupSubmission`、`TestPaperSubmission`：三级提交记录，主观题提交带 `gradingStatus`（`pending` 等）与 `aiFeedback`
- `User`：用户 ID 来自 SSO 账号中心，本地仅保存提交关联
- `QuestionBankReviewer`：题目审核管理（用户名 + 备注 + 添加人），决定谁能管理题库
- `AdminEditLog`：题库编辑审计日志，记录管理员（SSO userId / 用户名）、动作（修改题组 / 修改单题 / 上传封面 / 移除封面）、对象（题组 / 单题 + 标题或题干摘要 + 所属题组）、字段级 `changes`（改动前后预览与原文长度）、来源 IP 与时间；与业务更新同事务写入

## AI 批改说明

- 学生提交后，客观题即时判分；需 AI 批改的提交写入 `pending` 状态
- 服务启动时通过 `instrumentation.ts` 运行 [grading-worker.ts](src/lib/grading-worker.ts)，每 10 秒轮询待批改记录，按题型匹配提示词并调用大模型
- 提示词配置位于 [src/lib/grading-prompts](src/lib/grading-prompts)，包含系统提示词、用户提示词模板及 `config.json`；模板支持 `{stem}`、`{userAnswer}`、`{correctAnswer}`、`{maxScore}`、`{wordCount}` 占位符（`{wordCount}` 由程序按 `countEssayWords()` 数，见下面的语文作文一节）
- `{stem}` 的取值：一般用单题题干；**材料写在题组上的题型**（`physics-fill` 等「材料 + 内联空」结构）改用题组材料，
  逻辑在 [grading-stem.ts](src/lib/grading-stem.ts)（目前只对 `physics-fill` 兜底，生物 / 历史 / 地理 / 政治保持原口径）
- 也可调用 `/api/ai/retry-pending` 手动触发重试
- 不批阅的题型（语文微写作、数学解答题 `math-solve`、物理计算题 `physics-solve`）提交即 `skipped`，不进队列。
  **语文大作文 `chinese-essay` 已于 2026-11 接入 AI 批改**，不再属于这一类（见下面的「语文大作文的 AI 批改口径」）
- `/api/ai/retry-pending` 是**同步**批量跑 AI 的管理员接口，**故意把语文大作文排除在外**：单篇约 8.8k prompt tokens、7–12 秒，
  批量同步必然超过 nginx 的 60s `proxy_read_timeout`；作文一律交给 10 秒一轮的 Worker

### 管理员手动重评（答案 / 分值 / 提示词改过之后）

历史作答的分数是「提交那一刻」算出来的；参考答案、单题分值、批改提示词改完之后，旧作答不会自己变。
入口在 **管理 → 全部作答记录 → 某条作答详情**，右上角只有一个「重评」按钮，弹窗里选范围：

- **只重评本次作答**：这一份提交里的全部小题；
- **重评该题组的全部作答**（共 N 次）：整个题组下所有人的历史作答。

点「开始重评」后发生的事（实现在 [regrade.ts](src/lib/regrade.ts)，判分口径与提交接口逐条对齐）：

| 小题类型 | 重评结果 |
| --- | --- |
| 客观题 | 按**最新参考答案** + 现行判分规则（`answer-check.ts`：大小写 / 全角 / 分隔符）重算，分数与对错改了才写库 |
| 有批改提示词的主观题 | 清空分数与旧评语、状态回到 `pending`，由 GradingWorker 在 10 秒轮询里重新交 AI 批改（页面 20 秒后自动再刷新一次） |
| 主观题但未作答 | 按提交接口同口径记 0 分 / 已批阅 |
| 参考答案是图片或为空、不批阅题型（语文微写作 / 数学解答 / 物理计算）、无提示词配置的题型 | **保持原状态**（`skipped`），不抹分数（作文类除外：语文大作文 / 英语作文不读参考答案，正常重新排队） |

重评完会一并回算：题组提交的得分 / 正确题数 / 是否全对（任选一题板块仍按「得分最高的那一题」），
以及套卷提交的整卷总分。接口是 `POST /api/admin/submissions/regrade`（body `{ groupSubmissionIds: [id] }`
或 `{ questionGroupId }`），**只向网站管理员开放**（题库审核同学不可用），单次上限 20 份（指定）/
200 份（按题组展开），每次调用在 `journalctl -u gxexercise` 里留一行 `[admin-regrade]` 审计。

批量扫历史数据的离线工具是 [fix-answer-grading.ts](scripts/fix-answer-grading.ts)（默认 dry-run），
它只处理客观题、不排队 AI；需要精确到「某一份 / 某个题组」时用上面的按钮。
回归脚本：[regrade-check.ts](scripts/test/regrade-check.ts)（只连测试库，末行 PASS/FAIL）。

### 客观题答案改动 → 自动重算（题目管理）+ 主观题「重新评阅」

在**管理 → 题库管理 → 某题组 → 单题**里改「答案 / 分值 / 题型 / 选项」时，若该题在其所属题组里是
**客观题**，保存后会自动重算它的所有历史作答（含题组聚合、套卷总分），实现见 [regrade.ts](src/lib/regrade.ts)
的 `regradeQuestionAcrossGroups`，与管理员手动重评同一套判分口径；前端会 toast 告诉管理员重算了多少份。

主观题（有 AI 批改提示词 / 不批阅的题型）改答案**不自动重评**。它的标准变化后，学生记录页 `/records`
按「组内小题最新 updatedAt 是否晚于 max(作答 createdAt, 最近重评 regradedAt)」判定该作答是否按**旧标准**
评的分，若是则在该行显示 **「重新评阅」** 按钮：点击后**保留原答案内容**，把这条作答重新排队交 AI
按最新标准批改（`POST /api/submissions/regrade`，只对登录者自己的作答生效，重复点击会被 400 拦下）。
重评会写入 `QuestionGroupSubmission.regradedAt`（2026-11 新增列），使按钮消失、避免重复点击。

### 阅读表达（40-43）的判分口径

阅读表达题组固定 4 题、满分 12（2 + 2 + 3 + 5），四题各有一套规则，写在
[reading-expression/config.json](src/lib/grading-prompts/reading-expression/config.json)：

| 题号 | `orderIndex` | 满分 | `scoring` | 规则 |
| --- | --- | --- | --- | --- |
| 40 / 41 | 0 / 1 | 2 | `info-points` | 信息点制：每个信息点分值 = 满分 ÷ 信息点数，缺一个扣其分值；多写/说反的信息每处 −0.5；语言错误每处 −0.5（整题最多 −1） |
| 42 | 2 | 3 | `underline-fix` | 划线 1 分（必须完整 chunk，否则 0 分）+ 修改 2 分（三档 2/1/0）；划线错了照样判修改（海淀标准）；修改里夹带无关内容每处 −0.5；语言错误每处 −0.5（整题最多 −1） |
| 43 | 3 | 5 | `essay-weights` | 按作文标准：内容 2 + 语言 2 + 结构 1；每个维度只给 0.5 的整数倍；必须是完整段落，第一句不完整 → 结构最多 0.5，条目式碎片 → 结构 0；**超字数不扣分**（与作文口径一致） |

**关键实现**：模型只输出「结构化判断」（`infoPoints`/`hit`/`redundant`/`grammarErrors`、`underlineCorrect`/`underlineComplete`/`fixLevel`、`subScores`），
分数一律由 [reading-expression-score.ts](src/lib/reading-expression-score.ts) 确定性算出 —— 小模型的减法不可靠，
且规则要求「最低 0 分、绝不出现负数」。改 prompt 时如果新增字段，记得同步该文件的解析。

回归：`pnpm check:reading`（[scripts/check-reading-expression.mts](scripts/check-reading-expression.mts)）会串行跑 12 条样例
（含 40/41 的四个算例、42 的划线/修改组合、43 的完整段落 / 首句截断 / 碎片 / 超字数），有 FAIL 时退出码为 1。
提示词 `.md` 是**运行时按 `process.cwd()` 读取**，改完重启服务即可生效；`config.json` 是打包进产物，改它必须重新 `pnpm build`。

### 英语作文（en-writing）的判分口径

提示词在 [en-writing/prompt.md](src/lib/grading-prompts/en-writing/prompt.md)，三维度（内容 / 语言 / 结构）
按满分 `{maxScore}` 分配，模型直接给分（不像阅读表达那样程序复算）。几条容易踩的运行时口径：

| 事项 | 口径 |
| --- | --- |
| 参考答案 | **不参与判分**。prompt.md 只有 `{stem}` / `{userAnswer}` / `{maxScore}`，没有 `{correctAnswer}`；2026-11 之后新录入的题组也不附参考范文（`Question.answer` 为空串）。三处「参考答案是图片或为空 → skipped」的前置判断因此必须放行 `en-writing`（[isReferenceAnswerRequired()](src/lib/excellent-answer-rules.ts) 的 `REFERENCE_FREE_TYPES`）—— 否则提交即 `skipped`、无分无评语，回顾页只显示「不判分」（**2026-11-11 / 11-18 实际发生过 3 次，2026-11-19 修复**） |
| 称呼与落款 | 书信/邮件的 `Dear Jim,` / `Yours, Li Hua` **不是评分点**：写了不加分、不写不扣分，也不在评语里要求补写 |
| 词数 | 不是硬指标：题目要求「不少于 100 词」时 100–160 词都合格，180 词左右同样不扣分；只有明显过短（< 约 70%）才在「内容」维度扣分，最多 2 分 |
| 字数 / 输入 | 提交后走 `pending` → GradingWorker（10 秒一轮）判分，单篇 `max_tokens = 4096`；作文只给 AI 批改，**不排 `/api/ai/retry-pending`**（同步批量会撞 nginx 60s 超时） |

回归：`pnpm check:answers`（[scripts/check-answer-case.mjs](scripts/check-answer-case.mjs) 第 8 节）守着
「作文类不要求参考答案」这条口径。

### 语文大作文（chinese-essay）的 AI 批改口径（v1.5，2026-11 上线）

判分标准是 jab《北京卷议论文批阅复现规格 v1.5》（**冻结版**，原文 `~/gxwtf_docs/essay-spec-v15/SPEC.md`，
进提示词的那份是 [chinese-essay/prompt.md](src/lib/grading-prompts/chinese-essay/prompt.md)）。
题库里 102 个 `chinese-essay` 题组，满分 94 个是 50，另有 40 / 45 / 48 / 60 分制。

**模型只做结构化命中判断，分数由程序算**（[essay-score.ts](src/lib/essay-score.ts)）：
模型输出「命中了哪些条款编号（A / B / C / D / L）、A7′ 档位、体裁、判词、修改建议」，
分数严格按 §4 的顺序算 —— `L 合计封顶 9 → base = 43+L → min(base,50) → −4×B −2×C −1×min(D,3) −A7′ →
带 .5 向上取整 → 最后套 A 级上限（1 条 ≤39 / 2 条 ≤35 / ≥3 条 ≤32；A1 与题干毫无关系、A2 贯穿全文 ≤32；
A7′ 全篇皆例 ≤39）`。**顺序不可交换**（先封顶再扣分），且 A 级是上限、不是「停止判分」。
这样同一篇作文永远得到同一个分，小模型也不会把 48−4−2−2−2 算错。

几条容易踩的运行时口径：

| 事项 | 口径 |
| --- | --- |
| 字数 | **程序数**（[countEssayWords](src/lib/essay-review.ts) = 字符数，含标点与段落换行，与做题页 textarea 下方显示的「字数」一致），不采信模型。`<600` → 追加 A10；`<400` → 再套上限 25；`600–699` → 追加 C7 |
| 参考答案 | **完全不参与判分**。`Question.answer` 是历史脏数据（实测有题组把文言文参考译文、默写答案、甚至「略」塞进作文题），所以 `gradeWithConfig` 对 essay 一律传空串；三处「参考答案是图片或为空 → skipped」的前置判断用 [isReferenceAnswerRequired()](src/lib/excellent-answer-rules.ts) 给它**放行**（否则新录入的空 answer 作文会被直接 skip） |
| 非 50 分制 | 不套字数条款（老题字数要求各不相同），分数按 v15 的 50 分制结果**等比换算**并取 0.5 粒度（`Math.round(x*2)/2`）；档位 / 区间仍按 50 分制档位给 |
| 体裁闸门 | 模型先判 `genre`：北京卷作文常年是「(1) 议论文 (2) 记叙文，任选一题」，学生写记叙文时**不出分**（拿议论文尺子量会误伤到二类下 / 三类），落 `skipped` + `aiFeedback.essaySkipReason = "non-argumentative"`。这是**终态**，不消耗失败重试次数；管理员点「重评」会重新排队 |
| 判分失败 | 模型输出不能解析（缺字段 / 编号非法 / 不是 JSON）时**抛错**、不写假分数。Worker 里语文作文另有失败计数：第 1–3 次保持 `pending` 重试，第 4 次置 `skipped` + `gradingError`，防止「一篇判不动的作文每 10 秒烧 8.8k tokens」的循环（计数只在进程内，重启归零） |

落库形状：`QuestionSubmission.aiFeedback` = `{ feedback, essayReview }`，其中 `essayReview` 见
[essay-review.ts](src/lib/essay-review.ts)：学生可见的只有 `score / maxScore / band / range / verdict /
suggestions / direction / wordCount`；A/B/C/D/L 编号、命中条数、算式与上限全在 `essayReview.internal`，
**只给管理员和排查用**，下发前用 `toPublicEssayReview()` 剥掉（`ai-feedback.ts` 是三个批改入口共用的落库构造函数）。

回归：`pnpm check:essay`（[scripts/check-essay-grading.mts](scripts/check-essay-grading.mts)）分两段 ——
A 段 45 条**纯算分**用例（§14 走查应得 38、A 级三档上限、A7′ 四档、字数条款的 599 / 699 / 700 边界、
L 封顶 +9、.5 向上、非 50 分制换算、C 级与多位数编号解析、未启用条款被忽略、非法编号抛错、记叙文跳过等），
B 段调真实模型跑 **SPEC §13 两个校准锚**（必须 43 / 50，走
`getGradingPrompt → gradeWithConfig → essay-score` 全链路）。两段都过，末行才是 `PASS`。
改动提示词或算分逻辑后**先跑它**；它只读 `src/**`、只调模型，不碰数据库、不跑 build。

**已知局限（2026-11 上线时实测，改提示词前先看）**

`prompt.md` 里 §20（逐条判法）＋ §22（落笔前必答）是关键承重件：把「数段 / 数论据」这类判法写死之后，
同一篇作文多次判分的**大台阶抖动（B1 并列平移、B12 论据单薄）从「时中时不中」降到 0/10**。
删掉 §13 两篇锚文正文会直接让锚一 43 漂到 46（已实测），所以**不要为了省 token 瘦身这几段**；
再往 §20/§22 里加条款（实测把 B2／B5 也按计数纪律钉死）会**全面退化**（锚一 43→45/46、B1 复发），
所以这版是已知最好状态，**不要再靠加措辞硬压**。

**残余抖动（10 次样本的实测，务必如实引用）**：生产用例（794 字、刻意公式化的议论文）连判 10 次 =
**7 次 29 分 / 1 次 28 分 / 2 次 24 分**。两处来源都是「带数量判断」的条款：

| 条款 | 出现率 | 影响 |
| --- | --- | --- |
| B5 缺「何以」板块 | 2/10（判定该段有没有因果链） | −4，**大台阶** |
| D 级（D1/D9 选哪一处） | 1/10 | −1 |
| B12 可核论据 ≤1 | 只出现在「单例＋泛称」类文章（降噪仿真卷 1/3） | −4 |

也就是说：**一般文章档位稳定；贴着分段边界的文章可能跨档**（本例 24 分 = 四类、29 分 = 三类中，
正好跨在 24/25 边界上）。方向多为少扣（偏宽松），不会误伤学生；界面上也明确标注「AI 批阅仅供参考，
以教师评分为准」。

要根治，方向是**把「数」交给模型、把「阈值」留给程序**（模型报
`counts: { bodyParagraphs, b1ParallelRun, b5NoMechanismParagraphs, hasCausalChain,
b12Evidence: string[], a7:{threeCell,body}, b7BoilerplateParagraphs, dFindings:[{code,quote}] }`，
`essay-score.ts` 按 SPEC 阈值推导 B/C/D/A7′）——判据与数值不变，只是执行者从模型换成程序。
**尚未实施**；实施时 `counts` 必须是**可选键**（缺了就照旧读编号，向后兼容），与编号冲突时以 `counts`
为准并写进 `internal.formula` 告警、不抛错。D 级只靠 counts 仍会 ±1（`dFindings` 只能保证「有 quote
才算」），要彻底收敛需另定算分规则（属改算法，不是改提示词）。

**D 级那 ±1 不打算用算分规则硬收**：有人提过「同一 code 需 ≥2 处独立证据才计」「D 级只在 ≥48 分时才计」，
两条都会**改变分值**（46 分命中 D1 就从 45 变 46），违反 SPEC §0「运行时不得自行发明规则、不得修改数值」；
§10 那句「D 级的唯一用途是区分满分和差一点点满分」是设计意图说明、不是可执行阈值。收益也小（−1、约 1/10、
不单独导致跨档），所以**不动**。真要收敛，应当让规格出 v1.6，而不是在实现里私下改口径。
程序侧只做一道证据闸门：`dFindings` 每条必须带原文引用才算命中（随 `counts` 一起做）。

**B4（素材堆砌）已改为程序推导（2026-11，线上真实误判促成的修复）**：B4 的判据是「同一段并列 **≥3** 个
素材，**且每个素材后都没有分析（有一个扣点句就不判本条）**」，模型常把「≥3」和容忍条款都漏掉——线上有一篇
1125 字《说降噪》因此被判 32，而按规格应为 36（差的就是这一条 −4）。现在提示词只报两个事实字段：
`counts.b4ItemCount`（并列素材最多的那一段里、**能具名核对的对象数**——计数粒度是「事例」：一个故事／一件事／
一部作品各算 1，**同一故事里的人物算同 1 个**，类比／泛指／自造场景不算）与 `counts.b4HasPointing`
（**只在那一段之内**、素材后有没有回扣论点／解释「为什么」的句子），程序按 `B4 ⇔ itemCount ≥ 3 ∧ !hasPointing`
推导；两字段齐时以程序为准（模型自报的 B4 摘掉／推导命中则补上，冲突写进 `formula`），缺字段退回模型自报。

> 这条修复的代价与教训：给提示词加「负面示例」（如「打比方这种不算素材」）会**把模型注意力逗引过去**，
> 反而让它更爱数类比（实测该篇 `b4ItemCount` 又从 2 回到 3、生产卷 B5／B1 开始跳）。所以只写**正面口径**
> （数什么、单位是什么、作用域在哪），并放在 §22「落笔前必答」这类靠后的位置。

**仍待下一轮的（可数条款渐进机械化）**：B1／B2／B5／B7／B12／A7′ 还是模型自报编号；C8／B4 已经交程序。
另外「`counts` 整块漏写」时目前 `formula` 不留痕迹（走兼容路径、方向偏宽），下一轮补一条痕迹便于统计漏写率。


**C8（错别字）两档的实现（2026-11 已按规格修好）**：SPEC §9 的 C8 是**两档**——≥3 处 −1、≥6 处 −2，
而 `cHits` 只传编号、带不了档位，最初实现对任何 C 编号一律 −2，于是 3–5 处会**系统性多扣 1 分**
（可能跨档，42→41）。现在改成**模型只报处数、程序判档位**：提示词输出 `counts.c8ErrorCount`（整数，
没有错别字写 0），`essay-score.ts` 按 `≥6 → −2 / 3–5 → −1 / <3 → 不计` 执行，C8 从 `cHits` 推导集合移出；
**向后兼容**：老提示词/老数据没有这个计数时退回旧行为（写了 C8 就 −2），不会抛错，`internal.formula`
里写明走的是哪条口径。

残余：模型数错别字有 **±1 噪声**（人造卷 7 处稳定报 6），阈值卡在 6，所以「真实 6 处报 5」会少扣 1 分
（方向偏宽、不误伤）。根治方案是下一轮把 C8 也改成**清单式 `c8Quotes: string[]`**（每项给「原文片段 +
正确写法」，程序取去重后的长度判档），清单还能进 `internal` 供管理员审计到底算了哪几处。

> **提示词改动的一条纪律（两次负结果换来的）**：在提示词里点某个条款编号会把模型注意力拉过去——
> 加一句「错别字不是语病，别写 C1/D1」之后，生产卷 D1 命中率从 1/10 涨到 8/10；把 B2／B5 也写进计数
> 纪律后 B1 从 0/10 复发到 2/5、锚一 43 漂到 45/46。所以**提示词只描述事实字段（要数什么、单位是什么），
> 不要写「不要写某个编号」这类禁令**。

## 正文字体与排版约定（Web）

所有 **MDX 正文**（题目材料、阅读文章、题干 / 选项、参考答案、题目解析、AI 批改内容）统一走
`font-question`（`src/app/globals.css` 的 `@utility`：Times New Roman + SimSun / 宋体 + Songti SC /
Noto Serif CJK，配 `.font-question p { line-height: 1.9 }`），字号统一 `text-lg`（18px）。

**踩过的坑（2026-11-15）**：阅读正文组件 `EnglishReading` 的 `<article>` 上写死过内联
`style={{ fontFamily: '"Times New Roman", serif' }}`。内联样式优先级最高，会盖掉外层
`ReadingLayout` / 回顾页已经挂上的 `.font-question` 字体栈，于是阅读正文的中文只能落到浏览器默认
`serif`（字形比「题目解析」的宋体栈小一圈，3x 截图实测墨迹 47×45px vs 48×48px），行高也只有
`leading-7` 的 28px（解析是 34.2px）。现已改为在 `<article>` 上挂 `font-question`、删除内联字体：
英语 / 语文的阅读正文与右侧「题目解析」的 MDX 正文完全同字号、同字体、同行高。

约定：**新增正文容器不要再写内联 `fontFamily`**，统一挂 `font-question` 类；`QuestionSection`
上那处内联字体只覆盖非 MDX 的 UI 文案，MDX 子节点各自都有 `font-question`。

## 题目 PDF 导出

题库的 PDF 全部由**服务端生成**（`src/lib/pdf/`，HTML → LibreOffice headless 转 PDF），前端只放下载链接。

| 场景 | 路由 | 内容 |
| --- | --- | --- |
| 单题回顾 | `/question/<题组 id>/review/<题号>/pdf` | 题目 + 我的作答 + 正确答案 / AI 反馈 + 解析 |
| 题组纸质作答卷 | `/question/<题组 id>/paper/pdf` | 只印题组材料与单题，按考试卷版式留白（无答案） |
| 套卷纸质作答卷 | `/test-paper/<套卷 id>/paper/pdf` | 整卷：封面信息（满分 / 时长 / 姓名班级栏）+ 按类别分大题 + 连续题号 |
| 套卷原始 PDF | `/api/test-paper/<id>/pdf` | 入库时抓到的原卷 PDF（`find-source-pdf.ts` 按标题模糊匹配素材目录）；**需登录** |
| 套卷参考答案 | `/api/test-paper/<id>/answer` | 素材目录里按标题匹配「参考答案 / 答案 / 评分说明」文件（`find-source-answer.ts`）；**需登录**；没有就不显示按钮 |

> 上表所有 PDF 路由都要求**浏览器登录态**（`gxexercise_session` 会话 cookie）。
> 未登录直接访问会返回 `401 {"error":"未登录"}`，不会开始下载。
> 原卷 / 参考答案两个接口不属于 `/api/v1`，不能用 `GXEXERCISE_API_KEY` 代替登录。
> 套卷列表里未登录时仍显示「下载试卷 / 下载答案」按钮，点击会提示先登录并跳到登录页（登录后回到该套卷详情）。

原卷 / 答案匹配（`src/lib/pdf/find-source-pdf.ts`、`find-source-answer.ts`，公共逻辑在 `source-match.ts`）的坑，改之前先看：

- 素材目录的卷别是 `一模 / 二模 / 上期中 / 下期中 / 上期末 / 下期末 / 真题`，**新增卷别目录必须同步
  `TYPES`**，否则该卷别的卷压根不进索引；
- 标题与文件名只差一个字时相似度也有 0.92，所以除了索引，还要过 `conflicts()` 这关：卷别
  （期中≠期末、一模≠二模）或学期（上≠下）对不上的候选直接排除。曾因此把「海淀期中」发成「海淀期末」。
- 答案匹配还多一道 `sameExamBatch()`：年份或区县对不上的候选直接排除（2025 海淀 vs 2026 海淀相似度
  0.92、西城 vs 海淀 0.84，只靠相似度会把别人的答案发出去）。
- 答案文件放在**同一个素材目录**里，文件名带「…参考答案」（PDF / DOCX 都认；DOCX 下载时按原格式返回）。
  「含答案」是卷子本体的老命名（如「…期中数学含答案.pdf」），`isAnswerFile()` 不把它当答案文件。
  卷子在素材目录里没有答案文件时，列表卡片和套卷详情页都不显示「下载答案」。
- 原卷索引默认排除答案 PDF，否则同一套卷的「答案解析」可能被兜底配成「原卷」；但库里确实有标题本身就是
  「参考答案」的卷（如 2019丰台/朝阳期末参考答案英语），那种卷的原卷就是答案文件，`findSourcePdf()`
  会按标题是否含答案关键词决定要不要把答案文件放进索引。
- 回归：`pnpm check:source-pdf`（`scripts/check-source-pdf.mts`）会遍历库里所有套卷，报表「未找到」
  和「卷别/学期错配」，有错配时退出码为 1；加 `--answers` 可顺带列出当前能下载答案的卷。

> 2026-11-14 起已补的答案：2026 海淀高三（上）期中 语文 / 数学 / 化学 / 政治 / 物理（其余卷等素材到位后
> 按 `2026北京海淀高三（上）期中<学科>参考答案.pdf` 命名丢进素材目录即可，不用改代码；
> 素材索引是进程内缓存，**新增后要重启 `gxexercise` 才生效**）。

「纸质作答卷」的版式约定（改 `src/lib/pdf/paper-doc.ts` 前先看）：

- 选择题：题干后留「（　　）」作答括号，选项一行排开；题干里已带括号的不重复补
- 填空题：题干里的 `<Input2>` / `<Input>` / `<ClozeBlank>` / `<Blank>` 统一印成 `___3___`（题号与前缀对齐）
- 主观题：按题型和分值给带横线的作答区（作文 22 行、英语写作 14–16 行、阅读表达 3–6 行）
- 图片版题目（化学 `<QImg>`）：按 300dpi 原始像素换算宽度、铺满版心
- 历史 / 地理 / 政治大题：材料里每个 `<AnswerBox>` 前补「（6分）」（见下节「题面分值标注」）
- 整卷按 `category` 把连续题组合并成「一、完形填空（第 1-20 题，共 20 单题，共 30 分）」，作文类另起一页

**LibreOffice 排版踩坑（务必遵守）**：它的 HTML 导入能力有限，以下写法才会真正生效，否则会出现
「图片铺满整页 / 横线消失 / 只剩数字」的问题：

1. `img` 的 CSS `width` / `max-width` / `max-height` **全部被忽略**，只有 HTML 属性 `width` + `height`（单位 pt）生效，
   所以打印前要用 `image-size.ts` 读出图片像素尺寸再折算；
2. 空 `div` / `td` 的 `border-bottom` 不渲染 —— 作答横线用真实下划线字符（`___`）画；
3. `page-break-inside: avoid` 基本无效，分页交给正文自然流动；
4. 中文字体依赖服务器安装的 SimSun（`~/.fonts/simsun.ttf`），图片素材目录由 `MD_IMAGES_ROOT` 指定
   （默认 `/home/gxwtf/jingshibang/output_docx_to_md`）。

## 试卷导入

`problem_generate/` 目录按试卷归档了 docx / txt / md / json 多种格式文件。典型流程：

1. 使用 `parse-exam.js` 将试卷 docx 解析为结构化 JSON
2. 使用 `import-exam.ts` 将 JSON 写入数据库（自动建立题组、套卷及题项关联）

脚本依赖 `.env` 中的 `DATABASE_URL`，通过 `npx tsx` 运行。

**套卷标题约定（重要）**：`TestPaper.title` 一律以学科名结尾，如 `2026北京海淀高三（上）期中数学`。
各科解析产物本来就带，只有英语的 `paper.title` 一直是 `2026北京海淀高三（上）期中`（没有「英语」），
所以英语的两个入库脚本（`scripts/import-english-json.ts`、`problem_generate/import-exam.ts`）在写库前
统一过一遍 `paperTitleWithSubject()`（`src/constants/subjects.ts`，幂等，已有学科名不会再补）。
`scripts/sync-json-to-db.ts` 找套卷时对两种标题都兼容，老库/新库都能匹配。

英语 JSON 有两个根目录，`--type` 批量时都会找：老的 `output_json/<类型>/英语/`、
新的 `output_json_english/<类型>/`（2026 上学期的期中卷只在后者）。

```bash
npx tsx problem_generate/import-exam.ts "<json 文件或目录>"      # 导入（新建套卷）
npx tsx problem_generate/import-exam.ts --delete "<套卷标题>"     # 删除某套
npx tsx problem_generate/import-exam.ts --delete --all            # 删除全部英语内容
```

⚠ **导入不是幂等的**：同一份 JSON 导两次会得到两套同名套卷，`--delete "<标题>"` 会按标题
删除（连同该卷的作答记录）。重复导入前请先删同名套卷。

### 数学解答题 / 物理实验题 + 计算题（2026-11 新增，三类题型）

数学与物理原本只有「选择 / 填空」，2026-11 起补上非选择题，形态与化学一致（**不按小问拆分**），
但题面是 **LaTeX 文本 + 裁图**（与两科选择题同一条 PDF 页图多模态链路），不是化学的整题截图：

| 题型 | `QuestionGroup.questionType` | `category` | 批阅 |
| --- | --- | --- | --- |
| 数学解答题 | `math-solve` | 三角 / 概统 / 立几 / 解几 / 导数 / 新定义 | **不批阅**（只给参考答案对照） |
| 物理计算题 | `physics-solve` | 力学 / 电磁学 / 热学 / 光学 | **不批阅** |
| 物理实验题 | `physics-fill` | 实验题 | **AI 批改**，结构与生物 `biology-fill` 完全一致 |

- `math-solve` / `physics-solve`：一道大题 = 一个题组（组名 `<卷>·第N题`）+ 一条 `text` 单题，
  题干与整题参考答案都在那条单题上；题组 `content` 为空。因为不做 AI 批改，提交直接落
  `gradingStatus=skipped`（见 `excellent-answer-rules.ts` 的 `isUngradedQuestion`），**不会卡 pending**。
- `physics-fill`：题组 `content` = 材料 + 各小问设问（空位内联 `<Input>` / `<InputLong>`），
  **一个空一条单题**（`questionType=input`，id = 题号×100+序号），提交后进 `pending` 由 Worker 逐空判分，
  提示词是 `src/lib/grading-prompts/physics-fill/`。
  批改时 `{stem}` 取**题组材料**（单题 content 为空），见 `src/lib/grading-stem.ts`。
- 分类用确定性关键词分类器（数学 `math_category.py`、物理 `physics_category.py`，强标记权重 3 / 普通词 1 +
  位置先验），判不准落 `.review.txt`；物理的「填空式选择题」（卷面单列的填空题、以实验为主体的选择题）
  一律归 `实验题`，因为内容上是实验主体。

```bash
# ① 解析（在 ~/jingshibang/exam-parser）
python3 convert_math_pdf.py -T 一模 -w 4            # 先跑选择 / 填空（老链路）
python3 convert_math_big.py -T 一模 --force         # 再追加 6 个解答题 section（幂等，只替换自己那几节）
python3 math_category.py --json ../output_json_math/一模/数学/<卷>.json --dry-run

python3 convert_physics_pdf.py -T 一模 -w 8 && python3 keep_choice_only.py --type 一模 --subject 物理 --apply
python3 convert_physics_big.py -T 一模 --force      # 追加实验题（physics-fill）与计算题（physics-solve）
python3 physics_category.py --json ../output_json_math/一模/物理/<卷>.json --dry-run

# ② 入库（在 ~/gxexercise）
npx tsx scripts/import-big-questions.ts --dry-run                        # 契约里钉死的 16 份示例卷
npx tsx scripts/import-big-questions.ts --type 一模 --subject 数学 --apply
npx tsx scripts/import-big-questions.ts --rollback /home/gxwtf/bigq/import-manifest.json
```

`import-big-questions.ts` 的两条路径：**卷已存在**只追加新 section 的题组（既有题目 id 不动，二模那 6 套就是这样补的）、
**卷不存在**整卷新建；图片复制到 `output_docx_to_md/<类型>/<学科>/<卷>/images/` 并改写为 `/exam-images/...`。
`--apply` 之外一律 dry-run，幂等（同 JSON 再跑应为 0 变更）；`--force` 重导前先快照作答，映射不上直接中止。

### 化学：非选择题按题型拆组（物质结构与性质 / 化学反应原理 / 有机化学基础 / 工业流程 / 实验探究）

化学图片版套卷里，选择题是一个大组，**非选择题一题一组**（和生物一致）：组名 `<卷>·第N题`，
题型（物质结构与性质 / 化学反应原理 / 有机化学基础 / 工业流程 / 实验探究，即
`src/constants/subjects.ts` 中 `categoryToRoute['化学']` 的键）放在题组的 `category` 上，题库导航可直接筛。
题型由流水线分类器 `exam-parser/chem_category.py` 给出（`paper.json` 每题带 `category` + `score`）：

- **题型按内容判**（关键词打分：结构/原理/有机/流程/探究各自一套强标记词，强标记权重 3、普通词 1）；
  2021+ 用位置（15结构 16原理 17有机 18流程 19探究）当先验，内容能明确判定时覆盖位置；
  2020 及以前纯内容判、判不准才退老卷位置表（25-28 / 8-11 序）。

```bash
python3 ~/jingshibang/exam-parser/chem_category.py --all --json /tmp/chem_categories.json
npx tsx scripts/split-chemistry-fill.ts --map /tmp/chem_categories.json --dry-run      # 先看分类表
npx tsx scripts/split-chemistry-fill.ts --map /tmp/chem_categories.json --apply        # 原地搬家，不换题 id
npx tsx scripts/split-chemistry-fill.ts --map <json> --paper "<卷名>" --apply --force   # 改完分类重跑单卷
npx tsx scripts/repair-chemistry-groups.ts --apply   # 分组被误伤时按 Question.source 找回孤儿题
```

`--apply` 只做「每题建一个组 + 题目原地搬组 + 删掉空的旧组 + 重排套卷顺序 + 重算分值」，
**不动选择题组**，题目 id 不变（作答 / 优秀解答引用不受影响）。

### 整卷学科（生物 / 历史 / 地理 / 政治）：`scripts/import-subject-json.ts`

这四科是「选择题一组 + 一个大题一个 section」的同构结构（材料挂在题组 `content`，
小问是 `<Input>/<InputLong>` 的「空」），统一用一个泛化入库脚本（`import-biology-json.ts` 的泛化版）：

```bash
npx tsx scripts/import-subject-json.ts --subject 历史 --type 一模 --dry-run    # 结构自检 + 缺图/分值/答案
npx tsx scripts/import-subject-json.ts --subject 地理 --type 一模 --manifest ~/backups/imp.json
npx tsx scripts/import-subject-json.ts --subject 政治 --file <json> --force    # 重导：作答快照→映射→重建
npx tsx scripts/import-subject-json.ts --subject 政治 --delete "<套卷标题>"
npx tsx scripts/import-subject-json.ts --rollback ~/backups/imp.json          # 按清单整批回退
```

- `--dry-run` 的自检会逐卷报：内联空个数≠小问数、小问无参考答案/分值≤0、选择题答案不在选项内、
  题组小问合计≠大题分值、卷面总分≠题组合计、`/exam-images/**` 引用的图不在磁盘上（含「（教师版）」目录变体）。
- `--force` 重导**不会丢作答**：先快照旧题组与作答，按「题组名 + 题干内容指纹」映射到新 id 重建
  （没有作答的旧题组不参与映射，所以「按模块分组的老卷 → 按大题分组的新卷」也能过）；
  映射不上直接中止，确实要丢弃才加 `--drop-submissions`。
- `--manifest` 会记录本次导入的 `{subject,title,paperId}`，`--rollback` 按它整批删除（用于试跑回退）。

### 历史 / 地理 / 政治大题：题面自动标分值、回顾页不叠重复题号（2026-11-12）

这三科的大题是「材料里内联设问 + `<AnswerBox>` 大答题框」，**一条小题对应材料里一个
`<AnswerBox>`**（入库自检已保证：每组的 AnswerBox 数 == 小题数）。两处显示规则在
`src/lib/score-annotate.ts`：

- **设问后补「（6分）」**：渲染前按小题分值把分值插到对应 `<AnswerBox>` 之前（= 设问句末）。
  **只改显示**——数据库 `content` 不动，判分提示词（`grading-stem.ts` 直接读库）也不受影响；
  设问里已经手写过分值的自动跳过（幂等）。接入点：练习页、套卷练习页、回顾页（左栏材料 +
  右栏本题设问）、纸质作答卷（`paper-source.ts`）、分析报告（`report-source.ts`）、单题 PDF。
- **Web 端用 nowrap 包住**：中文行内可在「6」和「分」之间折行，实测会把「（6分）」折成两行，
  所以 Web MDX 输出 `<span className="whitespace-nowrap">（6分）</span>`；
  PDF 走 LibreOffice（不认 `white-space`），那边传 `{ html: false }` 保持纯文本。
- **回顾页题号去重**：题干自带「（1）（2）」卷面编号时，右侧不再叠一层系统题号
  （原来显示成「1.（1）结合材料…」），题号导航交给上方的 1/2/3 切换按钮。
- 生物 / 物理的 `<Input>` / `<InputLong>` 是逐空判分的小空（一题十几个空），**不走**这套标注。

**回顾页「参考答案」里的 Markdown 表格**（政治 / 地理的「等级赋分」表最典型）：回顾页原先对
所有答案做 `replace(/\n/g, '\n\n')` 保留分段，表格行之间被插空行后 GFM 表格就不再成立，
整张表退化成一行行「| 水平4 | 观点鲜明… |」纯文本。现改用 `doubleNewlinesPreserveTables()`
（`src/lib/mdx-text.ts`）：表头行 + 分隔行进入「表格态」，表内保持单换行，其余照旧变空行；
回顾页的参考答案 / 我的作答 / 历史作答 / 优秀解答四处都走它。PDF 侧走 `markdownToHtml`，
本来就支持 pipe 表格。

### 批量维护题库数据

本仓库只负责「JSON → 数据库」这一步。上游（爬取菁师帮新卷、docx → md → JSON、校验、批量入库、
存量题干回填）由 `/home/gxwtf/jingshibang` 的流水线脚本负责，操作手册见
`/home/gxwtf/jingshibang/README.md`：

| 脚本 | 用途 |
| --- | --- |
| `jingshibang/check_missing.py` | 仅爬取线上新增的卷子（只下载缺失部分） |
| `jingshibang/update_bank.py` | 按卷子跑 md → JSON → 校验 → 入库（`--list` 可看进度，`--replace` 覆盖同名套卷） |
| `jingshibang/exam-parser/backfill_re_stems.py` | 用 md 重算「阅读表达」题干并回填 `Question.content`（不调 AI） |

### JSON 修好之后：原地回灌生产库（`scripts/sync-json-to-db.ts`）

上游 `exam-parser/qa_scaffold.py --repair --apply` 修完 JSON（空答案、答案不在选项内、图片路径、
分值兜底等，逐卷留痕 `<卷>.review.txt`）之后，生产库里的相应题目**还是旧数据**。
用 `scripts/sync-json-to-db.ts` 把 JSON 原地同步进去——**只 update，不 delete / create**，
题目与题组的 ID 都不变，所以作答记录（`QuestionSubmission` / `QuestionGroupSubmission`）原样保留。

```bash
npx tsx scripts/sync-json-to-db.ts --subject 语文 --type 二模 --dry-run     # 先看「将变更条数」
npx tsx scripts/sync-json-to-db.ts --subject 语文 --type 二模 --apply       # 真正写库
npx tsx scripts/sync-json-to-db.ts --subject 英语 --type 一模 --file <json> --apply
npx tsx scripts/sync-json-to-db.ts --subject 数学 --type 二模 --apply --report /tmp/sync-数学.md
```

- **JSON 根**（按学科自动选）：英语 → `output_json/<类型>/英语/`；语文 → `output_json_chinese/<类型>/`；
  政治 → `output_json_politics/<类型>/`；数学 / 物理 / 化学 → `output_json_math/<类型>/<学科>/`。
- **结构自动识别**：`sections`（英语 / 数学 / 物理 / 化学）与 `groups`（语文 / 政治）都支持。
- **匹配口径**（与 `sync-math-json.ts` 一致，找不到就跳过，**绝不用「新建」兜底**）：
  1. `TestPaper`：`title = paper.title`（或文件名去 `.json`）且 `subject` 一致，找不到记「库中缺卷」；
  2. 题组：`PaperItem.orderIndex` 顺序对 JSON 的 section / group 顺序，**两边数量不等就跳过整卷**（顺序不可信时不冒错位的险）；
  3. 单题：`GroupItem.orderIndex` 顺序对 JSON questions 顺序，数量不等则跳过该题组。
- **写哪些字段**：`Question.content / options / answer / analysis / score`；
  `QuestionGroup.title / content / category / score`（题组标题沿用该卷既有命名法：
  「卷名·分类」的继续用分类，英语那种「节标题」的继续用节标题，**试卷名一律不改**）。
- **图片**：JSON 里若是相对 `images/x.png` → 改写为 `/exam-images/<类型>/<学科>/<卷>/images/x.png`；
  链接目标里的空格与 ASCII 括号做百分号编码（否则 CommonMark 会把图片链接截断）。
- 几个保守约定：JSON 里为空的字段**不覆盖**库里的值（防抹掉人工补充内容）；选项 ID 大小写沿用库里的
  （英语 / 语文 / 数学是 `a/b/c`，物理是 `A/B/C`），只换 label，避免动到学生作答里存的 ID；
  题组分值优先取 JSON `score`，缺失时才用单题合计；库中该卷若是**图片版**（题面 `<QImg>`，化学就是这种情况）
  而 JSON 是文本版，不同源，直接跳过并记警告。
- 跑完 `--dry-run` 应显示「需变更 0」（幂等），可据此确认库与 JSON 已一致。
- 化学注意：库里 108 份化学卷都是**图片版**（`output_image_questions`，题面 `<QImg>`），
  `output_json_math/<类型>/化学` 是文本版，两者不同源，本脚本会全部跳过。
