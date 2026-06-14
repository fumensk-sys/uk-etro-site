/**
 * Единый источник контактов и реквизитов компании.
 * Везде на сайте телефон/email/адрес берутся отсюда — не хардкодить в страницах.
 */
export const siteConfig = {
  name: "ETRO",
  shortName: "УК ETRO",
  legalName: "ООО «УК ЭТРО»",
  url: "https://uk-etro.ru",
  city: "Новосибирск",

  phone: "+7 (383) 280-01-23",
  phoneHref: "tel:+73832800123",
  email: "info@uk-etro.ru",
  emailHref: "mailto:info@uk-etro.ru",

  address: "г. Новосибирск, ул. Планетная, д. 30, корп. 2",
  addressFull: "630015, г. Новосибирск, ул. Планетная, д. 30, корп. 2",
  workHours: "Пн–Пт, 9:00–18:00",
  mapUrl:
    "https://yandex.ru/maps/?text=" +
    encodeURIComponent("г. Новосибирск, ул. Планетная, д. 30 к2"),

  requisites: {
    // ИНН из ТЗ; КПП/ОГРН заполнить по карточке предприятия заказчика
    inn: "5401999727",
    kpp: "",
    ogrn: "",
  },

  // Координаты Планетной 30 к2 (из 2ГИС) для встроенной карты
  mapCoords: { lon: 82.961316, lat: 55.048804 },
  mapEmbedUrl:
    "https://yandex.ru/map-widget/v1/?ll=82.961316%2C55.048804&z=16.5&pt=82.961316,55.048804,pm2dgl",
} as const
