import { CustomerQuickPicker } from '../components/CustomerQuickPicker.tsx'
import { WhatsappIcon } from '../components/WhatsappIcon.tsx'
/**
 * فواتير المبيعات — كل فاتورة مربوطة بقيدها (اضغط لعرض القيد) + طباعة الإيصال
 * + تعديل الفاتورة (طلب المالك): متاح فقط عندما تكون الفاتورة الإلكترونية غير مفعلة —
 *   التعديل يعكس القيد القديم ويولد قيداً جديداً فلا يفسد الدفتر أبداً.
 *   مع تفعيلها: يظهر بدلاً منه زرا «إشعار دائن» (مرتجع) و«إشعار مدين» (فاتورة إضافية).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, BookOpenText, Printer, Pencil, FileMinus2, FilePlus2, FileSpreadsheet, Trash2, History, HandCoins } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useDataStore, useRawDataStore, type SaleInvoice } from '../../data/repo.ts'
import { withInvoiceCommitLock } from '../../data/invoiceCommitLock.ts'
import { DocumentAttachmentsBox } from '../components/DocumentAttachments.tsx'
import { applySaleCustomerCharges, type DocumentCharge } from '../../core/documentCharges.ts'
import type { InternalExpense } from '../../core/advancedInvoice.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor, toMinor } from '../../core/money.ts'
import { buildReceiptModel, type InvoiceTemplate } from '../../core/receipt.ts'
import { invoiceCustomerLines } from '../../core/customerProfile.ts'
import { computeTotals, lineTotal, CreditLimitError, type CartLine } from '../../core/pos.ts'
import { effectiveVatPercent, PriceFloorError } from '../../core/items.ts'
import { deriveTaxConfig } from '../../core/returns.ts'
import { printModelWithTemplate } from '../print/printDoc.ts'
import { documentTaxBarcodePayload, resolveDocumentPrintSettings } from '../print/branchPrint.ts'
import { qrDataUrlFromPayload } from '../print/taxBarcode.ts'
import { shareDocPdfViaWhatsapp } from '../print/shareDoc.ts'
import { saleWaParty } from '../../core/whatsapp.ts'
import { PrintTemplateModal } from '../components/PrintTemplateModal.tsx'
import { evaluateLicense, hasFeature } from '../../core/license.ts'
import { invoiceEditPolicy, electronicInvoiceLockActive, saleEditBlocks } from '../../core/invoiceEdit.ts'
import { useSupervisorApproval } from '../components/SupervisorPinDialog.tsx'
import { DecimalInput, Modal, EmptyState, useToast, inputCls, Btn, Field, useUnsavedChangesGuard, guardNavigation } from '../components/ui.tsx'
import { TreasuryPicker } from '../components/TreasuryPicker.tsx'
import { ACCOUNT_NAMES } from './accountNames.ts'
import { normalizeRefQuery } from '../../core/refcode.ts'
import { ItemQuickPicker, PartyQuickPicker, QuickSelect } from '../components/KeyboardPickers.tsx'
import { partyCode } from '../../core/partyCodes.ts'
import { PartyQuickEditModal } from '../components/PartyQuickEditModal.tsx'
import { rowOpenProps } from '../components/rowOpen.ts'
import { openItemPricesWindow } from '../windows/windowStore.ts'
import { todayLocalIso, localDateTimeLabel } from '../../core/time.ts'

export function SalesInvoicesPage() {
  const { sales, customers, suppliers, quotations, journal, items, saleReturns, serials, installmentPlans, clientSettlements, vouchers, shifts, advancedInvoiceDrafts, deleteAdvancedInvoiceDraft, editSale, employees, costCenters, staffCommissions, addStaffCommission, getCustomerBalance, appUsers, currentUserId, attachSaleTaxQr } = useDataStore()
  const { setup, receipt, einvoice, activatedPayload, trialStartedAt, lastSeenAt, deviceFlags } = useAppStore()
  const toast = useToast()
  const navigate = useNavigate()
  const goTo = (path: string) => { if (!guardNavigation(() => navigate(path))) navigate(path) }
  const country = setup.countryCode ? getCountry(setup.countryCode) : null
  const cur = country?.currency || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
  const countryVatPercent = country?.vatPercent ?? setup.vatPercent
  const printOperatorName = appUsers.find((user) => user.id === currentUserId)?.nameAr ?? setup.ownerName ?? 'المالك'
  const fmt = (m: number) => formatMinor(m, cur, false)
  const customerPickerInfo = (party: { id: number; active?: boolean }) => {
    const balance = getCustomerBalance(party.id)
    return { code: partyCode('CUS', party.id), balance: `الرصيد ${fmt(Math.abs(balance))} ${cur.symbol} ${balance > 0 ? 'عليه' : balance < 0 ? 'له' : ''}` }
  }
  const [viewing, setViewing] = useState<SaleInvoice | null>(null)
  const [printTarget, setPrintTarget] = useState<SaleInvoice | null>(null)
  const [today] = useState(() => todayLocalIso())

  // سياسة التعديل (طلب المالك): الفاتورة الإلكترونية مفعلة بمفتاح المطور ⇒ لا تعديل — إشعارات فقط
  const lic = useMemo(
    () => evaluateLicense({ activatedPayload, trialStartedAt, lastSeenAt, today: new Date().toISOString(), deviceFlags }),
    [activatedPayload, trialStartedAt, lastSeenAt, deviceFlags],
  )
  const einvoiceActive = electronicInvoiceLockActive({ licensed: hasFeature(lic, 'einvoice_sa') || hasFeature(lic, 'einvoice_eg'), enabled: einvoice.enabled === true, taxNumber: einvoice.taxNumber })
  const policy = invoiceEditPolicy({ einvoiceActive })

  /* ─── حالة نافذة التعديل ─── */
  const [editing, setEditing] = useState<SaleInvoice | null>(null)
  const [isSavingEdit, setIsSavingEdit] = useState(false)
  const editPostingRef = useRef(false)
  const [editLines, setEditLines] = useState<CartLine[]>([])
  const [selectedEditLine, setSelectedEditLine] = useState<number | null>(null)
  const [editCustomerId, setEditCustomerId] = useState<number | null>(null)
  const [editPaid, setEditPaid] = useState('')
  const [editTreasury, setEditTreasury] = useState('1101')
  const [editDiscount, setEditDiscount] = useState(0)
  const [editCustomerReference, setEditCustomerReference] = useState('')
  const [editDueDate, setEditDueDate] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [partyEditorOpen, setPartyEditorOpen] = useState(false)
  const [editCustomerCharges, setEditCustomerCharges] = useState<DocumentCharge[]>([])
  const [editInternalExpenses, setEditInternalExpenses] = useState<InternalExpense[]>([])
  const [editReason, setEditReason] = useState('')
  const [editAddItemId, setEditAddItemId] = useState(0)

  /* ─── عمولة موظف عن الفاتورة (تعميم — أمر المالك): مصروف مربوط بها ─── */
  const [commFor, setCommFor] = useState<SaleInvoice | null>(null)
  const [commEmpId, setCommEmpId] = useState('')
  const [commAmount, setCommAmount] = useState('')
  const saveInvoiceCommission = () => {
    if (!commFor || !commEmpId || !commAmount.trim()) return
    try {
      const c = addStaffCommission({
        employeeId: Number(commEmpId), source: 'sale', sourceId: commFor.id,
        description: `عمولة بيع — فاتورة ${commFor.invoiceNumber}`,
        amountMinor: toMinor(commAmount, cur.decimals),
      })
      toast.show(`استُحقت ${c.code} — مصروف مربوط بالفاتورة، تُصرف مع الراتب أو منفردة من شاشة الموظفين ✅`)
      setCommFor(null); setCommEmpId(''); setCommAmount('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const blocksOf = (s: SaleInvoice) => saleEditBlocks({
    hasReturns: saleReturns.some((r) => r.saleId === s.id),
    hasSoldSerials: serials.some((u) => u.saleId === s.id && u.status === 'sold'),
    hasInstallmentPlan: installmentPlans.some((p) => p.saleId === s.id),
    hasSettlementAllocation: clientSettlements.some((st) => st.allocations.some((a) => a.docKey === `sale:${s.id}`)) || vouchers.some((voucher) => voucher.allocations?.some((a) => a.docKey === `sale:${s.id}`)),
    shiftClosed: s.shiftId != null && shifts.some((sh) => sh.id === s.shiftId && sh.status === 'closed'),
  })

  // تعديل فاتورة مرحلة = عملية حساسة (نمط QuickBooks audit): يتطلب صلاحية
  // sales.price.edit أو اعتماد مشرف بالرقم السري — يوثق في سجل التدقيق
  const editApproval = useSupervisorApproval('sales.price.edit')
  // التعديل قد يرفع الجزء الآجل فوق حد ائتمان العميل — تجاوز باعتماد مدير (نفس نمط الكاشير)
  const creditApproval = useSupervisorApproval('sales.credit.override')
  const openEdit = (s: SaleInvoice) => {
    const blocks = blocksOf(s)
    if (blocks.length) return toast.show(`لا يمكن تعديل ${s.invoiceNumber}: ${blocks[0]}`, 'error')
    // يفتح نفس محرر الفاتورة المتقدم؛ الصلاحية/اعتماد المشرف يُتحقق عند الحفظ داخل المحرر.
    navigate(`/sales/invoices/new?edit=${s.id}`)
  }
  const removeSelectedEditLine = () => {
    if (selectedEditLine == null || !editLines[selectedEditLine]) return
    setEditLines((current) => current.filter((_, index) => index !== selectedEditLine))
    setSelectedEditLine(null)
  }

  // معاينة إجماليات التعديل بنفس المعاملة الضريبية الأصلية
  // G1: النسبة المخزنة على الفاتورة أولاً (تطابق ما سيحسبه editSale في repo تماماً)
  const editTotals = useMemo(() => {
    if (!editing || !editLines.length) return null
    const { taxPercent, taxInclusive } = editing.taxPercent !== undefined
      ? { taxPercent: editing.taxPercent, taxInclusive: editing.taxInclusive ?? true }
      : deriveTaxConfig(editing.totals, editing.lines)
    try {
      return applySaleCustomerCharges(computeTotals(editLines, editDiscount, taxPercent, taxInclusive, editing.roundingVersion), editCustomerCharges, taxPercent, editing.roundingVersion)
    } catch { return null }
  }, [editing, editLines, editDiscount, editCustomerCharges])

  const editSignature = JSON.stringify({ editingId: editing?.id ?? null, editLines, editCustomerId, editPaid, editTreasury, editDiscount, editCustomerReference, editDueDate, editNotes, editCustomerCharges, editInternalExpenses, editReason })
  const unsavedEdit = useUnsavedChangesGuard(editSignature)
  useEffect(() => { unsavedEdit.markClean() }, [editing?.id, unsavedEdit])

  const saveEdit = (creditLimitOverrideBy?: string, priceFloorOverrideBy?: string) => {
    if (!editing || !editTotals || editPostingRef.current) return
    editPostingRef.current = true
    setIsSavingEdit(true)
    const paidMinor = toMinor(editPaid || '0', cur.decimals)
    const payment = paidMinor >= editTotals.totalMinor ? 'cash' as const : 'credit' as const
    void withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => editSale({
      saleId: editing.id,
      lines: editLines,
      customerId: editCustomerId,
      payment,
      paidMinor: Math.min(paidMinor, editTotals.totalMinor),
      treasury: editTreasury,
      invoiceDiscountPercent: editDiscount,
      customerReference: editCustomerReference,
      dueDate: editDueDate,
      notes: editNotes,
      customerCharges: editCustomerCharges,
      internalExpenses: editInternalExpenses,
      reason: editReason.trim(),
      einvoiceActive,
      allowNegativeStock: setup.allowNegativeStock,
      creditLimitOverrideBy: creditLimitOverrideBy ?? null,
      priceFloorOverrideBy: priceFloorOverrideBy ?? null,
    })).then((updated) => {
      toast.show(`عُدلت ${updated.invoiceNumber} — عُكس قيدها القديم وتولد قيد جديد صحيح ✓`)
      setEditing(null)
    }).catch((e: unknown) => {
      if (e instanceof PriceFloorError) {
        editApproval.request((by) => saveEdit(creditLimitOverrideBy, by ?? 'المشرف'))
        return
      }
      if (e instanceof CreditLimitError) {
        creditApproval.request((by) => saveEdit(by ?? 'المشرف'))
        return
      }
      toast.show(e instanceof Error ? e.message : 'تعذّر تأمين تعديل الفاتورة', 'error')
    }).finally(() => { editPostingRef.current = false; setIsSavingEdit(false) })
  }
  // البحث بالمرجع/رقم الفاتورة — المرجعي يُطبع على الإيصال فيقرأه العميل بالهاتف
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => {
    const q = query.trim()
    if (!q) return [...sales].reverse()
    const ref = normalizeRefQuery(q)
    return [...sales].reverse().filter((s) =>
      s.invoiceNumber.includes(q) || (s.refCode ?? '').includes(ref))
  }, [sales, query])

  /** نموذج الطباعة لفاتورة مبيعات — يُستعمل للطباعة وللإرسال عبر واتساب */
  const buildSaleModel = async (s: SaleInvoice) => {
    const documentSettings = resolveDocumentPrintSettings(s)
    /* إعادة طباعة فاتورة قديمة: الرمز يُعاد من الحمولة المجمّدة وقت أول طباعة
       (اسم المنشأة/الرقم الضريبي/الأرقام كما كانت) — لا يُعاد توليده ببيانات اليوم.
       وإن لم تكن مجمّدة بعد (فاتورة سابقة للتحديث) نولّدها مرة واحدة من
       هوية فرع الفاتورة نفسه — ولو كان الفرع النشط مختلفاً — ثم نحفظها. */
    let qrDataUrl: string | undefined
    if (s.taxQrPayload && documentSettings.identityComplete) {
      qrDataUrl = qrDataUrlFromPayload(s.taxQrPayload)
    } else if (documentSettings.identityComplete) {
      const payload = documentTaxBarcodePayload(null, s, {
        invoiceNumber: s.invoiceNumber,
        dateIso: s.date,
        totalMinor: s.totals.totalMinor,
        taxMinor: s.totals.taxMinor,
      })
      if (payload) {
        qrDataUrl = qrDataUrlFromPayload(payload)
        attachSaleTaxQr(s.id, payload)
      }
    }
    /* بيانات الضريبة المعروضة: من الفاتورة إن كانت مخزنة، وإلا تُستنتج من
       إجمالياتها (فواتير قديمة/مستوردة) — نفس قاعدة editSale والمرتجع. */
    const tx = s.taxPercent !== undefined
      ? { taxPercent: s.taxPercent, taxInclusive: s.taxInclusive ?? true }
      : deriveTaxConfig(s.totals, s.lines)
    const model = buildReceiptModel({
      invoiceNumber: s.invoiceNumber,
      refCode: s.refCode,
      dateIso: s.date,
      lines: s.lines,
      roundingVersion: s.roundingVersion,
      customerCharges: s.customerCharges,
      totals: s.totals,
      payment: s.payment,
      paidMinor: s.paidMinor, // الدفع المجزأ: المدفوع/المتبقي على المطبوعة (بلاغ المالك)
      operatorName: printOperatorName,
      customerName: s.customerId ? customers.find((c) => c.id === s.customerId)?.nameAr ?? null : s.partyName ?? null,
      customerLines: invoiceCustomerLines(s.customerId ? customers.find((c) => c.id === s.customerId) : null, documentSettings.receipt), thermalCustomerLines: invoiceCustomerLines(s.customerId ? customers.find((c) => c.id === s.customerId) : null, { ...documentSettings.receipt, showCustomerDetails: true }),
      taxPercent: tx.taxPercent,
      taxInclusive: tx.taxInclusive,
      settings: documentSettings.receipt,
    })
    if (qrDataUrl) model.qrDataUrl = qrDataUrl
    /* الفاتورة المُعبّأة من عرض سعر تحمل رقمه في تذييلها المطبوع (طلب المالك 2026-12-06) */
    const sourceQuoteNumber = s.sourceQuotationId != null ? quotations.find(q => q.id === s.sourceQuotationId)?.quoteNumber : undefined
    if (s.customerReference || s.dueDate || sourceQuoteNumber) model.footerText = `${sourceQuoteNumber ? `عرض السعر: ${sourceQuoteNumber}` : ''}${sourceQuoteNumber && (s.customerReference || s.dueDate) ? ' — ' : ''}${s.customerReference ? `مرجع العميل: ${s.customerReference}` : ''}${s.customerReference && s.dueDate ? ' — ' : ''}${s.dueDate ? `الاستحقاق: ${s.dueDate}` : ''}${documentSettings.receipt.footerText ? ' — ' + documentSettings.receipt.footerText : ''}`
    return model
  }

  const printInvoice = async (s: SaleInvoice, template: InvoiceTemplate) => {
    const model = await buildSaleModel(s)
    const documentSettings = resolveDocumentPrintSettings(s)
    printModelWithTemplate(model, cur, documentSettings.receipt, template, {
      resolveSettings: () => resolveDocumentPrintSettings(s).receipt,
    })
    toast.show(template === 'thermal' ? `أُرسل إيصال ${s.invoiceNumber} للطباعة 🖨️` : `أُرسلت فاتورة ${template.toUpperCase()} ${s.invoiceNumber} للطباعة 📄`)
  }

  /** إرسال الفاتورة PDF عبر واتساب إلى الرقم المسجّل في بطاقة الطرف (عميل/مورد/موظف) */
  const sendSaleWhatsapp = async (s: SaleInvoice) => {
    const party = saleWaParty(s, { customers, suppliers, employees })
    if (!party?.phone) return toast.show('لا يوجد رقم مسجّل لهذا الطرف في بطاقته', 'error')
    const model = await buildSaleModel(s)
    const documentSettings = resolveDocumentPrintSettings(s)
    shareDocPdfViaWhatsapp({ model, cur, settings: documentSettings.receipt, template: 'a4', docLabel: 'فاتورة مبيعات', docNumber: s.invoiceNumber, partyPhone: party.phone, countryCode: documentSettings.setup.countryCode, shopName: documentSettings.setup.shopName, toast })
  }

  const exportSales = () => {
    const headers=['رقم الفاتورة','التاريخ','العميل','الإجمالي','المدفوع','المتبقي','طريقة الدفع'];const values=filtered.map(s=>[s.invoiceNumber,s.date.slice(0,10),s.customerId?customers.find(c=>c.id===s.customerId)?.nameAr??'':s.partyName?`${s.partyName} (${s.partyKind==='supplier'?'مورد':'موظف'})`:'عميل نقدي',fmt(s.totals.totalMinor),fmt(s.paidMinor??(s.payment==='cash'?s.totals.totalMinor:0)),fmt(s.totals.totalMinor-(s.paidMinor??(s.payment==='cash'?s.totals.totalMinor:0))),s.payment==='cash'?'نقدي':'آجل']);const esc=(v:unknown)=>`"${String(v??'').replaceAll('"','""')}"`;const csv='\ufeff'+[headers,...values].map(r=>r.map(esc).join(',')).join('\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='sales-invoices.csv';a.click();URL.revokeObjectURL(url);toast.show('تم تصدير فواتير المبيعات إلى Excel ✓')
  }

  const entry = viewing ? journal.find((e) => e.id === viewing.journalEntryId) : null

  if (sales.length === 0) {
    return (
      <div className="space-y-4">{advancedInvoiceDrafts.filter(d=>d.kind==='sale').length>0&&<DraftBanner/>}<div className="flex justify-end"><Btn variant="ghost" onClick={exportSales}><FileSpreadsheet size={15}/> Excel</Btn><Btn shortcut="F3" onClick={() => navigate('/sales/invoices/new')}><FilePlus2 size={16}/> فاتورة مبيعات جديدة</Btn></div><div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800"><EmptyState icon="🧾" title="لا فواتير مبيعات بعد" sub="أنشئ فاتورة متقدمة أو استخدم الكاشير للبيع السريع" /></div></div>
    )
  }

  function DraftBanner() {
    const drafts = advancedInvoiceDrafts.filter((draft) => draft.kind === 'sale').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    if (!drafts.length) return null
    return <div className="rounded-2xl border border-amber-400/30 bg-amber-500/5 p-3 flex flex-wrap items-center justify-between gap-2"><div><b>مسودات مبيعات محفوظة: {drafts.length}</b><div className="text-xs text-slate-500">الأحدث: {drafts[0].name} · {new Date(drafts[0].updatedAt).toLocaleString('ar-EG')}</div></div><div className="flex gap-2"><Btn variant="ghost" onClick={()=>navigate('/sales/invoices/new')}>الانتقال للمحرر</Btn><Btn variant="ghost" onClick={()=>{drafts.forEach(d=>deleteAdvancedInvoiceDraft(d.id));toast.show('حُذفت مسودات المبيعات')}}>حذف الكل</Btn></div></div>
  }

  const returnStateOf = (sale: SaleInvoice): 'none' | 'partial' | 'full' => {
    const returns = saleReturns.filter((row) => row.saleId === sale.id)
    if (!returns.length) return 'none'
    const returned = new Map<number, number>()
    for (const ret of returns) for (const line of ret.lines) {
      const index = line.saleLineIndex ?? sale.lines.findIndex((source) => source.itemId === line.itemId)
      if (index >= 0) returned.set(index, (returned.get(index) ?? 0) + line.qty)
    }
    return sale.lines.every((line, index) => (returned.get(index) ?? 0) >= line.qty) ? 'full' : 'partial'
  }

  const profitabilityOf = (sale: SaleInvoice) => {
    const cogs = sale.lines.reduce((sum, line) => sum + Math.round(line.qty * line.unitCostMinor), 0)
    const internal = (sale.internalExpenses ?? []).filter((expense) => expense.affectsProfit).reduce((sum, expense) => sum + expense.amountMinor, 0)
    const commissions = staffCommissions.filter((commission) => commission.source === 'sale' && commission.sourceId === sale.id && commission.status !== 'cancelled').reduce((sum, commission) => sum + commission.amountMinor, 0)
    const returns = saleReturns.filter((ret) => ret.saleId === sale.id)
    const returnedRevenue = returns.reduce((sum, ret) => sum + ret.totals.netMinor, 0)
    const returnedCogs = returns.reduce((sum, ret) => sum + ret.totals.cogsMinor, 0)
    return { cogs: cogs - returnedCogs, internal, commissions, profit: sale.totals.netMinor - returnedRevenue - (cogs - returnedCogs) - internal - commissions }
  }

  return (
    <div className="space-y-4">
      <DraftBanner/>
      <div className="anim-up flex flex-wrap items-center gap-2">
        <Btn variant="ghost" onClick={exportSales}><FileSpreadsheet size={15}/> Excel</Btn>
        <Btn shortcut="F3" onClick={() => navigate('/sales/invoices/new')}><FilePlus2 size={16}/> فاتورة مبيعات جديدة</Btn>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="🔎 ابحث برقم الفاتورة أو مرجع التتبع (مثل SAL-260915-…)"
          className={inputCls + ' max-w-md'}
        />
        {query && <span className="text-[12px] text-slate-400">{filtered.length} نتيجة</span>}
      </div>
      <div className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-right text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
              <th className="px-4 py-3 font-bold">الفاتورة</th>
              <th className="px-4 py-3 font-bold">العميل</th>
              <th className="px-4 py-3 font-bold">الدفع</th>
              <th className="px-4 py-3 font-bold">الأصناف</th>
              <th className="px-4 py-3 font-bold">الإجمالي</th>
              <th className="px-4 py-3 font-bold">الاستحقاق</th>
              <th className="px-4 py-3 font-bold">الربحية الداخلية</th>
              <th className="px-4 py-3 font-bold">القيد</th>
              <th className="px-4 py-3 font-bold"></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((s, i) => (
              <tr key={s.id} {...rowOpenProps(() => setViewing(s), `انقر مرتين لفتح الفاتورة ${s.invoiceNumber}`)} style={{ animationDelay: `${i * 30}ms` }} className={`anim-in border-b transition-colors duration-150 ${returnStateOf(s)==='full'?'bg-rose-500/12 border-rose-300 dark:bg-rose-950/35':returnStateOf(s)==='partial'?'bg-amber-500/12 border-amber-300 dark:bg-amber-950/30':'border-slate-50 dark:border-slate-800/50 hover:bg-emerald-500/[0.04]'}`}>
                <td className="px-4 py-3">
                  <div className="font-bold text-slate-800 dark:text-white flex items-center gap-1.5">{s.invoiceNumber}{returnStateOf(s)!=='none'&&<span className={`text-[9px] px-1.5 py-0.5 rounded-full ${returnStateOf(s)==='full'?'bg-rose-600 text-white':'bg-amber-500 text-white'}`}>{returnStateOf(s)==='full'?'مرتجع كلي':'مرتجع جزئي'}</span>}{s.sourceQuotationId!=null&&(()=>{const quote=quotations.find(q=>q.id===s.sourceQuotationId);return quote?<span className="text-[9px] px-1.5 py-0.5 rounded-full bg-orange-500/10 text-orange-600 font-bold" data-sale-source-quotation={s.sourceQuotationId} title="فُوّتِر من عرض السعر">من عرض {quote.quoteNumber}</span>:null})()}</div>
                  {s.refCode && <div className="text-[10px] font-mono text-sky-600 dark:text-sky-400" dir="ltr">{s.refCode}</div>}
                  <div className="text-[11px] text-slate-400">{localDateTimeLabel(s.date)}</div>
                </td>
                <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                  {s.customerId ? customers.find((c) => c.id === s.customerId)?.nameAr ?? '—' : s.partyName ? <span>{s.partyName} <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${s.partyKind === 'supplier' ? 'bg-cyan-500/10 text-cyan-600' : 'bg-violet-500/10 text-violet-600'}`}>{s.partyKind === 'supplier' ? 'مورد' : 'موظف'}</span></span> : 'عميل نقدي'}
                </td>
                <td className="px-4 py-3">
                  <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${s.payment === 'cash' ? 'bg-emerald-500/10 text-emerald-600' : 'bg-violet-500/10 text-violet-600'}`}>
                    {s.payment === 'cash' ? '💵 كاش' : '👥 آجل'}
                  </span>
                </td>
                <td className="px-4 py-3 text-slate-500">{s.lines.length}</td>
                <td className="px-4 py-3 font-black text-emerald-600 dark:text-emerald-400">{fmt(s.totals.totalMinor)}</td>
                <td className="px-4 py-3" data-collection-status>
                    {(() => {
                      /* حالة التحصيل الحقيقية (بلاغ المالك): «محصلة» حتى لو كان
                         التحصيل على حساب موظف — نميّز: محصلة · جزئية · على موظف · آجلة */
                      const total = s.totals.totalMinor
                      const paid = s.paidMinor ?? 0
                      const onStaff = (s.paymentAllocations ?? []).some((a) => a.accountCode === '1107' || a.employeeId != null)
                      if (total > 0 && paid >= total) return onStaff
                        ? <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-500/10 text-violet-600 font-bold" title="محصلة بالكامل على حساب موظف (سلفة تُسترد من راتبه)">على موظف</span>
                        : <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 font-bold">محصلة</span>
                      if (paid > 0) return onStaff
                        ? <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 font-bold" title={`محصّل ${fmt(paid)} من ${fmt(total)} — جزء منها على حساب موظف`}>جزئية · على موظف</span>
                        : <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 font-bold" title={`محصّل ${fmt(paid)} من ${fmt(total)}`}>جزئية</span>
                      return s.dueDate
                        ? <span className={`text-[11px] font-bold ${s.dueDate < today ? 'text-rose-600' : 'text-amber-600'}`}>{s.dueDate < today ? 'متأخرة' : s.dueDate}</span>
                        : <span className="text-slate-400">غير محدد</span>
                    })()}
                  </td>
                <td className={`px-4 py-3 font-bold ${profitabilityOf(s).profit < 0 ? 'text-rose-600' : 'text-sky-600'}`} title={`تكلفة ${fmt(profitabilityOf(s).cogs)} · مصروف داخلي ${fmt(profitabilityOf(s).internal)} · عمولات ${fmt(profitabilityOf(s).commissions)}`}>{fmt(profitabilityOf(s).profit)}</td>
                <td className="px-4 py-3">
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 font-bold flex items-center gap-1 w-fit">
                    <BookOpenText size={11} /> قيد #{s.journalEntryId}
                  </span>
                </td>
                <td className="px-4 py-3 text-left whitespace-nowrap">
                  {(() => {
                    const party = saleWaParty(s, { customers, suppliers, employees })
                    return (
                      <button onClick={() => void sendSaleWhatsapp(s)} disabled={!party?.phone} title={party?.phone ? `إرسال الفاتورة إلى ${party.name} على واتساب (${party.phone})` : 'لا يوجد رقم مسجّل لهذا الطرف في بطاقته'} className="p-1.5 rounded-md text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-colors disabled:cursor-not-allowed disabled:opacity-35">
                        <WhatsappIcon size={14} />
                      </button>
                    )
                  })()}
                  <button onClick={() => setPrintTarget(s)} title="طباعة / تغيير القالب" className="p-1.5 rounded-md text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-colors">
                    <Printer size={14} />
                  </button>
                  <button onClick={() => void printInvoice(s, 'a5')} title="طباعة A5 مباشرة" className="px-1.5 py-1 rounded-md text-[10px] font-black text-sky-600 hover:bg-sky-500/10 transition-colors">A5</button>
                  {policy.canEdit ? (
                    /* تعديل متاح — الفاتورة الإلكترونية غير مفعلة (سياسة المالك) */
                    <button onClick={() => openEdit(s)} title={policy.reasonAr} className="p-2 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-500/10 transition-all duration-200 hover:scale-110">
                      <Pencil size={15} />
                    </button>
                  ) : (
                    /* الفاتورة الإلكترونية مفعلة ⇒ إشعار دائن (مرتجع) / إشعار مدين (فاتورة إضافية) */
                    <>
                      <button onClick={() => navigate('/sales/returns')} title="إشعار دائن — الفاتورة الإلكترونية مفعلة فلا تعديل؛ التخفيض بمرتجع مبيعات رسمي" className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 transition-all duration-200 hover:scale-110">
                        <FileMinus2 size={15} />
                      </button>
                      <button onClick={() => navigate('/pos')} title="إشعار مدين — الزيادة تكون بفاتورة إضافية جديدة مرتبطة بنفس العميل" className="p-2 rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-500/10 transition-all duration-200 hover:scale-110">
                        <FilePlus2 size={15} />
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => setCommFor(s)}
                    title={staffCommissions.some((c) => c.source === 'sale' && c.sourceId === s.id && c.status !== 'cancelled') ? 'عليها عمولة موظف مستحقة — إدارتها من شاشة الموظفين' : 'استحقاق عمولة موظف عن هذه الفاتورة'}
                    className={`p-2 rounded-lg transition-all duration-200 hover:scale-110 ${staffCommissions.some((c) => c.source === 'sale' && c.sourceId === s.id && c.status !== 'cancelled') ? 'text-violet-500 bg-violet-500/10' : 'text-slate-400 hover:text-violet-600 hover:bg-violet-500/10'}`}
                  >
                    <HandCoins size={15} />
                  </button>
                  <button onClick={() => setViewing(s)} title="عرض الفاتورة وقيدها" className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all duration-200 hover:scale-110">
                    <Eye size={15} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={!!viewing} onClose={() => setViewing(null)} title={viewing ? `فاتورة ${viewing.invoiceNumber}${viewing.refCode ? ` — ${viewing.refCode}` : ''}` : ''} wide>
        {viewing && (
          <div className="space-y-4">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-right text-[10px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <th className="px-3 py-2">الصنف</th><th className="px-3 py-2">كمية</th><th className="px-3 py-2">سعر</th><th className="px-3 py-2">ضريبة</th><th className="px-3 py-2">خصم</th><th className="px-3 py-2">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {viewing.lines.map((l, i) => (
                  <tr key={i} className="border-b border-slate-50 dark:border-slate-800/50">
                    <td className="px-3 py-2 font-bold"><span className="ml-2 font-mono text-[10px] text-slate-400" dir="ltr">{items.find((item) => item.id === l.itemId)?.sku || items.find((item) => item.id === l.itemId)?.barcodes?.[0] || l.itemId}</span>{l.nameAr}</td>
                    <td className="px-3 py-2">{l.qty}</td>
                    <td className="px-3 py-2">{fmt(l.unitPriceMinor)}</td>
                    <td className="px-3 py-2 text-sky-600 font-bold">{(l.vatPercentOverride ?? viewing.taxPercent ?? countryVatPercent) > 0 ? `${l.vatPercentOverride ?? viewing.taxPercent ?? countryVatPercent}٪` : ''}</td>
                    <td className="px-3 py-2">{l.discountPercent ? `${l.discountPercent}٪` : '—'}</td>
                    <td className="px-3 py-2 font-bold">{fmt(lineTotal(l, 2))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex gap-4 text-[13px] font-bold flex-wrap">
              {(viewing.customerCharges ?? []).map((charge,index)=><span key={index}>{charge.nameAr}: <b>{fmt(charge.amountMinor)}</b>{charge.taxable?' (خاضع)':' (غير خاضع)'}</span>)}
              {(viewing.paymentAllocations??[]).map((allocation,index)=><span key={`pay-${index}`} className="text-sky-600">{allocation.note??allocation.accountCode}: {fmt(allocation.amountMinor)}</span>)}
              {viewing.approvedBy&&<span className="text-violet-600">اعتماد المصروف/العمولة: {viewing.approvedBy}</span>}
              <span>الإجمالي: <b className="text-emerald-600">{fmt(viewing.totals.totalMinor)}</b></span>
              {viewing.totals.discountMinor > 0 && <span className="text-rose-500">الخصم: {fmt(viewing.totals.discountMinor)}</span>}
              {viewing.totals.taxMinor > 0 && <span className="text-slate-500">الضريبة: {fmt(viewing.totals.taxMinor)}</span>}
            </div>

            {/* القيد المحاسبي المرتبط — الشفافية بالاتجاهين (القرار 9) */}
            {entry && (
              <div className="rounded-2xl border border-rose-500/20 bg-rose-500/[0.03] overflow-hidden">
                <div className="px-4 py-2.5 text-[12px] font-bold text-rose-600 dark:text-rose-400 border-b border-rose-500/10 flex items-center gap-1.5">
                  <BookOpenText size={13} /> القيد المحاسبي المتولد #{entry.entryNumber}
                </div>
                <table className="w-full text-[12px]">
                  <tbody>
                    {entry.lines.map((l, i) => (
                      <tr key={i} className="border-t border-rose-500/5">
                        <td className="px-4 py-1.5 text-slate-600 dark:text-slate-300">
                          {l.debit > 0 ? '' : '\u00A0\u00A0\u00A0\u00A0إلى '} {ACCOUNT_NAMES[l.accountCode] ?? l.accountCode}
                        </td>
                        <td className="px-4 py-1.5 w-28 font-bold">{l.debit > 0 ? fmt(l.debit) : ''}</td>
                        <td className="px-4 py-1.5 w-28 font-bold text-slate-400">{l.credit > 0 ? fmt(l.credit) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* مرفقات الفاتورة — أمر شراء العميل/بوليصة الشحن المحفوظة مع المستند */}
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-slate-50/60 px-4 py-2.5 dark:border-slate-700 dark:bg-slate-900/30">
              <div className="text-[11px] font-bold text-slate-500">المرفقات والمستندات المحفوظة مع هذه الفاتورة</div>
              <DocumentAttachmentsBox documentKind="sale" documentId={viewing.id} pending={[]} onPendingChange={() => {}} addedBy={printOperatorName} />
            </div>

            {/* سجل تدقيق التعديلات — كل تعديل موثق بقيده العاكس (لا حذف أبداً) */}
            {viewing.editHistory?.length ? (
              <div className="rounded-2xl border border-amber-500/20 bg-amber-500/[0.04] p-4 space-y-1.5">
                <div className="text-[12px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                  <History size={13} /> سجل التعديلات ({viewing.editHistory.length})
                </div>
                {viewing.editHistory.map((h, i) => (
                  <div key={i} className="text-[11px] text-slate-500">
                    {localDateTimeLabel(h.at)} — {h.reason || 'بلا سبب مذكور'} · عُكس القيد #{h.previousEntryId} بالقيد #{h.reversalEntryId}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </Modal>

      {/* ✏️ تعديل فاتورة (سياسة المالك: فقط عندما تكون الفاتورة الإلكترونية غير مفعلة) */}
      <Modal open={!!editing} onClose={() => { if (!isSavingEdit) unsavedEdit.requestClose(() => setEditing(null)) }} title={editing ? `✏️ تعديل ${editing.invoiceNumber}` : ''} wide>
        {editing && (
          <div className="space-y-4">
            <p className="text-[11.5px] text-slate-400 leading-relaxed p-3 rounded-xl bg-amber-500/5 border border-amber-500/20">
              💡 {policy.reasonAr} رقم الفاتورة ومرجعها يبقيان كما هما، ويُسجل التعديل في سجل تدقيق داخل الفاتورة.
            </p>

            {/* سطور الفاتورة */}
            <div className="invoice-edit-lines-panel rounded-2xl border border-slate-200 dark:border-slate-700 overflow-hidden">
              <div className="invoice-edit-lines-toolbar flex items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800/50"><b className="text-xs">بنود الفاتورة</b><button type="button" aria-label="حذف السطر المحدد" title="اختر سطراً ثم اضغط لحذفه" disabled={selectedEditLine == null || !editLines[selectedEditLine]} onClick={removeSelectedEditLine} className="invoice-lines-delete inline-flex"><Trash2 size={14}/> حذف السطر</button></div>
              <table className="invoice-edit-lines-table w-full text-[13px]">
                <thead>
                  <tr className="text-right text-[10px] text-slate-400 border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                    <th className="px-3 py-2">الصنف</th>
                    <th className="px-3 py-2 w-24">الكمية</th>
                    <th className="px-3 py-2 w-28">السعر ({cur.symbol})</th>
                    <th className="px-3 py-2 w-20">ضريبة</th>
                    <th className="px-3 py-2 w-20">خصم ٪</th>
                    <th className="px-3 py-2 w-24">الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {editLines.map((l, i) => (
                    <tr key={i} aria-selected={selectedEditLine === i} onClick={() => setSelectedEditLine(i)} className={`border-b border-slate-50 dark:border-slate-800/50 ${selectedEditLine === i ? 'invoice-line-selected' : ''}`}>
                      <td className="px-3 py-2 font-bold"><span className="ml-2 font-mono text-[10px] text-slate-400" dir="ltr">{items.find((item) => item.id === l.itemId)?.sku || items.find((item) => item.id === l.itemId)?.barcodes?.[0] || l.itemId}</span>{l.nameAr}</td>
                      <td className="px-3 py-2">
                        <input
                          value={l.qty || ''}
                          onChange={(e) => setEditLines(editLines.map((x, xi) => (xi === i ? { ...x, qty: Number(e.target.value) || 0 } : x)))}
                          className={inputCls + ' !py-1.5 !text-[12px]'} dir="ltr"
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          value={l.unitPriceMinor / 10 ** cur.decimals || ''}
                          onChange={(e) => setEditLines(editLines.map((x, xi) => (xi === i ? { ...x, unitPriceMinor: toMinor(e.target.value || '0', cur.decimals) } : x)))}
                          className={inputCls + ' !py-1.5 !text-[12px]'} dir="ltr"
                        />
                      </td>
                      <td className="px-3 py-2 text-sky-600 font-bold text-center">{(l.vatPercentOverride ?? editing.taxPercent ?? countryVatPercent) > 0 ? `${l.vatPercentOverride ?? editing.taxPercent ?? countryVatPercent}٪` : ''}</td>
                      <td className="px-3 py-2">
                        <input
                          value={l.discountPercent || ''}
                          onChange={(e) => setEditLines(editLines.map((x, xi) => (xi === i ? { ...x, discountPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) } : x)))}
                          className={inputCls + ' !py-1.5 !text-[12px]'} dir="ltr" placeholder="0"
                        />
                      </td>
                      <td className="px-3 py-2 font-bold text-emerald-600">{fmt(lineTotal(l, 2))}</td>

                    </tr>
                  ))}
                </tbody>
              </table>
              {/* إضافة صنف للفاتورة المعدلة */}
              <div className="flex gap-2 p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30">
                <div className="flex-1">
                  <ItemQuickPicker
                    items={items.filter((it) => it.isActive && !editLines.some((l) => l.itemId === it.id))}
                    onPick={setEditAddItemId}
                    onEdit={(id) => goTo(`/inventory/items?edit=${id}`)}
                    onMovement={(id) => goTo(`/inventory/items?card=${id}`)}
                    onPrices={(id) => openItemPricesWindow(id)}
                    placeholder="اكتب صنفاً ثم اختر بالسهم + Enter أو مرتين"
                    amountLabel={(it) => `متاح ${it.stockQty ?? 0} · قطاعي ${fmt(it.priceMinor ?? 0)}`}
                  />
                </div>
                <Btn
                  variant="ghost" className="border border-slate-200 dark:border-slate-700 !py-1.5"
                  disabled={!editAddItemId}
                  onClick={() => {
                    const it = items.find((x) => x.id === editAddItemId)
                    if (!it) return
                    setEditLines([...editLines, { itemId: it.id, nameAr: it.nameAr, qty: 1, unitPriceMinor: it.priceMinor, unitCostMinor: it.costMinor, discountPercent: 0, soldByWeight: it.soldByWeight, vatPercentOverride: effectiveVatPercent(it, countryVatPercent) }])
                    setEditAddItemId(0)
                  }}
                >
                  + إضافة
                </Btn>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="العميل" hint="أي جزء آجل يحتاج عميلاً مسجلاً">
                <div className="flex items-center gap-2"><div className="min-w-0 flex-1"><CustomerQuickPicker parties={customers} value={editCustomerId ?? 0} onChange={(id) => setEditCustomerId(id || null)} cashLabel="عميل نقدي" label="اختيار العميل" partyInfo={customerPickerInfo} onConfirm={() => window.dispatchEvent(new Event('shopsys:focus-item'))} /></div>{editCustomerId ? <button type="button" title="تعديل بيانات العميل" onClick={() => setPartyEditorOpen(true)} className="mt-0.5 rounded-lg border border-sky-300 p-2 text-sky-700 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-300"><Pencil size={15}/></button> : null}</div>
              </Field>
              <Field label="خصم الفاتورة ٪">
                <input value={editDiscount || ''} onChange={(e) => setEditDiscount(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} className={inputCls} dir="ltr" placeholder="0" />
              </Field>
              <Field label={`المدفوع (${cur.symbol})`} hint="الباقي يُسجل آجلاً على العميل تلقائياً">
                <input value={editPaid} onChange={(e) => setEditPaid(e.target.value)} className={inputCls} dir="ltr" />
              </Field>
              <Field label="خزينة التحصيل">
                <TreasuryPicker value={editTreasury} onChange={setEditTreasury} compact />
              </Field>
              <Field label="مرجع العميل"><input value={editCustomerReference} onChange={(e)=>setEditCustomerReference(e.target.value)} className={inputCls}/></Field>
              <Field label="تاريخ الاستحقاق"><input type="date" value={editDueDate} onChange={(e)=>setEditDueDate(e.target.value)} className={inputCls}/></Field>
            </div>
            {(editCustomerCharges.length > 0 || editInternalExpenses.length > 0) && <div className="grid sm:grid-cols-2 gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
              {editCustomerCharges.map((charge, i) => <Field key={`c-${i}`} label={`إضافة على العميل: ${charge.nameAr}`}><DecimalInput min="0" value={charge.amountMinor / 10 ** cur.decimals} onValueChange={(value)=>setEditCustomerCharges(editCustomerCharges.map((x, xi)=>xi===i ? {...x, amountMinor: toMinor(value, cur.decimals)} : x))} className={inputCls}/></Field>)}
              {editInternalExpenses.map((expense, i) => <div key={`e-${i}`} className="space-y-1"><Field label={`مصروف المنشأة: ${expense.label}`}><DecimalInput min="0" value={expense.amountMinor / 10 ** cur.decimals} onValueChange={(value)=>setEditInternalExpenses(editInternalExpenses.map((x, xi)=>xi===i ? {...x, amountMinor: toMinor(value, cur.decimals)} : x))} className={inputCls}/></Field><QuickSelect aria-label="مركز التكلفة العام للمصروف" value={expense.costCenterId ?? ''} onChange={(e)=>setEditInternalExpenses(editInternalExpenses.map((x, xi)=>xi===i ? {...x, costCenterId: e.target.value ? Number(e.target.value) : null} : x))} className={inputCls}><option value="">بدون مركز عام</option>{costCenters.filter((center) => center.isActive).map((center) => <option key={center.id} value={center.id}>{center.code} — {center.nameAr}</option>)}</QuickSelect></div>)}
            </div>}
            <Field label="ملاحظات داخلية"><textarea value={editNotes} onChange={(e)=>setEditNotes(e.target.value)} className={inputCls}/></Field>

            <Field label="سبب التعديل" hint="يُحفظ في سجل التدقيق ووصف القيد العاكس">
              <input value={editReason} onChange={(e) => setEditReason(e.target.value)} className={inputCls} placeholder="خطأ في الكمية، سعر خاطئ…" />
            </Field>

            {editTotals && (
              <div className="flex items-center justify-between p-3 rounded-2xl bg-emerald-500/5 border border-emerald-500/20">
                <div className="text-[12px] text-slate-500">
                  الإجمالي الجديد {editTotals.taxMinor > 0 && <span>(ض. {fmt(editTotals.taxMinor)})</span>}
                  {' '}— كان {fmt(editing.totals.totalMinor)}
                </div>
                <div className="font-black text-xl text-emerald-600">{fmt(editTotals.totalMinor)} {cur.symbol}</div>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => unsavedEdit.requestClose(() => setEditing(null))}>تراجع عن التعديل</Btn>
              <Btn onClick={saveEdit} shortcut="F9" disabled={!editReason.trim() || !editLines.length || editLines.some((l) => l.qty <= 0)}>💾 حفظ التعديل</Btn>
            </div>
          </div>
        )}
      </Modal>

      {/* 🤝 عمولة موظف عن فاتورة بيع — استحقاق مربوط بالفاتورة (تعميم أمر المالك) */}
      <Modal open={!!commFor} onClose={() => setCommFor(null)} title={commFor ? `🤝 عمولة موظف — فاتورة ${commFor.invoiceNumber}` : ''}>
        {commFor && (
          <div className="space-y-3">
            {staffCommissions.filter((c) => c.source === 'sale' && c.sourceId === commFor.id && c.status !== 'cancelled').map((c) => (
              <div key={c.id} className="rounded-xl bg-violet-500/10 border border-violet-500/25 p-3 text-[12px] font-bold text-violet-700 dark:text-violet-300">
                {c.code} — {employees.find((e) => e.id === c.employeeId)?.nameAr}: {fmt(c.amountMinor)} ({c.status === 'paid' ? 'مصروفة ✓' : 'مستحقة ⏳'})
              </div>
            ))}
            <Field label="الموظف *">
              <PartyQuickPicker
                parties={employees.filter((e) => e.active)}
                value={Number(commEmpId) || 0}
                onChange={(id) => setCommEmpId(id ? String(id) : '')}
                cashLabel="— اختر الموظف —"
                label="اختيار الموظف"
                showCash={false}
              />
            </Field>
            <Field label={`مبلغ العمولة (${cur.symbol}) *`}>
              <input value={commAmount} onChange={(e) => setCommAmount(e.target.value)} inputMode="decimal" className={inputCls} dir="ltr" placeholder="0" />
            </Field>
            <div className="text-[11px] text-slate-400 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3 leading-relaxed">
              💡 قيد فوري: مصروف عمولات موظفين (5117) ← عمولات مستحقة (2116) —
              تنخفض ربحية الفترة من لحظة الفاتورة، وتُصرف لاحقاً مع الراتب أو منفردة من شاشة الموظفين ← العمولات.
            </div>
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setCommFor(null)}>إغلاق</Btn>
              <Btn onClick={saveInvoiceCommission} shortcut="F9" disabled={!commEmpId || !commAmount.trim()}>💾 استحقاق العمولة</Btn>
            </div>
          </div>
        )}
      </Modal>
      {unsavedEdit.prompt}
      <PartyQuickEditModal open={partyEditorOpen} target={editCustomerId && customers.find((customer) => customer.id === editCustomerId) ? { kind: 'customer', party: customers.find((customer) => customer.id === editCustomerId)! } : null} currencyDecimals={cur.decimals} currencySymbol={cur.symbol} onClose={() => setPartyEditorOpen(false)} />
      <PrintTemplateModal open={!!printTarget} onClose={()=>setPrintTarget(null)} defaultTemplate={printTarget ? resolveDocumentPrintSettings(printTarget).receipt.defaultTemplate : receipt.defaultTemplate} title="طباعة الفاتورة" onPrint={(template)=>{if(printTarget)void printInvoice(printTarget,template)}}/>
      {editApproval.dialog}
      {creditApproval.dialog}
    </div>
  )
}
