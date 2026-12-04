/**
 * What each finding of the plan check is called and what to do about it, by its code: the English the validation catalogue held (`packages/engine/src/core/validation/catalog.ts`), moved here
 * whole. The engine keeps the codes, which system a code belongs to, how widely its findings group and whether it blocks; this table keeps the words.
 *
 * `title` is one finding; `titleMany` names a group of them (the count is put in front); `suggestion` (and `suggestionMany` for a group) is the next step; `fixLabel` is the words on the button that
 * applies the catalogue's fix. A code with no entry here does not compile. `fallback` holds the words for a finding the catalogue does not know.
 */
import type { DiagnosticCode } from "@hearth/engine/src/core/validation/catalog";

interface FindingWords {
  readonly title: string;
  readonly titleMany?: string;
  readonly suggestion: string;
  readonly suggestionMany?: string;
  readonly fixLabel?: string;
}

export default {
  /** By code. */
  finding: {
    "arch.wall.short": {
      title: "This wall is too short to build",
      titleMany: "Walls too short to build",
      suggestion: "Stretch it to a real length, or take it off the plan.",
      fixLabel: "Remove wall",
    },
    "arch.host.missing": {
      title: "This opening has no wall",
      titleMany: "Openings without a wall",
      suggestion: "Host it on a wall, or remove it.",
      fixLabel: "Remove opening",
    },
    "arch.opening.wider": {
      title: "This opening is wider than its wall",
      titleMany: "Openings wider than their walls",
      suggestion: "Narrow the opening, or give it a longer wall.",
    },
    "arch.opening.outside": {
      title: "This opening sits past its wall",
      titleMany: "Openings past their walls",
      suggestion: "Slide it back onto the wall.",
    },
    "arch.door.overlap": {
      title: "Two doors overlap",
      titleMany: "Doors overlapping on a wall",
      suggestion: "Move one door so they no longer share the same stretch of wall.",
    },
    "arch.window.overlap": {
      title: "Two windows overlap",
      titleMany: "Windows overlapping on a wall",
      suggestion: "Move one window so they no longer share the same stretch of wall.",
    },
    "arch.opening.overlap": {
      title: "A door and a window overlap",
      titleMany: "Doors and windows overlapping on a wall",
      suggestion: "Move one opening so they no longer share the same stretch of wall.",
    },
    "arch.window.corner": {
      title: "A window sits too close to the corner",
      titleMany: "Windows too close to corners",
      suggestion: "Move the window at least 300 mm (1 ft) clear of the corner, or add a post at the corner.",
    },
    "arch.wall.openings": {
      title: "This wall is mostly openings",
      titleMany: "Walls that are mostly openings",
      suggestion: "Keep more solid wall, or split the openings across more walls.",
    },
    "arch.spatial.solid-clash": {
      title: "Two objects occupy the same space",
      titleMany: "Objects colliding in 3D",
      suggestion: "Move one object until their physical volumes no longer overlap.",
    },
    "arch.spatial.post-clash": {
      title: "An object overlaps a post",
      titleMany: "Objects overlapping posts",
      suggestion: "Move the object or coordinate the structure so their 3D volumes do not overlap.",
    },
    "arch.spatial.door-swing": {
      title: "Something blocks this door",
      titleMany: "Blocked door swings",
      suggestion: "Move the obstruction clear of the door arc, or reverse the swing.",
    },
    "arch.spatial.door-passage": {
      title: "The doorway is blocked",
      titleMany: "Blocked doorways",
      suggestion: "Move the obstruction clear of the opening, or move the doorway.",
    },
    "arch.spatial.panel-clearance": {
      title: "Electrical panel access is blocked",
      titleMany: "Blocked electrical panels",
      suggestion: "Keep the required working area in front of the panel clear.",
    },
    "arch.spatial.stair-headroom": {
      title: "Beam cuts into stair headroom",
      titleMany: "Stairs without enough headroom",
      suggestion: "Raise or reroute the beam, or move the stair clear of it.",
    },
    "arch.spatial.mep-structure": {
      title: "A service run crosses structure",
      titleMany: "Services crossing structure",
      suggestion: "Reroute the service, or coordinate a properly sized structural opening.",
    },
    "arch.spatial.mep-clearance": {
      title: "Pipe and duct need separation",
      titleMany: "Service runs too close together",
      suggestion: "Separate the runs so they can be installed and maintained.",
    },
    "arch.norms.room.small": {
      title: "This room is smaller than real homes make it",
      titleMany: "Rooms smaller than real homes make them",
      suggestion: "Grow the room, or give the space a use that suits its size.",
    },
    "arch.norms.room.narrow": {
      title: "This room is narrower than real homes make it",
      titleMany: "Rooms narrower than real homes make them",
      suggestion: "Widen the room so furniture and a clear path both fit.",
    },
    "arch.norms.room.elongated": {
      title: "This room is unusually long and thin",
      titleMany: "Unusually long, thin rooms",
      suggestion: "Bring it closer to a square, or split off the far end as its own space.",
    },
    "arch.norms.kitchen.missing": {
      title: "This home has no kitchen",
      suggestion: "Add a kitchen room, open to the living area or with its own door.",
    },
    "arch.norms.bath.missing": {
      title: "This home has no bathroom",
      suggestion: "Add a bathroom off a hall, close to the bedrooms.",
    },
    "arch.envelope.wall.u": {
      title: "The outside walls lose too much heat for this climate",
      suggestion: "Thicken the insulation in the wall build-up, or pick a better-insulated wall.",
    },
    "arch.envelope.roof.u": {
      title: "The roof loses too much heat for this climate",
      suggestion: "Add insulation to the roof build-up.",
    },
    "arch.envelope.floor.u": {
      title: "The lowest floor loses too much heat for this climate",
      suggestion: "Add insulation under the slab or between the floor joists.",
    },
    "arch.envelope.window.u": {
      title: "The windows lose too much heat for this climate",
      suggestion: "Use double or triple glazing.",
    },
    "arch.envelope.vapour": {
      title: "Insulation without a vapour barrier",
      titleMany: "Insulation without a vapour barrier",
      suggestion: "Add a vapour control layer on the warm side of the insulation.",
    },
    "arch.envelope.wall.thin": {
      title: "This outside wall is thinner than what it is built from",
      titleMany: "Outside walls thinner than what they are built from",
      suggestion: "Thicken the wall to fit its layers, or choose a slimmer build-up.",
      fixLabel: "Thicken the wall",
    },
    "arch.site.outside": {
      title: "The house runs past the lot lines",
      suggestion: "Move or shrink the house so it sits inside the lot, or correct the lot.",
    },
    "arch.site.setback": {
      title: "The house sits inside a setback",
      suggestion: "Pull the house back from that lot line, or confirm the local setback.",
    },
    "arch.site.soil.fill": {
      title: "The house stands on made ground",
      suggestion: "Have the ground investigated; the footings need an engineer's design.",
    },
    "struct.beam.span": {
      title: "This beam spans too far without a post",
      titleMany: "Beams spanning too far",
      suggestion: "Add a post along the run, or shorten the beam.",
      fixLabel: "Frame the structure",
    },
    "struct.wall.opening": {
      title: "A load-bearing wall has a wide opening",
      titleMany: "Wide openings in load-bearing walls",
      suggestion: "Specify the header on each wide opening: material, depth and bearing at each side.",
      fixLabel: "Frame the structure",
    },
    "struct.wall.lintel": {
      title: "This header cannot carry its opening",
      titleMany: "Headers too small for their openings",
      suggestion: "Deepen the header, give it a stronger material, or narrow the opening.",
      fixLabel: "Frame the structure",
    },
    "struct.wall.bearing.missing": {
      title: "This wall has to carry the floor or roof above",
      titleMany: "Walls that have to carry load",
      suggestion: "Mark it load-bearing, then give any wide opening in it a sized header and make sure it lands on support below.",
      fixLabel: "Make it load-bearing",
    },
    "struct.floor.span": {
      title: "The floor above spans too far",
      titleMany: "Floors spanning too far",
      suggestion: "Add a beam with posts under the middle of that span, or a load-bearing wall.",
      fixLabel: "Frame the structure",
    },
    "struct.beam.size": {
      title: "This beam is too small for its span",
      titleMany: "Beams too small for their spans",
      suggestion: "Deepen the beam, use a stronger material, or add a post to shorten its span.",
      fixLabel: "Frame the structure",
    },
    "struct.post.size": {
      title: "This post is too small",
      titleMany: "Posts too small for their load",
      suggestion: "Use a wider post, or a steel one.",
      fixLabel: "Frame the structure",
    },
    "struct.post.height": {
      title: "This post does not match its storey height",
      titleMany: "Posts not matching their storey height",
      suggestion: "Set the post height to the storey height so it reaches the beam or floor above.",
    },
    "struct.roof.support": {
      title: "The roof is not properly carried",
      titleMany: "Roofs not properly carried",
      suggestion: "Bring a load-bearing wall or a beam with posts under the roof where it floats or spans too far, or pull the roof back to the walls.",
      fixLabel: "Frame the structure",
    },
    "struct.stair.opening": {
      title: "The stairwell opening has an unsupported edge",
      titleMany: "Stairwell openings with an unsupported edge",
      suggestion: "Put a load-bearing wall or a beam with posts under the long edge of the stairwell, or make the opening smaller.",
      fixLabel: "Frame the structure",
    },
    "struct.lateral.bracing": {
      title: "This side of the house has too little solid wall",
      titleMany: "Sides of the house with too little solid wall",
      suggestion: "Make the openings on that side narrower or fewer, or leave a solid stretch of wall at the corners.",
    },
    "struct.wall.zero": {
      title: "A load-bearing wall has no length",
      titleMany: "Load-bearing walls with no length",
      suggestion: "Give it two distinct ends, or remove it.",
    },
    "plumbing.run.slope.missing": {
      title: "This drain has no slope",
      titleMany: "Drains with no slope",
      suggestion: "Give the waste a gentle fall — about 2% is typical.",
      fixLabel: "Set a 2% slope",
    },
    "plumbing.run.slope.range": {
      title: "This drain slopes too steep or too flat",
      titleMany: "Drains with the wrong slope",
      suggestion: "Small waste pipe (65 mm, 2 1/2\", and under) needs 2%; 75 mm (3\") and larger at least 1%. Keep it under 4%.",
      fixLabel: "Set a 2% slope",
    },
    "plumbing.run.dia.toilet": {
      title: "A toilet drain is too small",
      titleMany: "Toilet drains that are too small",
      suggestion: "Use at least a 75 mm (3\") waste for a toilet.",
      fixLabel: "Widen the drain",
    },
    "plumbing.run.dia.dfu": {
      title: "This drain is too small for its fixtures",
      titleMany: "Drains too small for their fixtures",
      suggestion: "Widen the pipe to match how many fixtures it serves.",
      fixLabel: "Widen drain",
    },
    "plumbing.run.dia.min": {
      title: "This drain is too thin for waste",
      titleMany: "Drains too thin for waste",
      suggestion: "Use at least 38 mm (1 1/2\") for waste.",
      fixLabel: "Widen the drain",
    },
    "plumbing.run.short": {
      title: "This drain run is barely there",
      titleMany: "Drain stubs that are too short",
      suggestion: "Give it a real path, or remove the stub.",
    },
    "plumbing.fixture.unvented": {
      title: "This trap is not vented",
      titleMany: "Traps without a vent",
      suggestion: "Run a vent from the fixture to a stack, or move it within its trap arm of the stack.",
      fixLabel: "Add a vent",
    },
    "plumbing.fixture.nohot": {
      title: "This fixture has no hot water",
      titleMany: "Fixtures missing hot water",
      suggestion: "Run a hot supply to it, or mark it as cold-only.",
    },
    "plumbing.fixture.roomtype": {
      title: "A bath fixture sits outside a bathroom",
      titleMany: "Bath fixtures outside bathrooms",
      suggestion: "Move it into a bathroom, or rename the room.",
    },
    "plumbing.fixture.nowall": {
      title: "This fixture is not on a wall",
      titleMany: "Fixtures floating off the wall",
      suggestion: "Slide it to a wall, or choose a free-standing piece.",
    },
    "plumbing.fixture.hosebib": {
      title: "This hose bib is not on an exterior wall",
      titleMany: "Hose bibs on interior walls",
      suggestion: "Place it on an outside wall so a garden hose can reach.",
    },
    "plumbing.fixture.nocold": {
      title: "This fixture has no cold water",
      titleMany: "Fixtures missing cold water",
      suggestion: "Run the supply from the water heater and the main.",
      fixLabel: "Run the supply",
    },
    "plumbing.fixture.nodrain": {
      title: "This fixture has no drain",
      titleMany: "Fixtures with no drain",
      suggestion: "Connect it to the nearest stack.",
      fixLabel: "Connect drains",
    },
    "plumbing.fixture.drain.duplicate": {
      title: "This fixture has two drains",
      titleMany: "Fixtures with two drains",
      suggestion: "Keep the drain to the nearer stack and remove the other.",
      fixLabel: "Remove the extra drain",
    },
    "plumbing.fixture.dishwasher.sink": {
      title: "This dishwasher has no sink to drain into",
      titleMany: "Dishwashers with no sink beside them",
      suggestion: "Set the dishwasher beside the kitchen sink.",
    },
    "plumbing.fixture.dishwasher.direct": {
      title: "This dishwasher has its own drain",
      titleMany: "Dishwashers with their own drain",
      suggestion: "Remove it; the dishwasher empties through an air gap into the sink's drain.",
      fixLabel: "Remove the pipe",
    },
    "plumbing.fixture.hotwait": {
      title: "Hot water takes too long to arrive",
      titleMany: "Taps far from the water heater",
      suggestion: "Move the heater closer to the wet rooms, or add a hot-water return loop.",
    },
    "plumbing.drain.backwards": {
      title: "This drain is drawn against its flow",
      titleMany: "Drains drawn against their flow",
      suggestion: "Flip it so it falls from the fixture to the stack.",
      fixLabel: "Flip the drain",
    },
    "plumbing.drain.orphan": {
      title: "This drain serves nothing",
      titleMany: "Drains serving nothing",
      suggestion: "Start it at the trap it serves, or remove it.",
      fixLabel: "Remove the pipe",
    },
    "plumbing.drain.deadend": {
      title: "This drain empties into nothing",
      titleMany: "Drains that empty into nothing",
      suggestion: "Carry it to a stack, or tie it into a drain that reaches one.",
    },
    "plumbing.vent.orphan": {
      title: "This vent goes nowhere",
      titleMany: "Vents that go nowhere",
      suggestion: "Run it from the trap it serves to a stack, or remove it.",
      fixLabel: "Remove the pipe",
    },
    "plumbing.stack.base": {
      title: "This stack never reaches the building drain",
      titleMany: "Stacks that stop above the building drain",
      suggestion: "Carry the stack down through every floor below, in walls that line up.",
    },
    "plumbing.stack.sewer": {
      title: "This stack does not reach the sewer",
      titleMany: "Stacks not drained to the sewer",
      suggestion: "Run a building drain from the foot of each stack to the sewer connection.",
      fixLabel: "Run the building drain",
    },
    "plumbing.stack.roof": {
      title: "This stack stops under a floor",
      titleMany: "Stacks that stop under a floor",
      suggestion: "Carry the stack up through every floor above to the roof.",
    },
    "plumbing.stack.size": {
      title: "This stack is too small",
      titleMany: "Stacks too small for their load",
      suggestion: "Widen it on every floor to carry what falls into it.",
      fixLabel: "Widen the stack",
    },
    "plumbing.stack.place.outside": {
      title: "This stack stands outside the house",
      titleMany: "Stacks outside the house",
      suggestion: "Move the stack into a wall between the wet rooms it serves.",
    },
    "plumbing.stack.place.opening": {
      title: "This stack stands in an opening",
      titleMany: "Stacks in floor openings",
      suggestion: "Move the stack into a wall clear of stairs, lifts, doors and windows.",
    },
    "plumbing.stack.place.exposed": {
      title: "This stack stands out in a room",
      titleMany: "Stacks standing out in rooms",
      suggestion: "Move the stack into a wall that lines up on every floor it passes.",
    },
    "plumbing.sewer.missing": {
      title: "Nothing takes the waste out of the house",
      suggestion: "Place a sewer connection just outside the wall nearest the street, on the lowest floor.",
    },
    "plumbing.sewer.level": {
      title: "The sewer connection is not on the lowest floor",
      suggestion: "Move it to the lowest floor, just outside the wall nearest the street.",
    },
    "plumbing.sewer.wall": {
      title: "The sewer connection is not at an outside wall",
      suggestion: "Move it just outside the wall nearest the street.",
    },
    "plumbing.service.missing": {
      title: "Nothing brings water into the house",
      suggestion: "Place a water service on an outside wall of the lowest floor, facing the street.",
    },
    "plumbing.service.wall": {
      title: "The water service is not on an outside wall",
      suggestion: "Move it to an outside wall on the street side.",
    },
    "plumbing.heater.feed": {
      title: "The water heater has no cold feed",
      suggestion: "Run the cold main from the water service to the heater.",
      fixLabel: "Run the supply",
    },
    "plumbing.heater.place": {
      title: "The water heater is in the stair",
      suggestion: "Move it to a utility room, laundry, garage, or a closet of its own.",
    },
    "plumbing.heater.sealed": {
      title: "Only a sealed heater may sit here",
      suggestion: "Use a direct-vent unit, an electric or heat pump heater, or move it to a utility room, laundry or garage.",
    },
    "plumbing.heater.flue": {
      title: "This gas heater cannot get its flue gas outdoors",
      suggestion: "Use a direct-vent or power-vent unit on an outside wall, or an electric or heat pump heater.",
    },
    "plumbing.heater.air": {
      title: "This heater has too little air around it",
      suggestion: "Move it to a larger room, bring outside air to it, or use a direct-vent or electric unit.",
    },
    "plumbing.heater.relief": {
      title: "The heater's relief valve has nowhere to drain",
      suggestion: "Put a floor drain beside the heater, or move it next to the laundry or an outside wall.",
    },
    "plumbing.supply.floating": {
      title: "This water line starts in mid-air",
      titleMany: "Water lines that start in mid-air",
      suggestion: "Rerun the supply so every line traces back to the heater and the main.",
      fixLabel: "Rerun the supply",
    },
    "plumbing.supply.size": {
      title: "This water line is too small",
      titleMany: "Water lines too small for their taps",
      suggestion: "Widen it for the taps it feeds.",
      fixLabel: "Widen the line",
    },
    "plumbing.plant.noheater": {
      title: "The house has no water heater",
      suggestion: "Place a water heater before you count on hot water.",
    },
    "plumbing.stack.continue": {
      title: "This stack does not continue through the storeys it serves",
      titleMany: "Stacks that skip a storey",
      suggestion: "Carry the stack through each served floor, aligned in plan.",
    },
    "plumbing.run.route.outside": {
      title: "This pipe leaves the house",
      titleMany: "Pipes that leave the house",
      suggestion: "Reroute it inside the house, or move what it serves indoors.",
      fixLabel: "Reroute it",
    },
    "plumbing.run.route.opening": {
      title: "This pipe crosses a floor opening",
      titleMany: "Pipes crossing floor openings",
      suggestion: "Reroute it around the stair or lift opening.",
      fixLabel: "Reroute it",
    },
    "plumbing.run.freeze": {
      title: "This water line can freeze",
      titleMany: "Water lines that can freeze",
      suggestion: "Keep water lines in interior walls and heated floors.",
      fixLabel: "Reroute it",
    },
    "plumbing.drain.fall": {
      title: "This drain cannot fall inside the floor",
      titleMany: "Drains too long to fall inside the floor",
      suggestion: "Bring the fixture and the stack closer together, or plan a dropped ceiling below.",
    },
    "electrical.panel.absent": {
      title: "There is no electrical panel",
      suggestion: "Place a 100–200 A panel before you circuit the house.",
    },
    "electrical.panel.spaces": {
      title: "This panel is out of spaces",
      titleMany: "Panels that are out of spaces",
      suggestion: "Use a larger panel, or combine light loads onto fewer breakers.",
    },
    "electrical.receptacle.spacing": {
      title: "This room has a long stretch of wall without an outlet",
      titleMany: "Rooms with long gaps between outlets",
      suggestion: "Add receptacles so no wall walk is farther than about 1.8 m (6 ft) from one.",
      fixLabel: "Place missing outlets",
    },
    "electrical.gfci.missing": {
      title: "This outlet should be protected",
      titleMany: "Outlets that should be GFCI-protected",
      suggestion: "Swap it for a GFCI outlet — kitchens, baths, laundry, garages, and the outdoors need that.",
      fixLabel: "Protect this outlet",
    },
    "electrical.circuit.overload": {
      title: "This circuit is loaded too heavily",
      titleMany: "Circuits loaded too heavily",
      suggestion: "Move some devices onto another circuit, or raise the breaker only if the wire can take it.",
    },
    "electrical.circuit.gauge": {
      title: "This circuit’s wire is too thin for the breaker",
      titleMany: "Circuits with wire too thin for the breaker",
      suggestion: "Use a thicker wire, or a smaller breaker.",
      fixLabel: "Thicken the wire",
    },
    "electrical.wire.gauge": {
      title: "This wire run is too thin for its breaker",
      titleMany: "Wire runs too thin for their breaker",
      suggestion: "Match the wire to the breaker size.",
    },
    "electrical.device.uncircuited": {
      title: "This device is not on a circuit",
      titleMany: "Devices not on a circuit",
      suggestion: "Assign it to a circuit from the panel.",
    },
    "electrical.room.nolight": {
      title: "This room has no light",
      titleMany: "Rooms without a light",
      suggestion: "Add a ceiling or wall light.",
      fixLabel: "Place lighting",
    },
    "electrical.room.noswitch": {
      title: "No switch by the door",
      titleMany: "Rooms with no switch by the door",
      suggestion: "Place a switch within about 1.5 m (5 ft) of an entry.",
    },
    "electrical.smoke.bedroom": {
      title: "This bedroom has no smoke detector",
      titleMany: "Bedrooms without a smoke detector",
      suggestion: "Place a smoke detector in the room.",
      fixLabel: "Place detectors",
    },
    "electrical.co.level": {
      title: "This storey has no carbon monoxide detector",
      titleMany: "Storeys without a carbon monoxide detector",
      suggestion: "Place a CO detector on this floor, often in a hall.",
      fixLabel: "Place a detector",
    },
    "electrical.kitchen.sa": {
      title: "The kitchen needs two small-appliance circuits",
      titleMany: "Kitchens short on small-appliance circuits",
      suggestion: "Give the counters two dedicated 20 A circuits.",
      fixLabel: "Add circuits",
    },
    "electrical.gfci.wet": {
      title: "This outlet is too close to water without protection",
      titleMany: "Outlets near water without protection",
      suggestion: "Swap it for a GFCI outlet, or move it farther from the fixture.",
      fixLabel: "Protect this outlet",
    },
    "electrical.wire.route.outside": {
      title: "This cable leaves the house",
      titleMany: "Cables that leave the house",
      suggestion: "Reroute it inside the house, or move what it serves indoors.",
      fixLabel: "Reroute it",
    },
    "electrical.wire.route.opening": {
      title: "This cable crosses a floor opening",
      titleMany: "Cables crossing floor openings",
      suggestion: "Reroute it around the stair or lift opening.",
      fixLabel: "Reroute it",
    },
    "hvac.room.no-supply": {
      title: "This room has no supply air",
      titleMany: "Rooms without supply air",
      suggestion: "Add a supply register, sized to the room.",
      fixLabel: "Add a supply",
    },
    "hvac.room.low-cfm": {
      title: "This room is short on supply air",
      titleMany: "Rooms short on supply air",
      suggestion: "Open the register a little, or add another.",
      fixLabel: "Balance the register",
    },
    "hvac.level.no-return": {
      title: "This storey has no return",
      titleMany: "Storeys without a return",
      suggestion: "Add a return, often in a hall.",
      fixLabel: "Add a return",
    },
    "hvac.duct.undersized": {
      title: "This duct is too small for the air it carries",
      titleMany: "Ducts that are too small",
      suggestion: "Enlarge the duct, or split the run.",
      fixLabel: "Resize duct",
    },
    "hvac.duct.long": {
      title: "This duct run is quite long",
      titleMany: "Long duct runs",
      suggestion: "A shorter path loses less pressure and heat.",
    },
    "hvac.duct.flex-long": {
      title: "This flex branch is longer than it should be",
      titleMany: "Flex branches that run too far",
      suggestion: "Keep flex under about 7.5 m (25 ft), or switch the run to sheet metal.",
      fixLabel: "Use sheet metal",
    },
    "hvac.equipment.undersized": {
      title: "The cooling plant is smaller than the house load",
      suggestion: "Increase plant capacity, or reduce the load with shade and insulation.",
    },
    "hvac.equipment.oversized": {
      title: "The cooling plant is much larger than the house load",
      suggestion: "A closer match short-cycles less and dehumidifies better.",
    },
    "hvac.zone.no-stat": {
      title: "This zone has no thermostat",
      titleMany: "Zones without a thermostat",
      suggestion: "Place a thermostat on an interior wall, away from a supply.",
      fixLabel: "Add a thermostat",
    },
    "hvac.stat.exterior": {
      title: "This thermostat is on an exterior wall",
      titleMany: "Thermostats on exterior walls",
      suggestion: "Move it to an interior wall so it reads the room, not the weather.",
    },
    "hvac.stat.near-supply": {
      title: "This thermostat sits too close to a supply",
      titleMany: "Thermostats next to a supply",
      suggestion: "Keep about a metre away so the blown air does not fool it.",
    },
    "hvac.bath.no-fan": {
      title: "This bathroom has no exhaust fan",
      titleMany: "Bathrooms without an exhaust fan",
      suggestion: "Add an exhaust fan so moisture has somewhere to go.",
      fixLabel: "Add an exhaust fan",
    },
    "hvac.kitchen.no-hood": {
      title: "The kitchen has no range hood",
      titleMany: "Kitchens without a range hood",
      suggestion: "Add a hood over the cooktop.",
      fixLabel: "Add a range hood",
    },
    "hvac.minisplit.no-outdoor": {
      title: "A mini-split indoor head has no outdoor unit",
      suggestion: "Place the matching outdoor unit.",
      fixLabel: "Add the outdoor unit",
    },
    "hvac.duct.route.outside": {
      title: "This duct leaves the house",
      titleMany: "Ducts that leave the house",
      suggestion: "Reroute it inside the house, or move what it serves indoors.",
      fixLabel: "Reroute it",
    },
    "hvac.duct.route.opening": {
      title: "This duct crosses a floor opening",
      titleMany: "Ducts crossing floor openings",
      suggestion: "Reroute it around the stair or lift opening.",
      fixLabel: "Reroute it",
    },
    "hvac.duct.envelope": {
      title: "This duct runs inside the outside wall",
      titleMany: "Ducts inside outside walls",
      suggestion: "Reroute it through the ceilings of heated rooms.",
      fixLabel: "Reroute it",
    },
    "hvac.duct.unheated": {
      title: "This duct passes through an unheated space",
      titleMany: "Ducts through unheated spaces",
      suggestion: "Reroute it through heated rooms, or plan a sealed, insulated duct there.",
      fixLabel: "Reroute it",
    },
    "hvac.duct.unfed": {
      title: "This floor's ducts have no way to the air handler",
      titleMany: "Floors whose ducts do not reach the air handler",
      suggestion: "Plan a duct chase between the floors, usually a closet stacked over the unit, or give this floor its own unit.",
    },
    "hvac.duct.bulkhead": {
      title: "This duct needs a dropped ceiling",
      titleMany: "Ducts that need dropped ceilings",
      suggestion: "Run it over a hall or closet, or plan a boxed-down ceiling where it passes.",
      fixLabel: "Reroute it",
    },
    "furnishings.unknown": {
      title: "This piece is not in the collection",
      titleMany: "Pieces not in the collection",
      suggestion: "Pick a piece from the collection, or remove it.",
    },
    "furnishings.outside-room": {
      title: "This piece sits outside a named room",
      titleMany: "Pieces outside a named room",
      suggestion: "Slide it into a room, or grow the room to include it.",
    },
  },
  /** For a finding whose code the catalogue does not know, or that gives no words of its own. */
  fallback: {
    "suggestion.error": "Open this on the plan and adjust it, or ask to fix it.",
    "suggestion.warning": "Worth a look before you lock this in.",
    "suggestion.info": "A note, not a blocker.",
    fix: "Apply a fix",
    /** A group's fix button, for `n` findings that have a fix. */
    "fix-group": "Fix {n}",
  },
} as const satisfies { finding: Record<DiagnosticCode, FindingWords>; fallback: Record<string, string> };
