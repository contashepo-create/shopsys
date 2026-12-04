/**
 * verify_report_period_boundary.mjs — الطبقة ⑥ من منهجية الفحص: **مطابقة التقارير بالدفتر**
 * حدود الفترة في تقارير المستندات — البند 7 (متابعة 3) من خطة التدقيق المحاسبي الشامل (الفجوة 5 في
 * «مراجعة المشاريع وضريبة السعودية»: «التقارير» لم تُراجع كلها).
 * الفجوة المؤكدة بالتجربة قبل العلاج: المستندات تُخزّن تاريخها بصيغتين — الشراء/التحويل/الإنتاج `YYYY-MM-DD`،
 * لكن البيع ومرتجع البيع ومرتجع الشراء والجرد **طابع ISO كامل** (`2026-12-04T23:24:44`). وبانيا تقريرين يقارنان
 * التاريخ الخام نصياً بحدّ `YYYY-MM-DD`: `buildItemLedger` (كشف الصنف في بطاقة الصنف والنافذة) و`sizeCurveAnalysis`
 * (منحنى المقاسات). `'2026-12-04T23:24' <= '2026-12-04'` **خاطئة** ⇒ كل حركة بتاريخ آخر يوم في النطاق كانت
 * تختفي: كشف الصنف من «اليوم إلى اليوم» يُظهر صفر حركة ورصيد آخر مدة خطأ، بينما قيد البيع نفسه بتاريخ اليوم
 * (`now.slice(0, 10)`) ظاهر في ميزان المراجعة — تقرير يخالف الدفتر الذي بُني منه. بقية التقارير تمرّ عبر
 * `inPeriod` (يقصّ) أو الدفتر (تواريخه `YYYY-MM-DD`) فسليمة.
 * العلاج: تطبيع إلى اليوم في نقطة واحدة داخل كل باني — `ItemLedgerRow.date` يحقّق عقده `// YYYY-MM-DD`، وكل
 * المستدعين (الخطاف والنافذة) يُصلَحون دفعة واحدة دون لمس البيانات المخزّنة.
 * يثبت أن:
 * 1) فاتورة بيع حقيقية (`postSale`) تاريخها طابع وقيد دفترها بتاريخ اليوم ⇒ كشف الصنف «اليوم → اليوم» يشملها
 *    بتاريخ = تاريخ القيد، والمجاميع/الرصيد النهائي صحيحة؛ وإلى الأمس ⇒ مستبعدة والرصيد ما قبلها؛ وبلا حد ⇒ مشمولة.
 * 2) مرتجع بيع حقيقي (`postSaleReturn`) بطابع ⇒ وارد اليوم بتاريخ اليوم؛ والصافي 50 − 2 + 1 = 49.
 * 3) مرتجع شراء وجرد بطابع (كما تُخزَّن) ⇒ صادرَين في نطاق يومهما؛ وتقويم كل صف `YYYY-MM-DD`.
 * 4) مطابقة الدفتر: قيد البيع داخل الفترة [اليوم، اليوم] بترشيح الدفتر (`date <= to`) وكشف الصنف يشمله — لا تباين.
 * 5) منحنى المقاسات بفاتورة طابعها اليوم ⇒ يدخل في فترة تنتهي اليوم ويستبعد مما قبل.
 * 6) حقيقة الفجوة قبل العلاج موثّقة من الكود: التطبيع في `buildItemLedger`، والقصّ في `sizeCurveAnalysis`،
 *    ولا مقارنة خاماً بحدود الفترة في `reports.ts`؛ وتقويم عمود التاريخ في الواجهة يعرض `YYYY-MM-DD` فقط.
 * 7) الثوابت العشر (auditKit) بعد كل السيناريوهات.
 * تشغيل: node --experimental-strip-types scripts/verify_report_period_boundary.mjs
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
const { todayLocalIso } = await import('../src/core/time.ts')
const { buildItemLedger } = await import('../src/core/itemLedger.ts')
const { sizeCurveAnalysis } = await import('../src/core/reports.ts')
const { checkInvariants } = await import('./auditKit.mjs')
const { draftFromCategory } = await import('../src/core/items.ts')
const S = () => useDataStore.getState()
const TODAY = todayLocalIso()
const addDays = (iso, days) => { const d = new Date(`${iso}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }
const YESTERDAY = addDays(TODAY, -1)
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
/** الصنف يُزرع عبر `addItem` الحقيقي بكمية 50 (يرحّل قيد افتتاح 1103 فيبقى ث5 أخضر)؛ معرّفه يُقرأ بعد الإنشاء */
let ITEM_ID = 0
const OPENING_QTY = 50
const line = () => ({ itemId: ITEM_ID, nameAr: 'قميص', qty: 2, unitPriceMinor: 2_000, unitCostMinor: 1_000, discountPercent: 0, soldByWeight: false, variantSize: 'M' })

