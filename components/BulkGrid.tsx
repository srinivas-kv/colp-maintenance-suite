'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  Crosshair,
  ImageDown,
  Keyboard,
  Layers,
  Pin,
  PinOff,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  ActionType,
  ColpRow,
  GRID_COLS,
  MAKES,
  TABLE_COLUMNS,
  TableName,
} from '@/types/colp';
import { createEmptyRow, getNextRowId } from '@/lib/colp-engine';

interface BulkGridProps {
  rows: ColpRow[];
  setRows: React.Dispatch<React.SetStateAction<ColpRow[]>>;
  enableImageExtraction: boolean;
  setEnableImageExtraction: React.Dispatch<React.SetStateAction<boolean>>;
}

interface CellCoord {
  r: number;
  c: number;
}

interface JumpSection {
  id: string;
  label: string;
  keys: string[];
}

const JUMP_SECTIONS: JumpSection[] = [
  {
    id: 'core',
    label: 'Core',
    keys: ['action', 'table', 'make', 'model', 'year', 'trim_desc'],
  },
  {
    id: 'specs',
    label: 'Specs & Price',
    keys: ['drive_type', 'cab_style', 'cab_style_name', 'seating_capacity', 'seating_name', 'doors', 'base_price'],
  },
  {
    id: 'colors',
    label: 'Color & Trim',
    keys: ['color_code', 'color_description', 'color_type', 'is_default', 'limit'],
  },
  {
    id: 'media',
    label: 'Media & CDN',
    keys: ['customCdnPath', 't1ImageUrl'],
  },
];

const ACTION_STYLES: Record<ActionType | '', string> = {
  '': 'text-slate-400 bg-transparent',
  INSERT: 'text-emerald-800 bg-emerald-100/90',
  UPDATE: 'text-amber-800 bg-amber-100/90',
  DELETE: 'text-rose-800 bg-rose-100/90',
};

const FIXED_WIDTH_COLS = new Set(['customCdnPath', 't1ImageUrl']);
const SELECT_COLS = new Set(['action', 'table', 'make', 'color_type', 'is_default']);

const formatBasePrice = (val: string) => val.replace(/\D/g, '');

