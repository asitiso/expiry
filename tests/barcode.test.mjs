import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBarcode } from '../barcode.mjs';

const gtin = '08806578054917';
const expected = { gtin, code: '8806578054917', expiry: '2028-06-04', lot: '000062', serial: 'EXAMPLE0001' };

test('reads GS1 scanner output and preserves lot leading zeroes', () => {
  assert.deepEqual(parseBarcode(`]d201${gtin}1728060410000062\u001d21EXAMPLE0001\r\n`), expected);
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
