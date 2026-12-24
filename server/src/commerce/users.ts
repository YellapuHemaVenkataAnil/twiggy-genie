import { createHash, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import type { HydratedDocument } from "mongoose";
import { z } from "zod";
import { AppError } from "../errors.js";
import { Restaurant, User, type UserRecord } from "./models.js";
import { DIETS, normalizeAllergens, parseCity, type City } from "./vocabulary.js";

const PASSWORD_ROUNDS = 10;
export const DEFAULT_BUDGET = 500;
/** The shared login in the README. Nobody may reset its password or take its recovery code. */
export const DEMO_EMAIL = "demo@twiggy.example";
// 32 symbols without 0, O, 1 or I. Sixteen of them are 80 random bits, so a fast hash is enough.
const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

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
const newPassword = z
  .string()
  .min(8)
  .refine((p) => Buffer.byteLength(p) <= 72, "Password is too long");

export const registerInput = evalProfileInput.extend({
  email: z.email().max(200),
  password: newPassword,
  address: address.optional(),
});

export const recoverInput = z.object({
  email: z.string().max(200),
  recovery_code: z.string().max(100),
  password: newPassword,
});

export const passwordCheckInput = z.object({ password: z.string().max(200) });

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
    recoveryHash?: string;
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

/** Ignores case, spaces and dashes, so a code typed by hand still matches. */
const hashCode = (code: string) =>
  createHash("sha256").update(code.toUpperCase().replace(/[^0-9A-Z]/g, "")).digest("hex");

/** The code is returned once, to be shown to its owner. Only the hash is stored. */
function newRecoveryCode() {
  const symbols = Array.from({ length: 16 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
  const code = symbols.join("").match(/.{4}/g)!.join("-");
  return { code, hash: hashCode(code) };
}

export async function registerUser(input: z.infer<typeof registerInput>) {
  const { password, ...profile } = input;
  const passwordHash = await bcrypt.hash(password, PASSWORD_ROUNDS);
  const recovery = profile.email.toLowerCase() === DEMO_EMAIL ? undefined : newRecoveryCode();
  try {
    const user = await createUser({ ...profile, passwordHash, recoveryHash: recovery?.hash });
    return { user, recoveryCode: recovery?.code };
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

/**
 * Sets a new password with the recovery code. The code is matched and replaced in
 * one write, so it works once, and every earlier token stops working.
 */
export async function recoverAccount(input: z.infer<typeof recoverInput>) {
  const email = input.email.trim().toLowerCase();
  // Hashed before the lookup, so a wrong email and a wrong code take similar time.
  const passwordHash = await bcrypt.hash(input.password, PASSWORD_ROUNDS);
  const next = newRecoveryCode();
  const user =
    email === DEMO_EMAIL
      ? null
      : await User.findOneAndUpdate(
          { email, recoveryHash: hashCode(input.recovery_code) },
          { $set: { passwordHash, recoveryHash: next.hash }, $inc: { tokenVersion: 1 } },
          { returnDocument: "after" },
        );
  if (!user) {
    throw new AppError(400, "INVALID_RECOVERY", "Wrong email or recovery code");
  }
  return { user, recoveryCode: next.code };
}

/** A fresh code for a signed-in customer, replacing any earlier one. */
export async function replaceRecoveryCode(user: UserDoc, password: string): Promise<string> {
  if (user.email === DEMO_EMAIL) {
    throw new AppError(403, "DEMO_ACCOUNT", "The shared demo account has no recovery code");
  }
  // 403, not 401: the session is fine, and 401 would sign the customer out.
  if (!user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError(403, "WRONG_PASSWORD", "Wrong password");
  }
  const next = newRecoveryCode();
  await User.updateOne({ _id: user._id }, { $set: { recoveryHash: next.hash } });
  return next.code;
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