export function BulkGrid({
  rows,
  setRows,
  enableImageExtraction,
  setEnableImageExtraction,
}: BulkGridProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [tableFilter, setTableFilter] = useState<'ALL' | TableName>('ALL');

  // Sticky / Pinned columns state
  const [pinnedCols, setPinnedCols] = useState<string[]>([]);

  // Excel-style multi-cell selection state
  const [selAnchor, setSelAnchor] = useState<CellCoord | null>(null);
  const [selFocus, setSelFocus] = useState<CellCoord | null>(null);
  const [isDraggingSel, setIsDraggingSel] = useState(false);

  // Horizontal scroll progress & active jump section (replaces hover edge sliders)
  const [scrollPercent, setScrollPercent] = useState(0);
  const [activeSection, setActiveSection] = useState<string>('core');

  const tableRef = useRef<HTMLTableElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const visibleCols = useMemo(() => {
    return GRID_COLS.filter((c) => {
      if (!enableImageExtraction && (c.key === 'customCdnPath' || c.key === 't1ImageUrl')) {
        return false;
      }
      if (tableFilter === 'fca_ore_color_lookup') {
        return ![
          'cab_style_name',
          'seating_capacity',
          'seating_name',
          'doors',
          'base_price',
        ].includes(c.key);
      }
      if (tableFilter === 'fca_ore_drivetype_lookup') {
        return ![
          'color_code',
          'color_description',
          'color_type',
          'is_default',
          't1ImageUrl',
          'customCdnPath',
        ].includes(c.key);
      }
      return true;
    });
  }, [tableFilter, enableImageExtraction]);

  const availableSections = useMemo(() => {
    const visibleKeySet = new Set(visibleCols.map((c) => c.key));
    return JUMP_SECTIONS.filter((sec) => sec.keys.some((k) => visibleKeySet.has(k as keyof ColpRow)));
  }, [visibleCols]);

  // Auto-calculate column widths to fit full text (except CDN Path & T1 Image URL)
  const colWidths = useMemo(() => {
    const widths: Record<string, number> = {};
    for (const col of visibleCols) {
      if (FIXED_WIDTH_COLS.has(col.key)) {
        widths[col.key] = col.pxWidth;
        continue;
      }

      const headerWidth = Math.ceil(col.label.length * 8.5 + 56);
      let maxContentLen = 0;

      for (const row of rows) {
        const len = String(row[col.key] ?? '').length;
        if (len > maxContentLen) maxContentLen = len;
      }

      const contentWidth = Math.ceil(maxContentLen * 8.5 + 38);
      widths[col.key] = Math.max(col.pxWidth, headerWidth, contentWidth);
    }
    return widths;
  }, [visibleCols, rows]);

  // Compute pixel left offsets for pinned columns (Checkbox 44px + Row# 44px = 88px base)
  const { pinnedOffsets, totalPinnedWidth } = useMemo(() => {
    const offsets: Record<string, number> = {};
    let currentLeft = 88;
    for (const col of visibleCols) {
      if (pinnedCols.includes(col.key)) {
        offsets[col.key] = currentLeft;
        currentLeft += colWidths[col.key] ?? col.pxWidth;
      }
    }
    return { pinnedOffsets: offsets, totalPinnedWidth: currentLeft };
  }, [visibleCols, pinnedCols, colWidths]);

  const togglePinColumn = (colKey: string) => {
    setPinnedCols((prev) =>
      prev.includes(colKey) ? prev.filter((k) => k !== colKey) : [...prev, colKey]
    );
  };

  // Smoothly scroll directly to a column section (no intrusive hover arrows)
  const jumpToSection = (section: JumpSection) => {
    const container = scrollRef.current;
    const table = tableRef.current;
    if (!container || !table) return;

    if (section.id === 'core') {
      container.scrollTo({ left: 0, behavior: 'smooth' });
      setActiveSection('core');
      return;
    }

    for (const key of section.keys) {
      const th = table.querySelector<HTMLElement>(`th[data-col-key="${key}"]`);
      if (th) {
        const targetLeft = Math.max(0, th.offsetLeft - totalPinnedWidth - 8);
        container.scrollTo({ left: targetLeft, behavior: 'smooth' });
        setActiveSection(section.id);
        return;
      }
    }
  };

  const handleGridScroll = useCallback(() => {
    const container = scrollRef.current;
    const table = tableRef.current;
    if (!container) return;

    const maxScroll = container.scrollWidth - container.clientWidth;
    if (maxScroll <= 0) {
      setScrollPercent(0);
    } else {
      setScrollPercent(Math.min(100, Math.max(0, (container.scrollLeft / maxScroll) * 100)));
    }

    if (!table) return;
    const probeX = container.scrollLeft + totalPinnedWidth + 40;
    let current = availableSections[0]?.id || 'core';
    for (const sec of availableSections) {
      const firstKey = sec.keys.find((k) => table.querySelector(`th[data-col-key="${k}"]`));
      if (!firstKey) continue;
      const th = table.querySelector<HTMLElement>(`th[data-col-key="${firstKey}"]`);
      if (th && th.offsetLeft <= probeX) {
        current = sec.id;
      }
    }
    setActiveSection(current);
  }, [availableSections, totalPinnedWidth]);

  useEffect(() => {
    handleGridScroll();
    window.addEventListener('resize', handleGridScroll);
    return () => window.removeEventListener('resize', handleGridScroll);
  }, [handleGridScroll, colWidths, visibleCols.length]);

  // Hold Shift + Mouse Wheel anywhere over the grid for effortless horizontal panning
  const handleWheelPan = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.shiftKey || !scrollRef.current) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      scrollRef.current.scrollLeft += e.deltaY;
    }
  };

  // Normalize selected cell rectangle
  const selRange = useMemo(() => {
    if (!selAnchor || !selFocus) return null;
    return {
      minR: Math.min(selAnchor.r, selFocus.r),
      maxR: Math.max(selAnchor.r, selFocus.r),
      minC: Math.min(selAnchor.c, selFocus.c),
      maxC: Math.max(selAnchor.c, selFocus.c),
    };
  }, [selAnchor, selFocus]);

  const isCellSelected = (r: number, c: number) => {
    if (!selRange) return false;
    return r >= selRange.minR && r <= selRange.maxR && c >= selRange.minC && c <= selRange.maxC;
  };

  const isAnchorCell = (r: number, c: number) => {
    return selAnchor !== null && selAnchor.r === r && selAnchor.c === c;
  };

  const selectedCellCount = selRange
    ? (selRange.maxR - selRange.minR + 1) * (selRange.maxC - selRange.minC + 1)
    : 0;

  useEffect(() => {
    const handleMouseUp = () => setIsDraggingSel(false);
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  const assignCellValue = useCallback((updated: ColpRow, key: keyof ColpRow, clean: string) => {
    if (key === 'action') {
      const upper = clean.toUpperCase();
      if (upper === '' || upper === 'INSERT' || upper === 'UPDATE' || upper === 'DELETE') {
        updated.action = upper as ActionType | '';
      }
    } else if (key === 'table') {
      if (
        clean === '' ||
        clean === 'fca_ore_color_lookup' ||
        clean === 'fca_ore_drivetype_lookup'
      ) {
        updated.table = clean as TableName | '';
      }
    } else if (key === 'make') {
      const upper = clean.toUpperCase();
      if (upper === '' || MAKES.includes(upper)) {
        updated.make = upper;
      }
    } else if (key === 'color_type') {
      const upper = clean.toUpperCase();
      if (upper === '' || ['M', 'D', 'L'].includes(upper)) {
        updated.color_type = upper;
      }
    } else if (key === 'is_default') {
      const upper = clean.toUpperCase();
      if (upper === '' || ['Y', 'N'].includes(upper)) {
        updated.is_default = upper;
      }
    } else if (key === 'base_price') {
      updated.base_price = formatBasePrice(clean);
    } else if (key !== 'updateSet' && key !== 'id') {
      (updated as unknown as Record<string, unknown>)[key] = clean;
    }
  }, []);

  const applyPasteData = useCallback(
    (raw: string, startRowIdx: number, startColIdx: number) => {
      const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const lines = normalized.split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

      const isSingleValue = lines.length === 1 && !lines[0].includes('\t');

      if (isSingleValue && selRange && selectedCellCount > 1) {
        const clean = lines[0].trim();
        setRows((prev) => {
          const next = [...prev];
          for (let r = selRange.minR; r <= selRange.maxR; r++) {
            if (!next[r]) continue;
            const updated = { ...next[r] };
            for (let c = selRange.minC; c <= selRange.maxC; c++) {
              const colDef = visibleCols[c];
              if (!colDef) continue;
              assignCellValue(updated, colDef.key, clean);
            }
            next[r] = updated;
          }
          return next;
        });
        return;
      }

      setRows((prev) => {
        const next = [...prev];
        lines.forEach((line, rOffset) => {
          const targetIdx = startRowIdx + rOffset;
          if (targetIdx >= next.length) {
            next.push(createEmptyRow());
          }
          const cells = line.split('\t');
          const updated = { ...next[targetIdx] };
          cells.forEach((cellVal, cOffset) => {
            const colDef = visibleCols[startColIdx + cOffset];
            if (!colDef) return;
            assignCellValue(updated, colDef.key, cellVal.trim());
          });
          next[targetIdx] = updated;
        });
        return next;
      });
    },
    [selRange, selectedCellCount, visibleCols, setRows, assignCellValue]
  );

  // Global Ctrl+C for copying 1 or multiple selected cells
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'c') return;
      if (!selRange) return;

      const active = document.activeElement as HTMLElement | null;
      const isOutsideTable =
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        tableRef.current &&
        !tableRef.current.contains(active);

      if (isOutsideTable) return;

      const inputEl = active as HTMLInputElement | HTMLTextAreaElement | null;
      const isTextHighlighted =
        inputEl &&
        (inputEl.tagName === 'INPUT' || inputEl.tagName === 'TEXTAREA') &&
        inputEl.selectionStart !== null &&
        inputEl.selectionEnd !== null &&
        inputEl.selectionStart !== inputEl.selectionEnd;

      if (selectedCellCount === 1 && isTextHighlighted) return;

      e.preventDefault();
      const lines: string[] = [];
      for (let r = selRange.minR; r <= selRange.maxR; r++) {
        const row = rows[r];
        if (!row) continue;
        const vals: string[] = [];
        for (let c = selRange.minC; c <= selRange.maxC; c++) {
          const col = visibleCols[c];
          if (!col) continue;
          vals.push(String(row[col.key] ?? ''));
        }
        lines.push(vals.join('\t'));
      }
      navigator.clipboard.writeText(lines.join('\n')).catch(() => {});
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selRange, selectedCellCount, rows, visibleCols]);

  // Global Ctrl+V for pasting across 1 or multiple selected cells
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      if (!selRange) return;

      const active = document.activeElement as HTMLElement | null;
      const isOutsideTable =
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        tableRef.current &&
        !tableRef.current.contains(active);

      if (isOutsideTable) return;
      if (active && active.closest('tr[data-update-set-row="true"]')) return;

      const raw = e.clipboardData?.getData('text/plain') ?? '';
      if (!raw) return;

      const isMultiLineOrTab = raw.includes('\t') || raw.includes('\n');
      const targetCol = visibleCols[selRange.minC];
      const isSpecialSingleCell =
        targetCol && (SELECT_COLS.has(targetCol.key) || targetCol.key === 'base_price');

      if (
        selectedCellCount > 1 ||
        isMultiLineOrTab ||
        isSpecialSingleCell ||
        active?.tagName !== 'INPUT'
      ) {
        e.preventDefault();
        applyPasteData(raw, selRange.minR, selRange.minC);
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [selRange, selectedCellCount, visibleCols, applyPasteData]);

  const updateRow = (id: string, patch: Partial<ColpRow>) => {
    if (typeof patch.base_price === 'string') {
      patch = { ...patch, base_price: formatBasePrice(patch.base_price) };
    }
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const updateSetField = (id: string, col: string, val: string) => {
    const cleaned = col === 'base_price' ? formatBasePrice(val) : val;
    setRows((prev) =>
      prev.map((r) => (r.id === id ? { ...r, updateSet: { ...r.updateSet, [col]: cleaned } } : r))
    );
  };

  const removeSetField = (id: string, col: string) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const next = { ...r.updateSet };
        delete next[col];
        return { ...r, updateSet: next };
      })
    );
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds(selectedIds.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)));
  };

  const handleAddRows = (count: number) => {
    const added = Array.from({ length: count }, () => createEmptyRow());
    setRows((prev) => [...prev, ...added]);
  };

  const handleDuplicateSelected = () => {
    const targets = selectedIds.size > 0 ? rows.filter((r) => selectedIds.has(r.id)) : rows;
    const clones = targets.map((r) => ({
      ...r,
      id: getNextRowId(),
      updateSet: { ...r.updateSet },
    }));
    setRows((prev) => [...prev, ...clones]);
  };

  const activeColLabel = selAnchor ? visibleCols[selAnchor.c]?.label || '' : '';

  return (
    <section className="space-y-3">
      {/* Studio Command Toolbar */}
      <div className="sticky top-[62px] z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-300/90 bg-white/95 px-3.5 py-2.5 shadow-md shadow-slate-300/40 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs shadow-xs">
            <Layers className="h-3.5 w-3.5 text-indigo-600" />
            <select
              value={tableFilter}
              onChange={(e) => setTableFilter(e.target.value as 'ALL' | TableName)}
              className="bg-transparent font-semibold text-slate-800 outline-none"
            >
              <option value="ALL">All Columns (Sheet Order)</option>
              <option value="fca_ore_color_lookup">Color Table Only</option>
              <option value="fca_ore_drivetype_lookup">DriveType Table Only</option>
            </select>
          </div>

          <button
            onClick={() => handleAddRows(1)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Row
          </button>

          <button
            onClick={() => handleAddRows(5)}
            className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100"
            title="Append 5 empty rows at once"
          >
            +5
          </button>

          <button
            onClick={handleDuplicateSelected}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700"
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicate {selectedIds.size > 0 ? `(${selectedIds.size})` : 'All'}
          </button>

          <button
            onClick={() => {
              if (selectedIds.size > 0) {
                setRows((p) => p.filter((r) => !selectedIds.has(r.id)));
                setSelectedIds(new Set());
              } else {
                setRows([createEmptyRow()]);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {selectedIds.size > 0 ? `Delete (${selectedIds.size})` : 'Clear'}
          </button>

          {/* Render Lab Columns Toggle */}
          <label
            className={`inline-flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              enableImageExtraction
                ? 'border-cyan-500 bg-cyan-50 text-cyan-900 shadow-xs'
                : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
            title="Unlock CDN Path & T1 Image URL columns for Render Lab"
          >
            <input
              type="checkbox"
              checked={enableImageExtraction}
              onChange={(e) => setEnableImageExtraction(e.target.checked)}
              className="rounded border-slate-400 accent-cyan-600"
            />
            <ImageDown className="h-3.5 w-3.5 text-cyan-600" />
            <span>Media Columns</span>
          </label>

          {pinnedCols.length > 0 && (
            <button
              onClick={() => setPinnedCols([])}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
              title="Unpin all sticky columns"
            >
              <PinOff className="h-3.5 w-3.5" />
              Unpin ({pinnedCols.length})
            </button>
          )}
        </div>

        {/* High-Contrast Section Jump Pills (Replaces Hover Auto-Sliders) */}
        <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/90 p-1">
          <span className="hidden items-center gap-1 px-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 xl:inline-flex">
            <ArrowLeftRight className="h-3 w-3 text-indigo-500" />
            Jump
          </span>
          {availableSections.map((sec) => {
            const isActive = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => jumpToSection(sec)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-all ${
                  isActive
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                {sec.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Studio Grid Card */}
      <div className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-xl shadow-slate-300/40">
        {/* Live Horizontal Scroll Progress Rail */}
        <div className="h-1 w-full bg-slate-200">
          <div
            style={{ width: `${Math.max(12, scrollPercent)}%` }}
            className="h-full bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-400 transition-all duration-100"
          />
        </div>

        {/* Scrollable Grid Canvas with Subtle Dot-Grid Background */}
        <div
          ref={scrollRef}
          onScroll={handleGridScroll}
          onWheel={handleWheelPan}
          className="studio-dot-grid overflow-auto min-h-[400px] max-h-[62vh]"
        >
          <table
            ref={tableRef}
            className="w-max min-w-full border-collapse bg-white text-sm select-none shadow-xs"
          >
            <thead className="sticky top-0 z-30 bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-100">
              <tr>
                <th
                  style={{ left: 0 }}
                  className="sticky top-0 z-40 border-b-2 border-r border-slate-600 bg-slate-900 p-3 min-w-[44px] w-[44px] text-center"
                >
                  <input
                    type="checkbox"
                    checked={rows.length > 0 && selectedIds.size === rows.length}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-400 accent-indigo-500"
                  />
                </th>
                <th
                  style={{ left: 44 }}
                  className="sticky top-0 z-40 border-b-2 border-r border-slate-600 bg-slate-900 p-3 min-w-[44px] w-[44px] text-center text-slate-300"
                >
                  #
                </th>
                {visibleCols.map((col) => {
                  const isPinned = pinnedCols.includes(col.key);
                  const w = colWidths[col.key] ?? col.pxWidth;
                  return (
                    <th
                      key={col.key}
                      data-col-key={col.key}
                      style={{
                        minWidth: w,
                        width: w,
                        ...(isPinned ? { left: pinnedOffsets[col.key] } : {}),
                      }}
                      className={`border-b-2 border-r border-slate-600 px-3 py-3 text-left whitespace-nowrap ${
                        isPinned
                          ? 'sticky top-0 z-40 bg-indigo-950 text-cyan-200 shadow-[3px_0_8px_-2px_rgba(0,0,0,0.45)]'
                          : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span>{col.label}</span>
                        <button
                          type="button"
                          onClick={() => togglePinColumn(col.key)}
                          title={isPinned ? 'Unpin column' : 'Pin column to left'}
                          className={`rounded p-1 transition ${
                            isPinned
                              ? 'bg-cyan-400/20 text-cyan-300 hover:bg-cyan-400/35'
                              : 'text-slate-400 hover:bg-slate-700 hover:text-white'
                          }`}
                        >
                          <Pin className={`h-3.5 w-3.5 ${isPinned ? 'fill-current' : ''}`} />
                        </button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300 border-b-2 border-slate-300">
              {rows.map((row, rIdx) => {
                const isRowChecked = selectedIds.has(row.id);
                const isEven = rIdx % 2 === 1;
                const rowBaseBg = isRowChecked
                  ? 'bg-sky-50'
                  : isEven
                  ? 'bg-slate-100/70 hover:bg-indigo-50/45'
                  : 'bg-white hover:bg-indigo-50/45';
                const stickyBaseBg = isRowChecked
                  ? 'bg-sky-100'
                  : isEven
                  ? 'bg-slate-100'
                  : 'bg-white';

                return (
                  <React.Fragment key={row.id}>
                    <tr className={`transition-colors ${rowBaseBg}`}>
                      <td
                        style={{ left: 0 }}
                        className={`sticky z-10 border-r border-slate-300 p-2 text-center ${stickyBaseBg} ${
                          isRowChecked ? 'border-l-4 border-l-sky-500' : ''
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isRowChecked}
                          onChange={() => toggleSelect(row.id)}
                          className="accent-sky-600"
                        />
                      </td>
                      <td
                        style={{ left: 44 }}
                        className={`sticky z-10 border-r border-slate-300 p-2 text-center font-mono text-xs font-bold text-slate-500 ${stickyBaseBg}`}
                      >
                        {rIdx + 1}
                      </td>
                      {visibleCols.map((col, cIdx) => {
                        const val = String(row[col.key] ?? '');
                        const isPinned = pinnedCols.includes(col.key);
                        const w = colWidths[col.key] ?? col.pxWidth;
                        const cellSelected = isCellSelected(rIdx, cIdx);
                        const anchor = isAnchorCell(rIdx, cIdx);

                        let cellHighlight = '';
                        if (cellSelected && selectedCellCount > 1) {
                          cellHighlight = anchor
                            ? 'bg-violet-300/85 ring-2 ring-inset ring-violet-700 text-violet-950 font-semibold'
                            : 'bg-violet-200/85 ring-1 ring-inset ring-violet-500 text-violet-950 font-medium';
                        } else if (cellSelected) {
                          cellHighlight = 'bg-indigo-100/90 ring-2 ring-inset ring-indigo-600';
                        } else if (isPinned) {
                          cellHighlight = stickyBaseBg;
                        }

                        return (
                          <td
                            key={col.key}
                            style={{
                              minWidth: w,
                              width: w,
                              ...(isPinned ? { left: pinnedOffsets[col.key] } : {}),
                            }}
                            onMouseDown={(e) => {
                              if (e.shiftKey && selAnchor) {
                                setSelFocus({ r: rIdx, c: cIdx });
                              } else {
                                setSelAnchor({ r: rIdx, c: cIdx });
                                setSelFocus({ r: rIdx, c: cIdx });
                                setIsDraggingSel(true);
                              }
                            }}
                            onMouseEnter={() => {
                              if (isDraggingSel) {
                                setSelFocus({ r: rIdx, c: cIdx });
                              }
                            }}
                            className={`border-r border-slate-300 p-0 ${cellHighlight} ${
                              isPinned
                                ? 'sticky z-10 shadow-[3px_0_6px_-2px_rgba(15,23,42,0.18)]'
                                : ''
                            }`}
                          >
                            {col.key === 'action' ? (
                              <select
                                value={row.action}
                                onChange={(e) =>
                                  updateRow(row.id, { action: e.target.value as ActionType | '' })
                                }
                                className={`w-full px-2.5 py-2 font-bold outline-none ${
                                  cellSelected && selectedCellCount > 1
                                    ? 'bg-transparent text-violet-950'
                                    : ACTION_STYLES[row.action]
                                }`}
                              >
                                <option value=""></option>
                                <option value="INSERT">INSERT</option>
                                <option value="UPDATE">UPDATE</option>
                                <option value="DELETE">DELETE</option>
                              </select>
                            ) : col.key === 'table' ? (
                              <select
                                value={row.table}
                                onChange={(e) =>
                                  updateRow(row.id, { table: e.target.value as TableName | '' })
                                }
                                className="w-full bg-transparent px-2.5 py-2 font-medium text-slate-800 outline-none"
                              >
                                <option value=""></option>
                                <option value="fca_ore_color_lookup">fca_ore_color_lookup</option>
                                <option value="fca_ore_drivetype_lookup">
                                  fca_ore_drivetype_lookup
                                </option>
                              </select>
                            ) : col.key === 'make' ? (
                              <select
                                value={row.make}
                                onChange={(e) => updateRow(row.id, { make: e.target.value })}
                                className="w-full bg-transparent px-2.5 py-2 font-semibold text-slate-900 outline-none"
                              >
                                <option value=""></option>
                                {MAKES.map((m) => (
                                  <option key={m} value={m}>
                                    {m}
                                  </option>
                                ))}
                              </select>
                            ) : col.key === 'color_type' ? (
                              <select
                                value={row.color_type}
                                onChange={(e) => updateRow(row.id, { color_type: e.target.value })}
                                className="w-full bg-transparent px-2.5 py-2 font-medium text-slate-800 outline-none"
                              >
                                <option value=""></option>
                                <option value="M">M</option>
                                <option value="D">D</option>
                                <option value="L">L</option>
                              </select>
                            ) : col.key === 'is_default' ? (
                              <select
                                value={row.is_default}
                                onChange={(e) => updateRow(row.id, { is_default: e.target.value })}
                                className="w-full bg-transparent px-2.5 py-2 font-medium text-slate-800 outline-none"
                              >
                                <option value=""></option>
                                <option value="Y">Y</option>
                                <option value="N">N</option>
                              </select>
                            ) : (
                              <input
                                value={val}
                                onChange={(e) => updateRow(row.id, { [col.key]: e.target.value })}
                                className="w-full bg-transparent px-2.5 py-2 text-slate-900 outline-none select-text"
                              />
                            )}
                          </td>
                        );
                      })}
                    </tr>

                    {row.action === 'UPDATE' && (
                      <tr data-update-set-row="true" className="bg-amber-50">
                        <td
                          colSpan={visibleCols.length + 2}
                          className="border-b border-amber-300 px-4 py-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-md bg-amber-200/80 px-2 py-0.5 font-bold text-amber-950">
                              Row #{rIdx + 1} SET
                            </span>
                            <select
                              defaultValue=""
                              disabled={!row.table}
                              onChange={(e) => {
                                if (e.target.value) updateSetField(row.id, e.target.value, '');
                                e.target.value = '';
                              }}
                              className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold text-amber-950 disabled:opacity-50"
                            >
                              <option value="">
                                {row.table ? '+ Add SET Column' : 'Select a Table first'}
                              </option>
                              {row.table &&
                                TABLE_COLUMNS[row.table].map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                            </select>
                            {Object.entries(row.updateSet).map(([col, v]) => (
                              <span
                                key={col}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 shadow-xs"
                              >
                                <strong className="font-mono text-amber-950">{col} =</strong>
                                <input
                                  value={v}
                                  onChange={(e) => updateSetField(row.id, col, e.target.value)}
                                  placeholder="New value"
                                  className="w-28 border-b border-slate-400 px-1 text-slate-900 outline-none focus:border-amber-600"
                                />
                                <button
                                  onClick={() => removeSetField(row.id, col)}
                                  className="font-bold text-rose-600 hover:text-rose-800"
                                >
                                  ×
                                </button>
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>

          {/* Quick-Add Strip so Empty Canvas Feels Intentional & Interactive */}
          <div className="sticky left-0 flex items-center gap-2 p-3">
            <button
              type="button"
              onClick={() => handleAddRows(1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-400 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-500 hover:bg-indigo-50 hover:text-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" /> New Row
            </button>
            <span className="text-[11px] font-medium text-slate-500">
              or click any cell and press{' '}
              <kbd className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-700 shadow-2xs">
                Ctrl + V
              </kbd>{' '}
              to paste directly from Excel / Google Sheets
            </span>
          </div>
        </div>

        {/* Studio Bottom Status & Shortcuts Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-slate-300 bg-slate-900 px-4 py-2 text-[11px] text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-cyan-300">
              <Crosshair className="h-3.5 w-3.5" />
              {selAnchor
                ? `R${selAnchor.r + 1} · C${selAnchor.c + 1} (${activeColLabel})`
                : 'Click any cell to focus'}
            </span>

            {selectedCellCount > 1 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-violet-400/50 bg-violet-500/20 px-2 py-0.5 font-bold text-violet-200">
                <Sparkles className="h-3 w-3" />
                {selectedCellCount} cells selected
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Keyboard className="h-3.5 w-3.5 text-slate-500" />
              <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                Shift + Scroll
              </kbd>
              Pan Grid
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                Shift + Click
              </kbd>
              Multi-Select
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                Ctrl + C / V
              </kbd>
              Copy / Fill
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}