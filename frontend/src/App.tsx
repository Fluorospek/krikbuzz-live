import {
  Activity,
  LogIn,
  LogOut,
  RefreshCw,
  Shield,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { useAuth } from './context/AuthContext';
import { type ConnectionStatus, useMatchStream } from './hooks/useMatchStream';

function ConnectionBadge({
  status,
  attempt,
}: {
  status: ConnectionStatus;
  attempt: number;
}) {
  if (status === 'live') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30">
        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
        Live
      </span>
    );
  }

  if (status === 'offline') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/30">
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        Offline
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/30">
      <Wifi className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
      {status === 'reconnecting'
        ? `Reconnecting${attempt > 1 ? ` (#${attempt})` : ''}…`
        : 'Connecting…'}
    </span>
  );
}

export default function App() {
  const { user, token, isHydrating, openAuthModal, logout } = useAuth();
  const stream = useMatchStream('demo', token);

  const recentFeed = [...stream.balls].reverse().slice(0, 8);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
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

          <div className="flex items-center gap-2.5">
            <ConnectionBadge
              status={stream.connectionStatus}
              attempt={stream.reconnectAttempt}
            />

            {isHydrating ? (
              <span className="h-8 w-20 animate-pulse rounded-lg bg-slate-800" />
            ) : user ? (
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 sm:inline-flex">
                  {user.role === 'admin' ? (
                    <Shield className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  ) : (
                    <User className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  )}
                  {user.name}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
        {stream.loading ? (
          <div className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="h-4 w-48 rounded bg-slate-800" />
            <div className="mt-4 h-10 w-36 rounded bg-slate-800" />
            <div className="mt-3 h-4 w-64 rounded bg-slate-800" />
          </div>
        ) : stream.error ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/30 bg-rose-950/30 p-5 text-rose-200"
          >
            <p className="font-semibold">Unable to reach live match stream</p>
            <p className="mt-1 text-sm text-rose-300/90">{stream.error}</p>
            <button
              type="button"
              onClick={stream.retry}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-100 hover:bg-rose-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : stream.scoreboard ? (
          <>
            <section
              aria-label="Live scoreboard"
              aria-live="polite"
              className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 to-slate-900/50 p-5 shadow-lg"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  {stream.scoreboard.match.title}
                </p>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>Cycle #{stream.scoreboard.match.cycleNumber}</span>
                  <span>•</span>
                  <span>Seq #{stream.lastSeq}</span>
                  {stream.caughtUpCount > 0 && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                      Caught up +{stream.caughtUpCount} balls
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="text-sm font-semibold text-slate-300">
                  {stream.scoreboard.activeInnings.battingTeam}
                </span>
                <span className="text-4xl font-extrabold tracking-tight text-white">
                  {stream.scoreboard.activeInnings.runs}/
                  {stream.scoreboard.activeInnings.wickets}
                </span>
                <span className="text-base font-medium text-slate-400">
                  ({stream.scoreboard.activeInnings.overs} ov)
                </span>
              </div>

              <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-400">
                <span>CRR: {stream.scoreboard.activeInnings.runRate.toFixed(2)}</span>
                {stream.scoreboard.targetRuns !== null && (
                  <span>Target: {stream.scoreboard.targetRuns}</span>
                )}
                <span>Chat loaded: {stream.chatMessages.length}</span>
                <span>Leaderboard entries: {stream.leaderboard.length}</span>
              </div>
            </section>

            <section
              aria-label="Live ball-by-ball stream preview"
              className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
            >
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Live Stream Verification Feed (Latest 8 Deliveries)
              </h2>
              <ul className="mt-3 space-y-2.5">
                {recentFeed.map((ball) => (
                  <li
                    key={ball.seq}
                    className="rounded-xl border border-slate-800/80 bg-slate-950/70 p-3 text-sm"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span className="font-mono font-semibold text-emerald-400">
                        {ball.overNumber - 1}.{ball.ballInOver} • seq #{ball.seq}
                      </span>
                      <span>
                        {ball.bowler} to {ball.striker} —{' '}
                        <strong className="text-white">
                          {ball.isWicket ? 'WICKET' : `${ball.runsTotal} run(s)`}
                        </strong>
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm text-slate-200">
                      {ball.commentary ?? (
                        <span className="italic text-slate-500">
                          Generating AI commentary…
                        </span>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : null}
      </main>

      <AuthModal />
    </div>
  );
}