/**
 * السنوات المالية — ShopSys
 * (طلب المالك): التسجيل الجديد يبدأ بتأكيد فتح سنة مالية —
 * السنة الحالية أو سنة سابقة (لمن يحتاج تسجيل عمليات قديمة)، بتحديد البداية والنهاية.
 */

import type { JournalEntry } from './ledger.ts'
import { economicSourceResolver } from './journalSource.ts'

export interface FiscalYear {
  id: number
  /** معرف الفرع المالك للفترة. undefined = سنة تاريخية قديمة لم تُربط بعد بفرع. */
  branchId?: number
  nameAr: string // «2026» أو «2025-2026»
  startDate: string // ISO yyyy-mm-dd
  endDate: string
  status: 'open' | 'closed'
}

/** الفترات التي تخص فرعاً بعينه. لا نُظهر السنوات القديمة غير المنسوبة إلا قبل إنشاء الفروع أو للفرع الرئيسي. */
export function fiscalYearsForBranch(years: readonly FiscalYear[], branchId: number | null, isMain = false): FiscalYear[] {
  if (branchId == null) return years.filter((year) => year.branchId == null)
  return years.filter((year) => year.branchId === branchId || (isMain && year.branchId == null))
}

/** Legacy periods without branchId belong to the main branch, never to every branch. */
export function bindLegacyFiscalYearsToMain(years: readonly FiscalYear[], mainBranchId: number): FiscalYear[] {
  return years.map((year) => year.branchId == null ? { ...year, branchId: mainBranchId } : year)
}

/** اقتراح سنة ميلادية كاملة */
export function suggestFiscalYear(year: number): Omit<FiscalYear, 'id' | 'status'> {
  return { nameAr: String(year), startDate: `${year}-01-01`, endDate: `${year}-12-31` }
}

export function isValidFiscalDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= monthDays[month - 1]
}

function fiscalDayOrdinal(value: string): number {
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const priorYear = year - 1
  const leapDaysBefore = Math.floor(priorYear / 4) - Math.floor(priorYear / 100) + Math.floor(priorYear / 400)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return priorYear * 365 + leapDaysBefore + monthDays.slice(0, month - 1).reduce((sum, days) => sum + days, 0) + day
}

export function validateFiscalYear(fy: { nameAr: string; startDate: string; endDate: string }, existing: FiscalYear[]): string[] {
  const errors: string[] = []
  if (!fy.nameAr.trim()) errors.push('اسم السنة المالية مطلوب')
  if (!fy.startDate || !fy.endDate) {
    errors.push('تاريخا البداية والنهاية مطلوبان')
    return errors
  }
  if (!isValidFiscalDate(fy.startDate)) errors.push('تاريخ بداية السنة غير صالح — استخدم تاريخاً صحيحاً بصيغة YYYY-MM-DD')
  if (!isValidFiscalDate(fy.endDate)) errors.push('تاريخ نهاية السنة غير صالح — استخدم تاريخاً صحيحاً بصيغة YYYY-MM-DD')
  // لا تُجرَ حسابات المدة أو التداخل على مدخلات غير تقويمية.
  if (errors.some((error) => error.includes('تاريخ ') && error.includes('غير صالح'))) return errors

  if (fy.endDate <= fy.startDate) errors.push('نهاية السنة يجب أن تكون بعد بدايتها')
  const days = fiscalDayOrdinal(fy.endDate) - fiscalDayOrdinal(fy.startDate)
  if (days > 400) errors.push('السنة المالية لا تتجاوز ~13 شهراً')
  if (days < 27) errors.push('السنة المالية قصيرة جداً (أقل من شهر)')
  // تداخل مع سنوات موجودة
  for (const ex of existing) {
    if (fy.startDate <= ex.endDate && fy.endDate >= ex.startDate) {
      errors.push(`تتداخل مع السنة «${ex.nameAr}» (${ex.startDate} → ${ex.endDate})`)
    }
  }
  // (طلب المالك): سنة مالية واحدة مفتوحة فقط — لا تُفتح جديدة قبل إقفال المفتوحة
  const open = existing.find((y) => y.status === 'open')
  if (open) errors.push(`السنة «${open.nameAr}» ما زالت مفتوحة — أقفلها أولاً (سنة مالية واحدة مفتوحة فقط)`)
  return errors
}

