import '@/global.css';

import NetInfo from '@react-native-community/netinfo';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ToastHost } from '@/components/ui/Screen';
import { DATA_MODE } from '@/data/mode';
import { useAppStore } from '@/state/appStore';
import { appFonts } from '@/theme/fonts';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(appFonts);
  const booting = useAppStore((s) => s.booting);
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } }),
  );
  const ready = (fontsLoaded || !!fontError) && !booting;

  // Modo real: retoma a sessão salva no aparelho (só se o 2FA dela já foi confirmado).
  useEffect(() => {
    void useAppStore.getState().restoreSession();
  }, []);

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  // Estado real da conexão (RNF-05): o indicador do cabeçalho e o autosave usam isto.
  useEffect(
    () => NetInfo.addEventListener((state) => useAppStore.getState().setIsOnline(state.isConnected !== false)),
    [],
  );

  if (!ready) return null;

  // R-13: sem Supabase e sem EXPO_PUBLIC_DEMO=true, o app não cai sozinho na demonstração.
  if (DATA_MODE === 'sem-config') return <ConfigError />;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <StatusBar style="dark" />
        <View className="flex-1 bg-white">
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#ffffff' } }} />
          <ToastHost />
        </View>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

function ConfigError() {
  return (
    <View className="flex-1 items-center justify-center bg-white p-6" accessibilityRole="alert">
      <View className="w-full max-w-[480px] gap-3">
        <Text className="font-sans-semibold text-[18px] text-ink">App sem configuração</Text>
        <Text className="font-sans text-[14px] leading-[21px] text-ink-muted">
          Não encontramos a configuração do Supabase. Preencha EXPO_PUBLIC_SUPABASE_URL e
          EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY em apps/mobile/.env (veja o .env.example) e reinicie o app.
        </Text>
        <Text className="font-sans text-[14px] leading-[21px] text-ink-muted">
          Para usar só os dados de demonstração, defina EXPO_PUBLIC_DEMO=true.
        </Text>
      </View>
    </View>
  );
}
