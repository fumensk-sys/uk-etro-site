/**
 * Единый источник контактов и реквизитов компании.
 * Везде на сайте телефон/email/адрес берутся отсюда — не хардкодить в страницах.
 */
const approvedAddress = "Планетная ул., 30, корп. 1А, Новосибирск"
const mapLon = 82.959075
const mapLat = 55.050164

export const siteConfig = {
  name: "ЭТРО",
  brandName: "УК ЭТРО",
  shortName: "ООО «УК ЭТРО»",
  legalName: "Общество с ограниченной ответственностью «Управляющая компания ЭТРО»",
  url: "https://uketro.ru",
  city: "Новосибирск",
  marketSince: 2020,
  managedBuildingsCount: 13,
  managedAreaSqm: 85322.8,

  phone: "+7 (383) 278-72-51",
  phoneHref: "tel:+73832787251",
  email: "arenda@uketro.ru",
  emailHref: "mailto:arenda@uketro.ru",
  emailSecondary: "info@uketro.ru",
  emailSecondaryHref: "mailto:info@uketro.ru",
  requestsEmail: "uk_zayavka@uketro.ru",
  requestsEmailHref: "mailto:uk_zayavka@uketro.ru",

  address: approvedAddress,
  addressFull: approvedAddress,
  officeAddress: "ул. Планетная, 30 к1А, оф. 502",
  officeAddressFull: "г. Новосибирск, ул. Планетная, 30 к1А, оф. 502",
  workHours: "Пн–Пт, 08:00–17:00",
  mapUrl: "https://yandex.ru/maps/?pt=82.95910,55.05013&z=17&l=map",
  twoGisUrl: "https://go.2gis.com/wZ8Rm",

  requisites: {
    inn: "5401999727",
    kpp: "",
    ogrn: "1205400030450",
  },

  mapCoords: { lon: mapLon, lat: mapLat },
} as const
