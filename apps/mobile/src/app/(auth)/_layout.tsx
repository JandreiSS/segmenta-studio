import { Redirect, Stack } from 'expo-router';

import { roleHome, useAppStore } from '@/state/appStore';

export default function AuthLayout() {
  const user = useAppStore((s) => s.currentUser);
  const role = useAppStore((s) => s.activeRole);
  const localMode = useAppStore((s) => s.localMode);
  // Quem já entrou não volta para as telas públicas.
  if (localMode) return <Redirect href="/local" />;
  if (user) return <Redirect href={roleHome(role)} />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#ffffff' } }} />;
}
