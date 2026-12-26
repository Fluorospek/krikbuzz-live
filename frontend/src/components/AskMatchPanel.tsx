import { type FormEvent, useRef, useState } from 'react';
import {
    AlertCircle,
    HelpCircle,
    Loader2,
    Send,
    Sparkles,
} from 'lucide-react';
import { ApiError, apiRequest } from '../lib/api';

interface AskMatchPanelProps {
    matchId: string;
}

interface QaItem {
    id: string;
    question: string;
    answer: string;
    timestamp: string;
}

const SUGGESTED_QUESTIONS = [
    'Who is the top scorer so far?',
    'Which bowler has the best economy?',
    'What is the highest scoring over?',
    'How many boundaries have been hit?',
    'What is the weather at the stadium?',
];

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
    const [question, setQuestion] = useState('');
    const [history, setHistory] = useState<QaItem[]>([]);
    const [asking, setAsking] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const threadRef = useRef<HTMLDivElement | null>(null);

    async function submitQuestion(rawQuestion: string) {
        const trimmed = rawQuestion.trim();
        if (trimmed.length < 2 || asking) return;

        setAsking(true);
        setError(null);
        setQuestion('');

        try {
            const res = await apiRequest<{ matchId: string; answer: string }>(
                `/api/matches/${encodeURIComponent(matchId)}/ask`,
                {
                    method: 'POST',
                    body: { question: trimmed },
                }
            );

            setHistory((prev) => [
                ...prev,
                {
                    id: `${Date.now()}-${prev.length}`,
                    question: trimmed,
                    answer: res.answer,
                    timestamp: new Date().toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                    }),
                },
            ]);

            requestAnimationFrame(() => {
                if (threadRef.current) {
                    threadRef.current.scrollTop = threadRef.current.scrollHeight;
                }
            });
        } catch (err) {
            setQuestion(trimmed);
            setError(
                err instanceof ApiError
                    ? err.message
                    : 'Unable to reach Ask the Match right now. Please retry.'
            );
        } finally {
            setAsking(false);
        }
    }

    function handleSubmit(e: FormEvent) {
        e.preventDefault();
        void submitQuestion(question);
    }

    return (
        <section
            aria-label="Ask the match AI assistant"
            className="flex h-[540px] flex-col rounded-2xl border border-slate-800 bg-slate-900/70 shadow-lg"
        >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
                <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                    <h3 className="text-sm font-bold text-white">Ask the Match</h3>
                </div>
                <span className="text-[11px] text-slate-400">SQL-Grounded • Zero Hallucination</span>
            </div>

            {/* Prompt chips */}
            <div className="border-b border-slate-800/80 px-4 py-2.5">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick match questions">
                    {SUGGESTED_QUESTIONS.map((prompt) => (
                        <button
                            key={prompt}
                            type="button"
                            disabled={asking}
                            onClick={() => void submitQuestion(prompt)}
                            className="rounded-full border border-slate-700/80 bg-slate-950/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50"
                        >
                            {prompt}
                        </button>
                    ))}
                </div>
            </div>

            {/* Q&A thread */}
            <div
                ref={threadRef}
                aria-live="polite"
                className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3"
            >
                {history.length === 0 && !asking ? (
                    <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                        <HelpCircle className="h-7 w-7 text-slate-700" aria-hidden="true" />
                        <p className="mt-2 text-xs font-semibold text-slate-300">
                            Ask anything backed by live ball-by-ball data
                        </p>
                        <p className="mt-1 text-[11px] text-slate-500">
                            Every answer is computed strictly from stored match statistics and refuses
                            questions outside the match data.
                        </p>
                    </div>
                ) : (
                    <>
                        {history.map((item) => (
                            <div key={item.id} className="space-y-1.5">
                                <div className="flex justify-end">
                                    <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-emerald-500/20 px-3.5 py-2 text-xs font-medium text-emerald-50 ring-1 ring-emerald-500/30">
                                        {item.question}
                                    </div>
                                </div>
                                <div className="flex justify-start">
                                    <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-slate-800 bg-slate-950/90 px-3.5 py-2.5 text-sm leading-relaxed text-slate-200">
                                        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                                            <span>Match Data AI</span>
                                            <span className="font-normal text-slate-500">{item.timestamp}</span>
                                        </div>
                                        <p>{item.answer}</p>
                                    </div>
                                </div>
                            </div>
                        ))}

                        {asking && (
                            <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-400">
                                <Loader2
                                    className="h-3.5 w-3.5 animate-spin text-emerald-400"
                                    aria-hidden="true"
                                />
                                Querying live match stats…
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Input form */}
            <div className="border-t border-slate-800 px-3.5 py-3">
                {error && (
                    <div
                        role="alert"
                        className="mb-2.5 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
                    >
                        <AlertCircle
                            className="mt-0.5 h-4 w-4 shrink-0 text-rose-400"
                            aria-hidden="true"
                        />
                        <span>{error}</span>
                    </div>
                )}

                <form onSubmit={handleSubmit} className="flex items-center gap-2">
                    <label htmlFor="ask-match-input" className="sr-only">
                        Ask a question about this match
                    </label>
                    <input
                        id="ask-match-input"
                        type="text"
                        value={question}
                        maxLength={300}
                        disabled={asking}
                        onChange={(e) => setQuestion(e.target.value)}
                        placeholder="e.g., Who is the top scorer?"
                        className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
                    />
                    <button
                        type="submit"
                        disabled={asking || question.trim().length < 2}
                        aria-label="Submit match question"
                        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {asking ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                            <Send className="h-4 w-4" aria-hidden="true" />
                        )}
                    </button>
                </form>
            </div>
        </section>
    );
}