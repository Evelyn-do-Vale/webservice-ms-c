# WS-11 · MS-C — WebSocket

Microserviço **MS-C** do projeto **WS-11 — API de Reconhecimento Óptico de Caracteres**.
Web Services · 4º semestre · CST em Análise e Desenvolvimento de Sistemas · IFRO Campus Vilhena · 2026/2.

| | |
|---|---|
| **RFP de referência** | [WS-11 — API de Reconhecimento Óptico de Caracteres](docs/RFP.md) |
| **Microserviço** | MS-C — WebSocket |
| **Tecnologias** | Node.js · `ws` · Prisma/PostgreSQL · BetterAuth (só validação) |
| **Eixo do projeto** | Processamento assíncrono |
| **Repositórios do projeto** | [`ms-a-rest`](../ms-a-rest) · [`ms-b-graphql`](../ms-b-graphql) · `ms-c-websocket` (este) |

> O RFP descreve **o que** o serviço deve fazer, não **como**. As decisões de projeto estão
> justificadas na seção "Decisões de projeto" abaixo.

**Responsabilidade deste repositório:** transmitir o progresso das tarefas página a página, com o
texto reconhecido conforme fica pronto, sem o cliente precisar consultar. Lê o **mesmo Postgres** do
MS-A (que cria as tarefas e roda as migrations) e **nunca escreve** no domínio.

## Como executar

**Isolado** (sobe o próprio Postgres e aplica as migrations):

```bash
cp .env.example .env        # BETTER_AUTH_SECRET deve ser igual ao do MS-A
docker compose up --build   # Postgres (porta 5434) + migrations + MS-C
```

O banco sobe vazio: quem cria usuários, chaves e tarefas é o MS-A. Para demonstrar o MS-C **sozinho**
(cada serviço é avaliado isoladamente), há um simulador que faz o papel do MS-A: cria usuários, chaves
e uma tarefa e vai concluindo as páginas aos poucos. Ele **não faz parte do serviço**.

```bash
# outro terminal, com o MS-C isolado no ar (do lado de fora do Docker o banco está na porta 5434)
DATABASE_URL="postgresql://ws11:ws11@localhost:5434/ws11_ocr?schema=public" npm run simular
```

O simulador imprime as chaves, o id da tarefa e os comandos do cliente de demonstração. Com o papel
`revisor` dá para ver os quatro canais; com a outra chave, a recusa por posse e por papel.

**Integrado ao MS-A** (mesmo banco, sem migrations aqui):

```bash
# .env: DATABASE_URL igual ao do MS-A (…@localhost:5432/ws11_ocr)
npm install
npx prisma generate          # NÃO rode migrate: o MS-A já criou as tabelas
npm run dev
```

| Item | Onde |
|---|---|
| WebSocket | `ws://localhost:3002` |
| Saúde | `GET http://localhost:3002/saude` |
| Cliente de demonstração | `node scripts/cliente.mjs <chave> <canal>` (veja "Demonstração sem interface") |
| Simulador de processamento | `npm run simular` (só para demonstrar o MS-C isolado) |

`prisma/schema.prisma` e `prisma/migrations` são **cópias** das do MS-A. Variáveis: `.env.example`.

## Demonstração sem interface (seção 7.2)

```bash
# 1) com um cliente de linha de comando (wscat)
npx wscat -c ws://localhost:3002 -H "Authorization: Bearer <chave-de-api>"
> {"acao":"inscrever","canal":"tarefa:<id-da-tarefa>"}

# 2) com o cliente de teste do projeto: reconecta sozinho e pede só o que perdeu
node scripts/cliente.mjs <chave-de-api> tarefa:<id> cliente:<id-do-dono> andamento
```

Para ver progresso ao vivo: inscreva-se na tarefa e, em outro terminal, crie a tarefa no MS-A
(arquivos com `__lento__` no nome dão tempo de acompanhar). Sessão por cookie também funciona:
`-H "Cookie: better-auth.session_token=..."`.

## Protocolo

Cliente → servidor (JSON): `{"acao":"inscrever","canal":"...","apos":N}` · `{"acao":"cancelar","canal":"..."}` · `{"acao":"ping"}`.

| Canal | Conteúdo | Quem pode |
|---|---|---|
| `tarefa:{id}` | etapa, página em processamento, texto e confiança de cada página concluída, conclusão ou erro | dono da tarefa |
| `cliente:{id}` | todos os eventos das tarefas do cliente (painel) | o próprio cliente |
| `andamento` | tarefas pendentes/em processamento e ritmo de páginas | o próprio cliente |
| `revisao:{id}` | campos que entraram (ou saíram) da esteira de revisão humana | papel `revisor`, só do próprio cliente |

