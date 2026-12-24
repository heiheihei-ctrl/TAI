import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandTymCards } from '../src/config/tymPalette.ts';

test('unreachable group stays disabled with a distinct status', () => {
  const [card] = expandTymCards({
    nodeKey: 'nano2', status: 'normal',
    metadata: { tymModels: [{ id: 'gemini-nano-banana-2.1', label: 'Nano Banana 2.1', enabled: false, reason: 'unreachable' }] },
  });
  assert.equal(card.status, 'coming_soon');
  assert.equal(card.metadata.tymUnavailable, true);
  assert.equal(card.metadata.tymReason, 'unreachable');
});

test('a verified but disconnected card can be added with the connection warning', () => {
  const [card] = expandTymCards({
    nodeKey: 'gptImage2', status: 'normal',
    metadata: { tymModels: [{ id: 'gpt-image-2.6-flare', enabled: true, canGenerate: false, reason: 'unreachable' }] },
  });
  assert.equal(card.status, 'normal');
  assert.equal(card.metadata.tymReason, 'unreachable');
  assert.equal(card.metadata.defaultData.linglongImageModel, 'gpt-image-2.6-flare');
});

test('independent TYM cards set the requested model and keep unavailable variants disabled', () => {
  const cards = (nodeKey, ids) => expandTymCards({
    nodeKey, status: 'normal', configSummary: 'old',
    metadata: { tymModels: ids.map((id, i) => ({ id, label: id, enabled: i === 0 })) },
  });
  const video = cards('doubaoVideo', ['MiniMax-H3', 'doubao-seedance-2-5-260628']);
  assert.equal(video[0].metadata.defaultData.vendorKey, 'tym-h3');
  assert.equal(video[0].metadata.defaultData.resolution, '768P');
  assert.equal(video[0].configSummary, 'MiniMax-H3');
  assert.equal(video[1].metadata.defaultData.seedanceModel, 'seedance-2.5');
  assert.equal(video[1].status, 'coming_soon');
  assert.equal(video[1].metadata.tymUnavailable, true);
  assert.equal(cards('textChat', ['glm-5.2'])[0].metadata.defaultData.linglongTextModel, 'glm-5.2');
  const gpt = cards('gptImage2', ['gpt-image-2.6-flare']);
  assert.equal(gpt[0].metadata.defaultData.linglongImageModel, 'gpt-image-2.6-flare');
});
