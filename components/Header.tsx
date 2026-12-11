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

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight text-slate-900">
                COLP Maintenance Suite
              </h1>
              <p className="text-[11px] text-slate-500">
                Bulk SQL Generator &amp; Automated Image Extractor
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button
              onClick={() => setTab('entry')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === 'entry'
                  ? 'bg-blue-50 text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Table2 className="h-3.5 w-3.5" />
              <span>Bulk Grid</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'entry'
                    ? 'bg-blue-100 text-blue-700'
                    : 'bg-slate-200/80 text-slate-700'
                }`}
              >
                {rowCount}
              </span>
            </button>

            <button
              onClick={() => setTab('sql')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === 'sql'
                  ? 'bg-blue-50 text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>Generated SQL</span>
            </button>

            <button
              onClick={() => setTab('images')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === 'images'
                  ? 'bg-blue-50 text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <ImageDown className="h-3.5 w-3.5" />
              <span>Image Extractor</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'images'
                    ? 'bg-blue-100 text-blue-700'
                    : 'bg-slate-200/80 text-slate-700'
                }`}
              >
                {imageCount}
              </span>
            </button>

            <button
              onClick={() => setTab('color_codes')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === 'color_codes'
                  ? 'bg-blue-50 text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <Palette className="h-3.5 w-3.5" />
              <span>Color Codes</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'color_codes'
                    ? 'bg-blue-100 text-blue-700'
                    : 'bg-slate-200/80 text-slate-700'
                }`}
              >
                {colorCodeCount}
              </span>
            </button>

            <button
              onClick={() => setTab('history')}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === 'history'
                  ? 'bg-blue-50 text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:bg-white hover:text-slate-900'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              <span>History</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                  tab === 'history'
                    ? 'bg-blue-100 text-blue-700'
                    : 'bg-slate-200/80 text-slate-700'
                }`}
              >
                {historyCount}
              </span>
            </button>
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-2">
            <button
              onClick={onResetAll}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset All
            </button>

            <button
              onClick={() => setShowHelp(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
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