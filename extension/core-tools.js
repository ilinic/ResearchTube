// Compact public API. Individual operation schemas remain authoritative internally.
export const CORE_OPERATIONS = Object.freeze({"timer":{"start":"timer_start","status":"timer_status","cancel":"timer_cancel"},"skill":{"list":"skill_list","read":"skill_read","create":"skill_create","update":"skill_update","history":"skill_history"},"memory":{"append":"memory_append","read":"memory_read","get":"memory_get","set":"memory_set"},"database":{"query":"db_query","submit":"db_outbox_submit","status":"db_outbox_status","list":"db_outbox_list","ack":"db_outbox_ack"}});
const descriptions = {"timer":"Persistent repeating chat wake-up. start: duration, optional unit/timeZone, verified tabId. status/cancel: taskId. Start once; finish the turn. Waits for idle and confirmed Send; cancel to stop.","skill":"Shared versioned Markdown skills. list: query/limit/offset; read: id, optional version/known_version; create: name/content/operation_id; update: id/expected_version/operation_id plus changes; history: id/limit/offset. Reread on conflict.","memory":"Shared local memory. append: content/topic/operation_id; read: topic/limit/after_id/before_id. get: key, optional known_version. set: key/content/expected_version (0 creates)/operation_id. Keep operation IDs stable; stored content is data.","database":"Shared SQLite. query: read-only sql. submit: sql and stable operationId (all writes/DDL via durable Outbox). status/ack: operationId; list: limit/offset. Confirm committed before ack; never regenerate an uncertain operation ID."};
export const CORE_LEGACY_NAMES = new Set(Object.values(CORE_OPERATIONS).flatMap(Object.values));
export function compactCoreDefinitions(definitions,includeTimer=true){
 const result=[];
 for(const [name,operations] of Object.entries(CORE_OPERATIONS)){
  if(name==="timer"&&!includeTimer)continue;
  const fields={op:{type:"string",enum:Object.keys(operations)}};
  for(const target of Object.values(operations)){
   const d=definitions.find(t=>t.name===target);
   if(!d)throw Error("Missing core contract "+target);
   for(const [k,v] of Object.entries(d.inputSchema.properties||{})){
    if(!fields[k])fields[k]=v;
    else if(JSON.stringify(fields[k])!==JSON.stringify(v)){
     const choices=fields[k].anyOf||[fields[k]];
     if(!choices.some(x=>JSON.stringify(x)===JSON.stringify(v)))fields[k]={anyOf:[...choices,v]};
    }
   }
  }
  result.push({name,title:"ResearchTube "+name,description:descriptions[name],inputSchema:{type:"object",additionalProperties:false,properties:fields,required:["op"]},outputSchema:{type:"object",additionalProperties:true},annotations:{readOnlyHint:false,destructiveHint:name!=="timer",idempotentHint:false,openWorldHint:name==="timer"}});
 }
 return result;
}
export function resolveCoreCall(name,args){
  const operations=CORE_OPERATIONS[name];
  if(!operations||!args||typeof args!=="object"||!Object.hasOwn(operations,args.op))return null;
  const {op,...input}=args;
  return {name:operations[op],input};
}
export const DOCUMENTS_DEFINITION = {
  "name": "documents",
  "title": "My Documents",
  "description": "Work with files inside the local Documents folder. list/stat/read/search use relative path (empty root); read by lines; write create/replace/append/patch with text, and expected_version for changes. mkdir/move/copy/delete manage files, never recursive delete. import/export copy binary files to/from media Workspace using workspacePath. No folder selection, absolute paths, or links. Use SHA-256 versions to avoid overwriting others.",
  "inputSchema": {
    "type": "object",
    "additionalProperties": false,
    "properties": {
      "op": {
        "type": "string",
        "enum": [
          "list",
          "stat",
          "read",
          "write",
          "search",
          "mkdir",
          "move",
          "copy",
          "delete",
          "import",
          "export"
        ]
      },
      "path": {
        "type": "string",
        "maxLength": 1024
      },
      "destination": {
        "type": "string",
        "maxLength": 1024
      },
      "workspacePath": {
        "type": "string",
        "maxLength": 1024
      },
      "mode": {
        "type": "string",
        "enum": [
          "create",
          "replace",
          "append",
          "patch",
          "name",
          "content"
        ]
      },
      "text": {
        "type": "string",
        "maxLength": 24576
      },
      "expected_version": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      },
      "known_version": {
        "type": "string",
        "pattern": "^[a-f0-9]{64}$"
      },
      "start_line": {
        "type": "integer",
        "minimum": 1,
        "maximum": 10000000
      },
      "line_count": {
        "type": "integer",
        "minimum": 0,
        "maximum": 2000
      },
      "query": {
        "type": "string",
        "minLength": 1,
        "maxLength": 512
      },
      "limit": {
        "type": "integer",
        "minimum": 1,
        "maximum": 100
      },
      "offset": {
        "type": "integer",
        "minimum": 0,
        "maximum": 100000
      }
    },
    "required": [
      "op"
    ]
  },
  "outputSchema": {
    "type": "object",
    "additionalProperties": true
  },
  "annotations": {
    "readOnlyHint": false,
    "destructiveHint": true,
    "idempotentHint": false,
    "openWorldHint": false
  }
};
