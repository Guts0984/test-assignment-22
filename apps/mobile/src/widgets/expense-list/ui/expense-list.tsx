import { memo, useCallback } from 'react';
import { Pressable, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { formatMoney } from '@kitty/shared/money/format';
import { listExpenses, type ExpenseRow } from '@/entities/expense';
import { useLocalQuery } from '@/shared/model/services';
import { Card, Row, Txt } from '@/shared/ui/kit';

const Item = memo(function Item({
  item,
  onOpen,
}: {
  item: ExpenseRow;
  onOpen: (id: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onOpen(item.id)}
      testID={`expense-${item.title}`}
    >
      <Card>
        <Row>
          <Txt variant="heading">{item.title}</Txt>
          <Txt variant="heading">{formatMoney(item.amountMinor, item.currency)}</Txt>
        </Row>
        <Row>
          <Txt variant="small" tone="muted">{`${item.date} · ${item.category}`}</Txt>
          {item.ratePending ? (
            <Txt variant="small" tone="warning">
              Rate pending
            </Txt>
          ) : null}
          {item.pending ? (
            <Txt variant="small" tone="muted">
              Not sent yet
            </Txt>
          ) : null}
          {item.conflicted ? (
            <Txt variant="small" tone="danger">
              Conflict: choose a version
            </Txt>
          ) : null}
        </Row>
      </Card>
    </Pressable>
  );
});

const Gap = () => <View style={{ height: 8 }} />;
const keyOf = (item: ExpenseRow): string => item.id;

export function ExpenseList(props: { groupId: string; onOpen: (expenseId: string) => void }) {
  const { data = [], isPending } = useLocalQuery(['expenses', props.groupId], (db) =>
    listExpenses(db, props.groupId),
  );
  const { onOpen } = props;
  const render = useCallback(
    ({ item }: { item: ExpenseRow }) => <Item item={item} onOpen={onOpen} />,
    [onOpen],
  );
  return (
    <FlashList
      testID="expense-list"
      // A new expense sorts to the top and must be seen, so the list does not pin the old row.
      maintainVisibleContentPosition={{ disabled: true }}
      data={data}
      renderItem={render}
      keyExtractor={keyOf}
      ItemSeparatorComponent={Gap}
      ListEmptyComponent={isPending ? null : <Txt tone="muted">No expenses yet.</Txt>}
    />
  );
}
