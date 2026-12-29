import { LogoList } from "alto-ui/kit";
import { BaseUiLogo, NextjsLogo, PnpmLogo, ReactLogo, ShadcnLogo, TailwindLogo, TypescriptLogo, VercelLogo } from "alto-ui/kit/logos";

export default function Stack() {
  return (
    <div style={{ width: "min(420px, 100%)" }}>
      <LogoList
        label="What it is made with"
        items={[
          { title: "Next.js", icon: NextjsLogo, about: "Framework" },
          { title: "React", icon: ReactLogo, color: "#58c4dc", about: "Library" },
          { title: "TypeScript", icon: TypescriptLogo, color: "#3178c6", about: "Language" },
          { title: "Tailwind", icon: TailwindLogo, color: "#38bdf8", about: "Styling" },
          { title: "Base UI", icon: BaseUiLogo, color: "#7c3aed", about: "Primitives" },
          { title: "shadcn/ui", icon: ShadcnLogo, about: "Components" },
          { title: "pnpm", icon: PnpmLogo, color: "#f69220", about: "Packages" },
          { title: "Vercel", icon: VercelLogo, about: "Hosting" },
        ]}
      />
    </div>
  );
}
