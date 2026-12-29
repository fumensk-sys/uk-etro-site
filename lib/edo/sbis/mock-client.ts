import { randomUUID } from "node:crypto"
import { createMockSbisPdf } from "./mock-pdf"
import {
  EDO_DOC_TYPE_LABELS,
  type SbisChangesResult,
  type SbisClient,
  type SbisConnectionCheckResult,
  type SbisDocument,
  type SbisDocumentsListResult,
  type SbisDownloadedFile,
  type SbisListChangesParams,
  type SbisListDocumentsParams,
  type SbisWriteDocumentInput,
} from "./types"

type MockPackageSeed = {
  eventId: string
  doc: SbisDocument
  pdfInput: Parameters<typeof createMockSbisPdf>[0]
}

function buildInitialPackages(): MockPackageSeed[] {
  return [
    {
      eventId: "mock-evt-0001",
      doc: {
        Идентификатор: "mock-sbis-upd-001",
        Тип: "ДокОтгрИсх",
        Подтип: "УПД",
        Направление: "Исходящий",
        Номер: "УПД-2026-0412",
        Дата: "30.11.2026",
        Сумма: "148500.00",
        Валюта: "RUB",
        Примечание: "Арендная плата и эксплуатационные услуги за ноябрь 2026 года",
        Состояние: { Код: "7", Название: "Выполнение завершено успешно" },
        Контрагент: {
          СвЮЛ: { ИНН: "5401990001", КПП: "540101001", Название: "ООО «Демо-Ритейл»" },
        },
        СсылкаДляНашаОрганизация: "https://online.sbis.ru/doc/mock-sbis-upd-001",
        СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-upd-001.pdf",
        Вложение: [
          {
            Идентификатор: "mock-att-upd-001-pdf",
            Название: "УПД-2026-0412 (печатная форма).pdf",
            Тип: "ПечатнаяФорма",
            СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-upd-001.pdf",
            Файл: { Имя: "УПД-2026-0412.pdf", Ссылка: "mock://sbis/pdf/mock-sbis-upd-001.pdf" },
          },
        ],
        Событие: [{ Идентификатор: "mock-evt-0001", ДатаВремя: "30.11.2026 16.40.00", Название: "Подписан контрагентом" }],
      },
      pdfInput: {
        title: "УПД",
        docNumber: "УПД-2026-0412",
        docDate: "30.11.2026",
        directionLabel: "ИСХОДЯЩИЙ",
        statusLabel: "ПОДПИСАН",
        counterpartyName: "ООО «ДЕМО-РИТЕЙЛ»",
        counterpartyInn: "5401990001",
        counterpartyKpp: "540101001",
        totalAmount: "148 500,00",
        note: "АРЕНДНАЯ ПЛАТА И ЭКСПЛУАТАЦИОННЫЕ УСЛУГИ ЗА НОЯБРЬ 2026",
        signed: true,
      },
    },
    {
      eventId: "mock-evt-0002",
      doc: {
        Идентификатор: "mock-sbis-act-002",
        Тип: "АктИсх",
        Подтип: "Акт",
        Направление: "Исходящий",
        Номер: "АКТ-2026-1187",
        Дата: "01.12.2026",
        Сумма: "62450.50",
        Валюта: "RUB",
        Примечание: "Акт возмещения коммунальных ресурсов за ноябрь 2026",
        Состояние: { Код: "3", Название: "Отправлен" },
        Контрагент: {
          СвЮЛ: { ИНН: "5401990001", КПП: "540101001", Название: "ООО «Демо-Ритейл»" },
        },
        СсылкаДляНашаОрганизация: "https://online.sbis.ru/doc/mock-sbis-act-002",
        СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-act-002.pdf",
        Вложение: [
          {
            Идентификатор: "mock-att-act-002-pdf",
            Название: "Акт-2026-1187 (печатная форма).pdf",
            Тип: "ПечатнаяФорма",
            СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-act-002.pdf",
            Файл: { Имя: "Акт-2026-1187.pdf", Ссылка: "mock://sbis/pdf/mock-sbis-act-002.pdf" },
          },
        ],
        Событие: [{ Идентификатор: "mock-evt-0002", ДатаВремя: "01.12.2026 11.20.00", Название: "Отправлен контрагенту" }],
      },
      pdfInput: {
        title: "АКТ ОКАЗАННЫХ УСЛУГ",
        docNumber: "АКТ-2026-1187",
        docDate: "01.12.2026",
        directionLabel: "ИСХОДЯЩИЙ",
        statusLabel: "ОТПРАВЛЕН",
        counterpartyName: "ООО «ДЕМО-РИТЕЙЛ»",
        counterpartyInn: "5401990001",
        counterpartyKpp: "540101001",
        totalAmount: "62 450,50",
        note: "ВОЗМЕЩЕНИЕ КОММУНАЛЬНЫХ РЕСУРСОВ ЗА НОЯБРЬ 2026",
        signed: false,
      },
    },
    {
      eventId: "mock-evt-0003",
      doc: {
        Идентификатор: "mock-sbis-inv-003",
        Тип: "СчетИсх",
        Подтип: "Счет",
        Направление: "Исходящий",
        Номер: "СЧ-2026-0905",
        Дата: "05.12.2026",
        Сумма: "35200.00",
        Валюта: "RUB",
        Примечание: "Счёт на оплату аренды склада за декабрь 2026",
        Состояние: { Код: "4", Название: "Доставлен" },
        Контрагент: {
          СвФЛ: { ИНН: "540299000211", Фамилия: "Демонстрационный", Имя: "Дмитрий" },
          Название: "ИП Демонстрационный",
        },
        СсылкаДляНашаОрганизация: "https://online.sbis.ru/doc/mock-sbis-inv-003",
        СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-inv-003.pdf",
        Вложение: [
          {
            Идентификатор: "mock-att-inv-003-pdf",
            Название: "Счет-2026-0905 (печатная форма).pdf",
            Тип: "ПечатнаяФорма",
            СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-inv-003.pdf",
            Файл: { Имя: "Счет-2026-0905.pdf", Ссылка: "mock://sbis/pdf/mock-sbis-inv-003.pdf" },
          },
        ],
        Событие: [{ Идентификатор: "mock-evt-0003", ДатаВремя: "05.12.2026 09.15.00", Название: "Доставлен получателю" }],
      },
      pdfInput: {
        title: "СЧЁТ НА ОПЛАТУ",
        docNumber: "СЧ-2026-0905",
        docDate: "05.12.2026",
        directionLabel: "ИСХОДЯЩИЙ",
        statusLabel: "ДОСТАВЛЕН",
        counterpartyName: "ИП ДЕМОНСТРАЦИОННЫЙ",
        counterpartyInn: "540299000211",
        totalAmount: "35 200,00",
        note: "ОПЛАТА АРЕНДЫ ПОМЕЩЕНИЯ 202 ЗА ДЕКАБРЬ 2026",
        signed: false,
      },
    },
    {
      eventId: "mock-evt-0004",
      doc: {
        Идентификатор: "mock-sbis-ctr-004",
        Тип: "ДоговорВх",
        Подтип: "Договор",
        Направление: "Входящий",
        Номер: "ДА-2026-019",
        Дата: "15.10.2026",
        Сумма: "240000.00",
        Валюта: "RUB",
        Примечание: "Дополнительное соглашение об индексации ставки аренды",
        Состояние: { Код: "9", Название: "Выполнение завершено с проблемами (уточнение)" },
        Контрагент: {
          СвЮЛ: { ИНН: "5401990001", КПП: "540101001", Название: "ООО «Демо-Ритейл»" },
        },
        СсылкаДляНашаОрганизация: "https://online.sbis.ru/doc/mock-sbis-ctr-004",
        СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-ctr-004.pdf",
        Вложение: [
          {
            Идентификатор: "mock-att-ctr-004-pdf",
            Название: "Договор-ДА-2026-019.pdf",
            Тип: "ПечатнаяФорма",
            СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-ctr-004.pdf",
            Файл: { Имя: "Договор-ДА-2026-019.pdf", Ссылка: "mock://sbis/pdf/mock-sbis-ctr-004.pdf" },
          },
        ],
        Событие: [{ Идентификатор: "mock-evt-0004", ДатаВремя: "16.10.2026 14.05.00", Название: "Запрошено уточнение" }],
      },
      pdfInput: {
        title: "ДОГОВОР АРЕНДЫ",
        docNumber: "ДА-2026-019",
        docDate: "15.10.2026",
        directionLabel: "ВХОДЯЩИЙ",
        statusLabel: "ТРЕБУЕТСЯ УТОЧНЕНИЕ",
        counterpartyName: "ООО «ДЕМО-РИТЕЙЛ»",
        counterpartyInn: "5401990001",
        counterpartyKpp: "540101001",
        totalAmount: "240 000,00",
        note: "ДОПСОГЛАШЕНИЕ ОБ УСЛОВИЯХ АРЕНДЫ НА 2026 ГОД",
        signed: false,
      },
    },
    {
      eventId: "mock-evt-0005",
      doc: {
        Идентификатор: "mock-sbis-upd-005",
        Тип: "ДокОтгрВх",
        Подтип: "УПД",
        Направление: "Входящий",
        Номер: "774/Э",
        Дата: "28.11.2026",
        Сумма: "19480.75",
        Валюта: "RUB",
        Примечание: "Поставка электроэнергии по общедомовым приборам учёта",
        Состояние: { Код: "7", Название: "Выполнение завершено успешно" },
        Контрагент: {
          СвЮЛ: { ИНН: "5407990004", КПП: "540701001", Название: "АО «Сибирская Энергосеть»" },
        },
        СсылкаДляНашаОрганизация: "https://online.sbis.ru/doc/mock-sbis-upd-005",
        СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-upd-005.pdf",
        Вложение: [
          {
            Идентификатор: "mock-att-upd-005-pdf",
            Название: "УПД-774-Э.pdf",
            Тип: "ПечатнаяФорма",
            СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-upd-005.pdf",
            Файл: { Имя: "УПД-774-Э.pdf", Ссылка: "mock://sbis/pdf/mock-sbis-upd-005.pdf" },
          },
        ],
        Событие: [{ Идентификатор: "mock-evt-0005", ДатаВремя: "29.11.2026 10.12.00", Название: "Подписан" }],
      },
      pdfInput: {
        title: "ВХОДЯЩИЙ УПД",
        docNumber: "774/Э",
        docDate: "28.11.2026",
        directionLabel: "ВХОДЯЩИЙ",
        statusLabel: "ПОДПИСАН",
        counterpartyName: "АО «СИБИРСКАЯ ЭНЕРГОСЕТЬ»",
        counterpartyInn: "5407990004",
        counterpartyKpp: "540701001",
        totalAmount: "19 480,75",
        note: "ЭЛЕКТРОЭНЕРГИЯ ПО ОБЩЕДОМОВЫМ ПРИБОРАМ УЧЁТА",
        signed: true,
      },
    },
    {
      eventId: "mock-evt-0006",
      doc: {
        Идентификатор: "mock-sbis-cor-006",
        Тип: "КоррИсх",
        Подтип: "Корректировка",
        Направление: "Исходящий",
        Номер: "КСФ-2026-014",
        Дата: "10.12.2026",
        Сумма: "12300.00",
        Валюта: "RUB",
        Примечание: "Корректировка начислений по водоснабжению — черновик для подписания КЭП",
        Состояние: { Код: "0", Название: "Документ редактируется" },
        Контрагент: {
          СвЮЛ: { ИНН: "5406990003", КПП: "540601001", Название: "ООО «Вектор-Сервис»" },
        },
        СсылкаДляНашаОрганизация: "https://online.sbis.ru/doc/mock-sbis-cor-006",
        СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-cor-006.pdf",
        Вложение: [
          {
            Идентификатор: "mock-att-cor-006-pdf",
            Название: "Корректировка-КСФ-2026-014.pdf",
            Тип: "ПечатнаяФорма",
            СсылкаНаPDF: "mock://sbis/pdf/mock-sbis-cor-006.pdf",
            Файл: { Имя: "Корректировка-КСФ-2026-014.pdf", Ссылка: "mock://sbis/pdf/mock-sbis-cor-006.pdf" },
          },
        ],
        Событие: [{ Идентификатор: "mock-evt-0006", ДатаВремя: "10.12.2026 15.00.00", Название: "Создан черновик" }],
      },
      pdfInput: {
        title: "КОРРЕКТИРОВКА",
        docNumber: "КСФ-2026-014",
        docDate: "10.12.2026",
        directionLabel: "ИСХОДЯЩИЙ",
        statusLabel: "ЧЕРНОВИК",
        counterpartyName: "ООО «ВЕКТОР-СЕРВИС»",
        counterpartyInn: "5406990003",
        counterpartyKpp: "540601001",
        totalAmount: "12 300,00",
        note: "КОРРЕКТИРОВКА НАЧИСЛЕНИЙ ПО ВОДОСНАБЖЕНИЮ",
        signed: false,
      },
    },
  ]
}

