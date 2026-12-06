import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBarcodeSymbols } from '../barcode-image.mjs';
test('reads a retail EAN product from a photo symbol',()=>{
 assert.equal(parseBarcodeSymbols([{format:'EAN13',symbologyIdentifier:']E0',text:'8806581083928'}])?.gtin,'08806581083928');
});
test('merges a retail and GS1 label for the same product without treating them as two drugs',()=>{
 assert.deepEqual(parseBarcodeSymbols([
  {format:'EAN13',symbologyIdentifier:']E0',text:'8806416075227'},
  {format:'DataMatrix',symbologyIdentifier:']d2',text:'(01)08806416075227(17)270306(10)F00387'}
 ]),{gtin:'08806416075227',code:'8806416075227',expiry:'2027-03-06',lot:'F00387',serial:''});
});
test('rejects different products or conflicting expiry/lot in the same picture',()=>{
 assert.throws(()=>parseBarcodeSymbols([
  {format:'EAN13',text:'8806581083928'},{format:'EAN13',text:'8806416075227'}
 ]),{name:'MultipleBarcodeError'});
 assert.throws(()=>parseBarcodeSymbols([
  {format:'DataMatrix',symbologyIdentifier:']d2',text:'(01)08806416075227(10)FIRST'},
  {format:'Code128',symbologyIdentifier:']C1',text:'(01)08806416075227(10)SECOND'}
 ]),{name:'MultipleBarcodeError'});
 assert.equal(parseBarcodeSymbols([{format:'QRCode',text:'8806581083928'}]),null);
 assert.equal(parseBarcodeSymbols([{format:'EAN13',text:'8806581083929'}]),null);
});
