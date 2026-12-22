/**
 * البند 7 (متابعة 3) — حدود الفترة في تقارير المستندات: تاريخ اليوم لا يسقط من آخر يوم في النطاق
 * (الفجوة 5 في «مراجعة المشاريع وضريبة السعودية»: «التقارير»).
 * الفجوة المؤكدة بالتجربة قبل العلاج: المستندات تُخزّن تاريخها بصيغتين — الشراء/التحويل/الإنتاج `YYYY-MM-DD`،
 * لكن **البيع ومرتجع البيع ومرتجع الشراء والجرد طابع ISO كامل** (`2026-12-04T23:24:44`). وبانيا تقريرين يقارنان
 * التاريخ الخام نصياً بحدّ `YYYY-MM-DD`: `buildItemLedger` (كشف الصنف — بطاقة الصنف والنافذة) و`sizeCurveAnalysis`
 * (منحنى المقاسات). `'2026-12-04T23:24' <= '2026-12-04'` **خاطئة**، فكانت كل حركة بتاريخ آخر يوم في النطاق تختفي:
 * كشف الصنف من «اليوم إلى اليوم» يُظهر صفر حركة ورصيد آخر مدة خطأ، بينما قيد البيع نفسه في الدفتر بتاريخ اليوم
 * (`now.slice(0, 10)`) ظاهر في ميزان المراجعة — تقرير ≠ دفتر. بقية التقارير تمرّ عبر `inPeriod` (يقصّ) أو الدفتر
 * (تواريخه `YYYY-MM-DD`) فسليمة؛ والواجهة كانت تعرض الطابع الخام في صف البيع مقابل `YYYY-MM-DD` في صف الشراء.
 * العلاج: تطبيع إلى اليوم في نقطة واحدة داخل كل باني (`ItemLedgerRow.date` يحقّق عقده `// YYYY-MM-DD`).
 * يثبت أن:
 *  ① فاتورة بيع حقيقية (`postSale`) تاريخها طابع، وقيمدها في الدفتر بتاريخ اليوم ⇒ كشف الصنف من اليوم إلى اليوم
 *     يشملها بتاريخ = تاريخ القيد، والمجاميع والرصيد النهائي صحيحة؛ وإلى الأمس ⇒ مستبعدة والرصيد = ما قبلها؛
 *  ② مرتجع بيع حقيقي (`postSaleReturn`) بطابع ⇒ يدخل وارد اليوم بتاريخ اليوم؛
 *  ③ مرتجع شراء وجرد بطابع (كما تُخزَّن) ⇒ يدخلان في نطاق يومهما؛
 *  ④ كل صف يخرج من الباني بتاريخ `YYYY-MM-DD` (عقد النوع)؛
 *  ⑤ منحنى المقاسات بفاتورة طابعها اليوم ⇒ يدخل في فترة تنتهي اليوم ويستبعد مما قبل؛
 *  ⑥ الإصلاح مثبت في الكود: التطبيع في `buildItemLedger`، والقصّ في `sizeCurveAnalysis`، ولا مقارنة خاماً بـ`toDate` في `reports.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { todayLocalIso } from '../src/core/time.ts'
import { buildItemLedger, type ItemLedgerInput } from '../src/core/itemLedger.ts'
import { sizeCurveAnalysis, type SaleDoc } from '../src/core/reports.ts'
import type { CartLine } from '../src/core/pos.ts'

const original = useDataStore.getState(), app = useAppStore.getState(), S = () => useDataStore.getState()
const item = { id: 930, nameAr: 'قميص', sku: 'PB-930', barcodes: [] as string[], categoryId: 1, baseUnit: 'قطعة', extraUnits: [] as never[], costMinor: 1_000, stockQty: 50, priceMinor: 2_000, minQty: 0, trackExpiry: false, trackSerial: false, warrantyMonths: 0, variantColors: [] as string[], variantSizes: ['M'], isActive: true, isService: false }
const line: CartLine = { itemId: item.id, nameAr: item.nameAr, qty: 2, unitPriceMinor: 2_000, unitCostMinor: 1_000, discountPercent: 0, soldByWeight: false, variantSize: 'M' }
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }

beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [], approvals: { ...app.approvals, enabled: false } })
  useDataStore.setState({
    ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], appUsers: [], customers: [], suppliers: [],
    items: [{ ...item }] as never, sales: [], saleReturns: [], purchases: [], purchaseReturns: [], stocktakes: [], journal: [], batches: [], warehouses: [],
    treasuries: [{ code: '1101', nameAr: 'الخزينة الرئيسية', kind: 'cash', openingBalanceMinor: 1_000_000, isDefault: true }] as never,
  })
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(app) })

/** نفس تهيئة `useItemLedgerInput` للواجهة: التاريخ الخام كما مخزّن (لا قصّ عند المستدعي) */
const ledgerInput = (): ItemLedgerInput => {
  const s = S()
  return {
    itemId: item.id, openingQty: item.stockQty,
    purchases: [], productionOrders: [], materialRequisitions: [], transfers: [],
    purchaseReturns: s.purchaseReturns.map((r) => ({ returnNumber: r.returnNumber, date: r.date, lines: r.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitCostMinor: l.landedUnitCostMinor })) })) as never,
    stocktakes: s.stocktakes.map((st) => ({ stocktakeNumber: st.stocktakeNumber, date: st.date, rows: st.result.variances.map((v) => ({ itemId: v.itemId, systemQty: v.expectedQty, countedQty: v.countedQty })) })) as never,
    sales: s.sales.map((sl) => ({ invoiceNumber: sl.invoiceNumber, date: sl.date, lines: sl.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPriceMinor: l.unitPriceMinor, discountPercent: l.discountPercent })) })) as never,
    saleReturns: s.saleReturns.map((r) => ({ returnNumber: r.returnNumber, date: r.date, lines: r.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPriceMinor: l.unitPriceMinor })) })) as never,
  }
}

