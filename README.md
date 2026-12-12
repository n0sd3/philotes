# Philotes

Philotes é um CRM pessoal: um lugar para cuidar das pessoas da sua vida, das conversas com elas e das datas que importam. Cada pessoa instala e administra a própria instância.

**Estado:** v0.2. Já cuida de pessoas, grupos, relacionamentos, datas e lembretes, diário, busca, lixeira, duplicatas e importação/exportação (vCard e JSON). A v0.2 trouxe o visual definitivo (claro e escuro, celular e computador) e as conversas: conexões com aplicativos de mensagem, conversas ligadas às pessoas, envio de texto, arquivos e áudio, reações, edição e exclusão de mensagens, arquivar, silenciar e bloquear. Ainda não foi posta à prova no uso diário, e a conexão com o WhatsApp ainda não foi testada com um celular de verdade.

## Princípios

- **Privacidade.** Os dados ficam na instância de quem os possui.
- **Soberania dos dados.** Cada usuário administra a própria instância e mantém controle exclusivo sobre os próprios dados pessoais.
- **Uso exclusivamente individual.** O Philotes não é um produto, não é vendido e não é oferecido como serviço.

## Licença

O Philotes é distribuído sob a **Personal Use Only — Source Available License v1.0**. O texto completo, em inglês, está no arquivo [`LICENSE`](LICENSE) e é ele que vale; esta seção é só um resumo.

O projeto é **Source Available** (código-fonte disponível). **Não é Open Source** no sentido da Open Source Initiative (OSI): a licença não foi aprovada pela OSI e restringe quem pode usar o software e para quê.

### O que é permitido

- Acessar, estudar e clonar o código-fonte.
- Usar o software para fins exclusivamente pessoais, privados e não comerciais.
- Modificar o código para uso pessoal.
- Hospedar a própria instância, para uso exclusivo do dono dos dados.
- Compartilhar o código, sem cobrar e sob esta mesma licença, para que outras pessoas o usem para si ou para preparar contribuições.
- Contribuir com o projeto original. Ao contribuir, você mantém seus direitos autorais e autoriza o titular a distribuir a contribuição como parte do Philotes, sob esta licença ou versões futuras dela que mantenham as mesmas proibições.

### O que é proibido

- Comercializar, vender ou explorar comercialmente o software, inclusive versões modificadas. Isso inclui cobrar por instalação, hospedagem, suporte ou consultoria.
- Usar o software em empresa ou em atividade profissional.
- Hospedar, gerenciar ou disponibilizar o software para uso por terceiros, mesmo gratuitamente.
- Oferecer o software como SaaS, produto ou serviço.
- Acessar, coletar, compartilhar ou explorar dados pessoais de usuários sem autorização.

Quem viola a licença perde os direitos que ela concede. O software é fornecido sem garantias e, na medida máxima permitida pela lei, os autores não respondem por danos decorrentes do uso; os termos exatos estão nas seções 9, 10 e 11 do `LICENSE`.

### Componentes de terceiros

As dependências do projeto continuam regidas pelas próprias licenças, e os avisos de direitos autorais delas são preservados. A licença do Philotes não altera nenhum direito concedido por essas licenças.

### Aviso sobre dependências com outras licenças

A licença acima cobre o código escrito para o Philotes. Alguns recursos, principalmente os opcionais (por exemplo, conexões com aplicativos de mensagem), podem depender de bibliotecas de terceiros distribuídas sob licenças próprias, inclusive licenças copyleft como a GPL. Essas bibliotecas não fazem parte do código do Philotes e continuam regidas pelas licenças delas, cujos termos valem para quem as instala e usa. Antes de ativar um recurso que dependa delas, confira a licença de cada uma. A relação das dependências e das respectivas licenças fica em `THIRD_PARTY_LICENSES.md`.

