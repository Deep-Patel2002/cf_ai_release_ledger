import { DurableObject } from "cloudflare:workers";
import { appendTurn, cleanText, consumeBudget, GATES, InputError, MAX_MESSAGE, modelMessages, newLedger, recordEvidence, renameLedger, sampleLedger, stubAnswer, summarize, type Ledger } from "./domain.ts";

interface Env {
  AI: Ai;
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace<ReleaseRoom>;
  AI_MODE: "stub" | "workers-ai";
  APP_ACCESS_KEY?: string;
}
const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast" as const;
const STATE_KEY = "ledger-v1";
const MAX_BODY_BYTES = 12_000;
const COOKIE = "release_ledger_session";
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}
function error(message: string, status: number): Response { return json({ error: message }, status); }

async function readObject(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) throw new InputError("Use application/json.");
  if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY_BYTES) throw new InputError("Request is too large.");
  const reader = request.body?.getReader();
  if (!reader) throw new InputError("Missing body.");
  const decoder = new TextDecoder();
  let body = "", count = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    count += value.byteLength;
    if (count > MAX_BODY_BYTES) { await reader.cancel(); throw new InputError("Request is too large."); }
    body += decoder.decode(value, { stream: true });
  }
  body += decoder.decode();
  let result: unknown;
  try { result = JSON.parse(body); } catch { throw new InputError("Invalid JSON."); }
  if (typeof result !== "object" || result === null || Array.isArray(result)) throw new InputError("Expected a JSON object.");
  return result as Record<string, unknown>;
}
function snapshot(ledger: Ledger, mode: Env["AI_MODE"]) {
  return { ledger, summary: summarize(ledger), gates: GATES, mode, model: mode === "stub" ? "Local deterministic stub" : MODEL };
}

/** Durable Object: one room per random browser session. All operations are sequenced, including LLM waits. */
export class ReleaseRoom extends DurableObject<Env> {
  private tail: Promise<unknown> = Promise.resolve();

  async fetch(request: Request): Promise<Response> {
    const operation = this.tail.then(() => this.dispatch(request));
    this.tail = operation.catch(() => undefined);
    try { return await operation; }
    catch (e) {
      if (e instanceof InputError) return error(e.message, 400);
      return error("The request could not be completed. Your recorded evidence is unchanged.", 503);
    }
  }

  private async dispatch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    const ledger = (await this.ctx.storage.get<Ledger>(STATE_KEY)) ?? newLedger();
    if (path === "/api/state" && request.method === "GET") return json(snapshot(ledger, this.env.AI_MODE));
    if (request.method !== "POST") return error("Method not allowed.", 405);
    const body = await readObject(request);
    let next: Ledger;
    switch (path) {
      case "/api/evidence": next = recordEvidence(ledger, body.id, body.note); break;
      case "/api/title": next = renameLedger(ledger, body.title); break;
      case "/api/demo": next = sampleLedger(); break;
      case "/api/reset": next = newLedger(); break;
      case "/api/chat": {
        const question = cleanText(body.message, MAX_MESSAGE, "Message");
        const budget = consumeBudget((await this.ctx.storage.get<number[]>("attempts")) ?? [], Date.now());
        await this.ctx.storage.put("attempts", budget.attempts);
        if (!budget.allowed) return error("Chat limit reached. Try again later.", 429);
        let answer: string;
        if (this.env.AI_MODE === "stub") {
          answer = stubAnswer(ledger);
        } else {
          try {
            const result = await this.env.AI.run(MODEL, {
              messages: modelMessages(ledger, question),
              max_tokens: 400,
              temperature: 0.2,
            });
            if (!result || typeof result !== "object" || !("response" in result) || typeof result.response !== "string" || !result.response.trim()) {
              return error("The model did not return a usable response. Please try again.", 502);
            }
            answer = result.response.trim().slice(0, 4000);
          } catch {
            return error("Workers AI is temporarily unavailable. Your evidence is unchanged.", 502);
          }
        }
        next = appendTurn(ledger, question, answer);
        break;
      }
      default: return error("Not found.", 404);
    }
    await this.ctx.storage.put(STATE_KEY, next);
    return json(snapshot(next, this.env.AI_MODE));
  }
}

function withHeaders(response: Response, session?: string, secure = true): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (session) {
    headers.append("Set-Cookie", COOKIE + "=" + session + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800" + (secure ? "; Secure" : ""));
    headers.set("Cache-Control", "no-store");
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function authorized(request: Request, env: Env): Response | null {
  if (env.AI_MODE === "stub" && !env.APP_ACCESS_KEY) return null;
  if (!env.APP_ACCESS_KEY) return new Response("Set APP_ACCESS_KEY as a Worker secret before enabling live AI.", { status: 503 });
  const auth = request.headers.get("Authorization") ?? "";
  let password = "";
  try {
    if (auth.startsWith("Basic ")) {
      const decoded = atob(auth.slice(6));
      if (decoded.startsWith("reviewer:")) password = decoded.slice(9);
    }
  } catch { /* malformed authorization */ }
  // This is a shared demo access gate, not a production identity provider.
  if (password !== env.APP_ACCESS_KEY) {
    return new Response("Sign in as reviewer using the configured demo password.", {
      status: 401, headers: { "WWW-Authenticate": 'Basic realm="Release Ledger demo"', "Cache-Control": "no-store" },
    });
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const denied = authorized(request, env);
    if (denied) return withHeaders(denied);
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return withHeaders(await env.ASSETS.fetch(request));
    if (request.method === "POST" && request.headers.get("Origin") !== url.origin) {
      return withHeaders(error("Requests must originate from this application.", 403));
    }
    const cookies = (request.headers.get("Cookie") ?? "").split(";").map(c => c.trim());
    const candidate = cookies.find(c => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
    const existing = candidate && SESSION_RE.test(candidate) ? candidate : undefined;
    const session = existing ?? crypto.randomUUID();
    const room = env.ROOMS.get(env.ROOMS.idFromName(session));
    // Forward only request content, not browser credentials.
    const forwardedHeaders = new Headers();
    if (request.headers.has("Content-Type")) forwardedHeaders.set("Content-Type", request.headers.get("Content-Type")!);
    if (request.headers.has("Content-Length")) forwardedHeaders.set("Content-Length", request.headers.get("Content-Length")!);
    const forwarded = new Request(request.url, { method: request.method, headers: forwardedHeaders, body: request.method === "POST" ? request.body : undefined });
    const result = await room.fetch(forwarded);
    return withHeaders(result, existing ? undefined : session, url.protocol === "https:");
  },
} satisfies ExportedHandler<Env>;
