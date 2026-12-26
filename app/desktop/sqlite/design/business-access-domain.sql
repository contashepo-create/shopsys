-- إسقاطات تصميمية معزولة: الشجرة تحتفظ بجميع الحقول؛ لا تعني الفهارس صحة الصلاحيات أو الضرائب.
CREATE TABLE domain_rental_invoice_index (
 node_id INTEGER PRIMARY KEY, store TEXT NOT NULL CHECK(store='shopsys-data'), position INTEGER NOT NULL CHECK(position>=0),
 record_id INTEGER NOT NULL UNIQUE, invoice_number_utf16 BLOB NOT NULL, contract_id INTEGER NOT NULL,
 date_utf16 BLOB NOT NULL, net_minor INTEGER NOT NULL, vat_minor INTEGER NOT NULL, total_minor INTEGER NOT NULL, journal_entry_id INTEGER NOT NULL,
 FOREIGN KEY(store,node_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX domain_rental_invoice_contract ON domain_rental_invoice_index(contract_id,position);
CREATE TABLE domain_quotation_index (
 node_id INTEGER PRIMARY KEY, store TEXT NOT NULL CHECK(store='shopsys-data'), position INTEGER NOT NULL CHECK(position>=0),
 record_id INTEGER NOT NULL UNIQUE, quote_number_utf16 BLOB NOT NULL, kind_utf16 BLOB NOT NULL, status_utf16 BLOB NOT NULL,
 client_id INTEGER, project_id INTEGER, branch_id INTEGER, date_utf16 BLOB NOT NULL, valid_until_utf16 BLOB NOT NULL,
 FOREIGN KEY(store,node_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX domain_quotation_branch ON domain_quotation_index(branch_id,position);
CREATE TABLE domain_app_user_index (
 node_id INTEGER PRIMARY KEY, store TEXT NOT NULL CHECK(store='shopsys-data'), position INTEGER NOT NULL CHECK(position>=0),
 record_id INTEGER NOT NULL UNIQUE, name_utf16 BLOB NOT NULL, role_id_utf16 BLOB NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)), branch_id INTEGER,
 FOREIGN KEY(store,node_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX domain_app_user_branch ON domain_app_user_index(branch_id,position);
CREATE TABLE domain_custom_role_index (
 node_id INTEGER PRIMARY KEY, store TEXT NOT NULL CHECK(store='shopsys-data'), position INTEGER NOT NULL CHECK(position>=0),
 role_id_utf16 BLOB NOT NULL UNIQUE, name_utf16 BLOB NOT NULL, branch_id INTEGER,
 FOREIGN KEY(store,node_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE domain_tax_config_index (
 node_id INTEGER PRIMARY KEY, store TEXT NOT NULL CHECK(store='shopsys-app'), field_name TEXT NOT NULL UNIQUE CHECK(field_name IN ('einvoice','baseEinvoice')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), tax_number_utf16 BLOB NOT NULL, address_utf16 BLOB NOT NULL, print_qr INTEGER NOT NULL CHECK(print_qr IN (0,1)),
 FOREIGN KEY(store,node_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
