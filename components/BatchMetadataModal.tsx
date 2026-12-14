'use client';

import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ExternalLink,
  FileText,
  Link2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  User,
  X,
} from 'lucide-react';

type NullableString = string | null;

interface BatchMetadataModalProps {
  mode: 'reset' | 'save';
  rowCount: number;
  imageCount: number;
  onClose: () => void;
  onConfirm: (data: { title: string; authorName: string; ticketLinks: string[] }) => void;
}

const AUTHOR_STORAGE_KEY = 'colp_last_author_name_v1';

export function normalizeTicketUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function extractTicketBadge(link: string): string {
  const trimmed = link.trim();
  const workItemMatch = trimmed.match(
    /(?:work_items|issues|browse|tickets|pull|merge_requests)\/([A-Za-z0-9_-]+)/i
  );
  if (workItemMatch) {
    const id = workItemMatch[1];
    return /^\d+$/.test(id) ? `#${id}` : id;
  }
  const trailingNum = trimmed.match(/\/(\d+)(?:[?#].*)?$/);
  if (trailingNum) return `#${trailingNum[1]}`;

  try {
    const parsed = new URL(normalizeTicketUrl(trimmed));
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return trimmed.slice(0, 24);
  }
}

function isValidLink(raw: string): boolean {
  const normalized = normalizeTicketUrl(raw);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function BatchMetadataModal({
  mode,
  rowCount,
  imageCount,
  onClose,
  onConfirm,
}: BatchMetadataModalProps) {
  const [title, setTitle] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [links, setLinks] = useState<string[]>(['']);
  const [error, setError] = useState<NullableString>(null);

  useEffect(() => {
    try {
      const savedAuthor = localStorage.getItem(AUTHOR_STORAGE_KEY);
      if (savedAuthor) setAuthorName(savedAuthor);
    } catch {
      // Ignore storage error
    }
  }, []);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  const updateLink = (idx: number, val: string) => {
    setLinks((prev) => prev.map((item, i) => (i === idx ? val : item)));
    if (error) setError(null);
  };

  const addLinkField = () => {
    setLinks((prev) => [...prev, '']);
  };

  const removeLinkField = (idx: number) => {
    setLinks((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      return next.length > 0 ? next : [''];
    });
  };

  // Supports pasting multiple newline- or comma-separated ticket URLs into one box
  const handleLinkPaste = (e: React.ClipboardEvent<HTMLInputElement>, idx: number) => {
    const raw = e.clipboardData.getData('text/plain');
    if (!raw.includes('\n') && !raw.includes(',')) return;

    const parts = raw
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (parts.length <= 1) return;

    e.preventDefault();
    setLinks((prev) => {
      const next = [...prev];
      next.splice(idx, 1, ...parts);
      return next;
    });
    if (error) setError(null);
  };

  const nonEmptyLinks = links.map((l) => l.trim()).filter(Boolean);
  const validLinks = Array.from(
    new Set(nonEmptyLinks.filter(isValidLink).map(normalizeTicketUrl))
  );
  const invalidLinksCount = nonEmptyLinks.filter((l) => !isValidLink(l)).length;

  const canSubmit =
    title.trim().length > 0 &&
    authorName.trim().length > 0 &&
    validLinks.length > 0 &&
    invalidLinksCount === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanAuthor = authorName.trim();

    if (!cleanTitle) {
      setError('Please enter a Query Title before continuing.');
      return;
    }

    if (!cleanAuthor) {
      setError('Please enter the Author Name before continuing.');
      return;
    }

    if (nonEmptyLinks.length === 0) {
      setError('Please attach at least one Ticket Link before continuing.');
      return;
    }

    if (invalidLinksCount > 0) {
      setError(
        'One or more ticket links are not valid URLs (e.g. https://gitlab.carzato.com/.../work_items/2097).'
      );
      return;
    }

    try {
      localStorage.setItem(AUTHOR_STORAGE_KEY, cleanAuthor);
    } catch {
      // Ignore storage error
    }

    onConfirm({ title: cleanTitle, authorName: cleanAuthor, ticketLinks: validLinks });
  };

  const isReset = mode === 'reset';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                isReset
                  ? 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/30'
                  : 'bg-indigo-500/25 text-indigo-300 ring-1 ring-indigo-400/30'
              }`}
            >
              {isReset ? <RotateCcw className="h-4 w-4" /> : <Save className="h-4 w-4" />}
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-tight">
                {isReset ? 'Save Batch Details Before Reset All' : 'Save Current Batch to History'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {rowCount} rows · {imageCount} images · Title, Author Name &amp; Ticket Link are
                mandatory
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {/* Mandatory Query Title & Author Name */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <FileText className="h-3.5 w-3.5 text-indigo-600" />
                <span>Query Title</span>
                <span className="text-rose-600">*</span>
              </label>
              <input
                autoFocus
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g. 2027 Ram ProMaster Color Update"
                className="w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 outline-none transition focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <User className="h-3.5 w-3.5 text-indigo-600" />
                <span>Author Name</span>
                <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                value={authorName}
                onChange={(e) => {
                  setAuthorName(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Enter your name"
                className="w-full rounded-xl border-2 border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 outline-none transition focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          {/* Mandatory Multiple Ticket Links */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                <Link2 className="h-3.5 w-3.5 text-indigo-600" />
                <span>Ticket Links (Attach 1 or more)</span>
                <span className="text-rose-600">*</span>
              </label>
              <button
                type="button"
                onClick={addLinkField}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 transition hover:bg-indigo-100"
              >
                <Plus className="h-3 w-3" />
                Add Ticket Link
              </button>
            </div>

            <p className="mb-2 text-[11px] text-slate-500">
              Tip: Paste multiple links on separate lines (or comma-separated) into any box to attach
              them all at once.
            </p>

            <div className="max-h-52 space-y-2 overflow-y-auto pr-1">
              {links.map((link, idx) => {
                const trimmed = link.trim();
                const valid = trimmed !== '' && isValidLink(trimmed);
                const invalid = trimmed !== '' && !valid;

                return (
                  <div key={idx} className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={link}
                        onPaste={(e) => handleLinkPaste(e, idx)}
                        onChange={(e) => updateLink(idx, e.target.value)}
                        placeholder={`Ticket Link #${idx + 1} (e.g. https://gitlab.carzato.com/.../work_items/2097)`}
                        className={`w-full rounded-xl border-2 bg-white px-3 py-2 font-mono text-xs text-slate-900 outline-none transition ${
                          invalid
                            ? 'border-rose-400 focus:border-rose-500 focus:ring-2 focus:ring-rose-500/20'
                            : 'border-slate-300 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-500/20'
                        }`}
                      />
                    </div>

                    {valid && (
                      <a
                        href={normalizeTicketUrl(trimmed)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open ticket link"
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2 py-2 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        <span>{extractTicketBadge(trimmed)}</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}

                    <button
                      type="button"
                      disabled={links.length === 1 && !trimmed}
                      onClick={() => removeLinkField(idx)}
                      title="Remove link"
                      className="rounded-lg border border-slate-200 p-2 text-slate-500 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white shadow-md transition disabled:cursor-not-allowed disabled:opacity-45 ${
                isReset
                  ? 'bg-gradient-to-r from-rose-600 to-red-600 shadow-rose-500/25 hover:from-rose-700 hover:to-red-700'
                  : 'bg-gradient-to-r from-indigo-600 to-blue-600 shadow-indigo-500/25 hover:from-indigo-700 hover:to-blue-700'
              }`}
            >
              {isReset ? <RotateCcw className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
              {isReset ? 'Save to History & Reset All' : 'Save Batch to History'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}