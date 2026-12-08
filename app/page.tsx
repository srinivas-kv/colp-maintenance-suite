'use client';

import React, { useState } from 'react';
import JSZip from 'jszip';
import {
  ActionType,
  ColpRow,
  TABLE_COLUMNS,
  TableName,
  buildAutoCdnPath,
  generateSqlForRow,
  getFolderFromCdn,
} from '@/lib/colp-engine';

const MAKES = ['RAM', 'JEEP', 'CHRYSLER', 'DODGE', 'FIAT', 'ALFA ROMEO'];

// Exact column order matching your Google Sheet so full-row Ctrl+V maps 1:1
const GRID_COLS: { key: keyof ColpRow; label: string; width: string }[] = [
  { key: 'action', label: 'Action', width: 'min-w-[115px]' },
  { key: 'table', label: 'Table', width: 'min-w-[230px]' },
  { key: 'make', label: 'Make', width: 'min-w-[140px]' },
  { key: 'model', label: 'Model', width: 'min-w-[160px]' },
  { key: 'year', label: 'Year', width: 'min-w-[85px]' },
  { key: 'trim_desc', label: 'Trim', width: 'min-w-[180px]' },
  { key: 'drive_type', label: 'Drive Type', width: 'min-w-[115px]' },
  { key: 'cab_style', label: 'Cab Style', width: 'min-w-[190px]' },
  { key: 'cab_style_name', label: 'Cab Style Name', width: 'min-w-[160px]' },
  { key: 'seating_capacity', label: 'Seating Capacity', width: 'min-w-[115px]' },
  { key: 'seating_name', label: 'Seating Name', width: 'min-w-[140px]' },
  { key: 'doors', label: 'Doors', width: 'min-w-[85px]' },
  { key: 'base_price', label: 'Base Price', width: 'min-w-[120px]' },
  { key: 'color_code', label: 'Color Code', width: 'min-w-[115px]' },
  { key: 'color_description', label: 'Color Description', width: 'min-w-[230px]' },
  { key: 'color_type', label: 'Color Type', width: 'min-w-[105px]' },
  { key: 'is_default', label: 'Is Default', width: 'min-w-[105px]' },
  { key: 'limit', label: 'Limit', width: 'min-w-[80px]' },
  { key: 't1ImageUrl', label: 'T1ImageUrl', width: 'min-w-[300px]' },
];

let rowIdCounter = 1;
const getNextRowId = () => `row-${rowIdCounter++}`;

const createEmptyRow = (template?: Partial<ColpRow>): ColpRow => ({
  id: getNextRowId(),
  action: template?.action || 'INSERT',
  table: template?.table || 'fca_ore_color_lookup',
  make: template?.make || 'RAM',
  model: template?.model || '',
  year: template?.year || '2027',
  trim_desc: template?.trim_desc || '',
  drive_type: template?.drive_type || '',
  cab_style: template?.cab_style || '',
  cab_style_name: template?.cab_style_name || '',
  seating_capacity: template?.seating_capacity || '',
  seating_name: template?.seating_name || '',
  doors: template?.doors || '',
  base_price: template?.base_price || '',
  color_code: template?.color_code || '',
  color_description: template?.color_description || '',
  color_type: template?.color_type || 'M',
  is_default: template?.is_default || 'N',
  limit: template?.limit || '',
  updateSet: template?.updateSet ? { ...template.updateSet } : {},
  t1ImageUrl: template?.t1ImageUrl || '',
});

