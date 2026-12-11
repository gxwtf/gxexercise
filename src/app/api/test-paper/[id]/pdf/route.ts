import { NextResponse } from "next/server"
import { readFile } from "node:fs/promises"
import { prisma } from "@/lib/prisma"
import { findSourcePdf } from "@/lib/pdf/find-source-pdf"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

interface RouteContext {
  params: Promise<{ id: string }>
}

/** 下载该套试卷的原始 PDF（自动在素材目录里按标题模糊匹配文件） */
export async function GET(_request: Request, { params }: RouteContext) {
  const { id } = await params
  const paper = await prisma.testPaper.findUnique({
    where: { id },
    select: { title: true, subject: true },
  })
  if (!paper) return NextResponse.json({ error: "试卷不存在" }, { status: 404 })

  const match = findSourcePdf(paper.title, paper.subject)
  if (!match) {
    return NextResponse.json({ error: "没有找到该试卷的原始 PDF" }, { status: 404 })
  }

  try {
    const buf = await readFile(match.file)
    const filename = `${match.fileName}`.replace(/[\\/:*?"<>|]/g, "_")
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(buf.byteLength),
        "Content-Disposition": `attachment; filename="paper.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        // [2026-12-11 带宽治理] 试卷 ID 是 cuid、内容生成后不变，可长缓存：
        // 原先 max-age=3600，同一份试卷被重复下载 5 次（44h 内 285MB / 325 次）。
        "Cache-Control": "private, max-age=604800, immutable",
      },
    })
  } catch (error) {
    console.error("读取试卷 PDF 失败:", error)
    return NextResponse.json({ error: "读取文件失败" }, { status: 500 })
  }
}
