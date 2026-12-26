/**
 * 试卷人工审核工作台 · 题目内容渲染（与前台/静态预览一致的 MDX + KaTeX 管线）。
 * 服务端渲染成 HTML 字符串返回给客户端；图片/加图按钮上带 data-rv-* 属性定位到数据库字段。
 */
import React from "react"
import { createRequire } from "node:module"
import * as jsxRuntime from "react/jsx-runtime"
import { evaluate } from "@mdx-js/mdx"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import rehypeKatex from "rehype-katex"
import fs from "node:fs"
import path from "node:path"
import { prisma } from "@/lib/prisma"
import { examImageUrlToFile } from "./pdf"

// Next 16 禁止在 Server Component 模块里静态导入 react-dom/server；改为运行时 require（仍只在 Node 服务端执行）
const nodeRequire = createRequire(`${process.cwd()}/package.json`)
const { renderToStaticMarkup } = nodeRequire("react-dom/server") as { renderToStaticMarkup: (el: React.ReactElement) => string }

export type ReviewFieldKind = "groupContent" | "content" | "answer" | "analysis" | "option"

export interface ReviewTarget {
  groupId: string
  questionId?: string | null
  optionId?: string | null
  field: ReviewFieldKind
}

export interface RenderMeta extends ReviewTarget {
  label: string
  page: string
  title: string
}

export interface ReviewIssue {
  no?: number
  code: string
  level: "error" | "warn"
  reason?: string
}

export interface ReviewHistoryView {
  canUndo: boolean
  canRedo: boolean
  undoCount: number
  redoCount: number
  undoLabel: string | null
  redoLabel: string | null
}

export interface RenderPaperResult {
  html: string
  issues: ReviewIssue[]
  groupCount: number
  questionCount: number
}

function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string))
}

