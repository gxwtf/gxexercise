/** 试卷审核状态 → 文案 / 样式（浅色与深色成对） */
export interface PaperStatusMeta {
  label: string
  /** 徽标（Badge variant=outline）用 */
  badge: string
  /** 小圆点用 */
  dot: string
}

export function paperStatusMeta(status: string | null | undefined): PaperStatusMeta {
  if (status === "approved") {
    return {
      label: "已通过",
      badge: "border-green-600 bg-green-50 text-green-700 dark:border-green-500 dark:bg-green-950 dark:text-green-300",
      dot: "bg-green-600 dark:bg-green-400",
    }
  }
  if (status === "pending") {
    return {
      label: "待审核",
      badge: "border-amber-500 bg-amber-50 text-amber-700 dark:border-amber-400 dark:bg-amber-950/40 dark:text-amber-300",
      dot: "bg-amber-500 dark:bg-amber-400",
    }
  }
  if (status === "archived") {
    return {
      label: "已归档",
      badge: "border-border bg-muted text-muted-foreground",
      dot: "bg-muted-foreground",
    }
  }
  return { label: status || "—", badge: "", dot: "bg-muted-foreground" }
}
