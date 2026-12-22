/**
 * IFRS 15/9 — الحسابات والقيود (قرار المالك المُفوَّض د4، الجدول المعتمد 2026-12-10):
 * ──────────────────────────────────────────────────────────────────────────
 * 1115 تكاليف الحصول على العقود (أصل) · 1116 تكاليف الوفاء بالعقود (أصل) — IFRS 15 §91–104
 * 1199 مخصص الخسائر الائتمانية المتوقعة (عكس أصل) · 5121 مصروفها — IFRS 9 §5.5
 * 2119 مخصص خسائر العقود الضعيفة (التزام) · 5122 خسائرها — IFRS 15 §59–65
 *
 * نواة حسابية خالصة: لا تقرأ المخزن ولا تُرحّل؛ المستودع يبني القيود بها ويدقق قبل الكتابة.
 * **لا تُعلن «مطابقة IFRS» إلا بمراجعة مختص محاسبي توقّعها** — هذه قواعد مستمدة من
 * المعيارين وقيد المراجعة.
 */
import { assertBalanced, type JournalLine } from './ledger.ts'
import type { AgingBuckets } from './statements.ts'

export const IFRS_ACCOUNTS = {
  costToObtain: '1115',
  costToFulfil: '1116',
  creditLossProvision: '1199',
  onerousProvision: '2119',
  creditLossExpense: '5121',
  onerousExpense: '5122',
} as const

/** المصروفات التي يجوز رأسمالة سطر منها كتكلفة عقد (عمولات/تكاليف مباعة/مشروعات). */
export const CAPITALIZABLE_EXPENSE_ACCOUNTS: ReadonlySet<string> = new Set(['5101', '5109', '5110', '5113', '5114', '5117'])

/* ─── ① المخصص الائتماني المتوقع (IFRS 9) ─── */

/** نسب مئوية صحيحة 0–100 لكل شريحة عمرية — يدخلها المالك؛ لا افتراضيات تُرحَّل بلا علمه. */
export interface EclRates { current: number; d31_60: number; d61_90: number; over90: number }

export function validateEclRates(rates: unknown): rates is EclRates {
  if (!rates || typeof rates !== 'object' || Array.isArray(rates)) return false
  const r = rates as Record<string, unknown>
  return (['current', 'd31_60', 'd61_90', 'over90'] as const).every((key) => Number.isSafeInteger(r[key]) && (r[key] as number) >= 0 && (r[key] as number) <= 100)
}

/** المطلوب = Σ(رصيد الشريحة × نسبتها) بتقريب بالقرش لكل شريحة. */
export function eclRequiredMinor(buckets: AgingBuckets, rates: EclRates): number {
  const share = (amount: number, percent: number) => Math.round((amount * percent) / 100)
  return share(buckets.currentMinor, rates.current) + share(buckets.d31_60Minor, rates.d31_60) + share(buckets.d61_90Minor, rates.d61_90) + share(buckets.over90Minor, rates.over90)
}

/** التعديل = المطلوب − رصيد المخصص الدائن الحالي؛ موجب = زيادة المصروف، سالب = عكس. */
export function eclAdjustmentMinor(requiredMinor: number, provisionBalanceMinor: number): number {
  if (!Number.isSafeInteger(requiredMinor) || requiredMinor < 0 || !Number.isSafeInteger(provisionBalanceMinor) || provisionBalanceMinor < 0) throw new Error('أرقام المخصص الائتماني غير صالحة — راجع المعاينة')
  return requiredMinor - provisionBalanceMinor
}

export function buildEclAdjustmentLines(adjustmentMinor: number): JournalLine[] {
  if (!Number.isSafeInteger(adjustmentMinor) || adjustmentMinor === 0) throw new Error('لا تعديل للمخصص الائتماني — الرصيد يطابق المطلوب')
  const lines: JournalLine[] = adjustmentMinor > 0
    ? [{ accountCode: IFRS_ACCOUNTS.creditLossExpense, debit: adjustmentMinor, credit: 0, note: 'زيادة المخصص الائتماني المتوقع' }, { accountCode: IFRS_ACCOUNTS.creditLossProvision, debit: 0, credit: adjustmentMinor, note: 'مخصص الخسائر الائتمانية المتوقعة' }]
    : [{ accountCode: IFRS_ACCOUNTS.creditLossProvision, debit: -adjustmentMinor, credit: 0, note: 'عكس فائض المخصص الائتماني' }, { accountCode: IFRS_ACCOUNTS.creditLossExpense, debit: 0, credit: -adjustmentMinor, note: 'تخفيض المصروف الائتماني' }]
  assertBalanced(lines)
  return lines
}

