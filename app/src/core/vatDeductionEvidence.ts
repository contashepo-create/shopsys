/**
 * مراجعة أدلة خصم ضريبة المدخلات — البند 5 (الفجوتان 2 و3 في «مراجعة المشاريع وضريبة السعودية»).
 *
 * ما يفعله: لكل قيد أسهم في بند «المدخلات» بتقرير الضريبة، يقرأ **ما يحفظه النظام فعلاً** من أدلة الخصم
 * (مرجع فاتورة المورد/المستند الضريبي، الرقم الضريبي للمورد) ويصنّف الأثر: موثّق / يحتاج مراجعة / غير قابل
 * للتحقق — مع رمز سبب صريح لكل ما ينقص. ولا يفعل أكثر من ذلك:
 * - لا يحذف ولا يعدّل أي مبلغ: المدخلات تبقى كما رُحّلت؛ المراجعة تُعرض **بجانبها** ليقرر المختص.
 * - لا يخمّن نيّة قيد يدوي ولا يختلق مرجعاً لسجل قديم — غياب الدليل يُعلَّم «ناقص» ولا يُملأ.
 * - لا يطبّق المادة 50 (بنود ممنوعة من الخصم في السعودية) آلياً: النظام لا يعرف طبيعة المصروف من رمز
 *   الحساب؛ يعرض قائمة المراجعة للمختص ويعلّم أن التحقق بشري.
 * الأساس: دليل الهيئة لخصم ضريبة المدخلات (الإصدار الثالث، مايو 2026): المادة 46 من الاتفاقية (الخصم
 * للنشاط الاقتصادي في سبيل توريدات خاضعة)، المادة 49(1)/(7)/(8) من اللائحة (التوريدات الخاضعة؛ المستندات
 * البديلة؛ الخصم في فترة لاحقة خلال 5 سنوات)، المادة 50 (بنود تُعد مستلمة خارج النشاط)، المادة 51 (الخصم
 * التناسبي) — §4.2: الضريبة يجب أن تكون محمولة بشكل صحيح من مورد مسجّل (الرقم الضريبي)، ولا تُخصم إلا
 * لمن هو «العميل» للمورد. انظر `docs/الإقرار-الضريبي-وأهلية-خصم-المدخلات.md`.
 */
import type { JournalEntry } from './ledger.ts'
import type { FinPeriod } from './financialReports.ts'
import { economicRootEntryResolver } from './journalSource.ts'
import { classifyVatSides, isCustodyInputVatOrigin, reversalHopsOf, vatBoxOf, vatSourceLabel, type VatBox } from './vatClassification.ts'

export type VatEvidenceStatus = 'documented' | 'needs_review' | 'unverifiable'

export type VatEvidenceReason =
  | 'document_reference_missing' // لا مرجع فاتورة/مستند ضريبي محفوظ على السجل المصدر
  | 'supplier_tax_number_missing' // المورد مربوط لكن رقمه الضريبي فارغ
  | 'supplier_not_recorded' // ضريبة مدخلات بلا مورد مسجّل (لا يمكن التحقق من تسجيله)
  | 'supplier_tax_number_not_captured' // مصروف عهدة: المرجع محفوظ لكن النظام لا ينمذج رقم المورد فيه
  | 'no_source_document' // قيد يدوي/بلا مصدر/بلا سجل يُقرأ منه — لا دليل في النظام
  | 'record_not_found' // السجل المصدر غير موجود (حُذف/دُمج) — لا يُختلق له دليل
  | 'business_not_eligible' // إعدادات المنشأة لا تؤهل لخصم المدخلات (حارس: ما كان ينبغي ترحيله أصلاً)

export const VAT_EVIDENCE_STATUS_LABELS: Record<VatEvidenceStatus, string> = {
  documented: 'موثّق',
  needs_review: 'يحتاج مراجعة',
  unverifiable: 'غير قابل للتحقق من النظام',
}

