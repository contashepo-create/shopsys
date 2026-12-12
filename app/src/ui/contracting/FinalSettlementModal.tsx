/**
 * 1.0.81 (د3) — نافذة التسوية الختامية للمشروع: عرض حيّ لأرقام الدفتر، بنود استقطاع مرتبطة
 * بمستندات مرحَّلة، موانع الاعتماد، حفظ المسودة، الاعتماد (يُنهي المشروع)، والطباعة.
 * المسودة لا تُغيّر شيئًا؛ الاعتماد وحده يُقفل المشروع — ولا قيد جديد في أي حالة.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useDataStore, useRawDataStore } from '../../data/repo.ts'
import { ProjectCommitUnconfirmedError, withFinalSettlementCommit } from '../../data/projectExtractCommit.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor, toMinor } from '../../core/money.ts'
import { todayLocalIso } from '../../core/time.ts'
import { dateInClosedYear, fiscalYearsForBranch } from '../../core/fiscal.ts'
import { reopenedFinalExtractIds } from '../../core/finalExtractReopen.ts'
import { FINAL_SETTLEMENT_DEDUCTION_KIND_LABELS, FINAL_SETTLEMENT_STATUS_LABELS, finalSettlementBlockers, finalSettlementStatement, validateFinalSettlementDeductions, type FinalSettlementDeduction, type FinalSettlementEvidence } from '../../core/finalSettlement.ts'
import { Btn, Field, inputCls, Modal, useToast } from '../components/ui.tsx'
import { DocOutcome } from '../components/DocSection.tsx'
import { openPrintPreview } from '../components/printPreviewStore.ts'
import { renderFinalSettlementHtml } from '../print/printFinalSettlement.ts'

interface DraftRow { key: number; labelAr: string; amount: string; evidenceKey: string }
let rowSeq = 0

export function FinalSettlementModal({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const data = useDataStore()
  const app = useAppStore()
  const toast = useToast()
  const project = data.projects.find((row) => row.id === projectId)
  const view = useMemo(() => (project ? data.getProjectFinalSettlement(projectId) : null), [data, project, projectId])
  const record = view?.settlement ?? null
  const approved = record?.status === 'approved'
  const cur = getCountry(app.setup.countryCode ?? 'EG')?.currency ?? { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
  const fmt = (minor: number) => `${formatMinor(minor, cur, false)} ${cur.symbol}`

  const [date, setDate] = useState(record?.date ?? todayLocalIso())
  const [notes, setNotes] = useState(record?.notes ?? '')
  const [rows, setRows] = useState<DraftRow[]>(() => (record?.deductions ?? []).map((row) => ({ key: ++rowSeq, labelAr: row.labelAr, amount: formatMinor(row.amountMinor, cur, false), evidenceKey: evidenceKey(row.evidence) })))
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    // بعد الحفظ/الاعتماد تعاد مزامنة النموذج مع السجل المخزَّن
    setDate(record?.date ?? todayLocalIso()); setNotes(record?.notes ?? '')
    setRows((record?.deductions ?? []).map((row) => ({ key: ++rowSeq, labelAr: row.labelAr, amount: formatMinor(row.amountMinor, cur, false), evidenceKey: evidenceKey(row.evidence) })))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record?.id, record?.status, record?.createdAt])

  const branch = data.branches.find((row) => row.id === data.activeBranchId)
  const closedYear = date ? dateInClosedYear(date, fiscalYearsForBranch(app.fiscalYears, branch?.id ?? null, Boolean(branch?.isMain))) : null
  const draftDeductions = useMemo<Omit<FinalSettlementDeduction, 'id'>[]>(() => rows.map((row) => {
    const option = view?.evidenceOptions.find((o) => o.key === row.evidenceKey)
    return { labelAr: row.labelAr, amountMinor: toMinor(row.amount, cur.decimals), evidence: option ? evidenceFrom(option) : { kind: 'journal_entry', journalEntryId: -1 } }
  }), [rows, view, cur.decimals])
  const deductionErrors = useMemo(() => (view ? validateFinalSettlementDeductions(draftDeductions, view.evidenceOptions) : []), [view, draftDeductions])
  // لقطة حيّة بالاستقطاعات المعروضة (لتطابق ما سيُثبَّت) + الموانع كاملة بتاريخ النموذج
  const liveSnapshot = useMemo(() => (view ? finalSettlementStatement({
    contractOriginalMinor: view.snapshot.contractOriginalMinor,
    changeOrders: data.changeOrders.filter((row) => row.projectId === projectId),
    extracts: data.projectExtracts.filter((row) => row.projectId === projectId),
    retentionHeldMinor: view.snapshot.retentionHeldMinor, retentionReleasedMinor: view.snapshot.retentionReleasedMinor, retentionRemainingMinor: view.snapshot.retentionRemainingMinor,
    advances: data.clientAdvances.filter((row) => row.projectId === projectId), advanceRefunds: data.clientAdvanceRefunds.filter((row) => row.projectId === projectId),
    clientPaidMinor: view.snapshot.clientPaidMinor, documentedGrossMinor: view.snapshot.documentedGrossMinor, deductions: draftDeductions,
    reopenedFinalIds: [...reopenedFinalExtractIds(data.finalExtractReopens)],
  }) : null), [view, data, projectId, draftDeductions])
  const blockers = useMemo(() => {
    if (!view || !liveSnapshot) return []
    const base = view.blockers.filter((row) => row.code !== 'closed_year' && row.code !== 'deduction_invalid' && row.code !== 'bad_date')
    return [...base, ...finalSettlementBlockers({ snapshot: liveSnapshot, settlementDate: date, closedYearName: closedYear?.nameAr ?? null, deductionErrors })]
  }, [view, liveSnapshot, date, closedYear, deductionErrors])

  if (!project || !view) return <Modal open onClose={onClose} title="التسوية الختامية"><p role="alert">لم يعد المشروع متاحًا — أغلق النافذة وراجع البيانات.</p></Modal>
  const snapshot = approved && record?.approvalSnapshot ? record.approvalSnapshot : liveSnapshot!

  const close = () => { if (!pending.current) onClose() }
  const saveDraft = async () => {
    if (pending.current) return
    pending.current = true; setSaving(true)
    try {
      const saved = await withFinalSettlementCommit(projectId, view.fingerprint, () => useRawDataStore.getState().saveFinalSettlementDraft(projectId, { date, notes, deductions: draftDeductions }))
      toast.show(`حُفظت مسودة التسوية الختامية ${saved.number} — لا تتغير حالة المشروع حتى الاعتماد`)
    } catch (e) { toast.show(e instanceof ProjectCommitUnconfirmedError ? 'حُفظت المسودة محليًا لكن تعذر تأكيد الحفظ — راجع التسوية قبل أي محاولة أخرى' : (e as Error).message, 'error') }
    finally { pending.current = false; setSaving(false) }
  }
  const approve = async () => {
    if (pending.current) return
    if (!record || record.status !== 'draft') { toast.show('احفظ المسودة أولًا ثم اعتمدها', 'error'); return }
    pending.current = true; setSaving(true)
    try {
      const result = await withFinalSettlementCommit(projectId, view.fingerprint, () => useRawDataStore.getState().approveFinalSettlement(projectId, view.fingerprint))
      toast.show(`اعتُمدت التسوية الختامية ${result.number} — ${result.projectStatusAtApproval === 'completed' ? 'المشروع كان مكتملًا بتحصيل المحتجز' : 'أُقفل المشروع بهذه التسوية'}`)
    } catch (e) { toast.show(e instanceof ProjectCommitUnconfirmedError ? 'اعتُمدت التسوية محليًا لكن تعذر تأكيد الحفظ — راجع المشروع قبل أي محاولة أخرى' : (e as Error).message, 'error') }
    finally { pending.current = false; setSaving(false) }
  }
  const removeDraft = () => {
    try { useRawDataStore.getState().deleteFinalSettlementDraft(projectId); toast.show('حُذفت مسودة التسوية الختامية') }
    catch (e) { toast.show((e as Error).message, 'error') }
  }
  const print = () => {
    if (!record) { toast.show('احفظ التسوية أولًا ثم اطبعها', 'error'); return }
    const build = () => renderFinalSettlementHtml({ shopName: app.setup.shopName || 'المنشأة', logoDataUrl: app.receipt.logoDataUrl, printedBy: app.setup.ownerName || 'المالك', settings: app.reportPrint, project, settlement: record, currency: cur.symbol, fmt: (minor) => formatMinor(minor, cur, false) })
    try { openPrintPreview({ html: build(), rebuild: build, wide: true, title: `معاينة التسوية الختامية ${record.number}` }) } catch (error) { toast.show(error instanceof Error ? error.message : 'تعذرت معاينة المستند', 'error') }
  }

  const numbers: [string, number][] = [
    ['العقد الفعلي', snapshot.contractEffectiveMinor], ['أوامر تغيير معلّقة', snapshot.changeOrdersPendingMinor], ['صافي الأعمال المستخلصة', snapshot.executedNetMinor],
    ['ضريبة محصَّلة', snapshot.vatChargedMinor], ['محتجز مخصوم', snapshot.retentionHeldMinor], ['مُفرج عنه', snapshot.retentionReleasedMinor], ['محتجز قائم', snapshot.retentionRemainingMinor],
    ['صافي الدفعات المقدمة', snapshot.advancesRemainingMinor], ['ذمة العميل من المستخلصات', snapshot.clientOutstandingMinor], ['مدفوعات العميل', snapshot.clientPaidMinor],
    ['التوثيق الصادر', snapshot.documentedGrossMinor], ['غير موثَّق', snapshot.undocumentedGrossMinor], ['الإشعارات الدائنة', snapshot.creditNoticesMinor],
    ['استقطاعات موثّقة', snapshot.deductionsMinor], ['الرصيد المستحق على العميل', snapshot.balanceDueFromClientMinor],
  ]
  const optionLabel = (option: { kind: FinalSettlementDeduction['evidence']['kind']; labelAr: string; maxMinor: number }) => `${FINAL_SETTLEMENT_DEDUCTION_KIND_LABELS[option.kind]} — ${option.labelAr} (حتى ${fmt(option.maxMinor)})`

  return (
    <Modal open onClose={close} title={record ? `التسوية الختامية ${record.number} — ${project.nameAr}` : `تسوية ختامية — ${project.nameAr}`} subtitle="مستند جمعي بأرقام الدفتر: المسودة للمراجعة، والاعتماد وحده يُنهي المشروع — لا قيد جديد" wide>
      <div className="space-y-4 text-sm" data-final-settlement>
        <div className={`rounded-xl border p-3 text-[13px] font-bold ${approved ? 'bg-emerald-500/5 border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/5 border-amber-500/30 text-amber-700 dark:text-amber-300'}`} role="status">
          {approved ? `${FINAL_SETTLEMENT_STATUS_LABELS.approved} — اعتُمدت في ${record!.approvedAt?.slice(0, 10)} بواسطة ${record!.approvedBy}${record!.projectStatusAtApproval === 'completed' ? ' (كان مكتملًا بتحصيل المحتجز)' : ''}` : record ? FINAL_SETTLEMENT_STATUS_LABELS.draft : 'لا تسوية بعد — املأ النموذج واحفظ المسودة للمراجعة'}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[12px]">
          {numbers.map(([label, value]) => <div key={label} className="flex justify-between gap-2 rounded-lg bg-slate-500/5 px-2.5 py-1.5"><span className="text-slate-500">{label}</span><b className="font-mono" data-fs-number={label}>{fmt(value)}</b></div>)}
        </div>
        <p className="text-[11.5px] text-slate-500">عدد المستخلصات {snapshot.extractsCount} · آخر مستخلص {snapshot.lastExtractDate ?? '—'} · {snapshot.hasFinalExtract ? (snapshot.finalReopened ? 'الختامي مُعاد فتحه — يلزم ختامي جديد' : 'يوجد مستخلص ختامي') : 'لا مستخلص ختامي'} · المحتجز القائم يُضاف إلى ذمة العميل في الرصيد المستحق</p>

        {blockers.length > 0 && !approved && (
          <ul role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3 text-[12.5px] text-rose-700 dark:text-rose-300 list-disc list-inside space-y-1">
            {blockers.map((row) => <li key={row.code}>{row.message}</li>)}
          </ul>
        )}

        <div className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
          <div className="flex items-center justify-between px-3 py-2"><b>بنود الاستقطاع (غرامات/خصومات) — كل بند بمستند مرحَّل قائم</b>{!approved && <Btn variant="soft" disabled={saving} onClick={() => setRows((prev) => [...prev, { key: ++rowSeq, labelAr: '', amount: '', evidenceKey: view.evidenceOptions[0]?.key ?? '' }])}>إضافة بند</Btn>}</div>
          {rows.length === 0 && <p className="px-3 py-2 text-slate-500">لا بنود استقطاع.</p>}
          {rows.map((row, index) => (
            <div key={row.key} className="grid grid-cols-1 sm:grid-cols-[1fr_160px_1.6fr_auto] gap-2 px-3 py-2 items-end" data-fs-deduction>
              <Field label="وصف البند"><input aria-label="وصف بند الاستقطاع" disabled={approved || saving} value={row.labelAr} onChange={(e) => patchRow(row.key, { labelAr: e.target.value })} className={inputCls} placeholder="غرامة تأخير…" /></Field>
              <Field label="المبلغ (مطروح)"><input aria-label="مبلغ الاستقطاع" disabled={approved || saving} value={row.amount} onChange={(e) => patchRow(row.key, { amount: e.target.value })} inputMode="decimal" className={inputCls} dir="ltr" /></Field>
              <Field label="المستند المرجعي" hint="إشعار دائن على مستخلص · أمر تغيير مخفِّض معتمد/مستخلص · قيد يدوي دائن للعميل 1104">
                <select aria-label="مستند الاستقطاع" disabled={approved || saving} value={row.evidenceKey} onChange={(e) => patchRow(row.key, { evidenceKey: e.target.value })} className={inputCls}>
                  {view.evidenceOptions.length === 0 && <option value="">لا مستندات متاحة</option>}
                  {view.evidenceOptions.map((option) => <option key={option.key} value={option.key}>{optionLabel(option)}</option>)}
                </select>
              </Field>
              {!approved && <Btn variant="ghost" disabled={saving} onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))} title="حذف البند">حذف</Btn>}
              {deductionErrors.filter((message) => message.startsWith(`بند ${index + 1}:`)).map((message) => <p key={message} role="alert" className="text-[11.5px] text-rose-600 sm:col-span-4">{message}</p>)}
            </div>
          ))}
        </div>

        <Field label="تاريخ التسوية" hint="لا يكون في المستقبل ولا داخل سنة مالية مقفلة"><input aria-label="تاريخ التسوية" type="date" max={todayLocalIso()} disabled={approved || saving} value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} /></Field>
        <Field label="ملاحظات"><textarea aria-label="ملاحظات التسوية" rows={2} disabled={approved || saving} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} /></Field>
        <DocOutcome>الأثر: <b>لا قيد</b> عند حفظ المسودة أو اعتماد التسوية — كل استقطاع أُثِّر لحظة فرضه بمستنده. <b>الاعتماد</b> وحده يثبّت اللقطة ويحوّل المشروع إلى «مكتمل» إن لم يكن مكتملًا بتحصيل المحتجز.</DocOutcome>
        <div className="flex flex-wrap justify-end gap-2">
          {record && !approved && <Btn variant="danger" disabled={saving} onClick={removeDraft}>حذف المسودة</Btn>}
          <Btn variant="ghost" disabled={saving} onClick={close}>إغلاق</Btn>
          <Btn variant="soft" disabled={saving || !record} onClick={print}>طباعة</Btn>
          {!approved && <Btn variant="soft" disabled={saving} onClick={() => void saveDraft()}>حفظ المسودة</Btn>}
          {!approved && <Btn data-fs-approve disabled={saving || blockers.length > 0 || !record} onClick={() => void approve()}>اعتماد التسوية وإقفال المشروع</Btn>}
        </div>
      </div>
    </Modal>
  )

  function patchRow(key: number, patch: Partial<DraftRow>) { setRows((prev) => prev.map((row) => row.key === key ? { ...row, ...patch } : row)) }
}

function evidenceKey(evidence: FinalSettlementEvidence): string {
  switch (evidence.kind) { case 'credit_notice': return `credit_notice:${evidence.journalEntryId}`; case 'change_order': return `change_order:${evidence.changeOrderId}`; case 'journal_entry': return `journal_entry:${evidence.journalEntryId}` }
}
function evidenceFrom(option: { kind: FinalSettlementDeduction['evidence']['kind']; refId: number; journalEntryId?: number }): FinalSettlementEvidence {
  switch (option.kind) { case 'credit_notice': return { kind: 'credit_notice', extractId: option.refId, journalEntryId: option.journalEntryId ?? -1 }; case 'change_order': return { kind: 'change_order', changeOrderId: option.refId }; case 'journal_entry': return { kind: 'journal_entry', journalEntryId: option.refId } }
}
