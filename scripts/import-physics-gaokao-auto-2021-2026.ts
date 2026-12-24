/**
 * 2021–2026 北京高考物理真题（自动解析，质量门通过卷）导入脚本
 *
 * 数据源（只读）：
 *   /home/gxwtf/jingshibang_auto_gaokao_physics_2021_2026/真题/物理/*.json
 *   仅导入 status=ok（batch-gaokao-physics-2021-2026-status.json），blocked 卷跳过
 *   DB 已存在的同名物理卷（如人工版 2025/2026）跳过、不覆盖。
 *
 * 图片：源根 images/ 复制到
 *   /home/gxwtf/jingshibang/output_docx_to_md/真题/物理/<title>/images/<filename>
 *   JSON 内 `images/<name>` 改写为 /exam-images/真题/物理/<title>/images/<name>
 *
 * 安全口径：
 *   - 默认 dry-run；--apply 才写库/拷图。
 *   - 只新建不存在的试卷；已有同名卷不修改、不删除。
 *   - 图片缺失或结构异常则该卷失败并跳过。
 *   - 不触碰无关表、不写 submissions。
 *
 * 用法：
 *   npx tsx scripts/import-physics-gaokao-auto-2021-2026.ts --dry-run
 *   npx tsx scripts/import-physics-gaokao-auto-2021-2026.ts --apply --report qa/import-physics-gaokao-auto-2021-2026.md
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const SOURCE_ROOT = "/home/gxwtf/jingshibang_auto_gaokao_physics_2021_2026";
const SOURCE_JSON_DIR = path.join(SOURCE_ROOT, "真题", "物理");
const STATUS_FILE = path.join(SOURCE_ROOT, "batch-gaokao-physics-2021-2026-status.json");
const MD_ROOT = "/home/gxwtf/jingshibang/output_docx_to_md";
const TYPE = "真题";
const SUBJECT = "物理";

function arg(name: string, def?: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
}
const hasFlag = (name: string) => process.argv.includes(`--${name}`);
function uniq<T>(arr: T[]): T[] {
  return Array.from(new Set(arr));
}
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
function encodeImageDest(raw: string): string {
  return raw.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
}
function examUrl(title: string, rel: string): string {
  return encodeImageDest(`/exam-images/${TYPE}/${SUBJECT}/${title}/images/${rel}`);
}

interface OptionJson {
  id: string;
  label: string;
}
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
  paper?: {
    title?: string;
    subject?: string;
    source?: string;
    grade?: string;
    year?: number | null;
    totalScore?: number | null;
    duration?: number | null;
    tags?: string[];
  };
  sections?: RawSection[];
}
interface ImageContext {
  title: string;
  sourceImagesDir: string;
  targetImagesDir: string;
  refs: Set<string>;
  missing: Set<string>;
}
interface DesiredQuestion {
  questionType: string;
  content: string;
  options: OptionJson[] | null;
  answer: string;
  analysis: string;
  score: number;
}
interface DesiredGroup {
  label: string;
  title: string;
  content: string;
  questionType: string;
  score: number;
  category: string;
  tags: string[];
  questions: DesiredQuestion[];
}
interface DesiredPaper {
  title: string;
  description: string;
  subject: string;
  source: string;
  grade: string;
  year: number | null;
  totalScore: number | null;
  duration: number | null;
  tags: string[];
  groups: DesiredGroup[];
}

function sourceImageExists(ctx: ImageContext, rel: string): boolean {
  if (!rel || rel.startsWith("/") || rel.includes("..") || rel.includes("\\")) return false;
  try {
    return fs.statSync(path.join(ctx.sourceImagesDir, rel)).isFile();
  } catch {
    return false;
  }
}

/** 改写 markdown 图片目标：images/<rel> / ./images/<rel> 改为 /exam-images/...；括号配平 */
function rewriteText(raw: string, ctx: ImageContext): string {
  if (!raw) return "";
  if (!raw.includes("](")) return raw;
  let out = "";
  let i = 0;
  while (true) {
    const k = raw.indexOf("![", i);
    if (k < 0) {
      out += raw.slice(i);
      break;
    }
    const m = raw.indexOf("](", k + 2);
    if (m < 0) {
      out += raw.slice(i);
      break;
    }
    let j = m + 2;
    let depth = 0;
    let end = -1;
    while (j < raw.length) {
      const ch = raw[j];
      if (ch === "\n") break;
      if (ch === "(") depth++;
      else if (ch === ")") {
        if (depth === 0) {
          end = j;
          break;
        }
        depth--;
      }
      j++;
    }
    if (end < 0) {
      out += raw.slice(i, m + 2);
      i = m + 2;
      continue;
    }
    out += raw.slice(i, m + 2);
    const dest = raw.slice(m + 2, end);
    if (dest.startsWith("images/") || dest.startsWith("./images/")) {
      const rel = (dest.startsWith("./images/") ? dest.slice(9) : dest.slice(7)).trim();
      ctx.refs.add(rel);
      if (!sourceImageExists(ctx, rel)) ctx.missing.add(rel);
      out += examUrl(ctx.title, rel);
    } else if (dest.startsWith("/exam-images/")) {
      out += encodeImageDest(dest);
    } else {
      out += dest;
    }
    out += ")";
    i = end + 1;
  }
  return out;
}

