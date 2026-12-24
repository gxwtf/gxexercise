/**
 * 2016–2026 北京高考数学真题（MathBank 精修包，15 套 / 307 题）导入 / 重建脚本
 *
 * 数据源（只读，不修改）：
 *   /home/gxwtf/jingshibang/output_json_math_v2_gaokao_math_2016_2026/
 *     - 真题/数学/*.json（15 套：2016–2019 文/理 8 套各 20 题；2020–2026 7 套各 21 题）
 *     - images/（67 张，JSON 以 `images/<文件名>` 引用）
 *
 * 图片：源图复制到
 *   /home/gxwtf/jingshibang/output_docx_to_md/真题/数学/<title>/images/<文件名>
 *   仅复制 JSON 引用的图片，不删旧文件；URL 按 encodeImageDest 口径改写为
 *   /exam-images/真题/数学/<title>/images/<文件名>（空格/%20、ASCII 括号/%28 %29）。
 *
 * 安全口径：
 *   - 默认 dry-run（不写库、不拷图）；--apply 才写入。
 *   - 新卷（8 套）事务内创建 TestPaper / QuestionGroup / PaperItem / Question / GroupItem。
 *   - 已有卷（7 套）：先统计试卷/题组/小题作答；>0 则整卷中止并报告，绝不丢作答；
 *     =0 则事务内按现有关联安全删除旧卷并重建。
 *   - 图片先校验源文件，缺失或结构异常则该卷跳过（失败）并报告。
 *   - 不触碰其他试卷/表；重复运行安全（幂等，最终状态一致）。
 *
 * 用法：
 *   npx tsx scripts/import-gaokao-math-2016-2026.ts --dry-run
 *   npx tsx scripts/import-gaokao-math-2016-2026.ts --dry-run --report qa/xxx.md
 *   npx tsx scripts/import-gaokao-math-2016-2026.ts --apply --only 2025北京高考真题数学
 *   npx tsx scripts/import-gaokao-math-2016-2026.ts --apply --report qa/apply.json
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient, Prisma } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const SOURCE_ROOT = "/home/gxwtf/jingshibang/output_json_math_v2_gaokao_math_2016_2026";
const JSON_DIR = path.join(SOURCE_ROOT, "真题", "数学");
const MD_ROOT = "/home/gxwtf/jingshibang/output_docx_to_md";
const TYPE = "真题";
const SUBJECT = "数学";
const EXPECTED_TOTAL_PAPERS = 15;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith("--")) return undefined;
  return v;
}
const hasFlag = (name: string) => process.argv.includes(`--${name}`);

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
  /** null = 非选择题（DB 不写 options）；数组 = 选择题 options */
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

interface Target {
  file: string;
  stem: string;
}

interface DbPaperState {
  id: string;
  paper: any;
  paperItems: any[];
  groups: { group: any; questions: any[] }[];
  tsubs: any[];
  gsubs: any[];
  qsubs: any[];
}

interface EntryReport {
  title: string;
  file: string;
  action: string;
  existed: boolean;
  oldPaperId?: string;
  paperId?: string;
  groups?: number;
  questions?: number;
  sections?: number;
  totalScore?: number | null;
  scoreSum?: number;
  imagesRefs?: number;
  imagesCopied?: number;
  imagesMissing?: string[];
  submissionsBefore?: { tsub: number; gsub: number; qsub: number };
  error?: string;
  notes?: string[];
  structureChecks?: string[];
}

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

function expectedShape(title: string): {
  sections: number;
  questions: number;
  choice: number;
  fill: number;
  solve: number;
} {
  if (title.includes("（文）") || title.includes("（理）")) {
    return { sections: 8, questions: 20, choice: 8, fill: 6, solve: 6 };
  }
  return { sections: 8, questions: 21, choice: 10, fill: 5, solve: 6 };
}

