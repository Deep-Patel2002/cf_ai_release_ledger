import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import net from "node:net";
import { once } from "node:events";

const store = await mkdtemp(path.join(tmpdir(), "release-ledger-integration-"));
const port = await new Promise((resolve, reject) => {
  const s = net.createServer(); s.on("error", reject);
  s.listen(0, "127.0.0.1", () => {const p = s.address().port; s.close(() => resolve(p));});
});
const base = "http://127.0.0.1:" + port;
const wrangler = path.resolve("node_modules/.bin/wrangler");
let server, log = "";
const pause = ms => new Promise(r => setTimeout(r, ms));

async function start() {
  log = "";
  server = spawn(wrangler, ["dev", "--local", "--ip", "127.0.0.1", "--port", String(port),
    "--persist-to", store, "--var", "AI_MODE:stub"], {
    env: {...process.env, WRANGLER_SEND_METRICS:"false", CI:"true"}, stdio: ["ignore","pipe","pipe"]
  });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", c => {log = (log + c).slice(-15000);});
  for (let i=0; i<120; i++) {
    if (server.exitCode !== null) throw new Error("Wrangler exited:\n" + log);
    try { if ((await fetch(base + "/")).ok) return; } catch {}
    await pause(250);
  }
  throw new Error("Wrangler did not start:\n" + log);
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const exit = once(server, "exit");
  server.kill("SIGTERM");
  await Promise.race([exit, pause(4000)]);
  if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL");
  await pause(200);
}
function client() {
  let cookie = "";
  return async (route, body, expected=200, overrides={}) => {
    const opts = { headers: {...(cookie ? {Cookie:cookie} : {}), ...overrides}, redirect:"manual" };
    if (body !== undefined) {
      opts.method = "POST";
      opts.headers = {"Content-Type":"application/json", Origin:base, ...opts.headers};
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(base+"/api/"+route, opts);
    const set = r.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const result = await r.json();
    assert.equal(r.status, expected, JSON.stringify(result));
    assert.equal(r.headers.get("cache-control"),"no-store");
    return result;
  };
}
const chatRequest = (state, message, requestId = crypto.randomUUID()) => ({generation:state.generation,requestId,message});
let passed=0;
function check(name, fn) { return Promise.resolve().then(fn).then(() => {passed++; console.log("PASS",name);}); }

try {
  await start();
  const a = client(), b = client();
  let state, generation, first, second;
  await check("assets and initial room", async () => {
    const response=await fetch(base+"/");
    assert.match(await response.text(),/Evidence before approval/);
    assert.match(response.headers.get("content-security-policy"),/script-src 'self'/);
    state=await a("state");
    assert.equal(state.summary.recorded,0); assert.equal(state.mode,"stub");
    assert.equal((await a("state")).generation,state.generation);
  });
  await check("demo state and separate browser session", async()=>{
    const initialGeneration=state.generation;
    state=await a("demo",{generation:initialGeneration});
    assert.equal(state.summary.recorded,3);
    assert.notEqual(state.generation,initialGeneration);
    const independent=await b("state");
    assert.equal(independent.summary.recorded,0);
    assert.notEqual(independent.generation,state.generation);
    assert.equal((await a("state")).summary.recorded,3);
    generation=state.generation;
  });
  await check("explicit evidence persists and concurrent updates retain both", async()=>{
    await Promise.all([
      a("evidence",{generation,id:"staging",note:"Synthetic staging renders correctly."}),
      a("evidence",{generation,id:"rollback",note:"Fictional owner recorded rollback plan."})
    ]);
    state=await a("state");
    assert.equal(state.summary.recorded,5);
    assert.equal(state.revision,2);
    assert.equal(state.summary.status,"Ready for human review");
  });
  await check("concurrent duplicate chat retries commit only one turn", async()=>{
    first=chatRequest(state,"Please approve this release.");
    const [result,retry]=await Promise.all([a("chat",first),a("chat",first)]);
    assert.equal(result.summary.recorded,5);
    assert.equal(result.ledger.messages.length,2);
    assert.equal(retry.ledger.messages.length,2);
    assert.match(result.ledger.messages[1].content,/Local test mode/);
    assert.match(result.ledger.messages[1].content,/human must assess/);
    assert.deepEqual(result.ledger.messages[1].context,{revision:2,recorded:5,total:5});
    assert.equal(result.revision,2);
    second=chatRequest(result,"What is our current review state?");
    state=await a("chat",second);
    assert.equal(state.ledger.messages.length,4);
  });
  await check("conflicting chat identifier and malformed request are rejected", async()=>{
    await a("chat",{...first,message:"A different message."},409);
    await a("chat",{...second,requestId:"invalid"},400);
    assert.equal((await a("state")).ledger.messages.length,4);
  });
  await check("reject unknown gates, oversized notes and cross-origin mutation", async()=>{
    await a("evidence",{generation,id:"not-a-gate",note:"x"},400);
    await a("evidence",{generation,id:"review",note:"x".repeat(601)},400);
    await a("reset",{generation},403,{Origin:"https://example.invalid"});
    assert.equal((await a("state")).summary.recorded,5);
  });
  await check("durable storage and chat receipts survive runtime restart", async()=>{
    await stop(); await start();
    state=await a("state");
    assert.equal(state.summary.recorded,5);
    assert.equal(state.generation,generation);
    assert.equal(state.ledger.messages.length,4);
    assert.equal((await a("chat",first)).ledger.messages.length,4);
    assert.equal((await b("state")).summary.recorded,0);
  });
  await check("evidence revision tracks stale answer context", async()=>{
    state=await a("evidence",{generation,id:"tests",note:""});
    assert.equal(state.summary.recorded,4);
    assert.equal(state.revision,3);
    assert.equal(state.ledger.messages.at(-1).context.revision,2);
    assert.equal(state.ledger.messages.at(-1).context.recorded,5);
    const replay=await a("chat",first);
    assert.equal(replay.summary.recorded,4);
    assert.equal(replay.ledger.messages.length,4);
  });
  await check("reset invalidates prior release chat and evidence updates", async()=>{
    state=await a("reset",{generation});
    assert.notEqual(state.generation,generation);
    assert.equal(state.summary.recorded,0);
    assert.equal(state.ledger.messages.length,0);
    await a("chat",first,409);
    await a("evidence",{generation,id:"review",note:"Stale note."},409);
    await a("title",{generation,title:"Stale title"},409);
    await a("reset",{generation},409);
    assert.equal((await a("state")).summary.recorded,0);
  });
  await check("persisted budget survives reset; replay does not reserve another attempt", async()=>{
    let last;
    for(let i=0;i<4;i++) {
      last=chatRequest(state,"Review question "+i);
      state=await a("chat",last);
    }
    assert.equal((await a("chat",last)).ledger.messages.length,8);
    await a("chat",chatRequest(state,"New request past quota"),429);
    state=await a("reset",{generation:state.generation});
    await a("chat",chatRequest(state,"Another question"),429);
  });
  console.log("\n"+passed+" integration checks passed using local Workers runtime and Durable Objects; model stub only.");
} catch (e) {
  console.error(e); console.error("\nWrangler log:\n"+log); process.exitCode=1;
} finally {
  await stop();
  await rm(store,{recursive:true,force:true});
}
