"use client"

import { resolveBackTarget } from "@/lib/practice-entry"
import * as React from "react"
import { useRouter } from "next/navigation"
import { Award, ChevronLeft, FileDown, FileText, RotateCcw, SquarePen } from "lucide-react"
import { EmptyState } from "@/components/EmptyState"
import { MDXRemote, type MDXRemoteSerializeResult } from "next-mdx-remote"
import { useMDXComponents, MathInput2Provider } from "@/mdx-components"
import { Separator } from "@/components/ui/separator"
import { QuestionSwitcher, type QuestionSwitcherItem } from "@/components/review/QuestionSwitcher"
import { ChoiceReview } from "@/components/review/ChoiceReview"
import { SubmissionHistoryTable, type SubmissionHistoryItem } from "@/components/review/SubmissionHistoryTable"
import { QuestionSection } from "@/components/QuestionSection"
import { EnglishReading, ClozeContext } from "@/components/article/english-reading"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Button } from "@/components/ui/button"
import { QueueStatus } from "@/components/review/QueueStatus"
import { EssaySheet, EssaySkipNotice } from "@/components/review/EssaySheet"
import type { EssayReviewPublic } from "@/lib/essay-review"
import { Checkbox } from "@/components/ui/checkbox"
import { Badge } from "@/components/ui/badge"
import { excellentCriteriaText } from "@/lib/excellent-answer-rules"
import Link from "next/link"
import { pickOneModeLabel } from "@/lib/pick-one"
import { normalizeChoiceAnswer } from "@/lib/answer-check"
import { formatDateTime, round1 } from "@/lib/submission-records"

interface ReviewContentData {
    questionGroup: {
        id: string
        title: string
        questionType: string
        category: string
    }
    articleMdx: MDXRemoteSerializeResult | null
    stemMdx: MDXRemoteSerializeResult | null
    /**
     * 题干自带卷面编号（政治 / 历史 / 地理大题的「（1）（2）」）：
     * true 时不再在题干前面叠系统题号，避免「1.（1）结合材料…」这种重复。
     */
    stemHasOwnNumber: boolean
    analysisMdx: MDXRemoteSerializeResult | null
    questionSwitcherItems: QuestionSwitcherItem[]
    currentQuestion: {
        id: string
        questionType: string
    }
    options: Array<{ id: string; label: string; labelMdx?: MDXRemoteSerializeResult | null }>
    correctAnswer: string
    correctAnswerMdx: MDXRemoteSerializeResult | null
    userAnswer: string | null
    userAnswerMdx: MDXRemoteSerializeResult | null
    isCorrect: boolean | null
    gradingStatus: string | null
    currentIndex: number
    historyItems: SubmissionHistoryItem[]
    correctRate: number | null
    allUserBlanks: Record<string, string>
    allCorrectBlanks: Record<string, string>
    allBlankCorrect?: Record<string, boolean>
    currentSubmissionId: string | null
    /** 本次回顾的那一次作答的提交时间（没有作答时 null） */
    submittedAt: Date | null
    /** 当前用户能否管理题库（网站管理员 / 题目审核名单成员）：决定页头是否显示「管理题目」 */
    canManageQuestions: boolean
    isSubjective: boolean
    userScore: number | null
    questionScore: number
    avgScore: number | null
    excellentAnswers: ExcellentAnswerView[]
    shareAsExcellent: boolean | null
    aiFeedback: string | null
    /**
     * 语文大作文的 AI 批阅单（判分标准 v1.5，北京卷议论文）。
     * 服务端已用 toPublicEssayReview() 剥成学生可见字段（分数 / 档位 / 分数段 / 判词 /
     * 修改建议 / 最该动的地方 / 字数），**不含任何 internal 判分过程**。
     */
    essayReview: EssayReviewPublic | null
    /** 语文大作文「明确不评分」的原因（如 non-argumentative）：终态，不提示稍后重试 */
    essaySkipReason: string | null
    /** 需要展示评分明细（内容/语言/结构）的 AI 反馈：作文一律有；其它题型仅当带 subScores 时才有 */
    detailedFeedback: Record<string, unknown> | null
    detailedSubMaxes: { contentMax: number; languageMax: number; structureMax: number } | null
    overallCommentMdx: MDXRemoteSerializeResult | null
    lineCorrectionsMdx: MDXRemoteSerializeResult | null
    correctionsMdx: MDXRemoteSerializeResult | null
    betterExpressionsMdx: MDXRemoteSerializeResult | null
    modelEssayMdx: MDXRemoteSerializeResult | null
    /** 任选一题（二选一 / 三选一）板块的回顾信息；非 pick-one 组为 null */
    pickOne?: {
        enabled: boolean
        total: number
        pickedIndex: number | null
        pickedScore: number | null
        pickedGradingStatus: string | null
        pickedMax: number
        isCurrentPicked: boolean
    } | null
}

