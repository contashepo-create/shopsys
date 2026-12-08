/**
 * البند 2 — قراءة معاينة مستخلص «تكلفة + هامش» من بيانات الفرع الحالي (لا تخزين).
 * تُستعمل في محرري المستخلص (صفحة المشروعات وصفحة المستخلصات) لعرض التفصيل وقيمة المستخلص.
 */
import { useMemo } from 'react'
import { useDataStore } from '../../data/repo.ts'
import { computeCostPlusBreakdown, type CostPlusBreakdown } from '../../core/costPlus.ts'
import type { CostKind } from '../../core/contracting.ts'

export interface CostPlusPreview {
  breakdown: CostPlusBreakdown | null
  /** موازنة الفئات (إن أُدخلت) لنسبة الإنجاز تكلفة-إلى-تكلفة */
  budgetByKind: Partial<Record<CostKind, number>>
  budgetTotal: number
}

export function useCostPlusPreview(projectId: number | null, asOfDate: string, excludeExtractId?: number | null): CostPlusPreview {
  const { projects, projectCosts, projectExtracts, projectBudgets } = useDataStore()
  return useMemo(() => {
    if (projectId == null) return { breakdown: null, budgetByKind: {}, budgetTotal: 0 }
    const project = projects.find((row) => row.id === projectId)
    if (!project) return { breakdown: null, budgetByKind: {}, budgetTotal: 0 }
    const budgetByKind: Partial<Record<CostKind, number>> = {}
    let budgetTotal = 0
    for (const budget of projectBudgets) {
      if (budget.projectId !== projectId || !(budget.amountMinor > 0)) continue
      budgetByKind[budget.kind] = (budgetByKind[budget.kind] ?? 0) + budget.amountMinor
      budgetTotal += budget.amountMinor
    }
    try {
      return {
        breakdown: computeCostPlusBreakdown({
          project,
          costs: projectCosts.filter((row) => row.projectId === projectId),
          extracts: projectExtracts.filter((row) => row.projectId === projectId && row.id !== excludeExtractId),
          asOfDate,
        }),
        budgetByKind, budgetTotal,
      }
    } catch {
      return { breakdown: null, budgetByKind, budgetTotal }
    }
  }, [projects, projectCosts, projectExtracts, projectBudgets, projectId, asOfDate, excludeExtractId])
}
