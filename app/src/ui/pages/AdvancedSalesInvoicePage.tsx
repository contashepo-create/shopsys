import { useLiveWarehouseReceipt } from '../print/previewWarehouseReceipt.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Banknote, Boxes, StickyNote, Calculator, CalendarClock, CalendarDays, CircleUser, FileSpreadsheet, Link2, Pencil, Plus, ScrollText, Trash2, UserRound, Wallet, Warehouse as WarehouseIcon, Users } from 'lucide-react'
import { useWindowHost } from '../windows/windowHostContext.ts'
import { DocSectionHead } from '../components/DocSection.tsx'
import { InvoiceDraftsModal } from '../components/InvoiceDraftsModal.tsx'
import { openItemEditorWindow, openItemLedgerWindow, openItemPricesWindow, openPartyEditorWindow, openEntityPickerWindow, type SalesInvoicePrefill } from '../windows/windowStore.ts'
import { EMPTY_EXTENDED,useDataStore,useRawDataStore, type AdvancedInvoiceDraft } from '../../data/repo.ts'
import { withInvoiceCommitLock } from '../../data/invoiceCommitLock.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { getCountry } from '../../core/countries.ts'
import { FinancialDataReviewError } from '../../core/financialDataReview.ts'
import { draftFromCategory, nextSku } from '../../core/items.ts'
import { getActivity } from '../../core/activities.ts'
import { formatMinor, toMinor, partyBalanceText } from '../../core/money.ts'
import { PartyNotesLog } from '../components/PartyNotesLog.tsx'
import { partyNotesFor } from '../../core/partyNotes.ts'
import { COMMON_FX_CURRENCIES, convertFxToBookMinor, formatRate, parseRateToPpm, validateFxLeg, type FxLeg } from '../../core/foreignCurrency.ts'
import { baseQty, computeTotals, CreditLimitError, type CartLine, type CartTotals } from '../../core/pos.ts'
import { PriceFloorError } from '../../core/items.ts'
import { buildReceiptModel, type InvoiceTemplate } from '../../core/receipt.ts'
import { invoiceCustomerLines } from '../../core/customerProfile.ts'
import { printModelWithTemplate } from '../print/printDoc.ts'
import { shareDocPdfViaWhatsapp } from '../print/shareDoc.ts'
import { qrDataUrlFromPayload } from '../print/taxBarcode.ts'
import { documentTaxBarcodePayload, resolveDocumentPrintSettings, stampDocumentTaxBarcode } from '../print/branchPrint.ts'
import { PrintTemplateModal } from '../components/PrintTemplateModal.tsx'
import { availableForDocEdit, inventoryWarnings, saleCollectionSplit, type InternalExpense, type InvoiceEditorMode } from '../../core/advancedInvoice.ts'
import { calculateInvoiceCommissionMinor, type InvoiceCommissionBasis } from '../../core/invoiceCommissions.ts'
import { applySaleCustomerCharges, type DocumentCharge } from '../../core/documentCharges.ts'
import { Btn, DecimalInput, Field, inputCls, Modal, useToast, useUnsavedChangesGuard, guardNavigation } from '../components/ui.tsx'
import { type TerminalPaymentDraft } from '../components/TerminalPaymentPicker.tsx'
import { PaymentMethodPicker } from '../components/PaymentMethodPicker.tsx'
import { effectivePermissionsFor, rolesWithOverrides } from '../../core/permissions.ts'
import { useSupervisorApproval } from '../components/SupervisorPinDialog.tsx'
import { effectiveDefaultTreasury } from '../../core/treasuryAccess.ts'
import { resolveBusinessTax } from '../../core/taxRegistration.ts'
import { ItemQuickPicker, PartyQuickPicker, QuickSelect } from '../components/KeyboardPickers.tsx'
import { InvoiceLinesTable } from '../components/InvoiceLinesTable.tsx'
import { DocumentAttachmentsBox, type PendingAttachment } from '../components/DocumentAttachments.tsx'
import { partyCode } from '../../core/partyCodes.ts'
import { PartyQuickEditModal } from '../components/PartyQuickEditModal.tsx'
import { SheetPanel } from '../components/SheetPanel.tsx'
import { usePrintSwitches } from '../hooks/usePrintSwitches.ts'
import { currentPreviewScope, openPrintPreview } from '../components/printPreviewStore.ts'
import { useLivePrintPreview } from '../hooks/useLivePrintPreview.ts'
import { PrintSettingsPopup } from '../components/PrintSettingsPopup.tsx'
import { FxCollectModal } from '../components/FxCollectModal.tsx'
import { fetchFxRates, fxLegWithDefaultRate, fxRateIsFresh } from '../../core/fxRates.ts'
import { needsApproval } from '../../core/approvals.ts'
import { InvoicePOSFrame } from '../components/InvoicePOSFrame.tsx'
import { formatInvoiceAuditLine } from '../../core/invoiceAudit.ts'
import { buildModelHtml } from '../print/printDoc.ts'
import { AnimatedMinor } from '../components/AnimatedMinor.tsx'
import { PrePostChecks, type PrePostIssue } from '../components/PrePostChecks.tsx'
import { FillFromPicker, type FillSource } from '../components/FillFromPicker.tsx'
import { quotationTotals, invoicedQuotationIds, remainingDocumentableByExtract } from '../../core/contracting.ts'
import { quotationInvoicePrices, assertQuotationInvoiceTotals } from '../../core/quotationToInvoice.ts'
import { evaluateLicense, hasFeature } from '../../core/license.ts'
import { electronicInvoiceLockActive, invoiceEditPolicy } from '../../core/invoiceEdit.ts'
import { localIsoTimestamp, todayLocalIso } from '../../core/time.ts'

type DraftLine=CartLine&{key:string;warehouseSource:'default'|'manual'}
type CommissionDraft={id:string;employeeId:number;basis:InvoiceCommissionBasis;value:string}
/** تلوين الرصيد كالنموذج المعتمد: عليه (مدين) أحمر · له (دائن) أخضر · متزن رمادي */
const partyBalanceTone=(balanceMinor:number)=>balanceMinor>0?'debit':balanceMinor<0?'credit':'flat'
const modeNames:Record<InvoiceEditorMode,string>={simple:'مبسط',standard:'بيع مباشر',profit:'احترافي — ربحية',advanced:'احترافي — متقدم'}
/** شروط جاهزة تُضاف بضغطة إلى ملاحظات الفاتورة بدل كتابتها في كل مستند */
const SALE_TERMS=['السداد خلال 30 يوماً من تاريخ الفاتورة','البضاعة المباعة لا تُرد ولا تُستبدل بعد 14 يوماً','الضمان سنة على عيوب الصناعة فقط']

