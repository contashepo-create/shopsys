-- مسودة معزولة: تُختبر في الذاكرة بعد مسودتي النواة والمحاسبة فقط، ولا تُرحَّل.
-- الربط المؤجل يرفض يتيماً بدلاً من اختلاق مشروع أو قيد أو تعديل التاريخ.
CREATE TABLE domain_project_extracts (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 journal_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 extract_number TEXT NOT NULL, date TEXT NOT NULL, created_at TEXT, description TEXT NOT NULL,
 payment TEXT NOT NULL, gross_minor INTEGER NOT NULL, vat_minor INTEGER NOT NULL,
 retention_minor INTEGER NOT NULL, due_minor INTEGER NOT NULL,
 is_final INTEGER CHECK(is_final IN (0,1)), advance_recovery_minor INTEGER,
 refunded_minor INTEGER, refunded_tax_minor INTEGER, quantity_credit_version INTEGER,
 last_edit_reason TEXT, edited_at TEXT, edit_reversal_entry_id INTEGER,
 -- غياب lines يختلف عن قائمة فارغة، ويحفظ دليل الحضور هذا الفرق.
 line_count INTEGER CHECK(line_count >= 0),
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),
 totals_extra_json TEXT NOT NULL CHECK(json_valid(totals_extra_json) AND json_type(totals_extra_json)='object'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_project_extracts_project_date ON domain_project_extracts(project_id,date,position);
CREATE INDEX domain_project_extracts_journal ON domain_project_extracts(journal_entry_id);
CREATE TABLE domain_project_extract_lines (
 extract_id INTEGER NOT NULL REFERENCES domain_project_extracts(id) DEFERRABLE INITIALLY DEFERRED,
 position INTEGER NOT NULL CHECK(position >= 0), boq_item_id INTEGER NOT NULL,
 code TEXT NOT NULL, description_ar TEXT NOT NULL, prev_progress_percent REAL NOT NULL,
 new_progress_percent REAL NOT NULL, line_value_minor INTEGER NOT NULL,
 contract_qty REAL, unit_price_minor INTEGER, unit TEXT, prev_executed_qty REAL,
 new_executed_qty REAL, previous_qty_estimated INTEGER CHECK(previous_qty_estimated IN (0,1)),
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 PRIMARY KEY(extract_id,position)
) STRICT;
CREATE INDEX domain_project_extract_lines_boq ON domain_project_extract_lines(boq_item_id,extract_id);
CREATE TABLE domain_project_costs (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 journal_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 expense_number TEXT, invoice_ref TEXT, cost_center_id INTEGER, date TEXT NOT NULL,
 kind TEXT NOT NULL, description TEXT NOT NULL, amount_minor INTEGER NOT NULL,
 vat_minor INTEGER, recoverable_vat_confirmed INTEGER CHECK(recoverable_vat_confirmed IN (0,1)),
 gross_minor INTEGER, treasury TEXT, custody_file_id INTEGER, payment TEXT NOT NULL,
 paid_minor INTEGER, due_minor INTEGER, supplier_id INTEGER, source TEXT,
 non_billable INTEGER CHECK(non_billable IN (0,1)),
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_project_costs_project_date ON domain_project_costs(project_id,date,position);
CREATE INDEX domain_project_costs_journal ON domain_project_costs(journal_entry_id);
CREATE TABLE domain_retention_releases (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 journal_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 date TEXT NOT NULL, created_at TEXT, amount_minor INTEGER NOT NULL,
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_retention_releases_project_date ON domain_retention_releases(project_id,date,position);
CREATE TABLE domain_project_finance_manifest (
 collection TEXT PRIMARY KEY CHECK(collection IN ('projectExtracts','projectCosts','retentionReleases','clientAdvances','clientAdvanceRefunds')),
 row_count INTEGER NOT NULL CHECK(row_count >= 0)
) STRICT;
-- الدفعة وردها وثيقتان مستقلتان؛ الأدلة الضريبية لا تُستنتج للسجلات القديمة.
CREATE TABLE domain_client_advances (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 journal_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 date TEXT NOT NULL, created_at TEXT, amount_minor INTEGER NOT NULL, recovered_minor INTEGER NOT NULL,
 refunded_minor INTEGER, recovered_vat_minor INTEGER, refunded_vat_minor INTEGER,
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_client_advances_project_date ON domain_client_advances(project_id,date,position);
CREATE TABLE domain_client_advance_refunds (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 advance_id INTEGER NOT NULL REFERENCES domain_client_advances(id) DEFERRABLE INITIALLY DEFERRED,
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 journal_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 origin_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 document_number TEXT NOT NULL, date TEXT NOT NULL, amount_minor INTEGER NOT NULL,
 net_minor INTEGER NOT NULL, vat_minor INTEGER NOT NULL, treasury TEXT NOT NULL,
 evidence_reference TEXT NOT NULL, tax_notice_reference TEXT, reason TEXT NOT NULL,
 confirmed INTEGER NOT NULL CHECK(confirmed IN (0,1)), created_by TEXT NOT NULL, created_at TEXT NOT NULL,
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_client_advance_refunds_project_date ON domain_client_advance_refunds(project_id,date,position);
CREATE INDEX domain_client_advance_refunds_advance ON domain_client_advance_refunds(advance_id);