// ---- 与题库前台一致的 MDX 预处理（公式拼接 / 填空标签 / 裸 < > {} 转义） ----
function needsLatexControlSeparator(left: string, right: string): boolean {
  return /\\[A-Za-z]+$/.test(left) && /^[A-Za-z]/.test(right)
}
function mergeAdjacentInlineMath(text: string): string {
  if (!text || (!text.includes("$") && !text.includes("\\$"))) return text
  type Token = { type: "text" | "inline" | "display"; value: string }
  const tokens: Token[] = []
  let plain = ""
  const flush = () => { if (plain) { tokens.push({ type: "text", value: plain }); plain = "" } }
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === "\\" && text[i + 1] === "$") { plain += "\\$"; i += 2; continue }
    if (ch === "$") {
      if (text[i + 1] === "$") {
        const end = text.indexOf("$$", i + 2)
        if (end !== -1) { flush(); tokens.push({ type: "display", value: text.slice(i, end + 2) }); i = end + 2; continue }
      } else {
        let j = i + 1
        let closed = -1
        while (j < text.length) {
          if (text[j] === "\\" && text[j + 1] === "$") { j += 2; continue }
          if (text[j] === "$") { closed = j; break }
          if (text[j] === "\n") break
          j += 1
        }
        if (closed !== -1) { flush(); tokens.push({ type: "inline", value: text.slice(i + 1, closed) }); i = closed + 1; continue }
      }
    }
    plain += ch
    i += 1
  }
  flush()
  const merged: Token[] = []
  for (const token of tokens) {
    if (token.type !== "inline") { merged.push(token); continue }
    const last = merged[merged.length - 1]
    const beforeLast = merged[merged.length - 2]
    if (last && last.type === "inline") { last.value += token.value; continue }
    if (last && last.type === "text" && /^\s*$/.test(last.value) && beforeLast && beforeLast.type === "inline") {
      if (needsLatexControlSeparator(beforeLast.value, token.value)) beforeLast.value += " "
      beforeLast.value += token.value
      merged.pop()
      continue
    }
    merged.push({ ...token })
  }
  return merged.map((token) => (token.type === "inline" ? `$${token.value}$` : token.value)).join("")
}
const NUMERIC_TAG_ATTR_RE = /<(InputLong|Input2|ClozeBlank|Blank|Input)(\b[^<>]*?)\b([A-Za-z][A-Za-z0-9-]*)=\{\s*(\d+(?:\.\d+)?)\s*\}/gi
function stringifyNumericTagAttrs(text: string): string {
  if (!text || !text.includes("={")) return text
  let out = text
  for (let i = 0; i < 8; i += 1) {
    const next = out.replace(NUMERIC_TAG_ATTR_RE, (_m, tag: string, before: string, name: string, value: string) => `<${tag}${before} ${name}="${value}"`)
    if (next === out) break
    out = next
  }
  return out
}
function selfCloseBr(text: string): string {
  if (!text || !/<br/i.test(text)) return text
  return text.replace(/<br\s*\/?>/gi, "<br />")
}
function escapeLatexBraces(input: string): string {
  const content = (input || "").replace(/<br\s*\/?>/gi, "<br />")
  let result = ""
  let inTag = 0
  let mathMode: "none" | "inline" | "display" = "none"
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i]
    if (ch === "\\" && content[i + 1] === "$" && inTag === 0) { result += "\\$"; i += 1; continue }
    if (ch === "$" && inTag === 0) {
      if (mathMode === "none") {
        if (content[i + 1] === "$") { mathMode = "display"; result += "$$"; i += 1 }
        else { mathMode = "inline"; result += "$" }
      } else if (mathMode === "inline") { mathMode = "none"; result += "$" }
      else if (content[i + 1] === "$") { mathMode = "none"; result += "$$"; i += 1 }
      else result += "$"
      continue
    }
    if (ch === "<") {
      if (mathMode !== "none") result += ch
      else if (/^<\/?[A-Za-z][A-Za-z0-9-]*(\s[^<>]*)?\/?>/.test(content.slice(i))) { inTag += 1; result += ch }
      else result += "&lt;"
    } else if (ch === ">") {
      if (mathMode !== "none") result += ch
      else if (inTag > 0) { inTag = Math.max(0, inTag - 1); result += ch }
      else result += "&gt;"
    } else if (ch === "{" && inTag === 0 && mathMode === "none") result += "\\{"
    else if (ch === "}" && inTag === 0 && mathMode === "none") result += "\\}"
    else result += ch
  }
  return result
}
const PREVIEW_BLANK_TOKEN = "\uE000RV_BLANK\uE001"
const PREVIEW_BLANK_TAG_RE = /<(Input2|InputLong|Input|AnswerBox)\b[^>]*>\s*<\/\1>|<(?:Input2|InputLong|Input|AnswerBox)\b[^>]*\/>/gi
function expandBlankTokens(text: string): string {
  let result = ""
  let inTag = 0
  let mathMode: "none" | "inline" | "display" = "none"
  for (let i = 0; i < text.length; i += 1) {
    if (text.startsWith(PREVIEW_BLANK_TOKEN, i)) {
      result += mathMode === "none" ? '<span class="blank">&nbsp;</span>' : "\\underline{\\qquad}"
      i += PREVIEW_BLANK_TOKEN.length - 1
      continue
    }
    const ch = text[i]
    if (ch === "\\" && text[i + 1] === "$" && inTag === 0) { result += "\\$"; i += 1; continue }
    if (ch === "$" && inTag === 0) {
      if (mathMode === "none") {
        if (text[i + 1] === "$") { mathMode = "display"; result += "$$"; i += 1 }
        else { mathMode = "inline"; result += "$" }
      } else if (mathMode === "inline") { mathMode = "none"; result += "$" }
      else if (mathMode === "display") {
        if (text[i + 1] === "$") { mathMode = "none"; result += "$$"; i += 1 }
        else result += "$"
      }
      continue
    }
    if (ch === "<") {
      if (mathMode !== "none") result += ch
      else if (/^<\/?[A-Za-z][A-Za-z0-9-]*(\s[^<>]*)?\/?>/.test(text.slice(i))) { inTag += 1; result += ch }
      else result += "&lt;"
    } else if (ch === ">") {
      if (mathMode !== "none") result += ch
      else if (inTag > 0) { inTag = Math.max(0, inTag - 1); result += ch }
      else result += "&gt;"
    } else result += ch
  }
  return result
}

