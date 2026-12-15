'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  ArrowRightToLine,
  BookmarkCheck,
  Camera,
  Check,
  ChevronDown,
  Crosshair,
  FilterX,
  ImageDown,
  Keyboard,
  Layers,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Redo2,
  Sparkles,
  Trash2,
  Undo2,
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
  r: number; // Visual displayIdx in filteredRowEntries
  c: number; // Global column index in orderedVisibleCols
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
type WorkspaceViewMode =
  | 'SQL_ALL'
  | 'fca_ore_color_lookup'
  | 'fca_ore_drivetype_lookup'
  | 'IMAGE_ONLY'
  | 'UNASSIGNED';

type ActiveToolbarMenu = 'add' | 'columns' | 'actions' | null;
type NullableCellCoord = CellCoord | null;
type NullableOpenDropdown = OpenDropdownState | null;
type NullableTable = HTMLTableElement | null;
type NullableDiv = HTMLDivElement | null;
type NullableNumber = number | null;
type NullableString = string | null;

interface JumpSection {
  id: string;
  label: string;
  hint: string;
  keys: string[];
}

const COLOR_DICT_STORAGE_KEY = 'colp_color_code_dictionary_v1';
const PINNED_COLS_STORAGE_KEY = 'colp_bulk_grid_pinned_cols_v1';
const PINNED_ROWS_STORAGE_KEY = 'colp_bulk_grid_pinned_rows_v1';
const DUPLICATE_MULTIPLIERS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15];
const ROW_HEIGHT = 38;
const HEADER_HEIGHT = 42;
const MAX_UNDO_STEPS = 40;

