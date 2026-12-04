import { mkdir, writeFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import { FINISH_MATERIAL_IDS } from "../packages/engine/src/systems/finishes/catalog";
import { PROP_LOOK_IDS } from "../src/explore/contracts";
import { generateTexture } from "@hearth/look/textures";
import { lookInfo, naturalColor, rgbOf } from "@hearth/look/textures";

const glyphs: Record<string, string> = {
 A:"01110/10001/10001/11111/10001/10001/10001",B:"11110/10001/10001/11110/10001/10001/11110",C:"01111/10000/10000/10000/10000/10000/01111",D:"11110/10001/10001/10001/10001/10001/11110",E:"11111/10000/10000/11110/10000/10000/11111",F:"11111/10000/10000/11110/10000/10000/10000",G:"01111/10000/10000/10111/10001/10001/01111",H:"10001/10001/10001/11111/10001/10001/10001",I:"11111/00100/00100/00100/00100/00100/11111",J:"00111/00010/00010/00010/00010/10010/01100",K:"10001/10010/10100/11000/10100/10010/10001",L:"10000/10000/10000/10000/10000/10000/11111",M:"10001/11011/10101/10101/10001/10001/10001",N:"10001/11001/10101/10011/10001/10001/10001",O:"01110/10001/10001/10001/10001/10001/01110",P:"11110/10001/10001/11110/10000/10000/10000",Q:"01110/10001/10001/10001/10101/10010/01101",R:"11110/10001/10001/11110/10100/10010/10001",S:"01111/10000/10000/01110/00001/00001/11110",T:"11111/00100/00100/00100/00100/00100/00100",U:"10001/10001/10001/10001/10001/10001/01110",V:"10001/10001/10001/10001/10001/01010/00100",W:"10001/10001/10001/10101/10101/10101/01010",X:"10001/10001/01010/00100/01010/10001/10001",Y:"10001/10001/01010/00100/00100/00100/00100",Z:"11111/00001/00010/00100/01000/10000/11111","-":"00000/00000/00000/11111/00000/00000/00000"," ":"00000/00000/00000/00000/00000/00000/00000",
};
const looks = [...FINISH_MATERIAL_IDS, ...PROP_LOOK_IDS];
const cols = 8, tile = 256, pad = 12, labelH = 34;
const cellW = tile + pad, cellH = tile + labelH + pad;
const width = cols * cellW + pad, height = Math.ceil(looks.length / cols) * cellH + pad;
const pixels = Buffer.alloc(width * height * 4);
for(let i = 0; i < pixels.length; i += 4) { pixels[i] = 27; pixels[i+1] = 29; pixels[i+2] = 32; pixels[i+3] = 255; }
const text = (label: string, x: number, y: number) => {
 for (const char of label.toUpperCase().slice(0, 41)) {
  const rows = (glyphs[char] ?? glyphs[" "]).split("/");
  rows.forEach((row, yy) => [...row].forEach((v, xx) => { if (v === "1") {const o=((y+yy)*width+x+xx)*4; pixels[o]=224;pixels[o+1]=224;pixels[o+2]=218;} }));
  x += 6;
 }
};
const started = performance.now();
looks.forEach((look, index) => {
 const generated = generateTexture(look, tile);
 const tint = lookInfo(look).tintable ? rgbOf(naturalColor(look)) : [1,1,1];
 const x0 = index % cols * cellW + pad, y0 = Math.floor(index / cols) * cellH + pad;
 for(let y=0;y<tile;y++) for(let x=0;x<tile;x++) {
  const src=(y*tile+x)*4, dst=((y0+tile-1-y)*width+x0+x)*4;
  const nx=generated.normal[src]!/127.5-1, ny=generated.normal[src+1]!/127.5-1, nz=generated.normal[src+2]!/127.5-1;
  const light=.62+.38*Math.max(0,nx*-.35+ny*.45+nz*.82);
  for(let c=0;c<3;c++) pixels[dst+c]=Math.min(255,generated.albedo[src+c]! * tint[c]! * light);
 }
 text(look,x0,y0+tile+8);text(lookInfo(look).label.normalize("NFD").replace(/[\u0300-\u036f]/g,""),x0,y0+tile+20);
});
function crc32(buf: Buffer) { let crc = 0xffffffff;for(const b of buf) { crc ^= b;for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0); }return (crc^0xffffffff)>>>0; }
function chunk(name: string, data: Buffer) { const type=Buffer.from(name);const n=Buffer.alloc(4);n.writeUInt32BE(data.length);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([n,type,data,crc]); }
const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
const raw=Buffer.alloc(height*(width*4+1));for(let y=0;y<height;y++) pixels.copy(raw,y*(width*4+1)+1,y*width*4,(y+1)*width*4);
await mkdir("/tmp/hearth-explore",{recursive:true});
await writeFile("/tmp/hearth-explore/textures.png",Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]));
console.log(`${looks.length} looks at 256px in ${(performance.now()-started).toFixed(0)}ms. /tmp/hearth-explore/textures.png`);
