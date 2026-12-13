import { describe, expect, it } from "vitest";
import { en } from "../src/i18n/en";
import { ptPT } from "../src/i18n/pt-PT";
import { parseLangSetting, resolveLanguage } from "../src/i18n";
import { loadConfig } from "../src/config";

type Tree = { [k: string]: string | ((...a: never[]) => string) | Tree };

/** Flatten a dictionary to "path -> kind" so the two languages can be compared. */
function shape(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "object") Object.assign(out, shape(v, path));
    else out[path] = typeof v === "function" ? `fn/${v.length}` : "string";
  }
  return out;
}

function strings(tree: Tree): string[] {
  return Object.values(tree).flatMap((v) =>
    typeof v === "object" ? strings(v) : typeof v === "function" ? [String((v as (...a: unknown[]) => string)("X", 1, 2))] : [v],
  );
}

describe("dictionaries", () => {
  it("Portuguese has exactly the English keys, with the same parameters", () => {
    expect(shape(ptPT as unknown as Tree)).toEqual(shape(en as unknown as Tree));
  });

  it("has no empty strings", () => {
    for (const s of [...strings(en as unknown as Tree), ...strings(ptPT as unknown as Tree)]) expect(s.trim()).not.toBe("");
  });

  it("uses current (AO90) European Portuguese spelling", () => {
    // Pre-reform forms that are easy to slip in: actual, activo, direcção, acção, óptimo, selecção, projecto, aspecto.
    const oldForms = /\b(actua|activ|direc[çc]|ac[çc][ãa]o|[óo]ptim|selec[çc]|projec|aspect|detect)/i;
    for (const s of strings(ptPT as unknown as Tree)) expect(s).not.toMatch(oldForms);
  });

  it("keeps ProPresenter's technical terms in English", () => {
    expect(ptPT.slides.panel).toBe("Slides");
    expect(ptPT.playlist.panel).toBe("Playlist");
    expect(ptPT.layers).toMatchObject({ slide: "Slide", media: "Media", props: "Props", announcements: "Announcements" });
    expect(ptPT.settings.host).toBe("Host");
    const translatedJargon = /diapositivo|lista de reprodução|multimédia|adereço|anfitrião/i;
    for (const s of strings(ptPT as unknown as Tree)) expect(s).not.toMatch(translatedJargon);
  });

  it("fills in parameters", () => {
    expect(ptPT.timers.ends("11:30")).toBe("Termina às 11:30");
    expect(en.conn.retryingIn(3)).toBe("Retrying in 3s");
  });
});

describe("language choice", () => {
  it("follows the browser when set to auto", () => {
    expect(resolveLanguage("auto", ["pt-PT", "en"])).toBe("pt-PT");
    expect(resolveLanguage("auto", ["pt-BR"])).toBe("pt-PT");
    expect(resolveLanguage("auto", ["fr-FR", "en-US"])).toBe("en");
    expect(resolveLanguage("auto", ["de"])).toBe("en");
    expect(resolveLanguage("en", ["pt-PT"])).toBe("en");
  });

  it("accepts loose URL forms", () => {
    expect(parseLangSetting("pt")).toBe("pt-PT");
    expect(parseLangSetting("PT_pt")).toBe("pt-PT");
    expect(parseLangSetting("en-GB")).toBe("en");
    expect(parseLangSetting("auto")).toBe("auto");
    expect(parseLangSetting("klingon")).toBeUndefined();
  });

  it("reads ?lang= into the config", () => {
    const storage = { getItem: () => JSON.stringify({ lang: "en" }) };
    expect(loadConfig("?lang=pt", storage).lang).toBe("pt-PT");
    expect(loadConfig("", storage).lang).toBe("en");
    expect(loadConfig("", { getItem: () => null }).lang).toBe("auto");
  });
});
