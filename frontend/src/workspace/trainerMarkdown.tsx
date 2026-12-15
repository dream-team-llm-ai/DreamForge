import { Fragment, type ReactNode } from 'react'

const INLINE_TOKEN_RE = /\*\*([^*\n]+?)\*\*|`([^`\n]+?)`/g
const HEADING_RE = /^#{1,4}\s+(.+)$/
const BULLET_RE = /^[-•*]\s+(.+)$/
const ORDERED_RE = /^\d+[.)]\s+(.+)$/

/** Безопасно преобразует инлайн-разметку (**жирный**, `код`) в React-узлы без HTML-вставки. */
export function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let key = 0
  for (const match of text.matchAll(INLINE_TOKEN_RE)) {
    const start = match.index ?? 0
    if (start > lastIndex) nodes.push(text.slice(lastIndex, start))
    if (match[1] !== undefined) {
      nodes.push(<strong key={`b-${key++}`}>{match[1]}</strong>)
    } else if (match[2] !== undefined) {
      nodes.push(<code key={`c-${key++}`} className="trainer-md-code">{match[2]}</code>)
    }
    lastIndex = start + match[0].length
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes.length ? nodes : [text]
}

/** Рендерит компактный безопасный Markdown в ответах ИИ-тренера (заголовки, списки, **жирный**, `код`). */
export function renderTrainerMarkdown(text: string): ReactNode {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let index = 0
  let key = 0

  while (index < lines.length) {
    const raw = lines[index]
    const trimmed = raw.trim()
    if (!trimmed) {
      index += 1
      continue
    }

    const heading = HEADING_RE.exec(trimmed)
    if (heading) {
      blocks.push(
        <p key={`h-${key++}`} className="trainer-md-heading">
          <strong>{renderInlineMarkdown(heading[1].trim())}</strong>
        </p>,
      )
      index += 1
      continue
    }

    if (BULLET_RE.test(trimmed)) {
      const items: string[] = []
      while (index < lines.length) {
        const match = BULLET_RE.exec(lines[index].trim())
        if (!match) break
        items.push(match[1].trim())
        index += 1
      }
      blocks.push(
        <ul key={`ul-${key++}`} className="trainer-md-list">
          {items.map((item, idx) => <li key={idx}>{renderInlineMarkdown(item)}</li>)}
        </ul>,
      )
      continue
    }

    if (ORDERED_RE.test(trimmed)) {
      const items: string[] = []
      while (index < lines.length) {
        const match = ORDERED_RE.exec(lines[index].trim())
        if (!match) break
        items.push(match[1].trim())
        index += 1
      }
      blocks.push(
        <ol key={`ol-${key++}`} className="trainer-md-list">
          {items.map((item, idx) => <li key={idx}>{renderInlineMarkdown(item)}</li>)}
        </ol>,
      )
      continue
    }

    const paragraphLines: string[] = []
    while (index < lines.length) {
      const next = lines[index].trim()
      if (!next || HEADING_RE.test(next) || BULLET_RE.test(next) || ORDERED_RE.test(next)) break
      paragraphLines.push(next)
      index += 1
    }
    blocks.push(
      <p key={`p-${key++}`} className="trainer-message-text">
        {paragraphLines.map((line, idx) => (
          <Fragment key={idx}>
            {idx > 0 && <br />}
            {renderInlineMarkdown(line)}
          </Fragment>
        ))}
      </p>,
    )
  }

  if (blocks.length === 0) return <p className="trainer-message-text">{text}</p>
  if (blocks.length === 1) return blocks[0]
  return <div className="trainer-md">{blocks}</div>
}
