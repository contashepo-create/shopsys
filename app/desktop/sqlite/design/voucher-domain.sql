-- تعريف علائقي للسندات وتوزيعاتها؛ لا تُستنتج توزيعات تاريخية مفقودة.
CREATE TABLE domain_vouchers (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position>=0),
 voucher_number_utf16 BLOB NOT NULL, created_at_utf16 BLOB, receipt_collector_employee_id INTEGER,
 kind_utf16 BLOB NOT NULL, voucher_date_utf16 BLOB NOT NULL, treasury_utf16 BLOB NOT NULL,
 counter_account_utf16 BLOB NOT NULL, amount_minor INTEGER NOT NULL, description_utf16 BLOB NOT NULL,
 journal_entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
 party_kind_utf16 BLOB, party_id INTEGER, cost_center_id INTEGER, vehicle_id INTEGER, project_id INTEGER,
 unallocated_minor INTEGER, purchase_expense_payable_id INTEGER, fx_out_book_value_minor INTEGER, reversal_entry_id INTEGER,
 allocation_count INTEGER CHECK(allocation_count IS NULL OR allocation_count>=0),
 fx_state INTEGER NOT NULL CHECK(fx_state IN (0,1,2)), transfer_present INTEGER NOT NULL CHECK(transfer_present IN (0,1)),
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE INDEX domain_vouchers_project ON domain_vouchers(project_id,position);
CREATE INDEX domain_vouchers_journal ON domain_vouchers(journal_entry_id);
CREATE TABLE domain_voucher_allocations (
 voucher_id INTEGER NOT NULL REFERENCES domain_vouchers(id) DEFERRABLE INITIALLY DEFERRED,
 position INTEGER NOT NULL CHECK(position>=0), doc_key_utf16 BLOB NOT NULL, doc_label_utf16 BLOB NOT NULL, applied_minor INTEGER NOT NULL,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'), PRIMARY KEY(voucher_id,position)
) STRICT;
CREATE TABLE domain_voucher_transfers (
 voucher_id INTEGER PRIMARY KEY REFERENCES domain_vouchers(id) DEFERRABLE INITIALLY DEFERRED,
 source_branch_id INTEGER NOT NULL, destination_branch_id INTEGER NOT NULL, destination_journal_entry_id INTEGER NOT NULL,
 reversal_entry_id INTEGER, destination_reversal_entry_id INTEGER,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE TABLE domain_voucher_fx (
 voucher_id INTEGER PRIMARY KEY REFERENCES domain_vouchers(id) DEFERRABLE INITIALLY DEFERRED,
 currency_code_utf16 BLOB NOT NULL, amount_minor INTEGER NOT NULL, rate_ppm INTEGER NOT NULL, decimals INTEGER NOT NULL,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE TABLE domain_voucher_manifest (id INTEGER PRIMARY KEY CHECK(id=1), row_count INTEGER NOT NULL CHECK(row_count>=0)) STRICT;
