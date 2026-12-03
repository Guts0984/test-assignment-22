import { useServices } from '@/shared/model/services';
import { Button } from '@/shared/ui/kit';
import { signOut } from '../model/session';

export function SignOutButton() {
  const services = useServices();
  return (
    <Button
      testID="sign-out"
      kind="secondary"
      label="Sign out"
      onPress={() => void signOut(services)}
    />
  );
}
