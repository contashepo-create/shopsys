import { CustomerQuickPicker } from '../components/CustomerQuickPicker.tsx'
import { CustomerProfileSummary, DocumentContactSummary } from '../components/CustomerProfileFields.tsx'
import { projectClosureIndicators, projectSystemStatusLabel, type ProjectClosureContext } from '../../core/projectClosureReview.ts'
import { FinancialDataReviewError } from '../../core/financialDataReview.ts'
import { PartyQuickPicker } from '../components/KeyboardPickers.tsx'
/**
 * صفحات المقاولات (القرار 27):
 * ProjectsPage — مشروعات بمستخلصات (PRX) وتكاليف ببنود ومحتجزات وربحية
 * كل قيد يظهر ويربط بالمشروع؛ الإفراج عن المحتجز يقفل المشروع.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Plus, HardHat, Eye, BookOpenText, Banknote, TrendingUp, Receipt, Hammer, Wallet2, FilePlus2, Printer, HandCoins, Pencil, Trash2, ShoppingCart, Truck, Users2, FileText, FileCheck2, FileWarning, LockOpen } from 'lucide-react'
import { getEffectiveActiveBranch, useDataStore, useRawDataStore } from '../../data/repo.ts'
import { withInvoiceCommitLock } from '../../data/invoiceCommitLock.ts'
import { projectExtractFingerprint, ProjectCommitUnconfirmedError, withProjectExtractCommit } from '../../data/projectExtractCommit.ts'
import { projectCreditFingerprint, withProjectCreditCommit } from '../../data/projectCreditCommit.ts'
import type { Project, ProjectOperationalStatus, RevenueRecognitionBasis, ContractType } from '../../core/contracting.ts'
import { effectivePermissionsFor, rolesWithOverrides } from '../../core/permissions.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor, toMinor } from '../../core/money.ts'
import { COST_KIND_LABELS, CHANGE_ORDER_STATUS_LABELS, boqItemTotal, effectiveContractValue, netFromInclusiveVat, REVENUE_RECOGNITION_LABELS, REVENUE_RECOGNITION_EVIDENCE_MAX, CONTRACT_VAT_PERCENTS, CONTRACT_TYPE_LABELS, QUANTITY_TOLERANCE_MAX_PERCENT, quantityCeilingMilli, projectContractType, projectQuantityTolerancePercent, projectCostPlusMargins, COST_KINDS, type CostKind } from '../../core/contracting.ts'
import { ADVANCE_TAX_DOCUMENT_KIND_LABELS, planProjectAdvanceTax, type ProjectAdvanceTaxFact } from '../../core/projectAdvanceTax.ts'
import { allocateProjectAdvance } from '../../core/projectAdvanceRecovery.ts'
import { Btn, Field, inputCls, Modal, useToast, EmptyState } from '../components/ui.tsx'
import { InvoicePOSFrame } from '../components/InvoicePOSFrame.tsx'
import { InvoiceDraftsModal } from '../components/InvoiceDraftsModal.tsx'
import { PrePostChecks, type PrePostIssue } from '../components/PrePostChecks.tsx'
import { buildSimpleDocModel, type InvoiceTemplate } from '../../core/receipt.ts'
import { printModelWithTemplate, buildModelHtml } from '../print/printDoc.ts'
import { resolveDocumentPrintSettings } from '../print/branchPrint.ts'
import { openPrintPreview } from '../components/printPreviewStore.ts'
import { usePrintSwitches } from '../hooks/usePrintSwitches.ts'
import { ProjectExtractCreditBox } from '../contracting/ProjectExtractCreditBox.tsx'
import { FinalSettlementModal } from '../contracting/FinalSettlementModal.tsx'
import { FinalExtractReopenModal } from '../contracting/FinalExtractReopenModal.tsx'
import { type TerminalPaymentDraft } from '../components/TerminalPaymentPicker.tsx'
import { PaymentMethodPicker } from '../components/PaymentMethodPicker.tsx'
import { ACCOUNT_NAMES } from './accountNames.ts'
import { useSupervisorApproval } from '../components/SupervisorPinDialog.tsx'
import { CreditLimitError, normalizeMovementQty } from '../../core/pos.ts'
import { openSalesInvoiceWindow, openProjectExpenseWindow, openExtractWizardWindow } from '../windows/windowStore.ts'
import { ProjectExpenseLedgerCard } from '../contracting/ProjectExpenseLedgerCard.tsx'
import { ExtractQuantityEditor } from '../contracting/ExtractQuantityEditor.tsx'
import { CostPlusContractFields } from '../contracting/CostPlusContractFields.tsx'
import { emptyCostPlusMarginInputs, parseCostPlusMarginsInput, costPlusMarginInputsFromProject, type CostPlusMarginInputs } from '../contracting/costPlusForm.ts'
import { CostPlusExtractPanel } from '../contracting/CostPlusExtractPanel.tsx'
import { useCostPlusPreview } from '../hooks/useCostPlusPreview.ts'
import { QuantityExcessPanel, type QuantityExcessRow } from '../contracting/QuantityExcessPanel.tsx'
import { quantityDraftPreview, type QuantityDraft, type QuantityEntryMode } from '../contracting/extractQuantityDraft.ts'
import { quantityChangeValue, quantityExtractBasis } from '../../core/projectExtractQuantity.ts'
import { renderExtractHtml, renderExtractClientInvoiceHtml } from '../print/printExtract.ts'
import { renderProjectHtml } from '../print/printProject.ts'
import { renderReportShell, htmlTableHtml, escHtml } from '../../core/reportPrint.ts'
import { DocSectionHead, DocOutcome } from '../components/DocSection.tsx'
import { todayLocalIso } from '../../core/time.ts'

function ProjectClosureReview({ project, date, extracts, drafts, orders, context }: {
  project: Project
  date: string
  extracts: readonly { projectId: number; isFinal?: boolean }[]
  drafts: readonly { projectId: number }[]
  orders: readonly { projectId: number; status: string }[]
  context: ProjectClosureContext
}) {
  const indicators = projectClosureIndicators(project, date, extracts, drafts, orders, context)
  return <section aria-label="مراجعة حالة إقفال المشروع" className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs space-y-2">
    <p className="font-bold text-amber-700 dark:text-amber-300">مراجعة استرشادية — ليست موافقة أو إثباتاً للإقفال</p>
    <p>حالة «مكتمل» في النظام لا تثبت وحدها التسليم أو الختامي أو استحقاق المحتجز أو تسوية الذمم والمقدمات والالتزامات والتكاليف. راجع المستندات والقيود يدوياً.</p>
    <ul className="list-disc list-inside space-y-1">{indicators.map((text, index) => <li key={index}>{text}</li>)}</ul>
    <p>هذه مؤشرات محدودة من البيانات الظاهرة، وليست فحصاً شاملاً أو منعاً للتحصيل.</p>
  </section>
}

/** عنوان القسم للعرض فقط؛ هوية البند وقيمته لا تتغيران. */
function sectionedBoqDescription(project: Project | null | undefined, items: readonly { id: number; sectionId?: string | null }[], itemId: number, description: string): string {
  const sectionId = items.find(item => item.id === itemId)?.sectionId
  const name = project?.boqSections?.find(section => section.id === sectionId)?.nameAr
  return name ? `${name} — ${description}` : description
}

/** أدلة الحصر كما سُجلت؛ التاريخ النسبي وحده لا يُعرض ككمية محققة. */
function extractQuantityEvidence(line: { prevExecutedQty?: number; newExecutedQty?: number; previousQtyEstimated?: boolean; contractQty?: number; unit?: string }): string {
  if (line.prevExecutedQty == null || line.newExecutedQty == null) return ''
  const current = (Math.round(line.newExecutedQty * 1000) - Math.round(line.prevExecutedQty * 1000)) / 1000
  const remaining = line.contractQty == null ? '' : `، متبقي ${(Math.round(line.contractQty * 1000) - Math.round(line.newExecutedQty * 1000)) / 1000}`
  return `سابق ${line.previousQtyEstimated ? 'تقديري ≈ ' : ''}${line.prevExecutedQty}، جاري ${current}، تراكمي ${line.newExecutedQty}${remaining} ${line.unit ?? ''}`
}

function extractPrintQuantities(line: { prevExecutedQty?: number; newExecutedQty?: number; previousQtyEstimated?: boolean; contractQty?: number; unitPriceMinor?: number; unit?: string }, fmt: (minor: number) => string, symbol: string) {
  if (line.prevExecutedQty == null || line.newExecutedQty == null) return {}
  const previousQty = line.prevExecutedQty, cumulativeQty = line.newExecutedQty
  return { previousQty, cumulativeQty, currentQty: (Math.round(cumulativeQty * 1000) - Math.round(previousQty * 1000)) / 1000, remainingQty: line.contractQty == null ? undefined : (Math.round(line.contractQty * 1000) - Math.round(cumulativeQty * 1000)) / 1000, previousQtyEstimated: line.previousQtyEstimated, boqQty: line.contractQty, unitPrice: line.unitPriceMinor == null ? undefined : `${fmt(line.unitPriceMinor)} ${symbol}`, unit: line.unit }
}

