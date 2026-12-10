import type { JournalEntry } from './ledger.ts'
import { assertBalanced } from './ledger.ts'
import { isValidExpiryDate } from './batches.ts'
import { FinancialDataReviewError } from './financialDataReview.ts'
import { planAdvanceCredit, type AdvanceCreditEvidence } from './projectAdvanceCreditPlan.ts'
import { advanceTaxPortion, isValidAdvanceTaxEvidence, type ProjectAdvanceTaxEvidence } from './projectAdvanceTax.ts'

/** تخصيص من دفعة لمستخلص؛ vatMinor = حصة ضريبة الدفعة ضمن المبلغ المسترد (غيابها = صفر للسجلات القديمة). */
export interface ProjectAdvanceAllocation { advanceId: number; journalEntryId: number; amountMinor: number; vatMinor?: number }
/** سجل الدفعة: amountMinor = المقبوض بالإجمالي (صافي + ضريبة إن وُجدت)؛ recovered/refunded بالإجمالي أيضاً. */
export interface ProjectAdvanceRecord {
  id: number; projectId: number; date: string; amountMinor: number; recoveredMinor: number; journalEntryId: number
  /** واقعة الضريبة الموثقة عند القبض؛ غيابها = سجل قديم بلا ضريبة (يلزم مراجعة لا تعديل) */
  tax?: ProjectAdvanceTaxEvidence | null
  refundedMinor?: number; recoveredVatMinor?: number; refundedVatMinor?: number
}
interface RecoveryExtract {
  id: number; projectId: number; journalEntryId: number; date: string
  advanceRecoveryMinor?: number; advanceAllocations?: readonly ProjectAdvanceAllocation[]
  totals?: { dueMinor: number }
  quantityCreditVersion?: number
  refunds?: readonly { journalEntryId: number; date: string; amountMinor: number; restoredAdvanceMinor?: number; restoredAdvanceAllocations?: readonly ProjectAdvanceAllocation[] }[]
}

