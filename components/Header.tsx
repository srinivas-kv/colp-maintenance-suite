'use client';

import { useState } from 'react';
import {
  ClipboardCheck,
  FileCode2,
  HelpCircle,
  History,
  ImageDown,
  Loader2,
  LogIn,
  LogOut,
  Palette,
  RotateCcw,
  Table2,
} from 'lucide-react';
import { ActiveTab } from '@/types/colp';
import { GoogleUser } from '@/lib/google-drive-storage';
import { HelpModal } from '@/components/HelpModal';

interface HeaderProps {
  tab: ActiveTab;
  setTab: (tab: ActiveTab) => void;
  rowCount: number;
  imageCount: number;
  colorCodeCount?: number;
  historyCount: number;
  onResetAll: () => void;
  googleUser: GoogleUser | null;
  isAuthLoading?: boolean;
  onGoogleSignIn: () => void;
  onGoogleSignOut: () => void;
}

export function Header({
  tab,
  setTab,
  rowCount,
  imageCount,
  colorCodeCount = 0,
  historyCount,
  onResetAll,
  googleUser,
  isAuthLoading = false,
  onGoogleSignIn,
  onGoogleSignOut,
}: HeaderProps) {
  const [showHelp, setShowHelp] = useState(false);

  const navBtnClass = (active: boolean) =>
    `group relative inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all duration-150 ${
      active
        ? 'bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-500 text-white shadow-md shadow-indigo-500/30 ring-1 ring-white/25'
        : 'text-slate-300 hover:bg-slate-800/90 hover:text-white'
    }`;

  const badgeClass = (active: boolean) =>
    `rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
      active ? 'bg-slate-950/30 text-white' : 'bg-slate-800 text-slate-300'
    }`;

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-slate-950/95 text-white shadow-xl shadow-slate-950/20 backdrop-blur-md">
        {/* Flowing Top Accent Bar */}
        <div className="animate-gradient-flow h-[3px] w-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-violet-500" />

        <div className="mx-auto flex h-[60px] max-w-[1600px] items-center justify-between gap-2 px-4">
          {/* Brand Mark — PRO Badge */}
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-blue-600 to-cyan-400 shadow-lg shadow-cyan-500/25 ring-1 ring-white/25">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="icon-live-float h-5 w-5 text-white"
                aria-hidden="true"
              >
                <path
                  d="M12 2.5L20 7V17L12 21.5L4 17V7L12 2.5Z"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                  className="opacity-90"
                />
                <path
                  d="M13 6.5L8.5 12.5H12L11 17.5L15.5 11.5H12L13 6.5Z"
                  fill="currentColor"
                />
              </svg>
            </div>

            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="bg-gradient-to-r from-white via-slate-100 to-cyan-200 bg-clip-text text-sm font-extrabold tracking-tight text-transparent">
                  COLP Data Hub
                </span>
                <span className="rounded-md border border-cyan-400/35 bg-cyan-400/15 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-cyan-300">
                  PRO
                </span>
              </div>
              <p className="hidden text-[10px] font-medium tracking-wide text-slate-400 xl:block">
                SQL Queries · Vehicle Images · Color Codes
              </p>
            </div>
          </div>

          {/* Center Navigation Pill Dock */}
          <nav className="flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/90 p-1 shadow-inner">
            <button onClick={() => setTab('entry')} className={navBtnClass(tab === 'entry')}>
              <Table2
                className={`h-3.5 w-3.5 transition-transform group-hover:scale-110 ${
                  tab === 'entry' ? 'icon-live-float' : ''
                }`}
              />
              <span>Data Grid</span>
              <span className={badgeClass(tab === 'entry')}>{rowCount}</span>
            </button>

            <button
              onClick={() => setTab('structure')}
              className={navBtnClass(tab === 'structure')}
            >
              <ClipboardCheck className="h-3.5 w-3.5 transition-transform group-hover:scale-110" />
              <span>Unit Testing</span>
            </button>

            <button onClick={() => setTab('sql')} className={navBtnClass(tab === 'sql')}>
              <FileCode2
                className={`h-3.5 w-3.5 transition-transform group-hover:scale-110 ${
                  tab === 'sql' ? 'icon-live-blink' : ''
                }`}
              />
              <span>SQL Queries</span>
            </button>

            <button onClick={() => setTab('images')} className={navBtnClass(tab === 'images')}>
              <ImageDown
                className={`h-3.5 w-3.5 ${
                  tab === 'images' || imageCount > 0 ? 'icon-live-download' : ''
                }`}
              />
              <span>Vehicle Images</span>
              <span className={`inline-flex items-center gap-1 ${badgeClass(tab === 'images')}`}>
                {imageCount > 0 && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-cyan-400" />
                )}
                {imageCount}
              </span>
            </button>

            <button
              onClick={() => setTab('color_codes')}
              className={navBtnClass(tab === 'color_codes')}
            >
              <Palette
                className={`h-3.5 w-3.5 ${
                  tab === 'color_codes' || colorCodeCount > 0 ? 'icon-live-tilt' : ''
                }`}
              />
              <span>Color Codes</span>
              <span
                className={`inline-flex items-center gap-1 ${badgeClass(tab === 'color_codes')}`}
              >
                {colorCodeCount > 0 && (
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-400" />
                )}
                {colorCodeCount}
              </span>
            </button>

            {/* History Tab — Only visible when signed in with Google */}
            {googleUser && (
              <button onClick={() => setTab('history')} className={navBtnClass(tab === 'history')}>
                <History
                  className={`h-3.5 w-3.5 icon-hover-rewind ${
                    tab === 'history' ? 'icon-active-rewind' : ''
                  }`}
                />
                <span>History</span>
                <span className={badgeClass(tab === 'history')}>{historyCount}</span>
              </button>
            )}
          </nav>

          {/* Right Actions */}
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Optional Google Sign-In / Account Pill */}
            {googleUser ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 py-1 pl-2 pr-1.5">
                {googleUser.picture ? (
                  <img
                    src={googleUser.picture}
                    alt={googleUser.name}
                    referrerPolicy="no-referrer"
                    className="h-5 w-5 rounded-full ring-1 ring-emerald-400/50"
                  />
                ) : (
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-[10px] font-bold text-white">
                    {googleUser.name.charAt(0).toUpperCase()}
                  </span>
                )}
                <span
                  title={`Signed in as ${googleUser.email} — History synced to Google Drive`}
                  className="hidden max-w-[110px] truncate text-xs font-semibold text-emerald-200 lg:inline"
                >
                  {googleUser.name}
                </span>
                <button
                  type="button"
                  onClick={onGoogleSignOut}
                  title="Sign out of Google Drive sync"
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-800/90 px-2 py-1 text-[11px] font-semibold text-slate-300 transition hover:bg-rose-600 hover:text-white"
                >
                  <LogOut className="h-3 w-3" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={isAuthLoading}
                onClick={onGoogleSignIn}
                title="Optional: Sign in with Google to permanently save History in your Google Drive"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:border-cyan-300 hover:bg-cyan-500/25 hover:text-white disabled:opacity-60"
              >
                {isAuthLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <LogIn className="h-3.5 w-3.5" />
                )}
                <span>{isAuthLoading ? 'Signing in...' : 'Google Sign In'}</span>
              </button>
            )}

            <button
              onClick={onResetAll}
              title={
                googleUser
                  ? 'Save batch to Google Drive History & reset workspace'
                  : 'Reset workspace grid'
              }
              className="group inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/25 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5 transition-transform duration-300 group-hover:-rotate-180" />
              <span className="hidden md:inline">Reset All</span>
            </button>

            <button
              onClick={() => setShowHelp(true)}
              title="View shortcuts and help guide"
              className="group inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 hover:text-white"
            >
              <HelpCircle className="h-3.5 w-3.5 text-cyan-400 transition-transform group-hover:scale-110" />
              <span className="hidden xl:inline">Help</span>
            </button>
          </div>
        </div>
      </header>

      <HelpModal open={showHelp} onClose={() => setShowHelp(false)} />
    </>
  );
}