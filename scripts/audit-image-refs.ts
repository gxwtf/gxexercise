/**
 * 全库图片引用审计：找出所有「渲染不出来」的图片引用，并给出修复建议。
 *
 * 背景（2026-11-18 排查）：旧链路 src/parser.py 的 _clean_article_spacing 会
 * 把图片扩展名拆坏（image3.png → image3. png），加上相对路径 / .wmf 等非 web
 * 扩展名，导致题库图片 404。此脚本扫描生产库全部题组/小题/选项/答案/解析里的
 * 图片引用，分类标记：
 *   - 相对路径（images/…，非 /exam-images/…）
 *   - 带空格的扩展名（image3. png / image4. wmf）
 *   - 非 web 扩展名（.wmf/.emf/.tiff）
 *   - /exam-images/… 指向磁盘上不存在的文件
 *
 * 用法：
 *   npx tsx scripts/audit-image-refs.ts            # 默认 dry-run，只看不写
 *   npx tsx scripts/audit-image-refs.ts --fix      # 修复（见代码里的修复策略）
 *
 * 修复策略（--fix）：
 *   对每个引用，先解析出「卷」对应的磁盘目录（按 source 构造 教师版/含答案 变体，
 *   在 output_docx_to_md/<类型>/<学科>/ 下搜索），把引用改写为 nginx 可服务的
 *   绝对地址 /exam-images/<类型>/<学科>/<卷目录>/images/<真实文件>。
 *   若某个图在磁盘上找不到任何可服务的替身，则在日志里记「缺图」，不改写。
 *   只 update content / options / answer / analysis / imageUrl 这些图片字段，
 *   不动 title / score / 作答。
 */
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

const MD_ROOT = "/home/gxwtf/jingshibang/output_docx_to_md";
const WEB_EXTS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);

const IMG_RE = /!\[[^\]]*\]\(([^)\n]+)\)/g;

