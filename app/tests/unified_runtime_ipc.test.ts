// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { BrowserWindow, IpcMainInvokeEvent, WebContents } from 'electron'
import type { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import type { RestorePairCoordinator } from '../desktop/sqlite/restorePairCoordinator.ts'
import { createUnifiedTransitionHandler } from '../desktop/unifiedRuntimeIpc.ts'

function fixture() {
 let phase:'idle'|'draining'|'writing'='idle',authorized=true,sealed=false
 const sender={id:1,isDestroyed:()=>false,send:vi.fn()} as unknown as WebContents
 const win={webContents:sender,isDestroyed:()=>false,isEnabled:()=>true,setEnabled:vi.fn()} as unknown as BrowserWindow
 const db={} as ShopsysDatabase
 const transition=vi.fn(async()=>{sealed=true;return {backupPath:'test'}})
 const coordinator={blocksWrites:()=>sealed,transition} as unknown as RestorePairCoordinator
 const deps:Parameters<typeof createUnifiedTransitionHandler>[0]={
  requireAuthorized:()=>{if(!authorized)throw new Error('unauthorized')},isAuthorized:()=>authorized,trusted:()=>true,
  mainWindow:()=>win,database:()=>db,phase:()=>phase,setPhase:p=>{phase=p},coordinatorBlocked:()=>sealed,
  coordinatorFor:()=>coordinator,satellites:()=>0,lanRunning:()=>false,writersBusy:()=>false,shuttingDown:()=>false,
  flush:vi.fn(async()=>{}),restart:vi.fn(),
 }
 const event={sender} as IpcMainInvokeEvent, args={userId:null,pin:'123456',mode:'active' as const}
 return {deps,event,args,transition,win,sender,getPhase:()=>phase,revoke:()=>{authorized=false},unseal:()=>{sealed=false}}
}
describe('معالج IPC الحقيقي لتغيير وضع القاعدة',()=>{
 it('يصرف الواجهة ويختم الكتابات حتى إعادة التشغيل',async()=>{
  const x=fixture(),result=await createUnifiedTransitionHandler(x.deps)(x.event,x.args)
  expect(result.ok).toBe(true);expect(x.transition).toHaveBeenCalledOnce();expect(x.deps.restart).toHaveBeenCalledOnce()
  expect(x.getPhase()).toBe('writing');expect(x.win.setEnabled).toHaveBeenCalledWith(false);expect(x.sender.send).not.toHaveBeenCalled()
 })
 it('يرفض فقد الجلسة أثناء التصريف ويستأنف الواجهة دون بدء المعاملة',async()=>{
  const x=fixture();x.deps.flush=async()=>{x.revoke()}
  const result=await createUnifiedTransitionHandler(x.deps)(x.event,x.args)
  expect(result.ok).toBe(false);expect(x.transition).not.toHaveBeenCalled();expect(x.getPhase()).toBe('idle')
  expect(x.sender.send).toHaveBeenCalledWith('persistence:resume');expect(x.win.setEnabled).toHaveBeenLastCalledWith(true)
 })
 it('يرفض النافذة أو الشبكة أو العملية المتزامنة قبل التصريف',async()=>{
  for(const setup of [(x:ReturnType<typeof fixture>)=>{x.deps.trusted=()=>false},(x:ReturnType<typeof fixture>)=>{x.deps.lanRunning=()=>true},(x:ReturnType<typeof fixture>)=>{x.deps.satellites=()=>1},(x:ReturnType<typeof fixture>)=>{x.deps.writersBusy=()=>true}]){
   const x=fixture();setup(x)
   await expect(createUnifiedTransitionHandler(x.deps)(x.event,x.args)).rejects.toThrow()
   expect(x.deps.flush).not.toHaveBeenCalled();expect(x.transition).not.toHaveBeenCalled()
  }
 })
 it('يبقى مختوماً إذا تعذرت إعادة التشغيل بعد الاعتماد',async()=>{
  const x=fixture();x.deps.restart=()=>{throw new Error('restart failed')}
  await expect(createUnifiedTransitionHandler(x.deps)(x.event,x.args)).rejects.toThrow('restart failed')
  expect(x.getPhase()).toBe('writing');expect(x.sender.send).not.toHaveBeenCalled()
 })
})
