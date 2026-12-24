/**
 * 数学 / 物理「人工审核 2026 + 自动解析 2021–2025 通过质量门」整套入库与同步
 *
 * 数据源（只读）：
 *   - 2026 人工审核版：/home/gxwtf/jingshibang/output_json_math_v2_figv3/{type}/{subject}/{title}.json
 *   - 2021–2025 自动通过版：/home/gxwtf/jingshibang_auto_2021_2025/{type}/{subject}/{title}.json
 *     仅取 batch-2021-2025-status.json 中 status=ok 的卷（数学 147 / 物理 93，共 240）
 *
 * 图片：
 *   源图在各自 root 的 images/ 下；拷贝到
 *   /home/gxwtf/jingshibang/output_docx_to_md/<type>/<subject>/<title>/images/<filename>
 *   并把 JSON 里的 `images/<filename>` 改写为 /exam-images/... URL（空格/%20、ASCII 括号/%28 %29）。
 *   解析 markdown 图片目标时用括号配平，支持文件名里带嵌套括号；另修复源 JSON 里两处已被旧管线截断的
 *   孤立图片片段（见 repairOrphanImageFragments）。
 *
 * 安全口径：
 *   - 默认 dry-run（不写库、不拷图）；--apply 才写库。
 *   - 已有的目标卷按 title+subject 匹配，必须恰好 1 条；结构一致则原地更新，ID 与作答全部保留；
 *     结构不一致且无作答则事务内重建；有作答则按题组/题目内容映射重建并重挂作答（映射不上则跳过需人工）。
 *   - 图片先校验，任何引用源缺失 / 结构空则跳过并记失败。
 *   - 不删除 output_docx_to_md 旧图片，不修改源 JSON，不写无关表。
 *
 * 用法：
 *   npx tsx scripts/import-math-physics-v2.ts --dry-run
 *   npx tsx scripts/import-math-physics-v2.ts --apply --report qa/import.json
 *   npx tsx scripts/import-math-physics-v2.ts --apply --only 2021北京东城高三一模数学
 *   npx tsx scripts/import-math-physics-v2.ts --dry-run --only 2026 --limit 5 --report /tmp/r.md
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient, Prisma } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const HUMAN_ROOT = "/home/gxwtf/jingshibang/output_json_math_v2_figv3";
const AUTO_ROOT = "/home/gxwtf/jingshibang_auto_2021_2025";
const AUTO_STATUS_FILE = path.join(AUTO_ROOT, "batch-2021-2025-status.json");
const MD_ROOT = "/home/gxwtf/jingshibang/output_docx_to_md";
const TYPES = ["一模", "二模", "上期末", "上期中", "真题"];
const SUBJECTS = ["数学", "物理"];
const BACKUP_DIR = "/home/gxwtf/jingshibang/_backup_import_math_physics_20261224";

function arg(name: string, def?: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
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

interface Target {
  sourceKind: "human" | "auto";
  root: string;
  type: string;
  subject: string;
  title: string;
  rel: string;
  file: string;
}

interface ImageContext {
  root: string;
  type: string;
  subject: string;
  title: string;
  sourceImagesDir: string;
  targetImagesDir: string;
  refs: Set<string>;
  missing: Set<string>;
  repairs: string[];
}

interface DesiredQuestion {
  questionType: string;
  content: string;
  /** null = 非选择题（不写 options）；[] = 选择题但 JSON 没给选项 */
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

interface DbPaperState {
  id: string;
  paper: any;
  paperItems: any[];
  groups: { group: any; questions: any[] }[];
  tsubs: any[];
  gsubs: any[];
  qsubs: any[];
}

interface RemapPlan {
  gmap: Map<string, number>;
  qmap: Map<string, { gi: number; qi: number }>;
  oldOptionsByNew: Map<string, any>;
}

interface EntryReport {
  sourceKind: string;
  type: string;
  subject: string;
  title: string;
  file: string;
  imageDir: string;
  existed: boolean;
  action: string;
  status: string;
  paperId?: string;
  oldPaperId?: string;
  groups: number;
  questions: number;
  imagesRefs: number;
  imagesCopied: number;
  imagesMissing: string[];
  warnings: string[];
  repairs: string[];
  error?: string;
  changedFields?: Record<string, number>;
  submissionsBefore?: { tsub: number; gsub: number; qsub: number };
  submissionsAfter?: { tsub: number; gsub: number; qsub: number };
  restored?: { tsub: number; gsub: number; qsub: number };
  notes?: string[];
}

const uniq = (arr: unknown[]): string[] =>
  Array.from(new Set(arr.filter((x): x is string => typeof x === "string" && x.length > 0)));

const round2 = (n: number) => Math.round(n * 100) / 100;

function paperFilesIn(root: string, type: string, subject: string): string[] {
  const dir = path.join(root, type, subject);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.endsWith(".fidelity.json") && !f.endsWith(".source.json") && !f.endsWith(".error.json"))
    .sort()
    .map((f) => path.join(dir, f));
}

function discoverTargets(): { targets: Target[]; blocked: any[] } {
  const targets: Target[] = [];
  for (const type of TYPES) {
    for (const subject of SUBJECTS) {
      for (const file of paperFilesIn(HUMAN_ROOT, type, subject)) {
        const title = path.basename(file, ".json");
        targets.push({
          sourceKind: "human",
          root: HUMAN_ROOT,
          type,
          subject,
          title,
          rel: `${type}/${subject}/${title}`,
          file,
        });
      }
    }
  }
  const status = JSON.parse(fs.readFileSync(AUTO_STATUS_FILE, "utf-8")) as {
    papers: Record<string, any>;
  };
  const blocked: any[] = [];
  const autoEntries = Object.entries(status.papers).sort(([a], [b]) => a.localeCompare(b));
  for (const [rel, info] of autoEntries) {
    if (info?.status !== "ok") {
      blocked.push({ rel, ...info });
      continue;
    }
    const type = String(info.type || rel.split("/")[0]);
    const subject = String(info.subject || rel.split("/")[1]);
    if (!SUBJECTS.includes(subject)) continue;
    const title = String(info.title || rel.split("/")[2]);
    const file = path.join(AUTO_ROOT, type, subject, `${title}.json`);
    if (!fs.existsSync(file)) {
      blocked.push({ rel, ...info, missingFile: file });
      continue;
    }
    targets.push({ sourceKind: "auto", root: AUTO_ROOT, type, subject, title, rel, file });
  }
  return { targets, blocked };
}

function sourceImageExists(ctx: ImageContext, rel: string): boolean {
  if (!rel || rel.startsWith("/") || rel.includes("..") || rel.includes("\\")) return false;
  try {
    return fs.statSync(path.join(ctx.sourceImagesDir, rel)).isFile();
  } catch {
    return false;
  }
}

function encodeExamUrlPath(raw: string): string {
  return raw.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
}

