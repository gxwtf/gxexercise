"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  ExternalLink,
  FileDown,
  Info,
  Loader2,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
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
import { AdminBackButton } from "@/components/admin/question-bank/AdminBackButton"
import { TagsInput } from "@/components/admin/question-bank/TagsInput"
import { formatScoreValue, pickChangedFields } from "@/components/admin/question-bank/form-utils"
import { subjects } from "@/constants/subjects"
import { paperStatusMeta } from "@/lib/paper-status"
import { cn } from "@/lib/utils"

export interface PaperEditorPaper {
  id: string
  title: string
  subject: string
  source: string
  grade: string | null
  year: number | null
  duration: number | null
  description: string | null
  tags: string[]
  reviewStatus: string
  reviewBatch: string | null
  reviewedBy: string | null
  reviewedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface PaperEditorGroup {
  id: string
  orderIndex: number
  title: string
  category: string
  questionType: string
  typeLabel: string
  score: number
  questionCount: number
}

interface Props {
  paper: PaperEditorPaper
  /** 由各题组分值自动合计（题组分值 = 单题分值合计） */
  derivedTotal: number
  groups: PaperEditorGroup[]
  totalQuestions: number
}

interface PaperFormValues {
  title: string
  subject: string
  source: string
  grade: string
  year: number | null
  duration: number | null
  description: string
  tags: string[]
}

const PAPER_FORM_KEYS = [
  "title",
  "subject",
  "source",
  "grade",
  "year",
  "duration",
  "description",
  "tags",
] as const satisfies readonly (keyof PaperFormValues)[]

function toFormValues(paper: PaperEditorPaper): PaperFormValues {
  return {
    title: paper.title,
    subject: paper.subject,
    source: paper.source,
    grade: paper.grade ?? "",
    year: paper.year ?? null,
    duration: paper.duration ?? null,
    description: paper.description ?? "",
    tags: [...paper.tags],
  }
}

function fromApiPaper(raw: Record<string, unknown>, fallback: PaperFormValues): PaperFormValues {
  return {
    title: String(raw.title ?? fallback.title),
    subject: String(raw.subject ?? fallback.subject),
    source: String(raw.source ?? fallback.source),
    grade: raw.grade == null ? "" : String(raw.grade),
    year: typeof raw.year === "number" ? raw.year : null,
    duration: typeof raw.duration === "number" ? raw.duration : null,
    description: raw.description == null ? "" : String(raw.description),
    tags: Array.isArray(raw.tags) ? raw.tags.map((t) => String(t)) : [],
  }
}

function validatePaperDraft(draft: PaperFormValues): string | null {
  if (!draft.title.trim()) return "标题不能为空"
  if (draft.title.trim().length > 255) return "标题不能超过 255 字"
  if (!draft.subject.trim()) return "请选择学科"
  if (draft.source.trim().length > 200) return "来源不能超过 200 字"
  if (draft.grade.trim().length > 50) return "年级不能超过 50 字"
  if (draft.year !== null && (!Number.isInteger(draft.year) || draft.year < 1900 || draft.year > 2100)) {
    return "年份应为 1900–2100 之间的整数"
  }
  if (draft.duration !== null && (!Number.isInteger(draft.duration) || draft.duration < 1 || draft.duration > 1000)) {
    return "考试时长应为 1–1000 之间的整数（分钟）"
  }
  if (draft.description.length > 200_000) return "描述不能超过 20 万字"
  if (draft.tags.length > 40) return "标签最多 40 个"
  if (draft.tags.some((t) => t.length > 30)) return "单个标签不能超过 30 字"
  return null
}

export function PaperEditor({ paper, derivedTotal, groups, totalQuestions }: Props) {
  const router = useRouter()
  const [base, setBase] = React.useState<PaperFormValues>(() => toFormValues(paper))
  const [draft, setDraft] = React.useState<PaperFormValues>(() => toFormValues(paper))
  const [saving, setSaving] = React.useState(false)
  const [syncKey, setSyncKey] = React.useState(0)
  const [status, setStatus] = React.useState(paper.reviewStatus)
  const [busyStatus, setBusyStatus] = React.useState(false)
  const [confirmAction, setConfirmAction] = React.useState<null | "approve" | "reopen">(null)

  const changes = pickChangedFields(base, draft, PAPER_FORM_KEYS)
  const dirty = Object.keys(changes).length > 0
  const statusMeta = paperStatusMeta(status)

  React.useEffect(() => {
    if (!dirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [dirty])

  const update = (patch: Partial<PaperFormValues>) => {
    setDraft((prev) => ({ ...prev, ...patch }))
  }

  const reset = () => {
    setDraft({ ...base, tags: [...base.tags] })
    setSyncKey((key) => key + 1)
  }

  const save = async () => {
    const problem = validatePaperDraft(draft)
    if (problem) {
      toast.error(problem)
      return
    }
    if (!dirty) {
      toast.info("试卷信息没有改动")
      return
    }
    const body: Record<string, unknown> = { ...changes }
    if ("title" in body) body.title = draft.title.trim()
    if ("source" in body) body.source = draft.source.trim()
    if ("grade" in body) body.grade = draft.grade.trim() ? draft.grade.trim() : null
    if ("description" in body) body.description = draft.description.trim() ? draft.description : null

    setSaving(true)
    try {
      const res = await fetch(`/api/admin/papers/${paper.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(String(json.error || `保存失败（${res.status}）`))
      }
      const next = fromApiPaper(json.data.paper as Record<string, unknown>, base)
      setBase(next)
      setDraft({ ...next, tags: [...next.tags] })
      setSyncKey((key) => key + 1)
      toast.success("试卷信息已保存")
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "保存失败，请稍后重试")
    } finally {
      setSaving(false)
    }
  }

  const changeStatus = async (action: "approve" | "reopen") => {
    setBusyStatus(true)
    try {
      const res = await fetch(`/api/admin/papers/${paper.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(String(json.error || "操作失败"))
      }
      setStatus(String(json.data?.status ?? (action === "approve" ? "approved" : "pending")))
      toast.success(String(json.message || json.data?.message || "状态已更新"))
      router.refresh()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "操作失败")
    } finally {
      setBusyStatus(false)
      setConfirmAction(null)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <AdminBackButton dirty={dirty} fallbackHref="/admin/papers" subject={paper.title} />
          <h1 className="truncate text-xl font-semibold text-foreground" title={paper.title}>
            {paper.title}
          </h1>
          <Badge variant="outline" className={cn("gap-1.5 whitespace-nowrap", statusMeta.badge)}>
            <span className={cn("size-1.5 rounded-full", statusMeta.dot)} />
            {statusMeta.label}
          </Badge>
          {dirty ? <Badge variant="secondary">有未保存的改动</Badge> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status === "approved" ? (
            <Button asChild variant="outline" size="sm">
              <Link href={`/test-paper/${paper.id}`} target="_blank" rel="noreferrer">
                <ExternalLink />
                前台预览
              </Link>
            </Button>
          ) : null}
          {paper.reviewBatch ? (
            <>
              <Button asChild variant="outline" size="sm">
                <Link href={`/admin/papers/reviews/${paper.id}`}>打开审核工作台</Link>
              </Button>
              <Button asChild variant="outline" size="sm" title="下载原卷 PDF（教师版）">
                <a href={`/api/admin/paper-reviews/${paper.id}/pdf/file`} target="_blank" rel="noreferrer">
                  <FileDown />
                  原卷 PDF
                </a>
              </Button>
            </>
          ) : null}
          {status === "approved" ? (
            <Button variant="outline" size="sm" disabled={busyStatus} onClick={() => setConfirmAction("reopen")}>
              <ShieldAlert className="mr-1 size-3.5" />撤回发布
            </Button>
          ) : (
            <Button
              size="sm"
              className="bg-brand text-brand-foreground hover:bg-brand/90"
              disabled={busyStatus}
              onClick={() => setConfirmAction("approve")}
            >
              <ShieldCheck className="mr-1 size-3.5" />通过并发布
            </Button>
          )}
        </div>
      </div>

      <section className="rounded-xl border bg-card p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">试卷基本信息</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              标题、分类、标签等元信息决定试卷列表与前台展示；保存会记入修改记录。
            </p>
          </div>
          {dirty ? <Badge variant="secondary">有未保存的改动</Badge> : <Badge variant="outline">已同步</Badge>}
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="paper-title">
              标题 <span className="text-destructive">*</span>
            </Label>
            <Input
              id="paper-title"
              value={draft.title}
              onChange={(event) => update({ title: event.target.value })}
              placeholder="如：2025北京朝阳高三二模物理"
              maxLength={255}
              disabled={saving}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="paper-subject">学科</Label>
              <Select value={draft.subject} onValueChange={(value) => update({ subject: value })} disabled={saving}>
                <SelectTrigger id="paper-subject" className="w-full">
                  <SelectValue placeholder="选择学科">{draft.subject || undefined}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {subjects.map((subject) => (
                    <SelectItem key={subject} value={subject}>
                      {subject}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paper-year">年份</Label>
              <Input
                id="paper-year"
                type="number"
                min={1900}
                max={2100}
                value={draft.year ?? ""}
                onChange={(event) =>
                  update({ year: event.target.value === "" ? null : Number(event.target.value) })
                }
                placeholder="如 2025"
                disabled={saving}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paper-duration">考试时长（分钟）</Label>
              <Input
                id="paper-duration"
                type="number"
                min={1}
                max={1000}
                value={draft.duration ?? ""}
                onChange={(event) =>
                  update({ duration: event.target.value === "" ? null : Number(event.target.value) })
                }
                placeholder="如 120"
                disabled={saving}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paper-grade">年级</Label>
              <Input
                id="paper-grade"
                value={draft.grade}
                onChange={(event) => update({ grade: event.target.value })}
                placeholder="如：高三"
                maxLength={50}
                disabled={saving}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="paper-source">来源</Label>
              <Input
                id="paper-source"
                value={draft.source}
                onChange={(event) => update({ source: event.target.value })}
                placeholder="如：2025北京朝阳高三二模"
                maxLength={200}
                disabled={saving}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="paper-total-readonly">试卷总分</Label>
              {/* 只读：由各题组分值自动合计（题组分值 = 单题分值合计），不能手改 */}
              <div
                id="paper-total-readonly"
                className="flex h-8 items-center gap-1.5 rounded-lg border border-input bg-muted/40 px-2.5 text-sm"
              >
                <span className="font-medium">{formatScoreValue(derivedTotal)} 分</span>
                <span className="text-xs text-muted-foreground">自动合计</span>
              </div>
              <p className="text-xs text-muted-foreground">
                由各题组分值自动合计；题组分值由单题分值合计。想改总分请修改单题的小分。
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="paper-description">描述</Label>
            <Textarea
              id="paper-description"
              value={draft.description}
              onChange={(event) => update({ description: event.target.value })}
              rows={3}
              placeholder="试卷说明（可留空）"
              disabled={saving}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="paper-tags">标签</Label>
            <TagsInput
              key={syncKey}
              id="paper-tags"
              value={draft.tags}
              onChange={(tags) => update({ tags })}
              disabled={saving}
            />
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
          <p className="text-xs text-muted-foreground">修改试卷信息会记入修改记录；已有作答记录不受影响。</p>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={reset} disabled={!dirty || saving}>
              <RotateCcw />
              重置
            </Button>
            <Button type="button" size="sm" onClick={() => void save()} disabled={!dirty || saving}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />}
              {saving ? "保存中…" : "保存基本信息"}
            </Button>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">试卷题组</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              共 {groups.length} 个题组 / {totalQuestions} 道小题。点开题组进入题组编辑页（与题库管理相同），单题在题组编辑页的「单题」板块中处理。
            </p>
          </div>
          <div className="text-xs text-muted-foreground">
            创建：{new Date(paper.createdAt).toLocaleString("zh-CN", { hour12: false })} · 最后更新：
            {new Date(paper.updatedAt).toLocaleString("zh-CN", { hour12: false })}
          </div>
        </div>

        {groups.length === 0 ? (
          <div className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground">
            这套试卷下还没有题组。
          </div>
        ) : (
          <div className="space-y-2">
            {groups.map((group, groupIndex) => (
              <Link
                key={group.id}
                href={`/admin/questions/${group.id}`}
                className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-muted/40"
              >
                <span className="inline-flex size-7 flex-none items-center justify-center rounded-full bg-muted text-xs font-semibold">
                  {groupIndex + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold" title={group.title}>
                    {group.title}
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <Badge variant="outline" className="font-normal">{group.typeLabel}</Badge>
                    {group.category ? <Badge variant="secondary" className="font-normal">{group.category}</Badge> : null}
                    <span>{group.questionCount} 道小题</span>
                    <span>· 题组分值 {formatScoreValue(group.score)} 分</span>
                  </span>
                </span>
                <span className="flex-none text-xs font-medium text-brand">编辑题组 →</span>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border bg-card p-4 text-xs text-muted-foreground">
        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Info className="size-4" />
          说明
        </h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>试卷总分不能直接修改，由各题组分值自动合计；题组分值由单题分值合计。修改单题小分后会自动重算并回写。</li>
          <li>点开题组会进入题库管理的题组编辑页（与题库管理一致），单题在题组编辑页的「单题」板块中处理。</li>
          <li>「通过并发布」后前台可见；发布后可随时「撤回发布」回到待审核状态继续修改，已有作答记录会保留。</li>
              </ul>
      </section>

      <AlertDialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open && !busyStatus) setConfirmAction(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmAction === "approve" ? "通过审核并发布这套试卷？" : "撤回到待审核状态？"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmAction === "approve"
                ? "发布后，这套试卷会立刻对题库前台所有用户可见（套卷列表、题组浏览、答题等）。请确认已核对内容与配图。"
                : "撤回后，这套试卷会从前台隐藏，仅题库管理权限可见，可以继续修改后再重新发布；已有的用户作答记录会保留。"}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyStatus}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={busyStatus}
              onClick={() => {
                if (confirmAction) void changeStatus(confirmAction)
              }}
            >
              {busyStatus ? "处理中…" : confirmAction === "approve" ? "确认通过并发布" : "确认撤回"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
