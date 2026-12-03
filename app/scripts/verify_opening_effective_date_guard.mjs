/**
 * verify_opening_effective_date_guard.mjs — الطبقة ④ من منهجية الفحص: **تحصين المدخلات**
 * حارس تاريخ سريان الرصيد الافتتاحي — البند 7 (متابعة) من خطة التدقيق المحاسبي الشامل (الفجوة 5 في
 * «مراجعة المشاريع وضريبة السعودية»: الأرصدة الافتتاحية).
 * الفجوة المؤكدة بالتجربة قبل العلاج: المسارات الثلاثة (`setOpeningBalance` و`setOpeningItemStock` و
 * `declareOpeningCapital`) كانت تقبل `effectiveDate` مستقبلياً — بلا سنوات مالية مطلقاً، وحتى **داخل** السنة
 * المالية المفتوحة (2026-12-20 واليوم 2026-12-03) — بينما كل ترحيل مؤرخ آخر يرفض المستقبل («تاريخ الفاتورة لا يكون
 * في المستقبل»). فيُرحَّل قيد الافتتاح بتاريخ لم يأتِ فلا تراه التقارير (date <= to) ويُقال للمالك «ثُبّت ✓».
 * العلاج: نقطة عبور واحدة `checkedOpeningEffectiveDate` (repo.ts) ترفض `date > اليوم` برسالة تسمّي التاريخين وتبين
 * المعالجة — بلا أثر جزئي. والرصيد الافتتاحي وضعٌ قائم بتاريخ الانتقال (IAS 1 / IFRS for SMEs §34): لا مستقبل.
 * يثبت أن:
 * 1) رصيد عميل/حساب عام بتاريخ مستقبلي (غداً/بعد سنة/2999) → رفض بلا قيد ولا خريطة — بلا سنوات مالية وداخل السنة المفتوحة.
 * 2) حارس السنة المقفلة القائم كما كان (2025 مقفلة + 2026 مفتوحة: 2025-06-30 مرفوض برسالته)؛ واليوم والأمس وتاريخ
 *    الانتقال القديم مقبولة بتاريخها.
 * 3) التعديل اللاحق بمفتاح قائم وتاريخ مستقبلي → رفض ولا يُرحَّل قيد فرق (الخريطة كما كانت).
 * 4) إعلان رأس المال والمخزون الافتتاحي (صنف بلا رصيد سابق) بتاريخ مستقبلي → رفض بلا أثر (الكمية والخريطة كما كانت)؛
 *    وباليوم → قيد بتاريخ اليوم.
 * 5) حقيقة الفجوة قبل العلاج موثّقة من الكود: الحارس في نقطة العبور التي تمر بها المسارات الثلاثة.
 * 6) تنبيه البيانات التاريخية: الثوابت العشر تعلّم قيداً بتاريخ مستقبلي (تحذير لا خطأ) ولا تعدّله؛ وقيود اليوم لا تُعلَّم.
 * 7) الواجهة: حقل تاريخ السريان `max` = اليوم (المتصفح يمنع اختيار يوم مستقبلي).
 * 8) الثوابت العشر (auditKit) بعد كل السيناريوهات.
 * تشغيل: node --experimental-strip-types scripts/verify_opening_effective_date_guard.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
const mem = new Map()
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k), clear: () => mem.clear() }
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true }
mem.set('shopsys-app', JSON.stringify({ state: { setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true, allowNegativeStock: true, countryCode: 'SA', activityId: 'grocery', vatPercent: 15, taxRegistrationStatus: 'registered', taxInclusive: false }, fiscalYears: [] }, version: 2 }))

const here = dirname(fileURLToPath(import.meta.url))
const { useDataStore, useRawDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { todayLocalIso } = await import('../src/core/time.ts')
const { openingKey } = await import('../src/core/openingBalances.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()
const TODAY = todayLocalIso()
const addDays = (iso, days) => { const d = new Date(`${iso}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
const TOMORROW = addDays(TODAY, 1), NEXT_YEAR = addDays(TODAY, 400)

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const snapshot = () => JSON.stringify({ j: S().journal.length, o: S().openingBalances, i: S().openingItems, c: S().openingDeclaredCapitalMinor, q: S().items.map((x) => x.stockQty) })
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | ')) }
/** يحاول العملية ويعيد { accepted, message, unchanged } */
const attempt = (fn) => { const before = snapshot(); try { fn(); return { accepted: true, message: '', unchanged: snapshot() === before } } catch (e) { return { accepted: false, message: e.message, unchanged: snapshot() === before } } }
const rejected = (r, pattern) => !r.accepted && pattern.test(r.message) && r.unchanged

