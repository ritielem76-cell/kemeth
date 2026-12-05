# Kemeth

Aplicativo pessoal de organização da vida (dia, tarefas, rotina e finanças), pensado para
TDAH, dislexia e ansiedade: pouca informação por tela, nenhuma linguagem de cobrança e
ferramentas para **recomeçar** quando o dia sai do planejado.

É uma **PWA**: instala-se no Android pelo Chrome e funciona sem internet.

## Privacidade

- Não há servidor, conta, rastreamento nem integração bancária.
- Todos os dados ficam no **IndexedDB do próprio aparelho**.
- O único caminho de saída dos dados é o backup `.json` que a própria usuária exporta.
- **Claude sem custo extra e sem envio automático**: o Kemeth nunca chama nenhuma API. Em
  "Contar" e "Conversar com Claude", ele monta um texto que a usuária vê por inteiro, escolhe
  o que entra, copia e cola no Claude que já usa; depois cola a resposta de volta.

## Versão 0.1 (Etapa 1)

| Área | O que faz |
|---|---|
| **Hoje** | Data, carga do dia (leve/moderado/cheio), "O que realmente importa hoje?" (máx. 3), próximo compromisso, programação, saldo, sobra do mês, contas dos próximos 7 dias, alerta de vencimento |
| **Tarefas** | Anotação rápida, etapas pequenas, importante/urgente, visão por urgência (matriz), estrela de prioridade do dia |
| **Foco** | Em cada tarefa, "Começar": menor ação (a próxima etapa já vem escolhida), 5 ou 10 min, pausa, sino suave ao fim; "+5 min", "Concluí" (mostra a próxima tarefa possível) ou "Parar por agora"; tarefa rápida no mesmo projeto e ambiente |
| **Reorganizar meu dia** | Para cada prioridade e atividade flexível pendente: manter, amanhã ou tirar de hoje |
| **Rotina** | Blocos fixos e flexíveis, recorrentes ou avulsos; visão de dia e semana; marcar feito, mover ou "hoje não" |
| **Finanças** | Entradas, gastos, previstos, contas a pagar (mensais se renovam ao pagar), disponível, falta pagar, sobra no fim do mês, gastos por categoria com sinal de "acima do mês anterior" |
| **Ajustes** | Tema claro (padrão) ou escuro, movimento reduzido, horários de sono, backup e restauração |

## Versão 0.2 — identidade visual e "Contar"

| Área | O que faz |
|---|---|
| **Identidade** | Fundo calcário fixo, paleta de folhas, terra e ouro discreto; títulos em Literata, texto em Atkinson Hyperlegible; menos caixas |
| **Contar** (botão central) | Relato livre (escrito ou pelo microfone do teclado). O Kemeth prepara o texto para o Claude, lê o bloco `KEMETH` da resposta, **pergunta** antes de aceitar qualquer "em andamento" ou "feito", e mostra um plano progressivo (primeiro o próximo passo) para aprovar. O relato original fica salvo; correções viram fatos confirmados e evitam duplicatas |
| **O que faço agora?** (cristal) | Energia e tempo livre → uma ação, com duração e motivo. "Reorganizar meu dia" e "Conversar com Claude" ficam aqui |
| **Compras** | Itens do plano aparecem em Tarefas; uma tarefa que depende de compra só é sugerida depois |
| **Movimento** | Pó de ouro ao concluir, véu de luz no toque, painéis que nascem do botão; tudo desligável em "Movimento reduzido" |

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
    claude.ts    texto para o Claude, leitura do bloco KEMETH, aprovação do plano
    now.ts       "O que faço agora?" (regras locais)
    fx.ts        efeitos de toque e pó de ouro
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
