import { model, Schema, type InferSchemaType } from "mongoose";
import { ORDER_STATUSES } from "./status.js";
import { CITIES, DIETS, KNOWN_ALLERGENS } from "./vocabulary.js";

const point = new Schema(
  { lat: { type: Number, required: true }, lng: { type: Number, required: true } },
  { _id: false },
);

const userSchema = new Schema(
  {
    // Absent for evaluation users, so the unique index is partial.
    email: { type: String, lowercase: true, trim: true },
    passwordHash: { type: String },
    // The emailed code of a password reset in progress.
    reset: {
      type: new Schema(
        {
          codeHash: String,
          expiresAt: Date,
          tries: Number,
          sent: { type: Number, required: true },
          sentAt: { type: Date, required: true },
          since: { type: Date, required: true },
        },
        { _id: false },
      ),
    },
    // Raised on a password reset, which ends every token issued before it.
    tokenVersion: { type: Number, default: 0 },
    isEval: { type: Boolean, default: false },
    diet: { type: String, enum: DIETS, required: true },
    allergens: { type: [{ type: String, enum: KNOWN_ALLERGENS }], default: [] },
    unverifiedAllergens: { type: [String], default: [] },
    city: { type: String, enum: CITIES, required: true },
    address: { type: String, required: true, maxlength: 300 },
    location: { type: point, required: true },
    budget: { type: Number, required: true, min: 1 },
  },
  { timestamps: true },
);
userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: "string" } } },
);

const restaurantSchema = new Schema(
  {
    _id: { type: String, required: true },
    name: { type: String, required: true },
    city: { type: String, enum: CITIES, required: true },
    cuisine: { type: String, required: true },
    // Untrusted third-party text. Never put this in a tool result or a model prompt.
    description: { type: String, default: "" },
    location: { type: point, required: true },
    rating: { type: Number, required: true },
    openHours: { type: String, required: true },
    isOpen: { type: Boolean, required: true },
    priceBand: { type: Number, required: true },
  },
  { timestamps: true },
);
restaurantSchema.index({ city: 1, isOpen: 1, cuisine: 1 });

const dishSchema = new Schema(
  {
    _id: { type: String, required: true },
    restaurantId: { type: String, ref: "Restaurant", required: true },
    name: { type: String, required: true },
    vegType: { type: String, enum: ["veg", "egg", "nonveg"], required: true },
    jainFriendly: { type: Boolean, required: true },
    spiceLevel: { type: Number, required: true, min: 0, max: 5 },
    allergens: { type: [String], default: [] },
    price: { type: Number, required: true, min: 0 },
    prepMinutes: { type: Number, required: true, min: 0 },
    rating: { type: Number, required: true },
    available: { type: Boolean, default: true },
  },
  { timestamps: true },
);
dishSchema.index({ restaurantId: 1 });
dishSchema.index({ price: 1 });

// Rules the customer stated while ordering. They can only add to the profile's.
const constraintsSchema = new Schema(
  {
    diets: { type: [{ type: String, enum: DIETS }], default: [] },
    allergens: { type: [String], default: [] },
    unverified: { type: [String], default: [] },
    maxTotal: { type: Number },
  },
  { _id: false },
);

const cartSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    restaurantId: { type: String, ref: "Restaurant" },
    items: {
      type: [
        new Schema(
          {
            dishId: { type: String, ref: "Dish", required: true },
            quantity: { type: Number, required: true, min: 1, max: 50 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    constraints: { type: constraintsSchema, required: true, default: () => ({}) },
    // Set by a preview for later; absent means as soon as possible.
    deliverAt: { type: Date },
  },
  // Every save bumps the version, so a concurrent writer is detected.
  { timestamps: true, optimisticConcurrency: true },
);

const confirmationSchema = new Schema(
  {
    _id: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    fingerprint: { type: String, required: true },
    requires: { type: [String], default: [] },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true },
);
// Housekeeping only. Expiry is checked in code, because this cleanup can lag.
confirmationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86_400 });

const orderSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    confirmationId: { type: String, required: true, unique: true },
    restaurantId: { type: String, ref: "Restaurant", required: true },
    restaurantName: { type: String, required: true },
    items: {
      type: [
        new Schema(
          {
            dishId: { type: String, required: true },
            name: { type: String, required: true },
            price: { type: Number, required: true },
            quantity: { type: Number, required: true },
          },
          { _id: false },
        ),
      ],
      required: true,
    },
    total: { type: Number, required: true },
    address: { type: String, required: true },
    etaMinutes: { type: Number, required: true },
    scheduledFor: { type: Date, default: null },
    payment: {
      type: new Schema(
        {
          status: { type: String, enum: ["UNPAID", "PAID", "REFUNDED"], required: true },
          method: { type: String, enum: ["UPI", "CARD"] },
          reference: { type: String },
        },
        { _id: false },
      ),
      default: () => ({ status: "UNPAID" }),
    },
    status: { type: String, enum: ORDER_STATUSES, required: true },
    history: {
      type: [
        new Schema(
          {
            status: { type: String, enum: ORDER_STATUSES, required: true },
            at: { type: Date, required: true },
          },
          { _id: false },
        ),
      ],
      required: true,
    },
    nextTransitionAt: { type: Date, default: null },
  },
  { timestamps: true },
);
orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index({ nextTransitionAt: 1 });

// A shared link that lets friends add dishes to the host's cart.
const groupSchema = new Schema(
  {
    _id: { type: String, required: true }, // The unguessable code in the link.
    hostId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    restaurantId: { type: String, ref: "Restaurant", required: true },
    restaurantName: { type: String, required: true },
    open: { type: Boolean, default: true },
    expiresAt: { type: Date, required: true },
    items: {
      type: [
        new Schema(
          {
            id: { type: String, required: true },
            by: { type: String, required: true },
            dishId: { type: String, required: true },
            name: { type: String, required: true },
            quantity: { type: Number, required: true },
          },
          { _id: false, id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
// One open link per host.
groupSchema.index({ hostId: 1 }, { unique: true, partialFilterExpression: { open: true } });
groupSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86_400 });

export const User = model("User", userSchema);
export const Restaurant = model("Restaurant", restaurantSchema);
export const Dish = model("Dish", dishSchema);

export const Cart = model("Cart", cartSchema);
export const OrderConfirmation = model("OrderConfirmation", confirmationSchema);
export const Order = model("Order", orderSchema);
export const GroupOrder = model("GroupOrder", groupSchema);

/** Creates collections and indexes. Unique indexes must exist before the first write. */
export async function initModels(): Promise<void> {
  await Promise.all([User, Restaurant, Dish, Cart, OrderConfirmation, Order, GroupOrder].map((m) => m.init()));
}

export type UserRecord = InferSchemaType<typeof userSchema>;
export type CartRecord = InferSchemaType<typeof cartSchema>;
export type OrderRecord = InferSchemaType<typeof orderSchema>;
