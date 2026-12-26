-- مالك مقترح لكل حقل حالة أعلى المستوى، مع الاحتفاظ بالحقول التاريخية غير المصنفة.
-- لا يثبت هذا ملكية الحقول المتداخلة ولا يمثل عقد صلاحيات أو مخططاً إنتاجياً.
CREATE TABLE domain_state_field_ownership (
 store TEXT NOT NULL CHECK(store IN ('shopsys-data','shopsys-app')),
 node_id INTEGER NOT NULL,
 field_key_utf16 BLOB NOT NULL,
 responsibility TEXT NOT NULL,
 known INTEGER NOT NULL CHECK(known IN (0,1)),
 PRIMARY KEY(store,node_id),
 UNIQUE(store,field_key_utf16),
 FOREIGN KEY(store,node_id) REFERENCES domain_state_tree_nodes(store,id) DEFERRABLE INITIALLY DEFERRED
) STRICT;
