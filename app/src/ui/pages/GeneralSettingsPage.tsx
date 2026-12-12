import { QuickSelect } from '../components/KeyboardPickers.tsx'
/**
 * الإعدادات العامة — البلد والعملة والضريبة وطريقة الاحتساب
 * (القرارات 6 — كل قيم البلد قابلة للتعديل اليدوي)
 */
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Percent, Globe2, ShieldAlert, Warehouse, CalendarCheck2, Lock, Gift, Coins, Building2, CalendarClock, LockOpen } from 'lucide-react'
import { useAppStore } from '../../stores/app.store.ts'
import { useDataStore, useRawDataStore } from '../../data/repo.ts'
import { ARAB_COUNTRIES, getCountry } from '../../core/countries.ts'
import { ACTIVITY_TEMPLATES, FEATURE_LABELS, MODULE_LABELS, effectiveModules } from '../../core/activities.ts'
import { suggestFiscalYear, validateFiscalYear, validateYearClose, buildFiscalYearReport, buildYearClosingLines, closingMechanismIds, fiscalYearsForBranch, type FiscalYear } from '../../core/fiscal.ts'
import { reviewFiscalCloseJournal } from '../../core/fiscalCloseReview.ts'
import { fiscalYearStateWarnings } from '../../core/fiscalStateDiagnostics.ts'
import { fiscalCloseLinkIssues, hasAmbiguousUnassignedFiscalReversals, hasHiddenFiscalReversalClaims } from '../../core/fiscalCloseLinkReview.ts'
import { formatMinor } from '../../core/money.ts'
import { resolveBusinessTax, type BusinessTaxStatus } from '../../core/taxRegistration.ts'
import { Btn, Field, inputCls, Modal, useToast, useUnsavedChangesGuard } from '../components/ui.tsx'
import { accountName } from './accountNames.ts'

import { FxRatesManager } from '../components/FxRatesManager.tsx'
import { todayLocalIso } from '../../core/time.ts'

