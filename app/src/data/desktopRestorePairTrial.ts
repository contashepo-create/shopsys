/** تجربة إعداد معاملة استعادة مزدوجة؛ لا تتصل بواجهة الاستعادة أو IPC الإنتاجي. */
import { DesktopStateStorage } from './persistentStorage.ts'
import { restoreLocalWritesAreSealed } from './restoreWriterBarrier.ts'

export type PreparedRestoreSnapshot = Awaited<ReturnType<DesktopStateStorage['prepareRestorePairItem']>>
export type RestorePairRequest = { idempotencyKey: string; snapshots: readonly [PreparedRestoreSnapshot, PreparedRestoreSnapshot] }

/**
 * يفترض أن الاستدعاء جاء بعد حراس التاريخ والنسخ وتصريف الكتّاب. لا يحل الحاجز
 * المحلي محل منع النوافذ الأخرى؛ يظل ترقيم SQLite المتفائل هو الحكم على التعارض.
 * يعيد الطلب فقط لتمكين اختباره على قاعدة معزولة؛ لا يكتب ولا يحدّث المتاجر.
 */
export async function prepareDesktopRestorePairTrial(args: {
  app: DesktopStateStorage; data: DesktopStateStorage
  appPayload: string; dataPayload: string
  appRevision: number; dataRevision: number; idempotencyKey: string
}): Promise<RestorePairRequest> {
  if (!restoreLocalWritesAreSealed()) throw new Error('حاجز الاستعادة المحلي غير محجوز — لم تبدأ الاستعادة')
  if (!/^[A-Za-z0-9_:-]{8,128}$/.test(args.idempotencyKey)) throw new Error('مفتاح دفعة الاستعادة غير صالح')
  const [app, data] = await Promise.all([
    args.app.prepareRestorePairItem('shopsys-app', args.appPayload, args.appRevision),
    args.data.prepareRestorePairItem('shopsys-data', args.dataPayload, args.dataRevision),
  ])
  if (!restoreLocalWritesAreSealed()) throw new Error('تحرر حاجز الاستعادة قبل إعداد الدفعة — لم تبدأ الاستعادة')
  return { idempotencyKey: args.idempotencyKey, snapshots: [app, data] }
}
