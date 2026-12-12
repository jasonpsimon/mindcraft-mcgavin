import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalIndex } from 'vectra';

describe('Vectra 0.15.0 upgrade & crash-recovery patch', () => {
    let tmpDir;

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mindcraft-vectra-'));
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('queries top-K items accurately using the 0.15.0 (vector, query, topK) signature', async () => {
        const index = new LocalIndex(tmpDir);
        await index.createIndex();
        await index.insertItem({ id: 'iron', vector: [1, 0, 0], metadata: { text: 'Iron vein at y=16' } });
        await index.insertItem({ id: 'wood', vector: [0, 1, 0], metadata: { text: 'Oak forest near spawn' } });
        await index.insertItem({ id: 'gold', vector: [0.9, 0.1, 0], metadata: { text: 'Gold in badlands' } });

        const results = await index.queryItems([1, 0, 0], 'iron ore', 2);
        expect(results).toHaveLength(2);
        expect(results[0].item.id).toBe('iron');
        expect(results[1].item.id).toBe('gold');
    });

    it('rotates .bak on updates and recovers from a corrupted primary index.json', async () => {
        const index = new LocalIndex(tmpDir);
        await index.createIndex();
        await index.insertItem({ id: 'first', vector: [1, 0], metadata: { text: 'First item' } });
        await index.insertItem({ id: 'second', vector: [0, 1], metadata: { text: 'Second item' } });

        const indexPath = path.join(tmpDir, 'index.json');
        const bakPath = path.join(tmpDir, 'index.json.bak');
        expect(fs.existsSync(bakPath)).toBe(true);

        // Corrupt primary index.json
        fs.writeFileSync(indexPath, '{corrupted json!!!', 'utf8');

        const reloaded = new LocalIndex(tmpDir);
        const items = await reloaded.listItems();
        expect(items.length).toBeGreaterThanOrEqual(1);
        expect(items.some((i) => i.id === 'first')).toBe(true);
    });

    it('repairs a truncated index.json when .bak is unavailable', async () => {
        const index = new LocalIndex(tmpDir);
        await index.createIndex();
        await index.insertItem({ id: 'one', vector: [1, 0], metadata: { text: 'Item one' } });
        await index.insertItem({ id: 'two', vector: [0, 1], metadata: { text: 'Item two' } });

        const indexPath = path.join(tmpDir, 'index.json');
        const bakPath = path.join(tmpDir, 'index.json.bak');
        if (fs.existsSync(bakPath)) fs.unlinkSync(bakPath);

        // Truncate midway through the second item
        const raw = fs.readFileSync(indexPath, 'utf8');
        const cut = raw.indexOf('"Item two"');
        fs.writeFileSync(indexPath, raw.slice(0, cut), 'utf8');

        const reloaded = new LocalIndex(tmpDir);
        const items = await reloaded.listItems();
        expect(items).toHaveLength(1);
        expect(items[0].id).toBe('one');
    });
});
