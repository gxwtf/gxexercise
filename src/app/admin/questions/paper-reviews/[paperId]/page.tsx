import { redirect } from "next/navigation"

export const dynamic = "force-dynamic"

interface PageProps {
  params: Promise<{ paperId: string }>
}

/** 旧地址兼容：审核工作台已移到 /admin/papers/reviews/[paperId] */
export default async function LegacyPaperReviewWorkspaceRedirect({ params }: PageProps) {
  const { paperId } = await params
  redirect(`/admin/papers/reviews/${encodeURIComponent(paperId)}`)
}