/** تحقق من أرصدة المقدمات قبل الاعتماد عليها؛ السجل القديم بلا توزيع لا يُخترع له توزيع. */
export function assertAdvanceRecoveryBasis(projectId: number, advances: readonly ProjectAdvanceRecord[], extracts: readonly RecoveryExtract[], journal: ReadonlyMap<number, JournalEntry>, treasuryCodes: ReadonlySet<string>, options?: { experimentalCreditReplay?: boolean }): void {
  void options // خيار التجربة السابق لم يعد شرطًا (1.0.82): النسخة 3 تُدقق دائمًا
  const fail = (): never => { throw new FinancialDataReviewError('استرداد مقدمات المشروع', 'الدفعات أو تخصيصاتها لا تطابق قيودها') }
  const byId = new Map<number, ProjectAdvanceRecord>(), attributed = new Map<number, number>()
  let recovered = 0, lastId = 0, lastDate = '', lastEntryId = 0
  for (const a of advances) {
    const entry = journal.get(a.journalEntryId)
    if (a.projectId !== projectId || !Number.isSafeInteger(a.id) || a.id <= lastId || !isValidExpiryDate(a.date) || a.date < lastDate || !Number.isSafeInteger(a.journalEntryId) || a.journalEntryId <= lastEntryId || !Number.isSafeInteger(a.amountMinor) || a.amountMinor <= 0 || !Number.isSafeInteger(a.recoveredMinor) || a.recoveredMinor < 0 || a.recoveredMinor > a.amountMinor || !entry || entry.date !== a.date || entry.sourceType !== 'client_advance' || entry.sourceId !== projectId || (entry.sourceCollection != null && entry.sourceCollection !== 'clientAdvances') || entry.reversedByEntryId != null || entry.reversesEntryId != null || !Array.isArray(entry.lines) || entry.lines.some(line => !Number.isSafeInteger(line.debit) || !Number.isSafeInteger(line.credit) || line.debit < 0 || line.credit < 0)) return fail()
    try { assertBalanced(entry.lines) } catch { return fail() }
    const debit = entry.lines.reduce((sum, line) => sum + line.debit, 0)
    const advanceCredit = entry.lines.filter(line => line.accountCode === '2109').reduce((sum, line) => sum + line.credit - line.debit, 0)
    // واقعة ضريبية موثقة: 2109 بالصافي و2102 بالضريبة؛ سجل قديم: 2109 بكامل المقبوض وبلا 2102.
    const tax = a.tax ?? null
    if (tax != null && !isValidAdvanceTaxEvidence(tax)) return fail()
    const netMinor = tax ? tax.netMinor : a.amountMinor
    const vatCredit = entry.lines.filter(line => line.accountCode === '2102').reduce((sum, line) => sum + line.credit - line.debit, 0)
    if (!Number.isSafeInteger(debit) || debit !== a.amountMinor || advanceCredit !== netMinor || vatCredit !== (tax ? tax.vatMinor : 0) || entry.lines.some(line => line.debit > 0 && !treasuryCodes.has(line.accountCode)) || entry.lines.some(line => line.debit === 0 && line.credit === 0) || entry.lines.some(line => line.debit > 0 && line.credit > 0)) return fail()
    const refundedMinor = a.refundedMinor ?? 0, recoveredVatMinor = a.recoveredVatMinor ?? 0, refundedVatMinor = a.refundedVatMinor ?? 0
    if (!Number.isSafeInteger(refundedMinor) || refundedMinor < 0 || a.recoveredMinor + refundedMinor > a.amountMinor || !Number.isSafeInteger(recoveredVatMinor) || recoveredVatMinor < 0 || !Number.isSafeInteger(refundedVatMinor) || refundedVatMinor < 0 || recoveredVatMinor + refundedVatMinor > (tax ? tax.vatMinor : 0)) return fail()
    byId.set(a.id, a)
    recovered += a.recoveredMinor
    if (!Number.isSafeInteger(recovered)) return fail()
    lastId = a.id; lastDate = a.date; lastEntryId = a.journalEntryId
  }
  let claimed = 0, allAttributed = true
  for (const extract of extracts) {
    const value = extract.advanceRecoveryMinor ?? 0
    if (extract.projectId !== projectId || !Number.isSafeInteger(value) || value < 0) return fail()
    claimed += value
    if (!Number.isSafeInteger(claimed)) return fail()
    if (extract.advanceAllocations == null) { if (value) allAttributed = false; continue }
    if (!Array.isArray(extract.advanceAllocations) || (!value && extract.advanceAllocations.length)) return fail()
    let amount = 0
    const seen = new Set<number>()
    for (const row of extract.advanceAllocations) {
      if (!row || typeof row !== 'object') return fail()
      const a = byId.get(row.advanceId)
      if (!a || seen.has(row.advanceId) || row.journalEntryId !== a.journalEntryId || a.date > extract.date.slice(0, 10) || !Number.isSafeInteger(row.amountMinor) || row.amountMinor <= 0 || a.journalEntryId >= extract.journalEntryId || (row.vatMinor !== undefined && (!Number.isSafeInteger(row.vatMinor) || row.vatMinor < 0 || row.vatMinor > row.amountMinor || !a.tax))) return fail()
      seen.add(row.advanceId)
      amount += row.amountMinor
      attributed.set(a.id, (attributed.get(a.id) ?? 0) + row.amountMinor)
      if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(attributed.get(a.id))) return fail()
    }
    if (amount !== value) return fail()
  }
  // لا تغير الإشعارات تخصيص المستخلص الأصلي. يحتفظ التدقيق التجريبي
  // بحركات العكس لإعادة تشغيلها مع الاستردادات بترتيب القيد أدناه.
  const creditExtracts = extracts.filter(row => row.quantityCreditVersion === 3)
  const restoredByAdvance = new Map<number, number>()
  const creditEvents: { journalEntryId: number; date: string; allocations: readonly ProjectAdvanceAllocation[] }[] = []
  if (creditExtracts.length) {
    // 1.0.82 (د2): إعادة المقدمة بالإشعار مسار تشغيلي — يُشترط التوزيع المثبت الكامل لإعادة التشغيل.
    if (!allAttributed) return fail()
    const usedCreditEntries = new Set<number>()
    for (const extract of creditExtracts) {
      if (!extract.totals || !Array.isArray(extract.advanceAllocations) || !Array.isArray(extract.refunds) || !extract.refunds.length || (extract.advanceRecoveryMinor ?? 0) <= 0) return fail()
      const previous: AdvanceCreditEvidence[] = []
      let previousId = extract.journalEntryId, previousDate = extract.date.slice(0, 10)
      for (const refund of extract.refunds) {
        if (!refund || !Number.isSafeInteger(refund.journalEntryId) || refund.journalEntryId <= previousId || usedCreditEntries.has(refund.journalEntryId) || !isValidExpiryDate(refund.date) || refund.date < previousDate || !Number.isSafeInteger(refund.restoredAdvanceMinor) || !Array.isArray(refund.restoredAdvanceAllocations)) return fail()
        usedCreditEntries.add(refund.journalEntryId)
        const entry = journal.get(refund.journalEntryId)
        if (!entry || entry.sourceType !== 'project_extract' || entry.sourceId !== extract.id || (entry.sourceCollection != null && entry.sourceCollection !== 'projectExtracts') || entry.date !== refund.date || entry.reversedByEntryId != null || entry.reversesEntryId != null || !Array.isArray(entry.lines)) return fail()
        try { assertBalanced(entry.lines) } catch { return fail() }
        // المعاد يعود بتكوينه عند القبض: 2109 دائنًا بالصافي و2102 دائنًا بحصته الضريبية (المجموع = المعاد)
        const advanceLines = entry.lines.filter(line => line.accountCode === '2109')
        const credit2109 = advanceLines.reduce((sum, line) => sum + line.credit, 0)
        const restoredVat = (refund.restoredAdvanceAllocations as readonly { vatMinor?: number }[]).reduce((n, row) => n + (row.vatMinor ?? 0), 0)
        const credit2102 = entry.lines.filter(line => line.accountCode === '2102' && line.credit > 0).reduce((sum, line) => sum + line.credit, 0)
        if (!Number.isSafeInteger(credit2109) || advanceLines.some(line => line.debit !== 0) || credit2109 + restoredVat !== refund.restoredAdvanceMinor || credit2102 !== restoredVat) return fail()
        let plan: ReturnType<typeof planAdvanceCredit>
        try { plan = planAdvanceCredit({ dueMinor: extract.totals.dueMinor, recoveryMinor: extract.advanceRecoveryMinor!, allocations: extract.advanceAllocations, previous, amountMinor: refund.amountMinor, restoredAdvanceMinor: refund.restoredAdvanceMinor! }) } catch { return fail() }
        if (plan.allocations.length !== refund.restoredAdvanceAllocations.length || plan.allocations.some((row, index) => row.advanceId !== refund.restoredAdvanceAllocations![index]?.advanceId || row.journalEntryId !== refund.restoredAdvanceAllocations![index]?.journalEntryId || row.amountMinor !== refund.restoredAdvanceAllocations![index]?.amountMinor)) return fail()
        for (const row of plan.allocations) {
          restoredByAdvance.set(row.advanceId, (restoredByAdvance.get(row.advanceId) ?? 0) + row.amountMinor)
          if (!Number.isSafeInteger(restoredByAdvance.get(row.advanceId))) return fail()
          claimed -= row.amountMinor
          attributed.set(row.advanceId, (attributed.get(row.advanceId) ?? 0) - row.amountMinor)
        }
        // التخصيص المخزَّن يحمل حصة كل جزء الضريبية (الخاصة بالجزء الأخير) — تُستخدم في إعادة التشغيل وتُطابق إعادة الحساب
        creditEvents.push({ journalEntryId: refund.journalEntryId, date: refund.date, allocations: refund.restoredAdvanceAllocations })
        previous.push({ amountMinor: refund.amountMinor, restoredAdvanceMinor: refund.restoredAdvanceMinor!, allocations: refund.restoredAdvanceAllocations })
        previousId = refund.journalEntryId; previousDate = refund.date
      }
    }
  }
  if (claimed !== recovered) return fail()
  for (const a of advances) {
    const known = attributed.get(a.id) ?? 0
    if (known < 0 || known > a.recoveredMinor || (allAttributed && known !== a.recoveredMinor)) return fail()
  }
  // إذا كان التاريخ كله موثقاً، أعد تشغيل FIFO حسب القيد الحالي؛ مجرد
  // تطابق المجاميع لا يكشف استبدال تخصيصَي مستخلصين بالقيمة نفسها.
  if (allAttributed) {
    // إعادة التشغيل تبدأ من صفر للمسترد ولحصته الضريبية معاً؛ وإلا تُقارن حصة مضاعفة بالحصة المحفوظة
    const running = advances.map(advance => advance.recoveredVatMinor != null ? { ...advance, recoveredMinor: 0, recoveredVatMinor: 0 } : { ...advance, recoveredMinor: 0 })
    const recoveryExtracts = extracts.filter(row => (row.advanceRecoveryMinor ?? 0) > 0)
    if (creditExtracts.length) {
      // تُعاد فقط أحداث اليومية غير الملتبسة؛ التحقق من العميل والمحتجز والضريبة والنقد في مساره.
      const eventIds = new Set<number>(), extractIds = new Set<number>()
      const events: ({ kind: 'advance'; id: number; date: string } | { kind: 'recovery'; id: number; date: string; extract: RecoveryExtract } | { kind: 'credit'; id: number; date: string; allocations: readonly ProjectAdvanceAllocation[] })[] = []
      for (const advance of advances) events.push({ kind: 'advance', id: advance.journalEntryId, date: advance.date })
      for (const extract of recoveryExtracts) {
        const entry = journal.get(extract.journalEntryId), date = extract.date?.slice(0, 10)
        if (!Number.isSafeInteger(extract.id) || extract.id <= 0 || extractIds.has(extract.id) || !Number.isSafeInteger(extract.journalEntryId) || extract.journalEntryId <= 0 || !isValidExpiryDate(date) || !entry || entry.date !== date || entry.sourceType !== 'project_extract' || entry.sourceId !== extract.id || (entry.sourceCollection != null && entry.sourceCollection !== 'projectExtracts') || entry.reversedByEntryId != null || entry.reversesEntryId != null || !Array.isArray(entry.lines)) return fail()
        extractIds.add(extract.id)
        try { assertBalanced(entry.lines) } catch { return fail() }
        // 2109 يُطفأ بالصافي، وحصة الضريبة المستردة تُقيَّد 2102 مديناً (دفعة خاضعة) — المجموع = الاسترداد.
        const lines = entry.lines.filter(line => line.accountCode === '2109' || (line.accountCode === '2102' && line.debit > 0))
        if (lines.some(line => !Number.isSafeInteger(line.debit) || !Number.isSafeInteger(line.credit) || line.credit !== 0 || line.debit < 0) || lines.reduce((sum, line) => sum + line.debit, 0) !== extract.advanceRecoveryMinor) return fail()
        events.push({ kind: 'recovery', id: extract.journalEntryId, date, extract })
      }
      for (const credit of creditEvents) events.push({ kind: 'credit', id: credit.journalEntryId, date: credit.date, allocations: credit.allocations })
      events.sort((a, b) => a.id - b.id)
      let lastEventDate = ''
      for (const event of events) {
        if (eventIds.has(event.id) || event.date < lastEventDate) return fail()
        eventIds.add(event.id); lastEventDate = event.date
        if (event.kind === 'advance') continue
        if (event.kind === 'credit') {
          for (const part of event.allocations) {
            const advance = running.find(row => row.id === part.advanceId)
            if (!advance || advance.journalEntryId !== part.journalEntryId || advance.recoveredMinor < part.amountMinor) return fail()
            // حصة الجزء الأخير (تقريب التوزيع العكسي) هي المرجع؛ ما خُزّن يجب أن يطابقها وإلا فالرصيد المعدل غير مثبت
            const expectedVat = restoredAdvanceVatShare(advance as ProjectAdvanceRecord, part.amountMinor)
            if (expectedVat !== (part.vatMinor ?? 0)) return fail()
            advance.recoveredMinor -= part.amountMinor
            if (advance.recoveredVatMinor != null) advance.recoveredVatMinor -= part.vatMinor ?? 0
          }
          continue
        }
        let left = event.extract.advanceRecoveryMinor!
        const expected: ProjectAdvanceAllocation[] = []
        for (const advance of running) {
          if (advance.journalEntryId >= event.id || advance.date > event.date || left === 0) continue
          const take = Math.min(left, advance.amountMinor - advance.recoveredMinor - (advance.refundedMinor ?? 0))
          if (take <= 0) continue
          const vat = advanceTaxPortion(advance.tax, { recoveredMinor: advance.recoveredMinor, recoveredVatMinor: advance.recoveredVatMinor ?? 0, refundedMinor: advance.refundedMinor ?? 0, refundedVatMinor: advance.refundedVatMinor ?? 0 }, 'recover', take)
          advance.recoveredMinor += take; left -= take
          if (advance.recoveredVatMinor != null) advance.recoveredVatMinor += vat
          expected.push(advance.tax ? { advanceId: advance.id, journalEntryId: advance.journalEntryId, amountMinor: take, vatMinor: vat } : { advanceId: advance.id, journalEntryId: advance.journalEntryId, amountMinor: take })
        }
        const actual = event.extract.advanceAllocations
        if (left || !actual || expected.length !== actual.length || expected.some((row, index) => row.advanceId !== actual[index]?.advanceId || row.journalEntryId !== actual[index]?.journalEntryId || row.amountMinor !== actual[index]?.amountMinor || (row.vatMinor ?? 0) !== (actual[index]?.vatMinor ?? 0))) return fail()
      }
      if (running.some((row, index) => row.recoveredMinor !== advances[index].recoveredMinor || (row.recoveredVatMinor ?? 0) !== (advances[index].recoveredVatMinor ?? 0))) return fail()
    } else {
      for (const extract of [...recoveryExtracts].sort((a, b) => a.journalEntryId - b.journalEntryId)) {
        let left = extract.advanceRecoveryMinor!
        const expected: ProjectAdvanceAllocation[] = []
        for (const advance of running) {
          if (advance.journalEntryId >= extract.journalEntryId || advance.date > extract.date.slice(0, 10) || left === 0) continue
          const take = Math.min(left, advance.amountMinor - advance.recoveredMinor - (advance.refundedMinor ?? 0))
          if (take <= 0) continue
          const vat = advanceTaxPortion(advance.tax, { recoveredMinor: advance.recoveredMinor, recoveredVatMinor: advance.recoveredVatMinor ?? 0, refundedMinor: advance.refundedMinor ?? 0, refundedVatMinor: advance.refundedVatMinor ?? 0 }, 'recover', take)
          advance.recoveredMinor += take; left -= take
          if (advance.recoveredVatMinor != null) advance.recoveredVatMinor += vat
          expected.push(advance.tax ? { advanceId: advance.id, journalEntryId: advance.journalEntryId, amountMinor: take, vatMinor: vat } : { advanceId: advance.id, journalEntryId: advance.journalEntryId, amountMinor: take })
        }
        const actual = extract.advanceAllocations
        if (left || !actual || expected.length !== actual.length || expected.some((row, index) => row.advanceId !== actual[index]?.advanceId || row.journalEntryId !== actual[index]?.journalEntryId || row.amountMinor !== actual[index]?.amountMinor || (row.vatMinor ?? 0) !== (actual[index]?.vatMinor ?? 0))) return fail()
      }
      if (running.some((row, index) => row.recoveredMinor !== advances[index].recoveredMinor || (row.recoveredVatMinor ?? 0) !== (advances[index].recoveredVatMinor ?? 0))) return fail()
    }
  }
}