// ---- 自动图 / 手动图统一显示宽度（手动 4px/pt；自动 PNG 约 200dpi，乘 1.44 与手动一致） ----
const AUTO_TO_MANUAL_SCALE = 4.0 / (200 / 72)
const displayWidthCache = new Map<string, number | null>()
function imageDisplayWidth(url: string): number | null {
  if (displayWidthCache.has(url)) return displayWidthCache.get(url) ?? null
  let result: number | null = null
  try {
    if (String(url).includes("_manual_")) { displayWidthCache.set(url, null); return null }
    const local = examImageUrlToFile(url)
    if (local && fs.existsSync(local)) {
      const ext = path.extname(local).toLowerCase()
      if (ext === ".svg") {
        const head = fs.readFileSync(local, "utf-8").slice(0, 4000)
        const vm = head.match(/viewBox="\s*[-0-9.]+[ ,]+[-0-9.]+[ ,]+([0-9.]+)[ ,]+([0-9.]+)\s*"/)
        if (vm) {
          const w = Number(vm[1])
          if (Number.isFinite(w) && w > 0) result = Math.max(1, Math.round(w * 4))
        } else {
          const wm = head.match(/<svg\b[^>]*\bwidth="([0-9.]+)/)
          if (wm) {
            const w = Number(wm[1])
            if (Number.isFinite(w) && w > 0) result = Math.max(1, Math.round(w * AUTO_TO_MANUAL_SCALE))
          }
        }
      } else if (ext === ".png") {
        const buf = Buffer.alloc(24)
        const fd = fs.openSync(local, "r")
        try {
          fs.readSync(fd, buf, 0, 24, 0)
          if (buf.toString("ascii", 1, 4) === "PNG") {
            const w = buf.readUInt32BE(16)
            if (w > 0) result = Math.max(1, Math.round(w * AUTO_TO_MANUAL_SCALE))
          }
        } finally {
          fs.closeSync(fd)
        }
      }
    }
  } catch {}
  displayWidthCache.set(url, result)
  return result
}

function scanImages(raw: string) {
  const srcs: string[] = []
  const re = /!\[([^\]]*)\]\(([^)]+)\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw))) srcs.push(m[2].trim())
  const counts = new Map<string, number>()
  const queues = new Map<string, { src: string; occ: number; imgIndex: number; imgTotal: number }[]>()
  for (let i = 0; i < srcs.length; i += 1) {
    const src = srcs[i]
    const occ = counts.get(src) ?? 0
    counts.set(src, occ + 1)
    if (!queues.has(src)) queues.set(src, [])
    queues.get(src)!.push({ src, occ, imgIndex: i, imgTotal: srcs.length })
  }
  return queues
}

const renderCache = new Map<string, { html: string; error?: boolean }>()

async function renderMarkdown(raw: string, meta: RenderMeta): Promise<{ html: string; error?: boolean }> {
  if (!raw || !String(raw).trim()) return { html: "" }
  const cacheKey = `${meta.groupId}|${meta.questionId ?? ""}|${meta.optionId ?? ""}|${meta.field}|${meta.label}|${meta.page}|${raw}`
  const cached = renderCache.get(cacheKey)
  if (cached) return cached
  const queues = scanImages(raw)
  const pop = (src: string) => {
    const q = queues.get(src)
    if (q && q.length) return q.shift()!
    const clean = (() => { try { return decodeURIComponent(src) } catch { return src } })()
    if (clean !== src) {
      const q2 = queues.get(clean)
      if (q2 && q2.length) return q2.shift()!
    }
    return { src, occ: 0, imgIndex: 0, imgTotal: 1 }
  }
  const makeImg = (fieldOverride?: ReviewFieldKind, optionOverride?: string | null) => {
    const ImageComp = (props: Record<string, unknown>) => {
      const src = String(props.src ?? "")
      const alt = props.alt == null ? "" : String(props.alt)
      const a = pop(src)
      const w = imageDisplayWidth(a.src)
      const style = w ? { width: `${w}px`, height: "auto" } : undefined
      return React.createElement("img", {
        src,
        alt,
        style,
        className: "rv-clickable-img",
        "data-rv-hit": "1",
        "data-rv-title": meta.title,
        "data-rv-label": meta.label,
        "data-rv-group": meta.groupId,
        "data-rv-question": meta.questionId ?? "",
        "data-rv-field": fieldOverride ?? meta.field,
        "data-rv-option": optionOverride ?? meta.optionId ?? "",
        "data-rv-old": a.src,
        "data-rv-occ": a.occ,
        "data-rv-imgindex": a.imgIndex,
        "data-rv-imgtotal": a.imgTotal,
        "data-rv-page": meta.page,
        title: "点击替换此图片（从原卷 PDF 重新框选）",
      })
    }
    return ImageComp
  }
  const Blank = () => React.createElement("span", { className: "blank" }, "\u00a0")
  const components: Record<string, unknown> = {
    img: makeImg(),
    QImg: makeImg("content"),
    Input: Blank,
    Input2: Blank,
    InputLong: Blank,
    Blank: Blank,
    ClozeBlank: Blank,
    AnswerBox: Blank,
    Dot: (props: { children?: React.ReactNode }) => React.createElement("span", { className: "rv-dot" }, props.children),
    U: (props: { children?: React.ReactNode }) => React.createElement("u", null, props.children),
    Superscript: (props: { children?: React.ReactNode }) => React.createElement("sup", null, props.children),
  }
  try {
    let s = String(raw || "")
    s = s.replace(PREVIEW_BLANK_TAG_RE, PREVIEW_BLANK_TOKEN)
    s = s.replace(/<\/?(?:Input2|InputLong|Input|AnswerBox)\b[^>]*>/gi, "")
    s = stringifyNumericTagAttrs(mergeAdjacentInlineMath(selfCloseBr(s)))
    s = escapeLatexBraces(s)
    s = expandBlankTokens(s)
    const mod = await evaluate(s, {
      Fragment: React.Fragment,
      jsx: jsxRuntime.jsx,
      jsxs: jsxRuntime.jsxs,
      jsxDEV: (jsxRuntime as unknown as { jsxDEV?: (type: unknown, props: unknown, key?: unknown) => unknown }).jsxDEV,
      remarkPlugins: [[remarkGfm, { singleTilde: false }], remarkMath],
      rehypePlugins: [rehypeKatex],
    })
    let html = renderToStaticMarkup(React.createElement(mod.default as React.ComponentType<any>, { components }))
    html = html.replace(/<link[^>]*rel="preload"[^>]*>/g, "")
    const res = { html }
    renderCache.set(cacheKey, res)
    return res
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 300)
    const res = { html: `<div class="render-fallback"><div class="render-fallback-note">MDX 渲染失败，以下为原文（${esc(message)}）</div><pre>${esc(raw)}</pre></div>`, error: true }
    renderCache.set(cacheKey, res)
    return res
  }
}

