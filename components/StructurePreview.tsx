'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Car,
  Check,
  CheckCheck,
  CheckCircle2,
  Circle,
  ClipboardCheck,
  Copy,
  ExternalLink,
  FolderTree,
  ImageDown,
  Layers,
  Palette,
  RotateCcw,
  Star,
  Table2,
} from 'lucide-react';
import { ActionType, ColpRow } from '@/types/colp';
import {
  getFileNameFromCdn,
  getFolderFromCdn,
  rewriteT1Url,
} from '@/lib/colp-engine';

type NullableString = string | null;

interface StructurePreviewProps {
  rows: ColpRow[];
  enableImageExtraction?: boolean;
  onJumpToTab: (tab: 'entry' | 'images' | 'sql') => void;
}

interface DriveOptionItem {
  key: string;
  drive_type: string;
  cab_style: string;
  cab_style_name: string;
  seating_capacity: string;
  seating_name: string;
  doors: string;
  base_price: string;
  actions: ActionType[];
}

interface ColorOptionItem {
  key: string;
  color_code: string;
  color_description: string;
  color_type: string;
  is_default: string;
  drive_type: string;
  cab_style: string;
  actions: ActionType[];
}

interface TrimGroup {
  trimKey: string;
  trimName: string;
  rowCount: number;
  actions: ActionType[];
  driveOptions: DriveOptionItem[];
  colorOptions: ColorOptionItem[];
}

interface ModelGroup {
  modelKey: string;
  make: string;
  model: string;
  year: string;
  totalRows: number;
  trims: TrimGroup[];
}

interface ExpectedImageItem {
  verifyKey: string;
  rowId: string;
  folder: string;
  fileName: string;
  fullExpectedPath: string;
  colorCode: string;
  contextLabel: string;
  rewrittenUrl: string;
  rawUrl: string;
  sourceType: 'SQL_GRID' | 'IMAGE_ONLY';
}

interface ImageFolderGroup {
  folderKey: string;
  folderDisplay: string;
  items: ExpectedImageItem[];
}

type VerifyFilterMode = 'ALL' | 'PENDING' | 'COMPLETED';

const VERIFY_STORAGE_KEY = 'colp_structure_verified_keys_v1';

const COLOR_TYPE_LABELS: Record<string, string> = {
  M: 'Metallic (M)',
  D: 'Clear Coat / Solid (D)',
  L: 'Pearl / Tri-Coat (L)',
};

const ACTION_BADGE_STYLES: Record<ActionType, string> = {
  INSERT: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  UPDATE: 'border-amber-300 bg-amber-50 text-amber-800',
  DELETE: 'border-rose-300 bg-rose-50 text-rose-800',
};

function formatCurrency(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  return `$${Number(digits).toLocaleString('en-US')}`;
}

function isDedicatedImageRow(row: ColpRow): boolean {
  if (row.imageOnly) return true;
  const hasCdn = (row.customCdnPath?.trim() ?? '') !== '';
  const hasUrl = row.t1ImageUrl.trim() !== '';
  return !row.action && !row.table && (hasCdn || hasUrl);
}

