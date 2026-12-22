/**
 * لوحة تسويات مصروفات فاتورة الشراء — لكل مصروف وحده: حالته (مدفوع/مستحق/ملغى/مسترد)،
 * تسوياته السابقة بمستنداتها وأدلتها، ونموذج تسوية جديدة يعاين القيد قبل التأكيد
 * (عكس استحقاق / استرداد إلى خزينة محددة / تخفيض دين المورد) مع مرجع المستند
 * والإشعار الضريبي عند عكس ضريبة مدخلات. لا تُعدَّل الفاتورة ولا مصروفاتها الأخرى.
 */
import { useMemo, useState } from 'react'
import { useDataStore, useRawDataStore, type PurchaseExpenseReversal, type PurchaseInvoice } from '../../data/repo.ts'
import type { JournalEntry } from '../../core/ledger.ts'
import { buildSimpleDocModel, type InvoiceTemplate } from '../../core/receipt.ts'
import { printModelWithTemplate } from '../print/printDoc.ts'
import { resolveDocumentPrintSettings } from '../print/branchPrint.ts'
import { PrintTemplateModal } from './PrintTemplateModal.tsx'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor } from '../../core/money.ts'
import { planPurchaseExpenseReversal, PURCHASE_EXPENSE_REVERSAL_MODE_LABELS, type PurchaseExpenseReversalMode, type PriorReversalLike, type PurchaseExpenseReversalPlan } from '../../core/purchaseExpenseReversal.ts'
import { ACCOUNT_NAMES } from '../pages/accountNames.ts'
import { Field, inputCls } from './ui.tsx'
import { TreasuryPicker } from './TreasuryPicker.tsx'

interface Props {
  purchase: PurchaseInvoice
  busy: boolean
  onCommitted?: () => void
}

const MODE_ORDER: PurchaseExpenseReversalMode[] = ['cancel_payable', 'refund_treasury', 'supplier_credit']
type Plan = PurchaseExpenseReversalPlan

/** قيد المصروف الأصلي: قيد الفاتورة، أو قيد اللاحق المستقل (يُطلب وحده دون تكرار). */
function originEntryFor(purchase: PurchaseInvoice, journal: JournalEntry[], expenseIndex: number) {
  const expense = purchase.expenses[expenseIndex]
  if (!expense) return null
  if (expense.late) {
    const prefix = `مصروف لاحق «${expense.nameAr}» على فاتورة الشراء ${purchase.invoiceNumber}`
    const matches = journal.filter(row => row.sourceType === 'purchase' && row.sourceId === purchase.id && typeof row.description === 'string' && row.description.startsWith(prefix))
    return matches.length === 1 ? matches[0] : null
  }
  return journal.find(row => row.id === purchase.journalEntryId) ?? null
}

