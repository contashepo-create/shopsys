import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { assertProjectFinancialHistoryPreserved as guard } from '../src/core/projectFinancialHistoryGuard.ts'
import { mergeConcurrentSnapshots, newJournalEntries } from '../src/data/persistentStorage.ts'

const initial = useRawDataStore.getState(), app = useAppStore.getState(), S = () => useRawDataStore.getState()
const taxed = { percent: 15, inclusive: true, documentKind: 'advance_tax_invoice' as const, documentReference: 'VAT-ADV-100', issuedDate: '2026-11-10', basis: '' }
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 15, 12))
  const setup = { ...app.setup, completed: true, activityId: 'contracting' as const, countryCode: 'SA', taxRegistrationStatus: 'registered' as const, vatPercent: 15, allowNegativeTreasury: true }
  useAppStore.setState({ setup, companySetup: setup, fiscalYears: [] })
  useRawDataStore.setState({ ...initial, currentUserId: null, activeBranchId: null, branches: [], customers: [], projects: [], boqItems: [], projectExtracts: [], retentionReleases: [], projectSurveys: [], projectExtractDrafts: [], projectCloseouts: [], clientAdvances: [], clientAdvanceRefunds: [], journal: [], sales: [], saleReturns: [], vouchers: [], clientSettlements: [], changeOrders: [], paymentTerminals: [], paymentTerminalTransactions: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', isDefault: true }] })
  S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
})
afterEach(() => { useRawDataStore.setState(initial); useAppStore.setState(app); vi.useRealTimers() })
type Snap = Record<string, unknown> & { clientAdvances: any[]; clientAdvanceRefunds: any[]; projectExtracts: any[]; journal: any[] }
/** لقطة كسلسلة JSON كما تُحفظ على القرص: الحقول المحفوظة فقط، بلا مراجع حية */
const snap = (): Snap => JSON.parse(JSON.stringify((() => { const s = S(); return { projects: s.projects, boqItems: s.boqItems, clientAdvances: s.clientAdvances, clientAdvanceRefunds: s.clientAdvanceRefunds ?? [], projectExtracts: s.projectExtracts, retentionReleases: s.retentionReleases, projectSurveys: s.projectSurveys, projectExtractDrafts: s.projectExtractDrafts, projectCloseouts: s.projectCloseouts, changeOrders: s.changeOrders, journal: s.journal, paymentTerminalTransactions: s.paymentTerminalTransactions, prefs: { theme: 'light' } } })()))
const wrap = (state: object) => JSON.stringify({ state })
const receive = () => S().receiveClientAdvance({ projectId: 1, amountMinor: 11500, treasury: '1101', confirmed: true, taxFact: taxed })
const extract = (recovery: number) => S().addProjectExtract({ projectId: 1, grossMinor: 20000, vatPercent: 15, payment: 'cash', treasury: '1101', description: 'أعمال', advanceRecoveryMinor: recovery })
const refund = (patch: Record<string, unknown> = {}) => S().refundClientAdvance({ advanceId: 1, amountMinor: 5750, treasury: '1101', evidenceReference: 'TRF-9', taxNoticeReference: 'CN-7', reason: 'إنهاء', confirmed: true, ...patch } as never)

it('حفظ لقطة سطح المكتب يقبل استرداد دفعة خاضعة بحصتها الضريبية ويرفع قيد المستخلص للدفتر', () => {
  receive(); const a = snap()
  extract(5750); const b = snap()
  expect(() => guard(a, b)).not.toThrow()
  expect(newJournalEntries(wrap(b), wrap(a))).toHaveLength(1)
  expect(() => guard(b, b)).not.toThrow()
})

it('ويرفض تغيير حصة الضريبة المستردة دون استرداد يفسرها، أو تجاوزها ضريبة الدفعة', () => {
  receive(); const a = snap()
  const tampered = (patch: Record<string, unknown>) => ({ ...a, clientAdvances: [{ ...a.clientAdvances[0], ...patch }] })
  expect(() => guard(a, tampered({ recoveredVatMinor: 750 }))).toThrow(/دون استرداد|تتجاوز/)
  extract(5750); const b = snap()
  expect(() => guard(b, { ...b, clientAdvances: [{ ...b.clientAdvances[0], recoveredVatMinor: 1700 }] })).toThrow(/تتجاوز/)
  expect(() => guard(b, { ...b, clientAdvances: [{ ...b.clientAdvances[0], recoveredVatMinor: 300 }] })).toThrow(/دون استرداد|تتجاوز/)
  // أصل الدفعة الضريبي نفسه لا يتغير
  expect(() => guard(b, { ...b, clientAdvances: [{ ...b.clientAdvances[0], tax: { ...b.clientAdvances[0].tax, vatMinor: 1400 } }] })).toThrow(/أصل دفعة المقدمة/)
  expect(() => guard(b, { ...b, clientAdvances: [{ ...b.clientAdvances[0], amountMinor: 11400 }] })).toThrow(/أصل دفعة المقدمة/)
})