/** هل التاريخ داخل سنة مالية مفتوحة؟ (كل قيد يجب أن يقع في سنة مفتوحة) */
export function dateInOpenYear(date: string, years: FiscalYear[]): FiscalYear | null {
  return years.find((y) => y.status === 'open' && date >= y.startDate && date <= y.endDate) ?? null
}

/** هل التاريخ داخل سنة مالية مقفلة؟ — يمنع التسجيل بأثر رجعي في فترة مقفلة (نمط Closing Date العالمي) */
export function dateInClosedYear(date: string, years: readonly FiscalYear[]): FiscalYear | null {
  return years.find((y) => y.status === 'closed' && date >= y.startDate && date <= y.endDate) ?? null
}

/**
 * Reconcile the fiscal-year flag against persisted closing/reversal journal entries
 * after hydration. It returns state repairs only; it never creates accounting entries.
 */
/** القيد والعكس دليل استعادة، لا مجرد علامة قابلة للنسخ أو التلف. */
export function isFiscalCloseArtifactValid(entry: JournalEntry, year: FiscalYear, branchId: number | undefined, mainBranchId?: number): boolean {
  const actualBranch = entry.branchId ?? mainBranchId
  if (entry.sourceType !== 'year_closing' || entry.sourceId !== year.id || entry.date !== year.endDate || actualBranch !== branchId || !Number.isSafeInteger(entry.id) || entry.id <= 0 || !Array.isArray(entry.lines) || entry.lines.length < 2) return false
  let debit = 0, credit = 0
  for (const line of entry.lines) {
    if (!line || typeof line.accountCode !== 'string' || !line.accountCode || !Number.isSafeInteger(line.debit) || !Number.isSafeInteger(line.credit) || line.debit < 0 || line.credit < 0 || (line.debit > 0) === (line.credit > 0)) return false
    debit += line.debit; credit += line.credit
  }
  return Number.isSafeInteger(debit) && Number.isSafeInteger(credit) && debit > 0 && debit === credit
}

// أي قيد يدّعي عكس الإقفال، حتى لو أغفل أحد الرابطين، يجعل الأصل غير آمن
// للاستعادة حتى يتطابق الرابطان ويثبت عدم وجود عاكس آخر.
export function fiscalCloseReversalClaims(journal: readonly JournalEntry[], closing: JournalEntry): JournalEntry[] {
  return journal.filter(row => row && (row.reversesEntryId === closing.id || (row.sourceType === 'reversal' && row.sourceId === closing.id)))
}

export function isFiscalCloseReversalValid(journal: readonly JournalEntry[], closing: JournalEntry, mainBranchId?: number): boolean {
  if (closing.reversedByEntryId == null || closing.reversesEntryId != null || !Array.isArray(closing.lines)) return false
  const rows = journal.filter(row => row && row.id === closing.reversedByEntryId)
  const claims = fiscalCloseReversalClaims(journal, closing)
  if (rows.length !== 1 || claims.length !== 1 || rows[0] !== claims[0]) return false
  const reversed = rows[0]
  if (journal.indexOf(reversed) <= journal.indexOf(closing) || journal.indexOf(closing) < 0) return false
  return reversed.sourceType === 'reversal' && reversed.sourceId === closing.id && reversed.reversesEntryId === closing.id && reversed.reversedByEntryId == null && reversed.date === closing.date && (reversed.branchId ?? mainBranchId) === (closing.branchId ?? mainBranchId) && Array.isArray(reversed.lines) && reversed.lines.length === closing.lines.length && reversed.lines.every((line, index) => {
    const original = closing.lines[index]
    return !!line && !!original && line.accountCode === original.accountCode && line.debit === original.credit && line.credit === original.debit
      && (line.costCenterId ?? null) === (original.costCenterId ?? null)
      && (line.partyKind ?? null) === (original.partyKind ?? null)
      && (line.partyId ?? null) === (original.partyId ?? null)
      && (line.relatedBranchId ?? null) === (original.relatedBranchId ?? null)
  })
}

/**
 * تسلسل اليومية المحفوظ دليل محافظ لا توقيع زمني: أي حركة لاحقة لقيد
 * إقفال نشط داخل الفترة نفسها تعني أن أساس الإقفال قد تغير. لا نخمن
 * ترتيب التزامن ولا نصلح الحالة آلياً. تاريخ تالف لنفس الفرع مبهم أيضاً.
 */
