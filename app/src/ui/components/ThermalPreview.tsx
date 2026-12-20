/**
 * معاينة الطباعة — **نافذة حرة في منتصف الشاشة** لا درج جانبي (طلب المالك):
 * تُسحب من شريط عنوانها، وتعرض الورقة كاملة **بلا تمرير أفقي**، وتتضمن:
 *   • **إعدادات سريعة** داخل النافذة (ورق · لون · تذييل · مفاتيح إظهار) —
 *     كل تغيير ينعكس على المعاينة **فوراً** (معاينة حية) لأنها تُعاد بناؤها
 *     من نموذج المستند بالإعدادات الجديدة.
 *   • **إعدادات إضافية**: تُصغّر المعاينة إلى شريط أسفل الشاشة وتفتح قسم
 *     الطباعة كاملاً — والمعاينة المصغّرة تبقى حية تتحدث مع كل تغيير هناك.
 *   • أسفلها: طباعة (تتبع مفتاح «طباعة مباشرة») · إلغاء.
 * المكون يقرأ حالته من متجر المعاينة العام — يُرندر مرة واحدة في App فوق
 * كل المسارات، وأي صفحة تفتح المعاينة عبر openPrintPreview().
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Printer, Settings2, SlidersHorizontal, Maximize2, PanelBottomOpen, X, GripVertical } from 'lucide-react'
import { OverlayPortal } from './ui.tsx'
import { usePrintPreview } from './printPreviewStore.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { resolveThermalPrintSettings } from '../../core/receipt.ts'
import { printHtml } from '../print/printReceipt.ts'
import { applyPreviewScale, estimateA4Scale } from '../print/previewScale.ts'
import { QuickPrintSettings } from './QuickPrintSettings.tsx'
import { ReportQuickPrintSettings } from './ReportQuickPrintSettings.tsx'
import { applyPreviewMarks, type PreviewMark } from '../print/previewMarks.ts'
import { useDataStore } from '../../data/repo.ts'
import { userPrefsKey, validUserSignature } from '../../core/userPreferences.ts'

const PAPER_PX = 302 // رول 80mm عند 96dpi
const PAPER_58_PX = 220 // رول 58mm
const A4_PX = 560 // عرض معاينة مريح للفاتورة الكبيرة

export function ThermalPreview() {
  const nav = useNavigate()
  const { open, handle, mini, closePreview, setMini, refresh, scale, setScale, rebuildError, sessionId } = usePrintPreview()
  const receipt = useAppStore((s) => s.receipt)
  const reportPrint = useAppStore((s) => s.reportPrint)
  const warehouseReceipt = useAppStore((s) => s.warehouseReceipt)
  const [quickOpen, setQuickOpen] = useState(false)
  const [showSignature, setShowSignature] = useState(false)
  const [stamp, setStamp] = useState('')
  const [markError, setMarkError] = useState('')
  const stampRequest = useRef(0)
  const [signatureX, setSignatureX] = useState(10)
  const [signatureY, setSignatureY] = useState(180)
  const [stampX, setStampX] = useState(60)
  const [stampY, setStampY] = useState(180)
  const signature = useDataStore(s => s.loggedOut || (s.currentUserId != null && !s.appUsers.some(user => user.id === s.currentUserId && user.active)) ? '' : s.userPrefs[userPrefsKey(s.currentUserId)]?.signatureImageDataUrl ?? '')
  useLayoutEffect(() => { stampRequest.current++; setShowSignature(false); setStamp(''); setMarkError(''); setSignatureX(10); setSignatureY(180); setStampX(60); setStampY(180) }, [sessionId])
  const marks: PreviewMark[] = [
    ...(showSignature && validUserSignature(signature) ? [{ dataUrl: signature, x: signatureX, y: signatureY, width: 35 }] : []),
    ...(stamp ? [{ dataUrl: stamp, x: stampX, y: stampY, width: 30 }] : []),
  ]
  const marksSupported = !marks.length || /<\/body\s*>/i.test(handle?.html ?? '')
  const html = applyPreviewScale(applyPreviewMarks(handle?.html ?? '', marks), scale)
  const wide = handle?.wide ?? false
  const title = handle?.title ?? (wide ? 'معاينة المستند قبل الطباعة' : 'معاينة الإيصال الحراري')
  const thermalWidth = resolveThermalPrintSettings(receipt).paperWidth
  const paper = wide ? A4_PX : thermalWidth === '58' ? PAPER_58_PX : PAPER_PX
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const dragRef = useRef<{ dx: number; dy: number } | null>(null)
  const automaticFitDone = useRef(false)
  useEffect(() => { if (!open) automaticFitDone.current = false }, [open])

  useEffect(() => {
    if (!open) return
    const doc = frameRef.current?.contentDocument
    if (!doc) return
    doc.open(); doc.write(html); doc.close()
    // اجعل ورقة المعاينة تتمدد داخل حوار واحد قابل للتمرير بدلاً من حصرها في شريط داخلي ضيق.
    const frame = frameRef.current
    const resize = () => {
      if (!frame || mini) return
      const height = Math.max(doc.body?.scrollHeight ?? 0, doc.documentElement?.scrollHeight ?? 0)
      if (height > 0) frame.style.height = `${height}px`
      if (!automaticFitDone.current && wide && !/@page\s*\{[^}]*\bsize\s*:\s*A5\b/i.test(handle?.html ?? '')) {
        const body = doc.body
        const width = body?.getBoundingClientRect().width ?? 0
        const contentHeight = body?.getBoundingClientRect().height ?? 0
        if (width > 0 && contentHeight > 0) {
          automaticFitDone.current = true
          const fitted = estimateA4Scale(width, contentHeight)
          if (fitted !== 100) setScale(fitted)
        }
      }
    }
    const raf = requestAnimationFrame(resize)
    return () => cancelAnimationFrame(raf)
  }, [html, open, mini, wide, handle?.html, setScale])

  /* المعاينة الحية: أي تغيير في إعدادات الطباعة (من اللوحة السريعة هنا أو من
     قسم الطباعة الكامل) يعيد بناء HTML فوراً — بلا إغلاق ولا إعادة فتح. */
  const receiptRef = useRef(receipt)
  const firstReceipt = useRef(true)
  useEffect(() => {
    if (firstReceipt.current) { firstReceipt.current = false; receiptRef.current = receipt; return }
    if (receipt === receiptRef.current) return
    receiptRef.current = receipt
    if (usePrintPreview.getState().open) refresh()
  }, [receipt, refresh])

  /* المراجعة الأدق 2026-10-27: إعدادات التقارير (لون/خط/توقيعات/علامة مائية)
     كانت لا تُعيد بناء المعاينة لأن الأثر كان يراقب `receipt` وحدها — فيبقى
     التقرير المعروض بإعدادات لحظة الفتح مهما غيّر المستخدم في اللوحة السريعة. */
  const reportPrintRef = useRef(reportPrint)
  const firstReportPrint = useRef(true)
  useEffect(() => {
    if (firstReportPrint.current) { firstReportPrint.current = false; reportPrintRef.current = reportPrint; return }
    if (reportPrint === reportPrintRef.current) return
    reportPrintRef.current = reportPrint
    if (usePrintPreview.getState().open) refresh()
  }, [reportPrint, refresh])

  /* إذن المستودع له إعدادات مستقلة عن الإيصال والتقارير. */
  const warehouseReceiptRef = useRef(warehouseReceipt)
  useEffect(() => {
    if (warehouseReceiptRef.current === warehouseReceipt) return
    warehouseReceiptRef.current = warehouseReceipt
    if (usePrintPreview.getState().open) refresh()
  }, [warehouseReceipt, refresh])

  /* الظهور في منتصف الشاشة عند **الفتح أو التكبير من الوضع المصغّر** فقط —
     تغيير عرض الورق (58↔80mm) من الإعدادات السريعة لا يعيد التمركز،
     فتبقى النافذة حيث سحبها المستخدم */
  const centeredRef = useRef(false)
  useEffect(() => {
    const active = open && !mini
    if (active && !centeredRef.current) {
      const width = paper + 28
      setPos({ x: Math.max(12, Math.round((window.innerWidth - width) / 2)), y: Math.max(12, Math.round(window.innerHeight * 0.08)) })
    }
    centeredRef.current = active
  }, [open, mini, paper])

  const doPrint = useCallback(() => {
    usePrintPreview.getState().refresh()
    const { handle: current, rebuildError: failed } = usePrintPreview.getState()
    if (!current || failed || (marks.length > 0 && !/<\/body\s*>/i.test(current.html))) return
    /* مفتاح الطباعة الصامتة يُقرأ لحظة الطباعة لا لحظة فتح المعاينة —
       لو بدّله المستخدم والمعاينة مفتوحة (أو من قسم الطباعة والمصغّرة معلقة)
       ننفّذ القيمة الجديدة */
    /* fromPreview: هذا هو زر الطباعة داخل نافذة المعاينة نفسها — لا تفتح معاينة ثانية */
    printHtml(applyPreviewScale(applyPreviewMarks(current.html, marks), scale), { silent: current.settingsKind === 'report' ? false : useAppStore.getState().receipt.silentPrint ?? false, fromPreview: true })
    closePreview()
  }, [closePreview, scale, showSignature, signature, signatureX, signatureY, stamp, stampX, stampY])

  /* اختصارات النافذة (Escape=إغلاق · Enter=طباعة) **في النافذة الكاملة فقط**:
     في الوضع المصغّر لا نلمس لوحة المفاتيح إطلاقاً — المستخدم يعمل في قسم
     إعدادات الطباعة (Enter يثبّت قيمة، Escape يغلق نافذة هناك) فلا نختطقها.
     وحتى في النافذة الكاملة نتجاهل المفاتيح الصادرة من حقول الإدخال والأزرار
     (كتابة التذييل مثلاً) فلا تطبع بالخطأ */
  useEffect(() => {
    if (!open || mini) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const editable = !!target && (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(target.tagName))
      if (editable) return
      if (event.key === 'Escape') { event.stopPropagation(); closePreview() }
      else if (event.key === 'Enter') { event.stopPropagation(); doPrint() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [closePreview, open, mini, doPrint])

  const startDrag = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if ((event.target as HTMLElement).closest('button')) return
    const box = (event.currentTarget.closest('[data-thermal-preview]') as HTMLElement)?.getBoundingClientRect()
    if (!box) return
    dragRef.current = { dx: event.clientX - box.left, dy: event.clientY - box.top }
    const move = (ev: PointerEvent) => {
      const state = dragRef.current
      if (!state) return
      setPos({
        x: Math.min(Math.max(4, ev.clientX - state.dx), window.innerWidth - 120),
        y: Math.min(Math.max(4, ev.clientY - state.dy), window.innerHeight - 80),
      })
    }
    const up = () => { dragRef.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }, [])

  if (!open) return null

  /* ── الوضع المصغّر: شريط حي أسفل الشاشة أثناء تعديل قسم الطباعة الكامل ── */
  if (mini) {
    const miniPaper = Math.round(paper * 0.62)
    return (
      <OverlayPortal>
        <div
          className="thermal-preview layer-modal thermal-preview-mini"
          dir="rtl"
          role="dialog"
          aria-label="معاينة مصغّرة حية"
          data-thermal-preview
          data-thermal-mini
          style={{ left: Math.max(12, Math.round((window.innerWidth - miniPaper - 24) / 2)), bottom: 12, width: miniPaper + 24 }}
        >
          <header className="thermal-preview-mini-head">
            <b><Printer size={12} /> معاينة حية</b>
            <span className="text-[10px] text-slate-400">تتحدث فوراً مع كل تغيير في إعدادات الطباعة</span>
            <span className="spacer" />
            <button type="button" onClick={() => setMini(false)} data-thermal-expand title="تكبير المعاينة وإرجاعها لوسط الشاشة"><Maximize2 size={13} /></button>
            <button type="button" onClick={closePreview} aria-label="إغلاق المعاينة"><X size={13} /></button>
          </header>
          <div className="thermal-preview-mini-paper" style={{ height: 190 }}>
            <div style={{ width: miniPaper, height: 190, overflow: 'hidden' }}>
              <iframe
                ref={frameRef}
                title="معاينة مصغّرة"
                /* §الأمان: صلاحية الأصل فقط، بلا صلاحية تشغيل السكربتات —
                   يُبقي contentDocument متاحاً لـ doc.write ويمنع تنفيذ أي
                   سكربت أو معالج حدث مضمّن قد يأتي في HTML تقرير مبني من
                   بيانات المستخدم. المعاينة للعرض فقط لا تحتاج سكربتات. */
                sandbox="allow-same-origin"
                style={{ width: paper, height: 306, transform: `scale(${miniPaper / paper})`, transformOrigin: 'top right' }}
              />
            </div>
          </div>
          {rebuildError && <p role="alert" className="text-red-600">تعذر تحديث المستند؛ الطباعة موقوفة.</p>}
          <footer>
            <button type="button" className="is-primary" onClick={doPrint} disabled={rebuildError || !marksSupported} data-thermal-print><Printer size={12} /> طباعة</button>
          </footer>
        </div>
      </OverlayPortal>
    )
  }

  return (
    <OverlayPortal>
      <div
        className="thermal-preview layer-modal"
        dir="rtl"
        role="dialog"
        aria-label={title}
        data-thermal-preview
        style={{ left: Math.min(pos?.x ?? 40, Math.max(8, window.innerWidth - paper - 36)), top: pos?.y ?? 40, width: paper + 28 }}
      >
        <header onPointerDown={startDrag} data-thermal-drag>
          <span className="thermal-grip" aria-hidden="true"><GripVertical size={13} /></span>
          <b><Printer size={13} /> {title}</b>
          <small>{handle?.settingsKind === 'report' ? 'تقرير — اسحب النافذة بحرية' : wide ? 'فاتورة كبيرة — اسحب النافذة بحرية' : `رول ${thermalWidth}mm — اسحب النافذة بحرية`}</small>
          <button type="button" onClick={closePreview} aria-label="إغلاق المعاينة"><X size={13} /></button>
        </header>

        {quickOpen && (
          <div className="thermal-preview-quick" data-thermal-quick dir="rtl">
            <div className="thermal-preview-quick-title">
              <SlidersHorizontal size={12} /> إعدادات سريعة — تنعكس على المعاينة فوراً
              <button type="button" onClick={() => setQuickOpen(false)} aria-label="إغلاق الإعدادات السريعة"><X size={12} /></button>
            </div>
            {/* نفس لوحة الإعدادات السريعة المشتركة (نافذة الفاتورة المنبثقة تستعملها أيضاً) */}
            {handle?.settingsKind === 'report' ? <ReportQuickPrintSettings reportKey={handle.reportKey} /> : <QuickPrintSettings wide={wide} />}
            <button
              type="button"
              className="thermal-preview-quick-extra"
              onClick={() => { setMini(true); nav('/settings/printing') }}
              data-thermal-extra-settings
            >
              <PanelBottomOpen size={12} /> إعدادات إضافية — تصغير المعاينة وفتح قسم الطباعة (تتحدث المصغّرة فوراً)
            </button>
          </div>
        )}

        <div className="px-3 py-2 text-xs" data-print-scale-controls>
          {!marksSupported && <p role="alert" className="text-red-600">تعذر إضافة الصور إلى هذا المستند؛ أزلها قبل الطباعة.</p>}
          {rebuildError && <p role="alert" className="text-red-600 font-bold">تعذر تحديث المستند؛ الصورة المعروضة قديمة والطباعة موقوفة حتى تصحيح البيانات.</p>}
          <label className="flex items-center gap-2">مقياس المحتوى <input aria-label="مقياس الطباعة" type="range" min="40" max="120" step="5" value={scale} onChange={event => { automaticFitDone.current = true; setScale(Number(event.target.value)) }} className="flex-1" /><b>{scale}%</b></label>
          {wide && !/@page\s*\{[^}]*\bsize\s*:\s*A5\b/i.test(handle?.html ?? '') && <button type="button" className="text-sky-600 underline" onClick={() => {
            const doc = frameRef.current?.contentDocument
            const height = Math.max(doc?.body?.scrollHeight ?? 0, doc?.documentElement?.scrollHeight ?? 0)
            if (height > 0) { automaticFitDone.current = true; setScale(Math.max(40, Math.min(100, Math.floor((scale * paper * 1.25 / height) / 5) * 5))) }
          }}>تقدير الاحتواء في صفحة A4</button>}
          <p className="text-slate-500">يُقدَّر احتواء المستند القصير تلقائياً عند الفتح، ويمكنك تغيير المقياس يدوياً. التقارير الطويلة تبقى متعددة الصفحات؛ راجع معاينة الطابعة وحجم الخط.</p>
        </div>
        <details className="px-3 py-2 text-xs" data-preview-marks>
          <summary className="cursor-pointer font-bold">توقيع وختم لهذه الطباعة</summary>
          <p className="text-slate-500">صور مؤقتة للصفحة الأولى فقط؛ اضبط الموضع وراجعه قبل الطباعة. الطباعة المباشرة والإرسال من خارج هذه المعاينة لا يستخدمانها. الصورة ليست توقيعاً إلكترونياً موثقاً.</p>
          {validUserSignature(signature) ? <label className="block"><input type="checkbox" checked={showSignature} onChange={event => setShowSignature(event.target.checked)} /> إضافة صورة توقيعي</label> : <p>أضف صورة توقيعك من «حسابي» أولاً.</p>}
          {showSignature && <div className="flex gap-2"><label>أفقياً % <input aria-label="موضع التوقيع الأفقي" type="number" min="0" max="90" value={signatureX} onChange={e => setSignatureX(Number(e.target.value))} className="w-16" /></label><label>من أعلى الصفحة مم <input aria-label="موضع التوقيع الرأسي" type="number" min="0" max="260" value={signatureY} onChange={e => setSignatureY(Number(e.target.value))} className="w-16" /></label></div>}
          <label className="block mt-2">رفع صورة الختم لهذه الطباعة <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="صورة الختم" onChange={event => {
            const file = event.target.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 400_000) { setMarkError('اختر صورة PNG أو JPEG أو WebP لا تزيد عن 400 كيلوبايت'); return }
            setMarkError('')
            const request = ++stampRequest.current
            const instance = usePrintPreview.getState().sessionId
            const reader = new FileReader()
            reader.onload = () => {
              const preview = usePrintPreview.getState()
              if (!preview.open || preview.sessionId !== instance || request !== stampRequest.current) return
              if (validUserSignature(reader.result)) setStamp(reader.result)
              else setMarkError('تعذرت قراءة صورة الختم')
            }
            reader.onerror = () => { if (usePrintPreview.getState().sessionId === instance && request === stampRequest.current) setMarkError('تعذرت قراءة صورة الختم') }
            reader.readAsDataURL(file)
          }} /></label>
          {markError && <p role="alert" className="text-red-600">{markError}</p>}
          {stamp && <div className="flex gap-2"><label>أفقياً % <input aria-label="موضع الختم الأفقي" type="number" min="0" max="90" value={stampX} onChange={e => setStampX(Number(e.target.value))} className="w-16" /></label><label>من أعلى الصفحة مم <input aria-label="موضع الختم الرأسي" type="number" min="0" max="260" value={stampY} onChange={e => setStampY(Number(e.target.value))} className="w-16" /></label><button type="button" onClick={() => { stampRequest.current++; setStamp('') }}>إزالة الختم</button></div>}
        </details>
        <div className="thermal-preview-paper">
          {/* العرض نسبي حتى لا يظهر أي تمرير أفقي مهما اختلفت هوامش المتصفح */}
          <iframe ref={frameRef} title="معاينة المستند" sandbox="allow-same-origin" style={{ width: '100%', maxWidth: paper }} />
        </div>
        <footer>
          <button type="button" className="is-ghost" onClick={() => setQuickOpen((value) => !value)} data-thermal-settings><Settings2 size={12} /> إعدادات سريعة</button>
          <span className="spacer" />
          <button type="button" className="is-ghost" onClick={closePreview} data-thermal-cancel>إلغاء</button>
          <button type="button" className="is-primary" onClick={doPrint} disabled={rebuildError || !marksSupported} data-thermal-print><Printer size={12} /> طباعة</button>
        </footer>
      </div>
    </OverlayPortal>
  )
}
