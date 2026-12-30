// The icon of each kind of file, as code editors have them: a language's or a tool's own mark where there is one, else a shape
// that says what it is and a color that says which. Filled, never outlined. An entry of its own, for a file named alone. Its
// styles live with the file tree's, which the full kit includes and Alto's shell loads with the sandbox's.
import { AndroidIcon, AudioWave01Icon, BinaryCodeIcon, BlendIcon, Book02Icon, BookOpen01Icon, Calendar03Icon, Camera01Icon, Clock01Icon, CloudIcon, Coffee01Icon, ContactIcon, CpuIcon, FlashIcon, FunctionIcon, GameController01Icon, HardDriveIcon, JavaIcon, Key01Icon, Legal01Icon, Mail01Icon, MapsIcon, MatrixIcon, MusicNote01Icon, Notebook01Icon, PlayIcon, Robot01Icon, Settings01Icon, SketchIcon, SourceCodeIcon, SquareLock01Icon, StarIcon, TestTube01Icon, Tick02Icon, WorkflowSquare01Icon, Wrench01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import type { CSSProperties } from "react";
import { CanvasMark, ImagesMark, PagesMark, RegistryMark, SlidesMark } from "./app-marks";
import { AgentsMark, AstroMark, BabelMark, BashMark, BiomeMark, BootstrapMark, BrowserslistMark, BunMark, CMark, ClaudeMark, CssMark, DatabaseMark, DockerMark, DrizzleMark, ElixirMark, EslintMark, FolderMark, FolderOpenMark, FontMark, GitMark, GoMark, GraphqlMark, HtmlMark, ImageMark, JavascriptMark, JsonMark, KotlinMark, MarkdownMark, McpMark, MiseMark, NpmMark, NuxtMark, OxcMark, PnpmMark, PostcssMark, PrettierMark, PrismaMark, PythonMark, ReactMark, RolldownMark, RubyMark, RustMark, SassMark, StylelintMark, SvelteMark, SvgMark, SvgoMark, SwiftMark, TableMark, TailwindMark, TerraformMark, TextMark, TypescriptMark, VercelMark, ViteMark, VitestMark, VscodeMark, VueMark, WasmMark, WebpackMark, ZigMark, ZipMark } from "./file-marks";
import { filled } from "./filled";
import { Icon, type LogoMark } from "./icons";
import { AppleLogo, CloudflareLogo, FigmaLogo, GithubLogo, GitlabLogo, HuggingFaceLogo, MicrosoftLogo, NextjsLogo, NvidiaLogo } from "./logos";

/** What a kind's icon stands on, in a square of 20: a light part and a dark one, by the kind's color. The outline alone tells code (a tile) from a page, a picture or a package. */
interface Shape {
  soft?: string;
  solid?: string;
  /** How large an icon on it is, and letters, and how far down their middle is. */
  icon?: number;
  text?: number;
  middle?: number;
}
const SHAPES = {
  tile: { soft: "M6 0H14A6 6 0 0 1 20 6V14A6 6 0 0 1 14 20H6A6 6 0 0 1 0 14V6A6 6 0 0 1 6 0Z" },
  round: { soft: "M10 0A10 10 0 0 1 10 20A10 10 0 0 1 10 0Z", icon: 13, text: 10 },
  /** One sharp corner, for styles. */
  leaf: { soft: "M1 0H13A7 7 0 0 1 20 7V13A7 7 0 0 1 13 20H7A7 7 0 0 1 0 13V1A1 1 0 0 1 1 0Z" },
  hex: { soft: "M8.5.4A3 3 0 0 1 11.5.4L17.2 3.7A3 3 0 0 1 18.7 6.3V13.7A3 3 0 0 1 17.2 16.3L11.5 19.6A3 3 0 0 1 8.5 19.6L2.8 16.3A3 3 0 0 1 1.3 13.7V6.3A3 3 0 0 1 2.8 3.7Z", text: 9.5 },
  shield: { soft: "M10 0L17 2.3A2 2 0 0 1 18.4 4.2V10C18.4 14.8 15 18.3 10 20C5 18.3 1.6 14.8 1.6 10V4.2A2 2 0 0 1 3 2.3Z", icon: 12, text: 9.5, middle: 9.5 },
  wide: { soft: "M4 2.5H16A4 4 0 0 1 20 6.5V13.5A4 4 0 0 1 16 17.5H4A4 4 0 0 1 0 13.5V6.5A4 4 0 0 1 4 2.5Z", icon: 11, text: 10 },
  /** With its corner turned down. */
  page: { soft: "M4.5 0H10.5V5A3 3 0 0 0 13.5 8H18.5V17A3 3 0 0 1 15.5 20H4.5A3 3 0 0 1 1.5 17V3A3 3 0 0 1 4.5 0Z", solid: "M12 0L18.5 6.5H13.5A1.5 1.5 0 0 1 12 5Z", icon: 11, text: 9, middle: 13.5 },
  box: { soft: "M1.8 8H18.2V15.5A3 3 0 0 1 15.2 18.5H4.8A3 3 0 0 1 1.8 15.5Z", solid: "M2 2H18A1.5 1.5 0 0 1 19.5 3.5V5.5A1 1 0 0 1 18.5 6.5H1.5A1 1 0 0 1 .5 5.5V3.5A1.5 1.5 0 0 1 2 2ZM8 10.5H12A.9.9 0 0 1 12 12.3H8A.9.9 0 0 1 8 10.5Z" },
  /** Three sides, for what has depth. */
  cube: { soft: "M10 0L18.4 4.8L10 9.6L1.6 4.8ZM18.9 6.2V15L10.7 19.8V10.9Z", solid: "M1.1 6.2V15L9.3 19.8V10.9Z" },
  /** For an icon that is a shape of its own. */
  bare: { icon: 20 },
} satisfies Record<string, Shape>;

/** A file's icon by its kind: an icon or up to three letters on a shape, or a shape that says it alone, in the color the kind is known by. */
interface Kind {
  on?: IconSvgElement | LogoMark | string;
  color: string;
  shape: keyof typeof SHAPES;
}
const kind = (on: Kind["on"], color: string, shape: Kind["shape"] = "tile"): Kind => ({ on, color, shape });
/** A mark of its own, or a brand's, whose own colors go before this one. */
const mark = (on: LogoMark, color = "#57606a") => kind(on, color, "bare");
const solid = (icon: IconSvgElement, parts: Parameters<typeof filled>[1]) => filled(icon, parts, { className: "file-soft" });
const LOCKED = solid(SquareLock01Icon, { full: [0, 2] });
const KEY = solid(Key01Icon, { full: [0] });
const BOOK = solid(BookOpen01Icon, { soft: [0], full: [1] });
const CLOCK = solid(Clock01Icon, { soft: [0] });
const CLOUD = solid(CloudIcon, { full: [0] });
const PLAY = solid(PlayIcon, { full: [0] });
const NOTES = solid(MusicNote01Icon, { full: [0, 1, 2] });
const APPLE = mark(AppleLogo, "#6b7280");
const WINDOWS = mark(MicrosoftLogo);
const REACT = mark(ReactMark, "#0c93c4");
const PYTHON = mark(PythonMark, "#3776ab");
const JAVA = kind(solid(JavaIcon, { full: [0, 1, 2] }), "#d9730d", "bare");
const PHP = kind("PHP", "#6a70b8", "round");
const RUBY = mark(RubyMark, "#c81e2c");
const MAKE = kind(solid(Wrench01Icon, { full: [0] }), "#8a5a2b", "bare");
const TEST = kind(solid(TestTube01Icon, { soft: [2] }), "#15a34a", "bare");
const LOCK = kind(LOCKED, "#64748b", "shield");
const SETTINGS = kind(solid(Settings01Icon, { soft: [0], full: [1] }), "#64748b", "bare");
const MARKDOWN = mark(MarkdownMark, "#2563a8");
const TEXT = mark(TextMark, "#475569");
const OTHER = kind(undefined, "#7b8794", "page");
/** Files known by their names, before their extensions. The first that fits counts. */
const NAMED: [RegExp, Kind][] = [
  [/^(package(-lock)?\.json|\.npm\w*)$/, mark(NpmMark, "#cb3837")],
  [/^(pnpm-(workspace|lock)\.ya?ml|\.?pnpmfile\.c?js)$/, mark(PnpmMark, "#e08a00")],
  [/^(bun\.lockb?|bunfig\.toml)$/, mark(BunMark, "#b0725c")],
  [/^\.?mise(\.local)?\.(toml|lock)$/, mark(MiseMark, "#7c4dcf")],
  [/^(.+[-.]lock(\.\w+)?|go\.sum)$/, LOCK],
  [/^\.env/, kind(KEY, "#b7791f", "shield")],
  [/\.(test|spec)\.\w+$/, TEST],
  [/\.(stories|story)\.\w+$/, kind(BOOK, "#ff4785", "bare")],
  [/^((docker|container)file|(docker-)?compose\.ya?ml$|\.dockerignore$)/i, mark(DockerMark, "#1d8fe0")],
  [/^\.gitlab-ci\.yml$/, mark(GitlabLogo)],
  [/^\.git/, mark(GitMark, "#f05033")],
  [/^codeowners$/i, mark(GithubLogo)],
  [/^(jenkinsfile|procfile)$/i, kind(solid(WorkflowSquare01Icon, { full: [0, 1, 2] }), "#c0392b", "bare")],
  [/^((gnu)?makefile|justfile|cmakelists\.txt)$/i, MAKE],
  [/^(gemfile|rakefile)$/i, RUBY],
  [/^cargo\.toml$/i, kind(undefined, "#c2571a", "box")],
  [/^go\.(mod|work)$/, kind(undefined, "#0098c3", "box")],
  [/^(requirements.*\.txt|pyproject\.toml|pipfile)$/i, PYTHON],
  [/^composer\.json$/, PHP],
  [/^pom\.xml$/, JAVA],
  [/^tsconfig.*\.json$/, kind("TS", "#3178c6", "hex")],
  [/^jsconfig.*\.json$/, kind("JS", "#cf9f0a", "hex")],
  [/^vite\.config\./, mark(ViteMark, "#8b3dff")],
  [/^vitest\.(config|workspace)\./, mark(VitestMark, "#5f9400")],
  [/^tailwind\.config\./, mark(TailwindMark, "#06a5c4")],
  [/^next\.config\./, mark(NextjsLogo, "#5b5b66")],
  [/^nuxt\.config\./, mark(NuxtMark, "#00b368")],
  [/^(angular\.json$|.+\.(component|module|directive)\.ts$)/, kind("Ng", "#dd0031", "shield")],
  [/^webpack\.config\./, mark(WebpackMark, "#2f8fd0")],
  [/^(rolldown|rollup)\.config\./, mark(RolldownMark, "#d5512f")],
  [/^(rspack|esbuild|tsup)\.config\./, kind(undefined, "#d98200", "cube")],
  [/^(babel\.config\.|\.babelrc)/, mark(BabelMark, "#c9a400")],
  [/^(eslint\.config\.|\.eslint)/, mark(EslintMark, "#4b32c3")],
  [/^(prettier\.config\.|\.prettier)/, mark(PrettierMark, "#1a9c8c")],
  [/^biome\.jsonc?$/, mark(BiomeMark, "#3f7df0")],
  [/^(\.?ox(lint|fmt)(rc\.jsonc?|\.config\.m?ts))$/, mark(OxcMark, "#0d9bb5")],
  [/^(\.stylelint|stylelint\.config\.)/, mark(StylelintMark, "#5b5b66")],
  [/^(\.postcssrc|postcss\.config\.)/, mark(PostcssMark, "#d6402b")],
  [/^svgo\.config\./, mark(SvgoMark, "#2f7fd0")],
  [/^\.browserslistrc$/, mark(BrowserslistMark, "#d99a00")],
  [/^drizzle\.config\./, mark(DrizzleMark, "#5f9400")],
  [/^prisma\.config\./, mark(PrismaMark, "#0d8aa8")],
  [/^svelte\.config\./, mark(SvelteMark, "#f03e00")],
  [/^astro\.config\./, mark(AstroMark, "#9333ea")],
  [/^vue\.config\./, mark(VueMark, "#2fa572")],
  [/^\.(bash|zsh|profile)/, mark(BashMark, "#3f8f3a")],
  [/^\.vimrc$/, kind(">_", "#475569", "wide")],
  [/^bootstrap\..*(js|css)$/, mark(BootstrapMark, "#6f42c1")],
  [/^\.?mcp\.json$/, mark(McpMark, "#0f8f8a")],
  [/^(jest|playwright|cypress)\.config\./, TEST],
  [/^turbo\.json$/, kind(solid(FlashIcon, { full: [0] }), "#e0366f", "bare")],
  [/^wrangler\.(toml|jsonc?)$/, mark(CloudflareLogo)],
  [/^(vercel\.(json|toml|ts)|\.vercelignore)$/, mark(VercelMark, "#5b5b66")],
  [/^(netlify\.toml|firebase\.json)$/, kind(CLOUD, "#0e8fa8", "bare")],
  [/^claude(\.local)?\.md$/i, mark(ClaudeMark, "#d97757")],
  [/^(agents(\.override)?|gemini)\.md$/i, mark(AgentsMark, "#64748b")],
  [/^robots\.txt$/, kind(solid(Robot01Icon, { soft: [4, 1], full: [2, 3] }), "#64748b", "bare")],
  // React itself, as every app here carries it.
  [/^alto-react-/, REACT],
];
/** Documents known by their names, whatever follows, as in LICENSE-MIT, NOTICES or README.de.md: but not where the extension is another kind's, as history.ts's is. */
const DOCUMENTS: [RegExp, Kind][] = [
  [/^(un)?licen[cs]e/i, kind(solid(Legal01Icon, { full: [0, 1, 3] }), "#a16207", "bare")],
  [/^security(\W|_|$)/i, kind(Tick02Icon, "#15803d", "shield")],
  [/^(changelog|history)(\W|_|$)/i, kind(CLOCK, "#0f8f8a", "bare")],
  [/^(readme|notice|contributing|authors)/i, kind(BOOK, "#2b7fd4", "bare")],
];
/** Every other file, by its extensions. */
const KINDS: [string, Kind][] = [
  // Alto's own
  ["canvas", mark(CanvasMark)],
  ["pages", mark(PagesMark)],
  ["registry", mark(RegistryMark)],
  ["images", mark(ImagesMark)],
  ["slides", mark(SlidesMark)],
  // The web
  ["js mjs cjs", mark(JavascriptMark, "#cf9f0a")],
  ["ts mts cts", mark(TypescriptMark, "#3178c6")],
  ["jsx tsx", REACT],
  ["html htm xhtml", mark(HtmlMark, "#d9722e")],
  ["css", mark(CssMark, "#7446d8")],
  ["pcss", mark(PostcssMark, "#d6402b")],
  ["scss sass", mark(SassMark, "#c9538c")],
  ["less", kind("Le", "#2a5a9c", "leaf")],
  ["styl", kind("St", "#6b8e23", "leaf")],
  ["vue", mark(VueMark, "#2fa572")],
  ["svelte", mark(SvelteMark, "#f03e00")],
  ["astro", mark(AstroMark, "#9333ea")],
  ["ejs hbs pug njk liquid twig", kind(SourceCodeIcon, "#a8623a", "round")],
  ["graphql gql", mark(GraphqlMark, "#d6249f")],
  ["wasm wat", mark(WasmMark, "#654ff0")],
  ["map", kind(SourceCodeIcon, "#0f8f8a")],
  // Languages
  ["py pyi pyw", PYTHON],
  ["ipynb", kind(solid(Notebook01Icon, { soft: [0], full: [1] }), "#e8772e", "bare")],
  ["go", mark(GoMark, "#0098c3")],
  ["rs", mark(RustMark, "#c2571a")],
  ["rb erb gemspec", RUBY],
  ["java jar class", JAVA],
  ["kt kts", mark(KotlinMark, "#8052ff")],
  ["scala sc", kind("Sc", "#d0302a")],
  ["groovy", kind("Gv", "#4298b8")],
  ["gradle", kind("Gr", "#0b7285", "hex")],
  ["clj cljs cljc edn", kind("Cj", "#5881d8")],
  ["swift", mark(SwiftMark, "#f05138")],
  ["m mm", kind("Oc", "#2b7fd4", "hex")],
  ["c h", mark(CMark, "#3b6fb5")],
  ["cpp cc cxx hpp hh hxx", kind("C+", "#00599c", "hex")],
  ["cs csx", kind("C#", "#7b3fa0", "hex")],
  ["fs fsx", kind("F#", "#378bba")],
  ["vb", kind("Vb", "#5c4ab8")],
  ["php phtml", PHP],
  ["dart", kind("Da", "#0a84b8")],
  ["lua", kind("Lu", "#2c3e9e")],
  ["pl pm", kind("Pl", "#39457e")],
  ["r rmd", kind("R", "#276dc3")],
  ["jl", kind("Jl", "#9558b2")],
  ["mat mlx", kind(MatrixIcon, "#d95319")],
  ["ex exs", mark(ElixirMark, "#6e4a7e")],
  ["erl hrl", kind("Er", "#a90533")],
  ["hs lhs", kind("Hs", "#5e5086")],
  ["ml mli", kind("Ml", "#d9820a")],
  ["elm", kind("El", "#3f8fb5")],
  ["zig", mark(ZigMark, "#e0890c")],
  ["nim", kind("Nm", "#c9a400")],
  ["cr", kind("Cr", "#3f3f46")],
  ["d", kind("D", "#b03931")],
  ["v sv vhd vhdl", kind(solid(CpuIcon, { soft: [0] }), "#5b7c99", "bare")],
  ["asm s", kind("Am", "#6b7280")],
  ["f f90 f95 for", kind("Fo", "#734f96")],
  ["cob cbl", kind("Cb", "#005ca5")],
  ["pas dpr", kind("Pa", "#b8860b")],
  ["lisp lsp el", kind("Li", "#5f7f3a")],
  ["scm rkt", kind("Rk", "#9f1d20")],
  ["pro prolog", kind("Po", "#8a4b2f")],
  ["sol", kind("So", "#4e5a8a")],
  ["move", kind("Mv", "#1f8a8a")],
  ["gd tscn godot", kind(solid(GameController01Icon, { full: [2] }), "#478cbf", "bare")],
  ["glsl wgsl hlsl frag vert shader metal", kind(solid(BlendIcon, { soft: [1, 2], full: [0] }), "#7c5cff", "bare")],
  ["cu cuh", mark(NvidiaLogo, "#76b900")],
  ["coffee", kind(solid(Coffee01Icon, { soft: [0], full: [1, 3] }), "#6f4e37", "bare")],
  ["applescript scpt", APPLE],
  // The command line
  ["sh bash zsh fish", mark(BashMark, "#3f8f3a")],
  ["ps1 psm1", kind(">_", "#2671be", "wide")],
  ["bat cmd", WINDOWS],
  ["awk sed vim", kind(">_", "#475569", "wide")],
  // Settings, and what a project is built and run with
  ["json jsonc json5 jsonl ndjson", mark(JsonMark, "#c98a1b")],
  ["yaml yml", kind("Ym", "#cb3a56", "hex")],
  ["toml", kind("Tm", "#9c4221", "hex")],
  ["ini cfg conf config properties editorconfig nvmrc webmanifest plist", SETTINGS],
  ["xml xsd xsl xslt", kind(SourceCodeIcon, "#0284c7", "round")],
  ["tf tfvars hcl", mark(TerraformMark, "#7b42bc")],
  ["nix", kind("Nx", "#5277c3", "hex")],
  ["bzl bazel", kind("Bz", "#3f9b45")],
  ["cmake mk", MAKE],
  ["proto", kind("Pb", "#2f9e6e")],
  ["prisma", mark(PrismaMark, "#0d8aa8")],
  ["http rest", kind("API", "#0284c7", "wide")],
  ["diff patch", kind("±", "#15a34a", "page")],
  ["log", mark(TextMark, "#8a8f98")],
  ["lock", LOCK],
  ["code-workspace", mark(VscodeMark, "#1f8ad2")],
  // Data
  ["sql", mark(DatabaseMark, "#0369a1")],
  ["db sqlite sqlite3 mdb", mark(DatabaseMark, "#2f7f9e")],
  ["csv tsv ods numbers", mark(TableMark, "#16a34a")],
  ["parquet avro arrow orc", mark(DatabaseMark, "#7a5af8")],
  ["npy npz h5 hdf5 pkl", kind(MatrixIcon, "#4d77cf")],
  ["safetensors gguf onnx pt pth", mark(HuggingFaceLogo)],
  ["geojson gpx kml shp", kind(solid(MapsIcon, { soft: [0] }), "#2f9e44", "bare")],
  // Documents
  ["md markdown mdx", MARKDOWN],
  ["txt text rst adoc org", TEXT],
  ["pdf", kind("PDF", "#dc2626", "page")],
  ["doc docx", kind("W", "#2b5fc0", "page")],
  ["odt rtf", mark(TextMark, "#2b5fc0")],
  ["xls xlsx", kind("X", "#1d8348", "page")],
  ["ppt pptx odp", kind("P", "#d04423", "page")],
  ["tex bib cls", kind(FunctionIcon, "#0d7f7a", "page")],
  ["epub mobi", kind(solid(Book02Icon, { soft: [1] }), "#7a9b12", "bare")],
  ["ics", kind(solid(Calendar03Icon, { soft: [1] }), "#e0474c", "bare")],
  ["vcf", kind(solid(ContactIcon, { soft: [0], full: [3, 4] }), "#64748b", "bare")],
  ["eml msg mbox", kind(solid(Mail01Icon, { soft: [1] }), "#2b7fd4", "bare")],
  // Pictures and design
  ["png apng", mark(ImageMark, "#d42b5f")],
  ["jpg jpeg jfif", mark(ImageMark, "#c2571a")],
  ["gif", kind("GIF", "#c026d3", "wide")],
  ["webp avif heic heif jxl", mark(ImageMark, "#2f9e6e")],
  ["bmp tif tiff tga", mark(ImageMark, "#7b6f5b")],
  ["raw cr2 nef arw dng", kind(solid(Camera01Icon, { soft: [0], full: [1] }), "#57534e", "bare")],
  ["ico icns cur", kind(solid(StarIcon, { full: [0] }), "#d99000", "bare")],
  ["svg", mark(SvgMark, "#d27628")],
  ["psd psb", kind("Ps", "#1f8fe0")],
  ["ai eps", kind("Ai", "#d97a00")],
  ["indd", kind("Id", "#d6336c")],
  ["xd", kind("Xd", "#c837ab")],
  ["aep", kind("Ae", "#8a63e8")],
  ["prproj", kind("Pr", "#7a4fd6")],
  ["fig", mark(FigmaLogo)],
  ["sketch", kind(solid(SketchIcon, { soft: [1], full: [2] }), "#e89b00", "bare")],
  ["blend", kind(undefined, "#e87d0d", "cube")],
  ["obj stl fbx gltf glb usdz ply 3mf step stp dwg dxf", kind(undefined, "#5b7c99", "cube")],
  ["woff woff2 ttf otf eot pfb", mark(FontMark, "#db2777")],
  // Sound and video
  ["mp3 m4a aac ogg opus wma", kind(NOTES, "#e11d48", "round")],
  ["wav flac aiff aif", kind(AudioWave01Icon, "#e0561c", "round")],
  ["mid midi", kind(NOTES, "#7c4dcf", "round")],
  ["mp4 mov webm mkv avi wmv m4v mpg mpeg flv", kind(PLAY, "#9333ea", "wide")],
  ["srt vtt ass", kind("CC", "#64748b", "wide")],
  ["lottie riv", kind(PLAY, "#00a99d", "round")],
  // Archives, programs and the rest
  ["zip rar 7z gz tgz bz2 xz zst br tar", mark(ZipMark, "#d27628")],
  ["dmg iso img", kind(solid(HardDriveIcon, { soft: [0] }), "#6b7280", "bare")],
  ["pkg deb rpm", kind(undefined, "#a8623a", "box")],
  ["ipa", APPLE],
  ["exe msi dll", WINDOWS],
  ["apk aab", kind(solid(AndroidIcon, { full: [0] }), "#2fa84f", "bare")],
  ["bin dat bcmap o so dylib a", kind(BinaryCodeIcon, "#57534e")],
  ["pem crt cer p12 pfx", kind(Tick02Icon, "#2f7d5b", "shield")],
  ["key pub asc gpg", kind(KEY, "#b7791f", "shield")],
  ["bak tmp old", kind("~", "#8a8f98", "page")],
];
const BY_EXTENSION = new Map(KINDS.flatMap(([extensions, kind]) => extensions.split(" ").map((extension) => [extension, kind] as const)));
function kindOf(path: string): Kind {
  const name = path.split("/").at(-1)!;
  const known = (names: [RegExp, Kind][]) => names.find(([one]) => one.test(name))?.[1];
  const extension = name.includes(".") ? BY_EXTENSION.get(name.split(".").at(-1)!.toLowerCase()) : undefined;
  const document = !extension || extension === MARKDOWN || extension === TEXT ? known(DOCUMENTS) : undefined;
  return known(NAMED) ?? document ?? extension ?? OTHER;
}

/** How large a file's icon and a folder's are drawn, matching the file tree's styles. */
export const FILE_ICON = 16;
const AT = FILE_ICON / 20;
/** Marks of 16 have a margin of one around them: with it they are as large as the shapes. */
const MARK = 23;
/** The icon of a file's kind, which its name or its extension says. */
export function KindIcon({ path }: { path: string }) {
  const { on, color, shape } = kindOf(path);
  const { soft, solid: dark, icon = 15, text = 11, middle = 10 }: Shape = SHAPES[shape];
  return (
    <span className="file-kind" style={{ "--kind": color } as CSSProperties} aria-hidden>
      {(soft || dark) && (
        <svg viewBox="0 0 20 20" fill="currentColor">
          <path className="file-soft" d={soft} />
          <path d={dark} />
        </svg>
      )}
      {on && <span style={{ top: middle * AT, fontSize: (typeof on === "string" && on.length === 3 ? text * 0.77 : text) * AT }}>{typeof on === "string" ? on : <Icon name={on} size={("w" in on && on.w === 16 ? MARK : icon) * AT} />}</span>}
    </span>
  );
}
/** A folder's icon, shut or open, as large as a file's: for a list of files that is not a `FileTree`. */
export function FolderIcon({ open }: { open: boolean }) {
  return (
    <span className="file-folder" aria-hidden>
      <Icon name={open ? FolderOpenMark : FolderMark} size={FILE_ICON} />
    </span>
  );
}
