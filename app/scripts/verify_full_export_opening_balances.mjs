/**
 * verify_full_export_opening_balances.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * البيانات التاريخية في التصدير الكامل — البند 7 (متابعة 4) من خطة التدقيق المحاسبي الشامل (الفجوة 5 في
 * «مراجعة المشاريع وضريبة السعودية»: «الأرصدة الافتتاحية والبيانات التاريخية»).
 * الفجوة المؤكدة بالتجربة قبل العلاج: ورقتا «العملاء» و«الموردون» في `buildFullExportSheets` (التصدير الكامل
 * التشغيلي في صفحة النسخ الاحتياطي وشاشة القفل — ما يُسلَّم للمحاسب) كانتا تقرآن الرصيد الافتتاحي من حقل
 * `openingBalanceMinor` **لا يملكه `Customer`/`Supplier` أصلاً** ⇒ العمود يُصدَّر **فارغاً دائماً** بينما الدفتر
 * يحمل الرصيد (خريطة `openingBalances` + قيد الافتتاح + كشف الطرف). عميل برصيد منتقل 5,000.00 يظهر بلا رصيد —
 * المحاسب يطابق التصدير بالكشف فيجد فرقاً ليس في الدفتر (تصدير ≠ كشف ≠ دفتر).
 * العلاج: العمود يُقرأ من الدفتر (الخريطة نفسها التي تُرحَّل منها القيود وتقرؤها الكشوف وث7)؛ وسجل قديم يحمل
 * رقماً في الحقل القديم لا يطابق الدفتر ⇒ يُعلَّم في عمود «ملاحظة» ولا يُخمَّن ولا يُنسخ إلى العمود.
 * يثبت أن:
 * 1) عميل ومورد برصيد مُثبَّت ⇒ ورقة التصدير تحمله بالوحدة الكاملة (= الخريطة = الكشف)؛ ومن بلا رصيد ⇒ 0 بلا ملاحظة.
 * 2) لكل الأطراف في المتجر: قيمة التصدير === خريطة الدفتر === كشف الطرف (تصدير ≡ كشف ≡ دفتر) — عملاء وموردون.
 * 3) سجل قديم يحمل الحقل القديم: مخالف ⇒ العمود حقيقة الدفتر + ملاحظة تسمّي القيمتين؛ مطابق ⇒ لا ملاحظة.
 * 4) عقد الورقة: الترويسة تنتهي بـ«الرصيد الافتتاحي، نشط، ملاحظة» لورقتي الأطراف؛ وCSV يحمل الرقم في خانته.
 * 5) حقيقة الفجوة قبل العلاج موثّقة من الكود: لا قراءة للقيمة من الحقل القديم، والقراءة عبر `openingKey`،
 *    و`Customer`/`Supplier` لا تعرّفان الحقل القديم (فالقراءة القديمة كانت تعيد undefined دائماً)،
 *    وصفحتا الواجهة (النسخ الاحتياطي/شاشة القفل) تستخدمان الباني نفسه.
 * 6) الثوابت العشر (auditKit) بعد كل السيناريوهات.
 * تشغيل: node --experimental-strip-types scripts/verify_full_export_opening_balances.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))

const here = dirname(fileURLToPath(import.meta.url))
const { useDataStore, useRawDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { buildFullExportSheets, sheetToCsv } = await import('../src/core/fullExport.ts')
const { openingKey } = await import('../src/core/openingBalances.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.join(' | ')) }
const sheet = (name) => buildFullExportSheets(S()).find((sh) => sh.nameAr === name)
const OPENING_COL = 4, NOTE_COL = 6
const rowOf = (sh, id) => sh.rows.find((r) => r[0] === id)

function reset() {
  const app = useAppStore.getState()
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useDataStore.setState({ ...useRawDataStore.getState(), currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], customers: [], suppliers: [], journal: [], openingBalances: {}, openingItems: [], openingDeclaredCapitalMinor: 0, sales: [], purchases: [], vouchers: [] })
}

console.log('🧾 التأسيس: متجر فارغ الأطراف · أرصدة افتتاحية تُثبَّت من شاشة الأرصدة (خريطة + قيد)')

/* ─── 1) أطراف بأرصدة مُثبَّتة ─── */
reset()
console.log('\n1️⃣ عميل 5,000.00 ومورد 2,500.00 وعميل بلا رصيد ⇒ ورقتا التصدير تحملان الدفتر')
const debtor = S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل مدين', phone: '', notes: '', creditLimitMinor: 0 })?.id ?? S().customers.at(-1).id
const plain = S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل بلا رصيد', phone: '', notes: '', creditLimitMinor: 0 })?.id ?? S().customers.at(-1).id
const creditor = S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد دائن', phone: '', notes: '' })?.id ?? S().suppliers.at(-1).id
S().setOpeningBalance({ kind: 'customer', refId: debtor, amountMinor: 500_000, label: 'منتقل من النظام السابق' })
S().setOpeningBalance({ kind: 'supplier', refId: creditor, amountMinor: 250_000, label: 'منتقل من النظام السابق' })
ok('الدفتر يحمل الرصيدين: خريطة + قيدا افتتاح (1104 مدين / 2101 دائن)', S().openingBalances[openingKey('customer', debtor)] === 500_000 && S().openingBalances[openingKey('supplier', creditor)] === 250_000 && S().journal.filter((e) => e.sourceType === 'opening').length === 2)
{
  const customers = sheet('العملاء'), suppliers = sheet('الموردون')
  ok('ورقتا الأطراف موجودتان', Boolean(customers && suppliers))
  ok('عميل مدين: خانة الرصيد الافتتاحي = 5000 (بالوحدة الكاملة)', rowOf(customers, debtor)?.[OPENING_COL] === 5000, JSON.stringify(rowOf(customers, debtor)))
  ok('مورد دائن: خانة الرصيد الافتتاحي = 2500', rowOf(suppliers, creditor)?.[OPENING_COL] === 2500, JSON.stringify(rowOf(suppliers, creditor)))
  ok('عميل بلا رصيد: الخانة = 0 (لا فراغ)', rowOf(customers, plain)?.[OPENING_COL] === 0, JSON.stringify(rowOf(customers, plain)))
  ok('ولا ملاحظة على أي صف (لا سجلات قديمة)', [...customers.rows, ...suppliers.rows].every((r) => r[NOTE_COL] === ''))
}

