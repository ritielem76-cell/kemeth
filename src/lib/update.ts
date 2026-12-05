import { focusState } from './focusSession';
/**
 * Atualização automática do app.
 * Quando uma versão nova é publicada, o service worker a baixa em segundo plano e assume.
 * Aqui o app recarrega sozinho — mas nunca no meio de algo: se houver uma folha aberta
 * ou um campo em edição, espera você terminar (ou sair do app).
 * Os dados ficam no IndexedDB e não são tocados pela atualização.
 */
const isBusy = () => {
  const a = document.activeElement;
  return focusState.active || !!document.querySelector('.overlay, .full, .focus-screen') || (a instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
};

export function setupAutoUpdate() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  const hadController = !!sw.controller; // na primeira instalação não há o que recarregar
  let waiting = 0;

  const reloadWhenFree = () => {
    if ((document.visibilityState === 'hidden' && !focusState.active) || !isBusy()) return location.reload();
    if (!waiting) waiting = window.setInterval(() => !isBusy() && location.reload(), 3000);
  };
  sw.addEventListener('controllerchange', () => hadController && reloadWhenFree());

  // procura versão nova sempre que o app volta para a frente, e a cada hora
  const check = () => sw.getRegistration().then((r) => r?.update()).catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
    else if (waiting && !focusState.active) location.reload();
  });
  window.setInterval(check, 60 * 60 * 1000);
}
