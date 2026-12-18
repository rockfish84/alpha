import test from "node:test";
import assert from "node:assert/strict";
import { open, seal, secretKey } from "../lib/secret-box";

const OLD = "old-secret-old-secret-old-secret-0001";
const NEW = "new-secret-new-secret-new-secret-0002";

test("옛 열쇠로 잠근 사본은 새 열쇠로는 안 열리고, 옛 열쇠로 열어 새 열쇠로 다시 잠글 수 있다", () => {
  const oldKey = secretKey(OLD);
  const newKey = secretKey(NEW);
  const sealed = seal("ab12cd34", oldKey);
  assert.match(sealed, /^v1:/);
  assert.equal(open(sealed, oldKey), "ab12cd34");
  assert.equal(open(sealed, newKey), "");

  const resealed = seal(open(sealed, oldKey), newKey);
  assert.equal(open(resealed, newKey), "ab12cd34");
  assert.equal(open(resealed, oldKey), "");
});

test("열쇠를 안 주면 SESSION_SECRET 으로 잠그고 연다", () => {
  process.env.SESSION_SECRET = NEW;
  const sealed = seal("pw-1234");
  assert.equal(open(sealed), "pw-1234");
  assert.equal(open(sealed, secretKey(NEW)), "pw-1234");
  assert.equal(open(sealed, secretKey(OLD)), "");
});

test("빈 값·형식이 다른 값은 빈 문자열", () => {
  assert.equal(seal("", secretKey(OLD)), "");
  assert.equal(open("", secretKey(OLD)), "");
  assert.equal(open("v1:broken", secretKey(OLD)), "");
  assert.equal(open(undefined, secretKey(OLD)), "");
  assert.throws(() => secretKey("short"));
});
