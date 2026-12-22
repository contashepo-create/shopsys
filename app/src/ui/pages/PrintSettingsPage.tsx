import { previewWarehouseReceipt } from '../print/previewWarehouseReceipt.ts'
import { QuickSelect } from '../components/KeyboardPickers.tsx'
/**
 * إعدادات الطباعة (المرحلة 5) — تحكم كامل في الفاتورة:
 * القالب الافتراضي، أنماط A4 الأربعة (منقولة من logistics-web)، اللون الرئيسي،
 * شعار المحل، العلامة المائية، وإظهار/إخفاء كل عنصر — مع معاينة حية «حقيقية»
 * (iframe يعرض نفس HTML الذي سيُطبع حرفياً، فلا مفاجآت على الورق).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Printer, FileText, ImagePlus, Trash2, Stamp, Eye, Palette, ClipboardList, PackageCheck } from 'lucide-react'
import { renderReportShell } from '../../core/reportPrint.ts'
import { WAREHOUSE_RECEIPT_LABELS, type WarehouseReceiptSettings } from '../../core/warehouseReceipt.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import {
  buildReceiptModel, A4_STYLES, headerLineItemsOf, visibleHeaderLines, thermalPrintSnapshot, resolveThermalPrintSettings,
  IDENTITY_HEADER_KEYS, IDENTITY_HEADER_LABELS, DEFAULT_IDENTITY_HEADER_VISIBILITY, CUSTOMER_FIELD_KEYS, CUSTOMER_FIELD_LABELS, DEFAULT_CUSTOMER_FIELD_VISIBILITY,
  type PaperWidth, type InvoiceTemplate, type ReceiptSettings, type HeaderLineItem, type IdentityHeaderVisibility, type CustomerFieldVisibility,
} from '../../core/receipt.ts'
import { renderReceiptHtml, printHtml, listSystemPrinters } from '../print/printReceipt.ts'
import { PRINT_ROUTES } from '../../core/printers.ts'
import { renderInvoiceA4Html } from '../print/printInvoiceA4.ts'
import { useTaxBarcodeStamp } from '../hooks/useTaxBarcodeStamp.ts'
import { computeTotals } from '../../core/pos.ts'
import { Btn, Field, inputCls, useToast } from '../components/ui.tsx'
import { PrintBackgroundEditor, PrintBackgroundHeading } from '../components/PrintBackgroundEditor.tsx'
import { localIsoTimestamp, todayLocalIso } from '../../core/time.ts'

/** فاتورة تجريبية للمعاينة والطباعة الاختبارية */
const SAMPLE_LINES = [
  { itemId: 1, nameAr: 'لبن كامل الدسم 1ل', qty: 2, unitPriceMinor: 3500, unitCostMinor: 2800, discountPercent: 0, soldByWeight: false },
  { itemId: 2, nameAr: 'جبنة رومي قديمة', qty: 0.75, unitPriceMinor: 26000, unitCostMinor: 21000, discountPercent: 5, soldByWeight: true },
  { itemId: 3, nameAr: 'مكرونة 400جم', qty: 3, unitPriceMinor: 1250, unitCostMinor: 950, discountPercent: 0, soldByWeight: false },
]

/** مفاتيح الإظهار/الإخفاء مع أسمائها ونطاقها */
const VISIBILITY_KEYS: { key: keyof ReceiptSettings; label: string; scope: 'الكل' | 'A4' | 'حراري' }[] = [
  { key: 'showLogo', label: 'شعار المحل', scope: 'الكل' },
  { key: 'showCompanyName', label: 'اسم المنشأة', scope: 'الكل' },
  { key: 'showHeaderLines', label: 'سطور الترويسة (عنوان/هاتف…)', scope: 'الكل' },
  { key: 'showCustomerDetails', label: 'بيانات العميل التفصيلية تحت اسمه (جوال/عنوان/رقم ضريبي…)', scope: 'الكل' },
  { key: 'showShopPhone', label: 'هاتف المنشأة في الترويسة', scope: 'الكل' },
  { key: 'showDate', label: 'تاريخ الفاتورة', scope: 'الكل' },
  { key: 'showCustomer', label: 'اسم العميل', scope: 'الكل' },
  { key: 'showPayment', label: 'طريقة الدفع', scope: 'الكل' },
  { key: 'showItemCounts', label: 'عدد الأصناف والقطع', scope: 'الكل' },
  { key: 'showDiscount', label: 'الخصومات', scope: 'الكل' },
  { key: 'showTaxSummary', label: 'ملخص الضريبة', scope: 'الكل' },
  { key: 'showOperator', label: 'اسم القائم بالطباعة (الكاشير/المالك)', scope: 'الكل' },
  { key: 'showWords', label: 'المبلغ كتابةً (تفقيط)', scope: 'A4' },
  { key: 'showSignatures', label: 'خانتا التوقيع', scope: 'A4' },
  { key: 'showFooter', label: 'نص التذييل', scope: 'الكل' },
]

/** يقرأ صورة الشعار ويصغّرها إلى 256px كحد أقصى ثم يعيدها Data URL */
function readLogoFile(file: File, onDone: (dataUrl: string) => void, onError: () => void) {
  const reader = new FileReader()
  reader.onerror = onError
  reader.onload = () => {
    const img = new Image()
    img.onerror = onError
    img.onload = () => {
      const max = 256
      const scale = Math.min(1, max / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) return onError()
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      onDone(canvas.toDataURL('image/png'))
    }
    img.src = String(reader.result)
  }
  reader.readAsDataURL(file)
}

