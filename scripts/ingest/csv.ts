import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";

// Excel で開いても文字化けしないよう、BOM 付きの UTF-8 で書く。
export function writeCsv<T extends object>(path: string, columns: (keyof T & string)[], rows: T[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "﻿" + stringify(rows, { header: true, columns }));
}

export function readCsv<T>(path: string): T[] {
  return parse(readFileSync(path), { bom: true, columns: true, skip_empty_lines: true }) as T[];
}
