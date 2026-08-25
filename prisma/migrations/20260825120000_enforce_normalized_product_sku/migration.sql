-- Satu SKU harus tetap satu produk walaupun input berbeda kapitalisasi atau
-- memiliki spasi di tepi. Collision production yang diketahui digabung hanya
-- jika seluruh precondition tetap sama; selain itu migration berhenti aman.
DO $$
DECLARE
  canonical_id text;
  duplicate_id text;
  normalized_count integer;
  dependency record;
  dependency_count bigint;
BEGIN
  SELECT count(*)
  INTO normalized_count
  FROM public."Product"
  WHERE upper(btrim(sku)) = 'AKH-HCS-IP 12';

  IF normalized_count > 1 THEN
    IF normalized_count <> 2 THEN
      RAISE EXCEPTION 'Collision AKH-HCS-IP 12 berubah: % baris', normalized_count;
    END IF;

    SELECT id
    INTO canonical_id
    FROM public."Product"
    WHERE sku = 'AKH-HCS-IP 12'
      AND "isActive" = true;

    SELECT id
    INTO duplicate_id
    FROM public."Product"
    WHERE upper(btrim(sku)) = 'AKH-HCS-IP 12'
      AND sku <> 'AKH-HCS-IP 12'
      AND "isActive" = false;

    IF canonical_id IS NULL OR duplicate_id IS NULL THEN
      RAISE EXCEPTION 'Precondition canonical/duplicate AKH-HCS-IP 12 tidak cocok';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public."Inventory"
      WHERE "productId" = duplicate_id
        AND quantity <> 0
    ) THEN
      RAISE EXCEPTION 'Duplicate AKH-HCS-IP 12 masih memiliki stok';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public."Inventory" legacy
      LEFT JOIN public."Inventory" canonical
        ON canonical."productId" = canonical_id
       AND canonical."warehouseId" = legacy."warehouseId"
      WHERE legacy."productId" = duplicate_id
        AND canonical.id IS NULL
    ) THEN
      RAISE EXCEPTION 'Gudang inventory duplicate belum tersedia pada produk canonical';
    END IF;

    FOR dependency IN
      SELECT
        constraint_row.conrelid,
        constraint_row.conrelid::regclass AS child_table,
        attribute_row.attname AS child_column
      FROM pg_constraint constraint_row
      JOIN unnest(constraint_row.conkey) WITH ORDINALITY key_row(attnum, ordinality)
        ON true
      JOIN pg_attribute attribute_row
        ON attribute_row.attrelid = constraint_row.conrelid
       AND attribute_row.attnum = key_row.attnum
      WHERE constraint_row.contype = 'f'
        AND constraint_row.confrelid = 'public."Product"'::regclass
    LOOP
      IF dependency.conrelid IN (
        'public."Inventory"'::regclass,
        'public."GudangMapping"'::regclass
      ) THEN
        CONTINUE;
      END IF;
      EXECUTE format(
        'SELECT count(*) FROM %s WHERE %I = $1',
        dependency.child_table,
        dependency.child_column
      )
      INTO dependency_count
      USING duplicate_id;
      IF dependency_count > 0 THEN
        RAISE EXCEPTION 'Duplicate AKH-HCS-IP 12 masih dipakai oleh %.%',
          dependency.child_table,
          dependency.child_column;
      END IF;
    END LOOP;

    UPDATE public."GudangMapping"
    SET "productId" = canonical_id
    WHERE "productId" = duplicate_id;

    DELETE FROM public."Inventory"
    WHERE "productId" = duplicate_id
      AND quantity = 0;

    DELETE FROM public."Product"
    WHERE id = duplicate_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Duplicate AKH-HCS-IP 12 tidak terhapus';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public."Product"
    GROUP BY upper(btrim(sku))
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Masih ada collision SKU setelah recovery';
  END IF;
END $$;

CREATE UNIQUE INDEX "Product_sku_normalized_key"
ON public."Product" (upper(btrim(sku)));
