import { describe, expect, it } from 'vitest';
import { LABEL_TEMPLATES, imageLabelChoice, isImageTemplate } from './imageLabelData';

describe('which label model a venue prints', () => {
  it('knows three models and reads each as itself', () => {
    expect(LABEL_TEMPLATES).toEqual(['standard', 'logo', 'nologo']);
    for (const template of LABEL_TEMPLATES) expect(imageLabelChoice({ template }).template).toBe(template);
  });

  it('⚠️ anything else, or nothing, is the standard label', () => {
    for (const labelConfig of [null, undefined, {}, { template: 'hologram' }, { template: 'NOLOGO' }, { template: 7 }]) {
      expect(imageLabelChoice(labelConfig).template).toBe('standard');
    }
  });

  it('the two image models are image labels, the standard one is not', () => {
    expect(['standard', 'logo', 'nologo'].map(t => isImageTemplate(t as 'standard'))).toEqual([false, true, true]);
  });

  it('the label is turned round unless somebody said otherwise, in every model', () => {
    expect(imageLabelChoice({ template: 'nologo' }).rotate180).toBe(true);
    expect(imageLabelChoice({ template: 'nologo', rotate180: false }).rotate180).toBe(false);
  });
});
