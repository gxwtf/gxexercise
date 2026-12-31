/**
 * 2011–2026 北京高考真题语文：原地替换 AI+锚点结果，保留 TestPaper / QuestionGroup / Question 的 id。
 *
 * 规则：
 *   - TestPaper 按 title+subject 命中，id 保留；
 *   - 新板块优先匹配同 category 的旧题组（按旧卷顺序），多出来的板块新建题组；
 *   - 题目优先按 category 匹配旧题（跨同 category 的新题组依次分配），旧题 id 保留；
 *   - 旧卷比新卷多的题目（如 2018 文言文里被当成题目的两段原文）才删除；
 *   - 题组标题用 chineseGroupTitle（文章/主题优先，默写保留 试卷·默写）；
 *   - 新结果里的 images/xxx 统一改写成 /exam-images/真题/语文/<卷>/images/xxx。
 *
 * 用法：
 *   npx tsx scripts/import-chinese-gaokao-inplace.ts --files <list.txt> --dry-run
 *   npx tsx scripts/import-chinese-gaokao-inplace.ts --files <list.txt>
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { Prisma, PrismaClient } from "../src/generated/prisma/client";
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

function fixImages(text: string, title: string): string {
  const s = text || "";
  const prefix = `/exam-images/真题/语文/${title}/images/`;
  return s
    .replace(/\]\(images\//g, `](${prefix}`)
    .replace(/src="images\//g, `src="${prefix}`);
}

function fixOptions(options: Opt[] | undefined, title: string): Opt[] {
  return (options || []).map((o) => ({ ...o, label: fixImages(o.label || "", title) }));
}

function pickOneFor(g: Group): boolean {
  return g.answerMode === "pick-one" || (["作文", "微写作"].includes(g.category) && g.questions.length > 1);
}

function groupScoreFor(g: Group): number {
  const pickOne = pickOneFor(g);
  const fullScore = ({ 作文: 50, 微写作: 10 } as Record<string, number>)[g.category];
  if (pickOne && fullScore) return fullScore;
  return Math.round(g.questions.reduce((n, q) => n + (q.score || 0), 0)) || (g.score || 0);
}

function questionData(q: Q, category: string, tags: string[], paper: Paper["paper"], title: string, subject: string, score: number) {
  return {
    questionType: q.questionType,
    content: fixImages(q.content || "", title),
    options: q.options && q.options.length
      ? (fixOptions(q.options, title) as unknown as object)
      : Prisma.DbNull,
    answer: fixImages(q.answer || "", title),
    analysis: fixImages(q.analysis || "", title),
    score,
    subject,
    source: paper.source || title,
    grade: paper.grade || "高三",
    category,
    year: paper.year ?? null,
    tags,
    reviewStatus: "approved",
  };
}

type OldItem = { gi: any; question: any };

async function importOne(file: string, dryRun: boolean, snapshotFile: string) {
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

  const groups = await prisma.questionGroup.findMany({
    where: { id: { in: paper.paperItems.map((x) => x.itemId) } },
    include: { groupItems: { orderBy: { orderIndex: "asc" }, include: { question: true } } },
  });
  const oldGroups = paper.paperItems
    .map((pi) => groups.find((g) => g.id === pi.itemId))
    .filter((g): g is NonNullable<typeof g> => Boolean(g));

  // 记录作答数；只要旧题 id 全部保留，就允许带作答原地替换（2025 有 1 份空作答）。
  const [paperSubs, groupSubs, questionSubs] = await Promise.all([
    prisma.testPaperSubmission.count({ where: { testPaperId: paper.id } }),
    prisma.questionGroupSubmission.count({ where: { questionGroupId: { in: oldGroups.map((g) => g.id) } } }),
    prisma.questionSubmission.count({ where: { questionId: { in: oldGroups.flatMap((g) => g.groupItems.map((x) => x.questionId)) } } }),
  ]);
  fs.appendFileSync(snapshotFile, JSON.stringify({
    title, paperId: paper.id, capturedAt: new Date().toISOString(), paper, groups,
  }) + "\n", "utf-8");

  // 1) 板块映射：旧题组按 category 顺序匹配；多出来的板块新建。
  const oldByCat = new Map<string, typeof oldGroups>();
  for (const g of oldGroups) {
    if (!oldByCat.has(g.category)) oldByCat.set(g.category, []);
    oldByCat.get(g.category)!.push(g);
  }
  const groupPlan = sections.map((sec) => {
    const q = oldByCat.get(sec.category);
    const oldGroup = q && q.length ? q.shift()! : undefined;
    return { sec, oldGroup };
  });
  for (const [cat, rest] of oldByCat) {
    if (rest.length) throw new Error(`${title}：旧题组 ${cat} 没有对应的新板块`);
  }

  // 2) 题目映射：先按 category 跨新题组顺序匹配，剩余旧题再补到未匹配的新题位上。
  const poolByCat = new Map<string, OldItem[]>();
  for (const g of oldGroups) {
    const is2018Wenyan = title.startsWith("2018") && g.category === "文言文";
    for (let i = 0; i < g.groupItems.length; i++) {
      // 2018 旧库文言文前两题实际是两段原文，不是题目；不参与映射，最终删除。
      if (is2018Wenyan && i < 2) continue;
      const gi = g.groupItems[i];
      const arr = poolByCat.get(g.category) || [];
      arr.push({ gi, question: gi.question });
      poolByCat.set(g.category, arr);
    }
  }
  const assignments: { secIndex: number; qIndex: number; q: Q; old?: OldItem }[] = [];
  for (let si = 0; si < sections.length; si++) {
    const sec = sections[si];
    for (let qi = 0; qi < sec.questions.length; qi++) {
      const q = sec.questions[qi];
      const pool = poolByCat.get(sec.category) || [];
      const old = pool.shift();
      assignments.push({ secIndex: si, qIndex: qi, q, old });
    }
  }
  const unmatchedSlots = assignments.filter((a) => !a.old);
  const leftovers: OldItem[] = [];
  for (const g of oldGroups) {
    for (let i = 0; i < g.groupItems.length; i++) {
      const gi = g.groupItems[i];
      // 被 2018 特殊跳过的旧题，以及没分到新题位的旧题，都统一留到最后删除
      if (assignments.some((a) => a.old?.gi.id === gi.id)) continue;
      leftovers.push({ gi, question: gi.question });
    }
  }
  // 先用剩余旧题补未匹配的新题位（例如 2015 古诗多出的默写题、2017 文学类多出的题）
  for (let i = 0; i < leftovers.length; i++) {
    const slot = unmatchedSlots.find((s) => !s.old && !assignments.some((x) => x.old?.gi.id === leftovers[i].gi.id));
    if (!slot) break;
    slot.old = leftovers[i];
  }
  const usedOldIds = new Set(assignments.map((a) => a.old?.gi.questionId).filter(Boolean));
  const toDelete = oldGroups.flatMap((g) => g.groupItems).filter((gi) => !usedOldIds.has(gi.questionId));
  if (paperSubs + groupSubs + questionSubs > 0 && toDelete.length > 0) {
    throw new Error(`${title}：存在作答（试卷 ${paperSubs} / 题组 ${groupSubs} / 小题 ${questionSubs}），且有 ${toDelete.length} 道旧题无法保留 id，拒绝替换`);
  }

  const tags0 = Array.from(new Set([...(p.tags || []), subject]));
  const snapshot = {
    title, paperId: paper.id, dryRun,
    groups: groupPlan.map((x) => ({ category: x.sec.category, title: x.sec.title, oldGroupId: x.oldGroup?.id, oldTitle: x.oldGroup?.title, newQuestions: x.sec.questions.length, oldQuestions: x.oldGroup?.groupItems.length ?? 0 })),
    preservedQuestions: assignments.filter((a) => a.old).length,
    newQuestions: assignments.filter((a) => !a.old).length,
    deletedQuestions: toDelete.length,
  };
  console.log(`\n${dryRun ? "[dry-run] " : ""}${title}（TestPaper ${paper.id}）`);
  for (const s of snapshot.groups) {
    console.log(`  ${s.category}: ${s.oldTitle ?? "（无）"} -> ${chineseGroupTitle(title, s.category, s.title)}（题组 ${s.oldGroupId ?? "新建"}，${s.oldQuestions}->${s.newQuestions} 题）`);
  }
  console.log(`  题目：保留旧 id ${snapshot.preservedQuestions}，新建 ${snapshot.newQuestions}，删除旧题 ${snapshot.deletedQuestions}`);
  if (dryRun) return snapshot;

  await prisma.$transaction(async (tx) => {
    const sectionGroupIds: string[] = [];
    for (let si = 0; si < sections.length; si++) {
      const { sec, oldGroup } = groupPlan[si];
      const pickOne = pickOneFor(sec);
      const tags = Array.from(new Set([...tags0, sec.category]));
      const groupData = {
        title: chineseGroupTitle(title, sec.category, sec.title),
        content: fixImages(sec.content || "", title),
        questionType: sec.questionType,
        score: groupScoreFor(sec),
        answerMode: pickOne ? "pick-one" : "all",
        subject,
        source: p.source || title,
        grade: p.grade || "高三",
        category: sec.category,
        tags,
        reviewStatus: "approved",
      };
      let gid: string;
      if (oldGroup) {
        await tx.questionGroup.update({ where: { id: oldGroup.id }, data: groupData });
        gid = oldGroup.id;
        const pi = paper.paperItems.find((x) => x.itemId === oldGroup.id);
        if (pi && pi.orderIndex !== si) {
          await tx.paperItem.update({ where: { id: pi.id }, data: { orderIndex: si } });
        }
      } else {
        const created = await tx.questionGroup.create({ data: groupData });
        gid = created.id;
        await tx.paperItem.create({ data: { paperId: paper.id, itemId: gid, itemType: "questionGroup", orderIndex: si } });
      }
      sectionGroupIds.push(gid);
    }

    for (const a of assignments) {
      const sec = sections[a.secIndex];
      const pickOne = pickOneFor(sec);
      const fullScore = ({ 作文: 50, 微写作: 10 } as Record<string, number>)[sec.category];
      const qScore = pickOne && fullScore ? fullScore : (a.q.score ?? 0);
      const tags = Array.from(new Set([...tags0, sec.category]));
      const data = questionData(a.q, sec.category, tags, p, title, subject, qScore);
      if (a.old) {
        await tx.question.update({ where: { id: a.old.question.id }, data });
        await tx.groupItem.update({
          where: { id: a.old.gi.id },
          data: { groupId: sectionGroupIds[a.secIndex], orderIndex: a.qIndex },
        });
      } else {
        const created = await tx.question.create({ data });
        await tx.groupItem.create({
          data: { groupId: sectionGroupIds[a.secIndex], questionId: created.id, orderIndex: a.qIndex },
        });
      }
    }

    for (const gi of toDelete) {
      await tx.groupItem.delete({ where: { id: gi.id } });
      await tx.question.delete({ where: { id: gi.questionId } });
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
  }, { timeout: 120000, maxWait: 10000 });
  return snapshot;
}

async function main() {
  const dryRun = has("dry-run");
  const listFile = arg("files");
  const files = listFile
    ? fs.readFileSync(listFile, "utf-8").split("\n").map((s) => s.trim()).filter(Boolean)
    : [];
  if (!files.length) throw new Error("缺少 --files");
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const snapshotFile = `/home/gxwtf/backups/chinese-gaokao-inplace-snapshot-${stamp}.jsonl`;
  let totalPreserved = 0, totalNew = 0, totalDeleted = 0;
  for (const f of files) {
    const s = await importOne(f, dryRun, snapshotFile);
    totalPreserved += s.preservedQuestions;
    totalNew += s.newQuestions;
    totalDeleted += s.deletedQuestions;
  }
  console.log(`\n${dryRun ? "dry-run 完成，未写库" : "导入完成"}；试卷 ${files.length}；旧题 id 保留 ${totalPreserved}，新建 ${totalNew}，删除旧题 ${totalDeleted}；旧数据快照：${snapshotFile}`);
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