function examUrl(ctx: ImageContext, rel: string): string {
  const raw = `/exam-images/${ctx.type}/${ctx.subject}/${ctx.title}/images/${rel}`;
  return encodeExamUrlPath(raw);
}

function envDestPath(ctx: ImageContext, rel: string): string {
  return path.join(ctx.targetImagesDir, rel);
}

/**
 * 修复源 JSON 中已被旧管线截断的孤立图片片段：
 *   2022北京顺义高三一模物理(第二次统练) 里有
 *   `\n\n_v3_p4_P4F2.svg)` / `\n\n_v3_p5_P5F3.png)`（文件名前缀在 (第二次统练) 的 ) 处被截掉了）。
 * 只在对应源文件确实存在时才修，源 JSON 不改，只改写入库的内容。
 */
function repairOrphanImageFragments(text: string, ctx: ImageContext): string {
  if (!text || !text.includes("_")) return text;
  return text.replace(
    /(^|\n)(_[^\n)]+\.(?:png|jpe?g|gif|webp|svg))\)(?=\s*(?:\n|$))/gi,
    (whole, prefix: string, frag: string) => {
      const full = `${ctx.title}${frag}`;
      if (!sourceImageExists(ctx, full)) return whole;
      if (!ctx.repairs.includes(full)) ctx.repairs.push(full);
      return `${prefix}![](images/${full})`;
    },
  );
}

function rewriteText(raw: string, ctx: ImageContext): string {
  if (!raw) return "";
  let text = repairOrphanImageFragments(raw, ctx);
  if (!text.includes("](")) return text;
  let out = "";
  let i = 0;
  while (true) {
    const k = text.indexOf("![", i);
    if (k < 0) {
      out += text.slice(i);
      break;
    }
    const m = text.indexOf("](", k + 2);
    if (m < 0) {
      out += text.slice(i);
      break;
    }
    let j = m + 2;
    let depth = 0;
    let end = -1;
    while (j < text.length) {
      const ch = text[j];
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
      out += text.slice(i, m + 2);
      i = m + 2;
      continue;
    }
    out += text.slice(i, m + 2);
    const dest = text.slice(m + 2, end);
    if (dest.startsWith("images/") || dest.startsWith("./images/")) {
      const rel = (dest.startsWith("./images/") ? dest.slice(9) : dest.slice(7)).trim();
      ctx.refs.add(rel);
      if (!sourceImageExists(ctx, rel)) ctx.missing.add(rel);
      out += examUrl(ctx, rel);
    } else if (dest.startsWith("/exam-images/")) {
      out += encodeExamUrlPath(dest);
    } else {
      out += dest;
    }
    // 括号配平解析到的 `end` 是图片目标外层的右括号，替换目标后要把它补回去
    out += ")";
    i = end + 1;
  }
  return out;
}

function stripMarkdownImages(text: string): string {
  let out = "";
  let i = 0;
  while (true) {
    const k = text.indexOf("![", i);
    if (k < 0) {
      out += text.slice(i);
      break;
    }
    const m = text.indexOf("](", k + 2);
    if (m < 0) {
      out += text.slice(i);
      break;
    }
    let j = m + 2;
    let depth = 0;
    let end = -1;
    while (j < text.length) {
      const ch = text[j];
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
      out += text.slice(i, m + 2);
      i = m + 2;
      continue;
    }
    out += text.slice(i, k);
    i = end + 1;
  }
  return out;
}

function normText(text: string): string {
  return stripMarkdownImages(text || "").replace(/\s+/g, "");
}

function groupLabelOf(section: RawSection): string {
  const t = (section.title || "").trim();
  const m = t.match(/第\s*(\d+)\s*题/);
  if (m) return `第${m[1]}题`;
  return (section.category || t || section.questionType || "").trim();
}