export function GeneralSettingsPage() {
  const { setup, fiscalYears: allFiscalYears, addFiscalYear, loyalty, updateLoyalty, applyActivityChangeKey, toggleModule, activatedPayload, updateSetup, updateCompanyName, updateTaxSettings, activeBranchContext } = useAppStore()
  const { warehouses, branches, closeFiscalYear, reopenFiscalYear, journal, currentUserId, appUsers, finalExtractReopenEnabled, setFinalExtractReopenEnabled } = useDataStore()
  // إظهار تحذير عام فقط؛ لا نعرض تفاصيل القيود خارج صلاحية الفرع.
  const rawJournal = useRawDataStore(state => state.journal)
  const fiscalYears = useMemo(() => fiscalYearsForBranch(allFiscalYears, activeBranchContext?.id ?? null, Boolean(activeBranchContext?.isMain)), [allFiscalYears, activeBranchContext?.id, activeBranchContext?.isMain])
  // مؤشر من الدفتر الظاهر فقط؛ لا يفحص أو يعرض قيود الفروع الأخرى.
  const mainBranchId = activeBranchContext?.isMain ? activeBranchContext.id : undefined
  const fiscalStateWarnings = useMemo(() => new Set(fiscalYearStateWarnings(fiscalYears, journal, mainBranchId)), [fiscalYears, journal, mainBranchId])
  const ownerSession = currentUserId == null || appUsers.find((user) => user.id === currentUserId)?.roleId === 'owner'
  const canManageFiscalYears = branches.length === 0 || Boolean(activeBranchContext && (ownerSession || activeBranchContext.isMain))
  const toast = useToast()
  /* v1.0.7: تغيير النشاط بمفتاح الدعم الفني فقط (موافقة المالك) */
  const [activityKeyOpen, setActivityKeyOpen] = useState(false)
  const [activityKeyInput, setActivityKeyInput] = useState('')
  const [activityKeyBusy, setActivityKeyBusy] = useState(false)
  const country = setup.countryCode ? getCountry(setup.countryCode) : undefined
  const activity = ACTIVITY_TEMPLATES.find((a) => a.id === setup.activityId)
  /* v1.0.10: الممنوحة = افتراضيات النشاط + ما منحه مفتاح الترخيص (extraModules الموقّعة) —
     هذه فقط قابلة للإظهار من هنا؛ ما دونها يُطلب من الدعم */
  const granted = effectiveModules(setup.activityId, activatedPayload?.extraModules)
  const cur = country?.currency ?? { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
  const canEditCompanyWideSettings = !activeBranchContext || activeBranchContext.isMain
  // سياق الفرع الرئيسي يشارك المسودة نفسها مع العرض العام؛ لا تنشئ له مساحة فرعية مستقلة.
  const businessSettingsDraftScope = activeBranchContext && !activeBranchContext.isMain
    ? `branch-${activeBranchContext.id}`
    : 'company'
  const fmt = (m: number) => formatMinor(m, cur, false)

  /* ─── إقفال السنة المالية (منهجية QuickBooks/Xero — طلب المالك) ─── */
  const [closeTarget, setCloseTarget] = useState<(typeof fiscalYears)[number] | null>(null)
  /* ─── إعادة فتح سنة مقفلة (نمط عالمي Reopen books): عكس قيد الإقفال + فتح الفترة للتصحيح ─── */
  const [reopenTarget, setReopenTarget] = useState<(typeof fiscalYears)[number] | null>(null)
  const closeReview = useMemo(() => closeTarget ? reviewFiscalCloseJournal(journal, closeTarget) : null, [journal, closeTarget])
  const closeLinkIssues = useMemo(() => closeTarget && closeReview?.valid ? fiscalCloseLinkIssues(journal, closeTarget) : [], [journal, closeTarget, closeReview])
  const ambiguousReversals = useMemo(() => closeTarget ? hasAmbiguousUnassignedFiscalReversals(rawJournal, closeTarget) : false, [rawJournal, closeTarget])
  const hiddenReversalClaims = useMemo(() => closeTarget ? hasHiddenFiscalReversalClaims(rawJournal, journal, closeTarget) : false, [rawJournal, journal, closeTarget])
  const closePreview = useMemo(() => {
    if (!closeTarget || !closeReview?.valid || closeLinkIssues.length || ambiguousReversals || hiddenReversalClaims) return null
    const basis = journal.filter(entry => entry.date <= closeTarget.endDate)
    const mechanism = closingMechanismIds(basis)
    return buildYearClosingLines(basis.filter(entry => !mechanism.has(entry.id)), closeTarget)
  }, [journal, closeTarget, closeReview, closeLinkIssues, ambiguousReversals, hiddenReversalClaims])
  const [newYearOpen, setNewYearOpen] = useState(false)
  const nextSuggested = suggestFiscalYear(new Date().getFullYear() + (fiscalYears.some((y) => y.nameAr === String(new Date().getFullYear())) ? 1 : 0))
  const [fyName, setFyName] = useState(nextSuggested.nameAr)
  const [fyStart, setFyStart] = useState(nextSuggested.startDate)
  const [fyEnd, setFyEnd] = useState(nextSuggested.endDate)
  /* تقرير السنة المالية (طلب المالك): مفتوحة أو مقفلة — رصيد كل حساب أول السنة + الحركة + الحالي */
  const [reportYear, setReportYear] = useState<FiscalYear | null>(null)
  const yearReport = reportYear
    ? buildFiscalYearReport(
        journal,
        reportYear,
        journal.filter((e) => e.sourceType === 'year_closing' && e.sourceId === reportYear.id).map((e) => e.id),
      )
    : null

  const doCloseYear = () => {
    if (!closeTarget) return
    try {
      const { netProfitMinor } = closeFiscalYear(closeTarget, fiscalYears)
      toast.show(`أُقفلت سنة «${closeTarget.nameAr}» — صافي ${netProfitMinor >= 0 ? 'الربح' : 'الخسارة'} ${fmt(Math.abs(netProfitMinor))} ${cur.symbol} رُحّل للأرباح المرحلة ✅`)
      setCloseTarget(null)
    } catch (err) { toast.show((err as Error).message, 'error') }
  }

  const doReopenYear = () => {
    if (!reopenTarget) return
    try {
      reopenFiscalYear(reopenTarget, fiscalYears)
      toast.show(`أُعيد فتح سنة «${reopenTarget.nameAr}» — عُكس قيد الإقفال والفترة مفتوحة للتصحيح، أقفلها مجدداً بعده ✅`)
      setReopenTarget(null)
    } catch (err) { toast.show((err as Error).message, 'error') }
  }
  const saveNewYear = () => {
    const errors = validateFiscalYear({ nameAr: fyName, startDate: fyStart, endDate: fyEnd }, fiscalYears)
    if (errors.length) return toast.show(errors[0], 'error')
    try {
      addFiscalYear({ nameAr: fyName.trim(), startDate: fyStart, endDate: fyEnd })
    } catch (err) {
      /* الرفض لا يُغلق النموذج: المستخدم يرى سبب الرفض ويصحّح (يبقى المُدخل محفوظاً) */
      return toast.show((err as Error).message, 'error')
    }
    toast.show(`فُتحت السنة المالية «${fyName}» ✅`)
    setNewYearOpen(false)
  }

  const [specialty, setSpecialty] = useState(setup.doctorSpecialty ?? '')
  const saveSpecialty = () => {
    updateSetup({ doctorSpecialty: specialty.trim() })
    toast.show('تم حفظ تخصص العيادة ✅')
  }

  return (
    <div className="max-w-3xl space-y-5">
      {/* تخصص العيادة — نشاط العيادة فقط (طلب المالك: التخصص يختاره المالك لا يُفرض) */}
      {setup.activityId === 'clinic' && (
        <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5">
          <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
            🩺 تخصص العيادة
          </h3>
          <p className="text-[11px] text-slate-400 mb-3">يظهر في الروشتة تحت اسم الطبيب وفي مطبوعات العيادة — اكتبه كما تحب (نفسي، جلدية، أسنان…)</p>
          <div className="flex gap-2">
            <input value={specialty} onChange={(e) => setSpecialty(e.target.value)} className={inputCls} placeholder="مثال: جلدية وتجميل" />
            <Btn onClick={saveSpecialty}>حفظ</Btn>
          </div>
        </section>
      )}

      {/* اسم المنشأة وكل بياناتها الرسمية (المالك/الهاتف/البريد/العنوان/السجل التجاري)
          انتقلت لصفحة موحّدة واحدة — بدل تكرار نفس الحقل في أكثر من مكان */}
      <Link to="/settings/company" className="anim-up flex items-center justify-between gap-2 rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 hover:border-brand-400 transition-colors">
        <span className="flex items-center gap-2 font-extrabold text-slate-800 dark:text-white">
          <Building2 size={18} className="text-brand-500" /> بيانات المنشأة (الاسم والمالك والعنوان والسجل التجاري…)
        </span>
        <span className="text-[12px] font-bold text-brand-600">فتح الصفحة ←</span>
      </Link>

      {/* البلد والعملة */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5">
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-4 flex items-center gap-2">
          <Globe2 size={17} className="text-sky-500" /> البلد والعملة
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <div className="text-[11px] text-slate-400 mb-1">البلد</div>
            <div className="font-bold text-slate-800 dark:text-white">{country ? `${country.flag} ${country.nameAr}` : '—'}</div>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <div className="text-[11px] text-slate-400 mb-1">العملة</div>
            <div className="font-bold text-slate-800 dark:text-white">{country?.currency.name} ({country?.currency.symbol})</div>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50">
            <div className="text-[11px] text-slate-400 mb-1">الكسور العشرية</div>
            <div className="font-bold text-slate-800 dark:text-white">{country?.currency.decimals} خانات</div>
          </div>
        </div>
        {/* أمر المالك: البلد يُقفل بعد أول إعداد — لا يغيّره المستخدم ولا المدير، المطوّر فقط عبر البوت */}
        <div className="mt-3 flex items-center gap-2 p-3 rounded-xl bg-amber-500/5 border border-amber-500/15">
          <span className="text-lg">🔒</span>
          <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
            البلد والنشاط مقفولان بعد الإعداد الأول — تغييرهما يتم عبر الدعم الفني (المطوّر) فقط.
          </p>
        </div>
      </section>

      {/* أسعار الصرف (طلب المالك 2026-10-01): يدوي أو API — المالك فقط وبالرقم السري */}
      <section hidden={!canEditCompanyWideSettings} className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '70ms' }} data-settings-fx-rates>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-4 flex items-center gap-2">
          <Coins size={17} className="text-amber-500" /> أسعار الصرف (تحصيل/سداد بعملة أجنبية)
        </h3>
        <FxRatesManager />
      </section>

      <BranchBusinessSettingsDraft
        key={businessSettingsDraftScope}
        draftScope={businessSettingsDraftScope}
        setup={setup}
        branchName={activeBranchContext && !activeBranchContext.isMain ? activeBranchContext.nameAr : null}
        taxName={country?.taxName ?? 'ضريبة القيمة المضافة'}
        updateCompanyName={updateCompanyName}
        updateTaxSettings={updateTaxSettings}
      />

      {/* الأرصدة السالبة (طلب المالك) — النظام كله يحترم هذين المفتاحين */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '120ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
          <ShieldAlert size={17} className="text-rose-500" /> الأرصدة السالبة
        </h3>
        <p className="text-[11.5px] text-slate-400 mb-4">
          الافتراضي: ممنوع — أي عملية ستجعل رصيد خزينة/بنك أو صنفٍ سالباً تُرفض برسالة واضحة قبل أي كتابة.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {([
            ['allowNegativeTreasury', '🏦 السماح بالرصيد السالب في الخزائن والبنوك', 'صرف/تحويل/شراء أكبر من رصيد الخزينة — مفيد لو تسجل متأخراً وتضبط لاحقاً'],
            ['allowNegativeStock', '📦 السماح بالبيع برصيد مخزون سالب', 'بيع صنف كميته صفر — الجرد القادم يصحح الفارق'],
          ] as const).map(([key, label, hint]) => {
            const on = setup[key]
            return (
              <button
                key={key}
                onClick={() => {
                  updateSetup(key === 'allowNegativeTreasury' ? { allowNegativeTreasury: !on } : { allowNegativeStock: !on })
                  toast.show(!on ? '⚠️ سُمح بالرصيد السالب — استخدمه بوعي' : 'مُنع الرصيد السالب — النظام يرفض أي عملية تكسره ✓')
                }}
                className={`text-right p-4 rounded-2xl border-2 transition-all duration-200 hover:scale-[1.01] ${
                  on ? 'border-amber-500/50 bg-amber-500/10' : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className={`font-bold text-[13px] ${on ? 'text-amber-700 dark:text-amber-400' : 'text-slate-600 dark:text-slate-300'}`}>{label}</span>
                  <span className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${on ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                    <span className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${on ? '-translate-x-4.5' : ''}`} />
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1.5">{hint}</div>
                <div className={`text-[10.5px] font-bold mt-1 ${on ? 'text-amber-600' : 'text-emerald-600'}`}>{on ? 'مسموح حالياً' : 'ممنوع (مُوصى به)'}</div>
              </button>
            )
          })}
        </div>

        {/* F8: تقريب الفئات النقدية — يخصّ النقد المستلم فقط */}
        <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800">
          <h4 className="font-bold text-[13px] text-slate-700 dark:text-slate-200 mb-1">💵 تقريب الفئات النقدية</h4>
          <p className="text-[11.5px] text-slate-400 mb-2">
            يُطبَّق على النقد المستلم في الفاتورة المحصلة كاملةً فقط — إجمالي الفاتورة الضريبية لا يتغيّر،
            والفرق يُقيَّد في <b>5112 فروق تسويات نقدية</b>. اتركه على «بلا تقريب» في السعودية (هللة).
          </p>
          <div className="flex flex-wrap gap-2">
            {([
              [0, 'بلا تقريب'],
              [5, '0.05'],
              [10, '0.10'],
              [25, '0.25 (ربع)'],
              [50, '0.50'],
              [100, '1.00'],
            ] as const).map(([step, label]) => {
              const active = (setup.cashRoundingStepMinor ?? 0) === step
              return (
                <button
                  key={step}
                  data-cash-rounding={step}
                  onClick={() => { updateSetup({ cashRoundingStepMinor: step }); toast.show(step === 0 ? 'أُوقف التقريب النقدي' : `التقريب النقدي: ${label} ${cur.symbol} — الفرق يُقيَّد في 5112 ✓`) }}
                  className={`px-3 py-2 rounded-xl border-2 text-[12px] font-bold transition-all ${active ? 'border-brand-500/60 bg-brand-500/10 text-brand-700 dark:text-brand-300' : 'border-slate-200 dark:border-slate-700 text-slate-500'}`}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* سياسة الورديات (مراجعة المالك — النمط العالمي Toast/Square) */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '130ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
          <ShieldAlert size={17} className="text-violet-500" /> سياسة الورديات
        </h3>
        <p className="text-[11.5px] text-slate-400 mb-4">
          هذا المفتاح يحدد السياسة الافتراضية للكاشير فقط: عند تفعيله لا يستطيع الكاشير البيع أو الدفع قبل فتح وردية.
          المالك الرئيسي غير مجبر، وبقية المستخدمين غير مجبرين افتراضياً ويمكن تحديد كل مستخدم من شاشة الصلاحيات.
        </p>
        {(() => {
          const on = setup.requireOpenShiftForSales
          return (
            <button
              onClick={() => {
                updateSetup({ requireOpenShiftForSales: !on })
                toast.show(!on ? 'أصبح فتح الوردية إلزامياً افتراضياً للكاشير قبل البيع والدفع ✓' : '⚠️ سُمح للكاشير بالبيع بلا وردية — يمكنك إجبار أي مستخدم منفرداً من شاشة الصلاحيات')
              }}
              className={`w-full sm:w-auto text-right p-4 rounded-2xl border-2 transition-all duration-200 hover:scale-[1.01] ${
                on ? 'border-violet-500/50 bg-violet-500/10' : 'border-amber-500/50 bg-amber-500/10'
              }`}
            >
              <div className="flex items-center justify-between gap-6">
                <span className={`font-bold text-[13px] ${on ? 'text-violet-700 dark:text-violet-400' : 'text-amber-700 dark:text-amber-400'}`}>
                  ⏱️ منع الكاشير من البيع بلا وردية مفتوحة
                </span>
                <span className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${on ? 'bg-violet-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                  <span className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${on ? '-translate-x-4.5' : ''}`} />
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1.5">
                عند التفعيل: شاشة الكاشير ترفض إتمام البيع أو الدفع حتى تُفتح وردية بعهدة افتتاحية
              </div>
              <div className={`text-[10.5px] font-bold mt-1 ${on ? 'text-violet-600' : 'text-amber-600'}`}>{on ? 'إلزامي للكاشير (مُوصى به)' : 'الكاشير بلا وردية مسموح — الأدوار الأخرى حسب سياقها'}</div>
            </button>
          )
        })()}
      </section>

      {/* سياسة تاريخ الصلاحية عند الاستلام (البقالة: معبّأ صارم / خام مُفرز لاحقاً) */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '131ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
          <CalendarClock size={17} className="text-emerald-500" /> تاريخ الصلاحية عند الاستلام
        </h3>
        <p className="text-[11.5px] text-slate-400 mb-4">
          الافتراضي <b>مرن</b>: استلام صنف متتبَّع بلا تاريخ يمرّ مع تنبيه، ويظهر في تقرير «دفعات بلا تاريخ» —
          مناسب للخام (التمور/اللحوم) الذي يُفرز لاحقاً بتواريخ مخرجات. إن كنت تشتري معبّأً فقط (ألبان/معلبات)
          ففعّل الإلزام فيُرفض ترحيل الفاتورة حتى تُكمل التاريخ — يمنع بيعاً منتهياً بلا تنبيه.
        </p>
        {(() => {
          const on = setup.requirePurchaseExpiry === true
          return (
            <button
              onClick={() => {
                try {
                  updateSetup({ requirePurchaseExpiry: !on })
                  toast.show(!on ? 'أصبح تاريخ الصلاحية إلزامياً عند استلام الأصناف المتتبَّعة ✓' : '⚠️ عاد الاستلام بلا تاريخ مسموحاً مع التنبيه وبطاقة «دفعات بلا تاريخ»')
                } catch (err) { toast.show((err as Error).message, 'error') }
              }}
              className={`w-full sm:w-auto text-right p-4 rounded-2xl border-2 transition-all duration-200 hover:scale-[1.01] ${
                on ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-sky-500/50 bg-sky-500/10'
              }`}
            >
              <div className="flex items-center justify-between gap-6">
                <span className={`font-bold text-[13px] ${on ? 'text-emerald-700 dark:text-emerald-400' : 'text-sky-700 dark:text-sky-400'}`}>
                  📅 منع ترحيل استلام صنف متتبَّع بلا تاريخ صلاحية
                </span>
                <span className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${on ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                  <span className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${on ? '-translate-x-4.5' : ''}`} />
                </span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1.5">
                عند التفعيل: شاشتا الشراء تمنعان الترحيل حتى يكتمل التاريخ — وإن كان لديك خام يُفرز لاحقاً فأطفئه
              </div>
              <div className={`text-[10.5px] font-bold mt-1 ${on ? 'text-emerald-600' : 'text-sky-600'}`}>{on ? 'إلزامي (مناسب للمعبّأ)' : 'مرن + تنبيه وتقرير (مناسب للخام)'}</div>
            </button>
          )
        })()}
      </section>

      {/* عتبة التحذير الاستباقي من حد الائتمان (سد فجوة النشاط #2: تجارة الأعلاف والحبوب) */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '132ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
          <ShieldAlert size={17} className="text-amber-500" /> عتبة التحذير الاستباقي من حد الائتمان
        </h3>
        <p className="text-[11.5px] text-slate-400 mb-4">
          في فاتورة البيع المتقدمة، يظهر تحذير مبكر «اقتراب من حد الائتمان» قبل الوصول للحد الفعلي —
          كانت النسبة 85% ثابتة، والآن يمكنك تخصيصها حسب طبيعة عملائك (مثلاً: المزارعون الكبار يحتاجون تحذيراً أبكر).
        </p>
        <div className="flex items-center gap-3">
          <input
            type="number" min={1} max={99} step={1}
            value={setup.creditWarningThresholdPercent ?? 85}
            onChange={(e) => {
              const v = Math.min(99, Math.max(1, Number(e.target.value) || 85))
              useAppStore.setState((s) => ({ setup: { ...s.setup, creditWarningThresholdPercent: v } }))
            }}
            className="w-24 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-transparent px-3 py-2 text-center font-black"
          />
          <span className="text-[12px] font-bold text-slate-500">% من حد الائتمان — التحذير يظهر عند تجاوز هذه النسبة من المكشوف المتوقع</span>
        </div>
      </section>

      {/* برنامج نقاط الولاء (نمط Lightspeed Loyalty / Square) */}
      <section hidden={!canEditCompanyWideSettings} className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '135ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
          <Gift size={17} className="text-pink-500" /> برنامج نقاط الولاء
        </h3>
        <p className="text-[11.5px] text-slate-400 mb-4">
          النمط العالمي (Lightspeed / Square): العميل المسجل يكسب نقاطاً تلقائياً من كل فاتورة،
          ويستبدلها برصيد دائن في حسابه يُخصم من مشترياته القادمة. الكسب يُقرَّب لأسفل — لا أنصاف نقاط.
        </p>
        <div className="space-y-4">
          <button
            onClick={() => {
              updateLoyalty({ enabled: !loyalty.enabled })
              toast.show(!loyalty.enabled ? 'فُعّل برنامج الولاء — العملاء المسجلون يكسبون نقاطاً من الآن ✓' : 'أُوقف برنامج الولاء — النقاط المكتسبة محفوظة')
            }}
            className={`w-full sm:w-auto text-right p-4 rounded-2xl border-2 transition-all duration-200 hover:scale-[1.01] ${
              loyalty.enabled ? 'border-pink-500/50 bg-pink-500/10' : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-6">
              <span className={`font-bold text-[13px] ${loyalty.enabled ? 'text-pink-700 dark:text-pink-400' : 'text-slate-500'}`}>
                🎁 تفعيل نقاط الولاء
              </span>
              <span className={`w-10 h-5.5 rounded-full p-0.5 transition-colors ${loyalty.enabled ? 'bg-pink-500' : 'bg-slate-300 dark:bg-slate-600'}`}>
                <span className={`block w-4.5 h-4.5 rounded-full bg-white shadow transition-transform ${loyalty.enabled ? '-translate-x-4.5' : ''}`} />
              </span>
            </div>
            <div className="text-[11px] text-slate-400 mt-1.5">الكسب للعملاء المسجلين فقط — العميل النقدي لا يكسب نقاطاً</div>
          </button>

          {loyalty.enabled && (
            <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Field label={`نقاط لكل ${cur.symbol} من الفاتورة`} hint="الافتراضي العالمي: 1 نقطة لكل وحدة عملة">
                <input
                  value={String(loyalty.pointsPerUnit)} dir="ltr" className={inputCls}
                  onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0) updateLoyalty({ pointsPerUnit: v }) }}
                />
              </Field>
              <Field label={`قيمة النقطة عند الاستبدال (${cur.decimals === 3 ? 'فلس' : 'قرش/هللة'})`} hint={`5 = كل 100 نقطة تساوي ${fmt(500)} ${cur.symbol}`}>
                <input
                  value={String(loyalty.redeemValueMinor)} dir="ltr" className={inputCls}
                  onChange={(e) => { const v = Math.round(Number(e.target.value)); if (Number.isFinite(v) && v >= 0) updateLoyalty({ redeemValueMinor: v }) }}
                />
              </Field>
              <Field label="أدنى نقاط للاستبدال" hint="منع استبدال الفتات — الافتراضي 100">
                <input
                  value={String(loyalty.minRedeemPoints)} dir="ltr" className={inputCls}
                  onChange={(e) => { const v = Math.round(Number(e.target.value)); if (Number.isFinite(v) && v >= 0) updateLoyalty({ minRedeemPoints: v }) }}
                />
              </Field>
              <Field label="سقف الاستبدال للعملية الواحدة" hint="حماية من استبدال ضخم بضغطة — 0 = بلا سقف">
                <input
                  value={String(loyalty.maxRedeemPoints)} dir="ltr" className={inputCls}
                  onChange={(e) => { const v = Math.round(Number(e.target.value)); if (Number.isFinite(v) && v >= 0) updateLoyalty({ maxRedeemPoints: v }) }}
                />
              </Field>
            </div>
            {/* الشرح الديناميكي (طلب المالك): يتحدث مع الأرقام — مثال حي يتغير فور تعديل أي خانة */}
            {(() => {
              const sample = 100 * 10 ** cur.decimals // فاتورة افتراضية: 100 وحدة عملة
              const earned = Math.floor((sample / 10 ** cur.decimals) * loyalty.pointsPerUnit)
              const redeemAll = earned * loyalty.redeemValueMinor
              const minValue = loyalty.minRedeemPoints * loyalty.redeemValueMinor
              const invoicesToMin = loyalty.pointsPerUnit > 0 && earned > 0 ? Math.ceil(loyalty.minRedeemPoints / earned) : 0
              return (
                <div className="p-4 rounded-2xl bg-pink-500/5 border border-pink-500/20 space-y-2">
                  <div className="text-[12px] font-black text-pink-700 dark:text-pink-300">📖 كيف تعمل إعداداتك الحالية؟ (مثال حي يتحدث مع أرقامك)</div>
                  <ul className="text-[11.5px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-1.5 pr-4 list-disc">
                    <li>
                      عميل مسجل يشتري بفاتورة <b>{fmt(sample)} {cur.symbol}</b> ⇒ يكسب فوراً <b className="text-pink-600">{earned.toLocaleString('ar-EG')} نقطة</b>
                      {' '}({loyalty.pointsPerUnit} نقطة × {fmt(sample)} {cur.symbol} — الكسر يُقرَّب لأسفل).
                    </li>
                    <li>
                      لو استبدل هذه النقاط كلها يحصل على خصم <b className="text-emerald-600">{fmt(redeemAll)} {cur.symbol}</b>
                      {' '}(كل نقطة = {loyalty.redeemValueMinor} {cur.decimals === 3 ? 'فلس' : 'قرش/هللة'}).
                    </li>
                    <li>
                      لا يستطيع الاستبدال قبل جمع <b>{loyalty.minRedeemPoints.toLocaleString('ar-EG')} نقطة</b>
                      {' '}(= خصم {fmt(minValue)} {cur.symbol}){invoicesToMin > 1 ? <> — أي بعد نحو <b>{invoicesToMin.toLocaleString('ar-EG')} فواتير</b> بحجم المثال</> : null}.
                    </li>
                    <li className="text-slate-400">
                      محاسبياً: الاستبدال قيد تلقائي — مصروف برنامج الولاء (5115) مديناً / ذمم العملاء (1104) دائناً. لا شيء يدوي.
                    </li>
                  </ul>
                </div>
              )
            })()}
            </>
          )}
        </div>
      </section>

      {/* المخزن الافتراضي للفواتير (الأمر 8) */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '140ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
          <Warehouse size={17} className="text-cyan-500" /> المخزن الافتراضي للفواتير
        </h3>
        <p className="text-[11.5px] text-slate-400 mb-4">
          يظهر مُختاراً تلقائياً أعلى فاتورة البيع (الكاشير) وفاتورة الشراء — ويمكن تغييره لكل فاتورة.
          لا يوجد اختيار مبهم: اختر مخزناً محدداً، وفاتورة الشراء يمكنها التحديد لكل سطر عند الحاجة.
        </p>
        <div className="max-w-sm">
          <QuickSelect
            value={setup.defaultWarehouseId ?? warehouses.find((w) => w.isMain)?.id ?? ''}
            onChange={(e) => {
              const v = e.target.value === '' ? null : Number(e.target.value)
              updateSetup({ defaultWarehouseId: v })
              toast.show('حُفظ المخزن الافتراضي ✓')
            }}
            className={inputCls}
            disabled={Boolean(activeBranchContext && !activeBranchContext.isMain)}
          >
            {warehouses.length === 0 && <option value="">لا توجد مخازن</option>}
            {warehouses.map((w) => <option key={w.id} value={w.id}>🏬 {w.nameAr}{w.isMain ? ' (الرئيسي)' : ''}</option>)}
          </QuickSelect>
        </div>
      </section>

      {/* 1.0.85 (د5): ميزة تجريبية — إعادة فتح الختامي (معطّلة افتراضيًا حتى تجربة جهازين فعليين) */}
      {ownerSession && (
        <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-amber-300/60 dark:border-amber-500/30 p-5" style={{ animationDelay: '150ms' }} data-final-reopen-flag>
          <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
            <LockOpen size={17} className="text-amber-500" /> ميزة تجريبية: إعادة فتح الختامي
          </h3>
          <p className="text-[11.5px] text-slate-400 mb-3">
            قرار د5: تُنفَّذ وتُختبر خلف هذا العلم ويبقى النشر معطّلًا حتى تجربة جهازين فعليين. إعادة الفتح مستند إداري مؤرَّخ بتاريخ قراره:
            المستخلص الختامي الأصلي وقيده لا يتغيران، وبعده تُقبل أوامر التغيير والبنود والمستخلصات حتى ختامي جديد بتاريخه الفعلي يُعيد الإقفال.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-final-reopen-toggle checked={finalExtractReopenEnabled} onChange={(e) => {
              const next = e.target.checked
              try { setFinalExtractReopenEnabled(next); toast.show(next ? 'فُعِّلت ميزة إعادة فتح الختامي (تجريبية) على هذا الجهاز' : 'عُطِّلت ميزة إعادة فتح الختامي') }
              catch (error) { toast.show(error instanceof Error ? error.message : 'تعذّر تغيير العلم', 'error') }
            }} />
            تفعيل «إعادة فتح الختامي» على هذا الجهاز (تجريبي — المالك فقط)
          </label>
        </section>
      )}

      {/* النشاط والوحدات */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '160ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-4">النشاط والوحدات المفعّلة</h3>
        <div className="flex items-center gap-3 mb-4 p-3.5 rounded-xl bg-brand-500/5 border border-brand-500/15">
          <span className="text-2xl">{activity?.icon}</span>
          <div className="flex-1">
            <div className="font-bold text-slate-800 dark:text-white text-sm">{activity?.nameAr}</div>
            <div className="text-[11px] text-slate-400">{activity?.description}</div>
          </div>
          {/* v1.0.7: النشاط مقفول — التغيير بمفتاح موقّع من الدعم الفني فقط */}
          <button
            disabled={!canEditCompanyWideSettings}
            onClick={() => { setActivityKeyOpen(true); setActivityKeyInput('') }}
            className="px-3 py-2 rounded-xl text-[11.5px] font-bold border-2 border-violet-400/50 bg-violet-500/10 text-violet-700 dark:text-violet-300 hover:bg-violet-500/20 transition-colors"
          >تغيير النشاط بمفتاح الدعم</button>
        </div>
        {setup.lastActivityChangeAt && (
          <div className="mb-3 text-[11px] text-slate-400">
            آخر تغيير نشاط: <b dir="ltr">{setup.lastActivityChangeAt.slice(0, 10)}</b> — التغيير مسموح كل 30 يوماً
          </div>
        )}
        {activityKeyOpen && (
          <div className="mb-4 p-4 rounded-2xl border-2 border-violet-400/40 bg-violet-500/[0.04] space-y-3">
            <div className="text-[12.5px] font-bold text-slate-700 dark:text-slate-200">
              اطلب من الدعم الفني مفتاح تغيير النشاط لجهازك، ثم ألصقه هنا — البيانات المحاسبية والمخزنية تبقى كما هي.
            </div>
            <textarea
              value={activityKeyInput}
              onChange={(e) => setActivityKeyInput(e.target.value)}
              rows={3}
              dir="ltr"
              placeholder="SHOPSYS2...."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-[12px] outline-none focus:border-violet-500 font-mono"
            />
            <div className="flex gap-2">
              <button onClick={() => setActivityKeyOpen(false)} className="flex-1 px-4 py-2 rounded-xl text-[12.5px] font-bold border border-slate-300 dark:border-slate-700 text-slate-500">إلغاء</button>
              <button
                disabled={activityKeyBusy || !activityKeyInput.trim()}
                onClick={async () => {
                  setActivityKeyBusy(true)
                  try {
                    const name = await applyActivityChangeKey(activityKeyInput.trim())
                    setActivityKeyOpen(false)
                    toast.show(`تغيّر النشاط إلى «${name}» — القوالب والهوية اللونية حُدّثت، وبياناتك كما هي ✓`)
                  } catch (err) {
                    toast.show((err as Error).message, 'error')
                  } finally { setActivityKeyBusy(false) }
                }}
                className="flex-1 px-4 py-2 rounded-xl text-[12.5px] font-bold bg-violet-600 hover:bg-violet-700 text-white disabled:opacity-50"
              >{activityKeyBusy ? 'جارٍ التحقق…' : 'تطبيق المفتاح'}</button>
            </div>
          </div>
        )}
        {/* v1.0.10 (عقد إضافة قسم خارج النشاط): الفتح بمفتاح موقّع من الدعم فقط —
            أمر البوت «اصدر ... وحدات=...» يمنح القسم فيظهر فوراً عند التفعيل.
            من هنا: إيقاف/إعادة إظهار الأقسام الممنوحة (بياناتها تبقى دائماً). */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
          {granted.map((m) => { // أقسام العميل فقط: افتراضيات نشاطه + ما مُنح له بمفتاح موقّع — لا أسماء أقسام غيره
            const on = setup.modules.includes(m)
            const isDefault = activity?.modules.includes(m)
            const info = MODULE_LABELS[m]
            const lastOn = on && setup.modules.length <= 1
            return (
              <div
                key={m}
                className={`flex items-center gap-3 p-3 rounded-xl border-2 text-right ${
                  on ? 'border-emerald-400/60 bg-emerald-500/5' : 'border-slate-200 dark:border-slate-700'
                }`}
              >
                <span className="text-xl">{info.icon}</span>
                <span className="flex-1 min-w-0">
                  <span className="block font-bold text-[13px] text-slate-800 dark:text-white">
                    {info.nameAr}
                    {isDefault && <span className={`mr-1.5 text-[10px] font-black px-1.5 py-0.5 rounded ${on ? 'bg-emerald-500/10 text-emerald-600' : 'bg-slate-100 dark:bg-slate-800 text-slate-400'}`}>أساسي لنشاطك</span>}
                  </span>
                  <span className="block text-[10.5px] text-slate-400 truncate">{info.desc}</span>
                </span>
                {on ? (
                  <button
                    disabled={!canEditCompanyWideSettings || lastOn}
                    onClick={() => {
                      if (lastOn) { toast.show('لا يمكن إيقاف آخر قسم مفعّل', 'error'); return }
                      toast.show(`أُوقف قسم «${info.nameAr}» — شاشاته مختفية وبياناته محفوظة بالكامل`)
                      toggleModule(m)
                    }}
                    className={`shrink-0 text-[10.5px] font-black px-2.5 py-1.5 rounded-lg transition-colors bg-slate-100 dark:bg-slate-800 text-slate-500 hover:bg-rose-500/10 hover:text-rose-600 ${lastOn ? 'opacity-40' : ''}`}
                  >
                    إيقاف
                  </button>
                ) : (
                  <button
                    disabled={!canEditCompanyWideSettings}
                    onClick={() => { toast.show(`عاد قسم «${info.nameAr}» للظهور — بياناته كاملة كما تركتها ✓`); toggleModule(m) }}
                    className="shrink-0 text-[10.5px] font-black px-2.5 py-1.5 rounded-lg transition-colors bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20"
                  >
                    إعادة إظهار
                  </button>
                )}
              </div>
            )
          })}
        </div>
        {!canEditCompanyWideSettings && <div className="mb-3 text-[11px] font-bold text-amber-600">تعديل أقسام الشركة العامة متوقف داخل الفرع. خصّص أقسام هذا الفرع من شاشة «الفروع» بصلاحية المالك.</div>}
        <div className="flex items-center gap-2 p-3 rounded-xl bg-sky-500/5 border border-sky-500/15 mb-4">
          <span className="text-lg">ℹ️</span>
          <p className="text-[11px] font-bold text-sky-600 dark:text-sky-400">
            هذه أقسام نشاطك أنت فقط — لا تُعرض أسماء أقسام غيرك. أي قسم إضافي يُمنح بمفتاح موقّع من الدعم الفني (بكود الدعم) فيظهر هنا فوراً. إيقاف قسم يخفي شاشاته فقط وبياناته محفوظة وتعود كاملة عند إعادة الإظهار.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {setup.features.map((f) => (
            <span key={f} className="text-[11px] px-2.5 py-1 rounded-full bg-violet-500/10 text-violet-600 dark:text-violet-400">
              {FEATURE_LABELS[f].icon} {FEATURE_LABELS[f].nameAr}
            </span>
          ))}
        </div>
        <p className="text-[11px] text-slate-400 mt-3">
          💡 إطفاء الوحدة يخفي شاشاتها فوراً دون حذف بياناتها — أعد تفعيلها فتعود كما كانت.
          الخصائص (البنفسجية) افتراضيات النشاط — كل خاصية تُفعَّل لأي قسم أو صنف من شاشة الأصناف (القرار 5).
        </p>
      </section>

      {/* السنوات المالية والإقفال السنوي — تُدار الآن ضمن الفرع المختار */}
      {branches.length > 0 && !activeBranchContext && (
        <div className="rounded-xl border border-amber-400/30 bg-amber-400/5 p-4 text-[12px] text-amber-800 dark:text-amber-200">
          اختر فرعاً محدداً من محدد الفروع لإدارة سنته المالية وإقفاله؛ العرض الشامل لا يغيّر تقاويم الفروع.
        </div>
      )}
      <section hidden={!canManageFiscalYears} className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '200ms' }}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-extrabold text-slate-800 dark:text-white text-sm flex items-center gap-2"><CalendarCheck2 size={16} className="text-emerald-500" /> السنوات المالية</h3>
          <Btn variant="ghost" onClick={() => setNewYearOpen(true)}>+ فتح سنة جديدة</Btn>
        </div>
        <p className="text-[11px] text-slate-400 mb-3 leading-relaxed">
          الإقفال السنوي (منهجية البرامج العالمية): قيد يُصفّر كل الإيرادات والمصروفات ويرحّل صافي
          الربح/الخسارة إلى «الأرباح المرحّلة» — وبعده تُقفل الفترة فلا قيود بأثر رجعي فيها.
          أرصدة العملاء والموردين والخزائن تنتقل تلقائياً (الميزانية تراكمية).
          تنبيهات الحالة تفحص مؤشرات من الدفتر الظاهر فقط؛ غياب التنبيه لا يثبت صحة الإقفال أو اكتمال الدفتر.
        </p>
        {branches.length > 0 && activeBranchContext && fiscalYears.length === 0 && (
          <div role="alert" className="mb-3 rounded-xl border border-amber-400/40 bg-amber-400/10 p-3 text-[12px] text-amber-900 dark:text-amber-200">
            لا توجد سنة مالية لهذا الفرع. بعد تفعيل التقويم المالي، لن تُرحّل قيود الفرع حتى تفتح سنة تغطي تاريخها.
          </div>
        )}
        <div className="space-y-2">
          {fiscalYears.length === 0 && <div className="text-[12px] text-slate-400">لا سنوات مسجلة</div>}
          {fiscalYears.map((y) => {
            const closable = validateYearClose(y, fiscalYears, todayLocalIso()).length === 0
            // إعادة الفتح بالترتيب العكسي: أحدث سنة مقفلة فقط (لا سنة مقفلة أحدث منها)
            const newestClosed = y.status === 'closed' && !fiscalYears.some((o) => o.id !== y.id && o.branchId === y.branchId && o.status === 'closed' && o.startDate > y.endDate)
            return (
              <div key={y.id} className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-black text-slate-800 dark:text-white">{y.nameAr}</span>
                    <span className="text-[11px] text-slate-400 ms-2" dir="ltr">{y.startDate} → {y.endDate}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {(y.status === 'open' || y.status === 'closed') && <Btn variant="ghost" onClick={() => setReportYear(y)}>📊 تقرير السنة</Btn>}
                    {y.status === 'closed' ? (
                      <>
                        {newestClosed && <Btn variant="ghost" onClick={() => setReopenTarget(y)}>🔓 إعادة فتح</Btn>}
                        <span className="text-[11px] px-2.5 py-1 rounded-full bg-slate-500/10 text-slate-500 font-bold flex items-center gap-1"><Lock size={11} /> مقفلة</span>
                      </>
                    ) : y.status !== 'open' ? (
                      <span className="text-[11px] px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-700 font-bold">حالة غير معروفة</span>
                    ) : closable ? (
                      <Btn variant="ghost" onClick={() => setCloseTarget(y)}>🔒 إقفال السنة</Btn>
                    ) : (
                      <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 font-bold">مفتوحة — جارية</span>
                    )}
                  </div>
                </div>
                {fiscalStateWarnings.has(y.id) && <div role="alert" className="mt-2 text-[12px] font-bold text-amber-700 dark:text-amber-300">حالة السنة أو دليل إقفالها الظاهر يحتاج مراجعة محاسبية. لم تُغيّر الحالة تلقائياً من هذا التنبيه.</div>}
              </div>
            )
          })}
        </div>
      </section>

      <Modal open={!!closeTarget} onClose={() => setCloseTarget(null)} title={`🔒 إقفال السنة المالية «${closeTarget?.nameAr ?? ''}»`}>
        <div className="space-y-4">
          <div className="text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
            سيحدث الآتي. إعادة الفتح لاحقاً تعكس قيد الإقفال عند اجتياز فحوصها؛ لا يُضمن قبولها إذا تغيّر الدفتر أو ظهرت أدلة غير سليمة:
            <ul className="list-disc pr-5 mt-2 space-y-1 text-[12px]">
              <li>قيد إقفال بتاريخ {closeTarget?.endDate} يصفّر كل حسابات الإيرادات والمصروفات</li>
              <li>صافي الربح/الخسارة يُرحَّل إلى «أرباح مرحّلة 3102»</li>
              <li>تُقفل الفترة: يُرفض أي قيد يدوي بتاريخ داخلها</li>
              <li>قوائم الدخل تستثني آلية الإقفال؛ صحة النتائج تتطلب مراجعة القيود والروابط والإسناد</li>
            </ul>
          </div>
          {closeReview && <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-xs space-y-1" aria-label="مراجعة الدفتر قبل الإقفال">
            <div className="font-bold">فحص بنية الدفتر الظاهر حتى نهاية السنة</div>
            <div>القيود المفحوصة: {closeReview.checkedEntries}؛ منها في السنة: {closeReview.periodEntries}؛ دون فرع صريح ضمن الظاهر في السنة: {closeReview.visibleUnassignedEntries}.</div>
            <div>{closeReview.valid ? 'لم تظهر قيود غير متوازنة أو غير سليمة في الفحص البنيوي.' : `تعذر الإقفال: راجع القيود غير السليمة ${closeReview.invalidEntryIds.slice(0, 10).map(id => `#${id}`).join('، ')}.`}</div>
            {ambiguousReversals && <div role="alert">تعذر الإقفال: يوجد عكس غير مسند وأصله غير واضح في الدفتر الكامل — راجع الإسناد مع المختص.</div>}
            {hiddenReversalClaims && <div role="alert">تعذر الإقفال: يوجد عكس خارج نطاق الفرع يدّعي قيداً ظاهراً — راجع الإسناد مع المختص.</div>}
            {closeLinkIssues.length > 0 && <div role="alert">تعذر الإقفال: روابط عكس غير مثبتة في الدفتر الظاهر، راجع القيود {closeLinkIssues.slice(0, 10).map(id => `#${id}`).join('، ')}. قد يكون الأصل خارج نطاق الفرع أو السجل.</div>}
            {closePreview && <div>صافي قيد الإقفال المتوقع: {fmt(closePreview.netProfitMinor)} {cur.symbol} ({closePreview.lines.length} سطر).</div>}
            <div className="text-amber-700">المبلغ تقديري؛ عند التأكيد يُراجع أساس إضافي للاستعادة وإعادة الفتح وقد يُرفض الإقفال. الفحص لا يثبت صحة إسناد الفروع أو اكتمال الجرد ومطابقة البنوك والذمم والضرائب والتسويات، ولا يغني عن مراجعة المختص.</div>
          </div>}
          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setCloseTarget(null)}>تراجع</Btn>
            <Btn onClick={doCloseYear} disabled={!closeReview?.valid || closeLinkIssues.length > 0 || ambiguousReversals || hiddenReversalClaims}>🔒 تأكيد الإقفال</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={!!reopenTarget} onClose={() => setReopenTarget(null)} title={`🔓 إعادة فتح السنة المالية «${reopenTarget?.nameAr ?? ''}»`}>
        <div className="space-y-4">
          <div className="text-[13px] leading-relaxed text-slate-600 dark:text-slate-300">
            سيحدث الآتي (نمط البرامج العالمية — Reopen books):
            <ul className="list-disc pr-5 mt-2 space-y-1 text-[12px]">
              <li>قيد عاكس بقيد الإقفال — تعود أرصدة الإيرادات والمصروفات كما كانت قبل التصفير</li>
              <li>الفترة تصبح مفتوحة: يمكن تسجيل قيود تصحيحية بتواريخها</li>
              <li>أرصدة الميزانية لا تتغير (الأرباح المرحلة يلغيها العكس ثم يعيدها إقفال جديد)</li>
              <li>بعد اكتمال التصحيح أقفل السنة مجدداً — قيد إقفال جديد بالأرقام المصححة</li>
            </ul>
            <p className="mt-2 text-[11px] text-amber-600 dark:text-amber-400">تنبيه: إعادة الفتح تكون لأحدث سنة مقفلة فقط وبالترتيب — والتقارير المعتمدة سابقاً على السنة المقفلة قد تتغير أرقامها بعد التصحيح.</p>
          </div>
          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setReopenTarget(null)}>تراجع</Btn>
            <Btn onClick={doReopenYear}>🔓 تأكيد إعادة الفتح</Btn>
          </div>
        </div>
      </Modal>

      {/* تقرير السنة المالية (طلب المالك): رصيد كل حساب أول السنة + حركة الفترة + الرصيد الحالي/الختامي */}
      <Modal open={!!reportYear} onClose={() => setReportYear(null)} title={`📊 تقرير السنة المالية «${reportYear?.nameAr ?? ''}» — ${reportYear?.status === 'closed' ? 'مقفلة' : 'مفتوحة'}`} wide>
        {reportYear && yearReport && (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-3.5">
                <div className="text-[10.5px] font-bold text-emerald-600">إيرادات الفترة</div>
                <div className="text-lg font-black text-emerald-700 dark:text-emerald-300 mt-0.5">{fmt(yearReport.totalRevenueMinor)} {cur.symbol}</div>
              </div>
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 p-3.5">
                <div className="text-[10.5px] font-bold text-rose-600">مصروفات الفترة</div>
                <div className="text-lg font-black text-rose-700 dark:text-rose-300 mt-0.5">{fmt(yearReport.totalExpenseMinor)} {cur.symbol}</div>
              </div>
              <div className={`rounded-2xl p-3.5 border ${yearReport.netProfitMinor >= 0 ? 'bg-sky-500/10 border-sky-500/25' : 'bg-amber-500/10 border-amber-500/25'}`}>
                <div className="text-[10.5px] font-bold text-slate-500">صافي {yearReport.netProfitMinor >= 0 ? 'الربح' : 'الخسارة'}</div>
                <div className="text-lg font-black text-slate-800 dark:text-white mt-0.5">{fmt(Math.abs(yearReport.netProfitMinor))} {cur.symbol}</div>
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              لكل حساب: رصيده أول السنة (تراكمي من كل ما قبل {reportYear.startDate})، حركة الفترة، ثم الرصيد
              {reportYear.status === 'closed' ? ' الختامي (حتى نهاية السنة)' : ' الحالي'} — موجب = مدين، وبين قوسين = دائن.
            </p>
            {/* AUDIT-006 متابعة 8: الافتتاحي بتاريخ سريان داخل السنة خارج أداء الفترة (كقائمة الدخل) — يُعرض صراحةً بدل خلطه */}
            {(yearReport.openingRevenueMinor !== 0 || yearReport.openingExpenseMinor !== 0) && (
              <p className="text-[11px] text-amber-800 dark:text-amber-200 rounded-xl bg-amber-500/10 border border-amber-500/25 p-2.5" data-fiscal-year-opening-note>
                من حركة السنة أرصدة افتتاحية بتاريخ سريان داخلها — خارج أداء الفترة (كقائمة الدخل) لكنها داخل الدفتر وفي جدول الحسابات أدناه:
                إيرادات {fmt(yearReport.openingRevenueMinor)} · مصروفات {fmt(yearReport.openingExpenseMinor)} {cur.symbol}.
                الملخص أعلاه أداء السنة فقط؛ {reportYear.status === 'closed' ? 'وقيد الإقفال رحّل' : 'وعند الإقفال يُرحَّل'} إلى الأرباح المرحلة {fmt(Math.abs(yearReport.closingTransferMinor))} {cur.symbol} ({yearReport.closingTransferMinor >= 0 ? 'ربح' : 'خسارة'})
                {' '}= صافي الأداء + صافي الافتتاحي، لأن الإقفال يصفّر كل حسابات الإيراد والمصروف بما فيها الافتتاحية.
              </p>
            )}
            {yearReport.rows.length === 0 ? (
              <div className="text-center text-[12px] text-slate-400 py-8">لا حركة على أي حساب في هذه السنة</div>
            ) : (
              <div className="max-h-[50vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-700">
                <table className="w-full text-[12px]">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-right font-bold">الحساب</th>
                      <th className="px-3 py-2 text-center font-bold">رصيد أول السنة</th>
                      <th className="px-3 py-2 text-center font-bold">حركة الفترة</th>
                      <th className="px-3 py-2 text-center font-bold">{reportYear.status === 'closed' ? 'الرصيد الختامي' : 'الرصيد الحالي'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearReport.rows.map((r) => {
                      const cell = (v: number) => (v >= 0 ? fmt(v) : `(${fmt(-v)})`)
                      return (
                        <tr key={r.accountCode} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="px-3 py-2 font-bold text-slate-700 dark:text-slate-200">{accountName(r.accountCode)} <span className="text-[10px] text-slate-400" dir="ltr">{r.accountCode}</span></td>
                          <td className="px-3 py-2 text-center" dir="ltr">{cell(r.openingMinor)}</td>
                          <td className="px-3 py-2 text-center" dir="ltr">{cell(r.movementMinor)}</td>
                          <td className="px-3 py-2 text-center font-black" dir="ltr">{cell(r.closingMinor)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal open={newYearOpen} onClose={() => setNewYearOpen(false)} title="فتح سنة مالية جديدة">
        <div className="space-y-4">
          <Field label="اسم السنة *"><input value={fyName} onChange={(e) => setFyName(e.target.value)} className={inputCls} placeholder="2027" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="من *"><input type="date" value={fyStart} onChange={(e) => setFyStart(e.target.value)} className={inputCls} /></Field>
            <Field label="إلى *"><input type="date" value={fyEnd} onChange={(e) => setFyEnd(e.target.value)} className={inputCls} /></Field>
          </div>
          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setNewYearOpen(false)}>إلغاء</Btn>
            <Btn onClick={saveNewYear}>💾 فتح السنة</Btn>
          </div>
        </div>
      </Modal>

      {/* البلد مقفول بعد أول تسجيل (أمر المالك) — كل الدفاتر والقيود والضرائب مبنية عليه،
          وتغييره بعد بدء العمل يفسد العملة والتقارير. التغيير للمطوّر فقط عبر البوت. */}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '240ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-3 text-sm">🔒 بلد المنشأة (مقفول)</h3>
        {(() => {
          const c = ARAB_COUNTRIES.find((x) => x.code === setup.countryCode)
          return (
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3">
              <span className="text-2xl">{c?.flag ?? '🌍'}</span>
              <div className="flex-1">
                <div className="font-black text-slate-700 dark:text-slate-200 text-[13px]">{c?.nameAr ?? 'غير محدد'} — {c?.currency.name ?? ''}</div>
                <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                  البلد يُثبَّت عند أول تسجيل لأن كل الدفاتر والعملة والضرائب مبنية عليه.
                  لو حدث خطأ في الاختيار تواصل مع الدعم الفني — التغيير يتم من المطوّر حصراً.
                </div>
              </div>
            </div>
          )
        })()}
      </section>
    </div>
  )
}


type GeneralSettingsAppState = ReturnType<typeof useAppStore.getState>

type BranchBusinessSettingsDraftProps = {
  draftScope: string
  setup: Pick<GeneralSettingsAppState['setup'], 'shopName' | 'vatPercent' | 'taxInclusive' | 'taxRegistrationStatus'>
  branchName: string | null
  taxName: string
  updateCompanyName: GeneralSettingsAppState['updateCompanyName']
  updateTaxSettings: GeneralSettingsAppState['updateTaxSettings']
}
type GeneralSettingsDraft = { companyName: string; vat: string; taxInclusive: boolean; taxStatus: BusinessTaxStatus }
function readGeneralSettingsDraft(key: string): GeneralSettingsDraft | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? 'null') as { version?: unknown; fields?: unknown } | null
    if (parsed?.version !== 1 || !parsed.fields || typeof parsed.fields !== 'object') return null
    const fields = parsed.fields as Record<string, unknown>
    if (typeof fields.companyName !== 'string' || typeof fields.vat !== 'string' || typeof fields.taxInclusive !== 'boolean'
        || !['registered', 'zero_rated', 'exempt'].includes(String(fields.taxStatus))) return null
    return fields as GeneralSettingsDraft
  } catch { return null }
}

/** تحفظ مسودات الهوية والضريبة محلياً وتعيدها بعد أي إعادة تحميل غير مقصودة. */
function BranchBusinessSettingsDraft({ draftScope, setup, branchName, taxName, updateCompanyName, updateTaxSettings }: BranchBusinessSettingsDraftProps) {
  const toast = useToast()
  const draftStorageKey = `shopsys-general-settings-draft-v1:${draftScope}`
  const [restoredDraft] = useState(() => readGeneralSettingsDraft(draftStorageKey))
  const [companyName, setCompanyName] = useState(restoredDraft?.companyName ?? setup.shopName)
  const [vat, setVat] = useState(restoredDraft?.vat ?? String(setup.vatPercent))
  const [taxInclusive, setTaxInclusive] = useState(restoredDraft?.taxInclusive ?? setup.taxInclusive)
  const [taxStatus, setTaxStatus] = useState<BusinessTaxStatus>(restoredDraft?.taxStatus ?? setup.taxRegistrationStatus ?? (setup.vatPercent > 0 ? 'registered' : 'zero_rated'))
  const [savedCompanyName, setSavedCompanyName] = useState(setup.shopName)
  const [savedTaxDraft, setSavedTaxDraft] = useState<Pick<GeneralSettingsDraft, 'vat' | 'taxInclusive' | 'taxStatus'>>(() => ({ vat: String(setup.vatPercent), taxInclusive: setup.taxInclusive, taxStatus: setup.taxRegistrationStatus ?? (setup.vatPercent > 0 ? 'registered' : 'zero_rated') }))
  const taxDraft: GeneralSettingsDraft = { companyName, vat, taxInclusive, taxStatus }
  const taxDraftStorageJson = JSON.stringify({ version: 1, fields: taxDraft })
  const companyDirty = companyName !== savedCompanyName
  const taxDirty = vat !== savedTaxDraft.vat || taxInclusive !== savedTaxDraft.taxInclusive || taxStatus !== savedTaxDraft.taxStatus
  const unsaved = useUnsavedChangesGuard(JSON.stringify({ companyDirty, taxDirty }), JSON.stringify({ companyDirty: false, taxDirty: false }))
  useEffect(() => {
    try {
      if (!companyDirty && !taxDirty) localStorage.removeItem(draftStorageKey)
      else localStorage.setItem(draftStorageKey, taxDraftStorageJson)
    } catch { /* يبقى حارس الإغلاق فعالاً حتى عند تعذر التخزين */ }
  }, [draftStorageKey, taxDraftStorageJson, companyDirty, taxDirty])
  const markUnsavedClean = unsaved.markClean
  // مزامنة حارس «توجد تغييرات غير محفوظة» مع النظام الخارجي فقط عند عودة
  // الحالة إلى نظيفة (حفظ/تراجع) — أما وضوح لافتة الاستعادة فيُشتق أثناء
  // العرض من (restoredDraft × اتساخ الحقول) فلا حاجة لمسح الحالة هنا.
  useEffect(() => {
    if (companyDirty || taxDirty || !restoredDraft) return
    markUnsavedClean()
  }, [companyDirty, taxDirty, restoredDraft, markUnsavedClean])

  const saveCompanyName = () => {
    try {
      updateCompanyName(companyName)
      setSavedCompanyName(companyName)
      toast.show('تم حفظ اسم المنشأة لهذا النطاق ✅')
    } catch (err) {
      toast.show((err as Error).message, 'error')
    }
  }
  const saveTax = () => {
    try {
      const vatPercent = taxStatus === 'registered' ? Number(vat) : 0
      resolveBusinessTax(taxStatus, vatPercent)
      updateTaxSettings({ vatPercent, taxInclusive, taxRegistrationStatus: taxStatus })
      setSavedTaxDraft(taxDraft)
      toast.show('تم حفظ إعدادات الضريبة لهذا النطاق ✅')
    } catch (err) {
      toast.show((err as Error).message, 'error')
    }
  }

  return (
    <>
      {unsaved.prompt}
      {(unsaved.isDirty || (restoredDraft && (companyDirty || taxDirty))) && <div role="status" className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm font-bold text-amber-800 dark:text-amber-300" data-settings-unsaved>{restoredDraft ? 'استُعيدت مسودة إعدادات غير محفوظة من هذا الجهاز؛ راجعها ثم احفظها.' : 'توجد تغييرات إعدادات لم تحفظها بعد؛ سيطلب التطبيق تأكيداً قبل مغادرة الصفحة أو إغلاق نافذتها.'}</div>}
      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '75ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">🏢 اسم المنشأة والفاتورة</h3>
        <p className="text-[11.5px] text-slate-400 mb-3">
          الاسم الذي أُدخل عند التسجيل الأول حُفظ كإعداد ثابت ولم تكن له شاشة تعديل. يمكنك الآن تصحيح الخطأ الإملائي أو تحديث الاسم التجاري؛ تغيير الاسم لا يبدّل معرّفات السجلات ولا يمحو القيود السابقة.
          {branchName ? ` التعديل هنا خاص بفرع «${branchName}».` : ' التعديل هنا يخص المنشأة الأساسية.'}
        </p>
        <div className="flex flex-col sm:flex-row gap-2">
          <Field label="الاسم الظاهر على الفواتير والإيصالات">
            <input value={companyName} onChange={(event) => setCompanyName(event.target.value)} className={inputCls} maxLength={120} placeholder="اسم المنشأة" />
          </Field>
          <div className="sm:self-end"><Btn onClick={saveCompanyName}>حفظ الاسم</Btn></div>
        </div>
      </section>

      <section className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5" style={{ animationDelay: '80ms' }}>
        <h3 className="font-extrabold text-slate-800 dark:text-white mb-4 flex items-center gap-2">
          <Percent size={17} className="text-emerald-500" /> الضريبة ({taxName})
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="حالة تسجيل المنشأة">
            <QuickSelect className={inputCls} value={taxStatus} onChange={(event) => setTaxStatus(event.target.value as BusinessTaxStatus)}>
              <option value="registered">مسجلة ضريبياً</option>
              <option value="zero_rated">مسجلة ضريبياً بنسبة صفر</option>
              <option value="exempt">منشأة معفاة</option>
            </QuickSelect>
          </Field>
          <Field label="النسبة ٪" hint="قابلة للتعديل دائماً — الضرائب تتغير بقرارات حكومية">
            <input value={taxStatus === 'registered' ? vat : '0'} onChange={(event) => setVat(event.target.value)} disabled={taxStatus !== 'registered'} type="number" inputMode="decimal" step="any" min={0} max={50} className={inputCls} />
          </Field>
          <Field label="طريقة الاحتساب في الأسعار (القرار 6)">
            <div className="flex gap-2">
              {([[true, 'شامل الضريبة'], [false, 'تُضاف في الفاتورة']] as const).map(([value, label]) => (
                <button
                  key={String(value)}
                  onClick={() => setTaxInclusive(value)}
                  className={`flex-1 px-3 py-2.5 rounded-xl text-[13px] font-bold border-2 transition-all duration-200 hover:scale-[1.02] ${
                    taxInclusive === value
                      ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </Field>
        </div>
        <div className="mt-3 text-xs text-slate-500">
          {resolveBusinessTax(taxStatus, Number(vat) || 0).disclosureAr} — ضريبة المدخلات {resolveBusinessTax(taxStatus, Number(vat) || 0).canRecoverInputTax ? 'قابلة للمعالجة حسب المستند' : 'لا تُسترد وتدخل التكلفة'}
        </div>
        <div className="flex justify-end mt-4"><Btn onClick={saveTax}>حفظ إعدادات الضريبة</Btn></div>
      </section>
    </>
  )
}
