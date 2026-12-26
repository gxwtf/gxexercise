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

const THUMB_DPI = 55
const PAGE_DPI = 160
const DEFAULT_HINT = "默认宽度填满；在 PDF 页面图上按住鼠标左键拖动框选区域，可用右上角 +/− 继续放大（Ctrl+滚轮也可缩放）。"

export function PdfCropDialog({ open, onOpenChange, paperId, paperTitle, mode, target, performOperation, onApplied }: PdfCropDialogProps) {
  const [meta, setMeta] = React.useState<PdfMeta | null>(null)
  const [metaError, setMetaError] = React.useState<string | null>(null)
  const [pageIndex, setPageIndex] = React.useState(0)
  const [pageLoaded, setPageLoaded] = React.useState(false)
  const [pageError, setPageError] = React.useState<string | null>(null)
  const [zoom, setZoom] = React.useState(1)
  const [selection, setSelection] = React.useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [hint, setHint] = React.useState<{ text: string; tone?: "error" | "busy" | "ok" }>({ text: DEFAULT_HINT })
  const [busy, setBusy] = React.useState(false)
  const [deleteArmed, setDeleteArmed] = React.useState(false)
  const deleteTimer = React.useRef<number | null>(null)
  const dragRef = React.useRef<{ x: number; y: number; pointerId: number } | null>(null)
  const pageImgRef = React.useRef<HTMLImageElement | null>(null)
  const stageRef = React.useRef<HTMLDivElement | null>(null)
  const viewerRef = React.useRef<HTMLDivElement | null>(null)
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
    setPageLoaded(false)
    setPageError(null)
    setSelection(null)
    setZoom(1)
    setBusy(false)
    resetDeleteArmed()
    setHintState(DEFAULT_HINT)
    fetch(`/api/admin/paper-reviews/${paperId}/pdf/meta`, { cache: "no-store" })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return
        if (!data?.ok) throw new Error(data?.error || "读取原卷 PDF 失败")
        setMeta(data as PdfMeta)
        setPageIndex(guessInitialPage(target, data.pages))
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

  const pageSrc = React.useMemo(
    () => `/api/admin/paper-reviews/${paperId}/pdf/page?page=${pageIndex}&dpi=${PAGE_DPI}&t=${open ? "1" : "0"}`,
    [paperId, pageIndex, open]
  )

  const displayWidth = React.useMemo(() => {
    const img = pageImgRef.current
    const natural = img?.naturalWidth || 0
    const vw = Math.max(160, viewerWidth - 52)
    if (!natural || !vw) return 0
    return Math.round((natural / natural) * vw * zoom)
  }, [viewerWidth, zoom, pageSrc, pageLoaded])

  function pctFromEvent(ev: React.PointerEvent): { x: number; y: number } | null {
    const img = pageImgRef.current
    if (!img) return null
    const r = img.getBoundingClientRect()
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) return null
    return {
      x: Math.max(0, Math.min(100, ((ev.clientX - r.left) / r.width) * 100)),
      y: Math.max(0, Math.min(100, ((ev.clientY - r.top) / r.height) * 100)),
    }
  }
  function pctClamped(ev: React.PointerEvent): { x: number; y: number } {
    const img = pageImgRef.current
    if (!img) return { x: 0, y: 0 }
    const r = img.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(100, ((ev.clientX - r.left) / r.width) * 100)),
      y: Math.max(0, Math.min(100, ((ev.clientY - r.top) / r.height) * 100)),
    }
  }

  function onPointerDown(ev: React.PointerEvent<HTMLDivElement>) {
    if (busy || !pageLoaded || ev.button !== 0) return
    const p = pctFromEvent(ev)
    if (!p) return
    ev.preventDefault()
    dragRef.current = { x: p.x, y: p.y, pointerId: ev.pointerId }
    setSelection({ x0: p.x, y0: p.y, x1: p.x, y1: p.y })
    try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch {}
  }
  function onPointerMove(ev: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    ev.preventDefault()
    const d = dragRef.current
    const p = pctClamped(ev)
    setSelection({
      x0: Math.min(d.x, p.x), y0: Math.min(d.y, p.y),
      x1: Math.max(d.x, p.x), y1: Math.max(d.y, p.y),
    })
  }
  function onPointerUp(ev: React.PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    dragRef.current = null
    try { ev.currentTarget.releasePointerCapture(ev.pointerId) } catch {}
    setSelection((s) => {
      if (s && ((s.x1 - s.x0) < 0.4 || (s.y1 - s.y0) < 0.4)) {
        setHintState("框选太小了，请重新拖动框选。", "error")
        return null
      }
      if (s) setHintState("已框选区域，可点确认；重新拖动可重新框选。")
      return s
    })
  }

  function selectPage(idx: number) {
    if (busy || !meta) return
    if (idx < 0 || idx >= meta.pages) idx = 0
    setPageIndex(idx)
    setSelection(null)
    setPageLoaded(false)
    setPageError(null)
    setHintState(DEFAULT_HINT)
  }

  function adjustZoom(next: number) {
    setZoom(Math.max(0.5, Math.min(6, Math.round(next * 100) / 100)))
    requestAnimationFrame(() => {
      // 保持百分比选区，不重置
    })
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
    if (mode === "add") {
      void runOperation({ action: "add", label: target.label, target: baseTarget, pageIndex, rect: selection }, "已添加图片")
    } else {
      void runOperation({
        action: "replace", label: target.label, target: baseTarget,
        oldImage: target.oldImage, occurrence: target.occurrence, pageIndex, rect: selection,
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

  const pageWidth = meta && pageImgRef.current ? undefined : undefined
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
          <div ref={viewerRef} className="relative min-h-0 overflow-auto bg-muted/40 p-5 text-center">
            {pageError ? (
              <div className="py-16 text-sm text-destructive">{pageError}</div>
            ) : (
              <div
                ref={stageRef}
                className="relative inline-block max-w-none touch-none select-none align-top leading-none"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  key={pageSrc}
                  ref={pageImgRef}
                  src={pageSrc}
                  alt={`原卷 PDF 第 ${pageIndex + 1} 页`}
                  draggable={false}
                  className={cn(
                    "block h-auto max-w-none cursor-crosshair bg-background shadow-[0_4px_20px_rgba(0,0,0,0.25)]",
                    !pageLoaded && "opacity-0"
                  )}
                  style={{ width: displayWidth ? `${displayWidth}px` : zoom === 1 ? "100%" : undefined }}
                  onLoad={() => { setPageLoaded(true); setPageError(null) }}
                  onError={() => { setPageLoaded(false); setPageError("PDF 页面加载失败，请检查原卷 PDF 是否存在") }}
                />
                {selection && pageLoaded ? (
                  <div
                    className="pointer-events-none absolute border-2 border-dashed border-blue-500 bg-blue-500/20"
                    style={(() => {
                      const r = pageImgRef.current?.getBoundingClientRect()
                      const sr = stageRef.current?.getBoundingClientRect()
                      if (!r || !sr) return undefined
                      const x0 = r.left + (selection.x0 / 100) * r.width
                      const x1 = r.left + (selection.x1 / 100) * r.width
                      const y0 = r.top + (selection.y0 / 100) * r.height
                      const y1 = r.top + (selection.y1 / 100) * r.height
                      return { left: x0 - sr.left, top: y0 - sr.top, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) }
                    })()}
                  />
                ) : null}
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
