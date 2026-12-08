/** البند 2 — أدوات نموذج عقد «تكلفة + هامش»: مدخلات الهوامش النصية ↔ أرقام (مفصولة عن المكوّن لتُصدَّر بلا أثر على Fast Refresh). */
import { COST_KINDS, type CostKind } from '../../core/contracting.ts'

export type CostPlusMarginInputs = Record<CostKind, string>

export const emptyCostPlusMarginInputs = (): CostPlusMarginInputs => ({ materials: '', labor: '', equipment: '', subcontract: '', other: '' })

/** تحويل مدخلات الهوامش إلى أرقام صحيحة (الفراغ = 0) — التحقق النهائي في النواة (validateContractTypeFields). */
export function parseCostPlusMarginsInput(margins: CostPlusMarginInputs): Partial<Record<CostKind, number>> {
  const out: Partial<Record<CostKind, number>> = {}
  for (const kind of COST_KINDS) {
    const raw = margins[kind].trim()
    if (raw === '') continue
    out[kind] = Number(raw)
  }
  return out
}

export function costPlusMarginInputsFromProject(project: { costPlusMargins?: Partial<Record<CostKind, number>> | null } | null | undefined): CostPlusMarginInputs {
  const base = emptyCostPlusMarginInputs()
  const stored = project?.costPlusMargins ?? null
  if (!stored) return base
  for (const kind of COST_KINDS) base[kind] = stored[kind] != null ? String(stored[kind]) : ''
  return base
}
