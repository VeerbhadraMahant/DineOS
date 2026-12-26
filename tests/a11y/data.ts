import type { CustomerContextPayload } from '@/components/customer/CustomerShell';
import type { KitchenProjectedTicket } from '@/services/orders/logic';

/** The time every screen is shown at. */
export const NOW = '2026-01-01T10:10:00.000Z';
const EARLIER = '2026-01-01T10:00:00.000Z';

const menuItem = {
  categoryId: 'mains',
  description: 'Rice with vegetables and spices',
  pricePaise: 24900,
  imageUrl: null,
  dietaryType: 'VEG',
  prepTimeMinutes: 15,
  isAvailable: true,
  availabilityReason: 'AVAILABLE',
  isPopular: true,
  isRecommended: false,
  customizations: [],
};
const option = { priceDeltaPaise: 0, maxSelections: 1, isAvailable: true };
const categories = [{ id: 'mains', name: 'Mains', description: null }];
const items = [
  { ...menuItem, id: 'biryani', name: 'Test Biryani' },
  {
    ...menuItem,
    id: 'curry',
    name: 'Test Curry',
    dietaryType: 'NON_VEG',
    isPopular: false,
    isRecommended: true,
    customizations: [
      { ...option, id: 'regular', groupName: 'Portion', optionType: 'VARIANT', name: 'Regular', isRequired: true },
      { ...option, id: 'large', groupName: 'Portion', optionType: 'VARIANT', name: 'Large', isRequired: true, priceDeltaPaise: 5000 },
      { ...option, id: 'raita', groupName: 'Extras', optionType: 'ADDON', name: 'Raita', isRequired: false },
    ],
  },
  { ...menuItem, id: 'soup', name: 'Test Soup', dietaryType: 'EGG', isAvailable: false, availabilityReason: 'MANUALLY_DISABLED' },
];

const context: CustomerContextPayload = {
  user: null,
  dining: {
    restaurant: {
      id: 'test-restaurant',
      slug: 'test-restaurant',
      name: 'Test Restaurant',
      address: '1 Test Street',
      phone: '+910000000000',
      currency: 'INR',
      taxConfig: { taxRatePercent: 5, serviceChargePercent: 0 },
      paymentConfig: { allowCash: true, allowOnline: true },
      orderingPreferences: { allowGuestOrders: true, enableGames: true },
    },
    table: { id: 't1', tableNumber: 'T1', section: 'Main' },
    session: { id: 's1', openedAt: EARLIER, status: 'ACTIVE' },
  },
  openRequests: [],
};

const ticket = (id: number, status: KitchenProjectedTicket['status'], isOverdue = false): KitchenProjectedTicket => ({
  id: `order-${id}`,
  orderNumber: id,
  tableNumber: `T${id}`,
  tableSection: 'Main',
  status,
  specialInstructions: isOverdue ? 'No nuts' : null,
  createdAt: isOverdue ? '2026-01-01T09:40:00.000Z' : EARLIER,
  updatedAt: EARLIER,
  isOverdue,
  items: [
    { id: `item-${id}`, itemNameSnapshot: 'Test Biryani', quantity: 2, customizationSnapshot: [], specialInstructions: null },
  ],
});

const order = (id: number, status: string, paymentStatus: string) => ({
  id: `order-${id}`,
  tableId: 't1',
  tableSessionId: 's1',
  tableNumber: 'T1',
  orderNumber: id,
  status,
  totalAmountPaise: 26145,
  paymentStatus,
  preferredPaymentMethod: 'CASH',
  createdAt: EARLIER,
  items: [{ id: `item-${id}`, itemNameSnapshot: 'Test Biryani', quantity: 1 }],
});
const orders = [order(1, 'READY', 'PENDING'), order(2, 'SERVED', 'SUCCESS'), order(3, 'PREPARING', 'PENDING')];
const alert = (id: string, type: string, title: string) => ({
  id, type, title, priority: 'HIGH', status: 'OPEN', description: 'Table T1', relatedEntityId: null, createdAt: EARLIER,
});
const alerts = [
  alert('a1', 'CALL_WAITER', 'Table T1 needs a waiter'),
  alert('a2', 'PAYMENT_FAILED', 'Payment failed for order 1'),
  alert('a3', 'BILL_REQUEST', 'Table T1 wants the bill'),
];
const table = { tableNumber: 'T2', section: 'Patio', capacity: 4, isActive: true, activeSession: null };

/** Responses for the API calls the screens make. Any call missing here fails the test. */
export const api: Record<string, unknown> = {
  '/api/customer/context': context,
  '/api/customer/favourites': { authenticated: false, menuItemIds: [] },
  '/api/customer/menu': {
    restaurant: context.dining!.restaurant,
    table: context.dining!.table,
    canOrder: true,
    categories,
    items,
  },
  '/api/kitchen/orders': {
    tickets: [ticket(1, 'PLACED', true), ticket(2, 'ACCEPTED'), ticket(3, 'PREPARING'), ticket(4, 'READY')],
    stations: [{ id: 'grill', name: 'Grill', isActive: true }],
    overdueThresholdMinutes: 15,
    stockAlerts: [{ id: 'stock', title: 'Rice is low', description: '2 kg left', createdAt: EARLIER }],
    notificationEvents: [{ id: 'late', type: 'ORDER_DELAYED', title: 'Order 1 is overdue' }],
  },
  '/api/staff/floor': {
    tables: [
      {
        ...table,
        id: 't1',
        tableNumber: 'T1',
        section: 'Main',
        activeSession: {
          id: 's1', openedAt: EARLIER, participantCount: 2, orders, unpaidAmountPaise: 52290, readyCount: 1, activeCount: 2,
        },
        alerts,
      },
      { ...table, id: 't2', alerts: [] },
      { ...table, id: 't3', tableNumber: 'T3', isActive: false, alerts: [] },
    ],
    orders,
    alerts,
  },
  '/api/notifications': {
    notifications: [{ id: 'n1', title: 'New order', message: 'Order 1', link: null, isRead: false, createdAt: EARLIER }],
    unreadCount: 1,
  },
  '/api/tables': {
    tables: [
      {
        ...table,
        id: 't1',
        tableNumber: 'T1',
        qrToken: 'test-token-1',
        activeSession: {
          id: 's1', openedAt: EARLIER, participantCount: 2, orderCount: 3, openOrdersCount: 2, unpaidAmountPaise: 52290,
        },
      },
      { ...table, id: 't2', qrToken: 'test-token-2' },
      { ...table, id: 't3', tableNumber: 'T3', isActive: false, qrToken: 'test-token-3' },
    ],
  },
  '/api/admin/menu': { categories, items },
};
