'use client';

import { Code2, Sparkles } from 'lucide-react';

export function Footer() {
  return (
    <footer className="mt-8 border-t border-slate-800/90 bg-slate-950 text-slate-300 shadow-[0_-8px_30px_rgba(15,23,42,0.18)]">
      {/* Matching Flowing Top Accent Hairline */}
      <div className="animate-gradient-flow h-[2px] w-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-violet-500 opacity-85" />

      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-4 px-5 py-4 pb-20 lg:pb-4 lg:pr-64">
        {/* Left: Product Stamp */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 via-blue-600 to-cyan-400 text-white shadow-sm shadow-cyan-500/20">
            <Code2 className="h-4 w-4" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold tracking-tight text-white">COLP Data Hub</span>
              <span className="rounded border border-cyan-400/30 bg-cyan-400/10 px-1 py-0.5 font-mono text-[9px] font-bold text-cyan-300">
                PRO
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Precision SQL Generation · Vehicle Renders · Swatch Automation
            </p>
          </div>
        </div>

        {/* Center-Right: Developer Signature Pill (Clear of Floating Assistant) */}
        <div className="group relative inline-flex items-center gap-2.5 rounded-2xl border border-slate-800 bg-slate-900/90 px-4 py-2 shadow-inner transition-all duration-300 hover:border-cyan-400/45 hover:bg-slate-900 hover:shadow-[0_0_24px_-6px_rgba(34,211,238,0.4)]">
          <Sparkles className="h-3.5 w-3.5 text-cyan-400 transition-transform duration-300 group-hover:rotate-12 group-hover:scale-110" />

          <span className="text-[11px] font-medium tracking-wide text-slate-400">
            Conceived, Architected &amp; Developed by
          </span>

          <span className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-400/35 bg-gradient-to-r from-indigo-500/20 via-blue-500/20 to-cyan-400/20 px-3 py-1">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.9)]" />
            <span className="bg-gradient-to-r from-white via-cyan-200 to-indigo-200 bg-clip-text text-xs font-extrabold tracking-wide text-transparent">
              Srinivas K V
            </span>
          </span>
        </div>
      </div>
    </footer>
  );
}