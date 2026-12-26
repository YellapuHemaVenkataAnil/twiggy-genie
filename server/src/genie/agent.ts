import type { Content, FunctionDeclaration, Part } from "@google/genai";
import type { UserDoc } from "../commerce/users.js";
import { AppError } from "../errors.js";
import {
  enforceStated,
  isApproval,
  isCartPeek,
  mentionsCancel,
  mergeStated,
  readStated,
  type Stated,
} from "./consent.js";
import type { Llm } from "./llm.js";
import { openTools, type ToolOutcome, type Tools } from "./mcp-client.js";
import { Conversation, Message } from "./models.js";
import { systemPrompt } from "./prompt.js";
import { languageOf, repliesIn, type Language } from "./replies.js";
import { readAsked, substitutes } from "./substitution.js";
import { failsSwap, readSwap } from "./swap.js";
import { mentionsTime, readWhen } from "./when.js";

const MAX_STEPS = 8;
/** After this many look-ups in one message, the model must use what it has. */
const MAX_LOOKUPS = 4;
const CLAIMS_CHOICE = /\bI(?:'ve| have)? (?:added|picked|selected|chosen|chose)\b/i;
const LOOKUPS = ["search_restaurants", "get_menu"];
const HISTORY_TURNS = 10;
const LOCK_MS = 3 * 60_000;

/** A preview the customer has seen and not yet answered. */
interface Pending {
  confirmationId: string;
  total: number;
  requires: string[];
  warnings: string[];
  askedAgain: boolean;
}

export type TurnEvent =
  | { type: "conversation"; conversation_id: string }
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; args: unknown }
  | { type: "tool_result"; id: string; name: string; ok: boolean; data: unknown }
  | { type: "preview"; preview: unknown }
  | { type: "order"; order: unknown };

export interface TurnInput {
  user: UserDoc;
  token: string;
  mcpUrl: string;
  llm: Llm;
  /** Time of day and weather, in words. */
  moment?: string;
  message: string;
  conversationId?: string;
  emit: (event: TurnEvent) => void;
}

interface TurnState {
  input: TurnInput;
  tools: Tools;
  stated: Stated;
  language: Language;
  reply: string;
  toolCalls: { name: string; args: unknown; ok: boolean; data: unknown }[];
  preview: Record<string, any> | null;
  /** A preview was refused this turn, for example for a time that is too soon. */
  previewFailed: boolean;
  /** The delivery time in this message, if code could read one. */
  when?: string;
  contents: Content[];
  models: Set<string>;
  inputTokens: number;
  outputTokens: number;
}

function say(state: TurnState, text: string) {
  state.reply += text;
  state.input.emit({ type: "text", delta: text });
}

/** Every tool call of a turn goes through here, so all of them are visible and recorded. */
async function useTool(state: TurnState, name: string, args: Record<string, unknown>): Promise<ToolOutcome> {
  const id = `call-${state.toolCalls.length + 1}`;
  state.input.emit({ type: "tool_call", id, name, args });
  const outcome = await state.tools.call(name, args);
  state.toolCalls.push({ name, args, ...outcome });
  state.input.emit({ type: "tool_result", id, name, ...outcome });
  return outcome;
}

async function makePreview(state: TurnState, fromModel?: unknown): Promise<ToolOutcome> {
  // A time read by code wins. One from the model counts only if the customer spoke of time.
  const model = typeof fromModel === "string" && mentionsTime(state.input.message) ? fromModel : undefined;
  const deliverAt = state.when ?? model;
  const outcome = await useTool(state, "preview_order", deliverAt ? { deliver_at: deliverAt } : {});
  state.previewFailed = !outcome.ok;
  state.preview = outcome.ok ? outcome.data : null;
  return outcome;
}

