# WS-11 · MS-C — WebSocket

Microserviço **MS-C** do projeto **WS-11 — API de Reconhecimento Óptico de Caracteres**.
Web Services · 4º semestre · CST em Análise e Desenvolvimento de Sistemas · IFRO Campus Vilhena · 2026/2.

| | |
|---|---|
| **RFP de referência** | [WS-11 — API de Reconhecimento Óptico de Caracteres](docs/RFP.md) |
| **Microserviço** | MS-C — WebSocket |
| **Tecnologias** | WebSocket (`ws` ou Socket.IO) · autorização por canal |
| **Eixo do projeto** | Processamento assíncrono |
| **Repositórios do projeto** | [`ms-a-rest`](../ms-a-rest) · [`ms-b-graphql`](../ms-b-graphql) · `ms-c-websocket` (este) |

> **Documento de referência**
>
> O RFP completo está versionado neste repositório em [`docs/RFP.md`](docs/RFP.md).
> Ele descreve **o que** o serviço deve fazer, não **como** implementar — as decisões de projeto
> são responsabilidade de quem desenvolve e fazem parte da avaliação.

---

## Responsabilidade deste repositório

Transmite o progresso página a página e o texto reconhecido conforme fica pronto, sem esperar a tarefa inteira.

---

## MS-C — WebSocket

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

---

## Contexto do produto

Um escritório de contabilidade recebe todo mês milhares de notas fiscais, comprovantes e recibos — alguns em PDF nativo, a maioria como foto tirada de celular, torta, com sombra e dedo no canto. Uma financeira precisa ler CNH e comprovante de residência para abrir cadastro. Um hospital digitaliza prontuários antigos. Todos precisam da mesma coisa: transformar imagem em **texto e campos estruturados**, com uma indicação honesta de quanto se pode confiar em cada valor lido.

A dificuldade central é que **reconhecimento óptico é caro e lento**. Processar um lote de trezentas páginas digitalizadas, aplicar correção de inclinação, binarizar, segmentar regiões e reconhecer caracteres consome segundos ou minutos por página. Nada disso cabe no tempo de uma requisição HTTP: o cliente receberia timeout, e o pior — se o servidor reiniciasse no meio, o trabalho estaria perdido sem deixar rastro. O serviço precisa aceitar o pedido, devolver imediatamente um identificador e processar em segundo plano, resistindo a falhas.

Há ainda um agravante: OCR **erra**, e erra de forma silenciosa. Um "0" vira "O", um "1" vira "l", um CNPJ sai com um dígito trocado. Devolver apenas o texto extraído, sem informar o nível de confiança por campo e sem permitir que campos duvidosos sejam revisados por uma pessoa, transforma um erro de leitura em um erro de negócio irreversível.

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

---

## Marcos de entrega que envolvem este repositório

| Aula | Marco | O que deve estar funcionando |
|---|---|---|
| **32** | MS-C — WebSocket | Progresso ao vivo página a página, autorização por canal e cliente de demonstração |
| **35** | Integração | Os três serviços operando juntos, com demonstração de processamento fora do ciclo da requisição, retomada por página e limpeza de tarefa interrompida na subida |
| **40** | Apresentação | Demonstração funcional ponta a ponta |

Os marcos completos do projeto estão na seção 11 do [RFP](docs/RFP.md).

---

## Stack obrigatória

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

---

## Como executar

> Preencher durante o desenvolvimento. O RFP exige que o serviço suba **com um comando,
> a partir deste README, em máquina limpa**.

```bash
cp .env.example .env      # variáveis de ambiente
docker compose up -d      # aplicação + PostgreSQL
npx prisma migrate deploy # migrations
npm run seed              # massa de teste
```

| Item | Onde |
|---|---|
| Endpoint WebSocket | `ws://localhost:PORTA` |
| Cliente de demonstração | a documentar |

---

## Entregáveis e regras

1. **Repositório Git** com os três microserviços e histórico de commits.
2. **Especificação Open-API** versionada no repositório e servida via Swagger UI.
3. **Docker Compose** que sobe aplicação e banco.
4. **README** com instruções de instalação, variáveis de ambiente, comandos de migration e seed.
5. **Massa de teste** (seed) com documentos de exemplo, gabaritos e tarefas em todos os estados, incluindo falho e expirado.
6. **Apresentação** com demonstração funcional ponta a ponta.

> **Independência entre projetos**
>
> Cada serviço é avaliado **isoladamente**. Toda entrada externa precisa ser demonstrável pelo Swagger, por `curl` ou por massa de teste própria. Integração com o projeto de colega, se houver, é **bônus opcional** e jamais pode ser pré-requisito da apresentação.

- Trabalho **individual**. Discussão entre colegas é bem-vinda; código compartilhado, não.
- Repositório Git com histórico distribuído ao longo do semestre. Commit único na véspera é penalizado.
- Uso de assistentes de IA é permitido, mas o aluno precisa **explicar qualquer trecho** do próprio código quando questionado na apresentação.
- Bibliotecas de terceiros são livres para a tarefa-fim (motor de OCR, tratamento de imagem, leitura de PDF). O que não pode é terceirizar a arquitetura do serviço — a execução fora do ciclo da requisição, o controle de estado e a retentativa são de autoria própria.
- É obrigatório existir um modo de execução capaz de **forçar falha e lentidão** no motor de reconhecimento, para demonstrar retentativa, falha permanente e retomada por página na apresentação.
- O serviço deve subir com um comando, a partir do README, em máquina limpa.

---

RFP WS-11 · API de Reconhecimento Óptico de Caracteres · Web Services (WS) — 4º semestre · CST em Análise e Desenvolvimento de Sistemas · IFRO Campus Vilhena · período letivo 2026/2
