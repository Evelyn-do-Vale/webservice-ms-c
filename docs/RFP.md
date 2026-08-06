# RFP WS-11 — API de Reconhecimento Óptico de Caracteres

Extração de texto de imagens e documentos digitalizados · Produto SaaS técnico composto por três microserviços

> Documento de referência do projeto **WS-11** — Web Services 2026/2 · IFRO Campus Vilhena.
> Convertido do RFP original em HTML; em caso de divergência, vale o documento entregue em aula.

---

> **Sobre este documento**
>
> Este RFP descreve **o que** o serviço deve fazer, não **como** implementar. As decisões de projeto — modelagem, organização de camadas, bibliotecas auxiliares — são responsabilidade de quem desenvolve e fazem parte da avaliação.

## 1. Contexto e problema

Um escritório de contabilidade recebe todo mês milhares de notas fiscais, comprovantes e recibos — alguns em PDF nativo, a maioria como foto tirada de celular, torta, com sombra e dedo no canto. Uma financeira precisa ler CNH e comprovante de residência para abrir cadastro. Um hospital digitaliza prontuários antigos. Todos precisam da mesma coisa: transformar imagem em **texto e campos estruturados**, com uma indicação honesta de quanto se pode confiar em cada valor lido.

A dificuldade central é que **reconhecimento óptico é caro e lento**. Processar um lote de trezentas páginas digitalizadas, aplicar correção de inclinação, binarizar, segmentar regiões e reconhecer caracteres consome segundos ou minutos por página. Nada disso cabe no tempo de uma requisição HTTP: o cliente receberia timeout, e o pior — se o servidor reiniciasse no meio, o trabalho estaria perdido sem deixar rastro. O serviço precisa aceitar o pedido, devolver imediatamente um identificador e processar em segundo plano, resistindo a falhas.

Há ainda um agravante: OCR **erra**, e erra de forma silenciosa. Um "0" vira "O", um "1" vira "l", um CNPJ sai com um dígito trocado. Devolver apenas o texto extraído, sem informar o nível de confiança por campo e sem permitir que campos duvidosos sejam revisados por uma pessoa, transforma um erro de leitura em um erro de negócio irreversível.

## 2. Objetivo do serviço

Construir uma **API de extração de texto e dados estruturados** consumida por outros sistemas (B2B). O cliente envia imagens ou documentos digitalizados, escolhe o idioma e o modelo de extração, acompanha o progresso e recupera texto bruto, blocos posicionados e campos estruturados com confiança — sem nunca manter uma conexão HTTP aberta esperando.

### Operações e recursos centrais

| Recurso / operação | Descrição | Entrada → Saída |
|---|---|---|
| `documento` | Arquivo enviado (imagem ou PDF digitalizado), decomposto em páginas | arquivo → N páginas |
| `extrair_texto` | Reconhecimento de texto corrido, com blocos, linhas e palavras posicionados por coordenada | página → texto + blocos |
| `extrair_campos` | Extração guiada por gabarito: cada campo do gabarito recebe valor e confiança própria | página + gabarito → JSON de campos |
| `detectar_tabela` | Identificação de estruturas tabulares, devolvendo linhas e colunas | página → matriz de células |
| `pre_processar` | Correção de inclinação, recorte de bordas, remoção de ruído e binarização antes do reconhecimento | página → página tratada |
| `classificar` | Identificação automática do tipo de documento para escolher o gabarito adequado | página → tipo + confiança |
| `revisar` | Correção humana de campos abaixo do limiar de confiança, preservando o valor original | campo → campo revisado |

> **Escopo do reconhecimento**
>
> Bibliotecas e motores de OCR podem ser usados livremente — implementar reconhecimento óptico do zero não é o objetivo da disciplina, e um motor simulado com atraso artificial e confiança sintética é aceitável desde que declarado. O que está sendo avaliado é a **arquitetura do serviço em volta**: execução fora do ciclo da requisição, retentativa, estado, notificação, documentação e contrato.

## 3. Arquitetura

