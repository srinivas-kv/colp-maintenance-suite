import JSZip from 'jszip';
import { ColpRow, GRID_COLS } from '@/types/colp';
import { buildOrderedSql, downloadFile } from '@/lib/colp-engine';
import { extractTicketBadge, normalizeTicketUrl } from '@/components/BatchMetadataModal';

export interface SharePayload {
    title: string;
    ticketLinks: string[];
    rows: ColpRow[];
    sql?: string;
    savedAt?: string;
    statusTag?: string;
}

export interface BatchStats {
    totalRows: number;
    inserts: number;
    updates: number;
    deletes: number;
    imageCount: number;
    makes: string[];
    tables: string[];
    sqlText: string;
}

export function getBatchStats(rows: ColpRow[], prebuiltSql?: string): BatchStats {
    let inserts = 0;
    let updates = 0;
    let deletes = 0;
    let imageCount = 0;
    const makes = new Set<string>();
    const tables = new Set<string>();

    for (const r of rows) {
        if (r.action === 'INSERT') inserts++;
        else if (r.action === 'UPDATE') updates++;
        else if (r.action === 'DELETE') deletes++;
        if (r.make.trim()) makes.add(r.make.trim().toUpperCase());
        if (r.table.trim()) tables.add(r.table.trim());
        if ((r.customCdnPath?.trim() ?? '') !== '' && r.t1ImageUrl.trim() !== '') {
            imageCount++;
        }
    }

    return {
        totalRows: rows.length,
        inserts,
        updates,
        deletes,
        imageCount,
        makes: Array.from(makes),
        tables: Array.from(tables),
        sqlText: (prebuiltSql ?? buildOrderedSql(rows)).trim(),
    };
}

export function buildSafeFileName(title: string, ext: string): string {
    const slug = (title || 'colp_data_batch')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 50);
    return `${slug || 'colp_data_batch'}.${ext}`;
}

export function buildEmailSubject(payload: SharePayload): string {
    const stats = getBatchStats(payload.rows, payload.sql);
    const title = payload.title.trim() || 'COLP Data Update';
    const badges = payload.ticketLinks.map(extractTicketBadge).filter(Boolean);
    const ticketPart =
        badges.length > 0
            ? ` (${badges.slice(0, 4).join(', ')}${badges.length > 4 ? ` +${badges.length - 4}` : ''})`
            : '';
    const statusPart = payload.statusTag ? `[${payload.statusTag}] ` : '';

    return `${statusPart}COLP Data Hub: ${title}${ticketPart} — ${stats.totalRows} Rows`;
}

export function buildPlainEmailBody(payload: SharePayload, includeSql = true): string {
    const stats = getBatchStats(payload.rows, payload.sql);
    const title = payload.title.trim() || 'COLP Data Update';
    const dateStr =
        payload.savedAt ||
        new Date().toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });

    const lines: string[] = [
        'Hi Team,',
        '',
        `Sharing the COLP data update for "${title}".`,
        '',
        '--- BATCH SUMMARY ---',
        `Status       : ${payload.statusTag || 'Ready for Review'}`,
        `Date         : ${dateStr}`,
        `Total Rows   : ${stats.totalRows} (Insert: ${stats.inserts} | Update: ${stats.updates} | Delete: ${stats.deletes})`,
        `Vehicle Imgs : ${stats.imageCount}`,
    ];

    if (stats.makes.length > 0) {
        lines.push(`Makes        : ${stats.makes.join(', ')}`);
    }
    if (stats.tables.length > 0) {
        lines.push(`Tables       : ${stats.tables.join(', ')}`);
    }

    if (payload.ticketLinks.length > 0) {
        lines.push('', '--- TICKET LINKS ---');
        payload.ticketLinks.forEach((link) => {
            lines.push(`• ${extractTicketBadge(link)} — ${normalizeTicketUrl(link)}`);
        });
    }

    if (includeSql && stats.sqlText) {
        const sqlLines = stats.sqlText.split('\n');
        const preview = sqlLines.slice(0, 12).join('\n');
        lines.push('', '--- SQL QUERIES ---', preview);
        if (sqlLines.length > 12) {
            lines.push(`... (+${sqlLines.length - 12} more statements in the attached Excel / .sql file)`);
        }
    }

    lines.push(
        '',
        'Note: Please find the styled Excel report (.xlsx) attached for full row-level details and complete SQL.',
        '',
        'Best regards,'
    );

    return lines.join('\n');
}

