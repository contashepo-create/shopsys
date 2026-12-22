import { PartyQuickPicker, QuickSelect } from '../components/KeyboardPickers.tsx'
/**
 * صفحات أوامر التعديل — عمليات المشاريع المتقدمة:
 * MaterialIssuesPage — أذون صرف مواد (متوسط مرجح، صارف/مستلم إلزاميان، وحدات متعددة)
 * ClientCollectionsPage — تحصيلات العملاء (FIFO تلقائي + مطابقة محددة اختيارية)
 * EvmDashboardPage — لوحة القيمة المكتسبة (موازنة/فعلي/إنجاز + تنبيهات تجاوز)
 * ApprovalsPage — مسارات الموافقات التسلسلية وطلبات الاعتماد
 */
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PackageMinus, Plus, Trash2, HandCoins, Gauge, ShieldCheck, CheckCircle2, XCircle, AlertTriangle, ListChecks } from 'lucide-react'
import { useDataStore, useRawDataStore } from '../../data/repo.ts'
import { withInvoiceCommitLock } from '../../data/invoiceCommitLock.ts'
import { inventoryOutflowFingerprint } from './inventoryOutflowFingerprint.ts'
import { todayLocalIso } from '../../core/time.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor, toMinor } from '../../core/money.ts'
import { APPROVAL_ACTION_LABELS, type ApprovalAction, type IssueLineInput } from '../../core/projectOps.ts'
import { Btn, Field, inputCls, Modal, useToast, EmptyState } from '../components/ui.tsx'
import { TreasuryPicker } from '../components/TreasuryPicker.tsx'
import { eligiblePaymentTerminals } from '../../core/paymentTerminalEligibility.ts'
import { DocSectionHead, DocOutcome } from '../components/DocSection.tsx'
import { FinancialDataReviewError } from '../../core/financialDataReview.ts'

const card = 'rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800'

