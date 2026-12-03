/**
 * دليل إشعار المستخلص الدائن (البند 4 — فجوة مؤكدة في مراجعة المشاريع والسعودية):
 * - إشعار المستخلص الدائن يعكس الإيراد (4102) وضريبة المخرجات (2102 مديناً)؛ حين يعكس ضريبة
 *   يجب أن يشير إلى الإشعار الدائن/المستند الضريبي الصادر للعميل (دليل هيئة الزكاة والضريبة
 *   والجمارك لقطاع المقاولات: يصدر إشعار دائن أو مدين عند تعديل قيمة التوريد بما يؤثر في الضريبة).
 * - الرد النقدي يخرج مالاً من المنشأة، فيلزم دليل تسوية (حوالة/شيك/مرجع رد الماكينة)؛ والتخفيض
 *   على حساب العميل يُقبل بدون دليل تسوية إضافي لأن أثره في الذمة مثبت بالقيد.
 * - في السعودية يُشترط المرجع الضريبي عند عكس ضريبة مخرجات ودليل التسوية عند الرد النقدي؛ وفي
 *   بقية الدول تظل الحقول اختيارية لكنها تُدقق إن وُجدت، ولا تُختلق قيم لها.
 * - مرجع ضريبي لإشعار لا يعكس ضريبة يُرفض في كل الدول (تناقض مع القيد).
 * هذا ضبط توثيقي قابل للمراجعة وليس إقراراً ضريبياً؛ صحة الإشعار نفسه ومحتواه مسؤولية المنشأة.
 */
const CREDIT_EVIDENCE_REFERENCE_MAX_LENGTH = 240

export interface ProjectExtractCreditEvidence {
  version: 1
  /** مرجع الإشعار الدائن/المستند الضريبي الصادر للعميل؛ null حين لا يُعكس ضريبة أو لا يلزم */
  taxNoticeReference: string | null
  /** مرجع الفاتورة الضريبية/المستند الأصلي الذي يشير إليه الإشعار (اختياري) */
  originalDocumentReference: string | null
  /** دليل التسوية عند الرد النقدي (حوالة/شيك/مرجع رد الماكينة)؛ اختياري عند التخفيض على الحساب */
  settlementReference: string | null
}

export interface ProjectExtractCreditEvidenceInput {
  taxNoticeReference?: string | null
  originalDocumentReference?: string | null
  settlementReference?: string | null
}

const clean = (value: string | null | undefined, label: string): string | null => {
  if (value == null) return null
  if (typeof value !== 'string') throw new Error(`${label} غير صالح — نص مطلوب`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > CREDIT_EVIDENCE_REFERENCE_MAX_LENGTH) throw new Error(`${label} طويل جداً (الحد ${CREDIT_EVIDENCE_REFERENCE_MAX_LENGTH} حرفاً)`)
  return trimmed
}

/**
 * يحوّل مدخلات الدليل إلى سجل مثبت ويطبق قواعد الاشتراط.
 * `required` = المنشأة السعودية: المرجع الضريبي إلزامي عند عكس ضريبة، ودليل التسوية إلزامي عند الرد النقدي.
 */
export function planProjectExtractCreditEvidence(args: {
  taxShareMinor: number
  mode: 'cash' | 'customer_credit'
  evidence?: ProjectExtractCreditEvidenceInput | null
  /** مرجع رد الماكينة عند الرد عبر الماكينة الأصلية؛ يُعدّ دليل تسوية إن لم يُذكر غيره */
  terminalProviderReference?: string | null
  required: boolean
}): ProjectExtractCreditEvidence {
  if (!Number.isSafeInteger(args.taxShareMinor) || args.taxShareMinor < 0) throw new Error('حصة الضريبة المعكوسة في الإشعار غير صالحة')
  if (args.mode !== 'cash' && args.mode !== 'customer_credit') throw new Error('طريقة رد المستخلص غير صالحة')
  if (args.evidence != null && typeof args.evidence !== 'object') throw new Error('دليل الإشعار الدائن غير صالح')
  const e = args.evidence ?? {}
  const taxNoticeReference = clean(e.taxNoticeReference, 'مرجع الإشعار الضريبي')
  const originalDocumentReference = clean(e.originalDocumentReference, 'مرجع المستند الأصلي')
  const settlementReference = clean(e.settlementReference, 'دليل التسوية') ?? clean(args.terminalProviderReference, 'مرجع رد الماكينة')
  if (args.taxShareMinor === 0 && taxNoticeReference) throw new Error('مرجع إشعار ضريبي لإشعارٍ لا يعكس ضريبة — راجع الواقعة')
  if (args.required && args.taxShareMinor > 0 && !taxNoticeReference) throw new Error('إشعار دائن يعكس ضريبة مخرجات في السعودية يشترط مرجع الإشعار الضريبي الصادر للعميل — راجع المحاسب')
  if (args.required && args.mode === 'cash' && !settlementReference) throw new Error('رد نقدي لإشعار مستخلص في السعودية يشترط دليل التسوية (حوالة/شيك/مرجع رد الماكينة)')
  return { version: 1, taxNoticeReference, originalDocumentReference, settlementReference }
}

/** فحص بنيوي لسجل محفوظ؛ لا يثبت وجود المستند الحقيقي بل اتساقه مع قيد الإشعار. */
export function isValidProjectExtractCreditEvidence(value: unknown, taxShareMinor: number, mode: string): value is ProjectExtractCreditEvidence {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  if (row.version !== 1) return false
  for (const key of ['taxNoticeReference', 'originalDocumentReference', 'settlementReference']) {
    const field = row[key]
    if (field != null && (typeof field !== 'string' || !field.trim() || field.trim() !== field || field.length > CREDIT_EVIDENCE_REFERENCE_MAX_LENGTH)) return false
  }
  const tax = row.taxNoticeReference as string | null
  if (!Number.isSafeInteger(taxShareMinor) || taxShareMinor < 0) return false
  // إشعار لا يعكس ضريبة لا يحمل مرجعاً ضريبياً؛ وعكس الضريبة بلا مرجع ممكن خارج السعودية فقط (يتحقق منه مسار الكتابة).
  if (taxShareMinor === 0 && tax != null) return false
  if (mode !== 'cash' && mode !== 'customer_credit') return false
  return true
}
