/**
 * 题库 MDX 文本预处理（渲染前统一调用）
 *
 * 背景：解析器有时把同一个化学式拆成两段行内公式，例如
 *   `$\mathrm{H_{2}}$$\mathrm{O_{2}}$`、`$\mathrm{^{14}}$$\mathrm{NH_{4}}$Cl`
 * 两段相邻会把 `$` 拼成 `$$`，remark-math 会当成「块级公式」的起止符，
 * 结果整段变成红色原文（KaTeX 解析失败）。
 *
 * 这里把相邻的行内公式合并成一段：`$A$$B$` → `$AB$`（可连续多段）。
 * 只处理「紧邻（中间允许空白）」的情形，不动真正的 `$$ ... $$` 块级公式。
 */
export function mergeAdjacentInlineMath(text: string): string {
  if (!text || (!text.includes("$") && !text.includes("\\$"))) return text

  type Token =
    | { type: "text"; value: string }
    | { type: "inline"; value: string }
    | { type: "display"; value: string }

  const tokens: Token[] = []
  let plain = ""
  const flush = () => {
    if (plain) {
      tokens.push({ type: "text", value: plain })
      plain = ""
    }
  }

  let i = 0
  while (i < text.length) {
    const ch = text[i]

    if (ch === "\\" && text[i + 1] === "$") {
      plain += "\\$"
      i += 2
      continue
    }

    if (ch === "$") {
      if (text[i + 1] === "$") {
        // 真正的块级公式：原样保留，不能把两端的 $$ 当成相邻行内公式。
        const end = text.indexOf("$$", i + 2)
        if (end !== -1) {
          flush()
          tokens.push({ type: "display", value: text.slice(i, end + 2) })
          i = end + 2
          continue
        }
      } else {
        let j = i + 1
        let closed = -1
        while (j < text.length) {
          if (text[j] === "\\" && text[j + 1] === "$") {
            j += 2
            continue
          }
          if (text[j] === "$") {
            closed = j
            break
          }
          // 旧逻辑只合并同一行的相邻行内公式；保留该行为。
          if (text[j] === "\n") break
          j += 1
        }
        if (closed !== -1) {
          flush()
          tokens.push({ type: "inline", value: text.slice(i + 1, closed) })
          i = closed + 1
          continue
        }
      }
    }

    plain += ch
    i += 1
  }
  flush()

  const merged: Token[] = []
  for (const token of tokens) {
    if (token.type !== "inline") {
      merged.push(token)
      continue
    }
    const last = merged[merged.length - 1]
    const beforeLast = merged[merged.length - 2]
    if (last && last.type === "inline") {
      last.value += token.value
      continue
    }
    if (
      last && last.type === "text" && /^\s*$/.test(last.value)
      && beforeLast && beforeLast.type === "inline"
    ) {
      beforeLast.value += token.value
      merged.pop()
      continue
    }
    merged.push({ ...token })
  }

  return merged.map((token) => (token.type === "inline" ? `$${token.value}$` : token.value)).join("")
}

/**
 * 私有填空标签的「数值表达式属性」→ 字符串属性：
 *   `<InputLong rows={4}></InputLong>` → `<InputLong rows="4"></InputLong>`
 *
 * 背景：next-mdx-remote 的 `serialize()` 默认 `blockJS: true`，它内置的
 * `removeJavaScriptExpressions` 插件会把 **所有 `{...}` 表达式属性静默删掉**（不是报错）：
 * `<InputLong rows={4}>` 编出来是 `_jsxDEV(InputLong, {})`，`rows` 整个丢掉 →
 * 组件退回默认 `rows=2`，长答框按分值给高度就白做了（实测 MDX 3.1.1 + next-mdx-remote 6.0.0）。
 * 数值属性改成字符串写法既能过这道安全闸，又不用放开任意 JS。
 *
 * 只命中题库私有的填空标签 + 纯数字取值，正文里其它花括号（公式、示例）不动。
 */
const NUMERIC_TAG_ATTR_RE =
  /<(InputLong|Input2|ClozeBlank|Blank|Input)(\b[^<>]*?)\b([A-Za-z][A-Za-z0-9-]*)=\{\s*(\d+(?:\.\d+)?)\s*\}/gi

export function stringifyNumericTagAttrs(text: string): string {
  if (!text || !text.includes("={")) return text
  let out = text
  // 反复替换，直到不再变化（一个标签上可能有多个数值属性）
  for (let i = 0; i < 8; i += 1) {
    const next = out.replace(NUMERIC_TAG_ATTR_RE, (_m, tag: string, before: string, name: string, value: string) =>
      `<${tag}${before} ${name}="${value}"`)
    if (next === out) break
    out = next
  }
  return out
}

/**
 * `<br>` → `<br />`：MDX 把裸 `<br>` 当成未闭合的 JSX 标签直接编译报错
 * （`Expected a closing tag for <br>`），GFM 表格单元格里的 `<br><br>` 是最常见来源，
 * 题组材料（QuestionGroup.content）走的是本函数而不是 escapeLatexBraces，所以必须在这里兜住。
 */
export function selfCloseBr(text: string): string {
  if (!text || !/<br/i.test(text)) return text
  return text.replace(/<br\s*\/?>/gi, '<br />')
}

/** 渲染前的统一归一（公式合并 + 填空标签数值属性改字符串写法 + br 自闭合；后续可在此追加其它修补） */
export function normalizeQuestionMdx(text: string): string {
  if (!text) return text
  return stringifyNumericTagAttrs(mergeAdjacentInlineMath(selfCloseBr(text)))
}

