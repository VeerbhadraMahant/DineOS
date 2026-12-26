import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type Db, type Fixtures, one, rows, rpc } from './setup';

/** Run after setupSchema(). */
export const INVENTORY_MIGRATIONS = [
  '00009_supplier_purchase_orders.sql',
  '00015_inventory_wastage_reporting.sql',
  '00025_ingredient_batch_expiry.sql',
  '00027_stock_movement_sign_checks.sql',
];

export async function setupInventorySchema(db: Db) {
  for (const file of INVENTORY_MIGRATIONS) {
    await db.exec(readFileSync(path.resolve(__dirname, '../../supabase/migrations', file), 'utf8'));
  }
}

export async function createIngredient(db: Db, fx: Fixtures, quantity: number, threshold = 1): Promise<string> {
  const created = await rpc(db, 'rpc_create_ingredient', [
    fx.restaurantId, fx.userId, fx.memberId, `Ingredient ${randomUUID()}`, null, 'kg', 2500, null,
    quantity, threshold, null,
  ]);
  return created.id;
}

/** An order for one dish whose recipe needs `required` of the ingredient. */
export async function createOrderUsing(db: Db, fx: Fixtures, ingredientId: string, required: number) {
  const orderId = await fx.order();
  const insert = async (sql: string, params: unknown[]): Promise<string> =>
    (await one(db, `${sql} RETURNING id`, params)).id;
  const category = await insert('INSERT INTO menu_categories (restaurant_id, name) VALUES ($1, $2)', [
    fx.restaurantId, randomUUID(),
  ]);
  const menuItemId = await insert(
    "INSERT INTO menu_items (restaurant_id, category_id, name, price_paise) VALUES ($1, $2, 'Dish', 1000)",
    [fx.restaurantId, category]
  );
  const recipe = await insert('INSERT INTO recipes (restaurant_id, menu_item_id) VALUES ($1, $2)', [
    fx.restaurantId, menuItemId,
  ]);
  await rows(
    db,
    'INSERT INTO recipe_ingredients (restaurant_id, recipe_id, ingredient_id, quantity_required) VALUES ($1, $2, $3, $4)',
    [fx.restaurantId, recipe, ingredientId, required]
  );
  await rows(
    db,
    `INSERT INTO order_items (restaurant_id, order_id, menu_item_id, item_name_snapshot, quantity,
       unit_price_snapshot_paise, total_price_paise)
     VALUES ($1, $2, $3, 'Dish', 1, 1000, 1000)`,
    [fx.restaurantId, orderId, menuItemId]
  );
  return { orderId, menuItemId };
}

export function adjust(
  db: Db,
  fx: Fixtures,
  ingredientId: string,
  type: string,
  quantity: number | string,
  wastageReason: string | null = type === 'WASTAGE' ? 'SPOILAGE' : null
) {
  return rpc(db, 'rpc_adjust_inventory_stock_with_reason', [
    fx.restaurantId, ingredientId, fx.userId, fx.memberId, type, quantity, null, null, null, wastageReason,
  ]);
}

export const deduct = (db: Db, fx: Fixtures, orderId: string) =>
  rpc(db, 'internal_deduct_inventory_for_order', [fx.restaurantId, orderId, fx.userId]);

export const restore = (db: Db, fx: Fixtures, orderId: string) =>
  rpc(db, 'internal_restore_inventory_for_order', [fx.restaurantId, orderId, fx.userId]);

export async function ledger(db: Db, ingredientId: string) {
  const { balance } = await one(
    db,
    'SELECT current_quantity::float8 AS balance FROM inventory WHERE ingredient_id = $1',
    [ingredientId]
  );
  const movements: { type: string; delta: number; after: number }[] = await rows(
    db,
    `SELECT movement_type::text AS type, quantity_delta::float8 AS delta, balance_after::float8 AS after
     FROM stock_movements WHERE ingredient_id = $1 ORDER BY created_at, id`,
    [ingredientId]
  );
  return { balance: balance as number, movements };
}
