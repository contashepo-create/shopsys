/**
 * كشوف حساب الأطراف — نواة خالصة (طلب المالك)
 * ─────────────────────────────────────────────
 * كشف عميل: فواتير البيع الآجلة (عليه) − مرتجعات على الحساب (له) −
 *           سندات قبض مربوطة به (له) − شيكات واردة (له، وترتد عليه لو ارتدت)
 * كشف مورد: فواتير الشراء الآجلة (له) − مرتجعات شراء على الحساب (عليه) −
 *           سندات صرف مربوطة به (عليه) − شيكات صادرة (عليه، وتُلغى)
 * كشف موظف: سلف مصروفة (عليه) − استقطاعات المسيرات (له)
 * كل صف بتاريخه ومستنده، والرصيد تراكمي.
 */
import type { Minor } from './money.ts'
import { returnCreditRefundMinor } from './returns.ts'

export interface StatementRow {
  date: string
  docLabel: string // «فاتورة S-0001»، «سند قبض RV-0002»…
  /** قيمة المستند/العملية كما حدثت، حتى تظهر العمليات المسددة بالكامل أيضاً. */
  operationMinor?: Minor
  debitMinor: Minor // عليه (يزيد مديونيته لنا) / للمورد: عليه هو
  creditMinor: Minor // له (يخفضها)
  balanceMinor: Minor // تراكمي بعد الصف
}

const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date)

function runBalance(rows: Omit<StatementRow, 'balanceMinor'>[]): StatementRow[] {
  const sorted = [...rows].sort(byDate)
  let bal = 0
  return sorted.map((r) => {
    bal += r.debitMinor - r.creditMinor
    return { ...r, balanceMinor: bal }
  })
}

/* ─── كشف عميل ─── */

