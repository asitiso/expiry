const fixedLengths = { '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 };
const variableFields = new Set(['10', '21', '22', '30', '37', '240', '241', '250', '251']);
const groupSeparator = '\u001d';

function validGtin(value) {
  if (!/^(?:\d{8}|\d{12,14})$/.test(value)) return false;
  let sum = 0;
  for (let offset = 0; offset < value.length; offset++) {
    sum += Number(value[value.length - 1 - offset]) * (offset % 2 ? 3 : 1);
  }
  return sum % 10 === 0;
}

function expiryFromGs1(value) {
  if (!/^\d{6}$/.test(value)) return '';
  const date = '20' + value.slice(0, 2) + '-' + value.slice(2, 4) + '-' + value.slice(4, 6);
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : '';
}

function readFields(text) {
  const attributes = new Map();
  const remember = (ai, value) => {
    if (!attributes.has(ai)) attributes.set(ai, value);
    else if (attributes.get(ai) !== value) attributes.set(ai, '');
  };

  if (text.startsWith('(')) {
    const markers = [...text.matchAll(/\((\d{2,4})\)/g)];
    for (let i = 0; i < markers.length; i++) {
      const marker = markers[i];
      const end = markers[i + 1]?.index ?? text.length;
      const value = text.slice(marker.index + marker[0].length, end).trim().replace(/\x1d+$/, '');
      remember(marker[1], value);
    }
    return attributes;
  }

  let offset = 0;
  while (offset < text.length) {
    if (text[offset] === groupSeparator) {
      offset++;
      continue;
    }
    const shortAi = text.slice(offset, offset + 2);
    const longAi = text.slice(offset, offset + 3);
    const ai = variableFields.has(longAi) ? longAi : shortAi;
    offset += ai.length;
    if (fixedLengths[ai]) {
      const value = text.slice(offset, offset + fixedLengths[ai]);
      if (value.length !== fixedLengths[ai] || !/^\d+$/.test(value)) break;
      remember(ai, value);
      offset += value.length;
    } else if (variableFields.has(ai)) {
      const separator = text.indexOf(groupSeparator, offset);
      const end = separator < 0 ? text.length : separator;
      remember(ai, text.slice(offset, end));
      offset = end;
    } else {
      break;
    }
  }
  return attributes;
}

function lotOrSerial(value) {
  return typeof value === 'string' && /^[\x21-\x7e]{1,20}$/.test(value) ? value : '';
}

export function parseBarcode(raw) {
  const text = String(raw ?? '').trim()
    .replace(/^(?:u(?=\]d\d)|[dc](?=\]E\d)|j(?=\]C\d))/i, '')
    .replace(/^\][a-z]\d/i, '')
    .replace(/<(?:GS|FNC1)>|\[GS\]/gi, groupSeparator);
  if (!text || text.length > 512) return null;
  const standalone = /^\d+$/.test(text) && [8, 12, 13, 14].includes(text.length);
  const fields = standalone ? new Map([['01', text]]) : readFields(text);
  const product = fields.get('01');
  if (!validGtin(product) || (!standalone && product.length !== 14)) return null;
  const gtin = product.padStart(14, '0');
  const code = gtin.startsWith('0880') ? gtin.slice(1) : product;
  return {
    gtin,
    code,
    expiry: expiryFromGs1(fields.get('17')),
    lot: lotOrSerial(fields.get('10')),
    serial: lotOrSerial(fields.get('21'))
  };
}

const catalogRequests = new Map();

function loadCatalogShard(prefix, query, fetchFile) {
  const key = prefix + query;
  if (!catalogRequests.has(key)) {
    const request = fetchFile(new URL('./catalog/' + prefix + '.json' + query, import.meta.url))
      .then(async response => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error('Product catalog request failed');
        return { names: await response.json(), isLocal: response.headers.get('X-Expiry-Local-Catalog') === '1' };
      })
      .catch(() => {
        catalogRequests.delete(key);
        return null;
      });
    catalogRequests.set(key, request);
  }
  return catalogRequests.get(key);
}

export async function lookupProductName(code, fetchFile = fetch) {
  if (!/^880\d{10}$/.test(code)) return '';
  const prefix = code.slice(0, 7);
  const catalog = await loadCatalogShard(prefix, '', fetchFile);
  const name = catalog?.names?.[code];
  if (typeof name === 'string') return name;
  if (!catalog?.isLocal) return '';
  const newer = await loadCatalogShard(prefix, '?source=web', fetchFile);
  const updatedName = newer?.names?.[code];
  return typeof updatedName === 'string' ? updatedName : '';
}
