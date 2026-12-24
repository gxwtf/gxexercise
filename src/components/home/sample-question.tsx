"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, RotateCcw } from "lucide-react"
import { MDXRemote, type MDXRemoteSerializeResult } from "next-mdx-remote"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useMDXComponents } from "@/mdx-components"
import { ChoiceContent, ChoiceGrid, optionLetter } from "@/components/question/ChoiceGrid"
import { cn } from "@/lib/utils"

/**
 * 首页「免登录试一道」：题目全部来自北京高考真题（`/api/home-sample`）。
 * 题干、选项、解析由服务端按主站同一套 MDX 规则序列化，支持公式、图片、表格、
 * 加点（<Dot>）与下划线（<U>）；选项沿用内部做题页的试卷式无边框选项网格。
 * 先选（不揭晓）→ 点「看看答案」才判分；判分前也能「换一道」。
 */

interface SampleOption {
  id: string
  label: string
  labelMdx: MDXRemoteSerializeResult | null
}

interface Sample {
  id: string
  subject: string
  topic: string
  prompt: string
  promptMdx: MDXRemoteSerializeResult | null
  options: SampleOption[]
  analysisAvailable: boolean
  continueHref: string
}

interface GradeResult {
  correct: boolean
  correctOptionId: string
  analysis: string
  analysisMdx: MDXRemoteSerializeResult | null
  continueHref: string
}

type Status = "loading" | "idle" | "grading" | "done" | "error"

/** 题干只有一张图（化学截图题）：题号与图片顶端对齐，图片占满内容宽度 */
function isImageOnlyStem(text?: string) {
  if (!text) return false
  const t = text.trim()
  return /^!\[[^\]]*\]\([^)]*\)$/.test(t) || /^<QImg\b[^>]*\/>$/.test(t)
}

