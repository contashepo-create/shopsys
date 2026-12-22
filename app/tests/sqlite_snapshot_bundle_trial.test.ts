import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { ShopsysDatabase } from '../desktop/sqlite/storage.ts'
import { createSnapshotBundleTrial, restoreSnapshotBundleTrial, verifySnapshotBundleTrial } from '../desktop/sqlite/snapshotBundleTrial.ts'

describe('حزمة تجريبية للقاعدة والمرفقات المضمنة', () => {
 it('ينسخ القاعدة والمرفقات، يكتشف العبث ويستعيد إلى ملف جديد دون مساس بالأصل', async () => {
  const dir=mkdtempSync(join(tmpdir(),'bundle-test-')), path=join(dir,'source.db'), db=await ShopsysDatabase.open(path)
  try {
   const payload=JSON.stringify({state:{branches:[{id:1}],images:['data:image/png;base64,YWJj','data:image/png;base64,YWJj'], nested:{mark:'data:image/jpeg;base64,ZGVm'}}})
   db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:payload})
   const result=await createSnapshotBundleTrial(path,dir)
   expect(result).toMatchObject({blobs:2,references:3})
   expect(verifySnapshotBundleTrial(result.directory)).toEqual({blobs:2,references:3})
   const restored=join(dir,'restored.db'); await restoreSnapshotBundleTrial(result.directory,restored)
   const r=new Database(restored,{readonly:true}); try {expect(r.prepare("SELECT payload_json FROM snapshots WHERE store_name='shopsys-data'").get()).toEqual({payload_json:payload})} finally {r.close()}
   await expect(restoreSnapshotBundleTrial(result.directory,restored)).rejects.toThrow(/لن تُستبدل/)
   const blobDir=join(result.directory,'blobs'), name=readdirSync(blobDir)[0], file=join(blobDir,name), original=readFileSync(file)
   writeFileSync(file,'changed'); expect(() => verifySnapshotBundleTrial(result.directory)).toThrow(/غير متطابق/)
   writeFileSync(file,original); unlinkSync(file); expect(() => verifySnapshotBundleTrial(result.directory)).toThrow()
   expect(db.getSnapshot('shopsys-data').payloadJson).toBe(payload)
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
 it('يلغي الحزمة المؤقتة إذا كانت لقطة غير قابلة للتحليل', async () => {
  const dir=mkdtempSync(join(tmpdir(),'bundle-invalid-')), path=join(dir,'source.db'), db=await ShopsysDatabase.open(path)
  try {
   db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:'not-json'})
   await expect(createSnapshotBundleTrial(path,dir)).rejects.toThrow(/غير قابلة للتحليل/)
   expect(readdirSync(dir).filter(x=>x.startsWith('shopsys-bundle-trial-'))).toEqual([])
   expect(db.getSnapshot('shopsys-data').payloadJson).toBe('not-json')
  } finally {db.close();rmSync(dir,{recursive:true,force:true})}
 })
})

it('يرفض بياناً أو قاعدة معدلين قبل محاولة الاستعادة', async () => {
 const dir=mkdtempSync(join(tmpdir(),'bundle-tamper-')), path=join(dir,'source.db'), db=await ShopsysDatabase.open(path)
 try {
  db.saveSnapshot({storeName:'shopsys-data',expectedRevision:0,payloadJson:JSON.stringify({state:{files:['data:image/png;base64,YQ==']}})})
  const {directory}=await createSnapshotBundleTrial(path,dir), manifest=join(directory,'manifest.json'), original=readFileSync(manifest,'utf8')
  const parsed=JSON.parse(original); parsed.blobs[0].references=50; writeFileSync(manifest,JSON.stringify(parsed))
  await expect(restoreSnapshotBundleTrial(directory,join(dir,'target.db'))).rejects.toThrow(/لا يطابق/)
  writeFileSync(manifest,original)
  const bundledDb=join(directory,'database.sqlite'), file=readFileSync(bundledDb); file[100]^=1; writeFileSync(bundledDb,file)
  expect(() => verifySnapshotBundleTrial(directory)).toThrow(/بصمة قاعدة الحزمة/)
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
})