interface ExcellentAnswerView {
    id: string
    userId: number
    userName: string
    score: number
    maxScore: number
    answer: string
    answerMdx: MDXRemoteSerializeResult | null
    isMine: boolean
}

interface ReviewContentProps {
    data: ReviewContentData
    basePath: string
}

/**
 * 返回：回到「进入做题页之前的那一页」——列表页点卡片时按题组 id 记下过（含 ?year=2020 这类
 * 筛选条件），没有就退回浏览器历史，再没有才回首页。口径统一在 @/lib/practice-entry。
 */
function useGoBack(groupId?: string) {
    const router = useRouter()
    return React.useCallback(() => {
        const target = resolveBackTarget(groupId)
        if (target.type === "back") router.back()
        else router.push(target.url)
    }, [router, groupId])
}

function getQuestionCategory(questionType: string, groupType: string): "choice" | "fill" | "essay" {
    if (questionType === "single" || questionType === "multiple" || questionType === "choice") return "choice"
    const combined = `${questionType} ${groupType}`
    if (combined.includes("选择") || combined.includes("七选五") || (groupType === "math-choice" || groupType === "physics-choice" || groupType === "chemistry-choice" || groupType === "biology-choice" || groupType === "history-choice" || groupType === "geography-choice" || groupType === "politics-choice")) return "choice"
    if (combined.includes("填空") || combined.includes("语法") || combined.includes("grammar") || combined.includes("input2") || groupType === "word-choice" || groupType === "math-fill") return "fill" 
    if (groupType === "biology-fill" || groupType === "history-fill" || groupType === "geography-fill" || groupType === "politics-fill" || groupType === "physics-fill") return "fill"
    if (combined.includes("解答") || combined.includes("阅读表达") || combined.includes("reading-expression") || combined.includes("写作") || combined.includes("en-writing")) return "essay"
    // 数学解答题 / 物理计算题：整题一条 text 单题，走「我的作答 / 参考答案」两块（与作文同一个分支）
    if (groupType === "math-solve" || groupType === "physics-solve") return "essay"
    if (groupType === "chinese-reading") {
        if (questionType === "input" || questionType === "input2") return "fill"
        if (questionType === "text") return "essay"
    }
    if (groupType === "politics" && questionType === "text") return "essay"
    if (groupType === "chinese-essay" || groupType === "chinese-micro-writing") return "essay"
    return "choice"
}

