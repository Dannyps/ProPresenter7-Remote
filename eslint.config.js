// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

/**
 * Layering rule: the app talks to ProPresenter only through the
 * ProPresenterService contract in src/domain. UI, state and domain code may
 * never import a concrete service implementation or the mock, so a transport
 * can be swapped by adding a new folder under src/services/ and wiring it in
 * src/main.ts.
 */
const noConcreteServices = {
  "no-restricted-imports": [
    "error",
    {
      patterns: [
        {
          group: ["**/services/**", "**/services", "**/mock/**", "**/mock"],
          message:
            "Depend on the ProPresenterService contract in src/domain, not on a concrete implementation. Only src/main.ts wires services.",
        },
      ],
    },
  ],
};

export default tseslint.config(
  { ignores: ["dist/", "node_modules/", "docs/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  { files: ["src/ui/**", "src/state/**", "src/domain/**", "src/lib/**"], rules: noConcreteServices },
  {
    files: ["src/domain/**", "src/lib/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/services/**", "**/mock/**", "**/state/**", "**/ui/**"],
              message: "domain/ and lib/ are the bottom layer and must not depend on the rest of the app.",
            },
          ],
        },
      ],
    },
  },
);
