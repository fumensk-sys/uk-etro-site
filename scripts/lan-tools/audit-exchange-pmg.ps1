<#
.SYNOPSIS
  Read-only обследование Microsoft Exchange (192.168.10.4) и Proxmox Mail Gateway (192.168.10.5)
  перед настройкой файлово-почтового коннектора УК «ЭТРО» (ТЗ № 2, п. 2.6, 3.3.6, 3.6).

.DESCRIPTION
  Скрипт НИЧЕГО НЕ МЕНЯЕТ: только сетевые проверки, чтение баннеров SMTP (EHLO → QUIT, без MAIL FROM),
  чтение заголовков HTTPS без аутентификации и — по желанию — Get-* командлеты Exchange Management Shell
  (белый список, см. $ReadOnlyCmdlets) и GET-запросы API PMG.

  Где запускать:
    * на любой Windows-машине в LAN (часть 1–4: сеть, сертификат, EWS, SMTP) — например, на будущей VM коннектора;
    * часть 5 (Exchange) — на сервере Exchange в EMS или с -ExchangeRemote (Kerberos, учётка с правами View-Only Organization Management);
    * часть 6 (PMG) — только с -PmgCredential (пользователь PMG с ролью audit, вход на 8006 создаёт сессионный тикет, конфигурацию не меняет).

  Пароли запрашиваются через Get-Credential, в отчёт и журнал не попадают. Отчёт: .\exchange-audit-<дата-время>\
  (report.md + report.json). В отчёте нет содержимого писем.

.EXAMPLE
  powershell.exe -ExecutionPolicy Bypass -File .\audit-exchange-pmg.ps1
.EXAMPLE
  powershell.exe -ExecutionPolicy Bypass -File .\audit-exchange-pmg.ps1 -ExchangeRemote -ServiceMailbox connector@uketro.ru -EwsCredential (Get-Credential)
#>
[CmdletBinding()]
param(
  [string]$ExchangeHost = "192.168.10.4",
  [string]$ExchangeFqdn = "",
  [string]$PmgHost = "192.168.10.5",
  [string]$PublicDomain = "uketro.ru",
  [string]$PlatformUrl = "https://uketro.ru",
  [string]$ServiceMailbox = "",
  [switch]$ExchangeRemote,
  [System.Management.Automation.PSCredential]$ExchangeCredential,
  [System.Management.Automation.PSCredential]$EwsCredential,
  [System.Management.Automation.PSCredential]$PmgCredential,
  [string]$OutDir = ""
)

Set-StrictMode -Version 2
$ErrorActionPreference = "Continue"
$Version = "2026-11-20.1"
if (-not $OutDir) { $OutDir = Join-Path (Get-Location) ("exchange-audit-" + (Get-Date).ToString("yyyyMMdd-HHmmss")) }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Report = [ordered]@{ version = $Version; createdAt = (Get-Date).ToString("o"); host = $env:COMPUTERNAME; network = @(); tls = @(); http = @(); smtp = @(); dns = @(); exchange = [ordered]@{}; pmg = [ordered]@{}; ews = [ordered]@{}; platform = [ordered]@{}; findings = @() }
$Md = New-Object System.Text.StringBuilder
function MdLine([string]$s = "") { [void]$Md.AppendLine($s) }
function Finding([string]$level, [string]$text) { $Report.findings += [pscustomobject]@{ level = $level; text = $text }; Write-Host "[$level] $text" -ForegroundColor $(if ($level -eq "RISK") { "Red" } elseif ($level -eq "WARN") { "DarkYellow" } else { "Gray" }) }
function Section([string]$t) { Write-Host ""; Write-Host "== $t" -ForegroundColor Cyan; MdLine ""; MdLine "## $t"; MdLine "" }

