/**
 * Teste de ponta a ponta simulando um celular Android.
 * Uso: npm run build && npx vite preview --port 4173 &  node scripts/e2e-smoke.cjs [pasta-de-screenshots]
 * Percorre o fluxo principal e falha se houver erro no console.
 */
const { chromium } = require('playwright');
const path = require('path');

const OUT = process.argv[2] || path.join(__dirname, '../e2e-shots');
const URL = process.env.KEMETH_URL || 'http://localhost:4173/';

(async () => {
  require('fs').mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    colorScheme: 'light',
    acceptDownloads: true,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));
  // privacidade: o app não deve falar com nenhum servidor além do próprio endereço
  const external = new Set();
  page.on('request', (r) => {
    const url = r.url();
    if (/^(blob|data|chrome|about):/.test(url)) return;
    const host = url.replace(/^\w+:\/\//, '').split(/[/:?#]/)[0];
    if (!['localhost', '127.0.0.1'].includes(host)) external.add(url.slice(0, 80));
  });
  const shot = (name) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
  const step = (s) => console.log('→', s);
  const sheet = () => page.locator('.sheet');
  const today = await page.evaluate(() => new Date().toISOString().slice(0, 10)).catch(() => null);

  await page.goto(URL);
  await page.waitForSelector('text=O que realmente importa hoje');
  const dateOf = (offset) =>
    page.evaluate((o) => {
      const d = new Date();
      d.setDate(d.getDate() + o);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }, offset);
  await page.waitForTimeout(500);
  await shot('01-inicio-vazio');

  step('Finanças: saldo inicial');
  await page.getByRole('button', { name: 'Finanças', exact: true }).click();
  await page.getByRole('button', { name: 'Registrar saldo' }).click();
  await sheet().getByLabel('Valor (R$)').fill('1.500,00');
  await sheet().getByRole('button', { name: 'Saldo inicial' }).click();
  await sheet().getByRole('button', { name: 'Salvar' }).click();
  await page.waitForSelector('text=R$ 1.500,00');

  step('Finanças: contas');
  await page.getByRole('button', { name: 'Conta', exact: true }).click();
  await sheet().getByLabel('Nome').fill('Aluguel');
  await sheet().getByLabel('Valor (R$)').fill('800');
  await sheet().getByLabel('Vencimento').fill(await dateOf(3));
  await sheet().getByRole('switch', { name: 'Repete todo mês' }).click();
  await sheet().getByRole('button', { name: 'Salvar' }).click();

  await page.getByRole('button', { name: 'Conta', exact: true }).click();
  await sheet().getByLabel('Nome').fill('Internet');
  await sheet().getByLabel('Valor (R$)').fill('99,90');
  await sheet().getByLabel('Vencimento').fill(await dateOf(-1));
  await sheet().getByRole('button', { name: 'Salvar' }).click();

  step('Finanças: gasto previsto');
  await page.getByRole('button', { name: 'Gasto', exact: true }).click();
  await sheet().getByLabel('Valor (R$)').fill('120');
  await sheet().getByRole('button', { name: 'Alimentação' }).click();
  await sheet().getByRole('switch', { name: 'Ainda vou pagar' }).click();
  await sheet().getByRole('button', { name: 'Salvar' }).click();
  await page.waitForTimeout(300);
  await shot('02-financas');

  // saldo 1500; a pagar 800 + 99,90 + 120 = 1019,90; sobra 480,10
  await page.waitForSelector('text=R$ 480,10');

  step('Pagar a Internet');
  await page.getByRole('button', { name: 'Marcar Internet como pago' }).click();
  await sheet().getByRole('button', { name: 'Confirmar pagamento' }).click();
  await page.waitForSelector('text=R$ 1.400,10'); // disponível depois de pagar

  step('Tarefas');
  await page.getByRole('button', { name: 'Tarefas', exact: true }).click();
  for (const t of ['Escrever relatório do DEPCER', 'Ler texto da aula', 'Responder e-mails']) {
    await page.getByLabel('Nova tarefa rápida').fill(t);
    await page.getByLabel('Nova tarefa rápida').press('Enter');
  }
  await page.getByText('Escrever relatório do DEPCER').click();
  for (const s of ['Abrir o modelo do relatório', 'Listar as ações do mês', 'Escrever a introdução']) {
    await sheet().getByLabel('Nova etapa').fill(s);
    await sheet().getByLabel('Nova etapa').press('Enter');
  }
  await sheet().getByRole('switch', { name: 'Importante' }).click();
  await sheet().getByRole('switch', { name: 'Prioridade de hoje' }).click();
  await sheet().getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('button', { name: 'Marcar como prioridade de hoje' }).first().click();
  await page.waitForTimeout(200);
  await page.waitForTimeout(500);
  await shot('03-tarefas');

  step('Rotina');
  await page.getByRole('button', { name: 'Rotina', exact: true }).click();
  await page.getByRole('button', { name: 'Bloco', exact: true }).click();
  await sheet().getByRole('button', { name: 'Trabalho' }).click();
  await sheet().getByLabel('Início').fill('08:00');
  await sheet().getByLabel('Fim').fill('14:00');
  await sheet().getByRole('button', { name: 'Repete na semana' }).click();
  for (const d of ['Sáb', 'Dom']) await sheet().getByRole('button', { name: d }).click(); // todos os dias (para o teste)
  await sheet().getByRole('button', { name: 'Salvar' }).click();

  await page.getByRole('button', { name: 'Bloco', exact: true }).click();
  await sheet().getByRole('button', { name: 'Estudo' }).click();
  await sheet().getByLabel('Nome (opcional)').fill('Leitura da faculdade');
  await sheet().getByLabel('Início').fill('23:00');
  await sheet().getByLabel('Fim').fill('23:50');
  await sheet().getByRole('switch', { name: 'Horário flexível' }).click();
  await sheet().getByRole('button', { name: 'Salvar' }).click();
  await page.waitForTimeout(200);
  await page.waitForTimeout(500);
  await shot('04-rotina-dia');
  await page.getByRole('button', { name: 'Semana', exact: true }).click();
  await shot('05-rotina-semana');

  step('Ajustes: sono');
  await page.getByText('Definir horários de acordar e dormir').click();
  await sheet().getByLabel('Acordar').fill('07:00');
  await sheet().getByLabel('Dormir').fill('23:30');
  await sheet().getByRole('button', { name: 'Fechar' }).click();

  step('Tela inicial completa');
  await page.getByRole('button', { name: 'Hoje', exact: true }).click();
  await page.waitForSelector('text=Escrever relatório do DEPCER');
  await page.waitForTimeout(500);
  await shot('06-inicio');

  step('Foco: começar pela etapa, pausar, encerrar, marcar a etapa');
  await page.getByRole('button', { name: 'Começar Escrever relatório do DEPCER' }).click();
  const etapa = page.getByRole('button', { name: 'Etapa: Abrir o modelo do relatório' });
  if ((await etapa.getAttribute('aria-pressed')) !== 'true') throw new Error('a próxima etapa deveria vir escolhida');
  await page.waitForTimeout(300);
  await shot('07a-foco-preparar');
  step('Foco: outro tempo (atalhos e número digitado)');
  await page.getByRole('button', { name: 'Outro tempo' }).click();
  await page.getByLabel('Minutos').fill('25');
  await page.getByRole('button', { name: 'Começar 25 min' }).waitFor();
  await page.getByLabel('Minutos').fill('500');
  await page.waitForSelector('text=De 1 a 240 minutos.');
  await page.getByLabel('Minutos').fill('25');
  await shot('07e-foco-outro-tempo');
  await page.getByRole('button', { name: '20 min', exact: true }).click();
  await page.waitForSelector('[role=timer]');
  const lbl = await page.getByRole('timer').getAttribute('aria-label');
  if (!/^(20 minutos e 0|19 minutos e 5\d) segundos$/.test(lbl)) throw new Error('outro tempo: ' + lbl);
  await page.getByRole('button', { name: 'Pausar' }).click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.waitForTimeout(1200);
  await shot('07-foco-contador');
  step('Foco: sair da tela não apaga o tempo (faixa), nem recarregar o app');
  await page.getByRole('button', { name: 'Fechar' }).click();
  const bar = page.getByRole('button', { name: /Voltar ao foco: Escrever relatório/ });
  await bar.waitFor();
  await page.getByRole('button', { name: 'Tarefas', exact: true }).click();
  await page.reload();
  await bar.waitFor();
  await page.waitForTimeout(400);
  await shot('07d-foco-faixa');
  await bar.click();
  await page.waitForSelector('[role=timer]');
  await page.getByRole('button', { name: 'Encerrar agora' }).click();
  await page.getByRole('button', { name: /Só a etapa/ }).click();
  await page.getByRole('button', { name: 'Etapa: Listar as ações do mês' }).waitFor();
  await page.getByRole('button', { name: 'Fechar' }).click();

  step('O que faço agora? (cristal)');
  await page.getByRole('button', { name: 'O que faço agora?' }).click();
  await sheet().getByRole('button', { name: 'Baixa' }).click();
  await page.waitForTimeout(600);
  await shot('08a-o-que-faco-agora');
  step('Reorganizar meu dia (dentro de "O que faço agora?")');
  await sheet().getByRole('button', { name: 'Reorganizar meu dia' }).click();
  await page.waitForSelector('text=Atividades flexíveis');
  await shot('08-reorganizar');
  const studyRow = sheet().locator('.row', { hasText: 'Leitura da faculdade' });
  await studyRow.getByRole('button', { name: 'Amanhã' }).click();
  await sheet().getByRole('button', { name: 'Aplicar' }).click();
  await page.waitForSelector('text=Dia reorganizado');

  step('Tema escuro');
  await page.getByRole('button', { name: 'Ajustes e backup' }).click();
  await sheet().getByRole('button', { name: 'Escuro' }).click();
  step('Backup: exportar');
  const [download] = await Promise.all([page.waitForEvent('download'), sheet().getByRole('button', { name: 'Exportar' }).click()]);
  const file = await download.path();
  const backup = JSON.parse(require('fs').readFileSync(file, 'utf8'));
  const counts = Object.fromEntries(Object.entries(backup.data).map(([k, v]) => [k, v.length]));
  const expected = { tasks: 3, bills: 2, transactions: 3, blocks: 2, settings: 1 };
  for (const [k, n] of Object.entries(expected)) {
    if (counts[k] !== n) throw new Error(`backup inesperado em ${k}: ${JSON.stringify(counts)}`);
  }
  if (backup.data.settings[0].theme !== 'dark' || backup.data.settings[0].sleepTime !== '23:30') throw new Error('configurações fora do backup');
  await sheet().getByRole('button', { name: 'Fechar' }).click();

  step('Backup: apagar uma tarefa e restaurar');
  await page.getByRole('button', { name: 'Tarefas', exact: true }).click();
  await page.getByText('Responder e-mails').click();
  await sheet().getByRole('button', { name: 'Apagar' }).click();
  await page.waitForSelector('text=Responder e-mails', { state: 'detached' });
  await page.getByRole('button', { name: 'Hoje', exact: true }).click();
  await page.getByRole('button', { name: 'Ajustes e backup' }).click();
  let dialogText = '';
  page.once('dialog', (d) => { dialogText = d.message(); d.accept(); });
  const safetyCopy = page.waitForEvent('download');
  await sheet().locator('input[type=file]').setInputFiles(file);
  const safety = await safetyCopy;
  if (!safety.suggestedFilename().startsWith('kemeth-antes-de-restaurar')) throw new Error('cópia de segurança não foi baixada');
  if (!dialogText.includes('3 tarefas')) throw new Error('resumo do backup ausente: ' + dialogText);
  await page.waitForSelector('text=Backup restaurado.');
  await page.getByRole('button', { name: 'Tarefas', exact: true }).click();
  await page.waitForSelector('text=Responder e-mails');
  await page.getByRole('button', { name: 'Hoje', exact: true }).click();
  await page.waitForTimeout(300);
  await shot('09-inicio-escuro');
  await page.getByRole('button', { name: 'Finanças', exact: true }).click();
  await page.waitForSelector('text=Disponível agora', { timeout: 3000 }); // dados restaurados aparecem
  await page.waitForSelector('text=R$ 1.400,10');
  await shot('10-financas-escuro');

  step('Contar: relato livre → Claude (copiar/colar) → confirmar → plano');
  await page.getByRole('button', { name: 'Contar', exact: true }).click();
  const full = page.getByRole('dialog', { name: 'Contar' });
  await full.waitFor();
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="Seu relato"]')?.value.length > 0);
  const seed = await full.getByLabel('Seu relato').inputValue();
  if (!seed.includes('móveis')) throw new Error('texto inicial da casa ausente: ' + JSON.stringify(seed));
  await page.waitForTimeout(700);
  await shot('11-contar');
  await full.getByRole('button', { name: 'Organizar este relato' }).click();
  const share = page.getByRole('dialog', { name: 'Organizar' });
  const preview = await share.getByLabel('Texto que será copiado').textContent();
  if (!preview.includes('KEMETH') || !preview.includes('móveis')) throw new Error('prévia do texto incompleta');
  await page.waitForTimeout(700);
  await shot('12-contar-previa');
  await share.getByPlaceholder('Cole a resposta inteira').fill(
    'Aqui está o plano.\n\nKEMETH\nPROJETO: Casa nova\n' +
      'TAREFA: Abrir as caixas do quarto | Casa nova | Quarto | não começou | 30\n' +
      'TAREFA: Montar a cama | Casa nova | Quarto | em andamento | 60 | depende de: Abrir as caixas do quarto\n' +
      'COMPRA: Parafusadeira | Casa nova | antes de: Montar a cama\n' +
      'PERGUNTA: Qual cômodo você quer usar primeiro?\n' +
      'PRIMEIRO PASSO: Abrir as caixas do quarto\nSOBRECARGA: sim\nFIM',
  );
  await share.getByRole('button', { name: 'Ler a resposta' }).click();
  const conf = page.getByRole('dialog', { name: 'Confirmar' });
  await conf.waitFor();
  await page.waitForTimeout(700);
  await shot('13-contar-confirmar');
  await conf.getByRole('button', { name: 'Não, ainda não' }).click(); // "em andamento" nunca é aceito sem confirmar
  await page.waitForTimeout(400);
  await conf.getByPlaceholder('Sua resposta').fill('O quarto');
  await conf.getByRole('button', { name: 'Continuar' }).click();
  const plan = page.getByRole('dialog', { name: 'Plano' });
  await plan.waitFor();
  await page.waitForSelector('text=Abrir as caixas do quarto');
  await page.waitForTimeout(700);
  await shot('14-contar-plano');
  await plan.getByRole('button', { name: 'Aprovar plano' }).click();
  await page.getByRole('dialog', { name: 'Relatos' }).waitFor();
  await page.waitForSelector('text=Plano aprovado');
  await page.waitForTimeout(400);
  await shot('15-contar-relatos');
  await page.getByRole('button', { name: 'Voltar' }).click();
  await page.getByRole('button', { name: 'Fechar' }).click();
  await page.getByRole('button', { name: 'Tarefas', exact: true }).click();
  await page.waitForSelector('text=Montar a cama');
  await page.waitForSelector('text=Parafusadeira');
  const state = await page.evaluate(async () => {
    const req = indexedDB.open('kemeth');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const all = await new Promise((r) => { const q = db.transaction('tasks').objectStore('tasks').getAll(); q.onsuccess = () => r(q.result); });
    db.close();
    return all.filter((t) => t.title === 'Montar a cama').map((t) => t.state);
  });
  if (JSON.stringify(state) !== '["nc"]') throw new Error('estado de "Montar a cama" deveria ser não começou: ' + JSON.stringify(state));
  await page.waitForTimeout(500);
  await shot('16-tarefas-com-plano');

  step('Importar planilha (colada da conversa com o Claude)');
  await page.getByRole('button', { name: 'Finanças', exact: true }).click();
  const hoje = await dateOf(0);
  const bloco =
    'Texto do Claude antes do bloco é ignorado.\nKEMETH-FINANCAS\ndata | descrição | valor | tipo | categoria | situação\n' +
    `${hoje} | Mercado | 45,90 | gasto | Alimentação | pago\n` +
    `${hoje} | Farmácia | 20,00 | gasto | Saúde | pago\n` +
    `${hoje} | Conta de luz | 130,00 | gasto | Contas da casa | a pagar\n` +
    ' | Presente | 10,00 | gasto | Outros | pago\nFIM';
  const importar = async () => {
    await page.getByRole('button', { name: 'Importar planilha' }).click();
    await sheet().getByPlaceholder('Cole a resposta inteira').fill(bloco);
    await sheet().getByRole('button', { name: 'Ver a prévia' }).click();
    await sheet().getByText('Sem data', { exact: true }).waitFor();
  };
  await importar();
  await page.waitForTimeout(400);
  await shot('17-importar-previa');
  await sheet().getByRole('button', { name: 'Importar 3 lançamentos' }).click();
  await page.waitForSelector('text=3 lançamentos importados');
  await page.waitForSelector('text=R$ 1.334,20'); // 1.400,10 − 45,90 − 20,00 (a conta de luz ainda não foi paga)

  step('Importar de novo: avisa as repetidas');
  await importar();
  await sheet().getByText('Repetidas', { exact: true }).waitFor();
  if (!(await sheet().getByRole('button', { name: /Importar 0/ }).isDisabled())) throw new Error('repetidas deveriam ser puladas');
  await sheet().getByRole('switch', { name: 'Pular as repetidas' }).click();
  await sheet().getByRole('button', { name: 'Importar 3 lançamentos' }).click();
  await page.waitForSelector('text=R$ 1.268,30'); // o erro que aconteceu: importada duas vezes

  step('Apagar uma planilha importada');
  await page.getByRole('button', { name: 'Apagar planilha importada' }).click();
  await sheet().getByText('Apagar todas as importações').waitFor();
  await page.waitForTimeout(300);
  await shot('18-planilhas-importadas');
  let apagar = '';
  page.once('dialog', (d) => { apagar = d.message(); d.accept(); });
  await sheet().getByRole('button', { name: 'Apagar', exact: true }).first().click();
  await page.waitForSelector('text=3 lançamentos apagados');
  if (!apagar.includes('Apagar 3 lançamentos')) throw new Error('confirmação sem a contagem: ' + apagar);
  await sheet().getByRole('button', { name: 'Fechar' }).click();
  await page.waitForSelector('text=R$ 1.334,20');

  step('Conta "a pagar" aparece em Contas e pode ser marcada como paga');
  await page.getByRole('button', { name: 'Contas', exact: true }).click();
  await page.waitForSelector('text=Conta de luz');
  await page.waitForTimeout(300);
  await shot('19-contas-a-pagar');
  await page.getByRole('button', { name: 'Marcar Conta de luz como pago' }).click();
  await page.waitForSelector('text=R$ 1.204,20');

  step('Importar com ações: novo, editar, apagar, e um "não encontrado"');
  await page.getByRole('button', { name: 'Importar planilha' }).first().click();
  await sheet().getByPlaceholder('Cole a resposta inteira').fill(
    'KEMETH-FINANCAS\nação | data | descrição | valor | tipo | categoria | situação\n' +
      `apagar | ${hoje} |  farmácia  | | | |\n` +
      `editar | ${hoje} | MERCADO | 50,00 | | |\n` +
      `novo | ${hoje} | Padaria | 12,50 | gasto | Alimentação | pago\n` +
      `pagar | ${hoje} | Gás | 80,00 | gasto | Contas da casa |\nFIM`,
  );
  await sheet().getByRole('button', { name: 'Ver a prévia' }).click();
  await sheet().getByText('Não encontrados', { exact: true }).waitFor();
  await page.waitForTimeout(300);
  await shot('19b-importar-acoes');
  await sheet().getByRole('button', { name: 'Aplicar 3 mudanças' }).click();
  await page.waitForSelector('text=1 novo, 1 editado, 1 apagado');
  await page.waitForSelector('text=R$ 1.207,60'); // 1.204,20 + 20,00 − 4,10 − 12,50

  step('Foco: o tempo acaba (sino), tarefa rápida no mesmo ambiente, Concluí → próxima');
  await page.goto('about:blank'); // uma aba do Kemeth por vez (cada aba de teste tem o seu relógio)
  const p2 = await ctx.newPage();
  await p2.addInitScript(() => {
    window.__som = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { if (!this.muted) window.__som++; return play.call(this); };
    const osc = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () { window.__som++; return osc.call(this); };
  });
  await p2.clock.install();
  await p2.goto(URL);
  await p2.getByRole('button', { name: 'Tarefas', exact: true }).click();
  await p2.getByRole('button', { name: 'Começar Abrir as caixas do quarto' }).click();
  await p2.getByRole('button', { name: '10 min', exact: true }).click();
  await p2.waitForSelector('[role=timer]');
  await p2.getByRole('button', { name: 'Fechar' }).click(); // saiu da tela de foco
  await p2.getByRole('button', { name: /Voltar ao foco/ }).waitFor();
  await p2.clock.fastForward('10:01');
  await p2.getByText('Tempo encerrado').waitFor();
  await p2.waitForTimeout(300);
  if (!(await p2.evaluate(() => window.__som))) throw new Error('o alarme não tocou');
  const tocando = () => p2.evaluate(() => window.__kemethRinging());
  if (!(await tocando())) throw new Error('o alarme deveria continuar tocando até um toque');
  await p2.waitForTimeout(1500);
  await p2.screenshot({ path: path.join(OUT, '07b-foco-fim.png') });
  await p2.locator('.f-title').click(); // um toque em qualquer lugar
  if (await tocando()) throw new Error('um toque na tela deveria parar o alarme');
  for (const b of ['+5 min', 'Concluí', 'Parar por agora']) await p2.getByRole('button', { name: b }).waitFor();
  const foco = p2.getByRole('dialog', { name: 'Foco' });
  await foco.getByRole('button', { name: 'Nova tarefa' }).click();
  await foco.getByLabel('Nova tarefa rápida').fill('Limpar o fogão');
  await p2.getByText('em Casa nova · Quarto').waitFor();
  await p2.getByRole('button', { name: 'Começar 5 min' }).click();
  await p2.locator('.f-title', { hasText: 'Limpar o fogão' }).waitFor();
  await p2.getByRole('button', { name: 'Encerrar agora' }).click();
  await p2.getByRole('button', { name: 'Concluí' }).click();
  await p2.locator('.f-title', { hasText: 'Abrir as caixas do quarto' }).waitFor(); // mesmo projeto e ambiente, sem dependências
  await p2.screenshot({ path: path.join(OUT, '07c-foco-proxima.png') });
  await p2.getByRole('button', { name: 'Voltar para a lista' }).click();
  const st = await p2.evaluate(async () => {
    const req = indexedDB.open('kemeth');
    const db = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const all = await new Promise((r) => { const q = db.transaction('tasks').objectStore('tasks').getAll(); q.onsuccess = () => r(q.result); });
    db.close();
    const by = (n) => all.find((t) => t.title === n);
    return { abrir: [by('Abrir as caixas do quarto').state, by('Abrir as caixas do quarto').minutesStarted], fogao: [by('Limpar o fogão').done, by('Limpar o fogão').projectId != null, by('Limpar o fogão').area] };
  });
  if (JSON.stringify(st) !== JSON.stringify({ abrir: ['and', 10], fogao: [true, true, 'Quarto'] })) throw new Error('estado depois do foco: ' + JSON.stringify(st));
  await p2.close();
  // a outra aba (relógio real) também viu o foco pelo banco: fecha a tela, se abriu
  const focoAberto = page.getByRole('dialog', { name: 'Foco' });
  if (await focoAberto.isVisible()) await focoAberto.getByRole('button', { name: 'Fechar' }).click();

  step('Aviso fora do app: notificação que não é silenciosa e fica na tela');
  await ctx.grantPermissions(['notifications']);
  const p3 = await ctx.newPage();
  await p3.addInitScript(() => {
    window.__notif = [];
    window.__hidden = false;
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' }); // o Chromium de teste não concede
    Object.defineProperty(document, 'visibilityState', { get: () => (window.__hidden ? 'hidden' : 'visible') });
    const show = ServiceWorkerRegistration.prototype.showNotification;
    ServiceWorkerRegistration.prototype.showNotification = function (t, o) { window.__notif.push({ t, o }); return show.call(this, t, o); };
    const play = HTMLMediaElement.prototype.play;
    window.__som = 0;
    HTMLMediaElement.prototype.play = function () { if (!this.muted) window.__som++; return play.call(this); };
  });
  await p3.clock.install();
  await p3.goto(URL);
  await p3.waitForFunction(() => navigator.serviceWorker.controller);
  await p3.getByRole('button', { name: 'Ajustes e backup' }).click();
  await p3.getByRole('button', { name: 'Testar o aviso em 1 minuto' }).click();
  await p3.getByRole('button', { name: /Voltar ao foco: Teste do aviso/ }).waitFor();
  await p3.evaluate(() => { window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); }); // foi para outro app
  await p3.clock.fastForward('01:01');
  await p3.waitForFunction(() => window.__notif.length > 0, null, { timeout: 5000 });
  const n = await p3.evaluate(() => ({ ...window.__notif[0].o, title: window.__notif[0].t, som: window.__som }));
  if (!(n.requireInteraction === true && n.silent === false && n.renotify === true && n.vibrate.length && n.som === 0)) throw new Error('notificação de fim: ' + JSON.stringify(n));
  await p3.clock.runFor('00:13');
  const repetidas = await p3.evaluate(() => window.__notif.length);
  if (repetidas < 3) throw new Error('o aviso deveria repetir a cada 6 s; avisos: ' + repetidas);
  await p3.evaluate(() => { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); }); // voltou ao app
  await p3.clock.runFor('00:20');
  if ((await p3.evaluate(() => window.__notif.length)) !== repetidas) throw new Error('voltar ao app deveria parar as repetições');
  await p3.getByText('Tempo encerrado').waitFor();
  await p3.getByRole('button', { name: 'Parar por agora' }).click();
  await p3.getByRole('dialog', { name: 'Foco' }).waitFor({ state: 'detached' });
  await p3.getByRole('button', { name: /Voltar ao foco/ }).waitFor({ state: 'detached' }); // gravado
  await p3.close();
  const focoAberto2 = page.getByRole('dialog', { name: 'Foco' });
  if (await focoAberto2.isVisible()) await focoAberto2.getByRole('button', { name: 'Fechar' }).click();

  await page.goto(URL);
  await page.getByRole('button', { name: 'Finanças', exact: true }).click();
  step('Botão voltar do Android fecha a folha');
  await page.getByRole('button', { name: 'O que faço agora?' }).click();
  await page.waitForSelector('.sheet');
  await page.goBack();
  await page.waitForSelector('.sheet', { state: 'detached' });

  step('Funciona sem internet');
  await page.waitForFunction(() => navigator.serviceWorker?.controller || navigator.serviceWorker?.ready);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('text=O que realmente importa hoje', { timeout: 5000 });
  step('Fonte Atkinson Hyperlegible carregada sem internet');
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    const loaded = [...document.fonts].filter((f) => f.family.includes('Atkinson Hyperlegible') && f.status === 'loaded');
    return { loaded: loaded.map((f) => f.weight), check: document.fonts.check('17px "Atkinson Hyperlegible"'), body: getComputedStyle(document.body).fontFamily };
  });
  console.log('   fonte:', JSON.stringify(font));
  if (!font.check || !font.loaded.includes('400') || !font.loaded.includes('700')) throw new Error('fonte não carregou offline');
  const titleFont = await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('500 24px Literata') && [...document.fonts].some((f) => f.family.includes('Literata') && f.status === 'loaded'); });
  if (!titleFont) throw new Error('Literata não carregou offline');
  await ctx.setOffline(false);
  if (external.size) throw new Error('requisições externas: ' + [...external].join(', '));
  console.log('   nenhuma requisição para fora do app');

  await browser.close();
  if (errors.length) {
    console.error('ERROS:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('OK — fluxo completo sem erros. Screenshots em', OUT, today ? '' : '');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
