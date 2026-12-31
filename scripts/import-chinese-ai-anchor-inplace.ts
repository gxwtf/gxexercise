/**
 * 原地替换 2025/2026 语文套卷：保留 TestPaper / QuestionGroup / Question 的原 id。
 *
 * 与 import-chinese-json.ts 的区别：
 *   1. 不删试卷，不删题组，不删题目；按 category 对上已有题组，按顺序对上已有题目；
 *   2. 已有记录只 update；新多出来的小题才 create（如 2026 海淀微写作/作文）；
 *   3. 因此已有的作答（QuestionSubmission 等）不需要迁移，id 不变即可继续关联；
 *   4. 题组标题按 chineseGroupTitle 重新计算（文章标题/主题；默写保留“试卷·默写”）。
 *
 * 用法：
 *   npx tsx scripts/import-chinese-ai-anchor-inplace.ts --file <json> --dry-run
 *   npx tsx scripts/import-chinese-ai-anchor-inplace.ts --file <json>          # 写库
 *   npx tsx scripts/import-chinese-ai-anchor-inplace.ts --files <list.txt>      # 多份
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { chineseGroupTitle } from "../src/lib/chinese-group-title";

const prisma = new PrismaClient({ adapter: new PrismaPg(new Pool({ connectionString: process.env.DATABASE_URL })) });

const arg = (n: string, d?: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const has = (n: string) => process.argv.includes(`--${n}`);

interface Opt { id: string; label: string }
interface Q {
  id: number | string; questionType: string; content: string;
  options?: Opt[]; answer?: string; analysis?: string; score?: number;
}
interface Group {
  category: string; questionType: string; title: string; intro?: string;
  content: string; score?: number; answerMode?: "all" | "pick-one"; questions: Q[];
}
interface Paper {
  paper: { title: string; subject: string; source?: string; grade?: string; year?: number | null; totalScore?: number | null; duration?: number | null; tags?: string[] };
  sections?: Group[];
  groups?: Group[];
}

function pickOneFor(g: Group, category: string): boolean {
  return g.answerMode === "pick-one" || (["作文", "微写作"].includes(category) && g.questions.length > 1);
}

function questionData(q: Q, category: string, tags: string[], paper: Paper["paper"], title: string, subject: string, score: number) {
  return {
    questionType: q.questionType,
    content: q.content || "",
    options: q.options && q.options.length ? (q.options as unknown as object) : undefined,
    answer: q.answer || "",
    analysis: q.analysis || "",
    score,
    subject,
    source: paper.source || title,
    grade: paper.grade || "高三",
    category,
    year: paper.year ?? null,
    tags,
  };
}

async function importInPlace(file: string, dryRun: boolean, snapshotFile: string) {
  const raw = JSON.parse(fs.readFileSync(file, "utf-8")) as Paper;
  const p = raw.paper;
  const title = p.title;
  const subject = p.subject || "语文";
  const sections = raw.sections ?? raw.groups ?? [];
  const paper = await prisma.testPaper.findFirst({
    where: { title, subject },
    include: { paperItems: { orderBy: { orderIndex: "asc" } } },
  });
  if (!paper) throw new Error(`生产库找不到已有试卷：${title}`);

  const groupIds = paper.paperItems.map((x) => x.itemId);
  const groups = await prisma.questionGroup.findMany({
    where: { id: { in: groupIds } },
    include: { groupItems: { orderBy: { orderIndex: "asc" }, include: { question: true } } },
  });
  const snapshot = {
    title,
    paperId: paper.id,
    capturedAt: new Date().toISOString(),
    paper,
    groups,
  };
  fs.appendFileSync(snapshotFile, JSON.stringify(snapshot) + "\n", "utf-8");

  const byCategory = new Map(groups.map((g) => [g.category, g]));
  if (byCategory.size !== groups.length) throw new Error(`${title}：已有同名题组，无法按 category 唯一映射`);
  const sectionCats = new Set(sections.map((g) => g.category));
  if (sectionCats.size !== sections.length) throw new Error(`${title}：新数据存在重复 category`);
  for (const g of sections) {
    if (!byCategory.has(g.category)) throw new Error(`${title}：生产库没有题组 ${g.category}`);
  }
  for (const g of groups) {
    if (!sectionCats.has(g.category)) throw new Error(`${title}：题组 ${g.category} 不在新数据里，拒绝丢数据`);
  }

  const tags0 = Array.from(new Set([...(p.tags || []), subject]));
  const summary: string[] = [];

  if (!dryRun) {
    await prisma.$transaction(async (tx) => {
      for (let order = 0; order < sections.length; order++) {
        const sec = sections[order];
        const old = byCategory.get(sec.category)!;
        const pickOne = pickOneFor(sec, sec.category);
        const fullScore = { 作文: 50, 微写作: 10 }[sec.category as string] as number | undefined;
        const groupScore = pickOne && fullScore
          ? fullScore
          : Math.round(sec.questions.reduce((n, q) => n + (q.score || 0), 0)) || (sec.score || 0);
        const tags = Array.from(new Set([...tags0, sec.category]));
        const titleForGroup = chineseGroupTitle(title, sec.category, sec.title);
        summary.push(`${sec.category}: ${old.title} -> ${titleForGroup}（题组 ${old.id}，${old.groupItems.length}->${sec.questions.length} 题）`);

        await tx.questionGroup.update({
          where: { id: old.id },
          data: {
            title: titleForGroup,
            content: sec.content || "",
            questionType: sec.questionType,
            score: groupScore,
            answerMode: pickOne ? "pick-one" : "all",
            subject,
            source: p.source || title,
            grade: p.grade || "高三",
            category: sec.category,
            tags,
          },
        });

        if (old.groupItems.length > sec.questions.length) {
          throw new Error(`${title} ${sec.category}：已有 ${old.groupItems.length} 题，新数据只有 ${sec.questions.length} 题；为免丢题目已中止`);
        }

        for (let i = 0; i < sec.questions.length; i++) {
          const q = sec.questions[i];
          const qScore = pickOne && fullScore ? fullScore : (q.score ?? 0);
          const existing = old.groupItems[i];
          if (existing) {
            await tx.question.update({
              where: { id: existing.question.id },
              data: questionData(q, sec.category, tags, p, title, subject, qScore),
            });
            if (existing.orderIndex !== i) {
              await tx.groupItem.update({ where: { id: existing.id }, data: { orderIndex: i } });
            }
          } else {
            const created = await tx.question.create({
              data: questionData(q, sec.category, tags, p, title, subject, qScore),
            });
            await tx.groupItem.create({
              data: { groupId: old.id, questionId: created.id, orderIndex: i },
            });
            summary.push(`  + ${sec.category} 新增第 ${i + 1} 题（${q.id}）-> ${created.id}`);
          }
        }

        const pi = paper.paperItems.find((x) => x.itemId === old.id);
        if (pi && pi.orderIndex !== order) {
          await tx.paperItem.update({ where: { id: pi.id }, data: { orderIndex: order } });
        }
      }

      await tx.testPaper.update({
        where: { id: paper.id },
        data: {
          description: `${p.source || title}（${subject} · 套卷）`,
          source: p.source || title,
          grade: p.grade || "高三",
          year: p.year ?? null,
          totalScore: p.totalScore ?? null,
          duration: p.duration ?? null,
          tags: tags0,
        },
      });
    });
  } else {
    for (let order = 0; order < sections.length; order++) {
      const sec = sections[order];
      const old = byCategory.get(sec.category)!;
      const titleForGroup = chineseGroupTitle(title, sec.category, sec.title);
      summary.push(`${sec.category}: ${old.title} -> ${titleForGroup}（题组 ${old.id}，${old.groupItems.length}->${sec.questions.length} 题）`);
    }
  }

  console.log(`\n${dryRun ? "[dry-run] " : ""}${title}（TestPaper ${paper.id}）`);
  for (const s of summary) console.log("  " + s);
  return summary;
}

async function main() {
  const dryRun = has("dry-run");
  const listFile = arg("files");
  let files: string[] = [];
  if (listFile) files = fs.readFileSync(listFile, "utf-8").split("\n").map((s) => s.trim()).filter(Boolean);
  const file = arg("file");
  if (file) files.push(path.resolve(file));
  if (!files.length) throw new Error("缺少 --file 或 --files");
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const snapshotFile = `/home/gxwtf/backups/chinese-inplace-snapshot-${stamp}.jsonl`;
  for (const f of files) {
    await importInPlace(f, dryRun, snapshotFile);
  }
  console.log(`\n${dryRun ? "dry-run 完成，未写库" : "导入完成"}；旧数据快照：${snapshotFile}`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
