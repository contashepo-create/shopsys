/**
 * 1.0.80 (2026-12-09) — نسخة احتياطية تلقائية قبل تصفير بيانات فرع.
 * وعد للمالك: «نسخة احتياطية قبل التنفيذ دائمًا». تُبنى النسخة بصيغة النسخة الاحتياطية
 * المعتمدة (buildBackup + بصمة djb2) من الحالة الحية **قبل** أي حذف، وتُحفظ في IndexedDB
 * (حصّته أكبر من localStorage) في سجلٍ محدود بآخر PRE_WIPE_BACKUP_LIMIT نسخ (يُطرح الأقدم).
 * عند غياب IndexedDB (الاختبارات/بيئات بلا دعم) تُحفظ في ذاكرة الجلسة. وفي نسخة سطح المكتب
 * يُستدعى أيضًا نسخ ملف SQLite الفوري في مجلد النسخ (تحسين لا يمنع التصفير لو فشل).
 * تعاد أي نسخة من صفحة «النسخ الاحتياطي» عبر مسار الاستعادة المعتمد نفسه (بصمة + تأكيد).
 */
import { buildBackup, type BackupFile } from '../core/backup.ts'
import { desktopBackupNow } from './desktopBridge.ts'

export interface PreWipeBackupMeta {
  id: string
  /** طابع ISO محلي لوقت الإنشاء. */
  at: string
  branchId: number
  branchNameAr: string
  /** عدد السجلات التي كانت ستُحذف (حسب معاينة التصفير). */
  totalRows: number
  bytes: number
}
export interface PreWipeBackup extends PreWipeBackupMeta {
  raw: string
}

export const PRE_WIPE_BACKUP_LIMIT = 10
const DB_NAME = 'shopsys-pre-wipe-backups'
const STORE = 'backups'
/* احتياط لبيئات بلا IndexedDB (jsdom) — يضمن أن الوعد «نسخة قبل التنفيذ» لا يتعطل تقنيًا. */
const memoryBackups = new Map<string, PreWipeBackup>()

/**
 * null تعني «لا IndexedDB في هذه البيئة» وحدها (الاختبارات/الويب بلا دعم) — وهو ما يبيح
 * احتياط الذاكرة. أما وجوده وتعذّر فتحه (قاعدة تالفة · حجب اتصال آخر · استثناء) فخطأ
 * يُرمى: النسخة لم تُحفظ فعلًا، والوعد «لا تصفير بلا نسخة» يقتضي منع التصفير.
 */
function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const fail = (stage: string) => reject(new Error(`فشل حفظ النسخة الاحتياطية في قاعدة التخزين (فتح القاعدة: ${stage})`))
    let request: IDBOpenDBRequest
    try { request = indexedDB.open(DB_NAME, 1) } catch { fail('استثناء'); return }
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' }) }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => fail('خطأ الفتح')
    request.onblocked = () => fail('اتصال آخر يحجب القاعدة')
  })
}

/**
 * null تعني «لا IndexedDB في هذه البيئة» وحدها. أما فشل المعاملة بعد فتح القاعدة
 * (حصة/عطل/إجهاض) فخطأ يُرمى: النسخة لم تُحفظ فعلًا، والوعد «لا تصفير بلا نسخة»
 * يقتضي منع التصفير لا السقوط إلى الذاكرة.
 */
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise<T | null>((resolve, reject) => {
    const fail = (stage: string) => { db.close(); reject(new Error(`فشل حفظ النسخة الاحتياطية في قاعدة التخزين (${stage})`)) }
    let tx: IDBTransaction
    try { tx = db.transaction(STORE, mode) } catch { fail('فتح المعاملة'); return }
    let store: IDBObjectStore
    try { store = tx.objectStore(STORE) } catch { fail('فتح السجل'); return }
    let result: T | null = null
    try { const request = run(store); if (request) request.onsuccess = () => { result = request.result } } catch { fail('الكتابة'); return }
    tx.oncomplete = () => { db.close(); resolve(result) }
    tx.onerror = () => fail('خطأ المعاملة')
    tx.onabort = () => fail('إجهاض المعاملة')
  })
}

