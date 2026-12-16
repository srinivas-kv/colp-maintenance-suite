'use client';

import { ColorCodeRow, ColpRow, HistoryBatch } from '@/types/colp';

const DRIVE_FOLDER_NAME = 'COLP Data Hub History';
const DRIVE_FILE_NAME = 'colp-history.json';
const SCOPES =
    'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email';

export interface GoogleUser {
    name: string;
    email: string;
    picture: string;
    accessToken: string;
}

export interface DriveWorkspaceData {
    rows: ColpRow[];
    colorCodeRows: ColorCodeRow[];
    history: HistoryBatch[];
    enableImageExtraction: boolean;
    updatedAt: string;
}

interface TokenResponse {
    access_token?: string;
    error?: string;
}

interface GoogleAccountsOAuth2 {
    initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (resp: TokenResponse) => void;
    }) => { requestAccessToken: (opts?: { prompt?: string }) => void };
    revoke: (token: string, done?: () => void) => void;
}

declare global {
    interface Window {
        google?: {
            accounts?: {
                oauth2?: GoogleAccountsOAuth2;
            };
        };
    }
}

let gisLoadPromise: Promise<void> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
    if (typeof window === 'undefined') return Promise.reject(new Error('Browser only'));
    if (window.google?.accounts?.oauth2) return Promise.resolve();
    if (gisLoadPromise) return gisLoadPromise;

    gisLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error('Failed to load Google Sign-In script'));
        document.head.appendChild(script);
    });

    return gisLoadPromise;
}

export async function signInWithGoogle(): Promise<GoogleUser> {
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
        throw new Error('Missing NEXT_PUBLIC_GOOGLE_CLIENT_ID in environment variables.');
    }

    await loadGoogleIdentityScript();

    const accessToken = await new Promise<string>((resolve, reject) => {
        const tokenClient = window.google!.accounts!.oauth2!.initTokenClient({
            client_id: clientId,
            scope: SCOPES,
            callback: (resp) => {
                if (resp.error || !resp.access_token) {
                    reject(new Error(resp.error || 'Google sign-in was cancelled.'));
                    return;
                }
                resolve(resp.access_token);
            },
        });
        tokenClient.requestAccessToken({ prompt: 'consent' });
    });

    const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    const profile = await profileRes.json();

    return {
        name: profile.name || 'Google User',
        email: profile.email || '',
        picture: profile.picture || '',
        accessToken,
    };
}

export function signOutGoogle(accessToken: string) {
    try {
        window.google?.accounts?.oauth2?.revoke(accessToken);
    } catch {
        // Ignore revoke errors
    }
}

async function getOrCreateHistoryFolder(accessToken: string): Promise<string> {
    const query = encodeURIComponent(
        `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
    );
    const searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&spaces=drive`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!searchRes.ok) throw new Error('Failed to search Google Drive folder');
    const searchData = await searchRes.json();

    if (searchData.files && searchData.files.length > 0) {
        return searchData.files[0].id as string;
    }

    // Create the dedicated folder in the user's Google Drive
    const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            name: DRIVE_FOLDER_NAME,
            mimeType: 'application/vnd.google-apps.folder',
        }),
    });

    if (!createRes.ok) throw new Error('Failed to create Google Drive folder');
    const created = await createRes.json();
    return created.id as string;
}

async function findHistoryFileId(accessToken: string, folderId: string): Promise<string | null> {
    const query = encodeURIComponent(
        `name='${DRIVE_FILE_NAME}' and '${folderId}' in parents and trashed=false`
    );
    const res = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&spaces=drive`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!res.ok) throw new Error('Failed to search history file in Drive');
    const data = await res.json();
    return data.files?.[0]?.id ?? null;
}

export async function loadWorkspaceFromDrive(
    accessToken: string
): Promise<DriveWorkspaceData | null> {
    const folderId = await getOrCreateHistoryFolder(accessToken);
    const fileId = await findHistoryFileId(accessToken, folderId);
    if (!fileId) return null;

    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as DriveWorkspaceData;
    return data;
}

export async function saveWorkspaceToDrive(
    accessToken: string,
    payload: DriveWorkspaceData
): Promise<void> {
    const folderId = await getOrCreateHistoryFolder(accessToken);
    const existingFileId = await findHistoryFileId(accessToken, folderId);
    const jsonContent = JSON.stringify(payload);

    if (existingFileId) {
        const res = await fetch(
            `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media`,
            {
                method: 'PATCH',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: jsonContent,
            }
        );
        if (!res.ok) throw new Error('Failed to update history in Google Drive');
        return;
    }

    // Create new file inside the COLP Data Hub History folder using multipart upload
    const boundary = 'colp_drive_boundary_v1';
    const metadata = JSON.stringify({
        name: DRIVE_FILE_NAME,
        parents: [folderId],
        mimeType: 'application/json',
    });

    const multipartBody = [
        `--${boundary}`,
        'Content-Type: application/json; charset=UTF-8',
        '',
        metadata,
        `--${boundary}`,
        'Content-Type: application/json',
        '',
        jsonContent,
        `--${boundary}--`,
    ].join('\r\n');

    const res = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': `multipart/related; boundary=${boundary}`,
            },
            body: multipartBody,
        }
    );
    if (!res.ok) throw new Error('Failed to create history file in Google Drive');
}