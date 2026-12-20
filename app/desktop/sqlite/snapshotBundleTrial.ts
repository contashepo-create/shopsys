/** حزمة تجريبية: نسخة SQLite مستقلة مع نسخ ثنائية للمرفقات المضمّنة في اللقطات.
 * لا تستخدمها في الإنتاج؛ لا تدّعي أنها تحفظ ملفات خارج اللقطات أو مفاتيح الجهاز. */
import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { chmodSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { copyDatabaseSafely } from '../databaseSafety.ts'

type BlobEntry = { digest: string; bytes: number; references: number }
type Manifest = { format: 'shopsys-snapshot-bundle-trial'; version: 1; databaseDigest: string; snapshots: number; blobs: BlobEntry[] }
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex')
function hashFile(path: string): string {
  const fd = openSync(path, 'r'), h = createHash('sha256'), buf = Buffer.allocUnsafe(1024 * 1024)
  try { let n: number; while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n)); return h.digest('hex') } finally { closeSync(fd) }
}
function ordinary(path: string, directory = false): void {
  const s = lstatSync(path)
  if (s.isSymbolicLink() || (directory ? !s.isDirectory() : !s.isFile())) throw new Error('عنصر الحزمة ليس ملفاً أو مجلداً عادياً')
}
function scan(db: Database.Database, onBlob: (digest: string, bytes: Buffer) => void): { snapshots: number; blobs: BlobEntry[] } {
  const snapshots = db.prepare('SELECT payload_json FROM snapshots ORDER BY store_name').all() as { payload_json: string | null }[]
  const found = new Map<string, BlobEntry>()
  for (const row of snapshots) {
    if (row.payload_json === null) continue
    let parsed: unknown
    try { parsed = JSON.parse(row.payload_json) } catch { throw new Error('لقطة غير قابلة للتحليل؛ لم تُنشأ حزمة تجريبية') }
    const todo: unknown[] = [parsed]
    while (todo.length) {
      const current = todo.pop()
      if (typeof current === 'string' && /^data:[^,]*;base64,/i.test(current)) {
        const encoded = current.slice(current.indexOf(',') + 1), bytes = Buffer.from(encoded, 'base64')
        if (bytes.toString('base64') !== encoded) throw new Error('مرفق base64 غير قياسي؛ لم تُنشأ حزمة تجريبية')
        const digest = hash(bytes), old = found.get(digest)
        if (old) { if (old.bytes !== bytes.length) throw new Error('تعارض في مرفقات الحزمة'); old.references++ }
        else { found.set(digest, { digest, bytes: bytes.length, references: 1 }); onBlob(digest, bytes) }
      } else if (Array.isArray(current)) for (const value of current) todo.push(value)
      else if (current !== null && typeof current === 'object') for (const value of Object.values(current)) todo.push(value)
    }
  }
  return { snapshots: snapshots.length, blobs: [...found.values()].sort((a, b) => a.digest.localeCompare(b.digest)) }
}

/** ينشئ مجلداً جديداً خاصاً فقط؛ لا يستبدل ملفاً موجوداً أو يعدّل المصدر. */
export async function createSnapshotBundleTrial(sourcePath: string, parent: string): Promise<{ directory: string; blobs: number; references: number }> {
  const dir = mkdtempSync(join(parent, 'shopsys-bundle-trial-'))
  try {
    const dbPath = join(dir, 'database.sqlite'), blobDir = join(dir, 'blobs')
    mkdirSync(blobDir, { mode: 0o700 })
    await copyDatabaseSafely(sourcePath, dbPath)
    chmodSync(dbPath, 0o600)
    const db = new Database(dbPath, { readonly: true, fileMustExist: true })
    let result: ReturnType<typeof scan>
    try { result = scan(db, (digest, bytes) => writeFileSync(join(blobDir, `${digest}.bin`), bytes, { flag: 'wx', mode: 0o600 })) } finally { db.close() }
    const manifest: Manifest = { format: 'shopsys-snapshot-bundle-trial', version: 1, databaseDigest: hashFile(dbPath), snapshots: result.snapshots, blobs: result.blobs }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 })
    verifySnapshotBundleTrial(dir)
    return { directory: dir, blobs: result.blobs.length, references: result.blobs.reduce((n, x) => n + x.references, 0) }
  } catch (error) { rmSync(dir, { recursive: true, force: true }); throw error }
}

/** يفحص القاعدة وكل ملف ومراجع المرفقات؛ لا يثبت صلاحية البيانات المحاسبية. */
export function verifySnapshotBundleTrial(dir: string): { blobs: number; references: number } {
  ordinary(dir, true)
  const dbPath = join(dir, 'database.sqlite'), manifestPath = join(dir, 'manifest.json'), blobDir = join(dir, 'blobs')
  ordinary(dbPath); ordinary(manifestPath); ordinary(blobDir, true)
  const raw: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('بيان الحزمة غير صالح')
  const m = raw as Partial<Manifest>
  if (m.format !== 'shopsys-snapshot-bundle-trial' || m.version !== 1 || !Array.isArray(m.blobs) || typeof m.databaseDigest !== 'string' || !/^[a-f0-9]{64}$/.test(m.databaseDigest) || !Number.isSafeInteger(m.snapshots) || m.snapshots! < 0) throw new Error('بيان الحزمة غير مدعوم')
  if (hashFile(dbPath) !== m.databaseDigest) throw new Error('بصمة قاعدة الحزمة غير متطابقة')
  const db = new Database(dbPath, { readonly: true, fileMustExist: true })
  let actual: ReturnType<typeof scan>
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('فحص قاعدة الحزمة فشل')
    actual = scan(db, (digest, bytes) => {
      const blob = join(blobDir, `${digest}.bin`); ordinary(blob)
      const disk = readFileSync(blob)
      if (disk.length !== bytes.length || hash(disk) !== digest || !disk.equals(bytes)) throw new Error('مرفق الحزمة غير متطابق')
    })
  } finally { db.close() }
  if (m.snapshots !== actual.snapshots || JSON.stringify(m.blobs) !== JSON.stringify(actual.blobs)) throw new Error('بيان المرفقات لا يطابق القاعدة')
  const files = readdirSync(blobDir).sort(), expected = actual.blobs.map(x => `${x.digest}.bin`).sort()
  if (JSON.stringify(files) !== JSON.stringify(expected)) throw new Error('مرفقات زائدة أو مفقودة')
  return { blobs: actual.blobs.length, references: actual.blobs.reduce((n, x) => n + x.references, 0) }
}

/** استعادة تجريبية لملف جديد فقط؛ المرفقات باقية داخل SQLite كما كانت. */
export async function restoreSnapshotBundleTrial(dir: string, destination: string): Promise<void> {
  verifySnapshotBundleTrial(dir)
  await copyDatabaseSafely(join(dir, 'database.sqlite'), destination)
  // copyDatabaseSafely يفحص النسخة، ولا يستبدل ملفاً قائماً. هذه ليست استعادة على التطبيق.
}
