import { afterEach, beforeEach, expect, test } from "bun:test";
import Database from "bun:sqlite";
import axios from "axios";
import { initDB } from "../src/config/db";
import { getBgmUrls } from "../src/config/url";
import { Bgm } from "../src/routes/bgm";
import { Downloader } from "../src/routes/downloader";
import { Recent } from "../src/routes/recent";

const env = { bgmAPI: process.env.bgmAPI, bgmLain: process.env.bgmLain };
const adapter = axios.defaults.adapter;
let db: Database;
let bgm: Bgm;

beforeEach(() => {
  delete process.env.bgmAPI;
  delete process.env.bgmLain;
  db = new Database(":memory:");
  initDB(db);
  bgm = new Bgm(db);
});

afterEach(() => {
  db.close();
  axios.defaults.adapter = adapter;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test("each mirror falls back independently, without copying environment values into SQLite", () => {
  expect(getBgmUrls(db)).toEqual({ bgmAPI: "https://api.bgm.tv", bgmLain: "https://lain.bgm.tv" });
  process.env.bgmAPI = "https://env.test/api/";
  expect(bgm.getConfig().msg.env).toEqual({ bgmAPI: "https://env.test/api/", bgmLain: "" });
  process.env.bgmLain = "https://env.test/images";
  const placeholders = { bgmAPI: "https://env.test/api/", bgmLain: "https://env.test/images" };
  expect(bgm.getConfig().msg).toEqual({ bgmAPI: "", bgmLain: "", disableMirrors: false, env: placeholders });
  expect(bgm.saveConfig({ bgmAPI: " https://db.test/api/ ", bgmLain: "" }).ok).toBe(true);
  initDB(db);
  expect(bgm.getConfig().msg).toEqual({ bgmAPI: "https://db.test/api", bgmLain: "", disableMirrors: false, env: placeholders });
  expect(getBgmUrls(db)).toEqual({ bgmAPI: "https://db.test/api", bgmLain: "https://env.test/images" });
  expect(bgm.saveConfig({ bgmAPI: "", bgmLain: "https://db.test/images" }).ok).toBe(true);
  expect(getBgmUrls(db)).toEqual({ bgmAPI: "https://env.test/api", bgmLain: "https://db.test/images" });
  expect(bgm.saveConfig({ bgmAPI: "", bgmLain: "" }).ok).toBe(true);
  expect(bgm.getConfig().msg).toEqual({ bgmAPI: "", bgmLain: "", disableMirrors: false, env: placeholders });
  expect(getBgmUrls(db)).toEqual({ bgmAPI: "https://env.test/api", bgmLain: "https://env.test/images" });
});

test("disabling mirrors overrides saved and environment addresses until explicitly re-enabled", () => {
  process.env.bgmAPI = "https://env.test/api";
  process.env.bgmLain = "https://env.test/images";
  const saved = { bgmAPI: "https://db.test/api", bgmLain: "" };
  const official = { bgmAPI: "https://api.bgm.tv", bgmLain: "https://lain.bgm.tv" };
  expect(bgm.saveConfig({ ...saved, disableMirrors: true }).ok).toBe(true);
  initDB(db);
  const reloaded = new Bgm(db);
  expect(reloaded.getConfig().msg).toMatchObject({ ...saved, disableMirrors: true });
  expect(getBgmUrls(db)).toEqual(official);
  expect(reloaded.saveConfig(saved).ok).toBe(true);
  expect(reloaded.saveConfig({ ...saved, disableMirrors: "false" }).ok).toBe(false);
  expect(getBgmUrls(db)).toEqual(official);
  expect(reloaded.saveConfig({ ...saved, disableMirrors: false }).ok).toBe(true);
  expect(getBgmUrls(db)).toEqual({ bgmAPI: saved.bgmAPI, bgmLain: process.env.bgmLain });
});

test("upgrading an existing settings table preserves both mirror addresses", () => {
  db.run("DROP TABLE bgm_config");
  db.run("CREATE TABLE bgm_config (id INTEGER PRIMARY KEY, bgmAPI TEXT NOT NULL, bgmLain TEXT NOT NULL)");
  db.run("INSERT INTO bgm_config VALUES (0, 'https://api.test', 'https://img.test')");
  initDB(db);
  initDB(db);
  expect(bgm.getConfig().msg.disableMirrors).toBe(false);
  expect(getBgmUrls(db)).toEqual({ bgmAPI: "https://api.test", bgmLain: "https://img.test" });
});

test("invalid mirror settings do not overwrite either address", () => {
  const saved = { bgmAPI: "https://api.test", bgmLain: "https://images.test" };
  expect(bgm.saveConfig(saved).ok).toBe(true);
  for (const bgmLain of [null, 1, "ftp://bad.test", "host", "https://host/?p", "https://user:pass@host"]) {
    expect(bgm.saveConfig({ bgmAPI: "", bgmLain }).ok).toBe(false);
  }
  expect(bgm.saveConfig({ bgmAPI: "" }).ok).toBe(false);
  expect(getBgmUrls(db)).toEqual(saved);
});

test("calendar, search, subject and episodes all use the saved mirror pair", async () => {
  const item = { id: 123, name_cn: "测试", images: { common: "https://lain.bgm.tv/pic/a.jpg" } };
  const urls: string[] = [];
  axios.defaults.adapter = async config => {
    urls.push(config.url!);
    const data = config.url!.endsWith("/calendar") ? [{ items: [item] }]
      : config.url!.endsWith("/search/subjects") ? { data: [item] }
      : config.url!.endsWith("/episodes") ? { total: 1, data: [] } : item;
    return { config, data, status: 200, statusText: "OK", headers: {} };
  };
  process.env.bgmAPI = "https://env.test";
  process.env.bgmLain = "https://env.test";
  bgm.saveConfig({ bgmAPI: "https://api.test/base", bgmLain: "https://img.test/covers" });
  const image = "https://img.test/covers/pic/a.jpg";
  expect((await bgm.calendar()).msg[0][0].image).toBe(image);
  expect((await bgm.search("测试")).msg[0].image).toBe(image);
  expect((await bgm.info("123")).msg.image).toBe(image);
  expect(urls).toEqual(["https://api.test/base/calendar", "https://api.test/base/v0/search/subjects",
    "https://api.test/base/v0/subjects/123", "https://api.test/base/v0/episodes"]);
  bgm.saveConfig({ ...bgm.getConfig().msg, disableMirrors: true });
  expect((await bgm.calendar()).msg[0][0].image).toBe(item.images.common);
  expect(urls.at(-1)).toBe("https://api.bgm.tv/calendar");
});

test("downloader saves the startup flag with its settings and accepts legacy payloads", async () => {
  const downloader = new Downloader(db);
  const result = await new Recent(db).download({ link: "magnet:test" });
  expect(result).toEqual({ ok: false, msg: "没有配置下载器" });
  const data = { client: "aria", type: "mikan", link: "http://aria.test/jsonrpc", secret: "", freq: 15 };
  expect((await downloader.save({ data: { ...data, saverunning: false } })).ok).toBe(true);
  expect((await downloader.get()).msg.saverunning).toBe(0);
  expect((await downloader.save({ data })).ok).toBe(true);
  expect((await downloader.get()).msg.saverunning).toBe(0);
});
