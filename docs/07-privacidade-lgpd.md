# 07 · Privacidade e LGPD

Registro das operações de tratamento de dados pessoais (art. 37 da LGPD) e base do relatório de impacto (RIPD, art. 38) do Ki67. Tarefa R-16 do [plano de refatoração](05-plano-de-refatoracao.md), que resolve o problema L4 e parte do L2.

> **Situação em 30/11/2026: rascunho para validação.** Os **prazos de retenção (seção 5) ainda não estão definidos**: pesquisas podem exigir guardar dados por muito tempo, então eles dependem do professor e do protocolo do estudo. Por isso a retenção automática (R-19) está **parada** até essa resposta. A base legal (seção 3) também precisa ser confirmada pela instituição e pelo Comitê de Ética em Pesquisa (CEP).
>
> Este documento descreve o que o sistema faz hoje. Ele não é parecer jurídico.

## 1. Papéis

| Papel na LGPD | Quem | Observação |
|---|---|---|
| Controlador | A instituição responsável pelo estudo | **A confirmar** com o professor: é a instituição de ensino, o laboratório ou o pesquisador responsável |
| Encarregado (DPO) | Encarregado da instituição | **A confirmar** |
| Operadores | Supabase, Cloudflare, Resend (seção 4) | Tratam dados em nome do controlador |
| Titulares | Usuários do sistema (admin, gestor, avaliador, validador); pacientes, de forma indireta, pelas imagens | As imagens chegam anonimizadas (seção 2.3) |

## 2. Inventário: que dado o sistema guarda

### 2.1 Usuários

| Dado | Onde fica | Para quê | Quem lê |
|---|---|---|---|
| Nome, e-mail, papéis, instituição, foto (opcional) | `public.profiles` (Supabase) | Identificar quem anota, valida e administra; autoria das análises | O próprio usuário; o admin; o gestor, os usuários dos seus projetos |
| Hash da senha (bcrypt) | Supabase Auth | Login | Ninguém. A senha nunca é guardada em texto |
| Último login, quem criou e quem desativou a conta | `public.profiles` | Administração das contas (RF-06) | Admin |
| Sessão (tokens) | No aparelho: SecureStore (Android/iOS) ou `sessionStorage` (web) | Manter o login | Só o próprio aparelho; o logout apaga |
| Registros de log: ação, data e hora, nome no momento da ação, IP, dispositivo e detalhes | `public.audit_logs`, que só aceita inclusão e é encadeado por hash | Rastreabilidade e auditoria do estudo (RNF-08, RF-38) | Admin; o gestor, os eventos dos seus projetos |
| Falhas de login | `public.audit_logs`, só com o **hash do e-mail com sal secreto** (R-18) | Limitar tentativas (R-14) e investigar ataques | Admin |
| Código 2FA (hash) | `private.two_factor_challenges` | Segundo fator. **Desligado desde 30/11/2026** a pedido do professor; a tabela fica sem uso enquanto o 2FA estiver desligado | Só o backend |
| Dispositivo em cada versão de análise | `analysis_versions` | Rastrear de onde cada versão foi salva | Dono da análise, gestor e validador, conforme o RLS |
| Rascunho da análise aberta | Armazenamento do app no aparelho | Não perder o trabalho sem conexão | Só o aparelho; o logout apaga |

O Supabase Auth também mantém um registro próprio de acessos, com IP. O prazo dele é configurado no painel do Supabase e **precisa ser conferido**.

### 2.2 Dados do estudo

| Dado | Onde fica | Observação |
|---|---|---|
| Marcações, contagens e observações de cada análise, com autor e versões | Tabelas de análises e versões (Supabase) | Dado de pesquisa ligado ao avaliador, que é o autor. O cegamento impede um avaliador de ver o trabalho do outro |
| Resultado da validação | Tabelas de validação (Supabase) | Ligado ao validador |
| Exportações (CSV, LabelMe JSON) | Arquivo baixado pelo gestor | Cada exportação fica registrada no log (`EXPORTACAO`). Depois do download, o arquivo sai do controle do sistema |