const sortDesc = (rows: PreWipeBackupMeta[]) => rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
const meta = ({ raw: _raw, ...rest }: PreWipeBackup): PreWipeBackupMeta => rest

/** يبني النسخة من الحالة الحية ويحفظها؛ يرمي لو تعذّر الحفظ فيُمنع التصفير (لا تصفير بلا نسخة). */
export async function createPreWipeBackup(args: {
  appState: unknown
  storeState: unknown
  appDataVersion: number
  shopName: string
  branchId: number
  branchNameAr: string
  totalRows: number
  now?: string
}): Promise<PreWipeBackupMeta> {
  const at = args.now ?? new Date().toISOString()
  const backup: BackupFile = buildBackup({ appState: args.appState, storeState: args.storeState, appDataVersion: args.appDataVersion, shopName: args.shopName, now: at })
  const raw = JSON.stringify(backup)
  const entry: PreWipeBackup = { id: `pre-wipe-${args.branchId}-${at}`, at, branchId: args.branchId, branchNameAr: args.branchNameAr, totalRows: args.totalRows, bytes: new Blob([raw]).size, raw }
  // نتيجة put = مفتاح السجل؛ null تعني هنا حصرًا «لا IndexedDB» (وإلا لَمَيزنا نجاح الكتابة عن غيابه)
  const stored = await withStore<IDBValidKey>('readwrite', (store) => store.put(entry))
  if (stored === null) {
    /* لا IndexedDB: ذاكرة الجلسة (مع طرح الأقدم) — والنسخة قابلة للتنزيل من صفحة النسخ */
    memoryBackups.set(entry.id, entry)
    const ordered = sortDesc([...memoryBackups.values()])
    for (const old of ordered.slice(PRE_WIPE_BACKUP_LIMIT)) memoryBackups.delete(old.id)
  } else {
    // طرح الأقدم تحسين للمخزن: فشله لا يُسقط نسخة حُفظت فعلًا
    try {
      const all = await listPreWipeBackups()
      for (const old of all.slice(PRE_WIPE_BACKUP_LIMIT)) await withStore('readwrite', (store) => { store.delete(old.id) })
    } catch { /* تبقى النسخ القديمة إلى الجولة التالية */ }
  }
  /* سطح المكتب: نسخة ملفية فورية لقاعدة SQLite في مجلد النسخ — تحسين لا يوقف التصفير */
  const desktopBackup = desktopBackupNow()
  if (desktopBackup) { try { await desktopBackup() } catch { /* التحسين اختياري */ } }
  return meta(entry)
}

/** قائمة النسخ المحفوظة (الأحدث أولًا) بلا محتوى الملف. */
export async function listPreWipeBackups(): Promise<PreWipeBackupMeta[]> {
  const rows = await withStore<PreWipeBackup[]>('readonly', (store) => store.getAll() as IDBRequest<PreWipeBackup[]>).catch(() => null)
  if (rows === null) return sortDesc([...memoryBackups.values()].map(meta))
  return sortDesc(rows.map(meta))
}

/** محتوى النسخة كنص JSON (صيغة buildBackup) — أو null لو غير موجودة. */
export async function readPreWipeBackup(id: string): Promise<string | null> {
  const row = await withStore<PreWipeBackup>('readonly', (store) => store.get(id) as IDBRequest<PreWipeBackup>).catch(() => null)
  if (row === null || row === undefined) return memoryBackups.get(id)?.raw ?? null
  return row.raw
}

/** اختبارات فقط: تفريغ احتياط الذاكرة. */
export function clearPreWipeBackupsForTests(): void { memoryBackups.clear() }
