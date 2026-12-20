/**
 * إعدادات الطباعة السريعة المشتركة (طلب المالك): نفس اللوحة تظهر داخل نافذة
 * المعاينة الحية وداخل نافذة «إعدادات الطباعة» المنبثقة من الفاتورة —
 * ورق · لون القالب · التذييل · مفاتيح الإظهار · نمط الفاتورة الكبيرة · حالة صور
 * الطباعة (خلفية/ترويسة/تذييل — رفعها من «إعدادات الطباعة ← خلفية الطباعة»،
 * ومن هنا تُزال فوراً لتجربة الطباعة بلا صورة) — طلب المالك 2026-12-06: خلفية
 * الطباعة متاحة من كل قسم يطبع مستنداً.
 * كل تغيير يُكتب في إعدادات الطباعة مباشرة، والمعاينة الحية تتحدث فوراً.
 */
import { useAppStore } from '../../stores/app.store.ts'
import { A4_STYLES, thermalPrintSnapshot, resolveThermalPrintSettings, type PaperWidth, type ThermalPrintSettings } from '../../core/receipt.ts'
import { usePrintBackgroundLayer } from '../hooks/usePrintBackgroundLayer.ts'

export function QuickPrintSettings({ wide = false }: { wide?: boolean }) {
  const sourceReceipt = useAppStore((s) => s.receipt)
  const updateSourceReceipt = useAppStore((s) => s.updateReceipt)
  const receipt = wide ? sourceReceipt : resolveThermalPrintSettings(sourceReceipt)
  const updateReceipt = (patch: Partial<ThermalPrintSettings>) => updateSourceReceipt(wide ? patch : { thermalPrint: { ...thermalPrintSnapshot(sourceReceipt), ...patch } })
  const bg = usePrintBackgroundLayer('receipt')
  const bgSlots = [
    { key: 'background', label: 'الخلفية', set: bg.layer.backgroundDataUrl !== '', clear: { backgroundDataUrl: '' } },
    { key: 'header', label: 'الترويسة', set: bg.layer.headerImageDataUrl !== '', clear: { headerImageDataUrl: '' } },
    { key: 'footer', label: 'التذييل', set: bg.layer.footerImageDataUrl !== '', clear: { footerImageDataUrl: '' } },
  ] as const
  return (
    <div className="thermal-preview-quick-body" dir="rtl">
      {!wide && <p className="text-xs">بعض خيارات الرول مستقلة؛ التذييل والصور وملخص الضريبة وبيانات العميل ما زالت مشتركة.</p>}
      <div className="thermal-preview-quick-grid">
        <label>
          عرض الورق
          <select
            className="thermal-preview-quick-input"
            data-quick-paper
            value={receipt.paperWidth}
            disabled={wide}
            onChange={(event) => updateReceipt({ paperWidth: event.target.value as PaperWidth })}
          >
            <option value="80">رول 80mm</option>
            <option value="58">رول 58mm</option>
          </select>
        </label>
        <label>
          لون القالب
          <input type="color" className="thermal-preview-quick-color" data-quick-accent value={receipt.accentColor} onChange={(event) => updateReceipt({ accentColor: event.target.value })} />
        </label>
        <label className="thermal-preview-quick-wide">
          تذييل الفاتورة
          <input className="thermal-preview-quick-input" data-quick-footer value={receipt.footerText} onChange={(event) => updateSourceReceipt({ footerText: event.target.value })} />
        </label>
      </div>
      <div className="thermal-preview-quick-toggles">
        {([
          ['showLogo', 'الشعار'],
          ['showCompanyName', 'اسم المنشأة'],
          ['showShopPhone', 'هاتف المنشأة'],
          ['showCustomerDetails', 'بيانات العميل (جوال/عنوان…)'],
          ['showDate', 'التاريخ'],
          ['showOperator', 'القائم بالطباعة'],
          ['showTaxSummary', 'ملخص الضريبة'],
          ['showFooter', 'التذييل'],
          ...(wide ? ([['showWords', 'المبلغ كتابة'], ['showSignatures', 'التوقيعات']] as const) : []),
        ] as const).map(([key, labelAr]) => (
          <label key={key} className="thermal-preview-quick-toggle">
            <input
              type="checkbox"
              data-quick-toggle={key}
              checked={key === 'showShopPhone' || key === 'showCompanyName' ? receipt[key] !== false : receipt[key] === true}
              onChange={(event) => { if (!wide && (key === 'showTaxSummary' || key === 'showCustomerDetails')) updateSourceReceipt({ [key]: event.target.checked }); else updateReceipt({ [key]: event.target.checked }) }}
            />
            {labelAr}
          </label>
        ))}
      </div>
      {/* «صور الطباعة»: على الرول الحراري لا خلفية صفحة (تأكل الورق) فتُعرض الترويسة/التذييل فقط */}
      <div className="thermal-preview-quick-style thermal-preview-quick-bg" data-quick-printbg title="صور الطباعة (خلفية/ترويسة/تذييل) تُرفع من «المزيد من إعدادات الطباعة ← خلفية الطباعة» — ومن هنا تُزال فوراً لتجربة الطباعة بلا صورة">
          <span>صور الطباعة{wide ? '' : ' — الرول: ترويسة/تذييل فقط، بلا خلفية صفحة'}</span>
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            {bgSlots.filter((slot) => wide || slot.key !== 'background').map((slot) => (
              <span key={slot.key} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${slot.set ? 'bg-brand-500/10 text-brand-700 dark:text-brand-300' : 'bg-slate-100 text-slate-400 dark:bg-slate-800'}`} data-quick-printbg-slot={slot.key} data-quick-printbg-set={slot.set ? '1' : '0'}>
                {slot.label}: {slot.set ? 'مصوَّرة' : '—'}
                {slot.set && (
                  <button type="button" className="text-[11px] font-black text-rose-500 hover:text-rose-700" title={`إزالة ${slot.label} المصوَّرة من الطباعة`} aria-label={`إزالة ${slot.label} المصوَّرة`} onClick={() => bg.set(slot.clear)}>✕</button>
                )}
              </span>
            ))}
          </div>
        </div>
      {wide && (
        <label className="thermal-preview-quick-style">
          نمط الفاتورة الكبيرة
          <select
            className="thermal-preview-quick-input"
            data-quick-a4style
            value={receipt.a4Style}
            onChange={(event) => updateSourceReceipt({ a4Style: event.target.value as typeof receipt.a4Style })}
          >
            {A4_STYLES.map((style) => <option key={style.id} value={style.id}>{style.nameAr}</option>)}
          </select>
        </label>
      )}
      <label className="thermal-preview-quick-style" style={{ marginTop: '.2rem' }}>
        حجم خط الإيصال الحراري
        <select
          className="thermal-preview-quick-input"
          data-quick-fontscale
          value={receipt.fontScale ?? 'large'}
          onChange={(event) => updateReceipt({ fontScale: event.target.value as 'normal' | 'large' })}
        >
          <option value="normal">عادي</option>
          <option value="large">كبير وعريض (طلب المالك)</option>
        </select>
      </label>
    </div>
  )
}
