/**
 * تقارير المعدات ↔ الدفتر (2026-12-05) — إيراد عقد الإيجار والذمم المفتوحة للمعدة.
 * الفجوتان المؤكدتان بالتجربة قبل العلاج (على مضيف تأجير المعدات الحقيقي):
 *  ① إيراد عقد الإيجار في **أربعة مسارات** كان يطرح المرتجع **شاملاً ضريبته** من إيراد **صافٍ** (`refundedMinor`
 *     وعاؤه grandMinor، وحصته `refundedTaxMinor` تُعكس على 2102 وحدها): ربحية المعدة 442,500 وصفحات التقارير
 *     452,500 حيث الدفتر (4104 − 4102) 460,000 — تحقق 7,500 في كل مسار. وخصم التأمين (أضرار/غرامة = إيراد 4104
 *     بقيد الإقفال): قوائم ربح العقد تحتويه، وربحية المعدة تستثنيه **بقرار موثّق** (إيراد عام لا تشغيلي) بلا صف
 *     يوضح الفرق — صار صفاً مستقلاً `damageCompensationMinor`: إيراد التشغيل + التعويض = الدفتر.
 *  ② «ذمم مفتوحة» للمعدة في `EquipmentReportsPage` كانت بصيغة مستقلة تُسقط تجاوز الاستخدام (مستحق مستقل
 *     `rentalextra:` بضريبته) وتخصم المرتجع **النقدي** من الذمة (وهو رُدّ من الخزينة لا يُطفئ ذمة): 292,500 حيث
 *     كشف العميل القانوني والدفتر 1104 كلاهما 580,000.
 * العلاج: مصدر واحد لكل مسار — `rentalContractRevenueMinor` (core/rental.ts؛ ربحية المعدة تطرح منه التعويض
 * وتعيده صفاً مستقلاً) و`equipmentOpenReceivables` (core/rentalMeter.ts، من صفوف كشف العميل `openPartyDocuments`
 * نفسها). التكاليف كانت مطابقة (5105/1104) ولم تتغير.
 * سجل مرتجع قديم بلا `refundedTaxMinor` يُطرح بإجماليه كما كان — لا تُخمَّن له حصة ضريبة (تُعلَّم ولا تُملأ).
 * يثبت أن:
 *  ① الدالة النقية: إيجار + تجاوز + خصم − مرتجع صافي؛ الوضع المرجعي بوصافي فواتيره؛ السجل القديم بإجمالي المرتجع؛
 *  ② `getEquipmentProfit`: إيراد التشغيل + التعويض == الدفتر (4104 − 4102 لقيود العقد)، 5105 لتكاليف المالك،
 *     1104 للمحمّل على المستأجر، وربح التشغيل بلا التعويض؛
 *  ③ `equipmentOpenReceivables` == صفوف كشف العميل == الدفتر 1104 (عقد آجل + تجاوز + مرتجع نقدي + مصروف على المستأجر)؛
 *  ④ الإصلاح مثبت في الكود: المسارات الأربعة تستخدم الدالة الواحدة، والصفحة لا تحسب الذمم بصيغة مستقلة.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useDataStore, EMPTY_EXTENDED } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { rentalContractRevenueMinor } from '../src/core/rental.ts'
import { equipmentOpenReceivables } from '../src/core/rentalMeter.ts'

const original = useDataStore.getState(), app = useAppStore.getState(), S = () => useDataStore.getState()

beforeEach(() => {
  localStorage.setItem('shopsys-app', JSON.stringify({ state: { allowNegativeTreasury: true, setup: { requireOpenShiftForSales: false, allowNegativeTreasury: true } } }))
  const setup = { ...app.setup, completed: true, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false }
  useAppStore.setState({ ...app, setup, companySetup: setup, fiscalYears: [] })
  useDataStore.setState({ ...original, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], journal: [], openingBalances: {}, openingItems: [], openingDeclaredCapitalMinor: 0, sales: [], purchases: [], vouchers: [], customers: [], equipment: [], equipmentCosts: [], rentalContracts: [], rentalInvoices: [] })
})
afterEach(() => { useDataStore.setState(original); useAppStore.setState(app) })

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)
const sumLines = (entries: readonly { lines: readonly { accountCode: string; debit: number; credit: number }[] }[], code: string) => entries.reduce((a, e) => { for (const l of e.lines) if (l.accountCode === code) a += l.credit - l.debit; return a }, 0)

/** لودر بعقد نقدي (بتأمين) يُقفل بتجاوز وخصم أضرار، ثم مرتجع نقدي، وتكلفة مالك وأخرى محمّلة على المستأجر */
function seedLoader() {
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'مستأجر التدقيق', phone: '', creditLimitMinor: 0, notes: '' })
  const cust = S().customers.at(-1)!
  S().addEquipment({ nameAr: 'لودر', code: 'EX-01', dailyRateMinor: 100_000, hourlyRateMinor: 15_000, monthlyRateMinor: 2_000_000, meterReading: 100, serviceEveryHours: 250, lastServiceReading: 100, notes: '' })
  const eq = S().equipment.at(-1)!
  return { cust, eq }
}