/** دين قائم بتاريخ مستنده بعد تخصيص السداد على الأقدم (FIFO) — نفس منطق أعمار الكشف. */
export interface OpenDebt { date: string; remaining: number }

export function openDebtsFromStatement(rows: readonly { date: string; debitMinor: number; creditMinor: number }[]): OpenDebt[] {
  const debts: OpenDebt[] = []
  let creditPool = 0
  for (const row of rows) {
    if (row.debitMinor > 0) debts.push({ date: row.date, remaining: row.debitMinor })
    if (row.creditMinor > 0) creditPool += row.creditMinor
    for (const debt of debts) {
      if (creditPool <= 0) break
      if (debt.remaining <= 0) continue
      const eat = Math.min(debt.remaining, creditPool)
      debt.remaining -= eat
      creditPool -= eat
    }
  }
  return debts.filter((debt) => debt.remaining > 0)
}

/** الديون الأقدم التي يستهلكها مبلغ التخفيض (FIFO) — أساس نصيب المخصص للتخفيض. */
export function pickOldestDebts(debts: readonly OpenDebt[], amountMinor: number): OpenDebt[] {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error('مبلغ التخفيض غير صالح')
  let left = amountMinor
  const picked: OpenDebt[] = []
  for (const debt of [...debts].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    if (left <= 0) break
    const take = Math.min(debt.remaining, left)
    picked.push({ date: debt.date, remaining: take })
    left -= take
  }
  if (left > 0) throw new Error('مبلغ التخفيض يتجاوز الديون القائمة للعميل')
  return picked
}

/** عمر دين بأيام حتى تاريخ (الافتتاحي 0000-00-00 أقدم من كل شيء). */
export function debtAgeDays(date: string, asOf: string): number {
  if (date === '0000-00-00') return 999
  return Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(date.slice(0, 10))) / 86400000))
}

/** نصيب المخصص لديون تُخفَّض = Σ(كل دين × نسبة شريحته) بحدود رصيد المخصص القائم. */
export function eclShareForDebts(debts: readonly OpenDebt[], asOf: string, rates: EclRates, provisionBalanceMinor: number): number {
  if (!validateEclRates(rates)) throw new Error('نسب المخصص الائتماني غير محددة بعد — أدخلها أولاً')
  let share = 0
  for (const debt of debts) {
    const age = debtAgeDays(debt.date, asOf)
    const percent = age <= 30 ? rates.current : age <= 60 ? rates.d31_60 : age <= 90 ? rates.d61_90 : rates.over90
    share += Math.round((debt.remaining * percent) / 100)
  }
  return Math.min(share, Math.max(0, provisionBalanceMinor))
}

/** حساب ضريبة المخرج إن وُجدت في مبلغ التخفيض بسعر النشاط — تلميح للمحاسب فقط، لا يُرحَّل إلا ما في الإشعار الدائن. */
export function expectedOutputVatMinor(grossMinor: number, vatPercent: number): number {
  if (!Number.isSafeInteger(grossMinor) || grossMinor <= 0 || !Number.isFinite(vatPercent) || vatPercent <= 0) return 0
  return Math.round((grossMinor * vatPercent) / (100 + vatPercent))
}

/**
 * قيد تخفيض دين معدوم: 1199 مدينًا بنصيب المخصص · الباقي 5121 مدينًا · 1104 دائنًا بالإجمالي.
 * ومع إشعار دائن ضريبي (مرجعه إلزامي في المستند) تُخفَّض ضريبة المخرج التي سُجّلت على الذمة:
 * 2102 مدينًا بضريبة الإشعار كما وردت فيه — فالخسارة الفعلية = الإجمالي − الضريبة، والمخصص
 * يُستعمل بحدود هذه الخسارة الصافية (فائضه يُعكسه تعديل المخصص التالي). لا تُفترض نسبة ضريبة.
 */
