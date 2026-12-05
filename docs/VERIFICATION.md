# Verification

Observed locally on December 4, 2026, using Node.js 22.22.2, Wrangler 4.171.0, and the configured Durable Object runtime.

| Check | Result | Scope |
|---|---|---|
| TypeScript type check | Pass | Worker and domain modules |
| Unit tests | 19/19 pass | 9 original domain checks and 10 room/response checks; synthetic fixtures |
| Integration tests | 10/10 pass | Actual local Worker, assets and Durable Object storage; deterministic AI stub |
| Worker dry-run build | Pass | Bundles code and recognizes Workers AI, Durable Object and assets bindings |
| Desktop browser smoke test | Pass | Discard successful chat response, reload, retry same ID, confirm no duplicate; verify stale-context indicator and stale tab rejection |
| Upgrade smoke | Pass | Prior commit `a6298d5` wrote legacy state; new code preserved evidence and chat on the same local storage |
| Mobile browser smoke test | Pass | 390 px viewport, no horizontal page overflow |
| Browser exceptions during smoke test | None observed | Chromium-based browser |
| Authenticated live Workers AI call | Not run | No authenticated Cloudflare account |
| Live Cloudflare deployment | Not run | Configured but not deployed |

The integration test starts a Wrangler local process with temporary storage, uses two independent cookie sessions, performs concurrent changes and duplicate chats, restarts the runtime on the same storage, and verifies retained data and request budgets. It also checks invalid inputs, conflicting request IDs, stale-generation rejection, current and historical evidence context, cross-origin request rejection, and that a duplicate successful chat does not consume another attempt from the budget.

In a separate upgrade smoke test, the original Worker from commit `a6298d5` wrote a fictional 3/5-gate release and one chat turn to local `ledger-v1` state. The Worker was stopped, and the revised code was started with the same temporary storage and browser session. The returned ledger matched the old ledger; a persisted generation was present on subsequent reads. An explicit staging-note edit then advanced the revision and retained the old chat. This was a local runtime check, not a production migration.

The browser smoke script is in [test/browser_smoke.py](../test/browser_smoke.py). It delivers an actual chat request to the local Worker, intercepts and discards its successful response before the client sees it, reloads the page, and verifies that the same request ID is used for retry without duplication. After a later note edit, the assistant's earlier evidence revision is marked stale. A second tab cannot submit an evidence edit for an old release after a reset.

The screenshots [demo.png](demo.png) and [stale-context.png](stale-context.png) were captured from the running application with a fictional example and deterministic test response. Neither depicts a live LLM call.

No latency, inference accuracy, enterprise readiness or production adoption claim is made.