# Обход проверки сертификата ТОЛЬКО для чтения сведений о нём (сам факт валидности фиксируется отдельно).
if (-not ("AuditTrustAll" -as [type]) -or -not [AuditTrustAll].GetField("Callback")) {
  Add-Type @"
using System; using System.Net; using System.Net.Security; using System.Security.Cryptography.X509Certificates;
public static class AuditTrustAll {
  public static SslPolicyErrors LastErrors;
  public static bool Accept(object s, X509Certificate c, X509Chain ch, SslPolicyErrors e) { LastErrors = e; return true; }
  public static readonly RemoteCertificateValidationCallback Callback = Accept;
}
"@
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.SecurityProtocolType]::Tls11 -bor [Net.SecurityProtocolType]::Tls

# ------------------------------------------------------------------ 1. Сеть
Section "1. Сетевые порты"
$targets = @(
  @{ host = $ExchangeHost; role = "Exchange"; ports = @(25, 80, 443, 587, 465, 993, 995, 143, 110, 2525) },
  @{ host = $PmgHost; role = "PMG"; ports = @(25, 26, 443, 8006, 22) }
)
MdLine "| Хост | Роль | Порт | Открыт |"; MdLine "|---|---|---|---|"
foreach ($t in $targets) {
  foreach ($port in $t.ports) {
    $client = New-Object Net.Sockets.TcpClient
    $open = $false
    try { $iar = $client.BeginConnect($t.host, $port, $null, $null); $open = $iar.AsyncWaitHandle.WaitOne(3000) -and $client.Connected } catch { $open = $false } finally { $client.Close() }
    $Report.network += [pscustomobject]@{ host = $t.host; role = $t.role; port = $port; open = $open }
    MdLine "| $($t.host) | $($t.role) | $port | $(if ($open) { 'да' } else { 'нет' }) |"
    Write-Host ("{0,-15} {1,-9} {2,5} {3}" -f $t.host, $t.role, $port, $(if ($open) { "открыт" } else { "закрыт" }))
  }
}

# ------------------------------------------------------------------ 2. TLS-сертификаты
Section "2. Сертификаты TLS"
function Get-TlsInfo([string]$hostName, [int]$port, [string]$sni) {
  $client = New-Object Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect($hostName, $port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(4000)) { return $null }
    $client.EndConnect($iar)
    $ssl = New-Object Net.Security.SslStream($client.GetStream(), $false, [AuditTrustAll]::Callback)
    $ssl.AuthenticateAsClient($(if ($sni) { $sni } else { $hostName }))
    $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($ssl.RemoteCertificate)
    $san = ($cert.Extensions | Where-Object { $_.Oid.Value -eq "2.5.29.17" } | ForEach-Object { $_.Format($false) }) -join "; "
    $chain = New-Object Security.Cryptography.X509Certificates.X509Chain
    $chainOk = $chain.Build($cert)
    $info = [pscustomobject]@{
      endpoint = "${hostName}:$port"; sni = $sni; subject = $cert.Subject; issuer = $cert.Issuer; san = $san
      notBefore = $cert.NotBefore.ToString("yyyy-MM-dd"); notAfter = $cert.NotAfter.ToString("yyyy-MM-dd"); thumbprint = $cert.Thumbprint
      protocol = [string]$ssl.SslProtocol; policyErrors = [string][AuditTrustAll]::LastErrors; chainTrustedHere = $chainOk
    }
    $ssl.Dispose()
    return $info
  } catch { return [pscustomobject]@{ endpoint = "${hostName}:$port"; error = $_.Exception.Message } } finally { $client.Close() }
}
$tlsTargets = @(@($ExchangeHost, 443, $ExchangeFqdn), @($PmgHost, 8006, ""))
if ($ExchangeFqdn) { $tlsTargets += , @($ExchangeFqdn, 443, $ExchangeFqdn) }
foreach ($t in $tlsTargets) {
  $i = Get-TlsInfo $t[0] $t[1] $t[2]
  if ($null -eq $i) { continue }
  $Report.tls += $i
  if ($i.PSObject.Properties["error"]) { MdLine "- $($i.endpoint): ошибка TLS — $($i.error)"; continue }
  MdLine "- **$($i.endpoint)**: CN `"$($i.subject)`", издатель `"$($i.issuer)`", SAN: $($i.san); действует до $($i.notAfter); $($i.protocol); ошибки политики: $($i.policyErrors); цепочка доверена на этой машине: $($i.chainTrustedHere)"
  if (([datetime]$i.notAfter) -lt (Get-Date).AddDays(45)) { Finding "RISK" "Сертификат $($i.endpoint) истекает $($i.notAfter)" }
  if ($i.policyErrors -ne "None") { Finding "WARN" "Сертификат $($i.endpoint): $($i.policyErrors). Коннектор проверяет сертификат — потребуется доверенный сертификат или явное закрепление (pin) в конфиге." }
}

