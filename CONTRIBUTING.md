# Como contribuir

O Philotes é um projeto pessoal publicado com o código aberto à leitura ("source available", veja o [`LICENSE`](LICENSE): não é uma licença de software livre). Ajuda é bem-vinda: há planos prontos esperando alguém.

## Por onde começar

1. Leia o [`ROADMAP.md`](ROADMAP.md) para ver o que existe e o que falta.
2. Escolha um plano em [`docs/plans/`](docs/plans/README.md). Cada plano diz o que o código faz hoje, o menor caminho que resolve, o que o dono precisa decidir e como conferir.
3. **Abra uma issue antes de escrever código**, dizendo qual plano vai pegar. Vários planos terminam em perguntas que só o dono responde.
4. Mande mudanças pequenas: um passo do plano por pull request.

Relatos de quem rodou a pasta portátil em Windows ou macOS valem tanto quanto código: a lista do que conferir está em [`packaging/NOTES.md`](packaging/NOTES.md).

## Regras do projeto

As regras completas estão no começo de [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). As que mais pegam:

- **Um dono só.** Não há empresas, equipes, papéis nem atendimentos: uma conversa simplesmente existe, por conexão.
- **Nenhum código copiado de outro projeto.** Dependência nova só com licença permissiva (MIT, Apache-2.0, BSD, ISC), com versão exata e registrada em `THIRD_PARTY_LICENSES.md`. O que for GPL fica como componente à parte, baixado pelo próprio usuário, nunca embutido.
- **Tudo que é opcional se instala e se remove sozinho, pela tela**, e funciona nos dois modos de instalação (Docker com PostgreSQL e pasta portátil com banco embutido), ou diz claramente por que não.
- **Privacidade.** Nada de dado pessoal em log, teste ou exemplo; segredo só selado.
- **Aparência é decisão do dono.** Mudança no que se vê vai como proposta, com capturas de tela, e espera aprovação. Texto de tela é português do Brasil, pelo i18n.
- **Documentação junto.** Mudou o que `docs/ARCHITECTURE.md` ou o `README.md` dizem? Atualize no mesmo pull request.

## Como rodar as verificações

Tudo passa por `tools/check.sh` (um contêiner com limites; nunca `npm`, `tsc` ou `vitest` direto):

```bash
tools/check.sh install
tools/check.sh typecheck
tools/check.sh lint
tools/check.sh test-server            # PostgreSQL descartável
tools/check.sh test-server-embedded   # banco embutido
tools/check.sh test-web
tools/check.sh build
tools/portable.sh linux-x64 && packaging/verify-linux.sh   # a pasta portátil
```

Precisa de Docker. O script reserva os núcleos 4 a 7 e 4 GB; em máquina menor, ajuste com `PHILOTES_CHECK_CPUSET=0-3` e `PHILOTES_CHECK_MEM=3g`.

O GitHub Actions repete isso a cada push e ainda inicia a pasta portátil em Linux, Windows e macOS (`.github/workflows/build.yml`).

## Licença das contribuições

Pela Seção 5 do [`LICENSE`](LICENSE), você continua dono do que contribui e, ao enviar a contribuição ao projeto original, concede ao licenciante uma licença perpétua, mundial, não exclusiva, gratuita e irrevogável para usá-la, modificá-la, publicá-la e distribuí-la como parte do software, sob esta licença ou versões futuras que mantenham as restrições da Seção 3. Você declara ter o direito de fazer essa concessão. O licenciante não é obrigado a aceitar nenhuma contribuição. Vale o texto do `LICENSE`, não este resumo.

## Segurança

Achou uma falha de segurança? Não abra issue pública: use o relato privado de vulnerabilidades do GitHub neste repositório.
