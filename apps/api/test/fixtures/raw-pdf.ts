// A minimal PDF writer for fixtures Chromium cannot produce: pages with /Rotate 90, 180 and 270,
// MediaBoxes whose origin is not (0, 0), and a password-protected file (standard security
// handler, revision 2, 40-bit RC4). Text uses the standard Helvetica font, which is not embedded.
import { createHash } from "node:crypto";

export interface RawPage {
  mediaBox: [number, number, number, number];
  rotate?: number;
  /** Content stream; font resource /F1 is Helvetica. */
  content: string;
}

const PASSWORD_PADDING = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function md5(...parts: Uint8Array[]): Uint8Array {
  const hash = createHash("md5");
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + (s[i] ?? 0) + (key[i % key.length] ?? 0)) & 255;
    const t = s[i] ?? 0;
    s[i] = s[j] ?? 0;
    s[j] = t;
  }
  const out = new Uint8Array(data.length);
  let a = 0;
  let b = 0;
  for (let k = 0; k < data.length; k++) {
    a = (a + 1) & 255;
    b = (b + (s[a] ?? 0)) & 255;
    const t = s[a] ?? 0;
    s[a] = s[b] ?? 0;
    s[b] = t;
    out[k] = (data[k] ?? 0) ^ (s[((s[a] ?? 0) + (s[b] ?? 0)) & 255] ?? 0);
  }
  return out;
}

function padPassword(password: string): Uint8Array {
  const bytes = new TextEncoder().encode(password).slice(0, 32);
  const out = new Uint8Array(32);
  out.set(bytes);
  out.set(PASSWORD_PADDING.subarray(0, 32 - bytes.length), bytes.length);
  return out;
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

interface Security {
  key: Uint8Array;
  o: Uint8Array;
  u: Uint8Array;
  p: number;
  id: Uint8Array;
}

function standardSecurity(userPassword: string, ownerPassword: string): Security {
  const p = -44;
  const id = md5(new TextEncoder().encode("sourcelens-encrypted-fixture"));
  const ownerKey = md5(padPassword(ownerPassword)).subarray(0, 5);
  const o = rc4(ownerKey, padPassword(userPassword));
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, p, true);
  const key = md5(padPassword(userPassword), o, pBytes, id).subarray(0, 5);
  const u = rc4(key, PASSWORD_PADDING);
  return { key, o, u, p, id };
}

function objectKey(security: Security, objectNumber: number): Uint8Array {
  const suffix = Uint8Array.from([
    objectNumber & 0xff,
    (objectNumber >> 8) & 0xff,
    (objectNumber >> 16) & 0xff,
    0,
    0,
  ]);
  return md5(security.key, suffix).subarray(0, Math.min(security.key.length + 5, 16));
}

export function rawPdf(
  pages: RawPage[],
  options: { userPassword?: string; ownerPassword?: string } = {},
): Uint8Array {
  const security = options.userPassword
    ? standardSecurity(options.userPassword, options.ownerPassword ?? "owner")
    : null;
  // Objects: 1 catalog, 2 pages, 3 font, then a page object and a content stream per page.
  const bodies: Array<Uint8Array> = [];
  const latin1 = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  bodies.push(latin1("<< /Type /Catalog /Pages 2 0 R >>"));
  bodies.push(latin1(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`));
  bodies.push(
    latin1("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"),
  );
  pages.forEach((page, i) => {
    const pageNumber = 4 + i * 2;
    const contentNumber = pageNumber + 1;
    const rotate = page.rotate ? ` /Rotate ${page.rotate}` : "";
    bodies.push(
      latin1(
        `<< /Type /Page /Parent 2 0 R /MediaBox [${page.mediaBox.join(" ")}]${rotate} /Contents ${contentNumber} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
      ),
    );
    let stream: Uint8Array = latin1(page.content);
    if (security) stream = rc4(objectKey(security, contentNumber), stream);
    const head = latin1(`<< /Length ${stream.length} >>\nstream\n`);
    const tail = latin1("\nendstream");
    const body = new Uint8Array(head.length + stream.length + tail.length);
    body.set(head);
    body.set(stream, head.length);
    body.set(tail, head.length + stream.length);
    bodies.push(body);
  });
  let encryptNumber = 0;
  if (security) {
    bodies.push(
      latin1(
        `<< /Filter /Standard /V 1 /R 2 /Length 40 /P ${security.p} /O <${hex(security.o)}> /U <${hex(security.u)}> >>`,
      ),
    );
    encryptNumber = bodies.length;
  }

  const chunks: Uint8Array[] = [latin1("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")];
  let length = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  bodies.forEach((body, i) => {
    offsets.push(length);
    const head = latin1(`${i + 1} 0 obj\n`);
    const tail = latin1("\nendobj\n");
    chunks.push(head, body, tail);
    length += head.length + body.length + tail.length;
  });
  let xref = `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  const encrypt = security
    ? ` /Encrypt ${encryptNumber} 0 R /ID [<${hex(security.id)}> <${hex(security.id)}>]`
    : "";
  xref += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R${encrypt} >>\nstartxref\n${length}\n%%EOF\n`;
  chunks.push(latin1(xref));
  return new Uint8Array(Buffer.concat(chunks));
}

