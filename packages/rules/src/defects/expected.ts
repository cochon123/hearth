/**
 * What each seeded defect is expected to do on each of the sample houses, asserted one cell at a time (`defects.test.ts`). A defect is `caught` unless it is listed here; a cell listed here says what
 * happens instead and why, so a missed or inapplicable seed is never hidden in a rate. `caught` counts a new failed debt the importer holds for the member the defect broke (`house.element-kept`: the
 * house could not keep the change), as well as a debt of the kind the defect expects. Selecting what to break reads the compiled building's carrying walls, never a mark.
 */
export interface ExpectedCell {
  defect: string;
  house: "willow" | "not-a-square" | "willow-shell";
  result: "missed" | "not-applicable" | "already-failing";
  why: string;
}

export const EXPECTED_EXCEPTIONS: readonly ExpectedCell[] = [
  { defect: "beam-through-duct", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "cut-vent", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "disconnect-cold-supply", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "disconnect-hot-supply", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "drain-no-fall-given", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "flat-75mm-drain", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "flatten-drain", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "narrow-stair", house: "willow", result: "already-failing", why: "Willow's stair (two 750 mm flights) is already narrower than the Code's 860 mm" },
  { defect: "narrow-stair", house: "willow-shell", result: "already-failing", why: "the shell has Willow's stair, already narrower than the Code's 860 mm" },
  { defect: "overload-circuit", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "plain-outlet-by-water", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "post-through-pipe", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-bathroom-fan", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-co-alarm", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-drain", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-electrical-panel", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-heating-plant", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-lintel", house: "willow", result: "not-applicable", why: "no carrying wall of this house has an opening wide enough to need a header" },
  { defect: "remove-lintel", house: "willow-shell", result: "not-applicable", why: "no carrying wall of this house has an opening wide enough to need a header" },
  { defect: "remove-post-under-beam", house: "not-a-square", result: "not-applicable", why: "the house has nothing of that kind to break" },
  { defect: "remove-room-lights", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-room-register", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-sewer-connection", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-smoke-alarm", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-stack", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-thermostat", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-toilet-from-bathroom", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "remove-water-heater", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "shallow-lintel", house: "willow", result: "not-applicable", why: "no carrying wall of this house has an opening wide enough to need a header" },
  { defect: "shallow-lintel", house: "willow-shell", result: "not-applicable", why: "no carrying wall of this house has an opening wide enough to need a header" },
  { defect: "short-lintel-bearing", house: "willow", result: "not-applicable", why: "no carrying wall of this house has an opening wide enough to need a header" },
  { defect: "short-lintel-bearing", house: "willow-shell", result: "not-applicable", why: "no carrying wall of this house has an opening wide enough to need a header" },
  { defect: "short-post", house: "not-a-square", result: "not-applicable", why: "the house has nothing of that kind to break" },
  { defect: "slim-post", house: "not-a-square", result: "not-applicable", why: "the house has nothing of that kind to break" },
  { defect: "steep-drain", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "steepen-stair", house: "not-a-square", result: "missed", why: "a gap: steepening the stair raises no debt of the stair's rise or going on this house (a finding to close in the stair debts)" },
  { defect: "undersize-breaker-wire", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "undersize-drain", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "undersize-duct", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "unplug-fitting-from-circuit", house: "willow-shell", result: "not-applicable", why: "the shell has walls, openings, rooms and structure and nothing else: no service to break" },
  { defect: "wall-in-a-room", house: "not-a-square", result: "not-applicable", why: "the house has nothing of that kind to break" },
];
