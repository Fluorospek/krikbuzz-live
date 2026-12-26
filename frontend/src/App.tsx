import { useEffect, useState } from 'react';
import { Activity, RefreshCw, Wifi } from 'lucide-react';
import { apiRequest } from './lib/api';
import type { MatchScoreboard } from './types/api';

export default function App() {
  const [board, setBoard] = useState<MatchScoreboard | null>(null);
  const [healthOk, setHealthOk] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadSnapshot() {
    setLoading(true);
    setError(null);
    try {
      const [health, matchData] = await Promise.all([
        apiRequest<{ status: string }>('/api/health'),
        apiRequest<MatchScoreboard>('/api/matches/demo'),
      ]);
      setHealthOk(health.status === 'ok');
      setBoard(matchData);
    } catch (err) {
      setHealthOk(false);
      setError(err instanceof Error ? err.message : 'Failed to load live match');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSnapshot();
  }, []);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <Activity className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">
                Krikbuzz Live
              </h1>
              <p className="text-[11px] text-slate-400">Real-Time AI Match Centre</p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${healthOk
              ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
              : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
              }`}
          >
            <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
            {healthOk === null ? 'Connecting' : healthOk ? 'API Ready' : 'Offline'}
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        {loading ? (
          <div className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="h-4 w-48 rounded bg-slate-800" />
            <div className="mt-4 h-10 w-36 rounded bg-slate-800" />
            <div className="mt-3 h-4 w-64 rounded bg-slate-800" />
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/30 bg-rose-950/30 p-5 text-rose-200"
          >
            <p className="font-semibold">Unable to reach match API</p>
            <p className="mt-1 text-sm text-rose-300/90">{error}</p>
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : board ? (
          <section
            aria-label="Live match preview"
            className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 to-slate-900/50 p-5 shadow-lg"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium uppercase tracking-wider text-emerald-400">
                {board.match.title}
              </p>
              <button
                type="button"
                onClick={() => void loadSnapshot()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Refresh
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="text-sm font-semibold text-slate-300">
                {board.activeInnings.battingTeam}
              </span>
              <span className="text-4xl font-extrabold tracking-tight text-white">
                {board.activeInnings.runs}/{board.activeInnings.wickets}
              </span>
              <span className="text-base font-medium text-slate-400">
                ({board.activeInnings.overs} ov)
              </span>
            </div>

            <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-400">
              <span>CRR: {board.activeInnings.runRate.toFixed(2)}</span>
              {board.targetRuns !== null && <span>Target: {board.targetRuns}</span>}
              <span>Seq: #{board.match.lastSeq}</span>
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}