function parseGroupNo(title: string): number | null {
  const m = String(title || "").match(/第\s*(\d+)\s*题/)
  return m ? Number(m[1]) : null
}

function addButton(meta: RenderMeta, text: string, suffix = ""): string {
  const label = `${meta.label}${suffix}`
  return `<button type="button" class="rv-add-btn" data-rv-add="1" data-rv-title="${esc(meta.title)}" data-rv-label="${esc(label)}" data-rv-group="${esc(meta.groupId)}" data-rv-question="${esc(meta.questionId ?? "")}" data-rv-field="${esc(meta.field)}" data-rv-option="${esc(meta.optionId ?? "")}" data-rv-page="${esc(meta.page)}">＋ ${esc(text)}</button>`
}

interface PaperWithGroups {
  id: string
  title: string
  subject: string
  reviewStatus: string
  groups: {
    id: string
    title: string
    content: string
    questionType: string
    category: string
    score: number
    questions: {
      id: string
      questionType: string
      content: string
      options: unknown
      answer: string
      analysis: string | null
      score: number
    }[]
  }[]
}

function loadIssues(title: string): ReviewIssue[] {
  try {
    const dir = path.join(process.env.PAPER_REVIEW_AUTO_ROOT || "/home/gxwtf/jingshibang_auto_2021_2025")
    const status = JSON.parse(fs.readFileSync(path.join(dir, "batch-2021-2025-status.json"), "utf-8")) as { papers: Record<string, any> }
    const info = Object.values(status.papers || {}).find((p: any) => p?.title === title)
    if (!info) return []
    const fidelityPath = path.join(dir, String(info.type), String(info.subject), `${title}.fidelity.json`)
    if (!fs.existsSync(fidelityPath)) return []
    const fidelity = JSON.parse(fs.readFileSync(fidelityPath, "utf-8"))
    const issues = Array.isArray(fidelity?.quality_gate?.issues) ? fidelity.quality_gate.issues : []
    return issues.map((i: any) => ({
      no: typeof i.no === "number" ? i.no : undefined,
      code: String(i.code || ""),
      level: i.level === "error" || i.blocking ? "error" : "warn",
      reason: i.reason ? String(i.reason) : undefined,
    }))
  } catch {
    return []
  }
}

