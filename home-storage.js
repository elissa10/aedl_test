import { db, getEditorUser } from './db.js';
import { doc, getDoc, runTransaction } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

export const isLocalPreview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const homeRef = doc(db, 'aedl', 'published');

export async function saveImageAsset(id, asset) {
  const user = await getEditorUser();
  if (!user) throw new Error('이미지를 업로드하려면 관리자 로그인이 필요합니다.');
  const variants = [];
  for (const { blob, width } of asset.variants) {
    const result = await fetch(`/api/aedl?action=upload&id=${encodeURIComponent(id)}&width=${width}`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/webp', Authorization: `Bearer ${await user.getIdToken()}` },
      body: blob,
    });
    const data = await result.json().catch(() => null);
    if (!result.ok || !data?.url) throw new Error(data?.error || '이미지 업로드 서버를 사용할 수 없습니다. Vercel 서버 설정을 확인해 주세요.');
    variants.push({ width, url: data.url });
  }
  return { ...asset, variants };
}

export async function loadHome() {
  const snapshot = await getDoc(homeRef);
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  return { ...JSON.parse(data.content), revision: data.revision };
}

export async function saveHome(home) {
  return runTransaction(db, async transaction => {
    const snapshot = await transaction.get(homeRef);
    const revision = snapshot.exists() ? snapshot.data().revision : 0;
    if (revision !== home.revision) throw new Error('다른 편집기에서 저장했습니다. 새로고침 후 다시 시도해 주세요.');
    const next = revision + 1;
    transaction.set(homeRef, { revision: next, content: JSON.stringify({ ...home, revision: next }) });
    return next;
  });
}
