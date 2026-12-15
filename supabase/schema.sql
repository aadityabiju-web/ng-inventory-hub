-- Already executed in Supabase (kept for reference)
CREATE TABLE IF NOT EXISTS inventory_products (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  sku TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  category TEXT DEFAULT 'General',
  factory_qty INTEGER DEFAULT 0 NOT NULL,
  store_qty INTEGER DEFAULT 0 NOT NULL,
  low_stock_threshold INTEGER DEFAULT 10 NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pending_stock_uploads (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  batch_filename TEXT NOT NULL,
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  qty INTEGER NOT NULL,
  status TEXT DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  assigned_location TEXT CHECK (assigned_location IN ('FACTORY', 'STORE')),
  uploaded_at TIMESTAMPTZ DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  product_id UUID REFERENCES inventory_products(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  location TEXT NOT NULL CHECK (location IN ('FACTORY', 'STORE')),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('RECEIVED', 'DISPATCHED_SALE', 'DAMAGE')),
  qty INTEGER NOT NULL CHECK (qty > 0),
  reference_note TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
