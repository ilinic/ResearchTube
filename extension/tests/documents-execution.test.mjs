import assert from "node:assert/strict";
import { memoryToolDefinitions, MEMORY_TOOL_NAMES } from "../scheduled-memory-tools.js";
import { validateLocalArguments } from "../local-mcp-tools.js";
for (const name of ["documents_run_command","documents_http_request"]) {
  assert.ok(MEMORY_TOOL_NAMES.includes(name));
  assert.ok(memoryToolDefinitions().some(t=>t.name===name));
}
const http=memoryToolDefinitions().find(t=>t.name==="documents_http_request");
assert.ok(validateLocalArguments(http.inputSchema,{method:"GET",url:"https://huggingface.co/api/models",auth_env:{Authorization:"Bearer ${HF_TOKEN}"}}));
assert.ok(!validateLocalArguments(http.inputSchema,{method:"GET",url:"https://huggingface.co",headers:{a:123}}));
