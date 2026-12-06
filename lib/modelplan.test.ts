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

test("sameName : avec ou sans :latest", () => {
  assert.ok(sameName("embeddinggemma", "embeddinggemma:latest"));
  assert.ok(sameName("qwen3.5:9b", "qwen3.5:9b"));
  assert.ok(!sameName("qwen3.5:9b", "qwen3.5:4b"));
});

test("planModels : utilisés, manquants, inutilisés, indexation à part", () => {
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

test("planModels : un modèle choisi à la main pour un mode n'est jamais inutilisé", () => {
  const plan = planModels({
    installed: [{ name: "devstral-small-2:24b", size: 15 }],
    modes: [{ id: "code", model: "devstral-small-2:24b" }],
    embed: "embeddinggemma",
  });
  assert.deepEqual(plan.unused, []);
  assert.equal(plan.embedReady, false);
});

test("suitsFor : pour quelle machine (#27)", () => {
  // 9B : tient entier (contexte 32k) dès une carte de 12 Go et un Mac de 16 Go
  const small = suitsFor("qwen3.5:9b");
  assert.ok(small.nvidia !== undefined && small.nvidia <= 12);
  assert.ok(small.apple !== undefined && small.apple <= 16);
  // MoE 19 Go : entier seulement sur une grosse carte, mais tourne avant en débordant en RAM
  const moe = suitsFor("glm-4.7-flash");
  assert.ok(moe.nvidia !== undefined && moe.nvidia >= 24);
  assert.ok(moe.nvidiaSpill !== undefined && moe.nvidiaSpill < moe.nvidia!);
  // Un dense ne « déborde » jamais utilement
  assert.equal(suitsFor("devstral-small-2:24b").nvidiaSpill, undefined);
});

test("catalogue : chaque modèle de discussion dit à quoi on le suggère, avec des modes qui existent", () => {
  const modes = ["rapide", "polyvalent", "reflechi", "code", "code_plus", "web", "deep"];
  for (const m of CATALOG.filter((c) => !c.caps.includes("embed"))) {
    assert.ok(m.suggested && m.suggested.length > 0, m.id);
    for (const x of m.suggested!) assert.ok(modes.includes(x), `${m.id} → ${x}`);
  }
});
