import { notFound, redirect } from "next/navigation"
import { prisma } from "@/lib/prisma"
import { getQuestionBankViewer } from "@/lib/question-bank-auth"
import { PaperEditor, type PaperEditorGroup, type PaperEditorPaper } from "@/components/admin/papers/PaperEditor"
import { questionTypeLabel } from "@/lib/question-bank-meta"
import { computePaperTotalScore, roundScore } from "@/lib/paper-score"

export const dynamic = "force-dynamic"

interface PageProps {
  params: Promise<{ paperId: string }>
}

export default async function AdminPaperDetailPage({ params }: PageProps) {
  const viewer = await getQuestionBankViewer()
  const { paperId } = await params
  if (!viewer.ok) {
    if (viewer.reason === "anonymous") redirect(`/login?back=/admin/papers/${paperId}`)
    return null
  }

  const paper = await prisma.testPaper.findUnique({
    where: { id: paperId },
    include: { paperItems: { orderBy: { orderIndex: "asc" } } },
  })
  if (!paper) notFound()

  const groupIds = paper.paperItems.filter((i) => i.itemType === "questionGroup").map((i) => i.itemId)
  const groups = groupIds.length
    ? await prisma.questionGroup.findMany({
        where: { id: { in: groupIds } },
        select: {
          id: true,
          title: true,
          category: true,
          questionType: true,
          score: true,
          _count: { select: { groupItems: true } },
        },
      })
    : []
  const groupMap = new Map(groups.map((g) => [g.id, g]))

  // 试卷总分实时按题组分值合计（不由数据库里的旧值决定）
  const derivedTotal = await computePaperTotalScore(prisma, paperId)

  const editorGroups: PaperEditorGroup[] = []
  let totalQuestions = 0

  for (const [itemIndex, item] of paper.paperItems.entries()) {
    if (item.itemType !== "questionGroup") continue
    const group = groupMap.get(item.itemId)
    if (!group) continue
    totalQuestions += group._count.groupItems
    editorGroups.push({
      id: group.id,
      orderIndex: itemIndex,
      title: group.title,
      category: group.category,
      questionType: group.questionType,
      typeLabel: questionTypeLabel(group.questionType),
      score: roundScore(group.score),
      questionCount: group._count.groupItems,
    })
  }

  const editorPaper: PaperEditorPaper = {
    id: paper.id,
    title: paper.title,
    subject: paper.subject,
    source: paper.source,
    grade: paper.grade ?? null,
    year: paper.year ?? null,
    duration: paper.duration ?? null,
    description: paper.description ?? null,
    tags: paper.tags ?? [],
    reviewStatus: paper.reviewStatus,
    reviewBatch: paper.reviewBatch ?? null,
    reviewedBy: paper.reviewedBy ?? null,
    reviewedAt: paper.reviewedAt ? paper.reviewedAt.toISOString() : null,
    createdAt: paper.createdAt.toISOString(),
    updatedAt: paper.updatedAt.toISOString(),
  }

  return (
    <div className="app-container py-6 sm:py-8">
      <PaperEditor paper={editorPaper} derivedTotal={derivedTotal} groups={editorGroups} totalQuestions={totalQuestions} />
    </div>
  )
}