function buildDesired(raw: RawPaper, target: Target, fallbackTitle: string): { desired: DesiredPaper; ctx: ImageContext; warnings: string[] } {
  const p = raw.paper || {};
  const title = String(p.title || fallbackTitle).trim() || fallbackTitle;
  const subject = String(p.subject || target.subject).trim();
  if (!SUBJECTS.includes(subject)) throw new Error(`不支持的学科：${subject}`);
  if (!Array.isArray(raw.sections) || raw.sections.length === 0) throw new Error("sections 为空");
  const source = String(p.source || title);
  const grade = String(p.grade || "高三");
  const year = p.year === undefined || p.year === null ? null : Number(p.year);
  const totalScore = p.totalScore === undefined || p.totalScore === null ? null : Number(p.totalScore);
  const duration = p.duration === undefined || p.duration === null ? null : Number(p.duration);
  const paperTags = uniq(Array.isArray(p.tags) ? p.tags : []);
  const ctx: ImageContext = {
    root: target.root,
    type: target.type,
    subject,
    title,
    sourceImagesDir: path.join(target.root, "images"),
    targetImagesDir: path.join(MD_ROOT, target.type, subject, title, "images"),
    refs: new Set(),
    missing: new Set(),
    repairs: [],
  };
  const warnings: string[] = [];
  const sections = raw.sections;
  const labels = sections.map(groupLabelOf);
  if (new Set(labels).size !== labels.length) warnings.push(`题组标签重复：${labels.join("、")}`);

  let paperSum = 0;
  const groups: DesiredGroup[] = [];
  for (let si = 0; si < sections.length; si++) {
    const sec = sections[si];
    if (!sec || typeof sec !== "object") throw new Error(`第 ${si + 1} 个 section 非法`);
    if (!Array.isArray(sec.questions) || sec.questions.length === 0) {
      throw new Error(`section「${sec.title || sec.category || si + 1}」questions 为空`);
    }
    const rawGroupContent = sec.content || "";
    const rawAllContent = [rawGroupContent, ...sec.questions.map((q) => q?.content || "")].join("").trim();
    if (!rawAllContent) throw new Error(`section「${sec.title || sec.category || si + 1}」内容为空`);
    const isChoice = sec.type === "选择题";
    const groupContent = isChoice ? "" : rewriteText(rawGroupContent, ctx);
    const category = String(sec.category || "").trim();
    const groupTags = uniq([...paperTags, category]);
    const label = labels[si] || `${si + 1}`;
    const questionType = String(sec.questionType || "").trim();
    if (!questionType) throw new Error(`section「${label}」缺少 questionType`);
    const questions: DesiredQuestion[] = [];
    let qsum = 0;
    for (let qi = 0; qi < sec.questions.length; qi++) {
      const q = sec.questions[qi] || {};
      const qType = String(q.questionType || "").trim();
      if (!qType) warnings.push(`「${label}」第 ${qi + 1} 题缺少 questionType`);
      const content = rewriteText(q.content || "", ctx);
      let options: OptionJson[] | null = null;
      const rawOpts = Array.isArray(q.options) ? q.options : [];
      if (isChoice) {
        options = rawOpts.map((o) => ({
          id: String(o?.id ?? ""),
          label: rewriteText(String(o?.label ?? ""), ctx),
        }));
        if (options.length === 0) warnings.push(`「${label}」第 ${qi + 1} 题选择题无 options`);
        else {
          const ids = options.map((o) => o.id.toUpperCase());
          const ans = String(q.answer ?? "").trim();
          const badLetters = Array.from(ans.toUpperCase()).filter((ch) => /[A-Z]/.test(ch) && !ids.includes(ch));
          if (!ans) warnings.push(`「${label}」第 ${qi + 1} 题选择题答案为空`);
          else if (badLetters.length) warnings.push(`「${label}」第 ${qi + 1} 题答案 ${ans} 不在选项 ${options.map((o) => o.id).join("/")} 内`);
        }
      } else if (rawOpts.length) {
        // 非选择题不写 options，但标签里的图片仍按约定处理并校验源图
        for (const o of rawOpts) rewriteText(String(o?.label ?? ""), ctx);
        options = null;
      }
      const answerRaw = typeof q.answer === "string" ? q.answer : q.answer == null ? "" : String(q.answer);
      const answer = rewriteText(answerRaw, ctx);
      const analysis = rewriteText(q.analysis || "", ctx);
      let score = 0;
      if (typeof q.score === "number" && Number.isFinite(q.score)) score = q.score;
      else warnings.push(`「${label}」第 ${qi + 1} 题 score=${String(q.score)}，按 0 处理`);
      qsum += score;
      questions.push({
        questionType: qType || questionType,
        content,
        options,
        answer,
        analysis,
        score,
      });
    }
    const groupScore = round2(qsum);
    if (typeof sec.score === "number" && Math.abs(sec.score - qsum) > 0.01) {
      warnings.push(`「${label}」分值不符：小问合计 ${qsum} vs 大题 ${sec.score}`);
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
  if (typeof p.totalScore === "number" && p.totalScore !== null && Math.abs(paperSum - p.totalScore) > 0.01) {
    warnings.push(`卷面总分 ${p.totalScore} vs 题组合计 ${paperSum}`);
  }
  if (ctx.repairs.length) warnings.push(`修复源 JSON 截断图片片段 ${ctx.repairs.length} 处`);
  const desired: DesiredPaper = {
    title,
    description: `${source}（${subject} · ${sections.map((s) => String(s.category || "").trim()).join("+")}）`,
    subject,
    source,
    grade,
    year,
    totalScore,
    duration,
    tags: paperTags,
    groups,
  };
  return { desired, ctx, warnings };
}

function imageMaterialize(ctx: ImageContext, apply: boolean): { ok: boolean; copied: number; missing: string[] } {
  const refs = Array.from(ctx.refs).sort();
  const missing: string[] = [];
  for (const rel of refs) if (!sourceImageExists(ctx, rel)) missing.push(rel);
  if (missing.length) return { ok: false, copied: 0, missing };
  if (!apply) return { ok: true, copied: 0, missing: [] };
  let copied = 0;
  for (const rel of refs) {
    const src = path.join(ctx.sourceImagesDir, rel);
    const dst = envDestPath(ctx, rel);
    let needCopy = true;
    try {
      const ss = fs.statSync(src);
      const ds = fs.statSync(dst);
      if (ss.size === ds.size) {
        const sbuf = fs.readFileSync(src);
        const dbuf = fs.readFileSync(dst);
        if (sbuf.equals(dbuf)) needCopy = false;
      }
    } catch {
      needCopy = true;
    }
    if (needCopy) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(src, dst);
      copied++;
    }
    const st = fs.statSync(dst);
    if (!st.isFile() || st.size <= 0) throw new Error(`图片拷贝校验失败：${dst}`);
  }
  return { ok: true, copied, missing: [] };
}

function normOptions(o: any): OptionJson[] | null {
  if (o === null || o === undefined) return null;
  if (!Array.isArray(o)) return null;
  return o.map((x) => ({ id: String(x?.id ?? ""), label: String(x?.label ?? "") }));
}

function optionsEqual(a: any, b: any): boolean {
  return JSON.stringify(normOptions(a)) === JSON.stringify(normOptions(b));
}

/**
 * 已有卷保留选项 ID：仅当 JSON 选项集合（忽略大小写）与库里完全一致时沿用库里的 ID，
 * 避免把旧卷学生作答里存的小写选项 ID 改掉（与 sync-json-to-db.ts 同一口径）。
 */
function mergeOptionsWithExisting(desiredOpts: OptionJson[] | null, existingOpts: any): OptionJson[] | null {
  if (desiredOpts === null) return null;
  if (desiredOpts.length === 0) return [];
  const db = normOptions(existingOpts);
  if (!db || db.length !== desiredOpts.length) return desiredOpts;
  const dbByLower = new Map(db.map((o) => [o.id.toLowerCase(), o.id]));
  const dbKey = db.map((o) => o.id.toLowerCase()).sort().join(",");
  const wantKey = desiredOpts.map((o) => o.id.toLowerCase()).sort().join(",");
  if (dbKey !== wantKey) return desiredOpts;
  return desiredOpts.map((o) => ({ id: dbByLower.get(o.id.toLowerCase()) ?? o.id, label: o.label }));
}

function arrayEqual(a: any, b: any): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function numEqual(a: any, b: any): boolean {
  const an = a === null || a === undefined ? null : Number(a);
  const bn = b === null || b === undefined ? null : Number(b);
  if (an === null || bn === null) return an === bn;
  return Math.abs(an - bn) < 1e-6;
}

function paperDataForDiff(desired: DesiredPaper, db: any): Record<string, any> {
  const data: Record<string, any> = {};
  if (desired.title !== (db.title ?? "")) data.title = desired.title;
  if (desired.description !== (db.description ?? "")) data.description = desired.description;
  if (desired.subject !== (db.subject ?? "")) data.subject = desired.subject;
  if (desired.source !== (db.source ?? "")) data.source = desired.source;
  if (desired.grade !== (db.grade ?? "")) data.grade = desired.grade;
  if (!numEqual(desired.year, db.year)) data.year = desired.year;
  if (!numEqual(desired.totalScore, db.totalScore)) data.totalScore = desired.totalScore;
  if (!numEqual(desired.duration, db.duration)) data.duration = desired.duration;
  if (!arrayEqual(desired.tags, db.tags)) data.tags = desired.tags;
  return data;
}

function groupDataForDiff(desired: DesiredPaper, g: DesiredGroup, db: any): Record<string, any> {
  const data: Record<string, any> = {};
  if (g.title !== (db.title ?? "")) data.title = g.title;
  if (g.content !== (db.content ?? "")) data.content = g.content;
  if (g.questionType !== (db.questionType ?? "")) data.questionType = g.questionType;
  if (!numEqual(g.score, db.score)) data.score = g.score;
  if (desired.subject !== (db.subject ?? "")) data.subject = desired.subject;
  if (desired.source !== (db.source ?? "")) data.source = desired.source;
  if (desired.grade !== (db.grade ?? "")) data.grade = desired.grade;
  if (g.category !== (db.category ?? "")) data.category = g.category;
  if (!arrayEqual(g.tags, db.tags)) data.tags = g.tags;
  return data;
}

function questionDataForDiff(desired: DesiredPaper, g: DesiredGroup, q: DesiredQuestion, db: any): Record<string, any> {
  const data: Record<string, any> = {};
  const opts = mergeOptionsWithExisting(q.options, db.options);
  if (q.questionType !== (db.questionType ?? "")) data.questionType = q.questionType;
  if (q.content !== (db.content ?? "")) data.content = q.content;
  if (!optionsEqual(opts, db.options)) data.options = opts === null ? Prisma.DbNull : opts;
  if (q.answer !== (db.answer ?? "")) data.answer = q.answer;
  if (q.analysis !== (db.analysis ?? "")) data.analysis = q.analysis;
  if (!numEqual(q.score, db.score)) data.score = q.score;
  if (desired.subject !== (db.subject ?? "")) data.subject = desired.subject;
  if (desired.source !== (db.source ?? "")) data.source = desired.source;
  if (desired.grade !== (db.grade ?? "")) data.grade = desired.grade;
  if (!numEqual(desired.year, db.year)) data.year = desired.year;
  if (g.category !== (db.category ?? "")) data.category = g.category;
  if (!arrayEqual(g.tags, db.tags)) data.tags = g.tags;
  return data;
}

function structureConsistent(state: DbPaperState, desired: DesiredPaper): boolean {
  if (state.paperItems.length !== desired.groups.length) return false;
  if (state.groups.length !== desired.groups.length) return false;
  for (let i = 0; i < desired.groups.length; i++) {
    const sg = state.groups[i];
    const dg = desired.groups[i];
    if (!sg) return false;
    if (sg.group.title !== dg.title) return false;
    if (sg.questions.length !== dg.questions.length) return false;
  }
  return true;
}

function labelOf(groupTitle: string): string {
  const i = groupTitle.indexOf("·");
  return i >= 0 ? groupTitle.slice(i + 1) : groupTitle;
}

function buildRemapPlan(state: DbPaperState, desired: DesiredPaper): RemapPlan {
  const oldGroups = state.groups.map((sg) => {
    const qids = new Set(sg.questions.map((q) => q.id));
    const gsubIds = new Set(state.gsubs.filter((s) => s.questionGroupId === sg.group.id).map((s) => s.id));
    const hasSubs =
      state.gsubs.some((s) => s.questionGroupId === sg.group.id) ||
      state.qsubs.some((q) => qids.has(q.questionId) || (q.groupSubmissionId && gsubIds.has(q.groupSubmissionId)));
    return {
      gid: sg.group.id as string,
      label: labelOf(sg.group.title || ""),
      category: sg.group.category || "",
      hasSubs,
      qs: sg.questions.map((q, idx) => ({
        qid: q.id as string,
        norm: normText(q.content || ""),
        orderIndex: idx,
        options: q.options,
      })),
    };
  });
  const desiredLabels = desired.groups.map((g) => g.label);
  const gmap = new Map<string, number>();
  for (const og of oldGroups) {
    if (!og.hasSubs) continue;
    let idx = desiredLabels.indexOf(og.label);
    if (idx < 0) {
      const cands = desired.groups
        .map((g, i) => (g.category === og.category ? i : -1))
        .filter((i) => i >= 0);
      if (cands.length === 1) idx = cands[0];
    }
    if (idx < 0) throw new Error(`题组「${og.label}」在新数据里找不到对应`);
    gmap.set(og.gid, idx);
  }
  const qmap = new Map<string, { gi: number; qi: number }>();
  const oldOptionsByNew = new Map<string, any>();
  for (const og of oldGroups) {
    if (!og.hasSubs) continue;
    const gi = gmap.get(og.gid)!;
    const dg = desired.groups[gi];
    const norms = dg.questions.map((q) => normText(q.content || ""));
    const byNorm = new Map<string, number>();
    norms.forEach((n, i) => {
      if (!byNorm.has(n)) byNorm.set(n, i);
    });
    const sameCount = norms.length === og.qs.length;
    og.qs.forEach((oq, pos) => {
      let qi: number | undefined;
      if (oq.norm) {
        const hits = norms.filter((n) => n === oq.norm).length;
        if (hits === 1) qi = byNorm.get(oq.norm);
      }
      if (qi === undefined && sameCount) qi = pos;
      if (qi === undefined || qi < 0 || qi >= dg.questions.length) {
        throw new Error(`题组「${og.label}」第 ${pos + 1} 道题在新数据里对不上`);
      }
      if (qmap.has(oq.qid)) throw new Error(`旧题目 ${oq.qid} 映射重复`);
      qmap.set(oq.qid, { gi, qi });
      oldOptionsByNew.set(`${gi}:${qi}`, oq.options);
    });
  }
  // 完整校验：所有作答都能安全映射，否则不删旧数据
  for (const gs of state.gsubs) {
    if (!gmap.has(gs.questionGroupId)) throw new Error(`题组作答 ${gs.id} 的旧题组 ${gs.questionGroupId} 无法映射`);
  }
  for (const qs of state.qsubs) {
    if (!qmap.has(qs.questionId)) throw new Error(`小题作答 ${qs.id} 的旧题目 ${qs.questionId} 无法映射`);
    if (qs.groupSubmissionId && !state.gsubs.some((g) => g.id === qs.groupSubmissionId)) {
      throw new Error(`小题作答 ${qs.id} 的题组作答 ${qs.groupSubmissionId} 不在旧卷快照中`);
    }
  }
  return { gmap, qmap, oldOptionsByNew };
}

async function deletePaperTx(tx: any, state: DbPaperState) {
  const groupIds = state.groups.map((g) => g.group.id);
  const qids = Array.from(new Set(state.groups.flatMap((g) => g.questions.map((q) => q.id))));
  const gsubIds = state.gsubs.map((s) => s.id);
  const tsubIds = state.tsubs.map((t) => t.id);
  if (qids.length || gsubIds.length) {
    await tx.questionSubmission.deleteMany({
      where: {
        OR: [
          ...(qids.length ? [{ questionId: { in: qids } }] : []),
          ...(gsubIds.length ? [{ groupSubmissionId: { in: gsubIds } }] : []),
        ],
      },
    });
  }
  if (groupIds.length || tsubIds.length || gsubIds.length) {
    await tx.questionGroupSubmission.deleteMany({
      where: {
        OR: [
          ...(groupIds.length ? [{ questionGroupId: { in: groupIds } }] : []),
          ...(tsubIds.length ? [{ testSubmissionId: { in: tsubIds } }] : []),
          ...(gsubIds.length ? [{ id: { in: gsubIds } }] : []),
        ],
      },
    });
  }
  if (groupIds.length) await tx.groupItem.deleteMany({ where: { groupId: { in: groupIds } } });
  await tx.paperItem.deleteMany({ where: { paperId: state.id } });
  await tx.testPaperSubmission.deleteMany({ where: { testPaperId: state.id } });
  if (groupIds.length) await tx.questionGroup.deleteMany({ where: { id: { in: groupIds } } });
  if (qids.length) {
    const remaining = await tx.groupItem.findMany({ where: { questionId: { in: qids } }, select: { questionId: true } });
    const stillUsed = new Set(remaining.map((r: any) => r.questionId));
    const toDelete = qids.filter((id) => !stillUsed.has(id));
    if (toDelete.length) await tx.question.deleteMany({ where: { id: { in: toDelete } } });
  }
  await tx.testPaper.delete({ where: { id: state.id } });
}

async function createPaperTx(
  tx: any,
  desired: DesiredPaper,
  oldOptionsByNew?: Map<string, any>,
): Promise<{ paperId: string; created: { gid: string; qids: string[] }[] }> {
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
    const rec: { gid: string; qids: string[] } = { gid: group.id, qids: [] };
    created.push(rec);
    for (let qi = 0; qi < g.questions.length; qi++) {
      const q = g.questions[qi];
      const oldOpts = oldOptionsByNew ? oldOptionsByNew.get(`${gi}:${qi}`) : undefined;
      const opts = q.options === null ? null : oldOpts !== undefined ? mergeOptionsWithExisting(q.options, oldOpts) : q.options;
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
      if (opts !== null) data.options = opts;
      const cq = await tx.question.create({ data });
      rec.qids.push(cq.id);
      await tx.groupItem.create({ data: { groupId: group.id, questionId: cq.id, orderIndex: qi } });
    }
  }
  return { paperId: paper.id, created };
}

