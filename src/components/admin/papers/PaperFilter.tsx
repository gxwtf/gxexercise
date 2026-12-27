"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

export interface PaperFilterOption {
  value: string
  label: string
}

interface PaperFilterProps {
  /** 当前路径（如 /admin/papers、/admin/papers/reviews） */
  basePath: string
  subject: string
  status: string
  year: string
  keyword: string
  subjects: string[]
  years: number[]
  statusOptions: PaperFilterOption[]
}

/**
 * 试卷列表 / 试卷审核共用筛选条：风格和题库管理的 QuestionBankFilter 一致。
 * 学科 + 状态 + 年份 + 关键词（标题 / 来源 / 描述 / 标签）。
 */
export function PaperFilter({
  basePath,
  subject,
  status,
  year,
  keyword,
  subjects,
  years,
  statusOptions,
}: PaperFilterProps) {
  const router = useRouter()
  const [sub, setSub] = React.useState(subject)
  const [st, setSt] = React.useState(status)
  const [yr, setYr] = React.useState(year)
  const [kw, setKw] = React.useState(keyword)

  const push = (next: { subject?: string; status?: string; year?: string; keyword?: string }) => {
    const s = next.subject ?? sub
    const t = next.status ?? st
    const y = next.year ?? yr
    const k = next.keyword ?? kw
    const params = new URLSearchParams()
    if (s && s !== "all") params.set("subject", s)
    if (t && t !== "all") params.set("status", t)
    if (y && y !== "all") params.set("year", y)
    if (k.trim()) params.set("q", k.trim())
    const qs = params.toString()
    router.push(qs ? `${basePath}?${qs}` : basePath)
  }

  const hasFilter = sub !== "all" || st !== "all" || yr !== "all" || kw.trim().length > 0
  const statusLabel = statusOptions.find((o) => o.value === st)?.label ?? "全部状态"

  return (
    <div className="mb-6 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={sub}
          onValueChange={(value) => {
            setSub(value)
            push({ subject: value })
          }}
        >
          <SelectTrigger size="sm" className="w-[124px]" aria-label="选择学科">
            <SelectValue placeholder="全部学科">
              <span className={sub === "all" ? "text-muted-foreground" : undefined}>
                {sub === "all" ? "全部学科" : sub}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部学科</SelectItem>
            {subjects.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={st}
          onValueChange={(value) => {
            setSt(value)
            push({ status: value })
          }}
        >
          <SelectTrigger size="sm" className="w-[128px]" aria-label="审核状态">
            <SelectValue placeholder="全部状态">
              <span className={st === "all" ? "text-muted-foreground" : undefined}>{statusLabel}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {statusOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={yr}
          onValueChange={(value) => {
            setYr(value)
            push({ year: value })
          }}
        >
          <SelectTrigger size="sm" className="w-[118px]" aria-label="年份">
            <SelectValue placeholder="全部年份">
              <span className={yr === "all" ? "text-muted-foreground" : undefined}>
                {yr === "all" ? "全部年份" : `${yr} 年`}
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部年份</SelectItem>
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>
                {y} 年
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <form
          className="flex basis-full flex-wrap items-center gap-2 sm:flex-1"
          onSubmit={(e) => {
            e.preventDefault()
            push({ keyword: kw })
          }}
        >
          <Input
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            placeholder="搜索试卷标题 / 标签 / 试卷来源 / 描述"
            className="h-9 w-full sm:w-72"
            aria-label="搜索试卷标题 / 标签 / 试卷来源 / 描述"
          />
          <Button type="submit" size="sm">
            查询
          </Button>
        </form>

        {hasFilter && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setSub("all")
              setSt("all")
              setYr("all")
              setKw("")
              router.push(basePath)
            }}
          >
            清除筛选
          </Button>
        )}
      </div>
    </div>
  )
}
