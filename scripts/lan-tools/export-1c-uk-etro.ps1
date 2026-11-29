<#
.SYNOPSIS
  Выгрузка данных УК «ЭТРО» из 1С (buh_uk_etro_83 + ukdoc83) в формат загрузчика scripts/migrate (PR #14).

.DESCRIPTION
  Запускается вручную в локальной сети Заказчика (Windows PowerShell 5.1, 64-битный, рядом с
  зарегистрированным V83.COMConnector той же разрядности, что и платформа 1С 8.3.27 x64).
  Скрипт ТОЛЬКО ЧИТАЕТ базы 1С: не записывает объекты, не проводит документы, не меняет настройки.

  Результат — папка E:\UketroExport\<дата среза>\ (вне любого git-репозитория):
    Реестр-выгрузок.xlsx              листы «Источники», «Пакеты», «Поля пакетов» (формат docs/MIGRATION-REGISTRY)
    S2\P-2xx_S2_*.csv                 бухгалтерская база УК (UTF-8 с BOM, разделитель «;»)
    S2\P-2xx_S2_Документы\            присоединённые файлы договоров БП (только с -WithScans)
    S5\P-301_S5_ДокументыДО\          сканы Документооборота (только с -WithScans) + Опись.csv
    _service\                         сопоставление ДО ↔ БП, несопоставленные помещения, журнал, manifest.json

  Секреты: пароль 1С запрашивается через Get-Credential (или пустой при -UseOsAuth), держится в памяти,
  в журнал, консоль и файлы не попадает. В журнале нет строки подключения.

  ВАЖНО про COM: у объектов V83.COMConnector обращение через точку ($conn.Метод) в PowerShell часто
  возвращает $null, поэтому все вызовы идут через GetType().InvokeMember (функции Com*).

.PARAMETER OnlyActive
  По умолчанию $true: сканы Документооборота выгружаются только для документов, сопоставленных с
  арендными договорами БП, которые действуют на дату среза (не расторгнуты, срок не истёк), и только
  текущая версия файла. -OnlyActive:$false — все документы трёх видов (Договор, Дополнительное
  соглашение, Акт возврата), включая несопоставленные.

.PARAMETER WithScans
  Выгружать двоичные файлы (сканы). Без флага пишутся только метаданные и объём (план выгрузки).

.EXAMPLE
  powershell.exe -ExecutionPolicy Bypass -File .\export-1c-uk-etro.ps1
.EXAMPLE
  powershell.exe -ExecutionPolicy Bypass -File .\export-1c-uk-etro.ps1 -WithScans
.EXAMPLE
  powershell.exe -ExecutionPolicy Bypass -File .\export-1c-uk-etro.ps1 -WithScans -OnlyActive:$false -Snapshot 2026-11-30
#>
[CmdletBinding()]
param(
  [string]$Server = "192.168.10.10",
  [string]$BuhBase = "buh_uk_etro_83",
  [string]$DocBase = "ukdoc83",
  [string]$OrganizationInn = "5401999727",
  [string]$OutRoot = "E:\UketroExport",
  [string]$Snapshot = "",
  [System.Management.Automation.PSCredential]$Credential,
  [System.Management.Automation.PSCredential]$DocCredential,
  [switch]$UseOsAuth,
  [switch]$WithScans,
  [bool]$OnlyActive = $true,
  [switch]$SkipDocBase,
  [switch]$AllCounterparties,
  [switch]$Force
)

Set-StrictMode -Version 2
$ErrorActionPreference = "Stop"
$Script:Version = "2026-11-20.2"

if ([IntPtr]::Size -ne 8) {
  throw "Нужен 64-битный Windows PowerShell (платформа 1С x64). Запустите C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe"
}

# ---------------------------------------------------------------- дата среза и папки
if ($Snapshot) { $SnapshotDate = [datetime]::ParseExact($Snapshot, "yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture) }
else { $SnapshotDate = (Get-Date).Date }
$SnapshotText = $SnapshotDate.ToString("yyyy-MM-dd")
$Root = Join-Path $OutRoot $SnapshotText

function Test-InsideGitRepo([string]$path) {
  $dir = [IO.Path]::GetFullPath($path)
  while ($dir) {
    if (Test-Path -LiteralPath (Join-Path $dir ".git")) { return $dir }
    $parent = [IO.Path]::GetDirectoryName($dir)
    if ($parent -eq $dir) { break }
    $dir = $parent
  }
  return $null
}
$gitRoot = Test-InsideGitRepo $OutRoot
if ($gitRoot) { throw "Папка выгрузки $OutRoot находится внутри git-репозитория $gitRoot. Выберите папку вне репозиториев." }

if ((Test-Path -LiteralPath $Root) -and (Get-ChildItem -LiteralPath $Root -Force | Select-Object -First 1) -and -not $Force) {
  throw "Папка $Root не пуста. Укажите другой -Snapshot / -OutRoot или добавьте -Force (файлы будут перезаписаны)."
}
$DirS2 = Join-Path $Root "S2"
$DirS5 = Join-Path $Root "S5"
$DirService = Join-Path $Root "_service"
foreach ($d in @($Root, $DirS2, $DirS5, $DirService)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
$LogPath = Join-Path $DirService "export.log"
$Utf8Bom = New-Object System.Text.UTF8Encoding($true)
$Utf8 = New-Object System.Text.UTF8Encoding($false)
$Inv = [Globalization.CultureInfo]::InvariantCulture

function Log([string]$msg, [string]$level = "INFO") {
  $line = "{0} [{1}] {2}" -f (Get-Date).ToString("yyyy-MM-dd HH:mm:ss"), $level, $msg
  [IO.File]::AppendAllText($LogPath, $line + "`r`n", $Utf8)
  if ($level -eq "ERROR") { Write-Host $line -ForegroundColor Red }
  elseif ($level -eq "WARN") { Write-Host $line -ForegroundColor DarkYellow }
  else { Write-Host $line }
}

# ---------------------------------------------------------------- COM-обёртки
$BF_Invoke = [Reflection.BindingFlags]::InvokeMethod
$BF_Get = [Reflection.BindingFlags]::GetProperty
$BF_Set = [Reflection.BindingFlags]::SetProperty

# Унарная запятая: PowerShell 5.1 иначе разворачивает перечисляемые COM-коллекции 1С
# (Колонки, Массив, ТаблицаЗначений) в System.Object[] при возврате из функции.
function ComCall($obj, [string]$name, [object[]]$arguments = @()) {
  $result = $obj.GetType().InvokeMember($name, $BF_Invoke, $null, $obj, $arguments)
  if ($null -eq $result) { return $null }
  return , $result
}
function ComGet($obj, [string]$name) {
  $result = $obj.GetType().InvokeMember($name, $BF_Get, $null, $obj, $null)
  if ($null -eq $result) { return $null }
  return , $result
}
# Имена колонок результата запроса: и COM-коллекция, и уже развёрнутый массив.
function Get-ColumnNames($columns) {
  $names = New-Object System.Collections.Generic.List[string]
  if ($columns -is [System.Array]) {
    foreach ($column in $columns) { $names.Add([string](ComGet $column "Имя")) }
    return , $names.ToArray()
  }
  try {
    $count = [int](ComCall $columns "Количество")
    for ($i = 0; $i -lt $count; $i++) { $names.Add([string](ComGet (ComCall $columns "Получить" @($i)) "Имя")) }
  } catch {
    foreach ($column in $columns) { $names.Add([string](ComGet $column "Имя")) }
  }
  return , $names.ToArray()
}
function ComSet($obj, [string]$name, $value) {
  [void]$obj.GetType().InvokeMember($name, $BF_Set, $null, $obj, @($value))
}
function Release($obj) {
  if ($null -ne $obj -and [Runtime.InteropServices.Marshal]::IsComObject($obj)) {
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($obj)
  }
}

function Connect-1C([string]$base, [System.Management.Automation.PSCredential]$cred) {
  $connector = New-Object -ComObject "V83.COMConnector"
  if ($UseOsAuth) { $cs = "Srvr=""$Server"";Ref=""$base"";" }
  else {
    $user = $cred.UserName.Replace('"', '""')
    $plain = $cred.GetNetworkCredential().Password.Replace('"', '""')
    $cs = "Srvr=""$Server"";Ref=""$base"";Usr=""$user"";Pwd=""$plain"";"
    $plain = $null
  }
  try { $conn = ComCall $connector "Connect" @($cs) }
  catch { throw "Не удалось подключиться к базе $base на $Server (проверьте имя пользователя, права и регистрацию COMConnector): $($_.Exception.InnerException.Message)" }
  finally { $cs = $null }
  return $conn
}

function Ref-ByGuid($conn, [string]$catalog, [string]$guid) {
  $cats = ComGet $conn "Справочники"
  $mgr = ComGet $cats $catalog
  $uuid = ComCall $conn "NewObject" @("УникальныйИдентификатор", $guid)
  $ref = ComCall $mgr "ПолучитьСсылку" @($uuid)
  Release $uuid; Release $mgr; Release $cats
  return $ref
}

$Script:EmptyGuid = "00000000-0000-0000-0000-000000000000"
function GuidOf($conn, $ref) {
  if ($null -eq $ref) { return "" }
  if (-not [Runtime.InteropServices.Marshal]::IsComObject($ref)) { return "" }
  try { $g = [string](ComCall $conn "XMLString" @($ref)) } catch { return "" }
  if (-not $g -or $g -eq $Script:EmptyGuid) { return "" }
  return $g.ToLowerInvariant()
}

# Выполняет запрос и возвращает список PSCustomObject. $refFields — поля-ссылки, для которых нужен GUID.
function Invoke-1CQuery($conn, [string]$text, [hashtable]$params = @{}, [string[]]$refFields = @()) {
  $q = ComCall $conn "NewObject" @("Запрос")
  ComSet $q "Текст" $text
  foreach ($k in $params.Keys) { [void](ComCall $q "УстановитьПараметр" @($k, $params[$k])) }
  $res = ComCall $q "Выполнить"
  $names = Get-ColumnNames (ComGet $res "Колонки")
  $sel = ComCall $res "Выбрать"
  $rows = New-Object System.Collections.Generic.List[object]
  while ([bool](ComCall $sel "Следующий")) {
    $row = [ordered]@{}
    for ($i = 0; $i -lt $names.Count; $i++) {
      $n = $names[$i]
      # Значение по индексу колонки (Выборка.Получить): обращение по имени через IDispatch ломается, когда
      # псевдоним совпадает с методом выборки («Владелец», «Уровень», «Группировка»…) — DISP_E_MEMBERNOTFOUND.
      try { $v = ComCall $sel "Получить" @($i) }
      catch { $v = ComGet $sel $n }
      if ($refFields -contains $n) { $row[$n] = GuidOf $conn $v }
      elseif ($null -ne $v -and [Runtime.InteropServices.Marshal]::IsComObject($v)) { $row[$n] = $v }
      else { $row[$n] = $v }
    }
    $rows.Add([pscustomobject]$row)
  }
  Release $sel; Release $res; Release $q
  return , $rows
}

# Первый успешный из вариантов текста запроса (реквизиты разных редакций конфигурации отличаются).
function Invoke-1CQueryAny($conn, [string[]]$variants, [hashtable]$params = @{}, [string[]]$refFields = @(), [string]$what = "") {
  $lastError = $null
  foreach ($t in $variants) {
    try { return Invoke-1CQuery $conn $t $params $refFields }
    catch { $lastError = $_; Log ("Вариант запроса «{0}» не подошёл: {1}" -f $what, (Get-InnerMessage $_)) "WARN" }
  }
  throw "Запрос «$what» не выполнен ни в одном варианте: $(Get-InnerMessage $lastError)"
}

function Get-InnerMessage($err) {
  if ($null -eq $err) { return "" }
  $e = $err.Exception
  while ($e.InnerException) { $e = $e.InnerException }
  return $e.Message
}

# ---------------------------------------------------------------- форматирование значений
function DateText($v) {
  if ($v -is [datetime]) {
    if ($v.Year -le 1) { return "" }
    return $v.ToString("yyyy-MM-dd")
  }
  return ""
}
function NumText($v) {
  if ($null -eq $v) { return "" }
  if ($v -is [decimal] -or $v -is [double] -or $v -is [int] -or $v -is [long] -or $v -is [single]) {
    return ([decimal]$v).ToString("0.############", $Inv)
  }
  $s = ([string]$v) -replace '[\s\u00A0]', '' -replace ',', '.'
  $d = 0
  if ([decimal]::TryParse($s, [Globalization.NumberStyles]::Number, $Inv, [ref]$d)) { return $d.ToString("0.############", $Inv) }
  return ""
}
function NumValue($v) {
  $t = NumText $v
  if ($t -eq "") { return $null }
  return [decimal]::Parse($t, $Inv)
}
function YesNo($v) { if ([bool]$v) { "Да" } else { "Нет" } }
function Str($v) {
  if ($null -eq $v) { return "" }
  if ([Runtime.InteropServices.Marshal]::IsComObject($v)) { return "" }
  return ([string]$v).Trim()
}

function CsvField([string]$s) {
  if ($null -eq $s) { return "" }
  if ($s -match '[;"\r\n]') { return '"' + $s.Replace('"', '""') + '"' }
  return $s
}
# Пишет CSV (UTF-8 с BOM, «;», CRLF) и возвращает сведения для реестра.
function Write-Csv([string]$path, [string[]]$headers, $rows) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append((($headers | ForEach-Object { CsvField $_ }) -join ";")).Append("`r`n")
  $n = 0
  foreach ($r in $rows) {
    $vals = foreach ($h in $headers) { CsvField ([string]$r.$h) }
    [void]$sb.Append(($vals -join ";")).Append("`r`n")
    $n++
  }
  [IO.File]::WriteAllText($path, $sb.ToString(), $Utf8Bom)
  return [pscustomobject]@{ Path = $path; Records = $n; SizeMb = [math]::Round((Get-Item -LiteralPath $path).Length / 1MB, 3) }
}

function Sha256File([string]$path) {
  $sha = [Security.Cryptography.SHA256]::Create()
  $fs = [IO.File]::OpenRead($path)
  try { return ([BitConverter]::ToString($sha.ComputeHash($fs)) -replace '-', '').ToLowerInvariant() }
  finally { $fs.Dispose(); $sha.Dispose() }
}

function Safe-FileName([string]$name, [int]$max = 80) {
  if (-not $name) { $name = "file" }
  $invalid = [IO.Path]::GetInvalidFileNameChars() -join ''
  $clean = ($name -replace ("[{0}]" -f [regex]::Escape($invalid)), "_").Trim(" .")
  if ($clean.Length -gt $max) { $clean = $clean.Substring(0, $max) }
  if (-not $clean) { $clean = "file" }
  return $clean
}

function Normalize-Number([string]$n) {
  if (-not $n) { return "" }
  $s = $n.ToUpperInvariant() -replace '№', '' -replace '[\s\u00A0]', '' -replace '[–—−]', '-' -replace '\\', '/'
  return $s.Trim('.', '-', '/')
}

function Classify-Contacts($rows, [string]$ownerField) {
  # rows: ВладелецКИ, ТипСтр, ВидСтр, Представление, АдресЭП, НомерТелефона
  $map = @{}
  foreach ($r in $rows) {
    $owner = $r.$ownerField
    if (-not $owner) { continue }
    if (-not $map.ContainsKey($owner)) { $map[$owner] = @{ phones = New-Object System.Collections.Generic.List[string]; emails = New-Object System.Collections.Generic.List[string]; legal = ""; postal = ""; any = "" } }
    $e = $map[$owner]
    $type = (Str $r.ТипСтр).ToLowerInvariant()
    $kind = (Str $r.ВидСтр).ToLowerInvariant()
    $text = Str $r.Представление
    if (-not $text -and -not (Str $r.АдресЭП) -and -not (Str $r.НомерТелефона)) { continue }
    if ($type -like "*почт*" -or $type -like "*e-mail*" -or $type -like "*электрон*") {
      $mail = Str $r.АдресЭП; if (-not $mail) { $mail = $text }
      if (-not $e.emails.Contains($mail)) { $e.emails.Add($mail) }
    } elseif ($type -like "*телефон*" -or $type -like "*факс*") {
      # Представление — как ввёл пользователь («+7 (383) 123-45-67 доб. 12»); НомерТелефона — если пусто.
      $phone = $text; if (-not $phone) { $phone = Str $r.НомерТелефона }
      if ($phone -and -not $e.phones.Contains($phone)) { $e.phones.Add($phone) }
    } elseif ($type -like "*адрес*") {
      if ($kind -like "*юрид*") { if (-not $e.legal) { $e.legal = $text } }
      elseif ($kind -like "*почтов*" -or $kind -like "*фактич*") { if (-not $e.postal) { $e.postal = $text } }
      elseif (-not $e.any) { $e.any = $text }
    }
  }
  return $map
}

# ТЧ КонтактнаяИнформация (schema_buh_uk_etro_83): Тип, Вид, Представление, АдресЭП, НомерТелефона.
# Псевдоним владельца — «ВладелецКИ», а не «Владелец»: Владелец() — метод выборки 1С, и обращение к колонке
# с таким именем через COM давало DISP_E_MEMBERNOTFOUND (0x80020003) у Контрагентов и КонтактныхЛиц.
function Contact-Query([string]$table, [bool]$withEmail = $true, [bool]$withPhone = $true) {
  $email = if ($withEmail) { "КИ.АдресЭП" } else { """""" }
  $phone = if ($withPhone) { "КИ.НомерТелефона" } else { """""" }
  return @"
ВЫБРАТЬ
  КИ.Ссылка КАК ВладелецКИ,
  ПРЕДСТАВЛЕНИЕ(КИ.Тип) КАК ТипСтр,
  ПРЕДСТАВЛЕНИЕ(КИ.Вид) КАК ВидСтр,
  КИ.Представление КАК Представление,
  $email КАК АдресЭП,
  $phone КАК НомерТелефона
ИЗ
  $table.КонтактнаяИнформация КАК КИ
"@
}

function Read-Contacts($conn, [string]$table) {
  $variants = @((Contact-Query $table $true $true), (Contact-Query $table $true $false), (Contact-Query $table $false $false))
  return Invoke-1CQueryAny $conn $variants @{} @("ВладелецКИ") "Контакты $table"
}

# ---------------------------------------------------------------- XLSX без Excel (inlineStr)
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function XmlEsc([string]$s) {
  if ($null -eq $s) { return "" }
  $s = $s -replace '[\x00-\x08\x0B\x0C\x0E-\x1F]', ''
  return [Security.SecurityElement]::Escape($s)
}
function ColName([int]$i) {
  $s = ""; $n = $i + 1
  while ($n -gt 0) { $m = ($n - 1) % 26; $s = [char](65 + $m) + $s; $n = [int][math]::Floor(($n - 1) / 26) }
  return $s
}
function Sheet-Xml($rows) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>')
  for ($r = 0; $r -lt $rows.Count; $r++) {
    [void]$sb.Append("<row r=""$($r + 1)"">")
    $row = $rows[$r]
    for ($c = 0; $c -lt $row.Count; $c++) {
      $v = $row[$c]
      if ($null -eq $v -or "$v" -eq "") { continue }
      $ref = (ColName $c) + ($r + 1)
      if ($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal]) {
        [void]$sb.Append("<c r=""$ref""><v>$(([decimal]$v).ToString('0.############', $Inv))</v></c>")
      } else {
        [void]$sb.Append("<c r=""$ref"" t=""inlineStr""><is><t xml:space=""preserve"">$(XmlEsc ([string]$v))</t></is></c>")
      }
    }
    [void]$sb.Append("</row>")
  }
  [void]$sb.Append('</sheetData></worksheet>')
  return $sb.ToString()
}
function Write-Xlsx([string]$path, [System.Collections.Specialized.OrderedDictionary]$sheets) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force }
  $zip = [IO.Compression.ZipFile]::Open($path, [IO.Compression.ZipArchiveMode]::Create)
  try {
    $add = {
      param($name, $content)
      $entry = $zip.CreateEntry($name)
      $w = New-Object IO.StreamWriter($entry.Open(), $Utf8)
      $w.Write($content); $w.Dispose()
    }
    $names = @($sheets.Keys)
    $ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    for ($i = 0; $i -lt $names.Count; $i++) { $ct += "<Override PartName=""/xl/worksheets/sheet$($i + 1).xml"" ContentType=""application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml""/>" }
    $ct += '</Types>'
    & $add "[Content_Types].xml" $ct
    & $add "_rels/.rels" '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'
    $wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
    $rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    for ($i = 0; $i -lt $names.Count; $i++) {
      $wb += "<sheet name=""$(XmlEsc $names[$i])"" sheetId=""$($i + 1)"" r:id=""rId$($i + 1)""/>"
      $rels += "<Relationship Id=""rId$($i + 1)"" Type=""http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet"" Target=""worksheets/sheet$($i + 1).xml""/>"
      & $add "xl/worksheets/sheet$($i + 1).xml" (Sheet-Xml $sheets[$names[$i]])
    }
    $wb += '</sheets></workbook>'
    $rels += '</Relationships>'
    & $add "xl/workbook.xml" $wb
    & $add "xl/_rels/workbook.xml.rels" $rels
  } finally { $zip.Dispose() }
}

