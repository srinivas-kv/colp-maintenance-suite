export type TableName = 'fca_ore_color_lookup' | 'fca_ore_drivetype_lookup';
export type ActionType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface ColpRow {
    id: string;
    action: ActionType;
    table: TableName;
    make: string;
    model: string;
    year: string;
    trim_desc: string;
    drive_type: string;
    cab_style: string;
    cab_style_name: string;
    seating_capacity: string;
    seating_name: string;
    doors: string;
    base_price: string;
    color_code: string;
    color_description: string;
    color_type: string;
    is_default: string;
    limit: string;
    // Dynamic UPDATE fields: { columnName: newValue }
    updateSet: Record<string, string>;
    // Image extractor fields
    t1ImageUrl: string;
    customCdnPath?: string;
}

export const TABLE_COLUMNS: Record<TableName, (keyof ColpRow)[]> = {
    fca_ore_color_lookup: [
        'make',
        'model',
        'year',
        'trim_desc',
        'drive_type',
        'cab_style',
        'color_code',
        'color_description',
        'color_type',
        'is_default',
    ],
    fca_ore_drivetype_lookup: [
        'make',
        'model',
        'year',
        'trim_desc',
        'drive_type',
        'cab_style',
        'cab_style_name',
        'seating_capacity',
        'seating_name',
        'doors',
        'base_price',
    ],
};

export const escSql = (val: string) => val.trim().replace(/'/g, "''");

export function generateSqlForRow(row: ColpRow): string {
    const validCols = TABLE_COLUMNS[row.table];

    // Helper to build WHERE clause from non-empty valid columns
    const buildWhere = () => {
        const clauses: string[] = [];
        for (const col of validCols) {
            const val = String(row[col] ?? '').trim();
            if (val !== '') {
                clauses.push(`${col} = '${escSql(val)}'`);
            }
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

    // Dynamic UPDATE
    const setClauses = Object.entries(row.updateSet || {})
        .filter(([col, val]) => validCols.includes(col as keyof ColpRow) && val.trim() !== '')
        .map(([col, val]) => {
            const cleaned = col === 'base_price' ? val.replace(/,/g, '').trim() : val.trim();
            return `${col} = '${escSql(cleaned)}'`;
        });

    if (setClauses.length === 0) {
        return `-- SKIPPED UPDATE: Select at least one SET column and new value`;
    }

    const where = buildWhere();
    if (!where) {
        return `-- SKIPPED UPDATE: Add at least one WHERE filter to prevent full-table update`;
    }

    const limitClause = row.limit.trim() ? ` LIMIT ${row.limit.trim()}` : '';
    return `UPDATE ${row.table} SET ${setClauses.join(', ')} WHERE ${where}${limitClause};`;
}

export function buildAutoCdnPath(row: ColpRow): string {
    if (row.customCdnPath?.trim()) return row.customCdnPath.trim();
    const make = row.make.trim().toLowerCase();
    const model = row.model.trim().toLowerCase().replace(/\s+/g, '');
    const year = row.year.trim();
    const trim = row.trim_desc.trim().toLowerCase();
    const color = row.color_code.trim().toLowerCase();
    if (!make || !model || !year || !trim || !color) return '';
    return `https://d3o40wwl2vh905.cloudfront.net//customorderbuild//color_trim//${make}//${model}//${year}//${trim}//${color}.png`;
}

// Direct port of your PowerShell Get-Folder function
export function getFolderFromCdn(cdn: string): string {
    const u = cdn.replace(/\\\//g, '/');
    const idx = u.indexOf('color_trim/');
    if (idx < 0) return '';
    const tail = u.substring(idx + 'color_trim/'.length).replace(/^\/+|\/+$/g, '');
    const parts = tail.split('/').filter(Boolean);
    if (parts.length > 0 && /\.[A-Za-z0-9]+$/.test(parts[parts.length - 1])) {
        parts.pop();
    }
    return parts.join('/');
}