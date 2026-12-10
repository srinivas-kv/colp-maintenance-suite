'use client';

import { useState } from 'react';
import JSZip from 'jszip';
import { CheckCircle2, Clock, Download, Loader2, XCircle } from 'lucide-react';
import { ColpRow } from '@/types/colp';
import {
  buildAutoCdnPath,
  downloadFile,
  getFileNameFromCdn,
  getFolderFromCdn,
} from '@/lib/colp-engine';

export function ImageExtractor({ rows }: { rows: ColpRow[] }) {
  const [imgStatus, setImgStatus] = useState<Record<string, string>>({});
  const [isZipping, setIsZipping] = useState(false);

  const imageRows = rows.filter(
    (r) =>
      r.color_code.trim() !== '' ||
      r.t1ImageUrl.trim() !== '' ||
      (r.customCdnPath?.trim() ?? '') !== ''
  );

  const fetchProcessedImage = async (t1Url: string): Promise<Blob> => {
    const res = await fetch('/api/proxy-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: t1Url }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(err.error || 'Download failed');
    }
    return res.blob();
  };

  const handleDownloadSingle = async (row: ColpRow) => {
    if (!row.t1ImageUrl.trim()) {
      setImgStatus((s) => ({ ...s, [row.id]: 'FAILED: Missing T1ImageUrl' }));
      return;
    }

    const cdn = buildAutoCdnPath(row);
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
      if (!row.t1ImageUrl.trim()) continue;
      serial++;
      const cdn = buildAutoCdnPath(row);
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

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Image Extractor Queue</h2>
          <p className="text-xs text-slate-500">
            Rewrites <code className="rounded bg-slate-100 px-1">&amp;&amp;pov=</code> to{' '}
            <code className="rounded bg-slate-100 px-1">fronthero</code>, builds folders after{' '}
            <code className="rounded bg-slate-100 px-1">color_trim/</code>, and saves as{' '}
            <code className="rounded bg-slate-100 px-1">.png</code>
          </p>
        </div>

        <button
          disabled={isZipping || imageRows.length === 0}
          onClick={handleDownloadImagesZip}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
        >
          {isZipping ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
          {isZipping ? 'Downloading & Zipping...' : 'Download color_trim.zip'}
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-4 py-3">Folder Path (after color_trim/)</th>
              <th className="px-4 py-3">File Name</th>
              <th className="px-4 py-3">T1ImageUrl</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {imageRows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  No image rows yet. Enter a Color Code, T1ImageUrl, or CDN Path in the Bulk Grid tab.
                </td>
              </tr>
            ) : (
              imageRows.map((r) => {
                const cdn = buildAutoCdnPath(r);
                const folder = getFolderFromCdn(cdn);
                const fileName = getFileNameFromCdn(cdn, r.color_code);
                const status = imgStatus[r.id] || 'Ready';
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono text-slate-700">{folder || '—'}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">{fileName}</td>
                    <td className="max-w-xs truncate px-4 py-3 text-slate-500">{r.t1ImageUrl || '—'}</td>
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
                        {status === 'Downloading...' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {status === 'Ready' && <Clock className="h-3.5 w-3.5" />}
                        {status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        disabled={isZipping || !r.t1ImageUrl.trim()}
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