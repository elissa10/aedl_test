const widths = [320, 800, 1600, 2560, 3200];

export const cloudImageLimit = 4_000_000;

async function webp(canvas, maximumBytes) {
  for (const quality of [.86, .76, .64, .5]) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    if (!blob || blob.type !== 'image/webp') throw new Error('WebP conversion is unavailable.');
    if (blob.size <= maximumBytes) return blob;
  }
  throw new Error('This image is too large after conversion. Try a smaller source image.');
}

export async function optimizeImage(file, maximumBytes = Infinity) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const sizes = [...new Set(widths.map(width => Math.min(bitmap.width, width)))];
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image conversion is unavailable.');
    const variants = [];
    for (const width of sizes) {
      canvas.width = width;
      canvas.height = Math.max(1, Math.round(bitmap.height * width / bitmap.width));
      if (canvas.height > 3200) {
        canvas.width = Math.max(1, Math.round(width * 3200 / canvas.height));
        canvas.height = 3200;
      }
      if (variants.at(-1)?.width === canvas.width) continue;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await webp(canvas, maximumBytes);
      variants.push({ blob, width: canvas.width });
    }
    return {
      name: file.name,
      alt: file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '),
      ratio: bitmap.width + ' / ' + bitmap.height,
      variants,
    };
  } finally {
    bitmap.close();
  }
}
