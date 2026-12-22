/**
 * verify_opening_subledger_accounts_guard.mjs — الطبقة ④ من منهجية الفحص: **تحصين المدخلات**
 * حارس «الرصيد الافتتاحي الإجمالي على حسابات المراقبة المقفلة» — AUDIT-006 (الجزء الباقي — 2026-12-05).
 * الفجوة المؤكدة بالتجربة قبل العلاج: نوع «حساب عام» في `setOpeningBalance` كان يرفض فقط الحسابات المغطاة
 * بأنواع افتتاحية مخصصة (العملاء/الموردون/السلف/المخزون/رأس المال/الخزائن)، ويقبل حسابات AUDIT-011 المقفلة
 * (`LOCKED_CONTROL_ACCOUNTS`: 1106 الشيكات الواردة، 1108 العهد، 2116 العمولات المستحقة، 1114/2118 المستحق
 * بين الفروع) — دفترها المساعد مستندي بالكامل ويُمنع القيد اليدوي عليها أصلاً. رصيد افتتاحي إجمالي عليها =
 * قيد في الدفتر العام وحده يختفي من سجلها/تقريرها (الشيكات، العهد، العمولات) ولا يُقفل بمستند ⇒ الدفتر ≠ السجل
 * بنفس كسر الثابت السابع الذي أغلقه AUDIT-011 للقيد اليدوي — من باب آخر.
 * العلاج: نفس القائمة ونفس التلميحات — رفض برسالة عربية تسمّي الحساب وترشد للمستند، بلا أثر جزئي.
 * يثبت أن:
 * 1) كل حساب في LOCKED_CONTROL_ACCOUNTS يُرفض لنوع «حساب عام» برسالة تسمّي الحساب + «حساب مراقبة» + التلميح
 *    (ومن له نوع مخصص كـ1107 تأخذ رسالة النوع المخصص أولوية) — والرفض بلا أثر: الدفتر والخريطة كما كانتا؛
 * 2) لا انحدار: الحساب العادي 3102 (أرباح مرحّلة) يُقبل بقيد متوازن 3102/3101 والخريطة تحمله؛
 *    والأنواع المخصصة (1104/2101) تُرفض لحساب عام؛
 * 3) الثوابت العشر سليمة بعد السيناريوهات؛
 * 4) الإصلاح مثبت في الكود: الحارس داخل `setOpeningBalance` يستخدم `LOCKED_CONTROL_ACCOUNTS` نفسها (قائمة
 *    واحدة لا تتباعد)، والقائمة كما هي (ستة حسابات)، وتبويب «الحسابات العامة» في الواجهة لا يعرض المقفلين.
 * تشغيل: node --experimental-strip-types scripts/verify_opening_subledger_accounts_guard.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))

const here = dirname(fileURLToPath(import.meta.url))
const { useDataStore, useRawDataStore } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { LOCKED_CONTROL_ACCOUNTS, PARTY_CONTROL_ACCOUNTS } = await import('../src/core/accounting.ts')
const { openingKey, OPENING_COVERED_SYSTEM_KEYS } = await import('../src/core/openingBalances.ts')
const { STANDARD_COA } = await import('../src/core/ledger.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.join(' | ')) }
const systemKeyOf = (code) => STANDARD_COA.find((a) => a.code === code)?.systemKey ?? ''

function reset() {
  const app = useAppStore.getState()
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useDataStore.setState({ ...useRawDataStore.getState(), currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], customers: [], suppliers: [], journal: [], openingBalances: {}, openingItems: [], openingDeclaredCapitalMinor: 0, sales: [], purchases: [], vouchers: [] })
}

console.log('🧾 التأسيس: متجر فارغ · الأرصدة الافتتاحية تُثبَّت من شاشة الأرصدة (نوع «حساب عام»)')

/* ─── 1) الرفض بلا أثر ─── */
reset()
console.log('\n1️⃣ كل حساب مراقبة مقفل يُرفض برسالة تسمّي الحساب والتلميح — بلا أثر')
{
  const journalBefore = S().journal.length
  const mapBefore = JSON.stringify(S().openingBalances)
  let allRejected = true, messagesOk = true
  const covered = []
  for (const [code, hint] of Object.entries(LOCKED_CONTROL_ACCOUNTS)) {
    let message = ''
    try { S().setOpeningBalance({ kind: 'account', refId: code, amountMinor: 250_000, label: 'رصيد منتقل' }) } catch (e) { message = e.message }
    if (!message) { allRejected = false; console.log(`     ⚠ ${code} قُبل!`); continue }
    const isCovered = OPENING_COVERED_SYSTEM_KEYS.has(systemKeyOf(code))
    if (isCovered) { covered.push(code); if (!/نوع افتتاحي مخصص/.test(message)) messagesOk = false }
    else if (!(/حساب مراقبة/.test(message) && /لا رصيد افتتاحي إجمالي عليه/.test(message) && message.includes(hint))) { messagesOk = false; console.log(`     ⚠ ${code}: ${message}`) }
  }
  ok(`كل الحسابات المقفلة (${Object.keys(LOCKED_CONTROL_ACCOUNTS).length}) تُرفض لنوع «حساب عام»`, allRejected)
  ok(`الرسالة تسمّي الحساب + «حساب مراقبة» + التلميح (ومن له نوع مخصص: ${covered.join('،') || '—'} تأخذ رسالة النوع المخصص)`, messagesOk)
  ok('الرفض بلا أثر: لا قيد جديد', S().journal.length === journalBefore)
  ok('الرفض بلا أثر: الخريطة كما كانت', JSON.stringify(S().openingBalances) === mapBefore)
  ok('لا مفتاح افتتاحي لأي حساب مقفل', Object.keys(LOCKED_CONTROL_ACCOUNTS).every((c) => S().openingBalances[openingKey('account', c)] === undefined))
}

