"use client"

import { useCallback, useEffect, useRef } from "react"

/** 只允许 4 / 2 / 1 列，避免出现「一行三个」的不整齐排版 */
export const CHOICES_COLUMNS_CANDIDATES = [4, 2, 1] as const
/** 图片选项的最小宽度判据：图片以 min(自然宽度, 140) 作为不可再压缩的宽度 */
export const CHOICES_IMAGE_MIN_WIDTH = 140

export type PreferredChoicesColumns = 1 | 2 | 4

export function normalizePreferredColumns(columns?: number | null): PreferredChoicesColumns {
  return columns === 1 || columns === 2 || columns === 4 ? columns : 4
}

/**
 * 单个 .choices-grid 是否在当前 --choices-columns 下溢出。
 * 判据与 MathBank 一致：
 * - .choices-content 的 scrollWidth 超过 clientWidth + 1（nowrap 下内容放不下）
 * - 内部图片的 min(naturalWidth, 140) 超过 content.clientWidth + 1
 */
export function choicesGridOverflows(grid: HTMLElement): boolean {
  const items = Array.from(grid.querySelectorAll<HTMLElement>(".choices-item"))
  return items.some((item) => {
    const content = item.querySelector<HTMLElement>(".choices-content")
    if (!content) return false
    const images = Array.from(content.querySelectorAll<HTMLImageElement>("img"))
    const imageOverflows = images.some(
      (img) =>
        Math.min(img.naturalWidth || 0, CHOICES_IMAGE_MIN_WIDTH) > content.clientWidth + 1,
    )
    if (imageOverflows) return true
    return content.scrollWidth > content.clientWidth + 1
  })
}

/**
 * 在客户端对 .choices-grid 执行 4/2/1 自适应：
 * 1. 读取 data-preferred-columns（默认 4，只接受 1/2/4）；
 * 2. 测量时设置 data-choices-measuring="true"（CSS 强制 nowrap），
 *    依次试 4 → 2 → 1 列，选第一个不溢出的列数（最少 1）；
 * 3. 用 --choices-columns / data-choice-columns 反映结果；
 * 4. 给超宽的 inline .katex 加 choices-math-scroll，允许横向滚动。
 */
export function adaptChoicesGrid(grid: HTMLElement): void {
  if (!grid || !grid.isConnected || grid.clientWidth <= 0) return

  const parsed = Number.parseInt(grid.getAttribute("data-preferred-columns") || "4", 10)
  const preferred = normalizePreferredColumns(parsed)

  grid
    .querySelectorAll<HTMLElement>(".choices-math-scroll")
    .forEach((math) => math.classList.remove("choices-math-scroll"))

  grid.setAttribute("data-choices-measuring", "true")
  let selected: PreferredChoicesColumns = 1
  for (const columns of CHOICES_COLUMNS_CANDIDATES) {
    if (columns > preferred) continue
    grid.style.setProperty("--choices-columns", String(columns))
    if (!choicesGridOverflows(grid) || columns === 1) {
      selected = columns
      break
    }
  }
  grid.style.setProperty("--choices-columns", String(selected))
  grid.setAttribute("data-choice-columns", String(selected))
  grid.removeAttribute("data-choices-measuring")

  grid.querySelectorAll<HTMLElement>(".choices-content .katex").forEach((math) => {
    const content = math.closest<HTMLElement>(".choices-content")
    if (!content || math.closest(".katex-display")) return
    if (math.offsetWidth > content.clientWidth + 1) {
      math.classList.add("choices-math-scroll")
    }
  })
}

/**
 * 自适应选项网格 hook：可传入外部 ref，也可以直接使用返回的 gridRef。
 * Effect 依赖里传入 options / MDX 等内容标识，内容更新后会自动重算。
 */
export function useAdaptiveChoicesGrid(
  gridRefInput?: React.RefObject<HTMLDivElement | null>,
  deps: React.DependencyList = [],
): React.RefObject<HTMLDivElement | null> {
  const internalRef = useRef<HTMLDivElement | null>(null)
  const gridRef = gridRefInput ?? internalRef
  const lastWidthRef = useRef<number | null>(null)
  const frameRef = useRef<number | null>(null)

  const runAdapt = useCallback(() => {
    const grid = gridRef.current
    if (!grid) return
    lastWidthRef.current = Math.round(grid.getBoundingClientRect().width)
    adaptChoicesGrid(grid)
  }, [gridRef])

  const scheduleAdapt = useCallback(() => {
    if (frameRef.current != null) return
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = null
        runAdapt()
      })
    } else {
      runAdapt()
    }
  }, [runAdapt])

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return

    let cancelled = false
    const abort = new AbortController()
    const observedImages = new WeakSet<HTMLImageElement>()

    const attachImageListeners = () => {
      grid.querySelectorAll<HTMLImageElement>("img").forEach((img) => {
        if (observedImages.has(img)) return
        observedImages.add(img)
        img.addEventListener("load", scheduleAdapt, { signal: abort.signal })
        img.addEventListener("error", scheduleAdapt, { signal: abort.signal })
      })
    }

    // 首次渲染 / options 更新后立即同步测一次
    lastWidthRef.current = Math.round(grid.getBoundingClientRect().width)
    adaptChoicesGrid(grid)
    attachImageListeners()

    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        if (cancelled) return
        for (const entry of entries) {
          // 只按宽度变化重算：列数改变会改高度，若不看宽度会与自身高度变化死循环
          const width = Math.round(entry.contentRect.width)
          if (lastWidthRef.current === width) continue
          lastWidthRef.current = width
          scheduleAdapt()
        }
      })
      observer.observe(grid)
    }

    // 字体加载完成后 KaTeX / 中文度量会变，需要重新量一次
    const fonts = typeof document !== "undefined" ? document.fonts : undefined
    if (fonts?.ready?.then) {
      fonts.ready
        .then(() => {
          if (cancelled) return
          lastWidthRef.current = null
          adaptChoicesGrid(grid)
          attachImageListeners()
        })
        .catch(() => {})
    }

    return () => {
      cancelled = true
      observer?.disconnect()
      abort.abort()
      if (
        frameRef.current != null &&
        typeof window !== "undefined" &&
        typeof window.cancelAnimationFrame === "function"
      ) {
        window.cancelAnimationFrame(frameRef.current)
        frameRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, gridRef, scheduleAdapt])

  return gridRef
}
