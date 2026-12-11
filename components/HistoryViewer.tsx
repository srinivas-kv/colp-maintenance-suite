'use client';

import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ImageDown,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { HistoryBatch } from '@/types/colp';
import {
  buildAutoCdnPath,
  downloadFile,
  getFileNameFromCdn,
  getFolderFromCdn,
} from '@/lib/colp-engine';

interface HistoryViewerProps {
  history: HistoryBatch[];
  onSaveCurrentBatch: () => void;
  onRestoreBatch: (batch: HistoryBatch, targetTab: 'entry' | 'images') => void;
  onDeleteBatch: (id: string) => void;
  onClearHistory: () => void;
}

export function HistoryViewer({
  history,
  onSaveCurrentBatch,
  onRestoreBatch,
  onDeleteBatch,
  onClearHistory,
}: HistoryViewerProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopySql = async (batch: HistoryBatch) => {
    await navigator.clipboard.writeText(batch.sql || '-- No SQL generated');
    setCopiedId(batch.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Batch History ({history.length} / 30 Saved)
          </h2>
          <p className="text-xs text-slate-500">
            Automatically saved with date &amp; time whenever you click <strong>Reset All</strong>.
            Restore any batch to re-edit SQL or re-download images.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={onSaveCurrentBatch}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
          >
            <Save className="h-3.5 w-3.5" />
            Save Current Batch
          </button>

          {history.length > 0 && (
            <button
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear All History
            </button>
          )}
        </div>
      </div>

      {history.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <Clock className="mx-auto mb-2 h-8 w-8 text-slate-300" />
          <p className="text-sm font-semibold text-slate-700">No saved history batches yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Enter data in the Bulk Grid and click <strong>Reset All</strong> (or{' '}
            <strong>Save Current Batch</strong>) to archive up to 30 batches here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {history.map((batch, index) => {
            const isExpanded = expandedId === batch.id;
            const imageRows = batch.rows.filter(
              (r) =>
                r.color_code.trim() !== '' ||
                r.t1ImageUrl.trim() !== '' ||
                (r.customCdnPath?.trim() ?? '') !== ''
            );

            return (
              <div
                key={batch.id}
                className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-bold text-white">
                      #{history.length - index}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <Clock className="h-3.5 w-3.5 text-blue-600" />
                      {batch.savedAt}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        batch.reason === 'Reset All'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-blue-50 text-blue-700'
                      }`}
                    >
                      {batch.reason}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                      {batch.rowCount} {batch.rowCount === 1 ? 'Row' : 'Rows'}
                    </span>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                      {batch.imageCount} {batch.imageCount === 1 ? 'Image' : 'Images'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => handleCopySql(batch)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      {copiedId === batch.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === batch.id ? 'Copied' : 'Copy SQL'}
                    </button>

                    <button
                      onClick={() =>
                        downloadFile(
                          batch.sql || '-- No SQL generated',
                          `colp-batch-${history.length - index}.sql`,
                          'text/sql'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .sql
                    </button>

                    <button
                      onClick={() => onRestoreBatch(batch, 'entry')}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore Grid
                    </button>

                    {batch.imageCount > 0 && (
                      <button
                        onClick={() => onRestoreBatch(batch, 'images')}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
                      >
                        <ImageDown className="h-3.5 w-3.5" />
                        Restore Images
                      </button>
                    )}

                    <button
                      onClick={() => setExpandedId(isExpanded ? null : batch.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                    >
                      {isExpanded ? (
                        <>
                          Hide <ChevronUp className="h-3.5 w-3.5" />
                        </>
                      ) : (
                        <>
                          Details <ChevronDown className="h-3.5 w-3.5" />
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => onDeleteBatch(batch.id)}
                      title="Delete this batch"
                      className="rounded-lg p-1.5 text-rose-500 transition hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="space-y-4 border-t border-slate-200 bg-slate-50/70 p-5">
                    <div>
                      <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                        Generated SQL
                      </h3>
                      <pre className="max-h-56 overflow-auto rounded-xl bg-slate-900 p-3.5 font-mono text-xs text-emerald-300">
                        {batch.sql || '-- No SQL statements generated for this batch'}
                      </pre>
                    </div>

                    {imageRows.length > 0 && (
                      <div>
                        <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wider text-slate-500">
                          Images in Batch ({imageRows.length})
                        </h3>
                        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 text-slate-500">
                              <tr>
                                <th className="px-3 py-2">Folder (after color_trim/)</th>
                                <th className="px-3 py-2">File Name</th>
                                <th className="px-3 py-2">T1 Image URL</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {imageRows.map((r) => {
                                const cdn = buildAutoCdnPath(r);
                                const folder = getFolderFromCdn(cdn);
                                const fileName = getFileNameFromCdn(cdn, r.color_code);
                                return (
                                  <tr key={r.id}>
                                    <td className="px-3 py-2 font-mono text-slate-700">
                                      {folder || '—'}
                                    </td>
                                    <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                                      {fileName}
                                    </td>
                                    <td className="max-w-md truncate px-3 py-2 text-slate-500">
                                      {r.t1ImageUrl || '—'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}