/* ─── 2) لا انحدار ─── */
reset()
console.log('\n2️⃣ لا انحدار: 3102 (أرباح مرحّلة) تُقبل بقيد متوازن؛ والأنواع المخصصة تُرفض لحساب عام')
{
  let threw = false
  try { S().setOpeningBalance({ kind: 'account', refId: '3102', amountMinor: 750_000, label: 'أرباح مرحّلة من النظام السابق' }) } catch { threw = true }
  const opening = S().journal.filter((e) => e.sourceType === 'opening')
  ok('3102 قُبلت بلا خطأ', !threw && opening.length === 1)
  const l = opening[0]?.lines ?? []
  ok('القيد: 3102 دائن 750,000.00 / 3101 مدين 750,000.00', l.find((x) => x.accountCode === '3102')?.credit === 750_000 && l.find((x) => x.accountCode === '3101')?.debit === 750_000)
  ok('الخريطة تحمل الرصيد', S().openingBalances[openingKey('account', '3102')] === 750_000)
  let dedicatedRejected = true
  for (const code of Object.keys(PARTY_CONTROL_ACCOUNTS)) { try { S().setOpeningBalance({ kind: 'account', refId: code, amountMinor: 100, label: 'x' }); dedicatedRejected = false } catch {} }
  ok('1104/2101 (لهما نوع مخصص) تُرفضان لحساب عام كما كانتا', dedicatedRejected)
  ok('لا قيد إلا افتتاح 3102', S().journal.length === 1)
}
invariants('بعد 2')

/* ─── 3) الكود ─── */
console.log('\n3️⃣ الكود: الحارس داخل setOpeningBalance يستخدم القائمة نفسها')
{
  const repo = readFileSync(join(here, '..', 'src', 'data', 'repo.ts'), 'utf8')
  const start = repo.indexOf('setOpeningBalance: (args) => {')
  const body = repo.slice(start, repo.indexOf('setOpeningItemStock: (args) => {', start))
  ok('الجسم يفحص LOCKED_CONTROL_ACCOUNTS[String(args.refId)]', /LOCKED_CONTROL_ACCOUNTS\[String\(args\.refId\)\]/.test(body))
  ok('الرسالة: «لا رصيد افتتاحي إجمالي عليه» + تلميح الحساب', /لا رصيد افتتاحي إجمالي عليه: \$\{LOCKED_CONTROL_ACCOUNTS\[String\(args\.refId\)\]\}/.test(body))
  ok('النوع المخصص له أولوية على رسالة الحساب المقفل (الفرع المغطى قبله)', body.indexOf('OPENING_COVERED_SYSTEM_KEYS.has(acc.systemKey)') < body.indexOf('LOCKED_CONTROL_ACCOUNTS[String(args.refId)]'))
  ok('القائمة تُستورد من core/accounting.ts (لا نسخة ثانية)', /import \{[^}]*LOCKED_CONTROL_ACCOUNTS[^}]*\} from '\.\.\/core\/accounting\.ts'/.test(repo))
  ok('LOCKED_CONTROL_ACCOUNTS ستة حسابات كما هي (1106/1107/1108/1114/2116/2118)', JSON.stringify(Object.keys(LOCKED_CONTROL_ACCOUNTS).sort()) === JSON.stringify(['1106', '1107', '1108', '1114', '2116', '2118']))
  const page = readFileSync(join(here, '..', 'src', 'ui', 'pages', 'OpeningBalancesPage.tsx'), 'utf8')
  ok('الواجهة: تبويب «الحسابات العامة» لا يعرض المقفلين أصلاً (ما يُرفض لا يُختار)', /tab === 'account'/.test(page) && /!LOCKED_CONTROL_ACCOUNTS\[a\.code\]/.test(page) && /import \{ LOCKED_CONTROL_ACCOUNTS \} from '\.\.\/\.\.\/core\/accounting\.ts'/.test(page))
}

console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
