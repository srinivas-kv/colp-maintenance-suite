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
    maxSockets: 16,
});

const keepAliveHttpsAgent = new https.Agent({
    keepAlive: true,
    maxSockets: 16,
    minVersion: 'TLSv1.2',
    maxVersion: 'TLSv1.2',
});

interface FetchResult {
    ok: boolean;
    status: number;
    contentType: string;
    buffer?: Buffer;
    error?: string;
}

const FRONTHERO_PARAMS = 'pov=fronthero&width=456&height=200&bkgrnd=transparent&resp=png&cut=';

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

function rewriteT1Url(rawUrl: string): { primary: string; doubleAmp: string } {
    const normalized = cleanRawUrl(rawUrl);
    const hadDoubleAmp = /&&pov=/i.test(normalized);

    const qIdx = normalized.indexOf('?');
    if (qIdx === -1) {
        const primary = `${normalized}?${FRONTHERO_PARAMS}`;
        return { primary, doubleAmp: primary };
    }

    const base = normalized.slice(0, qIdx);
    const rawQuery = normalized.slice(qIdx + 1);

    // Strip any existing pov, width, height, bkgrnd, resp, or cut params regardless of position
    const keptParams = rawQuery
        .split('&')
        .filter((part) => {
            if (!part) return false;
            const eqIdx = part.indexOf('=');
            const key = (eqIdx === -1 ? part : part.slice(0, eqIdx)).trim().toLowerCase();
            return !['pov', 'width', 'height', 'bkgrnd', 'resp', 'cut'].includes(key);
        });

    const prefix = keptParams.length > 0 ? `${base}?${keptParams.join('&')}` : base;
    const singleAmp = keptParams.length > 0 ? `${prefix}&${FRONTHERO_PARAMS}` : `${prefix}?${FRONTHERO_PARAMS}`;
    const doubleAmp =
        keptParams.length > 0 ? `${prefix}&&${FRONTHERO_PARAMS}` : `${prefix}?${FRONTHERO_PARAMS}`;

    return hadDoubleAmp
        ? { primary: doubleAmp, doubleAmp: singleAmp }
        : { primary: singleAmp, doubleAmp };
}

function fetchViaHttp1(
    targetUrlStr: string,
    proxyUrlStr?: string,
    redirectsLeft = 5
): Promise<FetchResult> {
    return new Promise((resolve) => {
        let targetUrl: URL;
        try {
            targetUrl = new URL(targetUrlStr);
        } catch {
            resolve({ ok: false, status: 400, contentType: '', error: 'Invalid URL' });
            return;
        }

        const headers: Record<string, string> = {
            'User-Agent': PS_USER_AGENT,
            Accept: '*/*',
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
                fetchViaHttp1(nextUrl, proxyUrlStr, redirectsLeft - 1).then(resolve);
                return;
            }

            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
                const buffer = Buffer.concat(chunks);
                const contentType = res.headers['content-type'] || 'application/octet-stream';

                if (status < 200 || status >= 300) {
                    resolve({
                        ok: false,
                        status,
                        contentType,
                        error: `HTTP ${status} ${statusText}`.trim(),
                    });
                    return;
                }

                if (!contentType.startsWith('image/') || buffer.byteLength === 0) {
                    resolve({
                        ok: false,
                        status: 403,
                        contentType,
                        error: `Non-image (${contentType})`,
                    });
                    return;
                }

                resolve({ ok: true, status: 200, contentType, buffer });
            });
            res.on('error', (err) => {
                resolve({ ok: false, status: 502, contentType: '', error: err.message });
            });
        };

        if (proxyUrlStr) {
            let proxyUrl: URL;
            try {
                proxyUrl = new URL(proxyUrlStr);
            } catch {
                resolve({ ok: false, status: 500, contentType: '', error: 'Invalid UPSTREAM_PROXY_URL' });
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
                timeout: 12000,
            });

            connectReq.on('connect', (proxyRes, socket) => {
                if (proxyRes.statusCode !== 200) {
                    socket.destroy();
                    resolve({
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
                        timeout: 12000,
                    },
                    handleResponse
                );

                req.on('timeout', () => {
                    req.destroy();
                    resolve({ ok: false, status: 504, contentType: '', error: 'Timeout' });
                });
                req.on('error', (err) => {
                    resolve({ ok: false, status: 502, contentType: '', error: err.message });
                });
                req.end();
            });

            connectReq.on('timeout', () => {
                connectReq.destroy();
                resolve({ ok: false, status: 504, contentType: '', error: 'Proxy timeout' });
            });
            connectReq.on('error', (err) => {
                resolve({ ok: false, status: 502, contentType: '', error: err.message });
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
                    timeout: 10000,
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
                    timeout: 10000,
                },
                handleResponse
            );

        req.on('timeout', () => {
            req.destroy();
            resolve({ ok: false, status: 504, contentType: '', error: 'Timeout' });
        });
        req.on('error', (err) => {
            resolve({ ok: false, status: 502, contentType: '', error: err.message });
        });
        req.end();
    });
}

