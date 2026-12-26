import { describe, expect, it } from 'vitest';
import { DomainError, parseRpcDomainError } from '@/lib/errors';
import {
  mapGame,
  mapInventory,
  mapOrder,
  mapOrderItem,
  mapPayment,
  mapReceipt,
  mapRestaurant,
  mapTable,
} from '@/lib/supabase/mappers';

describe('Supabase RPC Domain Error Parser', () => {
  it('parses structured RESTRO_ERR messages into typed DomainError with HTTP code', () => {
    const err = parseRpcDomainError('RESTRO_ERR:409:That restaurant URL slug is already taken.');
    expect(err).toBeInstanceOf(DomainError);
    expect(err?.statusCode).toBe(409);
    expect(err?.message).toBe('That restaurant URL slug is already taken.');

    const forbidden = parseRpcDomainError('RESTRO_ERR:403:Cannot modify another table session.');
    expect(forbidden?.statusCode).toBe(403);
    expect(forbidden?.message).toBe('Cannot modify another table session.');
  });

  it('ignores non-domain raw SQL or PostgREST errors so internals are never leaked', () => {
    expect(parseRpcDomainError('duplicate key value violates unique constraint "uq_orders"')).toBeNull();
    expect(parseRpcDomainError(null)).toBeNull();
    expect(parseRpcDomainError('')).toBeNull();
  });
});

