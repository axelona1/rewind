import { describe, expect, it } from 'vitest';
import {
  createVoiceController,
  getSpeechRecognitionCtor,
  voiceErrorMessage,
  type SpeechRecognitionLike,
  type VoiceErrorEvent,
  type VoiceRecognitionEvent,
} from './voice';

class FakeRecognition implements SpeechRecognitionLike {
  static instances: FakeRecognition[] = [];
  lang = '';
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((event: VoiceRecognitionEvent) => void) | null = null;
  onerror: ((event: VoiceErrorEvent) => void) | null = null;
  onend: (() => void) | null = null;
  onstart: (() => void) | null = null;
  started = false;
  stopped = false;
  aborted = false;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start(): void {
    this.started = true;
  }

  stop(): void {
    this.stopped = true;
  }

  abort(): void {
    this.aborted = true;
  }

  emitResult(transcript: string, isFinal: boolean): void {
    this.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: { isFinal, length: 1, 0: { transcript } },
      },
    });
  }

  emitError(error: string): void {
    this.onerror?.({ error });
  }

  emitEnd(): void {
    this.onend?.();
  }
}

describe('voice request support', () => {
  it('detects SpeechRecognition and webkitSpeechRecognition, otherwise returns null', () => {
    expect(getSpeechRecognitionCtor(undefined)).toBeNull();
    expect(getSpeechRecognitionCtor({})).toBeNull();
    expect(getSpeechRecognitionCtor({ SpeechRecognition: FakeRecognition })).toBe(
      FakeRecognition,
    );
    expect(getSpeechRecognitionCtor({ webkitSpeechRecognition: FakeRecognition })).toBe(
      FakeRecognition,
    );
  });

  it('is hidden (unsupported) without throwing when the browser has no speech API', () => {
    const controller = createVoiceController({
      ctor: null,
      onTranscript: () => {},
      onError: () => {},
    });
    expect(controller.supported).toBe(false);
    expect(() => controller.start()).not.toThrow();
    expect(() => controller.toggle()).not.toThrow();
    expect(() => controller.setLang('es-ES')).not.toThrow();
    expect(controller.getLang()).toBe('es-ES');
  });

  it('streams interim and final transcripts, switches language, and maps errors to English', () => {
    FakeRecognition.instances = [];
    const transcripts: Array<{ text: string; final: boolean }> = [];
    const errors: string[] = [];
    const listening: boolean[] = [];
    const controller = createVoiceController({
      ctor: FakeRecognition,
      onTranscript: (text, final) => transcripts.push({ text, final }),
      onError: (message) => errors.push(message),
      onListeningChange: (value) => listening.push(value),
    });

    expect(controller.supported).toBe(true);
    controller.start();
    const first = FakeRecognition.instances[0];
    expect(first.started).toBe(true);
    expect(first.lang).toBe('en-US');
    expect(first.interimResults).toBe(true);
    expect(controller.isListening()).toBe(true);

    first.emitResult('late jumps', false);
    first.emitResult('late jumps feel unfair', true);
    expect(transcripts).toEqual([
      { text: 'late jumps', final: false },
      { text: 'late jumps feel unfair', final: true },
    ]);

    controller.setLang('es-ES');
    expect(first.aborted).toBe(true);
    const second = FakeRecognition.instances[1];
    expect(second.lang).toBe('es-ES');
    expect(second.started).toBe(true);

    second.emitError('not-allowed');
    expect(errors[0]).toMatch(/Microphone access was denied/);
    expect(voiceErrorMessage('no-speech')).toMatch(/No speech detected/);
    expect(voiceErrorMessage('audio-capture')).toMatch(/No microphone found/);
    expect(voiceErrorMessage('network')).toMatch(/unavailable/i);
    expect(voiceErrorMessage('weird')).toMatch(/Voice input stopped with an error/);

    second.emitEnd();
    expect(controller.isListening()).toBe(false);
    expect(listening[listening.length - 1]).toBe(false);

    controller.start();
    const third = FakeRecognition.instances[2];
    controller.stop();
    expect(third.stopped).toBe(true);
    third.emitEnd();
    controller.destroy();
  });
});
