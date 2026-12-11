'use client';

import { useEffect, useState } from 'react';
import { ActiveTab, ColorCodeRow, ColpRow, HistoryBatch } from '@/types/colp';
import { buildOrderedSql, createEmptyRow, syncRowIdCounter } from '@/lib/colp-engine';
import { Header } from '@/components/Header';
import { BulkGrid } from '@/components/BulkGrid';
import { SqlViewer } from '@/components/SqlViewer';
import { ImageExtractor } from '@/components/ImageExtractor';
import {
  ColorCodeDownloader,
  createEmptyColorCodeRow,
  formatColorFileName,
} from '@/components/ColorCodeDownloader';
import { HistoryViewer } from '@/components/HistoryViewer';

const STORAGE_KEY = 'colp_maintenance_rows_v1';
const COLOR_CODE_STORAGE_KEY = 'colp_color_code_rows_v1';
const HISTORY_STORAGE_KEY = 'colp_maintenance_history_v1';
const IMAGE_TOGGLE_KEY = 'colp_image_extraction_enabled_v1';
const MAX_HISTORY_BATCHES = 30;

function hasAnyRowData(rows: ColpRow[]): boolean {
  return rows.some((r) => {
    const hasUpdateSet = Object.values(r.updateSet || {}).some((v) => v.trim() !== '');
    return (
      hasUpdateSet ||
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
  if (!enabled) return 0;
  return rows.filter(
    (r) => (r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== ''
  ).length;
}

export default function ColpWorkspace() {
  const [tab, setTab] = useState<ActiveTab>('entry');
  const [rows, setRows] = useState<ColpRow[]>(() => [createEmptyRow()]);
  const [colorCodeRows, setColorCodeRows] = useState<ColorCodeRow[]>(() => [
    createEmptyColorCodeRow(),
  ]);
  const [history, setHistory] = useState<HistoryBatch[]>([]);
  const [enableImageExtraction, setEnableImageExtraction] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  // Restore saved state on mount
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
          setHistory(parsedHistory.slice(0, MAX_HISTORY_BATCHES));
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

  // Auto-save active grid rows
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
    } catch {
      // Ignore storage quota errors
    }
  }, [rows, hydrated]);

  // Auto-save color code rows
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(COLOR_CODE_STORAGE_KEY, JSON.stringify(colorCodeRows));
    } catch {
      // Ignore storage quota errors
    }
  }, [colorCodeRows, hydrated]);

  // Auto-save history batches
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history));
    } catch {
      // Ignore storage quota errors
    }
  }, [history, hydrated]);

  // Auto-save image extraction toggle
  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(IMAGE_TOGGLE_KEY, String(enableImageExtraction));
    } catch {
      // Ignore storage quota errors
    }
  }, [enableImageExtraction, hydrated]);

  const archiveCurrentBatch = (reason: 'Reset All' | 'Manual Save') => {
    if (!hasAnyRowData(rows)) return false;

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
      savedAt: formattedDateTime,
      reason,
      rowCount: rows.length,
      imageCount: countValidImageRows(rows, true),
      sql: buildOrderedSql(rows),
      rows: rows.map((r) => ({ ...r, updateSet: { ...r.updateSet } })),
    };

    setHistory((prev) => [newBatch, ...prev].slice(0, MAX_HISTORY_BATCHES));
    return true;
  };

  const handleResetAll = () => {
    if (
      !window.confirm(
        'Reset the grid? Your current batch will be saved to History automatically.'
      )
    ) {
      return;
    }
    archiveCurrentBatch('Reset All');
    localStorage.removeItem(STORAGE_KEY);
    setRows([createEmptyRow()]);
    setEnableImageExtraction(false);
    setTab('entry');
  };

  const handleSaveCurrentBatch = () => {
    const saved = archiveCurrentBatch('Manual Save');
    if (!saved) {
      window.alert('The grid is empty—enter some data first before saving a batch.');
    }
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

  const handleDeleteBatch = (id: string) => {
    setHistory((prev) => prev.filter((b) => b.id !== id));
  };

  const handleClearHistory = () => {
    if (!window.confirm('Delete all saved history batches permanently?')) return;
    setHistory([]);
    localStorage.removeItem(HISTORY_STORAGE_KEY);
  };

  const imageCount = countValidImageRows(rows, enableImageExtraction);
  const colorCodeCount = colorCodeRows.filter(
    (r) => formatColorFileName(r.colorName) !== '' && r.imageUrl.trim() !== ''
  ).length;

  return (
    <div className="min-h-screen bg-slate-50/70 text-slate-900">
      <Header
        tab={tab}
        setTab={setTab}
        rowCount={rows.length}
        imageCount={imageCount}
        colorCodeCount={colorCodeCount}
        historyCount={history.length}
        onResetAll={handleResetAll}
      />

      <main className="mx-auto max-w-[1600px] p-5">
        {tab === 'entry' && (
          <BulkGrid
            rows={rows}
            setRows={setRows}
            enableImageExtraction={enableImageExtraction}
            setEnableImageExtraction={setEnableImageExtraction}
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
            onSaveCurrentBatch={handleSaveCurrentBatch}
            onRestoreBatch={handleRestoreBatch}
            onDeleteBatch={handleDeleteBatch}
            onClearHistory={handleClearHistory}
          />
        )}
      </main>
    </div>
  );
}