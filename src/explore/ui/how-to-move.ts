"use client";

import { useExploreStore, type MouseLook } from "../store";
import { useTouchFirst } from "./use-touch-first";

/**
 * How to get around the walkthrough, in the words of the hand in use. The
 * first-visit card and the tips while the house opens read the same lines, so
 * they never disagree with what the view actually does.
 */

export type MoveHand = "touch" | MouseLook;

export type MoveIcon = "drag" | "stick" | "go" | "keys" | "door" | "light";

export interface MoveLine {
  icon: MoveIcon;
  text: string;
}

/** The three things a first-time visitor needs: look, walk, and go somewhere. */
export function gettingAround(hand: MoveHand): MoveLine[] {
  if (hand === "touch") {
    return [
      { icon: "drag", text: "Drag to look around" },
      { icon: "stick", text: "Thumb on the footprints to walk" },
      { icon: "go", text: "Double-tap the floor to go there" },
    ];
  }
  if (hand === "drag") {
    return [
      { icon: "drag", text: "Drag to look around" },
      { icon: "go", text: "Double-click the floor to walk there" },
      { icon: "keys", text: "Or walk with the arrow keys" },
    ];
  }
  return [
    { icon: "drag", text: "Click the view, then move the mouse to look around" },
    { icon: "keys", text: "W A S D to walk, ← → to turn" },
    { icon: "go", text: "Esc gives the mouse back" },
  ];
}

/** What to read while the house opens: getting around first, then a few things worth knowing. */
export function openingTips(hand: MoveHand, trackpadPinch: boolean): string[] {
  const tips = gettingAround(hand).map((line) => line.text);
  if (hand !== "touch") tips.push(trackpadPinch ? "On a trackpad, slide two fingers to look and pinch to walk" : "On a trackpad, slide two fingers to look around");
  tips.push("Walk toward a door and it opens");
  tips.push(hand === "touch" ? "Tap a light switch to turn the lights on" : hand === "drag" ? "Click a light switch to turn the lights on" : "Aim at a light switch and click to turn the lights on");
  tips.push("Turn on X-ray to see measurements");
  return tips;
}

/** The hand the person is using right now: a finger, or the mouse as this mode moves it. */
export function useMoveHand(): MoveHand {
  const touch = useTouchFirst();
  const mouseLook = useExploreStore((s) => s.mouseLook);
  return touch ? "touch" : mouseLook;
}
