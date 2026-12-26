import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { useRawDataStore } from '../src/data/repo.ts'
import { useAppStore } from '../src/stores/app.store.ts'
import { importUnifiedDomainDraft,exportUnifiedDomainDraft } from '../desktop/sqlite/design/unified-domain-codec.ts'
const names=['core-domain-draft.sql','accounting-domain-draft.sql','inventory-domain-draft.sql','project-finance-domain-draft.sql','state-tree-domain.sql','embedded-asset-domain.sql','ownership-domain.sql','business-access-domain.sql','journal-line-branch-history.sql']
describe('تصميم اللقطتين الافتراضيتين الفعليتين، دون قاعدة مستخدم',()=>{
 it('يحفظ ويسترجع كل القيم القابلة للكتابة من الحالة الافتراضية للمخزنين',()=>{
  const data=useRawDataStore.getState(),app=useAppStore.getState(),partialize=useAppStore.persist.getOptions().partialize
  if(!partialize)throw new Error('مرشح الإعدادات غير متوفر')
  const raw={'shopsys-data':JSON.stringify({state:data,version:0}),'shopsys-app':JSON.stringify({state:partialize(app),version:0})}
  const db=new Database(':memory:');try{
   db.pragma('foreign_keys=ON');for(const name of names)db.exec(readFileSync(resolve('desktop/sqlite/design',name),'utf8'))
   importUnifiedDomainDraft(db,raw);const result=exportUnifiedDomainDraft(db)
   for(const store of ['shopsys-data','shopsys-app'] as const)expect(JSON.parse(JSON.stringify(result[store]))).toEqual(JSON.parse(raw[store]))
  }finally{db.close()}
 })
})
