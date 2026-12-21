/** فحص محدود قبل حذف نسخ سابقة؛ لا يمنع الاحتفاظ بنسخة خام للمراجعة. */
import Database from 'better-sqlite3'
import { randomUUID } from 'node:crypto'
import { linkSync, lstatSync, unlinkSync } from 'node:fs'
import { assertCompatibleSchema } from './sqlite/storage.ts'
import { verifyJournalLineProjections } from './sqlite/journalLinesProjection.ts'
import { filesToPrune, type FileStamp } from './storagePolicy.ts'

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
): Promise<{ ok: boolean; path: string; message: string }> {
  const reviewPath = `${destination}.${randomUUID()}.review`
  await copy(reviewPath)
  const health = inspectBackupForRetention(reviewPath)
  if (!health.ok) return { ...health, path: reviewPath }
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { lstatSync(destination + suffix) } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    throw new Error(`الوجهة أو ملفاتها موجودة — النسخة الخام محفوظة للمراجعة: ${reviewPath}`)
  }
  try { linkSync(reviewPath, destination) } catch (error) {
    throw new Error(`تعذّر نشر النسخة حصرياً — النسخة الخام محفوظة للمراجعة: ${reviewPath}`, { cause: error })
  }
  // إن تعذر حذف رابط المراجعة فاسم .db ما زال مستقلاً، ولا نمس الأصل.
  try { unlinkSync(reviewPath) } catch { /* تبقى نسخة مراجعة إضافية */ }
  return { ...health, path: destination }
}

/** لا يبدأ تقليم أي وجهة في دفعة جزئية أو متدهورة. */
export function mayPruneBackupBatch(verified: number, expected: number, degraded: boolean): boolean {
  return !degraded && Number.isSafeInteger(expected) && expected > 0 && Number.isSafeInteger(verified) && verified === expected
}
