import { createContext, useContext, type ReactNode } from "react"

/** Whether a button prints its words, or keeps them as its name and shows an icon. Fold is today's look. */
export type ControlLabels = "always" | "fold"

const ControlLabelsContext = createContext<ControlLabels>("fold")

export function useControlLabels(): ControlLabels {
  return useContext(ControlLabelsContext)
}

/** Later layouts set this. Nothing in this slice does, so every button folds. */
export function ControlLabelsProvider({ value, children }: { value: ControlLabels; children: ReactNode }) {
  return <ControlLabelsContext.Provider value={value}>{children}</ControlLabelsContext.Provider>
}
