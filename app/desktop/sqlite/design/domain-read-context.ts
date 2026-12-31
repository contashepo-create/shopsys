/** القراءة من ملف التشغيل لا تُقبل إلا ضمن معاملة ثابتة؛ الاستيراد يبقى محصوراً بالذاكرة. */
import type Database from 'better-sqlite3'
export function assertDomainReadContext(db:Database.Database):void{
 if(db.pragma('foreign_keys',{simple:true})!==1 || (db.name!==':memory:'&&!db.inTransaction))throw new Error('قراءة المجال تتطلب معاملة ثابتة ومفاتيح خارجية مفعلة')
}
