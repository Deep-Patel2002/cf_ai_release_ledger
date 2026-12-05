const $ = (id) => document.getElementById(id);
let current = null;
let busy = false;
const draftNotes = new Map();
let titleDraft = null;

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}
async function api(path, body) {
  const result = await fetch("/api/" + path, body === undefined
    ? { credentials: "same-origin", cache: "no-store" }
    : { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body), credentials: "same-origin" });
  const data = await result.json().catch(() => ({}));
  if (!result.ok) throw new Error(data.error || "Request failed (" + result.status + ").");
  return data;
}
function showError(message) {
  $("page-error").hidden = !message;
  $("page-error").textContent = message || "";
}
function setBusy(value) {
  busy = value;
  // Freeze mutation controls while the server sequences this room's operation.
  document.querySelectorAll("button, input, textarea").forEach(control => { control.disabled = value; });
  $("chat-status").textContent = value ? "Working…" : "Ready";
}
function render() {
  if (!current) return;
  const {ledger, summary, gates, mode} = current;
  $("mode-label").textContent = mode === "stub" ? "Local test mode · No LLM" : "Workers AI · Llama 3.3";
  $("title").value = titleDraft ?? ledger.title;
  $("count").textContent = summary.recorded + " / " + summary.total;
  $("progress").value = summary.recorded;
  $("progress").max = summary.total;
  $("status").textContent = summary.status;
  $("status").className = summary.outstanding.length ? "status-warn" : "status-ok";
  const container = $("gates");
  container.replaceChildren();
  for (const gate of gates) {
    const evidence = ledger.evidence[gate.id];
    const row = el("article", "gate");
    const top = el("div", "gate-top");
    const label = el("label", "gate-label", gate.label);
    label.htmlFor = "note-" + gate.id;
    top.append(label, el("span", "badge" + (evidence ? " recorded" : ""), evidence ? "Recorded" : "Unknown"));
    const desc = el("p", "gate-desc", gate.description);
    const note = el("textarea", "gate-note");
    note.id = "note-" + gate.id;
    note.maxLength = 600;
    note.rows = 2;
    note.placeholder = "Record a short evidence note…";
    note.value = draftNotes.get(gate.id) ?? evidence?.note ?? "";
    note.addEventListener("input", () => draftNotes.set(gate.id, note.value));
    const actions = el("div", "gate-actions");
    actions.append(el("span", "subtle", evidence ? "User-reported evidence" : "No evidence yet"));
    const save = el("button", "secondary small", "Save note");
    save.type = "button";
    save.addEventListener("click", () => {
      const value = note.value;
      void run(async () => {
        const updated = await api("evidence", {id: gate.id, note: value});
        draftNotes.delete(gate.id);
        return updated;
      });
    });
    actions.append(save);
    row.append(top, desc, note, actions);
    container.append(row);
  }
  const convo = $("conversation");
  convo.replaceChildren();
  if (!ledger.messages.length) {
    const welcome = el("div", "welcome");
    welcome.append(el("strong", "", "Start with a release note."),
      el("p", "", "Ask what evidence is missing, request a handoff, or ask for reviewer questions. Use the example to see how the assistant remembers your checklist."));
    convo.append(welcome);
  }
  for (const message of ledger.messages) {
    const item = el("article", "msg " + message.role);
    item.append(el("div", "msg-meta", message.role === "user" ? "You" : "Release Ledger"), el("div", "msg-content", message.content));
    convo.append(item);
  }
  convo.scrollTop = convo.scrollHeight;
}
async function run(action) {
  if (busy) return false;
  setBusy(true);
  showError("");
  try {
    current = await action();
    render();
    return true;
  } catch (error) {
    showError(error.message || "Something went wrong.");
    return false;
  } finally { setBusy(false); }
}
$("title").addEventListener("input", () => { titleDraft = $("title").value; });
$("title-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("title").value;
  await run(async () => {
    const data = await api("title", {title});
    titleDraft = null;
    return data;
  });
});
$("chat-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = $("message").value.trim();
  if (!message) return;
  const ok = await run(() => api("chat", {message}));
  if (ok && $("message").value.trim() === message) $("message").value = "";
});
document.querySelectorAll("[data-prompt]").forEach(button => {
  button.addEventListener("click", () => {
    $("message").value = button.dataset.prompt;
    $("message").focus();
  });
});
for (const [id, action] of [["demo", "demo"], ["reset", "reset"]]) {
  $(id).addEventListener("click", () => {
    if (current && (current.ledger.messages.length || Object.keys(current.ledger.evidence).length || draftNotes.size || titleDraft) &&
      !confirm("Replace the current release evidence and conversation?")) return;
    void run(async () => {
      const result = await api(action, {});
      draftNotes.clear(); titleDraft = null;
      return result;
    });
  });
}
$("export").addEventListener("click", () => {
  if (!current) return;
  const data = { notice: "User-reported evidence. Not release approval.", release: current.ledger.title, evidence: current.ledger.evidence, summary: current.summary };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2) + "\n"], {type: "application/json"}));
  const link = el("a");
  link.href = url;
  link.download = "release-ledger-handoff.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
void run(() => api("state"));
