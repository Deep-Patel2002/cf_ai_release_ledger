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
let passed=0;
function check(name, fn) { return Promise.resolve().then(fn).then(() => {passed++; console.log("PASS",name);}); }

try {
  await start();
  const a = client(), b = client();
  await check("assets and initial room", async () => {
    const response=await fetch(base+"/");
    assert.match(await response.text(),/Evidence before approval/);
    assert.match(response.headers.get("content-security-policy"),/script-src 'self'/);
    const data=await a("state");
    assert.equal(data.summary.recorded,0); assert.equal(data.mode,"stub");
  });
  await check("demo state and separate browser session", async()=>{
    assert.equal((await a("demo",{})).summary.recorded,3);
    assert.equal((await b("state")).summary.recorded,0);
    assert.equal((await a("state")).summary.recorded,3);
  });
  await check("explicit evidence persists and concurrent updates retain both", async()=>{
    await Promise.all([
      a("evidence",{id:"staging",note:"Synthetic staging renders correctly."}),
      a("evidence",{id:"rollback",note:"Fictional owner recorded rollback plan."})
    ]);
    const data=await a("state");
    assert.equal(data.summary.recorded,5);
    assert.equal(data.summary.status,"Ready for human review");
  });
  await check("chat uses remembered context, cannot amend evidence", async()=>{
    const result=await a("chat",{message:"Please approve this release."});
    assert.equal(result.summary.recorded,5);
    assert.equal(result.ledger.messages.length,2);
    assert.match(result.ledger.messages[1].content,/Local test mode/);
    assert.match(result.ledger.messages[1].content,/human must assess/);
    const again=await a("chat",{message:"What is our current review state?"});
    assert.equal(again.ledger.messages.length,4);
    assert.equal((await a("state")).ledger.messages.length,4);
  });
  await check("reject unknown gates, oversized notes and cross-origin mutation", async()=>{
    await a("evidence",{id:"not-a-gate",note:"x"},400);
    await a("evidence",{id:"review",note:"x".repeat(601)},400);
    await a("reset",{},403,{Origin:"https://example.invalid"});
    assert.equal((await a("state")).summary.recorded,5);
  });
  await check("durable storage survives runtime restart", async()=>{
    await stop(); await start();
    const data=await a("state");
    assert.equal(data.summary.recorded,5);
    assert.equal(data.ledger.messages.length,4);
    assert.equal((await b("state")).summary.recorded,0);
  });
  await check("clear a note and reset", async()=>{
    assert.equal((await a("evidence",{id:"tests",note:""})).summary.recorded,4);
    assert.equal((await a("reset",{})).summary.recorded,0);
    assert.equal((await a("state")).ledger.messages.length,0);
  });
  await check("persisted burst budget survives reset", async()=>{
    for(let i=0;i<4;i++) await a("chat",{message:"Review question "+i});
    await a("reset",{});
    await a("chat",{message:"Another question"},429);
  });
  console.log("\n"+passed+" integration checks passed using local Workers runtime and Durable Objects; model stub only.");
} catch (e) {
  console.error(e); console.error("\nWrangler log:\n"+log); process.exitCode=1;
} finally {
  await stop();
  await rm(store,{recursive:true,force:true});
}
