import { QuickSelect } from '../components/KeyboardPickers.tsx'
/**
 * معالج أول تشغيل — إعادة تصميم (أمر المالك):
 * ① البلد والنشاط قوائم منسدلة احترافية + بطاقة معاينة حية.
 * ② انتقالات متقدمة بين الخطوات (انزلاق + توهج + كرات ضوئية عائمة).
 * ③ صفحة بيانات المنشأة: الإلزامي = اسم المنشأة/المالك/الهاتف/البريد/المدينة
 *    (منسدلة حسب البلد) + الشارع/الحي — والبلد ثابت من خطوة الإعداد.
 * ④ البيانات الضريبية اختيارية — لكن غيابها يمنع إصدار فاتورة إلكترونية
 *    إن كانت ميزتها مفعّلة (التحقق في شاشة الفاتورة الإلكترونية نفسها).
 * البلد يُقفل بعد الإنهاء — تغييره عبر المطوّر فقط.
 */
import { useEffect, useState } from 'react'
import { Check, ChevronLeft, Crown, Sparkles, CalendarRange, Globe2, Store, Building2, KeyRound } from 'lucide-react'
import { ARAB_COUNTRIES, getCountry, type Country } from '../../core/countries.ts'
import {
  buildRegistrationReport, normalizePhone, sendRegistrationReport, REGISTRATION_NEEDS_INTERNET_AR,
} from '../../core/registration.ts'
import { LICENSE_CLOUD_BASE_URL } from '../../core/cloud.ts'
import { ACTIVITY_TEMPLATES, FEATURE_LABELS, MODULE_LABELS, type ActivityTemplate } from '../../core/activities.ts'
import { citiesOf } from '../../core/cities.ts'
import { suggestFiscalYear, validateFiscalYear } from '../../core/fiscal.ts'
import { validatePinFormat, PIN_MIN_LENGTH, PIN_MAX_LENGTH } from '../../core/auth.ts'
import { hashPin } from '../../core/audit.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { useDataStore } from '../../data/repo.ts'
import { authorizeSession } from '../../data/sessionAuth.ts'
import { useFirstRunCommit, verifyFirstRunPersistence } from '../../data/firstRunPersistence.ts'
import { rememberRecentLogin } from '../../data/recentLogins.ts'
import { desktopDatabaseStorage, isElectronRuntime } from '../../data/desktopBridge.ts'
import { HardDrive, ShieldAlert, FolderOpen } from 'lucide-react'
import { PinInput } from '../components/ui.tsx'

/** تخصصات شائعة لنشاط العيادة — والمالك حر يكتب غيرها (طلب المالك) */
const DOCTOR_SPECIALTIES = [
  'أسنان', 'باطنة', 'أطفال', 'نفسي', 'جلدية', 'عظام', 'نساء وتوليد',
  'أنف وأذن وحنجرة', 'عيون', 'قلب وأوعية', 'مخ وأعصاب', 'مسالك بولية',
  'صدر وجهاز تنفسي', 'تغذية علاجية', 'علاج طبيعي', 'ممارسة عامة',
]

const STEPS = [
  { n: 1, label: 'البلد', icon: '🌍' },
  { n: 2, label: 'النشاط', icon: '🏪' },
  { n: 3, label: 'السنة المالية', icon: '📅' },
  { n: 4, label: 'بيانات المنشأة', icon: '🏢' },
  /* v1.0.8 (طلب المالك): تحذير مكان القاعدة واختياره عند أول إنشاء */
  { n: 5, label: 'مكان البيانات', icon: '💾' },
]

const inputCls =
  'w-full px-4 py-3 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-transparent text-sm text-slate-800 dark:text-white focus:border-brand-500 focus:outline-none transition-colors duration-200 placeholder:text-slate-300 dark:placeholder:text-slate-600'

const isValidEmail = (v: string) => /^\S+@\S+\.\S+$/.test(v.trim())
/* قاعدة الهاتف نفسها التي يطبّقها البلاغ (core/registration.ts): الأرقام الهندية مقبولة،
   والحرف غير الرقمي يُرفض بدل أن يُسقَط الهاتف من البلاغ بصمت لاحقاً */
