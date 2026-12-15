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
type NullableThead = HTMLTableSectionElement | null;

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

function isDedicatedImageRow(row: ColpRow): boolean {
  if (row.imageOnly) return true;
  const hasCdn = (row.customCdnPath?.trim() ?? '') !== '';
  const hasUrl = row.t1ImageUrl.trim() !== '';
  return !row.action && !row.table && (hasCdn || hasUrl);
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
  const [columnPreset, setColumnPreset] = useState<ColumnFilterMode>('ALL');
  const [workspaceView, setWorkspaceView] = useState<WorkspaceViewMode>('SQL_ALL');

  // Sticky / Pinned columns & rows state (persisted in localStorage)
  const [pinnedCols, setPinnedCols] = useState<string[]>([]);
  const [pinnedRowIds, setPinnedRowIds] = useState<string[]>([]);
  const [pinsLoaded, setPinsLoaded] = useState(false);

  // Viewport & header dimensions for responsive split-pane sizing and row pinning
  const [viewportWidth, setViewportWidth] = useState<number>(1360);
  const [headerHeight, setHeaderHeight] = useState<number>(42);
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [updateRowHeights, setUpdateRowHeights] = useState<Record<string, number>>({});

  // Learned Color Code -> { color_description, color_type } dictionary
  const [colorDict, setColorDict] = useState<ColorDictionary>({});
  const [dictLoaded, setDictLoaded] = useState(false);

  // Single consolidated toolbar dropdown state
  const [openMenu, setOpenMenu] = useState<ActiveToolbarMenu>(null);

  // Excel-style multi-cell selection state (r = actual index in `rows`, c = index in `orderedVisibleCols`)
  const [selAnchor, setSelAnchor] = useState<NullableCellCoord>(null);
  const [selFocus, setSelFocus] = useState<NullableCellCoord>(null);
  const [isDraggingSel, setIsDraggingSel] = useState(false);

  // Portaled cell dropdown menu state
  const [openDropdown, setOpenDropdown] = useState<NullableOpenDropdown>(null);

  // Horizontal scroll progress for right pane
  const [scrollPercent, setScrollPercent] = useState(0);

  const verticalScrollRef = useRef<NullableDiv>(null);
  const leftPaneScrollRef = useRef<NullableDiv>(null);
  const rightPaneScrollRef = useRef<NullableDiv>(null);
  const leftTableRef = useRef<NullableTable>(null);
  const rightTableRef = useRef<NullableTable>(null);
  const theadRef = useRef<NullableThead>(null);
  const toolbarRef = useRef<NullableDiv>(null);
  const dropdownMenuRef = useRef<NullableDiv>(null);

  const isImageOnlyView = workspaceView === 'IMAGE_ONLY' || columnPreset === 'IMAGE_ONLY';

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

  // Track grid container width & sticky thead height
  useEffect(() => {
    const container = verticalScrollRef.current;
    const theadEl = theadRef.current;
    if (!container && !theadEl) return;

    const updateMetrics = () => {
      if (verticalScrollRef.current) {
        setViewportWidth(verticalScrollRef.current.clientWidth || 1360);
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

  // Live counts: SQL rows are cleanly separated from Image-Only rows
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

  // Filter rows by active workspace view (`SQL_ALL` excludes `Image Only` rows)
  const filteredRowEntries = useMemo(() => {
    return rows
      .map((row, actualIdx) => ({ row, actualIdx }))
      .filter(({ row }) => {
        const imgOnly = isDedicatedImageRow(row);

        if (workspaceView === 'IMAGE_ONLY') {
          return imgOnly;
        }
        if (imgOnly) {
          return false;
        }
        if (workspaceView === 'fca_ore_color_lookup') {
          return row.table === 'fca_ore_color_lookup';
        }
        if (workspaceView === 'fca_ore_drivetype_lookup') {
          return row.table === 'fca_ore_drivetype_lookup';
        }
        if (workspaceView === 'UNASSIGNED') {
          return row.table === '';
        }
        return true;
      });
  }, [rows, workspaceView]);

  const visibleRowIdxSet = useMemo(() => {
    return new Set(filteredRowEntries.map((e) => e.actualIdx));
  }, [filteredRowEntries]);

  // Cumulative sticky top offsets for pinned rows
  const { pinnedRowTopOffsets, lastPinnedRowId, activePinnedRowCount } = useMemo(() => {
    const offsets: Record<string, number> = {};
    let currentTop = headerHeight;
    let lastId = '';
    let count = 0;

    for (const { row } of filteredRowEntries) {
      if (pinnedRowIds.includes(row.id)) {
        offsets[row.id] = currentTop;
        currentTop += rowHeights[row.id] ?? 38;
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

  const handleSwitchWorkspaceView = (mode: WorkspaceViewMode) => {
    setWorkspaceView(mode);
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

  // Full text widths for EVERY column + Left Pinned Pane viewport sizing (with independent horizontal scroll when limit is reached)
  const {
    colWidths,
    leftPaneViewportWidth,
    leftPaneNeedsScroll,
    hasPinnedCols,
  } = useMemo(() => {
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

    // Reserve at least 360px on the right when unpinned columns exist so they remain comfortably accessible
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
  }, [baseVisibleCols, pinnedVisibleCols, unpinnedVisibleCols.length, rows, isImageOnlyView, viewportWidth]);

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

  // Scroll to section in whichever pane (Left Pinned or Right Unpinned) holds that column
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

      const rightTh = rightTableRef.current?.querySelector<HTMLElement>(`th[data-col-key="${key}"]`);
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

  // Hold Shift + Mouse Wheel over either pane to pan that pane horizontally
  const handlePaneWheelPan = (
    e: React.WheelEvent<HTMLDivElement>,
    paneRef: React.RefObject<NullableDiv>
  ) => {
    if (!e.shiftKey || !paneRef.current) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      paneRef.current.scrollLeft += e.deltaY;
    }
  };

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

  useEffect(() => {
    if (!openDropdown) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (dropdownMenuRef.current && dropdownMenuRef.current.contains(target)) {
        return;
      }
      if (leftTableRef.current && leftTableRef.current.contains(target)) {
        return;
      }
      if (rightTableRef.current && rightTableRef.current.contains(target)) {
        return;
      }
      setOpenDropdown(null);
    };
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [openDropdown]);

  const isInsideGridTables = (el: HTMLElement | null): boolean => {
    if (!el) return false;
    return Boolean(
      (leftTableRef.current && leftTableRef.current.contains(el)) ||
        (rightTableRef.current && rightTableRef.current.contains(el))
    );
  };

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
        if (!isImageOnlyView && clean.trim() !== '') {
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
              const colDef = orderedVisibleCols[c];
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
              const colDef = orderedVisibleCols[startColIdx + cOffset];
              if (!colDef) return;
              assignCellValue(updated, colDef.key, cellVal.trim(), next);
            });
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
            cells.forEach((cellVal, cOffset) => {
              const colDef = orderedVisibleCols[startColIdx + cOffset];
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
      isImageOnlyView,
      workspaceView,
      orderedVisibleCols,
      setRows,
      assignCellValue,
    ]
  );

  // Global Ctrl+C & Delete/Backspace for selected visible cells across both panes
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!selRange) return;

      const active = document.activeElement as HTMLElement | null;
      const isOutsideGrid =
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        !isInsideGridTables(active);

      if (isOutsideGrid) return;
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
            const col = orderedVisibleCols[c];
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
              const colDef = orderedVisibleCols[c];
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
  }, [selRange, selectedCellCount, visibleRowIdxSet, rows, orderedVisibleCols, setRows, assignCellValue]);

  // Global Ctrl+V for pasting across 1 or multiple selected cells
  useEffect(() => {
    const handleGlobalPaste = (e: ClipboardEvent) => {
      if (!selRange) return;

      const active = document.activeElement as HTMLElement | null;
      const isOutsideGrid =
        active &&
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) &&
        !isInsideGridTables(active);

      if (isOutsideGrid) return;
      if (active && active.closest('tr[data-update-set-row="true"]')) return;

      const raw = e.clipboardData?.getData('text/plain') ?? '';
      if (!raw) return;

      const isMultiLineOrTab = raw.includes('\t') || raw.includes('\n');
      const targetCol = orderedVisibleCols[selRange.minC];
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
  }, [selRange, selectedCellCount, orderedVisibleCols, applyPasteData]);

  const updateRow = (id: string, patch: Partial<ColpRow>) => {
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
    setOpenMenu(null);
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
  };

  const handleDeleteOrClearVisible = () => {
    setOpenDropdown(null);
    setOpenMenu(null);

    if (selectedIds.size > 0) {
      setRows((p) => {
        const remaining = p.filter((r) => !selectedIds.has(r.id));
        return remaining.length > 0 ? remaining : [createEmptyRow()];
      });
      setSelectedIds(new Set());
      return;
    }

    if (workspaceView !== 'SQL_ALL') {
      const visibleIds = new Set(filteredRowEntries.map((e) => e.row.id));
      setRows((p) => {
        const remaining = p.filter((r) => !visibleIds.has(r.id));
        if (workspaceView === 'IMAGE_ONLY') {
          return [...remaining, { ...createEmptyRow(), imageOnly: true }];
        }
        return remaining.length > 0 ? remaining : [createEmptyRow()];
      });
      return;
    }

    setRows((p) => {
      const keptImages = p.filter((r) => isDedicatedImageRow(r));
      return [createEmptyRow(), ...keptImages];
    });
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

  // Helper to render a data cell identically across Left Pinned Pane and Right Unpinned Pane
  const renderDataCell = (
    row: ColpRow,
    actualIdx: number,
    col: { key: keyof ColpRow; label: string; width: string; pxWidth: number },
    globalColIdx: number,
    isPinnedCell: boolean,
    isRowPinned: boolean,
    pinnedRowTop: number | undefined,
    stickyBaseBg: string,
    trimDividerClass: string,
    rowBottomBorder: string
  ) => {
    const val = String(row[col.key] ?? '');
    const w = colWidths[col.key] ?? col.pxWidth;
    const cellSelected = isCellSelected(actualIdx, globalColIdx);
    const anchor = isAnchorCell(actualIdx, globalColIdx);
    const isSelectCol = SELECT_COLS.has(col.key);
    const isDropdownOpen = openDropdown?.r === actualIdx && openDropdown?.c === globalColIdx;

    let cellHighlight = '';
    if (cellSelected && selectedCellCount > 1) {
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
          ? 'bg-emerald-100 px-1.5 py-0.5 rounded'
          : row.action === 'UPDATE'
          ? 'bg-amber-100 px-1.5 py-0.5 rounded'
          : 'bg-rose-100 px-1.5 py-0.5 rounded'
        : '';

    return (
      <td
        key={col.key}
        style={{
          minWidth: w,
          width: w,
          ...(isRowPinned ? { top: pinnedRowTop } : {}),
        }}
        onMouseDown={(e) => {
          if (
            openDropdown &&
            (openDropdown.r !== actualIdx || openDropdown.c !== globalColIdx)
          ) {
            setOpenDropdown(null);
          }
          if (e.shiftKey && selAnchor) {
            setSelFocus({ r: actualIdx, c: globalColIdx });
          } else {
            setSelAnchor({ r: actualIdx, c: globalColIdx });
            setSelFocus({ r: actualIdx, c: globalColIdx });
            setIsDraggingSel(true);
          }
        }}
        onMouseEnter={() => {
          if (isDraggingSel) {
            setSelFocus({ r: actualIdx, c: globalColIdx });
          }
        }}
        className={`${
          isRowPinned ? 'sticky z-30' : 'relative'
        } ${trimDividerClass} ${rowBottomBorder} h-[38px] border-r border-slate-300 p-0 ${cellHighlight}`}
      >
        {isSelectCol ? (
          <div
            tabIndex={0}
            onDoubleClick={(e) =>
              triggerDropdownAtCell(
                e.currentTarget.parentElement,
                actualIdx,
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
                  actualIdx,
                  globalColIdx,
                  row,
                  col.key
                );
              } else if (e.key === 'Escape' && isDropdownOpen) {
                e.preventDefault();
                setOpenDropdown(null);
              }
            }}
            className={`flex h-[37px] w-full cursor-cell items-center justify-between gap-1 px-2.5 outline-none ${dropdownTextStyle}`}
          >
            <span className={actionChipBg}>{val || '\u00A0'}</span>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => {
                e.stopPropagation();
                setSelAnchor({ r: actualIdx, c: globalColIdx });
                setSelFocus({ r: actualIdx, c: globalColIdx });
                triggerDropdownAtCell(
                  e.currentTarget.closest('td'),
                  actualIdx,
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
            className="h-[37px] w-full bg-transparent px-2.5 text-slate-900 outline-none select-text"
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

        {/* Right: Consolidated Dropdown Menus */}
        <div className="flex flex-wrap items-center gap-1.5">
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
              onClick={handleDeleteOrClearVisible}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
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
      <div className="isolate relative z-0 overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-xl shadow-slate-300/40">
        {/* Horizontal Scroll Progress Rail */}
        <div className="h-1 w-full bg-slate-200">
          <div
            style={{ width: `${Math.max(12, scrollPercent)}%` }}
            className="h-full bg-gradient-to-r from-indigo-500 via-blue-500 to-cyan-400 transition-all duration-100"
          />
        </div>

        {/* Unified Vertical Scroll Container (both Left Pinned Pane & Right Unpinned Pane scroll vertically together) */}
        <div
          ref={verticalScrollRef}
          onScroll={handleVerticalScroll}
          className="studio-dot-grid overflow-y-auto overflow-x-hidden min-h-[280px] max-h-[calc(100vh-250px)]"
        >
          <div className="flex w-full items-stretch">
            {/* LEFT PANE: Fixed [Checkbox + #] + ALL Pinned Columns (with its own horizontal scroll when needed) */}
            <div
              ref={leftPaneScrollRef}
              onScroll={handleLeftPaneScroll}
              onWheel={(e) => handlePaneWheelPan(e, leftPaneScrollRef)}
              style={{
                width: leftPaneViewportWidth,
                minWidth: leftPaneViewportWidth,
                maxWidth: leftPaneViewportWidth,
              }}
              className={`shrink-0 ${
                hasPinnedCols
                  ? 'overflow-x-auto border-r-2 border-r-cyan-500 shadow-[4px_0_12px_-2px_rgba(15,23,42,0.22)]'
                  : 'overflow-x-hidden border-r-2 border-r-slate-300'
              }`}
            >
              <table
                ref={leftTableRef}
                className="w-max min-w-full border-separate border-spacing-0 bg-white text-sm select-none"
              >
                <thead
                  ref={theadRef}
                  className="sticky top-0 z-40 bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-100"
                >
                  <tr className="h-[42px]">
                    <th
                      style={{ left: 0 }}
                      className="sticky top-0 z-50 h-[42px] min-w-[44px] w-[44px] border-b-2 border-r border-slate-700 bg-slate-900 p-2.5 text-center"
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
                      className="sticky top-0 z-50 h-[42px] min-w-[56px] w-[56px] border-b-2 border-r border-slate-700 bg-slate-900 px-2 py-2.5 text-center text-slate-300"
                    >
                      #
                    </th>
                    {pinnedVisibleCols.map((col) => {
                      const w = colWidths[col.key] ?? col.pxWidth;
                      return (
                        <th
                          key={col.key}
                          data-col-key={col.key}
                          style={{ minWidth: w, width: w }}
                          className="sticky top-0 z-40 h-[42px] border-b-2 border-r border-indigo-800 bg-indigo-950 px-3 py-2.5 text-left whitespace-nowrap text-cyan-200"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span>{col.label}</span>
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
                    <tr className="h-[104px]">
                      <td
                        colSpan={pinnedVisibleCols.length + 2}
                        className="border-b border-slate-300 px-3 py-12 text-center text-xs text-slate-400"
                      >
                        —
                      </td>
                    </tr>
                  ) : (
                    filteredRowEntries.map(({ row, actualIdx }, displayIdx) => {
                      const isRowChecked = selectedIds.has(row.id);
                      const isRowPinned = pinnedRowTopOffsets[row.id] !== undefined;
                      const pinnedRowTop = pinnedRowTopOffsets[row.id];
                      const isLastPinnedRow = isRowPinned && row.id === lastPinnedRowId;
                      const isEven = displayIdx % 2 === 1;

                      const prevRow =
                        displayIdx > 0 ? filteredRowEntries[displayIdx - 1].row : null;
                      const currTrim = row.trim_desc.trim().toLowerCase();
                      const prevTrim = prevRow ? prevRow.trim_desc.trim().toLowerCase() : '';
                      const isTrimChange =
                        !isImageOnlyView &&
                        displayIdx > 0 &&
                        currTrim !== '' &&
                        currTrim !== prevTrim;

                      const trimDividerClass =
                        isTrimChange && !isRowPinned ? 'border-t-2 border-t-amber-400' : '';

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
                            className={`h-[38px] transition-colors ${rowBaseBg}`}
                          >
                            <td
                              style={{
                                left: 0,
                                ...(isRowPinned ? { top: pinnedRowTop } : {}),
                              }}
                              className={`sticky ${
                                isRowPinned ? 'z-40' : 'z-30'
                              } ${trimDividerClass} ${rowBottomBorder} h-[38px] border-r border-slate-300 p-2 text-center ${stickyBaseBg} ${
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
                                isRowPinned ? 'z-40' : 'z-30'
                              } ${trimDividerClass} ${rowBottomBorder} h-[38px] border-r border-slate-300 px-1.5 py-2 text-center font-mono text-xs font-bold ${stickyBaseBg}`}
                            >
                              <div className="flex items-center justify-center gap-1">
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
                                actualIdx,
                                col,
                                pIdx,
                                true,
                                isRowPinned,
                                pinnedRowTop,
                                stickyBaseBg,
                                trimDividerClass,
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
                                className="border-b border-amber-300 px-3 py-2 text-[11px] font-bold text-amber-900"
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

            {/* RIGHT PANE: ALL Unpinned Columns (with independent horizontal scrollbar) */}
            {unpinnedVisibleCols.length > 0 && (
              <div
                ref={rightPaneScrollRef}
                onScroll={handleRightPaneScroll}
                onWheel={(e) => handlePaneWheelPan(e, rightPaneScrollRef)}
                className="min-w-0 flex-1 overflow-x-auto"
              >
                <table
                  ref={rightTableRef}
                  className="w-max min-w-full border-separate border-spacing-0 bg-white text-sm select-none"
                >
                  <thead className="sticky top-0 z-40 bg-slate-900 text-xs font-bold uppercase tracking-wider text-slate-100">
                    <tr className="h-[42px]">
                      {unpinnedVisibleCols.map((col) => {
                        const w = colWidths[col.key] ?? col.pxWidth;
                        return (
                          <th
                            key={col.key}
                            data-col-key={col.key}
                            style={{ minWidth: w, width: w }}
                            className="sticky top-0 z-40 h-[42px] border-b-2 border-r border-slate-700 bg-slate-900 px-3 py-2.5 text-left whitespace-nowrap"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span>{col.label}</span>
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
                      <tr className="h-[104px]">
                        <td
                          colSpan={unpinnedVisibleCols.length}
                          className="border-b border-slate-300 px-6 py-12 text-center text-xs text-slate-500"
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
                      filteredRowEntries.map(({ row, actualIdx }, displayIdx) => {
                        const isRowChecked = selectedIds.has(row.id);
                        const isRowPinned = pinnedRowTopOffsets[row.id] !== undefined;
                        const pinnedRowTop = pinnedRowTopOffsets[row.id];
                        const isLastPinnedRow = isRowPinned && row.id === lastPinnedRowId;
                        const isEven = displayIdx % 2 === 1;

                        const prevRow =
                          displayIdx > 0 ? filteredRowEntries[displayIdx - 1].row : null;
                        const currTrim = row.trim_desc.trim().toLowerCase();
                        const prevTrim = prevRow ? prevRow.trim_desc.trim().toLowerCase() : '';
                        const isTrimChange =
                          !isImageOnlyView &&
                          displayIdx > 0 &&
                          currTrim !== '' &&
                          currTrim !== prevTrim;

                        const trimDividerClass =
                          isTrimChange && !isRowPinned ? 'border-t-2 border-t-amber-400' : '';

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

                        return (
                          <React.Fragment key={row.id}>
                            <tr className={`h-[38px] transition-colors ${rowBaseBg}`}>
                              {unpinnedVisibleCols.map((col, uIdx) =>
                                renderDataCell(
                                  row,
                                  actualIdx,
                                  col,
                                  pinnedVisibleCols.length + uIdx,
                                  false,
                                  isRowPinned,
                                  pinnedRowTop,
                                  stickyBaseBg,
                                  trimDividerClass,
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
                                  className="border-b border-amber-300 px-4 py-2 text-xs"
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
              <span
                title="All pinned columns stay at 100% full width in the left pane with horizontal scrolling"
                className="inline-flex items-center gap-1 rounded-md border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 font-semibold text-cyan-200"
              >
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
                Shift + Scroll
              </kbd>
              Pan Pane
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