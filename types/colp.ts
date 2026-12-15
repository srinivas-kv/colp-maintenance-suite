export type TableName = 'fca_ore_color_lookup' | 'fca_ore_drivetype_lookup';
export type ActionType = 'INSERT' | 'UPDATE' | 'DELETE';
export type ActiveTab = 'entry' | 'structure' | 'sql' | 'images' | 'color_codes' | 'history';

export interface ColorCodeRow {
    id: string;
    colorName: string;
    imageUrl: string;
}

export interface ColpRow {
    id: string;
    action: ActionType | '';
    table: TableName | '';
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
    updateSet: Record<string, string>;
    t1ImageUrl: string;
    customCdnPath?: string;
    imageOnly?: boolean;
}

export interface HistoryBatch {
    id: string;
    title?: string;
    authorName?: string;
    ticketLinks?: string[];
    savedAt: string;
    reason: 'Reset All' | 'Manual Save';
    rowCount: number;
    imageCount: number;
    sql: string;
    rows: ColpRow[];
}

export interface AssistantAttachment {
    id: string;
    name: string;
    mimeType: string;
    base64: string;
    previewUrl: string;
}

export interface AssistantChatMessage {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    timestamp: string;
    images?: AssistantAttachment[];
    rows?: ColpRow[];
    sql?: string;
    notes?: string[];
    modelUsed?: string;
    appliedMode?: 'append' | 'replace' | null;
    error?: boolean;
}

export const MAKES = ['RAM', 'JEEP', 'CHRYSLER', 'DODGE', 'FIAT', 'ALFA ROMEO'];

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

export const GRID_COLS: { key: keyof ColpRow; label: string; width: string; pxWidth: number }[] = [
    { key: 'action', label: 'Action', width: 'min-w-[120px] w-[120px]', pxWidth: 120 },
    { key: 'table', label: 'Table', width: 'min-w-[230px] w-[230px]', pxWidth: 230 },
    { key: 'make', label: 'Make', width: 'min-w-[140px] w-[140px]', pxWidth: 140 },
    { key: 'model', label: 'Model', width: 'min-w-[160px] w-[160px]', pxWidth: 160 },
    { key: 'year', label: 'Year', width: 'min-w-[85px] w-[85px]', pxWidth: 85 },
    { key: 'trim_desc', label: 'Trim', width: 'min-w-[180px] w-[180px]', pxWidth: 180 },
    { key: 'drive_type', label: 'Drive Type', width: 'min-w-[115px] w-[115px]', pxWidth: 115 },
    { key: 'cab_style', label: 'Cab Style', width: 'min-w-[190px] w-[190px]', pxWidth: 190 },
    { key: 'cab_style_name', label: 'Cab Style Name', width: 'min-w-[160px] w-[160px]', pxWidth: 160 },
    { key: 'seating_capacity', label: 'Seating Capacity', width: 'min-w-[155px] w-[155px]', pxWidth: 155 },
    { key: 'seating_name', label: 'Seating Name', width: 'min-w-[140px] w-[140px]', pxWidth: 140 },
    { key: 'doors', label: 'Doors', width: 'min-w-[85px] w-[85px]', pxWidth: 85 },
    { key: 'base_price', label: 'Base Price', width: 'min-w-[120px] w-[120px]', pxWidth: 120 },
    { key: 'color_code', label: 'Color Code', width: 'min-w-[115px] w-[115px]', pxWidth: 115 },
    { key: 'color_description', label: 'Color Description', width: 'min-w-[230px] w-[230px]', pxWidth: 230 },
    { key: 'color_type', label: 'Color Type', width: 'min-w-[105px] w-[105px]', pxWidth: 105 },
    { key: 'is_default', label: 'Is Default', width: 'min-w-[105px] w-[105px]', pxWidth: 105 },
    { key: 'limit', label: 'Limit', width: 'min-w-[80px] w-[80px]', pxWidth: 80 },
    { key: 'customCdnPath', label: 'CDN Path', width: 'min-w-[360px] w-[360px]', pxWidth: 360 },
    { key: 't1ImageUrl', label: 'T1 Image URL', width: 'min-w-[300px] w-[300px]', pxWidth: 300 },
];