A solução é composta por **três microserviços independentes**, cada um responsável por uma fatia do produto e por um conjunto de tecnologias da ementa. Eles compartilham o domínio, mas sobem, são testados e são avaliados separadamente.

| Serviço | Tecnologias | Responsabilidade |
|---|---|---|
| **MS-A** | REST Open-API BetterAuth | Porta de entrada: recebe documentos, cria tarefas de extração, entrega texto e campos. Documentado em Swagger. |
| **MS-B** | GraphQL Webhooks | Consulta flexível de resultados, confiança por campo e histórico de extrações; notificação de sistemas externos ao término de cada tarefa. |
| **MS-C** | WebSocket | Transmite o progresso página a página e o texto reconhecido conforme fica pronto, sem esperar a tarefa inteira. |

## 4. MS-A — API REST documentada em Open-API

Serviço principal. Expõe a API pública do produto, persiste em banco relacional via Prisma e é integralmente documentado em Open-API, com Swagger UI navegável.

### 4.1 Endpoints mínimos

| Método | Rota | Descrição |
|---|---|---|
| POST | `/v1/documentos` | Envia imagem ou PDF digitalizado e recebe o identificador do documento |
| GET | `/v1/documentos/:id` | Metadados: tipo MIME, resolução, número de páginas, tipo classificado |
| GET | `/v1/documentos/:id/paginas` | Lista de páginas com dimensões, estado de processamento e confiança média |
| DELETE | `/v1/documentos/:id` | Remove o documento, suas páginas e resultados derivados |
| POST | `/v1/tarefas` | Cria uma tarefa de extração informando documentos, idioma e gabarito — responde `202` |
| GET | `/v1/tarefas` | Lista tarefas do cliente autenticado, com paginação por cursor e filtro por estado e período |
| GET | `/v1/tarefas/:id` | Estado atual, páginas concluídas, tentativas e tempo de execução |
| DELETE | `/v1/tarefas/:id` | Cancela uma tarefa que ainda não terminou |
| POST | `/v1/tarefas/:id/reprocessar` | Reprocessa uma tarefa que falhou, reaproveitando as páginas já concluídas |
| GET | `/v1/tarefas/:id/resultado` | Texto extraído, blocos posicionados e campos estruturados com confiança |
| GET | `/v1/tarefas/:id/paginas/:n` | Resultado de uma única página, disponível assim que ela termina |
| PATCH | `/v1/tarefas/:id/campos/:campoId` | Revisão humana de um campo de baixa confiança, preservando o valor original |
| GET | `/v1/gabaritos` | Gabaritos de extração do cliente, com os campos esperados e limiares de confiança |
| POST | `/v1/gabaritos` | Cria um gabarito definindo campos, regiões de interesse e validações esperadas |
| POST | `/v1/chaves` | Cria uma chave de API; o segredo é devolvido uma única vez |
| GET | `/v1/chaves` | Lista as chaves do dono autenticado, sem revelar os segredos |
| DELETE | `/v1/chaves/:id` | Revoga uma chave imediatamente |

### 4.2 Ciclo de vida da tarefa

```
pendente ──▶ processando ──▶ concluido
     │           │    │
     │           │    └──▶ concluido_com_revisao_pendente
     │           │              (campos abaixo do limiar de confiança)
     │           ├──▶ falho ──▶ (retry pedido pelo cliente) ──▶ pendente
     │           │      │
     │           │      └──▶ falho_definitivo  (falha permanente, não retentável)
     │           └──▶ expirado  (interrompido por reinício da aplicação)
     └──▶ cancelado
```

A criação de uma tarefa responde `202 Accepted` com o identificador e o estado inicial — nunca `200 OK` com o resultado pronto, porque o resultado ainda não existe. Consultar o resultado de uma tarefa que não terminou responde `409 Conflict`, com o estado atual, e não uma resposta vazia disfarçada de sucesso.

### 4.3 Requisitos da especificação Open-API