export const VAT_EVIDENCE_REASON_LABELS: Record<VatEvidenceReason, string> = {
  document_reference_missing: 'لا يوجد مرجع فاتورة/مستند ضريبي محفوظ على السجل',
  supplier_tax_number_missing: 'الرقم الضريبي للمورد غير محفوظ في سجل الموردين',
  supplier_not_recorded: 'ضريبة مدخلات بلا مورد مسجّل — لا يمكن التحقق من تسجيله',
  supplier_tax_number_not_captured: 'مرجع المستند محفوظ، لكن النظام لا يحفظ الرقم الضريبي للمورد في مصروف العهدة',
  no_source_document: 'قيد يدوي أو بلا مصدر — لا يوجد في النظام مستند يُقرأ منه',
  record_not_found: 'السجل المصدر غير موجود (حُذف أو دُمج) — لا يُختلق دليل',
  business_not_eligible: 'إعدادات المنشأة لا تؤهل لخصم المدخلات — راجع الترحيل',
}

/**
 * قائمة مراجعة المختص للبنود الممنوعة من الخصم في السعودية (المادة 50 من اللائحة التنفيذية والاستخدام
 * الخاص). النظام لا يطبّقها آلياً ولا يدّعي حصرها: يعرضها ليؤكدها المراجع على المستندات، والنص الرسمي مقدم.
 */
export const SA_RESTRICTED_INPUT_TAX_REVIEW: readonly { code: string; label: string; note: string }[] = [
  { code: 'private_use', label: 'استخدام خاص', note: 'مشتريات لمصلحة المالك أو أسرته أو الموظفين خارج النشاط (§7.1).' },
  { code: 'entertainment', label: 'ترفيه ورياضة وثقافة', note: 'أي خدمات ترفيهية أو رياضية أو ثقافية — ممنوعة في كل الأحوال (§7.2-1).' },
  { code: 'hospitality', label: 'ضيافة وتموين', note: 'خدمات الضيافة والتموين — ممنوعة إلا إذا ألزم قانون في المملكة بتقديمها للموظفين في مقر العمل (§7.2-2).' },
  { code: 'staff_insurance', label: 'تأمين ورعاية صحية للموظفين', note: 'ما لم يُلزم به قانون سارٍ — يُراجع نص المادة 50.' },
  { code: 'vehicles', label: 'مركبات ≤10 ركاب وما يتصل بها', note: 'شراء/إيجار المركبات المحددة وتأمينها وإصلاحها ووقودها — باستثناء الشاحنات والمعدات الثقيلة ومركبات إعادة البيع/التأجير والطوارئ والمخصصة للعمل فقط؛ يُراجع نص المادة 50.' },
  { code: 'prohibited', label: 'سلع محظورة', note: 'ما تحظر القاعدة النظامية بيعه أو استهلاكه (§7.3).' },
  { code: 'exempt_use', label: 'استخدام في توريدات معفاة', note: 'ضريبة مدخلات مرتبطة بتوريدات معفاة لا تُخصم؛ والمختلط يُنسَّب (المادة 51).' },
]

/** أقل ما يحتاجه التقرير من السجلات — أنواع بنيوية لا تستورد من طبقة البيانات (لا اعتماد دائري). */
export interface VatEvidenceSupplier { id: number; taxNumber?: string | null }
export interface VatEvidencePurchase { id: number; supplierId: number; supplierInvoiceNumber?: string | null }
export interface VatEvidenceCarInvoice { id: number; supplierId: number | null; supplierInvoiceNo?: string | null }
export interface VatEvidenceProjectCost { id: number; supplierId?: number | null; invoiceRef?: string | null }
export interface VatEvidenceCustodyTx { id: number; journalEntryId: number | null; taxInvoiceRef?: string | null }

