'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  ArrowRightToLine,
  BookmarkCheck,
  Camera,
  ChevronDown,
  Copy,
  Crosshair,
  Filter,
  FilterX,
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

interface OpenDropdownState {
  r: number;
  c: number;
  rowId: string;
  colKey: keyof ColpRow;
  currentVal: string;
  left: number;
  width: number;
  top?: number;
  bottom?: number;
}

interface ColorMetaEntry {
  color_description: string;
  color_type: string;
}

type ColorDictionary = Record<string, ColorMetaEntry>;

type ColumnFilterMode = 'ALL' | 'IMAGE_ONLY' | TableName;
type RowTableFilterMode =
  | 'ALL'
  | 'fca_ore_color_lookup'
  | 'fca_ore_drivetype_lookup'
  | 'IMAGE_ONLY'
  | 'UNASSIGNED';

type NullableCellCoord = CellCoord | null;
type NullableOpenDropdown = OpenDropdownState | null;
type NullableTable = HTMLTableElement | null;
type NullableDiv = HTMLDivElement | null;
type NullableThead = HTMLTableSectionElement | null;

interface JumpSection {
  id: string;
  label: string;
  keys: string[];
}

const COLOR_DICT_STORAGE_KEY = 'colp_color_code_dictionary_v1';
const PINNED_COLS_STORAGE_KEY = 'colp_bulk_grid_pinned_cols_v1';
const PINNED_ROWS_STORAGE_KEY = 'colp_bulk_grid_pinned_rows_v1';
const DUPLICATE_MULTIPLIERS = Array.from({ length: 15 }, (_, i) => i + 1);

const JUMP_SECTIONS: JumpSection[] = [
  {
    id: 'core',
    label: 'Basic Info',
    keys: ['action', 'table', 'make', 'model', 'year', 'trim_desc'],
  },
  {
    id: 'specs',
    label: 'Specs & Price',
    keys: [
      'drive_type',
      'cab_style',
      'cab_style_name',
      'seating_capacity',
      'seating_name',
      'doors',
      'base_price',
    ],
  },
  {
    id: 'colors',
    label: 'Colors',
    keys: ['color_code', 'color_description', 'color_type', 'is_default', 'limit'],
  },
  {
    id: 'media',
    label: 'Image URLs',
    keys: ['customCdnPath', 't1ImageUrl'],
  },
];

const ACTION_STYLES: Record<ActionType | '', string> = {
  '': 'text-slate-400',
  INSERT: 'text-emerald-800',
  UPDATE: 'text-amber-800',
  DELETE: 'text-rose-800',
};

const SELECT_OPTIONS: Record<string, string[]> = {
  action: ['', 'INSERT', 'UPDATE', 'DELETE'],
  table: ['', 'fca_ore_color_lookup', 'fca_ore_drivetype_lookup'],
  make: ['', ...MAKES],
  color_type: ['', 'M', 'D', 'L'],
  is_default: ['', 'Y', 'N'],
};

const FIXED_WIDTH_COLS = new Set(['customCdnPath', 't1ImageUrl']);
const SELECT_COLS = new Set(['action', 'table', 'make', 'color_type', 'is_default']);

const formatBasePrice = (val: string) => val.replace(/\D/g, '');

function checkIsImageOnlyRow(row: ColpRow): boolean {
  const hasCdn = (row.customCdnPath?.trim() ?? '') !== '';
  const hasUrl = row.t1ImageUrl.trim() !== '';
  return !row.action && !row.table && (hasCdn || hasUrl);
}

function mergeRowsIntoColorDict(baseDict: ColorDictionary, rowList: ColpRow[]): ColorDictionary {
  let changed = false;
  const next: ColorDictionary = { ...baseDict };

  for (const r of rowList) {
    const code = r.color_code.trim().toUpperCase();
    if (!code) continue;
    const desc = r.color_description.trim();
    const cType = r.color_type.trim().toUpperCase();
    if (!desc && !cType) continue;

    const prev = next[code] || { color_description: '', color_type: '' };
    const mergedDesc = desc || prev.color_description;
    const mergedType = cType || prev.color_type;

    if (mergedDesc !== prev.color_description || mergedType !== prev.color_type) {
      next[code] = { color_description: mergedDesc, color_type: mergedType };
      changed = true;
    }
  }

  return changed ? next : baseDict;
}

