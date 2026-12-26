import Link from "next/link"
import { redirect } from "next/navigation"
import { CheckCircle2, ClipboardCheck, Clock3, FileWarning } from "lucide-react"
import { getQuestionBankViewer } from "@/lib/question-bank-auth"
import { listReviewPapers } from "@/lib/paper-review/service"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { PaperReviewFilter } from "@/components/admin/paper-review/PaperReviewFilter"
import { formatDateTime } from "@/lib/submission-records"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

function statusBadge(status: string) {
  if (status === "approved") return { label: "已通过", className: "border-green-600 bg-green-50 text-green-700 dark:border-green-500 dark:bg-green-950 dark:text-green-300" }
  if (status === "pending") return { label: "待审核", className: "border-amber-500 bg-amber-50 text-amber-700 dark:border-amber-400 dark:bg-amber-950/40 dark:text-amber-300" }
  return { label: status || "—", className: "" }
}

export default async function PaperReviewListPage({ searchParams }: PageProps) {
  const viewer = await getQuestionBankViewer()
  if (!viewer.ok) {
    if (viewer.reason === "anonymous") redirect("/login?back=/admin/questions/paper-reviews")
    return null
  }

  const sp = await searchParams
  const pick = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v) ?? ""
  }
  const statusFilter = pick("status") || "all"
  const yearFilter = pick("year") || "all"
  const keyword = pick("q").trim().toLowerCase()

  const all = await listReviewPapers()
  const years = [...new Set(all.map((p) => p.year).filter((y): y is number => typeof y === "number"))].sort((a, b) => b - a)
  const filtered = all.filter((p) => {
    if (statusFilter !== "all" && p.reviewStatus !== statusFilter) return false
    if (yearFilter !== "all" && String(p.year ?? "") !== yearFilter) return false
    if (keyword && !p.title.toLowerCase().includes(keyword) && !p.source.toLowerCase().includes(keyword)) return false
    return true
  })
  const pendingCount = all.filter((p) => p.reviewStatus === "pending").length
  const approvedCount = all.filter((p) => p.reviewStatus === "approved").length
  const otherCount = all.length - pendingCount - approvedCount

  return (
    <div className="app-container py-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold sm:text-2xl">
            试卷审核
            <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand">自动解析未通过 · 人工核对</span>
          </h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            自动通过质量门的试卷已直接对前台所有用户显示；自动解析被质量门拦截的试卷进入这里人工核对。
            待审核试卷仅题库管理权限可见，通过后前台才显示。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/questions">← 返回题库管理</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/questions/logs">修改记录</Link>
          </Button>
        </div>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card className="gap-0 py-3">
          <CardContent className="flex items-center gap-3 px-4">
            <span className="flex size-9 items-center justify-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300"><Clock3 className="size-4" /></span>
            <div>
              <div className="text-2xl font-bold leading-tight">{pendingCount}</div>
              <div className="text-xs text-muted-foreground">待人工审核</div>
            </div>
          </CardContent>
        </Card>
        <Card className="gap-0 py-3">
          <CardContent className="flex items-center gap-3 px-4">
            <span className="flex size-9 items-center justify-center rounded-lg bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-300"><CheckCircle2 className="size-4" /></span>
            <div>
              <div className="text-2xl font-bold leading-tight">{approvedCount}</div>
              <div className="text-xs text-muted-foreground">已通过并发布</div>
            </div>
          </CardContent>
        </Card>
        <Card className="col-span-2 gap-0 py-3 sm:col-span-1">
          <CardContent className="flex items-center gap-3 px-4">
            <span className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground"><FileWarning className="size-4" /></span>
            <div>
              <div className="text-2xl font-bold leading-tight">{otherCount}</div>
              <div className="text-xs text-muted-foreground">其他 / 已归档</div>
            </div>
          </CardContent>
        </Card>
      </div>

      <PaperReviewFilter status={statusFilter} year={yearFilter} keyword={pick("q")} years={years} />

      {filtered.length === 0 ? (
        <Card className="py-12 text-center">
          <CardContent className="flex flex-col items-center gap-2 text-muted-foreground">
            <ClipboardCheck className="size-8 opacity-50" />
            <div className="text-sm">没有符合条件的试卷</div>
          </CardContent>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[56px]">序号</TableHead>
                <TableHead>试卷</TableHead>
                <TableHead className="w-[80px]">年份</TableHead>
                <TableHead className="w-[86px]">题组数</TableHead>
                <TableHead className="w-[110px]">审核状态</TableHead>
                <TableHead className="w-[200px]">审核信息</TableHead>
                <TableHead className="w-[170px] text-center">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((paper, index) => {
                const badge = statusBadge(paper.reviewStatus)
                const approved = paper.reviewStatus === "approved"
                return (
                  <TableRow key={paper.id} className="transition-colors hover:bg-muted/50">
                    <TableCell className="tabular-nums text-muted-foreground">{index + 1}</TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-0.5">
                        <Link href={`/admin/questions/paper-reviews/${paper.id}`} className="max-w-[460px] truncate font-medium hover:text-primary">
                          {paper.title}
                        </Link>
                        <span className="max-w-[460px] truncate text-xs text-muted-foreground">{paper.source}</span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{paper.year ?? "—"}</TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{paper._count.paperItems}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={cn(badge.className)}>{badge.label}</Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {paper.reviewedAt ? (
                        <div className="flex flex-col gap-0.5">
                          <span>{paper.reviewedBy || "管理员"}</span>
                          <span>{formatDateTime(paper.reviewedAt)}</span>
                        </div>
                      ) : (
                        <span>尚未审核</span>
                      )}
                    </TableCell>
                    <TableCell className="text-center">
                      <div className="flex items-center justify-center gap-1">
                        <Button asChild size="sm" variant={paper.reviewStatus === "pending" ? "default" : "outline"} className={cn(paper.reviewStatus === "pending" && "bg-brand text-brand-foreground hover:bg-brand/90")}>
                          <Link href={`/admin/questions/paper-reviews/${paper.id}`}>{paper.reviewStatus === "pending" ? "开始核对" : "查看 / 继续核对"}</Link>
                        </Button>
                        {approved ? (
                          <Button asChild size="sm" variant="ghost" className="px-2">
                            <Link href={`/test-paper/${paper.id}`} target="_blank">前台查看</Link>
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
      )}

      <p className="mt-4 text-xs text-muted-foreground">
        按待审核优先、年份倒序排列。自动解析未通过质量门的物理试卷共 {all.length} 套（2021–2025）；后台人工修改会自动保存，支持撤回 / 重做。
      </p>
    </div>
  )
}
