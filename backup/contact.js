import { contactSettings } from './contact-settings.js?v=3';

const find = document.querySelector('#find-dialog');
const instagram = document.querySelector('#instagram');
const address = document.querySelector('#find-address');
const map = document.querySelector('#find-map');

function httpsUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

const instagramUrl = httpsUrl(contactSettings.instagramUrl);
if (instagramUrl) {
  instagram.href = instagramUrl;
  instagram.removeAttribute('aria-disabled');
}

if (contactSettings.address) {
  address.textContent = contactSettings.address;
  address.hidden = false;
}

const mapUrl = httpsUrl(contactSettings.mapEmbedUrl);
document.querySelector('#open-find').addEventListener('click', () => {
  if (mapUrl && !map.querySelector('iframe')) {
    const frame = document.createElement('iframe');
    frame.title = 'AEDL 위치 지도';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.src = mapUrl;
    map.replaceChildren(frame);
  } else if (!mapUrl && contactSettings.address) {
    map.textContent = '지도가 아직 등록되지 않았습니다.';
  }
  find.showModal();
});
find.querySelector('[data-close-contact]').addEventListener('click', () => find.close());
