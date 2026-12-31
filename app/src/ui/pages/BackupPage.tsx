/**
 * النسخ الاحتياطي (المرحلة 5) — تنزيل نسخة كاملة ببصمة تحقق،
 * واستعادة بمعاينة محتوى النسخة وتأكيد صريح (يستبدل كل البيانات الحالية).
 * نفس صيغة الملف ستُستخدم لاحقاً للنسخ اليومي عبر بوت التليجرام.
 */
import { useRef, useState, useEffect } from 'react'
import { DatabaseBackup, Download, Upload, AlertTriangle, CheckCircle2, FileJson, CalendarClock, FileSpreadsheet, FileText, HardDrive, FolderOpen, ShieldAlert, History, KeyRound, Eraser } from 'lucide-react'
import { useAppStore } from '../../stores/app.store.ts'
import { useDataStore, useRawDataStore, DATA_VERSION } from '../../data/repo.ts'
import { buildBackup, parseBackup, summarizeBackup, backupFileName, type BackupSummary } from '../../core/backup.ts'
import { BACKUP_INTERVAL_CHOICES } from '../../core/security.ts'
import { assertJournalSnapshotSafe } from '../../core/ledgerSnapshotGuard.ts'
import { assertDailyWorkHistoryPreserved } from '../../core/dailyWorkHistoryGuard.ts'
import { assertBondHistoryPreserved } from '../../core/bondHistoryGuard.ts'
import { assertContactHistoriesPreserved } from '../../core/customerProfile.ts'
import { assertLetterCountersPreserved } from '../../core/letterCounterHistoryGuard.ts'
import { assertMaterialIssueHistoryPreserved } from '../../core/materialIssueHistoryGuard.ts'
import { assertProjectSurveyHistoryPreserved } from '../../core/projectSurveyHistoryGuard.ts'
import { assertProjectDocumentHistoryPreserved } from '../../core/projectDocumentHistoryGuard.ts'
import { assertProjectFinancialHistoryPreserved } from '../../core/projectFinancialHistoryGuard.ts'
import { assertPayrollProjectHistoryPreserved } from '../../core/payrollProjectHistoryGuard.ts'
import { assertFiscalYearsPreserved, assertJournalHistoryPreserved } from '../../core/ledgerHistoryGuard.ts'
import { wipedBranchIds, withoutWipedBranchRows } from '../../core/branchWipe.ts'
import { assertProjectDeletionSnapshotSafe } from '../../core/projectDeletionSnapshotGuard.ts'
import { assertRestoreRecordsPreserved } from '../../core/restoreRecordsGuard.ts'
import { assertAttachmentRestorePreserved } from '../../core/attachmentRestoreGuard.ts'
import { appStorage, settingsAppStorage, flushPendingDesktopSnapshots, readDesktopBackupPair, DesktopStateStorage } from '../../data/persistentStorage.ts'
import { readBackupSnapshot } from '../../data/backupSnapshot.ts'
import { prepareDesktopRestorePairTrial } from '../../data/desktopRestorePairTrial.ts'
import { acquireRestoreWriterBarrier, sealRestoreLocalWrites } from '../../data/restoreWriterBarrier.ts'
import { listPreWipeBackups, readPreWipeBackup, type PreWipeBackupMeta } from '../../data/preWipeBackup.ts'
import { desktopBridge, desktopDatabaseStorage, desktopBackupNow, isElectronRuntime, desktopKeyRecoveryBridge } from '../../data/desktopBridge.ts'
import { Btn, Modal, inputCls, useToast } from '../components/ui.tsx'
import { DesktopKeyRecoveryCard } from '../components/DesktopKeyRecovery.tsx'
import { UnifiedDatabaseCard } from '../components/UnifiedDatabaseCard.tsx'
import { flushSecureStorageWrites, getDeviceSecret, isStorageSealed, setDeviceSecret, storageWriteGeneration } from '../../data/secureStorage.ts'
import { wrapSecretWithPassword, unwrapSecretWithPassword, parseKeyFile, keyFileName, type SecretKeyFile } from '../../core/secretTransfer.ts'
import { buildFullExportSheets, sheetsToExcelXml, sheetToCsv, downloadTextFile, exportFileName, type ExportSheet } from '../../core/fullExport.ts'
import { localIsoTimestamp, localDateTimeLabel, todayLocalIso } from '../../core/time.ts'
import { syncSliceAfterRestore } from '../../core/sync.ts'


