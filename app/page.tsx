'use client';

import { useState, useRef, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';

// ─── Web Speech API types (not in TypeScript's standard DOM lib) ──────────────

interface SR extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SREvent) => void) | null;
  onerror: ((ev: SRError) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}
interface SREvent extends Event {
  resultIndex: number;
  results: SRResultList;
}
interface SRResultList {
  length: number;
  [index: number]: SRResult;
}
interface SRResult {
  isFinal: boolean;
  [index: number]: { transcript: string; confidence: number };
}
interface SRError extends Event {
  error: string;
}
type SRCtor = new () => SR;

declare global {
  interface Window {
    SpeechRecognition?: SRCtor;
    webkitSpeechRecognition?: SRCtor;
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

type Intent = 'QUOTE_REQUEST' | 'BOOKING_REQUEST' | 'FOLLOW_UP' | 'COMPLAINT' | 'GENERAL';

interface AnalysisResult {
  intent: Intent;
  service_requested: string;
  urgency_score: number;
  quote_suggestion: {
    min: number | null;
    max: number | null;
    reasoning: string;
  };
  suggested_reply: string;
  next_action: string;
}

interface LeadCard {
  id: string;
  service_requested: string;
  urgency_score: number;
}

interface Column {
  id: string;
  title: string;
  cards: LeadCard[];
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function urgencyLabel(score: number) {
  if (score <= 2) return 'Low';
  if (score === 3) return 'Medium';
  return 'High';
}

function urgencyClass(score: number) {
  if (score <= 2) return 'bg-green-100 text-green-800 border-green-200';
  if (score === 3) return 'bg-yellow-100 text-yellow-800 border-yellow-200';
  return 'bg-red-100 text-red-800 border-red-200';
}

function intentLabel(intent: Intent) {
  const map: Record<Intent, string> = {
    QUOTE_REQUEST: 'Quote Request',
    BOOKING_REQUEST: 'Booking Request',
    FOLLOW_UP: 'Follow-Up',
    COMPLAINT: 'Complaint',
    GENERAL: 'General Inquiry',
  };
  return map[intent];
}

function formatQuote(min: number | null, max: number | null) {
  if (min === null && max === null) return 'Need more info';
  if (min !== null && max !== null) return `$${min.toLocaleString()} – $${max.toLocaleString()}`;
  if (min !== null) return `From $${min.toLocaleString()}`;
  return `Up to $${max!.toLocaleString()}`;
}

// ─── Initial Pipeline Data ───────────────────────────────────────────────────

const INITIAL_COLUMNS: Column[] = [
  {
    id: 'new',
    title: 'New Leads',
    cards: [
      { id: 'seed-1', service_requested: 'Full exterior detail', urgency_score: 2 },
      { id: 'seed-2', service_requested: 'Window tint – 4 door sedan', urgency_score: 4 },
    ],
  },
  {
    id: 'needs-reply',
    title: 'Needs Reply',
    cards: [
      { id: 'seed-3', service_requested: 'Ceramic coating inquiry', urgency_score: 3 },
    ],
  },
  {
    id: 'waiting',
    title: 'Waiting on Client',
    cards: [
      { id: 'seed-4', service_requested: 'Paint correction estimate', urgency_score: 2 },
    ],
  },
  {
    id: 'booked',
    title: 'Booked',
    cards: [
      { id: 'seed-5', service_requested: 'Interior + exterior package', urgency_score: 1 },
    ],
  },
];

// ─── Sample prompts ───────────────────────────────────────────────────────────

const SAMPLE_MESSAGES = [
  `hey do u guys do tints?? i got a 2022 camry and want full car done asap. how much and can u come to me i'm in the north side`,
  `Hi, I'm interested in getting my truck detailed before I sell it. It's a 2019 F-150, pretty dirty inside, dog hair everywhere and some stains on the seats. What would that run me?`,
  `i left my car with yall last tuesday and the scratch on my door is STILL there. nobody has called me back yet`,
];

// ─── Main Component ───────────────────────────────────────────────────────────

export default function Home() {
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [columns, setColumns] = useState<Column[]>(INITIAL_COLUMNS);
  const [copied, setCopied] = useState(false);

  // ── Voice state ─────────────────────────────────────────────────────────────
  // null = not yet determined (avoids SSR mismatch), true/false after mount
  const [voiceSupported, setVoiceSupported] = useState<boolean | null>(null);
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const recognitionRef = useRef<SR | null>(null);

  const demoRef = useRef<HTMLDivElement>(null);

  // Detect Web Speech API support after mount (client-side only)
  useEffect(() => {
    setVoiceSupported(
      typeof window !== 'undefined' &&
        ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window),
    );
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  // ── Voice handlers ──────────────────────────────────────────────────────────

  const startListening = () => {
    setVoiceError(null);
    const Ctor = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (ev: SREvent) => {
      let interimText = '';
      let finalText = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const t = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) {
          finalText += t;
        } else {
          interimText += t;
        }
      }
      if (finalText) {
        setMessage((prev) => (prev ? prev + ' ' : '') + finalText.trim());
      }
      setInterimTranscript(interimText);
    };

    recognition.onerror = (ev: SRError) => {
      if (ev.error === 'not-allowed') {
        setVoiceError(
          'Microphone access was denied. Allow mic access in your browser settings and try again.',
        );
      } else if (ev.error === 'no-speech') {
        setVoiceError('No speech detected. Try speaking closer to your microphone.');
      } else {
        setVoiceError('Could not capture audio. Please try again.');
      }
      setListening(false);
      setInterimTranscript('');
    };

    recognition.onend = () => {
      setListening(false);
      setInterimTranscript('');
    };

    try {
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
    } catch {
      setVoiceError('Could not start voice input. Please try again.');
    }
  };

  const stopListening = () => {
    recognitionRef.current?.stop();
    // onend callback updates listening → false
  };

  const toggleListening = () => {
    if (listening) {
      stopListening();
    } else {
      startListening();
    }
  };

  // ── Existing handlers ───────────────────────────────────────────────────────

  const scrollToDemo = () => {
    demoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const analyzeLead = async () => {
    if (!message.trim()) return;
    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch('/api/analyze-lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error((data as { error?: string }).error ?? 'Something went wrong');
      }

      const data: AnalysisResult = await res.json();
      setResult(data);

      const newCard: LeadCard = {
        id: `lead-${Date.now()}`,
        service_requested: data.service_requested,
        urgency_score: data.urgency_score,
      };
      setColumns((prev) =>
        prev.map((col) =>
          col.id === 'needs-reply'
            ? { ...col, cards: [newCard, ...col.cards] }
            : col,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to analyze message');
    } finally {
      setLoading(false);
    }
  };

  const copyReply = async () => {
    if (!result?.suggested_reply) return;
    try {
      await navigator.clipboard.writeText(result.suggested_reply);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable (e.g. non-https dev)
    }
  };

  const useSample = (text: string) => {
    setMessage(text);
    setResult(null);
    setError(null);
  };

  // Textarea display: append live interim transcript while listening
  const textareaDisplayValue =
    listening && interimTranscript
      ? (message ? message + ' ' : '') + interimTranscript
      : message;

  return (
    <div className="min-h-screen bg-background font-sans">

      {/* ── LANDING SECTION ─────────────────────────────────────────────── */}
      <section className="relative overflow-hidden border-b border-border">
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-muted/60 to-background" />

        <div className="relative mx-auto max-w-4xl px-6 py-24 sm:py-32 text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-background px-4 py-1.5 text-xs font-medium text-muted-foreground shadow-sm">
            <span className="size-1.5 rounded-full bg-green-500" />
            Free beta · Local service businesses
          </div>

          <h1 className="mb-5 text-4xl font-semibold tracking-tight sm:text-5xl md:text-6xl text-foreground">
            Turn messy DMs into<br className="hidden sm:block" /> booked customers.
          </h1>

          <p className="mx-auto mb-8 max-w-2xl text-lg leading-relaxed text-muted-foreground">
            ReplyRadar helps detailers and local service businesses turn customer messages into quote
            drafts, next steps, and follow-up reminders.
          </p>

          <div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <Button
              size="lg"
              className="h-11 rounded-full px-7 text-sm font-medium shadow-md"
              onClick={scrollToDemo}
            >
              Try the Live Demo
            </Button>
            <a
              href="https://forms.gle/6DZUJwm54KNqaWtT9"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center justify-center rounded-full border border-border bg-background px-7 text-sm font-medium text-foreground shadow-sm transition-colors hover:bg-muted"
            >
              Join Free Beta
            </a>
          </div>

          <p className="mt-6 text-xs text-muted-foreground">
            Free beta for local detailers / tint shops. Paid plans may start around $49/month later.
          </p>
        </div>
      </section>

      {/* ── DEMO SECTION ─────────────────────────────────────────────────── */}
      <section ref={demoRef} className="mx-auto max-w-3xl px-6 py-16 sm:py-24">
        <div className="mb-10 text-center">
          <h2 className="mb-2 text-2xl font-semibold tracking-tight">Paste a customer DM</h2>
          <p className="text-sm text-muted-foreground">
            Drop in any message — typos, slang, emojis and all.
          </p>
        </div>

        {/* Sample shortcuts + mic button */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Try a sample:</span>
            {SAMPLE_MESSAGES.map((s, i) => (
              <button
                key={i}
                onClick={() => useSample(s)}
                disabled={listening}
                className="rounded-full border border-border bg-muted/50 px-3 py-1 text-xs text-muted-foreground hover:bg-muted transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Sample {i + 1}
              </button>
            ))}
          </div>

          {/* Mic button — only after client-side detection confirms support */}
          {voiceSupported === true && (
            <button
              onClick={toggleListening}
              disabled={loading}
              aria-label={listening ? 'Stop listening' : 'Start voice input'}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                listening
                  ? 'border-red-300 bg-red-50 text-red-700 hover:bg-red-100'
                  : 'border-border bg-muted/50 text-muted-foreground hover:bg-muted'
              }`}
            >
              {listening ? (
                <>
                  <span className="relative flex size-2">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-400 opacity-75" />
                    <span className="relative inline-flex size-2 rounded-full bg-red-500" />
                  </span>
                  Stop listening
                </>
              ) : (
                <>
                  <svg
                    className="size-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                    <line x1="12" y1="19" x2="12" y2="23" />
                    <line x1="8" y1="23" x2="16" y2="23" />
                  </svg>
                  Speak inquiry
                </>
              )}
            </button>
          )}
        </div>

        {/* Textarea — shows typed text + live interim transcript while listening */}
        <Textarea
          placeholder={
            listening
              ? 'Listening… speak your customer inquiry'
              : 'e.g. "hey do u guys do tints?? i need full car done ASAP im in the north side how much"'
          }
          value={textareaDisplayValue}
          onChange={(e) => {
            if (!listening) setMessage(e.target.value);
          }}
          className={`mb-1 min-h-32 resize-none text-sm transition-colors ${
            listening ? 'border-red-300 bg-red-50/30 focus-visible:border-red-400' : ''
          }`}
          disabled={loading || listening}
        />

        {/* Listening status indicator */}
        {listening && (
          <div className="mb-1 flex items-center gap-2 text-xs text-red-600">
            <span className="relative flex size-1.5">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-400 opacity-75" />
              <span className="relative inline-flex size-1.5 rounded-full bg-red-500" />
            </span>
            Listening… speak clearly, then click &ldquo;Stop listening&rdquo; when done.
          </div>
        )}

        {/* Privacy + demo notes */}
        <p className="mb-1 text-xs text-muted-foreground">
          Privacy Note: Do not paste payment info, passwords, or highly sensitive personal data.
        </p>
        <p className="mb-4 text-xs text-muted-foreground">
          Demo Note: Messages are analyzed live and not saved in this demo.
        </p>

        {/* Voice not supported note */}
        {voiceSupported === false && (
          <p className="mb-4 text-xs text-muted-foreground">
            Voice input works best in Chrome. Type your message above to continue.
          </p>
        )}

        {/* Voice error */}
        {voiceError && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
            <svg
              className="mt-0.5 size-3.5 shrink-0"
              viewBox="0 0 16 16"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zM7.25 4.75a.75.75 0 0 1 1.5 0v3.5a.75.75 0 0 1-1.5 0v-3.5zm.75 7a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5z" />
            </svg>
            <span>{voiceError}</span>
          </div>
        )}

        {/* Analyze button — also disabled while listening */}
        <Button
          onClick={analyzeLead}
          disabled={loading || listening || !message.trim()}
          className="w-full h-11 rounded-lg text-sm font-medium"
        >
          {loading ? (
            <span className="flex items-center gap-2">
              <svg className="size-4 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Analyzing…
            </span>
          ) : (
            'Analyze Lead'
          )}
        </Button>

        {/* API error */}
        {error && (
          <div className="mt-4 rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {/* Result Card */}
        {result && (
          <Card className="mt-6 overflow-hidden">
            <CardHeader className="border-b border-border pb-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle className="text-base">{result.service_requested}</CardTitle>
                  <CardDescription className="mt-0.5">Lead analysis</CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline" className="text-xs">
                    {intentLabel(result.intent)}
                  </Badge>
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${urgencyClass(result.urgency_score)}`}
                  >
                    Urgency {result.urgency_score}/5 · {urgencyLabel(result.urgency_score)}
                  </span>
                </div>
              </div>
            </CardHeader>

            <CardContent className="grid gap-5 pt-5 sm:grid-cols-2">
              {/* Quote */}
              <div className="sm:col-span-2">
                <p className="mb-1 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Estimated Quote Range
                </p>
                <p className="text-2xl font-semibold tracking-tight">
                  {formatQuote(result.quote_suggestion.min, result.quote_suggestion.max)}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {result.quote_suggestion.reasoning}
                </p>
              </div>

              {/* Suggested Reply */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    Suggested Reply
                  </p>
                  <button
                    onClick={copyReply}
                    className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted transition-colors"
                  >
                    {copied ? (
                      <>
                        <svg className="size-3 text-green-600" viewBox="0 0 16 16" fill="currentColor">
                          <path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0z" />
                        </svg>
                        <span className="text-green-600">Copied</span>
                      </>
                    ) : (
                      <>
                        <svg className="size-3" viewBox="0 0 16 16" fill="currentColor">
                          <path d="M0 6.75C0 5.784.784 5 1.75 5h1.5a.75.75 0 0 1 0 1.5h-1.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-1.5a.75.75 0 0 1 1.5 0v1.5A1.75 1.75 0 0 1 9.25 16h-7.5A1.75 1.75 0 0 1 0 14.25Z" />
                          <path d="M5 1.75C5 .784 5.784 0 6.75 0h7.5C15.216 0 16 .784 16 1.75v7.5A1.75 1.75 0 0 1 14.25 11h-7.5A1.75 1.75 0 0 1 5 9.25Zm1.75-.25a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h7.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25Z" />
                        </svg>
                        Copy Reply
                      </>
                    )}
                  </button>
                </div>
                <div className="rounded-lg border border-border bg-muted/40 px-3 py-3 text-sm leading-relaxed whitespace-pre-wrap">
                  {result.suggested_reply}
                </div>
              </div>

              {/* Next Action */}
              <div>
                <p className="mb-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Next Action
                </p>
                <div className="rounded-lg border border-border bg-muted/40 px-3 py-3 text-sm leading-relaxed">
                  {result.next_action}
                </div>
              </div>
            </CardContent>
          </Card>
        )}
      </section>

      {/* ── PIPELINE BOARD ───────────────────────────────────────────────── */}
      <section className="border-t border-border bg-mdetailed/20">
        <div className="mx-auto max-w-7xl px-6 py-16">
          <div className="mb-8 flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <h2 className="text-xl font-semibold tracking-tight">Lead Pipeline</h2>
                <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700">
                  Demo Pipeline — example data only, nothing is saved
                </span>
              </div>
              <p className="text-sm text-muted-foreground">
                New analyzed leads drop into the <strong>Needs Reply</strong> column automatically.
              </p>
            </div>
            <Badge variant="secondary" className="text-xs">
              {columns.reduce((n, c) => n + c.cards.length, 0)} leads
            </Badge>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {columns.map((col) => (
              <div key={col.id} className="flex flex-col gap-3">
                <div className="flex items-center justify-between rounded-lg border border-border bg-muted/50 px-3 py-2">
                  <span className="text-sm font-medium">{col.title}</span>
                  <span className="flex size-5 items-center justify-center rounded-full bg-background text-xs font-semibold ring-1 ring-border">
                    {col.cards.length}
                  </span>
                </div>

                <div className="flex flex-col gap-2">
                  {col.cards.length === 0 && (
                    <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                      No leads yet
                    </div>
                  )}
                  {col.cards.map((card) => (
                    <Card key={card.id} className="group relative cursor-default" size="sm">
                      <CardContent className="px-3 py-3">
                        <p className="text-sm font-medium leading-snug mb-1.5">
                          {card.service_requested}
                        </p>
                        <span
                          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${urgencyClass(card.urgency_score)}`}
                        >
                          Urgency {card.urgency_score}/5
                        </span>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── BETA SIGNUP ──────────────────────────────────────────────────── */}
      <section className="border-t border-border bg-muted/30">
        <div className="mx-auto max-w-2xl px-6 py-20 text-center">
          <h2 className="mb-3 text-2xl font-semibold tracking-tight sm:text-3xl">
            Want ReplyRadar for your shop?
          </h2>
          <p className="mx-auto mb-8 max-w-xl text-base leading-relaxed text-muted-foreground">
            I&rsquo;m giving a few local Durham/GTA detailers, tint shops, wrap shops, and mobile
            mechanics free beta access. No credit card or setup fee.
          </p>
          <a
            href="https://forms.gle/6DZUJwm54KNqaWtT9"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 items-center justify-center rounded-full bg-foreground px-8 text-sm font-medium text-background shadow-md transition-colors hover:bg-foreground/85"
          >
            Join Free Beta
          </a>
        </div>
      </section>

      {/* ── FOOTER ───────────────────────────────────────────────────────── */}
      <footer className="border-t border-border px-6 py-8">
        <div className="mx-auto flex max-w-4xl flex-col items-center gap-2 text-center text-xs text-muted-foreground sm:flex-row sm:justify-between">
          <span>Built locally in Durham/GTA. · ReplyRadar demo shell · Not connected to any messaging platform.</span>
          <a
            href="mailto:replyradars@gmail.com"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            replyradars@gmail.com
          </a>
        </div>
      </footer>
    </div>
  );
}
