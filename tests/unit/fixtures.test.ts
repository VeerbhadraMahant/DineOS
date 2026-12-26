import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { describe, expect, it } from 'vitest';
import {
  buildMenuItem,
  buildOrder,
  buildPayment,
  buildRestaurant,
  buildStaffMember,
  buildTenant,
  fixtureId,
} from '../fixtures/factories';
import { rows, setupSchema } from '../sql/setup';

describe('fixture factories', () => {
  it('returns the same defaults on every call', () => {
    expect(buildTenant()).toEqual(buildTenant());
    expect(buildTenant(1)).toEqual(buildTenant());
  });

  it('overrides only the given fields, including with null', () => {
    expect(buildOrder({ status: 'SERVED', table_id: null })).toEqual({
      ...buildOrder(),
      status: 'SERVED',
      table_id: null,
    });
    expect(buildStaffMember({ role: 'KITCHEN' }, 2)).toEqual({ ...buildStaffMember({}, 2), role: 'KITCHEN' });
  });

  it('gives each call independent data', () => {
    const changed = buildRestaurant();
    changed.ordering_preferences.enableGames = false;
    changed.opening_hours.mon = 'closed';
    expect(buildRestaurant().ordering_preferences.enableGames).toBe(true);
    expect(buildRestaurant().opening_hours.mon).toBe('09:00-23:00');

    const member = buildStaffMember();
    member.permissions.push('orders:write');
    expect(buildStaffMember().permissions).toEqual([]);
  });

  it('adds up across the default order, item and payment', () => {
    const { menuItem, order, orderItem, payment } = buildTenant();
    expect(orderItem.unit_price_snapshot_paise).toBe(menuItem.price_paise);
    expect(orderItem.total_price_paise).toBe(order.subtotal_paise);
    expect(order.subtotal_paise + order.tax_amount_paise).toBe(order.total_amount_paise);
    expect(payment.amount_paise).toBe(order.total_amount_paise);
  });

  it('keeps tenants apart', () => {
    const [first, second] = [buildTenant(1), buildTenant(2)];
    const ids = [first, second].flatMap((tenant) => Object.values(tenant).map((row) => row.id));
    expect(new Set(ids).size).toBe(ids.length);

    const { restaurant, profile, ...owned } = second;
    expect(profile.id).toBe(second.member.user_id);
    for (const row of Object.values(owned)) expect(row.restaurant_id).toBe(restaurant.id);
  });

  it('numbers extra records of the same kind', () => {
    const items = [1, 2].map((n) => buildMenuItem({ id: fixtureId('menuItem', 1, n) }));
    expect(items[0]).toEqual(buildMenuItem());
    expect(items[1].id).not.toBe(items[0].id);
  });

  it('produces rows the real schema accepts, for two tenants at once', async () => {
    const db = new PGlite({ extensions: { pgcrypto } });
    try {
      await setupSchema(db);
      // Column and table names come from the factories, never from input.
      const insert = (table: string, row: object) =>
        rows(
          db,
          `INSERT INTO ${table} (${Object.keys(row).join(', ')})
           SELECT ${Object.keys(row).join(', ')} FROM jsonb_populate_record(NULL::${table}, $1::jsonb)`,
          [JSON.stringify(row)]
        );
      for (const tenant of [buildTenant(1), buildTenant(2)]) {
        await insert('auth.users', { id: tenant.profile.id });
        // The sign-up trigger may already have created the profile.
        await rows(db, 'DELETE FROM profiles WHERE id = $1', [tenant.profile.id]);
        await insert('profiles', tenant.profile);
        await insert('restaurants', tenant.restaurant);
        await insert('restaurant_members', tenant.member);
        await insert('restaurant_tables', tenant.table);
        await insert('table_sessions', tenant.session);
        await insert('table_session_participants', tenant.customer);
        await insert('menu_categories', tenant.category);
        await insert('menu_items', tenant.menuItem);
        await insert('orders', tenant.order);
        await insert('order_items', tenant.orderItem);
        await insert('payments', tenant.payment);
      }
      expect(await rows(db, 'SELECT restaurant_id, amount_paise FROM payments ORDER BY restaurant_id')).toEqual([
        { restaurant_id: fixtureId('restaurant', 1), amount_paise: buildPayment().amount_paise },
        { restaurant_id: fixtureId('restaurant', 2), amount_paise: buildPayment().amount_paise },
      ]);
    } finally {
      await db.close();
    }
  }, 60_000);
});
