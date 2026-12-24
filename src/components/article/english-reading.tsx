'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

export type BlankOption = {
  id: string;
  label: string;
  labelMdx?: any;
};

export interface BlankContextValue {
  blanks: Record<string, string>;
  options: BlankOption[];
  onBlankClick?: (blankId: string) => void;
  onRemove?: (blankId: string) => void;
  getNextBlankId: () => string;
  getNextBlankQuestionNum?: () => number;
  reviewMode?: boolean;
  correctBlanks?: Record<string, string>;
  blankCorrectness?: Record<string, boolean>;
}

export const BlankContext = React.createContext<BlankContextValue | null>(null);

export interface ClozeContextValue {
  getNextQuestionNumber: () => number;
  reviewMode?: boolean;
}

export const ClozeContext = React.createContext<ClozeContextValue | null>(null);

export interface InputChangeContextValue {
  onInputChange?: (questionId: string, value: string) => void;
}

export const InputChangeContext = React.createContext<InputChangeContextValue | null>(null);

export function useBlankContext() {
  return React.useContext(BlankContext);
}

export function useClozeContext() {
  return React.useContext(ClozeContext);
}

export function useInputChangeContext() {
  return React.useContext(InputChangeContext);
}

export interface CustomComponentProps {
  className?: string;
  children?: React.ReactNode;
}

export interface EnglishReadingProps {
  title?: string;
  children?: React.ReactNode;
  customComponents?: Record<string, React.ComponentType<CustomComponentProps>>;
  className?: string;
  blanks?: Record<string, string>;
  options?: BlankOption[];
  onBlankClick?: (blankId: string) => void;
  onRemove?: (blankId: string) => void;
  onInputChange?: (questionId: string, value: string) => void;
  startQuestionNumber?: number;
  reviewMode?: boolean;
  correctBlanks?: Record<string, string>;
  blankCorrectness?: Record<string, boolean>;
  indentParagraphs?: boolean;
}

