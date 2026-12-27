import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import {
  Activity,
  LogIn,
  LogOut,
  MessageSquare,
  Radio,
  RefreshCw,
  Shield,
  Sparkles,
  Trophy,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { AskMatchPanel } from './components/AskMatchPanel';
import { AuthModal } from './components/AuthModal';
import { CommentaryScorecardPanel } from './components/CommentaryScorecardPanel';
import { FanChatPanel } from './components/FanChatPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScoreboardHeader } from './components/ScoreboardHeader';
import { useAuth } from './context/AuthContext';
import { type ConnectionStatus, compareChatIds, useMatchStream } from './hooks/useMatchStream';

type MobileTab = 'feed' | 'predict' | 'chat' | 'ask';
type DesktopSideTab = 'predict' | 'chat' | 'ask';

const MOBILE_TABS: Array<{ id: MobileTab; label: string }> = [
  { id: 'feed', label: 'Live' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask AI' },
];

const DESKTOP_SIDE_TABS: Array<{ id: DesktopSideTab; label: string }> = [
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Fan Chat' },
  { id: 'ask', label: 'Ask Match' },
];

function ConnectionBadge({
  status,
  attempt,
}: {
  status: ConnectionStatus;
  attempt: number;
}) {
  if (status === 'live') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-500/30"
      >
        <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
        Live
      </span>
    );
  }

  if (status === 'offline') {
    return (
      <span
        role="status"
        className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/30"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        Offline
      </span>
    );
  }

  return (
    <span
      role="status"
      className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-500/30"
    >
      <Wifi className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
      {status === 'reconnecting'
        ? `Reconnecting${attempt > 1 ? ` (#${attempt})` : ''}…`
        : 'Connecting…'}
    </span>
  );
}

function MatchLoadingSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading live match centre">
      <div className="animate-pulse rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="h-4 w-44 rounded bg-slate-800" />
        <div className="mt-4 h-12 w-52 rounded bg-slate-800" />
        <div className="mt-3 h-4 w-72 rounded bg-slate-800" />
        <div className="mt-4 flex gap-2">
          {Array.from({ length: 8 }).map((_, idx) => (
            <span key={idx} className="h-7 w-7 rounded-full bg-slate-800" />
          ))}
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="h-96 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60 lg:col-span-7" />
        <div className="h-96 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60 lg:col-span-5" />
      </div>
    </div>
  );
}

