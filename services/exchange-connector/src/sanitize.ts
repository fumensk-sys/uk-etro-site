import sanitizeHtml from "sanitize-html"

// Первый рубеж очистки HTML (ТЗ 3.6.8): до отправки письма за пределы LAN. Платформа повторяет очистку
// у себя (lib/mail/ingest/sanitize.ts) — правила совпадают, расхождение ловит контрактный тест.
// Удаляются скрипты, формы, фреймы, стили, обработчики событий, внешние изображения и ресурсы
// (трекинг-пиксели не «звонят» с платформы), ссылки получают rel="noopener noreferrer nofollow".

const ALLOWED_TAGS = [
  "a", "abbr", "b", "blockquote", "br", "caption", "code", "col", "colgroup", "dd", "div", "dl", "dt",
  "em", "font", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "li", "ol", "p", "pre", "s",
  "small", "span", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
]

const EXTERNAL_IMAGE = /<img\b[^>]*\bsrc\s*=\s*["']?\s*(?!cid:)[^\s"'>]/i
const MAX_HTML = 5 * 1024 * 1024

export type SanitizedHtml = { html: string; externalImagesBlocked: boolean }

export function sanitizeMailHtml(html: string, options: { allowCidImages?: boolean } = {}): SanitizedHtml {
  const source = html.length > MAX_HTML ? html.slice(0, MAX_HTML) : html
  const externalImagesBlocked = EXTERNAL_IMAGE.test(source)
  const allowCid = options.allowCidImages ?? true
  const clean = sanitizeHtml(source, {
    allowedTags: allowCid ? ALLOWED_TAGS : ALLOWED_TAGS.filter((tag) => tag !== "img"),
    allowedAttributes: {
      a: ["href", "title", "rel", "target"],
      img: ["src", "alt", "width", "height"],
      td: ["colspan", "rowspan", "align", "valign"],
      th: ["colspan", "rowspan", "align", "valign"],
      col: ["span"],
      font: ["color"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { img: ["cid"] },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    nonTextTags: ["script", "style", "textarea", "option", "noscript", "title", "head"],
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, rel: "noopener noreferrer nofollow", target: "_blank" } }),
    },
    exclusiveFilter(frame) {
      if (frame.tag !== "img") return false
      return !(frame.attribs.src ?? "").trim().toLowerCase().startsWith("cid:")
    },
  })
  return { html: clean, externalImagesBlocked }
}
