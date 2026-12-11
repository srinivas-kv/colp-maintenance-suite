'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  ImageDown,
  Layers,
  Pin,
  PinOff,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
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

const ACTION_STYLES: Record<ActionType | '', string> = {
  '': 'text-slate-400 bg-transparent',
  INSERT: 'text-emerald-700 bg-emerald-50/70',
  UPDATE: 'text-amber-700 bg-amber-50/70',
  DELETE: 'text-rose-700 bg-rose-50/70',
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
  const [bulkCol, setBulkCol] = useState<string>('color_code');
  const [bulkVal, setBulkVal] = useState<string>('');
  const [bulkMode, setBulkMode] = useState<'CELL' | 'UPDATE_SET'>('CELL');
  const [showColorModal, setShowColorModal] = useState(false);
  const [colorPasteText, setColorPasteText] = useState('');

  // Sticky / Pinned columns state
  const [pinnedCols, setPinnedCols] = useState<string[]>([]);

  // Excel-style multi-cell selection state
  const [selAnchor, setSelAnchor] = useState<CellCoord | null>(null);
  const [selFocus, setSelFocus] = useState<CellCoord | null>(null);
  const [isDraggingSel, setIsDraggingSel] = useState(false);

  const tableRef = useRef<HTMLTableElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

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

  // Compute pixel left offsets for pinned columns using dynamic widths (Checkbox 44px + Row# 44px = 88px base)
  const pinnedOffsets = useMemo(() => {
    const offsets: Record<string, number> = {};
    let currentLeft = 88;
    for (const col of visibleCols) {
      if (pinnedCols.includes(col.key)) {
        offsets[col.key] = currentLeft;
        currentLeft += colWidths[col.key] ?? col.pxWidth;
      }
    }
    return offsets;
  }, [visibleCols, pinnedCols, colWidths]);

  const togglePinColumn = (colKey: string) => {
    setPinnedCols((prev) =>
      prev.includes(colKey) ? prev.filter((k) => k !== colKey) : [...prev, colKey]
    );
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

  const selectedCellCount = selRange
    ? (selRange.maxR - selRange.minR + 1) * (selRange.maxC - selRange.minC + 1)
    : 0;

  useEffect(() => {
    const handleMouseUp = () => setIsDraggingSel(false);
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  // Helper to write a value safely to a row/col (with Base Price digit-only formatting)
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

      // If a single value is pasted while multiple cells are selected, fill ALL selected cells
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

      // Single or multi-cell TSV paste starting at target cell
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
      if (showColorModal) return;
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

      // If user highlighted partial text inside a single input, let browser copy that text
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
  }, [showColorModal, selRange, selectedCellCount, rows, visibleCols]);

  // Global Ctrl+V for pasting across 1 or multiple selected cells (works on inputs, selects, and dragged ranges)
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      if (showColorModal || !selRange) return;

      const active = document.activeElement as HTMLElement | null;
      const isOutsideTable =
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        tableRef.current &&
        !tableRef.current.contains(active);

      // Don't hijack paste inside Bulk Fill or external inputs
      if (isOutsideTable) return;

      // Also don't hijack paste inside an UPDATE SET row input
      if (active && active.closest('tr[data-update-set-row="true"]')) return;

      const raw = e.clipboardData?.getData('text/plain') ?? '';
      if (!raw) return;

      const isMultiLineOrTab = raw.includes('\t') || raw.includes('\n');
      const targetCol = visibleCols[selRange.minC];
      const isSpecialSingleCell =
        targetCol && (SELECT_COLS.has(targetCol.key) || targetCol.key === 'base_price');

      // Intercept if: multi-cell selection, multi-cell clipboard data, dropdown/base_price cell, or non-input focus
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
  }, [showColorModal, selRange, selectedCellCount, visibleCols, applyPasteData]);

  const updateScrollBounds = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startAutoScroll = useCallback(
    (direction: 'left' | 'right') => {
      stopAutoScroll();
      const speed = 5;

      const step = () => {
        const el = scrollRef.current;
        if (!el) return;
        el.scrollLeft += direction === 'right' ? speed : -speed;
        updateScrollBounds();

        const atStart = direction === 'left' && el.scrollLeft <= 0;
        const atEnd =
          direction === 'right' && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;

        if (atStart || atEnd) {
          stopAutoScroll();
          return;
        }
        rafRef.current = requestAnimationFrame(step);
      };

      rafRef.current = requestAnimationFrame(step);
    },
    [stopAutoScroll, updateScrollBounds]
  );

  useEffect(() => {
    updateScrollBounds();
    window.addEventListener('resize', updateScrollBounds);
    return () => {
      window.removeEventListener('resize', updateScrollBounds);
      stopAutoScroll();
    };
  }, [
    updateScrollBounds,
    stopAutoScroll,
    tableFilter,
    rows.length,
    enableImageExtraction,
    colWidths,
  ]);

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

  const handleBulkApply = () => {
    const targetAll = selectedIds.size === 0;
    const finalVal = bulkCol === 'base_price' ? formatBasePrice(bulkVal) : bulkVal;

    setRows((prev) =>
      prev.map((r) => {
        if (!targetAll && !selectedIds.has(r.id)) return r;
        if (bulkMode === 'UPDATE_SET') {
          return { ...r, action: 'UPDATE', updateSet: { ...r.updateSet, [bulkCol]: finalVal } };
        }
        return { ...r, [bulkCol]: finalVal };
      })
    );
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

  const handleMultiplyColors = () => {
    const lines = colorPasteText
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) return;

    const baseRows = selectedIds.size > 0 ? rows.filter((r) => selectedIds.has(r.id)) : rows;
    const expanded: ColpRow[] = [];

    for (const colorLine of lines) {
      const parts = colorLine.includes('\t') ? colorLine.split('\t') : colorLine.split(',');
      const [code = '', desc = '', type = '', isDef = '', imgUrl = '', cdnPath = ''] = parts.map(
        (p) => p.trim()
      );

      for (const base of baseRows) {
        expanded.push({
          ...base,
          id: getNextRowId(),
          color_code: code || base.color_code,
          color_description: desc || base.color_description,
          color_type: type || base.color_type,
          is_default: isDef || base.is_default,
          t1ImageUrl: imgUrl || base.t1ImageUrl,
          customCdnPath: cdnPath || base.customCdnPath,
          updateSet: { ...base.updateSet },
        });
      }
    }

    setRows(expanded);
    setSelectedIds(new Set());
    setColorPasteText('');
    setShowColorModal(false);
  };

  return (
    <section className="space-y-4">
      {/* Sticky Action, Image Toggle & Bulk Fill Toolbar */}
      <div className="sticky top-[68px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 p-3.5 shadow-sm backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
            <Layers className="h-3.5 w-3.5 text-slate-500" />
            <select
              value={tableFilter}
              onChange={(e) => setTableFilter(e.target.value as 'ALL' | TableName)}
              className="bg-transparent font-medium text-slate-700 outline-none"
            >
              <option value="ALL">All Columns (Sheet Order)</option>
              <option value="fca_ore_color_lookup">Color Table Only</option>
              <option value="fca_ore_drivetype_lookup">DriveType Table Only</option>
            </select>
          </div>

          <button
            onClick={() => setRows((p) => [...p, createEmptyRow()])}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Row
          </button>

          <button
            onClick={handleDuplicateSelected}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicate {selectedIds.size > 0 ? `(${selectedIds.size})` : 'All'}
          </button>

          <button
            onClick={() => setShowColorModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700"
          >
            <Sparkles className="h-3.5 w-3.5" /> Multiply Colors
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {selectedIds.size > 0 ? `Delete (${selectedIds.size})` : 'Clear'}
          </button>

          {/* Image Extraction Required Toggle */}
          <label
            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              enableImageExtraction
                ? 'border-blue-300 bg-blue-50 text-blue-700'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
            }`}
            title="Enable CDN Path and T1 Image URL columns for image extraction"
          >
            <input
              type="checkbox"
              checked={enableImageExtraction}
              onChange={(e) => setEnableImageExtraction(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <ImageDown className="h-3.5 w-3.5" />
            <span>Image Extraction Required</span>
          </label>

          {pinnedCols.length > 0 && (
            <button
              onClick={() => setPinnedCols([])}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-100"
              title="Unpin all sticky columns"
            >
              <PinOff className="h-3.5 w-3.5" />
              Unpin ({pinnedCols.length})
            </button>
          )}
        </div>

        {/* Bulk Fill Controls */}
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-xs">
          <span className="inline-flex items-center gap-1 px-2 font-semibold text-slate-600">
            <Wand2 className="h-3.5 w-3.5 text-emerald-600" /> Bulk Fill
          </span>
          <select
            value={bulkMode}
            onChange={(e) => setBulkMode(e.target.value as 'CELL' | 'UPDATE_SET')}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 font-medium outline-none"
          >
            <option value="CELL">Column Value</option>
            <option value="UPDATE_SET">UPDATE SET</option>
          </select>
          <select
            value={bulkCol}
            onChange={(e) => setBulkCol(e.target.value)}
            className="rounded-md border border-slate-200 bg-white px-2 py-1 font-medium outline-none"
          >
            {visibleCols.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            value={bulkVal}
            onChange={(e) => setBulkVal(e.target.value)}
            placeholder="New value..."
            className="w-32 rounded-md border border-slate-200 bg-white px-2.5 py-1 outline-none focus:border-blue-500"
          />
          <button
            onClick={handleBulkApply}
            className="rounded-md bg-emerald-600 px-3 py-1 font-semibold text-white transition hover:bg-emerald-700"
          >
            Apply {selectedIds.size > 0 ? `(${selectedIds.size})` : 'All'}
          </button>
        </div>
      </div>

      {/* Spreadsheet Grid Wrapper with Edge-Hover Auto-Scroll */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {canScrollLeft && (
          <div
            onMouseEnter={() => startAutoScroll('left')}
            onMouseLeave={stopAutoScroll}
            title="Hover to scroll left"
            className="absolute bottom-0 left-0 top-0 z-20 flex w-9 cursor-w-resize items-center justify-center bg-gradient-to-r from-slate-900/15 to-transparent transition-opacity hover:from-blue-600/25"
          >
            <div className="rounded-full bg-white/90 p-1 text-slate-700 shadow-sm">
              <ChevronLeft className="h-4 w-4" />
            </div>
          </div>
        )}

        {canScrollRight && (
          <div
            onMouseEnter={() => startAutoScroll('right')}
            onMouseLeave={stopAutoScroll}
            title="Hover to scroll right"
            className="absolute bottom-0 right-0 top-0 z-20 flex w-9 cursor-e-resize items-center justify-center bg-gradient-to-l from-slate-900/15 to-transparent transition-opacity hover:from-blue-600/25"
          >
            <div className="rounded-full bg-white/90 p-1 text-slate-700 shadow-sm">
              <ChevronRight className="h-4 w-4" />
            </div>
          </div>
        )}

        <div
          ref={scrollRef}
          onScroll={updateScrollBounds}
          className="overflow-auto min-h-[460px] max-h-[68vh]"
        >
          <table ref={tableRef} className="w-max min-w-full border-collapse text-sm select-none">
            <thead className="sticky top-0 z-30 bg-slate-900 text-xs font-semibold uppercase tracking-wider text-slate-200">
              <tr>
                <th
                  style={{ left: 0 }}
                  className="sticky top-0 z-40 border-b border-r border-slate-700 bg-slate-900 p-3 min-w-[44px] w-[44px] text-center"
                >
                  <input
                    type="checkbox"
                    checked={rows.length > 0 && selectedIds.size === rows.length}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-500"
                  />
                </th>
                <th
                  style={{ left: 44 }}
                  className="sticky top-0 z-40 border-b border-r border-slate-700 bg-slate-900 p-3 min-w-[44px] w-[44px] text-center"
                >
                  #
                </th>
                {visibleCols.map((col) => {
                  const isPinned = pinnedCols.includes(col.key);
                  const w = colWidths[col.key] ?? col.pxWidth;
                  return (
                    <th
                      key={col.key}
                      style={{
                        minWidth: w,
                        width: w,
                        ...(isPinned ? { left: pinnedOffsets[col.key] } : {}),
                      }}
                      className={`border-b border-r border-slate-700 px-3 py-3 text-left whitespace-nowrap ${
                        isPinned
                          ? 'sticky top-0 z-40 bg-slate-800 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.4)]'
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
                              ? 'bg-blue-500/20 text-blue-300 hover:bg-blue-500/30'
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
            <tbody className="divide-y divide-slate-200">
              {rows.map((row, rIdx) => {
                const isRowChecked = selectedIds.has(row.id);
                return (
                  <React.Fragment key={row.id}>
                    <tr className={isRowChecked ? 'bg-blue-50/50' : 'hover:bg-slate-50/80'}>
                      <td
                        style={{ left: 0 }}
                        className={`sticky z-10 border-r border-slate-200 p-2 text-center ${
                          isRowChecked ? 'bg-blue-50' : 'bg-white'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isRowChecked}
                          onChange={() => toggleSelect(row.id)}
                        />
                      </td>
                      <td
                        style={{ left: 44 }}
                        className={`sticky z-10 border-r border-slate-200 p-2 text-center font-mono text-xs text-slate-400 ${
                          isRowChecked ? 'bg-blue-50' : 'bg-white'
                        }`}
                      >
                        {rIdx + 1}
                      </td>
                      {visibleCols.map((col, cIdx) => {
                        const val = String(row[col.key] ?? '');
                        const isPinned = pinnedCols.includes(col.key);
                        const w = colWidths[col.key] ?? col.pxWidth;
                        const cellSelected = isCellSelected(rIdx, cIdx);
                        const cellBg = cellSelected
                          ? 'bg-blue-100/70 ring-1 ring-inset ring-blue-500'
                          : isPinned
                          ? isRowChecked
                            ? 'bg-blue-50'
                            : 'bg-white'
                          : '';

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
                            className={`border-r border-slate-200 p-0 ${cellBg} ${
                              isPinned
                                ? 'sticky z-10 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.12)]'
                                : ''
                            }`}
                          >
                            {col.key === 'action' ? (
                              <select
                                value={row.action}
                                onChange={(e) =>
                                  updateRow(row.id, { action: e.target.value as ActionType | '' })
                                }
                                className={`w-full px-2.5 py-2 font-bold outline-none ${ACTION_STYLES[row.action]}`}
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
                                className="w-full bg-transparent px-2.5 py-2 text-slate-700 outline-none focus:bg-blue-50"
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
                                className="w-full bg-transparent px-2.5 py-2 font-medium outline-none focus:bg-blue-50"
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
                                className="w-full bg-transparent px-2.5 py-2 outline-none focus:bg-blue-50"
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
                                className="w-full bg-transparent px-2.5 py-2 outline-none focus:bg-blue-50"
                              >
                                <option value=""></option>
                                <option value="Y">Y</option>
                                <option value="N">N</option>
                              </select>
                            ) : (
                              <input
                                value={val}
                                onChange={(e) => updateRow(row.id, { [col.key]: e.target.value })}
                                className="w-full bg-transparent px-2.5 py-2 text-slate-800 outline-none focus:bg-blue-50 select-text"
                              />
                            )}
                          </td>
                        );
                      })}
                    </tr>

                    {row.action === 'UPDATE' && (
                      <tr data-update-set-row="true" className="bg-amber-50/80">
                        <td
                          colSpan={visibleCols.length + 2}
                          className="border-b border-amber-200 px-4 py-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-amber-800">Row #{rIdx + 1} SET:</span>
                            <select
                              defaultValue=""
                              disabled={!row.table}
                              onChange={(e) => {
                                if (e.target.value) updateSetField(row.id, e.target.value, '');
                                e.target.value = '';
                              }}
                              className="rounded-md border border-amber-300 bg-white px-2 py-1 text-xs font-medium disabled:opacity-50"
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
                                className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-white px-2.5 py-1 shadow-xs"
                              >
                                <strong className="font-mono text-amber-900">{col} =</strong>
                                <input
                                  value={v}
                                  onChange={(e) => updateSetField(row.id, col, e.target.value)}
                                  placeholder="New value"
                                  className="w-28 border-b border-slate-300 px-1 outline-none focus:border-amber-600"
                                />
                                <button
                                  onClick={() => removeSetField(row.id, col)}
                                  className="font-bold text-rose-500 hover:text-rose-700"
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
        </div>
      </div>

      {/* Color Multiplier Modal */}
      {showColorModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl space-y-4 rounded-2xl bg-white p-6 shadow-xl">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Multiply Selected Vehicles with Colors
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Paste one color per line from Google Sheets or Excel (Tab or Comma separated):{' '}
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                  ColorCode [TAB] ColorDescription [TAB] ColorType [TAB] IsDefault [TAB] T1ImageUrl
                  [TAB] CDNPath
                </code>
              </p>
            </div>
            <textarea
              rows={7}
              value={colorPasteText}
              onChange={(e) => setColorPasteText(e.target.value)}
              placeholder={`PGK\tTank Exterior Paint\tM\tN\thttps://...\thttps://.../color_trim/...\nPW7\tBright White Clear-Coat\tL\tY\thttps://...\thttps://.../color_trim/...`}
              className="w-full rounded-xl border border-slate-200 p-3 font-mono text-xs outline-none focus:border-indigo-500"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowColorModal(false)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={handleMultiplyColors}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Generate Combinations
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}