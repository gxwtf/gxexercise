import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { getReviewHistory, setReviewPublishStatus } from "@/lib/paper-review/service"
import { renderReviewPaper } from "@/lib/paper-review/render"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireQuestionBankEditor()
  if (!auth.ok) return auth.response
  const { id } = await params
  let body: { action?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ ok: false, error: "请求不是合法 JSON" }, { status: 400 })
  }
  if (body.action !== "approve" && body.action !== "reopen") {
    return NextResponse.json({ ok: false, error: "未知状态操作" }, { status: 400 })
  }
  try {
    const result = await setReviewPublishStatus(id, body.action, auth.session.username || null)
    const [rendered, history] = await Promise.all([renderReviewPaper(id), getReviewHistory(id)])
    return NextResponse.json({ ok: true, ...result, rendered, history })
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "操作失败" }, { status: 400 })
  }
}
