'use client';

import { useState } from 'react';
import {
  Archive,
  HelpCircle,
  ImageDown,
  LayoutGrid,
  RotateCcw,
  SwatchBook,
  Terminal,
} from 'lucide-react';
import { ActiveTab } from '@/types/colp';
import { HelpModal } from '@/components/HelpModal';

interface HeaderProps {
  tab: ActiveTab;
  setTab: (tab: ActiveTab) => void;
  rowCount: number;
  imageCount: number;
  colorCodeCount?: number;
  historyCount: number;
  onResetAll: () => void;
}

export function Header({
  tab,
  setTab,
  rowCount,
  imageCount,
  colorCodeCount = 0,
  historyCount,
  onResetAll,
}: HeaderProps) {
  const [showHelp, setShowHelp] = useState(false);

  const navBtnClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all duration-150 ${
      active
        ? 'bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-500 text-white shadow-md shadow-indigo-500/30 ring-1 ring-white/20'
        : 'text-slate-300 hover:bg-slate-800/90 hover:text-white'
    }`;

  const badgeClass = (active: boolean) =>
    `rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
      active ? 'bg-slate-950/30 text-white' : 'bg-slate-800 text-slate-300'
    }`;

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/95 text-white shadow-xl shadow-slate-950/20 backdrop-blur-md">
        {/* Top Ambient Accent Line */}
        <div className="h-[2px] w-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-violet-500" />

        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-4 py-2.5">
          {/* Custom Brand Mark */}
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="group relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-blue-600 to-cyan-400 shadow-lg shadow-cyan-500/20 ring-1 ring-white/25">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-5 w-5 text-white transition-transform duration-300 group-hover:scale-110"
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
                  COLP Studio
                </span>
                <span className="rounded-md border border-cyan-400/30 bg-cyan-400/10 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-cyan-300">
                  PRO
                </span>
              </div>
              <p className="hidden text-[10px] font-medium tracking-wide text-slate-400 xl:block">
                SQL Forge · Render Lab · Swatch Engine
              </p>
            </div>
          </div>

          {/* Center Navigation Pill Dock */}
          <nav className="flex items-center gap-1 overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/90 p-1 shadow-inner">
            <button onClick={() => setTab('entry')} className={navBtnClass(tab === 'entry')}>
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Data Studio</span>
              <span className={badgeClass(tab === 'entry')}>{rowCount}</span>
            </button>

            <button onClick={() => setTab('sql')} className={navBtnClass(tab === 'sql')}>
              <Terminal className="h-3.5 w-3.5" />
              <span>SQL Forge</span>
            </button>

            <button onClick={() => setTab('images')} className={navBtnClass(tab === 'images')}>
              <ImageDown className="h-3.5 w-3.5" />
              <span>Render Lab</span>
              <span className={badgeClass(tab === 'images')}>{imageCount}</span>
            </button>

            <button
              onClick={() => setTab('color_codes')}
              className={navBtnClass(tab === 'color_codes')}
            >
              <SwatchBook className="h-3.5 w-3.5" />
              <span>Swatch Lab</span>
              <span className={badgeClass(tab === 'color_codes')}>{colorCodeCount}</span>
            </button>

            <button onClick={() => setTab('history')} className={navBtnClass(tab === 'history')}>
              <Archive className="h-3.5 w-3.5" />
              <span>Vault</span>
              <span className={badgeClass(tab === 'history')}>{historyCount}</span>
            </button>
          </nav>

          {/* Right Compact Actions */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              onClick={onResetAll}
              title="Archive batch & reset workspace"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/25 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>

            <button
              onClick={() => setShowHelp(true)}
              title="Open shortcuts & workflow guide"
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 hover:text-white"
            >
              <HelpCircle className="h-3.5 w-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Guide</span>
            </button>
          </div>
        </div>
      </header>

      <HelpModal open={showHelp} onClose={() => setShowHelp(false)} />
    </>
  );
}