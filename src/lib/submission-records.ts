// 作答记录页（/records 与 /admin/submissions）共用的常量与格式化函数
//
// 纯函数 + 常量，不依赖数据库；服务端组件与客户端组件都可安全引用。

import { meetsExcellentStandard } from "./excellent-answer-rules"

/** 需要 AI 批改的题型（其余客观题提交即完成批改）。
 *  `*-fill` = 生物 / 历史 / 地理 / 政治 / 物理实验的大题：每个小问都是主观题，提交后进 pending 等 Worker 判分，
 *  这里补上之后 records / admin 才能筛到这些题型的「待 AI 批改」。
 *  注意：数学解答题（math-solve）/ 物理计算题（physics-solve）**故意不在这里** —— 它们没有批改提示词，
 *  提交时就落 skipped（见 excellent-answer-rules.ts 的 isUngradedQuestion），永远不会产生 pending。 */
export const AI_GRADEABLE = [
  "en-writing", "reading-expression", "作文", "英文写作", "英语作文", "阅读表达",
  "biology-fill", "history-fill", "geography-fill", "politics-fill", "physics-fill",
]

export const needsAiGrading = (questionType: string) => AI_GRADEABLE.includes(questionType)

/** 排序方式 → Prisma orderBy */
export const ORDER_MAP: Record<string, Record<string, "asc" | "desc">[]> = {
  time_desc: [{ createdAt: "desc" }],
  time_asc: [{ createdAt: "asc" }],
  score_desc: [{ score: "desc" }, { createdAt: "desc" }],
  score_asc: [{ score: "asc" }, { createdAt: "desc" }],
}

/** 时间显示：2026/10/29 05:56 */
export function formatDateTime(date: Date | null | undefined) {
  if (!date) return "-"
  return new Date(date).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export const round1 = (n: number) => Math.round(n * 10) / 10

/** 得分显示：18 / 20（只有得分时显示 18） */
export const scoreText = (score: number | null | undefined, max: number | null | undefined) => {
  if (score == null) return "-"
  return max ? `${round1(score)} / ${max}` : `${round1(score)}`
}

/** 批改状态 → 中文文案 */
export function gradingStatusText(status: string | null | undefined) {
  switch (status) {
    case "pending":
      return "待批改"
    case "graded":
      return "已批改"
    case "failed":
      return "批改失败"
    default:
      return status || "-"
  }
}

/** 从作答内容 JSON 里取出可读文本（作文/阅读表达为 { answer }，其他题型回退为 JSON） */
export function answerText(content: unknown): string {
  if (content == null) return ""
  if (typeof content === "string") return content
  if (typeof content === "object" && "answer" in (content as Record<string, unknown>)) {
    const answer = (content as { answer?: unknown }).answer
    if (typeof answer === "string") return answer
    if (Array.isArray(answer)) return answer.map((x) => String(x)).join("\n")
  }
  try {
    return JSON.stringify(content, null, 2)
  } catch {
    return ""
  }
}

/**
 * 判定一道小题是否为「错题」（个人错题筛选的口径）。
 *
 * 判据复用「优秀标准」：`meetsExcellentStandard` 对作文类题型（语文大作文 / 微写作 /
 * 英语作文 / 阅读表达）按 EXCELLENT_RATIOS 的优秀得分率判定，对其它题型阈值就是满分
 * （`excellentScoreThreshold` 对未收录题型直接返回 maxScore）。因此：
 * - 作文类未达优秀标准 → 错题；
 * - 其它题未得满分 → 错题。
 *
 * `groupType` 传题组题型（与 admin 详情页判定「达到优秀标准」同口径，见
 * admin/submissions/[id]/page.tsx 的 `meetsExcellentStandard(group.questionType, …)`）。
 * 中文别名（阅读表达 / 英语作文 / 语文作文 等）在入库时已是标准写法，这里仍做一层兜底映射，
 * 与判分体系 getGradingPrompt 的 normalizeType 同口径，避免个别历史题组存中文名时漏判。
 * 无分数（待批改 / 不判分 / 批改失败）时无法判定，不视为错题。
 */
export function isWrongQuestion(
  groupType: string,
  score: number | null | undefined,
  maxScore: number,
): boolean {
  if (score == null || !Number.isFinite(score) || maxScore <= 0) return false
  const t = (groupType || "").trim()
  const normalized =
    t === "阅读表达" ? "reading-expression" :
    t === "英文写作" || t === "英语作文" || t === "作文" ? "en-writing" :
    t === "语文作文" || t === "中文写作" || t === "大作文" ? "chinese-essay" :
    t
  return !meetsExcellentStandard(normalized, score, maxScore)
}
