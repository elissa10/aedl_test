import * as blob from '@vercel/blob';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createUploadHandler } from '../server/blob-upload.mjs';

const app = getApps().find(item => item.name === 'aedl-upload') || initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID }, 'aedl-upload');
export default { fetch: createUploadHandler(blob, token => getAuth(app).verifyIdToken(token)) };
