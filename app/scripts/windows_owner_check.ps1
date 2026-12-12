<#
windows_owner_check.ps1 — فحص قراءة فقط لتثبيت «تَحَكَّم» على جهاز المالك (قرار د6، 2026-12-08)

ما يفعله: يجمع تشخيصًا مؤرَّخًا عن التثبيت والقاعدة والنسخ الاحتياطية والسجل، ويكتب تقريرًا
نصيًا واحدًا في مجلد التقارير فقط. لا يعدّل شيئًا: لا يلمس القاعدة إلا لقراءة أول 16 بايت
منها (مشاركة قراءة/كتابة فلا يحجب التطبيق)، ولا يعدّل السجل ولا الإعدادات ولا المثبّت،
ولا يطبع محتوى مفتاح الجهاز ولا أي كلمة سر.

التشغيل (ويندوز 10/11 — PowerShell 5.1 أو أحدث، بلا صلاحية مسؤول):
  powershell -ExecutionPolicy Bypass -File .\windows_owner_check.ps1
  powershell -ExecutionPolicy Bypass -File .\windows_owner_check.ps1 -SelfTest   # يتحقق أن السكربت يعمل على هذا الجهاز أولًا
  powershell -ExecutionPolicy Bypass -File .\windows_owner_check.ps1 -RedactPaths  # يحجب المسارات المحلية من مقتطف السجل قبل المشاركة

رموز النتيجة: ✓ سليم · ⚼ تنبيه (لا يمنع) · ✗ خلل يحتاج مراجعة قبل التحديث. رمز الخروج: 0 بلا ✗، 1 مع ✗.
#>
param(
  [string]$ReportDir = '',
  [int]$LogLines = 25,
  [switch]$NoLog,
  [switch]$RedactPaths,
  [switch]$SelfTest
)

$ErrorActionPreference = 'Stop'
$script:AppId = 'com.contashepo.tahakom'
$script:ProfileName = 'Tahakom'
$script:ExeName = 'Tahakom.exe'
# يُزاد مع كل تعديل على السكربت — يُطبع في المخرجات ليُعرف أي نسخة شُغِّلت
$script:ScriptVersion = '5'
$script:Results = New-Object System.Collections.ArrayList
$script:Failures = 0
$script:Warnings = 0
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

