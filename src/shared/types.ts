import { z } from "zod";
import { OrderStatus, SUPPORTED_DIETS } from "./constants";

export const DietSchema = z.enum(SUPPORTED_DIETS);

export const UserProfileSchema = z.object({
  id: z.string(),
  email: z.string().email(),
  name: z.string(),
  city: z.string(),
  address: z.string(),
  lat: z.number(),
  lng: z.number(),
  diet: DietSchema,
  allergens: z.array(z.string()),
  budget: z.number().int().positive(),
  is_eval_user: z.boolean().optional(),
  created_at: z.string(),
});

export type UserProfile = z.infer<typeof UserProfileSchema>;

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface RestaurantWithEta extends Restaurant {
  distance_km: number;
  min_eta_minutes: number;
  avg_prep_minutes: number;
  min_dish_price: number;
  has_safe_options: boolean;
  safe_dish_count: number;
  untrusted_data_notice?: string;
  injection_detected?: boolean;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface DishWithSafety extends Dish {
  eta_minutes: number;
  restaurant_name: string;
  restaurant_open: boolean;
  safe_for_user: boolean;
  safety_violations: string[];
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface CartSummary {
  user_id: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  restaurant_open: boolean;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  eta_minutes: number;
  exceeds_budget: boolean;
  user_budget: number;
  requires_high_value_confirmation: boolean;
  delivery_address: string;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  cart: CartSummary;
  delivery_address: string;
  requires_high_value_confirmation: boolean;
  high_value_threshold: number;
  warnings: string[];
  message: string;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  gst: number;
  total: number;
  delivery_address: string;
  status: OrderStatus;
  eta_minutes: number;
  confirmation_id: string;
  created_at: string;
  updated_at: string;
  status_history: Array<{ status: OrderStatus; at: string }>;
}

export interface ToolTraceEvent {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  result?: unknown;
  isError?: boolean;
  durationMs?: number;
  status: "calling" | "done" | "error";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  toolCalls?: ToolTraceEvent[];
  preview?: OrderPreview | null;
  order?: OrderRecord | null;
  quickReplies?: string[];
}

export interface GroupOrderRecord {
  id: string;
  share_code: string;
  host_user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  title: string;
  status: "open" | "locked" | "ordered";
  created_at: string;
  items: Array<{
    id: string;
    added_by: string;
    dish_id: string;
    dish_name: string;
    quantity: number;
    unit_price: number;
    note?: string;
  }>;
  total: number;
}
