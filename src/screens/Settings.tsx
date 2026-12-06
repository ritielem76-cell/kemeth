import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Settings } from '../db/types';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Field, Segmented, Sheet, Switch, useToast } from '../components/ui';
import { AlertDiagnosis } from '../components/AlertDiagnosis';
import { askNotify, notifyEnd, primeAudio, testAlarm } from '../lib/focus';
import { describeBackup, downloadJSON, exportData, importData, validateBackup } from '../lib/backup';

export async function saveSettings(patch: Partial<Omit<Settings, 'id'>>) {
  const cur = (await db.settings.get('main')) ?? { id: 'main' as const, theme: 'light' as const };
  await db.settings.put({ ...cur, ...patch });
}

export function SettingsSheet() {
  const { close } = useApp();
  const toast = useToast();
  const { date } = useNow();
  const settings = useLiveQuery(() => db.settings.get('main'), []);
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');

  async function doExport() {
    const data = await exportData(db);
    downloadJSON(data, `kemeth-backup-${date}.json`);
    await saveSettings({ lastBackupAt: Date.now() });
    toast({ text: 'Backup salvo em Downloads.' });
  }

  async function doImport(file: File) {
    setError('');
    try {
      let json: unknown;
      try {
        json = JSON.parse(await file.text());
      } catch {
        throw new Error('Não foi possível ler o arquivo. Escolha um arquivo .json de backup do Kemeth.');
      }
      const backup = validateBackup(json, db);
      const ok = confirm(
        `Este backup contém: ${describeBackup(backup)}.\n\n` +
          'Restaurar vai SUBSTITUIR todos os dados atuais deste aparelho. ' +
          'Antes, uma cópia dos dados atuais será salva em Downloads. Continuar?',
      );
      if (!ok) return;
      // cópia de segurança do estado atual, para poder voltar atrás
      downloadJSON(await exportData(db), `kemeth-antes-de-restaurar-${date}.json`);
      await importData(db, backup);
      toast({ text: 'Backup restaurado.' });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível restaurar.');
    }
  }

  return (
    <Sheet title="Ajustes" onClose={close}>
      <div className="form">
        <section className="card">
          <h2>Aparência</h2>
          <Segmented
            label="Tema"
            value={settings?.theme === 'dark' ? 'dark' : 'light'}
            onChange={(theme) => saveSettings({ theme })}
            options={[{ value: 'light', label: 'Claro' }, { value: 'dark', label: 'Escuro' }]}
          />
          <div style={{ marginTop: 8 }}>
            <Switch
              label="Movimento reduzido"
              hint="Troca as animações por transições curtas, sem deslocamento nem pó de ouro."
              checked={settings?.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches}
              onChange={(v) => saveSettings({ reducedMotion: v })}
            />
          </div>
        </section>

        <section>
          <h3 style={{ margin: '0 0 6px' }}>Aviso do foco</h3>
          <p className="muted small" style={{ marginTop: 0 }}>
            O alarme usa o volume de mídia (o mesmo da música). Ele toca até você tocar na tela.
          </p>
          <div className="btn-row">
            <button className="btn soft" onClick={() => void testAlarm()}>Testar o alarme</button>
            <button className="btn soft" onClick={() => { void askNotify().then(() => notifyEnd('Teste')).then((r) => toast({ text: `Notificação: ${r}.` })); }}>Testar notificação</button>
          </div>
          <button
            className="btn block"
            style={{ marginTop: 8 }}
            onClick={async () => {
              primeAudio();
              await askNotify();
              await saveSettings({ focus: { title: 'Teste do aviso', action: '', total: 60_000, endsAt: Date.now() + 60_000, pausedLeft: null, phase: 'running', logged: 0 } });
              close();
              toast({ text: 'Aviso de teste em 1 minuto. Pode sair do app.' });
            }}
          >
            Testar o aviso em 1 minuto
          </button>
          <AlertDiagnosis />
          <p className="muted small">Versão {__BUILD__}</p>
        </section>

        <section className="card">
          <h2>Sono</h2>
          <div className="field-row">
            <Field label="Acordar">
              <input className="input" type="time" value={settings?.wakeTime ?? ''} onChange={(e) => saveSettings({ wakeTime: e.target.value || undefined })} />
            </Field>
            <Field label="Dormir">
              <input className="input" type="time" value={settings?.sleepTime ?? ''} onChange={(e) => saveSettings({ sleepTime: e.target.value || undefined })} />
            </Field>
          </div>
        </section>

        <section className="card">
          <h2>Backup</h2>
          <p className="muted small" style={{ marginTop: 0 }}>
            Seus dados ficam só neste celular. O backup guarda tudo: finanças, contas, tarefas, rotina e configurações. Salve uma cópia de vez em quando (por exemplo, no Google Drive ou enviando para o seu e-mail).
            {settings?.lastBackupAt && <> Último backup: {new Date(settings.lastBackupAt).toLocaleDateString('pt-BR')}.</>}
          </p>
          <div className="btn-row">
            <button className="btn primary" onClick={doExport}><Icon name="download" size={20} /> Exportar</button>
            <button className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" size={20} /> Restaurar</button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) doImport(f);
              e.target.value = '';
            }}
          />
          {error && <div className="error" style={{ marginTop: 8 }}>{error}</div>}
        </section>

        <section className="card">
          <h2>Privacidade</h2>
          <p className="muted small" style={{ margin: 0 }}>
            O Kemeth não tem servidor, conta nem conexão com bancos. Nada do que você registra sai deste aparelho, a não ser os backups que você exporta e os textos que você mesma copia para o Claude.
          </p>
        </section>
      </div>
    </Sheet>
  );
}
