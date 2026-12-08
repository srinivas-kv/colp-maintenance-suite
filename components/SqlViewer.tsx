'use client';

import { useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import { ColpRow } from '@/types/colp';
import { buildOrderedSql, downloadFile } from '@/lib/colp-engine';

export function SqlViewer({ rows }: { rows: ColpRow[] }) {
  const [copied, setCopied] = useState(false);
  const orderedSql = buildOrderedSql(rows);

  const counts = {
    DELETE: rows.filter((r) => r.action === 'DELETE').length,
    UPDATE: rows.filter((r) => r.action === 'UPDATE').length,
    INSERT: rows.filter((r) => r.action === 'INSERT').length,
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(orderedSql);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-950 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-5 py-3.5">
        <div className="flex items-center gap-3">
          <Terminal className="h-4 w-4 text-emerald-400" />
          <span className="text-sm font-semibold text-white">Generated SQL Output</span>
          <div className="flex gap-1.5 text-[11px] font-semibold">
            <span className="rounded-md bg-rose-500/15 px-2 py-0.5 text-rose-300">
              {counts.DELETE} DELETE
            </span>
            <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-300">
              {counts.UPDATE} UPDATE
            </span>
            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
              {counts.INSERT} INSERT
            </span>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied!' : 'Copy All'}
          </button>
          <button
            onClick={() => downloadFile(orderedSql, 'colp_queries.sql')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500"
          >
            <Download className="h-3.5 w-3.5" />
            Download .sql
          </button>
        </div>
      </div>

      <pre className="max-h-[70vh] overflow-auto p-5 font-mono text-xs leading-7 text-emerald-300">
        {orderedSql || '-- Add rows in the Bulk Grid tab to generate SQL queries.'}
      </pre>
    </section>
  );
}