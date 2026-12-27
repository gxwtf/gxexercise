import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

/** 试卷审核列表已合并进试卷管理页（/admin/papers?status=pending），旧地址直接跳转 */
export default function LegacyPaperReviewsRedirect() {
  redirect("/admin/papers?status=pending")
}
