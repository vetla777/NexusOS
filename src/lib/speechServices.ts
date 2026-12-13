import type {
  VoiceChartSeries,
  VoiceConversationTurn,
  VoicePendingAction,
  VoiceResponseMode,
  WorkspaceDataset,
} from '../types/nexus';
import { apiPost } from './apiClient';

// --- Modular Speech & Conversation Architecture (Module 09) ---

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string; confidence: number };
  }>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export class SpeechInputService {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private recognition: BrowserSpeechRecognition | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private active = false;

  static isBrowserSpeechRecognitionSupported(): boolean {
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }

  static isMediaRecorderSupported(): boolean {
    return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
  }

  async startVisualizationMic(): Promise<AnalyserNode | null> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access is not available in this browser context.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      this.audioCtx = new AudioCtx();
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 64;
      source.connect(this.analyser);
    }
    return this.analyser;
  }

  async startRecording(options: {
    provider: 'BROWSER' | 'GEMINI';
    onInterimTranscript?: (text: string) => void;
    onFinalTranscript?: (text: string) => void;
    onGeminiAudioCaptured?: (base64Audio: string, mimeType: string) => void;
    onError?: (message: string) => void;
    onEnded?: () => void;
  }): Promise<AnalyserNode | null> {
    this.stop();
    this.active = true;

    const analyser = await this.startVisualizationMic();

    if (options.provider === 'BROWSER' && SpeechInputService.isBrowserSpeechRecognitionSupported()) {
      const w = window as unknown as {
        SpeechRecognition?: new () => BrowserSpeechRecognition;
        webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
      };
      const RecognitionCtor = w.SpeechRecognition || w.webkitSpeechRecognition!;
      const rec = new RecognitionCtor();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-US';

      let finalBuffer = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const r = ev.results[i];
          if (r.isFinal) finalBuffer += `${r[0].transcript} `;
          else interim += r[0].transcript;
        }
        const combined = `${finalBuffer}${interim}`.trim();
        if (combined && options.onInterimTranscript) {
          options.onInterimTranscript(combined);
        }
        if (finalBuffer.trim() && options.onFinalTranscript) {
          const ready = finalBuffer.trim();
          finalBuffer = '';
          options.onFinalTranscript(ready);
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed') {
          options.onError?.('Microphone permission was denied. Allow microphone access in your browser site settings or use the text input fallback.');
        } else if (ev.error !== 'aborted') {
          options.onError?.(`Speech recognition error: ${ev.error}. You can switch to Gemini Audio Mode or type below.`);
        }
      };

      rec.onend = () => {
        this.cleanupTracks();
        if (this.active) {
          this.active = false;
          options.onEnded?.();
        }
      };

      this.recognition = rec;
      rec.start();
      return analyser;
    }

    // Gemini Audio Mode fallback / explicit capture
    if (!this.stream || typeof MediaRecorder === 'undefined') {
      this.cleanupTracks();
      throw new Error('Audio recording is not supported in this browser. Use the text input below.');
    }

    const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';

    const recorder = new MediaRecorder(this.stream, { mimeType: preferredMime });
    this.recordedChunks = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.recordedChunks.push(ev.data);
    };
    recorder.onstop = async () => {
      const chunks = this.recordedChunks;
      this.recordedChunks = [];
      this.cleanupTracks();
      this.active = false;
      options.onEnded?.();
      if (chunks.length === 0) return;

      const blob = new Blob(chunks, { type: preferredMime });
      const arrayBuf = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);
      options.onGeminiAudioCaptured?.(base64, preferredMime);
    };

    this.mediaRecorder = recorder;
    recorder.start();
    return analyser;
  }

  stop(): void {
    this.active = false;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore stop error if already stopped
      }
      this.recognition = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        this.cleanupTracks();
      }
    } else {
      this.cleanupTracks();
    }
  }

  private cleanupTracks(): void {
    if (this.stream) {
      for (const t of this.stream.getTracks()) {
        t.stop();
      }
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => undefined);
      this.audioCtx = null;
    }
    this.analyser = null;
  }
}

export class SpeechOutputService {
  private currentAudio: HTMLAudioElement | null = null;
  private muted = false;

  setMuted(mute: boolean): void {
    this.muted = mute;
    if (mute) this.stopSpeaking();
  }

  isMuted(): boolean {
    return this.muted;
  }

  stopSpeaking(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (this.currentAudio) {
      this.currentAudio.pause();
      this.currentAudio.src = '';
      this.currentAudio = null;
    }
  }

