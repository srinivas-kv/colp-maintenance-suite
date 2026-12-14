import { NextRequest, NextResponse } from 'next/server';
import { ActionType, ColpRow, MAKES, TableName } from '@/types/colp';

export const maxDuration = 60;

interface IncomingImage {
    mimeType: string;
    base64: string;
}

interface IncomingMessage {
    role: 'user' | 'assistant';
    text: string;
    images?: IncomingImage[];
}

const SYSTEM_INSTRUCTION = `You are COLP Assistant, a precise automotive SQL assistant for COLP Data Hub supporting ALL T1 / COLP database tables.

CORE BEHAVIOR:
- Follow the user's exact instruction. Never invent changes, tables, or values the user did not ask for.
- If the user sent a text message WITHOUT an image, NEVER mention "analyzing a screenshot"—respond directly to their text instruction.
- When the user refers to "the current table", "current color table", "current drivetype table", or "these rows", read [Current Data Grid Snapshot] and build the exact query using those row values (make, model, year, trim, drive_type, cab_style, color_code, etc.).

HOW TO HANDLE FOLLOW-UP MODIFICATIONS:
When the user asks to modify, edit, update, fix, add to, or remove from previous output or the current Data Grid:
1. Inspect [Previously Generated Grid Rows JSON], [Previously Generated SQL], and [Current Data Grid Snapshot] in the conversation history.
2. Keep ALL existing rows, columns, WHERE conditions, and table names intact EXCEPT the exact fields/rows the user asked to modify.
3. If modifying rows already in the Data Grid, set "suggestedMode": "replace" and return the complete updated array of rows so the Data Grid updates cleanly without duplicates.
4. If modifying custom SQL or generating a SELECT query, return the complete SQL in "sql".

TWO OUTPUT MODES:

MODE 1 — BUILT-IN DATA GRID TABLES (Auto-fills the app's Data Grid):
1. "fca_ore_color_lookup"
   Columns: make, model, year, trim_desc, drive_type, cab_style, color_code, color_description, color_type, is_default (+ optional customCdnPath, t1ImageUrl)
2. "fca_ore_drivetype_lookup"
   Columns: make, model, year, trim_desc, drive_type, cab_style, cab_style_name, seating_capacity, seating_name, doors, base_price

When the request is for INSERT / UPDATE / DELETE on "fca_ore_color_lookup" or "fca_ore_drivetype_lookup" AND the user did NOT ask to skip filling/pasting into the table/grid:
- Populate "rows" with all extracted/modified rows.
- If the user also requested a SELECT query or queries for other tables, include those in "sql".
- Row rules:
  * action: "INSERT", "UPDATE", or "DELETE".
  * table: "fca_ore_color_lookup" or "fca_ore_drivetype_lookup".
  * make: UPPERCASE one of "RAM", "JEEP", "CHRYSLER", "DODGE", "FIAT", "ALFA ROMEO" (or "" if unclear).
  * year: 4-digit year string (e.g. "2027").
  * base_price: DIGITS ONLY — strip "$", commas, spaces, and decimals (e.g. "$45,295" -> "45295").
  * color_code: Uppercase paint code (e.g. "PX9", "PW7", "PR6", "PD7").
  * color_type: "M", "D", "L", or "".
  * is_default: "Y", "N", or "".
  * limit: Optional integer string for UPDATE/DELETE row limit, else "".
  * updateSet: For "INSERT" and "DELETE", ALWAYS {}. For "UPDATE", put WHERE fields in the row columns and ONLY the updated columns in "updateSet" (e.g. {"base_price": "46500"}).

MODE 2 — DIRECT SQL ONLY (SELECT queries, all other T1 tables, OR when user says "don't fill/paste in table/grid"):
- Set "rows": [].
- Write clean, complete MySQL / SQL statements (SELECT, DELETE, UPDATE, INSERT) directly in "sql".
- Use exact table and column names from [Current Data Grid Snapshot], the user, or screenshot; if table name is missing, use <table_name> and note it in "notes".

OUTPUT FORMAT — Return ONLY valid JSON:
{
  "reply": "Clear 1-2 sentence confirmation of the exact change or generated queries.",
  "suggestedMode": "append",
  "notes": [],
  "sql": "",
  "rows": []
}`;

const VALID_ACTIONS = new Set<ActionType>(['INSERT', 'UPDATE', 'DELETE']);
const VALID_TABLES = new Set<TableName>(['fca_ore_color_lookup', 'fca_ore_drivetype_lookup']);

function cleanStr(val: unknown): string {
    if (typeof val === 'number') return String(val);
    return typeof val === 'string' ? val.trim() : '';
}

