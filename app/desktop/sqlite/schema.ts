import type Database from 'better-sqlite3'
import { backfillJournalLines } from './journalLinesProjection.ts'

/**
 * مخطط قاعدة §101 التنفيذية (وثيقة المعمارية §3.2 و§3.4) — نسخة المخطط 3:
 *   • snapshots: لقطة المتجر الحالية بعقد الجسر القائم (revision تفاؤلي)
 *   • journal: اليومية مسطّحة بأعمدة حقيقية — append-only (الوثيقة: الجداول
 *     الساخنة تُسطَّح حيث يفيد؛ اليومية هي الجدول الساخن للتدقيق)
 *   • audit_log: سجل التدقيق append-only
 *   • c_<مجموعة>: جدول لكل مجموعة بحمولة JSON + أعمدة النسب
 *     (origin_device/origin_branch/updated_at) + Snowflake كهوية صف — كتابة
 *     انتقائية بالفرق (المجموعة المتغيرة فقط)
 *   • doc_numbers: فهرس الترقيم الفريد (فرع، نوع، رقم) — جاهز مسبقاً لـ§103
 *   • sync_outbox: تُنشأ فارغة الآن وتُشغَّل في §103 (لا ترحيل لاحقاً)
 * أي ترحيل قادم يضاف لقائمة MIGRATIONS — وقبل كل ترحيل نسخة احتياطية إلزامية.
 */

export interface SchemaMigration {
  id: number
  name: string
  sql: string
  apply?: (db: Database.Database) => void
}

export const SCHEMA_VERSION = 3

export const MIGRATIONS: readonly SchemaMigration[] = [
  {
    id: 1,
    name: 'أساس §101: snapshots واليومية المسطحة والتدقيق والمجموعات والترقيم وoutbox',
    sql: `
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

      CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, at TEXT NOT NULL);

      CREATE TABLE snapshots (
        store_name TEXT PRIMARY KEY,
        revision INTEGER NOT NULL,
        payload_json TEXT,
        idempotency_key TEXT,
        origin_device TEXT NOT NULL,
        origin_branch TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE journal (
        id INTEGER PRIMARY KEY,
        entry_number INTEGER NOT NULL,
        date TEXT NOT NULL,
        description TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id INTEGER,
        lines_json TEXT NOT NULL,
        created_by TEXT NOT NULL,
        created_at TEXT NOT NULL,
        reversed_by_entry_id INTEGER,
        reverses_entry_id INTEGER,
        origin_device TEXT NOT NULL,
        origin_branch TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );
      CREATE INDEX idx_journal_date ON journal(date);
      CREATE INDEX idx_journal_source ON journal(source_type, source_id);

      CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY,
        at TEXT NOT NULL,
        user TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        ref_key TEXT,
        origin_device TEXT NOT NULL,
        origin_branch TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE doc_numbers (
        branch TEXT NOT NULL DEFAULT '',
        doc_type TEXT NOT NULL,
        number TEXT NOT NULL,
        origin_device TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (branch, doc_type, number)
      );

      CREATE TABLE sync_outbox (
        id TEXT PRIMARY KEY,
        aggregate_type TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        next_attempt_at TEXT,
        created_at TEXT NOT NULL,
        sent_at TEXT
      );
      CREATE INDEX idx_outbox_status ON sync_outbox(status, next_attempt_at);
    `,
  },
  {
    id: 2,
    name: 'إيصال آخر حفظ للقطة مع بصمة أدلتها',
    sql: `
      CREATE TABLE snapshot_save_receipts (
        store_name TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL,
        revision INTEGER NOT NULL,
        request_hash TEXT NOT NULL
      );
    `,
  },
  {
    id: 3,
    name: 'أسطر اليومية العلائقية مع حفظ الدليل القديم وتوثيق الحالات غير القابلة للإسقاط',
    sql: `
      CREATE TABLE journal_line_projection_state (
        journal_id INTEGER PRIMARY KEY REFERENCES journal(id),
        source_digest TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('complete', 'invalid_json', 'invalid_array', 'invalid_line')),
        line_count INTEGER NOT NULL CHECK(line_count >= 0)
      );
      CREATE TABLE journal_lines (
        journal_id INTEGER NOT NULL REFERENCES journal(id),
        line_index INTEGER NOT NULL CHECK(line_index >= 0),
        account_code TEXT,
        debit_minor INTEGER,
        credit_minor INTEGER,
        note TEXT,
        cost_center_id INTEGER,
        party_kind TEXT,
        party_id INTEGER,
        related_branch_id INTEGER,
        raw_json TEXT NOT NULL,
        PRIMARY KEY(journal_id, line_index)
      );
      CREATE INDEX idx_journal_lines_account ON journal_lines(account_code, journal_id);
      CREATE INDEX idx_journal_lines_party ON journal_lines(party_kind, party_id, journal_id);
    `,
    apply: backfillJournalLines,
  },
]

/** أعمدة النسب الإلزامية لكل جدول مجموعة — عقد لا يُخالف لاحقاً (§3.4) */
export const COLLECTION_TABLE_SQL = (table: string): string => `
  CREATE TABLE IF NOT EXISTS "${table}" (
    snowflake_id INTEGER PRIMARY KEY,
    payload_id INTEGER,
    payload_json TEXT NOT NULL,
    origin_device TEXT NOT NULL,
    origin_branch TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    seq INTEGER NOT NULL,
    deleted_at TEXT
  );
`

/** حقول أرقام المستندات المعروفة — تُستخرج لأعمدة doc_numbers الفريدة */
export const DOC_NUMBER_FIELDS: readonly string[] = [
  'invoiceNumber', 'voucherNumber', 'entryNumber', 'extractNumber', 'slipNumber',
  'runNumber', 'fileNumber', 'orderNumber', 'batchNumber', 'advanceNumber',
  'repayNumber', 'chequeNumber', 'receiptNumber', 'transferNumber',
]