/** حصة الضريبة للجزء الأخير المسترد من الدفعة الذي يُعاد الآن — بنفس تقريب الاسترداد التراكمي (صفر لدفعة بلا واقعة ضريبية). */
export function restoredAdvanceVatShare(advance: Pick<ProjectAdvanceRecord, 'tax' | 'recoveredMinor' | 'recoveredVatMinor'>, amountMinor: number): number {
  const tax = advance.tax
  if (!tax || !isValidAdvanceTaxEvidence(tax) || !Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !Number.isSafeInteger(advance.recoveredMinor) || advance.recoveredMinor < amountMinor) return 0
  const after = advance.recoveredMinor - amountMinor, total = tax.netMinor + tax.vatMinor
  const share = Math.round(((after + amountMinor) * tax.vatMinor) / total) - Math.round((after * tax.vatMinor) / total)
  return Math.max(0, Math.min(share, advance.recoveredVatMinor ?? 0, amountMinor))
}

/** فحص محلي قبل تغيير أرصدة الدفعات؛ لا يغني عن مطابقة المستندات والقيود. */
function assertAllocationAdvances(projectId: number, advances: readonly ProjectAdvanceRecord[]): void {
  if (!Number.isSafeInteger(projectId) || projectId <= 0 || !Array.isArray(advances)) throw new Error('دفعات المشروع غير صالحة — راجع البيانات')
  const ids = new Set<number>(), entries = new Set<number>()
  let previousId = 0, previousEntry = 0, previousDate = ''
  for (const advance of advances) {
    if (!advance || typeof advance !== 'object') throw new Error('دفعات المشروع غير صالحة — راجع البيانات')
    if (advance.projectId !== projectId) continue
    if (!Number.isSafeInteger(advance.id) || advance.id <= previousId || ids.has(advance.id) || !Number.isSafeInteger(advance.journalEntryId) || advance.journalEntryId <= previousEntry || entries.has(advance.journalEntryId) || !isValidExpiryDate(advance.date) || advance.date < previousDate || !Number.isSafeInteger(advance.amountMinor) || advance.amountMinor <= 0 || !Number.isSafeInteger(advance.recoveredMinor) || advance.recoveredMinor < 0 || advance.recoveredMinor > advance.amountMinor) throw new Error('دفعات المشروع أو ترتيبها غير صالح — راجع البيانات')
    ids.add(advance.id); entries.add(advance.journalEntryId)
    previousId = advance.id; previousEntry = advance.journalEntryId; previousDate = advance.date
  }
}