const isValidPhone = (v: string) => normalizePhone(v) !== ''

export function FirstRunWizard() {
  const completeSetup = useAppStore((s) => s.completeSetup)
  const [step, setStep] = useState(1)
  /* v1.0.22: التسجيل لدى المطوّر إلزامي ويحتاج اتصالاً — لا يكتمل المعالج قبل نجاحه */
  const [regBusy, setRegBusy] = useState(false)
  const [regError, setRegError] = useState<string | null>(null)
  /* v1.0.8: اختيار مكان قاعدة البيانات عند أول تشغيل (سطح المكتب) */
  const storage = isElectronRuntime() ? desktopDatabaseStorage() : null
  const [chosenDbPath, setChosenDbPath] = useState<string | null>(null)
  const [movingDb, setMovingDb] = useState(false)
  useEffect(() => {
    if (!storage) return
    let active = true
    void storage.getStorageInfo().then((info) => { if (active) setChosenDbPath(info.dbPath) }).catch(() => { if (active) setChosenDbPath(null) })
    return () => { active = false }
  }, [storage])
  const [countryCode, setCountryCode] = useState('')
  const [activityId, setActivityId] = useState('')
  // تخصص الطبيب لنشاط العيادة (طلب المالك: لا تُفرض «أسنان» — اختيار أو كتابة حرة)
  const [specialty, setSpecialty] = useState('')
  const [specialtyOther, setSpecialtyOther] = useState('')
  const country: Country | null = countryCode ? (getCountry(countryCode) ?? null) : null
  const activity: ActivityTemplate | null = ACTIVITY_TEMPLATES.find((a) => a.id === activityId) ?? null

  // بيانات المنشأة (الإلزامية بطلب المالك)
  const [shopName, setShopName] = useState('')
  const [ownerName, setOwnerName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [city, setCity] = useState('')
  const [customCity, setCustomCity] = useState('')
  const [street, setStreet] = useState('')
  const cities = citiesOf(countryCode)
  const effectiveCity = city === '__other__' ? customCity.trim() : city

  // السنة المالية
  const thisYear = new Date().getFullYear()
  const [fyName, setFyName] = useState(String(thisYear))
  const [fyStart, setFyStart] = useState(`${thisYear}-01-01`)
  const [fyEnd, setFyEnd] = useState(`${thisYear}-12-31`)
  const fyErrors = validateFiscalYear({ nameAr: fyName, startDate: fyStart, endDate: fyEnd }, [])

  // كلمة سر المالك تُنشأ من التسجيل مباشرة (طلب المالك): اسمه = معرف دخوله،
  // وكلمة السر تُعيَّن هنا فتُفعَّل شاشة الدخول من اللحظة الأولى
  const [ownerPin, setOwnerPin] = useState('')
  const [ownerPin2, setOwnerPin2] = useState('')
  const pinErrors = ownerPin ? validatePinFormat(ownerPin) : []
  const pinOk = ownerPin.length >= PIN_MIN_LENGTH && pinErrors.length === 0 && ownerPin === ownerPin2

  const companyOk =
    Boolean(shopName.trim() && ownerName.trim() && effectiveCity && street.trim()) &&
    isValidPhone(phone) && isValidEmail(email) && pinOk

  const canNext =
    step === 1 ? !!country
    : step === 2 ? !!activity
    : step === 3 ? fyErrors.length === 0
    : step === 5 ? true
    : companyOk

  const pickYear = (y: number) => {
    const fy = suggestFiscalYear(y)
    setFyName(fy.nameAr); setFyStart(fy.startDate); setFyEnd(fy.endDate)
  }

  /* v1.0.22 — إنشاء الحساب يتطلب إنترنتاً: لا يُكمل المعالج إلا بعد تسجيل الجهاز
     لدى مركز الترخيص (يظهر الجهاز في لوحة المطوّر). بلا اتصال تبقى البيانات في
     النموذج ويعاد الضغط لاحقاً — لا حفظ نصف مكتمل ولا تفعيل بلا تسجيل. */
  const finish = async () => {
    if (!(country && activity && companyOk && fyErrors.length === 0) || regBusy) return
    setRegBusy(true)
    setRegError(null)
    try {
      const app = useAppStore.getState()
      // الحقول المعلنة فقط (الاتفاقية القسم 5): لا خطة ولا سنة مالية ولا تخصص ولا منصة
      const report = buildRegistrationReport({
        deviceId: app.deviceId,
        shopName: shopName.trim(),
        ownerName: ownerName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        city: effectiveCity,
        street: street.trim(),
        activityNameAr: activity.nameAr,
      })
      if (!report) {
        setRegError('معرّف الجهاز غير صالح — أعد تشغيل التطبيق ثم أعد المحاولة.')
        return
      }
      const result = await sendRegistrationReport(LICENSE_CLOUD_BASE_URL, report)
      if (result === 'failed') {
        setRegError(REGISTRATION_NEEDS_INTERNET_AR)
        return
      }
      // نُعتمد قبل تعيين PIN: بمجرد حفظه يمنع الحارس أي كتابة من جلسة غير معتمدة.
      await authorizeSession(null, ownerPin)
      useFirstRunCommit.getState().setPending(true)
      app.markRegistrationReported()
      // هوية المالك تُستمد من بيانات التسجيل: اسمه معرف دخوله + هاتفه وبريده معرفات بديلة
      // + كلمة سره تُعيَّن الآن فتُفعَّل شاشة الدخول فوراً
      const pinHash = await hashPin(ownerPin)
      const data = useDataStore.getState()
      data.updateOwnerProfile({ nameAr: ownerName.trim(), phone: phone.trim(), email: email.trim() })
      data.setOwnerPin(pinHash)
      const savedOwner = useDataStore.getState().ownerProfile
      await verifyFirstRunPersistence('shopsys-data', (state) => {
        const owner = state.ownerProfile as { nameAr?: unknown; phone?: unknown; email?: unknown } | undefined
        return state.ownerPinHash === pinHash && owner?.nameAr === savedOwner.nameAr && owner.phone === savedOwner.phone && owner.email === savedOwner.email
      })
      // إنهاء التسجيل = دخول فعلي أول مرة بنفس الرقم السري الذي كتبه للتو
      // (لا داعي لإعادة سؤاله فوراً) — ويُحفظ اسمه ضمن قائمة «آخر المستخدمين»
      completeSetup({
        country, activity, shopName: shopName.trim(), ownerName: ownerName.trim(),
        fiscalYear: { nameAr: fyName.trim(), startDate: fyStart, endDate: fyEnd },
        contact: { phone: phone.trim(), email: email.trim(), city: effectiveCity, street: street.trim() },
        doctorSpecialty: specialty === '__other__' ? specialtyOther.trim() : specialty,
      })
      await verifyFirstRunPersistence('shopsys-app', (state) => {
        const setup = state.companySetup as { completed?: unknown; shopName?: unknown } | undefined
        const years = state.fiscalYears as Array<{ nameAr?: unknown; startDate?: unknown; endDate?: unknown }> | undefined
        return setup?.completed === true && setup.shopName === shopName.trim()
          && Array.isArray(years) && years.some((year) => year.nameAr === fyName.trim() && year.startDate === fyStart && year.endDate === fyEnd)
      })
      rememberRecentLogin(ownerName.trim(), ownerName.trim())
      useFirstRunCommit.getState().setPending(false)
    } catch (error) {
      setRegError(`تعذّر إكمال التسجيل بأمان: ${error instanceof Error ? error.message : String(error)}. لا تغلق البرنامج؛ أعد المحاولة أو تواصل مع الدعم.`)
    } finally {
      setRegBusy(false)
    }
  }

  return (
    <div dir="rtl" className="relative min-h-screen flex items-center justify-center p-6 overflow-hidden bg-gradient-to-br from-brand-600 via-violet-600 to-fuchsia-600 dark:from-slate-950 dark:via-brand-900 dark:to-fuchsia-950">
      {/* كرات ضوئية عائمة — خلفية حية */}
      <div className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-fuchsia-400/25 blur-3xl anim-orb" />
      <div className="pointer-events-none absolute -bottom-32 -left-24 w-[28rem] h-[28rem] rounded-full bg-sky-400/20 blur-3xl anim-orb" style={{ animationDelay: '-6s' }} />
      <div className="pointer-events-none absolute top-1/3 left-1/4 w-64 h-64 rounded-full bg-amber-300/15 blur-3xl anim-orb" style={{ animationDelay: '-10s' }} />

      <div className="relative w-full max-w-3xl anim-pop">
        {/* الشعار */}
        <div className="text-center mb-6">
          <div className="anim-float inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-white/15 backdrop-blur text-white mb-3 shadow-2xl">
            <Store size={32} />
          </div>
          <h1 className="text-3xl font-black text-white">أهلاً بك في «تَحَكَّم» — TAHAKAM ERP</h1>
          <p className="text-white/70 mt-1">نظام إدارة المحلات والمحاسبة — يكبر معك</p>
        </div>

        {/* مؤشر الخطوات المسمّى */}
        <div className="flex items-center justify-center gap-2 mb-6">
          {STEPS.map((s) => (
            <div key={s.n} className="flex items-center gap-2">
              <div className="flex flex-col items-center gap-1">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center text-sm font-bold transition-all duration-500 ${
                    s.n < step ? 'bg-emerald-400 text-white scale-90 rotate-[360deg]' : s.n === step ? 'bg-white text-brand-600 scale-110 shadow-lg anim-glow' : 'bg-white/20 text-white/60'
                  }`}
                >
                  {s.n < step ? <Check size={16} /> : s.icon}
                </div>
                <span className={`text-[10px] font-bold transition-colors duration-300 ${s.n === step ? 'text-white' : 'text-white/50'}`}>{s.label}</span>
              </div>
              {s.n < STEPS.length && <div className={`w-10 h-1 rounded-full mb-4 transition-all duration-500 ${s.n < step ? 'bg-emerald-400' : 'bg-white/20'}`} />}
            </div>
          ))}
        </div>

        <div className="bg-white dark:bg-card-dark rounded-3xl shadow-2xl p-6 md:p-8">
          {/* الخطوة 1: البلد — قائمة منسدلة احترافية + بطاقة معاينة */}
          {step === 1 && (
            <div key="s1" className="anim-wizard-step">
              <h2 className="text-xl font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
                <Globe2 size={20} className="text-brand-500" /> اختر بلدك
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">
                سنضبط العملة والكسور والضريبة تلقائياً — <b className="text-amber-600">البلد يُقفل بعد الإعداد</b> ولا يغيّره إلا الدعم الفني
              </p>
              <div className="max-w-md mx-auto space-y-4">
                <QuickSelect native value={countryCode} onChange={(e) => { setCountryCode(e.target.value); setCity(''); setCustomCity('') }} className={`${inputCls} !text-base font-bold`}>
                  <option value="">— اختر البلد —</option>
                  {ARAB_COUNTRIES.map((c) => (
                    <option key={c.code} value={c.code}>{c.flag} {c.nameAr} — {c.currency.name}</option>
                  ))}
                </QuickSelect>
                {country && (
                  <div className="anim-pop p-4 rounded-2xl bg-gradient-to-l from-brand-500/10 to-fuchsia-500/10 border border-brand-500/20 space-y-2">
                    <div className="flex items-center gap-3">
                      <span className="text-4xl anim-float">{country.flag}</span>
                      <div>
                        <div className="font-black text-lg text-slate-800 dark:text-white">{country.nameAr}</div>
                        <div className="text-[11px] text-slate-400">تم ضبط الإعدادات المحلية تلقائياً</div>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-center text-[11px]">
                      <div className="p-2 rounded-xl bg-white/60 dark:bg-slate-800/60"><div className="text-slate-400">العملة</div><b>{country.currency.name} ({country.currency.symbol})</b></div>
                      <div className="p-2 rounded-xl bg-white/60 dark:bg-slate-800/60"><div className="text-slate-400">الكسور</div><b>{country.currency.decimals} خانات</b></div>
                      <div className="p-2 rounded-xl bg-white/60 dark:bg-slate-800/60"><div className="text-slate-400">الضريبة</div><b>{country.vatPercent > 0 ? `${country.vatPercent}٪` : 'بدون'}</b></div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* الخطوة 2: النشاط — قائمة منسدلة + معاينة الوحدات والخصائص */}
          {step === 2 && (
            <div key="s2" className="anim-wizard-step">
              <h2 className="text-xl font-extrabold text-slate-800 dark:text-white mb-1">ما نشاطك التجاري؟ 🏪</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">
                النشاط يحدد الأقسام الظاهرة افتراضياً — وأي قسم إضافي يُمنح بمفتاح موقّع من الدعم الفني ويظهر فوراً
              </p>
              <div className="max-w-md mx-auto space-y-4">
                <QuickSelect native value={activityId} onChange={(e) => setActivityId(e.target.value)} className={`${inputCls} !text-base font-bold`}>
                  <option value="">— اختر النشاط —</option>
                  {ACTIVITY_TEMPLATES.map((a) => (
                    <option key={a.id} value={a.id}>{a.icon} {a.nameAr}</option>
                  ))}
                </QuickSelect>
                {activity && (
                  <div className="anim-pop p-4 rounded-2xl bg-brand-500/5 border border-brand-500/20">
                    <div className="flex items-center gap-3 mb-3">
                      <span className="text-4xl anim-float">{activity.icon}</span>
                      <div>
                        <div className="font-black text-slate-800 dark:text-white">{activity.nameAr}</div>
                        <div className="text-[11px] text-slate-400 leading-relaxed">{activity.description}</div>
                      </div>
                    </div>
                    <div className="text-xs font-bold text-brand-600 dark:text-brand-400 mb-2 flex items-center gap-1">
                      <Sparkles size={13} /> سيُفعَّل تلقائياً:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activity.modules.map((m) => (
                        <span key={m} className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold">
                          {MODULE_LABELS[m].icon} وحدة {MODULE_LABELS[m].nameAr}
                        </span>
                      ))}
                      {activity.features.map((f) => (
                        <span key={f} className="text-[11px] px-2.5 py-1 rounded-full bg-violet-500/10 text-violet-600 dark:text-violet-400">
                          {FEATURE_LABELS[f].icon} {FEATURE_LABELS[f].nameAr}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {activity?.id === 'clinic' && (
                  <div className="anim-pop p-4 rounded-2xl bg-sky-500/5 border border-sky-500/20 space-y-2">
                    <div className="text-sm font-black text-slate-700 dark:text-white">🩺 تخصص العيادة</div>
                    <div className="text-[11px] text-slate-400">اختر التخصص أو اكتبه — يظهر في الشاشات والمطبوعات</div>
                    <QuickSelect native value={specialty} onChange={(e) => setSpecialty(e.target.value)} className={inputCls}>
                      <option value="">— اختر التخصص —</option>
                      {DOCTOR_SPECIALTIES.map((x) => <option key={x} value={x}>{x}</option>)}
                      <option value="__other__">تخصص آخر (اكتبه بنفسك)…</option>
                    </QuickSelect>
                    {specialty === '__other__' && (
                      <input value={specialtyOther} onChange={(e) => setSpecialtyOther(e.target.value)} className={inputCls} placeholder="اكتب التخصص — مثال: نساء وتوليد" />
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* الخطوة 3: السنة المالية */}
          {step === 3 && (
            <div key="s3" className="anim-wizard-step">
              <h2 className="text-xl font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
                <CalendarRange size={20} className="text-brand-500" /> افتح سنتك المالية 📅
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">
                كل القيود والفواتير ستُسجَّل داخل هذه السنة. اختر السنة الحالية، أو سنة سابقة إن كنت ستُدخل عمليات قديمة — ويمكنك فتح سنوات أخرى لاحقاً.
              </p>
              <div className="flex flex-wrap gap-2 mb-5 justify-center">
                {[thisYear - 2, thisYear - 1, thisYear, thisYear + 1].map((y) => (
                  <button
                    key={y}
                    onClick={() => pickYear(y)}
                    className={`px-5 py-2.5 rounded-2xl border-2 font-black transition-all duration-200 hover:scale-105 ${
                      fyName === String(y)
                        ? 'border-brand-500 bg-brand-500/10 text-brand-700 dark:text-brand-300 shadow-md shadow-brand-500/20'
                        : 'border-slate-200 dark:border-slate-700 text-slate-500'
                    }`}
                  >
                    {y}
                    {y === thisYear && <span className="block text-[9px] font-bold text-emerald-500">الحالية</span>}
                    {y < thisYear && <span className="block text-[9px] font-bold text-amber-500">سابقة</span>}
                    {y > thisYear && <span className="block text-[9px] font-bold text-sky-500">قادمة</span>}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-xl mx-auto">
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">اسم السنة</label>
                  <input value={fyName} onChange={(e) => setFyName(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">بداية السنة</label>
                  <input type="date" value={fyStart} onChange={(e) => setFyStart(e.target.value)} className={inputCls} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">نهاية السنة</label>
                  <input type="date" value={fyEnd} onChange={(e) => setFyEnd(e.target.value)} className={inputCls} />
                </div>
              </div>
              {fyErrors.length > 0 && (
                <div className="anim-pop mt-4 max-w-xl mx-auto space-y-1">
                  {fyErrors.map((e, i) => (
                    <div key={i} className="text-[12px] px-3 py-2 rounded-xl font-bold bg-rose-500/10 text-rose-600">{e}</div>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-400 mt-4 text-center">
                💡 السنة المالية قد لا تطابق الميلادية (مثلاً يوليو ← يونيو) — حرر التواريخ كما يناسبك.
              </p>
            </div>
          )}

          {/* الخطوة 4: بيانات المنشأة — الإلزامية بطلب المالك */}
          {step === 4 && (
            <div key="s4" className="anim-wizard-step">
              <h2 className="text-xl font-extrabold text-slate-800 dark:text-white mb-1 flex items-center gap-2">
                <Building2 size={20} className="text-brand-500" /> بيانات المنشأة والمالك
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">
                كل الحقول هنا إلزامية — البيانات الضريبية اختيارية وتُضاف لاحقاً من شاشة الفاتورة الإلكترونية
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl mx-auto">
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">اسم المنشأة / المحل *</label>
                  <input value={shopName} onChange={(e) => setShopName(e.target.value)} placeholder="مثال: أسواق البركة" className={inputCls} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">اسم المالك *</label>
                  <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="مثال: محمد عبده" className={inputCls} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">رقم الهاتف *</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={country ? country.phoneExample : "01012345678"} dir="ltr" className={`${inputCls} ${phone && !isValidPhone(phone) ? '!border-rose-400' : ''}`} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">البريد الإلكتروني *</label>
                  <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" dir="ltr" className={`${inputCls} ${email && !isValidEmail(email) ? '!border-rose-400' : ''}`} />
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">البلد (ثابت من الإعداد)</label>
                  <div className={`${inputCls} bg-slate-50 dark:bg-slate-800/50 cursor-not-allowed flex items-center gap-2 font-bold`}>
                    <span>{country?.flag}</span> {country?.nameAr} <span className="ms-auto text-amber-500">🔒</span>
                  </div>
                </div>
                <div>
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">المدينة *</label>
                  {cities.length > 0 ? (
                    <QuickSelect native value={city} onChange={(e) => setCity(e.target.value)} className={inputCls}>
                      <option value="">— اختر المدينة —</option>
                      {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                      <option value="__other__">أخرى…</option>
                    </QuickSelect>
                  ) : (
                    <input value={customCity} onChange={(e) => { setCustomCity(e.target.value); setCity('__other__') }} placeholder="اكتب المدينة" className={inputCls} />
                  )}
                  {city === '__other__' && cities.length > 0 && (
                    <input value={customCity} onChange={(e) => setCustomCity(e.target.value)} placeholder="اكتب اسم المدينة" className={`${inputCls} mt-2 anim-pop`} />
                  )}
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">الشارع / الحي *</label>
                  <input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="مثال: شارع الجمهورية — حي السلام" className={inputCls} />
                </div>
                {/* كلمة سر المالك — تُنشأ مع التسجيل (طلب المالك): اسمك هو معرف دخولك */}
                <div className="sm:col-span-2 p-4 rounded-2xl bg-brand-500/5 border border-brand-500/20 space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-black text-brand-700 dark:text-brand-300">
                    <KeyRound size={16} /> كلمة سر الدخول — تُنشأ الآن
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    اسمك أعلاه (أو هاتفك أو بريدك) هو معرف دخولك — وكلمة السر هذه ({PIN_MIN_LENGTH}-{PIN_MAX_LENGTH} خانة:
                    أرقام وحروف ورموز) تفتح بها التطبيق من أول لحظة. لو نسيتها يصلك رقم مؤقت على تليجرامك بعد ربط البوت.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">كلمة السر *</label>
                      <PinInput value={ownerPin} onChange={setOwnerPin} placeholder={`${PIN_MIN_LENGTH} خانات فأكثر`} />
                    </div>
                    <div>
                      <label className="block text-[12px] font-bold text-slate-600 dark:text-slate-300 mb-1.5">تأكيد كلمة السر *</label>
                      <PinInput value={ownerPin2} onChange={setOwnerPin2} placeholder="أعد كتابتها" />
                    </div>
                  </div>
                  {ownerPin.length > 0 && pinErrors.length > 0 && (
                    <p className="text-[11px] font-bold text-rose-500">{pinErrors.join(' — ')}</p>
                  )}
                  {ownerPin.length >= PIN_MIN_LENGTH && pinErrors.length === 0 && ownerPin2.length > 0 && ownerPin !== ownerPin2 && (
                    <p className="text-[11px] font-bold text-rose-500">كلمتا السر غير متطابقتين</p>
                  )}
                  {pinOk && <p className="text-[11px] font-bold text-emerald-600">✓ كلمة السر جاهزة — ستدخل بها فور إنهاء الإعداد</p>}
                </div>
              </div>
              <div className="max-w-xl mx-auto mt-4 space-y-3">
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-start gap-2.5">
                  <Crown size={18} className="text-amber-500 mt-0.5 shrink-0" />
                  <div className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                    <b>دور المالك محمي بنيوياً:</b> كل الصلاحيات بلا استثناء، ولا يستطيع أي مستخدم آخر تقليصها أو حذف الحساب أو تعطيله.
                  </div>
                </div>
                <div className="p-3 rounded-2xl bg-sky-500/5 border border-sky-500/15 text-[11px] font-bold text-sky-600 dark:text-sky-400">
                  🧾 البيانات الضريبية (رقم التسجيل…) اختيارية — لكن بدونها لا يمكن إصدار فاتورة إلكترونية إذا كانت ميزتها مفعّلة في رخصتك.
                </div>
                {country && activity && (
                  <div className="p-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/60 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                    <div>📍 البلد: <b>{country.flag} {country.nameAr}</b> — العملة: <b>{country.currency.name}</b> ({country.currency.decimals} كسور)</div>
                    <div>🧾 الضريبة: <b>{country.vatPercent > 0 ? `${country.vatPercent}٪ ${country.taxName}` : 'بدون'}</b></div>
                    <div>🏪 النشاط: <b>{activity.icon} {activity.nameAr}</b></div>
                    <div>📅 السنة المالية: <b>{fyName}</b> ({fyStart} ← {fyEnd})</div>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 5 && (
            <div key="s5" className="anim-wizard-step space-y-4">
              {storage ? (
                <>
                  <div className="rounded-2xl border-2 border-amber-400/50 bg-amber-500/[0.07] p-4 space-y-2">
                    <div className="flex items-center gap-1.5 text-[13px] font-black text-amber-700 dark:text-amber-400"><ShieldAlert size={16} /> قبل البدء — أين ستُحفظ بيانات محلّك؟</div>
                    <div className="text-[12.5px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-1.5">
                      <div>• الافتراضي هو قرص الويندوز <b>C</b> — <b>فرمتة الويندوز أو إعادة تثبيته تفقد كل بياناتك نهائياً</b>.</div>
                      <div>• يُنصح بشدة باختيار مكان على قرص آخر (مثل <b dir="ltr">D:\تحكم-بيانات</b>) أو فلاشة خارجية تبقى موصولة.</div>
                      <div>• النسخ الاحتياطية تُحفظ تلقائياً في <b>مكانين</b>: بجوار القاعدة نفسها + مجلد المستندات (<span dir="ltr">Tahakom-Backups</span>) — ويمكنك تغيير الثاني لاحقاً.</div>
                      <div>• <b>ضياع القاعدة أو النسخ الاحتياطية مسؤوليتك الكاملة</b> — احرص دائماً على نسخة خارج الجهاز.</div>
                    </div>
                  </div>
                  <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-4">
                    <div className="text-[12px] text-slate-400 mb-1">مكان القاعدة الآن</div>
                    <div dir="ltr" className="text-[12px] font-bold text-slate-700 dark:text-slate-200">{chosenDbPath ?? 'تعذّر عرض المسار الحالي؛ تحقّق منه من النسخ الاحتياطي بعد الدخول'}</div>
                  </div>
                  <button
                    disabled={movingDb || regBusy}
                    onClick={async () => {
                      setMovingDb(true)
                      try {
                        const result = await storage.chooseDbLocation()
                        if (result.ok && result.newPath) { setChosenDbPath(result.newPath); return }
                        if (result.error) setRegError(`تعذّر تغيير مكان القاعدة: ${result.error}`)
                      } catch (error) { setRegError(`تعذّر تغيير مكان القاعدة: ${error instanceof Error ? error.message : String(error)}`) }
                      setMovingDb(false)
                    }}
                    className="w-full flex items-center justify-center gap-2 px-5 py-3 rounded-2xl border-2 border-sky-400/60 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-bold text-[13px] hover:bg-sky-500/20 transition-colors"
                  >
                    <FolderOpen size={16} /> اختر مكاناً آخر لقاعدة البيانات (يُعاد تشغيل التطبيق)
                  </button>
                  <div className="text-[11px] text-slate-400 leading-relaxed">اختر مجلداً لا يحتوي قاعدة shopsys.db أو ملفاتها المرافقة؛ لا تُستبدل قاعدة موجودة. يمكنك أيضاً المتابعة بالمكان الافتراضي وتغييره لاحقاً من «النسخ الاحتياطي».</div>
                </>
              ) : (
                <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 p-4 text-[12.5px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-2">
                  <div className="flex items-center gap-1.5 font-bold"><HardDrive size={15} /> بياناتك في نسخة المتصفح تُحفظ داخل هذا المتصفح على هذا الجهاز</div>
                  <div>• مسح بيانات المتصفح أو إعادة تثبيت الويندوز <b>يفقد كل البيانات</b> — استخدم «نسخة احتياطية» باستمرار واحفظها خارج الجهاز.</div>
                  <div>• <b>ضياع النسخ الاحتياطية مسؤوليتك الكاملة</b>.</div>
                </div>
              )}

            </div>
          )}

          {regError && (
            <div role="alert" className="mt-4 rounded-2xl border border-rose-300 bg-rose-50 dark:bg-rose-950/40 p-4 text-[12.5px] font-bold text-rose-700 dark:text-rose-300">
              {regError}
            </div>
          )}

          {/* أزرار التنقل */}
          <div className="flex items-center justify-between mt-6 pt-5 border-t border-slate-100 dark:border-slate-800">
            <button
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              className={`px-5 py-2.5 rounded-xl text-sm font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-all duration-200 ${step === 1 ? 'invisible' : ''}`}
            >
              رجوع
            </button>
            <button
              disabled={!canNext || regBusy || movingDb}
              onClick={() => (step === 5 ? void finish() : setStep((s) => s + 1))}
              className="group flex items-center gap-2 px-7 py-2.5 rounded-xl text-sm font-bold text-white bg-gradient-to-l from-brand-600 to-fuchsia-600 shadow-lg shadow-brand-500/30 transition-all duration-200 hover:scale-105 hover:shadow-xl active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
            >
              {step === 5 ? (regBusy ? '… جارٍ تسجيل الجهاز' : '🚀 ابدأ العمل') : 'التالي'}
              {step < 5 && <ChevronLeft size={16} className="transition-transform duration-200 group-hover:-translate-x-1" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
