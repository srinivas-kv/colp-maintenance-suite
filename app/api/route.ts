import { NextRequest, NextResponse } from 'next/server';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import { rewriteT1Url } from '@/lib/colp-engine';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const preferredRegion = 'bom1';

interface FetchResult {
    status: number;
    statusText: string;
    contentType: string;
    buffer: Buffer;
}

function fetchViaHttp1(
    targetUrlStr: string,
    proxyUrlStr?: string,
    redirectsLeft = 5
): Promise<FetchResult> {
    return new Promise((resolve, reject) => {
        const targetUrl = new URL(targetUrlStr);
        const headers: Record<string, string> = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            Accept: '*/*',
            Connection: 'close',
        };

        const handleResponse = (res: http.IncomingMessage) => {
            const status = res.statusCode || 500;
            const statusText = res.statusMessage || '';

            if ([301, 302, 303, 307, 308].includes(status) && res.headers.location && redirectsLeft > 0) {
                res.resume();
                const nextUrl = new URL(res.headers.location, targetUrl).toString();
                fetchViaHttp1(nextUrl, proxyUrlStr, redirectsLeft - 1).then(resolve).catch(reject);
                return;
            }

            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => {
                resolve({
                    status,
                    statusText,
                    contentType: res.headers['content-type'] || 'application/octet-stream',
                    buffer: Buffer.concat(chunks),
                });
            });
            res.on('error', reject);
        };

        // Route through UPSTREAM_PROXY_URL via HTTP CONNECT tunnel if configured on Vercel
        if (proxyUrlStr) {
            const proxyUrl = new URL(proxyUrlStr);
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
                    reject(new Error(`Proxy CONNECT failed: HTTP ${proxyRes.statusCode}`));
                    return;
                }

                const tlsSocket = tls.connect({
                    socket,
                    servername: targetUrl.hostname,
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

                req.on('timeout', () => req.destroy(new Error('Request timed out')));
                req.on('error', reject);
                req.end();
            });

            connectReq.on('timeout', () => connectReq.destroy(new Error('Proxy connection timed out')));
            connectReq.on('error', reject);
            connectReq.end();
            return;
        }

        // Direct HTTP/1.1 request from Vercel (bom1)
        const client = targetUrl.protocol === 'http:' ? http : https;
        const req = client.request(
            {
                hostname: targetUrl.hostname,
                port: targetUrl.port || (targetUrl.protocol === 'http:' ? 80 : 443),
                path: `${targetUrl.pathname}${targetUrl.search}`,
                method: 'GET',
                headers,
                timeout: 12000,
            },
            handleResponse
        );

        req.on('timeout', () => req.destroy(new Error('Request timed out')));
        req.on('error', reject);
        req.end();
    });
}

export async function POST(req: NextRequest) {
    try {
        const { url } = await req.json();
        if (!url || typeof url !== 'string') {
            return NextResponse.json({ error: 'Missing image URL' }, { status: 400 });
        }

        const finalUrl = rewriteT1Url(url);
        const proxyUrl = process.env.UPSTREAM_PROXY_URL?.trim() || undefined;

        const result = await fetchViaHttp1(finalUrl, proxyUrl);

        if (result.status < 200 || result.status >= 300) {
            const reason =
                result.status === 403 || result.status === 429
                    ? `IP Blocked (HTTP ${result.status})`
                    : `HTTP ${result.status} ${result.statusText}`.trim();
            return NextResponse.json({ error: reason }, { status: result.status });
        }

        if (!result.contentType.startsWith('image/')) {
            return NextResponse.json(
                { error: `Blocked by site (returned ${result.contentType} instead of image)` },
                { status: 403 }
            );
        }

        return new NextResponse(new Uint8Array(result.buffer), {
            status: 200,
            headers: { 'Content-Type': result.contentType },
        });
    } catch (err) {
        const message = err instanceof Error ? err.message : 'Network error';
        return NextResponse.json({ error: message }, { status: 502 });
    }
}