### 2.3 Imagens das lâminas

| Dado | Onde fica | Observação |
|---|---|---|
| Imagens JPG, PNG ou TIFF | Bucket privado `ki67-imagens` no Cloudflare R2, entregues por URL assinada de 5 minutos | Devem chegar **sem identificação do paciente**: sem nome, prontuário ou rótulo da lâmina na imagem |
| Metadados das imagens (EXIF, XMP, IPTC, textos de PNG e TIFF) | Não ficam guardados | O app remove antes de enviar, e o servidor recusa o arquivo que ainda os tiver (R-12) |
| Envio abandonado | `quarantine/` no bucket | Apagado automaticamente em 1 dia pela regra `limpa-quarentena` |

A anonimização **visual** (por exemplo, um rótulo com nome aparecendo na própria foto) não é conferida pelo sistema. Ela é responsabilidade de quem prepara as imagens antes do envio.

## 3. Base legal (a confirmar com a instituição e o CEP)

| Tratamento | Base provável | Situação |
|---|---|---|
| Dados dos usuários para operar o sistema e auditar o estudo | Realização de estudos por órgão de pesquisa (art. 7º, IV) ou execução de obrigação ligada ao vínculo com a instituição | A confirmar |
| Imagens de lâminas (dado de saúde, se identificável) | Estudos por órgão de pesquisa, garantida a anonimização sempre que possível (art. 11, II, "c") | A confirmar com o protocolo aprovado no CEP |
| Imagens corretamente anonimizadas | Deixam de ser dado pessoal (art. 12) | Depende da anonimização da seção 2.3 |

Até a confirmação, o desenvolvimento usa só imagens sintéticas ou de bases públicas com licença compatível.

## 4. Operadores e transferência internacional

| Serviço | O que trata | Onde | Pendência |
|---|---|---|---|
| Supabase | Banco, login, Edge Functions e os e-mails de convite e de recuperação de senha (Supabase Auth) | Projeto criado na região São Paulo | Conferir os termos de tratamento de dados (DPA) do plano usado e qual serviço envia os e-mails do Auth |
| Cloudflare R2 | Imagens | Região do bucket a conferir | Se o bucket ficar fora do Brasil, conta como **transferência internacional** (art. 33) |
| Resend | E-mail com o código 2FA | Fora do Brasil | Recebe nome e e-mail do usuário a cada código. **Com o 2FA desligado, não recebe nada** |

## 5. Retenção: prazos a definir com o professor

**Nenhum dado é apagado automaticamente hoje.** O que já está definido pelo próprio sistema:

| Dado | Prazo atual | Motivo |
|---|---|---|
| Código 2FA | Vale 10 min, mas o registro fica guardado | Hoje sem uso, porque o 2FA está desligado |
| Envio abandonado na quarentena | 1 dia | Regra do bucket (R-12) |
| Link de recuperação de senha | 1 h, padrão do Supabase Auth | Configuração do Supabase |
| Sessão no aparelho | Até o logout ou 30 min sem uso | RF-05 |

**Perguntas para o professor.** O R-19 vai aplicar as respostas:

1. **Dados do estudo** (análises, versões, validações e imagens): por quanto tempo precisam ser guardados depois do fim do estudo? O protocolo do CEP define um prazo, por exemplo 5 anos?
2. **Log de auditoria:** precisa ser guardado inteiro pelo mesmo prazo do estudo? Ou o IP e o dispositivo podem ser apagados antes, mantendo a ação, a data e o autor?
3. **IP e dispositivo** (no log e nas versões de análise): o grupo precisa deles para a pesquisa, ou só para segurança? Se for só para segurança, um prazo curto (por exemplo, 6 meses) atende?
4. **Falhas de login** (só o hash do e-mail): um prazo curto, por exemplo 90 dias, é aceitável?
5. **Contas desativadas:** o nome e o e-mail precisam continuar no sistema para a autoria das análises? Ou podem ser anonimizados (R-21) depois de um prazo, mantendo as análises?
6. **Exportações:** onde os arquivos exportados ficam guardados fora do sistema, e quem é responsável por eles?
7. Quem são o **controlador** e o **encarregado** (seção 1)?