function useCur() {
  const { setup } = useAppStore()
  return useMemo(
    () => (setup.countryCode && getCountry(setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' },
    [setup.countryCode],
  )
}

/* ═══════════════ أذون صرف المواد ═══════════════ */

interface DraftIssueLine { itemId: string; qty: string; unitAr: string }

export function MaterialIssuesPage() {
  const { materialRequisitions, projects, employees, items } = useDataStore()
  const cur = useCur()
  const toast = useToast()
  const fmt = (m: number) => formatMinor(m, cur, false)

  const [open, setOpen] = useState(false)
  const [projectId, setProjectId] = useState('')
  const [issuedBy, setIssuedBy] = useState('')
  const [receivedBy, setReceivedBy] = useState('')
  const [lines, setLines] = useState<DraftIssueLine[]>([])
  const [notes, setNotes] = useState('')
  const [date, setDate] = useState(() => todayLocalIso())
  const [saving, setSaving] = useState(false)
  const pending = useRef(false), basis = useRef('')
  const signature = JSON.stringify([open, projectId, issuedBy, receivedBy, lines, notes, date])
  const currentSignature = useRef(signature)
  useLayoutEffect(() => { currentSignature.current = signature }, [signature])
  const fingerprint = () => {
    const s = useRawDataStore.getState()
    return JSON.stringify([inventoryOutflowFingerprint(), s.projects, s.employees, s.materialRequisitions, s.stockMoves, s.projectCosts, s.approvalFlows, s.approvalRequests])
  }

  const activeEmployees = employees.filter((e) => e.active)
  const stockItems = items.filter((it) => it.isActive)

  const openNew = () => {
    setProjectId(''); setIssuedBy(''); setReceivedBy(''); setNotes('')
    setLines([{ itemId: '', qty: '1', unitAr: '' }])
    setDate(todayLocalIso()); basis.current = fingerprint()
    setOpen(true)
  }

  const unitsOf = (itemId: string) => {
    const it = items.find((x) => x.id === Number(itemId))
    if (!it) return []
    return [it.baseUnit, ...it.extraUnits.map((u) => u.nameAr)]
  }

  const save = async () => {
    if (pending.current) return
    pending.current = true; setSaving(true)
    const expectedSignature = signature
    let committed = false
    try {
      const req = await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        if (currentSignature.current !== expectedSignature || fingerprint() !== basis.current) throw new Error('تغير نموذج الإذن أو بيانات المشروع والمخزون — أغلق النافذة وراجع البيانات')
        if (lines.some(l => !l.itemId || !Number.isSafeInteger(Number(l.itemId)) || Number(l.itemId) <= 0)) throw new Error('اختر صنفاً لكل سطر أو احذف السطر الفارغ قبل صرف المواد')
        const parsed: IssueLineInput[] = lines.map(l => ({ itemId: Number(l.itemId), qty: Number(l.qty), unitAr: l.unitAr }))
        const result = useRawDataStore.getState().issueMaterials({
          projectId: Number(projectId), issuedByEmployeeId: Number(issuedBy), receivedByEmployeeId: Number(receivedBy),
          lines: parsed, notes: notes.trim(), date,
        })
        committed = true
        return result
      })
      toast.show(`صدر إذن الصرف ${req.reqNumber} بتكلفة ${fmt(req.totalCostMinor)} — حُمِّلت على المشروع ✅`)
      setOpen(false)
    } catch (e) {
      if (committed) { setOpen(false); toast.show('سُجل الإذن محلياً لكن تعذر تأكيد الحفظ — راجع الإذن والقيد والمخزون قبل إعادة المحاولة', 'error') }
      else toast.show(e instanceof Error ? e.message : 'تعذر تأمين إذن الصرف', 'error')
    } finally { pending.current = false; setSaving(false) }
  }

  return (
    <div className="space-y-4">
      <div className="anim-up flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><PackageMinus className="w-6 h-6 text-orange-500" /> أذون صرف المواد</h1>
        <Btn onClick={openNew}><Plus size={15} /> إذن صرف</Btn>
      </div>
      <div className="text-sm text-slate-500">
        صرف مواد من المخزن لمشروع: التكلفة بالمتوسط المرجح تُحمَّل تكلفةً مباشرة على المشروع (5110/1103) —
        بصارف (أمين مخزن) ومستلم (مهندس موقع) إلزاميين، ومنع صارم للرصيد السالب، وتدقيق كامل للحركة.
      </div>

      {materialRequisitions.length === 0 ? (
        <div className={card}><EmptyState icon="📦" title="لا أذون صرف بعد" sub="المواد المصروفة للمواقع تخرج بمستند رسمي موقّع بين أمين المخزن ومهندس الموقع" /></div>
      ) : (
        <div className={`anim-up ${card} overflow-hidden`}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-right text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
                <th className="px-4 py-3 font-bold">الإذن</th>
                <th className="px-4 py-3 font-bold">المشروع</th>
                <th className="px-4 py-3 font-bold">الأصناف</th>
                <th className="px-4 py-3 font-bold">التكلفة</th>
                <th className="px-4 py-3 font-bold">الصارف ← المستلم</th>
              </tr>
            </thead>
            <tbody>
              {[...materialRequisitions].reverse().map((r, i) => (
                <tr key={r.id} style={{ animationDelay: `${i * 25}ms` }} className="anim-in border-b border-slate-50 dark:border-slate-800/50">
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-800 dark:text-white">{r.reqNumber}</div>
                    <div className="text-[11px] text-slate-400">{r.date.slice(0, 10)}{r.notes && ` — ${r.notes}`}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{projects.find((p) => p.id === r.projectId)?.nameAr ?? '—'}</td>
                  <td className="px-4 py-3 text-[12px] text-slate-500">
                    {r.lines.map((l, j) => <div key={j}>{l.nameAr}: {l.qty} {l.unitAr}{l.unitFactor !== 1 && ` (= ${l.baseQty})`}</div>)}
                  </td>
                  <td className="px-4 py-3 font-black text-orange-600">{fmt(r.totalCostMinor)}</td>
                  <td className="px-4 py-3 text-[12px] text-slate-500">{r.issuedByName} ← {r.receivedByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="إذن صرف مواد لمشروع" wide subtitle="مستند إذن صرف: خروج مواد من المخزن إلى مشروع">
        <div className="space-y-4"><DocSectionHead step="١" title="المشروع والمواد المنصرفة" hint="صرف المواد تكلفة مشروع لا مصروف عام" />
          <Field label="تاريخ صرف المواد"><input aria-label="تاريخ صرف المواد" type="date" value={date} min={todayLocalIso()} max={todayLocalIso()} onChange={e => setDate(e.target.value)} className={inputCls} dir="ltr" /></Field>
          <p className="text-[11px] text-slate-500">الترحيل بتاريخ اليوم فقط ومن مخزن الصنف الأساسي؛ الماضي غير متاح لعدم إثبات رصيده وتكلفته. صرف الدفعة المنتهية يخضع لقرار الموقع، فراجع الصلاحية قبل التسجيل.</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="المشروع *">
              <QuickSelect value={projectId} onChange={(e) => setProjectId(e.target.value)} className={inputCls}>
                <option value="">— اختر —</option>
                {projects.filter((p) => p.status !== 'completed').map((p) => <option key={p.id} value={p.id}>{p.code} — {p.nameAr}</option>)}
              </QuickSelect>
            </Field>
            <Field label="الصارف (أمين المخزن) *" hint="إلزامي من سجل الموظفين">
              <QuickSelect value={issuedBy} onChange={(e) => setIssuedBy(e.target.value)} className={inputCls}>
                <option value="">— اختر —</option>
                {activeEmployees.map((e) => <option key={e.id} value={e.id}>{e.nameAr}{e.jobTitle && ` (${e.jobTitle})`}</option>)}
              </QuickSelect>
            </Field>
            <Field label="المستلم (مهندس الموقع/المشرف) *" hint="إلزامي — لا يكون الصارف نفسه">
              <QuickSelect value={receivedBy} onChange={(e) => setReceivedBy(e.target.value)} className={inputCls}>
                <option value="">— اختر —</option>
                {activeEmployees.map((e) => <option key={e.id} value={e.id}>{e.nameAr}{e.jobTitle && ` (${e.jobTitle})`}</option>)}
              </QuickSelect>
            </Field>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[12px] font-bold text-slate-600 dark:text-slate-300">الأصناف المنصرفة</span>
              <Btn variant="soft" onClick={() => setLines((l) => [...l, { itemId: '', qty: '1', unitAr: '' }])}>+ صنف</Btn>
            </div>
            <div className="space-y-2">
              {lines.map((l, i) => {
                const it = items.find((x) => x.id === Number(l.itemId))
                return (
                  <div key={i} className="anim-in grid grid-cols-[1fr_90px_130px_36px] gap-2 items-center">
                    <QuickSelect value={l.itemId} onChange={(e) => setLines((arr) => arr.map((x, j) => (j === i ? { ...x, itemId: e.target.value, unitAr: '' } : x)))} className={inputCls}>
                      <option value="">— الصنف —</option>
                      {stockItems.map((x) => <option key={x.id} value={x.id}>{x.nameAr} (رصيد {x.stockQty} {x.baseUnit})</option>)}
                    </QuickSelect>
                    <input value={l.qty} onChange={(e) => setLines((arr) => arr.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} type="number" inputMode="decimal" step="any" min={0} className={inputCls} />
                    <QuickSelect value={l.unitAr || (it?.baseUnit ?? '')} onChange={(e) => setLines((arr) => arr.map((x, j) => (j === i ? { ...x, unitAr: e.target.value } : x)))} className={inputCls} disabled={!l.itemId}>
                      {unitsOf(l.itemId).map((u) => <option key={u} value={u}>{u}</option>)}
                    </QuickSelect>
                    <button onClick={() => setLines((arr) => arr.filter((_, j) => j !== i))} className="p-2 text-slate-300 hover:text-rose-500 transition-colors justify-self-center"><Trash2 size={15} /></button>
                  </div>
                )
              })}
            </div>
          </div>

          <Field label="ملاحظات"><input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} placeholder="صبّة القواعد — بلوك أ…" /></Field>
          <DocOutcome>الأثر: <b>5110 تكاليف مشروعات مقاولات</b> مديناً بتكلفة المنصرف على مركز تكلفة المشروع · <b>1103 المخزون</b> دائناً بها بالمتوسط المرجح لحظة الصرف.</DocOutcome><div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setOpen(false)}>إلغاء</Btn>
            <Btn onClick={() => void save()} shortcut="F9" disabled={saving || !projectId || !issuedBy || !receivedBy || lines.every((l) => !l.itemId)}>📦 صرف المواد</Btn>
          </div>
        </div>
      </Modal>
    </div>
  )
}

/* ═══════════════ تحصيلات العملاء FIFO ═══════════════ */

export function ClientCollectionsPage() {
  const { customers, clientSettlements, paymentTerminals, appUsers, currentUserId, getOpenClientInvoices, vouchers, projects } = useDataStore()
  const cur = useCur()
  const toast = useToast()
  const fmt = (m: number) => formatMinor(m, cur, false)

  const [customerId, setCustomerId] = useState('')
  const [amount, setAmount] = useState('')
  const [treasury, setTreasury] = useState('1101')
  const [terminalId, setTerminalId] = useState('')
  const [terminalReference, setTerminalReference] = useState('')
  const [cardLast4, setCardLast4] = useState('')
  const availableTerminals = eligiblePaymentTerminals(paymentTerminals, appUsers.find((user) => user.id === currentUserId), 'charge')
  const [specific, setSpecific] = useState(false)
  const [specificKey, setSpecificKey] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const draft = JSON.stringify([customerId, amount, treasury, terminalId, terminalReference, cardLast4, specific, specificKey, notes, cur])
  const currentDraft = useRef(draft)
  useLayoutEffect(() => { currentDraft.current = draft }, [draft])

  const openInvoices = customerId ? getOpenClientInvoices(Number(customerId)) : []
  const totalOpen = openInvoices.reduce((s, inv) => s + inv.dueMinor - inv.settledMinor, 0)
  const fingerprint = (id: number) => {
    const raw = useRawDataStore.getState(), live = useDataStore.getState(), app = useAppStore.getState()
    return JSON.stringify([raw.currentUserId, raw.activeBranchId, raw.branches, raw.appUsers, raw.employees, raw.roleOverrides, raw.customRoles, raw.treasuries, raw.paymentTerminals, raw.paymentTerminalTransactions, raw.journal, live.customers.filter(row => row.id === id), live.getOpenClientInvoices(id), app.setup, app.fiscalYears, todayLocalIso()])
  }
  const clearDraft = () => { setAmount(''); setNotes(''); setSpecificKey(''); setSpecific(false); setTerminalReference(''); setCardLast4('') }
  const collect = async () => {
    if (pending.current || !customerId || !amount) return
    pending.current = true; setSaving(true)
    let committed = false
    const expectedDraft = currentDraft.current, id = Number(customerId)
    try {
      const expected = fingerprint(id)
      const terminal = availableTerminals.find((row) => row.id === terminalId)
      if (terminalId && !terminal) throw new Error('ماكينة التحصيل غير متاحة — أعد اختيارها')
      const r = await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        if (currentDraft.current !== expectedDraft || fingerprint(id) !== expected) throw new Error('تغيرت بيانات التحصيل أو الذمم — أعد المراجعة قبل الترحيل')
        const result = useRawDataStore.getState().receiveClientPayment({
          customerId: id, amountMinor: toMinor(amount, cur.decimals), treasury: terminal?.settlementAccountCode ?? treasury,
          terminalPayment: terminal ? { terminalId: terminal.id, providerReference: terminalReference.trim(), cardLast4: cardLast4 || undefined } : undefined,
          specificDocKey: specific && specificKey ? specificKey : null, notes: notes.trim(),
        })
        committed = true
        return result
      })
      const applied = r.allocations.map((a) => `${a.docLabel}: ${fmt(a.appliedMinor)}`).join('، ')
      toast.show(`${r.settlementNumber} ✅ ${applied}${r.unallocatedMinor > 0 ? ` + ${fmt(r.unallocatedMinor)} تحت الحساب` : ''}`)
      if (currentDraft.current === expectedDraft) clearDraft()
    } catch (e) {
      if (committed) { if (currentDraft.current === expectedDraft) clearDraft(); toast.show('سُجل التحصيل محلياً لكن تعذر تأكيد الحفظ — راجع التحصيلات والدفتر قبل إعادة المحاولة', 'error') }
      else toast.show(e instanceof Error ? e.message : 'تعذر تأمين التحصيل', 'error')
    } finally { pending.current = false; setSaving(false) }
  }

  return (
    <div className="space-y-4">
      <div className="anim-up flex items-center gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><HandCoins className="w-6 h-6 text-emerald-500" /> تحصيلات العملاء</h1>
      </div>
      <div className="text-sm text-slate-500">
        التحصيل على مستوى حساب العميل الإجمالي: يُطفئ الفواتير والمستخلصات المفتوحة تلقائياً بالأقدم أولاً (FIFO) —
        وبمفتاح اختياري تُطابق دفعةً بفاتورة محددة. يشمل الرصيد الافتتاحي والذمم المستندية؛ وتخصيص الشيكات وما لم يوزَّع من التحصيلات تقديري.
      </div>

      <div className={`anim-up ${card} p-4 space-y-4`}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="العميل *">
            <PartyQuickPicker parties={customers} value={customerId ? Number(customerId) : 0} onChange={(id) => { setCustomerId(id ? String(id) : ''); setSpecificKey('') }} cashLabel="اختر العميل" label="بحث العميل" cashValue={0} />
          </Field>
          <Field label={`المبلغ المحصَّل (${cur.symbol}) *`}>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className={inputCls} />
          </Field>
          <Field label="طريقة التحصيل"><QuickSelect value={terminalId} onChange={(e) => setTerminalId(e.target.value)} className={inputCls}><option value="">نقدي/بنك</option>{availableTerminals.map((terminal) => <option key={terminal.id} value={terminal.id}>💳 {terminal.nameAr}</option>)}</QuickSelect></Field>
          {!terminalId && <Field label="إلى أي خزينة/بنك؟"><TreasuryPicker value={treasury} onChange={setTreasury} /></Field>}
          {terminalId && <><Field label="مرجع إيصال الماكينة (اختياري)"><input value={terminalReference} onChange={(e) => setTerminalReference(e.target.value)} className={inputCls}/></Field><Field label="آخر 4 أرقام (اختياري)"><input value={cardLast4} onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} className={inputCls}/></Field></>}
        </div>

        {customerId && (
          openInvoices.length === 0 ? (
            <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-[13px] font-bold text-emerald-700 dark:text-emerald-300">
              لا مستندات مفتوحة على هذا العميل ✓ — أي تحصيل يُسجَّل دفعة تحت الحساب
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-bold text-slate-600 dark:text-slate-300">المستندات المفتوحة (الأقدم أولاً)</span>
                <span className="text-[12px] font-black text-rose-500">إجمالي المفتوح: {fmt(totalOpen)}</span>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                <table className="w-full text-[12.5px]">
                  <tbody>
                    {openInvoices.map((inv) => {
                      const remaining = inv.dueMinor - inv.settledMinor
                      return (
                        <tr key={inv.docKey} className={`border-b border-slate-50 dark:border-slate-800/50 ${specific && specificKey === inv.docKey ? 'bg-emerald-500/10' : ''}`}>
                          <td className="px-3 py-2">
                            {specific && (
                              <input type="radio" name="specificInv" checked={specificKey === inv.docKey} onChange={() => setSpecificKey(inv.docKey)} className="ml-2 accent-emerald-600" />
                            )}
                            <span className="font-bold">{inv.docLabel}</span>
                            <span className="text-[11px] text-slate-400 mr-2">{inv.date === '0000-00-00' ? '—' : inv.date.slice(0, 10)}</span>
                          </td>
                          <td className="px-3 py-2 text-left font-black">{fmt(remaining)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
              <label className="flex items-center gap-2 text-[12.5px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={specific} onChange={(e) => { setSpecific(e.target.checked); if (!e.target.checked) setSpecificKey('') }} className="accent-emerald-600 w-4 h-4" />
                مطابقة محددة: خصّص هذه الدفعة لفاتورة بعينها (والباقي FIFO)
              </label>
            </div>
          )
        )}

        <Field label="ملاحظات"><input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} /></Field>
        <Btn onClick={() => void collect()} shortcut="F9" disabled={saving || !customerId || !amount} className="w-full">{saving ? 'جارٍ تأمين التحصيل…' : '💰 تحصيل وتوزيع تلقائي'}</Btn>
      </div>

      {/* §95 (محاذاة pro-acc): سندات القبض المرتبطة بمشروع — أثر تحليلي على المشروع، ورصيد العميل نُزل من طرف السند */}
      {vouchers.filter((v) => v.kind === 'receipt' && !v.reversalEntryId && v.projectId != null).length > 0 && (
        <div className={`anim-up ${card} overflow-hidden`} data-project-receipt-vouchers>
          <div className="px-4 py-3 text-[12px] font-black text-slate-500 border-b border-slate-100 dark:border-slate-800">سندات قبض مرتبطة بمشاريع — تحصيلات وُسمت على مشروع بعينه (لربحية المشروع وتحصيلاته)</div>
          <table className="w-full text-sm">
            <tbody>
              {[...vouchers].reverse().filter((v) => v.kind === 'receipt' && !v.reversalEntryId && v.projectId != null).slice(0, 30).map((v) => {
                const prj = projects.find((p) => p.id === v.projectId)
                const customerName = v.partyKind === 'customer' && v.partyId ? customers.find((c) => c.id === v.partyId)?.nameAr ?? '—' : v.description || 'قبض عام'
                return (
                  <tr key={v.id} className="border-b border-slate-50 dark:border-slate-800/50">
                    <td className="px-4 py-2.5">
                      <div className="font-bold">{v.voucherNumber} — {customerName}</div>
                      <div className="text-[11px] text-slate-400">{v.date.slice(0, 10)} · {prj ? `${prj.code} — ${prj.nameAr}` : '—'}</div>
                    </td>
                    <td className="px-4 py-2.5 text-left font-black text-emerald-600">{fmt(v.amountMinor)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {clientSettlements.length > 0 && (
        <div className={`anim-up ${card} overflow-hidden`}>
          <div className="px-4 py-3 text-[12px] font-black text-slate-500 border-b border-slate-100 dark:border-slate-800">سجل التحصيلات</div>
          <table className="w-full text-sm">
            <tbody>
              {[...clientSettlements].reverse().slice(0, 30).map((st) => (
                <tr key={st.id} className="border-b border-slate-50 dark:border-slate-800/50">
                  <td className="px-4 py-2.5">
                    <div className="font-bold">{st.settlementNumber} — {customers.find((c) => c.id === st.customerId)?.nameAr ?? '—'}</div>
                    <div className="text-[11px] text-slate-400">
                      {st.date.slice(0, 10)} · {st.allocations.map((a) => `${a.docLabel} (${fmt(a.appliedMinor)})`).join('، ')}
                      {st.unallocatedMinor > 0 && ` · تحت الحساب ${fmt(st.unallocatedMinor)}`}
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-left font-black text-emerald-600">{fmt(st.amountMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/* ═══════════════ لوحة القيمة المكتسبة EVM ═══════════════ */

export function EvmDashboardPage() {
  const { projects, boqItems, projectCosts, purchases, purchaseReturns, payrollSlips, payrollRuns, journal, purchaseOrders, subContracts, subCertificates, getProjectEvm } = useDataStore()
  const cur = useCur()
  const fmt = (m: number) => formatMinor(m, cur, false)
  const [projectId, setProjectId] = useState('')

  const review = useMemo(() => {
    void boqItems; void projectCosts; void purchases; void purchaseReturns; void payrollSlips; void payrollRuns; void journal; void purchaseOrders; void subContracts; void subCertificates
    if (!projectId) return { evm: null, failed: false }
    if (!projects.some(project => project.id === Number(projectId))) return { evm: null, failed: true }
    try { return { evm: getProjectEvm(Number(projectId)), failed: false } }
    catch (error) { if (error instanceof FinancialDataReviewError) return { evm: null, failed: true }; throw error }
  }, [projectId, getProjectEvm, projects, boqItems, projectCosts, purchases, purchaseReturns, payrollSlips, payrollRuns, journal, purchaseOrders, subContracts, subCertificates])
  const evm = review.evm

  const hasBoq = projectId ? boqItems.some((b) => b.projectId === Number(projectId)) : false

  return (
    <div className="space-y-4">
      <div className="anim-up flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><Gauge className="w-6 h-6 text-orange-500" /> القيمة المكتسبة EVM</h1>
        <QuickSelect value={projectId} onChange={(e) => setProjectId(e.target.value)} className={`${inputCls} !w-64`}>
          <option value="">— اختر مشروعاً —</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.nameAr}</option>)}
        </QuickSelect>
      </div>
      <div className="text-sm text-slate-500">
        مقارنة لحظية: الموازنة (التكلفة التقديرية للبنود) × الإنجاز مقابل التكلفة الفعلية المسجلة —
        مع مؤشر كفاءة التكلفة CPI وتنبيه فوري عند التجاوز.
      </div>
      <p role="note" className="text-amber-700 text-xs">مؤشرات EVM استرشادية وتشمل توزيع قسائم 5102 المثبت؛ لا تخصم مرتجعات الشراء ولا تشمل المسير المجمّع أو القسائم بلا توزيع. راجع اكتمال التكلفة قبل الاعتماد.</p>

      {review.failed ? <p role="alert" className="text-red-700">يلزم مراجعة تكاليف المشروع ومرتجعات الشراء وتوزيع الرواتب وقيودها قبل عرض مؤشرات القيمة المكتسبة.</p> : !projectId ? (
        <div className={card}><EmptyState icon="📊" title="اختر مشروعاً" sub="تُبنى اللوحة من جدول كميات المشروع (بتكاليفه التقديرية) وتكاليفه الفعلية" /></div>
      ) : !hasBoq ? (
        <div className={card}><EmptyState icon="🧮" title="لا جدول كميات لهذا المشروع" sub="أضف بنود BOQ بتكاليفها التقديرية (أو حوّل عرض سعر ببنوده) لتفعيل التحليل" /></div>
      ) : evm && (
        <>
          {evm.costOverrun && (
            <div className="anim-pop p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex items-center gap-3">
              <AlertTriangle className="w-6 h-6 text-rose-500 shrink-0" />
              <div className="text-[13px]">
                <div className="font-black text-rose-600 dark:text-rose-400">تنبيه: التكلفة الفعلية تتجاوز الموازنة المكتسبة بمقدار {fmt(evm.overrunMinor)}</div>
                <div className="text-rose-500/80">راجع بنود الصرف — الفعلي {fmt(evm.actualCostMinor)} مقابل موازنة مستحقة {fmt(evm.earnedBudgetMinor)} عند إنجاز {evm.progressPercent}٪</div>
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 lg:grid-cols-7 gap-3" data-evm-kpis>
            {[
              { label: 'موازنة الإتمام BAC', value: fmt(evm.budgetAtCompletionMinor), color: 'text-slate-700 dark:text-slate-200' },
              { label: 'القيمة المكتسبة EV', value: fmt(evm.earnedValueMinor), color: 'text-emerald-600' },
              { label: 'الموازنة المكتسبة', value: fmt(evm.earnedBudgetMinor), color: 'text-sky-600' },
              { label: 'التكلفة الفعلية AC', value: fmt(evm.actualCostMinor), color: evm.costOverrun ? 'text-rose-500' : 'text-slate-700 dark:text-slate-200' },
              { label: 'ملتزم — أوامر شراء/عقود باطن مفتوحة', value: fmt(evm.committedCostMinor), color: 'text-indigo-600 dark:text-indigo-300' },
              { label: 'الفعلي + الملتزم', value: fmt(evm.actualPlusCommittedMinor), color: 'text-slate-700 dark:text-slate-200' },
              { label: 'كفاءة التكلفة CPI', value: evm.cpi == null ? '—' : String(evm.cpi), color: evm.cpi != null && evm.cpi < 1 ? 'text-rose-500' : 'text-emerald-600' },
            ].map((kpi, i) => (
              <div key={i} style={{ animationDelay: `${i * 40}ms` }} className={`anim-up ${card} p-4`}>
                <div className="text-[11px] font-bold text-slate-400">{kpi.label}</div>
                <div className={`text-lg font-black mt-1 ${kpi.color}`}>{kpi.value}</div>
              </div>
            ))}
          </div>
          <div className={`anim-up ${card} overflow-hidden`}>
            <div className="px-4 py-3 text-[12px] font-black text-slate-500 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <ListChecks size={14} /> البنود (مراكز التكلفة) — الإنجاز الكلي {evm.progressPercent}٪
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-right text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-2.5 font-bold">البند</th>
                  <th className="px-4 py-2.5 font-bold">الموازنة</th>
                  <th className="px-4 py-2.5 font-bold">القيمة المكتسبة</th>
                  <th className="px-4 py-2.5 font-bold">الموازنة المكتسبة</th>
                </tr>
              </thead>
              <tbody>
                {evm.lines.map((l) => (
                  <tr key={l.boqItemId} className="border-b border-slate-50 dark:border-slate-800/50">
                    <td className="px-4 py-2.5"><span className="text-[11px] text-slate-400 ml-1">{l.code}</span> {l.descriptionAr}</td>
                    <td className="px-4 py-2.5 font-bold">{fmt(l.budgetCostMinor)}</td>
                    <td className="px-4 py-2.5 font-bold text-emerald-600">{fmt(l.earnedValueMinor)}</td>
                    <td className="px-4 py-2.5 font-bold text-sky-600">{fmt(l.earnedBudgetMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

/* ═══════════════ الموافقات التسلسلية ═══════════════ */

const ALL_ACTIONS: ApprovalAction[] = ['quotation_to_project', 'material_requisition', 'sub_certificate', 'project_extract']

export function ApprovalsPage() {
  const { approvalFlows, approvalRequests, employees, setApprovalFlow, requestApproval, decideApproval, appUsers, currentUserId } = useDataStore()
  const cur = useCur()
  const ownerName = useAppStore((s) => s.setup.ownerName)
  const toast = useToast()

  /* تحرير مسار */
  const [editAction, setEditAction] = useState<ApprovalAction | null>(null)
  const [steps, setSteps] = useState<{ roleAr: string; employeeId: string }[]>([])
  const [flowActive, setFlowActive] = useState(true)
  /* حد مالي اختياري (سد فجوة تقرير النشاط #11): فارغ = الاعتماد مطلوب لكل مستند دون استثناء */
  const [thresholdStr, setThresholdStr] = useState('')

  const openFlow = (action: ApprovalAction) => {
    const existing = approvalFlows.find((f) => f.action === action)
    setSteps(existing ? existing.steps.map((s) => ({ roleAr: s.roleAr, employeeId: s.employeeId == null ? '' : String(s.employeeId) })) : [{ roleAr: 'مهندس الموقع', employeeId: '' }, { roleAr: 'مدير المشروع', employeeId: '' }])
    setFlowActive(existing ? existing.active : true)
    setThresholdStr(existing?.thresholdMinor != null ? String(formatMinor(existing.thresholdMinor, cur, false)).replace(/[^\d.]/g, '') : '')
    setEditAction(action)
  }

  const saveFlow = () => {
    if (!editAction) return
    try {
      const thresholdMinor = thresholdStr.trim() ? toMinor(Number(thresholdStr), cur.decimals) : null
      setApprovalFlow(editAction, steps.map((s) => ({ roleAr: s.roleAr, employeeId: s.employeeId ? Number(s.employeeId) : null })), flowActive, thresholdMinor)
      toast.show(`حُفظ مسار «${APPROVAL_ACTION_LABELS[editAction]}» ✅`)
      setEditAction(null)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  /* طلب جديد */
  const [reqOpen, setReqOpen] = useState(false)
  const [reqAction, setReqAction] = useState<ApprovalAction>('material_requisition')
  const [reqSubject, setReqSubject] = useState('')
  const [reqRef, setReqRef] = useState('')

  const saveRequest = () => {
    try {
      requestApproval(reqAction, reqSubject.trim() || APPROVAL_ACTION_LABELS[reqAction], Number(reqRef) || 0)
      toast.show('أُنشئ طلب الاعتماد — بانتظار المستوى الأول ✅')
      setReqOpen(false); setReqSubject(''); setReqRef('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const decide = (id: number, decision: 'approved' | 'rejected') => {
    try {
      const r = decideApproval(id, decision, appUsers.find((u) => u.id === currentUserId)?.nameAr ?? ownerName ?? 'المالك', '') // D-3: هوية المعتمِد من الجلسة
      toast.show(r.status === 'approved' ? '✅ اكتمل الاعتماد — يمكن تنفيذ الإجراء الآن' : r.status === 'rejected' ? 'رُفض الطلب' : `تمت الموافقة — بانتظار المستوى ${r.currentStep + 1}`)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const pending = approvalRequests.filter((r) => r.status === 'pending')
  const resolved = approvalRequests.filter((r) => r.status !== 'pending')

  return (
    <div className="space-y-4">
      <div className="anim-up flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><ShieldCheck className="w-6 h-6 text-violet-500" /> الموافقات التسلسلية</h1>
        <Btn onClick={() => setReqOpen(true)}><Plus size={15} /> طلب اعتماد</Btn>
      </div>
      <div className="text-sm text-slate-500">
        مسارات موافقات متعددة المستويات (مهندس موقع ← مدير مشروع ← محاسب أول…) على الإجراءات الحرجة —
        الإجراء ذو المسار النشط لا يُنفَّذ إلا باعتماد مكتمل، وكل اعتماد يُستهلك بتنفيذ واحد.
      </div>

      {/* المسارات */}
      <div className="grid sm:grid-cols-2 gap-3">
        {ALL_ACTIONS.map((action, i) => {
          const flow = approvalFlows.find((f) => f.action === action)
          return (
            <div key={action} style={{ animationDelay: `${i * 40}ms` }} className={`anim-up ${card} p-4 space-y-2`}>
              <div className="flex items-center justify-between">
                <span className="font-bold text-[13.5px]">{APPROVAL_ACTION_LABELS[action]}</span>
                <span className={`text-[10.5px] px-2 py-0.5 rounded-full font-bold ${flow?.active ? 'bg-violet-500/10 text-violet-600' : 'bg-slate-500/10 text-slate-400'}`}>
                  {flow?.active ? '🔒 مسار نشط' : 'حر (بلا موافقات)'}
                </span>
              </div>
              {flow && flow.steps.length > 0 && (
                <div className="text-[11.5px] text-slate-500">{flow.steps.map((s) => s.roleAr).join(' ← ')}</div>
              )}
              {flow?.active && flow.thresholdMinor != null && (
                <div className="text-[11px] text-amber-600 font-bold">فوق {formatMinor(flow.thresholdMinor, cur, false)} فقط — وإلا يمر حراً</div>
              )}
              <Btn variant="soft" onClick={() => openFlow(action)} className="!text-[12px]">⚙️ ضبط المسار</Btn>
            </div>
          )
        })}
      </div>

      {/* الطلبات المعلقة */}
      {pending.length > 0 && (
        <div className={`anim-up ${card} overflow-hidden`}>
          <div className="px-4 py-3 text-[12px] font-black text-slate-500 border-b border-slate-100 dark:border-slate-800">طلبات بانتظار الاعتماد ({pending.length})</div>
          {pending.map((r) => {
            const flow = approvalFlows.find((f) => f.action === r.action)
            const step = flow?.steps[r.currentStep]
            return (
              <div key={r.id} className="px-4 py-3 border-b border-slate-50 dark:border-slate-800/50 flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="font-bold text-[13px]">{r.subject}</div>
                  <div className="text-[11px] text-slate-400">
                    {APPROVAL_ACTION_LABELS[r.action]} · المستوى {r.currentStep + 1}/{flow?.steps.length ?? '?'} — بانتظار: <b>{step?.roleAr ?? '—'}</b>
                    {r.decisions.length > 0 && ` · وافق: ${r.decisions.map((d) => d.roleAr).join('، ')}`}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <button onClick={() => decide(r.id, 'approved')} className="px-3 py-1.5 rounded-lg text-[12px] font-bold text-emerald-600 bg-emerald-500/10 hover:bg-emerald-500/20 transition-all flex items-center gap-1"><CheckCircle2 size={13} /> اعتماد</button>
                  <button onClick={() => decide(r.id, 'rejected')} className="px-3 py-1.5 rounded-lg text-[12px] font-bold text-rose-600 bg-rose-500/10 hover:bg-rose-500/20 transition-all flex items-center gap-1"><XCircle size={13} /> رفض</button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* المحسومة */}
      {resolved.length > 0 && (
        <div className={`anim-up ${card} overflow-hidden`}>
          <div className="px-4 py-3 text-[12px] font-black text-slate-500 border-b border-slate-100 dark:border-slate-800">سجل الاعتمادات</div>
          {[...resolved].reverse().slice(0, 20).map((r) => (
            <div key={r.id} className="px-4 py-2.5 border-b border-slate-50 dark:border-slate-800/50 flex items-center justify-between">
              <div>
                <span className="font-bold text-[12.5px]">{r.subject}</span>
                <span className="text-[11px] text-slate-400 mr-2">{APPROVAL_ACTION_LABELS[r.action]}</span>
              </div>
              <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${r.status === 'approved' ? (r.consumedAt ? 'bg-slate-500/10 text-slate-500' : 'bg-emerald-500/10 text-emerald-600') : 'bg-rose-500/10 text-rose-500'}`}>
                {r.status === 'approved' ? (r.consumedAt ? '✓ معتمد ومستهلك' : '✓ معتمد — جاهز للتنفيذ') : '✗ مرفوض'}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* ضبط مسار */}
      <Modal open={editAction != null} onClose={() => setEditAction(null)} title={editAction ? `مسار: ${APPROVAL_ACTION_LABELS[editAction]}` : ''} subtitle="مستند صلاحيات: من يعتمد هذا الإجراء وبأي ترتيب">
        <div className="space-y-3"><DocSectionHead step="١" title="خطوات الاعتماد بالترتيب" hint="لا تنفيذ قبل اكتمال كل خطوة موقَّعة" />
          {steps.map((s, i) => (
            <div key={i} className="grid grid-cols-[24px_1fr_1fr_32px] gap-2 items-center">
              <span className="text-[12px] font-black text-slate-400 text-center">{i + 1}</span>
              <input value={s.roleAr} onChange={(e) => setSteps((arr) => arr.map((x, j) => (j === i ? { ...x, roleAr: e.target.value } : x)))} placeholder="مهندس الموقع…" className={inputCls} />
              <PartyQuickPicker parties={employees.filter((employee) => employee.active)} value={s.employeeId ? Number(s.employeeId) : 0} onChange={(id) => setSteps((arr) => arr.map((x, j) => (j === i ? { ...x, employeeId: id ? String(id) : '' } : x)))} cashLabel="أي موظف بهذا الدور" label="بحث الموظف" cashValue={0} />
              <button onClick={() => setSteps((arr) => arr.filter((_, j) => j !== i))} className="p-1.5 text-slate-300 hover:text-rose-500 transition-colors"><Trash2 size={14} /></button>
            </div>
          ))}
          <Btn variant="soft" onClick={() => setSteps((arr) => [...arr, { roleAr: '', employeeId: '' }])} disabled={steps.length >= 6}>+ مستوى</Btn>
          <label className="flex items-center gap-2 text-[13px] font-bold cursor-pointer">
            <input type="checkbox" checked={flowActive} onChange={(e) => setFlowActive(e.target.checked)} className="accent-violet-600 w-4 h-4" />
            المسار نشط — الإجراء لا يُنفَّذ إلا باعتماد مكتمل
          </label>
          <Field label="حد مالي اختياري" hint="اتركه فارغاً ليُطلَب الاعتماد لكل مستند دون استثناء — أو أدخل مبلغاً فلا يُطلَب الاعتماد إلا لما يساويه أو يتجاوزه (مثال: فوق 200,000 ج.م يمر على مدير المشروع ثم المالك، وما دونه حر)">
            <input value={thresholdStr} onChange={(e) => setThresholdStr(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" dir="ltr" placeholder="بلا حد — لكل المستندات" className={inputCls} />
          </Field>
          <DocOutcome>الأثر: <b>لا قيد</b> محاسبياً — المسار ضابط تشغيلي يمنع تنفيذ الإجراء قبل اعتماده، والقيد يتولد من المستند نفسه بعد الاعتماد.</DocOutcome>
          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setEditAction(null)}>إلغاء</Btn>
            <Btn onClick={saveFlow}>حفظ المسار</Btn>
          </div>
        </div>
      </Modal>

      {/* طلب اعتماد */}
      <Modal open={reqOpen} onClose={() => setReqOpen(false)} title="طلب اعتماد جديد" subtitle="مستند طلب: إجراء ينتظر توقيع أصحاب الصلاحية قبل تنفيذه">
        <div className="space-y-3"><DocSectionHead step="١" title="الإجراء وموضوعه ومستنده المرجعي" hint="رقم المستند يُطابق آلياً عند التنفيذ" />
          <Field label="الإجراء">
            <QuickSelect value={reqAction} onChange={(e) => setReqAction(e.target.value as ApprovalAction)} className={inputCls}>
              {ALL_ACTIONS.map((a) => <option key={a} value={a}>{APPROVAL_ACTION_LABELS[a]}</option>)}
            </QuickSelect>
          </Field>
          <Field label="الموضوع"><input value={reqSubject} onChange={(e) => setReqSubject(e.target.value)} className={inputCls} placeholder="صرف أسمنت لمشروع المخازن…" /></Field>
          <Field label="رقم المستند المرجعي" hint="معرف المشروع/العرض/عقد الباطن المعني — يجب أن يطابق عند التنفيذ">
            <input value={reqRef} onChange={(e) => setReqRef(e.target.value)} inputMode="numeric" className={inputCls} dir="ltr" />
          </Field>
          <DocOutcome>الأثر: <b>لا قيد</b> عند الطلب — يُسجَّل بانتظار الاعتماد؛ وبعد اكتمال التوقيعات يُنفَّذ المستند الأصلي فيولّد قيده.</DocOutcome>
          <Btn onClick={saveRequest} className="w-full" disabled={!reqRef}>إنشاء الطلب</Btn>
        </div>
      </Modal>
    </div>
  )
}