function escapeHtml(str: string): string {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

// Styled HTML Email & Standalone Report (pastes cleanly into Gmail & Outlook with full UI)
export function buildRichHtmlEmail(payload: SharePayload): string {
    const stats = getBatchStats(payload.rows, payload.sql);
    const title = payload.title.trim() || 'COLP Data Update';
    const statusTag = payload.statusTag || 'Ready for Review';
    const dateStr =
        payload.savedAt ||
        new Date().toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });

    // Only include columns that have data in at least one row
    const activeCols = GRID_COLS.filter((col) =>
        payload.rows.some((r) => String(r[col.key] ?? '').trim() !== '')
    ).slice(0, 14);

    const ticketsHtml =
        payload.ticketLinks.length > 0
            ? `<div style="margin:16px 0;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#475569;margin-bottom:8px;">Attached Tickets (${payload.ticketLinks.length})</div>
          <div>${payload.ticketLinks
                .map((link) => {
                    const url = escapeHtml(normalizeTicketUrl(link));
                    const badge = escapeHtml(extractTicketBadge(link));
                    return `<a href="${url}" style="display:inline-block;margin:0 6px 6px 0;padding:4px 10px;border-radius:999px;background:#eef2ff;border:1px solid #c7d2fe;color:#3730a3;font-family:monospace;font-size:12px;font-weight:700;text-decoration:none;">${badge} ↗</a>`;
                })
                .join('')}</div>
        </div>`
            : '';

    const tableRowsHtml = payload.rows
        .slice(0, 50)
        .map((row, idx) => {
            const bg = idx % 2 === 1 ? '#f8fafc' : '#ffffff';
            const cells = activeCols
                .map((col) => {
                    const val = String(row[col.key] ?? '').trim();
                    let style = 'padding:7px 10px;border:1px solid #cbd5e1;font-size:12px;color:#0f172a;';
                    if (col.key === 'action') {
                        if (val === 'INSERT')
                            style =
                                'padding:7px 10px;border:1px solid #cbd5e1;font-size:11px;font-weight:700;background:#d1fae5;color:#065f46;text-align:center;';
                        else if (val === 'UPDATE')
                            style =
                                'padding:7px 10px;border:1px solid #cbd5e1;font-size:11px;font-weight:700;background:#fef3c7;color:#92400e;text-align:center;';
                        else if (val === 'DELETE')
                            style =
                                'padding:7px 10px;border:1px solid #cbd5e1;font-size:11px;font-weight:700;background:#ffe4e6;color:#9f1239;text-align:center;';
                    }
                    return `<td style="${style}">${escapeHtml(val || '—')}</td>`;
                })
                .join('');
            return `<tr style="background:${bg};"><td style="padding:7px 8px;border:1px solid #cbd5e1;font-size:11px;color:#64748b;text-align:center;font-weight:700;">${idx + 1}</td>${cells}</tr>`;
        })
        .join('');

    const dataTableHtml =
        activeCols.length > 0
            ? `<div style="margin:18px 0;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#475569;margin-bottom:8px;">Data Summary (${payload.rows.length} Rows)</div>
          <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;border:1px solid #94a3b8;font-family:Segoe UI,Arial,sans-serif;">
            <thead>
              <tr style="background:#0f172a;color:#ffffff;">
                <th style="padding:8px;border:1px solid #334155;font-size:11px;text-align:center;">#</th>
                ${activeCols
                .map(
                    (c) =>
                        `<th style="padding:8px 10px;border:1px solid #334155;font-size:11px;text-align:left;white-space:nowrap;">${escapeHtml(
                            c.label
                        )}</th>`
                )
                .join('')}
              </tr>
            </thead>
            <tbody>${tableRowsHtml}</tbody>
          </table>
          ${payload.rows.length > 50
                ? `<div style="font-size:11px;color:#64748b;margin-top:6px;">Showing first 50 of ${payload.rows.length} rows. Open the attached Excel (.xlsx) file for the complete dataset.</div>`
                : ''
            }
        </div>`
            : '';

    const sqlHtml = stats.sqlText
        ? `<div style="margin:18px 0;">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.6px;color:#475569;margin-bottom:8px;">Generated SQL Queries</div>
        <pre style="margin:0;padding:14px;border-radius:10px;background:#0f172a;color:#6ee7b7;font-family:Consolas,monospace;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;">${escapeHtml(
            stats.sqlText
        )}</pre>
      </div>`
        : '';

    return `<div style="font-family:Segoe UI,Roboto,Arial,sans-serif;max-width:860px;margin:0 auto;border:1px solid #cbd5e1;border-radius:14px;overflow:hidden;background:#ffffff;color:#0f172a;">
  <div style="background:linear-gradient(90deg,#0f172a,#1e1b4b,#1e3a8a);padding:18px 22px;color:#ffffff;">
    <div style="font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#67e8f9;">COLP Data Hub · PRO</div>
    <div style="font-size:18px;font-weight:800;margin-top:4px;">${escapeHtml(title)}</div>
    <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">Status: <strong style="color:#ffffff;">${escapeHtml(
        statusTag
    )}</strong> &nbsp;·&nbsp; ${escapeHtml(dateStr)}</div>
  </div>
  <div style="padding:20px 22px;">
    <p style="margin:0 0 14px 0;font-size:13px;color:#334155;">Hi Team,<br/>Please find the COLP data update summary and SQL queries below.</p>
    <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:separate;border-spacing:8px 0;margin:0 -8px 16px -8px;">
      <tr>
        <td style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;text-align:center;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748b;">Total Rows</div>
          <div style="font-size:18px;font-weight:800;color:#0f172a;">${stats.totalRows}</div>
        </td>
        <td style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:10px 12px;text-align:center;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#047857;">Insert</div>
          <div style="font-size:18px;font-weight:800;color:#065f46;">${stats.inserts}</div>
        </td>
        <td style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;text-align:center;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#b45309;">Update</div>
          <div style="font-size:18px;font-weight:800;color:#92400e;">${stats.updates}</div>
        </td>
        <td style="background:#fff1f2;border:1px solid #fecdd3;border-radius:10px;padding:10px 12px;text-align:center;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#be123c;">Delete</div>
          <div style="font-size:18px;font-weight:800;color:#9f1239;">${stats.deletes}</div>
        </td>
        <td style="background:#ecfeff;border:1px solid #a5f3fc;border-radius:10px;padding:10px 12px;text-align:center;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#0e7490;">Images</div>
          <div style="font-size:18px;font-weight:800;color:#155e75;">${stats.imageCount}</div>
        </td>
      </tr>
    </table>
    ${ticketsHtml}
    ${dataTableHtml}
    ${sqlHtml}
    <p style="margin:18px 0 0 0;font-size:12px;color:#475569;">Best regards,<br/><strong>COLP Data Team</strong></p>
  </div>
</div>`;
}