function buildDesired(
  raw: RawPaper,
  target: Target,
): { desired: DesiredPaper; ctx: ImageContext; errors: string[]; checks: string[] } {
  const errors: string[] = [];
  const checks: string[] = [];
  const p = raw.paper || {};
  const title = String(p.title || target.stem).trim();
  if (!title) throw new Error("paper.title 为空");
  if (title !== target.stem) errors.push(`paper.title（${title}）与文件名（${target.stem}）不一致`);
  const subject = String(p.subject || "").trim();
  if (subject !== SUBJECT) errors.push(`subject=${subject || "(空)"}，应为数学`);
  const source = String(p.source || title);
  const grade = String(p.grade || "高三");
  const year = p.year === undefined || p.year === null ? null : Number(p.year);
  const totalScore = p.totalScore === undefined || p.totalScore === null ? null : Number(p.totalScore);
  const duration = p.duration === undefined || p.duration === null ? null : Number(p.duration);
  const baseTags = uniq(Array.isArray(p.tags) ? p.tags.map((t) => String(t)) : []);
  const paperTags = uniq([...baseTags, SUBJECT]);
  const rawSections = raw.sections;
  if (!Array.isArray(rawSections) || rawSections.length === 0) {
    errors.push("sections 为空");
    throw new Error("sections 为空");
  }
  const expected = expectedShape(title);
  if (rawSections.length !== expected.sections) {
    errors.push(`sections 数 ${rawSections.length} != ${expected.sections}`);
  }
  if (totalScore !== 150) errors.push(`totalScore=${String(totalScore)} != 150`);
  if (duration !== 120) errors.push(`duration=${String(duration)} != 120`);
  const titleYearMatch = title.match(/^(20\d{2})北京高考真题数学/);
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
    const category = String(sec.category || "").trim();
    if (!category) errors.push(`section「${secName}」缺少 category`);
    const label = labels[si] || String(si + 1);
    const questionType = String(sec.questionType || "").trim();
    if (!questionType) errors.push(`section「${label}」缺少 questionType`);
    const isChoice = sec.type === "选择题";
    if (isChoice) choiceCount += sec.questions.length;
    else if (sec.type === "填空题") fillCount += sec.questions.length;
    else if (sec.type === "解答题") solveCount += sec.questions.length;
    else errors.push(`section「${label}」未知 type=${String(sec.type)}`);

    const groupContent = isChoice ? "" : rewriteText(rawGroupContent, ctx);
    if (isChoice && rawGroupContent.trim()) {
      // 选择题 section 若有组材料，仍按规范写入改写后的 content
      errors.push(`选择题 section「${label}」存在非空 content，需确认是否应保留`);
    }
    const groupTags = uniq([...baseTags, category]);
    const questions: DesiredQuestion[] = [];
    let qsum = 0;
    for (let qi = 0; qi < sec.questions.length; qi++) {
      const q = sec.questions[qi] || {};
      const qType = String(q.questionType || "").trim();
      if (!qType) errors.push(`「${label}」第 ${qi + 1} 题缺少 questionType`);
      const content = rewriteText(String(q.content ?? ""), ctx);
      if (!content.trim()) errors.push(`「${label}」第 ${qi + 1} 题 content 为空`);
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
          if (new Set(options.map((o) => o.id)).size !== options.length) {
            errors.push(`「${label}」第 ${qi + 1} 题选项 id 重复`);
          }
        }
      } else if (rawOpts.length) {
        // 非选择题不写 options，但仍校验/改写标签中的图片引用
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
  if (qCount !== expected.questions) errors.push(`题目数 ${qCount} != ${expected.questions}`);
  if (choiceCount !== expected.choice) errors.push(`选择题数 ${choiceCount} != ${expected.choice}`);
  if (fillCount !== expected.fill) errors.push(`填空题数 ${fillCount} != ${expected.fill}`);
  if (solveCount !== expected.solve) errors.push(`解答题数 ${solveCount} != ${expected.solve}`);
  if (Math.abs(paperSum - 150) > 0.01) errors.push(`题组小计合计 ${paperSum} != 150`);
  if (totalScore !== null && Math.abs(paperSum - totalScore) > 0.01) {
    errors.push(`卷面总分 ${totalScore} vs 题组合计 ${paperSum}`);
  }
  checks.push(
    `sections=${rawSections.length}`,
    `questions=${qCount}（选择 ${choiceCount}/填空 ${fillCount}/解答 ${solveCount}）`,
    `scoreSum=${paperSum}，totalScore=${String(totalScore)}，duration=${String(duration)}`,
  );
  const description = `${source}（${subject} · ${rawSections.map((s) => String(s?.category || "").trim()).join("+")}）`;
  const desired: DesiredPaper = {
    title,
    description,
    subject,
    source,
    grade,
    year,
    totalScore,
    duration,
    tags: paperTags,
    groups,
  };
  return { desired, ctx, errors, checks };
}

