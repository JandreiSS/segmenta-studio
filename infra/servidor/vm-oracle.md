# Servidor numa VM gratuita (Oracle Cloud "Always Free")

Para quando o PC não pode receber acesso de fora (o firewall da UTFPR bloqueia túneis). A VM tem IP público, o kit é o mesmo e o HTTPS é automático (Let's Encrypt), com um endereço gratuito do DuckDNS.

O que a Oracle dá de graça, sem prazo: VM ARM (Ampere) com até **4 núcleos e 24 GB de RAM**, **200 GB de disco** e 10 TB/mês de tráfego de saída.

## 1. Conta na Oracle Cloud (você)

1. Acesse <https://www.oracle.com/cloud/free/> → **Start for free**.
2. **Home region: Brazil East (São Paulo).** Não dá para trocar depois, e os recursos gratuitos só existem nela.
3. Cadastre um cartão de crédito. É só verificação: a conta gratuita não cobra nada.

> Dica: a Oracle pode recolher VMs gratuitas que ficam **ociosas** por 7 dias (uso de CPU muito baixo), e às vezes falta capacidade ARM em São Paulo. Se acontecer, faça o upgrade da conta para **Pay As You Go**. O que está dentro dos limites "Always Free" continua custando R$ 0, e essas restrições somem. Configure um alerta de orçamento de R$ 1 em Billing > Budgets.

## 2. Criar a VM (você)

Menu ☰ > **Compute > Instances > Create instance**:

| Campo | Valor |
| --- | --- |
| Name | `segmenta` |
| Image | **Canonical Ubuntu 24.04** (a versão normal, não a "Minimal") |
| Shape | **Ampere > VM.Standard.A1.Flex**, **4 OCPU, 24 GB** (se der "Out of capacity", tente 2 OCPU/12 GB ou outro Availability Domain) |
| Networking | Create new virtual cloud network, **public subnet**, **Assign a public IPv4 address** |
| SSH keys | **Paste public key**: o conteúdo de `C:\Users\<voce>\.ssh\segmenta_vm.pub` |
| Boot volume | Specify a custom size: **150 GB** |

Depois de criada, anote o **Public IP address**.

## 3. Abrir as portas 80 e 443 (você)

Na página da VM: **Subnet** (link) > **Security Lists** > Default Security List > **Add Ingress Rules**:

- Source CIDR `0.0.0.0/0`, IP Protocol **TCP**, Destination port **80,443**.

A porta 22 (SSH) já vem aberta. Só entra quem tem a chave `segmenta_vm`; senha não funciona.

## 4. Endereço gratuito (você)

1. <https://www.duckdns.org> → entre com GitHub ou Google.
2. Crie um subdomínio (ex. `segmenta-ki67`) e, em **current ip**, ponha o IP público da VM → **update ip**.
3. O endereço do servidor será `https://segmenta-ki67.duckdns.org`.

Escolha bem o nome: trocar depois exige gerar o instalador do app de novo.

## 5. Instalar (Claude faz, pelo SSH)

Com o IP e o subdomínio:

```powershell
ssh -i $env:USERPROFILE\.ssh\segmenta_vm ubuntu@<IP>
```

1. Copia `infra/servidor` e `supabase/` para a VM.
2. No `config.env`: `URL_PUBLICA=https://<sub>.duckdns.org` e `ACESSO_EXTERNO=direto`.
3. `sudo bash ~/ki67/infra/servidor/instalar.sh`. A portaria atende nas portas 80/443 com HTTPS automático. API e painel ficam só dentro da VM.
4. Admin (`criar-admin.sh`), teste de envio de imagem, backup e restauração.
5. Instalador oficial do app apontando para `https://<sub>.duckdns.org`.

**Painel (Studio)** do seu PC, por túnel SSH: `ssh -i ... -L 8000:localhost:8000 ubuntu@<IP>` e abra <http://localhost:8000>.
