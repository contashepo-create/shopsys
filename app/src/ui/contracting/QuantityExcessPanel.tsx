import { useRef, useState } from 'react'
import { AlertTriangle, FilePlus2 } from 'lucide-react'
import type { BoqItem } from '../../core/contracting.ts'
import { projectExtractFingerprint, ProjectCommitUnconfirmedError, withProjectExtractCommit } from '../../data/projectExtractCommit.ts'
import { useDataStore, useRawDataStore } from '../../data/repo.ts'
import { Btn } from '../components/ui.tsx'

export interface QuantityExcessRow {
  item: BoqItem
  /** كامل الزائد عن كمية العقد بالوحدات (الأمر يغطيه كله؛ تجاوز السقف = كمية العقد × (1 + الهامش) هو ما يستلزم الأمر) — حتى ثلاث خانات عشرية. */
  excessQty: number
  excessMinor: number
}

/**
 * لوح الزيادة عن كمية العقد — مسار عملي بخطوة واحدة (2026-12-07):
 * يعرض البنود التي تجاوزت السقف، وزيادة كل بند بسعر بند العقد، وينشئ أمر التغيير
 * ويعتمده تحت قفل الالتزام. إعادة قياس لا تفاوض على سعر، فلا حاجة لمسودة انتظار؛
 * ومن أراجع المسودة يستخدم صفحة أوامر التغيير. بعد الاعتماد يُبلَّغ الأب بالشريحة
 * الجديدة ليوزّع الكميات (الأصل يكتمل، الشريحة تأخذ الزائد).
 */
export function QuantityExcessPanel({ projectId, rows, tolerancePercent, date, fmt, onCreated, notify, testIdPrefix = 'quantity-excess' }: {
  projectId: number
  rows: readonly QuantityExcessRow[]
  tolerancePercent: number
  date: string
  fmt: (minor: number) => string
  onCreated: (orderNumber: string, slice: BoqItem | undefined, row: QuantityExcessRow) => void
  notify: (message: string, type?: 'success' | 'error') => void
  testIdPrefix?: string
}) {
  const pending = useRef(false)
  const [busyCode, setBusyCode] = useState<string | null>(null)
  if (!rows.length) return null
  const create = async (row: QuantityExcessRow) => {
    if (pending.current) return
    pending.current = true; setBusyCode(row.item.code)
    try {
      const order = await withProjectExtractCommit(projectId, projectExtractFingerprint(useDataStore.getState(), projectId), () => {
        const raw = useRawDataStore.getState()
        const created = raw.addChangeOrder({ projectId, titleAr: `زيادة كمية البند ${row.item.code} — ${row.item.descriptionAr}`, amountMinor: row.excessMinor, date, quantityChange: { originalBoqItemId: row.item.id, qty: row.excessQty } })
        raw.setChangeOrderStatus(created.id, 'approved')
        return created
      })
      const slice = useRawDataStore.getState().boqItems.find((item) => item.projectId === projectId && item.quantityChange?.originalBoqItemId === row.item.id && item.quantityChange.orderId === order.id)
      onCreated(order.number, slice, row)
      notify(`أُنشئ أمر التغيير ${order.number} بالكمية الزائدة واعتُمد — راجع الشريحة الجديدة ثم تابع ✅`)
    } catch (e) {
      notify(e instanceof ProjectCommitUnconfirmedError ? 'سُجّل أمر التغيير محلياً وتعذر تأكيد الحفظ — راجع السجل قبل إعادة المحاولة' : (e as Error).message, 'error')
    } finally { pending.current = false; setBusyCode(null) }
  }
  return (
    <div className="rounded-xl border border-orange-400/50 bg-orange-500/5 p-3 space-y-2" data-extract-quantity-excess={testIdPrefix}>
      <p className="flex items-start gap-2 text-[12px] font-bold text-orange-700 dark:text-orange-300">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          الكمية التراكمية تتجاوز كمية العقد{tolerancePercent > 0 ? ` مع الهامش ${tolerancePercent}٪` : ''} — أنشئ أمر تغيير <b>بكامل الزائد عن كمية العقد</b>{tolerancePercent > 0 ? ' (بما فيه ما كان ضمن الهامش)' : ''} بسعر العقد فيُنشأ ويُعتمد بخطوة واحدة (عقد قياسي بإعادة قياس)، ثم راجع الشريحة الجديدة وتابع
        </span>
      </p>
      {rows.map((row) => (
        <div key={row.item.id} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span><b>{row.item.code}</b> — {row.item.descriptionAr}: زائد <b>{row.excessQty}</b> {row.item.unit} × {fmt(row.item.unitPriceMinor)} = <b>{fmt(row.excessMinor)}</b></span>
          <Btn onClick={() => void create(row)} disabled={busyCode != null} data-extract-create-change-order={row.item.code}>
            <FilePlus2 className="w-4 h-4" /> {busyCode === row.item.code ? 'جارٍ الإنشاء…' : 'إنشاء واعتماد أمر التغيير'}
          </Btn>
        </div>
      ))}
    </div>
  )
}
