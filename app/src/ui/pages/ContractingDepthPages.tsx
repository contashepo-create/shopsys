import { PartyQuickPicker, QuickSelect } from '../components/KeyboardPickers.tsx'
/**
 * عمق المقاولات (مقارنة pro-acc والبرامج العالمية — طلب المالك):
 * - BoqPage: جداول الكميات مع نسب إنجاز بندية
 * - SubcontractorsPage: عقود الباطن ← شهادات بمحتجز ← دفعات ← إفراج
 * - BondsPage: خطابات الضمان بهوامشها ومصاريفها ودورة رد/مصادرة
 * - DailyWorkersPage: عمال اليومية بسجلات على المشاريع وتسوية دورية
 * - أوامر التغيير والدفعات المقدمة داخل صفحة المشروعات نفسها
 */
import { useMemo, useState } from 'react'
import { Plus, Eye, ListChecks, Users2, ShieldCheck, CalendarClock, Pencil, Printer } from 'lucide-react'
import { useDataStore } from '../../data/repo.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor, toMinor } from '../../core/money.ts'
import { boqItemTotal, BOND_TYPE_LABELS, type BondType, type SubContract, type SubCertificate, type Bond, type BoqItem, type DailyWorker } from '../../core/contracting.ts'
import { Btn, Field, inputCls, Modal, useToast, EmptyState } from '../components/ui.tsx'
import { TreasuryPicker } from '../components/TreasuryPicker.tsx'
import { DocSectionHead, DocOutcome } from '../components/DocSection.tsx'
import { buildSimpleDocModel } from '../../core/receipt.ts'
import { printModelWithTemplate, buildModelHtml } from '../print/printDoc.ts'
import { resolveDocumentPrintSettings } from '../print/branchPrint.ts'
import { openPrintPreview } from '../components/printPreviewStore.ts'
import { usePrintSwitches } from '../hooks/usePrintSwitches.ts'
import { todayLocalIso } from '../../core/time.ts'
import { FinancialDataReviewError } from '../../core/financialDataReview.ts'
import { CommitmentOverBudgetError } from '../../core/contracting.ts'
import { confirmDialog } from '../components/confirmStore.ts'
import { renderStatementHtml } from '../print/printStatement.ts'
import { printHtml } from '../print/printReceipt.ts'
import type { StatementRow } from '../../core/statements.ts'