/** The customer's answer to a preview. No model is involved, so none can be talked into ordering. */
async function answerPreview(state: TurnState, pending: Pending): Promise<Pending | null> {
  if (pending.requires.length > 0 && !pending.askedAgain) {
    say(state, repliesIn(state.language).again(pending));
    return { ...pending, askedAgain: true };
  }

  const outcome = await useTool(state, "place_order", {
    confirmation_id: pending.confirmationId,
    ...Object.fromEntries(pending.requires.map((flag) => [flag, true])),
  });
  if (outcome.ok) {
    const order = outcome.data;
    say(state, repliesIn(state.language).ordered(order.restaurant_name, order.total, order.eta_minutes, order.scheduled_for));
    state.input.emit({ type: "order", order });
    // The next order starts without this one's spending limit.
    state.stated = { ...state.stated, maxTotal: undefined };
    return null;
  }

  const { code, message } = outcome.data.error;
  if (code === "CART_CHANGED" || code === "CONFIRMATION_EXPIRED" || code === "CONFIRMATION_INVALID") {
    say(state, repliesIn(state.language).outdated);
    const fresh = await makePreview(state);
    if (!fresh.ok) say(state, ` ${fresh.data.error.message}.`);
    return null; // finishTurn records the new preview as pending.
  }
  say(state, repliesIn(state.language).failed(message));
  return null;
}

/** Showing the cart needs no model, and leaves the open preview answerable. */
async function showCart(state: TurnState, pending: Pending): Promise<Pending> {
  const { data: cart } = await useTool(state, "view_cart", {});
  const lines = (cart.items as { name: string; quantity: number; price: number }[])
    .map((i) => `${i.quantity} × ${i.name} (₹${i.price * i.quantity})`)
    .join(", ");
  const words = repliesIn(state.language);
  say(state, lines ? words.cart(cart.restaurant_name, lines, cart.total) : words.empty);
  // If the cart changed elsewhere since the preview, placing the order refuses and shows a new one.
  return pending;
}

