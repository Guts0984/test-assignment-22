import { useLocalSearchParams } from 'expo-router';
import { ExpenseEditPage } from '@/pages/expense-edit';

export default function EditExpenseRoute() {
  const { groupId, expenseId } = useLocalSearchParams<{ groupId: string; expenseId: string }>();
  return <ExpenseEditPage groupId={String(groupId)} expenseId={String(expenseId)} />;
}
