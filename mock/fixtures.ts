/**
 * Demo content for the mock ProPresenter. Song texts are public-domain hymns.
 * Shapes follow the official API's wire format (see docs/openapi/pro7.9.json).
 */
import type { ColorDto, MessageDto, PresentationDto, TimerDto } from "../src/services/pro7-http/dto";

const rgb = (r: number, g: number, b: number): ColorDto => ({ red: r, green: g, blue: b, alpha: 1 });

export const COLORS = {
  verse: rgb(0.2, 0.47, 0.86),
  chorus: rgb(0.87, 0.33, 0.25),
  bridge: rgb(0.56, 0.35, 0.8),
  intro: rgb(0.35, 0.65, 0.4),
  point: rgb(0.85, 0.65, 0.2),
  ending: rgb(0.5, 0.5, 0.5),
};

let uuidCounter = 0;
/** Deterministic UUIDs so tests and reloads see stable IDs. */
export function fakeUuid(prefix: string): string {
  uuidCounter++;
  const hex = (prefix.split("").reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) + uuidCounter)
    .toString(16)
    .toUpperCase()
    .padStart(8, "0")
    .slice(0, 8);
  return `${hex}-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function slide(text: string, notes = "", label = "") {
  return { enabled: true, notes, text, label, color: null };
}

function presentation(name: string, groups: PresentationDto["groups"]): PresentationDto {
  return {
    id: { uuid: fakeUuid(name), name, index: 0 },
    groups,
    has_timeline: false,
    presentation_path: `/Library/${name}.pro`,
    destination: "presentation",
  };
}

export function buildPresentations(): PresentationDto[] {
  const welcome = presentation("Boas-vindas", [
    {
      name: "Intro",
      color: COLORS.intro,
      slides: [slide("Bem-vindos!", "Música ambiente até à hora."), slide("O culto começa em breve", "")],
    },
  ]);

  const amazingGrace = presentation("Amazing Grace", [
    {
      name: "Verse 1",
      color: COLORS.verse,
      slides: [
        slide("Amazing grace! How sweet the sound\nThat saved a wretch like me!", "Piano only, gentle."),
        slide("I once was lost, but now am found;\nWas blind, but now I see."),
      ],
    },
    {
      name: "Verse 2",
      color: COLORS.verse,
      slides: [
        slide("'Twas grace that taught my heart to fear,\nAnd grace my fears relieved;", "Band comes in."),
        slide("How precious did that grace appear\nThe hour I first believed."),
      ],
    },
    {
      name: "Verse 3",
      color: COLORS.verse,
      slides: [
        slide("Through many dangers, toils and snares,\nI have already come;"),
        slide("'Tis grace hath brought me safe thus far,\nAnd grace will lead me home.", "Build."),
      ],
    },
    {
      name: "Verse 4",
      color: COLORS.bridge,
      slides: [
        slide("When we've been there ten thousand years,\nBright shining as the sun,", "Big — all in."),
        slide("We've no less days to sing God's praise\nThan when we'd first begun.", "Hold last chord."),
      ],
    },
    { name: "Blank", color: COLORS.ending, slides: [slide("")] },
  ]);

  const holyHolyHoly = presentation("Holy, Holy, Holy", [
    {
      name: "Verse 1",
      color: COLORS.verse,
      slides: [
        slide("Holy, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee;"),
        slide("Holy, holy, holy, merciful and mighty!\nGod in three Persons, blessed Trinity!"),
      ],
    },
    {
      name: "Verse 2",
      color: COLORS.chorus,
      slides: [
        slide("Holy, holy, holy! All the saints adore Thee,\nCasting down their golden crowns around the glassy sea;"),
        slide("Cherubim and seraphim falling down before Thee,\nWhich wert, and art, and evermore shalt be."),
      ],
    },
  ]);

  const sermon = presentation("Pregação", [
    {
      name: "Título",
      color: COLORS.intro,
      slides: [slide("A graça que transforma", "Esperar pelo sinal do pregador.")],
    },
    {
      name: "Pontos",
      color: COLORS.point,
      slides: [
        slide("1. A graça encontra-nos", "Ponto 1 — ~8 min", "Ponto 1"),
        slide("2. A graça ensina-nos", "Ponto 2 — ~8 min", "Ponto 2"),
        slide("3. A graça leva-nos para casa", "Ponto 3 — ~8 min", "Ponto 3"),
      ],
    },
    { name: "Final", color: COLORS.ending, slides: [slide("Oração", "Banda sobe ao palco.")] },
  ]);

  return [welcome, amazingGrace, holyHolyHoly, sermon];
}

export function buildTimers(): TimerDto[] {
  return [
    { id: { uuid: fakeUuid("t1"), name: "Pregação", index: 0 }, allows_overrun: true, countdown: { duration: 30 * 60 } },
    { id: { uuid: fakeUuid("t2"), name: "Louvor", index: 1 }, allows_overrun: true, countdown: { duration: 20 * 60 } },
    {
      id: { uuid: fakeUuid("t3"), name: "Início do culto", index: 2 },
      allows_overrun: false,
      count_down_to_time: { time_of_day: 11 * 3600, period: "24_hour" },
    },
    { id: { uuid: fakeUuid("t4"), name: "Duração do culto", index: 3 }, allows_overrun: true, elapsed: { start_time: 0 } },
  ];
}

export function buildMessages(): MessageDto[] {
  return [
    {
      id: { uuid: fakeUuid("m1"), name: "Parque", index: 0 },
      message: "Matrícula {Matrícula}: por favor dirija-se ao seu carro.",
      tokens: [{ name: "Matrícula", text: { text: "" } }],
      theme: { uuid: fakeUuid("theme"), name: "Lower third", index: 0 },
    },
    {
      id: { uuid: fakeUuid("m2"), name: "Crianças", index: 1 },
      message: "Pais de {Nome}, por favor venham à sala das crianças.",
      tokens: [{ name: "Nome", text: { text: "" } }],
      theme: { uuid: fakeUuid("theme"), name: "Lower third", index: 0 },
    },
    {
      id: { uuid: fakeUuid("m3"), name: "Wi-Fi", index: 2 },
      message: "Wi-Fi: Igreja-Convidados",
      tokens: [],
      theme: { uuid: fakeUuid("theme"), name: "Lower third", index: 0 },
    },
  ];
}

export const MACROS = [
  { name: "Pré-culto", color: rgb(0.35, 0.65, 0.4) },
  { name: "Louvor", color: rgb(0.2, 0.47, 0.86) },
  { name: "Pregação", color: rgb(0.85, 0.65, 0.2) },
  { name: "Fim", color: rgb(0.5, 0.5, 0.5) },
];

export const STAGE_LAYOUTS = ["Louvor", "Oração + MC", "Início de Reunião", "Apelo"];

export const LOOKS = ["Normal", "Só palco", "Livestream"];
