import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lookupProductName, parseBarcode } from '../barcode.mjs';

const gtin = '08806578054917';
const expected = { gtin, code: '8806578054917', expiry: '2028-06-04', lot: '000062', serial: 'EXAMPLE0001' };

test('reads GS1 scanner output and preserves lot leading zeroes', () => {
  assert.deepEqual(parseBarcode(`]d201${gtin}1728060410000062\u001d21EXAMPLE0001\r\n`), expected);
});

test('reads the Newland Data Matrix code ID before its AIM identifier', () => {
  const scanned = 'u]d201088064160752271727030610F00387\u001d21240040A15905';
  assert.deepEqual(parseBarcode(scanned), {
    gtin: '08806416075227', code: '8806416075227', expiry: '2027-03-06',
    lot: 'F00387', serial: '240040A15905'
  });
  assert.equal(parseBarcode(`u]d201${gtin}1728060410uLOT`).lot, 'uLOT');
  assert.equal(parseBarcode(`garbage]d201${gtin}`), null);
});

test('reads retail EAN and UPC codes with Newland code IDs and AIM identifiers', () => {
  const product = { gtin: '08806581083928', code: '8806581083928', expiry: '', lot: '', serial: '' };
  assert.deepEqual(parseBarcode('d]E08806581083928'), product);
  assert.deepEqual(parseBarcode(']E08806581083928'), product);
  assert.deepEqual(parseBarcode('8806581083928'), product);
  assert.deepEqual(parseBarcode('c]E0036000291452'), { ...product, gtin: '00036000291452', code: '036000291452' });
  assert.equal(parseBarcode('x]E08806581083928'), null);
  assert.equal(parseBarcode('d]E08806581083929'), null);
});

test('reads GS1 Code 128 with the paired Newland code ID', () => {
  assert.deepEqual(parseBarcode(`j]C101${gtin}1728060410000062\u001d21EXAMPLE0001`), expected);
});

test('reads parenthesized input and variable fields before the product code', () => {
  assert.deepEqual(parseBarcode(`(10)000062(01)${gtin}(21)EXAMPLE0001(17)280604`), expected);
  assert.deepEqual(parseBarcode(`]C110000062<GS>01${gtin}1728060421EXAMPLE0001`), expected);
});

test('keeps absent expiry or lot empty and never treats a production date as expiry', () => {
  assert.deepEqual(parseBarcode(`01${gtin}11121231`), { ...expected, expiry: '', lot: '', serial: '' });
  assert.deepEqual(parseBarcode('8806578054917'), { ...expected, expiry: '', lot: '', serial: '' });
});

test('rejects a bad check digit and excludes invalid or partial expiry dates', () => {
  assert.equal(parseBarcode('0108806578054918'), null);
  for (const date of ['270229', '281400', '281200', '28060']) {
    assert.equal(parseBarcode(`01${gtin}17${date}`).expiry, '');
  }
});

test('ambiguous repeated attributes remain empty', () => {
  assert.equal(parseBarcode(`(01)${gtin}(17)280604(17)290604`).expiry, '');
  assert.equal(parseBarcode(`(01)${gtin}(10)A(10)B`).lot, '');
});

test('looks up Windows catalog hits locally and fetches a newer online shard only on a local miss', async () => {
  const requests = [];
  const known = '8807123000123';
  const added = '8807123000130';
  const fetchShard = async url => {
    requests.push(url.search);
    return url.search
      ? Response.json({ [known]: '서버 표기', [added]: '신규 약품' })
      : Response.json({ [known]: '내장 약품' }, { headers: { 'X-Expiry-Local-Catalog': '1' } });
  };
  assert.equal(await lookupProductName(known, fetchShard), '내장 약품');
  assert.equal(await lookupProductName(known, fetchShard), '내장 약품');
  assert.deepEqual(requests, ['']);
  assert.equal(await lookupProductName(added, fetchShard), '신규 약품');
  assert.equal(await lookupProductName(added, fetchShard), '신규 약품');
  assert.deepEqual(requests, ['', '?source=web']);
});