export function BackupPage() {
  const { setup, backupIntervalMinutes, setBackupIntervalMinutes, lastHourlyBackupAt } = useAppStore()
  const deviceId = useAppStore((s) => s.deviceId)
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const fileRef2 = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<{ raw: string; summary: BackupSummary } | null>(null)
  const [confirmText, setConfirmText] = useState('')
  const [restorePin, setRestorePin] = useState('')
  const [restoringJson, setRestoringJson] = useState(false)
  const [partialRestoreWarning, setPartialRestoreWarning] = useState('')
  const restoringJsonRef = useRef(false)
  const [lastVerification, setLastVerification] = useState<{ at: string; bytes: number } | null>(null)
  /* 1.0.80 — نسخ تلقائية قبل تصفير بيانات فرع (IndexedDB، آخر 10) */
  const [preWipe, setPreWipe] = useState<PreWipeBackupMeta[]>([])
  useEffect(() => { let alive = true; void listPreWipeBackups().then((rows) => { if (alive) setPreWipe(rows) }); return () => { alive = false } }, [])
  const restorePreWipe = async (id: string) => {
    try {
      const raw = await readPreWipeBackup(id)
      if (!raw) throw new Error('نسخة ما قبل التصفير غير موجودة في هذا المتصفح')
      setPending({ raw, summary: summarizeBackup(parseBackup(raw)) })
      setConfirmText('')
    } catch (err) { toast.show((err as Error).message, 'error') }
  }
  const downloadPreWipe = async (row: PreWipeBackupMeta) => {
    try {
      const raw = await readPreWipeBackup(row.id)
      if (!raw) throw new Error('نسخة ما قبل التصفير غير موجودة في هذا المتصفح')
      downloadTextFile(backupFileName(setup.shopName, row.at), 'application/json', raw)
      toast.show(`نُزّلت نسخة ما قبل تصفير «${row.branchNameAr}» (${row.totalRows} سجلًا كانت ستُحذف)`)
    } catch (err) { toast.show((err as Error).message, 'error') }
  }

  /* ── v1.0.15 (المرحلة ⑤): نقل سر التشفير بين الأجهزة ── */
  const [keyExportOpen, setKeyExportOpen] = useState(false)
  const [keyImportOpen, setKeyImportOpen] = useState(false)
  const [keyPass, setKeyPass] = useState('')
  const [keyPass2, setKeyPass2] = useState('')
  const [keyImportPass, setKeyImportPass] = useState('')
  const [keyImportFile, setKeyImportFile] = useState<{ name: string; text: string; file: SecretKeyFile } | null>(null)
  const [keyImportShop, setKeyImportShop] = useState('')

  const exportSecretKey = async () => {
    try {
      if (keyPass.length < 6) throw new Error('كلمة السر 6 أحرف على الأقل')
      if (keyPass !== keyPass2) throw new Error('تأكيد كلمة السر غير مطابق')
      const file = await wrapSecretWithPassword({ secret: getDeviceSecret(), password: keyPass, shopName: setup.shopName })
      downloadTextFile(keyFileName(setup.shopName, file.createdAt), 'application/json', JSON.stringify(file, null, 2))
      toast.show('نُزّلت نسخة السر المغلّفة — انقلها مع ملف القاعدة واحفظ كلمة السر بعيداً عنها 🔑')
      setKeyExportOpen(false); setKeyPass(''); setKeyPass2('')
    } catch (err) { toast.show((err as Error).message, 'error') }
  }

  const importSecretKey = async () => {
    try {
      if (!keyImportFile) throw new Error('اختر ملف النسخة أولاً (.tkey.json)')
      const secret = await unwrapSecretWithPassword(keyImportFile.file, keyImportPass)
      setDeviceSecret(secret)
      toast.show(`استُورد سر «${keyImportShop || keyImportFile.file.shopName}» — يُعاد تشغيل التطبيق الآن لقراءة القاعدة به 🔑`)
      setKeyImportOpen(false)
      setTimeout(() => { window.location.reload() }, 2500)
    } catch (err) { toast.show((err as Error).message, 'error') }
  }

  const readBackupSource = async () => {
    // سجّل مخزني سطح المكتب قبل التصريف، وراقب الحالة الحية طوال الانتظار.
    const settings = settingsAppStorage(), data = appStorage()
    return readBackupSnapshot({
      settings, data,
      readPair: isElectronRuntime() ? readDesktopBackupPair : undefined,
      flush: () => isElectronRuntime() ? flushPendingDesktopSnapshots() : flushSecureStorageWrites('shopsys-data'),
      generation: storageWriteGeneration, sealed: isStorageSealed,
      subscribe: onChange => {
        const stopData = useRawDataStore.subscribe(onChange)
        const stopSettings = useAppStore.subscribe(onChange)
        return () => { stopData(); stopSettings() }
      },
    })
  }

  const verifyRoundTrip = async () => {
    try {
      const { appRaw, storeRaw } = await readBackupSource()
      const backup = buildBackup({ appState: appRaw ? JSON.parse(appRaw) : null, storeState: JSON.parse(storeRaw), appDataVersion: DATA_VERSION, shopName: setup.shopName })
      const serialized = JSON.stringify(backup)
      const restored = parseBackup(serialized)
      if (JSON.stringify(restored.data) !== JSON.stringify(backup.data)) throw new Error('فشل تطابق محتوى النسخة بعد قراءة JSON')
      setLastVerification(appRaw == null ? null : { at: localIsoTimestamp(), bytes: new Blob([serialized]).size })
      toast.show(appRaw == null ? 'نجح فحص صيغة النسخة وبصمتها، لكن الإعدادات غير موجودة — النسخة غير كاملة' : 'نجح فحص صيغة النسخة وبصمتها فقط — لم تُختبر الاستعادة', appRaw == null ? 'error' : undefined)
    } catch (err) { toast.show((err as Error).message, 'error') }
  }

  const download = async () => {
    try {
      // نقرأ الحالة المفكوكة من طبقة التخزين الفعلية؛ ملف JSON الاحتياطي نص عادي
      // وقابل للقراءة لمن يصل إليه، لكنه مستقل عن تنسيق لقطة SQLite المحلية.
      const { appRaw, storeRaw } = await readBackupSource()
      const backup = buildBackup({
        appState: appRaw ? JSON.parse(appRaw) : null,
        storeState: JSON.parse(storeRaw),
        appDataVersion: DATA_VERSION,
        shopName: setup.shopName,
      })
      const blob = new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = backupFileName(setup.shopName, backup.createdAt)
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 3000)
      toast.show(appRaw == null ? 'نُزّلت نسخة بيانات بلا إعدادات — غير مكتملة، راجع التخزين واحفظ الملف بأمان' : 'نُزّلت النسخة الاحتياطية — احفظها في مكان آمن 💾', appRaw == null ? 'error' : undefined)
    } catch (err) {
      toast.show((err as Error).message, 'error')
    }
  }

  const pickFile = (file: File | undefined) => {
    if (!file) return
    const reader = new FileReader()
    reader.onerror = () => toast.show('تعذّرت قراءة الملف', 'error')
    reader.onload = () => {
      try {
        const raw = String(reader.result)
        const backup = parseBackup(raw) // يتحقق من الصيغة والبصمة — يرمي لو تالف
        setPending({ raw, summary: summarizeBackup(backup) })
        setConfirmText('')
      } catch (err) {
        toast.show((err as Error).message, 'error')
      }
    }
    reader.readAsText(file)
  }

  const restore = async () => {
    if (!pending || restoringJsonRef.current || partialRestoreWarning) return
    restoringJsonRef.current = true
    setRestoringJson(true)
    let restoreWriteStarted = false
    let restoreComplete = false
    let unsubscribeData: (() => void) | undefined
    let unsubscribeApp: (() => void) | undefined
    let releaseWriterBarrier: (() => void) | undefined
    try {
      releaseWriterBarrier = await acquireRestoreWriterBarrier()
      if (isStorageSealed()) throw new Error('التخزين مختوم بعد استيراد المفتاح — أعد تشغيل التطبيق قبل الاستعادة')
      // ابدأ المراقبة قبل أي انتظار وقبل تثبيت المراجعات، ثم افحص الحراس
      // على الحالة الحية بعد التصريف. لا يثبت ذلك تطبيق إشعار أقدم لم يصل بعد.
      let liveChanged = false
      const generation = storageWriteGeneration()
      const observe = (next: unknown, previous: unknown) => {
        try { if (JSON.stringify(next) !== JSON.stringify(previous)) liveChanged = true } catch { liveChanged = true }
      }
      unsubscribeData = useRawDataStore.subscribe(observe)
      unsubscribeApp = useAppStore.subscribe(observe)
      const assertRestoreBasis = () => {
        if (isStorageSealed() || storageWriteGeneration() !== generation) throw new Error('تغير مفتاح التخزين أو خُتم أثناء الاستعادة')
        if (liveChanged) throw new Error('تغيرت البيانات أو الإعدادات أثناء الاستعادة')
      }
      if (isElectronRuntime() && useAppStore.getState().lanClient.enabled) throw new Error('أوقف وضع عميل الشبكة ثم أعد تشغيل البرنامج قبل استعادة النسخة المحلية')
      const dataStorage = appStorage(), appSettingsStorage = settingsAppStorage()
      let dataRestoreRevision: number | undefined
      let appRestoreRevision: number | undefined
      if (isElectronRuntime()) {
        if (!(dataStorage instanceof DesktopStateStorage) || !(appSettingsStorage instanceof DesktopStateStorage)) throw new Error('جسر التخزين الآمن للاستعادة غير متاح — لم تبدأ الكتابة')
        await flushPendingDesktopSnapshots()
        assertRestoreBasis()
        dataRestoreRevision = await dataStorage.prepareRestoreRevision('shopsys-data')
        appRestoreRevision = await appSettingsStorage.prepareRestoreRevision('shopsys-app')
        assertRestoreBasis()
      }
      const backup = parseBackup(pending.raw) // تحقق ثانٍ لحظة التنفيذ
      const unwrapPersisted = (value: unknown, live: Record<string, unknown>): Record<string, unknown> => {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('لقطة المتجر أو الإعدادات ليست كائناً صالحاً')
        const envelope = value as Record<string, unknown>
        const state = Object.hasOwn(envelope, 'state') ? envelope.state : envelope
        if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('حالة المتجر أو الإعدادات في النسخة غير صالحة')
        const record = state as Record<string, unknown>
        // عند إعادة الترطيب لا يُسمح للبيانات باستبدال إجراءات Zustand أو النموذج.
        for (const key of Object.keys(record)) {
          if (key === '__proto__' || key === 'prototype' || key === 'constructor' || typeof live[key] === 'function') throw new Error('النسخة تحتوي حقلاً محظوراً — لم تُستعد البيانات')
        }
        return { ...record }
      }
      const restoredStore = unwrapPersisted(backup.data.store, useRawDataStore.getState() as unknown as Record<string, unknown>)
      // النسخة بلا إعدادات تترك الإعدادات الحالية مكانها؛ فحص مرجع قيد إقفالها
      // يجب أن يستعمل السنوات الحية التي ستبقى، لا قائمة فارغة أو حقل بيانات قديم.
      const restoredApp = backup.data.app == null ? useAppStore.getState() as unknown as Record<string, unknown> : unwrapPersisted(backup.data.app, useAppStore.getState() as unknown as Record<string, unknown>)
      // مراجعة المزامنة 2026-12-15 (W-2): شريحة sync القديمة في النسخة تُلغي الاستعادة خلال دقيقة
      // (سحب فوقها). على جهاز مُزامَد نحتفظ باتصاله الحالي ونُعلّم المستعاد dirty؛ يُكتب في المغلف نفسه.
      if (backup.data.app != null) {
        const appEnvelope = backup.data.app as Record<string, unknown>
        const appEnvelopeState = (Object.hasOwn(appEnvelope, 'state') ? appEnvelope.state : appEnvelope) as Record<string, unknown>
        // إعداد الشبكة هوية تشغيل الجهاز الحالي، لا نستورد اتصال جهاز آخر.
        appEnvelopeState.lanClient = useAppStore.getState().lanClient
        appEnvelopeState.lanHost = useAppStore.getState().lanHost
        restoredApp.lanClient = appEnvelopeState.lanClient
        restoredApp.lanHost = appEnvelopeState.lanHost
        const fixedSync = syncSliceAfterRestore(useAppStore.getState().sync, appEnvelopeState.sync)
        if (fixedSync) { appEnvelopeState.sync = fixedSync; restoredApp.sync = fixedSync }
      }
      if (restoredApp.fiscalYears !== undefined && !Array.isArray(restoredApp.fiscalYears)) throw new Error('السنوات المالية في إعدادات النسخة غير صالحة — لم تُستعد البيانات')
      assertFiscalYearsPreserved(useAppStore.getState().fiscalYears, restoredApp.fiscalYears)
      const restoredYears = Array.isArray(restoredApp.fiscalYears) ? restoredApp.fiscalYears as { id: number; branchId?: number | null; status: 'open' | 'closed'; nameAr: string; startDate: string; endDate: string }[] : []
      const checkedStore: Record<string, unknown> = { ...restoredStore, fiscalYears: restoredYears }
      // الاستعادة لا تسقط التاريخ المحلي أو تغيّر هوية قيد دون مراجعة.
      // 1.0.80 — صفوف الفروع المُصفَّرة (سجل في المحلي أو في النسخة) لا تُقارن في حرّاس الاستعادة:
      // حذفها قرار موثَّق. استعادة نسخة أقدم من التصفير تعيد بيانات الفرع مع سجلها — وهذا تراجع صريح.
      // 1.0.80 — استعادة نسخة أقدم من تصفير فرع = تراجع صريح عن ذلك التصفير: يُوسَم كل سجل تصفير
      // محلي ليس في النسخة بـ rolledBack فلا يُعاد تطبيقه على بيانات الفرع المستعادة عند المزامنة التالية.
      const localWipes = (useRawDataStore.getState() as unknown as Record<string, unknown>).branchWipeRecords
      if (Array.isArray(localWipes) && localWipes.length && Array.isArray(restoredStore.branchWipeRecords)) {
        const inBackup = new Set((restoredStore.branchWipeRecords as { id: number }[]).map((r) => r.id))
        const rolledBackAt = new Date().toISOString()
        const undone = (localWipes as Record<string, unknown>[]).filter((r) => !inBackup.has(r.id as number)).map((r) => ({ ...r, rolledBack: true, rolledBackAt }))
        if (undone.length) restoredStore.branchWipeRecords = [...restoredStore.branchWipeRecords, ...undone]
      }
      const wipedRestore = new Set([...wipedBranchIds((useRawDataStore.getState() as unknown as Record<string, unknown>).branchWipeRecords), ...wipedBranchIds(checkedStore.branchWipeRecords)])
      const localJournal = (withoutWipedBranchRows({ journal: useRawDataStore.getState().journal }, wipedRestore).journal ?? []) as ReturnType<typeof useRawDataStore.getState>['journal']
      assertJournalHistoryPreserved(localJournal, withoutWipedBranchRows({ journal: checkedStore.journal }, wipedRestore).journal)
      assertJournalSnapshotSafe(checkedStore, restoredYears, todayLocalIso())
      // فوق الفحص الكامل للنسخة، امنع القيود المستجدة في الفترات المحلية
      // المقفلة؛ لا تُعاد قراءة كل التاريخ كأنه ترحيل جديد في السنة المقفلة.
      if (localJournal.length) assertJournalSnapshotSafe(checkedStore, restoredYears, todayLocalIso(), localJournal)
      if ('journal' in checkedStore) restoredStore.journal = checkedStore.journal
      // المقارنة قبل كتابة أي من المخزنين؛ لا نُسقط سجل حذف أو نحيي مشروعاً
      // بلا مراجعة. لا يحمي هذا الفحص استعادة ملف SQLite كاملة أو كاتباً متزامناً.
      const localForGuards = wipedRestore.size ? withoutWipedBranchRows(useRawDataStore.getState() as unknown as Record<string, unknown>, wipedRestore) : useRawDataStore.getState() as unknown as Record<string, unknown>
      const restoredForGuards = wipedRestore.size ? withoutWipedBranchRows(restoredStore, wipedRestore) : restoredStore
      assertProjectDeletionSnapshotSafe(localForGuards, restoredStore)
      assertContactHistoriesPreserved(localForGuards, restoredForGuards)
      assertDailyWorkHistoryPreserved(localForGuards, restoredForGuards)
      assertBondHistoryPreserved(localForGuards, restoredForGuards)
      assertLetterCountersPreserved(localForGuards, restoredStore)
      assertMaterialIssueHistoryPreserved(localForGuards, restoredForGuards)
      assertProjectDocumentHistoryPreserved(localForGuards, restoredForGuards)
      assertProjectSurveyHistoryPreserved(localForGuards, restoredForGuards)
      assertProjectFinancialHistoryPreserved(localForGuards, restoredForGuards)
      assertPayrollProjectHistoryPreserved(localForGuards, restoredForGuards)
      assertRestoreRecordsPreserved(localForGuards, restoredForGuards)
      assertAttachmentRestorePreserved(localForGuards, restoredForGuards)
      const storeEnvelope = backup.data.store as Record<string, unknown>
      const restoredPersistedStore = 'state' in storeEnvelope ? { ...storeEnvelope, state: restoredStore } : restoredStore
      /* v1.0.6: الكتابة عبر نفس طبقة التخزين التي يقرأ منها التطبيق عند الإقلاع —
         localStorage المباشر كان يكتب في المكان الخطأ في النسخة المثبتة (persist
         يقرأ من SQLite) فلا تنجح الاستعادة. الترقيم المتفائل في DesktopStateStorage
         يمنع أي حفظ متأخر من المتجر القديم من الكتابة فوق النسخة المستعادة. */
      assertRestoreBasis()
      if (isElectronRuntime()) {
        const bridge = desktopBridge()?.database
        const restorePair = bridge?.restoreSnapshotPair
        if (!bridge?.checkRestoreReady || !restorePair || !(appSettingsStorage instanceof DesktopStateStorage) || !(dataStorage instanceof DesktopStateStorage) || appRestoreRevision === undefined || dataRestoreRevision === undefined) throw new Error('جسر الاستعادة الذرية غير متاح — لم تبدأ الكتابة؛ حدّث نسخة سطح المكتب')
        if (!restorePin.trim()) throw new Error('أدخل الرقم السري لحساب يملك صلاحية النسخ الاحتياطي')
        if (!await bridge.checkRestoreReady()) throw new Error('تعذر تأكيد جاهزية الاستعادة')
        assertRestoreBasis()
        const appPayload = backup.data.app == null ? await appSettingsStorage.getItem('shopsys-app') : JSON.stringify(backup.data.app)
        if (appPayload == null) throw new Error('لقطة الإعدادات الحالية غير متاحة — لم تبدأ الاستعادة')
        await flushSecureStorageWrites()
        assertRestoreBasis()
        sealRestoreLocalWrites()
        const request = await prepareDesktopRestorePairTrial({ app: appSettingsStorage, data: dataStorage, appPayload, dataPayload: JSON.stringify(restoredPersistedStore), appRevision: appRestoreRevision, dataRevision: dataRestoreRevision, idempotencyKey: `restore:${crypto.randomUUID()}` })
        assertRestoreBasis()
        restoreWriteStarted = true
        const result = await restorePair({ userId: useRawDataStore.getState().currentUserId, pin: restorePin, request })
        setRestorePin('')
        if (!result.ok) { restoreWriteStarted = false; throw new Error(result.error) }
        // العملية الرئيسية تعيد تشغيل التطبيق كاملاً بعد الحفظ ولا تفك الحجز.
        restoreComplete = true
      } else {
        sealRestoreLocalWrites()
        restoreWriteStarted = true
        if (backup.data.app != null) { await appSettingsStorage.setItem('shopsys-app', JSON.stringify(backup.data.app)); assertRestoreBasis() }
        await dataStorage.setItem('shopsys-data', JSON.stringify(restoredPersistedStore))
        assertRestoreBasis()
        window.location.reload()
        restoreComplete = true
      }
    } catch (err) {
      if (restoreWriteStarted) {
        const warning = isElectronRuntime()
          ? `تعذر تأكيد الاستعادة أو إعادة التشغيل. قد تكون المعاملة اكتملت أو رُفضت؛ لا تتابع العمل أو تعِد المحاولة قبل إعادة تشغيل البرنامج ومراجعة النسخ والمخزنين. السبب: ${(err as Error).message}`
          : `تعذر تأكيد الاستعادة بعد بدء الكتابة. قد تكون الإعدادات أو البيانات قد تغيرت جزئياً؛ لا تتابع العمل أو تعِد المحاولة قبل مراجعة النسخ والمخزنين. حُظرت إجراءات المخزنين وطلبات الشبكة والمزامنة في هذه النافذة حتى إعادة تشغيلها، ولا يحمي ذلك النوافذ الأخرى أو المسارات التي تتجاوز الحارس. السبب: ${(err as Error).message}`
        setPartialRestoreWarning(warning)
        toast.show(warning, 'error')
      } else toast.show((err as Error).message, 'error')
    } finally {
      setRestorePin('')
      unsubscribeData?.()
      unsubscribeApp?.()
      // بعد بدء الكتابة، حتى الفشل قد يعني استعادة جزئية أو ردّاً مفقوداً.
      // لا نعيد تفعيل كتّاب هذه النافذة حتى إعادة تشغيلها ومراجعة البيانات.
      // لا يحجز هذا الحاجز النوافذ أو العمليات الأخرى ولا يجعل الكتابة ذرية.
      if (!restoreComplete && !restoreWriteStarted) releaseWriterBarrier?.()
      if (!restoreComplete) {
        restoringJsonRef.current = false
        setRestoringJson(false)
      }
    }
  }

  /* ─── التصدير الشامل (طلب المالك v1.0.6): Excel متعدد الأوراق + CSV لكل جدول ───
     يُبنى من المتجر الحي مباشرة — بلا قراءة تخزين — فلا يتأثر بفرق بيئة الويب/سطح المكتب */
  const [exportSheets, setExportSheets] = useState<ExportSheet[] | null>(null)
  /* ─── v1.0.8 (طلب المالك): مكان قاعدة البيانات + النسخ المزدوجة — سطح المكتب ─── */
  const storage = desktopDatabaseStorage()
  const [storageInfo, setStorageInfo] = useState<Awaited<ReturnType<NonNullable<typeof storage>['getStorageInfo']>> | null>(null)
  const [movingDb, setMovingDb] = useState(false)
  const [fileBackupBusy, setFileBackupBusy] = useState(false)
  const refreshStorage = async () => { if (storage) { try { setStorageInfo(await storage.getStorageInfo()) } catch { /* الجسر القديم */ } } }
  if (storage && storageInfo == null) void refreshStorage()
  /* ─── v1.0.9 (درع البيانات): استعادة نسخة قاعدة ملفية من المكانين — سطح المكتب ─── */
  type FileBackup = Awaited<ReturnType<NonNullable<typeof storage>['listFileBackups']>>[number]
  const [fileBackups, setFileBackups] = useState<FileBackup[] | null>(null)
  const [restoringPath, setRestoringPath] = useState<string | null>(null)
  const [confirmingPath, setConfirmingPath] = useState<string | null>(null)
  const refreshFileBackups = async () => {
    if (!storage) return
    try { setFileBackups(await storage.listFileBackups()) } catch { /* جسر قديم */ }
  }
  const restoreFileBackup = async (path: string) => {
    if (!storage) return
    setRestoringPath(path)
    try {
      // قبل الفحص الملفي، أرسل كتابات النافذة الحالية إلى SQLite؛ لا يقفل هذا النوافذ الأخرى.
      await flushPendingDesktopSnapshots()
      const result = await storage.restoreFileBackup(path)
      if (result.ok) toast.show('استُبدلت القاعدة بالنسخة المحددة — سيُعاد تشغيل التطبيق الآن ✓')
    } catch (err) {
      toast.show((err as Error).message, 'error')
      setRestoringPath(null); setConfirmingPath(null)
    }
  }
  const takeFileBackup = async () => {
    const backup = desktopBackupNow()
    if (!backup) return toast.show('النسخة الملفية متاحة في نسخة سطح المكتب فقط', 'error')
    setFileBackupBusy(true)
    try {
      // نصرف كتابات هذه النافذة أولاً؛ لا يغلق ذلك النوافذ الأخرى أو مسوداتها.
      await flushPendingDesktopSnapshots()
      const files = await backup()
      const locations = files.map((f) => f.split(/[\\/]/).slice(-2, -1)[0] + '/' + f.split(/[\\/]/).pop()).join(' و ')
      toast.show(files.length < 2 ? `حُفظت نسخة في مكان واحد فقط (${locations}) — راجع المكان الآخر واحتفظ بنسخة خارج الجهاز` : `أُخذت نسختان في مكانين (${locations}) — تحقق من وجود نسخة خارج الجهاز`, files.length < 2 ? 'error' : undefined)
      await refreshStorage()
    } catch (err) { toast.show((err as Error).message, 'error') } finally { setFileBackupBusy(false) }
  }
  const exportAll = () => {
    const sheets = buildFullExportSheets(useDataStore.getState() as unknown as Record<string, unknown>)
    setExportSheets(sheets)
    downloadTextFile(exportFileName(setup.shopName, 'export', 'xls', localIsoTimestamp()), 'application/vnd.ms-excel', sheetsToExcelXml(sheets))
    toast.show(`نُزّل ملف Excel شامل (${sheets.length} أوراق: أصناف/فواتير/قيود/أطراف…) ✓`)
  }
  const exportCsv = (sheet: ExportSheet) => {
    downloadTextFile(exportFileName(setup.shopName, sheet.nameAr.replace(/\s+/g, '-'), 'csv', localIsoTimestamp()), 'text/csv;charset=utf-8', sheetToCsv(sheet))
    toast.show(`نُزّل CSV «${sheet.nameAr}» (${sheet.rows.length} صفاً) ✓`)
  }

  // ملاحظة: selectors منفصلة — إرجاع كائن جديد كل تصيير يسبب حلقة لانهائية في zustand v5 (صفحة بيضاء)
  const itemsCount = useDataStore((s) => s.items.length)
  const salesCount = useDataStore((s) => s.sales.length)
  const journalCount = useDataStore((s) => s.journal.length)
  const counts = { items: itemsCount, sales: salesCount, journal: journalCount }
  const card = 'rounded-2xl bg-white dark:bg-card-dark border border-slate-200 dark:border-slate-800 p-5'

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* تنزيل نسخة */}
      <div className={`anim-up ${card} space-y-4`}>
        <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
          <DatabaseBackup size={17} className="text-slate-500" /> نسخة احتياطية كاملة
        </div>
        <div className="text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
          ملف واحد يحوي كل شيء: الأصناف، الفواتير، القيود، الأطراف، الإعدادات، والترخيص، وأي بيانات اعتماد محفوظة فيها —
          ببصمة تحقق تكشف التلف فقط ولا تشفّر المحتوى. ملف JSON نص عادي؛ أي شخص يحصل عليه يستطيع قراءة بياناتك،
          فاحفظه في مجلد محمي ولا تشاركه. النسخ اليومية إلى بوت التليجرام تُرسل فقط إذا فعّلتها.
        </div>
        <div className="grid grid-cols-3 gap-2 text-center text-[12px]">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3"><div className="font-black text-lg">{counts.items}</div><div className="text-slate-400">صنفاً</div></div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3"><div className="font-black text-lg">{counts.sales}</div><div className="text-slate-400">فاتورة بيع</div></div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3"><div className="font-black text-lg">{counts.journal}</div><div className="text-slate-400">قيداً</div></div>
        </div>
        <Btn onClick={download} className="w-full"><Download size={15} /> تنزيل نسخة احتياطية الآن</Btn>
        <Btn variant="ghost" onClick={() => { void verifyRoundTrip() }} className="w-full"><CheckCircle2 size={15}/> فحص صيغة النسخة وبصمتها</Btn>
        <div className="text-[11px] text-slate-500">الفحص لا يستعيد النسخة ولا يثبت سلامة البيانات أو اكتمالها. قد تتغير المخازن من نافذة أو جهاز آخر؛ احتفظ بنسخ مستقلة واختبر الاستعادة في بيئة معزولة.</div>
        {lastVerification && <div className="rounded-xl bg-emerald-500/10 p-3 text-xs text-emerald-700">آخر فحص صيغة وبصمة: {lastVerification.at.slice(0,16).replace('T',' ')} · حجم النسخة {lastVerification.bytes.toLocaleString('ar-EG')} بايت</div>}
      </div>

      <UnifiedDatabaseCard />

      {/* 1.0.80: نسخ تلقائية قبل تصفير بيانات فرع */}
      <div className={`anim-up ${card} space-y-3`} data-pre-wipe-card>
        <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
          <Eraser size={17} className="text-amber-500" /> نسخ ما قبل تصفير الفروع
        </div>
        <div className="text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
          قبل كل تصفير لبيانات فرع يُحفظ تلقائيًا في هذا المتصفح نسخة كاملة من النظام كله (تُحفظ آخر {10} نسخ).
          استعادة أحدها ترجع كل الفروع إلى لحظة ما قبل التصفير — أي تراجع صريح عن التصفير لا يُلغيه التزامن اللاحق.
          نزّلها إن أردت حفظها خارج الجهاز.
        </div>
        {preWipe.length === 0 ? (
          <div className="text-xs text-slate-400" data-pre-wipe-empty>لا نسخ ما قبل تصفير بعد.</div>
        ) : preWipe.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-2 text-[12px]" data-pre-wipe-backup={row.id}>
            <div className="text-slate-700 dark:text-slate-200">
              <b>{row.branchNameAr}</b> · {localDateTimeLabel(row.at)} · {row.totalRows} سجلًا · {Math.max(1, Math.round(row.bytes / 1024))} ك.ب
            </div>
            <div className="flex gap-1">
              <Btn variant="ghost" onClick={() => void downloadPreWipe(row)}>تنزيل</Btn>
              <Btn variant="soft" onClick={() => void restorePreWipe(row.id)} data-pre-wipe-restore={row.id}>استعادة…</Btn>
            </div>
          </div>
        ))}
      </div>

      {/* على سطح المكتب: مفتاح استرداد للقطات القديمة المشفرة فقط؛ نسخة المتصفح تستخدم سرها المحلي */}
      {desktopKeyRecoveryBridge() ? <DesktopKeyRecoveryCard deviceId={deviceId} /> : (
      <div className={`anim-up ${card} space-y-4`} style={{ animationDelay: '30ms' }}>
        <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
          <KeyRound size={17} className="text-amber-500" /> نقل سر التخزين المشفّر للمتصفح
        </div>
        <div className="text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
          هذه الميزة تخص نسخة المتصفح التي تحفظ البيانات مشفّرة في localStorage، ولا تخص قاعدة SQLite في نسخة سطح المكتب.
          صَدّر السر <b>مغلّفاً بكلمة مرور تختارها</b> وانقله مع بيانات المتصفح المشفّرة. كلمة المرور لا تُحفظ في التطبيق.
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Btn onClick={() => setKeyExportOpen(true)} className="w-full"><KeyRound size={15} /> تصدير نسخة السر بكلمة سر</Btn>
          <Btn variant="ghost" onClick={() => { setKeyImportFile(null); setKeyImportPass(''); setKeyImportShop(''); setKeyImportOpen(true) }} className="w-full"><Upload size={15} /> استيراد نسخة سر على هذا الجهاز</Btn>
        </div>
        <div className="text-[11px] text-slate-400 leading-relaxed">
          نسخة JSON الاحتياطية العادية تحتوي بيانات مقروءة ولا تحتاج هذا المفتاح. لا تستخدم سر المتصفح لفتح لقطات SQLite القديمة؛ لها ملف استرداد سطح المكتب ومفتاحها الأصلي.
        </div>
      </div>
      )}

      {/* جدولة النسخ التلقائي (طلب المالك) — لقطة مشفرة على الجهاز حسب الفاصل المختار */}
      <div className={`anim-up ${card} space-y-4 lg:col-span-2`} style={{ animationDelay: '40ms' }}>
        <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
          <CalendarClock size={17} className="text-violet-500" /> جدولة النسخ التلقائي
        </div>
        <div className="text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
          التطبيق يحتفظ بلقطات مساعدة مشفّرة داخل ملف تعريفه (حلقة من 3 لقطات — الأقدم يُستبدل) حسب الفاصل الذي تختاره.
          هذه ليست تشفيراً لقاعدة SQLite الرئيسية: لقطاتها الجديدة نصية ويمكن قراءتها ممن يصل إلى ملفات الجهاز. النسخة اليومية إلى تليجرام تُضبط من «بوت التليجرام».
        </div>
        <div className="flex flex-wrap gap-2">
          {BACKUP_INTERVAL_CHOICES.map((c) => (
            <button
              key={c.minutes}
              onClick={() => { setBackupIntervalMinutes(c.minutes); toast.show(`ستُؤخذ لقطة تلقائية ${c.labelAr} ✓`) }}
              className={`px-4 py-2.5 rounded-xl text-[12.5px] font-bold border-2 transition-all duration-200 hover:scale-[1.02] ${
                backupIntervalMinutes === c.minutes
                  ? 'border-violet-500/50 bg-violet-500/10 text-violet-700 dark:text-violet-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-400'
              }`}
            >
              {c.labelAr}
            </button>
          ))}
        </div>
        <div className="text-[11px] text-slate-400">
          {lastHourlyBackupAt
            ? <>آخر لقطة تلقائية: <b dir="ltr">{localDateTimeLabel(lastHourlyBackupAt)}</b></>
            : 'لم تُؤخذ لقطة تلقائية بعد — تُؤخذ الأولى خلال دقائق من فتح التطبيق'}
        </div>
      </div>

      {/* تصدير شامل — Excel وCSV (طلب المالك v1.0.6) */}
      <div className={`anim-up ${card} space-y-4`} style={{ animationDelay: '60ms' }}>
        <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
          <FileSpreadsheet size={17} className="text-emerald-600" /> تصدير شامل للبيانات — Excel وCSV
        </div>
        <div className="text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
          ملف Excel واحد يفتح بكل الجداول أوراقاً منفصلة (أصناف، عملاء، موردون، فواتير البيع
          والشراء، قيود اليومية، الخزائن، المخازن، الفروع، الرواتب، السلف، العمولات، السندات) —
          أو نزّل أي جدول منفرداً بصيغة CSV بترميز عربي سليم. المبالغ بالوحدة الكاملة (جنيه) لا بالقروش.
        </div>
        <Btn onClick={exportAll} className="w-full !bg-emerald-600 hover:!bg-emerald-700"><FileSpreadsheet size={15} /> تنزيل Excel شامل (كل الجداول)</Btn>
        <div className="flex flex-wrap gap-2">
          {(exportSheets ?? []).map((sheet) => (
            <button
              key={sheet.nameAr}
              onClick={() => exportCsv(sheet)}
              className="px-3 py-2 rounded-xl text-[11.5px] font-bold border border-slate-200 dark:border-slate-700 text-slate-500 hover:border-emerald-400 hover:text-emerald-600 transition-colors flex items-center gap-1.5"
            >
              <FileText size={12} /> {sheet.nameAr} ({sheet.rows.length})
            </button>
          ))}
          {!exportSheets && <div className="text-[11px] text-slate-400">اضغط «تنزيل Excel شامل» أولاً لتظهر أزرار CSV لكل جدول</div>}
        </div>
        <div className="text-[11px] text-slate-400 leading-relaxed">
          تصدير تشغيلي للمحاسبة والمخزون — لا يشمل الحقول السرية (بصمات الدخول والترخيص).
          للنسخ الكاملة القابلة للاستعادة استخدم «نسخة احتياطية كاملة» أعلاه.
        </div>
      </div>

      {/* v1.0.8: مكان القاعدة والنسخ المزدوجة (طلب المالك) — سطح المكتب فقط */}
      {isElectronRuntime() && (
        <div className={`anim-up ${card} space-y-4 lg:col-span-2`} style={{ animationDelay: '50ms' }}>
          <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <HardDrive size={17} className="text-sky-600" /> مكان قاعدة البيانات والنسخ الاحتياطية
          </div>

          <div className="rounded-2xl border-2 border-amber-400/40 bg-amber-500/[0.06] p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-amber-700 dark:text-amber-400">
              <ShieldAlert size={15} /> تحذير مهم — اقرأه بعناية
            </div>
            <div className="text-[12px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-1.5">
              <div>• قاعدة البيانات على <b>قرص C</b> مع الويندوز: <b>فرمتة الويندوز أو إعادة تهيئته = فقدان كل بياناتك</b>. يُنصح بشدة باختيار مكان على قرص آخر (D أو E أو فلاشة خارجية تبقى موصولة).</div>
              <div>• النسخ الاحتياطية تُحفظ تلقائياً في <b>مكانين مختلفين</b>:
                <b> الأول</b> بجوار القاعدة نفسها{storageInfo ? <> (<span dir="ltr" className="text-[11px]">{storageInfo.dbPath.split(/[\\/]/).slice(0, -1).join(' \\ ')}</span>)</> : null}،
                و<b>الثاني</b> في{storageInfo ? <> <span dir="ltr" className="text-[11px]">{storageInfo.secondaryBackupDir}</span></> : ' مجلد المستندات (Tahakom-Backups)'}.
              </div>
              <div>• <b>ضياع النسخ الاحتياطية أو القاعدة مسؤوليتك الكاملة</b> — احرص على حفظ نسخة خارج الجهاز (فلاشة/سحابة) من زر التنزيل أعلاه، فلا يمكن استعادة بيانات لا نسخة منها.</div>
            </div>
          </div>

          {storageInfo?.secondaryUnavailable && (
            <div role="alert" className="rounded-xl border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              مكان النسخة الاحتياطية المخصص غير متاح أو غير آمن. يظهر المكان الافتراضي مؤقتاً، ولا يُعد بديلاً ناجحاً عن موقعك المخصص؛ أوصل الموقع وراجع نسخك.
            </div>
          )}

          {storageInfo?.collectionMirrorsDeferred && (
            <div role="alert" className="rounded-xl border border-amber-400 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              تحديث جداول المرايا مؤجّل لتعذر التحقق من ملكية بيانات قديمة. يستمر حفظ بيانات التطبيق في اللقطات؛ لا تعتمد على المرايا للتقارير أو الترحيل ولا تحذف علامة التأجيل يدويًا. احتفظ بنسخك الاحتياطية واطلب مراجعة البيانات قبل إعادة بناء المرايا.
            </div>
          )}

          {storageInfo && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3.5">
                <div className="text-[11px] text-slate-400 mb-1">مكان القاعدة الحالي {storageInfo.isCustom ? '(مخصص)'  : '(الافتراضي — على قرص الويندوز ⚠️)'}</div>
                <div dir="ltr" className="text-[11.5px] font-bold text-slate-700 dark:text-slate-200 break-all">{storageInfo.dbPath}</div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3.5">
                <div className="text-[11px] text-slate-400 mb-1">النسخة الاحتياطية الثانية {storageInfo.secondaryIsDefault ? '(الافتراضي — المستندات)' : '(مكانك المخصص)'}</div>
                <div dir="ltr" className="text-[11.5px] font-bold text-slate-700 dark:text-slate-200 break-all">{storageInfo.secondaryBackupDir}</div>
              </div>
            </div>
          )}

          {storageInfo && (
            <div className="text-[11px] text-slate-400">
              {storageInfo.lastFileBackupAt
                ? <>آخر نسخة ملفية تلقائية: <b dir="ltr">{localDateTimeLabel(storageInfo.lastFileBackupAt)}</b> — تُؤخذ تلقائياً مرة يومياً عند فتح التطبيق.</>
                : 'تُؤخذ نسخة ملفية تلقائية مرة يومياً عند فتح التطبيق (في المكانين معاً).'}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Btn variant="ghost" onClick={takeFileBackup} disabled={fileBackupBusy}>
              <DatabaseBackup size={15} /> {fileBackupBusy ? 'جارٍ أخذ النسخة…' : 'نسخة ملفية فورية في المكانين'}
            </Btn>
            {storage && (
              <>
                <Btn variant="ghost" disabled={movingDb} onClick={async () => {
                  setMovingDb(true)
                  try {
                    const result = await storage.chooseDbLocation()
                    if (result.ok && result.restarting) {
                      toast.show(`نُقلت القاعدة إلى المكان الجديد — سيُعاد تشغيل التطبيق الآن ✓`)
                      setTimeout(() => window.location.reload(), 1500)
                    } else if (!result.ok && result.error) toast.show(result.error, 'error')
                  } catch (err) { toast.show((err as Error).message, 'error') } finally { setMovingDb(false) }
                }}>
                  <FolderOpen size={15} /> تغيير مكان قاعدة البيانات…
                </Btn>
                <Btn variant="ghost" onClick={async () => {
                  try {
                    const result = await storage.chooseSecondaryBackupDir()
                    if (result.ok && result.dir) { toast.show(`مكان النسخة الثانية الآن: ${result.dir} ✓`); await refreshStorage() }
                  } catch (err) { toast.show((err as Error).message, 'error') }
                }}>
                  <FolderOpen size={15} /> تغيير مكان النسخة الثانية…
                </Btn>
              </>
            )}
          </div>
          <div className="text-[11px] text-slate-400 leading-relaxed">
            تغيير مكان القاعدة: اختر مجلداً لا يحتوي ملف shopsys.db أو ملفاته المرافقة. يُغلق الاتصال وتُفحص نسخة SQLite قبل تغيير المسار؛ يبقى الأصل، ثم يُعاد تشغيل التطبيق.
          </div>
        </div>
      )}

      {/* v1.0.9: استعادة نسخة قاعدة ملفية — سيناريو الويندوز الجديد/القاعدة التالفة */}
      {storage && (
        <div className={`anim-up ${card} space-y-4`} style={{ animationDelay: '70ms' }}>
          <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
            <History size={17} className="text-violet-600" /> استعادة نسخة قاعدة كاملة (من النسخ الملفية)
          </div>
          <div className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
            عند تلف القاعدة أو تثبيت الويندوز من جديد: هذه نسخ القاعدة الكاملة المحفوظة تلقائياً ويدوياً في المكانين —
            اختر نسخة لتستعيد <b>كل شيء كما كان في لحظتها</b> (أصناف، فواتير، حسابات، إعدادات).
          </div>
          <div className="rounded-2xl border-2 border-amber-400/40 bg-amber-500/[0.06] p-3.5 text-[12px] text-slate-600 dark:text-slate-300">
            ⚠️ الاستعادة <b>تستبدل بياناتك الحالية بالكامل</b> بحالة النسخة المختارة، ثم يُعاد تشغيل التطبيق تلقائياً.
            يحاول التطبيق حفظ نسخة أمان من القاعدة الحالية قبل الاستبدال؛ لا يضمن ذلك حفظ التغييرات المعلّقة في كل النوافذ. يرفض إسقاط بعض الأدلة المحلية المحفوظة كقيود اليومية والفترات وأرقام المستندات وأحداث التدقيق وسجلات الحذف، لكن الفحص ليس شاملاً ولا يحمي التغييرات غير المحفوظة أو الأجهزة الأخرى. قد تُرفض نسخة قديمة وتحتاج مراجعة أو استرداداً منفصلاً؛ احفظ نسخة مستقلة وأغلق النوافذ وراجع البيانات.
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn variant="ghost" onClick={() => { void refreshFileBackups() }}>
              <CalendarClock size={15} /> {fileBackups ? 'تحديث القائمة' : 'عرض النسخ المتاحة'}
            </Btn>
          </div>
          {fileBackups && fileBackups.length === 0 && (
            <div className="text-[12px] text-slate-400">لا توجد نسخ ملفية بعد — تُؤخذ أول نسخة تلقائية عند فتح التطبيق يومياً، أو خذها الآن بزر «نسخة ملفية فورية» أعلاه.</div>
          )}
          {fileBackups && fileBackups.length > 0 && (
            <div className="space-y-1.5 max-h-72 overflow-y-auto pl-1">
              {fileBackups.slice(0, 12).map((b) => (
                <div key={b.path} className={`flex flex-wrap items-center gap-2 justify-between rounded-xl border p-2.5 ${confirmingPath === b.path ? 'border-amber-400 bg-amber-500/[0.07]' : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50'}`}>
                  <div className="text-[12px] leading-relaxed">
                    <b dir="ltr">{localDateTimeLabel(b.at)}</b>
                    <span className="text-slate-400"> · {b.kind} · {b.where} · {(b.size / 1024).toFixed(0)} ك.ب</span>
                  </div>
                  {confirmingPath === b.path ? (
                    <div className="flex gap-1.5">
                      <Btn variant="danger" disabled={restoringPath === b.path} onClick={() => { void restoreFileBackup(b.path) }}>
                        {restoringPath === b.path ? 'جارٍ…' : 'متأكد — استبدل بياناتي الحالية'}
                      </Btn>
                      <Btn variant="ghost" disabled={restoringPath === b.path} onClick={() => setConfirmingPath(null)}>إلغاء</Btn>
                    </div>
                  ) : (
                    <Btn variant="ghost" disabled={restoringPath === b.path} onClick={() => setConfirmingPath(b.path)}>
                      <Upload size={14} /> استعادة
                    </Btn>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* استعادة */}
      <div className={`anim-up ${card} space-y-4`} style={{ animationDelay: '80ms' }}>
        <div className="font-extrabold text-slate-800 dark:text-white flex items-center gap-2">
          <Upload size={17} className="text-slate-500" /> استعادة من نسخة
        </div>

        {partialRestoreWarning && <div role="alert" className="rounded-xl border border-rose-500 bg-rose-500/10 p-3 text-sm font-bold text-rose-700">{partialRestoreWarning}</div>}
        {!pending ? (
          <>
            <div className="text-[12.5px] text-slate-500 dark:text-slate-400 leading-relaxed">
              اختر ملف نسخة — سنعرض محتواها أولاً ولن يتغير شيء قبل تأكيدك الصريح.
            </div>
            <button
              onClick={() => fileRef.current?.click()}
              className="w-full rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-600 p-8 text-center text-slate-400 hover:border-brand-400 hover:text-brand-500 transition-colors"
            >
              <FileJson size={28} className="mx-auto mb-2" />
              <div className="text-[13px] font-bold">اضغط لاختيار ملف النسخة (.json)</div>
            </button>
            <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
          </>
        ) : (
          <div className="space-y-3">
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.05] p-4">
              <div className="flex items-center gap-1.5 text-[12px] font-bold text-emerald-600 mb-2"><CheckCircle2 size={14} /> نسخة سليمة — البصمة مطابقة</div>
              <div className="grid grid-cols-2 gap-y-1 text-[12.5px]">
                <span className="text-slate-400">المحل</span><b>{pending.summary.shopName || '—'}</b>
                <span className="text-slate-400">التاريخ</span><b dir="ltr">{localDateTimeLabel(pending.summary.createdAt)}</b>
                <span className="text-slate-400">الأصناف</span><b>{pending.summary.items}</b>
                <span className="text-slate-400">فواتير البيع</span><b>{pending.summary.sales}</b>
                <span className="text-slate-400">فواتير الشراء</span><b>{pending.summary.purchases}</b>
                <span className="text-slate-400">القيود</span><b>{pending.summary.journalEntries}</b>
                <span className="text-slate-400">العملاء</span><b>{pending.summary.customers}</b>
              </div>
            </div>

            <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.05] p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-[12px] font-bold text-rose-600"><AlertTriangle size={14} /> الاستعادة تستبدل كل البيانات الحالية نهائياً</div>
              <div className="text-[11.5px] text-slate-500">للاستمرار اكتب: <b className="text-rose-600">استبدال</b></div>
              <input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-800 bg-transparent text-[13px] outline-none focus:border-rose-500"
                placeholder="اكتب هنا…"
              />
              {isElectronRuntime() && <label className="block text-[11.5px] text-slate-500">الرقم السري لحسابك المخوّل بالنسخ الاحتياطي
                <input type="password" autoComplete="off" value={restorePin} onChange={(event) => setRestorePin(event.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-rose-300 dark:border-rose-800 bg-transparent text-[13px]" />
              </label>}
            </div>

            <div className="flex gap-2">
              <Btn variant="ghost" disabled={restoringJson} onClick={() => setPending(null)} className="flex-1">إلغاء</Btn>
              <Btn onClick={restore} disabled={restoringJson || !!partialRestoreWarning || confirmText.trim() !== 'استبدال'} className="flex-1 !bg-rose-600 hover:!bg-rose-700">{restoringJson ? 'جارٍ الاستعادة…' : 'استعادة الآن'}</Btn>
            </div>
          </div>
        )}
      </div>
      {/* مودال تصدير نسخة السر (v1.0.15) */}
      <Modal open={keyExportOpen} onClose={() => setKeyExportOpen(false)} title="🔑 تصدير نسخة السر المغلّفة بكلمة سر">
        <div className="space-y-3">
          <div className="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">
            الملف الناتج يحمل سر التشفير مغلفاً (PBKDF2 بـ250 ألف دورة + AES-256-GCM) — لا يُفتح إلا بكلمة السر نفسها.
            استخدمها على جهاز الاستيراد نفسه.
          </div>
          <label className="block text-[11px] font-bold text-slate-500">كلمة السر (6 أحرف على الأقل)
            <input type="password" className={`${inputCls} mt-1`} value={keyPass} onChange={(e) => setKeyPass(e.target.value)} placeholder="اختر كلمة سر قوية" autoComplete="new-password" />
          </label>
          <label className="block text-[11px] font-bold text-slate-500">تأكيد كلمة السر
            <input type="password" className={`${inputCls} mt-1`} value={keyPass2} onChange={(e) => setKeyPass2(e.target.value)} placeholder="أعد كتابتها" autoComplete="new-password" />
          </label>
          <Btn className="w-full" onClick={() => { void exportSecretKey() }}><Download size={15} /> تنزيل ملف السر (.tkey.json)</Btn>
        </div>
      </Modal>

      {/* مودال استيراد نسخة السر (v1.0.15) */}
      <Modal open={keyImportOpen} onClose={() => setKeyImportOpen(false)} title="🔑 استيراد نسخة سر إلى هذا الجهاز">
        <div className="space-y-3">
          <div className="rounded-xl bg-amber-500/10 p-3 text-[11.5px] text-amber-700 dark:text-amber-300 leading-relaxed">
            ⚠️ الاستيراد يستبدل سر هذا الجهاز بسر النسخة ويُعيد تشغيل التطبيق — البيانات الحالية على هذا الجهاز
            (المشفرة بسره القديم) لن تُقرأ بعده. استخدمه فقط على جهاز جديد عليه قاعدة منقولة من الجهاز الأصلي.
          </div>
          <input
            ref={fileRef2}
            type="file"
            accept=".json,.tkey,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (!f) return
              void f.text().then((text) => {
                try {
                  const file = parseKeyFile(text)
                  setKeyImportFile({ name: f.name, text, file })
                  setKeyImportShop(file.shopName)
                  toast.show(`قُرئ ملف سر «${file.shopName}» — أدخل كلمته`)
                } catch (err) { toast.show((err as Error).message, 'error') }
              })
            }}
          />
          <Btn variant="ghost" className="w-full" onClick={() => fileRef2.current?.click()}><Upload size={15} /> {keyImportFile ? `الملف: ${keyImportFile.name} (${keyImportShop})` : 'اختر ملف النسخة (.tkey.json)'}</Btn>
          <label className="block text-[11px] font-bold text-slate-500">كلمة سر الملف
            <input type="password" className={`${inputCls} mt-1`} value={keyImportPass} onChange={(e) => setKeyImportPass(e.target.value)} placeholder="كلمة السر التي صُدر بها" autoComplete="off" />
          </label>
          <Btn className="w-full !bg-amber-600 hover:!bg-amber-700 !text-white" onClick={() => { void importSecretKey() }} disabled={!keyImportFile}><KeyRound size={15} /> استيراد السر وإعادة التشغيل</Btn>
        </div>
      </Modal>
    </div>
  )
}
