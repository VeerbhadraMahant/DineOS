-- Over-deductions are already rejected by 00025. This stops any writer from recording a
-- movement whose sign contradicts its type, or a NaN, which NUMERIC accepts and sorts
-- above every number, so "balance < 0" checks do not catch it.
--
-- NOT VALID: rows written before this migration are append-only and may hold the old
-- clamped values, so only new rows are checked.
-- ADJUSTMENT may be zero because batch reclassification records a zero-net movement.
ALTER TABLE public.stock_movements
  DROP CONSTRAINT IF EXISTS stock_movements_signed_delta_check;

ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_movements_signed_delta_check
  CHECK (
    quantity_delta <> 'NaN'
    AND balance_after <> 'NaN'
    AND balance_after >= 0
    AND CASE
      WHEN movement_type IN ('RESTOCK', 'ORDER_CANCEL_RESTORE') THEN quantity_delta > 0
      WHEN movement_type IN ('WASTAGE', 'ORDER_DEDUCTION') THEN quantity_delta < 0
      ELSE true
    END
  ) NOT VALID;
