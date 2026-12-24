import { model, Schema, type InferSchemaType } from "mongoose";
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

export const User = model("User", userSchema);
export const Restaurant = model("Restaurant", restaurantSchema);
export const Dish = model("Dish", dishSchema);

export type UserRecord = InferSchemaType<typeof userSchema>;
