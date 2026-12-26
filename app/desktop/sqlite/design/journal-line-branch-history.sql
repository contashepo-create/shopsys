-- تمثيل تجريبي لمعرّف الفرع التاريخي على سطر القيد، مع تمييز غائب/null/رقم.
-- لا نفترض أن معرّفاً تاريخياً يشير إلى فرع حالي؛ قد يكون محذوفاً أو غير معروف.
CREATE TABLE domain_journal_line_branch_history (
 entry_id INTEGER NOT NULL,
 line_position INTEGER NOT NULL CHECK(line_position >= 0),
 presence INTEGER NOT NULL CHECK(presence IN (0,1,2)),
 branch_id INTEGER CHECK(branch_id BETWEEN -9007199254740991 AND 9007199254740991),
 CHECK((presence=2 AND branch_id IS NOT NULL) OR (presence IN (0,1) AND branch_id IS NULL)),
 PRIMARY KEY(entry_id,line_position),
 FOREIGN KEY(entry_id,line_position) REFERENCES domain_journal_lines(entry_id,position) DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE INDEX domain_journal_line_branch_history_branch ON domain_journal_line_branch_history(branch_id,entry_id) WHERE presence=2;