# ------------------------------------------------------------------ 3. HTTP(S): EWS, Autodiscover, OWA — без аутентификации
Section "3. EWS / Autodiscover / OWA (без входа)"
function Probe-Http([string]$url) {
  try {
    $req = [Net.HttpWebRequest]::Create($url)
    $req.Method = "GET"; $req.AllowAutoRedirect = $false; $req.Timeout = 8000
    $req.ServerCertificateValidationCallback = [AuditTrustAll]::Callback
    $req.UserAgent = "UKETRO-audit/1.0"
    try { $resp = $req.GetResponse() } catch [Net.WebException] { $resp = $_.Exception.Response }
    if ($null -eq $resp) { return [pscustomobject]@{ url = $url; error = "нет ответа" } }
    $auth = @($resp.Headers.GetValues("WWW-Authenticate")) | Where-Object { $_ } | ForEach-Object { ($_ -split ' ')[0] }
    $r = [pscustomobject]@{
      url = $url; status = [int]$resp.StatusCode; server = $resp.Headers["Server"]; owaVersion = $resp.Headers["X-OWA-Version"]
      feServer = $resp.Headers["X-FEServer"]; beServer = $resp.Headers["X-BEServer"]; location = $resp.Headers["Location"]; auth = (($auth | Select-Object -Unique) -join ", ")
    }
    $resp.Close()
    return $r
  } catch { return [pscustomobject]@{ url = $url; error = $_.Exception.Message } }
}
$base = if ($ExchangeFqdn) { "https://$ExchangeFqdn" } else { "https://$ExchangeHost" }
$paths = @("/EWS/Exchange.asmx", "/EWS/Services.wsdl", "/autodiscover/autodiscover.xml", "/Autodiscover/Autodiscover.svc", "/owa/", "/ecp/", "/mapi/", "/Microsoft-Server-ActiveSync", "/PowerShell/")
MdLine "| URL | Код | Аутентификация | X-OWA-Version | Server |"; MdLine "|---|---|---|---|---|"
$owaBuild = ""
foreach ($pth in $paths) {
  $r = Probe-Http ($base + $pth)
  $Report.http += $r
  if ($r.PSObject.Properties["error"]) { MdLine "| $($r.url) | ошибка | $($r.error) | | |"; continue }
  MdLine "| $($r.url) | $($r.status) | $($r.auth) | $($r.owaVersion) | $($r.server) |"
  if ($r.owaVersion -and -not $owaBuild) { $owaBuild = $r.owaVersion }
}
if ($owaBuild) {
  $Report.exchange.buildFromHeaders = $owaBuild
  $major = ($owaBuild -split '\.')[0]
  $family = switch ($major) { "15" { $m = [int]($owaBuild -split '\.')[1]; if ($m -ge 2) { "Exchange 2019 / Subscription Edition" } elseif ($m -eq 1) { "Exchange 2016" } else { "Exchange 2013" } } "14" { "Exchange 2010" } default { "неизвестно" } }
  MdLine ""; MdLine "Версия по заголовкам: **$owaBuild** ($family)"
  if ($major -eq "14" -or ($major -eq "15" -and $family -eq "Exchange 2013")) { Finding "RISK" "Exchange $family без поддержки производителя: учесть в протоколе (ТЗ 2.6)." }
}
$ews = $Report.http | Where-Object { $_.url -like "*/EWS/Exchange.asmx" } | Select-Object -First 1
if ($ews -and -not $ews.PSObject.Properties["error"]) {
  $Report.ews.url = $ews.url; $Report.ews.authAdvertised = $ews.auth
  if ($ews.status -eq 401) { Finding "INFO" "EWS отвечает 401 — доступен; объявленные схемы: $($ews.auth)" }
  if ($ews.auth -match "Basic") { Finding "WARN" "EWS объявляет Basic: для коннектора предпочтительнее NTLM/Negotiate или OAuth; Basic допустим только через TLS с выделенной учёткой." }
} else { Finding "RISK" "EWS не ответил по $base/EWS/Exchange.asmx — требуется альтернативный способ (ТЗ 2.6)." }

