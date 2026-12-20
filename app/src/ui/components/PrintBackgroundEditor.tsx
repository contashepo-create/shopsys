/**
 * محرر «خلفية الطباعة» (طلب المالك 2026-12-06) — مكوّن واحد يُستعمل في كل قسم:
 * إعدادات الفواتير (receipt) وإعدادات التقارير (reportPrint).
 *
 * «أضيف خلفية بها العلامة المائية والترويسة والتذييل، ويمكن إضافة كل شيء بشكل منفصل
 * بدلا من كتابة كل شيء كل مرة — مثلا أضيف ترويسة وفي المقابل أخفي بيانات شركتي لأنها
 * موجودة في الترويسة» ⇒ ثلاث خانات صور مستقلة (خلفية · ترويسة · تذييل) لكل منها
 * رفع/اختيار من المكتبة/إزالة، و«مكتبة عناصر الطباعة» تُحفظ فيها الصورة مرة
 * ليُعاد إدراجها في أي قسم بنسخة منها — كقوالب Word. العلامة المائية عنصر رابع
 * مستقل له محرره الخاص في كل قسم (نص/ميل/حجم/شفافية/لون) وبقيت كما هي.
 */
import { useRef, useState, type ReactNode } from 'react'
import { ImagePlus, Layers, Trash2, Library, Sparkles } from 'lucide-react'
import { useAppStore } from '../../stores/app.store.ts'
import { PRINT_ASSET_KIND_AR, PRINT_ASSET_KINDS, PRINT_ASSET_LIMITS, type PrintAsset, type PrintAssetKind } from '../../core/receipt.ts'
import { printAssetNameFromFile, readPrintAssetFile } from '../print/printAssetFile.ts'
import { usePrintBackgroundLayer, type PrintBackgroundLayerValue, type PrintBackgroundTarget } from '../hooks/usePrintBackgroundLayer.ts'
import { PRINT_BACKGROUND_PRESETS, printBackgroundPresetId } from '../../core/printBackgroundPresets.ts'
import { Btn, inputCls, useToast } from './ui.tsx'
import { QuickSelect } from './KeyboardPickers.tsx'

type Slot = PrintAssetKind

const SLOT_LABEL: Record<Slot, string> = { background: 'خلفية الصفحة', header: 'الترويسة المصوَّرة', footer: 'التذييل المصوَّر' }
const SLOT_HINT: Record<Slot, string> = {
  background: 'صورة تملأ الورقة خلف المحتوى (A4/A5 والتقارير والخطابات) بشفافية تضبطها — على الرول الحراري لا خلفية.',
  header: 'صورة أعلى الصفحة تحلّ اسم المنشأة وسطوره وشعاره — فعّل الإخفاء إن كانت بيانات شركتك داخل الصورة.',
  footer: 'صورة أسفل الصفحة (عنوان/هواتف/شعار) — فعّل الإخفاء ليحلّ محل نص التذييل.',
}

/**
 * مكتبة عناصر الطباعة — تُعرض مرة في قسم خلفية الطباعة؛ كل عنصر يمكن إدراجيه في
 * الخانة المطلوبة (onPick) أو حذفه من المكتبة (الحذف لا يمسّ ما أُدرج فعلاً في قسم).
 */
