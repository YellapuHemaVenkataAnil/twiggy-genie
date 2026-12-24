import bcrypt from "bcryptjs";
import type { HydratedDocument } from "mongoose";
import { z } from "zod";
import { AppError } from "../errors.js";
import { Restaurant, User, type UserRecord } from "./models.js";
import { DIETS, normalizeAllergens, parseCity, type City } from "./vocabulary.js";

export const PASSWORD_ROUNDS = 10;
export const DEFAULT_BUDGET = 500;
/** The shared login in the README. Nobody may reset its password. */
export const DEMO_EMAIL = "demo@twiggy.example";

export type UserDoc = HydratedDocument<UserRecord>;

const diet = z
  .string()
  .transform((s) => s.trim().toLowerCase().replace(/^non[-_ ]?veg$/, "nonveg"))
  .pipe(z.enum(DIETS));

const city = z.string().transform((value, ctx): City => {
  const parsed = parseCity(value);
  if (parsed) return parsed;
  ctx.addIssue({ code: "custom", message: "Unsupported city" });
  return z.NEVER;
});

const allergens = z.array(z.string().max(40)).max(20);
const budget = z.number().positive().max(100_000);
const address = z.string().trim().min(3).max(300);
const location = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const evalProfileInput = z.object({
  diet,
  allergens: allergens.default([]),
  city,
  budget: budget.default(DEFAULT_BUDGET),
});

// bcrypt ignores everything after 72 bytes, so longer passwords are refused.
export const newPassword = z
  .string()
  .min(8)
  .refine((p) => Buffer.byteLength(p) <= 72, "Password is too long");

export const registerInput = evalProfileInput.extend({
  email: z.email().max(200),
  password: newPassword,
  address: address.optional(),
});

export const loginInput = z.object({
  email: z.string().max(200),
  password: z.string().max(200),
});

export const profileUpdateInput = z
  .strictObject({ diet, allergens, city, budget, address, location })
  .partial();

async function cityCentre(name: City): Promise<{ lat: number; lng: number }> {
  const [centre] = await Restaurant.aggregate<{ lat: number; lng: number }>([
    { $match: { city: name } },
    { $group: { _id: null, lat: { $avg: "$location.lat" }, lng: { $avg: "$location.lng" } } },
  ]);
  if (!centre) throw new AppError(503, "CATALOG_NOT_SEEDED", "The catalogue is not loaded yet");
  return { lat: centre.lat, lng: centre.lng };
}

async function createUser(
  profile: z.infer<typeof evalProfileInput> & {
    address?: string;
    email?: string;
    passwordHash?: string;
    isEval?: boolean;
  },
): Promise<UserDoc> {
  const normalized = normalizeAllergens(profile.allergens);
  return User.create({
    ...profile,
    allergens: normalized.allergens,
    unverifiedAllergens: normalized.unverified,
    address: profile.address ?? `Central ${profile.city}`,
    location: await cityCentre(profile.city),
  });
}

export function createEvalUser(profile: z.infer<typeof evalProfileInput>): Promise<UserDoc> {
  return createUser({ ...profile, isEval: true });
}

export async function registerUser(input: z.infer<typeof registerInput>): Promise<UserDoc> {
  const { password, ...profile } = input;
  const passwordHash = await bcrypt.hash(password, PASSWORD_ROUNDS);
  try {
    return await createUser({ ...profile, passwordHash });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists");
    }
    throw error;
  }
}

// Compared against when the email is unknown, so both failures take similar time.
const dummyHash = bcrypt.hashSync("no-such-user", PASSWORD_ROUNDS);

export async function verifyLogin(input: z.infer<typeof loginInput>): Promise<UserDoc> {
  const user = await User.findOne({ email: input.email.trim().toLowerCase() });
  const matches = await bcrypt.compare(input.password, user?.passwordHash ?? dummyHash);
  if (!user || !matches) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Wrong email or password");
  }
  return user;
}

export async function updateProfile(
  user: UserDoc,
  changes: z.infer<typeof profileUpdateInput>,
): Promise<UserDoc> {
  const { allergens: newAllergens, ...rest } = changes;
  const cityChanged = rest.city !== undefined && rest.city !== user.city;

  user.set(rest);
  if (newAllergens) {
    const normalized = normalizeAllergens(newAllergens);
    user.set({ allergens: normalized.allergens, unverifiedAllergens: normalized.unverified });
  }
  if (cityChanged && rest.city) {
    // The old address and coordinates belong to the old city.
    if (!rest.location) user.set("location", await cityCentre(rest.city));
    if (!rest.address) user.set("address", `Central ${rest.city}`);
  }
  return user.save();
}

/** The fields a client may see. Keeps the password hash out of every response. */
export function publicProfile(user: UserDoc) {
  return {
    id: user.id as string,
    email: user.email ?? null,
    diet: user.diet,
    allergens: [...user.allergens],
    unverifiedAllergens: [...user.unverifiedAllergens],
    city: user.city,
    address: user.address,
    location: { lat: user.location.lat, lng: user.location.lng },
    budget: user.budget,
  };
}
