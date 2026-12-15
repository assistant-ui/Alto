// The explore page's words, per language. The choice is kept in localStorage; with none, the browser's languages pick.
const en = {
  logIn: "Log in",
  open: "Open appOS",
  cookies: "Cookies",
  cookieTitle: "Cookie preferences",
  cookieIntro: "appOS stores cookies on your device only to keep you signed in. It sets no analytics or marketing cookies.",
  necessary: "Strictly necessary",
  necessaryText: "These cookies are required for sign-in and security, and can’t be turned off.",
  done: "Done",
  language: "Language",
  search: "Search languages",
  dark: "Dark theme",
  light: "Light theme",
  explore: "Explore",
  exploreText: "Apps for appOS. Each one is a screen over data you own.",
  searchApps: "Search apps",
  apps: "Apps",
  noMatch: "Nothing matches",
  add: "Add",
  create: "Create",
  by: "By",
  info: "Information",
  developer: "Developer",
  mayUse: "May use",
  needs: "Needs",
  none: "Nothing beyond its own file",
  apiAi: "AI",
  apiMicrophone: "Microphone",
  apiFiles: "Files",
  apiInstall: "Installing apps",
  apiSignIn: "Sign-in",
  apiNotifications: "Notifications",
  previous: "Previous",
  next: "Next",
};
export type Strings = typeof en;

export const LANGUAGES: { code: string; name: string; english: string; strings: Strings }[] = [
  { code: "en", name: "English", english: "English", strings: en },
  {
    code: "de",
    name: "Deutsch",
    english: "German",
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
      search: "Sprachen suchen",
      dark: "Dunkles Design",
      light: "Helles Design",
      explore: "Entdecken",
      exploreText: "Apps für appOS. Jede ist eine Oberfläche über Daten, die dir gehören.",
      searchApps: "Apps suchen",
      apps: "Apps",
      noMatch: "Keine Treffer",
      add: "Hinzufügen:",
      create: "Erstellen",
      by: "Von",
      info: "Informationen",
      developer: "Entwickler",
      mayUse: "Darf nutzen",
      needs: "Benötigt",
      none: "Nichts außer der eigenen Datei",
      apiAi: "KI",
      apiMicrophone: "Mikrofon",
      apiFiles: "Dateien",
      apiInstall: "Apps installieren",
      apiSignIn: "Anmeldung",
      apiNotifications: "Mitteilungen",
      previous: "Zurück",
      next: "Weiter",
    },
  },
  {
    code: "es",
    name: "Español",
    english: "Spanish",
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
      search: "Buscar idiomas",
      dark: "Tema oscuro",
      light: "Tema claro",
      explore: "Explorar",
      exploreText: "Apps para appOS. Cada una es una pantalla sobre datos que son tuyos.",
      searchApps: "Buscar apps",
      apps: "Apps",
      noMatch: "Sin resultados",
      add: "Añadir",
      create: "Crear",
      by: "De",
      info: "Información",
      developer: "Desarrollador",
      mayUse: "Puede usar",
      needs: "Necesita",
      none: "Nada más que su propio archivo",
      apiAi: "IA",
      apiMicrophone: "Micrófono",
      apiFiles: "Archivos",
      apiInstall: "Instalar apps",
      apiSignIn: "Inicio de sesión",
      apiNotifications: "Notificaciones",
      previous: "Anterior",
      next: "Siguiente",
    },
  },
  {
    code: "fr",
    name: "Français",
    english: "French",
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
      search: "Rechercher une langue",
      dark: "Thème sombre",
      light: "Thème clair",
      explore: "Explorer",
      exploreText: "Des apps pour appOS. Chacune est un écran sur des données qui vous appartiennent.",
      searchApps: "Rechercher des apps",
      apps: "Apps",
      noMatch: "Aucun résultat",
      add: "Ajouter",
      create: "Créer",
      by: "Par",
      info: "Informations",
      developer: "Développeur",
      mayUse: "Peut utiliser",
      needs: "Nécessite",
      none: "Rien d’autre que son propre fichier",
      apiAi: "IA",
      apiMicrophone: "Micro",
      apiFiles: "Fichiers",
      apiInstall: "Installation d’apps",
      apiSignIn: "Connexion",
      apiNotifications: "Notifications",
      previous: "Précédent",
      next: "Suivant",
    },
  },
  {
    code: "ja",
    name: "日本語",
    english: "Japanese",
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
      search: "言語を検索",
      dark: "ダークテーマ",
      light: "ライトテーマ",
      explore: "見つける",
      exploreText: "appOS のアプリ。どれも、あなたが所有するデータの上の画面です。",
      searchApps: "アプリを検索",
      apps: "アプリ",
      noMatch: "一致するものはありません",
      add: "追加:",
      create: "作成",
      by: "提供:",
      info: "情報",
      developer: "開発者",
      mayUse: "利用できるもの",
      needs: "必要なもの",
      none: "自身のファイル以外はなし",
      apiAi: "AI",
      apiMicrophone: "マイク",
      apiFiles: "ファイル",
      apiInstall: "アプリのインストール",
      apiSignIn: "サインイン",
      apiNotifications: "通知",
      previous: "前へ",
      next: "次へ",
    },
  },
  {
    code: "zh",
    name: "简体中文",
    english: "Chinese",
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
      search: "搜索语言",
      dark: "深色主题",
      light: "浅色主题",
      explore: "探索",
      exploreText: "appOS 的应用。每个应用都是你自己数据之上的一个界面。",
      searchApps: "搜索应用",
      apps: "应用",
      noMatch: "没有匹配项",
      add: "添加",
      create: "创建",
      by: "来自",
      info: "信息",
      developer: "开发者",
      mayUse: "可以使用",
      needs: "需要",
      none: "除自身文件外无其他",
      apiAi: "AI",
      apiMicrophone: "麦克风",
      apiFiles: "文件",
      apiInstall: "安装应用",
      apiSignIn: "登录",
      apiNotifications: "通知",
      previous: "上一页",
      next: "下一页",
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

const THEME = "appos:explore-theme";
export type Theme = "light" | "dark";

/** The theme picked here before, else the system's. */
export function theme(): Theme {
  try {
    const kept = localStorage.getItem(THEME);
    if (kept === "light" || kept === "dark") return kept;
  } catch {}
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function setTheme(t: Theme, keep = true): void {
  document.documentElement.dataset.theme = t;
  try {
    if (keep) localStorage.setItem(THEME, t);
  } catch {}
}