async function fetchViaExternalRelay(relayUrl: string): Promise<FetchResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await fetch(relayUrl, {
            method: 'GET',
            headers: { Accept: 'image/png,image/*,*/*;q=0.8' },
            cache: 'no-store',
            signal: controller.signal,
        });

        const contentType = res.headers.get('content-type') || '';
        if (!res.ok) {
            return { ok: false, status: res.status, contentType, error: `HTTP ${res.status}` };
        }

        const arr = await res.arrayBuffer();
        if (!contentType.startsWith('image/') || arr.byteLength === 0) {
            return { ok: false, status: 403, contentType, error: `Non-image (${contentType})` };
        }

        return { ok: true, status: 200, contentType, buffer: Buffer.from(arr) };
    } catch (err) {
        const msg = err instanceof Error ? err.message : 'Relay error';
        return { ok: false, status: 502, contentType: '', error: msg };
    } finally {
        clearTimeout(timer);
    }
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

        const scraperApiKey = process.env.SCRAPER_API_KEY?.trim() || '';
        const upstreamProxyUrl = process.env.UPSTREAM_PROXY_URL?.trim() || '';

        const traces: string[] = [];
        let lastStatus = 502;
        let lastError = 'Failed to fetch image';

        const tryStep = async (label: string, fn: () => Promise<FetchResult>) => {
            const res = await fn();
            if (res.ok && res.buffer) {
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
                    fetchViaHttp1(exactUrl, upstreamProxyUrl)
                );
                if (hit) return hit;
            }

            const exactHit = await tryStep('ps-http1', () => fetchViaHttp1(exactUrl));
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

        // Standard Vehicle Image mode (always strips old pov/width/height and applies fronthero 456x200)
        const { primary: rewrittenUrl, doubleAmp: altRewrittenUrl } = rewriteT1Url(
            inputRawUrl || inputUrl
        );
        const cleanedRawUrl = inputRawUrl ? cleanRawUrl(inputRawUrl) : cleanRawUrl(inputUrl);

        if (scraperApiKey) {
            const scraperTarget = `https://api.scraperapi.com/?api_key=${encodeURIComponent(
                scraperApiKey
            )}&url=${encodeURIComponent(rewrittenUrl)}`;
            const hit = await tryStep('scraperapi', () => fetchViaExternalRelay(scraperTarget));
            if (hit) return hit;
        }

        if (upstreamProxyUrl) {
            const hit = await tryStep('upstream-proxy', () =>
                fetchViaHttp1(rewrittenUrl, upstreamProxyUrl)
            );
            if (hit) return hit;
        }

        const psHit = await tryStep('ps-http1', () => fetchViaHttp1(rewrittenUrl));
        if (psHit) return psHit;

        if (altRewrittenUrl && altRewrittenUrl !== rewrittenUrl) {
            const altHit = await tryStep('ps-alt-amp', () => fetchViaHttp1(altRewrittenUrl));
            if (altHit) return altHit;
        }

        if (cleanedRawUrl && cleanedRawUrl !== rewrittenUrl && cleanedRawUrl !== altRewrittenUrl) {
            const rawHit = await tryStep('ps-raw', () => fetchViaHttp1(cleanedRawUrl));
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