console.log(`🧾 التأسيس: منشأة سعودية مسجلة · اليوم ${TODAY} · بلا سنوات مالية أولاً ثم بسنة مفتوحة`)
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', notes: '', creditLimitMinor: 0 })

/* ─── 1) رصيد افتتاحي بتاريخ مستقبلي → رفض ─── */
for (const [label, years] of [['بلا سنوات مالية', []], ['داخل السنة المفتوحة 2026', [{ id: 2, nameAr: '2026', startDate: `${TODAY.slice(0, 4)}-01-01`, endDate: `${TODAY.slice(0, 4)}-12-31`, status: 'open' }]]]) {
  useAppStore.setState({ fiscalYears: years })
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `عميل ${label}`, phone: '', notes: '', creditLimitMinor: 0 })
  const cid = S().customers.at(-1).id
  const ckey = openingKey('customer', cid)
  console.log(`\n1️⃣ رصيد افتتاحي بتاريخ مستقبلي → رفض بلا أثر (${label})`)
  for (const [name, date] of [['غداً', TOMORROW], ['بعد سنة', NEXT_YEAR], ['2999-01-01', '2999-01-01']]) {
    const r = attempt(() => S().setOpeningBalance({ kind: 'customer', refId: cid, amountMinor: 50_000, label: 'عميل', effectiveDate: date }))
    ok(`عميل بتاريخ ${name} (${date}) → رفض برسالة تسمّي التاريخين، بلا قيد ولا مفتاح`, rejected(r, new RegExp(`تاريخ سريان الرصيد الافتتاحي لا يكون في المستقبل \\(${date} بعد اليوم ${TODAY}\\)`)) && !(ckey in S().openingBalances) && !S().journal.some((e) => e.lines.some((l) => l.accountCode === '1104' && l.note?.includes(`عميل ${label}`))), r.message)
  }
  const rAcc = attempt(() => S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة واردة', effectiveDate: TOMORROW }))
  ok('حساب عام 2102 (ضريبة واردة) بتاريخ مستقبلي → رفض بلا أثر (المسار نفسه)', rejected(rAcc, /لا يكون في المستقبل/) && !('account:2102' in S().openingBalances), `${rAcc.message} | unchanged=${rAcc.unchanged}`)
  ok('الرسالة تبيّن المعالجة: «قائم بتاريخ الانتقال: اليوم أو قبله؛ صحّح التاريخ»', /قائم بتاريخ الانتقال: اليوم أو قبله؛ صحّح التاريخ/.test(rAcc.message))
  invariants(`بعد الرفض (${label})`)

  /* ─── 2) الحارس القائم والماضي مقبول ─── */
  console.log(`\n2️⃣ الماضي واليوم مقبولة بتاريخها؛ وحارس السنة المقفلة القائم كما كان (${label})`)
  const OLD_DATE = years.length ? `${TODAY.slice(0, 4)}-01-01` : `${Number(TODAY.slice(0, 4)) - 1}-12-31`
  const past = attempt(() => S().setOpeningBalance({ kind: 'customer', refId: cid, amountMinor: 10_000, label: 'عميل', effectiveDate: OLD_DATE }))
  ok(`تاريخ الانتقال القديم (${OLD_DATE}) → أول قيد بتاريخه كما كان`, past.accepted && S().journal.at(-1)?.date === OLD_DATE && S().openingBalances[ckey] === 10_000, `${past.message} | date=${S().journal.at(-1)?.date}`)
  const yesterday = attempt(() => S().setOpeningBalance({ kind: 'customer', refId: cid, amountMinor: 15_000, label: 'عميل', effectiveDate: addDays(TODAY, -1) }))
  ok('تعديل لاحق بتاريخ أمس → قيد الفرق فقط (5000) بتاريخ اليوم (التصميم القائم)', yesterday.accepted && S().journal.at(-1)?.lines.find((l) => l.accountCode === '1104')?.debit === 5_000 && S().journal.at(-1)?.date === TODAY, yesterday.message)
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `عميل ثانٍ ${label}`, phone: '', notes: '', creditLimitMinor: 0 })
  const today = attempt(() => S().setOpeningBalance({ kind: 'customer', refId: S().customers.at(-1).id, amountMinor: 30_000, label: `عميل ثانٍ ${label}`, effectiveDate: TODAY }))
  ok('رصيد جديد بتاريخ اليوم → قيد بتاريخ اليوم', today.accepted && S().journal.at(-1)?.date === TODAY, today.message)

  /* ─── 3) التعديل اللاحق بتاريخ مستقبلي ─── */
  console.log(`\n3️⃣ التعديل اللاحق بمفتاح قائم وتاريخ مستقبلي → رفض ولا قيد فرق (${label})`)
  const n0 = S().journal.length, map0 = S().openingBalances[ckey]
  const rAdj = attempt(() => S().setOpeningBalance({ kind: 'customer', refId: cid, amountMinor: 99_000, label: 'عميل', effectiveDate: TOMORROW }))
  ok('مفتاح قائم + تاريخ مستقبلي → رفض، الخريطة كما كانت ولا قيد', rejected(rAdj, /لا يكون في المستقبل/) && S().journal.length === n0 && S().openingBalances[ckey] === map0, rAdj.message)

  /* ─── 4) رأس المال والمخزون ─── */
  console.log(`\n4️⃣ إعلان رأس المال والمخزون الافتتاحي بتاريخ مستقبلي → رفض بلا أثر (${label})`)
  const rCap = attempt(() => S().declareOpeningCapital(100_000, TOMORROW))
  ok('إعلان رأس المال بتاريخ مستقبلي → رفض، لا 3101/3102 ولا تعلن', rejected(rCap, /تاريخ سريان الرصيد الافتتاحي لا يكون في المستقبل/) && S().openingDeclaredCapitalMinor === null, rCap.message)
  S().addItem({ nameAr: `صنف ${label}`, sku: `OPEN-DATE-${label.length}`, barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: 0, stockQty: 0, priceMinor: 10_000, minQty: 0 })
  const itemId = S().items.at(-1).id
  const rStock = attempt(() => S().setOpeningItemStock({ itemId, qty: 3, unitCostMinor: 1_000, effectiveDate: TOMORROW }))
  ok('مخزون افتتاحي (صنف بلا رصيد سابق) بتاريخ مستقبلي → رفض، الكمية 0 ولا 1103', rejected(rStock, /لا يكون في المستقبل/) && S().items.find((x) => x.id === itemId)?.stockQty === 0, rStock.message)
  const rStockToday = attempt(() => S().setOpeningItemStock({ itemId, qty: 3, unitCostMinor: 1_000, effectiveDate: TODAY }))
  ok('وبتاريخ اليوم → 1103 مدين 3000 / 3101 دائن بتاريخ اليوم والكمية 3', rStockToday.accepted && S().journal.at(-1)?.date === TODAY && S().journal.at(-1)?.lines.find((l) => l.accountCode === '1103')?.debit === 3_000 && S().items.find((x) => x.id === itemId)?.stockQty === 3, rStockToday.message)
}