export function PurchaseExpenseReversalsPanel({ purchase, busy, onCommitted }: Props) {
  const { journal, purchaseExpensePayables, purchaseExpenseReversals, items, treasuries, suppliers, reversePurchaseExpense } = useDataStore()
  const { setup } = useAppStore()
  const country = setup.countryCode ? getCountry(setup.countryCode) : undefined
  const cur = country?.currency || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
  const fmt = (minor: number) => formatMinor(minor, cur, false)
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const [mode, setMode] = useState<PurchaseExpenseReversalMode>('cancel_payable')
  const [amount, setAmount] = useState('')
  const [treasury, setTreasury] = useState('')
  const [evidence, setEvidence] = useState('')
  const [taxNotice, setTaxNotice] = useState('')
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [printTarget, setPrintTarget] = useState<PurchaseExpenseReversal | null>(null)
  const { appUsers, currentUserId } = useRawDataStore()

  const reversalRows = useMemo(() => purchaseExpenseReversals.filter(row => row.purchaseId === purchase.id).sort((a, b) => a.id - b.id), [purchaseExpenseReversals, purchase.id])

  /** المعاينة تُحسب بالنواة نفسها التي سترحّل؛ أي رفض يظهر نصه قبل الكتابة. */
  const preview: { plan: Plan } | { error: string } | null = useMemo(() => {
    if (openIndex == null) return null
    const expense = purchase.expenses[openIndex]
    const origin = originEntryFor(purchase, journal, openIndex)
    if (!expense || !origin) return { error: 'تعذر إثبات القيد الأصلي لهذا المصروف في نطاق الفرع الحالي' }
    const payableRows = purchaseExpensePayables.filter(row => row.purchaseId === purchase.id && row.expenseIndex === openIndex)
    if (payableRows.length > 1) return { error: 'سجلات استحقاق متعددة لهذا المصروف — يلزم مراجعة' }
    const payable = payableRows[0] ?? null
    const prior: PriorReversalLike[] = reversalRows.filter(row => row.expenseIndex === openIndex).map(row => ({ id: row.id, journalEntryId: row.journalEntryId, mode: row.mode, amountMinor: row.amountMinor, baseMinor: row.baseMinor, taxMinor: row.taxMinor }))
    const parsedAmount = amount.trim() === '' ? undefined : Number(amount)
    if (parsedAmount !== undefined && (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0)) return { error: 'أدخل مبلغاً صحيحاً بالوحدة الصغرى أو اتركه فارغاً لكل المتاح' }
    try {
      const plan = planPurchaseExpenseReversal({
        purchase, expenseIndex: openIndex, originEntry: origin, payable,
        items: items.map(item => ({ id: item.id, stockQty: item.stockQty, costMinor: item.costMinor, stockValueMinor: item.stockValueMinor })),
        priorReversals: prior, mode, amountMinor: parsedAmount, treasury: treasury || undefined,
      })
      return { plan: plan as Plan }
    } catch (cause) {
      return { error: cause instanceof Error ? cause.message : 'تعذر حساب المعاينة' }
    }
  }, [openIndex, purchase, journal, purchaseExpensePayables, reversalRows, items, amount, mode, treasury])

  const openForm = (expenseIndex: number) => {
    setOpenIndex(expenseIndex)
    setAmount('')
    setEvidence('')
    setTaxNotice('')
    setReason('')
    setConfirmed(false)
    setError(null)
    const expense = purchase.expenses[expenseIndex]
    const payable = purchaseExpensePayables.find(row => row.purchaseId === purchase.id && row.expenseIndex === expenseIndex)
    if (expense?.paidBy === 'payable' && payable && payable.paidMinor - (payable.refundedMinor ?? 0) <= 0) setMode('cancel_payable')
    else if (expense?.paidBy === 'supplier') setMode('supplier_credit')
    else setMode('refund_treasury')
  }

  const submit = () => {
    if (openIndex == null || busy) return
    setError(null)
    const parsedAmount = amount.trim() === '' ? undefined : Number(amount)
    let committed = false
    try {
      reversePurchaseExpense({ purchaseId: purchase.id, expenseIndex: openIndex, mode, amountMinor: parsedAmount, treasury: (treasury || undefined) as never, evidenceReference: evidence.trim(), taxNoticeReference: taxNotice.trim() || null, reason: reason.trim(), confirmed })
      committed = true
    } catch (cause) {
      setError(committed ? 'سُجّلت التسوية محلياً لكن تعذر تأكيد حفظها؛ راجع القيد قبل إعادة المحاولة' : cause instanceof Error ? cause.message : 'تعذر تسجيل التسوية')
      return
    }
    setOpenIndex(null)
    onCommitted?.()
  }

  /** مستند الطباعة للتسوية: سطر لكل طرف من القيد العكسي، والأدلة والسبب في الحاشية. */
  const buildReversalModel = (row: PurchaseExpenseReversal) => {
    const entry = journal.find(candidate => candidate.id === row.journalEntryId)
    const settings = resolveDocumentPrintSettings(purchase)
    return buildSimpleDocModel({
      docTitle: `تسوية مصروف شراء — ${PURCHASE_EXPENSE_REVERSAL_MODE_LABELS[row.mode]}`,
      invoiceNumber: row.number,
      refCode: purchase.refCode ?? '',
      dateIso: row.date,
      partyLabel: `${suppliers.find(supplier => supplier.id === purchase.supplierId)?.nameAr ?? 'شراء نقدي'} · ${row.beneficiaryName}`,
      paymentLabel: row.treasury ? `إلى ${treasuries.find(candidate => candidate.code === row.treasury)?.nameAr ?? row.treasury}` : row.mode === 'cancel_payable' ? 'عكس استحقاق غير مسدد — بلا نقد' : 'تخفيض دين المورد — بلا نقد',
      rows: (entry?.lines ?? []).map(line => ({ nameAr: `${line.debit > 0 ? 'مدين' : 'دائن'} ${ACCOUNT_NAMES[line.accountCode] ?? line.accountCode}${line.note ? ` — ${line.note}` : ''}`, qty: 1, unitPriceMinor: line.debit || line.credit, totalMinor: line.debit || line.credit })),
      totalMinor: row.amountMinor,
      paidMinor: row.amountMinor,
      operatorName: appUsers.find(user => user.id === currentUserId)?.nameAr ?? setup.ownerName ?? 'المالك',
      settings: settings.receipt,
      tax: row.taxMinor > 0 ? { label: 'ضريبة مدخلات معكوسة', minor: row.taxMinor, baseMinor: row.baseMinor } : undefined,
      extraFooter: [`عكس مصروف «${row.expenseSnapshot.nameAr}» على فاتورة الشراء ${purchase.invoiceNumber}`, `دليل: ${row.evidenceReference}`, row.taxNoticeReference ? `إشعار ضريبي: ${row.taxNoticeReference}` : '', row.inventoryMinor ? `خفض قيمة المخزون: ${formatMinor(row.inventoryMinor, cur, false)}` : '', row.cogsMinor ? `عكس على تكلفة المبيعات: ${formatMinor(row.cogsMinor, cur, false)}` : '', row.projectMinor ? `عكس على تكلفة المشروع: ${formatMinor(row.projectMinor, cur, false)}` : '', `السبب: ${row.reason}`].filter(Boolean).join(' · '),
    })
  }
  const printReversal = (row: PurchaseExpenseReversal, template: InvoiceTemplate) => {
    printModelWithTemplate(buildReversalModel(row), cur, resolveDocumentPrintSettings(purchase).receipt, template, { resolveSettings: () => resolveDocumentPrintSettings(purchase).receipt })
  }

  const submitDisabled = busy || !confirmed || !evidence.trim() || !reason.trim() || !preview || 'error' in preview || (mode === 'refund_treasury' && !treasury) || ('plan' in preview && preview.plan.taxMinor > 0 && !taxNotice.trim())

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[12px] font-bold text-violet-700 dark:text-violet-300">تسويات مصروفات هذه الفاتورة</div>
        <div className="text-[11px] text-slate-500">كل مصروف يُعالج وحده بقيد مستقل؛ الفاتورة وباقي المصروفات لا تتغير.</div>
      </div>
      {purchase.expenses.length === 0 && <div className="text-xs text-slate-500">لا مصاريف على هذه الفاتورة.</div>}
      {purchase.expenses.map((expense, index) => {
        const payable = purchaseExpensePayables.find(row => row.purchaseId === purchase.id && row.expenseIndex === index)
        const rows = reversalRows.filter(row => row.expenseIndex === index)
        const paidBy = expense.paidBy ?? 'supplier'
        const payerLabel = paidBy === 'supplier' ? 'على حساب المورد' : paidBy === 'custody' ? 'من عهدة موظف' : paidBy === 'payable' ? `مستحق لـ ${expense.beneficiaryName ?? 'جهة'}` : 'من خزينة/بنك'
        const treatmentLabel = (expense.costTreatment ?? 'inventory') === 'inventory' ? 'محُمّل على المخزون' : 'مصروف فترة'
        const cancelled = payable?.cancelledMinor ?? 0
        const refunded = payable?.refundedMinor ?? 0
        const remainingPayable = payable ? payable.amountMinor - payable.paidMinor - cancelled : 0
        return (
          <div key={index} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <b>{expense.nameAr}</b>
              <span className="text-slate-500">{fmt(expense.amountMinor)} · {treatmentLabel} · {payerLabel}{expense.late ? ' · لاحق' : ''}{expense.vehicleId != null ? ' · مركبة' : ''}{expense.costCenterId != null ? ' · مركز تكلفة' : ''}</span>
              {payable && <span className="text-violet-700 dark:text-violet-300">الاستحقاق: {fmt(payable.amountMinor)} · مسدد {fmt(payable.paidMinor)}{cancelled ? ` · ملغى ${fmt(cancelled)}` : ''}{refunded ? ` · مسترد ${fmt(refunded)}` : ''} · متبقٍ {fmt(remainingPayable)}</span>}
              <button type="button" className="ms-auto px-3 py-1.5 rounded-xl bg-violet-600 text-white text-xs font-bold disabled:opacity-40" disabled={busy} onClick={() => (openIndex === index ? setOpenIndex(null) : openForm(index))}>{openIndex === index ? 'إغلاق' : rows.length ? 'تسوية إضافية لهذا المصروف' : 'تسوية هذا المصروف'}</button>
            </div>
            {rows.map((row: PurchaseExpenseReversal) => (
              <div key={row.id} className="text-[11px] rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1.5 space-y-0.5">
                <div><b>{row.number} · {PURCHASE_EXPENSE_REVERSAL_MODE_LABELS[row.mode]}</b> · {fmt(row.amountMinor)}{row.taxMinor ? ` (ضريبة ${fmt(row.taxMinor)})` : ''} · {row.date} · قيد #{journal.find(entry => entry.id === row.journalEntryId)?.entryNumber ?? '?'}</div>
                <div className="text-slate-600 dark:text-slate-300">المستفيد: {row.beneficiaryName}{row.treasury ? ` · إلى ${treasuries.find(row2 => row2.code === row.treasury)?.nameAr ?? row.treasury}` : ''} · دليل: {row.evidenceReference}{row.taxNoticeReference ? ` · إشعار ضريبي: ${row.taxNoticeReference}` : ''}</div>
                <div className="text-slate-600 dark:text-slate-300">الأثر: {row.inventoryMinor ? `مخزون ${fmt(row.inventoryMinor)}` : ''}{row.cogsMinor ? ` · مبيعات ${fmt(row.cogsMinor)}` : ''}{row.projectMinor ? ` · مشروع ${fmt(row.projectMinor)}` : ''}{row.baseMinor && !row.inventoryMinor && !row.cogsMinor && !row.projectMinor ? `${ACCOUNT_NAMES[row.expenseSnapshot.accountCode ?? '5108'] ?? row.expenseSnapshot.accountCode ?? '5108'} ${fmt(row.baseMinor)}` : ''} · السبب: {row.reason}</div>
                <button type="button" className="text-[11px] font-bold text-sky-700 dark:text-sky-300 underline-offset-2 hover:underline" onClick={() => setPrintTarget(row)}>🖨️ طباعة مستند التسوية {row.number}</button>
              </div>
            ))}
            {openIndex === index && (
              <div className="space-y-2 border-t border-violet-400/20 pt-2">
                <p className="text-[11px] text-slate-600 dark:text-slate-300">التسوية قيد عكسي مستقل بتاريخ اليوم لا يعدّل الفاتورة ولا المستندات القديمة. عكس ضريبة المدخلات المثبتة يشترط مرجع الإشعار الضريبي. مصروف العهدة وفاتورة العملة الأجنبية يحتاجان مراجعة خارج هذا المسار.</p>
                <div className="grid md:grid-cols-2 gap-2">
                  <Field label="نمط التسوية"><select aria-label="نمط تسوية المصروف" className={inputCls} value={mode} onChange={e => setMode(e.target.value as PurchaseExpenseReversalMode)} disabled={busy}>{MODE_ORDER.map(key => <option key={key} value={key}>{PURCHASE_EXPENSE_REVERSAL_MODE_LABELS[key]}</option>)}</select></Field>
                  <Field label={`المبلغ (${cur.symbol}) — فارغ = كل المتاح`}><input aria-label="مبلغ تسوية المصروف" className={inputCls} inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} placeholder={preview && 'plan' in preview ? `كامل ${fmt(preview.plan.amountMinor)}` : ''} disabled={busy} /></Field>
                  {mode === 'refund_treasury' && <Field label="الخزينة/البنك المسترد إليه"><TreasuryPicker value={treasury} onChange={setTreasury} operation="receipt" /></Field>}
                  <Field label="مرجع مستند الإلغاء/الإشعار الدائن أو دليل الاسترداد"><input aria-label="مرجع مستند التسوية" className={inputCls} maxLength={240} value={evidence} onChange={e => setEvidence(e.target.value)} disabled={busy} /></Field>
                  <Field label="مرجع الإشعار الضريبي (عند عكس ضريبة مدخلات)"><input aria-label="مرجع الإشعار الضريبي" className={inputCls} maxLength={240} value={taxNotice} onChange={e => setTaxNotice(e.target.value)} disabled={busy} /></Field>
                  <Field label="سبب التسوية"><input aria-label="سبب التسوية" className={inputCls} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} disabled={busy} /></Field>
                </div>
                {preview && 'plan' in preview ? (
                  <div className="rounded-lg bg-slate-100 dark:bg-slate-800 p-2 text-[11px] space-y-1" role="note" aria-label="معاينة قيد التسوية">
                    <div className="font-bold">معاينة القيد: {PURCHASE_EXPENSE_REVERSAL_MODE_LABELS[mode]} · {fmt(preview.plan.amountMinor)}{preview.plan.taxMinor ? ` · ضريبة مدخلات معكوسة ${fmt(preview.plan.taxMinor)}` : ''}{preview.plan.remainingMinor ? ` · يبقى متاحاً ${fmt(preview.plan.remainingMinor)}` : ''}</div>
                    <ul className="space-y-0.5">{preview.plan.lines.map((line, lineIndex) => <li key={lineIndex}>{line.debit ? 'مدين' : 'دائن'} {ACCOUNT_NAMES[line.accountCode] ?? line.accountCode} — {fmt(line.debit || line.credit)}</li>)}</ul>
                    {preview.plan.itemReductions.length > 0 && <div>يخفض قيمة المخزون: {preview.plan.itemReductions.map(row => `${items.find(item => item.id === row.itemId)?.nameAr ?? `#${row.itemId}`} ${fmt(row.valueMinor)}`).join('، ')} دون تغيير الكميات.</div>}
                    {preview.plan.vehicle && <div>يبند عاكس سالب {fmt(preview.plan.vehicle.amountMinor)} في دفتر مركز تكلفة المركبة.</div>}
                    {preview.plan.projectMinor > 0 && <div>بند تكلفة مشروع عاكس {fmt(preview.plan.projectMinor)} (5110) يدخل ربحية المشروع.</div>}
                    {preview.plan.taxMinor > 0 && !taxNotice.trim() && <div className="text-rose-600 font-bold">يلزم مرجع الإشعار الضريبي لعكس ضريبة المدخلات.</div>}
                  </div>
                ) : preview && 'error' in preview ? <div className="text-[11px] text-rose-600 font-bold" role="alert">{preview.error}</div> : null}
                <label className="flex gap-2 text-xs"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} />أؤكد وقوع الإلغاء أو الاسترداد فعلاً وأن المرجع يثبته، وأنني راجعت معاينة القيد</label>
                {error && <div className="text-xs text-rose-600 font-bold" role="alert">{error}</div>}
                <div className="flex gap-2">
                  <button type="button" className="px-4 py-2 rounded-xl bg-rose-600 text-white text-sm font-bold disabled:opacity-40" onClick={submit} disabled={submitDisabled}>تسجيل تسوية هذا المصروف فقط</button>
                  <button type="button" className="px-3 py-2 text-xs" onClick={() => setOpenIndex(null)} disabled={busy}>تراجع</button>
                </div>
              </div>
            )}
          </div>
        )
      })}
      <PrintTemplateModal
        open={printTarget != null}
        onClose={() => setPrintTarget(null)}
        defaultTemplate={resolveDocumentPrintSettings(purchase).receipt.defaultTemplate}
        title="🖨️ طباعة مستند تسوية مصروف شراء"
        onPrint={(template) => { if (printTarget) printReversal(printTarget, template) }}
      />
    </div>
  )
}
