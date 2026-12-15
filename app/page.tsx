'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ClipboardCheck,
  FileSpreadsheet,
  ImageDown,
  Palette,
  Share2,
  Terminal,
} from 'lucide-react';
import {
  ActiveTab,
  AssistantChatMessage,
  ColorCodeRow,
  ColpRow,
  HistoryBatch,
} from '@/types/colp';
import {
  buildOrderedSql,
  createEmptyRow,
  getNextRowId,
  syncRowIdCounter,
} from '@/lib/colp-engine';
import { SharePayload, exportStyledExcelXlsx } from '@/lib/share-utils';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { BulkGrid } from '@/components/BulkGrid';
import { StructurePreview } from '@/components/StructurePreview';
import { SqlViewer } from '@/components/SqlViewer';
import { ImageExtractor } from '@/components/ImageExtractor';
import {
  ColorCodeDownloader,
  createEmptyColorCodeRow,
  formatColorFileName,
} from '@/components/ColorCodeDownloader';
import { ColpAssistant } from '@/components/ColpAssistant';
import { HistoryViewer } from '@/components/HistoryViewer';
import { BatchMetadataModal } from '@/components/BatchMetadataModal';
import { ShareBatchModal } from '@/components/ShareBatchModal';

const STORAGE_KEY = 'colp_maintenance_rows_v1';
const COLOR_CODE_STORAGE_KEY = 'colp_color_code_rows_v1';
const HISTORY_STORAGE_KEY = 'colp_maintenance_history_v1';
const IMAGE_TOGGLE_KEY = 'colp_image_extraction_enabled_v1';
const MAX_HISTORY_BATCHES = 100;

function hasAnyRowData(rows: ColpRow[]): boolean {
  return rows.some((r) => {
    const hasUpdateSet = Object.values(r.updateSet || {}).some((v) => v.trim() !== '');
    return (
      hasUpdateSet ||
      Boolean(r.imageOnly) ||
      r.action !== '' ||
      r.table !== '' ||
      r.make.trim() !== '' ||
      r.model.trim() !== '' ||
      r.year.trim() !== '' ||
      r.trim_desc.trim() !== '' ||
      r.drive_type.trim() !== '' ||
      r.cab_style.trim() !== '' ||
      r.color_code.trim() !== '' ||
      r.color_description.trim() !== '' ||
      r.t1ImageUrl.trim() !== '' ||
      (r.customCdnPath?.trim() ?? '') !== ''
    );
  });
}

function countValidImageRows(rows: ColpRow[], enabled: boolean): number {
  return rows.filter((r) => {
    const hasBoth = (r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== '';
    if (!hasBoth) return false;
    return Boolean(r.imageOnly) || enabled;
  }).length;
}

function getBatchFingerprint(rows: ColpRow[], sql: string): string {
  const normalizedRows = rows.map((row) => {
    const sortedUpdateSet: Record<string, string> = {};
    for (const k of Object.keys(row.updateSet || {}).sort()) {
      const val = (row.updateSet[k] ?? '').trim();
      if (val !== '') sortedUpdateSet[k] = val;
    }

    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(row)) {
      if (k === 'id' || k === 'updateSet') continue;
      fields[k] = typeof v === 'string' ? v.trim() : '';
    }

    return { ...fields, updateSet: sortedUpdateSet };
  });

  return JSON.stringify({
    sql: sql.trim(),
    rows: normalizedRows,
  });
}

function deduplicateHistory(batches: HistoryBatch[]): HistoryBatch[] {
  const seen = new Set<string>();
  const unique: HistoryBatch[] = [];

  for (const batch of batches) {
    const fp = getBatchFingerprint(batch.rows || [], batch.sql || '');
    if (seen.has(fp)) continue;
    seen.add(fp);
    unique.push(batch);
  }

  return unique.slice(0, MAX_HISTORY_BATCHES);
}

