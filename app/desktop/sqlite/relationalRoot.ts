/** تجميع غلاف الحالة من الحقول المتبقية ومجموعات المجال، بلا اعتماد على شجرة القيم. */
type Row=Record<string,unknown>
export type RelationalRootParts={rootKeys:string[];stateKeys:string[];outer:Row;remainder:Row;collections:Row}
const object=(value:unknown):value is Row=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const define=(row:Row,key:string,value:unknown):void=>{Object.defineProperty(row,key,{value,enumerable:true,writable:true,configurable:true})}
function orderedKeys(value:unknown,label:string):string[]{
 if(!Array.isArray(value)||!value.every(key=>typeof key==='string')||new Set(value).size!==value.length)throw new Error(`دليل ترتيب ${label} غير صالح`)
 return value
}
/** يستخرج الجزء غير المصنف وترتيب الحقول دون إسقاط حقول تاريخية غير معروفة. */
export function splitRelationalRoot(root:unknown,collectionKeys:readonly string[]):RelationalRootParts{
 if(!object(root)||!object(root.state))throw new Error('غلاف الحالة غير صالح')
 const state=root.state
 const unique=new Set(collectionKeys)
 if(unique.size!==collectionKeys.length||collectionKeys.some(key=>!Object.hasOwn(state,key)))throw new Error('مجموعات غلاف الحالة غير مكتملة')
 const outer:Row=Object.create(null) as Row,remainder:Row=Object.create(null) as Row,collections:Row=Object.create(null) as Row
 for(const key of Object.keys(root))if(key!=='state')define(outer,key,root[key])
 for(const key of Object.keys(state))define(unique.has(key)?collections:remainder,key,state[key])
 return {rootKeys:Object.keys(root),stateKeys:Object.keys(state),outer,remainder,collections}
}
/** يفشل قبل الإرجاع عند تداخل الملكية أو اختفاء أي حقل من أدلة الترتيب. */
export function composeRelationalRoot(parts:RelationalRootParts):Row{
 if(!object(parts)||!object(parts.outer)||!object(parts.remainder)||!object(parts.collections))throw new Error('أجزاء غلاف الحالة غير صالحة')
 const rootKeys=orderedKeys(parts.rootKeys,'الغلاف'),stateKeys=orderedKeys(parts.stateKeys,'الحالة')
 if(!rootKeys.includes('state')||Object.hasOwn(parts.outer,'state')||rootKeys.length!==Object.keys(parts.outer).length+1||rootKeys.some(key=>key!=='state'&&!Object.hasOwn(parts.outer,key)))throw new Error('حقول غلاف الحالة غير مكتملة')
 const stateSet=new Set([...Object.keys(parts.remainder),...Object.keys(parts.collections)])
 if(Object.keys(parts.remainder).some(key=>Object.hasOwn(parts.collections,key))||stateSet.size!==stateKeys.length||stateKeys.some(key=>!stateSet.has(key)))throw new Error('ملكية حقول الحالة غير متسقة')
 const state:Row=Object.create(null) as Row
 for(const key of stateKeys)define(state,key,Object.hasOwn(parts.collections,key)?parts.collections[key]:parts.remainder[key])
 const root:Row=Object.create(null) as Row
 for(const key of rootKeys)define(root,key,key==='state'?state:parts.outer[key])
 return root
}
