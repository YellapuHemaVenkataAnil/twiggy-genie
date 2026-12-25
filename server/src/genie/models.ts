import { model, Schema } from "mongoose";

const conversationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true },
    // The preview awaiting the customer's yes, and restrictions they have stated.
    pending: { type: Schema.Types.Mixed, default: null },
    stated: { type: Schema.Types.Mixed, default: null },
    language: { type: String, enum: ["en", "hi"], default: "en" },
    // Set while a turn runs, so two messages cannot interleave.
    lockedUntil: { type: Date, default: null },
  },
  { timestamps: true },
);
conversationSchema.index({ userId: 1, updatedAt: -1 });

// One document per turn: what was said, what was done and what the model needs to remember.
const messageSchema = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, ref: "Conversation", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, required: true },
    reply: { type: String, default: "" },
    toolCalls: { type: [Schema.Types.Mixed], default: [] },
    preview: { type: Schema.Types.Mixed, default: null },
    contents: { type: [Schema.Types.Mixed], default: [] },
    models: { type: [String], default: [] },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
  },
  // Keep empty objects: a tool call with no arguments must survive being stored.
  { timestamps: true, minimize: false },
);
messageSchema.index({ conversationId: 1, createdAt: 1 });

export const Conversation = model("Conversation", conversationSchema);
export const Message = model("Message", messageSchema);