/* ─── 2) تصدير ≡ كشف ≡ دفتر لكل الأطراف ─── */
reset()
console.log('\n2️⃣ لكل عميل ومورد: التصدير === خريطة الدفتر === كشف الطرف (بلا حركة)')
{
  for (const [i, amount] of [[1, 1_234_567], [2, 50], [3, 0]]) { const c = S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `عميل ${i + 1}`, phone: '', notes: '', creditLimitMinor: 0 }); if (amount) S().setOpeningBalance({ kind: 'customer', refId: c?.id ?? S().customers.at(-1).id, amountMinor: amount, label: 'منتقل' }) }
  for (const [i, amount] of [[1, 7_500], [2, 0]]) { const s = S().addSupplier({ ...EMPTY_EXTENDED, nameAr: `مورد ${i + 1}`, phone: '', notes: '' }); if (amount) S().setOpeningBalance({ kind: 'supplier', refId: s?.id ?? S().suppliers.at(-1).id, amountMinor: amount, label: 'منتقل' }) }
  const customers = sheet('العملاء'), suppliers = sheet('الموردون')
  let allMatch = true
  for (const c of S().customers) {
    const exported = rowOf(customers, c.id)?.[OPENING_COL] * 100
    const map = S().openingBalances[openingKey('customer', c.id)] ?? 0
    const statement = S().getCustomerBalance(c.id)
    if (exported !== map || exported !== statement) { allMatch = false; console.log(`     ⚠ عميل ${c.id}: export=${exported} map=${map} statement=${statement}`) }
  }
  for (const s of S().suppliers) {
    const exported = rowOf(suppliers, s.id)?.[OPENING_COL] * 100
    const map = S().openingBalances[openingKey('supplier', s.id)] ?? 0
    const statement = S().getSupplierBalance(s.id)
    if (exported !== map || exported !== statement) { allMatch = false; console.log(`     ⚠ مورد ${s.id}: export=${exported} map=${map} statement=${statement}`) }
  }
  ok(`كل العملاء (${S().customers.length}): التصدير = الخريطة = الكشف`, S().customers.length === 3 && allMatch)
  ok(`كل الموردون (${S().suppliers.length}): التصدير = الخريطة = الكشف`, S().suppliers.length === 2 && allMatch)
}
invariants('بعد 2')

