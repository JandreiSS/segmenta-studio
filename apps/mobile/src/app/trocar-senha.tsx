import { Redirect, router } from 'expo-router';
import { KeyRound } from 'lucide-react-native';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { AuthCard, AuthShell } from '@/components/layout/AuthShell';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Card';
import { TextField } from '@/components/ui/Field';
import { roleHome, useAppStore } from '@/state/appStore';
import { passwordProblem } from '@/utils/password';
import { useSubmitOnce } from '@/utils/submitGuard';

// Primeiro login com senha provisória (RF-04): a pessoa cria a própria senha antes de usar o sistema.
export default function ChangeTemporaryPasswordScreen() {
  const user = useAppStore((s) => s.currentUser);
  const changeMyPassword = useAppStore((s) => s.changeMyPassword);
  const logout = useAppStore((s) => s.logout);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  const { submit, pending } = useSubmitOnce(async () => {
    setError(null);
    const problem = passwordProblem(next);
    if (problem) return setError(problem);
    if (next !== confirm) return setError('A confirmação não é igual à senha nova.');
    const result = await changeMyPassword(current, next);
    if (!result.ok) return setError(result.error);
    router.replace(roleHome(result.role));
  });

  if (!user) return <Redirect href="/login" />;
  if (!user.mustChangePassword) return <Redirect href={roleHome(user.roles[0])} />;

  return (
    <AuthShell>
      <AuthCard title="Crie sua senha" subtitle={`Olá, ${user.name}. Troque a senha provisória antes de continuar.`}>
        {error ? (
          <Callout tone="danger" icon={KeyRound} title="Não foi possível trocar a senha">
            {error}
          </Callout>
        ) : null}
        <TextField label="Senha provisória" value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" />
        <TextField label="Senha nova" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" />
        <TextField label="Confirme a senha nova" value={confirm} onChangeText={setConfirm} secureTextEntry autoComplete="new-password" onSubmitEditing={submit} />
        <Text className="font-sans text-[13px] leading-[19.5px] text-ink-muted">
          Ao menos 10 caracteres, com letras e números. A senha provisória deixa de valer depois da troca.
        </Text>
        <View className="mt-2 gap-3">
          <Button label="Salvar senha e entrar" size="lg" className="w-full" onPress={submit} loading={pending} disabled={!current || !next || !confirm} />
          <Button
            label="Sair"
            variant="neutral"
            className="w-full"
            onPress={async () => {
              await logout();
              router.replace('/login');
            }}
          />
        </View>
      </AuthCard>
    </AuthShell>
  );
}
