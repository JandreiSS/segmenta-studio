# Pedido à TI: publicar o servidor do Segmenta Studio

Modelo para abrir o chamado. Ajuste o que estiver entre colchetes.

---

**Assunto:** Publicação de serviço web de pesquisa (Segmenta Studio): proxy reverso HTTPS para PC do laboratório

Prezados,

Coordeno o projeto de pesquisa [nome do projeto / número no comitê de ética], que usa o **Segmenta Studio**, um sistema de anotação de imagens às cegas para avaliação por pares (estudo Ki-67). O servidor roda num PC do [laboratório / sala], patrimônio [número], e os avaliadores, de dentro e de fora da UTFPR, acessam por um aplicativo instalado.

Solicito:

1. **Um nome DNS**, por exemplo `segmenta.[campus].utfpr.edu.br`.
2. **Publicação HTTPS** desse nome no proxy reverso ou firewall da universidade, encaminhando para este PC: `192.168.102.43` (máquina `UTFPRADM-664532`; hoje por DHCP, peço uma reserva fixa), porta **8080/TCP** (HTTP). O certificado TLS fica no proxy da TI. Se preferirem que o PC tenha o próprio certificado, posso configurar. Peço que me informem o IP de origem do proxy: libero a porta 8080 no firewall do Windows só para ele.
3. Se a publicação pelo proxy não for possível: uma **exceção no firewall** para o Tailscale (`controlplane.tailscale.com` e os relays DERP) ou para o Cloudflare Tunnel (`*.argotunnel.com`, porta 7844), que hoje são bloqueados.

Sobre a segurança do serviço:

- A porta 8080 é uma portaria (Caddy) que só deixa passar a API do aplicativo (`/auth/v1`, `/rest/v1`, `/functions/v1`) e o download/upload de imagens por **URL assinada** de curta validade. O painel administrativo e o banco de dados não ficam expostos.
- O cadastro é fechado (só o administrador cria contas). O banco aplica controle de acesso por linha (RLS) e mantém log de auditoria encadeado.
- O sistema não guarda dados de pacientes, só imagens anonimizadas e as anotações dos avaliadores. Os backups são diários e cifrados.
- Software: Supabase (Postgres 17) auto-hospedado em Docker, dentro do WSL2 do Windows 11.

Fico à disposição para detalhar a arquitetura ou ajustar o que for necessário à política de segurança da DTI.

Atenciosamente,
[Nome] · [Departamento] · [ramal / e-mail]
