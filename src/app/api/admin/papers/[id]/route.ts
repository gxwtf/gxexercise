// PATCH /api/admin/papers/[id] —— 管理员修改试卷基本信息（试卷管理页的「保存基本信息」）
//
// 与题库管理 PATCH 相同的三条约束：校验通过 → 确实有变化 → 业务更新与审计日志同事务。
// 试卷总分 totalScore 不允许手动修改：它由各题组分值自动合计（题组分值又由单题分值合计），
// 传了 totalScore 会被 parsePaperPatch 明确拒绝。
import { NextResponse } from "next/server"
import { requireQuestionBankEditor } from "@/lib/question-bank-auth"
import { prisma } from "@/lib/prisma"
import { buildFieldChanges, getRequestIp, writeAdminEditLog } from "@/lib/admin-edit-log"
import { PAPER_EDITABLE_FIELDS } from "@/lib/question-bank-meta"
import { normalizeEmptyToNull, parsePaperPatch, readJsonObject } from "@/lib/question-bank-validate"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const PAPER_NULLABLE_FIELDS = ["grade", "description"] as const

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireQuestionBankEditor()
  if (!auth.ok) return auth.response

  const { id } = await params
  const body = await readJsonObject(request)
  if (!body.ok) {
    return NextResponse.json({ success: false, error: body.error }, { status: 400 })
  }
  const parsed = parsePaperPatch(body.data)
  if (!parsed.ok) {
    return NextResponse.json({ success: false, error: parsed.error }, { status: 400 })
  }
  const patch = parsed.data

  try {
    const before = await prisma.testPaper.findUnique({ where: { id } })
    if (!before) {
      return NextResponse.json({ success: false, error: "试卷不存在" }, { status: 404 })
    }

    const changes = buildFieldChanges(
      normalizeEmptyToNull(before, PAPER_NULLABLE_FIELDS),
      patch,
      PAPER_EDITABLE_FIELDS,
    )
    const changed = Object.keys(changes)
    if (changed.length === 0) {
      return NextResponse.json({ success: true, data: { paper: before, changed: [] } })
    }

    const ip = getRequestIp(request)
    const paper = await prisma.$transaction(async (tx) => {
      const updated = await tx.testPaper.update({ where: { id }, data: patch })
      await writeAdminEditLog(tx, {
        adminId: auth.userId,
        adminName: auth.session.username || null,
        action: "update-paper",
        targetType: "paper",
        targetId: id,
        targetLabel: updated.title,
        groupId: null,
        groupTitle: null,
        changes,
        ip,
      })
      return updated
    })

    return NextResponse.json({ success: true, data: { paper, changed } })
  } catch (error) {
    console.error("管理员修改试卷失败:", error)
    return NextResponse.json({ success: false, error: "保存失败" }, { status: 500 })
  }
}
