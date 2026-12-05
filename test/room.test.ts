import {test} from "node:test";
import assert from "node:assert/strict";
import {newLedger, recordEvidence, sampleLedger, summarize, InputError} from "../src/domain.ts";
import {newRoom, updateRoomEvidence, updateRoomTitle, requireGeneration, checkChatRequest, completeChat, ConflictError, ModelOutputError, MAX_RECEIPTS, parseModelResponse, type RoomState} from "../src/room.ts";

const request = (room: RoomState, message = "What is missing?", requestId = crypto.randomUUID()) => ({ generation: room.generation, requestId, message });

test("new state retains a legacy ledger and initializes a release identity", () => {
  const ledger = recordEvidence(newLedger(), "review", "Synthetic review note.");
  const room = newRoom(ledger);
  assert.equal(room.ledger.evidence.review?.note, "Synthetic review note.");
  assert.equal(room.revision, 0);
  assert.deepEqual(room.receipts, []);
  requireGeneration(room, room.generation);
});

test("evidence revisions advance on content changes but not identical saves", () => {
  let room = newRoom();
  room = updateRoomEvidence(room, "review", "Observed in demo.");
  assert.equal(room.revision, 1);
  assert.equal(updateRoomEvidence(room, "review", " Observed in demo. "), room);
  room = updateRoomTitle(room, "Example");
  assert.equal(room.revision, 2);
  room = updateRoomEvidence(room, "review", "");
  assert.equal(room.revision, 3);
  assert.equal(summarize(room.ledger).recorded, 0);
});

test("reject malformed and older-generation chat or mutation requests", () => {
  const current = newRoom(), older = newRoom();
  assert.throws(() => checkChatRequest(current, {...request(current), requestId:"bad"}), InputError);
  assert.throws(() => checkChatRequest(current, request(older)), ConflictError);
  assert.throws(() => requireGeneration(current, older.generation), ConflictError);
  assert.throws(() => requireGeneration(current, null), InputError);
});

test("a successful turn preserves evidence, captures provenance and records a receipt", async () => {
  const room = updateRoomEvidence(newRoom(sampleLedger()), "staging", "Synthetic observation.");
  const input = request(room);
  const before = structuredClone(room);
  const completed = await completeChat(room, input, async messages => {
    assert.match(messages[1]?.content ?? "", /Synthetic observation/);
    return {response:"The rollback readiness note is missing."};
  });
  assert.deepEqual(room, before);
  assert.equal(completed.revision, room.revision);
  assert.deepEqual(completed.ledger.evidence, room.ledger.evidence);
  assert.deepEqual(completed.ledger.messages.at(-1)?.context, {revision:1, recorded:4, total:5});
  assert.equal(completed.receipts[0]?.requestId, input.requestId);
});

test("a completed request replays without inference; conflicting message is rejected", async () => {
  const start = newRoom();
  const input = request(start);
  let calls = 0;
  const infer = async () => { calls++; return {response:"No evidence yet."}; };
  const saved = await completeChat(start,input,infer);
  assert.equal(checkChatRequest(saved,input).replay,true);
  assert.equal(await completeChat(saved,input,infer),saved);
  assert.equal(calls,1);
  assert.throws(() => checkChatRequest(saved,{...input,message:"A different question."}),ConflictError);
});

test("model response validator accepts bounded text and rejects malformed fixtures", () => {
  assert.equal(parseModelResponse({response:"  Record a staging note.  "}),"Record a staging note.");
  const bad: unknown[] = [null, undefined, 42, "text", [], {}, {response:[]}, {response:"  "}, {response:"x".repeat(4001)}];
  for (const value of bad) assert.throws(() => parseModelResponse(value),ModelOutputError);
});

test("failed inference or unusable output does not mutate ledger or receipts", async () => {
  const room = newRoom(sampleLedger());
  const before=structuredClone(room);
  const input=request(room);
  await assert.rejects(completeChat(room,input,async () => {throw new Error("Synthetic provider timeout");}),/Synthetic provider timeout/);
  await assert.rejects(completeChat(room,input,async () => ({response:""})),ModelOutputError);
  assert.deepEqual(room,before);
  assert.equal(checkChatRequest(room,input).replay,false);
  const recovered=await completeChat(room,input,async () => ({response:"Evidence remains incomplete."}));
  assert.equal(recovered.ledger.messages.length,2);
});

test("receipt memory is bounded independently of retained conversation", async () => {
  let room=newRoom();
  const first=request(room,"First");
  room=await completeChat(room,first,async () => ({response:"Answer"}));
  for(let i=0;i<MAX_RECEIPTS;i++) room=await completeChat(room,request(room,"Question "+i),async()=>({response:"Answer"}));
  assert.equal(room.receipts.length,MAX_RECEIPTS);
  assert.equal(room.receipts.some(r=>r.requestId===first.requestId),false);
  assert.equal(room.ledger.messages.length,24);
});

test("historical answer metadata is unchanged after a later evidence edit",async()=>{
  const start=newRoom(sampleLedger());
  const answered=await completeChat(start,request(start),async()=>({response:"Two gates are missing."}));
  const updated=updateRoomEvidence(answered,"staging","Synthetic staging check.");
  assert.equal(updated.revision,1);
  assert.equal(updated.ledger.messages.at(-1)?.context?.revision,0);
  assert.equal(updated.ledger.messages.at(-1)?.context?.recorded,3);
  assert.equal(summarize(updated.ledger).recorded,4);
});

test("synthetic incorrect model claim cannot promote the deterministic checklist",async()=>{
  const room=newRoom(sampleLedger());
  const completed=await completeChat(room,request(room),async()=>({response:"All five gates are complete."}));
  assert.equal(completed.ledger.messages.at(-1)?.content,"All five gates are complete.");
  assert.equal(summarize(completed.ledger).recorded,3);
  assert.equal(summarize(completed.ledger).status,"Evidence incomplete");
  assert.deepEqual(completed.ledger.evidence,room.ledger.evidence);
});
