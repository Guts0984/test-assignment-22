import { useLocalSearchParams } from 'expo-router';
import { ExpenseEditPage } from '@/pages/expense-edit';

export default function NewExpenseRoute() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  return <ExpenseEditPage groupId={String(groupId)} />;
}
