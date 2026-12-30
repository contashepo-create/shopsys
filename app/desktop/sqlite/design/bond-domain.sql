-- خطابات الضمان لا تنشئ قيداً إضافياً أثناء الترحيل.
CREATE TABLE domain_bonds (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position>=0),
 project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 bond_number_utf16 BLOB NOT NULL, type_utf16 BLOB NOT NULL, beneficiary_utf16 BLOB NOT NULL,
 amount_minor INTEGER NOT NULL, margin_minor INTEGER NOT NULL, fees_minor INTEGER NOT NULL,
 bank_utf16 BLOB NOT NULL, issue_date_utf16 BLOB NOT NULL, expiry_date_utf16 BLOB NOT NULL, status_utf16 BLOB NOT NULL,
 issue_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 settle_entry_id INTEGER REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE INDEX domain_bonds_project ON domain_bonds(project_id,position);
CREATE INDEX domain_bonds_issue_entry ON domain_bonds(issue_entry_id);
CREATE TABLE domain_bond_manifest (id INTEGER PRIMARY KEY CHECK(id=1), row_count INTEGER NOT NULL CHECK(row_count>=0)) STRICT;
