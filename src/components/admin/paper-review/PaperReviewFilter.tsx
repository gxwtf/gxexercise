"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

interface Props {
  status: string
  year: string
  keyword: string
  years: number[]
}

export function PaperReviewFilter({ status, year, keyword, years }: Props) {
  const router = useRouter()
  const [s, setS] = React.useState(status)
  const [y, setY] = React.useState(year)
  const [kw, setKw] = React.useState(keyword)

  const push = (next: { status?: string; year?: string; keyword?: string }) => {
    const ns = next.status ?? s
    const ny = next.year ?? y
    const nk = next.keyword ?? kw
    const params = new URLSearchParams()
    if (ns && ns !== "all") params.set("status", ns)
    if (ny && ny !== "all") params.set("year", ny)
    if (nk.trim()) params.set("q", nk.trim())
    const qs = params.toString()
    router.push(qs ? `/admin/questions/paper-reviews?${qs}` : "/admin/questions/paper-reviews")
  }

  const hasFilter = s !== "all" || y !== "all" || kw.trim().length > 0

  return (
    <div className="mb-5 flex flex-wrap items-center gap-2">
      <Select
        value={s}
        onValueChange={(value) => {
          setS(value)
          push({ status: value })
        }}
      >
        <SelectTrigger size="sm" className="w-[132px]" aria-label="审核状态">
          <SelectValue placeholder="全部状态">
            <span className={s === "all" ? "text-muted-foreground" : undefined}>
              {s === "all" ? "全部状态" : s === "pending" ? "待审核" : s === "approved" ? "已通过" : s}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">全部状态</SelectItem>
          <SelectItem value="pending">待审核</SelectItem>
          <SelectItem value="approved">已通过</SelectItem>
        </SelectContent>
      </Select>
      <Select
        value={y}
        onValueChange={(value) => {
          setY(value)
          push({ year: value })
        }}
      >
        <SelectTrigger size="sm" className="w-[118px]" aria-label="年份">
          <SelectValue placeholder="全部年份">
            <span className={y === "all" ? "text-muted-foreground" : undefined}>
              {y === "all" ? "全部年份" : `${y} 年`}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">全部年份</SelectItem>
          {years.map((yr) => (
            <SelectItem key={yr} value={String(yr)}>{yr} 年</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <form
        className="flex flex-1 flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          push({ keyword: kw })
        }}
      >
        <Input
          value={kw}
          onChange={(e) => setKw(e.target.value)}
          placeholder="搜索试卷标题 / 来源"
          className="h-9 w-full sm:w-64"
          aria-label="搜索试卷标题 / 来源"
        />
        <Button type="submit" size="sm">查询</Button>
      </form>
      {hasFilter ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            setS("all"); setY("all"); setKw("")
            router.push("/admin/questions/paper-reviews")
          }}
        >
          清除筛选
        </Button>
      ) : null}
    </div>
  )
}