export async function renderReviewPaperFromData(paper: PaperWithGroups): Promise<RenderPaperResult> {
  const title = paper.title
  const issues = loadIssues(title)
  let questionCount = 0
  // 题目页码提示（fidelity source_pages 第一页）
  const pageHintByNo = new Map<number, number>()
  try {
    const dir = path.join(process.env.PAPER_REVIEW_AUTO_ROOT || "/home/gxwtf/jingshibang_auto_2021_2025")
    const status = JSON.parse(fs.readFileSync(path.join(dir, "batch-2021-2025-status.json"), "utf-8")) as { papers: Record<string, any> }
    const info = Object.values(status.papers || {}).find((p: any) => p?.title === title)
    if (info) {
      const fp = path.join(dir, String(info.type), String(info.subject), `${title}.fidelity.json`)
      if (fs.existsSync(fp)) {
        const fid = JSON.parse(fs.readFileSync(fp, "utf-8"))
        for (const q of fid?.questions || []) {
          const p = Array.isArray(q?.source_pages) && q.source_pages.length ? Number(q.source_pages[0]) : NaN
          if (Number.isFinite(p) && p >= 1) pageHintByNo.set(Number(q.no), p - 1)
        }
      }
    }
  } catch {}

  const sectionsHtml: string[] = []
  for (const group of paper.groups) {
    const shortLabel = group.title.includes("·") ? group.title.slice(group.title.lastIndexOf("·") + 1) : group.title
    const groupNo = parseGroupNo(shortLabel) ?? parseGroupNo(group.title)
    const isChoice = group.questionType.includes("choice") || group.category === "选择"
    const isExperiment = group.questionType === "physics-fill" || (group.content.trim() !== "" && group.questions.every((q) => !q.content.trim()))
    const groupPage = groupNo != null && pageHintByNo.has(groupNo) ? String(pageHintByNo.get(groupNo)) : ""
    const contentMeta: RenderMeta = {
      groupId: group.id, questionId: null, optionId: null, field: "groupContent",
      label: `${groupNo != null ? `第${groupNo}题` : shortLabel} · 题组说明`, page: groupPage, title,
    }
    const groupHtml = (await renderMarkdown(group.content || "", contentMeta)).html
    const parts: string[] = []
    if (groupHtml) {
      parts.push(`<div class="rv-md rv-group-content">${groupHtml}</div>`)
      parts.push(`<div class="rv-tools">${addButton(contentMeta, "题组 / 实验题图片")}</div>`)
    }
    if (isExperiment) {
      const answerRows: string[] = []
      for (let qi = 0; qi < group.questions.length; qi += 1) {
        const q = group.questions[qi]
        questionCount += 1
        const meta: RenderMeta = {
          groupId: group.id, questionId: q.id, optionId: null, field: "answer",
          label: `${groupNo != null ? `第${groupNo}题 · ` : ""}第${qi + 1}空参考答案`, page: groupPage, title,
        }
        const html = (await renderMarkdown(q.answer || "", meta)).html
        if (!html) continue
        answerRows.push(`<div class="rv-ans-line" data-rv-qid="${esc(q.id)}"><span class="rv-ans-no">（${qi + 1}）</span><div class="rv-md rv-ans-content">${html}</div></div><div class="rv-tools rv-tools-inline">${addButton(meta, "添加本空答案图片")}</div>`)
      }
      if (answerRows.length) parts.push(`<div class="rv-ans-list"><h4>参考答案（按空）</h4>${answerRows.join("")}</div>`)
    } else {
      for (let qi = 0; qi < group.questions.length; qi += 1) {
        const q = group.questions[qi]
        questionCount += 1
        const displayNo = isChoice ? qi + 1 : (groupNo ?? qi + 1)
        const qLabel = `第${displayNo}题`
        const pageNo = Number.isFinite(displayNo) && pageHintByNo.has(displayNo) ? String(pageHintByNo.get(displayNo)) : groupPage
        const baseMeta = (field: ReviewFieldKind, optionId: string | null = null, suffix = ""): RenderMeta => ({
          groupId: group.id, questionId: q.id, optionId, field, label: `${qLabel}${suffix}`, page: pageNo, title,
        })
        const stemHtml = (await renderMarkdown(q.content || "", baseMeta("content", null, " · 题干"))).html
        const opts = Array.isArray(q.options) ? (q.options as { id?: unknown; label?: unknown }[]) : []
        let optsHtml = ""
        if (opts.length) {
          const cells: string[] = []
          for (const o of opts) {
            const oid = String(o?.id ?? "")
            const raw = String(o?.label ?? "")
            const r = await renderMarkdown(raw, baseMeta("option", oid, ` · 选项${oid.toUpperCase()}`))
            cells.push(`<div class="rv-opt"><span class="rv-opt-id">${esc(oid.toUpperCase())}.</span><div class="rv-md rv-opt-body">${r.html}</div></div>`)
          }
          optsHtml = `<div class="rv-options">${cells.join("")}</div>`
        }
        const answerHtml = q.answer ? (await renderMarkdown(q.answer, baseMeta("answer", null, " · 参考答案"))).html : ""
        const analysisHtml = q.analysis ? (await renderMarkdown(q.analysis, baseMeta("analysis", null, " · 解析"))).html : ""
        const tools = `<div class="rv-tools">${addButton(baseMeta("content", null, " · 题干 · 添加图片"), "题干图片")}${addButton(baseMeta("answer", null, " · 参考答案 · 添加图片"), "答案图片")}${addButton(baseMeta("analysis", null, " · 解析 · 添加图片"), "解析图片")}</div>`
        parts.push(`<article class="rv-q-card" data-rv-qid="${esc(q.id)}" id="rv-q-${displayNo}">
          <div class="rv-q-no">${displayNo}</div>
          ${stemHtml ? `<div class="rv-md rv-q-stem">${stemHtml}</div>` : ""}
          ${optsHtml}
          ${answerHtml ? `<details class="rv-ans-block" open><summary>参考答案</summary><div class="rv-md">${answerHtml}</div></details>` : ""}
          ${analysisHtml ? `<details class="rv-ans-block"><summary>解析</summary><div class="rv-md">${analysisHtml}</div></details>` : ""}
          ${tools}
        </article>`)
      }
    }
    sectionsHtml.push(`<section class="rv-paper-section" id="rv-group-${esc(group.id)}">
      <div class="rv-section-head">
        <h2>${esc(shortLabel)}<span class="rv-sec-score">${group.score != null ? `${Math.round(Number(group.score) * 100) / 100} 分` : ""}</span></h2>
        <a class="rv-edit-link" href="/admin/questions/${esc(group.id)}" target="_blank" rel="noreferrer">编辑题组文字 / 分值 / 标签 ↗</a>
      </div>
      ${parts.join("\n")}
    </section>`)
  }
  return { html: sectionsHtml.join("\n"), issues, groupCount: paper.groups.length, questionCount }
}

