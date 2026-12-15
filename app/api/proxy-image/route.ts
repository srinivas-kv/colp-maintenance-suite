import { NextRequest, NextResponse } from 'next/server';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

export const maxDuration = 60;
export const preferredRegion = 'bom1';

const PS_USER_AGENT =
    'Mozilla/5.0 (Windows NT; Windows NT 10.0; en-US) WindowsPowerShell/5.1.19041.4522';

const keepAliveHttpAgent = new http.Agent({
    keepAlive: true,
    keepAliveMsecs: 15000,
    maxSockets: 64,
    maxFreeSockets: 32,
});

const keepAliveHttpsAgent = new https.Agent({
    keepAlive: true,
    keepAliveMsecs: 15000,
    maxSockets: 64,
    maxFreeSockets: 32,
    minVersion: 'TLSv1.2',
    maxVersion: 'TLSv1.2',
});

// Lightweight in-memory LRU cache for identical T1 URLs within a warm instance
const MAX_CACHE_ENTRIES = 150;
const imageCache = new Map<string, { buffer: Buffer; contentType: string; strategy: string }>();

function getCachedImage(key: string) {
    const hit = imageCache.get(key);
    if (!hit) return null;
    // Refresh LRU order
    imageCache.delete(key);
    imageCache.set(key, hit);
    return hit;
}

function setCachedImage(key: string, value: { buffer: Buffer; contentType: string; strategy: string }) {
    if (imageCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = imageCache.keys().next().value;
        if (oldestKey) imageCache.delete(oldestKey);
    }
    imageCache.set(key, value);
}

