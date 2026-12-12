"use client";

import { createContext, type ReactNode, useContext } from "react";

import { en, type Messages } from "./en";

// The catalogs. A new language is one more entry here (and its file).
const catalogs = { en } satisfies Record<string, Messages>;

export type Locale = keyof typeof catalogs;
export const DEFAULT_LOCALE: Locale = "en";

const MessagesContext = createContext<Messages>(en);

export function I18nProvider({ locale = DEFAULT_LOCALE, children }: { locale?: Locale; children: ReactNode }) {
  return <MessagesContext.Provider value={catalogs[locale]}>{children}</MessagesContext.Provider>;
}

/** The current language's messages. */
export function useT(): Messages {
  return useContext(MessagesContext);
}

export type { Messages };
