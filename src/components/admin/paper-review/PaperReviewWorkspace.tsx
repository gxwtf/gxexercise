"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import {
  AlertTriangle,
  ArrowLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Redo2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Undo2,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import type { RenderPaperResult, ReviewHistoryView, ReviewIssue } from "@/lib/paper-review/render"
import { PdfCropDialog, type CropMode, type CropTarget } from "@/components/admin/paper-review/PdfCropDialog"

interface PaperHeader {
  id: string
  title: string
  source: string
  year: number | null
  grade: string | null
  subject: string
  description: string | null
  totalScore: number | null
  duration: number | null
  reviewStatus: string
  reviewedBy: string | null
  reviewedAt: string | null
}

interface Props {
  paper: PaperHeader
  initialRendered: RenderPaperResult
  initialHistory: ReviewHistoryView
}

interface CropState {
  open: boolean
  mode: CropMode
  target: CropTarget | null
}

function statusMeta(status: string) {
  if (status === "approved") return { label: "已通过", dot: "bg-green-600 dark:bg-green-400", badge: "border-green-600 bg-green-50 text-green-700 dark:border-green-500 dark:bg-green-950 dark:text-green-300" }
  if (status === "pending") return { label: "待审核", dot: "bg-amber-500 dark:bg-amber-400", badge: "border-amber-500 bg-amber-50 text-amber-700 dark:border-amber-400 dark:bg-amber-950/40 dark:text-amber-300" }
  return { label: "已归档", dot: "bg-muted-foreground", badge: "" }
}

