export type PrintFile = { type: string; url: string };
export type PrintOption = { id: string; value: unknown };

export type ShopVariant = {
  id: string;
  product_id: string;
  printful_variant_id: number;
  size: string;
  cost_cents: number;
  extra_price_cents: number;
  active: boolean;
  sort: number;
};

export type ShopProduct = {
  id: string;
  slug: string;
  name: string;
  description: string;
  details: string[];
  series_id: string | null;
  images: string[];
  printful_product_id: number;
  print_files: PrintFile[];
  print_options: PrintOption[];
  base_price_cents: number;
  active: boolean;
  sort: number;
  variants: ShopVariant[];
  /** Regional prices, in that country's currency. */
  prices: { country_code: string; price_cents: number }[];
};

export type ShopCountry = {
  code: string;
  name: string;
  currency: string;
  usd_rate: number;
  enabled: boolean;
  confirmed_at: string | null;
  shipping_check: ShippingCheck | null;
  sort: number;
};

/** Last live answer from the provider for one country. */
export type ShippingCheck = {
  at: string;
  ok: boolean;
  error?: string;
  minDays?: number | null;
  maxDays?: number | null;
  /** Per product: item + shipping + provider tax for one unit, USD cents. */
  products?: Record<string, { items: number; shipping: number; tax: number; other: number }>;
};

export type ShopAddress = {
  name: string;
  address1: string;
  address2: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  phone: string;
};

export type Shipment = {
  id: number;
  carrier: string;
  service: string;
  tracking_number: string;
  tracking_url: string;
  ship_date: string;
};

export type OrderStatus =
  | "pending" | "expired" | "paid" | "in_production" | "on_hold"
  | "partially_shipped" | "shipped" | "canceled" | "failed";

export type PaymentStatus = "pending" | "expired" | "paid" | "partially_refunded" | "refunded";

export type ShopOrderItem = {
  id: string;
  order_id: string;
  product_id: string | null;
  printful_variant_id: number;
  name: string;
  size: string;
  image: string | null;
  print_files: PrintFile[];
  print_options: PrintOption[];
  quantity: number;
  unit_price_cents: number;
  unit_cost_cents: number;
};

export type ShopOrder = {
  id: string;
  number: number;
  token: string;
  user_id: string | null;
  is_test: boolean;
  status: OrderStatus;
  payment_status: PaymentStatus;
  locale: string;
  email: string;
  address: ShopAddress;
  country_code: string;
  currency: string;
  usd_rate: number;
  subtotal_cents: number;
  shipping_cents: number;
  tax_cents: number;
  total_cents: number;
  refunded_cents: number;
  cost_items_cents: number;
  cost_shipping_cents: number;
  cost_tax_cents: number;
  cost_other_cents: number;
  costs_final: boolean;
  stripe_fee_cents: number | null;
  stripe_session_id: string | null;
  stripe_payment_intent_id: string | null;
  printful_order_id: number | null;
  printful_status: string | null;
  shipments: Shipment[];
  attempts: number;
  claimed_until: string;
  attention: string | null;
  confirmation_sent_at: string | null;
  shipped_sent_count: number;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ShopOrderWithItems = ShopOrder & { items: ShopOrderItem[] };