export function PrintSettingsPage() {
  const { setup, receipt, autoPrintAfterSale, updateReceipt, setAutoPrint, reportPrint, baseReportPrint, updateReportPrint, warehouseReceipt, updateWarehouseReceipt, resetWarehouseReceipt, printerProfiles, setPrinterProfile, activeBranchContext, branchBusinessProfiles } = useAppStore()
  const thermalReceipt = resolveThermalPrintSettings(receipt)
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const cur = useMemo(
    () => (setup.countryCode && getCountry(setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' },
    [setup.countryCode],
  )

  /* المعاينة تعرض الرمز الضريبي أيضاً إن كان مفعلاً — وإلا ظنّ المالك أن
     الإعدادات تلغيه لأن المعاينة (وهي مرآة الطباعة) تخرج بلا رمز. */
  const stampTax = useTaxBarcodeStamp()
  const sampleModel = useMemo(() => {
    const totals = computeTotals(SAMPLE_LINES, 0, setup.vatPercent, setup.taxInclusive)
    const model = buildReceiptModel({
      invoiceNumber: 'S-0001',
      dateIso: localIsoTimestamp(),
      lines: SAMPLE_LINES,
      totals,
      payment: 'cash',
      customerName: null,
      taxPercent: setup.vatPercent,
      taxInclusive: setup.taxInclusive,
      settings: receipt,
    })
    stampTax(model, { dateIso: localIsoTimestamp() })
    return model
  }, [receipt, setup.vatPercent, setup.taxInclusive, stampTax])

  // نفس HTML الذي سيخرج للطابعة — المعاينة صادقة 100٪
  const thermalHtml = useMemo(() => renderReceiptHtml(sampleModel, cur, receipt), [sampleModel, cur, receipt])
  const a4Html = useMemo(() => renderInvoiceA4Html(sampleModel, cur, receipt), [sampleModel, cur, receipt])
  const a5Html = useMemo(() => renderInvoiceA4Html(sampleModel, cur, receipt, 'a5'), [sampleModel, cur, receipt])

  const testPrint = () => {
    printHtml(thermalHtml)
    toast.show('أُرسل إيصال حراري تجريبي للطباعة 🖨️')
  }
  const testPrintA4 = () => {
    printHtml(a4Html)
    toast.show('أُرسلت فاتورة A4 تجريبية للطباعة 📄')
  }
  const testPrintA5 = () => {
    printHtml(a5Html)
    toast.show('أُرسلت فاتورة A5 تجريبية للطباعة 📃')
  }

  const pickLogo = (file: File | undefined) => {
    if (!file) return
    if (file.size > 2 * 1024 * 1024) return toast.show('حجم الشعار كبير — الحد 2 ميجابايت', 'error')
    readLogoFile(
      file,
      (dataUrl) => {
        updateReceipt({ logoDataUrl: dataUrl, showLogo: true })
        toast.show('تم حفظ الشعار وسيظهر على الفواتير ✅')
      },
      () => toast.show('تعذّرت قراءة ملف الصورة', 'error'),
    )
  }

  // محرر بنود الترويسة (طلب المالك 2026-12-06): السطور الحرة كما أدخلها المستخدم مع حالة
  // كل سطر — حتى لو كان الفرع غير مكتمل الهوية وتُحجب مؤقتاً من المخرجات (قرار الاسم فقط).
  // الإعدادات الفعلية تحمل headerLineItems = السطور الحرة وحدها بلا سطور الهوية المولّدة.
  const headerItems = useMemo(() => headerLineItemsOf(receipt), [receipt])
  // سجل كامل (الافتراضي ظاهر) حتى تكتب التعديلات كل المفاتيح صراحةً
  const identityVisibility: IdentityHeaderVisibility = { ...DEFAULT_IDENTITY_HEADER_VISIBILITY, ...receipt.identityLineVisibility }
  const customerVisibility: CustomerFieldVisibility = { ...DEFAULT_CUSTOMER_FIELD_VISIBILITY, ...receipt.customerFieldVisibility }
  const setHeaderItems = (items: HeaderLineItem[]) => updateReceipt({ headerLineItems: items, headerLines: visibleHeaderLines(items) })
  const displayedLogoDataUrl = activeBranchContext && !activeBranchContext.isMain
    ? branchBusinessProfiles[activeBranchContext.id]?.receipt?.logoDataUrl ?? ''
    : receipt.logoDataUrl
  // التقرير الفعلي يضيف بيانات المنشأة المهيكلة إلى headerLine للعرض؛ محرر
  // الإعدادات يعرض القيمة المحفوظة وحدها كي لا يعيد حفظ السطر القانوني مولّداً.
  const reportHeaderLineValue = activeBranchContext && !activeBranchContext.isMain
    ? branchBusinessProfiles[activeBranchContext.id]?.reportPrint?.headerLine ?? ''
    : baseReportPrint.headerLine

  /* §102 (تعدد الطابعات): قائمة طابعات النظام — متاحة في نسخة EXE فقط
     (جسر shopsysPrinters/Electron)؛ في المتصفح تبقى فارغة ونشرح السبب. */
  const [systemPrinters, setSystemPrinters] = useState<string[] | null>(null)
  const [printersLoading, setPrintersLoading] = useState(false)
  useEffect(() => { if (systemPrinters == null) listSystemPrinters().then(setSystemPrinters) }, [systemPrinters])
  const refreshPrinters = async () => {
    setPrintersLoading(true)
    setSystemPrinters(await listSystemPrinters())
    setPrintersLoading(false)
  }

  const toggleCls =
    'flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-brand-400/50 transition-colors'

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
      {activeBranchContext && !activeBranchContext.isMain && (
        <div className="xl:col-span-2 rounded-xl border border-brand-500/25 bg-brand-500/5 px-4 py-2.5 text-[12px] font-bold text-slate-700 dark:text-slate-200" data-branch-print-scope>
          تُحرَّر الآن تصميمات الفواتير والتقارير الخاصة بـ«{setup.shopName || activeBranchContext.nameAr}» فقط — الشعار والترويسات والتذييلات والعلامات المائية لا تؤثر في أي منشأة أخرى.
        </div>
      )}
      {/* ─── عمود الإعدادات ─── */}
      <div className="anim-up space-y-4">
        {/* إذن استلام المستودع — مطبوعة كميات فقط، تُفتح أيضاً من داخل الفاتورة (طلب المالك) */}
        <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <PackageCheck size={17} className="text-emerald-500" /> إذن استلام المستودع (كميات فقط)
          </div>
          <p className="text-[11px] text-slate-400 -mt-2">مطبوعة أمين المخزن: أصناف وكميات بلا أي سعر أو قيمة. الزر نفسه موجود داخل الفاتورة.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(Object.keys(WAREHOUSE_RECEIPT_LABELS) as (keyof typeof WAREHOUSE_RECEIPT_LABELS)[]).map((key) => (
              <label key={key} className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 cursor-pointer">
                <span className="text-[12px] font-bold text-slate-600 dark:text-slate-300">{WAREHOUSE_RECEIPT_LABELS[key]}</span>
                <input type="checkbox" checked={warehouseReceipt[key]} onChange={(e) => updateWarehouseReceipt({ [key]: e.target.checked } as Partial<WarehouseReceiptSettings>)} className="w-4 h-4 accent-emerald-600" />
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Field label="الورق">
              <QuickSelect value={warehouseReceipt.paper} onChange={(e) => updateWarehouseReceipt({ paper: e.target.value as WarehouseReceiptSettings['paper'] })} className={inputCls}>
                <option value="a4">A4</option><option value="a5">A5</option>
              </QuickSelect>
            </Field>
            <Field label="عدد النسخ">
              <QuickSelect value={warehouseReceipt.copies} onChange={(e) => updateWarehouseReceipt({ copies: Number(e.target.value) as WarehouseReceiptSettings['copies'] })} className={inputCls}>
                <option value={1}>نسخة</option><option value={2}>نسختان</option><option value={3}>ثلاث نسخ</option>
              </QuickSelect>
            </Field>
            <Field label="ترتيب البنود">
              <QuickSelect value={warehouseReceipt.sort} onChange={(e) => updateWarehouseReceipt({ sort: e.target.value as WarehouseReceiptSettings['sort'] })} className={inputCls}>
                <option value="entry">كما أُدخلت</option><option value="name">حسب الاسم</option><option value="qty">حسب الكمية</option>
              </QuickSelect>
            </Field>
            <Field label="تجميع حسب المخزن">
              <QuickSelect value={warehouseReceipt.groupByWarehouse ? '1' : '0'} onChange={(e) => updateWarehouseReceipt({ groupByWarehouse: e.target.value === '1' })} className={inputCls}>
                <option value="0">بلا تجميع</option><option value="1">مجمَّع</option>
              </QuickSelect>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn variant="ghost" onClick={() => previewWarehouseReceipt({
              title: 'إذن استلام من المستودع', docNumber: 'نموذج', dateLabel: todayLocalIso(),
              partyLabel: 'جهة تجريبية', branchLabel: activeBranchContext?.nameAr || setup.shopName || 'المنشأة', companyName: setup.shopName || 'المنشأة',
              userLabel: setup.ownerName || 'المالك',
              lines: [
                { nameAr: 'صنف تجريبي أول', qty: 10, unit: 'قطعة', code: 'A-001', barcode: '6221000000017', warehouseAr: 'المخزن الرئيسي', location: 'ممر 1 — رف 3' },
                { nameAr: 'صنف تجريبي ثانٍ', qty: 2.5, unit: 'كرتونة', code: 'A-002', warehouseAr: 'المخزن الرئيسي' },
              ],
            })}><Eye size={14} /> معاينة الإذن</Btn>
            <Btn variant="ghost" onClick={() => { resetWarehouseReceipt(); toast.show('أُعيدت إعدادات إذن الاستلام للوضع الافتراضي ✓') }}><Trash2 size={14} /> إعادة الافتراضي</Btn>
          </div>
        </div>

        {/* إعدادات طباعة التقارير — معممة على كل مطبوعات النظام (طلب المالك) */}
        <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <ClipboardList size={17} className="text-violet-500" /> طباعة التقارير (كل الأقسام)
          </div>
          <p className="text-[11px] text-slate-400 -mt-2">تسري على كل مطبوعات التقارير: المالية، اليومية، كشوف الحساب، تقارير الأقسام — لا الفواتير فقط</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Field label="الورق">
              <QuickSelect value={reportPrint.paper} onChange={(e) => updateReportPrint({ paper: e.target.value as 'A4' })} className={inputCls}>
                <option value="A4">A4</option><option value="A5">A5</option><option value="letter">Letter</option>
              </QuickSelect>
            </Field>
            <Field label="الاتجاه">
              <QuickSelect value={reportPrint.orientation} onChange={(e) => updateReportPrint({ orientation: e.target.value as 'portrait' })} className={inputCls}>
                <option value="portrait">طولي</option><option value="landscape">عرضي</option>
              </QuickSelect>
            </Field>
            <Field label="حجم الخط (نقطة)">
              <input type="number" inputMode="decimal" step="any" min={9} max={14} value={reportPrint.baseFontPt}
                onChange={(e) => updateReportPrint({ baseFontPt: Math.min(14, Math.max(9, Number(e.target.value) || 12)) })} className={inputCls} dir="ltr" />
            </Field>
            <Field label="لون العناوين">
              <input type="color" value={reportPrint.accentColor} onChange={(e) => updateReportPrint({ accentColor: e.target.value })} className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent" />
            </Field>
            <Field label="سطر ترويسة إضافي">
              <input value={reportHeaderLineValue} onChange={(e) => updateReportPrint({ headerLine: e.target.value })} className={inputCls} placeholder="عنوان — هاتف — سجل تجاري" />
            </Field>
            <Field label="نص التذييل">
              <input value={reportPrint.footerText} onChange={(e) => updateReportPrint({ footerText: e.target.value })} className={inputCls} placeholder="اختياري" />
            </Field>
            {/* خيارات الشعار والقالب الأوسع (طلب المالك) */}
            <Field label="نمط الترويسة">
              <QuickSelect value={reportPrint.headerStyle ?? 'band'} onChange={(e) => updateReportPrint({ headerStyle: e.target.value as 'band' })} className={inputCls}>
                <option value="band">شريط ملون متدرج (الأجمل)</option>
                <option value="line">خط سفلي كلاسيكي</option>
              </QuickSelect>
            </Field>
            <Field label={`ارتفاع الشعار: ${reportPrint.logoHeightMm ?? 18} مم`}>
              <input type="range" min={10} max={40} step={2} value={reportPrint.logoHeightMm ?? 18} onChange={(e) => updateReportPrint({ logoHeightMm: Number(e.target.value) })} className="w-full accent-violet-600" />
            </Field>
            <Field label="موضع الشعار">
              <QuickSelect value={reportPrint.logoPosition ?? 'end'} onChange={(e) => updateReportPrint({ logoPosition: e.target.value as 'end' })} className={inputCls}>
                <option value="end">يسار الترويسة</option>
                <option value="start">يمين الترويسة</option>
                <option value="center">في المنتصف</option>
              </QuickSelect>
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {([
              ['showCompanyName', 'اسم المنشأة في الترويسة'],
              ['showLogo', 'شعار المنشأة'],
              ['showPrintedAt', 'تاريخ ووقت الطباعة'],
              ['showPrintedBy', 'اسم المستخدم الطابع'],
              ['showSignatures', 'خانات توقيع رسمية (إعداد/مراجعة/اعتماد)'],
              ['zebra', 'تظليل الصفوف بالتناوب (قراءة أسهل)'],
            ] as const).map(([k, label]) => (
              <label key={k} className={toggleCls}>
                <span className="text-[12px] font-bold text-slate-600 dark:text-slate-300">{label}</span>
                <input type="checkbox" checked={reportPrint[k]} onChange={(e) => updateReportPrint({ [k]: e.target.checked })} className="accent-violet-600 w-4 h-4" />
              </label>
            ))}
          </div>
          {/* علامة مائية مستقلة للتقارير — منفصلة عن علامة الفاتورة (طلب المالك) */}
          <div className="rounded-xl border border-dashed border-violet-300 dark:border-violet-800 p-3 space-y-3">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-[12px] font-bold text-slate-600 dark:text-slate-300">💧 علامة مائية على التقارير (مستقلة عن الفاتورة)</span>
              <input type="checkbox" checked={reportPrint.watermarkEnabled ?? false} onChange={(e) => updateReportPrint({ watermarkEnabled: e.target.checked })} className="w-4 h-4 accent-violet-600" />
            </label>
            {reportPrint.watermarkEnabled && (
              <>
                <input value={reportPrint.watermarkText ?? ''} onChange={(e) => updateReportPrint({ watermarkText: e.target.value })} className={inputCls} placeholder="سري — نسخة داخلية — مسودة…" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <Field label={`الميل: ${reportPrint.watermarkRotation ?? -30}°`}>
                    <input type="range" min={-90} max={90} step={5} value={reportPrint.watermarkRotation ?? -30} onChange={(e) => updateReportPrint({ watermarkRotation: Number(e.target.value) })} className="w-full accent-violet-600" />
                  </Field>
                  <Field label={`الحجم: ${reportPrint.watermarkSizePt ?? 72}pt`}>
                    <input type="range" min={24} max={140} step={4} value={reportPrint.watermarkSizePt ?? 72} onChange={(e) => updateReportPrint({ watermarkSizePt: Number(e.target.value) })} className="w-full accent-violet-600" />
                  </Field>
                  <Field label={`الشفافية: ${reportPrint.watermarkOpacity ?? 8}٪`}>
                    <input type="range" min={3} max={30} step={1} value={reportPrint.watermarkOpacity ?? 8} onChange={(e) => updateReportPrint({ watermarkOpacity: Number(e.target.value) })} className="w-full accent-violet-600" />
                  </Field>
                  <Field label="اللون">
                    <input type="color" value={reportPrint.watermarkColor ?? '#64748b'} onChange={(e) => updateReportPrint({ watermarkColor: e.target.value })} className="w-full h-9 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent" />
                  </Field>
                </div>
              </>
            )}
          </div>
          <Btn variant="soft" onClick={() => {
            printHtml(renderReportShell({
              title: 'تقرير تجريبي', subtitle: `${setup.shopName || 'المنشأة'} — معاينة إعدادات طباعة التقارير`,
              companyName: setup.shopName || 'المنشأة', logoDataUrl: receipt.logoDataUrl, settings: reportPrint,
              bodyHtml: '<table><thead><tr><th>البند</th><th>القيمة</th></tr></thead><tbody><tr><td>سطر تجريبي أول</td><td class="num">1,000.00</td></tr><tr><td>سطر تجريبي ثانٍ</td><td class="num">2,500.00</td></tr></tbody><tfoot><tr><td>الإجمالي</td><td class="num">3,500.00</td></tr></tfoot></table>',
            }))
            toast.show('أُرسل تقرير تجريبي للطباعة 📄')
          }}><Printer size={14} /> طباعة تقرير تجريبي</Btn>
        </div>

        {/* القالب والنمط */}
        <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <Printer size={17} className="text-slate-500" /> القالب والنمط
          </div>

          <Field label="القالب الافتراضي بعد البيع" hint="ما يُطبع من الكاشير — القالبان متاحان دائماً من فواتير المبيعات">
            <div className="grid grid-cols-3 gap-2">
              {([
                { id: 'thermal', label: '🖨️ إيصال حراري', sub: 'سريع لورق الرول' },
                { id: 'a4', label: '📄 فاتورة A4', sub: 'احترافية للشركات' },
                { id: 'a5', label: '📃 فاتورة A5', sub: 'نصف ورقة اقتصادية' },
              ] as { id: InvoiceTemplate; label: string; sub: string }[]).map((t) => (
                <button
                  key={t.id}
                  onClick={() => updateReceipt({ defaultTemplate: t.id })}
                  className={`p-3 rounded-xl border-2 font-bold text-sm transition-all ${receipt.defaultTemplate === t.id ? 'border-brand-500/60 bg-brand-500/10 text-brand-700 dark:text-brand-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}
                >
                  {t.label}
                  <div className="text-[10px] font-normal opacity-70 mt-0.5">{t.sub}</div>
                </button>
              ))}
            </div>
          </Field>

          <Field label="نمط فاتورة A4" hint="عشرة تصاميم مختلفة — جرّبها وشاهد المعاينة تتغير فوراً">
            <div className="grid grid-cols-2 gap-2">
              {A4_STYLES.map((st) => (
                <button
                  key={st.id}
                  onClick={() => updateReceipt({ a4Style: st.id })}
                  className={`p-3 rounded-xl border-2 text-right transition-all ${receipt.a4Style === st.id ? 'border-brand-500/60 bg-brand-500/10' : 'border-slate-200 dark:border-slate-700'}`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full shrink-0" style={{ background: st.accent }} />
                    <span className={`font-bold text-sm ${receipt.a4Style === st.id ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500'}`}>{st.nameAr}</span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">{st.desc}</div>
                </button>
              ))}
            </div>
          </Field>

          <Field label="اللون الرئيسي للفاتورة">
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={receipt.accentColor}
                onChange={(e) => updateReceipt({ accentColor: e.target.value })}
                className="w-12 h-10 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer bg-transparent"
              />
              <div className="flex gap-1.5">
                {['#6366f1', '#2563eb', '#0d9488', '#7c3aed', '#e11d48', '#b45309', '#1e293b'].map((c) => (
                  <button
                    key={c}
                    onClick={() => updateReceipt({ accentColor: c })}
                    className={`w-7 h-7 rounded-full transition-transform hover:scale-110 ${receipt.accentColor === c ? 'ring-2 ring-offset-2 ring-brand-500 dark:ring-offset-card-dark' : ''}`}
                    style={{ background: c }}
                    title={c}
                  />
                ))}
              </div>
              <Palette size={15} className="text-slate-400 ms-auto" />
            </div>
          </Field>

          <Field label="مقاس ورق الطابعة الحرارية">
            <div className="grid grid-cols-2 gap-2">
              {(['80', '58'] as PaperWidth[]).map((p) => (
                <button
                  key={p}
                  onClick={() => updateReceipt({ thermalPrint: { ...thermalPrintSnapshot(receipt), paperWidth: p } })}
                  className={`p-3 rounded-xl border-2 font-bold text-sm transition-all ${thermalReceipt.paperWidth === p ? 'border-brand-500/60 bg-brand-500/10 text-brand-700 dark:text-brand-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}
                >
                  {p} مم {p === '80' ? '(الأشهر)' : '(صغير)'}
                </button>
              ))}
            </div>
          </Field>
        </div>

        {/* الهوية: شعار + بيانات + علامة مائية */}
        <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <Stamp size={17} className="text-slate-500" /> هوية المحل على الفاتورة
          </div>

          <Field label="شعار المحل / الشركة" hint="يظهر أعلى الفاتورة الحرارية وA4 — يُحفظ داخل النظام">
            <div className="flex items-center gap-3">
              {displayedLogoDataUrl ? (
                <img src={displayedLogoDataUrl} alt="الشعار" className="w-16 h-16 object-contain rounded-xl border border-slate-200 dark:border-slate-700 bg-white p-1" />
              ) : (
                <div className="w-16 h-16 rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-300">
                  <ImagePlus size={22} />
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <Btn variant="ghost" className="border border-slate-200 dark:border-slate-700" onClick={() => fileRef.current?.click()}>
                  <ImagePlus size={14} /> {displayedLogoDataUrl ? 'تغيير الشعار' : 'رفع شعار'}
                </Btn>
                {displayedLogoDataUrl && (
                  <button onClick={() => updateReceipt({ logoDataUrl: '' })} className="text-[11px] text-rose-500 hover:text-rose-600 font-bold flex items-center gap-1">
                    <Trash2 size={11} /> إزالة الشعار
                  </button>
                )}
              </div>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { pickLogo(e.target.files?.[0]); e.target.value = '' }} />
            </div>
          </Field>

          {/* تحكم كامل بالشعار على فاتورة A4 (طلب المالك): الموضع + الحجم + الشفافية */}
          {displayedLogoDataUrl && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-[11.5px] font-bold text-slate-500">تحكم الشعار على فاتورة A4</div>
              <Field label="موضع الشعار">
                <div className="grid grid-cols-3 gap-2">
                  {([['side', '⬅️ بجانب الاسم'], ['above', '⬆️ فوق الاسم'], ['center', '🎯 منتصف الرأس']] as const).map(([val, label]) => (
                    <button
                      key={val}
                      onClick={() => updateReceipt({ logoPosition: val })}
                      className={`px-2 py-2 rounded-xl text-[12px] font-bold border-2 transition-all ${
                        (receipt.logoPosition || 'side') === val ? 'border-brand-500/60 bg-brand-500/10 text-brand-700 dark:text-brand-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={`الحجم: ${receipt.logoSizeMm || 22} مم`}>
                  <input type="range" min={10} max={60} value={receipt.logoSizeMm || 22} onChange={(e) => updateReceipt({ logoSizeMm: Number(e.target.value) })} className="w-full accent-brand-600" />
                </Field>
                <Field label={`الشفافية: ${receipt.logoOpacity || 100}٪`}>
                  <input type="range" min={10} max={100} value={receipt.logoOpacity || 100} onChange={(e) => updateReceipt({ logoOpacity: Number(e.target.value) })} className="w-full accent-brand-600" />
                </Field>
              </div>
            </div>
          )}

          <Field label="اسم المحل على الفاتورة">
            <input value={receipt.shopName} onChange={(e) => updateReceipt({ shopName: e.target.value })} className={inputCls} />
          </Field>

          <Field label="سطور الترويسة الحرة — سطر لكل معلومة، مع إظهار/إخفاء كل سطر" hint="عنوان المحل، الهاتف، الرقم الضريبي… كل سطر له مفتاح مستقل يُطبَّق على كل القوالب">
            <div className="space-y-1.5" data-header-line-editor>
              {headerItems.map((item, index) => (
                <div key={index} className="flex items-center gap-2" data-header-line-row>
                  <input
                    value={item.text}
                    aria-label={`سطر الترويسة ${index + 1}`}
                    onChange={(e) => setHeaderItems(headerItems.map((x, i) => (i === index ? { ...x, text: e.target.value } : x)))}
                    className={inputCls}
                    placeholder={index === 0 ? 'شارع الجيش — المنصورة' : 'ت: 0501234567'}
                  />
                  <label className="flex items-center gap-1 text-[11px] font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap" title="إظهار هذا السطر في الترويسة">
                    <input
                      type="checkbox"
                      data-header-line-visible={index}
                      checked={item.visible}
                      onChange={(e) => setHeaderItems(headerItems.map((x, i) => (i === index ? { ...x, visible: e.target.checked } : x)))}
                      className="w-4 h-4 accent-brand-600"
                    />
                    ظاهر
                  </label>
                  <button
                    type="button"
                    aria-label={`حذف سطر الترويسة ${index + 1}`}
                    data-header-line-remove={index}
                    onClick={() => setHeaderItems(headerItems.filter((_, i) => i !== index))}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/30"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <Btn
                type="button"
                variant="soft"
                data-header-line-add
                onClick={() => setHeaderItems([...headerItems, { text: '', visible: true }])}
              >
                + إضافة سطر
              </Btn>
            </div>
          </Field>

          <Field label="نص التذييل">
            <input value={receipt.footerText} onChange={(e) => updateReceipt({ footerText: e.target.value })} className={inputCls} />
          </Field>

          <label className={toggleCls}>
            <div>
              <div className="text-sm font-bold text-slate-700 dark:text-slate-200">علامة مائية على فاتورة A4</div>
              <div className="text-[11px] text-slate-400">نص شفاف مائل خلف محتوى الفاتورة</div>
            </div>
            <input type="checkbox" checked={receipt.watermarkEnabled} onChange={(e) => updateReceipt({ watermarkEnabled: e.target.checked })} className="w-4 h-4 accent-brand-600" />
          </label>
          {receipt.watermarkEnabled && (
            <div className="space-y-3">
              <input
                value={receipt.watermarkText}
                onChange={(e) => updateReceipt({ watermarkText: e.target.value })}
                className={inputCls}
                placeholder="مثال: اسم المحل، أصل، مدفوعة…"
                maxLength={40}
              />
              {/* تحكم كامل بالعلامة المائية (طلب المالك): الميل + الحجم + الشفافية + اللون
                  — أُصلحت أيضاً مشكلة اختفائها خلف جدول الأصناف */}
              <div className="grid grid-cols-2 gap-3">
                <Field label={`الميل: ${receipt.watermarkRotation ?? -30}°`} hint="سالب = مائل يميناً">
                  <input type="range" min={-90} max={90} step={5} value={receipt.watermarkRotation ?? -30} onChange={(e) => updateReceipt({ watermarkRotation: Number(e.target.value) })} className="w-full accent-brand-600" />
                </Field>
                <Field label={`حجم الخط: ${receipt.watermarkSizePt || 72}pt`}>
                  <input type="range" min={24} max={140} step={4} value={receipt.watermarkSizePt || 72} onChange={(e) => updateReceipt({ watermarkSizePt: Number(e.target.value) })} className="w-full accent-brand-600" />
                </Field>
                <Field label={`الشفافية: ${receipt.watermarkOpacity || 8}٪`} hint="فوق 30٪ تطغى على المحتوى">
                  <input type="range" min={3} max={30} value={receipt.watermarkOpacity || 8} onChange={(e) => updateReceipt({ watermarkOpacity: Number(e.target.value) })} className="w-full accent-brand-600" />
                </Field>
                <Field label="اللون">
                  <input type="color" value={receipt.watermarkColor || '#64748b'} onChange={(e) => updateReceipt({ watermarkColor: e.target.value })} className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer" />
                </Field>
              </div>
            </div>
          )}
        </div>

        {/* خلفية الطباعة (طلب المالك 2026-12-06): خلفية · ترويسة · تذييل لكل قسم — تُضاف مرة وتُعاد من المكتبة */}
        <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 space-y-4" data-print-background-section>
          <PrintBackgroundHeading sub="ثلاث طبقات مستقلة لكل قسم: خلفية الصفحة · الترويسة المصوَّرة (تحلّ بيانات المنشأة) · التذييل المصوَّر — والعلامة المائية أعلاه. تُحفظ الصورة مرة في المكتبة وتُعاد في الفواتير والتقارير والخطابات." />
          <div className="space-y-2">
            <div className="text-[12.5px] font-extrabold text-slate-700 dark:text-slate-200">الفواتير والمستندات الكبيرة (A4 · A5)</div>
            <PrintBackgroundEditor target="receipt" />
          </div>
          <div className="space-y-2 pt-2 border-t border-dashed border-slate-200 dark:border-slate-700"><div className="text-[12.5px] font-extrabold">الإيصال الحراري — ترويسة وتذييل مستقلان</div><PrintBackgroundEditor target="thermal" showLibrary={false} /></div>
          <div className="space-y-2 pt-2 border-t border-dashed border-slate-200 dark:border-slate-700">
            <div className="text-[12.5px] font-extrabold text-slate-700 dark:text-slate-200">التقارير وكشوف الحساب (كل الأقسام)</div>
            <PrintBackgroundEditor target="report" showLibrary={false} />
          </div>
        </div>

        {/* عناصر الفاتورة إظهار/إخفاء */}
        <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <Eye size={17} className="text-slate-500" /> عناصر الفاتورة — تحكم كامل
          </div>
          {/* بيانات المنشأة المولّدة من الإعدادات العامة: مفتاح مستقل لكل بند (طلب المالك 2026-12-06) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2" data-identity-visibility>
            <div className="text-[12.5px] font-extrabold text-slate-700 dark:text-slate-200">بنود بيانات المنشأة (من الإعدادات العامة) — إظهار/إخفاء كل بند</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {IDENTITY_HEADER_KEYS.map((key) => (
                <label key={key} className={toggleCls} data-identity-toggle={key}>
                  <span className="text-[12px] font-bold text-slate-700 dark:text-slate-200">{IDENTITY_HEADER_LABELS[key]}</span>
                  <input
                    type="checkbox"
                    checked={identityVisibility[key] !== false}
                    onChange={(e) => updateReceipt({ identityLineVisibility: { ...identityVisibility, [key]: e.target.checked } })}
                    className="w-4 h-4 accent-brand-600 shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>
          {/* بيانات العميل: مفتاح مستقل لكل بند — يُطبَّق على عرض السعر والمستندات الرسمية، وعلى الفاتورة عند تفعيل «بيانات العميل التفصيلية» */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2" data-customer-visibility>
            <div className="text-[12.5px] font-extrabold text-slate-700 dark:text-slate-200">بنود بيانات العميل — إظهار/إخفاء كل بند</div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {CUSTOMER_FIELD_KEYS.map((key) => (
                <label key={key} className={toggleCls} data-customer-toggle={key}>
                  <span className="text-[12px] font-bold text-slate-700 dark:text-slate-200">{CUSTOMER_FIELD_LABELS[key]}</span>
                  <input
                    type="checkbox"
                    checked={customerVisibility[key] !== false}
                    onChange={(e) => updateReceipt({ customerFieldVisibility: { ...customerVisibility, [key]: e.target.checked } })}
                    className="w-4 h-4 accent-brand-600 shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {VISIBILITY_KEYS.map(({ key, label, scope }) => (
              <label key={key} className={toggleCls}>
                <span className="text-[12.5px] font-bold text-slate-700 dark:text-slate-200">
                  {label}
                  {scope === 'A4' && <span className="text-[9px] font-normal text-violet-500 ms-1">A4 فقط</span>}
                  {scope === 'حراري' && <span className="text-[9px] font-normal text-teal-500 ms-1">الإيصال الحراري</span>}
                </span>
                <input
                  type="checkbox"
                  checked={key === 'showShopPhone' || key === 'showCompanyName' ? receipt[key] !== false : Boolean(receipt[key])}
                  onChange={(e) => updateReceipt({ [key]: e.target.checked } as Partial<ReceiptSettings>)}
                  className="w-4 h-4 accent-brand-600 shrink-0"
                />
              </label>
            ))}
          </div>

          <p className="text-[11px] text-slate-500">إخفاء الهاتف يشمل رقم هوية المنشأة وسطـور الهاتف المسمّاة في الترويسة. راجع أي أرقام أخرى مكتوبة يدوياً في الترويسة أو التذييل والشعار قبل الطباعة.</p>
          <label className={toggleCls}>
            <div>
              <div className="text-sm font-bold text-slate-700 dark:text-slate-200">طباعة تلقائية بعد كل بيع</div>
              <div className="text-[11px] text-slate-400">الفاتورة تخرج فور تأكيد الدفع في الكاشير بالقالب الافتراضي</div>
            </div>
            <input type="checkbox" checked={autoPrintAfterSale} onChange={(e) => setAutoPrint(e.target.checked)} className="w-4 h-4 accent-brand-600" />
          </label>

          <div className="grid grid-cols-3 gap-2 pt-1">
            <Btn onClick={testPrint}><Printer size={15} /> تجربة الحراري</Btn>
            <Btn onClick={testPrintA4} variant="ghost" className="border-2 border-brand-500/30"><FileText size={15} /> تجربة A4</Btn>
            <Btn onClick={testPrintA5} variant="ghost" className="border-2 border-teal-500/30"><FileText size={15} /> تجربة A5</Btn>
          </div>
        </div>

        {/* ─── §102: الطابعات والمسارات — نسخة لكل طابعة باسمها ─── */}
        <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <div className="font-black text-[14px] text-slate-800 dark:text-white flex items-center gap-2"><PackageCheck size={16} className="text-brand-500" /> الطابعات والمسارات</div>
              <div className="text-[11.5px] text-slate-400 mt-0.5">فاتورة واحدة تُطبع نسخاً متعددة — كل نسخة إلى طابعتها باسمها (عميل/مطبخ/محطة)</div>
            </div>
            <Btn variant="soft" onClick={refreshPrinters} disabled={printersLoading}>
              <Printer size={14} /> {printersLoading ? 'جارٍ الجلب…' : 'جلب طابعات النظام'}
            </Btn>
          </div>

          {systemPrinters != null && systemPrinters.length === 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-[11.5px] leading-relaxed text-amber-700 dark:text-amber-300">
              <b>متصفح الويب لا يرى طابعات جهازك</b> — قيد تقني في كل المتصفحات، لا نقص في التطبيق.
              أسماء الطابعات والتوجيه الصامت يعملان في <b>نسخة EXE لسطح المكتب</b>: تعرض قائمة طابعات
              ويندوز الحقيقية (شبكية كانت أم USB)، وتختار لكل مسار طابعته وتُطبع فور الإقفال بلا حوار.
              من الويب الآن: اترك الاسم فارغاً وستفتح نسخة الحوار لتختار الطابعة يدوياً.
            </div>
          )}

          <div className="space-y-3">
            {PRINT_ROUTES.map((meta) => {
              const profile = printerProfiles[meta.route]
              return (
                <div key={meta.route} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-xl">{meta.icon}</span>
                      <div>
                        <div className="font-bold text-[13px] text-slate-800 dark:text-white">{meta.nameAr}</div>
                        <div className="text-[11px] text-slate-400">{meta.descAr}</div>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer select-none bg-slate-50 dark:bg-slate-800/60 px-3 py-1.5 rounded-lg">
                      <input
                        type="checkbox"
                        checked={profile.autoPrint}
                        onChange={(e) => setPrinterProfile(meta.route, { autoPrint: e.target.checked })}
                        className="w-4 h-4 accent-brand-600"
                        data-testid={`autoprint-${meta.route}`}
                      />
                      <span className="text-[11.5px] font-bold text-slate-600 dark:text-slate-300">طباعة آلية — {meta.autoEventAr}</span>
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      list={`system-printers-${meta.route}`}
                      value={profile.printerName}
                      onChange={(e) => setPrinterProfile(meta.route, { printerName: e.target.value })}
                      placeholder="اسم الطابعة في النظام — فارغ = طابعة النظام الافتراضية"
                      className={inputCls}
                      data-testid={`printer-name-${meta.route}`}
                    />
                    <datalist id={`system-printers-${meta.route}`}>
                      {(systemPrinters ?? []).map((name) => <option key={name} value={name} />)}
                    </datalist>
                  </div>
                </div>
              )
            })}
          </div>

          <div className="text-[11px] text-slate-400 leading-relaxed bg-slate-50 dark:bg-slate-800/40 rounded-xl p-3">
            <b>كيف يرى التطبيق طابعات الشبكة؟</b> أي طابعة مثبتة على ويندوز (عبر IP أو مشاركة) يعرضها
            زر «جلب طابعات النظام» في نسخة EXE — التطبيق يرى ما يراه النظام، والحرارية تُعرَّف بتعريغها
            في ويندوز كأي طابعة. الطباعة الآلية تعمل مع مفتاح «طباعة صامتة» في الإعدادات السريعة أعلاه.
          </div>
        </div>
      </div>

      {/* ─── عمود المعاينة الحية (نفس HTML المطبوع حرفياً) ─── */}
      <div className="anim-up space-y-4 xl:sticky xl:top-4 self-start" style={{ animationDelay: '80ms' }}>
        <div className="rounded-2xl bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-5">
          <div className="text-[12px] font-bold text-slate-400 mb-3 flex items-center gap-1.5">
            <FileText size={13} /> معاينة فاتورة A4 — نمط «{A4_STYLES.find((s) => s.id === receipt.a4Style)?.nameAr}» (ما تراه هو ما يُطبع)
          </div>
          <div className="mx-auto overflow-hidden rounded-lg shadow-xl bg-white" style={{ width: 420, height: 594 }}>
            <iframe
              title="معاينة A4"
              srcDoc={a4Html}
              className="border-0 origin-top-left pointer-events-none"
              style={{ width: 794, height: 1123, transform: 'scale(0.529)', transformOrigin: 'top right' }}
            />
          </div>
        </div>

        <div className="rounded-2xl bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 p-5">
          <div className="text-[12px] font-bold text-slate-400 mb-3 flex items-center gap-1.5">
            <Printer size={13} /> معاينة الإيصال الحراري ({thermalReceipt.paperWidth} مم)
          </div>
          <div className="mx-auto overflow-hidden rounded-lg shadow-xl bg-white" style={{ width: thermalReceipt.paperWidth === '80' ? 290 : 200, height: 420 }}>
            <iframe
              title="معاينة الإيصال"
              srcDoc={thermalHtml}
              className="border-0 pointer-events-none"
              style={{ width: thermalReceipt.paperWidth === '80' ? 290 : 200, height: 420 }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
