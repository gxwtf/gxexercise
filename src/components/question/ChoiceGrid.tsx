"use client"

import * as React from "react"
import { MDXRemote, type MDXRemoteSerializeResult } from "next-mdx-remote"
import type { MDXComponents } from "mdx/types"
import { cn } from "@/lib/utils"
import { useMDXComponents } from "@/mdx-components"
import {
  normalizePreferredColumns,
  useAdaptiveChoicesGrid,
} from "@/lib/use-adaptive-choices-grid"

export type ChoiceOption = {
  id: string
  label: string
  labelMdx?: MDXRemoteSerializeResult | null
}

/** 选项标号：单字母转大写加 "."（如 a → A.），非单字母保持原有大写形式 */
export function optionLetter(id: string): string {
  const raw = String(id ?? "")
  return /^[A-Za-z]$/.test(raw) ? `${raw.toUpperCase()}.` : raw.toUpperCase()
}

/** 选项内容：统一 MDX 渲染（公式 / 图片），段落压成行内；labelMdx 为空时显示纯文本 */
export function ChoiceContent({
  option,
  components,
}: {
  option: ChoiceOption
  components?: MDXComponents
}) {
  const defaultComponents = useMDXComponents()
  const baseComponents = components ?? defaultComponents
  const mdxComponents = React.useMemo<MDXComponents>(
    () => ({
      ...baseComponents,
      p: ({ children }: React.HTMLAttributes<HTMLParagraphElement>) => <span>{children}</span>,
    }),
    [baseComponents],
  )

  return (
    <div className="choices-content">
      {option.labelMdx ? (
        <MDXRemote {...option.labelMdx} components={mdxComponents} />
      ) : (
        option.label
      )}
    </div>
  )
}

export interface ChoiceGridProps {
  options: ChoiceOption[]
  preferredColumns?: number
  className?: string
  renderItem: (option: ChoiceOption, index: number) => React.ReactNode
  /** 额外重算触发条件（options 本身已包含在依赖中） */
  deps?: React.DependencyList
}

/**
 * 自适应选择题网格容器：SSR/首帧用 preferredColumns（默认 4）渲染，
 * 水合后再由 useAdaptiveChoicesGrid 按真实宽度在 4 / 2 / 1 列间自适应。
 */
export function ChoiceGrid({
  options,
  preferredColumns = 4,
  className,
  renderItem,
  deps,
}: ChoiceGridProps) {
  const preferred = normalizePreferredColumns(preferredColumns)
  const gridRef = useAdaptiveChoicesGrid(undefined, [options, ...(deps ?? [])])

  return (
    <div
      ref={gridRef}
      className={cn("choices-grid", className)}
      data-preferred-columns={String(preferred)}
      data-choice-columns={String(preferred)}
      style={{ "--choices-columns": String(preferred) } as React.CSSProperties}
    >
      {options.map((option, index) => renderItem(option, index))}
    </div>
  )
}