export function buildTeamsMessage(payload: SharePayload): string {
    const stats = getBatchStats(payload.rows, payload.sql);
    const title = payload.title.trim() || 'COLP Data Update';
    const status = payload.statusTag || 'Ready for Review';

    const lines: string[] = [
        `COLP Data Update — ${title}`,
        `Status: ${status}`,
        `Summary: ${stats.totalRows} Rows (Insert: ${stats.inserts} · Update: ${stats.updates} · Delete: ${stats.deletes}) | Vehicle Images: ${stats.imageCount}`,
    ];

    if (stats.makes.length > 0) {
        lines.push(`Makes: ${stats.makes.join(', ')}`);
    }

    if (payload.ticketLinks.length > 0) {
        lines.push('', 'Tickets:');
        payload.ticketLinks.forEach((link) => {
            lines.push(`• ${extractTicketBadge(link)} (${normalizeTicketUrl(link)})`);
        });
    }

    if (stats.sqlText) {
        const sqlLines = stats.sqlText.split('\n');
        const snippet = sqlLines.slice(0, 8).join('\n');
        lines.push('', 'SQL Preview:', snippet);
        if (sqlLines.length > 8) {
            lines.push(`... (+${sqlLines.length - 8} more queries in attached Excel/.sql)`);
        }
    }

    return lines.join('\n');
}

