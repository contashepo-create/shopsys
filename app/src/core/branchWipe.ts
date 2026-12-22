/**
 * 1.0.80 — تصفير بيانات فرع (طلب المالك 2026-12-09): حذف كل سجل تشغيلي مختوم بفرع —
 * العملاء/الموردون/الموظفون الخاصون به، المبيعات والمشتريات والسندات والشيكات والعهد،
 * المشاريع وكل ما تحتها، المخزون وحركاته، الأصول والرواتب، **والقيود** — مع الإبقاء على
 * سجل الفرع نفسه (الاسم/العنوان/الهاتف/المدير/المستودع والخزينة كمَعْرِفات) والمستخدمين
 * والإعدادات وشجرة الحسابات وسجل التدقيق. أرصدة الفرع الافتتاحية تُحذف فيبدأ الفرع بلا
 * عمليات وبأرصدة صفر.
 *
 * القواعد:
 * - يُمسح ما يحمل `branchId` صريحًا للفرع فقط، وما بلا ختم لكنه يتبع **مستودع الفرع أو
 *   خزينته** (حركات مخزونه ونقدته). السجلات القديمة بلا ختم ولا رابط (بيانات عامة/تراثية)
 *   لا تُمسح أبدًا — حتى في الفرع الرئيسي — لأن حذفها ليس «تصفير فرع» بل حذف شركة.
 * - سجل عميل/مورد مختوم بالفرع لكن تُستخدمه مستندات في فرع آخر **يُحفظ** (تُمسح مستنداته
 *   في الفرع المُصفَّر فقط) — لا يُقطع سجل يشترك فيه فرع آخر.
 * - الحُرّاس (تُرجعها `computeBranchWipe` كـ`blockers` ولا يطبّق المخزن معها): قيد فيه
 *   تحويل بين فروع (`interBranchTransferId`) لأن نظيره في الفرع الآخر سيُيتم؛ وقيود داخل
 *   سنة مالية مقفلة للفرع (لا يُحذف داخل فترة مغلقة — تُفتح أولًا).
 * - معرّفات ما حُذف لا تُعاد: `idFloors[key] = max(idFloors السابق، أكبر معرّف محذوف + 1)`
 *   ويقرؤها `nextId` في المخزن؛ فلا يصدر قيد أو مستند جديد برقم عتيق.
 *
 * كل الدوال نقية على لقطات عامة (`Record<string, unknown>`) — لا تستورد نوع المخزن (لا
 * اعتماد دائري)، وتُستعمل في المخزن وفي حرّاس المزامنة/الاستعادة (`withoutWipedBranchRows`
 * و`reapplyBranchWipes`) حتى لا يُعيد جهاز آخر أو لقطة أقدم إحياء بيانات فرع مُصفَّر.
 */

export interface BranchWipeRecord {
  id: number
  branchId: number
  branchNameAr: string
  reason: string
  /** طابع ISO (UTC، كختم التدقيق) لوقت التصفير. */
  at: string
  by: string
  /** عدد السجلات المحذوفة في كل المجموعات. */
  totalRows: number
  /** عدد المحذوف لكل مجموعة (المفتاح = اسم المجموعة في المخزن). */
  counts: Record<string, number>
  /** أرضيات المعرّفات الناتجة (أكبر معرّف محذوف + 1 لكل مجموعة مُسحت فيها سجلات). */
  idFloors: Record<string, number>
  /** أرقام القيود المحذوفة (entryNumber) — يبرّر فجوات الترقيم في فحص الثوابت ويوثّق ما حُذف. */
  deletedEntryNumbers?: number[]
  /** معرّف النسخة الاحتياطية التلقائية المأخوذة قبل التنفيذ (صفحة النسخ الاحتياطي) — أو null. */
  preWipeBackupId?: string | null
  /** 1.0.80: استعادة نسخة احتياطية أقدم من التصفير = تراجع صريح؛ يُوسم السجل فلا يُعاد تطبيقه عند المزامنة. */
  rolledBack?: boolean
  rolledBackAt?: string
}

export type WipeSnapshot = Record<string, unknown>

