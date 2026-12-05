import { parseNote } from '../lib/format'

/** A stored note as it reads: bold, italic, underline and section lines, with no editor. */
export function NoteText({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={`read-note ink ${className}`.trim()}>
      {parseNote(text).map((line, i) =>
        line.rule ? (
          <hr key={i} />
        ) : (
          <p key={i}>
            {line.pieces.map((piece, j) => {
              if (piece.mark) return null
              let content = <>{piece.text}</>
              if (piece.b) content = <strong>{content}</strong>
              if (piece.i) content = <em>{content}</em>
              if (piece.u) content = <u>{content}</u>
              return <span key={j}>{content}</span>
            })}
          </p>
        ),
      )}
    </div>
  )
}