export function StructurePreview({ rows, onJumpToTab }: StructurePreviewProps) {
  const [verifiedKeys, setVerifiedKeys] = useState<Set<string>>(new Set());
  const [storageReady, setStorageReady] = useState(false);
  const [verifyFilter, setVerifyFilter] = useState<VerifyFilterMode>('ALL');
  const [copiedPath, setCopiedPath] = useState<NullableString>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(VERIFY_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setVerifiedKeys(new Set(parsed.filter((k): k is string => typeof k === 'string')));
        }
      }
    } catch {
      // Ignore storage errors
    } finally {
      setStorageReady(true);
    }
  }, []);

  useEffect(() => {
    if (!storageReady) return;
    try {
      localStorage.setItem(VERIFY_STORAGE_KEY, JSON.stringify(Array.from(verifiedKeys)));
    } catch {
      // Ignore storage errors
    }
  }, [verifiedKeys, storageReady]);

  const toggleVerifyKey = (key: string) => {
    setVerifiedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPath(text);
      setTimeout(() => setCopiedPath((c) => (c === text ? null : c)), 1600);
    } catch {
      // Ignore clipboard error
    }
  };

  // 1. Build Model -> Trim -> DriveType & Color Hierarchy from SQL/Vehicle rows
  const modelGroups = useMemo<ModelGroup[]>(() => {
    const modelMap = new Map<
      string,
      {
        modelKey: string;
        make: string;
        model: string;
        year: string;
        totalRows: number;
        trimMap: Map<
          string,
          {
            trimKey: string;
            trimName: string;
            rowCount: number;
            actions: Set<ActionType>;
            driveMap: Map<string, DriveOptionItem>;
            colorMap: Map<string, ColorOptionItem>;
          }
        >;
      }
    >();

    for (const r of rows) {
      if (isDedicatedImageRow(r)) continue;

      const make = r.make.trim().toUpperCase();
      const model = r.model.trim();
      const year = r.year.trim();
      const trimName = r.trim_desc.trim();

      const hasVehicleIdentity = Boolean(make || model || year || trimName || r.action || r.table);
      if (!hasVehicleIdentity) continue;

      const modelKey = `${make || 'UNSPECIFIED'}|${(model || 'Model Not Set').toLowerCase()}|${year}`;
      let mGroup = modelMap.get(modelKey);
      if (!mGroup) {
        mGroup = {
          modelKey,
          make: make || 'MAKE',
          model: model || 'Unspecified Model',
          year,
          totalRows: 0,
          trimMap: new Map(),
        };
        modelMap.set(modelKey, mGroup);
      }
      mGroup.totalRows++;

      const displayTrim = trimName || '(No Trim Specified)';
      const trimKey = `${modelKey}::${displayTrim.toLowerCase()}`;
      let tGroup = mGroup.trimMap.get(trimKey);
      if (!tGroup) {
        tGroup = {
          trimKey,
          trimName: displayTrim,
          rowCount: 0,
          actions: new Set(),
          driveMap: new Map(),
          colorMap: new Map(),
        };
        mGroup.trimMap.set(trimKey, tGroup);
      }
      tGroup.rowCount++;
      if (r.action) tGroup.actions.add(r.action);

      // Collect Drive Type & Spec options
      const driveType = r.drive_type.trim();
      const cabStyle = r.cab_style.trim();
      const cabStyleName = r.cab_style_name.trim();
      const seatingCap = r.seating_capacity.trim();
      const seatingName = r.seating_name.trim();
      const doors = r.doors.trim();
      const basePrice = r.base_price.trim();

      const hasDriveOrSpec = Boolean(
        driveType ||
          cabStyle ||
          cabStyleName ||
          seatingCap ||
          seatingName ||
          doors ||
          basePrice ||
          r.table === 'fca_ore_drivetype_lookup'
      );

      if (hasDriveOrSpec) {
        const dKey = [
          driveType.toUpperCase(),
          cabStyle.toUpperCase(),
          cabStyleName.toLowerCase(),
          seatingCap,
          doors,
          basePrice,
        ].join('|');

        const existingDrive = tGroup.driveMap.get(dKey);
        if (existingDrive) {
          if (r.action && !existingDrive.actions.includes(r.action)) {
            existingDrive.actions.push(r.action);
          }
        } else {
          tGroup.driveMap.set(dKey, {
            key: dKey,
            drive_type: driveType,
            cab_style: cabStyle,
            cab_style_name: cabStyleName,
            seating_capacity: seatingCap,
            seating_name: seatingName,
            doors,
            base_price: basePrice,
            actions: r.action ? [r.action] : [],
          });
        }
      }

      // Collect Color options for this trim
      const colorCode = r.color_code.trim().toUpperCase();
      const colorDesc = r.color_description.trim();
      const colorType = r.color_type.trim().toUpperCase();
      const isDefault = r.is_default.trim().toUpperCase();

      if (colorCode || colorDesc || r.table === 'fca_ore_color_lookup') {
        const cKey = `${colorCode}|${colorDesc.toLowerCase()}|${driveType.toUpperCase()}|${cabStyle.toUpperCase()}`;
        const existingColor = tGroup.colorMap.get(cKey);
        if (existingColor) {
          if (isDefault === 'Y') existingColor.is_default = 'Y';
          if (r.action && !existingColor.actions.includes(r.action)) {
            existingColor.actions.push(r.action);
          }
        } else {
          tGroup.colorMap.set(cKey, {
            key: cKey,
            color_code: colorCode || '—',
            color_description: colorDesc,
            color_type: colorType,
            is_default: isDefault,
            drive_type: driveType,
            cab_style: cabStyle,
            actions: r.action ? [r.action] : [],
          });
        }
      }
    }

    return Array.from(modelMap.values()).map((m) => ({
      modelKey: m.modelKey,
      make: m.make,
      model: m.model,
      year: m.year,
      totalRows: m.totalRows,
      trims: Array.from(m.trimMap.values()).map((t) => ({
        trimKey: t.trimKey,
        trimName: t.trimName,
        rowCount: t.rowCount,
        actions: Array.from(t.actions),
        driveOptions: Array.from(t.driveMap.values()),
        colorOptions: Array.from(t.colorMap.values()),
      })),
    }));
  }, [rows]);

  // 2. Build Expected Image Paths & Post-Download Verification List from BOTH Normal SQL Grid & Image-Only rows
  const { expectedImages, folderGroups, sqlGridImageCount, imageOnlyGridCount } = useMemo(() => {
    const items: ExpectedImageItem[] = [];
    const seenPaths = new Set<string>();
    let sqlCount = 0;
    let imgOnlyCount = 0;

    for (const r of rows) {
      const cdn = r.customCdnPath?.trim() ?? '';
      const rawUrl = r.t1ImageUrl.trim();
      if (!cdn) continue;

      const folder = getFolderFromCdn(cdn);
      const fileName = getFileNameFromCdn(cdn, r.color_code);
      const fullExpectedPath = folder
        ? `color_trim/${folder}/${fileName}`
        : `color_trim/${fileName}`;

      if (seenPaths.has(fullExpectedPath)) continue;
      seenPaths.add(fullExpectedPath);

      const dedicatedImg = isDedicatedImageRow(r);
      if (dedicatedImg) {
        imgOnlyCount++;
      } else {
        sqlCount++;
      }

      const contextParts = [r.year.trim(), r.make.trim(), r.model.trim(), r.trim_desc.trim()].filter(
        Boolean
      );

      items.push({
        verifyKey: `img::${fullExpectedPath}`,
        rowId: r.id,
        folder,
        fileName,
        fullExpectedPath,
        colorCode: r.color_code.trim().toUpperCase(),
        contextLabel: contextParts.join(' · '),
        rewrittenUrl: rawUrl ? rewriteT1Url(rawUrl) : '',
        rawUrl,
        sourceType: dedicatedImg ? 'IMAGE_ONLY' : 'SQL_GRID',
      });
    }

    const fMap = new Map<string, ImageFolderGroup>();
    for (const item of items) {
      const fKey = item.folder || '__root__';
      const existing = fMap.get(fKey);
      if (existing) {
        existing.items.push(item);
      } else {
        fMap.set(fKey, {
          folderKey: fKey,
          folderDisplay: item.folder ? `color_trim/${item.folder}/` : 'color_trim/',
          items: [item],
        });
      }
    }

    return {
      expectedImages: items,
      folderGroups: Array.from(fMap.values()),
      sqlGridImageCount: sqlCount,
      imageOnlyGridCount: imgOnlyCount,
    };
  }, [rows]);

  // Completion calculations
  const allTrims = useMemo(() => modelGroups.flatMap((m) => m.trims), [modelGroups]);
  const completedTrimCount = useMemo(
    () => allTrims.filter((t) => verifiedKeys.has(`trim::${t.trimKey}`)).length,
    [allTrims, verifiedKeys]
  );

  const completedImageCount = useMemo(
    () => expectedImages.filter((img) => verifiedKeys.has(img.verifyKey)).length,
    [expectedImages, verifiedKeys]
  );

  const totalChecklistItems = allTrims.length + expectedImages.length;
  const totalCompletedItems = completedTrimCount + completedImageCount;
  const overallPercent =
    totalChecklistItems > 0 ? Math.round((totalCompletedItems / totalChecklistItems) * 100) : 0;

  const imagePercent =
    expectedImages.length > 0
      ? Math.round((completedImageCount / expectedImages.length) * 100)
      : 0;

  const handleMarkAllImages = (completed: boolean) => {
    setVerifiedKeys((prev) => {
      const next = new Set(prev);
      for (const img of expectedImages) {
        if (completed) {
          next.add(img.verifyKey);
        } else {
          next.delete(img.verifyKey);
        }
      }
      return next;
    });
  };

  const handleMarkFolderImages = (group: ImageFolderGroup, completed: boolean) => {
    setVerifiedKeys((prev) => {
      const next = new Set(prev);
      for (const item of group.items) {
        if (completed) {
          next.add(item.verifyKey);
        } else {
          next.delete(item.verifyKey);
        }
      }
      return next;
    });
  };

  const handleResetAllTickmarks = () => {
    setVerifiedKeys(new Set());
  };

  const filteredFolderGroups = useMemo(() => {
    if (verifyFilter === 'ALL') return folderGroups;
    return folderGroups
      .map((g) => ({
        ...g,
        items: g.items.filter((item) => {
          const done = verifiedKeys.has(item.verifyKey);
          return verifyFilter === 'COMPLETED' ? done : !done;
        }),
      }))
      .filter((g) => g.items.length > 0);
  }, [folderGroups, verifyFilter, verifiedKeys]);

  const isEmpty = modelGroups.length === 0 && expectedImages.length === 0;

  if (isEmpty) {
    return (
      <section className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-12 text-center shadow-md shadow-slate-200/60">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200">
          <ClipboardCheck className="h-6 w-6" />
        </div>
        <h2 className="text-base font-bold text-slate-900">
          No Unit Testing Items Generated Yet
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-xs text-slate-600">
          Enter vehicle rows or image paths in the <strong>Data Grid</strong>—this page
          automatically organizes your Models, Trims, Drive Types, Colors, and Expected Image
          Folder Paths with completion tickmarks for quick unit testing.
        </p>
        <button
          type="button"
          onClick={() => onJumpToTab('entry')}
          className="mt-5 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-600 px-5 py-2.5 text-xs font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:from-indigo-700 hover:to-blue-700"
        >
          <Table2 className="h-4 w-4" />
          Go to Data Grid
        </button>
      </section>
    );
  }

  return (
    <section className="space-y-5">
      {/* Top Unit Testing Readiness & Verification Progress Card */}
      <div className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-lg shadow-slate-200/70">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/30">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-extrabold tracking-tight">
                  Unit Testing — Structure &amp; Image Verification Checklist
                </h2>
                <span className="rounded-full border border-emerald-400/40 bg-emerald-500/20 px-2.5 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                  {overallPercent}% Complete
                </span>
              </div>
              <p className="text-xs text-slate-300">
                Auto-generated from both your SQL Data Grid and Image-Only entries. Tick off Trims
                &amp; Expected Image files as you verify them.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {totalCompletedItems > 0 && (
              <button
                type="button"
                onClick={handleResetAllTickmarks}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-600 bg-slate-800/80 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700 hover:text-white"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Tickmarks
              </button>
            )}
            <button
              type="button"
              onClick={() => onJumpToTab('images')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition hover:from-cyan-600 hover:to-blue-700"
            >
              <ImageDown className="h-3.5 w-3.5" />
              Vehicle Images ({expectedImages.length})
            </button>
          </div>
        </div>

        {/* Summary KPI Strip + Progress Bar */}
        <div className="space-y-3 bg-slate-50/80 px-5 py-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Models Detected
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-xl font-extrabold text-slate-900">
                  {modelGroups.length}
                </span>
                <span className="font-mono text-[11px] font-semibold text-indigo-600">
                  {allTrims.length} trim{allTrims.length === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Trims Verified
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-xl font-extrabold text-indigo-700">
                  {completedTrimCount} / {allTrims.length}
                </span>
                <span className="text-[11px] font-semibold text-slate-500">Click trim to tick</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Image Entries Completed
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-xl font-extrabold text-emerald-700">
                  {completedImageCount} / {expectedImages.length}
                </span>
                <span className="font-mono text-[11px] font-bold text-emerald-600">
                  {imagePercent}%
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-2xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Target Image Folders
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-xl font-extrabold text-cyan-700">
                  {folderGroups.length}
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-500">
                  {sqlGridImageCount} SQL · {imageOnlyGridCount} Img-Only
                </span>
              </div>
            </div>
          </div>

          {/* Visual Completion Bar */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-slate-700">
                Overall Unit Testing Progress:{' '}
                <strong className="text-slate-950">
                  {totalCompletedItems} of {totalChecklistItems} items completed
                </strong>
              </span>
              <span className="font-mono text-xs font-bold text-indigo-700">
                {overallPercent}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                style={{ width: `${overallPercent}%` }}
                className="h-full rounded-full bg-gradient-to-r from-indigo-600 via-cyan-500 to-emerald-500 transition-all duration-300"
              />
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 1: Model -> Trim -> Drive Types & Colors Tree */}
      {modelGroups.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between px-1">
            <h3 className="flex items-center gap-2 text-sm font-extrabold uppercase tracking-wider text-slate-800">
              <Car className="h-4 w-4 text-indigo-600" />
              <span>1. Vehicle Model, Trims &amp; Available Configurations</span>
            </h3>
            <span className="text-xs font-medium text-slate-500">
              Click any Trim card tickmark to mark it verified
            </span>
          </div>

          {modelGroups.map((mGroup) => (
            <div
              key={mGroup.modelKey}
              className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-md shadow-slate-200/60"
            >
              {/* Model Banner Header */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-200 bg-gradient-to-r from-indigo-50 via-white to-cyan-50/60 px-5 py-3.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-extrabold tracking-wider text-cyan-300">
                    {mGroup.make}
                  </span>
                  <h4 className="text-base font-extrabold text-slate-950">{mGroup.model}</h4>
                  {mGroup.year && (
                    <span className="rounded-lg border border-indigo-200 bg-indigo-100/80 px-2.5 py-0.5 font-mono text-xs font-bold text-indigo-900">
                      {mGroup.year}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                  <span className="rounded-full border border-slate-300 bg-white px-3 py-1">
                    {mGroup.trims.length} Trim{mGroup.trims.length === 1 ? '' : 's'}
                  </span>
                  <span className="rounded-full border border-slate-300 bg-white px-3 py-1">
                    {mGroup.totalRows} Grid Row{mGroup.totalRows === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              {/* Trims Tree List */}
              <div className="divide-y-2 divide-amber-300/80">
                {mGroup.trims.map((trim, tIdx) => {
                  const trimVerifyKey = `trim::${trim.trimKey}`;
                  const isTrimDone = verifiedKeys.has(trimVerifyKey);
                  const hasMultipleDrives = trim.driveOptions.length > 1;

                  return (
                    <div
                      key={trim.trimKey}
                      className={`p-5 transition-colors ${
                        isTrimDone ? 'bg-emerald-50/40' : 'bg-white'
                      }`}
                    >
                      {/* Trim Header Row with Interactive Completion Tickmark */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => toggleVerifyKey(trimVerifyKey)}
                            title={
                              isTrimDone
                                ? 'Marked complete — click to uncheck'
                                : 'Click to mark this trim verified'
                            }
                            className={`inline-flex items-center gap-2 rounded-xl border-2 px-3 py-1.5 text-xs font-extrabold transition ${
                              isTrimDone
                                ? 'border-emerald-500 bg-emerald-600 text-white shadow-xs'
                                : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-indigo-400 hover:bg-indigo-50 hover:text-indigo-800'
                            }`}
                          >
                            {isTrimDone ? (
                              <CheckCircle2 className="h-4 w-4" />
                            ) : (
                              <Circle className="h-4 w-4 text-slate-400" />
                            )}
                            <span>{isTrimDone ? 'Completed' : 'Mark Complete'}</span>
                          </button>

                          <span className="font-mono text-xs font-bold text-slate-400">
                            TRIM #{tIdx + 1}
                          </span>
                          <h5
                            className={`text-sm font-extrabold ${
                              isTrimDone ? 'text-emerald-950' : 'text-slate-900'
                            }`}
                          >
                            {trim.trimName}
                          </h5>

                          {trim.actions.map((act) => (
                            <span
                              key={act}
                              className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${ACTION_BADGE_STYLES[act]}`}
                            >
                              {act}
                            </span>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-600">
                          {trim.driveOptions.length > 0 && (
                            <span className="rounded-lg bg-violet-50 px-2.5 py-1 text-violet-900 ring-1 ring-violet-200">
                              {trim.driveOptions.length} Drive / Spec Config
                              {trim.driveOptions.length === 1 ? '' : 's'}
                            </span>
                          )}
                          {trim.colorOptions.length > 0 && (
                            <span className="rounded-lg bg-cyan-50 px-2.5 py-1 text-cyan-900 ring-1 ring-cyan-200">
                              {trim.colorOptions.length} Color
                              {trim.colorOptions.length === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Nested Options Grid: Drive Types / Specs + Colors */}
                      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
                        {/* Left Column (5 cols): Drive Type & Spec Options */}
                        <div className="space-y-2 lg:col-span-5">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                              <Layers className="h-3.5 w-3.5 text-violet-600" />
                              <span>Drive Type &amp; Specs</span>
                            </span>
                            {hasMultipleDrives && (
                              <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-800">
                                Multiple Options ({trim.driveOptions.length})
                              </span>
                            )}
                          </div>

                          {trim.driveOptions.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3.5 py-3 text-xs text-slate-400">
                              No DriveType / Spec rows entered for this trim
                            </div>
                          ) : (
                            <div className="space-y-2">
                              {trim.driveOptions.map((opt, optIdx) => (
                                <div
                                  key={opt.key}
                                  className="rounded-xl border border-violet-200 bg-violet-50/45 p-3"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {hasMultipleDrives && (
                                        <span className="rounded bg-violet-700 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                          #{optIdx + 1}
                                        </span>
                                      )}
                                      <span className="font-mono text-xs font-extrabold text-violet-950">
                                        {opt.drive_type || 'Standard Drive'}
                                      </span>
                                      {opt.cab_style && (
                                        <span className="rounded-md border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                                          {opt.cab_style}
                                        </span>
                                      )}
                                    </div>

                                    {opt.base_price && (
                                      <span className="rounded-lg bg-emerald-100 px-2 py-0.5 font-mono text-xs font-extrabold text-emerald-900">
                                        {formatCurrency(opt.base_price)}
                                      </span>
                                    )}
                                  </div>

                                  {(opt.cab_style_name ||
                                    opt.seating_capacity ||
                                    opt.seating_name ||
                                    opt.doors) && (
                                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-700">
                                      {opt.cab_style_name && (
                                        <span className="rounded bg-white px-2 py-0.5 ring-1 ring-slate-200">
                                          Cab: <strong>{opt.cab_style_name}</strong>
                                        </span>
                                      )}
                                      {(opt.seating_capacity || opt.seating_name) && (
                                        <span className="rounded bg-white px-2 py-0.5 ring-1 ring-slate-200">
                                          Seating:{' '}
                                          <strong>
                                            {[opt.seating_capacity, opt.seating_name]
                                              .filter(Boolean)
                                              .join(' · ')}
                                          </strong>
                                        </span>
                                      )}
                                      {opt.doors && (
                                        <span className="rounded bg-white px-2 py-0.5 ring-1 ring-slate-200">
                                          Doors: <strong>{opt.doors}</strong>
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Right Column (7 cols): Exterior Colors */}
                        <div className="space-y-2 lg:col-span-7">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                              <Palette className="h-3.5 w-3.5 text-cyan-600" />
                              <span>Exterior Colors ({trim.colorOptions.length})</span>
                            </span>
                          </div>

                          {trim.colorOptions.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3.5 py-3 text-xs text-slate-400">
                              No color lookup rows entered for this trim
                            </div>
                          ) : (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {trim.colorOptions.map((col) => (
                                <div
                                  key={col.key}
                                  className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2"
                                >
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] font-bold text-white">
                                        {col.color_code}
                                      </span>
                                      {col.is_default === 'Y' && (
                                        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                          <Star className="h-2.5 w-2.5 fill-current" />
                                          Default
                                        </span>
                                      )}
                                      {col.drive_type && (
                                        <span className="rounded bg-violet-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-800">
                                          {col.drive_type}
                                        </span>
                                      )}
                                    </div>
                                    <p
                                      className="mt-1 truncate text-xs font-medium text-slate-800"
                                      title={col.color_description}
                                    >
                                      {col.color_description || 'No description'}
                                    </p>
                                  </div>

                                  {col.color_type && (
                                    <span
                                      title={COLOR_TYPE_LABELS[col.color_type] || col.color_type}
                                      className="shrink-0 rounded-md border border-cyan-300 bg-cyan-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-900"
                                    >
                                      {col.color_type}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* SECTION 2: Expected Image Folder Structure & Post-Download Verification Checklist */}
      {expectedImages.length > 0 && (
        <div className="overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-lg shadow-slate-200/70">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-200 bg-slate-50 px-5 py-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <FolderTree className="h-4 w-4 text-cyan-600" />
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-slate-900">
                  2. Expected Image Paths &amp; Post-Download Verification
                </h3>
                <span className="rounded-full border border-emerald-300 bg-emerald-100 px-2.5 py-0.5 font-mono text-xs font-extrabold text-emerald-900">
                  {completedImageCount} of {expectedImages.length} Completed
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600">
                Includes all image paths from <strong>SQL Data Grid ({sqlGridImageCount})</strong>{' '}
                and <strong>Image Only ({imageOnlyGridCount})</strong> inside{' '}
                <code className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800">
                  color_trim/
                </code>
                .
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Filter Pills: All / Pending / Completed */}
              <div className="flex items-center gap-1 rounded-xl border border-slate-300 bg-white p-1 text-xs">
                {(
                  [
                    { id: 'ALL', label: `All (${expectedImages.length})` },
                    {
                      id: 'PENDING',
                      label: `Pending (${expectedImages.length - completedImageCount})`,
                    },
                    { id: 'COMPLETED', label: `Completed (${completedImageCount})` },
                  ] as { id: VerifyFilterMode; label: string }[]
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setVerifyFilter(f.id)}
                    className={`rounded-lg px-2.5 py-1 font-bold transition ${
                      verifyFilter === f.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  handleMarkAllImages(completedImageCount < expectedImages.length)
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                <span>
                  {completedImageCount < expectedImages.length
                    ? 'Mark All Completed'
                    : 'Unmark All Images'}
                </span>
              </button>
            </div>
          </div>

          {/* Folder-Grouped Expected Image Checklist */}
          <div className="divide-y divide-slate-200">
            {filteredFolderGroups.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No image entries in this filter view.
              </div>
            ) : (
              filteredFolderGroups.map((group) => {
                const folderDoneCount = group.items.filter((it) =>
                  verifiedKeys.has(it.verifyKey)
                ).length;
                const allFolderDone = folderDoneCount === group.items.length;

                return (
                  <div key={group.folderKey} className="space-y-3 p-5">
                    {/* Folder Subheader */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-100/80 px-3.5 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <FolderTree className="h-4 w-4 shrink-0 text-indigo-600" />
                        <span className="truncate font-mono text-xs font-bold text-slate-900">
                          {group.folderDisplay}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyText(group.folderDisplay)}
                          title="Copy folder path"
                          className="shrink-0 rounded p-1 text-slate-500 hover:bg-white hover:text-indigo-700"
                        >
                          {copiedPath === group.folderDisplay ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-bold ${
                            allFolderDone
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-white text-slate-700 ring-1 ring-slate-300'
                          }`}
                        >
                          {folderDoneCount}/{group.items.length} done
                        </span>
                        <button
                          type="button"
                          onClick={() => handleMarkFolderImages(group, !allFolderDone)}
                          className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 transition hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800"
                        >
                          {allFolderDone ? 'Uncheck Folder' : 'Complete Folder'}
                        </button>
                      </div>
                    </div>

                    {/* Expected Image Cards Grid */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                      {group.items.map((item) => {
                        const isDone = verifiedKeys.has(item.verifyKey);

                        return (
                          <div
                            key={item.verifyKey}
                            onClick={() => toggleVerifyKey(item.verifyKey)}
                            role="checkbox"
                            aria-checked={isDone}
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                toggleVerifyKey(item.verifyKey);
                              }
                            }}
                            className={`group cursor-pointer rounded-xl border-2 p-3 transition-all ${
                              isDone
                                ? 'border-emerald-400 bg-emerald-50/70 shadow-2xs'
                                : 'border-slate-200 bg-white hover:border-indigo-400 hover:shadow-sm'
                            }`}
                          >
                            {/* Top Row: Tickmark + File Name + External T1 Link */}
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                                    isDone
                                      ? 'border-emerald-600 bg-emerald-600 text-white'
                                      : 'border-slate-300 bg-slate-50 text-transparent group-hover:border-indigo-500'
                                  }`}
                                >
                                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                                </span>
                                <span
                                  className={`truncate font-mono text-xs font-extrabold ${
                                    isDone ? 'text-emerald-950' : 'text-slate-900'
                                  }`}
                                  title={item.fileName}
                                >
                                  {item.fileName}
                                </span>
                              </div>

                              <div
                                className="flex shrink-0 items-center gap-1"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => handleCopyText(item.fullExpectedPath)}
                                  title={`Copy full path: ${item.fullExpectedPath}`}
                                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-700"
                                >
                                  {copiedPath === item.fullExpectedPath ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                {item.rewrittenUrl && (
                                  <a
                                    href={item.rewrittenUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Open T1 image in new tab"
                                    className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-700"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </a>
                                )}
                              </div>
                            </div>

                            {/* Source & Vehicle Context */}
                            <div className="mt-2 flex items-center gap-1.5 text-[11px]">
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.2 font-mono text-[9px] font-bold ${
                                  item.sourceType === 'SQL_GRID'
                                    ? 'bg-indigo-100 text-indigo-800'
                                    : 'bg-cyan-100 text-cyan-800'
                                }`}
                              >
                                {item.sourceType === 'SQL_GRID' ? 'SQL Row' : 'Image Only'}
                              </span>
                              <span className="truncate text-slate-500">
                                {item.contextLabel || 'Image Asset'}
                              </span>
                            </div>

                            {/* Verification Status Footer */}
                            <div className="mt-2 flex items-center justify-between text-[10px]">
                              {!item.rewrittenUrl ? (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-800">
                                  CDN Path Only
                                </span>
                              ) : (
                                <span className="font-mono text-slate-400">T1 URL Ready</span>
                              )}

                              <span
                                className={`rounded-full px-2 py-0.5 font-bold ${
                                  isDone
                                    ? 'bg-emerald-200/80 text-emerald-950'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {isDone ? 'Verified ✓' : 'Click to verify'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
}