function groupLabelOf(section: RawSection): string {
  const t = (section.title || "").trim();
  const m = t.match(/第\s*(\d+)\s*题/);
  if (m) return `第${m[1]}题`;
  return (section.category || t || section.questionType || "").trim();
}

function buildDesired(raw: RawPaper, fileTitle: string): {
  desired: DesiredPaper;
  ctx: ImageContext;
  errors: string[];
  warnings: string[];
  counts: { groups: number; questions: number; choices: number; fills: number; solves: number };
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const p = raw.paper || {};
  const title = String(p.title || fileTitle).trim();
  if (!title) throw new Error("paper.title 为空");
  if (title !== fileTitle) errors.push(`paper.title（${title}）与文件名（${fileTitle}）不一致`);
  const subject = String(p.subject || "").trim();
  if (subject !== SUBJECT) errors.push(`subject=${subject || "(空)"}，应为物理`);
  const source = String(p.source || title);
  const grade = String(p.grade || "高三");
  const year = p.year === undefined || p.year === null ? null : Number(p.year);
  const totalScore = p.totalScore === undefined || p.totalScore === null ? null : Number(p.totalScore);
  const duration = p.duration === undefined || p.duration === null ? null : Number(p.duration);
  const baseTags = uniq(Array.isArray(p.tags) ? p.tags.map((t) => String(t)) : []);
  const paperTags = uniq([...baseTags, SUBJECT]);
  const rawSections = raw.sections;
  if (!Array.isArray(rawSections) || rawSections.length === 0) throw new Error("sections 为空");
  if (totalScore !== 100) warnings.push(`totalScore=${String(totalScore)}（非 100）`);
  const titleYearMatch = title.match(/^(20\d{2})北京高考真题物理/);
  if (!titleYearMatch) errors.push(`title 不符合年份命名：${title}`);
  else if (year !== Number(titleYearMatch[1])) errors.push(`year=${String(year)} 与标题年份 ${titleYearMatch[1]} 不一致`);

  const ctx: ImageContext = {
    title,
    sourceImagesDir: path.join(SOURCE_ROOT, "images"),
    targetImagesDir: path.join(MD_ROOT, TYPE, SUBJECT, title, "images"),
    refs: new Set(),
    missing: new Set(),
  };

  const labels = rawSections.map(groupLabelOf);
  if (new Set(labels).size !== labels.length) errors.push(`题组标签重复：${labels.join("、")}`);
  if (labels.some((l) => !l)) errors.push("存在空题组标签");

  let paperSum = 0;
  let qCount = 0;
  let choiceCount = 0;
  let fillCount = 0;
  let solveCount = 0;
  const groups: DesiredGroup[] = [];
  for (let si = 0; si < rawSections.length; si++) {
    const sec = rawSections[si];
    if (!sec || typeof sec !== "object") {
      errors.push(`第 ${si + 1} 个 section 非法`);
      continue;
    }
    const secName = sec.title || sec.category || String(si + 1);
    if (!Array.isArray(sec.questions) || sec.questions.length === 0) {
      errors.push(`section「${secName}」questions 为空`);
      continue;
    }
    const rawGroupContent = sec.content || "";
    const rawAllContent = [rawGroupContent, ...sec.questions.map((q) => q?.content || "")].join("").trim();
    if (!rawAllContent) errors.push(`section「${secName}」内容为空`);
    const isChoice = sec.type === "选择题";
    const groupContent = isChoice ? "" : rewriteText(rawGroupContent, ctx);
    if (isChoice && rawGroupContent.trim()) {
      errors.push(`选择题 section「${secName}」存在非空 content`);
    }
    const category = String(sec.category || "").trim();
    if (!category) errors.push(`section「${secName}」缺少 category`);
    const label = labels[si] || String(si + 1);
    const questionType = String(sec.questionType || "").trim();
    if (!questionType) errors.push(`section「${label}」缺少 questionType`);
    if (isChoice) choiceCount += sec.questions.length;
    else if (sec.type === "填空题" || sec.type === "实验题") fillCount += sec.questions.length;
    else if (sec.type === "计算题") solveCount += sec.questions.length;
    else warnings.push(`section「${label}」type=${String(sec.type)}`);

    const groupTags = uniq([...paperTags, category]);
    const questions: DesiredQuestion[] = [];
    let qsum = 0;
    for (let qi = 0; qi < sec.questions.length; qi++) {
      const q = sec.questions[qi] || {};
      const qType = String(q.questionType || "").trim();
      if (!qType) errors.push(`「${label}」第 ${qi + 1} 题缺少 questionType`);
      const content = rewriteText(String(q.content ?? ""), ctx);
      // 物理实验/计算题题干通常写在题组 content 里，小题 content 可为空
      if (!content.trim() && !isChoice && !rawGroupContent.trim()) {
        errors.push(`「${label}」第 ${qi + 1} 题 content 为空（且题组 content 为空）`);
      }
      const rawOpts = Array.isArray(q.options) ? q.options : [];
      let options: OptionJson[] | null = null;
      if (isChoice) {
        options = rawOpts.map((o) => ({
          id: String(o?.id ?? ""),
          label: rewriteText(String(o?.label ?? ""), ctx),
        }));
        if (options.length === 0) errors.push(`「${label}」第 ${qi + 1} 题选择题无 options`);
        else {
          const ids = options.map((o) => o.id.toUpperCase());
          const ans = String(q.answer ?? "").trim();
          if (!ans) errors.push(`「${label}」第 ${qi + 1} 题选择题答案为空`);
          const badLetters = Array.from(ans.toUpperCase()).filter((ch) => /[A-Z]/.test(ch) && !ids.includes(ch));
          if (badLetters.length) errors.push(`「${label}」第 ${qi + 1} 题答案 ${ans} 不在选项 ${ids.join("/")} 内`);
          if (new Set(options.map((o) => o.id)).size !== options.length) errors.push(`「${label}」第 ${qi + 1} 题选项 id 重复`);
        }
      } else if (rawOpts.length) {
        for (const o of rawOpts) rewriteText(String(o?.label ?? ""), ctx);
        options = null;
      }
      const answerRaw = typeof q.answer === "string" ? q.answer : q.answer == null ? "" : String(q.answer);
      const answer = rewriteText(answerRaw, ctx);
      if (!answer.trim()) errors.push(`「${label}」第 ${qi + 1} 题 answer 为空`);
      const analysis = rewriteText(String(q.analysis ?? ""), ctx);
      const score = typeof q.score === "number" && Number.isFinite(q.score) ? q.score : NaN;
      if (!Number.isFinite(score)) errors.push(`「${label}」第 ${qi + 1} 题 score 非数字：${String(q.score)}`);
      const safeScore = Number.isFinite(score) ? score : 0;
      qsum += safeScore;
      qCount++;
      questions.push({
        questionType: qType || questionType,
        content,
        options,
        answer,
        analysis,
        score: safeScore,
      });
    }
    const groupScore = round2(qsum);
    if (typeof sec.score === "number" && Math.abs(sec.score - qsum) > 0.01) {
      errors.push(`「${label}」分值不符：小问合计 ${qsum} vs 大题 ${sec.score}`);
    }
    paperSum += qsum;
    groups.push({
      label,
      title: `${title}·${label}`,
      content: groupContent,
      questionType,
      score: groupScore,
      category,
      tags: groupTags,
      questions,
    });
  }
  if (totalScore !== null && Math.abs(paperSum - totalScore) > 0.01) {
    errors.push(`卷面总分 ${totalScore} vs 题组合计 ${paperSum}`);
  }
  if (ctx.missing.size) errors.push(`图片缺失：${Array.from(ctx.missing).slice(0, 10).join("、")}`);
  const desired: DesiredPaper = {
    title,
    description: `${source}（${subject} · ${rawSections.map((s) => String(s.category || "").trim()).join("+")}）`,
    subject,
    source,
    grade,
    year,
    totalScore,
    duration,
    tags: paperTags,
    groups,
  };
  return { desired, ctx, errors, warnings, counts: { groups: groups.length, questions: qCount, choices: choiceCount, fills: fillCount, solves: solveCount } };
}