export async function renderReviewPaper(paperId: string): Promise<RenderPaperResult> {
  const paper = await prisma.testPaper.findUnique({
    where: { id: paperId },
    include: { paperItems: { orderBy: { orderIndex: "asc" } } },
  })
  if (!paper) throw new Error("试卷不存在")
  const groupIds = paper.paperItems.filter((i) => i.itemType === "questionGroup").map((i) => i.itemId)
  const groups = await prisma.questionGroup.findMany({
    where: { id: { in: groupIds } },
    include: { groupItems: { orderBy: { orderIndex: "asc" }, include: { question: true } } },
  })
  const groupMap = new Map(groups.map((g) => [g.id, g]))
  const orderedGroups = groupIds
    .map((id) => groupMap.get(id))
    .filter((g): g is NonNullable<typeof g> => Boolean(g))
    .map((g) => ({
      id: g.id,
      title: g.title,
      content: g.content,
      questionType: g.questionType,
      category: g.category,
      score: g.score,
      questions: g.groupItems.map((gi) => ({
        id: gi.question.id,
        questionType: gi.question.questionType,
        content: gi.question.content,
        options: gi.question.options,
        answer: gi.question.answer,
        analysis: gi.question.analysis,
        score: gi.question.score,
      })),
    }))
  return renderReviewPaperFromData({
    id: paper.id,
    title: paper.title,
    subject: paper.subject,
    reviewStatus: paper.reviewStatus,
    groups: orderedGroups,
  })
}

export function formatHistoryLabels(undoStack: unknown, redoStack: unknown): ReviewHistoryView {
  const undo = Array.isArray(undoStack) ? undoStack : []
  const redo = Array.isArray(redoStack) ? redoStack : []
  return {
    canUndo: undo.length > 0,
    canRedo: redo.length > 0,
    undoCount: undo.length,
    redoCount: redo.length,
    undoLabel: undo.length ? String((undo[undo.length - 1] as any)?.label || "") : null,
    redoLabel: redo.length ? String((redo[redo.length - 1] as any)?.label || "") : null,
  }
}

export function escapeHtml(s: unknown): string {
  return esc(s)
}
