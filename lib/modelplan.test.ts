import { test } from "node:test";
import assert from "node:assert/strict";
import { planModels, sameName } from "./modelplan";
import { suitsFor } from "./profiles";
import { CATALOG } from "./catalog";

const modes = [
  { id: "rapide", model: "qwen3.5:9b" },
  { id: "polyvalent", model: "qwen3.5:9b" },
  { id: "reflechi", model: "gemma4:26b-a4b-it-qat" },
  { id: "deep", model: "qwen4:35b-a3b" },
];

test("sameName: with or without :latest", () => {
  assert.ok(sameName("embeddinggemma", "embeddinggemma:latest"));
  assert.ok(sameName("qwen3.5:9b", "qwen3.5:9b"));
  assert.ok(!sameName("qwen3.5:9b", "qwen3.5:4b"));
});

test("planModels: used, missing, unused, indexing kept separate", () => {
  const plan = planModels({
    installed: [
      { name: "qwen3.5:9b", size: 6 },
      { name: "gemma4:26b-a4b-it-qat", size: 15 },
      { name: "embeddinggemma:latest", size: 1 },
      { name: "qwen3.5:4b", size: 3 },
      { name: "llama3:8b", size: 4 },
    ],
    modes,
    embed: "embeddinggemma",
  });
  assert.deepEqual(plan.used, [
    { id: "qwen3.5:9b", modes: ["rapide", "polyvalent"] },
    { id: "gemma4:26b-a4b-it-qat", modes: ["reflechi"] },
  ]);
  assert.deepEqual(plan.missing, [{ id: "qwen4:35b-a3b", modes: ["deep"] }]);
  assert.deepEqual(plan.unused, [
    { id: "qwen3.5:4b", bytes: 3 },
    { id: "llama3:8b", bytes: 4 },
  ]);
  assert.equal(plan.embedReady, true);
});

test("planModels: a model picked by hand for a mode is never unused", () => {
  const plan = planModels({
    installed: [{ name: "devstral-small-2:24b", size: 15 }],
    modes: [{ id: "code", model: "devstral-small-2:24b" }],
    embed: "embeddinggemma",
  });
  assert.deepEqual(plan.unused, []);
  assert.equal(plan.embedReady, false);
});

test("suitsFor: which machine it fits (#27)", () => {
  // 9B: fits entirely (32k context) from a 12 GB card and a 16 GB Mac
  const small = suitsFor("qwen3.5:9b");
  assert.ok(small.nvidia !== undefined && small.nvidia <= 12);
  assert.ok(small.apple !== undefined && small.apple <= 16);
  // 19 GB MoE: fits entirely only on a big card, but runs earlier by spilling into RAM
  const moe = suitsFor("glm-4.7-flash");
  assert.ok(moe.nvidia !== undefined && moe.nvidia >= 24);
  assert.ok(moe.nvidiaSpill !== undefined && moe.nvidiaSpill < moe.nvidia!);
  // A dense model never "spills" usefully
  assert.equal(suitsFor("devstral-small-2:24b").nvidiaSpill, undefined);
});

test("catalog: every chat model says what it is suggested for, with modes that exist", () => {
  const modes = ["rapide", "polyvalent", "reflechi", "code", "code_plus", "web", "deep"];
  for (const m of CATALOG.filter((c) => !c.caps.includes("embed"))) {
    assert.ok(m.suggested && m.suggested.length > 0, m.id);
    for (const x of m.suggested!) assert.ok(modes.includes(x), `${m.id} → ${x}`);
  }
});
