/*
 * Made-up histories in the shape each goblin's history tool returns. They end
 * today, because the page draws the month, the quarter or the year up to now.
 */
const DAY = 86_400_000;
const LONG = "Single-leg Romanian deadlift with a very long name";

const instant = (back: number): string =>
  new Date(Date.now() - back * DAY).toISOString();
const date = (back: number): string => {
  const day = new Date(Date.now() - back * DAY);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-");
};
const days = (length: number, every = 1): number[] =>
  Array.from({ length }, (_, i) => (length - 1 - i) * every);
const wave = (base: number, spread: number) =>
  days(365)
    .filter((back) => back % 9 !== 4)
    .map((back) => [date(back), Math.round(base + spread * Math.sin(back))]);
const climb = (start: number, step: number) =>
  days(26, 7).map((back, i) => [date(back), start + step * Math.floor(i / 3)]);
const line = (name: string, unit: string, glyph: string, points: unknown) => ({
  id: name,
  name,
  unit,
  glyph,
  points,
});
const feeling = (name: string, shades: Record<string, number>) => ({
  name,
  count: Object.values(shades).reduce((sum, count) => sum + count, 0),
  shades: Object.entries(shades).map(([shade, count]) => ({
    name: shade,
    count,
  })),
});
const week = (back: number, checkins: number, wheel: unknown[]) => ({
  start: instant(back * 7 + 7),
  end: instant(back * 7),
  checkins,
  wheel,
});
const history = (goblin: string, kind: string, rest: object) => ({
  version: 1,
  goblin,
  kind,
  ...rest,
});

export const histories = {
  macro: history("macro", "lines", {
    series: [
      line("Calories", "", "flame", wave(1950, 420)),
      line("Protein", "g", "egg", wave(92, 30)),
      line("Carbs", "g", "bread", wave(205, 60)),
      line("Fat", "g", "avocado", wave(74, 20)),
      line("Fiber", "g", "leaf", wave(24, 9)),
    ],
  }),
  iron: history("iron", "lines", {
    series: [
      line("Back squat", "lb", "barbell", climb(95, 10)),
      line(LONG, "lb", "dumbbell", climb(60, 2.5)),
      line("Push-up", "reps", "kettle", climb(8, 1)),
    ],
  }),
  habit: history("habit", "days", {
    series: [
      ["Walk", "shoe", 2],
      ["Stretch", "mat", 3],
      ["Read before the lights go out", "book", 4],
    ].map(([name, glyph, every]) => ({
      id: name,
      name,
      glyph,
      done: days(60)
        .filter((back) => back % Number(every) === 0)
        .map(instant),
    })),
  }),
  mood: history("mood", "weeks", {
    weeks: [
      week(0, 9, []),
      week(1, 8, [
        feeling("Happy", { Playful: 2, Proud: 2, Grateful: 1 }),
        feeling("Overwhelmed", {
          Overstimulated: 2,
          Stretched: 1,
          Scattered: 1,
          Rushed: 1,
          Crowded: 1,
          Foggy: 1,
          Late: 1,
        }),
      ]),
    ],
  }),
  gumption: history("gumption", "asks", {
    levels: [
      { name: "easy", count: 5, rated: 5, before: 1.7, after: 0.5 },
      { name: "medium", count: 2, rated: 2, before: 2.6, after: 1.2 },
      { name: "hard", count: 1, rated: 0, before: null, after: null },
    ],
    asks: [
      { title: "Half a stamp", at: instant(0), level: 2, before: 2, after: 1 },
      {
        title: "A trophy for finishing my own lunch today",
        at: instant(45),
        level: 5,
        before: null,
        after: null,
      },
    ],
    total: 8,
  }),
  freedom: history("freedom", "moments", {
    moments: [
      { title: "The long meeting", at: instant(0) },
      { title: "The lost keys", at: instant(45) },
      { title: "An old one", at: null },
    ],
    total: 3,
  }),
  shoppin: history("shoppin", "decided", {
    sums: { let_go: 2, put_away: 1 },
    items: [
      { title: "Desk lamp", how: "let go", at: instant(0) },
      { title: "Second kettle", how: "put away", at: instant(45) },
      { title: "Folding bike", how: "let go", at: instant(46) },
    ],
    total: 3,
  }),
};
