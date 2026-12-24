/**
 * "Forgot password": a 6-digit code sent to the account's email. Six digits can
 * be guessed, so a code lives ten minutes and allows five tries, and an account
 * gets at most five codes a day.
 */
import { createHmac, randomInt } from "node:crypto";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AppError } from "../errors.js";
import type { Mailer } from "../mail.js";
import { User } from "./models.js";
import { DEMO_EMAIL, newPassword, PASSWORD_ROUNDS } from "./users.js";

const CODE_MINUTES = 10;
const MAX_TRIES = 5;
const MAX_CODES_A_DAY = 5;
const RESEND_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

export const forgotInput = z.object({ email: z.string().max(200) });
export const resetInput = z.object({
  email: z.string().max(200),
  code: z.string().max(20),
  password: newPassword,
});

/** Keyed, because a plain hash of six digits is reversed by trying them all. */
const hashCode = (code: string, secret: string) =>
  createHmac("sha256", secret).update(code.replace(/\D/g, "")).digest("hex");

/**
 * Emails a code if the address has an account. The caller learns nothing either
 * way, and the sending is not awaited by the request.
 */
export async function sendResetCode(email: string, secret: string, mailer: Mailer): Promise<void> {
  const address = email.trim().toLowerCase();
  if (address === DEMO_EMAIL) return;
  const user = await User.findOne({ email: address });
  if (!user?.passwordHash) return;

  const now = Date.now();
  const sameDay = user.reset && now - user.reset.since.getTime() < DAY_MS;
  const sent = sameDay ? user.reset!.sent : 0;
  if (sent >= MAX_CODES_A_DAY) return;
  if (user.reset && now - user.reset.sentAt.getTime() < RESEND_MS) return;

  const code = String(randomInt(1_000_000)).padStart(6, "0");
  user.set("reset", {
    codeHash: hashCode(code, secret),
    expiresAt: new Date(now + CODE_MINUTES * 60_000),
    tries: 0,
    sent: sent + 1,
    sentAt: new Date(now),
    since: sameDay ? user.reset!.since : new Date(now),
  });
  await user.save();
  await mailer(
    address,
    "Your Twiggy Genie password code",
    `Your code is ${code}. It works for ${CODE_MINUTES} minutes.\n\nIf you did not ask for it, ignore this email: your password is unchanged.`,
  );
}

/** Sets the new password and ends every earlier session. */
export async function resetPassword(input: z.infer<typeof resetInput>, secret: string) {
  const email = input.email.trim().toLowerCase();
  // The try is counted before the code is checked, so parallel guesses cannot exceed the limit.
  const tried = await User.findOneAndUpdate(
    { email, "reset.expiresAt": { $gt: new Date() }, "reset.tries": { $lt: MAX_TRIES } },
    { $inc: { "reset.tries": 1 } },
  );
  const codeHash = hashCode(input.code, secret);
  const user =
    tried?.reset?.codeHash === codeHash
      ? await User.findOneAndUpdate(
          // Matching the hash again makes the code work once.
          { _id: tried._id, "reset.codeHash": codeHash },
          {
            $set: { passwordHash: await bcrypt.hash(input.password, PASSWORD_ROUNDS), "reset.codeHash": "" },
            $inc: { tokenVersion: 1 },
          },
          { returnDocument: "after" },
        )
      : null;
  if (!user) throw new AppError(400, "INVALID_CODE", "Wrong or expired code");
  return user;
}