export function buildBadDebtWriteOffLines(args: { amountMinor: number; provisionShareMinor: number; outputVatReversedMinor?: number }): JournalLine[] {
  const { amountMinor, provisionShareMinor } = args
  const outputVatReversedMinor = args.outputVatReversedMinor ?? 0
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !Number.isSafeInteger(provisionShareMinor) || provisionShareMinor < 0 || provisionShareMinor > amountMinor) throw new Error('قيد تخفيض الدين غير صالح: مبلغ موجب ونصيب مخصص بين صفر والمبلغ')
  if (!Number.isSafeInteger(outputVatReversedMinor) || outputVatReversedMinor < 0 || outputVatReversedMinor >= amountMinor) throw new Error('ضريبة الإشعار الدائن مبلغ صحيح موجب أقل من مبلغ التخفيض')
  const provisionUsedMinor = Math.min(provisionShareMinor, amountMinor - outputVatReversedMinor)
  const lossRemainderMinor = amountMinor - outputVatReversedMinor - provisionUsedMinor
  const lines: JournalLine[] = [
    ...(provisionUsedMinor ? [{ accountCode: IFRS_ACCOUNTS.creditLossProvision, debit: provisionUsedMinor, credit: 0, note: 'استعمال المخصص الائتماني' }] : []),
    ...(outputVatReversedMinor ? [{ accountCode: OUTPUT_VAT_ACCOUNT, debit: outputVatReversedMinor, credit: 0, note: 'إشعار دائن ضريبي — تخفيض ضريبة المخرج للدين المعدوم' }] : []),
    ...(lossRemainderMinor ? [{ accountCode: IFRS_ACCOUNTS.creditLossExpense, debit: lossRemainderMinor, credit: 0, note: 'الجزء غير المغطى بالمخصص' }] : []),
    { accountCode: '1104', debit: 0, credit: amountMinor, note: 'تخفيض دين معدوم' },
  ]
  assertBalanced(lines)
  return lines
}

/* ─── ② خسارة العقد الضعيف (IFRS 15 §59–65) ─── */

export interface OnerousPositionInput {
  /** الإيراد المتوقع من العقد (الفعلي بأوامر التغيير − الإشعارات الدائنة). */
  expectedRevenueMinor: number
  /** التكلفة الإجمالية المتوقعة = التكاليف المرحَّلة + تقدير تكلفة الإكمال. */
  expectedCostMinor: number
  /** رصيد مخصص العقد القائم (دائن). */
  provisionMinor: number
}

export function onerousPosition(input: OnerousPositionInput): { lossMinor: number; movementMinor: number } {
  const { expectedRevenueMinor, expectedCostMinor, provisionMinor } = input
  if (!Number.isSafeInteger(expectedRevenueMinor) || !Number.isSafeInteger(expectedCostMinor) || expectedCostMinor < 0 || !Number.isSafeInteger(provisionMinor) || provisionMinor < 0) throw new Error('أرقام العقد الضعيف غير صالحة — راجع التقدير')
  const lossMinor = Math.max(0, expectedCostMinor - expectedRevenueMinor)
  return { lossMinor, movementMinor: lossMinor - provisionMinor }
}

export function buildOnerousProvisionLines(movementMinor: number, projectLabel: string): JournalLine[] {
  if (!Number.isSafeInteger(movementMinor) || movementMinor === 0) throw new Error('لا تغيير في مخصص العقد الضعيف — الخسارة تطابق المخصص القائم')
  const label = projectLabel.trim()
  const lines: JournalLine[] = movementMinor > 0
    ? [{ accountCode: IFRS_ACCOUNTS.onerousExpense, debit: movementMinor, credit: 0, note: `خسارة عقد ضعيف — ${label}` }, { accountCode: IFRS_ACCOUNTS.onerousProvision, debit: 0, credit: movementMinor, note: `مخصص خسائر العقود الضعيفة — ${label}` }]
    : [{ accountCode: IFRS_ACCOUNTS.onerousProvision, debit: -movementMinor, credit: 0, note: `تخفيض مخصص عقد ضعيف — ${label}` }, { accountCode: IFRS_ACCOUNTS.onerousExpense, debit: 0, credit: -movementMinor, note: `عكس خسارة عقد ضعيف — ${label}` }]
  assertBalanced(lines)
  return lines
}

/* ─── ③ تكاليف الحصول/الوفاء (IFRS 15 §91–104) ─── */

export type ContractCostKind = 'obtain' | 'fulfil'
export type AmortizationMethod = 'straight_line' | 'revenue'

