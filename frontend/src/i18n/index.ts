import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import LanguageDetector from "i18next-browser-languagedetector";

import enCommon from "./locales/en/common.json";
import enChat from "./locales/en/chat.json";
import enSidebar from "./locales/en/sidebar.json";
import enSettings from "./locales/en/settings.json";
import enFiles from "./locales/en/files.json";
import enLogin from "./locales/en/login.json";

import zhCNCommon from "./locales/zh-CN/common.json";
import zhCNChat from "./locales/zh-CN/chat.json";
import zhCNSidebar from "./locales/zh-CN/sidebar.json";
import zhCNSettings from "./locales/zh-CN/settings.json";
import zhCNFiles from "./locales/zh-CN/files.json";
import zhCNLogin from "./locales/zh-CN/login.json";

import zhHKCommon from "./locales/zh-HK/common.json";
import zhHKChat from "./locales/zh-HK/chat.json";
import zhHKSidebar from "./locales/zh-HK/sidebar.json";
import zhHKSettings from "./locales/zh-HK/settings.json";
import zhHKFiles from "./locales/zh-HK/files.json";
import zhHKLogin from "./locales/zh-HK/login.json";


i18next
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: {
        common: enCommon,
        chat: enChat,
        sidebar: enSidebar,
        settings: enSettings,
        files: enFiles,
        login: enLogin,
      },
      "zh-CN": {
        common: zhCNCommon,
        chat: zhCNChat,
        sidebar: zhCNSidebar,
        settings: zhCNSettings,
        files: zhCNFiles,
        login: zhCNLogin,
      },
      "zh-HK": {
        common: zhHKCommon,
        chat: zhHKChat,
        sidebar: zhHKSidebar,
        settings: zhHKSettings,
        files: zhHKFiles,
        login: zhHKLogin,
      },
    },
    fallbackLng: "en",
    supportedLngs: ["en", "zh-CN", "zh-HK"],
    ns: ["common", "chat", "sidebar", "settings", "files", "login"],
    defaultNS: "common",
    interpolation: { escapeValue: false },
    detection: {
      order: ["localStorage", "navigator"],
      lookupLocalStorage: "pi-webui-lang",
      caches: ["localStorage"],
    },
    react: { useSuspense: true },
  });

// Keep <html lang> in sync with the active locale
function updateHtmlLang(lng: string) {
  document.documentElement.lang = lng;
}
updateHtmlLang(i18next.language);
i18next.on("languageChanged", updateHtmlLang);

export default i18next;
