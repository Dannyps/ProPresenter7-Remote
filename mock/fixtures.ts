/**
 * Demo content for the mock ProPresenter. Song texts are public-domain hymns.
 * Shapes follow what ProPresenter 22.1 sends (tests/fixtures/pp22.1-shapes.json).
 */
import type { ArrangementDto, ColorDto, MessageDto, PresentationDto, TimerDto } from "../src/services/pro7-http/dto";

const rgb = (r: number, g: number, b: number): ColorDto => ({ red: r, green: g, blue: b, alpha: 1 });

export const COLORS = {
  verse: rgb(0.2, 0.47, 0.86),
  chorus: rgb(0.87, 0.33, 0.25),
  bridge: rgb(0.56, 0.35, 0.8),
  intro: rgb(0.35, 0.65, 0.4),
  point: rgb(0.85, 0.65, 0.2),
  ending: rgb(0.5, 0.5, 0.5),
  /** How ProPresenter sends "no colour". */
  none: { red: 0, green: 0, blue: 0, alpha: 0 },
};

let uuidCounter = 0;
/** Deterministic UUIDs so tests and reloads see stable IDs. */
export function fakeUuid(prefix: string): string {
  uuidCounter++;
  const hex = (prefix.split("").reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) + uuidCounter)
    .toString(16)
    .padStart(8, "0")
    .slice(0, 8);
  return `${hex}-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

/** Like the real thing, text starts with a stray \r and breaks lines with \r\n. */
function slide(text: string, notes = "", label = "") {
  return {
    enabled: true,
    notes: notes.replace(/\n/g, "\r\n"),
    text: `\r${text.replace(/\n/g, "\r\n")}`,
    label,
    size: { width: 1920, height: 1080 },
  };
}

type Groups = Omit<PresentationDto["groups"][number], "uuid">[];

/**
 * A presentation with its "Master" arrangement (every group once) and, when
 * given, a second one in use, listing group names in playing order.
 */
function presentation(name: string, content: Groups, arrangement?: { name: string; order: string[] }): PresentationDto {
  const uuid = fakeUuid(name);
  const groups = content.map((g) => ({ ...g, uuid: fakeUuid(`${name}/${g.name}`) }));
  const arrange = (id: string, label: string, index: number, used: typeof groups): ArrangementDto => ({
    id: { uuid: id, name: label, index },
    groups: used.map((g) => g.uuid),
    total_cues: used.reduce((n, g) => n + g.slides.length, 0),
  });
  const arrangements = [arrange(uuid, "Master", 0, groups)];
  if (arrangement) {
    const order = arrangement.order.map((n) => groups.find((g) => g.name === n)!);
    arrangements.push(arrange(fakeUuid(`${name}/arrangement`), arrangement.name, 1, order));
  }
  return {
    id: { uuid, name, index: 0 },
    groups,
    has_timeline: false,
    presentation_path: `C:\\ProPresenter\\Libraries\\Demo\\${name}.pro`,
    destination: "presentation",
    arrangements,
    current_arrangement: arrangements.at(-1)!.id.uuid,
    type: "standard",
    is_authorized: true,
    // Counts the groups once each, whatever the arrangement.
    total_cues: arrangements[0]!.total_cues,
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

  // A song played in an arrangement: the chorus comes back, so there are more
  // cues to step through (14) than slides (8).
  const blessedAssurance = presentation(
    "Blessed Assurance",
    [
      { name: "", color: COLORS.none, slides: [slide("", "", "Fundo")] },
      {
        name: "Verse 1",
        color: COLORS.verse,
        slides: [
          slide("Blessed assurance, Jesus is mine!\nOh, what a foretaste of glory divine!", "Just keys."),
          slide("Heir of salvation, purchase of God,\nBorn of His Spirit, washed in His blood."),
        ],
      },
      {
        name: "Verse 2",
        color: COLORS.verse,
        slides: [slide("Perfect submission, perfect delight,\nVisions of rapture now burst on my sight;")],
      },
      {
        name: "Chorus",
        color: COLORS.chorus,
        slides: [
          slide("This is my story, this is my song,", "Everyone in."),
          slide("Praising my Savior all the day long;"),
          slide("This is my story, this is my song,"),
          slide("Praising my Savior all the day long."),
        ],
      },
    ],
    { name: "Domingo", order: ["", "Verse 1", "Chorus", "Verse 2", "Chorus", "", ""] },
  );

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

  return [welcome, amazingGrace, holyHolyHoly, blessedAssurance, sermon];
}

export function buildTimers(): TimerDto[] {
  return [
    { id: { uuid: fakeUuid("t1"), name: "Pregação", index: 0 }, allows_overrun: true, countdown: { duration: 30 * 60 } },
    { id: { uuid: fakeUuid("t2"), name: "Louvor", index: 1 }, allows_overrun: true, countdown: { duration: 20 * 60 } },
    {
      id: { uuid: fakeUuid("t3"), name: "Início de Reunião", index: 2 },
      allows_overrun: false,
      count_down_to_time: { time_of_day: 11 * 3600, period: "is_24_hour" },
    },
    { id: { uuid: fakeUuid("t4"), name: "Duração do culto", index: 3 }, allows_overrun: true, elapsed: { start_time: 0 } },
    {
      id: { uuid: fakeUuid("t5"), name: "Check Sound", index: 4 },
      allows_overrun: false,
      count_down_to_time: { time_of_day: 9 * 3600 + 5 * 60, period: "is_24_hour" },
    },
  ];
}

export function buildMessages(): MessageDto[] {
  return [
    {
      id: { uuid: fakeUuid("m1"), name: "Parque", index: 0 },
      message: "Matrícula {Matrícula}: por favor dirija-se ao seu carro.",
      tokens: [{ name: "Matrícula", text: { text: "" } }],
      theme: { uuid: fakeUuid("theme"), name: "Lower third", index: 0 },
      visible_on_network: false,
      is_active: false,
    },
    {
      id: { uuid: fakeUuid("m2"), name: "Crianças", index: 1 },
      message: "Pais de {Nome}, por favor venham à sala das crianças.",
      tokens: [{ name: "Nome", text: { text: "" } }],
      theme: { uuid: fakeUuid("theme"), name: "Lower third", index: 0 },
      visible_on_network: false,
      is_active: false,
    },
    {
      id: { uuid: fakeUuid("m3"), name: "Wi-Fi", index: 2 },
      message: "Wi-Fi: Igreja-Convidados",
      tokens: [],
      theme: { uuid: fakeUuid("theme"), name: "Lower third", index: 0 },
      visible_on_network: false,
      is_active: false,
    },
    {
      // Nobody named this one, so ProPresenter leaves the name out.
      id: { uuid: fakeUuid("m4"), index: 3 },
      message: "O culto termina às 12h30.",
      tokens: [],
      theme: { uuid: fakeUuid("theme"), index: 0 },
      visible_on_network: false,
      is_active: false,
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
