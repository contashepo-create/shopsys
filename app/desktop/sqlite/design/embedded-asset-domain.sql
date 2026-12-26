-- جرد مرفقات data: المضمنة في شجرة اللقطات؛ ليس تخزين ملفات مُداراً ولا ترحيلاً.
CREATE TABLE domain_embedded_assets (
 id INTEGER PRIMARY KEY CHECK(id > 0),
 metadata_utf16 BLOB NOT NULL,
 encoding TEXT NOT NULL CHECK(encoding IN ('base64','percent')),
 content BLOB NOT NULL
) STRICT;
CREATE TABLE domain_embedded_asset_refs (
 store TEXT NOT NULL CHECK(store IN ('shopsys-data','shopsys-app')),
 node_id INTEGER NOT NULL,
 asset_id INTEGER NOT NULL UNIQUE REFERENCES domain_embedded_assets(id) DEFERRABLE INITIALLY DEFERRED,
 PRIMARY KEY(store,node_id),
 FOREIGN KEY(store,node_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
