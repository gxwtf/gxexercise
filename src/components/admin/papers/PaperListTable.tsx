import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import { paperStatusMeta } from "@/lib/paper-status"
import { formatScoreValue } from "@/components/admin/question-bank/form-utils"

export interface PaperListRow {
  id: string
  no: number
  title: string
  source: string
  subject: string
  year: number | null
  grade: string | null
  totalScore: number | null
  duration: number | null
  reviewStatus: string
  reviewBatch: string | null
  groupCount: number
  updatedAt: string
}

/** 试卷管理列表：只读展示 + 进入试卷编辑页 / 审核工作台 / 前台预览 */
export function PaperListTable({ rows }: { rows: PaperListRow[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[60px]">序号</TableHead>
            <TableHead>试卷</TableHead>
            <TableHead className="w-[70px]">学科</TableHead>
            <TableHead className="w-[70px]">年份</TableHead>
            <TableHead className="w-[80px]">题组数</TableHead>
            <TableHead className="w-[80px]">总分</TableHead>
            <TableHead className="w-[100px]">审核状态</TableHead>
            <TableHead className="w-[140px]">更新时间</TableHead>
            <TableHead className="w-[190px] text-center">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const meta = paperStatusMeta(row.reviewStatus)
            const pendingReview = row.reviewStatus === "pending" && Boolean(row.reviewBatch)
            return (
              <TableRow key={row.id} className="transition-colors hover:bg-muted/50">
                <TableCell className="tabular-nums text-muted-foreground">{row.no}</TableCell>
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    <Link
                      href={`/admin/papers/${row.id}`}
                      className="block max-w-[460px] truncate font-medium hover:text-primary"
                      title={row.title}
                    >
                      {row.title}
                    </Link>
                    <span className="max-w-[460px] truncate text-xs text-muted-foreground">
                      {row.source || "—"}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="whitespace-nowrap">{row.subject}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{row.year ?? "—"}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">{row.groupCount}</TableCell>
                <TableCell className="whitespace-nowrap tabular-nums">
                  {row.totalScore != null ? `${formatScoreValue(row.totalScore)} 分` : "—"}
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className={cn("whitespace-nowrap", meta.badge)}>
                    {meta.label}
                  </Badge>
                </TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{row.updatedAt}</TableCell>
                <TableCell className="text-center">
                  <div className="flex items-center justify-center gap-1">
                    <Button asChild size="sm" variant="ghost" className="px-2">
                      <Link href={`/admin/papers/${row.id}`}>编辑</Link>
                    </Button>
                    {pendingReview ? (
                      <Button asChild size="sm" className="bg-brand px-2 text-brand-foreground hover:bg-brand/90">
                        <Link href={`/admin/papers/reviews/${row.id}`}>开始核对</Link>
                      </Button>
                    ) : null}
                    {row.reviewStatus === "approved" ? (
                      <Button asChild size="sm" variant="ghost" className="px-2">
                        <Link href={`/test-paper/${row.id}`} target="_blank">前台</Link>
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
