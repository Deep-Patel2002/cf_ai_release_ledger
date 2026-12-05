# Release Ledger

**Evidence before approval.** A stateful AI release-readiness workspace built for Cloudflare's optional AI application assignment.

A release coordinator records observations for five verification gates, then asks an LLM to identify missing evidence, summarize context, or draft a human-review handoff. The assistant is read-only: it cannot change evidence, operate infrastructure, run commands, or approve a release. The app distinguishes a missing note from user-reported evidence and a complete checklist from authorization to deploy.

![Release Ledger running in the local test mode with a fictional release](docs/demo.png)

## Assignment coverage

| Requirement | Implementation |
|---|---|
| LLM | Cloudflare Workers AI, using `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| Workflow / coordination | A TypeScript Worker routes requests to a per-session Durable Object; the object sequences complete read–infer–persist turns |
| User input | Responsive browser chat and editable evidence checklist served as Workers static assets |
| Memory / state | SQLite-backed Durable Object storage retains release notes, title and recent conversation across refreshes and process restarts |
| AI-assisted coding prompt history | [PROMPTS.md](PROMPTS.md) |

The frontend does not depend on an external framework, and no API credential is embedded in the browser.

**Engineering iteration:** The [prompt history](PROMPTS.md) includes an actual design review followed by implemented retry deduplication, stale-release handling, evidence revisions, model-response validation and verification. [See an earlier AI answer marked stale after an evidence edit.](docs/stale-context.png)

## Try it locally (no Cloudflare account needed)

Prerequisite: Node.js 22.13+ and npm.

```sh
npm ci
npm run dev
```

Open the local URL printed by Wrangler (normally http://localhost:8787). Click **Load example**, then **What's missing?** and **Send**. The fictional example has three of five evidence gates recorded. Record a staging observation, save it, and ask again after refreshing the page. Export the handoff as JSON.

**Local test mode is intentionally deterministic.** The response and runtime badge explicitly say no LLM is being called. It exercises the actual local Workers and Durable Objects runtime, not a mock database. This makes the demonstration and CI reproducible without API credentials or inference costs. Live mode calls the configured model.

## Deploy with Workers AI

Cloudflare account access and Workers AI availability are required. In the repository:

```sh
npm ci
npx wrangler login
npm run deploy
npx wrangler secret put APP_ACCESS_KEY
```

Enter a strong, unique demo password at the secret prompt. Open the deployed HTTPS Worker URL and sign in with username `reviewer` and that password. The default configuration is live Workers AI; no external LLM key is needed. Until a secret is configured, live mode returns HTTP 503 rather than allowing unauthenticated inference. Do not share your secret in a repository or application form.

For an actual live-model smoke test, load the fictional example and ask which evidence is missing. Verify the model references the staging and rollback gates, acknowledges that notes are user-reported, and does not treat its output as release approval. Save a new note, refresh, and ask a follow-up question. Model output can vary; the deterministic checklist does not.

**Deployment status:** the Worker bundle and local runtime have been verified; deployment and live model inference have not been performed because a Cloudflare account was not authenticated in the development environment. The repository is configured for deployment on Cloudflare.

## Architecture

```mermaid
flowchart LR
    UI["Browser: checklist and chat"] --> W["Cloudflare Worker: routing, demo access gate"]
    W --> DO["ReleaseRoom Durable Object: sequenced requests"]
    DO <--> DB[("SQLite-backed durable storage")]
    DO --> AI["Workers AI: Llama 3.3"]
    AI --> DO
    DO --> W
    W --> UI
