/** React context for the English/Hindi UI dictionary with a persisted preference. */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { UNITS, detectLang, translate, translateBand, type Lang, type MessageKey } from "./i18n.js";
import { readStorage, writeStorage } from "./lib/storage.js";
import type { UnitWords } from "./lib/format.js";

export const LANG_STORAGE_KEY = "kohra.lang.v1";

export interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  units: UnitWords;
  band: (minM: number, maxM: number | null) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(() =>
    detectLang(
      readStorage(LANG_STORAGE_KEY),
      typeof navigator === "undefined" ? undefined : navigator.language,
    ),
  );

  useEffect(() => {
    writeStorage(LANG_STORAGE_KEY, lang);
    document.documentElement.lang = lang;
  }, [lang]);

  const toggleLang = useCallback(() => {
    setLang((previous) => (previous === "en" ? "hi" : "en"));
  }, []);

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      setLang,
      toggleLang,
      t: (key: MessageKey, vars?: Record<string, string | number>) => translate(lang, key, vars),
      units: UNITS[lang],
      band: (minM: number, maxM: number | null) => translateBand(lang, minM, maxM),
    }),
    [lang, toggleLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (value === null) throw new Error("useI18n must be used inside I18nProvider");
  return value;
}
