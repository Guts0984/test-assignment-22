// Revocation, refused edits, conflicts and receipt uploads, driven by server answers.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { applySnapshot } from '@kitty/shared/sync/local/apply';
import { editExpense } from '@kitty/shared/sync/local/commands';
import { syncOnce } from '@kitty/shared/sync/local/engine';
import { processUploads, queueReceipt } from '@/features/attach-receipt';
import { ExpensePage } from '@/pages/expense';
import { GroupPage } from '@/pages/group';
import { apiTransport } from '@/shared/sync/controller';
import { renderWith, type Server } from '@/shared/testing/world';
import { BEN, dinner, GROUP, ME, signedInPhone } from './seed';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));

const empty = { groups: [], expenses: [], settlements: [], history: [] };
type Pushed = { mutations: { id: string }[] };

const answering =
  (result: Record<string, unknown>, revoked: string[] = []): Server =>
  ({ path, body }) => {
    if (path === '/sync/push') {
      const results = (body as Pushed).mutations.map((m) => ({
        id: m.id,
        replayed: false,
        ...result,
      }));
      return { status: 200, body: { results, snapshot: empty } };
    }
    if (path === '/sync/pull') {
      return { status: 200, body: { ...empty, revokedGroupIds: revoked, cursors: {} } };
    }
    return { status: 200, body: { tokens: { accessToken: 'a', refreshToken: 'r' } } };
  };

const SYNCED = '66666666-6666-4666-8666-666666666666';

const phoneWithExpense = async () => {
  const world = await signedInPhone();
  const id = SYNCED;
  // An expense the server already knows, as a pull would deliver it.
  await world.services.db.transaction((tx) =>
    applySnapshot(tx, {
      ...empty,
      expenses: [
        {
          id,
          groupId: GROUP,
          data: dinner,
          createdBy: ME,
          createdAt: '2026-03-10T10:00:00.000Z',
          version: 2,
          fieldVersions: { title: 2 },
          fx: { status: 'not_needed', rateE9: null, rateDate: null, baseAmountMinor: 10_000 },
          deletedAt: null,
        },
      ],
    }),
  );
  const sync = () =>
    syncOnce({
      ...world.deps,
      transport: apiTransport,
      deviceId: '44444444-4444-4444-8444-444444444444',
      batchSize: 200,
    });
  return { ...world, id, sync };
};

describe('removal from a group', () => {
  it('purges its data and shows no access', async () => {
    const { services, fakes, sync } = await phoneWithExpense();
    fakes.state.server = answering({ status: 'applied' }, [GROUP]);
    expect((await sync()).ok).toBe(true);
    for (const table of ['groups', 'members', 'expenses', 'balances', 'ledger', 'history']) {
      expect(await services.db.query(`SELECT * FROM ${table}`)).toEqual([]);
    }
    await renderWith(services, <GroupPage groupId={GROUP} />);
    expect(await screen.findByTestId('no-access')).toBeTruthy();
  });
});

describe('what the server refused', () => {
  it('tells the editor that the expense was deleted', async () => {
    const { services, deps, fakes, id, sync } = await phoneWithExpense();
    fakes.state.server = answering({ status: 'applied' });
    await sync();
    await editExpense(deps, id, { ...dinner, title: 'Supper' });
    fakes.state.server = answering({ status: 'rejected', code: 'EXPENSE_DELETED' });
    await sync();
    await renderWith(services, <GroupPage groupId={GROUP} />);
    expect(await screen.findByText(/was not applied: the expense was deleted/)).toBeTruthy();
  });

  it.each(['keep-mine', 'keep-theirs'])('shows both versions and obeys %s', async (choice) => {
    const { services, deps, fakes, id, sync } = await phoneWithExpense();
    await editExpense(deps, id, { ...dinner, title: 'My title' });
    fakes.state.server = answering({
      status: 'conflict',
      conflicts: [{ field: 'title', mine: 'My title', theirs: 'Their title', version: 3 }],
    });
    await sync();
    await renderWith(services, <ExpensePage groupId={GROUP} expenseId={id} />);
    expect(await screen.findByText('Current: Their title')).toBeTruthy();
    expect(screen.getByText('Yours: My title')).toBeTruthy();
    // Offline from here, so what the choice queued stays visible.
    fakes.state.server = () => 'offline';
    await fireEvent.press(screen.getByTestId(choice));
    await waitFor(() => expect(screen.queryByTestId('conflict')).toBeNull());
    services.sync.stop();
    await new Promise((resolve) => setImmediate(resolve));
    const queued = await services.db.query('SELECT mutation_json FROM outbox');
    if (choice === 'keep-theirs') expect(queued).toEqual([]);
    else {
      expect(JSON.parse(String(queued[0]?.mutation_json))).toMatchObject({
        type: 'expense.update',
        changes: { title: 'My title' },
        base: { title: 3 },
      });
    }
    expect(await services.db.query('SELECT * FROM conflicts')).toEqual([]);
  });
});

