import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

const PS_USER_AGENT =
    'Mozilla/5.0 (Windows NT; Windows NT 10.0; en-US) WindowsPowerShell/5.1.19041.4522';

async function fetchEdgeCandidate(targetUrl: string) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
        const res = await fetch(targetUrl, {
            method: 'GET',
            headers: {
                'User-Agent': PS_USER_AGENT,
                Accept: '*/*',
            },
            cache: 'no-store',
            signal: controller.signal,
        });

        const contentType = res.headers.get('content-type') || '';
        if (!res.ok) {
            return { ok: false, status: res.status, contentType, error: `HTTP ${res.status}` };
        }

        const buffer = await res.arrayBuffer();
        if (!contentType.startsWith('image/') || buffer.byteLength === 0) {
            return { ok: false, status: 403, contentType, error: `Non-image (${contentType})` };
        }

        return { ok: true, status: 200, contentType, buffer };
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Edge fetch error';
        return { ok: false, status: 502, contentType: '', error: msg };
    } finally {
        clearTimeout(timer);
    }
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const rewrittenUrl = typeof body?.url === 'string' ? body.url.trim() : '';
        const rawUrl = typeof body?.rawUrl === 'string' ? body.rawUrl.trim() : '';

        if (!rewrittenUrl && !rawUrl) {
            return NextResponse.json({ error: 'Missing URL', code: 'ERROR' }, { status: 400 });
        }

        const candidates = [rewrittenUrl, rawUrl].filter(
            (u, idx, arr) => u !== '' && arr.indexOf(u) === idx
        );

        let lastStatus = 502;
        let lastError = 'Edge fetch failed';

        for (const candidate of candidates) {
            const result = await fetchEdgeCandidate(candidate);
            if (result.ok && result.buffer) {
                return new NextResponse(result.buffer, {
                    status: 200,
                    headers: {
                        'Content-Type': result.contentType,
                        'X-Strategy-Used': 'vercel-edge',
                    },
                });
            }
            lastStatus = result.status;
            lastError = result.error || `HTTP ${result.status}`;
        }

        const isBlocked = lastStatus === 403 || lastStatus === 429;
        return NextResponse.json(
            {
                error: `edge:${lastError}`,
                code: lastStatus === 404 ? 'NOT_FOUND' : isBlocked ? 'BLOCKED' : 'ERROR',
            },
            { status: lastStatus || 502 }
        );
    } catch {
        return NextResponse.json({ error: 'Invalid request body', code: 'ERROR' }, { status: 400 });
    }
}