import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  normalizeReleaseVersion,
  parseVersionFromFilename,
  ReleaseStore,
  resolveReleaseVersion,
} from "../src/releases/ReleaseStore";

function createTempStore(): { store: ReleaseStore; dataDir: string } {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pg-release-store-test-"));
  return { store: new ReleaseStore(dataDir), dataDir };
}

function readMetaFile(dataDir: string): Record<string, unknown>[] {
  const metaPath = path.join(dataDir, "releases.json");
  if (!fs.existsSync(metaPath)) return [];
  return JSON.parse(fs.readFileSync(metaPath, "utf8")) as Record<string, unknown>[];
}

describe("release version helpers", () => {
  it.each([
    ["4.3.9", "4.3.9"],
    [" v4.3.9 ", "4.3.9"],
    ["4.3.8-rem8", "4.3.8-rem8"],
    ["V4.3.8-rem8", "4.3.8-rem8"],
    ["", null],
    ["v", null],
    ["../x", null],
    ["bad version", null],
  ])("normalizes version %j", (input, expected) => {
    expect(normalizeReleaseVersion(input)).toBe(expected);
  });

  it.each([
    ["Project.Graph_4.3.8-rem7_x64-setup.exe", "4.3.8-rem7"],
    ["ProjectGraph_1.2.3_x64-setup.exe", "1.2.3"],
    ["ProjectGraph v4.3.8.exe", "4.3.8"],
    ["ProjectGraph_1.2.3-beta.1_x64.exe", "1.2.3-beta.1"],
    ["ProjectGraph_setup.exe", null],
  ])("parses version from filename %j", (name, expected) => {
    expect(parseVersionFromFilename(name)).toBe(expected);
  });

  it("prefers explicit version over the filename fallback", () => {
    expect(resolveReleaseVersion({ name: "ProjectGraph_1.2.3_setup.exe", version: "2.0.0" })).toBe("2.0.0");
    expect(resolveReleaseVersion({ name: "ProjectGraph_1.2.3_setup.exe" })).toBe("1.2.3");
  });
});

describe("ReleaseStore version metadata", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists explicit versions and preserves them on re-upload", () => {
    const { store, dataDir } = createTempStore();
    tempDirs.push(dataDir);
    const name = "ProjectGraph_4.3.9_setup.exe";
    store.save(name, Buffer.from("v1"), { notes: "first", version: "v4.3.9-rem9" });
    const saved = readMetaFile(dataDir).find((item) => item.name === name);
    expect(saved?.version).toBe("4.3.9-rem9");
    expect(store.list()[0]?.version).toBe("4.3.9-rem9");

    store.save(name, Buffer.from("v2"));
    expect(store.list()[0]?.version).toBe("4.3.9-rem9");
  });

  it("derives legacy versions from filenames without persisting them", () => {
    const { store, dataDir } = createTempStore();
    const name = "ProjectGraph_1.2.3_setup.exe";
    store.save(name, Buffer.from("legacy"));
    expect(store.list()[0]?.version).toBe("1.2.3");
    expect(readMetaFile(dataDir).find((item) => item.name === name)).not.toHaveProperty("version");

    store.updateMeta(name, { notes: "edited notes" });
    expect(store.list()[0]?.version).toBe("1.2.3");
    expect(readMetaFile(dataDir).find((item) => item.name === name)).not.toHaveProperty("version");
  });

  it("updates and clears explicit versions", () => {
    const { store, dataDir } = createTempStore();
    const name = "ProjectGraph_1.2.3_setup.exe";
    store.save(name, Buffer.from("app"), { version: "3.0.0" });
    expect(store.updateMeta(name, { version: "4.0.0" })?.version).toBe("4.0.0");
    expect(store.updateMeta(name, { version: null })?.version).toBe("1.2.3");
    expect(readMetaFile(dataDir).find((item) => item.name === name)).not.toHaveProperty("version");
    expect(() => store.save("other.exe", Buffer.from("x"), { version: "../bad" })).toThrow("版本号格式不正确");
  });

  it("keeps explicit version on removed release history", () => {
    const { store, dataDir } = createTempStore();
    const name = "ProjectGraph_5.0.0_setup.exe";
    store.save(name, Buffer.from("app"), { version: "5.0.0-rem1" });
    const removed = store.deleteBinary(name);
    expect(removed?.available).toBe(false);
    expect(removed?.version).toBe("5.0.0-rem1");
    expect(store.list().find((item) => item.name === name)).toMatchObject({
      available: false,
      version: "5.0.0-rem1",
    });
    expect(readMetaFile(dataDir).find((item) => item.name === name)?.version).toBe("5.0.0-rem1");
  });
});