export default function App() {
  const { user, token, isHydrating, openAuthModal, logout } = useAuth();
  const stream = useMatchStream('demo', token);

  const [mobileTab, setMobileTab] = useState<MobileTab>('feed');
  const [desktopSideTab, setDesktopSideTab] = useState<DesktopSideTab>('predict');
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );
  const [seenInitDone, setSeenInitDone] = useState(false);
  const [lastSeenChatId, setLastSeenChatId] = useState<string | null>(null);
  const mobileTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const desktopTabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Track responsive layout breakpoint so mobile/desktop chat visibility never drifts
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const isChatVisible = isDesktop
    ? desktopSideTab === 'chat'
    : mobileTab === 'chat';

  const newestChatId =
    stream.chatMessages.length > 0
      ? stream.chatMessages[stream.chatMessages.length - 1].id
      : null;

  // Adjust last-seen monotonic chat ID directly without an effect
  if (!stream.loading && !seenInitDone) {
    setSeenInitDone(true);
    setLastSeenChatId(newestChatId);
  } else if (
    seenInitDone &&
    isChatVisible &&
    newestChatId !== null &&
    (!lastSeenChatId || compareChatIds(newestChatId, lastSeenChatId) > 0)
  ) {
    setLastSeenChatId(newestChatId);
  }

  const unreadChat =
    !seenInitDone || isChatVisible
      ? 0
      : Math.min(
          99,
          stream.chatMessages.reduce((total, msg) => {
            if (msg.userId === user?.id) return total;
            if (
              lastSeenChatId === null ||
              compareChatIds(msg.id, lastSeenChatId) > 0
            ) {
              return total + 1;
            }
            return total;
          }, 0)
        );

  function selectMobileTab(tab: MobileTab) {
    setMobileTab(tab);
    if (tab !== 'feed') {
      setDesktopSideTab(tab);
    }
  }

  function selectDesktopSideTab(tab: DesktopSideTab) {
    setDesktopSideTab(tab);
  }

  function handleMobileTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (index + delta + MOBILE_TABS.length) % MOBILE_TABS.length;
    selectMobileTab(MOBILE_TABS[nextIdx].id);
    mobileTabRefs.current[nextIdx]?.focus();
  }

  function handleDesktopTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx =
      (index + delta + DESKTOP_SIDE_TABS.length) % DESKTOP_SIDE_TABS.length;
    selectDesktopSideTab(DESKTOP_SIDE_TABS[nextIdx].id);
    desktopTabRefs.current[nextIdx]?.focus();
  }

  const latestBall =
    stream.balls.length > 0 ? stream.balls[stream.balls.length - 1] : null;

  function renderSidePanel(activeTab: DesktopSideTab) {
    if (!stream.scoreboard) return null;

    if (activeTab === 'predict') {
      return (
        <PredictionsPanel
          matchId="demo"
          scoreboard={stream.scoreboard}
          leaderboard={stream.leaderboard}
          myPredictions={stream.myPredictions}
          lastOverScored={stream.lastOverScored}
          onPredictionCreated={stream.addLocalPrediction}
        />
      );
    }

    if (activeTab === 'chat') {
      return (
        <FanChatPanel
          matchId="demo"
          messages={stream.chatMessages}
          balls={stream.balls}
          hasMore={stream.hasMoreChat}
          loadingOlder={stream.loadingOlderChat}
          onLoadOlder={stream.loadOlderChatMessages}
          onMessageSent={stream.appendLocalChatMessage}
          onMessageDeleted={stream.removeLocalChatMessage}
          onReactionsUpdated={stream.updateChatMessageReactions}
        />
      );
    }

    return <AskMatchPanel matchId="demo" scoreboard={stream.scoreboard} />;
  }

  return (
    <div className="min-h-screen bg-slate-950 pb-20 text-slate-100 lg:pb-8">
      {/* Keyboard skip link */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-emerald-500 focus:px-3.5 focus:py-2 focus:text-xs focus:font-bold focus:text-slate-950"
      >
        Skip to live match content
      </a>

      {/* Top Navigation Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <Activity className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-white">
                Krikbuzz Live
              </h1>
              <p className="hidden text-[11px] text-slate-400 sm:block">
                Real-Time AI Match Centre
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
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
                  aria-label="Sign out"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main id="main-content" className="mx-auto max-w-6xl space-y-4 px-4 py-4 sm:py-5">
        {stream.loading ? (
          <MatchLoadingSkeleton />
        ) : stream.error ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/30 bg-rose-950/30 p-6 text-center text-rose-200"
          >
            <p className="text-base font-bold">Unable to load the live match</p>
            <p className="mt-1 text-sm text-rose-300/90">{stream.error}</p>
            <button
              type="button"
              onClick={stream.retry}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-rose-500/20 px-4 py-2 text-xs font-bold text-rose-100 hover:bg-rose-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Connection
            </button>
          </div>
        ) : stream.scoreboard ? (
          <>
            {/* Offline Banner */}
            {stream.connectionStatus === 'offline' && (
              <div
                role="alert"
                className="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-950/35 px-4 py-2.5 text-xs text-amber-200"
              >
                <span>
                  You appear offline. Missed deliveries will catch up automatically once
                  your network returns.
                </span>
              </div>
            )}

            <ScoreboardHeader
              scoreboard={stream.scoreboard}
              latestBall={latestBall}
              lastSeq={stream.lastSeq}
              caughtUpCount={stream.caughtUpCount}
              user={user}
            />

            {/* Desktop 2-Column Dashboard */}
            <div className="hidden gap-4 lg:grid lg:grid-cols-12">
              <div className="lg:col-span-7">
                <CommentaryScorecardPanel
                  scoreboard={stream.scoreboard}
                  balls={stream.balls}
                  summaries={stream.summaries}
                />
              </div>

              <div className="space-y-3 lg:col-span-5">
                <div
                  role="tablist"
                  aria-label="Interactive match panels"
                  className="grid grid-cols-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-1"
                >
                  {DESKTOP_SIDE_TABS.map((tab, idx) => {
                    const active = desktopSideTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        ref={(el) => {
                          desktopTabRefs.current[idx] = el;
                        }}
                        type="button"
                        role="tab"
                        id={`desktop-tab-${tab.id}`}
                        aria-selected={active}
                        aria-controls={`desktop-panel-${tab.id}`}
                        tabIndex={active ? 0 : -1}
                        onClick={() => selectDesktopSideTab(tab.id)}
                        onKeyDown={(e) => handleDesktopTabKeyDown(e, idx)}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${active
                          ? 'bg-emerald-500 text-slate-950 shadow'
                          : 'text-slate-400 hover:text-slate-200'
                          }`}
                      >
                        {tab.id === 'predict' && (
                          <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {tab.id === 'chat' && (
                          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {tab.id === 'ask' && (
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{tab.label}</span>
                        {tab.id === 'chat' && unreadChat > 0 && !active && (
                          <span className="rounded-full bg-emerald-500 px-1.5 py-0.2 text-[10px] font-black text-slate-950">
                            {unreadChat}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                <div
                  id={`desktop-panel-${desktopSideTab}`}
                  role="tabpanel"
                  aria-labelledby={`desktop-tab-${desktopSideTab}`}
                >
                  {renderSidePanel(desktopSideTab)}
                </div>
              </div>
            </div>

            {/* Mobile Single-Panel View */}
            <div
              id={`mobile-panel-${mobileTab}`}
              role="tabpanel"
              aria-labelledby={`mobile-tab-${mobileTab}`}
              className="lg:hidden"
            >
              {mobileTab === 'feed' ? (
                <CommentaryScorecardPanel
                  scoreboard={stream.scoreboard}
                  balls={stream.balls}
                  summaries={stream.summaries}
                />
              ) : (
                renderSidePanel(mobileTab)
              )}
            </div>
          </>
        ) : null}
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Match centre sections"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-800/90 bg-slate-950/95 backdrop-blur lg:hidden"
      >
        <div
          role="tablist"
          aria-label="Mobile match navigation"
          className="mx-auto grid max-w-md grid-cols-4 px-2 py-1.5"
        >
          {MOBILE_TABS.map((tab, idx) => {
            const active = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  mobileTabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                id={`mobile-tab-${tab.id}`}
                aria-selected={active}
                aria-controls={`mobile-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => selectMobileTab(tab.id)}
                onKeyDown={(e) => handleMobileTabKeyDown(e, idx)}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[11px] font-semibold transition ${active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
                  }`}
              >
                {tab.id === 'feed' && <Radio className="h-4 w-4" aria-hidden="true" />}
                {tab.id === 'predict' && (
                  <Trophy className="h-4 w-4" aria-hidden="true" />
                )}
                {tab.id === 'chat' && (
                  <MessageSquare className="h-4 w-4" aria-hidden="true" />
                )}
                {tab.id === 'ask' && <Sparkles className="h-4 w-4" aria-hidden="true" />}
                <span>{tab.label}</span>
                {tab.id === 'chat' && unreadChat > 0 && !active && (
                  <span className="absolute right-3 top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[9px] font-black text-slate-950">
                    {unreadChat}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal />
    </div>
  );
}