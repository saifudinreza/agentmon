// FILE INI: TEST ringkasan galat untuk log (#035). Pesan galat tidak boleh pernah sampai ke log: pesan Drizzle memuat SQL dan nilai parameter.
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
