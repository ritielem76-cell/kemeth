# Kemeth

Aplicativo pessoal de organização da vida (dia, tarefas, rotina e finanças), pensado para
TDAH, dislexia e ansiedade: pouca informação por tela, nenhuma linguagem de cobrança e
ferramentas para **recomeçar** quando o dia sai do planejado.

É uma **PWA**: instala-se no Android pelo Chrome e funciona sem internet.

## Privacidade

- Não há servidor, conta, rastreamento nem integração bancária.
- Todos os dados ficam no **IndexedDB do próprio aparelho**.
- O único caminho de saída dos dados é o backup `.json` que a própria usuária exporta.

## Versão 0.1 (Etapa 1)

| Área | O que faz |
|---|---|
| **Hoje** | Data, carga do dia (leve/moderado/cheio), "O que realmente importa hoje?" (máx. 3), próximo compromisso, programação, saldo, sobra do mês, contas dos próximos 7 dias, alerta de vencimento |
| **Tarefas** | Anotação rápida, etapas pequenas, importante/urgente, visão por urgência (matriz), estrela de prioridade do dia |
| **Começar por 5 minutos** | Reduz a tarefa a uma ação mínima + cronômetro de 5 min; ao fim, continuar, concluir a etapa ou parar |
| **Reorganizar meu dia** | Para cada prioridade e atividade flexível pendente: manter, amanhã ou tirar de hoje |
| **Rotina** | Blocos fixos e flexíveis, recorrentes ou avulsos; visão de dia e semana; marcar feito, mover ou "hoje não" |
| **Finanças** | Entradas, gastos, previstos, contas a pagar (mensais se renovam ao pagar), disponível, falta pagar, sobra no fim do mês, gastos por categoria com sinal de "acima do mês anterior" |
| **Ajustes** | Tema claro/escuro/automático, horários de sono, backup e restauração |

## Arquitetura

```
src/
  db/          modelo de dados (types.ts) e banco IndexedDB via Dexie (db.ts)
  lib/         regras de negócio PURAS e testadas
    dates.ts     datas no fuso local, sem bibliotecas
    money.ts     dinheiro em centavos inteiros; leitura de "1.234,56"
    finance.ts   resumo do mês, contas próximas, categorias
    routine.ts   ocorrências do dia, próximo compromisso, carga do dia
    tasks.ts     prioridades (máx. 3/dia), matriz, ações iniciais
    actions.ts   operações transacionais (pagar conta, mover bloco, reorganizar)
    backup.ts    exportar/validar/importar
  components/  ícones e componentes de interface
  screens/     telas e formulários
  context.tsx  navegação e relógio do app
```

Decisões:
- **Dinheiro em centavos inteiros**: evita erros de arredondamento.
- **Datas como `AAAA-MM-DD` locais**: evita o bug clássico de fuso horário (UTC-3).
- **Pagar conta = registrar saída**: o saldo é sempre `entradas − saídas realizadas`.
- **Mover um bloco recorrente** cria um bloco avulso e marca só aquela ocorrência como movida.
- Fonte **Atkinson Hyperlegible** (alta legibilidade), embutida para uso offline.

## Garantias verificadas por testes

- **Backup completo**: exporta automaticamente *todas* as tabelas do banco (um teste falha se
  alguma ficar de fora), restaura tudo idêntico, mostra um resumo antes, baixa uma cópia dos
  dados atuais antes de substituir e não altera nada se a restauração falhar no meio.
- **Fonte offline**: Atkinson Hyperlegible (400 e 700) é empacotada no app e guardada pelo
  service worker; o teste ponta a ponta confirma que ela carrega sem internet.
- **Privacidade**: o teste ponta a ponta falha se o app fizer qualquer requisição externa.
- **Cálculos financeiros**: cenários específicos (saldo negativo, contas atrasadas, virada de
  ano, contas do dia 31, ano bissexto, histórico de meses passados…) e 2.000 cenários
  aleatórios comparados a uma implementação de referência independente.
- Testes rodam no fuso **America/Sao_Paulo**.

## Desenvolvimento

```bash
npm install
npm run dev        # servidor de desenvolvimento
npm test           # 70 testes da lógica (Vitest, fuso de Brasília)
npm run build      # build de produção em dist/
npx vite preview --port 4173 &  npm run e2e   # teste ponta a ponta em tela de celular
```

## Limitações conhecidas (PWA)

- Alertas de vencimento aparecem **ao abrir o app**; notificações com o app fechado
  não são confiáveis em PWA no Android (avaliar na Etapa 5).
- Limpar os dados do Chrome apaga os dados do app: faça backups.
