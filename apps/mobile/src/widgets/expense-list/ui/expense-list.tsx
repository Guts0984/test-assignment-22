import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { Pressable, View } from 'react-native';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { formatMoney } from '@kitty/shared/money/format';
import { listExpenses, type ExpenseRow } from '@/entities/expense';
import { useLocalQuery } from '@/shared/model/services';
import { perf } from '@/shared/perf';
import { Card, Row, Txt } from '@/shared/ui/kit';

const Item = memo(function Item({
  item,
  index,
  onOpen,
}: {
  item: ExpenseRow;
  index: number;
  onOpen: (id: string) => void;
}) {
  // Perf builds: which rows are drawn, to find blank ones while scrolling.
  useLayoutEffect(() => perf.rowShown(index), [index]);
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
    listExpenses(db.background, props.groupId),
  );
  const { onOpen } = props;
  const list = useRef<FlashListRef<ExpenseRow>>(null);
  const render = useCallback(
    ({ item, index }: { item: ExpenseRow; index: number }) => (
      <Item item={item} index={index} onOpen={onOpen} />
    ),
    [onOpen],
  );
  useEffect(() => {
    // The first screen is on the display one frame after this commit.
    if (!isPending) requestAnimationFrame(() => perf.end('group-open'));
  }, [isPending]);
  const total = data.length;
  const scrolled = useCallback(() => {
    const visible = list.current?.computeVisibleIndices();
    if (visible) perf.listScrolled(visible, total);
  }, [total]);
  return (
    <FlashList
      ref={list}
      testID="expense-list"
      onScroll={perf.enabled ? scrolled : undefined}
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
