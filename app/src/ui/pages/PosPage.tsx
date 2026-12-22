import { CustomerQuickPicker } from '../components/CustomerQuickPicker.tsx'
/**
 * شاشة البيع (الكاشير) — قلب المنتج ⭐ (المرحلة 2)
 * - بحث فوري + مسح باركود (Enter) + شبكة أصناف باللمس
 * - كاش/آجل، خصم سطر وخصم فاتورة، تعليق واستكمال فواتير
 * - كل فاتورة تولّد قيداً محاسبياً متوازناً تلقائياً (القرار 9)
 */
import { useMemo, useRef, useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Banknote, Trash2, X, PauseCircle, PlayCircle, ShoppingCart, CheckCircle2, ScanBarcode, Printer, Settings2, Gift, Pencil, Scale } from 'lucide-react'
import { useDataStore, useRawDataStore } from '../../data/repo.ts'
import { withInvoiceCommitLock } from '../../data/invoiceCommitLock.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { todayLocalIso } from '../../core/time.ts'
import { formatMinor } from '../../core/money.ts'
import { roundCashAmount } from '../../core/cashRounding.ts'
import { computeTotals, lineTotal, repriceCartForPriceList, CreditLimitError, stockShortage, scaleWeightTargetError, type CartLine } from '../../core/pos.ts'
import { PriceFloorError } from '../../core/items.ts'
import { parseScaleBarcodeUniversal, scalePriceToMinor, matchScaleItem, weightFromPrintedPrice, itemTareGrams, netWeightKg } from '../../core/barcode.ts'
import { useScaleStore, isReadingFresh } from '../../stores/scale.store.ts'
import { availableSerials, findBySerial, warrantyLookup } from '../../core/serials.ts'
import { effectiveVatPercent, sameIngredientAlternatives, itemMatchesPartQuery, normalizeBarcode, type Item } from '../../core/items.ts'
import { matchesSearch, searchRank } from '../../core/search.ts'
import { resolveBusinessTax } from '../../core/taxRegistration.ts'
import { themeForActivity } from '../../core/activityTheme.ts'
import { hasVariantStock, variantLabel, variantKey, resolveVariantBarcode } from '../../core/variants.ts'
import { promotionActiveOn, promotionSavingsMinor, promotionRetailMinor } from '../../core/promotions.ts'
import { ExpiredStockError, nearestExpiryByItem } from '../../core/batches.ts'
import { jewelryBreakdown } from '../../core/jewelry.ts'
import { emptyRxLine, validateRxLines, doseText, type RxLine } from '../../core/prescription.ts'
import { currentOpenShift, salesShiftPolicy } from '../../core/shifts.ts'
import { userPrefsKey } from '../../core/userPreferences.ts'
import { resolveShortcuts } from '../../core/keyboardShortcuts.ts'
import { isInvoiceFirst, getActivity } from '../../core/activities.ts'
import { calculateInvoiceCommissionMinor } from '../../core/invoiceCommissions.ts'
import { buildReceiptModel, INVOICE_TEMPLATE_OPTIONS, A4_STYLES, type InvoiceTemplate } from '../../core/receipt.ts'
import { invoiceCustomerLines } from '../../core/customerProfile.ts'
import { printModelWithTemplate } from '../print/printDoc.ts'
import { maybeTaxBarcode, qrDataUrlFromPayload, taxBarcodePayload } from '../print/taxBarcode.ts'
import { documentTaxBarcodeArgs, resolveDocumentPrintSettings } from '../print/branchPrint.ts'
import { Btn, Modal, Field, inputCls, useToast, useUnsavedChangesGuard, guardNavigation, OverlayPortal } from '../components/ui.tsx'
import { useAnchoredMenu } from '../components/anchoredMenu.ts'
import { useSupervisorApproval } from '../components/SupervisorPinDialog.tsx'
import { PaymentMethodPicker } from '../components/PaymentMethodPicker.tsx'
import { QuickSelect } from '../components/KeyboardPickers.tsx'
import { earnedPoints } from '../../core/loyalty.ts'
import { partyCode } from '../../core/partyCodes.ts'
import { toMinor } from '../../core/money.ts'
import { PartyQuickEditModal } from '../components/PartyQuickEditModal.tsx'

interface HeldCart { id: number; label: string; lines: CartLine[]; discount: number; salesRepEmployeeId?: number | null }

/**
 * تثبيت الفواتير المعلقة (مراجعة المبيعات — نمط Square/Lightspeed):
 * الفاتورة المعلقة تنجو من إغلاق التطبيق وتحديث الصفحة — كاشير علّق سلة
 * لعميل نسي محفظته ثم انقطع التيار: يجدها كما تركها عند العودة.
 */
