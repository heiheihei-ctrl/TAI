const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { buildTymNodes } = require('../src/ai/services/tym-catalog');

test.beforeEach((t) => {
  const original = process.env;
  process.env = {...original};
  for (const key of Object.keys(process.env)) {
    if (/^TYM_/.test(key)) delete process.env[key];
  }
  t.after(() => { process.env = original; });
});

test('group keys augment the default catalog and isolate submission, polling and cache entries', async (t) => {
  const { tymNodeConfigs, assertTymModelEnabled } = require('../src/ai/services/tym-catalog');
  const { generateTymImage } = require('../src/ai/services/tym-image');
  const { VideoProviderService } = require('../src/ai/services/video-provider.service');
  const videos = Object.create(VideoProviderService.prototype);
  videos.logger = {log(){}, debug(){}, warn(){}, error(){}};
  videos.isOssPublicUrl = () => true;
  const textAndMedia = ['deepseek-v4-pro-0813','glm-5.2','doubao-seedream-5-0-pro-260628','MiniMax-H3'];
  const sd = ['doubao-seedance-2-0-260128','doubao-seedance-2-5-260628'];
  const images = ['gpt-image-2.6-flare','gpt-image-2.6-sunburst','gemini-nano-banana-2.1'];
  Object.assign(process.env, {
    DEPLOYMENT_BRAND:'linglong', TYM_API_KEY:'base-test', TYM_ENABLED_MODELS:textAndMedia.join(','),
    TYM_SD_T_API_KEY:'video-test', TYM_OFFICIAL_API_KEY:'image-test',
  });
  const lookups = [], calls = [];
  t.mock.method(globalThis, 'fetch', async (target, request) => {
    const url = new URL(target);
    assert.equal(url.origin,'https://token.tym.com.cn');
    const key = request.headers.Authorization?.replace('Bearer ','') || url.searchParams.get('key');
    if (url.pathname === '/v1/models') {
      lookups.push(key);
      if (key === 'revoked') return new Response('', {status:403});
      const ids = key === 'video-test' ? [...sd, 'doubao-seedream-4-5-251128'] : images;
      return Response.json({data:ids.map(id=>({id}))});
    }
    calls.push(key);
    if (url.pathname === '/v1/images/generations') {
      assert.equal(JSON.parse(request.body).n, 1);
      return Response.json({data:[{url:'https://example.com/gpt.png'}]});
    }
    if (url.pathname.includes(':generateContent')) {
      return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'YWJj'}}]}}]});
    }
    return Response.json({data:[{url:'https://example.com/image'}],id:'sd',task_id:'h3',
      task:{status:'succeeded',content:{url:'https://example.com/video'}},
      status:'succeeded',content:{video_url:'https://example.com/video'}});
  });
  const enabled = async () => (await tymNodeConfigs([])).flatMap(row => row.metadata.tymModels)
    .filter(m=>m.enabled).map(m=>m.id).sort();
  const [first, second] = await Promise.all([enabled(),enabled()]);
  assert.deepEqual(first,[...textAndMedia,...sd,...images].sort());
  assert.deepEqual(second,first);
  assert.deepEqual(lookups.sort(),['image-test','video-test']);
  assert.doesNotMatch(JSON.stringify(await tymNodeConfigs([])),/base-test|video-test|image-test/);
  for (const model of images) {
    const out = await generateTymImage({model,prompt:'test'});
    if (model.startsWith('gpt-')) assert.equal(out.imageUrl,'https://example.com/gpt.png');
    else assert.equal(out.imageData,'data:image/png;base64,YWJj');
  }
  for (const vendorKey of ['tym','tym-h3']) {
    const result = await videos.generateVideo({provider:'doubao',vendorKey,seedanceModel:'seedance-2.5',prompt:'test'});
    await videos.queryTask('doubao',result.taskId);
  }
  assert.deepEqual(calls,['image-test','image-test','image-test','video-test','video-test','base-test','base-test']);
  process.env.TYM_OFFICIAL_API_KEY='revoked';
  assert.deepEqual(await enabled(),[...textAndMedia,...sd].sort());
  await assert.rejects(assertTymModelEnabled(images[0]), /未开通/);
  delete process.env.TYM_SD_T_API_KEY;
  assert.deepEqual(await enabled(),textAndMedia.sort());
});