async function restoreSubmissionsTx(
  tx: any,
  newPaperId: string,
  created: { gid: string; qids: string[] }[],
  state: DbPaperState,
  plan: RemapPlan,
): Promise<{ tsub: number; gsub: number; qsub: number }> {
  const tmap = new Map<string, string>();
  for (const t of state.tsubs) {
    const nt = await tx.testPaperSubmission.create({
      data: {
        userId: t.userId,
        testPaperId: newPaperId,
        content: (t.content ?? undefined) as any,
        score: t.score ?? undefined,
        duration: t.duration ?? undefined,
        startedAt: t.startedAt ?? undefined,
        submittedAt: t.submittedAt ?? undefined,
        createdAt: t.createdAt,
      },
    });
    tmap.set(t.id, nt.id);
  }
  const gmapNew = new Map<string, string>();
  for (const g of state.gsubs) {
    const gi = plan.gmap.get(g.questionGroupId);
    if (gi === undefined) throw new Error(`题组作答 ${g.id} 无法映射（不应发生）`);
    let testSubmissionId: string | null = null;
    if (g.testSubmissionId) {
      const mapped = tmap.get(g.testSubmissionId);
      if (!mapped) throw new Error(`题组作答 ${g.id} 关联的试卷作答 ${g.testSubmissionId} 无法映射`);
      testSubmissionId = mapped;
    }
    const ng = await tx.questionGroupSubmission.create({
      data: {
        userId: g.userId,
        questionGroupId: created[gi].gid,
        testSubmissionId,
        score: g.score ?? undefined,
        isCorrect: g.isCorrect ?? undefined,
        correctNum: g.correctNum ?? undefined,
        totalNum: g.totalNum ?? undefined,
        duration: g.duration ?? undefined,
        regradedAt: g.regradedAt ?? undefined,
        createdAt: g.createdAt,
      },
    });
    gmapNew.set(g.id, ng.id);
  }
  let qn = 0;
  for (const q of state.qsubs) {
    const target = plan.qmap.get(q.questionId);
    if (!target) throw new Error(`小题作答 ${q.id} 无法映射（不应发生）`);
    const qid = created[target.gi].qids[target.qi];
    if (!qid) throw new Error(`小题作答 ${q.id} 映射后的题目不存在`);
    let groupSubmissionId: string | null = null;
    if (q.groupSubmissionId) {
      const mapped = gmapNew.get(q.groupSubmissionId);
      if (!mapped) throw new Error(`小题作答 ${q.id} 关联的题组作答 ${q.groupSubmissionId} 无法映射`);
      groupSubmissionId = mapped;
    }
    await tx.questionSubmission.create({
      data: {
        userId: q.userId,
        questionId: qid,
        groupSubmissionId,
        content: (q.content ?? undefined) as any,
        score: q.score ?? undefined,
        isCorrect: q.isCorrect ?? undefined,
        aiFeedback: (q.aiFeedback ?? undefined) as any,
        gradingStatus: q.gradingStatus,
        shareAsExcellent: q.shareAsExcellent,
        createdAt: q.createdAt,
      },
    });
    qn++;
  }
  if (state.tsubs.length !== tmap.size || state.gsubs.length !== gmapNew.size || state.qsubs.length !== qn) {
    throw new Error(
      `作答恢复数量不一致：tsub ${tmap.size}/${state.tsubs.length}，gsub ${gmapNew.size}/${state.gsubs.length}，qsub ${qn}/${state.qsubs.length}`,
    );
  }
  return { tsub: tmap.size, gsub: gmapNew.size, qsub: qn };
}