- Todos os endpoints descritos, com parâmetros, corpo de requisição e respostas.
- Schemas reutilizáveis em `components` — sem repetir a definição de `Tarefa`, `Pagina` e `CampoExtraido` em cada rota.
- Envio de arquivo documentado como `multipart/form-data`, com formatos aceitos, resolução mínima e tamanho máximo declarados.
- Códigos de status corretos e coerentes: `202` para aceite, `404` para inexistente, `409` para resultado ainda indisponível ou conflito de estado, `413` para arquivo acima do limite, `422` para entrada inválida, `429` para excesso de requisições.
- Header `Retry-After` nas respostas `409` e `429`, orientando o cliente sobre quando voltar a consultar.
- Exemplos de requisição e resposta em cada operação, incluindo um resultado com campo de baixa confiança.
- Swagger UI servido pela própria aplicação e acessível no navegador.
- Validação de entrada com Zod, alinhada aos schemas declarados na especificação.

## 5. Autenticação e autorização

> **Obrigatório em todos os projetos**
>
> A autenticação faz parte da ementa (Tópico 3, aulas 15–18) e deve usar **BetterAuth** com adapter Prisma — não implementar JWT artesanal.

### 5.1 Dois planos de autenticação

Este serviço é consumido por **outros sistemas** — o backend que digitaliza documentos em lote, o fluxo de onboarding que precisa ler um documento de identidade — e não por pessoas em navegador. Exigir apenas sessão de navegador seria incoerente: um backend cliente não guarda cookie nem faz login interativo. A solução são dois planos distintos de autenticação, com finalidades separadas.

| Plano | Quem usa | Mecanismo | Para quê |
|---|---|---|---|
| **Gestão** | pessoa, no painel | Sessão BetterAuth (cookie) | Cadastrar-se, criar e revogar chaves de API, consultar histórico e configurar webhooks |
| **Consumo** | sistema cliente | Cabeçalho `Authorization: Bearer <chave>` | Operar o produto: enviar documentos, criar tarefas de extração, consultar resultados e gerenciar gabaritos |

- As rotas de **gestão** — cadastro, login, criação e revogação de chaves, configuração de webhooks — exigem sessão BetterAuth.
- As rotas de **consumo** — as operações do produto — aceitam chave de API no cabeçalho `Authorization`.
- Os dois caminhos resolvem para o **mesmo dono**. O isolamento por cliente vale igual nos dois planos: o que a chave enxerga é exatamente o que a sessão do seu dono enxergaria, nem mais, nem menos.

### 5.2 Autenticação entre os três microserviços

- Os três serviços compartilham o mesmo PostgreSQL e, portanto, as mesmas tabelas do BetterAuth e de chaves de API.
- O **MS-A** é o único que expõe as rotas de cadastro e login.
- **MS-B** e **MS-C** não expõem rotas de autenticação: resolvem a sessão a partir do cookie ou validam a chave de API, consultando o banco via Prisma.
- O **MS-C** valida no *handshake* da conexão WebSocket e recusa antes do *upgrade*.
- Encerrar a sessão ou revogar uma chave vale imediatamente para os três serviços, inclusive derrubando conexões WebSocket abertas.

> **Por que sessão persistida e não JWT**
>
Em arquitetura de microserviços o usual é JWT, porque cada serviço valida o token pela assinatura sem precisar tocar no banco. O custo desse desenho é que um token válido continua valendo até expirar, e revogar antes disso exige manter uma lista de bloqueio compartilhada.

Como aqui os três serviços já compartilham o mesmo banco, a sessão persistida sai mais barata e ainda entrega revogação imediata. É exatamente o *trade-off* discutido na aula 15, e a decisão deve estar justificada no README.

### 5.3 Chaves de API

- A chave **nunca** é armazenada em claro: guarda-se apenas o hash. O segredo é exibido uma única vez, no momento da criação.
- Prefixo visível para identificação na interface, permitindo reconhecer a chave sem revelar o segredo.
- Escopo por chave — por exemplo somente leitura, ou leitura e escrita.
- Revogação imediata, com registro de quando e por quem a chave foi revogada.
- Registro do último uso, para permitir identificar chaves esquecidas e desativá-las.

