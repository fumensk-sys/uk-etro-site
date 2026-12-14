import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import test from "node:test"

const ROOT = process.cwd()

test("мобильное меню кабинета (sidebar.tsx) использует нативный top-layer <dialog> с непрозрачным фоном, сохраняя sticky десктоп", () => {
  const src = readFileSync(join(ROOT, "components/dashboard/sidebar.tsx"), "utf8")

  // Нативный <dialog> открывается в Top Layer через showModal(), не зависит от предков sticky/overflow/backdrop-blur
  assert.match(src, /<dialog[\s\S]*data-testid="mobile-cabinet-drawer"/)
  assert.match(src, /dialog\.showModal\(/)
  assert.match(src, /dialog\.close\(/)
  assert.match(src, /className="[^"]*mobile-nav-drawer[^"]*surface-sunken/)

  // Внутренний скролл и защита от скролл-чейнинга
  assert.match(src, /overflow-y-auto\s+overscroll-contain/)
  // Автозакрытие при смене маршрута (openPathname === pathname) и клике по ссылке
  assert.match(src, /openPathname\s*===\s*pathname/)
  assert.match(src, /onClose=\{closeMobileMenu\}/)
  assert.match(src, /aria-expanded=\{isMobileOpen\}/)

  // Десктопный полновысотный sticky-сайдбар сохранён нетронутым
  assert.match(src, /<aside className="sticky top-0 flex h-dvh flex-col">/)
})

test("мобильное меню публичной витрины (header.tsx) вынесено из <header backdrop-blur-md> в нативный top-layer <dialog>", () => {
  const src = readFileSync(join(ROOT, "components/marketing/header.tsx"), "utf8")

  const headerCloseIdx = src.indexOf("</header>")
  const dialogOpenIdx = src.indexOf("<dialog")
  assert.ok(headerCloseIdx > 0, "закрывающий тег </header> присутствует")
  assert.ok(dialogOpenIdx > headerCloseIdx, "<dialog> рендерится вне <header>, чтобы backdrop-blur-md не обрезал высоту шторки до 64px")

  assert.match(src, /data-testid="mobile-public-drawer"/)
  assert.match(src, /dialog\.showModal\(/)
  assert.match(src, /className="[^"]*mobile-nav-drawer[^"]*bg-background/)
  assert.match(src, /openPathname\s*===\s*pathname/)
  assert.match(src, /aria-expanded=\{isMobileMenuOpen\}/)
})

test("globals.css задаёт полновысотные стили dialog.mobile-nav-drawer и overscroll-containment без overflow: hidden на html/body", () => {
  const css = readFileSync(join(ROOT, "app/globals.css"), "utf8")

  assert.match(css, /dialog\.mobile-nav-drawer\s*\{[\s\S]*height:\s*100dvh;/)
  assert.match(css, /dialog\.mobile-nav-drawer:modal\s*\{[\s\S]*overscroll-behavior:\s*contain;/)
  assert.match(css, /dialog\.mobile-nav-drawer::backdrop\s*\{[\s\S]*overscroll-behavior:\s*contain;/)
})