# ------------------------------------------------------------------ 4. SMTP (EHLO → QUIT)
Section "4. SMTP: баннеры и возможности (без отправки писем)"
function Probe-Smtp([string]$hostName, [int]$port) {
  $client = New-Object Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect($hostName, $port, $null, $null)
    if (-not $iar.AsyncWaitHandle.WaitOne(4000)) { return [pscustomobject]@{ endpoint = "${hostName}:$port"; error = "нет соединения" } }
    $client.EndConnect($iar)
    $stream = $client.GetStream(); $stream.ReadTimeout = 6000
    $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::ASCII)
    $writer = New-Object IO.StreamWriter($stream, [Text.Encoding]::ASCII); $writer.NewLine = "`r`n"; $writer.AutoFlush = $true
    $banner = $reader.ReadLine()
    $writer.WriteLine("EHLO uketro-audit.local")
    $caps = @()
    do { $line = $reader.ReadLine(); if ($null -eq $line) { break }; $caps += $line } while ($line.Length -ge 4 -and $line[3] -eq '-')
    $writer.WriteLine("QUIT")
    try { [void]$reader.ReadLine() } catch { }
    $clean = $caps | ForEach-Object { $_.Substring([Math]::Min(4, $_.Length)) }
    return [pscustomobject]@{
      endpoint = "${hostName}:$port"; banner = $banner; capabilities = ($clean -join "; ")
      starttls = [bool]($clean -match '^STARTTLS'); auth = (($clean | Where-Object { $_ -match '^AUTH' }) -join " "); size = (($clean | Where-Object { $_ -match '^SIZE' }) -join " ")
    }
  } catch { return [pscustomobject]@{ endpoint = "${hostName}:$port"; error = $_.Exception.Message } } finally { $client.Close() }
}
MdLine "| Точка | Баннер | STARTTLS | AUTH | SIZE |"; MdLine "|---|---|---|---|---|"
foreach ($e in @(@($ExchangeHost, 25), @($ExchangeHost, 587), @($ExchangeHost, 2525), @($PmgHost, 25), @($PmgHost, 26))) {
  $r = Probe-Smtp $e[0] $e[1]
  $Report.smtp += $r
  if ($r.PSObject.Properties["error"]) { MdLine "| $($r.endpoint) | — ($($r.error)) | | | |"; continue }
  MdLine "| $($r.endpoint) | $($r.banner) | $($r.starttls) | $($r.auth) | $($r.size) |"
}
$s587 = $Report.smtp | Where-Object { $_.endpoint -eq "${ExchangeHost}:587" -and -not $_.PSObject.Properties["error"] } | Select-Object -First 1
if ($s587) {
  if ($s587.starttls -and $s587.auth) { Finding "INFO" "Exchange 587: STARTTLS + $($s587.auth) — подходит для очереди EmailOutbox платформы с выделенной учёткой (если сайт достигает этого порта)." }
  else { Finding "WARN" "Exchange 587 без STARTTLS/AUTH — отправка с аутентификацией недоступна в текущей конфигурации." }
}
Finding "INFO" "Сайт размещён вне LAN: прямой SMTP с внешнего сервера на 192.168.10.x невозможен без публикации порта. Варианты: (а) публичный submission 587 на PMG/Exchange по белому IP сайта, (б) отправка через коннектор в LAN (исходящий HTTPS → очередь → локальный SMTP). Решение фиксируется в протоколе."

