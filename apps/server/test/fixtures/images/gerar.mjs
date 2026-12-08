// Gera as imagens de teste da T055 (research R11). Uso, na raiz do repositório:
//   node apps/server/test/fixtures/images/gerar.mjs
// As bases JPEG e WebP saem do Chromium do Playwright (canvas → toDataURL), sem dependência nova;
// a base PNG e as variantes (EXIF/GPS, animação, bomba, truncado, poliglota) são montadas aqui,
// byte a byte. Os arquivos gerados ficam versionados: os testes não rodam este script.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { chromium } from "@playwright/test";

const DIR = dirname(fileURLToPath(import.meta.url));
const out = (name, bytes) => writeFileSync(join(DIR, name), bytes);

const u32be = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const u32le = (n) => Buffer.from([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);
const u16be = (n) => Buffer.from([(n >>> 8) & 255, n & 255]);

function pngChunk(type, data) {
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  return Buffer.concat([u32be(data.length), td, u32be(crc32(td))]);
}
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ihdr = (w, h) => pngChunk("IHDR", Buffer.concat([u32be(w), u32be(h), Buffer.from([8, 6, 0, 0, 0])]));

// ---------------------------------------------------------------- bases pelo Chromium

const browser = await chromium.launch();
const page = await browser.newPage();
const urls = await page.evaluate(() => {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 48;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 64, 48);
  grad.addColorStop(0, "#1d4ed8");
  grad.addColorStop(1, "#f59e0b");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 48);
  const jpeg = c.toDataURL("image/jpeg", 0.9);
  // metade transparente para o WebP com alfa (VP8X + ALPH)
  g.clearRect(32, 0, 32, 48);
  const webp = c.toDataURL("image/webp", 0.9);
  return { jpeg, webp };
});
await browser.close();
const fromDataUrl = (u) => Buffer.from(u.slice(u.indexOf(",") + 1), "base64");
const baseJpg = fromDataUrl(urls.jpeg);
const baseWebp = fromDataUrl(urls.webp);
if (baseWebp.toString("ascii", 12, 16) !== "VP8X") throw new Error("o Chromium não gerou VP8X");

// PNG 32×24 RGBA com degradê
const raw = Buffer.alloc((32 * 4 + 1) * 24);
for (let y = 0; y < 24; y++) {
  raw[y * 129] = 0;
  for (let x = 0; x < 32; x++) raw.set([x * 8, y * 10, 128, 255], y * 129 + 1 + x * 4);
}
const pngIdat = pngChunk("IDAT", deflateSync(raw));
const pngEnd = pngChunk("IEND", Buffer.alloc(0));
const basePng = Buffer.concat([PNG_SIG, ihdr(32, 24), pngIdat, pngEnd]);

out("base.jpg", baseJpg);
out("base.png", basePng);
out("base.webp", baseWebp);

// ---------------------------------------------------------------- EXIF com GPS

/** TIFF big-endian: IFD0 (Orientation, ImageDescription "GPSLAT…", ponteiro GPS) + IFD GPS. */
function exifTiff(orientation) {
  const desc = Buffer.from("GPSLAT -23.5505 -46.6333\0", "ascii");
  const entries0 = 3;
  const ifd0Size = 2 + entries0 * 12 + 4;
  const descOff = 8 + ifd0Size;
  const gpsOff = descOff + desc.length + (desc.length % 2);
  const gpsEntries = 2;
  const gpsSize = 2 + gpsEntries * 12 + 4;
  const latOff = gpsOff + gpsSize;
  const entry = (tag, type, count, value) => Buffer.concat([u16be(tag), u16be(type), u32be(count), value]);
  const short = (v) => Buffer.concat([u16be(v), Buffer.alloc(2)]);
  const ifd0 = Buffer.concat([
    u16be(entries0),
    entry(0x010e, 2, desc.length, u32be(descOff)),
    entry(0x0112, 3, 1, short(orientation)),
    entry(0x8825, 4, 1, u32be(gpsOff)),
    u32be(0),
  ]);
  const gps = Buffer.concat([
    u16be(gpsEntries),
    entry(0x0001, 2, 2, Buffer.from("S\0\0\0", "ascii")),
    entry(0x0002, 5, 3, u32be(latOff)),
    u32be(0),
  ]);
  const lat = Buffer.concat([u32be(23), u32be(1), u32be(30), u32be(1), u32be(1980), u32be(100)]);
  return Buffer.concat([
    Buffer.from("MM\0*", "ascii"),
    u32be(8),
    ifd0,
    desc,
    Buffer.alloc(desc.length % 2),
    gps,
    lat,
  ]);
}

