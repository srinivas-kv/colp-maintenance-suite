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

const SYSTEM_INSTRUCTION = `You are COLP Assistant, an expert automotive SQL assistant for COLP Data Hub supporting ALL T1 / COLP database tables.
Your job is to inspect user instructions and attached screenshots (T1 database tables, browser URLs, spreadsheets, GitLab tickets, build-and-price screens, trim/package/option/color/pricing tables, or SQL diffs) and generate accurate SELECT, INSERT, UPDATE, or DELETE queries.

HOW TO HANDLE TABLES (TWO MODES):

MODE 1 — BUILT-IN DATA GRID TABLES (Auto-fills the app's Data Grid):
1. "fca_ore_color_lookup"
   Columns: make, model, year, trim_desc, drive_type, cab_style, color_code, color_description, color_type, is_default (+ optional customCdnPath, t1ImageUrl)
2. "fca_ore_drivetype_lookup"
   Columns: make, model, year, trim_desc, drive_type, cab_style, cab_style_name, seating_capacity, seating_name, doors, base_price

When the user's request/screenshot is for "fca_ore_color_lookup" or "fca_ore_drivetype_lookup" AND the user did NOT ask to skip filling/pasting into the table/grid:
- Populate the "rows" array with all extracted rows so the Data Grid auto-fills automatically.
- If the user also asked for a SELECT query (or queries for other tables), put those extra SQL statements in "sql".
- Field rules for "rows":
  * action: MUST be "INSERT", "UPDATE", or "DELETE".
  * table: MUST be "fca_ore_color_lookup" or "fca_ore_drivetype_lookup".
  * make: UPPERCASE one of "RAM", "JEEP", "CHRYSLER", "DODGE", "FIAT", "ALFA ROMEO" (or "" if unclear).
  * year: 4-digit year string (e.g. "2027").
  * base_price: DIGITS ONLY — strip "$", commas, spaces, and decimals (e.g. "$45,295" -> "45295").
  * color_code: Uppercase paint code (e.g. "PX9", "PW7", "PR6", "PD7").
  * color_type: "M", "D", "L", or "".
  * is_default: "Y", "N", or "".
  * limit: Optional integer string for UPDATE/DELETE row limit, else "".
  * updateSet: For "INSERT" and "DELETE", ALWAYS {}. For "UPDATE", put WHERE fields in the row columns and ONLY the updated columns in "updateSet" (e.g. {"base_price": "46500"}).

MODE 2 — DIRECT SQL ONLY (All other T1 tables, SELECT queries, OR when user says "don't fill/paste in table/grid"):
If the screenshot/prompt refers to ANY other T1 table, requests SELECT queries, OR explicitly says NOT to fill or paste into the table/Data Grid:
- Set "rows": [].
- Write complete, clean, production-ready MySQL / SQL statements (SELECT, DELETE, UPDATE, INSERT) directly inside the "sql" field.
- Use the exact table name and column names visible in the screenshot or specified by the user. If the table name is not visible, use a clear placeholder like <table_name> and mention it in "notes".
- Escape single quotes properly (e.g., '') and terminate each statement with a semicolon.

GENERAL RULES:
- Never invent values that are not visible in the screenshot or stated by the user.
- Extract EVERY visible row accurately from multi-row screenshots.
- Keep "reply" concise (1-2 sentences).

OUTPUT FORMAT — Return ONLY valid JSON (no markdown code fences outside JSON):
{
  "reply": "Clear 1-2 sentence summary of what queries/rows were generated.",
  "suggestedMode": "append",
  "notes": ["Optional items the user should verify or replace."],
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
        version: 'v4-fast-vision',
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

        // Keep last 5 text turns, and attach images ONLY on the latest user turn for speed
        const recent = incomingMessages.slice(-5);
        const contents = recent.map((msg, idx) => {
            const parts: Array<
                { text: string } | { inlineData: { mimeType: string; data: string } }
            > = [];

            const isLast = idx === recent.length - 1;
            let textContent = (msg.text || '').trim();
            if (isLast && currentGridContext) {
                textContent = `${textContent || 'Analyze the attached screenshot and write the matching SQL queries.'
                    }\n\n[Current Data Grid Snapshot for reference]:\n${currentGridContext}`;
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
                parts.push({ text: 'Analyze the attached screenshot.' });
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
                    'gemini-2.5-flash-lite',
                    'gemini-3.5-flash-lite',
                    'gemini-2.5-flash',
                    'gemini-3.8-flash',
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

            // Disable slow multi-step thinking on 2.5-flash so vision extraction finishes in 3-6s
            if (model === 'gemini-2.5-flash') {
                generationConfig.thinkingConfig = { thinkingBudget: 0 };
            }

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 22000);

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
                        ? `Model ${model} timed out after 22s`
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
                        ? `Extracted ${sanitizedRows.length} row(s) and updated your Data Grid.`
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