export function PaperReviewWorkspace({ paper, initialRendered, initialHistory }: Props) {
  const [rendered, setRendered] = React.useState<RenderPaperResult>(initialRendered)
  const [history, setHistory] = React.useState<ReviewHistoryView>(initialHistory)
  const [status, setStatus] = React.useState(paper.reviewStatus)
  const [busy, setBusy] = React.useState<null | "operation" | "undo" | "redo" | "status" | "refresh">(null)
  const [crop, setCrop] = React.useState<CropState>({ open: false, mode: "replace", target: null })
  const [confirmDialog, setConfirmDialog] = React.useState<null | "approve" | "reopen">(null)
  // 原卷 PDF 面板可折叠：默认并排显示，隐藏后右侧编辑区铺满整行
  const [pdfHidden, setPdfHidden] = React.useState(false)
  const contentScrollRef = React.useRef<HTMLDivElement | null>(null)
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const preserveScrollRef = React.useRef<number | null>(null)
  const scrollStorageKey = `paper-review-scroll:${paper.id}`

  // F5 / 浏览器刷新后恢复上次阅读位置；用户主动操作后停止回填，避免抢滚动
  React.useEffect(() => {
    const el = contentScrollRef.current
    if (!el) return
    let saved = 0
    try {
      saved = Number(window.sessionStorage.getItem(scrollStorageKey)) || 0
    } catch {}
    if (!(saved > 0)) return
    let stopped = false
    const apply = () => {
      if (stopped) return
      const node = contentScrollRef.current
      if (node && node.scrollHeight >= saved) node.scrollTop = saved
    }
    const raf = requestAnimationFrame(apply)
    const timers = [60, 200, 500, 1200].map((ms) => window.setTimeout(apply, ms))
    el.addEventListener("load", apply, true)
    const stop = () => { stopped = true }
    el.addEventListener("wheel", stop, { passive: true, once: true })
    el.addEventListener("touchstart", stop, { passive: true, once: true })
    el.addEventListener("pointerdown", stop, { once: true })
    el.addEventListener("keydown", stop, { once: true })
    return () => {
      stopped = true
      cancelAnimationFrame(raf)
      for (const timer of timers) window.clearTimeout(timer)
      el.removeEventListener("load", apply, true)
      el.removeEventListener("wheel", stop)
      el.removeEventListener("touchstart", stop)
      el.removeEventListener("pointerdown", stop)
      el.removeEventListener("keydown", stop)
    }
  }, [scrollStorageKey])

  const handleContentScroll = React.useCallback(() => {
    const el = contentScrollRef.current
    if (!el) return
    try {
      window.sessionStorage.setItem(scrollStorageKey, String(Math.round(el.scrollTop)))
    } catch {}
  }, [scrollStorageKey])

  const applyResult = React.useCallback((next: { rendered: RenderPaperResult; history: ReviewHistoryView; status?: string }) => {
    const sc = contentScrollRef.current
    const keep = preserveScrollRef.current ?? sc?.scrollTop ?? 0
    setRendered(next.rendered)
    setHistory(next.history)
    if (next.status) setStatus(next.status)
    preserveScrollRef.current = null
    requestAnimationFrame(() => {
      if (contentScrollRef.current) {
        contentScrollRef.current.scrollTop = keep
        window.setTimeout(() => { if (contentScrollRef.current) contentScrollRef.current.scrollTop = keep }, 120)
      }
    })
  }, [])

  const rememberScroll = React.useCallback(() => {
    preserveScrollRef.current = contentScrollRef.current?.scrollTop ?? 0
  }, [])

  const performOperation = React.useCallback(async (payload: Record<string, unknown>): Promise<string | null> => {
    rememberScroll()
    setBusy("operation")
    try {
      const res = await fetch(`/api/admin/paper-reviews/${paper.id}/operations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        const message = String(data?.error || `操作失败（HTTP ${res.status}）`)
        toast.error(message)
        return message
      }
      applyResult(data)
      toast.success(String(data.message || "操作成功"))
      return null
    } catch (error) {
      const message = error instanceof Error ? error.message : "操作失败，请稍后重试"
      toast.error(message)
      return message
    } finally {
      setBusy(null)
    }
  }, [applyResult, paper.id, rememberScroll])

  const doHistory = React.useCallback(async (direction: "undo" | "redo") => {
    if (busy) return
    if (direction === "undo" && !history.canUndo) return
    if (direction === "redo" && !history.canRedo) return
    rememberScroll()
    setBusy(direction)
    try {
      const res = await fetch(`/api/admin/paper-reviews/${paper.id}/history`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: direction }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        toast.error(String(data?.error || `${direction === "undo" ? "撤回" : "重做"}失败`))
        return
      }
      applyResult(data)
      toast.success(String(data.message || (direction === "undo" ? "已撤回" : "已重做")))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "历史操作失败")
    } finally {
      setBusy(null)
    }
  }, [applyResult, busy, history.canRedo, history.canUndo, paper.id, rememberScroll])

  // 标准编辑器快捷键：Ctrl/⌘+Z 撤回；Ctrl/⌘+Shift+Z 或 Ctrl+Y 重做
  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return
      const key = event.key.toLowerCase()
      if (key === "z") {
        event.preventDefault()
        if (crop.open) return
        void doHistory(event.shiftKey ? "redo" : "undo")
      } else if (key === "y" && !event.shiftKey) {
        event.preventDefault()
        if (crop.open) return
        void doHistory("redo")
      }
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [crop.open, doHistory])

  const setStatusAction = React.useCallback(async (action: "approve" | "reopen") => {
    setBusy("status")
    try {
      const res = await fetch(`/api/admin/paper-reviews/${paper.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        toast.error(String(data?.error || "操作失败"))
        return
      }
      applyResult({ rendered: data.rendered, history: data.history, status: data.status })
      toast.success(String(data.message || "状态已更新"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败")
    } finally {
      setBusy(null)
      setConfirmDialog(null)
    }
  }, [applyResult, paper.id])

  const refreshPreview = React.useCallback(async () => {
    if (busy) return
    rememberScroll()
    setBusy("refresh")
    try {
      const res = await fetch(`/api/admin/paper-reviews/${paper.id}/render`, { cache: "no-store" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data?.ok) {
        toast.error(String(data?.error || `刷新失败（HTTP ${res.status}）`))
        return
      }
      applyResult({ rendered: data.rendered, history: data.history, status: data.status })
      toast.success("预览已刷新")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "刷新失败，请稍后重试")
    } finally {
      setBusy(null)
    }
  }, [applyResult, busy, paper.id, rememberScroll])

  function onContentClick(event: React.MouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null
    if (!target) return
    const addBtn = target.closest("[data-rv-add]") as HTMLElement | null
    if (addBtn) {
      event.preventDefault()
      setCrop({
        open: true,
        mode: "add",
        target: {
          groupId: addBtn.getAttribute("data-rv-group") || "",
          questionId: addBtn.getAttribute("data-rv-question") || null,
          optionId: addBtn.getAttribute("data-rv-option") || null,
          field: (addBtn.getAttribute("data-rv-field") || "content") as CropTarget["field"],
          label: addBtn.getAttribute("data-rv-label") || "",
          oldImage: "",
          occurrence: 0,
          imgIndex: 0,
          imgTotal: 1,
          page: addBtn.getAttribute("data-rv-page") || "",
        },
      })
      return
    }
    const img = target.closest("img[data-rv-hit]") as HTMLImageElement | null
    if (img) {
      event.preventDefault()
      setCrop({
        open: true,
        mode: "replace",
        target: {
          groupId: img.getAttribute("data-rv-group") || "",
          questionId: img.getAttribute("data-rv-question") || null,
          optionId: img.getAttribute("data-rv-option") || null,
          field: (img.getAttribute("data-rv-field") || "content") as CropTarget["field"],
          label: img.getAttribute("data-rv-label") || "",
          oldImage: img.getAttribute("data-rv-old") || img.getAttribute("src") || "",
          occurrence: Number(img.getAttribute("data-rv-occ") || "0"),
          imgIndex: Number(img.getAttribute("data-rv-imgindex") || "0"),
          imgTotal: Number(img.getAttribute("data-rv-imgtotal") || "1"),
          page: img.getAttribute("data-rv-page") || "",
        },
      })
    }
  }

  /** 点击质量门提示：滚动到对应题号并高亮（找不到题号时给出提示） */
  const jumpToIssue = React.useCallback((issue: ReviewIssue) => {
    const no = issue.no
    if (no == null) return
    const root = contentRef.current
    if (!root) return
    let target: HTMLElement | null = null
    try {
      target = root.querySelector<HTMLElement>(`#rv-q-${no}`)
      if (!target) target = root.querySelector<HTMLElement>(`[data-rv-qno="${no}"]`)
    } catch {
      target = null
    }
    if (!target) {
      toast.info(`没有在试卷内容里找到第 ${no} 题的对应位置`)
      return
    }
    const container = contentScrollRef.current
    if (container) {
      const cRect = container.getBoundingClientRect()
      const tRect = target.getBoundingClientRect()
      const top = container.scrollTop + (tRect.top - cRect.top) - 8
      container.scrollTo({ top: Math.max(0, top), behavior: "smooth" })
    }
    const highlight = (target.closest(".rv-q-card, .rv-paper-section") as HTMLElement | null) ?? target
    highlight.classList.remove("rv-jump-highlight")
    // 重新触发动画
    void highlight.offsetWidth
    highlight.classList.add("rv-jump-highlight")
    window.setTimeout(() => highlight.classList.remove("rv-jump-highlight"), 2200)
  }, [])

  const meta = statusMeta(status)
  const errorIssues = rendered.issues.filter((i) => i.level === "error")
  const warnIssues = rendered.issues.filter((i) => i.level !== "error")
  const orderedIssues = [...errorIssues, ...warnIssues]
  const undoDisabled = busy !== null || !history.canUndo
  const redoDisabled = busy !== null || !history.canRedo

  return (
    <div className="flex min-h-dvh flex-col bg-background lg:h-dvh lg:overflow-hidden">
      <header className="site-header sticky top-0 z-50 flex-none border-b bg-background">
        <div className="flex min-h-14 flex-nowrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Button variant="ghost" size="sm" asChild className="-ml-2 shrink-0 gap-1 px-2 text-muted-foreground">
              <Link href="/admin/papers?status=pending"><ArrowLeft className="size-4" />返回</Link>
            </Button>
            <h1 className="truncate text-base font-semibold text-foreground sm:text-xl">{paper.title}</h1>
            <Badge variant="outline" className={cn("shrink-0 gap-1.5", meta.badge)}>
              <span className={cn("size-1.5 rounded-full", meta.dot)} />
              {meta.label}
            </Badge>
          </div>
          <div className="flex flex-none flex-nowrap items-center gap-1.5">
            {rendered.issues.length > 0 ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-amber-500/50 bg-amber-50 text-amber-800 hover:bg-amber-100 hover:text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/60 dark:hover:text-amber-100"
                    title="查看自动质量门提示"
                  >
                    <AlertTriangle className="mr-1 size-3.5" />
                    质量门：阻断 {errorIssues.length} · 警告 {warnIssues.length}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="max-h-[70vh] w-[min(92vw,560px)] overflow-y-auto p-1">
                  <div className="px-2 py-1.5 text-[11px] font-medium text-muted-foreground">
                    自动质量门提示 · 点击题号跳转到对应题目
                  </div>
                  {orderedIssues.map((issue: ReviewIssue, idx: number) => {
                    const clickable = issue.no != null
                    return (
                      <DropdownMenuItem
                        key={`${issue.code}-${issue.no ?? "p"}-${idx}`}
                        disabled={!clickable}
                        onSelect={() => jumpToIssue(issue)}
                        className={cn(
                          "items-start gap-2 rounded-md px-2 py-1.5 text-xs",
                          clickable && "cursor-pointer",
                        )}
                      >
                        <span
                          className={cn(
                            "mt-0.5 inline-flex flex-none items-center rounded px-1.5 py-0.5 text-[10px] font-semibold leading-none",
                            issue.level === "error"
                              ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
                          )}
                        >
                          {issue.level === "error" ? "阻断" : "警告"}
                        </span>
                        <span className="min-w-0 flex-1 leading-relaxed">
                          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            {clickable ? (
                              <span className="whitespace-nowrap font-semibold underline decoration-dotted underline-offset-2">
                                第 {issue.no} 题
                              </span>
                            ) : null}
                            <code className="break-all rounded bg-muted px-1 py-0.5 font-mono text-[11px] leading-snug">
                              {issue.code}
                            </code>
                          </span>
                          {issue.reason ? (
                            <span className="mt-0.5 block break-words text-[11px] leading-relaxed text-muted-foreground">
                              {issue.reason}
                            </span>
                          ) : null}
                        </span>
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => setPdfHidden((v) => !v)} title={pdfHidden ? "显示左侧原卷 PDF" : "隐藏左侧原卷 PDF，让编辑区铺满整行"}>
              {pdfHidden ? <><PanelLeftOpen className="mr-1 size-3.5" />显示原卷</> : <><PanelLeftClose className="mr-1 size-3.5" />隐藏原卷</>}
            </Button>
            <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void refreshPreview()} title="重新加载预览内容（在其他页面编辑题目后点这里刷新）">
              <RefreshCw className={cn("mr-1 size-3.5", busy === "refresh" && "animate-spin")} />刷新
            </Button>
            <Button variant="outline" size="sm" onClick={() => void doHistory("undo")} disabled={undoDisabled} title={history.undoLabel ? `撤回：${history.undoLabel}（Ctrl/⌘+Z）` : "没有可撤回的操作"}>
              <Undo2 className="mr-1 size-3.5" />撤回{history.undoCount > 0 ? ` (${history.undoCount})` : ""}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void doHistory("redo")} disabled={redoDisabled} title={history.redoLabel ? `重做：${history.redoLabel}（Ctrl/⌘+Shift+Z）` : "没有可重做的操作"}>
              <Redo2 className="mr-1 size-3.5" />重做{history.redoCount > 0 ? ` (${history.redoCount})` : ""}
            </Button>
            {status === "pending" || status === "archived" ? (
              <Button size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90" disabled={busy !== null} onClick={() => setConfirmDialog("approve")}>
                <ShieldCheck className="mr-1 size-3.5" />通过并发布
              </Button>
            ) : status === "approved" ? (
              <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirmDialog("reopen")}>
                <ShieldAlert className="mr-1 size-3.5" />撤回发布
              </Button>
            ) : null}
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className={cn("grid min-h-0 flex-1 grid-cols-1", !pdfHidden && "lg:grid-cols-[minmax(0,36fr)_minmax(0,64fr)]")}>
          {pdfHidden ? null : (
            <section className="flex min-h-0 flex-col border-b bg-muted/30 lg:border-b-0 lg:border-r">
              <iframe
                className="block h-full w-full border-0 bg-background"
                src={`/api/admin/paper-reviews/${paper.id}/pdf/file#view=FitH&toolbar=0&navpanes=0`}
                title="原卷 PDF（教师版）"
              />
            </section>
          )}
          <section className="flex min-h-0 flex-col overflow-hidden bg-background">
            <div ref={contentScrollRef} onScroll={handleContentScroll} className="min-h-0 flex-1 overflow-y-auto">
              <div
                ref={contentRef}
                className="paper-review-content mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-8 sm:py-6"
                onClick={onContentClick}
                dangerouslySetInnerHTML={{ __html: rendered.html }}
              />
            </div>
          </section>
        </div>
      </div>

      <PdfCropDialog
        open={crop.open}
        onOpenChange={(open) => setCrop((prev) => ({ ...prev, open }))}
        paperId={paper.id}
        paperTitle={paper.title}
        mode={crop.mode}
        target={crop.target}
        performOperation={performOperation}
        onApplied={rememberScroll}
      />

      <AlertDialog open={confirmDialog !== null} onOpenChange={(open) => { if (!open && busy !== "status") setConfirmDialog(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmDialog === "approve" ? "通过审核并发布这套试卷？" : "撤回到待审核状态？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDialog === "approve"
                ? "发布后，这套试卷会立刻对题库前台所有用户可见（套卷列表、题组浏览、答题等）。请确认已对照原卷完成核对。"
                : "撤回后，这套试卷会从前台隐藏，仅题库管理权限可见，可以继续修改后再重新发布；已有的用户作答记录会保留。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy === "status"}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy === "status"}
              onClick={() => { if (confirmDialog) void setStatusAction(confirmDialog) }}
            >
              {busy === "status" ? "处理中…" : confirmDialog === "approve" ? "确认通过并发布" : "确认撤回"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
