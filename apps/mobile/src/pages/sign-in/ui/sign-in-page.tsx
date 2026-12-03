import { SignInForm } from '@/features/session';
import { Screen, Txt } from '@/shared/ui/kit';

export function SignInPage({ onDone }: { onDone: () => void }) {
  return (
    <Screen>
      <Txt variant="title">Kitty</Txt>
      <SignInForm onDone={onDone} />
    </Screen>
  );
}
