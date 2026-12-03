import { SignInPage } from '@/pages/sign-in';

export default function SignInRoute() {
  // The root layout moves on once someone is signed in.
  return <SignInPage onDone={() => undefined} />;
}
