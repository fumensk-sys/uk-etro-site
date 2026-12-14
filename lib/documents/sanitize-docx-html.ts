/**
 * Строгая очистка HTML, полученного при локальной конвертации DOCX (mammoth).
 *
 * Защита от XSS:
 * - разрешены только безопасные структурные теги документа (заголовки, абзацы, списки, таблицы, ссылки, встроенные data-изображения);
 * - полностью удаляются <script>, <style>, <iframe>, <object>, <embed>, <svg>, <form>, все on*-атрибуты и javascript:/vbscript: URL;
 * - внешние <img src="https://..."> блокируются (разрешены только встроенные растровые data:image/(png|jpeg|jpg|webp|gif);base64,...);
 * - ссылки <a href> ограничиваются http(s): и mailto: с обязательным rel="noopener noreferrer" target="_blank".
 */

export const DOCX_ALLOWED_TAGS = [
  "p",
  "br",
  "hr",
  "div",
  "span",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "sub",
  "sup",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "colgroup",
  "col",
  "a",
  "img",
] as const

export const DOCX_ALLOWED_ATTRS = ["href", "src", "alt", "title", "colspan", "rowspan", "scope", "target", "rel"] as const

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i
const SAFE_LINK_HREF_RE = /^(?:https?:\/\/|mailto:)/i

export function isSafeDocxImageSrc(src: string | null | undefined): boolean {
  if (!src) return false
  return SAFE_DATA_IMAGE_RE.test(src.trim())
}

export function isSafeDocxHref(href: string | null | undefined): boolean {
  if (!href) return false
  return SAFE_LINK_HREF_RE.test(href.trim())
}

/**
 * Пост-обработка DOM-дерева после DOMPurify / Sanitizer для гарантированной фильтрации
 * внешних трекеров <img>, опасных href и принудительного rel="noopener noreferrer".
 */
export function enforceDocxElementPolicies(root: ParentNode): void {
  const images = Array.from(root.querySelectorAll("img"))
  for (const img of images) {
    const src = img.getAttribute("src")
    if (!isSafeDocxImageSrc(src)) {
      img.remove()
    } else {
      img.removeAttribute("srcset")
      img.setAttribute("loading", "lazy")
    }
  }

  const anchors = Array.from(root.querySelectorAll("a"))
  for (const anchor of anchors) {
    const href = anchor.getAttribute("href")
    if (!isSafeDocxHref(href)) {
      anchor.removeAttribute("href")
      anchor.removeAttribute("target")
      anchor.removeAttribute("rel")
    } else {
      anchor.setAttribute("target", "_blank")
      anchor.setAttribute("rel", "noopener noreferrer")
    }
  }
}

/**
 * Клиентская очистка HTML из mammoth с использованием DOMPurify (локально, без внешних сервисов)
 * и дополнительным принудительным фильтром ссылок и встроенных изображений.
 */
export async function sanitizeDocxHtmlClient(rawHtml: string): Promise<string> {
  const { default: DOMPurify } = await import("dompurify")
  const cleaned = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: [...DOCX_ALLOWED_TAGS],
    ALLOWED_ATTR: [...DOCX_ALLOWED_ATTRS],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "svg", "math", "form", "input", "button", "textarea", "select", "meta", "link", "base"],
    FORBID_ATTR: ["style", "onerror", "onload", "onclick", "onmouseover", "formaction"],
    RETURN_DOM_FRAGMENT: true,
  })
  if (!cleaned) return ""
  enforceDocxElementPolicies(cleaned)
  const wrapper = document.createElement("div")
  wrapper.appendChild(cleaned)
  return wrapper.innerHTML
}

/**
 * Универсальная (Node / тестовая) очистка HTML документа через sanitize-html с той же белой политикой.
 */
export async function sanitizeDocxHtmlPortable(rawHtml: string): Promise<string> {
  const { default: sanitizeHtml } = await import("sanitize-html")
  return sanitizeHtml(rawHtml, {
    allowedTags: [...DOCX_ALLOWED_TAGS],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "title"],
      td: ["colspan", "rowspan"],
      th: ["colspan", "rowspan", "scope"],
    },
    allowedSchemes: ["http", "https", "mailto", "data"],
    allowedSchemesByTag: {
      a: ["http", "https", "mailto"],
      img: ["data"],
    },
    disallowedTagsMode: "discard",
    transformTags: {
      a: (tagName, attribs) => {
        if (!isSafeDocxHref(attribs.href)) {
          return { tagName: "span", attribs: {} }
        }
        return {
          tagName,
          attribs: {
            href: attribs.href,
            ...(attribs.title ? { title: attribs.title } : {}),
            target: "_blank",
            rel: "noopener noreferrer",
          },
        }
      },
      img: (tagName, attribs) => {
        if (!isSafeDocxImageSrc(attribs.src)) {
          return { tagName: "span", attribs: {} }
        }
        return {
          tagName,
          attribs: {
            src: attribs.src,
            ...(attribs.alt ? { alt: attribs.alt } : {}),
            ...(attribs.title ? { title: attribs.title } : {}),
          },
        }
      },
    },
  })
}
