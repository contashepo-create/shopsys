import { useLayoutEffect, useRef, useState } from 'react'
import type { ProjectExtract } from '../../data/repo.ts'
import { planProjectCreditAmounts, projectCreditEvidence } from '../../core/projectCreditAllocation.ts'
import type { ProjectRefundQuantity } from '../../core/projectRefundQuantities.ts'
import { Btn, Field, inputCls } from '../components/ui.tsx'
import { TreasuryPicker } from '../components/TreasuryPicker.tsx'
import { useSupervisorApproval } from '../components/SupervisorPinDialog.tsx'

/** إشعار بكميات شريحة المستخلص؛ لا يستنتج كمية من المستخلصات القديمة. */
export function ProjectExtractCreditBox({ extract, currencySymbol, fmt, terminalOriginal, hasRetentionRelease, hasDocumentationInvoice, requireCreditNoteEvidence = false, onSubmit }: {
  extract: ProjectExtract
  currencySymbol: string
  fmt: (minor: number) => string
  terminalOriginal?: { transactionId: string; terminalName: string }
  hasRetentionRelease: boolean
  hasDocumentationInvoice: boolean
  /** السعودية: مرجع الإشعار الضريبي إلزامي عند عكس ضريبة، ودليل التسوية إلزامي عند الرد النقدي */
  requireCreditNoteEvidence?: boolean
  onSubmit: (args: { amountMinor: number; quantities: ProjectRefundQuantity[]; restoredAdvanceMinor?: number; mode: 'cash' | 'customer_credit'; treasury: string; reason: string; approvedBy?: string; terminalRefund?: { originalTransactionId: string; providerReference: string }; evidence: { taxNoticeReference: string | null; originalDocumentReference: string | null; settlementReference: string | null }; isCurrent: () => boolean }) => void
}) {
  const [quantities, setQuantities] = useState<Record<number, string>>({})
  const [mode, setMode] = useState<'cash' | 'customer_credit'>('cash')
  const [treasury, setTreasury] = useState('1101')
  const [reason, setReason] = useState('')
  const [reference, setReference] = useState('')
  const [taxNotice, setTaxNotice] = useState('')
  const [originalDoc, setOriginalDoc] = useState('')
  const [settlement, setSettlement] = useState('')
  const [confirmZeroAdvance, setConfirmZeroAdvance] = useState(false)
  const [approvalError, setApprovalError] = useState('')
  const mounted = useRef(false)
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const signature = JSON.stringify({ extract, quantities, mode, treasury, reason, reference, taxNotice, originalDoc, settlement, confirmZeroAdvance, terminalOriginal, hasRetentionRelease, hasDocumentationInvoice, requireCreditNoteEvidence })
  const latestSignature = useRef(signature)
  useLayoutEffect(() => { latestSignature.current = signature }, [signature])
  const approval = useSupervisorApproval()
  const lines = extract.lines ?? []
  const selected = lines.filter(line => (quantities[line.boqItemId] ?? '').trim() !== '').map(line => ({ boqItemId: line.boqItemId, qty: Number(quantities[line.boqItemId]) }))
  let error = '', preview: ReturnType<typeof planProjectCreditAmounts> | null = null
  try {
    if ((extract.advanceRecoveryMinor ?? 0) > 0 && !extract.advanceAllocations?.length) throw new Error('توزيع استرداد المقدمة غير مثبت — راجع التاريخ')
    if (extract.totals.retentionMinor > 0 && hasRetentionRelease) throw new Error('سبق تحصيل محتجز المشروع بلا توزيع مثبت على المستخلصات — راجع تسوية المحتجز')
    if (hasDocumentationInvoice) throw new Error('توجد فاتورة توثيق للمشروع — راجع تسوية المستندات قبل الإشعار')
    if (!lines.length) throw new Error('المستخلص بلا بنود كمية مثبتة — راجع التاريخ')
    const previous = projectCreditEvidence(extract.refunds ?? [])
    if (selected.length) {
      preview = planProjectCreditAmounts({ lines, totals: extract.totals, refunds: previous, refundedMinor: extract.refundedMinor ?? 0, refundedTaxMinor: extract.refundedTaxMinor ?? 0, selected })
      if ((extract.advanceRecoveryMinor ?? 0) > 0 && preview.amountMinor + (extract.refundedMinor ?? 0) > extract.totals.dueMinor - (extract.advanceRecoveryMinor ?? 0)) throw new Error('المتبقي من المستخلص لا يغطي المقدمة المستردة — يلزم تسوية المقدمة قبل الإشعار')
    }
  } catch (err) { error = err instanceof Error ? err.message : 'تعذرت معاينة الإشعار' }
  // دليل الإشعار: المرجع الضريبي يظهر فقط حين يعكس الإشعار ضريبة؛ مرجع رد الماكينة دليل تسوية إن تُرك حقل التسوية فارغاً.
  const reversesTax = (preview?.taxShareMinor ?? 0) > 0
  const settlementEvidence = settlement.trim() || (mode === 'cash' && terminalOriginal ? reference.trim() : '')
  const missingEvidence = requireCreditNoteEvidence && ((reversesTax && !taxNotice.trim()) || (mode === 'cash' && !settlementEvidence))
  const submit = () => {
    if (!preview || error || !reason.trim() || ((extract.advanceRecoveryMinor ?? 0) > 0 && !confirmZeroAdvance) || missingEvidence) return
    const amountMinor = preview.amountMinor
    const evidence = { taxNoticeReference: reversesTax ? taxNotice.trim() || null : null, originalDocumentReference: originalDoc.trim() || null, settlementReference: settlementEvidence || null }
    setApprovalError('')
    approval.request(approvedBy => {
      if (!mounted.current) return
      if (latestSignature.current !== signature) {
        setApprovalError('تغيرت بيانات الإشعار أثناء انتظار الاعتماد — راجعها واطلب الموافقة مجدداً')
        return
      }
      onSubmit({ amountMinor, quantities: selected, ...((extract.advanceRecoveryMinor ?? 0) > 0 ? { restoredAdvanceMinor: 0 } : {}), mode, treasury, reason: reason.trim(), approvedBy, evidence, isCurrent: () => mounted.current && latestSignature.current === signature, ...(mode === 'cash' && terminalOriginal ? { terminalRefund: { originalTransactionId: terminalOriginal.transactionId, providerReference: reference.trim() } } : {}) })
    })
  }
  return <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.04] p-4 space-y-3" data-project-quantity-refund>
    <p className="text-xs text-slate-500">اختر كمية البند المردودة من شريحة هذا المستخلص. لا تتغير كمية الحصر الفعلي تلقائياً، وتُراجع تسوية الختامي مستقلة.</p>
    {lines.map(line => <Field key={line.boqItemId} label={`كمية الرد — ${line.code} ${line.descriptionAr}`}>
      <input aria-label={`كمية الرد ${line.code}`} className={inputCls} type="number" min="0" step="0.001" value={quantities[line.boqItemId] ?? ''} onChange={e => setQuantities(previous => ({ ...previous, [line.boqItemId]: e.target.value }))} />
      <span className="text-xs text-slate-500">شريحة المستخلص: {line.prevExecutedQty != null && line.newExecutedQty != null ? (Math.round(line.newExecutedQty * 1000) - Math.round(line.prevExecutedQty * 1000)) / 1000 : 'غير مثبتة'} {line.unit ?? ''}</span>
    </Field>)}
    {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
    {approvalError && <p role="alert" className="text-xs text-rose-700">{approvalError}</p>}
    {preview && !error && <p className="text-sm font-bold" data-project-refund-amount>قيمة الأعمال {fmt(preview.grossMinor)} · الضريبة {fmt(preview.taxShareMinor)} · عكس المحتجز {fmt(preview.retentionMinor)} · المبلغ {fmt(preview.amountMinor)} {currencySymbol}</p>}
    {(extract.advanceRecoveryMinor ?? 0) > 0 && <label className="flex items-start gap-2 text-xs text-amber-700"><input type="checkbox" checked={confirmZeroAdvance} onChange={e => setConfirmZeroAdvance(e.target.checked)} /> <span>أختار صفرًا للمقدمة المعادة: تبقى المقدمة المستردة كما هي، ويُرد مبلغ الإشعار للعميل. إعادة مبلغ موجب إلى المقدمة غير متاحة بعد.</span></label>}
    <Field label="سبب الإشعار"><input aria-label="سبب الإشعار" value={reason} onChange={e => setReason(e.target.value)} className={inputCls} /></Field>
    {reversesTax && <Field label={requireCreditNoteEvidence ? 'مرجع الإشعار الضريبي الصادر للعميل (إلزامي — يعكس الإشعار ضريبة مخرجات)' : 'مرجع الإشعار الضريبي الصادر للعميل (اختياري)'}><input aria-label="مرجع الإشعار الضريبي" value={taxNotice} onChange={e => setTaxNotice(e.target.value)} className={inputCls} placeholder="رقم الإشعار الدائن/المستند الضريبي" /></Field>}
    <Field label="مرجع الفاتورة الضريبية/المستند الأصلي (اختياري)"><input aria-label="مرجع المستند الأصلي" value={originalDoc} onChange={e => setOriginalDoc(e.target.value)} className={inputCls} placeholder="رقم الفاتورة الضريبية الذي يشير إليه الإشعار" /></Field>
    {mode === 'cash' && <Field label={requireCreditNoteEvidence ? 'دليل التسوية — حوالة/شيك/مرجع رد الماكينة (إلزامي)' : 'دليل التسوية — حوالة/شيك/مرجع رد الماكينة (اختياري)'}><input aria-label="دليل التسوية" value={settlement} onChange={e => setSettlement(e.target.value)} className={inputCls} placeholder={terminalOriginal ? 'يُستخدم مرجع رد الماكينة إن تُرك فارغاً' : 'رقم الحوالة أو الشيك'} /></Field>}
    {missingEvidence && <p role="alert" className="text-xs text-rose-700">{reversesTax && !taxNotice.trim() ? 'إشعار يعكس ضريبة مخرجات يشترط مرجع الإشعار الضريبي الصادر للعميل' : 'رد نقدي يشترط دليل التسوية (حوالة/شيك/مرجع رد الماكينة)'}</p>}
    <div className="flex gap-2"><Btn variant={mode === 'cash' ? 'primary' : 'ghost'} onClick={() => setMode('cash')}>رد نقدي / تحويل</Btn><Btn variant={mode === 'customer_credit' ? 'primary' : 'ghost'} onClick={() => setMode('customer_credit')}>على حساب العميل</Btn></div>
    {mode === 'cash' && (terminalOriginal ? <Field label={`مرجع رد الماكينة — ${terminalOriginal.terminalName}`}><input aria-label="مرجع رد الماكينة" className={inputCls} value={reference} onChange={e => setReference(e.target.value)} /></Field> : <Field label="الرد من"><TreasuryPicker value={treasury} onChange={setTreasury} operation="refund" compact /></Field>)}
    {approval.willAskPin && <p className="text-xs text-amber-700">سيُطلب اعتماد مشرف أو المالك.</p>}
    <Btn onClick={submit} disabled={!preview || !!error || !reason.trim() || ((extract.advanceRecoveryMinor ?? 0) > 0 && !confirmZeroAdvance) || missingEvidence}>تنفيذ إشعار الكميات</Btn>
    {approval.dialog}
  </div>
}
