const assetId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const reply = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export function createUploadHandler(blob, verify, env = process.env) {
  return async request => {
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.searchParams.get('action') !== 'upload') return reply({ error: 'Not found' }, 404);
    if (request.headers.get('origin') !== url.origin) return reply({ error: 'Invalid origin' }, 403);
    if ((!env.BLOB_READ_WRITE_TOKEN && !env.BLOB_STORE_ID) || !env.FIREBASE_PROJECT_ID || !env.AEDL_ADMIN_UID) return reply({ error: 'Vercel Blob 및 Firebase 관리자 설정이 필요합니다.' }, 503);
    const match = /^Bearer (\S+)$/.exec(request.headers.get('authorization') || '');
    if (!match) return reply({ error: '관리자 로그인이 필요합니다.' }, 401);
    let identity;
    try { identity = await verify(match[1]); } catch { return reply({ error: '인증이 만료되었거나 올바르지 않습니다.' }, 401); }
    if (identity.uid !== env.AEDL_ADMIN_UID) return reply({ error: '관리자 권한이 없습니다.' }, 403);
    const id = url.searchParams.get('id') || '';
    const width = Number(url.searchParams.get('width'));
    if (!assetId.test(id) || !Number.isInteger(width) || width < 1 || width > 3200) return reply({ error: 'Invalid image' }, 400);
    if (Number(request.headers.get('content-length')) > 4000000) return reply({ error: 'Image too large' }, 413);
    const bytes = Buffer.from(await request.arrayBuffer());
    if (bytes.length > 4000000) return reply({ error: 'Image too large' }, 413);
    if (request.headers.get('content-type') !== 'image/webp' || bytes.length < 16 || bytes.subarray(0, 4).toString() !== 'RIFF' || bytes.subarray(8, 12).toString() !== 'WEBP') return reply({ error: 'Invalid WebP image' }, 415);
    try {
      const saved = await blob.put(`aedl/images/${id}/${width}.webp`, bytes, { access: 'public', ...(env.BLOB_READ_WRITE_TOKEN ? { token: env.BLOB_READ_WRITE_TOKEN } : { storeId: env.BLOB_STORE_ID }), contentType: 'image/webp', addRandomSuffix: false, allowOverwrite: false });
      return reply({ width, url: saved.url }, 201);
    } catch {
      return reply({ error: 'Vercel Blob 업로드에 실패했습니다. 공개 저장소 연결을 확인해 주세요.' }, 502);
    }
  };
}