const useCur = () => {
  const { setup } = useAppStore()
  return useMemo(
    () => (setup.countryCode && getCountry(setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' },
    [setup.countryCode],
  )
}

const card = 'rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800'

/* ═══════════ جداول الكميات BOQ ═══════════ */
export function BoqPage() {
  const { projects, boqItems, projectExtracts, addBoqItem, updateBoqItem, updateBoqProgress, removeBoqItem, getProjectWip } = useDataStore()
  const cur = useCur()
  const toast = useToast()
  const fmt = (m: number) => formatMinor(m, cur, false)
  const [projectId, setProjectId] = useState<number | ''>('')
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const [desc, setDesc] = useState('')
  const [unit, setUnit] = useState('م2')
  const [qty, setQty] = useState('')
  const [price, setPrice] = useState('')
  const [estCost, setEstCost] = useState('') // التكلفة التقديرية للوحدة — موازنة البند لتحليل EVM
  /* §94-مراجعة (بلاغ المالك: «راجع كل شئ»): تعديل بند BOQ — الكمية/السعر قبل بدء التنفيذ فقط */
  const [editingItem, setEditingItem] = useState<BoqItem | null>(null)

  const items = boqItems.filter((b) => projectId !== '' && b.projectId === projectId)
  const hasFinal = projectId !== '' && projectExtracts.some(extract => extract.projectId === projectId && extract.isFinal)
  const total = items.reduce((s, b) => s + boqItemTotal(b), 0)
  let wipNeedsReview = false
  const wip = (() => {
    if (projectId === '' || !projects.find((p) => p.id === projectId)) return null
    try { return getProjectWip(projectId) }
    catch (error) { if (!(error instanceof FinancialDataReviewError)) throw error; wipNeedsReview = true; return null }
  })()

  const save = () => {
    try {
      if (projectId === '') throw new Error('اختر المشروع أولاً')
      addBoqItem({ projectId: projectId as number, code: code.trim(), descriptionAr: desc.trim(), unit: unit.trim(), qty: Number(qty) || 0, unitPriceMinor: toMinor(price, cur.decimals), estCostMinor: toMinor(estCost || '0', cur.decimals) })
      toast.show('أُضيف البند لجدول الكميات ✅')
      setOpen(false); setCode(''); setDesc(''); setQty(''); setPrice(''); setEstCost('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const openItemEdit = (b: BoqItem) => {
    setEditingItem(b)
    setCode(b.code); setDesc(b.descriptionAr); setUnit(b.unit); setQty(String(b.qty))
    setPrice(String(b.unitPriceMinor / 10 ** cur.decimals)); setEstCost(String(b.estCostMinor / 10 ** cur.decimals))
  }
  const saveItemEdit = () => {
    if (!editingItem) return
    try {
      const locked = editingItem.progressPercent > 0
      updateBoqItem(editingItem.id, {
        code: code.trim(), descriptionAr: desc.trim(), unit: unit.trim(),
        /* البند المنفَّذ لا تتغير كميته ولا سعره — نسب المستخلصات محسوبة عليها تاريخياً */
        ...(locked ? {} : { qty: Number(qty) || 0, unitPriceMinor: toMinor(price, cur.decimals) }),
        estCostMinor: toMinor(estCost || '0', cur.decimals),
      })
      toast.show(`عُدّل البند ${code.trim() || editingItem.code} ✓`)
      setEditingItem(null); setCode(''); setDesc(''); setQty(''); setPrice(''); setEstCost('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><ListChecks className="w-6 h-6 text-orange-500" /> جداول الكميات BOQ</h1>
        <div className="flex gap-2 items-center">
          <QuickSelect value={projectId} onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : '')} className={inputCls + ' min-w-52'}>
            <option value="">— اختر المشروع —</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.nameAr}</option>)}
          </QuickSelect>
          <Btn onClick={() => setOpen(true)} disabled={projectId === '' || hasFinal}><Plus className="w-4 h-4" /> بند جديد</Btn>
        </div>
      </div>
      {hasFinal && <p className="text-sm text-amber-700" role="status">صدر مستخلص ختامي؛ تعديل أساس الكميات والتقدم وإضافة البنود أو حذفها يتطلب مراجعة إعادة الفتح.</p>}

      {wipNeedsReview && <p role="alert" className="text-sm text-amber-700">تحتاج بيانات تكاليف المشروع أو مستخلصاته أو توزيع الرواتب للمراجعة قبل عرض التقديرات.</p>}
      {wip && !wip.hasCostEstimate && <p role="status" className="text-sm text-amber-700">لا تتوفر موازنة تكلفة أو تقديرات تكلفة مكتملة لبنود العقد؛ لا يُعرض تقدير الإيراد أو الفوترة من سعر البيع بديلاً عن التكلفة.</p>}
      {wip && wip.hasCostEstimate && <p role="note" className="text-sm text-amber-700">تقدير إداري مبسط مبني على موازنة التكلفة، وليس إيراداً مرحّلاً أو أصلاً أو التزام عقد معتمداً وفق IFRS 15. يتطلب الاعتراف مراجعة شروط العقد والأداء والتقديرات.</p>}
      {wip && wip.hasCostEstimate && (
        <div className={`${card} p-4 grid grid-cols-2 md:grid-cols-5 gap-3 text-center anim-up`}>
          <div><div className="text-[11px] text-slate-400 font-bold">قيمة العقد الفعلية</div><div className="font-black">{fmt(wip.contractMinor)}</div></div>
          <div><div className="text-[11px] text-slate-400 font-bold">نسبة الإنجاز (تكلفة)</div><div className="font-black text-orange-500">{Math.round(wip.percentComplete * 100)}٪</div></div>
          <div><div className="text-[11px] text-slate-400 font-bold">إيراد تقديري غير مرحّل</div><div className="font-black">{fmt(wip.earnedRevenueMinor)}</div></div>
          <div><div className="text-[11px] text-slate-400 font-bold">{wip.underBillingMinor >= 0 ? 'فوترة ناقصة (لك)' : 'فوترة زائدة (عليك)'}</div>
            <div className={`font-black ${wip.underBillingMinor >= 0 ? 'text-emerald-600' : 'text-rose-500'}`}>{fmt(Math.abs(wip.underBillingMinor))}</div></div>
          <div><div className="text-[11px] text-slate-400 font-bold">تكلفة متبقية للإكمال</div><div className="font-black">{fmt(wip.costToCompleteMinor)}</div></div>
        </div>
      )}

      {projectId === '' ? (
        <EmptyState icon="📐" title="اختر مشروعاً" sub="جدول الكميات يفصّل بنود العقد: كمية وسعر وحدة ونسبة إنجاز لكل بند — ومنه تُحسب موازنة التكاليف لتقرير WIP" />
      ) : items.length === 0 ? (
        <EmptyState icon="📐" title="لا بنود بعد" sub="أضف بنود المقايسة: حفر، خرسانة، حدادة… بكمياتها وأسعارها" />
      ) : (
        <div className={`${card} overflow-hidden anim-up`}>
          <table className="w-full text-sm">
            <thead><tr className="text-right text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
              <th className="px-4 py-3 font-bold">الكود</th><th className="px-4 py-3 font-bold">البند</th><th className="px-4 py-3 font-bold">الوحدة</th>
              <th className="px-4 py-3 font-bold">الكمية</th><th className="px-4 py-3 font-bold">سعر الوحدة</th><th className="px-4 py-3 font-bold">الإجمالي</th>
              <th className="px-4 py-3 font-bold">الإنجاز</th><th className="px-4 py-3"></th>
            </tr></thead>
            <tbody>
              {items.map((b) => (
                <tr key={b.id} className="border-b border-slate-50 dark:border-slate-800/50">
                  <td className="px-4 py-3 font-mono text-[12px]">{b.code || '—'}</td>
                  <td className="px-4 py-3 font-bold">{projects.find(project => project.id === b.projectId)?.boqSections?.find(section => section.id === b.sectionId)?.nameAr && <span className="text-slate-500">{projects.find(project => project.id === b.projectId)?.boqSections?.find(section => section.id === b.sectionId)?.nameAr} — </span>}{b.descriptionAr}</td>
                  <td className="px-4 py-3">{b.unit}</td>
                  <td className="px-4 py-3">{b.qty}</td>
                  <td className="px-4 py-3">{fmt(b.unitPriceMinor)}</td>
                  <td className="px-4 py-3 font-bold">{fmt(boqItemTotal(b))}</td>
                  <td className="px-4 py-3 w-40">
                    <div className="flex items-center gap-2">
                      <input type="range" min={0} max={100} step={5} value={b.progressPercent} disabled={hasFinal}
                        onChange={(e) => { try { updateBoqProgress(b.id, Number(e.target.value)) } catch (error) { toast.show((error as Error).message, 'error') } }} className="flex-1 accent-orange-500" />
                      <span className="text-[11px] font-bold w-9">{b.progressPercent}٪</span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 justify-end">
                      <button onClick={() => openItemEdit(b)} data-boq-edit title={b.progressPercent > 0 ? 'تعديل الوصف/الوحدة/الكود — الكمية والسعر مقفولان (البند منفَّذ)' : 'تعديل البند'} className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all"><Pencil size={13} /></button>
                      <button disabled={hasFinal} onClick={() => { try { removeBoqItem(b.id) } catch (error) { toast.show((error as Error).message, 'error') } }} className="text-rose-500 text-[11px] font-bold hover:underline disabled:opacity-40">حذف</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr className="bg-orange-500/5 font-black"><td colSpan={5} className="px-4 py-3">إجمالي المقايسة ({items.length} بنداً)</td><td className="px-4 py-3">{fmt(total)}</td><td colSpan={2}></td></tr></tfoot>
          </table>
        </div>
      )}

      <Modal open={open || !!editingItem} onClose={() => { setOpen(false); setEditingItem(null) }} title={editingItem ? `تعديل البند ${editingItem.code || editingItem.id}` : 'بند جدول كميات جديد'} subtitle="مستند تعريفي: بند تنفيذي يُقاس عليه الإنجاز" data-boq-edit-modal>
        <div className="space-y-3">
          {editingItem && editingItem.progressPercent > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[12px] text-amber-700 dark:text-amber-300 font-bold">
              🔒 البند منفَّذ بنسبة {editingItem.progressPercent}٪ — الكمية وسعر الوحدة مقفولان (نِسَب المستخلصات محسوبة عليهما)؛ الوصف والوحدة والكود والتكلفة التقديرية متاحة دائماً
            </div>
          )}
          <div className="grid grid-cols-3 gap-3">
            <Field label="كود البند"><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="1-2" className={inputCls} /></Field>
            <Field label="الوحدة"><input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="م2 / م3 / طن / مقطوعية" className={inputCls} /></Field>
            <Field label="الكمية" hint={editingItem && editingItem.progressPercent > 0 ? 'مقفولة — منفَّذ' : undefined}>
              <input value={editingItem && editingItem.progressPercent > 0 ? String(editingItem.qty) : qty} onChange={(e) => setQty(e.target.value)} inputMode="decimal" disabled={!!(editingItem && editingItem.progressPercent > 0)} className={inputCls} />
            </Field>
          </div>
          <Field label="وصف البند"><input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="توريد وصب خرسانة مسلحة…" className={inputCls} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`سعر الوحدة (${cur.symbol})`} hint={editingItem && editingItem.progressPercent > 0 ? 'مقفول — منفَّذ' : undefined}>
              <input value={editingItem && editingItem.progressPercent > 0 ? String(editingItem.unitPriceMinor / 10 ** cur.decimals) : price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal" disabled={!!(editingItem && editingItem.progressPercent > 0)} className={inputCls} />
            </Field>
            <Field label={`تكلفة تقديرية/وحدة (${cur.symbol})`} hint="موازنة البند — تغذي لوحة القيمة المكتسبة EVM وتنبيهات التجاوز">
              <input value={estCost} onChange={(e) => setEstCost(e.target.value)} inputMode="decimal" className={inputCls} />
            </Field>
          </div>
          <DocOutcome>الأثر: <b>لا قيد</b> — جدول الكميات مرجع قياس وتسعير؛ القيد يتولد عند اعتماد المستخلص الذي ينفّذ نسبة من هذا البند (<b>4107</b> إيراداً و<b>1104</b> ذمةً و<b>1105</b> محتجزاً).</DocOutcome>
          <Btn onClick={editingItem ? saveItemEdit : save} className="w-full">{editingItem ? 'حفظ التعديلات' : 'حفظ البند'}</Btn>
        </div>
      </Modal>
    </div>
  )
}

/* ═══════════ مقاولو الباطن ═══════════ */
export function SubcontractorsPage() {
  const { projects, subContracts, subCertificates, subPayments, journal, suppliers, boqItems, addSubContract, updateSubContract, addSubCertificate, paySubContractor, releaseSubRetention, addSubAdvance, getSubAdvanceBalance, remitWithholdingTax } = useDataStore()
  const cur = useCur()
  const toast = useToast()
  const printSwitches = usePrintSwitches()
  const fmt = (m: number) => formatMinor(m, cur, false)

  /* §94-مراجعة-2: تعديل عقد باطن — القيمة مقفولة بعد أول شهادة، والنِّسَب على الشهادات القادمة */
  const [editSub, setEditSub] = useState<SubContract | null>(null)
  const [esName, setEsName] = useState(''); const [esScope, setEsScope] = useState(''); const [esSupplier, setEsSupplier] = useState('')
  const [esValue, setEsValue] = useState(''); const [esRetention, setEsRetention] = useState(''); const [esWithhold, setEsWithhold] = useState(''); const [esAdvPct, setEsAdvPct] = useState('')
  const openSubEdit = (c: SubContract) => {
    setEditSub(c)
    setEsName(c.contractorName); setEsScope(c.scopeAr); setEsSupplier(c.supplierId != null ? String(c.supplierId) : '')
    setEsValue(String(c.contractValueMinor / 10 ** cur.decimals)); setEsRetention(String(c.retentionPercent)); setEsWithhold(String(c.taxWithholdPercent)); setEsAdvPct(String(c.advanceRecoveryPercent))
  }
  const saveSubEdit = () => {
    if (!editSub) return
    try {
      const updated = updateSubContract(editSub.id, {
        contractorName: esName.trim(), scopeAr: esScope.trim(), supplierId: esSupplier ? Number(esSupplier) : null,
        ...(esValue ? { contractValueMinor: toMinor(esValue, cur.decimals) } : {}),
        retentionPercent: Number(esRetention) || 0, taxWithholdPercent: Number(esWithhold) || 0, advanceRecoveryPercent: Number(esAdvPct) || 0,
      })
      toast.show(`عُدّل عقد ${updated.contractNumber} ✓`)
      setEditSub(null)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  /** طباعة شهادة أعمال باطن — نموذج A4 بالمستحق وكل الاستقطاعات (نفس محرك الفواتير) */
  const printSubCertificate = (c: SubContract, cert: SubCertificate) => {
    const project = projects.find((p) => p.id === c.projectId)
    const documentSettings = resolveDocumentPrintSettings(project ?? c)
    const rows = [{ nameAr: cert.descriptionAr || `قيمة الأعمال المعتمدة — شهادة #${cert.number}`, qty: 1, unitPriceMinor: cert.amountMinor, totalMinor: cert.amountMinor }]
    if (cert.retentionMinor > 0) rows.push({ nameAr: 'محتجز ضمان الأعمال', qty: 1, unitPriceMinor: -cert.retentionMinor, totalMinor: -cert.retentionMinor })
    if (cert.taxWithholdMinor > 0) rows.push({ nameAr: 'ضريبة استقطاع (تُورَّد للمصلحة)', qty: 1, unitPriceMinor: -cert.taxWithholdMinor, totalMinor: -cert.taxWithholdMinor })
    if (cert.advanceRecoveryMinor > 0) rows.push({ nameAr: 'استرداد من الدفعة المقدمة', qty: 1, unitPriceMinor: -cert.advanceRecoveryMinor, totalMinor: -cert.advanceRecoveryMinor })
    const model = buildSimpleDocModel({
      docTitle: 'شهادة أعمال — مقاول باطن',
      invoiceNumber: `شهادة #${cert.number} · ${c.contractNumber}`,
      refCode: 'SC',
      dateIso: cert.date,
      partyLabel: c.contractorName,
      paymentLabel: `الصافي المستحق ${fmt(cert.netMinor)} · المشروع: ${projects.find((p) => p.id === c.projectId)?.nameAr ?? '—'}`,
      rows,
      totalMinor: cert.netMinor,
      paidMinor: 0,
      operatorName: useAppStore.getState().setup.ownerName ?? 'المالك',
      settings: documentSettings.receipt,
      extraFooter: `قيمة الأعمال ${fmt(cert.amountMinor)} − المحتجز ${fmt(cert.retentionMinor)}${cert.taxWithholdMinor > 0 ? ` − استقطاع ${fmt(cert.taxWithholdMinor)}` : ''}${cert.advanceRecoveryMinor > 0 ? ` − استرداد دفعة ${fmt(cert.advanceRecoveryMinor)}` : ''} = الصافي ${fmt(cert.netMinor)}`,
    })
    const live = documentSettings.receipt
    if (!printSwitches.silentPrint) { openPrintPreview({ html: buildModelHtml(model, cur, live, 'a4'), wide: true, title: `معاينة شهادة #${cert.number} قبل الطباعة`, rebuild: () => buildModelHtml(model, cur, resolveDocumentPrintSettings(project ?? c).receipt, 'a4') }); return }
    printModelWithTemplate(model, cur, live, 'a4', {
      resolveSettings: () => resolveDocumentPrintSettings(project ?? c).receipt,
    })
  }

  const [open, setOpen] = useState(false)
  const [projectId, setProjectId] = useState<number | ''>('')
  const [name, setName] = useState('')
  const [scope, setScope] = useState('')
  const [value, setValue] = useState('')
  const [retention, setRetention] = useState('5')
  const [supplierId, setSupplierId] = useState('') // ربط اختياري بسجل مورد
  const [withhold, setWithhold] = useState('0') // ضريبة استقطاع ٪
  const [advPct, setAdvPct] = useState('0') // خصم الدفعة المقدمة تلقائياً ٪
  const [assignedBoq, setAssignedBoq] = useState<number[]>([]) // بنود BOQ المسندة

  const [certFor, setCertFor] = useState<SubContract | null>(null)
  const [certMode, setCertMode] = useState<'percent' | 'amount'>('percent')
  const [certPercent, setCertPercent] = useState('')
  const [certAmount, setCertAmount] = useState('')
  const [certDesc, setCertDesc] = useState('')
  const [certRecovery, setCertRecovery] = useState('') // استرداد من الدفعة المقدمة

  const [advFor, setAdvFor] = useState<SubContract | null>(null)
  const [advAmount, setAdvAmount] = useState('')
  const [advTreasury, setAdvTreasury] = useState('1101')

  const [payFor, setPayFor] = useState<SubContract | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payTreasury, setPayTreasury] = useState('1101')

  const [viewing, setViewing] = useState<SubContract | null>(null)

  const stats = (c: SubContract) => {
    const certs = subCertificates.filter((x) => x.contractId === c.id)
    const certified = certs.reduce((s, x) => s + x.amountMinor, 0)
    const retained = certs.reduce((s, x) => s + x.retentionMinor, 0)
    const net = certs.reduce((s, x) => s + x.netMinor, 0)
    const paid = subPayments.filter((x) => x.contractId === c.id && x.kind === 'payment').reduce((s, x) => s + x.amountMinor, 0)
    const released = subPayments.filter((x) => x.contractId === c.id && x.kind === 'retention_release').reduce((s, x) => s + x.amountMinor, 0)
    return { certified, retained, net, paid, released, dueNow: net - paid, heldNow: retained - released }
  }

  const saveContract = () => {
    const payload = (confirmCommitmentOverBudget?: boolean) => ({
      projectId: projectId as number, contractorName: name.trim(), scopeAr: scope.trim(),
      supplierId: supplierId ? Number(supplierId) : null,
      contractValueMinor: toMinor(value, cur.decimals), retentionPercent: Number(retention) || 0,
      taxWithholdPercent: Number(withhold) || 0, boqItemIds: assignedBoq, advanceRecoveryPercent: Number(advPct) || 0,
      startDate: todayLocalIso(),
      ...(confirmCommitmentOverBudget ? { confirmCommitmentOverBudget: true } : {}),
    })
    const done = (c: SubContract) => { toast.show(`أُنشئ عقد الباطن ${c.contractNumber} ✅`); setOpen(false); setName(''); setScope(''); setValue(''); setSupplierId(''); setWithhold('0'); setAdvPct('0'); setAssignedBoq([]) }
    if (projectId === '') { toast.show('اختر المشروع', 'error'); return }
    void (async () => {
      try { done(addSubContract(payload())) }
      catch (e) {
        // عقد الباطن التزام من اعتماده: تجاوز موازنة «مقاولون» يحتاج تأكيدًا صريحًا (قرار المالك 2026-12-07)
        if (!(e instanceof CommitmentOverBudgetError)) { toast.show((e as Error).message, 'error'); return }
        const ok = await confirmDialog({ title: 'التزام فوق الموازنة', message: `${e.message}\n\nمتابعة اعتماد العقد؟`, confirmLabel: 'اعتماد رغم التجاوز', cancelLabel: 'تراجع', testId: 'commitment-over-budget' })
        if (!ok) return
        try { done(addSubContract(payload(true))); toast.show('اعتُمد العقد كالتزام فوق الموازنة بموافقتك ⚠') } catch (e2) { toast.show((e2 as Error).message, 'error') }
      }
    })()
  }

  const saveCert = () => {
    if (!certFor) return
    try {
      const cert = addSubCertificate({
        contractId: certFor.id,
        ...(certMode === 'percent'
          ? { newProgressPercent: Number(certPercent) }
          : { amountMinor: toMinor(certAmount, cur.decimals) }),
        description: certDesc.trim(),
        ...(certRecovery ? { advanceRecoveryMinor: toMinor(certRecovery, cur.decimals) } : {}),
      })
      toast.show(`اعتُمدت الشهادة #${cert.number} — صافي ${fmt(cert.netMinor)} (محتجز ${fmt(cert.retentionMinor)}${cert.taxWithholdMinor > 0 ? ` + استقطاع ${fmt(cert.taxWithholdMinor)}` : ''}${cert.advanceRecoveryMinor > 0 ? ` + استرداد ${fmt(cert.advanceRecoveryMinor)}` : ''}) ✅`)
      setCertFor(null); setCertAmount(''); setCertDesc(''); setCertRecovery(''); setCertPercent('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const savePay = () => {
    if (!payFor) return
    try {
      paySubContractor({ contractId: payFor.id, amountMinor: toMinor(payAmount, cur.decimals), treasury: payTreasury })
      toast.show('سُجلت الدفعة بقيد متوازن ✅')
      setPayFor(null); setPayAmount('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const saveAdvance = () => {
    if (!advFor) return
    try {
      addSubAdvance({ contractId: advFor.id, amountMinor: toMinor(advAmount, cur.decimals), treasury: advTreasury })
      toast.show('صُرفت الدفعة المقدمة (أصل 1111) — تُسترد من الشهادات ✅')
      setAdvFor(null); setAdvAmount('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  /* توريد ضريبة الاستقطاع (2112) للمصلحة — كان المسار جاهزاً ومختبراً بلا أي زر في الشاشة،
     فيبقى الالتزام معلقاً على الحساب إلى الأبد. المعروض هنا رصيد الدفتر المحمّل،
     والتوريد الفعلي يحسب رصيد فرع المستخدم داخل المتجر ويُعيده للتأكيد. */
  const withholdDue = journal.reduce((total, entry) => total + entry.lines
    .filter((line) => line.accountCode === '2112')
    .reduce((sum, line) => sum + (line.credit || 0) - (line.debit || 0), 0), 0)
  const [remitTreasury, setRemitTreasury] = useState('')
  const doRemitWithholding = () => {
    try {
      const result = remitWithholdingTax(remitTreasury)
      toast.show(`وُرّدت ضريبة الاستقطاع ${fmt(result.amount)} إلى المصلحة بسند صرف ✅`)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const doRelease = (c: SubContract) => {
    try {
      const r = releaseSubRetention(c.id, payTreasury)
      toast.show(`أُفرج عن محتجزات ${fmt(r.amount)} وأُقفل العقد 🎉`)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const viewLive = viewing ? subContracts.find((c) => c.id === viewing.id) ?? null : null
  const viewCerts = viewLive ? subCertificates.filter((x) => x.contractId === viewLive.id) : []
  const viewPays = viewLive ? subPayments.filter((x) => x.contractId === viewLive.id) : []
  const viewEntryIds = new Set([...viewCerts.map((x) => x.journalEntryId), ...viewPays.map((x) => x.journalEntryId)])
  const viewEntries = journal.filter((e) => viewEntryIds.has(e.id))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-black flex items-center gap-2"><Users2 className="w-6 h-6 text-orange-500" /> مقاولو الباطن</h1>
        <Btn onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> عقد باطن جديد</Btn>
      </div>
      <div className="text-sm text-slate-500">عقد ← شهادات أعمال بمحتجز ← دفعات من المستحق ← إفراج المحتجزات عند الاستلام النهائي — وكل شهادة تدخل تكاليف مشروعها تلقائياً</div>

      <div className={`${card} p-4 flex flex-wrap items-end gap-3`}>
        <div className="flex-1 min-w-[220px]">
          <div className="text-[12px] font-bold text-slate-500">ضريبة الاستقطاع المستحقة للمصلحة (2112)</div>
          <div className={`text-lg font-black ${withholdDue > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{fmt(Math.max(0, withholdDue))}</div>
          <div className="text-[11px] text-slate-400 mt-1">تتراكم من نسب الاستقطاع على شهادات مقاولي الباطن، وتُخفَّض بسند صرف عند التوريد — والتوريد يحسب مستحق فرعك الفعلي</div>
        </div>
        <div className="w-52"><Field label="من خزينة/بنك"><TreasuryPicker value={remitTreasury} onChange={setRemitTreasury} operation="payment" /></Field></div>
        <Btn onClick={doRemitWithholding} disabled={withholdDue <= 0}>توريد للمصلحة</Btn>
      </div>

      {subContracts.length === 0 ? (
        <EmptyState icon="👷" title="لا عقود باطن بعد" sub="سجّل مقاولي الباطن (حفر، حدادة، كهرباء…) بعقود ومحتجزات — التكلفة تُعترف بالشهادات المعتمدة لا بالدفع" />
      ) : (
        <div className={`${card} overflow-hidden anim-up`}>
          <table className="w-full text-sm">
            <thead><tr className="text-right text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
              <th className="px-4 py-3 font-bold">العقد</th><th className="px-4 py-3 font-bold">المشروع</th><th className="px-4 py-3 font-bold">قيمة العقد</th>
              <th className="px-4 py-3 font-bold">المعتمد</th><th className="px-4 py-3 font-bold">مستحق الآن</th><th className="px-4 py-3 font-bold">محتجز</th><th className="px-4 py-3"></th>
            </tr></thead>
            <tbody>
              {subContracts.map((c) => {
                const st = stats(c)
                const proj = projects.find((p) => p.id === c.projectId)
                return (
                  <tr key={c.id} className="border-b border-slate-50 dark:border-slate-800/50 hover:bg-orange-500/[0.03]">
                    <td className="px-4 py-3">
                      <div className="font-bold">{c.contractorName} {c.supplierId != null && <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/10 text-sky-600 font-bold">مورد مربوط</span>}</div>
                      <div className="text-[11px] text-slate-400">{c.contractNumber} — {c.scopeAr}{c.taxWithholdPercent > 0 && ` · استقطاع ${c.taxWithholdPercent}٪`} {c.status === 'completed' && '✅ مقفل'}</div>
                    </td>
                    <td className="px-4 py-3 text-[12px]">{proj?.nameAr ?? '—'}</td>
                    <td className="px-4 py-3">{fmt(c.contractValueMinor)}</td>
                    <td className="px-4 py-3">{fmt(st.certified)}</td>
                    <td className="px-4 py-3 font-bold text-rose-500">{fmt(st.dueNow)}</td>
                    <td className="px-4 py-3 text-amber-600">{fmt(st.heldNow)}</td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1.5 justify-end flex-wrap">
                        <button onClick={() => setViewing(c)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800" title="عرض"><Eye size={15} /></button>
                        {c.status === 'active' && <button onClick={() => openSubEdit(c)} data-sub-edit title="تعديل بيانات العقد — القيمة مقفولة بعد أول شهادة" className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all"><Pencil size={15} /></button>}
                        {c.status === 'active' && <>
                          <Btn variant="soft" onClick={() => setAdvFor(c)} className="!px-2 !py-1 !text-[11px]">دفعة مقدمة</Btn>
                          <Btn variant="soft" onClick={() => setCertFor(c)} className="!px-2 !py-1 !text-[11px]">شهادة</Btn>
                          <Btn variant="soft" onClick={() => setPayFor(c)} className="!px-2 !py-1 !text-[11px]" disabled={st.dueNow <= 0}>دفعة</Btn>
                          <Btn variant="ghost" onClick={() => doRelease(c)} className="!px-2 !py-1 !text-[11px]" disabled={st.heldNow <= 0}>إفراج + إقفال</Btn>
                        </>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="عقد مقاول باطن جديد" subtitle="مستند عقد باطن: قيمة ونسبة محتجز ودفعة مقدمة">
        <div className="space-y-3"><DocSectionHead step="١" title="المشروع والمقاول والقيمة" hint="المحتجز يُخصم من كل مستخلص ويُرد عند الاستلام النهائي" />
          <Field label="المشروع">
            <QuickSelect value={projectId} onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : '')} className={inputCls}>
              <option value="">— اختر —</option>
              {projects.filter((p) => p.status !== 'completed').map((p) => <option key={p.id} value={p.id}>{p.code} — {p.nameAr}</option>)}
            </QuickSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="اسم المقاول"><input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
            <Field label="نطاق الأعمال"><input value={scope} onChange={(e) => setScope(e.target.value)} placeholder="أعمال الحفر والردم" className={inputCls} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`قيمة العقد (${cur.symbol})`}><input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            <Field label="نسبة المحتجز ٪" hint="يُخصم من كل شهادة ويُفرج عنه عند الاستلام">
              <input value={retention} onChange={(e) => setRetention(e.target.value)} inputMode="numeric" className={inputCls} />
            </Field>
            <Field label="ضريبة استقطاع ٪" hint="تُخصم من كل شهادة التزاماً (2112) حتى توريدها للمصلحة">
              <input value={withhold} onChange={(e) => setWithhold(e.target.value)} inputMode="numeric" className={inputCls} />
            </Field>
            <Field label="خصم الدفعة المقدمة ٪" hint="تُخصم تلقائياً من كل شهادة بهذه النسبة حتى إطفاء المقدمة — 0 = خصم يدوي">
              <input value={advPct} onChange={(e) => setAdvPct(e.target.value)} inputMode="numeric" className={inputCls} />
            </Field>
            <Field label="ربط بسجل مورد (اختياري)" hint="يوحّد مستحقاته في كشف حساب المورد">
              <PartyQuickPicker parties={suppliers} value={supplierId ? Number(supplierId) : 0} onChange={(id) => setSupplierId(String(id))} cashLabel="بلا ربط" label="بحث المورد" showCash={false} />
            </Field>
          </div>
          {projectId !== '' && boqItems.filter((b) => b.projectId === projectId).length > 0 && (
            <Field label="بنود BOQ المسندة لهذا المقاول" hint="إسناد إداري لمتابعة نطاق الأعمال">
              <div className="flex flex-wrap gap-1.5">
                {boqItems.filter((b) => b.projectId === projectId).map((b) => (
                  <button key={b.id} type="button"
                    onClick={() => setAssignedBoq((arr) => arr.includes(b.id) ? arr.filter((x) => x !== b.id) : [...arr, b.id])}
                    className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold border transition-all ${assignedBoq.includes(b.id) ? 'border-orange-500/60 bg-orange-500/10 text-orange-700 dark:text-orange-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}>
                    {b.code || b.id} — {b.descriptionAr.slice(0, 24)}
                  </button>
                ))}
              </div>
            </Field>
          )}<DocOutcome>الأثر عند اعتماد مستخلص الباطن: <b>تكلفة المقاولين</b> مديناً · <b>2101 الموردون</b> دائناً · والمحتجز محجوز حتى الاستلام النهائي.</DocOutcome>
          <Btn onClick={saveContract} className="w-full">إنشاء العقد</Btn>
        </div>
      </Modal>

      <Modal open={!!certFor} onClose={() => setCertFor(null)} title={certFor ? `شهادة أعمال — ${certFor.contractorName}` : ''} subtitle="مستند اعتماد: نسبة إنجاز المقاول تتحول تكلفةً ومستحقاً له">
        {certFor && (
          <div className="space-y-3"><DocSectionHead step="١" title="قيمة الأعمال المعتمدة والمحتجز" hint="المحتجز يبقى دَيناً مؤجلاً حتى الاستلام النهائي" />
            <div className="text-[12px] text-slate-500 bg-orange-500/5 rounded-xl p-3">
              الاستقطاعات آلية: محتجز {certFor.retentionPercent}٪ (2108){certFor.taxWithholdPercent > 0 && <> + ضريبة استقطاع {certFor.taxWithholdPercent}٪ (2112)</>} + استرداد الدفعة المقدمة (1111): تلقائي بنسبة العقد {certFor.advanceRecoveryPercent > 0 ? `${certFor.advanceRecoveryPercent}٪` : '—'} أو يدوي أدناه — والتكلفة تُعترف فور الاعتماد
            </div>
            <div className="flex gap-2">
              {([['percent', 'بنسبة إنجاز تراكمية'], ['amount', 'بمبلغ مباشر']] as const).map(([m, label]) => (
                <button key={m} onClick={() => setCertMode(m)} className={`flex-1 py-2 rounded-xl text-[12px] font-bold border transition-all ${certMode === m ? 'bg-orange-600 text-white border-orange-600' : 'border-slate-300 dark:border-slate-600 text-slate-500'}`}>{label}</button>
              ))}
            </div>
            {certMode === 'percent' ? (
              <Field label={`نسبة الإنجاز الجديدة ٪ (السابقة ${certFor.progressPercent}٪)`} hint={`قيمة الشريحة = ${fmt(certFor.contractValueMinor)} × (الجديدة − ${certFor.progressPercent})٪`}>
                <input value={certPercent} onChange={(e) => setCertPercent(e.target.value)} inputMode="decimal" className={inputCls} placeholder={`أكبر من ${certFor.progressPercent} وحتى 100`} />
              </Field>
            ) : (
              <Field label={`قيمة الأعمال المعتمدة (${cur.symbol})`}><input value={certAmount} onChange={(e) => setCertAmount(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            )}
            <Field label="وصف الأعمال"><input value={certDesc} onChange={(e) => setCertDesc(e.target.value)} placeholder="أعمال الأسبوع الثالث…" className={inputCls} /></Field>
            {getSubAdvanceBalance(certFor.id) > 0 && (
              <Field label={`استرداد من الدفعة المقدمة (رصيدها ${fmt(getSubAdvanceBalance(certFor.id))})`} hint="يخصم من صافي الشهادة ويطفئ 1111">
                <input value={certRecovery} onChange={(e) => setCertRecovery(e.target.value)} inputMode="decimal" className={inputCls} />
              </Field>
            )}
            <DocOutcome>الأثر: <b>5110 تكلفة تنفيذ المشاريع</b> مديناً بقيمة الأعمال · <b>2101 موردون ومقاولون</b> دائناً بالصافي المستحق · <b>2108 محتجزات ضمان</b> دائناً بالمحتجز · <b>2112 ضريبة استقطاع مستحقة</b> دائناً إن وُجدت · و<b>1111 دفعات مقدمة للمقاولين</b> دائناً بما يُسترد منها — ولا نقدية تتحرك قبل صرف الدفعة.</DocOutcome>
            <Btn onClick={saveCert} shortcut="F9" className="w-full" disabled={certMode === 'percent' ? !certPercent : !certAmount}>اعتماد الشهادة</Btn>
          </div>
        )}
      </Modal>

      <Modal open={!!payFor} onClose={() => setPayFor(null)} title={payFor ? `دفعة — ${payFor.contractorName}` : ''} subtitle="مستند صرف: سداد مستحق معتمد بشهادات أعمال سابقة">
        {payFor && (
          <div className="space-y-3"><DocSectionHead step="١" title="المستحق الآن ومصدر الصرف" hint="الصرف تصفية دين لا تكلفة جديدة على المشروع" />
            <div className="text-[12px] text-slate-500">مستحقه الآن: <b className="text-rose-500">{fmt(stats(payFor).dueNow)}</b> (صافي الشهادات − المدفوع)</div>
            <Field label={`قيمة الدفعة (${cur.symbol})`}><input value={payAmount} onChange={(e) => setPayAmount(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            <Field label="من أي خزينة/بنك؟"><TreasuryPicker value={payTreasury} onChange={setPayTreasury} /></Field>
            <DocOutcome>الأثر: <b>2101 موردون ومقاولون</b> مديناً بالمبلغ · <b>الخزينة/البنك</b> دائناً — ولا يُحمَّل <b>5110</b> ثانيةً لأن التكلفة سُجلت وقت اعتماد الشهادة.</DocOutcome>
            <Btn onClick={savePay} shortcut="F9" className="w-full">صرف الدفعة</Btn>
          </div>
        )}
      </Modal>

      <Modal open={!!advFor} onClose={() => setAdvFor(null)} title={advFor ? `دفعة مقدمة — ${advFor.contractorName}` : ''} subtitle="مستند دفعة مقدمة: مبلغ تحت الحساب يُستقطع من الشهادات القادمة">
        {advFor && (
          <div className="space-y-3"><DocSectionHead step="١" title="قيمة الدفعة ونسبة استقطاعها" hint="المقدَّم ذمة على المقاول لا تكلفة على المشروع" />
            <div className="text-[12px] text-slate-500 bg-orange-500/5 rounded-xl p-3">
              تُصرف قبل بدء الأعمال وتُقيّد أصلاً (1111) — ثم تُسترد تلقائياً من شهادات أعماله.
              {getSubAdvanceBalance(advFor.id) > 0 && <> الرصيد القائم: <b>{fmt(getSubAdvanceBalance(advFor.id))}</b></>}
            </div>
            <Field label={`قيمة الدفعة المقدمة (${cur.symbol})`}><input value={advAmount} onChange={(e) => setAdvAmount(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            <Field label="من أي خزينة/بنك؟"><TreasuryPicker value={advTreasury} onChange={setAdvTreasury} /></Field>
            <DocOutcome>الأثر: <b>1111 دفعات مقدمة للمقاولين</b> مديناً بالمبلغ · <b>الخزينة/البنك</b> دائناً — ويُسترد من كل شهادة أعمال قادمة حتى يُستهلك بالكامل.</DocOutcome>
            <Btn onClick={saveAdvance} shortcut="F9" className="w-full">صرف الدفعة المقدمة</Btn>
          </div>
        )}
      </Modal>

      <Modal open={!!viewLive} onClose={() => setViewing(null)} title={viewLive ? `${viewLive.contractNumber} — ${viewLive.contractorName}` : ''} wide>
        {viewLive && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
              {(() => { const st = stats(viewLive); return <>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3"><div className="text-[11px] text-slate-400 font-bold">المعتمد</div><div className="font-black">{fmt(st.certified)}</div></div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3"><div className="text-[11px] text-slate-400 font-bold">المدفوع</div><div className="font-black">{fmt(st.paid)}</div></div>
                <div className="rounded-xl bg-rose-500/5 p-3"><div className="text-[11px] text-slate-400 font-bold">مستحق الآن</div><div className="font-black text-rose-500">{fmt(st.dueNow)}</div></div>
                <div className="rounded-xl bg-amber-500/5 p-3"><div className="text-[11px] text-slate-400 font-bold">محتجز قائم</div><div className="font-black text-amber-600">{fmt(st.heldNow)}</div></div>
              </> })()}
            </div>
            {viewCerts.length > 0 && (
              <table className="w-full text-[12px]">
                <thead><tr className="text-right text-[10px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <th className="px-3 py-2">#</th><th className="px-3 py-2">التاريخ</th><th className="px-3 py-2">الوصف</th><th className="px-3 py-2">القيمة</th><th className="px-3 py-2">المحتجز</th><th className="px-3 py-2">الصافي</th><th className="px-3 py-2"></th>
                </tr></thead>
                <tbody>{viewCerts.map((x) => (
                  <tr key={x.id} className="border-b border-slate-50 dark:border-slate-800/50">
                    <td className="px-3 py-2 font-bold">{x.number}</td><td className="px-3 py-2">{x.date}</td><td className="px-3 py-2">{x.descriptionAr || '—'}</td>
                    <td className="px-3 py-2">{fmt(x.amountMinor)}</td><td className="px-3 py-2 text-amber-600">{fmt(x.retentionMinor)}</td><td className="px-3 py-2 font-bold">{fmt(x.netMinor)}</td>
                    <td className="px-3 py-2"><button onClick={() => printSubCertificate(viewLive, x)} data-sub-cert-print title="طباعة الشهادة A4 — الأعمال والاستقطاعات والصافي" className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all"><Printer size={13} /></button></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {viewEntries.map((e) => (
              <div key={e.id} className="rounded-xl border border-orange-500/20 bg-orange-500/[0.03] p-3 text-[12px]">
                <b>قيد #{e.entryNumber}</b> — {e.description}
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* §94-مراجعة-2: تعديل عقد باطن — النِّسَب تسري على الشهادات القادمة فقط */}
      <Modal open={!!editSub} onClose={() => setEditSub(null)} title={editSub ? `تعديل ${editSub.contractNumber} — ${editSub.contractorName}` : ''} subtitle="بيانات العقد ونِسَبه — الرقم والحالة والمنفَّذ لا يتغيرون">
        {editSub && (() => {
          const locked = subCertificates.some((x) => x.contractId === editSub.id)
          return (
            <div className="grid grid-cols-2 gap-3" data-sub-edit-modal>
              <Field label="مقاول الباطن *"><input className={inputCls} value={esName} onChange={(e) => setEsName(e.target.value)} aria-label="اسم المقاول" /></Field>
              <Field label="نطاق الأعمال *"><input className={inputCls} value={esScope} onChange={(e) => setEsScope(e.target.value)} aria-label="نطاق الأعمال" /></Field>
              <Field label="ربط سجل مورد" hint="إداري — يوحّد كشوف الحساب"><input className={inputCls} type="number" value={esSupplier} onChange={(e) => setEsSupplier(e.target.value)} placeholder="رقم المورد (اختياري)" aria-label="ربط المورد" /></Field>
              <Field label={`قيمة العقد (${cur.code})`} hint={locked ? '🔒 اعتُمدت شهادات — عقد ملحق هو الباب' : 'قبل أول شهادة فقط'}>
                <input className={inputCls} type="number" disabled={locked} value={locked ? String(editSub.contractValueMinor / 10 ** cur.decimals) : esValue} onChange={(e) => setEsValue(e.target.value)} aria-label="قيمة العقد" />
              </Field>
              <Field label="محتجز ضمان ٪" hint="0–20٪ — على الشهادات القادمة"><input className={inputCls} type="number" value={esRetention} onChange={(e) => setEsRetention(e.target.value)} aria-label="نسبة المحتجز" /></Field>
              <Field label="ضريبة استقطاع ٪" hint="0–20٪ — التزام 2112"><input className={inputCls} type="number" value={esWithhold} onChange={(e) => setEsWithhold(e.target.value)} aria-label="نسبة الاستقطاع" /></Field>
              <Field label="خصم دفعة مقدمة ٪" hint="0–100٪ — تلقائي من الشهادات القادمة"><input className={inputCls} type="number" value={esAdvPct} onChange={(e) => setEsAdvPct(e.target.value)} aria-label="نسبة الاسترداد" /></Field>
              <div className="col-span-2 flex gap-2 justify-end pt-1">
                <Btn variant="ghost" onClick={() => setEditSub(null)}>إلغاء</Btn>
                <Btn onClick={saveSubEdit} data-sub-edit-save><Pencil size={14} /> حفظ التعديلات</Btn>
              </div>
            </div>
          )
        })()}
      </Modal>
    </div>
  )
}

/* ═══════════ خطابات الضمان ═══════════ */
export function BondsPage() {
  const { projects, bonds, treasuries, issueBond, updateBond, settleBond } = useDataStore()
  const cur = useCur()
  const toast = useToast()
  const fmt = (m: number) => formatMinor(m, cur, false)

  /* §94-مراجعة-2: تعديل خطاب نشط — القيمة/الهامش/المصاريف مقفولة (قُيّدت عند الإصدار) */
  const [editBond, setEditBond] = useState<Bond | null>(null)
  const [ebNumber, setEbNumber] = useState(''); const [ebBeneficiary, setEbBeneficiary] = useState(''); const [ebExpiry, setEbExpiry] = useState(''); const [ebType, setEbType] = useState<BondType>('bid')
  const openBondEdit = (b: Bond) => { setEditBond(b); setEbNumber(b.bondNumber); setEbBeneficiary(b.beneficiary); setEbExpiry(b.expiryDate); setEbType(b.type) }
  const saveBondEdit = () => {
    if (!editBond) return
    try {
      const updated = updateBond(editBond.id, { bondNumber: ebNumber.trim(), beneficiary: ebBeneficiary.trim(), type: ebType, expiryDate: ebExpiry })
      toast.show(`عُدّلت بيانات الخطاب ${updated.bondNumber} ✓`)
      setEditBond(null)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }
  const banks = treasuries.filter((t) => t.kind === 'bank')

  const [open, setOpen] = useState(false)
  const [projectId, setProjectId] = useState<number | ''>('')
  const [bondNumber, setBondNumber] = useState('')
  const [type, setType] = useState<BondType>('bid')
  const [beneficiary, setBeneficiary] = useState('')
  const [amount, setAmount] = useState('')
  const [margin, setMargin] = useState('')
  const [fees, setFees] = useState('')
  const [bank, setBank] = useState('1102')
  const [expiry, setExpiry] = useState('')
  const [nowMs] = useState(() => Date.now())

  const save = () => {
    try {
      const b = issueBond({
        projectId: projectId === '' ? null : (projectId as number),
        bondNumber: bondNumber.trim(), type, beneficiary: beneficiary.trim(),
        amountMinor: toMinor(amount, cur.decimals), marginMinor: toMinor(margin, cur.decimals),
        feesMinor: toMinor(fees || '0', cur.decimals), bank,
        issueDate: todayLocalIso(), expiryDate: expiry,
      })
      toast.show(`صدر الخطاب ${b.bondNumber} — الهامش مجمد في 1109 ✅`)
      setOpen(false); setBondNumber(''); setBeneficiary(''); setAmount(''); setMargin(''); setFees(''); setExpiry('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const settle = (b: Bond, outcome: 'released' | 'forfeited') => {
    try {
      settleBond(b.id, outcome)
      toast.show(outcome === 'released' ? `رُد الخطاب ${b.bondNumber} وتحرر هامشه ✅` : `صودر الخطاب ${b.bondNumber} — الهامش خسارة ⚠️`)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const today = todayLocalIso()
  const soon = todayLocalIso(new Date(nowMs + 30 * 86400000))

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-black flex items-center gap-2"><ShieldCheck className="w-6 h-6 text-orange-500" /> خطابات الضمان</h1>
        <Btn onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> خطاب جديد</Btn>
      </div>
      <div className="text-sm text-slate-500">الهامش نقدية مجمدة (أصل 1109) والمصاريف مصروف فوري — قيمة الخطاب التزام محتمل لا يُقيَّد إلا عند المصادرة</div>

      {bonds.length === 0 ? (
        <EmptyState icon="🛡️" title="لا خطابات ضمان" sub="ابتدائي لدخول العطاءات، نهائي لحسن التنفيذ، دفعة مقدمة… سجّلها بهوامشها لتتبع النقدية المجمدة وتواريخ الانتهاء" />
      ) : (
        <div className={`${card} overflow-hidden anim-up`}>
          <table className="w-full text-sm">
            <thead><tr className="text-right text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
              <th className="px-4 py-3 font-bold">الخطاب</th><th className="px-4 py-3 font-bold">النوع</th><th className="px-4 py-3 font-bold">المستفيد</th>
              <th className="px-4 py-3 font-bold">القيمة</th><th className="px-4 py-3 font-bold">الهامش</th><th className="px-4 py-3 font-bold">ينتهي</th><th className="px-4 py-3"></th>
            </tr></thead>
            <tbody>
              {bonds.map((b) => {
                const expired = b.status === 'active' && b.expiryDate < today
                const expiringSoon = b.status === 'active' && !expired && b.expiryDate <= soon
                return (
                  <tr key={b.id} className="border-b border-slate-50 dark:border-slate-800/50">
                    <td className="px-4 py-3">
                      <div className="font-bold">{b.bondNumber}</div>
                      <div className="text-[11px] text-slate-400">{projects.find((p) => p.id === b.projectId)?.nameAr ?? 'عام'}</div>
                    </td>
                    <td className="px-4 py-3 text-[12px]">{BOND_TYPE_LABELS[b.type]}</td>
                    <td className="px-4 py-3 text-[12px]">{b.beneficiary}</td>
                    <td className="px-4 py-3">{fmt(b.amountMinor)}</td>
                    <td className="px-4 py-3 font-bold text-sky-600">{fmt(b.marginMinor)}</td>
                    <td className="px-4 py-3">
                      <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                        b.status === 'released' ? 'bg-emerald-500/10 text-emerald-600'
                        : b.status === 'forfeited' ? 'bg-rose-500/10 text-rose-600'
                        : expired ? 'bg-rose-500/10 text-rose-600'
                        : expiringSoon ? 'bg-amber-500/10 text-amber-600'
                        : 'bg-slate-500/10 text-slate-500'
                      }`}>
                        {b.status === 'released' ? '✅ مُرد' : b.status === 'forfeited' ? '❌ صودر' : expired ? `⚠️ انتهى ${b.expiryDate}` : b.expiryDate}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {b.status === 'active' && (
                        <div className="flex gap-1.5 justify-end">
                          <button onClick={() => openBondEdit(b)} data-bond-edit title="تعديل بيانات الخطاب — القيمة والهامش مقفولان" className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all"><Pencil size={15} /></button>
                          <Btn variant="soft" title="يُغلق الخطاب بعد الإفراج عنه، ويعود الهامش المحتجز إلى البنك. مصروف الإصدار لا يُسترد تلقائياً." onClick={() => settle(b, 'released')} className="!px-2 !py-1 !text-[11px]">رد الخطاب</Btn>
                          <Btn variant="danger" title="يُسجل مصادرة الهامش المحتجز وتحويله إلى مصروف عام؛ راجع مستند البنك والقيمة قبل التأكيد." onClick={() => settle(b, 'forfeited')} className="!px-2 !py-1 !text-[11px]">مصادرة</Btn>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="إصدار خطاب ضمان" subtitle="مستند بنكي: خطاب بغطاء نقدي ومصاريف إصدار">
        <div className="space-y-3"><DocSectionHead step="١" title="بيانات الخطاب وغطائه ومصاريفه" hint="الغطاء نقدية مقيّدة لا مصروف" />
          <div className="grid grid-cols-2 gap-3">
            <Field label="رقم الخطاب"><input value={bondNumber} onChange={(e) => setBondNumber(e.target.value)} className={inputCls} /></Field>
            <Field label="النوع">
              <QuickSelect value={type} onChange={(e) => setType(e.target.value as BondType)} className={inputCls}>
                {Object.entries(BOND_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </QuickSelect>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="الجهة المستفيدة"><input value={beneficiary} onChange={(e) => setBeneficiary(e.target.value)} className={inputCls} /></Field>
            <Field label="المشروع (اختياري)">
              <QuickSelect value={projectId} onChange={(e) => setProjectId(e.target.value ? Number(e.target.value) : '')} className={inputCls}>
                <option value="">عام (بلا مشروع)</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.nameAr}</option>)}
              </QuickSelect>
            </Field>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Field label={`قيمة الخطاب (${cur.symbol})`}><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            <Field label="الهامش المحجوز" hint="النقدية المجمدة بالبنك"><input value={margin} onChange={(e) => setMargin(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            <Field label="مصاريف الإصدار"><input value={fees} onChange={(e) => setFees(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="البنك المصدر">
              <QuickSelect value={bank} onChange={(e) => setBank(e.target.value)} className={inputCls}>
                {(banks.length ? banks : treasuries).map((t) => <option key={t.code} value={t.code}>{t.nameAr}</option>)}
              </QuickSelect>
            </Field>
            <Field label="تاريخ الانتهاء"><input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} className={inputCls} /></Field>
          </div>
          <DocOutcome>الأثر: <b>1109 هامش خطابات الضمان</b> مديناً بالهامش المحجوز · <b>5108 مصروفات عمومية</b> مديناً بمصاريف الإصدار · <b>البنك</b> دائناً بمجموعهما — وعند الإفراج يعود الهامش للبنك، وعند المصادرة يتحول إلى <b>5108</b>.</DocOutcome>
          <Btn onClick={save} shortcut="F9" className="w-full">إصدار الخطاب</Btn>
        </div>
      </Modal>

      {/* §94-مراجعة-2: تعديل خطاب ضمان نشط */}
      <Modal open={!!editBond} onClose={() => setEditBond(null)} title={editBond ? `تعديل بيانات ${editBond.bondNumber}` : ''} subtitle="بيانات الخطاب الظاهرة للبنك والمستفيد — القيم المالية قُيّدت ولا تُمس">
        {editBond && (
          <div className="grid grid-cols-2 gap-3" data-bond-edit-modal>
            <Field label="رقم الخطاب *"><input className={inputCls} value={ebNumber} onChange={(e) => setEbNumber(e.target.value)} aria-label="رقم الخطاب" /></Field>
            <Field label="النوع">
              <QuickSelect className={inputCls} value={ebType} onChange={(e) => setEbType(e.target.value as BondType)} aria-label="نوع الخطاب">
                {Object.entries(BOND_TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </QuickSelect>
            </Field>
            <Field label="الجهة المستفيدة *"><input className={inputCls} value={ebBeneficiary} onChange={(e) => setEbBeneficiary(e.target.value)} aria-label="الجهة المستفيدة" /></Field>
            <Field label="تاريخ الانتهاء *"><input className={inputCls} type="date" value={ebExpiry} onChange={(e) => setEbExpiry(e.target.value)} aria-label="تاريخ الانتهاء" /></Field>
            <div className="col-span-2 rounded-xl bg-slate-500/5 border border-slate-500/20 px-3 py-2 text-[12px] text-slate-500 font-bold">
              🔒 قيمة الخطاب {fmt(editBond.amountMinor)} والهامش {fmt(editBond.marginMinor)} والمصاريف {fmt(editBond.feesMinor)} مقفولة — قُيّدت عند الإصدار (1109 والبنك)
            </div>
            <div className="col-span-2 flex gap-2 justify-end pt-1">
              <Btn variant="ghost" onClick={() => setEditBond(null)}>إلغاء</Btn>
              <Btn onClick={saveBondEdit} data-bond-edit-save><Pencil size={14} /> حفظ التعديلات</Btn>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

/* ═══════════ عمال اليومية ═══════════ */
export function DailyWorkersPage() {
  const { projects, journal, dailyWorkers, dailyWorkRecords, addDailyWorker, updateDailyWorker, addDailyWorkRecord, updateDailyWorkRecord, settleDailyWorker } = useDataStore()
  const cur = useCur()
  const toast = useToast()
  const fmt = (m: number) => formatMinor(m, cur, false)

  /* §94-مراجعة-2: تعديل بيانات العامل — اليومية تسري على الأيام القادمة فقط */
  const [editWorker, setEditWorker] = useState<DailyWorker | null>(null)
  const [ewName, setEwName] = useState(''); const [ewPhone, setEwPhone] = useState(''); const [ewWage, setEwWage] = useState('')
  const openWorkerEdit = (w: DailyWorker) => { setEditWorker(w); setEwName(w.nameAr); setEwPhone(w.phone); setEwWage(String(w.dailyWageMinor / 10 ** cur.decimals)) }
  const saveWorkerEdit = () => {
    if (!editWorker) return
    try {
      const updated = updateDailyWorker(editWorker.id, { nameAr: ewName.trim(), phone: ewPhone.trim(), dailyWageMinor: toMinor(ewWage, cur.decimals) })
      toast.show(`عُدّلت بيانات ${updated.nameAr} ✓ — السجلات المسجلة محفوظة بأجرها وقت تسجيلها`)
      setEditWorker(null)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [wage, setWage] = useState('')

  const [recFor, setRecFor] = useState<number | null>(null)
  const [recProject, setRecProject] = useState<number | ''>('')
  const [recDate, setRecDate] = useState(todayLocalIso())
  const [recDays, setRecDays] = useState('1')
  const [recWage, setRecWage] = useState('')
  const [recNotes, setRecNotes] = useState('')

  const [settleTreasury, setSettleTreasury] = useState('1101')
  const [settleFor, setSettleFor] = useState<number | null>(null)
  const [settleAmount, setSettleAmount] = useState('')
  const [statementWorkerId, setStatementWorkerId] = useState<number | null>(null)
  const [editRecordId, setEditRecordId] = useState<number | null>(null)
  const [editDate, setEditDate] = useState(''); const [editDays, setEditDays] = useState(''); const [editWage, setEditWage] = useState(''); const [editNotes, setEditNotes] = useState('')
  const paidOf = (r: (typeof dailyWorkRecords)[number]) => r.settled ? r.wageMinor : (r.payments ?? []).reduce((sum, p) => sum + p.amountMinor, 0)


  const unsettledOf = (workerId: number) => dailyWorkRecords.filter((r) => r.workerId === workerId && !r.settled)

  const statementWorker = dailyWorkers.find(w => w.id === statementWorkerId)
  const statementRows = (workerId: number): StatementRow[] => {
    const items: Omit<StatementRow, 'balanceMinor'>[] = []
    for (const record of dailyWorkRecords.filter(r => r.workerId === workerId)) {
      const project = record.projectId == null ? 'تشغيل عام' : projects.find(p => p.id === record.projectId)?.nameAr ?? `مشروع #${record.projectId}`
      items.push({ date: record.date, docLabel: `يومية #${record.id} — ${record.days} يوم — ${project}${record.notes ? ` — ${record.notes}` : ''}`, debitMinor: record.wageMinor, creditMinor: 0 })
      const payments = record.payments?.length ? record.payments : record.settled ? [{ entryId: record.settlementId, amountMinor: record.wageMinor }] : []
      for (const payment of payments) {
        const entry = journal.find(j => j.id === payment.entryId)
        items.push({ date: entry?.date ?? 'غير مثبت', docLabel: `دفعة لليومية #${record.id} — قيد #${payment.entryId ?? 'غير مثبت'}${entry ? '' : ' — تاريخ الدفعة غير مثبت'}`, debitMinor: 0, creditMinor: payment.amountMinor })
      }
    }
    let balance = 0
    return items.sort((a, b) => a.date.localeCompare(b.date) || b.debitMinor - a.debitMinor).map(row => ({ ...row, balanceMinor: balance += row.debitMinor - row.creditMinor }))
  }
  const printStatement = () => {
    if (!statementWorker) return
    const workerId = statementWorker.id
    const build = () => renderStatementHtml({ shopName: useAppStore.getState().setup.shopName, headerLines: [], title: 'كشف يوميات ودفعات العامل', partyName: statementWorker.nameAr, partyDetails: statementWorker.phone ? [statementWorker.phone] : [], rows: statementRows(workerId), debitLabel: 'أجور العمل', creditLabel: 'المدفوع', balanceMeaning: ['متبقي للعامل', 'رصيد زائد'], cur })
    printHtml(build(), { preview: { title: 'معاينة كشف العامل', rebuild: build } })
  }

  const saveWorker = () => {
    try {
      addDailyWorker({ nameAr: name.trim(), phone: phone.trim(), dailyWageMinor: toMinor(wage, cur.decimals) })
      toast.show('سُجل العامل ✅')
      setOpen(false); setName(''); setPhone(''); setWage('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const saveRecord = () => {
    if (recFor == null) return
    try {
      // المشروع اختياري (أمر التعديل): بلا مشروع = عمالة تشغيل عام → مصروف عمومي 5108
      const r = addDailyWorkRecord({ workerId: recFor, projectId: recProject === '' ? null : (recProject as number), date: recDate, days: Number(recDays) || 0, notes: recNotes, ...(recWage.trim() ? { wageMinor: toMinor(recWage, cur.decimals) } : {}) })
      toast.show(`سُجل ${r.days} يوم عمل بأجر ${fmt(r.wageMinor)}${r.projectId == null ? ' — تشغيل عام' : ''} ✅`)
      setRecFor(null)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const doSettle = (workerId: number) => {
    try {
      const r = settleDailyWorker(workerId, settleTreasury, settleAmount.trim() ? toMinor(settleAmount, cur.decimals) : undefined)
      setSettleFor(null)
      toast.show(`سُويت ${r.recordCount} سجلاً بإجمالي ${fmt(r.total)} — دخلت تكاليف مشاريعها ✅`)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><CalendarClock className="w-6 h-6 text-orange-500" /> عمال اليومية</h1>
        <div className="flex gap-2 items-center">
          <div className="w-44"><TreasuryPicker value={settleTreasury} onChange={setSettleTreasury} compact /></div>
          <Btn onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> عامل جديد</Btn>
        </div>
      </div>
      <div className="text-sm text-slate-500">سجّل أيام العمل أولاً بأول — عند الصرف يدخل الجزء المربوط بمشروع تكاليفه (5110)، وبلا مشروع يُرحَّل مصروف تشغيل عام (5108)</div>

      {dailyWorkers.length === 0 ? (
        <EmptyState icon="⛏️" title="لا عمال يومية" sub="عمال المواقع بأجر يومي خارج المسير الشهري: سجّل أيامهم على المشاريع وسوِّ مستحقاتهم أسبوعياً" />
      ) : (
        <div className="grid md:grid-cols-2 gap-3">
          {dailyWorkers.map((w) => {
            const unsettled = unsettledOf(w.id)
            const due = unsettled.reduce((s, r) => s + r.wageMinor - paidOf(r), 0)
            return (
              <div key={w.id} className={`${card} p-4 space-y-2 anim-up`}>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-bold">{w.nameAr}</div>
                    <div className="text-[11px] text-slate-400">اليومية {fmt(w.dailyWageMinor)} {w.phone && `— ${w.phone}`}</div>
                  </div>
                  <div className="text-left">
                    <div className="text-[11px] text-slate-400 font-bold">مستحق غير مسدد</div>
                    <div className={`font-black ${due > 0 ? 'text-rose-500' : 'text-emerald-600'}`}>{fmt(due)}</div>
                  </div>
                </div>
                {dailyWorkRecords.some(r => r.workerId === w.id) && (
                  <details className="text-xs text-slate-600 dark:text-slate-300"><summary className="cursor-pointer font-bold">سجلات العمل والدفعات</summary>
                    {dailyWorkRecords.filter(r => r.workerId === w.id).map(r => (
                      <div key={r.id} className="border-b py-2">
                        <div>{r.date} — {r.days} يوم — {r.projectId == null ? 'تشغيل عام' : projects.find(p => p.id === r.projectId)?.nameAr ?? 'مشروع غير موجود'}</div>
                        {r.notes && <div>البيان: {r.notes}</div>}
                        <div>الأجر {fmt(r.wageMinor)} — المدفوع {fmt(paidOf(r))} — المتبقي {fmt(r.wageMinor - paidOf(r))}</div>
                        {(r.payments ?? []).map((p, i) => <div key={i}>دفعة {fmt(p.amountMinor)} — قيد #{p.entryId}</div>)}
                        {r.settled && !r.payments?.length && <div>تسوية سابقة — قيد #{r.settlementId ?? 'غير محدد'}</div>}
                        {!r.settled && r.settlementId == null && !r.payments?.length && <button type="button" className="text-sky-600 underline" onClick={() => { setEditRecordId(r.id); setEditDate(r.date); setEditDays(String(r.days)); setEditWage(String(r.wageMinor / 10 ** cur.decimals)); setEditNotes(r.notes ?? '') }}>تعديل سجل العمل</button>}
                      </div>
                    ))}
                  </details>
                )}
                <button type="button" className="text-xs font-bold text-sky-700 underline" onClick={() => setStatementWorkerId(w.id)}>كشف العمل والدفعات والطباعة</button>
                <div className="flex gap-2">
                  <Btn variant="soft" onClick={() => { setRecFor(w.id); setRecProject(''); setRecDays('1'); setRecWage(''); setRecNotes(''); setRecDate(todayLocalIso()) }} className="flex-1 !text-[12px]">+ يوم عمل</Btn>
                  <Btn onClick={() => { setSettleFor(w.id); setSettleAmount('') }} disabled={due <= 0} className="flex-1 !text-[12px]">تسوية {due > 0 && fmt(due)}</Btn>
                  <button onClick={() => openWorkerEdit(w)} data-dw-edit title="تعديل بيانات العامل وأجره — الأجر يسري على الأيام القادمة" className="p-2 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all"><Pencil size={15} /></button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="عامل يومية جديد" subtitle="ملف عامل: أجره اليومي الذي تُحسب به أيام العمل">
        <div className="space-y-3"><DocSectionHead step="١" title="بيانات العامل وأجره اليومي" hint="التسجيل تعريف فقط — الأجر يُستحق بيوم العمل" />
          <Field label="الاسم"><input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="الهاتف (اختياري)"><input value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} /></Field>
            <Field label={`الأجر اليومي (${cur.symbol})`}><input value={wage} onChange={(e) => setWage(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
          </div>
          <DocOutcome>الأثر: <b>لا قيد</b> عند تسجيل العامل — وأيام عمله تتراكم حتى التسوية، فتُقيَّد تكلفةً على المشروع (<b>5110</b>) أو مصروفاً عمومياً (<b>5108</b>) بحسب ارتباط كل يوم.</DocOutcome>
          <Btn onClick={saveWorker} className="w-full">تسجيل العامل</Btn>
        </div>
      </Modal>

      <Modal open={recFor != null} onClose={() => setRecFor(null)} title="تسجيل يوم عمل" subtitle="مستند عمالة: يوم عمل بأجره وربطه بمشروعه ثم صرفه أو تأجيله">
        <div className="space-y-3"><DocSectionHead step="١" title="المشروع واليوم والأجر وطريقة الصرف" hint="بلا مشروع ⇒ تشغيل عام لا تكلفة مشروع" />
          <Field label="المشروع (اختياري)" hint="بلا مشروع = عمالة تشغيل عام — تُرحَّل مصروفاً عمومياً (5108) لا تكلفة مشروع">
            <QuickSelect value={recProject} onChange={(e) => setRecProject(e.target.value ? Number(e.target.value) : '')} className={inputCls}>
              <option value="">🏢 تشغيل عام (بلا مشروع)</option>
              {projects.filter((p) => p.status !== 'completed').map((p) => <option key={p.id} value={p.id}>{p.nameAr}</option>)}
            </QuickSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="التاريخ"><input type="date" value={recDate} onChange={(e) => setRecDate(e.target.value)} className={inputCls} /></Field>
            <Field label="عدد الأيام" hint="نصف يوم = 0.5"><input value={recDays} onChange={(e) => setRecDays(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
          </div>
          <Field label={`أجر هذا السجل (${cur.symbol}) — اختياري`} hint="اتركه فارغاً لحساب الأجر تلقائياً من عدد الأيام واليومية؛ أو اكتب الأجر المتفق عليه لهذا السجل فقط.">
            <input aria-label="أجر سجل العمل" value={recWage} onChange={(e) => setRecWage(e.target.value)} inputMode="decimal" className={inputCls} placeholder="يُحسب تلقائياً" />
          </Field>
          {recFor != null && !recWage.trim() && <p className="text-xs text-slate-500">الأجر المحسوب: {fmt(Number.isFinite(Number(recDays)) && Number(recDays) >= 0 && Number(recDays) <= 31 ? Math.round((dailyWorkers.find(w => w.id === recFor)?.dailyWageMinor ?? 0) * Number(recDays)) : 0)}</p>}
          <Field label="بيان العمل / ملاحظات (اختياري)"><textarea aria-label="ملاحظات يوم العمل" value={recNotes} onChange={e => setRecNotes(e.target.value)} maxLength={500} className={inputCls} placeholder="مثال: أعمال دهان الدور الأول" /></Field>
          <DocOutcome>الأثر: <b>لا قيد</b> لحظة تسجيل اليوم — يتراكم على العامل؛ وعند تسوية أيامه يُقيَّد <b>5110 تكلفة تنفيذ المشاريع</b> بما ارتبط بمشروع و<b>5108 مصروفات عمومية</b> بما كان تشغيلاً عاماً، مقابل <b>الخزينة</b> دائناً.</DocOutcome>
          <Btn onClick={saveRecord} shortcut="F9" className="w-full">تسجيل</Btn>
        </div>
      </Modal>

      <Modal open={statementWorkerId != null} onClose={() => setStatementWorkerId(null)} title="كشف يوميات ودفعات العامل" subtitle={statementWorker?.nameAr ?? ''}>
        {statementWorker && <div className="space-y-3" data-daily-worker-statement>
          <p className="text-xs text-slate-500">سجل تشغيلي: تضاف اليومية عند تسجيلها، ويخصم الصرف بتاريخ قيده. القيد المحاسبي للتكلفة يُثبت عند الصرف.</p>
          <div className="overflow-x-auto"><table className="w-full text-sm text-right"><thead><tr><th>التاريخ</th><th>البيان</th><th>أجور العمل</th><th>المدفوع</th><th>الرصيد</th></tr></thead><tbody>
            {statementRows(statementWorker.id).map((row, i) => <tr key={i} className="border-t"><td>{row.date}</td><td>{row.docLabel}</td><td>{row.debitMinor ? fmt(row.debitMinor) : '—'}</td><td>{row.creditMinor ? fmt(row.creditMinor) : '—'}</td><td>{fmt(row.balanceMinor)}</td></tr>)}
          </tbody></table></div>
          <Btn onClick={printStatement}><Printer size={14} /> طباعة الكشف</Btn>
        </div>}
      </Modal>

      <Modal open={settleFor != null} onClose={() => setSettleFor(null)} title="صرف أجور العامل" subtitle="توزع الدفعة على أقدم السجلات أولاً">
        <div className="space-y-3">
          <p>المتبقي: {fmt(settleFor == null ? 0 : unsettledOf(settleFor).reduce((sum, r) => sum + r.wageMinor - paidOf(r), 0))}</p>
          <Field label={`المبلغ المصروف (${cur.symbol})`} hint="اتركه فارغاً لسداد الرصيد كاملاً"><input aria-label="مبلغ الدفعة" value={settleAmount} onChange={e => setSettleAmount(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
          <DocOutcome>عند الصرف: تكلفة المشروع <b>5110 مديناً</b> أو مصروف التشغيل <b>5108 مديناً</b> مقابل <b>الخزينة دائناً</b>؛ التسجيل لا ينشئ قيد استحقاق.</DocOutcome>
          <Btn onClick={() => { if (settleFor != null) doSettle(settleFor) }} className="w-full">تأكيد صرف الدفعة</Btn>
        </div>
      </Modal>
      <Modal open={editRecordId != null} onClose={() => setEditRecordId(null)} title="تعديل سجل العمل" subtitle="متاح فقط قبل صرف أي دفعة لهذا السجل">
        <div className="space-y-3">
          <Field label="التاريخ"><input aria-label="تاريخ سجل العمل" type="date" value={editDate} onChange={e => setEditDate(e.target.value)} className={inputCls} /></Field>
          <Field label="عدد الأيام"><input aria-label="أيام سجل العمل" value={editDays} onChange={e => setEditDays(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
          <Field label="أجر السجل"><input aria-label="تعديل أجر السجل" value={editWage} onChange={e => setEditWage(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
          <Field label="بيان العمل / ملاحظات"><textarea aria-label="تعديل ملاحظات يوم العمل" value={editNotes} onChange={e => setEditNotes(e.target.value)} maxLength={500} className={inputCls} /></Field>
          <Btn className="w-full" onClick={() => { try { if (editRecordId == null) return; updateDailyWorkRecord(editRecordId, { date: editDate, days: Number(editDays), wageMinor: toMinor(editWage, cur.decimals), notes: editNotes }); setEditRecordId(null); toast.show('عُدّل سجل العمل') } catch (e) { toast.show((e as Error).message, 'error') } }}>حفظ سجل العمل</Btn>
        </div>
      </Modal>

      {/* §94-مراجعة-2: تعديل عامل يومية */}
      <Modal open={!!editWorker} onClose={() => setEditWorker(null)} title={editWorker ? `تعديل — ${editWorker.nameAr}` : ''} subtitle="بيانات العامل وأجره اليومي">
        {editWorker && (
          <div className="grid grid-cols-2 gap-3" data-dw-edit-modal>
            <Field label="الاسم *"><input className={inputCls} value={ewName} onChange={(e) => setEwName(e.target.value)} aria-label="اسم العامل" /></Field>
            <Field label="الهاتف"><input className={inputCls} value={ewPhone} onChange={(e) => setEwPhone(e.target.value)} aria-label="هاتف العامل" /></Field>
            <Field label={`الأجر اليومي (${cur.symbol}) *`} hint="يسري على أيام العمل القادمة — المسجلة محفوظة بأجرها">
              <input className={inputCls} inputMode="decimal" value={ewWage} onChange={(e) => setEwWage(e.target.value)} aria-label="الأجر اليومي" />
            </Field>
            <div className="col-span-2 flex gap-2 justify-end pt-1">
              <Btn variant="ghost" onClick={() => setEditWorker(null)}>إلغاء</Btn>
              <Btn onClick={saveWorkerEdit} data-dw-edit-save><Pencil size={14} /> حفظ التعديلات</Btn>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
