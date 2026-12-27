// POST /api/admin/papers/[id]/status —— 试卷管理页的「通过并发布 / 撤回发布」
// 只做状态切换（不重新渲染整卷），供试卷详情页使用；审核工作台仍走 /api/admin/paper-reviews/[id]/status（会返回渲染结果）。
import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { setReviewPublishStatus } from "@/lib/paper-review/service"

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
    return NextResponse.json({ success: false, error: "请求不是合法 JSON" }, { status: 400 })
  }
  if (body.action !== "approve" && body.action !== "reopen") {
    return NextResponse.json({ success: false, error: "未知状态操作" }, { status: 400 })
  }
  try {
    const result = await setReviewPublishStatus(id, body.action, auth.session.username || null)
    return NextResponse.json({ success: true, ...result, data: { status: result.status } })
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : "操作失败" },
      { status: 400 },
    )
  }
}