export function ReviewContent({ data, basePath }: ReviewContentProps) {
    const components = useMDXComponents()
    const goBack = useGoBack(data.questionGroup.id)
    const {
        questionGroup,
        articleMdx,
        stemMdx,
        stemHasOwnNumber,
        analysisMdx,
        questionSwitcherItems,
        currentQuestion,
        options,
        correctAnswer,
        correctAnswerMdx,
        userAnswer,
        userAnswerMdx,
        isCorrect,
        gradingStatus,
        currentIndex,
        historyItems,
        correctRate,
        allUserBlanks,
        allCorrectBlanks,
        allBlankCorrect,
        isSubjective,
        userScore,
        questionScore,
        avgScore,
        excellentAnswers,
        shareAsExcellent,
        aiFeedback,
        essayReview,
        essaySkipReason,
        detailedFeedback,
        detailedSubMaxes,
        overallCommentMdx,
        lineCorrectionsMdx,
        correctionsMdx,
        betterExpressionsMdx,
        modelEssayMdx,
        pickOne,
    } = data

    const category = getQuestionCategory(currentQuestion.questionType, questionGroup.questionType)
    const isChoiceType = category === "choice"
    const isEnWriting = questionGroup.questionType === "en-writing"
    // 语文大作文：答案字段是脏数据（有录入批次把文言文参考译文塞进了 answer），
    // 学生页整块隐藏「参考答案」；它的「参考」是 AI 批阅单（判词 + 修改建议）。
    const isChineseEssay = questionGroup.questionType === "chinese-essay"
    const isMathType = ["math-fill", "math-choice", "math-solve", "physics-choice", "physics-solve", "chemistry-choice", "biology-choice", "history-choice", "geography-choice", "politics-choice"].includes(questionGroup.questionType)
    const isWordChoice = questionGroup.questionType === "word-choice"
    // 名著阅读：没有阅读区，材料直接排在题目上方
    const isNamedBook = questionGroup.category === "名著"
    const showArticlePanel = !isEnWriting && !isMathType && !isWordChoice && !isNamedBook && !!articleMdx
    const hasMultipleQuestions = questionSwitcherItems.length > 1
    const correctRateDisplay = correctRate != null ? `${Math.round(correctRate * 100)}%` : "-"
    // 只有「主观题待批改」才算 pending；客观题历史脏数据里 pending 但已有分数的，按已判分显示
    const isPending = gradingStatus === "pending" && userScore == null
    // 微写作/大作文暂时不判分；没作答的主观题也不该显示「评阅中」
    const isSkipped = gradingStatus === "skipped"

    const displayUserAnswer = userAnswer
        ? (isChoiceType ? userAnswer.toUpperCase() : userAnswer)
        : null
    const hasAnswer = !!(displayUserAnswer && displayUserAnswer.trim())
    const displayCorrectAnswer = isChoiceType ? correctAnswer.toUpperCase() : correctAnswer
    const correctLetterSet = new Set([...normalizeChoiceAnswer(correctAnswer)])
    // 选择题答案逐字母着色：选对的字母绿、选错的字母红（与选项卡片一致）
    const renderChoiceAnswerLetters = (text: string | null) => {
        if (!isChoiceType || !text) return null
        const chars = Array.from(text)
        if (!chars.some((ch) => /[A-Za-z]/.test(ch))) return null
        return chars.map((ch, idx) =>
            /[A-Za-z]/.test(ch) ? (
                <span
                    key={idx}
                    className={
                        correctLetterSet.has(normalizeChoiceAnswer(ch))
                            ? "text-green-700 dark:text-green-400"
                            : "text-red-700 dark:text-red-400"
                    }
                >
                    {ch}
                </span>
            ) : (
                <React.Fragment key={idx}>{ch}</React.Fragment>
            )
        )
    }
    const userAnswerLabel = displayUserAnswer ?? (pickOne?.enabled && !pickOne.isCurrentPicked ? "未选" : "未作答")
    const userAnswerColored = renderChoiceAnswerLetters(displayUserAnswer)
    const correctAnswerColored = renderChoiceAnswerLetters(displayCorrectAnswer)

    // 左栏材料里是否有「空位」需要按对错着色：生物与历史/地理/政治大题都是「材料内联占位符」
    // （历史/地理/政治的占位符是 <AnswerBox> 大答题框），所以这几个都在里面
    const usesBlanks = ["seven-choose-five", "cloze", "grammar", "en-reading", "reading-expression", "word-choice", "biology-fill", "history-fill", "geography-fill", "politics-fill", "physics-fill"].includes(questionGroup.questionType)

    // 「参考答案」独立块：这几科的大题在回顾页没有「参考答案」Tab，所以单独补一块
    const showFillAnswerBlock = questionGroup.questionType === "biology-fill" || questionGroup.questionType === "history-fill" || questionGroup.questionType === "geography-fill" || questionGroup.questionType === "politics-fill" || questionGroup.questionType === "physics-fill"

    // 不显示「优秀解答 / 允许展示」的题型：只有数学解答题 / 物理计算题（整题一条 text 单题、
    // 不计分，优秀解答必然为空，留着只会让人以为功能坏了）。
    // 注意：语文大作文 / 微写作虽然也 isUngradedQuestion（不做 AI 判分），但它们的分数由其它途径给出、
    // 优秀解答确实在用，**不能**跟着一起隐藏。
    const showExcellent =
        isSubjective &&
        questionGroup.questionType !== "math-solve" &&
        questionGroup.questionType !== "physics-solve"

    // 「失分原因」纯文本块：没有评分明细的题型照旧只看它；
    // 有评分明细的非作文题（如阅读表达第 4 题）在明细之外也保留这段原文
    const lossReasonBlock = aiFeedback ? (
        <div className="mt-4 p-4 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
            <p className="text-sm font-medium text-amber-800 dark:text-amber-200 mb-1">失分原因</p>
            <p className="text-sm text-amber-700 dark:text-amber-300 whitespace-pre-wrap">{aiFeedback}</p>
        </div>
    ) : null

    // 任选一题（二选一 / 三选一）：本组只算用户作答的那一题
    const pickOneStrip = pickOne?.enabled ? (
        <div className="mx-auto mt-4 max-w-4xl px-6">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-brand/40 bg-brand/10 px-4 py-2.5 text-sm text-foreground">
                <span className="font-semibold text-brand">{pickOneModeLabel(pickOne.total)}</span>
                {pickOne.pickedIndex != null ? (
                    <>
                        <span>
                            已选第 <span className="font-semibold text-brand">{pickOne.pickedIndex}</span> 题
                        </span>
                        <span>
                            得分 <span className="font-semibold">{pickOne.pickedScore == null ? (pickOne.pickedGradingStatus === "pending" ? "评阅中" : "不判分") : `${round1(pickOne.pickedScore)} / ${pickOne.pickedMax}`}</span>
                        </span>
                        <span className="text-muted-foreground">批改与计分只算这一题</span>
                    </>
                ) : (
                    <span>本组尚未作答任何一题（任选一题计分）</span>
                )}
            </div>
        </div>
    ) : null

    return (
        <div className="flex h-dvh flex-col overflow-hidden bg-background">
            <header className="site-header sticky top-0 z-50 shrink-0 bg-background border-b">
                <div className="flex h-14 items-center gap-2 px-3 sm:px-6">
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 shrink-0 gap-1 px-2"
                        onClick={() => goBack()}
                    >
                        <ChevronLeft className="size-4" />
                        返回
                    </Button>
                    <div className="min-w-0 flex-1">
                        <h1 className="truncate text-lg font-semibold leading-tight text-foreground">
                            {questionGroup.title} - 学习回顾
                        </h1>
                        {/* 每次提交都能单独回顾（/question/<submissionId>/review/<i>），这里标明看的是哪一次 */}
                        <p className="truncate text-xs text-muted-foreground" title="本次作答的提交时间">
                            {data.submittedAt ? `作答时间 ${formatDateTime(data.submittedAt)}` : "尚未作答"}
                        </p>
                    </div>
                    {/* 题库管理入口：只有网站管理员 / 题目审核名单成员可见。
                        新开标签页进编辑器并直达「单题」板块、展开当前这道小题，不打断回顾。 */}
                    {data.canManageQuestions && (
                        <Button
                            asChild
                            size="sm"
                            variant="outline"
                            className="shrink-0 gap-1"
                            title="在题库管理里编辑这道题目"
                        >
                            <Link
                                href={`/admin/questions/${questionGroup.id}?tab=questions&q=${currentQuestion.id}`}
                                target="_blank"
                                rel="noreferrer"
                            >
                                <SquarePen className="size-4" />
                                <span className="hidden md:inline">管理题目</span>
                            </Link>
                        </Button>
                    )}
                    {/* 主入口：整组分析报告（全部小题 + 我的作答 + 正确答案 + 解析 + AI 批改） */}
                    <Button asChild size="sm" className="shrink-0" title="导出本题组的整份分析报告 PDF">
                        <a href={`/question/${questionGroup.id}/review/pdf`}>
                            <FileDown className="size-4" />
                            <span className="hidden sm:inline">导出题组分析报告</span>
                            <span className="sm:hidden">整组报告</span>
                        </a>
                    </Button>
                    {/* 次要入口：单题分析报告（只含当前这道题），功能保留 */}
                    <Button
                        asChild
                        size="sm"
                        variant="ghost"
                        className="shrink-0 gap-1 text-muted-foreground"
                        title="仅导出当前这道题的分析报告 PDF"
                        aria-label="导出当前这道题的分析报告 PDF"
                    >
                        <a href={`${basePath}/${currentIndex}/pdf`}>
                            <FileText className="size-4" />
                            <span className="hidden md:inline">单题 PDF</span>
                        </a>
                    </Button>
                    {/* 右上角「重新练习」：回到本题组作答页重新做一遍（不受本次作答/复习状态影响） */}
                    <Button
                        asChild
                        size="sm"
                        variant="outline"
                        className="shrink-0 gap-1"
                        title="重新做一遍这个题组"
                        aria-label="重新练习这个题组"
                    >
                        <Link href={`/question/${questionGroup.id}`}>
                            <RotateCcw className="size-4" />
                            <span className="hidden sm:inline">重新练习</span>
                        </Link>
                    </Button>
                </div>
            </header>
            <div className="flex min-h-0 flex-1">
                {showArticlePanel && (
                    <>
                        <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-6">
                            <EnglishReading
                                indentParagraphs={questionGroup.questionType !== "biology-fill" && questionGroup.questionType !== "biology-choice" && questionGroup.questionType !== "physics-fill"}
                                startQuestionNumber={1}
                                blanks={allUserBlanks}
                                options={options}
                                correctBlanks={allCorrectBlanks}
                                blankCorrectness={allBlankCorrect}
                                reviewMode={usesBlanks}
                            >
                                {articleMdx ? (
                                    <MDXRemote {...articleMdx} components={components} />
                                ) : (
                                    <p className="text-muted-foreground">暂无文章内容</p>
                                )}
                            </EnglishReading>
                        </div>

                        <Separator orientation="vertical" />
                    </>
                )}

                <div className="min-w-0 flex-1 overflow-y-auto overscroll-contain p-6">
                    {pickOneStrip && <div className="mb-4">{pickOneStrip}</div>}
                    {hasMultipleQuestions && (
                        <QuestionSwitcher
                            questions={questionSwitcherItems}
                            currentIndex={currentIndex}
                            basePath={basePath}
                        />
                    )}

                    <QuestionSection>
                        {isNamedBook && articleMdx ? (
                            <div className="mb-2">
                                <MDXRemote {...articleMdx} components={components} />
                            </div>
                        ) : null}
                        {stemMdx ? (
                            <div
                                className={
                                    questionGroup.questionType === "chemistry-image"
                                        ? "qimage-full flex items-start gap-1"
                                        : "flex items-baseline gap-1"
                                }
                            >
                                {hasMultipleQuestions && !stemHasOwnNumber && (
                                    <span
                                        className={
                                            questionGroup.questionType === "chemistry-image"
                                                ? "shrink-0 text-lg font-medium leading-none pt-[2px]"
                                                : "text-lg font-medium"
                                        }
                                    >
                                        {currentIndex}.
                                    </span>
                                )}
                                <div
                                    className={
                                        questionGroup.questionType === "chemistry-image"
                                            ? "mt-[3px] min-w-0 flex-1 text-lg font-medium font-question"
                                            : "text-lg font-medium font-question"
                                    }
                                >
                                    <ClozeContext.Provider value={{ getNextQuestionNumber: () => 1, reviewMode: true }}>
                                        <MathInput2Provider disabled>
                                            <MDXRemote {...stemMdx} components={components} />
                                        </MathInput2Provider>
                                    </ClozeContext.Provider>
                                </div>
                            </div>
                        ) : null}

                        {options.length > 0 ? (
                            <ChoiceReview
                                options={options}
                                correctAnswer={correctAnswer}
                                userAnswer={userAnswer}
                            />
                        ) : null}
                    </QuestionSection>

                    {category === "essay" ? (
                        <div className="mt-6 mb-6">
                            {isSubjective && (
                                <div className="mb-4 p-4 rounded-lg bg-muted/50">
                                    <p className="text-base">
                                        得分：
                                        <span className="font-medium">
                                            {isSkipped ? (
                                                <span className="text-muted-foreground">不判分</span>
                                            ) : !hasAnswer ? (
                                                <span className="text-muted-foreground">{pickOne?.enabled && !pickOne.isCurrentPicked ? "未选" : "未作答"}</span>
                                            ) : isPending || isCorrect === null ? (
                                                <>
                                                    <span className="text-amber-700 dark:text-amber-400">评阅中</span>
                                                    {data.currentSubmissionId && (
                                                        <QueueStatus submissionIds={[data.currentSubmissionId]} variant="inline" />
                                                    )}
                                                </>
                                            ) : (
                                                <>{userScore ?? "-"} / {questionScore}</>
                                            )}
                                        </span>
                                        {"  "}平均得分：
                                        <span className="font-medium">
                                            {avgScore != null ? `${avgScore.toFixed(1)} / ${questionScore}` : "-"}
                                        </span>
                                    </p>
                                    {showExcellent && shareAsExcellent != null && data.currentSubmissionId && hasAnswer && (
                                        <div className="mt-3 border-t border-border pt-3">
                                            <ExcellentShareToggle
                                                submissionId={data.currentSubmissionId}
                                                initialAllowed={shareAsExcellent}
                                            />
                                        </div>
                                    )}
                                </div>
                            )}
                            {/* 明确不评分（记叙文等非议论文）：终态，只说明原因，不提示重试 */}
                            {isChineseEssay && essaySkipReason && aiFeedback ? (
                                <EssaySkipNotice text={aiFeedback} className="mb-4" />
                            ) : null}
                            <Tabs defaultValue={userAnswerMdx ? "my-answer" : isChineseEssay ? "excellent-answers" : "reference-answer"}>
                                <TabsList>
                                    {userAnswerMdx && (
                                    <TabsTrigger value="my-answer">我的作答</TabsTrigger>
                                )}
                                {/* 语文大作文不展示「参考答案」：题库里 chinese-essay 的 answer
                                    字段是脏数据（有的把文言文参考译文塞进了作文题），见 page.tsx */}
                                {!isChineseEssay && (
                                    <TabsTrigger value="reference-answer">参考答案</TabsTrigger>
                                )}
                                {showExcellent && (
                                    <TabsTrigger value="excellent-answers">
                                        优秀解答{excellentAnswers.length > 0 ? `（${excellentAnswers.length}）` : ""}
                                    </TabsTrigger>
                                )}
                            </TabsList>
                            {userAnswerMdx && (
                                <TabsContent value="my-answer">
                                    <QuestionSection>
                                        <div className="prose dark:prose-invert max-w-none">
                                            <MDXRemote {...userAnswerMdx} components={components} />
                                        </div>
                                    </QuestionSection>

                                    {/* AI 批阅单（仅语文大作文、且已经有批阅结果时）：
                                        学生只看到分数 / 档位 / 分数段 / 判词 / 修改建议 /
                                        最该动的地方；条款编号与算式在服务端就被剥掉了。
                                        待批改时这里不渲染，沿用上方「评阅中」+ QueueStatus 的排队提示。 */}
                                    {essayReview ? (
                                        <div className="mt-6">
                                            <EssaySheet review={essayReview} />
                                        </div>
                                    ) : null}
                                    
                                    {/* 有评分明细就走明细（作文照旧；带 subScores 的阅读表达等题型新增）；
                                        非作文的数据里没有「整体评价/批改结果…」，所以另外把「失分原因」原文补回来 */}
                                    {detailedFeedback && !isPending ? (
                                        <>
                                            <EnWritingFeedbackSection
                                              feedback={detailedFeedback}
                                              subMaxes={detailedSubMaxes}
                                              overallCommentMdx={overallCommentMdx}
                                              lineCorrectionsMdx={lineCorrectionsMdx}
                                              correctionsMdx={correctionsMdx}
                                              betterExpressionsMdx={betterExpressionsMdx}
                                              modelEssayMdx={modelEssayMdx}
                                            />
                                            {!isEnWriting && lossReasonBlock}
                                        </>
                                    ) : (
                                        // 语文大作文：未评分的原因在说明条里原样展示，已评分的结论在批阅单里，
                                        // 不再复用「失分原因」这块（标签也不对，且模型原文未经清洗）
                                        <>{isChineseEssay ? null : lossReasonBlock}</>
                                    )}
                                </TabsContent>
                            )}
                                {/* 语文大作文连内容也不挂载（服务端本来就没序列化答案，见 page.tsx） */}
                                {!isChineseEssay && (
                                    <TabsContent value="reference-answer">
                                        <QuestionSection>
                                            <div className="prose dark:prose-invert max-w-none">
                                                {correctAnswerMdx ? (
                                                    <MDXRemote {...correctAnswerMdx} components={components} />
                                                ) : (
                                                    <span className="text-muted-foreground">暂无参考答案</span>
                                                )}
                                            </div>
                                        </QuestionSection>
                                    </TabsContent>
                                )}
                                {showExcellent && (
                                    <TabsContent value="excellent-answers">
                                        <ExcellentAnswersPanel
                                            answers={excellentAnswers}
                                            groupType={questionGroup.questionType}
                                        />
                                    </TabsContent>
                                )}
                            </Tabs>
                        </div>
                    ) : (
                        <div className="mt-6 mb-6 p-4 rounded-lg bg-muted/50">
                            {isSubjective ? (
                                <>
                                <p className="text-base">
                                    我的作答：
                                    <span className="font-medium text-foreground">{displayUserAnswer ?? (pickOne?.enabled && !pickOne.isCurrentPicked ? "未选" : "未作答")}</span>
                                    {"  "}得分：
                                    <span className="font-medium">
                                        {isSkipped ? (
                                            <span className="text-muted-foreground">不判分</span>
                                        ) : !hasAnswer ? (
                                            <span className="text-muted-foreground">未作答</span>
                                        ) : isPending || userScore == null ? (
                                            <>
                                                <span className="text-amber-700 dark:text-amber-400">评阅中</span>
                                                {data.currentSubmissionId && (
                                                    <QueueStatus submissionIds={[data.currentSubmissionId]} variant="inline" />
                                                )}
                                            </>
                                        ) : (
                                            <>{userScore} / {questionScore}</>
                                        )}
                                    </span>
                                    {"  "}平均得分：
                                    <span className="font-medium">
                                        {avgScore != null ? `${avgScore.toFixed(1)} / ${questionScore}` : "-"}
                                    </span>
                                </p>
                                {showExcellent && shareAsExcellent != null && data.currentSubmissionId && hasAnswer && (
                                    <div className="mt-3 border-t border-border pt-3">
                                        <ExcellentShareToggle
                                            submissionId={data.currentSubmissionId}
                                            initialAllowed={shareAsExcellent}
                                        />
                                    </div>
                                )}
                                </>
                            ) : (
                            <p className="text-base">
                                我的作答：
                                {userAnswerColored ? (
                                    <span className="font-medium">{userAnswerColored}</span>
                                ) : (
                                    <span className={isCorrect === null ? "text-muted-foreground font-medium" : isCorrect ? "text-green-700 dark:text-green-400 font-medium" : "text-red-700 dark:text-red-400 font-medium"}>
                                        {userAnswerLabel}
                                    </span>
                                )}
                                {"  "}正确答案：
                                <span className="font-medium">
                                    {correctAnswerColored ?? <span className="text-green-700 dark:text-green-400">{displayCorrectAnswer}</span>}
                                </span>
                                {"  "}正确率：
                                <span className="font-medium">{correctRateDisplay}</span>
                                {"  "}平均得分：
                                <span className="font-medium">
                                    {avgScore != null ? `${avgScore.toFixed(1)} / ${questionScore}` : "-"}
                                </span>
                            </p>
                            )}
                        </div>
                    )}

                    {showFillAnswerBlock && (
                        <div className="mb-6">
                            <h3 className="mb-3 text-lg font-semibold">参考答案</h3>
                            <QuestionSection>
                                <div className="prose max-w-none font-question dark:prose-invert">
                                    {correctAnswerMdx ? (
                                        <MDXRemote {...correctAnswerMdx} components={components} />
                                    ) : (
                                        <span className="text-muted-foreground">暂无参考答案</span>
                                    )}
                                </div>
                            </QuestionSection>
                        </div>
                    )}

                    {isSubjective && category !== "essay" && aiFeedback && (
                        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-950/30">
                            <p className="mb-1 text-sm font-medium text-amber-800 dark:text-amber-200">AI 批改</p>
                            <p className="whitespace-pre-wrap text-sm text-amber-700 dark:text-amber-300">{aiFeedback}</p>
                        </div>
                    )}

                    {showExcellent && category !== "essay" && (
                        <div className="mb-6">
                            <h3 className="text-lg font-semibold mb-3">优秀解答</h3>
                            <ExcellentAnswersPanel
                                answers={excellentAnswers}
                                groupType={questionGroup.questionType}
                            />
                        </div>
                    )}

                    {analysisMdx ? (
                        <>
                            <h3 className="text-lg font-semibold mb-3">题目解析</h3>
                            <QuestionSection>
                                <div className="prose dark:prose-invert max-w-none font-question">
                                    <MDXRemote {...analysisMdx} components={components} />
                                </div>
                            </QuestionSection>
                        </>
                    ) : null}

                    <Separator className="my-6" />

                    <div>
                        <h3 className="text-lg font-semibold mb-3">作答记录</h3>
                        <SubmissionHistoryTable
                            submissions={historyItems}
                            questionIndex={currentIndex}
                            questionType={currentQuestion.questionType}
                            currentSubmissionId={data.currentSubmissionId ?? undefined}
                            maxScore={questionScore}
                        />
                    </div>
                </div>
            </div>
        </div>
    )
}

