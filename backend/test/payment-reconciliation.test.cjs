const { test } = require('node:test');
const assert = require('node:assert/strict');
require('ts-node/register/transpile-only');
const { PaymentService } = require('../src/payment/payment.service');
process.env.WECHAT_RECONCILE_ENABLED = 'true';

test('second JSAPI order leaves the first pending', async () => {
  const orders = [];
  const service = new PaymentService({ paymentOrder: {
    create: async ({data}) => { orders.push(data); return data; },
  }});
  service.requireWechatOfficialOpenId = async () => 'openid';
  service.generateWechatJsapiPayParams = async () => ({});
  for (let i = 0; i < 2; i++) await service.createH5JsapiOrder('u', {amount:25, credits:2500});
  assert.deepEqual(orders.map(o => o.status), ['pending','pending']);
});

test('reconcile cancelled payment once, ignoring invalid or unpaid trades', async () => {
  const orders = ['valid','missing','wrong','unpaid','no-id','other'].map(id => ({
    id, orderNo:id, amount:25, credits:2500, userId:'u', status:'cancelled', orderType:'recharge',
  }));
  let balance = 20, locked = false;
  const entries = [], lots = [];
  const tx = {
    $queryRaw: async () => { locked = true; },
    paymentOrder: {
      findMany: async ({where}) => {
        assert.deepEqual([...where.status.in].sort(), ['cancelled','expired','pending']);
        return orders;
      },
      findUnique: async () => { assert.ok(locked); locked=false; return orders[0]; },
      count: async () => 1,
      update: async ({data}) => Object.assign(orders[0],data),
    },
    creditAccount: {
      findUnique: async () => ({id:'a',balance}),
      update: async ({data}) => ({balance: balance += data.balance.increment}),
    },
    creditLot: {create: async ({data}) => { lots.push(data); return {id:'lot'}; }},
    creditTransaction: {create: async ({data}) => entries.push(data)},
  };
  const service = new PaymentService({...tx,$transaction:fn=>fn(tx)},null,null,null,{
    getMembershipCreditPolicy:async()=>({fixedCreditExpireDays:0}),
  });
  service.wechatPay = {query: async ({out_trade_no:id})=>({status:200,data:{
    out_trade_no:id==='other'?'mismatch':id, trade_state:id==='unpaid'?'NOTPAY':'SUCCESS',
    transaction_id:id==='no-id'?null:'trade', success_time:'2026-12-28T20:59:37+08:00',
    amount:id==='missing'?undefined:{total:id==='wrong'?2499:2500},
  }})};
  service.logger = {log(){},warn(){},error(e){assert.match(e,/orderNo=other$/)}};
  const processSuccess = service.processPaymentSuccess.bind(service);
  const calls = [];
  service.processPaymentSuccess = (...args) => { calls.push(args[0]); return processSuccess(...args); };
  await service.reconcileWechatRecharges();
  await service.reconcileWechatRecharges();
  assert.deepEqual(calls,['valid','valid']);
  assert.equal(orders[0].status,'paid');
  assert.equal(balance,2520);
  assert.equal(lots.length,1);
  assert.equal(entries.length,1);
  assert.equal(entries[0].orderId,'valid');
});