function countSubs(state: DbPaperState | undefined) {
  return state
    ? { tsub: state.tsubs.length, gsub: state.gsubs.length, qsub: state.qsubs.length }
    : { tsub: 0, gsub: 0, qsub: 0 };
}

async function loadDbState(targetTitles: string[]): Promise<{
  byKey: Map<string, DbPaperState[]>;
  allTsubs: any[];
  allGsubs: any[];
  allQsubs: any[];
}> {
  const papers = await prisma.testPaper.findMany({
    where: { subject: { in: SUBJECTS }, title: { in: targetTitles } },
    include: { paperItems: { orderBy: { orderIndex: "asc" } } },
  });
  const itemIds = Array.from(new Set(papers.flatMap((p) => p.paperItems.map((pi) => pi.itemId))));
  const groups = itemIds.length
    ? await prisma.questionGroup.findMany({
        where: { id: { in: itemIds } },
        include: {
          groupItems: { orderBy: { orderIndex: "asc" }, include: { question: true } },
        },
      })
    : [];
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const allTsubs = await prisma.testPaperSubmission.findMany();
  const allGsubs = await prisma.questionGroupSubmission.findMany();
  const allQsubs = await prisma.questionSubmission.findMany();
  const tsubByPaper = new Map<string, any[]>();
  for (const t of allTsubs) tsubByPaper.set(t.testPaperId, [...(tsubByPaper.get(t.testPaperId) || []), t]);
  const gsubByGroup = new Map<string, any[]>();
  for (const g of allGsubs) gsubByGroup.set(g.questionGroupId, [...(gsubByGroup.get(g.questionGroupId) || []), g]);
  const qsubByQuestion = new Map<string, any[]>();
  for (const q of allQsubs) qsubByQuestion.set(q.questionId, [...(qsubByQuestion.get(q.questionId) || []), q]);
  const qsubByGsub = new Map<string, any[]>();
  for (const q of allQsubs) if (q.groupSubmissionId) qsubByGsub.set(q.groupSubmissionId, [...(qsubByGsub.get(q.groupSubmissionId) || []), q]);
  const byKey = new Map<string, DbPaperState[]>();
  for (const p of papers) {
    const ordered: { group: any; questions: any[] }[] = [];
    for (const pi of p.paperItems) {
      const g = groupById.get(pi.itemId);
      if (!g) continue;
      ordered.push({ group: g, questions: g.groupItems.map((gi) => gi.question) });
    }
    const tsubs = tsubByPaper.get(p.id) || [];
    const tsubIds = new Set(tsubs.map((t) => t.id));
    const groupIds = new Set(ordered.map((x) => x.group.id));
    const gsubMap = new Map<string, any>();
    for (const gid of groupIds) for (const gs of gsubByGroup.get(gid) || []) gsubMap.set(gs.id, gs);
    for (const gs of allGsubs) if (gs.testSubmissionId && tsubIds.has(gs.testSubmissionId)) gsubMap.set(gs.id, gs);
    const gsubs = Array.from(gsubMap.values());
    const qsubMap = new Map<string, any>();
    for (const x of ordered) for (const q of x.questions) for (const qs of qsubByQuestion.get(q.id) || []) qsubMap.set(qs.id, qs);
    for (const gs of gsubs) for (const qs of qsubByGsub.get(gs.id) || []) qsubMap.set(qs.id, qs);
    const qsubs = Array.from(qsubMap.values());
    const state: DbPaperState = { id: p.id, paper: p, paperItems: p.paperItems, groups: ordered, tsubs, gsubs, qsubs };
    const key = `${p.subject}|${p.title}`;
    byKey.set(key, [...(byKey.get(key) || []), state]);
  }
  return { byKey, allTsubs, allGsubs, allQsubs };
}

