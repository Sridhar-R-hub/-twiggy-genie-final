export interface DownloadResult {
  ok: boolean;
  sizeBytes?: number;
  method?: 'binary' | 'json-fallback';
  error?: string;
}

function isValidZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 22 &&
    bytes[0] === 0x50 && // 'P'
    bytes[1] === 0x4b && // 'K'
    (bytes[2] === 0x03 || bytes[2] === 0x05) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06)
  );
}

function triggerBlobDownload(bytes: Uint8Array, filename: string) {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const blob = new Blob([safeCopy], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1500);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Downloads a ZIP file with strict magic-byte (PK\x03\x04) and minimum-size verification.
 * Never saves a fake/empty HTML error page as a .zip file!
 * Automatically falls back to the plain JSON base64 bundle endpoint if a proxy alters binary GET responses.
 */
export async function downloadVerifiedZip(opts: {
  directUrl: string;
  fallbackJsonUrl: string;
  filename: string;
  minBytes: number;
}): Promise<DownloadResult> {
  // Attempt 1: direct binary ZIP fetch with cookies
  try {
    const res = await fetch(opts.directUrl, {
      credentials: 'include',
      cache: 'no-store',
    });
    if (res.ok) {
      const ab = await res.arrayBuffer();
      const bytes = new Uint8Array(ab);
      if (isValidZipBytes(bytes) && bytes.length >= opts.minBytes) {
        triggerBlobDownload(bytes, opts.filename);
        return { ok: true, sizeBytes: bytes.length, method: 'binary' };
      }
    }
  } catch {
    // Fall through to proxy-proof JSON base64 bundle
  }

  // Attempt 2: JSON base64 bundle fallback (bypasses binary/attachment proxy issues)
  try {
    const res = await fetch(opts.fallbackJsonUrl, {
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) {
      return { ok: false, error: `Server returned HTTP ${res.status}. Please refresh the app and try again.` };
    }
    const payload = (await res.json()) as { content_base64?: string; filename?: string };
    if (!payload.content_base64) {
      return { ok: false, error: 'Bundle response was empty. Please restart/refresh and try again.' };
    }
    const bytes = base64ToBytes(payload.content_base64);
    if (!isValidZipBytes(bytes) || bytes.length < opts.minBytes) {
      return { ok: false, error: `Downloaded archive failed integrity check (${bytes.length} bytes).` };
    }
    triggerBlobDownload(bytes, payload.filename || opts.filename);
    return { ok: true, sizeBytes: bytes.length, method: 'json-fallback' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Download failed. Please open the app directly in a new tab and retry.',
    };
  }
}

export function formatZipSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}
