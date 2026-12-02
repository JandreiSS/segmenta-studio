import { PageHeader } from '@/components/ui/Card';
import { Screen } from '@/components/ui/Screen';
import { ClassesManager } from '@/features/classes/ClassesManager';
import { ProjectPicker, useManagerScope } from '@/features/gestor/useManagerScope';

// Classes do projeto (R-24): o gestor define com que classes a equipe marca as imagens.
export default function ManagerClassesScreen() {
  const { project } = useManagerScope();
  return (
    <Screen maxWidth={1024}>
      <PageHeader
        title="Classes"
        description="Defina as classes de marcação do projeto: nome, cor, símbolo e ordem."
        actions={<ProjectPicker />}
      />
      {project ? <ClassesManager projectId={project.id} /> : null}
    </Screen>
  );
}