/**
 * 选项 label 渲染前的数学归一：
 * 像 `3`、`-10`、`0.5` 这样的纯数字选项如果按普通文本渲染，会使用 Times New Roman；
 * 而同一题的其它数学选项走 KaTeX，两者字号/字形看起来不一致（截图里有的数字明显偏小）。
 * 纯数字/小数统一包进行内公式，让所有选项数字使用同一套数学字体与大小。
 */
export function normalizeOptionLabelMath(label: string): string {
  const raw = String(label ?? "")
  const t = raw.trim()
  if (!t) return raw
  const num = "[-−–—]?\\d+(?:\\.\\d+)?"
  const one = new RegExp(`^${num}$`)
  if (one.test(t)) {
    return `$${t.replace(/^[−–—]/, "-")}$`
  }
  // 多个数值并列（如 “1，1”“1, 2”“1/2”）：同样来自纯文本选项，
  // 与相邻的 KaTeX 选项放在一起会显得数字偏小；统一转成行内数学。
  const list = new RegExp(`^${num}(?:\\s*[，,、]\\s*${num})+$`)
  if (list.test(t)) {
    const parts = t.split(/\s*[，,、]\s*/).map((x) => x.replace(/^[−–—]/, "-"))
    return `$${parts.join(",\\ ")}$`
  }
  const frac = new RegExp(`^${num}\\s*/\\s*${num}$`)
  if (frac.test(t)) {
    return `$${t.replace(/\s+/g, "").replace(/^[−–—]/, "-")}$`
  }
  return raw
}

/**
 * 转义正文里会干扰 MDX/JSX 解析的 `<`, `>` 和 `{}`，但保留数学环境内容。
 *
 * 块级公式 `$$...$$` 必须整体按数学处理；旧实现把 `$$` 当成两个行内分隔符，
 * 导致块级公式内部的 `{}` 被转义成 `\{`，KaTeX 报 “No such environment: \{”。
 * 这里用显式 mathMode 区分行内、块级和普通正文。
 */
export function escapeLatexBraces(input: string): string {
  const content = normalizeQuestionMdx(input).replace(/<br\s*\/?>/gi, "<br />")
  let result = ""
  let inTag = 0
  let mathMode: "none" | "inline" | "display" = "none"

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]

    if (ch === "\\" && content[i + 1] === "$" && inTag === 0) {
      result += "\\$"
      i += 1
      continue
    }

    if (ch === "$" && inTag === 0) {
      if (mathMode === "none") {
        if (content[i + 1] === "$") {
          mathMode = "display"
          result += "$$"
          i += 1
        } else {
          mathMode = "inline"
          result += "$"
        }
      } else if (mathMode === "inline") {
        mathMode = "none"
        result += "$"
      } else if (content[i + 1] === "$") {
        mathMode = "none"
        result += "$$"
        i += 1
      } else {
        result += "$"
      }
      continue
    }

    if (ch === "<") {
      if (mathMode !== "none") {
        result += ch
      } else if (/^<\/?[A-Za-z][A-Za-z0-9-]*(\s[^<>]*)?\/?>/.test(content.slice(i))) {
        inTag += 1
        result += ch
      } else {
        result += "&lt;"
      }
    } else if (ch === ">") {
      if (mathMode !== "none") {
        result += ch
      } else if (inTag > 0) {
        inTag = Math.max(0, inTag - 1)
        result += ch
      } else {
        result += "&gt;"
      }
    } else if (ch === "{" && inTag === 0 && mathMode === "none") {
      result += "\\{"
    } else if (ch === "}" && inTag === 0 && mathMode === "none") {
      result += "\\}"
    } else {
      result += ch
    }
  }

  return result
}

/* -------------------------------------------------- 保留 Markdown 表格的换行处理 */

/** GFM 表格行：以 `|` 开头、以 `|` 结尾（表头 / 分隔 / 数据行都是这个形状） */
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/
/** 表格分隔行：`| --- | :--: |`（至少两段横线） */
const TABLE_DELIM_RE = /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/

/**
 * 把单换行变成空行（回顾页「参考答案」靠这个保留分段），但**不碰 Markdown 表格**。
 *
 * 背景：回顾页原来对所有答案做 `answer.replace(/\n/g, '\n\n')`，表格行之间被插空行后
 * GFM 表格就不再成立，整张表退化成一行行「| 水平4 | 观点鲜明… |」纯文本
 * （政治 / 地理的「等级赋分」表就是这样坏掉的，2026-11-12）。
 * 这里按行扫描：表头行 + 分隔行开头进入「表格态」，表格内部保持单换行，其余照旧变空行。
 */
export function doubleNewlinesPreserveTables(text: string): string {
  if (!text || !text.includes('\n')) return text
  const lines = text.split('\n')
  const out: string[] = []
  let inTable = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (i > 0) {
      const prev = lines[i - 1]
      const keepTight = inTable && TABLE_ROW_RE.test(prev) && TABLE_ROW_RE.test(line)
      out.push(keepTight ? '\n' : '\n\n')
    }
    if (TABLE_ROW_RE.test(line)) {
      if (!inTable && TABLE_DELIM_RE.test(lines[i + 1] ?? '')) inTable = true
    } else {
      inTable = false
    }
    out.push(line)
  }
  return out.join('')
}
