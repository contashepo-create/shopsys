-- تمثيل بنيوي تجريبي كامل لقيم JSON، وليس بديلاً عن مخطط المجال أو ترحيلاً إنتاجياً.
-- UTF-16LE BLOB يحفظ وحدات ترميز JavaScript بما فيها بدائل منفردة، ولا يفسر بيانات الملفات.
CREATE TABLE domain_state_tree_nodes (
 id INTEGER PRIMARY KEY CHECK(id > 0),
 store TEXT NOT NULL CHECK(store IN ('shopsys-data','shopsys-app')),
 parent_id INTEGER,
 position INTEGER NOT NULL CHECK(position >= 0),
 key_utf16 BLOB,
 kind TEXT NOT NULL CHECK(kind IN ('object','array','string','number','boolean','null')),
 text_utf16 BLOB,
 number_ieee754 BLOB,
 bool_value INTEGER,
 child_count INTEGER NOT NULL CHECK(child_count >= 0),
 UNIQUE(store,id),
 FOREIGN KEY(store,parent_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED,
 CHECK(parent_id IS NOT NULL OR (position=0 AND key_utf16 IS NULL)),
 CHECK((kind='string' AND text_utf16 IS NOT NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0)
    OR (kind='number' AND text_utf16 IS NULL AND number_ieee754 IS NOT NULL AND length(number_ieee754)=8 AND bool_value IS NULL AND child_count=0)
    OR (kind='boolean' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NOT NULL AND bool_value IN (0,1) AND child_count=0)
    OR (kind='null' AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL AND child_count=0)
    OR (kind IN ('object','array') AND text_utf16 IS NULL AND number_ieee754 IS NULL AND bool_value IS NULL))
) STRICT;
CREATE UNIQUE INDEX domain_state_tree_single_root ON domain_state_tree_nodes(store) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX domain_state_tree_sibling_order ON domain_state_tree_nodes(store,parent_id,position) WHERE parent_id IS NOT NULL;
CREATE UNIQUE INDEX domain_state_tree_object_keys ON domain_state_tree_nodes(store,parent_id,key_utf16) WHERE parent_id IS NOT NULL AND key_utf16 IS NOT NULL;
CREATE TABLE domain_state_tree_manifest (
 store TEXT PRIMARY KEY CHECK(store IN ('shopsys-data','shopsys-app')),
 root_id INTEGER NOT NULL,
 node_count INTEGER NOT NULL CHECK(node_count > 0),
 FOREIGN KEY(store,root_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