const HELD_KEY = 'shopsys-held-carts'
function loadHeldCarts(): HeldCart[] {
  try {
    const raw = localStorage.getItem(HELD_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch { return [] }
}
function saveHeldCarts(held: HeldCart[]) {
  try {
    if (held.length === 0) localStorage.removeItem(HELD_KEY)
    else localStorage.setItem(HELD_KEY, JSON.stringify(held))
  } catch { /* تخزين ممتلئ — التعليق يبقى في الذاكرة فقط */ }
}

export function PosPage() {
  const { items, customers, shifts, serials, postSale, openShift: openShiftAction, priceLists, getEffectivePrice, variantStocks, warehouses, branches, appUsers, currentUserId, promotions, getPromotionCartLines, paymentTerminals, getCustomerBalance, redeemLoyaltyPoints, batches, addControlledDispense, jewelryProfiles, gramPrices, employees, attachSaleTaxQr } = useDataStore()
  const openShift = currentOpenShift(shifts)
  const { setup, receipt, autoPrintAfterSale, scaleRules, updateReceipt, setAutoPrint, loyalty } = useAppStore()
  const toast = useToast()
  const navigate = useNavigate()
  const goTo = (path: string) => { if (!guardNavigation(() => navigate(path))) navigate(path) }
  const country = setup.countryCode ? getCountry(setup.countryCode) : null
  const cur = country?.currency || { code: 'EGP', symbol: 'ج.م', decimals: 2 as const, name: '' }
  const taxPolicy = resolveBusinessTax(setup.taxRegistrationStatus, setup.vatPercent)
  const countryVatPercent = country?.vatPercent ?? setup.vatPercent
  /* بلاغ المالك v1.0.2: عمود الضريبة في سلة الكاشير يختفي كلياً للمنشأة المعفاة
     (أو أي نسبة فعلية صفر) — عمود بعنوان وتحته خلايا فارغة = تنافر أعمدة.
     الإجمالي يبقيان يظهران ضريبة السطور فقط إذا وُجدت فعلاً. */
  const showTaxCol = taxPolicy.effectivePercent > 0
  const cartGrid = showTaxCol ? 'grid-cols-[1fr_7.3rem_6rem_3.7rem_4.2rem_5.8rem]' : 'grid-cols-[1fr_7.3rem_6rem_4.2rem_5.8rem]'
  const effectiveCountryVatPercent = taxPolicy.effectivePercent === 0 ? 0 : countryVatPercent
  const posLayout = themeForActivity(setup.activityId).posLayout
  const isFastList = posLayout === 'fast_list'
  const isVisualGrid = posLayout === 'visual_grid'
  const isDetailCards = posLayout === 'detail_cards'
  const activeUser = appUsers.find((user) => user.id === currentUserId)
  const shiftPolicy = salesShiftPolicy({
    roleId: activeUser?.roleId,
    isOwner: currentUserId == null || activeUser?.roleId === 'owner',
    requireOpenShiftForSales: setup.requireOpenShiftForSales,
    userOverride: activeUser?.requireOpenShiftForSales,
    invoiceFirst: isInvoiceFirst(setup.activityId),
  })
  const mainWarehouseId = warehouses.find((w) => w.isMain)?.id ?? warehouses[0]?.id ?? null
  const defaultSaleWarehouseId = setup.defaultWarehouseId ?? mainWarehouseId
  const itemVatPercent = (itemId: number) => taxPolicy.effectivePercent === 0 ? 0 : effectiveVatPercent(items.find((x) => x.id === itemId) ?? { vatOverride: null }, effectiveCountryVatPercent)
  /**
   * جزء السعر معفى من الضريبة لصنف ذهبي (قيمة المعدن النفيس) — سد فجوة فورية
   * (النشاط #15: ذهب ومجوهرات): بروتوكول مصلحة الضرائب المصرية مع شعبة الذهب
   * يفرض 14% على «المصنعية» فقط لا على قيمة الذهب — صفر لأي صنف غير موصوف ذهبياً.
   */
  const itemVatExemptPerUnit = (itemId: number): number => {
    const prof = jewelryProfiles.find((p) => p.itemId === itemId)
    if (!prof || !gramPrices.updatedAt) return 0
    return jewelryBreakdown(prof, gramPrices).goldMinor
  }
  const fmt = (m: number) => formatMinor(m, cur, false)

  const [query, setQuery] = useState('')
  /** آخر سطر أُضيف من باركود **سعر**: الوزن مُشتق من سعر الكيلو الحالي — نُظهره للمراجعة */
  const [priceDerivedLine, setPriceDerivedLine] = useState<{ itemId: number; kg: number; priceMinor: number } | null>(null)
  const [cart, setCart] = useState<CartLine[]>([])
  const [selectedCartIndex, setSelectedCartIndex] = useState<number | null>(null)
  // كتابة الكمية العشرية بحرية («.25» لربع كيلو): مسودة نصية لكل سطر أثناء الكتابة،
  // تُرحَّل للسلة عند كل حرف صالح وتُنظَّف عند مغادرة الحقل (بلاغ المالك — نفس نمط الاستبدال الوزني)
  const [qtyDrafts, setQtyDrafts] = useState<Record<number, string>>({})
  const [invoiceDiscount, setInvoiceDiscount] = useState(0)
  const [held, setHeldRaw] = useState<HeldCart[]>(loadHeldCarts)
  // كل تغيير في المعلقة يُثبَّت فوراً (نمط Square: parked sales تنجو من الإغلاق)
  const setHeld = (updater: HeldCart[] | ((prev: HeldCart[]) => HeldCart[])) => {
    setHeldRaw((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      saveHeldCarts(next)
      return next
    })
  }
  const [payOpen, setPayOpen] = useState(false)
  const [isPosting, setIsPosting] = useState(false)
  const postingRef = useRef(false)
  // فتح وردية من الكاشير مباشرة (سياسة «لا بيع بلا وردية» — نمط Toast/Square)
  const [shiftOpenModal, setShiftOpenModal] = useState(false)
  const [shiftOpeningCash, setShiftOpeningCash] = useState('')
  const [payment, setPayment] = useState<'cash' | 'credit' | 'terminal'>('cash')
  const [paymentTerminalId, setPaymentTerminalId] = useState('')
  const [terminalReference, setTerminalReference] = useState('')
  const [terminalCardLast4, setTerminalCardLast4] = useState('')
  const [customerId, setCustomerId] = useState<number | null>(null)
  const [partyEditorOpen, setPartyEditorOpen] = useState(false)
  /** سد فجوة عالمية (صالون/خدمات — إجماع Fresha/Booksy/Vagaro/Zenoti):
   * عمولة الموظف المنفّذ للخدمة تُحسب وتُستحق من نفس شاشة الكاشير
   * السريعة لحظة الدفع — لا حصراً عبر الفاتورة المتقدمة كما كانت. */
  const [salesRepEmployeeId, setSalesRepEmployeeId] = useState<number | null>(null)
  const [commissionEmployeeId, setCommissionEmployeeId] = useState<number | null>(null)
  const [commissionPercent, setCommissionPercent] = useState('')
  const showCommissionPicker = getActivity(setup.activityId)?.modules.includes('booking') && employees.some((e) => e.active)
  const pickCommissionEmployee = (id: number) => {
    setCommissionEmployeeId(id || null)
    const emp = employees.find((e) => e.id === id)
    if (emp?.defaultCommissionPercent) setCommissionPercent(String(emp.defaultCommissionPercent))
  }
  /* v1.0.12: العميل المختار (نقاط الولاء وكشفه) */
  const selectedCustomer = useMemo(() => (customerId == null ? null : customers.find((x) => x.id === customerId) ?? null), [customerId, customers])
  // قائمة أسعار العميل المختار (جملة/نصف جملة…) — تسعّر السلة تلقائياً
  const activePriceListId = useMemo(() => {
    if (customerId == null) return null
    const c = customers.find((x) => x.id === customerId)
    const listId = c?.priceListId ?? null
    if (listId == null) return null
    return priceLists.some((l) => l.id === listId && l.isActive) ? listId : null
  }, [customerId, customers, priceLists])
  const pickCustomer = (id: number | null) => {
    setCustomerId(id)
    // إعادة تسعير السطور حسب قائمة العميل الجديد — **عدا** السطور التي عدّل
    // الكاشير سعرها يدوياً (اتفاق سعر/خصم مباشر)، فلا يُمحى تعديله بصمت عند
    // اختيار عميل. كانت الشاشة تعيد تسعير كل السطور دون استثناء.
    const c = id == null ? null : useDataStore.getState().customers.find((x) => x.id === id)
    const listId = c?.priceListId ?? null
    setCart((prev) => repriceCartForPriceList(prev, (itemId) => getEffectivePrice(itemId, listId)))
    const manualCount = cart.filter((l) => l.priceManual).length
    if (manualCount > 0) toast.show(`أُبقيت أسعار ${manualCount} سطراً معدَّلة يدوياً كما هي`)
  }
  const customerPickerInfo = (party: { id: number; active?: boolean }) => {
    const balance = getCustomerBalance(party.id)
    return { code: partyCode('CUS', party.id), balance: `الرصيد ${fmt(Math.abs(balance))} ${cur.symbol} ${balance > 0 ? 'عليه' : balance < 0 ? 'له' : ''}` }
  }
  // الدفع المجزأ (طلب المالك): المبلغ النقدي يتعبأ تلقائياً بالإجمالي ويقبل التعديل —
  // أقل من الإجمالي = الباقي آجل على العميل؛ 0 = آجل بالكامل
  const [paidCash, setPaidCash] = useState('')
  const [treasury, setTreasury] = useState('1101')
  const [lastInvoice, setLastInvoice] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const searchBoxRef = useRef<HTMLDivElement>(null)
  const qtyRefs = useRef<Record<number, HTMLInputElement | null>>({})
  const priceRefs = useRef<Record<number, HTMLInputElement | null>>({})
  const [searchIndex, setSearchIndex] = useState(0)
  // وقت آخر إدخال يُشبه المسح (باركود/سيريال/ميزان). بعد إضافته يعود التركيز
  // لخانة الباركود مباشرة ليعمل المسح المتواصل؛ الإضافة اليدوية بالاسم تُبقي
  // الدورة القديمة (كمية ← سعر) فلا يتغير سلوك الكاشير المعتاد.
  const scanFocusAtRef = useRef<number | null>(null)
  // أصناف حُذّرنا من تجاوز رصيدها في هذه الفاتورة (تحذير واحد لا لكل مسحة)
  const warnedStockRef = useRef<Set<number>>(new Set())
  // وزن حيّ من ميزان متصل (Web Serial) — يُطبَّق على السطر المختار بنقرة
  const liveScaleReading = useScaleStore((state) => state.reading)
  const scaleReadingFresh = isReadingFresh(liveScaleReading)
  const posSignature = JSON.stringify({ cart, qtyDrafts, invoiceDiscount, payment, paymentTerminalId, terminalReference, terminalCardLast4, customerId, paidCash, treasury })
  const unsaved = useUnsavedChangesGuard(posSignature)
  useEffect(() => { if (!cart.length) unsaved.markClean() }, [cart.length, unsaved])

  /* التركيز بعد كل إضافة:
     - إدخال باركود/ميزان ⇒ يبقى في خانة البحث: القارئ يرسل الرقم+Enter مرة واحدة،
       ولو انتقل التركيز لخانة الكمية لالتُقط الباركود التالي **داخل الكمية**
       (6,281,000,123,456 قطعة!) ولم يُضف الصنف التالي إطلاقاً — عيب كاشير بقالة حقيقي.
     - إدخال يدوي بالاسم ⇒ الدورة المعتادة: الكمية ثم السعر ثم البحث. */
  useEffect(() => {
    const scanned = scanFocusAtRef.current != null && Date.now() - scanFocusAtRef.current < 3000
    if (scanned) {
      scanFocusAtRef.current = null
      searchRef.current?.focus()
      searchRef.current?.select()
      return
    }
    if (cart.length) qtyRefs.current[cart.length - 1]?.focus()
    else searchRef.current?.focus()
  }, [cart.length])
  useEffect(() => { const focusItem = () => { searchRef.current?.focus(); searchRef.current?.select() }; window.addEventListener('shopsys:focus-item', focusItem); window.addEventListener('shopsys:open-item', focusItem); return () => { window.removeEventListener('shopsys:focus-item', focusItem); window.removeEventListener('shopsys:open-item', focusItem) } }, [])

  // F9 = فتح الدفع مباشرة (الاختصار المكتوب على الزر يعمل فعلاً)
  // تخصيص الاختصارات (طلب المالك): مفتاحا البحث والترحيل هنا يتبعان خريطة
  // المستخدم؛ يبقى F8 تحصيلاً نقدياً سريعاً خاصاً بالكاشير (موثّقاً على الزر).
  const savedShortcutOverrides = useDataStore((s) => s.userPrefs[userPrefsKey(s.currentUserId)]?.keyboardShortcuts)
  const posShortcuts = useMemo(() => resolveShortcuts(savedShortcutOverrides), [savedShortcutOverrides])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === posShortcuts.quickSearch) { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); return }
      if (e.key === 'Escape') { setPayOpen(false); setQuickPrintOpen(false); searchRef.current?.focus(); return }
      if (e.key === posShortcuts.post || e.key === 'F8') {
        e.preventDefault()
        if (!cart.length) return
        // F8 تحصيل نقدي سريع، ومفتاح الترحيل يفتح الدفع مع احترام سياسة المستخدم/الدور
        if (shiftPolicy.required && !currentOpenShift(useDataStore.getState().shifts)) { setShiftOpenModal(true); return }
        if (e.key === 'F8') setPayment('cash')
        setPayOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cart.length, shiftPolicy.required, posShortcuts])

  const sellable = useMemo(() => items.filter((it) => it.isActive), [items])

  /* بلاغ المالك: «لا يظهر أي صنف عند كتابة حرف في خانة البحث».
     السبب أن المطابقة كانت حرفية فتفشل مع همزة أو تاء مربوطة أو رقم عربي.
     الآن المطابقة بنواة البحث المتسامحة (core/search.ts) مع ترتيب النتائج:
     المطابق التام ثم ما يبدأ بالحرف ثم ما يحتويه. */
  const filtered = useMemo(() => {
    const q = query.trim()
    if (!q) return sellable.slice(0, 24)
    return sellable
      .filter((it) => matchesSearch([it.nameAr, it.sku, ...it.barcodes, it.id], q) || itemMatchesPartQuery(it, q))
      .sort((a, b) => searchRank([a.nameAr, a.sku, ...a.barcodes], q) - searchRank([b.nameAr, b.sku, ...b.barcodes], q))
      .slice(0, 24)
  }, [sellable, query])
  const searchResults = useMemo(() => filtered.slice(0, 8), [filtered])
  const searchOpen = query.trim().length > 0
  const searchMenuStyle = useAnchoredMenu(searchBoxRef, searchOpen, 420)
  /** سد فجوة فورية — النشاط #5 (صيدلية): شارة استباقية لأقرب تاريخ انتهاء قبل الإضافة للسلة */
  const nearestExpiry = useMemo(() => nearestExpiryByItem(batches, todayLocalIso()), [batches])

  // نافذة اختيار السيريال/IMEI (نمط موبايل شوب: البيع بالقطعة المعيّنة)
  const [serialPickItem, setSerialPickItem] = useState<number | null>(null)
  // اقتراح بدائل الدواء النافد (نفس المادة الفعالة) — نمط ShelfLifePro
  const [altSuggest, setAltSuggest] = useState<{ forItem: Item; alternatives: Item[] } | null>(null)
  const [variantPickItem, setVariantPickItem] = useState<number | null>(null)
  const addVariantToCart = (itemId: number, color: string, size: string) => {
    const it = items.find((x) => x.id === itemId)
    if (!it) return
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.itemId === itemId && (l.variantColor ?? '') === color && (l.variantSize ?? '') === size)
      if (idx >= 0) return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l))
      return [...prev, {
        itemId: it.id, nameAr: `${it.nameAr} (${variantLabel(color, size)})`, qty: 1,
        unitPriceMinor: getEffectivePrice(it.id, activePriceListId), unitCostMinor: it.costMinor, vatPercentOverride: itemVatPercent(it.id), vatExemptPerUnitMinor: itemVatExemptPerUnit(it.id),
        discountPercent: 0, soldByWeight: false, variantColor: color, variantSize: size,
      }]
    })
    setVariantPickItem(null)
    toast.show(`🎨 ${it.nameAr} — ${variantLabel(color, size)}`)
  }

  /** إضافة قطعة معيّنة بسيريالها — سطر السلة يحمل قائمة السيريالات وكميته = طولها */
  const addSerialUnit = (itemId: number, serial: string) => {
    const it = items.find((x) => x.id === itemId)
    if (!it) return
    if (it.priceMinor <= 0) {
      toast.show(`«${it.nameAr}» بلا سعر بيع! حدّد سعره من المخزون ← الأصناف أولاً`, 'error')
      return
    }
    const inCart = cart.some((l) => l.serials?.includes(serial))
    if (inCart) { toast.show(`القطعة ${serial} في السلة بالفعل`, 'error'); return }
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.itemId === itemId)
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx ? { ...l, qty: l.qty + 1, serials: [...(l.serials ?? []), serial] } : l,
        )
      }
      return [...prev, {
        itemId: it.id, nameAr: it.nameAr, qty: 1,
        unitPriceMinor: it.priceMinor, unitCostMinor: it.costMinor, vatPercentOverride: itemVatPercent(it.id), vatExemptPerUnitMinor: itemVatExemptPerUnit(it.id),
        discountPercent: 0, soldByWeight: false, serials: [serial],
      }]
    })
    setSerialPickItem(null)
    toast.show(`🔢 ${it.nameAr} — ${serial}`)
  }

  /**
   * تحذير رصيد **قبل** الدفع: الترحيل يرفض النقص برسالة عامة بعد أن يقف الطابور.
   * ننبّه مرة واحدة لكل صنف حتى لا يتحول كل مسحة إلى إشعار. لا نمنع الإضافة
   * (الرصيد قد يكون قديماً في جهاز الكاشير) — المنع النهائي عند الترحيل.
   */
  const warnIfBeyondStock = (it: Item, addBaseQty: number) => {
    const inCart = cart.reduce((sum, l) => sum + (l.itemId === it.id ? l.qty * (l.unitFactor ?? 1) : 0), 0)
    const shortage = stockShortage({
      stockQty: it.stockQty ?? 0, inCartQty: inCart, addQty: addBaseQty,
      allowNegative: setup.allowNegativeStock, isService: it.isService,
    })
    if (!shortage || warnedStockRef.current.has(it.id)) return
    warnedStockRef.current.add(it.id)
    toast.show(`⚠️ «${it.nameAr}»: المطلوب ${shortage.needed} والمتاح ${shortage.available} — لن يُرحَّل البيع قبل توفير الرصيد أو تفعيل «السماح بالبيع بالسالب»`, 'error')
  }

  useEffect(() => {
    if (cart.length === 0) {
      warnedStockRef.current.clear()
      setPriceDerivedLine(null)
      return
    }
    // حُذف سطر الصنف الذي جاء من باركود السعر ⇒ اللافتة بلا معنى
    setPriceDerivedLine((current) => (current && cart.some((line) => line.itemId === current.itemId) ? current : null))
  }, [cart])

  /** تطبيق الوزن الحيّ على السطر المختار (يستبدل الكمية ولا يضيفها — الوزن قراءة كاملة) */
  const applyLiveScaleWeight = () => {
    const index = selectedCartIndex
    const line = index == null ? null : cart[index]
    if (!line) return
    const targetError = scaleWeightTargetError(line)
    if (targetError) { toast.show(targetError, 'error'); return }
    if (!liveScaleReading || !isReadingFresh(liveScaleReading)) { toast.show('لا قراءة حديثة من الميزان — أعد الوزن', 'error'); return }
    const gross = Math.round(liveScaleReading.kg * 1000) / 1000
    if (gross <= 0) { toast.show('قراءة الميزان صفرية — لا تُطبَّق', 'error'); return }
    // وزن الوعاء يُطرح من قراءة الميزان الحيّة أيضاً؛ صنف بلا وعاء يبقى كما هو
    const tare = itemTareGrams(items.find((it) => it.id === line.itemId))
    const kg = tare > 0 ? netWeightKg(gross, tare) : gross
    if (kg <= 0) { toast.show(`قراءة الميزان ${gross} كجم لا تغطي وزن الوعاء ${tare} جم — أعد الوزن`, 'error'); return }
    setCart((prev) => prev.map((l, i) => (i === index ? { ...l, qty: kg } : l)))
    toast.show(tare > 0 ? `⚖️ ${line.nameAr} — ${kg} كجم صافياً من الميزان (−${tare} جم وعاء)` : `⚖️ ${line.nameAr} — ${kg} كجم من الميزان`)
  }

  /**
   * @param fixedTotalMinor إجمالي سطر ثابت من ملصق ميزان يحمل السعر (لا الوزن):
   *        العميل يدفع ما على الملصق حرفياً، والوزن يبقى للخصم من المخزون.
   */
  const addToCart = (itemId: number, weightQty?: number, fixedTotalMinor?: number) => {
    const it = items.find((x) => x.id === itemId)
    if (!it) return
    // حماية من خطأ «السعر صفر»: لا صنف بلا سعر بيع يدخل السلة بصمت
    if (it.priceMinor <= 0) {
      toast.show(`«${it.nameAr}» بلا سعر بيع! حدّد سعره من المخزون ← الأصناف أولاً`, 'error')
      return
    }
    // الصيدلية (نمط ShelfLifePro): الدواء النافد يقترح بدائله بنفس المادة الفعالة فوراً
    if (!it.isService && (it.stockQty ?? 0) <= 0 && (it.activeIngredient ?? '').trim()) {
      const alts = sameIngredientAlternatives(it, items)
      if (alts.length > 0) {
        setAltSuggest({ forItem: it, alternatives: alts })
        return
      }
    }
    // صنف يتتبع السيريال وله قطع مسيرلة متاحة ⇒ اختيار القطعة المعيّنة أولاً
    if (it.trackSerial && availableSerials(serials, it.id).length > 0) {
      setSerialPickItem(it.id)
      return
    }
    // صنف موزع على تركيبات لون×مقاس ⇒ اختيار التركيبة أولاً (نمط استشاري)
    if (hasVariantStock(variantStocks, it.id)) {
      setVariantPickItem(it.id)
      return
    }
    // تحذير الرصيد بعد التأكد أن السطر سيُضاف فعلاً: الصنف ذو التركيبات/السيريالات
    // يُوجَّه لاختيار التركيبة، ورصيده في `variantStocks` لا في `stockQty` — فتحذيره
    // هنا قبل التوجيه كان يظهر «المتاح 0» كذباً.
    warnIfBeyondStock(it, weightQty ?? (it.soldByWeight ? 0.5 : 1))
    if (fixedTotalMinor != null) {
      setCart((prev) => {
        /* كل ملصق سعري = سطر مستقل، ولا يُجمَع مع ملصق قائم لنفس الصنف:
           الملصقان قد يحملان سعر كيلو مختلفاً (سعر تغيّر بين طباعتين)، فدمجهما في
           سطر بإجمالي مجموع يجعل المرتجع الجزئي يوزّع السعر بالوزن — فيُرد من صنف
           سعرُه أعلى بسعر الصنف الأرخص. سطر لكل ملصق يُبقي كل مبلغ على ملصقه. */
        return [...prev, {
          itemId: it.id, nameAr: it.nameAr, qty: weightQty ?? 1,
          unitPriceMinor: getEffectivePrice(it.id, activePriceListId), unitCostMinor: it.costMinor,
          vatPercentOverride: itemVatPercent(it.id), vatExemptPerUnitMinor: itemVatExemptPerUnit(it.id),
          discountPercent: 0, soldByWeight: it.soldByWeight, lineTotalOverrideMinor: fixedTotalMinor,
        }]
      })
      return
    }
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.itemId === itemId)
      if (idx >= 0 && !weightQty) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + (l.soldByWeight ? 0.5 : 1) } : l))
      }
      if (idx >= 0 && weightQty) {
        // مسح ميزان لصنف موجود: أضف الوزن الجديد للكمية
        return prev.map((l, i) => (i === idx ? { ...l, qty: Math.round((l.qty + weightQty) * 1000) / 1000 } : l))
      }
      return [...prev, {
        itemId: it.id, nameAr: it.nameAr,
        qty: weightQty ?? (it.soldByWeight ? 0.5 : 1),
        unitPriceMinor: getEffectivePrice(it.id, activePriceListId), unitCostMinor: it.costMinor, vatPercentOverride: itemVatPercent(it.id), vatExemptPerUnitMinor: itemVatExemptPerUnit(it.id),
        discountPercent: 0, soldByWeight: it.soldByWeight,
      }]
    })
  }

  /** تبديل وحدة سطر (صيدلية: قطعة/شريط/علبة) — يعيد التسعير والتكلفة بمعامل الوحدة */
  const setLineUnit = (lineIdx: number, unitName: string) => {
    setCart((prev) => prev.map((l, i) => {
      if (i !== lineIdx) return l
      const it = items.find((x) => x.id === l.itemId)
      if (!it) return l
      const basePrice = getEffectivePrice(it.id, activePriceListId)
      if (unitName === it.baseUnit) {
        return { ...l, nameAr: it.nameAr, unitPriceMinor: basePrice, unitCostMinor: it.costMinor, vatPercentOverride: itemVatPercent(it.id), vatExemptPerUnitMinor: itemVatExemptPerUnit(it.id), unitFactor: undefined, unitLabel: undefined, priceManual: false }
      }
      const u = it.extraUnits.find((x) => x.nameAr === unitName)
      if (!u) return l
      return {
        ...l,
        nameAr: `${it.nameAr} (${u.nameAr})`,
        unitPriceMinor: u.priceMinor ?? Math.round(basePrice * u.factor),
        unitCostMinor: Math.round(it.costMinor * u.factor), vatPercentOverride: itemVatPercent(it.id), vatExemptPerUnitMinor: Math.round(itemVatExemptPerUnit(it.id) * u.factor),
        unitFactor: u.factor,
        unitLabel: u.nameAr,
        // سعر الوحدة مشتق من معاملها ⇒ ليس تعديلاً يدوياً على الوحدة الجديدة
        priceManual: false,
      }
    }))
  }

  /** إضافة صنف بوحدة أكبر مباشرة (مسح باركود الشريط/العلبة) */
  const addUnitToCart = (itemId: number, unitName: string) => {
    const it = items.find((x) => x.id === itemId)
    const u = it?.extraUnits.find((x) => x.nameAr === unitName)
    if (!it || !u) return
    warnIfBeyondStock(it, u.factor)
    const basePrice = getEffectivePrice(it.id, activePriceListId)
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.itemId === itemId && l.unitLabel === unitName)
      if (idx >= 0) return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l))
      return [...prev, {
        itemId: it.id, nameAr: `${it.nameAr} (${u.nameAr})`, qty: 1,
        unitPriceMinor: u.priceMinor ?? Math.round(basePrice * u.factor),
        unitCostMinor: Math.round(it.costMinor * u.factor), vatPercentOverride: itemVatPercent(it.id), vatExemptPerUnitMinor: Math.round(itemVatExemptPerUnit(it.id) * u.factor),
        discountPercent: 0, soldByWeight: false, unitFactor: u.factor, unitLabel: u.nameAr,
      }]
    })
    toast.show(`📦 ${it.nameAr} — ${u.nameAr} (${u.factor} ${it.baseUnit})`)
  }

  /**
   * هل الإدخال الحالي «مسح» لا كتابة بحث؟
   * باركود/سيريال/باركود ميزان/كود صنف مطابق — يقرره التطابق الفعلي لا الطول
   * وحده. يُستعمل لإعادة التركيز لخانة البحث بعد الإضافة (مسح متواصل).
   */
  const isScanEntry = (raw: string): boolean => {
    const q = normalizeBarcode(raw)
    if (!q) return false
    if (/^\d{4,}$/.test(q)) return true
    if (findBySerial(serials, q)) return true
    if (parseScaleBarcodeUniversal(q, scaleRules)) return true
    if (resolveVariantBarcode(q, sellable)) return true
    return sellable.some((it) =>
      it.barcodes.includes(q) || it.sku === q || it.extraUnits.some((u) => normalizeBarcode(u.barcode) === q),
    )
  }
  const markScan = () => { scanFocusAtRef.current = Date.now() }

  /**
   * مسح باركود (Enter):
   * 0) باركود صنف/وحدة/تركيبة مطابق تماماً ⇒ هو الأسبق دائماً (وإلا التقطته
   *    قاعدة ميزان بالبادئة نفسها فباع وزناً من صنف آخر)
   * 1) باركود ميزان (22XXXXXWWWWW) → يضيف الصنف بوزنه من الملصق مباشرة
   * 2) رقم سيريال → القطعة المعيّنة
   * 3) نتيجة بحث وحيدة → إضافة
   */
  const onSearchEnter = () => {
    const q = normalizeBarcode(query)
    if (!q) return
    // ① تطابق تام لأي باركود مسجل (الصنف/وحدة أكبر/تركيبة لون ومقاس) قبل أي تفكيك
    const exactUnit = sellable
      .flatMap((it) => it.extraUnits.filter((u) => normalizeBarcode(u.barcode) === q).map((u) => ({ it, u })))
    if (exactUnit.length === 1) {
      addUnitToCart(exactUnit[0].it.id, exactUnit[0].u.nameAr)
      setQuery('')
      return
    }
    const variantMatch = resolveVariantBarcode(q, sellable)
    if (variantMatch) {
      const it = sellable.find((x) => x.id === variantMatch.itemId)
      if (it) {
        const inCartQty = cart.reduce((s, l) => s + (l.itemId === variantMatch.itemId && (l.variantColor ?? '') === variantMatch.color && (l.variantSize ?? '') === variantMatch.size ? l.qty : 0), 0)
        const stock = variantStocks.find((v) => v.itemId === variantMatch.itemId && variantKey(v.color, v.size) === variantKey(variantMatch.color, variantMatch.size))
        const avail = Math.round(((stock?.qty ?? 0) - inCartQty) * 1000) / 1000
        if (avail > 0) {
          addVariantToCart(variantMatch.itemId, variantMatch.color, variantMatch.size)
          setQuery('')
          return
        }
        toast.show(`«${it.nameAr}» ${variantLabel(variantMatch.color, variantMatch.size)}: لا رصيد متاح`, 'error')
        setQuery('')
        return
      }
    }
    // قارن بالشكل المطبَّع أيضاً: بيانات قديمة قد تحمل أرقاماً عربية في الحقل
    const exact = sellable.find((it) => it.barcodes.some((b) => normalizeBarcode(b) === q) || it.sku === q)
    if (exact) {
      addToCart(exact.id)
      setQuery('')
      return
    }
    // ② مسح IMEI/سيريال مباشرة؟ (نمط موبايل شوب): متاح ⇒ يضيف القطعة نفسها،
    // مباع ⇒ يعرض حالة ضمانه بدل رسالة «غير موجود»
    const su = findBySerial(serials, q)
    if (su) {
      if (su.status === 'in_stock') {
        addSerialUnit(su.itemId, su.serial)
        setQuery('')
        return
      }
      const w = warrantyLookup(serials, q, todayLocalIso())
      const itName = items.find((it) => it.id === su.itemId)?.nameAr ?? 'صنف'
      toast.show(
        w?.active
          ? `📱 ${itName} — مباع، الضمان سارٍ حتى ${w.warrantyUntil} (${w.daysLeft} يوماً)`
          : `📱 ${itName} — مباع، الضمان منتهٍ${w ? ` منذ ${w.warrantyUntil}` : ''}`,
        w?.active ? 'success' : 'error',
      )
      setQuery('')
      return
    }
    // ③ باركود ميزان؟ (عالمي — يجرب كل قواعد التفكيك الممكّنة بالترتيب: وزن أو سعر)
    const scale = parseScaleBarcodeUniversal(q, scaleRules)
    if (scale) {
      // قاعدة وزن لا تطابق إلا صنفاً «يُباع بالوزن» — وإلا خُصم مخزون صنف
      // بالعدد بكسور (0.75 «قطعة»).
      const it = matchScaleItem(scale.itemCode, sellable, { requireWeighted: scale.weightKg != null })
      if (it) {
        if (scale.weightKg != null) {
          // قاعدة وزن: الكمية = الصافي بعد طرح وزن الوعاء (Tare) والسعر من بطاقة الصنف
          setPriceDerivedLine(null)
          const tare = itemTareGrams(it)
          const net = tare > 0 ? netWeightKg(scale.weightKg, tare) : scale.weightKg
          if (net <= 0) {
            toast.show(`⚖️ «${it.nameAr}»: الوزن ${scale.weightKg} كجم لا يغطي وزن الوعاء ${tare} جم — أعد الوزن بعد معايرة الميزان`, 'error')
          } else {
            addToCart(it.id, net)
            toast.show(tare > 0
              ? `⚖️ ${it.nameAr} — ${net} كجم صافياً (${scale.weightKg} − ${tare} جم وعاء)`
              : `⚖️ ${it.nameAr} — ${scale.weightKg} كجم من باركود الميزان`)
          }
        } else {
          // قاعدة سعر: الميزان طبع السعر الإجمالي — نشتق الوزن = السعر ÷ سعر الكيلو
          const priceMinor = scalePriceToMinor(scale.priceRaw ?? 0, scale.rule.valueDecimals, cur.decimals)
          const perKg = getEffectivePrice(it.id, activePriceListId)
          if (perKg <= 0) {
            toast.show(`«${it.nameAr}» بلا سعر بيع للكيلو — حدّده أولاً لتفكيك باركود السعر`, 'error')
          } else {
            const weightKg = weightFromPrintedPrice(priceMinor, perKg)
            if (weightKg == null) {
              toast.show('باركود سعر بقيمة أصغر من أن تكوّن وزناً — راجع كسور القاعدة', 'error')
            } else {
              // إجمالي السطر = سعر الملصق بالقرش حرفياً (الوزن مشتق ومقرَّب)
              addToCart(it.id, weightKg, priceMinor)
              setPriceDerivedLine({ itemId: it.id, kg: weightKg, priceMinor })
              toast.show(`⚖️ ${it.nameAr} — ${fmt(priceMinor)} ${cur.symbol} ≈ ${weightKg} كجم من باركود الميزان`)
            }
          }
        }
        setQuery('')
        return
      }
      toast.show(`باركود ميزان لصنف غير معروف أو غير مسجل «بالوزن» (كود ${scale.itemCode}) — راجع قائمة PLU وإعداد الصنف`, 'error')
      setQuery('')
      return
    }
    if (filtered.length === 1) {
      addToCart(filtered[0].id)
      setQuery('')
    }
  }

  /** Enter في خانة البحث: يضيف النتيجة المحددة أو يمرّر للمسح المباشر */
  const submitSearchEntry = () => {
    const selected = searchResults[searchIndex] ?? searchResults[0]
    if (isScanEntry(query)) markScan()
    if (selected) {
      addToCart(selected.id)
      setQuery('')
      return
    }
    onSearchEnter()
  }

  const totals = useMemo(() => {
    try {
      if (!cart.length) return null
      return computeTotals(cart, invoiceDiscount, effectiveCountryVatPercent, setup.taxInclusive, 2)
    } catch { return null }
  }, [cart, invoiceDiscount, effectiveCountryVatPercent, setup.taxInclusive])

  // عمولة الموظف المنفّذ: نسبة % من صافي الفاتورة قبل الضريبة (نفس أساس
  // 'net' في الفاتورة المتقدمة) — بلا موظف مختار أو بنسبة صفر = بلا عمولة
  const commissionMinor = useMemo(() => {
    if (!commissionEmployeeId || !totals) return 0
    const pct = Number(commissionPercent) || 0
    if (pct <= 0) return 0
    try {
      return calculateInvoiceCommissionMinor({ basis: 'net', value: pct, grossMinor: totals.grossMinor, netMinor: totals.netMinor, profitMinor: totals.netMinor - totals.cogsMinor })
    } catch { return 0 }
  }, [commissionEmployeeId, commissionPercent, totals])

  // عند فتح شاشة الدفع: المبلغ النقدي يتعبأ تلقائياً بالإجمالي (قابل للتعديل — طلب المالك)
  useEffect(() => {
    if (payOpen && totals) setPaidCash(String(totals.totalMinor / 10 ** cur.decimals))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payOpen])

  /** المدفوع نقداً بالوحدة الصغرى — مضبوط بين 0 والإجمالي */
  const paidCashMinor = useMemo(() => {
    if (!totals) return 0
    try {
      const m = toMinor(paidCash || '0', cur.decimals)
      return Math.max(0, Math.min(m, totals.totalMinor))
    } catch { return 0 }
  }, [paidCash, totals, cur.decimals])
  const creditRemainder = totals ? totals.totalMinor - paidCashMinor : 0
  /** النقد المستلم من العميل قبل ضبطه على الإجمالي — المقبوض الفعلي في الدرج */
  const cashTenderedMinor = useMemo(() => {
    try { return Math.max(0, toMinor(paidCash || '0', cur.decimals)) } catch { return 0 }
  }, [paidCash, cur.decimals])
  /**
   * الباقي للعميل: الكاشير يكتب ما استلمه (مثلاً 50 لفاتورة 37.50).
   * قبل هذا الإصلاح كان المبلغ يُقصّ على الإجمالي بصمت فلا يرى الكاشير
   * كم يُرجع للعميل — أهم شاشة في بقالة نقدية.
   *
   * F8: المطلوب من العميل هو المبلغ **بعد** تقريب الفئات (هو ما يُقيَّد في
   * الدرج)، فالباقي = المستلم − المقرَّب. حسابه على الإجمالي قبل التقريب كان
   * يُرجع للعميل فرق التقريب نقداً فيبقى الدرج ناقصاً بلا سبب ظاهر.
   */
  const cashToCollectMinor = useMemo(() => {
    if (!totals) return 0
    const step = setup.cashRoundingStepMinor ?? 0
    if (!step) return totals.totalMinor
    try { return roundCashAmount(totals.totalMinor, step).roundedMinor } catch { return totals.totalMinor }
  }, [totals, setup.cashRoundingStepMinor])
  const changeDueMinor = Math.max(0, cashTenderedMinor - cashToCollectMinor)
  /**
   * F8: معاينة تقريب الفئات — الكاشير يرى ما سيُحصَّل فعلاً قبل إتمام البيع.
   * لا يغيّر الإجمالي المعروض ولا الضريبة؛ فرق التقريب يظهر صريحاً.
   */
  const cashRoundingPreview = useMemo(() => {
    if (!totals || !(setup.cashRoundingStepMinor ?? 0)) return null
    try {
      const r = roundCashAmount(totals.totalMinor, setup.cashRoundingStepMinor)
      return r.diffMinor === 0 ? null : r
    } catch { return null }
  }, [totals, setup.cashRoundingStepMinor])
  /** فئات نقدية سريعة (المبلغ المطلوب تقريباً لأقرب فئة) — تُملأ بالضغط */
  const quickCashMinor = useMemo(() => {
    if (!totals) return [] as number[]
    const unit = 10 ** cur.decimals
    const total = totals.totalMinor
    const steps = [5, 10, 50, 100].map((n) => Math.ceil(total / (n * unit)) * n * unit)
    /* F8: أول اقتراح هو المبلغ بعد تقريب الفئات — ما سيدفعه العميل نقداً */
    const rounded = (setup.cashRoundingStepMinor ?? 0) ? roundCashAmount(total, setup.cashRoundingStepMinor).roundedMinor : total
    return [...new Set([rounded, total, ...steps])].filter((v) => v >= Math.min(rounded, total)).slice(0, 5)
  }, [totals, cur.decimals, setup.cashRoundingStepMinor])

  /** طباعة إيصال فاتورة (المرحلة 5) — مع الرمز الضريبي عند تفعيل إحدى ميزتي
      الفاتورة الإلكترونية (زاتكا السعودية أو التحقق المحلي المصري) */
  /** وسائط رمز الفاتورة — مصدر واحد للتوليد والتجميد */
  const taxArgsFor = (sale: {
    invoiceNumber: string
    date: string
    totals: ReturnType<typeof computeTotals>
    branchId?: number | null
    warehouseId?: number | null
    treasury?: string
    lines?: CartLine[]
  }) => documentTaxBarcodeArgs(null, sale, {
    invoiceNumber: sale.invoiceNumber,
    dateIso: sale.date,
    totalMinor: sale.totals.totalMinor,
    taxMinor: sale.totals.taxMinor,
  })

  const printSale = async (sale: { invoiceNumber: string; refCode?: string; date: string; lines: CartLine[]; totals: ReturnType<typeof computeTotals>; payment: 'cash' | 'credit'; customerId: number | null; paidMinor?: number; taxQrPayload?: string; branchId?: number | null; warehouseId?: number | null; treasury?: string; taxPercent?: number; taxInclusive?: boolean; roundingVersion?: 2 }) => {
    const documentSettings = resolveDocumentPrintSettings(sale)
    /* الرمز المجمّد على الفاتورة أولاً — إيصال فاتورة قديمة يجب أن يطابق
       الرمز الذي طُبع يوم البيع، لا رمزاً ببيانات إعدادات اليوم. */
    const qrDataUrl = sale.taxQrPayload && documentSettings.identityComplete
      ? qrDataUrlFromPayload(sale.taxQrPayload)
      : await maybeTaxBarcode(taxArgsFor(sale))
    const model = buildReceiptModel({
      invoiceNumber: sale.invoiceNumber,
      refCode: sale.refCode,
      dateIso: sale.date,
      lines: sale.lines,
      roundingVersion: sale.roundingVersion,
      totals: sale.totals,
      payment: sale.payment,
      paidMinor: sale.paidMinor, // الدفع المجزأ: يطبع المدفوع/المتبقي (بلاغ المالك)
      operatorName: activeUser?.nameAr ?? setup.ownerName ?? 'المالك',
      customerName: sale.customerId ? customers.find((c) => c.id === sale.customerId)?.nameAr ?? null : null,
      customerLines: invoiceCustomerLines(sale.customerId ? customers.find((c) => c.id === sale.customerId) : null, documentSettings.receipt), thermalCustomerLines: invoiceCustomerLines(sale.customerId ? customers.find((c) => c.id === sale.customerId) : null, { ...documentSettings.receipt, showCustomerDetails: true }),
      taxPercent: sale.taxPercent ?? documentSettings.setup.vatPercent,
      taxInclusive: sale.taxInclusive ?? documentSettings.setup.taxInclusive,
      settings: documentSettings.receipt,
    })
    if (qrDataUrl) model.qrDataUrl = qrDataUrl
    // القالب من شريط الكاشير تجاوز مؤقت؛ printModelWithTemplate يفتح المعاينة
    // افتراضياً ويحترم الطباعة الصامتة المضبوطة في هوية فرع المستند.
    printModelWithTemplate(model, cur, documentSettings.receipt, posTemplate, {
      resolveSettings: () => resolveDocumentPrintSettings(sale).receipt,
    })
  }

  const [lastSale, setLastSale] = useState<Parameters<typeof printSale>[0] | null>(null)

  /* شريط اختيار قالب الطباعة (طلب المالك): حراري/A4/A5 حصري — تجاوز مؤقت لهذه الجلسة فقط،
     لا يكتب شيئاً في إعدادات الطباعة الدائمة، ومتاح للكاشير بلا أي صلاحية إضافية.
     يبدأ على القالب الدائم من الإعدادات (حراري افتراضاً)؛ للفاتورة الطارئة يكفي ضغط
     A4/A5 قبل التحصيل ثم العودة بضغطة واحدة. */
  const [posTemplate, setPosTemplate] = useState<InvoiceTemplate>(receipt.defaultTemplate)
  const [quickPrintOpen, setQuickPrintOpen] = useState(false)

  // تجاوز بيع منتهي الصلاحية بموافقة المدير (القرار 8) — يُسجَّل اسمه على الفاتورة
  /* مخزن البيع أعلى الفاتورة — لا اختيار مبهم: يبدأ بالمخزن الافتراضي أو الرئيسي */
  const [saleWarehouseId, setSaleWarehouseId] = useState<number | null>(defaultSaleWarehouseId)
  const saleBranchId = branches.find((branch) => branch.warehouseId === (saleWarehouseId ?? defaultSaleWarehouseId))?.id
  const activePaymentTerminals = paymentTerminals.filter((terminal) => {
    if (terminal.status !== 'active') return false
    if (saleBranchId != null && terminal.branchId !== String(saleBranchId)) return false
    if (!activeUser || activeUser.roleId === 'owner' || !activeUser.paymentTerminalAccess) return true
    return activeUser.paymentTerminalAccess.grants.some((grant) => grant.terminalId === terminal.id && grant.operations.includes('charge'))
  })
  const [expiredBlock, setExpiredBlock] = useState<string[] | null>(null)
  // ترقية القرار 8 لنمط POS العالمي: تجاوز الصلاحية برقم مشرف سري موثق
  // (لا مجرد كتابة اسم) — المالك/المخول بـsales.expiry.override يمر مباشرة
  const expiryApproval = useSupervisorApproval('sales.expiry.override')
  // حارس حد الائتمان (نمط SAP B1): بيع آجل يتجاوز حد العميل ⇒ حوار اعتماد مدير
  const creditApproval = useSupervisorApproval('sales.credit.override')
  // أرضية السعر (DEXEF/الأمين): البيع تحت الحد الأدنى للصنف باعتماد مدير فقط
  const priceFloorApproval = useSupervisorApproval('sales.price.edit')
  // نحفظ اعتماد الصلاحية المرافق — فاتورة فيها التجاوزان معاً لا تفقد الأول عند اعتماد الثاني
  const [creditBlock, setCreditBlock] = useState<{ message: string; expiryOverrideBy?: string } | null>(null)
  // الخصومات (سطر/فاتورة): كاشير بلا sales.discount.grant يفتح القفل برقم مشرف
  // مرة واحدة لكل سلة (نمط Square: passcode لكل خصم مقيد) — يُسجل المعتمد
  const discountApproval = useSupervisorApproval('sales.discount.grant')
  const [discountUnlockedBy, setDiscountUnlockedBy] = useState<string | null>(null)
  const discountLocked = discountApproval.willAskPin && discountUnlockedBy === null

  /* ─── سد فجوة مستقبلية — النشاط #5 (صيدلية): أصناف خاضعة للرقابة/تستلزم روشتة ───
     قبل إتمام أي بيع يحوي صنفاً من النوعين، نطلب بيانات المريض/الطبيب الواصف
     مرة واحدة لكل سلة؛ للروشتة نعيد استخدام نفس نموذج core/prescription.ts
     الجاهز في وحدة العيادة بدل بناء نموذج جديد. */
  const cartControlledLines = useMemo(() => cart.filter((line) => items.find((it) => it.id === line.itemId)?.isControlled), [cart, items])
  const cartRxLines = useMemo(() => cart.filter((line) => items.find((it) => it.id === line.itemId)?.requiresPrescription), [cart, items])
  const needsPharmacyCompliance = cartControlledLines.length > 0 || cartRxLines.length > 0
  const [pharmacyComplianceOpen, setPharmacyComplianceOpen] = useState(false)
  const [pharmacyConfirmed, setPharmacyConfirmed] = useState(false)
  const [pharmacyPatientName, setPharmacyPatientName] = useState('')
  const [pharmacyPrescriberName, setPharmacyPrescriberName] = useState('')
  const [pharmacyIdNumber, setPharmacyIdNumber] = useState('')
  const [pharmacyRxLines, setPharmacyRxLines] = useState<RxLine[]>([])
  const openPharmacyCompliance = () => {
    setPharmacyRxLines(cartRxLines.map((line) => ({ ...emptyRxLine(), medication: line.nameAr })))
    setPharmacyComplianceOpen(true)
  }
  const confirmPharmacyCompliance = () => {
    if (!pharmacyPatientName.trim()) { toast.show('اسم المريض مطلوب', 'error'); return }
    if (!pharmacyPrescriberName.trim()) { toast.show('اسم الطبيب الواصف مطلوب', 'error'); return }
    if (cartRxLines.length > 0) {
      const errors = validateRxLines(pharmacyRxLines)
      if (errors.length) { toast.show(errors[0], 'error'); return }
    }
    setPharmacyConfirmed(true)
    setPharmacyComplianceOpen(false)
    const [expiryOverrideBy, creditLimitOverrideBy, priceFloorOverrideBy] = pendingFinishArgs ?? []
    executeSale(expiryOverrideBy, creditLimitOverrideBy, priceFloorOverrideBy)
  }
  const unlockDiscount = () => discountApproval.request((approvedBy) => {
    setDiscountUnlockedBy(approvedBy ?? 'المشرف')
    toast.show(`فُتحت الخصومات لهذه السلة — اعتمدها «${approvedBy ?? 'المشرف'}» ✓`)
  })

  const [pendingFinishArgs, setPendingFinishArgs] = useState<[string?, string?, string?] | null>(null)

  const executeSale = (expiryOverrideBy?: string, creditLimitOverrideBy?: string, priceFloorOverrideBy?: string) => {
    if (postingRef.current) return
    postingRef.current = true
    setIsPosting(true)
    void withInvoiceCommitLock(async () => { await useRawDataStore.persist.rehydrate() }, () => {
    try {
      const selectedTerminal = payment === 'terminal' ? activePaymentTerminals.find((row) => row.id === paymentTerminalId) : null
      if (payment === 'terminal' && !selectedTerminal) throw new Error('اختر ماكينة دفع نشطة')
      if (terminalCardLast4 && !/^\d{4}$/.test(terminalCardLast4)) throw new Error('آخر أربعة أرقام يجب أن تكون 4 أرقام')
      const sale = postSale({
        salesRepEmployeeId,
        lines: cart,
        prescription: cartRxLines.length > 0 ? { patientName: pharmacyPatientName, prescriberName: pharmacyPrescriberName, rxLines: pharmacyRxLines } : null,
        // v1.0.12: العميل المختار يُسجل دائماً — كسب نقاط الولاء وكشف حسابه،
        // والقيد يتحدد بالمدفوع فقط (نقدي كامل = خزينة، لا ذمة) فلا أثر محاسبي
        customerId: customerId ?? null,
        payment: payment === 'credit' || (payment === 'cash' && creditRemainder > 0) ? 'credit' : 'cash',
        invoiceDiscountPercent: invoiceDiscount,
        taxPercent: effectiveCountryVatPercent,
        taxInclusive: setup.taxInclusive,
        treasury: selectedTerminal?.settlementAccountCode ?? treasury,
        paidMinor: payment === 'credit' ? 0 : payment === 'terminal' ? (totals?.totalMinor ?? 0) : paidCashMinor,
        expiryOverrideBy: expiryOverrideBy ?? null,
        creditLimitOverrideBy: creditLimitOverrideBy ?? null,
        priceFloorOverrideBy: priceFloorOverrideBy ?? null,
        allowNegativeStock: setup.allowNegativeStock, // من الإعدادات العامة (طلب المالك)
        /* F8: تقريب الفئات النقدية من الإعدادات — 0 = بلا تقريب */
        cashRoundingStepMinor: setup.cashRoundingStepMinor ?? 0,
        warehouseId: saleWarehouseId, // الأمر 8: المخزن المختار أعلى الفاتورة
        ...(selectedTerminal ? { terminalPayment: { terminalId: selectedTerminal.id, providerReference: terminalReference.trim(), ...(terminalCardLast4 ? { cardLast4: terminalCardLast4 } : {}) } } : {}),
        ...(commissionEmployeeId && commissionMinor > 0 ? { staffCommission: { employeeId: commissionEmployeeId, amountMinor: commissionMinor } } : {}),
      })
      setLastInvoice(sale.invoiceNumber)
      /* تجميد الرمز عند البيع: كل إعادة طباعة لاحقة تقرأ نفس الحمولة */
      const frozenPayload = taxBarcodePayload(taxArgsFor(sale))
      if (frozenPayload) attachSaleTaxQr(sale.id, frozenPayload)
      setLastSale({ ...sale, taxQrPayload: frozenPayload })
      // سد فجوة مستقبلية — النشاط #5 (صيدلية): تسجيل صرف كل صنف خاضع للرقابة في سجل مستقل
      for (const line of cartControlledLines) {
        addControlledDispense({ itemId: line.itemId, qty: line.qty, patientName: pharmacyPatientName, prescriberName: pharmacyPrescriberName, idNumber: pharmacyIdNumber, saleId: sale.id })
      }
      setCart([]); setQtyDrafts({}); setSelectedCartIndex(null)
      setDiscountUnlockedBy(null)
      setInvoiceDiscount(0)
      setPayOpen(false)
      setPayment('cash')
      setPaymentTerminalId(''); setTerminalReference(''); setTerminalCardLast4('')
      setCustomerId(null)
      setPaidCash('')
      setExpiredBlock(null)
      setPharmacyConfirmed(false)
      setPharmacyPatientName(''); setPharmacyPrescriberName(''); setPharmacyIdNumber(''); setPharmacyRxLines([])
      setPendingFinishArgs(null)
      setSalesRepEmployeeId(null); setCommissionEmployeeId(null); setCommissionPercent('')
      toast.show(`تمت الفاتورة ${sale.invoiceNumber} — القيد المحاسبي تولّد تلقائياً ✓`)
      if (autoPrintAfterSale) printSale(sale)
    } catch (e) {
      // بيع يمس كمية منتهية: حوار موافقة المدير بدل رسالة الخطأ (القرار 8)
      if (e instanceof ExpiredStockError) {
        setExpiredBlock(e.itemNames)
        return
      }
      // تجاوز حد الائتمان: حوار اعتماد مدير بدل الرسالة (نمط SAP B1)
      if (e instanceof CreditLimitError) {
        setCreditBlock({ message: e.message, expiryOverrideBy })
        return
      }
      // بيع تحت الحد الأدنى للسعر (نمط DEXEF/الأمين): اعتماد مدير موثق
      if (e instanceof PriceFloorError) {
        priceFloorApproval.request((approvedBy) => finishSale(expiryOverrideBy, creditLimitOverrideBy, approvedBy ?? 'المشرف'))
        return
      }
      toast.show((e as Error).message, 'error')
    }
    }).catch((e: unknown) => toast.show(e instanceof Error ? e.message : 'تعذّر تأمين حفظ الفاتورة', 'error'))
      .finally(() => { postingRef.current = false; setIsPosting(false) })
  }

  const finishSale = (expiryOverrideBy?: string, creditLimitOverrideBy?: string, priceFloorOverrideBy?: string) => {
    if (!cart.length) return
    // سد فجوة مستقبلية — النشاط #5 (صيدلية): بيع يحوي صنفاً خاضعاً للرقابة أو يستلزم
    // روشتة لا يتم حتى تُجمع بيانات المريض/الطبيب الواصف مرة واحدة لهذه السلة
    if (needsPharmacyCompliance && !pharmacyConfirmed) {
      setPendingFinishArgs([expiryOverrideBy, creditLimitOverrideBy, priceFloorOverrideBy])
      openPharmacyCompliance()
      return
    }
    executeSale(expiryOverrideBy, creditLimitOverrideBy, priceFloorOverrideBy)
  }

  /* العروض/الباقات (سد فجوة السوق): زر 🎁 يضيف مكونات الباقة كسطور عادية */

  const [promoPickOpen, setPromoPickOpen] = useState(false)

  const livePromotions = useMemo(() => {

    const now = new Date().toISOString()

    return promotions.filter((p) => promotionActiveOn(p, now))

  }, [promotions])

  const addPromotionToCart = (promotionId: number) => {

    try {

      const lines = getPromotionCartLines(promotionId, 1)

      setCart((prev) => [...prev, ...lines])

      setPromoPickOpen(false)

      const promo = promotions.find((p) => p.id === promotionId)

      toast.show(`🎁 أُضيفت باقة «${promo?.nameAr ?? ''}» للسلة`)

    } catch (e) { toast.show((e as Error).message, 'error') }

  }

  const removeSelectedCartLine = () => {
    if (selectedCartIndex == null || !cart[selectedCartIndex]) return
    if (cart.length === 1) setSalesRepEmployeeId(null)
    setCart((current) => current.filter((_, index) => index !== selectedCartIndex))
    setQtyDrafts({})
    setSelectedCartIndex(null)
  }

  const holdCart = () => {
    if (!cart.length) return
    setHeld((h) => [...h, { id: Date.now(), label: `فاتورة معلقة ${h.length + 1}`, lines: cart, discount: invoiceDiscount, salesRepEmployeeId }])
    setSalesRepEmployeeId(null)
    setCart([]); setQtyDrafts({}); setSelectedCartIndex(null)
    setInvoiceDiscount(0)
    toast.show('عُلّقت الفاتورة — استكملها من الزر الأصفر')
  }

  const resumeCart = (hc: HeldCart) => {
    if (cart.length) { toast.show('أفرغ السلة الحالية أو علّقها أولاً', 'error'); return }
    setCart(hc.lines)
    setSalesRepEmployeeId(hc.salesRepEmployeeId ?? null)
    setSelectedCartIndex(null)
    setInvoiceDiscount(hc.discount)
    setHeld((h) => h.filter((x) => x.id !== hc.id))
  }

  return (
    <div data-pos-layout={posLayout} aria-busy={isPosting} className={`relative pos-workspace pos-layout-${posLayout} ${isFastList ? 'pos-fast-list' : isVisualGrid ? 'pos-visual-grid' : isDetailCards ? 'pos-detail-cards' : ''} flex flex-col gap-2 h-[calc(100vh-6.5rem)]`}>
      {/* ═══ يمين: الأصناف والبحث ═══ */}
      <div className="relative flex flex-col gap-2 shrink-0">
        <div ref={searchBoxRef} className="anim-up relative">
          <ScanBarcode size={17} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-brand-500" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSearchIndex(0) }}
            onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setSearchIndex((i) => Math.min(searchResults.length - 1, i + 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setSearchIndex((i) => Math.max(0, i - 1)) } else if (e.key === 'Escape') { setQuery('') } else if (e.key === 'Enter') { e.preventDefault(); submitSearchEntry() } }}
            placeholder="F2 بحث · امسح الباركود أو اكتب الاسم · Enter إضافة · F8 نقدي · F9 دفع"
            className={`${inputCls} pr-10 py-3 text-base border-brand-300 dark:border-brand-700 shadow-sm`}
          />
        </div>

        {/* الفواتير المعلقة */}
        {held.length > 0 && (
          <div className="anim-pop flex gap-2 flex-wrap">
            {held.map((hc) => (
              <button
                key={hc.id}
                onClick={() => resumeCart(hc)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-400 text-xs font-bold hover:scale-105 transition-transform duration-200"
              >
                <PlayCircle size={13} /> {hc.label} ({hc.lines.length} أصناف)
              </button>
            ))}
          </div>
        )}

        {/* بلاغ المالك: «لا تظهر أي صفحة منبثقة لاختيار الصنف». النافذة الآن تُركَّب على
            <body> بإحداثيات الحقل (layer-picker) فلا يحجبها أي عنصر، وتظهر حتى بلا نتائج
            برسالة واضحة بدل الصمت. */}
        {searchOpen && (
          <OverlayPortal>
            <div
              role="dialog"
              aria-label="نتائج بحث الأصناف في الكاشير"
              dir="rtl"
              style={searchMenuStyle}
              className="layer-picker flex flex-col overflow-hidden rounded-2xl border border-emerald-300/60 bg-white shadow-2xl dark:border-emerald-800 dark:bg-card-dark"
              onMouseDown={(event) => event.preventDefault()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-emerald-500/10 px-3 py-2 dark:border-slate-700">
                <b className="text-[11px] font-black text-emerald-700 dark:text-emerald-300">نتائج البحث «{query.trim()}» — {filtered.length} صنف</b>
                <button type="button" onClick={() => { setQuery(''); searchRef.current?.focus() }} className="rounded-lg px-2 py-0.5 text-[11px] font-bold text-slate-500 hover:bg-slate-500/10">إغلاق Esc</button>
              </div>
              {searchResults[searchIndex] && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-emerald-500/5 px-3 py-2 dark:border-slate-700">
                  <div className="min-w-0">
                    <span className="ml-2 font-mono text-[10px] text-slate-500" dir="ltr">{searchResults[searchIndex].sku || searchResults[searchIndex].barcodes?.[0] || searchResults[searchIndex].id}</span>
                    <b className="text-[12px]">{searchResults[searchIndex].nameAr}</b>
                  </div>
                  <div className="flex gap-1">
                    <button type="button" onClick={() => goTo(`/inventory/items?edit=${searchResults[searchIndex].id}`)} className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-bold text-sky-700 dark:border-slate-700 dark:text-sky-300">✎ تعديل</button>
                    <button type="button" onClick={() => goTo(`/inventory/items?card=${searchResults[searchIndex].id}`)} className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-bold text-violet-700 dark:border-slate-700 dark:text-violet-300">↗ حركة الصنف</button>
                    <button type="button" onClick={() => goTo(`/sales/price-lists?item=${searchResults[searchIndex].id}`)} className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-bold text-emerald-700 dark:border-slate-700 dark:text-emerald-300">٪ الأسعار</button>
                  </div>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-auto p-1">
                {searchResults.length === 0
                  ? <div className="p-5 text-center text-[12px] text-slate-500">لا يوجد صنف مطابق لـ«{query.trim()}» — جرّب جزءاً من الاسم أو الكود أو امسح الباركود.<div className="mt-1 text-[10px] text-slate-400">Enter يبحث عن باركود ميزان أو رقم سيريال مباشرة.</div></div>
                  : searchResults.map((item, index) => (
                    <button
                      key={item.id}
                      type="button"
                      data-pos-result="true"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => setSearchIndex(index)}
                      onDoubleClick={() => { addToCart(item.id); setQuery(''); searchRef.current?.focus() }}
                      className={`w-full grid grid-cols-[auto_1fr_auto] items-center gap-3 px-3 py-2 rounded-lg text-right text-xs ${index === searchIndex ? 'bg-emerald-500/15 ring-1 ring-emerald-500/40' : 'hover:bg-emerald-500/10'}`}
                    >
                      <span className="font-mono text-[10px] text-slate-500" dir="ltr">{item.sku || item.barcodes?.[0] || item.id}</span>
                      <span className="truncate font-bold">{item.nameAr}<span className="mr-2 text-[10px] font-normal text-slate-400">رصيد {item.stockQty}</span>
                        {(() => {
                          const ne = nearestExpiry.get(item.id)
                          if (!ne) return null
                          if (ne.daysLeft < 0) return <span className="mr-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-600">منتهٍ</span>
                          if (ne.daysLeft <= 30) return <span className="mr-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-600">⏳ ينتهي خلال {ne.daysLeft} يوم</span>
                          return null
                        })()}
                        {item.isControlled && <span className="mr-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-violet-500/15 text-violet-600">☠️ خاضع للرقابة</span>}
                        {item.requiresPrescription && <span className="mr-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-sky-500/15 text-sky-600">📋 روشتة</span>}
                      </span>
                      <span className="whitespace-nowrap font-black text-emerald-700 dark:text-emerald-300">{fmt(item.priceMinor)}</span>
                    </button>
                  ))}
              </div>
              <div className="border-t border-slate-100 px-3 py-1.5 text-[10px] text-slate-400 dark:border-slate-800">↑↓ للتنقل · Enter للإضافة · ضغطتان على الصنف تضيفه فوراً</div>
            </div>
          </OverlayPortal>
        )}
        <div className="text-[10px] text-slate-400 px-1">اكتب اسم الصنف أو امسح الباركود ثم اضغط Enter — لا توجد بطاقات تشغل مساحة الفاتورة.</div>
      </div>

      {/* ═══ يسار: السلة ═══ */}
      <div className="flex-1 min-h-0 flex flex-col rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 overflow-hidden anim-up" style={{ animationDelay: '80ms' }}>
        {priceDerivedLine && (
          <div data-scale-price-derived className="flex items-start justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-4 py-2 text-[11.5px] text-amber-800 dark:text-amber-300">
            <span className="leading-relaxed">
              ⚖️ وزن مُشتق من <b>سعر</b> الملصق: {items.find((it) => it.id === priceDerivedLine.itemId)?.nameAr ?? `صنف #${priceDerivedLine.itemId}`} —{' '}
              <b dir="ltr" className="tabular-nums">{priceDerivedLine.kg.toFixed(3)} kg</b> مقابل {fmt(priceDerivedLine.priceMinor)} {cur.symbol}.
              المبلغ المدفوع مطابق للملصق حرفياً ({fmt(priceDerivedLine.priceMinor)}) والوزن للخصم من المخزون فقط. إن غيّرت الكمية يدوياً يعود السعر لسعر الكيلو.
            </span>
            <button type="button" onClick={() => setPriceDerivedLine(null)} className="shrink-0 font-black underline">تم</button>
          </div>
        )}
        {scaleReadingFresh && liveScaleReading && (
          <div data-scale-banner className="flex items-center justify-between gap-2 px-4 py-2 bg-sky-500/10 border-b border-sky-500/20 text-[11.5px] text-sky-700 dark:text-sky-300">
            <span className="flex items-center gap-1.5 font-bold">
              <Scale size={13} /> وزن حيّ من الميزان: <b dir="ltr" className="tabular-nums">{liveScaleReading.kg.toFixed(3)} kg</b>
            </span>
            {cart[selectedCartIndex ?? -1]?.soldByWeight ? (
              <button
                type="button"
                onClick={() => applyLiveScaleWeight()}
                className="font-black underline hover:text-sky-900 dark:hover:text-sky-100"
              >
                طبّق على «{cart[selectedCartIndex!].nameAr}»
              </button>
            ) : (
              <span className="text-slate-500 dark:text-slate-400">اختر سطر صنف موزون ثم اضغط التطبيق</span>
            )}
          </div>
        )}
        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
          <span className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <ShoppingCart size={17} className="text-emerald-500" /> السلة ({cart.length})
            {openShift ? (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 font-bold">وردية #{openShift.id}</span>
            ) : (
              <button
                onClick={() => setShiftOpenModal(true)}
                title={shiftPolicy.required ? `${shiftPolicy.messageAr} — اضغط لفتحها الآن` : shiftPolicy.messageAr}
                className={`text-[10px] px-2 py-0.5 rounded-full font-bold transition-all hover:scale-105 ${shiftPolicy.required ? 'bg-rose-500/10 text-rose-600 border border-rose-500/30 animate-pulse' : shiftPolicy.hintOnly ? 'bg-amber-500/10 text-amber-600 border border-amber-500/30' : 'bg-slate-400/10 text-slate-400'}`}
              >
                {shiftPolicy.hintOnly ? '💡 وردية اختيارية' : shiftPolicy.required ? '⛔ افتح وردية أولاً' : 'بلا وردية'}
              </button>
            )}
          </span>
          <div className="flex gap-1.5 items-center">
            {warehouses.length > 1 && (
              <QuickSelect
                value={saleWarehouseId ?? defaultSaleWarehouseId ?? ''}
                onChange={(e) => setSaleWarehouseId(e.target.value === '' ? defaultSaleWarehouseId : Number(e.target.value))}
                title="المخزن الذي تُصرف منه هذه الفاتورة (الأمر 8)"
                className="text-[11px] font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1.5 max-w-[8.5rem]"
              >
                {warehouses.map((w) => <option key={w.id} value={w.id}>🏬 {w.nameAr}{w.isMain ? ' (الرئيسي)' : ''}</option>)}
              </QuickSelect>
            )}
            {(customers.some((c) => c.priceListId != null) || (loyalty.enabled && customers.length > 0)) && (
              <div className="flex items-center gap-1" title="اختيار العميل يسعّر السلة بقائمته ويكسب نقاط الولاء">
                <div className="w-44">
                  <CustomerQuickPicker
                    parties={customers.map((c) => ({ ...c, nameAr: [c.nameAr, c.priceListId != null ? priceLists.find((l) => l.id === c.priceListId && l.isActive)?.nameAr : null].filter(Boolean).join(' — ') }))}
                    value={customerId ?? 0}
                    onChange={pickCustomer}
                    cashLabel="عميل نقدي"
                    label="بحث العميل وقائمة الأسعار"
                    partyInfo={customerPickerInfo}
                    onConfirm={() => searchRef.current?.focus()}
                  />
                </div>
                {/* v1.0.12 (سد فجوة الولاء بالكاشير — نمط Square): رصيد نقاط العميل المختار وزر استبداله رصيداً دائناً */}
                {loyalty.enabled && selectedCustomer && (selectedCustomer.loyaltyPoints ?? 0) > 0 && (
                  <span className="flex items-center gap-1 text-[11px] font-bold px-2 py-1 rounded-lg bg-pink-500/10 text-pink-600 dark:text-pink-300" title={`= ${fmt((selectedCustomer.loyaltyPoints ?? 0) * loyalty.redeemValueMinor)} ${cur.symbol} — يُستبدل رصيداً دائناً في حساب العميل (1104) يخصم من مشترياته القادمة`}>
                    ⭐ {(selectedCustomer.loyaltyPoints ?? 0).toLocaleString('en-US')}
                    {(selectedCustomer.loyaltyPoints ?? 0) >= loyalty.minRedeemPoints && (
                      <button
                        type="button"
                        onClick={() => {
                          const points = selectedCustomer.loyaltyPoints ?? 0
                          const capped = loyalty.maxRedeemPoints > 0 ? Math.min(points, loyalty.maxRedeemPoints) : points
                          if (capped < points) { toast.show(`سقف الاستبدال للعملية الواحدة ${loyalty.maxRedeemPoints} نقطة — سيُستبدل ${capped} نقطة الآن`); }
                          try {
                            const res = redeemLoyaltyPoints(selectedCustomer.id, capped)
                            toast.show(`استُبدلت ${capped} نقطة برصيد دائن ${fmt(res.valueMinor)} ${cur.symbol} لـ${selectedCustomer.nameAr} ✓`)
                          } catch (err) { toast.show((err as Error).message, 'error') }
                        }}
                        className="underline hover:text-pink-700 dark:hover:text-pink-100"
                      >استبدال</button>
                    )}
                  </span>
                )}
                {customerId ? <button type="button" title="تعديل بيانات العميل" onClick={() => setPartyEditorOpen(true)} className="rounded-lg border border-sky-300 p-1.5 text-sky-700 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-300"><Pencil size={14}/></button> : null}
              </div>
            )}
            {livePromotions.length > 0 && (
              <button onClick={() => setPromoPickOpen(true)} title="إضافة عرض/باقة للسلة" className="p-2 rounded-lg text-pink-500 hover:bg-pink-500/10 transition-all duration-200 hover:scale-110">
                <Gift size={17} />
              </button>
            )}
            <button onClick={holdCart} disabled={!cart.length} title="تعليق الفاتورة" className="p-2 rounded-lg text-amber-500 hover:bg-amber-500/10 disabled:opacity-30 transition-all duration-200 hover:scale-110">
              <PauseCircle size={17} />
            </button>
            <button onClick={() => { setCart([]); setQtyDrafts({}); setSelectedCartIndex(null); setInvoiceDiscount(0); setSalesRepEmployeeId(null) }} disabled={!cart.length} title="إفراغ السلة بالكامل" className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30 transition-all duration-200 hover:scale-110">
              <X size={17} />
            </button>
            <button onClick={removeSelectedCartLine} disabled={selectedCartIndex == null || !cart[selectedCartIndex]} title="اختر سطرًا ثم احذفه" className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-2 py-1 text-[10px] font-black text-rose-600 hover:bg-rose-500/10 disabled:cursor-not-allowed disabled:opacity-30 dark:border-rose-800 dark:text-rose-300">
              <Trash2 size={15} /> حذف السطر
            </button>
          </div>
        </div>
        {/* خيارات الطباعة مخفية وتظهر فقط عند طلب تغيير القالب */}
        <div className="px-4 py-1.5 border-b border-slate-100 dark:border-slate-800 flex justify-end">
          <details className="relative group">
            <summary className="list-none cursor-pointer inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
              <Printer size={12}/> {INVOICE_TEMPLATE_OPTIONS.find(t=>t.id===posTemplate)?.label ?? 'قالب الطباعة'}
            </summary>
            <div className="absolute left-0 top-full z-30 mt-1 w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-card-dark p-1.5 shadow-xl">
              {INVOICE_TEMPLATE_OPTIONS.map(t=><button key={t.id} onClick={(e)=>{setPosTemplate(t.id);(e.currentTarget.closest('details') as HTMLDetailsElement)?.removeAttribute('open')}} className={`w-full text-right px-2 py-1.5 rounded-lg text-[11px] ${posTemplate===t.id?'bg-emerald-500/10 text-emerald-600 font-bold':'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{t.label}<span className="block text-[9px] text-slate-400">{t.sub}</span></button>)}
              <button onClick={()=>setQuickPrintOpen(true)} className="w-full text-right px-2 py-1.5 mt-1 border-t border-slate-100 dark:border-slate-800 text-[10px] text-slate-500"><Settings2 size={11} className="inline ml-1"/>إعدادات إضافية</button>
            </div>
          </details>
        </div>

        {/* min-h-0 (لا 16rem): القيمة الإجبارية كانت تدفع شريط الدفع خارج الإطار المقصوص فيختفي الزر (بلاغ المالك) */}
        <div className="flex-1 overflow-y-auto min-h-0">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-300 dark:text-slate-600 p-6">
              <ShoppingCart size={44} className="mb-3 opacity-40" />
              <span className="text-sm font-bold">السلة فارغة</span>
              <span className="text-xs mt-1">امسح باركوداً أو اضغط صنفاً من الشبكة</span>
              {lastInvoice && (
                <span className="mt-4 text-[11px] px-3 py-1.5 rounded-full bg-emerald-500/10 text-emerald-600 font-bold flex items-center gap-1.5">
                  <CheckCircle2 size={12} /> آخر فاتورة: {lastInvoice}
                  {lastSale && (
                    <button
                      onClick={() => { printSale(lastSale); toast.show('أُرسل الإيصال للطباعة 🖨️') }}
                      title="طباعة الإيصال"
                      className="mr-1 p-1 rounded-md hover:bg-emerald-500/15 transition-colors"
                    >
                      <Printer size={13} />
                    </button>
                  )}
                </span>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {/* رأس أعمدة السلة */}
              <div className={`grid ${cartGrid} gap-2 items-center px-4 py-2 text-[10px] font-bold text-slate-400 bg-slate-50/80 dark:bg-slate-900/40 sticky top-0 z-10`}>
                <span>الصنف</span>
                <span className="text-center">الكمية</span>
                <span className="text-center">السعر</span>
                {showTaxCol && <span className="text-center" title="النسبة الفعلية لكل سطر: نسبة البلد تلقائياً أو النسبة الخاصة بالصنف">ضريبة</span>}
                <span className="text-center">خصم ٪</span>
                <span className="text-left">الإجمالي</span>
              </div>
              {cart.map((l, i) => (
                <div key={i} data-entry-row aria-selected={selectedCartIndex === i} onClick={() => setSelectedCartIndex(i)} className={`anim-pop entry-grid grid ${cartGrid} gap-2 items-center px-4 py-3 transition-colors duration-150 ${selectedCartIndex === i ? 'bg-emerald-500/15 ring-1 ring-inset ring-emerald-500/50' : 'hover:bg-emerald-500/[0.03]'}`}>
                  {/* الصنف: الاسم + سعر الوحدة */}
                  <div className="min-w-0">
                    <div className="font-bold text-[13px] text-slate-800 dark:text-white truncate leading-snug">
                      {l.soldByWeight && <span className="ml-1">⚖️</span>}{l.nameAr}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5">
                      <span>{fmt(l.unitPriceMinor)} {cur.symbol} / {l.soldByWeight ? 'كجم' : (l.unitLabel ?? 'وحدة')}</span>
                      {/* منتقي الوحدة (صيدلية: قطعة/شريط/علبة) — يظهر فقط لصنف متعدد الوحدات بلا سيريالات */}
                      {(() => {
                        const it = items.find((x) => x.id === l.itemId)
                        if (!it || it.extraUnits.length === 0 || (l.serials && l.serials.length > 0)) return null
                        return (
                          <QuickSelect
                            value={l.unitLabel ?? it.baseUnit}
                            onChange={(e) => setLineUnit(i, e.target.value)}
                            className="text-[10px] font-bold rounded-md border border-slate-200 dark:border-slate-700 bg-transparent px-1 py-0.5 text-fuchsia-600 outline-none"
                          >
                            <option value={it.baseUnit}>{it.baseUnit}</option>
                            {it.extraUnits.map((u) => <option key={u.nameAr} value={u.nameAr}>{u.nameAr} ×{u.factor}</option>)}
                          </QuickSelect>
                        )
                      })()}
                    </div>
                    {/* مخزن السطر: عدم وجود قيمة صريحة يعني وراثة مخزن رأس الفاتورة. */}
                    {warehouses.length > 1 && (
                      <QuickSelect
                        value={l.warehouseId ?? ''}
                        onChange={(e) => setCart((current) => current.map((line, index) => (
                          index === i ? { ...line, warehouseId: e.target.value === '' ? null : Number(e.target.value) } : line
                        )))}
                        title="اختر مخزناً لهذا السطر، أو اتركه يتبع مخزن الفاتورة"
                        className="mt-1 text-[10px] font-bold rounded-md border border-amber-200 dark:border-amber-800 bg-amber-500/[0.06] px-1.5 py-0.5 text-amber-700 dark:text-amber-300 outline-none max-w-full"
                      >
                        <option value="">🏬 مخزن الفاتورة — {warehouses.find((w) => w.id === (saleWarehouseId ?? defaultSaleWarehouseId))?.nameAr ?? 'الرئيسي'}</option>
                        {warehouses.map((warehouse) => (
                          <option key={warehouse.id} value={warehouse.id}>{warehouse.nameAr}{warehouse.isMain ? ' (الرئيسي)' : ''}</option>
                        ))}
                      </QuickSelect>
                    )}
                    {/* ضمان ممتد (سد فجوة فورية — النشاط #6: أجهزة كهربائية): بند بيع
                        اختياري يضاف فوق ضمان الصنف الأساسي — يُثبَّت على القطعة (السيريال)
                        نفسها وقت البيع؛ ثمنه يُضاف يدوياً لحقل السعر أعلاه. */}
                    {l.serials && l.serials.length > 0 && (
                      <div className="flex items-center gap-1 mt-1">
                        <span className="text-[10px] text-slate-400">🛡️ ضمان ممتد:</span>
                        <QuickSelect
                          value={String(l.extendedWarrantyMonths ?? 0)}
                          onChange={(e) => {
                            const months = Number(e.target.value)
                            setCart((current) => current.map((line, index) => (
                              index === i ? { ...line, extendedWarrantyMonths: months || undefined } : line
                            )))
                          }}
                          className="text-[10px] font-bold rounded-md border border-emerald-200 dark:border-emerald-800 bg-transparent px-1 py-0.5 text-emerald-600 outline-none"
                          title="أشهر إضافية فوق ضمان الصنف الأساسي — تُثبَّت على هذه القطعة بعينها"
                        >
                          <option value="0">بلا</option>
                          <option value="3">+3 أشهر</option>
                          <option value="6">+6 أشهر</option>
                          <option value="12">+12 شهراً</option>
                          <option value="24">+24 شهراً</option>
                        </QuickSelect>
                        {(l.extendedWarrantyMonths ?? 0) > 0 && (
                          <input
                            value={l.extendedWarrantyProvider ?? ''}
                            onChange={(e) => {
                              const provider = e.target.value
                              setCart((current) => current.map((line, index) => (
                                index === i ? { ...line, extendedWarrantyProvider: provider || undefined } : line
                              )))
                            }}
                            placeholder="مزوّد خارجي (اختياري)"
                            title="شركة تأمين/ضمان طرف ثالث — اتركه فارغاً لضمان ممتد مسجَّل داخلياً فقط"
                            className="text-[10px] w-28 rounded-md border border-emerald-200 dark:border-emerald-800 bg-transparent px-1 py-0.5 text-emerald-600 outline-none"
                          />
                        )}
                      </div>
                    )}
                    {/* سيريالات القطع المعيّنة — حذف السيريال يحذف قطعته من السلة */}
                    {l.serials && l.serials.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {l.serials.map((s) => (
                          <span key={s} className="anim-pop flex items-center gap-1 text-[9.5px] px-1.5 py-0.5 rounded-md bg-sky-500/10 text-sky-600 dark:text-sky-400 font-mono font-bold">
                            {s}
                            <button
                              onClick={() => {
                                if (cart.length === 1 && l.serials?.length === 1) setSalesRepEmployeeId(null)
                                setCart((c) =>
                                  c
                                    .map((x, j) =>
                                      j === i
                                        ? { ...x, qty: x.qty - 1, serials: (x.serials ?? []).filter((y) => y !== s) }
                                        : x,
                                    )
                                    .filter((x) => x.qty > 0),
                                )
                              }}
                              className="text-rose-400 hover:text-rose-600 font-bold"
                            >×</button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {/* الكمية — أصناف السيريال كميتها بعدد قطعها المعيّنة (زر + يفتح اختيار قطعة) */}
                  {l.serials && l.serials.length > 0 ? (
                    <div className="flex items-center justify-center gap-1 h-9">
                      <span className="font-black text-[13px] text-slate-800 dark:text-white">{l.qty}</span>
                      <button
                        onClick={() => setSerialPickItem(l.itemId)}
                        title="إضافة قطعة أخرى بسيريالها"
                        className="w-7 h-7 rounded-lg border-2 border-sky-300 dark:border-sky-700 text-sky-500 font-bold hover:bg-sky-500/10 transition-colors"
                      >+</button>
                    </div>
                  ) : (
                  <div className="flex items-center justify-center rounded-xl border-2 border-slate-200 dark:border-slate-700 overflow-hidden h-9">
                    <button
                      onClick={() => { setQtyDrafts((d) => { const n = { ...d }; delete n[i]; return n }); setCart((c) => c.map((x, j) => (j === i ? { ...x, qty: Math.max(l.soldByWeight ? 0.1 : 1, Math.round((x.qty - (l.soldByWeight ? 0.25 : 1)) * 1000) / 1000), lineTotalOverrideMinor: undefined } : x))) }}
                      className="w-8 h-full text-slate-500 font-bold hover:bg-rose-500/10 hover:text-rose-500 transition-colors"
                    >−</button>
                    <input
                      ref={(node) => { qtyRefs.current[i] = node }}
                      value={qtyDrafts[i] ?? String(l.qty)}
                      inputMode="decimal"
                      title={l.soldByWeight ? 'كجم بثلاث خانات عشرية' : 'كمية صحيحة — للبيع بالوزن فعّل «البيع بالوزن» في الصنف'}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.').replace(',', '.')
                        // البقالة: صنف بالقطعة لا يُباع بكسر (0.5 علبة بيض).
                        // الأصناف غير الموزونة تقبل أرقاماً صحيحة فقط — الحماية من
                        // كمية كسرية على صنف قطعة (تدقيق البقالة 2026-11-17)،
                        // بينما الموزون يبقى بثلاث خانات عشرية.
                        const quantityPattern = l.soldByWeight ? /^\d*\.?\d*$/ : /^\d*$/
                        // نقبل أثناء الكتابة: فارغ، «.», «0.», «2.» … حتى يكمل المستخدم الكسر
                        if (!quantityPattern.test(raw)) return
                        setQtyDrafts((d) => ({ ...d, [i]: raw }))
                        const v = Number(raw)
                        if (raw !== '' && Number.isFinite(v) && v > 0) setCart((c) => c.map((x, j) => (j === i ? { ...x, qty: v, lineTotalOverrideMinor: undefined } : x)))
                      }}
                      onBlur={() => setQtyDrafts((d) => { const n = { ...d }; delete n[i]; return n })}
                      onFocus={(e) => e.target.select()}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); priceRefs.current[i]?.focus(); priceRefs.current[i]?.select() } }}
                      className="w-full h-full text-center text-[13px] font-black bg-transparent text-slate-800 dark:text-white outline-none"
                    />
                    <button
                      onClick={() => { setQtyDrafts((d) => { const n = { ...d }; delete n[i]; return n }); setCart((c) => c.map((x, j) => (j === i ? { ...x, qty: Math.round((x.qty + (l.soldByWeight ? 0.25 : 1)) * 1000) / 1000, lineTotalOverrideMinor: undefined } : x))) }}
                      className="w-8 h-full text-slate-500 font-bold hover:bg-emerald-500/10 hover:text-emerald-600 transition-colors"
                    >+</button>
                  </div>
                  )}
                  <input ref={(node) => { priceRefs.current[i] = node }} value={String(l.unitPriceMinor / 10 ** cur.decimals)} inputMode="decimal" onFocus={(e) => e.target.select()} onChange={(e) => { const raw = e.target.value; if (!/^\d*\.?\d*$/.test(raw)) return; try { const value = Math.max(0, toMinor(raw || '0', cur.decimals)); setCart((current) => current.map((line, index) => index === i ? { ...line, unitPriceMinor: value, priceManual: value !== getEffectivePrice(line.itemId, activePriceListId), lineTotalOverrideMinor: undefined } : line)) } catch { /* قيمة انتقالية */ } }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select() } }} className="h-9 text-center font-bold bg-transparent border border-slate-200 dark:border-slate-700 outline-none" aria-label={`سعر ${l.nameAr}`}/>
                  {/* ضريبة السطر — تلقائية من بلد المنشأة أو النسبة الخاصة بالصنف؛
                      العمود كله يختفي للمنشأة المعفاة فلا يظهر عمود بلا قيم */}
                  {showTaxCol && (
                  <div
                    title={`نسبة الضريبة لهذا السطر: ${l.vatPercentOverride ?? itemVatPercent(l.itemId)}٪ — ${country?.nameAr ?? 'حسب بلد المنشأة'}`}
                    className="h-9 rounded-xl border-2 border-sky-200 dark:border-sky-800/70 bg-sky-500/[0.06] text-center flex items-center justify-center text-[11px] font-black text-sky-700 dark:text-sky-300"
                  >
                    {(l.vatPercentOverride ?? itemVatPercent(l.itemId)) > 0 ? `${l.vatPercentOverride ?? itemVatPercent(l.itemId)}٪` : ''}
                  </div>
                  )}
                  {/* خصم السطر */}
                  <input
                    value={l.discountPercent || ''}
                    readOnly={discountLocked}
                    onClick={() => { if (discountLocked) unlockDiscount() }}
                    onChange={(e) => {
                      if (discountLocked) return
                      const v = Math.min(100, Math.max(0, Number(e.target.value) || 0))
                      setCart((c) => c.map((x, j) => (j === i ? { ...x, discountPercent: v } : x)))
                    }}
                    placeholder={discountLocked ? '🔐' : '—'}
                    title={discountLocked ? 'الخصم يتطلب اعتماد مشرف — اضغط لإدخال الرقم السري' : undefined}
                    className="h-9 rounded-xl border-2 border-slate-200 dark:border-slate-700 bg-transparent text-center text-[13px] font-bold text-rose-500 outline-none focus:border-rose-400 transition-colors"
                  />
                  {/* إجمالي السطر */}
                  <div className="text-left">
                    <div className="font-black text-[12px] text-slate-800 dark:text-white">
                      {fmt(lineTotal(l, 2))}
                    </div>
                    {l.discountPercent > 0 && (
                      <div className="text-[10px] text-rose-400 line-through">{fmt(Math.round(l.unitPriceMinor * l.qty))}</div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* الإجماليات */}
        <div className="border-t border-slate-100 dark:border-slate-800 p-4 space-y-2 bg-slate-50/50 dark:bg-slate-900/30">
          <div className="flex items-center justify-between text-[12px] text-slate-500">
            <span>خصم فاتورة ٪</span>
            <input
              value={invoiceDiscount || ''}
              readOnly={discountLocked}
              onClick={() => { if (discountLocked) unlockDiscount() }}
              onChange={(e) => { if (!discountLocked) setInvoiceDiscount(Math.min(100, Math.max(0, Number(e.target.value) || 0))) }}
              placeholder={discountLocked ? '🔐' : '0'}
              title={discountLocked ? 'الخصم يتطلب اعتماد مشرف — اضغط لإدخال الرقم السري' : undefined}
              className="w-16 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-center outline-none focus:border-brand-400"
            />
          </div>
          {employees.some(e => e.active) && (
            <label className="flex items-center justify-between gap-2 text-[12px] text-slate-500">
              <span className="shrink-0">مندوب البيع</span>
              <select aria-label="مندوب البيع" value={salesRepEmployeeId ?? ''} onChange={e => setSalesRepEmployeeId(Number(e.target.value) || null)} className="flex-1 min-w-0 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none focus:border-brand-400">
                <option value="">غير محدد</option>
                {employees.filter(e => e.active).map(e => <option key={e.id} value={e.id}>{e.nameAr}</option>)}
              </select>
            </label>
          )}
          {showCommissionPicker && (
            <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500" title="عمولة الموظف المنفّذ للخدمة — تُستحق تلقائياً عند الدفع (مصروف 5117 / مستحق 2116)">
              <span className="shrink-0">💈 الموظف المنفّذ</span>
              <select
                value={commissionEmployeeId ?? ''}
                onChange={(e) => pickCommissionEmployee(Number(e.target.value) || 0)}
                className="flex-1 min-w-0 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none focus:border-brand-400"
              >
                <option value="">بلا عمولة</option>
                {employees.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.nameAr}</option>)}
              </select>
              {commissionEmployeeId != null && (
                <input
                  value={commissionPercent}
                  onChange={(e) => setCommissionPercent(e.target.value)}
                  inputMode="decimal"
                  placeholder="٪"
                  aria-label="نسبة عمولة الموظف"
                  className="w-14 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent text-center outline-none focus:border-brand-400"
                />
              )}
            </div>
          )}
          {commissionMinor > 0 && (
            <div className="flex justify-between text-[11.5px] text-sky-600 dark:text-sky-300" title="تُستحق مع ترحيل الفاتورة — مصروف عمولات موظفين">
              <span>عمولة {employees.find((e) => e.id === commissionEmployeeId)?.nameAr}</span>
              <span>{fmt(commissionMinor)}</span>
            </div>
          )}
          {totals && (
            <>
              {totals.discountMinor > 0 && (
                <div className="flex justify-between text-[12px] text-rose-500"><span>الخصومات</span><span>-{fmt(totals.discountMinor)}</span></div>
              )}
              {totals.taxMinor > 0 && (
                <div className="flex justify-between text-[12px] text-slate-400">
                  <span>إجمالي ضريبة السطور {setup.taxInclusive ? '(مشمولة)' : '(مضافة)'} — النسبة تظهر بجانب كل بند</span>
                  <span>{fmt(totals.taxMinor)}</span>
                </div>
              )}
              {loyalty.enabled && selectedCustomer && earnedPoints(totals.totalMinor, cur.decimals, loyalty) > 0 && (
                <div className="flex justify-between text-[11.5px] text-pink-500 dark:text-pink-300" title="تُضاف تلقائياً لرصيد العميل بعد إتمام الفاتورة">
                  <span>⭐ نقاط ستُضاف لـ{selectedCustomer.nameAr}</span>
                  <span className="font-bold">+{earnedPoints(totals.totalMinor, cur.decimals, loyalty)}</span>
                </div>
              )}
              <div className="flex justify-between items-center pt-1">
                <span className="font-bold text-slate-600 dark:text-slate-300">الإجمالي</span>
                <span className="font-black text-2xl text-emerald-600 dark:text-emerald-400">{fmt(totals.totalMinor)} <span className="text-xs">{cur.symbol}</span></span>
              </div>
            </>
          )}
          <button
            onClick={() => {
              // سياسة الورديات: وجّه لفتح الوردية بدل مودال الدفع (رسالة قبل الرفض)
              if (shiftPolicy.required && !openShift) { setShiftOpenModal(true); return }
              setPayOpen(true)
            }}
            disabled={!totals}
            className="w-full py-3.5 rounded-2xl font-black text-white bg-gradient-to-l from-emerald-600 to-teal-500 shadow-lg shadow-emerald-500/30 transition-all duration-200 hover:scale-[1.02] hover:shadow-xl active:scale-95 disabled:opacity-40 disabled:pointer-events-none flex items-center justify-center gap-2"
          >
            <Banknote size={19} /> الدفع (F9)
          </button>
        </div>
      </div>

      {/* مودال فتح الوردية من الكاشير (سياسة «لا بيع بلا وردية») */}
      <Modal open={shiftOpenModal} onClose={() => setShiftOpenModal(false)} title="فتح وردية">
        <div className="space-y-4">
          <p className="text-[12px] text-slate-500 leading-relaxed">
            عُدّ النقدية الموجودة في الدرج الآن وسجّلها كعهدة افتتاحية — عند الإقفال يقارن النظام
            المعدود بالمتوقع ويُظهر العجز أو الزيادة (النمط العالمي في إدارة الأدراج).
          </p>
          <Field label="العهدة الافتتاحية (نقدية الدرج)" hint="اكتب 0 لو الدرج فارغ">
            <input
              autoFocus
              inputMode="decimal"
              value={shiftOpeningCash}
              onChange={(e) => setShiftOpeningCash(e.target.value)}
              placeholder="0"
              autoComplete="off"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent outline-none focus:border-emerald-400 text-left"
              dir="ltr"
            />
          </Field>
          <button
            onClick={() => {
              try {
                const activeName = appUsers.find((u) => u.id === currentUserId)?.nameAr ?? (setup.ownerName || 'المالك')
                const sh = openShiftAction(activeName, toMinor(shiftOpeningCash || '0', cur.decimals))
                toast.show(`فُتحت الوردية #${sh.id} — كل فاتورة من الآن تُحسب عليها ✓`)
                setShiftOpenModal(false)
                setShiftOpeningCash('')
              } catch (e) { toast.show((e as Error).message, 'error') }
            }}
            className="w-full py-3 rounded-2xl font-black text-white bg-gradient-to-l from-emerald-600 to-teal-500 shadow-lg shadow-emerald-500/25 transition-all hover:scale-[1.01] active:scale-95"
          >
            فتح الوردية الآن
          </button>
        </div>
      </Modal>

      {/* مودال الدفع */}
      <Modal open={payOpen} onClose={() => setPayOpen(false)} title="إتمام الفاتورة">
        {totals && (
          <div className="space-y-5">
            <div className="text-center p-4 rounded-2xl bg-emerald-500/5 border border-emerald-500/20">
              <div className="text-[12px] text-slate-400">المبلغ المستحق</div>
              <div className="font-black text-3xl text-emerald-600 dark:text-emerald-400 mt-1">{fmt(totals.totalMinor)} {cur.symbol}</div>
            </div>
            <PaymentMethodPicker
              value={{ kind: payment === 'credit' ? 'credit' : undefined, treasury, terminalPayment: { terminalId: paymentTerminalId, providerReference: terminalReference, cardLast4: terminalCardLast4 } }}
              onChange={(value) => {
                const nextPayment = value.kind === 'credit' ? 'credit' : value.terminalPayment.terminalId ? 'terminal' : 'cash'
                setPayment(nextPayment)
                setTreasury(value.treasury)
                setPaymentTerminalId(value.terminalPayment.terminalId)
                setTerminalReference(value.terminalPayment.providerReference)
                setTerminalCardLast4(value.terminalPayment.cardLast4)
                if (nextPayment === 'terminal') setPaidCash('0')
                else if (nextPayment === 'cash' && totals) setPaidCash(String(totals.totalMinor / 10 ** cur.decimals))
                else setPaidCash('0')
              }}
              operation="receipt"
              allowCredit={customers.length > 0}
              terminalOptions={activePaymentTerminals}
            />

            {payment === 'cash' && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">المدفوع نقداً الآن</div>
                    <input
                      value={paidCash}
                      onChange={(e) => setPaidCash(e.target.value)}
                      type="number" inputMode="decimal" step="any" min={0} dir="ltr"
                      className={`${inputCls} text-center font-black text-lg`}
                    />
                  </div>
                  <div>
                    {cashRoundingPreview && (
                      <div data-cash-rounding-preview className="text-[11px] font-bold text-amber-700 dark:text-amber-400 mb-1.5">
                        💵 تقريب الفئات: يُحصَّل {formatMinor(cashRoundingPreview.roundedMinor, cur)} بدل {formatMinor(totals.totalMinor, cur)} — فرق {cashRoundingPreview.diffMinor > 0 ? '+' : ''}{formatMinor(cashRoundingPreview.diffMinor, cur)} يُقيَّد في 5112
                      </div>
                    )}
                    <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-1.5">{changeDueMinor > 0 ? 'الباقي للعميل (يُردّ من الدرج)' : 'الباقي آجل على العميل'}</div>
                    <div data-testid="pos-change-due" className={`px-3.5 py-2.5 rounded-xl border-2 text-center font-black text-lg ${changeDueMinor > 0 ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-600 dark:text-emerald-300' : creditRemainder > 0 ? 'border-violet-500/40 bg-violet-500/5 text-violet-600 dark:text-violet-300' : 'border-slate-200 dark:border-slate-700 text-slate-300'}`}>
                      {fmt(changeDueMinor > 0 ? changeDueMinor : creditRemainder)}
                    </div>
                  </div>
                </div>
                {quickCashMinor.length > 1 && (
                  <div className="flex flex-wrap gap-1.5" data-testid="pos-quick-cash">
                    <span className="text-[11px] font-bold text-slate-400 self-center">فئات سريعة:</span>
                    {quickCashMinor.map((value) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setPaidCash(String(value / 10 ** cur.decimals))}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-[11.5px] font-bold text-slate-600 dark:text-slate-300 hover:bg-emerald-500/10 hover:border-emerald-400 transition-colors"
                      >{fmt(value)}</button>
                    ))}
                  </div>
                )}
              </>
            )}

            {(payment === 'credit' || creditRemainder > 0) && (
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1"><CustomerQuickPicker
                  parties={customers.map((c) => ({ ...c, nameAr: [c.nameAr, c.priceListId != null ? priceLists.find((l) => l.id === c.priceListId && l.isActive)?.nameAr : null].filter(Boolean).join(' — ') }))}
                  value={customerId ?? 0}
                  onChange={pickCustomer}
                  cashLabel="اختر العميل (إلزامي للجزء الآجل)…"
                  label="بحث العميل للجزء الآجل"
                  partyInfo={customerPickerInfo}
                  onConfirm={() => searchRef.current?.focus()}
                  showCash={false}
                /></div>
                {customerId ? <button type="button" title="تعديل بيانات العميل" onClick={() => setPartyEditorOpen(true)} className="mb-0.5 rounded-lg border border-sky-300 p-2 text-sky-700 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-300"><Pencil size={15}/></button> : null}
              </div>
            )}

            <div className="text-[11px] text-slate-400 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 leading-relaxed">
              📒 سيتولد القيد تلقائياً:
              {payment !== 'credit' && paidCashMinor > 0 && <> <b>الخزينة</b> {fmt(paidCashMinor)}</>}
              {(payment === 'credit' || creditRemainder > 0) && <> {payment !== 'credit' && paidCashMinor > 0 ? '+' : ''} <b>العملاء</b> {fmt(payment === 'credit' ? totals.totalMinor : creditRemainder)}</>}
              {' '}/ المبيعات {fmt(totals.taxBaseMinor)}
              {totals.taxMinor > 0 && <> / ض.ق.م من سطور الفاتورة {fmt(totals.taxMinor)}</>}
              {totals.cogsMinor > 0 && <> + تكلفة مبيعات {fmt(totals.cogsMinor)} / المخزون</>}
            </div>
            <Btn onClick={() => finishSale()} disabled={(payment === 'credit' || creditRemainder > 0) && !customerId} className="w-full py-3.5">
              ✅ تأكيد وطباعة
            </Btn>
          </div>
        )}
      </Modal>

      {unsaved.prompt}
      <PartyQuickEditModal
        open={partyEditorOpen}
        target={customerId ? (() => { const customer = customers.find((row) => row.id === customerId); return customer ? { kind: 'customer' as const, party: customer } : null })() : null}
        currencyDecimals={cur.decimals}
        currencySymbol={cur.symbol}
        onClose={() => setPartyEditorOpen(false)}
      />

      {/* حظر بيع منتهي الصلاحية — تجاوز بموافقة المدير (القرار 8) */}
      <Modal open={!!expiredBlock} onClose={() => setExpiredBlock(null)} title="أصناف منتهية الصلاحية">
        {expiredBlock && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/25 text-[12.5px] leading-relaxed text-rose-700 dark:text-rose-400">
              البيع سيصرف كميات <b>منتهية الصلاحية</b> من:
              <ul className="mt-1.5 space-y-0.5">
                {expiredBlock.map((n, i) => <li key={i}>• <b>{n}</b></li>)}
              </ul>
            </div>
            <p className="text-[12px] text-slate-500 leading-relaxed">
              البيع محظور افتراضياً. للمتابعة يلزم <b>اعتماد مدير</b> — {expiryApproval.willAskPin
                ? 'سيُطلب رقم المشرف/المالك السري، ويُسجَّل اسم المعتمد على الفاتورة وفي سجل التدقيق (القرار 8).'
                : 'حسابك مخول بالتجاوز — يُسجَّل اسمك على الفاتورة وفي سجل التدقيق (القرار 8).'}
            </p>
            <div className="flex gap-2 justify-end">
              <Btn variant="ghost" onClick={() => setExpiredBlock(null)}>إلغاء البيع</Btn>
              <Btn onClick={() => expiryApproval.request((approvedBy) => finishSale(approvedBy ?? (appUsers.find((u) => u.id === currentUserId)?.nameAr ?? 'المالك')))}>
                ⚠️ اعتماد المدير والمتابعة
              </Btn>
            </div>
          </div>
        )}
      </Modal>

      {/* سد فجوة مستقبلية — النشاط #5 (صيدلية): بيانات المريض/الطبيب الواصف
          لأصناف خاضعة للرقابة أو تستلزم روشتة — نفس نموذج core/prescription.ts */}
      <Modal open={pharmacyComplianceOpen} onClose={() => setPharmacyComplianceOpen(false)} title="بيانات الصرف الطبي">
        <div className="space-y-4">
          {cartControlledLines.length > 0 && (
            <div className="p-3 rounded-2xl bg-violet-500/10 border border-violet-500/25 text-[12px] text-violet-700 dark:text-violet-300">
              ☠️ السلة تحوي صنفاً خاضعاً للرقابة: {cartControlledLines.map((l) => l.nameAr).join('، ')} — يُسجَّل الصرف في سجل مستقل.
            </div>
          )}
          {cartRxLines.length > 0 && (
            <div className="p-3 rounded-2xl bg-sky-500/10 border border-sky-500/25 text-[12px] text-sky-700 dark:text-sky-300">
              📋 السلة تحوي صنفاً يستلزم روشتة: {cartRxLines.map((l) => l.nameAr).join('، ')}
            </div>
          )}
          <Field label="اسم المريض"><input value={pharmacyPatientName} onChange={(e) => setPharmacyPatientName(e.target.value)} className={inputCls} /></Field>
          <Field label="اسم الطبيب الواصف"><input value={pharmacyPrescriberName} onChange={(e) => setPharmacyPrescriberName(e.target.value)} className={inputCls} /></Field>
          <Field label="رقم إثبات الهوية (اختياري)"><input value={pharmacyIdNumber} onChange={(e) => setPharmacyIdNumber(e.target.value)} className={inputCls} dir="ltr" /></Field>
          {pharmacyRxLines.length > 0 && (
            <div className="space-y-2">
              {pharmacyRxLines.map((line, i) => (
                <div key={i} className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-500">{line.medication}</div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="مرات يومياً"><input type="number" value={line.timesPerDay} onChange={(e) => setPharmacyRxLines((rows) => rows.map((r, idx) => idx === i ? { ...r, timesPerDay: Number(e.target.value) || 0 } : r))} className={inputCls} /></Field>
                    <Field label="المدة (أيام)"><input type="number" value={line.durationDays} onChange={(e) => setPharmacyRxLines((rows) => rows.map((r, idx) => idx === i ? { ...r, durationDays: Number(e.target.value) || 0 } : r))} className={inputCls} /></Field>
                  </div>
                  <div className="text-[10px] text-slate-400">{doseText(line)}</div>
                </div>
              ))}
            </div>
          )}
          <div className="flex gap-2 justify-end">
            <Btn variant="ghost" onClick={() => setPharmacyComplianceOpen(false)}>إلغاء</Btn>
            <Btn onClick={confirmPharmacyCompliance}>تأكيد وإتمام البيع</Btn>
          </div>
        </div>
      </Modal>

      {/* اختيار القطعة بسيريالها/IMEI — نمط موبايل شوب (البيع بالقطعة المعيّنة) */}
      {/* اختيار تركيبة لون×مقاس (ملابس) */}
      <Modal open={variantPickItem !== null} onClose={() => setVariantPickItem(null)} title="اختر اللون والمقاس">
        {variantPickItem !== null && (() => {
          const it = items.find((x) => x.id === variantPickItem)
          // المتاح لكل تركيبة بعد خصم ما في السلة
          const inCart = new Map<string, number>()
          for (const l of cart) {
            if (l.itemId !== variantPickItem) continue
            const k = variantKey(l.variantColor ?? '', l.variantSize ?? '')
            inCart.set(k, (inCart.get(k) ?? 0) + l.qty)
          }
          const combos = variantStocks
            .filter((v) => v.itemId === variantPickItem)
            .map((v) => ({ ...v, avail: Math.round((v.qty - (inCart.get(variantKey(v.color, v.size)) ?? 0)) * 1000) / 1000 }))
            .sort((a, b) => (a.color + a.size).localeCompare(b.color + b.size, 'ar'))
          return (
            <div className="space-y-3">
              <div className="text-[13px] font-bold text-slate-700 dark:text-slate-200">{it?.nameAr}</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-72 overflow-y-auto">
                {combos.map((v) => (
                  <button
                    key={variantKey(v.color, v.size)}
                    onClick={() => v.avail > 0 && addVariantToCart(variantPickItem, v.color, v.size)}
                    disabled={v.avail <= 0}
                    className={`p-3 rounded-xl border-2 text-center transition-all duration-150 ${v.avail > 0 ? 'border-slate-200 dark:border-slate-700 hover:border-violet-400/70 hover:bg-violet-500/5' : 'border-dashed border-slate-200 dark:border-slate-700 opacity-40 cursor-not-allowed'}`}
                  >
                    <div className="font-black text-[13px]">{variantLabel(v.color, v.size)}</div>
                    <div className={`text-[11px] font-bold ${v.avail > 0 ? 'text-emerald-600' : 'text-rose-500'}`}>{v.avail > 0 ? `متاح ${v.avail}` : 'نفد'}</div>
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-slate-400">تُخصم الكمية من رصيد التركيبة ومن إجمالي الصنف معاً — والمرتجع يعيدها للتركيبة نفسها.</p>
            </div>
          )
        })()}
      </Modal>

      <Modal open={serialPickItem !== null} onClose={() => setSerialPickItem(null)} title="اختر القطعة (السيريال / IMEI)">
        {serialPickItem !== null && (() => {
          const it = items.find((x) => x.id === serialPickItem)
          const inCartSerials = new Set(cart.flatMap((l) => l.serials ?? []))
          const avail = availableSerials(serials, serialPickItem).filter((u) => !inCartSerials.has(u.serial))
          return (
            <div className="space-y-3">
              <div className="text-[13px] font-bold text-slate-700 dark:text-slate-200">
                {it?.nameAr} — <span className="text-slate-400 font-normal">{avail.length} قطعة متاحة</span>
              </div>
              {avail.length === 0 ? (
                <p className="text-[12px] text-slate-400 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                  كل القطع المسيرلة في السلة أو مباعة — سجّل قطعاً جديدة من فاتورة شراء.
                </p>
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-1.5">
                  {avail.map((u) => (
                    <button
                      key={u.id}
                      onClick={() => addSerialUnit(u.itemId, u.serial)}
                      className="w-full flex items-center justify-between p-3 rounded-xl border-2 border-slate-200 dark:border-slate-700 hover:border-sky-400/70 hover:bg-sky-500/5 transition-all duration-150 text-right"
                    >
                      <span className="font-mono font-bold text-[13px] text-slate-800 dark:text-white">{u.serial}</span>
                      <span className="text-[10.5px] text-slate-400">
                        {u.warrantyMonths > 0 ? `ضمان ${u.warrantyMonths} شهراً` : 'بلا ضمان'} · دخلت {u.receivedAt.slice(0, 10)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-400">
                💡 يمكنك أيضاً مسح الـIMEI مباشرة في خانة البحث — يضيف القطعة فوراً، ولو كانت مباعة يعرض حالة ضمانها.
              </p>
            </div>
          )
        })()}
      </Modal>
      {/* تجاوز حد ائتمان العميل — اعتماد مدير موثق (مراجعة المبيعات) */}
      {/* بدائل الدواء النافد بنفس المادة الفعالة (نمط ShelfLifePro salt-equivalent finder) */}
      <Modal open={!!altSuggest} onClose={() => setAltSuggest(null)} title={altSuggest ? `🧪 «${altSuggest.forItem.nameAr}» نافد — البدائل المتوفرة` : ''}>
        {altSuggest && (
          <div className="space-y-3">
            <div className="text-[12px] text-slate-500">
              نفس المادة الفعالة: <b className="text-lime-600" dir="ltr">{altSuggest.forItem.activeIngredient}</b> — مرتبة بالأرخص
            </div>
            <div className="space-y-2">
              {altSuggest.alternatives.map((alt) => (
                <button
                  key={alt.id}
                  onClick={() => { const id = alt.id; setAltSuggest(null); addToCart(id) }}
                  className="w-full flex items-center justify-between p-3 rounded-xl border-2 border-slate-200 dark:border-slate-700 hover:border-lime-500/60 hover:bg-lime-500/5 transition-all text-right"
                >
                  <span>
                    <span className="font-bold text-slate-800 dark:text-white block">{alt.nameAr}</span>
                    <span className="text-[11px] text-slate-400">متوفر: {alt.stockQty} {alt.baseUnit}</span>
                  </span>
                  <span className="font-black text-emerald-600">{formatMinor(alt.priceMinor, cur, false)} {cur.symbol}</span>
                </button>
              ))}
            </div>
            <div className="flex justify-end">
              <Btn variant="ghost" onClick={() => setAltSuggest(null)}>إغلاق</Btn>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!creditBlock} onClose={() => setCreditBlock(null)} title="تجاوز حد الائتمان">
        {creditBlock && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-[12.5px] leading-relaxed text-amber-700 dark:text-amber-400">
              {creditBlock.message}
            </div>
            <p className="text-[12px] text-slate-500 leading-relaxed">
              البيع الآجل فوق حد العميل محظور افتراضياً. للمتابعة يلزم <b>اعتماد مدير</b> — {creditApproval.willAskPin
                ? 'سيُطلب رقم المشرف/المالك السري، ويُسجَّل اسم المعتمد على الفاتورة وفي سجل التدقيق.'
                : 'حسابك مخول بالتجاوز — يُسجَّل اسمك على الفاتورة وفي سجل التدقيق.'}
            </p>
            <div className="flex gap-2 justify-end">
              <Btn variant="ghost" onClick={() => setCreditBlock(null)}>إلغاء البيع</Btn>
              <Btn onClick={() => { const keptExpiry = creditBlock.expiryOverrideBy; setCreditBlock(null); creditApproval.request((approvedBy) => finishSale(keptExpiry, approvedBy ?? (appUsers.find((u) => u.id === currentUserId)?.nameAr ?? 'المالك'))) }}>
                ⚠️ اعتماد المدير والمتابعة
              </Btn>
            </div>
          </div>
        )}
      </Modal>
      {/* خيارات طباعة سريعة (طلب المالك): مودال مختصر بجانب شريط القالب — يعدّل أهم إعدادات
          الطباعة فوراً بلا مغادرة الكاشير؛ لكل الخيارات الكاملة يبقى قسم «إعدادات الطباعة» */}
      <Modal open={quickPrintOpen} onClose={() => setQuickPrintOpen(false)} title="خيارات طباعة سريعة">
        <div className="space-y-4">
          <div className="rounded-xl bg-sky-500/5 border border-sky-500/20 p-3 text-[11px] text-slate-500 leading-relaxed">
            هذه اختصارات لأهم الخيارات — التعديل هنا يُحفَظ في إعدادات الطباعة نفسها.
            أما شريط «حراري / A4 / A5» في الكاشير فهو تجاوز مؤقت للفاتورة الحالية ولا يغيّر شيئاً دائماً.
          </div>
          <Field label="الطباعة التلقائية بعد التحصيل" hint="يُطبع الإيصال فور إتمام كل فاتورة بلا ضغطة إضافية">
            <button
              onClick={() => setAutoPrint(!autoPrintAfterSale)}
              className={`w-full p-3 rounded-xl border-2 font-bold text-sm transition-all ${autoPrintAfterSale ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}
            >
              {autoPrintAfterSale ? '✅ مفعّلة — كل فاتورة تُطبع فوراً' : '⭕ متوقفة — الطباعة يدوياً من زر الطابعة'}
            </button>
          </Field>
          <Field label="عرض ورق الإيصال الحراري">
            <div className="grid grid-cols-2 gap-2">
              {(['80', '58'] as const).map((w) => (
                <button
                  key={w}
                  onClick={() => updateReceipt({ paperWidth: w })}
                  className={`p-2.5 rounded-xl border-2 font-bold text-sm transition-all ${receipt.paperWidth === w ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}
                >{w} مم</button>
              ))}
            </div>
          </Field>
          <Field label="نمط فاتورة A4 / A5">
            <div className="grid grid-cols-3 gap-1.5">
              {A4_STYLES.map((st) => (
                <button
                  key={st.id}
                  onClick={() => updateReceipt({ a4Style: st.id })}
                  className={`p-2 rounded-xl border-2 font-bold text-[11px] transition-all ${receipt.a4Style === st.id ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-slate-200 dark:border-slate-700 text-slate-400'}`}
                >{st.nameAr}</button>
              ))}
            </div>
          </Field>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">كل الخيارات (شعار، علامة مائية، إظهار/إخفاء…) في قسم إعدادات الطباعة</span>
            <Btn variant="ghost" onClick={() => setQuickPrintOpen(false)}>تم ✓</Btn>
          </div>
        </div>
      </Modal>
      {expiryApproval.dialog}
      {discountApproval.dialog}
      {creditApproval.dialog}
      {priceFloorApproval.dialog}

      {/* حوار اختيار عرض/باقة (سد فجوة السوق): اختيار واحد يضيف كل مكونات الباقة للسلة */}
      <Modal open={promoPickOpen} onClose={() => setPromoPickOpen(false)} title="العروض السارية اليوم">
        <div className="space-y-1.5 max-h-[24rem] overflow-y-auto">
          {livePromotions.length === 0 && <div className="text-[12px] text-slate-400 text-center py-6">لا عروض سارية اليوم</div>}
          {livePromotions.map((p) => {
            const savings = promotionSavingsMinor(p, items)
            return (
              <button
                key={p.id}
                onClick={() => addPromotionToCart(p.id)}
                className="w-full text-right flex items-center gap-2 text-[12.5px] bg-slate-50 dark:bg-slate-800/50 hover:bg-pink-500/10 rounded-xl px-3 py-2.5 transition-colors"
              >
                <span className="flex-1">
                  <span className="font-black block">🎁 {p.nameAr}</span>
                  <span className="text-[10.5px] text-slate-400">
                    {p.kind === 'quantity' && p.quantityRule
                      ? `${p.quantityRule.buyQty} + ${p.quantityRule.freeQty} مجاناً × ${items.find((it) => it.id === p.quantityRule!.itemId)?.nameAr ?? '؟'}`
                      : p.components.map((c) => `${c.qty} × ${items.find((it) => it.id === c.itemId)?.nameAr ?? '؟'}`).join(' + ')}
                  </span>
                </span>
                <span className="text-left">
                  <b className="text-pink-600 block">{fmt(p.kind === 'quantity' ? promotionRetailMinor(p, items) - savings : p.bundlePriceMinor)}</b>
                  {savings > 0 && <span className="text-emerald-600 text-[10px] font-bold">وفر {fmt(savings)}</span>}
                </span>
              </button>
            )
          })}
        </div>
      </Modal>
      {isPosting && <div className="absolute inset-0 z-50 grid place-items-center bg-white/75 p-4 text-center font-black text-slate-700 backdrop-blur-sm dark:bg-slate-950/75 dark:text-white" role="status" aria-live="polite">جارٍ تأمين ترحيل الفاتورة وحفظها…</div>}
    </div>
  )
}