export function contractCostAccount(kind: ContractCostKind): string {
  return kind === 'obtain' ? IFRS_ACCOUNTS.costToObtain : IFRS_ACCOUNTS.costToFulfil
}

/** إعادة تصنيف مصروف مرحَّل إلى أصل: الأصل مدينًا · المصروف الأصلي دائنًا — بلا أثر على الربح. */
export function buildContractCostCapitalizationLines(args: { kind: ContractCostKind; amountMinor: number; expenseAccountCode: string }): JournalLine[] {
  const { kind, amountMinor, expenseAccountCode } = args
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error('مبلغ تكلفة العقد غير صالح')
  if (!CAPITALIZABLE_EXPENSE_ACCOUNTS.has(expenseAccountCode)) throw new Error('الحساب ليس من المصروفات القابلة للرأسمالة')
  const lines: JournalLine[] = [
    { accountCode: contractCostAccount(kind), debit: amountMinor, credit: 0, note: kind === 'obtain' ? 'تكلفة الحصول على عقد مُرأمَلة' : 'تكلفة الوفاء بعقد مُرأمَلة' },
    { accountCode: expenseAccountCode, debit: 0, credit: amountMinor, note: 'إعادة تصنيف مصروف إلى تكلفة عقد' },
  ]
  assertBalanced(lines)
  return lines
}

export function daysInclusive(from: string, to: string): number {
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1
  if (!Number.isFinite(days) || days < 1) throw new Error('مدة العقد غير صالحة — النهاية تسبق البداية')
  return days
}

/** خط مستقيم: المستحق التراكمي حتى asOf = round(المبلغ × الأيام المنقضية ÷ مدة العقد) بحدود المبلغ. */
export function straightLineDueMinor(args: { amountMinor: number; startDate: string; endDate: string; asOf: string }): number {
  const { amountMinor, startDate, endDate, asOf } = args
  const total = daysInclusive(startDate, endDate)
  if (asOf < startDate) return 0
  if (amountMinor <= 0) return 0
  const elapsed = Math.min(total, daysInclusive(startDate, asOf > endDate ? endDate : asOf))
  return Math.min(amountMinor, Math.round((amountMinor * elapsed) / total))
}

/** بنسبة الإيراد المعترف به: المستحق التراكمي = round(المبلغ × المعترف به ÷ إيراد العقد) بحدود المبلغ. */
export function revenueBasedDueMinor(args: { amountMinor: number; recognizedRevenueMinor: number; contractRevenueMinor: number }): number {
  const { amountMinor, recognizedRevenueMinor, contractRevenueMinor } = args
  if (!Number.isSafeInteger(contractRevenueMinor) || contractRevenueMinor <= 0 || !Number.isSafeInteger(recognizedRevenueMinor) || recognizedRevenueMinor < 0) throw new Error('أساس إيراد العقد غير صالح')
  if (amountMinor <= 0) return 0
  return Math.min(amountMinor, Math.round((amountMinor * Math.min(contractRevenueMinor, recognizedRevenueMinor)) / contractRevenueMinor))
}

/** طفو هذا الأصل حتى تاريخه = المستحق التراكمي − المطفأ سلفًا − المكتوب سلفًا. */
export function amortizationDueMinor(cumulativeDueMinor: number, asset: { amountMinor: number; amortizedMinor: number; writtenOffMinor: number }): number {
  const remaining = asset.amountMinor - asset.amortizedMinor - asset.writtenOffMinor
  return Math.max(0, Math.min(remaining, cumulativeDueMinor - asset.amortizedMinor))
}

export function buildContractCostAmortizationLines(args: { kind: ContractCostKind; amountMinor: number; expenseAccountCode: string }): JournalLine[] {
  const { kind, amountMinor, expenseAccountCode } = args
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error('مبلغ الطفو غير صالح')
  const lines: JournalLine[] = [
    { accountCode: expenseAccountCode, debit: amountMinor, credit: 0, note: 'طفو تكلفة عقد إلى المصروف الأصلي' },
    { accountCode: contractCostAccount(kind), debit: 0, credit: amountMinor, note: 'استهلاك تكاليف العقود' },
  ]
  assertBalanced(lines)
  return lines
}

