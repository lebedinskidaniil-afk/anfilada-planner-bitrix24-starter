'use client';

import { useEffect, useRef, useState } from 'react';

type SpeechInput = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechInput;
  webkitSpeechRecognition?: new () => SpeechInput;
};

export function DictationButton({ onText, disabled }: { onText: (text: string) => void; disabled: boolean }) {
  const input = useRef<SpeechInput | null>(null);
  const callback = useRef(onText);
  callback.current = onText;
  const [listening, setListening] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => () => {
    const speech = input.current;
    if (speech) {
      speech.onend = null;
      speech.onerror = null;
      speech.onresult = null;
      speech.abort();
    }
  }, []);

  function dictate() {
    if (input.current) {
      input.current.stop();
      return;
    }
    const browser = window as SpeechWindow;
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Recognition) {
      setStatus('В этом браузере доступен ввод с клавиатуры. На телефоне можно использовать микрофон клавиатуры.');
      return;
    }
    const speech = new Recognition();
    input.current = speech;
    speech.lang = 'ru-RU';
    speech.interimResults = false;
    let received = false;
    let failed = false;
    speech.onresult = ({ results }) => {
      const text = Array.from(results, (result) => result[0]?.transcript ?? '').join(' ').trim();
      if (!text) return;
      received = true;
      callback.current(text);
      setStatus('Текст распознан. Проверьте название перед созданием задачи.');
    };
    speech.onerror = ({ error }) => {
      failed = true;
      setStatus(error === 'not-allowed' || error === 'service-not-allowed'
        ? 'Разрешите микрофон в браузере или введите название вручную.'
        : 'Распознавание не удалось. Попробуйте ещё раз или введите название вручную.');
    };
    speech.onend = () => {
      input.current = null;
      setListening(false);
      if (!received && !failed) setStatus('Речь не распознана. Попробуйте ещё раз.');
    };
    try {
      speech.start();
      setListening(true);
      setStatus('Микрофон включён. Назовите задачу.');
    } catch {
      input.current = null;
      setStatus('Микрофон недоступен. Введите название вручную.');
    }
  }

  return (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <button type="button" disabled={disabled} aria-pressed={listening} onClick={dictate}
        className="btn-brutal min-h-9 px-2 py-1 text-sm font-semibold">
        {listening ? 'Остановить диктовку' : 'Продиктовать задачу'}
      </button>
      {status && <span role="status" className="text-xs text-ink-muted">{status}</span>}
    </div>
  );
}