### 5.4 Isolamento e papéis

- **Isolamento por cliente:** um usuário só enxerga e manipula os próprios documentos, tarefas e gabaritos. Tentar acessar recurso alheio retorna `404`, nunca `403` — não revelar a existência do recurso.
- Pelo menos dois papéis, com capacidades distintas: `user`, que envia e consulta; e `revisor`, autorizado a corrigir campos de baixa confiança. O papel vale igual pelos dois planos de autenticação.
- Documentos digitalizados frequentemente contêm dados pessoais: o download do arquivo original exige credencial válida — sessão ou chave de API com escopo de leitura — e é registrado em trilha de acesso, identificando qual chave foi usada.
- Rotas públicas e protegidas claramente separadas e marcadas na especificação Open-API. Neste produto **não há rota pública de leitura de conteúdo**: nenhum documento, página ou campo extraído pode ser lido sem credencial.

## 6. MS-B — GraphQL e Webhooks

Serviço de consulta e integração. O GraphQL existe aqui porque o resultado de uma extração é uma árvore profunda — tarefa, documento, páginas, blocos, linhas, campos — e cada cliente quer um recorte diferente: um quer só o texto corrido, outro quer só os campos abaixo do limiar de confiança, outro quer as coordenadas dos blocos para desenhar sobreposição na imagem. Em REST, isso viraria uma dezena de endpoints ou uma resposta gigantesca.

### 6.1 Schema GraphQL mínimo

```
type Query {
  tarefa(id: ID!): Tarefa
  tarefas(
    estado: EstadoTarefa
    gabaritoId: ID
    idioma: String
    de: DateTime
    ate: DateTime
    confiancaMenorQue: Float
    revisaoPendente: Boolean
    primeiros: Int = 20
    cursor: String
  ): TarefaConexao!

  documento(id: ID!): Documento
  camposDuvidosos(tarefaId: ID, limiar: Float = 0.75, primeiros: Int = 20, cursor: String): CampoConnection!
  estatisticas(de: DateTime, ate: DateTime): Estatisticas!
  andamento: EstadoProcessamento!
  webhooks: [Webhook!]!
}

type Mutation {
  registrarWebhook(url: String!, eventos: [EventoTipo!]!): Webhook!
  removerWebhook(id: ID!): Boolean!
  reenviarEntrega(entregaId: ID!): EntregaWebhook!
  revisarCampo(campoId: ID!, valor: String!, justificativa: String): CampoExtraido!
  reprocessarPagina(tarefaId: ID!, numero: Int!): Tarefa!
}

type Tarefa {
  id: ID!
  estado: EstadoTarefa!
  idioma: String!
  gabarito: Gabarito
  documentos: [Documento!]!
  paginasTotal: Int!
  paginasConcluidas: Int!
  tentativas: Int!
  ultimoErro: String
  criadoEm: DateTime!
  iniciadoEm: DateTime
  concluidoEm: DateTime
  tempoAteInicioSegundos: Float
  tempoExecucaoSegundos: Float
  confiancaMedia: Float
}

type Pagina {
  numero: Int!
  largura: Int!
  altura: Int!
  estado: EstadoPagina!
  textoBruto: String
  confiancaMedia: Float
  blocos: [Bloco!]!
  campos: [CampoExtraido!]!
  tabelas: [Tabela!]!
}

type Bloco {
  tipo: TipoBloco!        # PARAGRAFO, LINHA, PALAVRA, TABELA, ASSINATURA
  texto: String!
  confianca: Float!
  caixa: Caixa!           # coordenadas na página
}

type CampoExtraido {
  id: ID!
  nome: String!
  valorExtraido: String
  valorRevisado: String
  confianca: Float!
  abaixoDoLimiar: Boolean!
  revisadoPor: String
  revisadoEm: DateTime
  caixa: Caixa
}

type EstadoProcessamento {
  pendentes: Int!
  emProcessamento: Int!
  paginasProcessadasUltimaHora: Int!
  tempoMedioPorTarefaSegundos: Float!
}

type Estatisticas {
  totalTarefas: Int!
  porEstado: [ContagemEstado!]!
  paginasProcessadas: Int!
  confiancaMediaGeral: Float!
  taxaFalha: Float!
  taxaRetentativa: Float!
  tempoMedioPorPaginaSegundos: Float!
}

type TarefaConexao { arestas: [TarefaAresta!]!  paginaInfo: PaginaInfo!  total: Int! }
type TarefaAresta { cursor: String!  no: Tarefa! }
type PaginaInfo { temProxima: Boolean!  cursorFinal: String }

enum EstadoTarefa { PENDENTE PROCESSANDO CONCLUIDO REVISAO_PENDENTE FALHO FALHO_DEFINITIVO EXPIRADO CANCELADO }
```

