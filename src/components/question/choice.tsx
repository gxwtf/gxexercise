"use client"

import { useState } from "react"
import { Checkbox } from "@/components/ui/checkbox"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { useMDXComponents } from '@/mdx-components'
import {
  ChoiceContent,
  ChoiceGrid,
  optionLetter,
  type ChoiceOption,
} from "@/components/question/ChoiceGrid"
import { normalizePreferredColumns } from "@/lib/use-adaptive-choices-grid"

type Option = ChoiceOption

type ChoiceType = 'single' | 'multiple' | 'indeterminate'

interface ChoiceQuestionProps {
  type: ChoiceType
  options: Option[]
  onChange: (selected: string[]) => void
  value?: string[]
  /** 指定列数（图片题：四个选项固定排一行） */
  columns?: number
}

export function ChoiceQuestion({ type, options, onChange, value, columns }: ChoiceQuestionProps) {
  const [selected, setSelected] = useState<string[]>(value ?? [])
  const components = useMDXComponents()
  const preferredColumns = normalizePreferredColumns(columns)

  const handleMultipleChange = (id: string, checked: boolean) => {
    const newSelected = checked ? [...selected, id] : selected.filter(s => s !== id)
    setSelected(newSelected)
    onChange(newSelected)
  }

  const handleSingleChange = (value: string) => {
    setSelected([value])
    onChange([value])
  }

  // 点击选项文字/空白区域也能切换选择；点在原生控件或链接上时不重复触发（避免 Checkbox 双触发）
  const handleItemClick = (event: React.MouseEvent<HTMLDivElement>, option: Option) => {
    const target = event.target as HTMLElement | null
    if (
      target?.closest(
        '[data-slot="radio-group-item"], [data-slot="checkbox"], a, button, input, textarea, select',
      )
    ) {
      return
    }
    if (type === 'single') {
      if (selected[0] !== option.id) handleSingleChange(option.id)
    } else {
      handleMultipleChange(option.id, !selected.includes(option.id))
    }
  }

  const renderOptions = (control: (option: Option) => React.ReactNode) => (
    <ChoiceGrid
      options={options}
      preferredColumns={preferredColumns}
      className="font-question font-medium"
      deps={[type]}
      renderItem={(option) => (
        <div
          key={option.id}
          className="choices-item cursor-pointer"
          onClick={(event) => handleItemClick(event, option)}
        >
          <span className="choices-control flex shrink-0 items-center">
            {control(option)}
          </span>
          <span className="choices-label">{optionLetter(option.id)}</span>
          <ChoiceContent option={option} components={components} />
        </div>
      )}
    />
  )

  const renderSingleChoice = () => (
    <RadioGroup value={selected[0] || ''} onValueChange={handleSingleChange}>
      {renderOptions((option) => (
        <RadioGroupItem value={option.id} id={option.id} />
      ))}
    </RadioGroup>
  )

  const renderMultipleChoice = () => (
    <div>
      {renderOptions((option) => (
        <Checkbox
          id={option.id}
          checked={selected.includes(option.id)}
          onCheckedChange={(checked) => handleMultipleChange(option.id, checked as boolean)}
        />
      ))}
    </div>
  )

  return type === 'single' ? renderSingleChoice() : renderMultipleChoice()
}