export default function ColpWorkspace() {
  const [tab, setTab] = useState<ActiveTab>('entry');
  const [rows, setRows] = useState<ColpRow[]>(() => [createEmptyRow()]);
  const [colorCodeRows, setColorCodeRows] = useState<ColorCodeRow[]>(() => [
    createEmptyColorCodeRow(),
  ]);
  const [assistantMessages, setAssistantMessages] = useState<AssistantChatMessage[]>([]);
  const [history, setHistory] = useState<HistoryBatch[]>([]);
  const [enableImageExtraction, setEnableImageExtraction] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [metadataModalMode, setMetadataModalMode] = useState<'reset' | 'save' | null>(null);
  const [shareState, setShareState] = useState<{
    payload: SharePayload;
    sourceLabel: 'Dashboard' | 'History';
  } | null>(null);

  useEffect(() => {
    try {
      const savedRows = localStorage.getItem(STORAGE_KEY);
      if (savedRows) {
        const parsed = JSON.parse(savedRows);
        if (Array.isArray(parsed) && parsed.length > 0) {
          syncRowIdCounter(parsed);
          setRows(parsed);
        }
      }

      const savedColorCodes = localStorage.getItem(COLOR_CODE_STORAGE_KEY);
      if (savedColorCodes) {
        const parsedCC = JSON.parse(savedColorCodes);
        if (Array.isArray(parsedCC) && parsedCC.length > 0) {
          setColorCodeRows(parsedCC);
        }
      }

      const savedHistory = localStorage.getItem(HISTORY_STORAGE_KEY);
      if (savedHistory) {
        const parsedHistory = JSON.parse(savedHistory);
        if (Array.isArray(parsedHistory)) {
          setHistory(deduplicateHistory(parsedHistory));
        }
      }

      const savedToggle = localStorage.getItem(IMAGE_TOGGLE_KEY);
      if (savedToggle === 'true') {
        setEnableImageExtraction(true);
      }
    } catch {
      // Ignore malformed storage
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
    } catch {
      // Ignore storage quota errors
    }
  }, [rows, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(COLOR_CODE_STORAGE_KEY, JSON.stringify(colorCodeRows));
    } catch {
      // Ignore storage quota errors
    }
  }, [colorCodeRows, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    let slice = history.slice(0, MAX_HISTORY_BATCHES);
    while (slice.length > 0) {
      try {
        localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(slice));
        break;
      } catch {
        slice = slice.slice(0, slice.length - 5);
      }
    }
    if (history.length === 0) {
      localStorage.removeItem(HISTORY_STORAGE_KEY);
    }
  }, [history, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(IMAGE_TOGGLE_KEY, String(enableImageExtraction));
    } catch {
      // Ignore storage quota errors
    }
  }, [enableImageExtraction, hydrated]);

  const archiveCurrentBatch = (
    reason: 'Reset All' | 'Manual Save',
    title: string,
    authorName: string,
    ticketLinks: string[]
  ): 'empty' | 'merged' | 'saved' => {
    if (!hasAnyRowData(rows)) return 'empty';

    const currentSql = buildOrderedSql(rows);
    const currentFingerprint = getBatchFingerprint(rows, currentSql);

    const existingIdx = history.findIndex(
      (b) => getBatchFingerprint(b.rows || [], b.sql || '') === currentFingerprint
    );

    if (existingIdx !== -1) {
      setHistory((prev) =>
        prev.map((b, idx) => {
          if (idx !== existingIdx) return b;
          const mergedLinks = Array.from(new Set([...(b.ticketLinks || []), ...ticketLinks]));
          return {
            ...b,
            title: title || b.title,
            authorName: authorName || b.authorName,
            ticketLinks: mergedLinks,
          };
        })
      );
      return 'merged';
    }

    const now = new Date();
    const formattedDateTime = now.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });

    const newBatch: HistoryBatch = {
      id: `batch-${now.getTime()}`,
      title,
      authorName,
      ticketLinks,
      savedAt: formattedDateTime,
      reason,
      rowCount: rows.length,
      imageCount: countValidImageRows(rows, true),
      sql: currentSql,
      rows: rows.map((r) => ({ ...r, updateSet: { ...r.updateSet } })),
    };

    setHistory((prev) => [newBatch, ...prev].slice(0, MAX_HISTORY_BATCHES));
    return 'saved';
  };

  const handleResetAll = () => {
    if (!hasAnyRowData(rows)) {
      localStorage.removeItem(STORAGE_KEY);
      setRows([createEmptyRow()]);
      setEnableImageExtraction(false);
      setTab('entry');
      return;
    }
    setMetadataModalMode('reset');
  };

  const handleSaveCurrentBatch = () => {
    if (!hasAnyRowData(rows)) {
      window.alert('The grid is empty—enter some data first before saving a batch.');
      return;
    }
    setMetadataModalMode('save');
  };

  const handleConfirmMetadataModal = ({
    title,
    authorName,
    ticketLinks,
  }: {
    title: string;
    authorName: string;
    ticketLinks: string[];
  }) => {
    if (metadataModalMode === 'reset') {
      archiveCurrentBatch('Reset All', title, authorName, ticketLinks);
      localStorage.removeItem(STORAGE_KEY);
      setRows([createEmptyRow()]);
      setEnableImageExtraction(false);
      setTab('entry');
    } else if (metadataModalMode === 'save') {
      const result = archiveCurrentBatch('Manual Save', title, authorName, ticketLinks);
      if (result === 'merged') {
        window.alert(
          'These exact queries are already in History—updated its title, author & merged ticket links without creating a duplicate.'
        );
      }
    }
    setMetadataModalMode(null);
  };

  const handleRestoreBatch = (batch: HistoryBatch, targetTab: 'entry' | 'images') => {
    const clonedRows = batch.rows.map((r) => ({ ...r, updateSet: { ...r.updateSet } }));
    syncRowIdCounter(clonedRows);
    setRows(clonedRows);
    if (targetTab === 'images' || batch.imageCount > 0) {
      setEnableImageExtraction(true);
    }
    setTab(targetTab);
  };

  const handleApplyAssistantRows = (incomingRows: ColpRow[], mode: 'append' | 'replace') => {
    if (incomingRows.length === 0) return;

    const cloned = incomingRows.map((r) => ({
      ...r,
      id: getNextRowId(),
      updateSet: { ...(r.updateSet || {}) },
    }));

    const hasMedia = cloned.some(
      (r) => (r.customCdnPath?.trim() ?? '') !== '' || r.t1ImageUrl.trim() !== ''
    );
    if (hasMedia) {
      setEnableImageExtraction(true);
    }

    setRows((prev) => {
      if (mode === 'replace' || !hasAnyRowData(prev)) {
        return cloned;
      }
      return [...prev, ...cloned];
    });
  };

  const handleDeleteBatch = (id: string) => {
    setHistory((prev) => prev.filter((b) => b.id !== id));
  };

  const handleClearHistory = () => {
    if (!window.confirm('Delete all saved History batches permanently?')) return;
    setHistory([]);
    localStorage.removeItem(HISTORY_STORAGE_KEY);
  };

  const imageCount = countValidImageRows(rows, enableImageExtraction);
  const colorCodeCount = colorCodeRows.filter(
    (r) => formatColorFileName(r.colorName) !== '' && r.imageUrl.trim() !== ''
  ).length;

  const telemetry = useMemo(() => {
    let inserts = 0;
    let updates = 0;
    let deletes = 0;
    const makes = new Set<string>();
    const models = new Set<string>();

    for (const r of rows) {
      if (r.action === 'INSERT') inserts++;
      else if (r.action === 'UPDATE') updates++;
      else if (r.action === 'DELETE') deletes++;
      if (r.make.trim()) makes.add(r.make.trim().toUpperCase());
      if (r.model.trim()) models.add(r.model.trim());
    }

    return {
      inserts,
      updates,
      deletes,
      totalOps: inserts + updates + deletes,
      makes: Array.from(makes),
      models: Array.from(models),
    };
  }, [rows]);

  const buildDefaultDashboardTitle = () => {
    if (telemetry.makes.length > 0 && telemetry.models.length > 0) {
      return `${telemetry.makes.slice(0, 2).join('/')} ${telemetry.models.slice(0, 2).join(', ')} Data Update`;
    }
    if (telemetry.makes.length > 0) {
      return `${telemetry.makes.join('/')} COLP Data Update`;
    }
    return 'COLP Data Update';
  };

  const handleOpenDashboardShare = () => {
    if (!hasAnyRowData(rows)) {
      window.alert('The grid is empty—enter some data first before sharing.');
      return;
    }
    setShareState({
      sourceLabel: 'Dashboard',
      payload: {
        title: buildDefaultDashboardTitle(),
        ticketLinks: [],
        rows,
        sql: buildOrderedSql(rows),
      },
    });
  };

  const handleQuickDashboardExcel = () => {
    if (!hasAnyRowData(rows)) {
      window.alert('The grid is empty—enter some data first before exporting Excel.');
      return;
    }
    exportStyledExcelXlsx({
      title: buildDefaultDashboardTitle(),
      ticketLinks: [],
      rows,
      sql: buildOrderedSql(rows),
    });
  };

  const handleOpenHistoryShare = (batch: HistoryBatch) => {
    setShareState({
      sourceLabel: 'History',
      payload: {
        title: batch.title?.trim() || 'COLP Data Update',
        ticketLinks: batch.ticketLinks || [],
        rows: batch.rows || [],
        sql: batch.sql,
        savedAt: batch.savedAt,
      },
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-100/70 via-slate-100 to-slate-200/70 text-slate-900">
      <Header
        tab={tab}
        setTab={setTab}
        rowCount={rows.length}
        imageCount={imageCount}
        colorCodeCount={colorCodeCount}
        historyCount={history.length}
        onResetAll={handleResetAll}
      />

      <main className="mx-auto w-full max-w-[1600px] flex-1 space-y-4 p-4 sm:p-5">
        {/* Summary & Quick Share Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-300/80 bg-white/90 px-4 py-2.5 shadow-sm backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-bold text-slate-800">
              <Activity className="h-3.5 w-3.5 text-indigo-600" />
              Summary
            </span>

            <span className="h-4 w-px bg-slate-300" />

            <button
              onClick={() => setTab('sql')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50"
            >
              <Terminal className="h-3 w-3 text-indigo-600" />
              <span className="font-bold text-emerald-700">{telemetry.inserts} Insert</span>
              <span className="text-slate-300">·</span>
              <span className="font-bold text-amber-700">{telemetry.updates} Update</span>
              <span className="text-slate-300">·</span>
              <span className="font-bold text-rose-700">{telemetry.deletes} Delete</span>
            </button>

            <button
              onClick={() => setTab('structure')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50"
            >
              <ClipboardCheck className="h-3 w-3 text-indigo-600" />
              <span>Unit Testing</span>
            </button>

            <button
              onClick={() => setTab('images')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-cyan-400 hover:bg-cyan-50"
            >
              <ImageDown
                className={`h-3 w-3 text-cyan-600 ${imageCount > 0 ? 'icon-live-download' : ''}`}
              />
              <span>{imageCount} Vehicle Images</span>
            </button>

            <button
              onClick={() => setTab('color_codes')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-violet-400 hover:bg-violet-50"
            >
              <Palette
                className={`h-3 w-3 text-violet-600 ${colorCodeCount > 0 ? 'icon-live-tilt' : ''}`}
              />
              <span>{colorCodeCount} Color Codes</span>
            </button>

            {telemetry.makes.length > 0 && (
              <>
                <span className="hidden h-4 w-px bg-slate-300 sm:inline-block" />
                <div className="flex flex-wrap items-center gap-1">
                  {telemetry.makes.map((m) => (
                    <span
                      key={m}
                      className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-cyan-300"
                    >
                      {m}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Right Quick Actions */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <button
              type="button"
              onClick={handleQuickDashboardExcel}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
              title="Download styled Excel (.xlsx) report of current dashboard data"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export Excel
            </button>

            <button
              type="button"
              onClick={handleOpenDashboardShare}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700"
              title="Share current batch via Email, Teams, GitLab, or Excel"
            >
              <Share2 className="h-3.5 w-3.5" />
              Share
            </button>

            <span className="hidden items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-700 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Auto-Saved
            </span>
          </div>
        </div>

        {tab === 'entry' && (
          <BulkGrid
            rows={rows}
            setRows={setRows}
            enableImageExtraction={enableImageExtraction}
            setEnableImageExtraction={setEnableImageExtraction}
          />
        )}
        {tab === 'structure' && (
          <StructurePreview
            rows={rows}
            enableImageExtraction={enableImageExtraction}
            onJumpToTab={setTab}
          />
        )}
        {tab === 'sql' && <SqlViewer rows={rows} />}
        {tab === 'images' && (
          <ImageExtractor
            rows={rows}
            enableImageExtraction={enableImageExtraction}
            setEnableImageExtraction={setEnableImageExtraction}
          />
        )}
        {tab === 'color_codes' && (
          <ColorCodeDownloader rows={colorCodeRows} setRows={setColorCodeRows} />
        )}
        {tab === 'history' && (
          <HistoryViewer
            history={history}
            maxHistory={MAX_HISTORY_BATCHES}
            onSaveCurrentBatch={handleSaveCurrentBatch}
            onRestoreBatch={handleRestoreBatch}
            onShareBatch={handleOpenHistoryShare}
            onDeleteBatch={handleDeleteBatch}
            onClearHistory={handleClearHistory}
          />
        )}
      </main>

      <Footer />

      {/* Floating COLP Assistant Robot Chatbot */}
      <ColpAssistant
        currentRows={rows}
        messages={assistantMessages}
        setMessages={setAssistantMessages}
        onApplyRows={handleApplyAssistantRows}
        onOpenGrid={() => setTab('entry')}
      />

      {metadataModalMode && (
        <BatchMetadataModal
          mode={metadataModalMode}
          rowCount={rows.length}
          imageCount={countValidImageRows(rows, true)}
          onClose={() => setMetadataModalMode(null)}
          onConfirm={handleConfirmMetadataModal}
        />
      )}

      {shareState && (
        <ShareBatchModal
          payload={shareState.payload}
          sourceLabel={shareState.sourceLabel}
          onClose={() => setShareState(null)}
        />
      )}
    </div>
  );
}