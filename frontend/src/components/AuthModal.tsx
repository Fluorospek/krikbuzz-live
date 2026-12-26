import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, X } from 'lucide-react';
import { useAuth, type AuthModalMode } from '../context/AuthContext';
import { ApiError } from '../lib/api';

export function AuthModal() {
    const { authModalOpen, authModalMode, closeAuthModal, login, signup } = useAuth();

    const [mode, setMode] = useState<AuthModalMode>(authModalMode);
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const firstInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        if (authModalOpen) {
            setMode(authModalMode);
            setError(null);
            setPassword('');
            requestAnimationFrame(() => {
                firstInputRef.current?.focus();
            });
        }
    }, [authModalOpen, authModalMode]);

    useEffect(() => {
        if (!authModalOpen) return;

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !submitting) {
                closeAuthModal();
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [authModalOpen, submitting, closeAuthModal]);

    if (!authModalOpen) return null;

    async function handleSubmit(e: FormEvent) {
        e.preventDefault();
        setError(null);

        if (mode === 'signup' && name.trim().length < 1) {
            setError('Please enter your display name.');
            return;
        }
        if (!email.trim().includes('@')) {
            setError('Please enter a valid email address.');
            return;
        }
        if (password.length < 6) {
            setError('Password must be at least 6 characters.');
            return;
        }

        setSubmitting(true);
        try {
            if (mode === 'login') {
                await login(email, password);
            } else {
                await signup(name, email, password);
            }
        } catch (err) {
            if (err instanceof ApiError) {
                setError(err.message);
            } else {
                setError('Something went wrong. Please try again.');
            }
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-modal-title"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget && !submitting) {
                    closeAuthModal();
                }
            }}
        >
            <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
                <div className="flex items-start justify-between gap-4">
                    <div>
                        <h2
                            id="auth-modal-title"
                            className="text-lg font-bold tracking-tight text-white"
                        >
                            {mode === 'login' ? 'Sign in to Krikbuzz Live' : 'Create your fan account'}
                        </h2>
                        <p className="mt-1 text-xs text-slate-400">
                            {mode === 'login'
                                ? 'Join live fan chat and score points on over predictions.'
                                : 'Pick over buckets, climb the leaderboard, and chat live.'}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={closeAuthModal}
                        disabled={submitting}
                        aria-label="Close authentication dialog"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-50"
                    >
                        <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>

                {/* Mode toggle */}
                <div
                    role="tablist"
                    aria-label="Authentication mode"
                    className="mt-5 grid grid-cols-2 rounded-xl bg-slate-950 p-1 ring-1 ring-slate-800"
                >
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'login'}
                        onClick={() => {
                            setMode('login');
                            setError(null);
                        }}
                        className={`rounded-lg py-2 text-xs font-semibold transition ${mode === 'login'
                            ? 'bg-emerald-500 text-slate-950 shadow'
                            : 'text-slate-400 hover:text-slate-200'
                            }`}
                    >
                        Sign In
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === 'signup'}
                        onClick={() => {
                            setMode('signup');
                            setError(null);
                        }}
                        className={`rounded-lg py-2 text-xs font-semibold transition ${mode === 'signup'
                            ? 'bg-emerald-500 text-slate-950 shadow'
                            : 'text-slate-400 hover:text-slate-200'
                            }`}
                    >
                        Create Account
                    </button>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200"
                    >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                        <span>{error}</span>
                    </div>
                )}

                <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-3.5">
                    {mode === 'signup' && (
                        <div>
                            <label
                                htmlFor="auth-name"
                                className="block text-xs font-medium text-slate-300"
                            >
                                Display Name
                            </label>
                            <input
                                ref={mode === 'signup' ? firstInputRef : undefined}
                                id="auth-name"
                                type="text"
                                autoComplete="name"
                                required
                                maxLength={80}
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="e.g., Rohit Fan"
                                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                            />
                        </div>
                    )}

                    <div>
                        <label
                            htmlFor="auth-email"
                            className="block text-xs font-medium text-slate-300"
                        >
                            Email
                        </label>
                        <input
                            ref={mode === 'login' ? firstInputRef : undefined}
                            id="auth-email"
                            type="email"
                            autoComplete="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="fan@example.com"
                            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                        />
                    </div>

                    <div>
                        <label
                            htmlFor="auth-password"
                            className="block text-xs font-medium text-slate-300"
                        >
                            Password
                        </label>
                        <input
                            id="auth-password"
                            type="password"
                            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                            required
                            minLength={6}
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="At least 6 characters"
                            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                        />
                    </div>

                    <button
                        type="submit"
                        disabled={submitting}
                        className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                        {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                        {mode === 'login' ? 'Sign In' : 'Create Fan Account'}
                    </button>
                </form>
            </div>
        </div>
    );
}