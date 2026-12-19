import { useAppStore } from '../../stores/app.store.ts'
import type { ReportPrintSettings } from '../../core/reportPrint.ts'

/** إعدادات التقارير لا تعدّل إعدادات الفاتورة. */
export function ReportQuickPrintSettings() {
  const settings = useAppStore(s => s.reportPrint)
  const update = useAppStore(s => s.updateReportPrint)
  return <div className="thermal-preview-quick-body" dir="rtl" data-report-quick-settings>
    <p className="text-xs">هذه الإعدادات مشتركة بين التقارير حالياً ولا تغيّر إعدادات الفواتير.</p>
    <div className="thermal-preview-quick-grid">
      <label>ورق التقرير<select aria-label="ورق التقرير" className="thermal-preview-quick-input" value={settings.paper} onChange={e => update({ paper: e.target.value as ReportPrintSettings['paper'] })}><option value="A4">A4</option><option value="A5">A5</option><option value="letter">Letter</option></select></label>
      <label>اتجاه التقرير<select aria-label="اتجاه التقرير" className="thermal-preview-quick-input" value={settings.orientation} onChange={e => update({ orientation: e.target.value as ReportPrintSettings['orientation'] })}><option value="portrait">طولي</option><option value="landscape">عرضي</option></select></label>
      <label>لون التقرير<input aria-label="لون التقرير" type="color" className="thermal-preview-quick-color" value={settings.accentColor} onChange={e => update({ accentColor: e.target.value })} /></label>
      <label>حجم خط التقرير<input aria-label="حجم خط التقرير" type="number" min="9" max="14" className="thermal-preview-quick-input" value={settings.baseFontPt} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n)) update({ baseFontPt: Math.max(9, Math.min(14, n)) }) }} /></label>
      <label className="thermal-preview-quick-wide">تذييل التقرير<input aria-label="تذييل التقرير" className="thermal-preview-quick-input" value={settings.footerText} onChange={e => update({ footerText: e.target.value })} /></label>
    </div>
    <div className="thermal-preview-quick-toggles">{([['showLogo','الشعار'], ['showCompanyName','اسم المنشأة'], ['showPrintedAt','تاريخ الطباعة'], ['showPrintedBy','المستخدم'], ['showSignatures','التوقيعات'], ['zebra','تظليل الصفوف']] as const).map(([key,label]) => <label className="thermal-preview-quick-toggle" key={key}><input type="checkbox" checked={settings[key]} onChange={e => update({ [key]: e.target.checked })} />{label}</label>)}</div>
  </div>
}
