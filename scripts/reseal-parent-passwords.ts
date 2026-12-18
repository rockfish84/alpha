/**
 * SESSION_SECRET 을 바꿀 때 학부모 비밀번호 사본을 새 열쇠로 옮긴다.
 * 사본은 SESSION_SECRET 으로 잠가 두므로, 옮기지 않으면 관리자 화면에 "재발급 필요"로 보인다.
 * (학부모 로그인은 bcrypt 해시로 하므로 옮기기 전에도 계속 된다)
 *
 *   DRY=1 OLD_SESSION_SECRET='옛 값' npx tsx scripts/reseal-parent-passwords.ts   # 확인만
 *   OLD_SESSION_SECRET='옛 값' npx tsx scripts/reseal-parent-passwords.ts         # 옮기기
 *
 * SESSION_SECRET(새 값)·MONGODB_URI 는 .env 에서도 읽는다. OLD_SESSION_SECRET 도 .env 에 잠깐
 * 적어 두고 돌려도 된다 (끝나면 지운다).
 *
 * 여러 번 돌려도 된다. 이미 새 열쇠로 잠긴 사본은 건너뛰고, 옛 열쇠로도 안 열리는 사본은
 * 건드리지 않는다. 새 사본이 같은 비밀번호로 열리는지 확인한 뒤에만 저장한다.
 */
import "dotenv/config";
import mongoose from "mongoose";
import { dbConnect } from "../lib/db";
import { Parent } from "../lib/models";
import { open, seal, secretKey } from "../lib/secret-box";

async function main() {
  const dry = process.env.DRY === "1";
  const oldSecret = process.env.OLD_SESSION_SECRET;
  const newSecret = process.env.SESSION_SECRET;
  if (!oldSecret) {
    throw new Error("OLD_SESSION_SECRET 에 바꾸기 전 SESSION_SECRET 값을 넣어 주세요.");
  }
  if (!newSecret || newSecret.length < 32) {
    throw new Error("SESSION_SECRET 에 새 값(32자 이상)을 넣어 주세요.");
  }
  if (oldSecret === newSecret) {
    throw new Error("OLD_SESSION_SECRET 과 SESSION_SECRET 이 같습니다. SESSION_SECRET 을 새 값으로 바꿔 주세요.");
  }
  const oldKey = secretKey(oldSecret);
  const newKey = secretKey(newSecret);

  await dbConnect();
  const parents = await Parent.find({ passwordSealed: /^v1:/ })
    .select({ username: 1, passwordSealed: 1 })
    .lean();

  let moved = 0;
  let already = 0;
  let raced = 0;
  const failed: string[] = [];
  for (const p of parents) {
    const sealed = String(p.passwordSealed);
    if (open(sealed, newKey)) {
      already += 1;
      continue;
    }
    const plain = open(sealed, oldKey);
    const next = plain ? seal(plain, newKey) : "";
    if (!plain || !next || open(next, newKey) !== plain) {
      failed.push(p.username);
      continue;
    }
    if (!dry) {
      // 그사이 재발급돼 사본이 바뀌었으면 건드리지 않는다 (다시 돌리면 확인된다)
      const res = await Parent.updateOne(
        { _id: p._id, passwordSealed: sealed },
        { $set: { passwordSealed: next } }
      );
      if (!res.modifiedCount) {
        raced += 1;
        continue;
      }
    }
    moved += 1;
  }
  await mongoose.disconnect();

  console.log(`${dry ? "[확인만 · 저장 안 함] " : ""}학부모 비밀번호 사본 ${parents.length}개`);
  console.log(`● 새 열쇠로 ${dry ? "옮길 수 있음" : "옮김"}: ${moved}`);
  console.log(`● 이미 새 열쇠: ${already}`);
  if (raced) console.log(`● 그사이 바뀌어 건너뜀: ${raced} (한 번 더 돌려 주세요)`);
  if (failed.length) {
    console.log(`✖ 옛 열쇠로도 안 열림 ${failed.length}개 (그대로 둠): ${failed.join(", ")}`);
    console.log("  OLD_SESSION_SECRET 이 운영 사이트에서 쓰던 값이 맞는지 확인해 주세요.");
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error("실패:", e instanceof Error ? e.message : e);
  process.exit(1);
});
