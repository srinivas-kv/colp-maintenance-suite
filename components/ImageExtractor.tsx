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
} from 'lucide-react';
import { ColpRow } from '@/types/colp';
import {
  downloadFile,
  getFileNameFromCdn,
  getFolderFromCdn,
  rewriteT1Url,
} from '@/lib/colp-engine';

interface ImageExtractorProps {
  rows: ColpRow[];
  enableImageExtraction: boolean;
  setEnableImageExtraction: React.Dispatch<React.SetStateAction<boolean>>;
}

interface FetchErrorInfo extends Error {
  code?: 'NOT_FOUND' | 'BLOCKED' | 'ERROR';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function ImageExtractor({
  rows,
  enableImageExtraction,
  setEnableImageExtraction,
}: ImageExtractorProps) {
  const [imgStatus, setImgStatus] = useState<Record<string, string>>({});
  const [isZipping, setIsZipping] = useState(false);
  const [delayMs, setDelayMs] = useState<number>(2000);
  const [notice, setNotice] = useState<string | null>(null);
  const stopRequestedRef = useRef(false);

  // Strictly include ONLY rows where BOTH CDN Path and T1 Image URL are filled
  const imageRows = enableImageExtraction
    ? rows.filter((r) => (r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== '')
    : [];

  const uniqueUrlCount = new Set(imageRows.map((r) => rewriteT1Url(r.t1ImageUrl))).size;

  const fetchViaServer = async (rewrittenUrl: string): Promise<Blob> => {
    const res = await fetch('/api/proxy-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: rewrittenUrl }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => null);
      const errorObj = new Error(
        err?.error || `HTTP ${res.status} ${res.statusText}`.trim()
      ) as FetchErrorInfo;
      errorObj.code = err?.code || (res.status === 404 ? 'NOT_FOUND' : 'ERROR');
      throw errorObj;
    }
    return res.blob();
  };

  const handleDownloadSingle = async (row: ColpRow) => {
    const cdn = row.customCdnPath?.trim() || '';
    if (!cdn || !row.t1ImageUrl.trim()) {
      setImgStatus((s) => ({ ...s, [row.id]: 'FAILED: Missing CDN Path or T1 Image URL' }));
      return;
    }

    setNotice(null);
    const fileName = getFileNameFromCdn(cdn, row.color_code);
    const rewrittenUrl = rewriteT1Url(row.t1ImageUrl);

    setImgStatus((s) => ({ ...s, [row.id]: 'Downloading...' }));
    try {
      const blob = await fetchViaServer(rewrittenUrl);
      downloadFile(blob, fileName, 'image/png');
      setImgStatus((s) => ({ ...s, [row.id]: 'Downloaded' }));
    } catch (err) {
      const info = err as FetchErrorInfo;
      const label =
        info.code === 'NOT_FOUND' ? 'Not on T1 (404)' : `FAILED: ${info.message || 'Error'}`;
      setImgStatus((s) => ({ ...s, [row.id]: label }));
    }
  };

  const handleDownloadImagesZip = async () => {
    setIsZipping(true);
    setNotice(null);
    stopRequestedRef.current = false;

    const zip = new JSZip();
    const urlCache = new Map<string, Blob>();
    const missingUrlCache = new Set<string>();
    const failed: string[] = ['SerialNumber,Folder,ImageName,Reason,RewrittenUrl'];
    let serial = 0;
    let consecutiveBlocks = 0;
    let fetchedNetworkCount = 0;
    let downloadedCount = 0;

    for (const row of imageRows) {
      if (stopRequestedRef.current) {
        setImgStatus((s) => ({ ...s, [row.id]: 'Stopped' }));
        continue;
      }

      const cdn = row.customCdnPath?.trim() || '';
      if (!cdn || !row.t1ImageUrl.trim()) continue;

      serial++;
      const folder = getFolderFromCdn(cdn);
      const fileName = getFileNameFromCdn(cdn, row.color_code);
      const rewrittenUrl = rewriteT1Url(row.t1ImageUrl);
      const zipPath = folder ? `color_trim/${folder}/${fileName}` : `color_trim/${fileName}`;

      // 1. Reuse already-downloaded image if multiple trims share the same URL
      const cachedBlob = urlCache.get(rewrittenUrl);
      if (cachedBlob) {
        zip.file(zipPath, cachedBlob);
        downloadedCount++;
        setImgStatus((s) => ({ ...s, [row.id]: 'Downloaded (Cached)' }));
        continue;
      }

      // 2. Skip immediately if this exact URL already returned 404 earlier in the batch
      if (missingUrlCache.has(rewrittenUrl)) {
        setImgStatus((s) => ({ ...s, [row.id]: 'Not on T1 (404)' }));
        failed.push(`${serial},"${folder}",${fileName},"HTTP 404 (Not published on T1)","${rewrittenUrl}"`);
        continue;
      }

      // 3. Human-like jittered pacing between unique network requests
      if (fetchedNetworkCount > 0 && delayMs > 0) {
        const jitteredMs = Math.round(delayMs * (0.85 + Math.random() * 0.4));
        setImgStatus((s) => ({
          ...s,
          [row.id]: `Waiting ${(jitteredMs / 1000).toFixed(1)}s...`,
        }));
        await sleep(jitteredMs);
        if (stopRequestedRef.current) {
          setImgStatus((s) => ({ ...s, [row.id]: 'Stopped' }));
          continue;
        }
      }

      setImgStatus((s) => ({ ...s, [row.id]: 'Downloading...' }));
      fetchedNetworkCount++;

      try {
        const blob = await fetchViaServer(rewrittenUrl);
        urlCache.set(rewrittenUrl, blob);
        zip.file(zipPath, blob);
        downloadedCount++;
        consecutiveBlocks = 0;
        setImgStatus((s) => ({ ...s, [row.id]: 'Downloaded' }));
      } catch (err) {
        const info = err as FetchErrorInfo;

        if (info.code === 'NOT_FOUND') {
          // 404 means this image isn't published on T1 yet — log it and KEEP GOING
          missingUrlCache.add(rewrittenUrl);
          consecutiveBlocks = 0;
          setImgStatus((s) => ({ ...s, [row.id]: 'Not on T1 (404)' }));
          failed.push(
            `${serial},"${folder}",${fileName},"HTTP 404 (Not published on T1)","${rewrittenUrl}"`
          );
          continue;
        }

        // Rate limit or IP block detected
        consecutiveBlocks++;
        setImgStatus((s) => ({ ...s, [row.id]: `FAILED: ${info.message}` }));
        failed.push(`${serial},"${folder}",${fileName},"${info.message}","${rewrittenUrl}"`);

        if (consecutiveBlocks === 1) {
          setNotice('Rate limit detected—cooling down for 8 seconds before continuing...');
          await sleep(8000);
          setNotice(null);
        } else {
          stopRequestedRef.current = true;
          setNotice(
            `Stopped automatically after "${info.message}" to protect the server IP from being locked out.`
          );
        }
      }
    }

    if (downloadedCount > 0) {
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      downloadFile(zipBlob, 'color_trim.zip', 'application/zip');
    }

    if (failed.length > 1) {
      downloadFile(failed.join('\n'), 'FailedDownloads.csv', 'text/csv');
    }

    if (downloadedCount === 0 && missingUrlCache.size > 0 && !stopRequestedRef.current) {
      setNotice(
        'All requested URLs returned HTTP 404 on T1—those 2027 vehicle/color renders are not published on the T1 image server yet.'
      );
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

  if (!enableImageExtraction) {
    return (
      <section className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center shadow-sm">
        <ImageDown className="mx-auto mb-3 h-10 w-10 text-blue-500" />
        <h2 className="text-base font-bold text-slate-900">
          Is Image Extraction Required for These Queries?
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-500">
          Enable image extraction to unlock the <strong>CDN Path</strong> and{' '}
          <strong>T1 Image URL</strong> columns in the Bulk Grid. Rows where either column is left
          empty will be skipped automatically.
        </p>
        <button
          onClick={() => setEnableImageExtraction(true)}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
        >
          <ImageDown className="h-4 w-4" />
          Yes, Enable Image Extraction
        </button>
      </section>
    );
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Image Extractor Queue ({imageRows.length} rows · {uniqueUrlCount} unique URLs)
          </h2>
          <p className="text-xs text-slate-500">
            Duplicate URLs are fetched once on the server; missing 404 renders are skipped without
            stopping valid rows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            <span className="font-medium text-slate-600">Delay:</span>
            <select
              disabled={isZipping}
              value={delayMs}
              onChange={(e) => setDelayMs(Number(e.target.value))}
              className="bg-transparent font-semibold text-slate-800 outline-none"
            >
              <option value={1000}>1.0s</option>
              <option value={2000}>2.0s (Safe)</option>
              <option value={3500}>3.5s</option>
              <option value={5000}>5.0s</option>
            </select>
          </div>

          <button
            disabled={imageRows.length === 0 || isZipping}
            onClick={handleExportPowerShellCsv}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:opacity-50"
            title="Download Enter COLP Image Details.csv"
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
              className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              Download color_trim.zip
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2.5 border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs font-medium text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{notice}</span>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Folder Path (after color_trim/)</th>
              <th className="px-4 py-3">File Name</th>
              <th className="px-4 py-3">Rewritten Image URL</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {imageRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  No valid image rows yet. Fill both <strong>CDN Path</strong> and{' '}
                  <strong>T1 Image URL</strong> in the Bulk Grid tab for the rows you want to
                  extract.
                </td>
              </tr>
            ) : (
              imageRows.map((r) => {
                const cdn = r.customCdnPath?.trim() || '';
                const folder = getFolderFromCdn(cdn);
                const fileName = getFileNameFromCdn(cdn, r.color_code);
                const rewrittenUrl = rewriteT1Url(r.t1ImageUrl);
                const status = imgStatus[r.id] || 'Ready';
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-slate-700">{folder || '—'}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">{fileName}</td>
                    <td className="max-w-xs px-4 py-3 text-slate-500">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate">{rewrittenUrl}</span>
                        <a
                          href={rewrittenUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open rewritten image URL in new tab to verify"
                          className="shrink-0 text-blue-600 hover:text-blue-800"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                          status.startsWith('Downloaded')
                            ? 'bg-emerald-50 text-emerald-700'
                            : status.startsWith('Not on T1')
                            ? 'bg-amber-50 text-amber-700'
                            : status.startsWith('FAILED')
                            ? 'bg-rose-50 text-rose-700'
                            : status === 'Downloading...' || status.startsWith('Waiting')
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {status.startsWith('Downloaded') && <CheckCircle2 className="h-3.5 w-3.5" />}
                        {(status.startsWith('FAILED') || status.startsWith('Not on T1')) && (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {(status === 'Downloading...' || status.startsWith('Waiting')) && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        {status === 'Ready' && <Clock className="h-3.5 w-3.5" />}
                        {status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        disabled={isZipping}
                        onClick={() => handleDownloadSingle(r)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-40"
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