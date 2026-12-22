/**
 * verify_vat_opening_reconciliation.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * الأرصدة الافتتاحية وتسوية حساب الضريبة — البند 7 من خطة التدقيق المحاسبي الشامل (الفجوة 5 في
 * «مراجعة المشاريع وضريبة السعودية»: الأرصدة الافتتاحية لم تُراجع).
 * الفجوة المؤكدة بالتجربة قبل العلاج: رصيد افتتاحي على 2102 (ضريبة مستحقة من نظام سابق) كان يُقبل
 * (3101 / 2102 — التزام حقيقي يجب إثباته كرصيد وارد: IAS 1 / IFRS for SMEs §34) ويبقى في الدفتر دائناً،
 * بينما تقرير الضريبة كان يقول «المتبقي 0» لأنه يتخطى الافتتاحي صراحةً — فيرى المالك صفراً والحساب دائن.
 * العلاج المعياري (تسوية حساب الضريبة — ممارسة التدقيق القياسية لحساب الضريبة): التقرير يعرض
 * رصيد أول الفترة + صافي إقرار الفترة − السداد ± التعديلات الافتتاحية داخل الفترة = رصيد 2102 الدفتري.
 * يثبت أن:
 * 1) الرصيد الافتتاحي على 2102 يُقبل ولا يُصنَّف مخرجات ولا مدخلات ولا تسوية، ولا يظهر في `rows` (ثابت البند 5).
 * 2) التسوية تطابق الدفتر بالقرش في كل فترة: أولها/لاحقة/يقع فيها الافتتاحي/سابقة له/مستقبلية فارغة —
 *    والمرجع هو ميزان المراجعة التفصيلي (`trialBalanceDetail`)، لا إعادة حساب بالتقرير نفسه.
 * 3) ثوابت البند 5 كما كانت: netDue = مخرجات − مدخلات؛ remaining = netDue − settled؛ والبنود لا تتأثر بالافتتاحي.
 * 4) التعديل الافتتاحي بعد أول إثبات (قيد فرق بتاريخ اليوم) يُعرض «تعديلاً على الوضع الوارد» داخل الفترة.
 * 5) العاكس لقيد افتتاحي يُتبع لأصله (يعدّل الوضع الوارد) ولا يظهر بنداً مستقلاً؛ والقيد المستقبلي لا يدخل.
 * 6) بلا أرصدة افتتاحية ضريبية: التسوية صفرية والإغلاق = remaining = الدفتر (لا تغيير على المنشآت القائمة).
 * 7) حارس التاريخ القائم يحمي الافتتاحي أصلاً: سنة مقفلة/مستقبل/تاريخ غير صالح → رفض بلا أثر (لا حاجة لحارس جديد).
 * 8) حجب ما يجب حجبه: 2102 لا يُقبل من أنواع الافتتاحي المغطاة (عميل/مورد/خزينة…) — المسار الوحيد «حساب عام».
 * 9) الواجهة: لوحة التسوية (`data-testid="vat-reconciliation"`) بخمسة صفوف تُطابق الدفتر، وCSV يسرد الصفوف نفسها،
 *    ولا تظهر اللوحة بلا وضع وارد؛ وشاشة الأرصدة الافتتاحية تعرض تلميح 2102.
 * 10) الثوابت العشر (auditKit) على كل القيود.
 * تشغيل: node --experimental-strip-types scripts/verify_vat_opening_reconciliation.mjs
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
const { vatReport, trialBalanceDetail } = await import('../src/core/financialReports.ts')
const { OPENING_COVERED_SYSTEM_KEYS } = await import('../src/core/openingBalances.ts')
const { economicSourceResolver } = await import('../src/core/journalSource.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const S = () => useDataStore.getState()
const Y26 = { from: '2026-01-01', to: '2026-12-31' }
const ALL = { from: '2000-01-01', to: '2999-12-31' }

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const bal = (code) => { let v = 0; for (const e of S().journal) for (const l of e.lines) if (l.accountCode === code) v += l.debit - l.credit; return v }
/** رصيد 2102 الختامي (دائن − مدين) بميزان المراجعة التفصيلي — المرجع الدفتري المستقل عن التقرير. */
const ledgerVat = (P, journal = S().journal) => { const r = trialBalanceDetail(journal, P).rows.find((x) => x.code === '2102'); return r ? r.closingCreditMinor - r.closingDebitMinor : 0 }
const ties = (P, journal = S().journal) => { const r = vatReport(journal, P); return r.closingBalanceMinor === ledgerVat(P, journal) }
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.slice(0, 3).join(' | ')) }
const addItem = (sku, priceMinor = 10000) => { S().addItem({ nameAr: `صنف ${sku}`, sku, barcodes: [], categoryId: 0, baseUnit: 'قطعة', costMinor: priceMinor, stockQty: 100, priceMinor: priceMinor + 500, minQty: 0 }); const it = S().items.find((i) => i.sku === sku); if (!it) throw new Error('لم يُنشأ الصنف'); return it }
const OPENING_DATE = '2025-12-31'

