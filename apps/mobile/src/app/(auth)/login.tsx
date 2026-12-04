import { router } from 'expo-router';
import { Eye, EyeOff, HardDrive, ShieldAlert } from 'lucide-react-native';
import { type ComponentRef, useRef, useState } from 'react';
import { Platform, Pressable, Text, TextInput, View } from 'react-native';

import { AuthCard, AuthShell } from '@/components/layout/AuthShell';
import { Button } from '@/components/ui/Button';
import { DownloadDesktopButton } from '@/features/desktop/DownloadDesktop';
import { Callout } from '@/components/ui/Card';
import { TextField } from '@/components/ui/Field';
import { roleHome, useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';

export default function LoginScreen() {
  const login = useAppStore((s) => s.login);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const passwordRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [startingLocal, setStartingLocal] = useState(false);

  // Uso sem login (web e desktop): as imagens e as anotações ficam só neste computador.
  const useLocally = async () => {
    setStartingLocal(true);
    await useAppStore.getState().enterLocalMode();
    setStartingLocal(false);
    router.replace('/local');
  };

  const submit = async () => {
    setError(null);
    if (!email || !password) {
      setError('E-mail ou senha inválidos');
      return;
    }
    setLoading(true);
    const result = await login(email, password);
    setLoading(false);
    if (!result.ok) setError(result.error);
    else if (!result.twoFactorRequired && result.role) router.replace(roleHome(result.role));
    else router.push('/verificacao');
  };

  return (
    <AuthShell>
      <AuthCard title="Entrar" subtitle="Use o e-mail da sua conta.">
        {error ? (
          <Callout tone="danger" icon={ShieldAlert} title="Falha na validação de acesso">
            {`${error}. Tentativas consecutivas bloqueiam o acesso por 15 minutos.`}
          </Callout>
        ) : null}

        <TextField
          label="E-mail"
          value={email}
          onChangeText={setEmail}
          placeholder="nome@instituto.org.br"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          returnKeyType="next"
          onSubmitEditing={() => passwordRef.current?.focus()}
        />

        <TextField
          ref={passwordRef}
          label="Senha"
          hint={
            // tabIndex -1: o Tab vai do e-mail direto para a senha; o link continua clicável.
            <Pressable onPress={() => router.push('/esqueci-senha')} accessibilityRole="link" hitSlop={8} tabIndex={-1}>
              <Text className="font-sans-semibold text-[13px] text-primary">Esqueci a senha</Text>
            </Pressable>
          }
          value={password}
          onChangeText={setPassword}
          placeholder="••••••••••"
          secureTextEntry={!showPassword}
          autoComplete="password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={submit}
          right={
            <Pressable
              onPress={() => setShowPassword((v) => !v)}
              accessibilityLabel="Alternar visibilidade da senha"
              className="h-10 w-10 items-center justify-center"
            >
              {showPassword ? <EyeOff size={16} color={colors.inkSubtle} /> : <Eye size={16} color={colors.inkSubtle} />}
            </Pressable>
          }
        />

        <View className="mt-2 gap-3.5">
          <Button label="Continuar" size="lg" className="w-full" onPress={submit} loading={loading} />
          <Pressable onPress={() => router.push('/cadastro')} accessibilityRole="link" hitSlop={8} className="items-center">
            <Text className="font-sans text-[13px] text-ink-muted">
              Não tem conta? <Text className="font-sans-semibold text-primary">Criar conta</Text>
            </Text>
          </Pressable>
        </View>

        {Platform.OS === 'web' ? (
          <View className="mt-2 gap-2.5 border-t border-line-soft pt-5">
            <Button
              label="Usar sem login"
              icon={HardDrive}
              variant="outline"
              size="lg"
              className="w-full"
              onPress={useLocally}
              loading={startingLocal}
            />
            <Text className="text-center font-sans text-[12px] leading-[17px] text-ink-muted">
              Para anotar as suas próprias imagens. Elas e as anotações ficam só neste computador; nada é enviado à internet.
              Projetos de anotação cega usam a conta.
            </Text>
            <DownloadDesktopButton />
          </View>
        ) : null}

      </AuthCard>
    </AuthShell>
  );
}