- Resolvers acessando o banco via Prisma.
- Paginação por cursor — não devolver todos os blocos de um documento de duzentas páginas em uma resposta.
- Resolvers aninhados sem consulta em laço: buscar as páginas de vinte tarefas não pode gerar vinte e uma consultas ao banco.
- Tratamento de erro no padrão do GraphQL, sem vazar stack trace.

### 6.2 Eventos de webhook

| Evento | Disparado quando |
|---|---|
| `tarefa.concluida` | A extração terminou com sucesso e o resultado completo está disponível |
| `tarefa.revisao_pendente` | A extração terminou, mas há campos abaixo do limiar de confiança aguardando revisão humana |
| `tarefa.falhou` | A tarefa falhou e não avançou; a causa fica registrada e o cliente decide se pede o reprocessamento |
| `tarefa.expirada` | A tarefa foi interrompida por um reinício da aplicação e liberada na subida seguinte |
| `pagina.concluida` | Uma página individual terminou — permite que o cliente comece a consumir antes da tarefa inteira |
| `campo.revisado` | Um revisor corrigiu manualmente um campo, alterando o valor entregue anteriormente |

#### Requisitos de entrega do webhook

- **Assinatura do payload:** header `X-Signature` com HMAC do corpo, para o receptor validar a origem.
- **Tentativas de entrega:** em caso de falha, repetir a entrega até três vezes em sequência, com espera curta e fixa entre elas. Esgotadas as tentativas, a entrega é marcada como falha e fica disponível para reenvio manual pela mutation `reenviarEntrega`. Registrar cada tentativa.
- **Histórico de entregas:** guardar código de resposta, corpo e duração de cada tentativa, consultável via GraphQL.
- **Entrega fora do caminho crítico:** o disparo do webhook não pode bloquear nem atrasar o processamento das tarefas em andamento.
- **Endpoint receptor de demonstração:** uma rota própria que recebe o webhook e registra o recebimento, para permitir a demonstração ponta a ponta sem depender de terceiros.

## 7. MS-C — WebSocket

Serviço de tempo real. O cliente se inscreve em uma tarefa e passa a receber o progresso página a página, incluindo o texto reconhecido conforme fica pronto, sem precisar consultar o estado repetidamente.

### 7.1 Canais e mensagens

| Canal | Conteúdo transmitido |
|---|---|
| `tarefa:{id}` | Etapa atual, página em processamento, texto e confiança de cada página concluída, conclusão ou erro |
| `cliente:{id}` | Todos os eventos das tarefas do cliente autenticado — para painéis de acompanhamento |
| `andamento` | Tarefas pendentes e em processamento no serviço, com o ritmo de páginas processadas |
| `revisao:{clienteId}` | Campos que caíram abaixo do limiar e entraram na esteira de revisão humana |

```
// exemplo de mensagem no canal tarefa:{id}
{
  "evento": "tarefa.pagina_concluida",
  "tarefaId": "clx7k2p9a0001",
  "etapa": "reconhecimento",
  "pagina": 8,
  "paginasTotal": 32,
  "progresso": 25,
  "confiancaPagina": 0.91,
  "camposDuvidosos": [
    { "nome": "cnpj", "valor": "12.345.678/OOO1-95", "confianca": 0.58 }
  ],
  "previa": "NOTA FISCAL DE SERVICOS ELETRONICA — No 0000482",
  "em": "2026-09-15T14:32:07.412Z"
}
```

