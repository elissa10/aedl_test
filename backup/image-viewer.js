export function setImageLink(anchor, href) {
  anchor.href = href;
  if (href.startsWith('#')) {
    anchor.removeAttribute('target');
    anchor.removeAttribute('rel');
  } else {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
  }
}

export function createImageViewer(doc) {
  let dialog, image, link, close;

  function initialize() {
    dialog = doc.createElement('dialog');
    dialog.className = 'image-viewer';
    dialog.setAttribute('aria-label', 'Image preview');
    image = doc.createElement('img');
    close = doc.createElement('button');
    close.type = 'button';
    close.className = 'image-viewer-close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close image preview');
    link = doc.createElement('a');
    link.className = 'image-viewer-link';
    link.textContent = 'Open link ↗';
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    link.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => image.removeAttribute('src'));
    dialog.append(image, link, close);
    doc.body.append(dialog);
  }

  return (src, alt, href) => {
    if (!dialog) initialize();
    image.src = src;
    image.alt = alt;
    link.hidden = !href;
    if (href) setImageLink(link, href);
    dialog.showModal();
    close.focus({ preventScroll: true });
  };
}
