"""Форма реестра источников и пакетов выгрузки (ТЗ №2, п. 3.8.2).

Генерирует registry-form.xlsx. Запуск:
    python3 build_registry_form.py <путь к выходному .xlsx>

Структура листов и заголовков зафиксирована в docs/MIGRATION-REGISTRY.md:
загрузчик scripts/migrate/* читает лист «Пакеты» по заголовкам строки 4.
Жёлтый цвет не используем (ТЗ п. 2.1).
"""

import sys

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.workbook.defined_name import DefinedName
from openpyxl.worksheet.datavalidation import DataValidation

FONT = "Arial"
HEADER_ROW = 4
EXAMPLE_ROW = 5
FIRST_DATA_ROW = 6
LAST_DATA_ROW = 300  # проверки и формулы действуют до этой строки

F_BASE = Font(name=FONT, size=10)
F_TITLE = Font(name=FONT, size=14, bold=True)
F_SUB = Font(name=FONT, size=10, color="595959")
F_HEAD = Font(name=FONT, size=10, bold=True, color="FFFFFF")
F_EXAMPLE = Font(name=FONT, size=10, italic=True, color="7F7F7F")
F_BOLD = Font(name=FONT, size=10, bold=True)
F_SECTION = Font(name=FONT, size=11, bold=True, color="1F4E79")

FILL_HEAD_CUSTOMER = PatternFill("solid", fgColor="1F4E79")
FILL_HEAD_EXECUTOR = PatternFill("solid", fgColor="595959")
FILL_INPUT = PatternFill("solid", fgColor="DDEBF7")
FILL_EXECUTOR = PatternFill("solid", fgColor="EDEDED")
FILL_EXAMPLE = PatternFill("solid", fgColor="F2F2F2")

THIN = Side(style="thin", color="BFBFBF")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)
WRAP_TOP = Alignment(wrap_text=True, vertical="top")
HEAD_ALIGN = Alignment(wrap_text=True, vertical="center", horizontal="center")

DATE_FMT = "DD.MM.YYYY"

LISTS = {
    "СписокТипИсточника": [
        "База 1С",
        "Таблицы помещений",
        "Фотобанк",
        "Архив документов",
        "Архив почты Exchange",
        "Иное",
    ],
    "СписокВидДанных": [
        "Контрагенты",
        "Контактные лица",
        "Здания",
        "Помещения",
        "Договоры",
        "Дополнительные соглашения",
        "Документы (файлы)",
        "Фотографии",
        "Переписка",
        "Иное",
    ],
    "СписокФормат": [
        "XLSX",
        "XML EnterpriseData",
        "XML (другой)",
        "CSV",
        "PDF",
        "DOCX",
        "JPG или PNG",
        "EML или MSG",
        "PST",
        "Иное",
    ],
    "СписокКодировка": ["UTF-8", "Windows-1251", "Не применимо"],
    "СписокСпособПередачи": [
        "Каталог обмена коннектора",
        "Иной согласованный канал",
    ],
    "СписокДаНет": ["Да", "Нет"],
    "СписокРольПоля": ["Ключ записи", "Ссылка на другой пакет", "Нет"],
    "СписокСтатусПриёма": [
        "Ожидается",
        "Получен",
        "Принят",
        "Ошибка формата",
        "Пробная загрузка",
        "Итоговая загрузка",
    ],
}


# Раскрывающиеся списки по уже заведённым номерам: растут вместе с таблицей
DYNAMIC_LISTS = {
    "СписокИсточниковРеестра": "OFFSET('Источники'!$A${first},0,0,MAX(1,COUNTA('Источники'!$A${first}:$A${last})),1)",
    "СписокПакетовРеестра": "OFFSET('Пакеты'!$A${first},0,0,MAX(1,COUNTA('Пакеты'!$A${first}:$A${last})),1)",
}


