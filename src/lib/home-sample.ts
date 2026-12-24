/**
 * 首页「先做一道真题」体验位的取题判据（纯函数，接口与自检脚本共用）。
 *
 * 首页那块走 MDX 渲染（remark-gfm + remark-math + rehype-katex + 题库语义组件），
 * 所以题干／选项可以是：
 * - 数学公式（`$…$` / `$$…$$`，KaTeX 必须能解析）；
 * - 图片（Markdown `![](...)` 与题库的 `<QImg src="/exam-images/..." px="…" />`）；
 * - GFM 表格（历史 / 政治 / 生物的表格题）；
 * - `<Dot>` / `<U>` 这类加点、下划线语义标签。
 *
 * 仍然不能上首页的：
 * 1. **坏标记**：未知标签、非法图片路径、解析不了的公式、多余图片语法；
 * 2. **不可答**：需要题组材料（在 SQL 侧判定，材料不在题干里就不下发）、
 *    没有图／表却指代「如图 / 下表」、题组小问、试卷级说明；
 * 3. **版式**：可见正文（去掉图片、标签后的文字）12–420 字；纯图片题干（化学截图题）
 *    允许可见正文为空，但仍受图片是否合法、选项是否合格的约束；
 * 4. **占位选项**：选项只有 `A/B/C/D` 字母时，仅当题干图片或题干表格已经承载了
 *    选项内容（如化学整题截图、表格题）才允许，并把占位选项的展示文本清空，
 *    页面只显示字母供点选。
 */

import katex from "katex"

/** 首页只发四选一，且答案必须落在这四个字母里 */
export const HOME_SAMPLE_OPTION_IDS = ["A", "B", "C", "D"] as const

/** 可见正文长度上下限：太短没信息量，太长首页卡片撑爆（有图片时允许短于下限） */
export const HOME_SAMPLE_MIN_LEN = 12
export const HOME_SAMPLE_MAX_LEN = 420

export interface HomeSampleOption {
  id: string
  /** 用于 MDX 序列化的展示文本；占位选项为空串（页面只显示字母） */
  label: string
}

