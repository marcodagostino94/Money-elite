import test from 'node:test';
import assert from 'node:assert/strict';
import { remainingVouchers, voucherLabel } from '../lib/money/vouchers.ts';
test('472 euro con buoni da 8: 59 disponibili', () => {
  assert.equal(remainingVouchers(472,8),59);
  assert.equal(voucherLabel(472,8),'59 buoni disponibili');
});
test('saldo iniziale, ricariche senza quantità, spese e rimborsi', () => {
  let balance=800;
  balance+=200; // entrata storica priva di voucher_count
  balance-=66*8;
  assert.equal(remainingVouchers(balance,8),59);
  balance+=16;
  assert.equal(remainingVouchers(balance,8),61);
});
test('aggiornamento saldo offline e trasferimenti senza quantità', () => {
  assert.equal(remainingVouchers(472-24,8),56);
  assert.equal(remainingVouchers(472+200,8),84);
  assert.equal(remainingVouchers(472-16,8),57);
});
test('valore unitario del conto, saldo nullo e arrotondamenti', () => {
  assert.equal(remainingVouchers(70,7),10);
  assert.equal(remainingVouchers(0,8),0);
  assert.equal(remainingVouchers(0.1+0.2,0.1),3);
  assert.equal(remainingVouchers(12,8),1.5);
  assert.equal(remainingVouchers(-8,8),-1);
  assert.equal(remainingVouchers(472,null),59);
});