export interface VatEvidenceContext {
  suppliers: readonly VatEvidenceSupplier[]
  purchases: readonly VatEvidencePurchase[]
  carPurchaseInvoices: readonly VatEvidenceCarInvoice[]
  projectCosts: readonly VatEvidenceProjectCost[]
  custodyTxs: readonly VatEvidenceCustodyTx[]
  /** هل تؤهل إعدادات المنشأة لخصم المدخلات أصلاً (`resolveBusinessTax(...).canRecoverInputTax`)؛ غيابه = غير مفحوص */
  businessCanRecoverInputTax?: boolean
}

export interface VatEvidenceItem {
  entryId: number
  date: string
  sourceType: string | null
  label: string
  /** أسهم هذا القيد في بند المدخلات (موجب) */
  inputMinor: number
  /** ما يحفظه النظام كمرجع للمستند — null يعني «لا شيء محفوظ»، ولا يُختلق */
  documentReference: string | null
  status: VatEvidenceStatus
  reasons: VatEvidenceReason[]
}

export interface VatInputEvidenceReport {
  items: VatEvidenceItem[]
  documentedMinor: number
  needsReviewMinor: number
  unverifiableMinor: number
  /** مرتجعات الشراء والعواكس تخفض المدخلات — لا تحتاج دليل خصم، وتُطرح ليتطابق المجموع مع بند المدخلات */
  reductionsMinor: number
  /** = documented + needsReview + unverifiable + reductions = `vatReport().inputVatMinor` بالقرش */
  totalInputMinor: number
}

const has = (v: string | null | undefined): boolean => typeof v === 'string' && v.trim().length > 0

/**
 * يحل دليل الخصم لقيد واحد من سجله المصدر. يعيد `null` إن لم يكن للمصدر سجل يُقرأ منه (يدوي/بلا مصدر/نوع لا ينمذجه السياق).
 */
function resolveEvidence(root: JournalEntry, ctx: VatEvidenceContext): { reference: string | null; reasons: VatEvidenceReason[] } | null {
  const supplierTax = (supplierId: number | null | undefined): string | null => (supplierId == null ? null : ctx.suppliers.find((s) => s.id === supplierId)?.taxNumber ?? null)
  const sourceId = root.sourceId
  switch (root.sourceType) {
    case 'purchase': {
      const rec = sourceId == null ? undefined : ctx.purchases.find((r) => r.id === sourceId)
      if (!rec) return { reference: null, reasons: ['record_not_found'] }
      const reasons: VatEvidenceReason[] = []
      if (!has(rec.supplierInvoiceNumber)) reasons.push('document_reference_missing')
      if (rec.supplierId == null) reasons.push('supplier_not_recorded')
      else if (!has(supplierTax(rec.supplierId))) reasons.push('supplier_tax_number_missing')
      return { reference: has(rec.supplierInvoiceNumber) ? rec.supplierInvoiceNumber!.trim() : null, reasons }
    }
    case 'car_purchase': {
      const rec = sourceId == null ? undefined : ctx.carPurchaseInvoices.find((r) => r.id === sourceId)
      if (!rec) return { reference: null, reasons: ['record_not_found'] }
      const reasons: VatEvidenceReason[] = []
      if (!has(rec.supplierInvoiceNo)) reasons.push('document_reference_missing')
      if (rec.supplierId == null) reasons.push('supplier_not_recorded')
      else if (!has(supplierTax(rec.supplierId))) reasons.push('supplier_tax_number_missing')
      return { reference: has(rec.supplierInvoiceNo) ? rec.supplierInvoiceNo!.trim() : null, reasons }
    }
    case 'project_cost': {
      const rec = sourceId == null ? undefined : ctx.projectCosts.find((r) => r.id === sourceId)
      if (!rec) return { reference: null, reasons: ['record_not_found'] }
      // المسار يشترط تأكيد الأهلية + مرجع المستند وقت الترحيل؛ غيابهما في سجل قديم يُعلَّم ولا يُملأ
      const reasons: VatEvidenceReason[] = []
      if (!has(rec.invoiceRef)) reasons.push('document_reference_missing')
      if (rec.supplierId == null) reasons.push('supplier_tax_number_not_captured')
      else if (!has(supplierTax(rec.supplierId))) reasons.push('supplier_tax_number_missing')
      return { reference: has(rec.invoiceRef) ? rec.invoiceRef!.trim() : null, reasons }
    }
    case 'payment_voucher': {
      const tx = ctx.custodyTxs.find((t) => t.journalEntryId === root.id)
      if (!tx) return null
      const reasons: VatEvidenceReason[] = []
      if (!has(tx.taxInvoiceRef)) reasons.push('document_reference_missing')
      reasons.push('supplier_tax_number_not_captured')
      return { reference: has(tx.taxInvoiceRef) ? tx.taxInvoiceRef!.trim() : null, reasons }
    }
    case 'sale':
      // ضريبة مدخلات المصروفات الداخلية لفاتورة البيع: النظام لا يحفظ لها مرجع مستند ضريبي ولا المورد
      return { reference: null, reasons: ['document_reference_missing', 'supplier_not_recorded'] }
    default:
      return null
  }
}