export function buildGitLabMarkdown(payload: SharePayload): string {
    const stats = getBatchStats(payload.rows, payload.sql);
    const title = payload.title.trim() || 'COLP Data Update';
    const status = payload.statusTag || 'Ready for Review';

    const lines: string[] = [
        `### ${title}`,
        `**Status:** \`${status}\` | **Rows:** \`${stats.totalRows}\` (\`INS: ${stats.inserts}\`, \`UPD: ${stats.updates}\`, \`DEL: ${stats.deletes}\`) | **Vehicle Images:** \`${stats.imageCount}\``,
        '',
    ];

    if (payload.ticketLinks.length > 0) {
        lines.push(
            `**Tickets:** ${payload.ticketLinks
                .map((l) => `[${extractTicketBadge(l)}](${normalizeTicketUrl(l)})`)
                .join(', ')}`,
            ''
        );
    }

    const activeCols = GRID_COLS.filter((col) =>
        payload.rows.some((r) => String(r[col.key] ?? '').trim() !== '')
    ).slice(0, 10);

    if (activeCols.length > 0) {
        lines.push(`| # | ${activeCols.map((c) => c.label).join(' | ')} |`);
        lines.push(`| :---: | ${activeCols.map(() => '---').join(' | ')} |`);
        payload.rows.slice(0, 30).forEach((row, idx) => {
            const vals = activeCols.map((c) =>
                String(row[c.key] ?? '')
                    .trim()
                    .replace(/\|/g, '\\|')
            );
            lines.push(`| ${idx + 1} | ${vals.join(' | ')} |`);
        });
        lines.push('');
    }

    if (stats.sqlText) {
        lines.push(
            '<details>',
            `<summary>Generated SQL Queries (${stats.sqlText.split('\n').length} statements)</summary>`,
            '',
            '```sql',
            stats.sqlText,
            '```',
            '</details>'
        );
    }

    return lines.join('\n');
}

// Direct mail & messaging URL builders
export function buildMailtoUrl(to: string, cc: string, subject: string, body: string): string {
    const params = new URLSearchParams();
    if (cc.trim()) params.set('cc', cc.trim());
    params.set('subject', subject);
    // Keep mailto body under safe OS URL limit (~1500 chars)
    const safeBody =
        body.length > 1500
            ? `${body.slice(0, 1430)}\n\n[Truncated for mail link — attach the Excel (.xlsx) file or paste Full Copy]`
            : body;
    params.set('body', safeBody);
    const query = params.toString().replace(/\+/g, '%20');
    return `mailto:${encodeURIComponent(to.trim())}?${query}`;
}

export function buildGmailComposeUrl(
    to: string,
    cc: string,
    subject: string,
    body: string
): string {
    const params = new URLSearchParams({
        view: 'cm',
        fs: '1',
        su: subject,
        body: body.slice(0, 4500),
    });
    if (to.trim()) params.set('to', to.trim());
    if (cc.trim()) params.set('cc', cc.trim());
    return `https://mail.google.com/mail/?${params.toString()}`;
}

export function buildOutlookWebUrl(
    to: string,
    cc: string,
    subject: string,
    body: string
): string {
    const params = new URLSearchParams({
        subject,
        body: body.slice(0, 4500),
    });
    if (to.trim()) params.set('to', to.trim());
    if (cc.trim()) params.set('cc', cc.trim());
    return `https://outlook.office.com/mail/deeplink/compose?${params.toString()}`;
}

export function buildTeamsShareUrl(message: string): string {
    const params = new URLSearchParams({
        msgText: message.slice(0, 1800),
    });
    return `https://teams.microsoft.com/share?${params.toString()}`;
}

export function buildWhatsAppUrl(message: string): string {
    return `https://wa.me/?text=${encodeURIComponent(message.slice(0, 2000))}`;
}

export async function copyRichHtmlToClipboard(html: string, plainText: string): Promise<void> {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const item = new ClipboardItem({
            'text/html': new Blob([html], { type: 'text/html' }),
            'text/plain': new Blob([plainText], { type: 'text/plain' }),
        });
        await navigator.clipboard.write([item]);
        return;
    }
    await navigator.clipboard.writeText(plainText);
}

