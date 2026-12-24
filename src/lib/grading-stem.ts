/**
 * 批改用的「题面」（{stem}）取值口径。
 *
 * 判分不仅需要本小题题面，还需要整道大题 / 材料作为辅助信息：
 * - 大部分题型：`QuestionGroup.content` 是整道大题的材料（语文阅读材料、英语阅读文章、
 *   历史/地理/政治材料与全部设问），`Question.content` 是本小题题面；
 * - 生物 / 物理实验题（`*-fill`）：单题 `content` 为空，题面在题组 `content` 上；
 * - 语文大作文（`chinese-essay`）：题组 `content` 为空，题面在单题 `content` 上；
 * - 英语作文等偶发两处题面完全一致，合并时去重。
 *
 * 2026-12-24 起统一把「整道大题/材料 + 本小题题面」都传给模型：
 * 两处都非空且不同时拼成带小标题的两段；只有一处时直接用那一处。
 */

/** 清理成适合进提示词的文本：去掉图片 Markdown，占位符换成 ____ */
export function toGradingStem(content: string): string {
  return (content || "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<(InputLong|Input2|Input|AnswerBox)\b[^>]*>\s*<\/\1>/g, "____")
    .replace(/<(InputLong|Input2|Input|AnswerBox)\b[^>]*\/>/g, "____")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

function normalizeForCompare(text: string): string {
  return text.replace(/\s+/g, "").trim()
}

/**
 * 返回给 AI 的 {stem}：
 * - 单题题面与题组材料都非空且不相同：两段都带上（整道大题作辅助信息，小题题面供对齐）；
 * - 只有其一：返回那一个（兼容 `*-fill` 单题 content 为空、`chinese-essay` 题组 content 为空）；
 * - 二者相同：去重只保留一份。
 */
export function gradingStem(
  _questionType: string,
  questionContent: string | null | undefined,
  groupContent: string | null | undefined,
): string {
  const ownRaw = questionContent || ""
  const groupRaw = groupContent || ""
  const own = toGradingStem(ownRaw)
  const group = toGradingStem(groupRaw)

  if (own && group) {
    if (normalizeForCompare(own) === normalizeForCompare(group)) return own
    return `【整道大题 / 材料】\n${group}\n\n【本小题题面】\n${own}`
  }
  if (own) return own
  if (group) return group
  return ownRaw
}
