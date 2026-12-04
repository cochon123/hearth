import type { RehearsalEvent } from "./parse";

/** This recording is bundled for offline Practice. */
export const practiceRecording: RehearsalEvent[] = [
  {"atMs": 0, "event": {"type": "thread.started", "threadId": "th_rehearsal", "model": "gpt-5.6-luna", "effort": "medium", "providerThread": {"provider": "codex", "id": "rehearsal"}}},
  {"atMs": 1, "event": {"type": "turn.started", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "atMs": 1, "providerTurn": {"provider": "codex", "id": "codex-turn"}}},
  {"atMs": 20, "event": {"type": "item.started", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "item": {"type": "reasoning", "id": "it_r", "summary": ["Looking at the kitchen"], "content": []}, "atMs": 20}},
  {"atMs": 40, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_select", "itemId": "it_select", "tool": "editor_select", "args": {"ids": ["gf_room_kitchen"]}}},
  {"atMs": 48, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_wall_1", "itemId": "it_wall_1", "tool": "architecture_add_wall", "args": {"id": "practice-bedroom-wall-1", "levelId": "lvl_ground", "a": {"x": 20000, "y": 200}, "b": {"x": 24000, "y": 200}, "wallRole": "external"}}},
  {"atMs": 56, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_wall_2", "itemId": "it_wall_2", "tool": "architecture_add_wall", "args": {"id": "practice-bedroom-wall-2", "levelId": "lvl_ground", "a": {"x": 24000, "y": 200}, "b": {"x": 24000, "y": 4200}, "wallRole": "external"}}},
  {"atMs": 64, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_wall_3", "itemId": "it_wall_3", "tool": "architecture_add_wall", "args": {"id": "practice-bedroom-wall-3", "levelId": "lvl_ground", "a": {"x": 24000, "y": 4200}, "b": {"x": 20000, "y": 4200}, "wallRole": "external"}}},
  {"atMs": 72, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_wall_4", "itemId": "it_wall_4", "tool": "architecture_add_wall", "args": {"id": "practice-bedroom-wall-4", "levelId": "lvl_ground", "a": {"x": 20000, "y": 4200}, "b": {"x": 20000, "y": 200}, "wallRole": "external"}}},
  {"atMs": 80, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_room", "itemId": "it_room", "tool": "architecture_add_room", "args": {"id": "gf_room_bedroom_2", "levelId": "lvl_ground", "name": "Bedroom 2", "roomType": "bedroom", "polygon": [{"x": 20000, "y": 200}, {"x": 24000, "y": 200}, {"x": 24000, "y": 4200}, {"x": 20000, "y": 4200}]}}},
  {"atMs": 100, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_focus", "itemId": "it_focus", "tool": "editor_focus", "args": {"ids": ["gf_room_kitchen", "gf_room_bedroom_2"]}}},
  {"atMs": 140, "event": {"type": "tool.call", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "callId": "call_validate", "itemId": "it_validate", "tool": "house_validate", "args": {}}},
  {"atMs": 180, "event": {"type": "item.started", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "item": {"type": "agentMessage", "id": "it_msg", "text": "", "phase": "final_answer"}, "atMs": 180}},
  {"atMs": 200, "event": {"type": "item.delta", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "itemId": "it_msg", "stream": "text", "delta": "Added a bedroom next to the kitchen."}},
  {"atMs": 220, "event": {"type": "item.completed", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "item": {"type": "agentMessage", "id": "it_msg", "text": "Added a bedroom next to the kitchen.", "phase": "final_answer"}, "atMs": 220}},
  {"atMs": 240, "event": {"type": "turn.completed", "threadId": "th_rehearsal", "turnId": "tu_rehearsal", "status": "completed", "durationMs": 240}},
];
