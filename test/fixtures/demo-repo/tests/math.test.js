import test from "node:test";
import assert from "node:assert/strict";
import { add, subtract, safeDivide } from "../src/math.js";

test("add", () => {
  assert.equal(add(2, 3), 5);
});

test("subtract", () => {
  assert.equal(subtract(5, 3), 2);
});

test("safeDivide", () => {
  assert.equal(safeDivide(6, 3), 2);
});
