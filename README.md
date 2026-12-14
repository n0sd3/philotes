# Philotes

Philotes é um CRM pessoal: um lugar para cuidar das pessoas da sua vida, das conversas com elas e das datas que importam. Cada pessoa instala e administra a própria instância, no próprio computador ou servidor. Não tem empresa, equipe nem atendimento: é um dono só.

O código é aberto à leitura (**source available**), sob uma licença de uso pessoal; não é software livre no sentido da OSI. Veja [Licença](#licença).

![Página Hoje: aniversários chegando, lembretes e diário recente](docs/screenshots/hoje.png)

| Conversas | Uma pessoa | No celular |
|---|---|---|
| ![Conversa com um áudio transcrito e uma imagem descrita pela IA local](docs/screenshots/conversa.png) | ![Página de uma pessoa](docs/screenshots/pessoa.png) | ![Conversa no celular](docs/screenshots/celular-conversa.png) |

| Componentes | IA local | Modo escuro |
|---|---|---|
| ![Componentes](docs/screenshots/componentes.png) | ![IA local](docs/screenshots/ia.png) | ![Pessoas no modo escuro](docs/screenshots/escuro-pessoas.png) |

As capturas usam dados inventados.

## Estado

**v0.9.** O que existe está descrito abaixo e no [`ROADMAP.md`](ROADMAP.md). Leia isto antes de confiar seus dados a ele:

- Ainda não foi posto à prova no uso diário.
- Nenhuma conexão (WhatsApp, as pontes do Instagram, Messenger, Discord e Telegram, as contas de e-mail, a agenda do iCloud ou a ponte do iCloud) foi testada com uma conta de verdade.
- A pasta portátil é iniciada por teste automático em Linux, Windows e macOS a cada versão. À mão, foi usada uma vez em um Mac com Apple Silicon (v0.9.0); ninguém a usou ainda em Windows nem em Mac Intel.
- A IA local foi testada com o modelo "Leve" em Linux, sem placa de vídeo, e em um Mac com Apple Silicon. As demais opções aparecem na tela como "não testado" (no macOS e no Windows, todas ainda aparecem assim).

## O que ele faz

- **Pessoas:** contatos, grupos, relacionamentos, datas, lembretes de manter contato, diário, busca, duplicatas, lixeira, importação e exportação (vCard e JSON).
- **Conversas:** WhatsApp, Instagram, Messenger, Discord e Telegram, ligadas às pessoas. Texto, arquivos, áudio, reações, edição e exclusão. Não existe "atendimento": a conversa simplesmente existe, por conexão.
- **E-mail** do iCloud e do Gmail, por senha de app.
- **iCloud:** agenda e importação de contatos pelos protocolos oficiais; Lembretes, Notas, Arquivos e Fotos por uma ponte à parte.
- **IA local (opcional):** transcrever áudios e descrever imagens das conversas, no seu computador, sem enviar nada para fora.

## Como usar

Há dois jeitos. Os dois guardam tudo na sua máquina.

### 1. Pasta portátil (Windows, macOS e Linux)

Não instala nada no sistema e não precisa de Docker.

1. Baixe o arquivo do seu sistema em [Releases](https://github.com/n0sd3/philotes/releases/latest): `win-x64.zip`, `macos-arm64.tar.gz` (Apple Silicon), `macos-x64.tar.gz` (Intel) ou `linux-x64.tar.gz`.
2. Descompacte em uma pasta sua (não use uma pasta sincronizada, como OneDrive ou iCloud Drive).
3. Abra o iniciador: `Philotes.cmd` no Windows, `Philotes.command` no macOS, `philotes.sh` no Linux. O navegador abre em `http://127.0.0.1:3777` e pede para criar a sua conta.

O arquivo `LEIA-ME.txt` dentro da pasta explica os avisos que o Windows e o macOS mostram na primeira vez (os executáveis não são assinados) e os requisitos: Windows 10 ou mais novo, macOS 13.5 ou mais novo.

- **Seus dados** ficam na subpasta `data`. Para ter cópia de segurança, copie essa pasta com o Philotes fechado (a subpasta `data/components` pode ficar de fora: é baixada de novo).
- **Para encerrar:** Configurações → Sistema → "Encerrar o Philotes", ou feche a janela do iniciador.
- **Para remover:** apague a pasta. Nada mais fica no computador.
- **Só neste computador:** a pasta portátil atende apenas o próprio computador. Para usar de outros aparelhos, use o Docker.
- **O que não vem nela:** Instagram, Messenger, Discord e Telegram (pedem Docker) e as partes opcionais abaixo, que você instala pela tela.

### 2. Docker (servidor ou computador que fica ligado)

Dois contêineres: o aplicativo e o PostgreSQL. Os passos estão em [Instalação com Docker](#instalação-com-docker).

## Partes opcionais

Em **Configurações → Componentes** ficam as partes que o Philotes não traz de saída. Cada uma se instala e se remove por um botão, sem nenhum passo à mão. Nada é baixado sem você pedir aquele item; cada download tem endereço, tamanho e SHA-256 fixados no código, é conferido antes de ser usado e fica na pasta de dados. Remover apaga a pasta do componente.

| Componente | Para quê | Tamanho | Windows | macOS | Linux |
|---|---|---|---|---|---|
| Motor de IA (llama.cpp) | roda os modelos | 13 a 26 MB | sim | sim | sim |
| Modelo "Leve" (Gemma 4 E2B) | texto, imagem e transcrição; usa cerca de 4 GB de memória | 3,4 GB | sim | sim | sim |
| Modelo "Padrão" (Gemma 4 E4B) | o mesmo, com mais qualidade | 6,0 GB | sim | sim | sim |
| "Igual à instalação do autor" (Bonsai 27B + Whisper) | texto e imagem pelo Bonsai, transcrição pelo Whisper; pede placa de vídeo com 8 GB | 7,2 GB | sim | só o Bonsai | sim |
| Embeddings (EmbeddingGemma) | base para a busca por significado, que ainda é plano | 310 MB | sim | sim | sim |
| `ffmpeg` | converter áudio e vídeo | 56 a 171 MB | sim | não | sim |
| Conector do WhatsApp | o canal WhatsApp (na imagem Docker já vem incluído) | cerca de 190 pacotes | sim | sim | sim |
| Ponte do iCloud | Lembretes, Notas, Arquivos e Fotos | 13 a 16 MB | sim | sim | sim |

- "Sim" quer dizer que existe download para aquele sistema, não que foi testado nele. Tudo foi executado só em Linux x64; nos outros sistemas a tela marca cada item como "não testado".
- No macOS não há `ffmpeg` nem Whisper no catálogo. Áudios do WhatsApp são transcritos mesmo assim (o Philotes os decodifica sozinho); outros formatos pedem um `ffmpeg` instalado no sistema. Veja o [plano](docs/plans/audio-and-video-tools-on-macos.md).
- No Linux, o motor de IA precisa da biblioteca `libgomp` e a ponte do iCloud, da `libdbus-1` (as distribuições de mesa costumam trazê-las). Se faltar, a tela mostra a mensagem do próprio programa.
- O conector do WhatsApp mostra as licenças das bibliotecas dele (entre elas a `libsignal`, GPL-3.0) antes de instalar.
- A ponte do iCloud é outro projeto, com licença própria (GPL-3.0): [n0sd3/philotes-icloud-bridge](https://github.com/n0sd3/philotes-icloud-bridge). O Philotes baixa o binário publicado lá, inicia-o só neste computador e se liga a ele sozinho.

## IA local

Em **Configurações → IA** você escolhe entre desligada, **neste computador** ou **outro servidor**.

- **Neste computador:** escolha um dos três níveis ("Leve", "Padrão" ou "Igual à instalação do autor"); o Philotes instala o que falta e inicia o modelo quando é usado, parando-o depois de 10 minutos sem uso. Cada capacidade tem um botão "Testar".
- **Outro servidor:** o endereço de um servidor compatível com a API da OpenAI que você já tenha (Ollama, llama.cpp, LM Studio) e os nomes dos modelos. Nesse caso os áudios e as imagens que você mandar transcrever ou descrever são enviados a esse servidor.
- **Nas conversas:** uma mensagem de áudio ganha "Transcrever" e uma imagem ganha "Descrever". O texto fica guardado junto da mensagem.

Sem IA instalada, nada muda no resto do Philotes.

## Princípios

- **Privacidade.** Os dados ficam na instância de quem os possui. Não há telemetria.
- **Soberania dos dados.** Cada usuário administra a própria instância e mantém controle exclusivo sobre os próprios dados pessoais.
- **Uso exclusivamente individual.** O Philotes não é um produto, não é vendido e não é oferecido como serviço.

## Ajudar

O que falta está no [`ROADMAP.md`](ROADMAP.md), e cada item tem um plano pronto em [`docs/plans/`](docs/plans/README.md). Como contribuir: [`CONTRIBUTING.md`](CONTRIBUTING.md). Quem rodar a pasta portátil em Windows ou macOS e contar o que viu já ajuda muito.

Como o código é organizado: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). O visual: [`docs/DESIGN.md`](docs/DESIGN.md).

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

Vale também para as conexões opcionais com Instagram, Messenger, Discord e Telegram: elas usam o Synapse e as pontes mautrix, programas sob a **AGPL-3.0** que rodam sem modificação, cada um no próprio contêiner (veja a seção "Instagram, Messenger, Discord e Telegram"). O Philotes não inclui código deles: só conversa com eles pela rede.

### Metadados

Onde um campo de licença for exigido (por exemplo, em `package.json`), o valor é `SEE LICENSE IN LICENSE`. O identificador usado em cabeçalhos e ferramentas é `LicenseRef-Personal-Use-Only-Source-Available-1.0`.

## Instalação com Docker

Você precisa de um computador ou servidor com Docker e Docker Compose. O Philotes roda em dois contêineres: o aplicativo e o banco de dados PostgreSQL. (Para usar sem Docker, veja "Pasta portátil" acima.)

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

**Partes opcionais.** A imagem Docker já traz o conector do WhatsApp e o `ffmpeg`. A IA local e a ponte do iCloud se instalam em Configurações → Componentes, como na pasta portátil, e ficam no volume `app-data`. Quem não quiser as bibliotecas GPL e LGPL do conector na própria imagem encontra em `connectors/whatsapp/README.md` como construí-la sem ele.

**Canal de demonstração.** Para conhecer as telas de conversa sem uma conta de verdade, defina `ENABLE_DEMO_CHANNEL=true` no `.env`: aparece o canal "demo", que responde cada texto com o mesmo texto. Comece uma conversa com o endereço `echo` para ver a resposta na mesma conversa. Deixe `false` no uso normal.

## E-mail

O Philotes lê e envia o e-mail do **iCloud** e do **Gmail** por IMAP e SMTP, com uma **senha de app**. Não precisa instalar nada além do próprio Philotes: adicione a conta em Conexões, na parte "E-mail".

- **A caixa não é copiada.** O Philotes lê as mensagens direto do provedor a cada vez e não guarda nenhuma delas no banco. Guarda só o endereço da conta e a senha de app, criptografada com a `SECRET_KEY`. Se a `SECRET_KEY` mudar, será preciso digitar as senhas de app de novo.
- **iCloud.** Crie uma senha específica de app em [account.apple.com](https://account.apple.com) (Início de sessão e segurança); a conta precisa da autenticação de dois fatores. Use o endereço da caixa (`@icloud.com`, `@me.com` ou `@mac.com`). Trocar a senha da Conta Apple revoga todas as senhas de app.
- **Gmail.** Ative a verificação em duas etapas e crie uma senha de app em [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords). Contas do Google Workspace podem ter a senha de app ou o IMAP bloqueados pelo administrador; nesse caso a conta não entra.
- **Rede.** O servidor precisa alcançar `imap.mail.me.com:993`, `smtp.mail.me.com:587`, `imap.gmail.com:993` e `smtp.gmail.com:465`. Cada conta mantém uma conexão IMAP aberta, e um e-mail novo aparece em cerca de um minuto.
- **Imagens.** As imagens remotas de um e-mail ficam bloqueadas até você pedir para carregá-las; quem enviou o e-mail fica sabendo que você abriu quando elas carregam.

O que esta versão não faz: rascunhos guardados no servidor, editor com formatação (o texto que você escreve vai como texto puro), encaminhar levando os anexos do original, uma lista única com todas as contas, e-mail dentro da busca geral, outros provedores e login pelo Google sem senha de app.

## Calendário e contatos do iCloud

O Philotes fala com o iCloud pelos protocolos oficiais (CalDAV e CardDAV), com uma **senha específica de app**. Adicione a conta em Conexões, na parte "iCloud": o e-mail da Conta Apple e a senha de app, criada em [account.apple.com](https://account.apple.com) (Início de sessão e segurança); a conta precisa da autenticação de dois fatores. É uma conta separada da de e-mail, porque uma Conta Apple pode não ter caixa do iCloud. Trocar a senha da Conta Apple revoga todas as senhas de app, e uma `SECRET_KEY` nova obriga a digitar a senha de app de novo.

- **Agenda.** Os eventos dos seus calendários do iCloud aparecem na página Calendário, junto com as datas e os lembretes do Philotes. Os eventos não são copiados para o banco: são lidos do iCloud a cada vez; o Philotes guarda só quais calendários mostrar e qual recebe os eventos novos. Você pode criar, editar e excluir eventos; **excluir é definitivo** (o iCloud não tem lixeira para eventos) e pede confirmação.
- **O que o Philotes nunca altera na agenda:** convites (eventos com organizador ou participantes), calendários somente leitura e tudo o que ele não entende de um evento criado em outro aparelho (alarmes, anexos, campos da Apple), que é preservado como está.
- **Eventos que se repetem.** Editar ou excluir vale para a **série inteira**, e a tela avisa. Mudar só uma ocorrência, mover um evento de calendário e criar repetições com intervalo ("a cada 2 semanas") ficam para o app da Apple.
- **Contatos: só importação.** Em Importar e exportar, "Contatos do iCloud" lê seus cartões e mostra uma prévia (o que é novo, o que parece duplicado, o que mudou no iCloud desde a última importação); nada é criado antes de você confirmar. **Nada é gravado nem apagado nos seus contatos do iCloud.**
- **Rede.** O servidor precisa alcançar `caldav.icloud.com`, `contacts.icloud.com` e os servidores `*.icloud.com` para onde eles encaminham. A senha só é enviada por HTTPS a endereços `icloud.com`.

O que esta versão não faz: Google Agenda e outros servidores, calendários assinados, convites, alarmes dos eventos como notificações do Philotes, gravar contatos de volta no iCloud e iCloud da China continental. Lembretes, Notas, Arquivos e Fotos não têm protocolo oficial e estão na seção seguinte.

## Lembretes, Notas, Arquivos e Fotos da Apple

A Apple não oferece protocolo oficial para Lembretes, Notas, iCloud Drive e Fotos. O Philotes só chega a eles por meio da **ponte do iCloud**: um programa separado, com licença própria (GPL-3.0), que **não faz parte do Philotes nem vem com ele** ([n0sd3/philotes-icloud-bridge](https://github.com/n0sd3/philotes-icloud-bridge)). Desde a v0.9 ela pode ser instalada em Configurações → Componentes: o Philotes baixa o binário publicado da ponte, inicia-o só neste computador e se liga a ele sozinho, sem que você digite endereço nem token (uma ligação digitada à mão para uma ponte à parte continua valendo e nunca é substituída). Sem a ponte, o resto do Philotes funciona igual, e as páginas Notas, Arquivos e Fotos e essa parte de Conexões só explicam que é preciso ligar uma ponte.

Leia antes de usar:

- **É um acesso não oficial, com a senha principal da Conta Apple.** Diferente da agenda (senha de app, protocolo oficial), a ponte entra no iCloud como o site icloud.com faria: com o e-mail, a senha da Conta Apple e o código de dois fatores. A Apple pode mudar ou bloquear esse acesso a qualquer momento.
- **A senha não fica no Philotes.** Ela passa pelo Philotes até a ponte só no pedido de login; o Philotes não a grava no banco, nos logs nem no armazenamento do navegador. O gerenciador de senhas do seu navegador é outra coisa: se ele oferecer para salvar essa senha, recuse. Sirva o Philotes por HTTPS se o acessar de fora da sua máquina, senão a senha viaja em texto puro até ele.
- **A sessão expira** depois de alguns dias, e é preciso entrar de novo (em geral sem novo código). Contas com Proteção Avançada de Dados não são suportadas.

Como ligar: se você instalou a ponte em Configurações → Componentes, ela já está ligada; em Conexões, "Lembretes, Notas, Arquivos e Fotos da Apple", só falta entrar com a Conta Apple. Se você roda a ponte à parte (em outro computador ou em contêiner próprio), informe ali o endereço da ponte, o token dela (o `BRIDGE_TOKEN`) e a sua senha do Philotes, depois entre com a Conta Apple. A senha do Philotes é pedida toda vez que a ligação é gravada, para que ninguém com uma sessão roubada consiga apontar o login da Apple para outro servidor. O Philotes precisa alcançar a ponte pela rede; `http` simples só é aceito para endereço de rede privada ou nome de contêiner, e fora disso só `https`. Use uma ponte só para o Philotes: se a sessão da ponte pertencer a outro programa, o Philotes mostra "pertence a outro programa" e não mexe nela. Uma sessão criada pela linha de comando da ponte só é aceita se a ponte tiver sido iniciada com `BRIDGE_OWNER=999999`.

- **Lembretes** (página Lembretes, aba "Lembretes da Apple"): ver as listas, criar, editar, concluir, reabrir e excluir. Excluir manda para os Apagados Recentemente da Apple e pede confirmação. Antes de excluir, o Philotes confere se o lembrete mudou em outro aparelho; uma mudança que chegue no instante entre a conferência e a exclusão não é percebida (a ponte não aceita versão na exclusão), e o lembrete continua recuperável nos Apagados. As alterações são entregues à Apple pela ponte logo depois; se a Apple recusar alguma, a tela mostra quantas.
- **Notas** (menu Mais): pastas, busca e leitura; criar nota em texto simples, mover de pasta, mandar para os Apagados Recentemente e restaurar. Notas bloqueadas ou compartilhadas são só para leitura.
- **Nada é guardado no banco do Philotes** (só o endereço e o token da ponte) e **nada é apagado em definitivo** na Apple.
- **Sair da Apple** pela tela faz a ponte apagar a cópia local dela; alterações que ainda não chegaram à Apple se perdem, e a tela avisa quantas são.

O que esta versão não faz: editar o texto de uma nota existente, anexos, criar ou renomear pastas, mudar subtarefas e a sinalização de um lembrete, sincronizar os Lembretes da Apple com os lembretes do próprio Philotes.

### Arquivos (iCloud Drive) e Fotos

Pela mesma ponte e com o mesmo login, o menu Mais ganha duas páginas (a ponte precisa ser de uma versão que já ofereça Drive e Fotos):

- **Arquivos**: navegar pelas pastas do iCloud Drive, ver os Recentes, os Apagados recentemente e o espaço usado; baixar um arquivo; criar pasta, renomear, mover, mandar para os Apagados recentemente (com confirmação) e restaurar; enviar arquivos de até 50 MB para a pasta aberta.
- **Fotos**: a biblioteca por mês, os álbuns e um visor com download do original. É só leitura: o Philotes não envia, não altera e não apaga fotos. Vídeos e Live Photos aparecem como imagem parada e podem ser baixados.
- **Nada fica guardado no Philotes.** Arquivos e imagens passam por ele em fluxo, da ponte até o navegador, sem cópia em disco, e o navegador é instruído a não guardar as imagens em cache (por isso a grade recarrega ao voltar à página).
- **Só imagens abrem na página** (JPEG, PNG, GIF, WebP, AVIF, HEIC). Todo o resto, inclusive SVG e HTML, é sempre baixado como arquivo, com o nome limpo de caracteres enganosos. Downloads vão até 4 GB.
- **Com a sessão da Apple expirada** continuam visíveis a lista de fotos, as miniaturas que a ponte já tinha e as pastas já abertas; downloads, fotos em tamanho cheio e qualquer alteração pedem uma sessão ativa.
- **Quando a Apple não confirma** uma alteração ou um envio, a tela diz que pode ter sido feito e relê a pasta, em vez de afirmar que falhou. A ponte não aceita chave de repetição: criar pasta e enviar arquivo nunca substituem um nome que já existe, e é isso que torna seguro tentar de novo.
- **Se houver um proxy na frente do Philotes** (nginx, Caddy, Traefik): limite de corpo de pelo menos 50 MB, sem armazenar em disco o pedido nem a resposta (senão o progresso do envio mente e os downloads deixam de ser em fluxo), e tempo de leitura e envio de pelo menos 15 minutos para envios e 1 hora para downloads grandes.

O que esta parte não faz: apagar em definitivo, ações em lote, enviar pastas, pré-visualizar documentos (PDF, planilhas), tocar vídeos na página, enviar ou apagar fotos, álbuns e pastas compartilhados além do que a ponte já mostra.

## Instagram, Messenger, Discord e Telegram

Opcional. Essas quatro redes chegam ao Philotes por um servidor [Matrix](https://matrix.org) próprio (o Synapse) e por uma "ponte" mautrix para cada rede. A ponte entra na sua conta da rede como se fosse mais um aparelho seu e entrega as conversas ao Synapse; o Philotes lê e envia mensagens pelo Synapse como um cliente Matrix comum.

### O que roda onde

- **Contêineres:** `synapse` e uma ponte por rede ligada (`mautrix-instagram`, `mautrix-messenger`, `mautrix-discord`, `mautrix-telegram`), descritos em `docker-compose.bridges.yml`. Só sobem as pontes das redes que você configurou.
- **Rede:** tudo fala pela rede interna do Docker Compose; nenhuma porta é aberta no computador. O Synapse não federa (não conversa com outros servidores Matrix) e não aceita cadastro: só o Philotes cria contas nele, com um segredo compartilhado, uma conta por conexão.
- **Dados:** os bancos `synapse` e `mautrix_<rede>` ficam no mesmo PostgreSQL do Philotes, com um usuário próprio (`philotes_matrix`) que não enxerga o banco do Philotes. Configurações, chaves e arquivos ficam nos volumes `synapse-data` e `mautrix-<rede>-data`. As sessões das suas contas nas redes ficam nas pontes, não no Philotes.

### Licença

O Synapse (Element) e as pontes mautrix (Discord, Meta e Telegram) são software livre sob a **AGPL-3.0**. Eles rodam **sem modificação**, a partir das imagens oficiais, cada um no próprio contêiner; o Philotes não inclui código deles e só se comunica com eles pela rede. O código-fonte está em [element-hq/synapse](https://github.com/element-hq/synapse), [mautrix/meta](https://github.com/mautrix/meta), [mautrix/discord](https://github.com/mautrix/discord) e [mautrix/telegram](https://github.com/mautrix/telegram). As versões usadas estão fixadas em `docker-compose.bridges.yml` e listadas em `THIRD_PARTY_LICENSES.md`.

### Risco: termos de uso das redes

As pontes são **clientes não oficiais**. A Meta (Instagram e Messenger) não permite clientes não oficiais, e o Discord proíbe automatizar contas de usuário. A rede pode pedir nova verificação, bloquear temporariamente ou suspender a conta que você conectar. O Telegram permite clientes de terceiros, mas pede que cada um use a própria chave de aplicativo. Use por sua conta e risco, de preferência com contas que você aceite arriscar.

### Instalar

Antes, faça a instalação básica (seção "Instalação com Docker"): o `.env` precisa ter `DB_PASSWORD` e `SECRET_KEY`.

1. **Para o Telegram (só se for usar):** entre em [my.telegram.org](https://my.telegram.org), abra "API development tools" e crie um aplicativo (qualquer nome). Copie o `api_id` e o `api_hash` para o `.env`:

   ```bash
   MATRIX_TELEGRAM_API_ID=1234567
   MATRIX_TELEGRAM_API_HASH=0123456789abcdef0123456789abcdef
   ```

   Se faltarem, o script pergunta (ou, sem terminal, pula o Telegram e avisa).

2. **Prepare as redes que você quer**, na pasta do Philotes:

   ```bash
   tools/bridges-setup.sh instagram discord
   ```

   As redes são `instagram`, `messenger`, `discord` e `telegram`. O script cria os segredos no `.env` (sem mostrá-los), os bancos, a configuração do Synapse e a de cada ponte. Pode rodá-lo de novo quantas vezes quiser: ele só cria o que falta e nunca muda o que já existe. Para acrescentar uma rede depois, rode-o só com ela (`tools/bridges-setup.sh telegram`).

   Ele também acrescenta ao `.env` as linhas `COMPOSE_FILE`, `COMPOSE_PROFILES` e `MATRIX_CHANNELS`: a partir daí, `docker compose` já usa os dois arquivos e só as redes preparadas.

3. **Suba tudo:**

   ```bash
   docker compose up -d
   docker compose ps
   ```

   Em um ou dois minutos, `synapse` e as pontes aparecem como `healthy`.

4. **No Philotes**, em Conexões, crie uma conexão da rede, inicie-a e entre na sua conta pela janela que se abre: QR code (Discord e Telegram), telefone e código (Telegram) ou cookies do navegador (Instagram e Messenger), conforme a rede oferecer. Cada conexão é uma conta da rede.

O `.env` passa a guardar mais segredos: deixe-o legível só por você (o script já grava com permissão `600`). Inclua os volumes `synapse-data` e `mautrix-<rede>-data` e o próprio `.env` nas cópias de segurança, junto com `db-data`: sem os segredos do `.env`, os dados guardados não abrem. Se a `SECRET_KEY` mudar, as conexões dessas redes param com erro de autenticação: apague-as e crie de novo.

### Remover

Antes de tirar uma rede, apague no Philotes as conexões dela: assim a ponte sai da sua conta na rede. Rode os comandos na pasta do Philotes e só edite o `.env` no fim: enquanto isso, o `COMPOSE_PROFILES=...` na frente de cada comando liga todas as redes, para o Compose enxergar a ponte que vai sair. Os volumes levam o nome da pasta como prefixo (por padrão `philotes_`); confira com `docker volume ls`.

**Uma rede** (exemplo: `discord`; se for a última que resta, siga "Tudo"):

```bash
P=instagram,messenger,discord,telegram
COMPOSE_PROFILES=$P docker compose rm -sf mautrix-discord
COMPOSE_PROFILES=$P docker compose run --rm --no-deps --entrypoint rm synapse -f /data/appservices/discord.yaml
# opcional, apaga os dados da ponte:
COMPOSE_PROFILES=$P docker compose exec db dropdb -U philotes --if-exists mautrix_discord
docker volume rm philotes_mautrix-discord-data
```

Depois tire `discord` de `MATRIX_CHANNELS` e de `COMPOSE_PROFILES` no `.env` e aplique:

```bash
docker compose up -d
docker compose restart synapse
```

**Tudo:**

```bash
P=instagram,messenger,discord,telegram
COMPOSE_PROFILES=$P docker compose rm -sf synapse mautrix-instagram mautrix-messenger mautrix-discord mautrix-telegram
# opcional, apaga os dados:
for d in synapse mautrix_instagram mautrix_messenger mautrix_discord mautrix_telegram; do
  COMPOSE_PROFILES=$P docker compose exec db dropdb -U philotes --if-exists "$d"
done
COMPOSE_PROFILES=$P docker compose exec db psql -U philotes -d postgres -c 'DROP ROLE IF EXISTS philotes_matrix'
docker volume rm philotes_synapse-data philotes_mautrix-instagram-data philotes_mautrix-messenger-data philotes_mautrix-discord-data philotes_mautrix-telegram-data
```

`docker volume rm` reclama dos volumes que nunca existiram; pode ignorar. Depois tire do `.env` as linhas `COMPOSE_FILE`, `COMPOSE_PROFILES` e `MATRIX_CHANNELS` e rode `docker compose up -d`: o Philotes volta a funcionar sem essas redes.

Se você apagou os dados (o passo opcional), tire também as outras linhas `MATRIX_*`. Se guardou os dados para voltar depois, **mantenha essas linhas**: os bancos e volumes guardados só abrem com os mesmos segredos, e o script de instalação geraria outros.

### O que não é suportado

- Importar o histórico antigo das conversas: só chegam as mensagens a partir da conexão.
- Conversas com criptografia de ponta a ponta nas pontes (são descartadas e registradas no log).
- "Double puppeting", APIs oficiais da Meta e tokens de bot (Discord e Telegram).
- Uma sessão encerrada pela própria rede (senha trocada, por exemplo) só é percebida quando a conexão reinicia.
- Apagar uma conexão deixa a conta Matrix dela no Synapse.