# ───────────────────────── أدوات عامة (قراءة فقط) ─────────────────────────
function Add-Result([string]$Level, [string]$Title, [string]$Detail) {
  [void]$script:Results.Add([pscustomobject]@{ Level = $Level; Title = $Title; Detail = $Detail })
  if ($Level -eq 'FAIL') { $script:Failures++ }
  if ($Level -eq 'WARN') { $script:Warnings++ }
  $mark = switch ($Level) { 'OK' { '✓' } 'WARN' { '⚠' } 'INFO' { '·' } default { '✗' } }
  $line = "$mark $Title"
  if ($Detail) { $line = "$line — $Detail" }
  Write-Host $line
}
function Read-JsonFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $null }
  try { return (Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}
function Read-SharedText([string]$Path, [int]$MaxBytes) {
  $stream = $null
  try {
    $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    $start = [Math]::Max(0, $stream.Length - $MaxBytes)
    [void]$stream.Seek($start, [System.IO.SeekOrigin]::Begin)
    $buffer = New-Object byte[] ([int]([Math]::Min($MaxBytes, $stream.Length - $start)))
    $read = 0
    while ($read -lt $buffer.Length) { $n = $stream.Read($buffer, $read, $buffer.Length - $read); if ($n -le 0) { break }; $read += $n }
    $text = [System.Text.Encoding]::UTF8.GetString($buffer, 0, $read)
    if ($start -gt 0 -and $text.Contains("`n")) { $text = $text.Substring($text.IndexOf("`n") + 1) }
    # ملف سجل يبدأ بعلامة BOM (كُتب بخيار utf8 في PowerShell 5.1 أو بالمفكرة) يُسقط سطره الأول — تُزال العلامة فقط
    return $text.TrimStart([char]0xFEFF)
  } catch { return $null } finally { if ($stream) { $stream.Dispose() } }
}
function Read-HeaderBytes([string]$Path, [int]$Count) {
  $stream = $null
  try {
    $stream = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    $buffer = New-Object byte[] $Count
    $read = 0
    while ($read -lt $Count) { $n = $stream.Read($buffer, $read, $Count - $read); if ($n -le 0) { break }; $read += $n }
    if ($read -le 0) { return @() }
    $out = New-Object byte[] $read
    [Array]::Copy($buffer, $out, $read)
    return ,$out
  } catch { return $null } finally { if ($stream) { $stream.Dispose() } }
}
function Test-SqliteFile([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return 'missing' }
  $bytes = Read-HeaderBytes $Path 16
  if ($null -eq $bytes) { return 'unreadable' }
  if ($bytes.Length -lt 16) { return 'short' }
  $text = [System.Text.Encoding]::ASCII.GetString($bytes, 0, 15)
  if ($text -eq 'SQLite format 3') { return 'ok' }
  return 'not-sqlite'
}
function Format-Size([long]$Bytes) {
  if ($Bytes -ge 1GB) { return ('{0:N2} غيغابايت' -f ($Bytes / 1GB)) }
  if ($Bytes -ge 1MB) { return ('{0:N1} ميغابايت' -f ($Bytes / 1MB)) }
  if ($Bytes -ge 1KB) { return ('{0:N0} كيلوبايت' -f ($Bytes / 1KB)) }
  return "$Bytes بايت"
}
function Format-When([string]$Iso) {
  if (-not $Iso) { return '—' }
  try { return ([DateTime]::Parse($Iso).ToLocalTime().ToString('yyyy-MM-dd HH:mm')) } catch { return $Iso }
}
function Read-Field($Object, [string]$Name) {
  if ($null -eq $Object) { return $null }
  $property = $Object.PSObject.Properties[$Name]
  if ($null -eq $property) { return $null }
  return $property.Value
}
# سياسة السجل نفسها في صفحة الدعم: السطر الذي يحمل كلمات حساسة يُحجب كاملًا مع رمز التشخيص فقط.
function Protect-LogLine([string]$Line) {
  $clean = ($Line -replace '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]', '')
  if ($clean -match '(?i)cookie|authorization|password|passphrase|secret|token|credential|private.?key|api[_-]?key|session(id)?|signature|bearer') {
    $code = ''
    $hit = [regex]::Match($clean, '\b(?:ERR_[A-Z0-9_]+|HTTP\s+\d{3}|E[A-Z]{3,})\b')
    if ($hit.Success) { $code = $hit.Value }
    $stamp = [regex]::Match($clean, '^\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z)\]')
    if ($stamp.Success) { $prefix = '[' + $stamp.Groups[1].Value + '] [محجوب] ' } else { $prefix = '[محجوب] ' }
    $suffix = ''
    if ($code) { $suffix = ' — ' + $code }
    return $prefix + '[سطر محجوب لاحتمال وجود بيانات حساسة' + $suffix + ']'
  }
  $clean = ($clean -replace 'https?://[^\s"''<>]+', '[رابط محجوب]')
  if ($RedactPaths) { $clean = ($clean -replace '[A-Za-z]:\\[^\s"''<>|]+', '[مسار محلي محجوب]') }
  if ($clean.Length -gt 600) { $clean = $clean.Substring(0, 600) + '…' }
  return $clean
}

# ───────────────────────── جمع الحقائق ─────────────────────────
function Get-InstallInfo {
  $info = @{ InstallDir = $null; Exe = $null; Version = $null; Source = $null; DisplayVersion = $null }
  $uninstallRoots = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
  )
  foreach ($root in $uninstallRoots) {
    $items = $null
    try { $items = @(Get-ItemProperty -Path $root -ErrorAction Stop) } catch { $items = @() }
    foreach ($item in $items) {
      if ($null -eq $item) { continue }
      $child = Read-Field $item 'PSChildName'
      $name = Read-Field $item 'DisplayName'
      $isOurApp = ($child -eq $script:AppId) -or ($name -and ($name -match 'Tahakom|تحكم|تَحَكَّم'))
      if (-not $isOurApp) { continue }
      # مثبّت التطبيق قد يكتب المسار بين علامتي اقتباس — تُزال قبل أي استخدام
      $location = ([string](Read-Field $item 'InstallLocation')).Trim().Trim('"')
      if (-not $location) {
        $icon = ([string](Read-Field $item 'DisplayIcon')).Trim().Trim('"')
        if ($icon) { $location = Split-Path -Parent $icon }
      }
      if ($location -and -not $info.InstallDir) { $info.InstallDir = $location.TrimEnd('\'); $info.Source = 'السجل (Uninstall)' }
      $display = Read-Field $item 'DisplayVersion'
      if ($display -and -not $info.DisplayVersion) { $info.DisplayVersion = $display }
    }
  }
  if (-not $info.InstallDir) {
    # اختصار سطح المكتب (اسم الاختصار من إعداد البناء) — قراءة الهدف فقط دون حفظ
    $desktopDirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'))
    foreach ($desktopDir in $desktopDirs) {
      if (-not $desktopDir) { continue }
      $shortcut = Join-Path $desktopDir 'تحكم.lnk'
      if (-not (Test-Path -LiteralPath $shortcut -PathType Leaf)) { continue }
      try {
        $shell = New-Object -ComObject WScript.Shell
        $target = $shell.CreateShortcut($shortcut).TargetPath
        if ($target) { $info.InstallDir = (Split-Path -Parent $target).TrimEnd('\'); $info.Source = 'اختصار سطح المكتب' }
        [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
      } catch { }
      if ($info.InstallDir) { break }
    }
  }
  if (-not $info.InstallDir) {
    $candidate = Join-Path (Join-Path $env:LOCALAPPDATA 'Programs') $script:ProfileName
    if (Test-Path -LiteralPath (Join-Path $candidate $script:ExeName) -PathType Leaf) { $info.InstallDir = $candidate; $info.Source = 'المكان الافتراضي للمستخدم' }
  }
  if ($info.InstallDir) {
    $exe = Join-Path $info.InstallDir $script:ExeName
    if (Test-Path -LiteralPath $exe -PathType Leaf) {
      $info.Exe = $exe
      try { $info.Version = (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion } catch { }
    }
  }
  return $info
}
function Get-BackupFiles([string[]]$Bases) {
  $files = New-Object System.Collections.ArrayList
  foreach ($base in $Bases) {
    if (-not $base) { continue }
    foreach ($kind in @('', 'manual', 'auto', 'hourly', 'pre-update')) {
      $dir = $base
      if ($kind) { $dir = Join-Path $base $kind }
      if (-not (Test-Path -LiteralPath $dir -PathType Container)) { continue }
      try {
        foreach ($file in @(Get-ChildItem -LiteralPath $dir -Filter '*.db' -File -ErrorAction Stop)) {
          [void]$files.Add([pscustomobject]@{ Path = $file.FullName; Size = $file.Length; Written = $file.LastWriteTime; Kind = $(if ($kind) { $kind } else { 'root' }) })
        }
      } catch { }
    }
  }
  return @($files | Sort-Object -Property Written -Descending)
}
function Get-LogFacts([string]$LogPath, [int]$Tail) {
  $facts = @{ Exists = $false; Size = 0; Lines = @(); Fatal24h = 0; LastDb = $null; LastUpdate = $null; LastShutdown = $null; LastBoot = $null }
  if (-not (Test-Path -LiteralPath $LogPath -PathType Leaf)) { return $facts }
  $facts.Exists = $true
  try { $facts.Size = (Get-Item -LiteralPath $LogPath).Length } catch { }
  $raw = Read-SharedText $LogPath 262144
  if ($null -eq $raw) { return $facts }
  $since = [DateTime]::UtcNow.AddHours(-24)
  $interesting = New-Object System.Collections.ArrayList
  foreach ($line in ($raw -split '\r?\n')) {
    $match = [regex]::Match($line, '^\[(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)(?:\.\d{3})?Z\] \[([^\]]{1,80})\]')
    if (-not $match.Success) { continue }
    $stampText = $match.Groups[1].Value + 'T' + $match.Groups[2].Value + 'Z'
    $tag = $match.Groups[3].Value
    $when = [DateTime]::MinValue
    try { $when = [DateTime]::Parse($stampText).ToUniversalTime() } catch { }
    $isFatal = $tag -match '^(fatal|boot-fatal|db-fatal|db-restore-fatal|db-move-fatal|load-error|preload-error|renderer-gone|unhandled|db-key-mismatch)$'
    if ($isFatal -and $when -ge $since) { $facts.Fatal24h++ }
    if ($tag -eq 'db') { $facts.LastDb = $line }
    if ($tag -eq 'updater') { $facts.LastUpdate = $line }
    if ($tag -eq 'shutdown') { $facts.LastShutdown = $line }
    if ($tag -eq 'boot') { $facts.LastBoot = $line }
    if ($tag -match '^(boot|db|db-protection|db-location|db-recovery|db-shield|device-key|backup|updater|shutdown|last-run|load-error|fatal|boot-fatal|db-fatal|unhandled|renderer-gone)$') { [void]$interesting.Add($line) }
  }
  $facts.Lines = @($interesting | Select-Object -Last $Tail)
  return $facts
}

# ───────────────────────── الفحوص ─────────────────────────
function Invoke-ProfileChecks([string]$Profile, [string]$InstallDir, [string[]]$ExtraBackupBases = @()) {
  # 1) مجلد البيانات وملفات الهوية
  if (-not (Test-Path -LiteralPath $Profile -PathType Container)) {
    Add-Result 'FAIL' 'مجلد بيانات التطبيق' "غير موجود: $Profile — التطبيق لم يُشغَّل على هذا المستخدم بعد، أو الاسم مختلف"
    return
  }
  $keyPresent = Test-Path -LiteralPath (Join-Path $Profile 'device.key.enc') -PathType Leaf
  if ($keyPresent) { Add-Result 'OK' 'مفتاح جهاز التشفير' 'موجود (المحتوى لا يُقرأ ولا يُطبع)' }
  else { Add-Result 'WARN' 'مفتاح جهاز التشفير' 'غير موجود — لقطة قديمة غير مشفرة أو تركيب جديد' }

  # 2) آخر تشغيل
  $lastRun = Read-JsonFile (Join-Path $Profile 'last-run.json')
  $lastVersion = Read-Field $lastRun 'version'
  if ($lastVersion) { Add-Result 'OK' 'آخر إصدار فُتح' "الإصدار $lastVersion بتاريخ $(Format-When (Read-Field $lastRun 'at'))" }
  else { Add-Result 'WARN' 'آخر إصدار فُتح' 'لا يوجد last-run.json — التطبيق لم يكتمل إقلاعه على هذا الجهاز بعد' }

  # 3) مؤشر مكان القاعدة
  $pointer = Read-JsonFile (Join-Path $Profile 'db-location.json')
  $custom = Read-Field $pointer 'customDbPath'
  $dbPath = $custom
  if (-not $dbPath) { $dbPath = Join-Path $Profile 'shopsys.db' }
  $pointerState = if ($custom) { "مكان مخصص: $custom" } else { "الافتراضي داخل مجلد البيانات" }
  if ($custom -and $InstallDir -and $custom.StartsWith($InstallDir.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
    Add-Result 'FAIL' 'مكان القاعدة' "$pointerState — داخل شجرة التثبيت (تُحذف عند التحديث!)" }
  else { Add-Result 'OK' 'مكان القاعدة' $pointerState }

  # 4) ملف القاعدة
  $dbState = Test-SqliteFile $dbPath
  switch ($dbState) {
    'ok' {
      $file = Get-Item -LiteralPath $dbPath
      $detail = "$(Format-Size $file.Length) · آخر كتابة $($file.LastWriteTime.ToString('yyyy-MM-dd HH:mm'))"
      $wal = "${dbPath}-wal"
      if (Test-Path -LiteralPath $wal -PathType Leaf) {
        $walSize = (Get-Item -LiteralPath $wal).Length
        if ($walSize -gt 0) { $detail += " · ملف WAL $(Format-Size $walSize) (يُدمج عند الإغلاق النظيف)" }
      }
      Add-Result 'OK' 'ملف القاعدة (SQLite)' $detail
    }
    'missing' { Add-Result 'FAIL' 'ملف القاعدة (SQLite)' "غير موجود: $dbPath" }
    default { Add-Result 'FAIL' 'ملف القاعدة (SQLite)' "الملف موجود لكن ترويسته ليست SQLite ($dbState): $dbPath — لا تُفتح بأداة أخرى؛ خذ نسخة من المجلد كاملًا" }
  }

  # 5) النسخ الاحتياطية
  $bases = @((Join-Path (Split-Path -Parent $dbPath) 'backups'), (Join-Path $Profile 'backups'))
  foreach ($extraBase in $ExtraBackupBases) { if ($extraBase) { $bases += $extraBase } }
  $secondary = Read-Field $pointer 'secondaryBackupDir'
  if ($secondary) { $bases += $secondary }
  $backups = @(Get-BackupFiles $bases)
  if ($backups.Count -eq 0) {
    Add-Result 'WARN' 'النسخ الاحتياطية' 'لا توجد نسخ .db في أي من المجلدات المعروفة — أنشئ نسخة يدوية من داخل التطبيق قبل التحديث'
  } else {
    $newest = $backups[0]
    $ageHours = ([DateTime]::Now - $newest.Written).TotalHours
    $level = 'OK'
    if ($ageHours -gt 24) { $level = 'WARN' }
    $state = Test-SqliteFile $newest.Path
    if ($state -ne 'ok') { $level = 'FAIL' }
    $detail = "أحدثها $($newest.Written.ToString('yyyy-MM-dd HH:mm')) ($($newest.Kind)) · $(Format-Size $newest.Size) · عدد الموجود $($backups.Count) · ترويسة: $state"
    if ($ageHours -gt 24) { $detail += " · عمرها $([int][Math]::Floor($ageHours / 24)) يومًا" }
    # توزيع الأنواع يُظهر أن نسخة «قبل التحديث» موجودة فعلًا بعد كل تحديث (وعد المالك: نسخة قبل كل تحديث)
    $kindCounts = @{}
    foreach ($backup in $backups) { $kindCounts[$backup.Kind] = 1 + [int]$kindCounts[$backup.Kind] }
    $detail += ' · الأنواع: ' + (($kindCounts.Keys | Sort-Object | ForEach-Object { "$_ $($kindCounts[$_])" }) -join '، ')
    $newestPreUpdate = $backups | Where-Object { $_.Kind -eq 'pre-update' } | Select-Object -First 1
    if ($newestPreUpdate) { $detail += " · آخر نسخة قبل تحديث: $($newestPreUpdate.Written.ToString('yyyy-MM-dd HH:mm'))" } else { $detail += ' · لا توجد نسخة «قبل تحديث»' }
    Add-Result $level 'النسخ الاحتياطية' $detail
  }

  # 6) السجل
  $facts = Get-LogFacts (Join-Path $Profile 'main.log') $LogLines
  if (-not $facts.Exists) { Add-Result 'WARN' 'سجل التشغيل main.log' 'غير موجود' }
  else {
    $level = 'OK'
    if ($facts.Fatal24h -gt 0) { $level = 'FAIL' }
    $detail = "$(Format-Size $facts.Size) · أخطاء قاتلة في آخر 24 ساعة: $($facts.Fatal24h)"
    if ($facts.LastDb) { $detail += " · آخر إقلاع: $(Protect-LogLine $facts.LastDb)" }
    Add-Result $level 'سجل التشغيل main.log' $detail
    if ($facts.LastUpdate) { Add-Result 'INFO' 'آخر حالة محدِّث' (Protect-LogLine $facts.LastUpdate) }
    # وسم shutdown لا يُكتب إلا عند مشكلة في الإغلاق (حفظ/نسخة/إغلاق القاعدة) — الإغلاق النظيف لا يسجّل شيئًا
    if ($facts.LastShutdown) { Add-Result 'WARN' 'آخر إغلاق لم يكتمل دون مشكلة' ((Protect-LogLine $facts.LastShutdown) + ' — أرسل هذا السطر إلى المطور') }
  }
}

# ───────────────────────── التقرير ─────────────────────────
function Write-Report([string]$Body) {
  if (-not $ReportDir) { $ReportDir = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Tahakom-Backups\checks' }
  if (-not (Test-Path -LiteralPath $ReportDir -PathType Container)) { New-Item -ItemType Directory -Path $ReportDir -Force | Out-Null }
  $file = Join-Path $ReportDir ('tahakom-check-' + (Get-Date).ToString('yyyyMMdd-HHmmss') + '.txt')
  $Body | Out-File -LiteralPath $file -Encoding utf8
  Write-Host ''
  Write-Host "التقرير محفوظ في: $file"
  return $file
}

# ───────────────────────── اختبار ذاتي ─────────────────────────
function Invoke-SelfTest {
  $root = Join-Path $env:TEMP ('tahakom-check-selftest-' + [Guid]::NewGuid().ToString('N'))
  $profile = Join-Path $root 'profile'
  $dbDir = Join-Path $root 'db'
  $backupDir = Join-Path $profile 'backups\pre-update'
  New-Item -ItemType Directory -Path $dbDir -Force | Out-Null
  New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
  $problems = New-Object System.Collections.ArrayList
  Write-Host ''
  Write-Host "===== اختبار ذاتي (سكربت الإصدار $script:ScriptVersion): الأسطر التالية عن ملفات نموذجية مؤقتة، وليست فحصًا لجهازك ====="
  try {
    $header = [System.Text.Encoding]::ASCII.GetBytes("SQLite format 3`0")
    $bytes = New-Object byte[] 4096
    [Array]::Copy($header, $bytes, $header.Length)
    $dbFile = Join-Path $dbDir 'shopsys.db'
    [System.IO.File]::WriteAllBytes($dbFile, $bytes)
    [System.IO.File]::WriteAllBytes((Join-Path $backupDir 'pre-update-1.0.0-2026-01-01T00-00-00-000Z.db'), $bytes)
    [System.IO.File]::WriteAllText((Join-Path $dbDir 'corrupt.db'), 'not a database at all')
    @{ version = '0.0.0-selftest'; at = '2026-01-01T00:00:00.000Z' } | ConvertTo-Json -Compress | Out-File -LiteralPath (Join-Path $profile 'last-run.json') -Encoding utf8
    @{ customDbPath = $dbFile; secondaryBackupDir = $null; lastFileBackupAt = $null; customDbOpenedAt = $null } | ConvertTo-Json -Compress | Out-File -LiteralPath (Join-Path $profile 'db-location.json') -Encoding utf8
    $log = @(
      '[2026-01-01T00:00:00.000Z] [boot] بدء 0.0.0-selftest',
      '[2026-01-01T00:00:01.000Z] [db] قاعدة SQLite جاهزة: ' + $dbFile + ' (مكان مخصص) (مخطط 2)',
      '[2026-01-01T00:00:02.000Z] [updater] لا يوجد تحديث أحدث من 0.0.0-selftest',
      '[2026-01-01T00:00:03.000Z] [security] token=abc123 must be hidden',
      '[2026-01-01T00:00:04.000Z] [fatal] مثال لخطأ قاتل قديم'
    )
    # Out-File في 5.1 يكتب BOM — الاختبار يغطي بذلك ملف سجل يبدأ بالعلامة
    $log | Out-File -LiteralPath (Join-Path $profile 'main.log') -Encoding utf8

    if ((Test-SqliteFile $dbFile) -ne 'ok') { [void]$problems.Add('ترويسة SQLite السليمة لم تُتعرف') }
    if ((Test-SqliteFile (Join-Path $dbDir 'corrupt.db')) -ne 'not-sqlite') { [void]$problems.Add('ملف غير SQLite لم يُكشف') }
    if ((Test-SqliteFile (Join-Path $dbDir 'missing.db')) -ne 'missing') { [void]$problems.Add('ملف مفقود لم يُكشف') }
    $lastRun = Read-JsonFile (Join-Path $profile 'last-run.json')
    if ((Read-Field $lastRun 'version') -ne '0.0.0-selftest') { [void]$problems.Add('قراءة last-run.json فشلت') }
    $pointer = Read-JsonFile (Join-Path $profile 'db-location.json')
    if ((Read-Field $pointer 'customDbPath') -ne $dbFile) { [void]$problems.Add('قراءة db-location.json فشلت') }
    $backups = @(Get-BackupFiles @((Join-Path $profile 'backups')))
    if ($backups.Count -ne 1 -or $backups[0].Kind -ne 'pre-update') { [void]$problems.Add('حصر النسخ الاحتياطية فشل') }
    $facts = Get-LogFacts (Join-Path $profile 'main.log') 10
    if ($facts.Lines.Count -ne 4) { [void]$problems.Add('تصفية سطور السجل فشلت: ' + $facts.Lines.Count) }
    if ($facts.Fatal24h -ne 0) { [void]$problems.Add('خطأ قديم حُسب ضمن 24 ساعة') }
    $protected = Protect-LogLine '[2026-01-01T00:00:03.000Z] [security] token=abc123 must be hidden'
    if ($protected -notmatch 'محجوب' -or $protected -match 'abc123') { [void]$problems.Add('حجب السطر الحساس فشل') }
    $script:Results.Clear(); $script:Failures = 0; $script:Warnings = 0
    Invoke-ProfileChecks $profile (Join-Path $root 'install')
    $titles = @($script:Results | ForEach-Object { $_.Title })
    if ($titles -notcontains 'ملف القاعدة (SQLite)') { [void]$problems.Add('فحص القاعدة داخل التقرير لم يظهر') }
    if ($script:Failures -ne 0) { [void]$problems.Add('فحوص الملف النموذجي أعطت ✗ مع أن السكربت سليم') }
    $backupResult = @($script:Results | Where-Object { $_.Title -eq 'النسخ الاحتياطية' })
    if ($backupResult.Count -ne 1 -or $backupResult[0].Detail -notmatch 'عدد الموجود 1 ') { [void]$problems.Add('تقرير الاختبار الذاتي خلط نسخ الجهاز الحقيقية بالملفات النموذجية') }
    $bootShown = @($facts.Lines | Where-Object { $_ -match '\[boot\]' }).Count -eq 1
    if (-not $bootShown) { [void]$problems.Add('سطر الإقلاع الأول في السجل لم يُقرأ (علامة BOM؟)') }
    $report = Write-Report (($script:Results | ForEach-Object { "$($_.Level) $($_.Title) — $($_.Detail)" }) -join "`r`n")
    Write-Output "تقرير الاختبار الذاتي: $report"
  } finally {
    try { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction Stop } catch { }
  }
  if ($problems.Count -gt 0) {
    Write-Output '✗ فشل الاختبار الذاتي:'
    foreach ($problem in $problems) { Write-Output "  - $problem" }
    exit 1
  }
  Write-Output '✓ الاختبار الذاتي ناجح: السكربت يعمل على هذا الجهاز (قراءة/تحليل/تقرير). شغّله الآن بلا -SelfTest.'
  exit 0
}

# ───────────────────────── التنفيذ ─────────────────────────
if ($SelfTest) { Invoke-SelfTest }

$os = Get-CimInstance Win32_OperatingSystem
$caption = $os.Caption
$build = $os.Version
$bits = if ([System.Environment]::Is64BitOperatingSystem) { '64-bit' } else { '32-bit' }
$install = Get-InstallInfo
$profile = Join-Path $env:APPDATA $script:ProfileName
$running = @(Get-Process -Name 'Tahakom' -ErrorAction SilentlyContinue)

$intro = @(
  'تقرير فحص تَحَكَّم — قراءة فقط',
  "سكربت الفحص: الإصدار $script:ScriptVersion",
  "التاريخ: $((Get-Date).ToString('yyyy-MM-dd HH:mm'))",
  "النظام: $caption (إصدار $build، $bits)",
  "المستخدم: $env:USERNAME",
  ''
)
Write-Output ($intro -join "`r`n")

Add-Result 'INFO' 'نظام التشغيل' "$caption (إصدار $build، $bits)"
if ($running.Count -gt 0) { Add-Result 'WARN' 'التطبيق يعمل الآن' "عدد العمليات: $($running.Count) — أغلقه قبل أي نسخة احتياطية أو تحديث؛ الفحص نفسه لا يضرّه" }
else { Add-Result 'OK' 'التطبيق يعمل الآن' 'لا — مغلق' }

if ($install.Exe) {
  $versionText = $install.Version
  if (-not $versionText) { $versionText = $install.DisplayVersion }
  if (-not $versionText) { $versionText = 'غير معروف' }
  Add-Result 'OK' 'التثبيت' "الإصدار المثبّت $versionText · $($install.InstallDir) · المصدر: $($install.Source)"
  $updateYml = Join-Path $install.InstallDir 'resources\app-update.yml'
  if (Test-Path -LiteralPath $updateYml -PathType Leaf) {
    $lines = @(Get-Content -LiteralPath $updateYml | Where-Object { $_ -match '^\s*(provider|url):' } | ForEach-Object { $_.Trim() })
    Add-Result 'INFO' 'قناة التحديث' ($lines -join ' · ')
  } else { Add-Result 'WARN' 'قناة التحديث' 'resources\app-update.yml غير موجود في التثبيت' }
} elseif ($install.InstallDir) {
  Add-Result 'FAIL' 'التثبيت' "المجلد موجود لكن $script:ExeName غير موجود فيه: $($install.InstallDir)"
} else {
  Add-Result 'FAIL' 'التثبيت' 'لم يُعثر على تثبيت (السجل/اختصار سطح المكتب/المكان الافتراضي) — إن كان مثبتًا لمستخدم آخر فشغّل السكربت من حسابه'
}

$documentsDir = [Environment]::GetFolderPath('MyDocuments')
$extraBackupBases = @()
if ($documentsDir) { $extraBackupBases += (Join-Path $documentsDir 'Tahakom-Backups') }
Invoke-ProfileChecks $profile $install.InstallDir $extraBackupBases

# مساحة الأقراص
$roots = New-Object System.Collections.Generic.List[string]
if ($install.InstallDir) { $roots.Add(([System.IO.Path]::GetPathRoot($install.InstallDir))) }
$pointerForDisk = Read-JsonFile (Join-Path $profile 'db-location.json')
$dbForDisk = Read-Field $pointerForDisk 'customDbPath'
if (-not $dbForDisk) { $dbForDisk = Join-Path $profile 'shopsys.db' }
$roots.Add(([System.IO.Path]::GetPathRoot($dbForDisk)))
foreach ($root in @($roots | Select-Object -Unique)) {
  try {
    $drive = New-Object System.IO.DriveInfo($root)
    if (-not $drive.IsReady) { continue }
    $freeGb = [Math]::Round($drive.AvailableFreeSpace / 1GB, 1)
    $level = 'OK'
    if ($freeGb -lt 1) { $level = 'FAIL' } elseif ($freeGb -lt 5) { $level = 'WARN' }
    Add-Result $level "مساحة القرص $root" "$freeGb غيغابايت متاحة"
  } catch { }
}

# مقتطف السجل
$logBody = @()
if (-not $NoLog) {
  $facts = Get-LogFacts (Join-Path $profile 'main.log') $LogLines
  if ($facts.Lines.Count -gt 0) {
    $logBody += ''
    $logBody += "آخر $($facts.Lines.Count) سطرًا تشخيصيًا من main.log (السطور الحساسة محجوبة$(if ($RedactPaths) { '، والمسارات المحلية محجوبة' } else { '' })):"
    foreach ($line in $facts.Lines) { $logBody += ('  ' + (Protect-LogLine $line)) }
  }
}

$body = @()
$body += $intro
foreach ($result in $script:Results) {
  $mark = switch ($result.Level) { 'OK' { '✓' } 'WARN' { '⚠' } 'INFO' { '·' } default { '✗' } }
  $line = "$mark $($result.Title)"
  if ($result.Detail) { $line = "$line — $($result.Detail)" }
  $body += $line
}
$body += $logBody
$body += ''
$body += "الخلاصة: ✗ $script:Failures · ⚠ $script:Warnings · ✓ $(@($script:Results | Where-Object { $_.Level -eq 'OK' }).Count)"
$report = Write-Report ($body -join "`r`n")
Write-Output ''
Write-Output "الخلاصة: ✗ $script:Failures · ⚠ $script:Warnings — التقرير: $report"
if ($script:Failures -gt 0) { exit 1 }
exit 0
