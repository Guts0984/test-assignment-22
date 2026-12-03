import { uuidv5 } from '../ids';

const NAMESPACE = '6f0f3a52-8d55-4c8e-9a1e-5b6f0b2d7c11';

/**
 * Two phones (or a double tap) settling the same suggested transfer from the same history
 * produce the same id, so the server records one payment.
 */
export const suggestedSettlementId = (input: {
  readonly groupId: string;
  readonly from: string;
  readonly to: string;
  readonly amountMinor: number;
  /** Settlements from -> to already known to the phone, deleted ones included. */
  readonly priorCount: number;
}): string =>
  uuidv5(
    NAMESPACE,
    [input.groupId, input.from, input.to, input.amountMinor, input.priorCount].join('|'),
  );
