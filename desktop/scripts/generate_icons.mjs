/**
 * Zero-dependency PNG icon generator for mindcraft-mcgavin Desktop (Phase D3).
 * Produces a crisp emerald-and-obsidian Minecraft-inspired companion block icon:
 *   - desktop/assets/icon.png (512x512 — BrowserWindow & electron-builder)
 *   - desktop/assets/tray-icon.png (32x32 — OS System Tray)
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(__dirname, '../assets');

function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc ^= buf[i];
        for (let k = 0; k < 8; k++) {
            crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
    const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const stride = width * 4;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        const rowStart = y * (stride + 1);
        raw[rowStart] = 0; // filter: None
        rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
    }
    const compressed = zlib.deflateSync(raw, { level: 9 });

    return Buffer.concat([
        signature,
        makeChunk('IHDR', ihdr),
        makeChunk('IDAT', compressed),
        makeChunk('IEND', Buffer.alloc(0)),
    ]);
}

function renderCompanionIcon(size) {
    const rgba = Buffer.alloc(size * size * 4);
    const radius = Math.floor(size * 0.18);

    const setPx = (x, y, r, g, b, a = 255) => {
        if (x < 0 || y < 0 || x >= size || y >= size) return;
        const idx = (y * size + x) * 4;
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = a;
    };

    const inRoundedRect = (x, y, pad, rad) => {
        const x0 = pad;
        const y0 = pad;
        const x1 = size - 1 - pad;
        const y1 = size - 1 - pad;
        if (x < x0 || x > x1 || y < y0 || y > y1) return false;
        const cx = x < x0 + rad ? x0 + rad : x > x1 - rad ? x1 - rad : x;
        const cy = y < y0 + rad ? y0 + rad : y > y1 - rad ? y1 - rad : y;
        const dx = x - cx;
        const dy = y - cy;
        return dx * dx + dy * dy <= rad * rad;
    };

    const pad = Math.floor(size * 0.04);
    const border = Math.max(2, Math.floor(size * 0.035));

    // Background obsidian rounded tile with emerald border
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            if (!inRoundedRect(x, y, pad, radius)) continue;
            const inner = inRoundedRect(x, y, pad + border, Math.max(2, radius - border));
            if (!inner) {
                setPx(x, y, 16, 185, 129, 255); // emerald-500 border
            } else {
                // subtle vertical obsidian gradient
                const t = y / size;
                const r = Math.round(15 + t * 8);
                const g = Math.round(23 + t * 14);
                const b = Math.round(42 + t * 16);
                setPx(x, y, r, g, b, 255);
            }
        }
    }

    // Crisp 8x8 pixel-art friendly companion face centered in the tile
    // 0=none, 1=emerald-light, 2=emerald-mid, 3=emerald-dark, 4=white eye, 5=obsidian pupil
    const sprite = [
        [0, 2, 1, 1, 1, 1, 2, 0],
        [2, 1, 1, 1, 1, 1, 1, 2],
        [2, 1, 4, 5, 1, 5, 4, 2],
        [2, 1, 4, 5, 1, 5, 4, 2],
        [2, 2, 1, 1, 1, 1, 2, 2],
        [3, 2, 5, 1, 1, 5, 2, 3],
        [3, 2, 2, 5, 5, 2, 2, 3],
        [0, 3, 3, 2, 2, 3, 3, 0],
    ];
    const palette = {
        1: [52, 211, 153],  // emerald-400
        2: [16, 185, 129],  // emerald-500
        3: [5, 150, 105],   // emerald-600
        4: [241, 245, 249], // slate-100
        5: [15, 23, 42],    // slate-900
    };

    const gridPx = Math.floor(size * 0.62);
    const cell = gridPx / 8;
    const offset = Math.floor((size - gridPx) / 2);

    for (let gy = 0; gy < 8; gy++) {
        for (let gx = 0; gx < 8; gx++) {
            const code = sprite[gy][gx];
            if (!code) continue;
            const [r, g, b] = palette[code];
            const xStart = Math.floor(offset + gx * cell);
            const xEnd = Math.floor(offset + (gx + 1) * cell);
            const yStart = Math.floor(offset + gy * cell);
            const yEnd = Math.floor(offset + (gy + 1) * cell);
            for (let y = yStart; y < yEnd; y++) {
                for (let x = xStart; x < xEnd; x++) {
                    setPx(x, y, r, g, b, 255);
                }
            }
        }
    }

    return encodePng(size, size, rgba);
}

fs.mkdirSync(ASSETS_DIR, { recursive: true });
fs.writeFileSync(path.join(ASSETS_DIR, 'icon.png'), renderCompanionIcon(512));
fs.writeFileSync(path.join(ASSETS_DIR, 'tray-icon.png'), renderCompanionIcon(32));
console.log('Generated desktop/assets/icon.png (512x512) and tray-icon.png (32x32)');
