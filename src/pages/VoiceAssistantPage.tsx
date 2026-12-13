import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  BookmarkCheck,
  CheckCircle2,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  UserRole,
  VoiceConversationTurn,
  VoicePendingAction,
  VoiceResponseMode,
  Workspace,
  WorkspaceDataset,
} from '../types/nexus';
import {
  BusinessContextService,
  ConversationService,
  GeminiVoiceClientService,
  SpeechInputService,
  SpeechOutputService,
} from '../lib/speechServices';
import {
  deleteVoiceSessionSummary,
  makeId,
  saveVoiceSessionSummary,
  saveWorkspaceDocument,
  writeAuditLog,
} from '../lib/workspaceService';

interface Props {
  workspace: Workspace;
  user: User;
  role: UserRole;
  dataset: WorkspaceDataset;
  onRefresh: () => Promise<void>;
}

const VOICE_PROMPTS = [
  'How much revenue did we generate this month?',
  'Which products are running low?',
  'Compare this month with the previous month.',
  'Which expenses increased the most?',
  'Run a scenario where monthly operating expenses increase by 10%.',
  'Summarize the five biggest business risks.',
];

type VoiceState = 'IDLE' | 'LISTENING' | 'PROCESSING' | 'SPEAKING';

export function VoiceAssistantPage({ workspace, user, role, dataset, onRefresh }: Props) {
  const browserSpeechSupported = useMemo(
    () => SpeechInputService.isBrowserSpeechRecognitionSupported(),
    [],
  );
  const mediaRecorderSupported = useMemo(
    () => SpeechInputService.isMediaRecorderSupported(),
    [],
  );

  const [provider, setProvider] = useState<'BROWSER' | 'GEMINI'>(
    browserSpeechSupported ? 'BROWSER' : 'GEMINI',
  );
  const [responseMode, setResponseMode] = useState<VoiceResponseMode>('CONCISE');
  const [voiceState, setVoiceState] = useState<VoiceState>('IDLE');
  const [muted, setMuted] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [textInput, setTextInput] = useState('');
  const [turns, setTurns] = useState<VoiceConversationTurn[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [savingSession, setSavingSession] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [permissionInfoExpanded, setPermissionInfoExpanded] = useState(false);

  const inputServiceRef = useRef<SpeechInputService | null>(null);
  const outputServiceRef = useRef<SpeechOutputService | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const turnsRef = useRef<VoiceConversationTurn[]>([]);
  turnsRef.current = turns;

  const contextScope = useMemo(() => BusinessContextService.summarizeWorkspaceScope(dataset), [dataset]);

  useEffect(() => {
    inputServiceRef.current = new SpeechInputService();
    outputServiceRef.current = new SpeechOutputService();
    return () => {
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      inputServiceRef.current?.stop();
      outputServiceRef.current?.stopSpeaking();
    };
  }, []);

  // Reset volatile conversation when switching workspaces so data never crosses tabs
  useEffect(() => {
    inputServiceRef.current?.stop();
    outputServiceRef.current?.stopSpeaking();
    setTurns([]);
    setInterimText('');
    setVoiceState('IDLE');
    setErrorMsg(null);
  }, [workspace.id]);

  const stopWaveform = () => {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx2d = canvas.getContext('2d');
      ctx2d?.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  const startWaveform = (analyser: AnalyserNode | null) => {
    stopWaveform();
    const canvas = canvasRef.current;
    if (!canvas || !analyser) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);

    const draw = () => {
      animFrameRef.current = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(dataArray);
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);

      const barCount = 28;
      const barWidth = Math.max(3, Math.floor((canvas.width - (barCount - 1) * 3) / barCount));
      for (let i = 0; i < barCount; i++) {
        const val = dataArray[i % bufferLength] || 10;
        const pct = Math.max(0.08, val / 255);
        const h = Math.round(pct * (canvas.height - 6));
        const x = i * (barWidth + 3);
        const y = Math.round((canvas.height - h) / 2);
        ctx2d.fillStyle = '#4F46E5';
        ctx2d.fillRect(x, y, barWidth, h);
      }
    };
    draw();
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    outputServiceRef.current?.setMuted(next);
    if (next && voiceState === 'SPEAKING') {
      setVoiceState('IDLE');
    }
  };

  const handleStopSpeaking = () => {
    outputServiceRef.current?.stopSpeaking();
    if (voiceState === 'SPEAKING') {
      setVoiceState('IDLE');
    }
  };

  const processQuery = async (utterance: string, inputMode: 'VOICE' | 'TEXT') => {
    const clean = utterance.trim();
    if (!clean) return;

    outputServiceRef.current?.stopSpeaking();
    setErrorMsg(null);
    setStatusNotice(null);
    setInterimText('');

    const userTurn: VoiceConversationTurn = {
      id: makeId('vusr'),
      role: 'user',
      transcript: clean,
      inputMode,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...turnsRef.current, userTurn];
    setTurns(nextHistory);
    setVoiceState('PROCESSING');

    try {
      const reply = await GeminiVoiceClientService.converse(
        workspace.id,
        clean,
        inputMode,
        responseMode,
        nextHistory,
        dataset,
      );

      const assistantTurn: VoiceConversationTurn = {
        id: makeId('vast'),
        role: 'assistant',
        transcript: reply.spokenSummary,
        spokenSummary: reply.spokenSummary,
        inputMode,
        responseMode: reply.responseMode,
        timestamp: new Date().toISOString(),
        resolvedTopic: reply.resolvedTopic,
        invokedTools: reply.invokedTools,
        supportingData: reply.supportingData,
        chartData: reply.chartData,
        followUpSuggestions: reply.followUpSuggestions,
        confidenceNote: reply.confidenceNote,
        pendingAction: reply.pendingAction,
      };

      setTurns((prev) => [...prev, assistantTurn]);

      if (!muted) {
        await outputServiceRef.current?.speak(reply.spokenSummary, {
          workspaceId: workspace.id,
          provider,
          onStart: () => setVoiceState('SPEAKING'),
          onEnd: () => setVoiceState((curr) => (curr === 'SPEAKING' ? 'IDLE' : curr)),
          onError: (msg) => setErrorMsg(msg),
        });
      } else {
        setVoiceState('IDLE');
      }
    } catch (err) {
      setVoiceState('IDLE');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach voice assistant service.');
    }
  };

  const handleToggleListening = async () => {
    if (voiceState === 'LISTENING') {
      inputServiceRef.current?.stop();
      stopWaveform();
      setVoiceState('IDLE');
      return;
    }

    outputServiceRef.current?.stopSpeaking();
    setErrorMsg(null);
    setInterimText('');

    try {
      setVoiceState('LISTENING');
      const analyser = await inputServiceRef.current!.startRecording({
        provider,
        onInterimTranscript: (txt) => setInterimText(txt),
        onFinalTranscript: (finalTxt) => {
          stopWaveform();
          void processQuery(finalTxt, 'VOICE');
        },
        onGeminiAudioCaptured: async (base64Audio, mimeType) => {
          stopWaveform();
          setVoiceState('PROCESSING');
          try {
            const tr = await GeminiVoiceClientService.transcribeAudio(
              workspace.id,
              base64Audio,
              mimeType,
            );
            if (!tr.transcript) {
              setVoiceState('IDLE');
              setErrorMsg('No speech detected in audio clip. Please try speaking closer to your microphone or type your question.');
              return;
            }
            await processQuery(tr.transcript, 'VOICE');
          } catch (err) {
            setVoiceState('IDLE');
            setErrorMsg(err instanceof Error ? err.message : 'Audio transcription failed.');
          }
        },
        onError: (msg) => {
          stopWaveform();
          setVoiceState('IDLE');
          setErrorMsg(msg);
        },
        onEnded: () => {
          stopWaveform();
          setVoiceState((curr) => (curr === 'LISTENING' ? 'IDLE' : curr));
        },
      });
      startWaveform(analyser);
    } catch (err) {
      stopWaveform();
      setVoiceState('IDLE');
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Microphone access failed. Check browser permissions or use the text input below.',
      );
    }
  };

  const handleApprovePendingAction = async (turnId: string, pendingAction: VoicePendingAction) => {
    if (role === 'VIEWER') {
      setErrorMsg('Viewer role is read-only and cannot approve workspace modifications.');
      return;
    }
    setBusyActionId(pendingAction.actionId);
    setErrorMsg(null);
    try {
      const prepared = await GeminiVoiceClientService.prepareApprovedAction(
        workspace.id,
        pendingAction,
        dataset,
      );
      const docId = makeId(
        prepared.collection === 'operationsTasks'
          ? 'ops'
          : prepared.collection === 'scenarios'
            ? 'scen'
            : 'rec',
      );
      await saveWorkspaceDocument(workspace, prepared.collection, docId, prepared.record);
      await writeAuditLog(
        workspace.id,
        user,
        workspace.authorizedUids,
        `VOICE_APPROVED_${pendingAction.actionType}`,
        docId,
        prepared.verifiedOutcome,
      );

      setTurns((prev) =>
        prev.map((t) =>
          t.id === turnId && t.pendingAction
            ? {
                ...t,
                pendingAction: {
                  ...t.pendingAction,
                  status: 'EXECUTED',
                  verifiedOutcome: prepared.verifiedOutcome,
                },
              }
            : t,
        ),
      );
      setStatusNotice(prepared.verifiedOutcome);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to execute approved action.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRejectPendingAction = (turnId: string) => {
    setTurns((prev) =>
      prev.map((t) =>
        t.id === turnId && t.pendingAction
          ? {
              ...t,
              pendingAction: {
                ...t.pendingAction,
                status: 'CANCELLED',
              },
            }
          : t,
      ),
    );
  };

  const handleSaveSessionOptIn = async () => {
    if (turns.length === 0) return;
    setSavingSession(true);
    setErrorMsg(null);
    try {
      const lastTopic = [...turns].reverse().find((t) => t.resolvedTopic)?.resolvedTopic;
      const firstUser = turns.find((t) => t.role === 'user')?.transcript || 'Executive Voice Briefing';
      await saveVoiceSessionSummary(workspace, user, {
        title: firstUser.slice(0, 90),
        turnCount: turns.length,
        summaryText: ConversationService.buildSessionSummaryText(turns),
        lastTopic,
      });
      setStatusNotice('Opt-in conversation summary saved cleanly (zero raw audio persisted).');
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save session summary.');
    } finally {
      setSavingSession(false);
    }
  };

  const handleDeleteSavedSession = async (sessionId: string) => {
    try {
      await deleteVoiceSessionSummary(workspace.id, sessionId);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete session summary.');
    }
  };

  const handleClearConversation = () => {
    outputServiceRef.current?.stopSpeaking();
    setTurns([]);
    setInterimText('');
    setStatusNotice(null);
    setVoiceState('IDLE');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
            Executive Voice Assistant
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Speak naturally with {contextScope.businessName} ({contextScope.currency},{' '}
            {contextScope.reportingPeriod}). All answers come strictly from verified workspace
            records and tools.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Provider Toggle */}
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 text-xs">
            <button
              type="button"
              disabled={!browserSpeechSupported}
              onClick={() => setProvider('BROWSER')}
              className={`px-2.5 py-1.5 rounded-md font-medium cursor-pointer disabled:opacity-40 ${
                provider === 'BROWSER'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Browser Speech
            </button>
            <button
              type="button"
              onClick={() => setProvider('GEMINI')}
              className={`px-2.5 py-1.5 rounded-md font-medium cursor-pointer ${
                provider === 'GEMINI'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Gemini Audio
            </button>
          </div>

          {/* Concise vs Detailed */}
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setResponseMode('CONCISE')}
              className={`px-2.5 py-1.5 rounded-md font-medium cursor-pointer ${
                responseMode === 'CONCISE'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Concise
            </button>
            <button
              type="button"
              onClick={() => setResponseMode('DETAILED')}
              className={`px-2.5 py-1.5 rounded-md font-medium cursor-pointer ${
                responseMode === 'DETAILED'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Detailed
            </button>
          </div>

          <button
            type="button"
            onClick={handleToggleMute}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-red-500" /> : <Volume2 className="w-3.5 h-3.5 text-indigo-600" />}
            <span>{muted ? 'Unmute Voice' : 'Mute Voice'}</span>
          </button>

          {voiceState === 'SPEAKING' && (
            <button
              type="button"
              onClick={handleStopSpeaking}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop Speaking</span>
            </button>
          )}
        </div>
      </div>

      {/* Privacy & Browser Capability Notice */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="space-y-0.5 text-slate-600 dark:text-slate-400">
          <p className="font-medium text-slate-900 dark:text-slate-200">
            Microphone Privacy & Permission Control
          </p>
          <p>
            Audio capture runs strictly on demand when you press the microphone button. Raw audio is
            never saved by default and background listening is disabled.
            {!browserSpeechSupported &&
              ' Your browser does not support Web Speech Recognition—switch to Gemini Audio or type directly below.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setPermissionInfoExpanded((v) => !v)}
          className="text-indigo-600 dark:text-indigo-400 font-medium underline shrink-0 cursor-pointer"
        >
          {permissionInfoExpanded ? 'Hide Mic Instructions' : 'Mic Permission Help'}
        </button>
      </div>

      {permissionInfoExpanded && (
        <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
          <p className="font-semibold text-slate-900 dark:text-white">How to enable microphone access:</p>
          <p>1. Click the Microphone button below; your browser will prompt to allow microphone access for this site.</p>
          <p>2. In Browser Speech mode, speech stops automatically after your sentence. In Gemini Audio mode, press the microphone button again to finish recording and transcribe.</p>
          <p>3. If your device has no microphone or access is blocked, use the text box below—every voice tool, chart, and approval workflow works identically.</p>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-200 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {errorMsg}
          </span>
          <button type="button" onClick={() => setErrorMsg(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="p-3 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {statusNotice}
          </span>
          <button type="button" onClick={() => setStatusNotice(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {/* Main Voice Stage & Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Voice Channel
              </span>
              <span
                className={`text-xs font-semibold tabular-nums ${
                  voiceState === 'LISTENING'
                    ? 'text-red-600 dark:text-red-400'
                    : voiceState === 'SPEAKING'
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : voiceState === 'PROCESSING'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {voiceState === 'LISTENING'
                  ? 'Listening...'
                  : voiceState === 'PROCESSING'
                    ? 'Querying Business Data...'
                    : voiceState === 'SPEAKING'
                      ? 'Speaking Answer...'
                      : 'Ready'}
              </span>
            </div>

            <div className="flex flex-col items-center py-3 space-y-4">
              <button
                type="button"
                disabled={voiceState === 'PROCESSING' || (!browserSpeechSupported && !mediaRecorderSupported)}
                onClick={handleToggleListening}
                aria-label={voiceState === 'LISTENING' ? 'Stop listening' : 'Start speaking'}
                className={`w-20 h-20 rounded-full flex items-center justify-center transition-all shadow-sm cursor-pointer disabled:opacity-50 ${
                  voiceState === 'LISTENING'
                    ? 'bg-red-600 hover:bg-red-700 text-white ring-4 ring-red-500/25'
                    : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                }`}
              >
                {voiceState === 'LISTENING' ? <MicOff className="w-8 h-8" /> : <Mic className="w-8 h-8" />}
              </button>

              <p className="text-xs text-center text-slate-600 dark:text-slate-400">
                {voiceState === 'LISTENING'
                  ? provider === 'GEMINI'
                    ? 'Recording audio — press again to transcribe & submit'
                    : 'Listening for your executive question...'
                  : provider === 'GEMINI'
                    ? 'Press microphone to record clip (Gemini 3.5 Transcribe)'
                    : 'Press microphone and ask a question'}
              </p>

              {/* Live Audio Visualization */}
              <canvas
                ref={canvasRef}
                width={260}
                height={44}
                className="w-full h-11 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              />

              {interimText && (
                <div className="w-full p-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 text-xs text-indigo-900 dark:text-indigo-200">
                  <span className="font-medium">Live transcript: </span>
                  {interimText}
                </div>
              )}
            </div>

            {/* Text Fallback Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!textInput.trim() || voiceState === 'PROCESSING') return;
                const q = textInput;
                setTextInput('');
                void processQuery(q, 'TEXT');
              }}
              className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-4"
            >
              <label
                htmlFor="voice-text-fallback"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Text Input Fallback
              </label>
              <div className="flex gap-2">
                <input
                  id="voice-text-fallback"
                  type="text"
                  maxLength={1000}
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Ask about revenue, stock, risks..."
                  className="flex-1 min-w-0 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={!textInput.trim() || voiceState === 'PROCESSING'}
                  className="px-3 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                  aria-label="Send query"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </form>
          </div>

          {/* Executive Voice Prompts */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Try Asking
            </h2>
            <div className="space-y-1.5">
              {VOICE_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  disabled={voiceState === 'PROCESSING'}
                  onClick={() => void processQuery(p, 'TEXT')}
                  className="w-full text-left px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          {/* Opt-in Saved Summaries */}
          {(dataset.voiceSessions || []).length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Saved Opt-In Summaries
              </h2>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {(dataset.voiceSessions || []).map((vs) => (
                  <div
                    key={vs.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-slate-900 dark:text-white line-clamp-1">
                        {vs.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSavedSession(vs.id)}
                        className="text-slate-400 hover:text-red-500 cursor-pointer shrink-0"
                        aria-label="Delete session summary"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {vs.turnCount} turns · {vs.recordedAt.slice(0, 10)}
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2 whitespace-pre-line">
                      {vs.summaryText}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Conversation History & Visual Evidence */}
        <div className="lg:col-span-8 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 min-h-[520px] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Conversation & Verified Data
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Follow-up questions automatically resolve context from earlier turns in this session.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={turns.length === 0 || savingSession}
                  onClick={handleSaveSessionOptIn}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <BookmarkCheck className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{savingSession ? 'Saving...' : 'Save Summary (Opt-In)'}</span>
                </button>
                <button
                  type="button"
                  disabled={turns.length === 0}
                  onClick={handleClearConversation}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            {turns.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-12 px-4 space-y-2">
                <Mic className="w-8 h-8 text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No active voice briefing yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md">
                  Press the microphone button, pick a prompt on the left, or type a question to
                  retrieve live numbers and spoken insights from {contextScope.businessName}.
                </p>
              </div>
            ) : (
              <div className="space-y-5 flex-1">
                {turns.map((turn) => (
                  <div
                    key={turn.id}
                    className={`rounded-xl border p-4 space-y-3 ${
                      turn.role === 'user'
                        ? 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 ml-6'
                        : 'bg-white dark:bg-slate-900 border-indigo-200/80 dark:border-indigo-900/60 mr-2'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {turn.role === 'user' ? `You (${turn.inputMode})` : 'NexusOS Executive Assistant'}
                      </span>
                      <div className="flex items-center gap-2">
                        {turn.resolvedTopic && (
                          <span className="text-indigo-600 dark:text-indigo-400 font-medium">
                            Topic: {turn.resolvedTopic}
                          </span>
                        )}
                        <span className="tabular-nums">
                          {new Date(turn.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                    </div>

                    <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                      {turn.role === 'user' ? turn.transcript : turn.spokenSummary || turn.transcript}
                    </p>

                    {turn.role === 'assistant' && turn.supportingData && turn.supportingData.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
                        {turn.supportingData.map((sd, idx) => (
                          <div
                            key={`${sd.metric}-${idx}`}
                            className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                          >
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {sd.metric}
                            </div>
                            <div className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums mt-0.5">
                              {sd.value}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate mt-0.5">
                              Source: {sd.source}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {turn.role === 'assistant' && turn.chartData && turn.chartData.points.length > 0 && (
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-2">
                        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                          {turn.chartData.title}
                        </div>
                        <div className="h-44 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            {turn.chartData.type === 'area' ? (
                              <AreaChart data={turn.chartData.points}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#94A3B8" opacity={0.2} />
                                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                                <YAxis tick={{ fontSize: 11 }} />
                                <Tooltip />
                                <Area
                                  type="monotone"
                                  dataKey="value"
                                  name="Primary"
                                  stroke="#4F46E5"
                                  fill="#4F46E5"
                                  fillOpacity={0.15}
                                />
                                {turn.chartData.points.some((p) => p.secondaryValue !== undefined) && (
                                  <Area
                                    type="monotone"
                                    dataKey="secondaryValue"
                                    name="Secondary"
                                    stroke="#10B981"
                                    fill="#10B981"
                                    fillOpacity={0.12}
                                  />
                                )}
                              </AreaChart>
                            ) : (
                              <BarChart data={turn.chartData.points}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#94A3B8" opacity={0.2} />
                                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                                <YAxis tick={{ fontSize: 11 }} />
                                <Tooltip />
                                <Bar dataKey="value" name="Value" fill="#4F46E5" radius={[4, 4, 0, 0]} />
                                {turn.chartData.points.some((p) => p.secondaryValue !== undefined) && (
                                  <Bar
                                    dataKey="secondaryValue"
                                    name="Comparison / Threshold"
                                    fill="#10B981"
                                    radius={[4, 4, 0, 0]}
                                  />
                                )}
                              </BarChart>
                            )}
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}

                    {/* Voice Action Approval Gate */}
                    {turn.pendingAction && (
                      <div className="p-3.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                            <ShieldAlert className="w-4 h-4 shrink-0" />
                            <span>Action Confirmation Gate · {turn.pendingAction.actionType}</span>
                          </div>
                          <span className="text-[11px] font-semibold uppercase text-amber-800 dark:text-amber-300">
                            {turn.pendingAction.status}
                          </span>
                        </div>
                        <p className="text-xs font-medium text-slate-900 dark:text-white">
                          {turn.pendingAction.title}
                        </p>
                        <p className="text-xs text-slate-700 dark:text-slate-300">
                          {turn.pendingAction.expectedResult}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Target: {turn.pendingAction.targetCollection} ({turn.pendingAction.payloadSummary})
                        </p>

                        {turn.pendingAction.status === 'AWAITING_APPROVAL' && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              disabled={role === 'VIEWER' || busyActionId === turn.pendingAction.actionId}
                              onClick={() => void handleApprovePendingAction(turn.id, turn.pendingAction!)}
                              className="px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                            >
                              {busyActionId === turn.pendingAction.actionId
                                ? 'Validating & Executing...'
                                : role === 'VIEWER'
                                  ? 'Blocked (Viewer Role)'
                                  : 'Approve & Execute'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRejectPendingAction(turn.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Cancel</span>
                            </button>
                          </div>
                        )}

                        {turn.pendingAction.verifiedOutcome && (
                          <p className="text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                            Outcome: {turn.pendingAction.verifiedOutcome}
                          </p>
                        )}
                      </div>
                    )}

                    {turn.role === 'assistant' && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 dark:border-slate-800/70 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          Tools:{' '}
                          {turn.invokedTools && turn.invokedTools.length > 0
                            ? turn.invokedTools.join(', ')
                            : 'Direct Context'}{' '}
                          · {turn.confidenceNote}
                        </span>
                      </div>
                    )}

                    {turn.role === 'assistant' && turn.followUpSuggestions && turn.followUpSuggestions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {turn.followUpSuggestions.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            disabled={voiceState === 'PROCESSING'}
                            onClick={() => void processQuery(sug, 'TEXT')}
                            className="px-2.5 py-1 text-[11px] rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
