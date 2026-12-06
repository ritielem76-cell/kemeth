import { notifyPermission, readAlertLog } from '../lib/focus';

const hm = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dur = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

/**
 * Diagnóstico do aviso de fim do foco: o que aconteceu no último aviso, neste celular.
 * Mostra se a permissão está ativa e se o Android deixou o Kemeth rodando até a hora.
 */
export function AlertDiagnosis() {
  const perm = notifyPermission();
  const log = readAlertLog();
  const delay = log ? log.firedAt - log.endsAt : 0;
  const stopped = log ? log.endsAt - log.lastTick : 0;
  return (
    <div className="diag" aria-label="Diagnóstico do aviso">
      <div className="eyebrow">Diagnóstico do aviso</div>
      <div>
        Notificações: <b>{perm}</b>
      </div>
      {perm === 'bloqueada' && (
        <p className="notice-block small">
          O Kemeth não pode mostrar notificações. Configurações do celular → Apps → Kemeth → Notificações → ativar. Se o Kemeth não aparecer: Chrome → Configurações do site → Notificações → permitir este site.
        </p>
      )}
      {log ? (
        <ul className="small">
          <li>Último fim de tempo: {hm(log.endsAt)}</li>
          <li>
            O Kemeth percebeu às {hm(log.firedAt)}
            {delay > 3000 ? <> · <b>{dur(delay)} de atraso</b></> : ' · na hora'}
          </li>
          {stopped > 5000 && (
            <li>
              Antes disso, o Kemeth ficou <b>parado {dur(stopped)}</b> (o Android pausou o app)
            </li>
          )}
          <li>Estava {log.visible ? 'na tela' : 'fora da tela'}</li>
          {log.notify !== '—' && <li>Notificação: {log.notify}</li>}
          {log.sound && <li>Som: {log.sound}</li>}
        </ul>
      ) : (
        <p className="muted small">Ainda não houve aviso registrado.</p>
      )}
    </div>
  );
}