/* ─── 2b) حارس السنة المقفلة القائم كما كان ─── */
console.log('\n2b️⃣ حارس السنة المقفلة القائم («الدفتر يحمي نفسه») لم يتغير: 2025-06-30 داخل سنة مقفلة → رفض برسالته')
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed' }, { id: 2, nameAr: `${TODAY.slice(0, 4)}`, startDate: `${TODAY.slice(0, 4)}-01-01`, endDate: `${TODAY.slice(0, 4)}-12-31`, status: 'open' }] })
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل مقفلة', phone: '', notes: '', creditLimitMinor: 0 })
const rClosed = attempt(() => S().setOpeningBalance({ kind: 'customer', refId: S().customers.at(-1).id, amountMinor: 10_000, label: 'عميل مقفلة', effectiveDate: '2025-06-30' }))
ok('2025-06-30 → رفض برسالة السنة المقفلة (لا يمرّ على حارس المستقبل لأنه ماضٍ)', rejected(rClosed, /داخل السنة المالية المقفلة «2025»/), rClosed.message)
const rBad = attempt(() => S().setOpeningBalance({ kind: 'customer', refId: S().customers.at(-1).id, amountMinor: 10_000, label: 'عميل مقفلة', effectiveDate: '2026-02-30' }))
ok('صيغة غير صالحة 2026-02-30 → رفض «غير صالح» كما كان', rejected(rBad, /تاريخ سريان الرصيد الافتتاحي غير صالح/), rBad.message)
useAppStore.setState({ fiscalYears: [] })