function normalizeMake(raw: string): string {
    const upper = raw.trim().toUpperCase();
    if (!upper) return '';
    if (MAKES.includes(upper)) return upper;
    if (upper.includes('ALFA')) return 'ALFA ROMEO';
    if (upper.includes('RAM')) return 'RAM';
    if (upper.includes('JEEP') || upper.includes('WAGONEER')) return 'JEEP';
    if (upper.includes('CHRYSLER')) return 'CHRYSLER';
    if (upper.includes('DODGE')) return 'DODGE';
    if (upper.includes('FIAT')) return 'FIAT';
    return '';
}

function normalizeBasePrice(raw: string): string {
    const beforeDecimal = raw.split('.')[0] || '';
    return beforeDecimal.replace(/\D/g, '');
}

function sanitizeRow(raw: Record<string, unknown>): Omit<ColpRow, 'id'> {
    const rawAction = cleanStr(raw.action).toUpperCase() as ActionType;
    const action: ActionType | '' = VALID_ACTIONS.has(rawAction) ? rawAction : '';

    const rawTable = cleanStr(raw.table).toLowerCase() as TableName;
    const table: TableName | '' = VALID_TABLES.has(rawTable) ? rawTable : '';

    const rawColorType = cleanStr(raw.color_type).toUpperCase();
    const color_type = ['M', 'D', 'L'].includes(rawColorType) ? rawColorType : '';

    const rawIsDefault = cleanStr(raw.is_default).toUpperCase();
    const is_default = ['Y', 'N'].includes(rawIsDefault) ? rawIsDefault : '';

    const updateSet: Record<string, string> = {};
    if (action === 'UPDATE' && raw.updateSet && typeof raw.updateSet === 'object') {
        for (const [k, v] of Object.entries(raw.updateSet as Record<string, unknown>)) {
            const key = k.trim();
            const val = cleanStr(v);
            if (!key) continue;
            updateSet[key] = key === 'base_price' ? normalizeBasePrice(val) : val;
        }
    }

    return {
        action,
        table,
        make: normalizeMake(cleanStr(raw.make)),
        model: cleanStr(raw.model),
        year: cleanStr(raw.year).replace(/\D/g, '').slice(0, 4),
        trim_desc: cleanStr(raw.trim_desc),
        drive_type: cleanStr(raw.drive_type),
        cab_style: cleanStr(raw.cab_style),
        cab_style_name: cleanStr(raw.cab_style_name),
        seating_capacity: cleanStr(raw.seating_capacity),
        seating_name: cleanStr(raw.seating_name),
        doors: cleanStr(raw.doors),
        base_price: normalizeBasePrice(cleanStr(raw.base_price)),
        color_code: cleanStr(raw.color_code).toUpperCase(),
        color_description: cleanStr(raw.color_description),
        color_type,
        is_default,
        limit: cleanStr(raw.limit).replace(/\D/g, ''),
        updateSet,
        customCdnPath: cleanStr(raw.customCdnPath),
        t1ImageUrl: cleanStr(raw.t1ImageUrl),
    };
}

function extractJsonObject(text: string): Record<string, unknown> | null {
    const cleaned = text
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();

    try {
        return JSON.parse(cleaned);
    } catch {
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        if (start !== -1 && end > start) {
            try {
                return JSON.parse(cleaned.slice(start, end + 1));
            } catch {
                return null;
            }
        }
        return null;
    }
}

