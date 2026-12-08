/**
 * البند 2 — حقول عقد «تكلفة + هامش» في نموذج المشروع: هامش لكل فئة تكلفة + سقف اختياري.
 * مكوّن مشترك لنموذج الإنشاء ونموذج التعديل (نفس الشكل والمراسي) — طريقة عملية بلا تعقيد.
 */
import { COST_KINDS, COST_KIND_LABELS, COST_PLUS_MARGIN_MAX_PERCENT, type CostKind } from '../../core/contracting.ts'
import type { CostPlusMarginInputs } from './costPlusForm.ts'

export function CostPlusContractFields(props: {
  /** بادئة المراسي: `project` (الإنشاء) أو `project-edit` (التعديل) */
  anchorPrefix: string
  margins: CostPlusMarginInputs
  onMargin: (kind: CostKind, value: string) => void
  ceiling: string
  onCeiling: (value: string) => void
  disabled?: boolean
  currencySymbol: string
  inputCls: string
}) {
  const { anchorPrefix, margins, onMargin, ceiling, onCeiling, disabled, currencySymbol, inputCls } = props
  return (
    <div className="p-3 border-b border-slate-200 dark:border-slate-700 bg-orange-500/5" data-project-cost-plus-panel data-project-cost-plus-anchor={anchorPrefix}>
      <div className="flex flex-wrap items-baseline gap-2 mb-2">
        <b className="text-sm text-orange-800 dark:text-orange-200">عقد تكلفة + هامش</b>
        <small className="text-[11px] text-slate-500">المستخلص = تكاليف المشروع المؤهلة (ح/ 5110) حتى تاريخه × (1 + هامش فئتها) تراكمياً − المستخلصات السابقة. هامش كل فئة بالمدى 0–{COST_PLUS_MARGIN_MAX_PERCENT}٪؛ الفئة الفارغة = 0٪.</small>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {COST_KINDS.map((kind) => (
          <label key={kind} className="flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300">
            <span>{COST_KIND_LABELS[kind].icon} هامش {COST_KIND_LABELS[kind].nameAr} ٪</span>
            <input
              aria-label={`هامش ${COST_KIND_LABELS[kind].nameAr}`}
              data-project-cost-plus-margin={kind}
              className={inputCls}
              type="number"
              min={0}
              max={COST_PLUS_MARGIN_MAX_PERCENT}
              step={1}
              disabled={disabled}
              value={margins[kind]}
              onChange={(e) => onMargin(kind, e.target.value)}
              placeholder="0"
            />
          </label>
        ))}
      </div>
      <label className="mt-2 flex flex-col gap-1 text-[11px] text-slate-600 dark:text-slate-300 sm:max-w-xs">
        <span>سقف تعاقدي اختياري للمستحق التراكمي ({currencySymbol}، صافي بلا ضريبة) — فارغ = بلا سقف</span>
        <input
          aria-label="سقف عقد التكلفة + هامش"
          data-project-cost-plus-ceiling
          className={inputCls}
          type="number"
          min={0}
          step="0.01"
          disabled={disabled}
          value={ceiling}
          onChange={(e) => onCeiling(e.target.value)}
          placeholder="بلا سقف"
        />
      </label>
    </div>
  )
}
