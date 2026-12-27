import fs from "node:fs"
import path from "node:path"
import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { prisma } from "@/lib/prisma"
import { findReviewSourceMeta } from "@/lib/paper-review/pdf"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireQuestionBankEditor()
  if (!auth.ok) return auth.response
  const { id } = await params
  const paper = await prisma.testPaper.findUnique({ where: { id }, select: { title: true, source: true } })
  if (!paper) return NextResponse.json({ ok: false, error: "试卷不存在" }, { status: 404 })
  const meta = findReviewSourceMeta(paper.title, paper.source)
  if (!meta || !fs.existsSync(meta.sourcePdf)) return NextResponse.json({ ok: false, error: "找不到原卷 PDF" }, { status: 404 })
  const buf = fs.readFileSync(meta.sourcePdf)
  const filename = path.basename(meta.sourcePdf)
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="paper.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, max-age=3600",
      Vary: "Cookie",
    },
  })
}
