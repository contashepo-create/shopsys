-- تصميم أولي قابل للاختبار فقط. ليس ترحيلاً، ولا يُنفَّذ على قاعدة التشغيل.
-- المقادير المالية بالوحدة الصغرى الصحيحة. extension_json يحتفظ بالحقول
-- غير الممثلة حتى يُحسم تفكيكها؛ لا يجيز إسقاط حقول معروفة أو أدلة قديمة.
-- يجب تفعيل foreign_keys على كل اتصال؛ فحص العلاقات المؤجلة يتم عند COMMIT.
CREATE TABLE domain_branches (
  id INTEGER PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE CHECK (position >= 0),
  name_ar TEXT NOT NULL,
  is_main INTEGER NOT NULL CHECK (is_main IN (0, 1)),
  warehouse_id INTEGER NOT NULL REFERENCES domain_warehouses(id) DEFERRABLE INITIALLY DEFERRED,
  treasury_code TEXT NOT NULL,
  address TEXT, phone TEXT, manager_name TEXT,
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  modules_mode TEXT CHECK (modules_mode IN ('all', 'custom')),
  activity_id TEXT,
  extension_json TEXT NOT NULL CHECK (json_valid(extension_json) AND json_type(extension_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
-- لا نفرض فرعاً رئيسياً وحيداً على التاريخ القديم قبل إثبات القاعدة والهجرة.
CREATE TABLE domain_branch_modules (
  branch_id INTEGER NOT NULL REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  position INTEGER NOT NULL CHECK (position >= 0),
  module TEXT NOT NULL,
  PRIMARY KEY (branch_id, position)
);
CREATE TABLE domain_customers (
  id INTEGER PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE CHECK (position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  name_ar TEXT NOT NULL, phone TEXT NOT NULL,
  credit_limit_minor INTEGER NOT NULL,
  notes TEXT NOT NULL,
  tax_number TEXT NOT NULL, commercial_reg TEXT NOT NULL,
  email TEXT NOT NULL, address TEXT NOT NULL, city TEXT NOT NULL,
  postal_code TEXT NOT NULL, building_no TEXT NOT NULL, national_id TEXT NOT NULL,
  active INTEGER CHECK (active IN (0, 1)),
  price_list_id INTEGER, loyalty_points REAL,
  customer_type TEXT, contact_person TEXT, contact_role TEXT, contact_phone TEXT, contact_email TEXT,
  extension_json TEXT NOT NULL CHECK (json_valid(extension_json) AND json_type(extension_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE INDEX domain_customers_branch_name ON domain_customers(branch_id, name_ar);
CREATE TABLE domain_projects (
  id INTEGER PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE CHECK (position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  client_id INTEGER REFERENCES domain_customers(id) DEFERRABLE INITIALLY DEFERRED,
  code TEXT NOT NULL, name_ar TEXT NOT NULL, client_name TEXT NOT NULL,
  contract_value_minor INTEGER NOT NULL,
  retention_percent REAL NOT NULL,
  start_date TEXT NOT NULL, status TEXT NOT NULL,
  operational_status TEXT, completed_at TEXT, final_settlement_id INTEGER,
  notes TEXT NOT NULL, contract_number TEXT, location TEXT, expected_end_date TEXT,
  manager_employee_id INTEGER,
  actual_handover_date TEXT, defects_liability_months INTEGER,
  revenue_recognition TEXT, revenue_recognition_evidence TEXT,
  extension_json TEXT NOT NULL CHECK (json_valid(extension_json) AND json_type(extension_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE INDEX domain_projects_branch ON domain_projects(branch_id);
CREATE INDEX domain_projects_client ON domain_projects(client_id);

CREATE TABLE domain_warehouses (
  id INTEGER PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE CHECK (position >= 0),
  name_ar TEXT NOT NULL,
  is_main INTEGER NOT NULL CHECK (is_main IN (0,1)),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  extension_json TEXT NOT NULL CHECK (json_valid(extension_json) AND json_type(extension_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE INDEX domain_warehouses_branch ON domain_warehouses(branch_id);
CREATE TABLE domain_suppliers (
  id INTEGER PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE CHECK (position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  name_ar TEXT NOT NULL, phone TEXT NOT NULL, notes TEXT NOT NULL,
  tax_number TEXT NOT NULL, commercial_reg TEXT NOT NULL,
  email TEXT NOT NULL, address TEXT NOT NULL, city TEXT NOT NULL,
  postal_code TEXT NOT NULL, building_no TEXT NOT NULL, national_id TEXT NOT NULL,
  contact_person TEXT, category TEXT, payment_terms_days INTEGER,
  bank_name TEXT, iban TEXT, active INTEGER CHECK (active IN (0,1)),
  return_window_days INTEGER,
  extension_json TEXT NOT NULL CHECK (json_valid(extension_json) AND json_type(extension_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE INDEX domain_suppliers_branch_name ON domain_suppliers(branch_id,name_ar);

CREATE TABLE domain_items (
  id INTEGER PRIMARY KEY,
  position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  warehouse_id INTEGER REFERENCES domain_warehouses(id) DEFERRABLE INITIALLY DEFERRED,
  name_ar TEXT NOT NULL, sku TEXT, category_id INTEGER,
  base_unit TEXT, cost_minor INTEGER, stock_value_minor INTEGER,
  stock_qty REAL, price_minor INTEGER, min_qty REAL,
  track_expiry INTEGER CHECK(track_expiry IN (0,1)),
  track_serial INTEGER CHECK(track_serial IN (0,1)),
  warranty_months INTEGER, sold_by_weight INTEGER CHECK(sold_by_weight IN (0,1)),
  is_service INTEGER CHECK(is_service IN (0,1)),
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
);
CREATE INDEX domain_items_branch_name ON domain_items(branch_id,name_ar);
CREATE INDEX domain_items_warehouse ON domain_items(warehouse_id);

-- الطرف قد يكون نقدياً برمز 0 في البيانات القديمة؛ لا يُنشأ مرجع مفتاح خارجي
-- إلا بعد تحديد عقد النقدي والمفقود لجميع الإصدارات.
CREATE TABLE domain_sales (
  id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  customer_id INTEGER, project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
  warehouse_id INTEGER REFERENCES domain_warehouses(id) DEFERRABLE INITIALLY DEFERRED,
  invoice_number TEXT, ref_code TEXT, sale_date TEXT NOT NULL, payment TEXT,
  paid_minor INTEGER, invoice_discount_percent REAL, journal_entry_id INTEGER,
  tax_percent REAL, tax_inclusive INTEGER CHECK(tax_inclusive IN (0,1)),
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
);
CREATE INDEX domain_sales_branch_date ON domain_sales(branch_id,sale_date);
CREATE TABLE domain_sale_lines (
  document_id INTEGER NOT NULL REFERENCES domain_sales(id) DEFERRABLE INITIALLY DEFERRED,
  position INTEGER NOT NULL CHECK(position>=0),
  item_id INTEGER REFERENCES domain_items(id) DEFERRABLE INITIALLY DEFERRED,
  warehouse_id INTEGER REFERENCES domain_warehouses(id) DEFERRABLE INITIALLY DEFERRED,
  name_ar TEXT, qty REAL, unit_price_minor INTEGER, unit_cost_minor INTEGER,
  discount_percent REAL, sold_by_weight INTEGER CHECK(sold_by_weight IN (0,1)),
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
  PRIMARY KEY(document_id,position)
);
CREATE TABLE domain_purchases (
  id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  supplier_id INTEGER, project_id INTEGER REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
  warehouse_id INTEGER REFERENCES domain_warehouses(id) DEFERRABLE INITIALLY DEFERRED,
  invoice_number TEXT, ref_code TEXT, purchase_date TEXT NOT NULL,
  goods_total_minor INTEGER, expenses_total_minor INTEGER, grand_total_minor INTEGER,
  supplier_due_minor INTEGER, paid_minor INTEGER, journal_entry_id INTEGER,
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
);
CREATE INDEX domain_purchases_branch_date ON domain_purchases(branch_id,purchase_date);
CREATE TABLE domain_purchase_lines (
  document_id INTEGER NOT NULL REFERENCES domain_purchases(id) DEFERRABLE INITIALLY DEFERRED,
  position INTEGER NOT NULL CHECK(position>=0),
  item_id INTEGER REFERENCES domain_items(id) DEFERRABLE INITIALLY DEFERRED,
  warehouse_id INTEGER REFERENCES domain_warehouses(id) DEFERRABLE INITIALLY DEFERRED,
  qty REAL, ordered_qty REAL, rejected_qty REAL, unit_price_minor INTEGER,
  expense_share_minor INTEGER, landed_unit_cost_minor INTEGER,
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
  PRIMARY KEY(document_id,position)
);
-- دليل عدد المجموعات يكشف فقد آخر سجل، لكنه ليس دليلاً ضد تعديل متزامن له وللبيانات.
CREATE TABLE domain_core_manifest (
  collection TEXT PRIMARY KEY CHECK(collection IN ('branches','customers','warehouses','suppliers','items','projects','sales','purchases')),
  row_count INTEGER NOT NULL CHECK(row_count >= 0)
) STRICT;
