const KIND_LABELS: Record<string, string> = {
  wall: "Wall",
  door: "Door",
  window: "Window",
  room: "Room",
  roof: "Roof",
  beam: "Beam",
  post: "Post",
  "plumbing.fixture": "Fixture",
  "plumbing.run": "Pipe run",
  "plumbing.stack": "Stack",
  "electrical.panel": "Panel",
  "electrical.circuit": "Circuit",
  "electrical.device": "Device",
  "electrical.wire-run": "Wire run",
  "hvac.equipment": "Equipment",
  "hvac.register": "Register",
  "hvac.duct": "Duct",
  "hvac.thermostat": "Thermostat",
  "hvac.zone": "Zone",
};

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind.replace(/^[a-z]+\./, "").replace(/-/g, " ");
}

export function elementLabel(el: { name?: string; kind: string; label?: string } | undefined): string {
  if (!el) return "Element";
  const named = "label" in el && typeof el.label === "string" && el.label ? el.label : el.name;
  return named?.trim() || kindLabel(el.kind);
}