describe('تقارير المعدات تطابق الدفتر — إيراد عقد الإيجار والذمم المفتوحة', () => {
  it('① rentalContractRevenueMinor: إيجار + تجاوز + خصم تأمين − مرتجع صافي؛ المرجعي بفواتيره؛ القديم بإجمالي المرتجع', () => {
    const totals = { rentMinor: 300_000, vatMinor: 45_000, grandMinor: 345_000, depositMinor: 50_000, collectCashMinor: 50_000, collectCreditMinor: 0 }
    const base = { totals, extraMinor: 200_000 }
    expect(rentalContractRevenueMinor({ ...base, deductMinor: 10_000, refundedMinor: 57_500, refundedTaxMinor: 7_500 }, 0), 'نقدي: 300,000 + 200,000 + 10,000 − 50,000').toBe(460_000)
    expect(rentalContractRevenueMinor({ ...base, billingMode: 'reference', deductMinor: 10_000, refundedMinor: 57_500, refundedTaxMinor: 7_500 }, 250_000), 'مرجعي: 250,000 + 200,000 + 10,000 − 50,000').toBe(410_000)
    expect(rentalContractRevenueMinor({ ...base, refundedMinor: 57_500 }, 0), 'سجل قديم بلا حصة ضريبة: المرتجع بإجماليه — لا تُخمَّن حصة').toBe(442_500)
    expect(rentalContractRevenueMinor({ ...base, refundedMinor: 10_000, refundedTaxMinor: 12_000 }, 0), 'حصة ضريبة أكبر من المرتجع (سجل فاسد) لا تقلب الإيراد').toBe(500_000)
  })

  it('② getEquipmentProfit: إيراد التشغيل + التعويض == الدفتر (4104 − 4102) · 5105 للمالك · 1104 للمستأجر · الربح بلا التعويض', () => {
    const { cust, eq } = seedLoader()
    const rc = S().openRental({ customerId: cust.id, equipmentId: eq.id, input: { equipmentName: eq.nameAr, days: 3, dailyRateMinor: 100_000, depositMinor: 50_000, payment: 'cash', vatPercent: 15 }, notes: '', rateType: 'daily', treasury: '1101' })
    const closed = S().closeRental(rc.id, 10_000, { endDate: inDays(5) }, '1101')
    S().refundRental({ contractId: rc.id, amountMinor: 57_500, mode: 'cash', treasury: '1101', reason: 'مرتجع تدقيق', approvedBy: 'المالك' })
    S().addEquipmentCost({ equipmentId: eq.id, kind: 'fuel', amountMinor: 30_000, description: 'سولار', contractId: rc.id })
    S().addEquipmentCost({ equipmentId: eq.id, kind: 'repair', amountMinor: 5_000, description: 'إصلاح على المستأجر', contractId: rc.id, borneBy: 'customer' })
    expect(closed.extraMinor, 'تجاوز يومين × 100,000').toBe(200_000)
    const contractEntries = S().journal.filter((e) => e.sourceType === 'rental_contract' && e.sourceId === rc.id)
    const ledgerRevenue = sumLines(contractEntries, '4104') + sumLines(contractEntries, '4102')
    expect(ledgerRevenue, 'الدفتر: 300,000 + 200,000 + 10,000 − 50,000').toBe(460_000)
    const p = S().getEquipmentProfit(eq.id)
    expect(p.revenueMinor + p.damageCompensationMinor).toBe(ledgerRevenue)
    expect(p.damageCompensationMinor, 'تعويض الأضرار صفاً مستقلاً (قرار: إيراد عام لا تشغيلي)').toBe(10_000)
    expect(p.revenueMinor).toBe(450_000)
    expect(p.profitMinor).toBe(p.revenueMinor - 30_000)
    const costEntries = S().journal.filter((e) => e.sourceType === 'equipment_cost' && S().equipmentCosts.find((k) => k.id === e.sourceId)?.equipmentId === eq.id)
    const dr = (code: string) => costEntries.reduce((a, e) => { for (const l of e.lines) if (l.accountCode === code) a += l.debit - l.credit; return a }, 0)
    expect(p.costsMinor).toBe(dr('5105'))
    expect(p.customerBorneCostsMinor).toBe(dr('1104'))
  })

  it('③ equipmentOpenReceivables == صفوف كشف العميل == الدفتر 1104 (عقد آجل + تجاوز + مرتجع نقدي + مصروف على المستأجر)', () => {
    const { cust, eq } = seedLoader()
    const rc = S().openRental({ customerId: cust.id, equipmentId: eq.id, input: { equipmentName: eq.nameAr, days: 3, dailyRateMinor: 100_000, depositMinor: 50_000, payment: 'credit', vatPercent: 15 }, notes: '', rateType: 'daily', treasury: '1101' })
    S().closeRental(rc.id, 0, { endDate: inDays(5) }, '1101')
    S().refundRental({ contractId: rc.id, amountMinor: 57_500, mode: 'cash', treasury: '1101', reason: 'مرتجع نقدي تدقيق', approvedBy: 'المالك' })
    S().addEquipmentCost({ equipmentId: eq.id, kind: 'repair', amountMinor: 5_000, description: 'إصلاح على المستأجر', contractId: rc.id, borneBy: 'customer' })
    const rows = S().getOpenClientInvoices(cust.id)
    const canonical = rows.reduce((a, r) => a + (r.dueMinor - r.settledMinor), 0)
    let ledger1104 = 0
    for (const e of S().journal) for (const l of e.lines) if (l.accountCode === '1104') ledger1104 += l.debit - l.credit
    expect(canonical, 'كشف العميل: عقد 345,000 + تجاوز 230,000 + مصروف 5,000').toBe(580_000)
    expect(ledger1104).toBe(580_000)
    const open = equipmentOpenReceivables(rows, S().rentalContracts, S().rentalInvoices, S().equipmentCosts.filter((k) => k.borneBy === 'customer'))
    expect(open.get(eq.id)).toBe(canonical)
    // الصيغة القديمة (للتحكم السالب): تُسقط التجاوز وتخصم المرتجع النقدي من الذمة
    const c = S().rentalContracts.find((x) => x.id === rc.id)!
    expect(Math.max(0, c.totals.collectCreditMinor - (c.refundedMinor ?? 0)) + 5_000).not.toBe(ledger1104)
    // مستند مسوَّد بالكامل لا يُحسب، ومفتاح لا يخص معدات يُهمل
    const partial = equipmentOpenReceivables([{ docKey: `rental:${rc.id}`, dueMinor: 345_000, settledMinor: 345_000 }, { docKey: 'sale:9', dueMinor: 1_000, settledMinor: 0 }], S().rentalContracts, S().rentalInvoices, [])
    expect(partial.size).toBe(0)
  })

  it('④ الإصلاح مثبت في الكود: أربعة مسارات تستخدم rentalContractRevenueMinor، والصفحة تحسب الذمم عبر equipmentOpenReceivables', () => {
    const repo = readFileSync(join(process.cwd(), 'src/data/repo.ts'), 'utf8')
    const profitBody = repo.slice(repo.indexOf('getEquipmentProfit: (equipmentId) => {'), repo.indexOf('addEquipmentPart: (p) => {'))
    expect(profitBody).toMatch(/rentalContractRevenueMinor\(c, invRent\) - c\.extraMinor - \(c\.deductMinor \?\? 0\)/)
    expect(profitBody).toMatch(/damageCompensationMinor: damageCompensation/)
    expect(profitBody).not.toMatch(/refundedMinor \?\? 0/)
    const reports = readFileSync(join(process.cwd(), 'src/ui/pages/EquipmentReportsPage.tsx'), 'utf8')
    expect(reports.match(/rentalContractRevenueMinor\(/g)?.length, 'موظفا الصفحة: بطاقة المعدة وقائمة الربح لكل عقد').toBe(2)
    expect(reports).toMatch(/- c\.extraMinor - \(c\.deductMinor \?\? 0\)/)
    expect(readFileSync(join(process.cwd(), 'src/ui/pages/EquipmentPage.tsx'), 'utf8')).toMatch(/pr\.damageCompensationMinor > 0 &&/)
    expect(reports).toMatch(/equipmentOpenReceivables\(openDocs, rentalContracts, rentalInvoices, /)
    expect(reports).not.toMatch(/collectCreditMinor - \(c\.refundedMinor \?\? 0\)/)
    const contractsPage = readFileSync(join(process.cwd(), 'src/ui/pages/RentalContractsPage.tsx'), 'utf8')
    expect(contractsPage).toMatch(/const contractRevenueMinor = rentalContractRevenueMinor\(viewing, /)
    expect(contractsPage).not.toMatch(/viewing\.extraMinor \+ viewing\.deductMinor - /)
  })
})
