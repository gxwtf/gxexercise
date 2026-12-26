import { notFound, redirect } from "next/navigation"
import { getQuestionBankViewer } from "@/lib/question-bank-auth"
import { getReviewHistory, getReviewPaperHeader } from "@/lib/paper-review/service"
import { renderReviewPaper } from "@/lib/paper-review/render"
import { PaperReviewWorkspace } from "@/components/admin/paper-review/PaperReviewWorkspace"
import { REVIEW_BATCH } from "@/lib/paper-review/pdf"

export const dynamic = "force-dynamic"

interface PageProps {
  params: Promise<{ paperId: string }>
}

export default async function PaperReviewWorkspacePage({ params }: PageProps) {
  const viewer = await getQuestionBankViewer()
  const { paperId } = await params
  if (!viewer.ok) {
    if (viewer.reason === "anonymous") redirect(`/login?back=/admin/questions/paper-reviews/${paperId}`)
    return null
  }
  const paper = await getReviewPaperHeader(paperId)
  if (!paper || paper.reviewBatch !== REVIEW_BATCH) notFound()
  const [rendered, history] = await Promise.all([renderReviewPaper(paperId), getReviewHistory(paperId)])
  return (
    <PaperReviewWorkspace
      paper={{
        id: paper.id,
        title: paper.title,
        source: paper.source,
        year: paper.year ?? null,
        grade: paper.grade ?? null,
        subject: paper.subject,
        description: paper.description ?? null,
        totalScore: paper.totalScore ?? null,
        duration: paper.duration ?? null,
        reviewStatus: paper.reviewStatus,
        reviewedBy: paper.reviewedBy ?? null,
        reviewedAt: paper.reviewedAt ? paper.reviewedAt.toISOString() : null,
      }}
      initialRendered={rendered}
      initialHistory={history}
    />
  )
}