def style_range(ws, row, first_col, last_col, *, font=None, fill=None, border=True, align=None, number_format=None):
    for col in range(first_col, last_col + 1):
        cell = ws.cell(row=row, column=col)
        if font is not None:
            cell.font = font
        if fill is not None:
            cell.fill = fill
        if border:
            cell.border = BORDER
        if align is not None:
            cell.alignment = align
        if number_format is not None:
            cell.number_format = number_format


def add_list_validation(ws, list_name, col_letter, *, allow_blank=True, strict=True):
    dv = DataValidation(
        type="list",
        formula1=list_name,
        allow_blank=allow_blank,
        showErrorMessage=True,
        errorStyle="stop" if strict else "warning",
        errorTitle="Значение из списка",
        error=(
            "Выберите значение из раскрывающегося списка."
            if strict
            else "Такого номера ещё нет в реестре. Проверьте номер или сначала добавьте строку на соответствующий лист."
        ),
    )
    ws.add_data_validation(dv)
    dv.add(f"{col_letter}{EXAMPLE_ROW}:{col_letter}{LAST_DATA_ROW}")


def add_number_validation(ws, col_letter, *, decimal=False):
    dv = DataValidation(
        type="decimal" if decimal else "whole",
        operator="greaterThanOrEqual",
        formula1="0",
        allow_blank=True,
        showErrorMessage=True,
        errorTitle="Число",
        error="Введите неотрицательное число.",
    )
    ws.add_data_validation(dv)
    dv.add(f"{col_letter}{EXAMPLE_ROW}:{col_letter}{LAST_DATA_ROW}")


def add_date_validation(ws, col_letter):
    dv = DataValidation(
        type="date",
        operator="greaterThan",
        formula1="DATE(1990,1,1)",
        allow_blank=True,
        showErrorMessage=True,
        errorTitle="Дата",
        error="Введите дату в формате ДД.ММ.ГГГГ.",
    )
    ws.add_data_validation(dv)
    dv.add(f"{col_letter}{EXAMPLE_ROW}:{col_letter}{LAST_DATA_ROW}")


def fit_to_width(ws, *, landscape=True):
    ws.page_setup.orientation = "landscape" if landscape else "portrait"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True


def build_table_sheet(ws, title, subtitle, columns, example, prefill_rows=()):
    """columns: list of dicts {header, width, who: 'customer'|'executor'|'formula', kind, list, note}."""
    ws["A1"] = title
    ws["A1"].font = F_TITLE
    ws["A2"] = subtitle
    ws["A2"].font = F_SUB
    ws.row_dimensions[HEADER_ROW].height = 48

    for idx, col in enumerate(columns, start=1):
        letter = get_column_letter(idx)
        ws.column_dimensions[letter].width = col["width"]
        head = ws.cell(row=HEADER_ROW, column=idx, value=col["header"])
        head.font = F_HEAD
        head.fill = FILL_HEAD_CUSTOMER if col["who"] == "customer" else FILL_HEAD_EXECUTOR
        head.alignment = HEAD_ALIGN
        head.border = BORDER
        if col.get("note"):
            head.comment = Comment(col["note"], "Исполнитель", width=280, height=110)

        kind = col.get("kind")
        if col["who"] == "formula":
            continue
        if col.get("list"):
            add_list_validation(ws, col["list"], letter, strict=col.get("strict", True))
        elif kind == "int":
            add_number_validation(ws, letter)
        elif kind == "decimal":
            add_number_validation(ws, letter, decimal=True)
        elif kind == "date":
            add_date_validation(ws, letter)

    def number_format(col):
        return {"date": DATE_FMT, "int": "#,##0", "decimal": "#,##0.0"}.get(col.get("kind"), "@" if col.get("kind") == "text" else "General")

    # Строка-образец
    for idx, col in enumerate(columns, start=1):
        value = example[idx - 1]
        cell = ws.cell(row=EXAMPLE_ROW, column=idx, value=value)
        cell.font = F_EXAMPLE
        cell.fill = FILL_EXAMPLE
        cell.border = BORDER
        cell.alignment = WRAP_TOP
        cell.number_format = number_format(col)

    # Строки для заполнения
    for row in range(FIRST_DATA_ROW, LAST_DATA_ROW + 1):
        prefill = prefill_rows[row - FIRST_DATA_ROW] if row - FIRST_DATA_ROW < len(prefill_rows) else None
        for idx, col in enumerate(columns, start=1):
            cell = ws.cell(row=row, column=idx)
            if col["who"] == "formula":
                cell.value = col["formula"].format(r=row)
                cell.fill = FILL_EXECUTOR
            elif col["who"] == "executor":
                cell.fill = FILL_EXECUTOR
            else:
                cell.fill = FILL_INPUT
            if prefill is not None and idx - 1 < len(prefill) and prefill[idx - 1] is not None:
                cell.value = prefill[idx - 1]
            cell.font = F_BASE
            cell.border = BORDER
            cell.alignment = WRAP_TOP
            cell.number_format = number_format(col)

    ws.freeze_panes = ws.cell(row=EXAMPLE_ROW, column=2)
    last_letter = get_column_letter(len(columns))
    ws.auto_filter.ref = f"A{HEADER_ROW}:{last_letter}{LAST_DATA_ROW}"
    fit_to_width(ws)
    ws.print_title_rows = f"{HEADER_ROW}:{HEADER_ROW}"


