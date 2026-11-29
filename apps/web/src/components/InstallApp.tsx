import { useEffect, useState } from 'react';
import { Modal } from './ui';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

/** iPhone/iPad (включно з iPad, що прикидається Mac) — там встановлення лише через «Поділитися» */
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Кнопка «Встановити як додаток» у шапці */
export function InstallApp() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandalone());
  const [iosHelp, setIosHelp] = useState(false);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed) return null;
  const ios = isIos();
  if (!deferred && !ios) return null;

  const install = async () => {
    if (deferred) {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      if (outcome === 'accepted') setInstalled(true);
      setDeferred(null);
    } else setIosHelp(true);
  };

  return (
    <>
      <button className="btn sm install-btn" onClick={install} title="Встановити JVof games як додаток">
        📲 <span className="hide-sm">Встановити</span>
      </button>
      {iosHelp && (
        <Modal title="Встановити на iPhone / iPad" onClose={() => setIosHelp(false)}>
          <ol className="col" style={{ paddingLeft: '1.2rem', gap: '0.5rem', margin: 0 }}>
            <li>
              Відкрийте сайт у <b>Safari</b>.
            </li>
            <li>
              Натисніть <b>«Поділитися»</b> <span aria-hidden>⬆️</span> (квадрат зі стрілкою — внизу на iPhone, вгорі праворуч на iPad).
            </li>
            <li>
              Оберіть <b>«На початковий екран»</b> і натисніть <b>«Додати»</b>.
            </li>
          </ol>
          <p className="faint" style={{ marginTop: '0.8rem' }}>
            Після цього JVof games відкриватиметься з іконки як окремий додаток, на весь екран.
          </p>
        </Modal>
      )}
    </>
  );
}