# ---------------------------------------------------------------- реестр
$Script:Packages = New-Object System.Collections.Generic.List[object]
$Script:Manifest = New-Object System.Collections.Generic.List[object]
$Script:Errors = New-Object System.Collections.Generic.List[string]

function Register-Package([string]$id, [string]$source, [string]$kind, [string]$format, [string]$fileRel, $records, $files, $sizeMb, [string]$links, [string]$comment) {
  $Script:Packages.Add([pscustomobject]@{
    Id = $id; Source = $source; Kind = $kind; Format = $format; Encoding = $(if ($format -eq "CSV") { "UTF-8" } else { "Не применимо" })
    File = $fileRel; Records = $records; Files = $files; SizeMb = $sizeMb; Links = $links; Comment = $comment
  })
}

function Save-CsvPackage([string]$id, [string]$source, [string]$kind, [string]$name, [string[]]$headers, $rows, [string]$links = "", [string]$comment = "") {
  $dir = if ($source -eq "S5") { $DirS5 } else { $DirS2 }
  $file = "{0}_{1}_{2}.csv" -f $id, $source, $name
  $info = Write-Csv (Join-Path $dir $file) $headers $rows
  Register-Package $id $source $kind "CSV" ("{0}/{1}" -f $source, $file) $info.Records $null $info.SizeMb $links $comment
  $Script:Manifest.Add([pscustomobject]@{ package = $id; file = "$source/$file"; records = $info.Records; sha256 = (Sha256File $info.Path) })
  Log ("{0} {1}: {2} записей" -f $id, $kind, $info.Records)
}

function Save-ServiceCsv([string]$name, [string[]]$headers, $rows) {
  $info = Write-Csv (Join-Path $DirService $name) $headers $rows
  Log ("служебный файл {0}: {1} строк" -f $name, $info.Records)
}

# ---------------------------------------------------------------- двоичные данные файлов
function Save-StorageValue($storage, [string]$path) {
  if ($null -eq $storage) { return $false }
  $bin = $null
  try { $bin = ComCall $storage "Получить" } catch { return $false }
  if ($null -eq $bin -or -not [Runtime.InteropServices.Marshal]::IsComObject($bin)) { return $false }
  try {
    $size = [long](ComCall $bin "Размер")
    if ($size -le 0) { return $false }
    [void](ComCall $bin "Записать" @($path))
    return (Test-Path -LiteralPath $path)
  } catch { return $false } finally { Release $bin }
}

function Get-VolumePaths($conn) {
  $paths = @{}
  try {
    $rows = Invoke-1CQuery $conn "ВЫБРАТЬ Т.Ссылка КАК Ссылка, Т.ПолныйПутьWindows КАК Путь ИЗ Справочник.ТомаХраненияФайлов КАК Т" @{} @("Ссылка")
    foreach ($r in $rows) { if ($r.Ссылка) { $paths[$r.Ссылка] = Str $r.Путь } }
  } catch { Log "Справочник ТомаХраненияФайлов недоступен: $(Get-InnerMessage $_)" "WARN" }
  return $paths
}

