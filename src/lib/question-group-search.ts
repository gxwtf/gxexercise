// 题组关键词搜索口径（题库列表页、管理后台、/api/v1 共用）。
//
// 命中范围：题组标题 / 题组正文 / 试卷来源 / 标签（整词），
// 以及组内单题的题干（Question.content）与选项文本（Question.options[].label）。
// 选项是 Json 数组，Prisma 不能直接对数组做子串匹配，这里按最大选项数逐个下标匹配 label。
import type { Prisma } from "@/generated/prisma/client"

/** 与 question-bank-validate.ts 的 OPTION_MAX_COUNT 对齐 */
const OPTION_PATH_INDEXES = Array.from({ length: 20 }, (_, i) => String(i))

export function groupKeywordWhere(keyword: string): Prisma.QuestionGroupWhereInput {
  return {
    OR: [
      { title: { contains: keyword, mode: "insensitive" } },
      { content: { contains: keyword, mode: "insensitive" } },
      { source: { contains: keyword, mode: "insensitive" } },
      { tags: { has: keyword } },
      {
        groupItems: {
          some: {
            question: {
              OR: [
                { content: { contains: keyword, mode: "insensitive" } },
                ...OPTION_PATH_INDEXES.map((index) => ({
                  options: {
                    path: [index, "label"],
                    string_contains: keyword,
                    mode: "insensitive" as const,
                  },
                })),
              ],
            },
          },
        },
      },
    ],
  }
}
