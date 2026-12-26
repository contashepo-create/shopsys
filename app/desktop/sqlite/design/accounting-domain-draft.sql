-- مسودة مستقلة للتصميم فقط؛ لا تُنفذ على قاعدة العميل ولا تسجل ترحيلاً.
-- يلزم تشغيل core-domain-draft.sql أولاً وPRAGMA foreign_keys=ON لكل اتصال.
-- لا تمثل هذه الجداول بمفردها سلامة التاريخ أو التوازن أو قفل الفترات.
CREATE TABLE domain_fiscal_years (
  id INTEGER PRIMARY KEY CHECK(id BETWEEN -9007199254740991 AND 9007199254740991),
  position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  name_ar TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL,
  -- قائمة المفاتيح الموجودة أصلاً تميز بين الحقل الغائب والقيمة null.
  present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json) = 'array'),
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_fiscal_years_branch_dates ON domain_fiscal_years(branch_id, start_date, end_date);

CREATE TABLE domain_journal_entries (
  id INTEGER PRIMARY KEY CHECK(id BETWEEN -9007199254740991 AND 9007199254740991),
  position INTEGER NOT NULL UNIQUE CHECK(position >= 0),
  branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  inter_branch_transfer_id INTEGER,
  entry_number INTEGER NOT NULL,
  date TEXT NOT NULL,
  description TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id INTEGER,
  source_collection TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reversed_by_entry_id INTEGER REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
  reverses_entry_id INTEGER REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
  memo_only INTEGER CHECK(memo_only IN (0,1)),
  line_count INTEGER NOT NULL CHECK(line_count >= 0),
  present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json) = 'array'),
  -- الأدلة المتخصصة والحقول غير المعروفة باقية كما جاءت؛ لا تُعد مكتملة التصميم بعد.
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json) = 'object'),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0)
) STRICT;
CREATE INDEX domain_journal_branch_date ON domain_journal_entries(branch_id, date, position);
CREATE INDEX domain_journal_source ON domain_journal_entries(source_type, source_collection, source_id);
CREATE INDEX domain_journal_reverses ON domain_journal_entries(reverses_entry_id);
CREATE INDEX domain_journal_reversed_by ON domain_journal_entries(reversed_by_entry_id);

CREATE TABLE domain_journal_lines (
  entry_id INTEGER NOT NULL REFERENCES domain_journal_entries(id) DEFERRABLE INITIALLY DEFERRED,
  position INTEGER NOT NULL CHECK(position >= 0),
  account_code TEXT NOT NULL,
  debit INTEGER NOT NULL CHECK(debit BETWEEN -9007199254740991 AND 9007199254740991),
  credit INTEGER NOT NULL CHECK(credit BETWEEN -9007199254740991 AND 9007199254740991),
  note TEXT, cost_center_id INTEGER, party_kind TEXT, party_id INTEGER,
  related_branch_id INTEGER REFERENCES domain_branches(id) DEFERRABLE INITIALLY DEFERRED,
  present_keys_json TEXT NOT NULL CHECK(json_valid(present_keys_json) AND json_type(present_keys_json) = 'array'),
  extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json) = 'object'),
  PRIMARY KEY(entry_id, position)
) STRICT;
CREATE INDEX domain_journal_lines_account ON domain_journal_lines(account_code, entry_id);
CREATE INDEX domain_journal_lines_party ON domain_journal_lines(party_kind, party_id, entry_id);
CREATE INDEX domain_journal_lines_cost_center ON domain_journal_lines(cost_center_id, entry_id);
-- يكتشف نقص آخر قيد أو سنة عرضياً؛ لا يحمي من تغيير البيانات والدليل معاً.
CREATE TABLE domain_accounting_manifest (
 collection TEXT PRIMARY KEY CHECK(collection IN ('journal','fiscalYears')),
 row_count INTEGER NOT NULL CHECK(row_count >= 0)
) STRICT;
