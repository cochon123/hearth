/** Built-in design knowledge for the house agent ("skills"). React-free. */

export interface DesignSkill {
  /** Stable id, also used as the `topic` for the house_design_guide tool. */
  id: string;
  /** Short human title. */
  title: string;
  /** When the agent should pull this skill. Shown to the model. */
  whenToUse: string;
  /** 1–2 sentence summary, safe to inline into developer instructions. */
  summary: string;
  /** Full checklist text returned by the house_design_guide tool. */
  content: string;
}
