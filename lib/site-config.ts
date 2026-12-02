/**
 * Единый источник контактов и реквизитов компании.
 * Везде на сайте телефон/email/адрес берутся отсюда — не хардкодить в страницах.
 */
const approvedAddress = "Планетная ул., 30, корп. 1А, Новосибирск"
const encodedAddress = encodeURIComponent(approvedAddress)
const mapLon = 82.959075
const mapLat = 55.050164

export const siteConfig = {
  name: "ЭТРО",
  shortName: "УК ЭТРО",
  legalName: 'ООО "УК Этро"',
  url: "https://uketro.ru",
  city: "Новосибирск",
  marketSince: 2020,

  phone: "+7 (383) 278-72-51",
  phoneHref: "tel:+73832787251",
  email: "arenda@uketro.ru",
  emailHref: "mailto:arenda@uketro.ru",
  emailSecondary: "info@uketro.ru",
  emailSecondaryHref: "mailto:info@uketro.ru",

  address: approvedAddress,
  addressFull: approvedAddress,
  workHours: "Пн–Пт, 9:00–18:00",
  mapUrl: `https://yandex.ru/maps/?text=${encodedAddress}`,

  requisites: {
    inn: "5401999727",
    kpp: "",
    ogrn: "1205400030450",
  },

  mapCoords: { lon: mapLon, lat: mapLat },
  mapEmbedUrl: `https://yandex.ru/map-widget/v1/?ll=${mapLon}%2C${mapLat}&z=17&pt=${mapLon}%2C${mapLat}%2Cpm2dgl`,

  heroImage: "/images/uk-etro-planetnaya-30-1a.png",
  heroImageWidth: 1672,
  heroImageHeight: 941,
  heroImageAlt: 'Здание ООО "УК Этро" на Планетной ул., 30, корп. 1А, Новосибирск',
} as const
