import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Footer } from "../components/marketing/footer"
import { Logo } from "../components/marketing/header"
import { HomeHeroImage, HomeHeroIntro } from "../components/marketing/home-hero-brand"
import { HomeServices } from "../components/marketing/home-services"
import { siteConfig } from "../lib/site-config"
import { filterPublicCatalog } from "../lib/catalog"
import { metadata as aboutMetadata } from "../app/about/page"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const rejectedIds = [
  "cmslcffoc0039dfcok07xaw0p",
  "cmslcffph003tdfcos40gchps",
  "cmslcffq20045dfcoqyujof5r",
  "cmslcffuj0063dfcoluw7vlvs",
]

function read(rel: string) {
  return readFileSync(join(root, rel), "utf8")
}

test("public identity uses approved Cyrillic names and no Latin ETRO brand", () => {
  assert.equal(siteConfig.legalName, 'ООО "УК Этро"')
  assert.equal(siteConfig.shortName, "УК ЭТРО")
  const chrome = [Logo, Footer].map((Component) => renderToStaticMarkup(createElement(Component))).join("\n")
  assert.match(chrome, /УК ЭТРО/)
  assert.match(chrome, /ООО &quot;УК Этро&quot;/)
  assert.doesNotMatch(chrome, /\bETRO\b/)
  assert.doesNotMatch(read("app/layout.tsx"), /\bETRO\b/)
  assert.doesNotMatch(String(aboutMetadata.title) + String(aboutMetadata.description), /\bETRO\b/)
})

test("public contacts use the approved phone and building address", () => {
  assert.equal(siteConfig.phone, "+7 (383) 278-72-51")
  assert.equal(siteConfig.address, "Планетная ул., 30, корп. 1А, Новосибирск")
  const footer = renderToStaticMarkup(createElement(Footer))
  assert.match(footer, /\+7 \(383\) 278-72-51/)
  assert.match(footer, /Планетная ул., 30, корп. 1А, Новосибирск/)
})

test("home hero publishes the approved legal name address and exact image", () => {
  const intro = renderToStaticMarkup(createElement(HomeHeroIntro))
  const image = renderToStaticMarkup(createElement(HomeHeroImage))
  assert.match(intro, /ООО &quot;УК Этро&quot;/)
  assert.match(intro, /Планетная ул., 30, корп. 1А, Новосибирск/)
  assert.match(image, /uk-etro-planetnaya-30-1a\.png/)
  const imagePath = join(root, "public", "images", "uk-etro-planetnaya-30-1a.png")
  assert.equal(existsSync(imagePath), true)
  const imageBytes = readFileSync(imagePath)
  assert.equal(
    createHash("sha256").update(imageBytes).digest("hex"),
    "22a3441c70585f5d2a7764e5e6b4205f3190447b9382c9168e10559d80b62ef8",
  )
})

test("home about and footer do not promise disabled next-stage modules", () => {
  const rendered = [
    renderToStaticMarkup(createElement(HomeHeroIntro)),
    renderToStaticMarkup(createElement(Footer)),
    String(aboutMetadata.description ?? ""),
    read("app/page.tsx"),
    read("app/about/page.tsx"),
    read("components/marketing/footer.tsx"),
  ].join("\n")
  assert.doesNotMatch(rendered, /документы онлайн/i)
  assert.doesNotMatch(rendered, /Helpdesk/i)
  assert.doesNotMatch(rendered, /\bSLA\b/)
  assert.doesNotMatch(rendered, /отчётность собственнику/i)
  assert.doesNotMatch(rendered, /LANDLORD/)
  assert.doesNotMatch(rendered, /аналитик/i)
  assert.doesNotMatch(rendered, /рейтинг/i)
  assert.doesNotMatch(rendered, /интеграц/i)
  assert.doesNotMatch(rendered, /Практик/)
  assert.doesNotMatch(rendered, /Дзержинского, 1\/3/)
})

test("home links to UK services and services outside the territory only with the showcase on", () => {
  const on = renderToStaticMarkup(createElement(HomeServices, { enabled: true }))
  assert.match(on, /href="\/services"/)
  assert.match(on, /href="\/services\/external"/)
  assert.match(on, /Услуги за пределами территории/)
  assert.equal(renderToStaticMarkup(createElement(HomeServices, { enabled: false })), "")
  assert.match(read("app/page.tsx"), /<HomeServices enabled=\{getCapability\("services"\)\.enabled\} \/>/)
})

test("public catalog results drop rejected property IDs", () => {
  const filtered = filterPublicCatalog([
    { id: "cmslcffhf0003dfcori8sn78p", address: "Планетная ул., 30, корп. 1А, Новосибирск" },
    { id: "cmslcffoc0039dfcok07xaw0p", address: "другой адрес" },
    { id: "x", address: "пр-т Дзержинского, 1/3" },
  ])
  assert.deepEqual(filtered.map((item) => item.id), ["cmslcffhf0003dfcori8sn78p"])
  for (const id of rejectedIds) {
    assert.equal(filtered.some((item) => item.id === id), false)
  }
})