const JUMP_SECTIONS: JumpSection[] = [
  {
    id: 'core',
    label: 'Basic Info',
    hint: 'Action, Table, Make, Model, Year, Trim',
    keys: ['action', 'table', 'make', 'model', 'year', 'trim_desc'],
  },
  {
    id: 'specs',
    label: 'Specs & Price',
    hint: 'Drive Type, Cab, Seating, Doors, Base Price',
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
    hint: 'Color Code, Description, Type, Default, Limit',
    keys: ['color_code', 'color_description', 'color_type', 'is_default', 'limit'],
  },
  {
    id: 'media',
    label: 'Image URLs',
    hint: 'CDN Path & T1 Image URL',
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

function cloneRowsSnapshot(list: ColpRow[]): ColpRow[] {
  return list.map((r) => ({ ...r, updateSet: { ...(r.updateSet || {}) } }));
}

function isDedicatedImageRow(row: ColpRow): boolean {
  if (row.imageOnly) return true;
  const hasCdn = (row.customCdnPath?.trim() ?? '') !== '';
  const hasUrl = row.t1ImageUrl.trim() !== '';
  return !row.action && !row.table && (hasCdn || hasUrl);
}

function isTextInputElement(el: HTMLElement | null): el is HTMLInputElement | HTMLTextAreaElement {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const t = (el as HTMLInputElement).type?.toLowerCase() || 'text';
    return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(t);
  }
  return false;
}

function mergeRowsIntoColorDict(baseDict: ColorDictionary, rowList: ColpRow[]): ColorDictionary {
  let changed = false;
  const next: ColorDictionary = { ...baseDict };

  for (const r of rowList) {
    if (isDedicatedImageRow(r)) continue;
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
  const [lastCheckedDisplayIdx, setLastCheckedDisplayIdx] = useState<NullableNumber>(null);
  const [columnPreset, setColumnPreset] = useState<ColumnFilterMode>('ALL');
  const [workspaceView, setWorkspaceView] = useState<WorkspaceViewMode>('SQL_ALL');

  // Sticky / Pinned columns & rows state (persisted in localStorage)
  const [pinnedCols, setPinnedCols] = useState<string[]>([]);
  const [pinnedRowIds, setPinnedRowIds] = useState<string[]>([]);
  const [pinsLoaded, setPinsLoaded] = useState(false);

  // Viewport & UPDATE SET row heights
  const [viewportWidth, setViewportWidth] = useState<number>(1360);
  const [updateRowHeights, setUpdateRowHeights] = useState<Record<string, number>>({});

  // Learned Color Code -> { color_description, color_type } dictionary
  const [colorDict, setColorDict] = useState<ColorDictionary>({});
  const [dictLoaded, setDictLoaded] = useState(false);

  // Undo / Redo stacks (Google Sheets style)
  const [undoStack, setUndoStack] = useState<ColpRow[][]>([]);
  const [redoStack, setRedoStack] = useState<ColpRow[][]>([]);

  // Subtle action feedback toast in bottom bar
  const [statusFeedback, setStatusFeedback] = useState<NullableString>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Single consolidated toolbar dropdown state
  const [openMenu, setOpenMenu] = useState<ActiveToolbarMenu>(null);

  // Excel / Google Sheets multi-cell selection state (r = displayIdx, c = globalColIdx)
  const [selAnchor, setSelAnchor] = useState<NullableCellCoord>(null);
  const [selFocus, setSelFocus] = useState<NullableCellCoord>(null);
  const [isDraggingSel, setIsDraggingSel] = useState(false);

  // Google Sheets Fill-Handle drag state
  const [isDraggingFill, setIsDraggingFill] = useState(false);
  const [fillTargetRow, setFillTargetRow] = useState<NullableNumber>(null);

  // Portaled cell dropdown menu state
  const [openDropdown, setOpenDropdown] = useState<NullableOpenDropdown>(null);

  // Horizontal scroll progress for right pane
  const [scrollPercent, setScrollPercent] = useState(0);

  const gridCardRef = useRef<NullableDiv>(null);
  const verticalScrollRef = useRef<NullableDiv>(null);
  const leftPaneScrollRef = useRef<NullableDiv>(null);
  const rightPaneScrollRef = useRef<NullableDiv>(null);
  const leftTableRef = useRef<NullableTable>(null);
  const rightTableRef = useRef<NullableTable>(null);
  const toolbarRef = useRef<NullableDiv>(null);
  const dropdownMenuRef = useRef<NullableDiv>(null);
  const rowsRef = useRef<ColpRow[]>(rows);
  rowsRef.current = rows;

  const isImageOnlyView = workspaceView === 'IMAGE_ONLY' || columnPreset === 'IMAGE_ONLY';

  const flashStatus = useCallback((msg: string) => {
    setStatusFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => setStatusFeedback(null), 2400);
  }, []);

  const pushUndoSnapshot = useCallback((snapshot?: ColpRow[]) => {
    const snap = cloneRowsSnapshot(snapshot ?? rowsRef.current);
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_STEPS - 1)), snap]);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r.slice(-(MAX_UNDO_STEPS - 1)), cloneRowsSnapshot(rowsRef.current)]);
      setRows(last);
      setOpenDropdown(null);
      flashStatus('Undo applied');
      return prev.slice(0, -1);
    });
  }, [setRows, flashStatus]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const nextSnap = prev[prev.length - 1];
      setUndoStack((u) => [...u.slice(-(MAX_UNDO_STEPS - 1)), cloneRowsSnapshot(rowsRef.current)]);
      setRows(nextSnap);
      setOpenDropdown(null);
      flashStatus('Redo applied');
      return prev.slice(0, -1);
    });
  }, [setRows, flashStatus]);

  // Disable Chrome two-finger horizontal swipe Back/Forward navigation inside this app only
  useEffect(() => {
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehaviorX;
    const prevBodyOverscroll = document.body.style.overscrollBehaviorX;
    document.documentElement.style.overscrollBehaviorX = 'none';
    document.body.style.overscrollBehaviorX = 'none';

    return () => {
      document.documentElement.style.overscrollBehaviorX = prevHtmlOverscroll;
      document.body.style.overscrollBehaviorX = prevBodyOverscroll;
    };
  }, []);

  // Intercept touchpad horizontal overscroll at grid boundaries so two-finger scrolling stays inside the grid
  useEffect(() => {
    const cardEl = gridCardRef.current;
    if (!cardEl) return;

    const handleGridWheel = (e: WheelEvent) => {
      if (e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const target = e.target as Node | null;
        const leftPane = leftPaneScrollRef.current;
        const rightPane = rightPaneScrollRef.current;
        const inLeft = Boolean(leftPane && target && leftPane.contains(target));

        const pane =
          inLeft && leftPane && leftPane.scrollWidth > leftPane.clientWidth
            ? leftPane
            : rightPane && rightPane.scrollWidth > rightPane.clientWidth
            ? rightPane
            : leftPane && leftPane.scrollWidth > leftPane.clientWidth
            ? leftPane
            : null;

        e.preventDefault();
        if (pane) pane.scrollLeft += e.deltaY;
        return;
      }

      if (Math.abs(e.deltaX) > 0 && Math.abs(e.deltaX) >= Math.abs(e.deltaY)) {
        const target = e.target as Node | null;
        const leftPane = leftPaneScrollRef.current;
        const rightPane = rightPaneScrollRef.current;
        const inLeft = Boolean(leftPane && target && leftPane.contains(target));

        const activePane =
          inLeft && leftPane && leftPane.scrollWidth > leftPane.clientWidth
            ? leftPane
            : rightPane && rightPane.scrollWidth > rightPane.clientWidth
            ? rightPane
            : leftPane && leftPane.scrollWidth > leftPane.clientWidth
            ? leftPane
            : null;

        if (!activePane) {
          e.preventDefault();
          return;
        }

        const maxScroll = activePane.scrollWidth - activePane.clientWidth;
        const nextScrollLeft = activePane.scrollLeft + e.deltaX;

        if (inLeft && activePane === rightPane) {
          e.preventDefault();
          activePane.scrollLeft = Math.max(0, Math.min(maxScroll, nextScrollLeft));
          return;
        }

        if (nextScrollLeft <= 0 || nextScrollLeft >= maxScroll) {
          e.preventDefault();
          activePane.scrollLeft = Math.max(0, Math.min(maxScroll, nextScrollLeft));
        }
      }
    };

    cardEl.addEventListener('wheel', handleGridWheel, { passive: false });
    return () => cardEl.removeEventListener('wheel', handleGridWheel);
  }, []);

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

  useEffect(() => {
    if (!pinsLoaded) return;
    try {
      localStorage.setItem(PINNED_COLS_STORAGE_KEY, JSON.stringify(pinnedCols));
    } catch {
      // Ignore storage quota errors
    }
  }, [pinnedCols, pinsLoaded]);

  useEffect(() => {
    if (!pinsLoaded) return;
    try {
      localStorage.setItem(PINNED_ROWS_STORAGE_KEY, JSON.stringify(pinnedRowIds));
    } catch {
      // Ignore storage quota errors
    }
  }, [pinnedRowIds, pinsLoaded]);

  useEffect(() => {
    if (!pinsLoaded || pinnedRowIds.length === 0) return;
    const validIds = new Set(rows.map((r) => r.id));
    if (pinnedRowIds.some((id) => !validIds.has(id))) {
      setPinnedRowIds((prev) => prev.filter((id) => validIds.has(id)));
    }
  }, [rows, pinnedRowIds, pinsLoaded]);

  // Track grid container width for responsive split-pane sizing
  useEffect(() => {
    const container = verticalScrollRef.current;
    if (!container) return;

    const updateWidth = () => {
      if (verticalScrollRef.current) {
        setViewportWidth(verticalScrollRef.current.clientWidth || 1360);
      }
    };

    updateWidth();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(container);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  // Load saved Color Code dictionary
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

  useEffect(() => {
    if (!dictLoaded) return;
    try {
      localStorage.setItem(COLOR_DICT_STORAGE_KEY, JSON.stringify(colorDict));
    } catch {
      // Ignore storage quota errors
    }
  }, [colorDict, dictLoaded]);

  // Close toolbar dropdowns on outside click or Escape
  useEffect(() => {
    if (!openMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [openMenu]);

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
        if (isDedicatedImageRow(r)) continue;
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

  // Live counts: SQL rows cleanly separated from Image-Only rows
  const viewCounts = useMemo(() => {
    let sqlTotal = 0;
    let colorCount = 0;
    let driveCount = 0;
    let imageOnlyCount = 0;
    let unassignedCount = 0;

    for (const r of rows) {
      if (isDedicatedImageRow(r)) {
        imageOnlyCount++;
      } else {
        sqlTotal++;
        if (r.table === 'fca_ore_color_lookup') {
          colorCount++;
        } else if (r.table === 'fca_ore_drivetype_lookup') {
          driveCount++;
        } else {
          unassignedCount++;
        }
      }
    }

    return {
      sqlTotal,
      color: colorCount,
      drive: driveCount,
      imageOnly: imageOnlyCount,
      unassigned: unassignedCount,
    };
  }, [rows]);

  // Filter rows by active workspace view
  const filteredRowEntries = useMemo(() => {
    return rows
      .map((row, actualIdx) => ({ row, actualIdx }))
      .filter(({ row }) => {
        const imgOnly = isDedicatedImageRow(row);

        if (workspaceView === 'IMAGE_ONLY') return imgOnly;
        if (imgOnly) return false;
        if (workspaceView === 'fca_ore_color_lookup') return row.table === 'fca_ore_color_lookup';
        if (workspaceView === 'fca_ore_drivetype_lookup') {
          return row.table === 'fca_ore_drivetype_lookup';
        }
        if (workspaceView === 'UNASSIGNED') return row.table === '';
        return true;
      });
  }, [rows, workspaceView]);

  // Cumulative sticky top offsets for pinned rows using locked ROW_HEIGHT (exact alignment!)
  const { pinnedRowTopOffsets, lastPinnedRowId, activePinnedRowCount } = useMemo(() => {
    const offsets: Record<string, number> = {};
    let currentTop = HEADER_HEIGHT;
    let lastId = '';
    let count = 0;

    for (const { row } of filteredRowEntries) {
      if (pinnedRowIds.includes(row.id)) {
        offsets[row.id] = currentTop;
        currentTop += ROW_HEIGHT;
        lastId = row.id;
        count++;
      }
    }

    return {
      pinnedRowTopOffsets: offsets,
      lastPinnedRowId: lastId,
      activePinnedRowCount: count,
    };
  }, [filteredRowEntries, pinnedRowIds]);

  const handleSwitchWorkspaceView = (mode: WorkspaceViewMode) => {
    setWorkspaceView(mode);
    setSelectedIds(new Set());
    setLastCheckedDisplayIdx(null);
    setSelAnchor(null);
    setSelFocus(null);
    setOpenDropdown(null);
    setOpenMenu(null);

    if (mode === 'fca_ore_color_lookup') {
      setColumnPreset('fca_ore_color_lookup');
    } else if (mode === 'fca_ore_drivetype_lookup') {
      setColumnPreset('fca_ore_drivetype_lookup');
    } else if (mode === 'IMAGE_ONLY') {
      setColumnPreset('IMAGE_ONLY');
      setRows((prev) => {
        if (prev.some((r) => isDedicatedImageRow(r))) return prev;
        return [...prev, { ...createEmptyRow(), imageOnly: true }];
      });
    } else {
      setColumnPreset('ALL');
    }
  };

  const handleResetFilters = () => {
    setOpenDropdown(null);
    setOpenMenu(null);
    setSelectedIds(new Set());
    setLastCheckedDisplayIdx(null);
    setSelAnchor(null);
    setSelFocus(null);
    setWorkspaceView('SQL_ALL');
    setColumnPreset('ALL');
  };

  const handleUnpinAll = () => {
    setOpenDropdown(null);
    setOpenMenu(null);
    setPinnedCols([]);
    setPinnedRowIds([]);
  };

  const baseVisibleCols = useMemo(() => {
    if (isImageOnlyView) {
      return [
        {
          key: 'customCdnPath' as const,
          label: 'CDN Path',
          width: 'min-w-[380px] w-[380px]',
          pxWidth: 380,
        },
        {
          key: 'color_code' as const,
          label: 'Image Name',
          width: 'min-w-[210px] w-[210px]',
          pxWidth: 210,
        },
        {
          key: 't1ImageUrl' as const,
          label: 'T1 Image URL',
          width: 'min-w-[380px] w-[380px]',
          pxWidth: 380,
        },
      ];
    }

    return GRID_COLS.filter((c) => {
      if (!enableImageExtraction && (c.key === 'customCdnPath' || c.key === 't1ImageUrl')) {
        return false;
      }
      if (columnPreset === 'fca_ore_color_lookup') {
        return ![
          'cab_style_name',
          'seating_capacity',
          'seating_name',
          'doors',
          'base_price',
        ].includes(c.key);
      }
      if (columnPreset === 'fca_ore_drivetype_lookup') {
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
  }, [isImageOnlyView, columnPreset, enableImageExtraction]);

  const effectivePinnedCols = useMemo(() => {
    return isImageOnlyView ? [] : pinnedCols;
  }, [isImageOnlyView, pinnedCols]);

  // Split columns into Left Pinned Pane (100% full width) & Right Unpinned Pane
  const { pinnedVisibleCols, unpinnedVisibleCols, orderedVisibleCols } = useMemo(() => {
    const pinnedSet = new Set(effectivePinnedCols);
    const pinned = baseVisibleCols.filter((c) => pinnedSet.has(c.key));
    const unpinned = baseVisibleCols.filter((c) => !pinnedSet.has(c.key));
    return {
      pinnedVisibleCols: pinned,
      unpinnedVisibleCols: unpinned,
      orderedVisibleCols: [...pinned, ...unpinned],
    };
  }, [baseVisibleCols, effectivePinnedCols]);

  // Full text widths for EVERY column + Left Pinned Pane viewport sizing
  const { colWidths, leftPaneViewportWidth, leftPaneNeedsScroll, hasPinnedCols } = useMemo(() => {
    const fullWidths: Record<string, number> = {};
    for (const col of baseVisibleCols) {
      if (FIXED_WIDTH_COLS.has(col.key)) {
        fullWidths[col.key] = isImageOnlyView ? 420 : col.pxWidth;
        continue;
      }

      const headerWidth = Math.ceil(col.label.length * 8.5 + 56);
      let maxContentLen = 0;

      for (const row of rows) {
        const len = String(row[col.key] ?? '').length;
        if (len > maxContentLen) maxContentLen = len;
      }

      const contentWidth = Math.ceil(maxContentLen * 8.5 + 42);
      fullWidths[col.key] = Math.max(col.pxWidth, headerWidth, contentWidth);
    }

    const baseControlsWidth = 100; // Checkbox (44px) + Row# & Pin (56px)
    const pinnedColsSum = pinnedVisibleCols.reduce(
      (sum, col) => sum + (fullWidths[col.key] ?? col.pxWidth),
      0
    );
    const totalLeftContentWidth = baseControlsWidth + pinnedColsSum;

    const maxLeftLimit =
      unpinnedVisibleCols.length === 0
        ? viewportWidth
        : Math.max(320, Math.floor(viewportWidth * 0.58));

    const paneWidth =
      pinnedVisibleCols.length === 0
        ? baseControlsWidth
        : Math.min(totalLeftContentWidth, maxLeftLimit);

    return {
      colWidths: fullWidths,
      leftPaneViewportWidth: paneWidth,
      leftPaneNeedsScroll: pinnedVisibleCols.length > 0 && totalLeftContentWidth > maxLeftLimit,
      hasPinnedCols: pinnedVisibleCols.length > 0,
    };
  }, [
    baseVisibleCols,
    pinnedVisibleCols,
    unpinnedVisibleCols.length,
    rows,
    isImageOnlyView,
    viewportWidth,
  ]);

  const validImageRowsCount = useMemo(() => {
    return rows.filter(
      (r) => (r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== ''
    ).length;
  }, [rows]);

  const availableSections = useMemo(() => {
    const visibleKeySet = new Set(orderedVisibleCols.map((c) => c.key));
    return JUMP_SECTIONS.filter((sec) =>
      sec.keys.some((k) => visibleKeySet.has(k as keyof ColpRow))
    );
  }, [orderedVisibleCols]);

  const togglePinColumn = (colKey: string) => {
    setOpenDropdown(null);
    setSelAnchor(null);
    setSelFocus(null);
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
    setOpenMenu(null);
    if (selectedIds.size === 0) return;
    const selectedList = Array.from(selectedIds);
    const allAlreadyPinned = selectedList.every((id) => pinnedRowIds.includes(id));

    if (allAlreadyPinned) {
      setPinnedRowIds((prev) => prev.filter((id) => !selectedIds.has(id)));
    } else {
      setPinnedRowIds((prev) => Array.from(new Set([...prev, ...selectedList])));
    }
  };

  const jumpToSection = (section: JumpSection) => {
    setOpenDropdown(null);
    setOpenMenu(null);

    for (const key of section.keys) {
      const leftTh = leftTableRef.current?.querySelector<HTMLElement>(`th[data-col-key="${key}"]`);
      if (leftTh && leftPaneScrollRef.current) {
        leftPaneScrollRef.current.scrollTo({
          left: Math.max(0, leftTh.offsetLeft - 100),
          behavior: 'smooth',
        });
        return;
      }

      const rightTh = rightTableRef.current?.querySelector<HTMLElement>(
        `th[data-col-key="${key}"]`
      );
      if (rightTh && rightPaneScrollRef.current) {
        rightPaneScrollRef.current.scrollTo({
          left: Math.max(0, rightTh.offsetLeft - 8),
          behavior: 'smooth',
        });
        return;
      }
    }
  };

  const scrollToLastColumn = () => {
    setOpenDropdown(null);
    setOpenMenu(null);
    if (rightPaneScrollRef.current && unpinnedVisibleCols.length > 0) {
      rightPaneScrollRef.current.scrollTo({
        left: rightPaneScrollRef.current.scrollWidth,
        behavior: 'smooth',
      });
    } else if (leftPaneScrollRef.current) {
      leftPaneScrollRef.current.scrollTo({
        left: leftPaneScrollRef.current.scrollWidth,
        behavior: 'smooth',
      });
    }
  };

  const handleRightPaneScroll = useCallback(() => {
    setOpenDropdown(null);
    const container = rightPaneScrollRef.current;
    if (!container) return;

    const maxScroll = container.scrollWidth - container.clientWidth;
    if (maxScroll <= 0) {
      setScrollPercent(0);
    } else {
      setScrollPercent(Math.min(100, Math.max(0, (container.scrollLeft / maxScroll) * 100)));
    }
  }, []);

  const handleLeftPaneScroll = useCallback(() => {
    setOpenDropdown(null);
  }, []);

  const handleVerticalScroll = useCallback(() => {
    setOpenDropdown(null);
  }, []);

  useEffect(() => {
    handleRightPaneScroll();
    window.addEventListener('resize', handleRightPaneScroll);
    return () => window.removeEventListener('resize', handleRightPaneScroll);
  }, [handleRightPaneScroll, colWidths, orderedVisibleCols.length]);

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

  // Visual selection range (in displayIdx & globalColIdx coordinates)
  const selRange = useMemo(() => {
    if (!selAnchor || !selFocus || filteredRowEntries.length === 0) return null;
    const maxValidR = filteredRowEntries.length - 1;
    const maxValidC = Math.max(0, orderedVisibleCols.length - 1);
    return {
      minR: Math.max(0, Math.min(selAnchor.r, selFocus.r, maxValidR)),
      maxR: Math.max(0, Math.min(Math.max(selAnchor.r, selFocus.r), maxValidR)),
      minC: Math.max(0, Math.min(selAnchor.c, selFocus.c, maxValidC)),
      maxC: Math.max(0, Math.min(Math.max(selAnchor.c, selFocus.c), maxValidC)),
    };
  }, [selAnchor, selFocus, filteredRowEntries.length, orderedVisibleCols.length]);

  const isCellSelected = (displayR: number, globalC: number) => {
    if (!selRange) return false;
    return (
      displayR >= selRange.minR &&
      displayR <= selRange.maxR &&
      globalC >= selRange.minC &&
      globalC <= selRange.maxC
    );
  };

  const isCellInFillPreview = (displayR: number, globalC: number) => {
    if (!isDraggingFill || !selRange || fillTargetRow === null) return false;
    if (globalC < selRange.minC || globalC > selRange.maxC) return false;
    if (fillTargetRow > selRange.maxR) {
      return displayR > selRange.maxR && displayR <= fillTargetRow;
    }
    if (fillTargetRow < selRange.minR) {
      return displayR >= fillTargetRow && displayR < selRange.minR;
    }
    return false;
  };

  const isAnchorCell = (displayR: number, globalC: number) => {
    return selAnchor !== null && selAnchor.r === displayR && selAnchor.c === globalC;
  };

  const selectedCellCount = useMemo(() => {
    if (!selRange) return 0;
    return (selRange.maxR - selRange.minR + 1) * (selRange.maxC - selRange.minC + 1);
  }, [selRange]);

  const isInsideGridTables = (el: HTMLElement | null): boolean => {
    if (!el) return false;
    return Boolean(
      (leftTableRef.current && leftTableRef.current.contains(el)) ||
        (rightTableRef.current && rightTableRef.current.contains(el))
    );
  };

  // Intelligent value assignment (handles flexible dropdown aliases, case insensitivity, & color auto-fill)
  const assignCellValue = useCallback(
    (updated: ColpRow, key: keyof ColpRow, rawVal: string, allRowsSnapshot: ColpRow[]) => {
      const clean = rawVal.replace(/\u00A0/g, ' ').trim();

      if (key === 'action') {
        const upper = clean.toUpperCase();
        if (upper === '' || upper === '(BLANK)') {
          updated.action = '';
        } else if (upper === 'INSERT' || upper === 'I' || upper === 'ADD') {
          updated.action = 'INSERT';
        } else if (upper === 'UPDATE' || upper === 'U' || upper === 'EDIT') {
          updated.action = 'UPDATE';
        } else if (upper === 'DELETE' || upper === 'D' || upper === 'DEL' || upper === 'REMOVE') {
          updated.action = 'DELETE';
        }
      } else if (key === 'table') {
        const lower = clean.toLowerCase();
        if (lower === '' || lower === '(blank)') {
          updated.table = '';
        } else if (
          lower === 'fca_ore_color_lookup' ||
          lower.includes('color')
        ) {
          updated.table = 'fca_ore_color_lookup';
        } else if (
          lower === 'fca_ore_drivetype_lookup' ||
          lower.includes('drive')
        ) {
          updated.table = 'fca_ore_drivetype_lookup';
        }
      } else if (key === 'make') {
        const upper = clean.toUpperCase();
        if (upper === '' || upper === '(BLANK)') {
          updated.make = '';
        } else if (MAKES.includes(upper)) {
          updated.make = upper;
        } else if (upper.includes('ALFA')) {
          updated.make = 'ALFA ROMEO';
        } else {
          const prefixMatch = MAKES.find((m) => m.startsWith(upper));
          if (prefixMatch) updated.make = prefixMatch;
        }
      } else if (key === 'color_type') {
        const upper = clean.toUpperCase();
        if (upper === '' || upper === '(BLANK)') {
          updated.color_type = '';
        } else if (['M', 'D', 'L'].includes(upper)) {
          updated.color_type = upper;
        } else if (upper.startsWith('MET')) {
          updated.color_type = 'M';
        } else if (upper.startsWith('DUO') || upper.startsWith('TWO')) {
          updated.color_type = 'D';
        } else if (upper.startsWith('LOW') || upper.startsWith('PEA')) {
          updated.color_type = 'L';
        }
      } else if (key === 'is_default') {
        const upper = clean.toUpperCase();
        if (upper === '' || upper === '(BLANK)') {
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
        if (!isImageOnlyView && clean !== '') {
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
      } else if (key !== 'updateSet' && key !== 'id' && key !== 'imageOnly') {
        (updated as unknown as Record<string, unknown>)[key] = clean;
      }
    },
    [isImageOnlyView, lookupColorEntry]
  );

  // Google Sheets Fill-Handle completion on mouseup
  const applyFillHandleDrag = useCallback(
    (targetR: number) => {
      if (!selRange) return;
      if (targetR >= selRange.minR && targetR <= selRange.maxR) return;

      const srcHeight = selRange.maxR - selRange.minR + 1;
      const startFillR = targetR > selRange.maxR ? selRange.maxR + 1 : targetR;
      const endFillR = targetR > selRange.maxR ? targetR : selRange.minR - 1;

      pushUndoSnapshot();
      setRows((prev) => {
        const next = [...prev];
        for (let r = startFillR; r <= endFillR; r++) {
          const targetEntry = filteredRowEntries[r];
          if (!targetEntry || !next[targetEntry.actualIdx]) continue;

          const offset =
            targetR > selRange.maxR
              ? (r - (selRange.maxR + 1)) % srcHeight
              : (srcHeight - ((selRange.minR - r) % srcHeight)) % srcHeight;
          const srcEntry = filteredRowEntries[selRange.minR + offset];
          if (!srcEntry || !prev[srcEntry.actualIdx]) continue;

          const srcRow = prev[srcEntry.actualIdx];
          const updated = { ...next[targetEntry.actualIdx] };
          for (let c = selRange.minC; c <= selRange.maxC; c++) {
            const colDef = orderedVisibleCols[c];
            if (!colDef) continue;
            assignCellValue(updated, colDef.key, String(srcRow[colDef.key] ?? ''), prev);
          }
          next[targetEntry.actualIdx] = updated;
        }
        setColorDict((d) => mergeRowsIntoColorDict(d, next));
        return next;
      });

      const newMinR = Math.min(selRange.minR, targetR);
      const newMaxR = Math.max(selRange.maxR, targetR);
      setSelAnchor({ r: newMinR, c: selRange.minC });
      setSelFocus({ r: newMaxR, c: selRange.maxC });
      flashStatus(`Filled ${endFillR - startFillR + 1} row(s)`);
    },
    [
      selRange,
      filteredRowEntries,
      orderedVisibleCols,
      pushUndoSnapshot,
      setRows,
      assignCellValue,
      flashStatus,
    ]
  );

  useEffect(() => {
    const handleMouseUp = () => {
      if (isDraggingFill && fillTargetRow !== null) {
        applyFillHandleDrag(fillTargetRow);
      }
      setIsDraggingSel(false);
      setIsDraggingFill(false);
      setFillTargetRow(null);
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [isDraggingFill, fillTargetRow, applyFillHandleDrag]);

  useEffect(() => {
    if (!openDropdown) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (dropdownMenuRef.current && dropdownMenuRef.current.contains(target)) return;
      if (leftTableRef.current && leftTableRef.current.contains(target)) return;
      if (rightTableRef.current && rightTableRef.current.contains(target)) return;
      setOpenDropdown(null);
    };
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [openDropdown]);

  // Delete Checked Rows (works identically from Delete button OR Delete/Backspace key)
  const deleteCheckedRows = useCallback(() => {
    if (selectedIds.size === 0) return;
    const count = selectedIds.size;
    pushUndoSnapshot();
    setOpenDropdown(null);
    setOpenMenu(null);
    setSelAnchor(null);
    setSelFocus(null);

    setRows((prev) => {
      const remaining = prev.filter((r) => !selectedIds.has(r.id));
      if (workspaceView === 'IMAGE_ONLY') {
        const hasImgRow = remaining.some((r) => isDedicatedImageRow(r));
        return hasImgRow ? remaining : [...remaining, { ...createEmptyRow(), imageOnly: true }];
      }
      return remaining.length > 0 ? remaining : [createEmptyRow()];
    });

    setPinnedRowIds((prev) => prev.filter((id) => !selectedIds.has(id)));
    setSelectedIds(new Set());
    setLastCheckedDisplayIdx(null);
    flashStatus(`Deleted ${count} checked row${count === 1 ? '' : 's'} (Ctrl+Z to undo)`);
  }, [selectedIds, workspaceView, pushUndoSnapshot, setRows, flashStatus]);

  // Focus a specific cell element after keyboard navigation or auto-advance paste
  const focusCellElement = useCallback((displayR: number, globalC: number) => {
    requestAnimationFrame(() => {
      const target = gridCardRef.current?.querySelector<HTMLElement>(
        `[data-cell-focus="${displayR}-${globalC}"]`
      );
      if (target) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        target.focus({ preventScroll: true });
      }
    });
  }, []);

  // Google Sheets Smart Paste: supports 1-to-many fill, pattern tiling, dropdowns, row auto-expansion, & T1 URL auto-advance
  const applyPasteData = useCallback(
    (
      raw: string,
      range: { minR: number; maxR: number; minC: number; maxC: number },
      autoAdvanceDown = false
    ) => {
      const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      const lines = normalized.split('\n');
      if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      if (lines.length === 0) return;

      const matrix = lines.map((line) => line.split('\t'));
      const srcRows = matrix.length;
      const srcCols = Math.max(1, ...matrix.map((rowArr) => rowArr.length));

      const selRows = range.maxR - range.minR + 1;
      const selCols = range.maxC - range.minC + 1;

      const targetRows = selRows > 1 ? Math.max(selRows, srcRows) : srcRows;
      const targetCols = selCols > 1 ? Math.max(selCols, srcCols) : srcCols;

      pushUndoSnapshot();

      setRows((prev) => {
        const next = [...prev];

        for (let rOffset = 0; rOffset < targetRows; rOffset++) {
          const srcRowCells = matrix[rOffset % srcRows];
          const displayIdx = range.minR + rOffset;
          const visibleEntry = filteredRowEntries[displayIdx];

          if (visibleEntry && next[visibleEntry.actualIdx]) {
            const updated = { ...next[visibleEntry.actualIdx] };
            for (let cOffset = 0; cOffset < targetCols; cOffset++) {
              const colDef = orderedVisibleCols[range.minC + cOffset];
              if (!colDef) continue;
              const cellVal = srcRowCells[cOffset % srcRowCells.length] ?? '';
              assignCellValue(updated, colDef.key, cellVal, next);
            }
            next[visibleEntry.actualIdx] = updated;
          } else {
            const created = createEmptyRow();
            if (isImageOnlyView) {
              created.imageOnly = true;
            } else if (
              workspaceView === 'fca_ore_color_lookup' ||
              workspaceView === 'fca_ore_drivetype_lookup'
            ) {
              created.table = workspaceView;
            }
            for (let cOffset = 0; cOffset < targetCols; cOffset++) {
              const colDef = orderedVisibleCols[range.minC + cOffset];
              if (!colDef) continue;
              const cellVal = srcRowCells[cOffset % srcRowCells.length] ?? '';
              assignCellValue(created, colDef.key, cellVal, next);
            }
            next.push(created);
          }
        }

        setColorDict((d) => mergeRowsIntoColorDict(d, next));
        return next;
      });

      if (autoAdvanceDown) {
        const nextR = Math.min(Math.max(0, filteredRowEntries.length - 1), range.minR + 1);
        setSelAnchor({ r: nextR, c: range.minC });
        setSelFocus({ r: nextR, c: range.minC });
        focusCellElement(nextR, range.minC);
        flashStatus(
          nextR > range.minR
            ? `Pasted URL · Moved to Row ${nextR + 1}`
            : 'Pasted URL (last row)'
        );
      } else {
        const endC = Math.min(orderedVisibleCols.length - 1, range.minC + targetCols - 1);
        setSelAnchor({ r: range.minR, c: range.minC });
        setSelFocus({ r: range.minR + targetRows - 1, c: endC });
        flashStatus(`Pasted ${targetRows} × ${targetCols} cell${targetRows * targetCols === 1 ? '' : 's'}`);
      }
    },
    [
      filteredRowEntries,
      orderedVisibleCols,
      isImageOnlyView,
      workspaceView,
      pushUndoSnapshot,
      setRows,
      assignCellValue,
      focusCellElement,
      flashStatus,
    ]
  );

  // Fill Down (Ctrl + D): copies the top row of selection down into all selected rows
  const handleFillDown = useCallback(() => {
    if (!selRange || selRange.maxR <= selRange.minR) return;
    const topEntry = filteredRowEntries[selRange.minR];
    if (!topEntry) return;

    pushUndoSnapshot();
    setRows((prev) => {
      const next = [...prev];
      const srcRow = prev[topEntry.actualIdx];
      if (!srcRow) return prev;

      for (let r = selRange.minR + 1; r <= selRange.maxR; r++) {
        const entry = filteredRowEntries[r];
        if (!entry || !next[entry.actualIdx]) continue;
        const updated = { ...next[entry.actualIdx] };
        for (let c = selRange.minC; c <= selRange.maxC; c++) {
          const colDef = orderedVisibleCols[c];
          if (!colDef) continue;
          assignCellValue(updated, colDef.key, String(srcRow[colDef.key] ?? ''), prev);
        }
        next[entry.actualIdx] = updated;
      }
      setColorDict((d) => mergeRowsIntoColorDict(d, next));
      return next;
    });
    flashStatus(`Filled down ${selRange.maxR - selRange.minR} row(s)`);
  }, [selRange, filteredRowEntries, orderedVisibleCols, pushUndoSnapshot, setRows, assignCellValue, flashStatus]);

  // Build TSV text for the currently selected cell range
  const buildSelectedTsv = useCallback(() => {
    if (!selRange) return '';
    const lines: string[] = [];
    for (let r = selRange.minR; r <= selRange.maxR; r++) {
      const entry = filteredRowEntries[r];
      if (!entry) continue;
      const vals: string[] = [];
      for (let c = selRange.minC; c <= selRange.maxC; c++) {
        const col = orderedVisibleCols[c];
        if (!col) continue;
        vals.push(String(entry.row[col.key] ?? ''));
      }
      lines.push(vals.join('\t'));
    }
    return lines.join('\n');
  }, [selRange, filteredRowEntries, orderedVisibleCols]);

  // Synchronous native COPY & CUT events (works 100% reliably for dropdowns + text cells!)
  useEffect(() => {
    const handleCopyOrCut = (e: ClipboardEvent, isCut: boolean) => {
      if (!selRange) return;

      const active = document.activeElement as HTMLElement | null;
      if (isTextInputElement(active) && !isInsideGridTables(active)) return;
      if (active && active.closest('tr[data-update-set-row="true"]')) return;

      // If single text cell has a highlighted substring, let native browser copy/cut work
      if (selectedCellCount === 1 && isTextInputElement(active)) {
        const hasHighlight =
          active.selectionStart !== null &&
          active.selectionEnd !== null &&
          active.selectionStart !== active.selectionEnd;
        if (hasHighlight) return;
      }

      const tsv = buildSelectedTsv();
      e.preventDefault();
      e.clipboardData?.setData('text/plain', tsv);
      navigator.clipboard?.writeText(tsv).catch(() => {});

      if (isCut) {
        pushUndoSnapshot();
        setOpenDropdown(null);
        setRows((prev) => {
          const next = [...prev];
          for (let r = selRange.minR; r <= selRange.maxR; r++) {
            const entry = filteredRowEntries[r];
            if (!entry || !next[entry.actualIdx]) continue;
            const updated = { ...next[entry.actualIdx] };
            for (let c = selRange.minC; c <= selRange.maxC; c++) {
              const colDef = orderedVisibleCols[c];
              if (!colDef) continue;
              assignCellValue(updated, colDef.key, '', prev);
            }
            next[entry.actualIdx] = updated;
          }
          return next;
        });
        flashStatus(`Cut ${selectedCellCount} cell${selectedCellCount === 1 ? '' : 's'}`);
      } else {
        flashStatus(`Copied ${selectedCellCount} cell${selectedCellCount === 1 ? '' : 's'}`);
      }
    };

    const onCopy = (e: ClipboardEvent) => handleCopyOrCut(e, false);
    const onCut = (e: ClipboardEvent) => handleCopyOrCut(e, true);

    window.addEventListener('copy', onCopy);
    window.addEventListener('cut', onCut);
    return () => {
      window.removeEventListener('copy', onCopy);
      window.removeEventListener('cut', onCut);
    };
  }, [
    selRange,
    selectedCellCount,
    filteredRowEntries,
    orderedVisibleCols,
    buildSelectedTsv,
    pushUndoSnapshot,
    setRows,
    assignCellValue,
    flashStatus,
  ]);

  // Global PASTE event (works for dropdowns, multi-selection, single cell, Excel, Google Sheets, & T1 URL auto-advance)
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      if (!selRange) return;

      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        !isInsideGridTables(active)
      ) {
        return;
      }
      if (active && active.closest('tr[data-update-set-row="true"]')) return;

      const raw = e.clipboardData?.getData('text/plain') ?? '';
      if (raw === '' && !e.clipboardData?.types?.includes('text/plain')) return;

      const trimmedEnd = raw.replace(/\r?\n$/, '');
      const isMultiLineOrTab = trimmedEnd.includes('\t') || trimmedEnd.includes('\n');
      const targetCol = orderedVisibleCols[selRange.minC];
      const isSingleT1UrlPaste =
        targetCol?.key === 't1ImageUrl' && selectedCellCount === 1 && !isMultiLineOrTab;
      const isSpecialSingleCell =
        targetCol &&
        (SELECT_COLS.has(targetCol.key) ||
          targetCol.key === 'base_price' ||
          targetCol.key === 'color_code');

      if (
        isSingleT1UrlPaste ||
        selectedCellCount > 1 ||
        isMultiLineOrTab ||
        isSpecialSingleCell ||
        !isTextInputElement(active)
      ) {
        e.preventDefault();
        setOpenDropdown(null);
        applyPasteData(raw, selRange, isSingleT1UrlPaste);
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [selRange, selectedCellCount, orderedVisibleCols, applyPasteData]);

  // Global Keyboard Shortcuts: Delete checked rows, Clear cells, Undo/Redo, Fill-Down, Arrow/Tab/Enter navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const inUpdateSet = Boolean(active && active.closest('tr[data-update-set-row="true"]'));
      if (inUpdateSet) return;

      const isOutsideInput =
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        !isInsideGridTables(active);
      if (isOutsideInput) return;

      const editingText = isTextInputElement(active);

      // Undo (Ctrl+Z) & Redo (Ctrl+Y / Ctrl+Shift+Z)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (!editingText || selectedCellCount > 1) {
          e.preventDefault();
          handleUndo();
          return;
        }
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        if (!editingText || selectedCellCount > 1) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      // Fill Down (Ctrl+D)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selRange) {
        if (selRange.maxR > selRange.minR) {
          e.preventDefault();
          handleFillDown();
          return;
        }
      }

      // DELETE / BACKSPACE:
      // 1) If rows are checked via checkboxes and user isn't typing inside a text box -> DELETE THOSE CHECKED ROWS!
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedIds.size > 0 && !editingText) {
          e.preventDefault();
          deleteCheckedRows();
          return;
        }

        // 2) Otherwise clear selected cells (dropdowns or multi-cell range)
        if (selRange && (!editingText || selectedCellCount > 1)) {
          e.preventDefault();
          pushUndoSnapshot();
          setOpenDropdown(null);
          setRows((prev) => {
            const next = [...prev];
            for (let r = selRange.minR; r <= selRange.maxR; r++) {
              const entry = filteredRowEntries[r];
              if (!entry || !next[entry.actualIdx]) continue;
              const updated = { ...next[entry.actualIdx] };
              for (let c = selRange.minC; c <= selRange.maxC; c++) {
                const colDef = orderedVisibleCols[c];
                if (!colDef) continue;
                assignCellValue(updated, colDef.key, '', prev);
              }
              next[entry.actualIdx] = updated;
            }
            return next;
          });
          flashStatus(`Cleared ${selectedCellCount} cell${selectedCellCount === 1 ? '' : 's'}`);
          return;
        }
      }

      // Grid Navigation (Arrow keys, Tab, Enter)
      if (!selAnchor || !selFocus || filteredRowEntries.length === 0) return;

      const maxR = filteredRowEntries.length - 1;
      const maxC = orderedVisibleCols.length - 1;
      const moveFrom = e.shiftKey ? selFocus : selAnchor;

      if (e.key === 'ArrowDown' || (e.key === 'Enter' && !openDropdown)) {
        e.preventDefault();
        const nextR = Math.min(maxR, moveFrom.r + 1);
        const nextC = moveFrom.c;
        if (e.shiftKey && e.key === 'ArrowDown') {
          setSelFocus({ r: nextR, c: nextC });
        } else {
          setSelAnchor({ r: nextR, c: nextC });
          setSelFocus({ r: nextR, c: nextC });
          focusCellElement(nextR, nextC);
        }
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const nextR = Math.max(0, moveFrom.r - 1);
        const nextC = moveFrom.c;
        if (e.shiftKey) {
          setSelFocus({ r: nextR, c: nextC });
        } else {
          setSelAnchor({ r: nextR, c: nextC });
          setSelFocus({ r: nextR, c: nextC });
          focusCellElement(nextR, nextC);
        }
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        const delta = e.shiftKey ? -1 : 1;
        let nextC = selAnchor.c + delta;
        let nextR = selAnchor.r;
        if (nextC > maxC) {
          nextC = 0;
          nextR = Math.min(maxR, nextR + 1);
        } else if (nextC < 0) {
          nextC = maxC;
          nextR = Math.max(0, nextR - 1);
        }
        setOpenDropdown(null);
        setSelAnchor({ r: nextR, c: nextC });
        setSelFocus({ r: nextR, c: nextC });
        focusCellElement(nextR, nextC);
        return;
      }

      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !editingText) {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const nextC = Math.max(0, Math.min(maxC, moveFrom.c + delta));
        const nextR = moveFrom.r;
        if (e.shiftKey) {
          setSelFocus({ r: nextR, c: nextC });
        } else {
          setSelAnchor({ r: nextR, c: nextC });
          setSelFocus({ r: nextR, c: nextC });
          focusCellElement(nextR, nextC);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selAnchor,
    selFocus,
    selRange,
    selectedIds,
    selectedCellCount,
    filteredRowEntries,
    orderedVisibleCols,
    openDropdown,
    deleteCheckedRows,
    handleUndo,
    handleRedo,
    handleFillDown,
    pushUndoSnapshot,
    setRows,
    assignCellValue,
    focusCellElement,
    flashStatus,
  ]);

  const updateRow = (id: string, patch: Partial<ColpRow>, recordUndo = false) => {
    if (recordUndo) pushUndoSnapshot();
    if (typeof patch.base_price === 'string') {
      patch = { ...patch, base_price: formatBasePrice(patch.base_price) };
    }

    setRows((prev) => {
      const targetRow = prev.find((r) => r.id === id);
      if (!targetRow) return prev;

      const effectivePatch: Partial<ColpRow> = { ...patch };

      if (typeof patch.color_code === 'string' && !isImageOnlyView) {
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

      if (activeCode && editedDescOrType && !isDedicatedImageRow(targetRow)) {
        recordColorEntry(activeCode, nextDesc, nextType);
      }

      return prev.map((r) => {
        if (r.id === id) {
          return { ...r, ...effectivePatch };
        }
        if (
          !isDedicatedImageRow(r) &&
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

  // Supports Shift + Click range selection on row checkboxes!
  const handleToggleRowCheckbox = (
    id: string,
    displayIdx: number,
    shiftKey: boolean
  ) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastCheckedDisplayIdx !== null) {
        const start = Math.min(lastCheckedDisplayIdx, displayIdx);
        const end = Math.max(lastCheckedDisplayIdx, displayIdx);
        const shouldCheck = !prev.has(id);
        for (let i = start; i <= end; i++) {
          const entry = filteredRowEntries[i];
          if (!entry) continue;
          if (shouldCheck) {
            next.add(entry.row.id);
          } else {
            next.delete(entry.row.id);
          }
        }
      } else {
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
      }
      return next;
    });
    setLastCheckedDisplayIdx(displayIdx);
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
    setOpenMenu(null);
    pushUndoSnapshot();
    const prefilledTable: TableName | '' =
      workspaceView === 'fca_ore_color_lookup' || workspaceView === 'fca_ore_drivetype_lookup'
        ? workspaceView
        : '';
    const added = Array.from({ length: count }, () => ({
      ...createEmptyRow(),
      table: prefilledTable,
      ...(isImageOnlyView ? { imageOnly: true } : {}),
    }));
    setRows((prev) => [...prev, ...added]);
  };

  const handleDuplicateSelected = (multiplier = 1) => {
    const count = Math.max(1, Math.min(15, multiplier));
    const visibleFilteredRows = filteredRowEntries.map((e) => e.row);
    const targets =
      selectedIds.size > 0
        ? visibleFilteredRows.filter((r) => selectedIds.has(r.id))
        : visibleFilteredRows;

    if (targets.length === 0) return;

    pushUndoSnapshot();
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
    setOpenMenu(null);
    flashStatus(`Added ${clones.length} duplicated row(s)`);
  };

  const handleDeleteOrClearVisible = () => {
    setOpenDropdown(null);
    setOpenMenu(null);

    if (selectedIds.size > 0) {
      deleteCheckedRows();
      return;
    }

    pushUndoSnapshot();
    setSelAnchor(null);
    setSelFocus(null);

    if (workspaceView !== 'SQL_ALL') {
      const visibleIds = new Set(filteredRowEntries.map((e) => e.row.id));
      setRows((p) => {
        const remaining = p.filter((r) => !visibleIds.has(r.id));
        if (workspaceView === 'IMAGE_ONLY') {
          return [...remaining, { ...createEmptyRow(), imageOnly: true }];
        }
        return remaining.length > 0 ? remaining : [createEmptyRow()];
      });
      flashStatus('Cleared current view (Ctrl+Z to undo)');
      return;
    }

    setRows((p) => {
      const keptImages = p.filter((r) => isDedicatedImageRow(r));
      return [createEmptyRow(), ...keptImages];
    });
    flashStatus('Cleared SQL rows (Ctrl+Z to undo)');
  };

  const activeColLabel = selAnchor ? orderedVisibleCols[selAnchor.c]?.label || '' : '';
  const learnedColorCount = Object.keys(colorDict).length;
  const duplicateTargetCount =
    selectedIds.size > 0
      ? filteredRowEntries.filter(({ row }) => selectedIds.has(row.id)).length
      : filteredRowEntries.length;

  const totalPinnedItems = pinnedCols.length + pinnedRowIds.length;
  const hasActiveFilter = workspaceView !== 'SQL_ALL' || columnPreset !== 'ALL';
  const selectedAllPinned =
    selectedIds.size > 0 && Array.from(selectedIds).every((id) => pinnedRowIds.includes(id));

  const viewTabs: {
    id: WorkspaceViewMode;
    label: string;
    count: number;
    badgeTone: string;
    activeTone: string;
  }[] = [
    {
      id: 'SQL_ALL',
      label: 'All SQL',
      count: viewCounts.sqlTotal,
      badgeTone: 'bg-slate-200 text-slate-700',
      activeTone: 'bg-slate-900 text-white border-slate-900',
    },
    {
      id: 'fca_ore_color_lookup',
      label: 'Color Table',
      count: viewCounts.color,
      badgeTone: 'bg-indigo-100 text-indigo-800',
      activeTone: 'bg-indigo-600 text-white border-indigo-600',
    },
    {
      id: 'fca_ore_drivetype_lookup',
      label: 'DriveType Table',
      count: viewCounts.drive,
      badgeTone: 'bg-violet-100 text-violet-800',
      activeTone: 'bg-violet-600 text-white border-violet-600',
    },
    {
      id: 'IMAGE_ONLY',
      label: 'Image Only',
      count: viewCounts.imageOnly,
      badgeTone: 'bg-cyan-100 text-cyan-800',
      activeTone: 'bg-gradient-to-r from-cyan-600 to-blue-600 text-white border-cyan-600',
    },
    ...(viewCounts.unassigned > 0 || workspaceView === 'UNASSIGNED'
      ? [
          {
            id: 'UNASSIGNED' as WorkspaceViewMode,
            label: 'Unassigned',
            count: viewCounts.unassigned,
            badgeTone: 'bg-amber-100 text-amber-800',
            activeTone: 'bg-amber-600 text-white border-amber-600',
          },
        ]
      : []),
  ];

  // Helper to compute exact zero-height inset box-shadow for yellow trim divider + pinned row shadow
  const getRowBoxShadow = (showYellowDivider: boolean, isLastPinnedRow: boolean): string | undefined => {
    const shadows: string[] = [];
    if (showYellowDivider) {
      shadows.push('inset 0 2px 0 0 #f59e0b');
    }
    if (isLastPinnedRow) {
      shadows.push('0 4px 10px -2px rgba(15,23,42,0.18)');
    }
    return shadows.length > 0 ? shadows.join(', ') : undefined;
  };

  // Helper to render a locked-height (38px) data cell identically across Left & Right panes
  const renderDataCell = (
    row: ColpRow,
    displayIdx: number,
    col: { key: keyof ColpRow; label: string; width: string; pxWidth: number },
    globalColIdx: number,
    isPinnedCell: boolean,
    isRowPinned: boolean,
    pinnedRowTop: number | undefined,
    stickyBaseBg: string,
    rowBoxShadow: string | undefined,
    rowBottomBorder: string
  ) => {
    const val = String(row[col.key] ?? '');
    const w = colWidths[col.key] ?? col.pxWidth;
    const cellSelected = isCellSelected(displayIdx, globalColIdx);
    const inFillPreview = isCellInFillPreview(displayIdx, globalColIdx);
    const anchor = isAnchorCell(displayIdx, globalColIdx);
    const isSelectCol = SELECT_COLS.has(col.key);
    const isDropdownOpen = openDropdown?.r === displayIdx && openDropdown?.c === globalColIdx;
    const isBottomRightOfSel =
      selRange !== null && displayIdx === selRange.maxR && globalColIdx === selRange.maxC;

    let cellHighlight = '';
    if (inFillPreview) {
      cellHighlight = 'bg-cyan-100/80 ring-1 ring-inset ring-cyan-500';
    } else if (cellSelected && selectedCellCount > 1) {
      cellHighlight = anchor
        ? 'bg-violet-300 ring-2 ring-inset ring-violet-700 text-violet-950 font-semibold'
        : 'bg-violet-200 ring-1 ring-inset ring-violet-500 text-violet-950 font-medium';
    } else if (cellSelected) {
      cellHighlight = 'bg-indigo-100 ring-2 ring-inset ring-indigo-600';
    } else if (isPinnedCell || isRowPinned) {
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
          ? 'bg-emerald-100 px-1.5 py-0.5 rounded leading-none'
          : row.action === 'UPDATE'
          ? 'bg-amber-100 px-1.5 py-0.5 rounded leading-none'
          : 'bg-rose-100 px-1.5 py-0.5 rounded leading-none'
        : '';

    return (
      <td
        key={col.key}
        style={{
          minWidth: w,
          width: w,
          maxWidth: w,
          height: ROW_HEIGHT,
          maxHeight: ROW_HEIGHT,
          ...(isRowPinned ? { top: pinnedRowTop } : {}),
          ...(rowBoxShadow ? { boxShadow: rowBoxShadow } : {}),
        }}
        onMouseDown={(e) => {
          if (
            openDropdown &&
            (openDropdown.r !== displayIdx || openDropdown.c !== globalColIdx)
          ) {
            setOpenDropdown(null);
          }
          if (e.shiftKey && selAnchor) {
            setSelFocus({ r: displayIdx, c: globalColIdx });
          } else {
            setSelAnchor({ r: displayIdx, c: globalColIdx });
            setSelFocus({ r: displayIdx, c: globalColIdx });
            setIsDraggingSel(true);
          }
        }}
        onMouseEnter={() => {
          if (isDraggingFill) {
            setFillTargetRow(displayIdx);
          } else if (isDraggingSel) {
            setSelFocus({ r: displayIdx, c: globalColIdx });
          }
        }}
        className={`${
          isRowPinned ? 'sticky z-30' : 'relative'
        } ${rowBottomBorder} box-border border-r border-slate-300 p-0 align-middle ${cellHighlight}`}
      >
        {isSelectCol ? (
          <div
            tabIndex={0}
            data-cell-focus={`${displayIdx}-${globalColIdx}`}
            onDoubleClick={(e) =>
              triggerDropdownAtCell(
                e.currentTarget.parentElement,
                displayIdx,
                globalColIdx,
                row,
                col.key
              )
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ' || e.key === 'F2') {
                e.preventDefault();
                triggerDropdownAtCell(
                  e.currentTarget.parentElement,
                  displayIdx,
                  globalColIdx,
                  row,
                  col.key
                );
              } else if (e.key === 'Escape' && isDropdownOpen) {
                e.preventDefault();
                setOpenDropdown(null);
              } else if (
                !e.ctrlKey &&
                !e.metaKey &&
                !e.altKey &&
                e.key.length === 1 &&
                /[a-zA-Z0-9]/.test(e.key)
              ) {
                // Quick-type shortcut for dropdown cells (e.g. I=INSERT, Y=Y, N=N, M=M)
                const k = e.key.toUpperCase();
                const opts = (SELECT_OPTIONS[col.key] || []).filter(Boolean);
                const match = opts.find((o) => o.toUpperCase().startsWith(k));
                if (match) {
                  e.preventDefault();
                  updateRow(row.id, { [col.key]: match }, true);
                }
              }
            }}
            className={`flex h-[37px] w-full cursor-cell items-center justify-between gap-1 overflow-hidden whitespace-nowrap px-2.5 outline-none ${dropdownTextStyle}`}
          >
            <span className={`truncate ${actionChipBg}`}>{val || '\u00A0'}</span>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => {
                e.stopPropagation();
                setSelAnchor({ r: displayIdx, c: globalColIdx });
                setSelFocus({ r: displayIdx, c: globalColIdx });
                triggerDropdownAtCell(
                  e.currentTarget.closest('td'),
                  displayIdx,
                  globalColIdx,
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
            type="text"
            data-cell-focus={`${displayIdx}-${globalColIdx}`}
            value={val}
            placeholder={
              col.key === 'customCdnPath'
                ? '/content/dam/.../folder or image.png'
                : col.key === 'color_code' && isImageOnlyView
                ? 'e.g. PR6 or fronthero'
                : col.key === 't1ImageUrl'
                ? 'https://...'
                : undefined
            }
            onChange={(e) => updateRow(row.id, { [col.key]: e.target.value })}
            className="block h-[37px] w-full truncate bg-transparent px-2.5 text-sm leading-[37px] text-slate-900 outline-none select-text"
          />
        )}

        {/* Google Sheets–style Drag Fill Handle on Bottom-Right of Selection */}
        {isBottomRightOfSel && (
          <div
            onMouseDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setOpenDropdown(null);
              setIsDraggingFill(true);
              setFillTargetRow(displayIdx);
            }}
            title="Drag down to auto-fill cells (or press Ctrl+D)"
            className="absolute -bottom-[1px] -right-[1px] z-40 h-2.5 w-2.5 cursor-crosshair rounded-[1px] border border-white bg-indigo-600 shadow-xs hover:scale-125"
          />
        )}
      </td>
    );
  };

  return (
    <section className="space-y-2.5">
      {/* Single Organized Grid Control Bar */}
      <div
        ref={toolbarRef}
        className="relative z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-300 bg-white px-3 py-2 shadow-md shadow-slate-300/40"
      >
        {/* Left: Workspace View Tabs */}
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-100/90 p-1">
          {viewTabs.map((tabItem) => {
            const active = workspaceView === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => handleSwitchWorkspaceView(tabItem.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-all ${
                  active
                    ? `${tabItem.activeTone} shadow-xs`
                    : 'border-transparent text-slate-700 hover:bg-white hover:text-slate-950'
                }`}
              >
                {tabItem.id === 'IMAGE_ONLY' && <Camera className="h-3.5 w-3.5" />}
                <span>{tabItem.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] font-bold ${
                    active ? 'bg-white/20 text-white' : tabItem.badgeTone
                  }`}
                >
                  {tabItem.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right: Consolidated Dropdown Menus + Undo/Redo */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Undo / Redo Compact Pair */}
          <div className="inline-flex items-center overflow-hidden rounded-xl border border-slate-300 bg-white">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              title="Undo (Ctrl+Z)"
              className="p-1.5 text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              title="Redo (Ctrl+Y)"
              className="border-l border-slate-200 p-1.5 text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-35"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 1. Primary Split Button: + Add Row & Multi-Add / Duplicate Dropdown */}
          <div className="relative inline-flex rounded-xl shadow-xs">
            <button
              type="button"
              onClick={() => handleAddRows(1)}
              className="inline-flex items-center gap-1.5 rounded-l-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-3 py-1.5 text-xs font-bold text-white transition hover:from-indigo-700 hover:to-blue-700"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isImageOnlyView ? 'Add Image Row' : 'Add Row'}</span>
            </button>
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'add' ? null : 'add'))}
              title="Add multiple rows or duplicate rows (x1 to x15)"
              className={`inline-flex items-center rounded-r-xl border-l border-indigo-400/50 px-2 py-1.5 text-white transition ${
                openMenu === 'add' ? 'bg-indigo-800' : 'bg-blue-600 hover:bg-blue-700'
              }`}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>

            {openMenu === 'add' && (
              <div className="absolute right-0 top-full z-50 mt-1.5 w-72 rounded-2xl border-2 border-slate-300 bg-white p-2.5 shadow-2xl shadow-slate-950/25">
                <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Insert Empty Rows
                </p>
                <div className="grid grid-cols-3 gap-1.5 pb-2.5">
                  {[1, 5, 10].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => handleAddRows(cnt)}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-center transition hover:border-indigo-400 hover:bg-indigo-50"
                    >
                      <div className="font-mono text-xs font-extrabold text-indigo-700">
                        +{cnt} Row{cnt === 1 ? '' : 's'}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {isImageOnlyView ? 'Image path' : 'Blank'}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="border-t border-slate-200 pt-2">
                  <div className="flex items-center justify-between px-2 pb-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Duplicate {selectedIds.size > 0 ? 'Selected' : 'Visible'} (
                      {duplicateTargetCount})
                    </span>
                    <span className="font-mono text-[10px] font-semibold text-indigo-600">
                      x1 – x15
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {DUPLICATE_MULTIPLIERS.map((mult) => (
                      <button
                        key={mult}
                        type="button"
                        onClick={() => handleDuplicateSelected(mult)}
                        title={`Create ${mult} copy/copies (+${duplicateTargetCount * mult} rows)`}
                        className="rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-center font-mono text-xs font-bold text-slate-800 transition hover:border-indigo-500 hover:bg-indigo-600 hover:text-white"
                      >
                        x{mult}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 2. Columns & Navigation Dropdown */}
          {!isImageOnlyView && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'columns' ? null : 'columns'))}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  openMenu === 'columns' || enableImageExtraction || columnPreset !== 'ALL'
                    ? 'border-indigo-300 bg-indigo-50/80 text-indigo-950'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Layers className="h-3.5 w-3.5 text-indigo-600" />
                <span>Columns &amp; Jump</span>
                {enableImageExtraction && (
                  <span className="rounded bg-cyan-600 px-1.5 py-0.2 font-mono text-[9px] font-bold text-white">
                    +IMG
                  </span>
                )}
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>

              {openMenu === 'columns' && (
                <div className="absolute right-0 top-full z-50 mt-1.5 w-80 rounded-2xl border-2 border-slate-300 bg-white p-2.5 shadow-2xl shadow-slate-950/25">
                  <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Visible Column Layout
                  </p>
                  <div className="space-y-1 pb-2.5">
                    {[
                      {
                        id: 'ALL' as ColumnFilterMode,
                        title: 'All SQL Columns (Sheet Order)',
                        desc: 'Show all 18 vehicle, color & pricing columns',
                      },
                      {
                        id: 'fca_ore_color_lookup' as ColumnFilterMode,
                        title: 'Color Lookup Columns Only',
                        desc: 'Focus on Color Code, Description, Type & Default',
                      },
                      {
                        id: 'fca_ore_drivetype_lookup' as ColumnFilterMode,
                        title: 'DriveType Lookup Columns Only',
                        desc: 'Focus on Cab Style, Seating, Doors & Base Price',
                      },
                    ].map((opt) => {
                      const active = columnPreset === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setColumnPreset(opt.id);
                            setOpenMenu(null);
                          }}
                          className={`flex w-full items-start justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition ${
                            active
                              ? 'bg-indigo-50 text-indigo-950 ring-1 ring-indigo-300'
                              : 'hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div>
                            <div className="text-xs font-bold">{opt.title}</div>
                            <div className="text-[11px] text-slate-500">{opt.desc}</div>
                          </div>
                          {active && <Check className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />}
                        </button>
                      );
                    })}
                  </div>

                  {/* Image URL Columns Toggle */}
                  <div className="border-t border-slate-200 py-2">
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl px-2.5 py-2 transition hover:bg-cyan-50/70">
                      <input
                        type="checkbox"
                        checked={enableImageExtraction}
                        onChange={(e) => setEnableImageExtraction(e.target.checked)}
                        className="mt-0.5 rounded border-slate-400 accent-cyan-600"
                      />
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                          <ImageDown className="h-3.5 w-3.5 text-cyan-600" />
                          <span>Attach Image URLs in SQL Grid</span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Show CDN Path &amp; T1 Image URL columns alongside SQL rows
                        </p>
                      </div>
                    </label>
                  </div>

                  {/* Quick Horizontal Section Jump */}
                  <div className="border-t border-slate-200 pt-2">
                    <div className="flex items-center justify-between px-2 pb-1.5">
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        <ArrowLeftRight className="h-3 w-3 text-indigo-500" />
                        Scroll To Section
                      </span>
                      <button
                        type="button"
                        onClick={scrollToLastColumn}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:underline"
                      >
                        <span>Last Column</span>
                        <ArrowRightToLine className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {availableSections.map((sec) => (
                        <button
                          key={sec.id}
                          type="button"
                          onClick={() => jumpToSection(sec)}
                          className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left transition hover:border-indigo-400 hover:bg-indigo-50"
                        >
                          <div className="text-xs font-bold text-slate-800">{sec.label}</div>
                          <div className="truncate text-[10px] text-slate-500">{sec.hint}</div>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quick Contextual Delete when Rows are Checked */}
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={deleteCheckedRows}
              title="Delete checked rows (or press Delete key)"
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400 bg-rose-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-rose-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete ({selectedIds.size})</span>
            </button>
          )}

          {/* 3. More Controls Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'actions' ? null : 'actions'))}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                openMenu === 'actions' || totalPinnedItems > 0 || hasActiveFilter
                  ? 'border-slate-400 bg-slate-100 text-slate-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <MoreHorizontal className="h-4 w-4 text-slate-600" />
              <span>More</span>
              {totalPinnedItems > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                  {totalPinnedItems} pinned
                </span>
              )}
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
            </button>

            {openMenu === 'actions' && (
              <div className="absolute right-0 top-full z-50 mt-1.5 w-72 rounded-2xl border-2 border-slate-300 bg-white p-2 shadow-2xl shadow-slate-950/25">
                <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Pinning &amp; View Controls
                </p>

                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={handlePinSelectedRows}
                    className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-indigo-50"
                  >
                    <Pin className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        {selectedAllPinned
                          ? `Unpin Selected Rows (${selectedIds.size})`
                          : `Pin Selected Rows (${selectedIds.size})`}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Keep checked rows frozen at the top while scrolling
                      </div>
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  disabled={totalPinnedItems === 0}
                  onClick={handleUnpinAll}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <PinOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      Unpin All ({pinnedCols.length} cols, {pinnedRowIds.length} rows)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Release all frozen columns and reference rows
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!hasActiveFilter}
                  onClick={handleResetFilters}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <FilterX className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
                  <div>
                    <div className="text-xs font-bold text-slate-900">Clear Active Filters</div>
                    <div className="text-[11px] text-slate-500">
                      Return to All SQL rows and full column layout
                    </div>
                  </div>
                </button>

                <div className="my-1.5 border-t border-slate-200" />

                <button
                  type="button"
                  onClick={handleDeleteOrClearVisible}
                  className="flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition hover:bg-rose-50"
                >
                  <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <div>
                    <div className="text-xs font-bold text-rose-700">
                      {selectedIds.size > 0
                        ? `Delete Selected Rows (${selectedIds.size})`
                        : `Clear Current View (${filteredRowEntries.length} rows)`}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {isImageOnlyView
                        ? 'Clears Image-Only rows without touching SQL rows'
                        : 'Clears rows in the active view'}
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Split-Pane Grid Card */}
      <div
        ref={gridCardRef}
        className="isolate relative z-0 overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-xl shadow-slate-300/40 overscroll-x-none"
      >
        {/* Horizontal Scroll Progress Rail */}
        <div className="h-1 w-full bg-slate-200">
          <div
            style={{ width: `${Math.max(12, scrollPercent)}%` }}
            className="h-full bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-400 transition-all duration-100"
          />
        </div>

        {/* Unified Vertical Scroll Container */}
        <div
          ref={verticalScrollRef}
          onScroll={handleVerticalScroll}
          className="studio-dot-grid overflow-y-auto overflow-x-hidden overscroll-x-none min-h-[280px] max-h-[calc(100vh-250px)]"
        >
          {/* items-start prevents a horizontal scrollbar in one pane from stretching rows in the other */}
          <div className="flex w-full items-start">
            {/* LEFT PANE: Fixed [Checkbox + #] + ALL Pinned Columns */}
            <div
              ref={leftPaneScrollRef}
              onScroll={handleLeftPaneScroll}
              style={{
                width: leftPaneViewportWidth,
                minWidth: leftPaneViewportWidth,
                maxWidth: leftPaneViewportWidth,
              }}
              className={`shrink-0 overscroll-x-none ${
                hasPinnedCols
                  ? 'overflow-x-auto border-r-2 border-r-cyan-500 shadow-[4px_0_12px_-2px_rgba(15,23,42,0.22)]'
                  : 'overflow-x-hidden border-r-2 border-r-slate-300'
              }`}
            >
              <table
                ref={leftTableRef}
                className="table-fixed w-max min-w-full border-separate border-spacing-0 bg-white text-sm select-none"
              >
                <colgroup>
                  <col style={{ width: 44 }} />
                  <col style={{ width: 56 }} />
                  {pinnedVisibleCols.map((col) => (
                    <col key={col.key} style={{ width: colWidths[col.key] ?? col.pxWidth }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-40 bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-100">
                  <tr style={{ height: HEADER_HEIGHT, maxHeight: HEADER_HEIGHT }}>
                    <th
                      style={{ left: 0, width: 44, height: HEADER_HEIGHT, maxHeight: HEADER_HEIGHT }}
                      className="sticky top-0 z-50 box-border border-b-2 border-r border-slate-700 bg-slate-900 p-0 text-center"
                    >
                      <div className="flex h-[40px] items-center justify-center">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAll}
                          className="rounded border-slate-400 accent-indigo-500"
                        />
                      </div>
                    </th>
                    <th
                      style={{ left: 44, width: 56, height: HEADER_HEIGHT, maxHeight: HEADER_HEIGHT }}
                      className="sticky top-0 z-50 box-border border-b-2 border-r border-slate-700 bg-slate-900 p-0 text-center text-slate-300"
                    >
                      <div className="flex h-[40px] items-center justify-center">#</div>
                    </th>
                    {pinnedVisibleCols.map((col) => {
                      const w = colWidths[col.key] ?? col.pxWidth;
                      return (
                        <th
                          key={col.key}
                          data-col-key={col.key}
                          style={{ minWidth: w, width: w, height: HEADER_HEIGHT, maxHeight: HEADER_HEIGHT }}
                          className="sticky top-0 z-40 box-border border-b-2 border-r border-indigo-800 bg-indigo-950 p-0 text-left whitespace-nowrap text-cyan-200"
                        >
                          <div className="flex h-[40px] items-center justify-between gap-2 px-3">
                            <span className="truncate">{col.label}</span>
                            <button
                              type="button"
                              onClick={() => togglePinColumn(col.key)}
                              title="Unpin column"
                              className="shrink-0 rounded bg-cyan-400/20 p-1 text-cyan-300 transition hover:bg-cyan-400/35"
                            >
                              <Pin className="h-3.5 w-3.5 fill-current" />
                            </button>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {filteredRowEntries.length === 0 ? (
                    <tr style={{ height: 104 }}>
                      <td
                        colSpan={pinnedVisibleCols.length + 2}
                        className="border-b border-slate-300 px-3 text-center text-xs text-slate-400"
                      >
                        —
                      </td>
                    </tr>
                  ) : (
                    filteredRowEntries.map(({ row }, displayIdx) => {
                      const isRowChecked = selectedIds.has(row.id);
                      const isRowPinned = pinnedRowTopOffsets[row.id] !== undefined;
                      const pinnedRowTop = pinnedRowTopOffsets[row.id];
                      const isLastPinnedRow = isRowPinned && row.id === lastPinnedRowId;
                      const isEven = displayIdx % 2 === 1;

                      // Golden-yellow trim divider ONLY on fca_ore_color_lookup rows (NEVER on drivetype rows!)
                      const prevRow =
                        displayIdx > 0 ? filteredRowEntries[displayIdx - 1].row : null;
                      const currTrim = row.trim_desc.trim().toLowerCase();
                      const prevTrim = prevRow ? prevRow.trim_desc.trim().toLowerCase() : '';
                      const showYellowDivider =
                        !isImageOnlyView &&
                        !isRowPinned &&
                        workspaceView !== 'fca_ore_drivetype_lookup' &&
                        row.table === 'fca_ore_color_lookup' &&
                        prevRow?.table === 'fca_ore_color_lookup' &&
                        displayIdx > 0 &&
                        currTrim !== '' &&
                        prevTrim !== '' &&
                        currTrim !== prevTrim;

                      const rowBoxShadow = getRowBoxShadow(showYellowDivider, isLastPinnedRow);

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
                        ? 'border-b border-b-indigo-400'
                        : 'border-b border-slate-300';

                      return (
                        <React.Fragment key={row.id}>
                          <tr
                            style={{ height: ROW_HEIGHT, maxHeight: ROW_HEIGHT }}
                            className={`transition-colors ${rowBaseBg}`}
                          >
                            <td
                              style={{
                                left: 0,
                                width: 44,
                                height: ROW_HEIGHT,
                                maxHeight: ROW_HEIGHT,
                                ...(isRowPinned ? { top: pinnedRowTop } : {}),
                                ...(rowBoxShadow ? { boxShadow: rowBoxShadow } : {}),
                              }}
                              className={`sticky ${
                                isRowPinned ? 'z-40' : 'z-30'
                              } ${rowBottomBorder} box-border border-r border-slate-300 p-0 text-center align-middle ${stickyBaseBg} ${
                                isRowChecked
                                  ? 'border-l-4 border-l-sky-500'
                                  : isRowPinned
                                  ? 'border-l-4 border-l-indigo-500'
                                  : ''
                              }`}
                            >
                              <div className="flex h-[37px] items-center justify-center">
                                <input
                                  type="checkbox"
                                  checked={isRowChecked}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleToggleRowCheckbox(row.id, displayIdx, e.shiftKey);
                                  }}
                                  onChange={() => {}}
                                  className="cursor-pointer accent-sky-600"
                                />
                              </div>
                            </td>
                            <td
                              style={{
                                left: 44,
                                width: 56,
                                height: ROW_HEIGHT,
                                maxHeight: ROW_HEIGHT,
                                ...(isRowPinned ? { top: pinnedRowTop } : {}),
                                ...(rowBoxShadow ? { boxShadow: rowBoxShadow } : {}),
                              }}
                              className={`sticky ${
                                isRowPinned ? 'z-40' : 'z-30'
                              } ${rowBottomBorder} box-border border-r border-slate-300 p-0 text-center align-middle font-mono text-xs font-bold ${stickyBaseBg}`}
                            >
                              <div className="flex h-[37px] items-center justify-center gap-1 px-1">
                                <span
                                  className={
                                    isRowPinned
                                      ? 'font-extrabold text-indigo-800'
                                      : 'text-slate-500'
                                  }
                                >
                                  {displayIdx + 1}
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
                                  <Pin
                                    className={`h-3 w-3 ${isRowPinned ? 'fill-current' : ''}`}
                                  />
                                </button>
                              </div>
                            </td>
                            {pinnedVisibleCols.map((col, pIdx) =>
                              renderDataCell(
                                row,
                                displayIdx,
                                col,
                                pIdx,
                                true,
                                isRowPinned,
                                pinnedRowTop,
                                stickyBaseBg,
                                rowBoxShadow,
                                rowBottomBorder
                              )
                            )}
                          </tr>

                          {row.action === 'UPDATE' && !isImageOnlyView && (
                            <tr
                              style={{ height: updateRowHeights[row.id] ?? 44 }}
                              className="bg-amber-50/70"
                            >
                              <td
                                colSpan={pinnedVisibleCols.length + 2}
                                className="box-border border-b border-amber-300 px-3 py-0 text-[11px] font-bold text-amber-900"
                              >
                                Row #{displayIdx + 1} SET →
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* RIGHT PANE: ALL Unpinned Columns */}
            {unpinnedVisibleCols.length > 0 && (
              <div
                ref={rightPaneScrollRef}
                onScroll={handleRightPaneScroll}
                className="min-w-0 flex-1 overflow-x-auto overscroll-x-none"
              >
                <table
                  ref={rightTableRef}
                  className="table-fixed w-max min-w-full border-separate border-spacing-0 bg-white text-sm select-none"
                >
                  <colgroup>
                    {unpinnedVisibleCols.map((col) => (
                      <col key={col.key} style={{ width: colWidths[col.key] ?? col.pxWidth }} />
                    ))}
                  </colgroup>
                  <thead className="sticky top-0 z-40 bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-100">
                    <tr style={{ height: HEADER_HEIGHT, maxHeight: HEADER_HEIGHT }}>
                      {unpinnedVisibleCols.map((col) => {
                        const w = colWidths[col.key] ?? col.pxWidth;
                        return (
                          <th
                            key={col.key}
                            data-col-key={col.key}
                            style={{ minWidth: w, width: w, height: HEADER_HEIGHT, maxHeight: HEADER_HEIGHT }}
                            className="sticky top-0 z-40 box-border border-b-2 border-r border-slate-700 bg-slate-900 p-0 text-left whitespace-nowrap"
                          >
                            <div className="flex h-[40px] items-center justify-between gap-2 px-3">
                              <span className="truncate">{col.label}</span>
                              {!isImageOnlyView && (
                                <button
                                  type="button"
                                  onClick={() => togglePinColumn(col.key)}
                                  title="Pin column to left pane"
                                  className="shrink-0 rounded p-1 text-slate-400 transition hover:bg-slate-700 hover:text-white"
                                >
                                  <Pin className="h-3.5 w-3.5" />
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
                      <tr style={{ height: 104 }}>
                        <td
                          colSpan={unpinnedVisibleCols.length}
                          className="border-b border-slate-300 px-6 text-center text-xs text-slate-500"
                        >
                          No rows in this view yet. Click{' '}
                          <button
                            type="button"
                            onClick={() => handleAddRows(1)}
                            className="font-bold text-indigo-600 underline hover:text-indigo-800"
                          >
                            + {isImageOnlyView ? 'Add Image Row' : 'Add Row'}
                          </button>{' '}
                          or paste directly from Excel / Google Sheets.
                        </td>
                      </tr>
                    ) : (
                      filteredRowEntries.map(({ row }, displayIdx) => {
                        const isRowChecked = selectedIds.has(row.id);
                        const isRowPinned = pinnedRowTopOffsets[row.id] !== undefined;
                        const pinnedRowTop = pinnedRowTopOffsets[row.id];
                        const isLastPinnedRow = isRowPinned && row.id === lastPinnedRowId;
                        const isEven = displayIdx % 2 === 1;

                        // Golden-yellow trim divider ONLY on fca_ore_color_lookup rows
                        const prevRow =
                          displayIdx > 0 ? filteredRowEntries[displayIdx - 1].row : null;
                        const currTrim = row.trim_desc.trim().toLowerCase();
                        const prevTrim = prevRow ? prevRow.trim_desc.trim().toLowerCase() : '';
                        const showYellowDivider =
                          !isImageOnlyView &&
                          !isRowPinned &&
                          workspaceView !== 'fca_ore_drivetype_lookup' &&
                          row.table === 'fca_ore_color_lookup' &&
                          prevRow?.table === 'fca_ore_color_lookup' &&
                          displayIdx > 0 &&
                          currTrim !== '' &&
                          prevTrim !== '' &&
                          currTrim !== prevTrim;

                        const rowBoxShadow = getRowBoxShadow(showYellowDivider, isLastPinnedRow);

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
                          ? 'border-b border-b-indigo-400'
                          : 'border-b border-slate-300';

                        return (
                          <React.Fragment key={row.id}>
                            <tr
                              style={{ height: ROW_HEIGHT, maxHeight: ROW_HEIGHT }}
                              className={`transition-colors ${rowBaseBg}`}
                            >
                              {unpinnedVisibleCols.map((col, uIdx) =>
                                renderDataCell(
                                  row,
                                  displayIdx,
                                  col,
                                  pinnedVisibleCols.length + uIdx,
                                  false,
                                  isRowPinned,
                                  pinnedRowTop,
                                  stickyBaseBg,
                                  rowBoxShadow,
                                  rowBottomBorder
                                )
                              )}
                            </tr>

                            {row.action === 'UPDATE' && !isImageOnlyView && (
                              <tr
                                ref={(el) => {
                                  if (el) {
                                    const h = Math.round(el.getBoundingClientRect().height);
                                    if (h > 0 && updateRowHeights[row.id] !== h) {
                                      setUpdateRowHeights((prev) => ({ ...prev, [row.id]: h }));
                                    }
                                  }
                                }}
                                data-update-set-row="true"
                                className="bg-amber-50"
                              >
                                <td
                                  colSpan={unpinnedVisibleCols.length}
                                  className="box-border border-b border-amber-300 px-4 py-2 text-xs"
                                >
                                  <div className="flex flex-wrap items-center gap-2">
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
                                          onChange={(e) =>
                                            updateSetField(row.id, col, e.target.value)
                                          }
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
              </div>
            )}
          </div>

          {/* Quick-Add Strip */}
          <div className="sticky left-0 flex items-center gap-2 p-3">
            <button
              type="button"
              onClick={() => handleAddRows(1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-dashed border-slate-400 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-xs transition hover:border-indigo-500 hover:bg-indigo-50 hover:text-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" /> {isImageOnlyView ? 'New Image Row' : 'New Row'}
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

            {statusFeedback && (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/50 bg-emerald-500/20 px-2 py-0.5 font-bold text-emerald-200">
                <Check className="h-3 w-3" />
                {statusFeedback}
              </span>
            )}

            {selectedIds.size > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 font-bold text-rose-200">
                {selectedIds.size} row{selectedIds.size === 1 ? '' : 's'} checked · Press Delete
              </span>
            )}

            {selectedCellCount > 1 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-violet-400/50 bg-violet-500/20 px-2 py-0.5 font-bold text-violet-200">
                <Sparkles className="h-3 w-3" />
                {selectedCellCount} cells selected
              </span>
            )}

            {learnedColorCount > 0 && !isImageOnlyView && (
              <span
                title="Color Description & Color Type auto-fill from previously entered Color Codes"
                className="inline-flex items-center gap-1 rounded-md border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300"
              >
                <BookmarkCheck className="h-3 w-3" />
                {learnedColorCount} Color Code{learnedColorCount === 1 ? '' : 's'} Saved
              </span>
            )}

            {validImageRowsCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 font-semibold text-cyan-200">
                <ImageDown className="h-3 w-3" />
                {validImageRowsCount} Image{validImageRowsCount === 1 ? '' : 's'} Synced
              </span>
            )}

            {pinnedVisibleCols.length > 0 && (
              <span className="inline-flex items-center gap-1 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 font-semibold text-cyan-200">
                <Pin className="h-3 w-3" />
                {pinnedVisibleCols.length} col{pinnedVisibleCols.length === 1 ? '' : 's'} pinned
                {leftPaneNeedsScroll ? ' (scroll left pane)' : ''}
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
                Ctrl + C / V / D / Z
              </kbd>
              Copy · Tile Paste · Fill Down · Undo
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200">
                Shift + Click
              </kbd>
              Multi-Select
            </span>
          </div>
        </div>
      </div>

      {/* Portaled Dropdown Menu */}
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
                    updateRow(openDropdown.rowId, { [openDropdown.colKey]: opt }, true);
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