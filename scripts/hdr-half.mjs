// Makes half-resolution copies of the Radiance HDR skies (2K -> 1K) for phones and lower quality tiers.
// Reads RGBE (run-length encoded scanlines), averages 2x2 blocks in linear float, writes RLE RGBE.
// Usage: node scripts/hdr-half.mjs public/assets/sky/*.hdr   (writes name_1k.hdr next to each input)
import fs from 'node:fs';

function readHdr(buf) {
  let pos = 0;
  const line = () => { let s = ''; while (buf[pos] !== 0x0a) s += String.fromCharCode(buf[pos++]); pos++; return s; };
  if (!line().startsWith('#?')) throw new Error('not a Radiance HDR file');
  for (let l = line(); l !== ''; l = line()) { /* header lines up to the blank one */ }
  const m = /-Y (\d+) \+X (\d+)/.exec(line());
  if (!m) throw new Error('unsupported HDR orientation');
  const h = +m[1], w = +m[2];
  const out = new Float32Array(w * h * 3);
  const scan = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    if (buf[pos] === 2 && buf[pos + 1] === 2 && ((buf[pos + 2] << 8) | buf[pos + 3]) === w) {
      pos += 4; // new-style RLE: each of the 4 channels run-length encoded separately
      for (let c = 0; c < 4; c++) {
        for (let x = 0; x < w;) {
          let n = buf[pos++];
          if (n > 128) { n -= 128; const v = buf[pos++]; while (n--) scan[(x++) * 4 + c] = v; }
          else { while (n--) scan[(x++) * 4 + c] = buf[pos++]; }
        }
      }
    } else {
      for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) scan[x * 4 + c] = buf[pos++];
    }
    for (let x = 0; x < w; x++) {
      const e = scan[x * 4 + 3];
      const f = e ? Math.pow(2, e - 136) : 0; // 2^(e-128) / 256
      const k = (y * w + x) * 3;
      out[k] = scan[x * 4] * f; out[k + 1] = scan[x * 4 + 1] * f; out[k + 2] = scan[x * 4 + 2] * f;
    }
  }
  return { w, h, data: out };
}

function writeHdr({ w, h, data }) {
  const head = Buffer.from(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${h} +X ${w}\n`, 'ascii');
  const chunks = [head];
  const scan = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const r = data[i * 3], g = data[i * 3 + 1], b = data[i * 3 + 2];
      const v = Math.max(r, g, b);
      if (v < 1e-32) { scan[x * 4] = scan[x * 4 + 1] = scan[x * 4 + 2] = scan[x * 4 + 3] = 0; continue; }
      const e = Math.ceil(Math.log2(v) + 1e-9);
      const sc = 256 / Math.pow(2, e);
      scan[x * 4] = Math.min(255, Math.floor(r * sc)); scan[x * 4 + 1] = Math.min(255, Math.floor(g * sc));
      scan[x * 4 + 2] = Math.min(255, Math.floor(b * sc)); scan[x * 4 + 3] = e + 128;
    }
    // new-style RLE scanline: marker, then each channel as runs (>128) or literal spans (<=128)
    const out = [2, 2, (w >> 8) & 255, w & 255];
    for (let c = 0; c < 4; c++) {
      let x = 0;
      while (x < w) {
        let run = 1;
        while (x + run < w && run < 127 && scan[(x + run) * 4 + c] === scan[x * 4 + c]) run++;
        if (run >= 3) { out.push(128 + run, scan[x * 4 + c]); x += run; continue; }
        let lit = 0;
        while (x + lit < w && lit < 128) {
          const a = scan[(x + lit) * 4 + c];
          if (x + lit + 2 < w && scan[(x + lit + 1) * 4 + c] === a && scan[(x + lit + 2) * 4 + c] === a) break;
          lit++;
        }
        out.push(lit);
        for (let k = 0; k < lit; k++) out.push(scan[(x + k) * 4 + c]);
        x += lit;
      }
    }
    chunks.push(Buffer.from(out));
  }
  return Buffer.concat(chunks);
}

for (const file of process.argv.slice(2)) {
  if (file.endsWith('_1k.hdr')) continue;
  const img = readHdr(fs.readFileSync(file));
  const w = img.w >> 1, h = img.h >> 1;
  const half = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const a = (yy, xx) => img.data[((y * 2 + yy) * img.w + x * 2 + xx) * 3 + c];
    half[(y * w + x) * 3 + c] = (a(0, 0) + a(0, 1) + a(1, 0) + a(1, 1)) / 4;
  }
  const outFile = file.replace(/\.hdr$/, '_1k.hdr');
  fs.writeFileSync(outFile, writeHdr({ w, h, data: half }));
  console.log(`${outFile}  ${w}x${h}  ${(fs.statSync(outFile).size / 1e6).toFixed(2)} MB`);
}
