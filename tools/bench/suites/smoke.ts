/** Two quick scenarios that prove the bench pipeline end to end. */
import { areaM2, askedFor, check, mentionsNumber, roomsNamed, untouchedExcept } from "../kit"
import type { Suite } from "../types"

const suite: Suite = {
  name: "smoke",
  description: "Pipeline check: one question, one small edit on the sample house.",
  scenarios: [
    {
      id: "smoke.kitchen-size",
      suite: "smoke",
      title: "Ask how big the kitchen is",
      axes: ["quality", "speed", "context"],
      start: "sample",
      expect: "read-only",
      turns: ["How big is the kitchen?"],
      checks: [
        check("answer", "Says about 23.5 m²", (ctx) => {
          const kitchen = roomsNamed(ctx.initial, "Kitchen")[0]
          const area = kitchen ? areaM2(kitchen) : 0
          return { pass: mentionsNumber(ctx.finalReply, area, 0.6) || mentionsNumber(ctx.finalReply, area * 10.7639, 6), detail: `expected ≈${area.toFixed(1)} m²` }
        }),
      ],
    },
    {
      id: "smoke.rename-study",
      suite: "smoke",
      title: "Rename the study to Office",
      axes: ["errors", "speed"],
      start: "sample",
      expect: "mutate",
      turns: ["Rename the study to Office."],
      checks: [
        askedFor("renamed", "A room is called Office", (ctx) => roomsNamed(ctx.final, /^office$/i).length === 1),
        check("no-study", "No room is still called Study", (ctx) => roomsNamed(ctx.final, /^study$/i).length === 0),
        check("local", "Nothing else touched", (ctx) => untouchedExcept(ctx, (el) => el.id === "gf_room_study")),
      ],
    },
  ],
}

export default suite
