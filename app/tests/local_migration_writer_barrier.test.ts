import { describe,expect,it } from 'vitest'
import { enterRestoreSensitiveWriter,withLocalMigrationWriterBarrier } from '../src/data/restoreWriterBarrier.ts'
import { useAppStore } from '../src/stores/app.store.ts'

describe('حاجز الترحيل المحلي',()=>{
 it('ينتظر كاتباً مقبولاً ويرفض تعديل الإعدادات المتأخر أثناء الترحيل',async()=>{
  const old=useAppStore.getState().theme,writer=enterRestoreSensitiveWriter()!
  let begun=false,finish!:()=>void
  const pending=withLocalMigrationWriterBarrier(async()=>{begun=true;await new Promise<void>(resolve=>{finish=resolve})})
  await Promise.resolve();expect(begun).toBe(false);expect(enterRestoreSensitiveWriter()).toBeNull()
  writer();await Promise.resolve();await Promise.resolve();expect(begun).toBe(true)
  expect(()=>useAppStore.setState({theme:old==='dark'?'light':'dark'})).toThrow(/متوقف/)
  expect(useAppStore.getState().theme).toBe(old)
  finish();await pending
  expect(()=>useAppStore.setState({theme:old})).not.toThrow()
 })
 it('يحرر الحاجز عند فشل العملية الذرية',async()=>{
  await expect(withLocalMigrationWriterBarrier(async()=>{throw new Error('فشل التحقق')})).rejects.toThrow('فشل التحقق')
  const next=enterRestoreSensitiveWriter();expect(next).not.toBeNull();next!()
 })
})