/* ─── 3) سجل قديم يحمل الحقل القديم ─── */
reset()
console.log('\n3️⃣ سجل قديم يحمل `openingBalanceMinor`: مخالف ⇒ العمود حقيقة الدفتر + ملاحظة؛ مطابق ⇒ لا ملاحظة')
{
  const divergent = S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'قديم مخالف', phone: '', notes: '', creditLimitMinor: 0 })?.id ?? S().customers.at(-1).id
  const matching = S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'قديم مطابق', phone: '', notes: '', creditLimitMinor: 0 })?.id ?? S().customers.at(-1).id
  S().setOpeningBalance({ kind: 'customer', refId: matching, amountMinor: 999_00, label: 'منتقل' })
  useDataStore.setState({ customers: S().customers.map((c) => ({ ...c, openingBalanceMinor: 999_00 })) })
  const customers = sheet('العملاء')
  const d = rowOf(customers, divergent), m = rowOf(customers, matching)
  ok('مخالف: العمود = 0 (حقيقة الدفتر) — لا يُنسخ الرقم القديم', d?.[OPENING_COL] === 0, JSON.stringify(d))
  ok('مخالف: ملاحظة تسمّي القيمتين وتوجّه لشاشة الأرصدة الافتتاحية', d?.[NOTE_COL] === 'حقل افتتاحي قديم 999.00 لا يطابق الدفتر 0.00 — راجع شاشة الأرصدة الافتتاحية', d?.[NOTE_COL])
  ok('مطابق: العمود = 999 ولا ملاحظة', m?.[OPENING_COL] === 999 && m?.[NOTE_COL] === '', JSON.stringify(m))
  ok('السجل القديم نفسه لم يُعدَّل (الحقل كما أُدخل)', S().customers.every((c) => c.openingBalanceMinor === 999_00))
}

/* ─── 4) عقد الورقة و CSV ─── */
console.log('\n4️⃣ عقد الورقة: الترويسة تنتهي بـ«الرصيد الافتتاحي، نشط، ملاحظة»؛ وCSV يحمل الرقم')
for (const name of ['العملاء', 'الموردون']) {
  const sh = sheet(name)
  ok(`${name}: الترويسة = المعرف | الاسم | الهاتف | العنوان | الرصيد الافتتاحي | نشط | ملاحظة`, sh.headers.join('|') === 'المعرف|الاسم|الهاتف|العنوان|الرصيد الافتتاحي|نشط|ملاحظة', sh.headers.join('|'))
  ok(`${name}: كل صف بطول الترويسة`, sh.rows.every((r) => r.length === sh.headers.length))
}
{
  const csv = sheetToCsv(sheet('العملاء'))
  const line = csv.split('\n').find((l) => l.startsWith(`${S().customers[0].id},`)) ?? ''
  ok('CSV: خانة الرصيد الافتتاحي للعميل الأول = 0 (رقم لا فراغ)', line.split(',')[OPENING_COL] === '0', line)
}

/* ─── 5) حقيقة الفجوة قبل العلاج موثّقة من الكود ─── */
console.log('\n5️⃣ الكود: القراءة من الدفتر عبر openingKey؛ ولا قراءة للقيمة من الحقل القديم؛ والأنواع لا تعرّفه')
{
  const src = readFileSync(join(here, '..', 'src', 'core', 'fullExport.ts'), 'utf8')
  ok('fullExport.ts يستورد openingKey من openingBalances.ts', /import \{ openingKey \} from '\.\/openingBalances\.ts'/.test(src))
  ok('القراءة: map[openingKey(kind, Number(id))]', /const v = map\[openingKey\(kind, Number\(id\)\)\]/.test(src))
  ok('لا قراءة قيمة من الحقل القديم (money(x.openingBalanceMinor) غائب)', !/money\([a-z]\.openingBalanceMinor\)/.test(src))
  ok('الحقل القديم لا يُستخدم إلا للملاحظة عند المخالفة', (src.match(/openingBalanceMinor/g) ?? []).length >= 1 && /const legacy = party\.openingBalanceMinor/.test(src))
  ok('ورقتا الأطراف تُبنيان بدالة واحدة partySheet(…, customer|supplier)', /partySheet\('العملاء', s, s\.customers, 'customer'\)/.test(src) && /partySheet\('الموردون', s, s\.suppliers, 'supplier'\)/.test(src))
  const repo = readFileSync(join(here, '..', 'src', 'data', 'repo.ts'), 'utf8')
  const party = repo.slice(repo.indexOf('export interface PartyExtended {'), repo.indexOf('export interface Customer extends'))
  const customer = repo.slice(repo.indexOf('export interface Customer extends'), repo.indexOf('\n}\n', repo.indexOf('export interface Customer extends')) + 3)
  ok('PartyExtended/Customer لا يعرّفان openingBalanceMinor (فالقراءة القديمة كانت undefined دائماً)', !/openingBalanceMinor/.test(party) && !/openingBalanceMinor/.test(customer))
  for (const page of ['src/ui/pages/BackupPage.tsx', 'src/ui/LockScreen.tsx']) ok(`${page.split('/').pop()} يصدّر عبر buildFullExportSheets نفسه`, /buildFullExportSheets\(/.test(readFileSync(join(here, '..', page), 'utf8')))
}

invariants('النهائية')
console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
