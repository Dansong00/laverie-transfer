import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const message =
  "Call readAuthenticatedJson() so a mutation route checks the session before reading the body and refuses JSON above authenticatedJsonByteLimit. The Cents webhook is the only route that skips this, because Cents calls it from another site.";

function callsAuthenticatedJson(node) {
  if (!node || typeof node !== "object") return false;
  if (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "readAuthenticatedJson"
  ) return true;
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      if (value.some((item) => callsAuthenticatedJson(item))) return true;
    } else if (value && typeof value === "object" && "type" in value && callsAuthenticatedJson(value)) {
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
    "safe-test-database": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          useSafeHelper:
            "Tests must not read process.env.DATABASE_URL directly. Call requireSafeTestDatabaseUrl() or createSafeTestPool() from tests/helpers/safe-test-database, or setupDisposableTestDatabase() from tests/helpers/disposable-database.",
          noDirectReset:
            "Tests must not drop or truncate schemas or tables directly. Reset data through setupDisposableTestDatabase() or another helper in tests/helpers/ so destructive SQL stays behind assertSafeTestDatabaseUrl().",
        },
      },
      create(context) {
        const filename = context.filename.replaceAll("\\", "/");
        const inTests = filename.includes("/tests/") || filename.includes("/e2e/");
        const inPlaywright = filename.endsWith("/playwright.config.ts");
        if (!inTests && !inPlaywright) return {};
        const inHelper = filename.includes("/tests/helpers/");
        const readsDatabaseUrl =
          filename.endsWith("/tests/helpers/safe-test-database.ts");

        function reportDatabaseUrl(node) {
          if (readsDatabaseUrl) return;
          context.report({ node, messageId: "useSafeHelper" });
        }

        function sqlText(node) {
          if (node.type === "Literal" && typeof node.value === "string") return node.value;
          if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
            return node.quasis.map((quasi) => quasi.value.cooked ?? "").join("");
          }
          return "";
        }

        function reportReset(node) {
          if (inHelper) return;
          const text = sqlText(node);
          if (/\b(drop\s+(schema|table)|truncate\s+)/i.test(text)) {
            context.report({ node, messageId: "noDirectReset" });
          }
        }

        return {
          MemberExpression(node) {
            if (
              node.computed ||
              node.object.type !== "MemberExpression" ||
              node.object.computed ||
              node.object.object.type !== "Identifier" ||
              node.object.object.name !== "process" ||
              node.object.property.type !== "Identifier" ||
              node.object.property.name !== "env" ||
              node.property.type !== "Identifier" ||
              node.property.name !== "DATABASE_URL"
            ) {
              if (
                node.computed &&
                node.object.type === "MemberExpression" &&
                !node.object.computed &&
                node.object.object.type === "Identifier" &&
                node.object.object.name === "process" &&
                node.object.property.type === "Identifier" &&
                node.object.property.name === "env" &&
                node.property.type === "Literal" &&
                node.property.value === "DATABASE_URL"
              ) {
                reportDatabaseUrl(node);
              }
              return;
            }
            reportDatabaseUrl(node);
          },
          Literal: reportReset,
          TemplateLiteral: reportReset,
        };
      },
    },
    "parse-due-instant": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          parseDueInstant:
            "Parse due dates with parseDueInstant() so a date-only string cannot become UTC midnight and roll back a New York calendar day.",
        },
      },
      create(context) {
        function namesDueAt(node) {
          if (!node || typeof node !== "object") return false;
          if (node.type === "Identifier" && node.name === "dueAt") return true;
          return (
            node.type === "MemberExpression" &&
            !node.computed &&
            node.property.type === "Identifier" &&
            node.property.name === "dueAt"
          );
        }
        return {
          NewExpression(node) {
            if (node.callee.type !== "Identifier" || node.callee.name !== "Date") return;
            if (node.arguments.length === 0) return;
            if (node.arguments.some(namesDueAt)) {
              context.report({ node, messageId: "parseDueInstant" });
            }
          },
        };
      },
    },
    "use-display-phase": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          useDisplayPhase:
            "Use displayPhase from transfer/batch-state. derivedPhase was a leftover alias and can drift from the section label.",
        },
      },
      create(context) {
        return {
          Identifier(node) {
            if (node.name === "derivedPhase") {
              context.report({ node, messageId: "useDisplayPhase" });
            }
          },
        };
      },
    },
    "no-external-io-in-transaction": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          noExternalIo:
            "Keep Twilio, fetch, and other external IO outside db.transaction() so a slow provider cannot hold a database lock.",
        },
      },
      create(context) {
        const ioNames = new Set([
          "fetch",
          "startVerification",
          "checkVerification",
          "cancelVerification",
        ]);
        function isTransactionCall(node) {
          return (
            node?.type === "CallExpression" &&
            node.callee.type === "MemberExpression" &&
            !node.callee.computed &&
            node.callee.property.type === "Identifier" &&
            node.callee.property.name === "transaction"
          );
        }
        function isExternalIo(node) {
          const callee = node.callee;
          if (callee.type === "Identifier") return ioNames.has(callee.name);
          return (
            callee.type === "MemberExpression" &&
            !callee.computed &&
            callee.property.type === "Identifier" &&
            callee.property.name === "fetch"
          );
        }
        return {
          CallExpression(node) {
            if (!isExternalIo(node)) return;
            const ancestors = context.sourceCode.getAncestors(node);
            if (ancestors.some(isTransactionCall)) {
              context.report({ node, messageId: "noExternalIo" });
            }
          },
        };
      },
    },
    "use-operation-lifecycle": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          useOperationLifecycle:
            "Read batch lifecycle from typed operations columns through transfer/operation-lifecycle. Historical API result JSON belongs only in transfer/historical-operation-result.ts.",
        },
      },
      create(context) {
        const filename = context.filename.replaceAll("\\", "/");
        if (filename.endsWith("/transfer/historical-operation-result.ts")) return {};
        function sqlText(node) {
          if (node.type === "Literal" && typeof node.value === "string") return node.value;
          if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
            return node.quasis.map((quasi) => quasi.value.cooked ?? "").join("");
          }
          if (node.type === "TemplateElement") return node.value.cooked ?? "";
          return "";
        }
        function reportIfHistorical(node) {
          const text = sqlText(node);
          if (/result\s*(?:#>>|->>)/.test(text) || /\{result,/.test(text)) {
            context.report({ node, messageId: "useOperationLifecycle" });
          }
        }
        return {
          Literal: reportIfHistorical,
          TemplateLiteral: reportIfHistorical,
          TemplateElement: reportIfHistorical,
        };
      },
    },
    "no-hard-navigation": {
      meta: {
        type: "problem",
        schema: [],
        messages: {
          noHardNavigation:
            "Apply the result in place, or use router.refresh() inside startTransition.",
        },
      },
      create(context) {
        const filename = context.filename.replaceAll("\\", "/");
        if (!filename.includes("/app/")) return {};
        const signOutRedirect = filename.endsWith("/app/ui/sign-out-button.tsx");
        if (signOutRedirect) return {};
        function propertyName(node) {
          if (!node || node.type !== "MemberExpression") return null;
          if (!node.computed && node.property.type === "Identifier") return node.property.name;
          if (node.computed && node.property.type === "Literal" && typeof node.property.value === "string") {
            return node.property.value;
          }
          return null;
        }
        function isLocationObject(node) {
          if (!node) return false;
          if (node.type === "Identifier" && node.name === "location") return true;
          if (node.type !== "MemberExpression" || propertyName(node) !== "location") return false;
          return (
            node.object.type === "Identifier" &&
            (node.object.name === "window" ||
              node.object.name === "globalThis" ||
              node.object.name === "document")
          );
        }
        return {
          CallExpression(node) {
            const callee = node.callee;
            if (callee.type !== "MemberExpression") return;
            const method = propertyName(callee);
            if (method !== "replace" && method !== "reload") return;
            if (!isLocationObject(callee.object)) return;
            context.report({ node, messageId: "noHardNavigation" });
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
            if (!callsAuthenticatedJson(node.body)) context.report({ node: node.id, messageId: "requireSameOriginJson" });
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
      "laverie/parse-due-instant": "error",
      "laverie/use-display-phase": "error",
      "laverie/no-external-io-in-transaction": "error",
      "laverie/require-same-origin-json": "error",
      "laverie/use-operation-lifecycle": "error",
      "laverie/no-hard-navigation": "error",
      "laverie/safe-test-database": "error",
    },
  },
]);

export default eslintConfig;