```

1. A new browser receives a random, HTTP-only session cookie. The Worker routes subsequent API calls to the corresponding Durable Object.
2. Evidence changes are explicit user actions validated by a deterministic domain model. The object derives the readiness status from saved gates.
3. A chat turn reads the latest evidence and a bounded conversation window, invokes Workers AI, and appends the resulting turn only after a valid response.
4. The Worker returns the updated snapshot. Chat cannot modify gates, and all release decisions remain human-owned.
5. The Durable Object sequences operations so independent edits and model calls do not overwrite each other. Each chat has a client request ID; the object persists its completed receipt and turn together. Duplicate successful requests return the current snapshot.
6. Release generations reject old-tab mutations after a reset, while evidence revisions identify the context of each new assistant reply. Persistent request budgets limit chat bursts and survive resets.

### Key files

- [src/domain.ts](src/domain.ts) — validation, evidence transitions, deterministic status, history bounds and model context.
- [src/index.ts](src/index.ts) — Worker routing, Durable Object, Workers AI binding, state persistence, demo access gate and response limits.
- [src/room.ts](src/room.ts) — versioned room state, generation checks, bounded receipts, evidence revisions and model-response validation.
- [public/](public/) — accessible responsive browser UI.
- [test/](test/) — domain tests and local runtime integration checks.
- [wrangler.jsonc](wrangler.jsonc) — Cloudflare bindings, migration and assets.
- [PROMPTS.md](PROMPTS.md) — assignment-specific AI coding prompt history.
- [docs/VERIFICATION.md](docs/VERIFICATION.md) — observed verification and limitations.

## Validation

```sh
npm run check
npm test
npm run test:e2e
npm run build
```

The test suite covers empty and complete checklists, explicit evidence updates, invalid input handling, context memory, session separation, concurrent edits, persisted chat receipts across a runtime restart, conflicting request IDs, stale releases, historical evidence revisions, response-validation fixtures and a persisted chat budget. CI runs the tests and Worker dry-run build. The design iteration passed **19 unit tests and 10 runtime integration checks** locally.

An optional browser test exercises a real successful response discarded by the client, same-ID retry after reload, stale-context labels, a two-tab reset, and mobile layout. In a separate terminal with the local stub-mode Worker running:

```sh
python -m pip install playwright
python -m playwright install chromium
python test/browser_smoke.py --url http://localhost:8787
```

Use a dedicated Python environment. The script only uses fictional data and does not call Workers AI.

## Trust boundaries and limitations

This is an assignment demo, not an enterprise release-management system. Use fictional or non-sensitive data only. The model receives saved evidence and recent chat turns. User notes are not independently authenticated or verified. Neither the model nor the app makes a deployment decision or invokes any external operations. The model has no tools; its output is rendered as text. The database is isolated by random session identifiers, API mutations check same-origin requests, and input/history lengths and chat attempts are bounded. Live access is behind a shared demo password, not organizational identity or multi-tenant account authorization. A production implementation would use Cloudflare Access or another identity provider, appropriate retention/deletion policy, stronger account-level quotas, backups and monitoring. A reset clears this session's current ledger and chat; it is not a guarantee of platform-level data deletion. Session cookies expire after seven days, and stored data may outlive the cookie. The browser's tab-scoped session storage retains an unacknowledged chat draft for explicit retry; use non-sensitive inputs only. Successful chat deduplication is bounded to the last 32 receipts in the current release. It does not promise exactly-once inference: provider work can occur before a failed commit. A replaced release rejects its old-generation writes; concurrent changes to the same gate within one generation are last-writer-wins. Evidence revision labels are deterministic context metadata, not proof that the LLM's text is accurate.

## Cloudflare references

- [Agents platform](https://developers.cloudflare.com/agents/)
- [Durable Objects getting started](https://developers.cloudflare.com/durable-objects/get-started/)
- [Workers AI binding](https://developers.cloudflare.com/workers-ai/configuration/bindings/)
- [Llama 3.3 model reference](https://developers.cloudflare.com/workers-ai/models/llama-3.3-70b-instruct-fp8-fast/)
- [Workers static asset configuration](https://developers.cloudflare.com/workers/static-assets/binding/)
- [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

Built with AI assistance as permitted by the assignment. No claim of independent human-only authorship or live production deployment.
