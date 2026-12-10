'use client';

import { useEffect, useState } from 'react';
import { ActiveTab, ColpRow } from '@/types/colp';
import { createEmptyRow, syncRowIdCounter } from '@/lib/colp-engine';
import { Header } from '@/components/Header';
import { BulkGrid } from '@/components/BulkGrid';
import { SqlViewer } from '@/components/SqlViewer';
import { ImageExtractor } from '@/components/ImageExtractor';

const STORAGE_KEY = 'colp_maintenance_rows_v1';

export default function ColpWorkspace() {
  const [tab, setTab] = useState<ActiveTab>('entry');
  const [rows, setRows] = useState<ColpRow[]>(() => [createEmptyRow()]);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          syncRowIdCounter(parsed);
          setRows(parsed);
        }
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

  const handleResetAll = () => {
    if (!window.confirm('Reset everything and clear all entered rows?')) return;
    localStorage.removeItem(STORAGE_KEY);
    setRows([createEmptyRow()]);
    setTab('entry');
  };

  const imageCount = rows.filter(
    (r) =>
      r.color_code.trim() !== '' ||
      r.t1ImageUrl.trim() !== '' ||
      (r.customCdnPath?.trim() ?? '') !== ''
  ).length;

  return (
    <div className="min-h-screen bg-slate-50/70 text-slate-900">
      <Header
        tab={tab}
        setTab={setTab}
        rowCount={rows.length}
        imageCount={imageCount}
        onResetAll={handleResetAll}
      />

      <main className="mx-auto max-w-[1600px] p-5">
        {tab === 'entry' && <BulkGrid rows={rows} setRows={setRows} />}
        {tab === 'sql' && <SqlViewer rows={rows} />}
        {tab === 'images' && <ImageExtractor rows={rows} />}
      </main>
    </div>
  );
}