import { parseBarcode } from './barcode.mjs';

const decoderOptions = { formats: ['DataMatrix', 'EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128'], tryHarder: true, tryRotate: true, tryInvert: true, textMode: 'HRI' };
let readerPromise;
export function parseBarcodeSymbols(symbols) {
  let product = null;
  for (const symbol of symbols) {
    if (!['EAN13', 'EAN8', 'UPCA', 'UPCE'].includes(symbol.format) && ![']d2', ']C1'].includes(symbol.symbologyIdentifier)) continue;
    const value = parseBarcode(symbol.text);
    if (!value) continue;
    if (!product) { product = value; continue; }
    if (product.gtin !== value.gtin || ['expiry', 'lot', 'serial'].some(field => product[field] && value[field] && product[field] !== value[field])) {
      const error = new Error('한 번에 약품 한 개의 바코드만 화면에 넣어주세요.');
      error.name = 'MultipleBarcodeError';
      throw error;
    }
    for (const field of ['expiry', 'lot', 'serial']) if (!product[field]) product[field] = value[field];
  }
  return product;
}

function loadReader() {
  if (!readerPromise) {
    readerPromise = import('./vendor/zxing/reader/index.js').then(module => {
      module.prepareZXingModule({
        overrides: { locateFile: () => new URL('./vendor/zxing/zxing_reader.wasm', import.meta.url).href }
      });
      return module.readBarcodes;
    }).catch(error => {
      readerPromise = undefined;
      throw error;
    });
  }
  return readerPromise;
}

async function readSymbols(read, pixels) {
  return parseBarcodeSymbols(await read(pixels, decoderOptions));
}

export async function decodeBarcodePhoto(photo, signal, { fast = false } = {}) {
  const read = await loadReader();
  signal?.throwIfAborted();
  const original = await readSymbols(read, photo);
  if (original) return original;

  // Tight crops help cylindrical labels and scans with a busy background.
  const bitmap = await createImageBitmap(photo).catch(() => null);
  if (!bitmap) return null;
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const crops = [
      [0.12, 0.20, 0.76, 0.68], [0, 0.30, 0.63, 0.58], [0.37, 0.30, 0.63, 0.58],
      [0, 0, 0.65, 0.65], [0.35, 0, 0.65, 0.65], [0, 0.35, 0.65, 0.65],
      [0.35, 0.35, 0.65, 0.65]
    ];
    for (const [left, top, cw, ch] of fast ? crops.slice(0, 1) : crops) {
      signal?.throwIfAborted();
      const width = Math.round(bitmap.width * cw);
      const height = Math.round(bitmap.height * ch);
      const scale = Math.min(1, 1700 / Math.max(width, height));
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      ctx.drawImage(bitmap, bitmap.width * left, bitmap.height * top, width, height, 0, 0, canvas.width, canvas.height);
      const value = await readSymbols(read, ctx.getImageData(0, 0, canvas.width, canvas.height));
      if (value) return value;
    }
    return null;
  } finally {
    bitmap.close();
  }
}
