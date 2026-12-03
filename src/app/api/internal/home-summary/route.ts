import { createHmac, timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { AI_GRADEABLE, needsAiGrading } from "@/lib/submission-records"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const RECORD_LIMIT = 5
const RECORDS_HREF = "/records"
const ROUTE_PATH = "/api/internal/home-summary"
const CLOCK_SKEW_MS = 60_000
const NO_STORE = { "Cache-Control": "private, no-store" }

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status, headers: NO_STORE })
}

export async function GET(request: Request) {
  const secret = process.env.GXEXERCISE_HOME_SUMMARY_SECRET?.trim()
  if (!secret || secret.length < 32) return errorResponse("Service unavailable", 503)

  const assertedId = request.headers.get("x-gxwtf-user-id") ?? ""
  const timestamp = request.headers.get("x-gxwtf-timestamp") ?? ""
  const signature = request.headers.get("x-gxwtf-signature") ?? ""
  const userId = Number(assertedId)
  // The calling service derives this from its verified session. Prisma User.id is a PostgreSQL Int.
  if (
    !/^[1-9]\d{0,9}$/.test(assertedId) || userId > 2_147_483_647 ||
    !/^\d{13}$/.test(timestamp) || Math.abs(Date.now() - Number(timestamp)) > CLOCK_SKEW_MS ||
    !/^[A-Za-z0-9_-]{43}$/.test(signature)
  ) {
    return errorResponse("Unauthorized", 401)
  }

  const expected = createHmac("sha256", secret)
    .update([request.method, ROUTE_PATH, assertedId, timestamp].join("\n"))
    .digest("base64url")
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return errorResponse("Unauthorized", 401)
  }

  try {
    const pending = { userId, gradingStatus: "pending" }
    const paperFields = {
      id: true,
      score: true,
      createdAt: true,
      submittedAt: true,
      testPaper: { select: { title: true, subject: true, totalScore: true } },
      groupSubmissions: {
        where: { userId, questionGroup: { questionType: { in: AI_GRADEABLE } }, submissions: { some: pending } },
        take: 1,
        select: { id: true },
      },
    } as const
    const [practices, submittedPapers, practicedPapers] = await Promise.all([
      prisma.questionGroupSubmission.findMany({
        where: { userId, testSubmissionId: null },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RECORD_LIMIT,
        select: {
          id: true,
          score: true,
          createdAt: true,
          questionGroup: { select: { title: true, subject: true, score: true, questionType: true } },
          submissions: { where: pending, take: 1, select: { id: true } },
        },
      }),
      prisma.testPaperSubmission.findMany({
        where: { userId, submittedAt: { not: null } },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        take: RECORD_LIMIT,
        select: paperFields,
      }),
      prisma.testPaperSubmission.findMany({
        where: { userId, submittedAt: null, groupSubmissions: { some: { userId } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RECORD_LIMIT,
        select: paperFields,
      }),
    ])

    const records = [
      ...practices.map(row => ({
        id: row.id,
        kind: "practice" as const,
        title: row.questionGroup.title,
        subject: row.questionGroup.subject,
        score: row.score,
        maxScore: row.questionGroup.score,
        pending: needsAiGrading(row.questionGroup.questionType) && row.submissions.length > 0,
        submittedAt: row.createdAt.toISOString(),
      })),
      ...[...submittedPapers, ...practicedPapers].map(row => ({
        id: row.id,
        kind: "paper" as const,
        title: row.testPaper.title,
        subject: row.testPaper.subject,
        score: row.score,
        maxScore: row.testPaper.totalScore,
        pending: row.groupSubmissions.length > 0,
        submittedAt: (row.submittedAt ?? row.createdAt).toISOString(),
      })),
    ]
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt) || b.id.localeCompare(a.id))
      .slice(0, RECORD_LIMIT)
      .map(({ id: _id, ...row }) => ({
        ...row,
        maxScore: row.maxScore !== null && row.maxScore > 0 ? row.maxScore : null,
        href: `${RECORDS_HREF}?${new URLSearchParams({ subject: row.subject })}`,
      }))

    return Response.json({ recordsHref: RECORDS_HREF, records }, { headers: NO_STORE })
  } catch (error) {
    console.error("[home-summary] Failed to load exercise records", error)
    return errorResponse("Service unavailable", 503)
  }
}
