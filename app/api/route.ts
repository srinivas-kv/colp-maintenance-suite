import { NextRequest, NextResponse } from 'next/server';

function normalizeT1Url(rawUrl: string): string {
    const cleaned = rawUrl.replace(/\\\//g, '/').trim();
    if (cleaned.includes('&&pov=')) {
        return cleaned.replace(
            /&&pov=.*$/,
            '&&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut='
        );
    }
    return cleaned;
}

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        if (!url || typeof url !== 'string') {
            return NextResponse.json({ error: 'Missing image URL' }, { status: 400 });
        }

        const targetUrl = normalizeT1Url(url);
        let lastError = 'Unknown error';

        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                const res = await fetch(targetUrl, { cache: 'no-store' });
                if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);

                const arrayBuffer = await res.arrayBuffer();
                return new NextResponse(arrayBuffer, {
                    status: 200,
                    headers: {
                        'Content-Type': res.headers.get('content-type') || 'image/png',
                        'X-Resolved-Url': targetUrl,
                    },
                });
            } catch (err) {
                lastError = err instanceof Error ? err.message : String(err);
                if (attempt < 3) await new Promise((r) => setTimeout(r, 1500));
            }
        }

        return NextResponse.json({ error: lastError }, { status: 502 });
    } catch (err) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Proxy error' },
            { status: 500 }
        );
    }
}