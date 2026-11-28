const CLOUD_API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const LOCAL_API_BASE = (import.meta.env.VITE_LOCAL_API_URL || 'http://127.0.0.1:3001').replace(/\/$/, '');

export function isMobileDevice() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.userAgentData?.mobile === true) return true;
  return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
    navigator.userAgent || ''
  );
}

export function isYouTubeUrl(rawUrl = '') {
  const u = String(rawUrl || '').toLowerCase();
  return u.includes('youtube.com') || u.includes('youtu.be');
}

export function isSpotifyUrl(rawUrl = '') {
  return String(rawUrl || '').toLowerCase().includes('spotify.com');
}

export function requiresLocalEngine(rawUrl = '', searchQuery = '') {
  return Boolean(searchQuery) || isYouTubeUrl(rawUrl);
}

function getLocalBase() {
  // When running frontend locally via Vite dev proxy (no VITE_API_URL), relative /api hits localhost:3001
  return CLOUD_API_BASE ? LOCAL_API_BASE : '';
}

function getCloudBase() {
  return CLOUD_API_BASE;
}

export function apiUrl(path, source = 'cloud') {
  const base = source === 'local' ? getLocalBase() : getCloudBase();
  return `${base}${path}`;
}

export function thumbnailProxyUrl(rawUrl, source = 'cloud') {
  if (!rawUrl) return '';
  return apiUrl(`/api/thumbnail?url=${encodeURIComponent(rawUrl)}`, source);
}

async function pingBase(base, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/api/health`, { signal: controller.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkLocalEngineHealth() {
  if (isMobileDevice()) return false;
  return pingBase(getLocalBase(), 2000);
}

export async function checkEnginesStatus() {
  const mobile = isMobileDevice();
  if (!CLOUD_API_BASE) {
    const online = await pingBase('', 3500);
    return { cloudOnline: online, localOnline: !mobile && online, isMobile: mobile };
  }

  const [cloudOnline, localOnline] = await Promise.all([
    pingBase(CLOUD_API_BASE, 5000),
    mobile ? Promise.resolve(false) : pingBase(LOCAL_API_BASE, 2000),
  ]);

  return { cloudOnline, localOnline, isMobile: mobile };
}

export async function checkEngineHealth() {
  const status = await checkEnginesStatus();
  return status.cloudOnline || status.localOnline;
}

function assertLocalEngineAvailable(isSpotify = false) {
  const label = isSpotify ? 'Spotify (descarga vía YouTube)' : 'YouTube';
  if (isMobileDevice()) {
    throw new Error(
      `${label} solo está disponible desde PC en modo local. En móvil puedes descargar sin problemas desde TikTok, SoundCloud e Instagram.`
    );
  }
}

async function ensureLocalOnline(isSpotify = false) {
  assertLocalEngineAvailable(isSpotify);
  const ok = await checkLocalEngineHealth();
  if (!ok) {
    const label = isSpotify ? 'descargar de Spotify' : 'descargar de YouTube';
    throw new Error(
      `Para ${label} en PC necesitas tener el motor local encendido en ${LOCAL_API_BASE} (ejecuta "npm run dev:server" en tu PC). TikTok, SoundCloud e Instagram siguen funcionando a través del servidor.`
    );
  }
}

export async function inspectMediaUrl(url) {
  // Cloud-first for ALL platforms (YouTube, Spotify, SoundCloud, TikTok, Instagram)
  // so it works from any PC or mobile without needing a local server.
  const tryInspect = async (source) => {
    const res = await fetch(apiUrl('/api/inspect', source), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'No se pudo analizar este enlace.');
    }
    return { ...data, engineSource: source };
  };

  try {
    return await tryInspect('cloud');
  } catch (cloudErr) {
    // Optional silent fallback: if on PC and the user happens to have the local engine running, retry locally
    if (CLOUD_API_BASE && !isMobileDevice() && (isYouTubeUrl(url) || isSpotifyUrl(url))) {
      const localOk = await checkLocalEngineHealth();
      if (localOk) {
        return await tryInspect('local');
      }
    }
    throw cloudErr;
  }
}

export function startDownloadStream(payload, onProgress) {
  return new Promise(async (resolve, reject) => {
    const runOnSource = (source) =>
      new Promise(async (resPromise, rejPromise) => {
        try {
          const { engineSource: _ignored, ...bodyPayload } = payload;

          const res = await fetch(apiUrl('/api/download', source), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyPayload),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.jobId) {
            return rejPromise(new Error(data.error || 'No se pudo iniciar la descarga.'));
          }

          const jobId = data.jobId;
          const es = new EventSource(apiUrl(`/api/progress/${jobId}`, source));

          es.onmessage = (event) => {
            try {
              const msg = JSON.parse(event.data);
              onProgress?.(msg);
              if (msg.status === 'done') {
                es.close();
                resPromise({
                  jobId,
                  fileUrl: apiUrl(`/api/file/${jobId}`, source),
                  fileName: msg.fileName,
                  fileSize: msg.fileSize,
                });
              } else if (msg.status === 'error') {
                es.close();
                rejPromise(new Error(msg.error || 'Error en la descarga.'));
              }
            } catch {
              // ignore malformed chunk
            }
          };

          es.onerror = () => {
            es.close();
            rejPromise(
              new Error(
                source === 'local'
                  ? 'Se perdió la conexión con el motor local de tu PC.'
                  : 'Se perdió la conexión con el servidor de descargas.'
              )
            );
          };
        } catch (err) {
          rejPromise(err);
        }
      });

    const preferredSource = payload.engineSource === 'local' ? 'local' : 'cloud';
    try {
      const result = await runOnSource(preferredSource);
      resolve(result);
    } catch (err) {
      if (
        preferredSource === 'cloud' &&
        CLOUD_API_BASE &&
        !isMobileDevice() &&
        requiresLocalEngine(payload.url, payload.searchQuery)
      ) {
        const localOk = await checkLocalEngineHealth();
        if (localOk) {
          try {
            const localResult = await runOnSource('local');
            return resolve(localResult);
          } catch (localErr) {
            return reject(localErr);
          }
        }
      }
      reject(err);
    }
  });
}

export function triggerBrowserDownload(fileUrl, fileName) {
  const a = document.createElement('a');
  a.href = fileUrl;
  if (fileName) a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function formatBytes(bytes) {
  if (!bytes || Number.isNaN(Number(bytes))) return '';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
