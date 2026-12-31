/** 广学榜：客户端/服务端都能用的纯函数（不引入 prisma） */
export type LeaderboardMetric = "count" | "score"
export type LeaderboardPeriod = "week" | "month"

const DAY_MS = 86_400_000
/** 北京时间（UTC+8，无夏令时） */
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000

export interface LeaderboardRow {
  userId: number
  name: string
  /** 广学账号头像地址（主站 /avatar?userId=…，由 RankAvatar 走 next/image 缓存） */
  avatarUrl: string | null
  questions: number
  score: number
}

/** 学科展示名：全部 → 总榜，数学 → 数学榜 */
export function subjectLabel(subject: string) {
  return subject === "全部" ? "总榜" : `${subject}榜`
}

/** 周期起止（含头不含尾），按北京时间计算 */
export function periodRange(period: LeaderboardPeriod, now = new Date()): { start: Date; end: Date } {
  const local = new Date(now.getTime() + TZ_OFFSET_MS)
  const y = local.getUTCFullYear()
  const m = local.getUTCMonth()
  const d = local.getUTCDate()

  let startLocal: number
  let endLocal: number
  if (period === "week") {
    // 周一为一周开始
    const dow = local.getUTCDay() // 0=周日
    const diffToMonday = (dow + 6) % 7
    startLocal = Date.UTC(y, m, d - diffToMonday)
    endLocal = Date.UTC(y, m, d - diffToMonday + 7)
  } else {
    startLocal = Date.UTC(y, m, 1)
    endLocal = Date.UTC(y, m + 1, 1)
  }
  return { start: new Date(startLocal - TZ_OFFSET_MS), end: new Date(endLocal - TZ_OFFSET_MS) }
}

/** 北京时间的日期键 YYYY-MM-DD */
export function beijingDateKey(date: Date) {
  return new Date(date.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10)
}

/** 北京时间的展示日期 YYYY.MM.DD */
export function formatBeijingDate(date: Date) {
  return beijingDateKey(date).replace(/-/g, ".")
}

function parseDateKey(key: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  if (m < 1 || m > 12 || d < 1 || d > 31) return null
  const probe = new Date(Date.UTC(y, m - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null
  return { y, m, d }
}

/** 当前周期的起始日期键（周：周一；月：1 日） */
export function periodStartKey(period: LeaderboardPeriod, now = new Date()) {
  return beijingDateKey(periodRange(period, now).start)
}

/** 由任意日期键求其所在周期的区间；非法键返回 null */
export function periodRangeByKey(
  period: LeaderboardPeriod,
  key: string
): { start: Date; end: Date } | null {
  const p = parseDateKey(key)
  if (!p) return null
  // 取该日北京时间中午，交给 periodRange 归一化到周一 / 月初
  const noon = new Date(Date.UTC(p.y, p.m - 1, p.d, 12) - TZ_OFFSET_MS)
  return periodRange(period, noon)
}

/** 规范化 URL 传入的期次日期（可传周期内任意一天），非法值回落到本期 */
export function normalizePeriodKey(
  period: LeaderboardPeriod,
  raw: string | null | undefined,
  now = new Date()
) {
  if (!raw) return periodStartKey(period, now)
  const range = periodRangeByKey(period, raw)
  if (!range) return periodStartKey(period, now)
  return beijingDateKey(range.start)
}

/** 在周期之间前后移动（delta = -1 表示上一期） */
export function shiftPeriodKey(period: LeaderboardPeriod, key: string, delta: number) {
  const range = periodRangeByKey(period, key)
  if (!range) return key
  if (period === "week") {
    return beijingDateKey(new Date(range.start.getTime() + delta * 7 * DAY_MS))
  }
  const local = new Date(range.start.getTime() + TZ_OFFSET_MS)
  return beijingDateKey(
    new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + delta, 1) - TZ_OFFSET_MS)
  )
}

/**
 * 往期期次列表：从本期往前枚举到最早一条作答所在周期（含），最多 max 期。
 * 不依赖聚合表，历史榜直接按作答记录实时计算。
 */
export function listPeriodKeys(
  period: LeaderboardPeriod,
  earliest: Date | null,
  now = new Date(),
  max = 60
) {
  const keys: string[] = []
  let key = periodStartKey(period, now)
  for (let i = 0; i < max; i++) {
    const range = periodRangeByKey(period, key)
    if (!range) break
    keys.push(key)
    if (!earliest || range.start.getTime() <= earliest.getTime()) break
    key = shiftPeriodKey(period, key, -1)
  }
  return keys
}

/** 期次下拉里的选项文案：本期 / 2026年12月 / 2026.12.22 – 12.28 */
export function periodOptionLabel(period: LeaderboardPeriod, key: string, currentKey: string) {
  if (key === currentKey) return "本期"
  if (period === "month") {
    const p = parseDateKey(key)
    return p ? `${p.y}年${p.m}月` : key
  }
  const range = periodRangeByKey(period, key)
  if (!range) return key
  const start = formatBeijingDate(range.start)
  const end = formatBeijingDate(new Date(range.end.getTime() - DAY_MS))
  const startYear = start.slice(0, 4)
  const endYear = end.slice(0, 4)
  return startYear === endYear ? `${start} – ${end.slice(5)}` : `${start} – ${end}`
}

/** 页面顶部展示的周期范围文案 */
export function periodRangeLabel(period: LeaderboardPeriod, start: Date, end: Date) {
  if (period === "month") {
    const p = parseDateKey(beijingDateKey(start))
    if (p) return `${p.y}年${p.m}月`
  }
  return `${formatBeijingDate(start)} ~ ${formatBeijingDate(new Date(end.getTime() - DAY_MS))}`
}