# DNS (публичная зона)
Section "DNS"
foreach ($q in @(@($PublicDomain, "MX"), @($PublicDomain, "TXT"), @("autodiscover.$PublicDomain", "A"), @("mail.$PublicDomain", "A"), @("_dmarc.$PublicDomain", "TXT"))) {
  try {
    $ans = Resolve-DnsName -Name $q[0] -Type $q[1] -ErrorAction Stop -DnsOnly
    $vals = $ans | ForEach-Object { if ($_.PSObject.Properties["NameExchange"]) { "$($_.Preference) $($_.NameExchange)" } elseif ($_.PSObject.Properties["IPAddress"]) { $_.IPAddress } elseif ($_.PSObject.Properties["Strings"]) { ($_.Strings -join "") } } | Where-Object { $_ }
    $Report.dns += [pscustomobject]@{ name = $q[0]; type = $q[1]; values = ($vals -join "; ") }
    MdLine "- $($q[0]) $($q[1]): $($vals -join '; ')"
  } catch { MdLine "- $($q[0]) $($q[1]): нет записи / $($_.Exception.Message)" }
}

# Доступность платформы из LAN (исходящий HTTPS коннектора)
Section "Исходящий HTTPS к платформе"
$pr = Probe-Http ($PlatformUrl.TrimEnd('/') + "/api/health/live")
$Report.platform = $pr
if ($pr.PSObject.Properties["error"]) { Finding "RISK" "Нет исходящего HTTPS к $PlatformUrl из этой машины: $($pr.error)" }
else { MdLine "- $($pr.url): HTTP $($pr.status)"; Finding "INFO" "Исходящий HTTPS к платформе есть (HTTP $($pr.status))." }

# ------------------------------------------------------------------ 5. Exchange Management Shell (только Get-*)
Section "5. Конфигурация Exchange (Get-* командлеты)"
$ReadOnlyCmdlets = @("Get-ExchangeServer", "Get-WebServicesVirtualDirectory", "Get-AutodiscoverVirtualDirectory", "Get-OwaVirtualDirectory", "Get-ClientAccessService", "Get-ClientAccessServer",
  "Get-OrganizationConfig", "Get-AuthConfig", "Get-ExchangeCertificate", "Get-TransportRule", "Get-JournalRule", "Get-ReceiveConnector", "Get-SendConnector",
  "Get-AcceptedDomain", "Get-TransportConfig", "Get-Mailbox", "Get-MailboxStatistics", "Get-ManagementRoleAssignment", "Get-ThrottlingPolicy", "Get-CASMailbox", "Get-RemoteDomain")