console.log('🧾 التأسيس: منشأة سعودية مسجلة (15٪) · خزينة 1101 · سنة مفتوحة 2026 (لا سنوات مقفلة)')
S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد', phone: '', notes: '', taxNumber: '310123456700003' })

/* ─── 1) الرصيد الافتتاحي على 2102 واردٌ لا إقرار ─── */
console.log('\n1️⃣ رصيد افتتاحي على حساب الضريبة: يُقبل (3101 / 2102) ولا يدخل أي بند ولا التفصيل')
S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة مستحقة من النظام السابق', effectiveDate: OPENING_DATE })
const openingEntry = S().journal.find((e) => e.sourceType === 'opening' && e.lines.some((l) => l.accountCode === '2102'))
ok('قيد افتتاحي متوازن: 3101 مدين 100000 / 2102 دائن 100000 بتاريخ السريان', !!openingEntry && openingEntry.date === OPENING_DATE && openingEntry.lines.some((l) => l.accountCode === '3101' && l.debit === 100_000) && openingEntry.lines.some((l) => l.accountCode === '2102' && l.credit === 100_000))
ok('الرصيد دفتري: 2102 دائن 100000 (مدين − دائن = −100000)', bal('2102') === -100_000)
const r1 = vatReport(S().journal, Y26)
ok('لا مخرجات ولا مدخلات ولا تسوية ولا صفوف — remaining كما كان (0)', r1.outputVatMinor === 0 && r1.inputVatMinor === 0 && r1.settledMinor === 0 && r1.netDueMinor === 0 && r1.remainingMinor === 0 && r1.rows.length === 0)
ok('التسوية: رصيد أول الفترة 100000 · تعديلات 0 · الإغلاق 100000 = الدفتر (كان «المتبقي 0»)', r1.openingBalanceMinor === 100_000 && r1.openingAdjustmentsMinor === 0 && r1.closingBalanceMinor === 100_000 && r1.closingBalanceMinor === ledgerVat(Y26))
const r1All = vatReport(S().journal, ALL)
ok('الفترة الشاملة: الافتتاحي داخلها ⇒ «تعديل على الوضع الوارد» 100000 لا رصيد أولها (حدود ميزان المراجعة)', r1All.openingBalanceMinor === 0 && r1All.openingAdjustmentsMinor === 100_000 && r1All.closingBalanceMinor === 100_000 && ties(ALL))
const r1Y25 = vatReport(S().journal, { from: '2025-01-01', to: '2025-12-31' })
ok('فترة 2025 (يقع فيها الافتتاحي): الإغلاق 100000 = الدفتر', r1Y25.closingBalanceMinor === 100_000 && r1Y25.openingBalanceMinor === 0 && r1Y25.openingAdjustmentsMinor === 100_000 && ties({ from: '2025-01-01', to: '2025-12-31' }))
const r1Before = vatReport(S().journal, { from: '2025-11-01', to: '2025-11-30' })
ok('فترة تسبق الافتتاحي: كل شيء صفر ومتطابق', r1Before.openingBalanceMinor === 0 && r1Before.closingBalanceMinor === 0 && ties({ from: '2025-11-01', to: '2025-11-30' }))
invariants('رصيد افتتاحي للضريبة')

