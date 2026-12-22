import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { vatReport } from '../src/core/financialReports.ts'
import { advanceTaxPortion, isValidAdvanceTaxEvidence, planProjectAdvanceTax, type ProjectAdvanceTaxFact } from '../src/core/projectAdvanceTax.ts'

const initial = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const period = { from: '2026-01-01', to: '2026-12-31' }
const taxed = { percent: 15, inclusive: true, documentKind: 'advance_tax_invoice' as const, documentReference: 'VAT-ADV-100', issuedDate: '2026-11-10', basis: '' }
const untaxed = { percent: 0, inclusive: true, documentKind: 'none' as const, documentReference: '', issuedDate: '', basis: 'ضمان أداء لا توريد — خطاب العميل 33' }
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 15, 12))
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', taxRegistrationStatus: 'registered' as const, vatPercent: 15, allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...initial, currentUserId: null, activeBranchId: null, branches: [], customers: [], projects: [], boqItems: [], projectExtracts: [], retentionReleases: [], projectSurveys: [], projectExtractDrafts: [], projectCloseouts: [], clientAdvances: [], clientAdvanceRefunds: [], journal: [], sales: [], saleReturns: [], vouchers: [], clientSettlements: [], changeOrders: [], paymentTerminals: [], paymentTerminalTransactions: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', isDefault: true }] })
  S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app); vi.useRealTimers() })
const pid = () => S().projects[0].id
const posted = (entryId: number) => S().journal.find(row => row.id === entryId)!.lines.map(l => [l.accountCode, l.debit, l.credit] as const).filter(l => l[1] || l[2])
const receive = (fact: ProjectAdvanceTaxFact | undefined, amountMinor: number, extra: Record<string, unknown> = {}) => S().receiveClientAdvance({ projectId: pid(), amountMinor, treasury: '1101', confirmed: true, ...(fact ? { taxFact: fact } : {}), ...extra })

it('يرفض الدفعة السعودية بلا واقعة ضريبية أو بلا تأكيد قراءتها، دون أي تغيير في الحالة', () => {
  const before = S()
  expect(() => S().receiveClientAdvance({ projectId: pid(), amountMinor: 11500, treasury: '1101' })).toThrow(/واقعة ضريبية موثقة/)
  expect(() => receive(taxed, 11500, { confirmed: false })).toThrow(/أكد قراءة الواقعة الضريبية/)
  expect(() => receive(taxed, 11500, { confirmed: undefined })).toThrow(/أكد قراءة الواقعة الضريبية/)
  expect(S().clientAdvances).toBe(before.clientAdvances); expect(S().journal).toBe(before.journal)
})

it('يسجل دفعة خاضعة شاملة الضريبة: الخزينة بالإجمالي، 2109 بالصافي، 2102 بالضريبة، وتاريخ الاستحقاق هو الأسبق', () => {
  receive(taxed, 11500)
  const advance = S().clientAdvances[0]
  expect(advance.amountMinor).toBe(11500); expect(advance.recoveredMinor).toBe(0); expect(advance.recoveredVatMinor).toBe(0)
  expect(advance.tax).toMatchObject({ version: 1, percent: 15, inclusive: true, netMinor: 10000, vatMinor: 1500, documentKind: 'advance_tax_invoice', documentReference: 'VAT-ADV-100', issuedDate: '2026-11-10', taxPointDate: '2026-11-10' })
  expect(isValidAdvanceTaxEvidence(advance.tax)).toBe(true)
  expect(posted(advance.journalEntryId)).toEqual([['1101', 11500, 0], ['2109', 0, 10000], ['2102', 0, 1500]])
  expect(S().journal[0].description).toContain('ضريبة عند القبض 1500')
  expect(vatReport(S().journal, period).outputVatMinor).toBe(1500)
})

