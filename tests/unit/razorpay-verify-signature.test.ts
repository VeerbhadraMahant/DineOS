import { createHmac, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireSupabaseDb: vi.fn(),
  createOrTouchAlert: vi.fn(async () => undefined),
  ensureReceiptForOrder: vi.fn(async () => undefined),
}));

vi.mock('@/lib/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/db')>()),
  requireSupabaseDb: mocks.requireSupabaseDb,
}));
vi.mock('@/services/alerts', () => ({ createOrTouchAlert: mocks.createOrTouchAlert }));
vi.mock('@/services/receipts', () => ({ ensureReceiptForOrder: mocks.ensureReceiptForOrder }));

import { processRazorpayWebhook, verifyAndCaptureRazorpayPayment } from '@/services/payments';
import { type Fixtures, one, orderStatus, type Payment, rows, rpc, seed, setupSchema } from '../sql/setup';

const KEY_SECRET = 'test_key_secret';
const WEBHOOK_SECRET = 'test_webhook_secret';

const pg = new PGlite({ extensions: { pgcrypto } });
let fx: Fixtures;

/** Runs the service's Supabase calls against the migrated schema. */
const client = {
  // The service passes every RPC argument in declaration order.
  rpc: vi.fn(async (fn: string, params: Record<string, unknown>) => ({
    data: await rpc(pg, fn, Object.values(params)),
    error: null,
  })),
  from: (table: string) => ({
    select: () => ({
      eq: (column: string, value: string) => ({
        maybeSingle: async () => {
          const found = await one(pg, `SELECT to_jsonb(t) AS row FROM ${table} t WHERE ${column} = $1`, [value]);
          return { data: found?.row ?? null, error: null };
        },
      }),
    }),
    update: (values: Record<string, unknown>) => ({
      eq: async (column: string, value: string) => {
        const sets = Object.keys(values).map((key, i) => `${key} = $${i + 2}`).join(', ');
        await rows(pg, `UPDATE ${table} SET ${sets} WHERE ${column} = $1`, [value, ...Object.values(values)]);
        return { error: null };
      },
    }),
  }),
};

const sign = (body: string, secret: string) => createHmac('sha256', secret).update(body).digest('hex');
const validSignature = (p: Payment) => sign(`${p.rzpOrderId}|${p.rzpPaymentId}`, KEY_SECRET);
const FORGED = 'f'.repeat(64);

const verify = (p: Payment, razorpaySignature: string) =>
  verifyAndCaptureRazorpayPayment(
    { razorpayOrderId: p.rzpOrderId, razorpayPaymentId: p.rzpPaymentId, razorpaySignature },
    { staffRestaurantId: fx.restaurantId }
  );

const paymentRows = async (p: Payment) =>
  (await rows(pg, 'SELECT to_jsonb(p) AS row FROM payments p WHERE order_id = $1', [p.orderId])).map(
    (r) => r.row
  );

function webhook(p: Payment, event: string, eventId: string = randomUUID()) {
  const body = JSON.stringify({
    event,
    payload: { payment: { entity: { id: p.rzpPaymentId, order_id: p.rzpOrderId } } },
  });
  return processRazorpayWebhook(body, sign(body, WEBHOOK_SECRET), eventId);
}

beforeAll(async () => {
  vi.stubEnv('NEXT_PUBLIC_RAZORPAY_KEY_ID', 'rzp_test_key');
  vi.stubEnv('RAZORPAY_KEY_SECRET', KEY_SECRET);
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET', WEBHOOK_SECRET);
  await setupSchema(pg);
  fx = await seed(pg);
}, 60_000);

beforeEach(() => {
  mocks.requireSupabaseDb.mockReturnValue(client);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await pg.close();
});

describe('customer signature verification', () => {
  it.each([
    ['a forged signature', FORGED],
    ['a malformed signature', 'not-a-real-signature'],
    ["another payment's signature", sign('order_other|pay_other', KEY_SECRET)],
  ])('rejects %s without touching the payment', async (_name, signature) => {
    const p = await fx.payment({ status: 'PENDING' });
    const before = await paymentRows(p);

    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(verify(p, signature)).rejects.toMatchObject({
        statusCode: 400,
        message: 'Payment signature verification failed.',
      });
    }

    // Still one row, with every column unchanged, including updated_at.
    expect(await paymentRows(p)).toEqual(before);
    expect(client.rpc).not.toHaveBeenCalled();
    expect(mocks.createOrTouchAlert).not.toHaveBeenCalled();
  });

  it('leaves an already captured payment alone', async () => {
    const p = await fx.payment();
    const before = await paymentRows(p);
    await expect(verify(p, FORGED)).rejects.toMatchObject({ statusCode: 400 });
    expect(await paymentRows(p)).toEqual(before);
  });

  it('captures once with a valid signature after a rejected attempt', async () => {
    const p = await fx.payment({ status: 'PENDING' });
    await expect(verify(p, FORGED)).rejects.toMatchObject({ statusCode: 400 });

    expect(await verify(p, validSignature(p))).toMatchObject({
      alreadyProcessed: false,
      payment: { id: p.id, status: 'SUCCESS', razorpayPaymentId: p.rzpPaymentId, failureReason: null },
    });
    expect(await verify(p, validSignature(p))).toMatchObject({ alreadyProcessed: true });

    expect(await paymentRows(p)).toHaveLength(1);
    expect(await orderStatus(pg, p.orderId)).toBe('SUCCESS');
    expect(mocks.createOrTouchAlert).not.toHaveBeenCalled();
  });

  it('still reconciles a delayed captured webhook after a rejected attempt', async () => {
    const p = await fx.payment({ status: 'PENDING' });
    await expect(verify(p, FORGED)).rejects.toMatchObject({ statusCode: 400 });

    const eventId = randomUUID();
    expect(await webhook(p, 'payment.captured', eventId)).toMatchObject({
      duplicate: false,
      orderId: p.orderId,
      failedAlert: null,
    });
    expect(await webhook(p, 'payment.captured', eventId)).toMatchObject({ duplicate: true });

    const after = await paymentRows(p);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ status: 'SUCCESS', failure_reason: null });
    expect(mocks.createOrTouchAlert).not.toHaveBeenCalled();
  });

  it('still lets a signed provider failure event fail the payment', async () => {
    const p = await fx.payment({ status: 'PENDING' });
    await webhook(p, 'payment.failed');
    expect((await paymentRows(p))[0].status).toBe('FAILED');
    expect(mocks.createOrTouchAlert).toHaveBeenCalledTimes(1);
  });
});
