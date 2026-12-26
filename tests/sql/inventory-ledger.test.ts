import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adjustStockSchema } from '@/lib/validations/schemas';
import {
  adjust,
  createIngredient,
  createOrderUsing,
  deduct,
  ledger,
  restore,
  setupInventorySchema,
} from './inventory';
import { type Fixtures, one, rows, seed, setupSchema } from './setup';

// Locking needs separate connections: see tests/integration/ingredient-batches-postgres.test.ts.
const db = new PGlite({ extensions: { pgcrypto } });
let fx: Fixtures;

beforeAll(async () => {
  await setupSchema(db);
  await setupInventorySchema(db);
  fx = await seed(db);
  await rows(
    db,
    `UPDATE restaurants SET ordering_preferences =
       COALESCE(ordering_preferences, '{}'::jsonb) || '{"autoOutOfStockOnZeroInventory": true}' WHERE id = $1`,
    [fx.restaurantId]
  );
}, 60_000);

afterAll(() => db.close());

/** Replays the ledger from zero: every movement must lead to the balance it recorded. */
async function expectReconciled(ingredientId: string, balance: number) {
  const { balance: actual, movements } = await ledger(db, ingredientId);
  let running = 0;
  for (const movement of movements) {
    running = Number((running + movement.delta).toFixed(3));
    expect(movement.after).toBe(running);
  }
  expect(running).toBe(balance);
  expect(actual).toBe(balance);
}

const conflict = (call: Promise<unknown>) => expect(call).rejects.toThrow('RESTRO_ERR:409:');

describe('stock movements match the inventory balance', () => {
  it('records restocks, adjustments and wastage with the change that was applied', async () => {
    const id = await createIngredient(db, fx, 3);
    await adjust(db, fx, id, 'RESTOCK', 2.5);
    await adjust(db, fx, id, 'ADJUSTMENT', 0.25);
    await adjust(db, fx, id, 'ADJUSTMENT', -1.75);
    await adjust(db, fx, id, 'WASTAGE', 1.5);

    expect((await ledger(db, id)).movements.map((m) => m.delta)).toEqual([3, 2.5, 0.25, -1.75, -1.5]);
    await expectReconciled(id, 2.5);
  });

  it.each([
    ['ADJUSTMENT', -3],
    ['WASTAGE', 3],
  ])('allows %s to use exactly all the stock', async (type, quantity) => {
    const id = await createIngredient(db, fx, 3);
    expect(await adjust(db, fx, id, type, quantity)).toMatchObject({ nextQty: 0 });
    await expectReconciled(id, 0);
  });

  it.each([
    ['ADJUSTMENT', -5],
    ['ADJUSTMENT', -3.001],
    ['WASTAGE', 5],
  ])('rejects %s of %d from 3 units and changes nothing', async (type, quantity) => {
    const id = await createIngredient(db, fx, 3);
    await conflict(adjust(db, fx, id, type, quantity));
    expect((await ledger(db, id)).movements).toHaveLength(1);
    await expectReconciled(id, 3);
  });

  it('deducts an order that uses exactly all the stock, then restores it once', async () => {
    const id = await createIngredient(db, fx, 3);
    const { orderId, menuItemId } = await createOrderUsing(db, fx, id, 3);

    // The low-stock result and the automatic out-of-stock switch use the final balance.
    expect(await deduct(db, fx, orderId)).toEqual([
      expect.objectContaining({ ingredientId: id, newQty: 0, threshold: 1 }),
    ]);
    expect((await one(db, 'SELECT is_available FROM menu_items WHERE id = $1', [menuItemId])).is_available).toBe(false);
    await expectReconciled(id, 0);

    await deduct(db, fx, orderId);
    await expectReconciled(id, 0);

    await restore(db, fx, orderId);
    await restore(db, fx, orderId);
    expect((await ledger(db, id)).movements.map((m) => m.delta)).toEqual([3, -3, 3]);
    await expectReconciled(id, 3);
  });

  it('rejects an order that needs more than the stock and changes nothing', async () => {
    const id = await createIngredient(db, fx, 3);
    const { orderId, menuItemId } = await createOrderUsing(db, fx, id, 5);
    await conflict(deduct(db, fx, orderId));

    await expectReconciled(id, 3);
    const order = await one(db, 'SELECT inventory_deducted_at FROM orders WHERE id = $1', [orderId]);
    expect(order.inventory_deducted_at).toBeNull();
    expect((await one(db, 'SELECT is_available FROM menu_items WHERE id = $1', [menuItemId])).is_available).toBe(true);
  });

  it('resolves a low-stock alert only when the final balance is above the threshold', async () => {
    const id = await createIngredient(db, fx, 3, 2);
    await adjust(db, fx, id, 'ADJUSTMENT', -2);
    await rows(
      db,
      `INSERT INTO alerts (restaurant_id, type, title, description, dedupe_key)
       VALUES ($1, 'LOW_STOCK', 'Low stock', 'x', $2)`,
      [fx.restaurantId, `low_stock:${id}`]
    );
    const alertStatus = async () =>
      (await one(db, 'SELECT status::text FROM alerts WHERE dedupe_key = $1', [`low_stock:${id}`])).status;

    await adjust(db, fx, id, 'RESTOCK', 1);
    expect(await alertStatus()).not.toBe('RESOLVED');
    await adjust(db, fx, id, 'RESTOCK', 0.5);
    expect(await alertStatus()).toBe('RESOLVED');
  });
});