/* ─── 2) مع حركة الفترة وسدادها وتعديل افتتاحي ─── */
console.log('\n2️⃣ حركة فترة + سداد + تعديل افتتاحي (قيد فرق بتاريخ اليوم): التسوية تطابق الدفتر في كل فترة')
const item = addItem('VAT-REC-1', 10_000)
S().postSale({ lines: [{ itemId: item.id, nameAr: item.nameAr, qty: 1, unitPriceMinor: 20_000, unitCostMinor: 10_000, discountPercent: 0, soldByWeight: false }], customerId: null, payment: 'cash', treasury: '1101', paidMinor: 23_000, invoiceDiscountPercent: 0, taxPercent: 15, taxInclusive: false })
S().postVoucher({ kind: 'payment', treasury: '1101', counterAccountCode: '2102', amountMinor: 60_000, description: 'سداد إقرار' })
S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 120_000, label: 'ضريبة مستحقة من النظام السابق', effectiveDate: OPENING_DATE })
const r2 = vatReport(S().journal, Y26)
ok('البنود كما كانت: مخرجات 3000 · مدخلات 0 · تسويات 60000 · netDue 3000 · remaining −57000', r2.outputVatMinor === 3_000 && r2.inputVatMinor === 0 && r2.settledMinor === 60_000 && r2.netDueMinor === 3_000 && r2.remainingMinor === 3_000 - 60_000)
ok('التعديل الافتتاحي: قيد فرق 20000 فقط (لا تكرار 120000) بتاريخ اليوم', S().journal.filter((e) => e.sourceType === 'opening' && e.lines.some((l) => l.accountCode === '2102')).reduce((a, e) => a + e.lines.find((l) => l.accountCode === '2102').credit, 0) === 120_000 && r2.openingAdjustmentsMinor === 20_000)
ok('التسوية 2026: أول الفترة 100000 + تعديل 20000 + إقرار 3000 − سداد 60000 = 63000 = الدفتر', r2.openingBalanceMinor === 100_000 && r2.openingAdjustmentsMinor === 20_000 && r2.closingBalanceMinor === 63_000 && ties(Y26))
ok('الدليل على الفجوة القائمة قبل العلاج: remaining −57000 ≠ الدفتر 63000 — التسوية وحدها هي التي تطابق', r2.remainingMinor === -57_000 && ledgerVat(Y26) === 63_000 && r2.closingBalanceMinor === ledgerVat(Y26))
for (const [label, P] of [['الشاملة', ALL], ['2025', { from: '2025-01-01', to: '2025-12-31' }], ['نوفمبر 2026', { from: '2026-11-01', to: '2026-11-30' }], ['2027 (فارغة)', { from: '2027-01-01', to: '2027-12-31' }], ['نوفمبر 2025 (قبل الافتتاحي)', { from: '2025-11-01', to: '2025-11-30' }]]) ok(`التسوية تطابق الدفتر — فترة ${label}`, ties(P))
ok('الافتتاحي لا يدخل التفصيل: لا صفوف بمصدر opening/reversal-لافتتاحي', r2.rows.every((x) => x.sourceType !== 'opening'))
invariants('حركة وسداد وتعديل افتتاحي')

