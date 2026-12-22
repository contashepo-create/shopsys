/**
 * البند 7 (متابعة) — حارس تاريخ سريان الرصيد الافتتاحي: لا مستقبل (الفجوة 5 في «مراجعة المشاريع وضريبة السعودية»).
 * الفجوة المؤكدة بالتجربة قبل العلاج: `setOpeningBalance` و`setOpeningItemStock` و`declareOpeningCapital` كانت تقبل
 * `effectiveDate` مستقبلياً — بلا سنوات مالية مطلقاً، وحتى **داخل** السنة المالية المفتوحة (2026-12-20 واليوم
 * 2026-12-03) — بينما كل ترحيل مؤرخ آخر يرفض المستقبل («تاريخ الفاتورة لا يكون في المستقبل»). فيُرحَّل قيد الافتتاح
 * بتاريخ لم يأتِ فلا تراه التقارير (ترشيح `date <= to`) ويُقال للمالك «ثُبّت ✓» والميزانية لا تظهره.
 * الرصيد الافتتاحي وضعٌ قائم بتاريخ الانتقال (IAS 1 / IFRS for SMEs §34): لا يكون في المستقبل.
 * يثبت أن:
 *  ① الرصيد الافتتاحي (عميل/حساب عام) بتاريخ مستقبلي → رفض برسالة تسمّي التاريخين، بلا أثر (لا قيد ولا خريطة)؛
 *  ② داخل السنة المفتوحة وبلا سنوات مالية سواء؛ واليوم والأمس مقبولان بتاريخهما؛
 *  ③ التعديل اللاحق بمفتاح قائم وتاريخ مستقبلي → رفض (لا قيد فرق) — التاريخ المطلوب غير صالح أياً استُعمل؛
 *  ④ إعلان رأس المال والمخزون الافتتاحي (صنف بلا رصيد سابق) بتاريخ مستقبلي → رفض؛ وباليوم → مقبول بتاريخ اليوم؛
 *  ⑤ التنبيه التاريخي: الثوابت العشر تعلّم قيداً بتاريخ مستقبلي (تحذير لا خطأ) ولا تعدّله — وقيود اليوم لا تُعلَّم.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRawDataStore, EMPTY_EXTENDED } from '../src/data/repo.ts'
import { draftFromCategory } from '../src/core/items.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { todayLocalIso } from '../src/core/time.ts'
import { openingKey } from '../src/core/openingBalances.ts'
import { checkInvariants } from '../scripts/auditKit.mjs'

const original = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const TODAY = new Date(2026, 11, 3, 12) // 2026-12-03
const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10) }

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(TODAY)
  const setup = { ...app.setup, completed: true, countryCode: 'SA', activityId: 'grocery' as const, allowNegativeTreasury: true, allowNegativeStock: true, requireOpenShiftForSales: false, vatPercent: 15, taxRegistrationStatus: 'registered' as const }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...original, currentUserId: null, activeBranchId: null, branches: [], employees: [], projects: [], custodyFiles: [], custodyTxs: [], employeeAdvances: [], projectCosts: [], journal: [], sales: [], items: [], purchases: [], suppliers: [], customers: [], carPurchaseInvoices: [], cars: [], vouchers: [], openingBalances: {}, openingItems: {}, openingDeclaredCapitalMinor: null, treasuries: [{ code: '1101', nameAr: 'خزينة', kind: 'cash', isDefault: true }], shifts: [] } as never)
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل', phone: '', notes: '', creditLimitMinor: 0 })
})

afterEach(() => { vi.useRealTimers() })

/** لقطة الحالة التي يجب ألا تتغير عند الرفض: القيود والخريطة والمخزون الافتتاحي ورأس المال المعلن */
const snapshot = () => JSON.stringify({ j: S().journal.length, o: S().openingBalances, i: S().openingItems, c: S().openingDeclaredCapitalMinor })
const rejects = (label: string, fn: () => void, pattern: RegExp) => {
  const before = snapshot()
  expect(() => fn()).toThrow(pattern)
  expect(snapshot(), label).toBe(before)
}

