import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const endpoint = '/api/aedl';
const manifestPath = 'aedl/home.json';
const sessionCookie = '__Host-aedl_session';
const sessionSeconds = 8 * 60 * 60;
const assetId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const contentKeys = [
  'starterContent', 'pages', 'extras', 'replacements', 'assets', 'menuPage',
  'removedPages', 'pageOrder', 'pageColumns', 'alignments', 'copy', 'imageActions',
];

function response(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

function error(status, message) {
  return response({ error: message }, status);
}

function equal(first, second) {
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(first), digest(second));
}

function sign(value, config) {
  const key = createHmac('sha256', config.secret).update(config.password).digest();
  return createHmac('sha256', key).update(config.username + ':' + value).digest('base64url');
}

function authenticated(request, config) {
  if (!config.authReady) return false;
  const value = request.headers.get('cookie')?.split(';').map(item => item.trim())
    .find(item => item.startsWith(sessionCookie + '='))?.slice(sessionCookie.length + 1);
  const match = /^(\d{10,12})\.([a-z\d_-]{43})$/i.exec(value ?? '');
  return !!match && Number(match[1]) > Date.now() / 1000 && equal(match[2], sign(match[1], config));
}

function cookie(value, age) {
  return sessionCookie + '=' + value + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + age;
}

function assetPath(id, width) {
  return 'aedl/images/' + id + '/' + width + '.webp';
}

function assetUrl(id, width) {
  return endpoint + '?action=media&id=' + id + '&width=' + width;
}

function validWidth(width) {
  return Number.isInteger(width) && width >= 1 && width <= 3200;
}

function withAssetUrls(home) {
  if (!home) return null;
  return {
    ...home,
    assets: Object.fromEntries(Object.entries(home.assets).map(([id, asset]) => [id, {
      ...asset,
      variants: asset.variants.map(({ width }) => ({ width, url: assetUrl(id, width) })),
    }])),
  };
}

function publishedAssets(home) {
  const assets = new Set();
  const add = image => { if (image?.asset) assets.add(image.asset); };
  if (!home) return assets;
  for (const page of home.pages) {
    for (const row of page.rows) for (const image of row.images ?? []) add(image);
  }
  for (const rows of Object.values(home.extras ?? {})) {
    for (const row of rows) for (const image of row.images ?? []) add(image);
  }
  for (const item of Object.values(home.replacements ?? {})) add(item);
  return assets;
}

function manifest(input) {
  if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0 || !Array.isArray(input.pages) ||
      !input.assets || Array.isArray(input.assets) || typeof input.assets !== 'object' ||
      !input.pages.every(page => page && typeof page.id === 'string' && Array.isArray(page.rows))) return null;

  const assets = {};
  for (const [id, item] of Object.entries(input.assets)) {
    if (!assetId.test(id) || !item || typeof item.name !== 'string' || typeof item.alt !== 'string' ||
        !/^\d+\s*\/\s*\d+$/.test(item.ratio) || !Array.isArray(item.variants) ||
        item.variants.length < 1 || item.variants.length > 5 ||
        !item.variants.every(variant => validWidth(variant?.width))) return null;
    assets[id] = {
      name: item.name,
      alt: item.alt,
      ratio: item.ratio,
      variants: [...new Set(item.variants.map(variant => variant.width))]
        .sort((a, b) => a - b).map(width => ({ width })),
    };
  }
  const fields = Object.fromEntries(contentKeys.filter(key => Object.hasOwn(input, key)).map(key => [key, input[key]]));
  return { ...fields, assets, revision: input.revision + 1 };
}

