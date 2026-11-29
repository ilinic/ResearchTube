import assert from "node:assert/strict";
import {createReliabilityTrace} from "../reliability-trace.js";
let now=1700000000000, batches=[], timers=new Map(), sequence=0, fail=false;
const trace=createReliabilityTrace({version:"test",now:()=>now,uuid:()=>"fixture",schedule:(fn,ms)=>{timers.set(++sequence,{fn,ms});return sequence;},cancel:id=>timers.delete(id),send:async events=>{if(fail)throw Error("offline");batches.push(events);}});
for(let i=0;i<1000;i++)trace.add("TEST",{tool:"db_sql",requestId:"id-"+i,password:"SECRET",sql:"SECRET",url:"https://example.test"});
assert.equal(batches.length,0);
assert.equal(timers.size,1);
trace.add("ERROR_TEST",{level:"ERROR",code:"FAIL"});
assert.ok([...timers.values()][0].ms<=1000);
await trace.flush();
assert.ok(batches.length<=4);
assert.doesNotMatch(JSON.stringify(batches),/SECRET|example.test/);
const queued=trace.status().queued;
fail=true;await trace.flush();
assert.equal(trace.status().queued,queued);
now+=3600001;fail=false;await trace.flush();
assert.equal(trace.status().queued,0);
console.log("Reliability trace: bounded batching, retention, retry and privacy OK");

const routineTrace=createReliabilityTrace({version:"test",now:()=>now,uuid:()=>"fixture",schedule:()=>1,cancel:()=>{},send:async events=>routineBatches.push(...events)});
const routineBatches=[];
for(let i=0;i<1000;i++){
  routineTrace.add("AGENT_HTTP_REQUEST_SENT",{tool:"__plan_peek",attempt:1});
  routineTrace.add("EXTENSION_RESPONSE_RECEIVED",{tool:"__plan_peek",attempt:1,httpStatus:200});
}
routineTrace.add("AGENT_HTTP_FAILED",{tool:"__plan_peek",level:"ERROR",code:"TEST_FAILURE"});
await routineTrace.flush();
assert.equal(routineBatches.length,3);
assert.equal(routineBatches.filter(e=>e.event==="SCHEDULER_POLL_AGGREGATE").reduce((n,e)=>n+e.rowsAffected,0),2000);
assert.ok(routineBatches.some(e=>e.code==="TEST_FAILURE"));
