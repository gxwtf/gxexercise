/**
 * 给「非选择」兜底分类的大题按题序补题型。
 *
 * 用途：有些卷的大题编号不在 15..19（如 21–25、8–11、选做 36），MD 里按题号切不出正文，
 * 内容分类无从下手；这些题组目前 category 是「非选择」，题库按题型筛不到。按大题**顺序**
 * 补：5 道 → 结构/原理/有机/流程/探究；4 道（老国标） → 有机/原理/流程/探究。
 *
 * 用法：npx tsx scripts/recat-chemistry-fill.ts [--dry-run]
 */
import "dotenv/config"
import { PrismaClient } from "../src/generated/prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import { Pool } from "pg"
import { CHEM_CATEGORY_LABELS } from "../src/constants/chemistry"

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) })
const apply = process.argv.includes("--apply")

const SIX = [
  CHEM_CATEGORY_LABELS.结构,
  CHEM_CATEGORY_LABELS.原理,
  CHEM_CATEGORY_LABELS.有机,
  CHEM_CATEGORY_LABELS.流程,
  CHEM_CATEGORY_LABELS.探究,
]
const OLD = [CHEM_CATEGORY_LABELS.有机, CHEM_CATEGORY_LABELS.原理, CHEM_CATEGORY_LABELS.流程, CHEM_CATEGORY_LABELS.探究]

async function main() {
  const groups = await prisma.questionGroup.findMany({
    where: { subject: "化学", category: "非选择" },
    select: { id: true, title: true },
  })
  const byPaper = new Map<string, { id: string; no: number }[]>()
  for (const g of groups) {
    const [paper, tail] = g.title.split("·")
    const no = Number((tail ?? "").match(/第(\d+)题/)?.[1] ?? 0)
    if (!byPaper.has(paper)) byPaper.set(paper, [])
    byPaper.get(paper)!.push({ id: g.id, no })
  }
  let changed = 0
  const skipped: string[] = []
  for (const [paper, list] of byPaper) {
    list.sort((a, b) => a.no - b.no)
    // 只有「整卷大题都没判出题型」时才按顺序补；零星的 1-3 道保持原样，免得按位置瞎猜
    if (list.length < 4) { skipped.push(`${paper}（${list.length} 道）`); continue }
    const order = list.length >= 5 ? SIX : OLD
    console.log(`\n${paper}（${list.length} 道大题）`)
    for (let i = 0; i < list.length; i++) {
      const label = order[i] ?? SIX[i] ?? CHEM_CATEGORY_LABELS.原理
      console.log(`  第${list[i].no}题 → ${label}`)
      if (!apply) continue
      await prisma.questionGroup.update({ where: { id: list[i].id }, data: { category: label, title: `${paper}·第${list[i].no}题` } })
      const qs = await prisma.groupItem.findMany({ where: { groupId: list[i].id }, select: { questionId: true } })
      for (const q of qs) await prisma.question.update({ where: { id: q.questionId }, data: { category: label } })
      changed++
    }
  }
  console.log(`\n${apply ? "已补" : "干跑"}：${byPaper.size - skipped.length} 卷 / ${apply ? changed : groups.length} 题组`)
  if (skipped.length) console.log(`留待人工（不足 4 道，没按位置瞎补）：${skipped.join("、")}`)
  await prisma.$disconnect()
  await pool.end()
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); await pool.end(); process.exit(1) })
