const {test}=require('node:test');
const assert=require('node:assert/strict');
const {generateTymText}=require('./dist/ai/services/tym-text');
test('one request per call, no partial success',async t=>{
 Object.assign(process.env,{TYM_ENABLED_MODELS:'glm-5.2,deepseek-v4-pro-0813',TYM_API_KEY:'test',TYM_SITE:'global'});
 const calls=[],logs=[];
 t.mock.method(require('@nestjs/common').Logger.prototype,'log',line=>logs.push(JSON.parse(line)));
 const body=': keepalive\r\ndata: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}\n\ndata: {"id":"abc","choices":[{"delta":{"content":"中文"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"回复"},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"usage":{"total_tokens":123}}\n\ndata: [DONE]\n\n';
 let next=body;
 t.mock.method(global,'fetch',async (url,opts)=>{
   calls.push(JSON.parse(opts.body));
   if(typeof next!=='string')return next;
   return new Response(new ReadableStream({start(c){for(const byte of Buffer.from(next))c.enqueue(Uint8Array.of(byte));c.close()}}),{headers:{'Content-Type':'text/event-stream','x-oneapi-request-id':'req123'}});
 });
 const run=async()=>generateTymText('glm-5.2','private');
 assert.deepEqual(await run(),{text:'中文回复'});
 assert.equal(logs[0].total_tokens,123);assert.equal(logs[0].requestId,'req123');
 assert.equal(calls[0].stream_options.include_usage,true);
 for(next of [body.split('[DONE]')[0],body.replace('stop','length'),'data: {"error":{}}\n','data: xxx\n',new Response('',{status:524})])await assert.rejects(run);
 next=Response.json({choices:[{message:{content:'ok'},finish_reason:'stop'}]});
 assert.deepEqual(await run(),{text:'ok'});
 next=Response.json({choices:[{message:{content:'old'}}]});
 assert.deepEqual(await generateTymText('deepseek-v4-pro-0813','private'),{text:'old'});
 assert.equal(calls.length,8);assert.equal(calls[7].stream,undefined);
 assert.doesNotMatch(JSON.stringify(logs),/private|中文|hidden/);
});
