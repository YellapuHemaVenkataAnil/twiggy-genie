export interface Profile {
  id: string;
  email: string | null;
  diet: string;
  allergens: string[];
  unverifiedAllergens: string[];
  city: string;
  address: string;
  budget: number;
}

export interface Line {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
}

export interface Cart {
  restaurant_name: string | null;
  items: Line[];
  total: number;
  eta_minutes: number | null;
  max_total: number | null;
  deliver_at: string | null;
  warnings: string[];
  problems: { code: string; message: string }[];
}

export interface Preview {
  confirmation_id: string;
  expires_at: string;
  restaurant_name: string | null;
  items: Line[];
  total: number;
  eta_minutes: number | null;
  /** Absent on previews saved before orders could be scheduled. */
  deliver_at?: string | null;
  delivery_address: string;
  warnings: string[];
  /** Absent on previews saved before this was added. */
  checks?: string[];
  requires: string[];
}

export interface Order {
  order_id: string;
  status: string;
  restaurant_name: string;
  items: Line[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  scheduled_for: string | null;
  payment: { status: "UNPAID" | "PAID" | "REFUNDED"; method: string | null; reference: string | null };
  placed_at: string;
  history: { status: string; at: string }[];
  can_cancel: boolean;
}

export interface ToolCall {
  id?: string;
  name: string;
  args: unknown;
  ok?: boolean;
  data?: any;
}

export interface Turn {
  text: string;
  reply: string;
  tools: ToolCall[];
  preview: Preview | null;
}