### 7.2 Requisitos

- Autenticação no momento do handshake — conexão sem sessão válida é recusada.
- Autorização por canal: um cliente não recebe eventos de tarefa que não é sua; o canal de revisão exige o papel de revisor.
- Salas ou canais, com inscrição e cancelamento de inscrição.
- Reconexão com recuperação do estado atual ao reconectar — o cliente recebe o progresso consolidado e as páginas concluídas durante a queda, não apenas as próximas.
- A aplicação publica os eventos sem depender de haver alguém conectado: se ninguém estiver ouvindo, o processamento continua e o estado permanece consultável.
- **Demonstrável sem interface própria:** a conexão, a inscrição em canal e o recebimento de eventos devem ser verificáveis por ferramenta de linha de comando (por exemplo `wscat`) ou por cliente de teste que suporte WebSocket. Não é exigida página HTML nem qualquer front-end.

## 8. Requisitos não-funcionais

> **Eixo deste projeto: processamento assíncrono**
>
> É aqui que este RFP deixa de ser um CRUD. O trabalho pesado não pode acontecer dentro da requisição, e precisa sobreviver a falhas e reinícios. Os pontos abaixo têm peso na avaliação.

### 8.1 Execução fora do ciclo da requisição

- A requisição HTTP **nunca** espera o reconhecimento terminar: criar uma tarefa é uma operação de milissegundos, independentemente de o documento ter uma ou trezentas páginas.
- O processamento é disparado **depois** de a resposta ter sido devolvida ao cliente, dentro da própria aplicação.
- O estado da tarefa vive no banco, nunca em memória: `pendente`, `processando`, `concluido`, `concluido_com_revisao_pendente`, `falho`, `falho_definitivo`, `expirado`, `cancelado`.
- O progresso é atualizado ao longo da execução, página a página, de modo que consultar a tarefa sempre reflita a etapa corrente — é esse estado que alimenta o WebSocket.

> **Fila e mensageria estão fora do escopo**
>
> Filas, brokers e processamento distribuído são conteúdo de **Arquitetura de Software**, não desta disciplina. Aqui basta que o trabalho pesado ocorra fora do ciclo da requisição e que o estado seja consultável. Não se espera worker em processo separado nem broker externo (RabbitMQ, Redis, BullMQ e similares) — usá-los não acrescenta pontuação.

### 8.2 Persistência por página

- Estado da tarefa, progresso, contador de tentativas e resultados parciais vivem no banco relacional. Um array em memória do processo Node não guarda estado de tarefa.
- **Páginas concluídas são persistidas individualmente:** uma tarefa que falha na página 30 de 32 não perde as 29 anteriores. O reprocessamento retoma da página 30, e não do começo.
- O resultado de uma página fica disponível para consulta assim que ela termina, sem esperar a tarefa inteira.
- Nenhum contador de progresso guardado apenas no processo, nenhum `setTimeout` como mecanismo de agendamento durável.

### 8.3 Tratamento de falha e retentativa

- Falha no processamento move a tarefa para `falho` e registra a causa de forma legível para o cliente.
- **Falha transitória** — motor indisponível, leitura de arquivo interrompida, tempo esgotado em uma página — deixa a tarefa em `falho`, sinalizada como retentável.
- **Falha permanente** — arquivo corrompido, formato não suportado, gabarito inexistente — vai direto para `falho_definitivo`: reprocessar não mudaria o resultado, e o serviço não finge que mudaria.
- A distinção entre falha transitória e permanente é explícita no modelo e demonstrável na apresentação.
- A retentativa é **acionada pelo cliente**, via `POST /v1/tarefas/:id/reprocessar` — não há reprocessamento automático. Ela reaproveita as páginas já concluídas em vez de recomeçar do zero.
- Cada tentativa registra início, fim, erro e duração, permitindo diagnosticar por que uma tarefa demorou.

### 8.4 Interrupção e limpeza na subida