/** يوزع المتاح بالأقدم، ويعيد نسخة وتفصيلاً للتوثيق؛ لا يعدّل البيانات المدخلة. */
export function allocateProjectAdvance(projectId: number, advances: readonly ProjectAdvanceRecord[], amount: number): { advances: ProjectAdvanceRecord[]; allocations: ProjectAdvanceAllocation[]; recoveredVatMinor: number } {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('مبلغ استرداد المقدمة غير صالح')
  // لا تغيّر مسار إصدار مستخلص بلا استرداد بسبب بيانات لم تُستخدم.
  if (amount === 0) return { advances: [...advances], allocations: [], recoveredVatMinor: 0 }
  assertAllocationAdvances(projectId, advances)
  let left = amount, recoveredVatMinor = 0
  const allocations: ProjectAdvanceAllocation[] = []
  const updated = advances.map(advance => {
    if (advance.projectId !== projectId || left === 0) return advance
    // المردود لا يُسترد: المتاح = المقبوض − المسترد − المردود.
    const take = Math.min(left, advance.amountMinor - advance.recoveredMinor - (advance.refundedMinor ?? 0))
    if (!take) return advance
    left -= take
    const vat = advanceTaxPortion(advance.tax, { recoveredMinor: advance.recoveredMinor, recoveredVatMinor: advance.recoveredVatMinor ?? 0, refundedMinor: advance.refundedMinor ?? 0, refundedVatMinor: advance.refundedVatMinor ?? 0 }, 'recover', take)
    recoveredVatMinor += vat
    allocations.push(advance.tax ? { advanceId: advance.id, journalEntryId: advance.journalEntryId, amountMinor: take, vatMinor: vat } : { advanceId: advance.id, journalEntryId: advance.journalEntryId, amountMinor: take })
    return advance.recoveredVatMinor != null || advance.tax ? { ...advance, recoveredMinor: advance.recoveredMinor + take, recoveredVatMinor: (advance.recoveredVatMinor ?? 0) + vat } : { ...advance, recoveredMinor: advance.recoveredMinor + take }
  })
  if (left !== 0) throw new Error('الاسترداد أكبر من رصيد الدفعات المقدمة (بعد استبعاد المردود)')
  return { advances: updated, allocations, recoveredVatMinor }
}

