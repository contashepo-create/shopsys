/**
 * verify_windows_owner_check.mjs — ① الحصر الآلي للأسطح: سكربت فحص جهاز المالك (د6) سليم بنيويًا.
 *
 * لماذا بوابة: سكربت `windows_owner_check.ps1` يُشغَّل على ويندوز عند المالك، وهذه البيئة
 * لينكس بلا PowerShell — فلا يُجرَّب هنا. الحد الأدنى المضمون هنا هو **بنيوي**:
 *   W1 الملف UTF-8 بـBOM (وإلا قرأ PowerShell 5.1 العربية رموزًا مشوهة) ويعلن `param(` وسياسة `Stop`.
 *   W2 الأقواس والسلاسل النصية متوازنة (سكربت مقطوع لا يعمل أصلًا).
 *   W3 كل أمر مكتوب يستعمل أدوات PowerShell 5.1 المعروفة فقط (لا `??` ولا ternary ولا `-AsHashtable`).
 *   W4 **قراءة فقط**: لا يكتب ولا يحذف ولا يوقف عملياتًا إلا داخل `Write-Report` (ملف التقرير
 *      ومجلده) و`Invoke-SelfTest` (مجلد مؤقت باسمه يُحذف) — وكل فتح ملف `[System.IO.File]::Open`
 *      للقراءة بمشاركة قراءة/كتابة فلا يحجب التطبيق.
 *   W5 لا يطبع مفتاح الجهاز ولا يقرأ محتواه: `device.key.enc` يُفحص وجوده بـ`Test-Path` فقط.
 *   W6 الاختبار الذاتي يغطي: ترويسة SQLite (سليم/تالف/مفقود) · قراءة JSON · حصر النسخ · تصفية
 *      السجل · حجب السطر الحساس · فحوص ملف نموذجي بلا ✗.
 *   W7 قائمة الفحص الموقَّعة موجودة وتذكر السكربت وخطوة الاختبار الذاتي أولًا وخطوات ما بعد التحديث
 *      التي لا تُغطّي هنا (إغلاق النافذة · تعدد النوافذ · الطابعات · الاستعادة).
 *
 * تشغيل: node --experimental-strip-types scripts/verify_windows_owner_check.mjs
 */
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reporter } from './auditKit.mjs'

const R = reporter('فحص جهاز المالك (د6): سكربت ويندوز وقائمة الفحص')
const root = fileURLToPath(new URL('..', import.meta.url))
const scriptPath = join(root, 'scripts', 'windows_owner_check.ps1')
const checklistPath = join(root, '..', 'docs', 'قائمة-فحص-ويندوز-عند-المالك.md')

