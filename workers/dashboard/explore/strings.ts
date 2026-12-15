// The explore page's words, per language. The choice is kept in localStorage; with none, the browser's languages pick.
const en = {
  logIn: "Log in",
  open: "Open appOS",
  cookies: "Cookies",
  cookieTitle: "Cookie Preferences",
  cookieIntro: "appOS stores cookies on your device only to keep you signed in. It sets no analytics or marketing cookies.",
  necessary: "Strictly necessary",
  necessaryText: "These cookies are required for sign-in and security, and can’t be turned off.",
  done: "Done",
  language: "Language",
  auto: "Auto-detected",
};
export type Strings = typeof en;

export const LANGUAGES: { code: string; name: string; strings: Strings }[] = [
  { code: "en", name: "English", strings: en },
  {
    code: "de",
    name: "Deutsch",
    strings: {
      logIn: "Anmelden",
      open: "appOS öffnen",
      cookies: "Cookies",
      cookieTitle: "Cookie-Einstellungen",
      cookieIntro: "appOS speichert Cookies auf deinem Gerät nur, damit du angemeldet bleibst. Es setzt keine Analyse- oder Marketing-Cookies.",
      necessary: "Unbedingt erforderlich",
      necessaryText: "Diese Cookies werden für Anmeldung und Sicherheit benötigt und lassen sich nicht deaktivieren.",
      done: "Fertig",
      language: "Sprache",
      auto: "Automatisch erkannt",
    },
  },
  {
    code: "es",
    name: "Español",
    strings: {
      logIn: "Iniciar sesión",
      open: "Abrir appOS",
      cookies: "Cookies",
      cookieTitle: "Preferencias de cookies",
      cookieIntro: "appOS guarda cookies en tu dispositivo solo para mantener tu sesión iniciada. No usa cookies de analítica ni de marketing.",
      necessary: "Estrictamente necesarias",
      necessaryText: "Estas cookies son necesarias para el inicio de sesión y la seguridad, y no se pueden desactivar.",
      done: "Listo",
      language: "Idioma",
      auto: "Detectado automáticamente",
    },
  },
  {
    code: "fr",
    name: "Français",
    strings: {
      logIn: "Se connecter",
      open: "Ouvrir appOS",
      cookies: "Cookies",
      cookieTitle: "Préférences de cookies",
      cookieIntro: "appOS n’enregistre des cookies sur votre appareil que pour vous garder connecté. Il n’utilise aucun cookie d’analyse ou de marketing.",
      necessary: "Strictement nécessaires",
      necessaryText: "Ces cookies sont indispensables à la connexion et à la sécurité, et ne peuvent pas être désactivés.",
      done: "Terminé",
      language: "Langue",
      auto: "Détectée automatiquement",
    },
  },
  {
    code: "ja",
    name: "日本語",
    strings: {
      logIn: "ログイン",
      open: "appOS を開く",
      cookies: "Cookie",
      cookieTitle: "Cookie の設定",
      cookieIntro: "appOS は、ログイン状態を保つためにのみ Cookie をデバイスに保存します。分析やマーケティング用の Cookie は使用しません。",
      necessary: "必須",
      necessaryText: "これらの Cookie はログインとセキュリティに必要で、オフにできません。",
      done: "完了",
      language: "言語",
      auto: "自動検出",
    },
  },
  {
    code: "zh",
    name: "简体中文",
    strings: {
      logIn: "登录",
      open: "打开 appOS",
      cookies: "Cookie",
      cookieTitle: "Cookie 偏好设置",
      cookieIntro: "appOS 仅为保持登录状态而在你的设备上存储 Cookie，不使用分析或营销 Cookie。",
      necessary: "严格必要",
      necessaryText: "这些 Cookie 是登录和安全所必需的，无法关闭。",
      done: "完成",
      language: "语言",
      auto: "自动检测",
    },
  },
];

const KEY = "appos:explore-lang";
const known = (code: string | null | undefined) => LANGUAGES.find((l) => l.code === code?.toLowerCase().split("-")[0])?.code;

/** The browser's language, if the page has it, else English. */
export const detected = navigator.languages.map(known).find(Boolean) ?? "en";

export function chosen(): string | undefined {
  try {
    return known(localStorage.getItem(KEY));
  } catch {
    return undefined;
  }
}

export function choose(code: string): void {
  try {
    if (code === detected) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, code);
  } catch {}
}
