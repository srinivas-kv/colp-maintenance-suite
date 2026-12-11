import { NextRequest, NextResponse } from 'next/server';
import { rewriteT1Url } from '@/lib/colp-engine';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const preferredRegion = 'bom1';

interface CookieSession {
    cookieHeader: string;
    expiresAt: number;
}

const sessionCache = new Map<string, CookieSession>();
const SESSION_TTL_MS = 10 * 60 * 1000;

function extractCookies(headers: Headers): string {
    const extended = headers as unknown as { getSetCookie?: () => string[] };
    const rawList =
        typeof extended.getSetCookie === 'function'
            ? extended.getSetCookie()
            : headers.get('set-cookie')
                ? [headers.get('set-cookie') as string]
                : [];

    return rawList
        .map((entry) => entry.split(';')[0]?.trim())
        .filter(Boolean)
        .join('; ');
}

async function getWarmedCookie(origin: string): Promise<string> {
    const cached = sessionCache.get(origin);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.cookieHeader;
    }

    try {
        const warmRes = await fetch(`${origin}/`, {
            method: 'GET',
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
            },
            cache: 'no-store',
            signal: AbortSignal.timeout(7000),
        });

        const cookieHeader = extractCookies(warmRes.headers);
        if (cookieHeader) {
            sessionCache.set(origin, {
                cookieHeader,
                expiresAt: Date.now() + SESSION_TTL_MS,
            });
        }
        return cookieHeader;
    } catch {
        return '';
    }
}

async function attemptImageFetch(targetUrl: string): Promise<{
    ok: boolean;
    status: number;
    contentType: string;
    buffer?: ArrayBuffer;
    error?: string;
}> {
    const parsed = new URL(targetUrl);
    const cookieHeader = await getWarmedCookie(parsed.origin);

    const headers: Record<string, string> = {
        'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/apng,image/png,image/*,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: `${parsed.origin}/`,
    };

    if (cookieHeader) {
        headers.Cookie = cookieHeader;
    }

    const res = await fetch(targetUrl, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(10000),
    });

    const freshCookies = extractCookies(res.headers);
    if (freshCookies) {
        sessionCache.set(parsed.origin, {
            cookieHeader: freshCookies,
            expiresAt: Date.now() + SESSION_TTL_MS,
        });
    }

    if (!res.ok) {
        return {
            ok: false,
            status: res.status,
            contentType: res.headers.get('content-type') || '',
            error: `HTTP ${res.status} ${res.statusText || ''}`.trim(),
        };
    }

    const contentType = res.headers.get('content-type') || 'image/png';
    if (!contentType.startsWith('image/')) {
        return {
            ok: false,
            status: 403,
            contentType,
            error: `Blocked by site (returned ${contentType} instead of image)`,
        };
    }

    const buffer = await res.arrayBuffer();
    return { ok: true, status: 200, contentType, buffer };
}

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        if (!url || typeof url !== 'string') {
            return NextResponse.json({ error: 'Missing image URL' }, { status: 400 });
        }

        const finalUrl = rewriteT1Url(url);
        const primary = await attemptImageFetch(finalUrl);

        if (primary.ok && primary.buffer) {
            return new NextResponse(primary.buffer, {
                status: 200,
                headers: { 'Content-Type': primary.contentType },
            });
        }

        // Fallback: Stellantis IRIS serves all brand COSY-EU hashes from the same shared backend
        if (finalUrl.includes('/mediaserver/iris')) {
            const parsed = new URL(finalUrl);
            const fallbackHost =
                parsed.hostname === 'www.ramtrucks.com' ? 'www.jeep.com' : 'www.ramtrucks.com';
            const mirrorUrl = `${parsed.protocol}//${fallbackHost}${parsed.pathname}${parsed.search}`;

            const secondary = await attemptImageFetch(mirrorUrl);
            if (secondary.ok && secondary.buffer) {
                return new NextResponse(secondary.buffer, {
                    status: 200,
                    headers: { 'Content-Type': secondary.contentType },
                });
            }
        }

        const isBlocked = primary.status === 403 || primary.status === 429;
        return NextResponse.json(
            {
                error: isBlocked ? `IP Blocked (${primary.error})` : primary.error || 'Failed to fetch image',
                code: primary.status === 404 ? 'NOT_FOUND' : isBlocked ? 'BLOCKED' : 'ERROR',
            },
            { status: primary.status || 502 }
        );
    } catch (err) {
        const message =
            err instanceof Error && err.name === 'TimeoutError'
                ? 'Request timed out'
                : err instanceof Error
                    ? err.message
                    : 'Network error';
        return NextResponse.json({ error: message, code: 'ERROR' }, { status: 502 });
    }
}