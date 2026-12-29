import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { Footer } from "../components/marketing/footer"
import { Logo } from "../components/marketing/header"
import { HomeHeroIntro } from "../components/marketing/home-hero-brand"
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

test("public identity uses official full and short Cyrillic company names and no Latin ETRO brand", () => {
  assert.equal(
    siteConfig.legalName,
    "Общество с ограниченной ответственностью «Управляющая компания ЭТРО»",
  )
  assert.equal(siteConfig.shortName, "ООО «УК ЭТРО»")
  assert.equal(siteConfig.brandName, "УК ЭТРО")
  const chrome = [Logo, Footer].map((Component) => renderToStaticMarkup(createElement(Component))).join("\n")
  assert.match(chrome, /УК ЭТРО/)
  assert.match(chrome, /ООО «УК ЭТРО»/)
  assert.doesNotMatch(chrome, /ООО &quot;УК Этро&quot;|ООО «УК Этро»|ООО УК «ЭТРО»/)
  assert.doesNotMatch(chrome, /\bETRO\b/)
  assert.doesNotMatch(read("app/layout.tsx"), /\bETRO\b/)
  assert.match(read("app/layout.tsx"), /ООО «УК ЭТРО»/)
  assert.doesNotMatch(String(aboutMetadata.title) + String(aboutMetadata.description), /\bETRO\b/)
  assert.match(String(aboutMetadata.description), /ООО «УК ЭТРО»/)

  // Полное юридическое наименование присутствует в реквизитах, политике ПДн, на /about и в согласиях форм
  for (const rel of [
    "lib/site-config.ts",
    "lib/inquiries/consent.ts",
  ]) {
    assert.match(
      read(rel),
      /Общество с ограниченной ответственностью «Управляющая компания ЭТРО»/,
      `${rel} должен содержать полное наименование компании`,
    )
  }
  for (const rel of [
    "app/contacts/contacts-client.tsx",
    "app/privacy/page.tsx",
    "app/about/page.tsx",
    "components/marketing/lead-form.tsx",
    "components/marketing/property-request-dialog.tsx",
    "components/services/inquiry-form.tsx",
  ]) {
    assert.match(read(rel), /siteConfig\.legalName/, `${rel} должен использовать siteConfig.legalName`)
  }
})

test("public contacts use the approved phone and building address", () => {
  assert.equal(siteConfig.phone, "+7 (383) 278-72-51")
  assert.equal(siteConfig.address, "Планетная ул., 30, корп. 1А, Новосибирск")
  const footer = renderToStaticMarkup(createElement(Footer))
  assert.match(footer, /\+7 \(383\) 278-72-51/)
  assert.match(footer, /Планетная ул., 30, корп. 1А, Новосибирск/)
})

test("home hero publishes approved brand name and avoids stock/watermark/yellow-sign images", () => {
  const intro = renderToStaticMarkup(createElement(HomeHeroIntro))
  assert.match(intro, /ООО «УК\s+ЭТРО»/)
  assert.doesNotMatch(intro, /ООО &quot;УК Этро&quot;|ООО «УК Этро»|ООО УК «ЭТРО»/)
  assert.match(intro, /Планетной, 30/)
  const homePage = read("app/page.tsx")
  const aboutPage = read("app/about/page.tsx")
  const siteCfg = read("lib/site-config.ts")
  for (const src of [homePage, aboutPage, siteCfg]) {
    assert.doesNotMatch(src, /uk-etro-planetnaya-30-1a\.png/)
    assert.doesNotMatch(src, /\/properties\/property-[1-5]\//)
    assert.doesNotMatch(src, /\/properties\/real\/(?:hq-1|k41-1|saturn-1|saturn-2)\.webp/)
  }
})

test("home about and footer do not promise disabled next-stage modules or disclose private portfolio splits", () => {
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
  assert.doesNotMatch(rendered, /180\s*000/)
  // Запрещено раскрывать разбивку собственников, служебный корпус 30 к6 и процент заполняемости/вакансии
  assert.doesNotMatch(rendered, /Электроагрегат/i)
  assert.doesNotMatch(rendered, /30\s*к(?:орп\.?)?\s*6\b/i)
  assert.doesNotMatch(rendered, /заполняем|ваканси[ияю]/i)
})

test("storefront publishes official dual addresses and 13 buildings / 85 322,8 sqm managed metrics", () => {
  assert.equal(siteConfig.managedBuildingsCount, 13)
  assert.equal(siteConfig.managedAreaSqm, 85322.8)
  assert.match(
    read("lib/campus-masterplan-geometry.ts"),
    /ул\. Планетная, зд\. 30, корп\. 1Б \(ул\. Красина, 69\)/,
  )
  assert.match(
    read("lib/campus-masterplan-geometry.ts"),
    /ул\. Планетная, зд\. 30, корп\. 7Б \(ул\. Островского, 220\)/,
  )
  assert.match(
    read("data/catalog/production-catalog-20260824.json"),
    /ул\. Планетная, зд\. 30, корп\. 1Б \(ул\. Красина, 69\)/,
  )
  const homePage = read("app/page.tsx")
  const aboutPage = read("app/about/page.tsx")
  assert.match(homePage, /siteConfig\.managedBuildingsCount/)
  assert.match(homePage, /в управлении/)
  assert.match(aboutPage, /siteConfig\.managedBuildingsCount/)
  assert.match(aboutPage, /siteConfig\.managedAreaSqm/)
  assert.match(aboutPage, /площадь в управлении/)
  assert.match(aboutPage, /доступно к аренде/)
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
