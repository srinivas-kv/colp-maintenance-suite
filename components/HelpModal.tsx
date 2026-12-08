'use client';

import {
  CheckCircle2,
  ClipboardPaste,
  FileCode2,
  ImageDown,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';

interface HelpModalProps {
  open: boolean;
  onClose: () => void;
}

export function HelpModal({ open, onClose }: HelpModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              How to Use COLP Maintenance Suite
            </h2>
            <p className="text-xs text-slate-500">
              Quick-start guide &amp; examples for monthly COLP SQL updates and image extraction
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-200 hover:text-slate-900"
            aria-label="Close help"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="space-y-5 overflow-y-auto p-6 text-xs leading-relaxed text-slate-700">
          {/* 3-Step Workflow */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="font-bold text-slate-900">1. Enter or Paste Data</div>
              <p className="mt-1 text-slate-600">
                Paste rows directly from Google Sheets or Excel into the <strong>Bulk Grid</strong>, or add rows manually.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="font-bold text-slate-900">2. Copy or Download SQL</div>
              <p className="mt-1 text-slate-600">
                Open <strong>Generated SQL</strong>. Queries are auto-escaped and ordered: <code>DELETE</code> → <code>UPDATE</code> → <code>INSERT</code>.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="font-bold text-slate-900">3. Download Images ZIP</div>
              <p className="mt-1 text-slate-600">
                Paste <code>T1ImageUrl</code> links, open <strong>Image Extractor</strong>, and click <strong>Download color_trim.zip</strong>.
              </p>
            </div>
          </div>

          {/* Section 1: Copy-Paste */}
          <div className="space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ClipboardPaste className="h-4 w-4 text-blue-600" />
              Spreadsheet Copy-Paste (Ctrl+V Anywhere)
            </h3>
            <p>
              Click any cell in the grid (such as <strong>Model</strong>, <strong>Trim</strong>, or <strong>Color Code</strong>) and press{' '}
              <kbd className="rounded border bg-slate-100 px-1.5 py-0.5 font-mono text-[11px]">Ctrl + V</kbd>.
            </p>
            <ul className="list-disc space-y-1 pl-5 text-slate-600">
              <li>Pasting 50 rows from Excel/Sheets automatically creates 50 rows in the grid.</li>
              <li>Pasting a single column (e.g., only Color Codes) updates just that column without overwriting other fields.</li>
              <li>Use <strong>View Columns</strong> (top-left) to hide unused columns when working on only the Color or DriveType table.</li>
            </ul>
          </div>

          {/* Section 2: Dynamic UPDATE */}
          <div className="space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileCode2 className="h-4 w-4 text-amber-600" />
              Writing Dynamic UPDATE Queries
            </h3>
            <p>
              When a row&apos;s Action is set to <strong>UPDATE</strong>, an amber <strong>SET</strong> bar appears directly below that row:
            </p>
            <ul className="list-disc space-y-1 pl-5 text-slate-600">
              <li><strong>Main row cells</strong> = your <code>WHERE</code> filter (empty cells are automatically ignored).</li>
              <li><strong>Amber SET bar</strong> = click <strong>+ Add SET Column</strong> to pick any column(s) to change (e.g., <code>base_price</code>, <code>is_default</code>, <code>color_description</code>).</li>
            </ul>
            <div className="rounded-lg bg-slate-900 p-3 font-mono text-[11px] text-emerald-300">
              <span className="text-slate-400">-- Example: Updating Base Price for one trim</span>
              <br />
              UPDATE fca_ore_drivetype_lookup SET base_price = &apos;56200&apos; WHERE make = &apos;JEEP&apos; AND model = &apos;Gladiator&apos; AND year = &apos;2027&apos; AND trim_desc = &apos;Mojave&apos;;
            </div>
          </div>

          {/* Section 3: Multiply Colors & Bulk Fill */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4">
              <h3 className="flex items-center gap-2 text-sm font-bold text-indigo-950">
                <Sparkles className="h-4 w-4 text-indigo-600" />
                Multiply Colors (Fastest Way)
              </h3>
              <p className="text-slate-600">
                Have 10 trims that all need the same 5 new colors? Enter the 10 trims once, click{' '}
                <strong>Multiply Colors</strong>, and paste your color list:
              </p>
              <pre className="overflow-x-auto rounded-lg bg-white p-2 font-mono text-[10px] text-slate-700 border border-indigo-100">
{`PGK\tTank Exterior Paint\tM\tN\thttps://...
PW7\tBright White\tL\tY\thttps://...`}
              </pre>
              <p className="text-slate-600">
                The tool auto-generates all 50 rows (10 trims × 5 colors) in one click.
              </p>
            </div>

            <div className="space-y-1.5 rounded-xl border border-emerald-100 bg-emerald-50/50 p-4">
              <h3 className="flex items-center gap-2 text-sm font-bold text-emerald-950">
                <Wand2 className="h-4 w-4 text-emerald-600" />
                Bulk Fill Bar
              </h3>
              <p className="text-slate-600">
                Need to change one value across many rows (like setting <code>Year = 2027</code> or switching 20 rows to <code>DELETE</code>)?
              </p>
              <ol className="list-decimal space-y-1 pl-4 text-slate-600">
                <li>Check the rows you want (or leave none checked to target <strong>All</strong>).</li>
                <li>Pick the column in the <strong>Bulk Fill</strong> bar and type the value.</li>
                <li>Click <strong>Apply</strong>.</li>
              </ol>
            </div>
          </div>

          {/* Section 4: Image Extractor */}
          <div className="space-y-1.5">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ImageDown className="h-4 w-4 text-blue-600" />
              Image Extractor (Replaces Local PowerShell Script)
            </h3>
            <p className="text-slate-600">
              Paste each row&apos;s <code>T1ImageUrl</code> in the last column of the Bulk Grid, then open the{' '}
              <strong>Image Extractor</strong> tab and click <strong>Download color_trim.zip</strong>.
            </p>
            <ul className="list-disc space-y-1 pl-5 text-slate-600">
              <li>Automatically rewrites <code>&amp;&amp;pov=...</code> to <code>fronthero&amp;width=456&amp;height=200&amp;bkgrnd=transparent&amp;resp=png&amp;cut=</code>.</li>
              <li>Retries failed downloads up to 3 times and exports <code>FailedDownloads.csv</code> if any URL fails.</li>
              <li>Organizes PNGs into the exact folder structure: <code>color_trim/make/model/year/trim/color.png</code>.</li>
            </ul>
          </div>

          {/* Team Safety Note */}
          <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-slate-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <div>
              <strong className="text-slate-900">Multi-User Safe:</strong> Everything runs independently inside your own browser. Multiple developers can use this site at the same time with zero data conflict.
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-6 py-3">
          <button
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-700"
          >
            <CheckCircle2 className="h-4 w-4" /> Got it
          </button>
        </div>
      </div>
    </div>
  );
}