describe('movement quantity rules', () => {
  it.each([0, 0.0004])('the database rejects a quantity that rounds to zero (%d)', async (quantity) => {
    const id = await createIngredient(db, fx, 3);
    await expect(adjust(db, fx, id, 'ADJUSTMENT', quantity)).rejects.toThrow('RESTRO_ERR:400:');
    await expectReconciled(id, 3);
  });

  it('the database rejects NaN, which would pass a "below zero" check', async () => {
    const id = await createIngredient(db, fx, 3);
    await expect(adjust(db, fx, id, 'ADJUSTMENT', 'NaN')).rejects.toThrow('stock_movements_signed_delta_check');
    await expectReconciled(id, 3);
  });

  it.each([
    ['RESTOCK', -1, 2],
    ['ORDER_CANCEL_RESTORE', -1, 2],
    ['ORDER_DEDUCTION', 1, 4],
    ['WASTAGE', 1, 4],
    ['ADJUSTMENT', -5, -2],
  ])('the database refuses a %s row with delta %d and balance %d', async (type, delta, after) => {
    const id = await createIngredient(db, fx, 3);
    await expect(
      rows(
        db,
        `INSERT INTO stock_movements (restaurant_id, ingredient_id, movement_type, quantity_delta, balance_after, wastage_reason)
         VALUES ($1, $2, $3::stock_movement_type, $4, $5, $6)`,
        [fx.restaurantId, id, type, delta, after, type === 'WASTAGE' ? 'OTHER' : null]
      )
    ).rejects.toThrow('stock_movements_signed_delta_check');
  });

  it.each([
    [{ movementType: 'RESTOCK', quantityDelta: 2 }, true],
    [{ movementType: 'ADJUSTMENT', quantityDelta: -2 }, true],
    [{ movementType: 'WASTAGE', quantityDelta: 2, wastageReason: 'OTHER' }, true],
    [{ movementType: 'RESTOCK', quantityDelta: -2 }, false],
    [{ movementType: 'WASTAGE', quantityDelta: -2, wastageReason: 'OTHER' }, false],
    [{ movementType: 'ADJUSTMENT', quantityDelta: 0 }, false],
    [{ movementType: 'ADJUSTMENT', quantityDelta: Number.NaN }, false],
    [{ movementType: 'ADJUSTMENT', quantityDelta: Number.POSITIVE_INFINITY }, false],
    [{ movementType: 'ORDER_DEDUCTION', quantityDelta: -2 }, false],
  ])('the API schema treats %o as valid: %s', (input, valid) => {
    expect(adjustStockSchema.safeParse(input).success).toBe(valid);
  });
});
