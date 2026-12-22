/** حماية أول تسجيل: لا يُفتح البرنامج قبل تأكيد اللقطتين من قاعدة سطح المكتب. */
import { create } from 'zustand'
import { desktopBridge, isElectronRuntime } from './desktopBridge.ts'
import { flushPendingDesktopSnapshots } from './persistentStorage.ts'

export const useFirstRunCommit = create<{ pending: boolean; setPending: (pending: boolean) => void }>((set) => ({
  pending: false,
  setPending: (pending) => set({ pending }),
}))

export async function verifyFirstRunPersistence(storeName: 'shopsys-data' | 'shopsys-app', matches: (state: Record<string, unknown>) => boolean): Promise<void> {
  await flushPendingDesktopSnapshots(storeName)
  if (!isElectronRuntime()) return
  const database = desktopBridge()?.database
  if (!database) throw new Error('تعذّر الوصول إلى قاعدة البيانات للتحقق من التسجيل')
  const snapshot = await database.getSnapshot(storeName)
  let state: unknown
  try { state = snapshot.payloadJson ? (JSON.parse(snapshot.payloadJson) as { state?: unknown }).state : null } catch { state = null }
  if (!state || typeof state !== 'object' || !matches(state as Record<string, unknown>)) {
    throw new Error('لم يُؤكّد حفظ بيانات التسجيل في قاعدة البيانات. لا تغلق البرنامج وأعد المحاولة أو تواصل مع الدعم.')
  }
}