/**
 * Детерминированный тестовый клиент СБИС (`SBIS_API_MODE=mock`).
 * Не выполняет сетевых вызовов, выдаёт 6 реалистичных пакетов в разных статусах
 * и формирует локальные печатные PDF-формы для CI, unit-тестов и демонстрации.
 */
export class MockSbisClient implements SbisClient {
  readonly mode = "mock" as const
  private readonly packages: MockPackageSeed[]
  private readonly files = new Map<string, SbisDownloadedFile>()
  private draftCounter = 1

  constructor(customPackages?: MockPackageSeed[]) {
    this.packages = customPackages ? [...customPackages] : buildInitialPackages()
    for (const pkg of this.packages) {
      const pdfUrl = pkg.doc.СсылкаНаPDF
      if (pdfUrl) {
        const bytes = createMockSbisPdf(pkg.pdfInput)
        const fileName = pkg.doc.Вложение?.[0]?.Файл?.Имя ?? `${pkg.doc.Идентификатор}.pdf`
        this.files.set(pdfUrl, { bytes, mimeType: "application/pdf", fileName })
      }
    }
  }

  async testConnection(): Promise<SbisConnectionCheckResult> {
    return {
      ok: true,
      mode: "mock",
      latencyMs: 12,
      message: "Тестовый режим СБИС активен: локальный эмулятор API работает штатно.",
    }
  }

