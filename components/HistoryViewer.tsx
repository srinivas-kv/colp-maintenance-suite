'use client';

import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  ImageDown,
  Link2,
  RotateCcw,
  Save,
  Search,
  Share2,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { HistoryBatch } from '@/types/colp';
import { downloadFile } from '@/lib/colp-engine';
import { exportStyledExcelXlsx } from '@/lib/share-utils';
import { extractTicketBadge, normalizeTicketUrl } from '@/components/BatchMetadataModal';

type NullableString = string | null;

interface HistoryViewerProps {
  history: HistoryBatch[];
  maxHistory?: number;
  onSaveCurrentBatch: () => void;
  onRestoreBatch: (batch: HistoryBatch, targetTab: 'entry' | 'images') => void;
  onShareBatch: (batch: HistoryBatch) => void;
  onDeleteBatch: (id: string) => void;
  onClearHistory: () => void;
}

function buildSearchableText(batch: HistoryBatch): string {
  const parts: string[] = [
    batch.title || '',
    batch.authorName || '',
    batch.savedAt || '',
    batch.reason || '',
    batch.sql || '',
  ];

  for (const link of batch.ticketLinks || []) {
    parts.push(link, extractTicketBadge(link));
  }

  for (const r of batch.rows || []) {
    parts.push(
      r.action,
      r.table,
      r.make,
      r.model,
      r.year,
      r.trim_desc,
      r.drive_type,
      r.cab_style,
      r.color_code,
      r.color_description,
      r.customCdnPath || '',
      r.t1ImageUrl
    );
  }

  return parts.join(' ').toLowerCase();
}