function materializeImages(ctx: ImageContext, apply: boolean): { copied: number; missing: string[] } {
  const missing: string[] = [];
  let copied = 0;
  for (const rel of Array.from(ctx.refs).sort()) {
    const src = path.join(ctx.sourceImagesDir, rel);
    if (!sourceImageExists(ctx, rel)) {
      missing.push(rel);
      continue;
    }
    const dst = path.join(ctx.targetImagesDir, rel);
    if (apply) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(src).size) {
        fs.copyFileSync(src, dst);
        copied++;
      }
    } else {
      copied++;
    }
  }
  return { copied, missing };
}

async function main() {
  const apply = hasFlag("apply");
  const dry = hasFlag("dry-run");
  if (apply && dry) throw new Error("--apply 与 --dry-run 不能同时指定");
  const only = arg("only");
  const reportPath = arg("report");
  const replaceExisting = hasFlag("replace-existing");
  const allowBlocked = hasFlag("allow-blocked");

  const status = JSON.parse(fs.readFileSync(STATUS_FILE, "utf-8"));
  const papersStatus: Record<string, any> = status.papers || {};
  const files = fs.readdirSync(SOURCE_JSON_DIR).filter((f) => f.endsWith(".json") && !f.endsWith(".fidelity.json") && !f.endsWith(".source.json")).sort();
  const preCounts = {
    testPaper: await prisma.testPaper.count(),
    question: await prisma.question.count(),
    questionGroup: await prisma.questionGroup.count(),
    tsub: await prisma.testPaperSubmission.count(),
    gsub: await prisma.questionGroupSubmission.count(),
    qsub: await prisma.questionSubmission.count(),
  };

  const entries: any[] = [];
  let created = 0, replaced = 0, wouldReplace = 0, skippedExisting = 0, skippedBlocked = 0, failed = 0;
  for (const f of files) {
    const title = path.basename(f, ".json");
    if (only && !title.includes(only)) continue;
    const key = `真题/物理/${title}`;
    const entry: any = { title, file: path.join(SOURCE_JSON_DIR, f), action: "planned" };
    entries.push(entry);
    const st = papersStatus[key];
    if (st?.status === "blocked" && !allowBlocked) {
      entry.action = "skip-blocked";
      entry.error = (st.quality_gate || "blocked") + "：质量门阻断，需人工复核";
      skippedBlocked++;
      continue;
    }
    if (st?.status === "blocked" && allowBlocked) {
      entry.notes = ["人工复核后允许导入 blocked 卷（--allow-blocked），质量门原始状态保留"];
    }
    if (st && st.status !== "ok" && !(allowBlocked && st.status === "blocked")) {
      entry.action = "skip-status";
      entry.error = `status=${st.status}`;
      skippedBlocked++;
      continue;
    }
    const existing = await prisma.testPaper.findFirst({ where: { title, subject: SUBJECT }, select: { id: true } });
    if (existing && !replaceExisting) {
      entry.action = "skip-existing";
      entry.paperId = existing.id;
      entry.notes = ["DB 已存在同名物理卷，保持原样不覆盖（如需替换请加 --replace-existing）"];
      skippedExisting++;
      continue;
    }
    const existingId = existing?.id || null;
    if (existingId) {
      entry.oldPaperId = existingId;
      entry.notes = ["将替换 DB 已有同名物理卷（原卷无作答才允许）"];
    }
    try {
      const raw = JSON.parse(fs.readFileSync(entry.file, "utf-8")) as RawPaper;
      const built = buildDesired(raw, title);
      entry.groups = built.counts.groups;
      entry.questions = built.counts.questions;
      entry.choices = built.counts.choices;
      entry.fills = built.counts.fills;
      entry.solves = built.counts.solves;
      entry.totalScore = built.desired.totalScore;
      entry.imagesRefs = built.ctx.refs.size;
      entry.imagesMissing = Array.from(built.ctx.missing);
      entry.warnings = built.warnings;
      if (built.errors.length) {
        entry.action = "fail";
        entry.error = built.errors.join("；");
        failed++;
        continue;
      }
      const img = materializeImages(built.ctx, apply);
      entry.imagesCopied = img.copied;
      if (img.missing.length) {
        entry.action = "fail";
        entry.error = `图片缺失：${img.missing.slice(0, 10).join("、")}`;
        failed++;
        continue;
      }
      if (!apply) {
        entry.action = existingId ? "would-replace" : "would-create";
        if (existingId) wouldReplace++;
        continue;
      }
      const desired = built.desired;
      const paperId = await prisma.$transaction(async (tx) => {
        if (existingId) {
          const oldItems = await tx.paperItem.findMany({ where: { paperId: existingId } });
          const oldGroupIds = oldItems.filter((i: any) => i.itemType === "questionGroup").map((i: any) => i.itemId);
          const oldGroupItems = oldGroupIds.length
            ? await tx.groupItem.findMany({ where: { groupId: { in: oldGroupIds } }, select: { questionId: true } })
            : [];
          const oldQids = Array.from(new Set(oldGroupItems.map((i: any) => i.questionId)));
          const tsubCount = await tx.testPaperSubmission.count({ where: { testPaperId: existingId } });
          const gsubCount = oldGroupIds.length
            ? await tx.questionGroupSubmission.count({ where: { questionGroupId: { in: oldGroupIds } } })
            : 0;
          const qsubCount = oldQids.length
            ? await tx.questionSubmission.count({ where: { questionId: { in: oldQids } } })
            : 0;
          if (tsubCount + gsubCount + qsubCount > 0) {
            throw new Error(`旧卷已有作答（tsub=${tsubCount}, gsub=${gsubCount}, qsub=${qsubCount}），拒绝替换`);
          }
          if (oldGroupIds.length) await tx.groupItem.deleteMany({ where: { groupId: { in: oldGroupIds } } });
          await tx.paperItem.deleteMany({ where: { paperId: existingId } });
          if (oldGroupIds.length) await tx.questionGroup.deleteMany({ where: { id: { in: oldGroupIds } } });
          if (oldQids.length) {
            const still = await tx.groupItem.findMany({ where: { questionId: { in: oldQids } }, select: { questionId: true } });
            const stillSet = new Set(still.map((i: any) => i.questionId));
            const toDelete = oldQids.filter((id: string) => !stillSet.has(id));
            if (toDelete.length) await tx.question.deleteMany({ where: { id: { in: toDelete } } });
          }
          await tx.testPaper.delete({ where: { id: existingId } });
        }
        const paper = await tx.testPaper.create({
          data: {
            title: desired.title,
            description: desired.description,
            subject: desired.subject,
            source: desired.source,
            grade: desired.grade,
            year: desired.year,
            totalScore: desired.totalScore,
            duration: desired.duration,
            tags: desired.tags,
          },
        });
        for (let gi = 0; gi < desired.groups.length; gi++) {
          const g = desired.groups[gi];
          const group = await tx.questionGroup.create({
            data: {
              title: g.title,
              content: g.content,
              questionType: g.questionType,
              score: g.score,
              subject: desired.subject,
              source: desired.source,
              grade: desired.grade,
              category: g.category,
              tags: g.tags,
            },
          });
          await tx.paperItem.create({
            data: { paperId: paper.id, itemId: group.id, itemType: "questionGroup", orderIndex: gi },
          });
          for (let qi = 0; qi < g.questions.length; qi++) {
            const q = g.questions[qi];
            const data: any = {
              questionType: q.questionType,
              content: q.content,
              answer: q.answer,
              analysis: q.analysis,
              score: q.score,
              subject: desired.subject,
              source: desired.source,
              grade: desired.grade,
              category: g.category,
              year: desired.year,
              tags: g.tags,
            };
            if (q.options !== null) data.options = q.options;
            const cq = await tx.question.create({ data });
            await tx.groupItem.create({
              data: { groupId: group.id, questionId: cq.id, orderIndex: qi },
            });
          }
        }
        return paper.id;
      }, { timeout: 60000 });
      entry.action = existingId ? "replaced" : "created";
      entry.paperId = paperId;
      if (existingId) replaced++; else created++;
    } catch (e: any) {
      entry.action = "fail";
      entry.error = e?.message || String(e);
      failed++;
    }
  }

  const postCounts = {
    testPaper: await prisma.testPaper.count(),
    question: await prisma.question.count(),
    questionGroup: await prisma.questionGroup.count(),
    tsub: await prisma.testPaperSubmission.count(),
    gsub: await prisma.questionGroupSubmission.count(),
    qsub: await prisma.questionSubmission.count(),
  };
  const report = {
    mode: apply ? "apply" : "dry-run",
    finishedAt: new Date().toISOString(),
    sourceRoot: SOURCE_ROOT,
    summary: { created, replaced, wouldCreate: entries.filter((e) => e.action === "would-create").length, wouldReplace, skippedExisting, skippedBlocked, failed, selected: entries.length },
    preCounts,
    postCounts,
    entries,
  };
  const lines = [
    `# 2021–2026 北京高考物理自动解析导入报告（${report.mode}）`,
    "",
    `- 生成时间：${report.finishedAt}`,
    `- 数据源：\`${SOURCE_ROOT}\``,
    `- 策略：仅导入质量门 ok 且 DB 不存在的卷；blocked 卷跳过待人工复核；DB 已有同名卷保持原样`,
    `- 汇总：新建 ${created}，替换 ${replaced}，将新建 ${report.summary.wouldCreate}，将替换 ${wouldReplace}，已存在跳过 ${skippedExisting}，阻断跳过 ${skippedBlocked}，失败 ${failed}`,
    `- 全库计数（前 → 后）：TestPaper ${preCounts.testPaper}→${postCounts.testPaper}，QuestionGroup ${preCounts.questionGroup}→${postCounts.questionGroup}，Question ${preCounts.question}→${postCounts.question}；提交 tsub/gsub/qsub ${preCounts.tsub}/${preCounts.gsub}/${preCounts.qsub}→${postCounts.tsub}/${postCounts.gsub}/${postCounts.qsub}`,
    "",
    "| 试卷 | 动作 | 题组 | 题目 | 图片引用 | 图片复制 | paperId | 备注 |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...entries.map((e) => `| ${e.title} | ${e.action} | ${e.groups ?? "-"} | ${e.questions ?? "-"} | ${e.imagesRefs ?? "-"} | ${e.imagesCopied ?? "-"} | ${e.paperId || "-"} | ${[e.error, ...(e.notes || []), ...(e.warnings || [])].filter(Boolean).join("；").replace(/\|/g, "/")} |`),
    "",
  ];
  const md = lines.join("\n");
  if (reportPath) {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, md);
  }
  console.log(md);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
