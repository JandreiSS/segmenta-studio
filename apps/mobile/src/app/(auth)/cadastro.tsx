import { router } from 'expo-router';
import { Eye, EyeOff, ShieldAlert } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { AuthCard, AuthShell } from '@/components/layout/AuthShell';
import { Button } from '@/components/ui/Button';
import { Callout } from '@/components/ui/Card';
import { Checkbox, TextField } from '@/components/ui/Field';
import { signUp } from '@/data/repo';
import { roleHome, useAppStore } from '@/state/appStore';
import { colors } from '@/theme/colors';
import { passwordProblem } from '@/utils/password';

/**
 * Cadastro aberto: a pessoa cria a própria conta para montar projetos com as imagens no
 * Google Drive dela e convidar avaliadores e validadores pelo e-mail.
 */
export default function SignUpScreen() {
  const login = useAppStore((s) => s.login);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [institution, setInstitution] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError(null);
    const problem =
      name.trim().length < 2
        ? 'Informe o seu nome.'
        : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
          ? 'Informe um e-mail válido.'
          : (passwordProblem(password) ?? (password !== confirm ? 'As senhas não conferem.' : null)) ??
            (!accept ? 'Para criar a conta, aceite os termos de uso e privacidade.' : null);
    if (problem) {
      setError(problem);
      return;
    }
    setLoading(true);
    try {
      await signUp({ name: name.trim(), email: email.trim(), institution: institution.trim() || undefined, password, accept_terms: true });
      const result = await login(email.trim(), password);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (!result.twoFactorRequired && result.role) router.replace(roleHome(result.role));
      else router.replace('/verificacao');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível criar a conta.');
    } finally {
      setLoading(false);
    }
  };

  const eye = (
    <Pressable onPress={() => setShow((v) => !v)} accessibilityLabel="Alternar visibilidade da senha" className="h-10 w-10 items-center justify-center">
      {show ? <EyeOff size={16} color={colors.inkSubtle} /> : <Eye size={16} color={colors.inkSubtle} />}
    </Pressable>
  );

  return (
    <AuthShell>
      <AuthCard title="Criar conta" subtitle="Monte projetos com as imagens no seu Google Drive e convide a equipe.">
        {error ? (
          <Callout tone="danger" icon={ShieldAlert} title="Não deu para criar a conta">
            {error}
          </Callout>
        ) : null}

        <TextField label="Nome" value={name} onChangeText={setName} placeholder="Seu nome completo" autoComplete="name" textContentType="name" />
        <TextField
          label="E-mail"
          value={email}
          onChangeText={setEmail}
          placeholder="nome@instituto.org.br"
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
        />
        <TextField label="Instituição (opcional)" value={institution} onChangeText={setInstitution} placeholder="Universidade, hospital ou laboratório" />
        <TextField
          label="Senha"
          hint={<Text className="font-sans text-[12px] text-ink-muted">10 ou mais, com letras e números</Text>}
          value={password}
          onChangeText={setPassword}
          placeholder="••••••••••"
          secureTextEntry={!show}
          autoComplete="new-password"
          textContentType="newPassword"
          right={eye}
        />
        <TextField
          label="Confirme a senha"
          value={confirm}
          onChangeText={setConfirm}
          placeholder="••••••••••"
          secureTextEntry={!show}
          autoComplete="new-password"
          textContentType="newPassword"
          returnKeyType="go"
          onSubmitEditing={submit}
        />

        <Checkbox
          checked={accept}
          onChange={() => setAccept((v) => !v)}
          label="Aceito os termos de uso e privacidade"
          description="Seu nome e e-mail ficam no Segmenta para identificar você nos projetos. As imagens dos seus projetos ficam no seu Google Drive."
        />

        <View className="mt-2 gap-3.5">
          <Button label="Criar conta" size="lg" className="w-full" onPress={submit} loading={loading} />
          <Pressable onPress={() => router.replace('/login')} accessibilityRole="link" hitSlop={8} className="items-center">
            <Text className="font-sans-semibold text-[13px] text-primary">Já tenho conta: entrar</Text>
          </Pressable>
        </View>
      </AuthCard>
    </AuthShell>
  );
}
