import { Fragment } from "react"
import { cn } from "@/lib/utils"

/**
 * Рендерит код вида «№ 1024» или «№ СТ-00000010-03», вынося знак «№» в Onest (`font-sans`),
 * а сам номер — в `font-mono tabular-nums`. На Windows знак «№» в моноширинных шрифтах
 * часто подменяется глифом «%» / «℅», поэтому отделяем его от `font-mono`.
 */
export function NumberedCode({
  value,
  className,
}: {
  value: string
  className?: string
}) {
  const match = /^(.*?)(№)(\s*)(.+)$/.exec(value)
  if (!match) {
    return <span className={cn("font-mono tabular-nums", className)}>{value}</span>
  }
  const [, prefix, sign, space, code] = match
  return (
    <span className={cn("whitespace-nowrap", className)}>
      {prefix ? <span className="font-sans">{prefix}</span> : null}
      <span className="font-sans">{sign}</span>
      {space}
      <span className="font-mono tabular-nums">{code}</span>
    </span>
  )
}

/**
 * Заголовочный текст для Prata (`font-display`): все цифровые фрагменты, знаки «№» и серийные
 * номера выводятся в Onest (`font-sans tabular-nums`), чтобы единица в Prata не читалась как «l».
 */
export function DisplayHeadingText({ text }: { text: string }) {
  const parts = text.split(/(№\s*[A-Za-zА-Яа-я0-9./-]+|[0-9][0-9.,:/-]*)/g)
  return (
    <>
      {parts.map((part, index) => {
        if (!part) return null
        if (/^(?:№\s*[A-Za-zА-Яа-я0-9./-]+|[0-9][0-9.,:/-]*)$/.test(part)) {
          return (
            <span key={index} className="font-sans font-normal tabular-nums">
              {part}
            </span>
          )
        }
        return <Fragment key={index}>{part}</Fragment>
      })}
    </>
  )
}