/** 图片：Markdown 图片与题库自定义的 `<QImg …>` */
const IMG_MD_RE = /!\[[^\]]*\]\([^)]*\)/g
const IMG_Q_RE = /<QImg\b[^>]*\/?>/gi
const IMG_MD_SRC_RE = /!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+[^)]*)?\s*\)/g
const IMG_Q_SRC_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const IMG_EXT_RE = /^\/exam-images\/[^?#]+\.(?:png|jpe?g|gif|webp|svg)(?:[?#].*)?$/i
/** 表格：markdown 表格（行首竖线） */
const TABLE_RE = /^\s*\|/m
/** 图指代：题干里出现这些词，必须真的有图（或表格）才能做 */
const FIG_REF_RE =
  /读图|如图|图中|下图|上图|见图|右图|左图|据图|由图|看图|图示|图\s*[0-9一二三四五甲乙丙丁]|图\s*[（(]\s*[0-9a-zA-Z]|示意图|统计图|折线图|柱状图|曲线图|结构图|流程图|坐标图/
/** 表指代：需要表格或图片承载 */
const TABLE_REF_RE = /下表|上表|如表|见下表|表中|表格/
/** 试卷级说明（「本部分共 8 小题，每小题 4 分」「本试卷满分 100 分」）：不属于题目，别放上首页 */
const PAPER_NOTE_RE = /本部分共|本试卷满分|考试时间/
/** 卷面排版指代：「加点 / 画线 / 加横线 / 波浪线」——需要有对应语义标记才能做 */
const UNDERLINE_REF_RE = /画波浪线|波浪线|画线|加横线|下划线|加点|着重号/
/** 题库里表示「加点 / 加横线」的语义标记 */
const UNDERLINE_MARKUP_RE = /<Dot>|<U>/
/** 题组提示：说明这是某道大题下的一小问，题干本身不完整 */
const GROUP_HINT_RE =
  /据此\s*[、,，]?\s*回答|回答\s*第?\s*\d+\s*[、,，～~\-—至]\s*\d*\s*题|完成下面(?:小)?题|完成下列(?:小)?题/
/** Markdown 强调符号：首页体验位保持简洁，不启用加粗语法 */
const MARKDOWN_EMPHASIS_RE = /\*\*/

const BR_RE = /<br\s*\/?>/gi
const INLINE_TAG_RE =
  /<\/?(?:Dot|U|Center|RightAlign|Sup|Sub|B|I|Small|Em|Strong)(?:\s[^<>]*)?\/?>/gi
/** 还有剩余尖括号标签 → 说明有不认识的标记，不能上首页 */
const LEFTOVER_TAG_RE = /<\/?[A-Za-z][^<>]*>/

function stripImages(text: string): string {
  return text.replace(IMG_Q_RE, "").replace(IMG_MD_RE, "")
}

/** 取出文本里所有图片地址（Markdown 图片 + `<QImg>`） */
function imageSources(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(IMG_MD_SRC_RE)) out.push(String(m[1] ?? "").trim())
  for (const m of text.matchAll(IMG_Q_RE)) {
    const src = m[0].match(IMG_Q_SRC_RE)
    out.push(src ? String(src[1] ?? src[2] ?? "").trim() : "")
  }
  return out
}

/** 图片地址只认题库自己的 /exam-images/ 路径（不允许外链、data URI 或目录穿越） */
function isValidImageSrc(src: string): boolean {
  return IMG_EXT_RE.test(src) && !src.includes("..")
}

/** 图片标记是否完整、地址是否都在白名单路径下 */
function mediaMarkupValid(text: string): boolean {
  const sources = imageSources(text)
  if (sources.some((src) => !isValidImageSrc(src))) return false
  const rest = stripImages(text)
  return !/!\[|<QImg/i.test(rest)
}

/** 去掉已知的语义标签后是否还有不认识的标签（`<QImg>` 单独由 mediaMarkupValid 校验） */
function hasUnknownTag(text: string): boolean {
  const rest = text.replace(INLINE_TAG_RE, "").replace(IMG_Q_RE, "")
  return LEFTOVER_TAG_RE.test(rest)
}

/**
 * 把题干/选项里「纯文本渲染不了」的语义标签去掉（用于可见正文长度、图指代等检查）：
 * `<Dot>冗</Dot>` → `冗`，`<U>飘</U>` → `飘`，`<br>` → 换行。
 * 图片标记不在这里处理 —— 先由 `stripImages()` 去掉，图片本身另做校验。
 */
export function stripInlineTags(text: string): string {
  return text
    .replace(BR_RE, "\n")
    .replace(INLINE_TAG_RE, "")
    .replace(/[ \t\u3000]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

/** 校验一段文本里的公式：支持 `$…$` / `$$…$$`，公式外的裸 LaTeX 命令仍算不合格 */
function mathValid(text: string): boolean {
  if (!text.includes("$") && !text.includes("\\")) return true
  let rest = ""
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "\\" && text[i + 1] === "$") {
      rest += "\\$"
      i += 2
      continue
    }
    if (ch === "$") {
      let display = false
      let start = i
      let end = -1
      if (text[i + 1] === "$") {
        display = true
        const e = text.indexOf("$$", i + 2)
        if (e !== -1) {
          end = e
          i = e + 2
        }
      } else {
        let j = i + 1
        while (j < text.length) {
          if (text[j] === "\\" && text[j + 1] === "$") {
            j += 2
            continue
          }
          if (text[j] === "$") {
            end = j
            break
          }
          if (text[j] === "\n") break
          j += 1
        }
        i = end === -1 ? start + 1 : end + 1
      }
      if (end === -1) return false
      const expr = display ? text.slice(start + 2, end) : text.slice(start + 1, end)
      try {
        // 与渲染时保持一致的容错口径；这里只判断能否解析，不抛错给页面
        katex.renderToString(expr, { throwOnError: true, strict: "ignore", displayMode: display })
      } catch {
        return false
      }
      rest += " M "
      continue
    }
    rest += ch
    i += 1
  }
  // 数学段之外还残留 `\frac` 之类的裸 LaTeX 命令 → 纯文本里会原样显示成源码
  return !/\\[A-Za-z]{2,}/.test(rest)
}

/** 去掉题干开头的「（4分）」、重复段落、题组提示；保留语义标签与图片供 MDX 渲染 */
function cleanPromptCore(raw: string): string {
  let text = raw
    .replace(/^\s*\*\*[^*\n]{0,16}(选择题|非选择题)[^*\n]{0,16}\*\*\s*/g, "")
    .replace(/^[\s\u3000]*[（(]\s*\d*\s*分\s*[）)]\s*/g, "")
    .replace(/^[ \t]*[-–—•·]\s+/gm, "")
    .trim()
  const paras = text.split(/\n{2,}/)
  const out: string[] = []
  for (const p of paras) {
    const key = p.replace(/\s+/g, "")
    const prev = out.length ? out[out.length - 1].replace(/\s+/g, "") : ""
    if (key && key === prev) continue
    out.push(p)
  }
  text = out.join("\n\n").trim()
  return text
    .replace(/[，,]?\s*据此\s*[、,，]?\s*回答\s*第?\s*\d+\s*[、,，～~\-—至]\s*\d*\s*题[．。.]?/g, "")
    .replace(/回答\s*第?\s*\d+\s*[、,，～~\-—至]\s*\d*\s*题[．。.]?/g, "")
    .trim()
}

/** 展示用题干（保留 MDX 标记） */
export function cleanPromptForDisplay(raw: string): string {
  return cleanPromptCore(String(raw ?? ""))
}

/** 可见正文（去掉图片、标签后的纯文本；用于长度与图/表指代判断） */
export function cleanPrompt(raw: string): string {
  return stripInlineTags(stripImages(cleanPromptCore(String(raw ?? "")))).trim()
}

/** 不可出的原因码（自检脚本按它统计，名字要稳定） */
export type HomeSampleReject =
  | "empty"
  | "too-short"
  | "too-long"
  | "image"
  | "bad-image"
  | "table"
  | "math"
  | "figure-ref"
  | "table-ref"
  | "paper-note"
  | "underline-ref"
  | "group-hint"
  | "markdown"
  | "unknown-tag"
  | "options"

/** 题干或选项里有没有「加点 / 加横线」的语义标记 */
function hasUnderlineMarkup(q: HomeSampleCandidate): boolean {
  const rawLabels = Array.isArray(q.options)
    ? q.options
        .map((item) =>
          item && typeof item === "object" && typeof (item as { label?: unknown }).label === "string"
            ? (item as { label: string }).label
            : "",
        )
        .join("\n")
    : ""
  return UNDERLINE_MARKUP_RE.test(`${String(q.content || "")}\n${rawLabels}`)
}

export interface HomeSampleCandidate {
  content: string
  options: unknown
  answer: string
}

export interface HomeSampleVerdict {
  ok: boolean
  reason?: HomeSampleReject
  /** 展示用题干（保留公式 / 图片 / 表格 / 语义标签，交给 MDX 渲染） */
  prompt: string
  options: HomeSampleOption[]
}

/**
 * 题干 + 选项的渲染/可答判定（不含「材料是否在题组里」那一层，那层要查题组，放在 SQL 里做）。
 */
export function inspectHomeSample(q: HomeSampleCandidate): HomeSampleVerdict {
  const rawContent = String(q.content || "")
  const rawOptions = Array.isArray(q.options) ? q.options : []
  const rawLabels = rawOptions.map((item) =>
    item && typeof item === "object" && typeof (item as { label?: unknown }).label === "string"
      ? (item as { label: string }).label
      : "",
  )

  const contentDisplay = cleanPromptForDisplay(rawContent)
  const prompt = cleanPrompt(rawContent)
  const contentImages = imageSources(rawContent)
  const labelImages = rawLabels.flatMap((label) => imageSources(label))
  const hasImage = contentImages.length > 0 || labelImages.length > 0
  const stemHasImage = contentImages.length > 0
  const hasTable = TABLE_RE.test(rawContent)

  // 先看题干（化学那种「题干就是一张图」的题，先报图片/长度比报选项不合格准确）
  if (!contentDisplay) return { ok: false, reason: "empty", prompt, options: [] }
  if (prompt.length < HOME_SAMPLE_MIN_LEN && !hasImage) {
    return { ok: false, reason: "too-short", prompt, options: [] }
  }
  if (prompt.length > HOME_SAMPLE_MAX_LEN) {
    return { ok: false, reason: "too-long", prompt, options: [] }
  }

  // 图片必须完整且只来自 /exam-images/
  if (!mediaMarkupValid(rawContent) || rawLabels.some((label) => !mediaMarkupValid(label))) {
    return { ok: false, reason: "bad-image", prompt, options: [] }
  }
  if (hasUnknownTag(rawContent) || rawLabels.some((label) => hasUnknownTag(label))) {
    return { ok: false, reason: "unknown-tag", prompt, options: [] }
  }

  // 公式：题干与选项都要能通过 KaTeX 解析
  const mathTargets = [stripImages(rawContent), ...rawLabels.map((label) => stripImages(label))]
  if (mathTargets.some((text) => !mathValid(text))) {
    return { ok: false, reason: "math", prompt, options: [] }
  }

  // 图/表指代：必须真的有图或表承载
  if (FIG_REF_RE.test(prompt) && !(hasImage || hasTable)) {
    return { ok: false, reason: "figure-ref", prompt, options: [] }
  }
  if (TABLE_REF_RE.test(prompt) && !(hasTable || hasImage)) {
    return { ok: false, reason: "table-ref", prompt, options: [] }
  }
  if (PAPER_NOTE_RE.test(prompt)) return { ok: false, reason: "paper-note", prompt, options: [] }
  if (UNDERLINE_REF_RE.test(prompt) && !hasUnderlineMarkup(q)) {
    return { ok: false, reason: "underline-ref", prompt, options: [] }
  }
  if (GROUP_HINT_RE.test(prompt)) return { ok: false, reason: "group-hint", prompt, options: [] }
  if (MARKDOWN_EMPHASIS_RE.test(prompt) || prompt.includes("每小题")) {
    return { ok: false, reason: "markdown", prompt, options: [] }
  }

  // 选项：A–D、四个、去重；图片选项按图片合法即可，占位 A/B/C/D 由题干图片或表格承载时放行
  const parsed: HomeSampleOption[] = []
  const seen = new Set<string>()
  let placeholders = 0
  for (const raw of rawOptions) {
    if (!raw || typeof raw !== "object") continue
    const rec = raw as Record<string, unknown>
    const id = typeof rec.id === "string" ? rec.id.trim().toUpperCase() : ""
    if (!(HOME_SAMPLE_OPTION_IDS as readonly string[]).includes(id) || seen.has(id)) continue
    const rawLabel = typeof rec.label === "string" ? rec.label : ""
    const plainLabel = stripInlineTags(stripImages(rawLabel)).trim()
    const labelHasImage = imageSources(rawLabel).length > 0

    if (/^[A-Da-d]$/.test(plainLabel)) {
      placeholders += 1
      seen.add(id)
      parsed.push({ id, label: "" })
      continue
    }
    if (!plainLabel && !labelHasImage) continue

    if (FIG_REF_RE.test(plainLabel) && !(hasImage || hasTable)) {
      return { ok: false, reason: "figure-ref", prompt, options: parsed }
    }
    if (TABLE_REF_RE.test(plainLabel) && !(hasTable || hasImage)) {
      return { ok: false, reason: "table-ref", prompt, options: parsed }
    }
    if (MARKDOWN_EMPHASIS_RE.test(plainLabel)) {
      return { ok: false, reason: "markdown", prompt, options: parsed }
    }
    seen.add(id)
    parsed.push({ id, label: rawLabel.trim() })
  }

  if (placeholders > 0) {
    // 占位选项对应的内容必须由题干图片（化学截图题）或题干表格展示
    if (!(stemHasImage || hasTable)) return { ok: false, reason: "options", prompt, options: parsed }
    if (parsed.length !== 4) return { ok: false, reason: "options", prompt, options: parsed }
  }

  const options = parsed.sort((a, b) => a.id.localeCompare(b.id))
  const answer = String(q.answer || "").trim().toUpperCase()
  if (options.length !== 4 || !(HOME_SAMPLE_OPTION_IDS as readonly string[]).includes(answer)) {
    return { ok: false, reason: "options", prompt, options }
  }

  return { ok: true, prompt: contentDisplay, options }
}
