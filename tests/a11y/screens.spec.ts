import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { api, NOW } from './data';
import { exceptions } from './exceptions';
import { screenFailures, SCREENS } from './policy';

const MOBILE = { width: 390, height: 844 };
let unmocked: string[];

test.beforeEach(async ({ page, baseURL }) => {
  unmocked = [];
  await page.clock.setFixedTime(NOW);
  // Nothing may leave the machine, and an unknown API call must fail instead of showing an error state.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin === baseURL && !url.pathname.startsWith('/api/')) return route.continue();
    if (url.origin === baseURL && url.pathname in api) return route.fulfill({ json: api[url.pathname] });
    unmocked.push(route.request().url());
    return route.abort();
  });
});

/** Signs in the way a staff PIN login does. backend.mjs knows one session per role. */
async function signIn(page: Page, role: 'OWNER' | 'WAITER' | 'KITCHEN') {
  const envelope = { data: { rawToken: role }, exp: Date.now() + 60 * 60 * 1000 };
  const body = Buffer.from(JSON.stringify(envelope)).toString('base64url');
  // Must match SESSION_SIGNING_SECRET in playwright.config.ts.
  const signature = createHmac('sha256', 'accessibility-test-signing-secret-only').update(body).digest('base64url');
  await page.context().addCookies([
    { name: 'restroos_pin_session', value: `${body}.${signature}`, domain: 'localhost', path: '/' },
  ]);
}

async function scan(page: Page) {
  // Half-finished fades would give wrong contrast results.
  await page.addStyleTag({ content: '*, *::before, *::after { animation: none !important; transition: none !important; }' });
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return violations;
}

async function check(page: Page, screen: (typeof SCREENS)[number]) {
  const violations = await scan(page);
  await test.info().attach(`${screen}.json`, {
    body: JSON.stringify(violations, null, 2),
    contentType: 'application/json',
  });
  expect(unmocked, 'Requests with no mock in data.ts').toEqual([]);
  // Soft, so that one run reports every state of the screen.
  expect.soft(screenFailures(screen, violations, exceptions).join('\n\n'), screen).toBe('');
}

test.describe('customer', () => {
  test.use({ viewport: MOBILE });

  test('menu, dish options and cart', async ({ page }) => {
    await page.goto('/customer/menu');
    await expect(page.getByText('Test Biryani')).toBeVisible();
    await check(page, 'customer-menu');

    await page.getByRole('button', { name: 'Customize' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(page, 'customer-dish-options');
    await page.getByRole('button', { name: 'Close dialog' }).click();

    await page.getByRole('button', { name: 'Add to cart' }).first().click();
    await page.getByRole('navigation', { name: 'Mobile dining navigation' }).getByRole('link', { name: 'Cart' }).click();
    await expect(page.getByRole('heading', { name: 'Bill summary' })).toBeVisible();
    await check(page, 'customer-cart');
  });
});

test.describe('kitchen', () => {
  test('board with tickets', async ({ page }) => {
    await signIn(page, 'KITCHEN');
    await page.goto('/kitchen');
    await expect(page.getByText('Test Biryani').first()).toBeVisible();
    await check(page, 'kitchen-board');
  });

  test('board with no orders', async ({ page }) => {
    await page.route('**/api/kitchen/orders*', (route) =>
      route.fulfill({ json: { tickets: [], stations: [], overdueThresholdMinutes: 15, stockAlerts: [] } })
    );
    await signIn(page, 'KITCHEN');
    await page.goto('/kitchen');
    await expect(page.getByText('Kitchen queue is clear')).toBeVisible();
    await check(page, 'kitchen-empty');
  });
});

test.describe('staff', () => {
  test('floor and table details', async ({ page }) => {
    await signIn(page, 'WAITER');
    await page.goto('/staff');
    await expect(page.getByRole('heading', { name: 'Table T1' })).toBeVisible();
    await check(page, 'staff-floor');

    await page.getByRole('button', { name: /Manage Table/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(page, 'staff-table-details');
  });
});

test.describe('admin', () => {
  test.beforeEach(({ page }) => signIn(page, 'OWNER'));

  test('tables and new table form', async ({ page }) => {
    await page.goto('/admin/tables');
    await expect(page.getByText('Table T1').first()).toBeVisible();
    await check(page, 'admin-tables');

    await page.getByRole('button', { name: 'Add table' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await check(page, 'admin-new-table');
  });

  test('menu', async ({ page }) => {
    await page.goto('/admin/menu');
    await expect(page.getByText('Test Biryani')).toBeVisible();
    await check(page, 'admin-menu');
  });
});

test('login', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByLabel(/email/i).first()).toBeVisible();
  await check(page, 'login');
});

test('the check itself catches a broken screen', async ({ page }) => {
  await page.goto('/login');
  await page.getByRole('heading').first().waitFor();
  await page.evaluate(() => {
    document.body.innerHTML = '<main><button></button><p style="color:#bbb;background:#fff">Faint text</p></main>';
  });
  const failures = screenFailures('broken', await scan(page), []).join('\n');
  expect(failures).toContain('button-name');
  expect(failures).toContain('color-contrast');
});
