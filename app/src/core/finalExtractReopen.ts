/**
 * إعادة فتح الختامي (1.0.85 — قرار المالك المُفوَّض د5، 2026-12-08؛ البند 5)
 *
 * القرار: «يُنفَّذ ويُختبر هنا ويبقى النشر معطّلًا حتى تجربة جهازين» — والقاعدة
 * المحاسبية: **النسخة البديلة بتاريخها الفعلي والأصل لا يُمسّ** (IFRS 15 — تعديل
 * العقد في تاريخه؛ سلامة السجل المحاسبي).
 *
 * المعنى: المستخلص الختامي الصادر وقيدة وأثره في الدفتر **لا يتغيران أبدًا**.
 * «إعادة الفتح» مستند إداري مؤرَّخ بتاريخ قراره الفعلي يُثبت أن الختامي لم يعد
 * نهاية العقد: بعده تُقبل أوامر التغيير والبنود والمستخلصات، ويُصدر ختامي جديد
 * يُعيد إقفالها. لا قيد لإعادة الفتح نفسها — الأثر المحاسبي يأتي من المستندات
 * اللاحقة بتواريخها الفعلية.
 *
 * الميزة خلف علم معطّل افتراضيًا (`finalExtractReopenEnabled`) ولا تُنشر قبل
 * تجربة جهازين فعليين (الشرط الخامس في ورقة المتابعة).
 */

/** الحد الأدنى من شكل المستخلص الذي تحتاجه النواة — بلا استيراد المخزن (تُستعمل من عملية سطح المكتب الرئيسية بلا DOM). */
export interface FinalExtractLike {
  id: number
  projectId: number
  isFinal?: boolean
  extractNumber?: string
  date?: string
  refundedMinor?: number
  refundedTaxMinor?: number
  quantityCreditVersion?: number
  refunds?: readonly unknown[]
}

/** سجل إعادة فتح ختامي — لا يُعدَّل ولا يُحذف (الأصل لا يُمسّ). */
export interface FinalExtractReopen {
  id: number
  /** RFX-0001 */
  number: string
  projectId: number
  /** فرع المشروع وقت إعادة الفتح — يُصنَّف به في نطاق الفرع والتصفير */
  branchId: number | null
  /** المستخلص الختامي الذي أُعيد فتحه — يبقى كما هو بقيدة */
  finalExtractId: number
  /** تاريخ قرار إعادة الفتح الفعلي (اليوم) — منه تُؤرَّخ المستندات اللاحقة */
  date: string
  reason: string
  /** مرجع المستند المبرِّر: أمر تغيير / محضر / خطاب الجهة */
  evidenceReference: string
  approvedBy: string
  requestedBy: string
  createdAt: string
}

export interface FinalExtractLock {
  /** أحدث مستخلص ختامي للمشروع (أكبر معرف) أو null */
  finalExtract: FinalExtractLike | null
  /** سجل إعادة الفتح الذي يخص هذا الختامي بالتحديد، إن وُجد */
  reopen: FinalExtractReopen | null
  /** مقفل = يوجد ختامي ولم يُعَد فتحه */
  locked: boolean
}

/** أحدث ختامي للمشروع وسجل فتحه — الأساس الوحيد لكل حراس «صدر مستخلص ختامي». */
export function finalExtractLock(
  projectId: number,
  extracts: readonly FinalExtractLike[],
  reopens: readonly FinalExtractReopen[],
): FinalExtractLock {
  const finalExtract = extracts.filter((row) => row.projectId === projectId && row.isFinal === true)
    .reduce<FinalExtractLike | null>((latest, row) => (latest == null || row.id > latest.id ? row : latest), null)
  if (!finalExtract) return { finalExtract: null, reopen: null, locked: false }
  const reopen = reopens.filter((row) => row.projectId === projectId && row.finalExtractId === finalExtract.id)
    .reduce<FinalExtractReopen | null>((latest, row) => (latest == null || row.id > latest.id ? row : latest), null) ?? null
  return { finalExtract, reopen, locked: reopen == null }
}

/** معرفات الختاميات التي أُعيد فتحها مستند معتمد — تُرفع عنها حراس «صدر ختامي». */
export function reopenedFinalExtractIds(reopens: readonly FinalExtractReopen[]): Set<number> {
  return new Set(reopens.map((row) => row.finalExtractId))
}

