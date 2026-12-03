import { memo } from 'react';
import { formatMoney } from '@kitty/shared/money/format';
import type { Currency } from '@kitty/shared/money/currency';
import { Button, Card, Input, Row, Txt } from '@/shared/ui/kit';
import type { Person, SplitMode } from '../model/form';

type Props = {
  index: number;
  name: string;
  person: Person;
  mode: SplitMode;
  currency: Currency;
  severalPayers: boolean;
  share: number | undefined;
  onChange: (index: number, change: Partial<Person>) => void;
};

export const PersonRow = memo(function PersonRow(props: Props) {
  const { person, index, name, onChange } = props;
  return (
    <Card>
      <Row>
        <Txt variant="heading">{name}</Txt>
        {props.share !== undefined ? (
          <Txt tone="muted">{`share ${formatMoney(props.share, props.currency)}`}</Txt>
        ) : null}
      </Row>
      <Row>
        <Button
          testID={`paid-${index}`}
          kind="secondary"
          label={`${name} paid`}
          selected={person.paid}
          onPress={() => onChange(index, { paid: !person.paid })}
        />
        <Button
          testID={`included-${index}`}
          kind="secondary"
          label={`${name} shares`}
          selected={person.included}
          onPress={() => onChange(index, { included: !person.included })}
        />
      </Row>
      {person.paid && props.severalPayers ? (
        <Input
          testID={`paid-amount-${index}`}
          label={`Paid by ${name}`}
          value={person.paidAmount}
          onChangeText={(paidAmount) => onChange(index, { paidAmount })}
          keyboardType="decimal-pad"
        />
      ) : null}
      {person.included && props.mode === 'shares' ? (
        <Input
          testID={`weight-${index}`}
          label={`${name}'s shares`}
          value={person.weight}
          onChangeText={(weight) => onChange(index, { weight })}
          keyboardType="number-pad"
        />
      ) : null}
      {person.included && props.mode === 'exact' ? (
        <Input
          testID={`exact-${index}`}
          label={`${name} owes`}
          value={person.exact}
          onChangeText={(exact) => onChange(index, { exact })}
          keyboardType="decimal-pad"
        />
      ) : null}
    </Card>
  );
});