/** عكس التوزيع المثبت فقط؛ السجلات التاريخية المتعددة بلا توزيع تحتاج مراجعة. */
export function undoProjectAdvanceRecovery(projectId: number, advances: readonly ProjectAdvanceRecord[], extracts: readonly RecoveryExtract[], target: RecoveryExtract): ProjectAdvanceRecord[] {
  if (!target || target.projectId !== projectId || !Array.isArray(extracts)) throw new Error('مستخلص استرداد المقدمة غير صالح — راجع البيانات')
  const amount = target.advanceRecoveryMinor ?? 0
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('مبلغ استرداد المقدمة غير صالح — راجع البيانات')
  if (!amount) {
    if (target.advanceAllocations != null && (!Array.isArray(target.advanceAllocations) || target.advanceAllocations.length !== 0)) throw new Error('توزيع استرداد المقدمة غير صالح — راجع البيانات')
    return [...advances]
  }
  assertAllocationAdvances(projectId, advances)
  if (extracts.some(row => !row || typeof row !== 'object' || row.projectId !== projectId || !Number.isSafeInteger(row.id) || row.id <= 0 || !Number.isSafeInteger(row.journalEntryId) || row.journalEntryId <= 0 || !Number.isSafeInteger(row.advanceRecoveryMinor ?? 0) || (row.advanceRecoveryMinor ?? 0) < 0)) throw new Error('سجل مستخلصات المقدمة غير صالح — راجع البيانات')
  const extractIds = new Set<number>(), journalIds = new Set(advances.filter(row => row.projectId === projectId).map(row => row.journalEntryId))
  for (const row of extracts) {
    if (extractIds.has(row.id) || journalIds.has(row.journalEntryId)) throw new Error('سجل مستخلصات المقدمة مكرر — راجع البيانات')
    extractIds.add(row.id); journalIds.add(row.journalEntryId)
  }
  const saved = extracts.find(row => row.id === target.id)
  const savedAllocations = saved?.advanceAllocations, targetAllocations = target.advanceAllocations
  if (!saved || saved.projectId !== target.projectId || saved.journalEntryId !== target.journalEntryId || saved.date !== target.date || (saved.advanceRecoveryMinor ?? 0) !== amount
    || (savedAllocations == null) !== (targetAllocations == null)
    || (savedAllocations != null && (!Array.isArray(savedAllocations) || !Array.isArray(targetAllocations) || savedAllocations.length !== targetAllocations.length || savedAllocations.some((row, index) => !row || !targetAllocations[index] || row.advanceId !== targetAllocations[index].advanceId || row.journalEntryId !== targetAllocations[index].journalEntryId || row.amountMinor !== targetAllocations[index].amountMinor)))) throw new Error('دليل مستخلص استرداد المقدمة تغير أو مفقود — راجع البيانات')
  if (extracts.some(row => row.id !== target.id && (row.advanceRecoveryMinor ?? 0) > 0 && row.journalEntryId > target.journalEntryId)) throw new Error('يوجد استرداد مقدمة أحدث — راجعه أولاً قبل تعديل المستخلص')
  const own = advances.filter(row => row.projectId === projectId)
  const hasLegacy = extracts.some(row => (row.advanceRecoveryMinor ?? 0) > 0 && row.advanceAllocations == null)
  if (hasLegacy && own.length !== 1) throw new Error('توزيع استرداد المقدمات التاريخي غير مثبت — راجع الدفعات قبل تعديل المستخلص')
  const allocations = target.advanceAllocations ?? (own.length === 1 ? [{ advanceId: own[0].id, journalEntryId: own[0].journalEntryId, amountMinor: amount }] : [])
  if (!Array.isArray(allocations) || !Number.isSafeInteger(target.journalEntryId) || target.journalEntryId <= 0 || typeof target.date !== 'string' || !isValidExpiryDate(target.date.slice(0, 10))) throw new Error('توزيع استرداد المقدمة غير صالح — راجع البيانات')
  const ownById = new Map(own.map(row => [row.id, row]))
  const byId = new Map<number, ProjectAdvanceAllocation>()
  let total = 0
  for (const allocation of allocations) {
    const advance = allocation && ownById.get(allocation.advanceId)
    if (!advance || byId.has(allocation.advanceId) || allocation.journalEntryId !== advance.journalEntryId || advance.journalEntryId >= target.journalEntryId || advance.date > target.date.slice(0, 10) || !Number.isSafeInteger(allocation.amountMinor) || allocation.amountMinor <= 0 || allocation.amountMinor > advance.recoveredMinor) throw new Error('توزيع استرداد المقدمة لا يطابق الدفعة — راجع البيانات')
    total += allocation.amountMinor
    if (!Number.isSafeInteger(total)) throw new Error('توزيع استرداد المقدمة غير آمن — راجع البيانات')
    byId.set(allocation.advanceId, allocation)
  }
  if (total !== amount) throw new Error('توزيع استرداد المقدمة غير مكتمل — راجع المستخلص')
  return advances.map(advance => {
    const allocation = advance.projectId === projectId ? byId.get(advance.id) : undefined
    if (!allocation) return advance
    const recoveredVatMinor = (advance.recoveredVatMinor ?? 0) - (allocation.vatMinor ?? 0)
    if (recoveredVatMinor < 0) throw new Error('حصة ضريبة الاسترداد غير مثبتة — يلزم مراجعة')
    return advance.recoveredVatMinor != null || advance.tax ? { ...advance, recoveredMinor: advance.recoveredMinor - allocation.amountMinor, recoveredVatMinor } : { ...advance, recoveredMinor: advance.recoveredMinor - allocation.amountMinor }
  })
}
