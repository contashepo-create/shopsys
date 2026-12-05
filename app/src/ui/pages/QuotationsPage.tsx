import { CustomerQuickPicker } from '../components/CustomerQuickPicker.tsx'
import { CustomerProfileSummary, DocumentContactSummary } from '../components/CustomerProfileFields.tsx'
import { documentCustomerLines } from '../../core/customerProfile.ts'
import { WhatsappIcon } from '../components/WhatsappIcon.tsx'
import { QuickSelect } from '../components/KeyboardPickers.tsx'
/**
 * عروض الأسعار والمناقصات + عُهد المشاريع (طلب المالك — مرجعية pro-acc).
 * العرض مستند غير محاسبي ببنود أعمال؛ الفائز يتحول مشروعاً بضغطة.
 * العهدة تُصرف لمشرف الموقع (1107) وتُسوَّى: منصرف = تكلفة مشروع، ومرتجع للخزينة.
 *
 * **مستندي بالكامل (طلب المالك ㉘)**: المحرر صار بنفس هيئة فاتورة البيع —
 * إطار InvoicePOSFrame (نفس الترويسة والبنود واللوحات) بدل النافذة البسيطة.
 */
import { useMemo, useRef, useState } from 'react'
import { Eye, Plus, FileText, Trophy, XCircle, Send, ArrowLeftCircle, Trash2, CheckCircle2 } from 'lucide-react'
import { useDataStore, useRawDataStore, type AdvancedInvoiceDraft } from '../../data/repo.ts'
import { withInvoiceCommitLock } from '../../data/invoiceCommitLock.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { formatMinor, toMinor } from '../../core/money.ts'
import { quotationTotals, quotationEstCost, quotationPipeline, QUOTATION_STATUS_LABELS, type Quotation, type QuotationLine } from '../../core/contracting.ts'
import { Btn, Field, inputCls, Modal, useToast, EmptyState } from '../components/ui.tsx'
import { Printer, Pencil, Settings2 } from 'lucide-react'
import { PrintSettingsPopup } from '../components/PrintSettingsPopup.tsx'
import { InvoicePOSFrame } from '../components/InvoicePOSFrame.tsx'
import { gridArrowNavigation } from '../components/gridArrowNavigation.ts'
import { resolveBusinessTax } from '../../core/taxRegistration.ts'
import { buildSimpleDocModel, type InvoiceTemplate } from '../../core/receipt.ts'
import { printModelWithTemplate, buildModelHtml } from '../print/printDoc.ts'
import { resolveDocumentPrintSettings } from '../print/branchPrint.ts'
import { shareDocPdfViaWhatsapp } from '../print/shareDoc.ts'
import { useLivePrintPreview } from '../hooks/useLivePrintPreview.ts'
import { usePrintSwitches } from '../hooks/usePrintSwitches.ts'
import { InvoiceDraftsModal } from '../components/InvoiceDraftsModal.tsx'
import { PrePostChecks, type PrePostIssue } from '../components/PrePostChecks.tsx'
import { validateQuotation } from '../../core/contracting.ts'
import { effectivePermissionsFor, rolesWithOverrides } from '../../core/permissions.ts'
import { useEffectiveBranchScope } from '../hooks/useNavSections.ts'
import { todayLocalIso } from '../../core/time.ts'

interface DraftLine { key: string; nameAr: string; descriptionAr: string; qty: string; unitAr: string; unitPrice: string; estCost: string; vat: string; incl: boolean }

const UNITS = ['مقطوعية', 'م2', 'م3', 'م.ط', 'طن', 'عدد', 'يوم عمل']

/** شروط جاهزة تُضاف بضغطة إلى شروط العرض — نمط لوحة شروط الفاتورة */
const QUOTE_TERMS = ['الأسعار سارية حتى تاريخ صلاحية العرض', 'الدفع 40% مقدماً و60% عند التسليم', 'مدة التنفيذ تبدأ من تاريخ التوقيع والمقدم', 'لا تشمل الأسعار أي أعمال تخطيط خارج نطاق البنود']