/** مجموعات بنية/هوية/إعدادات لا تُمسح مهما كان ختمها. */
export const BRANCH_WIPE_PROTECTED_KEYS: ReadonlySet<string> = new Set([
  'branches', 'warehouses', 'treasuries', 'appUsers', 'auditLog', 'branchWipeRecords',
  'projectDeletionRecords', 'quotationDeletionRecords', 'surveyDeletionRecords',
  'roleOverrides', 'branchRoleOverrides', 'customRoles', 'branchHrSettings', 'financialEntityProfiles',
  'paymentTerminals', 'paymentTerminalSettlements', 'letters', 'letterTemplates',
])

/** أسماء عربية للمجموعات الأكثر ظهورًا في المعاينة؛ الغائب يُعرض بمفتاحه. */
export const BRANCH_WIPE_KEY_LABELS: Readonly<Record<string, string>> = {
  customers: 'عملاء', suppliers: 'موردون', employees: 'موظفون', items: 'أصناف', categories: 'تصنيفات',
  sales: 'مبيعات', saleReturns: 'مرتجعات مبيعات', purchases: 'مشتريات', purchaseReturns: 'مرتجعات مشتريات', purchaseOrders: 'أوامر شراء',
  deliveryNotes: 'سندات تسليم', vouchers: 'سندات قبض/صرف', cheques: 'شيكات', custodyFiles: 'ملفات عهدة', custodyTxs: 'حركات عهدة',
  projects: 'مشاريع', projectSurveys: 'حصر مشاريع', projectExtracts: 'مستخلصات', projectExtractDrafts: 'مسودات مستخلصات', projectCosts: 'تكاليف مشاريع',
  projectBudgets: 'موازنات مشاريع', changeOrders: 'أوامر تغيير', clientAdvances: 'دفعات مقدمة', clientAdvanceRefunds: 'استرداد دفعات', eclAdjustments: 'تعديلات المخصص الائتماني', badDebtWriteOffs: 'تخفيض ديون معدومة', contractCostAssets: 'تكاليف عقود', onerousEstimates: 'تقديرات عقود ضعيفة', boqItems: 'بنود كميات',
  subContracts: 'عقود باطن', subCertificates: 'شهادات باطن', subPayments: 'مدفوعات باطن', retentionReleases: 'إفراج محتجز', projectFinalSettlements: 'تسويات ختامية', finalExtractReopens: 'إعادة فتح ختامي',
  journal: 'قيود اليومية', stockMoves: 'حركات مخزون', stocktakes: 'جرد', wastages: 'هدر', consumptions: 'استهلاك', transfers: 'تحويلات مخزون',
  quotations: 'عروض أسعار', installments: 'أقساط', installmentPlans: 'خطط أقساط', assets: 'أصول', payrollRuns: 'مسير رواتب', payrollSlips: 'مسيرات رواتب',
  employeeAdvances: 'سلف موظفين', attendanceRecords: 'حضور', leaveRequests: 'إجازات', operatorShifts: 'ورديات', shifts: 'نوبات',
  paymentTerminalTransactions: 'حركات ماكينات الدفع', clientSettlements: 'تسويات عملاء', partyOffsets: 'مقاصات', exchanges: 'صرف عملة', fxConversions: 'تحويل عملة',
  costCenters: 'مراكز تكلفة', costCenterBudgets: 'موازنات مراكز التكلفة', documents: 'مستندات', approvals: 'موافقات', docApprovals: 'موافقات مستندات',
  equipment: 'معدات', rentalContracts: 'عقود إيجار', rentalInvoices: 'فواتير إيجار', vehicles: 'مركبات', trips: 'رحلات', propertySales: 'مبيعات عقارية', leases: 'عقود إيجار عقاري',
}

/** ختم الفرع رقميًا أو كسلسلة رقمية (ماكينات الدفع تختمها كسلسلة)؛ null إن لم يوجد. */
export function stampedBranchId(row: unknown): number | null {
  if (!row || typeof row !== 'object') return null
  const raw = (row as { branchId?: unknown }).branchId
  if (raw == null || raw === '') return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  return Number.isSafeInteger(n) ? n : null
}

