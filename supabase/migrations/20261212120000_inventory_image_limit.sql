-- Product images up to 3 MB (was 1 MB). Phone photos are made smaller in the browser before the
-- upload; the bucket's own limit repeats the app's (modules/inventory/models/product.ts
-- PRODUCT_IMAGE_MAX_BYTES), which stays under the Server Action body limit (next.config.ts).
update storage.buckets
   set file_size_limit = 3145728
 where id = 'inventory';