describe.each([
  ['بلا سنوات مالية', []],
  ['داخل السنة المالية المفتوحة', [{ id: 2, nameAr: '2026', startDate: '2026-01-01', endDate: '2026-12-31', status: 'open' as const }]],
])('البند 7 — تاريخ سريان الرصيد الافتتاحي لا يكون في المستقبل (%s)', (_label, years) => {
  beforeEach(() => { useAppStore.setState({ fiscalYears: years }) })

  it('① رصيد عميل بتاريخ مستقبلي (غداً وبعد سنة و2999) → رفض بلا أثر جزئي', () => {
    const id = S().customers[0].id
    for (const date of [addDays(todayLocalIso(), 1), '2027-06-01', '2999-01-01']) {
      rejects(`عميل ${date}`, () => S().setOpeningBalance({ kind: 'customer', refId: id, amountMinor: 50_000, label: 'عميل', effectiveDate: date }), new RegExp(`تاريخ سريان الرصيد الافتتاحي لا يكون في المستقبل \\(${date} بعد اليوم ${todayLocalIso()}\\)`))
    }
    expect(S().journal).toHaveLength(0)
    expect(S().openingBalances).toEqual({})
    // رسالة تسمّي التاريخين وتبين المعالجة
    expect(() => S().setOpeningBalance({ kind: 'customer', refId: id, amountMinor: 50_000, label: 'عميل', effectiveDate: '2027-06-01' })).toThrow(/قائم بتاريخ الانتقال: اليوم أو قبله؛ صحّح التاريخ/)
  })

  it('① رصيد حساب عام (2102) بتاريخ مستقبلي → رفض بلا أثر (المسار نفسه)', () => {
    rejects('2102', () => S().setOpeningBalance({ kind: 'account', refId: '2102', amountMinor: 100_000, label: 'ضريبة واردة', effectiveDate: addDays(todayLocalIso(), 10) }), /لا يكون في المستقبل/)
    expect(S().journal).toHaveLength(0)
  })

  it('② اليوم والأمس وتاريخ الانتقال القديم مقبولة بتاريخها كما كانت', () => {
    const id = S().customers[0].id
    S().setOpeningBalance({ kind: 'customer', refId: id, amountMinor: 10_000, label: 'عميل', effectiveDate: '2026-01-01' })
    expect(S().journal.at(-1)!.date).toBe('2026-01-01')
    S().setOpeningBalance({ kind: 'customer', refId: id, amountMinor: 20_000, label: 'عميل', effectiveDate: addDays(todayLocalIso(), -1) })
    // التعديل اللاحق لرصيد قائم: قيد الفرق فقط بتاريخ اليوم (التصميم القائم) — التاريخ المطلوب ماضٍ فيُقبل
    expect(S().journal.at(-1)!.date).toBe(todayLocalIso())
    expect(S().journal.at(-1)!.lines.find((l) => l.accountCode === '1104')!.debit).toBe(10_000)
    S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل ثانٍ', phone: '', notes: '', creditLimitMinor: 0 })
    S().setOpeningBalance({ kind: 'customer', refId: S().customers[1].id, amountMinor: 30_000, label: 'عميل ثانٍ', effectiveDate: todayLocalIso() })
    expect(S().journal.at(-1)!.date).toBe(todayLocalIso())
  })

  it('③ التعديل اللاحق بمفتاح قائم وتاريخ مستقبلي → رفض ولا يُرحَّل قيد فرق', () => {
    const id = S().customers[0].id
    S().setOpeningBalance({ kind: 'customer', refId: id, amountMinor: 10_000, label: 'عميل', effectiveDate: '2026-01-01' })
    rejects('تعديل بتاريخ مستقبلي', () => S().setOpeningBalance({ kind: 'customer', refId: id, amountMinor: 15_000, label: 'عميل', effectiveDate: addDays(todayLocalIso(), 1) }), /لا يكون في المستقبل/)
    expect(S().openingBalances[openingKey('customer', id)]).toBe(10_000)
  })

  it('④ إعلان رأس المال بتاريخ مستقبلي → رفض؛ بتاريخ اليوم → قيد 3101/3102 بتاريخ اليوم', () => {
    rejects('رأس المال مستقبلي', () => S().declareOpeningCapital(100_000, addDays(todayLocalIso(), 5)), /تاريخ سريان الرصيد الافتتاحي لا يكون في المستقبل/)
    S().declareOpeningCapital(100_000, todayLocalIso())
    const entry = S().journal.at(-1)!
    expect(entry.date).toBe(todayLocalIso())
    expect(entry.lines.map((l) => l.accountCode).sort()).toEqual(['3101', '3102'])
    expect(S().openingDeclaredCapitalMinor).toBe(100_000)
  })

  it('④ المخزون الافتتاحي (صنف بلا رصيد سابق) بتاريخ مستقبلي → رفض بلا أثر؛ باليوم → 1103/3101 بتاريخ اليوم', () => {
    S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'صنف', sku: 'OPEN-DATE-1', costMinor: 0, stockQty: 0, priceMinor: 100 })
    const itemId = S().items[0].id
    const before = snapshot()
    rejects('مخزون مستقبلي', () => S().setOpeningItemStock({ itemId, qty: 3, unitCostMinor: 1_000, effectiveDate: addDays(todayLocalIso(), 1) }), /لا يكون في المستقبل/)
    expect(snapshot()).toBe(before)
    expect(S().items[0].stockQty).toBe(0)
    S().setOpeningItemStock({ itemId, qty: 3, unitCostMinor: 1_000, effectiveDate: todayLocalIso() })
    const entry = S().journal.at(-1)!
    expect(entry.date).toBe(todayLocalIso())
    expect(entry.lines.find((l) => l.accountCode === '1103')!.debit).toBe(3_000) // المخزون أصل: 1103 مدين / 3101 دائن
    expect(S().items[0].stockQty).toBe(3)
  })
})