const escapePdf = (s: string) =>
  s.replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)");

/** A text matrix [a b c d e f]. */
export type Matrix = [number, number, number, number, number, number];

/** One text line drawn with an explicit text matrix at 14 pt. */
export function textLine(matrix: Matrix, text: string): string {
  return `BT /F1 14 Tf ${matrix.join(" ")} Tm (${escapePdf(text)}) Tj ET`;
}

export type RotatedPage = RawPage & { lines: Array<{ matrix: Matrix; text: string }> };

/**
 * rotated.pdf. Each page has two lines; the first line comes first in reading order.
 * Page 1: no rotation. Page 2: /Rotate 90 with upright user-space text, so it runs down the
 * screen. Page 3: /Rotate 180 and a MediaBox starting at (100, 200), so the text is upside down.
 * Page 4: /Rotate 270, MediaBox starting at (-50, -50), with the text matrix turned so the
 * text reads upright on screen (how landscape pages are usually made).
 */
const ROTATED_SPECS: Array<Omit<RotatedPage, "content">> = [
  {
    mediaBox: [0, 0, 612, 792],
    lines: [
      { matrix: [1, 0, 0, 1, 72, 700], text: "Upright page, first line." },
      { matrix: [1, 0, 0, 1, 72, 680], text: "Upright page, second line." },
    ],
  },
  {
    mediaBox: [0, 0, 612, 792],
    rotate: 90,
    lines: [
      { matrix: [1, 0, 0, 1, 72, 700], text: "Rotated ninety, first line." },
      { matrix: [1, 0, 0, 1, 72, 680], text: "Rotated ninety, second line." },
    ],
  },
  {
    mediaBox: [100, 200, 712, 992],
    rotate: 180,
    lines: [
      { matrix: [1, 0, 0, 1, 172, 900], text: "Rotated half turn, first line." },
      { matrix: [1, 0, 0, 1, 172, 880], text: "Rotated half turn, second line." },
    ],
  },
  {
    mediaBox: [-50, -50, 562, 742],
    rotate: 270,
    lines: [
      { matrix: [0, -1, 1, 0, 100, 600], text: "Landscape page, first line." },
      { matrix: [0, -1, 1, 0, 80, 600], text: "Landscape page, second line." },
    ],
  },
];

export const ROTATED_PAGES: RotatedPage[] = ROTATED_SPECS.map((page) => ({
  ...page,
  content: page.lines.map((l) => textLine(l.matrix, l.text)).join("\n"),
}));

export function rotatedPdf(): Uint8Array {
  return rawPdf(ROTATED_PAGES);
}

export function encryptedPdf(): Uint8Array {
  return rawPdf(
    [
      {
        mediaBox: [0, 0, 612, 792],
        content: textLine([1, 0, 0, 1, 72, 700], "This page is protected by a password."),
      },
    ],
    { userPassword: "sourcelens", ownerPassword: "owner-secret" },
  );
}
