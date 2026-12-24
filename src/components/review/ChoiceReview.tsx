"use client"

import { cn } from "@/lib/utils"
import { normalizeChoiceAnswer } from "@/lib/answer-check"
import { useMDXComponents } from '@/mdx-components'
import {
  ChoiceContent,
  ChoiceGrid,
  optionLetter,
  type ChoiceOption,
} from "@/components/question/ChoiceGrid"

type Option = ChoiceOption

interface ChoiceReviewProps {
  options: Option[]
  correctAnswer: string
  userAnswer: string | null
}

export function ChoiceReview({ options, correctAnswer, userAnswer }: ChoiceReviewProps) {
  const components = useMDXComponents()
  // 选项 id 与答案字母的大小写可能不一致（七选五选项 id 常是大写 A-G、答案却录成小写 a-g；
  // 数学 / 语文则相反：选项 id 小写、答案大写），统一规范化后再比较，否则正确选项不会标绿。
  // 同时兼容 "B,D" / "B D" / "bd" 等写法（去分隔符、压空格、全角转半角）。
  const userLetters = [...normalizeChoiceAnswer(userAnswer ?? "")]
  const correctLetters = [...normalizeChoiceAnswer(correctAnswer)]
  const userLettersKey = [...userLetters].sort().join("")
  const correctLettersKey = [...correctLetters].sort().join("")
  const isCorrect = userLettersKey.length > 0 && userLettersKey === correctLettersKey

  return (
    <ChoiceGrid
      options={options}
      className="font-question"
      deps={[userAnswer, correctAnswer]}
      renderItem={(option) => {
        const optionKey = normalizeChoiceAnswer(option.id)
        const isSelected = userLetters.includes(optionKey)
        const isCorrectOption = correctLetters.includes(optionKey)

        let style: string

        if (isCorrect && isSelected) {
          style =
            "border-green-500 bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300"
        } else if (!isCorrect && isSelected) {
          style =
            "border-red-500 bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300"
        } else if (!isCorrect && isCorrectOption) {
          style =
            "border-green-500 bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300"
        } else if (userAnswer === null && isCorrectOption) {
          style =
            "border-green-500 bg-green-50 text-green-700 dark:bg-green-950 dark:text-green-300"
        } else {
          style =
            "border-border bg-muted/40 text-muted-foreground"
        }

        return (
          <div
            key={option.id}
            className={cn(
              "choices-item rounded-md border px-2 py-1.5 text-base",
              style
            )}
          >
            <span className="choices-label">{optionLetter(option.id)}</span>
            <ChoiceContent option={option} components={components} />
          </div>
        )
      }}
    />
  )
}
