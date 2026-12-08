import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const laverie = {
  rules: {
    "use-load-local-env": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          useLoadLocalEnv:
            "Call loadLocalEnv() so .env.local wins over .env and existing process env, including CI, stays untouched.",
        },
      },
      create(context) {
        return {
          MemberExpression(node) {
            if (
              node.computed ||
              node.object.type !== "Identifier" ||
              node.object.name !== "process" ||
              node.property.type !== "Identifier" ||
              node.property.name !== "loadEnvFile"
            ) return;
            const filename = context.filename.replaceAll("\\", "/");
            if (filename.endsWith("/db/load-env.mjs")) return;
            context.report({ node, messageId: "useLoadLocalEnv" });
          },
        };
      },
    },
  },
};

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    plugins: { laverie },
    rules: {
      "laverie/use-load-local-env": "error",
    },
  },
]);

export default eslintConfig;