interface FetchResult {
    ok: boolean;
    status: number;
    contentType: string;
    buffer?: Buffer;
    error?: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function isRetryableStatus(status: number): boolean {
    return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function cleanRawUrl(rawUrl: string): string {
    let normalized = rawUrl
        .trim()
        .replace(/\\\//g, '/')
        .replace(/\\u0026/gi, '&')
        .replace(/&amp;/gi, '&');

    if (/^https?%3A/i.test(normalized)) {
        try {
            normalized = decodeURIComponent(normalized);
        } catch {
            // Keep original if malformed
        }
    }
    return normalized;
}

function rewriteT1Url(rawUrl: string): string {
    const normalized = cleanRawUrl(rawUrl);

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

function fetchViaHttp1Once(
    targetUrlStr: string,
    proxyUrlStr?: string,
    redirectsLeft = 5,
    timeoutMs = 14000
): Promise<FetchResult> {
    return new Promise((resolve) => {
        let settled = false;
        const finish = (result: FetchResult) => {
            if (settled) return;
            settled = true;
            resolve(result);
        };

        let targetUrl: URL;
        try {
            targetUrl = new URL(targetUrlStr);
        } catch {
            finish({ ok: false, status: 400, contentType: '', error: 'Invalid URL' });
            return;
        }

        const headers: Record<string, string> = {
            'User-Agent': PS_USER_AGENT,
            Accept: 'image/png,image/*,*/*;q=0.8',
            Connection: proxyUrlStr ? 'close' : 'keep-alive',
        };

        const handleResponse = (res: http.IncomingMessage) => {
            const status = res.statusCode || 500;
            const statusText = res.statusMessage || '';

            if (
                [301, 302, 303, 307, 308].includes(status) &&
                res.headers.location &&
                redirectsLeft > 0
            ) {
                res.resume();
                const nextUrl = new URL(res.headers.location, targetUrl).toString();
                fetchViaHttp1Once(nextUrl, proxyUrlStr, redirectsLeft - 1, timeoutMs).then(finish);
                return;
            }

            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
                const buffer = Buffer.concat(chunks);
                const contentType = res.headers['content-type'] || 'application/octet-stream';

                if (status < 200 || status >= 300) {
                    finish({
                        ok: false,
                        status,
                        contentType,
                        error: `HTTP ${status} ${statusText}`.trim(),
                    });
                    return;
                }

                if (!contentType.startsWith('image/') || buffer.byteLength === 0) {
                    finish({
                        ok: false,
                        status: 403,
                        contentType,
                        error: `Non-image (${contentType})`,
                    });
                    return;
                }

                finish({ ok: true, status: 200, contentType, buffer });
            });
            res.on('error', (err) => {
                finish({ ok: false, status: 502, contentType: '', error: err.message });
            });
        };

        if (proxyUrlStr) {
            let proxyUrl: URL;
            try {
                proxyUrl = new URL(proxyUrlStr);
            } catch {
                finish({ ok: false, status: 500, contentType: '', error: 'Invalid UPSTREAM_PROXY_URL' });
                return;
            }

            const targetPort = Number(targetUrl.port) || 443;
            const connectHeaders: Record<string, string> = {
                Host: `${targetUrl.hostname}:${targetPort}`,
            };

            if (proxyUrl.username || proxyUrl.password) {
                const auth = Buffer.from(
                    `${decodeURIComponent(proxyUrl.username)}:${decodeURIComponent(proxyUrl.password)}`
                ).toString('base64');
                connectHeaders['Proxy-Authorization'] = `Basic ${auth}`;
            }

            const connectReq = http.request({
                host: proxyUrl.hostname,
                port: Number(proxyUrl.port) || 8080,
                method: 'CONNECT',
                path: `${targetUrl.hostname}:${targetPort}`,
                headers: connectHeaders,
                timeout: timeoutMs,
            });

            connectReq.on('connect', (proxyRes, socket) => {
                if (proxyRes.statusCode !== 200) {
                    socket.destroy();
                    finish({
                        ok: false,
                        status: proxyRes.statusCode || 502,
                        contentType: '',
                        error: `Proxy HTTP ${proxyRes.statusCode}`,
                    });
                    return;
                }

                const tlsSocket = tls.connect({
                    socket,
                    servername: targetUrl.hostname,
                    minVersion: 'TLSv1.2',
                    maxVersion: 'TLSv1.2',
                });

                const req = https.request(
                    {
                        hostname: targetUrl.hostname,
                        port: targetPort,
                        path: `${targetUrl.pathname}${targetUrl.search}`,
                        method: 'GET',
                        headers,
                        createConnection: () => tlsSocket,
                        timeout: timeoutMs,
                    },
                    handleResponse
                );

                req.on('timeout', () => {
                    req.destroy();
                    tlsSocket.destroy();
                    finish({ ok: false, status: 504, contentType: '', error: 'Timeout' });
                });
                req.on('error', (err) => {
                    tlsSocket.destroy();
                    finish({ ok: false, status: 502, contentType: '', error: err.message });
                });
                req.end();
            });

            connectReq.on('timeout', () => {
                connectReq.destroy();
                finish({ ok: false, status: 504, contentType: '', error: 'Proxy timeout' });
            });
            connectReq.on('error', (err) => {
                finish({ ok: false, status: 502, contentType: '', error: err.message });
            });
            connectReq.end();
            return;
        }

        const isHttp = targetUrl.protocol === 'http:';
        const req = isHttp
            ? http.request(
                {
                    hostname: targetUrl.hostname,
                    port: targetUrl.port || 80,
                    path: `${targetUrl.pathname}${targetUrl.search}`,
                    method: 'GET',
                    headers,
                    agent: keepAliveHttpAgent,
                    timeout: timeoutMs,
                },
                handleResponse
            )
            : https.request(
                {
                    hostname: targetUrl.hostname,
                    port: targetUrl.port || 443,
                    path: `${targetUrl.pathname}${targetUrl.search}`,
                    method: 'GET',
                    headers,
                    agent: keepAliveHttpsAgent,
                    timeout: timeoutMs,
                },
                handleResponse
            );

        req.on('timeout', () => {
            req.destroy();
            finish({ ok: false, status: 504, contentType: '', error: 'Timeout' });
        });
        req.on('error', (err) => {
            finish({ ok: false, status: 502, contentType: '', error: err.message });
        });
        req.end();
    });
}

async function fetchViaHttp1WithRetry(
    targetUrlStr: string,
    proxyUrlStr?: string,
    maxAttempts = 3
): Promise<FetchResult> {
    let lastRes: FetchResult = { ok: false, status: 502, contentType: '', error: 'Failed' };

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        lastRes = await fetchViaHttp1Once(targetUrlStr, proxyUrlStr);
        if (lastRes.ok) return lastRes;
        if (!isRetryableStatus(lastRes.status) || attempt === maxAttempts) {
            return lastRes;
        }
        await sleep(attempt * 350 + Math.floor(Math.random() * 200));
    }

    return lastRes;
}

async function fetchViaExternalRelay(relayUrl: string, maxAttempts = 2): Promise<FetchResult> {
    let lastRes: FetchResult = { ok: false, status: 502, contentType: '', error: 'Relay error' };

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 16000);
        try {
            const res = await fetch(relayUrl, {
                method: 'GET',
                headers: { Accept: 'image/png,image/*,*/*;q=0.8' },
                cache: 'no-store',
                signal: controller.signal,
            });

            const contentType = res.headers.get('content-type') || '';
            if (!res.ok) {
                lastRes = { ok: false, status: res.status, contentType, error: `HTTP ${res.status}` };
            } else {
                const arr = await res.arrayBuffer();
                if (!contentType.startsWith('image/') || arr.byteLength === 0) {
                    lastRes = { ok: false, status: 403, contentType, error: `Non-image (${contentType})` };
                } else {
                    return { ok: true, status: 200, contentType, buffer: Buffer.from(arr) };
                }
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Relay error';
            lastRes = { ok: false, status: 502, contentType: '', error: msg };
        } finally {
            clearTimeout(timer);
        }

        if (!isRetryableStatus(lastRes.status) || attempt === maxAttempts) {
            return lastRes;
        }
        await sleep(attempt * 400);
    }

    return lastRes;
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const inputUrl = typeof body?.url === 'string' ? body.url : '';
        const inputRawUrl = typeof body?.rawUrl === 'string' ? body.rawUrl : '';
        const preserveUrl = body?.preserveUrl === true;

