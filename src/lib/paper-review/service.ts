/**
 * 试卷人工审核工作台 · 数据库编辑操作 / 撤销重做 / 通过发布。
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { Prisma } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"
import {
  cropPdfToSvg,
  encodeExamUrlPath,
  examImageDir,
  examImageUrlFor,
  findReviewSourceMeta,
  REVIEW_BATCH,
} from "./pdf"
import {
  formatHistoryLabels,
  renderReviewPaper,
  type RenderPaperResult,
  type ReviewFieldKind,
  type ReviewHistoryView,
  type ReviewTarget,
} from "./render"

export interface HistoryPatch {
  id: string
  time: number
  action: "replace" | "delete" | "add" | "reorder"
  target: ReviewTarget
  label: string
  before: string
  after: string
  createdImage?: string | null
}

export interface OperationResult {
  message: string
  history: ReviewHistoryView
  rendered: RenderPaperResult
}

function shortId() {
  return crypto.randomBytes(4).toString("hex")
}

interface ImageToken { start: number; end: number; alt: string; src: string; raw: string }

function parseImageTokens(text: string): ImageToken[] {
  const out: ImageToken[] = []
  let i = 0
  while (i < text.length) {
    const k = text.indexOf("![", i)
    if (k < 0) break
    const m = text.indexOf("](", k + 2)
    if (m < 0) break
    let j = m + 2
    let depth = 0
    let end = -1
    while (j < text.length) {
      const ch = text[j]
      if (ch === "\n") break
      if (ch === "(") depth += 1
      else if (ch === ")") {
        if (depth === 0) { end = j; break }
        depth -= 1
      }
      j += 1
    }
    if (end < 0) { i = m + 2; continue }
    out.push({ start: k, end: end + 1, alt: text.slice(k + 2, m), src: text.slice(m + 2, end).trim(), raw: text.slice(k, end + 1) })
    i = end + 1
  }
  return out
}

function findToken(tokens: ImageToken[], oldImage: string, occurrence: number): ImageToken {
  const hits = tokens.filter((t) => t.src === oldImage)
  if (!hits.length || occurrence < 0 || occurrence >= hits.length) throw new Error("没有找到要操作的图片引用（可能已被修改，请刷新后重试）")
  return hits[occurrence]
}

function replaceImage(text: string, oldImage: string, occurrence: number, newUrl: string): string {
  const t = findToken(parseImageTokens(text), oldImage, occurrence)
  return text.slice(0, t.start) + `![${t.alt}](${newUrl})` + text.slice(t.end)
}

function deleteImage(text: string, oldImage: string, occurrence: number): string {
  const t = findToken(parseImageTokens(text), oldImage, occurrence)
  let updated = text.slice(0, t.start) + text.slice(t.end)
  updated = updated.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim()
  return updated
}

function appendImage(text: string, newUrl: string, field: ReviewFieldKind): string {
  const md = `![](${newUrl})`
  if (field === "option") return text.trim() ? `${text.trimEnd()} ${md}` : md
  return text.trim() ? `${text.trimEnd()}\n\n${md}` : md
}

function reorderImage(text: string, oldImage: string, occurrence: number, direction: "up" | "down"): string {
  const tokens = parseImageTokens(text)
  const same = tokens.map((t, i) => (t.src === oldImage ? i : -1)).filter((i) => i >= 0)
  if (occurrence < 0 || occurrence >= same.length) throw new Error("没有找到要移动的图片引用（可能已被修改，请刷新后重试）")
  const idx = same[occurrence]
  const swap = direction === "up" ? idx - 1 : idx + 1
  if (swap < 0) throw new Error("这已经是第一张图片")
  if (swap >= tokens.length) throw new Error("这已经是最后一张图片")
  const a = tokens[Math.min(idx, swap)]
  const b = tokens[Math.max(idx, swap)]
  return text.slice(0, a.start) + b.raw + text.slice(a.end, b.start) + a.raw + text.slice(b.end)
}

type DbClient = Prisma.TransactionClient | typeof prisma

function targetKey(target: ReviewTarget): string {
  return `${target.groupId}|${target.questionId ?? ""}|${target.optionId ?? ""}|${target.field}`
}

async function validateTargetInPaper(paperId: string, target: ReviewTarget) {
  if (!target?.groupId) throw new Error("缺少题组信息")
  const item = await prisma.paperItem.findFirst({ where: { paperId, itemId: target.groupId, itemType: "questionGroup" }, select: { id: true } })
  if (!item) throw new Error("目标题组不属于该试卷")
  if (target.field !== "groupContent") {
    if (!target.questionId) throw new Error("缺少单题信息")
    const gi = await prisma.groupItem.findFirst({ where: { groupId: target.groupId, questionId: target.questionId }, select: { id: true } })
    if (!gi) throw new Error("目标单题不属于该题组")
    if (target.field === "option" && !target.optionId) throw new Error("缺少选项信息")
  }
}

async function readFieldValue(db: DbClient, target: ReviewTarget): Promise<string> {
  if (target.field === "groupContent") {
    const g = await db.questionGroup.findUnique({ where: { id: target.groupId }, select: { content: true } })
    if (!g) throw new Error("题组不存在")
    return g.content ?? ""
  }
  const q = await db.question.findUnique({ where: { id: target.questionId! }, select: { content: true, answer: true, analysis: true, options: true } })
  if (!q) throw new Error("单题不存在")
  if (target.field === "content") return q.content ?? ""
  if (target.field === "answer") return q.answer ?? ""
  if (target.field === "analysis") return q.analysis ?? ""
  const opts = Array.isArray(q.options) ? (q.options as { id?: unknown; label?: unknown }[]) : []
  const opt = opts.find((o) => String(o?.id ?? "") === target.optionId)
  if (!opt) throw new Error("选项不存在")
  return typeof opt.label === "string" ? opt.label : opt.label == null ? "" : String(opt.label)
}

async function writeFieldValue(db: DbClient, target: ReviewTarget, value: string) {
  if (target.field === "groupContent") {
    await db.questionGroup.update({ where: { id: target.groupId }, data: { content: value } })
    return
  }
  if (target.field !== "option") {
    const data = target.field === "content" ? { content: value } : target.field === "answer" ? { answer: value } : { analysis: value }
    await db.question.update({ where: { id: target.questionId! }, data })
    return
  }
  const q = await db.question.findUnique({ where: { id: target.questionId! }, select: { options: true } })
  if (!q) throw new Error("单题不存在")
  const opts = Array.isArray(q.options) ? (q.options as { id?: unknown; label?: unknown }[]).map((o) => ({ id: String(o?.id ?? ""), label: typeof o?.label === "string" ? o.label : o?.label == null ? "" : String(o.label) })) : []
  const idx = opts.findIndex((o) => o.id === target.optionId)
  if (idx < 0) throw new Error("选项不存在")
  opts[idx] = { ...opts[idx], label: value }
  await db.question.update({ where: { id: target.questionId! }, data: { options: opts as Prisma.InputJsonValue } })
}

export async function getReviewHistory(paperId: string): Promise<ReviewHistoryView> {
  const state = await prisma.paperReviewState.findUnique({ where: { paperId } })
  return formatHistoryLabels(state?.undoStack, state?.redoStack)
}

function toJsonArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : []
}

export interface CropPayload {
  pageIndex: number
  rect: { x0: number; y0: number; x1: number; y1: number }
}

function validateRect(rect: unknown): CropPayload["rect"] {
  const r = rect as Record<string, unknown> | null
  const vals = ["x0", "y0", "x1", "y1"].map((k) => Number(r?.[k]))
  if (vals.some((v) => !Number.isFinite(v) || v < 0 || v > 100)) throw new Error("框选坐标无效")
  const [x0, y0, x1, y1] = vals
  if (!(x1 > x0 && y1 > y0)) throw new Error("框选区域不能为空")
  if (x1 - x0 < 0.3 || y1 - y0 < 0.3) throw new Error("框选区域太小，请重新框选")
  return { x0, y0, x1, y1 }
}

export type ReviewOperationPayload =
  | { action: "replace"; target: ReviewTarget; label?: string; oldImage: string; occurrence: number; pageIndex: number; rect: unknown }
  | { action: "delete"; target: ReviewTarget; label?: string; oldImage: string; occurrence: number }
  | { action: "add"; target: ReviewTarget; label?: string; pageIndex: number; rect: unknown }
  | { action: "reorder"; target: ReviewTarget; label?: string; oldImage: string; occurrence: number; direction: "up" | "down" }

export async function applyReviewOperation(paperId: string, payload: ReviewOperationPayload): Promise<OperationResult> {
  const paper = await prisma.testPaper.findUnique({ where: { id: paperId }, select: { id: true, title: true, subject: true } })
  if (!paper) throw new Error("试卷不存在")
  const target = payload.target
  if (!target || typeof target !== "object") throw new Error("缺少操作目标")
  const allowedFields: ReviewFieldKind[] = ["groupContent", "content", "answer", "analysis", "option"]
  if (!allowedFields.includes(target.field)) throw new Error("字段类型无效")
  await validateTargetInPaper(paperId, target)

  const before = await readFieldValue(prisma, target)
  let after = before
  let createdImage: string | null = null
  let createdFile: string | null = null
  let message = ""

  if (payload.action === "replace" || payload.action === "add") {
    const meta = findReviewSourceMeta(paper.title)
    if (!meta) throw new Error("找不到该试卷的原卷 PDF / 来源信息")
    const rect = validateRect(payload.rect)
    const pageIndex = Number(payload.pageIndex)
    if (!Number.isInteger(pageIndex) || pageIndex < 0) throw new Error("页码无效")
    const svg = await cropPdfToSvg(meta.sourcePdf, pageIndex, rect)
    if (!svg.length) throw new Error("生成的 SVG 为空")
    const fieldTag = payload.action === "add" ? "add" : "crop"
    const filename = `manual_${paperId.slice(-6)}_${fieldTag}_${shortId()}.svg`
    const dir = examImageDir(meta.type, meta.subject, paper.title)
    fs.mkdirSync(dir, { recursive: true })
    const local = path.join(dir, filename)
    fs.writeFileSync(local, svg)
    createdFile = local
    createdImage = examImageUrlFor(meta.type, meta.subject, paper.title, filename)
    if (payload.action === "replace") {
      const oldImage = String(payload.oldImage || "")
      const occ = Number(payload.occurrence)
      if (!oldImage || !Number.isInteger(occ) || occ < 0) throw new Error("原图参数无效")
      after = replaceImage(before, oldImage, occ, createdImage)
      message = "已替换图片"
    } else {
      after = appendImage(before, createdImage, target.field)
      message = "已添加图片"
    }
  } else if (payload.action === "delete") {
    const oldImage = String(payload.oldImage || "")
    const occ = Number(payload.occurrence)
    if (!oldImage || !Number.isInteger(occ) || occ < 0) throw new Error("原图参数无效")
    after = deleteImage(before, oldImage, occ)
    message = "已删除图片"
  } else if (payload.action === "reorder") {
    const oldImage = String(payload.oldImage || "")
    const occ = Number(payload.occurrence)
    const dir = payload.direction === "up" ? "up" : payload.direction === "down" ? "down" : null
    if (!oldImage || !Number.isInteger(occ) || occ < 0 || !dir) throw new Error("移动参数无效")
    after = reorderImage(before, oldImage, occ, dir)
    message = dir === "up" ? "已与上一张图片交换位置" : "已与下一张图片交换位置"
  } else {
    throw new Error("未知操作")
  }

  const label = String(payload.label || "").trim().slice(0, 200) || target.field
  const patch: HistoryPatch = {
    id: crypto.randomUUID(),
    time: Date.now(),
    action: payload.action,
    target,
    label,
    before,
    after,
    createdImage,
  }

  try {
    await prisma.$transaction(async (tx) => {
      await writeFieldValue(tx, target, after)
      const state = await tx.paperReviewState.findUnique({ where: { paperId } })
      const undo = toJsonArray<HistoryPatch>(state?.undoStack)
      undo.push(patch)
      while (undo.length > 100) undo.shift()
      await tx.paperReviewState.upsert({
        where: { paperId },
        create: { paperId, undoStack: undo as unknown as Prisma.InputJsonValue, redoStack: [] as unknown as Prisma.InputJsonValue },
        update: { undoStack: undo as unknown as Prisma.InputJsonValue, redoStack: [] as unknown as Prisma.InputJsonValue },
      })
    })
  } catch (error) {
    if (createdFile) {
      try { fs.unlinkSync(createdFile) } catch {}
    }
    throw error
  }

  const [rendered, history] = await Promise.all([renderReviewPaper(paperId), getReviewHistory(paperId)])
  return { message, history, rendered }
}

async function moveHistory(paperId: string, direction: "undo" | "redo"): Promise<OperationResult> {
  const result = await prisma.$transaction(async (tx) => {
    const state = await tx.paperReviewState.findUnique({ where: { paperId } })
    const undo = toJsonArray<HistoryPatch>(state?.undoStack)
    const redo = toJsonArray<HistoryPatch>(state?.redoStack)
    if (direction === "undo" && !undo.length) throw new Error("没有可撤回的操作")
    if (direction === "redo" && !redo.length) throw new Error("没有可重做的操作")
    const patch = direction === "undo" ? undo.pop()! : redo.pop()!
    const expectedCurrent = direction === "undo" ? patch.after : patch.before
    const newValue = direction === "undo" ? patch.before : patch.after
    const current = await readFieldValue(tx, patch.target)
    if (current !== expectedCurrent) {
      throw new Error(`内容已被其他操作修改，无法${direction === "undo" ? "撤回" : "重做"}（请刷新页面）`)
    }
    await writeFieldValue(tx, patch.target, newValue)
    if (direction === "undo") redo.push(patch)
    else undo.push(patch)
    await tx.paperReviewState.update({
      where: { paperId },
      data: {
        undoStack: undo as unknown as Prisma.InputJsonValue,
        redoStack: redo as unknown as Prisma.InputJsonValue,
      },
    })
    return patch
  })
  const [rendered, history] = await Promise.all([renderReviewPaper(paperId), getReviewHistory(paperId)])
  return {
    message: `${direction === "undo" ? "已撤回" : "已重做"}：${result.label || result.action}`,
    history,
    rendered,
  }
}

export async function undoReview(paperId: string): Promise<OperationResult> {
  return moveHistory(paperId, "undo")
}
export async function redoReview(paperId: string): Promise<OperationResult> {
  return moveHistory(paperId, "redo")
}

export async function setReviewPublishStatus(
  paperId: string,
  action: "approve" | "reopen",
  operatorName: string | null,
): Promise<{ status: string; message: string }> {
  const paper = await prisma.testPaper.findUnique({
    where: { id: paperId },
    include: { paperItems: { orderBy: { orderIndex: "asc" } } },
  })
  if (!paper) throw new Error("试卷不存在")
  const groupIds = paper.paperItems.filter((i) => i.itemType === "questionGroup").map((i) => i.itemId)
  const questionIds = new Set(paper.paperItems.filter((i) => i.itemType === "question").map((i) => i.itemId))
  if (groupIds.length) {
    const gis = await prisma.groupItem.findMany({ where: { groupId: { in: groupIds } }, select: { questionId: true } })
    for (const gi of gis) questionIds.add(gi.questionId)
  }
  if (action === "approve") {
    await prisma.$transaction(async (tx) => {
      await tx.testPaper.update({ where: { id: paperId }, data: { reviewStatus: "approved", reviewedBy: operatorName, reviewedAt: new Date() } })
      if (groupIds.length) await tx.questionGroup.updateMany({ where: { id: { in: groupIds } }, data: { reviewStatus: "approved" } })
      if (questionIds.size) await tx.question.updateMany({ where: { id: { in: [...questionIds] } }, data: { reviewStatus: "approved" } })
    })
    return { status: "approved", message: "已通过审核并发布，所有用户现在可以看到这套试卷" }
  }
  if (action === "reopen") {
    const tSubs = await prisma.testPaperSubmission.count({ where: { testPaperId: paperId } })
    const gSubs = groupIds.length ? await prisma.questionGroupSubmission.count({ where: { questionGroupId: { in: groupIds } } }) : 0
    if (tSubs + gSubs > 0) throw new Error("已有用户作答记录，不能撤回为待审核状态")
    await prisma.$transaction(async (tx) => {
      await tx.testPaper.update({ where: { id: paperId }, data: { reviewStatus: "pending", reviewedBy: null, reviewedAt: null } })
      if (groupIds.length) await tx.questionGroup.updateMany({ where: { id: { in: groupIds } }, data: { reviewStatus: "pending" } })
      if (questionIds.size) await tx.question.updateMany({ where: { id: { in: [...questionIds] } }, data: { reviewStatus: "pending" } })
    })
    return { status: "pending", message: "已撤回到待审核状态，前台将不再显示" }
  }
  throw new Error("未知状态操作")
}

export async function listReviewPapers() {
  const papers = await prisma.testPaper.findMany({
    where: { reviewBatch: REVIEW_BATCH },
    orderBy: [{ createdAt: "desc" }],
    select: {
      id: true,
      title: true,
      source: true,
      year: true,
      grade: true,
      reviewStatus: true,
      reviewBatch: true,
      reviewedBy: true,
      reviewedAt: true,
      updatedAt: true,
      totalScore: true,
      duration: true,
      _count: { select: { paperItems: true } },
    },
  })
  const sorted = [...papers].sort((a, b) => {
    if (a.reviewStatus !== b.reviewStatus) return a.reviewStatus === "pending" ? -1 : b.reviewStatus === "pending" ? 1 : a.reviewStatus.localeCompare(b.reviewStatus)
    if ((b.year ?? 0) !== (a.year ?? 0)) return (b.year ?? 0) - (a.year ?? 0)
    return a.title.localeCompare(b.title, "zh")
  })
  return sorted
}

export async function getReviewPaperHeader(paperId: string) {
  const paper = await prisma.testPaper.findUnique({
    where: { id: paperId },
    select: {
      id: true, title: true, source: true, year: true, grade: true, subject: true, description: true,
      totalScore: true, duration: true, tags: true, reviewStatus: true, reviewBatch: true,
      reviewedBy: true, reviewedAt: true, createdAt: true, updatedAt: true,
    },
  })
  if (!paper) return null
  const meta = findReviewSourceMeta(paper.title)
  return { ...paper, sourceMeta: meta ? { type: meta.type, subject: meta.subject, sourcePdf: meta.sourcePdf } : null }
}