describe('Supabase Snake-Case to Camel-Case Mappers', () => {
  it('maps restaurant rows while preserving nested JSONB camelCase configuration', () => {
    const mapped = mapRestaurant({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'spice-bistro',
      name: 'Spice Bistro',
      logo_url: null,
      cover_image_url: null,
      address: '42 MG Road',
      phone: '+91 98765 43210',
      email: 'hello@spicebistro.in',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      restaurant_type: 'DINE_IN',
      opening_hours: {
        mon: '09:00-23:00',
        tue: '09:00-23:00',
        wed: '09:00-23:00',
        thu: '09:00-23:00',
        fri: '09:00-23:00',
        sat: '09:00-23:00',
        sun: '09:00-23:00',
      },
      tax_config: { taxRatePercent: 5, serviceChargePercent: 0, gstin: '29ABCDE1234F1Z5' },
      payment_config: { allowCash: true, allowOnline: true, upiId: 'spice@upi' },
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
        staffInvited: false,
        paymentsConfigured: true,
        inventoryConfigured: true,
      },
      order_sequence: 105,
      is_active: true,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });

    expect(mapped.orderSequence).toBe(105);
    expect(mapped.isActive).toBe(true);
    expect(mapped.taxConfig.taxRatePercent).toBe(5);
    expect(mapped.taxConfig.gstin).toBe('29ABCDE1234F1Z5');
    expect(mapped.paymentConfig.allowOnline).toBe(true);
  });

  it('maps order, order item, payment, receipt, table, inventory, and game rows cleanly', () => {
    const order = mapOrder({
      id: 'ord-1',
      restaurant_id: 'rest-1',
      table_id: 'tbl-1',
      table_session_id: 'sess-1',
      customer_id: null,
      guest_session_id: 'guest-1',
      order_number: 101,
      status: 'PLACED',
      subtotal_paise: 24900,
      tax_amount_paise: 1245,
      service_charge_paise: 0,
      discount_amount_paise: 0,
      total_amount_paise: 26145,
      payment_status: 'PENDING',
      preferred_payment_method: 'UPI',
      special_instructions: 'Less spicy',
      inventory_deducted_at: null,
      inventory_restored_at: null,
      created_at: '2026-01-01T10:00:00.000Z',
      updated_at: '2026-01-01T10:00:00.000Z',
    });
    expect(order.orderNumber).toBe(101);
    expect(order.totalAmountPaise).toBe(26145);
    expect(order.preferredPaymentMethod).toBe('UPI');

    const item = mapOrderItem({
      id: 'oi-1',
      restaurant_id: 'rest-1',
      order_id: 'ord-1',
      menu_item_id: 'mi-1',
      item_name_snapshot: 'Paneer Tikka',
      quantity: 2,
      unit_price_snapshot_paise: 24900,
      customization_snapshot: [
        {
          customizationId: 'c-1',
          groupName: 'Portion',
          optionType: 'VARIANT',
          name: 'Regular',
          priceDeltaPaise: 0,
        },
      ],
      special_instructions: null,
      total_price_paise: 49800,
      created_at: '2026-01-01T10:00:00.000Z',
    });
    expect(item.itemNameSnapshot).toBe('Paneer Tikka');
    expect(item.customizationSnapshot[0]?.groupName).toBe('Portion');

    const payment = mapPayment({
      id: 'pay-1',
      restaurant_id: 'rest-1',
      order_id: 'ord-1',
      split_participant_id: null,
      amount_paise: 26145,
      method: 'UPI',
      status: 'SUCCESS',
      idempotency_key: 'rzp_ord:order_123',
      razorpay_order_id: 'order_123',
      razorpay_payment_id: 'pay_123',
      razorpay_signature: 'sig_123',
      confirmed_by: null,
      confirmed_at: '2026-01-01T10:05:00.000Z',
      failure_reason: null,
      refunded_amount_paise: 0,
      created_at: '2026-01-01T10:00:00.000Z',
      updated_at: '2026-01-01T10:05:00.000Z',
    });
    expect(payment.razorpayOrderId).toBe('order_123');
    expect(payment.amountPaise).toBe(26145);

    const receipt = mapReceipt({
      id: 'rcp-1',
      restaurant_id: 'rest-1',
      order_id: 'ord-1',
      customer_id: null,
      receipt_number: 'RCP-101-ABCD',
      document_type: 'PAYMENT_RECEIPT',
      snapshot_data: {
        restaurant: { name: 'Spice Bistro', address: 'MG Road', phone: '99999', currency: 'INR' },
        order: { id: 'ord-1', orderNumber: 101, tableNumber: 'A-1', createdAt: '2026-01-01T10:00:00.000Z' },
        items: [{ name: 'Paneer Tikka', quantity: 1, unitPricePaise: 24900, totalPricePaise: 24900 }],
        financials: {
          subtotalPaise: 24900,
          taxPaise: 1245,
          taxRatePercent: 5,
          serviceChargePaise: 0,
          serviceChargePercent: 0,
          discountPaise: 0,
          totalPaise: 26145,
          paidPaise: 26145,
          paymentMethod: 'UPI',
          paymentStatus: 'SUCCESS',
        },
      },
      storage_path: 'rest-1/RCP-101-ABCD.pdf',
      generated_at: '2026-01-01T10:05:00.000Z',
    });
    expect(receipt.receiptNumber).toBe('RCP-101-ABCD');
    expect(receipt.snapshotData.financials.totalPaise).toBe(26145);

    const table = mapTable({
      id: 'tbl-1',
      restaurant_id: 'rest-1',
      table_number: 'A-1',
      section: 'Main',
      capacity: 4,
      qr_token: 'tok-123',
      is_active: true,
      assigned_waiter_id: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    });
    expect(table.tableNumber).toBe('A-1');
    expect(table.qrToken).toBe('tok-123');

    const inv = mapInventory({
      id: 'inv-1',
      restaurant_id: 'rest-1',
      ingredient_id: 'ing-1',
      current_quantity: 12.5,
      low_stock_threshold: 5,
      updated_at: '2026-01-01T00:00:00.000Z',
    });
    expect(inv.currentQuantity).toBe('12.5');
    expect(inv.lowStockThreshold).toBe('5');

    const game = mapGame({
      id: 'gm-1',
      restaurant_id: 'rest-1',
      game_type: 'TIC_TAC_TOE',
      mode: 'SAME_TABLE',
      status: 'ACTIVE',
      host_table_id: 'tbl-1',
      host_session_id: 'sess-1',
      invited_table_id: 'tbl-1',
      invited_session_id: 'sess-1',
      state: { board: Array(9).fill(null) },
      state_version: 0,
      current_turn_player_id: 'gp-1',
      winner_player_id: null,
      expires_at: '2026-01-01T12:00:00.000Z',
      created_at: '2026-01-01T11:50:00.000Z',
      updated_at: '2026-01-01T11:50:00.000Z',
    });
    expect(game.gameType).toBe('TIC_TAC_TOE');
    expect(game.currentTurnPlayerId).toBe('gp-1');
  });
});
