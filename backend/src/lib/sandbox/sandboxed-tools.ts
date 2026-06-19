import {
  createBashToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  createEditToolDefinition,
  createGrepToolDefinition,
  createFindToolDefinition,
  createLsToolDefinition,
  createLocalBashOperations,
  type ToolDefinition,
  type BashOperations,
  type ReadOperations,
  type WriteOperations,
  type EditOperations,
  type GrepOperations,
  type FindOperations,
  type LsOperations,
} from "@earendil-works/pi-coding-agent";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { access as fsAccess, mkdir as fsMkdir, readFile as fsReadFile, stat as fsStat, writeFile as fsWrite } from "node:fs/promises";
import { SANDBOX_MODE } from "./config.js";
import {
  createSandboxedBashOps,
  createSandboxedReadOps,
  createSandboxedWriteOps,
  createSandboxedEditOps,
  createSandboxedGrepOps,
  createSandboxedFindOps,
  createSandboxedLsOps,
  simpleGlob,
} from "./operations.js";
import { buildPathMappings, virtualToReal, sanitizeOutput, type PathMapping } from "../virtual-paths.js";

export function createSandboxedToolDefinitions(
  workspacePath: string,
): ToolDefinition[] {
  const mappings = buildPathMappings(workspacePath);

  if (SANDBOX_MODE === "off") {
    return createTranslationOnlyTools(workspacePath, mappings);
  }

  return [
    createBashToolDefinition(workspacePath, { operations: createSandboxedBashOps(workspacePath, mappings) }),
    createReadToolDefinition(workspacePath, { operations: createSandboxedReadOps(workspacePath, mappings) }),
    createWriteToolDefinition(workspacePath, { operations: createSandboxedWriteOps(workspacePath, mappings) }),
    createEditToolDefinition(workspacePath, { operations: createSandboxedEditOps(workspacePath, mappings) }),
    createGrepToolDefinition(workspacePath, { operations: createSandboxedGrepOps(workspacePath, mappings) }),
    createFindToolDefinition(workspacePath, { operations: createSandboxedFindOps(workspacePath, mappings) }),
    createLsToolDefinition(workspacePath, { operations: createSandboxedLsOps(workspacePath, mappings) }),
  ] as ToolDefinition[];
}

function createTranslationOnlyTools(
  workspacePath: string,
  mappings: PathMapping[],
): ToolDefinition[] {
  const tr = (p: string) => virtualToReal(p, mappings);

  const translateCommand = (cmd: string): string => {
    let result = cmd;
    for (const { virtual: v, real: r } of mappings) {
      if (result.includes(v)) result = result.split(v).join(r);
    }
    return result;
  };

  const localBash = createLocalBashOperations();

  const bashOps: BashOperations = {
    async exec(command, cwd, options) {
      const translatedCommand = translateCommand(command);
      const translatedCwd = tr(cwd);
      const wrappedOptions = {
        ...options,
        onData: (chunk: Buffer) => {
          options.onData(Buffer.from(sanitizeOutput(chunk.toString(), mappings)));
        },
      };
      return localBash.exec(translatedCommand, translatedCwd, wrappedOptions);
    },
  };

  const readOps: ReadOperations = {
    async readFile(absPath: string) {
      return fsReadFile(tr(absPath));
    },
    async access(absPath: string) {
      return fsAccess(tr(absPath));
    },
  };

  const writeOps: WriteOperations = {
    async writeFile(absPath: string, content: string) {
      return fsWrite(tr(absPath), content, "utf-8");
    },
    async mkdir(dir: string): Promise<void> {
      await fsMkdir(tr(dir), { recursive: true });
    },
  };

  const editOps: EditOperations = {
    ...readOps,
    ...writeOps,
  };

  const grepOps: GrepOperations = {
    isDirectory(absPath: string) {
      return statSync(tr(absPath)).isDirectory();
    },
    readFile(absPath: string) {
      return readFileSync(tr(absPath), "utf-8");
    },
  };

  const findOps: FindOperations = {
    exists(absPath: string) {
      return existsSync(tr(absPath));
    },
    glob(pattern: string, cwd: string, options: { ignore: string[]; limit: number }) {
      return simpleGlob(pattern, tr(cwd), options.limit);
    },
  };

  const lsOps: LsOperations = {
    exists(absPath: string) {
      return existsSync(tr(absPath));
    },
    async stat(absPath: string) {
      return fsStat(tr(absPath));
    },
    readdir(absPath: string) {
      return readdirSync(tr(absPath), { encoding: "utf-8" }) as string[];
    },
  };

  return [
    createBashToolDefinition(workspacePath, { operations: bashOps }),
    createReadToolDefinition(workspacePath, { operations: readOps }),
    createWriteToolDefinition(workspacePath, { operations: writeOps }),
    createEditToolDefinition(workspacePath, { operations: editOps }),
    createGrepToolDefinition(workspacePath, { operations: grepOps }),
    createFindToolDefinition(workspacePath, { operations: findOps }),
    createLsToolDefinition(workspacePath, { operations: lsOps }),
  ] as ToolDefinition[];
}
