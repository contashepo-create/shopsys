/**
 * جرد البيانات التاريخية — قسم قراءة فقط في تبويب «القوائم المالية» (البند 10).
 * يعرض ما يفتقر إلى دليل قبل اعتماد القوائم: مستند بلا قيد مطابق (حجب)، مستخلص بلا
 * دليل كميات، دفعة سعودية بلا واقعة ضريبية، سطر شراء بلا تكلفة، مستند بلا فرع في
 * منشأة متعددة الفروع (مراجعة). لا يصحح ولا يخمّن؛ القرار محاسبي يدوي موثق.
 */
import { useMemo } from 'react'
import { AlertTriangle, FileSpreadsheet, Printer } from 'lucide-react'
import { useDataStore } from '../../data/repo.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { auditLegacyData, LEGACY_AUDITED_COLLECTIONS, LEGACY_ISSUE_LABELS, legacyAuditCsvRow, type LegacyDataIssue } from '../../core/legacyDataAudit.ts'
import { escHtml, renderReportShell } from '../../core/reportPrint.ts'
import { printHtml } from '../print/printReceipt.ts'
import { todayLocalIso } from '../../core/time.ts'

const COLLECTION_LABELS: Record<string, string> = {
  purchases: 'فواتير الشراء', purchaseReturns: 'مرتجعات الشراء', sales: 'فواتير البيع', saleReturns: 'مرتجعات البيع',
  stocktakes: 'مستندات الجرد', wastages: 'الإتلاف', consumptions: 'الصرف الداخلي', transfers: 'تحويلات المخازن',
  vouchers: 'سندات القبض/الصرف', projectExtracts: 'مستخلصات المشاريع', projectCosts: 'تكاليف المشاريع', clientAdvances: 'دفعات مقدمة',
}

const MAX_ROWS = 300

function downloadCsv(filename: string, csv: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = filename
  a.click()
  URL.revokeObjectURL(a.href)
}