def build_instructions(ws):
    ws.column_dimensions["A"].width = 4
    ws.column_dimensions["B"].width = 100
    rows = [
        ("title", "Реестр источников и пакетов для переноса данных"),
        ("sub", "ТЗ № 2, п. 3.8.2 · заполняет Заказчик: бухгалтерия, ответственный за 1С, аренда, ИТ-служба · форма версии 1 от 06.10.2026"),
        ("blank", ""),
        ("section", "Зачем нужен реестр"),
        ("text", "Реестр фиксирует весь передаваемый массив: что передаётся, из какого источника, за какой период, в каком формате и объёме. По нему Исполнитель готовит загрузку, а после пробной загрузки сверяет количество прочитанных записей с заявленным (п. 3.8.3–3.8.4). Реестр не ограничивает объём данных."),
        ("blank", ""),
        ("section", "Как заполнять"),
        ("bullet", "Лист «Источники»: по строке на каждую базу или хранилище. Строки S1–S6 уже заведены, допишите сведения и добавьте недостающие источники."),
        ("bullet", "Лист «Пакеты»: по строке на каждый файл или набор однотипных файлов одного вида данных за один период. Повторная выгрузка после исправлений — новая строка с новым номером пакета."),
        ("bullet", "Лист «Поля пакетов»: по строке на каждую колонку табличной выгрузки. Можно не заполнять, если колонки называются так же, как в листе «Состав полей»."),
        ("bullet", "Лист «Состав полей» — справка: какие поля нужны платформе и зачем."),
        ("bullet", "Заполненный файл верните руководителю проекта со стороны Исполнителя. Сами выгрузки в этот файл не вкладывайте."),
        ("blank", ""),
        ("section", "Обозначения"),
        ("legend-input", "Голубые ячейки заполняет Заказчик."),
        ("legend-executor", "Серые ячейки заполняет Исполнитель при приёме и загрузке; колонка «Расхождение» считается сама."),
        ("legend-example", "Первая строка каждой таблицы (серый курсив, «ПРИМЕР») — образец заполнения, её не нужно удалять."),
        ("blank", ""),
        ("section", "Требования к выгрузкам"),
        ("bullet", "Таблицы: XLSX с заголовками колонок в первой строке, без объединённых ячеек и итоговых строк; или XML в формате EnterpriseData; CSV — только в кодировке UTF-8 с разделителем «;»."),
        ("bullet", "У каждой записи — устойчивый идентификатор из 1С (Ссылка, GUID) или код. Ссылки между пакетами — по этим идентификаторам; у контрагентов дополнительно ИНН и КПП."),
        ("bullet", "Если один и тот же контрагент, помещение или договор есть в обеих базах 1С, укажите в листе «Источники», какая база главная для каждого вида данных. Неоднозначные совпадения не объединяются автоматически, их перечень придёт вам на решение (п. 3.8.3)."),
        ("bullet", "Даты — в формате ДД.ММ.ГГГГ, суммы и площади — числом, без текста в ячейке."),
        ("bullet", "Документы и фотографии передаются папками, без архивов: архивы не проходят автоматическую проверку (п. 3.6.8). К ним прилагается таблица-опись: имя файла и к какому договору, контрагенту или помещению он относится."),
        ("bullet", "Укажите точное количество записей и файлов: по нему сверяется полнота загрузки, а нераспознанные и повреждённые файлы не считаются перенесёнными (п. 3.8.3)."),
        ("bullet", "Выгрузки с персональными данными передаются только через каталог обмена коннектора или другой согласованный защищённый канал, не по электронной почте."),
        ("blank", ""),
        ("section", "Сроки"),
        ("bullet", "Заполненный реестр (листы «Источники» и «Пакеты» хотя бы с ожидаемыми объёмами) — до 10.10.2026."),
        ("bullet", "Выгрузки для пробной загрузки — до 30.10.2026, чтобы отчёт сверки был готов к 06.11.2026. Итоговый срез данных согласуем после сверки пробной загрузки."),
    ]
    row = 1
    for kind, text in rows:
        cell = ws.cell(row=row, column=2 if kind not in ("title", "sub") else 1, value=text if text else None)
        if kind == "title":
            cell.font = F_TITLE
        elif kind == "sub":
            cell.font = F_SUB
        elif kind == "section":
            cell.font = F_SECTION
        elif kind == "bullet":
            cell.value = "•  " + text
            cell.font = F_BASE
            cell.alignment = Alignment(wrap_text=True, vertical="top")
        elif kind == "text":
            cell.font = F_BASE
            cell.alignment = Alignment(wrap_text=True, vertical="top")
        elif kind.startswith("legend-"):
            swatch = ws.cell(row=row, column=1)
            swatch.fill = {"legend-input": FILL_INPUT, "legend-executor": FILL_EXECUTOR, "legend-example": FILL_EXAMPLE}[kind]
            swatch.border = BORDER
            cell.font = F_EXAMPLE if kind == "legend-example" else F_BASE
        row += 1
    ws.sheet_view.showGridLines = False
    fit_to_width(ws, landscape=False)