it('يسجل دفعة خاضعة قبل الضريبة: المقبوض = المبلغ + الضريبة، والاستحقاق يوم القبض حين يصدر المستند بعده أو في يومه', () => {
  receive({ ...taxed, inclusive: false, issuedDate: '2026-11-15' }, 10000)
  const advance = S().clientAdvances[0]
  expect(advance.amountMinor).toBe(11500)
  expect(advance.tax).toMatchObject({ inclusive: false, netMinor: 10000, vatMinor: 1500, taxPointDate: '2026-11-15' })
  expect(posted(advance.journalEntryId)).toEqual([['1101', 11500, 0], ['2109', 0, 10000], ['2102', 0, 1500]])
})

it('يسجل دفعة بلا ضريبة بأساس مكتوب: التزام فقط بلا سطر 2102، والواقعة محفوظة بنسبة صفر ووثيقة «none»', () => {
  receive(untaxed, 10000)
  const advance = S().clientAdvances[0]
  expect(advance.tax).toMatchObject({ percent: 0, vatMinor: 0, netMinor: 10000, documentKind: 'none', basis: untaxed.basis, taxPointDate: '' })
  expect(isValidAdvanceTaxEvidence(advance.tax)).toBe(true)
  expect(posted(advance.journalEntryId)).toEqual([['1101', 10000, 0], ['2109', 0, 10000]])
  expect(vatReport(S().journal, period).outputVatMinor).toBe(0)
})

it('يرفض الواقعة الضريبية الناقصة أو المتناقضة ولا يسجل شيئاً', () => {
  const before = S()
  const bad: Array<[string, ProjectAdvanceTaxFact]> = [
    ['بلا مرجع مستند', { ...taxed, documentReference: '  ' }],
    ['بلا تاريخ إصدار', { ...taxed, issuedDate: '' }],
    ['تاريخ الإصدار لاحق للقبض', { ...taxed, issuedDate: '2026-11-16' }],
    ['نسبة بلا مستند', { ...taxed, documentKind: 'none' }],
    ['نسبة صفر بلا أساس', { ...untaxed, basis: '' }],
    ['نسبة صفر مع مستند ضريبي', { ...untaxed, documentKind: 'advance_tax_invoice', documentReference: 'X', issuedDate: '2026-11-10' }],
    ['نسبة خارج النطاق', { ...taxed, percent: 115 }],
  ]
  for (const [label, fact] of bad) expect(() => receive(fact, 10000), label).toThrow()
  expect(S().journal).toBe(before.journal); expect(S().clientAdvances).toHaveLength(0)
})

it('يسترد الدفعة الخاضعة من المستخلص بشامل حصتها الضريبية: 2109 بالصافي و2102 مديناً بالحصة، فلا تتكرر الضريبة', () => {
  receive(taxed, 11500)
  const extract = S().addProjectExtract({ projectId: pid(), grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 5750 })
  expect(extract.totals).toMatchObject({ grossMinor: 20000, vatMinor: 3000, dueMinor: 23000 })
  expect(extract.advanceAllocations).toEqual([{ advanceId: 1, journalEntryId: 1, amountMinor: 5750, vatMinor: 750 }])
  expect(posted(extract.journalEntryId)).toEqual([['1101', 17250, 0], ['2109', 5000, 0], ['2102', 750, 0], ['4107', 0, 20000], ['2102', 0, 3000]])
  const advance = S().clientAdvances[0]
  expect(advance.recoveredMinor).toBe(5750); expect(advance.recoveredVatMinor).toBe(750)
  expect(S().getAdvanceBalance(pid())).toBe(11500 - 5750)
  // مخرجات الإقرار: ضريبة القبض 1500 + ضريبة المستخلص 3000 − الحصة المستردة 750 = 3750 (لا تكرر)
  expect(vatReport(S().journal, period)).toMatchObject({ outputVatMinor: 3750, inputVatMinor: 0 })
})

