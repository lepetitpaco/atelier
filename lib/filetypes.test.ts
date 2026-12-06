import { test } from "node:test";
import assert from "node:assert/strict";
import { fileKind, fitInside, tableToText } from "./filetypes";

test("fileKind : images, PDF, Office, texte, refusés", () => {
  assert.equal(fileKind("capture.PNG"), "image");
  assert.equal(fileKind("image.png", "image/png"), "image");
  assert.equal(fileKind("photo.jpeg"), "image");
  assert.equal(fileKind("", "image/webp"), "image"); // collé depuis le presse-papiers, sans nom utile
  assert.equal(fileKind("facture.pdf"), "pdf");
  assert.equal(fileKind("x", "application/pdf"), "pdf");
  assert.equal(fileKind("rapport.docx"), "docx");
  assert.equal(fileKind("budget.xlsx"), "xlsx");
  assert.equal(fileKind("data.csv"), "text");
  assert.equal(fileKind("main.ts"), "text");
  assert.equal(fileKind("Makefile"), "text");
  for (const n of ["a.zip", "film.mp4", "setup.exe", "vieux.doc", "slides.pptx"]) assert.equal(fileKind(n), "refused", n);
  assert.equal(fileKind("son", "audio/mpeg"), "refused");
});

test("fitInside : réduit le côté le plus long, n'agrandit jamais", () => {
  assert.deepEqual(fitInside(2560, 1440, 1280), { w: 1280, h: 720 });
  assert.deepEqual(fitInside(1000, 3000, 1280), { w: 427, h: 1280 });
  assert.deepEqual(fitInside(800, 600, 1280), { w: 800, h: 600 });
});

test("tableToText : cellules en tabulations, borné", () => {
  assert.equal(tableToText([["a", "b"], ["1", "2\n3"]]), "a\tb\n1\t2 3");
  assert.match(tableToText(Array.from({ length: 5 }, () => ["x"]), 2), /3 lignes de plus/);
});