const csvCell = (value: string | number) => {
  const text = String(value)
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function LegacyDataAuditSection({ companyName }: { companyName: string }) {
  const state = useDataStore()
  const { setup, receipt, reportPrint } = useAppStore()
  const result = useMemo(() => auditLegacyData(state, { countryCode: setup.countryCode }), [state, setup.countryCode])
  const { issues, summary } = result
  const shown = issues.slice(0, MAX_ROWS)

  const print = () => {
    const body = issues.length
      ? `<table><thead><tr><th>الخطورة</th><th>الملاحظة</th><th>المجموعة</th><th>المستند</th><th>التاريخ</th><th>البيان</th></tr></thead><tbody>${issues.map((issue) => `<tr><td>${escHtml(issue.severity === 'blocked' ? 'حجب' : 'مراجعة')}</td><td>${escHtml(LEGACY_ISSUE_LABELS[issue.kind].label)}</td><td>${escHtml(COLLECTION_LABELS[issue.collection] ?? issue.collection)}</td><td>${escHtml(issue.ref)}</td><td>${escHtml(issue.date)}</td><td>${escHtml(issue.detail)}</td></tr>`).join('')}</tbody></table>`
      : '<p>لا ملاحظات — كل المستندات المفحوصة تحمل قيدها وتواريخها وأدلتها.</p>'
    printHtml(renderReportShell({
      title: 'جرد البيانات التاريخية — ما يفتقر إلى دليل',
      subtitle: `${companyName} — ${summary.checkedDocuments} مستنداً في ${LEGACY_AUDITED_COLLECTIONS.length} مجموعة · ${summary.blocked} حجب · ${summary.review} مراجعة · حتى ${todayLocalIso()}`,
      companyName,
      logoDataUrl: receipt.logoDataUrl || undefined,
      bodyHtml: `<p>${escHtml('قراءة فقط: لا تُعدَّل مستندات ولا يُستنتج دليل ناقص؛ «حجب» يعني أن أرقام المستند غير معتمدة للقوائم حتى المراجعة، و«مراجعة» تحتاج قراراً محاسبياً موثقاً.')}</p>${body}`,
      settings: reportPrint,
    }))
  }

  const exportCsv = () => {
    const header = Object.keys(legacyAuditCsvRow(issues[0] ?? { kind: 'missing_journal', severity: 'blocked', collection: '', id: 0, ref: '', date: '', detail: '' }))
    const lines = [header.map(csvCell).join(','), ...issues.map((issue) => Object.values(legacyAuditCsvRow(issue)).map(csvCell).join(','))]
    downloadCsv(`جرد-البيانات-التاريخية-${todayLocalIso()}.csv`, `\uFEFF${lines.join('\r\n')}`)
  }

  return (
    <section className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-4 space-y-3" data-legacy-audit data-blocked={summary.blocked} data-review={summary.review} data-checked={summary.checkedDocuments}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-black text-sm flex items-center gap-1.5"><AlertTriangle size={15} className="text-amber-600" /> جرد البيانات التاريخية — ما يفتقر إلى دليل (قبل اعتماد القوائم)</h3>
          <p className="text-[11px] text-slate-500">فُحص {summary.checkedDocuments} مستنداً في {LEGACY_AUDITED_COLLECTIONS.length} مجموعة ({LEGACY_AUDITED_COLLECTIONS.map((c) => COLLECTION_LABELS[c] ?? c).join(' · ')}) · <b className="text-rose-600">{summary.blocked} حجب</b> · <b className="text-amber-600">{summary.review} مراجعة</b></p>
        </div>
        <div className="flex gap-1.5">
          <button onClick={print} data-legacy-audit-print className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 text-white text-[12px] font-bold hover:bg-slate-800"><Printer size={14} /> طباعة / PDF</button>
          <button onClick={exportCsv} disabled={!issues.length} data-legacy-audit-csv className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[12px] font-bold hover:bg-emerald-700 disabled:opacity-50"><FileSpreadsheet size={14} /> تصدير CSV</button>
        </div>
      </div>
      <p className="text-[11px] text-slate-500 border border-amber-200 bg-amber-50/60 dark:bg-amber-900/10 rounded-xl p-2" data-legacy-audit-notice>
        قراءة فقط: لا تُعدَّل مستندات ولا يُستنتج دليل ناقص. «حجب» = أرقام المستند غير معتمدة للقوائم حتى المراجعة (المستند بلا قيد مطابق أو بتاريخ غير صالح)؛ «مراجعة» = تحتاج قراراً محاسبياً موثقاً (إسناد فرع، دليل كميات، توزيع استرداد، واقعة ضريبية لدفعة سعودية، تكلفة سطر شراء). السجلات التاريخية لا تُعاد كتابتها تلقائياً.
      </p>
      {issues.length === 0 ? (
        <p className="text-xs text-emerald-700 font-bold" data-legacy-audit-clean>✓ لا ملاحظات — كل المستندات المفحوصة تحمل قيدها وتواريخها وأدلتها.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
          <table className="w-full text-[12px]">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr><th className="px-2 py-1.5 text-right">الخطورة</th><th className="px-2 py-1.5 text-right">الملاحظة</th><th className="px-2 py-1.5 text-right">المجموعة</th><th className="px-2 py-1.5 text-right">المستند</th><th className="px-2 py-1.5 text-right">التاريخ</th><th className="px-2 py-1.5 text-right">البيان</th></tr>
            </thead>
            <tbody>
              {shown.map((issue: LegacyDataIssue) => (
                <tr key={`${issue.collection}-${issue.id}-${issue.kind}`} className="border-t border-slate-100 dark:border-slate-800" data-legacy-issue={issue.kind}>
                  <td className="px-2 py-1.5"><span className={`px-1.5 py-0.5 rounded text-[10.5px] font-bold ${issue.severity === 'blocked' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>{issue.severity === 'blocked' ? 'حجب' : 'مراجعة'}</span></td>
                  <td className="px-2 py-1.5 font-bold">{LEGACY_ISSUE_LABELS[issue.kind].label}</td>
                  <td className="px-2 py-1.5">{COLLECTION_LABELS[issue.collection] ?? issue.collection}</td>
                  <td className="px-2 py-1.5 tabular-nums">{issue.ref}</td>
                  <td className="px-2 py-1.5 tabular-nums">{issue.date || '—'}</td>
                  <td className="px-2 py-1.5 text-slate-500">{issue.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {issues.length > MAX_ROWS && <p className="text-[11px] text-slate-500 p-2">تُعرض أول {MAX_ROWS} من {issues.length} — صدّر CSV للقائمة الكاملة.</p>}
        </div>
      )}
    </section>
  )
}
