# Roadmap

O Philotes é um CRM pessoal, de um dono só, com o código aberto à leitura ("source available"; veja o [`LICENSE`](LICENSE)). Este arquivo diz o que já existe, o que falta para confiar nele no dia a dia e o que vem depois. Cada item que falta tem um plano pronto em [`docs/plans/`](docs/plans/README.md), escrito para que outra pessoa possa pegá-lo. Como ajudar: [`CONTRIBUTING.md`](CONTRIBUTING.md).

## O que já existe

| Versão | O que trouxe |
|---|---|
| 0.1 | Pessoas, grupos, relacionamentos, datas e lembretes, diário, busca, lixeira, duplicatas, importação e exportação (vCard e JSON) |
| 0.2 | O visual (claro e escuro, celular e computador) e as conversas: conexões, mensagens de texto, arquivos e áudio, reações, edição e exclusão. Conector do WhatsApp |
| 0.3 | Instagram, Messenger, Discord e Telegram, por um servidor Matrix e pontes que rodam à parte (só com Docker) |
| 0.4 | E-mail do iCloud e do Gmail, por senha de app |
| 0.5 | Agenda do iCloud (CalDAV) e importação dos contatos do iCloud (CardDAV) |
| 0.6 | Lembretes e Notas da Apple, pela ponte do iCloud |
| 0.7 | Arquivos (iCloud Drive) e Fotos, pela mesma ponte |
| 0.8 | Roda sem Docker: banco embutido e pasta portátil para Windows, macOS e Linux |
| 0.9 | Partes opcionais que se instalam e se removem pela tela: IA local (texto, imagem, transcrição, embeddings), `ffmpeg`, conector do WhatsApp e ponte do iCloud |

## Antes de chamar de 1.0

O que falta aqui não é função nova: é prova. Quase tudo foi testado só por testes automáticos e em Linux.

| O que falta | Plano |
|---|---|
| Rodar a pasta portátil à mão em Windows e em um Mac Intel (em Apple Silicon já foi feito uma vez; falta anotar o texto exato dos avisos do macOS) | [portable-on-windows-and-macos](docs/plans/portable-on-windows-and-macos.md) |
| Testar cada conexão com uma conta real: WhatsApp, as pontes Matrix, e-mail, agenda e a ponte do iCloud | o que cada conexão pede está no [`README.md`](README.md); o roteiro do WhatsApp, em [`connectors/whatsapp/README.md`](connectors/whatsapp/README.md) |
| Testar as partes marcadas "não testado": versões com GPU, modelos maiores, whisper | [gpu-builds-and-bigger-models](docs/plans/gpu-builds-and-bigger-models.md) |
| Áudio e vídeo no macOS, onde o `ffmpeg` e o whisper não têm download no catálogo | [audio-and-video-tools-on-macos](docs/plans/audio-and-video-tools-on-macos.md) |
| Cópia de segurança e restauração por um clique; mudar do banco embutido para o PostgreSQL e de volta | [backup-restore-and-moving-between-databases](docs/plans/backup-restore-and-moving-between-databases.md) |
| Avisar quando um componente tem versão nova e limpar a antiga | [component-updates](docs/plans/component-updates.md) |
| Assinatura dos executáveis (para o Windows e o macOS não avisarem) | [code-signing](docs/plans/code-signing.md) |
| Dizer com clareza, na pasta portátil, que Instagram, Messenger, Discord e Telegram pedem Docker | [matrix-without-docker](docs/plans/matrix-without-docker.md) |
| Tirar o banco embutido da linha principal do servidor, com medição | [embedded-database-off-the-main-thread](docs/plans/embedded-database-off-the-main-thread.md) |

## Depois

Funções que o dono quer e que ainda não começaram. A ordem não é promessa.

| Função | Plano |
|---|---|
| Busca por significado (usa os embeddings que a v0.9 já instala) | [semantic-search](docs/plans/semantic-search.md) |
| Assistente que responde sobre os seus dados e rascunha mensagens, sem nunca enviar sozinho | [assistant](docs/plans/assistant.md) |
| Automação: regras, agendamentos e acompanhamentos que enviam mensagens | [automation](docs/plans/automation.md) |
| Pix: gerar o código "copia e cola" e o QR dentro da conversa | [pix](docs/plans/pix.md) |
| Editar o texto de uma nota da Apple | [apple-notes-editing](docs/plans/apple-notes-editing.md) |
| Telegram: informar as chaves e ligar a ponte pela tela | [telegram](docs/plans/telegram.md) |
| Chamadas de voz pelo WhatsApp (viabilidade ainda não verificada) | [voice-calls](docs/plans/voice-calls.md) |
| Deixar um agente externo usar a sua própria conexão do WhatsApp | [hermes-agent](docs/plans/hermes-agent.md) |
| Mostrar o Blinko (notas) dentro do Philotes | [blinko](docs/plans/blinko.md) |

Sem plano escrito ainda: tarefas, sincronização de contatos nos dois sentidos, autenticação em dois fatores, tokens de API, modo offline, grafo de relacionamentos, mapa, presentes e empréstimos.

## O que não vai entrar

- Mais de um dono por instância, equipes, papéis, empresas ou atendimento. Uma conversa simplesmente existe, por conexão.
- Hospedagem para terceiros, venda ou oferta como serviço (a licença proíbe).
- Telemetria ou qualquer envio de dados que o dono não tenha configurado.