export interface CustomerStatementInput {
  customerId: number
  /** رصيد افتتاحي مثبت بقيد 1104/3101 (اختياري) — يظهر أول الكشف ويدخل الرصيد الجاري */
  openingMinor?: Minor
  sales: { invoiceNumber: string; date: string; customerId: number | null; payment: 'cash' | 'credit'; paidMinor?: number; totals: { totalMinor: Minor }; projectBilling?: 'documentation' | 'extra' }[]
  saleReturns: { returnNumber: string; date: string; saleId: number; refund: 'cash' | 'credit' | 'store_credit' | 'custom'; totals: { totalMinor: Minor }; creditRefundMinor?: Minor; storeCreditRefundMinor?: Minor; projectBilling?: 'documentation' | 'extra' }[]
  /** فواتير البيع كاملة لربط المرتجع بعميله */
  allSales: { id: number; customerId: number | null }[]
  vouchers: { voucherNumber: string; kind: string; date: string; partyKind?: string | null; partyId?: number | null; amountMinor: Minor; reversalEntryId?: number | null }[]
  cheques: ChequeLike[]
  /** صفوف تسويات شاملة (SET-####) — فروق مطابقة موثقة تدخل الرصيد الجاري */
  adjustments?: { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[]
  /**
   * مستندات الوحدات الأخرى المدينة للعميل (إصلاح المالك: «كشف الحساب لا يظهر النقلات»):
   * نقلات آجلة/جزئية، أوامر صيانة على الحساب، عقود إيجار آجلة… تُبنى بـ customerUnitDocs.
   */
  extraDocs?: { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[]
}

/** ما يحتاجه الكشف من الشيك (متوافق مع core/cheques.Cheque) */
export interface ChequeLike {
  chequeNumber: string
  direction: string // incoming | outgoing
  partyId: number | null // null = شيك بلا طرف مسجل
  amountMinor: Minor
  status: string
  createdAt: string
  settledAt?: string | null
}

export function customerStatement(input: CustomerStatementInput): StatementRow[] {
  const rows: Omit<StatementRow, 'balanceMinor'>[] = []
  if (input.openingMinor && input.openingMinor > 0) {
    rows.push({ date: '0000-00-00', docLabel: 'رصيد افتتاحي', operationMinor: input.openingMinor, debitMinor: input.openingMinor, creditMinor: 0 })
  }
  for (const adj of input.adjustments ?? []) {
    rows.push({ date: adj.date, docLabel: adj.docLabel, operationMinor: adj.operationMinor ?? Math.max(adj.debitMinor, adj.creditMinor), debitMinor: adj.debitMinor, creditMinor: adj.creditMinor })
  }
  for (const d of input.extraDocs ?? []) {
    rows.push({ date: d.date, docLabel: d.docLabel, operationMinor: d.operationMinor, debitMinor: d.debitMinor, creditMinor: d.creditMinor })
  }
  for (const s of input.sales) {
    if (s.customerId !== input.customerId) continue
    /* فاتورة توثيق مستخلصات (النموذج أ): الذمة نشأت بالمستخلص نفسه — ظهورها
       هنا يضخّم مديونية العميل في كشفه، فتُستثنى (هي ورقة ضريبية فقط) */
    if (s.projectBilling === 'documentation') continue
    // لا نسقط الفاتورة النقدية أو المسددة بالكامل: كشف الحساب يعرض العملية كلها،
    // ويضع المدفوع في الدائن حتى يبقى الرصيد الجاري هو المتبقي فعلاً.
    const total = Math.max(0, s.totals.totalMinor)
    if (total <= 0) continue
    const paid = Math.min(total, Math.max(0, s.paidMinor ?? (s.payment === 'cash' ? total : 0)))
    const status = paid >= total ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({ date: s.date, docLabel: `فاتورة ${s.invoiceNumber} (${status})`, operationMinor: total, debitMinor: total, creditMinor: paid })
  }
  const saleOwner = new Map(input.allSales.map((s) => [s.id, s.customerId]))
  for (const r of input.saleReturns) {
    if (r.projectBilling === 'documentation') continue
    if (saleOwner.get(r.saleId) !== input.customerId) continue
    // الرد الهجين (R1) وإيداع الرصيد (G2): الجزء المخفِّض للذمم فقط.
    // المرتجع النقدي يظهر كسطر توثيقي حتى لا تختفي العملية، دون تغيير رصيد العميل.
    const total = Math.max(0, r.totals.totalMinor)
    if (total <= 0) continue
    const creditPart = returnCreditRefundMinor(r)
    const mode = creditPart > 0 ? (creditPart < total ? 'هجين' : 'على الحساب') : 'نقدي'
    rows.push({ date: r.date, docLabel: `مرتجع ${r.returnNumber} (${mode})`, operationMinor: total, debitMinor: 0, creditMinor: creditPart })
  }
  for (const v of input.vouchers) {
    if (v.reversalEntryId || v.partyKind !== 'customer' || v.partyId !== input.customerId || v.kind !== 'receipt') continue
    rows.push({ date: v.date, docLabel: `سند قبض ${v.voucherNumber}`, operationMinor: v.amountMinor, debitMinor: 0, creditMinor: v.amountMinor })
  }
  for (const c of input.cheques) {
    if (c.direction !== 'incoming' || c.partyId !== input.customerId) continue
    /* المراجعة الأدق: الورقة «الملغاة» لم تُستلم أصلاً، وchequeSettlesCustomerDues
       تستثنيها من الذمم — فلا يجوز أن تُخفض رصيد العميل هنا وحده (ينفصل الكشف
       عن دفتر التحصيل). الارتداد يُظهر السطرين معاً لأنه سجّل فعلي ثم عكس. */
    /* ملاحظة: المصدر الموحّد لخصم الذمم هو core/chequeDues.ts. */
    if (c.status === 'cancelled') continue
    rows.push({ date: c.createdAt, docLabel: `شيك وارد ${c.chequeNumber}`, operationMinor: c.amountMinor, debitMinor: 0, creditMinor: c.amountMinor })
    if (c.status === 'bounced') {
      rows.push({ date: c.settledAt ?? c.createdAt, docLabel: `ارتداد شيك ${c.chequeNumber} ⚠️`, operationMinor: c.amountMinor, debitMinor: c.amountMinor, creditMinor: 0 })
    }
  }
  return runBalance(rows)
}

/* ─── كشف مورد ─── */

export interface SupplierStatementInput {
  supplierId: number
  /**
   * §91 — فواتير البيع الآجلة للمورد (بيع له على حسابه 2101): كل فاتورة يزيد
   * مديونيته لنا (debit) فيخفض ما علينا له أو يجعله مديناً — تظهر بالكشف كأي مستند.
   */
  sales?: { invoiceNumber: string; date: string; remainderMinor: Minor }[]
  /** رصيد افتتاحي مثبت بقيد 3101/2101 (اختياري) — دائن له علينا */
  openingMinor?: Minor
  // supplierDueMinor = مستحق المورد فقط (بضاعة + مصاريف على حسابه) — المصاريف
  // المدفوعة من خزينتي/عهدتي لا تدخل دينه أبداً (طلب المالك). القديمة: grandTotal
  purchases: { invoiceNumber: string; date: string; supplierId: number; grandTotalMinor: Minor; supplierDueMinor?: Minor; paidMinor: Minor }[]
  purchaseReturns: { returnNumber: string; date: string; purchaseId: number; refund: 'cash' | 'debt'; totalMinor: Minor; inputVatShareMinor?: Minor; supplierValueMinor?: Minor }[]
  allPurchases: { id: number; supplierId: number }[]
  vouchers: { voucherNumber: string; kind: string; date: string; partyKind?: string | null; partyId?: number | null; amountMinor: Minor; reversalEntryId?: number | null }[]
  cheques: ChequeLike[]
  /** صفوف تسويات شاملة (SET-####) — فروق مطابقة موثقة تدخل الرصيد الجاري */
  adjustments?: { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[]
  /**
   * مستندات الوحدات الأخرى المدينة للعميل (إصلاح المالك: «كشف الحساب لا يظهر النقلات»):
   * نقلات آجلة/جزئية، أوامر صيانة على الحساب، عقود إيجار آجلة… تُبنى بـ customerUnitDocs.
   */
  extraDocs?: { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[]
}

export function supplierStatement(input: SupplierStatementInput): StatementRow[] {
  // هنا «دائن» يعني له علينا — نعرضه creditMinor والرصيد الموجب = مستحق له
  const rows: Omit<StatementRow, 'balanceMinor'>[] = []
  if (input.openingMinor && input.openingMinor > 0) {
    rows.push({ date: '0000-00-00', docLabel: 'رصيد افتتاحي', operationMinor: input.openingMinor, debitMinor: 0, creditMinor: input.openingMinor })
  }
  for (const adj of input.adjustments ?? []) {
    rows.push({ date: adj.date, docLabel: adj.docLabel, operationMinor: adj.operationMinor ?? Math.max(adj.debitMinor, adj.creditMinor), debitMinor: adj.debitMinor, creditMinor: adj.creditMinor })
  }
  for (const d of input.extraDocs ?? []) {
    rows.push({ date: d.date, docLabel: d.docLabel, operationMinor: d.operationMinor, debitMinor: d.debitMinor, creditMinor: d.creditMinor })
  }
  // §91: فواتير البيع الآجلة له — مديونية على حسابه تخفض ديننا له
  for (const sale of input.sales ?? []) {
    if (sale.remainderMinor <= 0) continue
    rows.push({ date: sale.date.slice(0, 10), docLabel: `فاتورة بيع ${sale.invoiceNumber}`, operationMinor: sale.remainderMinor, debitMinor: sale.remainderMinor, creditMinor: 0 })
  }
  for (const p of input.purchases) {
    if (p.supplierId !== input.supplierId) continue
    // إظهار فاتورة الشراء حتى لو سُددت بالكامل؛ الدائن قيمة الاستحقاق
    // والمدين ما سُدد فعلاً، فيبقى الرصيد الجاري هو المتبقي للمورد.
    const supplierDue = Math.max(0, p.supplierDueMinor ?? p.grandTotalMinor)
    if (supplierDue <= 0) continue
    const paid = Math.min(supplierDue, Math.max(0, p.paidMinor))
    const status = paid >= supplierDue ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({ date: p.date, docLabel: `فاتورة شراء ${p.invoiceNumber} (${status})`, operationMinor: supplierDue, debitMinor: paid, creditMinor: supplierDue })
  }
  const purchaseOwner = new Map(input.allPurchases.map((p) => [p.id, p.supplierId]))
  for (const r of input.purchaseReturns) {
    if (purchaseOwner.get(r.purchaseId) !== input.supplierId) continue
    // إظهار المرتجع النقدي أيضاً؛ تخفيض الذمة يحدث فقط في مرتجع «على الحساب».
    const total = Math.max(0, (r.supplierValueMinor ?? r.totalMinor) + (r.inputVatShareMinor ?? 0))
    if (total <= 0) continue
    const debitPart = r.refund === 'debt' ? total : 0
    const mode = debitPart > 0 ? 'على الحساب' : 'نقدي'
    rows.push({ date: r.date, docLabel: `مرتجع شراء ${r.returnNumber} (${mode})`, operationMinor: total, debitMinor: debitPart, creditMinor: 0 })
  }
  for (const v of input.vouchers) {
    if (v.reversalEntryId || v.partyKind !== 'supplier' || v.partyId !== input.supplierId || v.kind !== 'payment') continue
    rows.push({ date: v.date, docLabel: `سند صرف ${v.voucherNumber}`, operationMinor: v.amountMinor, debitMinor: v.amountMinor, creditMinor: 0 })
  }
  for (const c of input.cheques) {
    if (c.direction !== 'outgoing' || c.partyId !== input.supplierId) continue
    rows.push({ date: c.createdAt, docLabel: `شيك صادر ${c.chequeNumber}`, operationMinor: c.amountMinor, debitMinor: c.amountMinor, creditMinor: 0 })
    if (c.status === 'cancelled') {
      rows.push({ date: c.settledAt ?? c.createdAt, docLabel: `إلغاء شيك ${c.chequeNumber}`, operationMinor: c.amountMinor, debitMinor: 0, creditMinor: c.amountMinor })
    }
  }
  // رصيد المورد: دائن له علينا ⇒ نحسبه credit − debit ليكون الموجب «مستحق له»
  const sorted = [...rows].sort(byDate)
  let bal = 0
  return sorted.map((r) => {
    bal += r.creditMinor - r.debitMinor
    return { ...r, balanceMinor: bal }
  })
}

/* ─── كشف موظف (سلف واستقطاعات) ─── */

export interface EmployeeStatementInput {
  employeeId: number
  /**
   * §91 — فواتير البيع الآجلة للموظف (على جاريه 1107): تزيد مديونيته وتُسترد
   * من مسير رواتبه كسائر السلف.
   */
  salesReceivable?: { invoiceNumber: string; date: string; amountMinor: Minor }[]
  advances: { advanceNumber: string; date: string; employeeId: number; amountMinor: Minor }[]
  payrollRuns: { runNumber: string; date: string; lines: { employeeId: number; baseMinor: Minor; allowancesMinor: Minor; overtimeMinor: Minor; advancesMinor: Minor; deductionsMinor: Minor; grossMinor: Minor; netMinor: Minor }[] }[]
  /** سداد نقدي لسلفة خارج المسير (إصلاح الترابط: كان يُسجَّل قيداً ولا يظهر بالكشف) */
  advanceRepayments?: { repayNumber: string; date: string; employeeId: number; amountMinor: Minor }[]
  /** عمولات الموظف المستحقة/المصروفة، وهي عمليات على حساب الموظف وليست سندات قبض/صرف عادية. */
  commissions?: { code: string; date: string; employeeId: number; amountMinor: Minor; status: 'accrued' | 'paid' | 'cancelled'; description: string }[]
  /** حركات العهدة: تمويلها يزيد ما على الموظف ومصروفاتها/مرتجعاتها تخفضه. */
  custodyTransactions?: { date: string; employeeId: number; type: 'fund' | 'expense' | 'invoice' | 'return' | 'shortage'; amountMinor: Minor; description: string }[]
  /**
   * جزاءات/خصومات مسجلة (مراجعة الموظفين — طلب المالك: «يجب أن يكون هناك قسم خصومات»):
   * ليست حركة نقدية ولا ديناً على 1107، لكنها التزام موثق يظهر بالكشف.
   */
  deductions?: { dedNumber: string; date: string; employeeId: number; amountMinor: Minor; recoveredMinor: number; waivedMinor?: number; reason: string }[]
}

export function employeeStatement(input: EmployeeStatementInput): StatementRow[] {
  const rows: Omit<StatementRow, 'balanceMinor'>[] = []
  // §91: فواتير البيع الآجلة للموظف — على جاريه وتُسترد من المسير
  for (const sale of input.salesReceivable ?? []) {
    if (sale.amountMinor <= 0) continue
    rows.push({ date: sale.date.slice(0, 10), docLabel: `فاتورة بيع ${sale.invoiceNumber}`, operationMinor: sale.amountMinor, debitMinor: sale.amountMinor, creditMinor: 0 })
  }
  for (const a of input.advances) {
    if (a.employeeId !== input.employeeId) continue
    rows.push({ date: a.date, docLabel: `سلفة ${a.advanceNumber}`, operationMinor: a.amountMinor, debitMinor: a.amountMinor, creditMinor: 0 })
  }
  for (const run of input.payrollRuns) {
    const line = run.lines.find((l) => l.employeeId === input.employeeId)
    if (!line) continue
    // يظهر كل مسير للموظف، حتى لو لم يتضمن استقطاع سلفة؛ تفاصيل الراتب في البيان.
    // (مراجعة §76: كان البيان يكرر الإجمالي والصافي خامَّين بالوحدة الصغرى
    //  — «300000» بدل 3,000.00 — وهما موجودان منسقين في عمودَي العملية أصلاً)
    const payrollEffect = line.advancesMinor > 0 ? line.advancesMinor : 0
    rows.push({ date: run.date, docLabel: `مسير ${run.runNumber}`, operationMinor: line.grossMinor, debitMinor: 0, creditMinor: payrollEffect })
  }
  for (const rp of input.advanceRepayments ?? []) {
    if (rp.employeeId !== input.employeeId) continue
    rows.push({ date: rp.date, docLabel: `سداد نقدي ${rp.repayNumber}`, operationMinor: rp.amountMinor, debitMinor: 0, creditMinor: rp.amountMinor })
  }
  for (const commission of input.commissions ?? []) {
    if (commission.employeeId !== input.employeeId) continue
    const amount = Math.max(0, commission.amountMinor)
    if (amount <= 0) continue
    if (commission.status === 'accrued') rows.push({ date: commission.date, docLabel: `عمولة ${commission.code} — ${commission.description} (مستحقة)`, operationMinor: amount, debitMinor: 0, creditMinor: amount })
    else if (commission.status === 'paid') rows.push({ date: commission.date, docLabel: `عمولة ${commission.code} — ${commission.description} (مصروفة)`, operationMinor: amount, debitMinor: amount, creditMinor: amount })
    else rows.push({ date: commission.date, docLabel: `عمولة ${commission.code} — ${commission.description} (ملغاة)`, operationMinor: amount, debitMinor: 0, creditMinor: 0 })
  }
  for (const tx of input.custodyTransactions ?? []) {
    if (tx.employeeId !== input.employeeId || tx.amountMinor <= 0) continue
    const isDebit = tx.type === 'fund' || tx.type === 'shortage'
    rows.push({ date: tx.date, docLabel: `${tx.description || 'حركة عهدة'} (${tx.type})`, operationMinor: tx.amountMinor, debitMinor: isDebit ? tx.amountMinor : 0, creditMinor: isDebit ? 0 : tx.amountMinor })
  }
  // الجزاءات: صفوف توثيقية بمبلغ صفري — تُعلم القارئ دون أن تلوث رصيد السلف النقدي.
  for (const d of input.deductions ?? []) {
    if (d.employeeId !== input.employeeId) continue
    const status = (d.waivedMinor ?? 0) > 0 ? 'معفو عنه' : d.recoveredMinor >= d.amountMinor ? 'خُصم بالكامل' : d.recoveredMinor > 0 ? 'خُصم جزئياً' : 'قائم'
    rows.push({ date: d.date.slice(0, 10), docLabel: `جزاء ${d.dedNumber} (${d.reason}) — ${status}`, operationMinor: d.amountMinor, debitMinor: 0, creditMinor: 0 })
  }
  return runBalance(rows)
}

/** رصيد نهائي مختصر */
export function statementBalance(rows: StatementRow[]): Minor {
  return rows.length ? rows[rows.length - 1].balanceMinor : 0
}

/**
 * مستندات الوحدات غير الكاشير المدينة لعميل (إصلاح المالك):
 * الجزء غير المحصَّل فقط من كل مستند يدخل ذمة العميل —
 * نقلات (grand − paid)، صيانة مسلَّمة (creditMinor)، عقود إيجار (collectCreditMinor).
 */
export function customerUnitDocs(args: {
  customerId: number
  trips?: readonly { tripNumber: string; date: string; customerId: number | null; payment: string; paidMinor?: number; totals: { grandMinor: Minor }; refunds?: readonly { date: string; amountMinor: Minor; mode: string }[] }[]
  tickets?: readonly { ticketNumber: string; customerId: number | null; deliveredAt: string | null; totals: { grandMinor: Minor; paidMinor: Minor; creditMinor: Minor } | null; refunds?: readonly { date: string; amountMinor: Minor; mode: string }[] }[]
  rentals?: readonly { contractNumber: string; date: string; closedAt?: string | null; customerId: number | null; billingMode?: string; payment?: string; vatPercent?: number; extraMinor?: number; totals: { grandMinor: Minor; collectCreditMinor: Minor }; refunds?: readonly { date: string; amountMinor: Minor; mode: string }[] }[]
  rentalInvoices?: readonly { invoiceNumber: string; periodLabel: string; date: string; customerId?: number | null; payment: string; totalMinor: Minor; paidNowMinor: Minor }[]
  customerEquipmentCosts?: readonly { date: string; description: string; customerId?: number | null; amountMinor: Minor; vatMinor?: Minor }[]
  customerTripExpenses?: readonly { expenseNumber?: string; tripNumber: string; nameAr: string; date: string; customerId?: number | null; amountMinor: Minor }[]
  /** زيارات العيادة الآجلة لمريض مرتبط بهذا العميل (ترقية العيادة) + تحصيلاته */
  clinicVisits?: readonly { visitNumber: string; date: string; patientId: number; totals: { totalMinor: Minor; paidMinor: Minor; dueMinor: Minor }; refunds?: readonly { date: string; amountMinor: Minor; customerCreditMinor?: Minor; mode: string }[] }[]
  clinicCollections?: readonly { date: string; patientId: number; amountMinor: Minor; viaVoucherId?: number | null }[]
  /** معرفات المرضى المرتبطين بهذا العميل */
  linkedPatientIds?: readonly number[]
  /** طلبات معمل آجلة لمرضى معمل مرتبطين بهذا العميل (إصلاح الترابط الشامل) */
  labOrders?: readonly { orderNumber: string; date: string; patientId: number; payment: string; paidMinor?: number; totals: { totalMinor: Minor }; refunds?: readonly { date: string; amountMinor: Minor; customerCreditMinor?: Minor; mode: string }[] }[]
  linkedLabPatientIds?: readonly number[]
  /** خدمات محافظ بجزء آجل على العميل */
  walletOps?: readonly { opNumber: string; date: string; customerId: number | null; status: string; chargeMinor: Minor; paidMinor: Minor; totals: { remainingMinor: Minor } }[]
  /** مستخلصات مقاولات آجلة لمشروعات مربوطة بالعميل + دفعات مقدمة وتحصيلات المشروع */
  projectExtracts?: readonly { extractNumber: string; date: string; projectId: number; payment: string; totals: { dueMinor: Minor }; advanceRecoveryMinor?: Minor; refunds?: readonly { date: string; amountMinor: Minor; mode: string; restoredAdvanceMinor?: Minor }[] }[]
  linkedProjectIds?: readonly number[]
  /**
   * خطط أقساط العميل — قيودها (هامش تمويل مدين، مقدم وسدادات دائنة) لا سندات لها
   * فكانت غائبة تماماً عن الكشف (إصلاح الترابط الشامل)
   */
  installmentPlans?: readonly {
    planNumber: string; customerId: number; createdAt: string
    interestMinor?: number; downPaymentMinor: number
    items: readonly { seq: number; dueDate: string; paidMinor: Minor; paidAt: string | null }[]
  }[]
  /** G3: مرتجعات خدمة مغسلة أودعت في حساب العميل (customer_credit) — تخفض ذمته */
  laundryOrders?: readonly { orderNumber: string; customerId: number | null; receivedAt: string; status?: string; grandMinor?: Minor; prepaidMinor?: Minor; refunds?: readonly { date: string; amountMinor: Minor; mode: string }[] }[]
  /** سيارات معرض بيعت آجلاً أو بمقدم لمشترٍ مربوط بهذا العميل */
  cars?: readonly { make: string; model: string; year: number; plateOrVin: string; buyerCustomerId?: number | null; salePayment?: string; salePaidMinor?: number; saleTotalMinor?: number | null; soldAt: string | null }[]
  /** سيارات أمانة بيعت آجلاً لمشترٍ مربوط بهذا العميل */
  consignmentCars?: readonly { make: string; model: string; plateOrVin: string; buyerCustomerId?: number | null; salePayment?: string; salePriceMinor: number | null; soldAt: string | null }[]
  /** مستندات بيع وحدات عقارية بجزء آجل على هذا العميل (سطر لكل وحدة داخل المستند) */
  propertySales?: readonly { saleNumber: string; date: string; buyerCustomerId: number | null; totalMinor: Minor; paidMinor: Minor; dueMinor: Minor; lines: readonly { code: string }[] }[]
}): { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[] {
  const rows: { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[] = []
  for (const c of args.cars ?? []) {
    if (c.buyerCustomerId !== args.customerId || c.salePayment === 'cash' || !c.soldAt) continue
    const total = c.saleTotalMinor ?? 0
    if (total <= 0) continue
    const paid = Math.min(total, Math.max(0, c.salePaidMinor ?? 0))
    const status = paid > 0 ? 'مقدم/آجل' : 'آجل'
    rows.push({ docLabel: `بيع سيارة ${c.make} ${c.model} ${c.year} (${c.plateOrVin}) ${status}`, date: c.soldAt, operationMinor: total, debitMinor: total, creditMinor: paid })
  }
  for (const sale of args.propertySales ?? []) {
    if (sale.buyerCustomerId !== args.customerId || sale.dueMinor <= 0) continue
    const unitsLabel = sale.lines.length > 1 ? `${sale.lines.length} وحدات` : `الوحدة ${sale.lines[0]?.code ?? ''}`
    rows.push({
      docLabel: `بيع عقاري ${sale.saleNumber} (${unitsLabel})${sale.paidMinor > 0 ? ' — مقدم وباقٍ آجل' : ' آجل'}`,
      date: sale.date, operationMinor: sale.totalMinor, debitMinor: sale.totalMinor, creditMinor: sale.paidMinor,
    })
  }
  for (const c of args.consignmentCars ?? []) {
    if (c.buyerCustomerId !== args.customerId || c.salePayment !== 'credit' || !c.soldAt) continue
    if ((c.salePriceMinor ?? 0) > 0) rows.push({ docLabel: `بيع أمانة ${c.make} ${c.model} (${c.plateOrVin}) آجل`, date: c.soldAt, operationMinor: c.salePriceMinor ?? 0, debitMinor: c.salePriceMinor ?? 0, creditMinor: 0 })
  }
  for (const o of args.laundryOrders ?? []) {
    if (o.customerId !== args.customerId) continue
    // AUDIT-015: أمر الغسيل يُحصَّل بالكامل عند التسليم (العربون + الباقي نقداً) — لا يصير ذمة أبداً.
    // كان الكشف يخصم العربون فقط فيظهر باقٍ وهمي على عميل لا يدين بشيء (وينفصل الكشف عن الحساب 1104).
    // فالأمر المسلَّم يظهر مستنداً بصافٍ صفر (مدين بالخدمة ودائن بما حُصِّل)، وغير المسلَّم لا يظهر
    // لأن إيراده لم يُعترف بعد وعربونه التزام في 2109 لا ذمة على العميل.
    const laundryTotal = o.grandMinor ?? 0
    if (laundryTotal > 0 && o.status === 'delivered') {
      rows.push({ docLabel: `خدمة مغسلة ${o.orderNumber} (محصَّلة بالكامل)`, date: o.receivedAt, operationMinor: laundryTotal, debitMinor: laundryTotal, creditMinor: laundryTotal })
    }
    for (const r of o.refunds ?? []) {
      if (r.mode === 'customer_credit') rows.push({ docLabel: `مرتجع خدمة ${o.orderNumber} (إيداع في الحساب)`, date: r.date, operationMinor: r.amountMinor, debitMinor: 0, creditMinor: r.amountMinor })
    }
  }
  const patientSet = new Set(args.linkedPatientIds ?? [])
  for (const v of args.clinicVisits ?? []) {
    if (!patientSet.has(v.patientId) || v.totals.totalMinor <= 0) continue
    // حصة التأمين ليست ديناً على العميل؛ dueMinor هو دين المريض الفعلي.
    const paid = Math.min(v.totals.totalMinor, Math.max(0, v.totals.totalMinor - v.totals.dueMinor))
    const status = v.totals.dueMinor === 0 && v.totals.paidMinor < v.totals.totalMinor ? 'مسدد/تغطية' : paid >= v.totals.totalMinor ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({ docLabel: `زيارة عيادة ${v.visitNumber} (${status})`, date: v.date, operationMinor: v.totals.totalMinor, debitMinor: v.totals.totalMinor, creditMinor: paid })
    for (const r of v.refunds ?? []) if (r.mode === 'customer_credit') rows.push({ docLabel: `مرتجع زيارة ${v.visitNumber} (على الحساب)`, date: r.date, operationMinor: r.amountMinor, debitMinor: 0, creditMinor: r.customerCreditMinor ?? r.amountMinor })
  }
  for (const c of args.clinicCollections ?? []) {
    if (!patientSet.has(c.patientId)) continue
    // التحصيل عبر سند قبض يظهر في الكشف بالسند نفسه — لا يُكرَّر هنا (منع الازدواج)
    if (c.viaVoucherId) continue
    rows.push({ docLabel: 'تحصيل من المريض', date: c.date, operationMinor: c.amountMinor, debitMinor: 0, creditMinor: c.amountMinor })
  }
  const labSet = new Set(args.linkedLabPatientIds ?? [])
  for (const o of args.labOrders ?? []) {
    if (!labSet.has(o.patientId) || o.totals.totalMinor <= 0) continue
    const paid = o.paidMinor ?? (o.payment === 'cash' ? o.totals.totalMinor : 0)
    const status = paid >= o.totals.totalMinor ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({ docLabel: `طلب معمل ${o.orderNumber} (${status})`, date: o.date, operationMinor: o.totals.totalMinor, debitMinor: o.totals.totalMinor, creditMinor: paid })
    for (const r of o.refunds ?? []) {
      if (r.mode === 'customer_credit') rows.push({ docLabel: `مرتجع تحاليل ${o.orderNumber} (على الحساب)`, date: r.date, operationMinor: r.amountMinor, debitMinor: 0, creditMinor: r.customerCreditMinor ?? r.amountMinor })
    }
  }
  for (const w of args.walletOps ?? []) {
    if (w.customerId !== args.customerId || w.status === 'returned' || w.chargeMinor <= 0) continue
    const paid = Math.min(w.chargeMinor, Math.max(0, w.paidMinor))
    const status = paid >= w.chargeMinor ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({ docLabel: `خدمة محفظة ${w.opNumber} (${status})`, date: w.date, operationMinor: w.chargeMinor, debitMinor: w.chargeMinor, creditMinor: paid })
  }
  const projSet = new Set(args.linkedProjectIds ?? [])
  for (const ex of args.projectExtracts ?? []) {
    if (!projSet.has(ex.projectId) || ex.totals.dueMinor <= 0) continue
    // ذمة المستخلص = المستحق − ما استُرد من الدفعة المقدمة.
    const recovery = Math.min(ex.totals.dueMinor, Math.max(0, ex.advanceRecoveryMinor ?? 0))
    const exNet = ex.totals.dueMinor - recovery
    const cashPaid = ex.payment === 'cash' ? exNet : 0
    const status = cashPaid >= exNet ? 'نقدي/مسدد' : recovery > 0 ? 'مقدم/آجل' : 'آجل'
    /* المدين بالمستحق الكامل (لا الصافي): القيد يدين 1104 بالصافي ويطفئ 2109
       بالاسترداد، فلو حُمّل الصافي هنا وظهر الاسترداد دائناً لَخُصم مرتين
       (مراجعة نواة المحاسبة §74: الكشف انفصل عن الدفتر بمقدار الاسترداد) */
    rows.push({ docLabel: `مستخلص ${ex.extractNumber} (${status})`, date: ex.date, operationMinor: ex.totals.dueMinor, debitMinor: ex.totals.dueMinor, creditMinor: recovery + cashPaid })
    for (const r of ex.refunds ?? []) {
      // 1.0.82 (د2): الجزء المعاد إلى المقدمة لا يخفّض ذمة العميل — رصيد الكشف يطابق قيد 1104
      const clientCredit = r.amountMinor - (r.restoredAdvanceMinor ?? 0)
      if (r.mode === 'customer_credit' && clientCredit > 0) rows.push({ docLabel: `إشعار دائن مستخلص ${ex.extractNumber}`, date: r.date, operationMinor: r.amountMinor, debitMinor: 0, creditMinor: clientCredit })
    }
  }
  for (const pl of args.installmentPlans ?? []) {
    if (pl.customerId !== args.customerId) continue
    const created = pl.createdAt.slice(0, 10)
    if ((pl.interestMinor ?? 0) > 0) rows.push({ docLabel: `هامش تقسيط ${pl.planNumber}`, date: created, operationMinor: pl.interestMinor ?? 0, debitMinor: pl.interestMinor ?? 0, creditMinor: 0 })
    if (pl.downPaymentMinor > 0) rows.push({ docLabel: `مقدم خطة ${pl.planNumber}`, date: created, operationMinor: pl.downPaymentMinor, debitMinor: 0, creditMinor: pl.downPaymentMinor })
    for (const it of pl.items) {
      if (it.paidMinor > 0) rows.push({ docLabel: `سداد قسط ${pl.planNumber}/${it.seq}`, date: (it.paidAt ?? it.dueDate).slice(0, 10), operationMinor: it.paidMinor, debitMinor: 0, creditMinor: it.paidMinor })
    }
  }
  for (const t of args.trips ?? []) {
    if (t.customerId !== args.customerId || t.totals.grandMinor <= 0) continue
    const paid = Math.min(t.totals.grandMinor, Math.max(0, t.paidMinor ?? (t.payment === 'cash' ? t.totals.grandMinor : 0)))
    const status = paid >= t.totals.grandMinor ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({ docLabel: `نقلة ${t.tripNumber} (${status})`, date: t.date, operationMinor: t.totals.grandMinor, debitMinor: t.totals.grandMinor, creditMinor: paid })
    for (const r of t.refunds ?? []) {
      if (r.mode === 'customer_credit') rows.push({ docLabel: `مرتجع نقلة ${t.tripNumber} (على الحساب)`, date: r.date, operationMinor: r.amountMinor, debitMinor: 0, creditMinor: r.amountMinor })
    }
  }
  for (const tk of args.tickets ?? []) {
    if (tk.customerId !== args.customerId || !tk.deliveredAt || !tk.totals || tk.totals.grandMinor <= 0) continue
    const paid = Math.min(tk.totals.grandMinor, Math.max(0, tk.totals.paidMinor))
    const status = paid >= tk.totals.grandMinor ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({ docLabel: `صيانة ${tk.ticketNumber} (${status})`, date: tk.deliveredAt, operationMinor: tk.totals.grandMinor, debitMinor: tk.totals.grandMinor, creditMinor: paid })
    for (const r of tk.refunds ?? []) {
      if (r.mode === 'customer_credit') rows.push({ docLabel: `مرتجع صيانة ${tk.ticketNumber} (على الحساب)`, date: r.date, operationMinor: r.amountMinor, debitMinor: 0, creditMinor: r.amountMinor })
    }
  }
  for (const rc of args.rentals ?? []) {
    if (rc.customerId !== args.customerId) continue
    if (rc.billingMode !== 'reference' && rc.totals.grandMinor > 0) {
      const paid = Math.max(0, rc.totals.grandMinor - rc.totals.collectCreditMinor)
      const status = paid >= rc.totals.grandMinor ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
      rows.push({ docLabel: `إيجار ${rc.contractNumber} (${status})`, date: rc.date, operationMinor: rc.totals.grandMinor, debitMinor: rc.totals.grandMinor, creditMinor: paid })
    }
    if ((rc.extraMinor ?? 0) > 0) {
      const extraVat = Math.round(((rc.extraMinor ?? 0) * (rc.vatPercent ?? 0)) / 100)
      const extraGross = (rc.extraMinor ?? 0) + extraVat
      const extraPaid = rc.payment === 'cash' ? extraGross : 0
      const extraStatus = extraPaid >= extraGross ? 'نقدي/مسدد' : 'آجل'
      rows.push({
        docLabel: `تجاوز استخدام إيجار ${rc.contractNumber} (${extraStatus})`,
        date: (rc.closedAt ?? rc.date).slice(0, 10),
        operationMinor: extraGross,
        debitMinor: extraGross,
        creditMinor: extraPaid,
      })
    }
    for (const r of rc.refunds ?? []) {
      if (r.mode === 'customer_credit') rows.push({ docLabel: `مرتجع إيجار ${rc.contractNumber} (على الحساب)`, date: r.date, operationMinor: r.amountMinor, debitMinor: 0, creditMinor: r.amountMinor })
    }
  }
  for (const inv of args.rentalInvoices ?? []) {
    if (inv.customerId !== args.customerId || inv.totalMinor <= 0) continue
    const paid = inv.payment === 'cash' ? inv.totalMinor : Math.min(inv.totalMinor, Math.max(0, inv.paidNowMinor ?? 0))
    const status = paid >= inv.totalMinor ? 'نقدي/مسدد' : paid > 0 ? 'جزئي' : 'آجل'
    rows.push({
      docLabel: `فاتورة إيجار ${inv.invoiceNumber} — ${inv.periodLabel} (${status})`,
      date: inv.date,
      operationMinor: inv.totalMinor,
      debitMinor: inv.totalMinor,
      creditMinor: paid,
    })
  }
  for (const cost of args.customerEquipmentCosts ?? []) {
    if (cost.customerId !== args.customerId) continue
    const gross = cost.amountMinor + (cost.vatMinor ?? 0)
    if (gross <= 0) continue
    rows.push({
      docLabel: `مصروف معدة على المستأجر — ${cost.description}`,
      date: cost.date,
      operationMinor: gross,
      debitMinor: gross,
      creditMinor: 0,
    })
  }
  for (const exp of args.customerTripExpenses ?? []) {
    if (exp.customerId !== args.customerId || exp.amountMinor <= 0) continue
    rows.push({
      docLabel: `مصروف نقلة ${exp.tripNumber} على العميل — ${exp.nameAr}`,
      date: exp.date,
      operationMinor: exp.amountMinor,
      debitMinor: exp.amountMinor,
      creditMinor: 0,
    })
  }
  return rows
}

/* ─── أعمار الديون (A/R & A/P Aging) — المقارنة العالمية ───
 * QuickBooks/Xero/Odoo كلها تقدم Aging بشرائح 30/60/90 — كان غائباً تماماً.
 * النهج المحاسبي المعتمد: تخصيص المدفوعات على أقدم المديونيات أولاً (FIFO)
 * ثم توزيع المتبقي غير المسدد على شرائح عمرية بحسب تاريخ مستند المديونية.
 */

export interface AgingBuckets {
  currentMinor: Minor // 0–30 يوماً
  d31_60Minor: Minor
  d61_90Minor: Minor
  over90Minor: Minor
  totalMinor: Minor
}

/**
 * توزيع رصيد كشف حساب على شرائح عمرية.
 * يعمل على صفوف الكشف نفسها (مصدر الحقيقة الوحيد) فلا يتناقض مع الرصيد أبداً:
 * المدينات (debit) ديون بتاريخها، الدائنات (credit) سداد يُخصص FIFO على الأقدم.
 * asOf بصيغة YYYY-MM-DD. يصلح للعملاء، وللموردين تُقلب الأعمدة قبل النداء.
 */
export function agingFromStatement(rows: readonly StatementRow[], asOf: string): AgingBuckets {
  // ديون قائمة: نضيف مدين الصف أولاً ثم نستهلك دائن الصف نفسه عليه،
  // حتى لا تُنسب دفعة فاتورة نقدية إلى فاتورة أقدم عند حساب الأعمار.
  const debts: { date: string; remaining: number }[] = []
  let creditPool = 0
  const consumeCredits = () => {
    for (const d of debts) {
      if (creditPool <= 0) break
      if (d.remaining <= 0) continue
      const eat = Math.min(d.remaining, creditPool)
      d.remaining -= eat
      creditPool -= eat
    }
  }
  for (const r of rows) {
    if (r.debitMinor > 0) debts.push({ date: r.date, remaining: r.debitMinor })
    if (r.creditMinor > 0) creditPool += r.creditMinor
    consumeCredits()
  }
  const buckets: AgingBuckets = { currentMinor: 0, d31_60Minor: 0, d61_90Minor: 0, over90Minor: 0, totalMinor: 0 }
  const asOfMs = Date.parse(asOf)
  for (const d of debts) {
    if (d.remaining <= 0) continue
    // الرصيد الافتتاحي (0000-00-00) أقدم من كل شيء ⇒ +90 تلقائياً
    const ageDays = d.date === '0000-00-00' ? 999 : Math.max(0, Math.floor((asOfMs - Date.parse(d.date.slice(0, 10))) / 86400000))
    if (ageDays <= 30) buckets.currentMinor += d.remaining
    else if (ageDays <= 60) buckets.d31_60Minor += d.remaining
    else if (ageDays <= 90) buckets.d61_90Minor += d.remaining
    else buckets.over90Minor += d.remaining
    buckets.totalMinor += d.remaining
  }
  return buckets
}

/** كشف المورد معكوس الاتجاه (الدائن دين علينا) — نقلبه لنمرره لنفس محرك الأعمار */
export function supplierRowsForAging(rows: readonly StatementRow[]): StatementRow[] {
  return rows.map((r) => ({ ...r, debitMinor: r.creditMinor, creditMinor: r.debitMinor }))
}

/**
 * مستندات الوحدات المدينة لمورد (الوجه المقابل لـ customerUnitDocs) — طلب المالك:
 * «أريد أن أحمّل تجهيز السيارة على ورشة أو مصنع كحساب آجل».
 *  • فاتورة شراء سيارات كاملة بجزء آجل → دائن للمورد بالمتبقي.
 *  • شراء سيارة منفردة (بلا فاتورة) بجزء آجل → دائن بالمتبقي.
 *  • تكلفة تجهيز آجلة على ورشة/مصنع مسجل كمورد → دائن بالمتبقي.
 * القاعدة الثابتة: لا يظهر إلا الجزء غير المسدَّد، ولا يُحتسب مستند مرتين
 * (سيارة داخل فاتورة تُترك للفاتورة).
 */
export function supplierUnitDocs(args: {
  supplierId: number
  /** سيارات المعرض؛ تُقرأ منها المشتريات الآجلة غير المرتبطة بفاتورة */
  cars?: readonly {
    make: string; model: string; year: number; plateOrVin: string
    supplierId?: number | null; purchasePayment?: string | null
    purchaseDueMinor?: number; purchasePaidMinor?: number; purchaseCostMinor: Minor
    purchaseEntryId: number; purchaseInvoiceId?: number | null
  }[]
  /** فواتير شراء السيارات الكاملة */
  carPurchaseInvoices?: readonly {
    invoiceNumber: string; date: string; supplierId: number | null
    totalMinor: Minor; paidMinor: Minor; dueMinor: Minor; carIds: readonly number[]
  }[]
  /** تكاليف تجهيز السيارات المحمَّلة على جهات (ورش/مصانع) */
  carPrepCosts?: readonly {
    carId: number; date: string; description: string
    supplierId: number | null; amountMinor: Minor; paidMinor: Minor; dueMinor: Minor
  }[]
  /** تكاليف مشاريع المقاولات الآجلة على مورد/مقاول باطن مسجل */
  projectCosts?: readonly {
    date: string; description: string; kind?: string; projectId?: number | null; grossMinor?: number
    supplierId?: number | null; amountMinor: Minor; paidMinor?: number; dueMinor?: number
  }[]
  /** تسمية السيارة لعرضها في وصف سطر التجهيز */
  carLabel?: (carId: number) => string
  /** تاريخ قيد شراء السيارة المنفردة */
  entryDate?: (entryId: number) => string
}): { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[] {
  const rows: { docLabel: string; date: string; operationMinor?: Minor; debitMinor: Minor; creditMinor: Minor }[] = []
  for (const invoice of args.carPurchaseInvoices ?? []) {
    if (invoice.supplierId !== args.supplierId || invoice.dueMinor <= 0) continue
    rows.push({
      docLabel: `فاتورة شراء سيارات ${invoice.invoiceNumber} (${invoice.carIds.length} سيارة)${invoice.paidMinor > 0 ? ' — مقدم وباقٍ آجل' : ' آجلة'}`,
      date: invoice.date, operationMinor: invoice.totalMinor, debitMinor: 0, creditMinor: invoice.dueMinor,
    })
  }
  for (const car of args.cars ?? []) {
    if (car.supplierId !== args.supplierId) continue
    if (car.purchaseInvoiceId != null) continue // محسوبة ضمن الفاتورة
    const due = car.purchaseDueMinor ?? 0
    if (car.purchasePayment === 'cash' || due <= 0) continue
    rows.push({
      docLabel: `شراء سيارة ${car.make} ${car.model} (${car.plateOrVin})${(car.purchasePaidMinor ?? 0) > 0 ? ' — مقدم وباقٍ آجل' : ' آجل'}`,
      date: args.entryDate?.(car.purchaseEntryId) ?? '0000-00-00',
      operationMinor: car.purchaseCostMinor, debitMinor: 0, creditMinor: due,
    })
  }
  for (const cost of args.projectCosts ?? []) {
    const due = cost.dueMinor ?? 0
    if (cost.supplierId !== args.supplierId || due <= 0) continue
    rows.push({
      docLabel: `${cost.projectId === null ? 'مصروف عام' : 'تكلفة مشروع'}: ${cost.description || 'بند تكلفة'}${(cost.paidMinor ?? 0) > 0 ? ' — دفعة وباقٍ آجل' : ' آجل'}`,
      date: cost.date.slice(0, 10), operationMinor: cost.grossMinor ?? cost.amountMinor, debitMinor: 0, creditMinor: due,
    })
  }
  for (const prep of args.carPrepCosts ?? []) {
    if (prep.supplierId !== args.supplierId || prep.dueMinor <= 0) continue
    rows.push({
      docLabel: `تجهيز ${args.carLabel?.(prep.carId) ?? `سيارة #${prep.carId}`}: ${prep.description}${prep.paidMinor > 0 ? ' — دفعة وباقٍ آجل' : ' آجل'}`,
      date: prep.date, operationMinor: prep.amountMinor, debitMinor: 0, creditMinor: prep.dueMinor,
    })
  }
  return rows
}
