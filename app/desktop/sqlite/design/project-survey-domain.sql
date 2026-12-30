-- جداول الحصر ومراجعاته: تبقى الكميات التاريخية كما سجلت دون اشتقاق من نسب.
CREATE TABLE domain_project_surveys (
 id INTEGER PRIMARY KEY, position INTEGER NOT NULL UNIQUE CHECK(position>=0),
 project_id INTEGER NOT NULL REFERENCES domain_projects(id) DEFERRABLE INITIALLY DEFERRED,
 branch_id INTEGER, created_at_utf16 BLOB NOT NULL, is_final INTEGER NOT NULL CHECK(is_final IN (0,1)),
 line_count INTEGER NOT NULL CHECK(line_count>=0), revision_count INTEGER NOT NULL CHECK(revision_count>=0),
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object')
) STRICT;
CREATE INDEX domain_project_surveys_project ON domain_project_surveys(project_id,position);
CREATE TABLE domain_project_survey_revisions (
 survey_id INTEGER NOT NULL REFERENCES domain_project_surveys(id) DEFERRABLE INITIALLY DEFERRED,
 position INTEGER NOT NULL CHECK(position>=0), revision INTEGER NOT NULL, at_utf16 BLOB NOT NULL,
 by_utf16 BLOB NOT NULL, source_utf16 BLOB NOT NULL, measurement_date_utf16 BLOB, extract_id INTEGER,
 reason_utf16 BLOB NOT NULL, is_final INTEGER NOT NULL CHECK(is_final IN (0,1)), line_count INTEGER NOT NULL CHECK(line_count>=0),
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 PRIMARY KEY(survey_id,position)
) STRICT;
CREATE TABLE domain_project_survey_lines (
 survey_id INTEGER NOT NULL REFERENCES domain_project_surveys(id) DEFERRABLE INITIALLY DEFERRED,
 position INTEGER NOT NULL CHECK(position>=0), boq_item_id INTEGER NOT NULL, cumulative_qty REAL NOT NULL,
 contract_qty REAL, unit_price_minor INTEGER, unit_utf16 BLOB,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 PRIMARY KEY(survey_id,position)
) STRICT;
CREATE TABLE domain_project_survey_revision_lines (
 survey_id INTEGER NOT NULL, revision_position INTEGER NOT NULL, position INTEGER NOT NULL CHECK(position>=0),
 boq_item_id INTEGER NOT NULL, cumulative_qty REAL NOT NULL, contract_qty REAL, unit_price_minor INTEGER, unit_utf16 BLOB,
 keys_json TEXT NOT NULL CHECK(json_valid(keys_json) AND json_type(keys_json)='array'),
 extension_json TEXT NOT NULL CHECK(json_valid(extension_json) AND json_type(extension_json)='object'),
 PRIMARY KEY(survey_id,revision_position,position),
 FOREIGN KEY(survey_id,revision_position) REFERENCES domain_project_survey_revisions(survey_id,position) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE domain_project_survey_manifest (id INTEGER PRIMARY KEY CHECK(id=1), row_count INTEGER NOT NULL CHECK(row_count>=0)) STRICT;
