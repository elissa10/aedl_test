import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUploadHandler } from './blob-upload.mjs';

const env = { BLOB_READ_WRITE_TOKEN: 'test', FIREBASE_PROJECT_ID: 'test', AEDL_ADMIN_UID: 'admin' };
const url = 'https://example.com/api/aedl?action=upload&id=12345678-1234-1234-1234-123456789abc&width=320';
const image = Buffer.from('RIFF0000WEBP0000');
let uploads = 0;
const blob = { put: async () => { uploads++; return { url: 'https://blob.example/image.webp' }; } };
const handler = createUploadHandler(blob, async token => ({ uid: token }), env);
const request = (token, body = image) => new Request(url, { method: 'POST', headers: { origin: 'https://example.com', authorization: `Bearer ${token}`, 'content-type': 'image/webp' }, body });

test('only the configured admin can upload a valid image', async () => {
  assert.equal((await handler(request('other'))).status, 403);
  assert.equal((await handler(request('admin', Buffer.from('bad')))).status, 415);
  const result = await handler(request('admin'));
  assert.equal(result.status, 201);
  assert.equal((await result.json()).url, 'https://blob.example/image.webp');
  assert.equal(uploads, 1);
});

test('accepts a connected OIDC store without a read-write token', async () => {
  let options;
  const oidcHandler = createUploadHandler({ put: async (_path, _bytes, supplied) => { options = supplied; return { url: 'https://blob.example/image.webp' }; } }, async () => ({ uid: 'admin' }), { FIREBASE_PROJECT_ID: 'test', AEDL_ADMIN_UID: 'admin', BLOB_STORE_ID: 'store_test' });
  assert.equal((await oidcHandler(request('admin'))).status, 201);
  assert.equal(options.storeId, 'store_test');
  assert.equal(options.token, undefined);
});