R.section('W1 — الملف والسياسة')
const raw = readFileSync(scriptPath)
R.check(raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF, 'السكربت UTF-8 بـBOM (PowerShell 5.1 يقرأ العربية سليمة)')
const source = raw.toString('utf8').replace(/^\uFEFF/, '')
R.check(/^param\(/m.test(source) && /^\$ErrorActionPreference = 'Stop'/m.test(source), 'يعلن param(…) وسياسة الخطأ Stop')
R.check(/\[switch\]\$SelfTest/.test(source) && /if \(\$SelfTest\) \{ Invoke-SelfTest \}/.test(source), 'مفتاح -SelfTest موصول بتنفيذ الاختبار الذاتي')

R.section('W2 — التوازن النصي')
{
  // قارئ PowerShell مبسّط: تعليقات # و<# #>، سلاسل '…' (بمضاعفة '') و"…" (بالهروب `)، وهروب `؛
  // الأقواس تُعدّ خارج النصوص والتعليقات فقط — الأقواس داخل $( ) النصية متوازنة بذاتها.
  let i = 0, line = 1, bad = null
  const stack = []
  const pairs = { '{': '}', '(': ')', '[': ']' }
  const closers = new Set(['}', ')', ']'])
  while (i < source.length && !bad) {
    const ch = source[i]
    if (ch === '\n') { line++; i++; continue }
    if (ch === '<' && source.startsWith('<#', i)) { const endAt = source.indexOf('#>', i + 2); if (endAt < 0) bad = 'تعليق <# غير مغلق'; else { line += source.slice(i, endAt).split('\n').length - 1; i = endAt + 2 } continue }
    if (ch === '#') { while (i < source.length && source[i] !== '\n') i++; continue }
    if (ch === "'" ) { i++; while (i < source.length) { if (source[i] === "'" && source[i + 1] === "'") { i += 2; continue } if (source[i] === "'") { i++; break } if (source[i] === '\n') line++; i++ } continue }
    if (ch === '"') { i++; while (i < source.length) { if (source[i] === '`') { i += 2; continue } if (source[i] === '"') { i++; break } if (source[i] === '\n') line++; i++ } continue }
    if (ch === '`') { i += 2; continue }
    if (pairs[ch]) { stack.push({ ch: pairs[ch], line }); i++; continue }
    if (closers.has(ch)) { const top = stack.pop(); if (!top || top.ch !== ch) bad = `قوس مغلق غير مطابق «${ch}» عند السطر ${line}`; i++; continue }
    i++
  }
  if (!bad && stack.length) bad = `قوس مفتوح دون إغلاق عند السطر ${stack.at(-1).line}`
  R.check(bad === null, bad ?? `الأقواس والسلاسل والتعليقات متوازنة (${source.split('\n').length} سطرًا)`)
}

R.section('W3 — أدوات PowerShell 5.1 فقط')
const VERBS = 'Add|Clear|Copy|Convert|Export|ForEach|Get|Import|Join|Measure|New|Out|Remove|Rename|Select|Set|Split|Start|Stop|Test|Update|Where|Write|Sort|Format|Read|Invoke|Compare|Group|Push|Pop|Register|Unregister|Resume|Suspend|Wait|Watch|Limit|Tee|Trace|Use|Lock|Unblock|Block|Protect|Unprotect'
const cmdlets = new Set([...source.matchAll(new RegExp(`\\b(${VERBS})-([A-Z][A-Za-z]+)\\b`, 'g'))].map((m) => `${m[1]}-${m[2]}`))
const allowed = new Set(['Get-Content', 'Out-File', 'ConvertFrom-Json', 'ConvertTo-Json', 'Get-ItemProperty', 'Get-ChildItem', 'Test-Path', 'Join-Path', 'Split-Path', 'Get-Item', 'Remove-Item', 'New-Item', 'Select-Object', 'Where-Object', 'ForEach-Object', 'Sort-Object', 'Get-Process', 'Get-CimInstance', 'Write-Output', 'Write-Host', 'Get-Date', 'Read-Field', 'Read-JsonFile', 'Read-SharedText', 'Read-HeaderBytes', 'Test-SqliteFile', 'Format-Size', 'Format-When', 'Protect-LogLine', 'Get-InstallInfo', 'Get-BackupFiles', 'Get-LogFacts', 'Invoke-ProfileChecks', 'Add-Result', 'Write-Report', 'Invoke-SelfTest', 'New-Object', 'Out-Null'])
const unknown = [...cmdlets].filter((name) => !allowed.has(name))
R.check(unknown.length === 0, 'كل أمر مستعمل معروف في PowerShell 5.1 أو دالة معرَّفة في السكربت', unknown.join(' · '))
R.check(!/\?\?/.test(source) && !/\)\s*\?\s*['"]/.test(source) && !/-AsHashtable/.test(source) && !/-Parallel/.test(source), 'لا صيغ PowerShell 7 الحصرية (?? · ternary · -AsHashtable · -Parallel)')

R.section('W4 — قراءة فقط إلا نطاق التقرير والاختبار الذاتي')
const functionSpans = new Map()
const functionStarts = [...source.matchAll(/^function ([\w-]+)(?:\([^)]*\))? \{/gm)]
functionStarts.forEach((m, position) => {
  const end = position + 1 < functionStarts.length ? functionStarts[position + 1].index : source.length
  functionSpans.set(m[1], { start: m.index, end, body: source.slice(m.index, end) })
})
const scopeOf = (index) => {
  for (const [name, span] of functionSpans) if (index >= span.start && index < span.end) return name
  return '(النطاق العام)'
}
const functionBodies = new Map([...functionSpans].map(([name, span]) => [name, span.body]))
const writers = [...source.matchAll(/\b(Set-Content|Add-Content|Clear-Content|Copy-Item|Move-Item|Rename-Item|Stop-Process|Start-Process|Start-Service|Set-ItemProperty|New-ItemProperty|Remove-ItemProperty|Set-Item|Invoke-Expression|Invoke-WebRequest|Invoke-RestMethod|Out-Printer|Restart-Computer|Stop-Computer)\b|\[System\.IO\.(File|Directory)::(Write|Delete|Move|Copy|Create)|\.Save\(\)|reg(\.exe)?\s+(add|delete|import)/g)]
const writeScopes = writers.map((m) => ({ cmd: m[0], scope: scopeOf(m.index) }))
const outside = writeScopes.filter((w) => w.scope !== 'Write-Report' && w.scope !== 'Invoke-SelfTest')
R.check(outside.length === 0, 'لا كتابة/حذف/إيقاف/سجل ويندوز خارج Write-Report وInvoke-SelfTest', outside.map((w) => `${w.cmd}@${w.scope}`).join(' · '))
const outOfFile = [...source.matchAll(/\bOut-File\b/g)].filter((m) => !['Write-Report', 'Invoke-SelfTest'].includes(scopeOf(m.index)))
R.check(outOfFile.length === 0, 'Out-File (كتابة ملف) داخل نطاق التقرير أو الاختبار الذاتي فقط')
const newDirs = [...source.matchAll(/\bNew-Item\b/g)].filter((m) => !['Write-Report', 'Invoke-SelfTest'].includes(scopeOf(m.index)))
R.check(newDirs.length === 0, 'New-Item (إنشاء مجلد) داخل نطاق التقرير أو الاختبار الذاتي فقط')
const selfTestRemoval = [...source.matchAll(/Remove-Item -LiteralPath \$root -Recurse -Force/g)]
R.check(selfTestRemoval.length === 1 && scopeOf(selfTestRemoval[0].index) === 'Invoke-SelfTest', 'الحذف الوحيد هو مجلد الاختبار الذاتي المؤقت (باسم عشوائي داخل TEMP)')
const opens = [...source.matchAll(/\[System\.IO\.File\]::Open\(([^)]*)\)/g)]
R.check(opens.length === 2 && opens.every((m) => m[1].includes('[System.IO.FileAccess]::Read') && m[1].includes('[System.IO.FileShare]::ReadWrite')), 'كل فتح ملف للقراءة فقط بمشاركة قراءة/كتابة (لا يحجب التطبيق ولا يكتب)')
R.check(/\[System\.IO\.File\]::Open\(\$Path, \[System\.IO\.FileMode\]::Open, \[System\.IO\.FileAccess\]::Read/.test(functionBodies.get('Read-HeaderBytes') ?? ''), 'قراءة ترويسة SQLite تفتح الملف قراءةً لا تنشئه (FileMode.Open)')

R.section('W5 — الخصوصية')
R.check(!/Get-Content[^\n]*device\.key/.test(source) && !/Read-SharedText[^\n]*device\.key/.test(source), 'مفتاح الجهاز يُفحص وجوده فقط ولا يُقرأ ولا يُطبع')
R.check(/cookie\|authorization\|password\|passphrase\|secret\|token\|credential/.test(source), 'سياسة حجب السطور الحساسة نفسها من صفحة الدعم')
R.check(/'FAIL' 'مجلد بيانات التطبيق'/.test(source) && /StartsWith\(\$InstallDir\.TrimEnd/.test(source), 'يكشف مجلد البيانات المفقود والقاعدة داخل شجرة التثبيت')

R.section('W6 — الاختبار الذاتي يغطي المسارات الحرجة')
const selfTest = functionBodies.get('Invoke-SelfTest') ?? ''
for (const [label, pattern] of [
  ['ترويسة سليمة وتالية ومفقودة', /Test-SqliteFile \$dbFile\) -ne 'ok'.*Test-SqliteFile.*corrupt\.db.*-ne 'not-sqlite'.*-ne 'missing'/s],
  ['قراءة last-run.json وdb-location.json', /Read-Field \$lastRun 'version'.*Read-Field \$pointer 'customDbPath'/s],
  ['حصر النسخ الاحتياطية', /Get-BackupFiles @\(\(Join-Path \$profile 'backups'\)\)/],
  ['تصفية سطور السجل والعدّ داخل 24 ساعة', /facts\.Lines\.Count -ne 4.*facts\.Fatal24h -ne 0/s],
  ['حجب السطر الحساس', /protected -notmatch 'محجوب' -or \$protected -match 'abc123'/],
  ['كتابة تقرير وحذف المجلد المؤقت', /Write-Report.*Remove-Item -LiteralPath \$root -Recurse -Force/s],
]) R.check(pattern.test(selfTest), `الاختبار الذاتي: ${label}`)

R.section('W7 — قائمة الفحص الموقَّنة')
R.check(existsSync(checklistPath), 'docs/قائمة-فحص-ويندوز-عند-المالك.md موجودة')
const checklist = existsSync(checklistPath) ? readFileSync(checklistPath, 'utf8') : ''
R.check(checklist.includes('windows_owner_check.ps1') && checklist.includes('-SelfTest'), 'القائمة تذكر السكربت وتبدأ بالاختبار الذاتي')
R.check(/توقيع|وقَّع|الموقِّع/.test(checklist) && /الإصدار/.test(checklist), 'القائمة موقَّعة (اسم الموقِّع · الإصدار · التاريخ)')
for (const step of ['نسخة احتياطية', 'صفحة الدخول', 'الطابع', 'نافذة', 'استعادة']) R.check(checklist.includes(step), `القائمة تذكر «${step}»`)

R.done('سكربت فحص جهاز المالك وقائمة الفحص')
