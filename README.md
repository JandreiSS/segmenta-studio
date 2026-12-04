<div align="center">

# Segmenta Studio

**Anote imagens de pesquisa por classes que você mesmo define: sozinho, no seu computador, ou em equipe, às cegas e com versões.**

[![Abrir no navegador](https://img.shields.io/badge/abrir-segmentastudio.pages.dev-1D4ED8?logo=googlechrome&logoColor=white)](https://segmentastudio.pages.dev)
[![Baixar para Windows e Linux](https://img.shields.io/badge/baixar-Windows%20%7C%20Linux-0F766E?logo=github&logoColor=white)](https://github.com/JandreiSS/segmenta-studio/releases)
[![IA no computador](https://img.shields.io/badge/IA-DINO%20%2B%20SAM%20%C2%B7%20YOLOE%20%C2%B7%20SAM%203-7C3AED)](docs/10-desktop-e-ia.md)
[![Expo SDK 58](https://img.shields.io/badge/Expo%20SDK-58-000020?logo=expo&logoColor=white)](https://docs.expo.dev/versions/latest/)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)](https://tauri.app/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL%2017-3FCF8E?logo=supabase&logoColor=white)](https://supabase.com/docs)
[![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-yellow)](LICENSE)

[Usar agora](https://segmentastudio.pages.dev) · [Baixar o app](https://github.com/JandreiSS/segmenta-studio/releases) · [Desktop e IA](docs/10-desktop-e-ia.md) · [Arquitetura](docs/02-arquitetura.md) · [Guia de configuração](docs/04-guia-de-configuracao.md) · [Equipe](#equipe)

</div>

<p align="center">
  <img src="docs/img/prototipo-anotacao-web.svg" alt="Tela de anotação: imagem com núcleos marcados por classe, ferramentas à esquerda e, à direita, as classes com a contagem, a observação e o botão Finalizar" width="100%">
</p>

## Para que serve

Contar e delimitar estruturas em imagens (núcleos, células, mitoses, qualquer coisa que o estudo precise) é um trabalho lento, e o resultado de uma pessoa só não basta para a pesquisa. O **Segmenta Studio** cuida das duas pontas:

- **Quem quer anotar as próprias imagens** abre o app, cria um projeto com as suas classes e anota, **sem conta e sem enviar nada para a internet**.
- **Quem conduz um estudo** distribui as imagens a vários avaliadores, que anotam **às cegas**, sem ver o trabalho dos outros. Depois, um validador compara as análises pela contagem de cada classe e pela concordância espacial.

Em qualquer dos casos, cada "Salvar" vira uma **versão** que não se apaga, e o resultado sai em **CSV** ou no formato do **Labelme**.

## Três jeitos de usar

| | 🌐 No navegador | 💻 App de desktop | 👥 Projeto cego (com conta) |
| --- | --- | --- | --- |
| **Para quem** | Quem quer anotar já, sem instalar nada | Quem quer a pré-anotação com IA | Grupos de pesquisa com vários avaliadores |
| **Login** | Não precisa: "Usar sem login" | Não precisa (ou entra com a conta) | **Criar conta** na tela de entrada, ou conta criada pelo administrador |
| **Onde ficam as imagens** | Só no seu navegador | Só no seu computador | Numa pasta do **seu Google Drive** ([como](docs/11-projetos-com-drive.md)) ou, nos estudos do administrador, no Cloudflare R2 |
| **IA** | — | DINOv2/DINOv3 + SAM 2.1, YOLOE e SAM 3, **rodando no seu PC** | No desktop |
| **Como começar** | [segmentastudio.pages.dev](https://segmentastudio.pages.dev) | [Releases](https://github.com/JandreiSS/segmenta-studio/releases) (Windows e Linux) | **Criar conta**, criar o projeto e convidar a equipe pelo e-mail |

> [!TIP]
> No uso sem login, os dados ficam no armazenamento do navegador ou do app. Use **Exportar JSON** para guardar uma cópia: limpar os dados do navegador apaga os projetos locais.

## O que ele faz

<table>
<tr>
<td width="50%" valign="top">

**✏️ Anotação**
- Pontos, retângulos e polígonos, com zoom, grade, desfazer e refazer
- **Segmentar**: um clique desenha o contorno do objeto, com vértices editáveis
- **Pré-marcar por exemplo**: marque alguns e o app sugere os parecidos
- **Pré-anotar com IA** (desktop): DINO + SAM, YOLOE ou SAM 3, sem a imagem sair do PC
- Sugestões aparecem tracejadas e só contam depois que você aceita

</td>
<td width="50%" valign="top">

**🗂️ Projetos e classes**
- Cada projeto define as próprias classes (nome, cor e símbolo, até 20 ativas)
- No uso local, quem anota cria as classes, inclusive no meio da anotação
- Classes nunca são apagadas, só desativadas: o trabalho antigo continua legível
- Importação em lote, com SHA-256 para recusar imagens repetidas

</td>
</tr>
<tr>
<td valign="top">

**🕶️ Anotação cega e validação**
- O gestor sobe as imagens e define quantos avaliadores cada uma recebe
- O cegamento é garantido pelo banco (RLS), não só pela tela
- O validador compara as análises (A, B, C…) e registra o resultado ou o consenso

</td>
<td valign="top">

**🧾 Rastreabilidade**
- Rascunho automático, mas versão só quando você salva de propósito
- Histórico com restauração: nada é apagado
- Log de auditoria encadeado por hash, que ninguém edita
- Exportação em CSV (contagem por classe) e Labelme (JSON)

</td>
</tr>
</table>

### Como funciona um projeto cego

```mermaid
flowchart LR
    A(["Gestor sobe<br/>as imagens"]) --> B["Atribui cada imagem<br/>a N avaliadores"]
    B --> C["Cada avaliador<br/>anota às cegas"]
    C --> D["Finaliza<br/>a análise"]
    D --> E["Validador compara<br/>as N análises"]
    E --> F(["Resultado<br/>validado"])
```

Cada passo gera um registro no log de auditoria. O gestor define o N de cada lote (o padrão é 3).

## Stack

| Camada | Tecnologias e versões |
| --- | --- |
| App (web, Android e iOS) | Expo SDK 58 · React Native 0.88 · React 19.3 · React Native Web 0.21 · TypeScript 6.0 |
| Navegação e estilo | Expo Router 58 · NativeWind 4 (Tailwind CSS) |
| Estado | Zustand 5 (sessão, dados e editor) · TanStack Query 5 |
| Canvas e gestos | react-native-svg 15 · PanResponder do React Native |
| Armazenamento no aparelho | expo-secure-store (chave da sessão) · AsyncStorage (sessão cifrada e rascunho da análise) |
| Backend | Supabase: PostgreSQL 17 com RLS, triggers e funções RPC · Supabase Auth · Edge Functions (Deno) |
| Armazenamento de imagens | Cloudflare R2 (bucket privado, imagens enviadas e lidas por URL assinada) |
| E-mail do código 2FA | Resend (API HTTP) |
| Testes e qualidade | Jest 30 · jest-expo 58 · ESLint · testes do banco num PostgreSQL local |

O papel de cada biblioteca e o porquê de cada escolha estão em [02 · Arquitetura](docs/02-arquitetura.md#11-bibliotecas-e-o-papel-de-cada-uma).

## Como rodar do zero

### Pré-requisitos

| Ferramenta | Versão | Para quê |
| --- | --- | --- |
| [Git](https://git-scm.com/) | 2.40 ou mais nova | Clonar o repositório |
| [Node.js](https://nodejs.org/) | 24 LTS | App e ferramentas |
| [Expo Go](https://expo.dev/go) | Versão atual da Play Store ou da App Store | Rodar no celular sem gerar build |
| Android Studio ou Xcode *(opcional)* | — | Emulador Android ou simulador iOS (Xcode só no macOS) |

### Rodar o app na sua máquina

```bash
git clone https://github.com/JandreiSS/segmenta-studio.git
```

```bash
cd segmenta-studio
```

```bash
npm install
```

```bash
npm run dev:web
```

Abra <http://localhost:8081> e toque em **Usar sem login**: dá para criar projetos e anotar sem configurar nada. Para entrar com conta (projetos cegos), crie o `apps/mobile/.env` a partir do `apps/mobile/.env.example`, com a URL e a chave publicável do Supabase (veja abaixo).

- **Desktop com IA:** `cd apps/desktop && npm install && npm run dev` (precisa do Rust). Detalhes em [10 · Desktop e IA](docs/10-desktop-e-ia.md).
- **Android:** `npm run dev:android` com o emulador aberto, ou `npm run dev:app` e escaneie o QR code com o Expo Go.
- **iOS:** `npm run dev:app` e escaneie o QR code com a câmera do iPhone.

### Modo real (Supabase + R2)

O passo a passo completo, com o SQL do banco, o bucket do R2, o e-mail do código 2FA e o deploy das Edge Functions, está em [04 · Guia de configuração](docs/04-guia-de-configuracao.md). Em resumo:

1. Crie o projeto no Supabase e aplique as migrações de `supabase/migrations/` (`npx supabase db push`).
2. Crie o bucket privado no R2, com a política de CORS do guia.
3. Configure os segredos e implante as funções de `supabase/functions/`.
4. Copie `apps/mobile/.env.example` para `apps/mobile/.env`, preencha a URL e a chave **pública** do Supabase e rode `npm run dev:web` de novo.

> [!IMPORTANT]
> O `.env` nunca vai para o Git. A chave `service_role` e as credenciais do R2 ficam só nos segredos das Edge Functions, nunca no `.env` do app.

### Scripts

Todos rodam na raiz do repositório.

| Comando | O que faz |
| --- | --- |
| `npm run dev:web` | Abre o app no navegador, em http://localhost:8081 |
| `npm run dev:app` | Inicia o Expo (Metro) e mostra o QR code para o Expo Go |
| `npm run dev:android` | Abre o app no emulador Android |
| `npm run gen:types` | Regera os tipos do app a partir do banco local (rode depois de criar uma migração; o CI confere) |
| `npm test` | Testes das classes e contagens, da limpeza de metadados, do rascunho e da pré-anotação |
| `npm run typecheck` | Checagem de tipos do TypeScript |
| `npm run lint` | ESLint |

### Problemas comuns

| Sintoma | Solução |
| --- | --- |
| O app mostra "App sem configuração" | Falta o `apps/mobile/.env`, ou ele está incompleto. Preencha a URL e a chave do Supabase (R-13) |
| A tela `/diagnostico` diz que o banco não foi preparado | Aplique as migrações de `supabase/migrations/` (seção 1 do [guia](docs/04-guia-de-configuracao.md)) |
| O código 2FA não chega | Sem domínio verificado, o Resend só envia para o e-mail da própria conta. Só em desenvolvimento: deixe `RESEND_API_KEY` vazia, use `DEV_LOG_2FA_CODE=true` e leia o código em Supabase > Edge Functions > Logs |
| A imagem não abre ou o upload falha com erro de CORS | Confira a política de CORS do bucket no R2 e se a origem do app está em `APP_ORIGINS` |
| "Project is incompatible with this version of Expo Go" | Atualize o Expo Go: o projeto usa o SDK 58 |
| Uma mudança no código não aparece no navegador | Recarregue a página. Se continuar, pare o Expo e rode `npx expo start --clear` em `apps/mobile` |

## Estrutura do repositório

```text
segmenta-studio/
├── README.md                     ← você está aqui
├── LICENSE                       ← MIT
├── package.json                  ← scripts da raiz
├── .github/                      ← CI (testes, segredos, dependências) e Dependabot
├── apps/mobile/                  ← app Expo: web, Android e iOS
├── apps/desktop/                 ← app de desktop (Tauri 2) com a IA local
├── services/vlm/                 ← serviço de IA (DINO + SAM, YOLOE, SAM 3) que o desktop baixa
│   ├── src/app/                  ← telas (rotas do Expo Router)
│   ├── src/features/             ← anotação, validação, gestor, auditoria e sessão
│   ├── src/data/ e src/services/ ← acesso ao Supabase e ao R2
│   └── .env.example              ← URL e chave pública do Supabase
├── supabase/
│   ├── migrations/               ← banco em migrações versionadas: tabelas, RLS, triggers e RPCs
│   ├── tests/database/           ← testes pgTAP do banco
│   ├── bootstrap_admin.sql       ← cria o primeiro admin
│   └── functions/                ← Edge Functions: login, 2FA, usuários e R2 (testes em functions/tests/)
└── docs/
    ├── 01-visao-e-requisitos.md  ← problema, RF, RNF, critérios e escopo
    ├── 02-arquitetura.md         ← camadas, navegação, sequências e dados
    ├── 03-planejamento.md        ← cronograma, situação, branches e commits
    ├── 04-guia-de-configuracao.md ← Supabase, R2, e-mail e app, passo a passo
    └── img/                      ← protótipos e, depois, capturas reais
```

O que mora em cada pasta, e onde mexer para alterar cada coisa, está em [02 · Arquitetura](docs/02-arquitetura.md#4-estrutura-de-pastas).

## Documentação

| Documento | O que responde |
| --- | --- |
| [01 · Visão e requisitos](docs/01-visao-e-requisitos.md) | Que problema resolvemos e para quem; requisitos funcionais e não funcionais, cada um com critério de aceitação; privacidade e LGPD; o que fica fora do escopo |
| [02 · Arquitetura](docs/02-arquitetura.md) | Onde mexer para alterar cada coisa: camadas, mapa de navegação, diagramas de sequência, modelo de dados, RPCs, Edge Functions, decisões e limitações |
| [03 · Planejamento](docs/03-planejamento.md) | Cronograma até o Laboratório de Avaliação, situação atual, branches (uma por integrante), convenção de commits e Definition of Done |
| [04 · Guia de configuração](docs/04-guia-de-configuracao.md) | Como ligar o modo real: Supabase, Cloudflare R2, e-mail do código 2FA, Edge Functions e o app |
| [05 · Plano de refatoração](docs/05-plano-de-refatoracao.md) | O que muda depois do MVP e em que ordem: diagnóstico de segurança e LGPD, testes primeiro, separação entre frontend e backend, e o teste de cada tarefa |
| [06 · Plano de execução](docs/06-plano-de-execucao.md) | Em que ordem a refatoração acontece: regras de negócio consolidadas, frentes de trabalho, ondas até o Laboratório, linha de corte e o que depende de autorização |
| [07 · Privacidade e LGPD](docs/07-privacidade-lgpd.md) | Que dado pessoal o sistema guarda, onde e para quê; base legal, operadores, riscos (RIPD) e as perguntas sobre prazos de retenção que dependem do professor |
| [11 · Projetos com Drive](docs/11-projetos-com-drive.md) | Cadastro aberto, projetos com as imagens no Google Drive de quem cria, convite pelo e-mail e ZIP por avaliador |
| [09 · Passagem](docs/09-passagem.md) | O que está pronto, o que falta implantar e como continuar a refatoração |

**Para contribuir:** trabalhe na sua branch pessoal, atualizada com a `main`, escreva commits no padrão Conventional Commits e abra um pull request para a `main` com a documentação atualizada. As regras completas estão em [03 · Planejamento](docs/03-planejamento.md#4-estratégia-de-branches).

## Equipe

O Segmenta Studio nasceu como projeto da disciplina **COM1045**, no curso de **Ciência da Computação da UTFPR, câmpus Medianeira**, em 2026/2. O primeiro estudo a usar a plataforma foi de imuno-histoquímica com Ki-67, por isso o repositório original se chama [`ki67`](https://github.com/Matheus-Lordron/ki67).

<table align="center">
<tr>
<td align="center" width="20%"><b>Matheus Lordron</b><br/><sub>Estudante</sub></td>
<td align="center" width="20%"><b>Fernando Camiran</b><br/><sub>Estudante</sub></td>
<td align="center" width="20%"><b>Kiria Nakahati</b><br/><sub>Estudante</sub></td>
<td align="center" width="20%"><b>Guilherme Ishida</b><br/><sub>Estudante</sub></td>
<td align="center" width="20%"><b>Henrique Iha</b><br/><sub>Estudante</sub></td>
</tr>
</table>

<p align="center"><b>Prof. Jandrei Sartori Spancerski</b><br/><sub>Orientação e coordenação · UTFPR Medianeira</sub></p>

Obrigado a cada um que desenhou, programou, testou e documentou o projeto. 💙

## Licença

Distribuído sob a licença [MIT](LICENSE); a escolha está justificada em [03 · Planejamento](docs/03-planejamento.md#8-licença). A licença cobre só o código-fonte: imagens de lâminas e anotações são dados de pesquisa, não ficam no repositório e seguem o protocolo do estudo.
