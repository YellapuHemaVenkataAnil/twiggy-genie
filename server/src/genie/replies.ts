/** Everything Genie says that is written by code, in the customer's language. */
import { timeLabel } from "../commerce/schedule.js";

export type Language = "en" | "hi";

const HINGLISH =
  /\b(?:kuch|kuchh|mangwa|mangwao|mangao|manga|chahiye|karo|kardo|kar do|haan|haanji|nahi|nahin|mera|meri|mujhe|hai|hoon|dikhao|dikha do|batao|andar|teekha|tikha|khana|bhej do|bhejo|bhai|yaar|kya|wala|accha|bhook|jaldi|de do|dedo|dalna|bina)\b/i;

/** Short answers such as "ok" say nothing about language, so the earlier one is kept. */
export function languageOf(message: string, before: Language): Language {
  if (HINGLISH.test(message)) return "hi";
  return message.trim().split(/\s+/).length >= 3 ? "en" : before;
}

interface Approval {
  total: number;
  requires: string[];
  warnings: string[];
}

const english = {
  reply: (total: number, at?: string | null) =>
    `Total ₹${total}${at ? `, for delivery ${timeLabel(new Date(at))}` : ""}. Reply **yes** to place this order.`,
  again: ({ warnings }: Approval) =>
    `Before I place it: ${warnings.join(". ")}. Reply **yes** once more to approve this.`,
  ordered: (restaurant: string, total: number, eta: number, at?: string | null) =>
    `Ordered from ${restaurant} for ₹${total}. ${at ? `Scheduled for ${timeLabel(new Date(at))}` : `Estimated arrival in ${eta} minutes`}.`,
  outdated: "I did not order: the preview is out of date. Here is a fresh one.",
  failed: (reason: string) => `I could not place the order. ${reason}.`,
  cart: (restaurant: string, lines: string, total: number) =>
    `In your cart from ${restaurant}: ${lines}. Total ₹${total}. Reply **yes** to place this order.`,
  empty: "Your cart is empty.",
  notAdded: "Nothing has been added to your cart yet.",
  lost: "Sorry, I could not work that out. Could you say it differently?",
};

const POINTS: Record<string, (total: number) => string> = {
  confirm_high_value: (total) => `total ₹${total} hai, jo ₹2000 se zyada hai`,
  confirm_over_budget: (total) => `total ₹${total} aapke usual budget se zyada hai`,
  confirm_unverified_allergens: () => "aapki ek allergy menu data se confirm nahi ho sakti",
};

const hinglish: typeof english = {
  reply: (total, at) => `Total ₹${total}${at ? `, delivery ${timeLabel(new Date(at))}` : ""}. Order karne ke liye **haan** boliye.`,
  again: ({ total, requires }) =>
    `Order se pehle: ${requires.map((flag) => POINTS[flag]?.(total) ?? flag).join(", aur ")}. Pakka karne ke liye ek baar phir **haan** boliye.`,
  ordered: (restaurant, total, eta, at) =>
    `${restaurant} se ₹${total} ka order ho gaya. ${at ? `Delivery ${timeLabel(new Date(at))} ko` : `Lagbhag ${eta} minute mein pahunchega`}.`,
  outdated: "Order nahi kiya: preview purana ho gaya tha. Yeh raha naya preview.",
  failed: (reason) => `Order nahi ho paya. ${reason}.`,
  cart: (restaurant, lines, total) =>
    `Aapke cart mein ${restaurant} se: ${lines}. Total ₹${total}. Order karne ke liye **haan** boliye.`,
  empty: "Aapka cart khaali hai.",
  notAdded: "Abhi cart mein kuch add nahi hua hai.",
  lost: "Maaf kijiye, samajh nahi aaya. Thoda alag tarah se boliye?",
};

export const repliesIn = (language: Language) => (language === "hi" ? hinglish : english);