$session = $null; $emsReady = $false
if (Get-Command Get-ExchangeServer -ErrorAction SilentlyContinue) { $emsReady = $true }
else {
  foreach ($snap in @("Microsoft.Exchange.Management.PowerShell.SnapIn", "Microsoft.Exchange.Management.PowerShell.E2010")) {
    try { Add-PSSnapin $snap -ErrorAction Stop; $emsReady = $true; break } catch { }
  }
}
if (-not $emsReady -and $ExchangeRemote) {
  $uriHost = if ($ExchangeFqdn) { $ExchangeFqdn } else { $ExchangeHost }
  try {
    $so = New-PSSessionOption -SkipCACheck -SkipCNCheck -SkipRevocationCheck
    $sp = @{ ConfigurationName = "Microsoft.Exchange"; ConnectionUri = "http://$uriHost/PowerShell/"; Authentication = "Kerberos"; SessionOption = $so; ErrorAction = "Stop" }
    if ($ExchangeCredential) { $sp.Credential = $ExchangeCredential }
    $session = New-PSSession @sp
    Import-PSSession $session -CommandName $ReadOnlyCmdlets -AllowClobber -DisableNameChecking | Out-Null
    $emsReady = $true
  } catch { Finding "WARN" "Удалённый EMS недоступен ($($_.Exception.Message)). Запустите часть 5 на сервере Exchange в EMS." }
}
function Safe([scriptblock]$sb, [string]$what) {
  try { return & $sb } catch { Finding "WARN" "$what — $($_.Exception.Message)"; return $null }
}
if ($emsReady) {
  $ex = $Report.exchange
  $ex.servers = Safe { Get-ExchangeServer | Select-Object Name, Edition, AdminDisplayVersion, ServerRole, Site } "Get-ExchangeServer"
  $ex.ews = Safe { Get-WebServicesVirtualDirectory -ADPropertiesOnly | Select-Object Server, InternalUrl, ExternalUrl, BasicAuthentication, WindowsAuthentication, OAuthAuthentication, DigestAuthentication, MRSProxyEnabled } "EWS VD"
  $ex.autodiscover = Safe { Get-ClientAccessService -ErrorAction Stop | Select-Object Name, AutoDiscoverServiceInternalUri } "Get-ClientAccessService"
  if (-not $ex.autodiscover) { $ex.autodiscover = Safe { Get-ClientAccessServer | Select-Object Name, AutoDiscoverServiceInternalUri } "Get-ClientAccessServer" }
  $ex.organization = Safe { Get-OrganizationConfig | Select-Object Name, OAuth2ClientProfileEnabled, EwsEnabled, EwsAllowList, EwsBlockList, EwsApplicationAccessPolicy, MaxConcurrentMigrations } "Get-OrganizationConfig"
  $ex.certificates = Safe { Get-ExchangeCertificate | Select-Object Thumbprint, Subject, @{ n = "Domains"; e = { ($_.CertificateDomains | ForEach-Object { [string]$_ }) -join ", " } }, Services, NotAfter, IsSelfSigned, Status } "Get-ExchangeCertificate"
  $ex.transportRules = Safe { Get-TransportRule | Select-Object Name, State, Priority, Mode, @{ n = "Description"; e = { ([string]$_.Description) -replace '\s+', ' ' } }, @{ n = "CopyTo"; e = { ($_.CopyTo -join ", ") } }, @{ n = "BlindCopyTo"; e = { ($_.BlindCopyTo -join ", ") } }, @{ n = "RedirectMessageTo"; e = { ($_.RedirectMessageTo -join ", ") } } } "Get-TransportRule"
  $ex.journalRules = Safe { Get-JournalRule | Select-Object Name, Enabled, Scope, Recipient, JournalEmailAddress } "Get-JournalRule"
  $ex.receiveConnectors = Safe { Get-ReceiveConnector | Select-Object Identity, Enabled, @{ n = "Bindings"; e = { ($_.Bindings -join ", ") } }, @{ n = "RemoteIPRanges"; e = { ($_.RemoteIPRanges -join ", ") } }, AuthMechanism, PermissionGroups, MaxMessageSize, RequireTLS, TransportRole } "Get-ReceiveConnector"
  $ex.sendConnectors = Safe { Get-SendConnector | Select-Object Name, Enabled, @{ n = "AddressSpaces"; e = { ($_.AddressSpaces -join ", ") } }, @{ n = "SmartHosts"; e = { ($_.SmartHosts -join ", ") } }, DNSRoutingEnabled, RequireTLS, MaxMessageSize } "Get-SendConnector"
  $ex.acceptedDomains = Safe { Get-AcceptedDomain | Select-Object DomainName, DomainType, Default } "Get-AcceptedDomain"
  $ex.transportConfig = Safe { Get-TransportConfig | Select-Object MaxSendSize, MaxReceiveSize, MaxRecipientEnvelopeLimit, ExternalPostmasterAddress } "Get-TransportConfig"
  $ex.impersonation = Safe { Get-ManagementRoleAssignment -Role ApplicationImpersonation -ErrorAction Stop | Select-Object Name, RoleAssigneeName, RecipientWriteScope, CustomRecipientWriteScope } "ApplicationImpersonation"
  if ($ServiceMailbox) {
    $ex.serviceMailbox = Safe { Get-Mailbox -Identity $ServiceMailbox | Select-Object DisplayName, PrimarySmtpAddress, RecipientTypeDetails, ProhibitSendReceiveQuota, RetainDeletedItemsFor, LitigationHoldEnabled } "Get-Mailbox $ServiceMailbox"
    $ex.serviceMailboxStats = Safe { Get-MailboxStatistics -Identity $ServiceMailbox | Select-Object ItemCount, TotalItemSize, LastLogonTime } "Get-MailboxStatistics"
    $ex.serviceMailboxCas = Safe { Get-CASMailbox -Identity $ServiceMailbox | Select-Object EwsEnabled, EwsAllowOutlook, EwsAllowMacOutlook, EwsApplicationAccessPolicy, ImapEnabled } "Get-CASMailbox"
  }
  foreach ($k in @($ex.Keys)) {
    if ($k -eq "buildFromHeaders") { continue }
    MdLine "### $k"; MdLine '```'; MdLine (($ex[$k] | Format-List | Out-String -Width 220).Trim()); MdLine '```'
  }
  $copyRules = @($ex.transportRules | Where-Object { $_ -and ($_.BlindCopyTo -or $_.CopyTo) })
  $redirectRules = @($ex.transportRules | Where-Object { $_ -and $_.RedirectMessageTo })
  if ($copyRules.Count) { Finding "INFO" "Правил транспорта с копией (BCC/CC): $($copyRules.Count) — проверить, нет ли пересечения со служебным ящиком коннектора." }
  if ($redirectRules.Count) { Finding "WARN" "Есть правила с перенаправлением (RedirectMessageTo): $($redirectRules.Count). По ТЗ 3.6.1 для копирования нужен BlindCopyTo, а не перенаправление." }
  if ($ex.organization -and $ex.organization.EwsApplicationAccessPolicy) { Finding "WARN" "EWS ограничен политикой $($ex.organization.EwsApplicationAccessPolicy): User-Agent коннектора нужно добавить в EwsAllowList." }
  if (-not $ex.impersonation) { Finding "INFO" "Роль ApplicationImpersonation не назначена (это нормально: коннектору достаточно FullAccess к одному служебному ящику)." }
} else {
  MdLine "EMS недоступен на этой машине — часть 5 пропущена. Запустите скрипт на сервере Exchange (EMS) или с -ExchangeRemote."
}
if ($session) { Remove-PSSession $session }

