import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

import en from "./en.json";

// The side chat and subagent words are short and sit on every chat, so each pack carries its own instead of falling back
// to English, keeps the English placeholders, and a count reads right at any number.
const KEYS = Object.keys(en).filter((key) => /^(sideChat|lineage|subagent)\./.test(key) || key.startsWith("composer.command.btw"));
const PACKS = readdirSync(__dirname).filter((name) => /^[a-z-]+\.json$/.test(name) && name !== "en.json" && name !== "source-hashes.json");
const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();

it("translates every side chat and subagent string in every pack, with the same placeholders", () => {
  expect(KEYS.length).toBeGreaterThan(25);
  for (const name of PACKS) {
    const pack = JSON.parse(readFileSync(`${__dirname}/${name}`, "utf8")) as Record<string, string>;
    for (const key of KEYS) {
      expect(pack[key], `${name} ${key}`).toBeTypeOf("string");
      expect(holes(pack[key]!), `${name} ${key}`).toBe(holes(en[key as keyof typeof en]));
    }
  }
});

it("words the waiting count so it reads right for one and for many", () => {
  expect(en["subagent.summary.needsYou"]).toBe("{count} waiting on you");
});
