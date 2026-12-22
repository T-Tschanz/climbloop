import { access, chmod, cp, lstat, mkdir, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin } from "vite";

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

// Windows sync folders may set the read-only directory flag after a build.
// Restrict attribute changes to generated directories, without following links.
async function prepareOutput(path: string): Promise<void> {
  const stat = await lstat(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) return;
  if (!(stat.mode & 0o200)) await chmod(path, stat.mode | 0o200);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) await prepareOutput(resolve(path, entry.name));
  }
}

// Packages Sites metadata and migrations after Vite finishes compiling.
export function sites(): Plugin {
  let root = process.cwd();

  return {
    name: "sites",
    apply: "build",
    configResolved(config) {
      root = config.root;
    },
    async closeBundle() {
      const outputDirectory = resolve(root, "dist", ".openai");
      const hostingConfig = resolve(root, ".openai", "hosting.json");
      const drizzleSource = resolve(root, "drizzle");

      if (process.platform === "win32" && await exists(outputDirectory)) {
        await prepareOutput(outputDirectory);
      }
      await rm(outputDirectory, { recursive: true, force: true, maxRetries: 3 });
      await mkdir(outputDirectory, { recursive: true });

      if (await exists(hostingConfig)) {
        await cp(hostingConfig, resolve(outputDirectory, "hosting.json"));
      }
      if (await exists(drizzleSource)) {
        await cp(drizzleSource, resolve(outputDirectory, "drizzle"), {
          recursive: true,
        });
      }
    },
  };
}
