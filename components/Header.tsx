'use client';

import { useState } from 'react';
import {
  FileCode2,
  HelpCircle,
  History,
  ImageDown,
  Palette,
  RotateCcw,
  Table2,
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
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/95 text-white shadow-xl shadow-slate-950/20 backdrop-blur-md">
        {/* Live Flowing Top Accent Bar */}
        <div className="animate-gradient-flow h-[2.5px] w-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-violet-500" />

        <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 px-4 py-2.5">
          {/* Live Brand Mark */}
          <div className="flex shrink-0 items-center gap-2.5">
            <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-blue-600 to-cyan-400 shadow-lg shadow-cyan-500/25 ring-1 ring-white/25">
              {/* Live Online Ping Dot */}
              <span className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full border border-slate-950 bg-emerald-400" />
              </span>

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
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider text-emerald-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  LIVE
                </span>
              </div>
              <p className="hidden text-[10px] font-medium tracking-wide text-slate-400 xl:block">
                SQL Queries · Vehicle Images · Color Codes
              </p>
            </div>
          </div>

          {/* Center Navigation Pill Dock — Clear Names + Live Animated Icons */}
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

            <button onClick={() => setTab('history')} className={navBtnClass(tab === 'history')}>
              <History
                className={`h-3.5 w-3.5 icon-hover-rewind ${
                  tab === 'history' ? 'icon-active-rewind' : ''
                }`}
              />
              <span>History</span>
              <span className={badgeClass(tab === 'history')}>{historyCount}</span>
            </button>
          </nav>

          {/* Right Actions */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              onClick={onResetAll}
              title="Save batch to History & reset workspace"
              className="group inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-rose-500/35 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/25 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5 transition-transform duration-300 group-hover:-rotate-180" />
              <span>Reset All</span>
            </button>

            <button
              onClick={() => setShowHelp(true)}
              title="View shortcuts and help guide"
              className="group inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-500 hover:bg-slate-700 hover:text-white"
            >
              <HelpCircle className="h-3.5 w-3.5 text-cyan-400 transition-transform group-hover:scale-110" />
              <span className="hidden sm:inline">Help</span>
            </button>
          </div>
        </div>
      </header>

      <HelpModal open={showHelp} onClose={() => setShowHelp(false)} />
    </>
  );
}