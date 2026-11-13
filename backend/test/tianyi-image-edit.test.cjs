const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const undici = require('undici');

const source = fs.readFileSync(require.resolve('../src/ai/services/tianyi-cloud.service.ts'), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021,
  experimentalDecorators: true, emitDecoratorMetadata: false,
} }).outputText;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
const imageUrl = 'https://assets.example.com/cropped.png';

function createService(fetch, resolvedAddress = '93.184.216.34') {
  const exports = {};
  vm.runInNewContext(code, {
    exports, Buffer, Blob, FormData, Headers, URL, AbortController, AbortSignal, setTimeout, clearTimeout,
    require: name => {
      if (name === 'undici') return { ...undici, fetch, Agent: class extends undici.Agent {
        constructor(options) { super(options); this.testConnect = options.connect; }
      } };
      if (name === 'node:dns/promises') return { lookup: async host => {
        const family = require('node:net').isIP(host);
        return [{ address: family ? host : resolvedAddress, family: family || 4 }];
      } };
      if (name.includes('deployment-brand')) return { getDeploymentBrand: () => 'linglong' };
      return require(name);
    },
  });
  const config = { TIANYI_SEEDANCE_API_KEY: 'test-key', TIANYI_SEEDANCE_BASE_URL: 'https://gateway.example.com' };
  const service = new exports.TianyiCloudService({ get: key => config[key] });
  service.logger = { log() {}, warn() {}, debug() {}, error() {} };
  return service;
}

function success() {
  return new undici.Response(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] }), {
    headers: { 'Content-Type': 'application/json' },
  });
}

for (const count of [1, 2]) {
  test(`uploads ${count} reference image(s) as binary multipart files through the real request wrapper`, async () => {
    const urls = [imageUrl, 'https://assets.example.com/second.png'].slice(0, count);
    const downloaded = [];
    let submitted = false;
    const service = createService(async (url, init) => {
      if (urls.includes(url)) {
        downloaded.push(url);
        assert.equal(init.headers?.Authorization, undefined, 'never send upstream credentials to image hosts');
        const pinned = await new Promise((resolve, reject) => {
          init.dispatcher.testConnect.lookup('assets.example.com', { all: true }, (err, addresses) => {
            if (err) reject(err); else resolve(addresses);
          });
        });
        assert.deepEqual(pinned, [{ address: '93.184.216.34', family: 4 }]);
        return new undici.Response(png, { headers: { 'Content-Type': 'image/png' } });
      }
      assert.equal(url, 'https://gateway.example.com/v1/images/edits');
      const request = new undici.Request(url, init);
      assert.match(request.headers.get('content-type'), /^multipart\/form-data; boundary=/);
      assert.equal(request.headers.get('authorization'), 'Bearer test-key');
      const form = await request.formData();
      assert.equal(form.get('model'), 'gpt-image-2');
      assert.equal(form.get('prompt'), 'edit the provided crop');
      assert.equal(form.get('size'), '1024x1024');
      assert.equal(form.get('n'), '1');
      assert.equal(form.has('response_format'), false);
      const files = form.getAll(count === 1 ? 'image' : 'image[]');
      assert.equal(files.length, count);
      for (const file of files) {
        assert.equal(file.type, 'image/png');
        assert.ok(file.name.endsWith('.png'));
        assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
      }
      submitted = true;
      return success();
    });
    const result = await service.generateGptImage2({ prompt: 'edit the provided crop', size: '1:1', images: urls });
    assert.equal(submitted, true);
    assert.deepEqual(downloaded, urls);
    assert.equal(result.imageData, `data:image/png;base64,${png.toString('base64')}`);
  });
}

