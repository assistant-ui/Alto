import { FileTree } from "alto-ui/kit/file-tree";
import { useState } from "react";

/** Every kind of file it knows, by the folder it is shown in. */
const FILES = {
  alto: "board.canvas plan.pages team.registry photos.images talk.slides",
  web: "index.html main.js server.ts app.tsx app.css theme.scss mixins.less base.styl app.vue app.svelte page.astro email.hbs schema.graphql engine.wasm main.js.map button.test.tsx button.stories.tsx app.component.ts",
  languages: "main.py notebook.ipynb main.go main.rs main.rb Main.java Main.kt Main.scala main.groovy core.clj App.swift App.m main.c main.cpp Main.cs Main.fs Main.vb index.php main.dart main.lua main.pl plot.r main.jl signal.mat main.ex main.erl Main.hs main.ml Main.elm main.zig main.nim main.cr main.d cpu.v boot.asm solve.f90 pay.cob main.pas main.lisp main.rkt family.prolog Token.sol coin.move player.gd water.glsl kernel.cu main.coffee open.applescript build.sh setup.ps1 run.bat edit.vim history.ts security.ts notice.tsx",
  settings: "package.json pnpm-lock.yaml bun.lock Cargo.lock tsconfig.json vite.config.ts vitest.config.ts rolldown.config.ts drizzle.config.ts postcss.config.js svgo.config.js .stylelintrc .oxlintrc.json .browserslistrc mise.toml mcp.json alto.code-workspace tailwind.config.js next.config.js nuxt.config.ts webpack.config.js babel.config.js eslint.config.js .prettierrc biome.json playwright.config.ts turbo.json wrangler.jsonc vercel.json .env .gitignore .gitlab-ci.yml CODEOWNERS Dockerfile Jenkinsfile Makefile Gemfile Cargo.toml go.mod requirements.txt composer.json pom.xml build.gradle data.json deploy.yaml settings.toml app.ini feed.xml main.tf flake.nix rules.bzl api.proto schema.prisma calls.http fix.patch server.log",
  data: "query.sql app.sqlite people.csv events.parquet weights.npy model.safetensors route.geojson",
  documents: "README.md AGENTS.md CLAUDE.md CHANGELOG.md LICENSE LICENSE.MIT NOTICES SECURITY.md SECURITY_CONTACTS robots.txt notes.md notes.txt report.pdf letter.docx budget.xlsx talk.pptx paper.tex novel.epub trip.ics ana.vcf hello.eml",
  design: "photo.png photo.jpg wave.gif photo.webp scan.tiff photo.raw favicon.ico logo.svg poster.psd logo.ai book.indd screens.xd titles.aep film.prproj screens.fig screens.sketch scene.blend chair.stl geist.woff2",
  media: "song.mp3 voice.wav tune.mid film.mp4 film.srt loader.lottie",
  other: "photos.zip disk.dmg tool.deb app.ipa setup.exe app.apk data.bin site.pem id.key notes.bak something.xyz",
};
const PATHS = Object.entries(FILES).flatMap(([folder, names]) => names.split(" ").map((name) => `${folder}/${name}`));

export default function Project() {
  const [open, setOpen] = useState("alto/board.canvas");
  return (
    <div className="card" style={{ width: "min(320px, 100%)", height: 560, padding: 0, overflow: "hidden" }}>
      <FileTree label="Project" paths={PATHS} open={open} onOpen={setOpen} />
    </div>
  );
}
