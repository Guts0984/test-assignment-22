import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { formatMoney } from '@kitty/shared/money/format';
import { myBalanceText, readGroupBalances } from '@/entities/balance';
import { getGroup } from '@/entities/group';
import { InviteButton } from '@/features/invite';
import { RemoveMemberButton } from '@/features/remove-member';
import { SettleButton } from '@/features/settle-up';
import { BalancesPanel } from '@/widgets/balances-panel';
import { ExpenseList } from '@/widgets/expense-list';
import { HistoryFeed } from '@/widgets/history-feed';
import { Notices } from '@/widgets/notices';
import { useLocalQuery, useServices, useUser } from '@/shared/model/services';
import { perf } from '@/shared/perf';
import { Button, Row, Screen, Txt } from '@/shared/ui/kit';

const TABS = ['expenses', 'balances', 'history'] as const;

export function GroupPage({ groupId }: { groupId: string }) {
  const router = useRouter();
  const userId = useUser()?.userId ?? '';
  const [tab, setTab] = useState<(typeof TABS)[number]>('expenses');
  const { db } = useServices();
  const group = useLocalQuery(['group', groupId, userId], (db) => getGroup(db, userId, groupId));
  const myNet = group.data?.myNetMinor;
  useEffect(() => {
    // Perf builds: a saved expense is done when this balance and who-pays-whom are fresh.
    if (myNet === undefined || !perf.running('balances-update')) return;
    void readGroupBalances(db, groupId).then(() => perf.end('balances-update'));
  }, [db, groupId, myNet]);

  if (group.isPending) return <Screen>{null}</Screen>;
  if (!group.data) {
    return (
      <Screen>
        <Txt variant="title" testID="no-access">
          No access
        </Txt>
        <Txt tone="muted">This group is not on your phone. You may have been removed from it.</Txt>
        <Button label="Your groups" onPress={() => router.replace('/')} />
      </Screen>
    );
  }
  const { name, baseCurrency, ownerId, myNetMinor } = group.data;

  const header = (
    <>
      <Txt variant="title">{name}</Txt>
      <Txt testID="my-balance" tone={myNetMinor < 0 ? 'danger' : 'positive'}>
        {myBalanceText(myNetMinor, (m) => formatMoney(m, baseCurrency))}
      </Txt>
      <Notices groupId={groupId} />
      <Row>
        {TABS.map((value) => (
          <Button
            key={value}
            testID={`tab-${value}`}
            kind="secondary"
            label={value[0]?.toUpperCase() + value.slice(1)}
            selected={tab === value}
            onPress={() => setTab(value)}
          />
        ))}
      </Row>
    </>
  );

  // The list scrolls itself, so it is not nested in a scroll view.
  if (tab === 'expenses') {
    return (
      <Screen scroll={false}>
        {header}
        <Button
          testID="add-expense"
          label="Add expense"
          onPress={() => router.push(`/group/${groupId}/new`)}
        />
        <ExpenseList
          groupId={groupId}
          onOpen={(id) => router.push(`/group/${groupId}/expense/${id}`)}
        />
      </Screen>
    );
  }
  return (
    <Screen>
      {header}
      {tab === 'balances' ? (
        <>
          <BalancesPanel
            groupId={groupId}
            currency={baseCurrency}
            settle={(transfer) => (
              <SettleButton groupId={groupId} currency={baseCurrency} transfer={transfer} />
            )}
            memberAction={(memberId, memberName) =>
              ownerId === userId && memberId !== userId ? (
                <RemoveMemberButton groupId={groupId} userId={memberId} name={memberName} />
              ) : null
            }
          />
          <InviteButton groupId={groupId} />
        </>
      ) : (
        <HistoryFeed groupId={groupId} currency={baseCurrency} />
      )}
    </Screen>
  );
}