def build_lists(wb):
    ws = wb.create_sheet("Справочники")
    ws["A1"] = "Значения раскрывающихся списков. Не меняйте этот лист: на нём держатся проверки в таблицах."
    ws["A1"].font = F_SUB
    for col_idx, (name, values) in enumerate(LISTS.items(), start=1):
        letter = get_column_letter(col_idx)
        ws.column_dimensions[letter].width = 28
        head = ws.cell(row=3, column=col_idx, value=name)
        head.font = F_BOLD
        for i, value in enumerate(values, start=4):
            ws.cell(row=i, column=col_idx, value=value).font = F_BASE
        ref = f"'Справочники'!${letter}$4:${letter}${3 + len(values)}"
        wb.defined_names[name] = DefinedName(name, attr_text=ref)
    for name, template in DYNAMIC_LISTS.items():
        ref = template.replace("{first}", str(FIRST_DATA_ROW)).replace("{last}", str(LAST_DATA_ROW))
        wb.defined_names[name] = DefinedName(name, attr_text=ref)
    fit_to_width(ws)
    return ws


def build_fields_reference(ws):
    ws["A1"] = "Состав полей, которые нужны платформе"
    ws["A1"].font = F_TITLE
    ws["A2"] = "Справка для подготовки выгрузок. «Обязательно» — без поля запись не загрузится; «Желательно» — без поля загрузка пройдёт, но часть функций будет недоступна."
    ws["A2"].font = F_SUB
    ws["A2"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells("A2:D2")
    ws.row_dimensions[2].height = 28
    headers = ["Вид данных", "Поле", "Обязательность", "Зачем нужно на платформе"]
    widths = [26, 44, 16, 78]
    for idx, (h, w) in enumerate(zip(headers, widths), start=1):
        ws.column_dimensions[get_column_letter(idx)].width = w
        c = ws.cell(row=HEADER_ROW, column=idx, value=h)
        c.font = F_HEAD
        c.fill = FILL_HEAD_CUSTOMER
        c.alignment = HEAD_ALIGN
        c.border = BORDER
    ws.row_dimensions[HEADER_ROW].height = 30
    data = [
        ("Контрагенты", "Ссылка (GUID) или код в 1С", "Обязательно", "Повторная загрузка обновляет запись, а не создаёт дубль (п. 3.8.3)"),
        ("Контрагенты", "Наименование краткое и полное", "Обязательно", "Карточка контрагента"),
        ("Контрагенты", "Вид: юрлицо, ИП, физлицо", "Обязательно", "Правила сопоставления двух баз"),
        ("Контрагенты", "ИНН", "Обязательно", "Сопоставление двух баз 1С и переписки (п. 3.6.3, 3.8.3)"),
        ("Контрагенты", "КПП", "Обязательно", "Различение филиалов одного юрлица"),
        ("Контрагенты", "ОГРН или ОГРНИП", "Желательно", "Проверка неоднозначных совпадений"),
        ("Контрагенты", "Юридический и почтовый адреса", "Желательно", "Карточка контрагента"),
        ("Контрагенты", "Телефоны и e-mail организации", "Желательно", "Подтверждённые контакты для сопоставления писем (п. 3.6.3)"),
        ("Контрагенты", "Пометка удаления или признак архива", "Желательно", "Не переносить удалённые записи как действующие"),
        ("Контактные лица", "Ссылка на контрагента (GUID или ИНН и КПП)", "Обязательно", "Привязка контакта к организации"),
        ("Контактные лица", "ФИО, должность", "Обязательно", "Карточка контрагента"),
        ("Контактные лица", "E-mail и телефон", "Желательно", "Подтверждённые контакты для сопоставления писем (п. 3.6.3)"),
        ("Здания", "Код или наименование здания, адрес", "Обязательно", "Привязка помещений"),
        ("Помещения", "Ссылка (GUID) или код помещения", "Обязательно", "Повторная загрузка без дублей"),
        ("Помещения", "Здание, этаж, номер помещения", "Обязательно", "Карточка помещения и сопоставление с фотобанком (п. 3.7.4)"),
        ("Помещения", "Площадь, м²", "Обязательно", "Каталог и начисления"),
        ("Помещения", "Назначение (офис, склад, производство и т. п.)", "Желательно", "Фильтры каталога"),
        ("Помещения", "Признак занятости и плановая дата освобождения", "Желательно", "Доступность помещений (п. 3.7.1)"),
        ("Договоры", "Ссылка (GUID) договора", "Обязательно", "Повторная загрузка без дублей"),
        ("Договоры", "Номер и дата договора", "Обязательно", "Карточка договора; номера в двух базах могут совпадать"),
        ("Договоры", "Организация-арендодатель (юрлицо из базы)", "Обязательно", "Различение договоров двух баз"),
        ("Договоры", "Контрагент (GUID или ИНН и КПП)", "Обязательно", "Привязка к контрагенту"),
        ("Договоры", "Вид договора (аренда, услуги, иное)", "Обязательно", "Какие договоры показывать арендатору"),
        ("Договоры", "Помещения по договору (коды или GUID)", "Обязательно", "Доступ арендатора к своим помещениям (п. 2.3)"),
        ("Договоры", "Дата начала, дата окончания, дата расторжения", "Обязательно", "Статус аренды и доступ арендатора"),
        ("Договоры", "Сумма или ставка в месяц, валюта", "Желательно", "Карточка договора"),
        ("Договоры", "Статус: действует, завершён, расторгнут", "Обязательно", "Статус аренды"),
        ("Дополнительные соглашения", "Ссылка (GUID), номер и дата", "Обязательно", "Повторная загрузка без дублей"),
        ("Дополнительные соглашения", "Договор (GUID)", "Обязательно", "Привязка к договору"),
        ("Дополнительные соглашения", "Суть изменения, новые сроки или сумма", "Желательно", "Карточка договора"),
        ("Документы (файлы)", "Имя файла", "Обязательно", "Сверка описи с файлами"),
        ("Документы (файлы)", "Вид документа, номер и дата", "Обязательно", "Карточка документа"),
        ("Документы (файлы)", "К чему относится: договор, ДС или контрагент (GUID или номер)", "Обязательно", "Привязка документа; без неё документ не считается перенесённым"),
        ("Фотографии", "Имя файла или папки", "Обязательно", "Сверка описи с файлами"),
        ("Фотографии", "Помещение: код или здание, этаж и номер", "Обязательно", "Привязка фото; несопоставленные попадут в отдельный список (п. 3.7.4)"),
        ("Фотографии", "Порядок показа или главное фото", "Желательно", "Карточка помещения в каталоге"),
        ("Переписка", "Период, ящики и папки архива", "Обязательно", "Перенос согласованного архива (п. 3.8.1); формат — по опросному листу ИТ-службы"),
    ]
    for i, rec in enumerate(data, start=HEADER_ROW + 1):
        for j, value in enumerate(rec, start=1):
            c = ws.cell(row=i, column=j, value=value)
            c.font = F_BASE
            c.border = BORDER
            c.alignment = WRAP_TOP
    ws.freeze_panes = ws.cell(row=HEADER_ROW + 1, column=1)
    ws.auto_filter.ref = f"A{HEADER_ROW}:D{HEADER_ROW + len(data)}"
    fit_to_width(ws)
    ws.print_title_rows = f"{HEADER_ROW}:{HEADER_ROW}"


def main(out_path):
    wb = Workbook()
    ws_info = wb.active
    ws_info.title = "Инструкция"
    build_instructions(ws_info)

    # ----- Источники -----
    ws_src = wb.create_sheet("Источники")
    src_columns = [
        {"header": "ID источника", "width": 12, "who": "customer", "kind": "text",
         "note": "S1–S6 уже заведены. Новые источники нумеруйте дальше: S7, S8 и т. д."},
        {"header": "Наименование источника", "width": 30, "who": "customer", "kind": "text"},
        {"header": "Тип источника", "width": 22, "who": "customer", "list": "СписокТипИсточника"},
        {"header": "Конфигурация 1С и версия (для баз 1С)", "width": 30, "who": "customer", "kind": "text"},
        {"header": "Организация (юрлицо) в базе", "width": 28, "who": "customer", "kind": "text"},
        {"header": "Период данных: с", "width": 13, "who": "customer", "kind": "date"},
        {"header": "Период данных: по", "width": 13, "who": "customer", "kind": "date"},
        {"header": "Главный источник для видов данных", "width": 30, "who": "customer", "kind": "text",
         "note": "Если запись есть в обеих базах 1С, какая база главная: например, «Договоры, помещения»."},
        {"header": "Ответственный (ФИО, должность)", "width": 26, "who": "customer", "kind": "text"},
        {"header": "Контакт (телефон, e-mail)", "width": 26, "who": "customer", "kind": "text"},
        {"header": "Способ передачи", "width": 26, "who": "customer", "list": "СписокСпособПередачи"},
        {"header": "Примечания", "width": 34, "who": "customer", "kind": "text"},
        {"header": "Пакетов в реестре", "width": 12, "who": "formula", "kind": "int",
         "formula": "=IF(A{r}=\"\",\"\",COUNTIF('Пакеты'!$B${first}:$B${last},A{r}))".replace("{first}", str(FIRST_DATA_ROW)).replace("{last}", str(LAST_DATA_ROW))},
        {"header": "Записей по реестру", "width": 12, "who": "formula", "kind": "int",
         "formula": "=IF(A{r}=\"\",\"\",SUMIF('Пакеты'!$B${first}:$B${last},A{r},'Пакеты'!$J${first}:$J${last}))".replace("{first}", str(FIRST_DATA_ROW)).replace("{last}", str(LAST_DATA_ROW))},
        {"header": "Размер по реестру, МБ", "width": 12, "who": "formula", "kind": "decimal",
         "formula": "=IF(A{r}=\"\",\"\",SUMIF('Пакеты'!$B${first}:$B${last},A{r},'Пакеты'!$L${first}:$L${last}))".replace("{first}", str(FIRST_DATA_ROW)).replace("{last}", str(LAST_DATA_ROW))},
    ]
    src_example = [
        "ПРИМЕР", "1С: Электроагрегат", "База 1С", "1С:Бухгалтерия предприятия 3.0", "ООО «Пример»",
        None, None, "Договоры, помещения", "Фамилия И. О., главный бухгалтер", "+7 383 000-00-00",
        "Каталог обмена коннектора", "Образец заполнения", None, None, None,
    ]
    src_prefill = [
        ("S1", "1С: Электроагрегат", "База 1С"),
        ("S2", "1С: УК", "База 1С"),
        ("S3", "Таблицы помещений", "Таблицы помещений"),
        ("S4", "Фотобанк помещений", "Фотобанк"),
        ("S5", "Связанные документы (файлы)", "Архив документов"),
        ("S6", "Архив переписки Exchange", "Архив почты Exchange"),
    ]
    build_table_sheet(
        ws_src,
        "Источники данных",
        "Одна строка — одна база или хранилище. Голубые ячейки заполняет Заказчик, серые считаются по листу «Пакеты».",
        src_columns,
        src_example,
        src_prefill,
    )
    # Даты в примере — настоящие даты, а не текст
    import datetime as _dt
    ws_src.cell(row=EXAMPLE_ROW, column=6).value = _dt.date(2015, 1, 1)
    ws_src.cell(row=EXAMPLE_ROW, column=7).value = _dt.date(2026, 10, 20)
    for col in (13, 14, 15):
        ws_src.cell(row=EXAMPLE_ROW, column=col).value = "—"

    # ----- Пакеты -----
    ws_pkg = wb.create_sheet("Пакеты")
    pkg_columns = [
        {"header": "ID пакета", "width": 11, "who": "customer", "kind": "text",
         "note": "P-001, P-002 и т. д. Повторная выгрузка после исправлений получает новый номер."},
        {"header": "ID источника", "width": 11, "who": "customer", "kind": "text",
         "list": "СписокИсточниковРеестра", "strict": False,
         "note": "Номер из листа «Источники», например S1."},
        {"header": "Вид данных", "width": 20, "who": "customer", "list": "СписокВидДанных"},
        {"header": "Формат", "width": 16, "who": "customer", "list": "СписокФормат"},
        {"header": "Кодировка", "width": 13, "who": "customer", "list": "СписокКодировка"},
        {"header": "Имя файла, папки или маска", "width": 30, "who": "customer", "kind": "text"},
        {"header": "Период данных: с", "width": 13, "who": "customer", "kind": "date"},
        {"header": "Период данных: по", "width": 13, "who": "customer", "kind": "date"},
        {"header": "Дата среза (на какую дату выгружено)", "width": 14, "who": "customer", "kind": "date"},
        {"header": "Количество записей", "width": 12, "who": "customer", "kind": "int"},
        {"header": "Количество файлов", "width": 11, "who": "customer", "kind": "int"},
        {"header": "Размер, МБ", "width": 10, "who": "customer", "kind": "decimal"},
        {"header": "Идентификатор записи", "width": 22, "who": "customer", "kind": "text",
         "note": "Поле, которое однозначно определяет запись: Ссылка (GUID) из 1С, код, номер."},
        {"header": "Ссылки на другие пакеты (поле → пакет)", "width": 30, "who": "customer", "kind": "text"},
        {"header": "Ответственный", "width": 22, "who": "customer", "kind": "text"},
        {"header": "Дата передачи", "width": 13, "who": "customer", "kind": "date"},
        {"header": "Комментарий Заказчика", "width": 30, "who": "customer", "kind": "text"},
        {"header": "SHA-256 (Исполнитель)", "width": 20, "who": "executor", "kind": "text"},
        {"header": "Статус приёма (Исполнитель)", "width": 18, "who": "executor", "list": "СписокСтатусПриёма"},
        {"header": "Прочитано записей (Исполнитель)", "width": 13, "who": "executor", "kind": "int"},
        {"header": "Расхождение: прочитано − заявлено", "width": 13, "who": "formula", "kind": "int",
         "formula": "=IF(OR(J{r}=\"\",T{r}=\"\"),\"\",T{r}-J{r})"},
        {"header": "Комментарий Исполнителя", "width": 30, "who": "executor", "kind": "text"},
    ]
    pkg_example = [
        "ПРИМЕР", "S1", "Контрагенты", "XLSX", "Не применимо", "ea_kontragenty_2026-10-20.xlsx",
        None, None, None, 1240, 1, 0.4, "Ссылка (GUID)", "—",
        "Фамилия И. О., бухгалтер", None, "Список «Контрагенты» с колонками по листу «Состав полей»",
        None, None, None, None, None,
    ]
    build_table_sheet(
        ws_pkg,
        "Пакеты выгрузки",
        "Одна строка — один файл или набор однотипных файлов одного вида данных за период. Голубые ячейки заполняет Заказчик, серые — Исполнитель.",
        pkg_columns,
        pkg_example,
    )
    ws_pkg.cell(row=EXAMPLE_ROW, column=7).value = _dt.date(2015, 1, 1)
    ws_pkg.cell(row=EXAMPLE_ROW, column=8).value = _dt.date(2026, 10, 20)
    ws_pkg.cell(row=EXAMPLE_ROW, column=9).value = _dt.date(2026, 10, 20)
    ws_pkg.cell(row=EXAMPLE_ROW, column=16).value = _dt.date(2026, 10, 21)
    ws_pkg.conditional_formatting.add(
        f"U{FIRST_DATA_ROW}:U{LAST_DATA_ROW}",
        FormulaRule(formula=[f'AND(U{FIRST_DATA_ROW}<>"",U{FIRST_DATA_ROW}<>0)'], font=Font(name=FONT, color="C00000", bold=True)),
    )

    # ----- Поля пакетов -----
    ws_fld = wb.create_sheet("Поля пакетов")
    fld_columns = [
        {"header": "ID пакета", "width": 11, "who": "customer", "kind": "text",
         "list": "СписокПакетовРеестра", "strict": False,
         "note": "Номер из листа «Пакеты», например P-001."},
        {"header": "Поле (колонка) в выгрузке", "width": 30, "who": "customer", "kind": "text"},
        {"header": "Что содержит", "width": 40, "who": "customer", "kind": "text"},
        {"header": "Пример значения", "width": 30, "who": "customer", "kind": "text"},
        {"header": "Обязательное", "width": 13, "who": "customer", "list": "СписокДаНет"},
        {"header": "Роль в связях", "width": 22, "who": "customer", "list": "СписокРольПоля"},
        {"header": "Поле платформы (Исполнитель)", "width": 30, "who": "executor", "kind": "text"},
    ]
    fld_example = [
        "ПРИМЕР", "Ссылка", "Уникальный идентификатор контрагента в 1С", "8f2b1c3e-5d4a-11ee-9f3b-00155d010203",
        "Да", "Ключ записи", None,
    ]
    build_table_sheet(
        ws_fld,
        "Поля пакетов",
        "Одна строка — одна колонка табличной выгрузки. Можно не заполнять, если колонки называются как в листе «Состав полей».",
        fld_columns,
        fld_example,
    )

    # ----- Состав полей (справка) -----
    ws_ref = wb.create_sheet("Состав полей")
    build_fields_reference(ws_ref)

    build_lists(wb)

    for ws in wb.worksheets:
        ws.sheet_view.zoomScale = 100

    wb.properties.title = "Реестр источников и пакетов выгрузки (ТЗ № 2, п. 3.8.2)"
    wb.properties.creator = "Исполнитель"
    wb.save(out_path)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: build_registry_form.py <out.xlsx>")
    main(sys.argv[1])