- Toda página em processamento tem **tempo máximo**. Ultrapassado o limite, ela é marcada como falha, o recurso é liberado e a tarefa continua nas páginas seguintes.
- Ao subir, a aplicação marca como `expirado` as tarefas que ficaram presas em `processando` por um reinício anterior e dispara `tarefa.expirada`. Estado inconsistente não permanece indefinidamente, e as páginas já reconhecidas continuam válidas para o reprocessamento.
- Tarefa cancelada pelo cliente durante a execução para de consumir recursos na primeira oportunidade segura, e não apenas deixa de ser exibido.

### 8.5 Uso de recursos

- Limite de tamanho e resolução por arquivo, com erro claro ao ultrapassar.
- Arquivos lidos e escritos em fluxo sempre que possível, evitando carregar a imagem inteira em memória mais de uma vez.
- Página processada é liberada da memória assim que seu resultado é persistido — o consumo não cresce linearmente com o número de páginas do documento.
- Limite de requisições por cliente, com `429` e cabeçalho indicando quando tentar de novo.
- Política de retenção: documentos e imagens originais expiram após um prazo e são removidos; o texto extraído pode ser mantido por mais tempo, conforme configuração do cliente.
- Listagens sempre paginadas — não existe endpoint que devolva tudo.

## 9. Modelo de dados mínimo

Entidades que o schema Prisma deve contemplar. Nomes e campos adicionais ficam a critério de quem desenvolve.

| Entidade | Campos essenciais |
|---|---|
| **User** | Gerenciado pelo BetterAuth (users, sessions, accounts, verifications) |
| **Documento** | id, dono, nome original, tipo MIME, tamanho, resolução, caminho, hash, tipo classificado, criado em, expira em |
| **Pagina** | id, documento, número, largura, altura, estado, texto bruto, confiança média, processada em |
| **Tarefa** | id, dono, estado, idioma, gabarito, páginas total, páginas concluídas, tentativas, último erro, tipo de falha (transitória ou permanente), criado em, iniciado em, concluído em |
| **TarefaDocumento** | vínculo entre tarefa e documentos, com ordem |
| **Bloco** | id, página, tipo, texto, confiança, coordenadas (x, y, largura, altura), ordem de leitura |
| **Gabarito** | id, dono, nome, tipo de documento, limiar de confiança padrão, campos esperados |
| **CampoExtraido** | id, página, gabarito, nome, valor extraído, valor revisado, confiança, abaixo do limiar, revisado por, revisado em, coordenadas |
| **Tentativa** | id, tarefa, sequencial, iniciada em, encerrada em, erro, duração |
| **ChaveApi** | id, dono, hash da chave, prefixo visível, escopo, ativa, último uso em, criada em, revogada em |
| **Webhook** | id, dono, URL, eventos assinados, segredo, ativo |
| **EntregaWebhook** | id, webhook, evento, tentativa, código de resposta, corpo, duração, entregue em |

> **Identificadores**
>
Toda chave primária e toda chave estrangeira usam **UUID**, nunca inteiro sequencial. Identificador previsível permite que um cliente descubra recursos alheios apenas incrementando o número na URL — e o isolamento por cliente exigido na seção 5 passa a depender só da checagem de permissão, sem defesa em profundidade.

```
id String @id @default(uuid()) @db.Uuid
```

As tabelas geradas pelo BetterAuth seguem o padrão da própria biblioteca e não precisam ser alteradas.

## 10. Stack obrigatória

Definida pela ementa da disciplina. Desvios precisam de autorização prévia do professor.

| Camada | Tecnologia |
|---|---|
| Runtime | Node.js |
| API REST | Express |
| Persistência | Prisma ORM sobre PostgreSQL |
| Autenticação | BetterAuth com adapter Prisma |
| Validação | Zod |
| Documentação | Open-API 3.x + Swagger UI |
| GraphQL | Servidor GraphQL à escolha, com resolvers sobre Prisma |
| WebSocket | `ws` ou Socket.IO |
| Ambiente | Docker Compose subindo a aplicação e o PostgreSQL |
| Versionamento | Git — repositório com commits ao longo do semestre, não um envio único |

