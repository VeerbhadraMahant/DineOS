import type {
  DbMenuCategoryRow,
  DbMenuItemRow,
  DbOrderItemRow,
  DbOrderRow,
  DbPaymentRow,
  DbProfileRow,
  DbRestaurantMemberRow,
  DbRestaurantRow,
  DbRestaurantTableRow,
  DbTableSessionParticipantRow,
  DbTableSessionRow,
} from '@/types/database';

// Usage guide: docs/TEST_FIXTURES.md

const ENTITIES = [
  'restaurant', 'profile', 'member', 'table', 'session', 'participant', 'category', 'menuItem', 'order',
  'orderItem', 'payment',
] as const;

export const FIXTURE_TIME = '2026-01-01T10:00:00.000Z';

/** The id a fixture gets: always the same valid UUID for the same entity, tenant and number. */
export function fixtureId(entity: (typeof ENTITIES)[number], tenant = 1, number = 1): string {
  const hex = (value: number, length: number) => value.toString(16).padStart(length, '0');
  return `${hex(tenant, 8)}-${hex(ENTITIES.indexOf(entity) + 1, 4)}-4000-8000-${hex(number, 12)}`;
}

const timestamps = { created_at: FIXTURE_TIME, updated_at: FIXTURE_TIME };

export function buildRestaurant(overrides: Partial<DbRestaurantRow> = {}, tenant = 1): DbRestaurantRow {
  const hours = '09:00-23:00';
  return {
    id: fixtureId('restaurant', tenant),
    slug: `test-restaurant-${tenant}`,
    name: `Test Restaurant ${tenant}`,
    logo_url: null,
    cover_image_url: null,
    address: '1 Test Street',
    phone: '+910000000000',
    email: `restaurant-${tenant}@example.test`,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    restaurant_type: 'DINE_IN',
    opening_hours: { mon: hours, tue: hours, wed: hours, thu: hours, fri: hours, sat: hours, sun: hours },
    tax_config: { taxRatePercent: 5, serviceChargePercent: 0 },
    payment_config: { allowCash: true, allowOnline: true },
    ordering_preferences: {
      autoAcceptOrders: false,
      allowGuestOrders: true,
      enableGames: true,
      autoOutOfStockOnZeroInventory: false,
      overdueThresholdMinutes: 15,
    },
    onboarding_progress: {
      profileCompleted: true,
      menuAdded: true,
      tablesConfigured: true,
      qrGenerated: true,
      staffInvited: true,
      paymentsConfigured: true,
      inventoryConfigured: true,
    },
    order_sequence: 1,
    is_active: true,
    ...timestamps,
    ...overrides,
  };
}

/** The user account behind the tenant's staff member. */
export function buildProfile(overrides: Partial<DbProfileRow> = {}, tenant = 1): DbProfileRow {
  return {
    id: fixtureId('profile', tenant),
    full_name: 'Test Staff',
    phone: null,
    email: `staff-${tenant}@example.test`,
    avatar_url: null,
    ...timestamps,
    ...overrides,
  };
}

