import { NextRequest, NextResponse } from 'next/server';

function rewriteT1Url(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    const replacement = '&&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut=';

    if (trimmed.includes('&&pov=')) {
        return trimmed.replace(/&&pov=.*$/, replacement);
    }
    if (trimmed.includes('&pov=')) {
        return trimmed.replace(
            /&pov=.*$/,
            '&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut='
        );
    }
    return trimmed;
}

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
        }

        return NextResponse.json({ error: lastError }, { status: 502 });
    } catch {
        return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }
}