Hoje isso vale para a conexão opcional com o WhatsApp (`connectors/whatsapp/`): ela instala a biblioteca `libsignal`, licenciada sob a **GPL-3.0**, e decodificadores de áudio que usam código sob a **LGPL-3.0**. Nada no núcleo do Philotes depende delas. Quem não quiser essas licenças pode remover o conector, como explica `connectors/whatsapp/README.md`.

### Metadados

Onde um campo de licença for exigido (por exemplo, em `package.json`), o valor é `SEE LICENSE IN LICENSE`. O identificador usado em cabeçalhos e ferramentas é `LicenseRef-Personal-Use-Only-Source-Available-1.0`.

## Instalação

Você precisa de um computador ou servidor com Docker e Docker Compose. O Philotes roda em dois contêineres: o aplicativo e o banco de dados PostgreSQL.

1. **Configure.** Copie o arquivo de exemplo e defina a senha do banco de dados e a chave dos segredos:

   ```bash
   cp .env.example .env
   ```

   Abra o `.env` e preencha `DB_PASSWORD` com uma senha longa e aleatória (por exemplo, a saída de `openssl rand -base64 32`). Não existe senha padrão: sem ela, o Compose se recusa a subir.

   Preencha também `SECRET_KEY` com outra sequência aleatória de pelo menos 32 caracteres (gere-a do mesmo jeito). Ela protege as credenciais das conexões de mensagens guardadas no banco. Guarde-a junto das cópias de segurança e não a troque: sem ela, será preciso parear todas as conexões de novo. `MEDIA_MAX_BYTES` limita o tamanho de cada arquivo das conversas (padrão: 64 MiB).

2. **Suba os contêineres:**

   ```bash
   docker compose up -d
   ```

   Na primeira vez, a imagem do aplicativo é construída, o que leva alguns minutos.

3. **Crie sua conta.** Abra `http://127.0.0.1:3000` no navegador da mesma máquina. Na primeira visita, o Philotes pede seu nome, e-mail e uma senha de pelo menos 10 caracteres, e essa passa a ser a única conta da instância. Não existe usuário nem senha padrão.

Por padrão, o aplicativo só aceita conexões da própria máquina. Para acessá-lo de outros aparelhos, coloque na frente um proxy reverso com HTTPS e ajuste `BIND_ADDRESS` e `TRUST_PROXY` no `.env`. Se você colocar o Philotes atrás de um proxy reverso com HTTPS, defina `TRUST_PROXY=true`: sem isso, o cookie de sessão perde a marca `Secure` e o limite de tentativas de login passa a tratar todos os acessos como vindos do endereço do proxy. Os dados ficam nos volumes `db-data` (banco) e `app-data` (arquivos das conversas) do Docker; faça cópias de segurança dos dois.

**WhatsApp (opcional).** A imagem já traz o conector do WhatsApp e o `ffmpeg` (para mensagens de voz). Em Conexões, crie uma conexão do WhatsApp, inicie-a e pareie pelo QR code ou pelo código de 8 dígitos, como no WhatsApp Web. O conector ainda não foi testado com um celular de verdade: antes de depender dele, siga os passos de `connectors/whatsapp/README.md`. Ele instala bibliotecas sob GPL-3.0 e LGPL-3.0 (veja "Aviso sobre dependências com outras licenças").

**Remover o conector do WhatsApp.** Apague a pasta `connectors/whatsapp`; tire `connectors/whatsapp` e `@philotes/connector-whatsapp` dos scripts `typecheck`, `build` e `test` e a entrada `libsignal` de `overrides` no `package.json` da raiz; tire de `docker/Dockerfile` as linhas do conector e a do `ffmpeg`; rode `tools/check.sh install` para atualizar o `package-lock.json` e reconstrua a imagem. O Philotes continua funcionando, só sem esse canal.

**Canal de demonstração.** Para conhecer as telas de conversa sem uma conta de verdade, defina `ENABLE_DEMO_CHANNEL=true` no `.env`: aparece o canal "demo", que responde cada texto com o mesmo texto. Comece uma conversa com o endereço `echo` para ver a resposta na mesma conversa. Deixe `false` no uso normal.