function summarize(entries: EntryReport[]) {
  const actions = {
    create: 0,
    update: 0,
    skip: 0,
    rebuildNoSubs: 0,
    rebuildRemap: 0,
    skipManual: 0,
    fail: 0,
  };
  for (const e of entries) {
    if (e.action === "create") actions.create++;
    else if (e.action === "update") actions.update++;
    else if (e.action === "skip") actions.skip++;
    else if (e.action === "rebuild-no-subs") actions.rebuildNoSubs++;
    else if (e.action === "rebuild-remap") actions.rebuildRemap++;
    else if (e.action === "skip-manual") actions.skipManual++;
    else if (e.action === "fail") actions.fail++;
  }
  const updateTotal = actions.update + actions.rebuildNoSubs + actions.rebuildRemap;
  return { actions, updateTotal };
}

function mdReport(report: any): string {
  const lines: string[] = [];
  lines.push(`# 数学 / 物理试卷入库与同步报告（${report.mode}）`, "");
  lines.push(`- 生成时间：${report.finishedAt}`);
  lines.push(`- 模式：${report.mode}`);
  lines.push(`- 目标总数：${report.targets.total}（人工 ${report.targets.human} / 自动 ok ${report.targets.autoOk}）`);
  lines.push(`- 本次选中：${report.targets.selected}（--only=${report.args.only || "无"}，--limit=${report.args.limit || 0}）`);
  lines.push(`- 图片源校验缺失：${report.imageValidation.missing}`);
  lines.push("");
  lines.push("## 汇总", "");
  lines.push("| 项目 | 数量 |");
  lines.push("| --- | --- |");
  lines.push(`| 新建 | ${report.summary.actions.create} |`);
  lines.push(`| 需更新合计 | ${report.summary.updateTotal} |`);
  lines.push(`| 　原地更新（结构一致） | ${report.summary.actions.update} |`);
  lines.push(`| 　重建（无作答） | ${report.summary.actions.rebuildNoSubs} |`);
  lines.push(`| 　重建（映射保留作答） | ${report.summary.actions.rebuildRemap} |`);
  lines.push(`| 一致跳过 | ${report.summary.actions.skip} |`);
  lines.push(`| 阻断需人工 | ${report.summary.actions.skipManual} |`);
  lines.push(`| 失败（缺图/结构空等） | ${report.summary.actions.fail} |`);
  lines.push(`| 结构自检 warnings | ${report.warnings.total} 条 / ${report.warnings.papers} 卷 |`);
  lines.push("");
  lines.push("## 54 套物理 blocked（未入库）", "");
  lines.push(`- 数量：${report.blockedPhysics.total}；其中 DB 已有旧版：${report.blockedPhysics.inDb.length} 套（保持不动）`);
  if (report.blockedPhysics.inDb.length) lines.push(`- 已有旧版：${report.blockedPhysics.inDb.join("、")}`);
  lines.push("");
  const sectionList = (title: string, filter: (e: EntryReport) => boolean) => {
    const list = report.entries.filter(filter);
    lines.push(`## ${title}（${list.length}）`, "");
    if (!list.length) {
      lines.push("（无）", "");
      return;
    }
    lines.push("| 学科 | 类型 | 卷 | 动作 | 说明 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const e of list) {
      const desc = [e.error, ...e.warnings, ...e.notes].filter(Boolean).join("；").slice(0, 500);
      lines.push(`| ${e.subject} | ${e.type} | ${e.title} | ${e.action} | ${desc.replace(/\|/g, "/")} |`);
    }
    lines.push("");
  };
  sectionList("失败清单", (e) => e.action === "fail");
  sectionList("阻断需人工清单", (e) => e.action === "skip-manual");
  sectionList("新建清单", (e) => e.action === "create");
  sectionList("更新/重建清单", (e) => ["update", "rebuild-no-subs", "rebuild-remap"].includes(e.action));
  lines.push("## 字段变更统计", "");
  const fields = new Map<string, number>();
  for (const e of report.entries) {
    for (const [k, n] of Object.entries(e.changedFields || {})) fields.set(k, (fields.get(k) || 0) + Number(n));
  }
  lines.push("| 字段 | 条数 |");
  lines.push("| --- | --- |");
  for (const [k, n] of [...fields.entries()].sort()) lines.push(`| ${k} | ${n} |`);
  lines.push("");
  return lines.join("\n") + "\n";
}