export function hasActivityAfterFiscalClose(
  journal: readonly JournalEntry[], year: FiscalYear, closing: JournalEntry, mainBranchId?: number,
): boolean {
  const index = journal.indexOf(closing)
  if (index < 0) return true
  const branchId = year.branchId ?? mainBranchId
  return journal.slice(index + 1).some(entry => {
    if (!entry || typeof entry !== 'object') return true
    if ((entry.branchId ?? mainBranchId) !== branchId) return false
    const date = typeof entry.date === 'string' ? entry.date.slice(0, 10) : ''
    if (!isValidFiscalDate(date)) return true
    return date >= year.startDate && date <= year.endDate
  })
}

/**
 * يراجع أساس قيد إقفال تاريخي مقابل بادئة الدفتر في وقت القيد، لا مجرد
 * توازنه. مقارنته تحفظية ولا تثبت اكتمال البيانات أو صحة مصدرها؛ لا نختلق
 * قيوداً مفقودة ولا نصلح تاريخاً مستورداً مخالفاً آلياً.
 */
export function isFiscalCloseBasisValid(journal: readonly JournalEntry[], year: FiscalYear, closing: JournalEntry, mainBranchId?: number): boolean {
  if (!Array.isArray(journal) || !year || typeof year.nameAr !== 'string' || typeof year.startDate !== 'string' || typeof year.endDate !== 'string' || validateFiscalYear(year, []).length) return false
  const index = journal.indexOf(closing)
  if (index < 0 || !isFiscalCloseArtifactValid(closing, year, year.branchId ?? mainBranchId, mainBranchId)) return false
  const branchId = year.branchId ?? mainBranchId
  const prefix: JournalEntry[] = []
  const ids = new Set<number>()
  let totalDebit = 0, totalCredit = 0
  for (const entry of journal.slice(0, index)) {
    if (!entry || typeof entry !== 'object' || (entry.branchId != null && (!Number.isSafeInteger(entry.branchId) || entry.branchId <= 0))) return false
    // عند عدم وجود فروع أو إسناد للفترة، الإقفال القديم استعمل كامل الدفتر.
    if (branchId != null && (entry.branchId ?? mainBranchId) !== branchId) continue
    if (typeof entry.date !== 'string' || !isValidFiscalDate(entry.date)) return false
    if (entry.date < year.startDate || entry.date > year.endDate) continue
    if (entry.sourceType === 'year_closing' && entry.sourceId !== year.id) return false
    if (!Number.isSafeInteger(entry.id) || entry.id <= 0 || ids.has(entry.id) || !Array.isArray(entry.lines) || (entry.memoOnly != null && typeof entry.memoOnly !== 'boolean')) return false
    ids.add(entry.id)
    if (entry.memoOnly === true && entry.lines.length === 0) { prefix.push(entry); continue }
    if (entry.memoOnly || entry.lines.length < 2) return false
    let debit = 0, credit = 0
    for (const line of entry.lines) {
      if (!line || typeof line.accountCode !== 'string' || !line.accountCode || !Number.isSafeInteger(line.debit) || !Number.isSafeInteger(line.credit) || line.debit < 0 || line.credit < 0 || (line.debit > 0 && line.credit > 0)) return false
      debit += line.debit; credit += line.credit
    }
    if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit) || debit <= 0 || debit !== credit) return false
    totalDebit += debit; totalCredit += credit
    if (!Number.isSafeInteger(totalDebit) || !Number.isSafeInteger(totalCredit)) return false
    prefix.push(entry)
  }
  if (ids.has(closing.id)) return false
  try {
    const mechanism = closingMechanismIds(prefix)
    const expected = buildYearClosingLines(prefix.filter(entry => !mechanism.has(entry.id)), year).lines
    if (!expected.length) return false
    const amounts = (lines: readonly { accountCode: string; debit: number; credit: number }[]) => {
      const map = new Map<string, { debit: number; credit: number }>()
      for (const line of lines) {
        const current = map.get(line.accountCode) ?? { debit: 0, credit: 0 }
        current.debit += line.debit; current.credit += line.credit
        if (!Number.isSafeInteger(current.debit) || !Number.isSafeInteger(current.credit)) throw new Error('unsafe')
        map.set(line.accountCode, current)
      }
      return map
    }
    const wanted = amounts(expected), actual = amounts(closing.lines)
    return wanted.size === actual.size && [...wanted].every(([code, line]) => actual.get(code)?.debit === line.debit && actual.get(code)?.credit === line.credit)
  } catch { return false }
}

