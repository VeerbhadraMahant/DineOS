# Test fixtures

Shared test records live in `tests/fixtures/factories.ts`. Each function returns a new, complete database row (the `Db*Row` types from `src/types/database.ts`) with fixed default values. No function uses the clock or random values.

| Function | Default record |
|---|---|
| `buildRestaurant` | Active restaurant, 5% tax, cash and online payments allowed |
| `buildProfile`, `buildStaffMember` | A user account and its active `OWNER` membership |
| `buildTable`, `buildTableSession` | Table T1 and its active dining session |
| `buildDiningCustomer` | A guest in that session |
| `buildMenuCategory`, `buildMenuItem` | An available dish at 10000 paise |
| `buildOrder`, `buildOrderItem` | A placed, unpaid order for one of that dish |
| `buildPayment` | A pending UPI payment for the order total |
| `buildTenant` | One of each of the above, linked together |

## Override only what the test is about

```ts
const order = buildOrder({ status: 'SERVED' });
const cook = buildStaffMember({ role: 'KITCHEN' });
```

An override replaces the whole field. To change one key of a JSON field, spread the default:

```ts
const base = buildRestaurant();
const restaurant = buildRestaurant({
  ordering_preferences: { ...base.ordering_preferences, enableGames: false },
});
```

Totals are not recalculated. If you change a price or quantity, also set the totals your test reads.

## Tenant isolation tests

The second argument is the tenant number. All ids and links follow it, and different tenants never share an id.

```ts
const ours = buildTenant(1);
const theirs = buildTenant(2);
const theirOrder = buildOrder({ status: 'READY' }, 2);
```

## Several records of one kind

`fixtureId(entity, tenant, number)` gives further fixed ids:

```ts
const second = buildMenuItem({ id: fixtureId('menuItem', 1, 2), name: 'Second Dish' });
```

Some other columns must be unique too. If the test inserts the second record into a database, also set `table_number` and `qr_token` for a table, `order_number` for an order, or `idempotency_key` and `razorpay_order_id` for a payment.

## Adding or changing a factory

- Use invented values only: `example.test` emails, `fixtureId` for ids, and `test` in tokens and keys. Never copy real customer data, keys or credentials.
- Create nested objects inside the function, so that tests cannot change each other's data.
- When a row type gains a required column, TypeScript reports the factory that needs it. `tests/unit/fixtures.test.ts` also inserts every default row into the core schema.

For tests that run SQL, `tests/sql/setup.ts` creates the schema and inserts its own records.