/**
 * AI 反馈明细：评分明细（内容/语言/结构三条进度条）+ 作文专属的整体评价/批改结果/更多表达/个性化范文。
 * 现在不只作文用：任何带 subScores 的 aiFeedback（如阅读表达第 4 题）都会走这里，其余板块没数据就不渲染。
 */
function EnWritingFeedbackSection({
  feedback,
  subMaxes,
  overallCommentMdx,
  lineCorrectionsMdx,
  correctionsMdx,
  betterExpressionsMdx,
  modelEssayMdx,
}: {
  feedback: Record<string, unknown>
  subMaxes: { contentMax: number; languageMax: number; structureMax: number } | null
  overallCommentMdx: MDXRemoteSerializeResult | null
  lineCorrectionsMdx: MDXRemoteSerializeResult | null
  correctionsMdx: MDXRemoteSerializeResult | null
  betterExpressionsMdx: MDXRemoteSerializeResult | null
  modelEssayMdx: MDXRemoteSerializeResult | null
}) {
  const components = useMDXComponents()
  const subScores = feedback.subScores as Record<string, number> | undefined

  const subScoreItems = [
    { key: "内容", max: subMaxes?.contentMax ?? 0, bg: "bg-blue-50 dark:bg-blue-950/30", bar: "bg-blue-500" },
    { key: "语言", max: subMaxes?.languageMax ?? 0, bg: "bg-emerald-50 dark:bg-emerald-950/30", bar: "bg-emerald-500" },
    { key: "结构", max: subMaxes?.structureMax ?? 0, bg: "bg-purple-50 dark:bg-purple-950/30", bar: "bg-purple-500" },
  ]

  return (
    <div className="mt-6 space-y-6 en-writing-feedback">
      <style>{`
        .en-writing-feedback .katex { font-size: 0.85em; }
      `}</style>
      {subScores && (
        <div>
          <h3 className="text-lg font-semibold mb-3">评分明细</h3>
          <QuestionSection>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {subScoreItems.map(({ key, max, bg, bar }) => {
                const score = subScores[key] ?? 0
                const pct = max > 0 ? Math.round((score / max) * 100) : 0
                return (
                  <div key={key} className={`rounded-lg p-4 ${bg}`}>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-base font-semibold text-foreground">{key}</span>
                      <span className="text-xl font-bold tabular-nums">{score}<span className="text-sm font-normal text-muted-foreground">/{max}</span></span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-secondary">
                      <div className={`h-full rounded-full ${bar} transition-all`} style={{ width: `${Math.min(pct, 100)}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </QuestionSection>
        </div>
      )}

      {overallCommentMdx && (
        <div>
          <h3 className="text-lg font-semibold mb-3">整体评价</h3>
          <QuestionSection>
            <div className="prose dark:prose-invert max-w-none">
              <MDXRemote {...overallCommentMdx} components={components} />
            </div>
          </QuestionSection>
        </div>
      )}

      {(lineCorrectionsMdx || correctionsMdx) && (
        <div>
          <h3 className="text-lg font-semibold mb-3">批改结果</h3>
          <QuestionSection>
            <div className="prose dark:prose-invert max-w-none">
              <MDXRemote {...(lineCorrectionsMdx || correctionsMdx!)} components={components} />
            </div>
          </QuestionSection>
        </div>
      )}

      {betterExpressionsMdx && (
        <div>
          <h3 className="text-lg font-semibold mb-3">更多表达</h3>
          <QuestionSection>
            <div className="prose dark:prose-invert max-w-none">
              <MDXRemote {...betterExpressionsMdx} components={components} />
            </div>
          </QuestionSection>
        </div>
      )}

      {modelEssayMdx && (
        <div>
          <h3 className="text-lg font-semibold mb-3">个性化范文</h3>
          <QuestionSection>
            <div className="prose dark:prose-invert max-w-none">
              <MDXRemote {...modelEssayMdx} components={components} />
            </div>
          </QuestionSection>
        </div>
      )}
    </div>
  )
}

/** 每条优秀解答：作者、得分、作答内容 */
function ExcellentAnswersPanel({
    answers,
    groupType,
}: {
    answers: ExcellentAnswerView[]
    groupType: string
}) {
    const components = useMDXComponents()

    if (answers.length === 0) {
        return (
            <QuestionSection>
                <EmptyState
                    icon={<Award />}
                    title="暂无优秀解答"
                    description={`达到优秀标准（${excellentCriteriaText(groupType)}）且同学允许展示的作答会出现在这里。`}
                />
            </QuestionSection>
        )
    }

    const formatScore = (value: number) => Math.round(value * 10) / 10

    return (
        <div className="space-y-4">
            {answers.map((answer, index) => (
                <QuestionSection key={answer.id}>
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                        <div className="flex min-w-0 items-center gap-2">
                            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
                                {index + 1}
                            </span>
                            <span className="truncate text-base font-medium text-foreground">{answer.userName}</span>
                            {answer.isMine && <Badge variant="secondary">我的</Badge>}
                        </div>
                        <span className="text-sm text-muted-foreground">
                            得分 <span className="font-semibold text-foreground">{formatScore(answer.score)}</span>
                            <span> / {formatScore(answer.maxScore)}</span>
                        </span>
                    </div>
                    <div className="prose dark:prose-invert max-w-none font-question">
                        {answer.answerMdx ? (
                            <MDXRemote {...answer.answerMdx} components={components} />
                        ) : (
                            <p className="whitespace-pre-wrap">{answer.answer}</p>
                        )}
                    </div>
                </QuestionSection>
            ))}
        </div>
    )
}

/** 是否允许本次作答以「优秀解答」展示给其他同学 */
function ExcellentShareToggle({
    submissionId,
    initialAllowed,
}: {
    submissionId: string
    initialAllowed: boolean
}) {
    const router = useRouter()
    const [allowed, setAllowed] = React.useState(initialAllowed)
    const [saving, setSaving] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)

    React.useEffect(() => {
        setAllowed(initialAllowed)
        setError(null)
    }, [initialAllowed, submissionId])

    const handleChange = React.useCallback(async (checked: boolean) => {
        const previous = allowed
        setAllowed(checked)
        setSaving(true)
        setError(null)
        try {
            const res = await fetch(`/api/submissions/${submissionId}/excellent`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ allowed: checked }),
            })
            if (!res.ok) throw new Error("保存失败")
            // 让「优秀解答」列表按最新设置刷新
            router.refresh()
        } catch {
            setAllowed(previous)
            setError("保存失败，请稍后重试")
        } finally {
            setSaving(false)
        }
    }, [allowed, submissionId, router])

    return (
        <div className="space-y-1">
            <label className="flex cursor-pointer items-start gap-2 text-sm">
                <Checkbox
                    checked={allowed}
                    disabled={saving}
                    onCheckedChange={(value) => handleChange(value === true)}
                    className="mt-0.5"
                />
                <span>
                    <span className="font-medium text-foreground">允许本次作答作为「优秀解答」展示给其他同学</span>
                    <span className="block text-xs text-muted-foreground">
                        默认允许。达到优秀标准的作答会按得分从高到低展示在本题回顾页，最多 3 条；可随时关闭。
                    </span>
                </span>
            </label>
            {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
    )
}