# =================================================================== ОСНОВНОЙ ХОД
Log "Выгрузка УК ЭТРО, версия скрипта $Script:Version, дата среза $SnapshotText, сканы: $([bool]$WithScans), только действующие: $OnlyActive"
if (-not $UseOsAuth -and -not $Credential) { $Credential = Get-Credential -Message "Пользователь 1С для $BuhBase (только чтение)" }
if (-not $UseOsAuth -and -not $SkipDocBase -and -not $DocCredential) { $DocCredential = $Credential }

$buh = Connect-1C $BuhBase $Credential
Log "Подключено к $Server/$BuhBase"
$meta = ComGet $buh "Метаданные"
$BuhConfig = "{0} {1}" -f (Str (ComGet $meta "Синоним")), (Str (ComGet $meta "Версия"))
Log "Конфигурация БП: $BuhConfig"

$P = @{ ИНН = $OrganizationInn; ДатаСреза = $SnapshotDate.AddDays(1).AddSeconds(-1) }

# ------------------------------------------------------------------ 1. Договоры (фильтр поставщиков)
$contractsText = @"
ВЫБРАТЬ
  ДК.Ссылка КАК Ссылка,
  ДК.Код КАК Код,
  ДК.Наименование КАК Наименование,
  ДК.Номер КАК Номер,
  ДК.Дата КАК Дата,
  ДК.Владелец КАК Контрагент,
  ДК.Организация.ИНН КАК ОрганизацияИНН,
  ДК.АР_АрендныйДоговор КАК Арендный,
  ДК.АР_Субаренда КАК Субаренда,
  ПРЕДСТАВЛЕНИЕ(ДК.ВидДоговора) КАК ВидСтр,
  ВЫБОР КОГДА ДК.ВидДоговора = ЗНАЧЕНИЕ(Перечисление.ВидыДоговоровКонтрагентов.СПокупателем) ТОГДА ИСТИНА ИНАЧЕ ЛОЖЬ КОНЕЦ КАК СПокупателем,
  ДК.АР_ДатаНачала КАК ДатаНачала,
  ДК.СрокДействия КАК СрокДействия,
  ДК.АР_СуммаДоговора КАК СуммаДоговора,
  ДК.Сумма КАК Сумма,
  ПРЕДСТАВЛЕНИЕ(ДК.ВалютаВзаиморасчетов) КАК Валюта,
  ДК.ДоговорЗакрыт КАК Закрыт,
  ДК.ПометкаУдаления КАК ПометкаУдаления
ИЗ
  Справочник.ДоговорыКонтрагентов КАК ДК
ГДЕ
  НЕ ДК.ЭтоГруппа
  И ДК.Организация.ИНН = &ИНН
  И (ДК.АР_АрендныйДоговор
    ИЛИ ДК.ВидДоговора = ЗНАЧЕНИЕ(Перечисление.ВидыДоговоровКонтрагентов.СПокупателем))
"@
$contracts = Invoke-1CQueryAny $buh @($contractsText, ($contractsText -replace '  НЕ ДК.ЭтоГруппа\r?\n  И ', '  ')) $P @("Ссылка", "Контрагент") "Договоры"
$rentalCount = @($contracts | Where-Object { $_.Арендный }).Count
Log ("Договоры: аренда {0}, «С покупателем» без признака аренды {1}; поставщики и прочие не выгружаются" -f $rentalCount, ($contracts.Count - $rentalCount))
$contractById = @{}
foreach ($c in $contracts) { $contractById[$c.Ссылка] = $c }

# Расторжения (проведённые)
$terminations = Invoke-1CQuery $buh @"
ВЫБРАТЬ
  Р.Ссылка КАК Ссылка, Р.Номер КАК Номер, Р.Дата КАК Дата, Р.ДоговорКонтрагента КАК Договор,
  Р.ДатаОкончанияДоговора КАК ДатаОкончания, Р.НомерСоглашения КАК НомерСоглашения, Р.ДатаСоглашения КАК ДатаСоглашения,
  Р.Комментарий КАК Комментарий
ИЗ Документ.АР_РасторжениеДоговораАренды КАК Р
ГДЕ Р.Проведен И Р.Организация.ИНН = &ИНН
"@ $P @("Ссылка", "Договор")
$terminationByContract = @{}
foreach ($t in $terminations) {
  if (-not $t.Договор) { continue }
  $d = $t.ДатаОкончания; if (-not ($d -is [datetime]) -or $d.Year -le 1) { $d = $t.Дата }
  if (-not $terminationByContract.ContainsKey($t.Договор) -or $terminationByContract[$t.Договор] -gt $d) { $terminationByContract[$t.Договор] = $d }
}

# Допсоглашения (проведённые)
$agreements = Invoke-1CQuery $buh @"
ВЫБРАТЬ
  Д.Ссылка КАК Ссылка, Д.Номер КАК Номер, Д.Дата КАК Дата, Д.ДоговорКонтрагента КАК Договор,
  Д.ДатаЗаключенияДоговора КАК ДатаЗаключения, Д.ДатаОкончанияДоговора КАК ДатаОкончания,
  Д.Комментарий КАК Комментарий, Д.ПометкаУдаления КАК ПометкаУдаления
ИЗ Документ.АР_ДополнительноеСоглашение КАК Д
ГДЕ Д.Проведен И Д.Организация.ИНН = &ИНН
"@ $P @("Ссылка", "Договор")
$lastEndByContract = @{}
foreach ($a in ($agreements | Sort-Object Дата)) {
  if ($a.Договор -and $a.ДатаОкончания -is [datetime] -and $a.ДатаОкончания.Year -gt 1) { $lastEndByContract[$a.Договор] = $a.ДатаОкончания }
}

# Заключения договоров аренды (дата начала/окончания по документу)
$conclusions = Invoke-1CQuery $buh @"
ВЫБРАТЬ Д.Ссылка КАК Ссылка, Д.Номер КАК Номер, Д.Дата КАК Дата, Д.ДоговорКонтрагента КАК Договор,
  Д.ДатаЗаключенияДоговора КАК ДатаЗаключения, Д.ДатаОкончанияДоговора КАК ДатаОкончания
ИЗ Документ.АР_ЗаключениеДоговораАренды КАК Д
ГДЕ Д.Проведен И Д.Организация.ИНН = &ИНН
"@ $P @("Ссылка", "Договор")
$conclusionByContract = @{}
foreach ($z in ($conclusions | Sort-Object Дата)) { if ($z.Договор -and -not $conclusionByContract.ContainsKey($z.Договор)) { $conclusionByContract[$z.Договор] = $z } }

# Статусы объектов (занятость по датам)
$statuses = Invoke-1CQuery $buh @"
ВЫБРАТЬ
  С.Договор КАК Договор, С.ОбъектАренды КАК ОбъектАренды, С.Услуга КАК Услуга, ПРЕДСТАВЛЕНИЕ(С.Услуга) КАК УслугаСтр,
  С.ДатаНачалаАренды КАК ДатаНачала, С.ДатаОкончанияАренды КАК ДатаОкончания, ПРЕДСТАВЛЕНИЕ(С.Статус) КАК Статус,
  С.Счетчик КАК Счетчик, С.КоэффициентОтнесенияСчетчика КАК Коэффициент
ИЗ РегистрСведений.АР_СтатусыОбъектовАренды КАК С
"@ @{} @("Договор", "ОбъектАренды", "Услуга", "Счетчик")

function Contract-EndDate($contractId) {
  $c = $contractById[$contractId]
  $end = $null
  if ($lastEndByContract.ContainsKey($contractId)) { $end = $lastEndByContract[$contractId] }
  elseif ($c -and $c.СрокДействия -is [datetime] -and $c.СрокДействия.Year -gt 1) { $end = $c.СрокДействия }
  elseif ($conclusionByContract.ContainsKey($contractId) -and $conclusionByContract[$contractId].ДатаОкончания -is [datetime] -and $conclusionByContract[$contractId].ДатаОкончания.Year -gt 1) { $end = $conclusionByContract[$contractId].ДатаОкончания }
  return $end
}
function Contract-IsActive($contractId) {
  $c = $contractById[$contractId]
  if (-not $c -or -not $c.Арендный -or $c.ПометкаУдаления) { return $false }
  if ($terminationByContract.ContainsKey($contractId) -and $terminationByContract[$contractId] -le $SnapshotDate) { return $false }
  $end = Contract-EndDate $contractId
  if ($end -and $end -lt $SnapshotDate) { return $false }
  return $true
}

$premisesByContract = @{}
$occupancy = @{}   # объект → @{ occupied; vacate }
foreach ($s in $statuses) {
  if (-not $s.ОбъектАренды) { continue }
  if ($s.Договор) {
    if (-not $premisesByContract.ContainsKey($s.Договор)) { $premisesByContract[$s.Договор] = @{} }
    $entry = $premisesByContract[$s.Договор]
    if (-not $entry.ContainsKey($s.ОбъектАренды)) { $entry[$s.ОбъектАренды] = @{ start = $null; end = $null } }
    $e = $entry[$s.ОбъектАренды]
    if ($s.ДатаНачала -is [datetime] -and $s.ДатаНачала.Year -gt 1 -and (-not $e.start -or $s.ДатаНачала -lt $e.start)) { $e.start = $s.ДатаНачала }
    if ($s.ДатаОкончания -is [datetime] -and $s.ДатаОкончания.Year -gt 1 -and (-not $e.end -or $s.ДатаОкончания -gt $e.end)) { $e.end = $s.ДатаОкончания }
  }
  $start = $s.ДатаНачала; $end = $s.ДатаОкончания
  $started = (-not ($start -is [datetime])) -or $start.Year -le 1 -or $start -le $SnapshotDate
  $notEnded = (-not ($end -is [datetime])) -or $end.Year -le 1 -or $end -ge $SnapshotDate
  $terminated = $s.Договор -and $terminationByContract.ContainsKey($s.Договор) -and $terminationByContract[$s.Договор] -le $SnapshotDate
  if ($started -and $notEnded -and -not $terminated) {
    if (-not $occupancy.ContainsKey($s.ОбъектАренды)) { $occupancy[$s.ОбъектАренды] = @{ occupied = $true; vacate = $null } }
    $o = $occupancy[$s.ОбъектАренды]
    $planned = $null
    if ($end -is [datetime] -and $end.Year -gt 1) { $planned = $end }
    if ($s.Договор -and $terminationByContract.ContainsKey($s.Договор)) { $planned = $terminationByContract[$s.Договор] }
    if ($planned -and (-not $o.vacate -or $planned -gt $o.vacate)) { $o.vacate = $planned }
  }
}

# ТЧ договора «Объекты недвижимости»
try {
  $contractObjects = Invoke-1CQuery $buh "ВЫБРАТЬ Т.Ссылка КАК Договор, Т.ОбъектНедвижимости КАК Объект ИЗ Справочник.ДоговорыКонтрагентов.АР_ОбъектыНедвижимости КАК Т" @{} @("Договор", "Объект")
  foreach ($r in $contractObjects) {
    if (-not $r.Договор -or -not $r.Объект) { continue }
    if (-not $premisesByContract.ContainsKey($r.Договор)) { $premisesByContract[$r.Договор] = @{} }
    if (-not $premisesByContract[$r.Договор].ContainsKey($r.Объект)) { $premisesByContract[$r.Договор][$r.Объект] = @{ start = $null; end = $null } }
  }
} catch { Log "ТЧ АР_ОбъектыНедвижимости не прочитана: $(Get-InnerMessage $_)" "WARN" }

