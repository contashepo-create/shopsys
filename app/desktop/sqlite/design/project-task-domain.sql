-- مهام المشروع: تحفظ نسب الإنجاز المدخلة ولا تستنتجها من المستخلصات.
CREATE TABLE domain_project_tasks (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position>=0),
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 name_utf16 BLOB NOT NULL, start_utf16 BLOB NOT NULL, end_utf16 BLOB NOT NULL,
 progress_percent REAL NOT NULL, status_utf16 BLOB NOT NULL, boq_item_id INTEGER,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE INDEX domain_project_tasks_project ON domain_project_tasks(project_id,position);
CREATE TABLE domain_project_task_manifest (id INTEGER PRIMARY KEY CHECK(id=1), row_count INTEGER NOT NULL CHECK(row_count>=0)) STRICT;
