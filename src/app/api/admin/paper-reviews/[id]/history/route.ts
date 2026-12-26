import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { redoReview, undoReview } from "@/lib/paper-review/service"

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
  try {
    const result = body.action === "redo" ? await redoReview(id) : body.action === "undo" ? await undoReview(id) : null
    if (!result) return NextResponse.json({ ok: false, error: "未知历史操作" }, { status: 400 })
    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    const message = error instanceof Error ? error.message : "操作失败"
    const status = message.includes("没有可") ? 400 : message.includes("内容已被其他操作修改") ? 409 : 400
    return NextResponse.json({ ok: false, error: message }, { status })
  }
}
