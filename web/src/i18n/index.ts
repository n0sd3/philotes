// Each locales/<lang>/<feature>.json is loaded under the key <feature>, so `t("groups.title")`
// reads "title" from groups.json. A feature only adds or edits its own JSON files.
import i18n, { type Resource } from "i18next";
import { initReactI18next } from "react-i18next";
import { locales, type Locale } from "@philotes/shared";

const files = import.meta.glob<Record<string, unknown>>("./locales/*/*.json", { eager: true, import: "default" });

const resources: Resource = {};
for (const [path, content] of Object.entries(files)) {
  const [, lang, feature] = /\.\/locales\/([^/]+)\/([^/]+)\.json$/.exec(path) ?? [];
  if (!lang || !feature) continue;
  resources[lang] ??= { translation: {} };
  (resources[lang].translation as Record<string, unknown>)[feature] = content;
}

/** Language before sign-in: the browser's, if supported. After sign-in the account setting wins. */
export function browserLocale(): Locale {
  return navigator.language.toLowerCase().startsWith("pt") ? "pt-BR" : "en";
}

void i18n.use(initReactI18next).init({
  resources,
  lng: browserLocale(),
  fallbackLng: "en",
  supportedLngs: [...locales],
  interpolation: { escapeValue: false },
  initAsync: false,
});

export default i18n;

i18n.on("languageChanged", (lng) => {
  document.documentElement.lang = lng;
});
