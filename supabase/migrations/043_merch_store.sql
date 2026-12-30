-- ---------------------------------------------------------------------------
-- 043 — Merch store (products, regional prices, countries, orders)
--
-- APPLY MANUALLY in the Platform SQL Editor (joqibhmmegycfadipnki), after 042
-- (or after 041 if 042 is still waiting; the two do not depend on each other).
-- Do NOT auto-apply. Changes no existing table or row. The shop stays hidden
-- until this is applied AND SHOP_ENABLED=1 is set in Vercel.
--
-- shop_orders holds delivery names, addresses and emails. Service role only:
-- no signed-in or anonymous visitor can read any of these tables directly.
-- No card data is stored anywhere.
-- ---------------------------------------------------------------------------

BEGIN;

CREATE TABLE IF NOT EXISTS public.shop_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  details TEXT[] NOT NULL DEFAULT '{}',
  -- Optional: set for merch that belongs to one show.
  series_id UUID REFERENCES public.series (id) ON DELETE SET NULL,
  images JSONB NOT NULL DEFAULT '[]',
  printful_product_id INTEGER NOT NULL,
  print_files JSONB NOT NULL DEFAULT '[]',
  print_options JSONB NOT NULL DEFAULT '[]',
  base_price_cents INTEGER NOT NULL CHECK (base_price_cents > 0),
  active BOOLEAN NOT NULL DEFAULT FALSE,
  sort INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.shop_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.shop_products (id) ON DELETE CASCADE,
  printful_variant_id INTEGER NOT NULL,
  size TEXT NOT NULL,
  cost_cents INTEGER NOT NULL CHECK (cost_cents >= 0),
  extra_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (extra_price_cents >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE (product_id, printful_variant_id)
);

-- enabled = the owner wants to sell there. confirmed_at = the provider returned a
-- live shipping price. Customers only see countries that have both.
CREATE TABLE IF NOT EXISTS public.shop_countries (
  code TEXT PRIMARY KEY CHECK (code ~ '^[A-Z]{2}$'),
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD' CHECK (currency IN ('USD', 'MXN', 'KES', 'ETB', 'EUR', 'GBP', 'CAD')),
  -- How many units of the currency equal one US dollar. Set by the admin.
  usd_rate NUMERIC(14, 6) NOT NULL DEFAULT 1 CHECK (usd_rate > 0),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  confirmed_at TIMESTAMPTZ,
  shipping_check JSONB,
  sort INTEGER NOT NULL DEFAULT 100,
  CHECK (currency <> 'USD' OR usd_rate = 1)
);

CREATE TABLE IF NOT EXISTS public.shop_prices (
  product_id UUID NOT NULL REFERENCES public.shop_products (id) ON DELETE CASCADE,
  country_code TEXT NOT NULL REFERENCES public.shop_countries (code) ON DELETE CASCADE,
  price_cents INTEGER NOT NULL CHECK (price_cents > 0),
  PRIMARY KEY (product_id, country_code)
);

CREATE TABLE IF NOT EXISTS public.shop_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number BIGINT GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
  -- Unguessable key for the customer's order page.
  token TEXT NOT NULL UNIQUE,
  user_id UUID REFERENCES public.profiles (id) ON DELETE SET NULL,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'expired', 'paid', 'in_production', 'on_hold',
    'partially_shipped', 'shipped', 'canceled', 'failed'
  )),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN (
    'pending', 'expired', 'paid', 'partially_refunded', 'refunded'
  )),
  locale TEXT NOT NULL DEFAULT 'en',
  email TEXT NOT NULL,
  address JSONB NOT NULL,
  country_code TEXT NOT NULL,
  -- What the customer pays, in the order currency.
  currency TEXT NOT NULL,
  usd_rate NUMERIC(14, 6) NOT NULL DEFAULT 1,
  subtotal_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL,
  refunded_cents INTEGER NOT NULL DEFAULT 0,
  -- What it costs us, in USD cents. Estimates until the provider confirms.
  cost_items_cents INTEGER NOT NULL DEFAULT 0,
  cost_shipping_cents INTEGER NOT NULL DEFAULT 0,
  cost_tax_cents INTEGER NOT NULL DEFAULT 0,
  cost_other_cents INTEGER NOT NULL DEFAULT 0,
  costs_final BOOLEAN NOT NULL DEFAULT FALSE,
  stripe_fee_cents INTEGER,
  stripe_session_id TEXT UNIQUE,
  stripe_payment_intent_id TEXT,
  printful_order_id BIGINT,
  printful_status TEXT,
  shipments JSONB NOT NULL DEFAULT '[]',
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_until TIMESTAMPTZ NOT NULL DEFAULT 'epoch',
  -- Plain-English reason the owner should look at this order. NULL = nothing to do.
  attention TEXT,
  confirmation_sent_at TIMESTAMPTZ,
  shipped_sent_count INTEGER NOT NULL DEFAULT 0,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shop_orders_status ON public.shop_orders (status, updated_at);