export default function ColpWorkspace() {
  const [tab, setTab] = useState<'entry' | 'sql' | 'images'>('entry');
  const [rows, setRows] = useState<ColpRow[]>(() => [createEmptyRow()]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [tableFilter, setTableFilter] = useState<'ALL' | TableName>('ALL');

  // Bulk edit bar state
  const [bulkCol, setBulkCol] = useState<string>('color_code');
  const [bulkVal, setBulkVal] = useState<string>('');
  const [bulkMode, setBulkMode] = useState<'CELL' | 'UPDATE_SET'>('CELL');

  // Color multiplier modal state
  const [showColorModal, setShowColorModal] = useState(false);
  const [colorPasteText, setColorPasteText] = useState('');

  // Image extractor state
  const [imgStatus, setImgStatus] = useState<Record<string, string>>({});
  const [isZipping, setIsZipping] = useState(false);

  // Hide irrelevant columns when viewing a single table
  const visibleCols = GRID_COLS.filter((c) => {
    if (tableFilter === 'fca_ore_color_lookup') {
      return !['cab_style_name', 'seating_capacity', 'seating_name', 'doors', 'base_price'].includes(c.key);
    }
    if (tableFilter === 'fca_ore_drivetype_lookup') {
      return !['color_code', 'color_description', 'color_type', 'is_default', 't1ImageUrl'].includes(c.key);
    }
    return true;
  });

  const updateRow = (id: string, patch: Partial<ColpRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const updateSetField = (id: string, col: string, val: string) => {
    setRows((prev) =>
      prev.map((r) =>
        r.id === id ? { ...r, updateSet: { ...r.updateSet, [col]: val } } : r
      )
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

  // Spreadsheet Ctrl+V handler (paste anywhere, auto-expands unlimited rows)
  const handleCellPaste = (
    e: React.ClipboardEvent,
    startRowIdx: number,
    startColIdx: number
  ) => {
    const raw = e.clipboardData.getData('text/plain');
    if (!raw.includes('\t') && !raw.includes('\n')) return; // normal single-cell paste

    e.preventDefault();
    const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();

    setRows((prev) => {
      const next = [...prev];
      const baseRow = next[startRowIdx] || createEmptyRow();

      lines.forEach((line, rOffset) => {
        const targetIdx = startRowIdx + rOffset;
        if (targetIdx >= next.length) {
          next.push(
            createEmptyRow({
              action: baseRow.action,
              table: baseRow.table,
              make: baseRow.make,
              year: baseRow.year,
            })
          );
        }

        const cells = line.split('\t');
        const updated = { ...next[targetIdx] };

        cells.forEach((cellVal, cOffset) => {
          const colDef = visibleCols[startColIdx + cOffset];
          if (!colDef) return;
          const clean = cellVal.trim();
          const key = colDef.key;

          if (key === 'action') {
            const upper = clean.toUpperCase();
            if (upper === 'INSERT' || upper === 'UPDATE' || upper === 'DELETE') {
              updated.action = upper as ActionType;
            }
          } else if (key === 'table') {
            if (clean === 'fca_ore_color_lookup' || clean === 'fca_ore_drivetype_lookup') {
              updated.table = clean;
            }
          } else if (key !== 'updateSet' && key !== 'id') {
            (updated as Record<string, unknown>)[key] = clean;
          }
        });

        next[targetIdx] = updated;
      });

      return next;
    });
  };

  // Selection helpers
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === rows.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(rows.map((r) => r.id)));
    }
  };

  // Bulk apply value to selected (or all) rows
  const handleBulkApply = () => {
    const targetAll = selectedIds.size === 0;
    setRows((prev) =>
      prev.map((r) => {
        if (!targetAll && !selectedIds.has(r.id)) return r;
        if (bulkMode === 'UPDATE_SET') {
          return {
            ...r,
            action: 'UPDATE',
            updateSet: { ...r.updateSet, [bulkCol]: bulkVal },
          };
        }
        return { ...r, [bulkCol]: bulkVal };
      })
    );
  };

  // Duplicate selected rows
  const handleDuplicateSelected = () => {
    const targets = selectedIds.size > 0 ? rows.filter((r) => selectedIds.has(r.id)) : rows;
    const clones = targets.map((r) => ({
      ...r,
      id: getNextRowId(),
      updateSet: { ...r.updateSet },
    }));
    setRows((prev) => [...prev, ...clones]);
  };

  // Multiply selected vehicle rows × pasted color list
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
      const [code = '', desc = '', type = 'M', isDef = 'N', imgUrl = ''] = parts.map((p) =>
        p.trim()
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
          updateSet: { ...base.updateSet },
        });
      }
    }

    setRows(expanded);
    setSelectedIds(new Set());
    setColorPasteText('');
    setShowColorModal(false);
  };

  // Group SQL: DELETE -> UPDATE -> INSERT
  const orderedSql = ['DELETE', 'UPDATE', 'INSERT']
    .flatMap((act) => rows.filter((r) => r.action === act).map(generateSqlForRow))
    .join('\n');

  const downloadFile = (content: BlobPart, filename: string, type = 'text/plain') => {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleDownloadImagesZip = async () => {
    setIsZipping(true);
    const zip = new JSZip();
    const failed: string[] = ['SerialNumber,Folder,ImageName,Reason'];
    let serial = 0;

    for (const row of rows) {
      if (!row.t1ImageUrl.trim() || !row.color_code.trim()) continue;
      serial++;
      const cdn = buildAutoCdnPath(row);
      const folder = getFolderFromCdn(cdn);
      const fileName = `${row.color_code.trim()}.png`;

      setImgStatus((s) => ({ ...s, [row.id]: 'Downloading...' }));
      try {
        const res = await fetch('/api/proxy-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: row.t1ImageUrl }),
        });

        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: res.statusText }));
          throw new Error(err.error || 'Download failed');
        }

        const blob = await res.blob();
        const zipPath = folder ? `color_trim/${folder}/${fileName}` : `color_trim/${fileName}`;
        zip.file(zipPath, blob);
        setImgStatus((s) => ({ ...s, [row.id]: 'Downloaded' }));
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Unknown error';
        setImgStatus((s) => ({ ...s, [row.id]: `FAILED: ${reason}` }));
        failed.push(`${serial},"${folder}",${row.color_code.trim()},"${reason}"`);
      }
    }

    const zipBlob = await zip.generateAsync({ type: 'blob' });
    downloadFile(zipBlob, 'color_trim.zip', 'application/zip');

    if (failed.length > 1) {
      downloadFile(failed.join('\n'), 'FailedDownloads.csv', 'text/csv');
    }
    setIsZipping(false);
  };

  return (
    <main className="min-h-screen bg-slate-50 p-4 text-slate-900">
      <div className="mx-auto max-w-[1600px] space-y-3">
        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-4 shadow-sm">
          <div>
            <h1 className="text-lg font-bold">COLP Maintenance Suite</h1>
            <p className="text-xs text-slate-500">
              Spreadsheet Grid (Ctrl+V anywhere) • Dynamic SQL • Image Extractor ({rows.length} rows)
            </p>
          </div>
          <div className="flex gap-2">
            {(['entry', 'sql', 'images'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-lg px-4 py-2 text-xs font-semibold ${
                  tab === t ? 'bg-blue-600 text-white' : 'bg-slate-100 hover:bg-slate-200'
                }`}
              >
                {t === 'entry'
                  ? `1. Bulk Grid (${rows.length})`
                  : t === 'sql'
                  ? '2. Generated SQL'
                  : '3. Image Extractor'}
              </button>
            ))}
          </div>
        </header>

        {tab === 'entry' && (
          <section className="space-y-3">
            {/* Toolbar: Filter + Bulk Edit + Color Multiplier */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 shadow-sm text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-600">View Columns:</span>
                <select
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value as 'ALL' | TableName)}
                  className="rounded border px-2 py-1"
                >
                  <option value="ALL">All Columns (Sheet Order)</option>
                  <option value="fca_ore_color_lookup">Color Table Only</option>
                  <option value="fca_ore_drivetype_lookup">DriveType Table Only</option>
                </select>

                <button
                  onClick={() => setRows((p) => [...p, createEmptyRow(p[p.length - 1])])}
                  className="rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700"
                >
                  + Add Row
                </button>
                <button
                  onClick={handleDuplicateSelected}
                  className="rounded bg-slate-100 px-3 py-1 font-medium hover:bg-slate-200"
                >
                  Duplicate {selectedIds.size > 0 ? `(${selectedIds.size})` : 'All'}
                </button>
                <button
                  onClick={() => setShowColorModal(true)}
                  className="rounded bg-indigo-600 px-3 py-1 font-medium text-white hover:bg-indigo-700"
                >
                  Multiply with Colors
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
                  className="rounded bg-red-50 px-3 py-1 font-medium text-red-600 hover:bg-red-100"
                >
                  {selectedIds.size > 0 ? `Delete (${selectedIds.size})` : 'Clear Grid'}
                </button>
              </div>

              {/* Bulk Fill Bar */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5">
                <span className="font-semibold text-slate-600">Bulk Fill:</span>
                <select
                  value={bulkMode}
                  onChange={(e) => setBulkMode(e.target.value as 'CELL' | 'UPDATE_SET')}
                  className="rounded border bg-white px-1.5 py-1"
                >
                  <option value="CELL">Column Value</option>
                  <option value="UPDATE_SET">UPDATE SET</option>
                </select>
                <select
                  value={bulkCol}
                  onChange={(e) => setBulkCol(e.target.value)}
                  className="rounded border bg-white px-1.5 py-1"
                >
                  {GRID_COLS.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  value={bulkVal}
                  onChange={(e) => setBulkVal(e.target.value)}
                  placeholder="Value..."
                  className="w-32 rounded border bg-white px-2 py-1"
                />
                <button
                  onClick={handleBulkApply}
                  className="rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700"
                >
                  Apply to {selectedIds.size > 0 ? `${selectedIds.size} Selected` : 'All'}
                </button>
              </div>
            </div>

            {/* Tip Banner */}
            <div className="rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-800 border border-blue-100">
              <strong>Pro Tip:</strong> Copy any block of cells from Google Sheets or Excel, click the top-left target cell below, and press <strong>Ctrl+V</strong>. New rows are created automatically.
            </div>

            {/* Spreadsheet Table */}
            <div className="overflow-auto rounded-xl border bg-white shadow-sm min-h-[420px] max-h-[68vh]">
              <table className="w-max min-w-full border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-slate-800 text-white">
                  <tr>
                    <th className="border border-slate-700 p-2.5 min-w-[40px] text-center">
                      <input
                        type="checkbox"
                        checked={rows.length > 0 && selectedIds.size === rows.length}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th className="border border-slate-700 p-2.5 min-w-[44px] text-center">#</th>
                    {visibleCols.map((col) => (
                      <th
                        key={col.key}
                        className={`border border-slate-700 p-2.5 text-left whitespace-nowrap ${col.width}`}
                      >
                        {col.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, rIdx) => (
                    <React.Fragment key={row.id}>
                      <tr className={selectedIds.has(row.id) ? 'bg-blue-50/60' : 'hover:bg-slate-50'}>
                        <td className="border p-2 text-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(row.id)}
                            onChange={() => toggleSelect(row.id)}
                          />
                        </td>
                        <td className="border p-2 text-center text-slate-400 font-mono text-xs">
                          {rIdx + 1}
                        </td>
                        {visibleCols.map((col, cIdx) => {
                          const val = String(row[col.key] ?? '');
                          return (
                            <td key={col.key} className={`border p-0 ${col.width}`}>
                              {col.key === 'action' ? (
                                <select
                                  value={row.action}
                                  onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
                                  onChange={(e) => updateRow(row.id, { action: e.target.value as ActionType })}
                                  className="w-full bg-transparent px-2.5 py-2 font-semibold outline-none focus:bg-blue-50"
                                >
                                  <option value="INSERT">INSERT</option>
                                  <option value="UPDATE">UPDATE</option>
                                  <option value="DELETE">DELETE</option>
                                </select>
                              ) : col.key === 'table' ? (
                                <select
                                  value={row.table}
                                  onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
                                  onChange={(e) => updateRow(row.id, { table: e.target.value as TableName })}
                                  className="w-full bg-transparent px-2.5 py-2 outline-none focus:bg-blue-50"
                                >
                                  <option value="fca_ore_color_lookup">fca_ore_color_lookup</option>
                                  <option value="fca_ore_drivetype_lookup">fca_ore_drivetype_lookup</option>
                                </select>
                              ) : col.key === 'make' ? (
                                <select
                                  value={row.make}
                                  onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
                                  onChange={(e) => updateRow(row.id, { make: e.target.value })}
                                  className="w-full bg-transparent px-2.5 py-2 outline-none focus:bg-blue-50"
                                >
                                  {MAKES.map((m) => (
                                    <option key={m} value={m}>{m}</option>
                                  ))}
                                </select>
                              ) : col.key === 'color_type' ? (
                                <select
                                  value={row.color_type}
                                  onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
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
                                  onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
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
                                  onPaste={(e) => handleCellPaste(e, rIdx, cIdx)}
                                  onChange={(e) => updateRow(row.id, { [col.key]: e.target.value })}
                                  className="w-full bg-transparent px-2.5 py-2 outline-none focus:bg-blue-50"
                                />
                              )}
                            </td>
                          );
                        })}
                      </tr>

                      {/* Inline Dynamic UPDATE SET strip */}
                      {row.action === 'UPDATE' && (
                        <tr className="bg-amber-50">
                          <td colSpan={visibleCols.length + 2} className="border px-3 py-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-amber-800">
                                Row #{rIdx + 1} SET:
                              </span>
                              <select
                                defaultValue=""
                                onChange={(e) => {
                                  if (e.target.value) updateSetField(row.id, e.target.value, '');
                                  e.target.value = '';
                                }}
                                className="rounded border bg-white px-2 py-1 text-xs"
                              >
                                <option value="">+ Add SET Column</option>
                                {TABLE_COLUMNS[row.table].map((c) => (
                                  <option key={c} value={c}>{c}</option>
                                ))}
                              </select>
                              {Object.entries(row.updateSet).map(([col, v]) => (
                                <span key={col} className="inline-flex items-center gap-1 rounded border bg-white px-2 py-1">
                                  <strong className="font-mono">{col} =</strong>
                                  <input
                                    value={v}
                                    onChange={(e) => updateSetField(row.id, col, e.target.value)}
                                    placeholder="New value"
                                    className="w-28 border-b px-1 outline-none"
                                  />
                                  <button onClick={() => removeSetField(row.id, col)} className="text-red-500 font-bold">×</button>
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Color Multiplier Modal */}
        {showColorModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-2xl rounded-xl bg-white p-5 shadow-xl space-y-3">
              <h2 className="text-base font-bold">Multiply Selected Vehicles with Colors</h2>
              <p className="text-xs text-slate-600">
                Paste one color per line from Google Sheets / Excel (Tab or Comma separated):<br />
                <code className="bg-slate-100 px-1">Color Code [TAB] Color Description [TAB] Color Type [TAB] Is Default [TAB] T1ImageUrl</code>
              </p>
              <textarea
                rows={7}
                value={colorPasteText}
                onChange={(e) => setColorPasteText(e.target.value)}
                placeholder={`PGK\tTank Exterior Paint\tM\tN\thttps://...\nPW7\tBright White Clear-Coat\tL\tY\thttps://...`}
                className="w-full rounded border p-2 font-mono text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowColorModal(false)}
                  className="rounded bg-slate-100 px-3 py-1.5 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  onClick={handleMultiplyColors}
                  className="rounded bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  Generate Combinations
                </button>
              </div>
            </div>
          </div>
        )}

        {tab === 'sql' && (
          <section className="rounded-xl bg-slate-900 p-4 text-emerald-400 shadow-sm space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-sm font-semibold text-white">
                Generated SQL Output ({rows.length} rows)
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => navigator.clipboard.writeText(orderedSql)}
                  className="rounded bg-slate-700 px-3 py-1 text-xs text-white hover:bg-slate-600"
                >
                  Copy All
                </button>
                <button
                  onClick={() => downloadFile(orderedSql, 'colp_queries.sql')}
                  className="rounded bg-emerald-600 px-3 py-1 text-xs text-white hover:bg-emerald-500"
                >
                  Download .sql
                </button>
              </div>
            </div>
            <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-6 max-h-[70vh]">
              {orderedSql || '-- No queries generated yet'}
            </pre>
          </section>
        )}

        {tab === 'images' && (
          <section className="rounded-xl bg-white p-4 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">Image Extractor Queue</h2>
              <button
                disabled={isZipping}
                onClick={handleDownloadImagesZip}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {isZipping ? 'Downloading & Zipping...' : 'Download color_trim.zip'}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="p-2">Folder Path</th>
                    <th className="p-2">File</th>
                    <th className="p-2">T1ImageUrl</th>
                    <th className="p-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows
                    .filter((r) => r.color_code.trim() !== '')
                    .map((r) => {
                      const cdn = buildAutoCdnPath(r);
                      return (
                        <tr key={r.id} className="border-t">
                          <td className="p-2 font-mono">{getFolderFromCdn(cdn)}</td>
                          <td className="p-2 font-mono">{r.color_code}.png</td>
                          <td className="p-2 max-w-xs truncate">{r.t1ImageUrl || '—'}</td>
                          <td className="p-2 font-semibold">{imgStatus[r.id] || 'Ready'}</td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}