describe('links to expenses this phone lacks', () => {
  it.each([
    [{ status: 403, body: {} }, 'Not on this phone yet. Connect to load it.', true],
    [
      {
        status: 403,
        body: { error: { code: 'GROUP_ACCESS_REVOKED', message: 'm', requestId: 'r' } },
      },
      'No access',
      false,
    ],
  ])('says what is going on', async (answer, text, offline) => {
    const { services, fakes } = await signedInPhone();
    await services.session.adopt({ accessToken: 'a', refreshToken: 'r' });
    fakes.state.server = () => (offline ? 'offline' : answer);
    await renderWith(services, <ExpensePage groupId={GROUP} expenseId={BEN} />);
    expect(await screen.findByText(text)).toBeTruthy();
  });
});

describe('receipt uploads', () => {
  it('continues from what is stored, attaches once and deletes the photo', async () => {
    const { services, fakes, id } = await phoneWithExpense();
    await services.session.adopt({ accessToken: 'a', refreshToken: 'r' });
    await queueReceipt(services, { receiptId: ME, groupId: GROUP, expenseId: id, uri: 'tmp.jpg' });
    // Offline: nothing happens and nothing is lost.
    expect(await processUploads(services)).toBe(1);
    fakes.state.server = ({ path }) =>
      path.endsWith('/receipts')
        ? { status: 200, body: { url: 'http://files', fields: { key: 'k' } } }
        : { status: 204 };
    await processUploads(services);
    expect(fakes.uploads.get(ME)).toBe('pending');
    // The signed link expired: sign and send again.
    fakes.uploads.set(ME, 'failed');
    await processUploads(services);
    await processUploads(services);
    fakes.uploads.set(ME, 'succeeded');
    // Attached locally, but the server has not accepted it yet: the photo stays.
    expect(await processUploads(services)).toBe(1);
    expect(fakes.files.size).toBe(1);
    const mutations = (await services.db.query('SELECT mutation_json FROM outbox')).map(
      (r) => JSON.parse(String(r.mutation_json)) as { type: string; changes?: unknown },
    );
    expect(mutations.filter((m) => m.type === 'expense.update')).toMatchObject([
      { changes: { receiptId: ME } },
    ]);
    // The server acknowledged the change.
    await services.db.run('DELETE FROM outbox');
    expect(await processUploads(services)).toBe(0);
    expect(fakes.files.size).toBe(0);
  });

  it('uploads again when the server swept the photo before the attachment arrived', async () => {
    const { services, fakes, id } = await phoneWithExpense();
    await services.session.adopt({ accessToken: 'a', refreshToken: 'r' });
    await queueReceipt(services, { receiptId: ME, groupId: GROUP, expenseId: id, uri: 'tmp.jpg' });
    let swept = false;
    fakes.state.server = ({ path }) => {
      if (path.endsWith('/receipts')) return { status: 200, body: { url: 'u', fields: {} } };
      if (swept && path.endsWith('/uploaded')) {
        return {
          status: 404,
          body: { error: { code: 'RECEIPT_NOT_FOUND', message: 'gone', requestId: 'r' } },
        };
      }
      return { status: 204 };
    };
    await processUploads(services);
    fakes.uploads.set(ME, 'succeeded');
    await processUploads(services);
    // The server refused the attachment and the pull restored the old expense.
    swept = true;
    await services.db.run('DELETE FROM outbox');
    await services.db.run('UPDATE expenses SET data_json = ? WHERE id = ?', [
      JSON.stringify(dinner),
      id,
    ]);
    expect(await processUploads(services)).toBe(1);
    expect(fakes.files.size).toBe(1);
    const [row] = await services.db.query('SELECT state FROM uploads');
    expect(row?.state).toBe('queued');
  });
});
