require('ts-node/register/transpile-only');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { BananaProvider } = require('../src/ai/providers/banana.provider');
const { AiController } = require('../src/ai/ai.controller');
const { Nano2Service } = require('../src/ai/services/nano2.service');
const httpClient = require('../src/utils/apimartHttpClient');

const migrations = [
  ['nano_banana', 'gemini-2.5-flash-image-preview'],
  ['nano_banana_2', 'gemini-3.1-flash-image-preview'],
  ['nano_banana_pro', 'gemini-3-pro-image-preview'],
];
const logger = { debug() {}, log() {}, warn() {}, error() {} };

test('image request resolution migrates retired names before routing and billing', () => {
  const context = { logger };
  for (const [retired, current] of migrations) {
    for (const model of [retired, ` ${retired} `, current]) {
      assert.equal(
        AiController.prototype.resolveImageModel.call(context, 'banana', model),
        current,
      );
    }
  }
  assert.equal(
    AiController.prototype.resolveImageModel.call(context, 'nano2', 'gpt-image-2-official'),
    'gpt-image-2-official',
  );
});

test('Banana image payloads use replacement IDs and retain tier-specific resolution', async () => {
  const provider = new BananaProvider({}, {}, {}, {});
  provider.logger = logger;
  const sent = [];
  provider.submitApimartTask = async (payload) => {
    sent.push(payload);
    return 'test-task';
  };
  provider.waitForApimartTask = async () => ({ imageUrl: 'https://example.com/result.png' });
  for (const [retired, current] of migrations) {
    for (const model of [retired, `banana-${retired}`, current]) {
      const result = await provider.generateImageViaApimart({
        model, prompt: 'test', imageSize: '2K',
      });
      assert.equal(sent.at(-1).model, current);
      assert.equal(sent.at(-1).resolution, current.includes('2.5') ? '1K' : '2K');
      assert.equal(result.data.metadata.model, current);
    }
  }
});

test('Nano2 sends replacement IDs to the upstream image endpoint', async () => {
  const originalRequest = httpClient.apimartRequest;
  const sent = [];
  httpClient.apimartRequest = async (request) => {
    sent.push(request.data);
    return { status: 200, data: { data: [{ task_id: 'test-task', status: 'queued' }] } };
  };
  try {
    const service = new Nano2Service({ get: () => undefined }, {});
    service.apiKey = 'test-token';
    service.logger = logger;
    for (const [retired, current] of migrations) {
      const result = await service.generateImage({ model: retired, prompt: 'test' });
      assert.equal(sent.at(-1).model, current);
      assert.equal(result.taskId, 'test-task');
    }
  } finally {
    httpClient.apimartRequest = originalRequest;
  }
});
