import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** 旧地址兼容：试卷审核列表已合并进试卷管理页（/admin/papers?status=pending） */
export default async function LegacyPaperReviewsRedirect({ searchParams }: PageProps) {
  const sp = await searchParams
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(sp)) {
    const v = Array.isArray(value) ? value[0] : value
    if (v && key !== "status") params.set(key, v)
  }
  params.set("status", "pending")
  redirect(`/admin/papers?${params.toString()}`)
}
