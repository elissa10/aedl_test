export const isLocalPreview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('aedl-home-editor', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('home');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other editor tabs and reload.'));
  });
}

export async function loadHome() {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('home').objectStore('home').get('published');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

export async function saveHome(home) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('home', 'readwrite');
      const store = transaction.objectStore('home');
      const request = store.get('published');
      const revision = home.revision + 1;
      transaction.oncomplete = () => resolve(revision);
      transaction.onabort = () => reject(transaction.error || new Error('Another editor tab saved changes. Reload before saving again.'));
      request.onsuccess = () => {
        if ((request.result?.revision ?? 0) !== home.revision) transaction.abort();
        else store.put({ ...home, revision }, 'published');
      };
    });
  } finally {
    db.close();
  }
}
