import { useAppStore } from '../../stores/app.store.ts'
import { reportSettingsSnapshot, resolveIndividualReportSettings, type ReportPrintSettings, type ReportPrintOverride } from '../../core/reportPrint.ts'

/** إعدادات التقارير لا تعدّل إعدادات الفاتورة. */
export function ReportQuickPrintSettings({ reportKey }: { reportKey?: string }) {
  const source = useAppStore(s => s.reportPrint)
  const updateBase = useAppStore(s => s.updateReportPrint)
  const settings = reportKey ? resolveIndividualReportSettings(source, reportKey) : source
  const atLimit = !!reportKey && !Object.hasOwn(source.reportOverrides ?? {}, reportKey) && Object.keys(source.reportOverrides ?? {}).length >= 150
  const update = (patch: Partial<ReportPrintOverride>) => {
    if (!reportKey) { updateBase(patch); return }
    const entries = source.reportOverrides ?? {}
    if (atLimit) return
    updateBase({ reportOverrides: { ...entries, [reportKey]: { ...reportSettingsSnapshot(settings), ...patch } } })
  }
  const clearCurrent = () => {
    if (!reportKey) return
    const rest = Object.fromEntries(Object.entries(source.reportOverrides ?? {}).filter(([key]) => key !== reportKey))
    updateBase({ reportOverrides: rest })
  }
  return <div className="thermal-preview-quick-body" dir="rtl" data-report-quick-settings>
    <p className="text-xs">إعدادات لهذا التقرير حسب نوعه أو عنوانه؛ صور الخلفية والترويسة والتذييل تبقى مشتركة.</p>
    {atLimit && <p role="alert" className="text-xs text-amber-700">بلغت إعدادات التقارير الحد الأقصى؛ أعد تعيين إعداد تقرير محفوظ قبل إضافة آخر.</p>}
    {reportKey && Object.hasOwn(source.reportOverrides ?? {}, reportKey) && <button type="button" className="text-xs text-sky-600 underline" onClick={clearCurrent}>إعادة إعداد هذا التقرير للإعداد العام</button>}
    <fieldset disabled={atLimit}><div className="thermal-preview-quick-grid">
      <label>ورق التقرير<select aria-label="ورق التقرير" className="thermal-preview-quick-input" value={settings.paper} onChange={e => update({ paper: e.target.value as ReportPrintSettings['paper'] })}><option value="A4">A4</option><option value="A5">A5</option><option value="letter">Letter</option></select></label>
      <label>اتجاه التقرير<select aria-label="اتجاه التقرير" className="thermal-preview-quick-input" value={settings.orientation} onChange={e => update({ orientation: e.target.value as ReportPrintSettings['orientation'] })}><option value="portrait">طولي</option><option value="landscape">عرضي</option></select></label>
      <label>لون التقرير<input aria-label="لون التقرير" type="color" className="thermal-preview-quick-color" value={settings.accentColor} onChange={e => update({ accentColor: e.target.value })} /></label>
      <label>حجم خط التقرير<input aria-label="حجم خط التقرير" type="number" min="9" max="14" className="thermal-preview-quick-input" value={settings.baseFontPt} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n)) update({ baseFontPt: Math.max(9, Math.min(14, n)) }) }} /></label>
      <label className="thermal-preview-quick-wide">تذييل التقرير<input aria-label="تذييل التقرير" className="thermal-preview-quick-input" value={settings.footerText} onChange={e => update({ footerText: e.target.value })} /></label>
    </div>
    <div className="thermal-preview-quick-toggles">{([['showLogo','الشعار'], ['showCompanyName','اسم المنشأة'], ['showPrintedAt','تاريخ الطباعة'], ['showPrintedBy','المستخدم'], ['showSignatures','التوقيعات'], ['zebra','تظليل الصفوف']] as const).map(([key,label]) => <label className="thermal-preview-quick-toggle" key={key}><input type="checkbox" checked={settings[key]} onChange={e => update({ [key]: e.target.checked })} />{label}</label>)}</div>
    </fieldset>
  </div>
}
