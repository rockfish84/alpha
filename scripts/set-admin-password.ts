/**
 * 관리자 비밀번호 바꾸기. 앱 화면에서는 관리자 비밀번호를 바꿀 수 없어 이 스크립트를 쓴다.
 *
 *   npx tsx scripts/set-admin-password.ts          # 아이디 admin (SEED_ADMIN_USERNAME 이 있으면 그 값)
 *   npx tsx scripts/set-admin-password.ts 아이디
 *
 * 새 비밀번호는 화면에 보이지 않게 두 번 묻는다. (터미널이 아니면 ADMIN_PASSWORD 환경변수로)
 * MONGODB_URI 는 .env 또는 환경변수에서 읽는다.
 *
 * npm run seed 와 달리 관리자 비밀번호만 바꾸고 데모 학생·세션은 만들지 않는다.
 * 끝나면 관리자 계정 목록을 보여 준다 — 모르는 계정이 있으면 누군가 DB 에 직접 넣은 것이다.
 */
import "dotenv/config";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { createInterface } from "node:readline";
import { dbConnect } from "../lib/db";
import { Admin } from "../lib/models";

const MIN_LENGTH = 10;

/** 입력한 글자를 화면에 찍지 않고 한 줄 받는다. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s) => {
      if (!muted) process.stdout.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function readPassword(): Promise<string> {
  const fromEnv = process.env.ADMIN_PASSWORD;
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) {
    throw new Error("터미널이 아니면 ADMIN_PASSWORD 환경변수로 새 비밀번호를 넘겨 주세요.");
  }
  const first = await askHidden("새 관리자 비밀번호: ");
  const second = await askHidden("한 번 더: ");
  if (first !== second) throw new Error("두 번 입력한 비밀번호가 다릅니다.");
  return first;
}

async function main() {
  const username = (process.argv[2] || process.env.SEED_ADMIN_USERNAME || "admin").trim();
  const password = await readPassword();
  if (password.length < MIN_LENGTH) {
    throw new Error(`비밀번호는 ${MIN_LENGTH}자 이상으로 정해 주세요.`);
  }

  await dbConnect();
  const res = await Admin.updateOne(
    { username },
    { $set: { password: await bcrypt.hash(password, 10) } }
  );
  const admins = await Admin.find().select({ username: 1 }).lean();
  const list = admins.map((a) => a.username).join(", ") || "(없음)";
  await mongoose.disconnect();

  if (!res.matchedCount) {
    throw new Error(`관리자 계정 '${username}' 이 없습니다. 있는 관리자 계정: ${list}`);
  }
  console.log(`✔ '${username}' 비밀번호를 바꿨습니다.`);
  console.log(`● 관리자 계정 목록: ${list}`);
}

main().catch((e) => {
  console.error("실패:", e instanceof Error ? e.message : e);
  process.exit(1);
});
