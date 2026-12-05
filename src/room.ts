import { appendTurn, cleanText, GATES, InputError, MAX_MESSAGE, modelMessages, newLedger, recordEvidence, renameLedger, summarize, type Ledger, type ModelMessage } from "./domain.ts";

export const MAX_RECEIPTS = 32;
/** Public release generation is an identity for the ledger, not an authorization credential. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Receipt = { requestId: string; message: string };
export type RoomState = {
  generation: string;
  revision: number;
  ledger: Ledger;
  receipts: Receipt[];
};
export type ChatRequest = { generation: string; requestId: string; message: string };
export class ConflictError extends Error {}
export class ModelOutputError extends Error {}

export function newRoom(ledger = newLedger(), generation = crypto.randomUUID()): RoomState {
  return { generation, revision: 0, ledger, receipts: [] };
}

export function updateRoomEvidence(room: RoomState, id: unknown, note: unknown): RoomState {
  const ledger = recordEvidence(room.ledger, id, note);
  // A repeated save with identical content is not a different evidence revision.
  const changed = GATES.some(g => (ledger.evidence[g.id]?.note ?? "") !== (room.ledger.evidence[g.id]?.note ?? ""));
  return changed ? { ...room, revision: room.revision + 1, ledger } : room;
}

export function updateRoomTitle(room: RoomState, title: unknown): RoomState {
  const ledger = renameLedger(room.ledger, title);
  return ledger.title !== room.ledger.title ? { ...room, revision: room.revision + 1, ledger } : room;
}

export function requireGeneration(room: RoomState, generation: unknown): asserts generation is string {
  if (typeof generation !== "string" || !UUID_RE.test(generation)) throw new InputError("A valid release generation is required.");
  if (generation !== room.generation) {
    throw new ConflictError("This release has changed. Review the updated evidence before making another change.");
  }
}

export function checkChatRequest(room: RoomState, body: Record<string, unknown>): { request: ChatRequest; replay: boolean } {
  const { generation, requestId } = body;
  requireGeneration(room, generation);
  if (typeof requestId !== "string" || !UUID_RE.test(requestId)) {
    throw new InputError("A valid chat request ID is required.");
  }
  const message = cleanText(body.message, MAX_MESSAGE, "Message");
  const receipt = room.receipts.find(r => r.requestId === requestId);
  if (receipt && receipt.message !== message) {
    throw new ConflictError("This chat request ID was already used with a different message.");
  }
  return { request: { generation, requestId, message }, replay: Boolean(receipt) };
}

/** No model response is trusted as a state mutation. Validate the provider's response shape before commit. */
export function parseModelResponse(raw: unknown): string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) ||
      !("response" in raw) || typeof raw.response !== "string") {
    throw new ModelOutputError("The model did not return a usable response. Please try again.");
  }
  const answer = raw.response.trim();
  if (!answer || answer.length > 4000) {
    throw new ModelOutputError("The model response was empty or too long. Please try again.");
  }
  return answer;
}

/** Called only after the request has been checked and an attempt budget reserved.
 *  The caller persists the complete returned state as one record.
 */
export async function completeChat(
  room: RoomState,
  request: ChatRequest,
  infer: (messages: ModelMessage[]) => Promise<unknown>,
): Promise<RoomState> {
  // Repeat the inexpensive check so this function is safe if another caller uses it directly.
  const checked = checkChatRequest(room, request);
  if (checked.replay) return room;
  const answer = parseModelResponse(await infer(modelMessages(room.ledger, checked.request.message)));
  const summary = summarize(room.ledger);
  return {
    ...room,
    ledger: appendTurn(room.ledger, checked.request.message, answer, new Date().toISOString(), {
      revision: room.revision, recorded: summary.recorded, total: summary.total
    }),
    receipts: [...room.receipts, { requestId: request.requestId, message: checked.request.message }].slice(-MAX_RECEIPTS)
  };
}
