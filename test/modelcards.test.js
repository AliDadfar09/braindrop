import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyModelCards } from "../src/lib/modelcards.js";

const ref = (id, extra = {}) => ({ kind: "model", id, scope: "runtime", confidence: "high", ...extra });

test("only explicit, exact public model and dataset IDs receive card requests", async () => {
  const references = [ref("Owner/A"), ref("Owner/A"), ref("Owner/Data", {kind:"dataset",scope:"config"}),
    ref("gpt-4o"), ref("../outside"), ref("Owner/A@dev"), ref("Owner/Secret", {scope:"test"}),
    ref("Owner/Example", {confidence:"mention"})];
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push([url, opts.redirect, opts.credentials]);
    return Response.json(url.includes("/datasets/") ? {id:"Owner/Data", tags:["license:cc0-1.0"]}
      : {id:"Owner/A",sha:"a".repeat(40),cardData:{license:"GPL-3.0-only"}});
  };
  const rows = await verifyModelCards({references}, {fetchImpl});
  assert.deepEqual(calls, [
    ["https://huggingface.co/api/models/Owner/A", "error", "omit"],
    ["https://huggingface.co/api/datasets/Owner/Data", "error", "omit"],
  ]);
  assert.equal(rows[0].status, "verified");
  assert.equal(rows[0].revision, "a".repeat(40));
  assert.equal(rows[0].flags[0].code, "COPYLEFT");
  assert.equal(rows[1].license, "cc0-1.0");
  assert.equal(rows.length, 5);
  assert.ok(rows.slice(2).every(r => r.status === "unverified" && !r.source));
});

test("offline and request caps protect large inventories", async () => {
  const references = Array.from({length:22}, (_, i) => ref("Org/M" + i));
  let calls = 0;
  const fetchImpl = async () => { calls++; return new Response(null, {status:404}); };
  const offline = await verifyModelCards({references}, {offline:true,fetchImpl});
  assert.ok(offline.every(row => row.reason === "offline"));
  assert.equal(calls,0);
  const online = await verifyModelCards({references}, {fetchImpl});
  assert.equal(calls,16);
  assert.equal(online[16].reason,"request limit");
  assert.equal(online[0].reason,"HTTP 404");
});

test("case mismatch, private metadata, ambiguity, oversize and network errors are unverified", async () => {
  const references = ["Owner/A","Owner/B","Owner/C","Owner/D","Owner/E"].map(id=>ref(id));
  const fetchImpl = async url => {
    if (url.endsWith("/A")) return Response.json({id:"owner/a",cardData:{license:"mit"}});
    if (url.endsWith("/B")) return Response.json({id:"Owner/B",private:true,cardData:{license:"mit"}});
    if (url.endsWith("/C")) return Response.json({id:"Owner/C",cardData:{license:["mit","apache-2.0"]}});
    if (url.endsWith("/D")) return new Response("x".repeat(530000));
    throw Error("sensitive details");
  };
  const rows = await verifyModelCards({references}, {fetchImpl});
  assert.ok(rows.every(row => row.status === "unverified" && row.license === null));
  assert.equal(rows[3].reason,"metadata too large");
  assert.doesNotMatch(JSON.stringify(rows),/sensitive details/);
});
