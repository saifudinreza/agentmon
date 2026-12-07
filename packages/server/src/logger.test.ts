// FILE INI: TEST ringkasan galat untuk log (#035). Pesan galat tidak boleh pernah sampai ke log: pesan Drizzle memuat SQL dan nilai parameter.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { describeError } from "./logger";

describe("describeError", () => {
  test("hanya nama galat; pesan (yang bisa memuat nilai) tidak ikut", () => {
    expect(describeError(new TypeError("token=abc123 isi pengguna"))).toBe("TypeError");
  });

  test("kode SQLSTATE atau kode jaringan ikut, baik di galat maupun di penyebabnya", () => {
    expect(describeError(Object.assign(new Error("x"), { code: "ECONNRESET" }))).toBe("Error kode=ECONNRESET");
    const wrapped = Object.assign(new Error("Failed query: ... params: rahasia"), { name: "DrizzleQueryError", cause: Object.assign(new Error("y"), { code: "23505" }) });
    expect(describeError(wrapped)).toBe("DrizzleQueryError kode=23505");
  });

  test("kode yang bentuknya tidak wajar (bisa berisi nilai) diabaikan", () => {
    expect(describeError(Object.assign(new Error("x"), { code: "nilai rahasia dengan spasi" }))).toBe("Error");
    expect(describeError(Object.assign(new Error("x"), { code: 42 }))).toBe("Error");
  });

  test("bukan Error: teks umum, tanpa isi nilainya", () => {
    expect(describeError("rahasia")).toBe("galat");
    expect(describeError(undefined)).toBe("galat");
  });
});

describe("penjaga sumber (#035)", () => {
  // Catatan galat tidak boleh memuat `message` atau mengubah galat menjadi teks; pakai describeError. Pengecualian disengaja dibahas di docs/security-e2e.md.
  const EXCLUDED = new Set(["connect.ts", "migrate-cli.ts"]);
  const files = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return files(path);
      return /\.ts$/.test(entry.name) && !/\.(test|contract)\.ts$/.test(entry.name) && !EXCLUDED.has(entry.name) ? [path] : [];
    });

  test("tidak ada logger.error/info yang memuat .message atau String(error)", () => {
    const offenders = files(__dirname).filter((file) => {
      const source = readFileSync(file, "utf8");
      return /logger\??\.(error|info)\([^;]*(\.message|String\((error|e|err)\))/s.test(source);
    });
    expect(offenders).toEqual([]);
  });
});