async function converse(state: TurnState, history: Content[]): Promise<void> {
  const { user, llm, message } = state.input;
  const declarations: FunctionDeclaration[] = (await state.tools.list())
    // Ordering is deliberately not available to the model.
    .filter((tool) => tool.name !== "place_order")
    .map((tool) => ({
      name: tool.name,
      description: tool.description,
      parametersJsonSchema: tool.inputSchema,
    }));
  const cart = await state.tools.call("view_cart");
  state.when = readWhen(message, new Date(), cart.data.deliver_at);
  const system = systemPrompt(user, {
    restaurant: cart.data.restaurant_name,
    items: cart.data.items,
    total: cart.data.total,
  }, cart.data.usual, state.input.moment);

  const asked = await readAsked(message);
  // Changing the quantity of something already chosen is never a substitute.
  const before = cart.data.items as { dish_id: string; quantity: number }[];
  const inCart = new Set(before.map((i) => i.dish_id));

  const swap = readSwap(message);
  const removed = new Set<unknown>();
  let swappedIn = false;
  /** The line a swap replaces: the one removed, or the only one there is. */
  const swappedOut = () => {
    const gone = before.filter((i) => removed.has(i.dish_id));
    if (gone.length > 0) return gone.length === 1 ? gone[0] : undefined;
    return before.length === 1 ? before[0] : undefined;
  };

  let cartChanged = false;
  let lookups = 0;
  let reminded = false;
  const added = () => state.toolCalls.some((c) => c.name === "add_to_cart" && c.ok);
  for (let step = 0; step < MAX_STEPS; step++) {
    if (state.reply && !state.reply.endsWith("\n")) say(state, "\n");
    // The last step offers no tools, so a turn always ends with an answer.
    const offered =
      step === MAX_STEPS - 1
        ? []
        : declarations.filter((d) => lookups < MAX_LOOKUPS || !LOOKUPS.includes(d.name!));
    const reply = await llm.generate({
      system,
      contents: [...history, ...state.contents],
      tools: offered,
      onText: (delta) => say(state, delta),
    });
    state.models.add(reply.model);
    state.inputTokens += reply.inputTokens;
    state.outputTokens += reply.outputTokens;
    state.contents.push({ role: "model", parts: reply.parts });

    const calls = reply.parts.flatMap((p) => (p.functionCall ? [p.functionCall] : []));
    if (calls.length === 0) {
      // A model sometimes says it added a dish without doing so. Give it one step to make that true.
      if (reminded || added() || !CLAIMS_CHOICE.test(state.reply)) break;
      reminded = true;
      state.contents.push({
        role: "user",
        parts: [{ text: "[App check] Nothing is in the cart. Call add_to_cart for the dish you named." }],
      });
      continue;
    }

    // The model may add the new dish before it removes the old one.
    for (const { name, args } of calls) {
      if (name === "add_to_cart" && args?.quantity === 0) removed.add(args.dish_id);
    }
    const responses: Part[] = [];
    for (const call of calls) {
      const name = call.name ?? "";
      let outcome: ToolOutcome;
      if (LOOKUPS.includes(name)) lookups++;
      if (!offered.some((d) => d.name === name)) {
        outcome = { ok: false, data: { error: { code: "NOT_ALLOWED", message: "That tool is not available" } } };
      } else if (name === "cancel_order" && !mentionsCancel(message)) {
        outcome = {
          ok: false,
          data: { error: { code: "NOT_ALLOWED", message: "The customer did not ask to cancel. Ask them" } },
        };
      } else {
        const args = enforceStated(name, call.args ?? {}, state.stated, user.budget);
        const isNew = name === "add_to_cart" && args.quantity !== 0 && !inCart.has(args.dish_id as string);
        const old = isNew && swap && !swappedIn ? swappedOut() : undefined;
        const substitute = isNew ? await substitutes(asked, args.dish_id) : null;
        const unfit = old && swap ? await failsSwap(swap, old.dish_id, args.dish_id) : null;
        if (substitute) {
          const advice = "Do not add it. Say what is not available, offer this by name and ask if they want it";
          outcome = { ok: false, data: { error: { code: "ASK_FIRST", message: `${substitute}. ${advice}` } } };
        } else if (unfit) {
          outcome = { ok: false, data: { error: { code: "NOT_WHAT_WAS_ASKED", message: `${unfit}. Pick another dish` } } };
        } else {
          // "Make it two", then "swap it": the new dish is for two as well.
          if (old && swap?.keepQuantity && args.quantity === 1) args.quantity = old.quantity;
          outcome = name === "preview_order" ? await makePreview(state, args.deliver_at) : await useTool(state, name, args);
          if (old && outcome.ok) swappedIn = true;
        }
      }
      if (name === "add_to_cart" && outcome.data.error?.code !== "ASK_FIRST") {
        // A preview taken before this change no longer describes the cart.
        state.preview = null;
        cartChanged ||= outcome.ok;
      }
      responses.push({ functionResponse: { id: call.id, name, response: outcome.data } });
    }
    state.contents.push({ role: "user", parts: responses });
  }

  if (!added() && CLAIMS_CHOICE.test(state.reply)) {
    say(state, `\n\n${repliesIn(state.language).notAdded}`);
  }

  // A swap is finished even if the model only did the adding half of it.
  const old = swappedIn ? swappedOut() : undefined;
  if (old) {
    const now = await state.tools.call("view_cart");
    if ((now.data.items as { dish_id: string }[]).some((i) => i.dish_id === old.dish_id)) {
      await useTool(state, "add_to_cart", { dish_id: old.dish_id, quantity: 0 });
      state.preview = null;
    }
  }

  // The customer always sees a preview of a changed cart, whether or not the model asked for one.
  const newTime = state.when !== undefined && !message.includes("?");
  if ((cartChanged || newTime) && !state.preview && !state.previewFailed) {
    const current = await state.tools.call("view_cart");
    if (current.data.items.length > 0 && current.data.problems.length === 0) {
      const outcome = await makePreview(state);
      if (!outcome.ok) say(state, `\n\n${outcome.data.error.message}.`);
    }
  }
}

