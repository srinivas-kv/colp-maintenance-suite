import { NextRequest, NextResponse } from 'next/server';

export const maxDuration = 60;

function rewriteT1Url(rawUrl: string): string {
    // 1. Unescape JSON-style slashes (\/ -> /)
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
        let referer = 'https://www.ramtrucks.com/';
        try {
            const parsed = new URL(finalUrl);
            referer = `${parsed.origin}/`;
        } catch {
            return NextResponse.json({ error: 'Invalid URL format' }, { status: 400 });
        }

        let lastError = 'Failed to fetch image';

        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                const res = await fetch(finalUrl, {
                    headers: {
                        'User-Agent':
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                        Accept: 'image/avif,image/webp,image/apng,image/png,image/*,*/*;q=0.8',
                        'Accept-Language': 'en-US,en;q=0.9',
                        Referer: referer,
                        'Sec-Fetch-Dest': 'image',
                        'Sec-Fetch-Mode': 'no-cors',
                        'Sec-Fetch-Site': 'same-origin',
                    },
                    cache: 'no-store',
                    signal: AbortSignal.timeout(8000),
                });

                if (res.ok) {
                    const contentType = res.headers.get('content-type') || 'image/png';
                    if (!contentType.startsWith('image/')) {
                        lastError = `Blocked by server (returned ${contentType} instead of image)`;
                    } else {
                        const buffer = await res.arrayBuffer();
                        return new NextResponse(buffer, {
                            status: 200,
                            headers: { 'Content-Type': contentType },
                        });
                    }
                } else {
                    lastError = `HTTP ${res.status} ${res.statusText || ''}`.trim();
                }
            } catch (err) {
                if (err instanceof Error && err.name === 'TimeoutError') {
                    lastError = 'Request timed out (blocked by remote server)';
                } else {
                    lastError = err instanceof Error ? err.message : 'Network error';
                }
            }

            if (attempt < 3) {
                await sleep(1000);
            }
        }

        return NextResponse.json({ error: lastError }, { status: 502 });
    } catch {
        return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
}