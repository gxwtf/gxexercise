'use client'

import * as React from 'react'
import EnglishReading from '@/components/article/english-reading'
import { MDXRemote, MDXRemoteSerializeResult } from 'next-mdx-remote'
import { useMDXComponents, MathInput2Provider, InputDefaultValuesContext } from '@/mdx-components'
import { useAnswer } from './AnswerContext'

interface GrammarQuestion {
  id: string
  stem: string
  type: 'input'
  answer: string
}

interface GrammarProps {
  questions: GrammarQuestion[]
  mdxSource: MDXRemoteSerializeResult
  startQuestionNumber?: number
  /** 段落首行缩进 2 字符（中文试卷用）；生物等理科材料不需要 */
  indentParagraphs?: boolean
}

export default function Grammar({ questions, mdxSource, startQuestionNumber = 1, indentParagraphs = true }: GrammarProps) {
  const { setAnswer, answers } = useAnswer()

  const inputDefaultValues = React.useMemo(() => {
    const result: Record<string, string> = {}
    questions.forEach((q, index) => {
      const saved = answers[q.id]?.content.answer as string | undefined
      if (saved) {
        result[String(startQuestionNumber + index)] = saved
      }
    })
    return result
  }, [questions, answers, startQuestionNumber])

  const handleInputChange = (questionNumber: string, value: string) => {
    const questionIndex = parseInt(questionNumber) - startQuestionNumber
    const question = questions[questionIndex]
    
    if (question) {
      setAnswer(question.id, {
        answer: value
      })
    }
  }

  const handleInput2Change = React.useCallback((index: number, value: string) => {
    const question = questions[index]
    if (question) {
      setAnswer(question.id, {
        answer: value
      })
    }
  }, [questions, setAnswer])

  const components = useMDXComponents()

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background font-question">
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="min-w-0 flex-1 p-6 max-w-4xl mx-auto lg:overflow-y-auto lg:overscroll-contain">
          <EnglishReading
            startQuestionNumber={startQuestionNumber}
            onInputChange={handleInputChange}
            indentParagraphs={indentParagraphs}
          >
            <InputDefaultValuesContext.Provider value={inputDefaultValues}>
              <MathInput2Provider onInputChange={handleInput2Change} startQuestionNumber={startQuestionNumber}>
                <div>
                  <MDXRemote {...mdxSource} components={components} />
                </div>
              </MathInput2Provider>
            </InputDefaultValuesContext.Provider>
          </EnglishReading>
        </div>
      </div>
    </div>
  )
}