export function AdvancedSalesInvoicePage(){
 const nav=useNavigate(),toast=useToast();const [searchParams]=useSearchParams();const host=useWindowHost();const editId=Number((host?.props.editId as number|undefined)??searchParams.get('edit')??0);const {setup,einvoice,activatedPayload,trialStartedAt,lastSeenAt,loyalty,approvals,deviceFlags}=useAppStore();const cur=useMemo(()=>(setup.countryCode&&getCountry(setup.countryCode)?.currency)||{code:'EGP',symbol:'ج.م',decimals:2 as const,name:''},[setup.countryCode]);/* §97: مثبت كي لا تُبطل المذكرة التي تعتمده كل تصيير */const taxPolicy=resolveBusinessTax(setup.taxRegistrationStatus,setup.vatPercent)
 const {items,categories,customers,suppliers,warehouses,branches,treasuries,custodyFiles,vehicles,projects,projectExtracts,saleReturns,getProjectBillingGuard,costCenters,expenseTemplates,paymentTerminals,employees,appUsers,currentUserId,roleOverrides,customRoles,priceLists,advancedInvoiceDrafts,upsertAdvancedInvoiceDraft,deleteAdvancedInvoiceDraft,postSale,editSale,sales,getEffectivePrice,getCustomerBalance,addDocumentFile,partyNotes,addPartyNote,quotations,boqItems,addCustomer,addItem:createInventoryItem,redeemLoyaltyPoints,submitDocForApproval,ensureServiceItemForFreeLine,attachSaleTaxQr}=useDataStore();const [partyNote,setPartyNote]=useState('');const [attachments,setAttachments]=useState<PendingAttachment[]>([]);const [draftsOpen,setDraftsOpen]=useState(false);const [draftId,setDraftId]=useState<string>(()=>crypto.randomUUID());const postingRef=useRef(false);const [isPosting,setIsPosting]=useState(false);const [salesRepEmployeeId,setSalesRepEmployeeId]=useState(0);const [commissionEmployeeId,setCommissionEmployeeId]=useState(0),[commissionBasis,setCommissionBasis]=useState<InvoiceCommissionBasis>('fixed'),[commissionAmount,setCommissionAmount]=useState(''),[additionalCommissions,setAdditionalCommissions]=useState<CommissionDraft[]>([]);/* نمط المحرر الافتراضي = تفضيل المستخدم الحالي (طلب المالك) — لكل مستخدم نمطه */
const myPrefs=useDataStore.getState().userPrefs[String(currentUserId??'owner')]??{};const [mode,setMode]=useState<InvoiceEditorMode>(()=>myPrefs.salesInvoiceMode??'simple');const [customerId,setCustomerId]=useState(0);/* §91 — البيع لأي طرف: عميل أو مورد (2101) أو موظف (1107) */const [partyKind,setPartyKind]=useState<'customer'|'supplier'|'employee'>('customer');const [partyNeedsReview,setPartyNeedsReview]=useState(false);const [warehouseId,setWarehouseId]=useState<number|null>(setup.defaultWarehouseId??warehouses[0]?.id??null);const [lines,setLines]=useState<DraftLine[]>([]);const [invoiceDate,setInvoiceDate]=useState(()=>todayLocalIso());/* عمود ملاحظات البنود (طلب المالك) — يُفعَّل بجانب مربع النمط، ويُستعاد تلقائياً من تفضيل المستخدم أو عند فتح فاتورة/مسودة تحتوي ملاحظات بنود */const[showLineNotes,setShowLineNotes]=useState(false);useEffect(()=>{try{if(localStorage.getItem('shopsys-show-line-notes')==='1')setShowLineNotes(true)}catch{/* ignore */}},[]);useEffect(()=>{if(lines.some(l=>Boolean(l.notes?.trim())))setShowLineNotes(true)},[lines]);useEffect(()=>{if(!editId&&warehouses.length>0&&(warehouseId==null||!warehouses.some(w=>w.id===warehouseId)))setWarehouseId(warehouses[0].id)},[editId,warehouses,warehouseId]);const[applyTax,setApplyTax]=useState(()=>taxPolicy.effectivePercent>0)
 const [customerReference,setCustomerReference]=useState(''),[dueDate,setDueDate]=useState(''),[notes,setNotes]=useState('');
 /* ربط الفاتورة بعرض السعر (طلب المالك 2026-12-06): يُضبط من «تعبئة من: عروض الأسعار» ويُرحَّل مع الفاتورة؛ عرض واحد لفاتورة واحدة */
 const [sourceQuotationId,setSourceQuotationId]=useState<number|null>(null);const [discount,setDiscount]=useState('0'),[discountAmount,setDiscountAmount]=useState('');const [discByAmount,setDiscByAmount]=useState(false);const [notesLogOpen,setNotesLogOpen]=useState(false);const [multiPay,setMultiPay]=useState(false);const [bankPaid,setBankPaid]=useState('');const [paid,setPaid]=useState('');const [fxOn,setFxOn]=useState(false);const [fxCode,setFxCode]=useState('USD');const [fxAmount,setFxAmount]=useState('');const [fxRate,setFxRate]=useState('');const paidTouched=useRef(false);/* تعديل فاتورة: المبلغ المحصل يتبع الإجمالي الجديد تلقائياً حتى يكتبه المستخدم بنفسه (بلاغ المالك 2026-10-09) */const editPaidAuto=useRef(false);const [terminalPaid,setTerminalPaid]=useState('');const [employeePaid,setEmployeePaid]=useState('');const [collectionEmployeeId,setCollectionEmployeeId]=useState(0);const [treasury,setTreasury]=useState(()=>effectiveDefaultTreasury(appUsers.find(u=>u.id===currentUserId)?.treasuryAccess,'receipt','1101'));const [terminal,setTerminal]=useState<TerminalPaymentDraft>({terminalId:'',providerReference:'',cardLast4:''});const [expenses,setExpenses]=useState<InternalExpense[]>([]);const [customerCharges,setCustomerCharges]=useState<DocumentCharge[]>([]);const [allowNegative,setAllowNegative]=useState(setup.allowNegativeStock) /* v1.0.5: الحالة للعرض والمسودات فقط — الترحيل (saleArgs/editInvoice) يقرأ الإعداد حياً */;const [chargesOpen,setChargesOpen]=useState(false);const [internalExpensesOpen,setInternalExpensesOpen]=useState(false);const [expenseTab,setExpenseTab]=useState<'expenses'|'commissions'>('expenses');const [expandedExpenseId,setExpandedExpenseId]=useState<string|null>(null);const [categoryFilter,setCategoryFilter]=useState(0);const [printOpen,setPrintOpen]=useState(false);const [printSettingsOpen,setPrintSettingsOpen]=useState(false);const fxRates=useAppStore((s)=>s.fxRates);/* §93: التحصيل الأجنبي نافذة منظمة ،لا حقول متداخلة داخل لوحة الدفع */const[fxCollectOpen,setFxCollectOpen]=useState(false)
;/* وضع API: سحب تلقائي لسعر العملة المختارة عند تفعيل التحصيل الأجنبي إن كان
   الإعداد مفعلاً والسعر المحفوظ تجاوز عمره المسموح — بلا رقم سري (قراءة من
   مزود معتمد في الإعدادات) ويحدّث المخزون المركزي فقط. */
const fxSettings=useAppStore((s)=>s.fxRatesSettings);const applyFxApiQuotes=useAppStore((s)=>s.applyFxApiQuotes);const updateFxRatesSettings=useAppStore((s)=>s.updateFxRatesSettings);const fxAutoPulled=useRef<string|null>(null);;/* مغادرة النمط المتقدم تطفئ العملة الأجنبية وتفرّغ حقولها — قبل هذا
   الإصلاح كان fxOn يعلق مفعلاً وحقل «المبلغ المحصل» يبقى للقراءة فقط
   بميزة لا يراها المستخدم، والترحيل يُرفض برسالة عنها (مراجعة المالك). */
useEffect(()=>{if(mode!=='advanced'&&fxOn){setFxOn(false);setFxAmount('');setFxRate('')}},[mode,fxOn]);useEffect(()=>{if(!fxOn)return;const code=fxCode.toUpperCase();if(fxAutoPulled.current===code)return;if(fxSettings.mode!=='api'||fxSettings.autoRefreshHours<=0)return;if(fxRateIsFresh(fxRates[code],fxSettings.autoRefreshHours)){fxAutoPulled.current=code;return}fxAutoPulled.current=code;void fetchFxRates({provider:fxSettings.apiProvider,customUrl:fxSettings.customUrl,bookCode:cur.code,codes:[code]}).then((quotes)=>{if(quotes.length){applyFxApiQuotes(quotes,'API (تلقائي)');updateFxRatesSettings({lastRefreshAt:localIsoTimestamp(),lastRefreshError:null})}}).catch((error)=>{updateFxRatesSettings({lastRefreshError:(error as Error).message})})},[fxOn,fxCode,fxSettings,fxRates,applyFxApiQuotes,updateFxRatesSettings,cur]);/* §97: تبعيات كاملة — حارس fxAutoPulled يمنع السحب المتكرر */const [partyEditorOpen,setPartyEditorOpen]=useState(false);const [editReason,setEditReason]=useState('')
 /** ملاحظات طرف بعينه من السجل — الأحدث أولاً (تظهر في بروفايل العميل وكشف حسابه) */
 const partyNotesOf=(kind:'customer'|'supplier',id:number)=>partyNotesFor(partyNotes,kind,id)
 /** تقييد ملاحظة الترويسة في سجل ملاحظات العميل بتاريخها وكاتبها ورقم الفاتورة */
 const commitPartyNote=(source:string)=>{const text=partyNote.trim();if(!text)return;if(partyKind!=='customer'||!customerId){toast.show('الملاحظة لم تُحفظ: اختر عميلاً مسجلاً لربط ملاحظته','error');return}
  try{addPartyNote({partyKind:'customer',partyId:customerId,text,userName:currentUser?.nameAr??setup.ownerName??'المالك',source});setPartyNote('')}catch(e){toast.show((e as Error).message,'error')}}
 const editingInvoice=sales.find(invoice=>invoice.id===editId)??null;const lic=evaluateLicense({activatedPayload,trialStartedAt,lastSeenAt,today:localIsoTimestamp(),deviceFlags});const einvoiceActive=electronicInvoiceLockActive({licensed:hasFeature(lic,'einvoice_sa')||hasFeature(lic,'einvoice_eg'),enabled:einvoice.enabled===true,taxNumber:einvoice.taxNumber});const editPolicy=invoiceEditPolicy({einvoiceActive});const currentUser=appUsers.find(u=>u.id===currentUserId)??null;const invoicePerms=effectivePermissionsFor(currentUser,rolesWithOverrides(roleOverrides,customRoles,setup.activityId));const canViewCost=(currentUserId==null||!!currentUser)&&invoicePerms.has('inv.cost.view');const canViewCustomerBalance=(currentUserId==null||!!currentUser)&&invoicePerms.has('party.customer.statement');const canCreateItem=(currentUserId==null||!!currentUser)&&invoicePerms.has('inv.item.manage');const canCreateCustomer=(currentUserId==null||!!currentUser)&&invoicePerms.has('party.customer.manage')
 const customerPriceListId=(id:number)=>partyKind==='customer'?(useDataStore.getState().customers.find(customer=>customer.id===id)?.priceListId??null):null
 const selectCustomer=(id:number,preservePrices=false)=>{setPartyNeedsReview(false);setCustomerId(id);if(!preservePrices){const listId=customerPriceListId(id);setLines(previous=>previous.map(line=>({...line,unitPriceMinor:getEffectivePrice(line.itemId,listId)})))}if(id!==0&&!paidTouched.current){setPaid('');setTerminalPaid('')}}
 /* §91: تبديل نوع الطرف يعيد الاختيار — قوائم أسعار العملاء لا تنطبق على غيرهم */
 const selectPartyKind=(kind:'customer'|'supplier'|'employee')=>{if(editingInvoice||kind===partyKind)return;setPartyKind(kind);setCustomerId(0);setLines(previous=>previous.map(line=>({...line,unitPriceMinor:getEffectivePrice(line.itemId,0)})))}
 const customerPickerInfo=(party:{id:number;active?:boolean})=>{if((currentUserId!=null&&!currentUser)||!invoicePerms.has('party.customer.statement'))return{code:partyCode('CUS',party.id)};const balance=getCustomerBalance(party.id);return{code:partyCode('CUS',party.id),balance:`الرصيد ${formatMinor(Math.abs(balance),cur,false)} ${cur.symbol} ${balance>0?'عليه':balance<0?'له':''}`}}
 /* الإدخال الذكي (الموجة ①): «أرز*3@65-5%» يملأ الكمية والسعر والخصم دفعة واحدة */
 const addItem=(id:number,smart?:{qty?:number;price?:number;discount?:number})=>{const item=useDataStore.getState().items.find(x=>x.id===id);if(!item)return;setLines(previous=>[...previous,{key:crypto.randomUUID(),itemId:item.id,nameAr:item.nameAr,qty:smart?.qty&&smart.qty>0?smart.qty:1,unitPriceMinor:smart?.price!==undefined?toMinor(String(smart.price),cur.decimals):getEffectivePrice(item.id,customerPriceListId(customerId)),unitCostMinor:item.costMinor,discountPercent:smart?.discount??0,soldByWeight:item.soldByWeight,/* خانة ضريبة مستقلة لكل بند (طلب المالك): البند الجديد يتبع إعداد الضريبة العام تلقائياً، وتبقى خانته قابلة للتغيير وحدها لاحقاً دون أثر على باقي البنود */vatPercentOverride:taxPolicy.effectivePercent>0?taxPolicy.effectivePercent:0,warehouseId,warehouseSource:'default'}]);requestAnimationFrame(()=>document.querySelector<HTMLElement>('.invoice-editor tbody tr:last-child td[tabindex="0"]')?.focus())}
 const patch=(key:string,p:Partial<DraftLine>)=>setLines(lines.map(l=>l.key===key?{...l,...p}:l));
 /* نقرتان على صنف داخل الجدول = استبداله من نافذة اختيار الصنف (بلاغ المالك) */
 const replaceLineItem=(key:string,id:number)=>{const item=useDataStore.getState().items.find(x=>x.id===id);if(!item)return;setLines(previous=>previous.map(line=>line.key===key&&line.itemId!==id?{...line,itemId:item.id,nameAr:item.nameAr,unitPriceMinor:getEffectivePrice(item.id,customerPriceListId(customerId)),unitCostMinor:item.costMinor,soldByWeight:item.soldByWeight,unitFactor:undefined,unitLabel:undefined,serials:undefined,variantColor:undefined,variantSize:undefined,extendedWarrantyMonths:undefined,extendedWarrantyProvider:undefined,vatExemptPerUnitMinor:undefined,isServiceAtSale:undefined}:line))};const changeWarehouse=(id:number|null)=>{setWarehouseId(id);setLines(lines.map(l=>l.warehouseSource==='default'?{...l,warehouseId:id}:l))}
 const invoiceDiscountPercent=useMemo(()=>{const percent=Math.min(100,Math.max(0,Number(discount)||0));try{const manual=toMinor(discountAmount||'0',cur.decimals);const base=computeTotals(lines,0,0,false,editingInvoice ? editingInvoice.roundingVersion : 2).netMinor;return manual>0&&base>0?Math.min(100,Math.max(0,manual/base*100)):percent}catch{return percent}},[lines,discount,discountAmount,cur.decimals,editingInvoice])
 const effectiveDocTaxPercent=applyTax?(editingInvoice?.taxPercent||taxPolicy.effectivePercent||setup.vatPercent||14):0
 const totals=useMemo(()=>{try{const effectiveTaxPercent=effectiveDocTaxPercent;const effectiveTaxInclusive=editingInvoice?.taxInclusive??false;const roundingVersion=editingInvoice ? editingInvoice.roundingVersion : 2;const base=computeTotals(lines,invoiceDiscountPercent,effectiveTaxPercent,effectiveTaxInclusive,roundingVersion);return applySaleCustomerCharges(base,customerCharges,effectiveTaxPercent,roundingVersion)}catch{return null}},[lines,invoiceDiscountPercent,effectiveDocTaxPercent,editingInvoice,customerCharges]);useEffect(()=>{if(customerId===0&&!paidTouched.current&&totals)setPaid(String(totals.totalMinor/10**cur.decimals))},[customerId,totals,cur.decimals]);const fxMeta=COMMON_FX_CURRENCIES.find(row=>row.code===fxCode)??COMMON_FX_CURRENCIES[0];const fxLeg:FxLeg=fxLegWithDefaultRate({currencyCode:fxCode,amountMinor:(()=>{try{return toMinor(fxAmount||'0',fxMeta.decimals)}catch{return 0}})(),ratePpm:parseRateToPpm(fxRate),decimals:fxMeta.decimals},fxRates);const fxErrors=fxOn?validateFxLeg(fxLeg,cur.code):[];const fxBookMinor=fxOn&&!fxErrors.length?convertFxToBookMinor(fxLeg,cur.decimals):0;
 /* تعديل مستند مرحّل (بلاغ المالك 2026-10-09): الرصيد الحالي يشمل أثر الفاتورة القديمة
    فعلياً — تُضاف كميات سطورها الأصلية قبل المقارنة وإلا عُرض «سيصبح الرصيد» بخصم
    مزدوج (كان ‎-10 بكمية قديمة 10 وجديدة 5 يُحسب ‎-15 والصحيح ‎-5). */
 const originalDocQtyByItem=useMemo(()=>{const map=new Map<number,number>();if(editingInvoice)for(const l of editingInvoice.lines)map.set(l.itemId,(map.get(l.itemId)??0)+baseQty(l));return map},[editingInvoice])
 const cashPaidMinor=fxOn?fxBookMinor:toMinor(paid||'0',cur.decimals),terminalPaidMinor=terminal.terminalId?toMinor(terminalPaid||'0',cur.decimals):0,employeePaidMinor=collectionEmployeeId?toMinor(employeePaid||'0',cur.decimals):0,bankPaidMinor=multiPay?toMinor(bankPaid||'0',cur.decimals):0,totalPaidMinor=cashPaidMinor+terminalPaidMinor+employeePaidMinor+bankPaidMinor;const stockWarnings=inventoryWarnings(lines.map(l=>{const lineItem=items.find(i=>i.id===l.itemId);return{id:l.key,itemId:l.itemId,description:l.nameAr,warehouseId:l.warehouseId??null,warehouseSource:l.warehouseSource,qty:baseQty(l),unitPriceMinor:l.unitPriceMinor,lineDiscountMinor:Math.round(l.qty*l.unitPriceMinor*l.discountPercent/100),taxPercent:effectiveDocTaxPercent===0?0:(l.vatPercentOverride??effectiveDocTaxPercent),availableQty:lineItem?.isService?undefined:availableForDocEdit(lineItem?.stockQty??0,originalDocQtyByItem.get(l.itemId)??0)}}),allowNegative);const belowCostLines=lines.filter(l=>!items.find(i=>i.id===l.itemId)?.isService&&l.unitPriceMinor*(1-l.discountPercent/100)<l.unitCostMinor)
 /* لوحة «الأخطاء قبل الترحيل» (الموجة ①): كل ما قد يمنع الترحيل أو يستحق انتباهاً
    في مكان واحد، وكل ملاحظة تقفز إلى مصدرها — بلا أي تغيير في تقسيم المستند. */
 const [checksOpen,setChecksOpen]=useState(false)
 const prePostIssues=useMemo<PrePostIssue[]>(()=>{
  const list:PrePostIssue[]=[]
  if(!lines.length)list.push({id:'no-lines',level:'blocking',text:'لا بنود في الفاتورة',hint:'أضف صنفاً واحداً على الأقل',focus:'.invoice-line-entry-cell input'})
  lines.forEach((line,index)=>{
   const item=items.find(i=>i.id===line.itemId)
   if(!line.itemId)list.push({id:`empty-${line.key}`,level:'blocking',text:`السطر ${index+1}: بلا صنف`,focus:`[data-line-key="${line.key}"] input`})
   else if(line.qty<=0)list.push({id:`qty-${line.key}`,level:'blocking',text:`السطر ${index+1}: الكمية صفر`,hint:item?.nameAr,focus:`[data-line-key="${line.key}"] input`})
   else if(line.unitPriceMinor<=0)list.push({id:`price-${line.key}`,level:'warning',text:`السطر ${index+1}: السعر صفر`,hint:item?.nameAr,focus:`[data-line-key="${line.key}"] input`})
  })
  belowCostLines.forEach(line=>list.push({id:`cost-${line.key}`,level:'warning',text:`بيع تحت التكلفة: ${line.nameAr}`,hint:'يحتاج اعتماد مشرف عند الترحيل',focus:`[data-line-key="${line.key}"] input`}))
  stockWarnings.forEach(warning=>list.push({id:`stock-${warning.lineId}`,level:warning.severity==='error'?'blocking':'warning',text:warning.message,focus:`[data-line-key="${warning.lineId}"] input`}))
  /* فحوص المصروفات الداخلية والعمولات (بلاغ المالك: أخطاؤها لم تكن تؤثر
     على زر المراجعة) — نفس قواعد buildInternalExpenseLines قبل الترحيل. */
  expenses.forEach((expense,index)=>{
   if(!expense.label.trim())list.push({id:`exp-label-${expense.id}`,level:'blocking',text:`المصروف الداخلي ${index+1}: بلا بيان`})
   if(expense.amountMinor<=0)list.push({id:`exp-amount-${expense.id}`,level:'blocking',text:`المصروف الداخلي ${index+1}: القيمة صفر`,hint:expense.label})
   if(!expense.accountCode.trim())list.push({id:`exp-account-${expense.id}`,level:'blocking',text:`المصروف الداخلي ${index+1}: بلا حساب مصروف`,hint:'مثال 5108'})
   else if(!expense.accountCode.startsWith('5'))list.push({id:`exp-account5-${expense.id}`,level:'blocking',text:`المصروف الداخلي ${index+1}: الحساب ${expense.accountCode} ليس حساب مصروفات (5xxx)`,hint:expense.label})
   if(expense.settlement==='payable_later'&&expense.payableAccountCode==='2101')list.push({id:`exp-2101-${expense.id}`,level:'blocking',text:`المصروف الداخلي ${index+1}: استحقاق على حساب الموردين 2101`,hint:'اختر 2117 مصاريف مستحقة أو حساب الجهة'})
   if(expense.landedCostAllocation==='manual'){const manualSum=Object.values(expense.manualAllocations??{}).reduce((sum,value)=>sum+value,0);if(manualSum!==expense.amountMinor)list.push({id:`exp-alloc-${expense.id}`,level:'blocking',text:`المصروف الداخلي ${index+1}: التوزيع اليدوي لا يساوي قيمة المصروف`,hint:`الموزَّع ${(manualSum/100).toLocaleString('en-US')} من ${(expense.amountMinor/100).toLocaleString('en-US')}`})}
  })
  if(commissionEmployeeId&&!commissionAmount.trim())list.push({id:'commission-value',level:'warning',text:'عمولة موظف بلا قيمة',hint:employees.find(e=>e.id===commissionEmployeeId)?.nameAr})
  additionalCommissions.forEach((commission,index)=>{
   if(!commission.employeeId)list.push({id:`comm-emp-${commission.id}`,level:'blocking',text:`العمولة الإضافية ${index+1}: بلا موظف`})
   else if(!(commission.value||'').trim())list.push({id:`comm-val-${commission.id}`,level:'blocking',text:`العمولة الإضافية ${index+1}: بلا قيمة`,hint:employees.find(e=>e.id===commission.employeeId)?.nameAr})
  })
  return list
 },[belowCostLines,items,lines,stockWarnings,expenses,additionalCommissions,commissionAmount,commissionEmployeeId,employees])/* §97: فحوص العمولات/المصروفات تتحدث لحظة تعديلها */
 const internalTotal=expenses.filter(e=>e.affectsProfit).reduce((s,e)=>s+e.amountMinor,0);const cogs=lines.reduce((s,l)=>s+Math.round(l.qty*l.unitCostMinor),0);const expectedProfit=totals?totals.netMinor-cogs-internalTotal:0;const commissionValue=(basis:InvoiceCommissionBasis,value:string)=>calculateInvoiceCommissionMinor({basis,value:basis==='fixed'?toMinor(value||'0',cur.decimals):Number(value||0),grossMinor:totals?.grossMinor??0,netMinor:totals?.netMinor??0,profitMinor:expectedProfit});const commissionMinor=commissionEmployeeId&&commissionAmount?commissionValue(commissionBasis,commissionAmount):0;const allCommissionInputs=[...(commissionEmployeeId&&commissionMinor?[{employeeId:commissionEmployeeId,amountMinor:commissionMinor}]:[]),...additionalCommissions.filter(c=>c.employeeId&&c.value).map(c=>({employeeId:c.employeeId,amountMinor:commissionValue(c.basis,c.value)})).filter(c=>c.amountMinor>0)]
 const addExpense=()=>{const template=expenseTemplates.find(row=>row.isActive);setExpenses([...expenses,{id:crypto.randomUUID(),label:template?.nameAr??'شحن وتوصيل',amountMinor:0,accountCode:template?.accountCode??'5108',settlement:template?.settlement??'payable_later',treasury:'1101',payableAccountCode:'2117',projectId:null,costCenterId:null,custodyFileId:null,vehicleId:null,taxTreatment:template?.taxTreatment??'exempt',taxPercent:template?.taxPercent??0,affectsProfit:template?.affectsProfit??true,landedCostAllocation:template?.landedCostAllocation??'none'}])}
 // Hydrate once when the edit target changes; subsequent user edits must not reapply source values.
 // رقم آخر فاتورة عُبِّئت — يمنع أثر التتبّع التلقائي من العمل بحالة ناقصة أثناء التنقل بين الفواتير
 const [hydratedEditId,setHydratedEditId]=useState(0)
 // oxlint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{if(!editingInvoice)return;setInvoiceDate(editingInvoice.date.slice(0,10));setSalesRepEmployeeId(editingInvoice.salesRepEmployeeId??0);setSourceQuotationId(editingInvoice.sourceQuotationId??null);setMode('advanced');setApplyTax((editingInvoice.taxPercent??taxPolicy.effectivePercent)>0);setPartyKind(editingInvoice.partyKind??'customer');setCustomerId(editingInvoice.partyKind==='supplier'||editingInvoice.partyKind==='employee'?editingInvoice.partyId??0:editingInvoice.customerId??0);setWarehouseId(editingInvoice.warehouseId??setup.defaultWarehouseId??warehouses[0]?.id??null);setLines(editingInvoice.lines.map(line=>({...line,key:crypto.randomUUID(),warehouseId:line.warehouseId??editingInvoice.warehouseId??warehouseId,warehouseSource:'manual' as const})));setCustomerReference(editingInvoice.customerReference??'');setDueDate(editingInvoice.dueDate??'');setNotes(editingInvoice.notes??'');setDiscount(String(editingInvoice.invoiceDiscountPercent??0));setDiscountAmount('');/* استعادة التحصيل المجزأ من وسائل الفاتورة (إصلاح 2026-10-09): خزينة/بنك/موظف كلٌّ في حقله — لا ينهار التقسيم إلى نقدي وحده، ومجموع الحقول = المدفوع كما كان */const oldPaidTotal=editingInvoice.paidMinor??(editingInvoice.payment==='cash'?editingInvoice.totals.totalMinor:0);const split=saleCollectionSplit(editingInvoice.paymentAllocations??[],oldPaidTotal);paidTouched.current=true;editPaidAuto.current=!editingInvoice.fx;setPaid(String(split.cashMinor/10**cur.decimals));setMultiPay(split.multiPay);setBankPaid(split.bankMinor>0?String(split.bankMinor/10**cur.decimals):'');setPayRows(split.multiPay?[{id:crypto.randomUUID(),method:'cash'},{id:crypto.randomUUID(),method:'bank'},...(split.employeeId?[{id:crypto.randomUUID(),method:'staff' as const}]:[])]:[{id:crypto.randomUUID(),method:'cash'}]);setCollectionEmployeeId(split.employeeId??0);setEmployeePaid(split.employeeMinor>0?String(split.employeeMinor/10**cur.decimals):'');/* لا يُورَّث تحصيل أجنبي/ماكينة من فاتورة فُتحت قبلها */setFxOn(false);setFxAmount('');setFxRate('');setTerminal({terminalId:'',providerReference:'',cardLast4:''});setTerminalPaid('');setTreasury(editingInvoice.treasury??'1101');setExpenses(editingInvoice.internalExpenses??[]);setCustomerCharges(editingInvoice.customerCharges??[]);/* v1.0.5: بلا نسخة محلية — القراءة حية دائماً */setEditReason('');setHydratedEditId(editingInvoice.id)},[editingInvoice?.id])
 /* إصلاح (بلاغ المالك 2026-10-09): عند تعديل فاتورة مرحلة كان المبلغ المحصل يبقى
    على قيمته القديمة مهما تغيّرت الكميات/الأسعار. الآن يتبع الإجمالي الجديد تلقائياً
    ما لم يكتبه المستخدم بنفسه: «محصّلة بالكامل» تبقى محصّلة بالكامل، والآجل لا يتجاوز
    ما سُدِّد فعلاً (لا يُختلق تحصيل لم يحدث) — ومعه سطر «الفرق لنا/علينا» باللوحة. */
 useEffect(()=>{
  if(!editingInvoice||hydratedEditId!==editingInvoice.id||!totals||!editPaidAuto.current)return
  /* تحصيل متعدد/أجنبي/ماكينة/على حساب موظف: المبلغ موزَّع على حقول أخرى — لا تدخّل */
  if(multiPay||fxOn||terminal.terminalId||collectionEmployeeId)return
  const oldPaid=editingInvoice.paidMinor??(editingInvoice.payment==='cash'?editingInvoice.totals.totalMinor:0)
  const oldTotal=editingInvoice.totals.totalMinor
  const target=oldPaid>=oldTotal?totals.totalMinor:Math.min(oldPaid,totals.totalMinor)
  if(toMinor(paid||'0',cur.decimals)!==target)setPaid(String(target/10**cur.decimals))
 },[editingInvoice,hydratedEditId,totals,paid,cur.decimals,multiPay,fxOn,terminal.terminalId,collectionEmployeeId])
 /* تعبئة أولية من نافذة «منتهي الصلاحية» (طلب المالك ㉘): بيع دفعات منتهية بضوابطها */
 const salesPrefill=host?.props.prefill as SalesInvoicePrefill|undefined
 /* §94: فاتورة من مركز فواتير المقاولات — المشروع وعميله يُعبَّآن مسبقاً (تعبئة بلا أصناف مسموحة: فاتورة مشروع تبدأ فارغة) */
 useEffect(()=>{if(editingInvoice||!salesPrefill?.projectId)return
  setMode('advanced');setProjectId(salesPrefill.projectId)
  const prj=projects.find((p)=>p.id===salesPrefill!.projectId)
  const cid=salesPrefill.customerId??prj?.clientId??0
  if(cid>0){setPartyKind('customer');setCustomerId(cid)}
  // من بطاقة المستخلص: فاتورة ضريبية توثيق للمستخلص نفسه — الطبيعة والمستخلص معبّآن مسبقاً (خطوة واحدة)
  if(salesPrefill.projectBilling==='documentation'){setProjectBilling('documentation');setDocExtractIds(salesPrefill.docExtractIds??[])}
 },[editingInvoice?.id,salesPrefill]) // oxlint-disable-line react-hooks/exhaustive-deps
 // oxlint-disable-next-line react-hooks/exhaustive-deps -- تعبئة أحادية عند فتح النافذة (نمط أثر الترطيب أعلاه)؛ إعادة تشغيلها بتغير المخزن/المستودع تمسح سطور عدلها المستخدم
 useEffect(()=>{if(editingInvoice||!salesPrefill?.lines?.length)return;setLines(salesPrefill.lines.map(row=>{const item=items.find(i=>i.id===row.itemId);return{key:crypto.randomUUID(),itemId:row.itemId,nameAr:item?.nameAr??`صنف #${row.itemId}`,qty:row.qty,unitPriceMinor:row.unitPriceMinor??item?.priceMinor??0,unitCostMinor:item?.costMinor??0,discountPercent:0,soldByWeight:item?.soldByWeight??false,warehouseId,warehouseSource:'default' as const}}));if(salesPrefill.notes)setNotes(salesPrefill.notes);paidTouched.current=true;setPaid('')/* بيع منتهي الصلاحية غالباً آجل/متفاوض — لا يملأ النقدي تلقائياً */},[editingInvoice?.id,salesPrefill])
 const draftPayload=()=>({mode,partyKind,partyNeedsReview,customerId,editingSaleId:editingInvoice?.id??null,invoiceDate,applyTax,partyNote,projectId,projectBilling,docExtractIds,customerReference,dueDate,notes,warehouseId,lines,discount,discountAmount,paid,paidTouched:paidTouched.current,multiPay,bankPaid,payRows,fxOn,fxCode,fxAmount,fxRate,terminalPaid,employeePaid,collectionEmployeeId,treasury,terminal,expenses,customerCharges,allowNegative,salesRepEmployeeId,sourceQuotationId,commissionEmployeeId,commissionBasis,commissionAmount,additionalCommissions,attachments});
 const saveDraft=()=>{const party=(partyKind==='customer'?customers:partyKind==='supplier'?suppliers:employees).find(p=>p.id===customerId);const draft=upsertAdvancedInvoiceDraft({id:draftId,kind:'sale',name:`مسودة مبيعات — ${party?.nameAr??'نقدي'}`,payload:JSON.stringify(draftPayload())});unsaved.markClean();toast.show(`حُفظت المسودة محلياً ${new Date(draft.updatedAt).toLocaleTimeString('ar-EG')} ✓`)}
 /* قوالب الفواتير (الموجة ①): «حفظ كقالب» يخزّن السلة الحالية باسم يختاره
    المستخدم، و«ابدأ من قالب» ينسخها إلى فاتورة جديدة بتاريخ اليوم. */
 /* طرق التحصيل كقوائم منسدلة (بلاغ المالك) — مصدر واحد للتسميات والقيم */
 const PAY_METHODS=[
  {id:'cash' as const,label:'💵 نقدي',hint:treasuries.find(t=>t.code===treasury)?.nameAr??'الخزينة الرئيسية'},
  {id:'bank' as const,label:'🏦 تحويل بنكي',hint:treasuries.find(t=>t.kind==='bank')?.nameAr??'البنك الرئيسي'},
  {id:'card' as const,label:'💳 ماكينة دفع',hint:paymentTerminals.find(t=>t.id===terminal.terminalId)?.nameAr??'اختر ماكينة'},
  {id:'staff' as const,label:'👤 حساب موظف',hint:employees.find(e=>e.id===collectionEmployeeId)?.nameAr??'اختر موظفاً'},
 ]
 type PayMethodId='cash'|'bank'|'card'|'staff'
 const [payRows,setPayRows]=useState<{id:string;method:PayMethodId}[]>([{id:crypto.randomUUID(),method:'cash'}])
 const payAmount=(method:PayMethodId)=>method==='cash'?paid:method==='bank'?bankPaid:method==='card'?terminalPaid:employeePaid
 const setPayAmount=(method:PayMethodId,value:string)=>{
  if(method==='cash')setPaid(value)
  else if(method==='bank')setBankPaid(value)
  else if(method==='card')setTerminalPaid(value)
  else setEmployeePaid(value)
 }
 /* اختيار موظف التحصيل (طلب المالك): المبلغ المتبقي يُكتب تلقائياً في حقه ما
    لم يكن المستخدم كتب مبلغاً بنفسه — وفي التحصيل المتعدد يُضاف سطر الموظف فوراً. */
 const pickCollectionEmployee=(id:number)=>{
  editPaidAuto.current=false
  setCollectionEmployeeId(id)
  if(id<=0)return
  if(!employeePaid.trim()){
   const others=(fxOn?fxBookMinor:toMinor(paid||'0',cur.decimals))+toMinor(terminalPaid||'0',cur.decimals)+toMinor(bankPaid||'0',cur.decimals)
   const remain=Math.max(0,(totals?.totalMinor??0)-others)
   if(remain>0){setEmployeePaid(String(remain/10**cur.decimals));toast.show(`كُتب المتبقي ${formatMinor(remain,cur,false)} ${cur.symbol} على حساب الموظف تلقائياً`)}
  }
  if(multiPay&&!payRows.some(row=>row.method==='staff'))setPayRows(rows=>[...rows,{id:crypto.randomUUID(),method:'staff'}])
 }
 const printSwitches=usePrintSwitches()
 /* معاينة الإيصال الحراري قبل الطباعة (طلب المالك) — تظهر ما لم تكن الطباعة صامتة */
  const [projectId,setProjectId]=useState(0)
 /* طبيعة فوترة المشروع (النموذج أ — أ-٢ب): تُرسل دائماً مع أي فاتورة
    مشروع حتى يستلم حارس المحرك سفقه الصريح بدل المسار التاريخي الصامت */
 const [projectBilling,setProjectBilling]=useState<'documentation'|'extra'>('extra')
 const [docExtractIds,setDocExtractIds]=useState<number[]>([])
 useEffect(()=>{setDocExtractIds(prev=>prev.filter(id=>projectExtracts.some(e=>e.id===id&&e.projectId===projectId)))},[projectId,projectExtracts])
 /* الإضافة السريعة تحفظ بطاقات جديدة فقط؛ المخزون يبدأ صفراً ولا يُنشأ قيد افتتاحي. */
 const [newItemSheet,setNewItemSheet]=useState(false)
 const [replaceItemLineKey,setReplaceItemLineKey]=useState<string|null>(null)
 const [newItem,setNewItem]=useState({nameAr:'',barcode:'',price:'',unit:'قطعة',categoryId:0,isService:false})
 const hasLivePermission=(permission:string)=>{const state=useDataStore.getState();const user=state.appUsers.find(u=>u.id===state.currentUserId)??null;return (state.currentUserId==null||!!user)&&effectivePermissionsFor(user,rolesWithOverrides(state.roleOverrides,state.customRoles,useAppStore.getState().setup.activityId)).has(permission)}
 const openNewItem=(name='',replaceKey:string|null=null)=>{if(!hasLivePermission('inv.item.manage')){toast.show('تحتاج صلاحية إضافة الأصناف','error');return}setReplaceItemLineKey(replaceKey);setNewItem({nameAr:name,barcode:'',price:'',unit:'قطعة',categoryId:categoryFilter||categories[0]?.id||0,isService:false});setNewItemSheet(true)}
 const saveNewItem=()=>{try{if(!hasLivePermission('inv.item.manage'))throw new Error('تحتاج صلاحية إضافة الأصناف');const nameAr=newItem.nameAr.trim();if(!nameAr)throw new Error('اسم الصنف مطلوب');const unit=newItem.unit.trim();if(!unit)throw new Error('وحدة الصنف مطلوبة');const price=toMinor(newItem.price||'0',cur.decimals);if(price<0)throw new Error('سعر البيع لا يكون سالباً');const state=useDataStore.getState();const category=state.categories.find(c=>c.id===newItem.categoryId);if(newItem.categoryId&&!category)throw new Error('التصنيف غير متاح');const before=new Set(state.items.map(item=>item.id));const draft=draftFromCategory(category,nextSku(state.items));createInventoryItem({...draft,nameAr,baseUnit:unit,barcodes:newItem.barcode.trim()?[newItem.barcode.trim()]:[],priceMinor:price,isService:newItem.isService,...(newItem.isService?{trackSerial:false,trackExpiry:false,soldByWeight:false,warrantyMonths:0}:{})});const created=useDataStore.getState().items.find(item=>!before.has(item.id));if(!created)throw new Error('حُفظ الصنف لكن تعذر اختياره تلقائياً؛ ابحث عنه بالاسم');setNewItemSheet(false);if(replaceItemLineKey)replaceLineItem(replaceItemLineKey,created.id);else addItem(created.id);toast.show(`أُضيف «${created.nameAr}» واختير في الفاتورة`)}catch(error){toast.show((error as Error).message,'error')}}
 /* الدرج الجانبي: عميل جديد بلا مغادرة الفاتورة. */
 const [newPartySheet,setNewPartySheet]=useState(false)
 const [newParty,setNewParty]=useState({nameAr:'',phone:'',creditLimit:'',notes:''})
 const openNewCustomer=(name='')=>{if(!hasLivePermission('party.customer.manage')){toast.show('تحتاج صلاحية إدارة العملاء','error');return}setNewParty({nameAr:name,phone:'',creditLimit:'',notes:''});setNewPartySheet(true)}
 const openNewCustomerRef=useRef(openNewCustomer);openNewCustomerRef.current=openNewCustomer
 useEffect(()=>{
  const onKey=(event:KeyboardEvent)=>{
   if(!event.ctrlKey||!event.shiftKey||event.key.toLowerCase()!=='n')return
   event.preventDefault();openNewCustomerRef.current()
  }
  window.addEventListener('keydown',onKey)
  return()=>window.removeEventListener('keydown',onKey)
 },[])
 const saveNewParty=()=>{
  const nameAr=newParty.nameAr.trim()
  if(!nameAr){toast.show('اسم العميل مطلوب','error');return}
  try{
   if(!hasLivePermission('party.customer.manage'))throw new Error('تحتاج صلاحية إدارة العملاء')
   const creditLimitMinor=toMinor(newParty.creditLimit||'0',cur.decimals);if(creditLimitMinor<0)throw new Error('حد الائتمان لا يكون سالباً')
   const before=new Set(useDataStore.getState().customers.map(customer=>customer.id))
   addCustomer({...EMPTY_EXTENDED,nameAr,phone:newParty.phone.trim(),notes:newParty.notes.trim(),creditLimitMinor,priceListId:null,active:true})
   const created=useDataStore.getState().customers.find(customer=>!before.has(customer.id))
   if(!created)throw new Error('حُفظ العميل لكن تعذر اختياره تلقائياً؛ ابحث عنه بالاسم')
   setPartyKind('customer');selectCustomer(created.id,true)
   setNewParty({nameAr:'',phone:'',creditLimit:'',notes:''});setNewPartySheet(false)
   toast.show(`أُضيف العميل «${nameAr}» واختير في الفاتورة`)
  }catch(error){toast.show((error as Error).message,'error')}
 }
 const [templatesOpen,setTemplatesOpen]=useState(false)
 /* «تعبئة من» (طلب المالك): بنود الفاتورة تُنسخ من عرض سعر أو من بنود مشروع */
 const fillSources=useMemo<FillSource[]>(()=>{
  const list:FillSource[]=[]
  const asLine=(nameAr:string,qty:number,unitPriceMinor:number,itemId?:number)=>{
   /* بند أُدرج من الكتالوج يُنقل لصنفه نفسه (تتبع المخزون)؛ وإلا مطابقة الاسم ثم صنف خدمة حر */
   const match=items.find(item=>item.id===itemId)??items.find(item=>item.nameAr.trim()===nameAr.trim())
   return {key:crypto.randomUUID(),itemId:match?.id??ensureServiceItemForFreeLine({nameAr,unitAr:'مقطوعية',priceMinor:unitPriceMinor}),nameAr,qty:qty||1,unitPriceMinor,unitCostMinor:match?.costMinor??0,discountPercent:0,soldByWeight:match?.soldByWeight??false,warehouseId,warehouseSource:'default' as const}
  }
  const invoicedQuoteIds=invoicedQuotationIds(sales)
  for(const quote of quotations.filter(q=>q.status!=='lost'&&q.lines.length&&!invoicedQuoteIds.has(q.id)))
   list.push({id:`qt-${quote.id}`,group:'عروض الأسعار',title:`${quote.quoteNumber} — ${quote.titleAr}`,hint:`${quote.clientName} · ${formatMinor(quotationTotals(quote.lines,quote.discountPercent).grossMinor,cur,false)} ${cur.symbol} شامل الضريبة${quote.discountPercent?` · خصم مستند ${quote.discountPercent}٪`:''}`,lineCount:quote.lines.length,
    apply:()=>{try{const inclusive=editingInvoice?.taxInclusive??false,roundingVersion:2=editingInvoice?.roundingVersion??2
     const prices=quotationInvoicePrices(quote.lines,effectiveDocTaxPercent>0,inclusive,roundingVersion)
     const next=quote.lines.map((line,i)=>({...asLine(line.nameAr||line.descriptionAr,line.qty,prices[i].unitPriceMinor,line.itemId),vatPercentOverride:prices[i].vatPercentOverride}))
     /* خصم المستند ينتقل كما هو، ويتحقق أن الفاتورة تساوي العرض بالقرش (وإلا فالنقل الآلي مرفوض) */
     assertQuotationInvoiceTotals(quote.lines,quote.discountPercent??0,next,effectiveDocTaxPercent,inclusive,roundingVersion)
     if(quote.clientId){setCustomerId(quote.clientId);setPaid('')}
     if(!editingInvoice){setSourceQuotationId(quote.id);if(quote.discountPercent)setDiscount(String(quote.discountPercent));if(quote.salesRepEmployeeId!=null)setSalesRepEmployeeId((current)=>current||quote.salesRepEmployeeId!)} /* تحديث دالّي: أحدث قيمة للمندوب دون قراءة الحالة داخل useMemo */
     setLines(next);toast.show(`عُبِّئت الفاتورة من ${quote.quoteNumber}${editingInvoice?'':' — وستُربط به عند الترحيل'}؛ راجع الإجمالي قبل الترحيل`)}catch(error){toast.show((error as Error).message,'error')}}})
  for(const project of projects.filter(p=>p.status!=='completed')){
   const boq=boqItems.filter(b=>b.projectId===project.id)
   const unbilledBoq=boq.filter(b=>(b.progressPercent??0)<100)
   if(boq.length&&unbilledBoq.length&&unbilledBoq.some(b=>(b.progressPercent??0)>0)){
    list.push({id:`prj-rem-${project.id}`,group:'المشاريع',title:`${project.code} — ${project.nameAr} (المتبقي الجزئي)`,hint:`${project.clientName} · البنود المتبقية غير المستخلصة`,lineCount:unbilledBoq.length,
     apply:()=>{
      if(project.clientId){setCustomerId(project.clientId);setPaid('')}
      setProjectId(project.id)
      setLines(unbilledBoq.map(item=>asLine(item.descriptionAr,Number((item.qty*(100-(item.progressPercent??0))/100).toFixed(2))||item.qty,item.unitPriceMinor)))
      toast.show(`عُبِّئ المتبقي الجزئي من ${project.code}`)
     }})
   }
   list.push({id:`prj-${project.id}`,group:'المشاريع',title:`${project.code} — ${project.nameAr}`,hint:`${project.clientName} · قيمة العقد ${formatMinor(project.contractValueMinor,cur,false)} ${cur.symbol}`,lineCount:boq.length,
    apply:()=>{
     if(project.clientId){setCustomerId(project.clientId);setPaid('')}
     setProjectId(project.id)
     setLines(boq.length?boq.map(item=>asLine(item.descriptionAr,item.qty,item.unitPriceMinor)):[asLine(project.nameAr,1,project.contractValueMinor)])
     toast.show(`عُبِّئت الفاتورة من ${project.code}`)
    }})
  }
  return list
 },[boqItems,cur,items,projects,quotations,sales,toast,warehouseId,ensureServiceItemForFreeLine,effectiveDocTaxPercent,editingInvoice])
 const saveAsTemplate=()=>{
  if(!lines.length){toast.show('أضف بنوداً قبل حفظ القالب','error');return}
  const suggested=`قالب ${selectedSaleParty?.nameAr??'نقدي'} — ${lines.length} بند`
  const name=(globalThis.prompt?.('اسم القالب',suggested)??'').trim()
  if(!name)return
  upsertAdvancedInvoiceDraft({id:crypto.randomUUID(),kind:'sale',name,isTemplate:true,payload:JSON.stringify({...draftPayload(),editingSaleId:null})})
  toast.show(`حُفظ القالب «${name}»`)
 }
 const applyTemplate=(draft:AdvancedInvoiceDraft)=>{
  const newDraftId=crypto.randomUUID()
  if(!applyDraft({...draft,id:newDraftId}))return
  setTemplatesOpen(false)
  toast.show(`بدأت فاتورة من القالب «${draft.name}»`)
 }
 const applyDraft=(draft:AdvancedInvoiceDraft):boolean=>{try{
  const d=JSON.parse(draft.payload)
  if(!d||typeof d!=='object'||!Array.isArray(d.lines))throw new Error('تعذر قراءة المسودة المحفوظة')
  const sourceId=d.editingSaleId??null
  if(sourceId!==null&&(!Number.isSafeInteger(sourceId)||sourceId<=0))throw new Error('مرجع الفاتورة في المسودة غير صالح')
  if(sourceId!==(editingInvoice?.id??null))throw new Error('افتح مسودة التعديل داخل الفاتورة الأصلية فقط؛ لم تتغير الفاتورة الحالية')
  if(editingInvoice&&!Object.prototype.hasOwnProperty.call(d,'editingSaleId'))throw new Error('المسودة القديمة بلا مرجع فاتورة؛ لا يمكن فتحها أثناء التعديل')
  const kind=d.partyKind==='supplier'||d.partyKind==='employee'||d.partyKind==='customer'?d.partyKind:null
  if(editingInvoice&&(kind!==(editingInvoice.partyKind??'customer')||(kind!=='customer'&&d.customerId!==(editingInvoice.partyId??0))))throw new Error('طرف مسودة التعديل لا يطابق الفاتورة الأصلية؛ لم تتغير الفاتورة')
  const needsReview=d.partyNeedsReview===true||(!kind&&Number.isSafeInteger(d.customerId)&&d.customerId>0)
  setDraftId(draft.id);setMode(d.mode??'simple');setPartyKind(kind??'customer');setPartyNeedsReview(needsReview);setCustomerId(needsReview?0:d.customerId??0)
  setInvoiceDate(editingInvoice?editingInvoice.date.slice(0,10):typeof d.invoiceDate==='string'?d.invoiceDate:todayLocalIso());setApplyTax(typeof d.applyTax==='boolean'?d.applyTax:taxPolicy.effectivePercent>0);setPartyNote(typeof d.partyNote==='string'?d.partyNote:'')
  setProjectId(d.projectId??0);setSourceQuotationId(Number.isSafeInteger(d.sourceQuotationId)&&d.sourceQuotationId>0?d.sourceQuotationId:null);setProjectBilling(d.projectBilling==='documentation'?'documentation':'extra');setDocExtractIds(Array.isArray(d.docExtractIds)?d.docExtractIds:[]);setCustomerReference(d.customerReference??'');setDueDate(d.dueDate??'');setNotes(d.notes??'');setWarehouseId(d.warehouseId??null);setLines(d.lines);setDiscount(d.discount??'0');setDiscountAmount(d.discountAmount??'');paidTouched.current=typeof d.paidTouched==='boolean'?d.paidTouched:true;editPaidAuto.current=false;setPaid(d.paid??'');setMultiPay(d.multiPay===true);setBankPaid(typeof d.bankPaid==='string'?d.bankPaid:'');setPayRows(Array.isArray(d.payRows)&&d.payRows.length&&d.payRows.every((row:{id?:unknown;method?:unknown})=>typeof row?.id==='string'&&['cash','bank','card','staff'].includes(String(row.method)))?d.payRows:[{id:crypto.randomUUID(),method:'cash'}]);setFxOn(d.fxOn===true);setFxCode(typeof d.fxCode==='string'?d.fxCode:'USD');setFxAmount(typeof d.fxAmount==='string'?d.fxAmount:'');setFxRate(typeof d.fxRate==='string'?d.fxRate:'');setTerminalPaid(d.terminalPaid??'');setEmployeePaid(d.employeePaid??'');setCollectionEmployeeId(d.collectionEmployeeId??0);setTreasury(d.treasury??'1101');setTerminal(d.terminal??{terminalId:'',providerReference:'',cardLast4:''});setExpenses(d.expenses??[]);setCustomerCharges(d.customerCharges??[]);setAllowNegative(d.allowNegative??false);setSalesRepEmployeeId(d.salesRepEmployeeId??0);setCommissionEmployeeId(d.commissionEmployeeId??0);setCommissionBasis(d.commissionBasis??'fixed');setCommissionAmount(d.commissionAmount??'');setAdditionalCommissions(d.additionalCommissions??[]);setAttachments(d.attachments??[])
  toast.show(needsReview?'مسودة قديمة لا تحفظ نوع الطرف؛ اختر العميل أو المورد أو الموظف مجدداً قبل الترحيل':`استُعيدت «${draft.name}» ✓`);return true
 }catch(e){toast.show(e instanceof Error?e.message:'تعذر قراءة المسودة المحفوظة','error');return false}};const restoreDraft=()=>setDraftsOpen(true)
 /* المعاينة الحية (إصلاح التذييل الميت): الموديل يُبنى بإعدادات **اللحظة** لا بلقطة
   الـrender، وrebuild يعيد بناء الموديل نفسه — فتتحدث كل حقول الإعدادات
   المدمجة فيه (التذييل ومرجع العميل…) لا فقط ما يقرأه القالب من الوسيط */
const currentPrintRecord=()=>({...(editingInvoice??{}),warehouseId,treasury,lines});
const buildPrintModel=(t:CartTotals,qrDataUrl?:string,doc?:{invoiceNumber:string;dateIso:string;refCode?:string})=>{const live=resolveDocumentPrintSettings(currentPrintRecord()).receipt;const meta=doc??{invoiceNumber:'مسودة',dateIso:localIsoTimestamp(),refCode:'DRAFT'};const model=buildReceiptModel({invoiceNumber:meta.invoiceNumber,refCode:meta.refCode??'DRAFT',dateIso:meta.dateIso,lines:lines.map(l=>({...l,nameAr:`${items.find(i=>i.id===l.itemId)?.sku||items.find(i=>i.id===l.itemId)?.barcodes?.[0]||l.itemId} — ${l.nameAr}`})),customerCharges,roundingVersion:editingInvoice ? editingInvoice.roundingVersion : 2,totals:t,payment:totalPaidMinor>=t.totalMinor?'cash':'credit',paidMinor:Math.min(totalPaidMinor,t.totalMinor),operatorName:currentUser?.nameAr??setup.ownerName??'المالك',customerName:selectedSaleParty?.nameAr??null,customerLines:invoiceCustomerLines(selectedSaleParty,live),thermalCustomerLines:invoiceCustomerLines(selectedSaleParty,{...live,showCustomerDetails:true}),taxPercent:effectiveDocTaxPercent,/* إعادة طباعة/تعديل فاتورة شاملة الضريبة: النموذج يجب أن يعرض «مشمولة» لا «مضافة» — الإجماليات محسوبة inclusive أصلاً في totalsEditor */taxInclusive:editingInvoice?.taxInclusive??false,settings:live});if(qrDataUrl)model.qrDataUrl=qrDataUrl;if(customerReference||dueDate)model.footerText=`${customerReference?`مرجع العميل: ${customerReference}`:''}${customerReference&&dueDate?' — ':''}${dueDate?`الاستحقاق: ${dueDate}`:''}${live.footerText?' — '+live.footerText:''}`;return model};
/* الرمز الضريبي في محرر الفاتورة — عبر خطاف الختم الموحد (useTaxBarcodeStamp)
   بنفس شروط الكاشير وقائمة الفواتير تماماً. كان هذا المحرر الوحيد الذي يطبع
   بلا QR رغم تفعيل زاتكا (بلاغ المالك 2026-10-22): الطباعة بعد الحفظ/المعاينة/
   PDF/واتساب كلها كانت تبني النموذج بلا رمز. */
const openLiveDraft=useLivePrintPreview(({template,meta}:{template:InvoiceTemplate;meta:{invoiceNumber:string;dateIso:string;refCode?:string}})=>{if(!totals||!lines.length)throw new Error('أضف أصنافاً قبل المعاينة');const r=resolveDocumentPrintSettings(currentPrintRecord()).receipt;return buildModelHtml(buildPrintModel(totals,undefined,{...meta,dateIso:invoiceDate}),cur,r,template)})
const printDraft=(template:InvoiceTemplate,doc?:{invoiceNumber:string;dateIso:string;refCode?:string})=>{if(!totals||!lines.length){toast.show('أضف بنوداً قبل المعاينة','error');return}const postedMeta=doc;const meta=postedMeta??{invoiceNumber:editingInvoice?`مسودة تعديل ${editingInvoice.invoiceNumber}`:'مسودة',dateIso:invoiceDate,refCode:'DRAFT'};const model=buildPrintModel(totals,undefined,meta);/* فاتورة قائمة: رمزها المجمّد وقت الإصدار أولاً. مسودة: لا رمز ضريبي —
رمز زاتكا يخص مستنداً صادراً، وطباعة مسودة برمز تُلبس المسودة حجية لا تملكها. */if(postedMeta&&editingInvoice?.taxQrPayload&&meta.invoiceNumber===editingInvoice.invoiceNumber&&resolveDocumentPrintSettings(currentPrintRecord()).identityComplete)model.qrDataUrl=qrDataUrlFromPayload(editingInvoice.taxQrPayload);else if(postedMeta)stampDocumentTaxBarcode(model,currentPrintRecord(),{dateIso:meta.dateIso,invoiceNumber:meta.invoiceNumber,totalMinor:totals.totalMinor,taxMinor:totals.taxMinor});const qrDataUrl=model.qrDataUrl;const live=resolveDocumentPrintSettings(currentPrintRecord()).receipt;/* حراري + غير صامت ⇒ معاينة صغيرة بأزرار طباعة/إلغاء/إعدادات (طلب المالك) */
  /* غير صامت ⇒ معاينة حرة في منتصف الشاشة (حراري أو كبيرة) — طلب المالك */
  if(!printSwitches.silentPrint){const options={wide:template!=='thermal',title:template!=='thermal'?'معاينة الفاتورة قبل الطباعة':'معاينة الإيصال الحراري'};if(postedMeta)openPrintPreview({html:buildModelHtml(model,cur,live,template),...options,rebuild:()=>{const r=resolveDocumentPrintSettings(currentPrintRecord()).receipt;return buildModelHtml(buildPrintModel(totals,qrDataUrl,meta),cur,r,template)}});else openLiveDraft({template,meta},options);return}
  printModelWithTemplate(model,cur,live,template,{resolveSettings:()=>resolveDocumentPrintSettings(currentPrintRecord()).receipt})}
 /* «تصدير PDF» = نفس قالب A4 عبر حوار الطباعة ووجهة «حفظ كـ PDF» — بلا مكتبة خارجية ولا إنترنت */
 const exportPdf=()=>{if(!totals||!lines.length)return toast.show('أضف بنوداً قبل التصدير','error');toast.show('اختر «حفظ كـ PDF» في وجهة الطباعة 🖨️');printDraft('a4')}
 /* v1.0.13 — إرسال الفاتورة PDF عبر واتساب: يولّد ملف A4 حقيقياً ويفتح محادثة العميل */
 const whatsappPdf=()=>{if(!totals||!lines.length){toast.show('أضف بنوداً قبل الإرسال','error');return}/* المحرر يحمل تعديلات غير مرحّلة، فلا يُرسلها باسم الفاتورة الأصلية أو برمزها الضريبي. */const docNumber=editingInvoice?`مسودة تعديل ${editingInvoice.invoiceNumber}`:'مسودة';const draftSaleShareModel=buildPrintModel(totals,undefined,{invoiceNumber:docNumber,dateIso:invoiceDate,refCode:'DRAFT'});const documentSettings=resolveDocumentPrintSettings(currentPrintRecord());shareDocPdfViaWhatsapp({model:draftSaleShareModel,cur,settings:documentSettings.receipt,docLabel:'مسودة فاتورة مبيعات',docNumber,partyPhone:('phone' in (selectedSaleParty??{})?String((selectedSaleParty as {phone?:string}).phone??''):''),countryCode:documentSettings.setup.countryCode,shopName:documentSettings.setup.shopName,toast})}
 const approval=useSupervisorApproval('sales.price.edit')
 /* بوابة الاعتماد (طلب المالك): لا قيد قبل الاعتماد — المستند يُحفظ طلباً */
 const submitForApprovalIfNeeded=(saleArgs?:Parameters<typeof postSale>[0])=>{
  const amount=totals?.totalMinor??0
  const gate=needsApproval({settings:approvals,kind:'sale',amountMinor:amount,userId:currentUserId,userPermissions:invoicePerms})
  if(!gate)return false
  /* الحمولة = وسيط الترحيل نفسه: عند الاعتماد ينفّذه المستودع حرفياً */
  if(!saleArgs)throw new Error('وثّق الفاتورة أولاً ثم أرسلها للاعتماد')
  submitDocForApproval({
   kind:'sale',
   title:`فاتورة مبيعات — ${lines.length} بند`,
   partyName:selectedSaleParty?.nameAr??'عميل نقدي',
   amountMinor:amount,
   payload:JSON.stringify(saleArgs),
   requestedBy:currentUserId,
   requestedByName:currentUser?.nameAr??setup.ownerName??'مستخدم',
  })
  toast.show('أُرسلت الفاتورة للاعتماد — لن تُقيَّد حتى يعتمدها المخوَّل')
  return true
 }
 /* وسائل التحصيل الحالية — مصدر واحد للترحيل والتعديل (إصلاح 2026-10-09: تعديل الفاتورة
    كان يرث وسائل التحصيل القديمة فيرفض الحفظ بخطأ «أكبر من الفاتورة» حتى لو ساوى
    المستخدم المبلغ المستلم قيمة الفاتورة الجديدة، ويقيّد مبلغاً قديماً في القيد الجديد) */
 const buildPaymentAllocations=()=>{const selectedTerminal=paymentTerminals.find(t=>t.id===terminal.terminalId);const bankAccount=(treasuries.find(t=>t.kind==='bank')?.code??'1102') as typeof treasury;return [...(cashPaidMinor>0?[{accountCode:treasury,amountMinor:cashPaidMinor,note:'تحصيل نقدي/بنكي'}]:[]),...(bankPaidMinor>0?[{accountCode:bankAccount,amountMinor:bankPaidMinor,note:'تحويل بنكي'}]:[]),...(selectedTerminal&&terminalPaidMinor>0?[{accountCode:selectedTerminal.settlementAccountCode,amountMinor:terminalPaidMinor,note:`ماكينة ${selectedTerminal.nameAr}`}]:[]),...(collectionEmployeeId&&employeePaidMinor>0?[{accountCode:'1107',amountMinor:employeePaidMinor,note:`على حساب الموظف ${employees.find(e=>e.id===collectionEmployeeId)?.nameAr??''}`,employeeId:collectionEmployeeId}]:[])]}
 const postInvoice=async(approvedBy?:string|null)=>{if(postingRef.current)return;postingRef.current=true;setIsPosting(true);const expectedScope=currentPreviewScope();let committedInvoiceNumber:string|null=null;let committedPrint:{invoiceNumber:string;dateIso:string;refCode?:string}|null=null;try{const completed=await withInvoiceCommitLock(async()=>{await useRawDataStore.persist.rehydrate()}, ()=>{try{if(currentPreviewScope()!==expectedScope)throw new Error('تغير المستخدم أو الفرع أثناء انتظار الترحيل — راجع الفاتورة');if(partyNeedsReview)throw new Error('اختر طرف المسودة القديمة مجدداً قبل الترحيل');if(!lines.length)throw new Error('أضف بنداً واحداً على الأقل');if(new Set(allCommissionInputs.map(c=>c.employeeId)).size!==allCommissionInputs.length)throw new Error('لا تكرر الموظف في تقسيم العمولة');if(stockWarnings.some(w=>w.severity==='error'))throw new Error('يوجد عجز مخزون يمنع الترحيل');const selectedTerminal=paymentTerminals.find(t=>t.id===terminal.terminalId);const paidMinor=Math.min(totalPaidMinor,totals?.totalMinor??0);if(totalPaidMinor>=(totals?.totalMinor??0)+1)throw new Error('إجمالي التحصيل أكبر من الفاتورة');const paymentAllocations=buildPaymentAllocations();if(fxOn){if(mode!=='advanced')throw new Error('التحصيل بعملة أجنبية متاح في الفاتورة المتقدمة فقط');if(fxErrors.length)throw new Error(fxErrors.join(' — '));if(fxBookMinor<=0)throw new Error('أكمل المبلغ بالعملة الأجنبية وسعر صرفه');if(employeePaidMinor>0)throw new Error('التحصيل بعملة أجنبية يكون على الخزينة/البنك فقط — أزل التحصيل على حساب الموظف')}
  const saleArgs:Parameters<typeof postSale>[0]={sourceDraftId:draftId,salesRepEmployeeId:salesRepEmployeeId||null,sourceQuotationId:sourceQuotationId??undefined,projectId:projectId||null,projectBilling:projectId>0?projectBilling:undefined,extractIds:projectId>0&&projectBilling==='documentation'?docExtractIds:undefined,lines:lines.map((line) => { const { key, warehouseSource, ...l } = line; void key; void warehouseSource; return { ...l, vatPercentOverride: effectiveDocTaxPercent === 0 ? 0 : l.vatPercentOverride } }),customerId:partyKind==='customer'?customerId||null:null,partyKind,partyId:partyKind==='customer'?null:customerId||null,partyName:partyKind==='customer'?null:selectedSaleParty?.nameAr??null,customerReference,dueDate,documentDate:invoiceDate||undefined,notes,approvedBy:approvedBy??null,payment:paidMinor>=(totals?.totalMinor??0)?'cash':'credit',paidMinor,invoiceDiscountPercent,taxPercent:effectiveDocTaxPercent,taxInclusive:false,treasury, paymentAllocations,warehouseId,allowNegativeStock:setup.allowNegativeStock, // v1.0.5: قراءة حية من الإعداد — لا نسخة قديمة
priceFloorOverrideBy:approvedBy??null,internalExpenses:expenses.map(e=>effectiveDocTaxPercent===0?{...e,taxTreatment:'exempt',taxPercent:0}:e),customerCharges:customerCharges.map(c=>effectiveDocTaxPercent===0?{...c,taxable:false}:c),staffCommissions:allCommissionInputs,terminalPayment:selectedTerminal&&terminalPaidMinor>0?{terminalId:selectedTerminal.id,providerReference:terminal.providerReference.trim(),cardLast4:terminal.cardLast4||undefined}:undefined,fx:fxOn?{currencyCode:fxLeg.currencyCode,amountMinor:fxLeg.amountMinor,ratePpm:fxLeg.ratePpm,decimals:fxLeg.decimals}:undefined,bookDecimals:cur.decimals,bookCurrencyCode:cur.code};if(!approvedBy&&submitForApprovalIfNeeded(saleArgs))return true;const sale=postSale(saleArgs);committedInvoiceNumber=sale.invoiceNumber;committedPrint={invoiceNumber:sale.invoiceNumber,dateIso:sale.date,refCode:sale.refCode};attachments.forEach(file=>{try{addDocumentFile({documentKind:'sale',documentId:sale.id,name:file.name,mime:file.mime,dataUrl:file.dataUrl,addedBy:currentUser?.nameAr??setup.ownerName??'المالك'})}catch{/* مرفق تالف لا يمنع ترحيل الفاتورة */}});setAttachments([]);commitPartyNote(sale.invoiceNumber);deleteAdvancedInvoiceDraft(draftId);toast.show(`تم ترحيل ${sale.invoiceNumber} وقيدها ومخزونها ذرياً ✓`)
  /* مفاتيح الطباعة (طلب المالك): «طباعة بعد الحفظ» تطبع فوراً بالنمط الذي
     يحدده مفتاح «طباعة كاشير» (حراري) أو الفاتورة الكبيرة. */
  /* تجميد الرمز عند الترحيل: إعادة طباعة هذه الفاتورة لاحقاً تستخدم نفس الحمولة */
  {const frozen=documentTaxBarcodePayload({invoiceNumber:sale.invoiceNumber,totalMinor:sale.totals.totalMinor,taxMinor:sale.totals.taxMinor},sale,{dateIso:sale.date,invoiceNumber:sale.invoiceNumber,totalMinor:sale.totals.totalMinor,taxMinor:sale.totals.taxMinor});if(frozen)attachSaleTaxQr(sale.id,frozen)}
  return true}catch(e){const detail=e instanceof CreditLimitError&&!hasLivePermission('party.customer.statement')?'تجاوز حد الائتمان — راجع المخوّل':e instanceof Error?e.message:String(e);if(committedInvoiceNumber){toast.show(`تم إنشاء الفاتورة ${committedInvoiceNumber}؛ تعذّر إكمال خطوة لاحقة (${detail}). لن يُنشأ مستند مكرر عند إعادة المحاولة.`,'error');return true}toast.show(detail,'error');return false}});if(completed){/* لا تطبع فاتورة صادرة قبل تأكيد حفظها. */if(printSwitches.printAfterSave&&committedPrint){if(currentPreviewScope()!==expectedScope)toast.show('حُفظت الفاتورة لكن تغير المستخدم أو الفرع؛ لم تُفتح طباعتها', 'error');else try{printDraft(printSwitches.cashierPrint?'thermal':'a4',committedPrint)}catch{/* الطباعة لا تعطّل الترحيل */}}finishDocument()}}catch(e){const detail=e instanceof Error?e.message:String(e);toast.show(committedInvoiceNumber?`تم إنشاء الفاتورة ${committedInvoiceNumber} لكن تعذّر تأكيد اكتمال الحفظ (${detail}). أعد المحاولة بأمان؛ مفتاح المسودة يمنع التكرار.`:detail,'error')}finally{postingRef.current=false;setIsPosting(false)}}
 const editApproval=useSupervisorApproval('sales.price.edit')
 const editCreditApproval=useSupervisorApproval('sales.credit.override')
 /* سطر تدقيق الفاتورة المرحّلة: متى عُدِّلت ومن عدّلها ولماذا — سطر واحد في الشريط السفلي */
 const auditLine=formatInvoiceAuditLine(editingInvoice?.editHistory,currentUser?.nameAr??setup.ownerName??'المالك')
 /* إذن استلام المستودع: أصناف وكميات فقط — بلا أي سعر (أمين المخزن لا يرى الأسعار) */
 const buildWarehouseReceipt=()=>{if(!lines.length)throw new Error('أضف أصنافاً قبل المعاينة');const documentSettings=resolveDocumentPrintSettings(currentPrintRecord());return {title:'إذن استلام من المستودع',docNumber:editingInvoice?.invoiceNumber??'مسودة',dateLabel:invoiceDate,partyLabel:selectedSaleParty?.nameAr??'عميل نقدي',branchLabel:documentSettings.branchName,companyName:documentSettings.setup.shopName??'المنشأة',userLabel:currentUser?.nameAr??setup.ownerName??'المالك',lines:lines.map(line=>{const item=items.find(row=>row.id===line.itemId);return{nameAr:item?.nameAr??`صنف #${line.itemId}`,qty:line.qty,unit:item?.baseUnit,code:item?.sku,barcode:item?.barcodes?.[0],warehouseAr:warehouses.find(warehouse=>warehouse.id===(line.warehouseId??warehouseId))?.nameAr}})}};const openWarehouseReceipt=useLiveWarehouseReceipt(buildWarehouseReceipt);const printWarehouseReceipt=()=>{if(!lines.length)return toast.show('أضف أصنافاً قبل طباعة إذن الاستلام','error');openWarehouseReceipt();toast.show('إذن المستودع للمعاينة — كميات فقط بلا أسعار 📦')}
 const liveApproverName=(perm:string,by?:string)=>{if(by)return by;if(!hasLivePermission(perm)){toast.show('تغيرت الصلاحية؛ أعد محاولة الاعتماد','error');return null}const state=useDataStore.getState();return state.appUsers.find(user=>user.id===state.currentUserId)?.nameAr||useAppStore.getState().setup.ownerName||'المالك'}
 const editInvoice=(priceApproved?:string|null,creditApproved?:string|null)=>{
  if(!editingInvoice||!totals||postingRef.current)return
  if(fxOn){toast.show('لا يمكن إدخال تحصيل أجنبي عند تعديل الفاتورة؛ أزل التحصيل الأجنبي أو استخدم مستنداً مستقلاً','error');return}
  if(partyNeedsReview){toast.show('اختر طرف المسودة القديمة مجدداً قبل الترحيل','error');return}
  if(!editReason.trim()){toast.show('سبب التعديل مطلوب لسجل التدقيق','error');return}
  if(!lines.length){toast.show('الفاتورة المعدلة بلا أصناف','error');return}
  if(totalPaidMinor>totals.totalMinor){toast.show('إجمالي التحصيل أكبر من الفاتورة','error');return}
  postingRef.current=true;setIsPosting(true)
  void (async()=>{
   let failure:unknown
   try{const updated=await withInvoiceCommitLock(async()=>{await useRawDataStore.persist.rehydrate()},()=>editSale({saleId:editingInvoice.id,lines:lines.map(line=>{const{key,warehouseSource,...clean}=line;void key;void warehouseSource;return clean}),customerId:partyKind==='customer'?customerId||null:null,payment:totalPaidMinor>=totals.totalMinor?'cash':'credit',paidMinor:Math.min(totalPaidMinor,totals.totalMinor),treasury:treasury as '1101',paymentAllocations:buildPaymentAllocations(),invoiceDiscountPercent,customerReference,dueDate,notes,customerCharges,internalExpenses:expenses,reason:editReason,einvoiceActive,allowNegativeStock:setup.allowNegativeStock,priceFloorOverrideBy:priceApproved??null,creditLimitOverrideBy:creditApproved??null}));toast.show(`عُدلت ${updated.invoiceNumber} — عُكس القيد القديم وتولد قيد جديد صحيح ✓`);finishDocument()}
   catch(e){failure=e}
   finally{postingRef.current=false;setIsPosting(false)}
   if(failure instanceof PriceFloorError&&!priceApproved){editApproval.request(by=>{const name=liveApproverName('sales.price.edit',by);if(name)editInvoice(name,creditApproved)});return}
   if(failure instanceof CreditLimitError&&!creditApproved){editCreditApproval.request(by=>{const name=liveApproverName('sales.credit.override',by);if(name)editInvoice(priceApproved,name)});return}
   if(failure)toast.show(failure instanceof CreditLimitError&&!hasLivePermission('party.customer.statement')?'تجاوز حد الائتمان — راجع المخوّل':failure instanceof Error?failure.message:'تعذّر تأمين تعديل الفاتورة','error')
  })()
 }
 const save=()=>{if(editingInvoice&&einvoiceActive){toast.show(editPolicy.reasonAr,'error');return}if(editingInvoice){if(expenses.length||allCommissionInputs.length||belowCostLines.length)editApproval.request(by=>{const name=liveApproverName('sales.price.edit',by);if(name)editInvoice(name)});else editInvoice();return}if(expenses.length||allCommissionInputs.length||belowCostLines.length)approval.request(by=>postInvoice(by));else postInvoice()}
 const invoiceSignature=JSON.stringify({mode,partyKind,partyNeedsReview,customerId,invoiceDate,applyTax,partyNote,payRows,warehouseId,lines,customerReference,dueDate,notes,attachments:attachments.map(a=>a.key),discount,discountAmount,paid:paidTouched.current?paid:'',multiPay,bankPaid,fxOn,fxCode,fxAmount,fxRate,terminalPaid,employeePaid,collectionEmployeeId,treasury,terminal,expenses,customerCharges,allowNegative,salesRepEmployeeId,commissionEmployeeId,commissionBasis,commissionAmount,additionalCommissions})
 const unsaved=useUnsavedChangesGuard(invoiceSignature);/* بلاغ المالك 2026-10-27: الفاتورة كانت تُرحَّل وتبقى مفتوحة لأن حارس «تعديلات غير محفوظة» يظل مسجّلاً بعد الترحيل فيمنع الإغلاق، بينما «حفظ مسودة» يستدعي markClean فيُغلق. release تُسقط الحراس تزامنياً قبل الإغلاق، وfinishedRef يمنع أي أثر لاحق من إعادة وسم النافذة متسخة بعد نجاح الترحيل. */const finishedRef=useRef(false);const finishDocument=()=>{finishedRef.current=true;unsaved.release();if(host){host.setDirty(false);host.setClosePrompt(null);host.close()}else nav('/sales/invoices')};const closeActionsRef=useRef({save:()=>{},discard:()=>{}});useEffect(()=>{closeActionsRef.current={save:()=>{saveDraft();finishDocument()},discard:()=>{try{deleteAdvancedInvoiceDraft(draftId)}catch{/* لا مسودة — الإغلاق المؤكد يمضي */}finishDocument()}}});useEffect(()=>{if(!host)return;host.setClosePrompt({hint:'هذه فاتورة المبيعات لم تُرحَّل بعد. «إغلاق وحذف المسودة» يمسح ما كتبته نهائياً ولا يمكن استرجاعه — أو احفظها كمسودة باسم العميل وافتحها لاحقاً من زر «المسودات».',saveLabel:'حفظ كمسودة ثم الإغلاق',discardLabel:'إغلاق وحذف المسودة',onSave:()=>closeActionsRef.current.save(),onDiscard:()=>closeActionsRef.current.discard()});return()=>host.setClosePrompt(null)},[host]);const hostSetDirty=host?.setDirty;const hostDirty=unsaved.isDirty;useEffect(()=>{hostSetDirty?.(!finishedRef.current&&hostDirty)},[hostSetDirty,hostDirty]);const goTo=(path:string)=>{if(!guardNavigation(()=>nav(path)))nav(path)}
 /* إظهار الحقول حسب نمط الفاتورة (قرار المالك ⑩ح):
    مبسط: بلا استحقاق/مرجع/مندوب وبلا شريطي الفئة والصنف —
    بيع مباشر: يضيف شريطي الفئة والمستخدم/تتبع الصنف —
    احترافي والاحترافي المتقدم: كل الحقول. */
 const fullFields=mode==='profit'||mode==='advanced'
 const showStrips=mode!=='simple'
 const selectedCustomer=partyKind==='customer'?(customers.find(customer=>customer.id===customerId)??null):null
 /* §91: الطرف المختار حسب النوع — العميل يبقى مساره الكامل (ولاء/ائتمان/قوائم أسعار) */
 const saleParties=partyKind==='customer'?customers:partyKind==='supplier'?suppliers:employees
 const selectedSaleParty=saleParties.find((party:{id:number})=>party.id===customerId)??null
 const selectedCustomerBalance=selectedCustomer ? getCustomerBalance(selectedCustomer.id) : 0
 const originalCreditForCustomer=editingInvoice&&selectedCustomer&&editingInvoice.partyKind!=='supplier'&&editingInvoice.partyKind!=='employee'&&editingInvoice.customerId===selectedCustomer.id?Math.max(0,editingInvoice.totals.totalMinor-(editingInvoice.paidMinor??(editingInvoice.payment==='cash'?editingInvoice.totals.totalMinor:0))):0
 const balanceWithoutEditedInvoice=selectedCustomerBalance-originalCreditForCustomer
 const projectedCustomerBalance=balanceWithoutEditedInvoice+Math.max(0,(totals?.totalMinor??0)-totalPaidMinor)
 /** الصنف المعروض في بطاقة «الصنف المختار»: آخر سطر أُضيف إلى الفاتورة */
 /* «الصنف المحدد» يتبع السطر الذي يقف عليه المستخدم في الجدول (نقراً أو بالأسهم)
    لا آخر سطر مضاف فقط — شكوى المالك: الشريط كان لا يتغيّر باختيار الصف. */
 const [activeItemId,setActiveItemId]=useState<number|null>(null)
 const focusedItem=(activeItemId!=null?items.find(item=>item.id===activeItemId):null)??(lines.length?items.find(item=>item.id===lines[lines.length-1].itemId)??null:null)
 /** تصفّح دفتر المبيعات من داخل المستند: الفاتورة الأقدم/الأحدث من المعروضة */
 /* تنبيه التحصيل كالنموذج المعتمد: الحد الأدنى الواجب تحصيله قبل الترحيل */
 const grandMinor=totals?.totalMinor??0
 /* الفرق بين قيمة الفاتورة قبل التعديل وبعده (بلاغ المالك): يُعرض للمستخدم باتجاهه
    «لنا» (زيادة نحصّلها) أو «علينا» (تخفيض نردّه/نقلّل التحصيل) بدل صموت الحقول */
 const editDiffMinor=editingInvoice&&totals?totals.totalMinor-editingInvoice.totals.totalMinor:null
 /* حد ائتمان صفر/غير مسجل = بلا حد إطلاقاً (طلب المالك): لا يُطلب التحصيل
   الكامل — الفحص فقط عند حد ائتمان محدد بقيمة موجبة (يطابق exceedsCreditLimit النواة) */
const minCollectMinor=partyKind!=='customer'&&selectedSaleParty?0:!selectedCustomer?grandMinor:selectedCustomer.active===false?grandMinor:!selectedCustomer.creditLimitMinor?0:Math.max(0,balanceWithoutEditedInvoice+grandMinor-selectedCustomer.creditLimitMinor)
 const shortMinor=Math.max(0,minCollectMinor-totalPaidMinor)
 const collectNote=selectedCustomer&&!canViewCustomerBalance?{ok:shortMinor<=0,text:shortMinor>0?'التحصيل المطلوب لم يكتمل — راجع المخوّل':'التحصيل يسمح بالترحيل'}:partyKind!=='customer'&&selectedSaleParty?{ok:true,text:'طرف مسجل — يمكن ترحيل الباقي على حسابه'}:shortMinor<=0
  ?{ok:true,text:!selectedCustomer?'عميل نقدي — التحصيل كامل ويمكن الترحيل':selectedCustomer.creditLimitMinor?`ضمن حد الائتمان ${formatMinor(selectedCustomer.creditLimitMinor,cur,false)} ${cur.symbol} — يُسمح بالترحيل${grandMinor-totalPaidMinor>0?` آجلاً بـ${formatMinor(grandMinor-totalPaidMinor,cur,false)} ${cur.symbol}`:''}`:'العميل بلا حد ائتمان مسجل — يمكن الترحيل بأي مبلغ وآجلاً بالكامل'}
  :{ok:false,text:!selectedCustomer?`عميل نقدي — لا يقل التحصيل عن ${formatMinor(grandMinor,cur,false)} ${cur.symbol}`:selectedCustomer.active===false?`عميل موقوف — يلزم تحصيل الفاتورة كاملة ${formatMinor(minCollectMinor,cur,false)} ${cur.symbol}`:selectedCustomer.creditLimitMinor?`حد الائتمان ${formatMinor(selectedCustomer.creditLimitMinor,cur,false)} ${cur.symbol} — يلزم تحصيل ${formatMinor(shortMinor,cur,false)} ${cur.symbol} قبل الترحيل`:'العميل بلا حد ائتمان مسجل — يمكن الترحيل آجلاً بالكامل'}
 /* الفحوص المالية تُضاف بعد حساب الإجماليات والتحصيل (تجاوز حد الائتمان ونقص التحصيل) */
 const prePostFinancial=useMemo<PrePostIssue[]>(()=>{
  const list:PrePostIssue[]=[]
  if(partyNeedsReview)list.push({id:'party-review',level:'blocking',text:'نوع الطرف في المسودة القديمة غير محفوظ — اختر الطرف مجدداً قبل الترحيل',focus:'[aria-label="نوع طرف الفاتورة"]'})
  if(selectedCustomer?.active===false)list.push({id:'party-stopped',level:'blocking',text:'حساب العميل موقوف',hint:selectedCustomer.nameAr,focus:'[aria-label^="بحث العميل"]'})
  if(shortMinor>0)list.push({id:'collect-short',level:'blocking',text:canViewCustomerBalance||!selectedCustomer?`التحصيل أقل من المطلوب بـ ${formatMinor(shortMinor,cur,false)} ${cur.symbol}`:'التحصيل أقل من المطلوب',hint:collectNote.text,focus:'[data-invoice-paid]'})
  if(selectedCustomer&&selectedCustomer.creditLimitMinor>0){
   const exposure=balanceWithoutEditedInvoice+grandMinor-totalPaidMinor
   if(exposure>selectedCustomer.creditLimitMinor)list.push({id:'credit-limit',level:'blocking',text:canViewCustomerBalance?`تجاوز حد الائتمان بـ ${formatMinor(exposure-selectedCustomer.creditLimitMinor,cur,false)} ${cur.symbol}`:'تجاوز حد الائتمان',hint:canViewCustomerBalance?`الحد ${formatMinor(selectedCustomer.creditLimitMinor,cur,false)} · المكشوف ${formatMinor(exposure,cur,false)}`:'راجع المخوّل',focus:'[data-invoice-paid]'})
   else if(exposure>selectedCustomer.creditLimitMinor*((setup.creditWarningThresholdPercent??85)/100))list.push({id:'credit-near',level:'warning',text:'اقتراب من حد الائتمان',hint:canViewCustomerBalance?`المتاح ${formatMinor(selectedCustomer.creditLimitMinor-exposure,cur,false)} ${cur.symbol}`:'راجع المخوّل',focus:'[data-invoice-paid]'})
  }
  return list
 },[collectNote.text,cur,grandMinor,selectedCustomer,balanceWithoutEditedInvoice,shortMinor,totalPaidMinor,setup.creditWarningThresholdPercent,partyNeedsReview,canViewCustomerBalance])/* §97: نص الملاحظة (ثابت القيمة) بدل الكائن الذي يتجدد كل تصيير */
 /* يُحسب مع كل تصيير (الصفحة مشتركة بالمتجر كاملاً): أرخص من تعقيد التبعيات ودائماً طازج */
 let billingGuard:ReturnType<typeof getProjectBillingGuard>|null=null
 let billingReview=''
 try{if(projectId>0)billingGuard=getProjectBillingGuard(projectId)}catch(error){if(!(error instanceof FinancialDataReviewError))throw error;billingReview=error.message}
 const billingIssues=useMemo<PrePostIssue[]>(()=>{
  if(billingReview)return[{id:'billing-review',level:'blocking',text:billingReview}]
  if(!projectId||!billingGuard)return[]
  const issues:PrePostIssue[]=[];const total=totals?.totalMinor??0
  if(projectBilling==='documentation'){
   if(!docExtractIds.length)issues.push({id:'billing-doc-none',level:'blocking',text:'فاتورة توثيق: اختر المستخلصات الموثَّقة أولاً'})
   if(total>billingGuard.availableToDocumentGrossMinor)issues.push({id:'billing-doc-over',level:'blocking',text:`إجمالي التوثيق (${formatMinor(total,cur,false)}) يتجاوز المستخلَص غير الموثَّق (${formatMinor(billingGuard.availableToDocumentGrossMinor,cur,false)})`})
   if(lines.some(l=>!items.find(i=>i.id===l.itemId)?.isService))issues.push({id:'billing-doc-stock',level:'blocking',text:'فاتورة التوثيق بنودها خدمية فقط — يوجد صنف مخزني بين السطور'})
   if(totalPaidMinor>0)issues.push({id:'billing-doc-paid',level:'blocking',text:'فاتورة التوثيق بلا تحصيل — صفّر المحصَّل (التحصيل على المستخلصات نفسها)'})
  }else if(total>0){
   const net=total-(totals?.taxMinor??0)
   if(net>billingGuard.extraRoomNetMinor)issues.push({id:'billing-extra-over',level:'blocking',text:`صافي الفاتورة الإضافية (${formatMinor(net,cur,false)}) يتجاوز المتبقي من العقد الفعلي (${formatMinor(billingGuard.extraRoomNetMinor,cur,false)})`})
  }
  return issues
 },[projectId,billingGuard,billingReview,projectBilling,docExtractIds,totals,lines,items,totalPaidMinor,cur])
 const allPrePostIssues=useMemo(()=>[...prePostIssues,...prePostFinancial,...billingIssues],[prePostFinancial,prePostIssues,billingIssues])
 const bookOrder=[...sales].sort((a,b)=>a.id-b.id);const bookIndex=editingInvoice?bookOrder.findIndex(invoice=>invoice.id===editingInvoice.id):-1
 const prevInvoice=bookIndex>0?bookOrder[bookIndex-1]:null;const nextInvoice=bookIndex>=0&&bookIndex<bookOrder.length-1?bookOrder[bookIndex+1]:null
 return <InvoicePOSFrame
  kind="sale"
  modeLabel={editingInvoice ? 'تعديل فاتورة' : modeNames[mode]}
  currencyLabel={`${cur.code} · ${cur.symbol}`}
  dateLabel={new Intl.DateTimeFormat('ar-EG', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date())}
  branchLabel={branches.find(branch => branch.warehouseId === warehouseId)?.nameAr ?? branches.find(branch => branch.isMain)?.nameAr ?? 'وضع الفرع الواحد'}
  userLabel={currentUser?.nameAr ?? setup.ownerName ?? 'المالك'}
  activityLabel={getActivity(setup.activityId)?.nameAr ?? 'نشاط عام'}
  
  auditLabel={auditLine ?? undefined}
  onWarehouseReceipt={printWarehouseReceipt}
  onPrevDocument={prevInvoice?()=>nav(`/sales/invoices/new?edit=${prevInvoice.id}`):undefined}
  onNextDocument={nextInvoice?()=>nav(`/sales/invoices/new?edit=${nextInvoice.id}`):undefined}
  
  headerFields={
   <>
    <Field label="نوع الطرف" icon={<Users size={11}/>}><QuickSelect className={inputCls} value={partyKind} disabled={!!editingInvoice} onChange={e=>selectPartyKind(e.target.value as 'customer'|'supplier'|'employee')} aria-label="نوع طرف الفاتورة"><option value="customer">عميل</option><option value="supplier">مورد — بيع له على حسابه</option><option value="employee">موظف — بيع له على حسابه</option></QuickSelect></Field>
    <Field label={partyKind==='customer'?'العميل':partyKind==='supplier'?'المورد':'الموظف'} icon={<CircleUser size={11}/>} extra={partyKind==='customer'?<FillFromPicker sources={fillSources}/>:undefined} badge={partyKind==='customer'&&selectedCustomer?.active===false?'حساب موقوف':undefined} badgeTone={selectedCustomer?.active===false?'warn':undefined}><div className="invoice-pos-party-field invoice-doc-infield"><button type="button" className="invoice-pos-edit-party" onClick={()=>{if(!hasLivePermission('party.customer.manage')||!hasLivePermission('party.customer.statement'))return;if(host&&selectedCustomer){openPartyEditorWindow('customer',selectedCustomer.id,host.windowId,undefined,'',true);return}setPartyEditorOpen(true)}} disabled={!(partyKind==='customer'&&selectedCustomer&&canCreateCustomer&&canViewCustomerBalance)} title="تعديل بيانات العميل"><Pencil size={8}/></button>{partyKind==='customer'&&canCreateCustomer&&<button type="button" className="invoice-pos-edit-party" title="إضافة عميل جديد دون مغادرة الفاتورة" aria-label="إضافة عميل جديد" onClick={()=>openNewCustomer()}><Plus size={10}/></button>}{editingInvoice&&partyKind!=='customer'?<input className={inputCls} aria-label={partyKind==='supplier'?'بحث المورد':'بحث الموظف'} value={selectedSaleParty?.nameAr??'طرف غير متاح'} readOnly title="طرف الفاتورة الأصلية لا يتغير عند التعديل"/>:<PartyQuickPicker parties={saleParties} value={customerId} onChange={selectCustomer} cashLabel={partyKind==='customer'?'عميل نقدي':'نقدي — بلا حساب'} label={partyKind==='customer'?'بحث العميل — F4':partyKind==='supplier'?'بحث المورد':'بحث الموظف'} partyInfo={partyKind==='customer'?customerPickerInfo:undefined} onCreate={partyKind==='customer'&&canCreateCustomer?openNewCustomer:undefined} onCreated={partyKind==='customer'?id=>selectCustomer(id,true):undefined} saleDetails={partyKind==='customer'} entityKind={partyKind} onConfirm={()=>window.dispatchEvent(new Event('shopsys:focus-item'))} autoFocus/>}<span className="invoice-doc-infield-chip">{selectedSaleParty?partyCode(partyKind==='customer'?'CUS':partyKind==='supplier'?'SUP':'EMP',selectedSaleParty.id):'CASH'}</span></div></Field>
    <Field label="التاريخ" icon={<CalendarDays size={11}/>}><input type="date" max={todayLocalIso()} disabled={!!editingInvoice} className={inputCls} value={invoiceDate} onChange={e=>setInvoiceDate(e.target.value)} aria-label="تاريخ الفاتورة — يمكن اختيار تاريخ سابق؛ لا يتغير عند تعديل فاتورة مرحلة"/></Field>
    {fullFields&&<Field label="الاستحقاق" icon={<CalendarClock size={11}/>}><input type="date" className={inputCls} value={dueDate} onChange={e=>setDueDate(e.target.value)} aria-label="تاريخ استحقاق الفاتورة"/></Field>}
    <Field label="المخزن" icon={<WarehouseIcon size={11}/>}><QuickSelect className={inputCls} value={warehouseId??''} onChange={e=>changeWarehouse(e.target.value?Number(e.target.value):null)}><option value="">كل المخازن — اختيار لكل سطر</option>{warehouses.map(w=><option key={w.id} value={w.id}>{w.nameAr}</option>)}</QuickSelect></Field>
    <Field label="النمط" icon={<Boxes size={11}/>}><QuickSelect className={inputCls} value={mode} onChange={e=>setMode(e.target.value as InvoiceEditorMode)} aria-label="نمط تحرير الفاتورة">{Object.entries(modeNames).filter(([key])=>key!=='profit'||canViewCost).map(([k,v])=><option key={k} value={k}>{v}</option>)}</QuickSelect></Field>
    <Field label="ملاحظات البنود" icon={<StickyNote size={11}/>} hint="عند التفعيل يظهر عمود ملاحظات بجانب كل بند (ملاحظة المنتج/الصنف في الصف)"><label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-600 dark:text-slate-300 cursor-pointer h-6 px-1"><input type="checkbox" checked={showLineNotes} onChange={e=>{const v=e.target.checked;setShowLineNotes(v);try{localStorage.setItem('shopsys-show-line-notes',v?'1':'0')}catch{/* ignore */}}} className="w-3.5 h-3.5 shrink-0 accent-brand-600"/><span>إظهار عمود الملاحظات</span></label></Field>
    {fullFields&&<Field label="المرجع" icon={<Link2 size={11}/>}><input className={inputCls} value={customerReference} onChange={e=>setCustomerReference(e.target.value)} placeholder="رقم أمر الشراء أو العقد" aria-label="المرجع الخارجي للفاتورة"/></Field>}
    {fullFields&&<Field label="المندوب" icon={<UserRound size={11}/>} hint="صاحب العمولة"><QuickSelect className={inputCls} aria-label="المندوب أو البائع صاحب العمولة" value={commissionEmployeeId} onChange={e=>setCommissionEmployeeId(Number(e.target.value))}><option value={0}>بلا موظف عمولة</option>{employees.filter(employee=>employee.active).map(employee=><option key={employee.id} value={employee.id}>{employee.nameAr}</option>)}</QuickSelect></Field>}
    {sourceQuotationId!=null&&(()=>{const quote=quotations.find(q=>q.id===sourceQuotationId);return <Field label="عرض السعر المُفوْتَر" icon={<FileSpreadsheet size={11}/>} hint="عرض واحد لفاتورة واحدة — يُربط بالفاتورة عند الترحيل"><div className="flex items-center gap-1" data-sale-source-quotation={sourceQuotationId}><span className="truncate font-bold text-orange-600">{quote?`${quote.quoteNumber} — ${quote.titleAr}`:`عرض #${sourceQuotationId}`}</span>{!editingInvoice&&<button type="button" aria-label="فك الربط بعرض السعر" title="فك الربط — تُرحَّل الفاتورة بلا عرض" className="text-rose-500 hover:text-rose-700 px-1" onClick={()=>setSourceQuotationId(null)}>✕</button>}</div></Field>})()}
    <Field label="مندوب البيع" icon={<UserRound size={11}/>} hint="مستقل عن موظف التحصيل والعمولة"><QuickSelect className={inputCls} aria-label="مندوب البيع" value={salesRepEmployeeId} disabled={!!editingInvoice} onChange={e=>setSalesRepEmployeeId(Number(e.target.value))}><option value={0}>غير محدد</option>{employees.filter(employee=>employee.active||employee.id===salesRepEmployeeId).map(employee=><option key={employee.id} value={employee.id}>{employee.nameAr}</option>)}</QuickSelect></Field>
   </>
  }
  /* نص الرصيد مختصر حتى لا يفيض من خانة المؤشر: «متزن» وحدها عند الصفر */
  partyMeta={showStrips?<div className="invoice-doc-partymeta">
   <span>الفئة: <b>{priceLists.find(list=>list.id===customerPriceListId(customerId))?.nameAr??'تجزئة (اللائحة الأساسية)'}</b></span>
   <span>خصم الفاتورة: <b dir="ltr">{invoiceDiscountPercent}%</b></span>
   <span>الحالة: <b>{!selectedCustomer?'بيع نقدي':selectedCustomer.active===false?'حساب موقوف':'حساب نشط'}</b></span>
   <button type="button" onClick={()=>{if(!selectedCustomer)return toast.show('اختر عميلاً مسجَّلاً أولاً','error');setPartyEditorOpen(true)}}>✎ تعديل الفئة والخصم</button>
   <span className="invoice-doc-noteline" title={selectedCustomer?`ملاحظة تُحفظ في سجل ملاحظات ${selectedCustomer.nameAr}`:'اختر عميلاً مسجَّلاً لحفظ الملاحظة في سجله'}>
    <button type="button" className="invoice-doc-notebtn" onClick={()=>{if(!selectedCustomer)return toast.show('اختر عميلاً مسجَّلاً لعرض سجل ملاحظاته','error');setNotesLogOpen(true)}} title="سجل كل ملاحظات العميل — تتبّع وتعديل وحذف">ملاحظات العميل{!!selectedCustomer&&partyNotesOf('customer',selectedCustomer.id).length>0?` (${partyNotesOf('customer',selectedCustomer.id).length})`:''}</button>
    <input value={partyNote} onChange={e=>setPartyNote(e.target.value)} placeholder={selectedCustomer&&partyNotesOf('customer',selectedCustomer.id).length?`آخر ملاحظة: ${partyNotesOf('customer',selectedCustomer.id)[0].text}`:(selectedCustomer?`اكتب ملاحظة عن ${selectedCustomer.nameAr} — تُحفظ في سجل ملاحظاته بتاريخها ورقم الفاتورة`:'اكتب ملاحظة — تُحفظ في سجل ملاحظات العميل عند اختيار عميل مسجَّل')} aria-label="ملاحظة تُحفظ في سجل ملاحظات العميل"/>
   </span>
   <span className="invoice-doc-stripsep" aria-hidden="true" />
   <label className="invoice-doc-stripcheck" data-invoice-tax-toggle title="تحديد ما إذا كانت الفاتورة خاضعة للضريبة أو بدون ضريبة"><input type="checkbox" checked={applyTax} onChange={e=>setApplyTax(e.target.checked)}/> خاضعة للضريبة {applyTax?`(${effectiveDocTaxPercent}%)`:'(بدون ضريبة)'}</label>
   <label className="invoice-doc-stripcheck" title="عند نفاد الرصيد: تحذير بدلاً من منع البيع"><input type="checkbox" checked={allowNegative} onChange={e=>setAllowNegative(e.target.checked)}/> بيع بمخزون سالب</label>
   {setup.modules.includes('contracting')&&<span className="invoice-doc-stripfield" data-invoice-project data-invoice-project-live title="اربط الفاتورة بمشروع من هنا — عميل المشروع يُعبأ تلقائياً إن لم تختر عميلاً · انقر مرتين لفتح بحث المشاريع الحي" onDoubleClick={()=>openEntityPickerWindow({entity:'project',parentId:host?.windowId??null,onPick:(id)=>{setProjectId(id);if(id>0&&!customerId){const prj=projects.find((p)=>p.id===id);if(prj?.clientId){setPartyKind('customer');selectCustomer(prj.clientId);toast.show(`عميل المشروع «${prj.clientName}» عُبّأ تلقائياً — يمكنك تغييره`)}}}})}>المشروع
    <QuickSelect aria-label="مشروع الفاتورة" data-invoice-project-select value={projectId} onChange={e=>{const id=Number(e.target.value);setProjectId(id);/* §94 تصحيح بطلب المالك: الفاتورة حرة والربط من داخلها — اختيار المشروع يعبّئ عميله تلقائياً */if(id>0&&!customerId){const prj=projects.find((p)=>p.id===id);if(prj?.clientId){setPartyKind('customer');selectCustomer(prj.clientId);toast.show(`عميل المشروع «${prj.clientName}» عُبّأ تلقائياً — يمكنك تغييره`)}}}}><option value={0}>بدون مشروع</option>{projects.filter(p=>p.status==='active').map(p=><option key={p.id} value={p.id}>{p.code?p.code+' — ':''}{p.nameAr}</option>)}</QuickSelect>
    {projectId>0&&(()=>{const prj=projects.find((p)=>p.id===projectId);return prj?<small className="text-[10px] text-slate-500 whitespace-nowrap">{prj.clientName?`${prj.clientName} · `:''}عقد {formatMinor(prj.contractValueMinor,cur,false)} {cur.symbol}</small>:null})()}
   </span>}
   {setup.modules.includes('contracting')&&projectId>0&&billingGuard&&<div className="basis-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 px-3 py-2 text-[11px] space-y-2" data-invoice-billing title="فوترة المشاريع — النموذج (أ): المستخلص هو الأصل المالي؛ التوثيق لا يفوتر عملاً مرتين">
    <div className="flex flex-wrap items-center gap-2">
     <b>طبيعة الفوترة:</b>
     <button type="button" data-billing-nature="documentation" onClick={()=>setProjectBilling('documentation')} className={`px-2 py-1 rounded-lg border font-bold ${projectBilling==='documentation'?'bg-brand-600 text-white border-brand-600':'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600'}`}>توثيق مقابل مستخلصات — ورقة ضريبية بلا فوترة جديدة</button>
     <button type="button" data-billing-nature="extra" onClick={()=>setProjectBilling('extra')} className={`px-2 py-1 rounded-lg border font-bold ${projectBilling==='extra'?'bg-brand-600 text-white border-brand-600':'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-600'}`}>فاتورة إضافية — أعمال خارج المستخلصات</button>
    </div>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-600 dark:text-slate-300" data-billing-guard>
     <span>عقد فعلي: <b>{formatMinor(billingGuard.effectiveContractNetMinor,cur,false)}</b></span>
     <span>مستخلَص: <b>{formatMinor(billingGuard.extractedNetMinor,cur,false)}</b></span>
     <span>متاح توثيق: <b>{formatMinor(billingGuard.availableToDocumentGrossMinor,cur,false)}</b></span>
     <span>متاح إضافية: <b>{formatMinor(billingGuard.extraRoomNetMinor,cur,false)}</b></span>
    </div>
    {projectBilling==='documentation'&&(()=>{
     const projectRows=projectExtracts.filter(e=>e.projectId===projectId)
     const remainingByExtract=remainingDocumentableByExtract(
      projectRows,
      sales.filter(inv=>inv.projectId===projectId),
      saleReturns.filter(r=>sales.some(inv=>inv.id===r.saleId&&inv.projectId===projectId)),
     )
     const rows=projectRows.slice().sort((a,b)=>a.id-b.id).map(e=>({e,remaining:remainingByExtract.get(e.id)??0}))
     const chosen=rows.filter(r=>r.remaining>0&&docExtractIds.includes(r.e.id))
     return <div className="space-y-1" data-billing-extracts>
      {rows.length===0?<span className="text-amber-600 font-bold">لا مستخلصات على هذا المشروع بعد — التوثيق يكون مقابل مستخلص مرحّل</span>:rows.map(r=>(
       <label key={r.e.id} className="flex flex-wrap items-center gap-2">
        <input type="checkbox" disabled={r.remaining<=0} checked={docExtractIds.includes(r.e.id)} onChange={ev=>setDocExtractIds(prev=>ev.target.checked?[...prev,r.e.id]:prev.filter(id=>id!==r.e.id))} className="accent-brand-600"/>
        <span>{r.e.extractNumber}{r.e.description?` — ${r.e.description}`:''}</span>
        <b>{r.remaining>0?`متبقٍ للتوثيق ${formatMinor(r.remaining,cur,false)}`:'موثَّق بالكامل ✓'}</b>
       </label>))}
      {chosen.length>0&&<button type="button" data-billing-autofill className="px-2 py-1 rounded-lg bg-brand-600 text-white font-bold" onClick={()=>{setLines(chosen.map(r=>{const nameAr=`توثيق ${r.e.extractNumber}${r.e.description?` — ${r.e.description}`:''}`;const rateDenom=r.e.totals.grossMinor+r.e.totals.vatMinor;const unitPriceMinor=rateDenom>0?Math.round(r.remaining*r.e.totals.grossMinor/rateDenom):r.remaining;/* الصافي بنسبة ضريبة المستخلص نفسه لا بنسبة اليوم */const match=items.find(item=>item.nameAr.trim()===nameAr.trim());return {key:crypto.randomUUID(),itemId:match?.id??ensureServiceItemForFreeLine({nameAr,unitAr:'مقطوعية',priceMinor:unitPriceMinor}),nameAr,qty:1,unitPriceMinor,unitCostMinor:match?.costMinor??0,discountPercent:0,soldByWeight:match?.soldByWeight??false,warehouseId,warehouseSource:'default' as const}}));toast.show('عُبِّئت سطور التوثيق من المستخلصات المحددة — راجع الإجمالي قبل الترحيل')}}>ملء سطر لكل مستخلص بالمتبقي له</button>}
     </div>
    })()}
   </div>}
   {editingInvoice&&<span className="invoice-doc-stripfield is-warn">سبب التعديل<input value={editReason} onChange={e=>setEditReason(e.target.value)} placeholder="إلزامي — يُحفظ في سجل التدقيق" aria-label="سبب تعديل المستند"/></span>}
  </div>:undefined}
  partyProfile={<>
   {partyNeedsReview&&<div className="invoice-doc-cardwarn" role="alert">نوع الطرف في المسودة القديمة غير محفوظ — اختر الطرف مجدداً قبل الترحيل.</div>}
   {partyKind!=='customer'&&selectedSaleParty?<><div className="invoice-doc-cardhead"><b><CircleUser size={11}/> {partyKind==='supplier'?'المورد':'الموظف'}</b><span className="invoice-party-state">على حسابه</span></div><div className="invoice-doc-metric"><span>الطرف</span><b>{selectedSaleParty.nameAr}</b></div></>:<>
   <div className="invoice-doc-cardhead"><b><CircleUser size={11}/> رصيد {selectedCustomer?'العميل':'البيع النقدي'}</b><span className={`invoice-party-state ${!selectedCustomer?'is-cash':selectedCustomer.active===false?'is-off':''}`} title={!selectedCustomer?'بيع نقدي بلا حساب آجل':selectedCustomer.active===false?'الحساب موقوف — لا يُسمح بالبيع الآجل':'الحساب نشط'}><i/>{!selectedCustomer?'نقدي':selectedCustomer.active===false?'موقوف':'نشط'}</span></div>
   {selectedCustomer&&<div className="invoice-doc-metric"><span>هاتف العميل</span><b dir="ltr">{selectedCustomer.phone||'—'}</b></div>}
   {canViewCustomerBalance?<>   <div className="invoice-doc-metric"><span>الحد الائتماني</span><b>{selectedCustomer?.creditLimitMinor?`${formatMinor(selectedCustomer.creditLimitMinor,cur,false)} ${cur.symbol}`:'غير محدد'}</b></div>
   <div className="invoice-doc-metric"><span>الرصيد السابق</span><b dir="ltr" className={`is-${partyBalanceTone(selectedCustomerBalance)}`} title={partyBalanceText(selectedCustomerBalance,!!selectedCustomer,cur)}>{selectedCustomer?`${formatMinor(Math.abs(selectedCustomerBalance),cur,false)} ${cur.symbol}`:'نقدي'}</b></div>
   <div className="invoice-doc-cardfoot"><span>الرصيد بعد الترحيل</span><b dir="ltr" className={`is-${partyBalanceTone(projectedCustomerBalance)}`} title="رصيد العميل بعد ترحيل هذه الفاتورة وخصم المحصَّل منها">{selectedCustomer?`${formatMinor(Math.abs(projectedCustomerBalance),cur,false)} ${cur.symbol}`:'نقدي'}</b></div>
   </>:<div className="invoice-doc-metric">بيانات الرصيد محجوبة حسب الصلاحية</div>}
   {selectedCustomer?.active===false&&<div className="invoice-doc-cardwarn">موقوف — البيع الآجل ممنوع</div>}
   </>}
  </>}
  itemProfile={showStrips?<>
   <span className="invoice-doc-strip-k">الصنف المحدد</span><span className="invoice-doc-strip-v">{focusedItem?focusedItem.nameAr:'—'}</span>
   <span className="invoice-doc-stripsep" aria-hidden="true" />
   <span className="invoice-doc-strip-k">المتاح</span><span className="invoice-doc-strip-v" dir="ltr">{focusedItem?`${focusedItem.stockQty??0} ${focusedItem.baseUnit??''}`:'—'}</span>
   {canViewCost&&<><span className="invoice-doc-stripsep" aria-hidden="true" /><span className="invoice-doc-strip-k">تكلفة الشراء</span><span className="invoice-doc-strip-v" dir="ltr">{focusedItem?formatMinor(focusedItem.costMinor,cur,false):'—'}</span></>}
   <span className="invoice-doc-stripsep" aria-hidden="true" />
   <span className="invoice-doc-strip-k">سعر البيع</span><span className="invoice-doc-strip-v is-ok" dir="ltr">{focusedItem?formatMinor(getEffectivePrice(focusedItem.id,customerPriceListId(customerId)),cur,false):'—'}</span>
   <span className="invoice-doc-stripspacer" />
   <span className="invoice-doc-strip-k">العملة واللائحة</span><span className="invoice-doc-strip-v">{cur.code} · {priceLists.find(list=>list.id===customerPriceListId(customerId))?.nameAr??'اللائحة الأساسية'}</span>
  </>:undefined}
  onBack={() => unsaved.requestClose(() => finishDocument())}
  onNavigate={goTo}
  onPartySearch={() => window.dispatchEvent(new Event('shopsys:open-party'))}
  onItemSearch={() => window.dispatchEvent(new Event('shopsys:open-item'))}
  onSaveDraft={saveDraft}
  draftCount={advancedInvoiceDrafts.filter(d=>d.kind==='sale').length} onRestoreDraft={restoreDraft}
  onPrint={() => setPrintOpen(true)}
  onExportPdf={exportPdf}
  onWhatsappPdf={whatsappPdf}
  onOpenPrintSettings={()=>setPrintSettingsOpen(true)} onQuickPrint={()=>printDraft((useDataStore.getState().userPrefs[String(currentUserId??'owner')]?.preferredPrintTemplate)??(printSwitches.cashierPrint?'thermal':'a4'))}
  reviewSlot={<><button type="button" className={`invoice-doc-review${allPrePostIssues.some(i=>i.level==='blocking')?' is-blocking':allPrePostIssues.length?' is-warning':''}`} onClick={()=>setChecksOpen(v=>!v)} title="مراجعة الفاتورة قبل الترحيل: مخزون · تكلفة · تحصيل" data-prepost-open>✓ مراجعة قبل الترحيل {allPrePostIssues.length>0&&<span className="invoice-doc-count">{allPrePostIssues.length}</span>}</button><PrePostChecks issues={allPrePostIssues} open={checksOpen} onClose={()=>setChecksOpen(false)}/></>}
  onPost={save}
  posting={isPosting}
  documentNumber={editingInvoice?editingInvoice.invoiceNumber:undefined}
>
  <section className="invoice-shell invoice-reference-shell overflow-visible rounded-b-2xl border-x border-b border-slate-300 bg-white shadow-lg dark:border-slate-700 dark:bg-card-dark">
  {editingInvoice&&einvoiceActive&&<div className="mx-3 my-3 rounded-xl border border-rose-300 bg-rose-50 p-3 text-[12px] leading-relaxed text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300" data-einvoice-edit-lock><b>🔒 تعديل مغلق — الفاتورة الضريبية الإلكترونية مفعلة</b><br/>{editPolicy.reasonAr}<div className="mt-2 flex flex-wrap gap-2"><button type="button" className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-700" onClick={()=>goTo('/sales/returns')}>إشعار دائن — مرتجع مبيعات</button><button type="button" className="rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-700" onClick={()=>goTo('/pos')}>إشعار مدين — فاتورة إضافية</button></div></div>}
  
  <SheetPanel open={newItemSheet} onClose={()=>setNewItemSheet(false)} title="صنف جديد" subtitle="إضافة سريعة واختيار في الفاتورة — يبدأ المخزون من صفر"
   footer={<><Btn variant="ghost" onClick={()=>setNewItemSheet(false)}>إلغاء</Btn><span className="flex-1"/><Btn onClick={saveNewItem}>حفظ واختيار الصنف</Btn></>}>
   <div className="space-y-2" data-new-item-sheet>
    <Field label="اسم الصنف *"><input className={inputCls} value={newItem.nameAr} onChange={e=>setNewItem({...newItem,nameAr:e.target.value})} aria-label="اسم الصنف الجديد"/></Field>
    <Field label="الباركود"><input className={inputCls} value={newItem.barcode} onChange={e=>setNewItem({...newItem,barcode:e.target.value})} aria-label="باركود الصنف الجديد" dir="ltr"/></Field>
    <Field label={`سعر البيع (${cur.symbol})`}><input className={inputCls} value={newItem.price} onChange={e=>setNewItem({...newItem,price:e.target.value})} aria-label="سعر الصنف الجديد" inputMode="decimal" dir="ltr"/></Field>
    <Field label="الوحدة *"><input className={inputCls} value={newItem.unit} onChange={e=>setNewItem({...newItem,unit:e.target.value})} aria-label="وحدة الصنف الجديد"/></Field>
    <Field label="التصنيف"><QuickSelect className={inputCls} aria-label="تصنيف الصنف الجديد" value={newItem.categoryId} onChange={e=>setNewItem({...newItem,categoryId:Number(e.target.value)})}><option value={0}>بدون تصنيف</option>{categories.map(c=><option key={c.id} value={c.id}>{c.nameAr}</option>)}</QuickSelect></Field>
    <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={newItem.isService} onChange={e=>setNewItem({...newItem,isService:e.target.checked})}/> خدمة بلا مخزون</label>
    <p className="text-xs text-slate-500">الرصيد الافتتاحي صفر. أضف المخزون لاحقاً من المشتريات أو الأرصدة الافتتاحية.</p>
   </div>
  </SheetPanel>
  <SheetPanel open={newPartySheet} onClose={()=>setNewPartySheet(false)} title="عميل جديد" subtitle="يُضاف ويُختار في الفاتورة فوراً — الفاتورة تبقى ظاهرة خلف الدرج"
   footer={<><Btn variant="ghost" onClick={()=>setNewPartySheet(false)}>إلغاء (Esc)</Btn><span className="flex-1"/><Btn onClick={saveNewParty}>حفظ واختيار</Btn></>}>
   <div className="space-y-2" data-new-party-sheet>
    <Field label="اسم العميل *"><input className={inputCls} value={newParty.nameAr} onChange={e=>setNewParty({...newParty,nameAr:e.target.value})} aria-label="اسم العميل الجديد" placeholder="مثال: شركة الأمل للتجارة"/></Field>
    <Field label="الهاتف"><input className={inputCls} value={newParty.phone} onChange={e=>setNewParty({...newParty,phone:e.target.value})} placeholder="01xxxxxxxxx"/></Field>
    <Field label={`حد الائتمان (${cur.symbol})`} hint="صفر = بلا حد ائتمان محدد"><input className={inputCls} inputMode="decimal" value={newParty.creditLimit} onChange={e=>setNewParty({...newParty,creditLimit:e.target.value})}/></Field>
    <Field label="ملاحظات"><input className={inputCls} value={newParty.notes} onChange={e=>setNewParty({...newParty,notes:e.target.value})}/></Field>
   </div>
  </SheetPanel>
  <PartyQuickEditModal open={partyEditorOpen&&canCreateCustomer&&canViewCustomerBalance} target={selectedCustomer ? { kind: 'customer', party: selectedCustomer } : null} currencyDecimals={cur.decimals} currencySymbol={cur.symbol} onClose={() => setPartyEditorOpen(false)} />

  <div className="invoice-body-grid">
   <div className="invoice-lines-column">
  <InvoiceLinesTable
   entry={<ItemQuickPicker items={items.filter(item => item.isActive !== false && (categoryFilter===0||item.categoryId===categoryFilter))} onPick={addItem} onCreate={canCreateItem?openNewItem:undefined} saleDetails saleCategoryId={categoryFilter} onEdit={canViewCost&&canCreateItem?id => openItemEditorWindow(id, host?.windowId ?? null):undefined} onMovement={canViewCost?id => openItemLedgerWindow(id, host?.windowId ?? null):undefined} itemMeta={item => ({ category: categories.find(cat => cat.id === item.categoryId)?.nameAr ?? '—', unit: item.baseUnit ?? '', stock: item.isService ? 'خدمة' : String(item.stockQty ?? 0), low: !item.isService && (item.stockQty ?? 0) <= 0, price: formatMinor(item.priceMinor ?? 0, cur, false), cost: canViewCost&&item.costMinor!=null?formatMinor(item.costMinor, cur, false):undefined })} categories={categories} onPrices={canViewCost?id => openItemPricesWindow(id, host?.windowId ?? null):undefined} amountLabel={item => `متاح ${item.stockQty ?? 0} · ${formatMinor(item.priceMinor ?? 0, cur, false)}`} placeholder="امسح الباركود أو اكتب اسم الصنف / الكود السريع" />}
   entryFilter={<QuickSelect className={inputCls} aria-label="تصفية الأصناف بالتصنيف" value={categoryFilter} onChange={e=>setCategoryFilter(Number(e.target.value))}><option value={0}>كل الأصناف</option>{categories.map(category=><option key={category.id} value={category.id}>{category.nameAr}</option>)}</QuickSelect>}
   kind="sale"
   saleRoundingVersion={editingInvoice ? editingInvoice.roundingVersion : 2}
   mode={mode}
   showNotes={showLineNotes}
   lines={lines.map(line => ({ ...line, warehouseId: line.warehouseId ?? null }))}
   items={items}
   warehouses={warehouses}
   warehouseId={warehouseId}
   currencyCode={cur.code}
   currencyDecimals={cur.decimals}
   currencySymbol={cur.symbol}
   canViewCost={canViewCost}
   taxEnabled={taxPolicy.effectivePercent > 0}
   warnings={new Map(stockWarnings.map(w => [w.lineId, { message: w.message, severity: w.severity }]))}
   belowCostKeys={new Set(belowCostLines.map(line => line.key))}
   onPick={addItem}
   onActiveItem={setActiveItemId}
   onPatch={(key, patchValue) => patch(key, patchValue as Partial<DraftLine>)}
   onRemove={key => setLines(lines.filter(line => line.key !== key))}
   onMoveLine={(key, direction) => setLines(previous => { const at = previous.findIndex(line => line.key === key); const to = at + direction; if (at < 0 || to < 0 || to >= previous.length) return previous; const next = [...previous]; const [row] = next.splice(at, 1); next.splice(to, 0, row); return next })}
   onDuplicate={key => setLines(previous => { const source = previous.find(line => line.key === key); if (!source) return previous; const copy = { ...source, key: crypto.randomUUID() }; const at = previous.findIndex(line => line.key === key); return [...previous.slice(0, at + 1), copy, ...previous.slice(at + 1)] })}
   documentTaxPercent={editingInvoice?.taxPercent ?? taxPolicy.effectivePercent}
   onReplaceLine={replaceLineItem}
   onCreateItem={canCreateItem?(name,key)=>openNewItem(name,key):undefined}
   onEdit={canViewCost&&canCreateItem?id => openItemEditorWindow(id, host?.windowId ?? null):undefined}
   onMovement={canViewCost?id => openItemLedgerWindow(id, host?.windowId ?? null):undefined}
   onPrices={canViewCost?id => openItemPricesWindow(id, host?.windowId ?? null):undefined}
   amountLabel={item => `متاح ${item.stockQty ?? 0} · قطاعي ${formatMinor(item.priceMinor ?? 0, cur, false)}`}
   placeholder="اكتب اسم الصنف أو الكود؛ ثم اختر بالسهم + Enter أو مرتين"
   showPicker={false}
  />
  </div>
  <Modal open={notesLogOpen&&!!selectedCustomer} onClose={() => setNotesLogOpen(false)} title={`سجل ملاحظات ${selectedCustomer?.nameAr??'العميل'}`}>
   {selectedCustomer&&<PartyNotesLog kind="customer" partyId={selectedCustomer.id} partyName={selectedCustomer.nameAr} />}
  </Modal>
  <Modal open={chargesOpen} onClose={() => setChargesOpen(false)} title="مصروفات يتحملها العميل">
   <div className="space-y-3"><DocSectionHead step="١" title="بنود يتحملها العميل" hint="شحن · توصيل · تركيب — تُضاف لإجمالي الفاتورة ولا تُثبت في الدفتر حتى تعتمدها" />{customerCharges.map((charge,index) => <div key={index} className="grid md:grid-cols-[1fr_10rem_auto] gap-2 items-end rounded-xl border p-2"><Field label="البيان"><input className={inputCls} value={charge.nameAr} onChange={e => setCustomerCharges(customerCharges.map((row,i) => i === index ? { ...row, nameAr: e.target.value } : row))}/></Field><Field label="القيمة"><DecimalInput className={inputCls} min="0" value={charge.amountMinor ? charge.amountMinor / 10 ** cur.decimals : ''} onValueChange={value => setCustomerCharges(customerCharges.map((row,i) => i === index ? { ...row, amountMinor: Math.max(0, toMinor(value || '0', cur.decimals)) } : row))}/></Field><div className="flex items-center gap-2 pb-2"><label className="text-xs"><input type="checkbox" checked={charge.taxable} onChange={e => setCustomerCharges(customerCharges.map((row,i) => i === index ? { ...row, taxable: e.target.checked } : row))}/> ضريبة</label><button type="button" className="doc-row-delete" aria-label="حذف المصروف" title="حذف هذا المصروف" onClick={() => { setCustomerCharges(customerCharges.filter((_,i) => i !== index)); toast.show('حُذف المصروف') }}><Trash2 size={15}/></button></div></div>)}<Btn variant="ghost" onClick={() => setCustomerCharges([...customerCharges, { kind: 'shipping', nameAr: 'شحن', amountMinor: 0, taxable: false }])}><Plus size={15}/> إضافة مصروف</Btn><div className="flex justify-end"><Btn onClick={() => setChargesOpen(false)}>تم</Btn></div></div>
  </Modal>
    <Modal open={internalExpensesOpen} onClose={() => setInternalExpensesOpen(false)} title="المصروفات الداخلية والعمولات" extraWide>
   <div className="space-y-4" dir="rtl" data-internal-expenses-modal>
    {/* تابات فاصلة (بلاغ المالك: النافذة كانت مربكة — كل نوع في تابه الخاص) */}
    <div className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="tablist" aria-label="أقسام المصروفات والعمولات">
      <button type="button" role="tab" aria-selected={expenseTab==='expenses'} data-expense-tab="expenses"
        className={`flex-1 rounded-lg px-3 py-2 text-[13px] font-bold transition ${expenseTab==='expenses'?'bg-white shadow-sm text-teal-700 dark:bg-slate-900 dark:text-teal-300':'text-slate-500 hover:text-slate-700 dark:text-slate-400'}`}
        onClick={()=>setExpenseTab('expenses')}>🧾 مصروفات داخلية {expenses.length?`(${expenses.length})`:''}</button>
      <button type="button" role="tab" aria-selected={expenseTab==='commissions'} data-expense-tab="commissions"
        className={`flex-1 rounded-lg px-3 py-2 text-[13px] font-bold transition ${expenseTab==='commissions'?'bg-white shadow-sm text-violet-700 dark:bg-slate-900 dark:text-violet-300':'text-slate-500 hover:text-slate-700 dark:text-slate-400'}`}
        onClick={()=>setExpenseTab('commissions')}>💼 عمولات البيع {(additionalCommissions.length+(commissionEmployeeId?1:0))?`(${additionalCommissions.length+(commissionEmployeeId?1:0)})`:''}</button>
    </div>

    {expenseTab==='expenses'&&<section className="space-y-2" data-expenses-section>
      <div className="flex flex-wrap justify-between gap-2">
        <DocSectionHead step="١" title="مصروفات داخلية على الفاتورة" hint="تكاليف تتحملها المنشأة وتخصم من ربح الفاتورة — لا تُحمَّل على العميل"/>
        <Btn variant="ghost" onClick={addExpense}><Plus size={15}/> إضافة مصروف</Btn>
      </div>
      {expenses.length===0&&<div className="rounded-xl border border-dashed p-6 text-center text-sm text-slate-400">لا مصروفات — أضف واحداً بالزر أعلاه (شحن · نقل · عمولة بنك …)</div>}
      {expenses.map((e,i)=>(
       <div key={e.id} className="rounded-xl border p-3 space-y-2" data-expense-card={e.id}>
        <div className="grid md:grid-cols-[1fr_9rem_16rem_auto] gap-2 items-end">
         <Field label={`البيان ${i+1}`}><QuickSelect className={inputCls} aria-label="بيان المصروف" value={e.label} onChange={x=>{const selected=expenseTemplates.find(row=>row.isActive&&row.nameAr===x.target.value);setExpenses(expenses.map((v,j)=>j===i?{...v,label:x.target.value,...(selected?{accountCode:selected.accountCode,settlement:selected.settlement,taxTreatment:selected.taxTreatment,taxPercent:selected.taxPercent,affectsProfit:selected.affectsProfit,landedCostAllocation:selected.landedCostAllocation}:{})}:v))}}>
          <option value={e.label}>{e.label}</option>{expenseTemplates.filter(row=>row.isActive&&row.nameAr!==e.label).map(row=><option key={row.id} value={row.nameAr}>{row.nameAr}</option>)}<option>مصروف آخر</option></QuickSelect></Field>
         <Field label="القيمة"><DecimalInput className={inputCls} min="0" value={e.amountMinor?e.amountMinor/10**cur.decimals:''} onValueChange={value=>setExpenses(expenses.map((v,j)=>j===i?{...v,amountMinor:Math.max(0,toMinor(value||'0',cur.decimals))}:v))}/></Field>
         <Field label="السداد">
          <div className="flex gap-1">
           <QuickSelect className={inputCls} aria-label="طريقة سداد المصروف" value={e.settlement} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,settlement:x.target.value as InternalExpense['settlement']}:v))}>
            <option value="payable_later">مستحق لاحقاً</option><option value="paid_now">مدفوع الآن</option></QuickSelect>
           {e.settlement==='paid_now'&&<QuickSelect aria-label="مصدر سداد المصروف" className={inputCls} value={e.custodyFileId!=null?`custody:${e.custodyFileId}`:(e.treasury??'1101')} onChange={x=>{const value=x.target.value;setExpenses(expenses.map((v,j)=>j===i?{...v,...(value.startsWith('custody:')?{custodyFileId:Number(value.slice(8)),treasury:undefined}:{custodyFileId:null,treasury:value})}:v))}}>
            <option value={e.treasury??'1101'}>الخزينة</option>{treasuries.map(treasury=><option key={treasury.code} value={treasury.code}>{treasury.nameAr}</option>)}{custodyFiles.filter(file=>file.status==='open').map(file=><option key={`custody:${file.id}`} value={`custody:${file.id}`}>عهدة {file.fileNumber}</option>)}</QuickSelect>}
          </div>
         </Field>
         <div className="flex items-center gap-1 pb-1">
          <button type="button" onClick={()=>setExpandedExpenseId(expandedExpenseId===e.id?null:e.id)} aria-expanded={expandedExpenseId===e.id} data-expense-details={e.id}
            title="حقول متقدمة: الضريبة والحساب ومركز التكلفة والتوزيع"
            className={`rounded-lg border px-2 py-1.5 text-[11px] font-bold transition ${expandedExpenseId===e.id?'border-teal-400 bg-teal-500/10 text-teal-700 dark:text-teal-300':'border-slate-200 text-slate-500 dark:border-slate-700 dark:text-slate-400'}`}>
            تفاصيل {expandedExpenseId===e.id?'▴':'▾'}
          </button>
          <button type="button" className="doc-row-delete" aria-label="حذف المصروف" title="حذف هذا المصروف" onClick={()=>{setExpenses(expenses.filter((_,j)=>j!==i));toast.show('حُذف المصروف')}}><Trash2 size={15}/></button>
         </div>
        </div>
        {expandedExpenseId===e.id&&<div className="grid gap-2 rounded-lg bg-slate-50 p-2 md:grid-cols-3 dark:bg-slate-800/40" data-expense-advanced={e.id}>
         <Field label="المعالجة الضريبية"><QuickSelect className={inputCls} value={e.taxTreatment} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,taxTreatment:x.target.value as InternalExpense['taxTreatment'],taxPercent:x.target.value==='exempt'?0:(v.taxPercent||taxPolicy.effectivePercent)}:v))}>
          <option value="exempt">غير خاضع</option><option value="exclusive">ضريبة مضافة</option><option value="inclusive">شامل الضريبة</option></QuickSelect></Field>
         <Field label="نسبة الضريبة"><DecimalInput className={inputCls} min="0" max="100" value={e.taxTreatment==='exempt'?0:e.taxPercent} disabled={e.taxTreatment==='exempt'} onValueChange={value=>setExpenses(expenses.map((v,j)=>j===i?{...v,taxPercent:Math.min(100,Math.max(0,Number(value)||0))}:v))}/></Field>
         <Field label="حساب المصروف (5xxx)"><input className={inputCls} value={e.accountCode} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,accountCode:x.target.value}:v))} placeholder="مثال: 5108"/></Field>
         <Field label="مركز التكلفة العام"><QuickSelect className={inputCls} value={e.costCenterId??''} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,costCenterId:x.target.value?Number(x.target.value):null}:v))}>
          <option value="">بدون مركز عام</option>{costCenters.filter(center=>center.isActive).map(center=><option key={center.id} value={center.id}>{center.code} — {center.nameAr}</option>)}</QuickSelect></Field>
         <Field label="المركبة/النقلة (اختياري)"><QuickSelect className={inputCls} value={e.vehicleId??''} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,vehicleId:x.target.value?Number(x.target.value):null}:v))}>
          <option value="">بدون مركبة</option>{vehicles.map(vehicle=><option key={vehicle.id} value={vehicle.id}>{vehicle.plateNumber} — {vehicle.vehicleType}</option>)}</QuickSelect></Field>
         <Field label="مشروع المقاولات (اختياري)"><QuickSelect className={inputCls} value={e.projectId??''} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,projectId:x.target.value?Number(x.target.value):null}:v))}>
          <option value="">بدون مشروع</option>{projects.map(project=><option key={project.id} value={project.id}>{project.code} — {project.nameAr}</option>)}</QuickSelect></Field>
         <Field label="توزيع التحميل على البنود"><QuickSelect className={inputCls} value={e.landedCostAllocation} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,landedCostAllocation:x.target.value as InternalExpense['landedCostAllocation']}:v))}>
          <option value="none">لا يحمّل على البنود</option><option value="value">بالقيمة</option><option value="quantity">بالكمية</option><option value="weight">بالوزن</option><option value="volume">بالحجم</option><option value="equal">بالتساوي</option></QuickSelect></Field>
         <Field label={e.settlement==='paid_now'?'':'حساب الاستحقاق'}>{e.settlement==='paid_now'?<label className="flex items-center gap-1 pt-2 text-xs"><input type="checkbox" checked={e.affectsProfit} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,affectsProfit:x.target.checked}:v))}/> يؤثر على الربحية</label>:<QuickSelect className={inputCls} value={e.payableAccountCode??'2117'} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,payableAccountCode:x.target.value}:v))}><option value="2117">مصاريف مستحقة (2117)</option></QuickSelect>}</Field>
         {e.settlement==='payable_later'&&<Field label="الجهة المستحقة (ليست المورد)"><input className={inputCls} value={e.beneficiaryName??''} onChange={x=>setExpenses(expenses.map((v,j)=>j===i?{...v,beneficiaryName:x.target.value}:v))} placeholder="شركة النقل أو مالك السيارة"/></Field>}
        </div>}
       </div>))}
      <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-[12px] dark:bg-slate-800/40">
       <span>إجمالي المصروفات: <b>{formatMinor(expenses.reduce((sum,e)=>sum+e.amountMinor,0),cur,false)}</b> {cur.symbol} · المؤثر على الربحية: <b>{formatMinor(expenses.filter(e=>e.affectsProfit).reduce((sum,e)=>sum+e.amountMinor,0),cur,false)}</b> {cur.symbol}</span>
      </div>
    </section>}

    {expenseTab==='commissions'&&<section className="space-y-2" data-commissions-section>
      <div className="flex justify-between items-center"><DocSectionHead step="٢" title="عمولات البيع" hint="مصروف على المنشأة (5117) والتزام للموظف (2116) — لا يُحمَّل على العميل"/><Btn variant="ghost" onClick={()=>setAdditionalCommissions([...additionalCommissions,{id:crypto.randomUUID(),employeeId:0,basis:'fixed',value:''}])}><Plus size={14}/> إضافة عمولة</Btn></div>
      <div className="grid gap-2 md:grid-cols-3"><Field label="مندوب/موظف العمولة"><PartyQuickPicker parties={employees.filter(e=>e.active)} value={commissionEmployeeId} onChange={setCommissionEmployeeId} cashLabel="بدون عمولة" label="بحث موظف العمولة" entityKind="employee" showCash/></Field><Field label="أساس العمولة"><QuickSelect className={inputCls} value={commissionBasis} onChange={e=>setCommissionBasis(e.target.value as InvoiceCommissionBasis)} disabled={!commissionEmployeeId}><option value="fixed">مبلغ ثابت</option><option value="gross">% من إجمالي البنود</option><option value="net">% من الصافي</option><option value="profit">% من الربح</option></QuickSelect></Field><Field label={commissionBasis==='fixed'?'قيمة العمولة':`النسبة — المستحق ${formatMinor(commissionMinor,cur,false)}`}><input className={inputCls} value={commissionAmount} onChange={e=>setCommissionAmount(e.target.value)} disabled={!commissionEmployeeId}/></Field></div>
      {additionalCommissions.map((c,index)=>(<div key={c.id} className="grid gap-2 rounded-xl border p-2 md:grid-cols-4"><PartyQuickPicker parties={employees.filter(e=>e.active)} value={c.employeeId} onChange={id=>setAdditionalCommissions(additionalCommissions.map((row,i)=>i===index?{...row,employeeId:id}:row))} cashLabel="اختر الموظف" label="بحث الموظف" showCash={false}/><QuickSelect className={inputCls} aria-label="أساس العمولة الإضافية" value={c.basis} onChange={e=>setAdditionalCommissions(additionalCommissions.map((row,i)=>i===index?{...row,basis:e.target.value as InvoiceCommissionBasis}:row))}><option value="fixed">مبلغ ثابت</option><option value="gross">% الإجمالي</option><option value="net">% الصافي</option><option value="profit">% الربح</option></QuickSelect><input className={inputCls} aria-label="قيمة العمولة الإضافية" value={c.value} onChange={e=>setAdditionalCommissions(additionalCommissions.map((row,i)=>i===index?{...row,value:e.target.value}:row))} placeholder="القيمة/النسبة"/><button type="button" className="doc-row-delete" aria-label="حذف العمولة" title="حذف هذه العمولة" onClick={()=>{setAdditionalCommissions(additionalCommissions.filter((_,i)=>i!==index));toast.show('حُذفت العمولة')}}><Trash2 size={15}/></button></div>))}
    </section>}

    <div className="flex items-center justify-between border-t pt-2 dark:border-slate-800">
     <span className="text-[11px] text-slate-400">فحوص المصروفات والعمولات تظهر في زر «المراجعة» قبل الترحيل مباشرة.</span>
     <Btn onClick={()=>setInternalExpensesOpen(false)}>تم</Btn>
    </div>
   </div>