export default function SampleQuestion() {
  const [sample, setSample] = useState<Sample | null>(null)
  const [selected, setSelected] = useState<string>("")
  const [result, setResult] = useState<GradeResult | null>(null)
  const [status, setStatus] = useState<Status>("loading")
  const [error, setError] = useState<string>("")
  const alive = useRef(true)
  const components = useMDXComponents()

  const load = useCallback(async () => {
    setStatus("loading")
    setError("")
    setSample(null)
    setSelected("")
    setResult(null)
    try {
      const res = await fetch("/api/home-sample", { cache: "no-store", headers: { Accept: "application/json" } })
      const data = await res.json()
      if (!alive.current) return
      if (!res.ok) {
        setError(typeof data?.error === "string" ? data.error : "暂时取不到体验题")
        setStatus("error")
        return
      }
      setSample(data as Sample)
      setStatus("idle")
    } catch {
      if (!alive.current) return
      setError("网络不太顺，稍后再试一次。")
      setStatus("error")
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void load()
    return () => {
      alive.current = false
    }
  }, [load])

  const submit = useCallback(async () => {
    if (!sample || !selected || status === "grading") return
    setStatus("grading")
    try {
      const res = await fetch("/api/home-sample", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ id: sample.id, selected }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(typeof data?.error === "string" ? data.error : "核对答案失败")
        setStatus("error")
        return
      }
      setResult(data as GradeResult)
      setStatus("done")
    } catch {
      setError("网络不太顺，稍后再试一次。")
      setStatus("error")
    }
  }, [sample, selected, status])

  /** 选项文字色：对/错/未选，全部成对写浅深两套 */
  const optionTextClass = (id: string) => {
    if (status === "done" && result) {
      if (id === result.correctOptionId) return "text-green-700 dark:text-green-300"
      if (id === selected) return "text-red-700 dark:text-red-300"
      return "text-muted-foreground"
    }
    return "text-foreground"
  }

  /** 选项左侧单选圆点：去掉卡片边框，和内部做题页的选项观感保持一致 */
  const optionIndicatorClass = (id: string) => {
    if (status === "done" && result) {
      if (id === result.correctOptionId) {
        return "border-green-600 bg-green-50 dark:border-green-400 dark:bg-green-950/40"
      }
      if (id === selected) {
        return "border-red-600 bg-red-50 dark:border-red-400 dark:bg-red-950/40"
      }
      return "border-border"
    }
    if (id === selected) return "border-primary bg-primary"
    return "border-input group-hover:border-ring"
  }

  const optionDotClass = (id: string) => {
    if (status === "done" && result) {
      if (id === result.correctOptionId) return "bg-green-600 dark:bg-green-300"
      if (id === selected) return "bg-red-600 dark:bg-red-300"
    }
    return "bg-primary-foreground"
  }

  const optionDotVisible = (id: string) => {
    if (status === "done" && result) {
      return id === result.correctOptionId || id === selected
    }
    return id === selected
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2">
            先做一道真题
            {sample && (
              <Badge variant="outline">
                {sample.subject} · {sample.topic}
              </Badge>
            )}
          </CardTitle>
          <span className="text-xs text-muted-foreground">不用登录，做完就能看答案与解析</span>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {status === "loading" && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
            <span className="size-3.5 animate-spin rounded-full border-2 border-border border-t-primary" aria-hidden="true" />
            正在准备一道体验题…
          </div>
        )}

        {status === "error" && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted-foreground">{error || "暂时取不到体验题。"}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RotateCcw aria-hidden="true" />
              再试一次
            </Button>
          </div>
        )}

        {sample && status !== "error" && (
          <>
            {/* 内容区跟随 Card 底色（不能写 bg-background：深色模式下它比 --card 更黑，会出现一块黑底） */}
            <div className="font-question">
              <div className={isImageOnlyStem(sample.prompt) ? "flex items-start gap-1" : "flex items-baseline gap-1"}>
                <span className={isImageOnlyStem(sample.prompt) ? "shrink-0 pt-[2px] text-lg font-medium leading-none" : "shrink-0 text-lg font-medium"}>
                  1.
                </span>
                <div
                  className={cn(
                    "min-w-0 flex-1 text-lg font-medium text-foreground",
                    isImageOnlyStem(sample.prompt) && "qimage-full mt-[3px]",
                  )}
                >
                  {sample.promptMdx ? (
                    <MDXRemote {...sample.promptMdx} components={components} />
                  ) : (
                    <span className="whitespace-pre-wrap">{sample.prompt}</span>
                  )}
                </div>
              </div>

              <div className="mt-4">
                <ChoiceGrid
                  options={sample.options}
                  className="font-question font-medium"
                  deps={[sample.id, status, selected, result?.correctOptionId]}
                  renderItem={(opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelected(opt.id)}
                      disabled={status === "grading" || status === "done"}
                      aria-pressed={selected === opt.id}
                      className={cn(
                        "choices-item group w-full cursor-pointer rounded-sm bg-transparent p-0 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-default",
                        optionTextClass(opt.id),
                      )}
                    >
                      <span className="choices-control flex shrink-0 items-center">
                        <span
                          className={cn(
                            "inline-flex size-4 items-center justify-center rounded-full border transition-colors",
                            optionIndicatorClass(opt.id),
                          )}
                          aria-hidden="true"
                        >
                          {optionDotVisible(opt.id) && (
                            <span className={cn("size-1.5 rounded-full", optionDotClass(opt.id))} />
                          )}
                        </span>
                      </span>
                      <span className="choices-label">{optionLetter(opt.id)}</span>
                      {(opt.label || opt.labelMdx) && (
                        <ChoiceContent option={opt} components={components} />
                      )}
                    </button>
                  )}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {status !== "done" ? (
                <>
                  <Button onClick={() => void submit()} disabled={!selected || status === "grading"}>
                    {status === "grading" ? "正在核对…" : "看看答案"}
                  </Button>
                  <Button variant="outline" onClick={() => void load()}>
                    <RotateCcw aria-hidden="true" />
                    换一道
                  </Button>
                  {!selected && <span className="text-xs text-muted-foreground">选一个选项再点「看看答案」</span>}
                </>
              ) : (
                <>
                  <Badge
                    variant="outline"
                    className={
                      result?.correct
                        ? "border-green-500 bg-green-50 text-green-700 dark:border-green-400 dark:bg-green-950 dark:text-green-300"
                        : "border-red-500 bg-red-50 text-red-700 dark:border-red-400 dark:bg-red-950 dark:text-red-300"
                    }
                  >
                    {result?.correct ? "答对了" : `正确答案 ${result?.correctOptionId}`}
                  </Badge>
                  <Button asChild>
                    <Link href={result?.continueHref ?? "/questions"}>
                      去题库继续练
                      <ArrowUpRight aria-hidden="true" />
                    </Link>
                  </Button>
                  <Button variant="outline" onClick={() => void load()}>
                    <RotateCcw aria-hidden="true" />
                    换一道
                  </Button>
                </>
              )}
            </div>

            {status === "done" && result && (
              <div className="space-y-2 border-t border-border pt-4">
                <p className="text-sm font-medium text-muted-foreground">{result.analysis ? "解析" : "说明"}</p>
                {result.analysisMdx ? (
                  <div className="prose max-w-none font-question dark:prose-invert">
                    <MDXRemote {...result.analysisMdx} components={components} />
                  </div>
                ) : (
                  <p className="whitespace-pre-wrap font-question text-sm leading-relaxed text-foreground">
                    {result.analysis || "这道真题的原卷没有附解析，可以去题库里看答案与同类题。"}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
