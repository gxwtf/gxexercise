"use client"

import * as React from "react"
import { ArrowDown, ArrowUp, Minus, Plus, RotateCcw, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

export type CropMode = "replace" | "add"

export interface CropTarget {
  groupId: string
  questionId: string | null
  optionId: string | null
  field: "groupContent" | "content" | "answer" | "analysis" | "option"
  label: string
  oldImage: string
  occurrence: number
  imgIndex: number
  imgTotal: number
  page: string
}

interface PdfCropDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  paperId: string
  paperTitle: string
  mode: CropMode
  target: CropTarget | null
  /** 执行操作；成功返回 null，失败返回错误文案 */
  performOperation: (payload: Record<string, unknown>) => Promise<string | null>
  /** 操作成功后回调（用于触发滚动位置恢复等） */
  onApplied?: () => void
}

interface PdfMeta { pages: number; width: number; height: number }

interface Selection {
  pageIndex: number
  x0: number
  y0: number
  x1: number
  y1: number
}

type DragMode = "new" | "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"

interface HandleSpec {
  id: Exclude<DragMode, "new" | "move">
  className: string
}

const HANDLES: HandleSpec[] = [
  { id: "nw", className: "left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize" },
  { id: "n", className: "left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize" },
  { id: "ne", className: "right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize" },
  { id: "e", className: "right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize" },
  { id: "se", className: "right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize" },
  { id: "s", className: "bottom-0 left-1/2 -translate-x-1/2 translate-y-1/2 cursor-ns-resize" },
  { id: "sw", className: "bottom-0 left-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize" },
  { id: "w", className: "left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize" },
]

const MIN_SELECTION = 0.5

const THUMB_DPI = 55
const PAGE_DPI = 160
const DEFAULT_HINT = "连续滚动翻页；在 PDF 页面图上按住鼠标左键拖动框选区域，可用右上角 +/− 继续放大（Ctrl+滚轮也可缩放）。"

