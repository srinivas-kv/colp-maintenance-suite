'use client';

import { useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  ImageDown,
  Loader2,
  Square,
  XCircle,
  Zap,
} from 'lucide-react';
import { ColpRow } from '@/types/colp';
import {
  downloadFile,
  getFileNameFromCdn,
  getFolderFromCdn,
  rewriteT1Url,
} from '@/lib/colp-engine';

type NullableString = string | null;

interface ImageExtractorProps {
  rows: ColpRow[];
  enableImageExtraction: boolean;
  setEnableImageExtraction: React.Dispatch<React.SetStateAction<boolean>>;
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

export function ImageExtractor({
  rows,
  enableImageExtraction,
  setEnableImageExtraction,
}: ImageExtractorProps) {
  const [imgStatus, setImgStatus] = useState<Record<string, string>>({});
  const [isZipping, setIsZipping] = useState(false);
  const [speed, setSpeed] = useState<SpeedPreset>('fast');
  const [notice, setNotice] = useState<NullableString>(null);
  const stopRequestedRef = useRef(false);

  const imageRows = rows.filter((r) => {
    const hasBoth = (r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== '';
    if (!hasBoth) return false;
    return Boolean(r.imageOnly) || enableImageExtraction;
  });

  const uniqueUrlCount = new Set(imageRows.map((r) => rewriteT1Url(r.t1ImageUrl))).size;

  const fetchFromServer = async (
    rewrittenUrl: string,
    rawUrl: string
  ): Promise<{ blob: Blob; strategy: string }> => {
    const res = await fetch('/api/proxy-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: rewrittenUrl, rawUrl }),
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

  const handleDownloadSingle = async (row: ColpRow) => {
    const cdn = row.customCdnPath?.trim() || '';
    if (!cdn || !row.t1ImageUrl.trim()) {
      setImgStatus((s) => ({ ...s, [row.id]: 'FAILED: Missing CDN Path or T1 Image URL' }));
      return;
    }

    setNotice(null);
    const folder = getFolderFromCdn(cdn);
    const fileName = getFileNameFromCdn(cdn, row.color_code);
    const rewrittenUrl = rewriteT1Url(row.t1ImageUrl);

    setImgStatus((s) => ({ ...s, [row.id]: 'Downloading...' }));
    try {
      const { blob, strategy } = await fetchFromServer(rewrittenUrl, row.t1ImageUrl);

      if (folder) {
        const zip = new JSZip();
        const zipPath = `color_trim/${folder}/${fileName}`;
        zip.file(zipPath, blob);
        const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
        const baseName = fileName.replace(/\.[^.]+$/, '') || 'image';
        downloadFile(zipBlob, `${baseName}.zip`, 'application/zip');
      } else {
        downloadFile(blob, fileName, 'image/png');
      }

      setImgStatus((s) => ({ ...s, [row.id]: `Downloaded (${strategy})` }));
    } catch (err) {
      const info = err as FetchErrorInfo;
      setImgStatus((s) => ({ ...s, [row.id]: `FAILED: ${info.message}` }));
    }
  };

  const handleDownloadImagesZip = async () => {
    setIsZipping(true);
    setNotice(null);
    stopRequestedRef.current = false;

    const { concurrency, delayMs } = SPEED_CONFIG[speed];
    const zip = new JSZip();

    interface RowItem {
      row: ColpRow;
      serial: number;
      folder: string;
      fileName: string;
      zipPath: string;
    }
    interface UrlTask {
      rewrittenUrl: string;
      rawUrl: string;
      items: RowItem[];
    }

    const groupMap = new Map<string, UrlTask>();
    const initialStatuses: Record<string, string> = {};

    imageRows.forEach((row, idx) => {
      const cdn = row.customCdnPath?.trim() || '';
      const folder = getFolderFromCdn(cdn);
      const fileName = getFileNameFromCdn(cdn, row.color_code);
      const rewrittenUrl = rewriteT1Url(row.t1ImageUrl);
      const zipPath = folder ? `color_trim/${folder}/${fileName}` : `color_trim/${fileName}`;

      initialStatuses[row.id] = 'Queued...';

      const existing = groupMap.get(rewrittenUrl);
      const item: RowItem = { row, serial: idx + 1, folder, fileName, zipPath };
      if (existing) {
        existing.items.push(item);
      } else {
        groupMap.set(rewrittenUrl, {
          rewrittenUrl,
          rawUrl: row.t1ImageUrl,
          items: [item],
        });
      }
    });

    setImgStatus((prev) => ({ ...prev, ...initialStatuses }));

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
          setImgStatus((prev) => {
            const patch: Record<string, string> = {};
            task.items.forEach((it) => (patch[it.row.id] = 'Stopped'));
            return { ...prev, ...patch };
          });
          continue;
        }

        setImgStatus((prev) => {
          const patch: Record<string, string> = {};
          task.items.forEach((it) => (patch[it.row.id] = 'Downloading...'));
          return { ...prev, ...patch };
        });

        try {
          const { blob, strategy } = await fetchFromServer(task.rewrittenUrl, task.rawUrl);
          task.items.forEach((it) => {
            zip.file(it.zipPath, blob);
            downloadedCount++;
          });

          setImgStatus((prev) => {
            const patch: Record<string, string> = {};
            task.items.forEach((it, i) => {
              patch[it.row.id] = i === 0 ? `Downloaded (${strategy})` : 'Downloaded (Cached)';
            });
            return { ...prev, ...patch };
          });
        } catch (err) {
          const info = err as FetchErrorInfo;
          const isNotFound = info.code === 'NOT_FOUND';
          const statusLabel = isNotFound
            ? `Not on T1: ${info.message}`
            : `FAILED: ${info.message}`;

          setImgStatus((prev) => {
            const patch: Record<string, string> = {};
            task.items.forEach((it) => (patch[it.row.id] = statusLabel));
            return { ...prev, ...patch };
          });

          task.items.forEach((it) => {
            failedRows.push({
              serial: it.serial,
              line: `${it.serial},"${it.folder}",${it.fileName},"${info.message}","${task.rewrittenUrl}"`,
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
      downloadFile(zipBlob, 'color_trim.zip', 'application/zip');
    }

    if (failedRows.length > 0) {
      failedRows.sort((a, b) => a.serial - b.serial);
      const csv = [
        'SerialNumber,Folder,ImageName,Reason,RewrittenUrl',
        ...failedRows.map((f) => f.line),
      ].join('\n');
      downloadFile(csv, 'FailedDownloads.csv', 'text/csv');
    }

    setIsZipping(false);
  };

  const handleStopZip = () => {
    stopRequestedRef.current = true;
  };

  const handleExportPowerShellCsv = () => {
    const csvLines = ['CDNPath,ImageName,T1ImageUrl'];
    for (const row of imageRows) {
      const cdn = (row.customCdnPath?.trim() || '').replace(/"/g, '""');
      const fileName = getFileNameFromCdn(cdn, row.color_code).replace(/\.png$/i, '');
      const t1 = row.t1ImageUrl.trim().replace(/"/g, '""');
      csvLines.push(`"${cdn}","${fileName}","${t1}"`);
    }
    downloadFile(csvLines.join('\n'), 'Enter COLP Image Details.csv', 'text/csv');
  };

  if (!enableImageExtraction && imageRows.length === 0) {
    return (
      <section className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-12 text-center shadow-md shadow-slate-200/60">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200">
          <ImageDown className="h-6 w-6" />
        </div>
        <h2 className="text-base font-bold text-slate-900">
          Is Image Extraction Required for These Queries?
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-600">
          Enable image extraction to unlock the <strong>CDN Path</strong> and{' '}
          <strong>T1 Image URL</strong> columns in the Bulk Grid. Rows where either column is left
          empty will be skipped automatically.
        </p>
        <button
          onClick={() => setEnableImageExtraction(true)}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-5 py-2.5 text-xs font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700"
        >
          <ImageDown className="h-4 w-4" />
          Yes, Enable Image Extraction
        </button>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-lg shadow-slate-200/70">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-300 bg-slate-50/80 px-5 py-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Image Extractor Queue ({imageRows.length} rows · {uniqueUrlCount} unique URLs)
          </h2>
          <p className="text-xs text-slate-600">
            Parallel Keep-Alive server downloads with instant ZIP packaging and URL deduplication.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs shadow-xs">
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

          <button
            disabled={imageRows.length === 0 || isZipping}
            onClick={handleExportPowerShellCsv}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 shadow-xs transition hover:border-emerald-400 hover:bg-emerald-50/60 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Export CSV
          </button>

          {isZipping ? (
            <button
              onClick={handleStopZip}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-700"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Stop Download
            </button>
          ) : (
            <button
              disabled={imageRows.length === 0}
              onClick={handleDownloadImagesZip}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Download color_trim.zip
            </button>
          )}
        </div>
      </div>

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
              <th className="border-b-2 border-r border-slate-600 px-4 py-3">
                Folder Path (after color_trim/)
              </th>
              <th className="border-b-2 border-r border-slate-600 px-4 py-3">File Name</th>
              <th className="border-b-2 border-r border-slate-600 px-4 py-3">
                Rewritten Image URL
              </th>
              <th className="border-b-2 border-r border-slate-600 px-4 py-3">Status</th>
              <th className="border-b-2 border-slate-600 px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-300">
            {imageRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                  No valid image rows yet. Fill both <strong>CDN Path</strong> and{' '}
                  <strong>T1 Image URL</strong> in the Bulk Grid tab for the rows you want to
                  extract.
                </td>
              </tr>
            ) : (
              imageRows.map((r, idx) => {
                const cdn = r.customCdnPath?.trim() || '';
                const folder = getFolderFromCdn(cdn);
                const fileName = getFileNameFromCdn(cdn, r.color_code);
                const rewrittenUrl = rewriteT1Url(r.t1ImageUrl);
                const status = imgStatus[r.id] || 'Ready';
                return (
                  <tr
                    key={r.id}
                    className={
                      idx % 2 === 1
                        ? 'bg-slate-100/65 hover:bg-indigo-50/40'
                        : 'bg-white hover:bg-indigo-50/40'
                    }
                  >
                    <td className="border-r border-slate-300 px-4 py-3 font-mono text-slate-800">
                      {folder || '—'}
                    </td>
                    <td className="border-r border-slate-300 px-4 py-3 font-mono font-bold text-slate-900">
                      {fileName}
                    </td>
                    <td className="max-w-xs border-r border-slate-300 px-4 py-3 text-slate-600">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate">{rewrittenUrl}</span>
                        <a
                          href={rewrittenUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open rewritten image URL in new tab"
                          className="shrink-0 text-indigo-600 hover:text-indigo-800"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </td>
                    <td className="border-r border-slate-300 px-4 py-3">
                      <span
                        title={status}
                        className={`inline-flex max-w-xs items-center gap-1 truncate rounded-full border px-2.5 py-0.5 font-semibold ${
                          status.startsWith('Downloaded')
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : status.startsWith('Not on T1')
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
                        {(status.startsWith('FAILED') || status.startsWith('Not on T1')) && (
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
                    <td className="px-4 py-3 text-right">
                      <button
                        disabled={isZipping}
                        onClick={() => handleDownloadSingle(r)}
                        title={
                          folder
                            ? `Download ZIP with folder path: color_trim/${folder}/${fileName}`
                            : `Download ${fileName}`
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 transition hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}