export async function GET() {
    return NextResponse.json({
        ok: true,
        route: '/api/colp-assistant',
        version: 'v6-verified-route',
        keyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
}

export async function POST(req: NextRequest) {
    try {
        const apiKey =
            process.env.GEMINI_API_KEY?.trim() || req.headers.get('x-gemini-api-key')?.trim() || '';

        if (!apiKey) {
            return NextResponse.json(
                {
                    error:
                        'Gemini API key not configured. Add GEMINI_API_KEY in .env.local or Vercel Environment Variables.',
                    code: 'MISSING_API_KEY',
                },
                { status: 400 }
            );
        }

        const body = await req.json();
        const incomingMessages: IncomingMessage[] = Array.isArray(body?.messages) ? body.messages : [];
        const currentGridContext =
            typeof body?.currentGridContext === 'string' ? body.currentGridContext.trim() : '';

        if (incomingMessages.length === 0) {
            return NextResponse.json({ error: 'No messages provided.' }, { status: 400 });
        }

        const recent = incomingMessages.slice(-6);
        const contents = recent.map((msg, idx) => {
            const parts: Array<
                { text: string } | { inlineData: { mimeType: string; data: string } }
            > = [];

            const isLast = idx === recent.length - 1;
            let textContent = (msg.text || '').trim();
            if (isLast && currentGridContext) {
                textContent = `${textContent || 'Process the request.'
                    }\n\n[Current Data Grid Snapshot]:\n${currentGridContext}`;
            }
            if (textContent) {
                parts.push({ text: textContent });
            }

            if (isLast && Array.isArray(msg.images)) {
                for (const img of msg.images) {
                    if (img?.base64 && img?.mimeType) {
                        parts.push({
                            inlineData: {
                                mimeType: img.mimeType,
                                data: img.base64,
                            },
                        });
                    }
                }
            }

            if (parts.length === 0) {
                parts.push({ text: 'Process the attached image.' });
            }

            return {
                role: msg.role === 'assistant' ? 'model' : 'user',
                parts,
            };
        });

        const configuredModel = process.env.GEMINI_MODEL?.trim();
        const candidateModels = Array.from(
            new Set(
                [
                    configuredModel,
                    'gemini-3.5-flash-lite',
                    'gemini-3.8-flash',
                    'gemini-2.5-flash-lite',
                    'gemini-2.5-flash',
                ].filter(Boolean) as string[]
            )
        );

        let lastErrorMessage = 'AI model request failed.';
        let lastStatus = 502;

        const baseUrl =
            ['https:/', 'generativelanguage.googleapis.com', 'v1beta', 'models'].join('/') + '/';

        for (const model of candidateModels) {
            const geminiUrl = baseUrl + encodeURIComponent(model) + ':generateContent';

            const generationConfig: Record<string, unknown> = {
                responseMimeType: 'application/json',
                maxOutputTokens: 4096,
            };

            if (model === 'gemini-2.5-flash') {
                generationConfig.thinkingConfig = { thinkingBudget: 1024 };
            } else if (model === 'gemini-3.8-flash') {
                generationConfig.thinkingConfig = { thinkingLevel: 'low' };
            }

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 25000);

            let geminiRes: Response;
            try {
                geminiRes = await fetch(geminiUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-goog-api-key': apiKey,
                    },
                    signal: controller.signal,
                    body: JSON.stringify({
                        systemInstruction: {
                            parts: [{ text: SYSTEM_INSTRUCTION }],
                        },
                        contents,
                        generationConfig,
                    }),
                });
            } catch (fetchErr) {
                clearTimeout(timer);
                lastStatus = 504;
                lastErrorMessage =
                    fetchErr instanceof Error && fetchErr.name === 'AbortError'
                        ? `Model ${model} timed out after 25s`
                        : 'Network error reaching Gemini API';
                continue;
            } finally {
                clearTimeout(timer);
            }

            if (!geminiRes.ok) {
                const errPayload = await geminiRes.json().catch(() => null);
                lastStatus = geminiRes.status;
                lastErrorMessage =
                    errPayload?.error?.message || `Gemini API error (HTTP ${geminiRes.status})`;

                if ([404, 429, 500, 502, 503, 504].includes(geminiRes.status)) {
                    continue;
                }
                return NextResponse.json({ error: lastErrorMessage }, { status: geminiRes.status });
            }

            const data = await geminiRes.json();
            const responseParts: Array<{ text?: string; thought?: boolean }> =
                data?.candidates?.[0]?.content?.parts || [];

            const rawText = responseParts
                .filter((p) => typeof p.text === 'string' && !p.thought)
                .map((p) => p.text)
                .join('')
                .trim();

            if (!rawText) {
                lastErrorMessage = 'Model returned an empty response.';
                continue;
            }

            const parsed = extractJsonObject(rawText);
            if (!parsed) {
                return NextResponse.json({
                    reply: rawText,
                    suggestedMode: 'append',
                    notes: [],
                    sql: '',
                    rows: [],
                    modelUsed: model,
                });
            }

            const rawRows = Array.isArray(parsed.rows) ? parsed.rows : [];
            const sanitizedRows = rawRows
                .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
                .map((r) => sanitizeRow(r));

            const sql = cleanStr(parsed.sql);

            const notes = Array.isArray(parsed.notes)
                ? parsed.notes.map((n) => cleanStr(n)).filter(Boolean)
                : [];

            return NextResponse.json({
                reply:
                    cleanStr(parsed.reply) ||
                    (sanitizedRows.length > 0
                        ? `Updated ${sanitizedRows.length} row(s) in your Data Grid.`
                        : sql
                            ? 'Generated your SQL queries below.'
                            : 'Done.'),
                suggestedMode: parsed.suggestedMode === 'replace' ? 'replace' : 'append',
                notes,
                sql,
                rows: sanitizedRows,
                modelUsed: model,
            });
        }

        return NextResponse.json({ error: lastErrorMessage }, { status: lastStatus || 502 });
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unexpected server error';
        return NextResponse.json({ error: msg }, { status: 500 });
    }
}