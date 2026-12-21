import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const message =
  "Call sameOriginJsonRejection() before reading a mutation body so a cross-site form cannot post. The Cents webhook is the only route that skips this, because Cents calls it from another site.";

function callsSameOriginJson(node) {
  if (!node || typeof node !== "object") return false;
  if (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "sameOriginJsonRejection"
  ) return true;
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      if (value.some((item) => callsSameOriginJson(item))) return true;
    } else if (value && typeof value === "object" && "type" in value && callsSameOriginJson(value)) {
      return true;
    }
  }
  return false;
}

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
    "use-store-name": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          useStoreName:
            "Use stores.soho or stores.east_village from db/stores so a store's display name stays in one place.",
        },
      },
      create(context) {
        const filename = context.filename.replaceAll("\\", "/");
        if (!filename.includes("/app/")) return {};
        function report(node, value) {
          if (value === "SoHo" || value === "East Village") {
            context.report({ node, messageId: "useStoreName" });
          }
        }
        return {
          Literal(node) {
            if (typeof node.value === "string") report(node, node.value);
          },
          TemplateLiteral(node) {
            if (node.expressions.length === 0 && node.quasis.length === 1) {
              report(node, node.quasis[0].value.cooked);
            }
          },
          JSXText(node) {
            report(node, node.value.trim());
          },
        };
      },
    },
    "use-stores-module": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          useStoresModule:
            "Import stores and StoreId from db/stores. db/eligible-orders only exports eligibility queries.",
        },
      },
      create(context) {
        const filename = context.filename.replaceAll("\\", "/");
        function fromEligibleOrders(source) {
          return typeof source === "string" && source.includes("eligible-orders");
        }
        function namesStore(specifier) {
          const imported = specifier.imported ?? specifier.local;
          return imported?.type === "Identifier" && (imported.name === "stores" || imported.name === "StoreId");
        }
        return {
          ImportDeclaration(node) {
            if (!fromEligibleOrders(node.source.value)) return;
            if (node.specifiers.some(namesStore)) {
              context.report({ node, messageId: "useStoresModule" });
            }
          },
          ExportNamedDeclaration(node) {
            if (node.source && fromEligibleOrders(node.source.value) && node.specifiers.some(namesStore)) {
              context.report({ node, messageId: "useStoresModule" });
            }
            if (
              filename.endsWith("/db/eligible-orders.ts") &&
              node.source &&
              typeof node.source.value === "string" &&
              node.source.value.includes("stores") &&
              node.specifiers.some(namesStore)
            ) {
              context.report({ node, messageId: "useStoresModule" });
            }
          },
        };
      },
    },
    "require-same-origin-json": {
      meta: {
        type: "problem",
        schema: [],
        messages: { requireSameOriginJson: message },
      },
      create(context) {
        const filename = context.filename.replaceAll("\\", "/");
        const guarded =
          filename.includes("/app/api/") &&
          filename.endsWith("/route.ts") &&
          !filename.endsWith("/app/api/cents/webhook/route.ts");
        if (!guarded) return {};
        return {
          FunctionDeclaration(node) {
            if (node.id?.name !== "POST" || node.parent?.type !== "ExportNamedDeclaration") return;
            if (!callsSameOriginJson(node.body)) context.report({ node: node.id, messageId: "requireSameOriginJson" });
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
      "laverie/use-store-name": "error",
      "laverie/use-stores-module": "error",
      "laverie/require-same-origin-json": "error",
    },
  },
]);

export default eslintConfig;