        if (!inputUrl && !inputRawUrl) {
            return NextResponse.json({ error: 'Missing image URL', code: 'ERROR' }, { status: 400 });
        }

        const cacheKey = `${preserveUrl ? 'EXACT' : 'T1'}::${(inputUrl || inputRawUrl).trim()}`;
        const cached = getCachedImage(cacheKey);
        if (cached) {
            return new NextResponse(new Uint8Array(cached.buffer), {
                status: 200,
                headers: {
                    'Content-Type': cached.contentType,
                    'X-Strategy-Used': `${cached.strategy}-cache`,
                },
            });
        }

        const scraperApiKey = process.env.SCRAPER_API_KEY?.trim() || '';
        const upstreamProxyUrl = process.env.UPSTREAM_PROXY_URL?.trim() || '';

        const traces: string[] = [];
        let lastStatus = 502;
        let lastError = 'Failed to fetch image';

        const tryStep = async (label: string, fn: () => Promise<FetchResult>) => {
            const res = await fn();
            if (res.ok && res.buffer) {
                setCachedImage(cacheKey, {
                    buffer: res.buffer,
                    contentType: res.contentType,
                    strategy: label,
                });
                return new NextResponse(new Uint8Array(res.buffer), {
                    status: 200,
                    headers: {
                        'Content-Type': res.contentType,
                        'X-Strategy-Used': label,
                    },
                });
            }
            traces.push(`${label}:${res.status}`);
            lastStatus = res.status;
            lastError = res.error || `HTTP ${res.status}`;
            return null;
        };

        // Exact URL mode (used by Color Codes section — zero URL formatting/rewriting)
        if (preserveUrl) {
            const exactUrl = inputUrl.trim();

            if (scraperApiKey) {
                const scraperTarget = `https://api.scraperapi.com/?api_key=${encodeURIComponent(
                    scraperApiKey
                )}&url=${encodeURIComponent(exactUrl)}`;
                const hit = await tryStep('scraperapi', () => fetchViaExternalRelay(scraperTarget));
                if (hit) return hit;
            }

            if (upstreamProxyUrl) {
                const hit = await tryStep('upstream-proxy', () =>
                    fetchViaHttp1WithRetry(exactUrl, upstreamProxyUrl)
                );
                if (hit) return hit;
            }

            const exactHit = await tryStep('ps-http1', () => fetchViaHttp1WithRetry(exactUrl));
            if (exactHit) return exactHit;

            const isBlocked = lastStatus === 403 || lastStatus === 429;
            return NextResponse.json(
                {
                    error: `${lastError} [${traces.join(', ')}]`,
                    code: lastStatus === 404 ? 'NOT_FOUND' : isBlocked ? 'BLOCKED' : 'ERROR',
                },
                { status: lastStatus || 502 }
            );
        }

        // Standard Vehicle Image mode (with T1 fronthero rewrite)
        const rewrittenUrl = rewriteT1Url(inputUrl || inputRawUrl);
        const cleanedRawUrl = inputRawUrl ? cleanRawUrl(inputRawUrl) : '';
        const singleAmpUrl = rewrittenUrl.includes('&&pov=')
            ? rewrittenUrl.replace('&&pov=', '&pov=')
            : '';

        if (scraperApiKey) {
            const scraperTarget = `https://api.scraperapi.com/?api_key=${encodeURIComponent(
                scraperApiKey
            )}&url=${encodeURIComponent(rewrittenUrl)}`;
            const hit = await tryStep('scraperapi', () => fetchViaExternalRelay(scraperTarget));
            if (hit) return hit;
        }

        if (upstreamProxyUrl) {
            const hit = await tryStep('upstream-proxy', () =>
                fetchViaHttp1WithRetry(rewrittenUrl, upstreamProxyUrl)
            );
            if (hit) return hit;
        }

        const psHit = await tryStep('ps-http1', () => fetchViaHttp1WithRetry(rewrittenUrl));
        if (psHit) return psHit;

        if (singleAmpUrl) {
            const singleAmpHit = await tryStep('ps-single-amp', () =>
                fetchViaHttp1WithRetry(singleAmpUrl, undefined, 2)
            );
            if (singleAmpHit) return singleAmpHit;
        }

        if (cleanedRawUrl && cleanedRawUrl !== rewrittenUrl) {
            const rawHit = await tryStep('ps-raw', () =>
                fetchViaHttp1WithRetry(cleanedRawUrl, undefined, 2)
            );
            if (rawHit) return rawHit;
        }

        const isBlocked = lastStatus === 403 || lastStatus === 429;
        return NextResponse.json(
            {
                error: `${lastError} [${traces.join(', ')}]`,
                code: lastStatus === 404 ? 'NOT_FOUND' : isBlocked ? 'BLOCKED' : 'ERROR',
            },
            { status: lastStatus || 502 }
        );
    } catch {
        return NextResponse.json({ error: 'Invalid request body', code: 'ERROR' }, { status: 400 });
    }
}