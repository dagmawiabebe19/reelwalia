-- APPLY MANUALLY in the Platform SQL Editor
-- The new logo is gold and white, so the hat is stitched in gold (#FFCC00) instead of red (#CC3333).
UPDATE public.shop_products
SET print_options = '[{"id":"embroidery_type","value":"flat"},{"id":"thread_colors","value":["#FFFFFF","#FFCC00"]}]',
    updated_at = NOW()
WHERE slug = 'official-hat';
