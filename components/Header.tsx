'use client';

import { useState } from 'react';
import {
  Database,
  FileCode2,
  HelpCircle,
  History,
  ImageDown,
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
  historyCount: number;
  onResetAll: () => void;
}

export function Header({
  tab,
  setTab,
  rowCount,
  imageCount,
  historyCount,
  onResetAll,
}: HeaderProps) {
  const [showHelp, setShowHelp] = useState(false);

  const tabs: { id: ActiveTab; label: string; badge?: number; icon: React.ReactNode }[] = [
    { id: 'entry', label: 'Bulk Grid', badge: rowCount, icon: <Table2 className="h-4 w-4" /> },
    { id: 'sql', label: 'Generated SQL', icon: <FileCode2 className="h-4 w-4" /> },
    {
      id: 'images',
      label: 'Image Extractor',
      badge: imageCount,
      icon: <ImageDown className="h-4 w-4" />,
    },
    {
      id: 'history',
      label: 'History',
      badge: historyCount,
      icon: <History className="h-4 w-4" />,
    },
  ];

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                COLP Maintenance Suite
              </h1>
              <p className="text-xs text-slate-500">
                Bulk SQL Generator &amp; Automated Image Extractor
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <nav className="flex items-center gap-1.5 rounded-xl bg-slate-100 p-1">
              {tabs.map((t) => {
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => setTab(t.id)}
                    className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all ${
                      active
                        ? 'bg-white text-blue-600 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.icon}
                    <span>{t.label}</span>
                    {t.badge !== undefined && (
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          active ? 'bg-blue-50 text-blue-600' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {t.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <button
              onClick={onResetAll}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
              title="Archive current batch to History and clear the grid"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Reset All</span>
            </button>

            <button
              onClick={() => setShowHelp(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
            >
              <HelpCircle className="h-4 w-4 text-blue-600" />
              <span>Help</span>
            </button>
          </div>
        </div>
      </header>

      <HelpModal open={showHelp} onClose={() => setShowHelp(false)} />
    </>
  );
}