# AI-assisted coding prompt history

This file records the assignment-specific user prompts and the visible implementation direction used during development. Code was generated with OpenAI Codex in a collaborative coding session. Unrelated personal/application history, credentials, and non-task system messages are not included. The application's own runtime LLM prompt is versioned in [src/domain.ts](src/domain.ts).

**Reviewer guide:** the follow-up engineering iteration below pairs four high-signal task prompts with code changes, tradeoffs, and test evidence.

## User prompt 1 — Assignment (December 4, 2026)

> **Optional Assignment: Please share GitHub repo URL for the project here**
>
> We plan to fast track candidates who complete an assignment to build a type of [AI-powered application](https://agents.cloudflare.com/) on Cloudflare. An AI-powered application should include the following components:
>
> - LLM (recommend using Llama 3.3 on Workers AI), or an external LLM of your choice
> - Workflow / coordination (recommend using Workflows, Workers or Durable Objects)
> - User input via chat or voice (recommend using Pages or Realtime)
> - Memory or state
>
> Find additional documentation [here](https://developers.cloudflare.com/agents/).
>
> *Note: AI-assisted coding is encouraged, but you have to submit prompt history.*

### Visible AI implementation response

> I’ll build a Cloudflare-native release-readiness assistant for this assignment: a chat interface that remembers a release’s evidence, summarizes verification status, and keeps deployment decisions under human review. I’ll include the prompt history and deployment instructions in the repository.

Codex consulted official Cloudflare documentation, then implemented the domain model, Worker and Durable Object, Workers AI integration, browser UI, deterministic local model test double, tests and documentation. The assistant chose a user-reported evidence ledger rather than an autonomous deployment system.

## User prompt 2 — Repository publishing authorization

Codex asked:

> May I publish the completed assignment as a new public GitHub repository under Deep-Patel2002 (including the assignment-specific prompt history, but no private résumé data or credentials)?

User answered:

> Yes, create and publish a new public repository

### Visible AI progress response

> The Worker, persistent Durable Object, chat UI, and real Workers AI integration are implemented. All 9 unit tests and 8 local runtime checks pass, including persistence after a restart and session isolation. I’ll check the interface and publish the repository next.

## Validation and follow-up work

Codex ran TypeScript type checking, the local domain test suite, Wrangler's actual local Worker/Durable Object integration tests, the Worker dry-run bundle, and desktop/mobile browser checks. Browser screenshots and the local model stub are labeled honestly. Code and public documentation were reviewed before publication. No additional user coding prompts were supplied during the initial implementation.

## Follow-up engineering iteration (December 4, 2026)

**User request (paraphrased):** improve the prompt history with substantive, real engineering prompts.

The following are **new engineering task prompts drafted by Codex in response to this request and used to guide an actual follow-up implementation**. They are not reconstructed human messages from the initial session. Each prompt is paired with concrete acceptance criteria and observed work; the original history above is unchanged.

### Prompt 3A — Review the design before extending it

> Act as a production-minded engineer reviewing Release Ledger for a release coordination workflow. Read the Worker, Durable Object, domain model, browser client and tests before changing anything. Identify the highest-value reliability gaps in the current implementation. In particular, reason through a lost HTTP response after a chat turn has been committed, a release reset in another tab, and evidence changing after an AI answer. Define system invariants, identify what should live in durable storage versus browser state, and propose a small implementation that preserves the existing product and Cloudflare stack. Do not introduce external services, perform real release actions, or claim a live model result.

**Review outcome:** The original app sequenced operations, but a successfully committed chat could be duplicated if its HTTP response was lost. A tab showing an old release could submit into a reset ledger. Earlier assistant messages had no evidence revision attached. These were more useful to address than adding another framework or service.

**Decisions / invariants:**
- A release generation identifies the ledger; it changes on reset or example replacement. The cookie is still the room boundary.
- Only explicit user mutations change evidence. One evidence revision advances on a changed note or title, not on chat.
- A successfully recorded chat retry must be read-only. A failed or unknown provider response must not manufacture a successful turn.
- Every new response carries the deterministic evidence context used for that answer. A complete checklist still cannot approve a release.

### Prompt 3B — Make chat retries safe, including restart recovery

> Implement a client-generated request identifier for each chat turn. A retry of a successfully recorded request must return the current ledger without appending another turn or invoking the model again. Reject conflicting reuse of the identifier and requests from a previous release generation, even following a Worker restart. Store the successful receipt and conversation together in one durable state update, retain a bounded number of receipts, and preserve the existing ledger on upgrade. Keep the model read-only; an attempted call may still be charged if the process fails before the successful commit, so distinguish this from exactly-once inference. Exercise duplicate concurrent requests, conflicting identifiers, restart persistence, reset isolation, and attempt-budget behavior in deterministic tests. The browser should reuse the same request identifier after a lost response or refresh, but never silently resubmit it against a different release.

**Implemented:** [room state and request contracts](src/room.ts), [Durable Object routing and commit](src/index.ts), and [browser retry state](public/app.js). The last 32 successful request IDs and their normalized messages are retained within a release. Each completed turn and receipt are committed together; replay returns the latest snapshot and does not reserve another inference attempt. A generation mismatch rejects chat and evidence/title/reset writes from stale tabs. The browser keeps only the pending chat request in tab-scoped session storage and restores its draft after reload without automatically sending it.

**Tradeoff:** This is bounded deduplication of successful commits, not exactly-once provider execution. A process failure between inference and durable commit can still lead to an additional model attempt. Older receipts can age out. Within one release, two edits to the same evidence field remain last-writer-wins; independent field changes are preserved.

**Evidence:** [request/replay unit tests](test/room.test.ts), [duplicate, restart, stale-generation and budget runtime tests](test/integration.mjs). A separate local upgrade smoke test ran the previous commit `a6298d5` against temporary storage, then ran this version on the same storage and verified the prior evidence and conversation survived the migration.

### Prompt 3C — Separate model output from deterministic facts

> Make it visible which evidence revision a chat response used. Record the revision and count of user-reported evidence when an answer is committed, and show a stale-context indicator after a later evidence edit. Keep readiness calculated solely from the server-side checklist; model-generated prose must not change it. Extract model response validation into a testable boundary: valid bounded text is accepted; malformed, empty, oversized or rejected responses must not create a successful receipt or modify evidence or conversation. Use synthetic response fixtures rather than claiming live inference tests. Preserve the existing local stub and actual Workers AI integration.

**Implemented:** [response validation and revision capture](src/room.ts), current-ledger instructions in the [runtime prompt](src/domain.ts), and an evidence revision label in the [browser](public/app.js). The stored response context records the revision and recorded/total gate count. Old replies do not change when evidence is edited; the UI warns that their context has changed. Legacy replies are explicitly labeled with an unavailable revision rather than inferred provenance.

**Evidence:** Synthetic rejected calls and unusable model outputs leave the input state intact; a subsequent valid reply can be recorded. A separate fixture deliberately returns an inaccurate readiness claim and confirms that the server-side status remains incomplete. [Unit fixtures](test/room.test.ts) test the provider response shape and state invariants. [Browser screenshot](docs/stale-context.png) shows 4/5 gates currently recorded while the prior response retains its earlier 3/5 context. This validates application behavior, not LLM factual accuracy.

### Prompt 3D — Verify the changes, document tradeoffs, and stop

> Run TypeScript checking, the full deterministic unit suite, the actual local Worker/Durable Object integration suite, the dry-run Worker bundle and a browser smoke test. Demonstrate that a lost response can be retried without duplication, that evidence changes mark old responses as stale, and that the model has no authority to approve a release. Record observed test results, link to the implementation and tests, and clearly distinguish local stub validation from live Workers AI. Keep the prompt history and README truthful. Do not make production-readiness or exactly-once inference claims; publish only after the checks pass.

**Observed final checks (December 4, 2026):**
- TypeScript type check: pass.
- Deterministic unit suite: **19/19 passed** (9 original domain checks plus 10 room/response checks).
- Local Workers/Durable Objects runtime: **10/10 integration checks passed**.
- Browser verification: dropped a successful HTTP response, reloaded the tab, retried the same request ID, observed exactly one conversation turn, saved a note and observed stale-context labeling, then confirmed a stale tab could not write after a reset. Mobile layout had no horizontal overflow.
- Local upgrade smoke: prior `ledger-v1` data retained across the storage migration.
- Worker dry-run build: pass.
- Actual authenticated Llama/Workers AI inference and deployed Cloudflare behavior: **not run**; Cloudflare account authentication remains unavailable.

See [verification evidence](docs/VERIFICATION.md) and the reproducible [browser smoke script](test/browser_smoke.py). These are engineering checks using the deterministic local model stub and synthetic fixtures, not a claim of production adoption or model accuracy.
