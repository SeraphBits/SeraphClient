import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import { messagesFor } from "../locales";
import { BRAND } from "./brand";
import type { MessageKey } from "../locales/en";

type Vars = Record<string, string | number>;
type T = (key: MessageKey, vars?: Vars) => string;

const I18nContext = createContext<T>((key) => key);
export const useT = () => useContext(I18nContext);

export function I18nProvider({ children }: { children: ReactNode }) {
  const messages = useMemo(() => messagesFor("en"), []);

  const t = useCallback<T>((key, vars) => {
    let text: string = messages[key] ?? key;
    for (const [name, value] of Object.entries({ app: BRAND.short, ...vars })) text = text.split(`{${name}}`).join(String(value));
    return text;
  }, [messages]);

  return <I18nContext.Provider value={t}>{children}</I18nContext.Provider>;
}
