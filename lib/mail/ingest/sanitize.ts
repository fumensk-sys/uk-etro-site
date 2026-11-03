import sanitizeHtml from "sanitize-html"

// Очистка HTML писем (п. 3.6.8): без скриптов, форм, фреймов, стилей и обработчиков событий.
// Внешние изображения вырезаются, у письма ставится признак externalImagesBlocked.

const ALLOWED_TAGS = [
  "a", "abbr", "b", "blockquote", "br", "caption", "code", "col", "colgroup", "dd", "div", "dl", "dt",
  "em", "font", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "li", "ol", "p", "pre", "s",
  "small", "span", "strong", "sub", "sup", "table", "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
]

// Изображение с адресом не из cid: — внешнее (http, https, data и прочие схемы).
const EXTERNAL_IMAGE = /<img\b[^>]*\bsrc\s*=\s*["']?\s*(?!cid:)[^\s"'>]/i

export function sanitizeMailHtml(html: string): { html: string; externalImagesBlocked: boolean } {
  const externalImagesBlocked = EXTERNAL_IMAGE.test(html)
  const clean = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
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
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, rel: "noopener noreferrer nofollow", target: "_blank" },
      }),
    },
    exclusiveFilter(frame) {
      if (frame.tag !== "img") return false
      const src = (frame.attribs.src ?? "").trim().toLowerCase()
      return !src.startsWith("cid:")
    },
  })
  return { html: clean, externalImagesBlocked }
}
