import { useEffect, useRef, useState } from 'react'
import { desktopBridge, isElectronRuntime } from '../../data/desktopBridge.ts'
import { useRawDataStore } from '../../data/repo.ts'
import { flushPendingDesktopSnapshots } from '../../data/persistentStorage.ts'
import { acquireRestoreWriterBarrier, sealRestoreLocalWrites } from '../../data/restoreWriterBarrier.ts'
import { flushSecureStorageWrites, isStorageSealed, storageWriteGeneration } from '../../data/secureStorage.ts'
import { useAppStore } from '../../stores/app.store.ts'
import { Btn } from './ui.tsx'

/** تغيير صريح فقط، بعد نسختين وتصريف الكتّاب، لا يغير قاعدة العميل تلقائياً. */
export function UnifiedDatabaseCard() {
  const [mode, setMode] = useState<'active' | 'legacy' | null>(null)
  const [schemaVersion, setSchemaVersion] = useState<number | null>(null)
  const [pin, setPin] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const inFlight = useRef(false)
  useEffect(() => {
    let mounted = true
    const bridge = desktopBridge()?.database
    if (bridge?.unifiedRuntimeStatus) void bridge.unifiedRuntimeStatus().then(value => { if (mounted) setMode(value) }).catch(() => { if (mounted) setMessage('تعذّر قراءة حالة القاعدة') })
    if (bridge?.schemaVersion) void bridge.schemaVersion().then(value => { if (mounted) setSchemaVersion(value) }).catch(() => { if (mounted) setMessage('تعذّر قراءة إصدار مخطط القاعدة') })
    return () => { mounted = false }
  }, [])
  if (!isElectronRuntime() || !desktopBridge()?.database?.transitionUnifiedRuntime) return null
  const upgradeAvailable = mode === 'active' && schemaVersion != null && schemaVersion >= 4 && schemaVersion < 7
  const expected = mode === 'active' ? 'رجوع' : 'تفعيل'
  const run = async (target: 'active' | 'legacy') => {
    const phrase = mode === 'active' && target === 'active' ? 'ترقية' : expected
    if (!mode || inFlight.current || uncertain || confirmation.trim() !== phrase || !pin.trim()) return
    inFlight.current = true; setBusy(true); setMessage('')
    let release: (() => void) | undefined, sent = false
    try {
      const bridge = desktopBridge()?.database
      if (!bridge?.checkRestoreReady || !bridge.transitionUnifiedRuntime) throw new Error('جسر صيانة القاعدة غير متاح')
      release = await acquireRestoreWriterBarrier()
      if (isStorageSealed()) throw new Error('التخزين مختوم — أعد تشغيل التطبيق')
      if (useAppStore.getState().lanClient.enabled) throw new Error('أوقف وضع عميل الشبكة وأعد تشغيل التطبيق قبل الصيانة')
      const generation = storageWriteGeneration()
      await flushPendingDesktopSnapshots()
      await flushSecureStorageWrites()
      if (isStorageSealed() || storageWriteGeneration() !== generation) throw new Error('تغيّر التخزين قبل الصيانة')
      if (!await bridge.checkRestoreReady()) throw new Error('تعذّر تأكيد جاهزية الصيانة')
      sealRestoreLocalWrites()
      sent = true
      const result = await bridge.transitionUnifiedRuntime({ userId: useRawDataStore.getState().currentUserId, pin, mode: target })
      if (!result.ok) { sent = false; throw new Error(result.error) }
      setUncertain(true)
      setMessage('تم تغيير الوضع. أعد تشغيل البرنامج قبل متابعة العمل إن لم يُعد تشغيله تلقائياً.')
    } catch (error) {
      if (sent) {
        setUncertain(true)
        setMessage('تعذّر تأكيد النتيجة أو إعادة التشغيل. لا تتابع العمل؛ أعد تشغيل البرنامج وراجع حالة القاعدة والنسخ قبل إعادة المحاولة.')
      } else setMessage(error instanceof Error ? error.message : String(error))
    } finally {
      setPin('')
      if (!sent) release?.()
      inFlight.current = false; setBusy(false)
    }
  }
  return <section className="anim-up rounded-2xl border border-slate-200 dark:border-slate-700 p-4 space-y-3" data-unified-database-card>
    <h3 className="font-extrabold">تشغيل قاعدة البيانات الموحّدة (تدريجي)</h3>
    <p className="text-xs text-slate-500">الوضع الحالي: {mode === 'active' ? 'الموحّد' : mode === 'legacy' ? 'التشغيل السابق' : 'جارٍ التحقق'}. التغيير اختياري ويتطلب إغلاق النوافذ وإيقاف الشبكة ونسختين مستقلتين وإعادة تشغيل. الرجوع يحافظ على البيانات الحالية، وليس استعادة نسخة قديمة. الاختبارات على قواعد مؤقتة وجسر محاكى؛ لا تستخدمه على قاعدة العمل قبل اختبار نسخة منفصلة. النسخ القديمة التي لا تفحص إصدار المخطط قد لا تحترم حاجز التوافق.</p>
    <label className="block text-xs">الرقم السري لحساب يملك صلاحية النسخ الاحتياطي<input type="password" autoComplete="off" value={pin} onChange={e => setPin(e.target.value)} className="mt-1 w-full rounded-xl border bg-transparent px-3 py-2" /></label>
    <label className="block text-xs">اكتب «{expected}»{upgradeAvailable ? ' للرجوع أو «ترقية» لتحديث المخطط' : ' للتأكيد'}<input value={confirmation} onChange={e => setConfirmation(e.target.value)} className="mt-1 w-full rounded-xl border bg-transparent px-3 py-2" /></label>
    <Btn disabled={!mode || busy || uncertain || !pin.trim() || confirmation.trim() !== expected} onClick={() => void run(mode === 'active' ? 'legacy' : 'active')}>{busy ? 'جارٍ تأمين القاعدة…' : mode === 'active' ? 'العودة للتشغيل السابق' : 'تفعيل التشغيل الموحّد'}</Btn>
    {upgradeAvailable && <Btn disabled={busy || uncertain || !pin.trim() || confirmation.trim() !== 'ترقية'} onClick={() => void run('active')}>ترقية مخطط التشغيل الموحّد</Btn>}
    {message && <p role="alert" className="text-xs text-amber-700">{message}</p>}
  </section>
}
