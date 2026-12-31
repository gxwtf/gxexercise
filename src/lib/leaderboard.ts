import { prisma } from "@/lib/prisma"
import { accountAvatarUrl } from "@/lib/avatar-hosts"

import {
  listPeriodKeys,
  periodRange,
  periodRangeByKey,
  type LeaderboardMetric,
  type LeaderboardPeriod,
  type LeaderboardRow,
} from "./leaderboard-shared"

export type { LeaderboardMetric, LeaderboardPeriod, LeaderboardRow }
export { periodRange, periodStartKey, subjectLabel } from "./leaderboard-shared"

/** 选定周期的区间：指定 periodStart（期次起始日期键）时取该期，否则取 now 所在周期 */
function resolveRange(
  period: LeaderboardPeriod,
  opts: { now?: Date; periodStart?: string | null }
): { start: Date; end: Date } {
  if (opts.periodStart) {
    const range = periodRangeByKey(period, opts.periodStart)
    if (range) return range
  }
  return periodRange(period, opts.now ?? new Date())
}

/**
 * 榜单查询：一次扫描完成「同一周期内同一题只取最高分」再按用户聚合。
 *
 * 复杂度：O(周期内提交数) 一次范围扫描（走 QuestionSubmission.createdAt 索引），
 * 一次 hash 聚合（userId, questionId），再一次按 userId 聚合，最后取 TOP N。
 * 不做 N+1 查询：用户信息用一次 JOIN 带出。
 */
export async function getLeaderboard(opts: {
  period: LeaderboardPeriod
  metric: LeaderboardMetric
  subject?: string | null
  limit?: number
  now?: Date
  /** 期次起始日期键（YYYY-MM-DD），传了即查该往期；不传查当前周期 */
  periodStart?: string | null
}): Promise<{ rows: LeaderboardRow[]; start: Date; end: Date }> {
  const { period, metric, subject, limit = 50 } = opts
  const { start, end } = resolveRange(period, opts)
  const subj = subject && subject !== "全部" ? subject : ""

  const orderBy =
    metric === "count" ? `questions DESC, score DESC` : `score DESC, questions DESC`

  const rawRows = await prisma.$queryRawUnsafe<Omit<LeaderboardRow, "avatarUrl">[]>(
    `
    WITH best AS (
      SELECT s."userId" AS uid,
             s."questionId" AS qid,
             MAX(COALESCE(s."score", 0))::float8 AS sc
      FROM "QuestionSubmission" s
      JOIN "Question" q ON q.id = s."questionId"
      WHERE s."createdAt" >= $1
        AND s."createdAt" < $2
        AND ($3 = '' OR q."subject" = $3)
      GROUP BY s."userId", s."questionId"
    ), agg AS (
      SELECT uid,
             COUNT(*)::int AS questions,
             SUM(sc)::float8 AS score
      FROM best
      GROUP BY uid
    )
    SELECT a.uid AS "userId",
           COALESCE(u."userName", CONCAT('用户', a.uid)) AS name,
           a.questions,
           a.score
    FROM agg a
    LEFT JOIN "User" u ON u.id = a.uid
    ORDER BY ${orderBy}
    LIMIT $4
    `,
    start,
    end,
    subj,
    limit
  )

  // 头像地址不在本地库里：按 userId 走主站 /avatar 接口（与主站榜单同一套缓存策略）
  const rows: LeaderboardRow[] = rawRows.map((row) => ({
    ...row,
    avatarUrl: accountAvatarUrl(Number(row.userId)),
  }))

  return { rows, start, end }
}

/** 题库里存在的学科（用于筛选下拉；不依赖是否有作答记录） */
export async function getLeaderboardSubjects(): Promise<string[]> {
  const rows = await prisma.question.findMany({
    distinct: ["subject"],
    select: { subject: true },
    orderBy: { subject: "asc" },
  })
  return rows.map((r) => r.subject).filter(Boolean)
}

export interface MyRank {
  name: string
  questions: number
  score: number
  rankCount: number
  rankScore: number
  totalUsers: number
}

/**
 * 当前用户在某个周期内的排名（两项指标一次查询算出）。
 * 用窗口函数在聚合结果上算 RANK，避免再扫一次全表。
 */
export async function getMyRank(opts: {
  period: LeaderboardPeriod
  subject?: string | null
  userId: number
  now?: Date
  /** 期次起始日期键（YYYY-MM-DD），传了即查该往期；不传查当前周期 */
  periodStart?: string | null
}): Promise<MyRank | null> {
  const { period, subject, userId } = opts
  if (!userId) return null
  const { start, end } = resolveRange(period, opts)
  const subj = subject && subject !== "全部" ? subject : ""

  const rows = await prisma.$queryRawUnsafe<
    { name: string | null; questions: number; score: number; rank_count: number; rank_score: number; total: number }[]
  >(
    `
    WITH best AS (
      SELECT s."userId" AS uid,
             s."questionId" AS qid,
             MAX(COALESCE(s."score", 0))::float8 AS sc
      FROM "QuestionSubmission" s
      JOIN "Question" q ON q.id = s."questionId"
      WHERE s."createdAt" >= $1
        AND s."createdAt" < $2
        AND ($3 = '' OR q."subject" = $3)
      GROUP BY s."userId", s."questionId"
    ), agg AS (
      SELECT uid, COUNT(*)::int AS questions, SUM(sc)::float8 AS score
      FROM best GROUP BY uid
    ), ranked AS (
      SELECT uid, questions, score,
             RANK() OVER (ORDER BY questions DESC, score DESC)::int AS rank_count,
             RANK() OVER (ORDER BY score DESC, questions DESC)::int AS rank_score
      FROM agg
    ), totals AS (SELECT COUNT(*)::int AS total FROM agg)
    SELECT COALESCE(u."userName", CONCAT('用户', r.uid)) AS name,
           r.questions, r.score, r.rank_count, r.rank_score, t.total
    FROM ranked r
    CROSS JOIN totals t
    LEFT JOIN "User" u ON u.id = r.uid
    WHERE r.uid = $4
    `,
    start,
    end,
    subj,
    userId
  )
  if (!rows.length) return null
  const r = rows[0]
  return {
    name: r.name || `用户${userId}`,
    questions: r.questions,
    score: r.score,
    rankCount: r.rank_count,
    rankScore: r.rank_score,
    totalUsers: r.total,
  }
}

/**
 * 可选期次（本期 + 往期）：从本期往前枚举到最早一条作答所在周期。
 * 数据量很小，只查一次最早作答时间，其余用纯函数推导。
 */
export async function getLeaderboardPeriodKeys(
  period: LeaderboardPeriod,
  now = new Date()
): Promise<string[]> {
  const earliest = await prisma.questionSubmission.findFirst({
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  })
  return listPeriodKeys(period, earliest?.createdAt ?? null, now)
}
