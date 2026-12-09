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
    "use-create-pool": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          useCreatePool:
            "Use createPool() so an idle client error is logged and connection and query waits stay bounded. Do not construct pg.Pool directly.",
        },
      },
      create(context) {
        return {
          NewExpression(node) {
            const callee = node.callee;
            const constructsPool =
              callee.type === "MemberExpression" &&
              !callee.computed &&
              callee.property.type === "Identifier" &&
              callee.property.name === "Pool" &&
              callee.object.type === "Identifier" &&
              callee.object.name === "pg";
            if (!constructsPool) return;
            const filename = context.filename.replaceAll("\\", "/");
            if (filename.endsWith("/db/pool.mjs")) return;
            context.report({ node, messageId: "useCreatePool" });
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
      "laverie/use-create-pool": "error",
    },
  },
]);

export default eslintConfig;
