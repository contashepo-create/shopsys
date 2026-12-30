-- تصميم معزول؛ لا يغيّر مخطط التشغيل. لا نستنتج تاريخ أوامر التغيير القديمة.
CREATE TABLE domain_boq_items (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position>=0),
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 section_utf16 BLOB, code_utf16 BLOB NOT NULL, name_utf16 BLOB, notes_utf16 BLOB,
 description_utf16 BLOB NOT NULL, unit_utf16 BLOB NOT NULL,
 quantity REAL NOT NULL, unit_price_minor INTEGER NOT NULL, est_cost_minor INTEGER NOT NULL, progress_percent REAL NOT NULL,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE INDEX domain_boq_items_project ON domain_boq_items(project_id,position);
CREATE TABLE domain_boq_quantity_changes (
 boq_item_id INTEGER PRIMARY KEY REFERENCES domain_boq_items(id) DEFERRABLE INITIALLY DEFERRED,
 order_id INTEGER NOT NULL, original_boq_item_id INTEGER NOT NULL,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE TABLE domain_boq_manifest (id INTEGER PRIMARY KEY CHECK(id=1), row_count INTEGER NOT NULL CHECK(row_count>=0)) STRICT;