test('uploads mask as a file alongside the reference image', async () => {
  const maskUrl = 'https://assets.example.com/mask.png';
  const service = createService(async (url, init) => {
    if ([imageUrl, maskUrl].includes(url)) return new undici.Response(png, { headers: { 'Content-Type': 'image/png' } });
    const request = new undici.Request(url, init);
    assert.match(request.headers.get('content-type'), /^multipart\/form-data;/);
    const form = await request.formData();
    assert.equal(form.get('mask').type, 'image/png');
    assert.deepEqual(Buffer.from(await form.get('mask').arrayBuffer()), png);
    return success();
  });
  await service.generateGptImage2({ prompt: 'edit', images: [imageUrl], mask: maskUrl });
});

test('text-to-image keeps the generations JSON contract', async () => {
  const service = createService(async (url, init) => {
    assert.equal(url, 'https://gateway.example.com/v1/images/generations');
    assert.equal(init.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(init.body), { model: 'gpt-image-2', prompt: 'draw', n: 1, size: 'auto' });
    return success();
  });
  await service.generateGptImage2({ prompt: 'draw' });
});

test('a failed reference download aborts without issuing a generation request', async () => {
  const requested = [];
  const service = createService(async url => {
    requested.push(url);
    if (url === imageUrl) return new undici.Response('missing', { status: 404 });
    return success();
  });
  await assert.rejects(service.generateGptImage2({ prompt: 'edit', images: [imageUrl] }), /404/);
  assert.deepEqual(requested, [imageUrl]);
});

test('invalid references fail explicitly instead of silently switching to text-to-image', async () => {
  let requests = 0;
  const service = createService(async () => { requests++; return success(); });
  await assert.rejects(service.generateGptImage2({ prompt: 'edit', images: ['blob:unavailable'] }), /参考图/);
  assert.equal(requests, 0);
});

test('non-image reference responses are rejected before submitting to the upstream', async () => {
  const service = createService(async url => {
    if (url === imageUrl) return new undici.Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } });
    return success();
  });
  await assert.rejects(service.generateGptImage2({ prompt: 'edit', images: [imageUrl] }), /图片/);
});

test('private and loopback image destinations are rejected before download', async () => {
  let requests = 0;
  const service = createService(async () => { requests++; return success(); });
  for (const host of ['127.0.0.2', '[::1]', '10.0.0.5', '169.254.169.254', '[::ffff:127.0.0.1]']) {
    await assert.rejects(service.generateGptImage2({ prompt: 'edit', images: [`http://${host}/image.png`] }), /公网|参考图/);
  }
  assert.equal(requests, 0);
});

test('a public hostname resolving to a private address is rejected', async () => {
  let requests = 0;
  const service = createService(async () => { requests++; return success(); }, '192.168.1.1');
  await assert.rejects(service.generateGptImage2({ prompt: 'edit', images: [imageUrl] }), /公网|参考图/);
  assert.equal(requests, 0);
});

test('oversized chunked image downloads abort before any upstream submission', async () => {
  const requested = [];
  const service = createService(async url => {
    requested.push(url);
    if (url !== imageUrl) return success();
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(10 * 1024 * 1024));
      controller.enqueue(new Uint8Array(1));
      controller.close();
    } });
    return new undici.Response(stream, { headers: { 'Content-Type': 'image/png' } });
  });
  await assert.rejects(service.generateGptImage2({ prompt: 'edit', images: [imageUrl] }), /10MB/);
  assert.deepEqual(requested, [imageUrl]);
});

test('combined reference downloads cannot exceed 50MB', async () => {
  let submitted = false;
  const service = createService(async url => {
    if (url.startsWith('https://assets.example.com/')) {
      return new undici.Response(new Uint8Array(9 * 1024 * 1024), { headers: { 'Content-Type': 'image/png' } });
    }
    submitted = true;
    return success();
  });
  const images = Array.from({ length: 6 }, (_, i) => `https://assets.example.com/${i}.png`);
  await assert.rejects(service.generateGptImage2({ prompt: 'edit', images }), /50MB/);
  assert.equal(submitted, false);
});
