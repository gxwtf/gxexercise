"use client"

import * as React from "react"
import Link from "next/link"
import { toast } from "sonner"
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileText,
  Redo2,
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
  const [busy, setBusy] = React.useState<null | "operation" | "undo" | "redo" | "status">(null)
  const [crop, setCrop] = React.useState<CropState>({ open: false, mode: "replace", target: null })
  const [confirmDialog, setConfirmDialog] = React.useState<null | "approve" | "reopen">(null)
  const contentScrollRef = React.useRef<HTMLDivElement | null>(null)
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const preserveScrollRef = React.useRef<number | null>(null)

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

  const meta = statusMeta(status)
  const errorIssues = rendered.issues.filter((i) => i.level === "error")
  const warnIssues = rendered.issues.filter((i) => i.level !== "error")
  const undoDisabled = busy !== null || !history.canUndo
  const redoDisabled = busy !== null || !history.canRedo

  return (
    <div className="app-container flex h-[calc(100dvh-4rem)] min-h-[620px] flex-col gap-3 py-3">
      <div className="flex flex-none flex-wrap items-center gap-2.5">
        <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
          <Link href="/admin/questions/paper-reviews"><ArrowLeft className="mr-1 size-4" />试卷审核</Link>
        </Button>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-lg font-bold sm:text-xl">{paper.title}</h1>
            <Badge variant="outline" className={cn("gap-1.5", meta.badge)}>
              <span className={cn("size-1.5 rounded-full", meta.dot)} />
              {meta.label}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {paper.year ? `${paper.year} 年` : ""}{paper.grade ? ` · ${paper.grade}` : ""} · {paper.subject}
            {paper.totalScore != null ? ` · ${paper.totalScore} 分` : ""}{paper.duration != null ? ` · ${paper.duration} 分钟` : ""}
            {" · "}{rendered.groupCount} 题组 / {rendered.questionCount} 小题
            {paper.reviewedAt ? ` · 审核：${paper.reviewedBy || "管理员"} ${new Date(paper.reviewedAt).toLocaleString("zh-CN", { hour12: false })}` : ""}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button variant="ghost" size="icon" asChild title="在新标签页打开原卷 PDF">
            <a href={`/api/admin/paper-reviews/${paper.id}/pdf/file`} target="_blank" rel="noreferrer"><FileText className="size-4" /><span className="sr-only">原卷 PDF</span></a>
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

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,43fr)_minmax(0,57fr)]">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-none items-center gap-2 border-b px-3 py-2 text-sm">
            <strong>原卷 PDF（教师版）</strong>
            <span className="text-xs text-muted-foreground">左侧独立滚动 · 可用 PDF 工具栏缩放</span>
            <Button variant="ghost" size="sm" asChild className="ml-auto h-7 px-2 text-xs">
              <a href={`/api/admin/paper-reviews/${paper.id}/pdf/file`} target="_blank" rel="noreferrer">新窗口打开 <ExternalLink className="ml-1 size-3.5" /></a>
            </Button>
          </div>
          <div className="min-h-0 flex-1 bg-muted/30">
            <iframe
              className="block h-full w-full border-0 bg-background"
              src={`/api/admin/paper-reviews/${paper.id}/pdf/file#view=FitH`}
              title="原卷 PDF（教师版）"
            />
          </div>
        </section>

        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-none flex-wrap items-center gap-2 border-b px-3 py-2 text-sm">
            <strong>试卷内容</strong>
            <span className="text-xs text-muted-foreground">点击图片可替换 / 删除 / 调序 · 题目下方可＋添加图片</span>
            <span className="ml-auto hidden text-xs text-muted-foreground xl:inline">Ctrl/⌘+Z 撤回 · Ctrl/⌘+Shift+Z 重做</span>
          </div>
          <div className="flex-none space-y-2 border-b bg-muted/20 px-3 py-2">
            {status === "approved" ? (
              <div className="flex items-start gap-2 rounded-lg border border-green-500/40 bg-green-50 px-3 py-2 text-xs text-green-800 dark:border-green-500/40 dark:bg-green-950/40 dark:text-green-200">
                <CheckCircle2 className="mt-0.5 size-4 flex-none" />
                <span>已通过审核：前台所有用户可以看到这套试卷；继续编辑会立即影响前台展示。</span>
              </div>
            ) : status === "pending" ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200">
                <ShieldAlert className="mt-0.5 size-4 flex-none" />
                <span>待人工审核：普通用户在前台看不到这套试卷（仅题库管理权限可见）。核对内容与配图后，点击右上角「通过并发布」。</span>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                <ShieldAlert className="mt-0.5 size-4 flex-none" />
                <span>已归档状态：前台不可见；如需重新上线，请先通过并发布。</span>
              </div>
            )}
            {rendered.issues.length > 0 ? (
              <details className="rounded-lg border border-amber-500/30 bg-amber-50/70 text-xs dark:bg-amber-950/20" open={errorIssues.length > 0}>
                <summary className="flex cursor-pointer items-center gap-2 px-3 py-1.5 font-medium text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="size-3.5" />
                  自动质量门提示：阻断 {errorIssues.length} · 警告 {warnIssues.length}
                </summary>
                <ul className="max-h-36 space-y-1 overflow-y-auto px-3 pb-2 text-amber-900 dark:text-amber-100">
                  {[...errorIssues, ...warnIssues].map((issue: ReviewIssue, idx: number) => (
                    <li key={`${issue.code}-${issue.no ?? "p"}-${idx}`} className="flex gap-2">
                      <span className={cn("flex-none rounded px-1 text-[10px] font-semibold", issue.level === "error" ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300")}>
                        {issue.level === "error" ? "阻断" : "警告"}
                      </span>
                      <span>
                        {issue.no != null ? `第 ${issue.no} 题 · ` : ""}<code className="rounded bg-background/70 px-1">{issue.code}</code>
                        {issue.reason ? ` — ${issue.reason}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
          <div ref={contentScrollRef} className="min-h-0 flex-1 overflow-y-auto bg-muted/10">
            <div
              ref={contentRef}
              className="paper-review-content mx-auto max-w-4xl px-4 py-4"
              onClick={onContentClick}
              dangerouslySetInnerHTML={{ __html: rendered.html }}
            />
          </div>
        </section>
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
                : "撤回后，这套试卷会从前台隐藏，仅题库管理权限可见；如果已有用户作答记录将无法撤回。"}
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