/** تعيد معاينتا المستخلص بناء المستند من بيانات الفرع الحية قبل الطباعة. */
function previewProjectExtract(id: number, variant: 'engineering' | 'invoice', notify: (message: string, type?: 'success' | 'error') => void) {
  const build = () => {
    const data = useDataStore.getState(), extracts = data.projectExtracts.filter(row => row.id === id)
    if (extracts.length !== 1) throw new Error('المستخلص غير موجود أو غير فريد في الفرع الحالي')
    const ex = extracts[0], projects = data.projects.filter(row => row.id === ex.projectId)
    if (projects.length !== 1) throw new Error('المشروع غير موجود أو غير فريد في الفرع الحالي')
    const project = projects[0]
    data.assertProjectExtractOriginals(project.id)
    data.assertProjectExtractRefunds(project.id)
    const app = useAppStore.getState(), cur = (app.setup.countryCode && getCountry(app.setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
    const fmt = (amount: number) => formatMinor(amount, cur, false)
    const settings = resolveDocumentPrintSettings(project)
    const client = project.clientId != null ? data.customers.find(row => row.id === project.clientId) : undefined
    const previous = data.projectExtracts.filter(row => row.projectId === project.id && row.id < ex.id).reduce((sum, row) => sum + row.totals.grossMinor, 0)
    const cumulative = previous + ex.totals.grossMinor
    const lines = (ex.lines ?? []).map(line => {
      const item = data.boqItems.find(row => row.projectId === project.id && row.id === line.boqItemId)
      return {
        code: line.code, descriptionAr: sectionedBoqDescription(project, data.boqItems, line.boqItemId, line.descriptionAr),
        unit: line.unit ?? item?.unit, boqQty: line.contractQty ?? item?.qty,
        unitPrice: line.unitPriceMinor != null ? `${fmt(line.unitPriceMinor)} ${cur.symbol}` : item ? `${fmt(item.unitPriceMinor)} ${cur.symbol}` : undefined,
        ...extractPrintQuantities(line, fmt, cur.symbol),
        boqTotal: item ? `${fmt(boqItemTotal(item))} ${cur.symbol}` : undefined,
        prevPercent: line.prevProgressPercent, newPercent: line.newProgressPercent,
        currentSlicePercent: Math.max(0, Math.round((line.newProgressPercent - line.prevProgressPercent) * 100) / 100),
        value: `${fmt(line.lineValueMinor)} ${cur.symbol}`,
      }
    })
    // البند 2: مستخلص التكلفة + هامش — تفصيل الفئات بدل بنود BOQ، والسقف بدل قيمة العقد في نسبة الإنجاز
    const cp = ex.costPlus
    const costPlus = cp ? {
      asOfDate: cp.asOfDate,
      rows: cp.categories.map((row) => ({ label: row.label, costsCount: row.costsCount, eligible: `${fmt(row.eligibleMinor)} ${cur.symbol}`, markupPercent: row.marginPercent, markup: `${fmt(row.markupMinor)} ${cur.symbol}`, billable: `${fmt(row.billableMinor)} ${cur.symbol}` })),
      eligibleTotal: `${fmt(cp.eligibleMinor)} ${cur.symbol}`, markupTotal: `${fmt(cp.markupMinor)} ${cur.symbol}`,
      cap: cp.capMinor != null ? `${fmt(cp.capMinor)} ${cur.symbol}` : null, capApplied: cp.capAppliedMinor > 0 ? `${fmt(cp.capAppliedMinor)} ${cur.symbol}` : null,
      cumulative: `${fmt(cp.cappedBillableMinor)} ${cur.symbol}`, priorClaimed: `${fmt(cp.priorClaimedMinor)} ${cur.symbol}`,
    } : undefined
    const common = {
      shopName: settings.setup.shopName || 'مقاولات', extractNumber: ex.extractNumber, dateIso: ex.date,
      projectName: project.nameAr, projectCode: project.code, clientName: client?.nameAr || project.clientName || 'الجهة المالكة',
      contractValue: cp
        ? (cp.capMinor != null ? `سقف تعاقدي ${fmt(cp.capMinor)} ${cur.symbol}` : project.contractValueMinor > 0 ? `${fmt(project.contractValueMinor)} ${cur.symbol} (تقديرية — عقد تكلفة + هامش)` : '')
        : project.contractValueMinor > 0 ? `${fmt(project.contractValueMinor)} ${cur.symbol}` : '', description: ex.description,
      previousGross: `${fmt(previous)} ${cur.symbol}`, currentGross: `${fmt(ex.totals.grossMinor)} ${cur.symbol}`, cumulativeGross: `${fmt(cumulative)} ${cur.symbol}`,
      progressPercent: cp
        ? (cp.capMinor != null ? Math.round(cumulative / cp.capMinor * 10000) / 100 : null)
        : project.contractValueMinor > 0 ? Math.round(cumulative / project.contractValueMinor * 10000) / 100 : null,
      vat: ex.totals.vatMinor > 0 ? `${fmt(ex.totals.vatMinor)} ${cur.symbol}` : '', retention: ex.totals.retentionMinor > 0 ? `${fmt(ex.totals.retentionMinor)} ${cur.symbol}` : '',
      retentionPercent: project.retentionPercent, advanceRecovery: ex.advanceRecoveryMinor ? `${fmt(ex.advanceRecoveryMinor)} ${cur.symbol}` : '',
      due: `${fmt(ex.totals.dueMinor - (ex.advanceRecoveryMinor ?? 0))} ${cur.symbol}`, payment: ex.payment, currencySymbol: cur.symbol, isFinal: ex.isFinal,
      projectHasRefunds: data.projectExtracts.some(row => row.projectId === project.id && (row.refundedMinor ?? 0) > 0), lines, costPlus,
    }
    return variant === 'engineering' ? renderExtractHtml(common) : renderExtractClientInvoiceHtml({ ...common, shopPhone: settings.setup.phone, shopAddress: [settings.setup.city, settings.setup.street].filter(Boolean).join(' — '), shopTaxId: settings.einvoice.taxNumber, contractNumber: project.contractNumber, clientPhone: client?.phone, clientTaxId: client?.taxNumber })
  }
  try { openPrintPreview({ html: build(), rebuild: build, wide: true, title: variant === 'engineering' ? 'معاينة المستخلص الهندسي' : 'معاينة فاتورة المستخلص للعميل' }) }
  catch (error) { notify(error instanceof Error ? error.message : 'تعذرت معاينة المستخلص', 'error') }
}

export function ProjectsPage() {
  const navigate = useNavigate()
  const {
    projects, projectExtracts, projectCosts, retentionReleases, journal, changeOrders, customers, suppliers, employees, boqItems, paymentTerminals, paymentTerminalTransactions, clientAdvances, clientAdvanceRefunds, activeBranchId, projectSurveys, projectCloseouts, projectExtractDrafts,
    addProject, addProjectWithBoq, addProjectExtract, getProjectProfit, refundClientAdvance,
    advancedInvoiceDrafts, upsertAdvancedInvoiceDraft, deleteAdvancedInvoiceDraft,
    getAdvanceBalance, refundProjectExtract, finalExtractReopenEnabled, getFinalExtractLock,
    staffCommissions, addStaffCommission, editProjectExtract, sales, purchases, appUsers, currentUserId, roleOverrides, customRoles, projectBudgets, projectTasks, quotations, subContracts, custodyFiles,
    ensureServiceItemForFreeLine, previewLegacyProjectCustomer, resolveLegacyProjectCustomer, previewMissingProjectCustomerBackup, restoreMissingProjectCustomerBackup,
  } = useDataStore()
  const { setup } = useAppStore()
  const toast = useToast()
  const currentUser = appUsers.find(user => user.id === currentUserId && user.active)
  const canDeleteProject = currentUserId == null || (!!currentUser && effectivePermissionsFor(currentUser, rolesWithOverrides(roleOverrides, customRoles, setup.activityId)).has('contracting.project.delete'))
  const cur = useMemo(
    () => (setup.countryCode && getCountry(setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' },
    [setup.countryCode],
  )
  const fmt = (m: number) => formatMinor(m, cur, false)

  const [statusChange, setStatusChange] = useState<{ project: Project; next: ProjectOperationalStatus; branch: number | null; user: number | null } | null>(null)
  const [statusReason, setStatusReason] = useState('')
  const [statusBusy, setStatusBusy] = useState(false)
  const statusPending = useRef(false)
  const statusLabels: Record<ProjectOperationalStatus, string> = { running: 'جاري', on_hold: 'مؤجل', cancelled: 'ملغي', finished: 'منتهي' }
  const changeOperationalStatus = async () => {
    if (!statusChange || statusPending.current) return
    statusPending.current = true; setStatusBusy(true)
    let changed = false
    try {
      await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        const data = useRawDataStore.getState()
        if (data.activeBranchId !== statusChange.branch || data.currentUserId !== statusChange.user) throw new Error('تغير المستخدم أو الفرع — أعد مراجعة الحالة')
        const live = data.projects.filter(row => row.id === statusChange.project.id)
        if (live.length !== 1 || live[0].status !== statusChange.project.status || (live[0].operationalStatus ?? 'running') !== (statusChange.project.operationalStatus ?? 'running') || JSON.stringify(live[0].operationalStatusHistory ?? []) !== JSON.stringify(statusChange.project.operationalStatusHistory ?? [])) throw new Error('تغيرت حالة المشروع منذ عرض التأكيد — أعد مراجعتها')
        data.setProjectOperationalStatus({ projectId: statusChange.project.id, expected: statusChange.project.operationalStatus ?? 'running', status: statusChange.next, reason: statusReason })
        changed = true
      })
      setStatusChange(null); setStatusReason('')
      toast.show(`حُدثت حالة التنفيذ إلى «${statusLabels[statusChange.next]}»`)
    } catch (error) {
      if (changed) { setStatusChange(null); toast.show('تغيرت الحالة محلياً لكن تعذر تأكيد الحفظ — أعد تحميل المشروع وراجعه قبل المحاولة', 'error') }
      else toast.show(error instanceof Error ? error.message : 'تعذر تغيير الحالة', 'error')
    } finally { statusPending.current = false; setStatusBusy(false) }
  }

  /* مشروع جديد */
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null)
  const [deleteProjectReason, setDeleteProjectReason] = useState('')
  const [deleteProjectPin, setDeleteProjectPin] = useState('')
  const [deletingProject, setDeletingProject] = useState(false)
  const [deleteProjectFingerprint, setDeleteProjectFingerprint] = useState('')
  const projectDeletionPending = useRef(false)
  const confirmProjectDeletion = async () => {
    if (!projectToDelete || projectDeletionPending.current) return
    projectDeletionPending.current = true; setDeletingProject(true)
    let committed = false
    try {
      await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, async () => {
        await useRawDataStore.getState().deleteUnpostedProject(projectToDelete.id, deleteProjectReason, deleteProjectFingerprint, deleteProjectPin)
        committed = true
      })
      setProjectToDelete(null); setDeleteProjectPin('')
      toast.show('حُذف المشروع غير المرحّل وسُجل السبب')
    } catch (error) {
      if (committed) { setProjectToDelete(null); setDeleteProjectPin('') }
      toast.show(committed ? 'نُفذ الحذف محلياً لكن تعذر تأكيد الحفظ؛ راجع الحالة قبل أي محاولة أخرى' : (error as Error).message, 'error')
    } finally { projectDeletionPending.current = false; setDeletingProject(false) }
  }
  const [open, setOpen] = useState(false)
  const [projectAdvanced, setProjectAdvanced] = useState(false)
  const [nameAr, setNameAr] = useState('')
  const [clientName, setClientName] = useState('')
  const [clientId, setClientId] = useState('') // يحدد صاحب ذمم مستخلصات المشروع
  const [contractValue, setContractValue] = useState('')
  const [retention, setRetention] = useState('0')
  const [startDate, setStartDate] = useState(todayLocalIso())
  const [notes, setNotes] = useState('')
  /* بيانات تشغيلية موسعة (أمر التعديل: نماذج احترافية) — اختيارية */
  const [contractNumber, setContractNumber] = useState('')
  const [location, setLocation] = useState('')
  const [expectedEnd, setExpectedEnd] = useState('')
  const [managerId, setManagerId] = useState('')
  const [engineerName, setEngineerName] = useState('')
  const [tags, setTags] = useState('')
  /* §92: مسودات المشروع (kind='project') + مراجعة قبل الإنشاء — مثل فاتورة الأعلاف */
  const [projDraftsOpen, setProjDraftsOpen] = useState(false)
  const [projDraftId, setProjDraftId] = useState<string>(() => crypto.randomUUID())
  const [projChecksOpen, setProjChecksOpen] = useState(false)

  /* البند العالمي (طلب المالك): المشروع يُنشأ بجدول كميات BOQ —
     قيمة العقد تُحسب من مجموع البنود (كمية × سعر) لا تُكتب يدوياً */
  interface BoqDraft { code: string; nameAr?: string; notes?: string; descriptionAr: string; unit: string; qty: string; unitPrice: string; estCost: string; sectionId?: string | null }
  const emptyBoqLine = (sectionId: string | null = null): BoqDraft => ({ code: '', nameAr: '', notes: '', descriptionAr: '', unit: 'م2', qty: '', unitPrice: '', estCost: '', sectionId })
  const [boqDraft, setBoqDraft] = useState<BoqDraft[]>(() => Array.from({ length: 5 }, () => emptyBoqLine()))
  const [boqSections, setBoqSections] = useState<{ id: string; nameAr: string }[]>([])
  const [collapsedSections, setCollapsedSections] = useState<string[]>([])
  const [deletingSection, setDeletingSection] = useState<string | null>(null)
  const patchBoqLine = (i: number, patch: Partial<BoqDraft>) =>
    setBoqDraft((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)))
  const isValidBoqLine = (l: BoqDraft) => !!(l.descriptionAr.trim() || l.nameAr?.trim()) && !!l.qty.trim() && !!l.unitPrice.trim() && Number.isFinite(Number(l.qty)) && Number(l.qty) > 0 && Number.isFinite(Number(l.unitPrice)) && Number(l.unitPrice) >= 0
  const validBoqLines = boqDraft.filter(isValidBoqLine)
  const incompleteBoqLines = boqDraft.filter(l => (l.code.trim() || l.nameAr?.trim() || l.notes?.trim() || l.descriptionAr.trim() || l.qty.trim() || l.unitPrice.trim() || l.estCost.trim()) && !isValidBoqLine(l))
  const boqTotalMinor = validBoqLines.reduce((a, l) => a + Math.round(Number(l.qty) * toMinor(l.unitPrice, cur.decimals)), 0)
  // نمط الإدخال: بنود (الافتراضي العالمي) أو قيمة إجمالية (عقود المقطوعية بلا جدول)
  const [valueMode, setValueMode] = useState<'boq' | 'manual'>('boq')
  /* البند 5: العقد الشامل للضريبة يُفكّ عند الإدخال (المخزَّن هو الصافي دائماً)، وأساس الاعتراف
     بالإيراد (IFRS 15) يُختار صراحة بدليل من العقد — لا يُستنتج من القيود ولا يُخمَّن. */
  const [contractVatInclusive, setContractVatInclusive] = useState<string>('')
  const [recognition, setRecognition] = useState<'' | RevenueRecognitionBasis>('')
  const [contractType, setContractType] = useState<'' | ContractType>('')
  const [quantityTolerance, setQuantityTolerance] = useState('0')
  /* البند 2: عقد «تكلفة + هامش» — هامش لكل فئة تكلفة وسقف اختياري (تُقرأ لنوع cost_plus فقط) */
  const [costPlusMargins, setCostPlusMargins] = useState<CostPlusMarginInputs>(emptyCostPlusMarginInputs)
  const [costPlusCeiling, setCostPlusCeiling] = useState('')
  const [recognitionEvidence, setRecognitionEvidence] = useState('')
  const contractGrossMinor = valueMode === 'boq' ? boqTotalMinor : toMinor(contractValue, cur.decimals)
  const effectiveContractMinor = contractVatInclusive === ''
    ? contractGrossMinor
    : (contractGrossMinor > 0 && CONTRACT_VAT_PERCENTS.includes(Number(contractVatInclusive) as 0 | 5 | 15) ? netFromInclusiveVat(contractGrossMinor, Number(contractVatInclusive)) : 0)

  /* §92: أخطاء مانعة وتحذيرات قبل إنشاء المشروع — لوحة مثل فاتورة الأعلاف */
  const projectIssues: PrePostIssue[] = [
    ...(nameAr.trim() === '' ? [{ id: 'name', level: 'blocking' as const, text: 'اسم المشروع مطلوب' }] : []),
    ...(valueMode === 'boq' && boqSections.some(section => !section.nameAr.trim()) ? [{ id: 'section-name', level: 'blocking' as const, text: 'أدخل اسماً لكل قسم في جدول الكميات أو احذفه' }] : []),
    ...(valueMode === 'boq' && incompleteBoqLines.length ? [{ id: 'boq-incomplete', level: 'blocking' as const, text: 'أكمل أو احذف بنود جدول الكميات غير المكتملة قبل الإنشاء' }] : []),
    ...(valueMode === 'boq' && boqDraft.some(line => line.sectionId != null && !boqSections.some(section => section.id === line.sectionId)) ? [{ id: 'section-missing', level: 'blocking' as const, text: 'يوجد بند مرتبط بقسم مفقود — راجع المسودة' }] : []),
    ...(!clientId ? [{ id: 'client', level: 'warning' as const, text: 'المشروع بلا سجل عميل مرتبط — اسم الجهة وحده لا يربط المستخلصات بكشف العميل' }] : []),
    ...(valueMode === 'boq' && validBoqLines.length === 0
      ? [{ id: 'boq-empty', level: 'blocking' as const, text: 'أدخل بند جدول كميات واحداً على الأقل (وصف + كمية + سعر) — أو بدّل إلى «قيمة إجمالية»' }]
      : []),
    ...(valueMode === 'manual' && effectiveContractMinor <= 0
      ? [{ id: 'value', level: 'blocking' as const, text: 'قيمة العقد الإجمالية مطلوبة (أكبر من صفر)' }]
      : []),
    ...(valueMode === 'boq' && boqTotalMinor <= 0 && validBoqLines.length > 0
      ? [{ id: 'boq-zero', level: 'blocking' as const, text: 'بنود الجدول لا تنتج قيمة عقد — راجع الكميات والأسعار' }]
      : []),
    ...(expectedEnd && expectedEnd < startDate
      ? [{ id: 'dates', level: 'warning' as const, text: 'تاريخ التسليم المتوقع يسبق تاريخ البدء' }]
      : []),
    ...boqDraft.filter((l) => l.descriptionAr.trim() && Number(l.qty) > 0 && Number(l.unitPrice) === 0).map((l) => ({
      id: `free:${l.code || l.descriptionAr.slice(0, 20)}`, level: 'warning' as const, text: `البند «${l.descriptionAr.slice(0, 30)}» بسعر صفر`,
    })),
  ]
  const projectBlocking = projectIssues.filter((issue) => issue.level === 'blocking').length

  const saveProjectDraft = () => {
    const draft = upsertAdvancedInvoiceDraft({
      id: projDraftId, kind: 'project',
      name: `مسودة مشروع — ${nameAr.trim() || 'بلا اسم'}`,
      payload: JSON.stringify({ nameAr, clientName, clientId, contractValue, retention, startDate, notes, contractNumber, location, expectedEnd, managerId, engineerName, tags, valueMode, boqDraft, boqSections, contractVatInclusive, recognition, recognitionEvidence, contractType, quantityTolerance, costPlusMargins, costPlusCeiling }),
    })
    toast.show(`حُفظت مسودة المشروع ${new Date(draft.updatedAt).toLocaleTimeString('ar-EG')} ✓`)
  }
  const applyProjectDraft = (draft: { id: string; payload: string }) => {
    try {
      const d = JSON.parse(draft.payload)
      setProjDraftId(draft.id)
      setNameAr(d.nameAr ?? ''); setClientName(d.clientName ?? ''); setClientId(d.clientId ?? ''); setContractValue(d.contractValue ?? '')
      setRetention(d.retention ?? '0'); setStartDate(d.startDate ?? todayLocalIso()); setNotes(d.notes ?? '')
      setContractNumber(d.contractNumber ?? ''); setLocation(d.location ?? ''); setExpectedEnd(d.expectedEnd ?? ''); setManagerId(d.managerId ?? ''); setEngineerName(d.engineerName ?? ''); setTags(d.tags ?? '')
      setContractVatInclusive(typeof d.contractVatInclusive === 'string' ? d.contractVatInclusive : ''); setRecognition(d.recognition === 'over_time' || d.recognition === 'point_in_time' ? d.recognition : ''); setRecognitionEvidence(typeof d.recognitionEvidence === 'string' ? d.recognitionEvidence : '')
      setContractType(d.contractType === 'unit_rate' || d.contractType === 'lump_sum' || d.contractType === 'cost_plus' ? d.contractType : ''); setQuantityTolerance(typeof d.quantityTolerance === 'string' ? d.quantityTolerance : '0')
      setCostPlusMargins({ ...emptyCostPlusMarginInputs(), ...(d.costPlusMargins && typeof d.costPlusMargins === 'object' ? d.costPlusMargins : {}) }); setCostPlusCeiling(typeof d.costPlusCeiling === 'string' ? d.costPlusCeiling : '')
      setValueMode(d.valueMode ?? 'boq'); setBoqDraft(d.boqDraft?.length ? d.boqDraft : [emptyBoqLine()]); setBoqSections(Array.isArray(d.boqSections) ? d.boqSections : []); setCollapsedSections([]); setDeletingSection(null)
      setProjectAdvanced(true)
      setOpen(true)
      toast.show('استُعيدت مسودة المشروع — أكمل وأنشئه ✓')
    } catch { toast.show('تعذر قراءة المسودة المحفوظة', 'error') }
  }

  const saveProject = () => {
    /* §92: المانع يفتح لوحة المراجعة بدل رسالة مبعثرة — نمط فاتورة الأعلاف */
    if (projectBlocking > 0) { setProjChecksOpen(true); return }
    try {
      if (valueMode === 'boq' && validBoqLines.length === 0) throw new Error('أدخل بند جدول كميات واحداً على الأقل (وصف + كمية + سعر) — أو بدّل إلى «قيمة إجمالية»')

      const projectInput = {
        nameAr: nameAr.trim(), clientName: clientName.trim(),
        clientId: clientId ? Number(clientId) : null,
        contractValueMinor: effectiveContractMinor,
        ...(contractVatInclusive !== '' ? { contractGrossMinor: contractGrossMinor, contractVatPercent: Number(contractVatInclusive) } : {}),
        ...(recognition ? { revenueRecognition: recognition, revenueRecognitionEvidence: recognitionEvidence.trim() } : {}),
        contractType: contractType || null, quantityTolerancePercent: contractType === 'unit_rate' ? (Number(quantityTolerance) || 0) : 0,
        costPlusMargins: contractType === 'cost_plus' ? parseCostPlusMarginsInput(costPlusMargins) : null,
        costPlusCeilingMinor: contractType === 'cost_plus' && costPlusCeiling.trim() ? toMinor(costPlusCeiling, cur.decimals) : null,
        retentionPercent: Number(retention) || 0, startDate, notes: notes.trim(),
        contractNumber: contractNumber.trim(), location: location.trim(),
        expectedEndDate: expectedEnd, managerEmployeeId: managerId ? Number(managerId) : null, engineerName: engineerName.trim(),
        tags: tags.split('،').map((t) => t.trim()).filter(Boolean),
        boqSections: valueMode === 'boq' ? boqSections.map(section => ({ ...section, nameAr: section.nameAr.trim() })) : [],
      }
      // المشروع وجميع بنوده يُحفظون في تحديث واحد بعد التحقق الكامل.
      const p = valueMode === 'boq'
        ? addProjectWithBoq(projectInput, [...validBoqLines].sort((a, b) => (a.sectionId == null ? -1 : boqSections.findIndex(s => s.id === a.sectionId)) - (b.sectionId == null ? -1 : boqSections.findIndex(s => s.id === b.sectionId))).map((l, idx) => ({
            sectionId: l.sectionId ?? null, code: l.code.trim() || String(idx + 1),
            nameAr: l.nameAr?.trim() || undefined, notes: l.notes?.trim() || undefined, descriptionAr: l.descriptionAr.trim() || l.nameAr?.trim() || '', unit: l.unit.trim() || 'مقطوعية',
            qty: Number(l.qty), unitPriceMinor: toMinor(l.unitPrice, cur.decimals),
            estCostMinor: l.estCost ? toMinor(l.estCost, cur.decimals) : 0,
          })))
        : addProject(projectInput)
      deleteAdvancedInvoiceDraft(projDraftId)
      setProjDraftId(crypto.randomUUID())
      toast.show(`أُنشئ المشروع ${p.code}${valueMode === 'boq' ? ` بجدول كميات من ${validBoqLines.length} بند — قيمة العقد ${fmt(effectiveContractMinor)}` : ''} ✅`)
      setOpen(false); setNameAr(''); setClientName(''); setClientId(''); setContractValue(''); setRetention('0'); setNotes('')
      setContractNumber(''); setLocation(''); setExpectedEnd(''); setManagerId(''); setEngineerName(''); setTags(''); setBoqDraft(Array.from({ length: 5 }, () => emptyBoqLine())); setBoqSections([]); setCollapsedSections([]); setDeletingSection(null); setValueMode('boq'); setContractVatInclusive(''); setRecognition(''); setRecognitionEvidence('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  /* مستخلص */
  const [extractFor, setExtractFor] = useState<Project | null>(null)
  const [exGross, setExGross] = useState('')
  const [exDate, setExDate] = useState(todayLocalIso())
  const [exDesc, setExDesc] = useState('')
  const [exPayment, setExPayment] = useState<'cash' | 'credit'>('credit')
  const [exTreasury, setExTreasury] = useState(() => getEffectiveActiveBranch(useRawDataStore.getState())?.treasuryCode ?? '1101')
  const [exTerminal, setExTerminal] = useState<TerminalPaymentDraft>({ terminalId: '', providerReference: '', cardLast4: '' })
  const [exVat, setExVat] = useState(true)
  const [exRecovery, setExRecovery] = useState('')
  /* المستخلص البندي (AccFlex): نسب تنفيذ تراكمية لكل بند BOQ — قيمة الشريحة تُحسب تلقائياً */
  const [exMode, setExMode] = useState<'lines' | 'gross' | 'cost_plus'>('gross')
  const [exFinal, setExFinal] = useState(false)
  const [exLines, setExLines] = useState<Record<number, string>>({}) // boqItemId → النسبة الجديدة كنص
  const [exEntryKind, setExEntryKind] = useState<'quantity' | 'percent'>('quantity')
  const [exQtyMode, setExQtyMode] = useState<QuantityEntryMode>('current')
  const [exQty, setExQty] = useState<QuantityDraft>({})
  const [exAcceptEstimate, setExAcceptEstimate] = useState(false)
  const [exConfirmedFinal, setExConfirmedFinal] = useState('')
  /* §94: مراجعة المستخلص الصادر (وثيقة كاملة) وتعديله (قيد عاكس + إعادة بناء) */
  const [viewExtract, setViewExtract] = useState<(typeof projectExtracts)[number] | null>(null)
  const [editingExtract, setEditingExtract] = useState<(typeof projectExtracts)[number] | null>(null)
  const [exReason, setExReason] = useState('')
  const extractBoq = useMemo(() => (extractFor ? boqItems.filter((b) => b.projectId === extractFor.id) : []), [boqItems, extractFor])
  /** النسبة المفوترة سابقاً لبند: تُقرأ من المستخلصات السابقة للمشروع (أو من المستخلص الجاري تعديله) حتى لا يمنع شريط تقدم الموقع إصدار مستخلص جزئي */
  const exPrevPct = (b: { id: number; progressPercent: number }) => {
    if (editingExtract) return editingExtract.lines?.find((l) => l.boqItemId === b.id)?.prevProgressPercent ?? 0
    if (!extractFor) return 0
    return projectExtracts
      .filter((ex) => ex.projectId === extractFor.id)
      .reduce((max, ex) => {
        const l = ex.lines?.find((x) => x.boqItemId === b.id)
        return l && l.newProgressPercent > max ? l.newProgressPercent : max
      }, 0)
  }
  const exLinesPreview = useMemo(() => {
    const rows = extractBoq.map((b) => {
      const prev = editingExtract
        ? (editingExtract.lines?.find((l) => l.boqItemId === b.id)?.prevProgressPercent ?? 0)
        : !extractFor
          ? 0
          : projectExtracts
              .filter((ex) => ex.projectId === extractFor.id)
              .reduce((max, ex) => {
                const l = ex.lines?.find((x) => x.boqItemId === b.id)
                return l && l.newProgressPercent > max ? l.newProgressPercent : max
              }, 0)
      const raw = exLines[b.id]
      const np = raw === undefined || raw === '' ? null : Number(raw)
      const total = Math.round(b.qty * b.unitPriceMinor)
      const slice = np !== null && Number.isFinite(np) && np > prev && np <= 100 ? Math.round((total * (np - prev)) / 100) : 0
      return { boq: b, prevPercent: prev, newPercent: np, sliceMinor: slice }
    })
    return { rows, grossMinor: rows.reduce((sum, row) => sum + row.sliceMinor, 0) }
  }, [extractBoq, exLines, editingExtract, extractFor, projectExtracts])
  const exHistory = projectExtracts.filter(ex => ex.projectId === extractFor?.id && (!editingExtract || ex.id < editingExtract.id))
  const exTolerance = extractFor ? projectQuantityTolerancePercent(extractFor) : 0
  const exQtyPreview = quantityDraftPreview(extractBoq, exHistory, exQty, exQtyMode, exAcceptEstimate, exTolerance)
  const exCostPlus = useCostPlusPreview(extractFor && exMode === 'cost_plus' ? extractFor.id : null, exDate || todayLocalIso(), editingExtract && exMode === 'cost_plus' ? editingExtract.id : null)
  const exEffectiveGross = exMode === 'cost_plus' ? Math.max(0, exCostPlus.breakdown?.currentMinor ?? 0) : exMode === 'lines' ? (exEntryKind === 'quantity' ? exQtyPreview.grossMinor : exLinesPreview.grossMinor) : toMinor(exGross, cur.decimals)
  const exFinalSignature = JSON.stringify({ basis: extractFor ? projectExtractFingerprint({ activeBranchId, projects, boqItems, projectExtracts, projectSurveys, projectCloseouts, projectExtractDrafts, clientAdvances, changeOrders }, extractFor.id) : null, exMode, exEntryKind, exQtyMode, exQty, exAcceptEstimate, exLines, exGross, exDate, exVat, vatPercent: setup.vatPercent, exPayment, exTreasury, exTerminal, exRecovery, exFinal })
  const applyPartialSlicePercent = (slicePct: number) => {
    setExEntryKind('percent')
    if (!extractFor) return
    if (exMode === 'lines' && extractBoq.length > 0) {
      const next: Record<number, string> = {}
      for (const b of extractBoq) {
        const prev = exPrevPct(b)
        if (prev < 100) {
          const target = slicePct >= 100 ? 100 : Math.min(100, Math.round((prev + slicePct) * 100) / 100)
          if (target > prev) next[b.id] = String(target)
        }
      }
      setExLines(next)
      setExFinal(slicePct >= 100)
    } else {
      const pr = reviewedProfit(extractFor.id)
      if (!pr) { toast.show('يلزم مراجعة المستخلصات وتكاليف المشروع ومرتجعات الشراء وتوزيعات الرواتب قبل حساب النسبة', 'error'); return }
      const remaining = Math.max(0, extractFor.contractValueMinor - pr.extractedMinor)
      const base = remaining > 0 ? remaining : extractFor.contractValueMinor
      const sliceMinor = slicePct >= 100 ? base : Math.round(( extractFor.contractValueMinor * slicePct) / 100)
      setExGross(formatMinor(Math.min(base > 0 ? base : sliceMinor, sliceMinor), cur, false))
      setExFinal(slicePct >= 100)
    }
  }
  /** فتح محرر المستخلص محمّلاً بقيمه الصادرة — التعديل يعكس قيده ويعيد البناء بنفس الرقم */
  const openExtractEditor = (ex: (typeof projectExtracts)[number]) => {
    const prj = projects.find((p) => p.id === ex.projectId)
    if (!prj) return
    setViewExtract(null)
    setEditingExtract(ex); setExDate(ex.date.slice(0, 10))
    const usesQuantity = !!ex.lines?.some(line => line.newExecutedQty != null)
    setExEntryKind(usesQuantity ? 'quantity' : 'percent'); setExQtyMode('cumulative'); setExQty(Object.fromEntries((ex.lines ?? []).filter(line => line.newExecutedQty != null).map(line => [line.boqItemId, String(line.newExecutedQty)]))); setExAcceptEstimate(false); setExConfirmedFinal('')
    setExtractFor(prj)
    setExDesc(ex.description)
    setExPayment(ex.payment)
    setExTreasury(getEffectiveActiveBranch(useRawDataStore.getState())?.treasuryCode ?? '1101')
    setExVat(ex.totals.vatMinor > 0)
    setExRecovery(ex.advanceRecoveryMinor ? formatMinor(ex.advanceRecoveryMinor, cur, false) : '')
    setExFinal(!!ex.isFinal)
    setExReason('')
    if (ex.costPlus) {
      // البند 2: مستخلص التكلفة + هامش يُعدَّل بإعادة احتسائه من التكاليف — لا مبلغ ولا بنود
      setExMode('cost_plus')
    } else if (ex.lines?.length) {
      setExMode('lines')
      setExLines(Object.fromEntries(ex.lines.map((l) => [l.boqItemId, String(l.newProgressPercent)])))
    } else {
      setExMode('gross')
      setExGross(formatMinor(ex.totals.grossMinor, cur, false))
    }
  }

  // مستخلص آجل فوق حد ائتمان عميل المشروع — تجاوز باعتماد مدير
  const creditApproval = useSupervisorApproval('sales.credit.override')

  /* ─── معاينة المستندين بمحرك قوالب الفواتير (طلب المالك: نافذة مثل نافذة الفاتورة) ─── */
  const printSwitches = usePrintSwitches()
  /** معاينة مستند قبل إنشائه: تعرض في النافذة الحرة أو تطبع صامتة حسب المفاتيح الثلاثة */
  const previewDraftDoc = (model: ReturnType<typeof buildSimpleDocModel>, title: string, templateHint?: InvoiceTemplate) => {
    const template: InvoiceTemplate = templateHint ?? (printSwitches.cashierPrint ? 'thermal' : 'a4')
    const live = useAppStore.getState().receipt
    if (!printSwitches.silentPrint) {
      openPrintPreview({
        html: buildModelHtml(model, cur, live, template),
        wide: template !== 'thermal',
        title,
        rebuild: () => { const r = useAppStore.getState().receipt; return buildModelHtml(model, cur, r, template) },
      })
      return
    }
    printModelWithTemplate(model, cur, live, template)
  }
  /** نموذج طباعة مشروع جديد: بنود جدول الكميات وقيمة العقد — كوثيقة تعاقدية قبل الإنشاء */
  const buildProjectDraftModel = () => buildSimpleDocModel({
    docTitle: valueMode === 'boq' ? 'مستند مشروع — جدول كميات' : 'مستند مشروع — مقطوعية',
    invoiceNumber: 'مسودة',
    refCode: 'PRJ-DRAFT',
    dateIso: startDate,
    partyLabel: clientName.trim() || 'عميل غير محدد',
    paymentLabel: `محتجز ضمان ${Number(retention) || 0}٪${expectedEnd ? ` · التسليم المتوقع ${expectedEnd}` : ''}`,
    rows: validBoqLines.map((l) => ({ nameAr: `${boqSections.find(section => section.id === l.sectionId)?.nameAr ? `${boqSections.find(section => section.id === l.sectionId)?.nameAr} — ` : ''}${l.code.trim() || '—'} — ${l.descriptionAr.trim() || l.nameAr?.trim() || ''} (${l.unit.trim() || 'مقطوعية'})`, qty: Number(l.qty), unitPriceMinor: toMinor(l.unitPrice, cur.decimals), totalMinor: Math.round(Number(l.qty) * toMinor(l.unitPrice, cur.decimals)) })),
    totalMinor: effectiveContractMinor,
    paidMinor: 0,
    operatorName: setup.ownerName ?? 'المالك',
    settings: useAppStore.getState().receipt,
    extraFooter: [notes.trim(), location.trim() && `الموقع: ${location.trim()}`].filter(Boolean).join(' · ') || undefined,
  })
  /** نموذج طباعة المستخلص قبل تسجيله: شرائح البنود أو المبلغ الإجمالي، والمحتجز والمستحق في التذييل */
  const buildExtractDraftModel = () => {
    if (!extractFor) throw new Error('لا مشروع')
    const grossMinor = exEffectiveGross
    const vatMinor = Math.round((grossMinor * (exVat ? setup.vatPercent : 0)) / 100)
    const retentionMinor = Math.round((grossMinor * extractFor.retentionPercent) / 100)
    const recoveryMinor = exRecovery ? toMinor(exRecovery, cur.decimals) : 0
    const dueMinor = grossMinor + vatMinor - retentionMinor - recoveryMinor
    return buildSimpleDocModel({
      docTitle: exFinal ? 'مستخلص ختامي — أعمال منفذة' : 'مستخلص أعمال منفذة',
      invoiceNumber: 'مسودة',
      refCode: `PRX-${extractFor.code}`,
      dateIso: exDate,
      partyLabel: extractFor.clientName || 'الجهة المالكة',
      paymentLabel: `${exPayment === 'cash' ? 'تحصيل فوري' : 'آجل (مستحق على العميل)'} · المستحق ${formatMinor(dueMinor, cur, false)} ${cur.symbol}`,
      rows: exMode === 'lines' && exEntryKind === 'quantity'
        ? exQtyPreview.computed.map(r => ({ nameAr: `${r.code} — ${r.descriptionAr} (سابق ${r.prevExecutedQty}، جاري ${((r.newExecutedQty ?? 0) - (r.prevExecutedQty ?? 0)).toFixed(3)}، تراكمي ${r.newExecutedQty}${r.previousQtyEstimated ? '، السابق تقديري' : ''})`, qty: 1, unitPriceMinor: r.lineValueMinor, totalMinor: r.lineValueMinor }))
        : exMode === 'lines' && extractBoq.length > 0
        ? exLinesPreview.rows.filter((r) => r.sliceMinor > 0).map((r) => ({ nameAr: `${r.boq.code} — ${r.boq.descriptionAr} (${r.newPercent ?? r.boq.progressPercent}٪ تراكمي)`, qty: 1, unitPriceMinor: r.sliceMinor, totalMinor: r.sliceMinor }))
        : grossMinor > 0 ? [{ nameAr: exDesc.trim() || 'قيمة الأعمال المنفذة', qty: 1, unitPriceMinor: grossMinor, totalMinor: grossMinor }] : [],
      totalMinor: dueMinor,
      paidMinor: exPayment === 'cash' ? dueMinor : 0,
      operatorName: setup.ownerName ?? 'المالك',
      settings: useAppStore.getState().receipt,
      extraFooter: [
        `مشروع: ${extractFor.nameAr} (${extractFor.code})`,
        `الأعمال: ${formatMinor(grossMinor, cur, false)}${vatMinor > 0 ? ` · ض.ق.م ${formatMinor(vatMinor, cur, false)}` : ''}`,
        `محتجز ${extractFor.retentionPercent}٪: ${formatMinor(retentionMinor, cur, false)}`,
        recoveryMinor > 0 ? `استرداد دفعة مقدمة: ${formatMinor(recoveryMinor, cur, false)}` : '',
      ].filter(Boolean).join(' · '),
    })
  }

  const extractCommitPending = useRef(false)
  const saveExtract = async (creditLimitOverrideBy?: string) => {
    if (!extractFor || extractCommitPending.current) return
    extractCommitPending.current = true
    try {
      if (exFinal && exConfirmedFinal !== exFinalSignature) throw new Error('راجع الحصر الختامي وأكد عدم إصدار مستخلص لاحق')
      if (exMode === 'cost_plus' && (exCostPlus.breakdown?.currentMinor ?? 0) <= 0) throw new Error('لا تكاليف مؤهلة جديدة — لا يُعدَّل المستخلص بقيمة صفر')
      if (exMode === 'lines' && exEntryKind === 'quantity' && exQtyPreview.error) throw new Error(exQtyPreview.error)
      const linesInput = exMode === 'lines' && exEntryKind === 'percent'
        ? Object.entries(exLines)
            .filter(([, v]) => v !== '')
            .map(([id, v]) => ({ boqItemId: Number(id), newProgressPercent: Number(v) }))
            .filter((l) => {
              const b = extractBoq.find((x) => x.id === l.boqItemId)
              return b ? l.newProgressPercent > exPrevPct(b) : false
            })
        : undefined
      const terminal = paymentTerminals.find((row) => row.id === exTerminal.terminalId)
      const ex = await withProjectExtractCommit(extractFor.id, projectExtractFingerprint({ activeBranchId, projects, boqItems, projectExtracts, projectSurveys, projectCloseouts, projectExtractDrafts, clientAdvances, changeOrders }, extractFor.id), () => addProjectExtract({
        projectId: extractFor.id, date: exDate,
        grossMinor: exMode === 'gross' ? toMinor(exGross, cur.decimals) : undefined,
        extractLines: linesInput,
        extractQtyLines: exMode === 'lines' && exEntryKind === 'quantity' ? exQtyPreview.inputs : undefined,
        costPlus: exMode === 'cost_plus' ? true : undefined,
        acceptEstimatedPrior: exAcceptEstimate,
        vatPercent: exVat ? setup.vatPercent : 0, payment: exPayment, description: exDesc.trim(), treasury: terminal?.settlementAccountCode ?? exTreasury,
        terminalPayment: terminal ? { terminalId: terminal.id, providerReference: exTerminal.providerReference.trim(), cardLast4: exTerminal.cardLast4 || undefined } : undefined,
        advanceRecoveryMinor: exRecovery ? toMinor(exRecovery, cur.decimals) : 0,
        creditLimitOverrideBy: creditLimitOverrideBy ?? null,
        isFinal: exFinal,
      }))
      toast.show(`سُجل المستخلص ${ex.extractNumber} — المستحق ${fmt(ex.totals.dueMinor)} والمحتجز ${fmt(ex.totals.retentionMinor)} ✅`)
      /* §94: بعد الإصدار تفتح وثيقة المستخلص فوراً — البيانات والطباعة والتعديل في مكان واحد */
      setExtractFor(null); setExGross(''); setExDesc(''); setExRecovery(''); setExLines({}); setExFinal(false)
      setViewExtract(ex)
    } catch (e) {
      if (e instanceof ProjectCommitUnconfirmedError) { setExtractFor(null); setViewExtract(e.result); toast.show(e.message, 'error'); return }
      if (e instanceof CreditLimitError) { queueMicrotask(() => creditApproval.request((by) => void saveExtract(by ?? 'المشرف'))); return }
      toast.show((e as Error).message, 'error')
    } finally { extractCommitPending.current = false }
  }

  /* §94: حفظ تعديل مستخلص صادر — قيد عاكس موثق السبب ثم إعادة بناء بنفس الرقم */
  const saveExtractEdit = async (creditLimitOverrideBy?: string) => {
    if (!extractFor || !editingExtract || extractCommitPending.current) return
    extractCommitPending.current = true
    try {
      if (exFinal && exConfirmedFinal !== exFinalSignature) throw new Error('راجع الحصر الختامي وأكد عدم إصدار مستخلص لاحق')
      if (exMode === 'lines' && exEntryKind === 'quantity' && exQtyPreview.error) throw new Error(exQtyPreview.error)
      const linesInput = exMode === 'lines' && exEntryKind === 'percent'
        ? Object.entries(exLines)
            .filter(([, v]) => v !== '')
            .map(([id, v]) => ({ boqItemId: Number(id), newProgressPercent: Number(v) }))
            .filter((l) => {
              const b = extractBoq.find((x) => x.id === l.boqItemId)
              return b ? l.newProgressPercent > exPrevPct(b) : false
            })
        : undefined
      const ex = await withProjectExtractCommit(extractFor.id, projectExtractFingerprint({ activeBranchId, projects, boqItems, projectExtracts, projectSurveys, projectCloseouts, projectExtractDrafts, clientAdvances, changeOrders }, extractFor.id), () => editProjectExtract({
        extractId: editingExtract.id,
        grossMinor: exMode === 'gross' ? toMinor(exGross, cur.decimals) : undefined,
        extractLines: linesInput,
        extractQtyLines: exMode === 'lines' && exEntryKind === 'quantity' ? exQtyPreview.inputs : undefined,
        acceptEstimatedPrior: exAcceptEstimate,
        vatPercent: exVat ? setup.vatPercent : 0, payment: exPayment, description: exDesc.trim(), treasury: exTreasury,
        advanceRecoveryMinor: exRecovery ? toMinor(exRecovery, cur.decimals) : 0,
        creditLimitOverrideBy: creditLimitOverrideBy ?? null, isFinal: exFinal, reason: exReason.trim(),
      }))
      toast.show(`عُدّل المستخلص ${ex.extractNumber}: قيد عاكس ثم إعادة بناء — الصافي الآن ${fmt(ex.totals.dueMinor)} ✅`)
      setExtractFor(null); setEditingExtract(null); setExReason(''); setExGross(''); setExDesc(''); setExRecovery(''); setExLines({}); setExFinal(false)
      setViewExtract(ex)
    } catch (e) {
      if (e instanceof ProjectCommitUnconfirmedError) { setExtractFor(null); setEditingExtract(null); setViewExtract(e.result); toast.show(e.message, 'error'); return }
      if (e instanceof CreditLimitError) { queueMicrotask(() => creditApproval.request((by) => void saveExtractEdit(by ?? 'المشرف'))); return }
      toast.show((e as Error).message, 'error')
    } finally { extractCommitPending.current = false }
  }

  /* عرض */
  const [viewing, setViewing] = useState<Project | null>(null)
  const [refundingExtract, setRefundingExtract] = useState<(typeof projectExtracts)[number] | null>(null)
  const [refundBasis, setRefundBasis] = useState('')
  const openRefund = (extract: (typeof projectExtracts)[number]) => {
    const current = useDataStore.getState().projectExtracts.filter(row => row.id === extract.id)
    if (current.length !== 1 || JSON.stringify(current[0]) !== JSON.stringify(extract)) {
      toast.show('تغير المستخلص منذ عرضه — أغلق المراجعة وافتحه مجدداً قبل الإشعار', 'error')
      return
    }
    setRefundBasis(projectCreditFingerprint(extract.projectId))
    setRefundingExtract(extract)
  }
  // عمولة موظف عن المشروع (تعميم — أمر المالك): مهندس مبيعات جلب العقد مثلاً
  const [commFor, setCommFor] = useState<Project | null>(null)
  /* §94-مراجعة (بلاغ المالك: «راجع كل شئ»): تعديل بيانات المشروع — قيمة العقد قبل أول مستخلص فقط */
  const [legacyProject, setLegacyProject] = useState<Project | null>(null)
  const [legacyCustomerId, setLegacyCustomerId] = useState('')
  const [legacyReason, setLegacyReason] = useState('')
  const [legacyConfirmed, setLegacyConfirmed] = useState(false)
  const [legacyPreview, setLegacyPreview] = useState<ReturnType<typeof previewLegacyProjectCustomer> | null>(null)
  const [recoveryBackup, setRecoveryBackup] = useState('')
  const [recoveryPreview, setRecoveryPreview] = useState<ReturnType<typeof previewMissingProjectCustomerBackup> | null>(null)
  const [recoveryReason, setRecoveryReason] = useState('')
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false)
  const recoveryRead = useRef(0)
  const openLegacyReview = (project: Project) => {
    recoveryRead.current++
    setRecoveryBackup(''); setRecoveryPreview(null); setRecoveryReason(''); setRecoveryConfirmed(false)
    setLegacyProject(project); setLegacyCustomerId(''); setLegacyReason(''); setLegacyConfirmed(false); setLegacyPreview(null)
  }
  const pickRecoveryBackup = (file: File | undefined) => {
    const read = ++recoveryRead.current
    setRecoveryBackup(''); setRecoveryPreview(null); setRecoveryConfirmed(false)
    if (!file) return
    const reader = new FileReader()
    reader.onerror = () => { if (read === recoveryRead.current) toast.show('تعذرت قراءة النسخة', 'error') }
    reader.onload = () => { if (read === recoveryRead.current) setRecoveryBackup(String(reader.result ?? '')) }
    reader.readAsText(file)
  }
  const checkRecovery = () => {
    if (!legacyProject || !recoveryBackup) return
    setRecoveryConfirmed(false)
    try { setRecoveryPreview(previewMissingProjectCustomerBackup(legacyProject.id, recoveryBackup)) }
    catch (error) { setRecoveryPreview(null); toast.show((error as Error).message, 'error') }
  }
  const saveRecovery = () => {
    if (!legacyProject || !recoveryPreview) return
    try {
      restoreMissingProjectCustomerBackup({ projectId: legacyProject.id, backup: recoveryBackup, fingerprint: recoveryPreview.fingerprint, reason: recoveryReason, confirmed: recoveryConfirmed })
      toast.show('استُعيد سجل العميل الأصلي وحده دون استبدال البيانات أو إنشاء قيود')
      recoveryRead.current++; setRecoveryBackup(''); setRecoveryPreview(null); setLegacyProject(null)
    } catch (error) { setRecoveryPreview(null); toast.show((error as Error).message, 'error') }
  }
  const checkLegacyReview = () => {
    if (!legacyProject || !legacyCustomerId) return
    setLegacyConfirmed(false)
    try { setLegacyPreview(previewLegacyProjectCustomer(legacyProject.id, Number(legacyCustomerId))) }
    catch (error) { setLegacyPreview(null); toast.show((error as Error).message, 'error') }
  }
  const saveLegacyReview = () => {
    if (!legacyProject || !legacyPreview || !legacyCustomerId) return
    try {
      resolveLegacyProjectCustomer({ projectId: legacyProject.id, customerId: Number(legacyCustomerId), expectedDueMinor: legacyPreview.dueMinor, fingerprint: legacyPreview.fingerprint, reason: legacyReason, confirmed: legacyConfirmed })
      toast.show('تم توثيق ربط المستخلصات بالعميل دون إنشاء قيد أو تحصيل')
      setLegacyProject(null); setLegacyPreview(null)
    } catch (error) { setLegacyPreview(null); toast.show((error as Error).message, 'error') }
  }
  const [editPrj, setEditPrj] = useState<Project | null>(null)
  const [epName, setEpName] = useState(''); const [epClient, setEpClient] = useState(''); const [epClientId, setEpClientId] = useState('')
  const [epValue, setEpValue] = useState(''); const [epRetention, setEpRetention] = useState('')
  const [epStart, setEpStart] = useState(''); const [epEnd, setEpEnd] = useState(''); const [epLocation, setEpLocation] = useState('')
  const [epEngineer, setEpEngineer] = useState('')
  const [epContractNo, setEpContractNo] = useState(''); const [epNotes, setEpNotes] = useState('')
  const [epManager, setEpManager] = useState(''); const [epTags, setEpTags] = useState('')
  const [epSections, setEpSections] = useState<{ id: string; nameAr: string }[]>([])
  const [epLines, setEpLines] = useState<(BoqDraft & { id?: number })[]>([])
  const [epFingerprint, setEpFingerprint] = useState('')
  const [epSaving, setEpSaving] = useState(false)
  const epPending = useRef(false)
  /* سد فجوة تقرير النشاط #11: لا مرجعية زمنية لاستحقاق الإفراج عن المحتجز بعد التسليم */
  const [epHandover, setEpHandover] = useState(''); const [epDlpMonths, setEpDlpMonths] = useState('')
  /* البند 5: الضريبة الشاملة وأساس الاعتراف — تُقرأ من المشروع ولا تُستنتج */
  const [epVatInclusive, setEpVatInclusive] = useState(''); const [epRecognition, setEpRecognition] = useState<'' | RevenueRecognitionBasis>(''); const [epRecognitionEvidence, setEpRecognitionEvidence] = useState('')
  const [epContractType, setEpContractType] = useState<'' | ContractType>(''); const [epQuantityTolerance, setEpQuantityTolerance] = useState('0')
  const [epCostPlusMargins, setEpCostPlusMargins] = useState<CostPlusMarginInputs>(emptyCostPlusMarginInputs); const [epCostPlusCeiling, setEpCostPlusCeiling] = useState('')
  const openProjectEdit = (p: Project) => {
    if (epPending.current) return
    try { setEpFingerprint(useRawDataStore.getState().previewProjectEditFingerprint(p.id)) }
    catch (error) { toast.show((error as Error).message, 'error'); return }
    setEditPrj(p)
    setEpSections((p.boqSections ?? []).map(section => ({ ...section })))
    setEpLines(boqItems.filter(item => item.projectId === p.id).map(item => ({ id: item.id, code: item.code, nameAr: item.nameAr ?? '', notes: item.notes ?? '', descriptionAr: item.descriptionAr, unit: item.unit, qty: String(item.qty), unitPrice: String(item.unitPriceMinor / 10 ** cur.decimals), estCost: String((item.estCostMinor ?? 0) / 10 ** cur.decimals), sectionId: item.sectionId ?? null })))
    setEpName(p.nameAr); setEpClient(p.clientName); setEpClientId(p.clientId != null ? String(p.clientId) : '')
    setEpValue(String((p.contractGrossMinor ?? p.contractValueMinor) / 10 ** cur.decimals)); setEpRetention(String(p.retentionPercent))
    setEpVatInclusive(p.contractVatPercent != null ? String(p.contractVatPercent) : ''); setEpRecognition(p.revenueRecognition ?? ''); setEpRecognitionEvidence(p.revenueRecognitionEvidence ?? '')
    setEpContractType(p.contractType ?? ''); setEpQuantityTolerance(String(p.quantityTolerancePercent ?? 0))
    setEpCostPlusMargins(costPlusMarginInputsFromProject(p)); setEpCostPlusCeiling(p.costPlusCeilingMinor != null ? String(p.costPlusCeilingMinor / 10 ** cur.decimals) : '')
    setEpStart(p.startDate); setEpEnd(p.expectedEndDate ?? ''); setEpLocation(p.location ?? '')
    setEpContractNo(p.contractNumber ?? ''); setEpNotes(p.notes ?? ''); setEpEngineer(p.engineerName ?? '')
    setEpManager(p.managerEmployeeId != null ? String(p.managerEmployeeId) : ''); setEpTags((p.tags ?? []).join('، '))
    setEpHandover(p.actualHandoverDate ?? ''); setEpDlpMonths(p.defectsLiabilityMonths == null ? '' : String(p.defectsLiabilityMonths))
  }
  const saveProjectEdit = async () => {
    if (!editPrj || epPending.current) return
    let committed = false
    epPending.current = true; setEpSaving(true)
    try {
      if (epLines.some(line => !isValidBoqLine(line) || !Number.isFinite(Number(line.estCost)) || Number(line.estCost) < 0)) throw new Error('أكمل بيانات بنود جدول الكميات قبل الحفظ')
      const lines = epLines.map(line => ({ ...(line.id == null ? {} : { id: line.id }), code: line.code, nameAr: line.nameAr?.trim() ?? '', notes: line.notes?.trim() ?? '', descriptionAr: line.descriptionAr.trim() || line.nameAr?.trim() || '', unit: line.unit, qty: Number(line.qty), unitPriceMinor: toMinor(line.unitPrice, cur.decimals), estCostMinor: toMinor(line.estCost || '0', cur.decimals), sectionId: line.sectionId ?? null }))
      const changes = {
        nameAr: epName.trim(), clientName: epClient.trim(), clientId: epClientId ? Number(epClientId) : null,
        ...(epValue ? { contractValueMinor: epVatInclusive === '' ? toMinor(epValue, cur.decimals) : netFromInclusiveVat(toMinor(epValue, cur.decimals), Number(epVatInclusive)) } : {}),
        ...(epVatInclusive === '' ? { contractGrossMinor: null, contractVatPercent: null } : { contractGrossMinor: toMinor(epValue, cur.decimals), contractVatPercent: Number(epVatInclusive) }),
        revenueRecognition: epRecognition || null, revenueRecognitionEvidence: epRecognition ? epRecognitionEvidence.trim() : '',
        contractType: epContractType || null, quantityTolerancePercent: epContractType === 'unit_rate' ? (Number(epQuantityTolerance) || 0) : 0,
        costPlusMargins: epContractType === 'cost_plus' ? parseCostPlusMarginsInput(epCostPlusMargins) : null,
        costPlusCeilingMinor: epContractType === 'cost_plus' && epCostPlusCeiling.trim() ? toMinor(epCostPlusCeiling, cur.decimals) : null,
        retentionPercent: Number(epRetention) || 0, startDate: epStart, expectedEndDate: epEnd || undefined,
        location: epLocation.trim() || undefined, engineerName: epEngineer.trim() || undefined, contractNumber: epContractNo.trim() || undefined, notes: epNotes.trim(),
        actualHandoverDate: epHandover || null, defectsLiabilityMonths: epDlpMonths ? Number(epDlpMonths) : null,
        managerEmployeeId: epManager ? Number(epManager) : null, tags: epTags.split('،').map(tag => tag.trim()).filter(Boolean),
      }
      const updated = await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        const result = useRawDataStore.getState().updateProjectWithBoq({ id: editPrj.id, expectedFingerprint: epFingerprint, changes, sections: epSections, lines })
        committed = true
        return result
      })
      toast.show(`عُدّلت بيانات ${updated.code} وبنوده ✓`)
      setEditPrj(null)
    } catch (e) {
      if (committed) { setEditPrj(null); toast.show('عُدّل المشروع محلياً لكن تعذر تأكيد الحفظ — راجعه قبل إعادة المحاولة', 'error') }
      else toast.show((e as Error).message, 'error')
    } finally { epPending.current = false; setEpSaving(false) }
  }
  const [commEmpId, setCommEmpId] = useState('')
  const [commAmount, setCommAmount] = useState('')
  const saveProjectCommission = () => {
    if (!commFor || !commEmpId || !commAmount.trim()) return
    try {
      const c = addStaffCommission({
        employeeId: Number(commEmpId), source: 'project', sourceId: commFor.id,
        description: `عمولة مشروع ${commFor.code} — ${commFor.nameAr}`,
        amountMinor: toMinor(commAmount, cur.decimals),
      })
      toast.show(`استُحقت ${c.code} — مصروف مربوط بالمشروع، تُصرف من شاشة الموظفين ← العمولات ✅`)
      setCommFor(null); setCommEmpId(''); setCommAmount('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }
  const viewingLive = viewing ? projects.find((p) => p.id === viewing.id) ?? null : null
  const previewProject = (projectId: number) => {
    const rebuild = () => {
      const data = useDataStore.getState()
      const project = data.projects.find(row => row.id === projectId)
      if (!project || data.projects.filter(row => row.id === projectId).length !== 1) throw new Error('المشروع غير موجود أو غير فريد في الفرع الحالي')
      const surveys = data.projectSurveys.filter(row => row.projectId === projectId)
      if (surveys.length > 1) throw new Error('يوجد أكثر من حصر للمشروع — راجع السجلات')
      const app = useAppStore.getState()
      const currency = (app.setup.countryCode && getCountry(app.setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
      return renderProjectHtml({ shopName: app.setup.shopName || 'المقاولات', project, items: data.boqItems.filter(row => row.projectId === projectId), orders: data.changeOrders.filter(row => row.projectId === projectId), survey: surveys[0], history: data.projectExtracts.filter(row => row.projectId === projectId), fmt: amount => formatMinor(amount, currency, false), currency: currency.symbol })
    }
    try { openPrintPreview({ html: rebuild(), rebuild, wide: true, title: 'معاينة بيان المشروع للعميل' }) } catch (error) { toast.show((error as Error).message, 'error') }
  }
  const reviewedProfit = (id: number) => {
    try { return getProjectProfit(id) } catch (error) { if (error instanceof FinancialDataReviewError) return null; throw error }
  }
  const profit = viewingLive ? reviewedProfit(viewingLive.id) : null
  const viewExtracts = viewingLive ? projectExtracts.filter((e) => e.projectId === viewingLive.id) : []

  const printExtract = (ex: (typeof projectExtracts)[number]) => previewProjectExtract(ex.id, 'engineering', toast.show)
  const printExtractClientInvoice = (ex: (typeof projectExtracts)[number]) => previewProjectExtract(ex.id, 'invoice', toast.show)
  const viewCosts = viewingLive ? projectCosts.filter((c) => c.projectId === viewingLive.id) : []
  /* البند 2: معاينة التكلفة + هامش لنافذة المشروع (عقد cost_plus فقط) */
  const viewingCostPlus = useCostPlusPreview(viewingLive && projectContractType(viewingLive) === 'cost_plus' ? viewingLive.id : null, todayLocalIso(), null)
  const viewEntryIds = new Set([
    ...viewExtracts.map((e) => e.journalEntryId),
    ...viewCosts.map((c) => c.journalEntryId),
    ...retentionReleases.filter((r) => viewingLive && r.projectId === viewingLive.id).map((r) => r.journalEntryId),
  ])
  const viewEntries = journal.filter((e) => viewEntryIds.has(e.id))

  const [releaseFor, setReleaseFor] = useState<Project | null>(null)
  const [releaseDate, setReleaseDate] = useState(todayLocalIso())
  const [releaseBasis, setReleaseBasis] = useState('')
  const [releaseSaving, setReleaseSaving] = useState(false)
  const releasePending = useRef(false)
  const releaseFingerprint = (projectId: number) => {
    const raw = useRawDataStore.getState(), app = useAppStore.getState()
    // القرار يعتمد أيضاً على الأدلة المخفية ونطاق الفرع والصلاحية والخزينة
    // والفترات. مقارنة محافظة قبل الترحيل وليست قفلاً على مخزن الإعدادات.
    return JSON.stringify({ project: projectExtractFingerprint(raw, projectId), releases: raw.retentionReleases.filter(r => r.projectId === projectId), journal: raw.journal, customers: raw.customers, treasuries: raw.treasuries, terminals: raw.paymentTerminals, terminalTransactions: raw.paymentTerminalTransactions, branches: raw.branches, activeBranch: raw.activeBranchId, users: raw.appUsers, user: raw.currentUserId, loggedOut: raw.loggedOut, roles: raw.roleOverrides, branchRoles: raw.branchRoleOverrides, customRoles: raw.customRoles, fiscalYears: app.fiscalYears, setup: app.setup })
  }
  // 1.0.81 (د3): التسوية الختامية — متاحة للمشروع الجاري والمكتمل بتحصيل المحتجز على السواء
  const [fsFor, setFsFor] = useState<Project | null>(null)
  // 1.0.85 (د5): إعادة فتح الختامي — خلف علم معطّل؛ المستند الإداري يرفع القفل ولا يمسّ الختامي أو قيده
  const [reopenFor, setReopenFor] = useState<Project | null>(null)
  const openRelease = (project: Project) => {
    if (releasePending.current) return
    setReleaseDate(todayLocalIso()); setReleaseTerminal({ terminalId: '', providerReference: '', cardLast4: '' })
    setReleaseBasis(releaseFingerprint(project.id)); setReleaseFor(project)
  }
  const [releaseTreasury, setReleaseTreasury] = useState('1101')
  const [releaseTerminal, setReleaseTerminal] = useState<TerminalPaymentDraft>({ terminalId: '', providerReference: '', cardLast4: '' })

  /* دفعة مقدمة من العميل — مع الواقعة الضريبية عند القبض ومستندها */
  type AdvanceTaxMode = 'taxed' | 'none' | 'legacy'
  const [advanceFor, setAdvanceFor] = useState<Project | null>(null)
  const [advAmount, setAdvAmount] = useState('')
  const [advDate, setAdvDate] = useState(todayLocalIso())
  // السعودية تبدأ على القرار الموثق (ضريبة عند القبض) ولا يُعرض خيار «بدون توثيق»؛ بقية الدول تبقى على المسار السابق افتراضياً مع توفر التوثيق
  const [advTaxMode, setAdvTaxMode] = useState<AdvanceTaxMode>(setup.countryCode === 'SA' ? 'taxed' : 'legacy')
  const [advVatPercent, setAdvVatPercent] = useState(String(setup.vatPercent ?? 0))
  const [advInclusive, setAdvInclusive] = useState(true)
  const [advTaxDocKind, setAdvTaxDocKind] = useState<'advance_tax_invoice' | 'advance_notice'>('advance_tax_invoice')
  const [advTaxRef, setAdvTaxRef] = useState('')
  const [advTaxIssuedDate, setAdvTaxIssuedDate] = useState(todayLocalIso())
  const [advTaxBasis, setAdvTaxBasis] = useState('')
  const [advConfirmed, setAdvConfirmed] = useState(false)
  /* رد دفعة مقدمة */
  const [refundFor, setRefundFor] = useState<number | null>(null)
  const [refundAmount, setRefundAmount] = useState('')
  const [refundDate, setRefundDate] = useState(todayLocalIso())
  const [refundTreasury, setRefundTreasury] = useState('1101')
  const [refundEvidence, setRefundEvidence] = useState('')
  const [refundTaxNotice, setRefundTaxNotice] = useState('')
  const [refundReason, setRefundReason] = useState('')
  const [refundConfirmed, setRefundConfirmed] = useState(false)
  const [refundError, setRefundError] = useState<string | null>(null)
  const [advBasis, setAdvBasis] = useState('')
  const [advSaving, setAdvSaving] = useState(false)
  const advPending = useRef(false)
  const [advTreasury, setAdvTreasury] = useState('1101')
  const [advTerminal, setAdvTerminal] = useState<TerminalPaymentDraft>({ terminalId: '', providerReference: '', cardLast4: '' })
  const openAdvance = (project: Project) => {
    if (advPending.current) return
    setAdvDate(todayLocalIso()); setAdvAmount(''); setAdvTerminal({ terminalId: '', providerReference: '', cardLast4: '' })
    setAdvTaxMode(useAppStore.getState().setup.countryCode === 'SA' ? 'taxed' : 'legacy'); setAdvVatPercent(String(useAppStore.getState().setup.vatPercent ?? 0)); setAdvInclusive(true); setAdvTaxDocKind('advance_tax_invoice'); setAdvTaxRef(''); setAdvTaxIssuedDate(todayLocalIso()); setAdvTaxBasis(''); setAdvConfirmed(false)
    setRefundFor(null); setRefundAmount(''); setRefundDate(todayLocalIso()); setRefundTreasury('1101'); setRefundEvidence(''); setRefundTaxNotice(''); setRefundReason(''); setRefundConfirmed(false); setRefundError(null)
    setAdvBasis(JSON.stringify({ fingerprint: projectExtractFingerprint(useDataStore.getState(), project.id), user: useRawDataStore.getState().currentUserId }))
    setAdvanceFor(project)
  }
  /** معاينة الواقعة الضريبية قبل التسجيل: المقبوض والصافي والضريبة وتاريخ الاستحقاق — أو نص الرفض. */
  const advTaxPreview = ((): { plan: ReturnType<typeof planProjectAdvanceTax> } | { error: string } | null => {
    if (!advanceFor || advTaxMode === 'legacy' || !advAmount.trim()) return null
    const enteredMinor = toMinor(advAmount, cur.decimals)
    const fact: ProjectAdvanceTaxFact = { percent: advTaxMode === 'taxed' ? Number(advVatPercent) : 0, inclusive: advInclusive, documentKind: advTaxMode === 'taxed' ? advTaxDocKind : 'none', documentReference: advTaxRef, issuedDate: advTaxIssuedDate, basis: advTaxBasis }
    try { return { plan: planProjectAdvanceTax({ enteredMinor, fact, receiptDate: advDate }) } } catch (e) { return { error: (e as Error).message } }
  })()
  /** الرد يُرتكب بقفل الالتزام نفسه كالقبض: إعادة تحميل اللقطة ثم التحقق من بصمة المشروع قبل الكتابة */
  const saveRefund = async () => {
    if (!advanceFor || refundFor == null || !refundConfirmed || advPending.current) return
    advPending.current = true; setAdvSaving(true)
    setRefundError(null)
    let committed = false
    try {
      await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        const current = useDataStore.getState()
        if (JSON.stringify({ fingerprint: projectExtractFingerprint(current, advanceFor.id), user: useRawDataStore.getState().currentUserId }) !== advBasis) throw new Error('تغير المشروع أو دفعاته أو مستخلصاته — أغلق النافذة وراجع البيانات قبل المحاولة')
        const doc = refundClientAdvance({ advanceId: refundFor, amountMinor: toMinor(refundAmount, cur.decimals), treasury: refundTreasury, date: refundDate, evidenceReference: refundEvidence, taxNoticeReference: refundTaxNotice.trim() || null, reason: refundReason, confirmed: refundConfirmed })
        toast.show(`سُجّل رد الدفعة ${doc.number} — ${fmt(doc.amountMinor)} (صافي ${fmt(doc.netMinor)}${doc.vatMinor ? ` + ضريبة ${fmt(doc.vatMinor)}` : ''}) ✅`)
        setRefundFor(null); setRefundAmount(''); setRefundEvidence(''); setRefundTaxNotice(''); setRefundReason(''); setRefundConfirmed(false)
        committed = true
      })
    } catch (e) {
      setRefundError((e as Error).message)
      if (committed) setAdvanceFor(null)
    } finally { advPending.current = false; setAdvSaving(false) }
  }
  const saveAdvance = async () => {
    if (!advanceFor || advPending.current) return
    let committed = false
    advPending.current = true; setAdvSaving(true)
    try {
      await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        const current = useDataStore.getState()
        if (JSON.stringify({ fingerprint: projectExtractFingerprint(current, advanceFor.id), user: useRawDataStore.getState().currentUserId }) !== advBasis) throw new Error('تغير المشروع أو دفعاته أو مستخلصاته — أغلق النافذة وراجع البيانات قبل المحاولة')
        const terminal = current.paymentTerminals.find(row => row.id === advTerminal.terminalId)
        if (advTerminal.terminalId && !terminal) throw new Error('ماكينة الدفع غير موجودة في الفرع الحالي')
        const taxFact: ProjectAdvanceTaxFact | undefined = advTaxMode === 'legacy' ? undefined : { percent: advTaxMode === 'taxed' ? Number(advVatPercent) : 0, inclusive: advInclusive, documentKind: advTaxMode === 'taxed' ? advTaxDocKind : 'none', documentReference: advTaxRef, issuedDate: advTaxIssuedDate, basis: advTaxBasis }
        useRawDataStore.getState().receiveClientAdvance({ projectId: advanceFor.id, date: advDate, amountMinor: toMinor(advAmount, cur.decimals), treasury: terminal?.settlementAccountCode ?? advTreasury, terminalPayment: terminal ? { terminalId: terminal.id, providerReference: advTerminal.providerReference.trim(), cardLast4: advTerminal.cardLast4 || undefined } : undefined, taxFact, confirmed: advTaxMode === 'legacy' ? undefined : advConfirmed })
        committed = true
      })
      toast.show(advTaxMode === 'taxed' ? 'سُجلت الدفعة المقدمة: التزام 2109 بالصافي وضريبة مخرجات 2102 عند القبض — تُسترد من المستخلصات بلا تكرار ضريبة ✅' : 'سُجلت الدفعة المقدمة كالتزام 2109 — تُسترد من المستخلصات ✅')
      setAdvanceFor(null); setAdvAmount('')
    } catch (e) {
      if (committed) { setAdvanceFor(null); toast.show('سُجلت الدفعة محلياً لكن تعذر تأكيد الحفظ — راجع المشروع والدفتر قبل إعادة المحاولة', 'error') }
      else toast.show((e as Error).message, 'error')
    } finally { advPending.current = false; setAdvSaving(false) }
  }

  /* أمر تغيير */
  const [coFor, setCoFor] = useState<Project | null>(null)
  const [coTitle, setCoTitle] = useState('')
  const [coDate, setCoDate] = useState(todayLocalIso())
  const [coAmount, setCoAmount] = useState('')
  const [coDeduct, setCoDeduct] = useState(false)
  const [coKind, setCoKind] = useState<'amount' | 'quantity' | 'ceiling'>('amount')
  const [coCeiling, setCoCeiling] = useState('')
  const [coItem, setCoItem] = useState('')
  const [coQty, setCoQty] = useState('')
  const coPending = useRef(false)
  const saveChangeOrder = async () => {
    if (!coFor || coPending.current) return
    coPending.current = true
    try {
      const item = boqItems.find(row => row.projectId === coFor.id && row.id === Number(coItem) && !row.quantityChange)
      if (coKind === 'quantity' && (!item || !coQty.trim())) throw new Error('اختر بند العقد وأدخل كمية الزيادة')
      if (coKind === 'ceiling' && !coCeiling.trim()) throw new Error('أدخل السقف الجديد')
      const amount = coKind === 'quantity' ? quantityChangeValue(Number(coQty), item!.unitPriceMinor) : (coDeduct ? -toMinor(coAmount, cur.decimals) : toMinor(coAmount, cur.decimals))
      const co = await withProjectExtractCommit(coFor.id, projectExtractFingerprint(useDataStore.getState(), coFor.id), () => useRawDataStore.getState().addChangeOrder({ projectId: coFor.id, titleAr: coTitle.trim(), amountMinor: amount, date: coDate, ...(item && coKind === 'quantity' ? { quantityChange: { originalBoqItemId: item.id, qty: Number(coQty) } } : {}), ...(coKind === 'ceiling' ? { ceilingChangeToMinor: toMinor(coCeiling, cur.decimals) } : {}) }))
      toast.show(co.ceilingChange ? `أُنشئ أمر السقف ${co.number} (مسودة) — اعتمده ليُطبَّق السقف الجديد على المشروع ✅` : `أُنشئ أمر التغيير ${co.number} (مسودة) — اعتمده ليدخل قيمة العقد ✅`)
      setCoFor(null); setCoTitle(''); setCoAmount(''); setCoDeduct(false); setCoKind('amount'); setCoItem(''); setCoQty(''); setCoCeiling('')
    } catch (e) { toast.show(e instanceof ProjectCommitUnconfirmedError ? 'سُجّل الأمر محلياً وتعذر تأكيد الحفظ — راجع السجل قبل إعادة المحاولة' : (e as Error).message, 'error') }
    finally { coPending.current = false }
  }
  const decideChangeOrder = async (orderId: number, status: 'approved' | 'rejected' | 'invoiced') => {
    if (!coFor || coPending.current) return
    coPending.current = true
    try {
      await withProjectExtractCommit(coFor.id, projectExtractFingerprint(useDataStore.getState(), coFor.id), () => useRawDataStore.getState().setChangeOrderStatus(orderId, status))
      toast.show(status === 'approved' ? (changeOrders.find(o => o.id === orderId)?.ceilingChange ? 'اعتُمد أمر السقف — طُبِّق السقف الجديد على المشروع' : 'اعتُمد أمر التغيير') : status === 'rejected' ? 'رُفض أمر التغيير' : 'عُلّم أمر التغيير كمستخلص')
    } catch (e) { toast.show(e instanceof ProjectCommitUnconfirmedError ? 'سُجل القرار محلياً وتعذر تأكيد الحفظ — راجع السجل قبل إعادة المحاولة' : (e as Error).message, 'error') }
    finally { coPending.current = false }
  }
  const doRelease = async () => {
    if (!releaseFor || releasePending.current) return
    releasePending.current = true; setReleaseSaving(true)
    let committed = false
    try {
      const result = await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        if (releaseFingerprint(releaseFor.id) !== releaseBasis) throw new Error('تغير المشروع أو مستخلصاته أو محتجزه — أغلق النافذة وراجع البيانات')
        const terminal = useDataStore.getState().paymentTerminals.find(row => row.id === releaseTerminal.terminalId)
        if (releaseTerminal.terminalId && !terminal) throw new Error('ماكينة الدفع غير موجودة في الفرع الحالي')
        const released = useRawDataStore.getState().releaseRetention(releaseFor.id, terminal?.settlementAccountCode ?? releaseTreasury, terminal ? { terminalId: terminal.id, providerReference: releaseTerminal.providerReference.trim(), cardLast4: releaseTerminal.cardLast4 || undefined } : undefined, releaseDate)
        committed = true
        return released
      })
      toast.show(`سُجل تحصيل المحتجز ${fmt(result.amount)} ${cur.symbol} وتحولت حالة المشروع إلى مكتمل — راجع التسويات والتسليم`)
      setReleaseFor(null)
    } catch (e) {
      if (committed) { setReleaseFor(null); toast.show('سُجل التحصيل محلياً لكن تعذر تأكيد الحفظ — راجع المشروع والدفتر قبل إعادة المحاولة', 'error') }
      else toast.show((e as Error).message, 'error')
    } finally { releasePending.current = false; setReleaseSaving(false) }
  }

  /* ═══ محرر مستند المشروع — نفس هيئة فاتورة البيع (طلب المالك: نافذة مثل نافذة الفاتورة تخدم المقاولات) ═══ */
  if (open) {
    return (
      <div data-project-doc-editor>
        <InvoicePOSFrame
          kind="sale"
          modeLabel="مشروع مقاولات"
          currencyLabel={`${cur.code} · ${cur.symbol}`}
          dateLabel={startDate}
          branchLabel={setup.shopName ?? ''}
          userLabel={setup.ownerName ?? 'المالك'}
          activityLabel={setup.activityId ?? 'نشاط عام'}
          documentNumber="PRJ-DRAFT"
          onBack={() => setOpen(false)}
          onNavigate={() => { /* لا تنقل أثناء التحرير */ }}
          onPartySearch={() => document.getElementById('project-client-field')?.focus()}
          onItemSearch={() => (document.getElementById('project-first-boq-line') ?? document.getElementById('project-contract-value'))?.focus()}
          onSaveDraft={saveProjectDraft}
          onRestoreDraft={() => setProjDraftsOpen(true)}
          onPrint={() => {
            if (valueMode === 'boq' && validBoqLines.length === 0) return toast.show('أضف بند جدول كميات واحداً على الأقل قبل المعاينة', 'error')
            previewDraftDoc(buildProjectDraftModel(), 'معاينة مستند المشروع — جدول الكميات')
          }}
          onExportPdf={() => { toast.show('اختر «حفظ كـ PDF» في وجهة الطباعة 🖨️'); if (valueMode === 'boq' ? validBoqLines.length > 0 : !!contractValue) previewDraftDoc(buildProjectDraftModel(), 'مستند المشروع') }}
          onPost={saveProject}
          headerFields={
            <>
              <Field label="اسم المشروع *" icon={<Hammer size={11} />}>
                <input value={nameAr} onChange={(e) => setNameAr(e.target.value)} className={inputCls} placeholder="فيلا الشيخ زايد…" />
              </Field>
              <div hidden={!projectAdvanced}>
              <Field label="رقم العقد الرسمي">
                <input value={contractNumber} onChange={(e) => setContractNumber(e.target.value)} className={inputCls} dir="ltr" placeholder="CT-2026-014" />
              </Field>
              </div>
              <div hidden={!projectAdvanced}><Field label="محتجز ضمان الأعمال ٪" hint="يُخصم من كل مستخلص ويُفرج عنه عند التسليم">
                <input value={retention} onChange={(e) => setRetention(e.target.value)} inputMode="decimal" className={inputCls} />
              </Field>
              </div><div hidden={!projectAdvanced}><Field label="تاريخ البدء">
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={inputCls} dir="ltr" />
              </Field>
              </div><div hidden={!projectAdvanced}>
              <Field label="التسليم المتوقع">
                <input type="date" value={expectedEnd} onChange={(e) => setExpectedEnd(e.target.value)} className={inputCls} dir="ltr" />
              </Field>
              </div>
              <Field label="العميل / الجهة المالكة">
                <div id="project-client-field" className="invoice-doc-infield flex gap-1">
                  <input className={inputCls} value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="اسم الجهة" aria-label="اسم العميل" />
                  <CustomerQuickPicker parties={customers} value={clientId ? Number(clientId) : 0} onChange={(id) => { setClientId(id ? String(id) : ''); const c = useDataStore.getState().customers.find((x) => x.id === id); if (c && !clientName.trim()) setClientName(c.nameAr) }} cashLabel="بلا ربط" label="بحث العميل" cashValue={0} />
                </div>
              </Field>
              <div hidden={!projectAdvanced}>
              <Field label="مدير المشروع" hint="من سجل الموظفين">
                <PartyQuickPicker parties={employees.filter((employee) => employee.active)} value={managerId ? Number(managerId) : 0} onChange={(id) => setManagerId(id ? String(id) : '')} cashLabel="لاحقاً" label="بحث مدير المشروع" cashValue={0} />
              </Field>
              </div>
              <div>
              <Field label="عنوان المشروع">
                <input value={location} onChange={(e) => setLocation(e.target.value)} className={inputCls} placeholder="المنصورة — حي الجامعة" />
              </Field>
              </div>
              <Field label="اسم المهندس المسؤول"><input aria-label="اسم المهندس المسؤول" value={engineerName} onChange={e => setEngineerName(e.target.value)} className={inputCls} /></Field>
              <div hidden={!projectAdvanced}>
              <Field label="وسوم (افصل بـ ،)">
                <input value={tags} onChange={(e) => setTags(e.target.value)} className={inputCls} placeholder="حكومي، تشطيبات" />
              </Field>
              </div>
              <div hidden={!projectAdvanced}>
              <Field label="ملاحظات العقد">
                <input value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} />
              </Field>
              </div>
            </>
          }
          partyMeta={
            <div className="invoice-doc-partymeta">
              <span>النوع: <b>{valueMode === 'boq' ? '📐 جدول كميات' : '💵 مقطوعية'}</b></span>
              <span>العميل: <b>{clientName.trim() || 'غير محدد'}</b></span>
              <CustomerProfileSummary profile={customers.find(customer => customer.id === Number(clientId))} />
              <span>قيمة العقد: <b className="text-emerald-600">{fmt(effectiveContractMinor)} {cur.symbol}</b></span>
              <span>البنود: <b>{validBoqLines.length}</b></span>
              {expectedEnd && <span>التسليم: <b>{expectedEnd}</b></span>}
            </div>
          }
        >
          <section className="invoice-shell invoice-reference-shell overflow-visible rounded-b-2xl border-x border-b border-slate-300 bg-white shadow-lg dark:border-slate-700 dark:bg-card-dark" data-project-boq>
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 dark:bg-slate-800/50">
              <div><b>{projectAdvanced ? 'مشروع — إدخال متقدم' : 'مشروع — إدخال مبسط'}</b><p className="text-xs text-slate-500">أدخل اسم المشروع والعميل والبنود؛ راجع المحتجز وضريبة قيمة العقد قبل الحفظ.</p></div>
              <label className="text-xs font-bold">وضع الإدخال <select aria-label="وضع إدخال المشروع" value={projectAdvanced ? 'advanced' : 'simple'} onChange={e => setProjectAdvanced(e.target.value === 'advanced')} className={inputCls}><option value="simple">بسيط</option><option value="advanced">متقدم</option></select></label>
              <button type="button" data-project-advanced-toggle aria-pressed={projectAdvanced} onClick={() => setProjectAdvanced((value) => !value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold">{projectAdvanced ? 'العودة للمبسط' : 'خيارات متقدمة'}</button>
            </div>
            {!projectAdvanced && (recognition || contractType || contractNumber || expectedEnd || managerId || tags || notes || boqSections.length > 0 || boqDraft.some(line => line.code.trim() || line.estCost.trim())) && <p className="px-3 text-xs text-amber-700">توجد تفاصيل متقدمة مدخلة وستبقى محفوظة؛ افتح الخيارات المتقدمة لمراجعتها.</p>}
            <div className="invoice-lines-panel min-w-0 overflow-visible border-b border-slate-200 bg-white dark:border-slate-700 dark:bg-card-dark">
              <div className="invoice-lines-toolbar flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-l from-emerald-500/10 to-transparent p-3 dark:border-slate-700">
                <div className="invoice-lines-toolbar-title"><b>قيمة العقد وجدول الكميات (BOQ)</b><small>كل بند: كود ووصف ووحدة وكمية وسعر — قيمة العقد تُحسب تلقائياً</small></div>
                <div className="invoice-lines-kpis">
                  <div className="invoice-kpi"><small>قيمة العقد (بدون ضريبة)</small><b className="text-emerald-600">{fmt(effectiveContractMinor)} {cur.symbol}</b></div>
                  <div className="invoice-kpi"><small>البنود الصالحة</small><b>{validBoqLines.length}</b></div>
                  <div className="invoice-kpi"><small>محتجز الضمان</small><b>{Number(retention) || 0}٪</b></div>
                </div>
              </div>
              <div hidden={!projectAdvanced} className="flex flex-wrap gap-1.5 p-3 border-b border-slate-200 dark:border-slate-700">
                {([['boq', 'بنود جدول كميات (مُوصى به)'], ['manual', 'قيمة إجمالية']] as const).map(([m, label]) => (
                  <button key={m} onClick={() => setValueMode(m)} className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border-2 transition-all ${valueMode === m ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}>
                    {label}
                  </button>
                ))}
              </div>
              <div hidden={!projectAdvanced} className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 border-b border-slate-200 dark:border-slate-700" data-project-contract-tax-recognition>
                <Field label="قيمة العقد والضريبة" hint="القيمة الصافية هي ما يُخزَّن ويُحتسب به الإنجاز والسقف؛ الشاملة تُحفظ للتوثيق فقط">
                  <select aria-label="ضريبة قيمة العقد" data-project-contract-vat className={inputCls} value={contractVatInclusive} onChange={(e) => setContractVatInclusive(e.target.value)}>
                    <option value="">صافية — قبل الضريبة</option>
                    {CONTRACT_VAT_PERCENTS.map((pct) => <option key={pct} value={String(pct)}>شاملة للضريبة {pct}٪</option>)}
                  </select>
                  {contractVatInclusive !== '' && <small className="block text-[11px] text-emerald-700" data-project-contract-net-preview>الصافي المخزَّن بعد فك {contractVatInclusive}٪: {fmt(effectiveContractMinor)} {cur.symbol}</small>}
                </Field>
                <div hidden={!projectAdvanced}>
                <Field label="أساس الاعتراف بالإيراد (IFRS 15)" hint="يُحدد من العقد — يُحجب مركز العقد إن تُرك بلا تحديد">
                  <select aria-label="أساس الاعتراف بالإيراد" data-project-revenue-recognition className={inputCls} value={recognition} onChange={(e) => setRecognition(e.target.value as '' | RevenueRecognitionBasis)}>
                    <option value="">غير محدد — راجع العقد</option>
                    {(Object.keys(REVENUE_RECOGNITION_LABELS) as RevenueRecognitionBasis[]).map((key) => <option key={key} value={key}>{REVENUE_RECOGNITION_LABELS[key]}</option>)}
                  </select>
                </Field>
                </div>
                <div hidden={!projectAdvanced}>
                <Field label="دليل الأساس من العقد" hint="بند/طبيعة الأعمال — مطلوب عند اختيار الأساس">
                  <input aria-label="دليل أساس الاعتراف" data-project-revenue-recognition-evidence className={inputCls} maxLength={REVENUE_RECOGNITION_EVIDENCE_MAX} value={recognitionEvidence} onChange={(e) => setRecognitionEvidence(e.target.value)} placeholder={recognition ? 'مثال: البند 4 — إنشاء على أرض العميل' : 'اختر الأساس أولاً'} />
                </Field>
                </div>
                <div hidden={!projectAdvanced}>
                <Field label="نوع العقد" hint="قياسي: إعادة قياس بالكميات · مقطوعية: نسبة إنجاز فقط · تكلفة + هامش: من تكاليف المشروع المؤهلة بهامش كل فئة">
                  <select aria-label="نوع العقد" data-project-contract-type className={inputCls} value={contractType} onChange={(e) => setContractType(e.target.value as '' | ContractType)}>
                    <option value="">قياسي (إعادة قياس) — الافتراضي</option>
                    {(Object.keys(CONTRACT_TYPE_LABELS) as ContractType[]).map((key) => <option key={key} value={key}>{CONTRACT_TYPE_LABELS[key]}</option>)}
                  </select>
                </Field>
                </div>
                <div hidden={!projectAdvanced}>
                <Field label="هامش تجاوز الكميات ٪ (قياسي)" hint={`كميات العقد تقديرية؛ يُستخلص الزائد حتى هذا الهامش دون أمر تغيير (0–${QUANTITY_TOLERANCE_MAX_PERCENT}٪)`}>
                  <input aria-label="هامش تجاوز الكميات" data-project-quantity-tolerance className={inputCls} type="number" min={0} max={QUANTITY_TOLERANCE_MAX_PERCENT} disabled={contractType === 'lump_sum' || contractType === 'cost_plus'} value={contractType === 'lump_sum' || contractType === 'cost_plus' ? '0' : quantityTolerance} onChange={(e) => setQuantityTolerance(e.target.value)} />
                </Field>
                </div>
              </div>
              {contractType === 'cost_plus' && (
                <CostPlusContractFields anchorPrefix="project" margins={costPlusMargins} onMargin={(kind, value) => setCostPlusMargins((prev) => ({ ...prev, [kind]: value }))} ceiling={costPlusCeiling} onCeiling={setCostPlusCeiling} currencySymbol={cur.symbol} inputCls={inputCls} />
              )}
              {valueMode === 'manual' ? (
                <div className="p-4">
                  <Field label={contractVatInclusive === '' ? `قيمة العقد الإجمالية — بدون ضريبة (${cur.symbol}) *` : `قيمة العقد كما وردت — شاملة الضريبة ${contractVatInclusive}٪ (${cur.symbol}) *`} hint="§95: العقد صافٍ بلا ض.ق.م (تظهر في العرض والمستخلص فقط) — لعقود المقطوعية بلا جدول كميات">
                    <input id="project-contract-value" value={contractValue} onChange={(e) => setContractValue(e.target.value)} inputMode="decimal" className={inputCls} />
                  </Field>
                </div>
              ) : (
                <div className="space-y-2 p-3 min-h-0 flex flex-col">
                  <div className="flex flex-wrap gap-2">
                    <div hidden={!projectAdvanced}><Btn variant="ghost" onClick={() => { const id = crypto.randomUUID(); setBoqSections(prev => [...prev, { id, nameAr: '' }]); setBoqDraft(prev => [...prev, emptyBoqLine(id)]) }}>+ عنوان قسم</Btn>
                    <span className="text-xs text-slate-500">القسم للتنظيم فقط ولا يدخل في قيمة العقد</span></div>
                  </div>
                  <div className="project-boq-scroll space-y-3" style={!projectAdvanced ? { maxHeight: 'none', overflowY: 'visible' } : undefined} data-project-boq-scroll tabIndex={0} aria-label="بنود جدول كميات المشروع">
                    {[{ id: null as string | null, nameAr: 'بنود غير مصنفة' }, ...boqSections].map(section => {
                      const sectionRows = boqDraft.map((line, index) => ({ line, index })).filter(({ line }) => (line.sectionId ?? null) === section.id)
                      if (section.id === null && sectionRows.length === 0) return null
                      const isCollapsed = section.id !== null && collapsedSections.includes(section.id)
                      const subtotal = sectionRows.reduce((sum, { line }) => sum + (isValidBoqLine(line) ? Math.round(Number(line.qty) * toMinor(line.unitPrice, cur.decimals)) : 0), 0)
                      return <div key={section.id ?? 'unassigned'} className="space-y-2 rounded-xl border border-slate-200 p-2 dark:border-slate-700" data-boq-section data-boq-section-id={section.id ?? ""}>
                        <div className="flex flex-wrap items-center gap-2 bg-emerald-500/10 rounded-lg p-2">
                          {section.id === null ? <b>بنود غير مصنفة</b> : <>
                            <button type="button" aria-label={isCollapsed ? 'إظهار بنود القسم' : 'طي بنود القسم'} onClick={() => setCollapsedSections(prev => isCollapsed ? prev.filter(id => id !== section.id) : [...prev, section.id!])}>{isCollapsed ? '▸' : '▾'}</button>
                            <input aria-label="عنوان القسم" value={section.nameAr} onChange={event => setBoqSections(prev => prev.map(row => row.id === section.id ? { ...row, nameAr: event.target.value } : row))} className={`${inputCls} flex-1 min-w-32`} placeholder="مثلاً الدور الأول" />
                            {deletingSection === section.id ? <><span className="text-xs">تنقل البنود إلى غير مصنفة.</span><button type="button" onClick={() => { setBoqDraft(prev => prev.map(line => line.sectionId === section.id ? { ...line, sectionId: null } : line)); setBoqSections(prev => prev.filter(row => row.id !== section.id)); setDeletingSection(null) }}>تأكيد حذف القسم</button><button type="button" onClick={() => setDeletingSection(null)}>إلغاء</button></> : <button type="button" title="حذف القسم" onClick={() => setDeletingSection(section.id)}>✕</button>}
                          </>}
                          <span className="text-xs font-bold">مجموع القسم: {fmt(subtotal)} {cur.symbol}</span>
                        </div>
                        {!isCollapsed && <>
                          {sectionRows.map(({ line: l, index: i }) => (
                    !projectAdvanced ? <div key={i} data-project-boq-line className="grid grid-cols-2 md:grid-cols-7 gap-2 items-end p-2 rounded-xl border border-slate-200 dark:border-slate-700">
                      <div className="text-xs font-bold">#{i + 1}</div>
                      <Field label="اسم البند"><input aria-label={`اسم البند ${i + 1}`} value={l.nameAr ?? ''} onChange={e => patchBoqLine(i, { nameAr: e.target.value })} className={inputCls} /></Field>
                      <Field label="الوصف"><input id={i === 0 ? 'project-first-boq-line' : undefined} aria-label={`وصف البند ${i + 1}`} value={l.descriptionAr} onChange={e => patchBoqLine(i, { descriptionAr: e.target.value })} className={inputCls} /></Field>
                      <Field label="الكمية"><input aria-label={`كمية البند ${i + 1}`} value={l.qty} onChange={e => patchBoqLine(i, { qty: e.target.value })} inputMode="decimal" className={inputCls} /></Field>
                      <Field label="السعر"><input aria-label={`سعر البند ${i + 1}`} value={l.unitPrice} onChange={e => patchBoqLine(i, { unitPrice: e.target.value })} inputMode="decimal" className={inputCls} /></Field>
                      <Field label="الوحدة"><input aria-label={`وحدة البند ${i + 1}`} value={l.unit} onChange={e => patchBoqLine(i, { unit: e.target.value })} className={inputCls} /></Field>
                      <Field label="ملاحظات اختيارية"><input aria-label={`ملاحظات البند ${i + 1}`} value={l.notes ?? ''} onChange={e => patchBoqLine(i, { notes: e.target.value })} className={inputCls} /></Field>
                    </div> : <div key={i} data-project-boq-line className="grid grid-cols-2 sm:grid-cols-7 gap-2 items-end p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700">
                      <div hidden={!projectAdvanced}><Field label="كود البند"><input value={l.code} onChange={(e) => patchBoqLine(i, { code: e.target.value })} className={inputCls} dir="ltr" placeholder={String(i + 1)} /></Field></div>
                      <div className="col-span-2"><Field label="وصف البند *"><input id={i === 0 ? 'project-first-boq-line' : undefined} value={l.descriptionAr} onChange={(e) => patchBoqLine(i, { descriptionAr: e.target.value })} className={inputCls} placeholder="أعمال حفر وردم…" /></Field></div>
                      <Field label="الوحدة *"><input value={l.unit} onChange={(e) => patchBoqLine(i, { unit: e.target.value })} className={inputCls} placeholder="م2 / م3 / طن" /></Field>
                      <Field label="الكمية *"><input value={l.qty} onChange={(e) => patchBoqLine(i, { qty: e.target.value })} inputMode="decimal" className={inputCls} dir="ltr" /></Field>
                      <Field label={`سعر الوحدة (${cur.symbol}) *`}><input value={l.unitPrice} onChange={(e) => patchBoqLine(i, { unitPrice: e.target.value })} inputMode="decimal" className={inputCls} dir="ltr" /></Field>
                      <div className="flex items-center gap-1.5">
                        <div className="flex-1 min-w-0" hidden={!projectAdvanced}>
                          <Field label="تكلفة تقديرية/وحدة" hint="">
                            <input value={l.estCost} onChange={(e) => patchBoqLine(i, { estCost: e.target.value })} inputMode="decimal" className={inputCls} dir="ltr" placeholder="اختياري" />
                          </Field>
                        </div>
                        {boqDraft.length > 1 && (
                          <button onClick={() => setBoqDraft((prev) => prev.filter((_, idx) => idx !== i))} title="حذف البند" className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 transition-all">✕</button>
                        )}
                      </div>
                      {boqSections.length > 0 && <div className="col-span-2 sm:col-span-7"><label className="text-xs text-slate-500">قسم البند <select aria-label="قسم البند" value={l.sectionId ?? ''} onChange={event => patchBoqLine(i, { sectionId: event.target.value || null })} className={inputCls}><option value="">بنود غير مصنفة</option>{boqSections.map(row => <option key={row.id} value={row.id}>{row.nameAr || 'قسم بلا اسم'}</option>)}</select></label></div>}
                      {Number(l.qty) > 0 && Number(l.unitPrice) > 0 && (
                        <div className="col-span-2 sm:col-span-7 text-[11px] font-bold text-emerald-600">
                          إجمالي البند: {fmt(Math.round(Number(l.qty) * toMinor(l.unitPrice, cur.decimals)))} {cur.symbol}
                        </div>
                      )}
                    </div>
                          ))}
                          <Btn variant="ghost" onClick={() => setBoqDraft(prev => [...prev, emptyBoqLine(section.id)])}>+ بند في هذا القسم</Btn>
                        </>}
                      </div>
                    })}
                  </div>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <Btn variant="ghost" onClick={() => setBoqDraft((prev) => [...prev, emptyBoqLine(boqSections.at(-1)?.id ?? null)])}>+ بند جديد</Btn>
                    <div className="text-[13px] font-black text-emerald-700 dark:text-emerald-300">
                      💰 قيمة العقد المحسوبة: {fmt(boqTotalMinor)} {cur.symbol} <span className="text-[10.5px] font-bold text-slate-400">({validBoqLines.length} بند)</span>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="p-3">
              <DocOutcome>الأثر: لا قيد عند فتح المشروع · القيود تبدأ من أول دفعة مقدمة أو مستخلص، وكلها منسوبة لمركز تكلفة هذا المشروع · «معاينة» تعرض مستند المشروع بقالب الفواتير قبل إنشائه.</DocOutcome>
            </div>
          </section>
        </InvoicePOSFrame>

        {/* §92: مسودات المشروع + لوحة المراجعة قبل الإنشاء */}
        <InvoiceDraftsModal open={projDraftsOpen} onClose={() => setProjDraftsOpen(false)} kind="project" drafts={advancedInvoiceDrafts} currency={cur} currentDraftId={projDraftId} onPick={applyProjectDraft} onDelete={deleteAdvancedInvoiceDraft} />
        <PrePostChecks issues={projectIssues} open={projChecksOpen} onClose={() => setProjChecksOpen(false)} />
      </div>
    )
  }

  /* ═══ محرر المستخلص — فاتورة المقاولات بنفس هيئة فاتورة البيع (طلب المالك) ═══ */
  if (extractFor) {
    return (
      <div data-extract-doc-editor>
        <InvoicePOSFrame
          kind="sale"
          modeLabel={editingExtract ? 'تعديل مستخلص صادر — قيد عاكس وإعادة بناء' : 'مستخلص أعمال'}
          currencyLabel={`${cur.code} · ${cur.symbol}`}
          dateLabel={exDate}
          branchLabel={setup.shopName ?? ''}
          userLabel={setup.ownerName ?? 'المالك'}
          activityLabel={setup.activityId ?? 'نشاط عام'}
          documentNumber={editingExtract ? `${editingExtract.extractNumber} (تعديل)` : `PRX-${extractFor.code}`}
          onBack={() => { setEditingExtract(null); setExtractFor(null); setExFinal(false) }}
          onNavigate={() => { /* لا تنقل أثناء التحرير */ }}
          onPartySearch={() => document.getElementById('extract-desc-field')?.focus()}
          onItemSearch={() => document.getElementById('extract-first-percent')?.focus()}
          onSaveDraft={() => toast.show('المستخلص يُسجل بـ«حفظ وترحيل» — بوابات الاعتماد وحد الائتمان تُفحص عندها')}
          onRestoreDraft={() => toast.show('لا مسودات للمستخلصات — النِّسَب تُحفظ تلقائياً مع كل بند')}
          onPrint={() => {
            const gross = exEffectiveGross
            if (gross <= 0) return toast.show('أدخل قيمة الأعمال أو نسب التنفيذ قبل المعاينة', 'error')
            previewDraftDoc(buildExtractDraftModel(), `معاينة المستخلص — ${extractFor.nameAr}`)
          }}
          onExportPdf={() => { toast.show('اختر «حفظ كـ PDF» في وجهة الطباعة 🖨️'); const gross = exEffectiveGross; if (gross > 0) previewDraftDoc(buildExtractDraftModel(), `مستخلص — ${extractFor.nameAr}`) }}
          onPost={() => { void (editingExtract ? saveExtractEdit() : saveExtract()) }}
          headerFields={
            <>
              {editingExtract && (
                <Field label="سبب التعديل (سجل تدقيق)" hint="يُوثَّق على القيد العاكس — لا تعديل بلا سبب">
                  <input data-extract-edit-reason value={exReason} onChange={(e) => setExReason(e.target.value)} className={inputCls} placeholder="تصحيح نسبة إنجاز بند / تعديل الاسترداد…" />
                </Field>
              )}
              {!editingExtract && <Field label="تاريخ فاتورة المستخلص" hint="اليوم أو تاريخ سابق صالح؛ الماكينة بتاريخ اليوم فقط"><input aria-label="تاريخ فاتورة المستخلص" type="date" max={todayLocalIso()} value={exDate} onChange={event => setExDate(event.target.value)} className={inputCls} /></Field>}
              <Field label="وصف الأعمال المنفذة">
                <input id="extract-desc-field" value={exDesc} onChange={(e) => setExDesc(e.target.value)} className={inputCls} placeholder="أعمال الأساسات…" />
              </Field>
              <Field label="الضريبة على المستخلص">
                <label className="flex items-center gap-2 h-10 px-3 rounded-xl border border-slate-300 dark:border-slate-600 cursor-pointer">
                  <input type="checkbox" checked={exVat} onChange={(e) => setExVat(e.target.checked)} className="accent-orange-600" />
                  <span className="text-[12px] font-bold text-slate-600 dark:text-slate-300">ض.ق.م {setup.vatPercent}٪ على قيمة الأعمال</span>
                </label>
              </Field>
              <Field label="التحصيل" hint={extractFor.clientId == null ? 'المستخلص الآجل ذو المتبقي يتطلب عميلاً مرتبطاً بالمشروع قبل الإصدار' : undefined}>
                <div className="flex gap-2">
                  {(['credit', 'cash'] as const).map((p) => (
                    <button key={p} onClick={() => setExPayment(p)} className={`flex-1 py-2 rounded-xl text-sm font-bold border transition-all ${exPayment === p ? 'bg-orange-600 text-white border-orange-600' : 'border-slate-300 dark:border-slate-600 text-slate-500'}`}>
                      {p === 'cash' ? 'نقدي فوري' : 'آجل (مستحق)'}
                    </button>
                  ))}
                </div>
              </Field>
              {exPayment === 'cash' && (
                <div className="sm:col-span-2">
                  <PaymentMethodPicker value={{ treasury: exTreasury, terminalPayment: exTerminal }} onChange={(value) => { setExTreasury(value.treasury); setExTerminal(value.terminalPayment) }} operation="receipt" />
                </div>
              )}
              {getAdvanceBalance(extractFor.id) > 0 && (
                <Field label={`استرداد من الدفعة المقدمة (رصيدها ${fmt(getAdvanceBalance(extractFor.id))})`} hint={`يخصم من مستحق هذا المستخلص ويطفئ التزام 2109${(() => {
                  const amount = exRecovery ? toMinor(exRecovery, cur.decimals) : 0
                  if (!amount) return ''
                  try {
                    const preview = allocateProjectAdvance(extractFor.id, clientAdvances, amount)
                    if (preview.recoveredVatMinor > 0) return ` · منها ضريبة تُعكس على 2102: ${fmt(preview.recoveredVatMinor)}`
                  } catch { /* يُرفض عند الحفظ برسالة واضحة */ }
                  return ''
                })()}`}>
                  <input value={exRecovery} onChange={(e) => setExRecovery(e.target.value)} inputMode="decimal" className={inputCls} placeholder="0 = لا استرداد" />
                </Field>
              )}
              <Field label="طبيعة المستخلص (جزئي / ختامي)">
                <div className="grid grid-cols-2 gap-1.5" data-extract-nature-toggle>
                  <button
                    type="button"
                    disabled={!!editingExtract?.isFinal}
                    onClick={() => setExFinal(false)}
                    className={`py-2 px-2 rounded-xl text-[11px] font-bold border-2 transition-all ${!exFinal ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}
                  >
                    مستخلص جاري / جزئي
                  </button>
                  <label className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl text-[11px] font-bold border-2 cursor-pointer transition-all ${exFinal ? 'border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}>
                    <input type="checkbox" checked={exFinal} disabled={!!editingExtract?.isFinal} onChange={(e) => setExFinal(e.target.checked)} className="w-3.5 h-3.5 shrink-0 accent-rose-600" />
                    <span>ختامي — لا مستخلصات بعده</span>
                  </label>
                </div>
                {editingExtract?.isFinal && <p className="text-xs text-amber-700">لا يمكن تحويل المستخلص الختامي الصادر إلى جزئي بالتعديل.</p>}
              </Field>
            </>
          }
          partyMeta={
            <div className="invoice-doc-partymeta">
              <span>المشروع: <b>{extractFor.code} — {extractFor.nameAr}</b></span>
              <span>العميل: <b>{extractFor.clientName || 'الجهة المالكة'}</b></span>
              <span>النمط: <b>{exMode === 'cost_plus' ? 'تكلفة + هامش — من التكاليف المؤهلة' : exMode === 'lines' ? 'بندي من BOQ' : 'مبلغ إجمالي'}</b></span>
              {editingExtract && <span className="text-amber-600 font-bold">تعديل مستخلص صادر — يعكس قيده ويعيد بناءه بنفس الرقم</span>}
              <span>محتجز: <b>{extractFor.retentionPercent}٪</b></span>
              <span>أعمال هذا المستخلص: <b className="text-emerald-600">{fmt(exEffectiveGross)} {cur.symbol}</b></span>
            </div>
          }
        >
          <section className="invoice-shell invoice-reference-shell overflow-visible rounded-b-2xl border-x border-b border-slate-300 bg-white shadow-lg dark:border-slate-700 dark:bg-card-dark" data-extract-lines>
            <div className="invoice-lines-panel min-w-0 overflow-visible border-b border-slate-200 bg-white dark:border-slate-700 dark:bg-card-dark">
              <div className="invoice-lines-toolbar flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-l from-orange-500/10 to-transparent p-3 dark:border-slate-700">
                <div className="invoice-lines-toolbar-title"><b>أعمال هذا المستخلص</b><small>{exMode === 'cost_plus' ? 'تكاليف المشروع المؤهلة حتى التاريخ × (1 + هامش الفئة) تراكمياً − المستخلصات السابقة — تُحسب تلقائياً' : 'نسب تنفيذ تراكمية لكل بند من جدول الكميات — قيمة الشريحة تُحسب تلقائياً'}</small></div>
                <div className="invoice-lines-kpis">
                  <div className="invoice-kpi"><small>الأعمال</small><b className="text-emerald-600">{fmt(exEffectiveGross)} {cur.symbol}</b></div>
                  <div className="invoice-kpi"><small>محتجز {extractFor.retentionPercent}٪</small><b className="text-amber-600">{fmt(Math.round(((exEffectiveGross) * extractFor.retentionPercent) / 100))}</b></div>
                  <div className="invoice-kpi"><small>مستحق متوقع</small><b className="text-orange-600">{fmt((exEffectiveGross) + Math.round(((exEffectiveGross) * (exVat ? setup.vatPercent : 0)) / 100) - Math.round(((exEffectiveGross) * extractFor.retentionPercent) / 100) - (exRecovery ? toMinor(exRecovery, cur.decimals) : 0))}</b></div>
                </div>
              </div>
              {exMode === 'cost_plus' ? (
                <CostPlusExtractPanel preview={exCostPlus} fmt={fmt} currencySymbol={cur.symbol} />
              ) : (
              <>
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-b border-slate-200 dark:border-slate-700">
                {extractBoq.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {([['lines', 'بندي من جدول الكميات'], ['gross', 'مبلغ إجمالي (جزئي أو كامل)']] as const).map(([m, label]) => (
                      <button key={m} onClick={() => setExMode(m)} className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border-2 transition-all ${exMode === m ? 'border-orange-500/50 bg-orange-500/10 text-orange-700 dark:text-orange-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                ) : <span className="text-[11px] font-bold text-slate-500">نسب سريعة للمستخلص الجزئي:</span>}
                <div className="flex flex-wrap items-center gap-1" data-extract-quick-slices>
                  <span className="text-[11px] text-slate-400 font-bold ml-1">تعبئة دفعة جزئية:</span>
                  {[
                    [10, '+10٪ جزئي'],
                    [25, '+25٪ جزئي'],
                    [50, '+50٪ جزئي'],
                    [100, '100٪ المتبقي (ختامي)'],
                  ].map(([pct, label]) => (
                    <button
                      key={pct}
                      type="button"
                      disabled={!!editingExtract?.isFinal || !!editingExtract?.lines?.some(line => line.newExecutedQty != null)}
                      onClick={() => applyPartialSlicePercent(Number(pct))}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-orange-500/30 bg-orange-500/5 text-orange-700 dark:text-orange-300 hover:bg-orange-500/15 transition-all"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              {exMode === 'lines' && extractBoq.length > 0 && <div className="flex gap-2 p-2"><button type="button" aria-pressed={exEntryKind === 'quantity'} onClick={() => setExEntryKind('quantity')} className="rounded border p-2 text-xs">إدخال بالكميات</button><button type="button" aria-pressed={exEntryKind === 'percent'} disabled={!!editingExtract?.lines?.some(line => line.newExecutedQty != null)} onClick={() => setExEntryKind('percent')} className="rounded border p-2 text-xs">إدخال بالنسبة</button></div>}
              {exMode === 'lines' && extractBoq.length > 0 && exEntryKind === 'quantity' ? (
                <div className="p-3"><ExtractQuantityEditor project={extractFor} items={extractBoq} history={exHistory} values={exQty} setValues={setExQty} mode={exQtyMode} setMode={setExQtyMode} acceptEstimatedPrior={exAcceptEstimate} setAcceptEstimatedPrior={setExAcceptEstimate} fmt={fmt} currency={cur.symbol} tolerancePercent={exTolerance} /></div>
              ) : exMode === 'lines' && extractBoq.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-500">
                      <tr>
                        <th className="p-2 text-right font-bold">البند</th>
                        <th className="p-2 text-center font-bold">مفوتر سابقاً ٪</th>
                        <th className="p-2 text-center font-bold">كمية هذا المستخلص</th>
                        <th className="p-2 text-center font-bold">جديد ٪ (تراكمي)</th>
                        <th className="p-2 text-left font-bold">قيمة الشريحة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {exLinesPreview.rows.map(({ boq: b, prevPercent, newPercent, sliceMinor }, idx) => {
                        const slicePct = newPercent !== null && newPercent > prevPercent ? newPercent - prevPercent : 0
                        const sliceQty = slicePct > 0 ? Number(((b.qty * slicePct) / 100).toFixed(3)) : ''
                        return (
                          <tr key={b.id} className="border-t border-slate-100 dark:border-slate-800">
                            <td className="p-2 font-bold text-slate-700 dark:text-slate-200">
                              {b.code} — {sectionedBoqDescription(extractFor, boqItems, b.id, b.descriptionAr)}
                              <span className="block text-[10px] font-normal text-slate-400">إجمالي البند: {b.qty} {b.unit} × {fmt(b.unitPriceMinor)}</span>
                            </td>
                            <td className="p-2 text-center text-slate-500">{prevPercent}٪</td>
                            <td className="p-2 text-center">{sliceQty || '—'} (تقديري من النسبة)</td>
                            <td className="p-2">
                              <input
                                id={idx === 0 ? 'extract-first-percent' : undefined}
                                value={exLines[b.id] ?? ''} inputMode="decimal" placeholder={`${prevPercent}`}
                                onChange={(e) => setExLines((s) => ({ ...s, [b.id]: e.target.value }))}
                                className="w-20 mx-auto block text-center rounded-lg border border-slate-300 dark:border-slate-600 bg-transparent py-1 text-[12px] font-bold"
                              />
                              {newPercent !== null && (newPercent < prevPercent || newPercent > 100) && (
                                <div className="text-[10px] text-red-500 text-center font-bold mt-0.5">{newPercent > 100 ? 'أقصاها 100' : 'لا تقل عن السابق'}</div>
                              )}
                            </td>
                            <td className="p-2 text-left font-bold tabular-nums text-emerald-600">{sliceMinor > 0 ? fmt(sliceMinor) : '—'}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                    <tfoot className="bg-orange-500/10">
                      <tr>
                        <td colSpan={4} className="p-2 font-bold text-orange-700 dark:text-orange-300">إجمالي أعمال هذا المستخلص</td>
                        <td className="p-2 text-left font-black tabular-nums text-orange-700 dark:text-orange-300">{fmt(exLinesPreview.grossMinor)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <div className="p-4">
                  <Field label={`قيمة الأعمال المنفذة في هذا المستخلص (${cur.symbol}) *`} hint={`قيمة العقد: ${fmt(extractFor.contractValueMinor)} · مفوتر سابقاً قبل الإشعارات: ${fmt(projectExtracts.filter((e) => e.projectId === extractFor.id).reduce((sum, e) => sum + e.totals.grossMinor, 0))}`}><input value={exGross} onChange={(e) => setExGross(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
                </div>
              )}
              </>
              )}
            </div>
            <div className="p-3 space-y-2">
              {exFinal && <label className="block rounded bg-amber-500/10 p-2 text-xs font-bold"><input type="checkbox" checked={exConfirmedFinal === exFinalSignature} onChange={e => setExConfirmedFinal(e.target.checked ? exFinalSignature : '')} /> راجعت حصر جميع البنود والكميات المتبقية وأؤكد أن هذا المستخلص ختامي ولا مستخلصات بعده.</label>}
              <div className="rounded-xl bg-orange-500/10 border border-orange-500/30 p-3 text-[12px] font-bold text-orange-700 dark:text-orange-300">
                يُخصم محتجز {extractFor.retentionPercent}٪ تلقائياً ويقيد على 1105 حتى التسليم النهائي · «معاينة» تعرض المستخلص بقالب الفواتير قبل تسجيله — هذه هي فاتورة الجهة المالكة.
              </div>
              <DocOutcome>الأثر: <b>1104 العميل</b> مديناً بصافي المستخلص · <b>4107 إيراد المقاولات</b> دائناً · <b>1105 محتجز لدى العملاء</b> بالنسبة المحتجزة · والضريبة على <b>2102</b>.</DocOutcome>
            </div>
          </section>
        </InvoicePOSFrame>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><HardHat className="w-6 h-6 text-orange-500" /> مشروعات المقاولات</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="ghost" onClick={() => navigate('/contracting/extracts')} data-nav-project-extracts>
            <Receipt className="w-4 h-4 text-emerald-600" /> قسم المستخلصات (فواتير الأعمال)
          </Btn>
          <Btn variant="ghost" onClick={() => navigate('/contracting/expenses')} data-nav-project-expenses>
            <Hammer className="w-4 h-4 text-rose-600" /> قسم مصروفات المشروعات
          </Btn>
          <Btn onClick={() => { setProjectAdvanced(false); setOpen(true) }}><Plus className="w-4 h-4" /> مشروع جديد</Btn>
        </div>
      </div>

      <details className="rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-700">
        <summary className="cursor-pointer font-bold">كيف أسجل إنجاز المشروع؟</summary>
        <p className="mt-2">لتسجيل التنفيذ دون فاتورة، افتح «حصر أعمال المشاريع»، اختر المشروع وأدخل الكمية المنفذة التراكمية لكل بند ثم احفظ الحصر. يمكن تجهيز مسودة مستخلص من الحصر المحفوظ.</p>
        <p className="mt-1">لإصدار فاتورة، افتح قسم المستخلصات وأدخل كمية هذه الفترة فقط؛ يُحسب السابق والتراكمي وقيمة الفترة تلقائياً. تسجيل الحصر وحده لا ينشئ قيداً مالياً.</p>
        <div className="mt-2 flex flex-wrap gap-2"><Btn variant="ghost" onClick={() => navigate('/contracting/surveys')}>حصر أعمال المشاريع</Btn><Btn variant="ghost" onClick={() => navigate('/contracting/extracts')}>قسم المستخلصات</Btn></div>
      </details>
      {projects.length === 0 ? (
        <EmptyState icon="🏗️" title="لا مشروعات بعد" sub="أنشئ مشروعك الأول: عقد بقيمة ونسبة محتجز، ثم سجّل المستخلصات والمصروفات من أقسامها المستقلة — الربحية تُحسب تلقائياً" />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700">
          <table className="w-full text-sm">
            <thead className="bg-orange-500/10 text-orange-700 dark:text-orange-300">
              <tr>{['الكود', 'المشروع', 'العميل', 'قيمة العقد', 'الإنجاز', 'الربح حتى الآن', 'الحالة المالية', ''].map((h) => <th key={h} className="px-3 py-2.5 text-right font-bold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {projects.map((p) => {
                const pr = reviewedProfit(p.id)
                return (
                  <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-orange-500/5 transition-colors">
                    <td className="px-3 py-2.5 font-black">{p.code}</td>
                    <td className="px-3 py-2.5 font-bold"><div className="flex flex-wrap items-center gap-2">{p.nameAr}
                      <select aria-label={`حالة تنفيذ ${p.nameAr}`} className="rounded-lg border border-slate-300 bg-transparent px-2 py-1 text-xs" value={p.operationalStatus ?? (p.status === 'completed' ? 'finished' : 'running')} disabled={p.status !== 'active'} title={p.status !== 'active' ? 'المشروع مقفل مالياً ولا يُعاد فتحه من هنا' : 'حالة التنفيذ لا تقفل الحسابات أو تسوي المحتجز'} onChange={event => {
                        const next = event.target.value as ProjectOperationalStatus
                        if (next !== (p.operationalStatus ?? 'running')) { setStatusReason(''); setStatusChange({ project: p, next, branch: activeBranchId, user: currentUserId }) }
                      }}>
                        <option value="running">جاري</option><option value="on_hold">مؤجل</option><option value="cancelled">ملغي</option><option value="finished">منتهي</option>
                      </select></div></td>
                    <td className="px-3 py-2.5">{p.clientName || '—'}</td>
                    <td className="px-3 py-2.5">{fmt(p.contractValueMinor)} {cur.symbol}</td>
                    <td className="px-3 py-2.5">
                      {pr ? <div className="flex items-center gap-2">
                        <div className="w-20 h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                          <div className="h-full bg-orange-500 transition-all" style={{ width: `${pr.progressPercent}%` }} />
                        </div>
                        <span className="text-[11px] font-bold">{pr.progressPercent}٪</span>
                      </div> : <span role="status" className="text-amber-700">يلزم مراجعة قيود المشروع</span>}
                    </td>
                    <td className={`px-3 py-2.5 font-black ${pr && pr.profitMinor >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{pr ? fmt(pr.profitMinor) : '—'}</td>
                    <td className="px-3 py-2.5">
                      <span className={`px-2 py-1 rounded-lg text-[11px] font-bold ${p.status === 'active' ? 'bg-sky-500/10 text-sky-600' : 'bg-emerald-500/10 text-emerald-600'}`}>
                        {projectSystemStatusLabel(p.status)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex gap-1 justify-end">
                        {p.status === 'active' && (
                          <>
                            <button onClick={() => openAdvance(p)} title="دفعة مقدمة من العميل" className="p-2 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all hover:scale-110"><Wallet2 className="w-4 h-4" /></button>
                            <button onClick={() => { setCoDate(todayLocalIso()); setCoKind('amount'); setCoFor(p) }} title="أمر تغيير على العقد" className="p-2 rounded-lg text-slate-400 hover:text-violet-600 hover:bg-violet-500/10 transition-all hover:scale-110"><FilePlus2 className="w-4 h-4" /></button>
                            {pr && pr.retentionHeldMinor > 0 && (
                              <button onClick={() => openRelease(p)} title={`الإفراج عن المحتجز (${fmt(pr.retentionHeldMinor)}) وإقفال المشروع`} className="p-2 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-500/10 transition-all hover:scale-110"><Banknote className="w-4 h-4" /></button>
                            )}
                          </>
                        )}
                        <button onClick={() => navigate(`/accounting/ifrs?tab=onerous&project=${p.id}`)} data-onerous-open={p.id} title="العقد الضعيف وتكاليف العقد (IFRS 15) — مركز الخسارة وتقدير تكلفة الإكمال" className="p-2 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-500/10 transition-all hover:scale-110"><FileWarning className="w-4 h-4" /></button>
                        <button onClick={() => setFsFor(p)} data-final-settlement-open={p.id} title="التسوية الختامية — مسودة للمراجعة، والاعتماد وحده يُقفل المشروع" className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all hover:scale-110"><FileCheck2 className="w-4 h-4" /></button>
                        {finalExtractReopenEnabled && getFinalExtractLock(p.id).finalExtract != null && (
                          <button onClick={() => setReopenFor(p)} data-final-reopen-open={p.id} title="إعادة فتح الختامي — مستند إداري مؤرَّخ يرفع قفل التعديل؛ الختامي وقيده لا يتغيران (تجريبي)" className="p-2 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-500/10 transition-all hover:scale-110"><LockOpen className="w-4 h-4" /></button>
                        )}
                        <button
                          onClick={() => setCommFor(p)}
                          title={staffCommissions.some((c) => c.source === 'project' && c.sourceId === p.id && c.status !== 'cancelled') ? 'عليه عمولة موظف — إدارتها من شاشة الموظفين' : 'عمولة موظف عن المشروع'}
                          className={`p-2 rounded-lg transition-all hover:scale-110 ${staffCommissions.some((c) => c.source === 'project' && c.sourceId === p.id && c.status !== 'cancelled') ? 'text-violet-500 bg-violet-500/10' : 'text-slate-400 hover:text-violet-600 hover:bg-violet-500/10'}`}
                        ><HandCoins className="w-4 h-4" /></button>
                        {((p.clientId != null && !customers.some(c => c.id === p.clientId)) || (p.clientId == null && projectExtracts.some(e => e.projectId === p.id && e.payment === 'credit' && e.totals.dueMinor > (e.advanceRecoveryMinor ?? 0)))) && (
                          <button onClick={() => openLegacyReview(p)} data-legacy-project-review title="مراجعة ربط ذمة مستخلص تاريخي بلا عميل" className="px-2 py-1 rounded-lg text-xs font-bold text-amber-700 bg-amber-500/10">مراجعة الذمة</button>
                        )}
                        <button onClick={() => openProjectEdit(p)} data-project-edit title="تعديل بيانات المشروع (القيمة قبل أول مستخلص فقط)" className="p-2 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all hover:scale-110"><Pencil className="w-4 h-4" /></button>
                        <button onClick={() => { setProjectToDelete(p); setDeleteProjectReason(''); setDeleteProjectPin(''); setDeleteProjectFingerprint(useRawDataStore.getState().previewProjectDeletionFingerprint(p.id)) }} disabled={!canDeleteProject} title={canDeleteProject ? 'حذف مشروع غير مرحّل' : 'تحتاج صلاحية حذف مشروع غير مرحّل'} className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 disabled:opacity-40"><Trash2 className="w-4 h-4" /></button>
                        <button onClick={() => setViewing(p)} title="التفاصيل والقيود" className="p-2 rounded-lg text-slate-400 hover:text-orange-600 hover:bg-orange-500/10 transition-all hover:scale-110"><Eye className="w-4 h-4" /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* التفاصيل */}
      <Modal open={!!statusChange} onClose={() => { if (!statusPending.current) setStatusChange(null) }} title="تغيير حالة تنفيذ المشروع">
        <div className="space-y-3 text-sm">
          <p>تغيير «{statusChange?.project.nameAr}» إلى «{statusChange ? statusLabels[statusChange.next] : ''}».</p>
          <p>مؤجل وملغي ومنتهي توقف الأعمال الجديدة. «منتهي» حالة تنفيذ فقط؛ لا تقفل الحسابات ولا تسوي المحتجز. تبقى السجلات والتسويات والتصحيحات المتاحة بضوابطها؛ العودة إلى جاري تستأنف العمل ما لم يُقفل المشروع مالياً.</p>
          <Field label="سبب التغيير"><input aria-label="سبب تغيير حالة المشروع" maxLength={300} value={statusReason} onChange={event => setStatusReason(event.target.value)} className={inputCls} /></Field>
          <div className="flex gap-2"><Btn onClick={() => void changeOperationalStatus()} disabled={statusBusy || !statusReason.trim()}>تأكيد تغيير الحالة</Btn><Btn variant="ghost" onClick={() => setStatusChange(null)} disabled={statusBusy}>تراجع</Btn></div>
        </div>
      </Modal>
      <Modal open={!!projectToDelete} onClose={() => { if (!deletingProject) { setProjectToDelete(null); setDeleteProjectPin('') } }} title="تأكيد حذف مشروع غير مرحّل">
        {projectToDelete && <div className="space-y-4">
          <p>حذف «{projectToDelete.code} — {projectToDelete.nameAr}» وبنوده والبيانات التخطيطية المرتبطة؟</p>
          <p className="text-sm">البنود: {boqItems.filter(b => b.projectId === projectToDelete.id).length}، الميزانيات: {projectBudgets.filter(b => b.projectId === projectToDelete.id).length}، المهام: {projectTasks.filter(t => t.projectId === projectToDelete.id).length}، أوامر التغيير: {changeOrders.filter(c => c.projectId === projectToDelete.id).length}، العروض المرئية المرتبطة: {quotations.filter(q => q.projectId === projectToDelete.id && !q.deletedAt).length}.</p>
          <p className="text-sm text-amber-700">لا يُحذف المشروع إذا كانت له مستندات أو حركات مرحّلة أو روابط أخرى تحتاج مراجعة. تُحذف العروض المرتبطة ويُحفظ رقمها وسبب الحذف في سجل التدقيق. أغلق نوافذ المشروع الأخرى قبل الحذف.</p>
          <Field label="سبب حذف المشروع"><input aria-label="سبب حذف المشروع" value={deleteProjectReason} onChange={e => setDeleteProjectReason(e.target.value)} className={inputCls} /></Field>
          <Field label="الرقم السري للمالك"><input type="password" autoComplete="off" aria-label="الرقم السري للمالك لحذف المشروع" value={deleteProjectPin} disabled={deletingProject} onChange={e => setDeleteProjectPin(e.target.value)} className={inputCls} /></Field>
          <div className="flex justify-end gap-2"><Btn variant="ghost" disabled={deletingProject} onClick={() => { setProjectToDelete(null); setDeleteProjectPin('') }}>تراجع</Btn><Btn onClick={() => void confirmProjectDeletion()} disabled={deletingProject || !deleteProjectReason.trim() || !deleteProjectPin}>{deletingProject ? 'جارٍ الحذف…' : 'تأكيد حذف المشروع'}</Btn></div>
        </div>}
      </Modal>
      <Modal open={!!viewingLive} onClose={() => setViewing(null)} title={viewingLive ? `${viewingLive.code} — ${viewingLive.nameAr}` : ''} wide>
        {viewingLive && <div className="text-xs text-slate-500 space-y-1"><p><CustomerProfileSummary profile={customers.find(customer => customer.id === viewingLive.clientId)} /></p><p><DocumentContactSummary history={viewingLive.customerContactHistory} customerId={viewingLive.clientId} /></p></div>}
        {viewingLive && <ProjectClosureReview project={viewingLive} date={todayLocalIso()} extracts={projectExtracts} drafts={projectExtractDrafts} orders={changeOrders} context={{ advances: clientAdvances, tasks: projectTasks, subContracts, custodyFiles }} />}
        {viewingLive && !profit && <p role="alert" className="text-amber-700">يلزم مراجعة المستخلصات وتحصيلات المحتجز وتكاليف المشروع ومرتجعات الشراء أو توزيعات الرواتب وقيودها — أو فاتورة بيع إضافية مربوطة بالمشروع لا تطابق قيدها — قبل عرض الربحية.</p>}
        {viewingLive && profit && (
          <div className="space-y-4 text-sm">
            <p className="text-amber-700 text-xs">الربحية تشمل توزيعات قسائم 5102 المثبتة فقط؛ لا تشمل المسير المجمّع أو القسائم بلا توزيع. راجع اكتمال الرواتب قبل الاعتماد.</p>
            {profit.additionalSalesCount > 0 && (
              <p data-project-additional-sales className="text-xs text-slate-600" title="الإيراد من حسابات 4xxx والتكلفة من 5xxx في قيود الفواتير الإضافية ومرتجعاتها — بعد مطابقة 4101/4102 و5101 بمستنداتها بالقرش">
                تشمل البطاقة {profit.additionalSalesCount} فاتورة بيع إضافية مربوطة بالمشروع{profit.additionalReturnsCount > 0 ? ` و${profit.additionalReturnsCount} مرتجعاً لها` : ''}: إيراد {fmt(profit.additionalRevenueMinor)} وتكلفة {fmt(profit.additionalCostMinor)} — من قيودها بعد مطابقتها بمستنداتها. أي فاتورة أو مرتجع لا يطابق قيده يوقف البطاقة برسالة محددة.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" data-project-customer-preview onClick={() => previewProject(viewingLive.id)}><Printer size={14} /> معاينة وطباعة بيان المشروع</Btn>
              <Btn variant="ghost" data-project-new-invoice onClick={() => {
                /* بلاغ المالك (2026-10-17): «لماذا لم تظهر بنود المشروع في الفاتورة تلقائياً؟»
                   ⇒ الفاتورة تُفتح وبنود جدول الكميات معبأة فيها (أصناف خدمة مضمونة)،
                   لا مشروعاً وعميلاً فقط. */
                const boq = boqItems.filter((b) => b.projectId === viewingLive.id)
                openSalesInvoiceWindow(undefined, {
                  projectId: viewingLive.id,
                  customerId: viewingLive.clientId ?? undefined,
                  lines: boq.map((b) => ({
                    itemId: ensureServiceItemForFreeLine({ nameAr: b.descriptionAr, unitAr: b.unit, priceMinor: b.unitPriceMinor }),
                    qty: b.qty,
                    unitPriceMinor: b.unitPriceMinor,
                  })),
                  notes: boq.length ? `فاتورة مشروع ${viewingLive.code} — معبأة من جدول الكميات (${boq.length} بنداً)` : undefined,
                })
              }} title="فاتورة بيع كاملة بنافذة الفاتورة المتقدمة — مربوطة بهذا المشروع ومعبأة ببنود جدول الكميات وعميله"><ShoppingCart size={14} /> فاتورة بيع لهذا المشروع</Btn>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="rounded-xl bg-emerald-500/10 p-3"><div className="text-[11px] text-slate-500">المستخلصات{profit.additionalSalesCount > 0 ? ' + فواتير إضافية' : ''}</div><div className="font-black text-emerald-600">{fmt(profit.extractedMinor + profit.additionalRevenueMinor)}</div>{profit.additionalSalesCount > 0 && <div className="text-[10px] text-slate-400">مستخلصات {fmt(profit.extractedMinor)} · إضافيات {fmt(profit.additionalRevenueMinor)}</div>}</div>
              <div className="rounded-xl bg-rose-500/10 p-3"><div className="text-[11px] text-slate-500">التكاليف{profit.additionalSalesCount > 0 ? ' + تكلفة الإضافيات' : ''}</div><div className="font-black text-rose-600">{fmt(profit.costsMinor + profit.additionalCostMinor)}</div>{profit.additionalSalesCount > 0 && <div className="text-[10px] text-slate-400">مشروع {fmt(profit.costsMinor)} · إضافيات {fmt(profit.additionalCostMinor)}</div>}</div>
              <div className="rounded-xl bg-orange-500/10 p-3"><div className="text-[11px] text-slate-500">الربح ({profit.marginPercent}٪)</div><div className={`font-black ${profit.profitMinor >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{fmt(profit.profitMinor)}</div></div>
              <div className="rounded-xl bg-amber-500/10 p-3"><div className="text-[11px] text-slate-500">محتجز قائم</div><div className="font-black text-amber-600">{fmt(profit.retentionHeldMinor)}</div></div>
            </div>

            {retentionReleases.some(row => row.projectId === viewingLive.id) && (
              <section data-project-retention-allocations className="rounded-xl border border-amber-500/20 p-3 space-y-2">
                <h3 className="font-bold">تحصيلات المحتجز وتوزيعها على المستخلصات</h3>
                <p className="text-xs text-slate-500">الدليل للتخصيص المحفوظ فقط؛ لا يثبت استحقاق الضمان أو التسوية البنكية، ولا يتيح عكس التحصيل.</p>
                {retentionReleases.filter(row => row.projectId === viewingLive.id).map(release => (
                  <div key={release.id} className="rounded-lg bg-slate-500/5 p-2">
                    <p>التحصيل #{release.id} · {release.date} · {fmt(release.amountMinor)} {cur.symbol} · قيد #{release.journalEntryId}</p>
                    {release.allocationEvidence ? (
                      <ul className="mt-1 list-disc list-inside text-xs">
                        {release.allocationEvidence.allocations.map(part => {
                          const extract = viewExtracts.find(row => row.id === part.extractId)
                          return <li key={part.extractId}>{extract?.extractNumber ?? `#${part.extractId}`} · قيد المستخلص #{part.journalEntryId} · {fmt(part.amountMinor)} {cur.symbol}</li>
                        })}
                      </ul>
                    ) : <p className="text-xs text-amber-700">تحصيل تاريخي بلا تخصيص محفوظ على المستخلصات — راجع الأدلة قبل أي تسوية.</p>}
                  </div>
                ))}
              </section>
            )}

            <div>
              <div className="font-bold text-[12px] text-slate-500 mb-1 flex items-center gap-1"><TrendingUp className="w-4 h-4" /> توزيع التكاليف</div>
              <div className="grid grid-cols-5 gap-1.5 text-center">
                {(Object.keys(COST_KIND_LABELS) as CostKind[]).map((k) => (
                  <div key={k} className="rounded-xl bg-slate-500/5 p-2">
                    <div className="text-[10px] text-slate-500">{COST_KIND_LABELS[k].icon} {COST_KIND_LABELS[k].nameAr}</div>
                    <div className="font-bold text-[12px]">{fmt(profit.costsByKind[k])}</div>
                  </div>
                ))}
              </div>
            </div>

            {viewingLive && projectContractType(viewingLive) === 'cost_plus' && (
              <div className="rounded-xl border border-orange-500/30 bg-orange-500/5 p-3 space-y-2" data-project-cost-plus-card>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <b className="text-orange-800 dark:text-orange-200">عقد تكلفة + هامش — التكاليف المؤهلة والفوترة</b>
                  <button type="button" data-project-cost-plus-ceiling-raise onClick={() => { setCoDate(todayLocalIso()); setCoKind('ceiling'); setCoTitle('رفع السقف التعاقدي'); setCoFor(viewingLive) }} className="text-[11px] font-bold text-violet-700 dark:text-violet-300 hover:underline">أمر تغيير لرفع السقف</button>
                  <span className="text-slate-500" data-project-cost-plus-margins>{COST_KINDS.map((k) => `${COST_KIND_LABELS[k].nameAr} ${projectCostPlusMargins(viewingLive)[k]}٪`).join(' · ')}{viewingLive.costPlusCeilingMinor ? ` · سقف ${fmt(viewingLive.costPlusCeilingMinor)} ${cur.symbol}` : ' · بلا سقف'}</span>
                </div>
                {viewingCostPlus.breakdown ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-center text-[12px]" data-project-cost-plus-summary>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">تكاليف مؤهلة حتى اليوم</span><b>{fmt(viewingCostPlus.breakdown.eligibleMinor)}</b></div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">الهامش</span><b>{fmt(viewingCostPlus.breakdown.markupMinor)}</b></div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">المستحق التراكمي بعد السقف</span><b className="text-emerald-600">{fmt(viewingCostPlus.breakdown.cappedBillableMinor)}</b></div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">المستخلصات السابقة الصافية</span><b className="text-orange-600">{fmt(viewingCostPlus.breakdown.priorClaimedMinor)}</b></div>
                  </div>
                ) : <p className="text-xs text-rose-700" data-project-cost-plus-error>تعذر احتساب التكلفة + هامش — راجع بنود التكلفة</p>}
                <div>
                  <div className="font-bold text-[12px] text-slate-500 mb-1 flex items-center justify-between">
                    <span>بنود التكلفة — علم «غير قابل للفوترة» يستبعد البند من فوترة التكلفة + هامش لا من 5110 والربحية</span>
                    <b>{viewCosts.length} بنداً</b>
                  </div>
                  {viewCosts.length === 0 ? (
                    <p className="text-[11px] text-slate-500">لا تكاليف مسجلة على المشروع — أضفها من تبويب التكاليف لتدخل في المستخلص بهامش فئتها.</p>
                  ) : (
                    <ul className="space-y-1">
                      {viewCosts.map((c) => {
                        const locked = projectExtracts.some((e) => e.costPlus?.costIds.includes(c.id))
                        return (
                          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-900 px-2 py-1 text-[11.5px]" data-project-cost-row={c.id}>
                            <span className="flex flex-wrap items-center gap-2">
                              <b className="font-mono">{c.expenseNumber ?? `PEX-${c.id}`}</b>
                              <span>{c.date.slice(0, 10)}</span>
                              <span>{COST_KIND_LABELS[c.kind].icon} {COST_KIND_LABELS[c.kind].nameAr}</span>
                              <span className="text-slate-500">{c.description || '—'}</span>
                            </span>
                            <span className="flex items-center gap-2">
                              <b className="tabular-nums">{fmt(c.amountMinor)} {cur.symbol}</b>
                              <button
                                type="button"
                                aria-pressed={c.nonBillable === true}
                                disabled={locked}
                                title={locked ? 'البند دخل في مستخلص صادر — لا يُغيَّر' : c.nonBillable ? 'اجعله قابلاً للفوترة' : 'وسم «غير قابل للفوترة» — يُستبعد من مستخلص التكلفة + هامش'}
                                onClick={() => { try { useDataStore.getState().setProjectCostNonBillable(c.id, c.nonBillable !== true) } catch (error) { toast.show((error as Error).message, 'error') } }}
                                data-project-cost-non-billable={c.id}
                                className={`px-2 py-0.5 rounded-lg border text-[10.5px] font-bold disabled:opacity-50 ${c.nonBillable ? 'bg-rose-500/10 border-rose-500/40 text-rose-700' : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700'}`}
                              >
                                {c.nonBillable ? 'غير قابل للفوترة' : 'قابل للفوترة'}
                              </button>
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {/* بلاغ المالك (2026-10-17): «لماذا لا يمكن معاينة بنود المشروع بعد إنشائه وبكل حرية؟»
                ⇒ جدول الكميات كاملاً في نافذة العرض: كود ووصف ووحدة وكمية وسعر وإجمالي وتقدم. */}
            {(() => {
              const boq = boqItems.filter((b) => b.projectId === viewingLive.id)
              return (
                <div data-project-boq-preview>
                  <div className="font-bold text-[12px] text-slate-500 mb-1 flex items-center justify-between">
                    <span className="flex items-center gap-1"><BookOpenText className="w-4 h-4" /> بنود المشروع — جدول الكميات (BOQ)</span>
                    <b className="text-slate-700 dark:text-slate-200">{boq.length} بنداً · {fmt(boq.reduce((a, b) => a + boqItemTotal(b), 0))} {cur.symbol}</b>
                  </div>
                  {boq.length === 0 ? (
                    <div className="rounded-xl bg-slate-500/5 p-3 text-[11.5px] text-slate-500">لا بنود كميات لهذا المشروع — تُضاف من تعديل المشروع (تبويب جدول الكميات).</div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                      <table className="w-full text-[12px]">
                        <thead className="bg-slate-500/10 text-slate-600 dark:text-slate-300">
                          <tr>{['كود البند', 'الوصف', 'الوحدة', 'الكمية', 'سعر الوحدة', 'الإجمالي', 'التكلفة التقديرية', 'الإنجاز'].map((h) => <th key={h} className="px-3 py-1.5 text-right font-bold">{h}</th>)}</tr>
                        </thead>
                        <tbody>
                          {boq.map((b) => (
                            <tr key={b.id} className="border-t border-slate-100 dark:border-slate-800">
                              <td className="px-3 py-1.5 font-mono font-bold">{b.code}</td>
                              <td className="px-3 py-1.5">{viewingLive.boqSections?.find(section => section.id === b.sectionId)?.nameAr && <span className="text-slate-500">{viewingLive.boqSections.find(section => section.id === b.sectionId)?.nameAr} — </span>}{b.nameAr && b.nameAr !== b.descriptionAr && <b>{b.nameAr} — </b>}{b.descriptionAr}{b.notes && <span className="block text-xs text-slate-500">ملاحظات: {b.notes}</span>}</td>
                              <td className="px-3 py-1.5">{b.unit}</td>
                              <td className="px-3 py-1.5">{b.qty}</td>
                              <td className="px-3 py-1.5">{fmt(b.unitPriceMinor)}</td>
                              <td className="px-3 py-1.5 font-bold">{fmt(boqItemTotal(b))}</td>
                              <td className="px-3 py-1.5 text-rose-600">{fmt(Math.round(b.qty * b.estCostMinor))}</td>
                              <td className="px-3 py-1.5">{b.progressPercent}٪</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )
            })()}

            {viewExtracts.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                <p className="px-3 py-2 text-xs text-slate-500">قيم المستخلصات في هذا الجدول عند الإصدار، قبل الإشعارات أو الإفراج عن المحتجز؛ راجع تقارير المشروع للأرصدة الحالية.</p>
                <table className="w-full text-[12px]">
                  <thead className="bg-orange-500/10 text-orange-700 dark:text-orange-300">
                    <tr>{['المستخلص', 'التاريخ', 'الأعمال', 'المحتجز', 'المستحق', ''].map((h, i) => <th key={i} className="px-3 py-2 text-right font-bold">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {viewExtracts.map((e) => (
                      <tr key={e.id} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="px-3 py-2 font-bold">{e.extractNumber}</td>
                        <td className="px-3 py-2">{e.date.slice(0, 10)}</td>
                        <td className="px-3 py-2">{fmt(e.totals.grossMinor)}</td>
                        <td className="px-3 py-2 text-amber-600">{fmt(e.totals.retentionMinor)}</td>
                        <td className="px-3 py-2 font-bold">{fmt(e.totals.dueMinor)}</td>
                        <td className="px-3 py-2 flex items-center gap-1">
                          <button onClick={() => setViewExtract(e)} data-extract-review title="مراجعة المستخلص — كل البيانات والقيد والطباعة والتعديل" className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all"><Eye size={13} /></button>
                          <button onClick={() => openExtractEditor(e)} data-extract-edit title="تعديل المستخلص — قيد عاكس وإعادة بناء بنفس الرقم" className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all"><Pencil size={13} /></button>
                          <button onClick={() => printExtractClientInvoice(e)} data-extract-client-invoice-print title="طباعة فاتورة احترافية للعميل (فاتورة مستخلص)" className="px-2 py-1 rounded-lg text-[11px] font-bold bg-teal-500/10 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20 transition-all flex items-center gap-1"><FileText size={12} /> فاتورة للعميل</button>
                          <button onClick={() => printExtract(e)} title="طباعة المستخلص للجهة المالكة" className="p-1.5 rounded-lg text-slate-400 hover:text-orange-600 hover:bg-orange-500/10 transition-all"><Printer size={13} /></button>
                          <button onClick={() => openRefund(e)} title="إشعار دائن (رفض جزء من الأعمال بعد الاعتماد)" className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-500/10 transition-all text-[12px] font-black">↩️</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* §94: المشروع مربوط بأطرافه — فواتير عملائه ومشتريات مورديه وعمولات موظفيه في مكان واحد */}
            {(() => {
              const prjSales = sales.filter((x) => x.projectId === viewingLive.id)
              const prjPurchases = purchases.filter((x) => x.projectId === viewingLive.id)
              const prjComms = staffCommissions.filter((c) => c.source === 'project' && c.sourceId === viewingLive.id)
              if (!prjSales.length && !prjPurchases.length && !prjComms.length) return null
              return (
                <div className="space-y-3" data-project-parties>
                  {prjSales.length > 0 && (
                    <div>
                      <div className="font-bold text-[12px] text-slate-500 mb-1 flex items-center justify-between">
                        <span className="flex items-center gap-1"><ShoppingCart className="w-4 h-4" /> فواتير بيع المشروع (العملاء)</span>
                        <b className="text-emerald-600">{fmt(prjSales.reduce((a, x) => a + x.totals.totalMinor, 0))} {cur.symbol}</b>
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-emerald-500/20">
                        <table className="w-full text-[12px]">
                          <thead className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"><tr>{['الفاتورة', 'التاريخ', 'العميل', 'الإجمالي', 'المحصل'].map((h) => <th key={h} className="px-3 py-1.5 text-right font-bold">{h}</th>)}</tr></thead>
                          <tbody>
                            {prjSales.map((x) => (
                              <tr key={x.id} className="border-t border-slate-100 dark:border-slate-800">
                                <td className="px-3 py-1.5 font-bold">{x.invoiceNumber}</td>
                                <td className="px-3 py-1.5">{x.date.slice(0, 10)}</td>
                                <td className="px-3 py-1.5">{customers.find((c) => c.id === x.customerId)?.nameAr ?? x.partyName ?? 'نقدي'}</td>
                                <td className="px-3 py-1.5 font-bold">{fmt(x.totals.totalMinor)}</td>
                                <td className="px-3 py-1.5">{fmt(x.paidMinor ?? 0)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                  {prjPurchases.length > 0 && (
                    <div>
                      <div className="font-bold text-[12px] text-slate-500 mb-1 flex items-center justify-between">
                        <span className="flex items-center gap-1"><Truck className="w-4 h-4" /> مشتريات المشروع (الموردون)</span>
                        <b className="text-rose-600">{fmt(prjPurchases.reduce((a, x) => a + x.grandTotalMinor, 0))} {cur.symbol}</b>
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-rose-500/20">
                        <table className="w-full text-[12px]">
                          <thead className="bg-rose-500/10 text-rose-700 dark:text-rose-300"><tr>{['الفاتورة', 'التاريخ', 'المورد', 'الإجمالي'].map((h) => <th key={h} className="px-3 py-1.5 text-right font-bold">{h}</th>)}</tr></thead>
                          <tbody>
                            {prjPurchases.map((x) => (
                              <tr key={x.id} className="border-t border-slate-100 dark:border-slate-800">
                                <td className="px-3 py-1.5 font-bold">{x.invoiceNumber}</td>
                                <td className="px-3 py-1.5">{x.date.slice(0, 10)}</td>
                                <td className="px-3 py-1.5">{suppliers.find((c) => c.id === x.supplierId)?.nameAr ?? '—'}</td>
                                <td className="px-3 py-1.5 font-bold">{fmt(x.grandTotalMinor)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                  {prjComms.length > 0 && (
                    <div>
                      <div className="font-bold text-[12px] text-slate-500 mb-1 flex items-center gap-1"><Users2 className="w-4 h-4" /> عمولات موظفي المشروع</div>
                      <div className="overflow-x-auto rounded-xl border border-sky-500/20">
                        <table className="w-full text-[12px]">
                          <thead className="bg-sky-500/10 text-sky-700 dark:text-sky-300"><tr>{['الكود', 'الموظف', 'القيمة', 'الحالة'].map((h) => <th key={h} className="px-3 py-1.5 text-right font-bold">{h}</th>)}</tr></thead>
                          <tbody>
                            {prjComms.map((c) => (
                              <tr key={c.id} className="border-t border-slate-100 dark:border-slate-800">
                                <td className="px-3 py-1.5 font-bold">{c.code}</td>
                                <td className="px-3 py-1.5">{employees.find((e) => e.id === c.employeeId)?.nameAr ?? '—'}</td>
                                <td className="px-3 py-1.5 font-bold">{fmt(c.amountMinor)}</td>
                                <td className="px-3 py-1.5">{c.status === 'accrued' ? 'مستحقة' : c.status === 'paid' ? 'مصروفة ✅' : 'ملغاة'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {viewEntries.map((e) => (
              <div key={e.id} className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                <div className="bg-rose-500/10 px-3 py-2 flex items-center gap-2 text-rose-700 dark:text-rose-300 font-bold text-[12px]">
                  <BookOpenText className="w-4 h-4" /> قيد #{e.entryNumber} — {e.description}
                </div>
                <table className="w-full text-[12px]"><tbody>
                  {e.lines.map((l, i) => (
                    <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                      <td className="px-3 py-1.5">{l.accountCode} — {ACCOUNT_NAMES[l.accountCode] ?? ''}</td>
                      <td className="px-3 py-1.5 text-emerald-600 font-bold">{l.debit ? fmt(l.debit) : ''}</td>
                      <td className="px-3 py-1.5 text-rose-600 font-bold">{l.credit ? fmt(l.credit) : ''}</td>
                    </tr>
                  ))}
                </tbody></table>
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal open={!!legacyProject} onClose={() => setLegacyProject(null)} title="مراجعة ربط مستخلصات تاريخية">
        {legacyProject && <div className="space-y-3 text-sm" data-legacy-project-review-modal>
          <p>المشروع {legacyProject.code} — {legacyProject.nameAr}؛ الجهة المسجلة: {legacyProject.clientName}. {legacyProject.clientId == null ? 'بلا عميل مرتبط.' : `رقم العميل السابق #${legacyProject.clientId} غير ظاهر هنا؛ لا يقبل الاستبدال إذا كان موجوداً في فرع آخر أو له سجلات أخرى.`} لا يفترض النظام هوية الجهة أو عدم وجود تحصيل خارج سجلاته.</p>
          <p>هذه المراجعة للمالك بعد مطابقة العقد والدفتر والتحصيلات. يفحص النظام القيود والتخصيصات المسجلة، ويمنع الحالات غير المطابقة أو غير المدعومة بدلاً من تخمين تسويتها.</p>
          {legacyProject.clientId != null && <section className="space-y-2 border-t border-b border-slate-300 py-3">
            <h3 className="font-bold">استعادة السجل الأصلي من نسخة احتياطية مطابقة</h3>
            <p>لا يستبدل هذا الإجراء قاعدة البيانات أو ينقل القيود. تُقبل فقط نسخة من إصدار البيانات الحالي تطابق بقية السجلات والعملاء الآخرين؛ بصمة الملف تكشف التلف ولا تثبت مصدر النسخة أو صحة الهوية. راجع النقاط وحد الائتمان وسجل العميل بنفسك قبل التأكيد.</p>
            <Field label="ملف النسخة الاحتياطية JSON"><input aria-label="ملف نسخة العميل المفقود" type="file" accept=".json,application/json" onChange={e => pickRecoveryBackup(e.target.files?.[0])} /></Field>
            <Btn variant="soft" disabled={!recoveryBackup} onClick={checkRecovery}>فحص نسخة العميل</Btn>
            {recoveryPreview && <>
              <p role="status">النسخة: {recoveryPreview.backupShopName} — {recoveryPreview.backupDate} — بصمة الملف {recoveryPreview.backupChecksum}. العميل #{recoveryPreview.customer.id}: {recoveryPreview.customer.nameAr} — الهاتف {recoveryPreview.customer.phone || 'غير مسجل'} — الفرع {recoveryPreview.customer.branchId ?? 'الرئيسي الافتراضي'}.</p>
              <p>العنوان: {recoveryPreview.customer.address || 'غير مسجل'}، {recoveryPreview.customer.city || 'غير مسجل'} — رقم المبنى: {recoveryPreview.customer.buildingNo || 'غير مسجل'} — الرمز البريدي: {recoveryPreview.customer.postalCode || 'غير مسجل'} — البريد: {recoveryPreview.customer.email || 'غير مسجل'} — الرقم القومي: {recoveryPreview.customer.nationalId || 'غير مسجل'} — الرقم الضريبي: {recoveryPreview.customer.taxNumber || 'غير مسجل'} — السجل التجاري: {recoveryPreview.customer.commercialReg || 'غير مسجل'}.</p>
              <p>حد الائتمان: {fmt(recoveryPreview.customer.creditLimitMinor)} {cur.symbol} — نقاط الولاء: {recoveryPreview.customer.loyaltyPoints ?? 0} — الحالة: {recoveryPreview.customer.active === false ? 'موقوف' : 'نشط'} — قائمة الأسعار: {recoveryPreview.customer.priceListId ?? 'الافتراضية'} — ملاحظات: {recoveryPreview.customer.notes || 'لا يوجد'}.</p>
              <p>الرصيد المحسوب من السجلات الحالية ({recoveryPreview.scopeName}): <strong>{fmt(recoveryPreview.balanceMinor)} {cur.symbol}</strong> (السالب لصالح العميل). يجب مطابقة التحصيلات خارج النظام أيضاً.</p>
              <div className="overflow-auto max-h-48"><table className="w-full text-xs" aria-label="كشف العميل قبل استعادة السجل"><thead><tr><th>التاريخ</th><th>المستند</th><th>مدين</th><th>دائن</th><th>الرصيد</th></tr></thead><tbody>{recoveryPreview.statement.map((row, index) => <tr key={index}><td>{row.date}</td><td>{row.docLabel}</td><td>{fmt(row.debitMinor)}</td><td>{fmt(row.creditMinor)}</td><td>{fmt(row.balanceMinor)}</td></tr>)}</tbody></table></div>
              <Field label="سبب استعادة السجل"><input aria-label="سبب استعادة العميل" className={inputCls} maxLength={300} value={recoveryReason} onChange={e => setRecoveryReason(e.target.value)} /></Field>
              <label className="flex gap-2 items-start"><input type="checkbox" checked={recoveryConfirmed} onChange={e => setRecoveryConfirmed(e.target.checked)} /> أقرّ بمطابقة أصل النسخة وهوية العميل وجميع بياناته وحده ونقاطه وكشفه والتحصيلات خارج النظام، وأفهم أن النسخة قديمة وأن مطابقة الملف ليست إثبات ملكية.</label>
              <Btn disabled={!recoveryConfirmed || !recoveryReason.trim()} onClick={saveRecovery}>استعادة سجل العميل فقط</Btn>
            </>}
          </section>}

          <Field label="العميل بعد مطابقة العقد والمستندات">
            <select aria-label="عميل المستخلص التاريخي" className={inputCls} value={legacyCustomerId} onChange={e => { setLegacyCustomerId(e.target.value); setLegacyPreview(null); setLegacyConfirmed(false) }}>
              <option value="">— اختر عميلاً —</option>
              {customers.map(c => <option key={c.id} value={c.id}>{c.nameAr} (#{c.id})</option>)}
            </select>
          </Field>
          <Btn variant="soft" disabled={!legacyCustomerId} onClick={checkLegacyReview}>فحص قبل الربط</Btn>
          {legacyPreview && <>
            <p role="status">التغير الصافي في رصيد العميل {fmt(legacyPreview.dueMinor)} {cur.symbol} من {legacyPreview.extractCount} مستخلص. لا يُنشأ قيد أو تحصيل جديد.</p>
            <p>رصيد العميل قبل الربط: <strong>{fmt(legacyPreview.balanceBeforeMinor)} {cur.symbol}</strong> — بعده: <strong>{fmt(legacyPreview.balanceAfterMinor)} {cur.symbol}</strong> (الرصيد السالب لصالح العميل).</p>
            <p>الأدلة التي فحصها النظام للمشروع (لا تعني وحدها إثبات ملكية العميل أو التحصيل خارج النظام):</p>
            <div className="overflow-auto max-h-40">
              <table className="w-full text-xs" aria-label="أدلة مراجعة المشروع"><thead><tr><th>المستند أو الحركة</th><th>المبلغ</th></tr></thead>
                <tbody>{legacyPreview.evidence.map((item, index) => <tr key={index} className="border-t border-slate-200 dark:border-slate-700"><td className="p-2">{item.description}</td><td className="p-2">{fmt(item.amountMinor)} {cur.symbol}</td></tr>)}</tbody>
              </table>
            </div>
            <p>الجدول يعرض المستندات التي تتغير عند الربط؛ توزيع الشيكات والمبالغ تحت الحساب تقديري ولا يُعد تخصيصاً محفوظاً. يجب مطابقة أي تحصيل خارج النظام يدوياً.</p>
            <div className="overflow-auto max-h-64">
              <table className="w-full text-xs" aria-label="أثر الربط على المستندات">
                <thead><tr><th>المستند</th><th>قبل الربط</th><th>بعد الربط</th></tr></thead>
                <tbody>{legacyPreview.documents.map(doc => (
                  <tr key={doc.docKey} className="border-t border-slate-200 dark:border-slate-700">
                    <td className="p-2">{doc.docLabel}</td>
                    {([['before', doc.beforeRemainingMinor, doc.beforeSettledMinor, doc.beforeSources], ['after', doc.afterRemainingMinor, doc.afterSettledMinor, doc.afterSources]] as const).map(([side, remaining, settled, sources]) => (
                      <td key={side} className="p-2 align-top">
                        {remaining == null ? 'لم يكن منسوباً للعميل' : <>
                          <div>المتبقي {fmt(remaining)} {cur.symbol} — المطفأ {fmt(settled ?? 0)} {cur.symbol}</div>
                          {sources.map((source, index) => <div key={index}>{source.description}: {fmt(source.amountMinor)} {cur.symbol}</div>)}
                        </>}
                      </td>
                    ))}
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <Field label="سبب المراجعة"><input aria-label="سبب مراجعة الربط" className={inputCls} maxLength={300} value={legacyReason} onChange={e => setLegacyReason(e.target.value)} /></Field>
            <label className="flex gap-2 items-start"><input type="checkbox" checked={legacyConfirmed} onChange={e => setLegacyConfirmed(e.target.checked)} /> أقرّ أنني طابقت هوية العميل والعقد والمستخلصات والدفتر والتحصيلات داخل النظام وخارجه، والأرصدة والتوزيعات المعروضة، وأعلم أن التوزيعات التقديرية ليست تخصيصات محفوظة.</label>
            <Btn disabled={!legacyConfirmed || !legacyReason.trim()} onClick={saveLegacyReview}>توثيق الربط</Btn>
          </>}
        </div>}
      </Modal>

      {/* §94-مراجعة: تعديل بيانات المشروع — القيمة مقفولة بعد أول مستخلص (أوامر التغيير هي الباب) */}
      <Modal open={!!editPrj} onClose={() => { if (!epPending.current) setEditPrj(null) }} extraWide title={editPrj ? `تعديل ${editPrj.code} — ${editPrj.nameAr}` : ''} subtitle="بيانات العقد والمواعيد والأقسام والبنود — الكود والحالة لا يتغيران">
        {editPrj && (() => {
          const locked = projectExtracts.some((e) => e.projectId === editPrj.id)
          const clientLocked = locked || clientAdvances.some((advance) => advance.projectId === editPrj.id)
          const boqLocked = editPrj.status !== 'active' || locked || clientLocked || projectSurveys.some(row => row.projectId === editPrj.id) || projectExtractDrafts.some(row => row.projectId === editPrj.id) || projectCloseouts.some(row => row.projectId === editPrj.id) || changeOrders.some(row => row.projectId === editPrj.id && row.status !== 'draft') || projectCosts.some(row => row.projectId === editPrj.id) || boqItems.some(row => row.projectId === editPrj.id && row.progressPercent !== 0) || projectTasks.some(row => row.projectId === editPrj.id && row.boqItemId != null)
          const quoteLocked = quotations.some(row => row.projectId === editPrj.id && row.status === 'won')
          const patchEditLine = (index: number, patch: Partial<BoqDraft>) => setEpLines(previous => previous.map((line, i) => i === index ? { ...line, ...patch } : line))
          const editTotal = epLines.filter(isValidBoqLine).reduce((sum, line) => sum + Math.round(Number(line.qty) * toMinor(line.unitPrice, cur.decimals)), 0)
          return (
            <div className="grid grid-cols-2 gap-3" data-project-edit-modal>
              <Field label="اسم المشروع *"><input className={inputCls} value={epName} onChange={(e) => setEpName(e.target.value)} aria-label="اسم المشروع" /></Field>
              <Field label="الجهة المالكة (العميل) *"><input className={inputCls} value={epClient} onChange={(e) => setEpClient(e.target.value)} aria-label="الجهة المالكة" /></Field>
              <Field label="ربط سجل العميل" hint={clientLocked ? '🔒 لا يُغيّر الربط بعد مستخلص أو دفعة مقدمة — راجع المحاسب' : 'تُنسب مستخلصات المشروع إلى العميل المرتبط'}>{clientLocked ? <input className={inputCls} disabled value={epClientId} aria-label="ربط العميل" /> : <CustomerQuickPicker parties={customers} value={epClientId ? Number(epClientId) : 0} onChange={id => { setEpClientId(id ? String(id) : ''); const customer = useDataStore.getState().customers.find(row => row.id === id); if (customer && !epClient.trim()) setEpClient(customer.nameAr) }} cashLabel="بلا ربط" label="بحث العميل" cashValue={0} />}</Field>
              <div className="col-span-2 text-xs text-slate-500"><CustomerProfileSummary profile={customers.find(customer => customer.id === Number(epClientId))} /><br />{(editPrj.clientId ?? null) === (epClientId ? Number(epClientId) : null) ? <DocumentContactSummary history={editPrj.customerContactHistory} customerId={editPrj.clientId} /> : <span>تُسجل بيانات التواصل عند حفظ الربط الجديد.</span>}</div>
              <Field label={`قيمة العقد — بدون ضريبة (${cur.code})`} hint={locked ? '🔒 صدرت مستخلصات — تعديل القيمة بأمر تغيير فقط' : epLines.length ? 'تُحسب من بنود جدول الكميات عند تغييرها' : 'صافية بلا ض.ق.م · قبل أول مستخلص فقط'}>
                <input className={inputCls} type="number" disabled={locked || epLines.length > 0} value={locked || epLines.length ? String(editPrj.contractValueMinor / 10 ** cur.decimals) : epValue} onChange={(e) => setEpValue(e.target.value)} aria-label="قيمة العقد" />
              </Field>
              <Field label="ضريبة قيمة العقد" hint={epVatInclusive === '' ? 'القيمة صافية قبل الضريبة' : `شاملة ${epVatInclusive}٪ — الصافي المخزَّن: ${fmt(epValue ? netFromInclusiveVat(toMinor(epValue, cur.decimals), Number(epVatInclusive)) : 0)} ${cur.symbol}`}>
                <select aria-label="ضريبة قيمة العقد" data-project-edit-contract-vat className={inputCls} value={epVatInclusive} onChange={(e) => setEpVatInclusive(e.target.value)} disabled={locked}>
                  <option value="">صافية — قبل الضريبة</option>
                  {CONTRACT_VAT_PERCENTS.map((pct) => <option key={pct} value={String(pct)}>شاملة للضريبة {pct}٪</option>)}
                </select>
              </Field>
              <Field label="أساس الاعتراف بالإيراد (IFRS 15)" hint="من العقد — يُحجب مركز العقد إن تُرك بلا تحديد">
                <select aria-label="أساس الاعتراف بالإيراد" data-project-edit-revenue-recognition className={inputCls} value={epRecognition} onChange={(e) => setEpRecognition(e.target.value as '' | RevenueRecognitionBasis)}>
                  <option value="">غير محدد — راجع العقد</option>
                  {(Object.keys(REVENUE_RECOGNITION_LABELS) as RevenueRecognitionBasis[]).map((key) => <option key={key} value={key}>{REVENUE_RECOGNITION_LABELS[key]}</option>)}
                </select>
              </Field>
              <Field label="دليل الأساس من العقد" hint="بند/طبيعة الأعمال — مطلوب عند اختيار الأساس">
                <input aria-label="دليل أساس الاعتراف" data-project-edit-revenue-recognition-evidence className={inputCls} maxLength={REVENUE_RECOGNITION_EVIDENCE_MAX} value={epRecognitionEvidence} onChange={(e) => setEpRecognitionEvidence(e.target.value)} />
              </Field>
              <Field label="نوع العقد" hint="قياسي: إعادة قياس الكميات · مقطوعية: نسبة إنجاز فقط (لا أوامر تغيير كمية)">
                <select aria-label="نوع العقد" data-project-edit-contract-type className={inputCls} value={epContractType} onChange={(e) => setEpContractType(e.target.value as '' | ContractType)}>
                  <option value="">قياسي (إعادة قياس) — الافتراضي</option>
                  {(Object.keys(CONTRACT_TYPE_LABELS) as ContractType[]).map((key) => <option key={key} value={key}>{CONTRACT_TYPE_LABELS[key]}</option>)}
                </select>
              </Field>
              <Field label="هامش تجاوز الكميات ٪ (قياسي)" hint="يُستخلص الزائد عن كميات العقد حتى هذا الهامش دون أمر تغيير">
                <input aria-label="هامش تجاوز الكميات" data-project-edit-quantity-tolerance className={inputCls} type="number" min={0} max={QUANTITY_TOLERANCE_MAX_PERCENT} disabled={epContractType === 'lump_sum' || epContractType === 'cost_plus'} value={epContractType === 'lump_sum' || epContractType === 'cost_plus' ? '0' : epQuantityTolerance} onChange={(e) => setEpQuantityTolerance(e.target.value)} />
              </Field>
              {epContractType === 'cost_plus' && (
                <CostPlusContractFields anchorPrefix="project-edit" margins={epCostPlusMargins} onMargin={(kind, value) => setEpCostPlusMargins((prev) => ({ ...prev, [kind]: value }))} ceiling={epCostPlusCeiling} onCeiling={setEpCostPlusCeiling} disabled={locked} currencySymbol={cur.symbol} inputCls={inputCls} />
              )}
              <Field label="محتجز ضمان الأعمال ٪" hint="يؤثر على المستخلصات القادمة فقط"><input className={inputCls} type="number" value={epRetention} onChange={(e) => setEpRetention(e.target.value)} aria-label="نسبة المحتجز" /></Field>
              <Field label="مدير المشروع"><PartyQuickPicker parties={employees.filter(employee => employee.active || employee.id === Number(epManager))} value={epManager ? Number(epManager) : 0} onChange={id => setEpManager(id ? String(id) : '')} cashLabel="لاحقاً" label="بحث مدير المشروع" cashValue={0} /></Field>
              <Field label="تصنيفات المشروع"><input className={inputCls} value={epTags} onChange={event => setEpTags(event.target.value)} placeholder="حكومي، تشطيبات" aria-label="تصنيفات المشروع" /></Field>
              <Field label="رقم العقد الرسمي"><input className={inputCls} value={epContractNo} onChange={(e) => setEpContractNo(e.target.value)} aria-label="رقم العقد" /></Field>
              <Field label="تاريخ التسليم لل site"><input className={inputCls} type="date" value={epStart} onChange={(e) => setEpStart(e.target.value)} aria-label="تاريخ التسليم" /></Field>
              <Field label="موعد التسليم المتوقع"><input className={inputCls} type="date" value={epEnd} onChange={(e) => setEpEnd(e.target.value)} aria-label="موعد التسليم" /></Field>
              <Field label="موقع الأعمال"><input className={inputCls} value={epLocation} onChange={(e) => setEpLocation(e.target.value)} aria-label="موقع الأعمال" /></Field>
              <Field label="اسم المهندس المسؤول"><input className={inputCls} value={epEngineer} onChange={(e) => setEpEngineer(e.target.value)} aria-label="اسم المهندس المسؤول" /></Field>
              <Field label="تاريخ التسليم الفعلي" hint="يستخدم مع مدة الضمان لمؤشر تقويمي فقط؛ راجع العقد والتسليم والاستحقاق"><input className={inputCls} type="date" value={epHandover} onChange={(e) => setEpHandover(e.target.value)} aria-label="تاريخ التسليم الفعلي" /></Field>
              <Field label="فترة الضمان/الصيانة (أشهر)" hint="تُحسب من تاريخ التسليم الفعلي"><input className={inputCls} type="number" min={0} value={epDlpMonths} onChange={(e) => setEpDlpMonths(e.target.value)} aria-label="فترة الضمان بالشهور" /></Field>
              <Field label="ملاحظات"><input className={inputCls} value={epNotes} onChange={(e) => setEpNotes(e.target.value)} aria-label="ملاحظات" /></Field>
              <section className="col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-3" data-project-edit-boq>
                <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-bold">أقسام وبنود جدول الكميات</h3><p className="text-xs text-slate-500">إجمالي البنود: {fmt(editTotal)} {cur.symbol} — تُحفظ مع بيانات المشروع مع المحافظة على هوية البنود.</p></div><div className="flex gap-2"><Btn variant="ghost" disabled={boqLocked} onClick={() => setEpSections(previous => [...previous, { id: crypto.randomUUID(), nameAr: '' }])}>إضافة قسم</Btn><Btn variant="ghost" disabled={boqLocked || quoteLocked} onClick={() => setEpLines(previous => [...previous, emptyBoqLine()])}>إضافة بند</Btn></div></div>
                {boqLocked && <p className="text-xs text-amber-700">الجدول للعرض فقط لوجود حصر أو تنفيذ أو مستند مرتبط؛ يحمي ذلك السجلات السابقة. قد تفرض عملية الحفظ قيوداً إضافية.</p>}
                {quoteLocked && !boqLocked && <p className="text-xs text-amber-700">المشروع مرتبط بعرض فائز: لا تُغيّر الكميات أو الأسعار أو عدد البنود دون مراجعة العقد المعتمد.</p>}
                {epSections.map((section, i) => <div key={section.id} className="flex gap-2"><input aria-label={`اسم القسم ${i + 1}`} className={inputCls} disabled={boqLocked} value={section.nameAr} onChange={event => setEpSections(previous => previous.map(row => row.id === section.id ? { ...row, nameAr: event.target.value } : row))} placeholder="اسم القسم" /><Btn variant="ghost" disabled={boqLocked || epLines.some(line => line.sectionId === section.id)} onClick={() => setEpSections(previous => previous.filter(row => row.id !== section.id))}>حذف القسم</Btn></div>)}
                {epLines.map((line, i) => <div key={line.id ?? `new-${i}`} className="grid grid-cols-2 md:grid-cols-4 gap-2 rounded-lg border p-2" data-project-edit-boq-line>
                  <Field label="كود البند"><input aria-label={`كود البند ${i + 1}`} className={inputCls} disabled={boqLocked} value={line.code} onChange={event => patchEditLine(i, { code: event.target.value })} /></Field>
                  <Field label="اسم البند"><input aria-label={`اسم البند ${i + 1}`} className={inputCls} disabled={boqLocked} value={line.nameAr ?? ''} onChange={event => patchEditLine(i, { nameAr: event.target.value })} /></Field>
                  <Field label="ملاحظات البند"><input aria-label={`ملاحظات البند ${i + 1}`} className={inputCls} disabled={boqLocked} value={line.notes ?? ''} onChange={event => patchEditLine(i, { notes: event.target.value })} /></Field>
                  <Field label="وصف البند"><input aria-label={`وصف البند ${i + 1}`} className={inputCls} disabled={boqLocked} value={line.descriptionAr} onChange={event => patchEditLine(i, { descriptionAr: event.target.value })} /></Field>
                  <Field label="القسم"><select aria-label={`قسم البند ${i + 1}`} className={inputCls} disabled={boqLocked} value={line.sectionId ?? ''} onChange={event => patchEditLine(i, { sectionId: event.target.value || null })}><option value="">بدون قسم</option>{epSections.map(section => <option key={section.id} value={section.id}>{section.nameAr || 'قسم بلا اسم'}</option>)}</select></Field>
                  <Field label="الوحدة"><input aria-label={`وحدة البند ${i + 1}`} className={inputCls} disabled={boqLocked} value={line.unit} onChange={event => patchEditLine(i, { unit: event.target.value })} /></Field>
                  <Field label="الكمية"><input aria-label={`كمية البند ${i + 1}`} type="number" min="0" step="0.001" className={inputCls} disabled={boqLocked || quoteLocked} value={line.qty} onChange={event => patchEditLine(i, { qty: event.target.value })} /></Field>
                  <Field label="سعر الوحدة"><input aria-label={`سعر البند ${i + 1}`} type="number" min="0" step="any" className={inputCls} disabled={boqLocked || quoteLocked} value={line.unitPrice} onChange={event => patchEditLine(i, { unitPrice: event.target.value })} /></Field>
                  <Field label="التكلفة التقديرية للوحدة"><input aria-label={`تكلفة البند ${i + 1}`} type="number" min="0" step="any" className={inputCls} disabled={boqLocked} value={line.estCost} onChange={event => patchEditLine(i, { estCost: event.target.value })} /></Field>
                  <div className="flex items-end"><Btn variant="ghost" disabled={boqLocked || quoteLocked} onClick={() => setEpLines(previous => previous.filter((_, index) => index !== i))}>حذف البند</Btn></div>
                </div>)}
              </section>
              <div className="col-span-2 flex gap-2 justify-end pt-1">
                <Btn variant="ghost" disabled={epSaving} onClick={() => setEditPrj(null)}>إلغاء</Btn>
                <Btn disabled={epSaving} onClick={saveProjectEdit} data-project-edit-save><Pencil size={14} /> حفظ التعديلات</Btn>
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* الإفراج عن المحتجزات — باختيار الخزينة (طلب المالك) */}
      {/* دفعة مقدمة من العميل */}
      <Modal open={!!advanceFor} onClose={() => { if (!advPending.current) setAdvanceFor(null) }} title={advanceFor ? `دفعة مقدمة — ${advanceFor.nameAr}` : ''} subtitle="مستند دفعة مقدمة: تحصيل قبل تنفيذ الأعمال">
        {advanceFor && (
          <div className="space-y-3">
            <div className="text-[12px] text-slate-500 bg-sky-500/5 rounded-xl p-3">
              الدفعة المقدمة التزام (2109) لا إيراد — لأن الأعمال لم تُنفَّذ بعد. تُسترد تدريجياً من المستخلصات القادمة، ويُخصم من مستحق المستخلص بما فيه حصتها الضريبية فلا تُحتسب الضريبة مرتين.
              {getAdvanceBalance(advanceFor.id) > 0 && <> الرصيد الحالي: <b>{fmt(getAdvanceBalance(advanceFor.id))}</b></>}
            </div>
            {/* الدفعات السابقة لهذا المشروع: واقعتها الضريبية، مسترد/مردود، ومراجعة السجلات القديمة بلا تعديل */}
            {clientAdvances.filter(advance => advance.projectId === advanceFor.id).length > 0 && (
              <section className="rounded-xl border border-slate-200 dark:border-slate-700 p-2.5 space-y-2" aria-label="دفعات المشروع السابقة">
                <div className="text-[12px] font-bold text-sky-700 dark:text-sky-300">دفعات المشروع السابقة</div>
                {clientAdvances.filter(advance => advance.projectId === advanceFor.id).map(advance => {
                  const available = advance.amountMinor - advance.recoveredMinor - (advance.refundedMinor ?? 0)
                  const vatRemaining = advance.tax ? advance.tax.vatMinor - (advance.recoveredVatMinor ?? 0) - (advance.refundedVatMinor ?? 0) : 0
                  const refunds = clientAdvanceRefunds.filter(row => row.advanceId === advance.id)
                  return (
                    <div key={advance.id} className="rounded-lg bg-slate-50 dark:bg-slate-800/50 p-2 text-[11.5px] space-y-1.5" data-project-advance-row>
                      <div className="flex flex-wrap items-center gap-2">
                        <b>{advance.date} · {fmt(advance.amountMinor)}</b>
                        {advance.tax ? (advance.tax.vatMinor > 0
                          ? <span className="text-emerald-700 dark:text-emerald-300">ضريبة عند القبض {fmt(advance.tax.vatMinor)} ({advance.tax.percent}٪) · مستند: {ADVANCE_TAX_DOCUMENT_KIND_LABELS[advance.tax.documentKind]} {advance.tax.documentReference} · استحقاق {advance.tax.taxPointDate}</span>
                          : <span className="text-slate-500">بلا ضريبة عند القبض — الأساس: {advance.tax.basis}</span>)
                          : <span className="text-amber-700 dark:text-amber-300" role="status">سجل قديم بلا واقعة ضريبية موثقة — مراجعة: قد تستحق الضريبة عند القبض؛ لا يُعدَّل تلقائياً</span>}
                        <span className="ms-auto text-slate-500">مسترد {fmt(advance.recoveredMinor)}{advance.refundedMinor ? ` · مردود ${fmt(advance.refundedMinor)}` : ''} · متاح {fmt(available)}</span>
                        {available > 0 && <button type="button" className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold disabled:opacity-40" disabled={advSaving} onClick={() => { setRefundFor(refundFor === advance.id ? null : advance.id); setRefundAmount(''); setRefundDate(todayLocalIso()); setRefundEvidence(''); setRefundTaxNotice(''); setRefundReason(''); setRefundConfirmed(false); setRefundError(null) }}>{refundFor === advance.id ? 'إغلاق' : `رد من الدفعة (متاح ${fmt(available)})`}</button>}
                      </div>
                      {refunds.map(row => <div key={row.id} className="text-slate-500">رد {row.number} · {row.date} · {fmt(row.amountMinor)} (صافي {fmt(row.netMinor)}{row.vatMinor ? ` + ضريبة ${fmt(row.vatMinor)}` : ''}) · دليل: {row.evidenceReference}{row.taxNoticeReference ? ` · إشعار: ${row.taxNoticeReference}` : ''} · السبب: {row.reason}</div>)}
                      {refundFor === advance.id && (
                        <div className="space-y-2 border-t border-rose-300/30 pt-2">
                          <Field label={`المبلغ المردود (${cur.symbol})`}><input aria-label="مبلغ رد الدفعة" value={refundAmount} disabled={advSaving} onChange={event => setRefundAmount(event.target.value)} placeholder={String(available)} inputMode="numeric" className={inputCls} /></Field>
                          <Field label="تاريخ الرد"><input aria-label="تاريخ رد الدفعة" type="date" max={todayLocalIso()} value={refundDate} disabled={advSaving} onChange={event => setRefundDate(event.target.value)} className={inputCls} /></Field>
                          <Field label="الخزينة/البنك المردود منه"><PaymentMethodPicker value={{ treasury: refundTreasury, terminalPayment: { terminalId: '', providerReference: '', cardLast4: '' } }} onChange={value => setRefundTreasury(value.treasury)} operation="payment" /></Field>
                          <Field label="مرجع مستند الرد (تحويل/شيك/إشعار)"><input aria-label="مرجع مستند رد الدفعة" value={refundEvidence} disabled={advSaving} onChange={event => setRefundEvidence(event.target.value)} className={inputCls} /></Field>
                          {vatRemaining > 0 && <Field label="مرجع الإشعار الدائن الضريبي (إلزامي — الدفعة حملت ضريبة عند القبض)"><input aria-label="مرجع الإشعار الدائن الضريبي" value={refundTaxNotice} disabled={advSaving} onChange={event => setRefundTaxNotice(event.target.value)} className={inputCls} /></Field>}
                          <Field label="سبب الرد"><input aria-label="سبب رد الدفعة" value={refundReason} disabled={advSaving} onChange={event => setRefundReason(event.target.value)} className={inputCls} /></Field>
                          <label className="flex gap-2 text-xs"><input type="checkbox" checked={refundConfirmed} disabled={advSaving} onChange={event => setRefundConfirmed(event.target.checked)} />أؤكد وقوع الرد فعلاً وأن المرجع يثبته، وأن الضريبة تُعكس بالإشعار الدائن</label>
                          {refundError && <p role="alert" className="text-xs text-rose-600 font-bold">{refundError}</p>}
                          <button type="button" className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold disabled:opacity-40" disabled={advSaving || !refundConfirmed || !refundEvidence.trim() || !refundReason.trim() || (vatRemaining > 0 && !refundTaxNotice.trim())} onClick={saveRefund}>تسجيل رد الدفعة</button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </section>
            )}
            <Field label="تاريخ الدفعة" hint="يُحفظ في الدفعة والقيد؛ تحصيل الماكينة بتاريخ اليوم فقط. التواريخ السابقة لا تسبق دفعات أو مستخلصات مسجلة."><input type="date" max={todayLocalIso()} disabled={advSaving} aria-label="تاريخ الدفعة" value={advDate} onChange={event => setAdvDate(event.target.value)} className={inputCls} /></Field>
            <Field label={`قيمة الدفعة (${cur.symbol})`}><input aria-label="قيمة الدفعة" value={advAmount} disabled={advSaving} onChange={(e) => setAdvAmount(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            <Field label="طريقة التحصيل"><fieldset disabled={advSaving} className="space-y-2"><PaymentMethodPicker value={{treasury:advTreasury,terminalPayment:advTerminal}} onChange={value=>{setAdvTreasury(value.treasury);setAdvTerminal(value.terminalPayment)}} operation="receipt"/></fieldset></Field>
            <section className="rounded-xl border border-violet-300/40 p-2.5 space-y-2" aria-label="الواقعة الضريبية عند القبض">
              <div className="text-[12px] font-bold text-violet-700 dark:text-violet-300">الواقعة الضريبية عند القبض</div>
              <Field label="هل استحقت ضريبة مخرجات عند قبض الدفعة؟" hint="تستحق بصورة عامة حين يصدر للدفعة فاتورة أو إشعار ضريبي؛ وتاريخ الاستحقاق هو الأسبق من إصدار المستند والقبض. القرار للمنشأة ومحاسبها حسب طبيعة التوريد.">
                <select aria-label="الواقعة الضريبية للدفعة" className={inputCls} value={advTaxMode} disabled={advSaving} onChange={event => { setAdvTaxMode(event.target.value as AdvanceTaxMode); setAdvConfirmed(false) }}>
                  <option value="taxed">نعم — ضريبة مستحقة عند القبض بمستند ضريبي</option>
                  <option value="none">لا — أساس مكتوب لعدم الاستحقاق</option>
                  {setup.countryCode !== 'SA' && <option value="legacy">بدون توثيق (كما كان — التزام فقط)</option>}
                </select>
              </Field>
              {advTaxMode === 'taxed' && (
                <div className="grid md:grid-cols-2 gap-2">
                  <Field label="نسبة الضريبة ٪"><input aria-label="نسبة ضريبة الدفعة" type="number" min={0} max={100} step="0.01" value={advVatPercent} disabled={advSaving} onChange={event => setAdvVatPercent(event.target.value)} className={inputCls} /></Field>
                  <Field label="المبلغ"><select aria-label="هل مبلغ الدفعة شامل الضريبة" className={inputCls} value={advInclusive ? 'inclusive' : 'exclusive'} disabled={advSaving} onChange={event => setAdvInclusive(event.target.value === 'inclusive')}><option value="inclusive">شامل الضريبة (المقبوض = المبلغ)</option><option value="exclusive">قبل الضريبة (المقبوض = المبلغ + الضريبة)</option></select></Field>
                  <Field label="نوع المستند الضريبي"><select aria-label="نوع مستند ضريبة الدفعة" className={inputCls} value={advTaxDocKind} disabled={advSaving} onChange={event => setAdvTaxDocKind(event.target.value as 'advance_tax_invoice' | 'advance_notice')}><option value="advance_tax_invoice">{ADVANCE_TAX_DOCUMENT_KIND_LABELS.advance_tax_invoice}</option><option value="advance_notice">{ADVANCE_TAX_DOCUMENT_KIND_LABELS.advance_notice}</option></select></Field>
                  <Field label="مرجع المستند الضريبي"><input aria-label="مرجع مستند ضريبة الدفعة" value={advTaxRef} disabled={advSaving} onChange={event => setAdvTaxRef(event.target.value)} className={inputCls} /></Field>
                  <Field label="تاريخ إصدار المستند الضريبي"><input aria-label="تاريخ إصدار مستند الضريبة" type="date" value={advTaxIssuedDate} disabled={advSaving} onChange={event => setAdvTaxIssuedDate(event.target.value)} className={inputCls} /></Field>
                </div>
              )}
              {advTaxMode === 'none' && <Field label="الأساس المكتوب لعدم الاستحقاق"><input aria-label="أساس عدم استحقاق الضريبة" value={advTaxBasis} disabled={advSaving} onChange={event => setAdvTaxBasis(event.target.value)} placeholder="مثال: ضمان/كفالة لا توريد، أو توريد معفى موثق" className={inputCls} /></Field>}
              {advTaxPreview && 'plan' in advTaxPreview && advTaxPreview.plan && (
                <p role="note" aria-label="معاينة ضريبة الدفعة" className="text-[11.5px] rounded-lg bg-slate-100 dark:bg-slate-800 p-2">
                  المقبوض {fmt(advTaxPreview.plan.receivedMinor)} = صافي الالتزام {fmt(advTaxPreview.plan.evidence.netMinor)}{advTaxPreview.plan.evidence.vatMinor ? ` + ضريبة 2102 ${fmt(advTaxPreview.plan.evidence.vatMinor)}` : ''}{advTaxPreview.plan.evidence.taxPointDate ? ` · تاريخ الاستحقاق الضريبي ${advTaxPreview.plan.evidence.taxPointDate}` : ''}
                </p>
              )}
              {advTaxPreview && 'error' in advTaxPreview && <p role="alert" className="text-[11.5px] text-rose-600 font-bold">{advTaxPreview.error}</p>}
              {advTaxMode !== 'legacy' && <label className="flex gap-2 text-xs"><input type="checkbox" checked={advConfirmed} disabled={advSaving} onChange={event => setAdvConfirmed(event.target.checked)} />أؤكد قراءة الواقعة الضريبية وتاريخ الاستحقاق وأن المستند المذكور صادر فعلاً</label>}
            </section>
            <DocOutcome>الأثر: <b>الخزينة</b> أو حساب تسوية الماكينة مديناً بالمقبوض · <b>2109 دفعات مقدمة من العملاء</b> دائناً بالصافي{advTaxMode === 'taxed' ? <> · <b>2102</b> دائناً بالضريبة المستحقة عند القبض</> : null}. عند المستخلص يُخصم المسترد بشامل حصته الضريبية من المستحق، ويُطفأ 2109 بالصافي وتُقيَّد حصة الضريبة 2102 مديناً.</DocOutcome>
            <Btn onClick={saveAdvance} shortcut="F9" className="w-full" disabled={!advAmount || !advDate || advSaving || (advTaxMode !== 'legacy' && (!advConfirmed || !advTaxPreview || 'error' in advTaxPreview))}>استلام الدفعة</Btn>
          </div>
        )}
      </Modal>

      {/* أمر تغيير */}
      <Modal open={!!coFor} onClose={() => { setCoFor(null); setCoKind('amount') }} title={coFor ? `أمر تغيير — ${coFor.nameAr}` : ''} subtitle="مستند أمر تغيير: تعديل نطاق العقد وقيمته — أو سقف عقد التكلفة + هامش">
        {coFor && (
          <div className="space-y-3">
            <div className="text-[12px] text-slate-500 bg-violet-500/5 rounded-xl p-3">
              أمر التغيير يعدل قيمة العقد الفعلية بعد اعتماده (زيادة أعمال أو تخفيض نطاق) — بلا قيد محاسبي؛ أثره في تقرير WIP والربحية المتوقعة.
            </div>
            <Field label="تاريخ أمر التغيير" hint="تاريخ المستند؛ الاعتماد يسجل وقته الفعلي ويؤثر فوراً ولا يتأجل بهذا التاريخ"><input type="date" value={coDate} onChange={event => setCoDate(event.target.value)} className={inputCls} aria-label="تاريخ أمر التغيير" /></Field>
            <Field label="عنوان أمر التغيير"><input value={coTitle} onChange={(e) => setCoTitle(e.target.value)} placeholder="أعمال إضافية للواجهة…" className={inputCls} /></Field>
            <Field label="نوع أمر التغيير"><select aria-label="نوع أمر التغيير" data-change-order-kind value={coKind} onChange={event => { const next = event.target.value as 'amount' | 'quantity' | 'ceiling'; setCoKind(next); if (next === 'ceiling' && !coTitle.trim()) setCoTitle('رفع السقف التعاقدي') }} className={inputCls}><option value="amount">قيمة إجمالية</option><option value="quantity">زيادة كمية بند من العقد</option>{coFor && projectContractType(coFor) === 'cost_plus' && <option value="ceiling">سقف عقد التكلفة + هامش</option>}</select></Field>
            {coKind === 'quantity' ? <div className="space-y-2"><Field label="بند العقد الأصلي"><select aria-label="بند أمر تغيير الكمية" value={coItem} onChange={event => setCoItem(event.target.value)} className={inputCls}><option value="">اختر البند</option>{boqItems.filter(item => item.projectId === coFor.id && !item.quantityChange).map(item => <option key={item.id} value={item.id}>{item.code} — {item.descriptionAr} ({item.unit})</option>)}</select></Field><Field label="كمية الزيادة"><input aria-label="كمية أمر التغيير" value={coQty} onChange={event => setCoQty(event.target.value)} inputMode="decimal" className={inputCls} /></Field>{(() => { const item = boqItems.find(row => row.projectId === coFor.id && row.id === Number(coItem) && !row.quantityChange); if (!item || !coQty.trim()) return null; try { return <p className="rounded bg-slate-100 dark:bg-slate-800 p-2 text-sm" role="status">قيمة الزيادة قبل الضريبة: <b>{fmt(quantityChangeValue(Number(coQty), item.unitPriceMinor))} {cur.symbol}</b> ({coQty} {item.unit} × {fmt(item.unitPriceMinor)} {cur.symbol})</p> } catch (error) { return <p role="alert" className="text-rose-600 text-xs">{(error as Error).message}</p> } })()}<p className="text-xs text-slate-500">زيادة فقط بسعر وحدة العقد. عند الاعتماد تُنشأ شريحة مستقلة للمستخلص دون تغيير كميات أو نسب المستخلصات السابقة؛ التخفيض الكمي يحتاج مراجعة يدوية.</p></div> : coKind === 'ceiling' ? <div className="space-y-2" data-co-ceiling-fields>
              <div className="text-[12px] text-slate-500 bg-violet-500/5 rounded-xl p-3">أمر السقف لعقد تكلفة + هامش: مبلغه <b>صفر</b> (قيمة العقد التقديرية لا تتغير)؛ يُطبَّق السقف الجديد على المشروع عند <b>الاعتماد</b> فقط بشرط ألا يهبط تحت المستخلصات والفواتير التراكمية — <b>لا قيد</b>، والسقف القديم يُثبت في الأمر.</div>
              <div className="text-[12px] text-slate-600 dark:text-slate-300" data-co-ceiling-current>السقف الحالي: <b>{coFor.costPlusCeilingMinor ? fmt(coFor.costPlusCeilingMinor) : 'بلا سقف'}</b> · المستخلصات التراكمية: <b>{fmt(projectExtracts.filter(e => e.projectId === coFor.id).reduce((a, e) => a + e.totals.grossMinor, 0))}</b> {cur.symbol}</div>
              <Field label={`السقف الجديد (صافي بلا ضريبة، ${cur.symbol})`} hint={`السقف الحالي: ${coFor.costPlusCeilingMinor ? fmt(coFor.costPlusCeilingMinor) : 'بلا سقف'} · المستخلصات التراكمية: ${fmt(projectExtracts.filter(e => e.projectId === coFor.id).reduce((a, e) => a + e.totals.grossMinor, 0))}`}><input aria-label="السقف الجديد" data-co-ceiling-input value={coCeiling} onChange={e => setCoCeiling(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
            </div> : <div className="grid grid-cols-2 gap-3">
              <Field label={`القيمة (${cur.symbol})`}><input value={coAmount} onChange={(e) => setCoAmount(e.target.value)} inputMode="decimal" className={inputCls} /></Field>
              <Field label="الاتجاه">
                <div className="flex gap-2">
                  <button onClick={() => setCoDeduct(false)} className={`flex-1 py-2 rounded-xl text-sm font-bold border transition-all ${!coDeduct ? 'bg-emerald-600 text-white border-emerald-600' : 'border-slate-300 dark:border-slate-600 text-slate-500'}`}>زيادة</button>
                  <button onClick={() => setCoDeduct(true)} className={`flex-1 py-2 rounded-xl text-sm font-bold border transition-all ${coDeduct ? 'bg-rose-600 text-white border-rose-600' : 'border-slate-300 dark:border-slate-600 text-slate-500'}`}>تخفيض</button>
                </div>
              </Field>
            </div>}
            {changeOrders.filter((o) => o.projectId === coFor.id).length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-slate-400">أوامر التغيير السابقة</div>
                {changeOrders.filter((o) => o.projectId === coFor.id).map((o) => (
                  <div key={o.id} className="flex items-center justify-between text-[12px] bg-slate-50 dark:bg-slate-800/50 rounded-lg px-3 py-2">
                    <span data-change-order-row={o.ceilingChange ? 'ceiling' : o.quantityChange ? 'quantity' : 'amount'}><b>{o.number}</b> — {o.titleAr} ({o.ceilingChange ? `سقف: من ${o.ceilingChange.fromMinor != null ? fmt(o.ceilingChange.fromMinor) : 'بلا سقف'} إلى ${fmt(o.ceilingChange.toMinor)}` : `${o.amountMinor >= 0 ? '+' : '−'}${fmt(Math.abs(o.amountMinor))}`}) · {o.date}{o.quantityChange && ` · زيادة ${o.quantityChange.qty} ${o.quantityChange.unit}`}</span>
                    {o.status === 'draft' ? (
                      <span className="flex gap-1">
                        <button onClick={() => void decideChangeOrder(o.id, 'approved')} className="text-emerald-600 font-bold hover:underline">اعتماد</button>
                        <button onClick={() => void decideChangeOrder(o.id, 'rejected')} className="text-rose-500 font-bold hover:underline mr-2">رفض</button>
                      </span>
                    ) : o.status === 'approved' ? (
                      <span className="flex gap-2 items-center">
                        <span className="font-bold text-emerald-600">✅ معتمد{o.ceilingChange ? ' — السقف الجديد مُطبَّق' : ''}</span>
                        {!o.ceilingChange && <button onClick={() => void decideChangeOrder(o.id, 'invoiced')} title="عُدّ ضمن مستخلص صادر" className="text-sky-600 font-bold hover:underline">تعليم كمُستخلَص</button>}
                      </span>
                    ) : (
                      <span className={`font-bold ${o.status === 'invoiced' ? 'text-sky-600' : 'text-rose-500'}`}>{CHANGE_ORDER_STATUS_LABELS[o.status].icon} {CHANGE_ORDER_STATUS_LABELS[o.status].nameAr}</span>
                    )}
                  </div>
                ))}
              </div>
            )}
            <DocOutcome>الأثر: <b>لا قيد</b> عند إنشاء أمر التغيير أو اعتماده — يعدّل قيمة العقد ونسب الإنجاز فقط؛ القيد يتولد في المستخلص التالي (<b>4107</b> إيراداً و<b>1104</b> ذمةً و<b>1105</b> محتجزاً).</DocOutcome>
            <Btn onClick={() => void saveChangeOrder()} className="w-full" disabled={!coTitle.trim() || (coKind === 'amount' ? !coAmount : coKind === 'ceiling' ? !coCeiling.trim() : !coItem || !coQty)}>{coKind === 'ceiling' ? 'إنشاء أمر السقف (مسودة)' : 'إنشاء أمر التغيير (مسودة)'}</Btn>
          </div>
        )}
      </Modal>

      {fsFor && <FinalSettlementModal projectId={fsFor.id} onClose={() => setFsFor(null)} />}
      {reopenFor && <FinalExtractReopenModal projectId={reopenFor.id} onClose={() => setReopenFor(null)} />}
      <Modal open={!!releaseFor} onClose={() => { if (!releasePending.current) setReleaseFor(null) }} title={releaseFor ? `الإفراج عن محتجزات ${releaseFor.nameAr}` : ''} subtitle="تحصيل المحتجز وتغيير حالة المشروع — راجع الاستحقاق قبل التحصيل">
        {releaseFor && (
          <div className="space-y-4">
            <div className="rounded-xl bg-amber-500/5 border border-amber-500/20 p-3 text-[13px] font-bold text-amber-700 dark:text-amber-300">
              {reviewedProfit(releaseFor.id) ? <>سيُحصَّل المحتجز المتبقي {fmt(reviewedProfit(releaseFor.id)!.retentionHeldMinor)} {cur.symbol} وتتحول حالة المشروع في النظام إلى مكتمل.</> : <span role="alert">يلزم مراجعة المستخلصات وتكاليف المشروع ومرتجعات الشراء وتوزيع الرواتب وقيودها قبل عرض المؤشر.</span>}
            </div>
            {projects.find(project => project.id === releaseFor.id) ? <ProjectClosureReview project={projects.find(project => project.id === releaseFor.id)!} date={releaseDate} extracts={projectExtracts} drafts={projectExtractDrafts} orders={changeOrders} context={{ advances: clientAdvances, tasks: projectTasks, subContracts, custodyFiles }} /> : <p role="alert">لم يعد المشروع متاحاً — أغلق النافذة وراجع البيانات.</p>}
            <Field label="تاريخ تحصيل المحتجز" hint="تاريخ القيد والتحصيل؛ لا يسبق المستخلصات، والماكينة بتاريخ اليوم فقط. إقفال المشروع يُسجّل وقتياً عند الحفظ."><input aria-label="تاريخ تحصيل المحتجز" type="date" max={todayLocalIso()} disabled={releaseSaving} value={releaseDate} onChange={event => setReleaseDate(event.target.value)} className={inputCls} /></Field>
            <Field label="طريقة التحصيل"><fieldset disabled={releaseSaving} className="space-y-2"><PaymentMethodPicker value={{treasury:releaseTreasury,terminalPayment:releaseTerminal}} onChange={value=>{setReleaseTreasury(value.treasury);setReleaseTerminal(value.terminalPayment)}} operation="receipt"/></fieldset></Field>
            <DocOutcome>الأثر: <b>الخزينة</b> أو حساب تسوية الماكينة مديناً بقيمة المحتجز المُفرج عنه · <b>1105 محتجزات ضمان أعمال</b> دائناً بإقفال الأصل — تحصيل حق قائم لا إيراد جديد.</DocOutcome>
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" disabled={releaseSaving} onClick={() => setReleaseFor(null)}>إلغاء</Btn>
              <Btn onClick={() => void doRelease()} disabled={releaseSaving || !releaseDate} shortcut="F9">تحصيل وإقفال</Btn>
            </div>
          </div>
        )}
      </Modal>

      {/* §94: مراجعة المستخلص الصادر — وثيقة كاملة: البيانات والبنود والإجماليات والقيد + تعديل وطباعة */}
      <Modal open={!!viewExtract} onClose={() => setViewExtract(null)} title={viewExtract ? `المستخلص ${viewExtract.extractNumber} — مراجعة كاملة` : ''} subtitle="كل بيانات المستخلص بعد الإصدار — ومن هنا التعديل والطباعة وإشعار الدائن" wide>
        {viewExtract && (() => {
          const prj = projects.find((p) => p.id === viewExtract.projectId)
          if (!prj) return null
          const previous = projectExtracts.filter((e) => e.projectId === prj.id && e.id < viewExtract.id).reduce((a, e) => a + e.totals.grossMinor, 0)
          const cumulative = previous + viewExtract.totals.grossMinor
          const entry = journal.find((e) => e.id === viewExtract.journalEntryId)
          const reversalEntry = viewExtract.editReversalEntryId ? journal.find((e) => e.id === viewExtract.editReversalEntryId) : null
          const progress = prj.contractValueMinor > 0 ? Math.min(100, Math.round((cumulative / prj.contractValueMinor) * 100)) : null
          return (
            <div className="space-y-4 text-sm" data-extract-view>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="rounded-xl bg-slate-500/5 p-3"><div className="text-[11px] text-slate-500">قيمة الأعمال</div><div className="font-black text-emerald-600" data-extract-view-gross>{fmt(viewExtract.totals.grossMinor)}</div></div>
                <div className="rounded-xl bg-amber-500/10 p-3"><div className="text-[11px] text-slate-500">محتجز {prj.retentionPercent}٪</div><div className="font-black text-amber-600" data-extract-view-retention>{fmt(viewExtract.totals.retentionMinor)}</div></div>
                <div className="rounded-xl bg-sky-500/10 p-3"><div className="text-[11px] text-slate-500">ض.ق.م</div><div className="font-black text-sky-600">{fmt(viewExtract.totals.vatMinor)}</div></div>
                <div className="rounded-xl bg-orange-500/10 p-3"><div className="text-[11px] text-slate-500">الصافي المستحق</div><div className="font-black text-orange-600" data-extract-view-due>{fmt(viewExtract.totals.dueMinor)}</div></div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 text-[12.5px]">
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">المشروع</span><b>{prj.code} — {prj.nameAr}</b></div>
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">الجهة المالكة / العميل</span><b>{prj.clientName || '—'}</b></div>
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">التاريخ · السداد</span><b>{viewExtract.date.slice(0, 10)} · {viewExtract.payment === 'cash' ? 'نقدي محصل' : 'آجل على العميل'}</b></div>
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">قيمة العقد · التراكمي</span><b>{fmt(prj.contractValueMinor)} ← {fmt(cumulative)} {progress !== null ? `(${progress}٪)` : ''}</b></div>
                {viewExtract.advanceRecoveryMinor ? <div className="flex justify-between px-3 py-2"><span className="text-slate-500">استرداد دفعة مقدمة</span><b className="text-amber-600">{fmt(viewExtract.advanceRecoveryMinor)}</b></div> : null}
                {viewExtract.description ? <div className="px-3 py-2"><span className="text-slate-500">بيان الأعمال: </span><b>{viewExtract.description}</b></div> : null}
                <div className="flex flex-wrap gap-1.5 px-3 py-2">
                  {viewExtract.isFinal && <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 font-bold">ختامي</span>}
                  {viewExtract.editedAt && <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 font-bold" title={viewExtract.lastEditReason}>عُدّل: {viewExtract.editedAt.slice(0, 10)}</span>}
                  {(viewExtract.refundedMinor ?? 0) > 0 && <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 font-bold">إشعار دائن {fmt(viewExtract.refundedMinor ?? 0)}</span>}
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-500 font-bold">{viewExtract.costPlus ? 'تكلفة + هامش' : viewExtract.lines?.length ? `${viewExtract.lines.length} بنود BOQ` : 'مبلغ إجمالي'}</span>
                </div>
              </div>

              {viewExtract.lines && viewExtract.lines.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700" data-extract-view-lines>
                  <table className="w-full text-[12px]">
                    <thead className="bg-orange-500/10 text-orange-700 dark:text-orange-300"><tr>{['الكود', 'البند', 'سابق ٪', 'حالي ٪', 'قيمة الشريحة'].map((h) => <th key={h} className="px-3 py-2 text-right font-bold">{h}</th>)}</tr></thead>
                    <tbody>
                      {viewExtract.lines.map((l) => (
                        <tr key={l.boqItemId} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="px-3 py-2 font-mono">{l.code}</td>
                          <td className="px-3 py-2">{l.descriptionAr}{extractQuantityEvidence(l) && <span className="block text-xs text-slate-500">{extractQuantityEvidence(l)}</span>}</td>
                          <td className="px-3 py-2 text-center font-bold">{l.prevProgressPercent}٪</td>
                          <td className="px-3 py-2 text-center font-bold text-orange-600">{l.newProgressPercent}٪</td>
                          <td className="px-3 py-2 font-bold">{fmt(l.lineValueMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {viewExtract.refunds?.length ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-[12px]">
                  <b className="text-amber-700 dark:text-amber-300">إشعارات دائنة على المستخلص:</b>
                  {viewExtract.refunds.map((r, i) => <div key={i} className="flex justify-between px-1 py-1"><span>{r.date.slice(0, 10)} — {r.reason}{r.evidence?.taxNoticeReference ? ` · إشعار ${r.evidence.taxNoticeReference}` : ''}{r.evidence?.settlementReference && r.mode === 'cash' ? ` · تسوية ${r.evidence.settlementReference}` : ''}</span><b>{fmt(r.amountMinor)} {r.mode === 'cash' ? 'نقدي' : 'على العميل'}</b></div>)}
                </div>
              ) : null}

              {entry && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <div className="bg-sky-500/10 px-3 py-2 flex items-center gap-2 text-sky-700 dark:text-sky-300 font-bold text-[12px]"><BookOpenText className="w-4 h-4" /> القيد #{entry.entryNumber} — {entry.description}</div>
                  <table className="w-full text-[12px]"><tbody>
                    {entry.lines.map((l, i) => (
                      <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                        <td className="px-3 py-1.5">{l.accountCode} — {ACCOUNT_NAMES[l.accountCode] ?? ''}</td>
                        <td className="px-3 py-1.5 font-mono text-emerald-600">{l.debit ? fmt(l.debit) : ''}</td>
                        <td className="px-3 py-1.5 font-mono text-rose-600">{l.credit ? fmt(l.credit) : ''}</td>
                        <td className="px-3 py-1.5 text-slate-500">{l.note}</td>
                      </tr>
                    ))}
                  </tbody></table>
                  {reversalEntry && <div className="px-3 py-2 text-[11px] text-slate-500 border-t border-slate-100 dark:border-slate-800">قيد عاكس للتعديل #{reversalEntry.entryNumber} — {reversalEntry.description}</div>}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pb-1">
                <Btn variant="ghost" onClick={() => printExtractClientInvoice(viewExtract)} data-extract-client-invoice-print><FileText size={14} /> طباعة فاتورة للعميل</Btn>
                <Btn variant="ghost" onClick={() => printExtract(viewExtract)}><Printer size={14} /> طباعة المستخلص</Btn>
                <Btn variant="ghost" onClick={() => openRefund(viewExtract)}>إشعار دائن</Btn>
                <Btn onClick={() => openExtractEditor(viewExtract)} data-extract-view-edit><Pencil size={14} /> تعديل المستخلص</Btn>
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* إشعار دائن على مستخلص (مراجعة المرتجعات) */}
      <Modal open={!!refundingExtract} onClose={() => setRefundingExtract(null)} title={refundingExtract ? `إشعار دائن — ${refundingExtract.extractNumber}` : ''} subtitle="مستند إشعار دائن: عكس جزء معتمد من المستخلص">
        {refundingExtract && (
          <ProjectExtractCreditBox
            key={refundingExtract.id}
            extract={refundingExtract}
            hasRetentionRelease={retentionReleases.some(row => row.projectId === refundingExtract.projectId)}
            hasDocumentationInvoice={sales.some(row => row.projectId === refundingExtract.projectId && row.projectBilling === 'documentation' && (!Array.isArray(row.extractIds) || row.extractIds.length !== 1 || row.extractIds[0] === refundingExtract.id))}
            currencySymbol={cur.symbol}
            requireCreditNoteEvidence={setup.countryCode === 'SA'}
            fmt={fmt}
            terminalOriginal={(() => { const x = paymentTerminalTransactions.find((row) => row.kind === 'charge' && row.documentType === 'project_extract' && row.documentId === String(refundingExtract.id)); return x ? { transactionId: x.id, terminalName: paymentTerminals.find((t) => t.id === x.terminalId)?.nameAr ?? x.terminalId } : undefined })()}
            onSubmit={(a) => { void (async () => {
              if (extractCommitPending.current) return
              extractCommitPending.current = true
              try {
                const original = a.terminalRefund ? paymentTerminalTransactions.find((row) => row.id === a.terminalRefund!.originalTransactionId) : undefined
                const treasury = original ? paymentTerminals.find((row) => row.id === original.terminalId)?.settlementAccountCode ?? a.treasury : a.treasury
                const { isCurrent, ...input } = a
                const u = await withProjectCreditCommit(refundingExtract.projectId, refundBasis, () => {
                  if (!isCurrent()) throw new Error('تغيرت مسودة الإشعار أو أُغلقت قبل الترحيل — راجعها واطلب الموافقة مجدداً')
                  return refundProjectExtract({ extractId: refundingExtract.id, ...input, treasury })
                })
                setRefundingExtract(null)
                toast.show(`سُجل إشعار دائن على ${u.extractNumber} وتولد القيد العاكس ✅`)
              } catch (err) {
                if (err instanceof ProjectCommitUnconfirmedError) setRefundingExtract(null)
                toast.show((err as Error).message, 'error')
              } finally { extractCommitPending.current = false }
            })() }}
          />
        )}
        {refundingExtract && (
          <DocOutcome>الأثر: <b>4102 مرتجعات المبيعات</b> مديناً بصافي المرفوض و<b>2102</b> مديناً بحصته الضريبية · <b>الخزينة</b> دائنة عند الرد نقداً أو <b>1104 ذمم العملاء</b> دائنة عند التخفيض من حساب العميل.</DocOutcome>
        )}
      </Modal>
      {/* عمولة موظف عن المشروع (تعميم أمر المالك) */}
      <Modal open={!!commFor} onClose={() => setCommFor(null)} title={commFor ? `عمولة موظف — ${commFor.code}` : ''} subtitle="مستند استحقاق عمولة: ربط موظف بمشروع">
        {commFor && (
          <div className="space-y-3">
            {staffCommissions.filter((c) => c.source === 'project' && c.sourceId === commFor.id && c.status !== 'cancelled').map((c) => (
              <div key={c.id} className="rounded-xl bg-violet-500/10 border border-violet-500/25 p-3 text-[12px] font-bold text-violet-700 dark:text-violet-300">
                {c.code} — {employees.find((e) => e.id === c.employeeId)?.nameAr}: {fmt(c.amountMinor)} ({c.status === 'paid' ? 'مصروفة ✓' : 'مستحقة ⏳'})
              </div>
            ))}
            <Field label="الموظف *">
              <PartyQuickPicker parties={employees.filter((employee) => employee.active)} value={commEmpId ? Number(commEmpId) : 0} onChange={(id) => setCommEmpId(id ? String(id) : '')} cashLabel="اختر الموظف" label="بحث الموظف" cashValue={0} />
            </Field>
            <Field label={`مبلغ العمولة (${cur.symbol}) *`}>
              <input value={commAmount} onChange={(e) => setCommAmount(e.target.value)} inputMode="decimal" className={inputCls} dir="ltr" placeholder="0" />
            </Field>
            <div className="text-[11px] text-slate-400 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3 leading-relaxed">
              استحقاق فوري مربوط بالمشروع: يدخل ربحية الفترة، والصرف من شاشة الموظفين.
            </div>
            <DocOutcome>الأثر: <b>5117 مصروف عمولات موظفين</b> مديناً على مركز تكلفة المشروع · <b>2116 عمولات موظفين مستحقة</b> دائناً حتى الصرف مع الراتب أو منفرداً.</DocOutcome>
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setCommFor(null)}>إغلاق</Btn>
              <Btn onClick={saveProjectCommission} shortcut="F9" disabled={!commEmpId || !commAmount.trim()}>استحقاق العمولة</Btn>
            </div>
          </div>
        )}
      </Modal>
      {creditApproval.dialog}
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════════════════════════
   §96-أ: قسم مستقل لمصروفات المشروعات (`/contracting/expenses`)
   التسجيل من نافذة مصروف المشروع الحرة (ProjectExpenseWindowView — اعتماد
   المالك لنموذج N-04 الحي): بنود حرة بتصنيفات تنمو من «أخرى…» وتُحفظ،
   والصافي يُحمَّل على المشروع فيقلل أرباحه بطريقة محاسبية احترافية.
   هذه الصفحة: القائمة والتصفية والمعاينة فقط.
   ═══════════════════════════════════════════════════════════════════════════════ */

export function ProjectExpensesPage() {
  const toast = useToast()
  const {
    projects,
    projectCosts,
    projectExtracts,
    suppliers,
    custodyFiles,
    treasuries,
    journal,
  } = useDataStore()
  const { setup } = useAppStore()
  const cur = getCountry(setup.countryCode ?? 'EG')!.currency
  const fmt = (m: number) => formatMinor(m, cur, false)
  const [searchParams] = useSearchParams()

  const [filterProjectId, setFilterProjectId] = useState<string>(() => searchParams.get('projectId') ?? '')
  const [filterKind, setFilterKind] = useState<string>('')
  const [search, setSearch] = useState('')
  const [viewCostId, setViewCostId] = useState<number | null>(null)

  const filteredCosts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return [...projectCosts]
      .filter((c) => (!filterProjectId || (filterProjectId === 'general' ? c.projectId == null : c.projectId === Number(filterProjectId))))
      .filter((c) => (!filterKind || c.kind === filterKind))
      .filter((c) => {
        if (!q) return true
        const p = projects.find((x) => x.id === c.projectId)
        const s = c.supplierId ? suppliers.find((x) => x.id === c.supplierId) : null
        return (
          (c.expenseNumber ?? '').toLowerCase().includes(q) ||
          (c.invoiceRef ?? '').toLowerCase().includes(q) ||
          c.description.toLowerCase().includes(q) ||
          (p?.nameAr ?? '').toLowerCase().includes(q) ||
          (p?.code ?? '').toLowerCase().includes(q) ||
          (s?.nameAr ?? '').toLowerCase().includes(q) ||
          (c.lines ?? []).some((l) => (l.categoryNameAr ?? '').toLowerCase().includes(q))
        )
      })
      .sort((a, b) => b.id - a.id)
  }, [projectCosts, filterProjectId, filterKind, search, projects, suppliers])

  const kpis = useMemo(() => {
    const netTotal = filteredCosts.reduce((s, c) => s + c.amountMinor, 0)
    const vatTotal = filteredCosts.reduce((s, c) => s + (c.vatMinor ?? 0), 0)
    const grossTotal = filteredCosts.reduce((s, c) => s + (c.grossMinor ?? c.amountMinor + (c.vatMinor ?? 0)), 0)
    const dueTotal = filteredCosts.reduce((s, c) => s + (c.dueMinor ?? 0), 0)
    return { netTotal, vatTotal, grossTotal, dueTotal }
  }, [filteredCosts])

  const viewingCost = viewCostId != null ? projectCosts.find((c) => c.id === viewCostId) ?? null : null
  const previewExpense = (id: number) => {
    const build = () => {
      const fresh = useDataStore.getState(), matches = fresh.projectCosts.filter(row => row.id === id)
      if (matches.length !== 1) throw new Error('مستند المصروف غير موجود أو غير فريد في الفرع الحالي')
      const cost = matches[0], project = fresh.projects.find(row => row.id === cost.projectId)
      if (cost.projectId != null && (!project || fresh.projects.filter(row => row.id === cost.projectId).length !== 1)) throw new Error('المشروع غير موجود أو غير فريد في الفرع الحالي')
      const app = useAppStore.getState(), currency = (app.setup.countryCode && getCountry(app.setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
      const money = (value: number) => `${formatMinor(value, currency, false)} ${currency.symbol}`
      const supplier = cost.supplierId ? fresh.suppliers.find(row => row.id === cost.supplierId) : undefined
      const entry = fresh.journal.find(row => row.id === cost.journalEntryId)
      const custody = cost.custodyFileId != null ? fresh.custodyFiles.find(row => row.id === cost.custodyFileId) : undefined
      const gross = cost.grossMinor ?? cost.amountMinor + (cost.vatMinor ?? 0)
      const paid = cost.paidMinor ?? (cost.payment === 'cash' ? gross : 0)
      const due = cost.dueMinor ?? Math.max(0, gross - paid)
      const source = custody ? `عهدة ${custody.fileNumber}` : cost.treasury ? fresh.treasuries.find(row => row.code === cost.treasury)?.nameAr ?? cost.treasury : paid > 0 ? 'مصدر نقدي' : 'لا يوجد — كامل المبلغ آجل'
      const info = htmlTableHtml({ headers: ['البيان', 'التفاصيل'], rows: [
        ['المشروع', project ? `${project.code} — ${project.nameAr}` : 'مصروف عام للشركة'], ['التاريخ', cost.date.slice(0, 10)], ['البيان', cost.description],
        ['الجهة الآجلة', supplier?.nameAr ?? (due > 0 ? 'غير محددة — سجل قديم' : 'لا يوجد')], ['مصدر السداد', source],
        ['رقم فاتورة المورد', cost.invoiceRef || '—'], [project ? 'الصافي على المشروع' : 'الصافي العام', money(cost.amountMinor)], ['ضريبة المدخلات', money(cost.vatMinor ?? 0)],
        ['الإجمالي الشامل', money(gross)], ['المدفوع', money(paid)], ['الآجل', money(due)],
      ] })
      const lines = htmlTableHtml({ headers: ['#', 'البند', 'التصنيف', 'الكمية × السعر', 'الضريبة', 'الصافي', 'الضريبة', 'الإجمالي'], rows: (cost.lines ?? []).map((line, index) => [index + 1, line.description, line.categoryNameAr ?? COST_KIND_LABELS[line.kind]?.nameAr ?? line.kind, `${line.qty} × ${money(line.unitPriceMinor)}`, line.taxMode === 'inclusive' ? `شامل (${line.vatPercent}٪)` : line.taxMode === 'exclusive' ? `غير شامل (+${line.vatPercent}٪)` : line.taxMode === 'exempt' ? 'معفى' : 'بدون ضريبة', money(line.netMinor), money(line.vatMinor), money(line.grossMinor)]) })
      const ledger = entry ? htmlTableHtml({ headers: ['الحساب', 'مدين', 'دائن'], rows: entry.lines.map(line => [`${line.accountCode} — ${ACCOUNT_NAMES[line.accountCode] ?? ''}`, line.debit ? money(line.debit) : '—', line.credit ? money(line.credit) : '—']) }) : '<p>القيد المرتبط غير متاح؛ راجع السجل.</p>'
      const bodyHtml = `${info}<h2>بنود المصروف</h2>${cost.lines?.length ? lines : '<p>لا توجد تفاصيل بنود محفوظة لهذا السجل.</p>'}<h2>${entry ? `القيد ${escHtml(String(entry.entryNumber))} — ${escHtml(entry.description)}` : 'القيد المحاسبي'}</h2>${ledger}`
      return renderReportShell({ settingsId: 'project-expense-document', title: `مستند مصروف مشروع ${cost.expenseNumber ?? `#${cost.id}`}`, subtitle: 'تفاصيل المستند والأثر المحاسبي', companyName: app.setup.shopName || 'المنشأة', logoDataUrl: app.receipt.logoDataUrl, bodyHtml, settings: app.reportPrint })
    }
    try { openPrintPreview({ html: build(), rebuild: build, wide: true, title: 'معاينة مصروف المشروع قبل الطباعة' }) } catch (error) { toast.show(error instanceof Error ? error.message : 'تعذرت معاينة المستند', 'error') }
  }

  return (
    <div className="space-y-4" data-project-expenses-page>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-black flex items-center gap-2">
            <Hammer className="w-6 h-6 text-rose-600" /> مصروفات المشروعات
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            سجّل مصروفاً عاماً للشركة أو اربطه بمشروع، مع اختيار الضريبة والسداد لكل فاتورة.
          </p>
        </div>
        <Btn onClick={() => openProjectExpenseWindow(filterProjectId === 'general' ? 0 : filterProjectId ? Number(filterProjectId) : undefined)} data-open-project-expense data-open-project-expense-modal>
          <Plus className="w-4 h-4" /> تسجيل مصروف مشروع جديد
        </Btn>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-rose-500/20 bg-rose-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">صافي المصروفات (5110 للمشروعات / 5108 للعام)</div>
          <div className="text-xl font-black text-rose-600 mt-1">{fmt(kpis.netTotal)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">{filteredCosts.length} مستند مصروف في النطاق المحدد</div>
        </div>
        <div className="rounded-2xl border border-sky-500/20 bg-sky-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">ضريبة المدخلات المسجلة (2102)</div>
          <div className="text-xl font-black text-sky-600 mt-1">{fmt(kpis.vatTotal)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">تخضع أهلية الخصم للمراجعة</div>
        </div>
        <div className="rounded-2xl border border-orange-500/20 bg-orange-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">الإجمالي الشامل للفواتير</div>
          <div className="text-xl font-black text-orange-600 mt-1">{fmt(kpis.grossTotal)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">إجمالي الصافي + الضريبة</div>
        </div>
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">المتبقي الآجل للموردين (2101)</div>
          <div className="text-xl font-black text-amber-600 mt-1">{fmt(kpis.dueTotal)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">مدرج في كشوف حسابات الموردين</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-800">
        <div className="w-60">
          <select value={filterProjectId} onChange={(e) => setFilterProjectId(e.target.value)} className={inputCls} aria-label="تصفية حسب المشروع">
            <option value="">كل المصروفات ({projects.length} مشروع)</option><option value="general">مصروف عام للشركة</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.code} — {p.nameAr}</option>
            ))}
          </select>
        </div>
        <div className="w-48">
          <select value={filterKind} onChange={(e) => setFilterKind(e.target.value)} className={inputCls} aria-label="تصفية حسب فئة التكلفة">
            <option value="">كل فئات التكلفة</option>
            {(Object.keys(COST_KIND_LABELS) as CostKind[]).map((k) => (
              <option key={k} value={k}>{COST_KIND_LABELS[k].icon} {COST_KIND_LABELS[k].nameAr}</option>
            ))}
          </select>
        </div>
        <div className="flex-1 min-w-[200px]">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث برقم المستند، الفاتورة، البيان، المشروع، المورد…" className={inputCls} />
        </div>
      </div>

      {filteredCosts.length === 0 ? (
        <EmptyState
          icon="🧱"
          title="لا مصروفات مشروعات مسجلة"
          sub="اضغط «تسجيل مصروف مشروع جديد» لاختيار المشروع وإدخال بنود المصروفات الحرة (شامل أو غير شامل الضريبة)"
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          <table className="w-full text-sm" data-project-expenses-table>
            <thead className="bg-rose-500/10 text-rose-700 dark:text-rose-300">
              <tr>
                {['رقم المستند', 'التاريخ', 'المشروع', 'الفئة / البنود', 'المورد / السداد', 'الصافي على المشروع (5110)', 'الضريبة (2102)', 'الإجمالي الشامل', ''].map((h, i) => (
                  <th key={i} className="px-3 py-2.5 text-right font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredCosts.map((c) => {
                const prj = projects.find((p) => p.id === c.projectId)
                const sup = c.supplierId ? suppliers.find((s) => s.id === c.supplierId) : null
                const gross = c.grossMinor ?? c.amountMinor + (c.vatMinor ?? 0)
                const paid = c.paidMinor ?? (c.payment === 'cash' ? gross : 0)
                const due = c.dueMinor ?? Math.max(0, gross - paid)
                const custodyFile = c.custodyFileId != null ? custodyFiles.find((file) => file.id === c.custodyFileId) : null
                const sourceLabel = custodyFile
                  ? `عهدة ${custodyFile.fileNumber}`
                  : c.treasury
                  ? treasuries.find((treasury) => treasury.code === c.treasury)?.nameAr ?? c.treasury
                  : paid > 0 ? 'مصدر نقدي' : 'لم يُدفع بعد'
                return (
                  <tr key={c.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-rose-500/5 transition-colors">
                    <td className="px-3 py-2.5 font-mono font-black">
                      {c.expenseNumber ?? `PEX-${String(c.id).padStart(4, '0')}`}
                      {c.invoiceRef && <span className="block text-[10px] text-slate-400">مرجع: {c.invoiceRef}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-[12px]">{c.date.slice(0, 10)}</td>
                    <td className="px-3 py-2.5 font-bold">{prj ? `${prj.code} — ${prj.nameAr}` : c.projectId == null ? 'مصروف عام للشركة' : `#${c.projectId}`}</td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-500/10 text-[11px] font-bold ml-1.5">
                        {COST_KIND_LABELS[c.kind].icon} {COST_KIND_LABELS[c.kind].nameAr}
                      </span>
                      <span className="font-semibold">{c.description}</span>
                      {c.lines && c.lines.length > 0 && (
                        <span className="block text-[11px] text-slate-400">{c.lines.length} بنود مسجلة</span>
                      )}
                      {c.lines && c.lines.some((l) => l.categoryNameAr) && (
                        <span className="block text-[11px] text-brand-600 dark:text-brand-300" data-expense-line-categories>
                          {[...new Set(c.lines.map((l) => l.categoryNameAr).filter(Boolean))].join(' · ')}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[12px]">
                      {sup ? <div className="font-bold">{sup.nameAr}</div> : null}
                      <div className="mb-1 text-[10.5px] text-slate-400" data-project-expense-payment-source>مصدر المدفوع: {sourceLabel}</div>
                      <div className="mb-1 text-[10.5px] text-slate-500">مدفوع {fmt(paid)} · آجل {fmt(due)}</div>
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${c.payment === 'cash' ? 'bg-emerald-500/10 text-emerald-600' : c.payment === 'credit' ? 'bg-amber-500/10 text-amber-600' : 'bg-sky-500/10 text-sky-600'}`}>
                        {c.payment === 'cash' ? 'مدفوع بالكامل' : c.payment === 'credit' ? 'آجل على المورد' : 'سداد جزئي'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-black text-rose-600">{fmt(c.amountMinor)} {cur.symbol}</td>
                    <td className="px-3 py-2.5 font-bold text-sky-600">{c.vatMinor ? `${fmt(c.vatMinor)} ${cur.symbol}` : '—'}</td>
                    <td className="px-3 py-2.5 font-black">{fmt(gross)} {cur.symbol}</td>
                    <td className="px-3 py-2.5 text-left">
                      <button
                        onClick={() => setViewCostId(c.id)}
                        data-view-project-expense
                        title="معاينة تفاصيل البنود والقيد المحاسبي"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 transition-all"
                      >
                        <Eye size={15} />
                      </button>
                      {/* البند 2: علم «غير قابل للفوترة» يظهر لبنود مشروع «تكلفة + هامش» فقط — يستبعد من الفوترة لا من 5110 */}
                      {prj && projectContractType(prj) === 'cost_plus' && (() => {
                        const locked = projectExtracts.some((e) => e.costPlus?.costIds.includes(c.id))
                        return (
                          <button
                            type="button"
                            aria-pressed={c.nonBillable === true}
                            disabled={locked}
                            data-project-expense-non-billable={c.id}
                            title={locked ? 'البند دخل في مستخلص صادر — لا يُغيَّر' : c.nonBillable ? 'اجعله قابلاً للفوترة في مستخلص التكلفة + هامش' : 'وسم «غير قابل للفوترة» — يُستبعد من مستخلص التكلفة + هامش وتبقى تكلفته في 5110'}
                            onClick={() => { try { useDataStore.getState().setProjectCostNonBillable(c.id, c.nonBillable !== true) } catch (error) { toast.show((error as Error).message, 'error') } }}
                            className={`ml-1 px-1.5 py-0.5 rounded-lg border text-[10.5px] font-bold disabled:opacity-50 ${c.nonBillable ? 'bg-rose-500/10 border-rose-500/40 text-rose-700' : 'bg-emerald-500/10 border-emerald-500/40 text-emerald-700'}`}
                          >
                            {c.nonBillable ? 'غير قابل للفوترة' : 'قابل للفوترة'}
                          </button>
                        )
                      })()}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* كشف المصروفات التفصيلي (طلب المالك — بندا ٨ و١٠): عند اختيار مشروع
          يظهر كشف سطر-لكل-بند بتصدير طباعة/PDF وExcel وCSV */}
      {filterProjectId && (() => {
        const prj = projects.find((p) => p.id === Number(filterProjectId))
        return prj ? (
          <ProjectExpenseLedgerCard
            costs={filteredCosts}
            projectCode={prj.code}
            projectNameAr={prj.nameAr}
            title={`كشف المصروفات التفصيلي — ${prj.code} — ${prj.nameAr} (سطر لكل بند)`}
          />
        ) : null
      })()}

      {/* معاينة تفاصيل مستند مصروف مشروع */}
      <Modal
        open={!!viewingCost}
        onClose={() => setViewCostId(null)}
        title={viewingCost ? `مستند مصروف مشروع ${viewingCost.expenseNumber ?? `#${viewingCost.id}`}` : ''}
        subtitle="تفصيل بنود المصروف والأثر المحاسبي على المشروع"
        wide
      >
        {viewingCost && (() => {
          const prj = projects.find((p) => p.id === viewingCost.projectId)
          const sup = viewingCost.supplierId ? suppliers.find((s) => s.id === viewingCost.supplierId) : null
          const entry = journal.find((e) => e.id === viewingCost.journalEntryId)
          const gross = viewingCost.grossMinor ?? viewingCost.amountMinor + (viewingCost.vatMinor ?? 0)
          const paid = viewingCost.paidMinor ?? (viewingCost.payment === 'cash' ? gross : 0)
          const due = viewingCost.dueMinor ?? Math.max(0, gross - paid)
          const custodyFile = viewingCost.custodyFileId != null ? custodyFiles.find((file) => file.id === viewingCost.custodyFileId) : null
          const paymentSource = custodyFile
            ? `عهدة ${custodyFile.fileNumber}`
            : viewingCost.treasury
            ? treasuries.find((treasury) => treasury.code === viewingCost.treasury)?.nameAr ?? viewingCost.treasury
            : paid > 0 ? 'مصدر نقدي' : 'لا يوجد — كامل المبلغ آجل'
          return (
            <div className="space-y-4 text-sm">
              <div className="flex justify-end"><Btn onClick={() => previewExpense(viewingCost.id)}><Printer size={15} /> معاينة وطباعة مستند المصروف</Btn></div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-rose-500/10 p-3"><div className="text-[11px] text-slate-500">{viewingCost.projectId == null ? 'الصافي العام (5108)' : 'الصافي على المشروع (5110)'}</div><div className="font-black text-rose-600">{fmt(viewingCost.amountMinor)} {cur.symbol}</div></div>
                <div className="rounded-xl bg-sky-500/10 p-3"><div className="text-[11px] text-slate-500">ضريبة المدخلات (2102)</div><div className="font-black text-sky-600">{fmt(viewingCost.vatMinor ?? 0)} {cur.symbol}</div></div>
                <div className="rounded-xl bg-slate-500/10 p-3"><div className="text-[11px] text-slate-500">الإجمالي الشامل</div><div className="font-black">{fmt(gross)} {cur.symbol}</div></div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 text-[12.5px]">
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">المشروع</span><b>{prj ? `${prj.code} — ${prj.nameAr}` : viewingCost.projectId == null ? 'مصروف عام للشركة' : `#${viewingCost.projectId}`}</b></div>
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">التاريخ</span><b>{viewingCost.date.slice(0, 10)}</b></div>
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">الجهة الآجلة</span><b>{sup?.nameAr ?? (due > 0 ? 'غير محددة — سجل قديم' : 'لا يوجد')}</b></div>
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">مصدر السداد</span><b>{paymentSource}</b></div>
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">مدفوع الآن · آجل</span><b>{fmt(paid)} · {fmt(due)} {cur.symbol}</b></div>
                {viewingCost.invoiceRef && <div className="flex justify-between px-3 py-2"><span className="text-slate-500">رقم فاتورة المورد</span><b>{viewingCost.invoiceRef}</b></div>}
                <div className="flex justify-between px-3 py-2"><span className="text-slate-500">البيان</span><b>{viewingCost.description}</b></div>
              </div>
              {viewingCost.lines && viewingCost.lines.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-[12px]">
                    <thead className="bg-rose-500/10 text-rose-700 dark:text-rose-300">
                      <tr>{['#', 'بيان البند', 'التصنيف', 'الكمية × السعر', 'حالة الضريبة', 'الصافي', 'الضريبة', 'الإجمالي'].map((h) => <th key={h} className="px-3 py-2 text-right font-bold">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {viewingCost.lines.map((l, i) => (
                        <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="px-3 py-1.5">{i + 1}</td>
                          <td className="px-3 py-1.5 font-bold">{l.description}</td>
                          <td className="px-3 py-1.5">{l.categoryNameAr ?? COST_KIND_LABELS[l.kind].nameAr}</td>
                          <td className="px-3 py-1.5">{l.qty} × {fmt(l.unitPriceMinor)}</td>
                          <td className="px-3 py-1.5">{l.taxMode === 'inclusive' ? `شامل (${l.vatPercent}٪)` : l.taxMode === 'exclusive' ? `غير شامل (+${l.vatPercent}٪)` : l.taxMode === 'exempt' ? 'معفى' : 'بدون ضريبة'}</td>
                          <td className="px-3 py-1.5 font-bold text-rose-600">{fmt(l.netMinor)}</td>
                          <td className="px-3 py-1.5 text-sky-600">{l.vatMinor > 0 ? fmt(l.vatMinor) : '—'}</td>
                          <td className="px-3 py-1.5 font-black">{fmt(l.grossMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {entry && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <div className="bg-sky-500/10 px-3 py-2 flex items-center gap-2 text-sky-700 dark:text-sky-300 font-bold text-[12px]">
                    <BookOpenText className="w-4 h-4" /> القيد #{entry.entryNumber} — {entry.description}
                  </div>
                  <table className="w-full text-[12px]">
                    <tbody>
                      {entry.lines.map((l, i) => (
                        <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="px-3 py-1.5">{l.accountCode} — {ACCOUNT_NAMES[l.accountCode] ?? ''}</td>
                          <td className="px-3 py-1.5 font-mono text-emerald-600">{l.debit ? fmt(l.debit) : ''}</td>
                          <td className="px-3 py-1.5 font-mono text-rose-600">{l.credit ? fmt(l.credit) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )
        })()}
      </Modal>
    </div>
  )
}

/* ═══════════════════════════════════════════════════════════════════════════════
   §96-ب: قسم مستقل للمستخلصات كفواتير أعمال على العميل (`/contracting/extracts`)
   - عند اختيار المشروع تظهر بنود المشروع (BOQ) في الفاتورة وجميع النسب صفر افتراضياً
     إلا البنود التي يعدلها المستخدم (في المستخلص الأول).
   - وفي حالة عمل مستخلص للمرة الثانية (أو ما بعدها) تظهر النسبة السابقة وبجانبها
     مربع النسبة الجديدة.
   - وبجانب كل مستخلص زر طباعة فاتورة احترافية للعميل كأنها فاتورة بيع ولكنها مستخلص.
   ═══════════════════════════════════════════════════════════════════════════════ */
export function ProjectExtractsPage() {
  const {
    projects,
    projectExtracts,
    retentionReleases,
    sales,
    projectSurveys,
    projectExtractDrafts,
    projectCloseouts,
    boqItems,
    changeOrders,
    clientAdvances,
    activeBranchId,
    journal,
    paymentTerminals,
    paymentTerminalTransactions,
    addProjectExtract,
    assertProjectExtractDraftCurrent,
    editProjectExtract,
    refundProjectExtract,
    getAdvanceBalance,
  } = useDataStore()
  const { setup } = useAppStore()
  const toast = useToast()
  const creditApproval = useSupervisorApproval()
  const cur = getCountry(setup.countryCode ?? 'EG')!.currency
  const fmt = (m: number) => formatMinor(m, cur, false)
  const vatEnabled = setup.vatPercent > 0
  const [searchParams] = useSearchParams()

  const [filterProjectId, setFilterProjectId] = useState<string>(() => searchParams.get('projectId') ?? '')
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editingExtractId, setEditingExtractId] = useState<number | null>(null)
  const [selectedProjectId, setSelectedProjectId] = useState<string>('')
  const [exMode, setExMode] = useState<'lines' | 'gross' | 'cost_plus'>('lines')
  const [exLines, setExLines] = useState<Record<number, string>>({})
  const [lineEntryKind, setLineEntryKind] = useState<'quantity' | 'percent'>('quantity')
  const [quantityMode, setQuantityMode] = useState<QuantityEntryMode>('current')
  const [quantityValues, setQuantityValues] = useState<QuantityDraft>({})
  const [fromSurveyDraft, setFromSurveyDraft] = useState(false)
  const [acceptEstimatedPrior, setAcceptEstimatedPrior] = useState(false)
  const [confirmedFinalSignature, setConfirmedFinalSignature] = useState('')
  const [exGross, setExGross] = useState('')
  const [exDate, setExDate] = useState(todayLocalIso())
  const [exVat, setExVat] = useState(vatEnabled)
  const [exPayment, setExPayment] = useState<'cash' | 'credit'>('credit')
  const [exTreasury, setExTreasury] = useState(() => getEffectiveActiveBranch(useRawDataStore.getState())?.treasuryCode ?? '1101')
  const [exTerminal, setExTerminal] = useState<TerminalPaymentDraft>({ terminalId: '', providerReference: '', cardLast4: '' })
  const [exDesc, setExDesc] = useState('')
  const [exRecovery, setExRecovery] = useState('')
  const [exFinal, setExFinal] = useState(false)
  const [exReason, setExReason] = useState('')
  const [viewExtractId, setViewExtractId] = useState<number | null>(null)
  const [refundExtractId, setRefundExtractId] = useState<number | null>(null)
  const [refundBasis, setRefundBasis] = useState('')
  const openRefund = (extract: (typeof projectExtracts)[number]) => {
    const current = useDataStore.getState().projectExtracts.filter(row => row.id === extract.id)
    if (current.length !== 1 || JSON.stringify(current[0]) !== JSON.stringify(extract)) {
      toast.show('تغير المستخلص منذ عرضه — أغلق المراجعة وافتحه مجدداً قبل الإشعار', 'error')
      return
    }
    setRefundBasis(projectCreditFingerprint(extract.projectId))
    setRefundExtractId(extract.id)
  }

  const selectedProject = projects.find((p) => p.id === Number(selectedProjectId)) ?? null
  const editingExtract = editingExtractId != null ? projectExtracts.find((e) => e.id === editingExtractId) ?? null : null

  /** المستخلصات السابقة للمشروع المختار (قبل المستخلص الحالي عند التعديل) */
  const priorExtracts = useMemo(() => {
    if (!selectedProject) return []
    return projectExtracts.filter(
      (e) => e.projectId === selectedProject.id && (editingExtract ? e.id < editingExtract.id : true),
    )
  }, [projectExtracts, selectedProject, editingExtract])

  const isSecondOrLaterExtract = priorExtracts.length > 0

  /** بنود BOQ للمشروع مع حساب النسبة السابقة المعتمدة لكل بند من المستخلصات السابقة */
  const projectBoqWithPrev = useMemo(() => {
    if (!selectedProject) return []
    return boqItems
      .filter((b) => b.projectId === selectedProject.id)
      .map((b) => {
        const billedPct = priorExtracts.reduce((max, ex) => {
          const l = ex.lines?.find((x) => x.boqItemId === b.id)
          return l && l.newProgressPercent > max ? l.newProgressPercent : max
        }, 0)
        const editLine = editingExtract?.lines?.find((x) => x.boqItemId === b.id)
        const prevPercent = editLine ? editLine.prevProgressPercent : billedPct
        return { ...b, prevPercent }
      })
  }, [boqItems, selectedProject, priorExtracts, editingExtract])

  const selectProjectForNewExtract = (projIdStr: string) => {
    setFromSurveyDraft(false)
    setSelectedProjectId(projIdStr)
    setAcceptEstimatedPrior(false); setConfirmedFinalSignature('')
    const projId = Number(projIdStr)
    const project = projects.find((p) => p.id === projId) ?? null
    // المسار العملي: المقطوعي بالنسب، والقياسي بكميات الفترة — والمستخلص الآجل لعميل مرتبط وإلا نقدي
    const kind: 'quantity' | 'percent' = project && projectContractType(project) === 'lump_sum' ? 'percent' : 'quantity'
    setLineEntryKind(kind); setQuantityMode('current'); setQuantityValues({})
    setExPayment(project?.clientId != null ? 'credit' : 'cash')
    const pBoq = boqItems.filter((b) => b.projectId === projId)
    const pExtracts = projectExtracts.filter((e) => e.projectId === projId)
    // البند 2: عقد التكلفة + هامش يُستخلص من التكاليف المؤهلة — لا بنود ولا مبلغ
    setExMode(project && projectContractType(project) === 'cost_plus' ? 'cost_plus' : pBoq.length > 0 ? 'lines' : 'gross')
    // من الحصر مباشرة: كميات الحصر المحفوظة الزائدة عن المستخلَص تُحمَّل جاهزة للمراجعة — بلا مسودة ولا تبديل
    const survey = projectSurveys.find((row) => row.projectId === projId)
    if (survey && kind === 'quantity') {
      const qInit: QuantityDraft = {}
      for (const line of survey.lines) {
        const item = pBoq.find((b) => b.id === line.boqItemId)
        if (!item) continue
        let previousQty = 0
        try { previousQty = quantityExtractBasis(item, pExtracts).previousQty } catch { continue }
        if (line.cumulativeQty > previousQty) qInit[item.id] = String((Math.round(line.cumulativeQty * 1000) - Math.round(previousQty * 1000)) / 1000)
      }
      setQuantityValues(qInit)
    }
    setExFinal(!!survey?.isFinal)
    setExDesc(`مستخلص رقم #${pExtracts.length + 1} — ${project?.nameAr ?? ''}`)
    // جميع النسب الافتراضية = 0% في المستخلص الأول، أو تساوي النسبة السابقة في المستخلص الثاني وما بعده (بحيث تكون شريحة الفاتورة 0% إلا للبنود التي يعدلها المستخدم)
    const initMap: Record<number, string> = {}
    for (const b of pBoq) {
      const prevPct = pExtracts.reduce((max, ex) => {
        const l = ex.lines?.find((x) => x.boqItemId === b.id)
        return l && l.newProgressPercent > max ? l.newProgressPercent : max
      }, 0)
      initMap[b.id] = String(prevPct)
    }
    setExLines(initMap)
    setExGross('')
  }

  const openNewExtractModal = (preselectProjectId?: number) => {
    setEditingExtractId(null)
    setExDate(todayLocalIso()); setExReason('')
    setExFinal(false)
    setExDesc('')
    setExRecovery('')
    setExVat(vatEnabled)
    setExTreasury(getEffectiveActiveBranch(useRawDataStore.getState())?.treasuryCode ?? '1101')
    const active = projects.filter((p) => p.status === 'active')
    const initialProjId = preselectProjectId ?? (filterProjectId ? Number(filterProjectId) : active[0]?.id ?? 0)
    if (initialProjId) {
      selectProjectForNewExtract(String(initialProjId))
    } else {
      // مراجعة 1.0.74 (ج): بلا مشروع تُعاد كل حالة المحرر إلى بداية محايدة — لا تُورَّث من فتح سابق
      setSelectedProjectId('')
      setExLines({}); setExGross(''); setQuantityValues({})
      setExMode('gross'); setLineEntryKind('quantity'); setQuantityMode('current')
      setExPayment('cash'); setAcceptEstimatedPrior(false); setConfirmedFinalSignature('')
    }
    setModalOpen(true)
  }

  const preparedSurveyOnce = useRef(false)
  useEffect(() => {
    if (preparedSurveyOnce.current || searchParams.get('fromSurvey') !== '1') return
    const id = Number(searchParams.get('projectId'))
    const selected = projectSurveys.find(row => row.projectId === id)
    const draft = projectExtractDrafts.find(row => row.projectId === id)
    const project = projects.find(row => row.id === id && row.status === 'active')
    if (!selected || !draft || !project) return
    preparedSurveyOnce.current = true
    try {
      assertProjectExtractDraftCurrent(id)
      openNewExtractModal(id)
      const history = projectExtracts.filter(extract => extract.projectId === id)
      setQuantityMode('current')
      setQuantityValues(Object.fromEntries(draft.lines.map(line => {
        const item = boqItems.find(row => row.projectId === id && row.id === line.boqItemId)
        if (!item) throw new Error('بند مسودة الحصر لم يعد موجوداً — أعد تجهيز المسودة')
        const previous = quantityExtractBasis(item, history).previousQty
        return [line.boqItemId, String((Math.round(line.cumulativeQty * 1000) - Math.round(previous * 1000)) / 1000)]
      })))
      setExFinal(draft.isFinal)
      setFromSurveyDraft(true)
      toast.show('جُهزت مسودة من الحصر المحفوظ؛ راجعها واعتمدها يدوياً')
    } catch (error) { toast.show((error as Error).message, 'error') }
  // فتح المسودة مرة واحدة من رابط الحصر؛ التغييرات اللاحقة تُفحص تحت القفل.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, projects, projectSurveys, projectCloseouts, projectExtractDrafts, boqItems, projectExtracts])

  const openEditExtractModal = (ex: (typeof projectExtracts)[number]) => {
    setEditingExtractId(ex.id); setExDate(ex.date.slice(0, 10))
    const usesQuantity = !!ex.lines?.some(line => line.newExecutedQty != null)
    setLineEntryKind(usesQuantity ? 'quantity' : 'percent'); setQuantityMode('cumulative'); setQuantityValues(Object.fromEntries((ex.lines ?? []).filter(line => line.newExecutedQty != null).map(line => [line.boqItemId, String(line.newExecutedQty)]))); setAcceptEstimatedPrior(false); setConfirmedFinalSignature('')
    setSelectedProjectId(String(ex.projectId))
    const pBoq = boqItems.filter((b) => b.projectId === ex.projectId)
    const pExtracts = projectExtracts.filter((e) => e.projectId === ex.projectId && e.id < ex.id)
    const hasLines = !!(ex.lines && ex.lines.length > 0)
    setExMode(ex.costPlus ? 'cost_plus' : hasLines ? 'lines' : 'gross')
    const initMap: Record<number, string> = {}
    for (const b of pBoq) {
      const existingLine = ex.lines?.find((x) => x.boqItemId === b.id)
      if (existingLine) {
        initMap[b.id] = String(existingLine.newProgressPercent)
      } else {
        const prevPct = pExtracts.reduce((max, prior) => {
          const l = prior.lines?.find((x) => x.boqItemId === b.id)
          return l && l.newProgressPercent > max ? l.newProgressPercent : max
        }, 0)
        initMap[b.id] = String(prevPct)
      }
    }
    setExLines(initMap)
    setExGross(String(ex.totals.grossMinor / 10 ** cur.decimals))
    setExVat(ex.totals.vatMinor > 0)
    setExPayment(ex.payment)
    setExTreasury(getEffectiveActiveBranch(useRawDataStore.getState())?.treasuryCode ?? '1101')
    setExDesc(ex.description)
    setExRecovery(ex.advanceRecoveryMinor ? String(ex.advanceRecoveryMinor / 10 ** cur.decimals) : '')
    setExFinal(!!ex.isFinal)
    setExReason('')
    setViewExtractId(null)
    setModalOpen(true)
  }

  const linesPreview = useMemo(() => {
    const rows = projectBoqWithPrev.map((b) => {
      const raw = exLines[b.id]
      const parsed = raw !== undefined && raw !== '' ? Number(raw) : b.prevPercent
      const newPercent = Number.isFinite(parsed) ? parsed : b.prevPercent
      const total = boqItemTotal(b)
      const validSlice = newPercent > b.prevPercent && newPercent <= 100
      const slicePercent = validSlice ? Math.round((newPercent - b.prevPercent) * 100) / 100 : 0
      const sliceMinor = validSlice
        ? Math.round((total * (newPercent - b.prevPercent)) / 100)
        : 0
      return { boq: b, prevPercent: b.prevPercent, newPercent, slicePercent, sliceMinor, total }
    })
    const grossMinor = rows.reduce((s, r) => s + r.sliceMinor, 0)
    return { rows, grossMinor }
  }, [projectBoqWithPrev, exLines])

  const exTolerance = selectedProject ? projectQuantityTolerancePercent(selectedProject) : 0
  const qtyPreview = quantityDraftPreview(projectBoqWithPrev, priorExtracts, quantityValues, quantityMode, acceptEstimatedPrior, exTolerance)
  /** البنود التي تجاوزت سقف الكمية (كمية العقد × (1 + الهامش)) — تُعرض مع أمر تغيير جاهز بخطوة واحدة. */
  const quantityExcessRows = useMemo((): QuantityExcessRow[] => {
    if (!selectedProject || exMode !== 'lines' || lineEntryKind !== 'quantity') return []
    const rows: QuantityExcessRow[] = []
    for (const item of projectBoqWithPrev) {
      const raw = quantityValues[item.id]?.trim()
      if (!raw || !Number.isFinite(Number(raw))) continue
      let previousQty = 0
      try { previousQty = quantityExtractBasis(item, priorExtracts).previousQty } catch { continue }
      const entered = normalizeMovementQty(Number(raw), true)
      const cumulativeMilli = Math.round(entered * 1000) + (quantityMode === 'current' ? Math.round(previousQty * 1000) : 0)
      const ceilingMilli = quantityCeilingMilli(item.qty, exTolerance)
      if (cumulativeMilli > ceilingMilli) {
        // مراجعة 1.0.74 (أ): الأمر يغطي كامل الزائد عن كمية العقد — الهامش يحدد «متى» يلزم الأمر لا «كم» يغطي
        const excessQty = (cumulativeMilli - Math.round(item.qty * 1000)) / 1000
        rows.push({ item, excessQty, excessMinor: quantityChangeValue(excessQty, item.unitPriceMinor) })
      }
    }
    return rows
  }, [selectedProject, exMode, lineEntryKind, projectBoqWithPrev, priorExtracts, quantityValues, quantityMode, exTolerance])
  const exCostPlus = useCostPlusPreview(selectedProject && exMode === 'cost_plus' ? selectedProject.id : null, exDate || todayLocalIso(), editingExtract && exMode === 'cost_plus' ? editingExtract.id : null)
  const effectiveGrossMinor = exMode === 'cost_plus' ? Math.max(0, exCostPlus.breakdown?.currentMinor ?? 0) : exMode === 'lines' ? (lineEntryKind === 'quantity' ? qtyPreview.grossMinor : linesPreview.grossMinor) : toMinor(exGross || '0', cur.decimals)
  const finalSignature = JSON.stringify({ basis: selectedProject ? projectExtractFingerprint({ activeBranchId, projects, boqItems, projectExtracts, projectSurveys, projectCloseouts, projectExtractDrafts, clientAdvances, changeOrders }, selectedProject.id) : null, selectedProjectId, exMode, lineEntryKind, quantityMode, quantityValues, acceptEstimatedPrior, exLines, exGross, exDate, exVat, vatPercent: setup.vatPercent, exPayment, exTreasury, exTerminal, exRecovery, exFinal })
  const retentionMinor = selectedProject ? Math.round((effectiveGrossMinor * selectedProject.retentionPercent) / 100) : 0
  const vatMinor = exVat ? Math.round((effectiveGrossMinor * setup.vatPercent) / 100) : 0
  const recoveryMinor = exRecovery ? toMinor(exRecovery, cur.decimals) : 0
  const dueMinor = Math.max(0, effectiveGrossMinor - retentionMinor + vatMinor - recoveryMinor)

  const printExtractDoc = (ex: (typeof projectExtracts)[number]) => previewProjectExtract(ex.id, 'engineering', toast.show)
  const printClientInvoice = (ex: (typeof projectExtracts)[number]) => previewProjectExtract(ex.id, 'invoice', toast.show)

  const extractSubmitPending = useRef(false)
  const submitExtract = async (creditLimitOverrideBy?: string) => {
    if (extractSubmitPending.current) return
    if (!selectedProject) {
      toast.show('اختر المشروع أولاً', 'error')
      return
    }
    extractSubmitPending.current = true
    try {
      if (exFinal && confirmedFinalSignature !== finalSignature) throw new Error('راجع الحصر الختامي وأكد عدم إصدار مستخلص لاحق')
      if (exMode === 'cost_plus' && (exCostPlus.breakdown?.currentMinor ?? 0) <= 0) throw new Error('لا تكاليف مؤهلة جديدة — لا يُصدر مستخلص بقيمة صفر؛ أضف تكاليف أو راجع علم «غير قابل للفوترة» أو التاريخ')
      if (exMode === 'lines' && lineEntryKind === 'quantity' && qtyPreview.error) throw new Error(qtyPreview.error)
      const linesInput =
        exMode === 'lines' && lineEntryKind === 'percent'
          ? linesPreview.rows
              .filter((r) => r.newPercent > r.prevPercent)
              .map((r) => ({ boqItemId: r.boq.id, newProgressPercent: r.newPercent }))
          : undefined
      if (editingExtract) {
        const updated = await withProjectExtractCommit(selectedProject.id, projectExtractFingerprint({ activeBranchId, projects, boqItems, projectExtracts, projectSurveys, projectCloseouts, projectExtractDrafts, clientAdvances, changeOrders }, selectedProject.id), () => editProjectExtract({
          extractId: editingExtract.id,
          grossMinor: exMode === 'gross' ? toMinor(exGross, cur.decimals) : undefined,
          extractLines: linesInput,
          extractQtyLines: exMode === 'lines' && lineEntryKind === 'quantity' ? qtyPreview.inputs : undefined,
          costPlus: exMode === 'cost_plus' ? true : undefined,
          acceptEstimatedPrior,
          vatPercent: exVat ? setup.vatPercent : 0,
          payment: exPayment,
          description: exDesc.trim(),
          treasury: exTreasury,
          advanceRecoveryMinor: recoveryMinor,
          creditLimitOverrideBy: creditLimitOverrideBy ?? null,
          isFinal: exFinal,
          reason: exReason.trim(),
        }))
        toast.show(`عُدّل المستخلص ${updated.extractNumber} — الصافي المستحق ${fmt(updated.totals.dueMinor)} ✅`)
        setModalOpen(false)
        setEditingExtractId(null)
        setViewExtractId(updated.id)
      } else {
        const terminal = paymentTerminals.find((row) => row.id === exTerminal.terminalId)
        const created = await withProjectExtractCommit(selectedProject.id, projectExtractFingerprint({ activeBranchId, projects, boqItems, projectExtracts, projectSurveys, projectCloseouts, projectExtractDrafts, clientAdvances, changeOrders }, selectedProject.id), () => addProjectExtract({
          projectId: selectedProject.id, date: exDate,
          sourceSurveyDraft: fromSurveyDraft,
          grossMinor: exMode === 'gross' ? toMinor(exGross, cur.decimals) : undefined,
          extractLines: linesInput,
          extractQtyLines: exMode === 'lines' && lineEntryKind === 'quantity' ? qtyPreview.inputs : undefined,
          costPlus: exMode === 'cost_plus' ? true : undefined,
          acceptEstimatedPrior,
          vatPercent: exVat ? setup.vatPercent : 0,
          payment: exPayment,
          description: exDesc.trim(),
          treasury: terminal?.settlementAccountCode ?? exTreasury,
          terminalPayment: terminal
            ? { terminalId: terminal.id, providerReference: exTerminal.providerReference.trim(), cardLast4: exTerminal.cardLast4 || undefined }
            : undefined,
          advanceRecoveryMinor: recoveryMinor,
          creditLimitOverrideBy: creditLimitOverrideBy ?? null,
          isFinal: exFinal,
        }))
        toast.show(`صدر المستخلص ${created.extractNumber} كفاتورة على العميل — الصافي المستحق ${fmt(created.totals.dueMinor)} ✅`)
        setModalOpen(false)
        setViewExtractId(created.id)
      }
    } catch (e) {
      if (e instanceof ProjectCommitUnconfirmedError) { setModalOpen(false); setEditingExtractId(null); setViewExtractId(e.result.id); toast.show(e.message, 'error'); return }
      if (e instanceof CreditLimitError) {
        queueMicrotask(() => creditApproval.request((by) => void submitExtract(by ?? 'المشرف')))
        return
      }
      toast.show((e as Error).message, 'error')
    } finally { extractSubmitPending.current = false }
  }

  const filteredExtracts = useMemo(() => {
    const q = search.trim().toLowerCase()
    return [...projectExtracts]
      .filter((e) => (!filterProjectId || e.projectId === Number(filterProjectId)))
      .filter((e) => {
        if (!q) return true
        const p = projects.find((x) => x.id === e.projectId)
        return (
          e.extractNumber.toLowerCase().includes(q) ||
          e.description.toLowerCase().includes(q) ||
          (p?.nameAr ?? '').toLowerCase().includes(q) ||
          (p?.code ?? '').toLowerCase().includes(q) ||
          (p?.clientName ?? '').toLowerCase().includes(q)
        )
      })
      .sort((a, b) => b.id - a.id)
  }, [projectExtracts, filterProjectId, search, projects])

  const kpis = useMemo(() => {
    const gross = filteredExtracts.reduce((s, e) => s + e.totals.grossMinor, 0)
    const vat = filteredExtracts.reduce((s, e) => s + e.totals.vatMinor, 0)
    const retention = filteredExtracts.reduce((s, e) => s + e.totals.retentionMinor, 0)
    const due = filteredExtracts.reduce((s, e) => s + e.totals.dueMinor, 0)
    return { gross, vat, retention, due }
  }, [filteredExtracts])

  const viewingExtract = viewExtractId != null ? projectExtracts.find((e) => e.id === viewExtractId) ?? null : null
  const refundingExtract = refundExtractId != null ? projectExtracts.find((e) => e.id === refundExtractId) ?? null : null

  return (
    <div className="space-y-4" data-project-extracts-page>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-black flex items-center gap-2">
            <Receipt className="w-6 h-6 text-teal-600" /> المستخلصات (فواتير الأعمال للعملاء)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            قسم مستقل لإصدار المستخلصات كفواتير أعمال على العميل من بنود جدول الكميات (BOQ) مع طباعة فاتورة مستخلص احترافية للعميل
          </p>
        </div>
        <Btn variant="primary" onClick={() => openExtractWizardWindow()} data-open-extract-wizard title="طريق مختصر من ثلاث خطوات في نافذة حرة — نفس محرك الترحيل">
          <Plus className="w-4 h-4" /> مستخلص جديد — معالج سريع
        </Btn>
        <Btn onClick={() => openNewExtractModal()} data-open-extract-modal>
          <Plus className="w-4 h-4" /> إصدار مستخلص جديد (فاتورة للعميل)
        </Btn>
      </div>

      <p className="text-xs text-slate-500">الأرقام والجدول أدناه بقيم المستخلصات عند الإصدار، قبل الإشعارات والتحصيل والإفراج عن المحتجز؛ راجع تقارير المشروع للأرصدة الحالية.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">إجمالي الأعمال المفوترة (4107)</div>
          <div className="text-xl font-black text-emerald-600 mt-1">{fmt(kpis.gross)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">{filteredExtracts.length} مستخلص صادر للعملاء</div>
        </div>
        <div className="rounded-2xl border border-sky-500/20 bg-sky-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">ضريبة القيمة المضافة (2102)</div>
          <div className="text-xl font-black text-sky-600 mt-1">{fmt(kpis.vat)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">ضريبة مخرجات المستخلصات</div>
        </div>
        <div className="rounded-2xl border border-amber-500/20 bg-amber-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">محتجز ضمان الأعمال (1105)</div>
          <div className="text-xl font-black text-amber-600 mt-1">{fmt(kpis.retention)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">يُفرج عنه عند التسليم النهائي</div>
        </div>
        <div className="rounded-2xl border border-orange-500/20 bg-orange-500/5 p-3.5">
          <div className="text-xs font-bold text-slate-500">صافي الفواتير المستحق على العملاء</div>
          <div className="text-xl font-black text-orange-600 mt-1">{fmt(kpis.due)} {cur.symbol}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">الصافي بعد المحتجز والضريبة</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-800">
        <div className="w-64">
          <select value={filterProjectId} onChange={(e) => setFilterProjectId(e.target.value)} className={inputCls} aria-label="تصفية حسب المشروع">
            <option value="">كل المشروعات ({projects.length})</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.code} — {p.nameAr}</option>
            ))}
          </select>
        </div>
        <div className="flex-1 min-w-[200px]">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="بحث برقم المستخلص، المشروع، العميل، البيان…" className={inputCls} />
        </div>
      </div>

      {filteredExtracts.length === 0 ? (
        <EmptyState
          icon="🧾"
          title="لا مستخلصات صادرة بعد"
          sub="اضغط «إصدار مستخلص جديد (فاتورة للعميل)» واختر المشروع لتظهر بنود المشروع بنسبة 0% افتراضياً وتُصدر فاتورة المستخلص للعميل"
        />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
          <table className="w-full text-sm" data-extracts-table>
            <thead className="bg-orange-500/10 text-orange-700 dark:text-orange-300">
              <tr>
                {['رقم المستخلص', 'التاريخ', 'المشروع', 'العميل / الجهة المالكة', 'البنود', 'قيمة الأعمال', 'الضريبة', 'المحتجز', 'الصافي المستحق', 'السداد', 'طباعة ومراجعة'].map((h, i) => (
                  <th key={i} className="px-3 py-2.5 text-right font-bold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredExtracts.map((ex) => {
                const prj = projects.find((p) => p.id === ex.projectId)
                return (
                  <tr key={ex.id} className="border-t border-slate-100 dark:border-slate-800 hover:bg-orange-500/5 transition-colors">
                    <td className="px-3 py-2.5 font-mono font-black">
                      {ex.extractNumber}
                      {ex.isFinal && <span className="mr-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600 font-bold">ختامي</span>}
                    </td>
                    <td className="px-3 py-2.5 text-[12px]">{ex.date.slice(0, 10)}</td>
                    <td className="px-3 py-2.5 font-bold">{prj ? `${prj.code} — ${prj.nameAr}` : `#${ex.projectId}`}</td>
                    <td className="px-3 py-2.5">{prj?.clientName || '—'}</td>
                    <td className="px-3 py-2.5 text-[12px]">
                      {ex.costPlus ? (
                        <span className="px-2 py-0.5 rounded-lg bg-orange-500/10 text-orange-700 dark:text-orange-300 font-bold" data-extract-list-cost-plus>{ex.costPlus.categories.filter((row) => row.eligibleMinor !== 0).length} فئات تكلفة + هامش</span>
                      ) : ex.lines?.length ? (
                        <span className="px-2 py-0.5 rounded-lg bg-orange-500/10 text-orange-700 dark:text-orange-300 font-bold">
                          {ex.lines.length} بنود BOQ
                        </span>
                      ) : (
                        <span className="text-slate-400">مبلغ إجمالي</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-bold text-emerald-600">{fmt(ex.totals.grossMinor)}</td>
                    <td className="px-3 py-2.5 text-sky-600">{ex.totals.vatMinor > 0 ? fmt(ex.totals.vatMinor) : '—'}</td>
                    <td className="px-3 py-2.5 text-amber-600">{ex.totals.retentionMinor > 0 ? fmt(ex.totals.retentionMinor) : '—'}</td>
                    <td className="px-3 py-2.5 font-black text-orange-600">{fmt(ex.totals.dueMinor)} {cur.symbol}</td>
                    <td className="px-3 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${ex.payment === 'cash' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-amber-500/10 text-amber-600'}`}>
                        {ex.payment === 'cash' ? 'نقدي محصل' : 'آجل على العميل'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5 justify-end">
                        <button
                          onClick={() => printClientInvoice(ex)}
                          data-extract-client-invoice-print
                          title="طباعة فاتورة احترافية للعميل كأنها فاتورة بيع ولكنها مستخلص"
                          className="px-2.5 py-1 rounded-lg text-[11.5px] font-bold bg-teal-600 text-white hover:bg-teal-700 transition-all flex items-center gap-1 shadow-sm"
                        >
                          <FileText size={13} /> طباعة فاتورة للعميل
                        </button>
                        <button
                          onClick={() => printExtractDoc(ex)}
                          title="طباعة وثيقة المستخلص الهندسي"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-orange-600 hover:bg-orange-500/10 transition-all"
                        >
                          <Printer size={14} />
                        </button>
                        <button
                          onClick={() => setViewExtractId(ex.id)}
                          data-extract-review
                          title="مراجعة المستخلص وتفاصيل القيد"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all"
                        >
                          <Eye size={14} />
                        </button>
                        <button
                          onClick={() => openEditExtractModal(ex)}
                          data-extract-edit
                          title="تعديل المستخلص"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all"
                        >
                          <Pencil size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* نافذة إصدار / تعديل مستخلص كفاتورة على العميل */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingExtract ? `تعديل مستخلص ${editingExtract.extractNumber}` : 'إصدار مستخلص أعمال كفاتورة على العميل'}
        subtitle="عند اختيار المشروع تظهر بنود المشروع بنسبة 0% افتراضياً في المستخلص الأول، وفي المستخلص الثاني تظهر النسبة السابقة وبجانبها مربع النسبة الجديدة"
        wide
      >
        <div className="space-y-4" data-project-extract-modal>
          <DocSectionHead step="١" title="اختيار المشروع وبيانات فاتورة المستخلص" hint="المستخلص يولّد فاتورة أعمال على العميل مع احتساب المحتجز والضريبة واسترداد الدفعة المقدمة تلقائياً" />
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="المشروع *">
              <select
                value={selectedProjectId}
                disabled={!!editingExtract}
                onChange={(e) => selectProjectForNewExtract(e.target.value)}
                className={inputCls}
                data-extract-project-select
              >
                <option value="">— اختر المشروع —</option>
                {projects.filter((p) => p.status === 'active' || (editingExtract && p.id === editingExtract.projectId)).map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.nameAr} ({p.clientName || 'بدون عميل'})</option>
                ))}
              </select>
            </Field>
            {!editingExtract && <Field label="تاريخ فاتورة المستخلص" hint="اليوم أو تاريخ سابق صالح؛ الماكينة بتاريخ اليوم فقط"><input aria-label="تاريخ فاتورة المستخلص" type="date" max={todayLocalIso()} value={exDate} onChange={event => setExDate(event.target.value)} className={inputCls} /></Field>}
            <Field label="طريقة تحصيل الفاتورة" hint={selectedProject && selectedProject.clientId == null ? 'المستخلص الآجل ذو المتبقي يتطلب عميلاً مرتبطاً بالمشروع قبل الإصدار' : undefined}>
              <div className="flex gap-2">
                {([
                  ['credit', 'آجل (على حساب العميل)'],
                  ['cash', 'نقدي / بنكي محصل'],
                ] as const).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setExPayment(m)}
                    className={`flex-1 py-2 rounded-xl text-[12px] font-bold border transition-all ${exPayment === m ? 'bg-orange-600 text-white border-orange-600' : 'border-slate-300 dark:border-slate-600 text-slate-500'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </Field>
            <Field label="بيان المستخلص / ملاحظات الفاتورة">
              <input value={exDesc} onChange={(e) => setExDesc(e.target.value)} className={inputCls} placeholder="مستخلص أعمال جارية…" />
            </Field>
          </div>

          {exPayment === 'cash' && (
            <Field label="حساب الخزينة / البنك للتحصيل">
              <PaymentMethodPicker
                value={{ treasury: exTreasury, terminalPayment: exTerminal }}
                onChange={(v) => { setExTreasury(v.treasury); setExTerminal(v.terminalPayment) }}
                operation="receipt"
              />
            </Field>
          )}

          {editingExtract && (
            <Field label="سبب تعديل المستخلص (إلزامي لسجل التدقيق) *">
              <input
                value={exReason}
                onChange={(e) => setExReason(e.target.value)}
                className={inputCls}
                data-extract-edit-reason
                placeholder="مثال: تصحيح نسبة إنجاز بند المحارة بعد مراجعة الاستشاري…"
              />
            </Field>
          )}

          {selectedProject && (() => {
            const effective = effectiveContractValue(
              selectedProject.contractValueMinor,
              changeOrders.filter((o) => o.projectId === selectedProject.id),
            )
            const claimed = priorExtracts.reduce((s, e) => s + e.totals.grossMinor, 0)
            const remaining = Math.max(0, effective - claimed)
            return (
              <div className="rounded-xl border border-teal-500/30 bg-teal-500/5 p-3 space-y-2" data-extract-project-banner>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="font-black text-teal-800 dark:text-teal-200">
                    {isSecondOrLaterExtract
                      ? `مستخلص رقم #${priorExtracts.length + 1} للمشروع — تظهر النسبة السابقة لكل بند وبجانبها مربع النسبة الجديدة`
                      : 'المستخلص الأول (#1) للمشروع — جميع نسب البنود 0٪ افتراضياً إلا البنود التي تعدلها'}
                  </span>
                  <span className="text-slate-500">
                    العميل: <b>{selectedProject.clientName || '—'}</b> · محتجز الضمان: <b>{selectedProject.retentionPercent}٪</b>
                  </span>
                </div>
                {exMode === 'cost_plus' && exCostPlus.breakdown ? (
                  <div className="grid grid-cols-3 gap-2 text-center text-[12px]" data-extract-cost-plus-banner>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">السقف التعاقدي (صافي)</span><b>{exCostPlus.breakdown.capMinor != null ? `${fmt(exCostPlus.breakdown.capMinor)} ${cur.symbol}` : 'بلا سقف'}</b></div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">المستحق التراكمي بعد السقف</span><b className="text-emerald-600">{fmt(exCostPlus.breakdown.cappedBillableMinor)} {cur.symbol}</b></div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">قيمة العقد التقديرية</span><b>{fmt(effective)} {cur.symbol}</b></div>
                  </div>
                ) : (
                <div className="grid grid-cols-3 gap-2 text-center text-[12px]">
                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">قيمة العقد الفعلية</span><b>{fmt(effective)} {cur.symbol}</b></div>
                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">مفوتر في مستخلصات سابقة</span><b className="text-emerald-600">{fmt(claimed)} {cur.symbol}</b></div>
                  <div className="rounded-lg bg-white dark:bg-slate-900 p-2"><span className="text-slate-400 block text-[10px]">المتبقي من سقف العقد</span><b className="text-orange-600">{fmt(remaining)} {cur.symbol}</b></div>
                </div>
                )}
              </div>
            )
          })()}

          {selectedProject && (
            <>
              <DocSectionHead
                step="٢"
                title={exMode === 'cost_plus' ? 'تكاليف المشروع المؤهلة في هذا المستخلص (تكلفة + هامش)' : 'بنود المشروع في فاتورة المستخلص (جدول الكميات BOQ)'}
                hint={
                  isSecondOrLaterExtract
                    ? 'النسبة السابقة معروضة أمام كل بند وبجانبها مربع النسبة التراكمية الجديدة — لا يُفوتر إلا الفرق الموجب'
                    : 'جميع النسب 0% افتراضياً — عدّل النسبة الجديدة للبنود المنفذة فقط لتدخل في الفاتورة'
                }
              />

              {projectBoqWithPrev.length > 0 && exMode === 'lines' && <div className="flex gap-2"><button type="button" aria-pressed={lineEntryKind === 'quantity'} onClick={() => setLineEntryKind('quantity')} className="rounded border p-2 text-xs">إدخال بالكميات</button><button type="button" aria-pressed={lineEntryKind === 'percent'} disabled={!!editingExtract?.lines?.some(line => line.newExecutedQty != null)} onClick={() => setLineEntryKind('percent')} className="rounded border p-2 text-xs">إدخال بالنسبة</button></div>}
              {exMode === 'cost_plus' ? (
                <CostPlusExtractPanel preview={exCostPlus} fmt={fmt} currencySymbol={cur.symbol} />
              ) : projectBoqWithPrev.length > 0 && exMode === 'lines' && lineEntryKind === 'quantity' ? (
                <>
                <ExtractQuantityEditor project={selectedProject} items={projectBoqWithPrev} history={priorExtracts} values={quantityValues} setValues={setQuantityValues} mode={quantityMode} setMode={setQuantityMode} acceptEstimatedPrior={acceptEstimatedPrior} setAcceptEstimatedPrior={setAcceptEstimatedPrior} fmt={fmt} currency={cur.symbol} tolerancePercent={exTolerance} />
                <QuantityExcessPanel projectId={selectedProject.id} rows={quantityExcessRows} tolerancePercent={exTolerance} date={exDate} fmt={fmt} notify={toast.show} onCreated={(_, slice, row) => {
                  // البند الأصلي يُستكمل إلى كمية عقده والشريحة الجديدة تأخذ الزائد — بصيغة نمط الإدخال الحالي
                  setQuantityValues((prev) => {
                    let previousQty = 0
                    try { previousQty = quantityExtractBasis(row.item, priorExtracts).previousQty } catch { previousQty = 0 }
                    const next: QuantityDraft = { ...prev, [row.item.id]: quantityMode === 'current' ? String(Math.max(0, Math.round((row.item.qty - previousQty) * 1000) / 1000)) : String(row.item.qty) }
                    if (slice) next[slice.id] = String(row.excessQty)
                    return next
                  })
                }} />
                </>
              ) : projectBoqWithPrev.length > 0 && exMode === 'lines' ? (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                  <table className="w-full text-[12px]" data-extract-boq-table>
                    <thead className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                      <tr>
                        <th className="p-2.5 text-right font-bold">كود البند</th>
                        <th className="p-2.5 text-right font-bold">بيان البند (BOQ)</th>
                        <th className="p-2.5 text-left font-bold">إجمالي قيمة البند</th>
                        <th className="p-2.5 text-center font-bold bg-slate-200/70 dark:bg-slate-700/60">النسبة السابقة ٪</th>
                        <th className="p-2.5 text-center font-bold bg-teal-500/15 text-teal-800 dark:text-teal-200">النسبة الجديدة ٪</th>
                        <th className="p-2.5 text-center font-bold">شريحة هذه الفاتورة ٪</th>
                        <th className="p-2.5 text-left font-bold">قيمة البند في الفاتورة</th>
                      </tr>
                    </thead>
                    <tbody>
                      {linesPreview.rows.map(({ boq: b, prevPercent, newPercent, slicePercent, sliceMinor, total }) => (
                        <tr
                          key={b.id}
                          className={`border-t border-slate-100 dark:border-slate-800 ${sliceMinor > 0 ? 'bg-teal-500/5' : ''}`}
                          data-extract-boq-row={b.code}
                        >
                          <td className="p-2.5 font-mono font-bold">{b.code}</td>
                          <td className="p-2.5 font-bold">
                            {sectionedBoqDescription(selectedProject, boqItems, b.id, b.descriptionAr)}
                            <span className="block text-[10.5px] font-normal text-slate-400">
                              {b.qty} {b.unit} × {fmt(b.unitPriceMinor)} {cur.symbol}
                            </span>
                          </td>
                          <td className="p-2.5 text-left font-bold tabular-nums">{fmt(total)}</td>
                          <td className="p-2.5 text-center font-black tabular-nums bg-slate-100/80 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300" data-boq-prev-pct>
                            {prevPercent}٪
                          </td>
                          <td className="p-2.5 text-center bg-teal-500/5">
                            <input
                              value={exLines[b.id] ?? String(prevPercent)}
                              onChange={(e) => setExLines((s) => ({ ...s, [b.id]: e.target.value }))}
                              inputMode="decimal"
                              dir="ltr"
                              data-boq-new-pct
                              className="w-24 mx-auto block text-center rounded-lg border-2 border-teal-600/40 focus:border-teal-600 bg-white dark:bg-slate-900 py-1 text-[12.5px] font-black"
                            />
                            {(newPercent < prevPercent || newPercent > 100) && (
                              <div className="text-[10px] text-rose-600 font-bold mt-0.5">
                                {newPercent > 100 ? 'لا تتجاوز 100٪' : `لا تقل عن السابقة (${prevPercent}٪)`}
                              </div>
                            )}
                          </td>
                          <td className="p-2.5 text-center font-bold tabular-nums text-teal-700 dark:text-teal-300" data-boq-slice-pct>
                            {slicePercent > 0 ? `+${slicePercent}٪` : '0٪'}
                          </td>
                          <td className="p-2.5 text-left font-black tabular-nums text-emerald-600" data-boq-slice-val>
                            {sliceMinor > 0 ? `${fmt(sliceMinor)} ${cur.symbol}` : '0'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-teal-500/10">
                      <tr>
                        <td colSpan={6} className="p-2.5 font-bold text-teal-800 dark:text-teal-200">
                          إجمالي قيمة الأعمال المنفذة في هذه الفاتورة ({linesPreview.rows.filter((r) => r.sliceMinor > 0).length} بنود معدلة)
                        </td>
                        <td className="p-2.5 text-left font-black tabular-nums text-teal-800 dark:text-teal-200" data-extract-lines-gross>
                          {fmt(linesPreview.grossMinor)} {cur.symbol}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ) : (
                <div className="space-y-2">
                  {projectBoqWithPrev.length > 0 && (
                    <Btn variant="ghost" onClick={() => setExMode('lines')}>العودة لجدول بنود المشروع (BOQ)</Btn>
                  )}
                  <Field label={`قيمة أعمال المستخلص الإجمالية (${cur.symbol}) *`}>
                    <input value={exGross} onChange={(e) => setExGross(e.target.value)} inputMode="decimal" className={inputCls} dir="ltr" data-extract-gross-input />
                  </Field>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center pt-1">
                <label className="flex items-center gap-2 text-[12.5px] font-bold cursor-pointer">
                  <input type="checkbox" checked={exVat} onChange={(e) => setExVat(e.target.checked)} />
                  إضافة ضريبة القيمة المضافة ({setup.vatPercent}٪)
                </label>
                <label className="flex items-center gap-2 text-[12.5px] font-bold cursor-pointer text-rose-600">
                  <input type="checkbox" checked={exFinal} disabled={!!editingExtract?.isFinal} onChange={(e) => setExFinal(e.target.checked)} />
                  مستخلص ختامي للمشروع {editingExtract?.isFinal && <span className="text-amber-700">— لا يُحوّل إلى جزئي بالتعديل</span>}
                </label>
                {getAdvanceBalance(selectedProject.id) + (editingExtract?.advanceRecoveryMinor ?? 0) > 0 && (
                  <Field
                    label={`استرداد من الدفعة المقدمة (${cur.symbol})`}
                    hint={`رصيد الدفعة المقدمة: ${fmt(getAdvanceBalance(selectedProject.id) + (editingExtract?.advanceRecoveryMinor ?? 0))}${(() => {
                      // معاينة الحصة الضريبية للاسترداد: تُطفئ 2109 بالصافي وتُقيَّد 2102 مديناً بالحصة — لا تُحتسب الضريبة مرتين
                      const amount = exRecovery ? toMinor(exRecovery, cur.decimals) : 0
                      const editingAllocations = editingExtract?.advanceAllocations ?? []
                      if (!amount) return ''
                      try {
                        // عند التعديل: تُستبعد حصة هذا المستخلص من المسترد لأنها ستُعاد احتسابها
                        const basis = clientAdvances.filter(advance => advance.projectId === selectedProject.id).map(advance => {
                          const own = editingAllocations.filter(row => row.advanceId === advance.id)
                          if (!own.length) return advance
                          return { ...advance, recoveredMinor: advance.recoveredMinor - own.reduce((sum, row) => sum + row.amountMinor, 0), recoveredVatMinor: (advance.recoveredVatMinor ?? 0) - own.reduce((sum, row) => sum + (row.vatMinor ?? 0), 0) }
                        })
                        const preview = allocateProjectAdvance(selectedProject.id, basis, amount)
                        if (preview.recoveredVatMinor > 0) return ` · منها ضريبة تُعكس على 2102: ${fmt(preview.recoveredVatMinor)}`
                      } catch { /* الرصيد غير كافٍ — يُرفض عند الحفظ برسالة واضحة */ }
                      return ''
                    })()}`}
                  >
                    <input value={exRecovery} onChange={(e) => setExRecovery(e.target.value)} inputMode="decimal" className={inputCls} dir="ltr" placeholder="0" />
                  </Field>
                )}
              </div>

              {exFinal && <label className="block rounded bg-amber-500/10 p-2 text-xs font-bold"><input type="checkbox" checked={confirmedFinalSignature === finalSignature} onChange={e => setConfirmedFinalSignature(e.target.checked ? finalSignature : '')} /> راجعت حصر جميع البنود والكميات المتبقية وأؤكد أن هذا المستخلص ختامي ولا مستخلصات بعده.</label>}
              <div className="rounded-2xl border-2 border-teal-600/30 bg-teal-500/5 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-center" data-extract-invoice-summary>
                <div className="rounded-xl bg-white dark:bg-slate-900 p-2.5">
                  <div className="text-[11px] text-slate-500">قيمة الأعمال الحالية (4107)</div>
                  <div className="font-black text-emerald-600" data-extract-summary-gross>{fmt(effectiveGrossMinor)} {cur.symbol}</div>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 p-2.5">
                  <div className="text-[11px] text-slate-500">ضريبة القيمة المضافة (2102)</div>
                  <div className="font-black text-sky-600" data-extract-summary-vat>{fmt(vatMinor)} {cur.symbol}</div>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 p-2.5">
                  <div className="text-[11px] text-slate-500">محتجز الضمان ({selectedProject.retentionPercent}٪) (1105)</div>
                  <div className="font-black text-amber-600" data-extract-summary-retention>− {fmt(retentionMinor)} {cur.symbol}</div>
                </div>
                <div className="rounded-xl bg-teal-700 text-white p-2.5">
                  <div className="text-[11px] opacity-90">صافي الفاتورة المستحق على العميل</div>
                  <div className="text-lg font-black" data-extract-summary-due>{fmt(dueMinor)} {cur.symbol}</div>
                </div>
              </div>
            </>
          )}

          <DocOutcome>الأثر: <b>1104 العميل</b> مديناً بصافي الفاتورة المستحق · <b>1105 محتجز ضمان أعمال</b> مديناً بالمحتجز · <b>2109</b> مديناً بالمسرد من الدفعة المقدمة · <b>4107 إيراد المقاولات</b> دائناً بقيمة الأعمال · و<b>2102</b> دائناً بالضريبة.</DocOutcome>

          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setModalOpen(false)}>إلغاء</Btn>
            <Btn
              onClick={() => void submitExtract()}
              shortcut="F9"
              data-save-project-extract
              disabled={!selectedProject || effectiveGrossMinor <= 0 || (!!editingExtract && !exReason.trim())}
            >
              <Receipt className="w-4 h-4" /> {editingExtract ? 'حفظ تعديل المستخلص' : 'اعتماد المستخلص وإصدار الفاتورة'}
            </Btn>
          </div>
        </div>
      </Modal>

      {/* مراجعة كاملة للمستخلص الصادر */}
      <Modal
        open={!!viewingExtract}
        onClose={() => setViewExtractId(null)}
        title={viewingExtract ? `فاتورة مستخلص ${viewingExtract.extractNumber} — مراجعة كاملة` : ''}
        subtitle="بيانات المستخلص وبنوده وقيده المحاسبي والطباعة كفاتورة للعميل"
        wide
      >
        {viewingExtract && (() => {
          const prj = projects.find((p) => p.id === viewingExtract.projectId)
          if (!prj) return null
          const previous = projectExtracts.filter((e) => e.projectId === prj.id && e.id < viewingExtract.id).reduce((a, e) => a + e.totals.grossMinor, 0)
          const cumulative = previous + viewingExtract.totals.grossMinor
          const entry = journal.find((e) => e.id === viewingExtract.journalEntryId)
          return (
            <div className="space-y-4 text-sm" data-extract-view>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="rounded-xl bg-slate-500/5 p-3"><div className="text-[11px] text-slate-500">قيمة الأعمال</div><div className="font-black text-emerald-600">{fmt(viewingExtract.totals.grossMinor)}</div></div>
                <div className="rounded-xl bg-amber-500/10 p-3"><div className="text-[11px] text-slate-500">محتجز {prj.retentionPercent}٪</div><div className="font-black text-amber-600">{fmt(viewingExtract.totals.retentionMinor)}</div></div>
                <div className="rounded-xl bg-sky-500/10 p-3"><div className="text-[11px] text-slate-500">ض.ق.م</div><div className="font-black text-sky-600">{fmt(viewingExtract.totals.vatMinor)}</div></div>
                <div className="rounded-xl bg-orange-500/10 p-3"><div className="text-[11px] text-slate-500">الصافي المستحق</div><div className="font-black text-orange-600" data-extract-view-due>{fmt(viewingExtract.totals.dueMinor)}</div></div>
              </div>

              {viewingExtract.costPlus && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700" data-extract-view-cost-plus>
                  <table className="w-full text-[12px]">
                    <thead className="bg-orange-500/10 text-orange-800 dark:text-orange-200">
                      <tr>{['الفئة', 'بنود مؤهلة', 'التكلفة المؤهلة', 'الهامش ٪', 'قيمة الهامش', 'المستحق'].map((h) => <th key={h} className="px-3 py-2 text-right font-bold">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {viewingExtract.costPlus.categories.map((row) => (
                        <tr key={row.kind} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="px-3 py-2 font-bold">{row.label}</td>
                          <td className="px-3 py-2 text-center tabular-nums">{row.costsCount}</td>
                          <td className="px-3 py-2 text-left tabular-nums">{fmt(row.eligibleMinor)}</td>
                          <td className="px-3 py-2 text-center tabular-nums">{row.marginPercent}٪</td>
                          <td className="px-3 py-2 text-left tabular-nums">{fmt(row.markupMinor)}</td>
                          <td className="px-3 py-2 text-left font-bold tabular-nums">{fmt(row.billableMinor)}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-slate-200 bg-slate-50 dark:bg-slate-800/40 font-bold">
                        <td className="px-3 py-2" colSpan={2}>تراكمي حتى {viewingExtract.costPlus.asOfDate} · السابق {fmt(viewingExtract.costPlus.priorClaimedMinor)}{viewingExtract.costPlus.capMinor != null ? ` · سقف ${fmt(viewingExtract.costPlus.capMinor)}` : ''}</td>
                        <td className="px-3 py-2 text-left tabular-nums">{fmt(viewingExtract.costPlus.eligibleMinor)}</td>
                        <td className="px-3 py-2" />
                        <td className="px-3 py-2 text-left tabular-nums">{fmt(viewingExtract.costPlus.markupMinor)}</td>
                        <td className="px-3 py-2 text-left tabular-nums text-emerald-600">{fmt(viewingExtract.totals.grossMinor)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
              {viewingExtract.lines && viewingExtract.lines.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700" data-extract-view-lines>
                  <table className="w-full text-[12px]">
                    <thead className="bg-teal-500/10 text-teal-800 dark:text-teal-200">
                      <tr>{['الكود', 'البند', 'النسبة السابقة ٪', 'النسبة الجديدة ٪', 'قيمة الشريحة'].map((h) => <th key={h} className="px-3 py-2 text-right font-bold">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {viewingExtract.lines.map((l) => (
                        <tr key={l.boqItemId} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="px-3 py-2 font-mono">{l.code}</td>
                          <td className="px-3 py-2">{l.descriptionAr}{extractQuantityEvidence(l) && <span className="block text-xs text-slate-500">{extractQuantityEvidence(l)}</span>}</td>
                          <td className="px-3 py-2 text-center font-bold">{l.prevProgressPercent}٪</td>
                          <td className="px-3 py-2 text-center font-bold text-teal-600">{l.newProgressPercent}٪</td>
                          <td className="px-3 py-2 font-bold">{fmt(l.lineValueMinor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 text-[12.5px] flex justify-between">
                <span>الموقف التراكمي للمشروع ({prj.code} — {prj.nameAr})</span>
                <b>السابق {fmt(previous)} + الحالي {fmt(viewingExtract.totals.grossMinor)} = التراكمي {fmt(cumulative)} {cur.symbol}</b>
              </div>

              {entry && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden">
                  <div className="bg-sky-500/10 px-3 py-2 flex items-center gap-2 text-sky-700 dark:text-sky-300 font-bold text-[12px]">
                    <BookOpenText className="w-4 h-4" /> القيد #{entry.entryNumber} — {entry.description}
                  </div>
                  <table className="w-full text-[12px]">
                    <tbody>
                      {entry.lines.map((l, i) => (
                        <tr key={i} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="px-3 py-1.5">{l.accountCode} — {ACCOUNT_NAMES[l.accountCode] ?? ''}</td>
                          <td className="px-3 py-1.5 font-mono text-emerald-600">{l.debit ? fmt(l.debit) : ''}</td>
                          <td className="px-3 py-1.5 font-mono text-rose-600">{l.credit ? fmt(l.credit) : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2">
                <Btn onClick={() => printClientInvoice(viewingExtract)} data-extract-client-invoice-print>
                  <FileText size={14} /> طباعة فاتورة للعميل
                </Btn>
                <Btn variant="ghost" onClick={() => { openSalesInvoiceWindow(undefined, { projectId: viewingExtract.projectId, projectBilling: 'documentation', docExtractIds: [viewingExtract.id], notes: `أعمال مستخلص ${viewingExtract.extractNumber}` }); toast.show('فُتحت فاتورة ضريبية (توثيق) مرتبطة بالمستخلص — أضف سطراً بالمبلغ واحفظ') }} data-extract-tax-invoice title="فاتورة ضريبية (توثيق) للمستخلص: مستند ضريبي لمبالغ سبق ترحيلها — بلا تكرار إيراد">
                  <FilePlus2 size={14} /> فاتورة ضريبية (توثيق)
                </Btn>
                <Btn variant="ghost" onClick={() => printExtractDoc(viewingExtract)}>
                  <Printer size={14} /> طباعة المستخلص الهندسي
                </Btn>
                <Btn variant="ghost" onClick={() => openRefund(viewingExtract)}>
                  إشعار دائن
                </Btn>
                <Btn variant="ghost" onClick={() => openEditExtractModal(viewingExtract)} data-extract-view-edit>
                  <Pencil size={14} /> تعديل المستخلص
                </Btn>
              </div>
            </div>
          )
        })()}
      </Modal>

      {/* إشعار دائن على مستخلص */}
      <Modal
        open={!!refundingExtract}
        onClose={() => setRefundExtractId(null)}
        title={refundingExtract ? `إشعار دائن — ${refundingExtract.extractNumber}` : ''}
        subtitle="مستند إشعار دائن: عكس جزء معتمد من المستخلص"
      >
        {refundingExtract && (
          <ProjectExtractCreditBox
            key={refundingExtract.id}
            extract={refundingExtract}
            hasRetentionRelease={retentionReleases.some(row => row.projectId === refundingExtract.projectId)}
            hasDocumentationInvoice={sales.some(row => row.projectId === refundingExtract.projectId && row.projectBilling === 'documentation' && (!Array.isArray(row.extractIds) || row.extractIds.length !== 1 || row.extractIds[0] === refundingExtract.id))}
            currencySymbol={cur.symbol}
            requireCreditNoteEvidence={setup.countryCode === 'SA'}
            fmt={fmt}
            terminalOriginal={(() => { const x = paymentTerminalTransactions.find((row) => row.kind === 'charge' && row.documentType === 'project_extract' && row.documentId === String(refundingExtract.id)); return x ? { transactionId: x.id, terminalName: paymentTerminals.find((t) => t.id === x.terminalId)?.nameAr ?? x.terminalId } : undefined })()}
            onSubmit={(a) => { void (async () => {
              if (extractSubmitPending.current) return
              extractSubmitPending.current = true
              try {
                const original = a.terminalRefund ? paymentTerminalTransactions.find(row => row.id === a.terminalRefund!.originalTransactionId) : undefined
                const treasury = original ? paymentTerminals.find(row => row.id === original.terminalId)?.settlementAccountCode ?? a.treasury : a.treasury
                const { isCurrent, ...input } = a
                const u = await withProjectCreditCommit(refundingExtract.projectId, refundBasis, () => {
                  if (!isCurrent()) throw new Error('تغيرت مسودة الإشعار أو أُغلقت قبل الترحيل — راجعها واطلب الموافقة مجدداً')
                  return refundProjectExtract({ extractId: refundingExtract.id, ...input, treasury })
                })
                setRefundExtractId(null)
                toast.show(`سُجل إشعار دائن على ${u.extractNumber} وتولد القيد العاكس ✅`)
              } catch (err) {
                if (err instanceof ProjectCommitUnconfirmedError) setRefundExtractId(null)
                toast.show((err as Error).message, 'error')
              } finally { extractSubmitPending.current = false }
            })() }}
          />
        )}
        {refundingExtract && (
          <DocOutcome>الأثر: <b>4102 مرتجعات المبيعات</b> مديناً بصافي المرفوض و<b>2102</b> مديناً بحصته الضريبية · <b>الخزينة</b> دائنة عند الرد نقداً أو <b>1104 ذمم العملاء</b> دائنة عند التخفيض من حساب العميل.</DocOutcome>
        )}
      </Modal>
      {creditApproval.dialog}
    </div>
  )
}