</Modal>
    {/* إعدادات الطباعة السريعة من الفاتورة (طلب المالك): نافذة منبثقة + «المزيد» لقسم الطباعة */}
    <PrintSettingsPopup open={printSettingsOpen} onClose={()=>setPrintSettingsOpen(false)} wide={!printSwitches.cashierPrint}/>
    {/* نافذة أسعار الصرف — مفلترة تلقائياً على العملة المختارة في الفاتورة (طلب المالك) */}
    {/* §93: نافذة التحصيل الأجنبي — زر واحد ثم كل الحقول جمعاً */}
    <FxCollectModal
      open={fxCollectOpen} onClose={()=>setFxCollectOpen(false)} verb="التحصيل"
      bookCurrency={cur} leg={{code:fxCode,amount:fxAmount,rate:fxRate}} rates={fxRates} active={fxOn}
      onApply={(leg)=>{setFxCode(leg.code);setFxAmount(leg.amount);setFxRate(leg.rate);setFxOn(true);paidTouched.current=true;editPaidAuto.current=false;setPaid('')}}
      onClear={()=>{setFxOn(false);setFxAmount('');setFxRate('')}}
    />
  <section className="invoice-totals-footer">
   {/* ① الشروط والملاحظات — لوحة مستند لا بطاقة ملوّنة */}
   <div className="invoice-doc-panel" data-invoice-notes>
    <div className="invoice-doc-panel-head"><span className="invoice-doc-panel-icon"><ScrollText size={11}/></span><b>الملاحظات وشروط التعامل</b><small>تُطبع في نسخة العميل</small></div>
    <div className="invoice-doc-panel-body">
     <div className="invoice-doc-quick" data-invoice-terms>{SALE_TERMS.map(term=><button key={term} type="button" title="إضافة الشرط إلى مربع الشروط" onClick={()=>setNotes(notes.trim()?`${notes.trim()}\n${term}`:term)}>+ {term}</button>)}</div>
     <textarea className={`${inputCls} invoice-doc-termsbox`} value={notes} onChange={e=>setNotes(e.target.value)} aria-label="ملاحظات وشروط المستند" placeholder="اختر شرطاً من الأزرار أعلاه أو اكتب شروطك هنا — تظهر في نسخة العميل"/>
     {/* أزرار المصاريف أسفل مربع الشروط، ويزيد ظهورها بنمط الفاتورة */}
     {/* طلب المالك: المصروفات في صف والعمولات والقوالب في صف فوق بعضهما — بلا شريط تمرير */}
     <div className="invoice-doc-addons" data-invoice-addons>
      <div className="invoice-doc-addons-row" data-invoice-addons-expenses>
       <button type="button" className="is-amber" onClick={()=>setChargesOpen(true)} title="مصروف يتحمله العميل ويُضاف لإجمالي الفاتورة">＋ مصروف على العميل <span className="invoice-doc-count">{customerCharges.length}</span></button>
       {mode==='advanced'&&<button type="button" className="is-amber" onClick={()=>setInternalExpensesOpen(true)} title="مصروف على المنشأة يُخصم من ربح الفاتورة">＋ مصروف داخلي <span className="invoice-doc-count">{expenses.length}</span></button>}
      </div>
      <div className="invoice-doc-addons-row" data-invoice-addons-commissions>
       {mode==='advanced'&&<button type="button" onClick={()=>setInternalExpensesOpen(true)} title="عمولة موظف على هذه الفاتورة">＋ عمولة موظف <span className="invoice-doc-count">{allCommissionInputs.length}</span></button>}
       <button type="button" onClick={saveAsTemplate} title="احفظ بنود هذه الفاتورة وشروطها كقالب جاهز لإعادة الاستخدام">⭑ حفظ كقالب</button>
       <button type="button" onClick={()=>setTemplatesOpen(true)} title="ابدأ فاتورة جديدة من قالب محفوظ (سلة متكررة)">⭑ ابدأ من قالب <span className="invoice-doc-count">{advancedInvoiceDrafts.filter(d=>d.kind==='sale'&&d.isTemplate).length}</span></button>
      </div>
     </div>
     
    </div>
    <div className="invoice-doc-panel-foot"><DocumentAttachmentsBox documentKind="sale" documentId={editingInvoice?.id??null} pending={attachments} onPendingChange={setAttachments} addedBy={currentUser?.nameAr??setup.ownerName??'المالك'}/><span>الاستحقاق</span><b>{dueDate||'غير محدد'}</b></div>
   </div>
   {/* ② التحصيل الآن — منقول من الفاتورة التجريبية: طريقة واحدة أو تحصيل متعدد + تنبيه بوابة الترحيل */}
   <div className="invoice-doc-panel" data-invoice-collect>
    <div className="invoice-doc-panel-head"><span className="invoice-doc-panel-icon"><Wallet size={11}/></span><b>التحصيل الآن</b><small>{multiPay?'تحصيل متعدد':'طريقة واحدة'}</small></div>
    <div className="invoice-doc-panel-body">
     <label className="invoice-doc-checkline" title="أكثر من طريقة دفع في فاتورة واحدة"><input type="checkbox" checked={multiPay} onChange={e=>{const on=e.target.checked;setMultiPay(on);paidTouched.current=true;editPaidAuto.current=false;if(!on){setBankPaid('')}}}/> تحصيل متعدد (أكثر من طريقة في فاتورة واحدة)</label>
     {!multiPay&&<>
      <PaymentMethodPicker value={{treasury,terminalPayment:terminal}} onChange={value=>{setTreasury(value.treasury);setTerminal(value.terminalPayment);editPaidAuto.current=false;if(value.terminalPayment.terminalId){setPaid('')}else{setTerminalPaid('')}}} operation="receipt"/>
      <Field label={terminal.terminalId ? "المبلغ المحصل على الماكينة" : (fxOn ? `المبلغ المحصل بعملة الدفتر (محسوب من ${fxCode})` : "المبلغ المحصل")}><div className="invoice-doc-amountfield"><input data-invoice-paid="true" className={inputCls} readOnly={fxOn&&!terminal.terminalId} value={terminal.terminalId ? terminalPaid : (fxOn ? formatMinor(fxBookMinor,cur,false) : paid)} onChange={e=>{paidTouched.current=true;editPaidAuto.current=false;if(terminal.terminalId){setTerminalPaid(e.target.value)}else{setPaid(e.target.value)}}} inputMode="decimal" placeholder="0.00"/><span className="invoice-doc-amountcur">{cur.code}</span></div></Field>
     </>}
     {multiPay&&<div className="invoice-doc-paylist" data-invoice-paylist>
      {/* بلاغ المالك: لا أزرار متجاورة تتزاحم — قائمة منسدلة صغيرة لكل طريقة
          وحقل مبلغ **ثابت العرض** يتغيّر معناه حسب الاختيار. */}
      {payRows.map((row,index)=>{
       const method=PAY_METHODS.find(m=>m.id===row.method)
       const disabled=(row.method==='card'&&!terminal.terminalId)||(row.method==='staff'&&!collectionEmployeeId)
       return <div className="invoice-doc-payline" key={row.id} data-pay-line={row.method}>
        <QuickSelect className={inputCls} aria-label={`طريقة التحصيل ${index+1}`} value={row.method}
         onChange={e=>setPayRows(rows=>rows.map(r=>r.id===row.id?{...r,method:e.target.value as PayMethodId}:r))}>
         {PAY_METHODS.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}
        </QuickSelect>
        <div className="invoice-doc-amountfield is-fixed">
         <input className={inputCls} dir="ltr" inputMode="decimal" disabled={disabled}
          aria-label={`مبلغ ${method?.label ?? ''}`}
          title={disabled?(row.method==='card'?'اختر ماكينة الدفع أولاً':'اختر الموظف أولاً'):`${method?.label} — ${method?.hint??''}`}
          value={payAmount(row.method)} placeholder="0.00"
          onChange={e=>{paidTouched.current=true;editPaidAuto.current=false;setPayAmount(row.method,e.target.value)}}/>
         <span className="invoice-doc-amountcur">{cur.code}</span>
        </div>
        <button type="button" className="invoice-doc-payline-x" aria-label="حذف طريقة التحصيل" title="حذف هذه الطريقة"
         onClick={()=>{setPayAmount(row.method,'');setPayRows(rows=>rows.length>1?rows.filter(r=>r.id!==row.id):rows)}}>✕</button>
       </div>
      })}
      <div className="invoice-doc-payline-add">
       <button type="button" onClick={()=>{
        const used=new Set(payRows.map(r=>r.method))
        const next=PAY_METHODS.find(m=>!used.has(m.id))
        if(next)setPayRows(rows=>[...rows,{id:crypto.randomUUID(),method:next.id}])
       }} disabled={payRows.length>=PAY_METHODS.length} title="أضف طريقة تحصيل أخرى لنفس الفاتورة">＋ طريقة أخرى</button>
       <PaymentMethodPicker restrictTo={payRows.some(r=>r.method==='card')?'terminal':payRows.some(r=>r.method==='bank')?'bank':'cash'} value={{treasury,terminalPayment:terminal}} onChange={value=>{setTreasury(value.treasury);setTerminal(value.terminalPayment)}} operation="receipt"/>
      </div>
     </div>}
     {editingInvoice&&editDiffMinor!==null&&<p className="invoice-doc-panel-note" data-invoice-edit-diff title="الفرق بين قيمة الفاتورة قبل التعديل وبعده — يتحدّث لحظياً مع تعديل الكميات والأسعار">
      <b>قبل التعديل {formatMinor(editingInvoice.totals.totalMinor,cur,false)} {cur.symbol} · بعد التعديل {formatMinor(totals?.totalMinor??0,cur,false)} {cur.symbol} · الفرق {editDiffMinor>0?'+':editDiffMinor<0?'−':''}{formatMinor(Math.abs(editDiffMinor),cur,false)} {cur.symbol}</b>
      {editDiffMinor===0?' — لا فرق عن القيمة السابقة':editDiffMinor>0?` — زيادة لنا (تحصيل إضافي من العميل)`:` — تخفيض علينا (نردّ الفرق أو نقلّل التحصيل)`}
     </p>}
     <p className={collectNote.ok?'invoice-doc-paynote is-ok':'invoice-doc-paynote is-warn'} data-invoice-paynote>{collectNote.text}</p>
     {loyalty.enabled&&selectedCustomer&&<div className="invoice-doc-loyalty" data-invoice-loyalty>
      <span>⭐ نقاط {selectedCustomer.nameAr}: <b>{(selectedCustomer.loyaltyPoints??0).toLocaleString('en-US')}</b> نقطة</span>
      <span className="invoice-doc-loyalty-val">= {formatMinor((selectedCustomer.loyaltyPoints??0)*loyalty.redeemValueMinor,cur,false)} {cur.symbol}</span>
      <button type="button" disabled={(selectedCustomer.loyaltyPoints??0)<loyalty.minRedeemPoints}
       title={(selectedCustomer.loyaltyPoints??0)<loyalty.minRedeemPoints?`أدنى استبدال ${loyalty.minRedeemPoints} نقطة`:'استبدل كل النقاط رصيداً دائناً للعميل يخصم من مديونيته'}
       onClick={()=>{try{const points=selectedCustomer.loyaltyPoints??0;const result=redeemLoyaltyPoints(selectedCustomer.id,points);toast.show(`استُبدلت ${points} نقطة = ${formatMinor(result.valueMinor,cur,false)} ${cur.symbol} رصيداً للعميل`)}catch(error){toast.show((error as Error).message,'error')}}}>استبدال</button>
     </div>}
     {/* تحرير الفاتورة لا يبدل ساق الصرف؛ لا تعرض أداة تضيف ساقاً يتجاهلها مسار التعديل. */}
     {editingInvoice?.fx&&<p className="invoice-doc-panel-note" data-invoice-fx-preserved>التحصيل الأصلي {editingInvoice.fx.amountMinor / 10 ** editingInvoice.fx.decimals} {editingInvoice.fx.currencyCode} محفوظ بسعره؛ يبقى المبلغ والعميل والخزينة كما هم، ولا يُتاح التعديل بعد حركة لاحقة على الرصيد.</p>}
     {(!editingInvoice||fxOn)&&!terminal.terminalId&&mode==='advanced'&&<div className="invoice-doc-fx" data-invoice-fx="true">
      {/* §93: زر واحد للتحصيل الأجنبي — الحقول كلها في نافذة منبثقة */}
      {fxOn ? (
        <div className="invoice-doc-fx-active" data-fx-summary="true">
          <span className="invoice-doc-fx-active-leg" dir="ltr">{fxAmount || '0'} {fxCode} × {formatRate(fxLeg.ratePpm)} = {formatMinor(fxBookMinor,cur,false)} {cur.code}</span>
          {!editingInvoice&&<button type="button" className="invoice-doc-fx-edit" data-fx-edit onClick={()=>setFxCollectOpen(true)}>تعديل</button>}
          <button type="button" className="invoice-doc-fx-clear" data-fx-clear onClick={()=>{setFxOn(false);setFxAmount('');setFxRate('')}}>إزالة</button>
        </div>
      ) : (
        <button type="button" className="invoice-doc-fx-open" data-fx-open onClick={()=>{paidTouched.current=true;editPaidAuto.current=false;setFxCollectOpen(true)}}>
          <Banknote size={15}/> تحصيل بعملة أجنبية <small>زر واحد: العملة والمبلغ وسعر الصرف في نافذة منظمة — والمحصل يتعبأ تلقائياً بعملة الدفتر</small>
        </button>
      )}
     </div>}
     <div className="invoice-doc-panel-grid">
      <Field label="على حساب موظف"><PartyQuickPicker parties={employees.filter(e=>e.active)} value={collectionEmployeeId} onChange={pickCollectionEmployee} cashLabel="بدون" label="بحث الموظف"/></Field>
      {collectionEmployeeId>0&&!multiPay&&<Field label="المبلغ كمديونية"><input className={inputCls} value={employeePaid} onChange={e=>setEmployeePaid(e.target.value)} inputMode="decimal" placeholder="0.00"/></Field>}
     </div>
     {collectionEmployeeId>0&&<p className="invoice-doc-panel-note">يُرحّل المبلغ إلى سلف/مديونية الموظف، ويمكن خصمه من الراتب أو تسويته لاحقاً.</p>}
    </div>
    <div className="invoice-doc-panel-foot"><span>المحصَّل <b dir="ltr">{formatMinor(totalPaidMinor,cur,false)} {cur.symbol}</b></span><span className="is-due">المتبقي على العميل <b dir="ltr">{formatMinor(Math.max(0,(totals?.totalMinor??0)-totalPaidMinor),cur,false)} {cur.symbol}</b></span></div>
   </div>
   {/* ③ الإجماليات */}
   <div className="invoice-doc-panel">
    <div className="invoice-doc-panel-head"><span className="invoice-doc-panel-icon"><Calculator size={11}/></span><b>إجمالي الفاتورة</b><small>{mode==='profit'&&canViewCost?'مع الربح':'ملخص الحساب'}</small></div>
    <div className="invoice-doc-panel-body">
     <div className="invoice-doc-discline">
      <span className="invoice-doc-discline-lbl">الخصم</span>
      <DecimalInput className={inputCls} min="0" max={discByAmount?undefined:"100"} value={discByAmount?discountAmount:discount} onValueChange={value=>{if(discByAmount){setDiscountAmount(value);setDiscount('0')}else{setDiscount(value);setDiscountAmount('')}}} placeholder="0" aria-label={discByAmount?`قيمة الخصم بـ${cur.symbol}`:'نسبة الخصم %'}/>
      <span className="invoice-doc-disctog">
       <button type="button" className={discByAmount?'':'is-on'} onClick={()=>{setDiscByAmount(false);setDiscountAmount('')}} title="خصم بنسبة مئوية">%</button>
       <button type="button" className={discByAmount?'is-on':''} onClick={()=>{setDiscByAmount(true);setDiscount('0')}} title={`خصم بمبلغ ${cur.symbol}`}>{cur.symbol}</button>
      </span>
      <span className="invoice-doc-disceq" dir="ltr">= {formatMinor(totals?.discountMinor??0,cur,false)}</span>
     </div>
     {/* صفوف الكشف كالنموذج المعتمد: بنود · خصم · ضريبة · مصروفات على العميل ثم الصافي.
         المدفوع/المتبقي مكانهما حاشية لوحة التحصيل، وحالة القيد رقاقة في شريط المستند. */}
     <div className="invoice-doc-sum">
      <Row n="إجمالي البنود" v={totals?.grossMinor??0}/>
      <Row n="الخصم" v={-(totals?.discountMinor??0)} minus/>
      <Row n="الضريبة" v={totals?.taxMinor??0}/>
      <Row n="مصروفات على العميل" v={customerCharges.reduce((s,c)=>s+c.amountMinor,0)}/>
      {internalTotal>0&&<Row n="مصاريف على المحل — لا تدخل إجمالي العميل" v={internalTotal} info/>}
      {mode==='profit'&&canViewCost&&<><Row n="تكلفة البضاعة" v={-cogs} minus/><Row n="الربح المتوقع" v={expectedProfit} strong/></>}
     </div>
     <div className="invoice-doc-grand"><span>صافي إجمالي الفاتورة</span><b><AnimatedMinor value={totals?.totalMinor??0} format={minor=>formatMinor(minor,cur,false)}/> {cur.symbol}</b></div>
    </div>
   </div>
  </section>
  </div>
  </section>
  {approval.dialog}
  {editApproval.dialog}
  {editCreditApproval.dialog}
  {unsaved.prompt}<InvoiceDraftsModal open={templatesOpen} onClose={()=>setTemplatesOpen(false)} kind="sale" drafts={advancedInvoiceDrafts} currency={cur} templatesOnly onPick={applyTemplate} onDelete={deleteAdvancedInvoiceDraft}/><InvoiceDraftsModal open={draftsOpen} onClose={()=>setDraftsOpen(false)} kind="sale" drafts={advancedInvoiceDrafts} currency={cur} currentDraftId={draftId} onPick={applyDraft} onDelete={deleteAdvancedInvoiceDraft}/>
  <PrintTemplateModal open={printOpen} onClose={()=>setPrintOpen(false)} defaultTemplate={resolveDocumentPrintSettings(currentPrintRecord()).receipt.defaultTemplate} title="معاينة نسخة العميل" onPrint={printDraft}/>
 </InvoicePOSFrame>
 /* عدّاد حي للأرقام (الموجة ①): القيمة تعدّ حتى الجديدة بدل القفز */
 function Row({n,v,strong,minus,info}:{n:string;v:number;strong?:boolean;minus?:boolean;info?:boolean}){return <div className={`invoice-doc-sum-row${strong?' is-strong':''}${minus&&v!==0?' is-minus':''}${info?' is-info':''}`}><span>{n}</span><i/><b><AnimatedMinor value={v} format={minor=>formatMinor(minor,cur,false)}/> {cur.symbol}</b></div>}
}
