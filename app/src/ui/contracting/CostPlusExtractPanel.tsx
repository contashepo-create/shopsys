/**
 * البند 2 — لوحة مستخلص «تكلفة + هامش»: تفصيل الفئات (التكلفة المؤهلة · الهامش · المستحق)،
 * السقف، المستخلصات السابقة، قيمة هذا المستخلص، وما استُبعد (غير قابل للفوترة / أحدث من التاريخ)،
 * ونسبة الإنجاز تكلفة-إلى-تكلفة (IFRS 15) إن وُجدت موازنة. عرض فقط — الحساب في core/costPlus.ts.
 * عند بلوغ السقف: إرشاد إلى أمر السقف (1.0.79) — اللوحة لا تنشئ الأمر.
 */
import { costPlusProgressPercent, costPlusRecognizedRevenueMinor } from '../../core/costPlus.ts'
import type { CostPlusPreview } from '../hooks/useCostPlusPreview.ts'

export function CostPlusExtractPanel({ preview, fmt, currencySymbol }: { preview: CostPlusPreview; fmt: (minor: number) => string; currencySymbol: string }) {
  const b = preview.breakdown
  if (!b) return <div className="p-3 text-xs text-rose-700" data-extract-cost-plus data-extract-cost-plus-error>تعذر احتساب التكلفة + هامش — راجع بيانات المشروع وتكاليفه</div>
  const nothing = b.currentMinor <= 0
  const progress = costPlusProgressPercent(b, preview.budgetTotal)
  /* IFRS 15 — الإيراد المعترف به حتى التاريخ بطريقة التكلفة-إلى-تكلفة (حين تُدخل موازنة الفئات) */
  let recognized: number | null = null
  try { recognized = costPlusRecognizedRevenueMinor(b, preview.budgetByKind) } catch { recognized = null }
  return (
    <div className="p-3 space-y-2 text-[12px]" data-extract-cost-plus data-extract-cost-plus-as-of={b.asOfDate}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <b className="text-orange-800 dark:text-orange-200">مستخلص تكلفة + هامش — يُحسب من تكاليف المشروع المؤهلة حتى {b.asOfDate}</b>
        {progress !== null && <span className="text-[11px] text-slate-500" data-extract-cost-plus-progress>نسبة الإنجاز (تكلفة-إلى-تكلفة، IFRS 15): <b>{progress}٪</b> من موازنة الفئات {fmt(preview.budgetTotal)}</span>}
        {progress === null && <span className="text-[11px] text-slate-400" data-extract-cost-plus-progress>نسبة الإنجاز (تكلفة-إلى-تكلفة) غير محددة — أدخل موازنة الفئات</span>}
      </div>
      {recognized !== null && (
        <div className="text-[11px] text-slate-500" data-extract-cost-plus-recognized>الإيراد المعترف به حتى التاريخ (تكلفة-إلى-تكلفة، IFRS 15): <b>{fmt(recognized)}</b>{currencySymbol} — منه مفوتر سابقاً {fmt(b.priorClaimedMinor)}{currencySymbol} · أصل عقد محتمل {fmt(Math.max(0, recognized - b.priorClaimedMinor))}{currencySymbol} يُقاس بإصدار هذا المستخلص</div>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
        <table className="w-full text-[12px]">
          <thead className="bg-orange-500/10 text-slate-600 dark:text-slate-300">
            <tr>
              <th className="px-2 py-1.5 text-right font-bold">الفئة</th>
              <th className="px-2 py-1.5 text-center font-bold">بنود مؤهلة</th>
              <th className="px-2 py-1.5 text-left font-bold">التكلفة المؤهلة</th>
              <th className="px-2 py-1.5 text-center font-bold">الهامش ٪</th>
              <th className="px-2 py-1.5 text-left font-bold">قيمة الهامش</th>
              <th className="px-2 py-1.5 text-left font-bold">المستحق ({currencySymbol})</th>
            </tr>
          </thead>
          <tbody>
            {b.categories.map((row) => (
              <tr key={row.kind} className={`border-t border-slate-100 dark:border-slate-800 ${row.eligibleMinor === 0 ? 'text-slate-400' : ''}`} data-extract-cost-plus-row={row.kind}>
                <td className="px-2 py-1.5 font-bold">{row.label}</td>
                <td className="px-2 py-1.5 text-center tabular-nums">{row.costsCount}</td>
                <td className="px-2 py-1.5 text-left tabular-nums">{fmt(row.eligibleMinor)}</td>
                <td className="px-2 py-1.5 text-center tabular-nums">{row.marginPercent}٪</td>
                <td className="px-2 py-1.5 text-left tabular-nums">{fmt(row.markupMinor)}</td>
                <td className="px-2 py-1.5 text-left font-bold tabular-nums">{fmt(row.billableMinor)}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/40 font-bold" data-extract-cost-plus-total>
              <td className="px-2 py-1.5">الإجمالي التراكمي حتى التاريخ</td>
              <td className="px-2 py-1.5 text-center tabular-nums">{b.costIds.length}</td>
              <td className="px-2 py-1.5 text-left tabular-nums">{fmt(b.eligibleMinor)}</td>
              <td className="px-2 py-1.5" />
              <td className="px-2 py-1.5 text-left tabular-nums">{fmt(b.markupMinor)}</td>
              <td className="px-2 py-1.5 text-left tabular-nums">{fmt(b.billableMinor)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[12px]" data-extract-cost-plus-summary>
        {b.capMinor != null && (
          <div className="flex justify-between rounded-lg bg-slate-50 dark:bg-slate-800/40 px-2 py-1" data-extract-cost-plus-cap>
            <span>السقف التعاقدي (صافي)</span>
            <b>{fmt(b.capMinor)}{b.capAppliedMinor > 0 ? <span className="text-amber-700"> — خفّض التراكمي بمقدار {fmt(b.capAppliedMinor)}</span> : null}</b>
          </div>
        )}
        <div className="flex justify-between rounded-lg bg-slate-50 dark:bg-slate-800/40 px-2 py-1" data-extract-cost-plus-cumulative>
          <span>المستحق التراكمي بعد السقف</span>
          <b>{fmt(b.cappedBillableMinor)}</b>
        </div>
        <div className="flex justify-between rounded-lg bg-slate-50 dark:bg-slate-800/40 px-2 py-1" data-extract-cost-plus-prior>
          <span>المستخلصات السابقة الصافية</span>
          <b>− {fmt(b.priorClaimedMinor)}</b>
        </div>
        <div className={`flex justify-between rounded-lg px-2 py-1 font-black ${nothing ? 'bg-rose-500/10 text-rose-700' : 'bg-emerald-500/10 text-emerald-700'}`} data-extract-cost-plus-current>
          <span>قيمة هذا المستخلص (أعمال)</span>
          <b>{fmt(b.currentMinor)}</b>
        </div>
      </div>
      {(b.excludedNonBillableMinor > 0 || b.excludedLaterDatedMinor > 0) && (
        <div className="text-[11px] text-slate-500" data-extract-cost-plus-excluded>
          مستبعد من الفوترة:{b.excludedNonBillableMinor > 0 ? ` ${fmt(b.excludedNonBillableMinor)} موسوم «غير قابل للفوترة»` : ''}{b.excludedLaterDatedMinor > 0 ? ` · ${fmt(b.excludedLaterDatedMinor)} تكاليف أحدث من تاريخ المستخلص` : ''}
        </div>
      )}
      {nothing && <div className="rounded-lg bg-rose-500/10 text-rose-700 px-2 py-1 text-[12px] font-bold" data-extract-cost-plus-nothing>لا تكاليف مؤهلة جديدة — لا يُصدر مستخلص بقيمة صفر{b.capAppliedMinor > 0 && b.priorClaimedMinor >= b.cappedBillableMinor ? <span data-extract-cost-plus-cap-reached> — بلغت المستخلصات السقف التعاقدي: ارفع السقف بأمر تغيير (نوع «سقف عقد التكلفة + هامش») من نافذة المشروع ثم اعتمده.</span> : null}</div>}
    </div>
  )
}