function imageMaterialize(
  ctx: ImageContext,
  apply: boolean,
): { ok: boolean; copied: number; verified: number; missing: string[] } {
  const refs = Array.from(ctx.refs).sort();
  const missing: string[] = [];
  for (const rel of refs) if (!sourceImageExists(ctx, rel)) missing.push(rel);
  const allMissing = Array.from(new Set([...ctx.missing, ...missing])).sort();
  if (allMissing.length) return { ok: false, copied: 0, verified: 0, missing: allMissing };
  if (!apply) return { ok: true, copied: 0, verified: 0, missing: [] };
  let copied = 0;
  let verified = 0;
  for (const rel of refs) {
    const src = path.join(ctx.sourceImagesDir, rel);
    const dst = path.join(ctx.targetImagesDir, rel);
    let needCopy = true;
    try {
      const ss = fs.statSync(src);
      const ds = fs.statSync(dst);
      if (ss.size === ds.size && fs.readFileSync(src).equals(fs.readFileSync(dst))) needCopy = false;
    } catch {
      needCopy = true;
    }
    if (needCopy) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copied++;
    }
    const ss = fs.statSync(src);
    const ds = fs.statSync(dst);
    if (!ds.isFile() || ds.size <= 0 || ds.size !== ss.size) {
      throw new Error(`图片拷贝校验失败：${dst}`);
    }
    verified++;
  }
  return { ok: true, copied, verified, missing: [] };
}

async function loadDbState(title: string): Promise<{ matches: DbPaperState[] }> {
  const papers = await prisma.testPaper.findMany({
    where: { subject: SUBJECT, title },
    include: { paperItems: { orderBy: { orderIndex: "asc" } } },
  });
  const matches: DbPaperState[] = [];
  for (const paper of papers) {
    const groupItemRefs = paper.paperItems.filter((pi) => pi.itemType === "questionGroup");
    const groupIds = groupItemRefs.map((pi) => pi.itemId);
    const groupList = groupIds.length
      ? await prisma.questionGroup.findMany({
          where: { id: { in: groupIds } },
          include: { groupItems: { orderBy: { orderIndex: "asc" }, include: { question: true } } },
        })
      : [];
    const groupById = new Map(groupList.map((g) => [g.id, g]));
    const ordered: { group: any; questions: any[] }[] = [];
    for (const pi of groupItemRefs) {
      const g = groupById.get(pi.itemId);
      if (g) ordered.push({ group: g, questions: g.groupItems.map((gi) => gi.question) });
    }
    const tsubs = await prisma.testPaperSubmission.findMany({ where: { testPaperId: paper.id } });
    const tsubIds = tsubs.map((t) => t.id);
    const allGroupIds = ordered.map((x) => x.group.id);
    const gsubWhere: any[] = [];
    if (allGroupIds.length) gsubWhere.push({ questionGroupId: { in: allGroupIds } });
    if (tsubIds.length) gsubWhere.push({ testSubmissionId: { in: tsubIds } });
    const gsubs = gsubWhere.length
      ? await prisma.questionGroupSubmission.findMany({ where: { OR: gsubWhere } })
      : [];
    const gsubIds = gsubs.map((g) => g.id);
    const qids = Array.from(new Set(ordered.flatMap((x) => x.questions.map((q) => q.id))));
    const qsubWhere: any[] = [];
    if (qids.length) qsubWhere.push({ questionId: { in: qids } });
    if (gsubIds.length) qsubWhere.push({ groupSubmissionId: { in: gsubIds } });
    const qsubs = qsubWhere.length
      ? await prisma.questionSubmission.findMany({ where: { OR: qsubWhere } })
      : [];
    matches.push({
      id: paper.id,
      paper,
      paperItems: paper.paperItems,
      groups: ordered,
      tsubs,
      gsubs,
      qsubs,
    });
  }
  return { matches };
}