describe('البند 7 — تنبيه البيانات التاريخية: قيد بتاريخ مستقبلي يُعلَّم ولا يُعدَّل', () => {
  it('⑤ الثوابت العشر: قيد مستقبلي (يدوي/مستورد) ⇒ تحذير «ث3 … بتاريخ مستقبلي» لا خطأ، وقيود اليوم لا تُعلَّم', () => {
    S().setOpeningBalance({ kind: 'customer', refId: S().customers[0].id, amountMinor: 10_000, label: 'عميل', effectiveDate: todayLocalIso() })
    const clean = checkInvariants({ st: () => useRawDataStore.getState() }, { allowNegativeTreasury: true })
    expect(clean.errors, clean.errors.join(' | ')).toEqual([])
    expect(clean.warnings.filter((w) => w.includes('بتاريخ مستقبلي'))).toEqual([])
    const n = S().journal.length + 1
    // قيد نقدي يدوي (لا يمس كشوف العملاء حتى لا يختلط التنبيه بث7): 1101 مدين / 3101 دائن بتاريخ مستقبلي
    const legacy = { ...S().journal.at(-1)!, id: n, entryNumber: n, date: '2027-03-01', sourceType: 'manual' as const, description: 'قيد تاريخي مستقبلي', lines: [{ accountCode: '1101', debit: 5_000, credit: 0 }, { accountCode: '3101', debit: 0, credit: 5_000 }] }
    const r = checkInvariants({ st: () => ({ ...useRawDataStore.getState(), journal: [...S().journal, legacy] }) }, { allowNegativeTreasury: true })
    expect(r.errors).toEqual([])
    expect(r.warnings.filter((w) => w.includes('بتاريخ مستقبلي'))).toEqual([expect.stringMatching(new RegExp(`ث3 قيد #${n} \\(manual\\) بتاريخ مستقبلي 2027-03-01 — لا تراه التقارير حتى يحين؛ راجعه`))])
    // لا تعديل: القيد كما أُدخل
    expect(legacy.date).toBe('2027-03-01')
  })
})
