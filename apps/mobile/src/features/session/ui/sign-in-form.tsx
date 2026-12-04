import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { env } from '@/shared/config/env';
import { useServices } from '@/shared/model/services';
import { Button, Input, Txt } from '@/shared/ui/kit';
import { errorText, signIn } from '../model/session';

type Values = { email: string; password: string; displayName: string };

export function SignInForm({ onDone }: { onDone: () => void }) {
  const services = useServices();
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState('');
  const { control, handleSubmit, formState } = useForm<Values>({
    defaultValues: { email: '', password: '', displayName: '' },
  });

  const submit = handleSubmit(async ({ email, password, displayName }) => {
    setFailure('');
    const result = await signIn(services, {
      email: email.trim(),
      password,
      ...(creating ? { displayName: displayName.trim() } : {}),
    });
    if (result.ok) onDone();
    else setFailure(errorText(result.error));
  });

  const field = (name: keyof Values, label: string, secure = false) => (
    <Controller
      control={control}
      name={name}
      render={({ field: { value, onChange } }) => (
        <Input
          testID={name}
          label={label}
          value={value}
          onChangeText={onChange}
          // e2e builds only: for a secure field iOS offers to save the password in a system sheet
          // outside the app, which covers the next screen and UI tests cannot reach (marking it a
          // one-time code did not stop it on iOS 26). Every other build masks the password.
          secureTextEntry={secure && env.appEnv !== 'e2e'}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={name === 'email' ? 'email-address' : 'default'}
        />
      )}
    />
  );

  return (
    <>
      {creating ? field('displayName', 'Your name') : null}
      {field('email', 'Email')}
      {field('password', 'Password', true)}
      {failure ? <Txt tone="danger">{failure}</Txt> : null}
      <Button
        testID="submit"
        label={creating ? 'Create account' : 'Sign in'}
        onPress={() => void submit()}
        disabled={formState.isSubmitting}
      />
      <Button
        kind="secondary"
        label={creating ? 'I already have an account' : 'Create a new account'}
        onPress={() => setCreating(!creating)}
      />
    </>
  );
}
