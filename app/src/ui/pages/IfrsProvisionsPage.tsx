/**
 * IFRS 15/9 — المخصص الائتماني · تخفيض الديون المعدومة · العقود الضعيفة · تكاليف العقود
 * 1.0.83 (2026-12-10) — قواعد **مستمدة من IFRS 15/9 وقيد المراجعة المحاسبية** (قرار المالك
 * المُفوَّض د4): لا تُعلن «مطابقة IFRS» إلا بتوقيع مختص محاسبي. الصفحة واجهة لقرارات المالك:
 *  - النسب يدخلها المالك (لا افتراض) — بلا نسب لا معاينة ولا ترحيل.
 *  - كل ترحيل يفتح معاينة أولًا ويُعتمد بقيمة المعاينة نفسها؛ إن تغيّرت الذمم يُرفض ويُعاد الفتح.
 *  - لا عكس مباشر لأي قيد هنا؛ التصحيح من السجل (تعديل جديد / تقدير جديد / عكس رأسمالة قبل طفوها).
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { HandCoins, ShieldAlert, FileWarning, Layers, Plus, RefreshCw, Undo2, Trash2 } from 'lucide-react'
import { useDataStore, type EclProvisionPreview, type OnerousPositionView } from '../../data/repo.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor, toMinor } from '../../core/money.ts'
import { CAPITALIZABLE_EXPENSE_ACCOUNTS, IFRS_ACCOUNTS, expectedOutputVatMinor, type EclRates } from '../../core/ifrsProvisions.ts'
import { todayLocalIso } from '../../core/time.ts'
import { accountName } from './accountNames.ts'
import { Btn, Field, inputCls, Modal, useToast, EmptyState } from '../components/ui.tsx'

type Tab = 'ecl' | 'bad_debt' | 'onerous' | 'contract_costs'
const TABS: { id: Tab; nameAr: string; icon: typeof HandCoins; hint: string }[] = [
  { id: 'ecl', nameAr: 'المخصص الائتماني (IFRS 9)', icon: ShieldAlert, hint: 'نسب الشرائح يدخلها المالك؛ التعديل = المطلوب − رصيد 1199' },
  { id: 'bad_debt', nameAr: 'تخفيض دين معدوم', icon: Trash2, hint: '1199 بحدود نصيب المخصص · الباقي 5121 · 1104 دائن' },
  { id: 'onerous', nameAr: 'العقود الضعيفة (IFRS 15)', icon: FileWarning, hint: 'الخسارة تُطفئ أصول تكلفة العقد أولًا ثم مخصص 2119' },
  { id: 'contract_costs', nameAr: 'تكاليف العقود', icon: Layers, hint: 'رأسمالة سطر مصروف مرحَّل · طفو خط مستقيم أو بنسبة الإيراد' },
]
const ASSET_STATUS: Record<string, string> = { active: 'نشط', fully_amortized: 'مطفأ/مخفَّض بالكامل', written_off: 'مُعدَم', reversed: 'أُلغيت رأسمالته' }
const KIND: Record<string, string> = { obtain: 'تكلفة الحصول على عقد', fulfil: 'تكلفة الوفاء بعقد' }

export function IfrsProvisionsPage() {
  const data = useDataStore()
  const {
    eclRates, eclAdjustments, badDebtWriteOffs, contractCostAssets, onerousEstimates, journal, customers, projects,
    setEclRates, getEclProvisionPreview, postEclAdjustment, postBadDebtWriteOff, getOnerousPosition, postOnerousEstimate,
    capitalizeContractCost, amortizeContractCost, writeOffContractCost, reverseEntry,
  } = data
  const { setup } = useAppStore()
  const toast = useToast()
  const [searchParams] = useSearchParams()
  const cur = (setup.countryCode && getCountry(setup.countryCode)?.currency) || { code: 'SAR', symbol: 'ر.س', decimals: 2 as const, name: '' }
  const fmt = (m: number) => formatMinor(m, cur, false)
  const requestedTab = searchParams.get('tab')
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === requestedTab) ? (requestedTab as Tab) : 'ecl')
  const card = 'rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-4'
  const th = 'px-3 py-2 text-[12px] font-bold text-slate-500 dark:text-slate-400 text-right whitespace-nowrap'
  const td = 'px-3 py-2 text-sm text-right tabular-nums border-t border-slate-100 dark:border-slate-800'

  /* ─── ① المخصص الائتماني ─── */
  const [rates, setRates] = useState<EclRates>(eclRates ?? { current: 1, d31_60: 5, d61_90: 20, over90: 50 })
  const [ratesTouched, setRatesTouched] = useState(false)
  const effectiveRates = ratesTouched ? rates : (eclRates ?? rates)
  const [asOf, setAsOf] = useState(todayLocalIso())
  const [preview, setPreview] = useState<EclProvisionPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [eclNote, setEclNote] = useState('')
  const runPreview = () => {
    try { setPreview(getEclProvisionPreview(asOf)); setPreviewError(null) }
    catch (e) { setPreview(null); setPreviewError((e as Error).message) }
  }
  const saveRates = () => {
    try { setEclRates(rates); setRatesTouched(false); toast.show('حُفظت نسب المخصص الائتماني — لم يُرحَّل أي قيد ✓'); setPreview(null) }
    catch (e) { toast.show((e as Error).message, 'error') }
  }
  const postEcl = () => {
    if (!preview) return
    try {
      const doc = postEclAdjustment({ asOf: preview.asOf, expectedAdjustmentMinor: preview.adjustmentMinor, note: eclNote })
      toast.show(`رُحِّل التعديل ${doc.number}: ${doc.adjustmentMinor > 0 ? 'زيادة' : 'عكس'} ${fmt(Math.abs(doc.adjustmentMinor))} ✓`)
      setEclNote(''); runPreview()
    } catch (e) { toast.show((e as Error).message, 'error'); runPreview() }
  }

  /* ─── ② تخفيض دين معدوم ─── */
  const [bdCustomer, setBdCustomer] = useState('')
  const [bdAmount, setBdAmount] = useState('')
  const [bdReason, setBdReason] = useState('')
  const [bdEvidence, setBdEvidence] = useState('')
  const [bdDate, setBdDate] = useState(todayLocalIso())
  // بند ضريبة تخفيض الدين المعدوم: إشعار دائن ضريبي اختياري يخفّض ضريبة المخرج (2102) — بمرجع إلزامي
  const [bdTaxCredit, setBdTaxCredit] = useState(false)
  const [bdTaxCreditRef, setBdTaxCreditRef] = useState('')
  const [bdVat, setBdVat] = useState('')
  const debtors = useMemo(() => customers.map((c) => ({ c, balance: data.getCustomerBalance(c.id) })).filter((row) => row.balance > 0), [customers, journal, badDebtWriteOffs]) // eslint-disable-line react-hooks/exhaustive-deps
  const selectedDebtor = debtors.find((row) => String(row.c.id) === bdCustomer) ?? null
  const bdGrossMinor = toMinor(bdAmount || '0', cur.decimals)
  // تلميح فقط: الضريبة المتوقعة بسعر النشاط — يُرحَّل ما في الإشعار الدائن كما أدخله المحاسب
  const expectedVat = expectedOutputVatMinor(bdGrossMinor, Number(setup.vatPercent) || 0)
  const postBadDebt = () => {
    try {
      const doc = postBadDebtWriteOff({
        customerId: Number(bdCustomer), amountMinor: toMinor(bdAmount || '0', cur.decimals), date: bdDate, reason: bdReason, evidenceReference: bdEvidence,
        ...(bdTaxCredit ? { taxCreditNoteReference: bdTaxCreditRef, outputVatReversedMinor: toMinor(bdVat || '0', cur.decimals) } : {}),
      })
      toast.show(`خُفِّض الدين ${doc.number}: ${fmt(doc.amountMinor)} (من المخصص ${fmt(doc.provisionShareMinor)}${doc.outputVatReversedMinor ? ` · ضريبة مُخفَّضة ${fmt(doc.outputVatReversedMinor)}` : ''}) ✓`)
      setBdAmount(''); setBdReason(''); setBdEvidence(''); setBdTaxCredit(false); setBdTaxCreditRef(''); setBdVat('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  /* ─── ③ العقد الضعيف ─── */
  const openProjects = useMemo(() => projects.filter((p) => p.status === 'active'), [projects])
  const [projectId, setProjectId] = useState(searchParams.get('project') ?? '')
  const [completion, setCompletion] = useState('')
  const [estNote, setEstNote] = useState('')
  const position: { view: OnerousPositionView | null; error: string | null } = useMemo(() => {
    if (!projectId) return { view: null, error: null }
    try {
      const minor = completion.trim() ? toMinor(completion, cur.decimals) : undefined
      return { view: getOnerousPosition(Number(projectId), minor), error: null }
    } catch (e) { return { view: null, error: (e as Error).message } }
  }, [projectId, completion, onerousEstimates, contractCostAssets, journal, projects]) // eslint-disable-line react-hooks/exhaustive-deps
  const projectEstimates = useMemo(() => onerousEstimates.filter((row) => String(row.projectId) === projectId).reverse(), [onerousEstimates, projectId])
  const postEstimate = () => {
    try {
      const doc = postOnerousEstimate({ projectId: Number(projectId), completionCostMinor: toMinor(completion || '0', cur.decimals), note: estNote })
      toast.show(`ثُبِّت التقدير #${doc.id}: الخسارة ${fmt(doc.lossMinor)} · حركة المخصص ${doc.movementMinor >= 0 ? '+' : '−'}${fmt(Math.abs(doc.movementMinor))}${doc.contractCostWrittenOffMinor ? ` · تخفيض أصول التكلفة ${fmt(doc.contractCostWrittenOffMinor)}` : ''} ✓`)
      setEstNote('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  /* ─── ④ تكاليف العقود ─── */
  const candidates = useMemo(() => {
    const capitalized = new Map<number, Map<string, number>>()
    for (const asset of contractCostAssets) {
      if (asset.status === 'reversed') continue
      const byAccount = capitalized.get(asset.sourceEntryId) ?? new Map<string, number>()
      byAccount.set(asset.expenseAccountCode, (byAccount.get(asset.expenseAccountCode) ?? 0) + asset.amountMinor)
      capitalized.set(asset.sourceEntryId, byAccount)
    }
    return journal
      .filter((entry) => entry.reversedByEntryId == null && entry.reversesEntryId == null)
      .map((entry) => {
        const perAccount = new Map<string, number>()
        for (const line of entry.lines) if (CAPITALIZABLE_EXPENSE_ACCOUNTS.has(line.accountCode)) perAccount.set(line.accountCode, (perAccount.get(line.accountCode) ?? 0) + line.debit - line.credit)
        const available = [...perAccount.entries()].map(([code, value]) => ({ code, available: value - (capitalized.get(entry.id)?.get(code) ?? 0) })).filter((row) => row.available > 0)
        return { entry, available }
      })
      .filter((row) => row.available.length > 0)
      .sort((a, b) => b.entry.id - a.entry.id)
      .slice(0, 60)
  }, [journal, contractCostAssets])
  const [capOpen, setCapOpen] = useState(false)
  const [capSource, setCapSource] = useState('')
  const [capKind, setCapKind] = useState<'obtain' | 'fulfil'>('fulfil')
  const [capAmount, setCapAmount] = useState('')
  const [capProject, setCapProject] = useState('')
  const [capMethod, setCapMethod] = useState<'straight_line' | 'revenue'>('straight_line')
  const [capStart, setCapStart] = useState(todayLocalIso())
  const [capEnd, setCapEnd] = useState('')
  const [capNotes, setCapNotes] = useState('')
  const [amortDate, setAmortDate] = useState(todayLocalIso())
  const [writeOffFor, setWriteOffFor] = useState<number | null>(null)
  const [writeOffReason, setWriteOffReason] = useState('')
  const [reverseFor, setReverseFor] = useState<number | null>(null)
  const [reverseReason, setReverseReason] = useState('')
  const selectedSource = candidates.find((row) => String(row.entry.id) === capSource) ?? null
  const runCapitalize = () => {
    try {
      const doc = capitalizeContractCost({
        kind: capKind, sourceEntryId: Number(capSource), amountMinor: toMinor(capAmount || '0', cur.decimals), projectId: capProject ? Number(capProject) : null,
        amortization: capMethod, startDate: capStart, endDate: capMethod === 'straight_line' ? capEnd || null : null, notes: capNotes,
      })
      toast.show(`رُأمِلت التكلفة ${doc.number}: ${fmt(doc.amountMinor)} إلى ${accountName(doc.kind === 'obtain' ? IFRS_ACCOUNTS.costToObtain : IFRS_ACCOUNTS.costToFulfil)} ✓`)
      setCapOpen(false); setCapAmount(''); setCapNotes('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }
  const runAmortize = (assetId: number) => {
    try { const u = amortizeContractCost({ assetId, date: amortDate }); toast.show(`طُفئ ${u.number}: ${fmt(u.amortizations.at(-1)?.amountMinor ?? 0)} إلى ${accountName(u.expenseAccountCode)} ✓`) }
    catch (e) { toast.show((e as Error).message, 'error') }
  }
  const runWriteOff = () => {
    if (writeOffFor == null) return
    try { const u = writeOffContractCost({ assetId: writeOffFor, reason: writeOffReason, date: amortDate }); toast.show(`أُعدم ${u.number} بالكامل إلى 5122 ✓`); setWriteOffFor(null); setWriteOffReason('') }
    catch (e) { toast.show((e as Error).message, 'error') }
  }
  const runReverse = () => {
    if (reverseFor == null) return
    try {
      const asset = contractCostAssets.find((row) => row.id === reverseFor)
      reverseEntry(asset!.journalEntryId, reverseReason)
      toast.show(`عُكست رأسمالة ${asset!.number} وأُغلق الأصل مع قيده ✓`); setReverseFor(null); setReverseReason('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  return (
    <div className="space-y-4">
      <div className="anim-up">
        <h1 className="text-2xl font-black text-slate-800 dark:text-white flex items-center gap-2"><HandCoins className="text-emerald-600" /> IFRS 15/9 — المخصصات وتكاليف العقود</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">قواعد مستمدة من IFRS 15/9 <b>قيد المراجعة المحاسبية</b> — لا تُعد «مطابقة IFRS» إلا بتوقيع مختص محاسبي. الحسابات: 1115/1116 تكاليف العقود · 1199 المخصص الائتماني · 2119 مخصص العقود الضعيفة · 5121/5122 مصروفاتها.</p>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} data-ifrs-tab={t.id}
            className={`text-right p-3 rounded-2xl border-2 transition-all ${tab === t.id ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/10' : 'border-slate-200 dark:border-slate-800 hover:border-emerald-300'}`}>
            <div className="flex items-center gap-2 font-bold text-sm text-slate-700 dark:text-slate-200"><t.icon className="w-4 h-4" /> {t.nameAr}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{t.hint}</div>
          </button>
        ))}
      </div>

      {tab === 'ecl' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2 space-y-4">
            <div className={`${card} space-y-3`}>
              <h2 className="font-bold text-sm flex items-center gap-2"><ShieldAlert className="w-4 h-4 text-emerald-600" /> نسب الخسارة المتوقعة لكل شريحة عمر (٪) — يدخلها المالك، لا افتراض</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {([['current', '0–30 يومًا'], ['d31_60', '31–60'], ['d61_90', '61–90'], ['over90', 'أكثر من 90']] as const).map(([key, label]) => (
                  <Field key={key} label={label}>
                    <input type="number" min={0} max={100} className={inputCls} value={effectiveRates[key]} data-ecl-rate={key}
                      onChange={(e) => { setRates({ ...effectiveRates, [key]: Number(e.target.value) }); setRatesTouched(true) }} />
                  </Field>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Btn variant="soft" onClick={saveRates} disabled={!ratesTouched}><Plus className="w-4 h-4" /> حفظ النسب (بلا ترحيل)</Btn>
                <Field label="تاريخ المعاينة"><input type="date" className={inputCls} value={asOf} max={todayLocalIso()} onChange={(e) => { setAsOf(e.target.value); setPreview(null) }} /></Field>
                <Btn variant="ghost" onClick={runPreview} disabled={!eclRates}><RefreshCw className="w-4 h-4" /> معاينة</Btn>
              </div>
              {!eclRates && <p className="text-xs text-amber-600 font-bold">لم تُحفظ نسب بعد — لا معاينة ولا ترحيل للمخصص حتى تدخلها وتحفظها.</p>}
              {previewError && <p className="text-xs text-rose-600 font-bold">{previewError}</p>}
            </div>
            {preview && (
              <div className={card}>
                <div className="flex flex-wrap justify-between items-center gap-2 mb-2">
                  <h3 className="font-bold text-sm">المطلوب حتى {preview.asOf}</h3>
                  <div className="text-sm">
                    المطلوب <b>{fmt(preview.requiredMinor)}</b> · القائم 1199 <b>{fmt(preview.provisionBalanceMinor)}</b> ·{' '}
                    {preview.adjustmentMinor === 0 ? <span className="text-slate-500 font-bold">لا تعديل</span>
                      : <span className={`font-bold ${preview.adjustmentMinor > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{preview.adjustmentMinor > 0 ? 'زيادة مصروف' : 'عكس مصروف'} {fmt(Math.abs(preview.adjustmentMinor))}</span>}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead><tr className="bg-slate-50 dark:bg-slate-800/50"><th className={th}>العميل</th><th className={th}>0–30</th><th className={th}>31–60</th><th className={th}>61–90</th><th className={th}>+90</th><th className={th}>الإجمالي</th><th className={th}>المطلوب</th></tr></thead>
                    <tbody>
                      {preview.rows.filter((row) => row.buckets.totalMinor > 0).map((row) => {
                        const required = Math.round(row.buckets.currentMinor * preview.rates.current / 100 + row.buckets.d31_60Minor * preview.rates.d31_60 / 100 + row.buckets.d61_90Minor * preview.rates.d61_90 / 100 + row.buckets.over90Minor * preview.rates.over90 / 100)
                        return (
                          <tr key={row.customerId}>
                            <td className={td}>{row.nameAr}</td><td className={td}>{fmt(row.buckets.currentMinor)}</td><td className={td}>{fmt(row.buckets.d31_60Minor)}</td>
                            <td className={td}>{fmt(row.buckets.d61_90Minor)}</td><td className={td}>{fmt(row.buckets.over90Minor)}</td><td className={`${td} font-bold`}>{fmt(row.buckets.totalMinor)}</td><td className={td}>{fmt(required)}</td>
                          </tr>
                        )
                      })}
                      <tr className="font-black bg-slate-50 dark:bg-slate-800/50">
                        <td className={td}>الإجمالي</td><td className={td}>{fmt(preview.buckets.currentMinor)}</td><td className={td}>{fmt(preview.buckets.d31_60Minor)}</td>
                        <td className={td}>{fmt(preview.buckets.d61_90Minor)}</td><td className={td}>{fmt(preview.buckets.over90Minor)}</td><td className={td}>{fmt(preview.buckets.totalMinor)}</td><td className={td}>{fmt(preview.requiredMinor)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                {preview.adjustmentMinor !== 0 && (
                  <div className="flex flex-wrap items-end gap-2 mt-3">
                    <Field label="ملاحظة التعديل"><input className={inputCls} value={eclNote} onChange={(e) => setEclNote(e.target.value)} placeholder="مثال: مراجعة نهاية الربع" /></Field>
                    <Btn onClick={postEcl} data-ecl-post>ترحيل التعديل ({preview.adjustmentMinor > 0 ? 'زيادة' : 'عكس'} {fmt(Math.abs(preview.adjustmentMinor))})</Btn>
                  </div>
                )}
              </div>
            )}
          </div>
          <div className={card}>
            <h3 className="font-bold text-sm mb-2">سجل التعديلات</h3>
            {eclAdjustments.length === 0 ? <EmptyState icon="🛡️" title="لا تعديلات" sub="أول تعديل يُنشئ 5121 مدين / 1199 دائن" /> : (
              <div className="space-y-2">
                {[...eclAdjustments].reverse().map((row) => (
                  <div key={row.id} className="text-sm border-b border-slate-100 dark:border-slate-800 py-1.5">
                    <div className="flex justify-between"><b>{row.number}</b><span className="text-slate-400">{row.date}</span></div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">حتى {row.asOf}: المطلوب {fmt(row.requiredMinor)} · القائم {fmt(row.previousMinor)} · <span className={row.adjustmentMinor >= 0 ? 'text-rose-600' : 'text-emerald-600'}>{row.adjustmentMinor >= 0 ? '+' : '−'}{fmt(Math.abs(row.adjustmentMinor))}</span></div>
                    <div className="text-[11px] text-slate-400">النسب {row.rates.current}/{row.rates.d31_60}/{row.rates.d61_90}/{row.rates.over90}٪{row.note ? ` — ${row.note}` : ''}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'bad_debt' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className={`${card} xl:col-span-2 space-y-3`}>
            <h2 className="font-bold text-sm flex items-center gap-2"><Trash2 className="w-4 h-4 text-rose-500" /> تخفيض دين معدوم — بمستند وسبب ومرجع دليل</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="العميل (الرصيد القائم)" hint="يُخفَّض الأقدم أولًا (FIFO) وتُسدد به الفواتير المفتوحة">
                <select className={inputCls} value={bdCustomer} onChange={(e) => setBdCustomer(e.target.value)} data-bad-debt-customer>
                  <option value="">— اختر عميلًا عليه دين —</option>
                  {debtors.map((row) => <option key={row.c.id} value={row.c.id}>{row.c.nameAr} — {fmt(row.balance)}</option>)}
                </select>
              </Field>
              <Field label="المبلغ"><input type="number" min={0} className={inputCls} value={bdAmount} onChange={(e) => setBdAmount(e.target.value)} /></Field>
              <Field label="التاريخ"><input type="date" className={inputCls} value={bdDate} max={todayLocalIso()} onChange={(e) => setBdDate(e.target.value)} /></Field>
              <Field label="مرجع الدليل (قرار/حكم/محضر)"><input className={inputCls} value={bdEvidence} onChange={(e) => setBdEvidence(e.target.value)} /></Field>
              <div className="sm:col-span-2"><Field label="السبب"><input className={inputCls} value={bdReason} onChange={(e) => setBdReason(e.target.value)} placeholder="مثال: إعسار مثبت بحكم" /></Field></div>
            </div>
            {selectedDebtor && <p className="text-xs text-slate-500 dark:text-slate-400">الأثر: 1199 مدينًا بحدود نصيب المخصص من الذمم المُخفَّضة · الباقي 5121 · 1104 دائنًا {fmt(toMinor(bdAmount || '0', cur.decimals))} — رصيد العميل بعده {fmt(Math.max(0, selectedDebtor.balance - toMinor(bdAmount || '0', cur.decimals)))}.</p>}
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={bdTaxCredit} onChange={(e) => { setBdTaxCredit(e.target.checked); if (e.target.checked) setBdVat(expectedVat ? String(expectedVat / 10 ** cur.decimals) : '') }} data-bad-debt-tax-credit />
              <span>صدرت إشعارًا دائنًا ضريبيًا يخفّض ضريبة المخرج على الدين المعدوم</span>
            </label>
            {bdTaxCredit && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-bad-debt-tax-fields>
                <Field label="رقم الإشعار الدائن الضريبي" hint="إلزامي مع تخفيض الضريبة"><input className={inputCls} value={bdTaxCreditRef} onChange={(e) => setBdTaxCreditRef(e.target.value)} data-bad-debt-tax-ref /></Field>
                <Field label={`ضريبة المخرج في الإشعار (${cur.symbol})`} hint={expectedVat ? `المتوقع بسعر ${setup.vatPercent}%: ${fmt(expectedVat)} — يُرحَّل ما في الإشعار` : undefined}>
                  <input type="number" min={0} className={inputCls} value={bdVat} onChange={(e) => setBdVat(e.target.value)} data-bad-debt-tax-vat />
                </Field>
                <p className="sm:col-span-2 text-xs text-slate-500 dark:text-slate-400">الأثر مع الإشعار: 2102 مدينًا بضريبة الإشعار · 1199 بحدود (المبلغ − الضريبة) · 5121 بالباقي · 1104 دائنًا بالإجمالي. شروط الإشعار الدائن للديون المعدومة يراجعها المختص المحاسبي.</p>
              </div>
            )}
            <Btn onClick={postBadDebt} disabled={!bdCustomer || !bdAmount || !bdReason.trim() || !bdEvidence.trim() || (bdTaxCredit && (!bdTaxCreditRef.trim() || !bdVat))} data-bad-debt-post>تخفيض الدين وترحيل القيد</Btn>
          </div>
          <div className={card}>
            <h3 className="font-bold text-sm mb-2">سجل التخفيضات</h3>
            {badDebtWriteOffs.length === 0 ? <EmptyState icon="🧾" title="لا تخفيضات" sub="كل تخفيض مستند بقيد 1199/5121 مقابل 1104" /> : (
              <div className="space-y-2">
                {[...badDebtWriteOffs].reverse().map((row) => (
                  <div key={row.id} className="text-sm border-b border-slate-100 dark:border-slate-800 py-1.5">
                    <div className="flex justify-between"><b>{row.number}</b><span className="text-slate-400">{row.date}</span></div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{customers.find((c) => c.id === row.customerId)?.nameAr ?? `#${row.customerId}`}: {fmt(row.amountMinor)} (مخصص {fmt(row.provisionShareMinor)} · مصروف {fmt(row.expenseMinor)}{row.outputVatReversedMinor ? ` · ضريبة مُخفَّضة ${fmt(row.outputVatReversedMinor)} (${row.taxCreditNoteReference})` : ''})</div>
                    <div className="text-[11px] text-slate-400">{row.reason} — {row.evidenceReference}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'onerous' && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className={`${card} xl:col-span-2 space-y-3`}>
            <h2 className="font-bold text-sm flex items-center gap-2"><FileWarning className="w-4 h-4 text-amber-500" /> مركز العقد — الأرقام من الدفتر وتقدير تكلفة الإكمال من المالك</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="المشروع"><select className={inputCls} value={projectId} onChange={(e) => { setProjectId(e.target.value); setCompletion('') }} data-onerous-project><option value="">— اختر مشروعًا —</option>{openProjects.map((p) => <option key={p.id} value={p.id}>{p.nameAr}</option>)}</select></Field>
              <Field label="تقدير تكلفة الإكمال (متكرر حتى التسليم)" hint="المصروفات والعمولات والأجور المتبقية لاستهلاك العقد">
                <input type="number" min={0} className={inputCls} value={completion} onChange={(e) => setCompletion(e.target.value)} placeholder={position.view ? fmt(position.view.completionCostMinor) : ''} />
              </Field>
              <Field label="ملاحظة أساس التقدير"><input className={inputCls} value={estNote} onChange={(e) => setEstNote(e.target.value)} placeholder="مثال: عروض الباطن المحدثة" /></Field>
            </div>
            {position.error && <p className="text-xs text-rose-600 font-bold">{position.error}</p>}
            {position.view && (() => {
              const v = position.view!
              const rows: [string, ReactNode][] = [
                ['التكاليف المرحَّلة حتى الآن', fmt(v.costsIncurredMinor)], ['تقدير تكلفة الإكمال', fmt(v.completionCostMinor)], ['التكلفة المتوقعة', fmt(v.expectedCostMinor)],
                ['العقد الفعلي', fmt(v.contractEffectiveMinor)], ['الإشعارات الدائنة (صافي)', fmt(v.creditsNetMinor)], ['الإيراد المتوقع', fmt(v.expectedRevenueMinor)],
                ['الخسارة', v.lossMinor > 0 ? <span key="l" className="text-rose-600 font-black">{fmt(v.lossMinor)}</span> : 'لا خسارة'],
                ['أصول تكلفة العقد غير المطفأة', fmt(v.unamortizedContractCostMinor)], ['يُخفَّض من الأصول أولًا (§65)', fmt(v.writeDownMinor)],
                ['المخصص المطلوب', fmt(v.provisionRequiredMinor)], ['المخصص القائم 2119', fmt(v.provisionMinor)],
                ['حركة المخصص', <span key="m" className={v.movementMinor > 0 ? 'text-rose-600 font-bold' : v.movementMinor < 0 ? 'text-emerald-600 font-bold' : 'text-slate-500'}>{v.movementMinor > 0 ? '+' : v.movementMinor < 0 ? '−' : ''}{fmt(Math.abs(v.movementMinor))}</span>],
              ]
              return (
                <>
                  <table className="w-full"><tbody>{rows.map(([label, value]) => <tr key={label}><td className={`${td} font-bold w-1/2`}>{label}</td><td className={td}>{value}</td></tr>)}</tbody></table>
                  <p className="text-[11px] text-slate-400">الأصل المخفَّض لا يُستعاد إن صار العقد رابحًا (§66) — حركة المخصص سالبة تعني تخفيضه بالفارق فقط.</p>
                  <Btn onClick={postEstimate} disabled={!completion.trim() || !estNote.trim()} data-onerous-post>تثبيت التقدير وترحيل الأثر</Btn>
                </>
              )
            })()}
          </div>
          <div className={card}>
            <h3 className="font-bold text-sm mb-2">سجل تقديرات المشروع</h3>
            {projectEstimates.length === 0 ? <EmptyState icon="📉" title="لا تقديرات" sub="كل تقدير يثبت لقطة أرقامه وقیده" /> : (
              <div className="space-y-2">
                {projectEstimates.map((row) => (
                  <div key={row.id} className="text-sm border-b border-slate-100 dark:border-slate-800 py-1.5">
                    <div className="flex justify-between"><b>#{row.id}</b><span className="text-slate-400">{row.date}</span></div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">الإكمال {fmt(row.completionCostMinor)} · التكلفة {fmt(row.expectedCostMinor)} · الإيراد {fmt(row.expectedRevenueMinor)} · الخسارة {fmt(row.lossMinor)}</div>
                    <div className="text-[11px] text-slate-400">مخصص {row.movementMinor >= 0 ? '+' : '−'}{fmt(Math.abs(row.movementMinor))}{row.contractCostWrittenOffMinor ? ` · تخفيض أصول ${fmt(row.contractCostWrittenOffMinor)}` : ''} — {row.note}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'contract_costs' && (
        <div className="space-y-4">
          <div className={`${card} flex flex-wrap items-end gap-2`}>
            <Btn variant="soft" onClick={() => setCapOpen(true)} data-contract-cost-open><Plus className="w-4 h-4" /> رأسمالة تكلفة عقد من قيد مرحَّل</Btn>
            <Field label="تاريخ الطفو/الإعدام"><input type="date" className={inputCls} value={amortDate} max={todayLocalIso()} onChange={(e) => setAmortDate(e.target.value)} /></Field>
            <p className="text-[11px] text-slate-400 flex-1 min-w-[260px]">الطفو يعيد التكلفة إلى المصروف الأصلي الذي رأُسمالت منه (لا حساب استهلاك منفصل). عكس الرأسمالة متاح فقط قبل أي طفو أو تخفيض.</p>
          </div>
          {contractCostAssets.length === 0 ? <EmptyState icon="🗂️" title="لا أصول تكلفة عقود" sub="رأسمِل عمولة أو تكلفة مباشرة مرتبطة بعقد غير مستهلك بعد" /> : (
            <div className={`${card} overflow-x-auto`}>
              <table className="w-full">
                <thead><tr className="bg-slate-50 dark:bg-slate-800/50">
                  <th className={th}>الرقم</th><th className={th}>النوع</th><th className={th}>المشروع</th><th className={th}>قيد المصدر</th><th className={th}>الحساب الأصلي</th><th className={th}>المبلغ</th>
                  <th className={th}>المطفأ</th><th className={th}>المخفَّض</th><th className={th}>القيمة الدفترية</th><th className={th}>الطريقة</th><th className={th}>الحالة</th><th className={th}></th>
                </tr></thead>
                <tbody>
                  {[...contractCostAssets].reverse().map((a) => {
                    const carrying = a.amountMinor - a.amortizedMinor - a.writtenOffMinor
                    return (
                      <tr key={a.id} data-contract-cost-row={a.id}>
                        <td className={`${td} font-bold`}>{a.number}</td><td className={td}>{KIND[a.kind]}</td>
                        <td className={td}>{a.projectId != null ? projects.find((p) => p.id === a.projectId)?.nameAr ?? `#${a.projectId}` : '—'}</td>
                        <td className={td}>#{a.sourceEntryId}</td><td className={td}>{a.expenseAccountCode} {accountName(a.expenseAccountCode)}</td>
                        <td className={`${td} font-bold`}>{fmt(a.amountMinor)}</td><td className={td}>{fmt(a.amortizedMinor)}</td><td className={td}>{fmt(a.writtenOffMinor)}</td>
                        <td className={`${td} font-bold`}>{fmt(carrying)}</td><td className={td}>{a.amortization === 'straight_line' ? `خط مستقيم ${a.startDate} ← ${a.endDate ?? ''}` : 'بنسبة الإيراد'}</td>
                        <td className={td}>{ASSET_STATUS[a.status]}</td>
                        <td className={td}>
                          <div className="flex gap-1 justify-end">
                            {a.status === 'active' && <Btn variant="ghost" onClick={() => runAmortize(a.id)} data-contract-cost-amortize={a.id} title="طفو المستحق التراكمي حتى التاريخ أعلاه"><RefreshCw className="w-4 h-4" /></Btn>}
                            {a.status === 'active' && a.projectId == null && <Btn variant="ghost" onClick={() => { setWriteOffFor(a.id); setWriteOffReason('') }} title="إعدام إلى 5122 بمبرر مكتوب"><Trash2 className="w-4 h-4" /></Btn>}
                            {a.status === 'active' && a.amortizations.length === 0 && a.writeOffs.length === 0 && <Btn variant="ghost" onClick={() => { setReverseFor(a.id); setReverseReason('') }} title="عكس الرأسمالة (يغلق الأصل مع قيده)"><Undo2 className="w-4 h-4" /></Btn>}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal open={capOpen} onClose={() => setCapOpen(false)} title="رأسمالة تكلفة عقد" subtitle="من سطر مصروف مرحَّل فقط — 1115 (الحصول) أو 1116 (الوفاء) مدينًا مقابل المصروف الأصلي دائنًا">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2"><Field label="قيد المصدر (المتاح للرأسمالة)">
            <select className={inputCls} value={capSource} onChange={(e) => setCapSource(e.target.value)}>
              <option value="">— اختر قيدًا —</option>
              {candidates.map((row) => <option key={row.entry.id} value={row.entry.id}>#{row.entry.id} · {row.entry.date} · {row.entry.description.slice(0, 60)} — المتاح: {row.available.map((x) => `${x.code} ${fmt(x.available)}`).join('، ')}</option>)}
            </select>
          </Field></div>
          <Field label="النوع"><select className={inputCls} value={capKind} onChange={(e) => setCapKind(e.target.value as 'obtain' | 'fulfil')}><option value="fulfil">تكلفة الوفاء بالعقد — 1116</option><option value="obtain">تكلفة الحصول على العقد — 1115</option></select></Field>
          <Field label="المبلغ"><input type="number" min={0} className={inputCls} value={capAmount} onChange={(e) => setCapAmount(e.target.value)} /></Field>
          <Field label="المشروع (اختياري؛ إلزامي للطفو بنسبة الإيراد)" hint="تكاليف العقد المرتبطة بمشروع تُخفَّض تلقائيًا إن صار العقد ضعيفًا"><select className={inputCls} value={capProject} onChange={(e) => setCapProject(e.target.value)}><option value="">— بلا مشروع —</option>{openProjects.map((p) => <option key={p.id} value={p.id}>{p.nameAr}</option>)}</select></Field>
          <Field label="طريقة الطفو"><select className={inputCls} value={capMethod} onChange={(e) => setCapMethod(e.target.value as 'straight_line' | 'revenue')}><option value="straight_line">خط مستقيم على مدة</option><option value="revenue">بنسبة الإيراد المعترف به</option></select></Field>
          {capMethod === 'straight_line' ? (<>
            <Field label="بداية المدة"><input type="date" className={inputCls} value={capStart} onChange={(e) => setCapStart(e.target.value)} /></Field>
            <Field label="نهاية المدة"><input type="date" className={inputCls} value={capEnd} onChange={(e) => setCapEnd(e.target.value)} /></Field>
          </>) : <Field label="بداية المدة"><input type="date" className={inputCls} value={capStart} onChange={(e) => setCapStart(e.target.value)} /></Field>}
          <div className="sm:col-span-2"><Field label="ملاحظة"><input className={inputCls} value={capNotes} onChange={(e) => setCapNotes(e.target.value)} /></Field></div>
        </div>
        {selectedSource && capAmount && <p className="text-xs text-slate-500 mt-2">المتاح: {selectedSource.available.map((x) => `${x.code} ${fmt(x.available)}`).join('، ')} · المطلوب {fmt(toMinor(capAmount, cur.decimals))}</p>}
        <div className="flex gap-2 justify-end mt-4"><Btn variant="ghost" onClick={() => setCapOpen(false)}>إلغاء</Btn><Btn onClick={runCapitalize} disabled={!capSource || !capAmount || (capMethod === 'revenue' && !capProject)} data-contract-cost-post>ترحيل الرأسمالة</Btn></div>
      </Modal>
      <Modal open={writeOffFor != null} onClose={() => setWriteOffFor(null)} title="إعدام تكلفة عقد بلا مشروع" subtitle="5122 مدينًا مقابل 1115/1116 دائنًا — بمبرر مكتوب">
        <Field label="المبرر"><input className={inputCls} value={writeOffReason} onChange={(e) => setWriteOffReason(e.target.value)} placeholder="مثال: لم يعد مرتبطًا بعقد قائم" /></Field>
        <div className="flex gap-2 justify-end mt-4"><Btn variant="ghost" onClick={() => setWriteOffFor(null)}>إلغاء</Btn><Btn variant="danger" onClick={runWriteOff} disabled={!writeOffReason.trim()}>إعدام الأصل</Btn></div>
      </Modal>
      <Modal open={reverseFor != null} onClose={() => setReverseFor(null)} title="عكس رأسمالة تكلفة عقد" subtitle="قيد عاكس يُعيد المصروف ويُغلق الأصل — قبل أي طفو أو تخفيض فقط">
        <Field label="سبب العكس"><input className={inputCls} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} /></Field>
        <div className="flex gap-2 justify-end mt-4"><Btn variant="ghost" onClick={() => setReverseFor(null)}>إلغاء</Btn><Btn variant="danger" onClick={runReverse} disabled={!reverseReason.trim()}>عكس الرأسمالة</Btn></div>
      </Modal>
    </div>
  )
}
