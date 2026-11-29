// POST /api/submissions/regrade —— 学生对「按旧标准评分的」主观题作答，重新排队交 AI 批改
//
// 背景：主观题的参考答案 / 评分标准被管理员改过之后，**不会默认自动重评**（那是客观题的口径，
// 见 /api/admin/question-bank/questions/[id] 的自动重算）。如果组内某道小题在本次作答之后
// 又更新过（updatedAt 晚于 max(createdAt, regradedAt)），说明这次作答很可能是按旧标准评的，
// 记录页会给这个学生显示「重新评阅」按钮。
//
// 点按钮 → 这里：保留学生**原答案内容**（不动 content），把这条作答重新排队交给 GradingWorker
// 按最新标准 AI 批改（有批改提示词的主观题清空分数/旧评语回到 pending；客观题按最新答案确定性
// 重算）。重评完会把题组聚合 / 套卷总分一并回算，并写入 regradedAt，使「重新评阅」按钮消失。
//
// 只允许操作**当前登录用户自己**的作答记录。
import { NextResponse } from "next/server"
import { cookies } from "next/headers"
import { getIronSession } from "iron-session"
import { sessionOptions, type SessionData } from "@/lib/iron"
import { prisma } from "@/lib/prisma"
import { isSubmissionOldStandard, runRegrade, type RegradeTarget } from "@/lib/regrade"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(request: Request) {
  const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
  if (!session.isLoggedIn || !session.userid) {
    return NextResponse.json({ success: false, error: "未登录" }, { status: 401 })
  }
  const userId = session.userid

  let body: { groupSubmissionId?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, error: "参数不合法" }, { status: 400 })
  }
  const groupSubmissionId =
    typeof body.groupSubmissionId === "string" ? body.groupSubmissionId.trim() : ""
  if (!groupSubmissionId) {
    return NextResponse.json({ success: false, error: "参数不合法" }, { status: 400 })
  }

  try {
    const sub = await prisma.questionGroupSubmission.findUnique({
      where: { id: groupSubmissionId },
      select: {
        userId: true,
        createdAt: true,
        regradedAt: true,
        questionGroup: {
          select: {
            questionType: true,
            groupItems: {
              select: { question: { select: { updatedAt: true } } },
            },
          },
        },
      },
    })
    // 只认当前登录用户自己的作答
    if (!sub || sub.userId !== userId) {
      return NextResponse.json({ success: false, error: "作答记录不存在" }, { status: 404 })
    }

    // 按钮只在「按旧标准评」时出现；这里服务端再校验一遍，避免乱点
    const questionUpdatedAts = sub.questionGroup.groupItems.map(
      (item) => item.question.updatedAt,
    )
    if (!isSubmissionOldStandard(sub.questionGroup.questionType, sub.createdAt, sub.regradedAt, questionUpdatedAts)) {
      return NextResponse.json(
        { success: false, error: "该作答已按最新标准批改，无需重新评阅" },
        { status: 400 },
      )
    }

    const targets: RegradeTarget[] = [{ groupSubmissionId }]
    const run = await runRegrade(targets)

    const group = run.groups[0]
    if (!group) {
      return NextResponse.json({ success: false, error: "重新评阅失败" }, { status: 500 })
    }

    let requeued = 0
    let objectiveChanged = 0
    for (const question of group.questions) {
      if (question.outcome === "requeued") requeued++
      else if (question.outcome === "objective-changed") objectiveChanged++
    }

    console.log(
      `[submissions-regrade] user=${userId} groupSubmission=${groupSubmissionId} ` +
        `requeued=${requeued} objectiveChanged=${objectiveChanged}`,
    )

    return NextResponse.json({
      success: true,
      data: { groupSubmissionId, requeued, objectiveChanged },
    })
  } catch (error) {
    console.error("学生重新评阅作答失败:", error)
    return NextResponse.json({ success: false, error: "重新评阅失败，请稍后重试" }, { status: 500 })
  }
}
