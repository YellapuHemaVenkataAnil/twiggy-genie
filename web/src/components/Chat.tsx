import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, stream } from "../api";
import type { ToolCall, Turn } from "../types";
import { OrderTracker } from "./OrderTracker";
import { PreviewCard } from "./PreviewCard";
import { SearchResults } from "./SearchResults";
import { Suggestions } from "./Suggestions";
import { ToolTrace } from "./ToolTrace";
import { canListen, speak, stopSpeaking, useVoice } from "../voice";

const EXAMPLES = [
  "Something spicy under ₹300 in 30 minutes, no peanuts",
  "A light lunch",
  "A dessert under ₹150",
  "300 ke andar kuch teekha mangwa do",
];

interface Props {
  conversationId?: string;
  onConversation: (id: string) => void;
  onCartChange: () => void;
  onAdd: (dishId: string) => Promise<void>;
}

const orderIdOf = (calls: ToolCall[]) =>
  calls.findLast((c) => c.name === "place_order" && c.ok)?.data.order_id as string | undefined;

/** Shows the text with **bold** words, which is all the formatting Genie uses. */
const rich = (text: string) =>
  text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));

export function Chat({ conversationId, onConversation, onCartChange, onAdd }: Props) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [usual, setUsual] = useState<string>();
  // Spoken to, Genie speaks back.
  const voice = useVoice((text) => send(text, true), setError);
  const current = useRef(conversationId);
  const end = useRef<HTMLDivElement>(null);

  // Only a new chat offers the usual, and only if there is a past order to repeat.
  useEffect(() => {
    if (conversationId) return;
    api<any>("GET", "/cart")
      .then((cart) => setUsual(cart.usual?.restaurant_name))
      .catch(() => {});
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (!conversationId) return;
    api<any[]>("GET", `/conversations/${conversationId}`)
      .then((saved) =>
        setTurns(saved.map((t) => ({ text: t.text, reply: t.reply, tools: t.tool_calls, preview: t.preview }))),
      )
      .catch((problem) => setError(problem.message));
    // Loads once: the parent remounts this component to switch conversation.
    // eslint-disable-next-line
  }, []);

  // Braces matter: newer browsers return a promise here, which React would call as a cleanup.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns, busy]);

  const change = (update: (turn: Turn) => Turn) =>
    setTurns((all) => [...all.slice(0, -1), update(all[all.length - 1]!)]);

  async function send(message: string, aloud = false) {
    if (busy || !message.trim()) return;
    stopSpeaking();
    let reply = "";
    setBusy(true);
    setError("");
    setDraft("");
    setTurns((all) => [...all, { text: message, reply: "", tools: [], preview: null }]);
    try {
      await stream("POST", "/chat", { message, conversation_id: current.current }, (event) => {
        if (event.type === "conversation") {
          current.current = event.conversation_id;
          onConversation(event.conversation_id);
        } else if (event.type === "text") {
          reply += event.delta;
          change((t) => ({ ...t, reply: t.reply + event.delta }));
        } else if (event.type === "tool_call") {
          change((t) => ({ ...t, tools: [...t.tools, { id: event.id, name: event.name, args: event.args }] }));
        } else if (event.type === "tool_result") {
          change((t) => ({
            ...t,
            tools: t.tools.map((c) => (c.id === event.id ? { ...c, ok: event.ok, data: event.data } : c)),
          }));
          if (event.ok) onCartChange();
        } else if (event.type === "preview") {
          change((t) => ({ ...t, preview: event.preview }));
        } else if (event.type === "error") {
          setError(event.message);
        }
      });
      if (aloud) speak(reply);
    } catch (problem) {
      setError(problem instanceof ApiError ? problem.message : "Connection lost. Please try again.");
    } finally {
      setBusy(false);
      onCartChange();
    }
  }

  async function add(dishId: string) {
    setError("");
    await onAdd(dishId).catch((problem) => setError(problem.message));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send(draft);
  }

  return (
    <section className="flex h-full min-w-0 flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
        {turns.length === 0 && (
          <div className="mx-auto mt-16 max-w-lg text-center">
            <h2 className="text-2xl font-bold">What are you craving?</h2>
            <p className="mt-1 text-stone-600">Genie checks your diet and allergies, and orders only after your yes.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {usual && (
                <button className="btn" onClick={() => send("Order my usual")}>My usual from {usual}</button>
              )}
              {EXAMPLES.map((example) => (
                <button key={example} className="btn-quiet" onClick={() => send(example)}>{example}</button>
              ))}
            </div>
            <Suggestions onPick={(message) => send(message)} />
          </div>
        )}
        {turns.map((turn, i) => {
          const last = i === turns.length - 1;
          const orderId = orderIdOf(turn.tools);
          return (
            <div key={i} className="mx-auto max-w-2xl space-y-2">
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-orange-600 px-4 py-2 text-sm text-white">
                {turn.text}
              </p>
              <ToolTrace calls={turn.tools} />
              <SearchResults calls={turn.tools} onAdd={add} />
              {turn.preview && (
                <PreviewCard preview={turn.preview} onAnswer={last && !busy ? send : undefined} />
              )}
              {turn.reply && (
                <p className="w-fit max-w-[85%] rounded-2xl rounded-bl-sm border border-stone-200 bg-white px-4 py-2 text-sm whitespace-pre-line">
                  {rich(turn.reply)}
                </p>
              )}
              {orderId && <OrderTracker orderId={orderId} />}
              {last && busy && !turn.reply && <p className="animate-pulse text-sm text-stone-500">Genie is thinking…</p>}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      {error && <p role="alert" className="mx-4 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <form onSubmit={submit} className="flex gap-2 border-t border-stone-200 bg-white p-3">
        <input
          className="field"
          value={voice.listening ? voice.partial : draft}
          readOnly={voice.listening}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={voice.listening ? "Listening…" : "Ask Genie for food…"}
          aria-label="Message Genie"
          maxLength={1000}
        />
        {canListen && (
          <button
            type="button"
            className={voice.listening ? "btn animate-pulse" : "btn-quiet"}
            disabled={busy}
            aria-label={voice.listening ? "Stop listening" : "Speak to Genie"}
            aria-pressed={voice.listening}
            onClick={voice.toggle}
          >
            🎤
          </button>
        )}
        <button className="btn" disabled={busy || voice.listening || !draft.trim()}>Send</button>
      </form>
    </section>
  );
}