function maxId(rows: readonly unknown[]): number {
  let max = 0
  for (const row of rows) {
    const id = (row as { id?: unknown } | null)?.id
    if (typeof id === 'number' && Number.isSafeInteger(id) && id > max) max = id
  }
  return max
}

/** هل السجل من بيانات الفرع (ختم صريح أو تبعية لمستودعه/خزينته)؟ */
export function isBranchWipeRow(row: unknown, branchId: number, branch?: { warehouseId?: number; treasuryCode?: string } | null): boolean {
  if (!row || typeof row !== 'object') return false
  const stamped = stampedBranchId(row)
  if (stamped != null) return stamped === branchId
  if (!branch) return false
  const wh = (row as { warehouseId?: unknown }).warehouseId
  if (wh != null && Number(wh) === branch.warehouseId) return true
  const code = (row as { treasury?: unknown; treasuryCode?: unknown }).treasury ?? (row as { treasuryCode?: unknown }).treasuryCode
  return typeof code === 'string' && code.length > 0 && code === branch.treasuryCode
}

export interface BranchWipePreviewRow { key: string; label: string; count: number }

export interface BranchWipePreview {
  branchId: number
  /** المحذوف لكل مجموعة (بعد استبعاد المشترك) — مرتّبًا تنازليًا؛ الصفرية لا تظهر. */
  rows: BranchWipePreviewRow[]
  totalRows: number
  /** أرصدة افتتاحية محفوظة للفرع ستُحذف (فيبدأ بصفر). */
  openingBalancesPresent: boolean
  /** معرّفات عملاء/موردين مختومين بالفرع لكن لهم مستندات في فرع آخر — تُحفظ ولا تُمسح. */
  keptSharedPartyIds: { customers: number[]; suppliers: number[] }
  /** أسباب المنع — إن وجدت لا يُنفَّذ التصفير. */
  blockers: string[]
}

function isWipeCandidateKey(key: string, value: unknown): value is unknown[] {
  return !BRANCH_WIPE_PROTECTED_KEYS.has(key) && Array.isArray(value) && value.length > 0
}

/**
 * ماذا سيُمسح وماذا سيُحفظ وماذا يمنع — نقية. `keys` أسماء المجموعات المختومة (من المخزن)
 * و`fiscalYears` سنوات الفرع المالية (لحارس الفترة المقفلة) ودالتا الفترات من core/fiscal.
 */