test('GPT reference images and masks use multipart edits on TYM', async (t) => {
  const { generateTymImage } = require('../src/ai/services/tym-image');
  const model = 'gpt-image-2.6-flare';
  process.env.TYM_OFFICIAL_API_KEY = 'edit-key';
  process.env.TYM_OFFICIAL_ENABLED_MODELS = model;
  const sample = 'data:image/png;base64,YWJj';
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url),'https://token.tym.com.cn/v1/images/edits');
    assert.equal(init.headers.Authorization, 'Bearer edit-key');
    assert.equal(init.headers['Content-Type'], undefined);
    assert.equal(init.body.get('model'),model);
    assert.equal(init.body.get('image').size,3);
    assert.equal(init.body.get('mask').type,'image/png');
    return Response.json({data:[{b64_json:'YWJj'}]});
  });
  const out = await generateTymImage({model,prompt:'edit',imageUrls:[sample],maskUrl:sample});
  assert.ok(out.imageData);
  await assert.rejects(generateTymImage({model,prompt:'edit',imageUrls:['http://127.0.0.1/x']}), /公网/);
  assert.equal(fetchMock.mock.callCount(),1);
});

test('an unreachable group is retried and never presented as a missing entitlement', async (t) => {
  const { tymNodeConfigs, assertTymModelEnabled } = require('../src/ai/services/tym-catalog');
  const id = 'gpt-image-2.6-sunburst';
  Object.assign(process.env, {
    TYM_API_KEY: 'base-fallback', TYM_ENABLED_MODELS: 'MiniMax-H3',
    TYM_OFFICIAL_API_KEY: 'network-test',
  });
  let now = Date.now(), requests = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => {
    if (++requests === 1) throw new Error('connect timeout');
    return Response.json({data: [{id}]});
  });
  const catalog = async () => (await tymNodeConfigs([])).flatMap(row => row.metadata.tymModels);
  const first = await catalog();
  assert.equal(first.find(m => m.id === id).reason, 'unreachable');
  assert.equal(first.find(m => m.id === 'MiniMax-H3').enabled, true);
  assert.equal(first.find(m => m.id.includes('seedream-4')).reason, undefined);
  await assert.rejects(assertTymModelEnabled(id), { status: 503 });
  assert.equal(requests, 1);
  now += 31000;
  const ready = (await catalog()).find(m => m.id === id);
  assert.equal(ready.enabled, true);
  assert.equal(ready.reason, undefined);
  assert.equal(await assertTymModelEnabled(id), 'network-test');
  await assert.rejects(assertTymModelEnabled('gpt-image-2.6-flare'), { status: 403 });
});

test('verified cards remain editable offline but submissions require a live catalog and follow revocation', async (t) => {
  const { tymNodeConfigs, assertTymModelEnabled } = require('../src/ai/services/tym-catalog');
  const id = 'MiniMax-H3', added = 'doubao-seedream-4-5-251128', other = 'gpt-image-2.6-flare';
  Object.assign(process.env, {
    TYM_API_KEY: 'recover-base', TYM_LAST_KNOWN_MODELS: [id,other].join(','),
    TYM_OFFICIAL_API_KEY: 'offline-image',
  });
  let now = Date.now(), mode = 'offline';
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.headers.Authorization !== 'Bearer recover-base' || mode === 'offline') throw new Error('timeout');
    if (mode === 'revoked') return new Response('', {status:403});
    return Response.json({data:[{id:added}]});
  });
  const lookup = async model => (await tymNodeConfigs([])).flatMap(row=>row.metadata.tymModels).find(m=>m.id===model);
  const card = await lookup(id);
  assert.equal(card.enabled,true);
  assert.equal(card.reason,'unreachable');
  assert.equal(card.canGenerate,false);
  assert.equal((await lookup(other)).enabled,false);
  assert.equal((await lookup(added)).enabled,false);
  await assert.rejects(assertTymModelEnabled(id), {status:503});
  mode = 'online'; now += 31000;
  assert.equal((await lookup(id)).enabled,false);
  assert.equal(await assertTymModelEnabled(added),'recover-base');
  mode = 'offline'; now += 301000;
  assert.equal((await lookup(id)).enabled,false);
  assert.equal((await lookup(added)).reason,'unreachable');
  await assert.rejects(assertTymModelEnabled(added), {status:503});
  mode = 'revoked'; now += 31000;
  await assert.rejects(assertTymModelEnabled(added), {status:403});
  mode = 'offline'; now += 31000;
  assert.equal((await lookup(id)).enabled,false);
  assert.equal((await lookup(added)).enabled,false);
});

