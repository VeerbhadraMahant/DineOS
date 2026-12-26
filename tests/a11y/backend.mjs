// Stands in for Supabase. It only answers the queries that turn a staff PIN cookie into a
// signed-in user, so the real layouts render. Screen data is mocked in the browser instead.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const restaurant = { id: 'test-restaurant', slug: 'test-restaurant', name: 'Test Restaurant', is_active: true };
const roles = ['OWNER', 'WAITER', 'KITCHEN'];
const tables = {
  staff_pin_sessions: roles.map((role) => ({
    id: role,
    member_id: role,
    restaurant_id: restaurant.id,
    token_hash: createHash('sha256').update(role).digest('hex'),
  })),
  restaurant_members: roles.map((role) => ({
    id: role,
    restaurant_id: restaurant.id,
    user_id: 'test-user',
    role,
    status: 'ACTIVE',
    permissions: [],
  })),
  restaurants: [restaurant],
  profiles: [{ id: 'test-user', full_name: 'Test Staff', email: 'staff@example.test' }],
};

createServer((request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (url.pathname === '/health') return response.end('ok');
  const table = tables[url.pathname.replace('/rest/v1/', '')];
  if (request.method !== 'GET' || !table) {
    console.error(`Unexpected backend request: ${request.method} ${request.url}`);
    response.statusCode = 404;
    return response.end('{"message":"Not mocked in tests/a11y/backend.mjs"}');
  }
  const found = table.filter((row) =>
    [...url.searchParams].every(
      ([column, filter]) => !(column in row) || !filter.startsWith('eq.') || String(row[column]) === filter.slice(3)
    )
  );
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(request.headers.accept?.includes('vnd.pgrst.object') ? found[0] : found));
}).listen(Number(process.env.PORT), '127.0.0.1');
