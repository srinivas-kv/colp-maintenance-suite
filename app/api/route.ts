import { NextRequest, NextResponse } from 'next/server';
import { rewriteT1Url } from '@/lib/colp-engine';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        if (!url || typeof url !== 'string') {
            return NextResponse.json({ error: 'Missing image URL' }, { status: 400 });
        }

        const finalUrl = rewriteT1Url(url);

        // Single request (no rapid retry loop) to avoid triggering IP blocks
        const res = await fetch(finalUrl, {
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: 'image/avif,image/webp,image/apng,image/png,image/*,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                Referer: 'https://www.ramtrucks.com/',
            },
            cache: 'no-store',
            signal: AbortSignal.timeout(10000),
        });

        if (!res.ok) {
            const reason =
                res.status === 403 || res.status === 429
                    ? `IP Blocked (HTTP ${res.status})`
                    : `HTTP ${res.status} ${res.statusText || ''}`.trim();
            return NextResponse.json({ error: reason }, { status: res.status });
        }

        const contentType = res.headers.get('content-type') || 'image/png';
        if (!contentType.startsWith('image/')) {
            return NextResponse.json(
                { error: `Blocked by site (returned ${contentType} instead of image)` },
                { status: 403 }
            );
        }

        const buffer = await res.arrayBuffer();
        return new NextResponse(buffer, {
            status: 200,
            headers: { 'Content-Type': contentType },
        });
    } catch (err) {
        const message =
            err instanceof Error && err.name === 'TimeoutError'
                ? 'Request timed out (possible IP block)'
                : err instanceof Error
                    ? err.message
                    : 'Network error';
        return NextResponse.json({ error: message }, { status: 502 });
    }
}