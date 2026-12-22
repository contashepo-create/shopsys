// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { BackupCancellationGroup } from '../desktop/backupCancellationGroup.ts'

describe('إلغاء نسخ دورية جارية عند الإغلاق',()=>{
 it('يبلغ كل المهام السابقة معاً دون خلطها بمهمة لاحقة',async()=>{
  const group=new BackupCancellationGroup(), seen:AbortSignal[]=[], resolvers:(()=>void)[]=[]
  const start=()=>group.run(undefined,async signal=>{seen.push(signal);await new Promise<void>(resolve=>resolvers.push(resolve));return signal.aborted})
  const first=start(),second=start();expect(seen.map(s=>s.aborted)).toEqual([false,false])
  group.cancelAll();expect(seen.map(s=>s.aborted)).toEqual([true,true]);resolvers.forEach(resolve=>resolve())
  expect(await Promise.all([first,second])).toEqual([true,true])
  expect(await group.run(undefined,async signal=>signal.aborted)).toBe(false)
 })
 it('ينقل إلغاء الإغلاق لمهمة الإغلاق ويزيل المستمع بعد انتهائها',async()=>{
  const group=new BackupCancellationGroup(),parent=new AbortController(),remove=vi.spyOn(parent.signal,'removeEventListener')
  let signal:AbortSignal|undefined, finish:(()=>void)|undefined
  const result=group.run(parent.signal,async child=>{signal=child;await new Promise<void>(resolve=>{finish=resolve});return child.aborted})
  parent.abort();expect(signal?.aborted).toBe(true);finish!();expect(await result).toBe(true);expect(remove).toHaveBeenCalledWith('abort',expect.any(Function))
 })
 it('إشارة ملغاة مسبقاً لا تبدأ عملية النسخ',async()=>{
  const group=new BackupCancellationGroup(),parent=new AbortController(),operation=vi.fn(async()=>{})
  parent.abort();await expect(group.run(parent.signal,operation)).rejects.toThrow();expect(operation).not.toHaveBeenCalled()
 })
})
