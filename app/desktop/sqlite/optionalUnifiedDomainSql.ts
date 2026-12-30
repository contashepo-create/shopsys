/** تعريفات مجالات اختيارية لا تُنشأ عند الإقلاع أو على قواعد العميل تلقائياً. */
import type Database from 'better-sqlite3'
const definitions = [
  {tables:["domain_daily_workers", "domain_daily_work_records", "domain_daily_work_payments", "domain_daily_work_manifest"],sql:"-- تصميم معزول قبل الترحيل: لا ينفذ تلقائياً على قواعد التشغيل.\n-- لا نستنتج تخصيصات للسجلات التاريخية التي سُددت قبل تسجيل الدفعات.\nCREATE TABLE domain_daily_workers (\n id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),\n name_ar BLOB NOT NULL, phone BLOB NOT NULL, daily_wage_minor INTEGER NOT NULL,\n active INTEGER NOT NULL CHECK(active IN (0,1)),\n keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),\n extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')\n) STRICT;\nCREATE TABLE domain_daily_work_records (\n id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),\n worker_id INTEGER NOT NULL REFERENCES domain_daily_workers(id) DEFERRABLE INITIALLY DEFERRED,\n project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,\n work_date BLOB NOT NULL, days REAL NOT NULL, wage_minor INTEGER NOT NULL,\n notes BLOB, settled INTEGER NOT NULL CHECK(settled IN (0,1)),\n settlement_id INTEGER REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,\n payment_count INTEGER CHECK(payment_count IS NULL OR payment_count >= 0),\n keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),\n extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')\n) STRICT;\nCREATE TABLE domain_daily_work_payments (\n record_id INTEGER NOT NULL REFERENCES domain_daily_work_records(id) DEFERRABLE INITIALLY DEFERRED,\n position INTEGER NOT NULL CHECK(position >= 0),\n entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,\n amount_minor INTEGER NOT NULL,\n keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),\n extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),\n PRIMARY KEY(record_id,position)\n) STRICT;\nCREATE INDEX domain_daily_work_records_worker ON domain_daily_work_records(worker_id,position);\nCREATE INDEX domain_daily_work_records_project ON domain_daily_work_records(project_id,position);\nCREATE TABLE domain_daily_work_manifest (\n collection TEXT PRIMARY KEY CHECK(collection IN ('dailyWorkers','dailyWorkRecords')),\n row_count INTEGER NOT NULL CHECK(row_count >= 0)\n) STRICT;\n"},
  {tables:["domain_boq_items", "domain_boq_quantity_changes", "domain_boq_manifest"],sql:"-- تصميم معزول؛ لا يغيّر مخطط التشغيل. لا نستنتج تاريخ أوامر التغيير القديمة.\nCREATE TABLE domain_boq_items (\n id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position>=0),\n project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,\n section_utf16 BLOB, code_utf16 BLOB NOT NULL, name_utf16 BLOB, notes_utf16 BLOB,\n description_utf16 BLOB NOT NULL, unit_utf16 BLOB NOT NULL,\n quantity REAL NOT NULL, unit_price_minor INTEGER NOT NULL, est_cost_minor INTEGER NOT NULL, progress_percent REAL NOT NULL,\n keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),\n extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')\n) STRICT;\nCREATE INDEX domain_boq_items_project ON domain_boq_items(project_id,position);\nCREATE TABLE domain_boq_quantity_changes (\n boq_item_id INTEGER PRIMARY KEY REFERENCES domain_boq_items(id) DEFERRABLE INITIALLY DEFERRED,\n order_id INTEGER NOT NULL, original_boq_item_id INTEGER NOT NULL,\n keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),\n extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')\n) STRICT;\nCREATE TABLE domain_boq_manifest (id INTEGER PRIMARY KEY CHECK(id=1), row_count INTEGER NOT NULL CHECK(row_count>=0)) STRICT;\n"},
 ] as const
/** يقبل مخططاً كاملاً أو غائباً؛ لا يفترض جاهزية مخطط جزئي. */
export function optionalUnifiedDomainSql(db:Database.Database):readonly string[]{
 const exists=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
 return definitions.flatMap(({tables,sql})=>{
  const count=tables.filter(table=>Boolean(exists.get(table))).length
  if(count!==0&&count!==tables.length)throw new Error('مخطط المجال الاختياري غير مكتمل')
  return count===tables.length?[sql]:[]
 })
}

/** إنشاء كل التعريفات معاً داخل الحجز فقط؛ المستدعي يتحقق من النسخة والبيانات. */
export function createOptionalUnifiedDomainSql(db:Database.Database):void{
 if(!db.inTransaction||db.readonly||db.name===':memory:')throw new Error('إنشاء المجال الاختياري يتطلب معاملة ملف محجوزة')
 if(optionalUnifiedDomainSql(db).length)throw new Error('مخطط المجال الاختياري موجود مسبقاً')
 for(const {sql} of definitions)db.exec(sql)
}

/** لا يُزال إلا بعد التحقق الكامل وحفظ الشجرة؛ الترتيب يحترم المراجع. */
export function dropOptionalUnifiedDomainSql(db:Database.Database):void{
 if(!db.inTransaction||db.readonly||db.name===':memory:')throw new Error('إزالة المجال الاختياري تتطلب معاملة ملف محجوزة')
 const present=optionalUnifiedDomainSql(db)
 if(present.length===0)return
 if(present.length!==definitions.length)throw new Error('مجموعات المجال الاختياري غير مكتملة')
 db.exec('DROP TABLE domain_daily_work_payments; DROP TABLE domain_daily_work_records; DROP TABLE domain_daily_workers; DROP TABLE domain_daily_work_manifest; DROP TABLE domain_boq_quantity_changes; DROP TABLE domain_boq_items; DROP TABLE domain_boq_manifest;')
}
