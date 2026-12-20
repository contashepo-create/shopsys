/**
 * سندات التسليم — طلب المالك 2026-12-06 (القسم الثاني من الطلب).
 *
 * **ما السند:** مستند توثيقي يقرّ بالتسليم الفعلي للبضاعة/الأصناف (كميات فقط
 * افتراضياً، أو بالأسعار بختيار المستخدم) للعميل أو لجهة الاستلام. **لا قيد
 * محاسبي، لا حركة مخزون، لا أثر على رصيد العميل** — إنما دليل التسليم الذي
 * يحفظ حقوق الطرفين، ويرافق الفاتورة (يذهب سند التسليم مع المندوب والفاتورة
 * للعميل).
 *
 * **المحرر:** نفس هيئة أمر الشراء حرفياً (`InvoicePOSFrame` + `InvoiceLinesTable`)
 * بقرص لوني تركوازي مستقل (`docKind="delivery_note"`)، ومسودات بنوعها المستقل
 * في مخزن مسودات الفواتير، وحارس تغييرات غير محفوظة.
 *
 * **«تعبئة من»:** فواتير البيع / عروض الأسعار / جداول كميات المشاريع — تُنسخ
 * أسماء البنود وكمياتها ووحداتها (وسعرها للطباعة فقط) بلا أي أثر محاسبي.
 *
 * **التوقيع عند التسليم:** لوحة توقيع (`SignaturePad`) تُسجَّل مع بيانات المستلم
 * (الاسم/نوع الهوية/رقمها)، فينتقل السند إلى «مُسلَّم» ويُطبع التوقيع في خانة
 * «توقيع المستلم» بالمستند.
 *
 * **الطباعة:** `buildSimpleDocModel` بنفس قوالب الفاتورة المتاحة (حراري/A4/A5/ضريبي/
 * مختصر ونمط A4 المختار دائمًا) — إخفاء الأسعار **طبقة** فوق القالب لا قالبًا بديلًا
 * (بلاغ المالك 2026-12-07: كانت ثابتة على قالب واحد). المستند يحمل ما يخص التسليم فقط:
 * لا «طريقة دفع» ولا «مرجع تتبع» مكرر؛ خانتا التوقيع «المُسلِّم»/«المستلم» في صف واحد
 * بصندوق ثابت الارتفاع وتُطبع الصورة المرسومة في خانة المستلم إن وُجدت.
 */
import { useEffect, useMemo, useState } from 'react'
import { Calculator, ClipboardList, Hash, Link2, Pencil, Plus, Printer, Send, Signature, Trash2, Truck, Warehouse as WarehouseIcon, XCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useDataStore } from '../../data/repo.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { Btn, Field, Modal, guardNavigation, inputCls, useToast, useUnsavedChangesGuard } from '../components/ui.tsx'
import { QuickSelect, ItemQuickPicker } from '../components/KeyboardPickers.tsx'
import { CustomerQuickPicker } from '../components/CustomerQuickPicker.tsx'
import { formatMinor, toMinor, type CurrencyConfig } from '../../core/money.ts'
import { getCountry } from '../../core/countries.ts'
import {
  DELIVERY_NOTE_STATUS_AR, deliveryAddressFromCustomer, deliveryNoteLinesFromBoq, deliveryNoteLinesFromQuotation,
  deliveryNoteLinesFromSale, deliveryNoteTotals, pendingDeliveryNoteNumber, validateDeliveryNote,
  type DeliveryNote, type DeliveryNoteLine, type DeliveryNoteSource, type DeliveryNoteStatus,
} from '../../core/deliveryNotes.ts'
import { InvoicePOSFrame } from '../components/InvoicePOSFrame.tsx'
import { InvoiceLinesTable } from '../components/InvoiceLinesTable.tsx'
import { buildSimpleDocModel, type InvoiceTemplate, type ReceiptModel, type ReceiptSettings } from '../../core/receipt.ts'
import { printModelWithTemplate, buildModelHtml } from '../print/printDoc.ts'
import { resolveDocumentPrintSettings } from '../print/branchPrint.ts'
import { shareDocPdfViaWhatsapp } from '../print/shareDoc.ts'
import { documentCustomerLines } from '../../core/customerProfile.ts'
import { useLivePrintPreview } from '../hooks/useLivePrintPreview.ts'
import { usePrintSwitches } from '../hooks/usePrintSwitches.ts'
import { partyCode } from '../../core/partyCodes.ts'
import { effectivePermissionsFor, rolesWithOverrides } from '../../core/permissions.ts'
import { useWindowHost } from '../windows/windowHostContext.ts'
import { openItemEditorWindow, openItemLedgerWindow, openItemPricesWindow, openPartyEditorWindow } from '../windows/windowStore.ts'
import { InvoiceDraftsModal } from '../components/InvoiceDraftsModal.tsx'
import { PrintTemplateModal } from '../components/PrintTemplateModal.tsx'
import { PrintSettingsPopup } from '../components/PrintSettingsPopup.tsx'
import { PartyQuickEditModal } from '../components/PartyQuickEditModal.tsx'
import { SignaturePad } from '../components/SignaturePad.tsx'
import { FillFromPicker, type FillSource } from '../components/FillFromPicker.tsx'
import { todayLocalIso } from '../../core/time.ts'
import { userPrefsKey, validUserSignature } from '../../core/userPreferences.ts'

type DraftLine = DeliveryNoteLine & { key: string; warehouseId: number | null }

/** عبارات تسليم جاهزة تُضاف بضغطة إلى ملاحظات السند — نفس نمط لوحة شروط أمر الشراء */
const DELIVERY_TERMS = [
  'يُعدّ هذا السند دليل التسليم — والمطالبة بالكسر أو النقص خلال 48 ساعة من الاستلام',
  'التسليم في موقع المستلم — يُوقّع المستلم بالاستلام بعد المطابقة',
  'التسليم خاضع لشروط الفاتورة الضريبية المرافقة',
]
const RECEIVER_ID_TYPES = ['هوية وطنية', 'هوية أمنية', 'إقامة', 'جواز سفر', 'سجل تجاري', 'رخصة عمل']

