import { ColpRow, TABLE_COLUMNS } from '@/types/colp';

let rowIdCounter = 1;
export const getNextRowId = () => `row-${rowIdCounter++}`;

export const syncRowIdCounter = (rows: ColpRow[]) => {
    let maxId = rowIdCounter;
    for (const r of rows) {
        const match = r.id.match(/(\d+)$/);
        if (match) {
            const num = parseInt(match[1], 10);
            if (num >= maxId) maxId = num + 1;
        }
    }
    rowIdCounter = maxId;
};

export const createEmptyRow = (template?: Partial<ColpRow>): ColpRow => ({
    id: getNextRowId(),
    action: template?.action ?? '',
    table: template?.table ?? '',
    make: template?.make ?? '',
    model: template?.model ?? '',
    year: template?.year ?? '',
    trim_desc: template?.trim_desc ?? '',
    drive_type: template?.drive_type ?? '',
    cab_style: template?.cab_style ?? '',
    cab_style_name: template?.cab_style_name ?? '',
    seating_capacity: template?.seating_capacity ?? '',
    seating_name: template?.seating_name ?? '',
    doors: template?.doors ?? '',
    base_price: template?.base_price ?? '',
    color_code: template?.color_code ?? '',
    color_description: template?.color_description ?? '',
    color_type: template?.color_type ?? '',
    is_default: template?.is_default ?? '',
    limit: template?.limit ?? '',
    updateSet: template?.updateSet ? { ...template.updateSet } : {},
    t1ImageUrl: template?.t1ImageUrl ?? '',
    customCdnPath: template?.customCdnPath ?? '',
});

export const escSql = (val: string) => val.trim().replace(/'/g, "''");

export function generateSqlForRow(row: ColpRow): string {
    if (!row.action || !row.table) {
        return `-- SKIPPED: Select both Action and Table`;
    }

    const validCols = TABLE_COLUMNS[row.table];

    const buildWhere = () => {
        const clauses: string[] = [];
        for (const col of validCols) {
            const val = String(row[col] ?? '').trim();
            if (val !== '') clauses.push(`${col} = '${escSql(val)}'`);
        }
        return clauses.join(' AND ');
    };

    if (row.action === 'DELETE') {
        const where = buildWhere();
        if (!where) return `-- SKIPPED DELETE: No WHERE conditions provided`;
        const limitClause = row.limit.trim() ? ` LIMIT ${row.limit.trim()}` : '';
        return `DELETE FROM ${row.table} WHERE ${where}${limitClause};`;
    }

    if (row.action === 'INSERT') {
        const cols: string[] = [];
        const vals: string[] = [];
        for (const col of validCols) {
            const val = String(row[col] ?? '').trim();
            if (val !== '') {
                cols.push(col);
                vals.push(`'${escSql(val)}'`);
            }
        }
        if (cols.length === 0) return `-- SKIPPED INSERT: Row is empty`;
        return `INSERT INTO ${row.table} (${cols.join(', ')}) VALUES (${vals.join(', ')});`;
    }

    const setClauses = Object.entries(row.updateSet || {})
        .filter(([col, val]) => validCols.includes(col as keyof ColpRow) && val.trim() !== '')
        .map(([col, val]) => {
            const cleaned = col === 'base_price' ? val.replace(/,/g, '').trim() : val.trim();
            return `${col} = '${escSql(cleaned)}'`;
        });

    if (setClauses.length === 0) {
        return `-- SKIPPED UPDATE: Add at least one SET column and new value`;
    }

    const where = buildWhere();
    if (!where) {
        return `-- SKIPPED UPDATE: Add at least one WHERE filter to prevent full-table update`;
    }

    const limitClause = row.limit.trim() ? ` LIMIT ${row.limit.trim()}` : '';
    return `UPDATE ${row.table} SET ${setClauses.join(', ')} WHERE ${where}${limitClause};`;
}

export function buildOrderedSql(rows: ColpRow[]): string {
    return ['DELETE', 'UPDATE', 'INSERT']
        .flatMap((act) => rows.filter((r) => r.action === act).map(generateSqlForRow))
        .join('\n');
}

export function buildAutoCdnPath(row: ColpRow): string {
    if (row.customCdnPath?.trim()) return row.customCdnPath.trim();
    const make = row.make.trim().toLowerCase();
    const model = row.model.trim().toLowerCase().replace(/\s+/g, '');
    const year = row.year.trim();
    const trim = row.trim_desc.trim().toLowerCase();
    const color = row.color_code.trim().toLowerCase();
    if (!make || !model || !year || !trim || !color) return '';
    return `https://d3o40wwl2vh905.cloudfront.net/customorderbuild/color_trim/${make}/${model}/${year}/${trim}/${color}.png`;
}

export function getFolderFromCdn(cdn: string): string {
    if (!cdn) return '';
    const normalized = cdn
        .trim()
        .replace(/\\\//g, '/')
        .replace(/\\/g, '/')
        .replace(/\/+/g, '/');

    const marker = 'color_trim/';
    const idx = normalized.toLowerCase().indexOf(marker);
    if (idx < 0) return '';

    const tail = normalized.substring(idx + marker.length).replace(/^\/+|\/+$/g, '');
    const parts = tail.split('/').filter(Boolean);

    if (parts.length > 0 && /\.png$/i.test(parts[parts.length - 1])) {
        parts.pop();
    }
    return parts.join('/');
}

export function getFileNameFromCdn(cdn: string, colorCode: string): string {
    const code = colorCode.trim();
    if (code) {
        return /\.png$/i.test(code) ? code : `${code}.png`;
    }

    if (cdn) {
        const normalized = cdn
            .trim()
            .replace(/\\\//g, '/')
            .replace(/\\/g, '/')
            .replace(/\/+/g, '/');
        const lastSegment = normalized.split('/').filter(Boolean).pop() || '';
        if (/\.png$/i.test(lastSegment)) {
            return lastSegment;
        }
    }

    return 'image.png';
}

export function rewriteT1Url(rawUrl: string): string {
    let normalized = rawUrl
        .trim()
        .replace(/\\\//g, '/')
        .replace(/\\u0026/gi, '&')
        .replace(/&amp;/gi, '&');

    if (/^https?%3A/i.test(normalized)) {
        try {
            normalized = decodeURIComponent(normalized);
        } catch {
            // Keep original if malformed encoding
        }
    }

    if (/&&pov=/i.test(normalized)) {
        return normalized.replace(
            /&&pov=.*$/i,
            '&&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut='
        );
    }

    if (/&pov=/i.test(normalized)) {
        return normalized.replace(
            /&pov=.*$/i,
            '&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut='
        );
    }

    return normalized;
}

export function downloadFile(content: BlobPart, filename: string, type = 'text/plain') {
    const blob = new Blob([content], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
}