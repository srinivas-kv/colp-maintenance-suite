'use client';

import { useState } from 'react';
import { ActiveTab, ColpRow } from '@/types/colp';
import { createEmptyRow } from '@/lib/colp-engine';
import { Header } from '@/components/Header';
import { BulkGrid } from '@/components/BulkGrid';
import { SqlViewer } from '@/components/SqlViewer';
import { ImageExtractor } from '@/components/ImageExtractor';

export default function ColpWorkspace() {
  const [tab, setTab] = useState<ActiveTab>('entry');
  const [rows, setRows] = useState<ColpRow[]>(() => [createEmptyRow()]);

  const imageCount = rows.filter((r) => r.color_code.trim() !== '').length;

  return (
    <div className="min-h-screen bg-slate-50/70 text-slate-900">
      <Header
        tab={tab}
        setTab={setTab}
        rowCount={rows.length}
        imageCount={imageCount}
      />

      <main className="mx-auto max-w-[1600px] p-5">
        {tab === 'entry' && <BulkGrid rows={rows} setRows={setRows} />}
        {tab === 'sql' && <SqlViewer rows={rows} />}
        {tab === 'images' && <ImageExtractor rows={rows} />}
      </main>
    </div>
  );
}