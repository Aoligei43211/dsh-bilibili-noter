import z from "@deepseek-ai/schemastery";
import { Context } from "@deepseek-ai/cordis";

//#region src/index.d.ts
declare const name = "dsh-obsidian";
declare const inject: string[];
declare const Config: z<Schemastery.ObjectS<{
  vaultPath: z<string, string>;
  useCli: z<boolean, boolean>;
  vaultWorkspaceOnly: z<boolean, boolean>;
  excludeDirs: z<string[], string[]>;
}>, Schemastery.ObjectT<{
  vaultPath: z<string, string>;
  useCli: z<boolean, boolean>;
  vaultWorkspaceOnly: z<boolean, boolean>;
  excludeDirs: z<string[], string[]>;
}>>;
type Cfg = {
  vaultPath?: string;
  useCli: boolean;
  vaultWorkspaceOnly?: boolean;
  excludeDirs: string[];
};
declare function apply(ctx: Context, config: Cfg): Promise<void>;
//#endregion
export { Config, apply, inject, name };