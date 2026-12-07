import { Fragment, useCallback, useEffect, useState } from 'react'

// How fast an answer writes itself out: about 7ms per character, never quicker
// than half a second, and capped so long section summaries still finish in ~3s.
const STREAM_MS_PER_CHAR = 7
const STREAM_MIN_MS = 500
const STREAM_MAX_MS = 3200

// Renders **bold** inline. While an answer is streaming, an unclosed "**" bolds the rest.
const Inline = ({ text }) =>
  text.split(/(\*\*[^*]+\*\*|\*\*[^*]*$)/g).map((part, i) => {
    if (!part.startsWith('**')) return <Fragment key={i}>{part}</Fragment>
    const closed = part.length >= 4 && part.endsWith('**')
    return <strong key={i}>{closed ? part.slice(2, -2) : part.slice(2)}</strong>
  })

const Caret = () => <span className="caret" aria-hidden="true" />

// Answer text: blank lines separate blocks, "• " lines become lists.
// While streaming, a caret follows the last visible word.
const FormattedText = ({ text, streaming = false }) => {
  const blocks = text
    .split(/\n{2,}/)
    .map((block) => block.split('\n').filter((line) => line.trim()))
    .filter((lines) => lines.length)

  return (
    <div className="answer-text">
      {blocks.map((lines, b) => {
        const out = []
        let list = []
        const flushList = () => {
          if (list.length) out.push(<ul key={`l${out.length}`}>{list}</ul>)
          list = []
        }
        lines.forEach((line, i) => {
          const caret = streaming && b === blocks.length - 1 && i === lines.length - 1 ? <Caret /> : null
          if (line.startsWith('• ')) {
            list.push(<li key={i}><Inline text={line.slice(2)} />{caret}</li>)
          } else {
            flushList()
            out.push(<p key={`p${i}`}><Inline text={line} />{caret}</p>)
          }
        })
        flushList()
        return <div className="answer-block" key={b}>{out}</div>
      })}
      {streaming && !blocks.length && <p><Caret /></p>}
    </div>
  )
}

// Reveals `text` a word at a time over a duration scaled to its length.
const useStreamedLength = (text, streaming, onDone) => {
  const [shown, setShown] = useState(0)

  useEffect(() => {
    if (!streaming) return undefined
    const wordEnds = [...text.matchAll(/\S+\s*/g)].map((m) => m.index + m[0].length)
    const duration = Math.min(STREAM_MAX_MS, Math.max(STREAM_MIN_MS, text.length * STREAM_MS_PER_CHAR))
    let frame = 0
    let start = null
    let word = 0

    const tick = (now) => {
      start ??= now
      const elapsed = now - start
      const target = (elapsed / duration) * text.length
      while (word < wordEnds.length - 1 && wordEnds[word] < target) word += 1
      setShown(wordEnds[word] ?? text.length)
      if (elapsed < duration) frame = requestAnimationFrame(tick)
      else onDone()
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [text, streaming, onDone])

  return streaming ? shown : text.length
}

export const GuideMessage = ({ message, rating, onRate, onStreamEnd }) => {
  const { id, text, section, sources } = message
  const streaming = Boolean(message.streaming)
  const handleStreamEnd = useCallback(() => onStreamEnd?.(id), [onStreamEnd, id])
  const shown = useStreamedLength(text, streaming, handleStreamEnd)

  return (
    <div className="message guide">
      <div className="guide-avatar" aria-hidden="true">G</div>
      <div className="bubble" aria-busy={streaming}>
        {section && <span className="section-badge">bitdegree.ca › {section}</span>}
        <FormattedText text={text.slice(0, shown)} streaming={streaming} />
        {!streaming && sources?.length > 0 && (
          <div className="source-links">
            <span>Sources</span>
            {sources.map((source) => (
              <a key={source.url} href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
            ))}
          </div>
        )}
        {!streaming && onRate && (
          <div className="feedback-row" aria-label="Answer feedback">
            <button className={rating === 'up' ? 'selected' : ''} onClick={() => onRate(id, 'up')} aria-label="Helpful answer">👍</button>
            <button className={rating === 'down' ? 'selected' : ''} onClick={() => onRate(id, 'down')} aria-label="Unhelpful answer">👎</button>
          </div>
        )}
      </div>
    </div>
  )
}

export const UserMessage = ({ text }) => (
  <div className="message user">
    <div className="bubble"><p>{text}</p></div>
  </div>
)

export const TypingIndicator = () => (
  <div className="message guide typing-row" role="status">
    <div className="guide-avatar" aria-hidden="true">G</div>
    <div className="bubble typing-bubble" aria-hidden="true"><span /><span /><span /></div>
    <span className="visually-hidden">IRM Guide is typing…</span>
  </div>
)