/** إعدام أصل تكلفة عقد خاسر (العقد صار ضعيفًا فلا يُسترجع): 5122 مدينًا · الأصل دائنًا. */
export function buildContractCostWriteOffLines(args: { kind: ContractCostKind; amountMinor: number }): JournalLine[] {
  const { kind, amountMinor } = args
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error('مبلغ الإعدام غير صالح')
  const lines: JournalLine[] = [
    { accountCode: IFRS_ACCOUNTS.onerousExpense, debit: amountMinor, credit: 0, note: 'إعدام تكلفة عقد لا تُسترجع — عقد ضعيف' },
    { accountCode: contractCostAccount(kind), debit: 0, credit: amountMinor, note: 'تكلفة عقد مُعدَمة' },
  ]
  assertBalanced(lines)
  return lines
}

/* ─── السجلات (تُحفظ في المخزن؛ الحقول الموثِّقة مشتركة مع المستندات المالية الأخرى) ─── */

export interface ApprovalFields { approvedBy: string; requestedBy: string; createdAt: string }

/** حركة مخصص ائتماني واحدة: لقطة المصفوفة والشرائح والمطلوب والقائم والتعديل وقیده. */
export interface EclAdjustment extends ApprovalFields {
  id: number
  number: string // ECL-0001
  date: string
  asOf: string
  rates: EclRates
  buckets: AgingBuckets
  requiredMinor: number
  previousMinor: number
  adjustmentMinor: number
  journalEntryId: number
  note: string
}

/** تخفيض دين معدوم لعميل: نصيب المخصص والباقي مصروف، وتخصيص FIFO على مستندات العميل. */
/** ضريبة القيمة المضافة المستحقة (المخرج) — تُخفَّض بإشعار دائن ضريبي عند تخفيض الدين المعدوم. */
export const OUTPUT_VAT_ACCOUNT = '2102'

export interface BadDebtWriteOff extends ApprovalFields {
  id: number
  number: string // BDW-0001
  customerId: number
  date: string
  amountMinor: number
  provisionShareMinor: number
  expenseMinor: number
  reason: string
  evidenceReference: string
  /** ضريبة المخرج المُخفَّضة بإشعار دائن ضريبي (اختياري) — مرجع الإشعار إلزامي معها ولا تُفترض نسبة. */
  outputVatReversedMinor?: number
  taxCreditNoteReference?: string
  /** المستندات التي استُهلكت (نفس مفتاح docKey في دفتر التحصيل) حتى تبقى الفواتير المفتوحة مطابقة للكشف. */
  allocations: { docKey: string; appliedMinor: number }[]
  journalEntryId: number
}

/** أصل تكلفة عقد مُرأمَل من سطر مصروف مرحَّل، بطريقةطفو وتاريخيها وحركاتها. */
export interface ContractCostAsset extends ApprovalFields {
  id: number
  number: string // CCA-0001
  kind: ContractCostKind
  projectId: number | null
  date: string
  sourceEntryId: number
  expenseAccountCode: string
  amountMinor: number
  amortization: AmortizationMethod
  startDate: string
  endDate: string | null // خط مستقيم
  amortizedMinor: number
  writtenOffMinor: number
  journalEntryId: number
  /** reversed: أُلغيت رأسمالته بعكس قيده (قبل أي طفو/إعدام) — لا يُحتسب أصلًا ولا يُطفأ. */
  status: 'active' | 'fully_amortized' | 'written_off' | 'reversed'
  notes: string
  amortizations: { id: number; date: string; amountMinor: number; journalEntryId: number; basis: string }[]
  /** تخفيضات/إعدامات القيمة الدفترية (5122) — يدوية للأصل بلا مشروع، أو ضمن خسارة العقد الضعيف. */
  writeOffs: { id: number; date: string; amountMinor: number; journalEntryId: number; reason: string }[]
}

/** تقدير تكلفة إكمال لمشروع وما نتج عنه من خسارة/حركة مخصص — كل تقدير موثق بلقطة أرقامه. */
export interface OnerousEstimate extends ApprovalFields {
  id: number
  projectId: number
  date: string
  completionCostMinor: number
  costsIncurredMinor: number
  expectedRevenueMinor: number
  expectedCostMinor: number
  lossMinor: number
  /** ما خُفِّض من أصول تكلفة العقد أولًا (IFRS 15 §65) وقيدة — قبل المخصص. */
  contractCostWrittenOffMinor: number
  contractCostWriteOffEntryIds: number[]
  previousProvisionMinor: number
  movementMinor: number
  journalEntryId: number | null
  note: string
  evidenceReference: string
}
