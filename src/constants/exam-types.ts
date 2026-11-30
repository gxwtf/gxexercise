// 卷别筛选（「高考真题 / 各区一模 / 各区二模 / 各区期中 / 各区期末」）
//
// 以前是「选项 → tag」的映射，实际数据里 tag 不可靠：图片版化学卷的 tags 一度全写成「二模」，
// 而期末卷基本没打「期末」tag。所以改成按**卷名/来源里的关键词**匹配（题组 title 与 source
// 都以卷名为前缀），tag 只作为「真题」的补充命中。

export interface ExamTypeFilter {
  value: string
  label: string
  keywords: string[]
}

export const EXAM_TYPE_FILTERS: ExamTypeFilter[] = [
  { value: "高考真题", label: "高考真题", keywords: ["真题", "高考"] },
  { value: "各区一模", label: "各区一模", keywords: ["一模"] },
  { value: "各区二模", label: "各区二模", keywords: ["二模"] },
  { value: "各区期中", label: "各区期中", keywords: ["期中"] },
  { value: "各区期末", label: "各区期末", keywords: ["期末"] },
]

/** 选项值 → 关键词列表；不是已知卷别返回 null */
export function examTypeKeywords(value: string): string[] | null {
  return EXAM_TYPE_FILTERS.find((f) => f.value === value)?.keywords ?? null
}

/**
 * 题组卡片「卷别」徽标可用的 tag 取值。
 * 必须覆盖上/下学期的期中、期末：化学期中卷打的是「上期中」，漏了它就会退化成
 * 整条 source（「2014北京海淀高三（上）期中化学」）当徽标。
 */
export const EXAM_CATEGORY_TAGS = [
  "一模",
  "二模",
  "上期中",
  "下期中",
  "期中",
  "上期末",
  "下期末",
  "期末",
  "真题",
  "模拟",
]

/** 卷名/来源里的卷别关键词；学期单独取，「（上）期中」要拼成「上期中」 */
const SEMESTER_EXAM_PATTERN = /([上下])[）)]?(?:学期)?(期中|期末)/
const EXAM_STAGE_PATTERN = /期中|期末|一模|二模|真题/

function categoryFromSource(source: string): string | undefined {
  const withSemester = source.match(SEMESTER_EXAM_PATTERN)
  if (withSemester) return `${withSemester[1]}${withSemester[2]}`
  return source.match(EXAM_STAGE_PATTERN)?.[0]
}

/**
 * 取题组卡片的卷别徽标：优先精确 tag；tag 缺失时从 source 关键词兜底；
 * 都识别不出才回退到 source 原文。
 */
export function displayExamCategory(
  tags: string[] | undefined,
  source: string | undefined,
): string | undefined {
  const tag = tags?.find((t) => EXAM_CATEGORY_TAGS.includes(t))
  if (tag) return tag
  return source ? categoryFromSource(source) ?? source : undefined
}

/**
 * 选项值 → 查询条件片段（title/source 命中任一关键词；真题额外吃 tags）。
 * 返回 null 表示「不按卷别过滤」。
 */
export function examTypeWhere(value: string): Record<string, unknown> | null {
  const keywords = examTypeKeywords(value)
  if (!keywords) return null
  const or = keywords.flatMap((k) => [
    { title: { contains: k, mode: "insensitive" } },
    { source: { contains: k, mode: "insensitive" } },
  ])
  if (value === "高考真题") {
    return { OR: [{ tags: { has: "真题" } }, ...or] }
  }
  return { OR: or }
}
