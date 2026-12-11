import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const preferredRegion = 'bom1';

function normalizeAndRewriteT1Url(rawUrl: string): string {
    let normalized = rawUrl
        .trim()
        .replace(/\\\//g, '/')
        .replace(/\\u0026/gi, '&')
        .replace(/&amp;/gi, '&');

    if (/^https?%3A/i.test(normalized)) {
        try {
            normalized = decodeURIComponent(normalized);
        } catch {
            // Keep original string if malformed
        }
    }

    if (/&&pov=/i.test(normalized)) {
        return normalized.replace(
            /&&pov=.*$/i,
            '&&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut='
        );
    }

    if (/&pov=/i.test(normalized)) {
        return normalized.replace(
            /&pov=.*$/i,
            '&pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut='
        );
    }

    return normalized;
}

interface FetchAttemptResult {
    ok: boolean;
    status: number;
    contentType: string;
    buffer?: ArrayBuffer;
    error?: string;
}

async function fetchImageCandidate(
    url: string,
    headers: Record<string, string>
): Promise<FetchAttemptResult> {
    try {
        const res = await fetch(url, {
            method: 'GET',
            headers,
            cache: 'no-store',
            signal: AbortSignal.timeout(12000),
        });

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
                error: `Non-image response (${contentType})`,
            };
        }

        const buffer = await res.arrayBuffer();
        if (buffer.byteLength === 0) {
            return {
                ok: false,
                status: 502,
                contentType,
                error: 'Empty image payload',
            };
        }

        return { ok: true, status: 200, contentType, buffer };
    } catch (err) {
        const message =
            err instanceof Error && err.name === 'TimeoutError'
                ? 'Request timed out'
                : err instanceof Error
                    ? err.message
                    : 'Network error';
        return { ok: false, status: 502, contentType: '', error: message };
    }
}

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        if (!url || typeof url !== 'string') {
            return NextResponse.json({ error: 'Missing image URL', code: 'ERROR' }, { status: 400 });
        }

        const finalUrl = normalizeAndRewriteT1Url(url);
        const candidates: { label: string; target: string; headers: Record<string, string> }[] = [
            // 1. Primary IP-hiding relay (Cloudflare/wsrv.nl edge IP, keeps PNG transparency)
            {
                label: 'wsrv-primary',
                target: `https://wsrv.nl/?url=${encodeURIComponent(finalUrl)}&output=png&n=-1`,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    Accept: 'image/png,image/*,*/*;q=0.8',
                },
            },
        ];

        // 2. Alternate Stellantis IRIS brand host through wsrv.nl (shared COSY-EU backend)
        if (finalUrl.includes('/mediaserver/iris')) {
            try {
                const parsed = new URL(finalUrl);
                const mirrorHost =
                    parsed.hostname === 'www.ramtrucks.com' ? 'www.jeep.com' : 'www.ramtrucks.com';
                const mirrorUrl = `${parsed.protocol}//${mirrorHost}${parsed.pathname}${parsed.search}`;

                candidates.push({
                    label: 'wsrv-mirror',
                    target: `https://wsrv.nl/?url=${encodeURIComponent(mirrorUrl)}&output=png&n=-1`,
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                        Accept: 'image/png,image/*,*/*;q=0.8',
                    },
                });
            } catch {
                // Ignore URL parse error
            }
        }

        // 3. Direct fallback from Vercel bom1
        candidates.push({
            label: 'direct-bom1',
            target: finalUrl,
            headers: {
                'User-Agent':
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                Accept: 'image/avif,image/webp,image/apng,image/png,image/*,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
            },
        });

        let lastStatus = 502;
        let lastError = 'Failed to fetch image';

        for (const candidate of candidates) {
            const result = await fetchImageCandidate(candidate.target, candidate.headers);
            if (result.ok && result.buffer) {
                return new NextResponse(result.buffer, {
                    status: 200,
                    headers: {
                        'Content-Type': result.contentType,
                        'X-Relay-Used': candidate.label,
                    },
                });
            }
            lastStatus = result.status;
            lastError = result.error || lastError;
        }

        const isBlocked = lastStatus === 403 || lastStatus === 429;
        return NextResponse.json(
            {
                error: isBlocked ? `IP Blocked (${lastError})` : lastError,
                code: lastStatus === 404 ? 'NOT_FOUND' : isBlocked ? 'BLOCKED' : 'ERROR',
            },
            { status: lastStatus || 502 }
        );
    } catch {
        return NextResponse.json({ error: 'Invalid request body', code: 'ERROR' }, { status: 400 });
    }
}