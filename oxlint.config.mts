import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import vitest from "ultracite/oxlint/vitest";

import { untouched } from "./oxfmt.config.mts";

export default defineConfig({
  env: core.env ?? {},
  extends: [core, antiSlop, vitest],
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    ...untouched,
    "dist/**",
    "scripts/**",
    "e2e/**",
  ],
  options: { typeAware: true },
  overrides: [
    {
      files: ["**/*.node.ts", "**/*.credentials.ts"],
      rules: { "unicorn/filename-case": "off" },
    },
    {
      files: ["nodes/**"],
      rules: { "oxc/no-this-in-exported-function": "off" },
    },
    {
      files: [
        "nodes/Peal/transport/parse.ts",
        "nodes/Peal/transport/errors.ts",
        "nodes/Peal/transport/output.ts",
        "nodes/Peal/transport/presigned-upload.ts",
        "nodes/Peal/transport/time.ts",
      ],
      rules: {
        "anti-slop/no-runtime-typeof": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unknown-returns": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
      },
    },
    {
      files: ["test/helpers.ts"],
      rules: {
        "anti-slop/no-chained-type-assertions": "off",
        "anti-slop/no-unknown-parameters": "off",
        "anti-slop/no-unknown-returns": "off",
        "anti-slop/no-unsafe-dictionary-type": "off",
        "anti-slop/require-safety-comment-for-type-assertion": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
  ],
});