// يجب أن يكون عكس الإقفال هو الحدث التالي في الفترة قبل السماح باستعادته.
export function isFiscalCloseReversalSequenceValid(journal: readonly JournalEntry[], year: FiscalYear, closing: JournalEntry, mainBranchId?: number): boolean {
  if (!isFiscalCloseReversalValid(journal, closing, mainBranchId)) return false
  const reversalIndex = journal.findIndex(entry => entry && entry.id === closing.reversedByEntryId)
  return !hasActivityAfterFiscalClose(journal.slice(0, reversalIndex), year, closing, mainBranchId)
}

export function fiscalCloseStateRepairs(
  years: readonly FiscalYear[],
  journal: readonly JournalEntry[],
  mainBranchId?: number,
): { closeIds: number[]; reopenIds: number[] } {
  const closeIds: number[] = []
  const reopenIds: number[] = []
  if (!Array.isArray(years) || !Array.isArray(journal) || years.some(row => !row || typeof row !== 'object') || journal.some(row => !row || typeof row !== 'object')) return { closeIds, reopenIds }
  for (const year of years) {
    if (years.filter(row => row.id === year.id).length !== 1 || typeof year.nameAr !== 'string' || validateFiscalYear(year, []).length > 0 || (year.status !== 'closed' && year.status !== 'open')) continue
    const entries = journal.filter(entry => entry.sourceType === 'year_closing' && entry.sourceId === year.id)
    const branchId = year.branchId ?? mainBranchId
    if (!entries.length || entries.some(entry => !isFiscalCloseArtifactValid(entry, year, branchId, mainBranchId) || !isFiscalCloseBasisValid(journal, year, entry, mainBranchId) || entry.reversesEntryId != null || journal.filter(row => row.id === entry.id).length !== 1 || (entry.reversedByEntryId != null ? !isFiscalCloseReversalSequenceValid(journal, year, entry, mainBranchId) : fiscalCloseReversalClaims(journal, entry).length > 0))) continue
    const active = entries.filter(entry => entry.reversedByEntryId == null)
    if (active.length > 1 || (active.length === 1 && hasActivityAfterFiscalClose(journal, year, active[0], mainBranchId))) continue
    const peers = years.filter(row => row.id !== year.id && (row.branchId ?? mainBranchId) === branchId)
    if (peers.some(row => typeof row.startDate !== 'string' || typeof row.endDate !== 'string' || validateFiscalYear(row, []).length > 0 || (row.status !== 'open' && row.status !== 'closed') || (year.startDate <= row.endDate && year.endDate >= row.startDate))) continue
    if (active.length === 1 && year.status === 'open' && !peers.some(row => row.status === 'open' && row.endDate < year.startDate)) closeIds.push(year.id)
    else if (active.length === 0 && year.status === 'closed' && !peers.some(row => row.status === 'closed' && row.startDate > year.endDate)) {
      const last = entries.at(-1)!
      const reversal = journal.find(row => row.id === last.reversedByEntryId)
      if (reversal && !hasActivityAfterFiscalClose(journal, year, reversal, mainBranchId)) reopenIds.push(year.id)
    }
  }
  return { closeIds, reopenIds }
}

/* ─── إقفال السنة المالية (مراجعة البرامج العالمية: QuickBooks/Xero/SAP) ───
 * المنهجية القياسية Closing Entries:
 * ① كل حسابات الإيرادات (4xxx) تُصفَّر بقيد مدين بأرصدتها الدائنة.
 * ② كل حسابات المصروفات (5xxx) تُصفَّر بقيد دائن بأرصدتها المدينة.
 * ③ الفرق (صافي الربح/الخسارة) يُرحَّل إلى «أرباح مرحّلة» 3102.
 * ④ الميزانية (أصول/التزامات/حقوق ملكية) لا تُقفل — أرصدتها تنتقل تلقائياً
 *    لأن المركز المالي تراكمي من أول قيد (لا حاجة لقيود افتتاحية).
 * ⑤ بعد الإقفال تُقفل الفترة: لا قيود بأثر رجعي داخلها (dateInClosedYear).
 */