export function DeliveryNotesPage() {
  const toast = useToast()
  const nav = useNavigate()
  const host = useWindowHost()
  const printSwitches = usePrintSwitches()
  const {
    deliveryNotes, addDeliveryNote, updateDeliveryNote, setDeliveryNoteStatus, signDeliveryNote, deleteDeliveryNote,
    customers, items, warehouses, branches, categories, sales, quotations, projects, boqItems,
    advancedInvoiceDrafts, upsertAdvancedInvoiceDraft, deleteAdvancedInvoiceDraft,
    appUsers, currentUserId, loggedOut, ownerProfile, userPrefs, roleOverrides, customRoles, getCustomerBalance,
  } = useDataStore()
  const setup = useAppStore((s) => s.setup)
  const cur = (setup.countryCode && getCountry(setup.countryCode)?.currency) || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
  const fmt = (minor: number) => formatMinor(minor, cur, false)
  const currentUser = appUsers.find((user) => user.id === currentUserId) ?? null
  const storedSignature = userPrefs[userPrefsKey(currentUserId)]?.signatureImageDataUrl
  const activeSigner = !loggedOut && (currentUserId == null || currentUser?.active === true)
  const senderSignature = activeSigner && validUserSignature(storedSignature) ? storedSignature : ''
  const senderName = currentUser?.nameAr ?? ownerProfile.nameAr ?? setup.ownerName ?? 'المالك'
  const canViewCost = effectivePermissionsFor(currentUser, rolesWithOverrides(roleOverrides, customRoles, setup.activityId)).has('inv.cost.view')

  /* ════ حالة المحرر ════ */
  const [open, setOpen] = useState(false)
  /** السند المحفوظ قيد التعديل — null = سند جديد */
  const [editingId, setEditingId] = useState<number | null>(null)
  const [customerId, setCustomerId] = useState<number | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [date, setDate] = useState(() => todayLocalIso())
  const [warehouseId, setWarehouseId] = useState<number | null>(setup.defaultWarehouseId ?? null)
  const [deliveryAddress, setDeliveryAddress] = useState('')
  const [vehiclePlate, setVehiclePlate] = useState('')
  const [reference, setReference] = useState('')
  const [driverName, setDriverName] = useState('')
  const [notes, setNotes] = useState('')
  const [showPrices, setShowPrices] = useState(false)
  const [source, setSource] = useState<DeliveryNoteSource | null>(null)
  const [showLineNotes, setShowLineNotes] = useState(false)
  const [categoryFilter, setCategoryFilter] = useState(0)
  const [activeItemId, setActiveItemId] = useState<number | null>(null)
  const [draftsOpen, setDraftsOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  const [printSettingsOpen, setPrintSettingsOpen] = useState(false)
  const [partyEditorOpen, setPartyEditorOpen] = useState(false)
  const [draftId, setDraftId] = useState(() => crypto.randomUUID())
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)
  /** يبدأ الجدول بلا سطور: أول سطر ظاهر يحمل خانة البحث — كما في أمر الشراء حرفياً */
  const [lines, setLines] = useState<DraftLine[]>([])

  /* لوحة توقيع المستلم — تُفتح من المحرر بعد الحفظ أو من القائمة على سند محفوظ */
  const [signOpen, setSignOpen] = useState(false)
  const [signNoteId, setSignNoteId] = useState<number | null>(null)
  const [signReceiverName, setSignReceiverName] = useState('')
  const [signIdType, setSignIdType] = useState(RECEIVER_ID_TYPES[0])
  const [signIdNumber, setSignIdNumber] = useState('')

  const [statusFilter, setStatusFilter] = useState<'all' | DeliveryNoteStatus>('all')

  useEffect(() => {
    try { if (localStorage.getItem('shopsys-show-line-notes') === '1') setShowLineNotes(true) } catch { /* ignore */ }
  }, [])
  useEffect(() => {
    if (lines.some((l) => Boolean(l.notes?.trim()))) setShowLineNotes(true)
  }, [lines])
  useEffect(() => {
    if (warehouses.length > 0 && (warehouseId == null || !warehouses.some((w) => w.id === warehouseId))) {
      setWarehouseId(warehouses[0].id)
    }
  }, [warehouses, warehouseId])

  /* ════ مشتقات ════ */
  const totals = useMemo(() => deliveryNoteTotals(lines), [lines])
  const rows = useMemo(
    () => deliveryNotes.filter((note) => statusFilter === 'all' || note.status === statusFilter).slice().reverse(),
    [deliveryNotes, statusFilter],
  )
  const drafts = useMemo(() => advancedInvoiceDrafts.filter((d) => d.kind === 'delivery_note'), [advancedInvoiceDrafts])
  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null
  const customerBalance = customerId != null ? getCustomerBalance(customerId) : 0
  const editingNote = editingId != null ? deliveryNotes.find((n) => n.id === editingId) ?? null : null
  /** السند المُسلَّم بتوقيع دليل موثَّق: بنوده وعميله وتاريخه مجمَّدة في المخزن — المحرر يحترم ذلك */
  const frozen = editingNote?.status === 'delivered' || editingNote?.status === 'cancelled'
  const focusedItem = (activeItemId != null ? items.find((item) => item.id === activeItemId) : null)
    ?? (lines.length ? items.find((item) => item.id === lines[lines.length - 1].itemId) ?? null : null)
  /** البند الصالح: صنف كتالوج (itemId>0) أو بند حرّ مكتوب الاسم (itemId=null) */
  const isCatalogLine = (l: { itemId: number | null }): l is { itemId: number } => l.itemId != null && l.itemId > 0
  const cleanLines = lines.filter((l) => isCatalogLine(l) || l.nameAr.trim())

  const patch = (key: string, value: Partial<DraftLine>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...value } : line)))

  /* ════ «تعبئة من»: فواتير البيع / عروض الأسعار / جداول كميات المشاريع ════ */
  const fillSources = useMemo<FillSource[]>(() => {
    const list: FillSource[] = []
    const bindCustomer = (id: number | null | undefined) => {
      if (!id) return
      const c = customers.find((x) => x.id === id)
      setCustomerId(id); setCustomerName(c?.nameAr ?? ''); setDeliveryAddress(deliveryAddressFromCustomer(c))
    }
    for (const invoice of sales.slice().reverse().slice(0, 40)) {
      if (!invoice.lines.length) continue
      list.push({
        id: `inv-${invoice.id}`, group: 'فواتير البيع', title: invoice.invoiceNumber,
        hint: `${invoice.customerId ? customers.find((c) => c.id === invoice.customerId)?.nameAr ?? 'عميل' : 'عميل نقدي'} · ${invoice.lines.length} بند · ${invoice.date.slice(0, 10)}`,
        lineCount: invoice.lines.length,
        apply: () => {
          setLines(deliveryNoteLinesFromSale(invoice, items).map((line) => ({ ...line, key: crypto.randomUUID(), warehouseId })))
          bindCustomer(invoice.customerId)
          setSource({ kind: 'invoice', id: invoice.id, number: invoice.invoiceNumber })
          toast.show(`عُبِّئ السند من ${invoice.invoiceNumber} — أسماء وكميات فقط، لا أثر محاسبي`)
        },
      })
    }
    for (const quote of quotations.filter((q) => q.status !== 'lost' && q.lines.length)) {
      list.push({
        id: `qt-${quote.id}`, group: 'عروض الأسعار', title: `${quote.quoteNumber} — ${quote.titleAr}`,
        hint: `${quote.clientName} · ${quote.lines.length} بند`,
        lineCount: quote.lines.length,
        apply: () => {
          setLines(deliveryNoteLinesFromQuotation(quote).map((line) => ({ ...line, key: crypto.randomUUID(), warehouseId })))
          bindCustomer(quote.clientId)
          setSource({ kind: 'quotation', id: quote.id, number: quote.quoteNumber })
          toast.show(`عُبِّئ السند من ${quote.quoteNumber} — أسماء وكميات فقط، لا أثر محاسبي`)
        },
      })
    }
    for (const project of projects.filter((p) => p.status !== 'completed')) {
      const boq = boqItems.filter((b) => b.projectId === project.id)
      if (!boq.length) continue
      list.push({
        id: `prj-${project.id}`, group: 'المشاريع', title: `${project.code} — ${project.nameAr}`,
        hint: `${project.clientName} · ${boq.length} بند جدول كميات`,
        lineCount: boq.length,
        apply: () => {
          setLines(deliveryNoteLinesFromBoq(boq).map((line) => ({ ...line, key: crypto.randomUUID(), warehouseId })))
          bindCustomer(project.clientId)
          if (project.location) setDeliveryAddress(project.location)
          setSource({ kind: 'boq', id: project.id, number: project.code })
          toast.show(`عُبِّئ السند من ${project.code} — بنود جدول الكميات، لا أثر محاسبي`)
        },
      })
    }
    return list
  }, [boqItems, customers, items, projects, quotations, sales, toast, warehouseId])

  /* ════ البنود ════ */
  /** إضافة صنف من الكتالوج — يحترم الإدخال الذكي «صنف*3@45» كما في أمر الشراء */
  const addItem = (id: number, smart?: { qty?: number; price?: number }) => {
    const item = items.find((x) => x.id === id)
    if (!item) return
    const qty = smart?.qty && smart.qty > 0 ? smart.qty : 1
    const unitPriceMinor = smart?.price !== undefined ? toMinor(String(smart.price), cur.decimals) : (item.priceMinor ?? 0)
    setLines((current) => [...current, {
      key: crypto.randomUUID(), itemId: item.id, code: item.sku ?? '', nameAr: item.nameAr, qty,
      unitAr: item.baseUnit || (item.isService ? 'خدمة' : 'قطعة'), unitPriceMinor, notes: '', warehouseId,
    }])
  }
  /* نقرتان على اسم السطر ⇒ استبدال الصنف (نفس سلوك جدول الفاتورة) */
  const replaceLineItem = (key: string, id: number) => {
    const item = items.find((x) => x.id === id)
    if (!item) return
    patch(key, { itemId: item.id, code: item.sku ?? '', nameAr: item.nameAr, unitAr: item.baseUnit || (item.isService ? 'خدمة' : 'قطعة'), unitPriceMinor: item.priceMinor ?? 0 })
  }
  /** بند حرّ بلا صنف في الكتالوج — يُحرَّر اسمه وكوده ووحدته داخل الجدول (editableFreeNames) */
  const addFreeLine = () => setLines((current) => [...current, {
    key: crypto.randomUUID(), itemId: null, code: '', nameAr: '', qty: 1, unitAr: 'قطعة', unitPriceMinor: 0, notes: '', warehouseId,
  }])

  const reset = () => {
    setLines([]); setNotes(''); setCustomerId(null); setCustomerName(''); setDeliveryAddress('')
    setVehiclePlate(''); setDriverName(''); setActiveItemId(null); setCategoryFilter(0)
    setSource(null); setShowPrices(false); setEditingId(null); setLastSavedAt(null); setDraftId(crypto.randomUUID())
  }
  const openNew = () => { reset(); setDate(todayLocalIso()); setOpen(true) }
  const openEdit = (note: DeliveryNote) => {
    reset()
    setEditingId(note.id); setDate(note.date); setCustomerId(note.customerId); setCustomerName(note.customerName)
    setDeliveryAddress(note.deliveryAddress); setVehiclePlate(note.vehiclePlate); setDriverName(note.driverName); setReference(note.reference ?? '')
    setNotes(note.notes); setSource(note.source ?? null); setShowPrices(note.showPrices); setWarehouseId(note.warehouseId)
    setLines(note.lines.map((line) => ({ ...line, key: crypto.randomUUID(), warehouseId: note.warehouseId })))
    setLastSavedAt(note.updatedAt ?? note.createdAt)
    setOpen(true)
  }

  /* ════ المسودات: مخزن مسودات الفواتير بنوع مستقل ════ */
  const saveDraft = () => {
    upsertAdvancedInvoiceDraft({
      id: draftId, kind: 'delivery_note',
      name: `مسودة سند تسليم — ${selectedCustomer?.nameAr ?? (customerName.trim() || 'مستلم غير محدَّد')}`,
      payload: JSON.stringify({ customerId, customerName, date, warehouseId, deliveryAddress, vehiclePlate, driverName, notes, reference, showPrices, source, lines }),
    })
    unsaved.markClean()
    setLastSavedAt(new Date().toLocaleString('ar-EG'))
    toast.show('حُفظت مسودة سند التسليم ✓ — تستعيدها من زر «المسودات»')
  }
  const applyDraft = (draft: { payload: string; name: string }) => {
    try {
      const data = JSON.parse(draft.payload)
      setCustomerId(data.customerId ?? null); setCustomerName(data.customerName ?? '')
      setDate(data.date ?? todayLocalIso()); setWarehouseId(data.warehouseId ?? null)
      setDeliveryAddress(data.deliveryAddress ?? ''); setVehiclePlate(data.vehiclePlate ?? ''); setDriverName(data.driverName ?? ''); setReference(typeof data.reference === 'string' ? data.reference : '')
      setNotes(data.notes ?? ''); setShowPrices(Boolean(data.showPrices)); setSource(data.source ?? null)
      setLines(Array.isArray(data.lines) ? data.lines : [])
      toast.show(`استُعيدت «${draft.name}» ✓`)
    } catch { toast.show('تعذر قراءة المسودة', 'error') }
  }

  /* ════ الطباعة: نفس محرك قوالب الفواتير ════ */
  const currentPrintRecord = () => ({ warehouseId, lines })
  const printSettingsFor = (record: object | null | undefined) => resolveDocumentPrintSettings(record).receipt
  /** إخفاء الأسعار طبقة فوق أي قالب — لا يفرض قالبًا بديلًا فيثبت السند على شكل واحد */
  const printOptions = (withPrices: boolean) => ({ hidePrices: !withPrices })
  const previewTitle = (withPrices: boolean) => (withPrices ? 'معاينة سند التسليم قبل الطباعة' : 'معاينة سند التسليم (كميات فقط)')

  const draftModel = (): ReceiptModel => {
    const settings = printSettingsFor(currentPrintRecord())
    return buildSimpleDocModel({
      docTitle: 'سند تسليم',
      invoiceNumber: editingNote?.noteNumber ?? 'مسودة',
      refCode: '',
      dateIso: date,
      partyLabel: selectedCustomer?.nameAr ?? (customerName.trim() || 'مستلم غير محدَّد'),
      customerLines: documentCustomerLines(selectedCustomer, editingNote?.customerContactHistory, customerId, settings.customerFieldVisibility),
      meta: [
        ...(reference.trim() ? [{ label: 'المرجع', value: reference.trim() }] : []),
        ...(source ? [{ label: 'المصدر', value: sourceLabel(source) }] : []),
        ...(deliveryAddress.trim() ? [{ label: 'عنوان التسليم', value: deliveryAddress.trim() }] : []),
        ...(vehiclePlate.trim() ? [{ label: 'اللوحة', value: vehiclePlate.trim() }] : []),
        ...(driverName.trim() ? [{ label: 'السائق', value: driverName.trim() }] : []),
      ],
      paymentLabel: '',
      documentary: true,
      rows: cleanLines.map((l) => {
        const item = isCatalogLine(l) ? items.find((i) => i.id === l.itemId) : undefined
        return {
          nameAr: [item?.sku || l.code, item?.nameAr ?? l.nameAr].filter(Boolean).join(' — '),
          qty: l.qty, unit: item?.baseUnit || l.unitAr,
          unitPriceMinor: l.unitPriceMinor, totalMinor: Math.round(l.qty * l.unitPriceMinor), notes: l.notes,
        }
      }),
      totalMinor: totals.totalMinor,
      paidMinor: 0,
      operatorName: currentUser?.nameAr ?? setup.ownerName ?? 'المالك',
      settings,
      extraFooter: notes.trim() || undefined,
      signatureBlocks: [
        { role: 'توقيع المُسلِّم', caption: senderSignature ? `${senderName} — المستخدم الحالي عند الطباعة` : settings.shopName || setup.shopName || 'المنشأة', dataUrl: senderSignature || undefined },
        { role: 'توقيع المستلم', caption: editingNote?.receiverName || undefined, dataUrl: editingNote?.receiverSignatureDataUrl ?? undefined },
      ],
    })
  }
  /** نموذج سند محفوظ — للطباعة/المعاينة من القائمة دون فتح المحرر */
  const savedModel = (note: DeliveryNote): ReceiptModel => {
    const customer = note.customerId != null ? customers.find((c) => c.id === note.customerId) ?? null : null
    const settings = printSettingsFor(note)
    return buildSimpleDocModel({
      docTitle: 'سند تسليم',
      invoiceNumber: note.noteNumber,
      refCode: '',
      dateIso: note.date,
      partyLabel: note.customerName || customer?.nameAr || 'مستلم غير محدَّد',
      customerLines: documentCustomerLines(customer, note.customerContactHistory, note.customerId, settings.customerFieldVisibility),
      meta: [
        ...(note.reference ? [{ label: 'المرجع', value: note.reference }] : []),
        ...(note.source ? [{ label: 'المصدر', value: sourceLabel(note.source) }] : []),
        ...(note.deliveryAddress ? [{ label: 'عنوان التسليم', value: note.deliveryAddress }] : []),
        ...(note.vehiclePlate ? [{ label: 'اللوحة', value: note.vehiclePlate }] : []),
        ...(note.driverName ? [{ label: 'السائق', value: note.driverName }] : []),
        ...(note.status === 'cancelled' ? [{ label: 'الحالة', value: 'ملغي' }] : []),
      ],
      paymentLabel: '',
      documentary: true,
      rows: note.lines.map((l) => ({
        nameAr: [l.code, l.nameAr].filter(Boolean).join(' — '), qty: l.qty, unit: l.unitAr,
        unitPriceMinor: l.unitPriceMinor, totalMinor: Math.round(l.qty * l.unitPriceMinor), notes: l.notes,
      })),
      totalMinor: deliveryNoteTotals(note.lines).totalMinor,
      paidMinor: 0,
      operatorName: note.createdBy,
      settings,
      extraFooter: note.notes.trim() || undefined,
      signatureBlocks: [
        { role: 'توقيع المُسلِّم', caption: senderSignature ? `${senderName} — المستخدم الحالي عند الطباعة` : settings.shopName || setup.shopName || 'المنشأة', dataUrl: senderSignature || undefined },
        { role: 'توقيع المستلم', caption: [note.receiverName, note.receiverIdNumber ? `${note.receiverIdType || 'هوية'} ${note.receiverIdNumber}` : ''].filter(Boolean).join(' · ') || undefined, dataUrl: note.receiverSignatureDataUrl ?? undefined },
      ],
    })
  }

  const openLiveDraft = useLivePrintPreview((template: InvoiceTemplate) => buildModelHtml(draftModel(), cur, printSettingsFor(currentPrintRecord()), template, printOptions(showPrices)))
  /* السند يُمرَّر كوسيط لا من حالة: المعرّف يُبنى في نفس النقرة قبل أي إعادة رسم */
  const openLiveSaved = useLivePreviewForSaved(savedModel, cur, printSettingsFor, printOptions)
  const printDraft = (template: InvoiceTemplate) => {
    if (!cleanLines.length) return toast.show('أضف بنوداً قبل المعاينة', 'error')
    const model = draftModel()
    const live = printSettingsFor(currentPrintRecord())
    if (!printSwitches.silentPrint) {
      openLiveDraft(template, { wide: template !== 'thermal', title: previewTitle(showPrices) })
      return
    }
    printModelWithTemplate(model, cur, live, template, { resolveSettings: () => printSettingsFor(currentPrintRecord()), ...printOptions(showPrices) })
  }
  /* من القائمة: قالب السند الدائم من إعدادات الطباعة (لا تثبيت على A4) وطبقة «كميات فقط» عند إخفاء الأسعار */
  const printSaved = (note: DeliveryNote) => {
    const template = printSettingsFor(note).defaultTemplate
    openLiveSaved({ note, template }, { wide: template !== 'thermal', title: `معاينة سند التسليم ${note.noteNumber}` })
  }
  const exportPdf = () => { if (!cleanLines.length) return toast.show('أضف بنوداً قبل التصدير', 'error'); toast.show('اختر «حفظ كـ PDF» في وجهة الطباعة 🖨️'); printDraft('a4') }
  const whatsappPdf = (note?: DeliveryNote) => {
    const target = note ?? (editingId != null ? editingNote : null)
    if (!note && !cleanLines.length) return toast.show('أضف بنوداً قبل الإرسال', 'error')
    const record = note ?? currentPrintRecord()
    const documentSettings = resolveDocumentPrintSettings(record)
    const phone = note ? customers.find((c) => c.id === note.customerId)?.phone ?? '' : selectedCustomer?.phone ?? ''
    shareDocPdfViaWhatsapp({
      model: note ? savedModel(note) : draftModel(), cur, settings: documentSettings.receipt,
      template: documentSettings.receipt.defaultTemplate, hidePrices: !(note ? note.showPrices : showPrices),
      docLabel: 'سند تسليم', docNumber: note?.noteNumber ?? target?.noteNumber ?? 'مسودة',
      partyPhone: phone, countryCode: documentSettings.setup.countryCode, shopName: documentSettings.setup.shopName, toast,
    })
  }
  const quickPrint = () => printDraft((userPrefs[String(currentUserId ?? 'owner')]?.preferredPrintTemplate) ?? (printSwitches.cashierPrint ? 'thermal' : 'a4'))

  /* ════ الحفظ ════ */
  const submit = () => {
    try {
      const clean = cleanLines.map(({ key, warehouseId: _wh, ...line }) => { void key; void _wh; return line })
      const payload = {
        date, customerId, customerName: selectedCustomer?.nameAr ?? (customerName.trim() || 'مستلم غير محدَّد'),
        warehouseId, lines: clean, source,
        deliveryAddress: deliveryAddress.trim() || deliveryAddressFromCustomer(selectedCustomer),
        vehiclePlate: vehiclePlate.trim(), driverName: driverName.trim(), notes: notes.trim(), reference: reference.trim(), showPrices,
        receiverName: editingNote?.receiverName ?? '', receiverIdType: editingNote?.receiverIdType ?? '', receiverIdNumber: editingNote?.receiverIdNumber ?? '',
      }
      const errors = validateDeliveryNote({ customerName: payload.customerName, date, lines: clean })
      if (errors.length) throw new Error(errors.join(' — '))
      const saved = editingId == null ? addDeliveryNote(payload) : updateDeliveryNote(editingId, payload)
      try { deleteAdvancedInvoiceDraft(draftId) } catch { /* لا مسودة محفوظة */ }
      unsaved.markClean()
      setLastSavedAt(new Date().toLocaleString('ar-EG'))
      toast.show(`حُفظ سند التسليم ${saved.noteNumber} ✓ — ${editingId == null ? 'وقّع باسم المستلم عند التسليم' : 'حدّث التوقيع عند التسليم'}`)
      setOpen(false)
      if (saved.status === 'open') openSignature(saved)
    } catch (e) { toast.show((e as Error).message, 'error') }
  }

  /* ════ توقيع المستلم ════ */
  const openSignature = (note: DeliveryNote) => {
    setSignNoteId(note.id)
    setSignReceiverName(note.receiverName || '')
    setSignIdType(note.receiverIdType || RECEIVER_ID_TYPES[0])
    setSignIdNumber(note.receiverIdNumber || '')
    setSignOpen(true)
  }
  const saveSignature = (dataUrl: string) => {
    if (signNoteId == null) { setSignOpen(false); return }
    try {
      const note = signDeliveryNote(signNoteId, { receiverName: signReceiverName.trim(), receiverIdType: signIdType, receiverIdNumber: signIdNumber.trim(), dataUrl })
      toast.show(`وقّع ${note.receiverName} سند التسليم ${note.noteNumber} ✓ — السند «مُسلَّم»`)
      setSignOpen(false); setSignNoteId(null); setSignReceiverName(''); setSignIdNumber('')
    } catch (e) { toast.show((e as Error).message, 'error') }
  }
  /* ════ حارس التغييرات غير المحفوظة — نفس نمط أمر الشراء ════ */
  const signature = JSON.stringify({ customerId, customerName, date, warehouseId, deliveryAddress, vehiclePlate, driverName, notes, reference, showPrices, source, lines, editingId })
  const unsaved = useUnsavedChangesGuard(signature)
  const closeEditor = () => setOpen(false)
  useEffect(() => {
    if (!host) return
    host.setDirty(unsaved.isDirty)
    host.setClosePrompt({
      hint: 'سند التسليم لم يُحفظ بعد — «حفظ السند» يسجّله، أو احفظه مسودة وأكمل لاحقاً.',
      saveLabel: 'حفظ كمسودة ثم الإغلاق', discardLabel: 'إغلاق ومسح ما كتبت',
      onSave: () => { saveDraft(); unsaved.release(); host.close() },
      onDiscard: () => { try { deleteAdvancedInvoiceDraft(draftId) } catch { /* لا مسودة */ } unsaved.release(); host.close() },
    })
    return () => host.setClosePrompt(null)
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- تسجيل حوار الإغلاق مرة لكل نافذة؛ الدوال تقرأ الحالة الحالية
  }, [host])

  /* ════ محرر المستند (نفس هيئة أمر الشراء وأدواته) ════ */
  if (open) {
    const printSettings = resolveDocumentPrintSettings(currentPrintRecord())
    return (
      <div data-dn-doc-editor>
        <InvoicePOSFrame
          kind="purchase"
          docKind="delivery_note"
          modeLabel="سند تسليم"
          currencyLabel={`${cur.code} · ${cur.symbol}`}
          dateLabel={date}
          branchLabel={printSettings.setup.shopName || (branches.find((b) => b.warehouseId === warehouseId)?.nameAr ?? warehouses.find((w) => w.id === warehouseId)?.nameAr ?? 'المنشأة')}
          userLabel={currentUser?.nameAr ?? setup.ownerName ?? 'المالك'}
          activityLabel={setup.activityId ?? 'نشاط عام'}
          documentNumber={editingNote?.noteNumber ?? `${pendingDeliveryNoteNumber(deliveryNotes)} (مسودة)`}
          posting={false}
          ledgerLabel="سجل سندات التسليم"
          draftCount={drafts.length}
          onBack={() => unsaved.requestClose(closeEditor)}
          onNavigate={(path) => { if (!guardNavigation(() => nav(path))) nav(path) }}
          onPartySearch={() => window.dispatchEvent(new Event('shopsys:open-party'))}
          onItemSearch={() => window.dispatchEvent(new Event('shopsys:open-item'))}
          onSaveDraft={saveDraft}
          onRestoreDraft={() => setDraftsOpen(true)}
          onPrint={() => setPrintOpen(true)}
          onOpenPrintSettings={() => setPrintSettingsOpen(true)}
          onQuickPrint={quickPrint}
          auditLabel={lastSavedAt ? `آخر حفظ ${lastSavedAt}` : undefined}
          onExportPdf={exportPdf}
          onWhatsappPdf={() => whatsappPdf()}
          onPost={submit}
          postLabel={editingId == null ? 'حفظ سند التسليم' : 'حفظ التعديلات'}
          headerFields={
            <>
              <Field label="العميل / المستلم" icon={<Truck size={11} />} extra={<FillFromPicker sources={fillSources} />}>
                <div className="invoice-pos-party-field invoice-doc-infield">
                  <button type="button" className="invoice-pos-edit-party" title="تعديل بيانات العميل"
                    onClick={() => { if (host && selectedCustomer) { openPartyEditorWindow('customer', selectedCustomer.id, host.windowId); return } setPartyEditorOpen(true) }}
                    disabled={!selectedCustomer}><Pencil size={8} /></button>
                  <CustomerQuickPicker
                    parties={customers} value={customerId ?? 0} cashValue={0} cashLabel="مستلم غير مسجَّل" label="بحث العميل — F4"
                    onChange={(id) => { setCustomerId(id || null); const c = customers.find((x) => x.id === id); setCustomerName(c?.nameAr ?? ''); setDeliveryAddress(deliveryAddressFromCustomer(c)) }}
                    partyInfo={(party) => ({ code: partyCode('CUS', party.id), balance: `الرصيد ${fmt(Math.abs(getCustomerBalance(party.id)))} ${cur.symbol} ${getCustomerBalance(party.id) > 0 ? 'مدين' : getCustomerBalance(party.id) < 0 ? 'دائن' : 'متزن'}` })}
                    onConfirm={() => window.dispatchEvent(new Event('shopsys:focus-item'))} autoFocus
                  />
                  <span className="invoice-doc-infield-chip">{selectedCustomer ? partyCode('CUS', selectedCustomer.id) : '—'}</span>
                </div>
                {!selectedCustomer && <input className={`${inputCls} mt-1`} value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="أو اكتب اسم المستلم / جهة التسليم" aria-label="اسم المستلم الحرّ" />}
              </Field>
              <Field label="تاريخ التسليم" icon={<ClipboardList size={11} />} hint={frozen ? 'سند مُسلَّم أو ملغي — التاريخ لا يُعدَّل' : undefined}>
                <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" disabled={frozen} aria-label="تاريخ التسليم" />
              </Field>
              <Field label="مخزن الصرف" icon={<WarehouseIcon size={11} />}>
                <QuickSelect className={inputCls} value={warehouseId ?? ''} onChange={(e) => { const id = e.target.value ? Number(e.target.value) : null; setWarehouseId(id); setLines((ls) => ls.map((l) => ({ ...l, warehouseId: id }))) }} aria-label="مخزن الصرف">
                  <option value="">كل المخازن — اختيار لكل سطر</option>
                  {warehouses.map((w) => <option key={w.id} value={w.id}>{w.nameAr}</option>)}
                </QuickSelect>
              </Field>
              <Field label="المرجع" icon={<Hash size={11} />} hint="مرجع داخلي أو رقم أمر شراء / طلبية العميل — اختياري، يُطبع في بيانات السند">
                <input className={inputCls} value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} placeholder="مثال: LPO-4417 أو رقم عرض الأسعار" aria-label="المرجع" data-dn-reference />
              </Field>
              <Field label="عنوان التسليم" icon={<Link2 size={11} />} hint="يُستمد من بطاقة العميل عند الحفظ إن تُرك فارغاً">
                <input className={inputCls} value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder="عنوان التسليم — اختياري" aria-label="عنوان التسليم" />
              </Field>
              <Field label="الناقلة / السائق" icon={<Truck size={11} />} hint="رقم اللوحة واسم السائق — اختياري، يُطبعان في السند">
                <input className={inputCls} value={vehiclePlate} onChange={(e) => setVehiclePlate(e.target.value)} placeholder="رقم اللوحة — اختياري" aria-label="رقم لوحة السيارة" />
                <input className={`${inputCls} mt-1`} value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder="اسم السائق — اختياري" aria-label="اسم السائق" />
              </Field>
            </>
          }
          partyProfile={
            <>
              <div className="invoice-doc-cardhead"><b><Truck size={11} /> {selectedCustomer ? 'حساب العميل' : 'مستلم غير مسجَّل'}</b>
                <span className={`invoice-party-state ${!selectedCustomer ? 'is-cash' : selectedCustomer.active === false ? 'is-off' : ''}`}><i />{!selectedCustomer ? 'حرّ' : selectedCustomer.active === false ? 'موقوف' : 'نشِط'}</span>
              </div>
              <div className="invoice-doc-metric"><span>الرصيد السابق</span><b dir="ltr">{selectedCustomer ? `${fmt(Math.abs(customerBalance))} ${cur.symbol}` : '—'}</b></div>
              <div className="invoice-doc-metric"><span>أثر السند على الرصيد</span><b>لا شيء — توثيقي</b></div>
              <div className="invoice-doc-cardfoot"><span>الرصيد بعد حفظ السند</span><b dir="ltr" title="سند التسليم لا يُحرّك رصيد العميل — يبقى كما هو">{selectedCustomer ? `${fmt(Math.abs(customerBalance))} ${cur.symbol}` : '—'}</b></div>
            </>
          }
          partyMeta={
            <div className="invoice-doc-partymeta">
              <span>المستلم: <b>{selectedCustomer?.nameAr ?? (customerName.trim() || 'غير محدَّد')}</b></span>
              <span>التاريخ: <b>{date}</b></span>
              <span>مخزن الصرف: <b>{warehouses.find((w) => w.id === warehouseId)?.nameAr ?? 'كل المخازن'}</b></span>
              <span>البنود: <b>{cleanLines.length}</b></span>
              <span>الكميات: <b className="font-mono">{totals.qty}</b></span>
              {source && <span>المصدر: <b>{sourceLabel(source)}</b> <button type="button" className="invoice-doc-notebtn" onClick={() => setSource(null)} title="فك الارتباط بالمصدر">✕</button></span>}
              <label className="invoice-doc-stripcheck" title="طباعة الأسعار والإجمالي في السند — الافتراضي كميات فقط (إذن تسليم)">
                <input type="checkbox" checked={showPrices} onChange={(e) => setShowPrices(e.target.checked)} /> إظهار الأسعار في السند
              </label>
              <label className="invoice-doc-stripcheck" title="إظهار عمود ملاحظات بجانب كل بند في جدول الأصناف">
                <input type="checkbox" checked={showLineNotes} onChange={(e) => { const v = e.target.checked; setShowLineNotes(v); try { localStorage.setItem('shopsys-show-line-notes', v ? '1' : '0') } catch { /* ignore */ } }} /> ملاحظات البنود
              </label>
              <span className="invoice-doc-stripfield">مستند بلا قيد
                <b className="invoice-doc-strip-v">لا يُحرّك المخزون ولا «العملاء» — البيع يُرحَّل بفاتورته، وهذا دليل التسليم</b>
              </span>
              {editingNote?.status === 'delivered' && (
                <span className="invoice-doc-stripfield">مُسلَّم بتوقيع <b className="invoice-doc-strip-v is-ok">{editingNote.receiverName}</b>{editingNote.signedAt ? ` · ${new Date(editingNote.signedAt).toLocaleString('ar-EG')}` : ''}</span>
              )}
            </div>
          }
          itemProfile={focusedItem ? (
            <>
              <span className="invoice-doc-strip-k">الصنف المحدد</span><span className="invoice-doc-strip-v">{focusedItem.nameAr}</span>
              <span className="invoice-doc-stripsep" aria-hidden="true" />
              <span className="invoice-doc-strip-k">المتاح</span><span className="invoice-doc-strip-v" dir="ltr">{focusedItem.isService ? 'خدمة' : `${focusedItem.stockQty ?? 0} ${focusedItem.baseUnit ?? ''}`}</span>
              {canViewCost && <><span className="invoice-doc-stripsep" aria-hidden="true" /><span className="invoice-doc-strip-k">متوسط التكلفة</span><span className="invoice-doc-strip-v" dir="ltr">{fmt(focusedItem.costMinor ?? 0)}</span></>}
              <span className="invoice-doc-stripsep" aria-hidden="true" />
              <span className="invoice-doc-strip-k">سعر البيع الحالي</span><span className="invoice-doc-strip-v is-ok" dir="ltr">{fmt(focusedItem.priceMinor ?? 0)}</span>
            </>
          ) : undefined}
        >
          <section className="invoice-shell invoice-reference-shell overflow-visible rounded-b-2xl border-x border-b border-slate-300 bg-white shadow-lg dark:border-slate-700 dark:bg-card-dark" data-dn-lines>
            <div className="invoice-body-grid">
              <div className="invoice-lines-column">
                <InvoiceLinesTable
                  entry={<ItemQuickPicker
                    items={items.filter((item) => item.isActive !== false && (categoryFilter === 0 || item.categoryId === categoryFilter))}
                    onPick={addItem}
                    onEdit={(id) => openItemEditorWindow(id, host?.windowId ?? null)}
                    onMovement={(id) => openItemLedgerWindow(id, host?.windowId ?? null)}
                    onPrices={(id) => openItemPricesWindow(id, host?.windowId ?? null)}
                    itemMeta={(item) => ({
                      category: categories.find((cat) => cat.id === item.categoryId)?.nameAr ?? '—',
                      unit: item.baseUnit ?? '', stock: item.isService ? 'خدمة' : String(item.stockQty ?? 0),
                      low: !item.isService && (item.stockQty ?? 0) <= 0,
                      price: fmt(item.priceMinor ?? 0), cost: fmt(item.costMinor ?? 0),
                    })}
                    categories={categories}
                    amountLabel={(item) => `متاح ${item.stockQty ?? 0} · سعر ${fmt(item.priceMinor ?? 0)}`}
                    placeholder="امسح الباركود أو اكتب اسم الصنف / الكود السريع"
                  />}
                  entryFilter={<>
                    <button type="button" className="invoice-doc-notebtn" onClick={addFreeLine} title="بند بلا صنف في الكتالوج — تُحرَّر تسميته وكوده ووحدته داخل الجدول" data-dn-free-line>+ بند حرّ</button>
                    <QuickSelect className={inputCls} aria-label="تصفية الأصناف بالتصنيف" value={categoryFilter} onChange={(e) => setCategoryFilter(Number(e.target.value))}>
                      <option value={0}>كل الأصناف</option>
                      {categories.map((category) => <option key={category.id} value={category.id}>{category.nameAr}</option>)}
                    </QuickSelect>
                  </>}
                  kind="purchase"
                  mode="advanced"
                  editableFreeNames
                  priceLabel="السعر (للطباعة)"
                  lines={lines.map((line) => ({ ...line, itemId: line.itemId ?? -1, warehouseId: line.warehouseId ?? warehouseId }))}
                  items={items}
                  warehouses={warehouses}
                  warehouseId={warehouseId}
                  currencyCode={cur.code}
                  currencyDecimals={cur.decimals}
                  currencySymbol={cur.symbol}
                  canViewCost={canViewCost}
                  taxEnabled={false}
                  documentTaxPercent={0}
                  onPick={addItem}
                  onActiveItem={setActiveItemId}
                  onPatch={(key, value) => patch(key, value as Partial<DraftLine>)}
                  onRemove={(key) => setLines((current) => current.filter((line) => line.key !== key))}
                  onDuplicate={(key) => setLines((previous) => {
                    const source = previous.find((line) => line.key === key)
                    if (!source) return previous
                    const at = previous.findIndex((line) => line.key === key)
                    return [...previous.slice(0, at + 1), { ...source, key: crypto.randomUUID() }, ...previous.slice(at + 1)]
                  })}
                  onMoveLine={(key, direction) => setLines((previous) => {
                    const at = previous.findIndex((line) => line.key === key)
                    const to = at + direction
                    if (at < 0 || to < 0 || to >= previous.length) return previous
                    const next = [...previous]
                    const [row] = next.splice(at, 1)
                    next.splice(to, 0, row)
                    return next
                  })}
                  onReplaceLine={replaceLineItem}
                  showNotes={showLineNotes}
                  onEdit={(id) => openItemEditorWindow(id, host?.windowId ?? null)}
                  onMovement={(id) => openItemLedgerWindow(id, host?.windowId ?? null)}
                  onPrices={(id) => openItemPricesWindow(id, host?.windowId ?? null)}
                  amountLabel={(item) => `متاح ${item.stockQty ?? 0} · سعر ${fmt(item.priceMinor ?? 0)}`}
                  placeholder="اكتب اسم الصنف المُسلَّم؛ ثم اختر بالسهم + Enter"
                  showPicker={false}
                />
              </div>
            </div>

            <section className="invoice-totals-footer">
              <div className="invoice-doc-panel" data-dn-notes>
                <div className="invoice-doc-panel-head"><span className="invoice-doc-panel-icon"><ClipboardList size={11} /></span><b>ملاحظات التسليم</b><small>تُطبع في السند</small></div>
                <div className="invoice-doc-panel-body">
                  <div className="invoice-doc-quick">
                    {DELIVERY_TERMS.map((term) => (
                      <button key={term} type="button" onClick={() => setNotes(notes.trim() ? `${notes.trim()}\n${term}` : term)}>+ {term}</button>
                    ))}
                  </div>
                  <textarea className={`${inputCls} invoice-doc-termsbox`} value={notes} onChange={(e) => setNotes(e.target.value)} aria-label="ملاحظات التسليم" placeholder="ملاحظات التسليم — حالة البضاعة، عدد الطرود، ملاحظات المستلم…" />
                </div>
              </div>
              <div className="invoice-doc-panel" data-dn-totals>
                <div className="invoice-doc-panel-head"><span className="invoice-doc-panel-icon"><Calculator size={11} /></span><b>إجماليات السند</b><small>{showPrices ? 'بالأسعار — للطباعة فقط' : 'كميات فقط — لا قيد'}</small></div>
                <div className="invoice-doc-panel-body">
                  <div className="invoice-doc-sum-row is-info"><span>عدد البنود</span><i /><b className="font-mono">{totals.itemCount}</b></div>
                  <div className="invoice-doc-sum-row is-info"><span>مجموع الكميات</span><i /><b className="font-mono">{totals.qty}</b></div>
                  {showPrices && <div className="invoice-doc-sum-row is-strong"><span>قيمة البضاعة المُسلَّمة</span><i /><b className="font-mono">{fmt(totals.totalMinor)} {cur.symbol}</b></div>}
                  {editingNote && <div className="invoice-doc-sum-row is-info"><span>الحالة</span><i /><b>{DELIVERY_NOTE_STATUS_AR[editingNote.status]}</b></div>}
                </div>
                <div className="invoice-doc-panel-foot"><span>بنود السجل</span><b>{cleanLines.length} صنف</b><span className="is-due">التوقيع</span><b>{editingNote?.status === 'delivered' ? `مُوقّع — ${editingNote.receiverName}` : 'عند التسليم'}</b></div>
              </div>
            </section>
          </section>
        </InvoicePOSFrame>
        {unsaved.prompt}
        <InvoiceDraftsModal
          open={draftsOpen} onClose={() => setDraftsOpen(false)} kind="delivery_note"
          drafts={advancedInvoiceDrafts} currency={cur} currentDraftId={draftId}
          onPick={(draft) => { applyDraft(draft); setDraftsOpen(false) }} onDelete={deleteAdvancedInvoiceDraft}
        />
        <PrintTemplateModal open={printOpen} onClose={() => setPrintOpen(false)} defaultTemplate={printSettings.receipt.defaultTemplate} title="معاينة سند التسليم" onPrint={printDraft} />
        <PrintSettingsPopup open={printSettingsOpen} onClose={() => setPrintSettingsOpen(false)} wide={!printSwitches.cashierPrint} />
        <PartyQuickEditModal open={partyEditorOpen} target={selectedCustomer ? { kind: 'customer', party: selectedCustomer } : null} currencyDecimals={cur.decimals} currencySymbol={cur.symbol} onClose={() => setPartyEditorOpen(false)} />
        <SignatureModal
          open={signOpen} onClose={() => setSignOpen(false)} noteNumber={signNoteId != null ? deliveryNotes.find((n) => n.id === signNoteId)?.noteNumber ?? '' : ''}
          receiverName={signReceiverName} onReceiverName={setSignReceiverName}
          idType={signIdType} onIdType={setSignIdType} idNumber={signIdNumber} onIdNumber={setSignIdNumber}
          onSave={saveSignature}
        />
      </div>
    )
  }

  /* ════ قائمة السندات ════ */
  return (
    <div className="space-y-4" data-dn-list>
      <div className="anim-up flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-xl font-black flex items-center gap-2"><Truck className="w-6 h-6 text-teal-500" /> سندات التسليم</h1>
        <div className="flex items-center gap-2">
          <QuickSelect className={inputCls + ' w-44'} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | DeliveryNoteStatus)} aria-label="فلتر الحالة">
            <option value="all">كل الحالات</option>
            {(Object.keys(DELIVERY_NOTE_STATUS_AR) as DeliveryNoteStatus[]).map((status) => <option key={status} value={status}>{DELIVERY_NOTE_STATUS_AR[status]}</option>)}
          </QuickSelect>
          {drafts.length > 0 && (
            <Btn onClick={() => { reset(); setOpen(true); setDraftsOpen(true) }} title="استعادة مسودة سند تسليم محفوظة">📂 المسودات ({drafts.length})</Btn>
          )}
          <Btn onClick={openNew}><Plus size={15} /> سند تسليم</Btn>
        </div>
      </div>
      <div className="anim-up rounded-2xl border border-teal-500/20 bg-teal-500/5 px-4 py-2.5 text-[12px] text-teal-800 dark:text-teal-200">
        سند التسليم <b>دليل تسليم موثَّق</b> يرافق الفاتورة ولا يُحرّك المخزون ولا رصيد العميل — يُعبَّأ من فاتورة بيع أو عرض سعر أو جدول كميات، ويُوقّعه المستلم عند التسليم فيصير «مُسلَّماً».
      </div>

      {rows.length === 0 ? (
        <div className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-8 text-center text-[13px] text-slate-400">
          لا سندات تسليم بعد — أنشئ سنداً جديداً أو عبّئه من فاتورة بيع بعُد التسليم.
        </div>
      ) : (
        <div className="anim-up rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 overflow-hidden overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-right text-[10px] text-slate-400 border-b border-slate-100 dark:border-slate-800">
                <th className="px-4 py-2.5">السند</th>
                <th className="px-4 py-2.5">العميل / المستلم</th>
                <th className="px-4 py-2.5">التاريخ</th>
                <th className="px-4 py-2.5">البنود</th>
                <th className="px-4 py-2.5">المصدر</th>
                <th className="px-4 py-2.5">الحالة</th>
                <th className="px-4 py-2.5">التوقيع</th>
                <th className="px-4 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((note) => {
                const noteTotals = deliveryNoteTotals(note.lines)
                return (
                  <tr key={note.id} data-dn-row={note.noteNumber} className="border-b border-slate-50 dark:border-slate-800/50 hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                    <td className="px-4 py-2.5">
                      <div className="font-black text-slate-800 dark:text-white">{note.noteNumber}</div>
                      <div className="text-[11px] text-slate-400 font-mono">{note.warehouseId != null ? warehouses.find((w) => w.id === note.warehouseId)?.nameAr ?? '' : ''}</div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                      <div>{note.customerName}</div>
                      {note.deliveryAddress && <div className="text-[10.5px] text-slate-400">{note.deliveryAddress}</div>}
                      {note.vehiclePlate && <div className="text-[10.5px] text-slate-400">🚚 {note.vehiclePlate}{note.driverName ? ` · ${note.driverName}` : ''}</div>}
                      {note.reference && <div className="text-[10.5px] text-slate-400 font-mono" dir="ltr">#{note.reference}</div>}
                    </td>
                    <td className="px-4 py-2.5 text-[12px] text-slate-400 font-mono">{note.date}</td>
                    <td className="px-4 py-2.5 text-slate-500">{note.lines.length} <span className="text-[10.5px] text-slate-400">· كمية {noteTotals.qty}</span></td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">{note.source ? sourceLabel(note.source) : '—'}</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                        note.status === 'delivered' ? 'bg-emerald-500/10 text-emerald-600' : note.status === 'cancelled' ? 'bg-rose-500/10 text-rose-500' : 'bg-teal-500/10 text-teal-600'
                      }`}>{DELIVERY_NOTE_STATUS_AR[note.status]}</span>
                    </td>
                    <td className="px-4 py-2.5 text-[11px] text-slate-500">
                      {note.status === 'delivered' ? <span title={note.signedAt ?? ''}>✍️ {note.receiverName}{note.receiverIdNumber ? ` · ${note.receiverIdNumber}` : ''}</span> : note.status === 'cancelled' ? '—' : <span className="text-amber-600">بانتظار التوقيع</span>}
                    </td>
                    <td className="px-4 py-2.5 text-left">
                      <div className="flex gap-1 justify-end">
                        {note.status === 'open' && (
                          <button onClick={() => openEdit(note)} title="تعديل السند" className="p-1.5 rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-500/10"><Pencil size={14} /></button>
                        )}
                        {note.status !== 'delivered' && note.status !== 'cancelled' && (
                          <button onClick={() => openSignature(note)} title="توقيع المستلم عند التسليم — ينقل السند إلى «مُسلَّم»" data-dn-sign={note.noteNumber} className="px-2 py-1 rounded-lg text-[10.5px] font-bold text-emerald-600 hover:bg-emerald-500/10"><Signature size={13} /> توقيع</button>
                        )}
                        <button onClick={() => printSaved(note)} title="معاينة وطباعة السند" className="p-1.5 rounded-lg text-slate-400 hover:text-teal-600 hover:bg-teal-500/10"><Printer size={14} /></button>
                        <button onClick={() => whatsappPdf(note)} title="إرسال السند PDF عبر واتساب (سطح المكتب)" className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-600 hover:bg-emerald-500/10"><Send size={14} /></button>
                        {note.status !== 'cancelled' && (
                          <button onClick={() => { try { setDeliveryNoteStatus(note.id, 'cancelled'); toast.show(`أُلغي سند التسليم ${note.noteNumber}`) } catch (e) { toast.show((e as Error).message, 'error') } }} title="إلغاء السند" className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10"><XCircle size={14} /></button>
                        )}
                        {note.status === 'cancelled' && (
                          <button onClick={() => { try { setDeliveryNoteStatus(note.id, 'open'); toast.show(`أُعيد فتح سند التسليم ${note.noteNumber}`) } catch (e) { toast.show((e as Error).message, 'error') } }} title="إعادة فتح السند" className="px-2 py-1 rounded-lg text-[10.5px] font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">إعادة فتح</button>
                        )}
                        {(note.status === 'open' || note.status === 'cancelled') && (
                          <button onClick={() => { try { deleteDeliveryNote(note.id); toast.show(`حُذف سند التسليم ${note.noteNumber}`) } catch (e) { toast.show((e as Error).message, 'error') } }} title="حذف السند" className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-500/10"><Trash2 size={14} /></button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <SignatureModal
        open={signOpen} onClose={() => setSignOpen(false)} noteNumber={signNoteId != null ? deliveryNotes.find((n) => n.id === signNoteId)?.noteNumber ?? '' : ''}
        receiverName={signReceiverName} onReceiverName={setSignReceiverName}
        idType={signIdType} onIdType={setSignIdType} idNumber={signIdNumber} onIdNumber={setSignIdNumber}
        onSave={saveSignature}
      />
    </div>
  )
}

/** لوحة توقيع المستلم — بياناته ثم توقيعه المرسوم؛ تُستعمل من المحرر ومن القائمة */
function SignatureModal(props: {
  open: boolean
  onClose: () => void
  noteNumber: string
  receiverName: string
  onReceiverName: (value: string) => void
  idType: string
  onIdType: (value: string) => void
  idNumber: string
  onIdNumber: (value: string) => void
  onSave: (dataUrl: string) => void
}) {
  const { open, onClose, noteNumber, receiverName, onReceiverName, idType, onIdType, idNumber, onIdNumber, onSave } = props
  const toast = useToast()
  return (
    <Modal open={open} onClose={onClose} title={`توقيع المستلم عند التسليم${noteNumber ? ` — ${noteNumber}` : ''}`} subtitle="يُحفظ التوقيع مع اسم المستلم وهويته في السند، وينتقل السند إلى «مُسلَّم»">
      <div className="space-y-3" data-dn-signature>
        <div className="grid grid-cols-2 gap-2">
          <Field label="اسم المستلم" hint="مطلوب مع التوقيع">
            <input className={inputCls} value={receiverName} onChange={(e) => onReceiverName(e.target.value)} placeholder="الاسم كما في الهوية" aria-label="اسم المستلم" autoFocus />
          </Field>
          <Field label="نوع الهوية">
            <QuickSelect className={inputCls} value={idType} onChange={(e) => onIdType(e.target.value)} aria-label="نوع هوية المستلم">
              {RECEIVER_ID_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
            </QuickSelect>
          </Field>
        </div>
        <Field label="رقم الهوية" hint="اختياري — يُطبع تحت توقيع المستلم">
          <input className={inputCls} value={idNumber} onChange={(e) => onIdNumber(e.target.value)} placeholder="رقم الهوية / الإقامة" aria-label="رقم هوية المستلم" dir="ltr" />
        </Field>
        <SignaturePad
          onSave={(dataUrl) => { if (!receiverName.trim()) { toast.show('اكتب اسم المستلم قبل حفظ التوقيع', 'error'); return } onSave(dataUrl) }}
          onCancel={onClose}
        />
      </div>
    </Modal>
  )
}

/** معاينة حيّة لسند محفوظ من القائمة — الوسيط {note, template} يُمرَّر في نفس النقرة */
function useLivePreviewForSaved(
  savedModel: (note: DeliveryNote) => ReceiptModel,
  cur: CurrencyConfig,
  settingsFor: (record: object | null | undefined) => ReceiptSettings,
  printOptions: (withPrices: boolean) => { hidePrices: boolean },
) {
  return useLivePrintPreview((args: { note: DeliveryNote; template: InvoiceTemplate }) =>
    buildModelHtml(savedModel(args.note), cur, settingsFor(args.note), args.template, printOptions(args.note.showPrices)))
}

/** يحوّل مصدر البنود إلى تسمية عربية قصيرة */
function sourceLabel(source: DeliveryNoteSource): string {
  if (source.kind === 'invoice') return `فاتورة ${source.number}`
  if (source.kind === 'quotation') return `عرض ${source.number}`
  return `مشروع ${source.number}`
}