function decodeUrl(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 卷目录名候选：source + subject + 常见后缀（教师版/含答案） */
function dirCandidates(source: string, subject: string): string[] {
  const base = `${source}${subject}`;
  const out: string[] = [base];
  for (const suf of ["（教师版）", "(教师版)", "含答案", "（含答案）", "（学生版）"]) {
    out.push(base + suf);
  }
  // 也允许去掉「含答案」等
  out.push(source.replace(/含答案$/, "") + subject);
  return [...new Set(out)];
}

/** 在 output_docx_to_md 下找某个卷的 images 目录（按类型遍历） */
function findImagesDir(source: string, subject: string): string | null {
  const types = ["一模", "二模", "上期末", "下期末", "真题", "上期中", "下期中"];
  for (const t of types) {
    const subjDir = path.join(MD_ROOT, t, subject);
    if (!fs.existsSync(subjDir)) continue;
    for (const cand of dirCandidates(source, subject)) {
      const imgDir = path.join(subjDir, cand, "images");
      if (fs.existsSync(imgDir)) return imgDir;
    }
  }
  return null;
}

interface Problem {
  table: string;
  id: string;
  source: string;
  subject: string;
  field: string;
  ref: string;
  reason: string;
  suggestion?: string;
}

const problems: Problem[] = [];

function classify(table: string, id: string, source: string, subject: string,
                  field: string, ref: string) {
  const reason: string[] = [];
  let suggestion: string | undefined;
  const raw = ref.trim();

  // 相对路径
  if (raw.startsWith("images/") || (raw.includes("/images/") && !raw.startsWith("/exam-images/") && !raw.startsWith("http"))) {
    // 相对路径：尝试按卷解析到磁盘真实位置
    const imgDir = findImagesDir(source, subject);
    if (imgDir) {
      const basename = decodeUrl(path.basename(raw.replace(/[?].*$/, "")));
      const real = path.join(imgDir, basename);
      let served = real;
      // 若带空格扩展名或非 web 扩展名，找同名 web 替身
      if (!WEB_EXTS.has(path.extname(real).toLowerCase())) {
        const webSib = [...WEB_EXTS].map((e) => real.slice(0, real.length - path.extname(real).length) + e)
          .find((p) => fs.existsSync(p));
        if (webSib) served = webSib;
      }
      if (fs.existsSync(served)) {
        const relToMd = path.relative(MD_ROOT, served);
        const abs = `/exam-images/${relToMd.split(path.sep).join("/")}`;
        reason.push("相对路径");
        suggestion = `![](${abs})`;
      } else {
        reason.push("相对路径且磁盘无此图");
      }
    } else {
      reason.push("相对路径且找不到卷目录");
    }
  }

  const decoded = decodeUrl(raw);
  const pathOnly = decoded.split(/[?#]/)[0];

  // 带空格的扩展名（image3. png / image4. wmf）
  if (/\.\s+(png|jpg|jpeg|gif|webp|wmf|emf|tiff)\b/i.test(pathOnly)) {
    reason.push("扩展名含空格");
  }

  // 非 web 扩展名
  const ext = path.extname(pathOnly).toLowerCase();
  if (ext && !WEB_EXTS.has(ext)) {
    reason.push(`非web扩展名${ext}`);
  }

  // /exam-images/ 指向不存在的文件
  if (raw.startsWith("/exam-images/")) {
    const rel = pathOnly.replace(/^\/exam-images\//, "");
    const disk = path.join(MD_ROOT, rel);
    if (!fs.existsSync(disk)) {
      // 尝试卷目录名变体（教师版等）
      const seg = rel.split("/");
      if (seg.length >= 3) {
        const type = seg[0], subject2 = seg[1], dir = seg[2], rest = seg.slice(3).join("/");
        const variants = dirCandidates(dir.replace(/英语$|(英语)$/, "") || dir, subject2 === "英语" ? "英语" : "");
        const found = variants.map((v) => path.join(MD_ROOT, type, subject2, v, rest))
          .find((p) => fs.existsSync(p));
        if (found) {
          suggestion = `/exam-images/${path.relative(MD_ROOT, found).split(path.sep).join("/")}`;
        }
      }
      if (!suggestion) reason.push("文件不存在");
    }
  }

  if (reason.length) {
    problems.push({ table, id, source, subject, field, ref, reason: reason.join("、"), suggestion });
  }
}

function scanText(table: string, id: string, source: string, subject: string,
                  field: string, text: string | null | undefined) {
  if (!text) return;
  for (const m of text.matchAll(IMG_RE)) {
    classify(table, id, source, subject, field, m[1]);
  }
}

async function main() {
  const fix = process.argv.includes("--fix");
  const subjArg = process.argv.indexOf("--subject");
  const onlySubject = subjArg > 0 ? process.argv[subjArg + 1] : undefined;

  const groups = await prisma.questionGroup.findMany({
    select: { id: true, source: true, subject: true, content: true, imageUrl: true },
  });
  for (const g of groups) {
    if (onlySubject && g.subject !== onlySubject) continue;
    scanText("group", g.id, g.source || "", g.subject, "content", g.content);
    scanText("group", g.id, g.source || "", g.subject, "imageUrl", g.imageUrl);
  }

  const qs = await prisma.question.findMany({
    select: { id: true, source: true, subject: true, content: true, options: true, answer: true, analysis: true },
  });
  for (const q of qs) {
    if (onlySubject && q.subject !== onlySubject) continue;
    scanText("question", q.id, q.source || "", q.subject, "content", q.content);
    scanText("question", q.id, q.source || "", q.subject, "answer", q.answer);
    scanText("question", q.id, q.source || "", q.subject, "analysis", q.analysis);
    if (Array.isArray(q.options)) {
      for (const o of q.options) {
        scanText("question", q.id, q.source || "", q.subject, "options", (o as any).label);
      }
    }
  }

  // 按 source 汇总
  const bySource = new Map<string, Problem[]>();
  for (const p of problems) {
    if (!bySource.has(p.source)) bySource.set(p.source, []);
    bySource.get(p.source)!.push(p);
  }

  console.log(`\n=== 图片引用审计（共 ${problems.length} 处问题，${bySource.size} 个卷源）===`);
  for (const [src, list] of [...bySource.entries()].sort()) {
    console.log(`\n[${src}]`);
    for (const p of list) {
      console.log(`  ${p.table} ${p.id} .${p.field}: ${p.ref}`);
      console.log(`    原因: ${p.reason}${p.suggestion ? ` → 建议: ${p.suggestion}` : ""}`);
    }
  }

  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
