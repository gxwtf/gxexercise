import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { prisma } from "@/lib/prisma"
import { renderReviewPaper } from "@/lib/paper-review/render"
import { getReviewHistory } from "@/lib/paper-review/service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireQuestionBankEditor()
  if (!auth.ok) return auth.response
  const { id } = await params
  try {
    const paper = await prisma.testPaper.findUnique({ where: { id }, select: { id: true, reviewStatus: true } })
    if (!paper) return NextResponse.json({ ok: false, error: "试卷不存在" }, { status: 404 })
    const [rendered, history] = await Promise.all([renderReviewPaper(id), getReviewHistory(id)])
    return NextResponse.json({ ok: true, status: paper.reviewStatus, rendered, history })
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "渲染失败" }, { status: 500 })
  }
}
