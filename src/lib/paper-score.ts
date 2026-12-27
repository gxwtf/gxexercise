/**
 * 试卷总分自动合计。
 *
 * 口径（与题组 / 单题一致）：
 *   - 试卷总分 = 试卷下所有题组分值之和（若直接挂了散题，则再加上单题分值）；
 *   - 题组分值 = 组内单题分值之和（pick-one 取单题最高分），由「修改单题」接口自动重算；
 *   - 保留两位小数，避免 0.1 + 0.2 这类浮点噪声。
 *
 * 试卷总分不允许手动修改（见 parsePaperPatch），只能通过改单题分值 → 重算题组分值 → 重算试卷总分。
 */
import type { Prisma } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"

type DbClient = Prisma.TransactionClient | typeof prisma

export function roundScore(value: number): number {
  return Math.round(value * 100) / 100
}

/** 实时计算某套试卷的总分（不写库） */
export async function computePaperTotalScore(db: DbClient, paperId: string): Promise<number> {
  const items = await db.paperItem.findMany({
    where: { paperId },
    select: { itemId: true, itemType: true },
  })
  const groupIds = items.filter((i) => i.itemType === "questionGroup").map((i) => i.itemId)
  const questionIds = items.filter((i) => i.itemType === "question").map((i) => i.itemId)
  let total = 0

  if (groupIds.length) {
    const groups = await db.questionGroup.findMany({
      where: { id: { in: groupIds } },
      select: { id: true, score: true },
    })
    const scoreById = new Map(groups.map((g) => [g.id, g.score]))
    for (const id of groupIds) total += scoreById.get(id) ?? 0
  }
  if (questionIds.length) {
    const questions = await db.question.findMany({
      where: { id: { in: questionIds } },
      select: { id: true, score: true },
    })
    const scoreById = new Map(questions.map((q) => [q.id, q.score]))
    for (const id of questionIds) total += scoreById.get(id) ?? 0
  }
  return roundScore(total)
}

export interface PaperScoreUpdate {
  paperId: string
  title: string
  before: number | null
  after: number
}

/** 题组分值变化后，重算包含这些题组的试卷总分并写回 TestPaper.totalScore */
export async function recalcPaperTotalsForGroups(
  tx: DbClient,
  groupIds: string[],
): Promise<PaperScoreUpdate[]> {
  const ids = [...new Set(groupIds)].filter(Boolean)
  if (!ids.length) return []
  const items = await tx.paperItem.findMany({
    where: { itemType: "questionGroup", itemId: { in: ids } },
    select: { paperId: true },
  })
  const paperIds = [...new Set(items.map((i) => i.paperId))]
  if (!paperIds.length) return []
  const papers = await tx.testPaper.findMany({
    where: { id: { in: paperIds } },
    select: { id: true, title: true, totalScore: true },
  })
  const updates: PaperScoreUpdate[] = []
  for (const paper of papers) {
    const after = await computePaperTotalScore(tx, paper.id)
    const before = paper.totalScore == null ? null : roundScore(paper.totalScore)
    if (before === after) continue
    await tx.testPaper.update({ where: { id: paper.id }, data: { totalScore: after } })
    updates.push({ paperId: paper.id, title: paper.title, before, after })
  }
  return updates
}

/** 单套试卷自上而下重算（管理页兜底用） */
export async function recalcPaperTotalScore(tx: DbClient, paperId: string): Promise<PaperScoreUpdate | null> {
  const paper = await tx.testPaper.findUnique({ where: { id: paperId }, select: { id: true, title: true, totalScore: true } })
  if (!paper) return null
  const after = await computePaperTotalScore(tx, paper.id)
  const before = paper.totalScore == null ? null : roundScore(paper.totalScore)
  if (before === after) return null
  await tx.testPaper.update({ where: { id: paper.id }, data: { totalScore: after } })
  return { paperId: paper.id, title: paper.title, before, after }
}