test('Linglong replaces old managed routes, preserves utilities and exposes ten checked models', () => {
  const enabled = ['deepseek-v4-pro-0813','glm-5.2','doubao-seedream-5-0-pro-260628','MiniMax-H3'];
  const rows = buildTymNodes([
    {nodeKey: 'doubaoVideo', nameEn:'Seedance', configSummary:'火山方舟', metadata:{vendor:'tianyi'}},
    {nodeKey: 'video'}, {nodeKey:'klingVideo', creditsPerCall:0},
  ], new Set(enabled));
  assert.ok(rows.some(row => row.nodeKey === 'video'));
  assert.doesNotMatch(JSON.stringify(rows), /火山方舟|tianyi|klingVideo/);
  const variants = rows.flatMap(row => row.metadata?.tymModels ?? []);
  assert.equal(new Set(variants.map(v => v.id)).size, 10);
  assert.deepEqual(variants.filter(v => v.enabled).map(v=>v.id).sort(), enabled.sort());
  assert.equal(rows.find(row => row.nodeKey==='doubaoVideo').nameEn, 'MiniMax H3');
});


test('deployed allowlist is restricted to the current catalog, without fetching during outages', async () => {
  const { tymNodeConfigs } = require('../src/ai/services/tym-catalog');
  process.env.TYM_API_KEY = 'placeholder';
  process.env.TYM_ENABLED_MODELS = 'MiniMax-H3,other';
  const rows = await tymNodeConfigs([]);
  const enabled = rows.flatMap(row => row.metadata.tymModels).filter(model => model.enabled);
  assert.deepEqual(enabled.map(model => model.id), ['MiniMax-H3']);
  delete process.env.TYM_API_KEY;
  const missing = await tymNodeConfigs([]);
  assert.equal(missing.some(row => row.metadata.tymModels.some(model => model.enabled)), false);
});

test('text, image, H3 and both Seedance paths only contact TYM, including polling', async (t) => {
  const { generateTymText } = require('../src/ai/services/tym-text');
  const { resolveTymImageModel, generateTymImage } = require('../src/ai/services/tym-image');
  const { VideoProviderService } = require('../src/ai/services/video-provider.service');
  const videos = Object.create(VideoProviderService.prototype);
  videos.logger = {log(){}, debug(){}, warn(){}, error(){}};
  videos.isOssPublicUrl = () => true;
  process.env.DEPLOYMENT_BRAND = 'tai';
  assert.equal(resolveTymImageModel('seedream5Pro'), undefined);
  process.env.DEPLOYMENT_BRAND = 'linglong';
  process.env.TYM_API_KEY='placeholder';
  process.env.TYM_ENABLED_MODELS = buildTymNodes([],new Set())
    .flatMap(row => row.metadata.tymModels.map(model => model.id)).join(',');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (target, request) => {
    const url = new URL(target);
    assert.equal(url.origin,'https://token.tym.com.cn');
    const body = JSON.parse(request.body || '{}');
    calls.push(body.model ?? url.pathname);
    return Response.json({
      choices: [{message:{content:'ok'}}], data: [{url:'https://example.com/ok.png'}],
      task_id:'h3job', id:'videojob', task:{status:'succeeded',content:{url:'https://example.com/video'}},
      status:'succeeded',content:{video_url:'https://example.com/video'}
    });
  });
  for (const model of ['glm-5.2','deepseek-v4-pro-0813']) {
    assert.equal((await generateTymText(model,'test')).text, 'ok');
    assert.equal(calls.at(-1),model);
  }
  for (const [provider,id] of [['seedream5Pro','doubao-seedream-5-0-pro-260628'],
    ['seedream5','doubao-seedream-4-5-251128'],['nano2','gpt-image-2.6-sunburst'],
    ['nano2','gpt-image-2.6-flare'],['nano2','gemini-nano-banana-2.1']]) {
    const model = resolveTymImageModel(provider,id);
    assert.equal(model,id);
    await generateTymImage({model,prompt:'test'});
    assert.ok(calls.at(-1).includes(id));
  }
  for (const [vendorKey,seedanceModel,id] of [['tym-h3','seedance-2.0','MiniMax-H3'],
    ['tianyi','seedance-2.0','MiniMax-H3'],['tym','seedance-2.0','doubao-seedance-2-0-260128'],
    ['tym','seedance-2.5','doubao-seedance-2-5-260628']]) {
    const job = await videos.generateVideo({provider:'doubao',vendorKey,seedanceModel,prompt:'test'});
    assert.equal(calls.at(-1),id);
    assert.equal((await videos.queryTask('doubao',job.taskId)).status,'succeeded');
  }
  const count = calls.length;
  assert.deepEqual(await videos.queryTask('doubao','tianyi-seedance:123'),{status:'failed'});
  assert.equal(calls.length,count);
});

