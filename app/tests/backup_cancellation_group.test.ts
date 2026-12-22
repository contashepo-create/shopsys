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

it('انتهاء مهلة نسخة التحديث يرسل الإلغاء قبل إعادة خطأ المهلة',async()=>{
 const {withAbortDeadline}=await import('../desktop/updateLifecycle.ts')
 let signal:AbortSignal|undefined, finish:(()=>void)|undefined
 const task=withAbortDeadline(async child=>{signal=child;await new Promise<void>(resolve=>{finish=resolve});return 'done'},15,'مهلة')
 await expect(task).rejects.toThrow('مهلة');expect(signal?.aborted).toBe(true);finish!()
})
it('إلغاء المهمة السابقة عند الإغلاق لا يُلغي نسخة التحديث الحديثة',async()=>{
 const {withAbortDeadline}=await import('../desktop/updateLifecycle.ts')
 const group=new BackupCancellationGroup();let oldSignal:AbortSignal|undefined,finish:(()=>void)|undefined
 const old=group.run(undefined,async signal=>{oldSignal=signal;await new Promise<void>(resolve=>{finish=resolve});return signal.aborted})
 group.cancelAll();expect(oldSignal?.aborted).toBe(true);finish!();expect(await old).toBe(true)
 const fresh=await withAbortDeadline(signal=>group.run(signal,async child=>!child.aborted),100,'مهلة')
 expect(fresh).toBe(true)
})

it('ينتظر عودة جميع مهام النسخ الملغاة قبل إغلاق الاتصال',async()=>{
 const group=new BackupCancellationGroup(),done:(()=>void)[]=[]
 const jobs=[1,2].map(()=>group.run(undefined,async()=>new Promise<void>(resolve=>done.push(resolve))))
 group.cancelAll();let idle=false;const waiting=group.waitForIdle().then(()=>{idle=true})
 expect(group.hasActive).toBe(true);done[0]();await jobs[0];await Promise.resolve();expect(idle).toBe(false)
 done[1]();await Promise.all(jobs);await waiting;expect(group.hasActive).toBe(false);expect(idle).toBe(true)
})
it('مهلة الانتظار لا تعتبر العمل المعلّق منتهياً وتوقف انتظارها فقط',async()=>{
 const {withAbortDeadline}=await import('../desktop/updateLifecycle.ts')
 const group=new BackupCancellationGroup();let finish:(()=>void)|undefined
 const job=group.run(undefined,async()=>new Promise<void>(resolve=>{finish=resolve}));group.cancelAll()
 await expect(withAbortDeadline(signal=>group.waitForIdle(signal),15,'لا تزال النسخة تعمل')).rejects.toThrow(/لا تزال/)
 expect(group.hasActive).toBe(true);finish!();await job;await expect(group.waitForIdle()).resolves.toBeUndefined()
})

it('لا يغلق القاعدة أو يبدأ المثبّت إذا لم تنتهِ نسخة قديمة في المهلة',async()=>{
 const {withAbortDeadline,installSilentUpdate}=await import('../desktop/updateLifecycle.ts')
 const group=new BackupCancellationGroup();let finish:(()=>void)|undefined
 const previous=group.run(undefined,async()=>new Promise<void>(resolve=>{finish=resolve}));group.cancelAll()
 const close=vi.fn(),install=vi.fn(),exit=vi.fn(),backup=vi.fn(async()=>{})
 await expect(installSilentUpdate({flush:async()=>{},protect:()=>withAbortDeadline(signal=>group.waitForIdle(signal),15,'نسخة قديمة معلقة'),backup,close,install,exit})).rejects.toThrow(/نسخة قديمة/)
 expect(backup).not.toHaveBeenCalled();expect(close).not.toHaveBeenCalled();expect(install).not.toHaveBeenCalled();expect(exit).not.toHaveBeenCalled()
 finish!();await previous
})