/* ─── 5) الحارس في نقطة العبور ─── */
console.log('\n5️⃣ الكود: الحارس في `checkedOpeningEffectiveDate` التي تمر بها المسارات الثلاثة')
const repoSrc = readFileSync(join(here, '..', 'src', 'data', 'repo.ts'), 'utf8')
const fnStart = repoSrc.indexOf('function checkedOpeningEffectiveDate(')
const fnBody = repoSrc.slice(fnStart, repoSrc.indexOf('\n}\n', fnStart) + 3)
ok('الدالة ترفض date > todayLocalIso() برسالة «لا يكون في المستقبل»', /if \(date > today\) \{\s*throw new Error\(`تاريخ سريان الرصيد الافتتاحي لا يكون في المستقبل/.test(fnBody))
const calls = [...repoSrc.matchAll(/checkedOpeningEffectiveDate\(/g)].length - 1
ok(`استدعاءان مباشران: setOpeningBalance (والمخزون الافتتاحي يمر عبره) · declareOpeningCapital (${calls})`, calls === 2 && repoSrc.includes("get().setOpeningBalance({ kind: 'item_stock'"), calls)
ok('الواجهة: حقل تاريخ السريان max={todayLocalIso()}', readFileSync(join(here, '..', 'src', 'ui', 'pages', 'OpeningBalancesPage.tsx'), 'utf8').includes('max={todayLocalIso()}'))

/* ─── 6) تنبيه البيانات التاريخية ─── */
console.log('\n6️⃣ تنبيه البيانات التاريخية: قيد بتاريخ مستقبلي يُعلَّم (تحذير) ولا يُعدَّل')
const n = S().journal.length + 1
const legacy = { ...S().journal.at(-1), id: n, entryNumber: n, date: '2999-06-01', sourceType: 'manual', description: 'قيد تاريخي مستقبلي', lines: [{ accountCode: '1101', debit: 5_000, credit: 0 }, { accountCode: '3101', debit: 0, credit: 5_000 }] }
const r = checkInvariants({ st: () => ({ ...useRawDataStore.getState(), journal: [...S().journal, legacy] }) }, { allowNegativeTreasury: true })
ok('تحذير «ث3 قيد #n (manual) بتاريخ مستقبلي 2999-06-01 — لا تراه التقارير حتى يحين؛ راجعه»', r.warnings.some((w) => w.startsWith(`ث3 قيد #${n} (manual) بتاريخ مستقبلي 2999-06-01 — لا تراه التقارير حتى يحين؛ راجعه`)), r.warnings.filter((w) => w.includes('مستقبلي')).join(' | '))
ok('تحذير لا خطأ (لا يكسر البوابات) والقيد كما أُدخل (لا تعديل)', !r.errors.some((e) => e.includes('مستقبلي')) && legacy.date === '2999-06-01')
const clean = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true })
ok('قيود اليوم/الماضي لا تُعلَّم', !clean.warnings.some((w) => w.includes('بتاريخ مستقبلي')))
invariants('بعد كل السيناريوهات')

console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
