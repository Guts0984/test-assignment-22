import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { addExpense } from '@kitty/shared/sync/local/commands';
import { GroupPage } from '@/pages/group';
import { GroupsPage } from '@/pages/groups';
import { renderWith } from '@/shared/testing/world';
import { dinner, GROUP, signedInPhone } from './seed';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) }));

describe('offline start', () => {
  it('shows the stored groups and balances without a single request', async () => {
    const { services, deps, fakes } = await signedInPhone();
    await addExpense(deps, GROUP, dinner);
    await renderWith(services, <GroupsPage />);
    expect(await screen.findByText('Trip')).toBeTruthy();
    expect(screen.getByText('You are owed ₴50.00')).toBeTruthy();
    expect(fakes.requests).toEqual([]);
    expect(services.user.get()?.displayName).toBe('Anya');
  });

  it('settles up locally, once, even when tapped twice', async () => {
    const { services, deps } = await signedInPhone();
    await addExpense(deps, GROUP, dinner);
    await renderWith(services, <GroupPage groupId={GROUP} />);
    await fireEvent.press(await screen.findByTestId('tab-balances'));
    expect(await screen.findByText('Ben → Anya: ₴50.00')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('settle-up'));
    const confirm = screen.getByTestId('confirm-settle');
    await Promise.all([fireEvent.press(confirm), fireEvent.press(confirm)]);
    expect(await screen.findByText('Everyone is settled up.')).toBeTruthy();
    await waitFor(async () => {
      expect(await services.db.query('SELECT id FROM settlements')).toHaveLength(1);
    });
  });
});