it('ويرفض مردود دفعة بلا مستند رد محفوظ، أو بنقص المردود، أو بإسقاط المستند مع بقاء المردود', () => {
  receive(); const a = snap()
  const claimed = (patch: Record<string, unknown>) => ({ ...a, clientAdvances: [{ ...a.clientAdvances[0], refundedMinor: 5750, refundedVatMinor: 750, ...patch }] })
  expect(() => guard(a, claimed({}))).toThrow(/مستندات رد|لا يطابق/)
  expect(() => guard(a, { ...claimed({}), clientAdvanceRefunds: 'x' })).toThrow(/مستندات رد/)
  refund(); const c = snap()
  expect(() => guard(a, c)).not.toThrow()
  expect(newJournalEntries(wrap(c), wrap(a))).toHaveLength(1)
  expect(() => guard(c, { ...c, clientAdvances: [{ ...c.clientAdvances[0], refundedMinor: 0, refundedVatMinor: 0 }] })).toThrow(/لا ينقص|لا يطابق/)
  expect(() => guard(c, { ...c, clientAdvanceRefunds: [] })).toThrow(/لا يطابق مستندات الرد/)
  expect(() => guard(c, { ...c, clientAdvanceRefunds: [{ ...c.clientAdvanceRefunds[0], vatMinor: 700, netMinor: 5050 }] })).toThrow(/الضريبة|الصافي/)
  // دفعة ومستند رد في لقطة واحدة (قبض ورد بين حفظين)
  useRawDataStore.setState({ ...initial, currentUserId: null, activeBranchId: null, branches: [], customers: [], projects: [], boqItems: [], projectExtracts: [], retentionReleases: [], projectSurveys: [], projectExtractDrafts: [], projectCloseouts: [], clientAdvances: [], clientAdvanceRefunds: [], journal: [], changeOrders: [], paymentTerminals: [], paymentTerminalTransactions: [], treasuries: [{ code: '1101', nameAr: 'الخزينة', kind: 'cash', isDefault: true }] } as never)
  S().addProject({ nameAr: 'مشروع', clientName: '', contractValueMinor: 100000, retentionPercent: 0, startDate: '2026-01-01', notes: '' })
  const empty = snap()
  receive(); refund({ amountMinor: 11500 })
  const both = snap()
  expect(() => guard(empty, both)).not.toThrow()
  expect(() => guard(empty, { ...both, clientAdvanceRefunds: [] })).toThrow(/مستندات رد|لا يطابق/)
})

it('ويرفض مستند رد ضريبة بلا إشعار دائن، أو قيداً لا يطابق الصافي والضريبة، أو مردوداً ضريبياً لدفعة بلا ضريبة', () => {
  receive(); const a = snap()
  refund(); const c = snap()
  expect(() => guard(a, { ...c, clientAdvanceRefunds: [{ ...c.clientAdvanceRefunds[0], taxNoticeReference: null }] })).toThrow(/إشعار دائن/)
  expect(() => guard(a, { ...c, clientAdvanceRefunds: [{ ...c.clientAdvanceRefunds[0], confirmed: false }] })).toThrow(/إقرار/)
  expect(() => guard(a, { ...c, clientAdvanceRefunds: [{ ...c.clientAdvanceRefunds[0], evidenceReference: '' }] })).toThrow(/دليل|سبب|إقرار/)
  const noVatLine = { ...c, journal: c.journal.map((row: any, index: number) => index === c.journal.length - 1 ? { ...row, lines: row.lines.filter((line: any) => line.accountCode !== '2102') } : row) }
  expect(() => guard(a, noVatLine)).toThrow(/لا يطابق الصافي والضريبة/)
  const noEntry = { ...c, journal: c.journal.slice(0, -1) }
  expect(() => guard(a, noEntry)).toThrow(/قيد محاسبي/)
  expect(() => guard(a, { ...c, clientAdvanceRefunds: c.clientAdvanceRefunds.concat({ ...c.clientAdvanceRefunds[0] }) })).toThrow(/مكرر/)
  // دفعة قديمة بلا ضريبة: مردود بلا ضريبة مقبول، وحصة ضريبية مختلقة مرفوضة
  useAppStore.setState({ setup: { ...useAppStore.getState().setup, countryCode: 'EG' }, companySetup: { ...useAppStore.getState().setup, countryCode: 'EG' } })
  useRawDataStore.setState({ clientAdvances: [], clientAdvanceRefunds: [], projectExtracts: [], journal: [] })
  S().receiveClientAdvance({ projectId: 1, amountMinor: 1000, treasury: '1101' })
  const legacy = snap()
  S().refundClientAdvance({ advanceId: S().clientAdvances[0].id, amountMinor: 400, treasury: '1101', evidenceReference: 'TRF-1', reason: 'سبب', confirmed: true })
  const legacyAfter = snap()
  expect(() => guard(legacy, legacyAfter)).not.toThrow()
  expect(() => guard(legacy, { ...legacyAfter, clientAdvances: [{ ...legacyAfter.clientAdvances[0], refundedVatMinor: 1 }] })).toThrow(/تتجاوز/)
})

it('دمج اللقطات: رد الدفعة مع تفضيلات جهاز آخر يُدمج، وردّان متزامنان يُرفضان بدل اختلاق توزيع', () => {
  receive(); const a = snap()
  refund(); const c = snap()
  const merged = JSON.parse(mergeConcurrentSnapshots(wrap(a), wrap(c), wrap({ ...a, prefs: { theme: 'dark' } }))).state
  expect(merged.clientAdvanceRefunds).toHaveLength(1); expect(merged.clientAdvances[0].refundedMinor).toBe(5750); expect(merged.prefs.theme).toBe('dark')
  // الطرف الآخر ردّ مبلغاً آخر من الدفعة نفسها: تعارض يُرفض
  S().refundClientAdvance({ advanceId: 1, amountMinor: 1000, treasury: '1101', evidenceReference: 'TRF-10', taxNoticeReference: 'CN-8', reason: 'سبب', confirmed: true })
  const d = snap()
  expect(() => mergeConcurrentSnapshots(wrap(a), wrap(c), wrap(d))).toThrow(/تعارض/)
})