describe('كشف الصنف — حدّ الفترة النهائي', () => {
  it('① فاتورة بيع حقيقية بتاريخ طابع: تدخل في «اليوم → اليوم» بتاريخ قيودها؛ وتستبعد مما قبلها', () => {
    const today = todayLocalIso(), yesterday = addDays(today, -1)
    const sale = S().postSale({ lines: [line], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false })
    expect(sale.date.length).toBeGreaterThan(10) // طابع ISO كامل — ليس YYYY-MM-DD
    const entry = S().journal.find((row) => row.id === sale.journalEntryId)!
    expect(entry.date).toMatch(ISO_DAY)
    expect(entry.date).toBe(today)

    const todayLedger = buildItemLedger(ledgerInput(), today, today)
    expect(todayLedger.rows.map((r) => r.docType)).toEqual(['sale'])
    expect(todayLedger.rows[0].date).toBe(entry.date)
    expect(todayLedger.totalOut).toBe(2)
    expect(todayLedger.openingQty).toBe(50)
    expect(todayLedger.closingQty).toBe(48)

    const upToYesterday = buildItemLedger(ledgerInput(), undefined, yesterday)
    expect(upToYesterday.rows).toEqual([])
    expect(upToYesterday.closingQty).toBe(50)

    const openEnded = buildItemLedger(ledgerInput())
    expect(openEnded.rows.map((r) => r.docType)).toEqual(['sale'])
    expect(openEnded.closingQty).toBe(48)
  })

  it('② مرتجع بيع حقيقي بتاريخ طابع: وارد اليوم بتاريخ اليوم؛ والصافي 50 − 2 + 1', () => {
    const today = todayLocalIso()
    const sale = S().postSale({ lines: [line], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false })
    const ret = S().postSaleReturn({ saleId: sale.id, lineSpecs: [{ lineIndex: 0, qty: 1, condition: 'resellable' }], refund: 'cash', reason: 'مقاس', treasury: '1101' } as never)
    expect(ret.date.length).toBeGreaterThan(10)
    const ledger = buildItemLedger(ledgerInput(), today, today)
    expect(ledger.rows.map((r) => r.docType).sort()).toEqual(['sale', 'sale_return'])
    expect(ledger.rows.every((r) => r.date === today)).toBe(true)
    expect(ledger.totalOut).toBe(2)
    expect(ledger.totalIn).toBe(1)
    expect(ledger.closingQty).toBe(49)
  })

  it('③ مرتجع شراء وجرد بطابع (كما تُخزَّن) يدخلان صادرَين في نطاق يومهما؛ و④ كل الصفوف بتاريخ YYYY-MM-DD', () => {
    const today = todayLocalIso(), stamp = `${today}T23:59:59.000Z`
    const input: ItemLedgerInput = {
      itemId: item.id, openingQty: 10, purchases: [], productionOrders: [], materialRequisitions: [], sales: [], saleReturns: [],
      purchaseReturns: [{ returnNumber: 'PR-1', date: stamp, lines: [{ itemId: item.id, qty: 1, unitCostMinor: 1_000 }] }] as never,
      stocktakes: [{ stocktakeNumber: 'ST-1', date: stamp, rows: [{ itemId: item.id, systemQty: 11, countedQty: 10 }] }] as never,
    }
    const ledger = buildItemLedger(input, today, today)
    expect(ledger.rows.map((r) => r.docType).sort()).toEqual(['purchase_return', 'stocktake'])
    expect(ledger.rows.every((r) => ISO_DAY.test(r.date) && r.date === today)).toBe(true)
    // مرتجع الشراء صادر (ردٌّ للمورد) وعجز الجرد صادر: 10 − 1 − 1
    expect(ledger.totalIn).toBe(0)
    expect(ledger.totalOut).toBe(2)
    expect(ledger.closingQty).toBe(8)
    expect(buildItemLedger(input, undefined, addDays(today, -1)).rows).toEqual([])
  })
})

