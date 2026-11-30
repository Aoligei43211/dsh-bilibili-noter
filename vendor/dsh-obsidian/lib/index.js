import z from "@deepseek-ai/schemastery";
import path from "node:path";
import { homedir } from "node:os";
import { access, copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { isMap, parse, parseDocument } from "yaml";
import { defineTool } from "@deepseek-ai/dsh-tools";
//#region src/workspace.ts
function isWorkspaceInVault(vaultRoot, cwd) {
	if (!cwd || !path.isAbsolute(cwd)) return false;
	const relative = path.relative(path.resolve(vaultRoot), path.resolve(cwd));
	return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
//#endregion
//#region src/vault-path.ts
function appConfigCandidates(platform = process.platform, env = process.env) {
	const home = homedir();
	const mac = path.join(home, "Library", "Application Support", "obsidian", "obsidian.json");
	const linux = path.join(home, ".config", "obsidian", "obsidian.json");
	const appData = env.APPDATA ? path.join(env.APPDATA, "obsidian", "obsidian.json") : void 0;
	return [...new Set((platform === "win32" ? [
		appData,
		linux,
		mac
	] : platform === "darwin" ? [
		mac,
		appData,
		linux
	] : [
		linux,
		appData,
		mac
	]).filter((candidate) => Boolean(candidate)))];
}
async function detectVaultRootFromAppConfig(read = readFile) {
	for (const file of appConfigCandidates()) try {
		const raw = await read(file, "utf8");
		const cfg = JSON.parse(raw);
		const entries = Object.values(cfg.vaults ?? {});
		const found = entries.find((v) => v.open) ?? entries[0];
		if (found?.path) return found.path;
	} catch {}
	return null;
}
function resolveVaultRoot(configVaultPath, detected) {
	if (configVaultPath) return path.resolve(configVaultPath);
	if (detected) return detected;
	throw new Error("Obsidian vault not configured: set `vaultPath` in plugin config, or open a vault in Obsidian");
}
function normalizeVaultPath(p) {
	return p.replace(/\\/g, "/");
}
function guardPath(vaultRoot, rel) {
	if (typeof rel !== "string" || rel.trim() === "") throw new Error("path must be a non-empty string");
	const normalized = normalizeVaultPath(rel);
	if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) throw new Error(`path escapes vault root: ${rel}`);
	const root = path.resolve(vaultRoot);
	const abs = path.resolve(root, normalized);
	const relative = path.relative(root, abs);
	if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error(`path escapes vault root: ${rel}`);
	return abs;
}
//#endregion
//#region src/spawn.ts
async function run(cmd, args, opts = {}) {
	const executable = await resolveCommand(cmd);
	return new Promise((resolve, reject) => {
		const child = spawnCommand(executable, args, opts.cwd, "pipe");
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (d) => {
			stdout += d.toString();
		});
		child.stderr.on("data", (d) => {
			stderr += d.toString();
		});
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) resolve({
				stdout,
				stderr
			});
			else reject(/* @__PURE__ */ new Error(`${cmd} exited with code ${code}: ${stderr.trim()}`));
		});
	});
}
const availabilityCache = /* @__PURE__ */ new Map();
async function binaryAvailable(cmd) {
	const cached = availabilityCache.get(cmd);
	if (cached !== void 0) return cached;
	const executable = await resolveCommand(cmd);
	let available = false;
	try {
		available = await new Promise((resolve) => {
			const child = spawnCommand(executable, ["--version"], void 0, "ignore");
			child.on("error", () => resolve(false));
			child.on("exit", (code) => resolve(code === 0));
		});
	} catch {
		available = false;
	}
	availabilityCache.set(cmd, available);
	return available;
}
async function resolveCommand(cmd) {
	if (process.platform !== "win32") return cmd;
	const hasPath = cmd.includes("\\") || cmd.includes("/") || path.win32.isAbsolute(cmd);
	const suffixes = /\.(?:com|exe|bat|cmd)$/i.test(cmd) ? [""] : windowsPathExtensions();
	const names = [...new Set(suffixes.map((suffix) => `${cmd}${suffix}`))];
	const candidates = hasPath ? names : (process.env.PATH ?? "").split(path.delimiter).filter(Boolean).flatMap((dir) => names.map((name) => path.win32.join(dir.replace(/^"|"$/g, ""), name)));
	for (const candidate of candidates) try {
		await access(candidate);
		return candidate;
	} catch {}
	return cmd;
}
function windowsPathExtensions() {
	return (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean).map((ext) => ext.toLowerCase());
}
function spawnCommand(cmd, args, cwd, stdio = "pipe") {
	if (!(process.platform === "win32" && /\.(?:bat|cmd)$/i.test(cmd))) return stdio === "pipe" ? spawn(cmd, args, {
		cwd,
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		]
	}) : spawn(cmd, args, {
		cwd,
		stdio: "ignore"
	});
	if ([cmd, ...args].some((value) => /[%!&|<>^"();\r\n]/.test(value))) throw new Error("refusing unsafe arguments for a Windows command script");
	const comspec = process.env.ComSpec ?? process.env.COMSPEC ?? "cmd.exe";
	const commandLine = [quoteWindowsArg(cmd), ...args.map(quoteWindowsArg)].join(" ");
	const shellCommand = commandLine.startsWith("\"") ? `"${commandLine}"` : commandLine;
	return spawn(comspec, [
		"/d",
		"/s",
		"/c",
		shellCommand
	], {
		cwd,
		stdio: stdio === "pipe" ? [
			"ignore",
			"pipe",
			"pipe"
		] : "ignore",
		windowsVerbatimArguments: true
	});
}
function quoteWindowsArg(value) {
	if (value !== "" && !/\s/.test(value)) return value;
	return `"${value.replace(/(\\*)"/g, "$1$1\\\"").replace(/(\\*)$/, "$1$1")}"`;
}
//#endregion
//#region src/frontmatter.ts
const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
function parseFrontmatter(content) {
	const match = FRONTMATTER_RE.exec(content);
	if (!match) return {
		data: null,
		raw: null,
		body: content
	};
	const raw = match[1];
	let data = null;
	try {
		const parsed = parse(raw);
		if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed;
	} catch {
		data = null;
	}
	return {
		data,
		raw,
		body: content.slice(match[0].length)
	};
}
function setFrontmatterProperty(content, key, value) {
	const { data, raw, body } = parseFrontmatter(content);
	assertEditableFrontmatter(data, raw);
	const doc = parseDocument(raw ?? "");
	doc.set(key, value);
	return renderDocument(doc, body);
}
function deleteFrontmatterProperty(content, key) {
	const { data, raw, body } = parseFrontmatter(content);
	assertEditableFrontmatter(data, raw);
	if (raw === null) return content;
	const doc = parseDocument(raw);
	doc.delete(key);
	return renderDocument(doc, body);
}
function assertEditableFrontmatter(data, raw) {
	if (data === null && raw !== null) throw new Error("cannot modify a note whose frontmatter is not a YAML object");
}
function renderDocument(doc, body) {
	const contents = doc.contents;
	if (contents === null || isMap(contents) && contents.items.length === 0) return body;
	return `---\n${doc.toString().replace(/\n$/, "")}\n---\n${body}`;
}
//#endregion
//#region src/tags.ts
const FENCED_CODE_RE = /```[\s\S]*?```/g;
const INLINE_TAG_RE = /(?:^|\s)#([\p{L}\p{N}_/-]+)/gu;
function extractTags(content) {
	const tags = /* @__PURE__ */ new Set();
	const { data } = parseFrontmatter(content);
	if (data && typeof data === "object" && !Array.isArray(data)) {
		const t = data.tags;
		if (typeof t === "string") tags.add(t);
		else if (Array.isArray(t)) {
			for (const x of t) if (typeof x === "string") tags.add(x);
		}
	}
	const withoutCode = content.replace(FENCED_CODE_RE, "");
	for (const m of withoutCode.matchAll(INLINE_TAG_RE)) {
		const tag = m[1];
		if (tag && !/^\d+$/.test(tag)) tags.add(tag);
	}
	return tags;
}
//#endregion
//#region src/case-fold.ts
function foldCase(value) {
	return [...value].map((char) => {
		const cherokeeFold = cherokeeCaseFold(char.codePointAt(0) ?? 0);
		if (cherokeeFold !== null) return String.fromCodePoint(cherokeeFold);
		const lower = char.toLowerCase();
		if ([...lower].length !== 1) return char;
		const upperLower = char.toUpperCase().toLowerCase();
		if (char !== "ı" && [...upperLower].length === 1) return upperLower;
		return lower;
	}).join("");
}
function cherokeeCaseFold(codePoint) {
	if (codePoint >= 5024 && codePoint <= 5109) return codePoint;
	if (codePoint >= 5112 && codePoint <= 5117) return codePoint - 8;
	if (codePoint >= 43888 && codePoint <= 43967) return codePoint - 38864;
	return null;
}
function includesFolded(text, query) {
	return foldCase(text).includes(foldCase(query));
}
//#endregion
//#region src/wikilink.ts
const WIKILINK_RE$1 = /\[\[([^\[\]\n|#]+)(?:#[^\[\]\n|]*)?(?:\|[^\[\]\n]*)?\]\]/g;
function extractLinkTargets(content) {
	const targets = /* @__PURE__ */ new Set();
	for (const match of content.matchAll(WIKILINK_RE$1)) {
		const target = match[1].trim();
		if (target) targets.add(target);
	}
	return [...targets];
}
function noteTitleFromPath(filePath) {
	return (filePath.split(/[\\/]/).pop() ?? filePath).replace(/\.md$/i, "");
}
function normalizeNotePath(p) {
	return normalizeVaultPath(p);
}
function stripMd(p) {
	return normalizeNotePath(p).replace(/\.md$/i, "");
}
function sameNotePath(a, b) {
	const left = normalizeNotePath(a);
	const right = normalizeNotePath(b);
	return process.platform === "win32" ? foldCase(left) === foldCase(right) : left === right;
}
function resolveLinkTarget(target, notePaths) {
	const t = stripMd(target);
	const candidates = notePaths.map((p) => stripMd(p));
	const targetKey = process.platform === "win32" ? foldCase(t) : t;
	const matches = candidates.filter((p) => {
		const candidateKey = process.platform === "win32" ? foldCase(p) : p;
		return candidateKey === targetKey || candidateKey.endsWith("/" + targetKey);
	});
	return matches.length === 1 ? matches[0] : null;
}
//#endregion
//#region src/link-update.ts
const WIKILINK_RE = /\[\[([^\[\]\n|#]+)(#[^\[\]\n|]*)?(\|[^\[\]\n]*)?\]\]/g;
function rewriteNoteLinks(content, from, to, notePaths) {
	const normalizedFrom = normalizeVaultPath(from);
	const normalizedTo = normalizeVaultPath(to);
	const fromBase = noteTitleFromPath(normalizedFrom);
	const toBase = noteTitleFromPath(normalizedTo);
	const fromPath = stripMd(normalizedFrom);
	const toPath = stripMd(normalizedTo);
	let changed = false;
	return {
		content: content.replace(WIKILINK_RE, (match, target, heading, alias) => {
			const resolved = resolveLinkTarget(target, notePaths);
			if (!resolved || !sameNotePath(resolved, fromPath)) return match;
			const replacement = `[[${sameNotePath(stripMd(target), fromBase) ? toBase : toPath}${heading ?? ""}${alias ?? ""}]]`;
			if (replacement !== match) changed = true;
			return replacement;
		}),
		changed
	};
}
//#endregion
//#region src/rename.ts
async function renameAcrossDevices(from, to) {
	try {
		await rename(from, to);
	} catch (err) {
		if (err.code !== "EXDEV") throw err;
		await copyFile(from, to);
		await unlink(from);
	}
}
//#endregion
//#region src/search.ts
async function searchVault(vaultRoot, excludeDirs, query, opts = {}) {
	const context = opts.context ?? 1;
	const limit = opts.limit ?? 50;
	const matches = await rawMatches(opts.dir ? guardPath(vaultRoot, opts.dir) : vaultRoot, excludeDirs, query);
	matches.sort((a, b) => a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1);
	const hits = [];
	const cache = /* @__PURE__ */ new Map();
	for (const { file, line } of matches) {
		if (hits.length >= limit) break;
		let lines = cache.get(file);
		if (!lines) {
			lines = (await readFile(file, "utf8")).split(/\r?\n/);
			cache.set(file, lines);
		}
		const idx = line - 1;
		if (!includesFolded(lines[idx] ?? "", query)) continue;
		hits.push({
			path: normalizeVaultPath(path.relative(vaultRoot, file)),
			line,
			lineText: lines[idx] ?? "",
			contextBefore: lines.slice(Math.max(0, idx - context), idx),
			contextAfter: lines.slice(idx + 1, idx + 1 + context)
		});
	}
	return hits;
}
async function walkMarkdownFiles(dir, excludeDirs) {
	const files = [];
	let entries;
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return files;
	}
	for (const e of entries) {
		if (e.name.startsWith(".") || excludeDirs.includes(e.name)) continue;
		const full = path.join(dir, e.name);
		if (e.isDirectory()) files.push(...await walkMarkdownFiles(full, excludeDirs));
		else if (isMarkdownFile(e.name)) files.push(full);
	}
	return files;
}
async function rawMatches(base, excludeDirs, query) {
	try {
		if (await binaryAvailable("rg")) return await rgMatches(base, excludeDirs, query);
	} catch {}
	return jsMatches(base, excludeDirs, query);
}
function rgArgs(query, excludeDirs) {
	const args = [
		"--json",
		"-n",
		"-i",
		"-F",
		"--no-heading",
		"--with-filename",
		"--no-ignore",
		"-e",
		query
	];
	for (const d of excludeDirs) args.push("-g", `!**/${d}/**`);
	return args;
}
async function rgMatches(base, excludeDirs, query) {
	const args = rgArgs(query, excludeDirs);
	args.push(base);
	const { stdout } = await run("rg", args);
	const out = [];
	for (const line of stdout.split("\n")) {
		if (!line) continue;
		let event;
		try {
			event = JSON.parse(line);
		} catch {
			continue;
		}
		if (event.type !== "match") continue;
		const file = event.data?.path?.text;
		const lineNo = event.data?.line_number;
		if (file && typeof lineNo === "number" && Number.isInteger(lineNo)) out.push({
			file,
			line: lineNo
		});
	}
	return out.filter((m) => isMarkdownFile(m.file));
}
async function jsMatches(base, excludeDirs, query) {
	const needle = query;
	const out = [];
	for (const file of await walkMarkdownFiles(base, excludeDirs)) (await readFile(file, "utf8")).split(/\r?\n/).forEach((text, i) => {
		if (includesFolded(text, needle)) out.push({
			file,
			line: i + 1
		});
	});
	return out;
}
function isMarkdownFile(filePath) {
	const normalized = normalizeVaultPath(filePath);
	return process.platform === "win32" ? normalized.toLowerCase().endsWith(".md") : normalized.endsWith(".md");
}
//#endregion
//#region src/fs-access.ts
var FsAccess = class {
	vaultRoot;
	excludeDirs;
	deleteCounter = 0;
	constructor(vaultRoot, excludeDirs) {
		this.vaultRoot = vaultRoot;
		this.excludeDirs = excludeDirs;
	}
	async list(dir, limit = 200) {
		const files = await walkMarkdownFiles(dir ? guardPath(this.vaultRoot, dir) : this.vaultRoot, this.excludeDirs);
		files.sort();
		return files.slice(0, limit).map((file) => ({
			path: normalizeVaultPath(path.relative(this.vaultRoot, file)),
			title: noteTitleFromPath(file)
		}));
	}
	search(query, opts) {
		return searchVault(this.vaultRoot, this.excludeDirs, query, opts);
	}
	async read(filePath) {
		const abs = guardPath(this.vaultRoot, filePath);
		const content = await readFile(abs, "utf8");
		const { data } = parseFrontmatter(content);
		return {
			path: normalizeVaultPath(path.relative(this.vaultRoot, abs)),
			title: noteTitleFromPath(filePath),
			frontmatter: data,
			content
		};
	}
	async frontmatter(filePath) {
		const abs = guardPath(this.vaultRoot, filePath);
		const { data, raw } = parseFrontmatter(await readFile(abs, "utf8"));
		return {
			path: normalizeVaultPath(path.relative(this.vaultRoot, abs)),
			data,
			raw
		};
	}
	async backlinks(notePath) {
		const targetAbs = guardPath(this.vaultRoot, notePath);
		const files = await walkMarkdownFiles(this.vaultRoot, this.excludeDirs);
		const notePaths = files.map((f) => normalizeNotePath(path.relative(this.vaultRoot, f)));
		const target = stripMd(normalizeVaultPath(path.relative(this.vaultRoot, targetAbs)));
		const resolvedTarget = notePaths.find((p) => sameNotePath(stripMd(p), target)) ?? notePath;
		const out = [];
		for (const file of files) {
			const content = await readFile(file, "utf8");
			if (!extractLinkTargets(content).some((t) => {
				const resolved = resolveLinkTarget(t, notePaths);
				return resolved !== null && sameNotePath(resolved, target);
			})) continue;
			out.push({
				path: normalizeVaultPath(path.relative(this.vaultRoot, file)),
				title: noteTitleFromPath(file),
				snippet: this.snippetFor(content, resolvedTarget)
			});
		}
		return out;
	}
	async write(filePath, content) {
		const abs = guardPath(this.vaultRoot, filePath);
		const existed = await this.exists(abs);
		await this.atomicWrite(abs, content);
		return {
			path: normalizeVaultPath(path.relative(this.vaultRoot, abs)),
			created: !existed
		};
	}
	async append(filePath, content) {
		const abs = guardPath(this.vaultRoot, filePath);
		const existing = await this.exists(abs) ? await readFile(abs, "utf8") : "";
		const separator = existing && !existing.endsWith("\n") ? "\n" : "";
		await this.atomicWrite(abs, existing + separator + content);
		return { path: normalizeVaultPath(path.relative(this.vaultRoot, abs)) };
	}
	async move(from, to) {
		const normalizedFrom = normalizeVaultPath(from);
		const normalizedTo = normalizeVaultPath(to);
		const fromAbs = guardPath(this.vaultRoot, normalizedFrom);
		const toAbs = guardPath(this.vaultRoot, normalizedTo);
		const canonicalFrom = normalizeVaultPath(path.relative(this.vaultRoot, fromAbs));
		const canonicalTo = normalizeVaultPath(path.relative(this.vaultRoot, toAbs));
		const notePaths = (await walkMarkdownFiles(this.vaultRoot, this.excludeDirs)).map((f) => normalizeVaultPath(path.relative(this.vaultRoot, f)));
		await mkdir(path.dirname(toAbs), { recursive: true });
		await renameAcrossDevices(fromAbs, toAbs);
		let linksUpdated = false;
		for (const file of await walkMarkdownFiles(this.vaultRoot, this.excludeDirs)) {
			const { content: next, changed } = rewriteNoteLinks(await readFile(file, "utf8"), canonicalFrom, canonicalTo, notePaths);
			if (changed) {
				await this.atomicWrite(file, next);
				linksUpdated = true;
			}
		}
		return {
			from: canonicalFrom,
			to: canonicalTo,
			linksUpdated
		};
	}
	async delete(filePath) {
		const abs = guardPath(this.vaultRoot, filePath);
		const rel = normalizeVaultPath(path.relative(this.vaultRoot, abs));
		const trashDir = path.join(this.vaultRoot, ".trash");
		await mkdir(trashDir, { recursive: true });
		let target = path.join(trashDir, rel);
		if (await this.exists(target)) {
			const ext = path.extname(rel);
			const stem = ext ? rel.slice(0, -ext.length) : rel;
			target = path.join(trashDir, `${stem}.${Date.now()}.${++this.deleteCounter}${ext}`);
		}
		await mkdir(path.dirname(target), { recursive: true });
		await renameAcrossDevices(abs, target);
		return {
			path: rel,
			trashedTo: normalizeVaultPath(path.relative(this.vaultRoot, target))
		};
	}
	async setProperty(filePath, key, value) {
		const abs = guardPath(this.vaultRoot, filePath);
		const content = await readFile(abs, "utf8");
		await this.atomicWrite(abs, setFrontmatterProperty(content, key, value));
		return this.frontmatter(filePath);
	}
	async deleteProperty(filePath, key) {
		const abs = guardPath(this.vaultRoot, filePath);
		const content = await readFile(abs, "utf8");
		await this.atomicWrite(abs, deleteFrontmatterProperty(content, key));
		return this.frontmatter(filePath);
	}
	async listTags(opts) {
		const files = await walkMarkdownFiles(opts?.dir ? guardPath(this.vaultRoot, opts.dir) : this.vaultRoot, this.excludeDirs);
		const counts = /* @__PURE__ */ new Map();
		for (const file of files) {
			const content = await readFile(file, "utf8");
			for (const tag of extractTags(content)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
		}
		return [...counts.entries()].map(([tag, count]) => ({
			tag: `#${tag}`,
			count
		})).sort((a, b) => a.tag.localeCompare(b.tag));
	}
	async exists(p) {
		try {
			await stat(p);
			return true;
		} catch {
			return false;
		}
	}
	async atomicWrite(abs, content) {
		await mkdir(path.dirname(abs), { recursive: true });
		const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${Date.now()}.tmp`);
		await writeFile(tmp, content, "utf8");
		await rename(tmp, abs);
	}
	snippetFor(content, notePath) {
		const title = noteTitleFromPath(notePath);
		const needle = process.platform === "win32" ? foldCase(title) : title;
		for (const line of content.split(/\r?\n/)) if ((process.platform === "win32" ? foldCase(line) : line).includes(needle)) return line.trim();
		return "";
	}
};
//#endregion
//#region src/cli-access.ts
function cliValue(value) {
	return typeof value === "string" ? value : JSON.stringify(value);
}
var CliAccess = class extends FsAccess {
	async setProperty(notePath, key, value) {
		const normalizedPath = normalizeVaultPath(notePath);
		guardPath(this.vaultRoot, normalizedPath);
		try {
			await run("obsidian", [
				"property:set",
				`name=${key}`,
				`value=${cliValue(value)}`,
				`path=${normalizedPath}`
			], { cwd: this.vaultRoot });
			return this.frontmatter(normalizedPath);
		} catch {
			return super.setProperty(normalizedPath, key, value);
		}
	}
	async deleteProperty(notePath, key) {
		const normalizedPath = normalizeVaultPath(notePath);
		guardPath(this.vaultRoot, normalizedPath);
		try {
			await run("obsidian", [
				"property:remove",
				`name=${key}`,
				`path=${normalizedPath}`
			], { cwd: this.vaultRoot });
			return this.frontmatter(normalizedPath);
		} catch {
			return super.deleteProperty(normalizedPath, key);
		}
	}
};
//#endregion
//#region src/detect.ts
async function obsidianCliAvailable() {
	try {
		await run("obsidian", ["version"]);
		return true;
	} catch {
		return false;
	}
}
async function setupAccess(config, deps = {
	detectVaultRoot: detectVaultRootFromAppConfig,
	cliAvailable: obsidianCliAvailable
}) {
	const detected = await deps.detectVaultRoot();
	const vaultRoot = resolveVaultRoot(config.vaultPath, detected);
	return {
		vaultRoot,
		access: config.useCli && await deps.cliAvailable() ? new CliAccess(vaultRoot, config.excludeDirs) : new FsAccess(vaultRoot, config.excludeDirs)
	};
}
//#endregion
//#region src/tools.ts
function registerTools(ctx, access) {
	const unregister = [];
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_list",
		description: "List notes in the Obsidian vault, optionally under a subdirectory.",
		parameters: {
			dir: {
				type: "string",
				description: "Subdirectory relative to the vault root."
			},
			limit: {
				type: "integer",
				description: "Maximum notes to return (default 200)."
			}
		},
		output: {
			schema: {
				type: "array",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						path: {
							type: "string",
							required: true
						},
						title: {
							type: "string",
							required: true
						}
					}
				}
			},
			render: (_args, value) => value.length === 0 ? [{
				type: "text",
				text: "No notes found."
			}] : [{
				type: "text",
				text: value.map((n) => `${n.path} (${n.title})`).join("\n")
			}]
		},
		execute: (args) => access.list(args.dir, args.limit)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_search",
		description: "Full-text search the Obsidian vault. Returns matching lines with surrounding context.",
		parameters: {
			query: {
				type: "string",
				required: true,
				description: "Case-insensitive substring to search for."
			},
			dir: {
				type: "string",
				description: "Subdirectory to limit the search to."
			},
			context: {
				type: "integer",
				description: "Lines of context before/after each match (default 1)."
			},
			limit: {
				type: "integer",
				description: "Maximum matches to return (default 50)."
			}
		},
		output: {
			schema: {
				type: "array",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						path: {
							type: "string",
							required: true
						},
						line: {
							type: "integer",
							required: true
						},
						lineText: {
							type: "string",
							required: true
						},
						contextBefore: {
							type: "array",
							required: true,
							items: { type: "string" }
						},
						contextAfter: {
							type: "array",
							required: true,
							items: { type: "string" }
						}
					}
				}
			},
			render: (_args, value) => value.length === 0 ? [{
				type: "text",
				text: "No matches."
			}] : [{
				type: "text",
				text: value.map((h) => `${h.path}:${h.line}: ${h.lineText}`).join("\n")
			}]
		},
		execute: (args) => access.search(args.query, {
			dir: args.dir,
			context: args.context,
			limit: args.limit
		})
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_read",
		description: "Read a note by its path relative to the vault root (e.g. \"Folder/Note.md\").",
		parameters: { path: {
			type: "string",
			required: true,
			description: "Path relative to the vault root."
		} },
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					title: {
						type: "string",
						required: true
					},
					frontmatter: {
						type: "json",
						required: true
					},
					content: {
						type: "string",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: value.content
			}]
		},
		execute: (args) => access.read(args.path)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_frontmatter",
		description: "Read only the YAML frontmatter (properties) of a note.",
		parameters: { path: {
			type: "string",
			required: true,
			description: "Path relative to the vault root."
		} },
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					data: {
						type: "json",
						required: true
					},
					raw: {
						type: "json",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: typeof value.raw === "string" ? value.raw : JSON.stringify(value.raw)
			}]
		},
		execute: (args) => access.frontmatter(args.path)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_backlinks",
		description: "Find notes that link to the given note via [[wikilinks]].",
		parameters: { path: {
			type: "string",
			required: true,
			description: "Path relative to the vault root."
		} },
		output: {
			schema: {
				type: "array",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						path: {
							type: "string",
							required: true
						},
						title: {
							type: "string",
							required: true
						},
						snippet: {
							type: "string",
							required: true
						}
					}
				}
			},
			render: (_args, value) => value.length === 0 ? [{
				type: "text",
				text: "No backlinks."
			}] : [{
				type: "text",
				text: value.map((b) => `${b.path}: ${b.snippet}`).join("\n")
			}]
		},
		execute: (args) => access.backlinks(args.path)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_write",
		description: "Create or overwrite a note at the given path. Parent directories are created as needed.",
		parameters: {
			path: {
				type: "string",
				required: true,
				description: "Path relative to the vault root, ending in .md."
			},
			content: {
				type: "string",
				required: true,
				description: "Full Markdown content to write."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					created: {
						type: "boolean",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `${value.created ? "Created" : "Updated"} ${value.path}`
			}]
		},
		execute: (args) => access.write(args.path, args.content)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_append",
		description: "Append text to the end of a note, creating it if it does not exist.",
		parameters: {
			path: {
				type: "string",
				required: true,
				description: "Path relative to the vault root."
			},
			content: {
				type: "string",
				required: true,
				description: "Text to append."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: { path: {
					type: "string",
					required: true
				} }
			},
			render: (_args, value) => [{
				type: "text",
				text: `Appended to ${value.path}`
			}]
		},
		execute: (args) => access.append(args.path, args.content)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_move",
		description: "Move or rename a note. [[wikilinks]] pointing to it are updated automatically.",
		parameters: {
			from: {
				type: "string",
				required: true,
				description: "Current path relative to the vault root."
			},
			to: {
				type: "string",
				required: true,
				description: "Destination path relative to the vault root."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					from: {
						type: "string",
						required: true
					},
					to: {
						type: "string",
						required: true
					},
					linksUpdated: {
						type: "boolean",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Moved ${value.from} to ${value.to}${value.linksUpdated ? " (links updated)" : ""}`
			}]
		},
		execute: (args) => access.move(args.from, args.to)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_delete",
		description: "Move a note to the vault trash (.trash/). Reversible; never permanently deletes.",
		parameters: { path: {
			type: "string",
			required: true,
			description: "Path relative to the vault root."
		} },
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					trashedTo: {
						type: "string",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: `Trashed ${value.path} to ${value.trashedTo}`
			}]
		},
		execute: (args) => access.delete(args.path)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_set_property",
		description: "Set or update a single frontmatter property (YAML) on a note.",
		parameters: {
			path: {
				type: "string",
				required: true,
				description: "Path relative to the vault root."
			},
			key: {
				type: "string",
				required: true,
				description: "Property name."
			},
			value: {
				type: "json",
				required: true,
				description: "Property value (string, number, boolean, or list)."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					data: {
						type: "json",
						required: true
					},
					raw: {
						type: "json",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: typeof value.raw === "string" ? value.raw : JSON.stringify(value.raw)
			}]
		},
		execute: (args) => access.setProperty(args.path, args.key, args.value)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_delete_property",
		description: "Remove a frontmatter property from a note.",
		parameters: {
			path: {
				type: "string",
				required: true,
				description: "Path relative to the vault root."
			},
			key: {
				type: "string",
				required: true,
				description: "Property name."
			}
		},
		output: {
			schema: {
				type: "object",
				additionalProperties: false,
				properties: {
					path: {
						type: "string",
						required: true
					},
					data: {
						type: "json",
						required: true
					},
					raw: {
						type: "json",
						required: true
					}
				}
			},
			render: (_args, value) => [{
				type: "text",
				text: typeof value.raw === "string" ? value.raw : JSON.stringify(value.raw)
			}]
		},
		execute: (args) => access.deleteProperty(args.path, args.key)
	})));
	unregister.push(ctx.tools.register(defineTool({
		name: "obsidian_tags",
		description: "List all tags in the vault with usage counts.",
		parameters: { dir: {
			type: "string",
			description: "Subdirectory relative to the vault root."
		} },
		output: {
			schema: {
				type: "array",
				items: {
					type: "object",
					additionalProperties: false,
					properties: {
						tag: {
							type: "string",
							required: true
						},
						count: {
							type: "integer",
							required: true
						}
					}
				}
			},
			render: (_args, value) => value.length === 0 ? [{
				type: "text",
				text: "No tags found."
			}] : [{
				type: "text",
				text: value.map((t) => `${t.tag} (${t.count})`).join("\n")
			}]
		},
		execute: (args) => access.listTags({ dir: args.dir })
	})));
	return () => {
		for (const remove of unregister.reverse()) remove();
	};
}
//#endregion
//#region src/index.ts
const name = "dsh-obsidian";
const inject = ["tools", "agents"];
const Config = z.object({
	vaultPath: z.string().description("Absolute path to the Obsidian vault; leave empty to auto-detect from obsidian.json"),
	useCli: z.boolean().default(false).description("Delegate set/delete property to the obsidian CLI when available"),
	vaultWorkspaceOnly: z.boolean().default(false).description("Expose Obsidian tools only to agents whose session working directory is inside the vault"),
	excludeDirs: z.array(z.string()).default([
		".obsidian",
		".git",
		".trash"
	]).description("Directories excluded from search and list")
});
async function apply(ctx, config) {
	const { vaultRoot, access } = await setupAccess(config);
	if (!config.vaultWorkspaceOnly) {
		registerTools(ctx, access);
		return;
	}
	ctx.effect(() => {
		const registrations = /* @__PURE__ */ new Map();
		const registerForAgent = (agent) => {
			if (registrations.has(agent) || !isWorkspaceInVault(vaultRoot, agent.session.header.cwd)) return;
			registrations.set(agent, registerTools(agent.ctx, access));
		};
		const onCreated = ctx.on("agent/created", ({ agent }) => registerForAgent(agent));
		const onDisposed = ctx.on("agent/disposed", ({ agent }) => {
			registrations.delete(agent);
		});
		for (const agent of ctx.agents.list()) registerForAgent(agent);
		return () => {
			onCreated();
			onDisposed();
			for (const unregister of registrations.values()) unregister();
		};
	});
}
//#endregion
export { Config, apply, inject, name };