// ============================================================
// Native Styled Excel (.xlsx) Generator using JSZip
// Zero extra packages, zero Excel format warnings
// ============================================================

function escapeXml(raw: string): string {
    return raw
        .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function colIndexToLetter(colNum: number): string {
    let n = colNum;
    let result = '';
    while (n > 0) {
        const rem = (n - 1) % 26;
        result = String.fromCharCode(65 + rem) + result;
        n = Math.floor((n - 1) / 26);
    }
    return result;
}

function makeCellXml(colIdx: number, rowIdx: number, value: string, styleId: number): string {
    const ref = `${colIndexToLetter(colIdx)}${rowIdx}`;
    return `<c r="${ref}" t="inlineStr" s="${styleId}"><is><t xml:space="preserve">${escapeXml(
        value
    )}</t></is></c>`;
}

export async function exportStyledExcelXlsx(payload: SharePayload): Promise<string> {
    const stats = getBatchStats(payload.rows, payload.sql);
    const title = payload.title.trim() || 'COLP Data Update';
    const statusTag = payload.statusTag || 'Ready for Review';
    const dateStr =
        payload.savedAt ||
        new Date().toLocaleString('en-IN', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
        });

    // Include all columns that have at least one non-empty value (or core defaults if grid is empty)
    const populatedCols = GRID_COLS.filter((col) =>
        payload.rows.some((r) => String(r[col.key] ?? '').trim() !== '')
    );
    const colsToExport = populatedCols.length > 0 ? populatedCols : GRID_COLS.slice(0, 8);
    const totalCols = Math.max(colsToExport.length + 1, 6);
    const lastColLetter = colIndexToLetter(totalCols);

    // Build Sheet 1: Summary + Styled Data Grid
    const sheet1Rows: string[] = [];
    const merges: string[] = [];

    // Row 1: Title Banner
    sheet1Rows.push(
        `<row r="1" ht="30" customHeight="1">${makeCellXml(
            1,
            1,
            `COLP DATA HUB (PRO) — ${title}`,
            1
        )}</row>`
    );
    merges.push(`A1:${lastColLetter}1`);

    // Rows 2-5: Clean Metadata Cards
    const metaPairs: [string, string, number][] = [
        ['Status', statusTag, 9],
        ['Generated On', dateStr, 9],
        [
            'Batch Breakdown',
            `Total Rows: ${stats.totalRows}  |  INSERT: ${stats.inserts}  |  UPDATE: ${stats.updates}  |  DELETE: ${stats.deletes}  |  Vehicle Images: ${stats.imageCount}`,
            9,
        ],
        [
            'Ticket Links',
            payload.ticketLinks.length > 0
                ? payload.ticketLinks.map((l) => `${extractTicketBadge(l)} (${normalizeTicketUrl(l)})`).join('  |  ')
                : 'None attached',
            payload.ticketLinks.length > 0 ? 11 : 9,
        ],
    ];

    metaPairs.forEach(([label, val, valStyle], idx) => {
        const r = idx + 2;
        sheet1Rows.push(
            `<row r="${r}" ht="21" customHeight="1">${makeCellXml(1, r, label, 8)}${makeCellXml(
                2,
                r,
                val,
                valStyle
            )}</row>`
        );
        merges.push(`B${r}:${lastColLetter}${r}`);
    });

    // Row 6: Spacer
    sheet1Rows.push(`<row r="6" ht="10" customHeight="1"/>`);

    // Row 7: Table Headers
    const headerRowNum = 7;
    const headerCells = [
        makeCellXml(1, headerRowNum, '#', 2),
        ...colsToExport.map((col, idx) => makeCellXml(idx + 2, headerRowNum, col.label, 2)),
    ].join('');
    sheet1Rows.push(`<row r="${headerRowNum}" ht="24" customHeight="1">${headerCells}</row>`);

    // Rows 8+: Data Rows with Zebra Striping & Color-Coded Actions
    const colMaxLen: number[] = [
        16,
        ...colsToExport.map((c) => Math.max(c.label.length + 4, 14)),
    ];

    payload.rows.forEach((row, rIdx) => {
        const excelRow = headerRowNum + 1 + rIdx;
        const isEven = rIdx % 2 === 1;
        const baseStyle = isEven ? 4 : 3;

        const cells: string[] = [makeCellXml(1, excelRow, String(rIdx + 1), baseStyle)];

        colsToExport.forEach((col, cIdx) => {
            const val = String(row[col.key] ?? '').trim();
            let style = baseStyle;
            if (col.key === 'action') {
                if (val === 'INSERT') style = 5;
                else if (val === 'UPDATE') style = 6;
                else if (val === 'DELETE') style = 7;
            }
            if (val.length + 4 > colMaxLen[cIdx + 1]) {
                colMaxLen[cIdx + 1] = Math.min(val.length + 4, 52);
            }
            cells.push(makeCellXml(cIdx + 2, excelRow, val, style));
        });

        sheet1Rows.push(`<row r="${excelRow}" ht="20" customHeight="1">${cells.join('')}</row>`);
    });

    const colsXml1 = colMaxLen
        .map(
            (width, idx) =>
                `<col min="${idx + 1}" max="${idx + 1}" width="${Math.max(width, 10)}" customWidth="1"/>`
        )
        .join('');

    const sheet1Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${colsXml1}</cols>
  <sheetData>${sheet1Rows.join('')}</sheetData>
  <mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>
</worksheet>`;

    // Build Sheet 2: Generated SQL Queries
    const sqlLines = (stats.sqlText || '-- No SQL statements generated').split('\n');
    const sheet2Rows: string[] = [
        `<row r="1" ht="28" customHeight="1">${makeCellXml(
            1,
            1,
            `GENERATED SQL QUERIES — ${title}`,
            1
        )}</row>`,
        `<row r="2" ht="22" customHeight="1">${makeCellXml(1, 2, '#', 2)}${makeCellXml(
            2,
            2,
            'SQL Statement',
            2
        )}</row>`,
        ...sqlLines.map((line, idx) => {
            const r = idx + 3;
            const baseStyle = idx % 2 === 1 ? 4 : 3;
            return `<row r="${r}" ht="22" customHeight="1">${makeCellXml(
                1,
                r,
                String(idx + 1),
                baseStyle
            )}${makeCellXml(2, r, line, 10)}</row>`;
        }),
    ];

    const sheet2Xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>
    <col min="1" max="1" width="8" customWidth="1"/>
    <col min="2" max="2" width="120" customWidth="1"/>
  </cols>
  <sheetData>${sheet2Rows.join('')}</sheetData>
  <mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>
</worksheet>`;

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="9">
    <font><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF065F46"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF9F1239"/><name val="Calibri"/></font>
    <font><b/><sz val="10"/><color rgb="FF334155"/><name val="Calibri"/></font>
    <font><sz val="10"/><color rgb="FF0F172A"/><name val="Consolas"/></font>
    <font><u/><sz val="10"/><color rgb="FF3730A3"/><name val="Calibri"/></font>
  </fonts>
  <fills count="10">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E1B4B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD1FAE5"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFE4E6"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEEF2FF"/></patternFill></fill>
  </fills>
  <borders count="3">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF475569"/></left>
      <right style="thin"><color rgb="FF475569"/></right>
      <top style="thin"><color rgb="FF475569"/></top>
      <bottom style="medium"><color rgb="FF0F172A"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="12">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="7" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="8" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  </cellXfs>
</styleSheet>`;

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

    const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Data Summary" sheetId="1" r:id="rId1"/>
    <sheet name="SQL Queries" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;

    const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const zip = new JSZip();
    zip.file('[Content_Types].xml', contentTypesXml);
    zip.file('_rels/.rels', relsXml);
    zip.file('xl/workbook.xml', workbookXml);
    zip.file('xl/_rels/workbook.xml.rels', workbookRelsXml);
    zip.file('xl/styles.xml', stylesXml);
    zip.file('xl/worksheets/sheet1.xml', sheet1Xml);
    zip.file('xl/worksheets/sheet2.xml', sheet2Xml);

    const blob = await zip.generateAsync({
        type: 'blob',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const fileName = buildSafeFileName(title, 'xlsx');
    downloadFile(blob, fileName, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return fileName;
}