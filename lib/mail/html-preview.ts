/**
 * Чистые помощники для безопасного отображения HTML-писем в `<iframe sandbox="">`:
 * - замена `<img src="cid:...">` на понятную русскую заглушку (без ошибок CSP и битых иконок);
 * - расчёт адаптивной высоты фрейма (140..416 px) без ослабления `sandbox=""`.
 */

const CID_IMG_RE = /<img\b[^>]*\bsrc\s*=\s*(?:"cid:[^"]*"|'cid:[^']*'|cid:[^\s>]+)[^>]*>/gi
const ALT_ATTR_RE = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const STYLE_BLOCK_RE = /<style\b[^>]*>[\s\S]*?<\/style>/gi
const BLOCK_BREAK_RE = /<(?:br\b|\/(?:p|div|li|tr|h[1-6]|blockquote|table)\s*>)/gi
const OTHER_IMG_RE = /<img\b[^>]*>/gi
const HTML_TAG_RE = /<[^>]+>/g

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

/** Заменяет встроенные `<img src="cid:...">` на аккуратную подпись с отсылкой к вложениям. */
export function replaceCidImagesWithPlaceholder(html: string): string {
  if (!html || !/cid:/i.test(html)) return html
  return html.replace(CID_IMG_RE, (tag) => {
    const match = ALT_ATTR_RE.exec(tag)
    const rawAlt = (match?.[1] ?? match?.[2] ?? "").trim()
    const safeAlt = rawAlt && !/^image\d*\.(png|jpe?g|gif|webp)$/i.test(rawAlt) ? rawAlt.slice(0, 60) : ""
    const label = safeAlt
      ? `Встроенное изображение (${escapeHtml(safeAlt)}) — см. вложения`
      : "Встроенное изображение — см. вложения"
    return `<span class="cid-placeholder" role="note">${label}</span>`
  })
}

/** Строит безопасный `srcdoc` для `<iframe sandbox="">` без скриптов, same-origin и внешних ресурсов. */
export function buildMailIframeSrcDoc(html: string): string {
  const safeHtml = replaceCidImagesWithPlaceholder(html)
  return (
    '<!doctype html><html lang="ru"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">' +
    '<base target="_blank"><style>' +
    "body{margin:12px;font:14px/1.55 Onest,Arial,sans-serif;color:#20251f;background:#fffefa;word-wrap:break-word;overflow-wrap:anywhere}" +
    "img{max-width:100%;height:auto}table{max-width:100%}" +
    ".cid-placeholder{display:inline-flex;align-items:center;padding:2px 8px;margin:2px 0;border-radius:6px;border:1px solid #d8d1c2;background:#f1eee6;color:#585e53;font-size:12px;line-height:1.4}" +
    "</style></head><body>" +
    safeHtml +
    "</body></html>"
  )
}

/**
 * Оценивает высоту содержимого письма в пикселях (`140..416`), чтобы короткие письма
 * не раздувались пустой коробкой в 416 px, а длинные прокручивались внутри `iframe`.
 */
export function estimateMailFrameHeight(html: string, fallbackText = ""): number {
  const MIN_HEIGHT = 140
  const MAX_HEIGHT = 416
  const processed = replaceCidImagesWithPlaceholder(html)
  const withoutStyles = processed.replace(STYLE_BLOCK_RE, "")
  const blockBreaks = (withoutStyles.match(BLOCK_BREAK_RE) ?? []).length
  const imagesCount = (withoutStyles.match(OTHER_IMG_RE) ?? []).length
  const plain = withoutStyles.replace(HTML_TAG_RE, " ").replace(/\s+/g, " ").trim() || fallbackText.trim()
  const wrappedLines = Math.ceil(plain.length / 58)
  const estimatedLines = Math.max(2, Math.min(30, wrappedLines + Math.ceil(blockBreaks * 0.85)))
  const rawPx = 36 + estimatedLines * 22 + imagesCount * 140
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, rawPx))
}
