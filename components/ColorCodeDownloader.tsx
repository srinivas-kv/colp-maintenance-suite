'use client';

import React, { useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Loader2,
  Palette,
  Plus,
  Square,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import { ColorCodeRow } from '@/types/colp';
import { downloadFile } from '@/lib/colp-engine';

interface ColorCodeDownloaderProps {
  rows: ColorCodeRow[];
  setRows: React.Dispatch<React.SetStateAction<ColorCodeRow[]>>;
}

interface FetchErrorInfo extends Error {
  code?: 'NOT_FOUND' | 'BLOCKED' | 'ERROR';
}

type SpeedPreset = 'turbo' | 'fast' | 'balanced' | 'safe';

const SPEED_CONFIG: Record<
  SpeedPreset,
  { label: string; concurrency: number; delayMs: number }
> = {
  turbo: { label: '10x Turbo (10 parallel)', concurrency: 10, delayMs: 0 },
  fast: { label: '5x Fast (Recommended)', concurrency: 5, delayMs: 0 },
  balanced: { label: '3x Balanced', concurrency: 3, delayMs: 250 },
  safe: { label: '1x Safe (Sequential)', concurrency: 1, delayMs: 1200 },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let colorRowSeq = 1;
export const createEmptyColorCodeRow = (colorName = '', imageUrl = ''): ColorCodeRow => ({
  id: `cc-${colorRowSeq++}`,
  colorName,
  imageUrl,
});

export function formatColorFileName(rawName: string): string {
  const clean = rawName
    .trim()
    .toLowerCase()
    .replace(/\.png$/i, '')
    .replace(/[\\/:*?"<>|]/g, '');
  return clean ? `${clean}.png` : '';
}

export function ColorCodeDownloader({ rows, setRows }: ColorCodeDownloaderProps) {
  const [statusMap, setStatusMap] = useState<Record<string, string>>({});
  const [isZipping, setIsZipping] = useState(false);
  const [speed, setSpeed] = useState<SpeedPreset>('fast');
  const [notice, setNotice] = useState<string | null>(null);
  const stopRequestedRef = useRef(false);

  const validRows = rows.filter(
    (r) => formatColorFileName(r.colorName) !== '' && r.imageUrl.trim() !== ''
  );

  const updateRow = (id: string, patch: Partial<ColorCodeRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.id !== id);
      return next.length > 0 ? next : [createEmptyColorCodeRow()];
    });
  };

  const handleCellPaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    rowIdx: number,
    col: 'colorName' | 'imageUrl'
  ) => {
    const raw = e.clipboardData.getData('text/plain');
    if (!raw.includes('\t') && !raw.includes('\n')) return;

    e.preventDefault();
    const lines = raw
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .filter((line, idx, arr) => !(idx === arr.length - 1 && line.trim() === ''));

    if (lines.length === 0) return;

    setRows((prev) => {
      const next = [...prev];
      lines.forEach((line, offset) => {
        const targetIdx = rowIdx + offset;
        if (targetIdx >= next.length) {
          next.push(createEmptyColorCodeRow());
        }

        const updated = { ...next[targetIdx] };
        if (line.includes('\t')) {
          const [c0 = '', c1 = ''] = line.split('\t');
          if (col === 'colorName') {
            updated.colorName = c0.trim();
            updated.imageUrl = c1.trim();
          } else {
            updated.imageUrl = c0.trim();
          }
        } else {
          updated[col] = line.trim();
        }
        next[targetIdx] = updated;
      });
      return next;
    });
  };

  const fetchExactImage = async (exactUrl: string): Promise<{ blob: Blob; strategy: string }> => {
    const res = await fetch('/api/proxy-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: exactUrl.trim(),
        preserveUrl: true,
      }),
    });

    if (res.ok) {
      return {
        blob: await res.blob(),
        strategy: res.headers.get('X-Strategy-Used') || 'server',
      };
    }

    const err = await res.json().catch(() => null);
    const errObj = new Error(
      err?.error || `HTTP ${res.status} ${res.statusText}`.trim()
    ) as FetchErrorInfo;
    errObj.code =
      err?.code ||
      (res.status === 404
        ? 'NOT_FOUND'
        : res.status === 403 || res.status === 429
        ? 'BLOCKED'
        : 'ERROR');
    throw errObj;
  };

  const handleDownloadSingle = async (row: ColorCodeRow) => {
    const fileName = formatColorFileName(row.colorName);
    const exactUrl = row.imageUrl.trim();
    if (!fileName || !exactUrl) {
      setStatusMap((s) => ({ ...s, [row.id]: 'FAILED: Enter both Color Name and URL' }));
      return;
    }

    setNotice(null);
    setStatusMap((s) => ({ ...s, [row.id]: 'Downloading...' }));
    try {
      const { blob, strategy } = await fetchExactImage(exactUrl);
      downloadFile(blob, fileName, 'image/png');
      setStatusMap((s) => ({ ...s, [row.id]: `Downloaded (${strategy})` }));
    } catch (err) {
      const info = err as FetchErrorInfo;
      setStatusMap((s) => ({ ...s, [row.id]: `FAILED: ${info.message}` }));
    }
  };

  const handleDownloadZip = async () => {
    if (validRows.length === 0) return;

    setIsZipping(true);
    setNotice(null);
    stopRequestedRef.current = false;

    const { concurrency, delayMs } = SPEED_CONFIG[speed];
    const zip = new JSZip();

    interface TaskItem {
      row: ColorCodeRow;
      serial: number;
      fileName: string;
    }
    interface UrlTask {
      exactUrl: string;
      items: TaskItem[];
    }

    const groupMap = new Map<string, UrlTask>();
    const initialStatuses: Record<string, string> = {};

    validRows.forEach((row, idx) => {
      const fileName = formatColorFileName(row.colorName);
      const exactUrl = row.imageUrl.trim();
      initialStatuses[row.id] = 'Queued...';

      const existing = groupMap.get(exactUrl);
      const item: TaskItem = { row, serial: idx + 1, fileName };
      if (existing) {
        existing.items.push(item);
      } else {
        groupMap.set(exactUrl, { exactUrl, items: [item] });
      }
    });

    setStatusMap((prev) => ({ ...prev, ...initialStatuses }));

    const tasks = Array.from(groupMap.values());
    const failedRows: { serial: number; line: string }[] = [];
    let downloadedCount = 0;
    let blockedHits = 0;
    let nextTaskIdx = 0;

    const runWorker = async () => {
      while (true) {
        const myIdx = nextTaskIdx++;
        if (myIdx >= tasks.length) return;

        const task = tasks[myIdx];

        if (stopRequestedRef.current) {
          setStatusMap((prev) => {
            const patch: Record<string, string> = {};
            task.items.forEach((it) => (patch[it.row.id] = 'Stopped'));
            return { ...prev, ...patch };
          });
          continue;
        }

        setStatusMap((prev) => {
          const patch: Record<string, string> = {};
          task.items.forEach((it) => (patch[it.row.id] = 'Downloading...'));
          return { ...prev, ...patch };
        });

        try {
          const { blob, strategy } = await fetchExactImage(task.exactUrl);
          task.items.forEach((it) => {
            zip.file(`color_code/${it.fileName}`, blob);
            downloadedCount++;
          });

          setStatusMap((prev) => {
            const patch: Record<string, string> = {};
            task.items.forEach((it, i) => {
              patch[it.row.id] = i === 0 ? `Downloaded (${strategy})` : 'Downloaded (Cached)';
            });
            return { ...prev, ...patch };
          });
        } catch (err) {
          const info = err as FetchErrorInfo;
          const label =
            info.code === 'NOT_FOUND' ? `Not Found: ${info.message}` : `FAILED: ${info.message}`;

          setStatusMap((prev) => {
            const patch: Record<string, string> = {};
            task.items.forEach((it) => (patch[it.row.id] = label));
            return { ...prev, ...patch };
          });

          task.items.forEach((it) => {
            failedRows.push({
              serial: it.serial,
              line: `${it.serial},"color_code",${it.fileName},"${info.message}","${task.exactUrl}"`,
            });
          });

          if (info.code === 'BLOCKED') {
            blockedHits++;
            if (blockedHits >= 3) {
              stopRequestedRef.current = true;
              setNotice(
                'Rate limit / IP block detected—stopped remaining downloads. Try switching speed to "3x Balanced" or "1x Safe".'
              );
            }
          }
        }

        if (delayMs > 0 && !stopRequestedRef.current) {
          await sleep(delayMs);
        }
      }
    };

    const workerCount = Math.min(concurrency, tasks.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    if (downloadedCount > 0) {
      const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      downloadFile(zipBlob, 'color_code.zip', 'application/zip');
    }

    if (failedRows.length > 0) {
      failedRows.sort((a, b) => a.serial - b.serial);
      const csv = [
        'SerialNumber,Folder,ImageName,Reason,ExactUrl',
        ...failedRows.map((f) => f.line),
      ].join('\n');
      downloadFile(csv, 'FailedColorCodes.csv', 'text/csv');
    }

    setIsZipping(false);
  };

  return (
    <section className="space-y-4">
      {/* Sticky Toolbar */}
      <div className="sticky top-[68px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-300/90 bg-white/95 p-4 shadow-md shadow-slate-200/60 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 text-white shadow-sm shadow-indigo-500/25">
            <Palette className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Color Code Swatch Downloader ({validRows.length} ready)
            </h2>
            <p className="text-xs text-slate-600">
              Downloads exact URLs as-is (any brand) → saved as lowercase{' '}
              <code className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-slate-800">
                color_code/&lt;name&gt;.png
              </code>
              . Paste multiple rows from Sheets/Excel directly into any cell.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={isZipping}
            onClick={() => setRows((p) => [...p, createEmptyColorCodeRow()])}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-slate-800 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" /> Add Row
          </button>

          <button
            disabled={isZipping}
            onClick={() => {
              setRows([createEmptyColorCodeRow()]);
              setStatusMap({});
              setNotice(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-100 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>

          <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs shadow-xs">
            <Zap className="h-3.5 w-3.5 text-amber-500" />
            <span className="font-medium text-slate-600">Speed:</span>
            <select
              disabled={isZipping}
              value={speed}
              onChange={(e) => setSpeed(e.target.value as SpeedPreset)}
              className="bg-transparent font-semibold text-slate-900 outline-none"
            >
              {(Object.keys(SPEED_CONFIG) as SpeedPreset[]).map((key) => (
                <option key={key} value={key}>
                  {SPEED_CONFIG[key].label}
                </option>
              ))}
            </select>
          </div>

          {isZipping ? (
            <button
              onClick={() => {
                stopRequestedRef.current = true;
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-700"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop Download
            </button>
          ) : (
            <button
              disabled={validRows.length === 0}
              onClick={handleDownloadZip}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Download color_code.zip
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-lg shadow-slate-200/70">
        {notice && (
          <div className="flex items-center gap-2.5 border-b border-amber-300 bg-amber-50 px-5 py-3 text-xs font-semibold text-amber-950">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>{notice}</span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-900 font-bold uppercase tracking-wider text-slate-100">
              <tr>
                <th className="w-12 border-b-2 border-r border-slate-600 px-3 py-3 text-center">
                  #
                </th>
                <th className="min-w-[180px] border-b-2 border-r border-slate-600 px-3 py-3">
                  Color Name / Code
                </th>
                <th className="min-w-[420px] border-b-2 border-r border-slate-600 px-3 py-3">
                  Image URL (Exact — Any Brand)
                </th>
                <th className="min-w-[190px] border-b-2 border-r border-slate-600 px-3 py-3">
                  Output Path
                </th>
                <th className="min-w-[180px] border-b-2 border-r border-slate-600 px-3 py-3">
                  Status
                </th>
                <th className="w-36 border-b-2 border-slate-600 px-3 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {rows.map((row, idx) => {
                const fileName = formatColorFileName(row.colorName);
                const exactUrl = row.imageUrl.trim();
                const status = statusMap[row.id] || 'Ready';

                return (
                  <tr
                    key={row.id}
                    className={
                      idx % 2 === 1
                        ? 'bg-slate-100/65 hover:bg-indigo-50/40'
                        : 'bg-white hover:bg-indigo-50/40'
                    }
                  >
                    <td className="border-r border-slate-300 px-3 py-2 text-center font-mono font-semibold text-slate-500">
                      {idx + 1}
                    </td>

                    <td className="border-r border-slate-300 px-2 py-1.5">
                      <input
                        value={row.colorName}
                        onPaste={(e) => handleCellPaste(e, idx, 'colorName')}
                        onChange={(e) => updateRow(row.id, { colorName: e.target.value })}
                        placeholder="e.g. PX9 or pw7"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </td>

                    <td className="border-r border-slate-300 px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <input
                          value={row.imageUrl}
                          onPaste={(e) => handleCellPaste(e, idx, 'imageUrl')}
                          onChange={(e) => updateRow(row.id, { imageUrl: e.target.value })}
                          placeholder="https://www.ramtrucks.com/mediaserver/iris?..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-slate-800 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                        />
                        {exactUrl && (
                          <a
                            href={exactUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open exact URL in new tab"
                            className="shrink-0 rounded-md p-1.5 text-indigo-600 hover:bg-indigo-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        )}
                      </div>
                    </td>

                    <td className="border-r border-slate-300 px-3 py-2 font-mono text-slate-700">
                      {fileName ? (
                        <span>
                          <span className="text-slate-500">color_code/</span>
                          <strong className="text-slate-900">{fileName}</strong>
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>

                    <td className="border-r border-slate-300 px-3 py-2">
                      <span
                        title={status}
                        className={`inline-flex max-w-[200px] items-center gap-1 truncate rounded-full border px-2.5 py-0.5 font-semibold ${
                          status.startsWith('Downloaded')
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : status.startsWith('Not Found')
                            ? 'border-amber-300 bg-amber-50 text-amber-800'
                            : status.startsWith('FAILED')
                            ? 'border-rose-300 bg-rose-50 text-rose-800'
                            : status === 'Downloading...' || status === 'Queued...'
                            ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                            : 'border-slate-300 bg-slate-100 text-slate-700'
                        }`}
                      >
                        {status.startsWith('Downloaded') && (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        )}
                        {(status.startsWith('FAILED') || status.startsWith('Not Found')) && (
                          <XCircle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        {status === 'Downloading...' && (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                        )}
                        {(status === 'Ready' || status === 'Queued...') && (
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span className="truncate">{status}</span>
                      </span>
                    </td>

                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          disabled={isZipping || !fileName || !exactUrl}
                          onClick={() => handleDownloadSingle(row)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </button>
                        <button
                          disabled={isZipping}
                          onClick={() => removeRow(row.id)}
                          title="Remove row"
                          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}