export function createAedlHandler(blob, env = process.env) {
  const token = env.BLOB_READ_WRITE_TOKEN;
  const access = env.AEDL_BLOB_ACCESS ?? 'private';
  const store = { access, token };
  const password = env.AEDL_ADMIN_PASSWORD ?? '';
  const username = env.AEDL_ADMIN_USERNAME || 'admin';
  const secret = env.AEDL_SESSION_SECRET || token;
  const config = { password, username, secret, authReady: !!secret && password.length >= 12 };
  const storeReady = !!token && (access === 'private' || access === 'public');

  async function currentHome() {
    try {
      let path = manifestPath;
      if (access === 'public') {
        const current = await blob.head(path, { token });
        // A revision-specific URL bypasses the CDN entry for the previous revision.
        const url = new URL(current.url);
        url.searchParams.set('v', current.etag);
        path = url.href;
      }
      const found = await blob.get(path, { ...store, useCache: false });
      if (!found) return { home: null, etag: null };
      return { home: await new Response(found.stream).json(), etag: found.blob.etag };
    } catch (cause) {
      if (cause instanceof blob.BlobNotFoundError) return { home: null, etag: null };
      throw cause;
    }
  }

  async function handler(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get('action') || 'home';
    const method = request.method;
    const signedIn = authenticated(request, config);

    if (method === 'GET' && action === 'session') {
      return response({ signedIn, configured: config.authReady && storeReady });
    }
    if (method !== 'GET' && request.headers.get('origin') !== url.origin) {
      return error(403, 'Open the editor from the site address and try again.');
    }
    if (method === 'POST' && action === 'login') {
      if (!config.authReady || !storeReady) return error(503, 'Vercel Blob and the admin password must be configured.');
      const login = await request.json().catch(() => null);
      if (typeof login?.username !== 'string' || typeof login.password !== 'string' ||
          login.username.length > 256 || login.password.length > 512 ||
          !equal(login.username, config.username) || !equal(login.password, config.password)) {
        return error(401, 'Check your admin username and password.');
      }
      const expires = String(Math.floor(Date.now() / 1000) + sessionSeconds);
      return response({ signedIn: true }, 200, { 'Set-Cookie': cookie(expires + '.' + sign(expires, config), sessionSeconds) });
    }

    if (method === 'GET' && action === 'home') {
      if (!storeReady) return response({ home: null });
      const { home } = await currentHome();
      if (!home) return response({ home: null });
      const referenced = publishedAssets(home);
      const publicHome = { ...home, assets: Object.fromEntries(Object.entries(home.assets).filter(([id]) => referenced.has(id))) };
      return response({ home: withAssetUrls(publicHome) });
    }

    if (method === 'POST' && action === 'logout') {
      return response({ signedIn: false }, 200, { 'Set-Cookie': cookie('', 0) });
    }

    if (!storeReady) return error(503, 'Connect the Vercel Blob store and redeploy.');
    if (method === 'GET' && action === 'media') {
      const id = url.searchParams.get('id') ?? '';
      const width = Number(url.searchParams.get('width'));
      if (!assetId.test(id) || !validWidth(width)) return error(404, 'Image not found.');
      if (!signedIn) {
        const { home } = await currentHome();
        if (!publishedAssets(home).has(id) || !home.assets[id]?.variants.some(item => item.width === width)) {
          return error(404, 'Image not found.');
        }
      }
      const found = await blob.get(assetPath(id, width), store);
      if (!found) return error(404, 'Image not found.');
      return new Response(found.stream, { headers: {
        'Content-Type': 'image/webp',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': signedIn ? 'private, no-store' : 'public, max-age=300',
        Vary: 'Cookie',
      } });
    }

    if (!signedIn) return error(401, 'Sign in to the AEDL editor.');
    if (action === 'editor' && method === 'GET') {
      const { home } = await currentHome();
      return response({ home: withAssetUrls(home) });
    }
    if (action === 'upload' && method === 'POST') {
      const id = url.searchParams.get('id') ?? '';
      const width = Number(url.searchParams.get('width'));
      if (!assetId.test(id) || !validWidth(width)) return error(400, 'Invalid image id or width.');
      const max = 4_000_000;
      if (Number(request.headers.get('content-length')) > max) return error(413, 'The optimized image exceeds the upload limit.');
      const bytes = Buffer.from(await request.arrayBuffer());
      if (bytes.length > max) return error(413, 'The optimized image exceeds the upload limit.');
      if (request.headers.get('content-type') !== 'image/webp' || bytes.length < 16 ||
          bytes.subarray(0, 4).toString() !== 'RIFF' || bytes.subarray(8, 12).toString() !== 'WEBP') {
        return error(415, 'Upload an optimized WebP image.');
      }
      await blob.put(assetPath(id, width), bytes, {
        ...store, contentType: 'image/webp', addRandomSuffix: false, allowOverwrite: false,
      });
      return response({ width, url: assetUrl(id, width) }, 201);
    }
    if (action === 'editor' && method === 'PUT') {
      const input = await request.json().catch(() => null);
      const next = manifest(input);
      if (!next) return error(400, 'The page layout could not be saved.');
      const { home, etag } = await currentHome();
      if ((home?.revision ?? 0) !== input.revision) return error(409, 'Another editor saved changes. Reopen the editor before saving again.');
      try {
        await blob.put(manifestPath, JSON.stringify(next), {
          ...store, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: !!etag,
          ...(etag ? { ifMatch: etag } : {}),
        });
      } catch (cause) {
        if (cause instanceof blob.BlobPreconditionFailedError) {
          return error(409, 'Another editor saved changes. Reopen the editor before saving again.');
        }
        if (!etag && (await currentHome()).home) {
          return error(409, 'Another editor saved changes. Reopen the editor before saving again.');
        }
        throw cause;
      }
      return response({ revision: next.revision });
    }

    return error(404, 'Unknown AEDL endpoint.');
  }

  return async request => {
    try {
      return await handler(request);
    } catch (cause) {
      console.error('AEDL Blob request failed:', cause.name);
      return error(502, 'Vercel Blob could not be reached. Check the linked store, its access mode and deployment configuration.');
    }
  };
}