  async listChanges(params: SbisListChangesParams = {}): Promise<SbisChangesResult> {
    const pageSize = Math.max(1, params.pageSize ?? 50)
    let startIndex = 0
    if (params.lastEventId) {
      const foundIndex = this.packages.findIndex((pkg) => pkg.eventId === params.lastEventId)
      startIndex = foundIndex === -1 ? 0 : foundIndex + 1
    }
    const slice = this.packages.slice(startIndex, startIndex + pageSize)
    const hasMore = startIndex + slice.length < this.packages.length
    return {
      Документ: slice.map((pkg) => pkg.doc),
      Навигация: {
        ЕстьЕще: hasMore,
        РазмерСтраницы: String(pageSize),
      },
    }
  }

  async listDocuments(params: SbisListDocumentsParams): Promise<SbisDocumentsListResult> {
    const pageSize = Math.max(1, params.pageSize ?? 50)
    const page = Math.max(0, params.page ?? 0)
    const filtered = params.docType
      ? this.packages.filter((pkg) => pkg.doc.Тип === params.docType)
      : this.packages
    const start = page * pageSize
    const slice = filtered.slice(start, start + pageSize)
    return {
      Документ: slice.map((pkg) => pkg.doc),
      Навигация: {
        ЕстьЕще: start + slice.length < filtered.length,
        РазмерСтраницы: String(pageSize),
        Страница: String(page),
      },
    }
  }