async function createPaperTx(tx: any, desired: DesiredPaper) {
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
  const created: { gid: string; qids: string[] }[] = [];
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
    const rec = { gid: group.id, qids: [] as string[] };
    created.push(rec);
    for (let qi = 0; qi < g.questions.length; qi++) {
      const q = g.questions[qi];
      const data: Record<string, any> = {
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
      rec.qids.push(cq.id);
      await tx.groupItem.create({
        data: { groupId: group.id, questionId: cq.id, orderIndex: qi },
      });
    }
  }
  return { paperId: paper.id as string, created };
}

/** 安全删除旧卷：仅删本卷关联数据；题组/题目若被其它试卷/题组引用则保留 */
async function deletePaperTx(tx: any, state: DbPaperState) {
  const paperId = state.id;
  const groupIds = state.groups.map((g) => g.group.id);
  // 事务内再次核对作答，防止竞态
  const tsubCount = await tx.testPaperSubmission.count({ where: { testPaperId: paperId } });
  const tsubIds = state.tsubs.map((t) => t.id);
  const gsubWhere: any[] = [];
  if (groupIds.length) gsubWhere.push({ questionGroupId: { in: groupIds } });
  if (tsubIds.length) gsubWhere.push({ testSubmissionId: { in: tsubIds } });
  const gsubCount = gsubWhere.length ? await tx.questionGroupSubmission.count({ where: { OR: gsubWhere } }) : 0;
  const qids = Array.from(new Set(state.groups.flatMap((g) => g.questions.map((q) => q.id))));
  const gsubIds = state.gsubs.map((g) => g.id);
  const qsubWhere: any[] = [];
  if (qids.length) qsubWhere.push({ questionId: { in: qids } });
  if (gsubIds.length) qsubWhere.push({ groupSubmissionId: { in: gsubIds } });
  const qsubCount = qsubWhere.length ? await tx.questionSubmission.count({ where: { OR: qsubWhere } }) : 0;
  if (tsubCount > 0 || gsubCount > 0 || qsubCount > 0) {
    throw new Error(`卷已有作答（tsub=${tsubCount}, gsub=${gsubCount}, qsub=${qsubCount}），中止删除`);
  }

  // 被其它试卷引用的题组不删，避免破坏其它试卷
  const otherGroupRefs = groupIds.length
    ? await tx.paperItem.findMany({
        where: { itemId: { in: groupIds }, paperId: { not: paperId } },
        select: { itemId: true },
      })
    : [];
  const sharedGroupIds = new Set(otherGroupRefs.map((r: any) => r.itemId));
  const ownedGroupIds = groupIds.filter((id) => !sharedGroupIds.has(id));
  const ownedGroupSet = new Set(ownedGroupIds);
  const ownedQids = Array.from(
    new Set(
      state.groups
        .filter((g) => ownedGroupSet.has(g.group.id))
        .flatMap((g) => g.questions.map((q) => q.id)),
    ),
  );

  if (ownedGroupIds.length) {
    await tx.groupItem.deleteMany({ where: { groupId: { in: ownedGroupIds } } });
  }
  await tx.paperItem.deleteMany({ where: { paperId } });
  if (ownedGroupIds.length) {
    await tx.questionGroup.deleteMany({ where: { id: { in: ownedGroupIds } } });
  }
  if (ownedQids.length) {
    const remaining = await tx.groupItem.findMany({
      where: { questionId: { in: ownedQids } },
      select: { questionId: true },
    });
    const stillUsed = new Set(remaining.map((r: any) => r.questionId));
    const toDelete = ownedQids.filter((id) => !stillUsed.has(id));
    if (toDelete.length) await tx.question.deleteMany({ where: { id: { in: toDelete } } });
  }
  await tx.testPaper.delete({ where: { id: paperId } });
}

