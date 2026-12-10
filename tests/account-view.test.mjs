import test from 'node:test';
import assert from 'node:assert/strict';
import { accountView, isFutureAccountMovement } from '../lib/money/account-view.ts';

test('future marker compares actual day, including month/year boundaries',()=>{
  assert.equal(isFutureAccountMovement('2027-01-01','2026-12-31'),true);
  assert.equal(isFutureAccountMovement('2026-12-10','2026-12-09'),true);
  assert.equal(isFutureAccountMovement('2026-12-09','2026-12-09'),false);
  assert.equal(isFutureAccountMovement('2026-12-08','2026-12-09'),false);
  assert.equal(isFutureAccountMovement(undefined,'2026-12-09'),false);
});
test('marker disappears on transaction day regardless of accounting',()=>{
  for (const accounted of [true,false]) {
    const row={dateISO:'2026-12-10',accounted};
    assert.equal(isFutureAccountMovement(row.dateISO,'2026-12-09'),true);
    assert.equal(isFutureAccountMovement(row.dateISO,'2026-12-10'),false);
  }
});

const rows = [
  {id:'nov',dateISO:'2026-11-30',amount:-20,accounted:false},
  {id:'paid',dateISO:'2026-12-03',amount:-30,accounted:true},
  {id:'future',dateISO:'2026-12-12',amount:-50,accounted:false},
  {id:'jan',dateISO:'2027-01-03',amount:-100,accounted:false},
];
const view = (verify=true,nc=false,month='2026-12',data=rows) => accountView(data,1000,month,'2026-12-09',verify,nc);
test('verification shows pending from all months, accounted only from selected month',()=>{
  assert.deepEqual(view().pending.map(x=>x.id),['jan','future','nov']);
  assert.deepEqual(view().accounted.map(x=>x.id),['paid']);
  assert.deepEqual(view(true,false,'2026-11').pending.map(x=>x.id),['jan','future','nov']);
  assert.equal(view(true,false,'2026-11').accounted.length,0);
});
test('accounting moves a row into its own month, without changing balances',()=>{
  const updated=rows.map(x=>x.id==='nov'?{...x,accounted:true}:x);
  const v=view(true,false,'2026-11',updated);
  assert.ok(!v.pending.some(x=>x.id==='nov'));
  assert.deepEqual(v.accounted.map(x=>x.id),['nov']);
  assert.equal(v.todayBalance,view().todayBalance);
});
test('disabled preference keeps a single monthly list and NC filter',()=>{
  assert.deepEqual(view(false).visible.map(x=>x.id),['future','paid']);
  assert.deepEqual(view(false,true).visible.map(x=>x.id),['future']);
  assert.deepEqual(view(true,true).visible.map(x=>x.id),['jan','future','nov']);
});
test('today and selected month end balances have separate date boundaries',()=>{
  const v=view();assert.equal(v.todayBalance,950);assert.equal(v.endBalance,900);
  assert.equal(v.showEndBalance,true);assert.equal(v.endDate,'2026-12-31');
  assert.equal(view(true,false,'2027-01').endBalance,800);
  assert.equal(view(true,false,'2026-11').showEndBalance,false);
});
test('projection disappears without future movements in range, even if future exists later',()=>{
  assert.equal(view(true,false,'2026-12',rows.filter(x=>x.id!=='future')).showEndBalance,false);
  assert.equal(view(true,false,'2026-12',rows.filter(x=>x.dateISO<='2026-12-09')).showEndBalance,false);
});
test('both accounted and unaccounted future movements affect projection, not today',()=>{
  const data=[{id:'a',dateISO:'2026-12-12',amount:200,accounted:true},{id:'b',dateISO:'2026-12-13',amount:-30,accounted:false}];
  const v=view(true,false,'2026-12',data);
  assert.equal(v.todayBalance,1000);assert.equal(v.endBalance,1170);
});
test('signed transfers, refunds and initial balance; cent precision and leap-year end',()=>{
  const data=[{id:'transfer-out',dateISO:'2028-02-01',amount:-20},{id:'transfer-in',dateISO:'2028-02-02',amount:30},{id:'refund',dateISO:'2028-02-29',amount:0.1},{id:'income',dateISO:'2028-02-29',amount:0.2}];
  const v=accountView(data,100,'2028-02','2028-02-02');
  assert.equal(v.todayBalance,110);assert.equal(v.endBalance,110.3);assert.equal(v.endDate,'2028-02-29');
});
test('view calculation does not mutate transactions or their accounting status',()=>{
  const copy=structuredClone(rows);view();assert.deepEqual(rows,copy);
});