export function BulkGrid({
  rows,
  setRows,
  enableImageExtraction,
  setEnableImageExtraction,
}: BulkGridProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [tableFilter, setTableFilter] = useState<ColumnFilterMode>('ALL');
  const [rowTableFilter, setRowTableFilter] = useState<RowTableFilterMode>('ALL');

  // Sticky / Pinned columns & rows state (persisted in localStorage)
  const [pinnedCols, setPinnedCols] = useState<string[]>([]);
  const [pinnedRowIds, setPinnedRowIds] = useState<string[]>([]);
  const [pinsLoaded, setPinsLoaded] = useState(false);

  // Viewport & header dimensions for responsive sticky sizing and row pinning
  const [viewportWidth, setViewportWidth] = useState<number>(1360);
  const [headerHeight, setHeaderHeight] = useState<number>(44);
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});

  // Learned Color Code -> { color_description, color_type } dictionary
  const [colorDict, setColorDict] = useState<ColorDictionary>({});
  const [dictLoaded, setDictLoaded] = useState(false);

  // Duplicate multiplier popover (x1 to x15)
  const [showDuplicateMenu, setShowDuplicateMenu] = useState(false);

  // Excel-style multi-cell selection state (r = actual index in `rows`, c = index in `visibleCols`)
  const [selAnchor, setSelAnchor] = useState<NullableCellCoord>(null);
  const [selFocus, setSelFocus] = useState<NullableCellCoord>(null);
  const [isDraggingSel, setIsDraggingSel] = useState(false);

  // Portaled dropdown menu state
  const [openDropdown, setOpenDropdown] = useState<NullableOpenDropdown>(null);

  // Horizontal scroll progress & active jump section
  const [scrollPercent, setScrollPercent] = useState(0);
  const [activeSection, setActiveSection] = useState<string>('core');

  const tableRef = useRef<NullableTable>(null);
  const theadRef = useRef<NullableThead>(null);
  const scrollRef = useRef<NullableDiv>(null);
  const dropdownMenuRef = useRef<NullableDiv>(null);
  const duplicateMenuRef = useRef<NullableDiv>(null);

  const isImageOnlyMode = tableFilter === 'IMAGE_ONLY';

  // Restore saved pinned columns & pinned rows on mount
  useEffect(() => {
    try {
      const savedCols = localStorage.getItem(PINNED_COLS_STORAGE_KEY);
      if (savedCols) {
        const parsedCols = JSON.parse(savedCols);
        if (Array.isArray(parsedCols)) {
          setPinnedCols(parsedCols.filter((k): k is string => typeof k === 'string'));
        }
      }

      const savedRowIds = localStorage.getItem(PINNED_ROWS_STORAGE_KEY);
      if (savedRowIds) {
        const parsedRowIds = JSON.parse(savedRowIds);
        if (Array.isArray(parsedRowIds)) {
          setPinnedRowIds(parsedRowIds.filter((id): id is string => typeof id === 'string'));
        }
      }
    } catch {
      // Ignore malformed storage
    } finally {
      setPinsLoaded(true);
    }
  }, []);

  // Persist pinned columns whenever updated
  useEffect(() => {
    if (!pinsLoaded) return;
    try {
      localStorage.setItem(PINNED_COLS_STORAGE_KEY, JSON.stringify(pinnedCols));
    } catch {
      // Ignore storage quota errors
    }
  }, [pinnedCols, pinsLoaded]);

  // Persist pinned rows whenever updated
  useEffect(() => {
    if (!pinsLoaded) return;
    try {
      localStorage.setItem(PINNED_ROWS_STORAGE_KEY, JSON.stringify(pinnedRowIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [pinnedRowIds, pinsLoaded]);

  // Prune pinned row IDs if those rows were deleted from the grid
  useEffect(() => {
    if (!pinsLoaded || pinnedRowIds.length === 0) return;
    const validIds = new Set(rows.map((r) => r.id));
    if (pinnedRowIds.some((id) => !validIds.has(id))) {
      setPinnedRowIds((prev) => prev.filter((id) => validIds.has(id)));
    }
  }, [rows, pinnedRowIds, pinsLoaded]);

  // Track grid container width & sticky thead height via ResizeObserver
  useEffect(() => {
    const container = scrollRef.current;
    const theadEl = theadRef.current;
    if (!container && !theadEl) return;

    const updateMetrics = () => {
      if (scrollRef.current) {
        setViewportWidth(scrollRef.current.clientWidth || 1360);
      }
      if (theadRef.current) {
        const h = Math.round(theadRef.current.getBoundingClientRect().height);
        if (h > 0) setHeaderHeight(h);
      }
    };

    updateMetrics();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateMetrics);
      if (container) ro.observe(container);
      if (theadEl) ro.observe(theadEl);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', updateMetrics);
    return () => window.removeEventListener('resize', updateMetrics);
  }, []);

  // Load saved Color Code dictionary and learn from any existing rows
  useEffect(() => {
    try {
      const raw = localStorage.getItem(COLOR_DICT_STORAGE_KEY);
      const parsed: ColorDictionary = raw ? JSON.parse(raw) : {};
      const merged = mergeRowsIntoColorDict(
        parsed && typeof parsed === 'object' ? parsed : {},
        rows
      );
      setColorDict(merged);
    } catch {
      setColorDict(mergeRowsIntoColorDict({}, rows));
    } finally {
      setDictLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist Color Code dictionary whenever updated
  useEffect(() => {
    if (!dictLoaded) return;
    try {
      localStorage.setItem(COLOR_DICT_STORAGE_KEY, JSON.stringify(colorDict));
    } catch {
      // Ignore storage quota errors
    }
  }, [colorDict, dictLoaded]);

  // Close Duplicate multiplier menu on outside click or Escape
  useEffect(() => {
    if (!showDuplicateMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (duplicateMenuRef.current && !duplicateMenuRef.current.contains(e.target as Node)) {
        setShowDuplicateMenu(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowDuplicateMenu(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showDuplicateMenu]);

  const recordColorEntry = useCallback(
    (rawCode: string, rawDesc?: string, rawType?: string) => {
      const code = rawCode.trim().toUpperCase();
      if (!code) return;
      const desc = (rawDesc ?? '').trim();
      const cType = (rawType ?? '').trim().toUpperCase();
      if (!desc && !cType) return;

      setColorDict((prev) => {
        const existing = prev[code] || { color_description: '', color_type: '' };
        const nextDesc = desc || existing.color_description;
        const nextType = cType || existing.color_type;
        if (nextDesc === existing.color_description && nextType === existing.color_type) {
          return prev;
        }
        return {
          ...prev,
          [code]: { color_description: nextDesc, color_type: nextType },
        };
      });
    },
    []
  );

  const lookupColorEntry = useCallback(
    (rawCode: string, currentRowsList: ColpRow[]): ColorMetaEntry | null => {
      const code = rawCode.trim().toUpperCase();
      if (!code) return null;

      if (colorDict[code] && (colorDict[code].color_description || colorDict[code].color_type)) {
        return colorDict[code];
      }

      let foundDesc = '';
      let foundType = '';
      for (const r of currentRowsList) {
        if (r.color_code.trim().toUpperCase() !== code) continue;
        if (!foundDesc && r.color_description.trim()) foundDesc = r.color_description.trim();
        if (!foundType && r.color_type.trim()) foundType = r.color_type.trim().toUpperCase();
        if (foundDesc && foundType) break;
      }

      if (foundDesc || foundType) {
        return { color_description: foundDesc, color_type: foundType };
      }
      return null;
    },
    [colorDict]
  );

  // Live row counts grouped by `table` column value
  const rowTableCounts = useMemo(() => {
    let colorCount = 0;
    let driveCount = 0;
    let imageOnlyCount = 0;
    let unassignedCount = 0;

    for (const r of rows) {
      if (r.table === 'fca_ore_color_lookup') {
        colorCount++;
      } else if (r.table === 'fca_ore_drivetype_lookup') {
        driveCount++;
      } else if (checkIsImageOnlyRow(r)) {
        imageOnlyCount++;
      } else {
        unassignedCount++;
      }
    }

    return {
      all: rows.length,
      color: colorCount,
      drive: driveCount,
      imageOnly: imageOnlyCount,
      unassigned: unassignedCount,
    };
  }, [rows]);

  // Filter rows by the `table` column value while preserving original `rows` index
  const filteredRowEntries = useMemo(() => {
    return rows
      .map((row, actualIdx) => ({ row, actualIdx }))
      .filter(({ row }) => {
        if (rowTableFilter === 'ALL') return true;
        if (rowTableFilter === 'fca_ore_color_lookup') {
          return row.table === 'fca_ore_color_lookup';
        }
        if (rowTableFilter === 'fca_ore_drivetype_lookup') {
          return row.table === 'fca_ore_drivetype_lookup';
        }
        if (rowTableFilter === 'IMAGE_ONLY') {
          return checkIsImageOnlyRow(row);
        }
        if (rowTableFilter === 'UNASSIGNED') {
          return row.table === '' && !checkIsImageOnlyRow(row);
        }
        return true;
      });
  }, [rows, rowTableFilter]);

  const visibleRowIdxSet = useMemo(() => {
    return new Set(filteredRowEntries.map((e) => e.actualIdx));
  }, [filteredRowEntries]);

  // Compute cumulative sticky top offsets for pinned rows (sitting directly under `thead`)
  const { pinnedRowTopOffsets, lastPinnedRowId, activePinnedRowCount } = useMemo(() => {
    const offsets: Record<string, number> = {};
    let currentTop = headerHeight;
    let lastId = '';
    let count = 0;

    for (const { row } of filteredRowEntries) {
      if (pinnedRowIds.includes(row.id)) {
        offsets[row.id] = currentTop;
        currentTop += rowHeights[row.id] ?? 39;
        lastId = row.id;
        count++;
      }
    }

    return {
      pinnedRowTopOffsets: offsets,
      lastPinnedRowId: lastId,
      activePinnedRowCount: count,
    };
  }, [filteredRowEntries, pinnedRowIds, headerHeight, rowHeights]);

  const handleApplyRowTableFilter = (mode: RowTableFilterMode) => {
    setRowTableFilter(mode);
    setSelAnchor(null);
    setSelFocus(null);
    setOpenDropdown(null);

    if (mode === 'fca_ore_color_lookup') {
      setTableFilter('fca_ore_color_lookup');
    } else if (mode === 'fca_ore_drivetype_lookup') {
      setTableFilter('fca_ore_drivetype_lookup');
    } else if (mode === 'IMAGE_ONLY') {
      setEnableImageExtraction(true);
      setTableFilter('IMAGE_ONLY');
    } else {
      setTableFilter('ALL');
    }
  };

  const handleClearFilters = () => {
    setOpenDropdown(null);
    setSelAnchor(null);
    setSelFocus(null);
    setRowTableFilter('ALL');
    setTableFilter('ALL');
  };

  const handleUnpinAll = () => {
    setOpenDropdown(null);
    setPinnedCols([]);
    setPinnedRowIds([]);
  };

  const handleToggleImageOnlyMode = () => {
    setOpenDropdown(null);
    if (isImageOnlyMode) {
      setTableFilter('ALL');
      if (rowTableFilter === 'IMAGE_ONLY') {
        setRowTableFilter('ALL');
      }
    } else {
      setEnableImageExtraction(true);
      setTableFilter('IMAGE_ONLY');
    }
  };

  const handleSelectColumnMode = (nextMode: ColumnFilterMode) => {
    setOpenDropdown(null);
    if (nextMode === 'IMAGE_ONLY') {
      setEnableImageExtraction(true);
    }
    setTableFilter(nextMode);
  };

  const visibleCols = useMemo(() => {
    if (tableFilter === 'IMAGE_ONLY') {
      return [
        {
          key: 'customCdnPath' as const,
          label: 'CDN Path',
          width: 'min-w-[360px] w-[360px]',
          pxWidth: 360,
        },
        {
          key: 'color_code' as const,
          label: 'Image Name',
          width: 'min-w-[200px] w-[200px]',
          pxWidth: 200,
        },
        {
          key: 't1ImageUrl' as const,
          label: 'T1 Image URL',
          width: 'min-w-[360px] w-[360px]',
          pxWidth: 360,
        },
      ];
    }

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

  const validImageRowsCount = useMemo(() => {
    return rows.filter(
      (r) => (r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== ''
    ).length;
  }, [rows]);

  const availableSections = useMemo(() => {
    const visibleKeySet = new Set(visibleCols.map((c) => c.key));
    return JUMP_SECTIONS.filter((sec) =>
      sec.keys.some((k) => visibleKeySet.has(k as keyof ColpRow))
    );
  }, [visibleCols]);

  // Active pinned columns (preserved in state even when Image-Only view hides them)
  const effectivePinnedCols = useMemo(() => {
    return isImageOnlyMode ? [] : pinnedCols;
  }, [isImageOnlyMode, pinnedCols]);

  // Calculate column widths AND keep EVERY pinned column sticky while guaranteeing >= 340px on the right for scrolling to the last columns
  const {
    colWidths,
    stickyLeftOffsets,
    totalFrozenWidth,
    lastFrozenColKey,
    activePinnedColCount,
  } = useMemo(() => {
    const rawWidths: Record<string, number> = {};
    for (const col of visibleCols) {
      if (FIXED_WIDTH_COLS.has(col.key)) {
        rawWidths[col.key] = isImageOnlyMode ? 420 : col.pxWidth;
        continue;
      }

      const headerWidth = Math.ceil(col.label.length * 8.5 + 56);
      let maxContentLen = 0;

      for (const row of rows) {
        const len = String(row[col.key] ?? '').length;
        if (len > maxContentLen) maxContentLen = len;
      }

      const contentWidth = Math.ceil(maxContentLen * 8.5 + 42);
      rawWidths[col.key] = Math.max(col.pxWidth, headerWidth, contentWidth);
    }

    const baseLeft = 100; // Checkbox (44px) + Row# & Pin (56px)
    const activePinnedVisible = visibleCols.filter((c) => effectivePinnedCols.includes(c.key));
    const totalNaturalPinnedW = activePinnedVisible.reduce(
      (sum, c) => sum + (rawWidths[c.key] ?? c.pxWidth),
      0
    );

    // Reserve at least 340px on the right so the last columns can always scroll into full view
    const maxAllowedPinnedArea = Math.max(240, viewportWidth - baseLeft - 340);
    const scaleRatio =
      totalNaturalPinnedW > maxAllowedPinnedArea && totalNaturalPinnedW > 0
        ? maxAllowedPinnedArea / totalNaturalPinnedW
        : 1;

    const finalWidths: Record<string, number> = { ...rawWidths };
    const offsets: Record<string, number> = {};
    let currentLeft = baseLeft;
    let lastKey = '';

    for (const col of visibleCols) {
      if (!effectivePinnedCols.includes(col.key)) continue;
      const naturalW = rawWidths[col.key] ?? col.pxWidth;
      const w = scaleRatio < 1 ? Math.max(82, Math.floor(naturalW * scaleRatio)) : naturalW;
      finalWidths[col.key] = w;
      offsets[col.key] = currentLeft;
      currentLeft += w;
      lastKey = col.key;
    }

    return {
      colWidths: finalWidths,
      stickyLeftOffsets: offsets,
      totalFrozenWidth: currentLeft,
      lastFrozenColKey: lastKey,
      activePinnedColCount: activePinnedVisible.length,
    };
  }, [visibleCols, effectivePinnedCols, rows, isImageOnlyMode, viewportWidth]);

  const togglePinColumn = (colKey: string) => {
    setOpenDropdown(null);
    setPinnedCols((prev) =>
      prev.includes(colKey) ? prev.filter((k) => k !== colKey) : [...prev, colKey]
    );
  };

  const togglePinRow = (rowId: string) => {
    setOpenDropdown(null);
    setPinnedRowIds((prev) =>
      prev.includes(rowId) ? prev.filter((id) => id !== rowId) : [...prev, rowId]
    );
  };

  const handlePinSelectedRows = () => {
    if (selectedIds.size === 0) return;
    const selectedList = Array.from(selectedIds);
    const allAlreadyPinned = selectedList.every((id) => pinnedRowIds.includes(id));

    if (allAlreadyPinned) {
      setPinnedRowIds((prev) => prev.filter((id) => !selectedIds.has(id)));
    } else {
      setPinnedRowIds((prev) => Array.from(new Set([...prev, ...selectedList])));
    }
  };

  // Smoothly scroll directly to a column section
  const jumpToSection = (section: JumpSection) => {
    setOpenDropdown(null);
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
        const targetLeft = Math.max(0, th.offsetLeft - totalFrozenWidth - 8);
        container.scrollTo({ left: targetLeft, behavior: 'smooth' });
        setActiveSection(section.id);
        return;
      }
    }
  };

  const scrollToLastColumn = () => {
    setOpenDropdown(null);
    const container = scrollRef.current;
    if (!container) return;
    container.scrollTo({ left: container.scrollWidth, behavior: 'smooth' });
  };

  const handleGridScroll = useCallback(() => {
    setOpenDropdown(null);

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
    const probeX = container.scrollLeft + totalFrozenWidth + 40;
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
  }, [availableSections, totalFrozenWidth]);

  useEffect(() => {
    handleGridScroll();
    window.addEventListener('resize', handleGridScroll);
    return () => window.removeEventListener('resize', handleGridScroll);
  }, [handleGridScroll, colWidths, visibleCols.length]);

  // Hold Shift + Mouse Wheel anywhere over the grid for horizontal panning
  const handleWheelPan = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.shiftKey || !scrollRef.current) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      scrollRef.current.scrollLeft += e.deltaY;
    }
  };

  // Open a portaled dropdown anchored to the clicked cell
  const triggerDropdownAtCell = (
    el: HTMLElement | null,
    r: number,
    c: number,
    row: ColpRow,
    colKey: keyof ColpRow
  ) => {
    if (!el) return;
    if (openDropdown && openDropdown.r === r && openDropdown.c === c) {
      setOpenDropdown(null);
      return;
    }

    const rect = el.getBoundingClientRect();
    const estimatedHeight = 220;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < estimatedHeight && rect.top > estimatedHeight;

    setOpenDropdown({
      r,
      c,
      rowId: row.id,
      colKey,
      currentVal: String(row[colKey] ?? ''),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 160) - 8)),
      width: Math.max(rect.width, 130),
      ...(openUpward
        ? { bottom: window.innerHeight - rect.top + 2 }
        : { top: rect.bottom + 2 }),
    });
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

  const selectedCellCount = useMemo(() => {
    if (!selRange) return 0;
    let visibleRowsInRange = 0;
    for (let r = selRange.minR; r <= selRange.maxR; r++) {
      if (visibleRowIdxSet.has(r)) visibleRowsInRange++;
    }
    return visibleRowsInRange * (selRange.maxC - selRange.minC + 1);
  }, [selRange, visibleRowIdxSet]);

  useEffect(() => {
    const handleMouseUp = () => setIsDraggingSel(false);
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, []);

  // Close portaled dropdown when clicking outside both the table and the portaled menu
  useEffect(() => {
    if (!openDropdown) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (dropdownMenuRef.current && dropdownMenuRef.current.contains(target)) {
        return;
      }
      if (tableRef.current && tableRef.current.contains(target)) {
        return;
      }
      setOpenDropdown(null);
    };
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [openDropdown]);

  const assignCellValue = useCallback(
    (updated: ColpRow, key: keyof ColpRow, clean: string, allRowsSnapshot: ColpRow[]) => {
      if (key === 'action') {
        const upper = clean.toUpperCase();
        if (upper === '' || upper === 'INSERT' || upper === 'UPDATE' || upper === 'DELETE') {
          updated.action = upper as ActionType | '';
        }
      } else if (key === 'table') {
        const lower = clean.toLowerCase();
        if (lower === '') {
          updated.table = '';
        } else if (lower === 'fca_ore_color_lookup' || lower === 'color') {
          updated.table = 'fca_ore_color_lookup';
        } else if (lower === 'fca_ore_drivetype_lookup' || lower === 'drivetype') {
          updated.table = 'fca_ore_drivetype_lookup';
        }
      } else if (key === 'make') {
        const upper = clean.toUpperCase();
        if (upper === '') {
          updated.make = '';
        } else if (MAKES.includes(upper)) {
          updated.make = upper;
        } else if (upper.includes('ALFA')) {
          updated.make = 'ALFA ROMEO';
        }
      } else if (key === 'color_type') {
        const upper = clean.toUpperCase();
        if (upper === '' || ['M', 'D', 'L'].includes(upper)) {
          updated.color_type = upper;
        }
      } else if (key === 'is_default') {
        const upper = clean.toUpperCase();
        if (upper === '') {
          updated.is_default = '';
        } else if (upper === 'Y' || upper === 'YES' || upper === '1' || upper === 'TRUE') {
          updated.is_default = 'Y';
        } else if (upper === 'N' || upper === 'NO' || upper === '0' || upper === 'FALSE') {
          updated.is_default = 'N';
        }
      } else if (key === 'base_price') {
        updated.base_price = formatBasePrice(clean);
      } else if (key === 'color_code') {
        updated.color_code = clean;
        if (!isImageOnlyMode && clean.trim() !== '') {
          const matched = lookupColorEntry(clean, allRowsSnapshot);
          if (matched) {
            if (matched.color_description) {
              updated.color_description = matched.color_description;
            }
            if (matched.color_type) {
              updated.color_type = matched.color_type;
            }
          }
        }
      } else if (key !== 'updateSet' && key !== 'id') {
        (updated as unknown as Record<string, unknown>)[key] = clean;
      }
    },
    [isImageOnlyMode, lookupColorEntry]
  );

  const applyPasteData = useCallback(
    (raw: string, startActualRowIdx: number, startColIdx: number) => {
      const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const lines = normalized.split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

      const isSingleValue = lines.length === 1 && !lines[0].includes('\t');

      if (isSingleValue && selRange && selectedCellCount > 1) {
        const clean = lines[0].trim();
        setRows((prev) => {
          const next = [...prev];
          for (let r = selRange.minR; r <= selRange.maxR; r++) {
            if (!visibleRowIdxSet.has(r) || !next[r]) continue;
            const updated = { ...next[r] };
            for (let c = selRange.minC; c <= selRange.maxC; c++) {
              const colDef = visibleCols[c];
              if (!colDef) continue;
              assignCellValue(updated, colDef.key, clean, prev);
            }
            next[r] = updated;
          }
          setColorDict((d) => mergeRowsIntoColorDict(d, next));
          return next;
        });
        return;
      }

      const startVisiblePos = filteredRowEntries.findIndex(
        (e) => e.actualIdx === startActualRowIdx
      );

      setRows((prev) => {
        const next = [...prev];
        lines.forEach((line, rOffset) => {
          const cells = line.split('\t');
          const visibleEntry =
            startVisiblePos !== -1 ? filteredRowEntries[startVisiblePos + rOffset] : undefined;

          if (visibleEntry && next[visibleEntry.actualIdx]) {
            const updated = { ...next[visibleEntry.actualIdx] };
            cells.forEach((cellVal, cOffset) => {
              const colDef = visibleCols[startColIdx + cOffset];
              if (!colDef) return;
              assignCellValue(updated, colDef.key, cellVal.trim(), next);
            });
            next[visibleEntry.actualIdx] = updated;
          } else {
            const created = createEmptyRow();
            if (
              rowTableFilter === 'fca_ore_color_lookup' ||
              rowTableFilter === 'fca_ore_drivetype_lookup'
            ) {
              created.table = rowTableFilter;
            }
            cells.forEach((cellVal, cOffset) => {
              const colDef = visibleCols[startColIdx + cOffset];
              if (!colDef) return;
              assignCellValue(created, colDef.key, cellVal.trim(), next);
            });
            next.push(created);
          }
        });
        setColorDict((d) => mergeRowsIntoColorDict(d, next));
        return next;
      });
    },
    [
      selRange,
      selectedCellCount,
      visibleRowIdxSet,
      filteredRowEntries,
      rowTableFilter,
      visibleCols,
      setRows,
      assignCellValue,
    ]
  );

  // Global Ctrl+C & Delete/Backspace for selected visible cells
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!selRange) return;

      const active = document.activeElement as HTMLElement | null;
      const isOutsideTable =
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        tableRef.current &&
        !tableRef.current.contains(active);

      if (isOutsideTable) return;
      if (active && active.closest('tr[data-update-set-row="true"]')) return;

      const inputEl = active as HTMLInputElement | HTMLTextAreaElement | null;
      const isTextInput =
        inputEl && (inputEl.tagName === 'INPUT' || inputEl.tagName === 'TEXTAREA');

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const isTextHighlighted =
          isTextInput &&
          inputEl.selectionStart !== null &&
          inputEl.selectionEnd !== null &&
          inputEl.selectionStart !== inputEl.selectionEnd;

        if (selectedCellCount === 1 && isTextHighlighted) return;

        e.preventDefault();
        const lines: string[] = [];
        for (let r = selRange.minR; r <= selRange.maxR; r++) {
          if (!visibleRowIdxSet.has(r)) continue;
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
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && (!isTextInput || selectedCellCount > 1)) {
        e.preventDefault();
        setOpenDropdown(null);
        setRows((prev) => {
          const next = [...prev];
          for (let r = selRange.minR; r <= selRange.maxR; r++) {
            if (!visibleRowIdxSet.has(r) || !next[r]) continue;
            const updated = { ...next[r] };
            for (let c = selRange.minC; c <= selRange.maxC; c++) {
              const colDef = visibleCols[c];
              if (!colDef) continue;
              assignCellValue(updated, colDef.key, '', prev);
            }
            next[r] = updated;
          }
          return next;
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selRange, selectedCellCount, visibleRowIdxSet, rows, visibleCols, setRows, assignCellValue]);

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
        targetCol &&
        (SELECT_COLS.has(targetCol.key) ||
          targetCol.key === 'base_price' ||
          targetCol.key === 'color_code');

      if (
        selectedCellCount > 1 ||
        isMultiLineOrTab ||
        isSpecialSingleCell ||
        active?.tagName !== 'INPUT'
      ) {
        e.preventDefault();
        setOpenDropdown(null);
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

    setRows((prev) => {
      const targetRow = prev.find((r) => r.id === id);
      if (!targetRow) return prev;

      const effectivePatch: Partial<ColpRow> = { ...patch };

      if (typeof patch.color_code === 'string' && !isImageOnlyMode) {
        const cleanCode = patch.color_code.trim();
        if (cleanCode !== '') {
          const matched = lookupColorEntry(cleanCode, prev);
          if (matched) {
            if (matched.color_description) {
              effectivePatch.color_description = matched.color_description;
            }
            if (matched.color_type) {
              effectivePatch.color_type = matched.color_type;
            }
          } else if (targetRow.color_description.trim() || targetRow.color_type.trim()) {
            recordColorEntry(cleanCode, targetRow.color_description, targetRow.color_type);
          }
        }
      }

      const activeCode = (
        typeof effectivePatch.color_code === 'string'
          ? effectivePatch.color_code
          : targetRow.color_code
      )
        .trim()
        .toUpperCase();

      const nextDesc =
        typeof effectivePatch.color_description === 'string'
          ? effectivePatch.color_description
          : targetRow.color_description;

      const nextType =
        typeof effectivePatch.color_type === 'string'
          ? effectivePatch.color_type
          : targetRow.color_type;

      const editedDescOrType =
        typeof patch.color_description === 'string' || typeof patch.color_type === 'string';

      if (activeCode && editedDescOrType) {
        recordColorEntry(activeCode, nextDesc, nextType);
      }

      return prev.map((r) => {
        if (r.id === id) {
          return { ...r, ...effectivePatch };
        }
        if (
          activeCode &&
          editedDescOrType &&
          r.color_code.trim().toUpperCase() === activeCode
        ) {
          return {
            ...r,
            color_description:
              !r.color_description.trim() && nextDesc.trim()
                ? nextDesc.trim()
                : r.color_description,
            color_type:
              !r.color_type.trim() && nextType.trim()
                ? nextType.trim().toUpperCase()
                : r.color_type,
          };
        }
        return r;
      });
    });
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

  const allFilteredSelected =
    filteredRowEntries.length > 0 &&
    filteredRowEntries.every(({ row }) => selectedIds.has(row.id));

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredRowEntries.forEach(({ row }) => next.delete(row.id));
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        filteredRowEntries.forEach(({ row }) => next.add(row.id));
        return next;
      });
    }
  };

  const handleAddRows = (count: number) => {
    const prefilledTable: TableName | '' =
      rowTableFilter === 'fca_ore_color_lookup' || rowTableFilter === 'fca_ore_drivetype_lookup'
        ? rowTableFilter
        : '';
    const added = Array.from({ length: count }, () => ({
      ...createEmptyRow(),
      table: prefilledTable,
    }));
    setRows((prev) => [...prev, ...added]);
  };

  const handleDuplicateSelected = (multiplier = 1) => {
    const count = Math.max(1, Math.min(15, multiplier));
    const visibleFilteredRows = filteredRowEntries.map((e) => e.row);
    const targets =
      selectedIds.size > 0
        ? rows.filter((r) => selectedIds.has(r.id))
        : visibleFilteredRows;

    if (targets.length === 0) return;

    const clones: ColpRow[] = [];
    for (let i = 0; i < count; i++) {
      for (const r of targets) {
        clones.push({
          ...r,
          id: getNextRowId(),
          updateSet: { ...r.updateSet },
        });
      }
    }

    setRows((prev) => [...prev, ...clones]);
    setShowDuplicateMenu(false);
  };

  const activeColLabel = selAnchor ? visibleCols[selAnchor.c]?.label || '' : '';
  const learnedColorCount = Object.keys(colorDict).length;
  const duplicateTargetCount =
    selectedIds.size > 0 ? selectedIds.size : filteredRowEntries.length;

  const totalPinnedItems = pinnedCols.length + pinnedRowIds.length;
  const hasActiveFilter = rowTableFilter !== 'ALL' || tableFilter !== 'ALL';
  const selectedAllPinned =
    selectedIds.size > 0 && Array.from(selectedIds).every((id) => pinnedRowIds.includes(id));

  const tableFilterPills: {
    id: RowTableFilterMode;
    label: string;
    count: number;
    accent: string;
  }[] = [
    {
      id: 'ALL',
      label: 'All Rows',
      count: rowTableCounts.all,
      accent: 'bg-slate-900 text-white border-slate-900',
    },
    {
      id: 'fca_ore_color_lookup',
      label: 'fca_ore_color_lookup',
      count: rowTableCounts.color,
      accent: 'bg-indigo-600 text-white border-indigo-600',
    },
    {
      id: 'fca_ore_drivetype_lookup',
      label: 'fca_ore_drivetype_lookup',
      count: rowTableCounts.drive,
      accent: 'bg-violet-600 text-white border-violet-600',
    },
    {
      id: 'IMAGE_ONLY',
      label: 'Image Only',
      count: rowTableCounts.imageOnly,
      accent: 'bg-cyan-600 text-white border-cyan-600',
    },
    {
      id: 'UNASSIGNED',
      label: 'No Table (Blank)',
      count: rowTableCounts.unassigned,
      accent: 'bg-amber-600 text-white border-amber-600',
    },
  ];

  return (
    <section className="space-y-2.5">
      {/* Grid Action Toolbar */}
      <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-300 bg-white px-3 py-2 shadow-md shadow-slate-300/40">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs shadow-xs">
            <Layers className="h-3.5 w-3.5 text-indigo-600" />
            <select
              value={tableFilter}
              onChange={(e) => handleSelectColumnMode(e.target.value as ColumnFilterMode)}
              className="bg-transparent font-semibold text-slate-800 outline-none"
              title="Choose which columns to display"
            >
              <option value="ALL">All Columns (Sheet Order)</option>
              <option value="fca_ore_color_lookup">Color Table Columns</option>
              <option value="fca_ore_drivetype_lookup">DriveType Table Columns</option>
              <option value="IMAGE_ONLY">Image Columns Only</option>
            </select>
          </div>

          <button
            onClick={() => handleAddRows(1)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700"
          >
            <Plus className="h-3.5 w-3.5" /> {isImageOnlyMode ? 'Add Image Row' : 'Add Row'}
          </button>

          <button
            onClick={() => handleAddRows(5)}
            className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 transition hover:border-indigo-300 hover:bg-indigo-100"
            title="Append 5 empty rows at once"
          >
            +5
          </button>

          {/* Split Duplicate Button with x1 to x15 Multiplier Menu */}
          <div ref={duplicateMenuRef} className="relative inline-flex rounded-xl shadow-xs">
            <button
              type="button"
              onClick={() => handleDuplicateSelected(1)}
              title="Duplicate selected row(s) once (x1)"
              className="inline-flex items-center gap-1.5 rounded-l-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-700"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>Duplicate {selectedIds.size > 0 ? `(${selectedIds.size})` : 'Visible'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowDuplicateMenu((v) => !v)}
              title="Choose duplicate count (x1 to x15)"
              className={`inline-flex items-center gap-0.5 rounded-r-xl border border-l-0 px-2 py-1.5 text-xs font-bold transition ${
                showDuplicateMenu
                  ? 'border-indigo-500 bg-indigo-600 text-white'
                  : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700'
              }`}
            >
              <span className="font-mono text-[10px]">x1..15</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {showDuplicateMenu && (
              <div className="absolute left-0 top-full z-50 mt-1.5 w-56 rounded-2xl border-2 border-indigo-300 bg-white p-2.5 shadow-2xl shadow-slate-950/25">
                <div className="mb-2 flex items-center justify-between border-b border-slate-200 pb-1.5 px-1">
                  <span className="text-[11px] font-bold text-slate-800">
                    Duplicate {duplicateTargetCount} row{duplicateTargetCount === 1 ? '' : 's'}
                  </span>
                  <span className="font-mono text-[10px] font-bold text-indigo-600">x1 – x15</span>
                </div>

                <div className="grid grid-cols-5 gap-1">
                  {DUPLICATE_MULTIPLIERS.map((mult) => (
                    <button
                      key={mult}
                      type="button"
                      onClick={() => handleDuplicateSelected(mult)}
                      title={`Duplicate ${duplicateTargetCount} row(s) ${mult} time${
                        mult === 1 ? '' : 's'
                      } (+${duplicateTargetCount * mult} rows)`}
                      className="rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-center font-mono text-xs font-bold text-slate-800 transition hover:border-indigo-500 hover:bg-indigo-600 hover:text-white"
                    >
                      x{mult}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Pin / Unpin Checked Rows */}
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={handlePinSelectedRows}
              title={
                selectedAllPinned
                  ? 'Unpin selected rows'
                  : 'Pin selected rows to top of grid while scrolling'
              }
              className="inline-flex items-center gap-1 rounded-xl border border-indigo-300 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100"
            >
              <Pin className={`h-3.5 w-3.5 ${selectedAllPinned ? 'fill-current' : ''}`} />
              <span>
                {selectedAllPinned
                  ? `Unpin Rows (${selectedIds.size})`
                  : `Pin Rows (${selectedIds.size})`}
              </span>
            </button>
          )}

          <button
            onClick={() => {
              setOpenDropdown(null);
              if (selectedIds.size > 0) {
                setRows((p) => {
                  const remaining = p.filter((r) => !selectedIds.has(r.id));
                  return remaining.length > 0 ? remaining : [createEmptyRow()];
                });
                setSelectedIds(new Set());
              } else if (rowTableFilter !== 'ALL') {
                const visibleIds = new Set(filteredRowEntries.map((e) => e.row.id));
                setRows((p) => {
                  const remaining = p.filter((r) => !visibleIds.has(r.id));
                  return remaining.length > 0 ? remaining : [createEmptyRow()];
                });
                setRowTableFilter('ALL');
                setTableFilter('ALL');
              } else {
                setRows([createEmptyRow()]);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {selectedIds.size > 0
              ? `Delete (${selectedIds.size})`
              : rowTableFilter !== 'ALL'
              ? `Clear Filtered (${filteredRowEntries.length})`
              : 'Clear'}
          </button>

          {/* Image URL Columns Toggle (for Mixed Queries + Images) */}
          {!isImageOnlyMode && (
            <label
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                enableImageExtraction
                  ? 'border-cyan-500 bg-cyan-50 text-cyan-900 shadow-xs'
                  : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
              title="Unlock CDN Path & T1 Image URL columns for Vehicle Images tab"
            >
              <input
                type="checkbox"
                checked={enableImageExtraction}
                onChange={(e) => setEnableImageExtraction(e.target.checked)}
                className="rounded border-slate-400 accent-cyan-600"
              />
              <ImageDown className="h-3.5 w-3.5 text-cyan-600" />
              <span>Include Image URLs</span>
            </label>
          )}

          {/* Dedicated Image-Only Extraction Mode Button */}
          <button
            type="button"
            onClick={handleToggleImageOnlyMode}
            title={
              isImageOnlyMode
                ? 'Switch back to All Columns (SQL + Images)'
                : 'Switch to Image-Only Grid (CDN Path, Image Name & T1 URL only, no SQL)'
            }
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
              isImageOnlyMode
                ? 'bg-gradient-to-r from-cyan-600 to-blue-600 border-cyan-500 text-white shadow-sm shadow-cyan-500/25'
                : 'border-cyan-300 bg-cyan-50/80 text-cyan-900 hover:bg-cyan-100'
            }`}
          >
            <Camera className="h-3.5 w-3.5" />
            <span>{isImageOnlyMode ? 'Exit Image Only' : 'Image Only'}</span>
          </button>

          {/* Dedicated Unpin All Button */}
          <button
            type="button"
            disabled={totalPinnedItems === 0}
            onClick={handleUnpinAll}
            title="Unpin all pinned columns and pinned rows"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
              totalPinnedItems > 0
                ? 'border-amber-400 bg-amber-50 text-amber-900 shadow-xs hover:bg-amber-100'
                : 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
            }`}
          >
            <PinOff className="h-3.5 w-3.5" />
            <span>Unpin All{totalPinnedItems > 0 ? ` (${totalPinnedItems})` : ''}</span>
          </button>

          {/* Dedicated Clear Filter Button */}
          <button
            type="button"
            disabled={!hasActiveFilter}
            onClick={handleClearFilters}
            title="Reset Table row filter and column view filter to show everything"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
              hasActiveFilter
                ? 'border-indigo-400 bg-indigo-50 text-indigo-900 shadow-xs hover:bg-indigo-100'
                : 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400'
            }`}
          >
            <FilterX className="h-3.5 w-3.5" />
            <span>Clear Filter</span>
          </button>
        </div>

        {/* Section Jump Pills + Last Column Jump */}
        {!isImageOnlyMode && (
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/90 p-1">
            <span className="hidden items-center gap-1 px-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 2xl:inline-flex">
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
                  className={`rounded-lg px-2 py-1 text-[11px] font-bold transition-all ${
                    isActive
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  {sec.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={scrollToLastColumn}
              title="Scroll horizontally to the last column on the right"
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold text-indigo-700 transition hover:bg-white hover:text-indigo-900"
            >
              <span>End</span>
              <ArrowRightToLine className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* Filter Rows by `Table` Column Value Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300/90 bg-white/95 px-3.5 py-1.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            <Filter className="h-3.5 w-3.5 text-indigo-600" />
            Filter by Table:
          </span>

          {tableFilterPills.map((pill) => {
            const isSelected = rowTableFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => handleApplyRowTableFilter(pill.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                  isSelected
                    ? `${pill.accent} shadow-xs`
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                }`}
              >
                <span className={pill.id.startsWith('fca_') ? 'font-mono text-[11px]' : ''}>
                  {pill.label}
                </span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] font-bold ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        <span className="font-mono text-[11px] font-semibold text-slate-500">
          Showing {filteredRowEntries.length} of {rows.length} row(s)
        </span>
      </div>

      {/* Image-Only Mode Banner */}
      {isImageOnlyMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-300 bg-cyan-50/90 px-4 py-2 text-xs text-cyan-950">
          <span>
            <strong>Image-Only Mode:</strong> Enter or paste <strong>CDN Path</strong>,{' '}
            <strong>Image Name</strong>, and <strong>T1 Image URL</strong> rows below—no SQL
            queries will be generated, and you can download them in the{' '}
            <strong>Vehicle Images</strong> tab.
          </span>
          <span className="font-mono text-[11px] font-bold text-cyan-800">
            {validImageRowsCount} image(s) queued
          </span>
        </div>
      )}

      {/* Main Grid Card */}
      <div className="isolate relative z-0 overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-xl shadow-slate-300/40">
        {/* Horizontal Scroll Progress Rail */}
        <div className="h-1 w-full bg-slate-200">
          <div
            style={{ width: `${Math.max(12, scrollPercent)}%` }}
            className="h-full bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-400 transition-all duration-100"
          />
        </div>

        {/* Scrollable Grid Canvas (viewport-fitted so sticky thead & pinned rows stay visible) */}
        <div
          ref={scrollRef}
          onScroll={handleGridScroll}
          onWheel={handleWheelPan}
          className="studio-dot-grid overflow-auto min-h-[260px] max-h-[calc(100vh-295px)]"
        >
          <table
            ref={tableRef}
            className="w-max min-w-full border-separate border-spacing-0 bg-white text-sm select-none shadow-xs"
          >
            <thead
              ref={theadRef}
              className="sticky top-0 z-40 bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-100"
            >
              <tr>
                <th
                  style={{ left: 0 }}
                  className="sticky top-0 z-50 border-b-2 border-r border-slate-700 bg-slate-900 p-3 min-w-[44px] w-[44px] text-center"
                >
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAll}
                    className="rounded border-slate-400 accent-indigo-500"
                  />
                </th>
                <th
                  style={{ left: 44 }}
                  className={`sticky top-0 z-50 border-b-2 bg-slate-900 px-2 py-3 min-w-[56px] w-[56px] text-center text-slate-300 ${
                    activePinnedColCount === 0
                      ? 'border-r-2 border-r-slate-600'
                      : 'border-r border-slate-700'
                  }`}
                >
                  #
                </th>
                {visibleCols.map((col) => {
                  const isPinned = effectivePinnedCols.includes(col.key);
                  const isLastFrozen = isPinned && col.key === lastFrozenColKey;
                  const w = colWidths[col.key] ?? col.pxWidth;
                  return (
                    <th
                      key={col.key}
                      data-col-key={col.key}
                      style={{
                        minWidth: w,
                        width: w,
                        maxWidth: isPinned ? w : undefined,
                        ...(isPinned ? { left: stickyLeftOffsets[col.key] } : {}),
                      }}
                      className={`sticky top-0 border-b-2 px-3 py-3 text-left whitespace-nowrap ${
                        isPinned
                          ? `z-50 bg-indigo-950 text-cyan-200 ${
                              isLastFrozen
                                ? 'border-r-2 border-r-cyan-400 shadow-[4px_0_10px_-2px_rgba(0,0,0,0.45)]'
                                : 'border-r border-indigo-800'
                            }`
                          : 'z-40 border-r border-slate-700 bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5 overflow-hidden">
                        <span className="truncate" title={col.label}>
                          {col.label}
                        </span>
                        {!isImageOnlyMode && (
                          <button
                            type="button"
                            onClick={() => togglePinColumn(col.key)}
                            title={isPinned ? 'Unpin column' : 'Pin column to left'}
                            className={`shrink-0 rounded p-1 transition ${
                              isPinned
                                ? 'bg-cyan-400/20 text-cyan-300 hover:bg-cyan-400/35'
                                : 'text-slate-400 hover:bg-slate-700 hover:text-white'
                            }`}
                          >
                            <Pin className={`h-3.5 w-3.5 ${isPinned ? 'fill-current' : ''}`} />
                          </button>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {filteredRowEntries.length === 0 ? (
                <tr>
                  <td
                    colSpan={visibleCols.length + 2}
                    className="border-b border-slate-300 px-6 py-12 text-center text-xs text-slate-500"
                  >
                    No rows match the selected <strong>Table</strong> filter. Click{' '}
                    <button
                      type="button"
                      onClick={handleClearFilters}
                      className="font-bold text-indigo-600 underline hover:text-indigo-800"
                    >
                      Clear Filter
                    </button>{' '}
                    or click <strong>+ Add Row</strong> to create one.
                  </td>
                </tr>
              ) : (
                filteredRowEntries.map(({ row, actualIdx }, displayIdx) => {
                  const isRowChecked = selectedIds.has(row.id);
                  const isRowPinned = pinnedRowTopOffsets[row.id] !== undefined;
                  const pinnedRowTop = pinnedRowTopOffsets[row.id];
                  const isLastPinnedRow = isRowPinned && row.id === lastPinnedRowId;
                  const isEven = displayIdx % 2 === 1;

                  // Detect when Trim name changes from the previous row to draw a crisp dark divider line
                  const prevRow =
                    displayIdx > 0 ? filteredRowEntries[displayIdx - 1].row : null;
                  const currTrim = row.trim_desc.trim().toLowerCase();
                  const prevTrim = prevRow ? prevRow.trim_desc.trim().toLowerCase() : '';
                  const isTrimChange =
                    !isImageOnlyMode &&
                    displayIdx > 0 &&
                    currTrim !== '' &&
                    currTrim !== prevTrim;

                  const trimDividerClass =
                    isTrimChange && !isRowPinned ? 'border-t-2 border-t-slate-800' : '';

                  const rowBaseBg = isRowChecked
                    ? 'bg-sky-50'
                    : isRowPinned
                    ? 'bg-indigo-50'
                    : isEven
                    ? 'bg-slate-100 hover:bg-indigo-50/60'
                    : 'bg-white hover:bg-indigo-50/60';

                  const stickyBaseBg = isRowChecked
                    ? 'bg-sky-100'
                    : isRowPinned
                    ? 'bg-indigo-100'
                    : isEven
                    ? 'bg-slate-100'
                    : 'bg-white';

                  const rowBottomBorder = isLastPinnedRow
                    ? 'border-b-2 border-b-indigo-400 shadow-[0_4px_10px_-2px_rgba(15,23,42,0.18)]'
                    : 'border-b border-slate-300';

                  const isImageOnlyRow = checkIsImageOnlyRow(row);

                  return (
                    <React.Fragment key={row.id}>
                      <tr
                        ref={(el) => {
                          if (el && isRowPinned) {
                            const h = Math.round(el.getBoundingClientRect().height);
                            if (h > 0 && rowHeights[row.id] !== h) {
                              setRowHeights((prev) => ({ ...prev, [row.id]: h }));
                            }
                          }
                        }}
                        className={`transition-colors ${rowBaseBg}`}
                      >
                        <td
                          style={{
                            left: 0,
                            ...(isRowPinned ? { top: pinnedRowTop } : {}),
                          }}
                          className={`sticky ${
                            isRowPinned ? 'z-30' : 'z-20'
                          } ${trimDividerClass} ${rowBottomBorder} border-r border-slate-300 p-2 text-center ${stickyBaseBg} ${
                            isRowChecked
                              ? 'border-l-4 border-l-sky-500'
                              : isRowPinned
                              ? 'border-l-4 border-l-indigo-500'
                              : ''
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
                          style={{
                            left: 44,
                            ...(isRowPinned ? { top: pinnedRowTop } : {}),
                          }}
                          className={`sticky ${
                            isRowPinned ? 'z-30' : 'z-20'
                          } ${trimDividerClass} ${rowBottomBorder} px-1.5 py-2 text-center font-mono text-xs font-bold ${stickyBaseBg} ${
                            activePinnedColCount === 0
                              ? 'border-r-2 border-r-slate-300'
                              : 'border-r border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-center gap-1">
                            <span
                              className={
                                isRowPinned ? 'text-indigo-800 font-extrabold' : 'text-slate-500'
                              }
                            >
                              {actualIdx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => togglePinRow(row.id)}
                              title={isRowPinned ? 'Unpin row' : 'Pin row to top'}
                              className={`rounded p-0.5 transition ${
                                isRowPinned
                                  ? 'bg-indigo-600 text-white shadow-2xs'
                                  : 'text-slate-300 hover:bg-slate-200 hover:text-slate-700'
                              }`}
                            >
                              <Pin className={`h-3 w-3 ${isRowPinned ? 'fill-current' : ''}`} />
                            </button>
                          </div>
                        </td>
                        {visibleCols.map((col, cIdx) => {
                          const val = String(row[col.key] ?? '');
                          const isFrozenCol = effectivePinnedCols.includes(col.key);
                          const isLastFrozenCol = isFrozenCol && col.key === lastFrozenColKey;
                          const w = colWidths[col.key] ?? col.pxWidth;
                          const cellSelected = isCellSelected(actualIdx, cIdx);
                          const anchor = isAnchorCell(actualIdx, cIdx);
                          const isSelectCol = SELECT_COLS.has(col.key);
                          const isDropdownOpen =
                            openDropdown?.r === actualIdx && openDropdown?.c === cIdx;

                          let cellHighlight = '';
                          if (cellSelected && selectedCellCount > 1) {
                            cellHighlight = anchor
                              ? 'bg-violet-300 ring-2 ring-inset ring-violet-700 text-violet-950 font-semibold'
                              : 'bg-violet-200 ring-1 ring-inset ring-violet-500 text-violet-950 font-medium';
                          } else if (cellSelected) {
                            cellHighlight = 'bg-indigo-100 ring-2 ring-inset ring-indigo-600';
                          } else if (isFrozenCol || isRowPinned) {
                            cellHighlight = stickyBaseBg;
                          }

                          const dropdownTextStyle =
                            col.key === 'action'
                              ? cellSelected && selectedCellCount > 1
                                ? 'text-violet-950 font-bold'
                                : `${ACTION_STYLES[row.action]} font-bold`
                              : col.key === 'make'
                              ? 'font-semibold text-slate-900'
                              : 'font-medium text-slate-800';

                          const actionChipBg =
                            col.key === 'action' && !cellSelected && row.action
                              ? row.action === 'INSERT'
                                ? 'bg-emerald-100 px-1.5 py-0.5 rounded'
                                : row.action === 'UPDATE'
                                ? 'bg-amber-100 px-1.5 py-0.5 rounded'
                                : 'bg-rose-100 px-1.5 py-0.5 rounded'
                              : '';

                          const stickyCellZ =
                            isFrozenCol && isRowPinned
                              ? 'sticky z-30'
                              : isFrozenCol || isRowPinned
                              ? 'sticky z-20'
                              : 'relative';

                          return (
                            <td
                              key={col.key}
                              style={{
                                minWidth: w,
                                width: w,
                                maxWidth: isFrozenCol ? w : undefined,
                                ...(isFrozenCol ? { left: stickyLeftOffsets[col.key] } : {}),
                                ...(isRowPinned ? { top: pinnedRowTop } : {}),
                              }}
                              onMouseDown={(e) => {
                                if (
                                  openDropdown &&
                                  (openDropdown.r !== actualIdx || openDropdown.c !== cIdx)
                                ) {
                                  setOpenDropdown(null);
                                }
                                if (e.shiftKey && selAnchor) {
                                  setSelFocus({ r: actualIdx, c: cIdx });
                                } else {
                                  setSelAnchor({ r: actualIdx, c: cIdx });
                                  setSelFocus({ r: actualIdx, c: cIdx });
                                  setIsDraggingSel(true);
                                }
                              }}
                              onMouseEnter={() => {
                                if (isDraggingSel) {
                                  setSelFocus({ r: actualIdx, c: cIdx });
                                }
                              }}
                              className={`${stickyCellZ} ${trimDividerClass} ${rowBottomBorder} p-0 ${cellHighlight} ${
                                isFrozenCol
                                  ? isLastFrozenCol
                                    ? 'border-r-2 border-r-indigo-400 shadow-[4px_0_10px_-2px_rgba(15,23,42,0.2)]'
                                    : 'border-r border-slate-300'
                                  : 'border-r border-slate-300'
                              }`}
                            >
                              {isSelectCol ? (
                                <div
                                  tabIndex={0}
                                  onDoubleClick={(e) =>
                                    triggerDropdownAtCell(
                                      e.currentTarget.parentElement,
                                      actualIdx,
                                      cIdx,
                                      row,
                                      col.key
                                    )
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ' || e.key === 'F2') {
                                      e.preventDefault();
                                      triggerDropdownAtCell(
                                        e.currentTarget.parentElement,
                                        actualIdx,
                                        cIdx,
                                        row,
                                        col.key
                                      );
                                    } else if (e.key === 'Escape' && isDropdownOpen) {
                                      e.preventDefault();
                                      setOpenDropdown(null);
                                    }
                                  }}
                                  className={`flex min-h-[36px] w-full cursor-cell items-center justify-between gap-1 px-2.5 py-2 outline-none ${dropdownTextStyle}`}
                                >
                                  {col.key === 'action' && isImageOnlyRow ? (
                                    <span className="rounded bg-cyan-100 px-1.5 py-0.5 text-[10px] font-bold text-cyan-800">
                                      Image Only
                                    </span>
                                  ) : (
                                    <span className={`truncate ${actionChipBg}`} title={val}>
                                      {val || '\u00A0'}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    tabIndex={-1}
                                    onMouseDown={(e) => {
                                      e.stopPropagation();
                                      setSelAnchor({ r: actualIdx, c: cIdx });
                                      setSelFocus({ r: actualIdx, c: cIdx });
                                      triggerDropdownAtCell(
                                        e.currentTarget.closest('td'),
                                        actualIdx,
                                        cIdx,
                                        row,
                                        col.key
                                      );
                                    }}
                                    title={`Select ${col.label}`}
                                    className={`shrink-0 rounded p-0.5 transition ${
                                      isDropdownOpen
                                        ? 'bg-indigo-600 text-white'
                                        : 'text-slate-400 hover:bg-slate-200/80 hover:text-slate-700'
                                    }`}
                                  >
                                    <ChevronDown className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <input
                                  value={val}
                                  title={val}
                                  placeholder={
                                    col.key === 'customCdnPath'
                                      ? '/content/dam/.../folder or image.png'
                                      : col.key === 'color_code' && isImageOnlyMode
                                      ? 'e.g. PR6 or fronthero'
                                      : col.key === 't1ImageUrl'
                                      ? 'https://...'
                                      : undefined
                                  }
                                  onChange={(e) => updateRow(row.id, { [col.key]: e.target.value })}
                                  className="w-full bg-transparent px-2.5 py-2 text-slate-900 outline-none select-text"
                                />
                              )}
                            </td>
                          );
                        })}
                      </tr>

                      {row.action === 'UPDATE' && !isImageOnlyMode && (
                        <tr data-update-set-row="true" className="bg-amber-50">
                          <td
                            colSpan={visibleCols.length + 2}
                            className="border-b border-amber-300 px-4 py-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-md bg-amber-200/80 px-2 py-0.5 font-bold text-amber-950">
                                Row #{actualIdx + 1} SET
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
                })
              )}
            </tbody>
          </table>

          {/* Quick-Add Strip */}
          <div className="sticky left-0 flex items-center gap-2 p-3">
            <button
              type="button"
              onClick={() => handleAddRows(1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-400 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-500 hover:bg-indigo-50 hover:text-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" /> {isImageOnlyMode ? 'New Image Row' : 'New Row'}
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

        {/* Bottom Status & Shortcuts Bar */}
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

            {learnedColorCount > 0 && (
              <span
                title="Color Description & Color Type auto-fill from previously entered Color Codes"
                className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300"
              >
                <BookmarkCheck className="h-3 w-3" />
                {learnedColorCount} Color Code{learnedColorCount === 1 ? '' : 's'} Saved
              </span>
            )}

            {activePinnedColCount > 0 && (
              <span
                title="All pinned columns stay frozen on the left while unpinned columns remain scrollable"
                className="inline-flex items-center gap-1 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 font-semibold text-cyan-200"
              >
                <Pin className="h-3 w-3" />
                {activePinnedColCount} col{activePinnedColCount === 1 ? '' : 's'} pinned
              </span>
            )}

            {activePinnedRowCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-indigo-400/40 bg-indigo-500/20 px-2 py-0.5 font-semibold text-indigo-200">
                <Pin className="h-3 w-3" />
                {activePinnedRowCount} row{activePinnedRowCount === 1 ? '' : 's'} pinned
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

      {/* Portaled Dropdown Menu (renders above sticky/pinned headers) */}
      {openDropdown &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownMenuRef}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              left: openDropdown.left,
              minWidth: openDropdown.width,
              ...(openDropdown.top !== undefined ? { top: openDropdown.top } : {}),
              ...(openDropdown.bottom !== undefined ? { bottom: openDropdown.bottom } : {}),
            }}
            className="z-[9999] max-h-56 overflow-y-auto rounded-xl border-2 border-indigo-400 bg-white py-1 shadow-2xl shadow-slate-950/30"
          >
            {(SELECT_OPTIONS[openDropdown.colKey] || ['']).map((opt) => {
              const isCurrent = openDropdown.currentVal === opt;
              return (
                <button
                  key={opt || '__empty__'}
                  type="button"
                  onClick={() => {
                    updateRow(openDropdown.rowId, { [openDropdown.colKey]: opt });
                    setOpenDropdown(null);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition hover:bg-indigo-50 hover:text-indigo-800 ${
                    isCurrent
                      ? 'bg-indigo-100 font-bold text-indigo-950'
                      : 'font-medium text-slate-800'
                  }`}
                >
                  <span>{opt || '(Blank)'}</span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </section>
  );
}