function countSubs(state: DbPaperState | undefined) {
  return state
    ? { tsub: state.tsubs.length, gsub: state.gsubs.length, qsub: state.qsubs.length }
    : { tsub: 0, gsub: 0, qsub: 0 };
}

function mdReport(report: any): string {
  const lines: string[] = [];
  lines.push(`# 2016–2026 北京高考数学真题导入报告（${report.mode}）`, "");
  lines.push(`- 生成时间：${report.finishedAt}`);
  lines.push(`- 脚本：scripts/import-gaokao-math-2016-2026.ts`);
  lines.push(`- 数据源：\`${report.sourceRoot}\``);
  lines.push(`- 模式：${report.mode}`);
  lines.push(
    `- 参数：--only=${report.args.only || "无"}，--limit=${report.args.limit || 0}，--report=${report.args.report || "无"}`,
  );
  lines.push(
    `- 目标：共 ${report.targets.total} 套，本次选中 ${report.targets.selected} 套；发现 JSON ${report.targets.files} 个`,
  );
  lines.push(
    `- 导入前全库计数：TestPaper ${report.preTotalCounts.testPaper} / Question ${report.preTotalCounts.question} / QuestionGroup ${report.preTotalCounts.questionGroup}；提交 tsub ${report.preTotalCounts.tsub} / gsub ${report.preTotalCounts.gsub} / qsub ${report.preTotalCounts.qsub}`,
  );
  lines.push("");
  lines.push("## 汇总", "");
  lines.push("| 项目 | 数量 |");
  lines.push("| --- | --- |");
  lines.push(`| 新建 | ${report.summary.create} |`);
  lines.push(`| 重建（无作答） | ${report.summary.rebuildNoSubs} |`);
  lines.push(`| 中止（有作答） | ${report.summary.abortSubs} |`);
  lines.push(`| 失败（缺图/结构异常等） | ${report.summary.fail} |`);
  lines.push(`| 图片引用校验缺失 | ${report.imageValidation.missing} |`);
  lines.push(`| 图片实际复制 | ${report.imageValidation.copied} |`);
  lines.push(`| 结构检查问题 | ${report.structureErrors} |`);
  lines.push("");
  lines.push("## 各卷明细", "");
  lines.push(
    "| 卷名 | 动作 | 已有 | 题组 | 题目 | 图片引用 | 图片缺失 | 结构检查 | 作答(前) | paperId | 备注 |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const e of report.entries) {
    const subs = e.submissionsBefore ? `${e.submissionsBefore.tsub}/${e.submissionsBefore.gsub}/${e.submissionsBefore.qsub}` : "-";
    const note = [e.error, ...(e.notes || []), ...(e.structureChecks || [])].filter(Boolean).join("；").replace(/\|/g, "/");
    lines.push(
      `| ${e.title} | ${e.action} | ${e.existed ? "是" : "否"} | ${e.groups ?? "-"} | ${e.questions ?? "-"} | ${e.imagesRefs ?? "-"} | ${(e.imagesMissing || []).length} | ${e.structureChecks && e.structureChecks.length ? "通过" : "-"} | ${subs} | ${e.paperId || e.oldPaperId || "-"} | ${note} |`,
    );
  }
  lines.push("");
  lines.push("## 失败清单", "");
  const failed = report.entries.filter((e: any) => e.action === "fail" || e.action === "abort-subs");
  if (!failed.length) lines.push("（无）");
  else {
    lines.push("| 卷名 | 动作 | 原因 |");
    lines.push("| --- | --- | --- |");
    for (const e of failed) lines.push(`| ${e.title} | ${e.action} | ${(e.error || "").replace(/\|/g, "/")} |`);
  }
  lines.push("");
  return lines.join("\n") + "\n";
}

