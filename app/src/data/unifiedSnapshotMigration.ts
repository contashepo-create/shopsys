/** استدعاء ترحيل سطح المكتب بعد تصريف وإغلاق كتّاب هذا المُصيّر. */
import { desktopBridge } from './desktopBridge.ts'
import { withLocalMigrationWriterBarrier } from './restoreWriterBarrier.ts'

export async function migrateUnifiedSnapshots():Promise<{backupPath:string;tables:number;rows:number}> {
 const database=desktopBridge()?.database
 if(!database?.migrateUnifiedSnapshots)throw new Error('ترحيل SQLite غير متاح في هذه النسخة')
 return withLocalMigrationWriterBarrier(()=>database.migrateUnifiedSnapshots!())
}