# ------------------------------------------------------------------ 2. Объекты аренды: здания и помещения
$objectsText = @"
ВЫБРАТЬ
  ОА.Ссылка КАК Ссылка, ОА.Код КАК Код, ОА.Наименование КАК Наименование, ОА.Родитель КАК Родитель,
  ОА.ТипОбъекта КАК ТипОбъекта, ПРЕДСТАВЛЕНИЕ(ОА.ТипОбъекта) КАК ТипСтр, ПРЕДСТАВЛЕНИЕ(ОА.ТипОбъекта.КатегорияОбъекта) КАК КатегорияСтр,
  ОА.НомерОбъекта КАК НомерОбъекта, ОА.Этаж КАК Этаж, ОА.ЧислоЭтажей КАК ЧислоЭтажей,
  ОА.ЗначениеХарактеристики КАК Характеристика, ПРЕДСТАВЛЕНИЕ(ОА.ЕдиницаИзмерения) КАК ЕдИзм,
  ПРЕДСТАВЛЕНИЕ(ОА.ЗданиеИЭтаж) КАК ЗданиеИЭтажСтр,
  ОА.ЗданиеИЭтаж КАК ЗданиеСсылка,
  ПРЕДСТАВЛЕНИЕ(ОА.НазначениеОбъекта) КАК Назначение,
  ОА.КадастровыйНомер КАК КадастровыйНомер, ОА.ДатаВыбытия КАК ДатаВыбытия, ОА.ПометкаУдаления КАК ПометкаУдаления