export function PrintAssetLibrary({ onPick, compact = false }: { onPick?: (asset: PrintAsset) => void; compact?: boolean }) {
  const assets = useAppStore((s) => s.printAssets)
  const deletePrintAsset = useAppStore((s) => s.deletePrintAsset)
  const renamePrintAsset = useAppStore((s) => s.renamePrintAsset)
  const toast = useToast()
  return (
    <div className="rounded-xl border border-dashed border-sky-300 dark:border-sky-800 p-3 space-y-2" data-print-assets>
      <div className="flex items-center justify-between gap-2">
        <div className="text-[12.5px] font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"><Library size={13} /> مكتبة عناصر الطباعة — تُضاف مرة وتُعاد في كل قسم</div>
        <span className="text-[11px] text-slate-400">{assets.length} عنصر</span>
      </div>
      {assets.length === 0 && <div className="text-[11.5px] text-slate-400">لا عناصر محفوظة بعد — ارفع ترويسة أو تذييلاً أو خلفية من أي خانة أدناه وستُحفظ هنا تلقائياً.</div>}
      {assets.length > 0 && (
        <div className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'}`}>
          {assets.map((asset) => (
            <div key={asset.id} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/40 p-2 flex flex-col gap-1.5" data-print-asset={asset.id} data-print-asset-kind={asset.kind}>
              <div className="h-14 rounded-md bg-slate-100 dark:bg-slate-900/60 flex items-center justify-center overflow-hidden">
                <img src={asset.dataUrl} alt={asset.name} className="max-h-14 max-w-full object-contain" />
              </div>
              <input
                className={`${inputCls} text-[11.5px] py-1`}
                value={asset.name}
                aria-label={`اسم عنصر الطباعة ${asset.name}`}
                onChange={(e) => { try { renamePrintAsset(asset.id, e.target.value) } catch { /* الاسم الفارغ يُرفض حتى الالتزام */ } }}
                onBlur={(e) => { if (!e.target.value.trim()) { try { renamePrintAsset(asset.id, PRINT_ASSET_KIND_AR[asset.kind]) } catch { /* ignore */ } } }}
              />
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10.5px] font-bold text-sky-600 dark:text-sky-300">{PRINT_ASSET_KIND_AR[asset.kind]}</span>
                <div className="flex gap-1">
                  {onPick && <button type="button" className="text-[10.5px] font-bold text-emerald-600 hover:underline" data-print-asset-insert={asset.id} onClick={() => onPick(asset)}>إدراج</button>}
                  <button type="button" className="p-1 rounded text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/30" aria-label={`حذف ${asset.name} من المكتبة`} title="حذف من المكتبة — ما أُدرج في الأقسام لا يتأثر" onClick={() => { deletePrintAsset(asset.id); toast.show('حُذف العنصر من المكتبة') }}><Trash2 size={12} /></button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** خانة صورة واحدة: معاينة + رفع (يحفظ نسخة في المكتبة) + إدراج من المكتبة + إزالة + تحكمات إضافية */
export function PrintImageSlot({ slot, value, onSet, children }: { slot: Slot; value: string; onSet: (dataUrl: string, name: string) => void; children?: ReactNode }) {
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const assets = useAppStore((s) => s.printAssets)
  const [busy, setBusy] = useState(false)
  const sameKind = assets.filter((asset) => asset.kind === slot)
  const upload = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    try {
      onSet(await readPrintAssetFile(file), printAssetNameFromFile(file, SLOT_LABEL[slot]))
    } catch (error) {
      toast.show((error as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 space-y-2" data-print-slot={slot}>
      <div className="flex items-start gap-3">
        {value ? (
          <img src={value} alt={SLOT_LABEL[slot]} className="w-24 h-16 object-contain rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1" data-print-slot-preview={slot} />
        ) : (
          <div className="w-24 h-16 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-300"><ImagePlus size={20} /></div>
        )}
        <div className="flex-1 min-w-0 space-y-1.5">
          <div className="text-[12.5px] font-extrabold text-slate-700 dark:text-slate-200">{SLOT_LABEL[slot]}</div>
          <div className="text-[11px] text-slate-400 leading-snug">{SLOT_HINT[slot]}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Btn variant="ghost" className="border border-slate-200 dark:border-slate-700" onClick={() => fileRef.current?.click()} disabled={busy} data-print-slot-upload={slot}>
              <ImagePlus size={13} /> {value ? 'تغيير الصورة' : 'رفع صورة'}
            </Btn>
            <span data-print-slot-library={slot} title={sameKind.length ? 'أعد إدراج صورة محفوظة في المكتبة بنقرة' : 'المكتبة فارغة لهذا النوع'}>
              <QuickSelect className={`${inputCls} w-auto py-1 text-[11.5px]`} aria-label={`إدراج ${SLOT_LABEL[slot]} من المكتبة`} value="" disabled={sameKind.length === 0} native
                onChange={(e) => { const asset = sameKind.find((row) => row.id === e.target.value); if (asset) onSet(asset.dataUrl, asset.name) }}>
                <option value="">{sameKind.length ? 'من المكتبة…' : 'المكتبة فارغة'}</option>
                {sameKind.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
              </QuickSelect>
            </span>
            {value && (
              <button type="button" className="text-[11px] text-rose-500 hover:text-rose-600 font-bold flex items-center gap-1" data-print-slot-remove={slot} onClick={() => onSet('', '')}>
                <Trash2 size={11} /> إزالة
              </button>
            )}
          </div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = '' }} />
        </div>
      </div>
      {value && children}
    </div>
  )
}

/** المحرر الكامل لقسم واحد: الخلفية + الترويسة + التذييل، وكل رفع يُحفظ في المكتبة تلقائياً */
export function PrintBackgroundEditor({ target, showLibrary = true }: { target: PrintBackgroundTarget; showLibrary?: boolean }) {
  const { layer, set } = usePrintBackgroundLayer(target)
  const addPrintAsset = useAppStore((s) => s.addPrintAsset)
  const assets = useAppStore((s) => s.printAssets)
  const toast = useToast()
  const toggleCls = 'flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer hover:border-brand-400/50 transition-colors'
  /* خلفيات جاهزة في النظام — للتقارير (طلب المالك): تُوضع في خانة الخلفية نفسها، فصورة مرفوعة تحلّها */
  const activePreset = printBackgroundPresetId(layer.backgroundDataUrl)
  const presetBtn = (active: boolean) => `flex flex-col items-center gap-1 rounded-lg border px-1.5 py-1.5 cursor-pointer transition-colors ${active ? 'border-sky-500 bg-sky-50 dark:bg-sky-900/30 ring-1 ring-sky-400' : 'border-slate-200 dark:border-slate-700 hover:border-sky-300'}`
  /** يضبط الخانة ويحفظ نسخة في المكتبة إن لم تكن الصورة نفسها محفوظة (تُضاف مرة وتُعاد) */
  const apply = (slot: Slot) => (dataUrl: string, name: string) => {
    const key = slot === 'background' ? 'backgroundDataUrl' : slot === 'header' ? 'headerImageDataUrl' : 'footerImageDataUrl'
    set({ [key]: dataUrl } as Partial<PrintBackgroundLayerValue>)
    if (dataUrl && !assets.some((asset) => asset.dataUrl === dataUrl)) {
      try {
        addPrintAsset({ kind: slot, name, dataUrl })
        toast.show('حُفظت الصورة في مكتبة عناصر الطباعة — أعد إدراجها في أي قسم ✓')
      } catch (error) { toast.show((error as Error).message, 'error') }
    }
  }
  return (
    <div className="space-y-3" data-print-background-editor={target}>
      {showLibrary && <PrintAssetLibrary onPick={(asset) => apply(asset.kind)(asset.dataUrl, asset.name)} />}
      {target === 'report' && (
        <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/40 dark:bg-sky-900/10 p-3 space-y-2" data-print-presets>
          <div className="flex items-center justify-between gap-2">
            <div className="text-[12.5px] font-extrabold text-slate-700 dark:text-slate-200 flex items-center gap-1.5"><Sparkles size={13} /> خلفيات جاهزة في النظام — نقرة واحدة خلف كل التقارير</div>
            <span className="text-[11px] text-slate-400">{activePreset ? PRINT_BACKGROUND_PRESETS.find((preset) => preset.id === activePreset)?.name : layer.backgroundDataUrl ? 'صورة من الجهاز' : 'بلا خلفية'}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={`${presetBtn(!layer.backgroundDataUrl)} w-14 text-[11px] font-bold text-slate-600 dark:text-slate-300`} data-print-preset="" aria-pressed={!layer.backgroundDataUrl} title="بلا خلفية" onClick={() => set({ backgroundDataUrl: '' })}>
              <span className="h-12 w-9 rounded border-2 border-dashed border-slate-300 dark:border-slate-600 flex items-center justify-center text-slate-400"><Layers size={14} /></span>
              بلا
            </button>
            {PRINT_BACKGROUND_PRESETS.map((preset) => (
              <button type="button" key={preset.id} className={`${presetBtn(activePreset === preset.id)} w-14 text-[10.5px] font-bold text-slate-600 dark:text-slate-300`} data-print-preset={preset.id} aria-pressed={activePreset === preset.id} title={preset.name} onClick={() => set({ backgroundDataUrl: preset.url })}>
                <img src={preset.url} alt={preset.name} className="h-12 w-9 rounded object-cover border border-slate-200 dark:border-slate-700" />
                {preset.name}
              </button>
            ))}
          </div>
          <div className="text-[11px] text-slate-400 leading-snug">الخلفية الجاهزة تُطبع خلف محتوى التقرير بظهور الخلفية أدناه؛ ورفع صورة من الجهاز في خانة «خلفية الصفحة» يستبدلها.</div>
        </div>
      )}
      {PRINT_ASSET_KINDS.filter(slot => target !== 'thermal' || slot !== 'background').map((slot) => (
        <PrintImageSlot key={slot} slot={slot} value={slot === 'background' ? layer.backgroundDataUrl : slot === 'header' ? layer.headerImageDataUrl : layer.footerImageDataUrl} onSet={apply(slot)}>
          {slot === 'background' && (
            <Field label={`ظهور الخلفية: ${layer.backgroundOpacity}٪`}>
              <input type="range" min={PRINT_ASSET_LIMITS.backgroundOpacity.min} max={PRINT_ASSET_LIMITS.backgroundOpacity.max} step={5} value={layer.backgroundOpacity} data-print-range="backgroundOpacity"
                onChange={(e) => set({ backgroundOpacity: Number(e.target.value) })} className="w-full accent-sky-600" />
            </Field>
          )}
          {slot === 'header' && (
            <>
              <Field label={`أقصى ارتفاع للترويسة: ${layer.headerImageHeightMm} مم`}>
                <input type="range" min={PRINT_ASSET_LIMITS.headerImageHeightMm.min} max={PRINT_ASSET_LIMITS.headerImageHeightMm.max} step={5} value={layer.headerImageHeightMm} data-print-range="headerImageHeightMm"
                  onChange={(e) => set({ headerImageHeightMm: Number(e.target.value) })} className="w-full accent-sky-600" />
              </Field>
              <label className={toggleCls} title="الترويسة المصوَّرة تحمل بيانات المنشأة فلا تُكرَّر: يُخفى الاسم وسطوره والشعار في الفاتورة والتقرير">
                <span className="text-[12px] font-bold text-slate-700 dark:text-slate-200">إخفاء بيانات المنشأة (الاسم/السطور/الشعار) — موجودة داخل الترويسة</span>
                <input type="checkbox" className="w-4 h-4 accent-sky-600 shrink-0" checked={layer.headerImageHidesIdentity} data-print-toggle="headerImageHidesIdentity"
                  onChange={(e) => set({ headerImageHidesIdentity: e.target.checked })} />
              </label>
            </>
          )}
          {slot === 'footer' && (
            <>
              <Field label={`أقصى ارتفاع للتذييل: ${layer.footerImageHeightMm} مم`}>
                <input type="range" min={PRINT_ASSET_LIMITS.footerImageHeightMm.min} max={PRINT_ASSET_LIMITS.footerImageHeightMm.max} step={2} value={layer.footerImageHeightMm} data-print-range="footerImageHeightMm"
                  onChange={(e) => set({ footerImageHeightMm: Number(e.target.value) })} className="w-full accent-sky-600" />
              </Field>
              <label className={toggleCls} title="التذييل المصوَّر يحمل العنوان والهواتف فلا يُكرَّر نص التذييل">
                <span className="text-[12px] font-bold text-slate-700 dark:text-slate-200">إخفاء نص التذييل — موجود داخل الصورة</span>
                <input type="checkbox" className="w-4 h-4 accent-sky-600 shrink-0" checked={layer.footerImageHidesFooterText} data-print-toggle="footerImageHidesFooterText"
                  onChange={(e) => set({ footerImageHidesFooterText: e.target.checked })} />
              </label>
            </>
          )}
        </PrintImageSlot>
      ))}
    </div>
  )
}

/** عنوان موحّد لقسم «خلفية الطباعة» في صفحة الإعدادات */
export function PrintBackgroundHeading({ sub }: { sub: string }) {
  return (
    <>
      <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
        <Layers size={17} className="text-sky-500" /> خلفية الطباعة — خلفية · ترويسة · تذييل
      </div>
      <p className="text-[11px] text-slate-400 -mt-2">{sub}</p>
    </>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] font-bold text-slate-500 dark:text-slate-300 block mb-1">{label}</span>
      {children}
    </label>
  )
}
