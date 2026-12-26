/**
 * 把自动解析中被质量门 blocked 的试卷导入题库为「待人工核对」状态（reviewStatus=pending）。
 * 仅用于预审工作流：普通用户在前台看不到 pending / archived 试卷。
 *
 * 来源：/home/gxwtf/jingshibang_auto_2021_2025/{type}/物理/{title}.json
 * 图片：拷贝到 /home/gxwtf/jingshibang/output_docx_to_md/{type}/物理/{title}/images/，
 *       并把 JSON 里的 images/... 重写为 /exam-images/... URL。
 * 若库里存在同名旧版（历史遗留），旧版标记为 archived（其题组/单题一并 archived）后新建 pending 版本。
 *
 * 用法：DATABASE_URL=postgresql://.../gxexercise_preview npx tsx scripts/import-paper-review.ts [--dry-run]
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient, Prisma } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const AUTO_ROOT = "/home/gxwtf/jingshibang_auto_2021_2025";
const STATUS_FILE = path.join(AUTO_ROOT, "batch-2021-2025-status.json");
const MD_ROOT = "/home/gxwtf/jingshibang/output_docx_to_md";
const REVIEW_BATCH = "auto-2021-2025-blocked";
const SUBJECT = "物理";
const DRY = process.argv.includes("--dry-run");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

interface OptionJson { id: string; label: string }
interface RawQuestion {
  id?: number | string;
  questionType?: string;
  content?: string;
  options?: OptionJson[];
  answer?: string;
  analysis?: string;
  score?: number | null;
}
interface RawSection {
  type?: string;
  questionType?: string;
  title?: string;
  category?: string;
  score?: number;
  content?: string;
  questions?: RawQuestion[];
}
interface RawPaper {
  paper?: { title?: string; subject?: string; source?: string; grade?: string; year?: number | null; totalScore?: number | null; duration?: number | null; tags?: string[] };
  sections?: RawSection[];
}

function uniq(arr: unknown[]): string[] {
  return Array.from(new Set(arr.filter((x): x is string => typeof x === "string" && x.length > 0)));
}
const round2 = (n: number) => Math.round(n * 100) / 100;
function groupLabelOf(section: RawSection): string {
  const t = (section.title || "").trim();
  const m = t.match(/第\s*(\d+)\s*题/);
  if (m) return `第${m[1]}题`;
  return (section.category || t || section.questionType || "").trim();
}
function encodeExamUrlPath(raw: string): string {
  return raw.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
}
function rewriteText(raw: string, type: string, title: string, copied: Set<string>, missing: Set<string>): string {
  if (!raw || !raw.includes("](")) return raw || "";
  let out = "";
  let i = 0;
  const imgRoot = path.join(AUTO_ROOT, "images");
  while (true) {
    const k = raw.indexOf("![", i);
    if (k < 0) { out += raw.slice(i); break; }
    const m = raw.indexOf("](", k + 2);
    if (m < 0) { out += raw.slice(i); break; }
    let j = m + 2; let depth = 0; let end = -1;
    while (j < raw.length) {
      const ch = raw[j];
      if (ch === "\n") break;
      if (ch === "(") depth++;
      else if (ch === ")") { if (depth === 0) { end = j; break; } depth--; }
      j++;
    }
    if (end < 0) { out += raw.slice(i, m + 2); i = m + 2; continue; }
    out += raw.slice(i, m + 2);
    const dest = raw.slice(m + 2, end).trim();
    if (dest.startsWith("images/") || dest.startsWith("./images/")) {
      const rel = dest.startsWith("./images/") ? dest.slice(9) : dest.slice(7);
      const src = path.join(imgRoot, rel);
      const dst = path.join(MD_ROOT, type, SUBJECT, title, "images", rel);
      if (!fs.existsSync(src)) missing.add(rel);
      else if (!DRY) {
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
        copied.add(rel);
      }
      const url = encodeExamUrlPath(`/exam-images/${type}/${SUBJECT}/${title}/images/${rel}`);
      out += url + ")";
      i = end + 1;
      continue;
    }
    out += dest + ")";
    i = end + 1;
  }
  return out;
}

async function archiveOld(title: string): Promise<{ archived: number; hasReview: boolean }> {
  const olds = await prisma.testPaper.findMany({
    where: { title, subject: SUBJECT, reviewStatus: { not: "archived" } },
    include: { paperItems: true },
  });
  const already = olds.find((p) => p.reviewBatch === REVIEW_BATCH);
  if (already) return { archived: 0, hasReview: true };
  if (DRY) return { archived: olds.length, hasReview: false };
  for (const old of olds) {
    const groupIds = old.paperItems.filter((i) => i.itemType === "questionGroup").map((i) => i.itemId);
    const questionIds = old.paperItems.filter((i) => i.itemType === "question").map((i) => i.itemId);
    await prisma.$transaction(async (tx) => {
      if (groupIds.length) {
        const gis = await tx.groupItem.findMany({ where: { groupId: { in: groupIds } }, select: { questionId: true } });
        for (const g of gis) questionIds.push(g.questionId);
      }
      await tx.testPaper.update({ where: { id: old.id }, data: { reviewStatus: "archived" } });
      if (groupIds.length) await tx.questionGroup.updateMany({ where: { id: { in: groupIds } }, data: { reviewStatus: "archived" } });
      if (questionIds.length) await tx.question.updateMany({ where: { id: { in: [...new Set(questionIds)] } }, data: { reviewStatus: "archived" } });
    });
  }
  return { archived: olds.length, hasReview: false };
}

async function main() {
  const status = JSON.parse(fs.readFileSync(STATUS_FILE, "utf-8")) as { papers: Record<string, any> };
  const entries = Object.values(status.papers)
    .filter((p) => p.status === "blocked" && p.subject === SUBJECT)
    .sort((a, b) => (a.year - b.year) || String(a.title).localeCompare(String(b.title), "zh"));
  const report: any[] = [];
  let created = 0, skipped = 0, archivedTotal = 0;
  for (const info of entries) {
    const type = String(info.type);
    const title = String(info.title);
    const file = path.join(AUTO_ROOT, type, SUBJECT, `${title}.json`);
    if (!fs.existsSync(file)) { skipped++; report.push({ title, action: "skip-missing-json" }); continue; }
    const oldState = await archiveOld(title);
    if (oldState.hasReview) { skipped++; report.push({ title, action: "skip-already-imported" }); continue; }
    const raw = JSON.parse(fs.readFileSync(file, "utf-8")) as RawPaper;
    const p = raw.paper || {};
    const source = String(p.source || title);
    const grade = String(p.grade || "高三");
    const year = p.year == null ? null : Number(p.year);
    const totalScore = p.totalScore == null ? null : Number(p.totalScore);
    const duration = p.duration == null ? null : Number(p.duration);
    const paperTags = uniq(Array.isArray(p.tags) ? p.tags : []);
    const sections = raw.sections || [];
    const labels = sections.map(groupLabelOf);
    const copied = new Set<string>();
    const missing = new Set<string>();
    const groups: any[] = [];
    for (let si = 0; si < sections.length; si++) {
      const sec = sections[si];
      const isChoice = sec.type === "选择题";
      const label = labels[si] || `${si + 1}`;
      const category = String(sec.category || "").trim();
      const groupTags = uniq([...paperTags, category]);
      const questionType = String(sec.questionType || "").trim();
      const groupContent = isChoice ? "" : rewriteText(sec.content || "", type, title, copied, missing);
      const questions: any[] = [];
      for (const q of sec.questions || []) {
        const rawOpts = Array.isArray(q.options) ? q.options : [];
        const options = isChoice ? rawOpts.map((o) => ({ id: String(o?.id ?? ""), label: rewriteText(String(o?.label ?? ""), type, title, copied, missing) })) : null;
        if (!isChoice && rawOpts.length) {
          for (const o of rawOpts) rewriteText(String(o?.label ?? ""), type, title, copied, missing);
        }
        questions.push({
          questionType: String(q.questionType || questionType),
          content: rewriteText(q.content || "", type, title, copied, missing),
          options,
          answer: rewriteText(typeof q.answer === "string" ? q.answer : q.answer == null ? "" : String(q.answer), type, title, copied, missing),
          analysis: rewriteText(q.analysis || "", type, title, copied, missing),
          score: typeof q.score === "number" && Number.isFinite(q.score) ? q.score : 0,
        });
      }
      groups.push({
        title: `${title}·${label}`,
        content: groupContent,
        questionType,
        score: round2(questions.reduce((n, q) => n + q.score, 0)),
        category,
        tags: groupTags,
        questions,
      });
    }
    if (missing.size) { skipped++; report.push({ title, action: "skip-missing-images", missing: [...missing].slice(0, 5) }); continue; }
    if (DRY) { created++; report.push({ title, action: "would-create", groups: groups.length, images: copied.size, archiveOld: oldState.archived }); continue; }
    await prisma.$transaction(async (tx) => {
      const paper = await tx.testPaper.create({
        data: {
          title,
          description: `${source}（${SUBJECT} · ${sections.map((s) => String(s.category || "").trim()).join("+")}）`,
          subject: SUBJECT,
          source,
          grade,
          year,
          totalScore,
          duration,
          tags: paperTags,
          reviewStatus: "pending",
          reviewBatch: REVIEW_BATCH,
        },
      });
      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        const group = await tx.questionGroup.create({
          data: {
            title: g.title,
            content: g.content,
            questionType: g.questionType,
            score: g.score,
            subject: SUBJECT,
            source,
            grade,
            category: g.category,
            tags: g.tags,
            reviewStatus: "pending",
          },
        });
        await tx.paperItem.create({ data: { paperId: paper.id, itemId: group.id, itemType: "questionGroup", orderIndex: gi } });
        for (let qi = 0; qi < g.questions.length; qi++) {
          const q = g.questions[qi];
          const qid = (await tx.question.create({
            data: {
              questionType: q.questionType,
              content: q.content,
              answer: q.answer,
              analysis: q.analysis,
              score: q.score,
              subject: SUBJECT,
              source,
              grade,
              category: g.category,
              year,
              tags: g.tags,
              reviewStatus: "pending",
              ...(q.options !== null ? { options: q.options as Prisma.InputJsonValue } : {}),
            },
          })).id;
          await tx.groupItem.create({ data: { groupId: group.id, questionId: qid, orderIndex: qi } });
        }
      }
    });
    created++;
    archivedTotal += oldState.archived;
    report.push({ title, action: "created", groups: groups.length, images: copied.size, archiveOld: oldState.archived });
    console.log(`created pending: ${title} (${groups.length} groups, archived old ${oldState.archived})`);
  }
  console.log(JSON.stringify({ target: process.env.DATABASE_URL?.split("/").pop(), total: entries.length, created, skipped, archivedTotal }, null, 2));
  fs.writeFileSync("/tmp/import-paper-review-report.json", JSON.stringify(report, null, 2));
  await prisma.$disconnect();
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
