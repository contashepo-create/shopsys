-- تصميم معزول قبل الترحيل: لا ينفذ تلقائياً على قواعد التشغيل.
-- لا نستنتج تخصيصات للسجلات التاريخية التي سُددت قبل تسجيل الدفعات.
CREATE TABLE domain_daily_workers (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 name_ar TEXT NOT NULL, phone TEXT NOT NULL, daily_wage_minor INTEGER NOT NULL,
 active INTEGER NOT NULL CHECK(active IN (0,1)),
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE TABLE domain_daily_work_records (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 worker_id INTEGER NOT NULL REFERENCES domain_daily_workers(id) DEFERRABLE INITIALLY DEFERRED,
 project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 work_date TEXT NOT NULL, days REAL NOT NULL, wage_minor INTEGER NOT NULL,
 notes TEXT, settled INTEGER NOT NULL CHECK(settled IN (0,1)),
 settlement_id INTEGER REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 payment_count INTEGER CHECK(payment_count IS NULL OR payment_count >= 0),
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE TABLE domain_daily_work_payments (
 record_id INTEGER NOT NULL REFERENCES domain_daily_work_records(id) DEFERRABLE INITIALLY DEFERRED,
 position INTEGER NOT NULL CHECK(position >= 0),
 entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 amount_minor INTEGER NOT NULL,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 PRIMARY KEY(record_id,position)
) STRICT;
CREATE INDEX domain_daily_work_records_worker ON domain_daily_work_records(worker_id,position);
CREATE INDEX domain_daily_work_records_project ON domain_daily_work_records(project_id,position);
CREATE TABLE domain_daily_work_manifest (
 collection TEXT PRIMARY KEY CHECK(collection IN ('dailyWorkers','dailyWorkRecords')),
 row_count INTEGER NOT NULL CHECK(row_count >= 0)
) STRICT;