ИЗ Справочник.АР_ОбъектыАренды КАК ОА
"@
# ЗданиеИЭтаж без проверки ССЫЛКА: если это ссылка — GuidOf даёт GUID (связь со зданием, только если GUID есть
# среди зданий), если строка — пустой GUID и разбор по тексту ЗданиеИЭтажСтр. Резерв — для редакций без реквизита.
$objectsFallback = $objectsText -replace "  ПРЕДСТАВЛЕНИЕ\(ОА\.ЗданиеИЭтаж\) КАК ЗданиеИЭтажСтр,\r?\n  ОА\.ЗданиеИЭтаж КАК ЗданиеСсылка,\r?\n", "  """" КАК ЗданиеИЭтажСтр, НЕОПРЕДЕЛЕНО КАК ЗданиеСсылка,`r`n"
$objects = Invoke-1CQueryAny $buh @($objectsText, $objectsFallback) @{} @("Ссылка", "Родитель", "ТипОбъекта", "ЗданиеСсылка") "Объекты аренды"

# Площадь из периодического регистра
$areaByObject = @{}
try {
  $periodic = Invoke-1CQuery $buh "ВЫБРАТЬ Р.ОбъектНедвижимости КАК Объект, ПРЕДСТАВЛЕНИЕ(Р.Реквизит) КАК Реквизит, Р.Значение КАК Значение ИЗ РегистрСведений.АР_ПериодическиеРеквизитыОбъектовНедвижимости.СрезПоследних(&ДатаСреза, ) КАК Р" $P @("Объект")
  foreach ($r in $periodic) {
    if ((Str $r.Реквизит).ToLowerInvariant() -like "*площад*") { $v = NumValue $r.Значение; if ($null -ne $v -and $v -gt 0) { $areaByObject[$r.Объект] = $v } }
  }
} catch {
  Log "СрезПоследних периодических реквизитов не прочитан ($(Get-InnerMessage $_)); читаю регистр без среза" "WARN"
  try {
    $periodic = Invoke-1CQuery $buh "ВЫБРАТЬ Р.ОбъектНедвижимости КАК Объект, ПРЕДСТАВЛЕНИЕ(Р.Реквизит) КАК Реквизит, Р.Значение КАК Значение ИЗ РегистрСведений.АР_ПериодическиеРеквизитыОбъектовНедвижимости КАК Р" @{} @("Объект")
    foreach ($r in $periodic) { if ((Str $r.Реквизит).ToLowerInvariant() -like "*площад*") { $v = NumValue $r.Значение; if ($null -ne $v -and $v -gt 0) { $areaByObject[$r.Объект] = $v } } }
  } catch { Log "Регистр периодических реквизитов недоступен: $(Get-InnerMessage $_)" "WARN" }
}

$objContacts = @{}
try { $objContacts = Classify-Contacts (Read-Contacts $buh "Справочник.АР_ОбъектыАренды") "ВладелецКИ" }
catch { Log "Адреса объектов не прочитаны: $(Get-InnerMessage $_)" "WARN" }

function Is-Building($o) {
  return ((Str $o.КатегорияСтр) -eq "Здание" -or (Str $o.ТипСтр) -eq "Здание") -and -not $o.Родитель
}
function Is-Premise($o) {
  $cat = (Str $o.КатегорияСтр); $type = (Str $o.ТипСтр)
  if ($cat -eq "Помещение") { return $true }
  if ($type -like "*помещени*" -or $type -like "*склад*") { return $true }
  return $false
}

# Ключ корпуса для сопоставления «корпуса 2 блок Б» ↔ «Корпус 2Б»
function Building-Key([string]$text) {
  if (-not $text) { return "" }
  $t = $text.ToLowerInvariant() -replace 'ё', 'е'
  $m = [regex]::Match($t, 'корп(?:ус|уса|усе|\.)?\s*№?\s*(\d+)\s*(?:[-,]?\s*(?:блок(?:а|е)?|бл\.?|лит(?:ера)?\.?)?\s*([а-яa-z])(?![а-яa-z]))?')
  if (-not $m.Success) { return "" }
  $key = $m.Groups[1].Value
  if ($m.Groups[2].Success -and $m.Groups[2].Value) { $key += $m.Groups[2].Value.ToUpperInvariant() }
  return "К" + $key
}
function Parse-Floor([string]$name) {
  $t = (Str $name).ToLowerInvariant()
  if ($t -match 'подвал') { return -1 }
  if ($t -match 'цокол') { return 0 }
  $m = [regex]::Match($t, '(\d+)\s*-?\s*(?:го|ой|й)?\s*этаж')
  if ($m.Success) { return [int]$m.Groups[1].Value }
  $m = [regex]::Match($t, 'этаж\s*№?\s*(\d+)')
  if ($m.Success) { return [int]$m.Groups[1].Value }
  return $null
}
function Parse-Number([string]$name) {
  $t = Str $name
  $m = [regex]::Match($t, '(?:пом(?:ещение|\.)?|№|комн(?:ата|\.)?)\s*№?\s*([0-9]+[0-9А-Яа-я/\-]*)', 'IgnoreCase')
  if ($m.Success) { return $m.Groups[1].Value }
  return ""
}

$buildings = @($objects | Where-Object { Is-Building $_ })
$buildingByKey = @{}
foreach ($b in $buildings) {
  $k = Building-Key (Str $b.Наименование)
  if ($k) { if ($buildingByKey.ContainsKey($k)) { $buildingByKey[$k] = "AMBIGUOUS" } else { $buildingByKey[$k] = $b.Ссылка } }
}
$buildingIds = @{}; foreach ($b in $buildings) { $buildingIds[$b.Ссылка] = $true }

$buildingRows = foreach ($b in $buildings) {
  $addr = ""
  if ($objContacts.ContainsKey($b.Ссылка)) { $c = $objContacts[$b.Ссылка]; $addr = @($c.legal, $c.postal, $c.any | Where-Object { $_ })[0] }
  $area = if ($areaByObject.ContainsKey($b.Ссылка)) { $areaByObject[$b.Ссылка] } else { NumValue $b.Характеристика }
  [pscustomobject]@{
    "Ссылка" = $b.Ссылка; "Код" = Str $b.Код; "Наименование" = Str $b.Наименование; "Адрес" = $addr
    "ОбщаяПлощадь" = $(if ($area) { NumText $area } else { "" }); "Этажность" = $(if ($b.ЧислоЭтажей) { NumText $b.ЧислоЭтажей } else { "" })
    "КадастровыйНомер" = Str $b.КадастровыйНомер; "ПометкаУдаления" = YesNo $b.ПометкаУдаления
  }
}

$premiseRows = New-Object System.Collections.Generic.List[object]
$unmatched = New-Object System.Collections.Generic.List[object]
$otherObjects = New-Object System.Collections.Generic.List[object]
foreach ($o in $objects) {
  if (Is-Building $o) { continue }
  if (-not (Is-Premise $o)) {
    $otherObjects.Add([pscustomobject]@{ "Ссылка" = $o.Ссылка; "Наименование" = Str $o.Наименование; "Тип" = Str $o.ТипСтр; "Категория" = Str $o.КатегорияСтр; "ПометкаУдаления" = YesNo $o.ПометкаУдаления })
    continue
  }
  $name = Str $o.Наименование
  $building = ""; $how = ""
  if ($o.Родитель -and $buildingIds.ContainsKey($o.Родитель)) { $building = $o.Родитель; $how = "Родитель" }
  elseif ($o.ЗданиеСсылка -and $buildingIds.ContainsKey($o.ЗданиеСсылка)) { $building = $o.ЗданиеСсылка; $how = "ЗданиеИЭтаж" }
  else {
    $k = Building-Key ($name + " " + (Str $o.ЗданиеИЭтажСтр))
    if ($k -and $buildingByKey.ContainsKey($k) -and $buildingByKey[$k] -ne "AMBIGUOUS") { $building = $buildingByKey[$k]; $how = "Наименование:$k" }
    elseif ($k -and -not $buildingByKey.ContainsKey($k) -and $k -match '^К(\d+)[А-ЯA-Z]$') {
      # «корпус 2 блок Б», а здания «Корпус 2Б» нет — пробуем «Корпус 2»
      $base = "К" + $Matches[1]
      if ($buildingByKey.ContainsKey($base) -and $buildingByKey[$base] -ne "AMBIGUOUS") { $building = $buildingByKey[$base]; $how = "Наименование:$base" }
    }
  }
  $floor = $null; $floorHow = ""
  if ($o.Этаж -and [int](NumValue $o.Этаж) -ne 0) { $floor = [int](NumValue $o.Этаж); $floorHow = "1С" }
  else { $parsed = Parse-Floor ($name + " " + (Str $o.ЗданиеИЭтажСтр)); if ($null -ne $parsed) { $floor = $parsed; $floorHow = "Наименование" } }
  $number = Str $o.НомерОбъекта
  if (-not $number) { $number = Parse-Number $name }
  if (-not $number) { $number = "б/н" }
  $area = if ($areaByObject.ContainsKey($o.Ссылка)) { $areaByObject[$o.Ссылка] } else { NumValue $o.Характеристика }
  $occ = $occupancy[$o.Ссылка]
  $row = [pscustomobject]@{
    "Ссылка" = $o.Ссылка; "Код" = Str $o.Код; "Здание" = $building; "Номер" = $number
    "Этаж" = $(if ($null -ne $floor) { [string]$floor } else { "" }); "Площадь" = $(if ($area) { NumText $area } else { "" })
    "Наименование" = $name; "Назначение" = $(if (Str $o.Назначение) { Str $o.Назначение } else { Str $o.ТипСтр })
    "Занято" = YesNo ($null -ne $occ); "ДатаОсвобождения" = $(if ($occ -and $occ.vacate) { DateText $occ.vacate } else { "" })
    # Пометка удаления — только реквизит 1С. «ДатаВыбытия» в этой конфигурации заполнена у всех помещений
    # (это дата выбытия объекта из фонда, а не пометка удаления): условие «ДатаВыбытия <= срез» давало
    # «Да» у всех 118 строк P-204. Дата выгружается отдельной колонкой; решение об архиве — за загрузчиком и УК.
    "ПометкаУдаления" = YesNo $o.ПометкаУдаления; "ДатаВыбытия" = DateText $o.ДатаВыбытия
    "ИсточникЗдания" = $how; "ИсточникЭтажа" = $floorHow
  }
  $premiseRows.Add($row)
  if (-not $building -or $null -eq $floor -or -not $area) {
    $reasons = @()
    if (-not $building) { $reasons += "здание не определено" }
    if ($null -eq $floor) { $reasons += "этаж не определён" }
    if (-not $area) { $reasons += "площадь 0 или пусто" }
    $unmatched.Add([pscustomobject]@{ "Ссылка" = $o.Ссылка; "Наименование" = $name; "ЗданиеИЭтаж" = Str $o.ЗданиеИЭтажСтр; "Причина" = ($reasons -join "; ") })
  }
}
Log ("Объекты аренды: зданий {0}, помещений {1}, прочих (земля/фасад/оборудование) {2}, требуют решения {3}" -f $buildings.Count, $premiseRows.Count, $otherObjects.Count, $unmatched.Count)

# ------------------------------------------------------------------ 3. Контрагенты и контакты
$cpText = @"
ВЫБРАТЬ
  К.Ссылка КАК Ссылка, К.Код КАК Код, К.Наименование КАК Наименование, К.НаименованиеПолное КАК НаименованиеПолное,
  ПРЕДСТАВЛЕНИЕ(К.ЮридическоеФизическоеЛицо) КАК ЮрФиз, К.ИНН КАК ИНН, К.КПП КАК КПП, К.РегистрационныйНомер КАК ОГРН,
  К.ПометкаУдаления КАК ПометкаУдаления, К.Комментарий КАК Комментарий
ИЗ Справочник.Контрагенты КАК К
ГДЕ НЕ К.ЭтоГруппа
"@
$counterparties = Invoke-1CQueryAny $buh @($cpText, ($cpText -replace 'ГДЕ НЕ К\.ЭтоГруппа', '')) @{} @("Ссылка") "Контрагенты"
$neededCp = @{}
foreach ($c in $contracts) { if ($c.Контрагент) { $neededCp[$c.Контрагент] = $true } }
if (-not $AllCounterparties) { $counterparties = @($counterparties | Where-Object { $neededCp.ContainsKey($_.Ссылка) }) }
$cpContacts = @{}
try { $cpContacts = Classify-Contacts (Read-Contacts $buh "Справочник.Контрагенты") "ВладелецКИ" }
catch { Log "Контактная информация контрагентов не прочитана: $(Get-InnerMessage $_)" "WARN" }
$cpById = @{}; $cpByInn = @{}
$counterpartyRows = foreach ($c in $counterparties) {
  $cpById[$c.Ссылка] = $c
  $inn = (Str $c.ИНН) -replace '\D', ''
  if ($inn) { if (-not $cpByInn.ContainsKey($inn)) { $cpByInn[$inn] = New-Object System.Collections.Generic.List[string] }; $cpByInn[$inn].Add($c.Ссылка) }
  $jf = (Str $c.ЮрФиз).ToLowerInvariant()
  $kind = if ($jf -like "*юрид*") { "ЮрЛицо" } elseif ($inn.Length -eq 12) { "ИП" } else { "ФизЛицо" }
  $ci = $cpContacts[$c.Ссылка]
  [pscustomobject]@{
    "Ссылка" = $c.Ссылка; "Код" = Str $c.Код; "Наименование" = Str $c.Наименование; "НаименованиеПолное" = Str $c.НаименованиеПолное
    "Вид" = $kind; "ИНН" = $inn; "КПП" = ((Str $c.КПП) -replace '\D', ''); "ОГРН" = ((Str $c.ОГРН) -replace '\D', '')
    "ЮрАдрес" = $(if ($ci) { $ci.legal } else { "" }); "ПочтовыйАдрес" = $(if ($ci) { $(if ($ci.postal) { $ci.postal } else { $ci.any }) } else { "" })
    "Телефоны" = $(if ($ci) { $ci.phones -join "; " } else { "" }); "Email" = $(if ($ci) { $ci.emails -join "; " } else { "" })
    "ПометкаУдаления" = YesNo $c.ПометкаУдаления; "Комментарий" = Str $c.Комментарий
  }
}

$contactsText = @"
ВЫБРАТЬ КЛ.Ссылка КАК Ссылка, КЛ.Наименование КАК ФИО, КЛ.Фамилия КАК Фамилия, КЛ.Имя КАК Имя, КЛ.Отчество КАК Отчество,
  КЛ.Должность КАК Должность, КЛ.ОбъектВладелец КАК Контрагент, КЛ.ПометкаУдаления КАК ПометкаУдаления
ИЗ Справочник.КонтактныеЛица КАК КЛ
ГДЕ КЛ.ОбъектВладелец ССЫЛКА Справочник.Контрагенты
"@
$contacts = Invoke-1CQuery $buh $contactsText @{} @("Ссылка", "Контрагент")
$clContacts = @{}
try { $clContacts = Classify-Contacts (Read-Contacts $buh "Справочник.КонтактныеЛица") "ВладелецКИ" }
catch { Log "Контактная информация контактных лиц не прочитана: $(Get-InnerMessage $_)" "WARN" }
$contactRows = foreach ($k in $contacts) {
  if (-not $cpById.ContainsKey($k.Контрагент)) { continue }
  $ci = $clContacts[$k.Ссылка]
  [pscustomobject]@{
    "Ссылка" = $k.Ссылка; "Контрагент" = $k.Контрагент; "ФИО" = Str $k.ФИО; "Фамилия" = Str $k.Фамилия; "Имя" = Str $k.Имя; "Отчество" = Str $k.Отчество
    "Должность" = Str $k.Должность; "Телефоны" = $(if ($ci) { $ci.phones -join "; " } else { "" }); "Email" = $(if ($ci) { $ci.emails -join "; " } else { "" })
    "ПометкаУдаления" = YesNo $k.ПометкаУдаления
  }
}

# ------------------------------------------------------------------ 4. Строки договоров, помещений, допсоглашений
$contractRows = foreach ($c in $contracts) {
  $prem = @()
  if ($premisesByContract.ContainsKey($c.Ссылка)) { $prem = @($premisesByContract[$c.Ссылка].Keys) }
  $start = $c.ДатаНачала
  if (-not ($start -is [datetime]) -or $start.Year -le 1) { if ($conclusionByContract.ContainsKey($c.Ссылка)) { $start = $conclusionByContract[$c.Ссылка].ДатаЗаключения } else { $start = $c.Дата } }
  $end = Contract-EndDate $c.Ссылка
  $sum = NumValue $c.СуммаДоговора; if (-not $sum) { $sum = NumValue $c.Сумма }
  $cur = Str $c.Валюта; if ($cur -match '^(руб|RUB|643)') { $cur = "RUB" }
  [pscustomobject]@{
    "Ссылка" = $c.Ссылка; "Код" = Str $c.Код; "Номер" = Str $c.Номер; "Дата" = DateText $c.Дата; "Организация" = Str $c.ОрганизацияИНН
    "Контрагент" = $c.Контрагент; "ВидДоговора" = $(if ($c.Арендный) { if ($c.Субаренда) { "Субаренда" } else { "Аренда" } } else { "СПокупателем" })
    "Помещения" = ($prem -join ";"); "ДатаНачала" = DateText $start; "ДатаОкончания" = $(if ($end) { DateText $end } else { "" })
    "ДатаРасторжения" = $(if ($terminationByContract.ContainsKey($c.Ссылка)) { DateText $terminationByContract[$c.Ссылка] } else { "" })
    "Статус" = ""; "СуммаВМесяц" = ""; "СуммаДоговора" = $(if ($sum) { NumText $sum } else { "" }); "Валюта" = $cur
    "Наименование" = Str $c.Наименование; "ВидДоговора1С" = Str $c.ВидСтр; "ДоговорЗакрыт" = YesNo $c.Закрыт
    "Действует" = YesNo (Contract-IsActive $c.Ссылка); "ПометкаУдаления" = YesNo $c.ПометкаУдаления
  }
}

# Ставки: последняя запись на (договор, объект) — информативно, в расчёт не идёт
$rates = @()
try {
  $rates = Invoke-1CQueryAny $buh @(
    "ВЫБРАТЬ С.Период КАК Период, С.Договор КАК Договор, С.ОбъектАренды КАК ОбъектАренды, С.Услуга КАК Услуга, ПРЕДСТАВЛЕНИЕ(С.Услуга) КАК УслугаСтр, С.Ставка КАК Ставка, ПРЕДСТАВЛЕНИЕ(С.СпособНачисления) КАК СпособНачисления, С.Площадь КАК Площадь, ПРЕДСТАВЛЕНИЕ(С.СтавкаНДС) КАК СтавкаНДС, С.СрокДействия КАК СрокДействия ИЗ РегистрСведений.АР_Ставки КАК С",
    "ВЫБРАТЬ ДАТАВРЕМЯ(1,1,1) КАК Период, С.Договор КАК Договор, С.ОбъектАренды КАК ОбъектАренды, С.Услуга КАК Услуга, ПРЕДСТАВЛЕНИЕ(С.Услуга) КАК УслугаСтр, С.Ставка КАК Ставка, ПРЕДСТАВЛЕНИЕ(С.СпособНачисления) КАК СпособНачисления, С.Площадь КАК Площадь, ПРЕДСТАВЛЕНИЕ(С.СтавкаНДС) КАК СтавкаНДС, С.СрокДействия КАК СрокДействия ИЗ РегистрСведений.АР_Ставки КАК С"
  ) @{} @("Договор", "ОбъектАренды", "Услуга") "Ставки"
} catch { Log "Ставки не прочитаны: $(Get-InnerMessage $_)" "WARN"; $Script:Errors.Add("Ставки: $(Get-InnerMessage $_)") }
$areaByContractObject = @{}
foreach ($r in ($rates | Sort-Object Период)) {
  if ($r.Договор -and $r.ОбъектАренды) { $a = NumValue $r.Площадь; if ($a) { $areaByContractObject["$($r.Договор)|$($r.ОбъектАренды)"] = $a } }
}

$contractPremiseRows = New-Object System.Collections.Generic.List[object]
foreach ($cid in $premisesByContract.Keys) {
  if (-not $contractById.ContainsKey($cid)) { continue }
  foreach ($oid in $premisesByContract[$cid].Keys) {
    $e = $premisesByContract[$cid][$oid]
    $a = $areaByContractObject["$cid|$oid"]
    $contractPremiseRows.Add([pscustomobject]@{
      "Договор" = $cid; "Помещение" = $oid; "Площадь" = $(if ($a) { NumText $a } else { "" })
      "ДатаНачала" = $(if ($e.start) { DateText $e.start } else { "" }); "ДатаОкончания" = $(if ($e.end) { DateText $e.end } else { "" })
    })
  }
}

$agreementRows = foreach ($a in $agreements) {
  if (-not $contractById.ContainsKey($a.Договор)) { continue }
  [pscustomobject]@{
    "Ссылка" = $a.Ссылка; "Договор" = $a.Договор; "Номер" = Str $a.Номер; "Дата" = DateText $a.Дата; "Содержание" = Str $a.Комментарий
    "ДатаНачала" = DateText $a.Дата; "НоваяДатаОкончания" = DateText $a.ДатаОкончания; "ПометкаУдаления" = YesNo $a.ПометкаУдаления
  }
}

$terminationRows = foreach ($t in $terminations) {
  if (-not $contractById.ContainsKey($t.Договор)) { continue }
  [pscustomobject]@{ "Ссылка" = $t.Ссылка; "Договор" = $t.Договор; "Номер" = Str $t.Номер; "Дата" = DateText $t.Дата; "ДатаОкончания" = DateText $t.ДатаОкончания; "НомерСоглашения" = Str $t.НомерСоглашения; "ДатаСоглашения" = DateText $t.ДатаСоглашения; "Комментарий" = Str $t.Комментарий }
}
$statusRows = foreach ($s in $statuses) {
  [pscustomobject]@{ "Договор" = $s.Договор; "ОбъектАренды" = $s.ОбъектАренды; "Услуга" = $s.Услуга; "УслугаНаименование" = Str $s.УслугаСтр; "ДатаНачала" = DateText $s.ДатаНачала; "ДатаОкончания" = DateText $s.ДатаОкончания; "Статус" = Str $s.Статус; "Счетчик" = $s.Счетчик; "Коэффициент" = NumText $s.Коэффициент }
}
$rateRows = foreach ($r in $rates) {
  [pscustomobject]@{ "Период" = DateText $r.Период; "Договор" = $r.Договор; "ОбъектАренды" = $r.ОбъектАренды; "Услуга" = $r.Услуга; "УслугаНаименование" = Str $r.УслугаСтр; "Ставка" = NumText $r.Ставка; "СпособНачисления" = Str $r.СпособНачисления; "Площадь" = NumText $r.Площадь; "СтавкаНДС" = Str $r.СтавкаНДС; "СрокДействия" = DateText $r.СрокДействия }
}

# ------------------------------------------------------------------ 5. Счётчики
$meters = @()
try { $meters = Invoke-1CQuery $buh "ВЫБРАТЬ С.Ссылка КАК Ссылка, С.Код КАК Код, С.Наименование КАК Наименование, С.МаркаСчетчика КАК Марка, С.НомерСчетчика КАК Номер, С.Комментарий КАК Комментарий, С.ПометкаУдаления КАК ПометкаУдаления ИЗ Справочник.АР_Счетчики КАК С" @{} @("Ссылка") }
catch { Log "Счётчики не прочитаны: $(Get-InnerMessage $_)" "WARN"; $Script:Errors.Add("Счётчики: $(Get-InnerMessage $_)") }
$meterLinks = @{}
foreach ($s in $statuses) {
  if (-not $s.Счетчик) { continue }
  if (-not $meterLinks.ContainsKey($s.Счетчик)) { $meterLinks[$s.Счетчик] = @{ objects = @{}; contracts = @{}; coef = "" } }
  if ($s.ОбъектАренды) { $meterLinks[$s.Счетчик].objects[$s.ОбъектАренды] = $true }
  if ($s.Договор) { $meterLinks[$s.Счетчик].contracts[$s.Договор] = $true }
  $cf = NumText $s.Коэффициент; if ($cf) { $meterLinks[$s.Счетчик].coef = $cf }
}
$meterRows = foreach ($m in $meters) {
  $l = $meterLinks[$m.Ссылка]
  [pscustomobject]@{
    "Ссылка" = $m.Ссылка; "Код" = Str $m.Код; "Наименование" = Str $m.Наименование; "Марка" = Str $m.Марка; "НомерСчетчика" = Str $m.Номер
    "ОбъектыАренды" = $(if ($l) { @($l.objects.Keys) -join ";" } else { "" }); "Договоры" = $(if ($l) { @($l.contracts.Keys) -join ";" } else { "" })
    "КоэффициентОтнесения" = $(if ($l) { $l.coef } else { "" }); "Комментарий" = Str $m.Комментарий; "ПометкаУдаления" = YesNo $m.ПометкаУдаления
  }
}

# ------------------------------------------------------------------ 6. Запись пакетов S2
$h = @{
  cp = @("Ссылка", "Код", "Наименование", "НаименованиеПолное", "Вид", "ИНН", "КПП", "ОГРН", "ЮрАдрес", "ПочтовыйАдрес", "Телефоны", "Email", "ПометкаУдаления", "Комментарий")
  cl = @("Ссылка", "Контрагент", "ФИО", "Фамилия", "Имя", "Отчество", "Должность", "Телефоны", "Email", "ПометкаУдаления")
  bl = @("Ссылка", "Код", "Наименование", "Адрес", "ОбщаяПлощадь", "Этажность", "КадастровыйНомер", "ПометкаУдаления")
  pr = @("Ссылка", "Код", "Здание", "Номер", "Этаж", "Площадь", "Наименование", "Назначение", "Занято", "ДатаОсвобождения", "ПометкаУдаления", "ИсточникЗдания", "ИсточникЭтажа", "ДатаВыбытия")
  ct = @("Ссылка", "Код", "Номер", "Дата", "Организация", "Контрагент", "ВидДоговора", "Помещения", "ДатаНачала", "ДатаОкончания", "ДатаРасторжения", "Статус", "СуммаВМесяц", "СуммаДоговора", "Валюта", "Наименование", "ВидДоговора1С", "ДоговорЗакрыт", "Действует", "ПометкаУдаления")
  cp2 = @("Договор", "Помещение", "Площадь", "ДатаНачала", "ДатаОкончания")
  ag = @("Ссылка", "Договор", "Номер", "Дата", "Содержание", "ДатаНачала", "НоваяДатаОкончания", "ПометкаУдаления")
}
Save-CsvPackage "P-201" "S2" "Контрагенты" "Контрагенты" $h.cp $counterpartyRows "" "Только контрагенты выгруженных договоров (аренда и «С покупателем»)"
Save-CsvPackage "P-202" "S2" "Контактные лица" "КонтактныеЛица" $h.cl $contactRows "Контрагент → P-201"
Save-CsvPackage "P-203" "S2" "Здания" "Здания" $h.bl $buildingRows "" "АР_ОбъектыАренды: Тип = Здание, пустой Родитель"
Save-CsvPackage "P-204" "S2" "Помещения" "Помещения" $h.pr $premiseRows "Здание → P-203" "Этаж/корпус при пустых реквизитах разобраны из наименования (колонки ИсточникЗдания/ИсточникЭтажа); занятость — по АР_СтатусыОбъектовАренды и расторжениям на дату среза"
Save-CsvPackage "P-205" "S2" "Договоры" "Договоры" $h.ct $contractRows "Контрагент → P-201; Помещения → P-204" "Аренда: АР_АрендныйДоговор = Истина. «СПокупателем»: вид «С покупателем» без признака аренды — для проверки релевантности, как аренда не загружается. Поставщики исключены."
Save-CsvPackage "P-206" "S2" "Иное" "ПомещенияПоДоговорам" $h.cp2 $contractPremiseRows "Договор → P-205; Помещение → P-204" "Помещения по договорам (АР_СтатусыОбъектовАренды, ТЧ АР_ОбъектыНедвижимости)"
Save-CsvPackage "P-207" "S2" "Дополнительные соглашения" "ДопСоглашения" $h.ag $agreementRows "Договор → P-205"
Save-CsvPackage "P-208" "S2" "Иное" "Расторжения" @("Ссылка", "Договор", "Номер", "Дата", "ДатаОкончания", "НомерСоглашения", "ДатаСоглашения", "Комментарий") $terminationRows "Договор → P-205" "Расторжения договоров аренды (проведённые)"
Save-CsvPackage "P-209" "S2" "Иное" "СтатусыОбъектов" @("Договор", "ОбъектАренды", "Услуга", "УслугаНаименование", "ДатаНачала", "ДатаОкончания", "Статус", "Счетчик", "Коэффициент") $statusRows "Договор → P-205; ОбъектАренды → P-204" "Статусы объектов аренды (регистр полностью)"
Save-CsvPackage "P-210" "S2" "Иное" "Ставки" @("Период", "Договор", "ОбъектАренды", "Услуга", "УслугаНаименование", "Ставка", "СпособНачисления", "Площадь", "СтавкаНДС", "СрокДействия") $rateRows "Договор → P-205; ОбъектАренды → P-204" "Ставки аренды (информативно)"
Save-CsvPackage "P-211" "S2" "Иное" "Счетчики" @("Ссылка", "Код", "Наименование", "Марка", "НомерСчетчика", "ОбъектыАренды", "Договоры", "КоэффициентОтнесения", "Комментарий", "ПометкаУдаления") $meterRows "ОбъектыАренды → P-204; Договоры → P-205" "Приборы учёта (АР_Счетчики) со связями из статусов объектов"
Save-CsvPackage "P-212" "S2" "Иное" "ПрочиеОбъектыАренды" @("Ссылка", "Наименование", "Тип", "Категория", "ПометкаУдаления") $otherObjects "" "Земля, фасады, оборудование — не помещения, на платформу не переносятся"
Save-ServiceCsv "Помещения-требуют-решения.csv" @("Ссылка", "Наименование", "ЗданиеИЭтаж", "Причина") $unmatched

# ------------------------------------------------------------------ 7. Присоединённые файлы договоров БП (89)
$buhFilesDir = Join-Path $DirS2 "P-213_S2_Документы"
$buhFileRows = New-Object System.Collections.Generic.List[object]
try {
  $attached = Invoke-1CQuery $buh @"
ВЫБРАТЬ Ф.Ссылка КАК Ссылка, Ф.ВладелецФайла КАК Договор, Ф.Наименование КАК Наименование, Ф.Расширение КАК Расширение, Ф.Размер КАК Размер,
  ПРЕДСТАВЛЕНИЕ(Ф.ТипХраненияФайла) КАК ТипХранения, Ф.ПутьКФайлу КАК ПутьКФайлу, Ф.Том КАК Том, Ф.ПометкаУдаления КАК ПометкаУдаления
ИЗ Справочник.ДоговорыКонтрагентовПрисоединенныеФайлы КАК Ф
ГДЕ НЕ Ф.ПометкаУдаления
"@ @{} @("Ссылка", "Договор", "Том")
  $volumes = Get-VolumePaths $buh
  $attachedTotal = ($attached | Measure-Object -Property Размер -Sum).Sum
  Log ("Присоединённые файлы договоров БП: {0} шт., {1:N1} МБ" -f $attached.Count, ($attachedTotal / 1MB))
  if ($WithScans) {
    New-Item -ItemType Directory -Force -Path $buhFilesDir | Out-Null
    foreach ($f in $attached) {
      if (-not $contractById.ContainsKey($f.Договор)) { continue }
      $ext = (Str $f.Расширение).TrimStart('.')
      $fileName = "{0}_{1}{2}" -f $f.Ссылка.Substring(0, 8), (Safe-FileName (Str $f.Наименование)), $(if ($ext) { ".$ext" } else { "" })
      $target = Join-Path $buhFilesDir $fileName
      $ok = $false
      $fileRef = $null
      try { $fileRef = Ref-ByGuid $buh "ДоговорыКонтрагентовПрисоединенныеФайлы" $f.Ссылка } catch { Log "Ссылка на файл $($f.Ссылка) не получена: $(Get-InnerMessage $_)" "WARN" }
      if ($fileRef) {
        try {
          $q = Invoke-1CQuery $buh "ВЫБРАТЬ Ф.ФайлХранилище КАК Хранилище ИЗ Справочник.ДоговорыКонтрагентовПрисоединенныеФайлы КАК Ф ГДЕ Ф.Ссылка = &Ссылка" @{ Ссылка = $fileRef }
          if ($q.Count) { $ok = Save-StorageValue $q[0].Хранилище $target }
        } catch { }
        if (-not $ok) {
          try {
            $q = Invoke-1CQuery $buh "ВЫБРАТЬ Д.ДвоичныеДанныеФайла КАК Хранилище ИЗ РегистрСведений.ДвоичныеДанныеФайлов КАК Д ГДЕ Д.Файл = &Ссылка" @{ Ссылка = $fileRef }
            if ($q.Count) { $ok = Save-StorageValue $q[0].Хранилище $target }
          } catch { }
        }
        Release $fileRef
      }
      if (-not $ok -and $f.Том -and $volumes.ContainsKey($f.Том) -and (Str $f.ПутьКФайлу)) {
        $src = Join-Path $volumes[$f.Том] (Str $f.ПутьКФайлу)
        if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $target -Force; $ok = $true }
      }
      if ($ok) {
        $buhFileRows.Add([pscustomobject]@{ "ИмяФайла" = $fileName; "ВидДокумента" = "договор"; "Номер" = Str $contractById[$f.Договор].Номер; "Дата" = DateText $contractById[$f.Договор].Дата; "Договор" = $f.Договор; "Комментарий" = Str $f.Наименование; "SHA256" = (Sha256File $target); "ИсходныйGUID" = $f.Ссылка })
      } else {
        Log "Файл $($f.Ссылка) договора не получен (тип хранения: $(Str $f.ТипХранения))" "WARN"
        $Script:Errors.Add("Файл БП $($f.Ссылка): не получен")
      }
    }
    Write-Csv (Join-Path $buhFilesDir "Опись.csv") @("ИмяФайла", "ВидДокумента", "Номер", "Дата", "Договор", "Комментарий", "SHA256", "ИсходныйGUID") $buhFileRows | Out-Null
    $size = [math]::Round(((Get-ChildItem -LiteralPath $buhFilesDir -File | Measure-Object Length -Sum).Sum) / 1MB, 2)
    Register-Package "P-213" "S2" "Документы (файлы)" "PDF, JPG и др." "S2/P-213_S2_Документы" $buhFileRows.Count $buhFileRows.Count $size "Договор → P-205" "Присоединённые файлы договоров БП; опись — Опись.csv в папке"
  }
} catch { Log "Присоединённые файлы договоров БП не прочитаны: $(Get-InnerMessage $_)" "WARN"; $Script:Errors.Add("Файлы БП: $(Get-InnerMessage $_)") }

Release $meta
Release $buh; $buh = $null
[GC]::Collect(); [GC]::WaitForPendingFinalizers()

# =================================================================== ukdoc83
$docConfig = ""
if (-not $SkipDocBase) {
  $doc = Connect-1C $DocBase $DocCredential
  Log "Подключено к $Server/$DocBase"
  $dmeta = ComGet $doc "Метаданные"
  $docConfig = "{0} {1}" -f (Str (ComGet $dmeta "Синоним")), (Str (ComGet $dmeta "Версия"))
  Log "Конфигурация ДО: $docConfig"
  Release $dmeta

  $kinds = @("Договор", "Дополнительное соглашение", "Акт возврата (окончание договора)")
  $docsText = @"
ВЫБРАТЬ
  Д.Ссылка КАК Ссылка, Д.ВидДокумента.Наименование КАК Вид, Д.РегистрационныйНомер КАК Номер, Д.ДатаРегистрации КАК ДатаРегистрации,
  Д.ДатаПодписания КАК ДатаПодписания, Д.ДатаСоздания КАК ДатаСоздания, Д.Заголовок КАК Заголовок, Д.Содержание КАК Содержание,
  Д.Контрагент КАК Контрагент, Д.Контрагент.ИНН КАК ИНН, Д.Контрагент.Наименование КАК КонтрагентНаименование,
  Д.ДатаНачалаДействия КАК ДатаНачала, Д.ДатаОкончанияДействия КАК ДатаОкончания, Д.Бессрочный КАК Бессрочный, Д.НеДействует КАК НеДействует,
  Д.Сумма КАК Сумма, Д.Организация.ИНН КАК ОрганизацияИНН, Д.ПометкаУдаления КАК ПометкаУдаления
ИЗ Справочник.ВнутренниеДокументы КАК Д
ГДЕ Д.ВидДокумента.Наименование В (&Виды)
"@
  $arr = ComCall $doc "NewObject" @("Массив")
  foreach ($k in $kinds) { [void](ComCall $arr "Добавить" @($k)) }
  $docs = Invoke-1CQuery $doc $docsText @{ Виды = $arr } @("Ссылка", "Контрагент")
  Log ("Документы ДО трёх видов: {0}" -f $docs.Count)

  # Дополнительные контрагенты из ТЧ
  $extraInn = @{}
  try {
    $tch = Invoke-1CQuery $doc "ВЫБРАТЬ Т.Ссылка КАК Документ, Т.Контрагент.ИНН КАК ИНН ИЗ Справочник.ВнутренниеДокументы.Контрагенты КАК Т ГДЕ Т.Ссылка.ВидДокумента.Наименование В (&Виды)" @{ Виды = $arr } @("Документ")
    foreach ($r in $tch) { $inn = (Str $r.ИНН) -replace '\D', ''; if ($inn) { if (-not $extraInn.ContainsKey($r.Документ)) { $extraInn[$r.Документ] = @() }; $extraInn[$r.Документ] += $inn } }
  } catch { Log "ТЧ Контрагенты документов ДО не прочитана: $(Get-InnerMessage $_)" "WARN" }

  # Индексы договоров БП: ИНН → договоры; (ИНН, номер) → договоры
  $contractsByInn = @{}
  foreach ($c in $contracts) {
    $cp = $cpById[$c.Контрагент]; if (-not $cp) { continue }
    $inn = (Str $cp.ИНН) -replace '\D', ''; if (-not $inn) { continue }
    if (-not $contractsByInn.ContainsKey($inn)) { $contractsByInn[$inn] = New-Object System.Collections.Generic.List[object] }
    $contractsByInn[$inn].Add($c)
  }
  $agreementsByContract = @{}
  foreach ($a in $agreements) { if ($a.Договор) { if (-not $agreementsByContract.ContainsKey($a.Договор)) { $agreementsByContract[$a.Договор] = New-Object System.Collections.Generic.List[object] }; $agreementsByContract[$a.Договор].Add($a) } }

  function Parse-NumDate([string]$text) {
    # «№ 51/12-2020 от 01.01.2020»
    $res = @{ number = ""; date = $null; parentNumber = ""; parentDate = $null }
    if (-not $text) { return $res }
    $m = [regex]::Matches($text, '№\s*([^\s,;]+)\s*(?:от\s*(\d{1,2}\.\d{1,2}\.\d{2,4}))?')
    if ($m.Count -ge 1) {
      $res.number = $m[0].Groups[1].Value
      if ($m[0].Groups[2].Success) { $res.date = Parse-RuDate $m[0].Groups[2].Value }
    }
    $p = [regex]::Match($text, 'к\s+договор\w*\s*(?:аренды\s*)?№\s*([^\s,;]+)\s*(?:от\s*(\d{1,2}\.\d{1,2}\.\d{2,4}))?', 'IgnoreCase')
    if ($p.Success) { $res.parentNumber = $p.Groups[1].Value; if ($p.Groups[2].Success) { $res.parentDate = Parse-RuDate $p.Groups[2].Value } }
    return $res
  }
  function Parse-RuDate([string]$s) {
    $d = [datetime]::MinValue
    foreach ($fmt in @("d.M.yyyy", "dd.MM.yyyy", "d.M.yy", "dd.MM.yy")) { if ([datetime]::TryParseExact($s, $fmt, $Inv, 0, [ref]$d)) { return $d } }
    return $null
  }

  function Match-Contract([string[]]$inns, [string]$number, $date) {
    $n = Normalize-Number $number
    $candidates = New-Object System.Collections.Generic.List[object]
    foreach ($inn in $inns) { if ($contractsByInn.ContainsKey($inn)) { foreach ($c in $contractsByInn[$inn]) { $candidates.Add($c) } } }
    if ($candidates.Count -eq 0) { return @{ contract = $null; how = "нет договоров по ИНН" } }
    if ($n) {
      $byNumber = @($candidates | Where-Object { (Normalize-Number (Str $_.Номер)) -eq $n })
      if ($date) {
        $exact = @($byNumber | Where-Object { $_.Дата -is [datetime] -and $_.Дата.Date -eq $date.Date })
        if ($exact.Count -eq 1) { return @{ contract = $exact[0]; how = "ИНН+номер+дата" } }
      }
      if ($byNumber.Count -eq 1) { return @{ contract = $byNumber[0]; how = "ИНН+номер" } }
      if ($byNumber.Count -gt 1) { return @{ contract = $null; how = "неоднозначно: $($byNumber.Count) договоров с номером" } }
    }
    if ($date) {
      $byDate = @($candidates | Where-Object { $_.Дата -is [datetime] -and $_.Дата.Date -eq $date.Date })
      if ($byDate.Count -eq 1) { return @{ contract = $byDate[0]; how = "ИНН+дата" } }
    }
    $rental = @($candidates | Where-Object { $_.Арендный })
    if ($rental.Count -eq 1) { return @{ contract = $null; how = "кандидат по ИНН: $($rental[0].Номер) (не подтверждено)" } }
    return @{ contract = $null; how = "не сопоставлено ($($candidates.Count) договоров у ИНН)" }
  }

  $matchRows = New-Object System.Collections.Generic.List[object]
  $docInfo = @{}
  foreach ($d in $docs) {
    $inns = @(((Str $d.ИНН) -replace '\D', ''))
    if ($extraInn.ContainsKey($d.Ссылка)) { $inns += $extraInn[$d.Ссылка] }
    $inns = @($inns | Where-Object { $_ } | Select-Object -Unique)
    $title = Str $d.Заголовок
    $parsed = Parse-NumDate $title
    $kind = Str $d.Вид
    $date = $d.ДатаПодписания; if (-not ($date -is [datetime]) -or $date.Year -le 1) { $date = $d.ДатаРегистрации }
    if (-not ($date -is [datetime]) -or $date.Year -le 1) { $date = $parsed.date }
    $number = Str $d.Номер
    $contract = $null; $agreement = $null; $how = ""
    if ($kind -eq "Договор") {
      $r = Match-Contract $inns $number $date
      if (-not $r.contract -and $parsed.number) { $r2 = Match-Contract $inns $parsed.number $parsed.date; if ($r2.contract) { $r = $r2; $r.how = "заголовок: " + $r2.how } }
      $contract = $r.contract; $how = $r.how
    } else {
      $pn = $parsed.parentNumber; $pd = $parsed.parentDate
      if ($pn) { $r = Match-Contract $inns $pn $pd; $contract = $r.contract; $how = "родитель из заголовка: " + $r.how }
      else { $r = Match-Contract $inns "" $null; $how = "номер договора в заголовке не найден; " + $r.how }
      if ($contract -and $kind -eq "Дополнительное соглашение" -and $agreementsByContract.ContainsKey($contract.Ссылка)) {
        $an = Normalize-Number $(if ($number) { $number } else { $parsed.number })
        $cand = @($agreementsByContract[$contract.Ссылка] | Where-Object { (Normalize-Number (Str $_.Номер)) -eq $an -or ($date -and $_.Дата.Date -eq $date.Date) })
        if ($cand.Count -eq 1) { $agreement = $cand[0] }
      }
    }
    $cpGuid = ""
    foreach ($inn in $inns) { if ($cpByInn.ContainsKey($inn) -and $cpByInn[$inn].Count -eq 1) { $cpGuid = $cpByInn[$inn][0]; break } }
    $active = $contract -and (Contract-IsActive $contract.Ссылка)
    $docInfo[$d.Ссылка] = @{ doc = $d; contract = $contract; agreement = $agreement; counterparty = $cpGuid; active = $active; date = $date; kind = $kind }
    $matchRows.Add([pscustomobject]@{
      "ДокументДО" = $d.Ссылка; "Вид" = $kind; "Номер" = $number; "Дата" = DateText $date; "Заголовок" = $title; "ИНН" = ($inns -join ";")
      "ДоговорБП" = $(if ($contract) { $contract.Ссылка } else { "" }); "НомерДоговораБП" = $(if ($contract) { Str $contract.Номер } else { "" })
      "ДопСоглашениеБП" = $(if ($agreement) { $agreement.Ссылка } else { "" }); "КонтрагентБП" = $cpGuid; "Способ" = $how
      "ДоговорДействует" = YesNo $active; "ПометкаУдаления" = YesNo $d.ПометкаУдаления
    })
  }
  Save-ServiceCsv "Сопоставление-ДО-БП.csv" @("ДокументДО", "Вид", "Номер", "Дата", "Заголовок", "ИНН", "ДоговорБП", "НомерДоговораБП", "ДопСоглашениеБП", "КонтрагентБП", "Способ", "ДоговорДействует", "ПометкаУдаления") $matchRows
  $matched = @($matchRows | Where-Object { $_.ДоговорБП }).Count
  Log ("Сопоставлено с договорами БП: {0} из {1}" -f $matched, $matchRows.Count)

  # Файлы документов: только текущая версия
  $filesText = @"
ВЫБРАТЬ
  Ф.Ссылка КАК Ссылка, Ф.ВладелецФайла КАК Документ, Ф.Наименование КАК Наименование, Ф.ТекущаяВерсия КАК Версия,
  Ф.ТекущаяВерсияРасширение КАК Расширение, Ф.ТекущаяВерсияРазмер КАК Размер, Ф.ТекущаяВерсияПутьКФайлу КАК ПутьКФайлу,
  Ф.ТекущаяВерсияТом КАК Том, Ф.ПометкаУдаления КАК ПометкаУдаления
ИЗ Справочник.Файлы КАК Ф
ГДЕ НЕ Ф.ПометкаУдаления
  И Ф.ВладелецФайла ССЫЛКА Справочник.ВнутренниеДокументы
  И Ф.ВладелецФайла.ВидДокумента.Наименование В (&Виды)
"@
  $files = Invoke-1CQuery $doc $filesText @{ Виды = $arr } @("Ссылка", "Документ", "Версия", "Том")
  $selected = @($files | Where-Object { $docInfo.ContainsKey($_.Документ) -and ((-not $OnlyActive) -or $docInfo[$_.Документ].active) })
  $selectedIds = New-Object 'System.Collections.Generic.HashSet[string]'
  foreach ($f in $selected) { [void]$selectedIds.Add($f.Ссылка) }
  $plannedMb = [math]::Round((($selected | Measure-Object -Property Размер -Sum).Sum) / 1MB, 1)
  $allMb = [math]::Round((($files | Measure-Object -Property Размер -Sum).Sum) / 1MB, 1)
  Log ("Файлов ДО (текущие версии): всего {0} ({1} МБ); к выгрузке {2} ({3} МБ), режим OnlyActive={4}" -f $files.Count, $allMb, $selected.Count, $plannedMb, $OnlyActive)

  $planRows = foreach ($f in $files) {
    $i = $docInfo[$f.Документ]
    [pscustomobject]@{ "Файл" = $f.Ссылка; "Документ" = $f.Документ; "Вид" = $(if ($i) { $i.kind } else { "" }); "Имя" = Str $f.Наименование; "Расширение" = Str $f.Расширение; "РазмерБайт" = NumText $f.Размер; "ДоговорБП" = $(if ($i -and $i.contract) { $i.contract.Ссылка } else { "" }); "Действует" = YesNo ($i -and $i.active); "Выгружается" = YesNo ($selectedIds.Contains($f.Ссылка)) }
  }
  Save-ServiceCsv "План-файлов-ДО.csv" @("Файл", "Документ", "Вид", "Имя", "Расширение", "РазмерБайт", "ДоговорБП", "Действует", "Выгружается") $planRows

  if ($WithScans) {
    $docsDir = Join-Path $DirS5 "P-301_S5_ДокументыДО"
    New-Item -ItemType Directory -Force -Path $docsDir | Out-Null
    $volumes = Get-VolumePaths $doc
    $inventory = New-Object System.Collections.Generic.List[object]
    $byHash = @{}
    $n = 0
    foreach ($f in $selected) {
      $n++
      if ($n % 100 -eq 0) { Log ("  файлы ДО: {0} / {1}" -f $n, $selected.Count) }
      $i = $docInfo[$f.Документ]
      $sub = Join-Path $docsDir $f.Документ.Substring(0, 8)
      New-Item -ItemType Directory -Force -Path $sub | Out-Null
      $ext = (Str $f.Расширение).TrimStart('.')
      $fileName = "{0}_{1}{2}" -f $f.Ссылка.Substring(0, 8), (Safe-FileName (Str $f.Наименование)), $(if ($ext) { ".$ext" } else { "" })
      $target = Join-Path $sub $fileName
      $ok = $false
      try {
        if ($f.Версия) {
          $ref = Ref-ByGuid $doc "ВерсииФайлов" $f.Версия
          $q = Invoke-1CQuery $doc "ВЫБРАТЬ Д.ДвоичныеДанныеФайла КАК Хранилище ИЗ РегистрСведений.ДвоичныеДанныеФайлов КАК Д ГДЕ Д.Файл = &Ссылка" @{ Ссылка = $ref }
          if ($q.Count) { $ok = Save-StorageValue $q[0].Хранилище $target }
          Release $ref
        }
        if (-not $ok) {
          $ref = Ref-ByGuid $doc "Файлы" $f.Ссылка
          $q = Invoke-1CQuery $doc "ВЫБРАТЬ Д.ДвоичныеДанныеФайла КАК Хранилище ИЗ РегистрСведений.ДвоичныеДанныеФайлов КАК Д ГДЕ Д.Файл = &Ссылка" @{ Ссылка = $ref }
          if ($q.Count) { $ok = Save-StorageValue $q[0].Хранилище $target }
          Release $ref
        }
      } catch { Log "Файл $($f.Ссылка): $(Get-InnerMessage $_)" "WARN" }
      if (-not $ok -and $f.Том -and $volumes.ContainsKey($f.Том) -and (Str $f.ПутьКФайлу)) {
        $src = Join-Path $volumes[$f.Том] (Str $f.ПутьКФайлу)
        if (Test-Path -LiteralPath $src) { Copy-Item -LiteralPath $src -Destination $target -Force; $ok = $true }
      }
      if (-not $ok) {
        $Script:Errors.Add("Файл ДО $($f.Ссылка) (документ $($f.Документ)): двоичные данные не получены")
        continue
      }
      $hash = Sha256File $target
      $dup = ""
      if ($byHash.ContainsKey($hash)) { $dup = $byHash[$hash] } else { $byHash[$hash] = ($target.Substring($docsDir.Length + 1)) }
      $dk = switch ($i.kind) { "Договор" { "договор" } "Дополнительное соглашение" { "допсоглашение" } default { "акт" } }
      $inventory.Add([pscustomobject]@{
        "ИмяФайла" = $target.Substring($docsDir.Length + 1); "ВидДокумента" = $dk; "Номер" = Str $i.doc.Номер; "Дата" = DateText $i.date
        "Договор" = $(if ($i.contract) { $i.contract.Ссылка } else { "" }); "ДопСоглашение" = $(if ($i.agreement) { $i.agreement.Ссылка } else { "" })
        "Контрагент" = $i.counterparty; "Комментарий" = Str $i.doc.Заголовок; "SHA256" = $hash; "ДубльФайла" = $dup
        "ДокументДО" = $f.Документ; "ФайлДО" = $f.Ссылка; "ВерсияДО" = $f.Версия
      })
    }
    Write-Csv (Join-Path $docsDir "Опись.csv") @("ИмяФайла", "ВидДокумента", "Номер", "Дата", "Договор", "ДопСоглашение", "Контрагент", "Комментарий", "SHA256", "ДубльФайла", "ДокументДО", "ФайлДО", "ВерсияДО") $inventory | Out-Null
    # Сверка описи с диском: запись в опись делается после записи файла, но без этой проверки потерянный
    # файл (антивирус, занятый том, сбой копирования) остался бы только в описи и «в реестре выгруженным»
    $missingOnDisk = 0
    foreach ($row in $inventory) {
      $rel = [string]$row.ИмяФайла
      if (-not (Test-Path -LiteralPath (Join-Path $docsDir $rel))) {
        $missingOnDisk++
        $Script:Errors.Add("Файл ДО $($row.ФайлДО) (документ $($row.ДокументДО)): в описи есть, на диске нет")
      }
    }
    if ($missingOnDisk) { Log ("Файлов ДО в описи, но не на диске: {0} (см. manifest.json)" -f $missingOnDisk) "WARN" }
    $size = [math]::Round(((Get-ChildItem -LiteralPath $docsDir -File -Recurse | Measure-Object Length -Sum).Sum) / 1MB, 2)
    Register-Package "P-301" "S5" "Документы (файлы)" "PDF, JPG, DOCX и др." "S5/P-301_S5_ДокументыДО" $inventory.Count $inventory.Count $size "Договор → P-205; ДопСоглашение → P-207; Контрагент → P-201" ("Документооборот: Договор, Дополнительное соглашение, Акт возврата; только текущие версии; OnlyActive={0}; опись — Опись.csv" -f $OnlyActive)
    Log ("Выгружено файлов ДО: {0}, {1} МБ" -f $inventory.Count, $size)
  }
  Release $arr
  Release $doc; $doc = $null
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}

# =================================================================== реестр и manifest
$head = { param($title) @(, @($title)) + @(, @("Выгрузка скриптом export-1c-uk-etro.ps1 $Script:Version, дата среза $SnapshotText. Файл содержит описание пакетов, без персональных данных.")) + @(, @()) }
$sourcesSheet = New-Object System.Collections.Generic.List[object]
foreach ($r in (& $head "Источники данных")) { $sourcesSheet.Add($r) }
$sourcesSheet.Add(@("ID источника", "Наименование источника", "Тип источника", "Конфигурация 1С и версия (для баз 1С)", "Организация (юрлицо) в базе", "Период данных: с", "Период данных: по", "Главный источник для видов данных"))
$sourcesSheet.Add(@("S2", "1С: УК ЭТРО ($BuhBase на $Server)", "База 1С", $BuhConfig, "УК ЭТРО ООО, ИНН $OrganizationInn", "", $SnapshotDate.ToString("dd.MM.yyyy"), "Контрагенты, помещения, договоры, допсоглашения"))
if (-not $SkipDocBase) { $sourcesSheet.Add(@("S5", "1С: Документооборот УК ($DocBase на $Server)", "Файлы", $docConfig, "ООО «УК ЭТРО», ИНН $OrganizationInn", "", $SnapshotDate.ToString("dd.MM.yyyy"), "Сканы договоров, допсоглашений, актов возврата")) }

$packagesSheet = New-Object System.Collections.Generic.List[object]
foreach ($r in (& $head "Пакеты выгрузок")) { $packagesSheet.Add($r) }
$packagesSheet.Add(@("ID пакета", "ID источника", "Вид данных", "Формат", "Кодировка", "Имя файла, папки или маска", "Период данных: с", "Период данных: по", "Дата среза (на какую дату выгружено)", "Количество записей", "Количество файлов", "Размер, МБ", "Идентификатор записи", "Ссылки на другие пакеты (поле → пакет)", "Ответственный", "Дата передачи", "Комментарий Заказчика", "SHA-256 (Исполнитель)", "Статус приёма (Исполнитель)", "Прочитано записей (Исполнитель)", "Расхождение: прочитано − заявлено", "Комментарий Исполнителя"))
foreach ($p in $Script:Packages) {
  $packagesSheet.Add(@($p.Id, $p.Source, $p.Kind, $p.Format, $p.Encoding, $p.File, "", "", $SnapshotDate.ToString("dd.MM.yyyy"), $p.Records, $p.Files, $p.SizeMb, "Ссылка (GUID)", $(if ($p.Links) { $p.Links } else { "—" }), "", "", $p.Comment))
}
$fieldsSheet = New-Object System.Collections.Generic.List[object]
foreach ($r in (& $head "Поля пакетов")) { $fieldsSheet.Add($r) }
$fieldsSheet.Add(@("ID пакета", "Поле (колонка) в выгрузке", "Что содержит", "Пример значения", "Обязательное", "Роль в связях", "Поле платформы (Исполнитель)"))
$fieldsSheet.Add(@("P-204", "ИсточникЗдания", "Откуда взята связь с зданием: Родитель, ЗданиеИЭтаж или разбор наименования", "Наименование:К2Б", "Нет", "Служебное", ""))
$fieldsSheet.Add(@("P-204", "ДатаВыбытия", "Дата выбытия объекта из фонда по 1С; заполнена у всех помещений, признаком удаления не является", "2024-05-31", "Нет", "Служебное", ""))
$fieldsSheet.Add(@("P-205", "Действует", "Договор действует на дату среза (не расторгнут, срок не истёк)", "Да", "Нет", "Служебное", ""))

$sheets = New-Object System.Collections.Specialized.OrderedDictionary
$sheets["Источники"] = $sourcesSheet
$sheets["Пакеты"] = $packagesSheet
$sheets["Поля пакетов"] = $fieldsSheet
$registryPath = Join-Path $Root "Реестр-выгрузок.xlsx"
Write-Xlsx $registryPath $sheets
Log "Реестр: $registryPath"

$manifest = [ordered]@{
  script = "export-1c-uk-etro.ps1"; version = $Script:Version; snapshot = $SnapshotText; createdAt = (Get-Date).ToString("o")
  server = $Server; buhBase = $BuhBase; docBase = $(if ($SkipDocBase) { "" } else { $DocBase }); withScans = [bool]$WithScans; onlyActive = $OnlyActive
  buhConfig = $BuhConfig; docConfig = $docConfig; packages = $Script:Manifest; errors = $Script:Errors
}
[IO.File]::WriteAllText((Join-Path $DirService "manifest.json"), ($manifest | ConvertTo-Json -Depth 5), $Utf8)

Write-Host ""
Write-Host "Готово: $Root" -ForegroundColor Green
Write-Host ("Пакетов: {0}; ошибок/предупреждений по данным: {1} (см. _service\export.log и manifest.json)" -f $Script:Packages.Count, $Script:Errors.Count)
Write-Host "Проверка загрузчиком (на рабочем месте с проектом):"
Write-Host ("  node node_modules\tsx\dist\cli.mjs scripts\migrate\cli.ts check --registry ""{0}"" --rental-kinds ""Аренда;Субаренда""" -f $registryPath)