# ------------------------------------------------------------------ 5b. EWS: проверка доступа к служебному ящику (только чтение)
if ($EwsCredential -and $ServiceMailbox) {
  Section "5b. EWS: чтение папки «Входящие» служебного ящика (GetFolder)"
  $soap = @"
<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/" xmlns:t="http://schemas.microsoft.com/exchange/services/2006/types" xmlns:m="http://schemas.microsoft.com/exchange/services/2006/messages">
  <soap:Header><t:RequestServerVersion Version="Exchange2013_SP1"/></soap:Header>
  <soap:Body>
    <m:GetFolder>
      <m:FolderShape><t:BaseShape>Default</t:BaseShape></m:FolderShape>
      <m:FolderIds><t:DistinguishedFolderId Id="inbox"><t:Mailbox><t:EmailAddress>$([Security.SecurityElement]::Escape($ServiceMailbox))</t:EmailAddress></t:Mailbox></t:DistinguishedFolderId></m:FolderIds>
    </m:GetFolder>
  </soap:Body>
</soap:Envelope>
"@
  try {
    $req = [Net.HttpWebRequest]::Create("$base/EWS/Exchange.asmx")
    $req.Method = "POST"; $req.ContentType = "text/xml; charset=utf-8"; $req.Timeout = 15000
    $req.Credentials = $EwsCredential.GetNetworkCredential()
    $req.ServerCertificateValidationCallback = [AuditTrustAll]::Callback
    $bytes = [Text.Encoding]::UTF8.GetBytes($soap)
    $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
    try { $resp = $req.GetResponse() } catch [Net.WebException] { $resp = $_.Exception.Response }
    $body = (New-Object IO.StreamReader($resp.GetResponseStream())).ReadToEnd()
    $code = ([regex]::Match($body, '<m:ResponseCode>([^<]+)</m:ResponseCode>')).Groups[1].Value
    $total = ([regex]::Match($body, '<t:TotalCount>(\d+)</t:TotalCount>')).Groups[1].Value
    $Report.ews.getFolder = [pscustomobject]@{ http = [int]$resp.StatusCode; responseCode = $code; inboxTotal = $total }
    MdLine "- HTTP $([int]$resp.StatusCode), ResponseCode: $code, писем во «Входящих»: $total"
    if ($code -eq "NoError") { Finding "INFO" "Учётка коннектора читает служебный ящик через EWS ($total писем во «Входящих»)." }
    else { Finding "RISK" "EWS GetFolder для $ServiceMailbox вернул $code (HTTP $([int]$resp.StatusCode)) — нет прав FullAccess или неверная аутентификация." }
    $resp.Close()
  } catch { Finding "RISK" "EWS GetFolder: $($_.Exception.Message)" }
}