/**
 * يبني تقرير أدلة خصم المدخلات لفترة. يتبع القيود العاكسة إلى أصلها الاقتصادي، ويحسب أسهم كل قيد في
 * بند المدخلات بالتصنيف نفسه الذي يستعمله `vatReport` (فلا يختلف المجموع عنه بالقرش)، ثم يحل الدليل.
 */
export function vatInputEvidence(journal: readonly JournalEntry[], p: FinPeriod, ctx: VatEvidenceContext, vatCode = '2102'): VatInputEvidenceReport {
  const visible = journal.filter((e) => e.date <= p.to)
  const byId = new Map(visible.map((e) => [e.id, e]))
  const rootOf = economicRootEntryResolver(visible)
  const items: VatEvidenceItem[] = []
  let reductions = 0
  for (const e of visible) {
    if (e.date < p.from || e.date > p.to || e.sourceType === 'opening') continue
    let credit = 0, debit = 0
    for (const l of e.lines) { if (l.accountCode !== vatCode) continue; credit += l.credit; debit += l.debit }
    if (credit === 0 && debit === 0) continue
    const root = rootOf(e) ?? e
    // التعريف نفسه الذي يستعمله vatReport (عهدة بالأصل الاقتصادي، وقفزات العكس للمصدر المختلط) — فلا يختلف المجموع
    const custody = isCustodyInputVatOrigin(root)
    const box: VatBox = custody ? 'input' : vatBoxOf(root.sourceType)
    const sides = classifyVatSides(box, { debit, credit }, reversalHopsOf(e, byId))
    if (sides.input === 0) continue
    if (sides.input < 0) { reductions += sides.input; continue }
    const evidence = resolveEvidence(root, ctx)
    const reasons: VatEvidenceReason[] = evidence ? [...evidence.reasons] : ['no_source_document']
    if (ctx.businessCanRecoverInputTax === false) reasons.push('business_not_eligible')
    const status: VatEvidenceStatus = reasons.includes('no_source_document') || reasons.includes('record_not_found') ? 'unverifiable' : reasons.length === 0 ? 'documented' : 'needs_review'
    items.push({ entryId: e.id, date: e.date, sourceType: root.sourceType ?? null, label: vatSourceLabel(root.sourceType), inputMinor: sides.input, documentReference: evidence?.reference ?? null, status, reasons })
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || a.entryId - b.entryId)
  const documentedMinor = items.filter((i) => i.status === 'documented').reduce((s, i) => s + i.inputMinor, 0)
  const needsReviewMinor = items.filter((i) => i.status === 'needs_review').reduce((s, i) => s + i.inputMinor, 0)
  const unverifiableMinor = items.filter((i) => i.status === 'unverifiable').reduce((s, i) => s + i.inputMinor, 0)
  return { items, documentedMinor, needsReviewMinor, unverifiableMinor, reductionsMinor: reductions, totalInputMinor: documentedMinor + needsReviewMinor + unverifiableMinor + reductions }
}