export function PdfCropDialog({ open, onOpenChange, paperId, paperTitle, mode, target, performOperation, onApplied }: PdfCropDialogProps) {
  const [meta, setMeta] = React.useState<PdfMeta | null>(null)
  const [metaError, setMetaError] = React.useState<string | null>(null)
  const [pageIndex, setPageIndex] = React.useState(0)
  const [zoom, setZoom] = React.useState(1)
  const [selection, setSelection] = React.useState<Selection | null>(null)
  const [hint, setHint] = React.useState<{ text: string; tone?: "error" | "busy" | "ok" }>({ text: DEFAULT_HINT })
  const [busy, setBusy] = React.useState(false)
  const [deleteArmed, setDeleteArmed] = React.useState(false)
  const deleteTimer = React.useRef<number | null>(null)
  const dragRef = React.useRef<{
    mode: DragMode
    pageIndex: number
    startX: number
    startY: number
    orig: { x0: number; y0: number; x1: number; y1: number }
    pointerId: number
  } | null>(null)
  const pageImgRefs = React.useRef<Array<HTMLImageElement | null>>([])
  const viewerRef = React.useRef<HTMLDivElement | null>(null)
  const pendingScrollRef = React.useRef<number | null>(null)
  const [viewerWidth, setViewerWidth] = React.useState(0)

  const setHintState = React.useCallback((text: string, tone?: "error" | "busy" | "ok") => setHint({ text, tone }), [])

  const resetDeleteArmed = React.useCallback(() => {
    setDeleteArmed(false)
    if (deleteTimer.current) { window.clearTimeout(deleteTimer.current); deleteTimer.current = null }
  }, [])

  function guessInitialPage(t: CropTarget | null, pages: number): number {
    if (!t || pages <= 0) return 0
    const hinted = t.page.trim()
    if (hinted !== "") {
      const n = Number(hinted)
      if (Number.isFinite(n) && n >= 0 && n < pages) return n
    }
    const m = (t.oldImage || "").split("/").pop()?.match(/[Pp]([0-9]+)(?:[Ff][0-9]+|_|$)/)
    if (m) {
      const n = Number(m[1])
      if (n >= 1 && n <= pages) return n - 1
    }
    return 0
  }

  // 打开时加载 PDF 页数元信息
  React.useEffect(() => {
    if (!open) return
    let cancelled = false
    setMeta(null)
    setMetaError(null)
    setSelection(null)
    setZoom(1)
    setBusy(false)
    setPageIndex(0)
    pendingScrollRef.current = null
    resetDeleteArmed()
    setHintState(DEFAULT_HINT)
    fetch(`/api/admin/paper-reviews/${paperId}/pdf/meta`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return
        if (!data?.ok) throw new Error(data?.error || "读取原卷 PDF 失败")
        setMeta(data as PdfMeta)
        const initial = guessInitialPage(target, data.pages)
        setPageIndex(initial)
        pendingScrollRef.current = initial
      })
      .catch((e) => { if (!cancelled) setMetaError(e instanceof Error ? e.message : "读取原卷 PDF 失败") })
    return () => { cancelled = true }
  }, [open, paperId, target, resetDeleteArmed, setHintState])

  // 监听查看区宽度（用于计算宽度填满）
  React.useEffect(() => {
    if (!open) return
    const el = viewerRef.current
    if (!el) return
    const update = () => setViewerWidth(el.clientWidth)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [open, meta])

  // 打开后滚动到目标题所在页（初始页提示）
  React.useEffect(() => {
    if (!open || !meta || pendingScrollRef.current == null) return
    const idx = pendingScrollRef.current
    pendingScrollRef.current = null
    const timer = window.setTimeout(() => {
      const viewer = viewerRef.current
      const pageEl = viewer?.querySelector<HTMLElement>(`[data-page-index="${idx}"]`)
      if (!viewer || !pageEl) return
      const vr = viewer.getBoundingClientRect()
      const pr = pageEl.getBoundingClientRect()
      viewer.scrollTop = Math.max(0, viewer.scrollTop + (pr.top - vr.top) - 12)
      setPageIndex(idx)
    }, 120)
    return () => window.clearTimeout(timer)
  }, [open, meta])

  // Ctrl / ⌘ + 滚轮缩放
  React.useEffect(() => {
    if (!open) return
    const el = viewerRef.current
    if (!el) return
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return
      ev.preventDefault()
      const factor = Math.exp(-ev.deltaY * 0.0015)
      setZoom((prev) => Math.max(0.5, Math.min(6, Math.round(prev * factor * 100) / 100)))
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [open, meta])

  const pageWidth = React.useMemo(() => {
    const vw = Math.max(160, (viewerWidth || 720) - 52)
    return Math.max(160, Math.round(vw * zoom))
  }, [viewerWidth, zoom])

  function pctFromEvent(ev: React.PointerEvent, page: number): { x: number; y: number } | null {
    const img = pageImgRefs.current[page]
    if (!img) return null
    const r = img.getBoundingClientRect()
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return null
    return {
      x: Math.max(0, Math.min(100, ((ev.clientX - r.left) / r.width) * 100)),
      y: Math.max(0, Math.min(100, ((ev.clientY - r.top) / r.height) * 100)),
    }
  }
  function pctClamped(ev: React.PointerEvent, page: number): { x: number; y: number } {
    const img = pageImgRefs.current[page]
    if (!img) return { x: 0, y: 0 }
    const r = img.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(100, ((ev.clientX - r.left) / r.width) * 100)),
      y: Math.max(0, Math.min(100, ((ev.clientY - r.top) / r.height) * 100)),
    }
  }

  function onPointerDown(ev: React.PointerEvent<HTMLDivElement>, page: number) {
    if (busy || ev.button !== 0) return
    const p = pctFromEvent(ev, page)
    if (!p) return
    ev.preventDefault()
    dragRef.current = {
      mode: "new",
      pageIndex: page,
      startX: p.x,
      startY: p.y,
      orig: { x0: p.x, y0: p.y, x1: p.x, y1: p.y },
      pointerId: ev.pointerId,
    }
    setPageIndex(page)
    setSelection({ pageIndex: page, x0: p.x, y0: p.y, x1: p.x, y1: p.y })
    try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch {}
  }

  function beginSelectionDrag(ev: React.PointerEvent<HTMLElement>, page: number, mode: Exclude<DragMode, "new">, base: Selection) {
    if (busy || ev.button !== 0) return
    ev.preventDefault()
    ev.stopPropagation()
    const p = pctClamped(ev, page)
    dragRef.current = {
      mode,
      pageIndex: page,
      startX: p.x,
      startY: p.y,
      orig: { x0: base.x0, y0: base.y0, x1: base.x1, y1: base.y1 },
      pointerId: ev.pointerId,
    }
    setPageIndex(page)
    try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch {}
  }

  function onPointerMove(ev: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    ev.preventDefault()
    const d = dragRef.current
    const p = pctClamped(ev, d.pageIndex)
    if (d.mode === "new") {
      setSelection({
        pageIndex: d.pageIndex,
        x0: Math.min(d.startX, p.x), y0: Math.min(d.startY, p.y),
        x1: Math.max(d.startX, p.x), y1: Math.max(d.startY, p.y),
      })
      return
    }
    if (d.mode === "move") {
      const w = d.orig.x1 - d.orig.x0
      const h = d.orig.y1 - d.orig.y0
      const nx = Math.min(100 - w, Math.max(0, d.orig.x0 + (p.x - d.startX)))
      const ny = Math.min(100 - h, Math.max(0, d.orig.y0 + (p.y - d.startY)))
      setSelection({ pageIndex: d.pageIndex, x0: nx, y0: ny, x1: nx + w, y1: ny + h })
      return
    }
    // 四角 / 四边手柄：只移动对应的边，限制在页面内并保持最小尺寸
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
    let { x0, y0, x1, y1 } = d.orig
    if (d.mode.includes("w")) x0 = clamp(p.x, 0, d.orig.x1 - MIN_SELECTION)
    if (d.mode.includes("e")) x1 = clamp(p.x, d.orig.x0 + MIN_SELECTION, 100)
    if (d.mode.includes("n")) y0 = clamp(p.y, 0, d.orig.y1 - MIN_SELECTION)
    if (d.mode.includes("s")) y1 = clamp(p.y, d.orig.y0 + MIN_SELECTION, 100)
    setSelection({ pageIndex: d.pageIndex, x0, y0, x1, y1 })
  }

  function onPointerUp(ev: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    const d = dragRef.current
    dragRef.current = null
    try { ev.currentTarget.releasePointerCapture(ev.pointerId) } catch {}
    setSelection((s) => {
      if (s && ((s.x1 - s.x0) < 0.4 || (s.y1 - s.y0) < 0.4)) {
        setHintState("框选太小了，请重新拖动框选。", "error")
        return null
      }
      if (s) {
        setHintState(
          d.mode === "new"
            ? `已框选第 ${s.pageIndex + 1} 页区域，可拖动边角调整；确认后插入。`
            : `已调整第 ${s.pageIndex + 1} 页框选区域，可点确认。`
        )
      }
      return s
    })
  }

  function updateCurrentPage() {
    const el = viewerRef.current
    if (!el) return
    const containerTop = el.getBoundingClientRect().top
    const pages = el.querySelectorAll<HTMLElement>("[data-page-index]")
    let current = 0
    for (let i = 0; i < pages.length; i += 1) {
      if (pages[i].getBoundingClientRect().top - containerTop <= 40) current = i
      else break
    }
    setPageIndex((prev) => (prev === current ? prev : current))
  }

  function selectPage(idx: number) {
    if (busy || !meta) return
    if (idx < 0 || idx >= meta.pages) idx = 0
    setPageIndex(idx)
    const viewer = viewerRef.current
    const pageEl = viewer?.querySelector<HTMLElement>(`[data-page-index="${idx}"]`)
    if (!viewer || !pageEl) return
    const vr = viewer.getBoundingClientRect()
    const pr = pageEl.getBoundingClientRect()
    viewer.scrollTo({ top: Math.max(0, viewer.scrollTop + (pr.top - vr.top) - 12), behavior: "smooth" })
  }

  function adjustZoom(next: number) {
    setZoom(Math.max(0.5, Math.min(6, Math.round(next * 100) / 100)))
  }

  async function runOperation(payload: Record<string, unknown>, successHint: string) {
    if (busy) return
    setBusy(true)
    setHintState("正在处理，请稍候…", "busy")
    const err = await performOperation(payload)
    if (err) {
      setBusy(false)
      setHintState(err, "error")
      return
    }
    setHintState(successHint, "ok")
    setBusy(false)
    onApplied?.()
    onOpenChange(false)
  }

  function submitConfirm() {
    if (!target || !selection) {
      setHintState("请先在 PDF 页面图上拖动框选区域。", "error")
      return
    }
    const baseTarget = {
      groupId: target.groupId,
      questionId: target.questionId,
      optionId: target.optionId,
      field: target.field,
    }
    const rect = { x0: selection.x0, y0: selection.y0, x1: selection.x1, y1: selection.y1 }
    if (mode === "add") {
      void runOperation({ action: "add", label: target.label, target: baseTarget, pageIndex: selection.pageIndex, rect }, "已添加图片")
    } else {
      void runOperation({
        action: "replace", label: target.label, target: baseTarget,
        oldImage: target.oldImage, occurrence: target.occurrence, pageIndex: selection.pageIndex, rect,
      }, "已替换图片")
    }
  }

  function submitDelete() {
    if (!target || mode === "add") return
    if (!deleteArmed) {
      setDeleteArmed(true)
      if (deleteTimer.current) window.clearTimeout(deleteTimer.current)
      deleteTimer.current = window.setTimeout(() => setDeleteArmed(false), 3500)
      return
    }
    resetDeleteArmed()
    const baseTarget = { groupId: target.groupId, questionId: target.questionId, optionId: target.optionId, field: target.field }
    void runOperation({ action: "delete", label: target.label, target: baseTarget, oldImage: target.oldImage, occurrence: target.occurrence }, "已删除图片")
  }

  function submitReorder(direction: "up" | "down") {
    if (!target || mode === "add") return
    const baseTarget = { groupId: target.groupId, questionId: target.questionId, optionId: target.optionId, field: target.field }
    void runOperation({ action: "reorder", label: target.label, target: baseTarget, oldImage: target.oldImage, occurrence: target.occurrence, direction }, direction === "up" ? "已与上一张图片交换位置" : "已与下一张图片交换位置")
  }

  const canUp = mode === "replace" && !!target && target.imgIndex > 0
  const canDown = mode === "replace" && !!target && target.imgIndex < target.imgTotal - 1
  const hintClass = hint.tone === "error" ? "text-destructive" : hint.tone === "ok" ? "text-green-700 dark:text-green-400" : hint.tone === "busy" ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent showCloseButton={false} className="flex h-[min(92vh,920px)] w-[min(1240px,96vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        <div className="flex flex-none items-center gap-3 border-b px-4 py-3">
          <div className="min-w-0">
            <DialogTitle className="text-base">PDF 试卷页面预览与手动插图裁剪</DialogTitle>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{paperTitle}</p>
          </div>
          <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">
            {meta ? `原卷 PDF · 第 ${pageIndex + 1} 页（共 ${meta.pages} 页）` : metaError ? "读取 PDF 失败" : "正在读取 PDF…"}
          </span>
          <div className="flex items-center gap-1 rounded-lg border bg-muted/40 p-1">
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => adjustZoom(zoom - 0.25)} disabled={!meta} aria-label="缩小"><Minus className="size-3.5" /></Button>
            <span className="min-w-[4.6em] text-center text-xs tabular-nums">{zoom === 1 ? "宽度填满" : `×${zoom}`}</span>
            <Button type="button" size="icon-sm" variant="ghost" onClick={() => adjustZoom(zoom + 0.25)} disabled={!meta} aria-label="放大"><Plus className="size-3.5" /></Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setZoom(1)} disabled={!meta}><RotateCcw className="mr-1 size-3" />重置宽度</Button>
          </div>
          <Button type="button" size="icon-sm" variant="ghost" onClick={() => { if (!busy) onOpenChange(false) }} aria-label="关闭"><X className="size-4" /></Button>
        </div>

        <div className="flex flex-none items-center gap-4 border-b bg-muted/20 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-sm">
              {mode === "add" ? "正在添加：" : "正在替换："}
              <strong className="font-semibold">{target?.label || ""}</strong>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {mode === "add"
                ? "在下方原卷 PDF 页面框选要新增的图片区域；系统会按 PDF 原始位图 / 矢量 / 文字（转曲）生成 SVG 并插入到该位置末尾。"
                : "在下方原卷 PDF 页面重新框选，确认后原位替换；也可删除此图或调整同一题目内多张图的相对顺序。"}
            </p>
          </div>
          {mode === "replace" && target?.oldImage ? (
            <button
              type="button"
              className="flex w-[190px] flex-none flex-col items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800 hover:border-amber-400 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
              title="在新标签页打开原图"
              onClick={() => window.open(target.oldImage, "_blank", "noopener")}
            >
              <span className="text-[11px]">待替换的原图（点击看大图）</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={target.oldImage} alt="待替换的原图" className="max-h-16 max-w-full object-contain" />
            </button>
          ) : (
            <div className="flex w-[190px] flex-none flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
              新增图片（从原卷 PDF 框选）
            </div>
          )}
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[112px_minmax(0,1fr)]">
          <aside className="flex min-h-0 flex-col gap-2 overflow-y-auto border-r bg-muted/20 p-2">
            {!meta ? (
              <div className="px-2 py-4 text-center text-xs text-muted-foreground">{metaError || "加载中…"}</div>
            ) : (
              Array.from({ length: meta.pages }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => selectPage(i)}
                  className={cn(
                    "relative flex-none overflow-hidden rounded-md border-2 bg-background transition-colors",
                    i === pageIndex ? "border-brand shadow-sm" : "border-transparent hover:border-border"
                  )}
                  aria-label={`第 ${i + 1} 页`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/admin/paper-reviews/${paperId}/pdf/page?page=${i}&dpi=${THUMB_DPI}`} alt={`P${i + 1}`} loading="lazy" className="block h-auto w-full" />
                  <span className="absolute right-1 bottom-1 rounded bg-foreground/70 px-1 text-[10px] font-medium text-background">P{i + 1}</span>
                </button>
              ))
            )}
          </aside>
          <div ref={viewerRef} onScroll={updateCurrentPage} className="relative min-h-0 overflow-auto bg-muted/40 p-5 text-center">
            {metaError ? (
              <div className="py-16 text-sm text-destructive">{metaError}</div>
            ) : !meta ? (
              <div className="py-16 text-sm text-muted-foreground">加载中…</div>
            ) : (
              <div className="flex flex-col items-center gap-5" style={{ width: "max-content", minWidth: "100%" }}>
                {Array.from({ length: meta.pages }, (_, i) => (
                  <div
                    key={i}
                    data-page-index={i}
                    className="relative inline-block max-w-none flex-none touch-none select-none align-top leading-none"
                    style={{ width: pageWidth }}
                    onPointerDown={(ev) => onPointerDown(ev, i)}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      ref={(el) => { pageImgRefs.current[i] = el }}
                      src={`/api/admin/paper-reviews/${paperId}/pdf/page?page=${i}&dpi=${PAGE_DPI}`}
                      alt={`原卷 PDF 第 ${i + 1} 页`}
                      width={meta.width || undefined}
                      height={meta.height || undefined}
                      loading={i <= 1 ? "eager" : "lazy"}
                      draggable={false}
                      className="block h-auto w-full cursor-crosshair bg-background shadow-[0_4px_20px_rgba(0,0,0,0.25)]"
                    />
                    {selection && selection.pageIndex === i ? (
                      <div
                        data-crop-selection
                        className="absolute cursor-move border-2 border-dashed border-brand bg-brand/15"
                        style={{
                          left: `${selection.x0}%`,
                          top: `${selection.y0}%`,
                          width: `${Math.max(0, selection.x1 - selection.x0)}%`,
                          height: `${Math.max(0, selection.y1 - selection.y0)}%`,
                        }}
                        onPointerDown={(ev) => beginSelectionDrag(ev, i, "move", selection)}
                      >
                        {HANDLES.map((handle) => (
                          <span
                            key={handle.id}
                            data-crop-handle={handle.id}
                            className={cn(
                              "absolute size-2.5 touch-none rounded-full border border-brand bg-background shadow-sm",
                              handle.className
                            )}
                            onPointerDown={(ev) => beginSelectionDrag(ev, i, handle.id, selection)}
                          />
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-none flex-wrap items-center gap-2 border-t px-4 py-3">
          <span className={cn("min-w-[200px] flex-1 text-xs leading-relaxed", hintClass)}>{hint.text}</span>
          <Button type="button" variant="outline" size="sm" disabled={busy || !selection} onClick={() => { setSelection(null); setHintState(DEFAULT_HINT) }}>清除框选</Button>
          {mode === "replace" ? (
            <>
              <Button type="button" variant="outline" size="sm" disabled={busy || !canUp} onClick={() => submitReorder("up")} title="与上一张图片交换位置"><ArrowUp className="mr-1 size-3.5" />上移</Button>
              <Button type="button" variant="outline" size="sm" disabled={busy || !canDown} onClick={() => submitReorder("down")} title="与下一张图片交换位置"><ArrowDown className="mr-1 size-3.5" />下移</Button>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={submitDelete} className={cn(deleteArmed && "border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90")}>
                <Trash2 className="mr-1 size-3.5" />{deleteArmed ? "再点一次确认删除" : "删除此图"}
              </Button>
            </>
          ) : null}
          <Button type="button" size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90" disabled={busy || !selection} onClick={submitConfirm}>
            {busy ? "处理中…" : mode === "add" ? "确认添加此图" : "确认替换此图"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