async function claimConversation(user: UserDoc, message: string, id?: string) {
  const lockedUntil = new Date(Date.now() + LOCK_MS);
  if (!id) return Conversation.create({ userId: user._id, title: message.slice(0, 60), lockedUntil });

  const claimed = await Conversation.findOneAndUpdate(
    { _id: id, userId: user._id, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }] },
    { lockedUntil },
    { returnDocument: "after" },
  );
  if (claimed) return claimed;
  if (await Conversation.exists({ _id: id, userId: user._id })) {
    throw new AppError(409, "BUSY", "Genie is still answering your last message");
  }
  throw new AppError(404, "CONVERSATION_NOT_FOUND", "No such conversation");
}

/** Runs one customer message to completion and records it. */
export async function runTurn(input: TurnInput) {
  const started = Date.now();
  const { user, message, emit } = input;
  const conversation = await claimConversation(user, message, input.conversationId);
  let tools: Tools | undefined;
  try {
    emit({ type: "conversation", conversation_id: conversation.id });
    const pending = conversation.pending as Pending | null;
    // A preview can only be answered by the very next message.
    conversation.pending = null;
    await conversation.save();

    const previous = await Message.find({ conversationId: conversation._id })
      .sort({ createdAt: -1 })
      .limit(HISTORY_TURNS)
      .lean();
    const history = previous.reverse().flatMap((m) => m.contents as Content[]);

    tools = await openTools(input.mcpUrl, input.token);
    const state: TurnState = {
      input,
      tools,
      language: languageOf(message, conversation.language),
      stated: mergeStated((conversation.stated as Stated | null) ?? { allergens: [] }, readStated(message)),
      reply: "",
      toolCalls: [],
      preview: null,
      previewFailed: false,
      contents: [{ role: "user", parts: [{ text: message }] }],
      models: new Set(),
      inputTokens: 0,
      outputTokens: 0,
    };

    let nextPending: Pending | null = null;
    if (pending && isApproval(message)) {
      nextPending = await answerPreview(state, pending);
      state.contents.push({ role: "model", parts: [{ text: state.reply }] });
    } else if (pending && isCartPeek(message)) {
      nextPending = await showCart(state, pending);
      state.contents.push({ role: "model", parts: [{ text: state.reply }] });
    } else {
      await converse(state, history);
    }

    if (state.preview) {
      emit({ type: "preview", preview: state.preview });
      const ask = `${state.reply ? "\n\n" : ""}${repliesIn(state.language).reply(state.preview.total, state.preview.deliver_at)}`;
      // Not added to the model's history, or it starts writing this line itself.
      say(state, ask);
      nextPending = {
        confirmationId: state.preview.confirmation_id,
        total: state.preview.total,
        requires: state.preview.requires,
        warnings: state.preview.warnings,
        askedAgain: false,
      };
    }
    if (!state.reply) say(state, repliesIn(state.language).lost);

    conversation.pending = nextPending;
    conversation.stated = state.stated;
    conversation.language = state.language;
    conversation.markModified("pending");
    conversation.markModified("stated");
    await conversation.save();

    const result = {
      conversationId: conversation.id as string,
      reply: state.reply,
      toolCalls: state.toolCalls,
      preview: state.preview,
      inputTokens: state.inputTokens,
      outputTokens: state.outputTokens,
      models: [...state.models],
      latencyMs: Date.now() - started,
    };
    await Message.create({
      ...result,
      conversationId: conversation._id,
      userId: user._id,
      text: message,
      contents: state.contents,
    });
    return result;
  } finally {
    await tools?.close().catch(() => {});
    await Conversation.updateOne({ _id: conversation._id }, { lockedUntil: null });
  }
}
