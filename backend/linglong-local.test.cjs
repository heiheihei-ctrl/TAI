// Run with node -r ts-node/register/transpile-only linglong-local.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { generateTymImage } = require('./src/ai/services/tym-image');
const { VideoProviderService } = require('./src/ai/services/video-provider.service');
const { tymNodeConfigs, assertTymModelEnabled } = require('./src/ai/services/tym-catalog');

test('TYM catalog membership does not authorize unverified media endpoints', async t => {
  Object.assign(process.env, { DEPLOYMENT_BRAND:'linglong', TYM_SITE:'', TYM_ENABLED_MODELS:'',
    TYM_API_KEY:'test', TYM_SD_T_API_KEY:'', TYM_OFFICIAL_API_KEY:'' });
  const calls = [];
  t.mock.method(global,'fetch',async url=>{
    calls.push(String(url));
    return Response.json({data:['glm-5.3','kimi-k3.1-pro','MiniMax-H3','glm-5.2'].map(id=>({id}))});
  });
  const models = (await tymNodeConfigs([])).flatMap(n=>n.metadata?.tymModels || []);
  for (const id of ['glm-5.3','kimi-3.1','kimi-3.1-video']) {
    const item=models.find(m=>m.id===id);
    assert.equal(item.canGenerate,false);
    assert.equal(item.enabled,false);
    await assert.rejects(assertTymModelEnabled(id),/已暂停提交/);
  }
  for(const model of ['glm-5.3','kimi-3.1']) await assert.rejects(generateTymImage({model,prompt:'test'}),/已暂停提交/);
  const service=Object.create(VideoProviderService.prototype);
  const opts={provider:'doubao',vendorKey:'tym-kimi',seedanceModel:'seedance-2.0',prompt:'test'};
  await assert.rejects(service.checkTymVideoAccess(opts),/已暂停提交/);
  await assert.rejects(service.generateVideo(opts),/已暂停提交/);
  for(const id of ['MiniMax-H3','glm-5.2']) assert.equal(await assertTymModelEnabled(id),'test');
  assert.deepEqual(calls,['https://token.tym.com.cn/v1/models']);
});
