/**
 * 1.0.83 (د4) — واجهة IFRS 15/9: قرارات المالك تمرّ من الشاشة إلى المتجر بقيمها الصحيحة.
 *  · بلا نسب محفوظة لا معاينة ولا ترحيل (لا افتراض).
 *  · حفظ النسب لا يُنشئ قيدًا؛ المعاينة تعرض الشرائح؛ الترحيل ينشئ المستند والقيد.
 *  · تخفيض دين معدوم من التبويب ينشئ BDW-0001 ويخفض رصيد العميل.
 *  · رأسمالة تكلفة عقد من قيد مرحَّل عبر النافذة تُنشئ الأصل وقيد 1116/المصروف، ثم زر الطفو.
 *  · تبويب العقد الضعيف يفتح على المشروع المطلوب من بطاقة المشروع ويحسب المركز ويرحّل المخصص.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))))

const { useDataStore, EMPTY_EXTENDED } = await import('../src/data/repo.ts')
const { useAppStore } = await import('../src/stores/app.store.ts')
const { IfrsProvisionsPage } = await import('../src/ui/pages/IfrsProvisionsPage.tsx')
const { ToastHost } = await import('../src/ui/components/ui.tsx')
const { todayLocalIso } = await import('../src/core/time.ts')

afterEach(() => cleanup())
const S = () => useDataStore.getState()
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(text)) as HTMLButtonElement | undefined
const mount = (entry = '/accounting/ifrs') => render(<MemoryRouter initialEntries={[entry]}><IfrsProvisionsPage /><ToastHost /></MemoryRouter>)

beforeAll(() => {
  localStorage.clear()
  const app = useAppStore.getState()
  useAppStore.setState({
    ...app, fiscalYears: [],
    setup: { ...app.setup, completed: true, countryCode: 'SA', activityId: 'contracting', modules: ['contracting'] as never, accountingMode: 'full', vatPercent: 15, taxRegistrationStatus: 'registered', allowNegativeTreasury: true, ownerName: 'المالك' } as never,
  })
  const initial = S()
  useDataStore.setState({
    ...initial, branches: [], activeBranchId: null, currentUserId: null, appUsers: [],
    customers: [], projects: [], journal: [], eclRates: null, eclAdjustments: [], badDebtWriteOffs: [], contractCostAssets: [], onerousEstimates: [], auditLog: [],
    treasuries: [{ code: '1101', nameAr: 'الخزينة', branchId: null, isMain: true }],
  } as never)
  S().addCustomer({ ...EMPTY_EXTENDED, nameAr: 'عميل قديم', phone: '', creditLimitMinor: 0, notes: '' })
  S().postManualEntry({ date: '2026-01-15', description: 'مستخلص سابق', lines: [{ accountCode: '1104', debit: 100_000, credit: 0, partyKind: 'customer', partyId: S().customers[0].id }, { accountCode: '3101', debit: 0, credit: 100_000 }] })
  S().postManualEntry({ date: todayLocalIso(), description: 'عمولة وساطة', lines: [{ accountCode: '5113', debit: 12_000, credit: 0 }, { accountCode: '1101', debit: 0, credit: 12_000 }] })
  const project = S().addProject({ nameAr: 'مشروع', clientId: S().customers[0].id, clientName: 'عميل قديم', contractValueMinor: 50_000, retentionPercent: 0, startDate: todayLocalIso(), notes: '' })
  useDataStore.setState({ __testProjectId: project.id } as never)
})

describe('IFRS 15/9 — المخصص الائتماني من الشاشة', () => {
  it('بلا نسب محفوظة: المعاينة معطّلة والتنبيه ظاهر، وحفظ النسب لا يُنشئ قيدًا', () => {
    const view = mount()
    expect(document.body.textContent).toContain('لم تُحفظ نسب بعد')
    expect(button('معاينة')?.disabled).toBe(true)
    fireEvent.change(document.querySelector('[data-ecl-rate="over90"]')!, { target: { value: '60' } })
    fireEvent.change(document.querySelector('[data-ecl-rate="d31_60"]')!, { target: { value: '8' } })
    const journalBefore = S().journal.length
    fireEvent.click(button('حفظ النسب')!)
    expect(S().eclRates?.over90).toBe(60)
    expect(S().eclRates?.d31_60).toBe(8)
    expect(S().journal.length).toBe(journalBefore)
    expect(S().eclAdjustments.length).toBe(0)
    expect(button('معاينة')?.disabled).toBe(false)
    view.unmount()
  })

  it('المعاينة تعرض شرائح العميل، والترحيل ينشئ ECL-0001 وقيد 5121/1199 بالمطلوب (100,000 × 60٪ = 60,000)', () => {
    const view = mount()
    fireEvent.click(button('معاينة')!)
    expect(document.body.textContent).toContain('عميل قديم')
    const post = document.querySelector('[data-ecl-post]') as HTMLButtonElement
    expect(post, 'زر الترحيل يجب أن يظهر حين التعديل ≠ 0').toBeTruthy()
    const journalBefore = S().journal.length
    fireEvent.click(post)
    expect(S().eclAdjustments.length).toBe(1)
    expect(S().eclAdjustments[0].number).toBe('ECL-0001')
    expect(S().journal.length).toBe(journalBefore + 1)
    const entry = S().journal.find((e) => e.id === S().eclAdjustments[0].journalEntryId)!
    expect(entry.lines.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['5121', 60_000, 0], ['1199', 0, 60_000]])
    expect(document.body.textContent).toContain('ECL-0001')
    view.unmount()
  })

  it('تبويب تخفيض الدين: العميل المدين يظهر برصيده، والترحيل ينشئ BDW-0001 ويخفض رصيده (مخصص 12,000 = 60٪)', () => {
    const view = mount()
    fireEvent.click(document.querySelector('[data-ifrs-tab="bad_debt"]')!)
    const select = document.querySelector('[data-bad-debt-customer]') as HTMLSelectElement
    expect(select.textContent).toContain('عميل قديم')
    fireEvent.change(select, { target: { value: String(S().customers[0].id) } })
    // المبالغ تُدخل بالريال: 200 ر.س = 20,000 قرشًا
    fireEvent.change(document.querySelector('input[type="number"]')!, { target: { value: '200' } })
    const texts = [...document.querySelectorAll('input:not([type])')] as HTMLInputElement[]
    fireEvent.change(texts[0]!, { target: { value: 'حكم 123' } })
    fireEvent.change(texts[1]!, { target: { value: 'إعسار' } })
    fireEvent.click(document.querySelector('[data-bad-debt-post]')!)
    expect(S().badDebtWriteOffs.length).toBe(1)
    expect(S().badDebtWriteOffs[0].number).toBe('BDW-0001')
    expect(S().badDebtWriteOffs[0].provisionShareMinor).toBe(12_000)
    expect(S().getCustomerBalance(S().customers[0].id)).toBe(80_000)
    view.unmount()
  })
  it('بند ضريبة تخفيض الدين المعدوم: الإشعار الدائن الضريبي يخفّض ضريبة المخرج (2102) ومرجعه إلزامي', () => {
    const view = mount()
    fireEvent.click(document.querySelector('[data-ifrs-tab="bad_debt"]')!)
    fireEvent.change(document.querySelector('[data-bad-debt-customer]')!, { target: { value: String(S().customers[0].id) } })
    fireEvent.change(document.querySelector('input[type="number"]')!, { target: { value: '200' } })
    const texts = [...document.querySelectorAll('input:not([type])')] as HTMLInputElement[]
    fireEvent.change(texts[0]!, { target: { value: 'محضر 7' } })
    fireEvent.change(texts[1]!, { target: { value: 'إعسار' } })
    // بلا إشعار دائن: لا حقول ضريبية أصلًا
    expect(document.querySelector('[data-bad-debt-tax-fields]')).toBeNull()
    fireEvent.click(document.querySelector('[data-bad-debt-tax-credit]')!)
    const vat = document.querySelector('[data-bad-debt-tax-vat]') as HTMLInputElement
    expect(vat.value).toBe('26.09') // تلميح المتوقع بسعر 15% من 200 ر.س = 2,609 قرشًا — ويُرحَّل ما في الإشعار
    const post = document.querySelector('[data-bad-debt-post]') as HTMLButtonElement
    expect(post.disabled).toBe(true) // رقم الإشعار إلزامي
    fireEvent.change(document.querySelector('[data-bad-debt-tax-ref]')!, { target: { value: 'CN-88' } })
    expect(post.disabled).toBe(false)
    fireEvent.click(post)
    const doc = S().badDebtWriteOffs.at(-1)!
    expect(doc).toMatchObject({ amountMinor: 20_000, taxCreditNoteReference: 'CN-88', outputVatReversedMinor: 2_609 })
    expect(doc.expenseMinor).toBe(20_000 - 2_609 - doc.provisionShareMinor)
    const entry = S().journal.find((e) => e.id === doc.journalEntryId)!
    expect(entry.lines.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['1199', doc.provisionShareMinor, 0], ['2102', 2_609, 0], ['5121', doc.expenseMinor, 0], ['1104', 0, 20_000]])
    expect(S().getCustomerBalance(S().customers[0].id)).toBe(60_000)
    expect(document.body.textContent).toContain('ضريبة مُخفَّضة')
    view.unmount()
  })
  it('قواعد الضريبة في المتجر: مرجع بلا ضريبة، وضريبة بلا مرجع، وضريبة تبلغ المبلغ كله — مرفوضة بلا أثر', () => {
    const before = S().journal.length
    const base = { customerId: S().customers[0].id, amountMinor: 100, reason: 'إعسار', evidenceReference: 'حكم' }
    expect(() => S().postBadDebtWriteOff({ ...base, taxCreditNoteReference: 'CN-9' })).toThrow(/أدخل ضريبة المخرج/)
    expect(() => S().postBadDebtWriteOff({ ...base, outputVatReversedMinor: 10 })).toThrow(/مرجع الإشعار الدائن/)
    expect(() => S().postBadDebtWriteOff({ ...base, taxCreditNoteReference: 'CN-9', outputVatReversedMinor: 100 })).toThrow(/أقل من مبلغ التخفيض/)
    expect(S().journal.length).toBe(before)
  })
})

describe('IFRS 15 — تكاليف العقود والعقد الضعيف من الشاشة', () => {
  it('رأسمالة من قيد مرحَّل عبر النافذة (120 ر.س): تُنشئ CCA-0001 بقيد 1116/5113، ثم زر الطفو يطفئ المستحق', () => {
    const view = mount()
    fireEvent.click(document.querySelector('[data-ifrs-tab="contract_costs"]')!)
    fireEvent.click(document.querySelector('[data-contract-cost-open]')!)
    const sourceId = S().journal.find((e) => e.description === 'عمولة وساطة')!.id
    const selects = [...document.querySelectorAll('select')] as HTMLSelectElement[]
    expect(selects[0]!.textContent).toContain('عمولة وساطة')
    fireEvent.change(selects[0]!, { target: { value: String(sourceId) } })
    const numbers = [...document.querySelectorAll('input[type="number"]')] as HTMLInputElement[]
    fireEvent.change(numbers[numbers.length - 1]!, { target: { value: '120' } })
    const dates = [...document.querySelectorAll('input[type="date"]')] as HTMLInputElement[]
    fireEvent.change(dates[dates.length - 1]!, { target: { value: '2027-12-31' } })
    fireEvent.click(document.querySelector('[data-contract-cost-post]')!)
    expect(S().contractCostAssets.length).toBe(1)
    const asset = S().contractCostAssets[0]
    expect(asset.number).toBe('CCA-0001')
    expect(asset.expenseAccountCode).toBe('5113')
    const entry = S().journal.find((e) => e.id === asset.journalEntryId)!
    expect(entry.lines.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['1116', 12_000, 0], ['5113', 0, 12_000]])
    expect(document.querySelector(`[data-contract-cost-row="${asset.id}"]`)).toBeTruthy()
    fireEvent.click(document.querySelector(`[data-contract-cost-amortize="${asset.id}"]`)!)
    expect(S().contractCostAssets[0].amortizedMinor).toBeGreaterThan(0)
    view.unmount()
  })

  it('تبويب العقد الضعيف يفتح على المشروع المطلوب ويحسب المركز، وتثبيت التقدير يرحّل المخصص', () => {
    const projectId = (S() as unknown as { __testProjectId: number }).__testProjectId
    const view = mount(`/accounting/ifrs?tab=onerous&project=${projectId}`)
    expect((document.querySelector('[data-onerous-project]') as HTMLSelectElement).value).toBe(String(projectId))
    fireEvent.change(document.querySelector('input[type="number"]')!, { target: { value: '80000' } })
    const text = [...document.querySelectorAll('input:not([type="number"]):not([type="date"])')] as HTMLInputElement[]
    fireEvent.change(text[0]!, { target: { value: 'أساس: عروض الباطن' } })
    expect(document.body.textContent).toContain('الخسارة')
    fireEvent.click(document.querySelector('[data-onerous-post]')!)
    expect(S().onerousEstimates.length).toBe(1)
    expect(S().onerousEstimates[0].lossMinor).toBeGreaterThan(0)
    expect(S().onerousEstimates[0].projectId).toBe(projectId)
    view.unmount()
  })
})
