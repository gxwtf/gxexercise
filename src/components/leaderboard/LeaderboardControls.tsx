"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { periodOptionLabel, subjectLabel } from "@/lib/leaderboard-shared"

export interface LeaderboardControlsProps {
  period: "week" | "month"
  subject: string
  subjects: string[]
  /** 可选期次（本期在前，往期往后），起止日期键 */
  periodKeys: string[]
  /** 本期起始日期键 */
  currentKey: string
  /** 当前选中的期次起始日期键 */
  selectedKey: string
}

/** 周榜/月榜切换 + 学科筛选 + 期次选择（本期 / 往期） */
export function LeaderboardControls({
  period,
  subject,
  subjects,
  periodKeys,
  currentKey,
  selectedKey,
}: LeaderboardControlsProps) {
  const router = useRouter()
  const hrefFor = (p: string, s: string, startKey?: string | null) => {
    const params = new URLSearchParams({ period: p })
    if (s && s !== "全部") params.set("subject", s)
    if (startKey) params.set("start", startKey)
    return `/leaderboard?${params.toString()}`
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Tabs value={period}>
        <TabsList>
          {(["week", "month"] as const).map((p) => (
            <TabsTrigger key={p} value={p} asChild>
              {/* 切换周/月榜时回到该周期的本期 */}
              <Link href={hrefFor(p, subject)}>{p === "week" ? "周榜" : "月榜"}</Link>
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">期次</span>
          <Select
            value={selectedKey}
            onValueChange={(v) =>
              router.push(hrefFor(period, subject, v === currentKey ? null : v))
            }
          >
            <SelectTrigger className="h-8 w-44 text-sm">
              <SelectValue placeholder="本期" />
            </SelectTrigger>
            <SelectContent align="end">
              {periodKeys.map((key) => (
                <SelectItem key={key} value={key}>
                  {periodOptionLabel(period, key, currentKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">学科</span>
          <Select
            value={subject}
            onValueChange={(v) =>
              router.push(hrefFor(period, v, selectedKey === currentKey ? null : selectedKey))
            }
          >
            <SelectTrigger className="h-8 w-32 text-sm">
              <SelectValue placeholder="总榜" />
            </SelectTrigger>
            <SelectContent align="end">
              {subjects.map((s) => (
                <SelectItem key={s} value={s}>
                  {subjectLabel(s)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  )
}
