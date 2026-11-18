import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Fronteiras das quatro camadas (ADR-011 §2.4). O domínio não conhece frameworks nem infra;
// a aplicação não conhece a infra nem a UI. Uma violação parte o lint, e o lint parte o CI.
const FRAMEWORKS = ["next", "next/*", "react", "react-dom", "@prisma/*", "ioredis", "@aws-sdk/*", "better-auth", "better-auth/*"];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { group: FRAMEWORKS, message: "domain/ não importa frameworks nem SDKs (ADR-011 §2.4)." },
          { group: ["@/application/*", "@/infra/*", "@/app/*", "@/generated/*"], message: "domain/ não depende de camadas exteriores." },
        ],
      }],
    },
  },
  {
    files: ["src/application/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { group: ["@/infra/*", "@/app/*", "@/generated/*", "@prisma/*", "ioredis", "@aws-sdk/*"], message: "application/ fala com a infra só através de portas (ADR-011 §2.4)." },
        ],
      }],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "src/generated/**", "Referencias/**", "dist/**"]),
]);
