import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const query = (await readFile(new URL("./report-play-paid-accounts.sql", import.meta.url), "utf8"))
  .replaceAll(":'month_start'", "$1").replace(":'orders'", "$2");
const db = new PGlite();
const sku = "chart_radar_crypto_monthly";
const charge = "2024-12-02T01:00:00Z";
const order = (index) => "GPA.0000-0000-0000-" + String(index).padStart(5, "0");
const hash = (id) => createHash("sha256").update(id).digest("hex");
const receipt = (id, fields = {}) => ({
  order_hash: hash(id), product_id: sku, charged_at: charge, state: "PROCESSED",
  charged: 29000, refunded: 0, is_test: false, is_trial: false, ...fields
});
async function ledger(id, user, product = sku, provider = "revenuecat") {
  await db.query("insert into subscriptions values ($1,$2,$3,$4)", [provider, id, product, user]);
}
async function report(items) {
  const [result] = (await db.query(query, ["2024-12-01", JSON.stringify(items)])).rows;
  return Object.fromEntries(Object.entries(result).map(([k,v]) => [k,v === null ? null : Number(v)]));
}

try {
  await db.exec("create table subscriptions(provider text, provider_payment_id text, provider_product_id text, user_id text)");
  const original = order(1), renewal = original + "..0", second = order(2);
  await ledger(original, "customer-one");
  await ledger(renewal, "customer-one", sku + ":monthly");
  await ledger(second, "customer-two");
  const absent = await report([]);
  assert.equal(absent.reviewed_orders, 0);
  assert.equal(absent.matched_paid_accounts, null);

  const paid = receipt(original, {charged_at:"2024-11-30T15:00:00Z"});
  const partlyRefunded = receipt(renewal, {state:"PARTIALLY_REFUNDED", refunded:10000});
  const finalSecond = receipt(second, {charged_at:"2024-12-31T14:59:59.999Z"});
  assert.deepEqual(await report([paid, paid, partlyRefunded, finalSecond]), {
    reviewed_orders:3, matched_paid_accounts:2, matched_paid_orders:3,
    orders_needing_review:0, excluded_orders:0, outside_month:0
  });
  assert.equal((await report([paid,receipt(renewal,{state:"REFUNDED",refunded:29000})])).matched_paid_accounts, 1);
  assert.equal((await report([receipt(original,{is_trial:true,charged:0}),partlyRefunded])).matched_paid_accounts, 1);
  for (const excluded of [{is_test:true}, {is_trial:true}, {charged:0}, {state:"REFUNDED"},
    {state:"CANCELED"}, {state:"PARTIALLY_REFUNDED", refunded:29000}]) {
    assert.equal((await report([receipt(original,excluded)])).excluded_orders, 1);
  }
  for (const charged_at of ["2024-11-30T14:59:59.999Z","2024-12-31T15:00:00Z"]) {
    assert.equal((await report([receipt(original,{charged_at})])).outside_month, 1);
  }
  for (const unknown of [{state:"PENDING"}, {state:"PENDING", charged:0}, {state:"PENDING_REFUND"},
    {is_test:null}, {is_trial:null}, {charged:-1}, {charged:null}, {refunded:null},
    {refunded:31000}, {state:"PARTIALLY_REFUNDED",refunded:0}, {refunded:1},
    {charged:"NaN"}, {charged_at:null}, {order_hash:"invalid"}, {product_id:"another_app"}]) {
    assert.equal((await report([receipt(original,unknown)])).orders_needing_review, 1, JSON.stringify(unknown));
  }
  const conflict = await report([paid,{...paid,state:"REFUNDED"}]);
  assert.equal(conflict.reviewed_orders,1);
  assert.equal(conflict.orders_needing_review,1);
  assert.equal(conflict.matched_paid_accounts,0);

  const unseen = original + "..1";
  assert.equal((await report([receipt(unseen)])).orders_needing_review,1);
  await ledger(unseen,"customer-one",sku,"other_provider");
  assert.equal((await report([receipt(unseen)])).orders_needing_review,1);
  await ledger(original,"customer-two");
  assert.equal((await report([paid])).orders_needing_review,1);
  console.log("Play order review passed: exact renewals, separate customers, trials, tests, refunds, KST boundaries, conflicting and missing evidence.");
} finally {
  await db.close();
}
