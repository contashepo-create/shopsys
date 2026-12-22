/** فحص محدود قبل حذف نسخ سابقة؛ لا يمنع الاحتفاظ بنسخة خام للمراجعة. */
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { linkSync, lstatSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { assertCompatibleSchema } from './sqlite/storage.ts'
import { verifyJournalLineProjections } from './sqlite/journalLinesProjection.ts'
import { filesToPrune, type FileStamp } from './storagePolicy.ts'
import { assertBackupRestoreHistory } from './fileRestoreHistory.ts'
import { fingerprintRestoreFile } from './fileRestoreStage.ts'

/** لا يثبت اكتمال اللقطة أو سلامة المرفقات أو صحة المحاسبة. */
export function inspectBackupForRetention(path: string): { ok: boolean; message: string } {
  let db: Database.Database | null = null
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
    return db.transaction(() => {
      if (db!.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('فحص SQLite')
      assertCompatibleSchema(db!)
      verifyJournalLineProjections(db!)
      const table = db!.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='journal_line_projection_state'").get()
      if (table && db!.prepare("SELECT 1 FROM journal_line_projection_state WHERE status <> 'complete' LIMIT 1").get()) throw new Error('أسطر يومية غير قابلة للتحليل')
      return { ok: true, message: 'اجتاز الفحوص المحدودة' }
    })()
  } catch {
    // لا نُخرج حمولة أو سجلات خاصة في الرسالة أو سجل التشغيل.
    return { ok: false, message: 'تعذر إثبات اتساق المخطط وأدلة أسطر اليومية في النسخة' }
  } finally { db?.close() }
}

/** تحتفظ بالنسخة المنشورة ولو كانت ساعة الجهاز متراجعة، وبعدد keep إجمالاً. */
export function backupsToPrune<T extends FileStamp>(files: readonly T[], keep: number, publishedPath: string): T[] {
  if (!Number.isSafeInteger(keep) || keep < 1 || files.filter(file => file.path === publishedPath).length !== 1) throw new Error('سياسة الاحتفاظ أو النسخة الجديدة غير صالحة — لم تُحذف النسخ')
  return filesToPrune(files.filter(file => file.path !== publishedPath), keep - 1)
}

/**
 * تُحفظ النسخة الخام باسم لا تنظر إليه آليات استرداد .db الآلية. لا ننشر
 * اسم .db ولا نسمح بالتدوير حتى يجتاز الملف فحوصه؛ فشل الفحص يُبقيه للمراجعة.
 */
export async function createRetentionCheckedBackup(
  destination: string,
  copy: (reviewPath: string) => Promise<void>,
  signal?: AbortSignal,
): Promise<{ ok: boolean; path: string; message: string }> {
  signal?.throwIfAborted()
  const reviewPath = `${destination}.${randomUUID()}.review`
  await copy(reviewPath)
  // النسخ الأصلي قد لا يدعم الإلغاء؛ بعد مهلة الإغلاق نُبقي الخام
  // للمراجعة ولا ننشره أو نسمح للمتصل بتدوير النسخ القديمة.
  signal?.throwIfAborted()
  const health = inspectBackupForRetention(reviewPath)
  if (!health.ok) return { ...health, path: reviewPath }
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { lstatSync(destination + suffix) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    throw new Error(`الوجهة أو ملفاتها موجودة — النسخة الخام محفوظة للمراجعة: ${reviewPath}`)
  }
  signal?.throwIfAborted()
  try { linkSync(reviewPath, destination) } catch (error) {
    throw new Error(`تعذّر نشر النسخة حصرياً — النسخة الخام محفوظة للمراجعة: ${reviewPath}`, { cause: error })
  }
  // إن تعذر حذف رابط المراجعة فاسم .db ما زال مستقلاً، ولا نمس الأصل.
  try { unlinkSync(reviewPath) } catch { /* تبقى نسخة مراجعة إضافية */ }
  return { ...health, path: destination }
}

/** يتحقق من اختلاف المجلدين فقط؛ لا يثبت استقلال الأقراص. */
export function backupDestinationsDistinct(dirs: readonly string[]): boolean {
  if (dirs.length !== 2) return false
  try {
    const [a, b] = dirs.map(path => ({ real: realpathSync(path), stat: statSync(path) }))
    if (!a.stat.isDirectory() || !b.stat.isDirectory()) return false
    const normalize = (path: string) => process.platform === 'win32' ? path.toLowerCase() : path
    if (normalize(a.real) === normalize(b.real)) return false
    if (a.stat.ino && b.stat.ino && a.stat.dev === b.stat.dev && a.stat.ino === b.stat.ino) return false
    return true
  } catch { return false }
}

/** لا يبدأ تقليم أي وجهة في دفعة جزئية أو متدهورة. */
export function mayPruneBackupBatch(verified: number, expected: number, degraded: boolean): boolean {
  return !degraded && Number.isSafeInteger(expected) && expected > 0 && Number.isSafeInteger(verified) && verified === expected
}

/**
 * قبل حذف أي ملف، قارن كل المرشحين مع النسخة الجديدة؛ فشل أي مقارنة يمنع
 * حذف الدفعة كلها. الحراسة محافظة وتشمل الأدلة المعروفة فقط، لا كل البيانات.
 */
export function inspectPrunableHistories(files: readonly { path: string }[], publishedPath: string, key: Buffer): { ok: boolean; message: string } {
  try {
    if (!files.length) return { ok: true, message: 'لا توجد نسخ مرشحة للتقليم' }
    const stableFile = (path: string) => {
      const info = lstatSync(path)
      if (!info.isFile() || info.isSymbolicLink()) throw new Error('ملف غير عادي')
      for (const ext of ['-wal', '-shm', '-journal']) {
        try { lstatSync(path + ext) } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
          throw error
        }
        throw new Error('ملف مرافق موجود')
      }
    }
    stableFile(publishedPath)
    const newHash = fingerprintRestoreFile(publishedPath)
    for (const file of files) {
      if (file.path === publishedPath) throw new Error('النسخة الجديدة مرشحة للحذف')
      stableFile(file.path)
      const oldHash = fingerprintRestoreFile(file.path)
      assertBackupRestoreHistory(file.path, publishedPath, key)
      stableFile(file.path); stableFile(publishedPath)
      if (oldHash !== fingerprintRestoreFile(file.path) || newHash !== fingerprintRestoreFile(publishedPath)) throw new Error('تغيرت نسخة أثناء المقارنة')
    }
    return { ok: true, message: 'اجتازت الأدلة المعروفة مقارنة النسخ القديمة' }
  } catch {
    return { ok: false, message: 'تعذر إثبات حفظ أدلة نسخة قديمة في النسخة الجديدة — لم تُحذف النسخ المرشحة' }
  }
}

/** يفحص جميع الوجهات أولاً؛ لا يحذف ملفات بنفسه. */
export function inspectPruningPlans(plans: readonly { publishedPath: string; candidates: readonly { path: string }[] }[], key: Buffer): { ok: boolean; message: string } {
  for (const plan of plans) {
    const result = inspectPrunableHistories(plan.candidates, plan.publishedPath, key)
    if (!result.ok) return result
  }
  return { ok: true, message: 'اجتازت خطط النسخ فحص الأدلة المحدود' }
}
