import { describe, expect, test } from "vitest";
import { hangCh, splitPiecesByLine } from "./code-lines";

describe("hangCh", () => {
  test("baris tanpa indentasi: potongan lanjutan menjorok 2 karakter", () => {
    expect(hangCh("npm test")).toBe(2);
  });
  test("mengikuti indentasi spasi dan tab (tab = 2)", () => {
    expect(hangCh("    return x;")).toBe(6);
    expect(hangCh("\t\treturn x;")).toBe(6);
  });
  test("melewati awalan diff", () => {
    expect(hangCh("+  const a = 1;", 1)).toBe(5);
  });
  test("dibatasi supaya baris yang sangat dalam tetap punya ruang baca", () => {
    expect(hangCh(`${" ".repeat(40)}x`)).toBe(24);
    expect(hangCh(`${" ".repeat(16)}x`)).toBe(18); // lanjutan tetap di kanan awal kode
  });
});

describe("splitPiecesByLine", () => {
  test("memecah sorotan yang melewati baris baru tanpa mengubah teks", () => {
    const lines = splitPiecesByLine([
      { text: "echo a\nrm ", danger: false },
      { text: "-rf", danger: true },
      { text: " x\n", danger: false },
    ]);
    expect(lines.map((line) => line.map((p) => p.text).join(""))).toEqual(["echo a", "rm -rf x", ""]);
    expect(lines[1]?.[1]).toEqual({ text: "-rf", danger: true });
  });
});
