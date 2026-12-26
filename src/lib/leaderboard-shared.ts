/** 广学榜：客户端/服务端都能用的纯函数（不引入 prisma） */
export type LeaderboardMetric = "count" | "score"
export type LeaderboardPeriod = "week" | "month"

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