/** معرّفات محلية للمسودات والأسطر؛ getRandomValues متاح أيضاً خارج السياق الآمن. */
function newQuotationId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID()
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function QuotationsPage() {
  const { quotations, projects, customers, addQuotation, setQuotationStatus, convertQuotationToProject, updateQuotation, deleteQuotation, appUsers, roleOverrides, customRoles, advancedInvoiceDrafts, upsertAdvancedInvoiceDraft, deleteAdvancedInvoiceDraft } = useDataStore()
  const { setup } = useAppStore()
  // «طبع بواسطة» هو المستخدم الذي ينفذ الطباعة، لا مالك المنشأة أو منشئ العرض.
  const currentUserId = useRawDataStore((state) => state.currentUserId)
  const currentUser = useRawDataStore((state) => state.appUsers.find((user) => user.id === state.currentUserId))
  const operatorName = currentUserId == null ? (setup.ownerName?.trim() || 'المالك') : (currentUser?.nameAr?.trim() || 'مستخدم غير معروف')
  const { effectiveModules, effectiveActivityId } = useEffectiveBranchScope()
  const permissions = effectivePermissionsFor(currentUserId == null ? null : (appUsers.find(user => user.id === currentUserId) ?? { roleId: '' }), rolesWithOverrides(roleOverrides, customRoles, effectiveActivityId))
  const canDelete = permissions.has('sales.quotation.delete')
  const canConvert = effectiveModules.includes('contracting') && permissions.has('ops.activity.use')
  const toast = useToast()
  const printSwitches = usePrintSwitches()
  /* إعدادات الطباعة لعروض الأسعار — كالفاتورة تماماً (طلب المالك 2026-12-05): زر ⚙ بجوار الطباعة يفتح
     الإعدادات السريعة (ورق/لون/تذييل/مفاتيح إظهار/نمط A4)، و«المزيد» ينقل لقسم الطباعة كاملاً؛ القالب يُبدَّل من المعاينة الحية */
  const [printSettingsOpen, setPrintSettingsOpen] = useState(false)
  const cur = useMemo(
    () => (setup.countryCode && getCountry(setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' },
    [setup.countryCode],
  )
  const fmt = (m: number) => formatMinor(m, cur, false)
  /* ضريبة العمل الحقيقية (نمط فاتورة البيع): أسعار البنود صافية والضريبة تُحسب فوقها */
  const taxPolicy = resolveBusinessTax(setup.taxRegistrationStatus, setup.vatPercent)


  /* ─── عرض جديد ─── */
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<'quotation' | 'tender'>('quotation')
  const [titleAr, setTitleAr] = useState('')
  const [clientName, setClientName] = useState('')
  const [clientId, setClientId] = useState('') // ربط إداري بسجل العميل — لا أثر محاسبياً
  const [validUntil, setValidUntil] = useState('')
  const [qLines, setQLines] = useState<DraftLine[]>([])
  const [notes, setNotes] = useState('')
  const [winProb, setWinProb] = useState('50')
  const [bidBond, setBidBond] = useState('')
  /* §94-مراجعة (بلاغ المالك): فتح العرض المحفوظ وتعديله — لا إنشاء من جديد في كل مرة */
  const [editingQuote, setEditingQuote] = useState<Quotation | null>(null)
  /* §92: مسودات العروض بنفس مخزن الفواتير (kind='quotation') + مراجعة قبل الاعتماد */
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [draftId, setDraftId] = useState(() => newQuotationId())
  const [checksOpen, setChecksOpen] = useState(false)
  const [deleteFor, setDeleteFor] = useState<Quotation | null>(null)
  const [deleteReason, setDeleteReason] = useState('حذف عرض سعر')
  const quotationCommitPending = useRef(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const filteredQuotes = quotations.filter(q => (!statusFilter || q.status === statusFilter) && `${q.quoteNumber} ${q.titleAr} ${q.clientName}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const doDelete = async () => {
    if (!deleteFor || quotationCommitPending.current) return
    quotationCommitPending.current = true
    let committed = false
    try {
      await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        deleteQuotation(deleteFor.id, deleteFor.projectId ?? null, deleteReason, JSON.stringify(deleteFor))
        committed = true
      })
      setDeleteFor(null)
      toast.show('حُذف عرض السعر — لم تتغير الأرصدة أو القيود المحاسبية')
    } catch (e) {
      if (committed) setDeleteFor(null)
      toast.show(committed ? 'حُذف العرض محلياً لكن تعذر تأكيد الحفظ — راجع الحالة قبل المحاولة مجدداً' : (e as Error).message, 'error')
    } finally { quotationCommitPending.current = false }
  }

  const openNew = () => {
    setDraftId(newQuotationId())
    setKind('quotation'); setTitleAr(''); setClientName(''); setClientId('')
    const d = new Date(); d.setMonth(d.getMonth() + 1)
    setValidUntil(todayLocalIso(d))
    setQLines([{ key: newQuotationId(), nameAr: '', descriptionAr: '', qty: '1', unitAr: 'مقطوعية', unitPrice: '', estCost: '', vat: String(taxPolicy.effectivePercent), incl: false }])
    setNotes(''); setWinProb('50'); setBidBond(''); setEditingQuote(null); setOpen(true)
  }

  /** فتح عرض محفوظ للمراجعة والتعديل — يُحمَّل بالمحرر بنفس قيمه (رقمه وحالته لا يتغيران) */
  const openEdit = (q: Quotation) => {
    setDraftId(newQuotationId())
    setEditingQuote(q)
    setKind(q.kind); setTitleAr(q.titleAr); setClientName(q.clientName); setClientId(q.clientId != null ? String(q.clientId) : '')
    setValidUntil(q.validUntil); setNotes(q.notes ?? ''); setWinProb(String(q.winProbability)); setBidBond(q.bidBondMinor ? String(q.bidBondMinor / 10 ** cur.decimals) : '')
    setQLines(q.lines.map((l) => ({ key: newQuotationId(), nameAr: l.nameAr, descriptionAr: l.descriptionAr, qty: String(l.qty), unitAr: l.unitAr, unitPrice: String(l.unitPriceMinor / 10 ** cur.decimals), estCost: String(l.estCostMinor / 10 ** cur.decimals), vat: String(l.vatPercent ?? 0), incl: !!l.taxIncluded })))
    setOpen(true)
  }

  const safeMinor = (v: string) => { try { return toMinor(v || '0', cur.decimals) } catch { return 0 } }
  const validMinor = (v: string) => { try { return toMinor(v || '0', cur.decimals) >= 0 } catch { return false } }
  const parsedLines: QuotationLine[] = qLines
    .filter((l) => l.descriptionAr.trim() && Number(l.qty) > 0)
    .map((l) => ({
      nameAr: l.nameAr.trim() || l.descriptionAr.trim().slice(0, 40),
      descriptionAr: l.descriptionAr.trim(),
      qty: Number(l.qty),
      unitAr: l.unitAr,
      unitPriceMinor: safeMinor(l.unitPrice),
      estCostMinor: safeMinor(l.estCost),
      vatPercent: Math.min(100, Math.max(0, l.vat.trim() === '' || !Number.isFinite(Number(l.vat)) ? taxPolicy.effectivePercent : Number(l.vat))),
      taxIncluded: !!l.incl,
    }))
  const draftTax = quotationTotals(parsedLines)
  const draftTotal = draftTax.netMinor
  const draftEstCost = quotationEstCost(parsedLines)

  /* §92: أخطاء النواة نفسها (validateQuotation — لا ازدواج منطق) + فحوص الواجهة */
  const quoteIssues: PrePostIssue[] = [
    ...validateQuotation({ titleAr, clientName, clientId: clientId ? Number(clientId) : null, lines: parsedLines }).map((text) => ({ id: `core:${text}`, level: 'blocking' as const, text })),
    ...(validUntil && validUntil < todayLocalIso()
      ? [{ id: 'expired', level: 'blocking' as const, text: 'صلاحية العرض انتهت — حدّث «ساري حتى» قبل الاعتماد', focus: 'input[type="date"]' }]
      : []),
    ...qLines.filter((l) => l.descriptionAr.trim() && (!Number.isFinite(Number(l.qty)) || Number(l.qty) <= 0)).map((l) => ({
      id: `qty:${l.key}`, level: 'blocking' as const, text: `كمية البند «${l.nameAr || l.descriptionAr.slice(0, 30)}» يجب أن تكون أكبر من صفر`,
    })),
    ...qLines.filter((l) => l.descriptionAr.trim() && Number(l.qty) > 0 && (!validMinor(l.unitPrice) || !validMinor(l.estCost))).map((l) => ({
      id: `amount:${l.key}`, level: 'blocking' as const, text: `سعر أو تكلفة البند «${l.nameAr || l.descriptionAr.slice(0, 30)}» غير صالح أو خارج النطاق الآمن`,
    })),
    ...qLines.filter((l) => l.descriptionAr.trim() && Number(l.qty) > 0 && (l.vat.trim() === '' || !Number.isFinite(Number(l.vat)) || Number(l.vat) < 0 || Number(l.vat) > 100)).map((l) => ({
      id: `vat:${l.key}`, level: 'blocking' as const, text: `نسبة ضريبة البند «${l.nameAr || l.descriptionAr.slice(0, 30)}» مطلوبة وبين 0 و100٪`,
    })),
    ...qLines.filter((l) => l.descriptionAr.trim() && Number(l.qty) > 0 && safeMinor(l.unitPrice) === 0).map((l) => ({
      id: `price:${l.key}`, level: 'warning' as const, text: `البند «${l.nameAr || l.descriptionAr.slice(0, 30)}» بسعر صفر — عرض مجاني؟`,
    })),
    ...(notes.trim() === '' ? [{ id: 'terms', level: 'warning' as const, text: 'لا شروط مكتوبة — الشروط تحمي هامش العرض عند التفاوض' }] : []),
  ]
  const blockingCount = quoteIssues.filter((issue) => issue.level === 'blocking').length

  const saveDraft = () => {
    const draft = upsertAdvancedInvoiceDraft({
      id: draftId, kind: 'quotation',
      name: `مسودة ${kind === 'tender' ? 'مناقصة' : 'عرض'} — ${titleAr.trim() || clientName.trim() || 'بلا عنوان'}`,
      payload: JSON.stringify({ kind, titleAr, clientName, clientId, validUntil, qLines, notes, winProb, bidBond, editingQuoteId: editingQuote?.id ?? null }),
    })
    toast.show(`حُفظت المسودة محلياً ${new Date(draft.updatedAt).toLocaleTimeString('ar-EG')} ✓`)
  }
  const applyDraft = (draft: AdvancedInvoiceDraft) => {
    try {
      const d = JSON.parse(draft.payload)
      if (!d || typeof d !== 'object' || !Array.isArray(d.qLines) || d.qLines.some((line: DraftLine) => !line || typeof line.key !== 'string' || typeof line.nameAr !== 'string' || typeof line.descriptionAr !== 'string' || typeof line.qty !== 'string' || typeof line.unitAr !== 'string' || typeof line.unitPrice !== 'string' || typeof line.estCost !== 'string' || typeof line.vat !== 'string' || (line.incl != null && typeof line.incl !== 'boolean'))) throw new Error('تعذر قراءة المسودة المحفوظة')
      let original: Quotation | null = null
      if (d.editingQuoteId != null) {
        if (!Number.isSafeInteger(d.editingQuoteId) || d.editingQuoteId <= 0) throw new Error('مرجع عرض المسودة غير صالح')
        original = quotations.find(q => q.id === d.editingQuoteId) ?? null
        if (!original || original.projectId != null) throw new Error('العرض المرتبط بالمسودة غير متاح أو تحوّل إلى مشروع — لم تُفتح المسودة ولم يتغير أي عرض')
      }
      // المسودات القديمة لم تحفظ هوية العرض: تُفتح كعرض جديد لا فوق العرض الحالي.
      setEditingQuote(original); setDraftId(draft.id)
      setKind(d.kind === 'tender' ? 'tender' : 'quotation'); setTitleAr(typeof d.titleAr === 'string' ? d.titleAr : ''); setClientName(typeof d.clientName === 'string' ? d.clientName : ''); setClientId(typeof d.clientId === 'string' ? d.clientId : '')
      setValidUntil(typeof d.validUntil === 'string' ? d.validUntil : ''); setQLines(d.qLines); setNotes(typeof d.notes === 'string' ? d.notes : ''); setWinProb(typeof d.winProb === 'string' ? d.winProb : '50'); setBidBond(typeof d.bidBond === 'string' ? d.bidBond : '')
      setOpen(true)
      toast.show(Object.prototype.hasOwnProperty.call(d, 'editingQuoteId') ? 'استُعيدت المسودة — أكمل واعتمد العرض ✓' : 'مسودة قديمة بلا مرجع للعرض الأصلي؛ ستُحفظ كعرض جديد، راجع نسب الضريبة قبل الاعتماد')
    } catch (e) { toast.show((e as Error).message || 'تعذر قراءة المسودة المحفوظة', 'error') }
  }

  const save = () => {
    /* §92: مراجعة قبل الاعتماد — المانع يفتح لوحة الأخطاء بدل رسالة واحدة مبعثرة (نمط الفاتورة) */
    if (blockingCount > 0) { setChecksOpen(true); return }
    try {
      if (editingQuote) {
        const q = updateQuotation(editingQuote.id, { kind, clientName, clientId: clientId ? Number(clientId) : null, titleAr, validUntil, lines: parsedLines, notes: notes.trim(), winProbability: Number(winProb) || 0, bidBondMinor: bidBond ? toMinor(bidBond, cur.decimals) : 0 })
        toast.show(`عُدّل ${q.kind === 'tender' ? 'ملف المناقصة' : 'عرض السعر'} ${q.quoteNumber} — الإجمالي الآن ${fmt(quotationTotals(q.lines).grossMinor)} ✅`)
      } else {
        const q = addQuotation({ kind, clientName, clientId: clientId ? Number(clientId) : null, titleAr, validUntil, lines: parsedLines, notes: notes.trim(), winProbability: Number(winProb) || 0, bidBondMinor: bidBond ? toMinor(bidBond, cur.decimals) : 0 })
        toast.show(`سُجل ${q.kind === 'tender' ? 'ملف المناقصة' : 'عرض السعر'} ${q.quoteNumber} — الإجمالي ${fmt(quotationTotals(q.lines).grossMinor)} ✅`)
      }
    } catch (e) { toast.show((e as Error).message, 'error'); return }
    // الحفظ نجح بالفعل؛ فشل تنظيف المسودة لا يجوز إظهاره كفشل حفظ يدفع لإعادة الإنشاء.
    try { deleteAdvancedInvoiceDraft(draftId) } catch { toast.show('حُفظ العرض، لكن تعذّر حذف مسودته؛ احذفها يدوياً قبل استخدامها مجدداً', 'error') }
    setEditingQuote(null)
    setOpen(false)
  }

  /* معاينة وطباعة العرض بنفس محرك قوالب الفواتير (طلب المالك: شكل مطابق للفاتورة) */
  const runtimeBranchId = (record: unknown) => {
    if (!record || typeof record !== 'object') return undefined
    const value = (record as { branchId?: unknown }).branchId
    return typeof value === 'number' || typeof value === 'string' ? value : undefined
  }
  const currentQuotePrintRecord = () => {
    const linkedCustomer = clientId ? customers.find((c) => c.id === Number(clientId)) : undefined
    return {
      ...(editingQuote ?? {}),
      branchId: runtimeBranchId(editingQuote) ?? runtimeBranchId(linkedCustomer),
    }
  }
  /* المعاينة الحية: الموديل يُبنى بإعدادات اللحظة وrebuild يعيد بناءه كاملاً —
       فيتحدث التذييل (ملاحظات + تذييل الإعدادات) وكل حقول الإعدادات فوراً */
    /* بيانات العميل في المطبوع: اسمه ثم سطور بياناته الممتلئة فقط (جوال/عنوان/رقم ضريبي/سجل/مسؤول التواصل…)
       من بطاقته ولقطة الربط — بلا نص «عند الربط <تاريخ>» ولا تسمية حقل فارغ؛ ولا صف «طريقة الدفع» لعرض لا يُدفع */
    const draftCustomer = customers.find((c) => c.id === Number(clientId))
    const draftContactHistory = editingQuote && (editingQuote.clientId ?? null) === (clientId ? Number(clientId) : null) ? editingQuote.customerContactHistory : undefined
    const buildPrintModel = () => buildSimpleDocModel({
      docTitle: kind === 'tender' ? 'مذكرة تسعير مناقصة' : 'عرض سعر',
      invoiceNumber: editingQuote?.quoteNumber ?? 'مسودة',
      refCode: editingQuote ? 'QT' : 'DRAFT',
      dateIso: editingQuote?.date ?? todayLocalIso(),
      partyLabel: clientName.trim() || draftCustomer?.nameAr || 'عميل غير محدد',
      customerLines: documentCustomerLines(draftCustomer, draftContactHistory, draftCustomer?.id ?? null),
      paymentLabel: '',
      meta: [
        { label: 'عنوان الأعمال', value: titleAr.trim() },
        { label: 'ساري حتى', value: validUntil.trim() || '—' },
      ],
      rows: parsedLines.map((l) => ({ nameAr: `${l.nameAr} — ${l.descriptionAr}`, qty: l.qty, unitPriceMinor: l.unitPriceMinor, totalMinor: Math.round(l.qty * l.unitPriceMinor) })),
      totalMinor: draftTax.grossMinor,
      /* عرض السعر ليس مستند تحصيل: بلا «مدفوع/متبقي» إطلاقاً (بلاغ المالك) */
      paidMinor: draftTax.grossMinor,
      operatorName,
      settings: resolveDocumentPrintSettings(currentQuotePrintRecord()).receipt,
      extraFooter: notes.trim() || undefined,
      tax: { label: 'الضريبة', minor: draftTax.taxMinor, baseMinor: draftTax.netMinor },
    })
    const openLiveDraft = useLivePrintPreview((template: InvoiceTemplate) => {
      if (!parsedLines.length) throw new Error('أضف بنوداً قبل المعاينة')
      const r = resolveDocumentPrintSettings(currentQuotePrintRecord()).receipt
      return buildModelHtml(buildPrintModel(), cur, r, template)
    })
    const printDraft = (template: InvoiceTemplate, previewOnly = false) => {
      if (!parsedLines.length) return toast.show('أضف بنوداً قبل المعاينة', 'error')
      const model = buildPrintModel()
      const live = resolveDocumentPrintSettings(currentQuotePrintRecord()).receipt
      if (previewOnly || !printSwitches.silentPrint) { openLiveDraft(template, { wide: template !== 'thermal', title: template !== 'thermal' ? 'معاينة العرض قبل الطباعة' : 'معاينة الإيصال' }); return }
      printModelWithTemplate(model, cur, live, template, {
        resolveSettings: () => resolveDocumentPrintSettings(currentQuotePrintRecord()).receipt,
      })
  }

  /** طباعة عرض/مناقصة محفوظة من القائمة — قالب A4 كالفاتورة (بلاغ المالك: «لا يوجد زر طباعة») */
  const quotationModel = (q: Quotation) => {
    const t = quotationTotals(q.lines)
    const customer = customers.find((c) => c.id === q.clientId)
    return buildSimpleDocModel({
      docTitle: q.kind === 'tender' ? 'مذكرة تسعير مناقصة' : 'عرض سعر',
      invoiceNumber: q.quoteNumber,
      refCode: 'QT',
      dateIso: q.date,
      partyLabel: q.clientName,
      // لقطة الربط للتواصل (القرار الموثّق) + بيانات الهوية الرسمية من البطاقة — الحقول الممتلئة فقط
      customerLines: documentCustomerLines(customer, q.customerContactHistory, q.clientId),
      paymentLabel: '',
      meta: [
        { label: 'عنوان الأعمال', value: q.titleAr?.trim() ?? '' },
        { label: 'ساري حتى', value: q.validUntil || '—' },
      ],
      rows: q.lines.map((l) => ({ nameAr: `${l.nameAr} — ${l.descriptionAr}`, qty: l.qty, unitPriceMinor: l.unitPriceMinor, totalMinor: Math.round(l.qty * l.unitPriceMinor) })),
      totalMinor: t.grossMinor,
      paidMinor: t.grossMinor,
      operatorName,
      settings: resolveDocumentPrintSettings(q).receipt,
      extraFooter: q.notes?.trim() || undefined,
      tax: { label: 'الضريبة', minor: t.taxMinor, baseMinor: t.netMinor },
    })
  }
  const openLiveSaved = useLivePrintPreview((args: { id: number; template: InvoiceTemplate }) => {
    const q = useDataStore.getState().quotations.find((row) => row.id === args.id)
    if (!q) throw new Error('العرض لم يعد متاحاً في الفرع')
    return buildModelHtml(quotationModel(q), cur, resolveDocumentPrintSettings(q).receipt, args.template)
  })
  /* قالب الطباعة A4 كالفاتورة (قرار البوابة: «الطباعة من القائمة: نموذج A4 كامل») لا الحراري — وكل إعدادات
     المستند/الفرع (النمط/اللون/اللوجو/المفاتيح/التذييل) تُقرأ لحظة البناء؛ والمعاينة الحية تتيح تبديل القالب (A5/مضغوط/ضريبي) */
  const quoteTemplate = (): InvoiceTemplate => 'a4'
  const previewQuotation = (q: Quotation, template: InvoiceTemplate = quoteTemplate()) => {
    openLiveSaved({ id: q.id, template }, { wide: template !== 'thermal', title: template !== 'thermal' ? `معاينة ${q.quoteNumber} قبل الطباعة` : 'معاينة الإيصال' })
  }
  const printQuotation = (q: Quotation, template: InvoiceTemplate = quoteTemplate()) => {
    const model = quotationModel(q)
    const live = resolveDocumentPrintSettings(q).receipt
    if (!printSwitches.silentPrint) {
      openLiveSaved({ id: q.id, template }, { wide: template !== 'thermal', title: template !== 'thermal' ? `معاينة ${q.quoteNumber} قبل الطباعة` : 'معاينة الإيصال' })
      return
    }
    printModelWithTemplate(model, cur, live, template, {
      resolveSettings: () => resolveDocumentPrintSettings(q).receipt,
    })
  }

  const transition = (q: Quotation, status: 'submitted' | 'won' | 'lost') => {
    try {
      setQuotationStatus(q.id, status)
      toast.show(status === 'won' ? `🏆 فاز ${q.quoteNumber}${canConvert ? ' — حوّله لمشروع الآن' : ''}` : status === 'lost' ? 'سُجل كخاسر' : 'عُلّم كمُقدَّم ✓')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  const [convertFor, setConvertFor] = useState<Quotation | null>(null)
  const [convRetention, setConvRetention] = useState('5')
  const doConvert = async () => {
    if (!convertFor || quotationCommitPending.current) return
    quotationCommitPending.current = true
    let committed = false
    try {
      const p = await withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
        const live = useDataStore.getState().quotations.find(q => q.id === convertFor.id)
        if (!live || JSON.stringify(live) !== JSON.stringify(convertFor)) throw new Error('تغير العرض منذ المعاينة — راجعه قبل التحويل')
        const result = convertQuotationToProject(convertFor.id, Number(convRetention) || 0)
        committed = true
        return result
      })
      toast.show(`🏗️ أُنشئ المشروع ${p.code} من ${convertFor.quoteNumber} — تابعه في «المشروعات والمستخلصات»`)
      setConvertFor(null)
    } catch (e) {
      if (committed) setConvertFor(null)
      toast.show(committed ? 'أُنشئ المشروع محلياً لكن تعذر تأكيد الحفظ — راجع الحالة قبل إعادة التحويل' : (e as Error).message, 'error')
    } finally { quotationCommitPending.current = false }
  }

  /* ════ محرر المستند (نفس هيئة الفاتورة — طلب المالك ㉘) ════ */
  if (open) {
    const selectedClient = customers.find((c) => c.id === Number(clientId))
    const margin = draftTotal - draftEstCost
    return (
      <div data-quotation-doc-editor>
        <InvoicePOSFrame
          kind="sale"
          modeLabel={kind === 'tender' ? 'مناقصة' : 'عرض سعر'}
          currencyLabel={`${cur.code} · ${cur.symbol}`}
          dateLabel={editingQuote?.date ?? todayLocalIso()}
          branchLabel={resolveDocumentPrintSettings(currentQuotePrintRecord()).setup.shopName ?? ''}
          userLabel={operatorName}
          activityLabel={setup.activityId ?? 'نشاط عام'}
          documentNumber={editingQuote ? editingQuote.quoteNumber : "QT-DRAFT"}
          onBack={() => { setOpen(false); setEditingQuote(null) }}
          onNavigate={() => { /* لا تنقل أثناء التحرير */ }}
          onPartySearch={() => document.getElementById('quotation-client-field')?.focus()}
          onItemSearch={() => document.getElementById('quotation-first-line')?.focus()}
          onSaveDraft={saveDraft}
          onRestoreDraft={() => setDraftsOpen(true)}
          onOpenPrintSettings={() => setPrintSettingsOpen(true)}
          onPrint={() => printDraft(quoteTemplate(), true)}
          onExportPdf={() => { toast.show('اختر «حفظ كـ PDF» في وجهة الطباعة 🖨️'); printDraft(quoteTemplate()) }}
          onWhatsappPdf={() => { if (!parsedLines.length) return toast.show('أضف بنوداً قبل الإرسال', 'error'); const ds = resolveDocumentPrintSettings(currentQuotePrintRecord()); shareDocPdfViaWhatsapp({ model: buildPrintModel(), cur, settings: ds.receipt, docLabel: kind === 'tender' ? 'مذكرة تسعير مناقصة' : 'عرض سعر', docNumber: editingQuote?.quoteNumber ?? 'مسودة', partyPhone: selectedClient?.phone ?? '', countryCode: ds.setup.countryCode, shopName: ds.setup.shopName, toast }) }}
          onPost={save}
          headerFields={
            <>
              <Field label="نوع المستند">
                <QuickSelect className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as 'quotation' | 'tender')} aria-label="نوع المستند">
                  <option value="quotation">عرض سعر</option>
                  <option value="tender">مناقصة / عطاء</option>
                </QuickSelect>
              </Field>
              <Field label="عنوان الأعمال *" icon={<FileText size={11} />}>
                <input id="quotation-first-line" className={inputCls} value={titleAr} onChange={(e) => setTitleAr(e.target.value)} placeholder="تشطيب فيلا — الدور الأول…" />
              </Field>
              <Field label="العميل المسجَّل *" hint="عرض السعر دائماً لعميل من سجل العملاء — لا جهة خارج السجل">
                <div id="quotation-client-field" className="invoice-doc-infield flex gap-1">
                  <input className={inputCls} value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="اسم الجهة كما في السجل" aria-label="اسم العميل" />
                  <CustomerQuickPicker parties={customers} value={clientId ? Number(clientId) : 0} onChange={(id) => { setClientId(id ? String(id) : ''); const c = useDataStore.getState().customers.find((x) => x.id === id); if (c) setClientName(c.nameAr) }} label="بحث العميل المسجَّل" cashValue={0} cashLabel="اختر عميلاً" />
                </div>
              </Field>
              <Field label="ساري حتى *">
                <input type="date" aria-label="ساري حتى" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className={inputCls} dir="ltr" />
              </Field>
              <Field label="احتمالية الفوز ٪" hint="أساس القيمة المتوقعة">
                <input value={winProb} onChange={(e) => setWinProb(e.target.value)} inputMode="numeric" className={inputCls} />
              </Field>
              {kind === 'tender' && (
                <Field label={`التأمين الابتدائي (${cur.symbol})`} hint="للمتابعة — إصداره من خطابات الضمان">
                  <input value={bidBond} onChange={(e) => setBidBond(e.target.value)} inputMode="decimal" className={inputCls} />
                </Field>
              )}
            </>
          }
          partyMeta={
            <div className="invoice-doc-partymeta">
              <span>النوع: <b>{kind === 'tender' ? '🏛️ مناقصة' : '📄 عرض سعر'}</b></span>
              <span>العميل: <b>{clientName.trim() || 'غير محدد'}</b></span>
              <span>الربط: <b>{selectedClient ? `${selectedClient.nameAr} — عميل مسجَّل ✓` : '⚠️ اختر عميلاً مسجلاً قبل الاعتماد'}</b></span>
              <CustomerProfileSummary profile={selectedClient} />
              {editingQuote && (editingQuote.clientId ?? null) === (clientId ? Number(clientId) : null) ? <DocumentContactSummary history={editingQuote.customerContactHistory} customerId={editingQuote.clientId} /> : <span>بيانات التواصل التاريخية تُسجل عند حفظ الربط الجديد.</span>}
              <span>الصلاحية: <b>{validUntil || '—'}</b></span>
              <span>البنود: <b>{parsedLines.length}</b></span>
            </div>
          }
        >
          <section className="invoice-shell invoice-reference-shell overflow-visible rounded-b-2xl border-x border-b border-slate-300 bg-white shadow-lg dark:border-slate-700 dark:bg-card-dark" data-quotation-lines>
            {/* بنود الأعمال — نفس جدول بنود الفاتورة هيئةً وقياساً */}
            <div className="invoice-lines-panel min-w-0 overflow-visible border-b border-slate-200 bg-white dark:border-slate-700 dark:bg-card-dark">
              <div className="invoice-lines-toolbar flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-l from-slate-500/10 to-transparent p-3 dark:border-slate-700">
                <div className="invoice-lines-toolbar-title"><b>بنود الأعمال</b><small>بند لكل سطر — الاسم والوصف والوحدة والكمية وسعر الوحدة</small></div>
                <div className="invoice-lines-kpis">
                  <span className="invoice-lines-count">{parsedLines.length} بند</span>
                  <span className="invoice-lines-weight">الصافي {fmt(draftTax.netMinor)} {cur.symbol}</span>
                </div>
                <Btn variant="soft" onClick={() => setQLines((l) => [...l, { key: newQuotationId(), nameAr: '', descriptionAr: '', qty: '1', unitAr: 'مقطوعية', unitPrice: '', estCost: '', vat: String(taxPolicy.effectivePercent), incl: false }])}><Plus size={14} /> بند</Btn>
              </div>
              <div className="overflow-x-auto">
                {/* تنقل الفاتورة نفسه: أسهم بين الخلايا والسطور + Enter متسلسل (بلاغ المالك) */}
                <table className="invoice-lines-table w-full table-fixed text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/60">
                    <tr className="text-[10.5px] font-black text-slate-500">
                      <th className="w-9 px-1 py-2 text-center">#</th>
                      <th className="w-[9rem] px-1 py-2 text-center">اسم البند</th>
                      <th className="px-1 py-2 text-center">الوصف التفصيلي</th>
                      <th className="w-[5rem] px-1 py-2 text-center">الوحدة</th>
                      <th className="w-[5.5rem] px-1 py-2 text-center">الكمية</th>
                      <th className="w-[7rem] px-1 py-2 text-center">سعر الوحدة</th>
                      <th className="w-[5.5rem] px-1 py-2 text-center">الضريبة ٪</th>
                      <th className="w-[4rem] px-1 py-2 text-center">شاملة</th>
                      <th className="w-[8rem] px-1 py-2 text-center">إجمالي البند</th>
                      <th className="w-[4rem] px-1 py-2 text-center"></th>
                    </tr>
                  </thead>
                  <tbody onKeyDown={gridArrowNavigation}>
                    {qLines.map((l, i) => {
                      const lineTotal = Math.round((Number(l.qty) || 0) * safeMinor(l.unitPrice))
                      return (
                        <tr key={l.key} className="border-t border-slate-100 dark:border-slate-800">
                          <td className="p-1 text-center text-[11px] font-mono text-slate-400">{i + 1}</td>
                          <td className="p-1"><input className={inputCls} value={l.nameAr} onChange={(e) => setQLines((arr) => arr.map((x) => (x.key === l.key ? { ...x, nameAr: e.target.value } : x)))} placeholder="حفر وأساسات" /></td>
                          <td className="p-1"><input className={inputCls} value={l.descriptionAr} onChange={(e) => setQLines((arr) => arr.map((x) => (x.key === l.key ? { ...x, descriptionAr: e.target.value } : x)))} placeholder="حفر حتى منسوب التأسيس مع نقل المخلفات…" /></td>
                          <td className="p-1">
                            <QuickSelect value={l.unitAr} onChange={(e) => setQLines((arr) => arr.map((x) => (x.key === l.key ? { ...x, unitAr: e.target.value } : x)))} className={inputCls}>
                              {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                            </QuickSelect>
                          </td>
                          <td className="p-1"><input className={`${inputCls} invoice-cell-input`} dir="ltr" value={l.qty} onChange={(e) => setQLines((arr) => arr.map((x) => (x.key === l.key ? { ...x, qty: e.target.value } : x)))} onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); const price = e.currentTarget.closest('tr')?.querySelectorAll<HTMLInputElement>('input')[3]; price?.focus(); price?.select() }} type="number" inputMode="decimal" step="any" min={0} /></td>
                          <td className="p-1"><input className={`${inputCls} invoice-cell-input`} dir="ltr" value={l.unitPrice} onChange={(e) => setQLines((arr) => arr.map((x) => (x.key === l.key ? { ...x, unitPrice: e.target.value } : x)))} onKeyDown={(e) => {
                            if (e.key !== 'Enter') return
                            e.preventDefault()
                            const tbody = e.currentTarget.closest('tbody')
                            const nextRow = e.currentTarget.closest('tr')?.nextElementSibling as HTMLTableRowElement | null
                            const nextQty = nextRow?.querySelectorAll<HTMLInputElement>('input')[2]
                            if (nextQty) { nextQty.focus(); nextQty.select(); return }
                            /* آخر سطر: Enter يضيف سطراً جديداً وينزل لاسم البند (انسيابية الفاتورة) */
                            setQLines((arr) => [...arr, { key: newQuotationId(), nameAr: '', descriptionAr: '', qty: '1', unitAr: 'مقطوعية', unitPrice: '', estCost: '', vat: String(taxPolicy.effectivePercent), incl: false }])
                            requestAnimationFrame(() => { const rows = tbody?.querySelectorAll<HTMLTableRowElement>('tr') ?? []; const last = rows[rows.length - 1]; const name = last?.querySelectorAll<HTMLInputElement>('input')[0]; name?.focus() })
                          }} type="number" inputMode="decimal" step="any" min={0} /></td>
                          <td className="p-1"><input className={`${inputCls} invoice-cell-input`} dir="ltr" type="number" min={0} max={100} step="any" aria-label={`ضريبة البند ${i + 1}`} value={l.vat} onChange={(e) => setQLines((arr) => arr.map((x) => x.key === l.key ? { ...x, vat: e.target.value } : x))} /></td>
                          <td className="p-1 text-center"><input type="checkbox" aria-label={`سعر البند ${i + 1} شامل الضريبة`} checked={!!l.incl} onChange={(e) => setQLines((arr) => arr.map((x) => x.key === l.key ? { ...x, incl: e.target.checked } : x))} /></td>
                          <td className="p-1"><div className="invoice-table-total font-mono">{lineTotal > 0 ? fmt(lineTotal) : '—'}</div></td>
                          <td className="p-1">
                            <div className="invoice-doc-rowtools">
                              <button type="button" className="doc-row-delete" aria-label="حذف البند" title="حذف هذا البند" onClick={() => setQLines((arr) => arr.filter((x) => x.key !== l.key))}><Trash2 size={13} /></button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                    {qLines.length === 0 && (
                      <tr><td colSpan={10} className="p-6 text-center text-[12px] text-slate-400">لا بنود بعد — أضف أول بند أعمال من زر «بند»</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* اللوحات الثلاث: الشروط · التكلفة التقديرية · الإجماليات — نفس تخطيط الفاتورة */}
            <section className="invoice-totals-footer">
              <div className="invoice-doc-panel" data-quotation-notes>
                <div className="invoice-doc-panel-head"><b>الشروط والملاحظات</b><small>تُطبع في نسخة العميل</small></div>
                <div className="invoice-doc-panel-body">
                  <div className="invoice-doc-quick">
                    {QUOTE_TERMS.map((term) => (
                      <button key={term} type="button" onClick={() => setNotes(notes.trim() ? `${notes.trim()}\n${term}` : term)}>+ {term}</button>
                    ))}
                  </div>
                  <textarea className={`${inputCls} invoice-doc-termsbox`} value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="شروط العرض" placeholder="شروط العرض — تظهر في النسخة المطبوعة" />
                </div>
              </div>
              <div className="invoice-doc-panel" data-quotation-estimate>
                <div className="invoice-doc-panel-head"><b>التكلفة التقديرية</b><small>أساس الموازنة عند الفوز</small></div>
                <div className="invoice-doc-panel-body space-y-2">
                  {qLines.map((l) => safeMinor(l.estCost) > 0 && (
                    <div key={l.key} className="flex items-center justify-between text-[11.5px]">
                      <span className="truncate">{l.nameAr || l.descriptionAr.slice(0, 30) || `بند ${qLines.indexOf(l) + 1}`}</span>
                      <span className="font-mono">{fmt(Math.round((Number(l.qty) || 0) * safeMinor(l.estCost)))}</span>
                    </div>
                  ))}
                  <div className="invoice-doc-sum-row is-strong"><span>إجمالي التكلفة التقديرية</span><i /><b className="font-mono">{fmt(draftEstCost)} {cur.symbol}</b></div>
                  <div className={`invoice-doc-sum-row${margin < 0 ? ' is-minus' : ''}`}><span>هامش متوقع</span><i /><b className="font-mono">{fmt(margin)}</b></div>
                </div>
              </div>
              <div className="invoice-doc-panel" data-quotation-totals>
                <div className="invoice-doc-panel-head"><b>إجماليات العرض</b><small>{kind === 'tender' ? 'مذكرة تسعير مناقصة' : 'عرض سعر'}</small></div>
                <div className="invoice-doc-panel-body">
                  <div className="invoice-doc-sum-row" data-quotation-sum-net><span>الإجمالي</span><i /><b className="font-mono">{fmt(draftTax.netMinor)}</b></div>
                  <div className="invoice-doc-sum-row" data-quotation-sum-tax><span>الضريبة</span><i /><b className="font-mono">{fmt(draftTax.taxMinor)}</b></div>
                  <div className="invoice-doc-sum-row is-strong" data-quotation-sum-gross><span>الإجمالي بالضريبة</span><i /><b className="font-mono">{fmt(draftTax.grossMinor)} {cur.symbol}</b></div>
                </div>
              </div>
            </section>
          </section>
                  </InvoicePOSFrame>

        {/* §92: مسودات العروض بنفس منظومة الفواتير + لوحة المراجعة قبل الاعتماد */}
        <InvoiceDraftsModal open={draftsOpen} onClose={() => setDraftsOpen(false)} kind="quotation" drafts={advancedInvoiceDrafts} currency={cur} currentDraftId={draftId} onPick={applyDraft} onDelete={deleteAdvancedInvoiceDraft} />
        <PrePostChecks issues={quoteIssues} open={checksOpen} onClose={() => setChecksOpen(false)} />
        <PrintSettingsPopup open={printSettingsOpen} onClose={() => setPrintSettingsOpen(false)} wide={!printSwitches.cashierPrint} />
      </div>
    )
  }

  /* ════ قائمة العروض ════ */
  return (
    <div className="space-y-4">
      <div className="anim-up flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><FileText className="w-6 h-6 text-orange-500" /> عروض الأسعار والمناقصات</h1>
        <div className="flex items-center gap-2">
          <Btn variant="ghost" onClick={() => setPrintSettingsOpen(true)} data-quotation-print-settings title="إعدادات الطباعة السريعة — ورق/لون/تذييل/مفاتيح إظهار ونمط A4، والمزيد من قسم الطباعة">
            <Settings2 size={15} /> إعدادات الطباعة
          </Btn>
          <Btn onClick={openNew}><Plus size={15} /> عرض / مناقصة</Btn>
        </div>
      </div>

      <div className="flex flex-wrap gap-2" data-quotation-filters>
        <input aria-label="بحث عروض الأسعار" placeholder="بحث برقم العرض أو العنوان أو العميل" className={`${inputCls} max-w-md`} value={search} onChange={e => setSearch(e.target.value)} />
        <QuickSelect aria-label="حالة عرض السعر" className={`${inputCls} max-w-xs`} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="">كل الحالات</option>
          {Object.entries(QUOTATION_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label.nameAr}</option>)}
        </QuickSelect>
        <span className="text-xs text-slate-500 self-center">{filteredQuotes.length} من {quotations.length} عرض</span>
      </div>
      {quotations.length > 0 && filteredQuotes.length === 0 && <p role="status">لا عروض مطابقة للبحث أو الحالة المحددة</p>}
      {quotations.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800">
            <EmptyState icon="📋" title="لا عروض أسعار بعد" sub="سجّل عرض سعر أو مناقصة ببنود الأعمال — مع إمكانية المعاينة والطباعة والتعديل والحذف الآمن" />
          </div>
        ) : (
        <>
          {(() => {
            const pipe = quotationPipeline(quotations)
            return pipe.submittedCount === 0 ? null : (
              <div className="anim-up grid grid-cols-3 gap-3">
                <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-4">
                  <div className="text-[11px] font-bold text-slate-400">عروض مقدمة قيد البت</div>
                  <div className="text-xl font-black text-slate-800 dark:text-white mt-1">{pipe.submittedCount}</div>
                </div>
                <div className="rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-4">
                  <div className="text-[11px] font-bold text-slate-400">قيمتها شاملة الضريبة</div>
                  <div className="text-xl font-black text-slate-800 dark:text-white mt-1">{fmt(pipe.submittedMinor)}</div>
                </div>
                <div className="rounded-2xl bg-orange-500/10 border border-orange-500/30 p-4">
                  <div className="text-[11px] font-bold text-orange-600 dark:text-orange-300">القيمة المتوقعة (× الاحتمالية)</div>
                  <div className="text-xl font-black text-orange-700 dark:text-orange-300 mt-1">{fmt(pipe.expectedMinor)}</div>
                </div>
              </div>
            )
          })()}
          <div className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-right text-[11px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
                  <th className="px-4 py-3 font-bold">العرض</th>
                  <th className="px-4 py-3 font-bold">الجهة</th>
                  <th className="px-4 py-3 font-bold">القيمة</th>
                  <th className="px-4 py-3 font-bold">ساري حتى</th>
                  <th className="px-4 py-3 font-bold">الحالة</th>
                  <th className="px-4 py-3 font-bold">الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {[...filteredQuotes].reverse().map((q, i) => {
                  const st = QUOTATION_STATUS_LABELS[q.status]
                  return (
                    <tr key={q.id} style={{ animationDelay: `${i * 25}ms` }} className="anim-in border-b border-slate-50 dark:border-slate-800/50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-800 dark:text-white">{q.quoteNumber} — {q.titleAr}</div>
                        <div className="text-[11px] text-slate-400">{q.kind === 'tender' ? '🏛️ مناقصة' : '📄 عرض سعر'} · {q.lines.length} بنداً · {q.date}{q.status === 'submitted' ? ` · فوز ${q.winProbability}٪` : ''}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300">{q.clientName}</td>
                      <td className="px-4 py-3 font-black text-slate-800 dark:text-white">{fmt(quotationTotals(q.lines).grossMinor)}</td>
                      <td className="px-4 py-3 text-[12px] text-slate-400">{q.validUntil}</td>
                      <td className="px-4 py-3">
                        <span className={`text-[11px] px-2 py-0.5 rounded-full font-bold ${
                          q.status === 'won' ? 'bg-emerald-500/10 text-emerald-600' : q.status === 'lost' ? 'bg-rose-500/10 text-rose-500' : q.status === 'submitted' ? 'bg-sky-500/10 text-sky-600' : 'bg-slate-500/10 text-slate-500'
                        }`}>{st.icon} {st.nameAr}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1 justify-end min-w-64">
                          <button onClick={() => previewQuotation(q)} title="معاينة عرض السعر" data-quotation-preview className="px-2 py-1.5 rounded-lg text-xs font-bold text-sky-600 bg-sky-500/10 flex items-center gap-1"><Eye size={15} /> معاينة</button>
                          {q.projectId == null ? (
                            <button onClick={() => openEdit(q)} title="فتح العرض وتعديله" data-quotation-open className="p-2 rounded-lg text-slate-400 hover:text-orange-600 hover:bg-orange-500/10 transition-all hover:scale-110"><Pencil size={15} /></button>
                          ) : (
                            <span title="العرض تحوّل لمشروع — بنوده جدول كميات المشروع؛ التعديل من المشروع" className="text-[10px] text-slate-400 px-1">🔒 مشروع</span>
                          )}
                          <button onClick={() => printQuotation(q)} title="طباعة العرض (A4)" data-quotation-print className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all hover:scale-110"><Printer size={15} /></button>
                          <button onClick={() => { const ds = resolveDocumentPrintSettings(q); shareDocPdfViaWhatsapp({ model: quotationModel(q), cur, settings: ds.receipt, docLabel: q.kind === 'tender' ? 'مذكرة تسعير مناقصة' : 'عرض سعر', docNumber: q.quoteNumber, partyPhone: customers.find((c) => c.id === q.clientId)?.phone ?? '', countryCode: ds.setup.countryCode, shopName: ds.setup.shopName, toast }) }} title="إرسال PDF واتساب" data-quotation-whatsapp className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all hover:scale-110"><WhatsappIcon size={15} /></button>
                          {q.status === 'draft' && (
                            <button onClick={() => transition(q, 'submitted')} title="تقديم العرض" className="p-2 rounded-lg text-slate-400 hover:text-sky-600 hover:bg-sky-500/10 transition-all hover:scale-110"><Send size={15} /></button>
                          )}
                          {q.status === 'submitted' && (
                            <>
                              <button onClick={() => transition(q, 'won')} title="فاز" className="p-2 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10 transition-all hover:scale-110"><Trophy size={15} /></button>
                              <button onClick={() => transition(q, 'lost')} title="خسر" className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 transition-all hover:scale-110"><XCircle size={15} /></button>
                            </>
                          )}
                          {canConvert && q.status === 'won' && q.projectId == null && (
                            <button onClick={() => { setConvertFor(q); setConvRetention('5') }} title="تحويل لمشروع" className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-orange-600 bg-orange-500/10 hover:bg-orange-500/20 transition-all flex items-center gap-1">
                              <ArrowLeftCircle size={13} /> حوّله مشروعاً
                            </button>
                          )}
                          <button onClick={() => { setDeleteFor(q); setDeleteReason('حذف عرض سعر') }} disabled={!canDelete} title={!canDelete ? 'تحتاج صلاحية حذف عروض الأسعار' : 'حذف عرض السعر'} data-quotation-delete className="px-2 py-1.5 rounded-lg text-xs font-bold text-rose-600 bg-rose-500/10 flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"><Trash2 size={15} /> حذف</button>
                          {q.projectId != null && (
                            <span className="text-[11px] px-2 py-1 rounded-lg bg-emerald-500/10 text-emerald-600 font-bold flex items-center gap-1"><CheckCircle2 size={12} /> مشروع {projects.find((p) => p.id === q.projectId)?.code}</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal open={!!deleteFor} onClose={() => setDeleteFor(null)} title="تأكيد حذف عرض السعر">
        {deleteFor && <div className="space-y-4">
          <p>هل تريد حذف العرض «{deleteFor.quoteNumber} — {deleteFor.titleAr}» للعميل «{deleteFor.clientName}»؟</p>
          <p className="text-sm text-slate-500">ستُحذف بيانات العرض غير المرحّل ويُحتفظ برقمه وسبب الحذف في سجل التدقيق. لن تُحذف أي قيود أو أرصدة.</p>
          {deleteFor.projectId != null && <p className="text-sm font-bold text-amber-700">لن يُحذف المشروع المرتبط. يُمنع حذف عرضه عند وجود حركة مالية أو ارتباط يحتاج مراجعة.</p>}
          <Field label="سبب الحذف"><input aria-label="سبب حذف عرض السعر" value={deleteReason} onChange={event => setDeleteReason(event.target.value)} className={inputCls} /></Field>
          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setDeleteFor(null)}>تراجع</Btn>
            <Btn onClick={() => void doDelete()} disabled={!deleteReason.trim()}><Trash2 size={15} /> تأكيد الحذف</Btn>
          </div>
        </div>}
      </Modal>
      {/* تحويل عرض فائز لمشروع */}
      <Modal open={!!convertFor} onClose={() => setConvertFor(null)} title={convertFor ? `🏗️ تحويل ${convertFor.quoteNumber} لمشروع` : ''}>
        {convertFor && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-orange-500/5 border border-orange-500/20 text-[13px] leading-relaxed">
              سيُنشأ مشروع باسم «<b>{convertFor.titleAr}</b>» للعميل «<b>{convertFor.clientName}</b>»
              بقيمة عقد <b>{fmt(quotationTotals(convertFor.lines).netMinor)} {cur.symbol}</b>
              <b>صافية بدون الضريبة</b> (ضريبة العرض {fmt(quotationTotals(convertFor.lines).taxMinor)} {cur.symbol} تُحصَّل مع المستخلصات وتُورَّد للدولة — لا تدخل العقد) —
              وتنتقل بنوده الـ{convertFor.lines.length}
              كاملةً إلى جدول كميات المشروع (بأسعارها الصافية وتكاليفها التقديرية) تمهيداً للمستخلصات ولوحة القيمة المكتسبة.
            </div>
            <Field label="نسبة محتجز ضمان الأعمال ٪" hint="تُخصم من كل مستخلص ويُفرج عنها عند التسليم">
              <input value={convRetention} onChange={(e) => setConvRetention(e.target.value)} inputMode="decimal" className={inputCls} dir="ltr" />
            </Field>
            <div className="flex justify-end gap-2">
              <Btn variant="ghost" onClick={() => setConvertFor(null)}>إلغاء</Btn>
              <Btn onClick={() => void doConvert()}>🏗️ إنشاء المشروع</Btn>
            </div>
          </div>
        )}
      </Modal>
      <PrintSettingsPopup open={printSettingsOpen} onClose={() => setPrintSettingsOpen(false)} wide={!printSwitches.cashierPrint} />
    </div>
  )
}