Servidor → cliente: `conectado`, `inscrito`, `inscricao_cancelada`, `pong`, `erro` (com `codigo`),
`encerrado`, e os eventos de domínio: `tarefa.estado` (estado consolidado ao inscrever),
`tarefa.pagina_concluida` (formato do exemplo da seção 7.1), `tarefa.pendente|iniciada|concluida|
revisao_pendente|falhou|expirada|cancelada`, `cliente.estado`, `andamento.atualizado`,
`revisao.fila|campo_pendente|campo_resolvido`.

Códigos de `erro`: `mensagem_invalida`, `acao_desconhecida`, `canal_invalido`, `canal_inexistente`,
`proibido`, `limite_de_canais`, `indisponivel`.

## Autenticação e autorização

- **No handshake:** a credencial (chave `Authorization: Bearer` ou cookie de sessão) é validada **antes
  do upgrade**. Sem credencial válida o cliente recebe `401` HTTP e nenhuma conexão WebSocket existe.
- **Por canal:** posse e papel são checagens independentes. Canal de recurso alheio responde
  `canal_inexistente` (não revela que existe, como o 404 do REST); `revisao:` sem o papel responde `proibido`.
- **Revogação:** a cada `WS_REVALIDAR_MS` (3 s) a credencial de cada conexão aberta é conferida de novo.
  Chave revogada ou sessão encerrada derruba a conexão com o código de fechamento `4401`.

## Reconexão

Ao inscrever-se em `tarefa:{id}`, o servidor envia `tarefa.estado` com o progresso consolidado e as
páginas já concluídas **lidas do banco**, então vale também depois de uma queda do cliente ou do MS-C.
Com `"apos": N` o cliente pede só as páginas depois da N-ésima (a última que viu).

## Decisões de projeto

- **Sem fila (seção 8.1):** o MS-A não conhece o MS-C. A cada `WS_POLL_MS` (1 s) um *observador* lê no
  Postgres **só o que há alguém ouvindo**, compara com a foto anterior e publica as diferenças. O
  processamento não depende de haver conectados, e o estado continua consultável.
- **Páginas antes da transição:** `tarefa.concluida` (etc.) só sai depois das `pagina_concluida` que a
  antecedem. A entrega é **pelo menos uma vez**: uma página pode vir no snapshot e de novo ao vivo;
  `pagina` permite deduplicar.
- **Uma mensagem por vez em cada conexão:** várias inscrições enviadas em sequência passariam todas
  pela conferência do limite de canais antes de qualquer uma ser gravada.
- **Injeção de dependências:** `criarServidor` recebe a identidade e a fonte de dados; só
  `eventos/fonte-prisma.ts` e `lib/identidade-prisma.ts` conhecem o Prisma. É o que permite testar o
  protocolo inteiro sem banco.

## Testes

`npm test` sobe o servidor real com identidade e banco **falsos** e cobre: recusa no handshake,
autorização por canal, estado consolidado, eventos ao vivo, reconexão com `apos`, fila de revisão,
andamento, limite de canais, ordenação de mensagens e revogação. **Não** exercita o Prisma nem o
BetterAuth reais: isso é validado rodando contra o MS-A.

## Limitações conhecidas

- `andamento` é escopado ao cliente autenticado (o RFP diz "no serviço"): contagens globais revelariam
  a carga de outros clientes.
- No painel `cliente:{id}`, eventos de página dentro do primeiro intervalo de varredura após a inscrição
  podem não chegar; o estado consolidado vem no snapshot.
- Com várias instâncias do MS-C, cada uma varre o banco por conta própria. O custo de ler as páginas
  cresce com o tamanho do documento (o texto é lido sempre que o contador de páginas muda).

## Estrutura

```
src/
  main.ts                    # ponto de entrada (Prisma + BetterAuth reais)
  servidor.ts                # HTTP + WebSocket, handshake, revalidação, heartbeat
  hub.ts                     # conexões, inscrições, autorização, entrega
  canais.ts                  # formato e autorização dos canais
  eventos/
    mensagens.ts             # montagem das mensagens e transições de estado
    observador.ts            # varredura do banco -> eventos
    fonte-prisma.ts          # leitura do banco (única que usa Prisma)
  lib/                       # auth (validação), chaves, cliente Prisma, identidade-prisma
scripts/cliente.mjs          # cliente de demonstração com reconexão
scripts/simular.ts           # simula o processamento do MS-A (só demonstração isolada)
test/protocolo.test.ts
prisma/                      # schema e migrations (cópias do MS-A)
```

---

RFP WS-11 · API de Reconhecimento Óptico de Caracteres · Web Services (WS) — 4º semestre · CST em Análise e Desenvolvimento de Sistemas · IFRO Campus Vilhena · período letivo 2026/2
