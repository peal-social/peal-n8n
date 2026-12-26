import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

interface PackageManifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  keywords?: string[];
  license?: string;
  n8n?: {
    credentials?: string[];
    n8nNodesApiVersion?: number;
    nodes?: string[];
    strict?: boolean;
  };
  name: string;
  peerDependencies?: Record<string, string>;
  version: string;
}

const packageDir = process.cwd();
const manifest = JSON.parse(
  readFileSync(path.join(packageDir, "package.json"), "utf8")
) as PackageManifest;

const runtimeDeps = Object.keys(manifest.dependencies ?? {});
if (runtimeDeps.length > 0) {
  throw new Error(
    `Verified n8n community nodes must have 0 runtime dependencies, found: ${runtimeDeps.join(", ")}`
  );
}

if (manifest.license !== "MIT") {
  throw new Error(`Expected MIT license, got: ${String(manifest.license)}`);
}

if (!manifest.keywords?.includes("n8n-community-node-package")) {
  throw new Error("Missing keyword: n8n-community-node-package");
}

for (const [dep, version] of Object.entries(manifest.devDependencies ?? {})) {
  if (!/^\d+\.\d+\.\d+/u.test(version)) {
    throw new Error(
      `devDependency ${dep} must be exact-pinned, got: ${version}`
    );
  }
}

const eslintConfig = readFileSync(
  path.join(packageDir, "eslint.config.mjs"),
  "utf8"
);
if (
  eslintConfig !==
  "import { config } from '@n8n/node-cli/eslint';\n\nexport default config;\n"
) {
  throw new Error(
    "eslint.config.mjs must remain the untouched @n8n/node-cli config"
  );
}

const n8nWorkflowVersion = manifest.devDependencies?.["n8n-workflow"];
if (!n8nWorkflowVersion) {
  throw new Error("Missing n8n-workflow in devDependencies");
}

const scratch = mkdtempSync(path.join(tmpdir(), "peal-n8n-smoke-"));

function listFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...listFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

try {
  const packOut = execFileSync("npm", ["pack", "--pack-destination", scratch], {
    cwd: packageDir,
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .at(-1);

  if (!packOut) {
    throw new Error("npm pack produced no tarball filename");
  }

  const tarball = path.join(scratch, packOut);
  const installDir = path.join(scratch, "install");
  execFileSync("mkdir", ["-p", installDir]);

  execFileSync(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      "--ignore-scripts",
      tarball,
      `n8n-workflow@${n8nWorkflowVersion}`,
    ],
    { cwd: installDir, stdio: "inherit" }
  );

  const installedRoot = path.join(installDir, "node_modules", manifest.name);
  const allInstalledFiles = listFiles(installedRoot);
  for (const file of allInstalledFiles) {
    if (file.endsWith(".map") || file.endsWith(".tsbuildinfo")) {
      throw new Error(`Unexpected artifact shipped in tarball: ${file}`);
    }
  }

  const req = createRequire(path.join(installedRoot, "package.json"));
  const declared = [
    ...(manifest.n8n?.credentials ?? []),
    ...(manifest.n8n?.nodes ?? []),
  ];

  if (declared.length === 0) {
    throw new Error("No n8n nodes or credentials declared in package.json");
  }

  for (const rel of declared) {
    const loaded = req(path.join(installedRoot, rel)) as Record<
      string,
      new () => Record<string, unknown>
    >;
    const exportedClasses = Object.values(loaded).filter(
      (value) => typeof value === "function"
    );
    if (exportedClasses.length === 0) {
      throw new Error(`Module ${rel} exported no constructible class`);
    }
    for (const Ctor of exportedClasses) {
      const instance = new Ctor();
      if (!instance) {
        throw new Error(`Failed to instantiate class from ${rel}`);
      }
    }
  }

  console.log(
    `Smoke test passed: ${manifest.name}@${manifest.version} (${declared.length} entries loaded, 0 runtime deps, MIT license)`
  );
} finally {
  rmSync(scratch, { force: true, recursive: true });
}
