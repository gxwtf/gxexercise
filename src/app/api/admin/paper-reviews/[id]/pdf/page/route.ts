import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { prisma } from "@/lib/prisma"
import { findReviewSourceMeta, renderPdfPagePng } from "@/lib/paper-review/pdf"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireQuestionBankEditor()
  if (!auth.ok) return auth.response
  const { id } = await params
  const url = new URL(request.url)
  const page = Number.parseInt(url.searchParams.get("page") ?? "0", 10)
  const dpi = Number.parseInt(url.searchParams.get("dpi") ?? "150", 10)
  const paper = await prisma.testPaper.findUnique({ where: { id }, select: { title: true, source: true } })
  if (!paper) return NextResponse.json({ ok: false, error: "试卷不存在" }, { status: 404 })
  const meta = findReviewSourceMeta(paper.title, paper.source)
  if (!meta) return NextResponse.json({ ok: false, error: "找不到原卷 PDF" }, { status: 404 })
  try {
    const png = await renderPdfPagePng(meta.sourcePdf, page, dpi)
    return new NextResponse(new Uint8Array(png), {
      headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600" },
    })
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "渲染页面失败" }, { status: 400 })
  }
}
