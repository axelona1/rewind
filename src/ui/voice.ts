/**
 * Thin wrapper around the browser Web Speech API (SpeechRecognition).
 * No external speech service is called by REWIND itself: recognition is
 * delegated entirely to the browser's built-in implementation when present.
 */

export type VoiceLanguage = 'en-US' | 'es-ES';

export interface VoiceAlternative {
  transcript: string;
  confidence?: number;
}

export interface VoiceResult {
  isFinal: boolean;
  length: number;
  [index: number]: VoiceAlternative;
}

export interface VoiceResultList {
  length: number;
  [index: number]: VoiceResult;
}

export interface VoiceRecognitionEvent {
  resultIndex: number;
  results: VoiceResultList;
}

export interface VoiceErrorEvent {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: VoiceRecognitionEvent) => void) | null;
  onerror: ((event: VoiceErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionCtor(
  win: unknown = typeof window !== 'undefined' ? window : undefined,
): SpeechRecognitionCtor | null {
  if (!win || typeof win !== 'object') {
    return null;
  }
  const record = win as Record<string, unknown>;
  const ctor = (record.SpeechRecognition ?? record.webkitSpeechRecognition) as
    | SpeechRecognitionCtor
    | undefined;
  return typeof ctor === 'function' ? ctor : null;
}

export function voiceErrorMessage(code: string): string {
  switch (code) {
    case 'no-speech':
      return 'No speech detected. Press the mic and try again.';
    case 'audio-capture':
      return 'No microphone found. Check your microphone and try again.';
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access was denied. Allow the microphone in your browser and try again.';
    case 'network':
      return 'Voice recognition is unavailable right now: the browser speech service could not be reached.';
    case 'language-not-supported':
      return 'Voice recognition does not support this language in your browser.';
    default:
      return `Voice input stopped with an error (${code || 'unknown'}). Please try again.`;
  }
}

export interface VoiceControllerOptions {
  lang?: VoiceLanguage;
  onTranscript: (transcript: string, isFinal: boolean) => void;
  onError: (message: string) => void;
  onListeningChange?: (listening: boolean) => void;
  ctor?: SpeechRecognitionCtor | null;
}

export interface VoiceController {
  readonly supported: boolean;
  isListening(): boolean;
  getLang(): VoiceLanguage;
  setLang(lang: VoiceLanguage): void;
  start(): void;
  stop(): void;
  toggle(): void;
  destroy(): void;
}

export function createVoiceController(options: VoiceControllerOptions): VoiceController {
  const Ctor = options.ctor !== undefined ? options.ctor : getSpeechRecognitionCtor();
  let lang: VoiceLanguage = options.lang ?? 'en-US';
  let current: SpeechRecognitionLike | null = null;
  let listening = false;

  function setListening(next: boolean): void {
    if (listening === next) {
      return;
    }
    listening = next;
    options.onListeningChange?.(next);
  }

  function detach(rec: SpeechRecognitionLike): void {
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    rec.onstart = null;
  }

  if (!Ctor) {
    return {
      supported: false,
      isListening: () => false,
      getLang: () => lang,
      setLang: (next) => {
        lang = next;
      },
      start: () => {},
      stop: () => {},
      toggle: () => {},
      destroy: () => {},
    };
  }

  const RecognitionCtor: SpeechRecognitionCtor = Ctor;

  function start(): void {
    if (current) {
      return;
    }

    const rec = new RecognitionCtor();
    rec.lang = lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      if (current !== rec) {
        return;
      }
      let transcript = '';
      let isFinal = false;
      for (let index = 0; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result && result.length > 0) {
          transcript += result[0].transcript;
        }
        if (result?.isFinal) {
          isFinal = true;
        }
      }
      const trimmed = transcript.trim();
      if (trimmed.length > 0) {
        options.onTranscript(trimmed, isFinal);
      }
    };

    rec.onerror = (event) => {
      if (current !== rec) {
        return;
      }
      if (event.error === 'aborted') {
        return;
      }
      options.onError(voiceErrorMessage(event.error));
    };

    rec.onend = () => {
      if (current !== rec) {
        return;
      }
      current = null;
      setListening(false);
    };

    current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      current = null;
      setListening(false);
      options.onError('Voice input could not start. Please try again.');
    }
  }

  function stop(): void {
    const rec = current;
    if (!rec) {
      return;
    }
    try {
      rec.stop();
    } catch {
      detach(rec);
      current = null;
      setListening(false);
    }
  }

  function abort(): void {
    const rec = current;
    if (!rec) {
      setListening(false);
      return;
    }
    detach(rec);
    current = null;
    setListening(false);
    try {
      rec.abort();
    } catch {
      // Ignore abort errors; the instance is already detached.
    }
  }

  return {
    supported: true,
    isListening: () => listening,
    getLang: () => lang,
    setLang(next: VoiceLanguage): void {
      if (next === lang) {
        return;
      }
      lang = next;
      if (listening) {
        abort();
        start();
      }
    },
    start,
    stop,
    toggle(): void {
      if (listening) {
        stop();
      } else {
        start();
      }
    },
    destroy(): void {
      abort();
    },
  };
}