/* ─── 3) العاكس والقيد المستقبلي ─── */
console.log('\n3️⃣ عاكس قيد افتتاحي يُتبع لأصله؛ والقيد المستقبلي لا يدخل')
const reversal = { id: 900_001, entryNumber: 900_001, date: '2026-02-01', description: 'عكس افتتاحي', sourceType: 'reversal', reversesEntryId: openingEntry.id, lines: [{ accountCode: '2102', debit: 40_000, credit: 0 }, { accountCode: '3101', debit: 0, credit: 40_000 }] }
const j3 = [...S().journal, reversal]
const r3 = vatReport(j3, Y26)
ok('الأصل الاقتصادي للعاكس = opening', economicSourceResolver(j3)(reversal) === 'opening')
ok('العاكس يعدّل الوضع الوارد (−40000) ولا يظهر بنداً مستقلاً، والإغلاق 23000 = الدفتر', r3.openingAdjustmentsMinor === 20_000 - 40_000 && r3.outputVatMinor === 3_000 && r3.inputVatMinor === 0 && r3.settledMinor === 60_000 && r3.rows.every((x) => x.sourceType !== 'reversal') && r3.closingBalanceMinor === 23_000 && ties(Y26, j3))
const future = { id: 900_002, entryNumber: 900_002, date: '2027-06-01', description: 'افتتاحي مستقبلي', sourceType: 'opening', lines: [{ accountCode: '3101', debit: 70_000, credit: 0 }, { accountCode: '2102', debit: 0, credit: 70_000 }] }
ok('قيد افتتاحي مستقبلي (بعد نهاية الفترة) لا يدخل الرصيد الوارد ولا التسوية', JSON.stringify(vatReport([...S().journal, future], Y26)) === JSON.stringify(r2))
ok('وداخل فترته (2027) يكون «تعديلاً» وارداً: 63000 + 70000 = 133000 = الدفتر', (() => { const P = { from: '2027-01-01', to: '2027-12-31' }; const r = vatReport([...S().journal, future], P); return r.openingBalanceMinor === 63_000 && r.openingAdjustmentsMinor === 70_000 && r.closingBalanceMinor === 133_000 && ties(P, [...S().journal, future]) })())

/* ─── 4) بلا أرصدة افتتاحية ضريبية ─── */
console.log('\n4️⃣ منشأة بلا أرصدة افتتاحية ضريبية: لا تغيير على ما كان')
const j4 = S().journal.filter((e) => !(e.sourceType === 'opening' && e.lines.some((l) => l.accountCode === '2102')))
const r4 = vatReport(j4, Y26)
ok('التسوية صفرية: الإغلاق = remaining = الدفتر (3000 − 60000 = −57000)', r4.openingBalanceMinor === 0 && r4.openingAdjustmentsMinor === 0 && r4.closingBalanceMinor === r4.remainingMinor && r4.closingBalanceMinor === -57_000 && ties(Y26, j4))
ok('رصيد 2102 المدين بالدفتر = −الإغلاق (ثابت البند 5 «رصيد 2102 = remaining» يبقى حيث لا وارد)', (() => { let v = 0; for (const e of j4) for (const l of e.lines) if (l.accountCode === '2102') v += l.debit - l.credit; return v === -r4.closingBalanceMinor })())