describe('منحنى المقاسات — حدّ الفترة النهائي', () => {
  it('⑤ فاتورة طابعها اليوم تدخل في فترة تنتهي اليوم وتستبعد مما قبل', () => {
    const today = todayLocalIso()
    const sale = S().postSale({ lines: [line], customerId: null, payment: 'cash', invoiceDiscountPercent: 0, taxPercent: 0, taxInclusive: false })
    const docs: SaleDoc[] = [{ id: sale.id, invoiceNumber: sale.invoiceNumber, date: sale.date, customerId: null, payment: 'cash', lines: sale.lines as CartLine[], totals: sale.totals }]
    const items = [{ id: item.id, nameAr: item.nameAr, isActive: true }]
    expect(sizeCurveAnalysis(items, docs, undefined, today)).toEqual([{ itemId: item.id, nameAr: item.nameAr, size: 'M', soldQty: 2, sharePercent: 100 }])
    expect(sizeCurveAnalysis(items, docs, undefined, addDays(today, -1))).toEqual([])
    expect(sizeCurveAnalysis(items, docs, today, today)).toHaveLength(1)
  })
})

describe('⑥ الإصلاح مثبت في الكود', () => {
  it('التطبيع في buildItemLedger والقصّ في sizeCurveAnalysis؛ ولا مقارنة خاماً بحدود الفترة في reports.ts', () => {
    const ledger = readFileSync(join(process.cwd(), 'src/core/itemLedger.ts'), 'utf8')
    expect(ledger).toMatch(/\.sort\(\(a, b\) => a\.r\.date\.localeCompare\(b\.r\.date\) \|\| a\.i - b\.i\)/)
    expect(ledger).toMatch(/\{ r: \{ \.\.\.r, date: r\.date\.slice\(0, 10\) \}, i \}/)
    const reports = readFileSync(join(process.cwd(), 'src/core/reports.ts'), 'utf8')
    const body = reports.slice(reports.indexOf('export function sizeCurveAnalysis'))
    expect(body).toMatch(/const day = s\.date\.slice\(0, 10\)/)
    expect(body).not.toMatch(/s\.date [<>] (fromDate|toDate)/)
  })
})