  async speak(
    text: string,
    options: {
      workspaceId: string;
      provider: 'BROWSER' | 'GEMINI';
      onStart?: () => void;
      onEnd?: () => void;
      onError?: (err: string) => void;
    },
  ): Promise<void> {
    this.stopSpeaking();
    if (this.muted || !text.trim()) {
      options.onEnd?.();
      return;
    }

    if (options.provider === 'GEMINI') {
      try {
        options.onStart?.();
        const res = await apiPost<{ base64Wav: string; mimeType: string }>('/api/voice/tts', {
          workspaceId: options.workspaceId,
          text,
          voiceName: 'Kore',
        });
        if (this.muted) {
          options.onEnd?.();
          return;
        }
        const audio = new Audio(`data:${res.mimeType};base64,${res.base64Wav}`);
        this.currentAudio = audio;
        audio.onended = () => {
          this.currentAudio = null;
          options.onEnd?.();
        };
        audio.onerror = () => {
          this.currentAudio = null;
          options.onError?.('Unable to play synthesized audio.');
          options.onEnd?.();
        };
        await audio.play();
        return;
      } catch {
        // Gracefully fall back to browser speech synthesis if Gemini TTS fails
      }
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      options.onStart?.();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.02;
      utter.pitch = 1.0;
      utter.onend = () => options.onEnd?.();
      utter.onerror = () => options.onEnd?.();
      window.speechSynthesis.speak(utter);
    } else {
      options.onEnd?.();
    }
  }
}

export class ConversationService {
  static buildHistoryPayload(turns: VoiceConversationTurn[]) {
    return turns.slice(-10).map((t) => ({
      role: t.role,
      transcript: t.transcript,
      resolvedTopic: t.resolvedTopic,
    }));
  }

  static buildSessionSummaryText(turns: VoiceConversationTurn[]): string {
    return turns
      .map((t) => `${t.role === 'user' ? 'Executive' : 'NexusOS'}: ${t.role === 'user' ? t.transcript : t.spokenSummary || t.transcript}`)
      .join('\n')
      .slice(0, 3900);
  }
}

export class BusinessContextService {
  static summarizeWorkspaceScope(dataset: WorkspaceDataset): {
    businessName: string;
    currency: string;
    reportingPeriod: string;
    hasFinancials: boolean;
    hasInventory: boolean;
  } {
    return {
      businessName: dataset.profile?.businessName || 'Active Workspace',
      currency: dataset.profile?.currency || 'USD',
      reportingPeriod: dataset.profile?.reportingPeriod || 'Monthly',
      hasFinancials: dataset.sales.length > 0 || dataset.expenses.length > 0,
      hasInventory: dataset.inventory.length > 0,
    };
  }
}

export interface VoiceConverseApiResponse {
  transcript: string;
  spokenSummary: string;
  resolvedTopic: string;
  responseMode: VoiceResponseMode;
  invokedTools: string[];
  supportingData: Array<{ metric: string; value: string; source: string }>;
  chartData?: VoiceChartSeries;
  followUpSuggestions: string[];
  confidenceNote: string;
  pendingAction?: VoicePendingAction;
  modelUsed: string;
}

export class GeminiVoiceClientService {
  static transcribeAudio(workspaceId: string, base64Audio: string, mimeType: string) {
    return apiPost<{ transcript: string; modelUsed: string }>('/api/voice/transcribe', {
      workspaceId,
      base64Audio,
      mimeType,
    });
  }

  static converse(
    workspaceId: string,
    utterance: string,
    inputMode: 'VOICE' | 'TEXT',
    responseMode: VoiceResponseMode,
    turns: VoiceConversationTurn[],
    dataset: WorkspaceDataset,
  ) {
    return apiPost<VoiceConverseApiResponse>('/api/voice/converse', {
      workspaceId,
      utterance,
      inputMode,
      responseMode,
      conversationHistory: ConversationService.buildHistoryPayload(turns),
      dataset,
    });
  }

  static prepareApprovedAction(
    workspaceId: string,
    pendingAction: VoicePendingAction,
    dataset: WorkspaceDataset,
  ) {
    return apiPost<{
      collection: 'operationsTasks' | 'recommendations' | 'scenarios';
      record: Record<string, unknown>;
      verifiedOutcome: string;
    }>('/api/voice/execute-action', {
      workspaceId,
      pendingAction,
      dataset,
    });
  }
}