/* ─── 5) حارس التاريخ القائم يحمي الافتتاحي أصلاً ─── */
console.log('\n5️⃣ لا حارس جديد للتاريخ: الدفتر يحمي نفسه — سنة مقفلة / مستقبل / صيغة غير صالحة')
/* أول إثبات يحترم تاريخ السريان (التعديل اللاحق بتاريخ اليوم بالتصميم) — فالفحص على رصيد جديد لكل تاريخ */
const before = S().journal.length
const tryFreshOpening = (effectiveDate) => {
  const n = S().customers.length + 1
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: `عميل تاريخ ${n}`, phone: '', notes: '', creditLimitMinor: 0 })
  try { S().setOpeningBalance({ kind: 'customer', refId: S().customers.at(-1).id, amountMinor: 10_000, label: `عميل تاريخ ${n}`, effectiveDate }); return 'ACCEPTED' } catch (e) { return `REJECTED: ${e.message}` }
}
useAppStore.setState({ fiscalYears: [{ id: 1, nameAr: '2025', startDate: '2025-01-01', endDate: '2025-12-31', status: 'closed' }, { id: 2, nameAr: '2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'open' }] })
const closed = tryFreshOpening('2025-06-30')
ok('سنة مقفلة 2025-06-30 → رفض بلا أثر («الدفتر يحمي نفسه»)', closed.startsWith('REJECTED') && S().journal.length === before, closed)
const futureDate = tryFreshOpening('2999-01-01')
ok('تاريخ مستقبلي 2999-01-01 → رفض بلا أثر (ليس ضمن سنة مفتوحة)', futureDate.startsWith('REJECTED') && S().journal.length === before, futureDate)
const badDate = tryFreshOpening('2026-13-45')
ok('صيغة غير صالحة 2026-13-45 → رفض بلا أثر', badDate.startsWith('REJECTED') && S().journal.length === before, badDate)
useAppStore.setState({ fiscalYears: [] })

/* ─── 6) المسار الوحيد للرصيد الوارد هو «حساب عام» ─── */
console.log('\n6️⃣ 2102 مغطى بنظام فلا يُقبل من الأنواع الأخرى؛ و«حساب عام» يرفض الحسابات المغطاة')
S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', notes: '', creditLimitMinor: 0 })
ok('2102 (vat_payable) ليس ضمن المفاتيح المغطاة ⇒ «حساب عام» هو مساره الوحيد', OPENING_COVERED_SYSTEM_KEYS.has('customers') && OPENING_COVERED_SYSTEM_KEYS.has('suppliers') && OPENING_COVERED_SYSTEM_KEYS.has('main_cash') && !OPENING_COVERED_SYSTEM_KEYS.has('vat_payable'))
const n0 = S().journal.length
let coveredRejected = ''
try { S().setOpeningBalance({ kind: 'account', refId: '1104', amountMinor: 1_000, label: 'عملاء', effectiveDate: OPENING_DATE }); coveredRejected = 'ACCEPTED' } catch (e) { coveredRejected = `REJECTED: ${e.message}` }
ok('رصيد «حساب عام» على 1104 (مغطى) → رفض بلا أثر (الحارس القائم كما كان)', coveredRejected.startsWith('REJECTED') && S().journal.length === n0, coveredRejected)

/* ─── 7) الواجهة ─── */
console.log('\n7️⃣ الواجهة: لوحة التسوية في الشاشة والطباعة وCSV، وتلميح 2102 في شاشة الأرصدة الافتتاحية')
const tabSrc = readFileSync(join(here, '..', 'src', 'ui', 'pages', 'FinancialReportsTab.tsx'), 'utf8')
const openingSrc = readFileSync(join(here, '..', 'src', 'ui', 'pages', 'OpeningBalancesPage.tsx'), 'utf8')
const coreSrc = readFileSync(join(here, '..', 'src', 'core', 'financialReports.ts'), 'utf8')
ok('الدالة تُخرج الحقول الثلاثة بصيغة صريحة (لا تُحسب في الواجهة)', /openingBalanceMinor: openingBalance, openingAdjustmentsMinor: openingAdjustments, closingBalanceMinor: openingBalance \+ openingAdjustments \+ netDueMinor - settled/.test(coreSrc))
ok('الرصيد الوارد يُحسب من القيود المرئية فقط (date <= to) وبحدود ميزان المراجعة (date < from)', /const visibleJournal = journal\.filter\(entry => entry\.date <= p\.to\)/.test(coreSrc) && /if \(e\.date < p\.from\) openingBalance \+= credit - debit/.test(coreSrc))
ok('الافتتاحي ما زال متخطى في البنود (ثابت البند 5)', /if \(economicSource === 'opening'\) continue/.test(coreSrc))
ok('الشاشة: لوحة data-testid="vat-reconciliation" تُعرض بشرط hasVatReconciliation فقط', tabSrc.includes('data-testid="vat-reconciliation"') && tabSrc.includes('{hasVatReconciliation(vat) && ('))
ok('الشاشة/الطباعة/CSV تسرد الصفوف الخمسة من مصدر واحد vatReconciliationRows', (tabSrc.match(/vatReconciliationRows\(vat\)/g) ?? []).length === 3 && tabSrc.includes("closingBalanceMinor: '= رصيد حساب الضريبة 2102 آخر الفترة — يطابق الدفتر'"))
ok('CSV يسرد التسوية بعد «صافي الحركة بعد التسويات» بتسمية صريحة', tabSrc.includes("['تسوية حساب الضريبة مع الدفتر (الأرصدة الافتتاحية الواردة لا تدخل إقرار الفترة)'"))
ok('شاشة الأرصدة الافتتاحية: تلميح 2102 (data-opening-vat-hint) يشرح المعالجة', openingSrc.includes("const VAT_PAYABLE_CODE = '2102'") && openingSrc.includes('data-opening-vat-hint') && openingSrc.includes('تسوية حساب الضريبة'))
invariants('بعد كل السيناريوهات')

console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
