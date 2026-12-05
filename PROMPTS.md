# AI-assisted coding prompt history

This file records the assignment-specific user prompts and the visible implementation direction used during development. Code was generated with OpenAI Codex in a collaborative coding session. Unrelated personal/application history, credentials, and non-task system messages are not included. The application's own runtime LLM prompt is versioned in [src/domain.ts](src/domain.ts).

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
