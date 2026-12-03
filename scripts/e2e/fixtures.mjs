// Fresh people and a group per run, created through the public API.
import { randomBytes, randomUUID } from 'node:crypto';

const call = async (base, path, body, token) => {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      // The runner blocks its event loop while Maestro runs, so a pooled connection that
      // the server has closed meanwhile would be reused and fail.
      connection: 'close',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`fixtures: ${path} answered ${response.status} ${text}`);
  return text ? JSON.parse(text) : {};
};

const person = async (base, name, run) => {
  const email = `${name.toLowerCase()}-${run}@e2e.dev`;
  const password = `E2e-${randomBytes(8).toString('hex')}`;
  const body = { email, password, displayName: name, deviceId: randomUUID(), platform: 'android' };
  const reply = await call(base, '/auth/register', body);
  return { email, password, id: reply.user.id, token: reply.tokens.accessToken };
};

const push = (base, who, mutation) =>
  call(base, '/sync/push', { deviceId: randomUUID(), mutations: [mutation] }, who.token);

/** A group "Trip <run>" with the given people; the first one owns it. */
export const createWorld = async (base, names) => {
  const run = randomBytes(3).toString('hex');
  const people = [];
  for (const name of names) people.push(await person(base, name, run));
  const [owner, ...others] = people;
  const groupId = randomUUID();
  await call(
    base,
    '/groups',
    { id: groupId, name: `Trip ${run}`, baseCurrency: 'UAH' },
    owner.token,
  );
  const invite = await call(base, `/groups/${groupId}/invites`, undefined, owner.token);
  for (const guest of others) {
    await call(base, `/invites/${invite.code}/accept`, undefined, guest.token);
  }
  const addExpense = async (title, amountMinor) => {
    const expenseId = randomUUID();
    await push(base, owner, {
      id: randomUUID(),
      groupId,
      type: 'expense.create',
      expenseId,
      data: {
        title,
        category: 'food',
        date: new Date().toISOString().slice(0, 10),
        money: { amountMinor, currency: 'UAH' },
        payers: [{ userId: owner.id, amountMinor }],
        split: { mode: 'equal', participants: people.map((p) => ({ userId: p.id })) },
        receiptId: null,
        note: '',
      },
    });
    return expenseId;
  };
  return { run, groupId, inviteCode: invite.code, people, addExpense };
};
