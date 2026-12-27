import Link from "next/link"
import { redirect } from "next/navigation"
import { SearchX } from "lucide-react"
import { prisma } from "@/lib/prisma"
import { getQuestionBankViewer } from "@/lib/question-bank-auth"
import { subjects } from "@/constants/subjects"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/EmptyState"
import { PaperFilter, type PaperFilterOption } from "@/components/admin/papers/PaperFilter"
import { PaperListTable, type PaperListRow } from "@/components/admin/papers/PaperListTable"
import { QuestionBankPager } from "@/components/admin/question-bank/QuestionBankPager"
import { formatDateTime } from "@/lib/submission-records"
import type { Prisma } from "@/generated/prisma/client"
import { cn } from "@/lib/utils"

export const dynamic = "force-dynamic"

const PAGE_SIZE = 20

const STATUS_OPTIONS: PaperFilterOption[] = [
  { value: "all", label: "全部状态" },
  { value: "pending", label: "待审核" },
  { value: "approved", label: "已通过" },
  { value: "archived", label: "已归档" },
]
const STATUS_VALUES = new Set(STATUS_OPTIONS.map((o) => o.value))

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/**
 * 试卷管理（全部试卷 + 试卷审核队列，已合并为一个页面）：
 * - 「全部试卷」：列出全部未归档试卷，可按学科 / 状态 / 年份 / 关键词筛选；
 * - 「试卷审核」：只列出待审核（reviewStatus = pending）的试卷，即需要人工核对的试卷，不含其他试卷；
 *   待核对试卷点「开始核对」进入审核工作台，其他试卷点「编辑」进入试卷编辑页。
 */
export default async function AdminPapersPage({ searchParams }: PageProps) {
  const viewer = await getQuestionBankViewer()
  if (!viewer.ok) {
    if (viewer.reason === "anonymous") redirect("/login?back=/admin/papers")
    return null
  }

  const sp = await searchParams
  const pick = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v) ?? ""
  }
  const subjectRaw = pick("subject")
  const subject = subjects.includes(subjectRaw) ? subjectRaw : "all"
  const statusRaw = pick("status")
  const status = STATUS_VALUES.has(statusRaw) ? statusRaw : "all"
  const yearRaw = pick("year")
  const year = /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null
  const keyword = pick("q").trim()

  const pageRaw = Number.parseInt(pick("page"), 10)
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1

  const reviewMode = status === "pending"

  const where: Prisma.TestPaperWhereInput = {
    // 默认与题库管理一致：先看未归档的试卷；要看旧版归档选「已归档」
    ...(status === "all" ? { reviewStatus: { not: "archived" } } : { reviewStatus: status }),
    ...(subject !== "all" ? { subject } : {}),
    ...(year != null ? { year } : {}),
    ...(keyword
      ? {
          OR: [
            { title: { contains: keyword, mode: "insensitive" } },
            { source: { contains: keyword, mode: "insensitive" } },
            { description: { contains: keyword, mode: "insensitive" } },
            { tags: { has: keyword } },
          ],
        }
      : {}),
  }

  const [total, papers, yearRows, pendingCount, approvedCount] = await Promise.all([
    prisma.testPaper.count({ where }),
    prisma.testPaper.findMany({
      where,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        title: true,
        source: true,
        subject: true,
        year: true,
        grade: true,
        totalScore: true,
        duration: true,
        reviewStatus: true,
        reviewBatch: true,
        updatedAt: true,
        _count: { select: { paperItems: true } },
      },
    }),
    prisma.testPaper.findMany({
      where: { year: { not: null } },
      select: { year: true },
      distinct: ["year"],
      orderBy: { year: "desc" },
    }),
    prisma.testPaper.count({ where: { reviewStatus: "pending" } }),
    prisma.testPaper.count({ where: { reviewStatus: "approved" } }),
  ])

  const years = yearRows
    .map((row) => row.year)
    .filter((y): y is number => typeof y === "number")
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const safePage = Math.min(page, pageCount)
  const startNo = (safePage - 1) * PAGE_SIZE

  const pageQuery: Record<string, string> = {}
  if (subject !== "all") pageQuery.subject = subject
  if (status !== "all") pageQuery.status = status
  if (year != null) pageQuery.year = String(year)
  if (keyword) pageQuery.q = keyword

  // 两个视图共用同一组筛选条件，仅切换状态
  const tabHref = (nextStatus: "all" | "pending") => {
    const params = new URLSearchParams()
    if (nextStatus === "pending") params.set("status", "pending")
    if (subject !== "all") params.set("subject", subject)
    if (year != null) params.set("year", String(year))
    if (keyword) params.set("q", keyword)
    const qs = params.toString()
    return qs ? `/admin/papers?${qs}` : "/admin/papers"
  }

  const tableRows: PaperListRow[] = papers.map((paper, index) => ({
    id: paper.id,
    no: startNo + index + 1,
    title: paper.title,
    source: paper.source,
    subject: paper.subject,
    year: paper.year,
    grade: paper.grade,
    totalScore: paper.totalScore,
    duration: paper.duration,
    reviewStatus: paper.reviewStatus,
    reviewBatch: paper.reviewBatch,
    groupCount: paper._count.paperItems,
    updatedAt: formatDateTime(paper.updatedAt),
  }))

  return (
    <div className="app-container py-6 sm:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold sm:text-2xl">
            {reviewMode ? "试卷审核" : "试卷管理"}
            <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand">
              {reviewMode ? "仅待审核试卷" : "管理"}
            </span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {reviewMode
              ? `待审核 ${total} 套试卷`
              : `共 ${total} 套试卷 · 待审核 ${pendingCount} · 已通过 ${approvedCount}`}
            {total > PAGE_SIZE && `，第 ${safePage} / ${pageCount} 页`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/questions/logs">修改记录</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/questions">题库管理</Link>
          </Button>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2 border-b border-border pb-3">
        <Link
          href={tabHref("all")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
            !reviewMode
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          全部试卷
        </Link>
        <Link
          href={tabHref("pending")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors",
            reviewMode
              ? "bg-brand text-brand-foreground"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          试卷审核
          <span
            className={cn(
              "rounded-full px-1.5 text-xs tabular-nums",
              reviewMode ? "bg-brand-foreground/20" : "bg-muted-foreground/15",
            )}
          >
            {pendingCount}
          </span>
        </Link>
      </div>

      <PaperFilter
        basePath="/admin/papers"
        subject={subject}
        status={status}
        year={year != null ? String(year) : "all"}
        keyword={keyword}
        subjects={subjects}
        years={years}
        statusOptions={STATUS_OPTIONS}
      />

      {papers.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title={reviewMode ? "当前没有待审核的试卷" : "没有符合条件的试卷"}
          description={reviewMode ? "暂无待审核试卷" : "换个学科 / 状态 / 年份 / 关键词试试，或者清除筛选。"}
        />
      ) : (
        <>
          <PaperListTable rows={tableRows} />
          <QuestionBankPager page={safePage} pageCount={pageCount} query={pageQuery} basePath="/admin/papers" />
        </>
      )}
    </div>
  )
}
