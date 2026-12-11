'use client';

import { useState } from 'react';
import {
  Database,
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
    `inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all duration-150 ${
      active
        ? 'bg-gradient-to-r from-indigo-500 to-blue-600 text-white shadow-md shadow-indigo-500/30'
        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }`;

  const badgeClass = (active: boolean) =>
    `rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
      active ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-300'
    }`;

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/95 text-white shadow-lg shadow-slate-950/15 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-blue-600 to-cyan-500 text-white shadow-md shadow-indigo-500/30 ring-1 ring-white/15">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-white">
                COLP Maintenance Suite
              </h1>
              <p className="text-[11px] font-medium text-slate-400">
                Bulk SQL Generator &amp; Automated Image Extractor
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1 shadow-inner">
            <button onClick={() => setTab('entry')} className={navBtnClass(tab === 'entry')}>
              <Table2 className="h-3.5 w-3.5" />
              <span>Bulk Grid</span>
              <span className={badgeClass(tab === 'entry')}>{rowCount}</span>
            </button>

            <button onClick={() => setTab('sql')} className={navBtnClass(tab === 'sql')}>
              <FileCode2 className="h-3.5 w-3.5" />
              <span>Generated SQL</span>
            </button>

            <button onClick={() => setTab('images')} className={navBtnClass(tab === 'images')}>
              <ImageDown className="h-3.5 w-3.5" />
              <span>Image Extractor</span>
              <span className={badgeClass(tab === 'images')}>{imageCount}</span>
            </button>

            <button
              onClick={() => setTab('color_codes')}
              className={navBtnClass(tab === 'color_codes')}
            >
              <Palette className="h-3.5 w-3.5" />
              <span>Color Codes</span>
              <span className={badgeClass(tab === 'color_codes')}>{colorCodeCount}</span>
            </button>

            <button onClick={() => setTab('history')} className={navBtnClass(tab === 'history')}>
              <History className="h-3.5 w-3.5" />
              <span>History</span>
              <span className={badgeClass(tab === 'history')}>{historyCount}</span>
            </button>
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-2">
            <button
              onClick={onResetAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-300 transition hover:border-rose-400/50 hover:bg-rose-500/25 hover:text-rose-200"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset All
            </button>

            <button
              onClick={() => setShowHelp(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-700 hover:text-white"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              Help
            </button>
          </div>
        </div>
      </header>

      <HelpModal open={showHelp} onClose={() => setShowHelp(false)} />
    </>
  );
}