import { useLocalSearchParams } from 'expo-router';
import { ExpensePage } from '@/pages/expense';

export default function ExpenseRoute() {
  const { groupId, expenseId } = useLocalSearchParams<{ groupId: string; expenseId: string }>();
  return <ExpensePage groupId={String(groupId)} expenseId={String(expenseId)} />;
}
