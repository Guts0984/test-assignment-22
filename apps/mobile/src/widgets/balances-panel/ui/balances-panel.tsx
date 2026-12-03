import type { ReactNode } from 'react';
import { formatMoney } from '@kitty/shared/money/format';
import type { Currency } from '@kitty/shared/money/currency';
import { balanceText, readGroupBalances, type Suggestion } from '@/entities/balance';
import { listMembers, memberName } from '@/entities/group';
import { useLocalQuery } from '@/shared/model/services';
import { Card, Txt } from '@/shared/ui/kit';

type Props = {
  groupId: string;
  currency: Currency;
  /** Slots filled by the page with features, which a widget composes but does not own. */
  settle: (transfer: Suggestion) => ReactNode;
  memberAction?: (userId: string, name: string) => ReactNode;
};

export function BalancesPanel({ groupId, currency, settle, memberAction }: Props) {
  const members = useLocalQuery(['members', groupId], (db) => listMembers(db, groupId));
  const balances = useLocalQuery(['balances', groupId], (db) => readGroupBalances(db, groupId));
  const people = members.data ?? [];
  const net = new Map(balances.data?.net.map((b) => [b.userId, b.netMinor]));
  const money = (minor: number) => formatMoney(minor, currency);

  return (
    <>
      <Txt variant="heading">Balances</Txt>
      {people.map((member) => (
        <Card key={member.userId}>
          <Txt testID={`balance-${member.name}`}>
            {`${memberName(people, member.userId)} ${balanceText(net.get(member.userId) ?? 0, money)}`}
          </Txt>
          {member.active ? memberAction?.(member.userId, member.name) : null}
        </Card>
      ))}
      <Txt variant="heading">Who pays whom</Txt>
      {balances.data && balances.data.transfers.length === 0 ? (
        <Txt tone="muted">Everyone is settled up.</Txt>
      ) : null}
      {balances.data?.transfers.map((transfer) => (
        <Card key={`${transfer.from}-${transfer.to}`}>
          <Txt testID="transfer">
            {`${memberName(people, transfer.from)} → ${memberName(people, transfer.to)}: ${money(transfer.amountMinor)}`}
          </Txt>
          {settle(transfer)}
        </Card>
      ))}
    </>
  );
}