export interface ClosingLine { accountCode: string; debit: number; credit: number; note: string }

/**
 * معرفات «آلية الإقفال» كاملة: قيود الإقفال نفسها + القيود العاكسة لها (إعادة فتح).
 * قوائم الدخل وملخصات الأداء تستثنيها جميعاً — وإلا تضاعفت الأرقام بعد
 * (إقفال → إعادة فتح → إقفال جديد): العاكس يعكس تصفيراً مستثنى أصلاً
 * فيحسب مرة ثانية. مرجع عالمي: قيود إقفال الكتب آلية عرض لا أداء اقتصادياً.
 */
export function closingMechanismIds(
  journal: readonly { id: number; sourceType?: string; reversesEntryId?: number | null }[],
): Set<number> {
  const closing = new Set(journal.filter(e => e.sourceType === 'year_closing').map(e => e.id))
  const children = new Map<number, number[]>()
  for (const entry of journal) {
    // لا يكفي وجود رابط خام لاستبعاد حركة اقتصادية ليست من نوع العكس.
    if (entry.sourceType !== 'reversal' || entry.reversesEntryId == null) continue
    const list = children.get(entry.reversesEntryId) ?? []
    list.push(entry.id)
    children.set(entry.reversesEntryId, list)
  }
  // ترتيب سجل مستورد قد يختلف عن ترتيب الروابط. تتبع السلسلة حتى الثبات
  // دون الاعتماد على ترتيب المصفوفة، وبـ Set لتجنب الدوران في البيانات التالفة.
  const pending = [...closing]
  for (let index = 0; index < pending.length; index++) {
    for (const child of children.get(pending[index]) ?? []) {
      if (!closing.has(child)) { closing.add(child); pending.push(child) }
    }
  }
  return closing
}

export interface YearClosingResult {
  lines: ClosingLine[]
  totalRevenueMinor: number
  totalExpenseMinor: number
  netProfitMinor: number // موجب = ربح يُرحَّل دائناً في 3102
}

/**
 * بناء قيد إقفال السنة من دفتر اليومية: يجمع صافي كل حساب إيراد/مصروف
 * داخل الفترة ويولّد الأسطر المُصفِّرة + سطر الأرباح المرحلة 3102.
 * ملاحظة (مراجعة §75): قيود الإقفال السابقة لا تصل إلى هنا أصلاً لأن الفترات
 * لا تتداخل — ومع ذلك يمررها المستدعي مُصفّاة (sourceType !== 'year_closing')
 * احتياطاً، والقيود العاكسة لأي قيد تدخل بطبيعتها بمجاميعها الصافية.
 */
