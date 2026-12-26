-- مسودة مستقلّة للتصميم فقط. تُنشأ في قاعدة ذاكرة اختبارية بعد core-domain-draft.sql.
-- الدفعات والسيريالات ومصفوفة المتغيرات دفاتر إرشادية، ولا يُفترض تساويها مع الإجمالي.
CREATE TABLE domain_stock_moves (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 item_id INTEGER NOT NULL REFERENCES domain_items(id) DEFERRABLE INITIALLY DEFERRED,
 date TEXT NOT NULL, qty_delta REAL NOT NULL, balance_after REAL NOT NULL,
 reason TEXT NOT NULL, doc_type TEXT NOT NULL, doc_id INTEGER NOT NULL, by_user TEXT NOT NULL,
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json) = 'array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json) = 'object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_stock_moves_item_date ON domain_stock_moves(item_id,date,position);
CREATE INDEX domain_stock_moves_document ON domain_stock_moves(doc_type,doc_id);
CREATE TABLE domain_stock_batches (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 item_id INTEGER NOT NULL REFERENCES domain_items(id) DEFERRABLE INITIALLY DEFERRED,
 warehouse_id INTEGER REFERENCES domain_warehouses(id) DEFERRABLE INITIALLY DEFERRED,
 lot_number TEXT, expiry_date TEXT, qty REAL NOT NULL, purchase_id INTEGER, received_at TEXT NOT NULL,
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json) = 'array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json) = 'object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_stock_batches_fefo ON domain_stock_batches(item_id,warehouse_id,expiry_date,received_at);
CREATE TABLE domain_serial_units (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
 item_id INTEGER NOT NULL REFERENCES domain_items(id) DEFERRABLE INITIALLY DEFERRED,
 serial TEXT NOT NULL, status TEXT NOT NULL, purchase_id INTEGER, batch_id INTEGER,
 sale_id INTEGER, insured_claim_id INTEGER, maintenance_ticket_id INTEGER, sale_return_id INTEGER,
 sold_at TEXT, warranty_months INTEGER NOT NULL, received_at TEXT NOT NULL,
 extended_warranty_months INTEGER, extended_warranty_provider TEXT,
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json) = 'array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json) = 'object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
-- لا نفترض فريداً أو علاقة دفعة صالحة في التاريخ القديم قبل جرده.
CREATE INDEX domain_serial_units_serial ON domain_serial_units(serial);
CREATE INDEX domain_serial_units_item_status ON domain_serial_units(item_id,status);
CREATE TABLE domain_variant_stock (
 position INTEGER PRIMARY KEY CHECK(position >= 0),
 item_id INTEGER NOT NULL REFERENCES domain_items(id) DEFERRABLE INITIALLY DEFERRED,
 color TEXT NOT NULL, size TEXT NOT NULL, qty REAL NOT NULL,
 present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json) = 'array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json) = 'object'),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_variant_stock_item ON domain_variant_stock(item_id,color,size);
-- دليل العدد والترتيب يكتشف فقد آخر صف عرضياً، وليس حماية من التلاعب بالدليل نفسه.
CREATE TABLE domain_inventory_manifest (
 collection TEXT PRIMARY KEY CHECK(collection IN ('stockMoves','batches','serials','variantStocks')),
 row_count INTEGER NOT NULL CHECK(row_count >= 0)
) STRICT;