## 6. Direitos dos titulares (art. 18)

| Direito | Como funciona hoje | Tarefa |
|---|---|---|
| Confirmação e acesso | Tela **Meus dados** (no avatar do cabeçalho): o usuário vê o perfil e baixa tudo o que o sistema guarda sobre ele, sem dados de terceiros (R-21) | Feito |
| Correção | O admin corrige nome e papéis (RF-07) | — |
| Portabilidade e cópia | O arquivo de Meus dados é um JSON com perfil, equipes, análises com versões, validações, pedidos de reavaliação e atividades; cada exportação vai para o log | Feito (R-21, parte 1) |
| Eliminação e anonimização | A conta é desativada, não apagada (RF-06). O log é imutável | R-17 (log pseudonimizado) e R-21 (anonimização ao fim do vínculo) |
| Informação sobre o tratamento | Ainda não há aviso de privacidade no app | R-20 |

## 7. Medidas de segurança já aplicadas

- **Acesso:** RLS no banco, com cada papel vendo só o que pode, e cegamento entre avaliadores. Testado com pgTAP a cada mudança.
- **Login:**
  - limite de tentativas por IP e por e-mail + IP, com resposta igual para conta existente e inexistente (R-14);
  - a falha de login guarda só o hash do e-mail (R-18).
- **2FA:** desligado a pedido do professor, em 30/11/2026. O mecanismo continua pronto para religar. **Esse é um risco aceito**: a senha passa a ser a única barreira de login.
- **Imagens:**
  - bucket privado, com URL assinada de 5 min;
  - envio amarrado a tamanho, tipo e hash (R-11);
  - quarentena e conferência de metadados no servidor (R-12).
- **CORS:** fechado por padrão, só com as origens configuradas (R-10).
- **Log:** só aceita inclusão e tem uma cadeia de hash verificável (`verify_audit_chain`).
- **Configuração:** o app não cai sozinho no modo demonstração (R-13).
- **Segredos:** chaves só nas Edge Functions. O CI procura segredos no código (gitleaks).

## 8. Riscos (base do RIPD)

| Risco | Probabilidade | Impacto | Mitigação | Situação |
|---|---|---|---|---|
| Imagem com identificação visual do paciente | Média | Alto | Orientação a quem prepara as imagens; revisão antes do envio | Processo, fora do sistema |
| Metadados identificáveis na imagem | Baixa | Alto | Remoção no app e recusa no servidor (R-12) | Aplicado |
| Acesso indevido com senha vazada | Média | Alto | Limite de tentativas (R-14); 2FA, hoje desligado | Risco aceito enquanto o 2FA estiver desligado |
| Log guardando dados pessoais para sempre | Alta | Médio | Log pseudonimizado (R-17); prazos (seção 5) e retenção (R-19) | Pendente: depende da seção 5 |
| E-mails em texto em falhas de login antigas | Certa (registros anteriores ao R-18) | Médio | O R-17 precisa tratar esses registros | Pendente |
| Dados fora do Brasil (R2, Resend) | A conferir | Médio | Escolher a região; DPA dos operadores | Pendente (seção 4) |
| Arquivo exportado circulando fora do sistema | Média | Médio | Registro no log; orientação ao gestor | Parcial |

## 9. Pendências

| Pendência | Responsável | Destrava |
|---|---|---|
| Prazos de retenção (seção 5) | Professor | R-19 |
| Base legal, controlador e encarregado | Professor, instituição e CEP | Uso com imagens reais |
| Região do R2 e DPA dos operadores | Administrador | Seção 4 |
| Prazo do registro de acessos do Supabase Auth | Administrador | Seção 2.1 |
| Aviso de privacidade com aceite | Grupo | R-20 |
| Exportação dos próprios dados e anonimização | Grupo | R-21 |
| Log pseudonimizado | Grupo | R-17 |
