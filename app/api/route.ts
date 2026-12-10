import { NextRequest, NextResponse } from 'next/server';

function rewriteT1Url(rawUrl: string): string {
    // 1. Unescape JSON-style slashes (\/ -> /) just like PowerShell: $u -replace '\\/','/'
    const normalized = rawUrl.trim().replace(/\\\//g, '/');

    // 2. Replace &&pov=... with exact COLP fronthero parameters
    if (normalized.includes('&&pov=')) {
        return normalized.replace(
            /&&pov=.*$/,
            '&&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut='
        );
    }

    return normalized;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        if (!url || typeof url !== 'string') {
            return NextResponse.json({ error: 'Missing image URL' }, { status: 400 });
        }

        const finalUrl = rewriteT1Url(url);
        let lastError = 'Failed to fetch image';

        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                const res = await fetch(finalUrl, {
                    headers: { 'User-Agent': 'Mozilla/5.0' },
                    cache: 'no-store',
                });

                if (res.ok) {
                    const buffer = await res.arrayBuffer();
                    return new NextResponse(buffer, {
                        status: 200,
                        headers: {
                            'Content-Type': res.headers.get('content-type') || 'image/png',
                        },
                    });
                }
                lastError = `HTTP ${res.status} ${res.statusText}`;
            } catch (err) {
                lastError = err instanceof Error ? err.message : 'Network error';
            }

            if (attempt < 3) {
                await sleep(1500);
            }
        }

        return NextResponse.json({ error: lastError }, { status: 502 });
    } catch {
        return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
}