import {test} from "node:test";
import assert from "node:assert/strict";
import {appendTurn, consumeBudget, GATES, modelMessages, newLedger, recordEvidence, renameLedger, sampleLedger, stubAnswer, summarize, MAX_HISTORY, InputError, SYSTEM_PROMPT} from "../src/domain.ts";

test("empty ledger reports all gates unknown", () => {
  const s = summarize(newLedger());
  assert.equal(s.recorded, 0); assert.equal(s.outstanding.length, 5);
  assert.equal(s.status, "Evidence incomplete");
});
test("sample is synthetic and has two missing gates", () => {
  const ledger = sampleLedger();
  assert.match(ledger.title, /Example/);
  assert.deepEqual(summarize(ledger).outstanding, ["staging", "rollback"]);
});
test("only explicit evidence entries change count; clearing restores unknown", () => {
  let ledger = recordEvidence(newLedger(), "review", "  Human reviewed the fictional change.  ");
  assert.equal(ledger.evidence.review?.note, "Human reviewed the fictional change.");
  assert.equal(summarize(ledger).recorded, 1);
  ledger = recordEvidence(ledger, "review", " ");
  assert.equal(summarize(ledger).recorded, 0);
});
test("all notes means ready for human review, never approval", () => {
  let ledger = newLedger();
  for (const g of GATES) ledger = recordEvidence(ledger, g.id, "Observed in demo.");
  assert.equal(summarize(ledger).status, "Ready for human review");
  assert.match(stubAnswer(ledger), /human must assess/);
});
test("invalid gate, oversized note and invalid title are rejected", () => {
  assert.throws(() => recordEvidence(newLedger(), "wrong", "x"), InputError);
  assert.throws(() => recordEvidence(newLedger(), "review", "x".repeat(601)), InputError);
  assert.throws(() => renameLedger(newLedger(), "  "), InputError);
  assert.throws(() => recordEvidence(newLedger(), "review", null), InputError);
});
test("context includes current evidence and prior turns; chat cannot mutate gates", () => {
  let ledger = sampleLedger();
  const before = summarize(ledger);
  ledger = appendTurn(ledger, "What is missing?", "Staging and rollback.");
  const messages = modelMessages(ledger, "What did you say?");
  assert.equal(messages[0]?.content, SYSTEM_PROMPT);
  assert.match(messages[1]?.content ?? "", /Staging verification/);
  assert.match(messages[3]?.content ?? "", /Staging and rollback/);
  assert.deepEqual(summarize(ledger), before);
});
test("history stays bounded", () => {
  let ledger = newLedger();
  for (let i = 0; i < 30; i++) ledger = appendTurn(ledger, "question " + i, "answer");
  assert.equal(ledger.messages.length, MAX_HISTORY);
  assert.equal(ledger.messages.at(-2)?.content, "question 29");
  assert.equal(modelMessages(ledger, "follow-up").length, 11);
});
test("test mode is clearly labeled", () => {
  assert.match(stubAnswer(sampleLedger()), /Local test mode/);
  assert.match(stubAnswer(sampleLedger()), /Staging verification, Rollback readiness/);
});
test("chat attempt budget includes burst and day limits", () => {
  const now = 100_000_000;
  assert.equal(consumeBudget([now-1, now-2, now-3, now-4, now-5, now-6], now).allowed, false);
  assert.equal(consumeBudget([now-90_000], now).allowed, true);
  assert.equal(consumeBudget(Array.from({length:30},(_,i)=>now-i*100_000), now).allowed, false);
  assert.equal(consumeBudget([now-86_400_001], now).attempts.length, 1);
});