/** هل للمشروع أي إشعار دائن قائم (مالي أو كمي) على أي مستخلص؟ */
export function projectHasCreditNotices(extracts: readonly FinalExtractLike[], projectId: number): boolean {
  return extracts.some((row) => row.projectId === projectId && ((row.refundedMinor ?? 0) !== 0 || (row.refundedTaxMinor ?? 0) !== 0 || (row.refunds?.length ?? 0) > 0 || row.quantityCreditVersion != null))
}

export interface ReopenBlockerInput {
  flagEnabled: boolean
  lock: FinalExtractLock
  projectStatus: string
  hasCreditNotices: boolean
  approvedFinalSettlement: boolean
  /** اسم السنة المالية المقفلة التي يقع فيها تاريخ إعادة الفتح، أو null */
  closedYearName: string | null
  /** التاريخ المطلوب لا يطابق اليوم */
  dateIsNotToday: boolean
}

/** موانع إعادة الفتح بالترتيب — أول مانع يُعرض سببًا للرفض، والكل يُعرض في المعاينة. */
export function reopenFinalBlockers(input: ReopenBlockerInput): string[] {
  const blockers: string[] = []
  if (!input.flagEnabled) blockers.push('ميزة إعادة فتح الختامي غير مُفعَّلة في هذا الإصدار (قرار د5: تُختبر على جهازين فعليين قبل النشر)')
  if (!input.lock.finalExtract) blockers.push('لا مستخلص ختامي لهذا المشروع — لا شيء لإعادة فتحه')
  if (input.lock.reopen) blockers.push(`الختامي مفتوح بالفعل منذ ${input.lock.reopen.date} (${input.lock.reopen.number}) — أصدر الختامي الجديد أو راجع سجل إعادة الفتح`)
  if (input.projectStatus === 'completed') blockers.push('المشروع مقفل — لا يُعاد فتح الختامي لمشروع مقفل')
  if (input.approvedFinalSettlement) blockers.push('تسوية ختامية معتمدة للمشروع — لا إعادة فتح بعدها (التسوية المعتمدة هي إقفال المشروع)')
  if (input.hasCreditNotices) blockers.push('يوجد إشعار دائن قائم على المشروع — إعادة الفتح بعد الإشعارات تمر بمسار المستخلص البديل غير المنفَّذ بعد (بند 3 من ورقة المتابعة)')
  if (input.closedYearName) blockers.push(`تاريخ إعادة الفتح داخل السنة المالية المقفلة «${input.closedYearName}»`)
  if (input.dateIsNotToday) blockers.push('تاريخ إعادة الفتح هو تاريخ قراره الفعلي — لا يُؤرَّخ بأثر رجعي')
  return blockers
}

export const FINAL_REOPEN_NUMBER_PREFIX = 'RFX'

export function finalReopenNumber(id: number): string {
  return `${FINAL_REOPEN_NUMBER_PREFIX}-${String(id).padStart(4, '0')}`
}

/**
 * حارس التاريخ: سجلات إعادة الفتح لا تُسقط ولا تتغير عند الدمج والحفظ المباشر.
 */
export function assertFinalReopenHistoryPreserved(current: Record<string, unknown>, incoming: Record<string, unknown>): void {
  const previous = Array.isArray(current.finalExtractReopens) ? current.finalExtractReopens as Record<string, unknown>[] : []
  if (previous.length === 0) return
  const next = Array.isArray(incoming.finalExtractReopens) ? incoming.finalExtractReopens as Record<string, unknown>[] : null
  if (!next) throw new Error('سجل إعادة فتح الختامي غير صالح — راجع الأدلة')
  const indexed = new Map(next.map((row) => [row?.id, row]))
  for (const old of previous) {
    const candidate = indexed.get(old?.id)
    if (!candidate || !sameJson(old, candidate)) throw new Error(`النسخة تسقط أو تغيّر إعادة فتح الختامي #${String(old?.id)} — راجع الأدلة`)
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => sameJson(value, b[i]))
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>
  const keys = Object.keys(x).filter((key) => x[key] !== undefined), other = Object.keys(y).filter((key) => y[key] !== undefined)
  return keys.length === other.length && keys.every((key) => Object.prototype.hasOwnProperty.call(y, key) && sameJson(x[key], y[key]))
}