it('تعديل المستخلص يعيد حساب الحصة الضريبية ويحفظ توزيعاً مطابقاً، والإلغاء يعيد رصيد الدفعة وحصتها', () => {
  receive(taxed, 11500)
  const extract = S().addProjectExtract({ projectId: pid(), grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 5750 })
  const edited = S().editProjectExtract({ extractId: extract.id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال معدلة', reason: 'تصحيح الاسترداد', advanceRecoveryMinor: 2300 })
  expect(edited.advanceAllocations).toEqual([{ advanceId: 1, journalEntryId: 1, amountMinor: 2300, vatMinor: 300 }])
  expect(posted(edited.journalEntryId)).toEqual([['1101', 20700, 0], ['2109', 2000, 0], ['2102', 300, 0], ['4107', 0, 20000], ['2102', 0, 3000]])
  expect(S().clientAdvances[0]).toMatchObject({ recoveredMinor: 2300, recoveredVatMinor: 300 })
  const cleared = S().editProjectExtract({ extractId: extract.id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال معدلة', reason: 'إلغاء الاسترداد', advanceRecoveryMinor: 0 })
  expect(cleared.advanceAllocations ?? []).toEqual([]); expect(cleared.advanceRecoveryMinor ?? 0).toBe(0)
  expect(S().clientAdvances[0]).toMatchObject({ recoveredMinor: 0, recoveredVatMinor: 0 })
  expect(vatReport(S().journal, period).outputVatMinor).toBe(1500 + 3000)
})

it('لا يحتسب سطر 2102 المدين في مستخلص نقدي تحصيل خزينة، فلا يتضخم رصيد الخزينة بالحصة الضريبية', () => {
  receive(taxed, 11500)
  const extract = S().addProjectExtract({ projectId: pid(), grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 5750 })
  const receiptLines = S().journal.find(row => row.id === extract.journalEntryId)!.lines.filter(l => l.debit > 0 && !['1105', '2109', '2102'].includes(l.accountCode))
  expect(receiptLines).toEqual([expect.objectContaining({ accountCode: '1101', debit: 17250 })])
})

it('يرفض رد الدفعة الخاضعة بلا إشعار دائن، ويثبته بالإشعار: 2109 بالصافي + 2102 بالحصة مقابل الخزينة بالإجمالي', () => {
  receive(taxed, 11500)
  const advance = S().clientAdvances[0]
  const base = { advanceId: advance.id, amountMinor: 5750, treasury: '1101', evidenceReference: 'TRF-9', reason: 'إنهاء التعاقد', confirmed: true }
  const before = S()
  expect(() => S().refundClientAdvance({ ...base, taxNoticeReference: null })).toThrow(/الإشعار الدائن الضريبي/)
  expect(S().clientAdvanceRefunds ?? []).toEqual(before.clientAdvanceRefunds); expect(S().journal).toBe(before.journal); expect(S().clientAdvances).toBe(before.clientAdvances)
  const refund = S().refundClientAdvance({ ...base, taxNoticeReference: 'CN-7' })
  expect(refund).toEqual({ id: 1, number: 'CAR-0001', journalEntryId: 2, amountMinor: 5750, netMinor: 5000, vatMinor: 750 })
  expect(posted(refund.journalEntryId)).toEqual([['2109', 5000, 0], ['2102', 750, 0], ['1101', 0, 5750]])
  expect(S().journal[1]).toMatchObject({ sourceType: 'client_advance_refund', sourceId: 1, sourceCollection: 'clientAdvanceRefunds', reversedByEntryId: null })
  expect(S().clientAdvanceRefunds[0]).toMatchObject({ id: 1, number: 'CAR-0001', advanceId: 1, projectId: pid(), amountMinor: 5750, netMinor: 5000, vatMinor: 750, treasury: '1101', evidenceReference: 'TRF-9', taxNoticeReference: 'CN-7', reason: 'إنهاء التعاقد', journalEntryId: 2, originEntryId: 1, confirmed: true })
  expect(S().clientAdvanceRefunds[0].taxEvidenceSnapshot).toMatchObject({ netMinor: 10000, vatMinor: 1500 })
  expect(S().clientAdvances[0]).toMatchObject({ refundedMinor: 5750, refundedVatMinor: 750, recoveredMinor: 0 })
  expect(S().getAdvanceBalance(pid())).toBe(5750)
  expect(vatReport(S().journal, period).outputVatMinor).toBe(1500 - 750)
})

it('يرفض الرد الزائد عن المتاح أو المؤرخ قبل القبض/قبل مستخلص أو بلا تأكيد/دليل/سبب', () => {
  receive({ ...taxed, issuedDate: '2026-10-20' }, 11500, { date: '2026-11-01' })
  const advance = S().clientAdvances[0]
  const ok = { advanceId: advance.id, amountMinor: 1000, treasury: '1101', evidenceReference: 'TRF-9', taxNoticeReference: 'CN-7', reason: 'سبب', confirmed: true }
  const reject = (patch: Record<string, unknown>, pattern: RegExp) => { const before = S(); expect(() => S().refundClientAdvance({ ...ok, ...patch } as never), JSON.stringify(patch)).toThrow(pattern); expect(S().clientAdvanceRefunds ?? []).toEqual(before.clientAdvanceRefunds); expect(S().journal).toBe(before.journal); expect(S().clientAdvances).toBe(before.clientAdvances) }
  reject({ amountMinor: 11501 }, /أكبر من المتاح/)
  reject({ date: '2026-10-31' }, /يسبق تاريخ قبض الدفعة/)
  reject({ date: '2026-11-16' }, /في المستقبل/)
  reject({ date: '2026-13-01' }, /غير صالح/)
  reject({ confirmed: false }, /أكد وقوع رد الدفعة/)
  reject({ evidenceReference: ' ' }, /مرجع مستند الرد وسببه إلزاميان/)
  reject({ reason: '' }, /مرجع مستند الرد وسببه إلزاميان/)
  reject({ amountMinor: 0 }, /قيمة رد الدفعة غير صالحة/)
  reject({ amountMinor: 1.5 }, /قيمة رد الدفعة غير صالحة/)
  reject({ advanceId: 999 }, /غير موجودة/)
  // بعد استرداد كامل: لا متاح
  S().addProjectExtract({ projectId: pid(), grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 11500 })
  reject({ amountMinor: 1 }, /أكبر من المتاح/)
  // رد بتاريخ يسبق المستخلص المسجل (لاحق لتاريخ القبض)
  S().editProjectExtract({ extractId: S().projectExtracts[0].id, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', reason: 'تقليل الاسترداد', advanceRecoveryMinor: 5000 })
  reject({ date: '2026-11-10' }, /يسبق دفعة أو مستخلصاً أو رداً/)
  // رد سابق ثم محاولة رد بتاريخ يسبقه
  S().refundClientAdvance({ ...ok, amountMinor: 1000 })
  reject({ amountMinor: 1000, date: '2026-11-14' }, /يسبق دفعة أو مستخلصاً أو رداً/)
  expect(S().clientAdvanceRefunds).toHaveLength(1)
})

it('رد دفعة بلا ضريبة (أساس مكتوب) لا يحمل ضريبة ولا يقبل إشعاراً ضريبياً، ودفعة قديمة خارج السعودية تبقى كما كانت في القبض والاسترداد والرد', () => {
  receive(untaxed, 10000)
  const advance = S().clientAdvances[0]
  expect(() => S().refundClientAdvance({ advanceId: advance.id, amountMinor: 1000, treasury: '1101', evidenceReference: 'TRF-9', taxNoticeReference: 'CN-7', reason: 'سبب', confirmed: true })).toThrow(/لا يحمل ضريبة/)
  const refund = S().refundClientAdvance({ advanceId: advance.id, amountMinor: 1000, treasury: '1101', evidenceReference: 'TRF-9', reason: 'سبب', confirmed: true })
  expect(refund).toMatchObject({ netMinor: 1000, vatMinor: 0 })
  expect(posted(refund.journalEntryId)).toEqual([['2109', 1000, 0], ['1101', 0, 1000]])
  // دفعة قديمة (دولة أخرى، بلا واقعة): القيد والاسترداد بلا أي ضريبة
  useAppStore.setState({ setup: { ...useAppStore.getState().setup, countryCode: 'EG' }, companySetup: { ...useAppStore.getState().setup, countryCode: 'EG' } })
  useRawDataStore.setState({ clientAdvances: [], clientAdvanceRefunds: [], projectExtracts: [], journal: [] })
  S().receiveClientAdvance({ projectId: pid(), amountMinor: 1000, treasury: '1101' })
  const legacy = S().clientAdvances[0]
  expect('tax' in legacy && legacy.tax != null).toBe(false)
  expect(posted(legacy.journalEntryId)).toEqual([['1101', 1000, 0], ['2109', 0, 1000]])
  const extract = S().addProjectExtract({ projectId: pid(), grossMinor: 2000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 600 })
  expect(extract.advanceAllocations).toEqual([{ advanceId: legacy.id, journalEntryId: legacy.journalEntryId, amountMinor: 600 }])
  expect(posted(extract.journalEntryId)).toEqual([['1101', 1700, 0], ['2109', 600, 0], ['4107', 0, 2000], ['2102', 0, 300]])
  expect('recoveredVatMinor' in S().clientAdvances[0]).toBe(false)
  const legacyRefund = S().refundClientAdvance({ advanceId: legacy.id, amountMinor: 400, treasury: '1101', evidenceReference: 'TRF-1', reason: 'سبب', confirmed: true })
  expect(posted(legacyRefund.journalEntryId)).toEqual([['2109', 400, 0], ['1101', 0, 400]])
})

it('حصص الضريبة الجزئية تتكامل لضريبة الدفعة كاملة بين الاسترداد والرد مهما تتابعت، ولا تتجاوزها', () => {
  const plan = planProjectAdvanceTax({ enteredMinor: 9999, fact: { ...taxed, documentReference: 'X' }, receiptDate: '2026-11-15' })
  expect(plan.evidence.vatMinor).toBe(1304); expect(plan.evidence.netMinor).toBe(8695)
  let recoveredMinor = 0, recoveredVatMinor = 0, refundedMinor = 0, refundedVatMinor = 0
  const recover = (amount: number) => { const vat = advanceTaxPortion(plan.evidence, { recoveredMinor, recoveredVatMinor, refundedMinor, refundedVatMinor }, 'recover', amount); recoveredMinor += amount; recoveredVatMinor += vat }
  const refund = (amount: number) => { const vat = advanceTaxPortion(plan.evidence, { recoveredMinor, recoveredVatMinor, refundedMinor, refundedVatMinor }, 'refund', amount); refundedMinor += amount; refundedVatMinor += vat }
  recover(1000); refund(2000); recover(3000); refund(2000); recover(1000); refund(999)
  expect(recoveredMinor + refundedMinor).toBe(9999)
  expect(recoveredVatMinor + refundedVatMinor).toBe(1304)
  expect(advanceTaxPortion(plan.evidence, { recoveredMinor, recoveredVatMinor, refundedMinor, refundedVatMinor }, 'refund', 1)).toBe(0)
  expect(advanceTaxPortion(null, { recoveredMinor: 0, recoveredVatMinor: 0, refundedMinor: 0, refundedVatMinor: 0 }, 'recover', 100)).toBe(0)
})

it('تقرير الضريبة بعد القبض والاسترداد والرد يعكس الصافي المستحق بلا تكرار: 1500 + 3000 − 750 − 750', () => {
  receive(taxed, 11500)
  S().addProjectExtract({ projectId: pid(), grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: 5750 })
  S().refundClientAdvance({ advanceId: 1, amountMinor: 5750, treasury: '1101', evidenceReference: 'TRF-9', taxNoticeReference: 'CN-7', reason: 'إنهاء', confirmed: true })
  expect(vatReport(S().journal, period)).toMatchObject({ outputVatMinor: 3000, inputVatMinor: 0, settledMinor: 0 })
  // 2109 يُقفل تماماً: 10000 دائن − 5000 مسترد − 5000 مردود
  const balance2109 = S().journal.flatMap(row => row.lines).filter(l => l.accountCode === '2109').reduce((sum, l) => sum + l.credit - l.debit, 0)
  expect(balance2109).toBe(0)
  const treasury = S().journal.flatMap(row => row.lines).filter(l => l.accountCode === '1101').reduce((sum, l) => sum + l.debit - l.credit, 0)
  expect(treasury).toBe(11500 + 17250 - 5750)
})
