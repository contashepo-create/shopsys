/**
 * البند 6 — حارس أهلية خصم ضريبة المدخلات عند الترحيل موحّد (الفجوة 7 في «مراجعة المشاريع وضريبة السعودية»).
 * قبل التعديل: مصروف العهدة وتكلفة المشروع يرفضان 2102 لمنشأة غير مؤهلة، بينما فاتورة الشراء (إنشاء/تعديل)
 * وفاتورة شراء السيارات كانتا تقيّدان ضريبة المدخلات بلا فحص. يثبت بالمستند الحقيقي: الرفض بلا أثر جزئي
 * برسالة تسمّي المستند، والسماح حين الضريبة صفر (ضمن التكلفة) أو المنشأة مؤهلة، والمرتجع يعكس القيد القديم.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { createElement } from 'react'
vi.mock('../src/data/invoiceCommitLock.ts', () => ({ withInvoiceCommitLock: async (_refresh: unknown, commit: () => unknown) => commit() }))
import { EMPTY_EXTENDED, useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { draftFromCategory } from '../src/core/items.ts'
import { assertInputTaxRecoverable, inputTaxRecoverable, INPUT_TAX_NOT_ELIGIBLE_MESSAGE } from '../src/core/inputTaxEligibility.ts'
import { CarPurchaseInvoiceModal } from '../src/ui/components/CarPurchaseInvoiceModal.tsx'

const data = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const setupWith = (taxRegistrationStatus: 'registered' | 'exempt') => {
  const setup = { ...app.setup, completed: true, countryCode: 'SA', allowNegativeTreasury: true, allowNegativeStock: true, activityId: 'grocery' as const, vatPercent: 15, taxRegistrationStatus }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
}
const asExempt = () => setupWith('exempt')
const asRegistered = () => setupWith('registered')

beforeEach(() => {
  asRegistered()
  useRawDataStore.setState({ ...data, currentUserId: null, loggedOut: false, activeBranchId: null, branches: [], customers: [], suppliers: [], items: [], purchases: [], purchaseReturns: [], cars: [], carPurchaseInvoices: [], journal: [], treasuries: [{ code: '1101', nameAr: 'خزينة', kind: 'cash', isDefault: true }] } as never)
  S().addSupplier({ ...EMPTY_EXTENDED, nameAr: 'مورد', phone: '', notes: '' })
  S().addItem({ ...draftFromCategory(undefined, 'STOCK'), nameAr: 'صنف', sku: 'P1', costMinor: 10000, stockQty: 0, priceMinor: 12000 })
})
afterEach(() => { cleanup(); useRawDataStore.setState(data); useAppStore.setState(app) })

const supplierId = () => S().suppliers[0].id
const itemId = () => S().items[0].id
const purchase = (patch: Record<string, unknown> = {}) => S().postPurchase({ supplierId: supplierId(), supplierInvoiceNumber: 'INV-100', date: '2026-02-01', lines: [{ itemId: itemId(), qty: 10, unitPriceMinor: 10_000, vatPercent: 15, inputVatMinor: 15_000 }], expenses: [], paidMinor: 115_000, treasury: '1101', notes: '', ...patch } as never)
const snapshot = () => JSON.stringify({ journal: S().journal, purchases: S().purchases, items: S().items, cars: S().cars, carPurchaseInvoices: S().carPurchaseInvoices, suppliers: S().suppliers })
const entryOf = (id: number | null | undefined) => S().journal.find((e) => e.id === id)!
const sides = (id: number | null | undefined) => entryOf(id).lines.map((l) => [l.accountCode, l.debit, l.credit]).filter((l) => l[1] || l[2])

describe('inputTaxEligibility — الدالة الخالصة', () => {
  it('① الأهلية من الصفة الضريبية فقط: معفاة ⇒ لا؛ مسجلة/بنسبة صفر ⇒ نعم؛ نسبة غير صالحة تُرفض', () => {
    expect(inputTaxRecoverable({ taxRegistrationStatus: 'exempt', vatPercent: 15 })).toBe(false)
    expect(inputTaxRecoverable({ taxRegistrationStatus: 'exempt', vatPercent: 15, taxNumber: '310123456700003' })).toBe(true)
    expect(inputTaxRecoverable({ taxRegistrationStatus: 'exempt', vatPercent: 15, taxNumber: '   ' })).toBe(false)
    expect(inputTaxRecoverable({ taxRegistrationStatus: 'registered', vatPercent: 15 })).toBe(true)
    expect(inputTaxRecoverable({ taxRegistrationStatus: 'zero_rated', vatPercent: 0 })).toBe(true)
    expect(inputTaxRecoverable({ vatPercent: 0 })).toBe(true)
    expect(() => inputTaxRecoverable({ taxRegistrationStatus: 'registered', vatPercent: 150 })).toThrow(/بين 0 و100/)
  })
  it('② الحارس: صفر لا أثر له؛ مؤهلة لا أثر؛ معفاة مع ضريبة ⇒ رسالة موحّدة تسمّي المستند وتبين المعالجة', () => {
    const exempt = { taxRegistrationStatus: 'exempt' as const, vatPercent: 15 }
    expect(() => assertInputTaxRecoverable(exempt, 0, 'فاتورة الشراء INV-100')).not.toThrow()
    expect(() => assertInputTaxRecoverable(exempt, -1, 'x')).not.toThrow()
    expect(() => assertInputTaxRecoverable({ taxRegistrationStatus: 'registered', vatPercent: 15 }, 15_000, 'x')).not.toThrow()
    expect(() => assertInputTaxRecoverable(exempt, 15_000, 'فاتورة الشراء INV-100')).toThrow(`${INPUT_TAX_NOT_ELIGIBLE_MESSAGE} — فاتورة الشراء INV-100: احتسب الضريبة ضمن التكلفة (نسبة 0) أو صحّح الصفة الضريبية للمنشأة في الإعدادات قبل الترحيل`)
  })
})

describe('postPurchase — فاتورة الشراء', () => {
  it('③ منشأة مؤهلة: 2102 مدين بالضريبة كما كان', () => {
    const inv = purchase()
    expect(sides(inv.journalEntryId)).toEqual(expect.arrayContaining([['1103', 100_000, 0], ['2102', 15_000, 0], ['1101', 0, 115_000]]))
  })
  it('الرقم الضريبي للفرع يتيح قيد المدخلات دون تغيير الصفة أو ضريبة المبيعات', () => {
    asExempt()
    useAppStore.setState({ einvoice: { ...useAppStore.getState().einvoice, taxNumber: '310123456700003' } })
    const inv = purchase()
    expect(sides(inv.journalEntryId)).toEqual(expect.arrayContaining([['2102', 15_000, 0]]))
    expect(useAppStore.getState().setup.taxRegistrationStatus).toBe('exempt')
  })
  it('④ منشأة معفاة مع ضريبة بنود: تُرفض برسالة تسمّي الفاتورة — بلا أثر جزئي (لا قيد ولا فاتورة ولا مخزون)', () => {
    asExempt()
    const before = snapshot()
    expect(() => purchase()).toThrow(/المنشأة غير مؤهلة لضريبة مدخلات قابلة للخصم وفق إعداداتها — فاتورة الشراء INV-100/)
    expect(snapshot()).toBe(before)
    expect(S().items[0].stockQty).toBe(0)
  })
  it('⑤ منشأة معفاة بلا ضريبة (ضمن التكلفة): تُقبل ولا 2102 فيها', () => {
    asExempt()
    const inv = purchase({ lines: [{ itemId: itemId(), qty: 10, unitPriceMinor: 11_500, vatPercent: 0, inputVatMinor: 0 }], paidMinor: 115_000 })
    expect(sides(inv.journalEntryId)).toEqual([['1103', 115_000, 0], ['1101', 0, 115_000]])
  })
  it('⑥ منشأة معفاة مع ضريبة مصروف محمّل (والعلم القديم غائب ⇒ قابل للخصم): تُرفض أيضاً', () => {
    asExempt()
    const before = snapshot()
    expect(() => purchase({ lines: [{ itemId: itemId(), qty: 1, unitPriceMinor: 10_000, vatPercent: 0, inputVatMinor: 0 }], expenses: [{ nameAr: 'شحن', amountMinor: 10_000, method: 'value', paidBy: 'supplier', costTreatment: 'inventory', taxTreatment: 'exclusive', taxPercent: 15 }], paidMinor: 21_500 })).toThrow(/فاتورة الشراء INV-100/)
    expect(snapshot()).toBe(before)
  })
  it('⑦ مصروف بضريبة مع purchaseExpenseTaxRecoverable=false للمعفاة: الضريبة ضمن التكلفة وتُقبل', () => {
    asExempt()
    const inv = purchase({ lines: [{ itemId: itemId(), qty: 1, unitPriceMinor: 10_000, vatPercent: 0, inputVatMinor: 0 }], expenses: [{ nameAr: 'شحن', amountMinor: 10_000, method: 'value', paidBy: 'supplier', costTreatment: 'inventory', taxTreatment: 'exempt', taxPercent: 0 }], purchaseExpenseTaxRecoverable: false, paidMinor: 20_000 })
    expect(sides(inv.journalEntryId).some((l) => l[0] === '2102')).toBe(false)
  })
  it('⑧ تعديل فاتورة قديمة (رُحّلت والمنشأة مسجلة) بعد صيرورة المنشأة معفاة: إعادة بناء 2102 تُرفض؛ والمحرر (ضريبة 0) يمر', () => {
    const inv = purchase()
    asExempt()
    const before = snapshot()
    const base = { purchaseId: inv.id, supplierId: supplierId(), lines: [{ itemId: itemId(), qty: 10, unitPriceMinor: 10_000, vatPercent: 0 }], expenses: [], paidMinor: 115_000, treasury: '1101', reason: 'تصحيح', einvoiceActive: false }
    expect(() => S().editPurchase({ ...base } as never)).toThrow(/تعديل فاتورة الشراء INV-100/)
    expect(snapshot()).toBe(before)
    // المحرر يرسل ضريبة السطور كما حسبها (0 للمعفاة) ⇒ يمر
    expect(() => S().editPurchase({ ...base, inputVatMinor: 0, paidMinor: 100_000 } as never)).not.toThrow()
  })
  it('⑨ مرتجع فاتورة قديمة (2102 في قيدها) بعد صيرورة المنشأة معفاة: يُقبل ويعكس 2102 كما كان — لا يُحجب', () => {
    const inv = purchase({ paidMinor: 100_000 }) // جزء آجل لدى المورد يُردّ عليه
    asExempt()
    const ret = S().postPurchaseReturn({ purchaseId: inv.id, qtyByItem: new Map([[itemId(), 1]]), refund: 'debt', reason: 'رد' } as never)
    const retEntry = S().journal.find((e) => e.id === ret.journalEntryId)!
    expect(retEntry.lines.find((l) => l.accountCode === '2102')?.credit).toBe(1500)
  })
})

describe('addCarPurchaseInvoice — فاتورة شراء السيارات', () => {
  const car = (patch: Record<string, unknown> = {}) => S().addCarPurchaseInvoice({ supplierId: supplierId(), supplierInvoiceNo: 'CINV-1', lines: [{ make: 'تويوتا', model: 'كامري', year: 2022, plateOrVin: 'ر ط ن 1234', odometerKm: 45_000, purpose: 'sale', costMinor: 10_000 }], taxPercent: 15, taxRecoverable: true, paidMinor: 11_500, treasury: '1101', ...patch } as never)
  it('⑩ منشأة مؤهلة: الجزء القابل للخصم على 2102 كما كان', () => {
    car()
    expect(S().journal.find((e) => e.sourceType === 'car_purchase')!.lines.find((l) => l.accountCode === '2102')?.debit).toBe(1_500)
  })
  it('⑪ منشأة معفاة مع «قابلة للاسترداد»: تُرفض برسالة تسمّي الفاتورة CPI-0001 — بلا أثر جزئي', () => {
    asExempt()
    const before = snapshot()
    expect(() => car()).toThrow(/فاتورة شراء السيارات CPI-0001/)
    expect(snapshot()).toBe(before)
  })
  it('⑫ منشأة معفاة مع taxRecoverable=false: تُقبل والضريبة كلها مرسملة في تكلفة السيارة ولا 2102', () => {
    asExempt()
    car({ taxRecoverable: false })
    const entry = S().journal.find((e) => e.sourceType === 'car_purchase')!
    expect(entry.lines.some((l) => l.accountCode === '2102')).toBe(false)
    expect(entry.lines.find((l) => l.accountCode === '1103')?.debit).toBe(11_500)
    expect(S().cars[0].purchaseCostMinor).toBe(11_500)
  })
})

describe('حارسا العهدة وتكلفة المشروع — لا يتغيران', () => {
  it('⑬ رسالتهما الموحّدة ما زالت تُرمى للمعفاة (نفس عائلة النص)', () => {
    asExempt()
    S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100_000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
    expect(() => S().addProjectCost({ projectId: S().projects[0].id, amountMinor: 10_000, payment: 'cash', paidMinor: 11_500, inputVatMinor: 1_500, description: 'توريد' } as never)).toThrow(INPUT_TAX_NOT_ELIGIBLE_MESSAGE)
  })
})

describe('واجهة فاتورة شراء السيارات — «قابلة للخصم» تتبع أهلية المنشأة', () => {
  const cur = { code: 'SAR', symbol: 'ر.س', decimals: 2 as const, name: 'ريال' }
  const openModal = () => { render(createElement(CarPurchaseInvoiceModal, { open: true, onClose: () => {}, cur })); return Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) as HTMLElement }
  const typeIn = (el: Element | null, value: string) => fireEvent.change(el as HTMLInputElement, { target: { value } })
  const fillCar = (dialog: HTMLElement) => {
    typeIn(dialog.querySelector('[aria-label="ماركة السيارة 1"]'), 'تويوتا')
    typeIn(dialog.querySelector('[aria-label="موديل السيارة 1"]'), 'كامري')
    typeIn(dialog.querySelector('[aria-label="لوحة السيارة 1"]'), 'ر ط ن 1')
    typeIn(dialog.querySelector('[aria-label="تكلفة السيارة 1"]'), '100')
  }
  const recoverableBox = (dialog: HTMLElement) => Array.from(dialog.querySelectorAll('input[type="checkbox"]')).find((b) => b.closest('label')?.textContent?.includes('ضريبة مدخلات قابلة للخصم')) as HTMLInputElement
  it('⑭ منشأة معفاة: الخيار معطّل وغير مفعّل مع بيان السبب، والترحيل يرسمل الضريبة كلها بلا 2102', () => {
    asExempt()
    const dialog = openModal()
    fillCar(dialog)
    typeIn(dialog.querySelector('[aria-label^="نسبة الضريبة"]') ?? Array.from(dialog.querySelectorAll('input[inputmode="decimal"]')).at(-1) ?? null, '15')
    const box = recoverableBox(dialog)
    expect(box.disabled).toBe(true)
    expect(box.checked).toBe(false)
    expect(dialog.querySelector('[data-car-input-vat-not-eligible]')?.textContent).toContain(INPUT_TAX_NOT_ELIGIBLE_MESSAGE)
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.includes('ترحيل الفاتورة')) as HTMLElement)
    const invoice = S().carPurchaseInvoices.at(-1)!
    const entry = S().journal.find((e) => e.id === invoice.entryId)!
    expect(entry.lines.some((l) => l.accountCode === '2102')).toBe(false)
    expect(invoice.totalMinor).toBe(11_500)
    expect(S().cars.at(-1)!.purchaseCostMinor).toBe(11_500)
  })
  it('⑮ منشأة مسجلة: الخيار مفعّل افتراضياً ومتاح، والترحيل يقيّد 2102', () => {
    const dialog = openModal()
    fillCar(dialog)
    typeIn(dialog.querySelector('[aria-label^="نسبة الضريبة"]') ?? Array.from(dialog.querySelectorAll('input[inputmode="decimal"]')).at(-1) ?? null, '15')
    const box = recoverableBox(dialog)
    expect(box.disabled).toBe(false)
    expect(box.checked).toBe(true)
    expect(dialog.querySelector('[data-car-input-vat-not-eligible]')).toBeNull()
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.includes('ترحيل الفاتورة')) as HTMLElement)
    const invoice = S().carPurchaseInvoices.at(-1)!
    expect(S().journal.find((e) => e.id === invoice.entryId)!.lines.find((l) => l.accountCode === '2102')?.debit).toBe(1_500)
  })
})