CREATE INDEX IF NOT EXISTS idx_shop_orders_created ON public.shop_orders (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shop_orders_intent ON public.shop_orders (stripe_payment_intent_id);

CREATE TABLE IF NOT EXISTS public.shop_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.shop_orders (id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.shop_products (id) ON DELETE SET NULL,
  printful_variant_id INTEGER NOT NULL,
  -- Snapshots, so later edits never change a past order.
  name TEXT NOT NULL,
  size TEXT NOT NULL,
  image TEXT,
  print_files JSONB NOT NULL,
  print_options JSONB NOT NULL DEFAULT '[]',
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  unit_price_cents INTEGER NOT NULL,
  unit_cost_cents INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shop_order_items_order ON public.shop_order_items (order_id);

CREATE TABLE IF NOT EXISTS public.shop_order_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES public.shop_orders (id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_shop_order_events_order ON public.shop_order_events (order_id, id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['shop_products', 'shop_variants', 'shop_countries', 'shop_prices',
                           'shop_orders', 'shop_order_items', 'shop_order_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
  END LOOP;
END $$;

-- Launch products. Costs are Printful's public list prices on 30 Dec 2026.
INSERT INTO public.shop_products
  (slug, name, description, details, images, printful_product_id, print_files, print_options, base_price_cents, active, sort)
VALUES
  ('official-t-shirt', 'Official ReelWalia T-Shirt',
   'A heavyweight black tee with the ReelWalia logo and our promise printed on the chest.',
   ARRAY['100% ring-spun cotton, 6.1 oz', 'Garment-dyed for a soft, worn-in feel', 'Relaxed everyday fit'],
   '["/shop/tee-worn.webp","/shop/tee-front.webp","/shop/tee-detail.webp","/shop/tee-back.webp"]',
   586, '[{"type":"default","url":"/shop/print-tee-front.png"}]', '[]', 3600, TRUE, 1),
  ('official-hat', 'Official ReelWalia Hat',
   'A black cotton cap with the ReelWalia logo embroidered on the front.',
   ARRAY['100% cotton twill, low profile', 'Embroidered, not printed', 'Adjustable strap with metal buckle. One size fits most'],
   '["/shop/hat-front.webp","/shop/hat-detail.webp","/shop/hat-back.webp"]',
   206, '[{"type":"default","url":"/shop/print-hat-front.png"}]',
   '[{"id":"embroidery_type","value":"flat"},{"id":"thread_colors","value":["#FFFFFF","#CC3333"]}]', 3200, TRUE, 2)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.shop_variants (product_id, printful_variant_id, size, cost_cents, extra_price_cents, sort)
SELECT p.id, v.vid, v.size, v.cost, v.extra, v.sort
FROM (VALUES
  ('official-t-shirt', 15114, 'S', 1560, 0, 1),
  ('official-t-shirt', 15115, 'M', 1560, 0, 2),
  ('official-t-shirt', 15116, 'L', 1560, 0, 3),
  ('official-t-shirt', 15117, 'XL', 1560, 0, 4),
  ('official-t-shirt', 15118, 'XXL', 1760, 200, 5),
  ('official-hat', 7854, 'One size', 1494, 0, 1)
) AS v(slug, vid, size, cost, extra, sort)
JOIN public.shop_products p ON p.slug = v.slug
ON CONFLICT (product_id, printful_variant_id) DO NOTHING;

INSERT INTO public.shop_countries (code, name, sort) VALUES
  ('US', 'United States', 1), ('MX', 'Mexico', 2), ('ET', 'Ethiopia', 3), ('KE', 'Kenya', 4)
ON CONFLICT (code) DO NOTHING;

COMMIT;
