import { findPackageJSON } from "node:module";
import { dirname, join } from "node:path";
import { Font } from "@react-pdf/renderer";

export const family = "Parity Devanagari";
let loaded: Promise<void> | undefined;

export function loadDevanagari() {
  return loaded ??= register();
}

export function supportsGlyph(char: string) {
  return Font.getFont({ fontFamily: family }).data?.hasGlyphForCodePoint(char.codePointAt(0)!);
}

async function register() {
  const manifest = findPackageJSON("@expo-google-fonts/noto-sans-devanagari", import.meta.url);
  if (!manifest) throw new Error("Missing dossier font package.");
  const src = join(dirname(manifest), "400Regular", "NotoSansDevanagari_400Regular.ttf");
  Font.register({ family, src });
  const descriptor = { fontFamily: family };
  await Font.load(descriptor);
  const font = Font.getFont(descriptor).data;
  if (!font) throw new Error("Could not load the dossier font.");

  // OpenType shaping can place a reph after the base consonant. PDFKit derives
  // its Unicode map from glyphs in drawing order. Emit them in logical order
  // with the same absolute pen positions so selection and search match the name.
  const shape = font.layout.bind(font);
  font.layout = (text: string, features?: string | string[] | Record<string, boolean | number>,
    script?: string | null, language?: string | null, direction?: string | null) => {
    const run = typeof features === "string"
      ? shape(text, features, script, language)
      : shape(text, features, script, language, direction);
    let x = 0;
    const visual = run.glyphs.map((glyph, i) => {
      const pos = run.positions[i]!;
      const item = { glyph, pos, x, chars: String.fromCodePoint(...glyph.codePoints) };
      x += pos.xAdvance;
      return item;
    });
    if (visual.map(g => g.chars).join("") === text) return run;

    const logical = [];
    let cursor = 0;
    x = 0;
    while (visual.length) {
      const index = visual.findIndex(g => g.chars && text.startsWith(g.chars, cursor));
      if (index < 0) return run; // Unmapped cluster. Retain the native shaping.
      const item = visual.splice(index, 1)[0]!;
      const pos = { ...item.pos, xOffset: item.pos.xOffset + item.x - x };
      logical.push({ glyph: item.glyph, pos });
      cursor += item.chars.length;
      x += pos.xAdvance;
    }
    if (cursor === text.length) {
      run.glyphs = logical.map(g => g.glyph);
      run.positions = logical.map(g => g.pos);
    }
    return run;
  };
}