test('old Linglong projects cannot submit unavailable models or poll retired providers', async (t) => {
  const { generateTymImage } = require('../src/ai/services/tym-image');
  const { generateTymText } = require('../src/ai/services/tym-text');
  const { VideoProviderService } = require('../src/ai/services/video-provider.service');
  const videos = Object.create(VideoProviderService.prototype);
  process.env.DEPLOYMENT_BRAND = 'linglong';
  process.env.TYM_API_KEY = 'placeholder';
  process.env.TYM_ENABLED_MODELS = 'MiniMax-H3,doubao-seedream-5-0-pro-260628,deepseek-v4-pro-0813';
  const request = t.mock.method(globalThis,'fetch',async () => {throw Error('no request expected')});
  for (const model of ['gpt-image-2.6-sunburst','gpt-image-2.6-flare','gemini-nano-banana-2.1','doubao-seedream-4-5-251128']) {
    await assert.rejects(generateTymImage({model,prompt:'test'}), /未开通/);
  }
  await assert.rejects(generateTymText('glm-5.2','test'), /未开通/);
  for (const seedanceModel of ['seedance-2.0','seedance-2.5']) {
    await assert.rejects(videos.generateVideo({provider:'doubao',vendorKey:'tym',seedanceModel,prompt:'test'}), /未开通/);
  }
  assert.deepEqual(await videos.queryTask('doubao','old-job'),{status:'failed'});
  const { AiController } = require('../src/ai/ai.controller');
  const api = Object.create(AiController.prototype);
  api.videoProviderService = videos;
  api.imageTaskService = {createTask: () => assert.fail('must not enqueue')};
  api.withCredits = () => assert.fail('must not bill');
  const req = {user: {id: 'test'}};
  const dto = {prompt:'test',aiProvider:'seedream5'};
  await assert.rejects(api.generateImage(dto,req), /未开通/);
  await assert.rejects(api.generateImageAsync(dto,req), /未开通/);
  await assert.rejects(api.textChat({model:'glm-5.2',prompt:'test'},req), /未开通/);
  await assert.rejects(api.generateVideoProvider({provider:'doubao',vendorKey:'tym',prompt:'test'},req), /未开通/);
  assert.equal(request.mock.callCount(),0);
});

test('international catalog maps workflow IDs without granting missing H3', async t => {
  process.env.TYM_SITE = 'global';
  process.env.TYM_API_KEY = 'global-test';
  const { tymNodeConfigs, assertTymModelEnabled, tymModelId } = require('../src/ai/services/tym-catalog');
  const ids = ['dola-seedream-5-0-pro-260628','seedream-4-5-251128','dreamina-seedance-2-0-260128','dreamina-seedance-2-5-260628','glm-5.2'];
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(String(url), 'https://www.tokentym.com/v1/models');
    return Response.json({data:ids.map(id=>({id}))});
  });
  const models = (await tymNodeConfigs([])).flatMap(row=>row.metadata.tymModels);
  assert.deepEqual(models.filter(m=>m.canGenerate).map(m=>tymModelId(m.id)).sort(),ids.sort());
  await assert.rejects(assertTymModelEnabled('MiniMax-H3'), {status:403});
});