# ------------------------------------------------------------------ 6. PMG (GET API)
Section "6. Proxmox Mail Gateway"
if ($PmgCredential) {
  try {
    $handler = [AuditTrustAll]::Callback
    [Net.ServicePointManager]::ServerCertificateValidationCallback = $handler
    $pmgBase = "https://${PmgHost}:8006/api2/json"
    $nc = $PmgCredential.GetNetworkCredential()
    $user = if ($nc.UserName -match '@') { $nc.UserName } else { "$($nc.UserName)@pmg" }
    $ticket = Invoke-RestMethod -Method Post -Uri "$pmgBase/access/ticket" -Body @{ username = $user; password = $nc.Password } -ErrorAction Stop
    $nc = $null
    $cookie = New-Object Net.Cookie("PMGAuthCookie", $ticket.data.ticket, "/", $PmgHost)
    $ws = New-Object Microsoft.PowerShell.Commands.WebRequestSession; $ws.Cookies.Add($cookie)
    foreach ($ep in @("version", "config/mail", "config/mynetworks", "config/domains", "config/transport", "config/ruledb/rules", "nodes")) {
      try {
        $r = Invoke-RestMethod -Method Get -Uri "$pmgBase/$ep" -WebSession $ws -ErrorAction Stop
        $Report.pmg[$ep] = $r.data
        MdLine "### $ep"; MdLine '```'; MdLine (($r.data | ConvertTo-Json -Depth 4 -Compress).Substring(0, [Math]::Min(4000, ($r.data | ConvertTo-Json -Depth 4 -Compress).Length))); MdLine '```'
      } catch { MdLine "- $($ep): $($_.Exception.Message)" }
    }
    $mail = $Report.pmg["config/mail"]
    if ($mail) {
      if ($mail.PSObject.Properties["relay"]) { Finding "INFO" "PMG пересылает входящую почту на $($mail.relay):$($mail.relayport)" }
      if ($mail.PSObject.Properties["smarthost"] -and $mail.smarthost) { Finding "INFO" "PMG smarthost для исходящей: $($mail.smarthost)" }
      if ($mail.PSObject.Properties["maxsize"]) { Finding "INFO" "PMG maxsize: $($mail.maxsize) байт" }
    }
  } catch { Finding "WARN" "API PMG: $($_.Exception.Message)" }
  finally { [Net.ServicePointManager]::ServerCertificateValidationCallback = $null }
} else {
  MdLine "Учётные данные PMG не заданы (-PmgCredential) — проверены только порты и баннеры SMTP 25/26."
}

# ------------------------------------------------------------------ отчёт
Section "Итоги"
foreach ($f in $Report.findings) { MdLine "- **$($f.level)** — $($f.text)" }
$header = "# Обследование Exchange/PMG для коннектора УК «ЭТРО»`r`n`r`nВерсия скрипта $Version, $((Get-Date).ToString('yyyy-MM-dd HH:mm')), машина $env:COMPUTERNAME. Read-only, без содержимого писем и без паролей.`r`n"
[IO.File]::WriteAllText((Join-Path $OutDir "report.md"), $header + $Md.ToString(), (New-Object Text.UTF8Encoding($true)))
[IO.File]::WriteAllText((Join-Path $OutDir "report.json"), ($Report | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding($false)))
Write-Host ""
Write-Host "Отчёт: $OutDir\report.md (передайте report.md и report.json исполнителю)" -ForegroundColor Green