  async readDocument(externalId: string): Promise<SbisDocument> {
    const found = this.packages.find((pkg) => pkg.doc.Идентификатор === externalId)
    if (!found) {
      throw new Error(`Тестовый документ СБИС не найден: ${externalId}`)
    }
    return found.doc
  }

  async writeDocument(input: SbisWriteDocumentInput): Promise<SbisDocument> {
    const seq = this.draftCounter++
    const suffix = randomUUID().slice(0, 8)
    const externalId = `mock-sbis-draft-${String(seq).padStart(3, "0")}-${suffix}`
    const eventId = `mock-evt-draft-${String(seq).padStart(4, "0")}-${suffix}`
    const sbisDate = /^\d{4}-\d{2}-\d{2}$/.test(input.docDate)
      ? `${input.docDate.slice(8, 10)}.${input.docDate.slice(5, 7)}.${input.docDate.slice(0, 4)}`
      : input.docDate
    const typeLabel = EDO_DOC_TYPE_LABELS[input.docType] ?? "Документ"
    const pdfUrl = `mock://sbis/pdf/${externalId}.pdf`

    const pdfBytes = createMockSbisPdf({
      title: typeLabel,
      docNumber: input.docNumber,
      docDate: sbisDate,
      directionLabel: "ИСХОДЯЩИЙ",
      statusLabel: "ЧЕРНОВИК (КЭП В СБИС)",
      counterpartyName: input.counterpartyName,
      counterpartyInn: input.counterpartyInn,
      counterpartyKpp: input.counterpartyKpp,
      totalAmount: input.totalAmount ?? null,
      note: input.note ?? "ЧЕРНОВИК ПОДГОТОВЛЕН В ЛК ООО «УК ЭТРО»",
      signed: false,
    })
    this.files.set(pdfUrl, {
      bytes: pdfBytes,
      mimeType: "application/pdf",
      fileName: `${typeLabel}-${input.docNumber}.pdf`,
    })

    const attachmentEntries = input.attachments.map((att, idx) => {
      const attUrl = `mock://sbis/att/${externalId}-${idx + 1}`
      this.files.set(attUrl, {
        bytes: Buffer.from(att.contentBase64, "base64"),
        mimeType: att.mimeType || "application/octet-stream",
        fileName: att.fileName,
      })
      return {
        Идентификатор: `${externalId}-att-${idx + 1}`,
        Название: att.fileName,
        Тип: att.mimeType === "application/pdf" ? "ПечатнаяФорма" : "Вложение",
        Файл: { Имя: att.fileName, Ссылка: attUrl },
      }
    })

    if (attachmentEntries.length === 0) {
      attachmentEntries.push({
        Идентификатор: `${externalId}-print-pdf`,
        Название: `${typeLabel}-${input.docNumber} (печатная форма).pdf`,
        Тип: "ПечатнаяФорма",
        Файл: { Имя: `${typeLabel}-${input.docNumber}.pdf`, Ссылка: pdfUrl },
      })
    }

    const doc: SbisDocument = {
      Идентификатор: externalId,
      Тип: input.docType === "INVOICE" ? "СчетИсх" : input.docType === "CONTRACT" ? "ДоговорИсх" : input.docType === "CORRECTION" ? "КоррИсх" : "ДокОтгрИсх",
      Подтип: typeLabel,
      Направление: "Исходящий",
      Номер: input.docNumber,
      Дата: sbisDate,
      Сумма: input.totalAmount ?? undefined,
      Валюта: "RUB",
      Примечание: input.note ?? undefined,
      Состояние: { Код: "0", Название: "Документ редактируется" },
      Контрагент:
        input.counterpartyInn.length === 12
          ? { СвФЛ: { ИНН: input.counterpartyInn }, Название: input.counterpartyName }
          : {
              СвЮЛ: {
                ИНН: input.counterpartyInn,
                КПП: input.counterpartyKpp ?? undefined,
                Название: input.counterpartyName,
              },
            },
      СсылкаДляНашаОрганизация: `https://online.sbis.ru/doc/${externalId}`,
      СсылкаНаPDF: pdfUrl,
      Вложение: attachmentEntries,
      Событие: [{ Идентификатор: eventId, ДатаВремя: `${sbisDate} 12.00.00`, Название: "Создан черновик" }],
    }

    this.packages.push({
      eventId,
      doc,
      pdfInput: {
        title: typeLabel,
        docNumber: input.docNumber,
        docDate: sbisDate,
        directionLabel: "ИСХОДЯЩИЙ",
        statusLabel: "ЧЕРНОВИК",
        counterpartyName: input.counterpartyName,
        counterpartyInn: input.counterpartyInn,
        counterpartyKpp: input.counterpartyKpp,
        totalAmount: input.totalAmount ?? null,
        note: input.note ?? null,
        signed: false,
      },
    })

    return doc
  }

  async downloadFile(url: string): Promise<SbisDownloadedFile> {
    const file = this.files.get(url)
    if (!file) {
      throw new Error(`Тестовый файл СБИС не найден: ${url}`)
    }
    return {
      bytes: Buffer.from(file.bytes),
      mimeType: file.mimeType,
      fileName: file.fileName,
    }
  }
}