export function buildStaffMember(
  overrides: Partial<DbRestaurantMemberRow> = {},
  tenant = 1
): DbRestaurantMemberRow {
  return {
    id: fixtureId('member', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    user_id: fixtureId('profile', tenant),
    role: 'OWNER',
    status: 'ACTIVE',
    permissions: [],
    department: null,
    assigned_section: null,
    pin_hash: null,
    pin_failed_attempts: 0,
    pin_locked_until: null,
    invited_by: null,
    joined_at: FIXTURE_TIME,
    last_active_at: null,
    ...timestamps,
    ...overrides,
  };
}

export function buildTable(overrides: Partial<DbRestaurantTableRow> = {}, tenant = 1): DbRestaurantTableRow {
  return {
    id: fixtureId('table', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    table_number: 'T1',
    section: 'Main',
    capacity: 4,
    qr_token: `test-qr-token-${tenant}`,
    is_active: true,
    assigned_waiter_id: null,
    ...timestamps,
    ...overrides,
  };
}

export function buildTableSession(
  overrides: Partial<DbTableSessionRow> = {},
  tenant = 1
): DbTableSessionRow {
  return {
    id: fixtureId('session', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    table_id: fixtureId('table', tenant),
    status: 'ACTIVE',
    opened_at: FIXTURE_TIME,
    closed_at: null,
    closed_by: null,
    ...timestamps,
    ...overrides,
  };
}

/** A guest customer seated in the tenant's dining session. */
export function buildDiningCustomer(
  overrides: Partial<DbTableSessionParticipantRow> = {},
  tenant = 1
): DbTableSessionParticipantRow {
  return {
    id: fixtureId('participant', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    table_session_id: fixtureId('session', tenant),
    customer_id: null,
    guest_session_id: `test-guest-${tenant}`,
    display_name: 'Test Guest',
    joined_at: FIXTURE_TIME,
    ...overrides,
  };
}

export function buildMenuCategory(overrides: Partial<DbMenuCategoryRow> = {}, tenant = 1): DbMenuCategoryRow {
  return {
    id: fixtureId('category', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    name: 'Mains',
    description: null,
    display_order: 0,
    is_active: true,
    archived_at: null,
    ...timestamps,
    ...overrides,
  };
}

export function buildMenuItem(overrides: Partial<DbMenuItemRow> = {}, tenant = 1): DbMenuItemRow {
  return {
    id: fixtureId('menuItem', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    category_id: fixtureId('category', tenant),
    name: 'Test Dish',
    description: null,
    price_paise: 10000,
    image_url: null,
    dietary_type: 'VEG',
    prep_time_minutes: 15,
    is_available: true,
    is_popular: false,
    is_recommended: false,
    is_archived: false,
    ...timestamps,
    ...overrides,
  };
}

/** One Test Dish at 100.00 plus the default 5% tax. */
export function buildOrder(overrides: Partial<DbOrderRow> = {}, tenant = 1): DbOrderRow {
  return {
    id: fixtureId('order', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    table_id: fixtureId('table', tenant),
    table_session_id: fixtureId('session', tenant),
    customer_id: null,
    guest_session_id: `test-guest-${tenant}`,
    order_number: 1,
    status: 'PLACED',
    subtotal_paise: 10000,
    tax_amount_paise: 500,
    service_charge_paise: 0,
    discount_amount_paise: 0,
    total_amount_paise: 10500,
    payment_status: 'PENDING',
    preferred_payment_method: 'UPI',
    special_instructions: null,
    inventory_deducted_at: null,
    inventory_restored_at: null,
    ...timestamps,
    ...overrides,
  };
}

export function buildOrderItem(overrides: Partial<DbOrderItemRow> = {}, tenant = 1): DbOrderItemRow {
  return {
    id: fixtureId('orderItem', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    order_id: fixtureId('order', tenant),
    menu_item_id: fixtureId('menuItem', tenant),
    item_name_snapshot: 'Test Dish',
    quantity: 1,
    unit_price_snapshot_paise: 10000,
    customization_snapshot: [],
    special_instructions: null,
    total_price_paise: 10000,
    created_at: FIXTURE_TIME,
    ...overrides,
  };
}

/** A pending online payment for the whole order. */
export function buildPayment(overrides: Partial<DbPaymentRow> = {}, tenant = 1): DbPaymentRow {
  return {
    id: fixtureId('payment', tenant),
    restaurant_id: fixtureId('restaurant', tenant),
    order_id: fixtureId('order', tenant),
    split_participant_id: null,
    amount_paise: 10500,
    method: 'UPI',
    status: 'PENDING',
    idempotency_key: `test-payment-${tenant}`,
    razorpay_order_id: `order_test_${tenant}`,
    razorpay_payment_id: null,
    razorpay_signature: null,
    confirmed_by: null,
    confirmed_at: null,
    failure_reason: null,
    refunded_amount_paise: 0,
    ...timestamps,
    ...overrides,
  };
}

/** One of everything, linked together. Different tenant numbers never share an id. */
export function buildTenant(tenant = 1) {
  return {
    restaurant: buildRestaurant({}, tenant),
    profile: buildProfile({}, tenant),
    member: buildStaffMember({}, tenant),
    table: buildTable({}, tenant),
    session: buildTableSession({}, tenant),
    customer: buildDiningCustomer({}, tenant),
    category: buildMenuCategory({}, tenant),
    menuItem: buildMenuItem({}, tenant),
    order: buildOrder({}, tenant),
    orderItem: buildOrderItem({}, tenant),
    payment: buildPayment({}, tenant),
  };
}