function replaceBlankTokens(
  node: React.ReactNode,
  getNextBlankId: () => string,
  blanks: Record<string, string>,
  options: BlankOption[],
  onBlankClick?: (blankId: string) => void,
  onRemove?: (blankId: string) => void,
  reviewMode?: boolean,
  correctBlanks?: Record<string, string>,
  blankCorrectness?: Record<string, boolean>,
): React.ReactNode {
  if (typeof node === 'string') {
    return node
      .split(/(\[■\])/g)
      .flatMap((part, index) => {
        if (part === '[■]') {
          const blankId = getNextBlankId();
          const filledOptionId = blanks[blankId];
          const filledOption = filledOptionId
            ? options.find((o) => String(o.id).toLowerCase() === String(filledOptionId).toLowerCase())
            : null;

          if (reviewMode) {
            if (filledOption) {
              // 答案大小写/空格都可能不一致（选项 id 与小写、正确答案大写），统一比较
              // 优先用「阅卷结果」（后端算好的 isCorrect），没有再按答案字符串比较
              const answerNorm = String(correctBlanks?.[blankId] ?? '').trim().toLowerCase();
              const filledNorm = String(filledOptionId ?? '').trim().toLowerCase();
              const graded = blankCorrectness?.[blankId];
              const isCorrect =
                typeof graded === 'boolean' ? graded : !!answerNorm && filledNorm === answerNorm;
              return (
                <span
                  key={`blank-${blankId}-${index}`}
                  className={cn(
                    'inline-flex items-center rounded px-1.5 py-0.5 text-sm font-medium',
                    isCorrect
                      ? 'text-green-700 bg-green-50 dark:bg-green-950 dark:text-green-300'
                      : 'text-red-700 bg-red-50 dark:bg-red-950 dark:text-red-300'
                  )}
                >
                  [{filledOption.label}]
                </span>
              );
            }
            return (
              <span
                key={`blank-${blankId}-${index}`}
                className="inline-flex items-center rounded px-1.5 py-0.5 text-sm font-medium text-muted-foreground"
              >
                [■]
              </span>
            );
          }

          return (
            <button
              key={`blank-${blankId}-${index}`}
              type="button"
              onClick={() =>
                filledOption ? onRemove?.(blankId) : onBlankClick?.(blankId)
              }
              className={cn(
                'inline-flex items-center rounded px-1.5 py-0.5 text-sm font-medium transition',
                filledOption ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {filledOption ? `[${filledOption.label}]` : '[■]'}
            </button>
          );
        }

        return <React.Fragment key={`text-${index}`}>{part}</React.Fragment>;
      });
  }

  if (Array.isArray(node)) {
    return node.map((child, index) => (
      <React.Fragment key={index}>
        {replaceBlankTokens(child, getNextBlankId, blanks, options, onBlankClick, onRemove, reviewMode, correctBlanks, blankCorrectness)}
      </React.Fragment>
    ));
  }

  if (React.isValidElement(node) && node.props) {
    const elementProps = node.props as { children?: React.ReactNode };
    const children = elementProps.children;
    return React.cloneElement(
      node,
      node.props,
      children ? replaceBlankTokens(children, getNextBlankId, blanks, options, onBlankClick, onRemove, reviewMode, correctBlanks, blankCorrectness) : children
    );
  }

  return node;
}

export function EnglishReading({
  title,
  children,
  customComponents = {},
  className,
  blanks = {},
  options = [],
  onBlankClick,
  onRemove,
  onInputChange,
  startQuestionNumber = 1,
  reviewMode = false,
  correctBlanks,
  blankCorrectness,
  indentParagraphs = false,
}: EnglishReadingProps) {
  const blankIndexRef = React.useRef(0);
  blankIndexRef.current = 0;

  const getNextBlankId = React.useCallback(() => {
    blankIndexRef.current += 1;
    return String(blankIndexRef.current);
  }, []);

  const clozeNumberRef = React.useRef(startQuestionNumber ?? 1);
  clozeNumberRef.current = startQuestionNumber ?? 1;

  const getNextQuestionNumber = React.useCallback(() => {
    const next = clozeNumberRef.current;
    clozeNumberRef.current += 1;
    return next;
  }, []);

  const blankQuestionNumRef = React.useRef(startQuestionNumber ?? 1);
  blankQuestionNumRef.current = startQuestionNumber ?? 1;

  const getNextBlankQuestionNum = React.useCallback(() => {
    const num = blankQuestionNumRef.current;
    blankQuestionNumRef.current += 1;
    return num;
  }, []);

  const blankContextValue = React.useMemo(
    () => ({
      blanks,
      options,
      onBlankClick,
      onRemove,
      getNextBlankId,
      getNextBlankQuestionNum: startQuestionNumber != null ? getNextBlankQuestionNum : undefined,
      reviewMode,
      correctBlanks,
      blankCorrectness,
    }),
    [blanks, options, onBlankClick, onRemove, getNextBlankId, getNextBlankQuestionNum, startQuestionNumber, reviewMode, correctBlanks, blankCorrectness]
  );

  const clozeContextValue = React.useMemo(
    () => ({
      getNextQuestionNumber,
      reviewMode,
    }),
    [getNextQuestionNumber, reviewMode]
  );

  const inputChangeContextValue = React.useMemo(
    () => ({
      onInputChange,
    }),
    [onInputChange]
  );

  const styleId = 'article-indent-style'

  React.useEffect(() => {
    if (!indentParagraphs) return
    if (document.getElementById(styleId)) return
    const style = document.createElement('style')
    style.id = styleId
    style.textContent = '.article-indent p { text-indent: 2em; }'
    document.head.appendChild(style)
    return () => {
      const el = document.getElementById(styleId)
      if (el) el.remove()
    }
  }, [indentParagraphs])

  const renderedContent = () => {
    if (!children) return null;
    return replaceBlankTokens(
      children,
      getNextBlankId,
      blanks,
      options,
      onBlankClick,
      onRemove,
      reviewMode,
      correctBlanks,
      blankCorrectness,
    );
  };

  return (
    <BlankContext.Provider value={blankContextValue}>
      <ClozeContext.Provider value={clozeContextValue}>
        <InputChangeContext.Provider value={inputChangeContextValue}>
          {/* 正文统一走 font-question（Times New Roman + 宋体/SimSun + Noto Serif CJK）：
              原先这里写死 `style={{ fontFamily: '"Times New Roman", serif' }}`，内联样式会
              盖掉外层 .font-question 的字体栈，中文只能落到浏览器默认 serif，字形比
              「题目解析」等其它 MDX 正文小一圈（2026-11-15 实测中文墨迹高 15.7px vs 16px）。
              去掉内联字体、改挂 font-question，正文与解析的字体/行高就同一套了。 */}
          <article className={cn('max-w-4xl mx-auto p-6 font-question text-lg', className)}>
            {title ? (
              <header className="mb-8">
                <h1 className="scroll-m-20 text-4xl font-extrabold tracking-tight lg:text-5xl mb-4 text-center">
                  {title}
                </h1>
              </header>
            ) : null}

            <div className={cn('prose max-w-none dark:prose-invert', indentParagraphs && 'article-indent')}>
              {renderedContent()}
            </div>
          </article>
        </InputChangeContext.Provider>
      </ClozeContext.Provider>
    </BlankContext.Provider>
  );
}

export default EnglishReading;