async function main() {
  const startedAt = new Date().toISOString();
  const applyFlag = hasFlag("apply");
  const dryFlag = hasFlag("dry-run");
  if (applyFlag && dryFlag) throw new Error("--apply 与 --dry-run 不能同时指定");
  const apply = applyFlag;
  const mode = apply ? "apply（已写库/拷图）" : "dry-run（只读不写）";
  const only = arg("only");
  const limitRaw = arg("limit");
  const limit = limitRaw === undefined ? 0 : Number(limitRaw);
  if (!Number.isInteger(limit) || limit < 0) throw new Error(`--limit 非法：${limitRaw}`);
  const reportPath = arg("report");
  if (!apply && !dryFlag) console.log("⚠ 未指定 --apply，默认按 dry-run 处理（不写库、不拷图）");

  if (!fs.existsSync(JSON_DIR)) throw new Error(`JSON 目录不存在：${JSON_DIR}`);
  const files = fs
    .readdirSync(JSON_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort((a, b) => a.localeCompare(b, "zh-Hans-CN"));
  const allTargets: Target[] = files.map((f) => ({ file: path.join(JSON_DIR, f), stem: path.basename(f, ".json") }));
  if (allTargets.length !== EXPECTED_TOTAL_PAPERS) {
    console.warn(`⚠ JSON 文件数 ${allTargets.length} != 预期 ${EXPECTED_TOTAL_PAPERS}`);
  }

  const preTotalCounts = {
    testPaper: await prisma.testPaper.count(),
    question: await prisma.question.count(),
    questionGroup: await prisma.questionGroup.count(),
    tsub: await prisma.testPaperSubmission.count(),
    gsub: await prisma.questionGroupSubmission.count(),
    qsub: await prisma.questionSubmission.count(),
  };

  let targets = allTargets;
  if (only) targets = targets.filter((t) => path.basename(t.file, ".json").includes(only));
  if (limit > 0) targets = targets.slice(0, limit);

  const entries: EntryReport[] = [];
  console.log(
    `${mode}｜JSON ${allTargets.length} 套，本次选中 ${targets.length} 套（--only=${only || "无"}，--limit=${limit}）`,
  );

  for (const target of targets) {
    const entry: EntryReport = {
      title: target.stem,
      file: target.file,
      action: "planned",
      existed: false,
    };
    try {
      const raw = JSON.parse(fs.readFileSync(target.file, "utf-8")) as RawPaper;
      const { desired, ctx, errors, checks } = buildDesired(raw, target);
      entry.title = desired.title;
      entry.groups = desired.groups.length;
      entry.questions = desired.groups.reduce((n, g) => n + g.questions.length, 0);
      entry.sections = desired.groups.length;
      entry.totalScore = desired.totalScore;
      entry.scoreSum = desired.groups.reduce((n, g) => n + g.score, 0);
      entry.imagesRefs = ctx.refs.size;
      entry.imagesMissing = Array.from(ctx.missing).sort();
      if (!errors.length) entry.structureChecks = checks;
      entry.notes = [];

      if (errors.length) {
        entry.action = "fail";
        entry.error = `结构异常：${errors.join("；")}`;
        entries.push(entry);
        console.log(`  ✗ 结构异常 ${desired.title}：${errors.slice(0, 3).join("；")}`);
        continue;
      }

      const img = imageMaterialize(ctx, apply);
      entry.imagesCopied = img.copied;
      entry.imagesMissing = img.missing;
      if (!img.ok || img.missing.length) {
        entry.action = "fail";
        entry.error = `图片引用源缺失 ${img.missing.length} 张：${img.missing.slice(0, 5).join(", ")}`;
        entries.push(entry);
        console.log(`  ✗ 图片缺失 ${desired.title}：${entry.error}`);
        continue;
      }
      if (apply) {
        entry.notes!.push(`图片校验通过 ${img.verified}/${ctx.refs.size}，实际复制 ${img.copied}`);
      }

      const { matches } = await loadDbState(desired.title);
      entry.existed = matches.length > 0;
      if (matches.length > 1) {
        entry.action = "fail";
        entry.error = `DB 中同 title+subject 有 ${matches.length} 条，需人工处理`;
        entries.push(entry);
        console.log(`  ✗ ${desired.title}：${entry.error}`);
        continue;
      }
      const state = matches[0];
      if (!state) {
        entry.action = "create";
        if (apply) {
          const r = await prisma.$transaction((tx) => createPaperTx(tx, desired), {
            timeout: 120000,
            maxWait: 10000,
          });
          entry.paperId = r.paperId;
          entry.notes!.push("事务内新建完成");
        }
        entries.push(entry);
        console.log(
          `  ${apply ? "✓ 新建" : "[dry-run] 新建"} ${desired.title}：${entry.groups} 组 / ${entry.questions} 题 / 图片 ${entry.imagesRefs}`,
        );
        continue;
      }

      entry.oldPaperId = state.id;
      const before = countSubs(state);
      entry.submissionsBefore = before;
      const beforeTotal = before.tsub + before.gsub + before.qsub;
      if (beforeTotal > 0) {
        entry.action = "abort-subs";
        entry.error = `已有作答（试卷 ${before.tsub} / 题组 ${before.gsub} / 小题 ${before.qsub}），中止该卷不删除`;
        entries.push(entry);
        console.log(`  ⛔ ${desired.title}：${entry.error}`);
        continue;
      }

      entry.action = "rebuild-no-subs";
      if (apply) {
        const r = await prisma.$transaction(
          async (tx) => {
            await deletePaperTx(tx, state);
            return createPaperTx(tx, desired);
          },
          { timeout: 120000, maxWait: 10000 },
        );
        entry.paperId = r.paperId;
        entry.notes!.push("事务内安全删除旧卷并重建完成");
      }
      entries.push(entry);
      console.log(
        `  ${apply ? "✓ 重建" : "[dry-run] 重建"} ${desired.title}：${entry.groups} 组 / ${entry.questions} 题 / 作答 ${before.tsub}/${before.gsub}/${before.qsub}`,
      );
    } catch (e) {
      entry.action = "fail";
      entry.error = String((e as Error)?.message || e).slice(0, 500);
      entries.push(entry);
      console.error(`  ✗ ${entry.title}：${entry.error}`);
    }
  }

  const summary = {
    create: entries.filter((e) => e.action === "create").length,
    rebuildNoSubs: entries.filter((e) => e.action === "rebuild-no-subs").length,
    abortSubs: entries.filter((e) => e.action === "abort-subs").length,
    fail: entries.filter((e) => e.action === "fail").length,
  };
  const missingImages = entries.reduce((n, e) => n + (e.imagesMissing?.length || 0), 0);
  const copiedImages = entries.reduce((n, e) => n + (e.imagesCopied || 0), 0);
  const structureErrors = entries.filter((e) => e.action === "fail" && (e.error || "").includes("结构")).length;
  const report = {
    mode: apply ? "apply" : "dry-run",
    startedAt,
    finishedAt: new Date().toISOString(),
    sourceRoot: SOURCE_ROOT,
    args: { only: only || null, limit, report: reportPath || null },
    targets: { total: allTargets.length, selected: targets.length, files: files.length },
    preTotalCounts,
    imageValidation: { missing: missingImages, copied: copiedImages },
    structureErrors,
    summary,
    entries,
  };

  console.log("\n================ 汇总 ================");
  console.log(`JSON 文件 ${files.length} 个；目标 ${allTargets.length} 套，本次选中 ${targets.length} 套`);
  console.log(`新建 ${summary.create} / 重建(无作答) ${summary.rebuildNoSubs} / 中止(有作答) ${summary.abortSubs} / 失败 ${summary.fail}`);
  console.log(`图片引用校验缺失 ${missingImages}；实际复制 ${copiedImages}`);
  console.log(`导入前全库：TestPaper ${preTotalCounts.testPaper} / Question ${preTotalCounts.question} / QuestionGroup ${preTotalCounts.questionGroup}；提交 ${preTotalCounts.tsub}/${preTotalCounts.gsub}/${preTotalCounts.qsub}`);

  if (reportPath) {
    const out = path.resolve(reportPath);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    if (out.endsWith(".md")) fs.writeFileSync(out, mdReport(report), "utf-8");
    else fs.writeFileSync(out, JSON.stringify(report, null, 2) + "\n", "utf-8");
    console.log(`报告已写入：${out}`);
  }
  await prisma.$disconnect();
  await pool.end();
}

main().catch(async (e) => {
  console.error(e);
  try {
    await prisma.$disconnect();
    await pool.end();
  } catch {}
  process.exit(1);
});