export function computeBranchWipe<FY>(args: {
  snapshot: WipeSnapshot
  branchId: number
  branchNameAr: string
  branch: { id: number; warehouseId: number; treasuryCode: string }
  keys: readonly string[]
  fiscalYears: readonly FY[]
  dateInClosedYear: (day: string, years: readonly FY[]) => { nameAr: string } | null
}): BranchWipePreview {
  const { snapshot, branchId, branch, keys, fiscalYears, dateInClosedYear } = args
  const wipedByKey = new Map<string, unknown[]>()
  for (const key of Object.keys(snapshot)) {
    if (!keys.includes(key)) continue
    const value = snapshot[key]
    if (!isWipeCandidateKey(key, value)) continue
    const rows = value.filter((row) => isBranchWipeRow(row, branchId, branch))
    if (rows.length) wipedByKey.set(key, rows)
  }
  // الأطراف المشتركة: عميل/مورد من بيانات الفرع لكن له مستندات في فرع آخر ⇒ يُحفظ
  const usedElsewhere = { customerId: new Set<number>(), supplierId: new Set<number>() }
  for (const [key, value] of Object.entries(snapshot)) {
    if (!Array.isArray(value) || key === 'customers' || key === 'suppliers') continue
    for (const row of value) {
      if (!row || typeof row !== 'object') continue
      const stamped = stampedBranchId(row)
      if (stamped === branchId) continue
      const ref = row as { customerId?: unknown; supplierId?: unknown }
      if (typeof ref.customerId === 'number') usedElsewhere.customerId.add(ref.customerId)
      if (typeof ref.supplierId === 'number') usedElsewhere.supplierId.add(ref.supplierId)
    }
  }
  const keptSharedPartyIds = { customers: [] as number[], suppliers: [] as number[] }
  for (const partyKey of ['customers', 'suppliers'] as const) {
    const rows = wipedByKey.get(partyKey)
    if (!rows) continue
    const used = partyKey === 'customers' ? usedElsewhere.customerId : usedElsewhere.supplierId
    keptSharedPartyIds[partyKey] = rows.filter((row) => used.has((row as { id: number }).id)).map((row) => (row as { id: number }).id)
    const remaining = rows.filter((row) => !used.has((row as { id: number }).id))
    if (remaining.length) wipedByKey.set(partyKey, remaining)
    else wipedByKey.delete(partyKey)
  }
  const rows: BranchWipePreviewRow[] = [...wipedByKey.entries()]
    .map(([key, list]) => ({ key, label: BRANCH_WIPE_KEY_LABELS[key] ?? key, count: list.length }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
  const blockers: string[] = []
  const journal = wipedByKey.get('journal') ?? []
  const transfer = journal.find((row) => typeof (row as { interBranchTransferId?: unknown }).interBranchTransferId === 'number')
  if (transfer) blockers.push(`القيد #${(transfer as { id: number }).id} تحويل بين فروع مرتبط بهذا الفرع — عالج التحويل ونظيره قبل التصفير`)
  const closed = new Map<string, number>()
  for (const row of journal) {
    const date = String((row as { date?: unknown }).date ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue
    const year = dateInClosedYear(date, fiscalYears)
    if (year) closed.set(year.nameAr, (closed.get(year.nameAr) ?? 0) + 1)
  }
  for (const [nameAr, count] of closed) blockers.push(`${count} قيدًا داخل السنة المالية المقفلة «${nameAr}» — أعد فتح السنة قبل التصفير (لا يُحذف داخل فترة مقفلة)`)
  const opening = (snapshot.branchOpeningBalances as Record<number, unknown> | undefined)?.[branchId]
  return { branchId, rows, totalRows: rows.reduce((a, r) => a + r.count, 0), openingBalancesPresent: opening != null, keptSharedPartyIds, blockers }
}

/**
 * رقعة التصفير: المصفوفات الجديدة لكل مجموعة فيها محذوف، أرضيات المعرّفات، حذف الأرصدة
 * الافتتاحية للفرع، وسجل التصفير. تُطبَّق في حركة واحدة (`set`) — لا تنفّذ شيئًا بنفسها.
 */
export function applyBranchWipe(args: {
  snapshot: WipeSnapshot
  preview: BranchWipePreview
  branchId: number
  branch: { id: number; warehouseId: number; treasuryCode: string }
  keys: readonly string[]
  record: BranchWipeRecord
}): { patch: WipeSnapshot; idFloors: Record<string, number> } {
  const { snapshot, preview, branchId, branch, keys, record } = args
  const patch: WipeSnapshot = {}
  const idFloors: Record<string, number> = { ...((snapshot.idFloors as Record<string, number> | undefined) ?? {}) }
  const touchedFloors: Record<string, number> = {}
  const deletedEntryNumbers: number[] = []
  for (const { key } of preview.rows) {
    const value = snapshot[key]
    if (!Array.isArray(value) || !keys.includes(key)) continue
    const keptIds = key === 'customers' ? preview.keptSharedPartyIds.customers : key === 'suppliers' ? preview.keptSharedPartyIds.suppliers : []
    const removed = value.filter((row) => isBranchWipeRow(row, branchId, branch) && !keptIds.includes((row as { id: number }).id))
    const kept = value.filter((row) => !removed.includes(row))
    if (kept.length !== value.length) {
      patch[key] = kept
      const floor = maxId(removed) + 1
      if (floor > 1 && floor > (idFloors[key] ?? 0)) idFloors[key] = floor
      touchedFloors[key] = idFloors[key] ?? floor
      if (key === 'journal') for (const row of removed as { entryNumber?: number; id: number }[]) deletedEntryNumbers.push(row.entryNumber ?? row.id)
    }
  }
  patch.idFloors = idFloors
  const opening = { ...((snapshot.branchOpeningBalances as Record<number, unknown> | undefined) ?? {}) }
  if (opening[branchId] != null) { delete opening[branchId]; patch.branchOpeningBalances = opening }
  const records = Array.isArray(snapshot.branchWipeRecords) ? (snapshot.branchWipeRecords as BranchWipeRecord[]) : []
  // السجل يحمل أرضيات هذه التصفية وحدها وأرقام القيود المحذوفة (تبقى مع السجل عند كل مزامنة)
  patch.branchWipeRecords = [...records, { ...record, idFloors: touchedFloors, deletedEntryNumbers }]
  return { patch, idFloors }
}

/** فروع لها سجل تصفير **سارٍ** (المراجَع منه rolledBack لا يُحسب). */
export function wipedBranchIds(records: unknown): Set<number> {
  const ids = new Set<number>()
  if (!Array.isArray(records)) return ids
  for (const row of records) {
    if ((row as { rolledBack?: unknown } | null)?.rolledBack === true) continue
    const id = stampedBranchId(row) ?? ((row as { branchId?: unknown } | null)?.branchId != null ? Number((row as { branchId: unknown }).branchId) : NaN)
    if (Number.isSafeInteger(id)) ids.add(id as number)
  }
  return ids
}

/** نسخة من اللقنة بلا صفوف الفروع المُصفَّرة — للحرّاس التي تقارن «ما كان» بـ«ما صار». */
export function withoutWipedBranchRows<T extends WipeSnapshot>(snapshot: T, wiped: ReadonlySet<number>): T {
  if (!wiped.size) return snapshot
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(snapshot)) {
    if (Array.isArray(value) && key !== 'branchWipeRecords') out[key] = value.filter((row) => { const id = stampedBranchId(row); return id == null || !wiped.has(id) })
    else out[key] = value
  }
  return out as T
}

/**
 * إعادة تطبيق سجلات التصفير المحلية على لقطة واردة (مزامنة/سحب): تُسقط صفوف الفروع
 * المُصفَّرة وتُبقي السجلات نفسها حتى لا تعيد لقطة أقدم إحياء ما حُذف بإذن المالك.
 */
export function reapplyBranchWipes<T extends WipeSnapshot>(incoming: T, localRecords: unknown): T {
  const local = (Array.isArray(localRecords) ? localRecords : []) as BranchWipeRecord[]
  if (!local.length) return incoming
  const existing = Array.isArray(incoming.branchWipeRecords) ? (incoming.branchWipeRecords as BranchWipeRecord[]) : []
  const ids = new Set(existing.map((r) => r.id))
  // السجل نفسه يُوسَم «مراجَع» إن راجعه هذا الجهاز — فينتقل الوسم إلى لقطة السحابة ولا يُطبَّق عليها مجددًا
  const mergedRecords = [
    ...existing.map((row) => {
      const mine = local.find((r) => r.id === row.id)
      return mine?.rolledBack && !row.rolledBack ? { ...row, rolledBack: true, rolledBackAt: mine.rolledBackAt ?? row.rolledBackAt } : row
    }),
    ...local.filter((r) => !ids.has(r.id)),
  ]
  const wiped = wipedBranchIds(local)
  const base = wiped.size ? withoutWipedBranchRows(incoming, wiped) : incoming
  // أرضيات المعرّفات: الأعلى يفوز حتى لا يعيد الطرف الآخر ترقيم ما حُذف
  const incomingFloors = (base.idFloors as Record<string, number> | undefined) ?? {}
  const floors = { ...incomingFloors }
  let floorsChanged = false
  for (const r of local) for (const [k, v] of Object.entries(r.idFloors ?? {})) if (v > (floors[k] ?? 0)) { floors[k] = v; floorsChanged = true }
  const recordsChanged = mergedRecords.length !== existing.length || mergedRecords.some((row, i) => row !== existing[i])
  if (base === incoming && !recordsChanged && !floorsChanged) return incoming
  return { ...base, branchWipeRecords: mergedRecords, idFloors: floors }
}