async function main() {
  const startedAt = new Date().toISOString();
  const applyFlag = hasFlag("apply");
  const dryFlag = hasFlag("dry-run");
  if (applyFlag && dryFlag) throw new Error("--apply 与 --dry-run 不能同时指定");
  const apply = applyFlag;
  const mode = apply ? "apply（已写库）" : "dry-run（只看不写）";
  const only = arg("only");
  const limit = Number(arg("limit", "0")) || 0;
  const reportPath = arg("report");
  if (!apply && !dryFlag) console.log("⚠ 未指定 --apply，按 dry-run 处理（不写库、不拷图）");

  const { targets: allTargets, blocked } = discoverTargets();
  const targetKeys = new Set(allTargets.map((t) => `${t.subject}|${t.title}`));
  if (targetKeys.size !== allTargets.length) throw new Error("目标清单中存在重复的 subject+title");
  let targets = allTargets;
  if (only) targets = targets.filter((t) => t.title.includes(only));
  if (limit > 0) targets = targets.slice(0, limit);

  console.log(`${mode}｜目标 ${allTargets.length} 套，本次选中 ${targets.length} 套（人工 ${targets.filter((t) => t.sourceKind === "human").length} / 自动 ok ${targets.filter((t) => t.sourceKind === "auto").length}）`);

  const titles = Array.from(new Set(allTargets.map((t) => t.title)));
  const dbState = await loadDbState(titles);
  const preTotalCounts = {
    tsub_total: dbState.allTsubs.length,
    gsub_total: dbState.allGsubs.length,
    qsub_total: dbState.allQsubs.length,
  };
  const blockedInDb: string[] = [];
  const dbTitleSubject = new Set<string>();
  for (const arr of dbState.byKey.values()) for (const st of arr) dbTitleSubject.add(`${st.paper.subject}|${st.paper.title}`);
  // blocked 可能是 203 套旧卷中的一部分；补充查一次全库标题，确保统计准确
  const blockedKeys = new Set(blocked.map((b) => `${b.subject}|${b.title || String(b.rel).split("/")[2]}`));
  const allDbKeys = await prisma.testPaper.findMany({
    where: { subject: { in: SUBJECTS } },
    select: { subject: true, title: true },
  });
  const allDbKeySet = new Set(allDbKeys.map((p) => `${p.subject}|${p.title}`));
  for (const b of blocked) {
    const key = `${b.subject}|${b.title || String(b.rel).split("/")[2]}`;
    if (allDbKeySet.has(key)) blockedInDb.push(String(b.title || String(b.rel).split("/")[2]));
  }

  const entries: EntryReport[] = [];
  let processed = 0;
  for (const target of targets) {
    processed++;
    const entry: EntryReport = {
      sourceKind: target.sourceKind,
      type: target.type,
      subject: target.subject,
      title: target.title,
      file: target.file,
      imageDir: path.join(MD_ROOT, target.type, target.subject, target.title, "images"),
      existed: false,
      action: "fail",
      status: apply ? "failed" : "planned",
      groups: 0,
      questions: 0,
      imagesRefs: 0,
      imagesCopied: 0,
      imagesMissing: [],
      warnings: [],
      repairs: [],
      notes: [],
    };
    try {
      const raw = JSON.parse(fs.readFileSync(target.file, "utf-8")) as RawPaper;
      const stem = path.basename(target.file, ".json");
      const { desired, ctx, warnings } = buildDesired(raw, target, stem);
      entry.subject = desired.subject;
      entry.title = desired.title;
      entry.imageDir = ctx.targetImagesDir;
      entry.groups = desired.groups.length;
      entry.questions = desired.groups.reduce((n, g) => n + g.questions.length, 0);
      entry.warnings = warnings;
      entry.repairs = ctx.repairs;

      // 图片先校验；apply 时先拷贝并校验（不触碰旧图片）
      const img = imageMaterialize(ctx, apply);
      entry.imagesRefs = ctx.refs.size;
      entry.imagesCopied = img.copied;
      entry.imagesMissing = Array.from(new Set([...ctx.missing, ...img.missing])).sort();
      if (!img.ok || entry.imagesMissing.length) {
        entry.action = "fail";
        entry.status = apply ? "failed" : "planned";
        entry.error = `图片引用源缺失 ${entry.imagesMissing.length} 张：${entry.imagesMissing.slice(0, 5).join(", ")}`;
        entries.push(entry);
        console.log(`  ✗ [${entry.subject}] ${entry.title}：${entry.error}`);
        continue;
      }
      if (entry.warnings.length) console.log(`  ⚠ [${entry.subject}] ${entry.title} 自检：${entry.warnings.slice(0, 3).join("；")}`);

      const key = `${desired.subject}|${desired.title}`;
      const matches = dbState.byKey.get(key) || [];
      entry.existed = matches.length > 0;
      if (matches.length > 1) {
        entry.action = "skip-manual";
        entry.status = apply ? "skipped" : "planned";
        entry.error = `DB 中同 title+subject 有 ${matches.length} 条，需人工处理`;
        entries.push(entry);
        console.log(`  ⛔ [${entry.subject}] ${entry.title}：${entry.error}`);
        continue;
      }
      const state = matches[0];
      if (!state) {
        entry.action = "create";
        if (apply) {
          const r = await prisma.$transaction((tx) => createPaperTx(tx, desired), { timeout: 120000, maxWait: 10000 });
          entry.paperId = r.paperId;
          entry.status = "applied";
        }
        entries.push(entry);
        console.log(`  ${apply ? "✓ 新建" : "[dry-run] 新建"} [${entry.subject}] ${entry.title}：${entry.groups} 组 / ${entry.questions} 题 / 图片 ${entry.imagesRefs}`);
        continue;
      }

      entry.oldPaperId = state.id;
      const before = countSubs(state);
      entry.submissionsBefore = before;
      if (structureConsistent(state, desired)) {
        const paperData = paperDataForDiff(desired, state.paper);
        const groupDataList: Record<string, any>[] = [];
        const qDataList: Record<string, any>[] = [];
        const changedFields: Record<string, number> = {};
        const bump = (k: string) => { changedFields[k] = (changedFields[k] || 0) + 1; };
        for (const [k] of Object.entries(paperData)) bump(`paper.${k}`);
        for (let i = 0; i < desired.groups.length; i++) {
          const sg = state.groups[i];
          const dg = desired.groups[i];
          const gd = groupDataForDiff(desired, dg, sg.group);
          for (const [k] of Object.entries(gd)) bump(`group.${k}`);
          groupDataList.push(gd);
          for (let j = 0; j < dg.questions.length; j++) {
            const qd = questionDataForDiff(desired, dg, dg.questions[j], sg.questions[j]);
            for (const [k] of Object.entries(qd)) bump(`question.${k}`);
            qDataList.push(qd);
          }
        }
        const hasChanges = Object.keys(paperData).length > 0 || groupDataList.some((d) => Object.keys(d).length) || qDataList.some((d) => Object.keys(d).length);
        entry.changedFields = changedFields;
        if (!hasChanges) {
          entry.action = "skip";
          entry.status = apply ? "skipped" : "planned";
          const existingPaperId = state.id;
          entry.paperId = existingPaperId;
          if (apply) entry.submissionsAfter = before;
          entries.push(entry);
          console.log(`  = [${entry.subject}] ${entry.title}：一致跳过（沿用 paperId=${existingPaperId}，作答 ${before.tsub}/${before.gsub}/${before.qsub}）`);
          continue;
        }
        entry.action = "update";
        if (apply) {
          await prisma.$transaction(
            async (tx) => {
              if (Object.keys(paperData).length) await tx.testPaper.update({ where: { id: state.id }, data: paperData });
              let qidx = 0;
              for (let i = 0; i < desired.groups.length; i++) {
                const sg = state.groups[i];
                const dg = desired.groups[i];
                if (Object.keys(groupDataList[i]).length) {
                  await tx.questionGroup.update({ where: { id: sg.group.id }, data: groupDataList[i] });
                }
                for (let j = 0; j < dg.questions.length; j++) {
                  const qd = qDataList[qidx++];
                  if (Object.keys(qd).length) {
                    await tx.question.update({ where: { id: sg.questions[j].id }, data: qd });
                  }
                }
              }
            },
            { timeout: 120000, maxWait: 10000 },
          );
          entry.status = "applied";
          entry.paperId = state.id;
          entry.submissionsAfter = before;
          // 验证作答计数未被触碰
          const [tc, gids, qids] = await Promise.all([
            prisma.testPaperSubmission.count({ where: { testPaperId: state.id } }),
            Promise.resolve(state.groups.map((g) => g.group.id)),
            Promise.resolve(state.groups.flatMap((g) => g.questions.map((q) => q.id))),
          ]);
          const gsCount = await prisma.questionGroupSubmission.count({ where: { questionGroupId: { in: gids } } });
          const qsCount = await prisma.questionSubmission.count({ where: { questionId: { in: qids } } });
          entry.submissionsAfter = { tsub: tc, gsub: gsCount, qsub: qsCount };
          if (tc !== before.tsub || gsCount !== before.gsub || qsCount !== before.qsub) {
            entry.notes = entry.notes || [];
            entry.notes.push(`原地更新后作答计数变化核对：更新前 ${before.tsub}/${before.gsub}/${before.qsub}，更新后 ${tc}/${gsCount}/${qsCount}`);
          }
        }
        entries.push(entry);
        console.log(`  ${apply ? "✓ 原地更新" : "[dry-run] 原地更新"} [${entry.subject}] ${entry.title}：${entry.groups} 组 / ${entry.questions} 题 / 字段 ${Object.keys(changedFields).length} 项 / 作答 ${before.tsub}/${before.gsub}/${before.qsub}`);
        continue;
      }

      // 结构不一致
      const beforeCount = before.tsub + before.gsub + before.qsub;
      if (beforeCount === 0) {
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
          entry.status = "applied";
          entry.submissionsAfter = { tsub: 0, gsub: 0, qsub: 0 };
        }
        entries.push(entry);
        console.log(`  ${apply ? "✓ 重建(无作答)" : "[dry-run] 重建(无作答)"} [${entry.subject}] ${entry.title}：${entry.groups} 组 / ${entry.questions} 题`);
        continue;
      }

      // 有作答且结构不一致：先建映射计划（失败则不删）
      let plan: RemapPlan;
      try {
        plan = buildRemapPlan(state, desired);
      } catch (e) {
        entry.action = "skip-manual";
        entry.status = apply ? "skipped" : "planned";
        entry.error = `结构不一致且作答映射失败（保留原样）：${String((e as Error)?.message || e)}`;
        entries.push(entry);
        console.log(`  ⛔ [${entry.subject}] ${entry.title}：${entry.error}`);
        continue;
      }
      entry.action = "rebuild-remap";
      if (apply) {
        const r = await prisma.$transaction(
          async (tx) => {
            await deletePaperTx(tx, state);
            const created = await createPaperTx(tx, desired, plan.oldOptionsByNew);
            const restored = await restoreSubmissionsTx(tx, created.paperId, created.created, state, plan);
            return { paperId: created.paperId, restored };
          },
          { timeout: 180000, maxWait: 10000 },
        );
        entry.paperId = r.paperId;
        entry.restored = r.restored;
        entry.submissionsAfter = r.restored;
        entry.status = "applied";
        console.log(`  ✓ 重建(保留作答) [${entry.subject}] ${entry.title}：恢复 试卷 ${r.restored.tsub} / 题组 ${r.restored.gsub} / 小题 ${r.restored.qsub}`);
      } else {
        console.log(`  [dry-run] 重建(保留作答) [${entry.subject}] ${entry.title}：将恢复 试卷 ${before.tsub} / 题组 ${before.gsub} / 小题 ${before.qsub}`);
      }
      entries.push(entry);
    } catch (e) {
      entry.action = "fail";
      entry.status = apply ? "failed" : "planned";
      entry.error = String((e as Error)?.message || e).slice(0, 500);
      entries.push(entry);
      console.error(`  ✗ [${entry.subject}] ${entry.title}：${entry.error}`);
    }
    if (processed % 25 === 0) console.log(`  … 已处理 ${processed}/${targets.length}`);
  }

  const summary = summarize(entries);
  const warningsTotal = entries.reduce((n, e) => n + e.warnings.length, 0);
  const warningsPapers = entries.filter((e) => e.warnings.length > 0).length;
  const missingImages = entries.reduce((n, e) => n + e.imagesMissing.length, 0);
  const report = {
    mode: apply ? "apply" : "dry-run",
    startedAt,
    finishedAt: new Date().toISOString(),
    args: { only: only || null, limit, report: reportPath || null },
    targets: {
      total: allTargets.length,
      selected: targets.length,
      human: allTargets.filter((t) => t.sourceKind === "human").length,
      autoOk: allTargets.filter((t) => t.sourceKind === "auto").length,
      selectedHuman: targets.filter((t) => t.sourceKind === "human").length,
      selectedAuto: targets.filter((t) => t.sourceKind === "auto").length,
    },
    blockedPhysics: {
      total: blocked.length,
      inDb: blockedInDb.sort(),
    },
    preTotalCounts,
    imageValidation: { missing: missingImages },
    warnings: { total: warningsTotal, papers: warningsPapers },
    summary,
    entries,
  };

  console.log("\n================ 汇总 ================");
  console.log(`目标 ${allTargets.length}（人工 ${report.targets.human} / 自动 ok ${report.targets.autoOk}），本次选中 ${targets.length}`);
  console.log(`新建 ${summary.actions.create}`);
  console.log(`需更新 ${summary.updateTotal}（原地 ${summary.actions.update} / 无作答重建 ${summary.actions.rebuildNoSubs} / 保留作答重建 ${summary.actions.rebuildRemap}）`);
  console.log(`一致跳过 ${summary.actions.skip}`);
  console.log(`阻断需人工 ${summary.actions.skipManual}`);
  console.log(`失败 ${summary.actions.fail}`);
  console.log(`图片校验缺失 ${missingImages}`);
  console.log(`结构自检 warnings ${warningsTotal} 条 / ${warningsPapers} 卷`);
  console.log(`物理 blocked 未入库 ${blocked.length}（其中 DB 已有旧版 ${blockedInDb.length}，保持不动）`);
  console.log(`导入前全库作答：tsub ${preTotalCounts.tsub_total} / gsub ${preTotalCounts.gsub_total} / qsub ${preTotalCounts.qsub_total}`);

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