export function HistoryViewer({
  history,
  maxHistory = 100,
  onSaveCurrentBatch,
  onRestoreBatch,
  onShareBatch,
  onDeleteBatch,
  onClearHistory,
}: HistoryViewerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<NullableString>(null);
  const [copiedId, setCopiedId] = useState<NullableString>(null);

  const filteredBatches = useMemo(() => {
    const terms = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const indexed = history.map((batch, idx) => ({
      batch,
      displayNum: history.length - idx,
    }));

    if (terms.length === 0) return indexed;

    return indexed.filter(({ batch, displayNum }) => {
      const haystack = `#${displayNum} ${buildSearchableText(batch)}`;
      return terms.every((term) => haystack.includes(term));
    });
  }, [history, searchQuery]);

  const handleCopySql = async (batch: HistoryBatch) => {
    try {
      await navigator.clipboard.writeText(batch.sql || '');
      setCopiedId(batch.id);
      setTimeout(() => setCopiedId((curr) => (curr === batch.id ? null : curr)), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleDownloadSql = (batch: HistoryBatch, num: number) => {
    const safeSlug = (batch.title || `batch_${num}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '')
      .slice(0, 48);
    downloadFile(batch.sql || '', `${safeSlug || `batch_${num}`}.sql`, 'text/sql');
  };

  const handleQuickExcel = (batch: HistoryBatch, num: number) => {
    exportStyledExcelXlsx({
      title: batch.title?.trim() || `Batch #${num}`,
      ticketLinks: batch.ticketLinks || [],
      rows: batch.rows || [],
      sql: batch.sql,
      savedAt: batch.savedAt,
    });
  };

  return (
    <section className="space-y-4">
      {/* Top Card: Header + Search Bar */}
      <div className="rounded-2xl border-2 border-slate-300 bg-white p-4 shadow-md shadow-slate-200/60">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-slate-800 to-slate-950 text-white shadow-sm">
              <History className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Batch History ({history.length} / {maxHistory} Saved)
              </h2>
              <p className="text-xs text-slate-600">
                Automatically saved with title, author &amp; ticket links before every{' '}
                <strong>Reset All</strong>. Restore, export to styled Excel, or share via Email &amp;
                Teams anytime.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={onSaveCurrentBatch}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700"
            >
              <Save className="h-3.5 w-3.5" />
              Save Current Batch
            </button>

            <button
              disabled={history.length === 0}
              onClick={onClearHistory}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-100 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear All History
            </button>
          </div>
        </div>

        {/* Search Input */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-[260px] flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by ticket number (e.g. 2097, #2103), title, author name, model, color code, or SQL..."
              className="w-full rounded-xl border-2 border-slate-300 bg-slate-50/70 py-2.5 pl-10 pr-9 text-xs font-medium text-slate-900 outline-none transition focus:border-indigo-600 focus:bg-white focus:ring-2 focus:ring-indigo-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                title="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {searchQuery.trim() !== '' && (
            <span className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-800">
              Showing {filteredBatches.length} of {history.length} batches
            </span>
          )}
        </div>
      </div>

      {/* Empty States */}
      {history.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-12 text-center shadow-sm">
          <History className="mx-auto mb-3 h-10 w-10 text-slate-400" />
          <h3 className="text-sm font-bold text-slate-800">No Saved History Yet</h3>
          <p className="mt-1 text-xs text-slate-500">
            Save a batch manually or click <strong>Reset All</strong> to archive your queries with
            their title, author name, and ticket links.
          </p>
        </div>
      ) : filteredBatches.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-10 text-center shadow-sm">
          <Search className="mx-auto mb-2 h-8 w-8 text-slate-400" />
          <h3 className="text-sm font-bold text-slate-800">
            No batches matched &ldquo;{searchQuery}&rdquo;
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            Try searching a different ticket number, author name, model name, color code, or
            keyword.
          </p>
          <button
            onClick={() => setSearchQuery('')}
            className="mt-3 rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
          >
            Clear Search
          </button>
        </div>
      ) : (
        /* History List */
        <div className="space-y-3">
          {filteredBatches.map(({ batch, displayNum }) => {
            const isExpanded = expandedId === batch.id;
            const links = batch.ticketLinks || [];

            return (
              <div
                key={batch.id}
                className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-sm transition hover:border-indigo-300 hover:shadow-md"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5">
                  {/* Left: Batch Info, Title, Author & Ticket Links */}
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-lg bg-slate-900 px-2.5 py-0.5 font-mono text-xs font-bold text-white">
                        #{displayNum}
                      </span>

                      <h3 className="truncate text-sm font-bold text-slate-900">
                        {batch.title?.trim() || 'Untitled Query Batch'}
                      </h3>

                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                          batch.reason === 'Reset All'
                            ? 'border-amber-300 bg-amber-50 text-amber-800'
                            : 'border-indigo-300 bg-indigo-50 text-indigo-800'
                        }`}
                      >
                        {batch.reason}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {batch.authorName?.trim() && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-violet-300 bg-violet-50 px-2.5 py-0.5 text-[11px] font-bold text-violet-900">
                          <User className="h-3 w-3 text-violet-600" />
                          {batch.authorName.trim()}
                        </span>
                      )}

                      <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                        <Clock className="h-3.5 w-3.5 text-slate-400" />
                        {batch.savedAt}
                      </span>

                      <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {batch.rowCount} Rows
                      </span>

                      <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                        {batch.imageCount} Images
                      </span>

                      {links.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link2 className="h-3.5 w-3.5 text-indigo-500" />
                          {links.map((link, i) => (
                            <a
                              key={`${batch.id}-link-${i}`}
                              href={normalizeTicketUrl(link)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={link}
                              className="inline-flex items-center gap-1 rounded-full border border-indigo-300 bg-indigo-50 px-2.5 py-0.5 font-mono text-[11px] font-bold text-indigo-800 transition hover:border-indigo-500 hover:bg-indigo-100"
                            >
                              <span>{extractTicketBadge(link)}</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: Actions including Share & Styled Excel */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => onShareBatch(batch)}
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-indigo-600 to-blue-600 px-2.5 py-1.5 text-xs font-bold text-white shadow-xs transition hover:from-indigo-700 hover:to-blue-700"
                      title="Share via Email, Teams, GitLab, or Excel"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      Share
                    </button>

                    <button
                      onClick={() => handleQuickExcel(batch, displayNum)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
                      title="Download styled Excel (.xlsx)"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      Excel
                    </button>

                    <button
                      onClick={() => handleCopySql(batch)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      {copiedId === batch.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy SQL
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => handleDownloadSql(batch, displayNum)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      .sql
                    </button>

                    <button
                      onClick={() => onRestoreBatch(batch, 'entry')}
                      className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restore Grid
                    </button>

                    <button
                      onClick={() => onRestoreBatch(batch, 'images')}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-300 bg-cyan-50 px-2.5 py-1.5 text-xs font-semibold text-cyan-800 transition hover:bg-cyan-100"
                    >
                      <ImageDown className="h-3.5 w-3.5" />
                      Images
                    </button>

                    <button
                      onClick={() => setExpandedId(isExpanded ? null : batch.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                    >
                      Details
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      onClick={() => onDeleteBatch(batch.id)}
                      title="Delete batch"
                      className="rounded-lg p-1.5 text-rose-500 transition hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Expanded Details Drawer */}
                {isExpanded && (
                  <div className="space-y-3 border-t-2 border-slate-200 bg-slate-50/90 p-4">
                    {links.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          Attached Ticket Links ({links.length})
                        </p>
                        <div className="flex flex-col gap-1">
                          {links.map((link, i) => (
                            <a
                              key={`${batch.id}-full-${i}`}
                              href={normalizeTicketUrl(link)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 break-all font-mono text-xs text-indigo-700 hover:underline"
                            >
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                              <span>{link}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    <div>
                      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Generated SQL Preview
                      </p>
                      <pre className="max-h-64 overflow-auto rounded-xl border border-slate-700 bg-slate-950 p-3.5 font-mono text-xs leading-relaxed text-emerald-300">
                        {batch.sql || '-- No SQL generated'}
                      </pre>
                    </div>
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