let pass = 0, fail = 0
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log(`  ✅ ${name}`) } else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + String(extra) : ''}`) } }
const invariants = (label) => { const r = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true }); ok(`الثوابت العشر سليمة — ${label}`, r.errors.length === 0, r.errors.join(' | ')) }

function reset() {
  const app = useAppStore.getState()
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [], approvals: { ...app.approvals, enabled: false } })
  useDataStore.setState({
    ...useRawDataStore.getState(), currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], appUsers: [], customers: [], suppliers: [],
    items: [], sales: [], saleReturns: [], purchases: [], purchaseReturns: [], stocktakes: [], journal: [], batches: [], warehouses: [], variantStocks: [],
    treasuries: [{ code: '1101', nameAr: 'الخزينة الرئيسية', kind: 'cash', openingBalanceMinor: 1_000_000, isDefault: true }],
  })
  S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'قميص', sku: 'PB-930', costMinor: 1_000, stockQty: OPENING_QTY, priceMinor: 2_000 })
  ITEM_ID = S().items.at(-1).id
}
/** نفس تهيئة `useItemLedgerInput` للواجهة: التاريخ الخام كما مخزّن (لا قصّ عند المستدعي) */
const ledgerInput = () => {
  const s = S()
  return {
    itemId: ITEM_ID, openingQty: OPENING_QTY, purchases: [], productionOrders: [], materialRequisitions: [], transfers: [],
    purchaseReturns: s.purchaseReturns.map((r) => ({ returnNumber: r.returnNumber, date: r.date, lines: r.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitCostMinor: l.landedUnitCostMinor })) })),
    stocktakes: s.stocktakes.map((st) => ({ stocktakeNumber: st.stocktakeNumber, date: st.date, rows: st.result.variances.map((v) => ({ itemId: v.itemId, systemQty: v.expectedQty, countedQty: v.countedQty })) })),
    sales: s.sales.map((sl) => ({ invoiceNumber: sl.invoiceNumber, date: sl.date, lines: sl.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPriceMinor: l.unitPriceMinor, discountPercent: l.discountPercent })) })),
    saleReturns: s.saleReturns.map((r) => ({ returnNumber: r.returnNumber, date: r.date, lines: r.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPriceMinor: l.unitPriceMinor })) })),
  }
}

console.log(`🧾 التأسيس: صنف رصيده 50 · خزينة · اليوم ${TODAY} · أمس ${YESTERDAY}`)

/* ─── 1) فاتورة بيع حقيقية: طابع في المستند، يوم في الدفتر ─── */
reset()
console.log('\n1️⃣ فاتورة بيع حقيقية: كشف الصنف «اليوم → اليوم» يشملها بتاريخ قيدها؛ وإلى الأمس تُستبعد')
const sale = S().postSale({ lines: [line()], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false })
const entry = S().journal.find((row) => row.id === sale.journalEntryId)
ok('تاريخ الفاتورة طابع ISO كامل (ليس YYYY-MM-DD) — طبيعة البيانات التي كشفت الفجوة', sale.date.length > 10 && !ISO_DAY.test(sale.date), sale.date)
ok(`قيد الدفتر بتاريخ اليوم ${TODAY} (YYYY-MM-DD)`, entry?.date === TODAY, entry?.date)
{
  const r = buildItemLedger(ledgerInput(), TODAY, TODAY)
  ok('كشف «اليوم → اليوم»: صف البيع موجود', r.rows.length === 1 && r.rows[0].docType === 'sale', JSON.stringify(r.rows))
  ok('تاريخ الصف = تاريخ قيد الدفتر (تقرير ≡ دفتر)', r.rows[0]?.date === entry.date, r.rows[0]?.date)
  ok('تاريخ الصف بصيغة YYYY-MM-DD (عقد النوع)', ISO_DAY.test(r.rows[0]?.date ?? ''))
  ok(`الصادر 2 · رصيد أول المدة 50 · رصيد آخر المدة 48`, r.totalOut === 2 && r.openingQty === 50 && r.closingQty === 48, `out=${r.totalOut} open=${r.openingQty} close=${r.closingQty}`)
}
{
  const r = buildItemLedger(ledgerInput(), undefined, YESTERDAY)
  ok('كشف «→ أمس»: بلا حركة ورصيد آخر المدة 50 (ما قبل البيع)', r.rows.length === 0 && r.closingQty === 50, JSON.stringify(r.rows))
}
{
  const r = buildItemLedger(ledgerInput())
  ok('كشف بلا حدود: صف البيع موجود والرصيد 48', r.rows.length === 1 && r.closingQty === 48)
}
ok('حدّ بداية الفترة = اليوم يشمل البيع (>= من جهة البداية كان سليماً دائماً)', buildItemLedger(ledgerInput(), TODAY, undefined).rows.length === 1)
invariants('بعد 1')

/* ─── 2) مرتجع بيع حقيقي ─── */
reset()
console.log('\n2️⃣ مرتجع بيع حقيقي: وارد اليوم بتاريخ اليوم؛ الصافي 50 − 2 + 1 = 49')
{
  const s0 = S().postSale({ lines: [line()], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false })
  const ret = S().postSaleReturn({ saleId: s0.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'مقاس', treasury: '1101' })
  ok('تاريخ المرتجع طابع ISO كامل', ret.date.length > 10, ret.date)
  const r = buildItemLedger(ledgerInput(), TODAY, TODAY)
  ok('«اليوم → اليوم»: صفّا البيع والمرتجع كلاهما موجودان بتاريخ اليوم', r.rows.length === 2 && r.rows.every((x) => x.date === TODAY), JSON.stringify(r.rows))
  ok('صادر 2 · وارد 1 · رصيد آخر المدة 49', r.totalOut === 2 && r.totalIn === 1 && r.closingQty === 49, `out=${r.totalOut} in=${r.totalIn} close=${r.closingQty}`)
  const y = buildItemLedger(ledgerInput(), undefined, YESTERDAY)
  ok('«→ أمس»: لا صفّين والرصيد 50', y.rows.length === 0 && y.closingQty === 50)
}
invariants('بعد 2')

/* ─── 3) مرتجع شراء وجرد بطابع (كما تُخزَّن) ─── */
console.log('\n3️⃣ مرتجع شراء وجرد بطابع (كما تُخزَّن `now`): صادرَين في نطاق يومهما؛ وكل صف YYYY-MM-DD')
{
  const stamp = `${TODAY}T23:59:59.000Z`
  const input = { itemId: ITEM_ID, openingQty: 10, purchases: [], productionOrders: [], materialRequisitions: [], sales: [], saleReturns: [],
    purchaseReturns: [{ returnNumber: 'PR-1', date: stamp, lines: [{ itemId: ITEM_ID, qty: 1, unitCostMinor: 1_000 }] }],
    stocktakes: [{ stocktakeNumber: 'ST-1', date: stamp, rows: [{ itemId: ITEM_ID, systemQty: 11, countedQty: 10 }] }] }
  const r = buildItemLedger(input, TODAY, TODAY)
  ok('«اليوم → اليوم»: صفّا مرتجع الشراء والجرد موجودان', r.rows.map((x) => x.docType).sort().join(',') === 'purchase_return,stocktake', JSON.stringify(r.rows))
  ok('كلاهما صادر: 10 − 1 − 1 = 8', r.totalIn === 0 && r.totalOut === 2 && r.closingQty === 8, `in=${r.totalIn} out=${r.totalOut} close=${r.closingQty}`)
  ok('كل الصفوف بتاريخ YYYY-MM-DD = اليوم', r.rows.every((x) => ISO_DAY.test(x.date) && x.date === TODAY), JSON.stringify(r.rows.map((x) => x.date)))
  ok('«→ أمس»: بلا صفوف', buildItemLedger(input, undefined, YESTERDAY).rows.length === 0)
}

/* ─── 4) مطابقة الدفتر ─── */
reset()
console.log('\n4️⃣ مطابقة الدفتر: ترشيح الدفتر (`date <= to`) وكشف الصنف يشملان قيد اليوم — لا تباين')
{
  const s0 = S().postSale({ lines: [line()], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false })
  const entry = S().journal.find((row) => row.id === s0.journalEntryId)
  const visible = S().journal.filter((row) => row.date >= TODAY && row.date <= TODAY)
  ok('ترشيح الدفتر للفترة [اليوم، اليوم] يشمل قيد البيع', visible.some((row) => row.id === entry.id))
  ok('كشف الصنف للفترة نفسها يشمل حركة البيع — التقرير والدفتر على اتفاق', buildItemLedger(ledgerInput(), TODAY, TODAY).rows.some((x) => x.docType === 'sale'))
  const before = S().journal.filter((row) => row.date <= YESTERDAY)
  ok('ترشيح الدفتر «→ أمس» لا يشمل القيد، وكشف الصنف كذلك', !before.some((row) => row.id === entry.id) && buildItemLedger(ledgerInput(), undefined, YESTERDAY).rows.length === 0)
}
invariants('بعد 4')

/* ─── 5) منحنى المقاسات ─── */
console.log('\n5️⃣ منحنى المقاسات: فاتورة طابعها اليوم تدخل في فترة تنتهي اليوم وتستبعد مما قبل')
{
  const s0 = S().sales[0]
  const docs = [{ id: s0.id, invoiceNumber: s0.invoiceNumber, date: s0.date, customerId: null, payment: 'cash', lines: s0.lines, totals: s0.totals }]
  const items = [{ id: ITEM_ID, nameAr: 'قميص', isActive: true }]
  const hit = sizeCurveAnalysis(items, docs, undefined, TODAY)
  ok(`فترة تنتهي اليوم: صف المقاس M بكمية 2 (100٪)`, hit.length === 1 && hit[0].itemId === ITEM_ID && hit[0].size === 'M' && hit[0].soldQty === 2 && hit[0].sharePercent === 100, JSON.stringify(hit))
  ok('فترة تنتهي أمس: لا صفوف', sizeCurveAnalysis(items, docs, undefined, YESTERDAY).length === 0)
  ok('فترة [اليوم، اليوم]: صف واحد', sizeCurveAnalysis(items, docs, TODAY, TODAY).length === 1)
}

/* ─── 6) حقيقة الفجوة قبل العلاج موثّقة من الكود ─── */
console.log('\n6️⃣ التطبيع مثبت في البانين؛ ولا مقارنة خاماً بحدود الفترة في reports.ts')
{
  const ledger = readFileSync(join(here, '..', 'src', 'core', 'itemLedger.ts'), 'utf8')
  ok('ItemLedgerRow.date عقده YYYY-MM-DD', /export interface ItemLedgerRow \{\s*\n\s*date: string \/\/ YYYY-MM-DD/.test(ledger))
  ok('buildItemLedger يطبّع في نقطة واحدة قبل الترتيب: { ...r, date: r.date.slice(0, 10) }', /\{ r: \{ \.\.\.r, date: r\.date\.slice\(0, 10\) \}, i \}/.test(ledger))
  ok('ترشيح الفترة يبقى على الصف المطبَّع (r.date >= fromDate / r.date <= toDate)', /inRange = withBalance\.filter\(\(r\) => \(!fromDate \|\| r\.date >= fromDate\) && \(!toDate \|\| r\.date <= toDate\)\)/.test(ledger))
  const reports = readFileSync(join(here, '..', 'src', 'core', 'reports.ts'), 'utf8')
  const body = reports.slice(reports.indexOf('export function sizeCurveAnalysis'))
  ok('sizeCurveAnalysis يقصّ: const day = s.date.slice(0, 10)', /const day = s\.date\.slice\(0, 10\)/.test(body))
  ok('sizeCurveAnalysis لا يقارن s.date خاماً بـ fromDate/toDate', !/s\.date [<>] (fromDate|toDate)/.test(body))
  ok('inPeriod (بقية تقارير reports.ts) يقصّ إلى اليوم — النمط الموحّد', /export function inPeriod\(dateIso: string, p: Period\): boolean \{\s*\n\s*const d = dateIso\.slice\(0, 10\)/.test(reports))
}

invariants('النهائية')
console.log(`\n🎉 النتيجة: ${pass} فحصاً ناجحاً · ${fail} فاشلاً (PASS=${pass} FAIL=${fail})`)
process.exit(fail ? 1 : 0)
