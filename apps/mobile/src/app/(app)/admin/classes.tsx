import { useState } from 'react';
import { View } from 'react-native';

import { PageHeader } from '@/components/ui/Card';
import { Screen } from '@/components/ui/Screen';
import { Select } from '@/components/ui/Select';
import { ClassesManager } from '@/features/classes/ClassesManager';
import { useAppStore } from '@/state/appStore';

// Classes de qualquer projeto (R-24): o admin também cria e edita as classes.
export default function AdminClassesScreen() {
  const projects = useAppStore((s) => s.projects);
  const [projectId, setProjectId] = useState<string | null>(null);
  const chosen = projects.some((p) => p.id === projectId) ? projectId : (projects[0]?.id ?? null);

  return (
    <Screen maxWidth={1024}>
      <PageHeader title="Classes" description="Classes de marcação de cada projeto: nome, cor, símbolo e ordem." />
      <View className="mb-6 max-w-[420px]">
        <Select
          label="Projeto"
          value={chosen}
          onChange={setProjectId}
          options={projects.map((p) => ({ value: p.id, label: p.name, description: p.code }))}
        />
      </View>
      {chosen ? <ClassesManager projectId={chosen} /> : null}
    </Screen>
  );
}