## 11. Marcos de entrega

Alinhados ao Plano de Curso. Cada marco é verificado na aula correspondente.

| Aula | Marco | O que deve estar funcionando |
|---|---|---|
| **14** | MS-A — REST + Open-API | Upload de documentos, criação e consulta de tarefas persistidas em banco, especificação Open-API completa e Swagger UI navegável |
| **18** | Autenticação | BetterAuth funcionando, rotas protegidas, isolamento por cliente demonstrável |
| **24** | MS-B — GraphQL | Consultas de tarefas, resultados, campos duvidosos e estatísticas com filtros e paginação por cursor |
| **28** | MS-B — Webhooks | Disparo assinado, tentativas de entrega e reenvio manual, histórico e endpoint receptor de demonstração |
| **32** | MS-C — WebSocket | Progresso ao vivo página a página, autorização por canal e cliente de demonstração |
| **35** | Integração | Os três serviços operando juntos, com demonstração de processamento fora do ciclo da requisição, retomada por página e limpeza de tarefa interrompida na subida |
| **40** | Apresentação | Demonstração funcional ponta a ponta |

## 12. Critérios de avaliação

| Critério | Peso | O que é observado |
|---|---|---|
| API REST e especificação Open-API | 20 | Aderência aos princípios REST, códigos de status corretos, especificação completa e coerente com a implementação |
| Persistência e modelagem | 15 | Schema Prisma bem modelado, migrations versionadas, integridade referencial, tratamento de erros do banco |
| Autenticação e autorização | 15 | BetterAuth corretamente integrado, isolamento por cliente sem brechas |
| GraphQL | 15 | Schema bem tipado, resolvers eficientes sem consulta em laço, paginação, tratamento de erro |
| Webhooks | 10 | Assinatura, reentrega, histórico e demonstração ponta a ponta |
| WebSockets | 10 | Autorização no handshake, canais, reconexão, cliente de demonstração |
| **Eixo do projeto** — assíncrono | 10 | Processamento fora do ciclo da requisição, estado consultável no banco, progresso por página, persistência parcial que preserva páginas já reconhecidas, distinção entre falha transitória e permanente e retentativa acionável pelo cliente |
| Qualidade e organização | 5 | Separação em camadas, legibilidade, histórico de commits, README que permite subir o projeto |

## 13. Regras gerais

> **Independência entre projetos**
>
> Cada serviço é avaliado **isoladamente**. Toda entrada externa precisa ser demonstrável pelo Swagger, por `curl` ou por massa de teste própria. Integração com o projeto de colega, se houver, é **bônus opcional** e jamais pode ser pré-requisito da apresentação.

- Trabalho **individual**. Discussão entre colegas é bem-vinda; código compartilhado, não.
- Repositório Git com histórico distribuído ao longo do semestre. Commit único na véspera é penalizado.
- Uso de assistentes de IA é permitido, mas o aluno precisa **explicar qualquer trecho** do próprio código quando questionado na apresentação.
- Bibliotecas de terceiros são livres para a tarefa-fim (motor de OCR, tratamento de imagem, leitura de PDF). O que não pode é terceirizar a arquitetura do serviço — a execução fora do ciclo da requisição, o controle de estado e a retentativa são de autoria própria.
- É obrigatório existir um modo de execução capaz de **forçar falha e lentidão** no motor de reconhecimento, para demonstrar retentativa, falha permanente e retomada por página na apresentação.
- O serviço deve subir com um comando, a partir do README, em máquina limpa.

## 14. Entregáveis

1. **Repositório Git** com os três microserviços e histórico de commits.
2. **Especificação Open-API** versionada no repositório e servida via Swagger UI.
3. **Docker Compose** que sobe aplicação e banco.
4. **README** com instruções de instalação, variáveis de ambiente, comandos de migration e seed.
5. **Massa de teste** (seed) com documentos de exemplo, gabaritos e tarefas em todos os estados, incluindo falho e expirado.
6. **Apresentação** com demonstração funcional ponta a ponta.
