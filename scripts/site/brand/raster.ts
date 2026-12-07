/**
 * Raster renditions of the logo geometry, shared by `npm run brand` (build-brand.ts) and `npm run launcher-art`
 * (build-launcher-art.ts): the emblem as PNG and an ICO container for PNG frames.
 */
import sharp from "sharp";
import { EMBLEM_TIGHT_VIEWBOX } from "../../../src/components/ui/logo/geometry";
import { emblemMarkup, svgDoc, type EmblemDetail, type EmblemKind } from "./svg";

const TITLE = "Nepal Racing";
/** The emblem's drawn extent in the tight view box, 118 units */
export const EMBLEM_TIGHT = Number(EMBLEM_TIGHT_VIEWBOX.split(" ")[2]);

/** The emblem as a standalone SVG, `px` wide (its own 118 units when not given) */
export const emblemSvg = (kind: EmblemKind, detail: EmblemDetail, px?: number) =>
  svgDoc(emblemMarkup(kind, detail), {
    viewBox: EMBLEM_TIGHT_VIEWBOX,
    width: px ?? EMBLEM_TIGHT,
    title: TITLE,
    color: kind === "mono" ? "#000000" : undefined,
  });

export const png = (svg: string) => sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();

/** The emblem drawn edge to edge at `px` */
export const emblemPng = (detail: "full" | "small", px: number) => png(emblemSvg("color", detail, px));

/** An ICO holding PNG images (the format Windows Vista introduced and every browser reads) */
export function ico(images: { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((img, i) => {
    const e = 6 + 16 * i;
    header.writeUInt8(img.size >= 256 ? 0 : img.size, e); // width, 0 means 256
    header.writeUInt8(img.size >= 256 ? 0 : img.size, e + 1); // height
    header.writeUInt8(0, e + 2); // palette size
    header.writeUInt8(0, e + 3); // reserved
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(img.data.length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += img.data.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

/** Reads an ICO's directory: each frame's size and its PNG bytes */
export function icoFrames(file: Buffer): { size: number; data: Buffer }[] {
  const count = file.readUInt16LE(4);
  return Array.from({ length: count }, (_, i) => {
    const e = 6 + 16 * i;
    const len = file.readUInt32LE(e + 8);
    const off = file.readUInt32LE(e + 12);
    return { size: file[e] || 256, data: file.subarray(off, off + len) };
  });
}