export function buildYearClosingLines(
  journal: readonly { date: string; lines: readonly { accountCode: string; debit: number; credit: number }[] }[],
  fy: { startDate: string; endDate: string; nameAr: string },
): YearClosingResult {
  // صافي حركة كل حساب 4xxx/5xxx داخل السنة
  const nets = new Map<string, { d: number; c: number }>()
  for (const e of journal) {
    if (e.date < fy.startDate || e.date > fy.endDate) continue
    for (const l of e.lines) {
      const root = l.accountCode[0]
      if (root !== '4' && root !== '5') continue
      const cur = nets.get(l.accountCode) ?? { d: 0, c: 0 }
      cur.d += l.debit
      cur.c += l.credit
      nets.set(l.accountCode, cur)
    }
  }
  const lines: ClosingLine[] = []
  let totalRevenueMinor = 0
  let totalExpenseMinor = 0
  for (const [code, v] of [...nets.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (code.startsWith('4')) {
      const bal = v.c - v.d // رصيد الإيراد الدائن
      if (bal > 0) lines.push({ accountCode: code, debit: bal, credit: 0, note: `إقفال إيراد سنة ${fy.nameAr}` })
      else if (bal < 0) lines.push({ accountCode: code, debit: 0, credit: -bal, note: `إقفال إيراد (رصيد عكسي) سنة ${fy.nameAr}` })
      totalRevenueMinor += bal
    } else {
      const bal = v.d - v.c // رصيد المصروف المدين
      if (bal > 0) lines.push({ accountCode: code, debit: 0, credit: bal, note: `إقفال مصروف سنة ${fy.nameAr}` })
      else if (bal < 0) lines.push({ accountCode: code, debit: -bal, credit: 0, note: `إقفال مصروف (رصيد عكسي) سنة ${fy.nameAr}` })
      totalExpenseMinor += bal
    }
  }
  const netProfitMinor = totalRevenueMinor - totalExpenseMinor
  if (netProfitMinor > 0) lines.push({ accountCode: '3102', debit: 0, credit: netProfitMinor, note: `صافي ربح سنة ${fy.nameAr} → أرباح مرحّلة` })
  else if (netProfitMinor < 0) lines.push({ accountCode: '3102', debit: -netProfitMinor, credit: 0, note: `صافي خسارة سنة ${fy.nameAr} → أرباح مرحّلة` })
  // توازن بنيوي إلزامي
  const d = lines.reduce((a, l) => a + l.debit, 0)
  const c = lines.reduce((a, l) => a + l.credit, 0)
  if (d !== c) throw new Error(`قيد الإقفال غير متوازن (${d} ≠ ${c}) — عيب داخلي`)
  return { lines, totalRevenueMinor, totalExpenseMinor, netProfitMinor }
}

/* ─── تقرير السنة المالية (طلب المالك) ───
 * سنة مفتوحة: رصيد كل حساب أول السنة (تراكمي قبل بدايتها) + الحركة داخلها + الرصيد الحالي.
 * سنة مقفلة: نفس البنية حتى نهايتها — مع ملخص إيراد/مصروف/صافي الفترة.
 */

export interface YearAccountRow {
  accountCode: string
  /** الرصيد التراكمي قبل أول يوم في السنة (مدين موجب/دائن سالب) */
  openingMinor: number
  /** صافي الحركة داخل السنة (مدين − دائن) */
  movementMinor: number
  /** الرصيد في نهاية الفترة (المفتوحة: حتى الآن، المقفلة: حتى نهايتها) */
  closingMinor: number
}

export interface FiscalYearReport {
  rows: YearAccountRow[]
  /** إيرادات الفترة (4xxx) — أداء الفترة كقائمة الدخل: بلا أرصدة افتتاحية وبلا آلية الإقفال */
  totalRevenueMinor: number
  /** مصروفات الفترة (5xxx) — كذلك */
  totalExpenseMinor: number
  netProfitMinor: number
  /**
   * أرصدة افتتاحية على 4xxx/5xxx بتاريخ سريان **داخل السنة** (تبنٍّ منتصف السنة): خارج أداء الفترة
   * (قرار AUDIT-006 الموثّق في قائمة الدخل) لكنها داخل الدفتر وفي صفوف الحسابات — تُعرض صراحةً
   * بدل خلطها بالأداء أو إخفائها. الدائن موجب للإيراد، والمدين موجب للمصروف.
   */
  openingRevenueMinor: number
  openingExpenseMinor: number
  /**
   * ما يُرحَّل إلى 3102 عند الإقفال = صافي الأداء + صافي الافتتاحي داخل السنة — `buildYearClosingLines`
   * يصفّر كل أرصدة 4xxx/5xxx بما فيها الافتتاحية، فهذا الرقم يطابق قيد الإقفال بالقرش.
   */
  closingTransferMinor: number
}

/**
 * تقرير سنة مالية من دفتر اليومية — دالة خالصة:
 * يجمع لكل حساب: رصيد ما قبل السنة، حركة السنة، الرصيد النهائي (حقيقة الدفتر كاملة).
 * ملخص «إيرادات/مصروفات/صافي الفترة» هو **أداء الفترة كقائمة الدخل بالقرش** (قرار
 * verify_grand_audit_round2): تُستثنى منه آلية الإقفال (قيود 4xxx/5xxx مقابلها 3102 —
 * تُمرَّر معرفاتها، وتُلحق عواكسها تلقائياً) **والأرصدة الافتتاحية** التي تاريخ سريانها داخل
 * السنة (المصدر الاقتصادي «افتتاحي» عبر سلسلة العكس — `economicSourceResolver`، المصدر نفسه
 * لقائمة الدخل؛ AUDIT-006: الافتتاحي يثبت أرصدة سابقة فلا يصير أداء الفترة). الفجوة قبل العلاج
 * (متابعة 8): افتتاحي 5103/4110 بتاريخ 2026-03-01 كان يدخل الملخص فيخالف قائمة الدخل 30,000.
 * الافتتاحي داخل السنة يُعرض صراحةً (`openingRevenueMinor`/`openingExpenseMinor`) ومعه
 * `closingTransferMinor` = ما يُرحَّل لـ3102 عند الإقفال (الأداء + صافي الافتتاحي) لأن
 * `buildYearClosingLines` يصفّر كل 4xxx/5xxx بما فيها الافتتاحية — فلا يُخفى فرق ولا يُخلط أداء.
 */
export function buildFiscalYearReport(
  journal: readonly { id: number; date: string; sourceType?: string; lines: readonly { accountCode: string; debit: number; credit: number }[]; reversesEntryId?: number | null }[],
  fy: Pick<FiscalYear, 'startDate' | 'endDate'>,
  closingEntryIds: readonly number[] = [],
): FiscalYearReport {
  const sourceOf = economicSourceResolver(journal)
  const closing = new Set(closingEntryIds)
  // عواكس قيود الإقفال جزء من آلية الإقفال — تُستثنى من ملخص الأداء معها
  for (const e of journal) {
    if (e.reversesEntryId != null && closing.has(e.reversesEntryId)) closing.add(e.id)
  }
  const acc = new Map<string, { open: number; move: number }>()
  let rev = 0
  let exp = 0
  let openingRev = 0
  let openingExp = 0
  for (const e of journal) {
    const inYear = e.date >= fy.startDate && e.date <= fy.endDate
    const before = e.date < fy.startDate
    if (!inYear && !before) continue // بعد نهاية السنة — خارج التقرير
    for (const l of e.lines) {
      const cur = acc.get(l.accountCode) ?? { open: 0, move: 0 }
      const net = l.debit - l.credit
      if (before) cur.open += net
      else cur.move += net
      acc.set(l.accountCode, cur)
      // ملخص الأرباح: أداء 4xxx/5xxx داخل السنة — بلا آلية الإقفال وبلا أرصدة افتتاحية (تُحسب صراحةً وحدها)
      if (inYear && !closing.has(e.id)) {
        const root = l.accountCode[0]
        if (root !== '4' && root !== '5') continue
        const performance = sourceOf(e) !== 'opening'
        if (root === '4') { if (performance) rev += l.credit - l.debit; else openingRev += l.credit - l.debit }
        else { if (performance) exp += l.debit - l.credit; else openingExp += l.debit - l.credit }
      }
    }
  }
  const rows: YearAccountRow[] = [...acc.entries()]
    .map(([accountCode, v]) => ({ accountCode, openingMinor: v.open, movementMinor: v.move, closingMinor: v.open + v.move }))
    .filter((r) => r.openingMinor !== 0 || r.movementMinor !== 0)
    .sort((a, b) => a.accountCode.localeCompare(b.accountCode))
  return { rows, totalRevenueMinor: rev, totalExpenseMinor: exp, netProfitMinor: rev - exp, openingRevenueMinor: openingRev, openingExpenseMinor: openingExp, closingTransferMinor: (rev - exp) + (openingRev - openingExp) }
}

/**
 * تحقق قبل الإقفال: السنة منتهية فعلاً، ولا سنة أقدم من الفرع نفسه ما زالت مفتوحة.
 * تقاويم الفروع مستقلة؛ سنة مفتوحة في فرع آخر لا تعطل الإقفال هنا.
 */
export function validateYearClose(fy: FiscalYear, allYears: readonly FiscalYear[], todayIso: string): string[] {
  const errors: string[] = []
  if (fy.status === 'closed') errors.push('السنة مقفلة بالفعل')
  if (fy.endDate >= todayIso) errors.push(`لا تُقفل سنة قبل انتهائها — تنتهي في ${fy.endDate}`)
  const olderOpen = allYears.find((y) => y.id !== fy.id
    && y.branchId === fy.branchId
    && y.status === 'open'
    && y.endDate < fy.startDate)
  if (olderOpen) errors.push(`أقفل السنة الأقدم «${olderOpen.nameAr}» أولاً — الإقفال يكون بالترتيب الزمني`)
  return errors
}
