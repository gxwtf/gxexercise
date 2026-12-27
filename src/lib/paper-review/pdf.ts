/**
 * 试卷人工审核工作流 · PDF 工具。
 * 通过本机 Python（PyMuPDF）渲染原卷页面 / 裁剪 SVG，并读取卷名对应的原卷 PDF 路径。
 */
import { execFile } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

export const AUTO_ROOT = process.env.PAPER_REVIEW_AUTO_ROOT || "/home/gxwtf/jingshibang_auto_2021_2025"
export const MD_ROOT = process.env.EXAM_IMAGE_ROOT || "/home/gxwtf/jingshibang/output_docx_to_md"
export const REVIEW_BATCH = "auto-2021-2025-blocked"
const STATUS_FILE = path.join(AUTO_ROOT, "batch-2021-2025-status.json")
const PYTHON = process.env.PAPER_REVIEW_PYTHON || "/home/gxwtf/math-question-bank/venv/bin/python"
const PDF_TOOL = path.join(process.cwd(), "scripts/paper_review_pdf.py")
const PAGE_CACHE_DIR = path.join(process.cwd(), ".cache", "review-pdf")

export interface ReviewSourceMeta {
  title: string
  type: string
  subject: string
  year?: number
  sourcePdf: string
  fidelityPath: string
  statusInfo?: Record<string, unknown>
}

let sourceMetaCache: Map<string, ReviewSourceMeta> | null = null

export function loadSourceMetaMap(): Map<string, ReviewSourceMeta> {
  if (sourceMetaCache) return sourceMetaCache
  const map = new Map<string, ReviewSourceMeta>()
  try {
    const status = JSON.parse(fs.readFileSync(STATUS_FILE, "utf-8")) as { papers: Record<string, any> }
    for (const info of Object.values(status.papers || {})) {
      const title = String(info?.title || "")
      const type = String(info?.type || "")
      const subject = String(info?.subject || "")
      if (!title || !type || !subject) continue
      const sourcePdf = String(info?.source_pdf || "")
      if (!sourcePdf || !fs.existsSync(sourcePdf)) continue
      map.set(title, {
        title,
        type,
        subject,
        year: typeof info?.year === "number" ? info.year : undefined,
        sourcePdf,
        fidelityPath: path.join(AUTO_ROOT, type, subject, `${title}.fidelity.json`),
        statusInfo: info,
      })
    }
  } catch (error) {
    console.error("[paper-review] 读取 batch status 失败:", error)
  }
  sourceMetaCache = map
  return map
}

export function findReviewSourceMeta(title: string, fallbackTitle?: string | null): ReviewSourceMeta | null {
  const map = loadSourceMetaMap()
  const hit = map.get(title)
  if (hit) return hit
  // 试卷管理里改过标题时，用导入时保留下来的来源（原卷名）兜底找源 PDF
  if (fallbackTitle) {
    const bySource = map.get(fallbackTitle)
    if (bySource) return bySource
  }
  return null
}

export async function pdfMeta(pdfPath: string): Promise<{ pages: number; width: number; height: number }> {
  const { stdout } = await execFileAsync(PYTHON, [PDF_TOOL, "meta", pdfPath], { timeout: 20000, maxBuffer: 4 * 1024 * 1024 })
  const parsed = JSON.parse(String(stdout))
  if (!parsed?.ok) throw new Error(parsed?.error || "读取 PDF 元信息失败")
  return { pages: Number(parsed.pages), width: Number(parsed.width), height: Number(parsed.height) }
}

export async function renderPdfPagePng(pdfPath: string, pageIndex: number, dpi: number): Promise<Buffer> {
  if (!Number.isInteger(pageIndex) || pageIndex < 0) throw new Error("页码无效")
  if (!Number.isInteger(dpi) || dpi < 30 || dpi > 300) throw new Error("DPI 超出范围")
  fs.mkdirSync(PAGE_CACHE_DIR, { recursive: true })
  const key = crypto.createHash("sha1").update(`${pdfPath}|${fs.statSync(pdfPath).mtimeMs}|${pageIndex}|${dpi}`).digest("hex")
  const cacheFile = path.join(PAGE_CACHE_DIR, `${key}.png`)
  if (fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile)
  const { stdout } = await execFileAsync(PYTHON, [PDF_TOOL, "page", pdfPath, String(pageIndex), String(dpi)], {
    timeout: 30000,
    maxBuffer: 64 * 1024 * 1024,
    encoding: "buffer",
  })
  const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout as unknown as ArrayBuffer)
  const tmp = `${cacheFile}.tmp.${process.pid}`
  fs.writeFileSync(tmp, buf)
  fs.renameSync(tmp, cacheFile)
  return buf
}

export async function cropPdfToSvg(
  pdfPath: string,
  pageIndex: number,
  rect: { x0: number; y0: number; x1: number; y1: number },
): Promise<Buffer> {
  if (!Number.isInteger(pageIndex) || pageIndex < 0) throw new Error("页码无效")
  const args = [PDF_TOOL, "crop", pdfPath, String(pageIndex), String(rect.x0), String(rect.y0), String(rect.x1), String(rect.y1)]
  try {
    const { stdout } = await execFileAsync(PYTHON, args, { timeout: 30000, maxBuffer: 32 * 1024 * 1024, encoding: "buffer" })
    return Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout as unknown as ArrayBuffer)
  } catch (error: any) {
    let message = error?.message || "从 PDF 提取区域失败"
    const stderr = Buffer.isBuffer(error?.stderr) ? error.stderr.toString("utf-8") : String(error?.stderr || "")
    try {
      const parsed = JSON.parse(stderr.trim().split("\n").pop() || "{}")
      if (parsed?.error) message = parsed.error
    } catch {}
    throw new Error(message)
  }
}

export function encodeExamUrlPath(raw: string): string {
  return raw.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29")
}

/** /exam-images/... URL → 本地文件路径（同时处理 URL 编码） */
export function examImageUrlToFile(url: string): string | null {
  const clean = String(url || "").split(/[?#]/)[0]
  if (!clean.startsWith("/exam-images/")) return null
  try {
    const rel = clean.slice("/exam-images/".length).split("/").map((seg) => decodeURIComponent(seg)).join("/")
    return path.join(MD_ROOT, rel)
  } catch {
    return null
  }
}

export function examImageUrlFor(type: string, subject: string, title: string, filename: string): string {
  return encodeExamUrlPath(`/exam-images/${type}/${subject}/${title}/images/${filename}`)
}

export function examImageDir(type: string, subject: string, title: string): string {
  return path.join(MD_ROOT, type, subject, title, "images")
}
