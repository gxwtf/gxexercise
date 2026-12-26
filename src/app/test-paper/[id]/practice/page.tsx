import { prisma } from "@/lib/prisma"
import { escapeLatexBraces, normalizeOptionLabelMath } from "@/lib/mdx-text"
import { notFound, redirect } from "next/navigation"
import { cookies } from "next/headers"
import { getIronSession } from "iron-session"
import { sessionOptions, type SessionData } from "@/lib/iron"
import { serialize } from 'next-mdx-remote/serialize'
import remarkMath from 'remark-math'
import remarkGfm from 'remark-gfm'
import rehypeKatex from 'rehype-katex'
import { TestPaperPractice } from "./TestPaperPractice"
import { AnswerProvider } from "@/components/question-group/AnswerContext"
import { trimSharedMaterialContents, usesSharedMaterial } from "@/lib/shared-material"
import { annotateMaterialScores, usesScoreAnnotation } from "@/lib/score-annotate"

interface PageProps {
  params: Promise<{
    id: string
  }>
}

export default async function TestPaperPracticePage({ params }: PageProps) {
  const { id } = await params

  const session = await getIronSession<SessionData>(await cookies(), sessionOptions)
  if (!session.isLoggedIn || !session.userid) {
    redirect(`/login?back=/test-paper/${id}`)
  }

  const mdxOptions = {
    remarkPlugins: [remarkGfm, remarkMath],
    rehypePlugins: [rehypeKatex],
  }

  const testPaper = await prisma.testPaper.findUnique({
    where: { id },
    include: {
      paperItems: {
        orderBy: { orderIndex: "asc" },
      },
    },
  })

  if (!testPaper || testPaper.reviewStatus !== "approved") {
    notFound()
  }

  const groupIds = testPaper.paperItems.map((item) => item.itemId)

  const questionGroups = await prisma.questionGroup.findMany({
    where: { id: { in: groupIds }, reviewStatus: "approved" },
    include: {
      groupItems: {
        include: { question: true },
        orderBy: { orderIndex: "asc" },
      },
    },
  })

  const groupMap = new Map(questionGroups.map((g) => [g.id, g]))
  const orderedGroups = groupIds.map((gid) => groupMap.get(gid)).filter(Boolean) as typeof questionGroups

  let questionOffset = 1
  const groupsData = await Promise.all(
    orderedGroups.map(async (group) => {
      const startNumber = questionOffset
      const questionCount = group.groupItems.length
      questionOffset += questionCount

      let contentMdx = null
      if (group.content) {
        try {
          // 历史 / 地理 / 政治大题：设问句末补「（6分）」（与单题组练习页同一套规则）
          const materialText = usesScoreAnnotation(group.questionType)
            ? annotateMaterialScores(
                group.content,
                group.groupItems.map((item) => item.question.score)
              )
            : group.content
          const escaped = escapeLatexBraces(materialText)
          contentMdx = await serialize(escaped, { mdxOptions })
        } catch {}
      }

      // 同材料选择题：后续题里重复的材料前缀只在显示时裁掉
      const displayStems = usesSharedMaterial(group.questionType)
        ? trimSharedMaterialContents(group.groupItems.map((item) => item.question.content))
        : group.groupItems.map((item) => item.question.content ?? "")

      const questions = await Promise.all(
        group.groupItems.map(async (item, qi) => {
          const displayStem: string = displayStems[qi] ?? (item.question.content ?? "")
          let stemMdx = null
          if (displayStem) {
            try {
              const escaped = escapeLatexBraces(displayStem)
              stemMdx = await serialize(escaped, { mdxOptions })
            } catch {}
          }

          const options = (item.question.options || []) as Array<{ id: string; label: string }>
          const optionsWithMdx = await Promise.all(
            options.map(async (opt) => {
              try {
                const escaped = escapeLatexBraces(normalizeOptionLabelMath(opt.label))
                const labelMdx = await serialize(escaped, { mdxOptions })
                return { ...opt, labelMdx }
              } catch {
                return { ...opt, labelMdx: null }
              }
            })
          )

          let type = 'single'
          if (item.question.questionType === 'input' || item.question.questionType === 'input2') {
            type = 'input'
          } else if (item.question.questionType === 'text') {
            type = 'text'
          } else if (item.question.questionType === 'multiple') {
            type = 'multiple'
          }

          return {
            id: item.question.id,
            stem: displayStem,
            stemMdx,
            type: type as 'single' | 'multiple' | 'input' | 'text',
            options: optionsWithMdx,
            answer: item.question.answer || '',
          }
        })
      )

      return {
        id: group.id,
        title: group.title,
        questionType: group.questionType,
        category: group.category,
        content: group.content,
        contentMdx,
        questions,
        startQuestionNumber: startNumber,
        score: group.score,
        answerMode: group.answerMode,
      }
    })
  )

  return (
    <AnswerProvider storageKey={`test-paper-${id}`}>
      <TestPaperPractice
        testPaperId={id}
        testPaperTitle={testPaper.title}
        testPaperDuration={testPaper.duration}
        groupsData={groupsData}
      />
    </AnswerProvider>
  )
}