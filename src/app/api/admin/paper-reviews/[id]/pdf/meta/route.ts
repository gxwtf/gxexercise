import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { prisma } from "@/lib/prisma"
import { findReviewSourceMeta, pdfMeta } from "@/lib/paper-review/pdf"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireQuestionBankEditor()
  if (!auth.ok) return auth.response
  const { id } = await params
  const paper = await prisma.testPaper.findUnique({ where: { id }, select: { title: true, source: true } })
  if (!paper) return NextResponse.json({ ok: false, error: "试卷不存在" }, { status: 404 })
  const meta = findReviewSourceMeta(paper.title, paper.source)
  if (!meta) return NextResponse.json({ ok: false, error: "找不到原卷 PDF" }, { status: 404 })
  try {
    const m = await pdfMeta(meta.sourcePdf)
    return NextResponse.json({ ok: true, ...m })
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "读取 PDF 失败" }, { status: 500 })
  }
}