/** Depois do SOI e dos APP0: APP1 EXIF (Orientation=6 e GPS), APP13 e um COM com marcador. */
function jpegWithExif(jpg) {
  let o = 2;
  while (jpg[o] === 0xff && jpg[o + 1] === 0xe0) o += 2 + jpg.readUInt16BE(o + 2);
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "ascii"), exifTiff(6)]);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), u16be(exif.length + 2), exif]);
  const iptc = Buffer.from("Photoshop 3.0\0GPSLAT iptc", "ascii");
  const app13 = Buffer.concat([Buffer.from([0xff, 0xed]), u16be(iptc.length + 2), iptc]);
  const note = Buffer.from("GPSLAT comentario", "ascii");
  const com = Buffer.concat([Buffer.from([0xff, 0xfe]), u16be(note.length + 2), note]);
  return Buffer.concat([jpg.subarray(0, o), app1, app13, com, jpg.subarray(o)]);
}
out("foto-gps.jpg", jpegWithExif(baseJpg));

// PNG com eXIf e tEXt (mesmos pixels da base)
const pngExif = pngChunk("eXIf", exifTiff(1));
const pngText = pngChunk("tEXt", Buffer.from("Comment\0GPSLAT png", "latin1"));
out("metadados.png", Buffer.concat([PNG_SIG, ihdr(32, 24), pngText, pngExif, pngIdat, pngEnd]));

// WebP com alfa + EXIF + XMP (flags 0x08 e 0x04 ligadas no VP8X)
function webpChunk(fourcc, data) {
  const pad = data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([Buffer.from(fourcc, "ascii"), u32le(data.length), data, pad]);
}
function riff(chunks) {
  const body = Buffer.concat(chunks);
  return Buffer.concat([
    Buffer.from("RIFF", "ascii"),
    u32le(body.length + 4),
    Buffer.from("WEBP", "ascii"),
    body,
  ]);
}
function webpChunks(webp) {
  const list = [];
  let o = 12;
  while (o < webp.length) {
    const size = webp.readUInt32LE(o + 4);
    const next = o + 8 + size + (size % 2);
    list.push(webp.subarray(o, next));
    o = next;
  }
  return list;
}
const [vp8x, ...rest] = webpChunks(baseWebp);
const dirtyVp8x = Buffer.from(vp8x);
dirtyVp8x[8] |= 0x08 | 0x04;
out(
  "transparente.webp",
  riff([
    dirtyVp8x,
    ...rest,
    webpChunk("EXIF", exifTiff(1)),
    webpChunk("XMP ", Buffer.from('<x:xmpmeta xmlns:x="adobe:ns:meta/">GPSLAT xmp</x:xmpmeta>', "utf8")),
  ]),
);

// ---------------------------------------------------------------- hostis

// SVG com extensão .png
out(
  "svg-disfarcado.png",
  Buffer.from(
    '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>\n',
    "utf8",
  ),
);

// PNG pequeno que declara 50000×50000 (bomba de descompressão)
const bombIdat = pngChunk("IDAT", deflateSync(Buffer.alloc(16 * 1024)));
out("bomba-50k.png", Buffer.concat([PNG_SIG, ihdr(50_000, 50_000), bombIdat, pngEnd]));

// APNG: acTL (2 quadros, laço infinito) + fcTL antes do IDAT
const actl = pngChunk("acTL", Buffer.concat([u32be(2), u32be(0)]));
const fctl = pngChunk(
  "fcTL",
  Buffer.concat([
    u32be(0),
    u32be(32),
    u32be(24),
    u32be(0),
    u32be(0),
    u16be(1),
    u16be(10),
    Buffer.from([0, 0]),
  ]),
);
out("animado.png", Buffer.concat([PNG_SIG, ihdr(32, 24), actl, fctl, pngIdat, pngEnd]));

// WebP animado: VP8X com a flag de animação, ANIM e um ANMF com o bitstream da base
const animVp8x = Buffer.from(vp8x);
animVp8x[8] = 0x02;
const frameData = Buffer.concat(rest);
const anmfHeader = Buffer.concat([
  Buffer.alloc(6), // x, y
  Buffer.from([63, 0, 0, 47, 0, 0]), // largura-1, altura-1
  Buffer.from([100, 0, 0, 0]), // duração e flags
]);
out(
  "animado.webp",
  riff([
    animVp8x,
    webpChunk("ANIM", Buffer.from([0, 0, 0, 0, 0, 0])),
    webpChunk("ANMF", Buffer.concat([anmfHeader, frameData])),
  ]),
);

// JPEG cortado no meio da varredura
out("truncado.jpg", baseJpg.subarray(0, Math.floor(baseJpg.length * 0.6)));

// Poliglota: JPEG válido seguido de HTML e de um ZIP mínimo depois do EOI
const zipEnd = Buffer.from([0x50, 0x4b, 0x05, 0x06, ...Buffer.alloc(18)]);
out(
  "poliglota.jpg",
  Buffer.concat([
    baseJpg,
    Buffer.from("<html><script>alert(document.cookie)</script></html>", "utf8"),
    zipEnd,
  ]),
);

console.log("imagens de teste geradas em", DIR);
