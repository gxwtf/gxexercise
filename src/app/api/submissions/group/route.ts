import { prisma } from "@/lib/prisma"
import { isAnswerCorrect, isCaseSensitiveAnswer } from "@/lib/answer-check"
import { NextResponse } from "next/server"
import { requireLogin } from "@/lib/api-auth"
import { isSubjectiveQuestion, isUngradedQuestion, isImageAnswer, isReferenceAnswerRequired } from "@/lib/excellent-answer-rules"
import { aggregatePickOne, isPickOneMode } from "@/lib/pick-one"

export async function POST(request: Request) {
  // 身份一律取自登录会话，绝不信任请求体里的 userId
  const auth = await requireLogin()
  if (!auth.ok) return auth.response
  const userId = auth.userId

  try {
    const { questionGroupId, questionSubmissions, duration } = await request.json();

    const questionGroup = await prisma.questionGroup.findUnique({
      where: { id: questionGroupId },
      include: {
        groupItems: {
          include: {
            question: true
          },
          orderBy: { orderIndex: 'asc' }
        }
      }
    });

    if (!questionGroup || questionGroup.reviewStatus !== "approved") {
      return NextResponse.json(
        { success: false, error: "QuestionGroup not found" },
        { status: 404 }
      );
    }

    const userName = auth.session.username?.trim() || null;
    await prisma.user.upsert({
      where: { id: userId },
      update: userName ? { userName } : {},
      create: { id: userId, userName }
    });

    // 任选一题（二选一 / 三选一）板块：只按用户实际作答的那一题计分
    const pickOne = isPickOneMode(questionGroup.answerMode)

    let totalScore = 0;
    let correctNum = 0;
    let totalNum = questionGroup.groupItems.length;

    const submittedIds = new Set(questionSubmissions.map((s: any) => s.questionId));

    const processedSubmissions = await Promise.all(
      questionSubmissions.map(async (sub: any) => {
        const question = questionGroup.groupItems.find(
          (item) => item.question.id === sub.questionId
        );

        if (!question) {
          return null;
        }

        const userAnswer = sub.content?.answer ?? '';
        const correctAnswer = question.question.answer ?? '';
        const questionScore = question.question.score ?? 0;
        const isSubjective = isSubjectiveQuestion(question.question.questionType, questionGroup.questionType);

        // 画图/补图题：参考答案是图片或为空，无法按文字判分。
        // 作文类放行：语文大作文的 answer 是历史脏数据（文言文译文/默写答案/「略」），
        // 英语作文的提示词不读参考答案且新题组不附范文 —— 两者都与参考答案无关，
        // 见 isReferenceAnswerRequired()（REFERENCE_FREE_TYPES）。
        if (isReferenceAnswerRequired(questionGroup.questionType) && (isImageAnswer(correctAnswer) || !correctAnswer.trim())) {
          return {
            userId,
            questionId: sub.questionId,
            content: { answer: userAnswer },
            score: null,
            isCorrect: null,
            gradingStatus: "skipped",
          };
        }

        if (isUngradedQuestion(questionGroup.questionType)) {
          return {
            userId,
            questionId: sub.questionId,
            content: { answer: userAnswer },
            score: null,
            isCorrect: null,
            gradingStatus: "skipped",
          };
        }

        if (isSubjective) {
          if (!userAnswer.trim()) {
            return {
              userId,
              questionId: sub.questionId,
              content: { answer: "" },
              score: 0,
              isCorrect: false,
              gradingStatus: "graded",
            };
          }
          return {
            userId,
            questionId: sub.questionId,
            content: { answer: userAnswer },
            score: null,
            isCorrect: null,
            gradingStatus: "pending",
          };
        }

        if (!userAnswer.trim()) {
          return {
            userId,
            questionId: sub.questionId,
            content: { answer: "" },
            score: 0,
            isCorrect: false,
            gradingStatus: "graded",
          };
        }

        // 语法填空 / 选词填空的答案是单词，大小写有意义，判分不能忽略大小写
        const isCorrect = isAnswerCorrect(userAnswer, correctAnswer, {
          caseSensitive: isCaseSensitiveAnswer(
            question.question.questionType,
            questionGroup.questionType,
            correctAnswer,
          ),
        });
        const score = isCorrect ? questionScore : 0;

        if (isCorrect) {
          correctNum++;
        }
        totalScore += score;

        return {
          userId,
          questionId: sub.questionId,
          content: { answer: userAnswer },
          score,
          isCorrect,
          // 客观题在提交时已判完分：必须显式标 graded，否则 Prisma 默认 pending，
          // 前端会一直显示「评阅中」，而 Worker 只捞有提示词的题型 → 永远卡住
          gradingStatus: "graded",
        };
      })
    );

    // 未作答的候选题：普通题组照旧写 0 分记录（组内「全对 / 正确题数」要用）；
    // 任选一题的题组**不写**——没选的题不是「答错」，写 0 分会污染正确率与回顾页
    const unansweredSubmissions = pickOne ? [] : questionGroup.groupItems
      .filter((item) => !submittedIds.has(item.question.id))
      .map((item) => {
        // 未作答里，参考答案是图片的画图题同样不判分（语文大作文同上：不依赖参考答案）
        const skip =
          isUngradedQuestion(questionGroup.questionType) ||
          (isReferenceAnswerRequired(questionGroup.questionType) && isImageAnswer(item.question.answer ?? ""));
        return {
          userId,
          questionId: item.question.id,
          content: { answer: "" },
          score: skip ? null : 0,
          isCorrect: skip ? null : false,
          gradingStatus: skip ? "skipped" : "graded",
        };
      });

    if (pickOne) {
      // 多答不惩罚：取已判分里得分最高的一题；pending 的行不参与，等 Worker 判完再回写
      const agg = aggregatePickOne(
        processedSubmissions.filter((s): s is NonNullable<typeof s> => s !== null)
      )
      totalScore = agg.score
      correctNum = agg.correctNum
      totalNum = agg.totalNum
    }

    const validSubmissions = [...processedSubmissions.filter((s) => s !== null), ...unansweredSubmissions];
    const isAllCorrect = correctNum === totalNum && totalNum > 0;

    const groupSubmission = await prisma.questionGroupSubmission.create({
      data: {
        userId,
        questionGroupId,
        score: totalScore,
        isCorrect: isAllCorrect,
        correctNum,
        totalNum,
        duration
      }
    });

    if (validSubmissions.length > 0) {
      await prisma.questionSubmission.createMany({
        data: validSubmissions.map((sub: any) => ({
          ...sub,
          groupSubmissionId: groupSubmission.id,
          // 提交时默认允许计入优秀解答，回顾页可逐次修改
          shareAsExcellent: true
        }))
      });
    }

    return NextResponse.json({
      success: true,
      submissionId: groupSubmission.id
    });
  } catch (error) {
    console.error("Error creating submission:", error);
    return NextResponse.json(
      { success: false, error: "Failed to create submission" },
      { status: 500 }
    );
  }
}