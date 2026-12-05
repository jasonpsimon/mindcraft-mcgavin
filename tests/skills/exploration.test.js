import { describe, it, expect } from 'vitest';
import { digDown, digUp, goToSurface, scanForCaverns, placeTorchAt, placeBreadcrumbTorch } from '../../src/agent/library/skills/exploration.js';
describe('exploration exports', () => {
  it.each(['digDown', 'digUp', 'goToSurface', 'scanForCaverns', 'placeTorchAt', 'placeBreadcrumbTorch'])(
    'exports %s as a function', (name) => {
      const mod = { digDown, digUp, goToSurface, scanForCaverns, placeTorchAt, placeBreadcrumbTorch };
      expect(typeof mod[name]).toBe('function');
    }
  );
});
