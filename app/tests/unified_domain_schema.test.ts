// @vitest-environment node
import Database from 'better-sqlite3'
import { describe,expect,it } from 'vitest'
import { assertUnifiedTableShape } from '../desktop/sqlite/unifiedDomainSchema.ts'

describe('فحص بنية مجال SQLite',()=>{
 it('يرفض جدولاً بنفس الأعمدة إذا أزيلت المراجع أو الفهارس',()=>{
  const expected=new Database(':memory:'),actual=new Database(':memory:')
  try{
   for(const db of [expected,actual])db.exec('CREATE TABLE domain_parent(id INTEGER PRIMARY KEY)')
   expected.exec('CREATE TABLE domain_child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES domain_parent(id)); CREATE INDEX domain_child_parent ON domain_child(parent_id)')
   actual.exec('CREATE TABLE domain_child(id INTEGER PRIMARY KEY, parent_id INTEGER); CREATE INDEX domain_child_parent ON domain_child(parent_id)')
   expect(()=>assertUnifiedTableShape(expected,actual,'domain_child')).toThrow(/مخطط جدول المجال/)
   actual.exec('DROP TABLE domain_child; CREATE TABLE domain_child(id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES domain_parent(id))')
   expect(()=>assertUnifiedTableShape(expected,actual,'domain_child')).toThrow(/مخطط جدول المجال/)
   actual.exec('CREATE INDEX domain_child_parent ON domain_child(parent_id)')
   expect(()=>assertUnifiedTableShape(expected,actual,'domain_child')).not.toThrow()
  }finally{actual.close();expected.close()}
 })
 it('يرفض تغيير شرط فهرس جزئي ولو بقيت أعمدته كما هي',()=>{
  const expected=new Database(':memory:'),actual=new Database(':memory:')
  try{
   for(const db of [expected,actual])db.exec('CREATE TABLE domain_child(id INTEGER PRIMARY KEY, value INTEGER)')
   expected.exec('CREATE INDEX domain_partial ON domain_child(value) WHERE value > 0')
   actual.exec('CREATE INDEX domain_partial ON domain_child(value) WHERE value > 10')
   expect(()=>assertUnifiedTableShape(expected,actual,'domain_child')).toThrow(/مخطط جدول المجال/)
  }finally{actual.close();expected.close()}
 })
})
