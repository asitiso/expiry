// Real bundled ZXing WASM, independently generated EAN bars, no OCR service.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_PACKAGE||'playwright');
const root=path.resolve(__dirname,'..');
(async()=>{const browser=await chromium.launch({channel:'chrome',headless:true});try{
 const page=await browser.newPage();await page.route('https://decoder.test/**',route=>{const name=new URL(route.request().url()).pathname.slice(1);if(!name)return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Barcode decoder test</title>'});const file=path.join(root,name);return route.fulfill({contentType:name.endsWith('.wasm')?'application/wasm':'application/javascript',body:fs.readFileSync(file)});});
 await page.goto('https://decoder.test/');
 const result=await page.evaluate(async()=>{
  const digits='8806581083928',left=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  const parity=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'][Number(digits[0])];
  const invert=bits=>bits.replace(/[01]/g,c=>c==='0'?'1':'0');
  let bars='101';for(let i=0;i<6;i++){const bits=left[Number(digits[i+1])];bars+=parity[i]==='L'?bits:invert([...bits].reverse().join(''));}bars+='01010';for(const d of digits.slice(7))bars+=invert(left[Number(d)]);bars+='101';
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="480" height="220"><rect width="100%" height="100%" fill="white"/>'+[...bars].map((v,i)=>v==='1'?`<rect x="${40+i*4}" y="20" width="4" height="180" fill="black"/>`:'').join('')+'</svg>';
  const img=new Image();img.src='data:image/svg+xml;base64,'+btoa(svg);await img.decode();const canvas=document.createElement('canvas');canvas.width=480;canvas.height=220;canvas.getContext('2d').drawImage(img,0,0);const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
  const {decodeBarcodePhoto}=await import('/barcode-image.mjs');return decodeBarcodePhoto(new File([blob],'ean.png',{type:'image/png'}),undefined,{fast:true});
 });
 assert.equal(result?.gtin,'08806581083928');console.log('PASS real ZXing WASM decodes an EAN-13 photo in the first-photo fast path.');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
