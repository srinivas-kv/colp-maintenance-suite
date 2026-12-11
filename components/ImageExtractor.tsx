'use client';

import { useState } from 'react';
import JSZip from 'jszip';
import {
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  ImageDown,
  Loader2,
  XCircle,
} from 'lucide-react';
import { ColpRow } from '@/types/colp';
import { downloadFile, getFileNameFromCdn, getFolderFromCdn } from '@/lib/colp-engine';

interface ImageExtractorProps {
  rows: ColpRow[];
  enableImageExtraction: boolean;
  setEnableImageExtraction: React.Dispatch<React.SetStateAction<boolean>>;
}

export function ImageExtractor({
  rows,
  enableImageExtraction,
  setEnableImageExtraction,
}: ImageExtractorProps) {
  const [imgStatus, setImgStatus] = useState<Record<string, string>>({});
  const [isZipping, setIsZipping] = useState(false);

  // Strictly include ONLY rows where BOTH CDN Path and T1 Image URL are filled
  const imageRows = enableImageExtraction
    ? rows.filter((r) => (r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== '')
    : [];

  const fetchProcessedImage = async (t1Url: string): Promise<Blob> => {
    const res = await fetch('/api/proxy-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: t1Url }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => null);
      const message = err?.error || `HTTP ${res.status} ${res.statusText}`.trim();
      throw new Error(message);
    }
    return res.blob();
  };

  const handleDownloadSingle = async (row: ColpRow) => {
    const cdn = row.customCdnPath?.trim() || '';
    if (!cdn || !row.t1ImageUrl.trim()) {
      setImgStatus((s) => ({ ...s, [row.id]: 'FAILED: Missing CDN Path or T1 Image URL' }));
      return;
    }

    const fileName = getFileNameFromCdn(cdn, row.color_code);

    setImgStatus((s) => ({ ...s, [row.id]: 'Downloading...' }));
    try {
      const blob = await fetchProcessedImage(row.t1ImageUrl);
      downloadFile(blob, fileName, 'image/png');
      setImgStatus((s) => ({ ...s, [row.id]: 'Downloaded' }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Unknown error';
      setImgStatus((s) => ({ ...s, [row.id]: `FAILED: ${reason}` }));
    }
  };

  const handleDownloadImagesZip = async () => {
    setIsZipping(true);
    const zip = new JSZip();
    const failed: string[] = ['SerialNumber,Folder,ImageName,Reason'];
    let serial = 0;

    for (const row of imageRows) {
      const cdn = row.customCdnPath?.trim() || '';
      if (!cdn || !row.t1ImageUrl.trim()) continue;

      serial++;
      const folder = getFolderFromCdn(cdn);
      const fileName = getFileNameFromCdn(cdn, row.color_code);

      setImgStatus((s) => ({ ...s, [row.id]: 'Downloading...' }));
      try {
        const blob = await fetchProcessedImage(row.t1ImageUrl);
        const zipPath = folder ? `color_trim/${folder}/${fileName}` : `color_trim/${fileName}`;
        zip.file(zipPath, blob);
        setImgStatus((s) => ({ ...s, [row.id]: 'Downloaded' }));
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Unknown error';
        setImgStatus((s) => ({ ...s, [row.id]: `FAILED: ${reason}` }));
        failed.push(`${serial},"${folder}",${fileName},"${reason}"`);
      }
    }

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    downloadFile(zipBlob, 'color_trim.zip', 'application/zip');

    if (failed.length > 1) {
      downloadFile(failed.join('\n'), 'FailedDownloads.csv', 'text/csv');
    }
    setIsZipping(false);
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
          <h2 className="text-sm font-bold text-slate-900">Image Extractor Queue</h2>
          <p className="text-xs text-slate-500">
            Only rows with both <strong>CDN Path</strong> and <strong>T1 Image URL</strong> filled
            are queued. Empty rows are skipped.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            disabled={imageRows.length === 0}
            onClick={handleExportPowerShellCsv}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 disabled:opacity-50"
            title="Download Enter COLP Image Details.csv for your local PowerShell script"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            Export CSV for PowerShell
          </button>

          <button
            disabled={isZipping || imageRows.length === 0}
            onClick={handleDownloadImagesZip}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
          >
            {isZipping ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {isZipping ? 'Downloading & Zipping...' : 'Download color_trim.zip'}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Folder Path (after color_trim/)</th>
              <th className="px-4 py-3">File Name</th>
              <th className="px-4 py-3">T1 Image URL</th>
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
                const status = imgStatus[r.id] || 'Ready';
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-slate-700">{folder || '—'}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">{fileName}</td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-500">{r.t1ImageUrl}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
                          status === 'Downloaded'
                            ? 'bg-emerald-50 text-emerald-700'
                            : status.startsWith('FAILED')
                            ? 'bg-rose-50 text-rose-700'
                            : status === 'Downloading...'
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {status === 'Downloaded' && <CheckCircle2 className="h-3.5 w-3.5" />}
                        {status.startsWith('FAILED') && <XCircle className="h-3.5 w-3.5" />}
                        {status === 'Downloading...' && (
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