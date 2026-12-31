import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cookies } from "next/headers"
import { getIronSession } from "iron-session"
import { sessionOptions, type SessionData } from "@/lib/iron"
import {
  getLeaderboard,
  getLeaderboardPeriodKeys,
  getLeaderboardSubjects,
  getMyRank,
} from "@/lib/leaderboard"
import { accountAvatarUrl } from "@/lib/avatar-hosts"
import {
  normalizePeriodKey,
  periodRangeLabel,
  periodStartKey,
  subjectLabel,
  type LeaderboardPeriod,
} from "@/lib/leaderboard-shared"
import { LeaderboardList } from "@/components/leaderboard/LeaderboardList"
import { LeaderboardControls } from "@/components/leaderboard/LeaderboardControls"

export const dynamic = "force-dynamic"

interface PageProps {
  searchParams: Promise<{ period?: string; subject?: string; start?: string }>
}

export default async function LeaderboardPage({ searchParams }: PageProps) {
  const sp = await searchParams
  const period: LeaderboardPeriod = sp.period === "month" ? "month" : "week"
  const now = new Date()
  const currentKey = periodStartKey(period, now)
  const requestedKey = normalizePeriodKey(
    period,
    typeof sp.start === "string" ? sp.start : null,
    now
  )

  const [subjects, periodKeys] = await Promise.all([
    getLeaderboardSubjects(),
    getLeaderboardPeriodKeys(period, now),
  ])
  // 只允许「本期 ~ 最早作答所在期」范围内的期次，未来或更早的日期回落到本期
  const selectedKey = periodKeys.includes(requestedKey) ? requestedKey : currentKey
  const isCurrent = selectedKey === currentKey
  const options = ["全部", ...subjects.filter((s) => s !== "全部")]
  const subject = sp.subject && options.includes(sp.subject) ? sp.subject : "全部"

  const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
  const userId = session.userid || 0
  const myAvatarUrl = accountAvatarUrl(userId)

  const [{ rows: studyRows, start, end }, { rows: scoreRows }, myRank] = await Promise.all([
    getLeaderboard({ period, metric: "count", subject, limit: 50, periodStart: selectedKey }),
    getLeaderboard({ period, metric: "score", subject, limit: 50, periodStart: selectedKey }),
    getMyRank({ period, subject, userId, periodStart: selectedKey }),
  ])

  const periodLabel = period === "week" ? "周榜" : "月榜"
  const emptyTitle = isCurrent ? "本期暂无上榜记录" : "该期暂无上榜记录"

  return (
    <div className="app-container py-8">
      {/* 头部 */}
      <div className="mb-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">广学榜</h1>
          <Badge variant="secondary" className="font-normal">
            {periodLabel}
          </Badge>
          {!isCurrent && (
            <Badge variant="outline" className="font-normal">
              往期
            </Badge>
          )}
          <Badge variant="outline" className="font-normal">
            {subjectLabel(subject)}
          </Badge>
          <span className="text-sm text-muted-foreground">
            {periodRangeLabel(period, start, end)}
          </span>
        </div>

        <LeaderboardControls
          period={period}
          subject={subject}
          subjects={options}
          periodKeys={periodKeys}
          currentKey={currentKey}
          selectedKey={selectedKey}
        />
      </div>

      {/* 两个榜单 */}
      <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
        <LeaderboardList
          title="勤学榜"
          subtitle="按周期内做题数量排名"
          rows={studyRows}
          metric="count"
          myRank={myRank?.rankCount ?? null}
          myTotalUsers={myRank?.totalUsers ?? null}
          myName={myRank?.name ?? null}
          myAvatarUrl={myAvatarUrl}
          myQuestions={myRank?.questions ?? null}
          myScore={myRank?.score ?? null}
          emptyTitle={emptyTitle}
        />
        <LeaderboardList
          title="卓越榜"
          subtitle="按周期内做题得分排名（同题取最高分）"
          rows={scoreRows}
          metric="score"
          myRank={myRank?.rankScore ?? null}
          myTotalUsers={myRank?.totalUsers ?? null}
          myName={myRank?.name ?? null}
          myAvatarUrl={myAvatarUrl}
          myQuestions={myRank?.questions ?? null}
          myScore={myRank?.score ?? null}
          emptyTitle={emptyTitle}
        />
      </div>

      {/* 统计规则 */}
      <Card className="mt-8">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">统计规则</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm leading-relaxed text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">周期：</span>
            周榜为周一 00:00 至周日 24:00；月榜为每月 1 日 00:00 至月末（北京时间）。
          </p>
          <p>
            <span className="font-medium text-foreground">往期：</span>
            可在「期次」中选择往期周榜 / 月榜查看；往期按该周期内的历史作答记录实时重算，
            之后若有重新批改，分数以当前记录为准。
          </p>
          <p>
            <span className="font-medium text-foreground">勤学榜：</span>
            按周期内作答过的题目数排名，同一道题无论作答多少次只计 1 道。
          </p>
          <p>
            <span className="font-medium text-foreground">卓越榜：</span>
            按周期内每道题的最高得分累加排名；未判分（评阅中）的题目暂不计分。
          </p>
          <p>
            <span className="font-medium text-foreground">排序：</span>
            主指标相同的情况下，依次比较另一项指标、用户 ID。支持按学科单独统计，
            「总榜」为所有学科合计。
          </p>
          <p>榜单（含往期）均为实时计算，刷新页面即为最新结果。</p>
        </CardContent>
      </Card>
    </div>
  )
}
